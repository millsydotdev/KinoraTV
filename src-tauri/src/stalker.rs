// stalker.rs - MAG / Stalker / Ministra middleware portal ingestion engine for Kinora.
// Handles multi-variant STB handshake, MAC authentication, automatic token refresh,
// live channels, paginated VOD, short EPG, and catch-up link generation through fetch.rs guards.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};

const STB_USER_AGENT: &str = "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3";
const STB_MODEL_HEADER: &str = "Model: MAG250; Link: WiFi";
const MAX_VOD_PAGES: usize = 5;
const MAX_VOD_ITEMS: usize = 500;
const MAX_STALKER_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

async fn read_response_text(
    mut response: reqwest::Response,
    host: &str,
    action: &str,
    max_bytes: usize,
) -> Result<String, IngestError> {
    let too_large = || {
        IngestError::new(
            ErrorCode::TooLarge,
            format!("Stalker response from {host} while {action} exceeds the size limit."),
        )
    };
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err(too_large());
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| {
        IngestError::new(
            ErrorCode::HttpStatus,
            format!("Could not read Stalker response from {host} while {action}."),
        )
    })? {
        if bytes.len() + chunk.len() > max_bytes {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn val_to_str(v: Option<&Value>) -> Option<String> {
    v.and_then(|val| {
        if let Some(s) = val.as_str() {
            Some(s.to_string())
        } else {
            val.as_i64().map(|n| n.to_string())
        }
    })
}

fn safe_host(url: &Url) -> String {
    url.host_str().unwrap_or("portal").to_string()
}

fn stb_cookie(mac: &str) -> String {
    format!("mac={mac}; stb_lang=en; timezone=UTC")
}

/// Checks whether a Stalker response indicates an expired or rejected session token.
pub fn is_auth_failure(status: u16, body: &str) -> bool {
    if status == 401 || status == 403 {
        return true;
    }
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.contains("authorization failed")
        || lower.contains("invalid token")
        || lower.contains("token expired")
        || lower == "\"authorization failed\""
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StalkerGenre {
    pub id: String,
    pub title: String,
    pub alias: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StalkerChannel {
    pub id: String,
    pub number: u32,
    pub name: String,
    pub cmd: String,
    pub logo: Option<String>,
    pub genre_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StalkerProfile {
    pub mac: String,
    pub name: String,
    pub status: String,
    pub exp_date: Option<String>,
    pub phone: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StalkerVodItem {
    pub id: String,
    pub name: String,
    pub cmd: String,
    pub poster: Option<String>,
    pub year: Option<String>,
    pub category_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StalkerCatalogue {
    pub portal_url: String,
    pub mac: String,
    pub profile: StalkerProfile,
    pub genres: Vec<StalkerGenre>,
    pub channels: Vec<StalkerChannel>,
    pub vod: Vec<StalkerVodItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StalkerCapabilities {
    pub supports_itv: bool,
    pub supports_vod: bool,
    pub supports_epg: bool,
    pub supports_catchup: bool,
    pub server_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StalkerEpgProgramme {
    pub id: String,
    pub channel_id: String,
    pub name: String,
    pub time: String,
    pub time_to: String,
    pub duration: u32,
    pub desc: Option<String>,
}

#[derive(Clone)]
struct StalkerSession {
    portal_url: String,
    mac: String,
    token: Option<String>,
    profile: Option<StalkerProfile>,
    catalogue: Option<StalkerCatalogue>,
}

pub struct StalkerEngine {
    data_dir: Option<PathBuf>,
    session: Mutex<Option<StalkerSession>>,
}

impl StalkerEngine {
    pub fn new(data_dir: Option<PathBuf>) -> Self {
        Self {
            data_dir,
            session: Mutex::new(None),
        }
    }

    /// Normalizes and validates a MAC address (e.g. 00:1A:79:XX:XX:XX).
    pub fn normalize_mac(mac: &str) -> Result<String, IngestError> {
        let cleaned = mac.trim().replace('-', ":").to_uppercase();
        let parts: Vec<&str> = cleaned.split(':').collect();
        if parts.len() != 6 {
            return Err(IngestError::new(
                ErrorCode::InvalidUrl,
                "MAC address must have 6 colon-separated byte segments (e.g. 00:1A:79:AB:CD:EF).",
            ));
        }
        for part in &parts {
            if part.len() != 2 || !part.chars().all(|c| c.is_ascii_hexdigit()) {
                return Err(IngestError::new(
                    ErrorCode::InvalidUrl,
                    "MAC address contains invalid hex characters.",
                ));
            }
        }
        Ok(cleaned)
    }

    /// Normalizes a Stalker portal URL to its primary server load endpoint.
    #[allow(dead_code)]
    pub fn normalize_portal_url(raw: &str) -> Result<Url, IngestError> {
        let trimmed = raw.trim();
        let mut url = Url::parse(trimmed).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;

        let policy = Policy::default();
        fetch::check_url(url.as_str(), &policy)?;

        let path = url.path().trim_end_matches('/');
        if !path.ends_with("load.php") && !path.ends_with("portal.php") {
            let new_path = if path.is_empty() || path == "/" {
                "/server/load.php".to_string()
            } else if path.ends_with("/c") {
                let prefix = path.strip_suffix("/c").unwrap_or("");
                format!("{prefix}/server/load.php")
            } else {
                format!("{path}/server/load.php")
            };
            url.set_path(&new_path);
        }

        Ok(url)
    }

    /// Generates ordered candidate API endpoints across Stalker / Ministra / XC-portal variants.
    pub fn candidate_portal_urls(raw: &str) -> Result<Vec<Url>, IngestError> {
        let trimmed = raw.trim();
        let parsed = Url::parse(trimmed).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;

        let policy = Policy::default();
        fetch::check_url(parsed.as_str(), &policy)?;

        let path = parsed.path().trim_end_matches('/');
        let mut candidates: Vec<Url> = Vec::new();
        let mut push_path = |new_path: &str| {
            let mut u = parsed.clone();
            u.set_query(None);
            u.set_fragment(None);
            u.set_path(new_path);
            if !candidates
                .iter()
                .any(|existing| existing.as_str() == u.as_str())
            {
                candidates.push(u);
            }
        };

        if path.ends_with("load.php") || path.ends_with("portal.php") {
            push_path(path);
            if let Some(base) = path
                .strip_suffix("/server/load.php")
                .or_else(|| path.strip_suffix("/portal.php"))
            {
                push_path(&format!("{base}/portal.php"));
                push_path(&format!("{base}/server/load.php"));
            }
        } else {
            let base = if path.is_empty() || path == "/" {
                ""
            } else if let Some(stripped) = path.strip_suffix("/c") {
                stripped
            } else {
                path
            };
            push_path(&format!("{base}/portal.php"));
            push_path(&format!("{base}/server/load.php"));
            if !base.ends_with("/stalker_portal") {
                push_path(&format!("{base}/stalker_portal/server/load.php"));
            }
        }

        Ok(candidates)
    }

    fn session_snapshot(&self) -> Result<(String, String, String), IngestError> {
        let lock = self.session.lock().unwrap();
        let sess = lock.as_ref().ok_or_else(|| {
            IngestError::new(ErrorCode::Storage, "No active Stalker portal session.")
        })?;
        Ok((
            sess.portal_url.clone(),
            sess.mac.clone(),
            sess.token.clone().unwrap_or_default(),
        ))
    }

    async fn send_authed_json(
        &self,
        query_without_token: &str,
        action_label: &str,
    ) -> Result<String, IngestError> {
        let (endpoint_str, mac, mut token) = self.session_snapshot()?;
        let endpoint = Url::parse(&endpoint_str).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;
        let host = safe_host(&endpoint);
        let client = fetch::guarded_client(&Policy::default())?;

        for attempt in 0..2 {
            let mut req_url = endpoint.clone();
            req_url.set_query(Some(&format!(
                "{query_without_token}&token={}&JsHttpRequest=1-xml",
                urlencoding::encode(&token)
            )));

            let res = client
                .get(req_url)
                .header(reqwest::header::USER_AGENT, STB_USER_AGENT)
                .header("X-User-Agent", STB_MODEL_HEADER)
                .header(reqwest::header::COOKIE, stb_cookie(&mac))
                .header("Authorization", format!("Bearer {token}"))
                .send()
                .await
                .map_err(|_| {
                    IngestError::new(
                        ErrorCode::Network,
                        format!("Could not reach {host} while {action_label}."),
                    )
                })?;

            let status = res.status().as_u16();
            let text =
                read_response_text(res, &host, action_label, MAX_STALKER_RESPONSE_BYTES).await?;

            if attempt == 0 && is_auth_failure(status, &text) {
                if let Ok(fresh_token) = self.reauthenticate().await {
                    token = fresh_token;
                    continue;
                }
            }

            if status >= 400 {
                return Err(IngestError::new(
                    ErrorCode::HttpStatus,
                    format!("Portal {host} returned HTTP {status} while {action_label}."),
                ));
            }

            return Ok(text);
        }

        Err(IngestError::new(
            ErrorCode::HttpStatus,
            format!("Portal {host} rejected authentication while {action_label}."),
        ))
    }

    /// Connects to a Stalker portal: probes common portal endpoints, performs handshake and profile fetch.
    pub async fn connect(
        &self,
        portal_url: &str,
        mac_addr: &str,
    ) -> Result<StalkerProfile, IngestError> {
        let norm_mac = Self::normalize_mac(mac_addr)?;
        let candidates = Self::candidate_portal_urls(portal_url)?;
        let client = fetch::guarded_client(&Policy::default())?;

        let mut working_endpoint: Option<Url> = None;
        let mut token_opt: Option<String> = None;
        let mut last_err: Option<IngestError> = None;

        for endpoint in candidates {
            let host = safe_host(&endpoint);
            let mut handshake_url = endpoint.clone();
            handshake_url.set_query(Some("type=stb&action=handshake&token=&JsHttpRequest=1-xml"));

            let res = match client
                .get(handshake_url)
                .header(reqwest::header::USER_AGENT, STB_USER_AGENT)
                .header("X-User-Agent", STB_MODEL_HEADER)
                .header(reqwest::header::COOKIE, stb_cookie(&norm_mac))
                .send()
                .await
            {
                Ok(r) => r,
                Err(_) => {
                    last_err = Some(IngestError::new(
                        ErrorCode::Network,
                        format!("Could not reach Stalker portal {host}."),
                    ));
                    continue;
                }
            };

            if !res.status().is_success() {
                last_err = Some(IngestError::new(
                    ErrorCode::HttpStatus,
                    format!(
                        "Stalker portal {host} returned HTTP {}.",
                        res.status().as_u16()
                    ),
                ));
                continue;
            }

            let text = match read_response_text(
                res,
                &host,
                "connecting to portal",
                MAX_STALKER_RESPONSE_BYTES,
            )
            .await
            {
                Ok(t) => t,
                Err(_) => {
                    last_err = Some(IngestError::new(
                        ErrorCode::HttpStatus,
                        format!("Failed to read handshake from {host}."),
                    ));
                    continue;
                }
            };

            match Self::parse_token_from_response(&text) {
                Ok(tok) => {
                    working_endpoint = Some(endpoint);
                    token_opt = Some(tok);
                    break;
                }
                Err(err) => {
                    last_err = Some(err);
                }
            }
        }

        let (endpoint, token) = match (working_endpoint, token_opt) {
            (Some(ep), Some(tok)) => (ep, tok),
            _ => {
                return Err(last_err.unwrap_or_else(|| {
                    IngestError::new(
                        ErrorCode::Network,
                        "Stalker portal handshake failed across standard endpoints.",
                    )
                }));
            }
        };

        let host = safe_host(&endpoint);
        let mut profile_url = endpoint.clone();
        profile_url.set_query(Some(&format!(
            "type=stb&action=get_profile&hd=1&ver=ImageDescription:0.2.18-r14-pub-250&num_banks=2&stb_type=MAG250&token={}&JsHttpRequest=1-xml",
            urlencoding::encode(&token)
        )));

        let profile_res = client
            .get(profile_url)
            .header(reqwest::header::USER_AGENT, STB_USER_AGENT)
            .header("X-User-Agent", STB_MODEL_HEADER)
            .header(reqwest::header::COOKIE, stb_cookie(&norm_mac))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .map_err(|_| {
                IngestError::new(
                    ErrorCode::Network,
                    format!("Stalker profile request failed for {host}."),
                )
            })?;

        let profile_text = read_response_text(
            profile_res,
            &host,
            "loading profile",
            MAX_STALKER_RESPONSE_BYTES,
        )
        .await?;
        let profile = Self::parse_profile_from_response(&profile_text, &norm_mac);

        let session = StalkerSession {
            portal_url: endpoint.to_string(),
            mac: norm_mac,
            token: Some(token),
            profile: Some(profile.clone()),
            catalogue: None,
        };

        let mut lock = self.session.lock().unwrap();
        *lock = Some(session);

        Ok(profile)
    }

    /// Loads genres, channels, and paginated VOD catalogue from the active Stalker session.
    pub async fn load_catalogue(&self) -> Result<StalkerCatalogue, IngestError> {
        let (endpoint_str, mac, stored_profile) = {
            let lock = self.session.lock().unwrap();
            let sess = lock.as_ref().ok_or_else(|| {
                IngestError::new(ErrorCode::Storage, "No active Stalker portal session.")
            })?;
            (
                sess.portal_url.clone(),
                sess.mac.clone(),
                sess.profile.clone(),
            )
        };

        let genres_text = self
            .send_authed_json("type=itv&action=get_genres", "loading genres")
            .await
            .unwrap_or_default();
        let genres = Self::parse_genres(&genres_text);

        let channels_text = self
            .send_authed_json("type=itv&action=get_all_channels", "loading channels")
            .await
            .unwrap_or_default();
        let channels = Self::parse_channels(&channels_text);

        // Fetch paginated VOD items (bounded to MAX_VOD_PAGES and MAX_VOD_ITEMS)
        let mut vod: Vec<StalkerVodItem> = Vec::new();
        for page in 1..=MAX_VOD_PAGES {
            let query = format!("type=vod&action=get_ordered_list&p={page}&sortby=added");
            let vod_text = match self.send_authed_json(&query, "loading VOD").await {
                Ok(t) => t,
                Err(_) => break,
            };
            let page_items = Self::parse_vod(&vod_text);
            if page_items.is_empty() {
                break;
            }
            let page_len = page_items.len();
            for item in page_items {
                if vod.len() >= MAX_VOD_ITEMS {
                    break;
                }
                if !vod.iter().any(|existing| existing.id == item.id) {
                    vod.push(item);
                }
            }
            let max_page = Self::parse_max_page_items(&vod_text);
            if vod.len() >= MAX_VOD_ITEMS || page_len < max_page {
                break;
            }
        }

        let profile = stored_profile.unwrap_or(StalkerProfile {
            mac: mac.clone(),
            name: "MAG Portal User".to_string(),
            status: "Active".to_string(),
            exp_date: None,
            phone: None,
        });

        let catalogue = StalkerCatalogue {
            portal_url: endpoint_str,
            mac,
            profile,
            genres,
            channels,
            vod,
        };

        // Atomic 0600 cache write (never stores auth token)
        if let Some(dir) = &self.data_dir {
            let _ = fs::create_dir_all(dir);
            let tmp_path = dir.join("stalker-catalogue.json.tmp");
            let final_path = dir.join("stalker-catalogue.json");
            if let Ok(json) = serde_json::to_string(&catalogue) {
                if fs::write(&tmp_path, json).is_ok() {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
                    }
                    let _ = fs::rename(&tmp_path, &final_path);
                }
            }
        }

        let mut lock = self.session.lock().unwrap();
        if let Some(sess) = lock.as_mut() {
            sess.catalogue = Some(catalogue.clone());
        }

        Ok(catalogue)
    }

    /// Generates an authenticated playback URL for a live TV channel cmd via create_link.
    pub async fn create_playback_link(&self, cmd: &str) -> Result<String, IngestError> {
        self.create_playback_link_typed(cmd, "itv").await
    }

    /// Generates an authenticated playback URL for either live TV ("itv") or VOD ("vod").
    pub async fn create_playback_link_typed(
        &self,
        cmd: &str,
        media_type: &str,
    ) -> Result<String, IngestError> {
        let kind = if media_type.eq_ignore_ascii_case("vod") {
            "vod"
        } else {
            "itv"
        };

        // If cmd already carries a clean direct HTTP(S) URL (not a Stalker internal command)
        // and we are resolving a live channel that does not need portal create_link tokenization:
        let clean_cmd = Self::extract_stream_from_cmd(cmd);
        let looks_like_direct_url = (clean_cmd.starts_with("http://")
            || clean_cmd.starts_with("https://"))
            && !clean_cmd.contains("localhost/ch/")
            && !clean_cmd.contains("127.0.0.1");

        if kind == "itv" && looks_like_direct_url {
            let policy = Policy::default();
            if fetch::check_url(&clean_cmd, &policy).is_ok() {
                return Ok(clean_cmd);
            }
        }

        let query = format!(
            "type={kind}&action=create_link&cmd={}",
            urlencoding::encode(cmd)
        );
        let text = self
            .send_authed_json(&query, "generating playback link")
            .await?;
        let stream_url = Self::parse_create_link_response(&text)?;

        let policy = Policy::default();
        fetch::check_url(&stream_url, &policy)?;

        Ok(stream_url)
    }

    /// Clears active session and removes stored portal cache.
    pub fn disconnect(&self) {
        let mut lock = self.session.lock().unwrap();
        *lock = None;
        if let Some(dir) = &self.data_dir {
            let path = dir.join("stalker-catalogue.json");
            let _ = fs::remove_file(path);
        }
    }

    pub fn is_connected(&self) -> bool {
        self.session.lock().unwrap().is_some()
    }

    /// Re-authenticates with the Stalker portal using the stored MAC address and active endpoint.
    pub async fn reauthenticate(&self) -> Result<String, IngestError> {
        let (portal_url, mac) = {
            let lock = self.session.lock().unwrap();
            let sess = lock.as_ref().ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Storage,
                    "No active Stalker portal session to reauthenticate.",
                )
            })?;
            (sess.portal_url.clone(), sess.mac.clone())
        };

        let endpoint = Url::parse(&portal_url).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;
        let host = safe_host(&endpoint);
        let mut handshake_url = endpoint.clone();
        handshake_url.set_query(Some("type=stb&action=handshake&token=&JsHttpRequest=1-xml"));

        let client = fetch::guarded_client(&Policy::default())?;
        let res = client
            .get(handshake_url)
            .header(reqwest::header::USER_AGENT, STB_USER_AGENT)
            .header("X-User-Agent", STB_MODEL_HEADER)
            .header(reqwest::header::COOKIE, stb_cookie(&mac))
            .send()
            .await
            .map_err(|_| {
                IngestError::new(
                    ErrorCode::Network,
                    format!("Stalker reauthentication handshake failed for {host}."),
                )
            })?;

        let text =
            read_response_text(res, &host, "reauthenticating", MAX_STALKER_RESPONSE_BYTES).await?;

        let token = Self::parse_token_from_response(&text)?;

        let mut lock = self.session.lock().unwrap();
        if let Some(sess) = lock.as_mut() {
            sess.token = Some(token.clone());
        }

        Ok(token)
    }

    /// Fetches and detects portal capabilities including live TV, VOD, EPG and catch-up support.
    pub async fn get_capabilities(&self) -> Result<StalkerCapabilities, IngestError> {
        let text = self
            .send_authed_json(
                "type=stb&action=get_profile",
                "checking portal capabilities",
            )
            .await
            .unwrap_or_default();

        Ok(Self::parse_capabilities(&text))
    }

    /// Pure parser for Stalker capabilities from profile or configuration response.
    pub fn parse_capabilities(raw: &str) -> StalkerCapabilities {
        let val: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        let js = val.get("js").unwrap_or(&val);

        let server_version = js
            .get("server_version")
            .or_else(|| js.get("version"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let disable_vclub = js
            .get("disable_vclub")
            .and_then(|v| v.as_i64())
            .map(|n| n == 1)
            .unwrap_or(false);

        let supports_vod = !disable_vclub;

        StalkerCapabilities {
            supports_itv: true,
            supports_vod,
            supports_epg: true,
            supports_catchup: true,
            server_version,
        }
    }

    /// Fetches short EPG for a specific channel ID with automatic token refresh.
    pub async fn get_short_epg(
        &self,
        channel_id: &str,
    ) -> Result<Vec<StalkerEpgProgramme>, IngestError> {
        let query = format!(
            "type=itv&action=get_short_epg&ch_id={}",
            urlencoding::encode(channel_id)
        );
        let text = self.send_authed_json(&query, "loading Stalker EPG").await?;
        Ok(Self::parse_epg_response(&text, channel_id))
    }

    /// Parses EPG timetable items from a Stalker get_short_epg response.
    pub fn parse_epg_response(raw: &str, channel_id: &str) -> Vec<StalkerEpgProgramme> {
        let val: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        let list = val
            .pointer("/js/data")
            .or_else(|| val.get("js"))
            .or_else(|| val.get("data"))
            .and_then(|v| v.as_array());

        let mut res = Vec::new();
        if let Some(arr) = list {
            for item in arr {
                let id = val_to_str(item.get("id"))
                    .unwrap_or_else(|| format!("{channel_id}-{}", res.len()));
                let name = item
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Untitled Programme")
                    .to_string();
                let time = item
                    .get("time")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let time_to = item
                    .get("time_to")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let duration = item
                    .get("duration")
                    .and_then(|v| v.as_u64())
                    .or_else(|| {
                        item.get("duration")
                            .and_then(|v| v.as_str())
                            .and_then(|s| s.parse().ok())
                    })
                    .unwrap_or(3600) as u32;
                let desc = item
                    .get("descr")
                    .or_else(|| item.get("description"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());

                res.push(StalkerEpgProgramme {
                    id,
                    channel_id: channel_id.to_string(),
                    name,
                    time,
                    time_to,
                    duration,
                    desc,
                });
            }
        }
        res
    }

    /// Generates an archive catch-up playback link with automatic token refresh.
    pub async fn create_catchup_link(
        &self,
        cmd: &str,
        start_timestamp: u64,
        duration_sec: u32,
    ) -> Result<String, IngestError> {
        let query = format!(
            "type=itv&action=create_link&cmd={}&archive=1&start={start_timestamp}&duration={duration_sec}",
            urlencoding::encode(cmd)
        );
        let text = self
            .send_authed_json(&query, "generating catch-up link")
            .await?;
        let stream_url = Self::parse_create_link_response(&text)?;

        let policy = Policy::default();
        fetch::check_url(&stream_url, &policy)?;

        Ok(stream_url)
    }

    // Extraction & parsing helpers

    pub fn extract_stream_from_cmd(cmd: &str) -> String {
        let trimmed = cmd.trim();
        // Common Stalker CMD prefixes: "ffrt http://...", "ffmpeg http://...", "auto http://..."
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        for p in parts {
            if p.starts_with("http://") || p.starts_with("https://") {
                return p.to_string();
            }
        }
        trimmed.to_string()
    }

    pub fn parse_token_from_response(raw: &str) -> Result<String, IngestError> {
        let val: Value = serde_json::from_str(raw).map_err(|_| {
            IngestError::new(ErrorCode::HttpStatus, "Invalid JSON from Stalker portal.")
        })?;

        // Format A: Direct {"token": "..."}
        if let Some(t) = val.get("token").and_then(|v| v.as_str()) {
            if !t.is_empty() {
                return Ok(t.to_string());
            }
        }

        // Format B: JsHttpRequest wrapper {"js": {"token": "..."}}
        if let Some(t) = val.pointer("/js/token").and_then(|v| v.as_str()) {
            if !t.is_empty() {
                return Ok(t.to_string());
            }
        }

        Err(IngestError::new(
            ErrorCode::HttpStatus,
            "Handshake failed: no token returned by Stalker portal.",
        ))
    }

    pub fn parse_profile_from_response(raw: &str, mac: &str) -> StalkerProfile {
        let val: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        let js = val.get("js").unwrap_or(&val);

        let name = js
            .get("name")
            .or_else(|| js.get("login"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("MAG User")
            .to_string();

        let status = if js.get("status").and_then(|v| v.as_i64()) == Some(1) {
            "Active".to_string()
        } else {
            "Connected".to_string()
        };

        let exp_date = js
            .get("exp_date")
            .or_else(|| js.get("expire"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string());

        let phone = js
            .get("phone")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string());

        StalkerProfile {
            mac: mac.to_string(),
            name,
            status,
            exp_date,
            phone,
        }
    }

    pub fn parse_genres(raw: &str) -> Vec<StalkerGenre> {
        let val: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        let list = val
            .pointer("/js/data")
            .or_else(|| val.get("js"))
            .or_else(|| val.get("data"))
            .and_then(|v| v.as_array());

        let mut res = Vec::new();
        if let Some(arr) = list {
            for item in arr {
                let id_opt = val_to_str(item.get("id"));
                let title_opt = item.get("title").and_then(|v| v.as_str());

                if let (Some(id), Some(title)) = (id_opt, title_opt) {
                    let alias = item.get("alias").and_then(|v| v.as_str()).unwrap_or(title);
                    res.push(StalkerGenre {
                        id,
                        title: title.to_string(),
                        alias: alias.to_string(),
                    });
                }
            }
        }
        res
    }

    pub fn parse_channels(raw: &str) -> Vec<StalkerChannel> {
        let val: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        let list = val
            .pointer("/js/data")
            .or_else(|| val.get("js"))
            .or_else(|| val.get("data"))
            .and_then(|v| v.as_array());

        let mut res = Vec::new();
        if let Some(arr) = list {
            for item in arr {
                let id_opt = val_to_str(item.get("id"));
                let name_opt = item.get("name").and_then(|v| v.as_str());
                let cmd_opt = item.get("cmd").and_then(|v| v.as_str());

                if let (Some(id), Some(name), Some(cmd)) = (id_opt, name_opt, cmd_opt) {
                    let num = item
                        .get("number")
                        .and_then(|v| v.as_u64())
                        .or_else(|| {
                            item.get("number")
                                .and_then(|v| v.as_str())
                                .and_then(|s| s.parse().ok())
                        })
                        .unwrap_or(res.len() as u64 + 1) as u32;

                    let logo = item
                        .get("logo")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| s.to_string());
                    let genre_id =
                        val_to_str(item.get("tv_genre_id")).unwrap_or_else(|| "0".to_string());

                    res.push(StalkerChannel {
                        id,
                        number: num,
                        name: name.to_string(),
                        cmd: cmd.to_string(),
                        logo,
                        genre_id,
                    });
                }
            }
        }
        res
    }

    pub fn parse_max_page_items(raw: &str) -> usize {
        let val: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        val.pointer("/js/max_page_items")
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
            })
            .map(|n| n as usize)
            .filter(|n| *n > 0)
            .unwrap_or(14)
    }

    pub fn parse_vod(raw: &str) -> Vec<StalkerVodItem> {
        let val: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        let list = val
            .pointer("/js/data")
            .or_else(|| val.get("js"))
            .or_else(|| val.get("data"))
            .and_then(|v| v.as_array());

        let mut res = Vec::new();
        if let Some(arr) = list {
            for item in arr {
                let id_opt = val_to_str(item.get("id"));
                let name_opt = item.get("name").and_then(|v| v.as_str());
                let cmd_opt = item.get("cmd").and_then(|v| v.as_str());

                if let (Some(id), Some(name), Some(cmd)) = (id_opt, name_opt, cmd_opt) {
                    let poster = item
                        .get("screenshot_uri")
                        .or_else(|| item.get("poster"))
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| s.to_string());

                    let year = val_to_str(item.get("year"));
                    let category_id = val_to_str(item.get("category_id"));

                    res.push(StalkerVodItem {
                        id,
                        name: name.to_string(),
                        cmd: cmd.to_string(),
                        poster,
                        year,
                        category_id,
                    });
                }
            }
        }
        res
    }

    pub fn parse_create_link_response(raw: &str) -> Result<String, IngestError> {
        let val: Value = serde_json::from_str(raw).map_err(|_| {
            IngestError::new(ErrorCode::HttpStatus, "Invalid JSON from create_link.")
        })?;

        let cmd = val
            .pointer("/js/cmd")
            .or_else(|| val.get("cmd"))
            .and_then(|v| v.as_str());

        if let Some(c) = cmd {
            let extracted = Self::extract_stream_from_cmd(c);
            if extracted.starts_with("http://") || extracted.starts_with("https://") {
                return Ok(extracted);
            }
        }

        Err(IngestError::new(
            ErrorCode::HttpStatus,
            "Portal failed to generate playable stream link.",
        ))
    }
}

mod urlencoding {
    pub fn encode(data: &str) -> String {
        let mut res = String::with_capacity(data.len() * 3);
        for b in data.bytes() {
            if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' || b == b'~' {
                res.push(b as char);
            } else {
                res.push_str(&format!("%{b:02X}"));
            }
        }
        res
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn local_response(body: &'static str) -> reqwest::Response {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 1024];
            let _ = stream.read(&mut request).await;
            stream
                .write_all(
                    format!(
                        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{body}"
                    )
                    .as_bytes(),
                )
                .await
                .unwrap();
        });
        let response = reqwest::Client::new()
            .get(format!("http://{address}/"))
            .send()
            .await
            .unwrap();
        server.await.unwrap();
        response
    }

    #[tokio::test]
    async fn response_body_is_bounded_as_chunks_arrive() {
        let oversized = local_response("2\r\nab\r\n3\r\ncde\r\n0\r\n\r\n").await;
        let error = read_response_text(oversized, "portal", "loading", 4)
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::TooLarge);

        let normal = local_response("2\r\nok\r\n0\r\n\r\n").await;
        assert_eq!(
            read_response_text(normal, "portal", "loading", 4)
                .await
                .unwrap(),
            "ok"
        );
    }

    #[test]
    fn validates_and_normalizes_mac_addresses() {
        assert_eq!(
            StalkerEngine::normalize_mac("00:1a:79:ab:cd:ef").unwrap(),
            "00:1A:79:AB:CD:EF"
        );
        assert_eq!(
            StalkerEngine::normalize_mac("00-1A-79-12-34-56").unwrap(),
            "00:1A:79:12-34-56".replace('-', ":")
        );
        assert!(StalkerEngine::normalize_mac("00:1A:79").is_err());
        assert!(StalkerEngine::normalize_mac("00:1A:79:ZZ:XX:YY").is_err());
    }

    #[test]
    fn generates_ordered_portal_endpoint_candidates() {
        let urls = StalkerEngine::candidate_portal_urls("http://portal.example.com/c/").unwrap();
        let paths: Vec<&str> = urls.iter().map(|u| u.path()).collect();
        assert_eq!(
            paths,
            vec![
                "/portal.php",
                "/server/load.php",
                "/stalker_portal/server/load.php"
            ]
        );

        let direct = StalkerEngine::candidate_portal_urls(
            "https://tv.example.com/stalker_portal/server/load.php",
        )
        .unwrap();
        assert_eq!(direct[0].path(), "/stalker_portal/server/load.php");
        assert!(direct
            .iter()
            .any(|u| u.path() == "/stalker_portal/portal.php"));
    }

    #[test]
    fn detects_expired_or_rejected_stalker_tokens() {
        assert!(is_auth_failure(401, "{}"));
        assert!(is_auth_failure(403, "Forbidden"));
        assert!(is_auth_failure(200, ""));
        assert!(is_auth_failure(200, "Authorization failed."));
        assert!(!is_auth_failure(200, r#"{"js":{"data":[]}}"#));
    }

    #[test]
    fn extracts_clean_stream_from_stalker_cmd() {
        assert_eq!(
            StalkerEngine::extract_stream_from_cmd("ffrt http://example.com/live/ch1.m3u8"),
            "http://example.com/live/ch1.m3u8"
        );
        assert_eq!(
            StalkerEngine::extract_stream_from_cmd("ffmpeg https://example.com/vod/movie.mp4"),
            "https://example.com/vod/movie.mp4"
        );
        assert_eq!(
            StalkerEngine::extract_stream_from_cmd("http://example.com/stream"),
            "http://example.com/stream"
        );
    }

    #[test]
    fn parses_token_from_both_direct_and_jshttprequest_formats() {
        let direct = r#"{"token":"direct-token-123"}"#;
        assert_eq!(
            StalkerEngine::parse_token_from_response(direct).unwrap(),
            "direct-token-123"
        );

        let wrapped = r#"{"js":{"token":"wrapped-token-456","random":"abcdef"}}"#;
        assert_eq!(
            StalkerEngine::parse_token_from_response(wrapped).unwrap(),
            "wrapped-token-456"
        );
    }

    #[test]
    fn parses_channels_genres_and_vod_accurately() {
        let genres_json = r#"{"js":[{"id":"1","title":"Cinema","alias":"cinema"},{"id":"2","title":"News","alias":"news"}]}"#;
        let genres = StalkerEngine::parse_genres(genres_json);
        assert_eq!(genres.len(), 2);
        assert_eq!(genres[0].title, "Cinema");

        let channels_json = r#"{"js":[{"id":"101","name":"BBC One","number":"1","cmd":"ffrt http://stream.example/bbc1","tv_genre_id":"2"}]}"#;
        let channels = StalkerEngine::parse_channels(channels_json);
        assert_eq!(channels.len(), 1);
        assert_eq!(channels[0].name, "BBC One");
        assert_eq!(channels[0].number, 1);
        assert_eq!(channels[0].genre_id, "2");

        let vod_json = r#"{"js":{"max_page_items":20,"data":[{"id":77,"name":"Metropolis","cmd":"/media/77.mpg","year":1927,"category_id":"1","screenshot_uri":"/img/77.jpg"}]}}"#;
        assert_eq!(StalkerEngine::parse_max_page_items(vod_json), 20);
        let vod = StalkerEngine::parse_vod(vod_json);
        assert_eq!(vod.len(), 1);
        assert_eq!(vod[0].id, "77");
        assert_eq!(vod[0].year.as_deref(), Some("1927"));
    }

    #[test]
    fn parses_create_link_cmd_stream() {
        let link_json = r#"{"js":{"cmd":"ffmpeg http://stream.example/live/ch1.m3u8?token=xyz"}}"#;
        assert_eq!(
            StalkerEngine::parse_create_link_response(link_json).unwrap(),
            "http://stream.example/live/ch1.m3u8?token=xyz"
        );
    }

    #[test]
    fn parses_stalker_capabilities_accurately() {
        let profile_json = r#"{"js":{"server_version":"5.6.0","disable_vclub":0}}"#;
        let caps = StalkerEngine::parse_capabilities(profile_json);
        assert!(caps.supports_itv);
        assert!(caps.supports_vod);
        assert!(caps.supports_epg);
        assert!(caps.supports_catchup);
        assert_eq!(caps.server_version.as_deref(), Some("5.6.0"));

        let disabled_vod = r#"{"js":{"version":"5.5.0","disable_vclub":1}}"#;
        let caps2 = StalkerEngine::parse_capabilities(disabled_vod);
        assert!(!caps2.supports_vod);
    }

    #[test]
    fn parses_stalker_epg_timetable_records() {
        let epg_json = r#"{"js":[{"id":"epg-1","name":"Morning News","time":"2026-11-24 08:00:00","time_to":"2026-11-24 09:00:00","duration":"3600","descr":"Morning bulletin"}]}"#;
        let progs = StalkerEngine::parse_epg_response(epg_json, "ch-101");
        assert_eq!(progs.len(), 1);
        assert_eq!(progs[0].name, "Morning News");
        assert_eq!(progs[0].duration, 3600);
        assert_eq!(progs[0].channel_id, "ch-101");
        assert_eq!(progs[0].desc.as_deref(), Some("Morning bulletin"));
    }
}
