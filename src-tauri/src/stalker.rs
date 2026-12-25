// stalker.rs - MAG / Stalker / Ministra middleware portal ingestion engine for Kinora.
// Handles multi-variant STB handshake, MAC authentication, automatic token refresh,
// live channels, paginated VOD, short EPG, and catch-up link generation through fetch.rs guards.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};
use crate::sources::{Origin, SavedChannel, SavedSource, StalkerBindIntent, StalkerBinding, Store};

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
    generation: u64,
    portal_url: String,
    mac: String,
    token: Option<String>,
    profile: Option<StalkerProfile>,
    catalogue: Option<StalkerCatalogue>,
    vod_enabled: bool,
}

pub struct StalkerEngine {
    data_dir: Option<PathBuf>,
    policy: Policy,
    session: Mutex<Option<StalkerSession>>,
    generation: AtomicU64,
    retired: AtomicBool,
}

impl StalkerEngine {
    pub fn new(data_dir: Option<PathBuf>) -> Self {
        Self {
            data_dir,
            policy: Policy::default(),
            session: Mutex::new(None),
            generation: AtomicU64::new(0),
            retired: AtomicBool::new(false),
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
        Self::candidate_portal_urls_with_policy(raw, &Policy::default())
    }

    fn candidate_portal_urls_with_policy(
        raw: &str,
        policy: &Policy,
    ) -> Result<Vec<Url>, IngestError> {
        let trimmed = raw.trim();
        let parsed = Url::parse(trimmed).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;

        fetch::check_url(parsed.as_str(), policy)?;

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

    fn retired() -> IngestError {
        IngestError::new(
            ErrorCode::Storage,
            "Stalker portal ownership changed; reconnect and retry.",
        )
    }

    fn session_snapshot(&self) -> Result<StalkerSession, IngestError> {
        let lock = self.session.lock().unwrap();
        let sess = lock.as_ref().ok_or_else(|| {
            IngestError::new(ErrorCode::Storage, "No active Stalker portal session.")
        })?;
        if self.retired.load(Ordering::SeqCst)
            || sess.generation != self.generation.load(Ordering::SeqCst)
        {
            return Err(Self::retired());
        }
        Ok(sess.clone())
    }

    fn require_generation(&self, generation: u64) -> Result<StalkerSession, IngestError> {
        let session = self.session_snapshot()?;
        if session.generation != generation {
            return Err(Self::retired());
        }
        Ok(session)
    }

    fn check_connect_generation(&self, generation: u64) -> Result<(), IngestError> {
        if self.retired.load(Ordering::SeqCst)
            || self.generation.load(Ordering::SeqCst) != generation
        {
            return Err(Self::retired());
        }
        Ok(())
    }

    async fn send_authed_json(
        &self,
        query_without_token: &str,
        action_label: &str,
    ) -> Result<String, IngestError> {
        let generation = self.session_snapshot()?.generation;
        self.send_owned_json(generation, query_without_token, action_label)
            .await
    }

    async fn send_owned_json(
        &self,
        generation: u64,
        query_without_token: &str,
        action_label: &str,
    ) -> Result<String, IngestError> {
        let session = self.require_generation(generation)?;
        let endpoint_str = session.portal_url;
        let mac = session.mac;
        let mut token = session.token.unwrap_or_default();
        let endpoint = Url::parse(&endpoint_str).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;
        let host = safe_host(&endpoint);
        let client = fetch::guarded_client(&self.policy)?;

        for attempt in 0..2 {
            self.require_generation(generation)?;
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
                if let Ok(fresh_token) = self.reauthenticate_owned(generation).await {
                    token = fresh_token;
                    continue;
                }
            }

            self.require_generation(generation)?;
            if status >= 400 || is_auth_failure(status, &text) {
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
        let candidates = Self::candidate_portal_urls_with_policy(portal_url, &self.policy)?;
        let generation = {
            let _lock = self.session.lock().unwrap();
            if self.retired.load(Ordering::SeqCst) {
                return Err(Self::retired());
            }
            self.generation.fetch_add(1, Ordering::SeqCst) + 1
        };
        let client = fetch::guarded_client(&self.policy)?;

        let mut working_endpoint: Option<Url> = None;
        let mut token_opt: Option<String> = None;
        let mut last_err: Option<IngestError> = None;

        for endpoint in candidates {
            self.check_connect_generation(generation)?;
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

            self.check_connect_generation(generation)?;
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

        self.check_connect_generation(generation)?;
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

        if !profile_res.status().is_success() {
            return Err(IngestError::new(
                ErrorCode::HttpStatus,
                "Stalker profile was refused.",
            ));
        }
        let profile_text = read_response_text(
            profile_res,
            &host,
            "loading profile",
            MAX_STALKER_RESPONSE_BYTES,
        )
        .await?;
        if is_auth_failure(200, &profile_text)
            || serde_json::from_str::<Value>(&profile_text)
                .ok()
                .and_then(|v| v.get("js").cloned().or(Some(v)))
                .is_none_or(|v| !v.is_object())
        {
            return Err(IngestError::new(
                ErrorCode::HttpStatus,
                "Stalker profile was invalid.",
            ));
        }
        let profile = Self::parse_profile_from_response(&profile_text, &norm_mac);

        let mut session = StalkerSession {
            generation,
            portal_url: endpoint.to_string(),
            mac: norm_mac,
            token: Some(token),
            profile: Some(profile.clone()),
            catalogue: None,
            vod_enabled: Self::parse_capabilities(&profile_text).supports_vod,
        };

        let mut lock = self.session.lock().unwrap();
        self.check_connect_generation(generation)?;
        if let Some(previous) = lock
            .as_ref()
            .filter(|p| p.portal_url == session.portal_url && p.mac == session.mac)
        {
            session.catalogue = previous.catalogue.clone();
        }
        *lock = Some(session);

        Ok(profile)
    }

    fn require_owner(&self, portal_url: &str, mac: &str) -> Result<StalkerSession, IngestError> {
        let session = self.session_snapshot()?;
        let mac = Self::normalize_mac(mac)?;
        if session.mac != mac
            || !Self::candidate_portal_urls_with_policy(portal_url, &self.policy)?
                .iter()
                .any(|u| u.as_str() == session.portal_url)
        {
            return Err(Self::retired());
        }
        Ok(session)
    }

    pub async fn load_catalogue(&self) -> Result<StalkerCatalogue, IngestError> {
        let session = self.session_snapshot()?;
        self.load_catalogue_owned(&session.portal_url, &session.mac)
            .await
    }

    /// The expected source is required; a separately completed handshake does
    /// not authorize importing another portal that won the active session.
    pub async fn load_catalogue_owned(
        &self,
        portal_url: &str,
        mac: &str,
    ) -> Result<StalkerCatalogue, IngestError> {
        let session = self.require_owner(portal_url, mac)?;
        let generation = session.generation;
        let endpoint_str = session.portal_url;
        let mac = session.mac;
        let stored_profile = session.profile;
        let vod_enabled = session.vod_enabled;
        let genres_text = self
            .send_owned_json(generation, "type=itv&action=get_genres", "loading genres")
            .await?;
        let genres = Self::parse_genres(&genres_text);
        validate_rows(
            &genres_text,
            genres.len(),
            genres.iter().map(|g| g.id.as_str()),
        )?;
        let channels_text = self
            .send_owned_json(
                generation,
                "type=itv&action=get_all_channels",
                "loading channels",
            )
            .await?;
        let channels = Self::parse_channels(&channels_text);
        validate_rows(
            &channels_text,
            channels.len(),
            channels.iter().map(|c| c.id.as_str()),
        )?;
        if channels
            .iter()
            .any(|c| c.name.trim().is_empty() || c.cmd.trim().is_empty())
        {
            return Err(rows_error());
        }

        let mut vod = Vec::new();
        let mut paging = VodPaging::default();
        for page in 1..=if vod_enabled { MAX_VOD_PAGES } else { 0 } {
            let query = format!("type=vod&action=get_ordered_list&p={page}&sortby=added");
            let text = self
                .send_owned_json(generation, &query, "loading VOD")
                .await?;
            let items = Self::parse_vod(&text);
            let done = paging.accept(&text, &items)?;
            vod.extend(items);
            if done {
                break;
            }
        }
        if vod_enabled && !paging.complete {
            return Err(IngestError::new(
                ErrorCode::TooLarge,
                "Stalker catalogue exceeds the complete-page limit; previous rows retained.",
            ));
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

        // Retain the current complete catalogue only. The historical global disk
        // cache was never read and cannot prove portal ownership after restart.
        let mut lock = self.session.lock().unwrap();
        self.check_connect_generation(generation)?;
        let sess = lock
            .as_mut()
            .filter(|s| s.generation == generation)
            .ok_or_else(Self::retired)?;
        sess.catalogue = Some(catalogue.clone());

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
        let session = self.session_snapshot()?;
        self.create_playback_link_owned(&session.portal_url, &session.mac, cmd, media_type)
            .await
    }

    pub async fn create_playback_link_owned(
        &self,
        portal_url: &str,
        mac: &str,
        cmd: &str,
        media_type: &str,
    ) -> Result<String, IngestError> {
        let generation = self.require_owner(portal_url, mac)?.generation;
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

        if kind == "itv"
            && looks_like_direct_url
            && fetch::check_url(&clean_cmd, &self.policy).is_ok()
        {
            self.require_generation(generation)?;
            return Ok(clean_cmd);
        }

        let query = format!(
            "type={kind}&action=create_link&cmd={}",
            urlencoding::encode(cmd)
        );
        let text = self
            .send_owned_json(generation, &query, "generating playback link")
            .await?;
        let stream_url = Self::parse_create_link_response(&text)?;

        fetch::check_url(&stream_url, &self.policy)?;

        self.require_generation(generation)?;
        Ok(stream_url)
    }

    fn admitted_item(
        &self,
        role: StalkerItemRole,
        raw_id: &str,
    ) -> Result<(StalkerSession, String), IngestError> {
        let session = self.session_snapshot()?;
        let cat = session.catalogue.as_ref().ok_or_else(Self::retired)?;
        let cmd = match role {
            StalkerItemRole::Live => cat
                .channels
                .iter()
                .find(|row| row.id == raw_id)
                .map(|row| row.cmd.clone()),
            StalkerItemRole::Vod => cat
                .vod
                .iter()
                .find(|row| row.id == raw_id)
                .map(|row| row.cmd.clone()),
        }
        .filter(|cmd| !cmd.trim().is_empty())
        .ok_or_else(|| {
            IngestError::new(
                ErrorCode::Storage,
                "Stalker item is not in this source's current catalogue.",
            )
        })?;
        Ok((session, cmd))
    }

    fn admitted_artwork(
        &self,
        role: StalkerItemRole,
        raw_id: &str,
    ) -> Result<(u64, Option<String>), IngestError> {
        let s = self.session_snapshot()?;
        let cat = s.catalogue.as_ref().ok_or_else(Self::retired)?;
        let art = match role {
            StalkerItemRole::Live => cat
                .channels
                .iter()
                .find(|row| row.id == raw_id)
                .map(|row| row.logo.clone()),
            StalkerItemRole::Vod => cat
                .vod
                .iter()
                .find(|row| row.id == raw_id)
                .map(|row| row.poster.clone()),
        }
        .ok_or_else(|| {
            IngestError::new(
                ErrorCode::Storage,
                "Stalker artwork owner is not in the current catalogue.",
            )
        })?;
        // No renderer-visible URL. Native artwork loader must resolve only
        // against the exact current endpoint and recheck owner at byte commit.
        Ok((s.generation, art))
    }

    async fn open_admitted(
        &self,
        role: StalkerItemRole,
        raw_id: &str,
    ) -> Result<String, IngestError> {
        let (s, cmd) = self.admitted_item(role, raw_id)?;
        let result = self
            .create_playback_link_owned(
                &s.portal_url,
                &s.mac,
                &cmd,
                match role {
                    StalkerItemRole::Live => "itv",
                    StalkerItemRole::Vod => "vod",
                },
            )
            .await?;
        self.require_generation(s.generation)?;
        Ok(result)
    }

    async fn epg_admitted(&self, raw_id: &str) -> Result<Vec<StalkerEpgProgramme>, IngestError> {
        let (s, _) = self.admitted_item(StalkerItemRole::Live, raw_id)?;
        let query = format!(
            "type=itv&action=get_short_epg&ch_id={}",
            urlencoding::encode(raw_id)
        );
        let text = self
            .send_owned_json(s.generation, &query, "loading Stalker EPG")
            .await?;
        let rows = Self::parse_epg_response(&text, raw_id);
        let value = rows_value(&text)?;
        let raw_rows = value
            .pointer("/js/data")
            .or_else(|| value.get("js"))
            .or_else(|| value.get("data"))
            .and_then(Value::as_array)
            .ok_or_else(rows_error)?;
        if raw_rows.len() != rows.len() || rows.len() > 50_000 {
            return Err(rows_error());
        }
        for raw in raw_rows {
            for field in ["channelId", "channel_id", "ch_id"] {
                if raw.get(field).is_some() && val_to_str(raw.get(field)).as_deref() != Some(raw_id)
                {
                    return Err(rows_error());
                }
            }
        }
        if rows
            .iter()
            .any(|row| row.time.is_empty() || row.time_to.is_empty() || row.id.trim().is_empty())
        {
            return Err(rows_error());
        }
        self.require_generation(s.generation)?;
        Ok(rows)
    }

    async fn catchup_admitted(
        &self,
        raw_id: &str,
        start: u64,
        duration: u32,
    ) -> Result<String, IngestError> {
        let (s, cmd) = self.admitted_item(StalkerItemRole::Live, raw_id)?;
        let result = self.create_catchup_link(&cmd, start, duration).await?;
        self.require_generation(s.generation)?;
        Ok(result)
    }

    /// Clears active session and removes stored portal cache.
    pub fn disconnect(&self) {
        let mut lock = self.session.lock().unwrap();
        self.generation.fetch_add(1, Ordering::SeqCst);
        *lock = None;
        if let Some(dir) = &self.data_dir {
            let path = dir.join("stalker-catalogue.json");
            let _ = fs::remove_file(path);
        }
    }

    fn retire_owner(&self) {
        let mut lock = self.session.lock().unwrap();
        self.retired.store(true, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);
        *lock = None;
    }

    pub fn is_connected(&self) -> bool {
        self.session.lock().unwrap().is_some()
    }

    /// Re-authenticates with the Stalker portal using the stored MAC address and active endpoint.
    pub async fn reauthenticate(&self) -> Result<String, IngestError> {
        let generation = self.session_snapshot()?.generation;
        self.reauthenticate_owned(generation).await
    }

    async fn reauthenticate_owned(&self, generation: u64) -> Result<String, IngestError> {
        let session = self.require_generation(generation)?;
        let portal_url = session.portal_url;
        let mac = session.mac;
        let endpoint = Url::parse(&portal_url).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;
        let host = safe_host(&endpoint);
        let mut handshake_url = endpoint.clone();
        handshake_url.set_query(Some("type=stb&action=handshake&token=&JsHttpRequest=1-xml"));

        let client = fetch::guarded_client(&self.policy)?;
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
        self.check_connect_generation(generation)?;
        let sess = lock
            .as_mut()
            .filter(|s| s.generation == generation)
            .ok_or_else(Self::retired)?;
        sess.token = Some(token.clone());

        Ok(token)
    }

    /// Fetches and detects portal capabilities including live TV, VOD, EPG and catch-up support.
    pub async fn get_capabilities(&self) -> Result<StalkerCapabilities, IngestError> {
        let text = self
            .send_authed_json(
                "type=stb&action=get_profile",
                "checking portal capabilities",
            )
            .await?;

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
            .map(|v| v.as_bool() == Some(true) || v.as_i64() == Some(1) || v.as_str() == Some("1"))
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

        fetch::check_url(&stream_url, &self.policy)?;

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

/// Opaque source-owned catalogue item role. The source owner and raw item ID
/// travel separately; neither is the provider URL, MAC, token or command.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StalkerItemRole {
    Live,
    Vod,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StalkerArtworkRole {
    Logo,
    Poster,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedStalkerArtwork {
    owner_id: String,
    publication: u64,
    item_id: String,
    role: StalkerArtworkRole,
    artwork: crate::artwork::Artwork,
}
static STALKER_ARTWORK_REQUESTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(8);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedStalkerChannel {
    pub id: String,
    pub number: u32,
    pub name: String,
    pub has_logo: bool,
    pub genre_id: String,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedStalkerVod {
    pub id: String,
    pub name: String,
    pub has_poster: bool,
    pub year: Option<String>,
    pub category_id: Option<String>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedStalkerCatalogue {
    pub owner_id: String,
    pub publication: u64,
    pub name: String,
    pub genres: Vec<StalkerGenre>,
    pub channels: Vec<OwnedStalkerChannel>,
    pub vod: Vec<OwnedStalkerVod>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedStalkerSourceReceipt {
    pub source: SavedSource,
    pub catalogue: OwnedStalkerCatalogue,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedStalkerEpgReceipt {
    pub owner_id: String,
    pub publication: u64,
    pub entries: Vec<StalkerEpgProgramme>,
}

fn validate_owned_projection(cat: &OwnedStalkerCatalogue) -> Result<(), IngestError> {
    let text = |value: &str, max: usize| {
        !value.trim().is_empty()
            && value.chars().count() <= max
            && !value.chars().any(char::is_control)
    };
    let id = |value: &str| text(value, 256) && urlencoding::encode(value).len() <= 512;
    if !text(&cat.name, 256)
        || cat.genres.len() > 10_000
        || cat.channels.len() > 50_000
        || cat.vod.len() > MAX_VOD_ITEMS
        || cat
            .genres
            .iter()
            .any(|r| !id(&r.id) || !text(&r.title, 1024) || !text(&r.alias, 1024))
        || cat
            .channels
            .iter()
            .any(|r| !id(&r.id) || !text(&r.name, 256) || !id(&r.genre_id))
        || cat.vod.iter().any(|r| {
            !id(&r.id)
                || !text(&r.name, 256)
                || r.year.as_ref().is_some_and(|v| !text(v, 32))
                || r.category_id.as_ref().is_some_and(|v| !id(v))
        })
    {
        return Err(rows_error());
    }
    Ok(())
}

fn project_saved_source(
    owner: &str,
    url: &str,
    name: &str,
    catalogue: &OwnedStalkerCatalogue,
    now: f64,
) -> SavedSource {
    let genres: HashMap<_, _> = catalogue
        .genres
        .iter()
        .map(|g| (g.id.as_str(), g.title.as_str()))
        .collect();
    SavedSource {
        id: owner.to_owned(),
        name: name.to_owned(),
        origin: Origin::Url,
        url: Some(url.to_owned()),
        label: "Stalker Portal".to_string(),
        added_at: now,
        last_success: Some(now),
        skipped: 0,
        duplicates: 0,
        channels: catalogue
            .channels
            .iter()
            .map(|row| {
                let raw = urlencoding::encode(&row.id);
                SavedChannel {
                    key: format!("stalker-live:{raw}"),
                    tvg_id: Some(format!("stalker:{owner}/{raw}")),
                    name: row.name.clone(),
                    group: Some(
                        genres
                            .get(row.genre_id.as_str())
                            .copied()
                            .unwrap_or("Uncategorised")
                            .to_owned(),
                    ),
                    chno: (1..=99_999).contains(&row.number).then_some(row.number),
                    broadcast_role: Some(crate::m3u::BroadcastRole::Channel),
                    logo: None,
                }
            })
            .collect(),
    }
}

struct OwnerSlot {
    portal_url: String,
    mac: String,
    pending: u64,
    pending_engine: Option<Arc<StalkerEngine>>,
    ready: Option<(u64, Arc<StalkerEngine>, Option<StalkerBinding>)>,
}
struct StalkerConnectRequest<'a> {
    owner: &'a str,
    portal_url: &'a str,
    mac: &'a str,
    name: &'a str,
    intent: StalkerBindIntent,
}

pub(crate) struct StalkerCatchupRequest<'a> {
    pub owner: &'a str,
    pub item_id: &'a str,
    pub start: u64,
    pub duration: u32,
    pub publication: u64,
}

/// Native capability boundary. Not a persisted credential vault; cold recovery
/// must use the exact explicitly admitted saved source, never first portal.
pub struct StalkerOwners {
    slots: Mutex<HashMap<String, OwnerSlot>>,
    sequence: AtomicU64,
    policy: Policy,
}
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum StalkerOwnerStatus {
    Ready {
        #[serde(rename = "ownerId")]
        owner_id: String,
        publication: u64,
    },
    Saved {
        #[serde(rename = "ownerId")]
        owner_id: String,
    },
    ReconnectRequired {
        #[serde(rename = "ownerId")]
        owner_id: String,
    },
}

// Dropping an IPC future before completion must not strand a pending child
// or leave its token usable. No registry lock is held across network awaits.
struct PendingOwnerGuard<'a> {
    owners: &'a StalkerOwners,
    owner: String,
    sequence: u64,
    candidate: Arc<StalkerEngine>,
    completed: bool,
}
impl Drop for PendingOwnerGuard<'_> {
    fn drop(&mut self) {
        if !self.completed {
            self.candidate.retire_owner();
            self.owners.fail(&self.owner, self.sequence);
        }
    }
}

impl StalkerOwners {
    pub fn new() -> Self {
        Self {
            slots: Mutex::new(HashMap::new()),
            sequence: AtomicU64::new(0),
            policy: Policy::default(),
        }
    }

    fn begin(
        &self,
        owner: &str,
        portal_url: &str,
        mac: &str,
    ) -> Result<(u64, String, String, Arc<StalkerEngine>), IngestError> {
        if owner.is_empty()
            || owner.len() > 128
            || !owner
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(IngestError::new(
                ErrorCode::InvalidUrl,
                "Invalid Stalker source identifier.",
            ));
        }
        let mut url = Url::parse(portal_url.trim()).map_err(|_| {
            IngestError::new(ErrorCode::InvalidUrl, "Invalid Stalker portal address.")
        })?;
        fetch::check_url(url.as_str(), &self.policy)?;
        if url.query().is_some() || url.fragment().is_some() {
            return Err(IngestError::new(
                ErrorCode::InvalidUrl,
                "Stalker portal address must not contain a query or fragment.",
            ));
        }
        let path = url.path().trim_end_matches('/').to_string();
        url.set_path(&path);
        let url = url.to_string();
        let mac = StalkerEngine::normalize_mac(mac)?;
        let mut slots = self.slots.lock().unwrap();
        if let Some(slot) = slots.get(owner) {
            if slot.portal_url != url || slot.mac != mac {
                return Err(StalkerEngine::retired());
            }
        } else if slots.len() >= 64 {
            return Err(IngestError::new(
                ErrorCode::TooLarge,
                "Too many active Stalker source owners.",
            ));
        }
        let sequence = self.sequence.fetch_add(1, Ordering::SeqCst) + 1;
        let mut engine = StalkerEngine::new(None);
        engine.policy = self.policy.clone();
        let engine = Arc::new(engine);
        let slot = slots.entry(owner.to_owned()).or_insert_with(|| OwnerSlot {
            portal_url: url.clone(),
            mac: mac.clone(),
            pending: sequence,
            pending_engine: None,
            ready: None,
        });
        if let Some(previous) = slot.pending_engine.replace(engine.clone()) {
            previous.retire_owner();
        }
        slot.pending = sequence;
        Ok((sequence, url, mac, engine))
    }
    fn fail(&self, owner: &str, sequence: u64) {
        let mut slots = self.slots.lock().unwrap();
        if let Some(slot) = slots.get_mut(owner).filter(|slot| slot.pending == sequence) {
            if let Some(candidate) = slot.pending_engine.take() {
                candidate.retire_owner();
            }
            if slot.ready.is_none() {
                slots.remove(owner);
            }
        }
    }
    fn publish_with<T>(
        &self,
        owner: &str,
        sequence: u64,
        engine: Arc<StalkerEngine>,
        commit: impl FnOnce() -> Result<(Option<StalkerBinding>, T), IngestError>,
    ) -> Result<T, IngestError> {
        let mut slots = self.slots.lock().unwrap();
        let slot = slots
            .get_mut(owner)
            .filter(|slot| {
                slot.pending == sequence
                    && slot
                        .pending_engine
                        .as_ref()
                        .is_some_and(|pending| Arc::ptr_eq(pending, &engine))
            })
            .ok_or_else(StalkerEngine::retired)?;
        // This is the only lock order: registry -> source store. The durable
        // source+credential transaction must succeed before ready publication.
        let (binding, receipt) = commit()?;
        slot.pending_engine = None;
        if let Some((_, previous, _)) = slot.ready.replace((sequence, engine, binding)) {
            previous.retire_owner();
        }
        Ok(receipt)
    }
    #[cfg(test)]
    fn publish(
        &self,
        owner: &str,
        sequence: u64,
        engine: Arc<StalkerEngine>,
    ) -> Result<(), IngestError> {
        self.publish_with(owner, sequence, engine, || Ok((None, ())))
    }
    async fn connect_candidate<T>(
        &self,
        owner: &str,
        portal_url: &str,
        mac: &str,
        commit: impl FnOnce(
            &str,
            &str,
            OwnedStalkerCatalogue,
        ) -> Result<(Option<StalkerBinding>, T), IngestError>,
    ) -> Result<T, IngestError> {
        let (sequence, url, mac, candidate) = self.begin(owner, portal_url, mac)?;
        let mut pending = PendingOwnerGuard {
            owners: self,
            owner: owner.to_owned(),
            sequence,
            candidate: candidate.clone(),
            completed: false,
        };
        let result = async {
            candidate.connect(&url, &mac).await?;
            let cat = candidate.load_catalogue_owned(&url, &mac).await?;
            let projection = OwnedStalkerCatalogue {
                owner_id: owner.to_owned(),
                publication: sequence,
                name: cat.profile.name,
                genres: cat.genres,
                channels: cat
                    .channels
                    .into_iter()
                    .map(|r| OwnedStalkerChannel {
                        id: r.id,
                        number: r.number,
                        name: r.name,
                        has_logo: r.logo.is_some(),
                        genre_id: r.genre_id,
                    })
                    .collect(),
                vod: cat
                    .vod
                    .into_iter()
                    .map(|r| OwnedStalkerVod {
                        id: r.id,
                        name: r.name,
                        has_poster: r.poster.is_some(),
                        year: r.year,
                        category_id: r.category_id,
                    })
                    .collect(),
            };
            validate_owned_projection(&projection)?;
            self.publish_with(owner, sequence, candidate.clone(), || {
                commit(&url, &mac, projection)
            })
        }
        .await;
        pending.completed = result.is_ok();
        result
    }

    #[cfg(test)]
    async fn connect_and_load(
        &self,
        owner: &str,
        portal_url: &str,
        mac: &str,
    ) -> Result<OwnedStalkerCatalogue, IngestError> {
        self.connect_candidate(owner, portal_url, mac, |_, _, projection| {
            Ok((None, projection))
        })
        .await
    }
    async fn connect_and_persist(
        &self,
        store: &Store,
        request: StalkerConnectRequest<'_>,
        admit: impl FnOnce() -> bool,
    ) -> Result<OwnedStalkerSourceReceipt, IngestError> {
        let StalkerConnectRequest {
            owner,
            portal_url,
            mac,
            name,
            intent,
        } = request;
        self.connect_candidate(owner, portal_url, mac, |url, mac, catalogue| {
            if !admit() {
                return Err(IngestError::new(
                    ErrorCode::Cancelled,
                    "That Stalker setup request was cancelled.",
                ));
            }
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| StalkerEngine::retired())?
                .as_millis() as f64;
            let source = project_saved_source(owner, url, name, &catalogue, now);
            let (binding, source) = store.bind_stalker_source_receipt(source, mac, &intent)?;
            Ok((
                Some(binding),
                OwnedStalkerSourceReceipt { source, catalogue },
            ))
        })
        .await
    }
    pub async fn add_saved_admitted(
        &self,
        store: &Store,
        owner: &str,
        portal_url: &str,
        mac: &str,
        name: &str,
        admit: impl FnOnce() -> bool,
    ) -> Result<OwnedStalkerSourceReceipt, IngestError> {
        let intent = store.prepare_stalker_new(owner)?;
        self.connect_and_persist(
            store,
            StalkerConnectRequest {
                owner,
                portal_url,
                mac,
                name,
                intent,
            },
            admit,
        )
        .await
    }
    pub async fn reconnect_legacy_admitted(
        &self,
        store: &Store,
        owner: &str,
        mac: &str,
        admit: impl FnOnce() -> bool,
    ) -> Result<OwnedStalkerSourceReceipt, IngestError> {
        let intent = store.prepare_stalker_existing(owner, true)?;
        let StalkerBindIntent::LegacyReconnect { source, .. } = &intent else {
            return Err(StalkerEngine::retired());
        };
        let url = source.url.clone().ok_or_else(StalkerEngine::retired)?;
        let name = source.name.clone();
        self.connect_and_persist(
            store,
            StalkerConnectRequest {
                owner,
                portal_url: &url,
                mac,
                name: &name,
                intent,
            },
            admit,
        )
        .await
    }
    pub async fn refresh_saved_admitted(
        &self,
        store: &Store,
        owner: &str,
        admit: impl FnOnce() -> bool,
    ) -> Result<OwnedStalkerSourceReceipt, IngestError> {
        let intent = store.prepare_stalker_existing(owner, false)?;
        let StalkerBindIntent::Refresh { expected, .. } = &intent else {
            return Err(StalkerEngine::retired());
        };
        let url = expected.portal_url.clone();
        let mac = expected.mac.clone();
        self.connect_and_persist(
            store,
            StalkerConnectRequest {
                owner,
                portal_url: &url,
                mac: &mac,
                name: "Stalker",
                intent,
            },
            admit,
        )
        .await
    }
    #[cfg(test)]
    async fn add_saved(
        &self,
        store: &Store,
        owner: &str,
        portal_url: &str,
        mac: &str,
        name: &str,
    ) -> Result<OwnedStalkerSourceReceipt, IngestError> {
        self.add_saved_admitted(store, owner, portal_url, mac, name, || true)
            .await
    }
    #[cfg(test)]
    async fn refresh_saved(
        &self,
        store: &Store,
        owner: &str,
    ) -> Result<OwnedStalkerSourceReceipt, IngestError> {
        self.refresh_saved_admitted(store, owner, || true).await
    }
    pub fn owner_status(
        &self,
        store: &Store,
        owner: &str,
    ) -> Result<StalkerOwnerStatus, IngestError> {
        match store.prepare_stalker_existing(owner, true)? {
            StalkerBindIntent::LegacyReconnect { .. } => {
                Ok(StalkerOwnerStatus::ReconnectRequired {
                    owner_id: owner.to_string(),
                })
            }
            StalkerBindIntent::Refresh { expected, .. } => {
                if let Ok((publication, engine, Some(current))) = self.current(owner) {
                    if current == expected {
                        return self.admit_current(owner, publication, &engine, || {
                            store.with_stalker_owner(owner, &current, || {
                                Ok(StalkerOwnerStatus::Ready {
                                    owner_id: owner.to_string(),
                                    publication,
                                })
                            })
                        });
                    }
                }
                Ok(StalkerOwnerStatus::Saved {
                    owner_id: owner.to_string(),
                })
            }
            StalkerBindIntent::New { .. } => Err(StalkerEngine::retired()),
        }
    }
    fn current(
        &self,
        owner: &str,
    ) -> Result<(u64, Arc<StalkerEngine>, Option<StalkerBinding>), IngestError> {
        self.slots
            .lock()
            .unwrap()
            .get(owner)
            .and_then(|s| s.ready.clone())
            .ok_or_else(StalkerEngine::retired)
    }
    fn check_current(
        &self,
        owner: &str,
        publication: u64,
        engine: &Arc<StalkerEngine>,
    ) -> Result<(), IngestError> {
        let (now, current, _) = self.current(owner)?;
        if now != publication || !Arc::ptr_eq(&current, engine) {
            return Err(StalkerEngine::retired());
        }
        Ok(())
    }
    // The final synchronous sink (e.g. Streams::open) runs under the same
    // owner registry lock as final publication admission, so a removal cannot
    // slip between checking the owner and admitting a new playback session.
    #[cfg(test)]
    async fn open_with<T>(
        &self,
        owner: &str,
        role: StalkerItemRole,
        id: &str,
        admit: impl FnOnce(&str) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let (publication, engine, _) = self.current(owner)?;
        let output = engine.open_admitted(role, id).await?;
        self.admit_current(owner, publication, &engine, || admit(&output))
    }
    fn admit_current<T>(
        &self,
        owner: &str,
        publication: u64,
        engine: &Arc<StalkerEngine>,
        admit: impl FnOnce() -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let slots = self.slots.lock().unwrap();
        let (now, current, _) = slots
            .get(owner)
            .and_then(|slot| slot.ready.as_ref())
            .ok_or_else(StalkerEngine::retired)?;
        if *now != publication || !Arc::ptr_eq(current, engine) {
            return Err(StalkerEngine::retired());
        }
        admit()
    }
    #[cfg(test)]
    async fn open(
        &self,
        owner: &str,
        role: StalkerItemRole,
        id: &str,
    ) -> Result<String, IngestError> {
        self.open_with(owner, role, id, |url| Ok(url.to_string()))
            .await
    }
    #[cfg(test)]
    async fn epg(&self, owner: &str, id: &str) -> Result<Vec<StalkerEpgProgramme>, IngestError> {
        let (publication, engine, _) = self.current(owner)?;
        let output = engine.epg_admitted(id).await?;
        self.check_current(owner, publication, &engine)?;
        Ok(output)
    }
    #[cfg(test)]
    async fn catchup_with<T>(
        &self,
        owner: &str,
        id: &str,
        start: u64,
        duration: u32,
        admit: impl FnOnce(&str) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let (publication, engine, _) = self.current(owner)?;
        let output = engine.catchup_admitted(id, start, duration).await?;
        self.admit_current(owner, publication, &engine, || admit(&output))
    }
    #[cfg(test)]
    async fn catchup(
        &self,
        owner: &str,
        id: &str,
        start: u64,
        duration: u32,
    ) -> Result<String, IngestError> {
        self.catchup_with(owner, id, start, duration, |url| Ok(url.to_string()))
            .await
    }
    fn current_persisted(
        &self,
        store: &Store,
        owner: &str,
    ) -> Result<(u64, Arc<StalkerEngine>, StalkerBinding), IngestError> {
        let (publication, engine, binding) = self.current(owner)?;
        let binding = binding.ok_or_else(StalkerEngine::retired)?;
        if store.stalker_owner(owner)?.as_ref() != Some(&binding) {
            return Err(StalkerEngine::retired());
        }
        Ok((publication, engine, binding))
    }
    /// The renderer can only ask for an exact current catalogue item and
    /// declared image role. No address, token, cookie or generic cache alias
    /// is accepted or returned. Re-admit after the queue and after download.
    pub async fn artwork_saved(
        &self,
        store: &Store,
        owner: &str,
        expected: u64,
        role: StalkerArtworkRole,
        id: &str,
    ) -> Result<Option<OwnedStalkerArtwork>, IngestError> {
        let (publication, engine, binding) = self.current_persisted(store, owner)?;
        if publication != expected {
            return Err(StalkerEngine::retired());
        }
        let item_role = match role {
            StalkerArtworkRole::Logo => StalkerItemRole::Live,
            StalkerArtworkRole::Poster => StalkerItemRole::Vod,
        };
        let (generation, address) = engine.admitted_artwork(item_role, id)?;
        let Some(address) = address else {
            return Ok(None);
        };
        let admit = || {
            self.admit_current(owner, publication, &engine, || {
                store.with_stalker_owner(owner, &binding, || {
                    let (current_generation, current_address) =
                        engine.admitted_artwork(item_role, id)?;
                    if current_generation != generation
                        || current_address.as_deref() != Some(address.as_str())
                    {
                        return Err(StalkerEngine::retired());
                    }
                    Ok(())
                })
            })
        };
        let _permit = STALKER_ARTWORK_REQUESTS
            .acquire()
            .await
            .map_err(|_| StalkerEngine::retired())?;
        admit()?;
        let session = engine.session_snapshot()?;
        // The catalogue may declare a relative provider address. Resolve it
        // against the authenticated portal, not against renderer input.
        let url = Url::parse(&session.portal_url)
            .ok()
            .and_then(|base| base.join(&address).ok())
            .ok_or_else(StalkerEngine::retired)?;
        let mut policy = match role {
            StalkerArtworkRole::Logo => Policy::logo(),
            StalkerArtworkRole::Poster => Policy::artwork(),
        };
        policy.max_bytes = policy.max_bytes.min(4 * 1024 * 1024);
        #[cfg(test)]
        {
            policy.allow_loopback = engine.policy.allow_loopback;
            policy.fake_dns = engine.policy.fake_dns.clone();
        }
        // Do not forward the portal MAC or bearer token to artwork CDNs.
        let fetched = fetch::download_bytes(
            url.as_str(),
            &policy,
            "image/png,image/jpeg,image/gif,image/webp",
        )
        .await;
        admit()?;
        let Ok((bytes, _)) = fetched else {
            return Ok(None);
        };
        let Some(mime_type) = crate::artwork::detect_raster_mime(&bytes) else {
            return Ok(None);
        };
        if !matches!(
            mime_type,
            "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        ) {
            return Ok(None);
        }
        self.admit_current(owner, publication, &engine, || {
            store.with_stalker_owner(owner, &binding, || {
                engine.require_generation(generation)?;
                Ok(Some(OwnedStalkerArtwork {
                    owner_id: owner.to_owned(),
                    publication,
                    item_id: id.to_owned(),
                    role,
                    artwork: crate::artwork::Artwork { mime_type, bytes },
                }))
            })
        })
    }
    pub async fn open_saved_with<T>(
        &self,
        store: &Store,
        owner: &str,
        role: StalkerItemRole,
        id: &str,
        expected_publication: u64,
        admit: impl FnOnce(&str) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let (publication, engine, binding) = self.current_persisted(store, owner)?;
        if publication != expected_publication {
            return Err(StalkerEngine::retired());
        }
        let url = engine.open_admitted(role, id).await?;
        self.admit_current(owner, publication, &engine, || {
            store.with_stalker_owner(owner, &binding, || admit(&url))
        })
    }
    pub async fn epg_saved(
        &self,
        store: &Store,
        owner: &str,
        id: &str,
    ) -> Result<OwnedStalkerEpgReceipt, IngestError> {
        let (publication, engine, binding) = self.current_persisted(store, owner)?;
        let entries = engine.epg_admitted(id).await?;
        self.admit_current(owner, publication, &engine, || {
            store.with_stalker_owner(owner, &binding, || {
                Ok(OwnedStalkerEpgReceipt {
                    owner_id: owner.to_string(),
                    publication,
                    entries,
                })
            })
        })
    }
    pub(crate) async fn catchup_saved_with<T>(
        &self,
        store: &Store,
        request: StalkerCatchupRequest<'_>,
        admit: impl FnOnce(&str) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let StalkerCatchupRequest {
            owner,
            item_id: id,
            start,
            duration,
            publication: expected_publication,
        } = request;
        let (publication, engine, binding) = self.current_persisted(store, owner)?;
        if publication != expected_publication {
            return Err(StalkerEngine::retired());
        }
        let url = engine.catchup_admitted(id, start, duration).await?;
        self.admit_current(owner, publication, &engine, || {
            store.with_stalker_owner(owner, &binding, || admit(&url))
        })
    }
    /// A generic source save has already committed when called. Reconcile
    /// native memory against the exact current durable map, not caller IDs.
    pub fn retire_after_source_save(&self, store: &Store) {
        let mut slots = self.slots.lock().unwrap();
        let prune = store.with_stalker_bindings(|bindings| {
            slots.retain(|owner, slot| {
                let current = bindings.get(owner);
                let keep = match &slot.ready {
                    Some((_, _, Some(ready))) => current == Some(ready),
                    Some((_, _, None)) => false,
                    None => current.is_some(),
                };
                if !keep {
                    if let Some(pending) = slot.pending_engine.take() {
                        pending.retire_owner();
                    }
                    if let Some((_, engine, _)) = slot.ready.take() {
                        engine.retire_owner();
                    }
                }
                keep
            });
        });
        if prune.is_err() {
            // The source save receipt still belongs to the already committed
            // write. Fence uncertain live sessions, not a false save failure.
            for (_, mut slot) in slots.drain() {
                if let Some(pending) = slot.pending_engine.take() {
                    pending.retire_owner();
                }
                if let Some((_, engine, _)) = slot.ready.take() {
                    engine.retire_owner();
                }
            }
        }
    }
    pub fn remove(&self, owner: &str) {
        if let Some(slot) = self.slots.lock().unwrap().remove(owner) {
            if let Some(pending) = slot.pending_engine {
                pending.retire_owner();
            }
            if let Some((_, active, _)) = slot.ready {
                active.retire_owner();
            }
        }
    }
}

fn rows_error() -> IngestError {
    IngestError::new(ErrorCode::HttpStatus, "Stalker catalogue returned malformed, duplicate or incomplete rows; previous rows retained.")
}

fn rows_value(raw: &str) -> Result<Value, IngestError> {
    serde_json::from_str(raw).map_err(|_| rows_error())
}

fn row_count(value: &Value) -> Result<usize, IngestError> {
    value
        .pointer("/js/data")
        .or_else(|| value.get("js"))
        .or_else(|| value.get("data"))
        .and_then(Value::as_array)
        .map(Vec::len)
        .ok_or_else(rows_error)
}

fn validate_rows<'a>(
    raw: &str,
    count: usize,
    ids: impl Iterator<Item = &'a str>,
) -> Result<(), IngestError> {
    if row_count(&rows_value(raw)?)? != count {
        return Err(rows_error());
    }
    let mut seen = HashSet::new();
    if ids
        .into_iter()
        .any(|id| id.trim().is_empty() || !seen.insert(id))
    {
        return Err(rows_error());
    }
    Ok(())
}

#[derive(Default)]
struct VodPaging {
    total: Option<usize>,
    page_size: Option<usize>,
    ids: HashSet<String>,
    complete: bool,
}

impl VodPaging {
    fn accept(&mut self, raw: &str, items: &[StalkerVodItem]) -> Result<bool, IngestError> {
        validate_rows(raw, items.len(), items.iter().map(|item| item.id.as_str()))?;
        let value = rows_value(raw)?;
        let read_num = |name: &str| -> Result<Option<usize>, IngestError> {
            let Some(v) = value.get("js").and_then(|js| js.get(name)) else {
                return Ok(None);
            };
            v.as_u64()
                .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
                .and_then(|n| usize::try_from(n).ok())
                .map(Some)
                .ok_or_else(rows_error)
        };
        let total = read_num("total_items")?;
        let page_size = read_num("max_page_items")?;
        if self.ids.is_empty() {
            self.total = total;
            self.page_size = page_size;
        } else if total != self.total || page_size != self.page_size {
            return Err(rows_error());
        }
        if page_size == Some(0) || page_size.is_some_and(|n| items.len() > n) {
            return Err(rows_error());
        }
        for item in items {
            if item.name.trim().is_empty()
                || item.cmd.trim().is_empty()
                || !self.ids.insert(item.id.clone())
            {
                return Err(rows_error());
            }
        }
        let count = self.ids.len();
        if count > MAX_VOD_ITEMS || total.is_some_and(|n| n > MAX_VOD_ITEMS) {
            return Err(IngestError::new(
                ErrorCode::TooLarge,
                "Stalker catalogue exceeds the complete-item limit; previous rows retained.",
            ));
        }
        if let Some(expected) = total {
            if count > expected
                || (count < expected
                    && (items.is_empty() || page_size.is_some_and(|n| items.len() < n)))
            {
                return Err(rows_error());
            }
            self.complete = count == expected;
        } else {
            // Do not assume a hard-coded page length proves completion.
            self.complete = items.is_empty() || page_size.is_some_and(|n| items.len() < n);
        }
        Ok(self.complete)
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
    fn rejects_partial_duplicate_malformed_and_capped_pages() {
        let page = |total: usize, id: &str| {
            format!(
                r#"{{"js":{{"total_items":{total},"max_page_items":1,"data":[{{"id":"{id}","name":"Owned","cmd":"local-test"}}]}}}}"#
            )
        };
        let mut p = VodPaging::default();
        let a = page(2, "1");
        assert!(!p.accept(&a, &StalkerEngine::parse_vod(&a)).unwrap());
        assert!(p.accept(&a, &StalkerEngine::parse_vod(&a)).is_err());
        let mut p = VodPaging::default();
        assert!(!p.accept(&a, &StalkerEngine::parse_vod(&a)).unwrap());
        let empty = r#"{"js":{"total_items":2,"max_page_items":1,"data":[]}}"#;
        assert!(p.accept(empty, &[]).is_err());
        let malformed = r#"{"js":{"data":[{"id":"1"}]}}"#;
        assert!(VodPaging::default().accept(malformed, &[]).is_err());
        let capped = page(501, "1");
        assert!(VodPaging::default()
            .accept(&capped, &StalkerEngine::parse_vod(&capped))
            .is_err());
        let mut p = VodPaging::default();
        let b = page(2, "2");
        assert!(!p.accept(&a, &StalkerEngine::parse_vod(&a)).unwrap());
        assert!(p.accept(&b, &StalkerEngine::parse_vod(&b)).unwrap());
        assert!(p.complete);
    }

    #[test]
    fn owned_actual_loopback_catalogue_dispatch_and_partial_refusal() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let base = format!("http://{address}");
        let partial = Arc::new(AtomicBool::new(false));
        let stop = Arc::new(AtomicBool::new(false));
        let server = {
            let (partial, stop, base) = (partial.clone(), stop.clone(), base.clone());
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let Ok(mut stream) = stream else { break };
                    if stop.load(AtomicOrdering::SeqCst) {
                        break;
                    }
                    stream
                        .set_read_timeout(Some(std::time::Duration::from_secs(2)))
                        .unwrap();
                    let mut request = Vec::new();
                    let mut chunk = [0; 1024];
                    while !request.ends_with(b"\r\n\r\n") && request.len() < 16_384 {
                        match stream.read(&mut chunk) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => request.extend_from_slice(&chunk[..n]),
                        }
                    }
                    let request = String::from_utf8_lossy(&request);
                    let target = request
                        .lines()
                        .next()
                        .unwrap()
                        .split_whitespace()
                        .nth(1)
                        .unwrap();
                    let parsed = Url::parse(&format!("{base}{target}")).unwrap();
                    let params: HashMap<_, _> = parsed.query_pairs().into_owned().collect();
                    let lower = request.to_ascii_lowercase();
                    let owner = if lower.contains("mac=00:00:00:00:00:01") {
                        "A"
                    } else if lower.contains("mac=00:00:00:00:00:02") {
                        "B"
                    } else {
                        "bad"
                    };
                    let action = params.get("action").map(String::as_str).unwrap_or("");
                    if matches!(
                        parsed.path(),
                        "/secret-token-A.png"
                            | "/secret-token-B.png"
                            | "/logo-A.png"
                            | "/logo-B.png"
                    ) {
                        let bytes: &[u8] = match parsed.path() {
                            "/secret-token-A.png" => &[
                                137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0,
                                0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12,
                                73, 68, 65, 84, 120, 156, 99, 184, 196, 192, 0, 0, 2, 122, 0, 211,
                                172, 223, 223, 69, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
                            ],
                            "/secret-token-B.png" => &[
                                137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0,
                                0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12,
                                73, 68, 65, 84, 120, 156, 99, 96, 184, 195, 0, 0, 1, 188, 0, 221,
                                169, 56, 202, 61, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
                            ],
                            "/logo-A.png" => &[
                                137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0,
                                0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12,
                                73, 68, 65, 84, 120, 156, 99, 96, 96, 248, 0, 0, 0, 244, 0, 241,
                                34, 73, 129, 194, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
                            ],
                            _ => &[
                                137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0,
                                0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12,
                                73, 68, 65, 84, 120, 156, 99, 248, 117, 135, 1, 0, 4, 170, 1, 215,
                                148, 117, 13, 157, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
                            ],
                        };
                        let _=write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",bytes.len());
                        let _ = stream.write_all(bytes);
                        continue;
                    }
                    let mut status = "200 OK";
                    let response = match action {
                        _ if action != "handshake"
                            && !lower
                                .contains(&format!("bearer token-{}", owner.to_lowercase())) =>
                        {
                            status = "401 Unauthorized";
                            serde_json::json!({"error":"fixture auth refusal"})
                        }
                        "handshake" => serde_json::json!({"js":{"token":format!("token-{owner}")}}),
                        "get_profile"
                            if lower
                                .contains(&format!("bearer token-{}", owner.to_lowercase())) =>
                        {
                            serde_json::json!({"js":{"name":owner,"disable_vclub":0}})
                        }
                        "get_genres" => {
                            serde_json::json!({"js":[{"id":"1","title":"Fixture genre"}]})
                        }
                        "get_all_channels" => {
                            serde_json::json!({"js":[{"id":"same","name":format!("Live {owner}"),"cmd":format!("cmd-live-{owner}"),"tv_genre_id":"1","logo":format!("{base}/logo-{owner}.png")}]})
                        }
                        "get_ordered_list" if params.get("p").map(String::as_str) == Some("1") => {
                            serde_json::json!({"js":{"total_items":2,"max_page_items":1,"data":[{"id":"same","name":format!("VOD {owner}"),"cmd":format!("cmd-vod-{owner}"),"poster":format!("{base}/secret-token-{owner}.png")}]}})
                        }
                        "get_ordered_list"
                            if !partial.load(AtomicOrdering::SeqCst) || owner != "A" =>
                        {
                            serde_json::json!({"js":{"total_items":2,"max_page_items":1,"data":[{"id":"tail","name":format!("Tail {owner}"),"cmd":format!("cmd-tail-{owner}")}]}})
                        }
                        "get_short_epg"
                            if params.get("ch_id").map(String::as_str) == Some("same") =>
                        {
                            serde_json::json!({"js":[{"id":"air","name":format!("Air {owner}"),"time":"2026-01-01 00:00:00","time_to":"2026-01-01 01:00:00"}]})
                        }
                        "create_link"
                            if params
                                .get("cmd")
                                .map(|v| v.ends_with(owner))
                                .unwrap_or(false) =>
                        {
                            serde_json::json!({"js":{"cmd":format!("{base}/media/{}-{}-{}", owner, params.get("type").unwrap(), params.contains_key("archive"))}})
                        }
                        _ => {
                            status = "503 Unavailable";
                            serde_json::json!({"error":"fixture refusal"})
                        }
                    };
                    let response = response.to_string();
                    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", response.len(), response);
                }
            })
        };
        let mut owners = StalkerOwners::new();
        owners.policy.allow_loopback = true;
        owners.policy.fake_dns = Some(vec!["127.0.0.1".parse().unwrap()]);
        let mut temp_id = [0u8; 16];
        openssl::rand::rand_bytes(&mut temp_id).unwrap();
        let temp_id: String = temp_id.iter().map(|b| format!("{b:02x}")).collect();
        let store_dir = std::env::temp_dir().join(format!("kinora-stalker-owner-{temp_id}"));
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            rt.block_on(async {
            let (a, b) = tokio::join!(
                owners.connect_and_load("source-A", &base, "00:00:00:00:00:01"),
                owners.connect_and_load("source-B", &base, "00:00:00:00:00:02")
            );
            let (a,b) = (a.unwrap(), b.unwrap());
            assert_eq!(a.vod.len(), 2);
            assert_eq!(b.vod.len(), 2);
            assert_eq!(a.vod[0].id, b.vod[0].id);
            assert_ne!(a.vod[0].name, b.vod[0].name);
            let serial = serde_json::to_string(&a).unwrap();
            assert!(!serial.contains("token-") && !serial.contains("cmd-vod") && !serial.contains("00:00:00"));
            assert!(a.vod[0].has_poster);
            assert!(owners.current("source-A").unwrap().1.admitted_artwork(StalkerItemRole::Vod,"same").unwrap().1.unwrap().contains("secret-token-A"));
            assert!(owners.current("source-A").unwrap().1.admitted_artwork(StalkerItemRole::Live,"tail").is_err());
            assert!(owners.open("source-A",StalkerItemRole::Vod,"same").await.unwrap().ends_with("/A-vod-false"));
            assert!(owners.open("source-B",StalkerItemRole::Live,"same").await.unwrap().ends_with("/B-itv-false"));
            assert!(owners.catchup("source-B","same",100,60).await.unwrap().ends_with("/B-itv-true"));
            assert_eq!(owners.epg("source-A","same").await.unwrap()[0].name, "Air A");
            assert!(owners.open("source-B",StalkerItemRole::Live,"tail").await.is_err());
            partial.store(true, AtomicOrdering::SeqCst);
            assert!(owners.connect_and_load("source-A",&base,"00:00:00:00:00:01").await.is_err());
            assert_eq!(owners.current("source-A").unwrap().0,a.publication);
            assert!(owners.open("source-A",StalkerItemRole::Vod,"tail").await.unwrap().ends_with("/A-vod-false"));
            assert!(owners.connect_and_load("source-A",&base,"00:00:00:00:00:02").await.is_err());
            let prior = owners.current("source-B").unwrap().1;
            let next = owners.connect_and_load("source-B",&base,"00:00:00:00:00:02").await.unwrap();
            assert_ne!(next.publication,b.publication);
            assert!(owners.admit_current("source-B",b.publication,&prior,|| Ok(())).is_err());
            let (seq_a,_,_,pending) = owners.begin("source-A",&base,"00:00:00:00:00:01").unwrap();
            let old = owners.current("source-A").unwrap().1;
            owners.remove("source-A");
            assert!(owners.publish("source-A",seq_a,pending.clone()).is_err());
            assert!(pending.connect(&base,"00:00:00:00:00:01").await.is_err());
            assert!(owners.check_current("source-A",a.publication,&old).is_err());
            assert!(owners.open("source-A",StalkerItemRole::Vod,"same").await.is_err());
            assert!(owners.open("source-B",StalkerItemRole::Vod,"same").await.unwrap().ends_with("/B-vod-false"));

            // Persisted native owner path uses a guarded test-only DNS answer,
            // not a production loopback exemption or a renderer-supplied MAC
            // during cold restore. Same source URL, distinct exact MAC owners.
            partial.store(false, AtomicOrdering::SeqCst);
            let store=Store::new(Some(store_dir.clone()));
            let portal=format!("http://stalker-owner-fixture.example:{}",address.port());
            let cancelled=owners.add_saved_admitted(&store,"pl-cancelled",&portal,"00:00:00:00:00:01","Cancelled",||false).await;
            assert_eq!(cancelled.err().unwrap().code,ErrorCode::Cancelled);
            assert!(store.stalker_owner("pl-cancelled").unwrap().is_none());
            assert!(owners.current("pl-cancelled").is_err());
            let a=owners.add_saved(&store,"pl-owner-a",&portal,"00:00:00:00:00:01","Fixture A").await.unwrap();
            let b=owners.add_saved(&store,"pl-owner-b",&portal,"00:00:00:00:00:02","Fixture B").await.unwrap();
            assert_ne!(a.source.channels[0].tvg_id,b.source.channels[0].tvg_id);
            assert_eq!(a.source.channels[0].broadcast_role,Some(crate::m3u::BroadcastRole::Channel));
            assert_eq!(a.catalogue.vod[0].id,b.catalogue.vod[0].id);
            let aa=owners.artwork_saved(&store,"pl-owner-a",a.catalogue.publication,StalkerArtworkRole::Poster,"same").await.unwrap().unwrap();
            let bb=owners.artwork_saved(&store,"pl-owner-b",b.catalogue.publication,StalkerArtworkRole::Poster,"same").await.unwrap().unwrap();
            let al=owners.artwork_saved(&store,"pl-owner-a",a.catalogue.publication,StalkerArtworkRole::Logo,"same").await.unwrap().unwrap();
            assert_eq!(aa.artwork.mime_type,"image/png");
            assert_eq!(aa.artwork.bytes.as_slice(),&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,120,156,99,184,196,192,0,0,2,122,0,211,172,223,223,69,0,0,0,0,73,69,78,68,174,66,96,130]);
            assert_eq!(bb.artwork.bytes.as_slice(),&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,120,156,99,96,184,195,0,0,1,188,0,221,169,56,202,61,0,0,0,0,73,69,78,68,174,66,96,130]);
            assert_eq!(al.artwork.bytes.as_slice(),&[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,120,156,99,96,96,248,0,0,0,244,0,241,34,73,129,194,0,0,0,0,73,69,78,68,174,66,96,130]);
            assert!(!serde_json::to_string(&aa).unwrap().contains("secret-token"));
            assert!(owners.artwork_saved(&store,"pl-owner-a",b.catalogue.publication,StalkerArtworkRole::Poster,"same").await.is_err());
            assert!(owners.artwork_saved(&store,"pl-owner-a",a.catalogue.publication,StalkerArtworkRole::Logo,"tail").await.is_err());
            assert!(owners.artwork_saved(&store,"pl-owner-a",a.catalogue.publication,StalkerArtworkRole::Poster,"tail").await.unwrap().is_none());
            assert!(owners.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",a.catalogue.publication,|url|Ok(url.to_string())).await.unwrap().ends_with("/A-vod-false"));
            assert_eq!(owners.epg_saved(&store,"pl-owner-b","same").await.unwrap().entries[0].name,"Air B");
            assert!(owners.catchup_saved_with(&store,StalkerCatchupRequest{owner:"pl-owner-b",item_id:"same",start:100,duration:60,publication:b.catalogue.publication},|url|Ok(url.to_owned())).await.unwrap().ends_with("/B-itv-true"));
            let before=fs::read(store_dir.join("sources.json")).unwrap();
            partial.store(true,AtomicOrdering::SeqCst);
            assert!(owners.refresh_saved(&store,"pl-owner-a").await.is_err());
            assert_eq!(fs::read(store_dir.join("sources.json")).unwrap(),before);
            partial.store(false,AtomicOrdering::SeqCst);
            let mut cold=StalkerOwners::new(); cold.policy=owners.policy.clone();
            assert!(cold.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",a.catalogue.publication,|_|Ok(())).await.is_err());
            assert!(matches!(cold.owner_status(&store,"pl-owner-a").unwrap(),StalkerOwnerStatus::Saved{..}));
            let receipt=cold.refresh_saved(&store,"pl-owner-a").await.unwrap();
            assert_eq!(receipt.source.name,"Fixture A");
            assert!(matches!(cold.owner_status(&store,"pl-owner-a").unwrap(),StalkerOwnerStatus::Ready{publication,..} if publication==receipt.catalogue.publication));
            assert!(cold.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",receipt.catalogue.publication,|url|Ok(url.to_string())).await.unwrap().ends_with("/A-vod-false"));
            let held=owners.current("pl-owner-a").unwrap().2.unwrap();
            let mut saved=store.load().saved; saved.sources.retain(|s|s.id!="pl-owner-a"); store.save(&saved).unwrap();
            assert!(owners.artwork_saved(&store,"pl-owner-a",a.catalogue.publication,StalkerArtworkRole::Poster,"same").await.is_err());
            assert!(owners.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",a.catalogue.publication,|_|Ok(())).await.is_err());
            assert!(cold.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",receipt.catalogue.publication,|_|Ok(())).await.is_err());
            owners.retire_after_source_save(&store);
            assert!(owners.current("pl-owner-a").is_err());
            assert!(owners.current("pl-owner-b").is_ok());
            let readded=cold.add_saved(&store,"pl-owner-a",&portal,"00:00:00:00:00:01","Fixture A again").await.unwrap();
            assert!(store.with_stalker_owner("pl-owner-a",&held,||Ok(())).is_err());
            assert!(owners.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",a.catalogue.publication,|_|Ok(())).await.is_err());
            assert!(cold.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",receipt.catalogue.publication,|_|->Result<(),IngestError>{panic!("stale publication admitted")}).await.is_err());
            assert!(cold.catchup_saved_with(&store,StalkerCatchupRequest{owner:"pl-owner-a",item_id:"same",start:100,duration:60,publication:receipt.catalogue.publication},|_|->Result<(),IngestError>{panic!("stale catchup admitted")}).await.is_err());
            assert!(cold.open_saved_with(&store,"pl-owner-a",StalkerItemRole::Vod,"same",readded.catalogue.publication,|_|Ok(())).await.is_ok());
        })
        }));
        stop.store(true, AtomicOrdering::SeqCst);
        let _ = std::net::TcpStream::connect(address);
        server.join().unwrap();
        let _ = fs::remove_dir_all(store_dir);
        result.unwrap();
    }

    #[test]
    fn dropped_pending_owner_guard_retires_candidate_without_touching_siblings() {
        let owners = StalkerOwners::new();
        let (sequence, _, _, candidate) = owners
            .begin("pending", "https://portal.example/c", "00:00:00:00:00:01")
            .unwrap();
        let (_, _, _, sibling) = owners
            .begin("sibling", "https://portal.example/c", "00:00:00:00:00:02")
            .unwrap();
        drop(PendingOwnerGuard {
            owners: &owners,
            owner: "pending".into(),
            sequence,
            candidate: candidate.clone(),
            completed: false,
        });
        assert!(candidate.retired.load(Ordering::SeqCst));
        assert!(!owners.slots.lock().unwrap().contains_key("pending"));
        assert!(owners.slots.lock().unwrap().contains_key("sibling"));
        assert!(!sibling.retired.load(Ordering::SeqCst));
    }

    #[test]
    fn older_generation_cannot_admit_catalogue_or_credentials() {
        let engine = StalkerEngine::new(None);
        *engine.session.lock().unwrap() = Some(StalkerSession {
            generation: 0,
            portal_url: "https://example.com/portal.php".into(),
            mac: "00:00:00:00:00:01".into(),
            token: Some("fixture".into()),
            profile: None,
            catalogue: None,
            vod_enabled: true,
        });
        assert!(engine
            .require_owner("https://example.com/portal.php", "00:00:00:00:00:01")
            .is_ok());
        assert!(engine
            .require_owner("https://example.com/portal.php", "00:00:00:00:00:02")
            .is_err());
        engine.disconnect();
        assert!(engine.require_generation(0).is_err());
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
