//! Automatic updater support and release metadata validation.
//!
//! Follows the Tauri 2 updater manifest specification while enforcing Kinora's
//! network security guarantees (guarded client, HTTPS-only, no loopback or private SSRF).

use crate::fetch::{self, Policy, UpdaterHttpReply};
use crate::ingest::{ErrorCode, IngestError};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;

/// Cache TTL for automatic background update checks (5 minutes) so Kinora never hammers GitHub.
const UPDATE_CACHE_TTL: Duration = Duration::from_secs(300);

/// Default official update manifest endpoint for Kinora stable releases on GitHub.
pub const DEFAULT_UPDATE_ENDPOINT: &str =
    "https://github.com/millsydotdev/KinoraTV/releases/latest/download/latest.json";

pub const STAGING_UPDATE_ENDPOINT: &str =
    "https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/latest.json";
const STAGING_RELEASE_URL: &str =
    "https://github.com/millsydotdev/KinoraTV/releases/tag/staging-latest";

/// The running native bundle, not a renderer preference, owns the update lane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdateBundleLane {
    Production,
    Staging,
    Unknown,
}

impl UpdateBundleLane {
    pub fn from_identifier(identifier: &str) -> Self {
        match identifier {
            "io.github.millsydotdev.kinora" => Self::Production,
            "io.github.millsydotdev.kinora.staging" => Self::Staging,
            _ => Self::Unknown,
        }
    }

    pub fn allow_prereleases(self, requested: bool) -> bool {
        self == Self::Staging || requested
    }

    /// Staging has no signed manifest provenance yet; only production can query/install updates.
    pub fn updates_enabled(self) -> bool {
        self == Self::Production
    }

    pub fn endpoint(
        self,
        requested: Option<&str>,
        allow_loopback: bool,
    ) -> Result<Option<String>, IngestError> {
        let blocked = || {
            IngestError::new(
                ErrorCode::Blocked,
                "Update manifest is outside the installed bundle's release lane.",
            )
        };
        match (self, requested) {
            (Self::Unknown, _) => Err(blocked()),
            (Self::Staging, None) => Ok(Some(STAGING_UPDATE_ENDPOINT.to_owned())),
            (Self::Production, None) => Ok(None),
            (lane, Some(raw)) => {
                let url = is_trusted_manifest_endpoint(raw, allow_loopback)?;
                if allow_loopback && lane == Self::Production && is_loopback_update_url(&url) {
                    return Ok(Some(url.to_string()));
                }
                if !is_exact_official_update_url(&url) {
                    return Err(blocked());
                }
                let allowed = match lane {
                    Self::Staging => url.as_str() == STAGING_UPDATE_ENDPOINT,
                    Self::Production => {
                        url.as_str() == DEFAULT_UPDATE_ENDPOINT
                            || release_download_parts(&url).is_some_and(|(tag, asset)| {
                                parse_semver_full(tag).is_some() && asset == "latest.json"
                            })
                    }
                    Self::Unknown => false,
                };
                if allowed {
                    Ok(Some(url.to_string()))
                } else {
                    Err(blocked())
                }
            }
        }
    }

    pub fn validate_manifest_for_endpoint(
        self,
        endpoint: &str,
        manifest: &UpdateManifest,
        allow_loopback: bool,
    ) -> Result<(), IngestError> {
        // A caller-selected versioned production path must describe that exact
        // release, not simply a newer valid asset under another release tag.
        let accepted = self
            .endpoint(Some(endpoint), allow_loopback)?
            .ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Blocked,
                    "Update manifest endpoint was not admitted.",
                )
            })?;
        let url = reqwest::Url::parse(&accepted).map_err(|_| {
            IngestError::new(
                ErrorCode::InvalidUrl,
                "Update manifest endpoint was invalid.",
            )
        })?;
        if self == Self::Production {
            if let Some((tag, _)) = release_download_parts(&url) {
                if !exact_release_version(tag, &manifest.version) {
                    return Err(IngestError::new(ErrorCode::InvalidUrl, "Selected production release tag does not match its update manifest version."));
                }
            }
        }
        self.validate_manifest(manifest, allow_loopback)
    }

    pub fn validate_manifest(
        self,
        manifest: &UpdateManifest,
        allow_loopback: bool,
    ) -> Result<(), IngestError> {
        let blocked = || {
            IngestError::new(
                ErrorCode::Blocked,
                "Update package is outside the installed bundle's release lane.",
            )
        };
        if self == Self::Unknown || parse_semver_full(&manifest.version).is_none() {
            return Err(blocked());
        }
        for raw in manifest
            .platforms
            .values()
            .map(|asset| asset.url.as_str())
            .chain(manifest.android.values().map(|asset| asset.url.as_str()))
        {
            self.validate_asset(raw, &manifest.version, allow_loopback)?;
        }
        if let Some(raw) = &manifest.release_url {
            if self == Self::Staging && raw != STAGING_RELEASE_URL {
                return Err(blocked());
            }
            if self == Self::Production {
                let url = reqwest::Url::parse(raw).map_err(|_| blocked())?;
                if !(allow_loopback && is_loopback_update_url(&url)) {
                    let tag = url
                        .path()
                        .strip_prefix("/millsydotdev/KinoraTV/releases/tag/")
                        .ok_or_else(blocked)?;
                    if !is_exact_official_update_url(&url)
                        || !exact_release_version(tag, &manifest.version)
                    {
                        return Err(blocked());
                    }
                }
            }
        }
        Ok(())
    }

    pub fn validate_asset(
        self,
        raw: &str,
        version: &str,
        allow_loopback: bool,
    ) -> Result<(), IngestError> {
        let blocked = || {
            IngestError::new(
                ErrorCode::Blocked,
                "Update package is outside the installed bundle's release lane.",
            )
        };
        let url = reqwest::Url::parse(raw).map_err(|_| blocked())?;
        if allow_loopback && self == Self::Production && is_loopback_update_url(&url) {
            return Ok(());
        }
        if !is_exact_official_update_url(&url) {
            return Err(blocked());
        }
        let (tag, asset) = release_download_parts(&url).ok_or_else(blocked)?;
        let allowed = match self {
            Self::Production => exact_release_version(tag, version),
            Self::Staging => tag == "staging-latest",
            Self::Unknown => false,
        };
        if allowed && asset != "latest.json" {
            Ok(())
        } else {
            Err(blocked())
        }
    }
}

fn is_exact_official_update_url(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}

fn is_loopback_update_url(url: &reqwest::Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && matches!(url.host_str(), Some("127.0.0.1" | "::1" | "[::1]"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

fn release_download_parts(url: &reqwest::Url) -> Option<(&str, &str)> {
    let rest = url
        .path()
        .strip_prefix("/millsydotdev/KinoraTV/releases/download/")?;
    let (tag, asset) = rest.split_once('/')?;
    if tag.is_empty()
        || asset.is_empty()
        || asset.contains('/')
        || tag.contains('%')
        || asset.to_ascii_lowercase().contains("%2f")
        || asset.to_ascii_lowercase().contains("%5c")
    {
        return None;
    }
    Some((tag, asset))
}

/// Official GitHub Releases API endpoint used to discover opt-in prereleases (since GitHub's
/// `/releases/latest` redirect never serves prereleases).
pub const GITHUB_RELEASES_API: &str =
    "https://api.github.com/repos/millsydotdev/KinoraTV/releases?per_page=15";

#[derive(Debug, Clone)]
struct CachedUpdateEntry {
    fetched_at: Instant,
    etag: Option<String>,
    result: UpdateCheckResult,
}

/// Thread-safe TTL + ETag cache that coalesces concurrent update checks.
#[derive(Default)]
pub struct UpdaterCache {
    entries: Mutex<HashMap<String, CachedUpdateEntry>>,
    check_lock: AsyncMutex<()>,
}

impl UpdaterCache {
    pub fn get_fresh(&self, key: &str, ttl: Duration) -> Option<UpdateCheckResult> {
        let map = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        let entry = map.get(key)?;
        if entry.fetched_at.elapsed() <= ttl {
            let mut res = entry.result.clone();
            res.cached = Some(true);
            return Some(res);
        }
        None
    }

    pub fn get_etag(&self, key: &str) -> Option<(Option<String>, UpdateCheckResult)> {
        let map = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        let entry = map.get(key)?;
        Some((entry.etag.clone(), entry.result.clone()))
    }

    fn remove(&self, key: &str) {
        self.entries
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(key);
    }

    pub fn put(&self, key: String, etag: Option<String>, result: UpdateCheckResult) {
        let mut map = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        map.insert(
            key,
            CachedUpdateEntry {
                fetched_at: Instant::now(),
                etag,
                result,
            },
        );
    }
}

/// Standard Tauri 2 update manifest structure published by GitHub Actions release workflows.
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct UpdateManifest {
    pub version: String,
    pub notes: Option<String>,
    #[serde(rename = "pub_date")]
    pub pub_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build_commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build_timestamp: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_url: Option<String>,
    pub platforms: HashMap<String, PlatformAsset>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub android: HashMap<String, AndroidAsset>,
}

/// Asset details for a specific operating system and architecture target.
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct PlatformAsset {
    pub signature: Option<String>,
    pub url: String,
}

/// Signed Android APK asset metadata published alongside desktop bundles in `latest.json`.
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct AndroidAsset {
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

/// Runtime packaging capability determining whether in-app binary replacement is supported.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InstallCapabilities {
    pub kind: &'static str,
    pub can_self_install: bool,
    pub hint: Option<&'static str>,
}

/// Structured outcome of an update check returned to the frontend.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    /// Status: "upToDate", "available", "unsupportedPlatform", or "error"
    pub status: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_date: Option<String>,
    pub release_notes: Option<String>,
    pub download_url: Option<String>,
    pub has_signature: bool,
    pub platform_key: String,
    pub platform_supported: bool,
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manifest_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cached: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub build_commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub same_version_refresh: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub can_self_install: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install_hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_build_commit: Option<String>,
}

#[derive(Deserialize, Debug)]
struct GitHubReleaseEntry {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubReleaseAsset>,
}

#[derive(Deserialize, Debug)]
struct GitHubReleaseAsset {
    name: String,
    #[serde(default)]
    size: Option<u64>,
    browser_download_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SelectedReleaseMeta {
    pub tag_name: String,
    pub manifest_url: String,
    pub release_url: Option<String>,
    pub asset_sizes: HashMap<String, u64>,
}

fn is_trusted_github_manifest_url(raw: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(raw.trim()) else {
        return false;
    };
    url.scheme() == "https"
        && matches!(url.host_str(), Some("github.com"))
        && (url
            .path()
            .starts_with("/millsydotdev/KinoraTV/releases/download/")
            || url.path() == "/millsydotdev/KinoraTV/releases/latest/download/latest.json")
        && url.path().ends_with("/latest.json")
}

/// Validates an update manifest URL before passing it to `tauri-plugin-updater`.
/// Production builds strictly accept only official HTTPS GitHub release `latest.json` URLs
/// for `millsydotdev/KinoraTV`. Local loopback endpoints are accepted only under `cfg!(test)`
/// or `loopback-fixtures` dev builds for controlled local release fixture testing.
pub fn is_trusted_manifest_endpoint(
    raw: &str,
    allow_loopback: bool,
) -> Result<reqwest::Url, IngestError> {
    let trimmed = raw.trim();
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| {
        IngestError::new(
            ErrorCode::InvalidUrl,
            "Update manifest address is not a valid URL.",
        )
    })?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(IngestError::new(
            ErrorCode::InvalidUrl,
            "Update manifest address must not embed credentials.",
        ));
    }
    if is_trusted_github_manifest_url(trimmed) {
        return Ok(parsed);
    }
    if allow_loopback
        && matches!(parsed.scheme(), "http" | "https")
        && matches!(parsed.host_str(), Some("127.0.0.1" | "::1" | "[::1]"))
        && parsed.path().ends_with(".json")
    {
        return Ok(parsed);
    }
    Err(IngestError::new(
        ErrorCode::Blocked,
        "Update endpoint must be an official HTTPS Kinora GitHub release manifest.",
    ))
}

/// Selects the highest-SemVer release with a trusted `latest.json` manifest asset from a GitHub
/// Releases API payload, enforcing channel compatibility (`stable` vs opt-in `prerelease`).
#[allow(dead_code)]
pub fn select_best_manifest_url_from_github_releases(
    releases_json: &str,
    current_version: &str,
    allow_prereleases: bool,
) -> Result<Option<(String, String)>, IngestError> {
    Ok(select_best_release_from_github_releases(
        releases_json,
        current_version,
        allow_prereleases,
        false,
    )?
    .map(|m| (m.tag_name, m.manifest_url)))
}

pub fn select_best_release_from_github_releases(
    releases_json: &str,
    current_version: &str,
    allow_prereleases: bool,
    allow_loopback_urls: bool,
) -> Result<Option<SelectedReleaseMeta>, IngestError> {
    let releases: Vec<GitHubReleaseEntry> = serde_json::from_str(releases_json).map_err(|e| {
        IngestError::new(
            ErrorCode::Network,
            format!("GitHub releases response could not be parsed: {e}"),
        )
    })?;

    let mut best: Option<SelectedReleaseMeta> = None;

    for rel in releases {
        if rel.draft {
            continue;
        }
        let Some(ver) = parse_semver_full(&rel.tag_name) else {
            continue;
        };
        let is_pre = rel.prerelease || ver.is_prerelease();
        if is_pre && !allow_prereleases {
            // Stable installs never select prereleases unless explicitly opted in
            if !parse_semver_full(current_version)
                .map(|c| c.is_prerelease())
                .unwrap_or(false)
            {
                continue;
            }
        }
        if !is_channel_compatible(&rel.tag_name, current_version, allow_prereleases) {
            continue;
        }

        let Some(asset) = rel.assets.iter().find(|a| {
            a.name == "latest.json"
                && is_trusted_manifest_endpoint(&a.browser_download_url, allow_loopback_urls)
                    .is_ok()
        }) else {
            continue;
        };

        let replace = match &best {
            None => true,
            Some(prev) => is_newer(&rel.tag_name, &prev.tag_name),
        };
        if replace {
            let mut asset_sizes = HashMap::new();
            for a in &rel.assets {
                if let Some(sz) = a.size {
                    asset_sizes.insert(a.browser_download_url.clone(), sz);
                    asset_sizes.insert(a.name.clone(), sz);
                }
            }
            best = Some(SelectedReleaseMeta {
                tag_name: rel.tag_name.clone(),
                manifest_url: asset.browser_download_url.clone(),
                release_url: rel.html_url.clone(),
                asset_sizes,
            });
        }
    }

    Ok(best)
}

/// Parsed Semantic Version according to SemVer 2.0.0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
    pub prerelease: Option<String>,
    pub build: Option<String>,
}

impl SemVer {
    pub fn is_prerelease(&self) -> bool {
        self.prerelease.is_some()
    }
}

/// Parses a version string like "v1.2.3", "0.5.0-rc.1", or "1.0.0+build.1" into SemVer.
pub fn parse_semver_full(version_str: &str) -> Option<SemVer> {
    // One optional tag prefix is intentional; repeated prefixes and malformed
    // numeric or identifier fields are not release versions.
    let trimmed = version_str.trim();
    let clean = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let (without_build, build) = clean
        .split_once('+')
        .map_or((clean, None), |(base, ids)| (base, Some(ids)));
    let (numeric_part, prerelease) = without_build
        .split_once('-')
        .map_or((without_build, None), |(base, ids)| (base, Some(ids)));

    fn numeric(part: &str) -> Option<u32> {
        if part.is_empty()
            || !part.bytes().all(|byte| byte.is_ascii_digit())
            || (part.len() > 1 && part.starts_with('0'))
        {
            return None;
        }
        part.parse().ok()
    }
    fn valid_identifiers(ids: &str, prerelease: bool) -> bool {
        ids.split('.').all(|id| {
            !id.is_empty()
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                && !(prerelease
                    && id.len() > 1
                    && id.starts_with('0')
                    && id.bytes().all(|byte| byte.is_ascii_digit()))
        })
    }
    if build.is_some_and(|ids| !valid_identifiers(ids, false))
        || prerelease.is_some_and(|ids| !valid_identifiers(ids, true))
    {
        return None;
    }
    let mut nums = numeric_part.split('.');
    let (major, minor, patch) = (
        numeric(nums.next()?)?,
        numeric(nums.next()?)?,
        numeric(nums.next()?)?,
    );
    if nums.next().is_some() {
        return None;
    }
    Some(SemVer {
        major,
        minor,
        patch,
        prerelease: prerelease.map(str::to_owned),
        build: build.map(str::to_owned),
    })
}

/// Parses a version string into numeric (major, minor, patch) for backward compatibility.
#[allow(dead_code)]
pub fn parse_semver(version_str: &str) -> Option<(u32, u32, u32)> {
    parse_semver_full(version_str).map(|s| (s.major, s.minor, s.patch))
}

fn compare_prerelease_identifiers(r_pre: &str, c_pre: &str) -> std::cmp::Ordering {
    let r_parts: Vec<&str> = r_pre.split('.').collect();
    let c_parts: Vec<&str> = c_pre.split('.').collect();
    let min_len = r_parts.len().min(c_parts.len());
    for i in 0..min_len {
        let r = r_parts[i];
        let c = c_parts[i];
        if r != c {
            // Numeric prerelease identifiers have no SemVer length limit.
            // The parser already rejects leading zeros, so length + lexical
            // comparison gives numeric ordering without integer overflow.
            let rn = r.bytes().all(|byte| byte.is_ascii_digit());
            let cn = c.bytes().all(|byte| byte.is_ascii_digit());
            return match (rn, cn) {
                (true, true) => r.len().cmp(&c.len()).then_with(|| r.cmp(c)),
                (true, false) => std::cmp::Ordering::Less,
                (false, true) => std::cmp::Ordering::Greater,
                (false, false) => r.cmp(c),
            };
        }
    }
    r_parts.len().cmp(&c_parts.len())
}

/// Returns true if `remote` is strictly newer than `current` according to SemVer 2.0.0.
pub fn is_newer(remote: &str, current: &str) -> bool {
    let (r, c) = match (parse_semver_full(remote), parse_semver_full(current)) {
        (Some(r), Some(c)) => (r, c),
        _ => return false,
    };

    if (r.major, r.minor, r.patch) != (c.major, c.minor, c.patch) {
        return (r.major, r.minor, r.patch) > (c.major, c.minor, c.patch);
    }

    match (r.prerelease, c.prerelease) {
        (None, Some(_)) => true, // Normal version has higher precedence than prerelease
        (Some(_), None) => false,
        (None, None) => false,
        (Some(r_pre), Some(c_pre)) => {
            compare_prerelease_identifiers(&r_pre, &c_pre) == std::cmp::Ordering::Greater
        }
    }
}

/// Enforces channel separation: stable installations never receive prerelease updates.
pub fn is_channel_compatible(remote: &str, current: &str, allow_prereleases: bool) -> bool {
    let (r, c) = match (parse_semver_full(remote), parse_semver_full(current)) {
        (Some(r), Some(c)) => (r, c),
        _ => return false,
    };

    c.is_prerelease() || !r.is_prerelease() || allow_prereleases
}

/// Identifies the build channel from version and profile.
#[allow(dead_code)]
pub fn version_channel(version_str: &str, profile: &str) -> &'static str {
    if profile == "debug" {
        return "development";
    }
    let Some(version) = parse_semver_full(version_str) else {
        return "unknown";
    };
    let Some(pre) = version.prerelease else {
        return "stable";
    };
    let lower = pre.to_ascii_lowercase();
    let first = lower.split('.').next().unwrap_or("");
    if first == "dev" {
        "development"
    } else if first == "alpha" {
        "alpha"
    } else if first == "beta" {
        "beta"
    } else if first == "rc" {
        "release-candidate"
    } else {
        "prerelease"
    }
}

/// Returns the standard platform key matching Tauri updater asset matrices.
pub fn current_platform_key() -> &'static str {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "linux-x86_64"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "linux-aarch64"
    }
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "windows-x86_64"
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        "windows-aarch64"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "darwin-x86_64"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "darwin-aarch64"
    }
    #[cfg(target_os = "android")]
    {
        "android-universal"
    }
    #[cfg(not(any(
        all(
            target_os = "linux",
            any(target_arch = "x86_64", target_arch = "aarch64")
        ),
        all(
            target_os = "windows",
            any(target_arch = "x86_64", target_arch = "aarch64")
        ),
        all(
            target_os = "macos",
            any(target_arch = "x86_64", target_arch = "aarch64")
        ),
        target_os = "android",
    )))]
    {
        "unknown"
    }
}

/// Detects whether this runtime installation supports in-app self-replacement.
/// On Linux, `tauri-plugin-updater` can only replace an AppImage; Flatpak, DEB, RPM,
/// and AUR installs must update through their store or package manager.
pub fn detect_install_capabilities(
    os: &str,
    has_appimage_env: bool,
    has_flatpak_env: bool,
    exe_path: Option<&str>,
) -> InstallCapabilities {
    match os {
        "windows" => InstallCapabilities {
            kind: "windows-installer",
            can_self_install: true,
            hint: None,
        },
        "macos" => InstallCapabilities {
            kind: "macos-bundle",
            can_self_install: true,
            hint: None,
        },
        "android" => InstallCapabilities {
            kind: "android-apk",
            can_self_install: false,
            hint: Some(
                "Download the signed APK from GitHub Releases or update through your app store.",
            ),
        },
        "linux" => {
            if has_flatpak_env {
                InstallCapabilities {
                    kind: "linux-flatpak",
                    can_self_install: false,
                    hint: Some(
                        "Installed via Flatpak. Update in your software center or run: flatpak update io.github.millsydotdev.kinora",
                    ),
                }
            } else if has_appimage_env {
                InstallCapabilities {
                    kind: "linux-appimage",
                    can_self_install: true,
                    hint: None,
                }
            } else if exe_path.is_some_and(|p| {
                p.starts_with("/usr/bin/")
                    || p.starts_with("/usr/local/bin/")
                    || p.starts_with("/opt/")
            }) {
                InstallCapabilities {
                    kind: "linux-package",
                    can_self_install: false,
                    hint: Some(
                        "Installed as a system package. Update via your package manager (apt, dnf, or AUR) or download from GitHub Releases.",
                    ),
                }
            } else {
                InstallCapabilities {
                    kind: "linux-binary",
                    can_self_install: false,
                    hint: Some(
                        "In-app self-update requires the Kinora AppImage. Download the latest release from GitHub.",
                    ),
                }
            }
        }
        _ => InstallCapabilities {
            kind: "unknown",
            can_self_install: false,
            hint: Some("Download the latest release from GitHub Releases."),
        },
    }
}

/// Returns the packaging and self-update capabilities for the currently running binary.
pub fn current_install_capabilities() -> InstallCapabilities {
    let has_appimage = std::env::var_os("APPIMAGE").is_some_and(|v| !v.is_empty());
    let has_flatpak = std::env::var_os("FLATPAK_ID").is_some_and(|v| !v.is_empty());
    let exe_path = std::env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().into_owned());
    detect_install_capabilities(
        std::env::consts::OS,
        has_appimage,
        has_flatpak,
        exe_path.as_deref(),
    )
}

/// Builds the canonical official GitHub Release tag URL for a version string.
pub fn default_release_url(version: &str) -> Option<String> {
    parse_semver_full(version)?;
    let trimmed = version.trim();
    let clean = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    Some(format!(
        "https://github.com/millsydotdev/KinoraTV/releases/tag/v{clean}"
    ))
}

/// Returns the compiled 8-character Git commit hash for this binary, if available.
pub fn current_build_commit() -> Option<&'static str> {
    option_env!("GIT_COMMIT_HASH").filter(|s| !s.trim().is_empty())
}

/// Returns the compiled HEAD commit Unix timestamp for this binary, if available.
pub fn current_build_timestamp() -> Option<i64> {
    option_env!("KINORA_BUILD_TIMESTAMP").and_then(|s| s.trim().parse::<i64>().ok())
}

/// Full identity, not merely SemVer precedence (build metadata is identity-bearing).
pub fn exact_release_version(left: &str, right: &str) -> bool {
    matches!((parse_semver_full(left), parse_semver_full(right)), (Some(a), Some(b)) if a == b)
}

pub fn valid_build_commit(commit: &str) -> bool {
    commit.len() == 8 && commit.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// A chosen update must still be exactly the update authorized by the user
/// when the native installer reads its manifest. No omitted commit may
/// silently authorize a manifest that now advertises a different build.
#[cfg(any(feature = "desktop", test))]
pub fn matches_selected_update(
    manifest: &UpdateManifest,
    expected_version: &str,
    expected_commit: Option<&str>,
) -> bool {
    exact_release_version(&manifest.version, expected_version)
        && match (manifest.build_commit.as_deref(), expected_commit) {
            (Some(actual), Some(expected)) => {
                valid_build_commit(actual) && valid_build_commit(expected) && actual == expected
            }
            _ => false,
        }
}

/// Verify the freshly retrieved manifest is the explicitly selected build and
/// that its channel is eligible. This runs before a package is downloaded.
#[cfg(any(feature = "desktop", test))]
pub fn validate_install_selection(
    manifest: &UpdateManifest,
    current_version: &str,
    expected_version: &str,
    expected_commit: &str,
    allow_prereleases: bool,
) -> Result<(), IngestError> {
    if parse_semver_full(current_version).is_none()
        || !matches_selected_update(manifest, expected_version, Some(expected_commit))
    {
        return Err(IngestError::new(
            ErrorCode::InvalidUrl,
            "Installed version or selected release identity could not be verified. Check for updates again.",
        ));
    }
    if !is_channel_compatible(&manifest.version, current_version, allow_prereleases) {
        return Err(IngestError::new(
            ErrorCode::Blocked,
            "The selected release is not available on this update channel.",
        ));
    }
    Ok(())
}

/// Returns true when a manifest carries the same exact version as the installed app,
/// a different build commit hash, and a strictly newer commit timestamp.
/// Never triggers on older builds, identical commits, or manifests lacking build metadata.
pub fn is_newer_same_version_build(
    manifest: &UpdateManifest,
    current_version: &str,
    current_commit: Option<&str>,
    current_timestamp: Option<i64>,
) -> bool {
    let (Some(r), Some(c)) = (
        parse_semver_full(&manifest.version),
        parse_semver_full(current_version),
    ) else {
        return false;
    };
    if r != c {
        return false;
    }

    let Some(remote_commit) = manifest
        .build_commit
        .as_deref()
        .filter(|s| valid_build_commit(s))
    else {
        return false;
    };
    let Some(local_commit) = current_commit.filter(|s| valid_build_commit(s)) else {
        return false;
    };
    if remote_commit.eq_ignore_ascii_case(local_commit) {
        return false;
    }

    match (manifest.build_timestamp, current_timestamp) {
        (Some(remote_ts), Some(local_ts)) => remote_ts > local_ts,
        _ => false,
    }
}

/// Evaluates a parsed manifest against the local application version and platform.
#[allow(dead_code)]
pub fn evaluate_manifest(manifest: &UpdateManifest, current_version: &str) -> UpdateCheckResult {
    evaluate_manifest_with_options(manifest, current_version, false)
}

/// Evaluates a parsed manifest with explicit channel opt-in (stable vs prerelease).
pub fn evaluate_manifest_with_options(
    manifest: &UpdateManifest,
    current_version: &str,
    allow_prereleases: bool,
) -> UpdateCheckResult {
    evaluate_manifest_with_build(
        manifest,
        current_version,
        allow_prereleases,
        current_build_commit(),
        current_build_timestamp(),
    )
}

/// Evaluates a parsed manifest with explicit build commit and timestamp context.
pub fn evaluate_manifest_with_build(
    manifest: &UpdateManifest,
    current_version: &str,
    allow_prereleases: bool,
    local_commit: Option<&str>,
    local_timestamp: Option<i64>,
) -> UpdateCheckResult {
    evaluate_manifest_for_target(
        manifest,
        current_version,
        allow_prereleases,
        local_commit,
        local_timestamp,
        current_platform_key(),
        current_install_capabilities(),
    )
}

/// Evaluates a parsed manifest for an explicit platform key and packaging capability.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_manifest_for_target(
    manifest: &UpdateManifest,
    current_version: &str,
    allow_prereleases: bool,
    local_commit: Option<&str>,
    local_timestamp: Option<i64>,
    platform: &str,
    caps: InstallCapabilities,
) -> UpdateCheckResult {
    if parse_semver_full(&manifest.version).is_none()
        || parse_semver_full(current_version).is_none()
    {
        return UpdateCheckResult {
            status: "error".into(),
            current_version: current_version.to_owned(),
            latest_version: None,
            release_date: None,
            release_notes: None,
            download_url: None,
            has_signature: false,
            platform_key: platform.into(),
            platform_supported: false,
            error: Some("Could not verify the installed or release version.".into()),
            manifest_url: None,
            asset_size_bytes: None,
            release_url: None,
            cached: None,
            build_commit: None,
            same_version_refresh: None,
            install_kind: Some(caps.kind.into()),
            can_self_install: Some(false),
            install_hint: caps.hint.map(str::to_owned),
            current_build_commit: local_commit
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned),
        };
    }
    let channel_compatible =
        is_channel_compatible(&manifest.version, current_version, allow_prereleases);
    let semver_newer = channel_compatible && is_newer(&manifest.version, current_version);
    let same_ver_refresh = channel_compatible
        && !semver_newer
        && is_newer_same_version_build(manifest, current_version, local_commit, local_timestamp);
    let newer = semver_newer || same_ver_refresh;
    let fallback_release_url = manifest
        .release_url
        .clone()
        .filter(|u| !u.trim().is_empty())
        .or_else(|| default_release_url(&manifest.version));
    let current_build_commit = local_commit
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    if platform == "android-universal" {
        let android_asset = manifest.android.get("kinora-tv");
        let download_url = android_asset
            .map(|a| a.url.clone())
            .or_else(|| fallback_release_url.clone());
        return UpdateCheckResult {
            status: if newer { "available" } else { "upToDate" }.into(),
            current_version: current_version.to_owned(),
            latest_version: Some(manifest.version.clone()),
            release_date: manifest.pub_date.clone(),
            release_notes: manifest.notes.clone(),
            download_url,
            has_signature: false,
            platform_key: platform.into(),
            platform_supported: true,
            error: None,
            manifest_url: None,
            asset_size_bytes: None,
            release_url: fallback_release_url,
            cached: None,
            build_commit: manifest.build_commit.clone(),
            same_version_refresh: if newer && same_ver_refresh {
                Some(true)
            } else {
                None
            },
            install_kind: Some(caps.kind.into()),
            can_self_install: Some(false),
            install_hint: caps.hint.map(str::to_owned),
            current_build_commit,
        };
    }

    let asset = manifest.platforms.get(platform);
    let has_build_identity = manifest
        .build_commit
        .as_deref()
        .is_some_and(valid_build_commit);
    let self_install = caps.can_self_install && has_build_identity;
    let install_hint = if caps.can_self_install && !has_build_identity {
        Some(
            "This release has no verified build identifier. Download the release manually."
                .to_owned(),
        )
    } else {
        caps.hint.map(str::to_owned)
    };

    if newer {
        if let Some(target_asset) = asset {
            UpdateCheckResult {
                status: "available".into(),
                current_version: current_version.to_owned(),
                latest_version: Some(manifest.version.clone()),
                release_date: manifest.pub_date.clone(),
                release_notes: manifest.notes.clone(),
                download_url: Some(target_asset.url.clone()),
                has_signature: target_asset
                    .signature
                    .as_deref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false),
                platform_key: platform.into(),
                platform_supported: true,
                error: None,
                manifest_url: None,
                asset_size_bytes: None,
                release_url: fallback_release_url,
                cached: None,
                build_commit: manifest.build_commit.clone(),
                same_version_refresh: if same_ver_refresh { Some(true) } else { None },
                install_kind: Some(caps.kind.into()),
                can_self_install: Some(self_install),
                install_hint,
                current_build_commit,
            }
        } else {
            UpdateCheckResult {
                status: "unsupportedPlatform".into(),
                current_version: current_version.to_owned(),
                latest_version: Some(manifest.version.clone()),
                release_date: manifest.pub_date.clone(),
                release_notes: manifest.notes.clone(),
                download_url: None,
                has_signature: false,
                platform_key: platform.into(),
                platform_supported: false,
                error: Some(format!(
                    "Release {} exists but has no package for platform {platform}.",
                    manifest.version
                )),
                manifest_url: None,
                asset_size_bytes: None,
                release_url: fallback_release_url,
                cached: None,
                build_commit: manifest.build_commit.clone(),
                same_version_refresh: if same_ver_refresh { Some(true) } else { None },
                install_kind: Some(caps.kind.into()),
                can_self_install: Some(false),
                install_hint: caps.hint.map(str::to_owned),
                current_build_commit,
            }
        }
    } else {
        UpdateCheckResult {
            status: "upToDate".into(),
            current_version: current_version.to_owned(),
            latest_version: Some(manifest.version.clone()),
            release_date: manifest.pub_date.clone(),
            release_notes: manifest.notes.clone(),
            download_url: asset.map(|a| a.url.clone()),
            has_signature: asset
                .and_then(|a| a.signature.as_deref())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false),
            platform_key: platform.into(),
            platform_supported: asset.is_some(),
            error: None,
            manifest_url: None,
            asset_size_bytes: None,
            release_url: fallback_release_url,
            cached: None,
            build_commit: manifest.build_commit.clone(),
            same_version_refresh: None,
            install_kind: Some(caps.kind.into()),
            can_self_install: Some(self_install),
            install_hint,
            current_build_commit,
        }
    }
}

/// Checks the release manifest for updates through Kinora's guarded HTTP client (uncached convenience).
#[allow(dead_code)]
pub async fn check_for_updates(
    endpoint_override: Option<String>,
    current_version: &str,
    allow_prereleases: bool,
) -> Result<UpdateCheckResult, IngestError> {
    let cache = UpdaterCache::default();
    check_for_updates_cached(
        &cache,
        endpoint_override,
        current_version,
        allow_prereleases,
        true,
    )
    .await
}

/// Checks for updates with TTL + ETag caching, rate-limit propagation, and prerelease discovery.
pub async fn check_for_updates_cached(
    cache: &UpdaterCache,
    endpoint_override: Option<String>,
    current_version: &str,
    allow_prereleases: bool,
    force: bool,
) -> Result<UpdateCheckResult, IngestError> {
    check_for_updates_in_lane(
        cache,
        UpdateBundleLane::Production,
        endpoint_override,
        current_version,
        allow_prereleases,
        force,
    )
    .await
}

pub async fn check_for_updates_in_lane(
    cache: &UpdaterCache,
    lane: UpdateBundleLane,
    endpoint_override: Option<String>,
    current_version: &str,
    allow_prereleases: bool,
    force: bool,
) -> Result<UpdateCheckResult, IngestError> {
    if !lane.updates_enabled() {
        return Err(IngestError::new(
            ErrorCode::Blocked,
            "Updates are disabled for this installed bundle.",
        ));
    }
    let endpoint_override = lane.endpoint(endpoint_override.as_deref(), false)?;
    let policy = Policy::updater();
    check_for_updates_with_lane(
        cache,
        endpoint_override,
        GITHUB_RELEASES_API,
        DEFAULT_UPDATE_ENDPOINT,
        current_version,
        lane.allow_prereleases(allow_prereleases),
        force,
        &policy,
        false,
        Some(lane),
    )
    .await
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub async fn check_for_updates_with_policy(
    cache: &UpdaterCache,
    endpoint_override: Option<String>,
    releases_api_url: &str,
    default_endpoint: &str,
    current_version: &str,
    allow_prereleases: bool,
    force: bool,
    policy: &Policy,
    allow_loopback_urls: bool,
) -> Result<UpdateCheckResult, IngestError> {
    check_for_updates_with_lane(
        cache,
        endpoint_override,
        releases_api_url,
        default_endpoint,
        current_version,
        allow_prereleases,
        force,
        policy,
        allow_loopback_urls,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn check_for_updates_with_lane(
    cache: &UpdaterCache,
    endpoint_override: Option<String>,
    releases_api_url: &str,
    default_endpoint: &str,
    current_version: &str,
    allow_prereleases: bool,
    force: bool,
    policy: &Policy,
    allow_loopback_urls: bool,
    lane: Option<UpdateBundleLane>,
) -> Result<UpdateCheckResult, IngestError> {
    let base_cache_key = format!(
        "{}|{}|{}",
        endpoint_override.as_deref().unwrap_or("default"),
        current_version,
        allow_prereleases
    );
    let cache_key = lane.map_or_else(
        || base_cache_key.clone(),
        |mode| format!("{mode:?}|{base_cache_key}"),
    );

    let _check_guard = cache.check_lock.lock().await;
    if !force {
        if let Some(fresh) = cache.get_fresh(&cache_key, UPDATE_CACHE_TTL) {
            return Ok(fresh);
        }
    }

    let prior = cache.get_etag(&cache_key);
    let current_is_prerelease = parse_semver_full(current_version)
        .map(|v| v.is_prerelease())
        .unwrap_or(false);

    let mut selected_meta: Option<SelectedReleaseMeta> = None;

    let resolved_endpoint = if let Some(custom) = endpoint_override {
        custom
    } else if allow_prereleases || current_is_prerelease {
        match fetch::fetch_updater_json_with_policy(releases_api_url, None, policy).await {
            Ok(UpdaterHttpReply::Ok { body, .. }) => {
                match select_best_release_from_github_releases(
                    &body,
                    current_version,
                    true,
                    allow_loopback_urls,
                )? {
                    Some(meta) => {
                        let url = meta.manifest_url.clone();
                        selected_meta = Some(meta);
                        url
                    }
                    None => default_endpoint.to_string(),
                }
            }
            Ok(UpdaterHttpReply::NotModified) => default_endpoint.to_string(),
            Err(e) if e.code == ErrorCode::Busy => return Err(e),
            Err(_) => default_endpoint.to_string(),
        }
    } else {
        default_endpoint.to_string()
    };

    if let Some(lane) = lane {
        if let Err(error) = lane.endpoint(Some(&resolved_endpoint), allow_loopback_urls) {
            cache.remove(&cache_key);
            return Err(error);
        }
    }
    // ETags belong to the exact selected endpoint and release identity.
    let prior = prior.filter(|(_, result)| {
        result.manifest_url.as_deref() == Some(resolved_endpoint.as_str())
            && selected_meta.as_ref().is_none_or(|meta| {
                result
                    .latest_version
                    .as_deref()
                    .is_some_and(|version| exact_release_version(version, &meta.tag_name))
            })
    });
    let prev_etag = prior.as_ref().and_then(|(e, _)| e.as_deref());
    let reply =
        fetch::fetch_updater_json_with_policy(&resolved_endpoint, prev_etag, policy).await?;

    let (json_text, new_etag) = match reply {
        UpdaterHttpReply::NotModified => {
            if let Some((etag, mut cached_res)) = prior {
                cached_res.cached = Some(true);
                cache.put(cache_key, etag, cached_res.clone());
                return Ok(cached_res);
            }
            return Err(IngestError::new(
                ErrorCode::Network,
                "Release server returned 304 Not Modified without a cached manifest.",
            ));
        }
        UpdaterHttpReply::Ok { body, etag } => (body, etag),
    };

    let manifest: UpdateManifest = serde_json::from_str(&json_text).map_err(|e| {
        IngestError::new(
            ErrorCode::Network,
            format!("Update manifest structure is invalid: {e}"),
        )
    })?;

    if selected_meta
        .as_ref()
        .is_some_and(|meta| !exact_release_version(&meta.tag_name, &manifest.version))
    {
        // Once a forced refresh has observed a different release identity,
        // do not return an old apparently valid offer on a subsequent TTL hit.
        cache.remove(&cache_key);
        return Err(IngestError::new(
            ErrorCode::InvalidUrl,
            "Selected release tag does not match its update manifest version.",
        ));
    }

    if let Some(lane) = lane {
        if let Err(error) =
            lane.validate_manifest_for_endpoint(&resolved_endpoint, &manifest, allow_loopback_urls)
        {
            cache.remove(&cache_key);
            return Err(error);
        }
    }
    let mut result = evaluate_manifest_with_options(&manifest, current_version, allow_prereleases);
    if lane == Some(UpdateBundleLane::Staging) && result.status != "error" {
        result.release_url = Some(STAGING_RELEASE_URL.to_owned());
    }
    if result.status != "error" {
        result.manifest_url = Some(resolved_endpoint);
    }
    result.cached = Some(false);
    if let Some(meta) = selected_meta.as_ref().filter(|_| result.status != "error") {
        if meta.release_url.is_some() {
            result.release_url = meta.release_url.clone();
        }
        if let Some(dl) = &result.download_url {
            if let Some(sz) = meta.asset_sizes.get(dl) {
                result.asset_size_bytes = Some(*sz);
            } else if let Some(fname) = dl.rsplit('/').next() {
                if let Some(sz) = meta.asset_sizes.get(fname) {
                    result.asset_size_bytes = Some(*sz);
                }
            }
        }
    }

    cache.put(cache_key, new_etag, result.clone());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_compares_semver_accurately() {
        assert_eq!(parse_semver("0.1.0"), Some((0, 1, 0)));
        assert_eq!(parse_semver("v1.20.5"), Some((1, 20, 5)));
        assert_eq!(parse_semver("2.0.0-rc1"), Some((2, 0, 0)));
        assert_eq!(parse_semver("invalid"), None);

        assert!(is_newer("0.2.0", "0.1.0"));
        assert!(is_newer("1.0.0", "0.9.9"));
        assert!(is_newer("0.1.1", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.2.0"));
    }

    #[test]
    fn parses_semver_full_with_prerelease_and_build_metadata() {
        let v1 = parse_semver_full("1.2.3-rc.1+20261116").unwrap();
        assert_eq!((v1.major, v1.minor, v1.patch), (1, 2, 3));
        assert_eq!(v1.prerelease.as_deref(), Some("rc.1"));
        assert_eq!(v1.build.as_deref(), Some("20261116"));
        assert!(v1.is_prerelease());

        let v2 = parse_semver_full("v0.5.0").unwrap();
        assert_eq!((v2.major, v2.minor, v2.patch), (0, 5, 0));
        assert!(!v2.is_prerelease());
    }

    #[test]
    fn rejects_malformed_release_versions_and_preserves_large_prerelease_order() {
        for invalid in [
            "",
            "v",
            "vv1.2.3",
            "vV1.2.3",
            "1.2",
            "1.2.3.4",
            "01.2.3",
            "1.02.3",
            "1.2.03",
            "1.2.3-",
            "1.2.3+",
            "1.2.3-alpha..1",
            "1.2.3-alpha.01",
            "1.2.3+build..1",
            "1.2.3+one+two",
            "1.2.3-α",
            "1.2.3+bad_value",
            "4294967296.0.0",
            "+1.2.3",
        ] {
            assert!(parse_semver_full(invalid).is_none(), "{invalid}");
            assert!(!is_newer(invalid, "0.0.0"), "{invalid}");
            assert!(!is_channel_compatible("2.0.0", invalid, true), "{invalid}");
        }
        assert!(parse_semver_full("V1.2.3-alpha-1.0+001").is_some());
        assert!(parse_semver_full("4294967295.0.0").is_some());
        assert!(is_newer(
            "1.0.0-100000000000000000000",
            "1.0.0-99999999999999999999"
        ));
        assert!(is_newer("1.0.0-alpha", "1.0.0-99999999999999999999"));
        assert!(!is_newer("1.0.0+new", "1.0.0+old"));
        assert_eq!(version_channel("1.0.0+build-rc", "release"), "stable");
        assert_eq!(version_channel("1.0.0-preview", "release"), "prerelease");
        assert_eq!(version_channel("1.0", "release"), "unknown");
    }

    #[test]
    fn an_invalid_manifest_or_installed_version_is_not_reported_up_to_date() {
        let malformed =
            serde_json::from_str::<UpdateManifest>(r#"{"version":"1.2","platforms":{}}"#).unwrap();
        let valid = serde_json::from_str::<UpdateManifest>(r#"{"version":"1.2.3","platforms":{}}"#)
            .unwrap();
        for (manifest, installed) in [(&malformed, "1.0.0"), (&valid, "vv1.0.0")] {
            let result = evaluate_manifest(manifest, installed);
            assert_eq!(result.status, "error");
            assert!(result.latest_version.is_none());
            assert!(result.release_url.is_none());
            assert!(result.download_url.is_none());
        }
        assert!(default_release_url("vv1.2.3").is_none());
    }

    #[test]
    fn exact_release_identity_and_commit_cannot_be_replaced_after_selection() {
        let manifest: UpdateManifest = serde_json::from_str(
            r#"{"version":"0.7.1-rc.1+source","build_commit":"1234abcd","platforms":{}}"#,
        )
        .unwrap();
        assert!(matches_selected_update(
            &manifest,
            "v0.7.1-rc.1+source",
            Some("1234abcd")
        ));
        for wrong in [
            "0.7.1",
            "0.7.1-rc.2+source",
            "0.7.1-rc.1+other",
            "0.7.1-rc.1",
            "0.7.1-rc.01+source",
        ] {
            assert!(
                !matches_selected_update(&manifest, wrong, Some("1234abcd")),
                "{wrong}"
            );
        }
        assert!(!matches_selected_update(&manifest, &manifest.version, None));
        assert!(!matches_selected_update(
            &manifest,
            &manifest.version,
            Some("1234abce")
        ));
        assert!(!matches_selected_update(
            &manifest,
            &manifest.version,
            Some("malformed")
        ));
        assert!(!exact_release_version("0.7.1+", "0.7.1+"));
        assert_eq!(version_channel("0.7.1-rcother", "release"), "prerelease");
        assert_eq!(version_channel("0.7.1-devtool", "release"), "prerelease");
    }

    #[test]
    fn install_selection_requires_exact_version_commit_and_channel() {
        let mut manifest: UpdateManifest = serde_json::from_str(
            r#"{"version":"0.7.1-rc.1+source","build_commit":"1234abcd","platforms":{}}"#,
        )
        .unwrap();
        let expected = "v0.7.1-rc.1+source";
        assert!(validate_install_selection(&manifest, "0.7.0", expected, "1234abcd", true).is_ok());
        assert!(
            validate_install_selection(&manifest, "0.7.0-rc.1", expected, "1234abcd", false)
                .is_ok()
        );
        assert_eq!(
            validate_install_selection(&manifest, "0.7.0", expected, "1234abcd", false)
                .unwrap_err()
                .code,
            ErrorCode::Blocked
        );
        for installed in ["0.7", "vv0.7.0"] {
            assert_eq!(
                validate_install_selection(&manifest, installed, expected, "1234abcd", true)
                    .unwrap_err()
                    .code,
                ErrorCode::InvalidUrl
            );
        }
        for bad in ["1234abce", "", "1234abc", "1234abcz", " 1234abcd"] {
            assert!(
                validate_install_selection(&manifest, "0.7.0", expected, bad, true).is_err(),
                "{bad}"
            );
        }
        manifest.build_commit = None;
        assert!(!matches_selected_update(&manifest, expected, None));
        assert!(
            validate_install_selection(&manifest, "0.7.0", expected, "1234abcd", true).is_err()
        );
        manifest.version = "0.7.1".into();
        let caps = InstallCapabilities {
            kind: "linux-appimage",
            can_self_install: true,
            hint: None,
        };
        manifest.platforms.insert("linux-x86_64".into(), PlatformAsset { signature: Some("fixture".into()), url: "https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.1/Kinora.AppImage".into() });
        let manual = evaluate_manifest_for_target(
            &manifest,
            "0.7.0",
            false,
            None,
            None,
            "linux-x86_64",
            caps,
        );
        assert_eq!(manual.status, "available");
        assert_eq!(manual.can_self_install, Some(false));
        assert!(manual.install_hint.unwrap().contains("build identifier"));
        manifest.build_commit = Some("1234abcd".into());
        assert_eq!(
            evaluate_manifest_for_target(
                &manifest,
                "0.7.0",
                false,
                None,
                None,
                "linux-x86_64",
                caps
            )
            .can_self_install,
            Some(true)
        );

        // Exact version identity includes build metadata, and refreshes need
        // two valid 8-hex commit identities and a strictly newer timestamp.
        manifest.version = "0.7.1+source".into();
        manifest.build_timestamp = Some(20);
        assert!(is_newer_same_version_build(
            &manifest,
            "v0.7.1+source",
            Some("1234abce"),
            Some(10)
        ));
        assert!(!is_newer_same_version_build(
            &manifest,
            "0.7.1+other",
            Some("1234abce"),
            Some(10)
        ));
        assert!(!is_newer_same_version_build(
            &manifest,
            "0.7.1+source",
            Some("1234abc"),
            Some(10)
        ));
        assert!(!is_newer_same_version_build(
            &manifest,
            "0.7.1+source",
            Some("1234abce"),
            Some(20)
        ));
    }

    #[test]
    fn evaluates_semver_precedence_rules() {
        // Normal version has higher precedence than a prerelease of the same version
        assert!(is_newer("1.0.0", "1.0.0-rc.1"));
        assert!(!is_newer("1.0.0-rc.1", "1.0.0"));

        // Numeric identifier comparison: 11 is greater than 2
        assert!(is_newer("1.0.0-beta.11", "1.0.0-beta.2"));
        assert!(!is_newer("1.0.0-beta.2", "1.0.0-beta.11"));

        // Alphabetical comparison: rc > beta
        assert!(is_newer("1.0.0-rc.1", "1.0.0-beta.1"));
        assert!(!is_newer("1.0.0-beta.1", "1.0.0-rc.1"));

        // Sequential release candidate progression
        assert!(is_newer("1.0.0-rc.2", "1.0.0-rc.1"));
    }

    #[test]
    fn enforces_channel_compatibility_rules() {
        // Stable rejects prerelease updates when allow_prereleases is false
        assert!(!is_channel_compatible("1.0.1-rc.1", "1.0.0", false));
        assert!(is_channel_compatible("1.0.1-rc.1", "1.0.0", true));

        // Stable accepts stable updates
        assert!(is_channel_compatible("1.0.1", "1.0.0", false));

        // Prerelease installations accept both newer prereleases and stable releases
        assert!(is_channel_compatible("1.0.0-rc.2", "1.0.0-rc.1", false));
        assert!(is_channel_compatible("1.0.0", "1.0.0-rc.1", false));
    }

    #[test]
    fn classifies_version_channels_accurately() {
        assert_eq!(version_channel("0.5.0", "debug"), "development");
        assert_eq!(version_channel("0.5.0-dev", "release"), "development");
        assert_eq!(version_channel("0.5.0-alpha.1", "release"), "alpha");
        assert_eq!(version_channel("0.5.0-beta.2", "release"), "beta");
        assert_eq!(
            version_channel("0.5.0-rc.1", "release"),
            "release-candidate"
        );
        assert_eq!(version_channel("0.5.0", "release"), "stable");
    }

    #[test]
    fn stable_install_ignores_newer_prerelease_manifest() {
        let mut platforms = HashMap::new();
        platforms.insert(
            current_platform_key().to_string(),
            PlatformAsset {
                signature: Some("sig123".into()),
                url: "https://example.com/kinora-rc.tar.gz".into(),
            },
        );

        let manifest = UpdateManifest {
            version: "0.6.0-rc.1".into(),
            notes: Some("Prerelease candidate".into()),
            pub_date: Some("2026-11-16T00:00:00Z".into()),
            build_commit: None,
            build_timestamp: None,
            release_url: None,
            platforms,
            android: HashMap::new(),
        };

        // Stable installation (0.5.0) should remain upToDate when only a prerelease is available
        let res = evaluate_manifest(&manifest, "0.5.0");
        assert_eq!(res.status, "upToDate");
        assert_eq!(res.current_version, "0.5.0");
    }

    #[test]
    fn evaluates_update_available_with_platform_match() {
        let mut platforms = HashMap::new();
        platforms.insert(
            current_platform_key().to_string(),
            PlatformAsset {
                signature: Some("sig123".into()),
                url: "https://example.com/kinora-update.tar.gz".into(),
            },
        );

        let manifest = UpdateManifest {
            version: "0.2.0".into(),
            notes: Some("Added Windows and macOS release candidates".into()),
            pub_date: Some("2026-11-15T19:00:00Z".into()),
            build_commit: None,
            build_timestamp: None,
            release_url: None,
            platforms,
            android: HashMap::new(),
        };

        let res = evaluate_manifest(&manifest, "0.1.0");
        assert_eq!(res.status, "available");
        assert_eq!(res.current_version, "0.1.0");
        assert_eq!(res.latest_version.as_deref(), Some("0.2.0"));
        assert!(res.has_signature);
        assert!(res.platform_supported);
        assert_eq!(
            res.download_url.as_deref(),
            Some("https://example.com/kinora-update.tar.gz")
        );
    }

    #[test]
    fn evaluates_up_to_date_when_equal_or_older() {
        let mut platforms = HashMap::new();
        platforms.insert(
            current_platform_key().to_string(),
            PlatformAsset {
                signature: Some("sig123".into()),
                url: "https://example.com/kinora-update.tar.gz".into(),
            },
        );

        let manifest = UpdateManifest {
            version: "0.1.0".into(),
            notes: Some("Current version".into()),
            pub_date: Some("2026-11-15T19:00:00Z".into()),
            build_commit: None,
            build_timestamp: None,
            release_url: None,
            platforms,
            android: HashMap::new(),
        };

        let res = evaluate_manifest(&manifest, "0.1.0");
        assert_eq!(res.status, "upToDate");
        assert_eq!(res.current_version, "0.1.0");
        assert_eq!(res.latest_version.as_deref(), Some("0.1.0"));
    }

    #[test]
    fn detects_unsupported_platform_when_missing_from_manifest() {
        let mut platforms = HashMap::new();
        platforms.insert(
            "unrelated-os-arch".into(),
            PlatformAsset {
                signature: None,
                url: "https://example.com/bin".into(),
            },
        );

        let manifest = UpdateManifest {
            version: "0.9.0".into(),
            notes: Some("New version".into()),
            pub_date: Some("2026-11-15T19:00:00Z".into()),
            build_commit: None,
            build_timestamp: None,
            release_url: None,
            platforms,
            android: HashMap::new(),
        };

        let res = evaluate_manifest(&manifest, "0.1.0");
        assert_eq!(res.status, "unsupportedPlatform");
        assert!(!res.platform_supported);
        assert!(res.error.is_some());
    }

    #[test]
    fn v059_validation_release_detects_v060_with_signature() {
        let mut platforms = HashMap::new();
        platforms.insert(
            current_platform_key().to_string(),
            PlatformAsset {
                signature: Some("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk=".into()),
                url: "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.0/kinora-0.6.0.AppImage.tar.gz".into(),
            },
        );

        let manifest = UpdateManifest {
            version: "0.6.0".into(),
            notes: Some("Kinora v0.6.0 Official Release".into()),
            pub_date: Some("2026-11-19T19:00:00Z".into()),
            build_commit: None,
            build_timestamp: None,
            release_url: None,
            platforms,
            android: HashMap::new(),
        };

        let res = evaluate_manifest(&manifest, "0.5.9");
        assert_eq!(res.status, "available");
        assert_eq!(res.current_version, "0.5.9");
        assert_eq!(res.latest_version.as_deref(), Some("0.6.0"));
        assert!(res.has_signature);
        assert!(res.platform_supported);
        assert_eq!(
            res.download_url.as_deref(),
            Some("https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.0/kinora-0.6.0.AppImage.tar.gz")
        );
    }

    #[test]
    fn evaluates_same_version_maintenance_refresh_safely() {
        let mut platforms = HashMap::new();
        platforms.insert(
            current_platform_key().to_string(),
            PlatformAsset {
                signature: Some("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk=".into()),
                url: "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.0/Kinora_0.6.0_amd64.AppImage".into(),
            },
        );

        let newer_manifest = UpdateManifest {
            version: "0.6.0".into(),
            notes: Some("Kinora v0.6.0 maintenance refresh".into()),
            pub_date: Some("2026-11-27T00:00:00Z".into()),
            build_commit: Some("9999aaaa".into()),
            build_timestamp: Some(1_795_737_600),
            release_url: None,
            platforms: platforms.clone(),
            android: HashMap::new(),
        };

        // Newer commit and timestamp on same 0.6.0 version -> available maintenance refresh
        let refresh = evaluate_manifest_with_build(
            &newer_manifest,
            "0.6.0",
            false,
            Some("289bd3aa"),
            Some(1_795_651_200),
        );
        assert_eq!(refresh.status, "available");
        assert_eq!(refresh.same_version_refresh, Some(true));
        assert_eq!(refresh.build_commit.as_deref(), Some("9999aaaa"));
        assert!(refresh.has_signature);

        // Identical commit -> upToDate (never causes an infinite reinstall loop)
        let same_commit = evaluate_manifest_with_build(
            &newer_manifest,
            "0.6.0",
            false,
            Some("9999aaaa"),
            Some(1_795_651_200),
        );
        assert_eq!(same_commit.status, "upToDate");
        assert_ne!(same_commit.same_version_refresh, Some(true));

        // Older or equal timestamp -> upToDate (never downgrades)
        let older_manifest = UpdateManifest {
            version: "0.6.0".into(),
            notes: Some("Older 0.6.0 build".into()),
            pub_date: Some("2026-11-25T00:00:00Z".into()),
            build_commit: Some("1111bbbb".into()),
            build_timestamp: Some(1_795_564_800),
            release_url: None,
            platforms: platforms.clone(),
            android: HashMap::new(),
        };
        let older = evaluate_manifest_with_build(
            &older_manifest,
            "0.6.0",
            false,
            Some("289bd3aa"),
            Some(1_795_651_200),
        );
        assert_eq!(older.status, "upToDate");

        // Missing metadata -> upToDate (backwards-compatible safe default)
        let legacy_manifest = UpdateManifest {
            version: "0.6.0".into(),
            notes: Some("Legacy manifest without build revision".into()),
            pub_date: Some("2026-11-27T00:00:00Z".into()),
            build_commit: None,
            build_timestamp: None,
            release_url: None,
            platforms,
            android: HashMap::new(),
        };
        let legacy = evaluate_manifest_with_build(
            &legacy_manifest,
            "0.6.0",
            false,
            Some("289bd3aa"),
            Some(1_795_651_200),
        );
        assert_eq!(legacy.status, "upToDate");
    }

    #[test]
    fn detects_packaging_and_self_install_capabilities_per_runtime() {
        let win = detect_install_capabilities("windows", false, false, Some("C:\\Kinora.exe"));
        assert_eq!(win.kind, "windows-installer");
        assert!(win.can_self_install);

        let mac = detect_install_capabilities(
            "macos",
            false,
            false,
            Some("/Applications/Kinora.app/Contents/MacOS/Kinora"),
        );
        assert_eq!(mac.kind, "macos-bundle");
        assert!(mac.can_self_install);

        let appimage = detect_install_capabilities(
            "linux",
            true,
            false,
            Some("/tmp/.mount_Kinora/usr/bin/kinora"),
        );
        assert_eq!(appimage.kind, "linux-appimage");
        assert!(appimage.can_self_install);
        assert!(appimage.hint.is_none());

        let flatpak = detect_install_capabilities("linux", false, true, Some("/app/bin/kinora"));
        assert_eq!(flatpak.kind, "linux-flatpak");
        assert!(!flatpak.can_self_install);
        assert!(flatpak.hint.unwrap().contains("flatpak update"));

        let pkg = detect_install_capabilities("linux", false, false, Some("/usr/bin/kinora"));
        assert_eq!(pkg.kind, "linux-package");
        assert!(!pkg.can_self_install);
        assert!(pkg.hint.unwrap().contains("package manager"));

        let android = detect_install_capabilities("android", false, false, None);
        assert_eq!(android.kind, "android-apk");
        assert!(!android.can_self_install);
        assert!(android.hint.unwrap().contains("APK"));
    }

    #[test]
    fn evaluates_android_manifest_and_linux_flatpak_honestly() {
        let mut platforms = HashMap::new();
        platforms.insert(
            "linux-x86_64".into(),
            PlatformAsset {
                signature: Some("sig123".into()),
                url: "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_amd64.AppImage".into(),
            },
        );
        let mut android = HashMap::new();
        android.insert(
            "kinora-tv".into(),
            AndroidAsset {
                url: "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/KinoraTV_0.6.3_android-universal.apk".into(),
                sha256: Some("a".repeat(64)),
            },
        );

        let manifest = UpdateManifest {
            version: "0.6.3".into(),
            notes: Some("Android and Linux release".into()),
            pub_date: Some("2026-12-03T00:00:00Z".into()),
            build_commit: Some("abcdef12".into()),
            build_timestamp: Some(1_796_256_000),
            release_url: None,
            platforms,
            android,
        };

        let android_res = evaluate_manifest_for_target(
            &manifest,
            "0.6.2",
            false,
            Some("11112222"),
            Some(1_796_169_600),
            "android-universal",
            detect_install_capabilities("android", false, false, None),
        );
        assert_eq!(android_res.status, "available");
        assert!(android_res.platform_supported);
        assert_eq!(android_res.can_self_install, Some(false));
        assert_eq!(android_res.install_kind.as_deref(), Some("android-apk"));
        assert_eq!(
            android_res.download_url.as_deref(),
            Some("https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/KinoraTV_0.6.3_android-universal.apk")
        );
        assert_eq!(
            android_res.release_url.as_deref(),
            Some("https://github.com/millsydotdev/KinoraTV/releases/tag/v0.6.3")
        );

        let flatpak_res = evaluate_manifest_for_target(
            &manifest,
            "0.6.2",
            false,
            Some("11112222"),
            Some(1_796_169_600),
            "linux-x86_64",
            detect_install_capabilities("linux", false, true, Some("/app/bin/kinora")),
        );
        assert_eq!(flatpak_res.status, "available");
        assert_eq!(flatpak_res.can_self_install, Some(false));
        assert_eq!(flatpak_res.install_kind.as_deref(), Some("linux-flatpak"));
        assert!(flatpak_res
            .install_hint
            .as_deref()
            .unwrap()
            .contains("Flatpak"));
    }

    #[test]
    fn evaluates_full_six_platform_desktop_arm64_and_android_manifest() {
        let raw = r#"{
          "version": "0.6.3",
          "notes": "Full 6-platform desktop plus Android release",
          "pub_date": "2026-12-04T00:00:00Z",
          "release_url": "https://github.com/millsydotdev/KinoraTV/releases/tag/v0.6.3",
          "build_commit": "feedface",
          "build_timestamp": 1796342400,
          "platforms": {
            "linux-x86_64": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_amd64.AppImage", "signature": "sig" },
            "linux-aarch64": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_aarch64.AppImage", "signature": "sig" },
            "windows-x86_64": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_x64-setup.exe", "signature": "sig" },
            "windows-aarch64": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_arm64-setup.exe", "signature": "sig" },
            "darwin-aarch64": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_aarch64.app.tar.gz", "signature": "sig" },
            "darwin-x86_64": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/Kinora_0.6.3_x64.app.tar.gz", "signature": "sig" }
          },
          "android": {
            "kinora-tv": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/KinoraTV_0.6.3_android-universal.apk", "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
            "kinora-remote": { "url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.3/KinoraRemote_0.6.3_android.apk", "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }
          }
        }"#;
        let manifest: UpdateManifest = serde_json::from_str(raw).unwrap();

        let linux_arm = evaluate_manifest_for_target(
            &manifest,
            "0.6.2",
            false,
            None,
            None,
            "linux-aarch64",
            detect_install_capabilities("linux", true, false, Some("/tmp/Kinora.AppImage")),
        );
        assert_eq!(linux_arm.status, "available");
        assert_eq!(linux_arm.can_self_install, Some(true));
        assert!(linux_arm
            .download_url
            .as_deref()
            .unwrap()
            .contains("_aarch64.AppImage"));

        let win_arm = evaluate_manifest_for_target(
            &manifest,
            "0.6.2",
            false,
            None,
            None,
            "windows-aarch64",
            detect_install_capabilities("windows", false, false, Some("C:\\Kinora.exe")),
        );
        assert_eq!(win_arm.status, "available");
        assert_eq!(win_arm.can_self_install, Some(true));
        assert!(win_arm
            .download_url
            .as_deref()
            .unwrap()
            .contains("_arm64-setup.exe"));
    }

    #[test]
    fn github_releases_selector_distinguishes_stable_and_prerelease_channels() {
        let releases_json = r#"[
          {
            "tag_name": "v0.7.0-draft.1",
            "draft": true,
            "prerelease": true,
            "assets": [{ "name": "latest.json", "browser_download_url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0-draft.1/latest.json" }]
          },
          {
            "tag_name": "v0.7.0-rc.1",
            "draft": false,
            "prerelease": true,
            "assets": [{ "name": "latest.json", "browser_download_url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0-rc.1/latest.json" }]
          },
          {
            "tag_name": "v0.6.1",
            "draft": false,
            "prerelease": false,
            "assets": [{ "name": "latest.json", "browser_download_url": "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.1/latest.json" }]
          },
          {
            "tag_name": "v9.9.9-evil.1",
            "draft": false,
            "prerelease": true,
            "assets": [{ "name": "latest.json", "browser_download_url": "https://evil.example/latest.json" }]
          }
        ]"#;

        // Stable channel ignores prereleases, drafts, and untrusted URLs
        let stable = select_best_manifest_url_from_github_releases(releases_json, "0.6.0", false)
            .unwrap()
            .unwrap();
        assert_eq!(stable.0, "v0.6.1");
        assert!(stable.1.ends_with("/v0.6.1/latest.json"));

        // Opt-in prerelease channel discovers v0.7.0-rc.1 while rejecting drafts and evil URLs
        let pre = select_best_manifest_url_from_github_releases(releases_json, "0.6.0", true)
            .unwrap()
            .unwrap();
        assert_eq!(pre.0, "v0.7.0-rc.1");
        assert!(pre.1.ends_with("/v0.7.0-rc.1/latest.json"));
    }

    #[test]
    fn installed_bundle_lane_pins_manifest_and_package_identity() {
        let prod = UpdateBundleLane::from_identifier("io.github.millsydotdev.kinora");
        let stage = UpdateBundleLane::from_identifier("io.github.millsydotdev.kinora.staging");
        assert!(prod.updates_enabled());
        assert!(!stage.updates_enabled());
        assert!(!UpdateBundleLane::from_identifier("unknown").updates_enabled());
        assert_eq!(prod.endpoint(None, false).unwrap(), None);
        assert_eq!(
            stage.endpoint(None, false).unwrap().as_deref(),
            Some(STAGING_UPDATE_ENDPOINT)
        );
        assert!(UpdateBundleLane::from_identifier("unknown")
            .endpoint(None, false)
            .is_err());
        assert!(prod.endpoint(Some(STAGING_UPDATE_ENDPOINT), false).is_err());
        assert!(prod.endpoint(Some(STAGING_UPDATE_ENDPOINT), true).is_err());
        assert!(stage
            .endpoint(Some(DEFAULT_UPDATE_ENDPOINT), false)
            .is_err());
        assert!(stage.endpoint(Some("https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/latest.json?x=1"), false).is_err());
        assert!(stage
            .endpoint(Some("http://127.0.0.1:8080/latest.json"), true)
            .is_err());
        assert!(prod
            .endpoint(Some("http://127.0.0.1:8080/latest.json"), true)
            .is_ok());
        let prod_url =
            "https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0/latest.json";
        assert!(prod.endpoint(Some(prod_url), false).is_ok());
        assert!(stage.endpoint(Some(prod_url), false).is_err());
        let raw = serde_json::json!({
            "version": "0.7.0",
            "release_url": "https://github.com/millsydotdev/KinoraTV/releases/tag/staging-latest",
            "platforms": { "linux-x86_64": {"url": "https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/kinora.AppImage", "signature": "fixture-only"} }
        });
        let mut manifest: UpdateManifest = serde_json::from_value(raw).unwrap();
        assert!(stage.validate_manifest(&manifest, false).is_ok());
        assert!(stage
            .validate_manifest_for_endpoint(STAGING_UPDATE_ENDPOINT, &manifest, false)
            .is_ok());
        assert!(prod.validate_manifest(&manifest, false).is_err());
        manifest.platforms.get_mut("linux-x86_64").unwrap().url =
            "https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0/kinora.AppImage"
                .into();
        assert!(stage.validate_manifest(&manifest, false).is_err());
        manifest.release_url =
            Some("https://github.com/millsydotdev/KinoraTV/releases/tag/v0.7.0".into());
        assert!(prod.validate_manifest(&manifest, false).is_ok());
        assert!(prod
            .validate_manifest_for_endpoint(prod_url, &manifest, false)
            .is_ok());
        assert!(prod
            .validate_manifest_for_endpoint(DEFAULT_UPDATE_ENDPOINT, &manifest, false)
            .is_ok());
        assert!(prod
            .validate_manifest_for_endpoint(
                "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.2/latest.json",
                &manifest,
                false
            )
            .is_err());
        assert!(prod.validate_manifest_for_endpoint("https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0+other/latest.json", &manifest, false).is_err());
        manifest.platforms.get_mut("linux-x86_64").unwrap().url =
            "https://github.com/millsydotdev/KinoraTV/releases/download/v0.6.2/kinora.AppImage"
                .into();
        assert!(prod.validate_manifest(&manifest, false).is_err());
        assert!(prod.validate_asset("https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0/foo%2Fbar.AppImage", "0.7.0", false).is_err());
    }

    #[tokio::test]
    async fn disabled_bundle_lanes_refuse_update_discovery_before_network_access() {
        let cache = UpdaterCache::default();
        for lane in [UpdateBundleLane::Staging, UpdateBundleLane::Unknown] {
            let error = check_for_updates_in_lane(&cache, lane, None, "0.7.0", true, false)
                .await
                .unwrap_err();
            assert_eq!(error.code, ErrorCode::Blocked);
            assert_eq!(
                error.message,
                "Updates are disabled for this installed bundle."
            );
        }
    }

    #[test]
    fn trusted_manifest_endpoint_enforces_official_github_https_in_production() {
        assert!(is_trusted_manifest_endpoint(DEFAULT_UPDATE_ENDPOINT, false).is_ok());
        assert!(is_trusted_manifest_endpoint(
            "https://github.com/millsydotdev/KinoraTV/releases/download/v0.7.0-rc.1/latest.json",
            false
        )
        .is_ok());

        // Untrusted hosts, plain HTTP, embedded credentials, non-latest.json paths, and loopback rejected in production
        assert!(is_trusted_manifest_endpoint("https://evil.example/latest.json", false).is_err());
        assert!(is_trusted_manifest_endpoint(
            "http://github.com/millsydotdev/KinoraTV/releases/latest/download/latest.json",
            false
        )
        .is_err());
        assert!(is_trusted_manifest_endpoint(
            "https://user:pass@github.com/millsydotdev/KinoraTV/releases/latest/download/latest.json",
            false
        )
        .is_err());
        assert!(is_trusted_manifest_endpoint("http://127.0.0.1:8080/latest.json", false).is_err());
        // Allowed only when allow_loopback is true (tests / dev loopback-fixtures)
        assert!(is_trusted_manifest_endpoint("http://127.0.0.1:8080/latest.json", true).is_ok());
    }

    #[tokio::test]
    async fn release_selection_refuses_changed_full_identity_and_cross_endpoint_etag() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let generation = Arc::new(AtomicUsize::new(0));
        let requested_wrong_etag = Arc::new(AtomicUsize::new(0));
        let server_state = generation.clone();
        let etag_state = requested_wrong_etag.clone();
        let (port, _) = crate::fetch::test_support::server(move |path, port, request| {
            let stage = server_state.load(Ordering::SeqCst);
            let response = |body: String| {
                format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nETag: \"owner-etag\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).into_bytes()
            };
            if path == "/releases" {
                let (tag, file) = if stage == 0 {
                    ("v0.7.1-rc.1+alpha", "one")
                } else {
                    ("v0.7.2-rc.1+beta", "two")
                };
                return response(serde_json::json!([{
                    "tag_name": tag, "draft": false, "prerelease": true,
                    "assets":[{"name":"latest.json", "size":100,"browser_download_url":format!("http://127.0.0.1:{port}/{file}/latest.json")}]
                }]).to_string());
            }
            if path == "/one/latest.json" {
                return response(serde_json::json!({"version":"0.7.1-rc.1+alpha","build_commit":"1234abcd","platforms":{}}).to_string());
            }
            if path == "/two/latest.json" {
                if request.to_ascii_lowercase().contains("if-none-match:") {
                    etag_state.fetch_add(1, Ordering::SeqCst);
                    return b"HTTP/1.1 304 Not Modified\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
                }
                let version = if stage == 1 {
                    "0.7.2-rc.1+other"
                } else {
                    "0.7.2-rc.1+beta"
                };
                return response(
                    serde_json::json!({"version":version,"build_commit":"1234abce","platforms":{}})
                        .to_string(),
                );
            }
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec()
        });
        let mut policy = Policy::updater();
        policy.https_only = false;
        policy.only_hosts = &[];
        policy.allow_loopback = true;
        let cache = UpdaterCache::default();
        let releases = format!("http://127.0.0.1:{port}/releases");
        let default = format!("http://127.0.0.1:{port}/default/latest.json");
        let check = || {
            check_for_updates_with_policy(
                &cache, None, &releases, &default, "0.7.0", true, true, &policy, true,
            )
        };
        let first = check().await.unwrap();
        assert_eq!(first.latest_version.as_deref(), Some("0.7.1-rc.1+alpha"));
        generation.store(1, Ordering::SeqCst);
        assert_eq!(check().await.unwrap_err().code, ErrorCode::InvalidUrl);
        assert_eq!(requested_wrong_etag.load(Ordering::SeqCst), 0);
        generation.store(2, Ordering::SeqCst);
        let next = check_for_updates_with_policy(
            &cache, None, &releases, &default, "0.7.0", true, false, &policy, true,
        )
        .await
        .unwrap();
        assert_eq!(next.latest_version.as_deref(), Some("0.7.2-rc.1+beta"));
        assert_eq!(next.build_commit.as_deref(), Some("1234abce"));
        assert_eq!(requested_wrong_etag.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn local_release_fixture_verifies_discovery_etag_cache_rate_limit_and_malformed_json() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let platform = current_platform_key().to_string();
        let manifest_hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = Arc::clone(&manifest_hits);
        let coalesced_hits = Arc::new(AtomicUsize::new(0));
        let coalesced_hits_clone = Arc::clone(&coalesced_hits);

        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let platform = platform.clone();
                let hits = Arc::clone(&hits_clone);
                let coalesced = Arc::clone(&coalesced_hits_clone);
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first = req.lines().next().unwrap_or("");
                    let has_etag = req
                        .to_ascii_lowercase()
                        .contains("if-none-match: \"etag-v070\"");

                    let resp = if first.starts_with("GET /releases ") {
                        let body = format!(
                            r#"[
                              {{
                                "tag_name": "v0.7.0-rc.1",
                                "draft": false,
                                "prerelease": true,
                                "html_url": "https://github.com/millsydotdev/KinoraTV/releases/tag/v0.7.0-rc.1",
                                "assets": [
                                  {{ "name": "latest.json", "size": 1024, "browser_download_url": "http://{addr}/pre/latest.json" }},
                                  {{ "name": "Kinora_0.7.0-rc.1.AppImage", "size": 98765432, "browser_download_url": "http://{addr}/pre/Kinora_0.7.0-rc.1.AppImage" }}
                                ]
                              }}
                            ]"#
                        );
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                    } else if first.starts_with("GET /pre/latest.json ") {
                        let body = format!(
                            r#"{{"version":"0.7.0-rc.1","notes":"Pre-release test build","pub_date":"2026-12-01T10:00:00Z","platforms":{{"{platform}":{{"url":"http://{addr}/pre/Kinora_0.7.0-rc.1.AppImage","signature":"dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWdu"}}}}}}"#
                        );
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nETag: \"etag-pre\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                    } else if first.starts_with("GET /stable/latest.json ") {
                        hits.fetch_add(1, Ordering::Relaxed);
                        if has_etag {
                            "HTTP/1.1 304 Not Modified\r\nETag: \"etag-v070\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                        } else {
                            let body = format!(
                                r#"{{"version":"0.7.0","notes":"Stable fixture release","pub_date":"2026-12-10T10:00:00Z","platforms":{{"{platform}":{{"url":"http://{addr}/stable/Kinora_0.7.0.AppImage","signature":"dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWdu"}}}}}}"#
                            );
                            format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nETag: \"etag-v070\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                                body.len()
                            )
                        }
                    } else if first.starts_with("GET /slow/latest.json ") {
                        coalesced.fetch_add(1, Ordering::Relaxed);
                        let body = format!(
                            r#"{{"version":"0.7.0","notes":"Concurrent fixture release","pub_date":"2026-12-10T10:00:00Z","platforms":{{"{platform}":{{"url":"http://{addr}/slow/Kinora_0.7.0.AppImage","signature":"dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWdu"}}}}}}"#
                        );
                        tokio::time::sleep(Duration::from_millis(75)).await;
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                    } else if first.starts_with("GET /rate-limit/latest.json ") {
                        "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 45\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                    } else if first.starts_with("GET /malformed/latest.json ") {
                        let body = "{not-valid-json";
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                    } else {
                        "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                            .to_string()
                    };
                    let _ = socket.write_all(resp.as_bytes()).await;
                });
            }
        });

        let mut test_policy = Policy::updater();
        test_policy.https_only = false;
        test_policy.only_hosts = &[];
        test_policy.allow_loopback = true;

        let cache = UpdaterCache::default();
        let stable_url = format!("http://{addr}/stable/latest.json");
        let releases_url = format!("http://{addr}/releases");

        // 1. Stable check hits fixture and detects 0.7.0 from 0.6.0
        let first = check_for_updates_with_policy(
            &cache,
            None,
            &releases_url,
            &stable_url,
            "0.6.0",
            false,
            false,
            &test_policy,
            true,
        )
        .await
        .unwrap();
        assert_eq!(first.status, "available");
        assert_eq!(first.latest_version.as_deref(), Some("0.7.0"));
        assert!(first.has_signature);
        assert_eq!(first.cached, Some(false));
        assert_eq!(manifest_hits.load(Ordering::Relaxed), 1);

        // Concurrent checks for the same key share one in-flight request and then use its cache.
        let concurrent_cache = UpdaterCache::default();
        let slow_url = format!("http://{addr}/slow/latest.json");
        let (a, b, c, d, e, f, g, h) = tokio::join!(
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url.clone()),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url.clone()),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url.clone()),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url.clone()),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url.clone()),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url.clone()),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url.clone()),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
            check_for_updates_with_policy(
                &concurrent_cache,
                Some(slow_url),
                &releases_url,
                &stable_url,
                "0.6.0",
                false,
                false,
                &test_policy,
                true
            ),
        );
        for result in [&a, &b, &c, &d, &e, &f, &g, &h] {
            assert_eq!(result.as_ref().unwrap().status, "available");
        }
        assert_eq!(coalesced_hits.load(Ordering::Relaxed), 1);

        // 2. Second non-forced check returns TTL-cached response without touching network
        let ttl_hit = check_for_updates_with_policy(
            &cache,
            None,
            &releases_url,
            &stable_url,
            "0.6.0",
            false,
            false,
            &test_policy,
            true,
        )
        .await
        .unwrap();
        assert_eq!(ttl_hit.cached, Some(true));
        assert_eq!(manifest_hits.load(Ordering::Relaxed), 1);

        // 3. Forced check sends If-None-Match ETag and handles 304 Not Modified cleanly
        let etag_hit = check_for_updates_with_policy(
            &cache,
            None,
            &releases_url,
            &stable_url,
            "0.6.0",
            false,
            true,
            &test_policy,
            true,
        )
        .await
        .unwrap();
        assert_eq!(etag_hit.status, "available");
        assert_eq!(etag_hit.cached, Some(true));
        assert_eq!(manifest_hits.load(Ordering::Relaxed), 2);

        // 4. Prerelease opt-in discovers v0.7.0-rc.1 with asset size and release URL
        let pre = check_for_updates_with_policy(
            &cache,
            None,
            &releases_url,
            &stable_url,
            "0.6.0",
            true,
            true,
            &test_policy,
            true,
        )
        .await
        .unwrap();
        assert_eq!(pre.status, "available");
        assert_eq!(pre.latest_version.as_deref(), Some("0.7.0-rc.1"));
        assert_eq!(pre.asset_size_bytes, Some(98_765_432));
        assert!(pre
            .release_url
            .as_deref()
            .unwrap_or("")
            .contains("v0.7.0-rc.1"));

        // 5. HTTP 429 rate limit surfaces as Busy error, never upToDate
        let rate_err = check_for_updates_with_policy(
            &cache,
            Some(format!("http://{addr}/rate-limit/latest.json")),
            &releases_url,
            &stable_url,
            "0.6.0",
            false,
            true,
            &test_policy,
            true,
        )
        .await
        .unwrap_err();
        assert_eq!(rate_err.code, ErrorCode::Busy);
        assert!(rate_err.message.contains("Retry after 45s"));

        // 6. Malformed JSON surfaces as Network error, never upToDate
        let mal_err = check_for_updates_with_policy(
            &cache,
            Some(format!("http://{addr}/malformed/latest.json")),
            &releases_url,
            &stable_url,
            "0.6.0",
            false,
            true,
            &test_policy,
            true,
        )
        .await
        .unwrap_err();
        assert_eq!(mal_err.code, ErrorCode::Network);
    }
}
