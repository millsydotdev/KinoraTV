//! Universal user-supplied source index ingestion (GitHub repos, Markdown tables, JSON manifests,
//! and plain playlist/guide URL lists).
//!
//! Zero hardcoded third-party providers or playlist URLs live here. Users supply any public index
//! URL (e.g. a GitHub repository, raw Markdown index, or JSON manifest); Kinora fetches it through
//! `fetch.rs` guards (no proxy, anti-SSRF, bounded size/time), validates every extracted URL, and
//! returns entries for explicit user import via the ordinary guarded playlist/guide paths.

use std::collections::HashSet;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};

const MAX_INDEX_ENTRIES: usize = 5000;
const MAX_INDEX_LINES: usize = 200_000;
const MAX_NAME_CHARS: usize = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceIndexEntryKind {
    Playlist,
    Guide,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceIndexEntry {
    pub id: String,
    pub name: String,
    pub url: String,
    pub kind: SourceIndexEntryKind,
    pub category: String,
    pub country: Option<String>,
    pub channels: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceIndexReport {
    pub source_url: String,
    pub resolved_url: String,
    pub title: String,
    pub fetched_at: i64,
    pub entries: Vec<SourceIndexEntry>,
    pub skipped: u32,
}

/// Resolves a user-supplied URL (including GitHub repo or blob URLs) into ordered candidate raw URLs.
pub fn resolve_index_candidates(raw: &str) -> Result<Vec<Url>, IngestError> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).map_err(|_| {
        IngestError::new(
            ErrorCode::InvalidUrl,
            "Enter a valid http:// or https:// source index address.",
        )
    })?;

    let policy = Policy::source_index();
    fetch::check_url(parsed.as_str(), &policy)?;

    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let segments: Vec<&str> = parsed
        .path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).collect())
        .unwrap_or_default();

    let mut out = Vec::new();
    let mut push_url = |s: String| {
        if let Ok(u) = Url::parse(&s) {
            if fetch::check_url(u.as_str(), &policy).is_ok()
                && !out
                    .iter()
                    .any(|existing: &Url| existing.as_str() == u.as_str())
            {
                out.push(u);
            }
        }
    };

    if host == "github.com" || host == "www.github.com" {
        if segments.len() >= 4 && segments[2] == "blob" {
            // https://github.com/{owner}/{repo}/blob/{branch}/{path...}
            let owner = segments[0];
            let repo = segments[1].trim_end_matches(".git");
            let rest = segments[3..].join("/");
            push_url(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{rest}"
            ));
        } else if segments.len() == 2 {
            // https://github.com/{owner}/{repo} -> probe common index filenames
            let owner = segments[0];
            let repo = segments[1].trim_end_matches(".git");
            for branch in ["main", "master"] {
                for file in ["PLAYLISTS.md", "README.md", "index.json", "sources.json"] {
                    push_url(format!(
                        "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{file}"
                    ));
                }
            }
        }
    }

    push_url(parsed.to_string());
    Ok(out)
}

fn classify_entry_url(url_str: &str) -> Option<SourceIndexEntryKind> {
    let parsed = Url::parse(url_str).ok()?;
    let lower_path = parsed.path().to_ascii_lowercase();
    let lower_full = url_str.to_ascii_lowercase();

    if lower_path.ends_with(".m3u")
        || lower_path.ends_with(".m3u8")
        || lower_full.contains("type=m3u")
    {
        return Some(SourceIndexEntryKind::Playlist);
    }
    if lower_path.ends_with(".xml")
        || lower_path.ends_with(".xml.gz")
        || lower_full.contains("xmltv")
    {
        return Some(SourceIndexEntryKind::Guide);
    }
    None
}

fn clean_label(raw: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let decoded = out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let collapsed = decoded
        .trim_matches(|c: char| c == '|' || c == '-' || c == '*' || c == '`' || c.is_whitespace())
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    collapsed.chars().take(MAX_NAME_CHARS).collect()
}

fn fallback_name_from_url(url_str: &str) -> String {
    if let Ok(u) = Url::parse(url_str) {
        if let Some(seg) = u.path_segments().and_then(|mut s| s.next_back()) {
            let trimmed = seg
                .trim_end_matches(".m3u8")
                .trim_end_matches(".m3u")
                .trim_end_matches(".xml.gz")
                .trim_end_matches(".xml");
            if !trimmed.is_empty() {
                return trimmed.replace(['-', '_'], " ");
            }
        }
        if let Some(h) = u.host_str() {
            return h.to_string();
        }
    }
    "Imported Source".to_string()
}

fn extract_urls_from_line(line: &str) -> Vec<(Option<String>, String)> {
    let mut found: Vec<(Option<String>, String)> = Vec::new();

    // 1. Markdown links: [Label](https://...)
    let mut rest = line;
    while let Some(open_b) = rest.find('[') {
        let after_b = &rest[open_b + 1..];
        let Some(close_b) = after_b.find("](") else {
            break;
        };
        let label = &after_b[..close_b];
        let after_paren = &after_b[close_b + 2..];
        let Some(close_p) = after_paren.find(')') else {
            break;
        };
        let url_part = after_paren[..close_p].trim();
        if url_part.starts_with("http://") || url_part.starts_with("https://") {
            let clean = clean_label(label);
            found.push((
                if clean.is_empty() { None } else { Some(clean) },
                url_part.to_string(),
            ));
        }
        rest = &after_paren[close_p + 1..];
    }

    // 2. HTML <code>https://...</code> or bare http(s):// tokens
    for token in line.split(|c: char| {
        c.is_whitespace() || matches!(c, '<' | '>' | '"' | '\'' | '(' | ')' | '`' | '|')
    }) {
        if (token.starts_with("http://") || token.starts_with("https://"))
            && !found.iter().any(|(_, u)| u == token)
        {
            let trimmed = token.trim_end_matches([',', '.', ';', ']']);
            if !found.iter().any(|(_, u)| u == trimmed) {
                found.push((None, trimmed.to_string()));
            }
        }
    }

    found
}

fn extract_table_row_name(line: &str) -> Option<String> {
    if line.contains("<td") {
        let open = line.find("<td")?;
        let after = &line[open..];
        let gt = after.find('>')?;
        let body = &after[gt + 1..];
        let close = body.find("</td>")?;
        let cleaned = clean_label(&body[..close]);
        if !cleaned.is_empty() && !cleaned.starts_with("http") {
            return Some(cleaned);
        }
    }
    if line.trim_start().starts_with('|') {
        let first_cell = line
            .trim_start()
            .trim_start_matches('|')
            .split('|')
            .next()?;
        let cleaned = clean_label(first_cell);
        if !cleaned.is_empty() && !cleaned.starts_with("http") && !cleaned.starts_with("---") {
            return Some(cleaned);
        }
    }
    // Markdown bullet list items: "- Label <code>https://...</code>" or "- Label: https://..."
    let trimmed = line.trim_start();
    if let Some(after_bullet) = trimmed
        .strip_prefix("- ")
        .or_else(|| trimmed.strip_prefix("* "))
    {
        let before_url = after_bullet
            .find("<code>")
            .or_else(|| after_bullet.find("http://"))
            .or_else(|| after_bullet.find("https://"));
        if let Some(idx) = before_url {
            let prefix = after_bullet[..idx].trim().trim_end_matches(':').trim();
            let cleaned = clean_label(prefix);
            if !cleaned.is_empty() && !cleaned.starts_with("http") {
                return Some(cleaned);
            }
        }
    }
    None
}

fn parse_json_index(
    raw: &str,
    source_url: &str,
    resolved_url: &str,
    fetched_at: i64,
    policy: &Policy,
) -> Option<SourceIndexReport> {
    let val: Value = serde_json::from_str(raw).ok()?;
    let (title, arr) = if let Some(list) = val.as_array() {
        (fallback_name_from_url(source_url), list)
    } else if let Some(list) = val
        .get("entries")
        .or_else(|| val.get("sources"))
        .or_else(|| val.get("playlists"))
        .and_then(|v| v.as_array())
    {
        let t = val
            .get("title")
            .or_else(|| val.get("name"))
            .and_then(|v| v.as_str())
            .map(clean_label)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| fallback_name_from_url(source_url));
        (t, list)
    } else {
        return None;
    };

    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut skipped = 0u32;

    for (idx, item) in arr.iter().enumerate() {
        if entries.len() >= MAX_INDEX_ENTRIES {
            break;
        }
        let Some(url) = item.get("url").and_then(|v| v.as_str()).map(str::trim) else {
            skipped += 1;
            continue;
        };
        if fetch::check_url(url, policy).is_err() {
            skipped += 1;
            continue;
        }
        let kind = match item
            .get("kind")
            .or_else(|| item.get("type"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref()
        {
            Some("guide") | Some("epg") | Some("xmltv") => SourceIndexEntryKind::Guide,
            Some("playlist") | Some("m3u") | Some("m3u8") => SourceIndexEntryKind::Playlist,
            _ => match classify_entry_url(url) {
                Some(k) => k,
                None => {
                    skipped += 1;
                    continue;
                }
            },
        };
        if !seen.insert(url.to_string()) {
            continue;
        }
        let name = item
            .get("name")
            .or_else(|| item.get("title"))
            .and_then(|v| v.as_str())
            .map(clean_label)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| fallback_name_from_url(url));
        let category = item
            .get("category")
            .or_else(|| item.get("group"))
            .and_then(|v| v.as_str())
            .map(clean_label)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if kind == SourceIndexEntryKind::Guide {
                    "EPG Guides".to_string()
                } else {
                    "General".to_string()
                }
            });
        let country = item
            .get("country")
            .and_then(|v| v.as_str())
            .map(clean_label)
            .filter(|s| !s.is_empty());
        let channels = item
            .get("channels")
            .and_then(|v| v.as_u64())
            .map(|n| n as u32);

        entries.push(SourceIndexEntry {
            id: format!("idx-{idx}"),
            name,
            url: url.to_string(),
            kind,
            category,
            country,
            channels,
        });
    }

    Some(SourceIndexReport {
        source_url: source_url.to_string(),
        resolved_url: resolved_url.to_string(),
        title,
        fetched_at,
        entries,
        skipped,
    })
}

/// Parses JSON manifests, Markdown/HTML tables, GitHub READMEs, or plain URL lists safely.
pub fn parse_source_index(
    raw: &str,
    source_url: &str,
    resolved_url: &str,
    fetched_at: i64,
) -> Result<SourceIndexReport, IngestError> {
    let policy = Policy::default();
    let trimmed = raw.trim_start_matches('\u{feff}').trim();

    if trimmed.is_empty() {
        return Err(IngestError::new(
            ErrorCode::NotCatalogue,
            "The index file was empty.",
        ));
    }

    // 1. Direct JSON manifest
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        if let Some(report) =
            parse_json_index(trimmed, source_url, resolved_url, fetched_at, &policy)
        {
            return Ok(report);
        }
    }

    // 2. If user pasted a direct M3U playlist itself, expose it as a single importable entry
    if trimmed.starts_with("#EXTM3U") {
        let entry = SourceIndexEntry {
            id: "idx-0".to_string(),
            name: fallback_name_from_url(resolved_url),
            url: resolved_url.to_string(),
            kind: SourceIndexEntryKind::Playlist,
            category: "Direct Playlist".to_string(),
            country: None,
            channels: None,
        };
        return Ok(SourceIndexReport {
            source_url: source_url.to_string(),
            resolved_url: resolved_url.to_string(),
            title: fallback_name_from_url(source_url),
            fetched_at,
            entries: vec![entry],
            skipped: 0,
        });
    }

    // 3. Markdown / HTML / plain-text index scanning
    let mut title = fallback_name_from_url(source_url);
    let mut current_category = "General".to_string();
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut skipped = 0u32;

    for (line_no, line) in raw.lines().enumerate() {
        if line_no >= MAX_INDEX_LINES || entries.len() >= MAX_INDEX_ENTRIES {
            break;
        }
        let s = line.trim();
        if s.is_empty() {
            continue;
        }

        // Capture document title (# Heading) and section headings (## / ### / <h2> / <h3>)
        if let Some(h1) = s.strip_prefix("# ") {
            let clean = clean_label(h1);
            if !clean.is_empty() {
                title = clean;
            }
            continue;
        }
        if let Some(heading) = s
            .strip_prefix("### ")
            .or_else(|| s.strip_prefix("## "))
            .or_else(|| s.strip_prefix("#### "))
        {
            let clean = clean_label(heading);
            if !clean.is_empty() {
                current_category = clean;
            }
            continue;
        }
        if (s.contains("<h2") || s.contains("<h3")) && (s.contains("</h2>") || s.contains("</h3>"))
        {
            let clean = clean_label(s);
            if !clean.is_empty() {
                current_category = clean;
            }
            continue;
        }

        let row_name = extract_table_row_name(s);
        let urls = extract_urls_from_line(s);
        for (link_label, url) in urls {
            if entries.len() >= MAX_INDEX_ENTRIES {
                break;
            }
            let Some(kind) = classify_entry_url(&url) else {
                continue;
            };
            if fetch::check_url(&url, &policy).is_err() {
                skipped += 1;
                continue;
            }
            if !seen.insert(url.clone()) {
                continue;
            }
            let name = link_label
                .or_else(|| row_name.clone())
                .unwrap_or_else(|| fallback_name_from_url(&url));

            entries.push(SourceIndexEntry {
                id: format!("idx-{}", entries.len()),
                name,
                url,
                kind,
                category: current_category.clone(),
                country: None,
                channels: None,
            });
        }
    }

    if entries.is_empty() {
        return Err(IngestError::new(
            ErrorCode::NotCatalogue,
            "No valid .m3u, .m3u8, or XMLTV guide links were found at this index address.",
        ));
    }

    Ok(SourceIndexReport {
        source_url: source_url.to_string(),
        resolved_url: resolved_url.to_string(),
        title,
        fetched_at,
        entries,
        skipped,
    })
}

/// Fetches and parses a user-supplied source index URL through `fetch.rs` guards.
pub async fn fetch_source_index(
    raw_url: &str,
    fetched_at: i64,
) -> Result<SourceIndexReport, IngestError> {
    let candidates = resolve_index_candidates(raw_url)?;
    let policy = Policy::source_index();
    let mut last_err: Option<IngestError> = None;

    for candidate in candidates {
        match fetch::download_bytes(
            candidate.as_str(),
            &policy,
            "application/json, text/markdown, text/plain, text/html;q=0.8",
        )
        .await
        {
            Ok((bytes, _)) => {
                let text = String::from_utf8_lossy(&bytes);
                match parse_source_index(&text, raw_url.trim(), candidate.as_str(), fetched_at) {
                    Ok(report) => return Ok(report),
                    Err(err) => last_err = Some(err),
                }
            }
            Err(err) => last_err = Some(err),
        }
    }

    Err(last_err.unwrap_or_else(|| {
        IngestError::new(
            ErrorCode::NotCatalogue,
            "Could not load a valid source index from this address.",
        )
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_github_repo_and_blob_urls_to_raw_candidates() {
        let repo = resolve_index_candidates("https://github.com/example-org/public-lists").unwrap();
        assert!(repo.iter().any(|u| u.as_str()
            == "https://raw.githubusercontent.com/example-org/public-lists/main/PLAYLISTS.md"));
        assert!(repo.iter().any(|u| u.as_str()
            == "https://raw.githubusercontent.com/example-org/public-lists/master/README.md"));

        let blob = resolve_index_candidates(
            "https://github.com/example-org/public-lists/blob/main/lists/index.md",
        )
        .unwrap();
        assert_eq!(
            blob[0].as_str(),
            "https://raw.githubusercontent.com/example-org/public-lists/main/lists/index.md"
        );
    }

    #[test]
    fn parses_markdown_and_html_tables_with_playlists_and_guides() {
        let md = r#"
# Community Broadcast Index

## Countries
| Name | Link |
| --- | --- |
| United Kingdom | https://lists.example.com/uk.m3u |
<tr><td>France</td><td><code>https://lists.example.com/fr.m3u8</code></td></tr>

## Guides
- [UK XMLTV Guide](https://epg.example.com/uk.xml.gz)
- [Bad Private Link](http://10.0.0.1/private.m3u)
"#;
        let report = parse_source_index(
            md,
            "https://github.com/example/index",
            "https://raw.githubusercontent.com/example/index/main/README.md",
            1000,
        )
        .unwrap();

        assert_eq!(report.title, "Community Broadcast Index");
        assert_eq!(report.entries.len(), 3);
        assert_eq!(report.skipped, 1);
        assert_eq!(report.entries[0].name, "United Kingdom");
        assert_eq!(report.entries[0].kind, SourceIndexEntryKind::Playlist);
        assert_eq!(report.entries[0].category, "Countries");
        assert_eq!(report.entries[1].name, "France");
        assert_eq!(report.entries[2].name, "UK XMLTV Guide");
        assert_eq!(report.entries[2].kind, SourceIndexEntryKind::Guide);
        assert_eq!(report.entries[2].category, "Guides");
    }

    #[test]
    #[cfg_attr(
        feature = "loopback-fixtures",
        ignore = "loopback is allowed in dev fixture runs"
    )]
    fn blocks_loopback_entries_in_production_builds() {
        let md = "- [Valid](https://lists.example.com/ok.m3u)\n- [Loopback](http://127.0.0.1/local.m3u)\n";
        let report = parse_source_index(
            md,
            "https://github.com/example/index",
            "https://raw.githubusercontent.com/example/index/main/README.md",
            1000,
        )
        .unwrap();
        assert_eq!(report.entries.len(), 1);
        assert_eq!(report.skipped, 1);
    }

    #[test]
    fn parses_json_source_index_manifests_and_blocks_private_entries() {
        let json = r#"{
            "title": "Curated Home Index",
            "entries": [
                { "name": "News Channels", "url": "https://cdn.example.com/news.m3u", "category": "News", "channels": 42 },
                { "name": "Weekly EPG", "url": "https://cdn.example.com/guide.xml.gz", "kind": "guide" },
                { "name": "Blocked SSRF", "url": "http://169.254.169.254/latest.m3u" }
            ]
        }"#;
        let report = parse_source_index(
            json,
            "https://cdn.example.com/index.json",
            "https://cdn.example.com/index.json",
            2000,
        )
        .unwrap();

        assert_eq!(report.title, "Curated Home Index");
        assert_eq!(report.entries.len(), 2);
        assert_eq!(report.skipped, 1);
        assert_eq!(report.entries[0].channels, Some(42));
        assert_eq!(report.entries[1].kind, SourceIndexEntryKind::Guide);
    }

    #[test]
    fn parses_markdown_bullet_list_with_code_tags() {
        let md = r#"
# Community Lists
## Countries
- United Kingdom <code>https://lists.example.org/countries/uk.m3u</code>
- Germany: https://lists.example.org/countries/de.m3u8
"#;
        let report = parse_source_index(
            md,
            "https://github.com/example-org/lists",
            "https://raw.githubusercontent.com/example-org/lists/main/PLAYLISTS.md",
            3000,
        )
        .unwrap();

        assert_eq!(report.entries.len(), 2);
        assert_eq!(report.entries[0].name, "United Kingdom");
        assert_eq!(report.entries[0].category, "Countries");
        assert_eq!(report.entries[1].name, "Germany");
    }
}
