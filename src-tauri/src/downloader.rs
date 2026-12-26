// downloader.rs - Background VOD and episode download manager for Kinora.
// Supports chunked HTTP downloads, pause, resume, progress monitoring, and offline playback serving.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, watch, Mutex as AsyncMutex, Semaphore};

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};

const DOWNLOADS_FILE: &str = "downloads.json";
const MAX_DOWNLOAD_SIZE_BYTES: u64 = 50 * 1024 * 1024 * 1024; // 50 GB

const RESUME_VALIDATOR_FILE: &str = ".resume-etag";
const MAX_VALIDATOR_BYTES: u64 = 1_024;
const MAX_OFFLINE_RANGE_BYTES: u64 = 8 * 1024 * 1024;

const DOWNLOAD_HEADER_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_BODY_IDLE_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_DOWNLOAD_DURATION: Duration = Duration::from_secs(24 * 60 * 60);

fn media_download_policy() -> Policy {
    Policy {
        // The client total timeout covers the entire response, not just request startup.
        // Large healthy transfers must not inherit the playlist's 30-second limit.
        total_timeout: MAX_DOWNLOAD_DURATION,
        read_timeout: Some(DOWNLOAD_BODY_IDLE_TIMEOUT),
        noun: "media download",
        ..Policy::default()
    }
}

fn strong_etag(value: &str) -> Option<&str> {
    let quoted = value.strip_prefix('"')?.strip_suffix('"')?;
    (value.len() as u64 <= MAX_VALIDATOR_BYTES
        && quoted
            .bytes()
            .all(|byte| byte == 0x21 || (0x23..=0x7e).contains(&byte)))
    .then_some(value)
}

fn read_resume_validator(path: &Path) -> Option<String> {
    let mut value = String::new();
    fs::File::open(path)
        .ok()?
        .take(MAX_VALIDATOR_BYTES + 1)
        .read_to_string(&mut value)
        .ok()?;
    (value.len() as u64 <= MAX_VALIDATOR_BYTES && strong_etag(&value).is_some()).then_some(value)
}

fn response_etag(response: &reqwest::Response) -> Option<&str> {
    let mut values = response.headers().get_all(reqwest::header::ETAG).iter();
    let tag = values.next()?.to_str().ok().and_then(strong_etag)?;
    values.next().is_none().then_some(tag)
}

fn remove_if_present(path: &Path) -> std::io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn validate_content_range(
    value: &str,
    expected_start: u64,
    content_length: Option<u64>,
) -> Option<u64> {
    let value = value.strip_prefix("bytes ")?;
    let (range, total) = value.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let start = start.parse::<u64>().ok()?;
    let end = end.parse::<u64>().ok()?;
    let total = total.parse::<u64>().ok()?;
    let length = end.checked_sub(start)?.checked_add(1)?;
    (start == expected_start && end < total && content_length.is_none_or(|len| len == length))
        .then_some(total)
}

fn download_storage_error(error: &std::io::Error) -> &'static str {
    use std::io::ErrorKind;
    match error.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => {
            "Download storage is full. Free some space, then retry."
        }
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => {
            "Kinora cannot write to the download folder. Check its permissions, then retry."
        }
        _ => "Kinora could not write the download. Check available storage, then retry.",
    }
}

fn offline_byte_range(value: &str, file_len: u64) -> Option<(u64, u64)> {
    let last = file_len.checked_sub(1)?;
    let (start, end) = value.trim().strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?.min(MAX_OFFLINE_RANGE_BYTES);
        return (suffix > 0).then_some((file_len.saturating_sub(suffix), last));
    }

    let start = start.parse::<u64>().ok()?;
    let requested_end = if end.is_empty() {
        last
    } else {
        end.parse::<u64>().ok()?
    };
    let end = requested_end
        .min(last)
        .min(start.saturating_add(MAX_OFFLINE_RANGE_BYTES - 1));
    (start <= end).then_some((start, end))
}

fn checked_download_progress(current: u64, chunk: u64, total: u64) -> Option<u64> {
    current
        .checked_add(chunk)
        .filter(|next| *next <= MAX_DOWNLOAD_SIZE_BYTES && (total == 0 || *next <= total))
}

const MAX_DOWNLOAD_EXTENSION_LEN: usize = 16;

fn valid_download_id(value: &str) -> bool {
    value.strip_prefix("dl-").is_some_and(|id| {
        id.len() == 12
            && id
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn valid_download_extension(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_DOWNLOAD_EXTENSION_LEN
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn download_state_error(message: &'static str) -> IngestError {
    IngestError::new(ErrorCode::Storage, message)
}

fn unsafe_download_path() -> IngestError {
    download_state_error(
        "Saved download path is not an owned download. No file was accessed or removed.",
    )
}

fn download_directory_entry(path: &Path) -> Result<(), IngestError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err(unsafe_download_path()),
    }
}

fn download_file_entry(path: &Path, cleanup: bool) -> Result<(), IngestError> {
    match fs::symlink_metadata(path) {
        Ok(meta)
            if !meta.file_type().is_symlink() && (meta.is_file() || cleanup && meta.is_dir()) =>
        {
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err(unsafe_download_path()),
    }
}

const GENERIC_DOWNLOAD_ADDRESS_ERROR: &str = "Credential-bearing or unrecognized private download addresses are not supported by this download queue. Use an authorized public-shaped direct file.";
const LEGACY_DOWNLOAD_URL_REMOVED: &str = "This saved download address was not suitable for generic storage. Existing files are retained; re-downloading requires a supported secure source.";

fn decode_download_segment(raw: &str) -> Option<String> {
    fn nibble(b: u8) -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            b'A'..=b'F' => Some(b - b'A' + 10),
            _ => None,
        }
    }
    let mut decoded = Vec::with_capacity(raw.len());
    let mut bytes = raw.bytes();
    while let Some(b) = bytes.next() {
        if b == b'%' {
            decoded.push((nibble(bytes.next()?)? << 4) | nibble(bytes.next()?)?);
        } else {
            decoded.push(b);
        }
    }
    String::from_utf8(decoded).ok()
}

// This is deliberately a conservative, syntactic admission for a generic
// plaintext-address queue, not proof of public access, licence or absence of
// an arbitrary secret disguised as a short ordinary path. Provider-specific
// authenticated/signed transfers require a separate secure route.
fn generic_download_address_allowed(value: &str) -> bool {
    if value.is_empty()
        || value.len() > 2048
        || value.trim() != value
        || value.chars().any(|ch| matches!(ch, '\\' | '#' | '@'))
    {
        return false;
    }
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    if value.chars().any(char::is_control) || url.as_str() != value {
        return false;
    }
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let Some(raw_segments) = url.path_segments() else {
        return false;
    };
    let mut segments = Vec::new();
    for raw in raw_segments.filter(|raw| !raw.is_empty()) {
        let Some(decoded) = decode_download_segment(raw) else {
            return false;
        };
        if decoded.len() > 128
            || decoded == "."
            || decoded == ".."
            || !decoded
                .chars()
                .all(|ch| ch.is_alphanumeric() || matches!(ch, '.' | '_' | '-' | '~' | '+' | ' '))
        {
            return false;
        }
        let lower = decoded.to_ascii_lowercase();
        const SENSITIVE: &[&str] = &[
            "token",
            "auth",
            "password",
            "pass",
            "secret",
            "session",
            "signature",
            "signed",
            "key",
            "api_key",
            "apikey",
            "access_token",
            "refresh_token",
            "jwt",
            "ticket",
            "bearer",
            "credential",
            "authorization",
            "username",
            "user",
            "login",
            "oauth",
            "x-amz",
            "x-goog",
        ];
        if SENSITIVE.iter().any(|word| {
            lower == *word
                || lower.strip_prefix(*word).is_some_and(|rest| {
                    rest.as_bytes()
                        .first()
                        .is_some_and(|byte| matches!(*byte, b'-' | b'_' | b'.'))
                })
        }) {
            return false;
        }
        let base = lower
            .rsplit_once('.')
            .map_or(lower.as_str(), |(base, _)| base);
        if [lower.as_str(), base].iter().any(|part| {
            part.len() >= 32
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        }) {
            return false;
        }
        segments.push(lower);
    }
    if segments.is_empty() || segments.len() > 16 {
        return false;
    }
    // Common credential-in-path provider shape: /movie/user/password/id.mp4.
    if segments.iter().enumerate().any(|(index, segment)| {
        matches!(
            segment.as_str(),
            "live" | "movie" | "series" | "timeshift" | "vod"
        ) && segments.len().saturating_sub(index + 1) >= 3
    }) {
        return false;
    }
    let mut query_keys = HashSet::new();
    for (key, content) in url.query_pairs() {
        let key = key.to_ascii_lowercase();
        if !matches!(key.as_str(), "id" | "hint")
            || !query_keys.insert(key)
            || content.is_empty()
            || content.len() >= 32
            || !content
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        {
            return false;
        }
    }
    true
}

const HISTORICAL_DOWNLOAD_ERROR: &str =
    "Previous download error details were hidden. Check the source or retry if supported.";
const DOWNLOAD_CLIENT_ERROR: &str =
    "Could not initialize the download client. Check the connection and retry.";
const DOWNLOAD_NETWORK_ERROR: &str =
    "Network request failed: check the connection or source and retry.";
const DOWNLOAD_STREAM_ERROR: &str =
    "Stream read error: the download was interrupted. Check the connection and retry.";
const DOWNLOAD_HTTP_ERROR: &str =
    "HTTP server did not send a usable download. Check the source and retry.";
const DOWNLOAD_CANCEL_CLEANUP_PENDING: &str =
    "Cancellation cleanup is pending. Saved progress may remain; retry cleanup.";
const DOWNLOAD_DELETE_CLEANUP_PENDING: &str =
    "Download removal is pending. Saved data may remain; retry Delete.";
const DOWNLOAD_SPACE_INSUFFICIENT: &str =
    "Not enough confirmed free space for this download. Free some space, then retry.";
const DOWNLOAD_CANCELLED_RESUME: &str =
    "This download was cancelled. Finish cleanup or add a new download instead.";

fn safe_download_error(message: &str) -> &str {
    match message {
        GENERIC_DOWNLOAD_ADDRESS_ERROR | LEGACY_DOWNLOAD_URL_REMOVED | HISTORICAL_DOWNLOAD_ERROR
        | DOWNLOAD_CLIENT_ERROR | DOWNLOAD_NETWORK_ERROR | DOWNLOAD_STREAM_ERROR | DOWNLOAD_HTTP_ERROR
        | DOWNLOAD_MANIFEST_ERROR | DOWNLOAD_WEB_PAGE_ERROR | DOWNLOAD_LICENSE_ERROR
        | DOWNLOAD_CANCEL_CLEANUP_PENDING | DOWNLOAD_DELETE_CLEANUP_PENDING | DOWNLOAD_SPACE_INSUFFICIENT
        | "Saved download identifier is ambiguous; no file was accessed."
        | "Saved download path is not owned or storage could not be verified."
        | "The saved download is missing or incomplete. Retry the download to restore it."
        | "The saved file is missing or incomplete. A supported secure source is required to download it again."
        | "Download address migration could not be saved. Storage recovery is required; existing files were retained."
        | "Previous transfer error details were hidden when a stored artwork address was removed."
        | "Download state could not be saved. Check download storage and retry."
        | "Saved download unavailable and state could not be saved. Check storage."
        | "Download folder ownership could not be verified."
        | "The server took too long to begin the download."
        | "The source requires authentication (HTTP 401). Sign in again or use an authorized download."
        | "The source denied download permission (HTTP 403). Check access or the provider's offline policy."
        | "Download exceeds maximum permitted file size of 50 GB."
        | "Download exceeded its declared or maximum size."
        | "The server returned an empty download. Try again or check the source."
        | "Download folder ownership changed before writing."
        | "Could not reset the download resume record."
        | "The partial file changed before resuming."
        | "Download ended before its declared size."
        | "Download storage is full. Free some space, then retry."
        | "Kinora cannot write to the download folder. Check its permissions, then retry."
        | "Kinora could not write the download. Check available storage, then retry."
        => message,
        _ => HISTORICAL_DOWNLOAD_ERROR,
    }
}

fn generic_download_address_error() -> IngestError {
    IngestError::new(ErrorCode::UnsupportedStream, GENERIC_DOWNLOAD_ADDRESS_ERROR)
}

fn is_adaptive_manifest_extension(ext: &str) -> bool {
    matches!(ext.to_ascii_lowercase().as_str(), "m3u8" | "mpd" | "m3u")
}

fn decoded_download_url_extension(url: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(url).ok()?;
    let segment = decode_download_segment(parsed.path_segments()?.next_back()?)?;
    let (_, extension) = segment.rsplit_once('.')?;
    Some(extension.to_ascii_lowercase())
}

fn is_adaptive_manifest_url(url: &str) -> bool {
    decoded_download_url_extension(url)
        .is_some_and(|extension| is_adaptive_manifest_extension(&extension))
}

fn is_adaptive_manifest_content_type(content_type: &str) -> bool {
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    matches!(
        mime.as_str(),
        "application/vnd.apple.mpegurl"
            | "application/x-mpegurl"
            | "application/mpegurl"
            | "audio/vnd.apple.mpegurl"
            | "audio/mpegurl"
            | "audio/x-mpegurl"
            | "application/dash+xml"
    )
}

// These are license/acquisition descriptors, not downloadable media. This
// narrowly mirrors the UI's conservative guard; unknown files are not proof
// of rights and must not be interpreted as license grants.
fn is_protected_license_extension(extension: &str) -> bool {
    matches!(extension.to_ascii_lowercase().as_str(), "acsm" | "lcpl")
}

fn is_protected_license_url(url: &str) -> bool {
    decoded_download_url_extension(url)
        .is_some_and(|extension| is_protected_license_extension(&extension))
}

fn is_protected_license_content_type(content_type: &str) -> bool {
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    mime.contains("adobe.adept") || mime.contains("readium.lcp")
}

fn is_html_response_content_type(content_type: &str) -> bool {
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    matches!(mime.as_str(), "text/html" | "application/xhtml+xml")
}

const DOWNLOAD_PREFIX_LIMIT: usize = 4096;
const DOWNLOAD_MANIFEST_ERROR: &str =
    "Server returned an adaptive manifest or playlist rather than a downloadable single file.";
const DOWNLOAD_LICENSE_ERROR: &str =
    "Protected or licensed-acquisition files are not supported for offline download.";
const DOWNLOAD_WEB_PAGE_ERROR: &str = "Server returned a web page rather than a downloadable file. Check sign-in or the source's download permissions.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DownloadPrefix {
    Clear,
    NeedMore,
    Manifest,
    WebPage,
}

fn ascii_starts_with(value: &[u8], token: &[u8]) -> bool {
    value
        .get(..token.len())
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(token))
}

fn ascii_partial_token(value: &[u8], token: &[u8]) -> bool {
    value.len() < token.len() && token[..value.len()].eq_ignore_ascii_case(value)
}

fn token_boundary(byte: u8) -> bool {
    byte.is_ascii_whitespace() || matches!(byte, b'>' | b'/' | b'?')
}

// Some(true) = complete token; None = plausible but incomplete; Some(false) = unrelated.
fn delimited_prefix(value: &[u8], token: &[u8], eof: bool) -> Option<bool> {
    if ascii_partial_token(value, token) {
        return if eof { Some(false) } else { None };
    }
    if !ascii_starts_with(value, token) {
        return Some(false);
    }
    match value.get(token.len()) {
        Some(byte) => Some(token_boundary(*byte)),
        None if eof => Some(true),
        None => None,
    }
}

// Detect only known offset-zero signatures. An inconclusive bounded prefix is
// not proof of a media format, entitlement, or DRM status. Never apply this
// test to nonzero, validator-confirmed Range bytes (they can contain anything).
fn sniff_download_prefix(mut bytes: &[u8], eof: bool) -> DownloadPrefix {
    use DownloadPrefix::*;
    let pending = || if eof { Clear } else { NeedMore };
    let bom = b"\xef\xbb\xbf";
    if bytes.len() < bom.len() && bom.starts_with(bytes) {
        return pending();
    }
    if let Some(rest) = bytes.strip_prefix(bom) {
        bytes = rest;
    }

    // Skip an XML declaration and leading comments within the bounded probe.
    loop {
        bytes = bytes.trim_ascii_start();
        if bytes.is_empty() {
            return pending();
        }
        if ascii_partial_token(bytes, b"<?xml") || ascii_partial_token(bytes, b"<!--") {
            return pending();
        }
        if ascii_starts_with(bytes, b"<?xml")
            && bytes
                .get(5)
                .is_none_or(|byte| byte.is_ascii_whitespace() || *byte == b'?')
        {
            let Some(end) = bytes.windows(2).position(|part| part == b"?>") else {
                return pending();
            };
            bytes = &bytes[end + 2..];
            continue;
        }
        if bytes.starts_with(b"<!--") {
            let Some(end) = bytes.windows(3).position(|part| part == b"-->") else {
                return pending();
            };
            bytes = &bytes[end + 3..];
            continue;
        }
        break;
    }
    match delimited_prefix(bytes, b"#EXTM3U", eof) {
        Some(true) => return Manifest,
        None => return NeedMore,
        _ => {}
    }

    for tag in [b"<html".as_slice(), b"<head", b"<body", b"<form"] {
        match delimited_prefix(bytes, tag, eof) {
            Some(true) => return WebPage,
            None => return NeedMore,
            _ => {}
        }
    }
    if ascii_partial_token(bytes, b"<!doctype") {
        return pending();
    }
    if ascii_starts_with(bytes, b"<!doctype") {
        let Some(separator) = bytes.get(9) else {
            return pending();
        };
        if separator.is_ascii_whitespace() {
            let rest = bytes[9..].trim_ascii_start();
            match delimited_prefix(rest, b"html", eof) {
                Some(true) => return WebPage,
                None => return NeedMore,
                _ => {}
            }
        }
    }

    match delimited_prefix(bytes, b"<MPD", eof) {
        Some(true) => return Manifest,
        None => return NeedMore,
        _ => {}
    }
    // XML namespace prefixes are permitted on a DASH MPD root.
    if let Some(tag) = bytes.strip_prefix(b"<") {
        let name_length = tag
            .iter()
            .position(|byte| {
                !byte.is_ascii_alphanumeric() && !matches!(*byte, b'_' | b'-' | b'.' | b':')
            })
            .unwrap_or(tag.len());
        let name = &tag[..name_length];
        if name.len() <= 128
            && name
                .first()
                .is_some_and(|byte| byte.is_ascii_alphabetic() || *byte == b'_')
        {
            if name_length == tag.len() && !eof {
                return NeedMore;
            }
            let valid_end = tag
                .get(name_length)
                .is_some_and(|byte| token_boundary(*byte))
                || eof && name_length == tag.len();
            if valid_end
                && name
                    .iter()
                    .position(|byte| *byte == b':')
                    .is_some_and(|colon| {
                        colon > 0 && name[colon + 1..].eq_ignore_ascii_case(b"MPD")
                    })
            {
                return Manifest;
            }
        }
    }
    Clear
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItem {
    pub id: String,
    pub url: String,
    pub title: String,
    pub kind: String,
    pub extension: String,
    pub artwork_url: Option<String>,
    pub status: DownloadStatus,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_bps: u64,
    pub eta_seconds: Option<u64>,
    pub error_message: Option<String>,
    pub file_path: Option<String>,
    pub created_at: i64,
    pub completed_at: Option<i64>,
}

#[derive(Debug)]
pub struct DownloadReply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum DownloadStorageCapacity {
    Available {
        #[serde(rename = "availableBytes")]
        available_bytes: u64,
        #[serde(rename = "totalBytes")]
        total_bytes: u64,
    },
    Unavailable,
    Unsupported,
}

fn download_ids_unique(items: &[DownloadItem]) -> bool {
    let mut ids = HashSet::new();
    items
        .iter()
        .all(|item| ids.insert(item.id.to_ascii_lowercase()))
}

fn ambiguous_download_ids() -> IngestError {
    download_state_error("Saved download identifiers are ambiguous. Storage was not changed; review the saved download records.")
}

// Before reading any queue JSON, verify the app-owned root and exact regular
// metadata file. Symlink paths are not storage authority, even when they point
// to syntactically valid DownloadItem arrays.
fn read_download_metadata(dir: &Path) -> Result<Option<Vec<DownloadItem>>, IngestError> {
    download_directory_entry(dir)?;
    let path = dir.join(DOWNLOADS_FILE);
    match fs::symlink_metadata(&path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => {
            let data = fs::read(path)
                .map_err(|_| download_state_error("Saved download metadata could not be read."))?;
            let records = serde_json::from_slice(&data)
                .map_err(|_| download_state_error("Saved download metadata is invalid."))?;
            Ok(Some(records))
        }
        _ => Err(download_state_error(
            "Saved download metadata path is not a regular owned file.",
        )),
    }
}

struct DownloadWorker {
    cancel: broadcast::Sender<()>,
    done: watch::Receiver<bool>,
}

pub struct DownloadEngine {
    data_dir: Option<PathBuf>,
    // A refused initial inventory cannot be overwritten after a path suddenly
    // becomes readable. Restart to establish a new authoritative admission.
    inventory_known: bool,
    items: Mutex<Vec<DownloadItem>>,
    workers: Mutex<HashMap<String, DownloadWorker>>,
    lifecycle: AsyncMutex<()>,
    policy: Policy,
    persist_lock: Mutex<()>,
    capacity_probe: Arc<Semaphore>,
    interactive_capacity_waiter: Arc<Semaphore>,
    capacity_query: fn(&Path) -> (u64, u64),
}

impl DownloadEngine {
    pub fn new(app_data_dir: Option<PathBuf>) -> Arc<Self> {
        Self::new_with_policy(app_data_dir, media_download_policy())
    }

    fn new_with_policy(app_data_dir: Option<PathBuf>, policy: Policy) -> Arc<Self> {
        let downloads_dir = app_data_dir.as_ref().map(|d| d.join("downloads"));
        let (mut loaded_items, inventory_known) =
            match downloads_dir.as_deref().map(read_download_metadata) {
                Some(Ok(items)) => (items.unwrap_or_default(), true),
                _ => (Vec::new(), false),
            };
        let mut needs_migration = false;
        for item in &mut loaded_items {
            let unsafe_transfer =
                !item.url.is_empty() && !generic_download_address_allowed(&item.url);
            let unsafe_art = item
                .artwork_url
                .as_deref()
                .is_some_and(|url| !generic_download_address_allowed(url));
            if unsafe_transfer {
                needs_migration = true;
                item.url.clear();
                if !matches!(
                    item.status,
                    DownloadStatus::Completed | DownloadStatus::Cancelled
                ) {
                    item.status = DownloadStatus::Failed;
                }
                item.speed_bps = 0;
                item.eta_seconds = None;
                if item.status != DownloadStatus::Cancelled
                    || !matches!(
                        item.error_message.as_deref(),
                        Some(DOWNLOAD_CANCEL_CLEANUP_PENDING | DOWNLOAD_DELETE_CLEANUP_PENDING)
                    )
                {
                    item.error_message = Some(LEGACY_DOWNLOAD_URL_REMOVED.into());
                }
            }
            if let Some(message) = item.error_message.as_deref() {
                if safe_download_error(message) != message {
                    needs_migration = true;
                    item.error_message = Some(HISTORICAL_DOWNLOAD_ERROR.into());
                }
            }
            if unsafe_art {
                needs_migration = true;
                item.artwork_url = None;
                if !unsafe_transfer
                    && item.error_message.is_some()
                    && !matches!(
                        item.error_message.as_deref(),
                        Some(DOWNLOAD_CANCEL_CLEANUP_PENDING | DOWNLOAD_DELETE_CLEANUP_PENDING)
                    )
                {
                    item.error_message = Some("Previous transfer error details were hidden when a stored artwork address was removed.".into());
                }
            }
        }
        let mut engine = Self {
            data_dir: downloads_dir,
            inventory_known,
            items: Mutex::new(Vec::new()),
            workers: Mutex::new(HashMap::new()),
            lifecycle: AsyncMutex::new(()),
            policy,
            persist_lock: Mutex::new(()),
            capacity_probe: Arc::new(Semaphore::new(1)),
            interactive_capacity_waiter: Arc::new(Semaphore::new(1)),
            capacity_query: crate::local_media::query_disk_metrics,
        };
        if needs_migration && engine.persist_snapshot(&loaded_items).is_err() {
            // Preserve original metadata and all file bytes on a refused
            // sanitization commit. Only redacted failure receipts are exposed,
            // and mutation/playback must wait for storage recovery.
            engine.inventory_known = false;
            for item in &mut loaded_items {
                item.status = DownloadStatus::Failed;
                item.speed_bps = 0;
                item.eta_seconds = None;
                item.error_message = Some("Download address migration could not be saved. Storage recovery is required; existing files were retained.".into());
            }
        }
        if engine.inventory_known {
            if let Some(ref dir) = engine.data_dir {
                let mut seen = HashSet::new();
                let mut duplicates = HashSet::new();
                for item in &loaded_items {
                    let folded = item.id.to_ascii_lowercase();
                    if !seen.insert(folded.clone()) {
                        duplicates.insert(folded);
                    }
                }
                for item in &mut loaded_items {
                    if duplicates.contains(&item.id.to_ascii_lowercase()) {
                        // Retain the ambiguous records without selecting either
                        // case variant to inspect, resume, serve or clean up.
                        item.status = DownloadStatus::Failed;
                        item.speed_bps = 0;
                        item.eta_seconds = None;
                        item.error_message = Some(
                            "Saved download identifier is ambiguous; no file was accessed.".into(),
                        );
                    } else {
                        Self::restore_item(item, dir);
                    }
                }
            }
        }
        engine.items = Mutex::new(loaded_items);
        Arc::new(engine)
    }

    pub async fn read_storage_capacity(
        self: &Arc<Self>,
        query_disk_metrics: Option<impl FnOnce(&Path) -> (u64, u64) + Send + 'static>,
        max_wait: Duration,
    ) -> DownloadStorageCapacity {
        let Some(query_disk_metrics) = query_disk_metrics else {
            return DownloadStorageCapacity::Unsupported;
        };
        let Ok(permit) = Arc::clone(&self.capacity_probe).try_acquire_owned() else {
            return DownloadStorageCapacity::Unavailable;
        };
        // Background transfers keep their non-waiting admission and original
        // bounded worker timeout. A busy probe is not evidence of a full disk.
        let probe = self.spawn_capacity_probe(permit, query_disk_metrics, None);
        match tokio::time::timeout(max_wait, probe).await {
            Ok(Ok(capacity)) => capacity,
            _ => DownloadStorageCapacity::Unavailable,
        }
    }

    /// One interactive request may wait for an already running probe. Its
    /// original deadline covers both permit admission and actual filesystem
    /// work. Never enqueue another worker while a timed-out one still owns
    /// the permit, and never convert an unavailable reading into zero space.
    pub async fn read_interactive_storage_capacity(
        self: &Arc<Self>,
        query_disk_metrics: Option<impl FnOnce(&Path) -> (u64, u64) + Send + 'static>,
        max_wait: Duration,
    ) -> DownloadStorageCapacity {
        let Some(query_disk_metrics) = query_disk_metrics else {
            return DownloadStorageCapacity::Unsupported;
        };
        let deadline = tokio::time::Instant::now() + max_wait;
        let permit = match Arc::clone(&self.capacity_probe).try_acquire_owned() {
            Ok(permit) => permit,
            Err(_) => {
                let Ok(_waiter) = Arc::clone(&self.interactive_capacity_waiter).try_acquire_owned()
                else {
                    return DownloadStorageCapacity::Unavailable;
                };
                match tokio::time::timeout_at(
                    deadline,
                    Arc::clone(&self.capacity_probe).acquire_owned(),
                )
                .await
                {
                    Ok(Ok(permit)) => permit,
                    _ => return DownloadStorageCapacity::Unavailable,
                }
            }
        };
        if tokio::time::Instant::now() >= deadline {
            return DownloadStorageCapacity::Unavailable;
        }
        let probe = self.spawn_capacity_probe(permit, query_disk_metrics, Some(deadline));
        match tokio::time::timeout_at(deadline, probe).await {
            Ok(Ok(capacity)) if tokio::time::Instant::now() <= deadline => capacity,
            _ => DownloadStorageCapacity::Unavailable,
        }
    }

    fn spawn_capacity_probe(
        self: &Arc<Self>,
        permit: tokio::sync::OwnedSemaphorePermit,
        query_disk_metrics: impl FnOnce(&Path) -> (u64, u64) + Send + 'static,
        deadline: Option<tokio::time::Instant>,
    ) -> tokio::task::JoinHandle<DownloadStorageCapacity> {
        let engine = Arc::clone(self);
        tokio::task::spawn_blocking(move || {
            // Timing out or cancelling the caller cannot interrupt a
            // filesystem syscall. Retain the permit until this actual worker
            // exits. An interactive task queued too long never starts a query.
            let _permit = permit;
            if deadline.is_some_and(|end| tokio::time::Instant::now() >= end) {
                return DownloadStorageCapacity::Unavailable;
            }
            engine.storage_capacity(Some(query_disk_metrics))
        })
    }

    fn storage_capacity(
        &self,
        query_disk_metrics: Option<impl FnOnce(&Path) -> (u64, u64)>,
    ) -> DownloadStorageCapacity {
        let Some(query_disk_metrics) = query_disk_metrics else {
            return DownloadStorageCapacity::Unsupported;
        };
        let Some(path) = self.data_dir.as_deref() else {
            return DownloadStorageCapacity::Unavailable;
        };
        if !fs::symlink_metadata(path)
            .is_ok_and(|metadata| metadata.is_dir() && !metadata.file_type().is_symlink())
        {
            // Don't create a folder or guess space from its parent. An absent,
            // inaccessible, or disconnected folder has no trustworthy reading.
            return DownloadStorageCapacity::Unavailable;
        }
        let (total_bytes, available_bytes) = query_disk_metrics(path);
        if total_bytes == 0 || available_bytes > total_bytes {
            DownloadStorageCapacity::Unavailable
        } else {
            DownloadStorageCapacity::Available {
                available_bytes,
                total_bytes,
            }
        }
    }

    fn owned_media_path(item: &DownloadItem, downloads_dir: &Path) -> Option<PathBuf> {
        if !valid_download_id(&item.id) || !valid_download_extension(&item.extension) {
            return None;
        }
        Some(
            downloads_dir
                .join(&item.id)
                .join(format!("video.{}", item.extension)),
        )
    }

    // Derive the only path this engine owns. Stored paths are receipts, not
    // filesystem authority. Existing symlinks/non-directory parents are refused.
    // This is ordinary app-owned containment, not a hostile concurrent symlink
    // swap guarantee; callers recheck around their own asynchronous operations.
    fn checked_owned_path(
        item: &DownloadItem,
        downloads_dir: &Path,
        cleanup: bool,
    ) -> Result<PathBuf, IngestError> {
        let expected =
            Self::owned_media_path(item, downloads_dir).ok_or_else(unsafe_download_path)?;
        if item
            .file_path
            .as_deref()
            .is_some_and(|path| Path::new(path) != expected.as_path())
        {
            return Err(unsafe_download_path());
        }
        let parent = expected.parent().ok_or_else(unsafe_download_path)?;
        download_directory_entry(downloads_dir)?;
        download_directory_entry(parent)?;
        download_file_entry(&expected, cleanup)?;
        download_file_entry(&parent.join(RESUME_VALIDATOR_FILE), cleanup)?;
        Ok(expected)
    }

    fn checked_item_path(
        &self,
        item: &DownloadItem,
        cleanup: bool,
    ) -> Result<PathBuf, IngestError> {
        let dir = self
            .data_dir
            .as_deref()
            .ok_or_else(|| download_state_error("Download directory unavailable."))?;
        Self::checked_owned_path(item, dir, cleanup)
    }

    fn restore_item(item: &mut DownloadItem, downloads_dir: &Path) {
        // Cancelled is a durable writer fence. A crash or failed deletion
        // cannot promote it back to a resumable transfer. Old cancelled
        // records with residual receipt data also need explicit cleanup.
        if item.status == DownloadStatus::Cancelled {
            if item.error_message.as_deref() != Some(DOWNLOAD_DELETE_CLEANUP_PENDING)
                && (item.error_message.as_deref() == Some(DOWNLOAD_CANCEL_CLEANUP_PENDING)
                    || item.file_path.is_some()
                    || item.downloaded_bytes > 0
                    || item.total_bytes > 0)
            {
                item.error_message = Some(DOWNLOAD_CANCEL_CLEANUP_PENDING.into());
            }
            item.speed_bps = 0;
            item.eta_seconds = None;
            return;
        }
        if matches!(
            item.status,
            DownloadStatus::Downloading | DownloadStatus::Queued
        ) {
            item.status = DownloadStatus::Paused;
            item.speed_bps = 0;
            item.eta_seconds = None;
        }

        // Only inspect files that this downloader could have created in this app data folder.
        // An imported or legacy entry with a different path must not be touched at startup.
        let target_path = match Self::checked_owned_path(item, downloads_dir, false) {
            Ok(path) => path,
            Err(_) => {
                // Preserve the original record for inspection without following
                // its unowned path. It cannot serve, resume or delete media.
                item.status = DownloadStatus::Failed;
                item.error_message = Some(
                    "Saved download path is not owned or storage could not be verified.".into(),
                );
                item.speed_bps = 0;
                item.eta_seconds = None;
                return;
            }
        };
        if item.file_path.as_deref().map(Path::new) != Some(target_path.as_path()) {
            if item.status == DownloadStatus::Completed {
                item.status = DownloadStatus::Failed;
                item.error_message = Some(
                    "Saved download path is not owned or storage could not be verified.".into(),
                );
                item.speed_bps = 0;
                item.eta_seconds = None;
            }
            return;
        }

        let stored_bytes = match fs::symlink_metadata(&target_path) {
            Ok(metadata) if metadata.is_file() => metadata.len(),
            Ok(_) => 0,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if target_path
                    .parent()
                    .is_none_or(|parent| fs::read_dir(parent).is_err())
                {
                    return;
                }
                0
            }
            Err(_) => return, // An unavailable filesystem is not evidence the file is gone.
        };

        if item.status == DownloadStatus::Completed
            && (stored_bytes == 0 || stored_bytes != item.downloaded_bytes)
        {
            item.status = DownloadStatus::Failed;
            item.error_message = Some(if item.url.is_empty() {
                "The saved file is missing or incomplete. A supported secure source is required to download it again.".into()
            } else {
                "The saved download is missing or incomplete. Retry the download to restore it."
                    .into()
            });
            item.completed_at = None;
            item.file_path = None; // A Retry must replace these bytes, not trust an old validator.
        }
        if matches!(item.status, DownloadStatus::Failed | DownloadStatus::Paused) {
            item.downloaded_bytes = stored_bytes;
            item.speed_bps = 0;
            item.eta_seconds = None;
        }
    }

    fn now_secs() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64
    }

    fn rand_id() -> Result<String, IngestError> {
        let mut buf = [0u8; 6];
        getrandom::fill(&mut buf).map_err(|_| {
            download_state_error("Could not allocate a secure download identifier.")
        })?;
        let hex = buf.iter().map(|b| format!("{b:02x}")).collect::<String>();
        Ok(format!("dl-{hex}"))
    }

    fn persist_snapshot(&self, items: &[DownloadItem]) -> Result<(), IngestError> {
        if !self.inventory_known {
            return Err(download_state_error("Saved download inventory was not verified. Restart Kinora after resolving storage."));
        }
        if !download_ids_unique(items) {
            return Err(ambiguous_download_ids());
        }
        if items.iter().any(|item| {
            (!item.url.is_empty() && !generic_download_address_allowed(&item.url))
                || item
                    .artwork_url
                    .as_deref()
                    .is_some_and(|url| !generic_download_address_allowed(url))
                || item
                    .error_message
                    .as_deref()
                    .is_some_and(|message| safe_download_error(message) != message)
        }) {
            return Err(generic_download_address_error());
        }
        let failed = || {
            download_state_error("Could not save download state. Check download storage and retry.")
        };
        let dir = self.data_dir.as_deref().ok_or_else(failed)?;
        download_directory_entry(dir)?;
        fs::create_dir_all(dir).map_err(|_| failed())?;
        download_directory_entry(dir)?;
        crate::sources::private(dir, 0o700).map_err(|_| failed())?;
        let target = dir.join(DOWNLOADS_FILE);
        if let Some(previous) = read_download_metadata(dir)? {
            if !download_ids_unique(&previous) {
                return Err(ambiguous_download_ids());
            }
        }
        let bytes = serde_json::to_vec_pretty(items).map_err(|_| failed())?;
        let tmp = dir.join(format!("{DOWNLOADS_FILE}.tmp.{}", Self::rand_id()?));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&tmp).map_err(|_| failed())?;
        let written = crate::sources::private(&tmp, 0o600)
            .and_then(|_| file.write_all(&bytes))
            .and_then(|_| file.sync_all());
        drop(file);
        if written.is_err() || fs::rename(&tmp, &target).is_err() {
            let _ = fs::remove_file(&tmp);
            return Err(failed());
        }
        #[cfg(unix)]
        if let Ok(folder) = fs::File::open(dir) {
            let _ = folder.sync_all();
        }
        Ok(())
    }

    // Lock order for all durable transitions: persist then items. The worker's
    // progress-only memory updates take the items lock but never wait for disk.
    fn commit_items<R>(
        &self,
        change: impl FnOnce(&mut Vec<DownloadItem>) -> Result<(R, bool), IngestError>,
    ) -> Result<R, IngestError> {
        let _commit = self.persist_lock.lock().unwrap_or_else(|p| p.into_inner());
        if !self.inventory_known {
            return Err(download_state_error("Saved download inventory was not verified. Restart Kinora after resolving storage."));
        }
        let mut items = self.items.lock().unwrap_or_else(|p| p.into_inner());
        if !download_ids_unique(&items) {
            return Err(ambiguous_download_ids());
        }
        let mut candidate = items.clone();
        let (result, changed) = change(&mut candidate)?;
        if changed {
            self.persist_snapshot(&candidate)?;
            *items = candidate;
        }
        Ok(result)
    }

    #[cfg(test)]
    fn persist(&self) -> Result<(), IngestError> {
        let _commit = self.persist_lock.lock().unwrap_or_else(|p| p.into_inner());
        let items = self.items.lock().unwrap_or_else(|p| p.into_inner());
        self.persist_snapshot(&items)
    }

    /// A refused inventory is not an empty queue. All renderer callers
    /// receive the same checked result; internal tests can inspect retained
    /// redacted records separately without publishing them as verified.
    pub fn list_checked(&self) -> Result<Vec<DownloadItem>, IngestError> {
        if !self.inventory_known {
            return Err(download_state_error("Saved download inventory was not verified. Restart Kinora after resolving storage."));
        }
        let items = self
            .items
            .lock()
            .map_err(|_| download_state_error("Saved download inventory could not be read."))?;
        if !download_ids_unique(&items) {
            return Err(ambiguous_download_ids());
        }
        Ok(items.clone())
    }

    #[cfg(test)]
    fn list(&self) -> Vec<DownloadItem> {
        self.items.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn get(&self, id: &str) -> Option<DownloadItem> {
        let items = self.items.lock().ok()?;
        if !valid_download_id(id) {
            return None;
        }
        let mut matching = items.iter().filter(|item| item.id.eq_ignore_ascii_case(id));
        let item = matching.next()?;
        if item.id != id || matching.next().is_some() {
            return None;
        }
        Some(item.clone())
    }

    pub async fn start_download(
        self: &Arc<Self>,
        url: &str,
        title: &str,
        kind: &str,
        extension: &str,
        artwork_url: Option<String>,
    ) -> Result<DownloadItem, IngestError> {
        let _transition = self.lifecycle.lock().await;
        let item = self.queue_download(url, title, kind, extension, artwork_url)?;
        self.spawn_worker(item.id.clone());
        Ok(item)
    }

    fn queue_download(
        &self,
        url: &str,
        title: &str,
        kind: &str,
        extension: &str,
        artwork_url: Option<String>,
    ) -> Result<DownloadItem, IngestError> {
        let safe_ext = extension
            .trim()
            .trim_start_matches('.')
            .to_ascii_lowercase();
        let clean_ext = if safe_ext.is_empty() {
            "mp4".to_string()
        } else {
            safe_ext
        };

        if !valid_download_extension(&clean_ext) {
            return Err(IngestError::new(
                ErrorCode::UnsupportedStream,
                "Invalid download file extension.",
            ));
        }
        if is_adaptive_manifest_extension(&clean_ext) || is_adaptive_manifest_url(url) {
            return Err(IngestError::new(
                ErrorCode::UnsupportedStream,
                "Adaptive streams (HLS/DASH) cannot be downloaded as single files yet.",
            ));
        }

        if is_protected_license_extension(&clean_ext) || is_protected_license_url(url) {
            return Err(IngestError::new(
                ErrorCode::UnsupportedStream,
                DOWNLOAD_LICENSE_ERROR,
            ));
        }
        if !generic_download_address_allowed(url) {
            return Err(generic_download_address_error());
        }
        fetch::check_url(url, &self.policy)?;
        let artwork_url = artwork_url.filter(|value| generic_download_address_allowed(value));
        self.commit_items(|items| {
            let dir = self
                .data_dir
                .as_deref()
                .ok_or_else(|| download_state_error("Download directory unavailable."))?;
            download_directory_entry(dir)?;
            let mut id = None;
            for _ in 0..8 {
                let candidate = Self::rand_id()?;
                if items
                    .iter()
                    .any(|item| item.id.eq_ignore_ascii_case(&candidate))
                {
                    continue;
                }
                match fs::symlink_metadata(dir.join(&candidate)) {
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        id = Some(candidate);
                        break;
                    }
                    Ok(_) => continue,
                    Err(_) => {
                        return Err(download_state_error(
                            "Could not verify a new download folder.",
                        ))
                    }
                }
            }
            let id = id
                .ok_or_else(|| download_state_error("Could not allocate a new download folder."))?;
            let item = DownloadItem {
                id,
                url: url.to_string(),
                title: title.trim().to_string(),
                kind: kind.trim().to_string(),
                extension: clean_ext,
                artwork_url,
                status: DownloadStatus::Queued,
                downloaded_bytes: 0,
                total_bytes: 0,
                speed_bps: 0,
                eta_seconds: None,
                error_message: None,
                file_path: None,
                created_at: Self::now_secs(),
                completed_at: None,
            };
            items.push(item.clone());
            Ok((item, true))
        })
    }

    pub async fn pause_download(&self, id: &str) -> Result<DownloadItem, IngestError> {
        let _transition = self.lifecycle.lock().await;
        let paused = self.commit_items(|items| {
            let item = items
                .iter_mut()
                .find(|item| item.id == id)
                .ok_or_else(|| download_state_error("Download item not found."))?;
            if matches!(
                item.status,
                DownloadStatus::Completed | DownloadStatus::Cancelled
            ) {
                return Ok((item.clone(), false));
            }
            self.checked_item_path(item, false)?;
            item.status = DownloadStatus::Paused;
            item.speed_bps = 0;
            item.eta_seconds = None;
            Ok((item.clone(), true))
        })?;
        if paused.status != DownloadStatus::Paused {
            return Ok(paused);
        }
        self.stop_worker(id).await;
        self.commit_items(|items| {
            let item = items
                .iter_mut()
                .find(|item| item.id == id)
                .ok_or_else(|| download_state_error("Download item not found."))?;
            let expected = self.checked_item_path(item, false)?;
            if item.file_path.is_some() {
                if let Ok(metadata) = fs::symlink_metadata(expected) {
                    if metadata.is_file() && !metadata.file_type().is_symlink() {
                        item.downloaded_bytes = metadata.len();
                    }
                }
            }
            Ok((item.clone(), true))
        })
    }

    pub async fn resume_download(self: &Arc<Self>, id: &str) -> Result<DownloadItem, IngestError> {
        let _transition = self.lifecycle.lock().await;
        if let Some(item) = self.get(id) {
            if item.status == DownloadStatus::Cancelled {
                return Err(download_state_error(DOWNLOAD_CANCELLED_RESUME));
            }
            if !generic_download_address_allowed(&item.url) {
                return Err(generic_download_address_error());
            }
            if matches!(
                item.status,
                DownloadStatus::Completed | DownloadStatus::Downloading | DownloadStatus::Queued
            ) {
                return Ok(item);
            }
        }

        // A dropped pause/cancel command may have left a handle to a stopping writer.
        // Never start the replacement while that writer still owns an open file.
        self.stop_worker(id).await;
        let (result, start_worker) = self.queue_resume(id)?;
        if start_worker {
            self.spawn_worker(id.to_string());
        }
        Ok(result)
    }

    fn queue_resume(&self, id: &str) -> Result<(DownloadItem, bool), IngestError> {
        self.commit_items(|items| {
            let item = items
                .iter_mut()
                .find(|item| item.id == id)
                .ok_or_else(|| download_state_error("Download item not found."))?;
            if item.status == DownloadStatus::Cancelled {
                return Err(download_state_error(DOWNLOAD_CANCELLED_RESUME));
            }
            if !generic_download_address_allowed(&item.url) {
                return Err(generic_download_address_error());
            }
            if matches!(
                item.status,
                DownloadStatus::Completed | DownloadStatus::Downloading | DownloadStatus::Queued
            ) {
                return Ok(((item.clone(), false), false));
            }
            self.checked_item_path(item, false)?;
            fetch::check_url(&item.url, &self.policy)?;
            if is_adaptive_manifest_extension(&item.extension)
                || is_adaptive_manifest_url(&item.url)
            {
                return Err(IngestError::new(
                    ErrorCode::UnsupportedStream,
                    "Adaptive streams cannot be downloaded as single files yet.",
                ));
            }
            if is_protected_license_extension(&item.extension)
                || is_protected_license_url(&item.url)
            {
                return Err(IngestError::new(
                    ErrorCode::UnsupportedStream,
                    DOWNLOAD_LICENSE_ERROR,
                ));
            }
            item.status = DownloadStatus::Downloading;
            item.error_message = None;
            Ok(((item.clone(), true), true))
        })
    }

    pub async fn cancel_download(&self, id: &str) -> Result<(), IngestError> {
        let _transition = self.lifecycle.lock().await;
        self.cancel_in_transition(id, false).await
    }

    async fn cancel_in_transition(
        &self,
        id: &str,
        allow_completed: bool,
    ) -> Result<(), IngestError> {
        // Commit a cancellation fence BEFORE stopping or removing media. If
        // persistence is refused, the previous item and bytes remain intact.
        self.commit_items(|items| {
            let item = items
                .iter_mut()
                .find(|item| item.id == id)
                .ok_or_else(|| download_state_error("Download item not found."))?;
            if item.status == DownloadStatus::Completed && !allow_completed {
                return Err(download_state_error(
                    "This download already finished. Use Delete to remove the saved file.",
                ));
            }
            if !allow_completed
                && item.error_message.as_deref() == Some(DOWNLOAD_DELETE_CLEANUP_PENDING)
            {
                return Err(download_state_error(DOWNLOAD_DELETE_CLEANUP_PENDING));
            }
            self.checked_item_path(item, true)?;
            item.status = DownloadStatus::Cancelled;
            item.error_message = Some(
                if allow_completed {
                    DOWNLOAD_DELETE_CLEANUP_PENDING
                } else {
                    DOWNLOAD_CANCEL_CLEANUP_PENDING
                }
                .into(),
            );
            item.speed_bps = 0;
            item.eta_seconds = None;
            Ok(((), true))
        })?;
        self.stop_worker(id).await;
        let item = self
            .get(id)
            .ok_or_else(|| download_state_error("Download item not found."))?;
        let expected = self.checked_item_path(&item, true)?;
        let parent = expected.parent().ok_or_else(unsafe_download_path)?;
        remove_if_present(&parent.join(RESUME_VALIDATOR_FILE))
            .map_err(|_| download_state_error("Could not remove the download resume record."))?;
        remove_if_present(&expected)
            .map_err(|_| download_state_error("Could not remove the partial download file."))?;
        if !allow_completed {
            // Cancel and discard owns the media, validator and its empty item
            // folder. Do not publish a terminal clean receipt while that folder
            // remains. Never recursively delete unexpected contents; the
            // durable pending cancellation fence above survives refusal/crash.
            download_directory_entry(parent)?;
            if let Err(error) = fs::remove_dir(parent) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err(download_state_error(
                        "Could not remove the download folder; it may contain other files.",
                    ));
                }
            }
        }
        // If this receipt cannot be saved after the authorized deletion,
        // retain the cancelled record for retry and report error, not success.
        self.commit_items(|items| {
            let item = items
                .iter_mut()
                .find(|item| item.id == id)
                .ok_or_else(|| download_state_error("Download item not found."))?;
            item.downloaded_bytes = 0;
            item.total_bytes = 0;
            item.completed_at = None;
            // A delete is not terminal until its owned folder and durable
            // queue row are also removed. A crash/refusal retains this marker.
            item.error_message = allow_completed.then(|| DOWNLOAD_DELETE_CLEANUP_PENDING.into());
            item.file_path = None;
            Ok(((), true))
        })
    }

    pub async fn delete_download(&self, id: &str) -> Result<(), IngestError> {
        let _transition = self.lifecycle.lock().await;
        self.cancel_in_transition(id, true).await?;
        let item = self
            .get(id)
            .ok_or_else(|| download_state_error("Download item not found."))?;
        let expected = self.checked_item_path(&item, true)?;
        let parent = expected.parent().ok_or_else(unsafe_download_path)?;
        // Never recursively delete an item directory: unexpected contents may
        // be user files. Report refusal and keep cancelled metadata for retry.
        if let Err(error) = fs::remove_dir(parent) {
            if error.kind() != std::io::ErrorKind::NotFound {
                return Err(download_state_error(
                    "Could not remove the download folder; it may contain other files.",
                ));
            }
        }
        self.commit_items(|items| {
            let index = items
                .iter()
                .position(|item| item.id == id)
                .ok_or_else(|| download_state_error("Download item not found."))?;
            items.remove(index);
            Ok(((), true))
        })
    }

    async fn stop_worker(&self, id: &str) {
        let done = {
            let workers = self.workers.lock().unwrap();
            workers.get(id).map(|worker| {
                let _ = worker.cancel.send(());
                worker.done.clone()
            })
        };
        if let Some(mut done) = done {
            // Keep the handle registered until shutdown even if the calling future drops.
            // A closed channel also means the writer future was dropped.
            let _ = done.wait_for(|finished| *finished).await;
            self.workers.lock().unwrap().remove(id);
        }
    }

    fn spawn_worker(self: &Arc<Self>, id: String) {
        let (cancel, rx) = broadcast::channel(1);
        let (done_tx, done) = watch::channel(false);
        {
            let mut workers = self.workers.lock().unwrap();
            workers.retain(|_, worker| !*worker.done.borrow() && worker.done.has_changed().is_ok());
            let previous = workers.insert(id.clone(), DownloadWorker { cancel, done });
            debug_assert!(previous.is_none(), "download worker already registered");
        }
        let engine = Arc::clone(self);
        tokio::spawn(async move {
            engine.run_worker(id, rx).await;
            let _ = done_tx.send(true);
        });
    }

    async fn run_worker(self: &Arc<Self>, id: String, mut rx: broadcast::Receiver<()>) {
        let engine = self;
        let item_opt = engine.get(&id);
        let item = match item_opt {
            Some(i) => i,
            None => return,
        };

        if item.status == DownloadStatus::Paused || item.status == DownloadStatus::Cancelled {
            return;
        }
        if !generic_download_address_allowed(&item.url) {
            engine.mark_failed(&id, GENERIC_DOWNLOAD_ADDRESS_ERROR);
            return;
        }

        let target_path = match engine.checked_item_path(&item, false) {
            Ok(path) => path,
            Err(error) => {
                engine.mark_failed(&id, &error.message);
                return;
            }
        };
        let item_dir = target_path
            .parent()
            .expect("owned path has an item directory");
        if let Err(error) = fs::create_dir_all(item_dir) {
            engine.mark_failed(&id, download_storage_error(&error));
            return;
        }
        if engine.checked_item_path(&item, false).is_err() {
            engine.mark_failed(&id, "Download folder ownership could not be verified.");
            return;
        }
        let target_path_str = target_path.to_string_lossy().to_string();

        let validator_path = item_dir.join(RESUME_VALIDATOR_FILE);
        let mut existing_bytes = fs::metadata(&target_path).map_or(0, |metadata| metadata.len());
        let mut validator = if item.file_path.as_deref().map(Path::new)
            == Some(target_path.as_path())
            && (1..MAX_DOWNLOAD_SIZE_BYTES).contains(&existing_bytes)
            && (item.total_bytes == 0 || existing_bytes < item.total_bytes)
        {
            read_resume_validator(&validator_path)
        } else {
            None
        };
        let original_url = reqwest::Url::parse(&item.url).ok();

        if !engine.update_status(
            &id,
            DownloadStatus::Downloading,
            Some(target_path_str.clone()),
        ) {
            return;
        }

        let client = match fetch::guarded_client(&self.policy) {
            Ok(c) => c,
            Err(_) => {
                engine.mark_failed(&id, DOWNLOAD_CLIENT_ERROR);
                return;
            }
        };

        let (mut res, partial_total) = loop {
            let mut req = client.get(&item.url);
            if let Some(ref tag) = validator {
                req = req
                    .header(reqwest::header::RANGE, format!("bytes={existing_bytes}-"))
                    .header(reqwest::header::IF_RANGE, tag);
            }
            let response = tokio::select! {
                biased;
                _ = rx.recv() => return,
                response = tokio::time::timeout(DOWNLOAD_HEADER_TIMEOUT, req.send()) => response,
            };
            let res = match response {
                Ok(Ok(response)) => response,
                Ok(Err(_)) => {
                    engine.mark_failed(&id, DOWNLOAD_NETWORK_ERROR);
                    return;
                }
                Err(_) => {
                    engine.mark_failed(&id, "The server took too long to begin the download.");
                    return;
                }
            };

            let status = res.status();
            if status == reqwest::StatusCode::OK {
                break (res, None);
            }
            if status == reqwest::StatusCode::PARTIAL_CONTENT {
                if let Some(ref tag) = validator {
                    let safe_total = res
                        .headers()
                        .get(reqwest::header::CONTENT_RANGE)
                        .and_then(|value| value.to_str().ok())
                        .and_then(|value| {
                            validate_content_range(value, existing_bytes, res.content_length())
                        })
                        .filter(|total| *total <= MAX_DOWNLOAD_SIZE_BYTES);
                    if response_etag(&res) == Some(tag.as_str())
                        && original_url.as_ref() == Some(res.url())
                    {
                        if let Some(total) = safe_total {
                            break (res, Some(total));
                        }
                    }
                }
            }
            if validator.take().is_some()
                && matches!(
                    status,
                    reqwest::StatusCode::PARTIAL_CONTENT
                        | reqwest::StatusCode::RANGE_NOT_SATISFIABLE
                )
            {
                // Keep the old partial untouched until a usable full response arrives.
                continue;
            }

            match status {
                reqwest::StatusCode::UNAUTHORIZED => engine.mark_failed(
                    &id, "The source requires authentication (HTTP 401). Sign in again or use an authorized download."),
                reqwest::StatusCode::FORBIDDEN => engine.mark_failed(
                    &id, "The source denied download permission (HTTP 403). Check access or the provider's offline policy."),
                _ => engine.mark_failed(&id, DOWNLOAD_HTTP_ERROR),
            }
            return;
        };

        if is_adaptive_manifest_url(res.url().as_str()) {
            engine.mark_failed(&id, DOWNLOAD_MANIFEST_ERROR);
            return;
        }
        if is_protected_license_url(res.url().as_str()) {
            engine.mark_failed(&id, DOWNLOAD_LICENSE_ERROR);
            return;
        }
        if !generic_download_address_allowed(res.url().as_str()) {
            engine.mark_failed(&id, GENERIC_DOWNLOAD_ADDRESS_ERROR);
            return;
        }
        for value in res.headers().get_all(reqwest::header::CONTENT_TYPE).iter() {
            if let Ok(content_type) = value.to_str() {
                if is_adaptive_manifest_content_type(content_type) {
                    engine.mark_failed(&id, DOWNLOAD_MANIFEST_ERROR);
                    return;
                }
                if is_protected_license_content_type(content_type) {
                    engine.mark_failed(&id, DOWNLOAD_LICENSE_ERROR);
                    return;
                }
                if is_html_response_content_type(content_type) {
                    engine.mark_failed(&id, DOWNLOAD_WEB_PAGE_ERROR);
                    return;
                }
            }
        }

        let content_len = res.content_length();
        if content_len.is_some_and(|len| len > MAX_DOWNLOAD_SIZE_BYTES) {
            engine.mark_failed(
                &id,
                "Download exceeds maximum permitted file size of 50 GB.",
            );
            return;
        }
        let total_bytes = partial_total.or(content_len).unwrap_or(0);
        let is_partial = partial_total.is_some();
        // Do not truncate an existing partial before checking a known
        // insufficient space condition. A full replacement conservatively
        // needs the entire advertised length free; a validated range only
        // needs its remaining bytes. An unavailable probe is not a full disk.
        if total_bytes > 0 {
            let required = if is_partial {
                total_bytes.saturating_sub(existing_bytes)
            } else {
                total_bytes
            };
            let reading = tokio::select! {
                biased;
                _ = rx.recv() => return,
                reading = engine.read_storage_capacity(
                    cfg!(any(unix, windows)).then_some(engine.capacity_query),
                    Duration::from_secs(2),
                ) => reading,
            };
            if matches!(reading, DownloadStorageCapacity::Available { available_bytes, .. } if available_bytes < required)
            {
                engine.mark_failed(&id, DOWNLOAD_SPACE_INSUFFICIENT);
                return;
            }
        }
        // A full 200 response can replace existing bytes only after a small
        // offset-zero probe excludes known manifests/web pages. Preserve all
        // original chunks and replay them exactly if admitted. Never wait for
        // the entire window when a non-signature binary prefix is already clear.
        let mut first_chunks = VecDeque::new();
        if !is_partial {
            let mut prefix = Vec::with_capacity(DOWNLOAD_PREFIX_LIMIT);
            let mut buffered_bytes = 0u64;
            loop {
                let chunk = tokio::select! {
                    biased;
                    _ = rx.recv() => return,
                    chunk = res.chunk() => chunk,
                };
                let eof = match chunk {
                    Ok(Some(bytes)) if bytes.is_empty() => continue,
                    Ok(Some(bytes)) => {
                        let Some(next) = checked_download_progress(
                            buffered_bytes,
                            bytes.len() as u64,
                            total_bytes,
                        ) else {
                            engine.mark_failed(
                                &id,
                                "Download exceeded its declared or maximum size.",
                            );
                            return;
                        };
                        buffered_bytes = next;
                        let inspect = (DOWNLOAD_PREFIX_LIMIT - prefix.len()).min(bytes.len());
                        prefix.extend_from_slice(&bytes[..inspect]);
                        first_chunks.push_back(bytes);
                        false
                    }
                    Ok(None) if first_chunks.is_empty() => {
                        engine.mark_failed(
                            &id,
                            "The server returned an empty download. Try again or check the source.",
                        );
                        return;
                    }
                    Ok(None) => true,
                    Err(_) => {
                        engine.mark_failed(&id, DOWNLOAD_STREAM_ERROR);
                        return;
                    }
                };
                match sniff_download_prefix(&prefix, eof) {
                    DownloadPrefix::Manifest => {
                        engine.mark_failed(&id, DOWNLOAD_MANIFEST_ERROR);
                        return;
                    }
                    DownloadPrefix::WebPage => {
                        engine.mark_failed(&id, DOWNLOAD_WEB_PAGE_ERROR);
                        return;
                    }
                    DownloadPrefix::Clear => break,
                    DownloadPrefix::NeedMore if prefix.len() < DOWNLOAD_PREFIX_LIMIT && !eof => {
                        continue
                    }
                    // Bounded sniffing cannot establish a format beyond this
                    // window; admission is not a positive media/rights verdict.
                    DownloadPrefix::NeedMore => break,
                }
            }
        }
        let Some(current_item) = engine.get(&id) else {
            return;
        };
        if current_item.status != DownloadStatus::Downloading
            || engine.checked_item_path(&current_item, false).is_err()
        {
            engine.mark_failed(&id, "Download folder ownership changed before writing.");
            return;
        }
        if !is_partial {
            existing_bytes = 0;
            // Invalidate first. After truncation the old tag must never describe new bytes,
            // including when the app exits between this step and the first new write.
            if remove_if_present(&validator_path).is_err() {
                engine.mark_failed(&id, "Could not reset the download resume record.");
                return;
            }
        }
        let mut file = match OpenOptions::new()
            .create(!is_partial)
            .write(true)
            .truncate(!is_partial)
            .open(&target_path)
        {
            Ok(f) => f,
            Err(e) => {
                engine.mark_failed(&id, download_storage_error(&e));
                return;
            }
        };

        if is_partial {
            if file.metadata().ok().map(|m| m.len()) != Some(existing_bytes)
                || file.seek(SeekFrom::Start(existing_bytes)).is_err()
            {
                engine.mark_failed(&id, "The partial file changed before resuming.");
                return;
            }
        } else if original_url.as_ref() == Some(res.url()) {
            // ETags are scoped to a single resource. Do not retain one from a redirected URL.
            if let Some(tag) = response_etag(&res) {
                if fs::write(&validator_path, tag).is_err() {
                    // A full download is still useful without resumable metadata.
                    let _ = remove_if_present(&validator_path);
                }
            }
        }

        let mut current_downloaded = existing_bytes;
        engine.update_progress(&id, current_downloaded, total_bytes, 0, None);
        let mut last_instant = Instant::now();
        let mut bytes_since_last = 0u64;

        loop {
            tokio::select! {
                biased;
                _ = rx.recv() => {
                    // Cancellation or Pause received
                    let _ = file.flush();
                    return;
                }
                chunk = async {
                    if let Some(bytes) = first_chunks.pop_front() {
                        Ok(Some(bytes))
                    } else {
                        res.chunk().await
                    }
                } => {
                    match chunk {
                        Ok(Some(bytes)) => {
                            let len = bytes.len() as u64;
                            let Some(next_downloaded) = checked_download_progress(current_downloaded, len, total_bytes) else {
                                engine.mark_transfer_failed(&id, &file, current_downloaded, total_bytes, "Download exceeded its declared or maximum size.");
                                return;
                            };
                            if let Err(e) = file.write_all(&bytes) {
                                engine.mark_transfer_failed(&id, &file, current_downloaded, total_bytes, download_storage_error(&e));
                                return;
                            }

                            current_downloaded = next_downloaded;
                            bytes_since_last += len;

                            if last_instant.elapsed() >= Duration::from_millis(500) {
                                let elapsed_secs = last_instant.elapsed().as_secs_f64();
                                let speed_bps = if elapsed_secs > 0.0 {
                                    (bytes_since_last as f64 / elapsed_secs) as u64
                                } else {
                                    0
                                };

                                let eta_seconds = if speed_bps > 0 && total_bytes > current_downloaded {
                                    Some((total_bytes - current_downloaded) / speed_bps)
                                } else {
                                    None
                                };

                                engine.update_progress(&id, current_downloaded, total_bytes, speed_bps, eta_seconds);

                                last_instant = Instant::now();
                                bytes_since_last = 0;
                            }
                        }
                        Ok(None) => {
                            // Report completion only after the writer has finished successfully.
                            if let Err(error) = file.flush() {
                                engine.mark_transfer_failed(&id, &file, current_downloaded, total_bytes, download_storage_error(&error));
                                return;
                            }
                            if total_bytes > 0 && current_downloaded != total_bytes {
                                engine.mark_transfer_failed(&id, &file, current_downloaded, total_bytes, "Download ended before its declared size.");
                                return;
                            }
                            engine.mark_completed(&id, &target_path_str, current_downloaded);
                            return;
                        }
                        Err(_) => {
                            let _ = file.flush();
                            engine.mark_transfer_failed(&id, &file, current_downloaded, total_bytes, DOWNLOAD_STREAM_ERROR);
                            return;
                        }
                    }
                }
            }
        }
    }

    fn note_unpersisted_failure(&self, id: &str, progress: Option<(u64, u64)>) {
        let mut items = self.items.lock().unwrap_or_else(|p| p.into_inner());
        if !download_ids_unique(&items) {
            return;
        }
        if let Some(item) = items.iter_mut().find(|item| item.id == id) {
            if matches!(
                item.status,
                DownloadStatus::Cancelled | DownloadStatus::Completed | DownloadStatus::Paused
            ) {
                return;
            }
            item.status = DownloadStatus::Failed;
            item.error_message =
                Some("Download state could not be saved. Check download storage and retry.".into());
            item.speed_bps = 0;
            item.eta_seconds = None;
            if let Some((actual, total)) = progress {
                item.downloaded_bytes = actual;
                item.total_bytes = total;
            }
        }
    }

    fn update_status(&self, id: &str, status: DownloadStatus, file_path: Option<String>) -> bool {
        match self.commit_items(|items| {
            let Some(item) = items.iter_mut().find(|item| item.id == id) else {
                return Ok((false, false));
            };
            if matches!(
                item.status,
                DownloadStatus::Cancelled | DownloadStatus::Completed
            ) || (item.status == DownloadStatus::Paused && status == DownloadStatus::Downloading)
            {
                return Ok((false, false));
            }
            item.status = status;
            if let Some(path) = file_path {
                item.file_path = Some(path);
            }
            Ok((true, true))
        }) {
            Ok(changed) => changed,
            Err(_) => {
                self.note_unpersisted_failure(id, None);
                false
            }
        }
    }

    fn update_progress(
        &self,
        id: &str,
        downloaded: u64,
        total: u64,
        speed_bps: u64,
        eta_seconds: Option<u64>,
    ) {
        let mut guard = match self.items.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if !download_ids_unique(&guard) {
            return;
        }
        if let Some(item) = guard.iter_mut().find(|i| i.id == id) {
            if item.status != DownloadStatus::Downloading {
                return;
            }
            item.downloaded_bytes = downloaded;
            item.total_bytes = total;
            item.speed_bps = speed_bps;
            item.eta_seconds = eta_seconds;
        }
    }

    fn mark_completed(&self, id: &str, file_path: &str, total_bytes: u64) {
        if self
            .commit_items(|items| {
                let Some(item) = items.iter_mut().find(|item| item.id == id) else {
                    return Ok(((), false));
                };
                if matches!(
                    item.status,
                    DownloadStatus::Cancelled | DownloadStatus::Completed | DownloadStatus::Paused
                ) {
                    return Ok(((), false));
                }
                item.status = DownloadStatus::Completed;
                item.file_path = Some(file_path.to_owned());
                item.downloaded_bytes = total_bytes;
                item.total_bytes = total_bytes;
                item.speed_bps = 0;
                item.eta_seconds = None;
                item.completed_at = Some(Self::now_secs());
                Ok(((), true))
            })
            .is_err()
        {
            self.note_unpersisted_failure(id, Some((total_bytes, total_bytes)));
        }
    }

    fn mark_transfer_failed(
        &self,
        id: &str,
        file: &fs::File,
        last_confirmed: u64,
        total: u64,
        error: &str,
    ) {
        // write_all may have written part of a chunk before returning an error.
        let actual_bytes = file
            .metadata()
            .map_or(last_confirmed, |metadata| metadata.len());
        self.fail_with_progress(id, error, Some((actual_bytes, total)));
    }

    fn mark_failed(&self, id: &str, error: &str) {
        self.fail_with_progress(id, error, None);
    }

    fn fail_with_progress(&self, id: &str, error: &str, progress: Option<(u64, u64)>) {
        if self
            .commit_items(|items| {
                let Some(item) = items.iter_mut().find(|item| item.id == id) else {
                    return Ok(((), false));
                };
                if matches!(
                    item.status,
                    DownloadStatus::Completed | DownloadStatus::Cancelled | DownloadStatus::Paused
                ) {
                    return Ok(((), false));
                }
                if let Some((actual, total)) = progress {
                    item.downloaded_bytes = actual;
                    item.total_bytes = total;
                }
                item.status = DownloadStatus::Failed;
                item.error_message = Some(safe_download_error(error).to_owned());
                item.speed_bps = 0;
                item.eta_seconds = None;
                Ok(((), true))
            })
            .is_err()
        {
            self.note_unpersisted_failure(id, progress);
        }
    }

    fn reconcile_offline_file(&self, observed: &DownloadItem) {
        let Some(dir) = self.data_dir.as_ref() else {
            return;
        };
        if self
            .commit_items(|items| {
                let Some(current) = items.iter_mut().find(|current| &**current == observed) else {
                    return Ok(((), false));
                };
                Self::restore_item(current, dir);
                Ok(((), current.status == DownloadStatus::Failed))
            })
            .is_err()
        {
            // A verified missing file is still not playable even if metadata
            // persistence fails; give a truthful in-memory failure receipt.
            let mut items = self.items.lock().unwrap_or_else(|p| p.into_inner());
            if !download_ids_unique(&items) {
                return;
            }
            if let Some(current) = items.iter_mut().find(|current| &**current == observed) {
                Self::restore_item(current, dir);
                if current.status == DownloadStatus::Failed {
                    current.error_message = Some(
                        "Saved download unavailable and state could not be saved. Check storage."
                            .into(),
                    );
                }
            }
        }
    }

    /// Serves downloaded files to the player via kstream://localhost/downloads/<id>/<file>.
    pub async fn serve(
        &self,
        method: &str,
        path: &str,
        origin: Option<&str>,
        ranges: &[&str],
    ) -> DownloadReply {
        let headers_cors = vec![
            (
                "Access-Control-Allow-Origin",
                origin.unwrap_or("*").to_string(),
            ),
            (
                "Access-Control-Allow-Methods",
                "GET, OPTIONS, HEAD".to_string(),
            ),
            ("Access-Control-Allow-Headers", "Range".to_string()),
            ("Access-Control-Max-Age", "600".to_string()),
        ];

        if method == "OPTIONS" {
            return DownloadReply {
                status: 204,
                headers: headers_cors,
                body: Vec::new(),
            };
        }

        if method != "GET" && method != "HEAD" {
            return DownloadReply {
                status: 405,
                headers: headers_cors,
                body: b"Method Not Allowed".to_vec(),
            };
        }

        if !self.inventory_known {
            return DownloadReply {
                status: 503,
                headers: headers_cors,
                body: b"Download storage recovery required".to_vec(),
            };
        }

        // Expected path: /downloads/<id>/<filename>
        let trimmed = path.trim_start_matches('/');
        let segments: Vec<&str> = trimmed.split('/').collect();
        if segments.len() < 3 || segments[0] != "downloads" {
            return DownloadReply {
                status: 404,
                headers: headers_cors,
                body: b"Not Found".to_vec(),
            };
        }

        let id = segments[1];
        let file_name = segments[2];

        if !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            || !file_name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
            || file_name.contains("..")
        {
            return DownloadReply {
                status: 403,
                headers: headers_cors,
                body: b"Forbidden".to_vec(),
            };
        }

        if segments.len() != 3 {
            return DownloadReply {
                status: 404,
                headers: headers_cors,
                body: b"Not Found".to_vec(),
            };
        }

        let item = match self.get(id) {
            Some(i) => i,
            None => {
                return DownloadReply {
                    status: 404,
                    headers: headers_cors,
                    body: b"Download Not Found".to_vec(),
                };
            }
        };

        if item.status != DownloadStatus::Completed {
            return DownloadReply {
                status: 404,
                headers: headers_cors,
                body: b"Download Not Complete".to_vec(),
            };
        }

        let file_path = match self.checked_item_path(&item, false) {
            Ok(path)
                if item.file_path.is_some()
                    && path.file_name().and_then(|name| name.to_str()) == Some(file_name) =>
            {
                path
            }
            _ => {
                return DownloadReply {
                    status: 403,
                    headers: headers_cors,
                    body: b"Download path not verified".to_vec(),
                }
            }
        };

        let mut file = match fs::File::open(&file_path) {
            Ok(file) => file,
            Err(error) => {
                if error.kind() == std::io::ErrorKind::NotFound
                    && file_path
                        .parent()
                        .is_some_and(|directory| fs::read_dir(directory).is_ok())
                {
                    // A readable item directory confirms absence of this file. If the directory
                    // itself is unavailable, leave metadata alone rather than assume deletion.
                    self.reconcile_offline_file(&item);
                }
                return DownloadReply {
                    status: if error.kind() == std::io::ErrorKind::NotFound {
                        404
                    } else {
                        500
                    },
                    headers: headers_cors,
                    body: b"File Not Available".to_vec(),
                };
            }
        };
        let file_len = match file.metadata() {
            Ok(metadata) if metadata.is_file() => metadata.len(),
            _ => {
                return DownloadReply {
                    status: 500,
                    headers: headers_cors,
                    body: b"Read Error".to_vec(),
                };
            }
        };

        if file_len == 0 || file_len != item.downloaded_bytes {
            self.reconcile_offline_file(&item);
            return DownloadReply {
                status: 404,
                headers: headers_cors,
                body: b"Download Incomplete".to_vec(),
            };
        }

        let mime = if file_name.ends_with(".mp4") {
            "video/mp4"
        } else if file_name.ends_with(".mkv") {
            "video/x-matroska"
        } else if file_name.ends_with(".ts") {
            "video/mp2t"
        } else if file_name.ends_with(".mp3") {
            "audio/mpeg"
        } else if file_name.ends_with(".m4a") {
            "audio/mp4"
        } else if item.extension == "wav" {
            "audio/wav"
        } else {
            "application/octet-stream"
        };

        let mut res_headers = headers_cors;
        res_headers.push(("Content-Type", mime.to_string()));
        res_headers.push(("Accept-Ranges", "bytes".to_string()));

        // HEAD must not allocate the movie. The Range modifier applies to GET only.
        if method == "HEAD" {
            res_headers.push(("Content-Length", file_len.to_string()));
            return DownloadReply {
                status: 200,
                headers: res_headers,
                body: Vec::new(),
            };
        }

        if !ranges.is_empty() {
            let range = (ranges.len() == 1)
                .then(|| offline_byte_range(ranges[0], file_len))
                .flatten();
            let Some((start, end)) = range else {
                res_headers.push(("Content-Range", format!("bytes */{file_len}")));
                res_headers.push(("Content-Length", "0".to_string()));
                return DownloadReply {
                    status: 416,
                    headers: res_headers,
                    body: Vec::new(),
                };
            };
            let length = end - start + 1;
            let mut body = vec![0; length as usize];
            if file
                .seek(SeekFrom::Start(start))
                .and_then(|_| file.read_exact(&mut body))
                .is_err()
            {
                return DownloadReply {
                    status: 500,
                    headers: res_headers,
                    body: b"Could Not Read Download Segment".to_vec(),
                };
            }
            res_headers.push(("Content-Range", format!("bytes {start}-{end}/{file_len}")));
            res_headers.push(("Content-Length", length.to_string()));
            return DownloadReply {
                status: 206,
                headers: res_headers,
                body,
            };
        }

        // The Tauri custom scheme requires an owned response body. Preserve full GET
        // compatibility; HEAD and Range use bounded reads without materializing the whole file.
        let mut body = Vec::new();
        if file.read_to_end(&mut body).is_err() {
            return DownloadReply {
                status: 500,
                headers: res_headers,
                body: b"Read Error".to_vec(),
            };
        }
        res_headers.push(("Content-Length", body.len().to_string()));
        DownloadReply {
            status: 200,
            headers: res_headers,
            body,
        }
    }
}

#[cfg(feature = "desktop")]
pub fn into_response(reply: DownloadReply) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder().status(reply.status);
    for (name, val) in reply.headers {
        builder = builder.header(name, val);
    }
    builder.body(reply.body).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_resume_content_range_start_length_and_total() {
        assert_eq!(
            validate_content_range("bytes 10-19/100", 10, Some(10)),
            Some(100)
        );
        assert_eq!(validate_content_range("bytes 9-19/100", 10, Some(11)), None);
        assert_eq!(validate_content_range("bytes 10-19/100", 10, Some(9)), None);
        assert_eq!(validate_content_range("bytes 10-19/*", 10, Some(10)), None);
        assert_eq!(validate_content_range("bytes 10-9/100", 10, None), None);
    }

    #[test]
    fn bounds_cumulative_download_progress() {
        assert_eq!(checked_download_progress(8, 2, 10), Some(10));
        assert_eq!(checked_download_progress(8, 3, 10), None);
        assert_eq!(
            checked_download_progress(MAX_DOWNLOAD_SIZE_BYTES, 1, 0),
            None
        );
        assert_eq!(checked_download_progress(u64::MAX, 1, 0), None);
    }

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let mut buf = [0u8; 4];
            let _ = getrandom::fill(&mut buf);
            let rand_val = u32::from_le_bytes(buf);
            let path = std::env::temp_dir().join(format!("kinora-dl-test-{}-{}", name, rand_val));
            let _ = fs::create_dir_all(&path);
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn download_admission_refuses_non_file_extensions_before_queueing() {
        let temp = TempDir::new("unsafe-extension");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        for ext in [
            "mp4/../../authored",
            "mp4\\outside",
            "../",
            "mp4:alternate",
            "abcdefghijklmnopq",
        ] {
            assert!(engine
                .queue_download(
                    "https://example.com/fixture",
                    "Authored",
                    "movie",
                    ext,
                    None
                )
                .is_err());
        }
        assert!(engine.list().is_empty());
        let valid = engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                ".WAV",
                None,
            )
            .unwrap();
        assert_eq!(valid.extension, "wav");
    }

    #[tokio::test]
    async fn download_offline_serving_refuses_unowned_persisted_path_and_wrong_route() {
        let temp = TempDir::new("foreign-offline");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let outside = temp.path().join("authored-outside.txt");
        fs::write(&outside, b"private authored fixture").unwrap();
        engine.mark_completed(&item.id, &outside.to_string_lossy(), 24);
        drop(engine);
        let restored = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let route = format!("/downloads/{}/video.mp4", item.id);
        let reply = restored.serve("GET", &route, None, &[]).await;
        assert!(matches!(reply.status, 403 | 404));
        assert!(!reply
            .body
            .windows(24)
            .any(|bytes| bytes == b"private authored fixture"));
        assert_eq!(fs::read(&outside).unwrap(), b"private authored fixture");

        let valid = restored
            .queue_download("https://example.com/fixture", "Owned", "movie", "mp4", None)
            .unwrap();
        let dir = temp.path().join("downloads").join(&valid.id);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("video.mp4");
        fs::write(&file, b"owned bytes").unwrap();
        restored.mark_completed(&valid.id, &file.to_string_lossy(), 11);
        assert_eq!(
            restored
                .serve(
                    "GET",
                    &format!("/downloads/{}/video.mp4", valid.id),
                    None,
                    &[]
                )
                .await
                .body,
            b"owned bytes"
        );
        for route in [
            format!("/downloads/{}/video.wav", valid.id),
            format!("/downloads/{}/video.mp4/extra", valid.id),
        ] {
            let reply = restored.serve("GET", &route, None, &[]).await;
            assert!(matches!(reply.status, 403 | 404));
        }
    }

    #[tokio::test]
    async fn download_cleanup_refuses_forged_persisted_path_without_touching_foreign_fixture() {
        let temp = TempDir::new("foreign-delete");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let outside = temp.path().join("authored-keep.txt");
        fs::write(&outside, b"outside bytes").unwrap();
        engine.mark_completed(&item.id, &outside.to_string_lossy(), 13);
        drop(engine);
        let restored = DownloadEngine::new(Some(temp.path().to_path_buf()));
        assert!(restored.delete_download(&item.id).await.is_err());
        assert_eq!(fs::read(&outside).unwrap(), b"outside bytes");
        assert!(restored.get(&item.id).is_some());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn download_cleanup_refuses_symlinked_item_directory_without_touching_foreign_fixture() {
        let temp = TempDir::new("symlink-delete");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let outside = temp.path().join("authored-outside");
        fs::create_dir(&outside).unwrap();
        let outside_media = outside.join("video.wav");
        fs::write(&outside_media, b"outside bytes").unwrap();
        fs::write(outside.join(RESUME_VALIDATOR_FILE), b"authored marker").unwrap();
        let item_dir = temp.path().join("downloads").join(&item.id);
        std::os::unix::fs::symlink(&outside, &item_dir).unwrap();
        engine.mark_completed(&item.id, &item_dir.join("video.wav").to_string_lossy(), 13);
        assert!(matches!(
            engine
                .serve(
                    "GET",
                    &format!("/downloads/{}/video.wav", item.id),
                    None,
                    &[]
                )
                .await
                .status,
            403 | 404
        ));
        assert!(engine.delete_download(&item.id).await.is_err());
        assert_eq!(fs::read(&outside_media).unwrap(), b"outside bytes");
        assert_eq!(
            fs::read(outside.join(RESUME_VALIDATOR_FILE)).unwrap(),
            b"authored marker"
        );
        assert!(fs::symlink_metadata(&item_dir)
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn download_queue_refuses_unwritable_metadata_without_false_admission() {
        let temp = TempDir::new("unwritable-admission");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let downloads = temp.path().join("downloads");
        fs::write(&downloads, b"authored blocker").unwrap();
        assert!(engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert!(engine.list().is_empty());
        assert_eq!(fs::read(&downloads).unwrap(), b"authored blocker");
    }

    #[tokio::test]
    async fn download_delete_refuses_unavailable_metadata_before_removing_saved_bytes() {
        let temp = TempDir::new("unwritable-delete");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let downloads = temp.path().join("downloads");
        let item_dir = downloads.join(&item.id);
        fs::create_dir(&item_dir).unwrap();
        let file = item_dir.join("video.wav");
        fs::write(&file, b"owned bytes").unwrap();
        engine.mark_completed(&item.id, &file.to_string_lossy(), 11);
        let previous = engine.get(&item.id).unwrap();
        let saved = downloads.join(DOWNLOADS_FILE);
        let moved = downloads.join("authored-prior.json");
        fs::rename(&saved, &moved).unwrap();
        let prior_bytes = fs::read(&moved).unwrap();
        fs::create_dir(&saved).unwrap();
        assert!(engine.delete_download(&item.id).await.is_err());
        assert_eq!(engine.get(&item.id), Some(previous));
        assert_eq!(fs::read(&file).unwrap(), b"owned bytes");
        assert_eq!(fs::read(&moved).unwrap(), prior_bytes);
        assert!(saved.is_dir());
    }

    #[test]
    fn item_creation_persistence_and_listing() {
        let temp = TempDir::new("persist");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));

        let item = engine
            .queue_download(
                "http://example.com/movie.mp4",
                "Blade Runner 2049",
                "movie",
                "mp4",
                Some("http://example.com/poster.jpg".to_string()),
            )
            .expect("start_download failed");

        assert_eq!(item.title, "Blade Runner 2049");
        assert_eq!(item.status, DownloadStatus::Queued);
        assert_eq!(item.extension, "mp4");

        let list = engine.list();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, item.id);

        // Verify surviving new engine instance
        let engine2 = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let list2 = engine2.list();
        assert_eq!(list2.len(), 1);
        assert_eq!(list2[0].title, "Blade Runner 2049");
    }

    #[test]
    fn concurrent_persistence_writes_snapshot_latest_download_state() {
        use std::sync::mpsc;
        use std::time::Duration;

        let temp = TempDir::new("persist-race");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "http://example.com/video.mp4",
                "Video",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let commit = engine.persist_lock.lock().unwrap();
        let worker_engine = Arc::clone(&engine);
        let (started_tx, started_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            worker_engine.persist().unwrap();
            done_tx.send(()).unwrap();
        });
        started_rx.recv().unwrap();
        assert!(done_rx.recv_timeout(Duration::from_millis(20)).is_err());
        engine
            .items
            .lock()
            .unwrap()
            .iter_mut()
            .find(|entry| entry.id == item.id)
            .unwrap()
            .status = DownloadStatus::Paused;
        drop(commit);
        done_rx.recv_timeout(Duration::from_secs(1)).unwrap();
        worker.join().unwrap();

        let saved: Vec<DownloadItem> = serde_json::from_slice(
            &fs::read(temp.path().join("downloads").join(DOWNLOADS_FILE)).unwrap(),
        )
        .unwrap();
        assert_eq!(saved[0].status, DownloadStatus::Paused);
    }

    #[tokio::test]
    async fn pause_and_cancel_state_transitions() {
        let temp = TempDir::new("lifecycle");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));

        let item = engine
            .queue_download(
                "http://example.com/ep1.mkv",
                "Severance S01E01",
                "episode",
                "mkv",
                None,
            )
            .unwrap();

        let paused = engine.pause_download(&item.id).await.unwrap();
        assert_eq!(paused.status, DownloadStatus::Paused);

        let (resumed, start_worker) = engine.queue_resume(&item.id).unwrap();
        assert_eq!(resumed.status, DownloadStatus::Downloading);
        assert!(start_worker);
        let (_, duplicate_worker) = engine.queue_resume(&item.id).unwrap();
        assert!(!duplicate_worker);

        engine.cancel_download(&item.id).await.unwrap();
        engine.mark_failed(&item.id, "Late network failure.");
        let cancelled = engine.get(&item.id).unwrap();
        assert_eq!(cancelled.status, DownloadStatus::Cancelled);
        engine.mark_completed(&item.id, "/tmp/late-completion", 1);
        engine.update_progress(&item.id, 1, 1, 1, None);
        let still_cancelled = engine.get(&item.id).unwrap();
        assert_eq!(still_cancelled.status, DownloadStatus::Cancelled);
        assert_eq!(still_cancelled.downloaded_bytes, 0);
    }

    #[tokio::test]
    async fn delete_removes_item_and_filesystem_content() {
        let temp = TempDir::new("delete");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));

        let item = engine
            .queue_download(
                "http://example.com/song.mp3",
                "Ambient Theme",
                "audio",
                "mp3",
                None,
            )
            .unwrap();

        assert_eq!(engine.list().len(), 1);
        engine.delete_download(&item.id).await.unwrap();
        assert_eq!(engine.list().len(), 0);
    }

    #[tokio::test]
    async fn failed_download_file_deletion_keeps_metadata_and_reports_error() {
        let temp = TempDir::new("delete-failure");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "http://example.com/video.mp4",
                "Video",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let path = engine
            .data_dir
            .as_ref()
            .unwrap()
            .join(&item.id)
            .join("video.mp4");
        fs::create_dir_all(&path).unwrap();
        engine
            .items
            .lock()
            .unwrap()
            .iter_mut()
            .find(|entry| entry.id == item.id)
            .unwrap()
            .file_path = Some(path.to_string_lossy().into_owned());

        assert!(engine.delete_download(&item.id).await.is_err());
        assert!(engine.get(&item.id).is_some());
        assert_eq!(
            engine.get(&item.id).unwrap().status,
            DownloadStatus::Cancelled
        );
    }

    async fn read_request(stream: &mut tokio::net::TcpStream) -> String {
        use tokio::io::AsyncReadExt;

        let mut request = Vec::new();
        let mut bytes = [0; 1024];
        while !request.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut bytes).await.unwrap();
            assert!(n > 0, "client disconnected before sending request");
            request.extend_from_slice(&bytes[..n]);
        }
        String::from_utf8(request).unwrap()
    }

    async fn fixture_listener() -> (tokio::net::TcpListener, String) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        (listener, format!("http://{address}/video.mp4"))
    }

    fn loopback_engine(temp: &TempDir) -> Arc<DownloadEngine> {
        DownloadEngine::new_with_policy(
            Some(temp.path().to_path_buf()),
            Policy {
                allow_loopback: true,
                ..Policy::default()
            },
        )
    }

    #[tokio::test]
    async fn delete_interrupts_header_wait_and_does_not_leave_a_directory() {
        use tokio::io::AsyncReadExt;

        let temp = TempDir::new("pending-headers");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = engine
            .start_download(&url, "Video", "movie", "mp4", None)
            .await
            .unwrap();

        let (mut stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(read_request(&mut stream)
            .await
            .starts_with("GET /video.mp4"));

        // No response headers are sent. Deletion must not wait for the HTTP timeout.
        tokio::time::timeout(Duration::from_secs(2), engine.delete_download(&item.id))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(2), stream.read(&mut [0]))
                .await
                .unwrap()
                .unwrap(),
            0
        );
        assert!(engine.get(&item.id).is_none());
        assert!(!temp.path().join("downloads").join(&item.id).exists());
    }

    #[tokio::test]
    async fn cancel_waits_for_writer_shutdown_even_if_first_caller_was_dropped() {
        use tokio::sync::oneshot;

        let temp = TempDir::new("no-write-after-cancel");
        let engine = DownloadEngine::new(Some(temp.path().into()));
        let item = engine
            .queue_download(
                "http://example.com/video.mp4",
                "Video",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let directory = temp.path().join("downloads").join(&item.id);
        fs::create_dir_all(&directory).unwrap();
        let target = directory.join("video.mp4");
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&target)
            .unwrap();
        engine.update_status(
            &item.id,
            DownloadStatus::Downloading,
            Some(target.to_string_lossy().into()),
        );
        let (cancel, mut cancelled) = broadcast::channel(1);
        let (done_tx, done) = watch::channel(false);
        let (signal, stopped) = oneshot::channel();
        let (release, start_drop) = oneshot::channel();
        engine
            .workers
            .lock()
            .unwrap()
            .insert(item.id.clone(), DownloadWorker { cancel, done });
        let worker = tokio::spawn(async move {
            cancelled.recv().await.unwrap();
            signal.send(()).unwrap();
            start_drop.await.unwrap();
            file.write_all(b"last in-flight chunk").unwrap();
            drop(file);
            done_tx.send(true).unwrap();
        });

        {
            let first_cancel = engine.cancel_download(&item.id);
            tokio::pin!(first_cancel);
            tokio::select! {
                _ = &mut first_cancel => panic!("file cleanup started while its writer was active"),
                signal = stopped => signal.unwrap(),
            };
        }
        assert!(target.exists());
        assert!(engine.workers.lock().unwrap().contains_key(&item.id));

        let retry = engine.cancel_download(&item.id);
        tokio::pin!(retry);
        assert!(tokio::time::timeout(Duration::from_millis(20), &mut retry)
            .await
            .is_err());
        assert!(target.exists());
        release.send(()).unwrap();
        tokio::time::timeout(Duration::from_secs(2), &mut retry)
            .await
            .unwrap()
            .unwrap();
        worker.await.unwrap();
        assert!(!target.exists());
        assert_eq!(
            engine.get(&item.id).unwrap().status,
            DownloadStatus::Cancelled
        );
    }

    #[tokio::test]
    async fn rapid_pause_and_two_resumes_only_start_one_replacement_writer() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let temp = TempDir::new("rapid-resume");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = engine
            .start_download(&url, "Video", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut first, _) = listener.accept().await.unwrap();
        read_request(&mut first).await;

        let results = tokio::time::timeout(Duration::from_secs(2), async {
            tokio::join!(
                engine.pause_download(&item.id),
                engine.resume_download(&item.id),
                engine.resume_download(&item.id)
            )
        })
        .await
        .unwrap();
        assert_eq!(results.0.unwrap().status, DownloadStatus::Paused);
        assert_eq!(results.1.unwrap().status, DownloadStatus::Downloading);
        assert_eq!(results.2.unwrap().status, DownloadStatus::Downloading);
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(2), first.read(&mut [0]))
                .await
                .unwrap()
                .unwrap(),
            0
        );

        let (mut next, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut next).await;
        assert!(
            tokio::time::timeout(Duration::from_millis(40), listener.accept())
                .await
                .is_err()
        );
        next.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nvideo")
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let updated = engine.get(&item.id).unwrap();
                if updated.status == DownloadStatus::Completed {
                    assert_eq!(updated.downloaded_bytes, 5);
                    assert_eq!(fs::read(updated.file_path.unwrap()).unwrap(), b"video");
                    break;
                }
                assert_ne!(updated.status, DownloadStatus::Failed);
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
    }

    async fn wait_for_item(
        engine: &DownloadEngine,
        id: &str,
        condition: impl Fn(&DownloadItem) -> bool,
    ) -> DownloadItem {
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let item = engine.get(id).unwrap();
                assert_ne!(
                    item.status,
                    DownloadStatus::Failed,
                    "{:?}",
                    item.error_message
                );
                if condition(&item) {
                    break item;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap()
    }

    async fn partial_fixture(
        engine: &Arc<DownloadEngine>,
        listener: &tokio::net::TcpListener,
        url: &str,
        tag: &str,
    ) -> DownloadItem {
        use tokio::io::AsyncWriteExt;

        let started = engine
            .start_download(url, "Video", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut stream).await;
        stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: 6\r\nETag: {tag}\r\nConnection: close\r\n\r\nabc").as_bytes()).await.unwrap();
        wait_for_item(engine, &started.id, |item| {
            item.file_path
                .as_ref()
                .and_then(|path| fs::metadata(path).ok())
                .is_some_and(|m| m.len() == 3)
        })
        .await;
        let paused = engine.pause_download(&started.id).await.unwrap();
        assert_eq!(paused.downloaded_bytes, 3);
        paused
    }

    #[tokio::test]
    async fn validated_range_keeps_saved_bytes_after_app_restart() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("resume-restart");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = partial_fixture(&engine, &listener, &url, "\"stable\"").await;
        drop(engine);

        let restored = loopback_engine(&temp);
        assert_eq!(
            restored.get(&item.id).unwrap().status,
            DownloadStatus::Paused
        );
        restored.resume_download(&item.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut response).await.to_ascii_lowercase();
        assert!(request.contains("range: bytes=3-\r\n"));
        assert!(request.contains("if-range: \"stable\"\r\n"));
        response.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"stable\"\r\nConnection: close\r\n\r\ndef").await.unwrap();

        let completed = wait_for_item(&restored, &item.id, |item| {
            item.status == DownloadStatus::Completed
        })
        .await;
        assert_eq!(fs::read(completed.file_path.unwrap()).unwrap(), b"abcdef");
        assert_eq!(completed.downloaded_bytes, 6);
        restored.delete_download(&item.id).await.unwrap();
        assert!(!temp.path().join("downloads").join(&item.id).exists());
    }

    #[tokio::test]
    async fn cancelled_cleanup_is_fenced_across_restart_and_explicit_retry() {
        let temp = TempDir::new("cancel-cleanup-restart");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = partial_fixture(&engine, &listener, &url, "\"stable\"").await;
        let file = PathBuf::from(item.file_path.as_ref().unwrap());
        let validator = file.parent().unwrap().join(RESUME_VALIDATOR_FILE);
        fs::remove_file(&validator).unwrap();
        // Authored deterministic cleanup refusal, not a real disk failure.
        fs::create_dir(&validator).unwrap();
        let sentinel = validator.join("keep");
        fs::write(&sentinel, b"unrelated fixture").unwrap();
        assert!(engine.cancel_download(&item.id).await.is_err());
        let pending = engine.get(&item.id).unwrap();
        assert_eq!(pending.status, DownloadStatus::Cancelled);
        assert_eq!(
            pending.error_message.as_deref(),
            Some(DOWNLOAD_CANCEL_CLEANUP_PENDING)
        );
        assert_eq!(fs::read(&file).unwrap(), b"abc");
        drop(engine);
        let restored = loopback_engine(&temp);
        assert_eq!(restored.list_checked().unwrap()[0], pending);
        assert!(restored.resume_download(&item.id).await.is_err());
        assert!(restored.queue_resume(&item.id).is_err());
        assert!(restored.workers.lock().unwrap().is_empty());
        assert_eq!(fs::read(&sentinel).unwrap(), b"unrelated fixture");
        fs::remove_file(&sentinel).unwrap();
        fs::remove_dir(&validator).unwrap();
        restored.cancel_download(&item.id).await.unwrap();
        let cancelled = restored.get(&item.id).unwrap();
        assert_eq!(cancelled.status, DownloadStatus::Cancelled);
        assert_eq!(cancelled.downloaded_bytes, 0);
        assert_eq!(cancelled.total_bytes, 0);
        assert!(cancelled.file_path.is_none());
        assert!(cancelled.error_message.is_none());
        assert!(!file.exists());
        assert!(!validator.exists());
        assert!(!file.parent().unwrap().exists());
        drop(restored);
        assert_eq!(loopback_engine(&temp).list_checked().unwrap()[0], cancelled);
    }

    #[tokio::test]
    async fn cancel_folder_cleanup_refuses_unknown_contents_and_retries_after_restart() {
        let temp = TempDir::new("cancel-folder-cleanup");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = partial_fixture(&engine, &listener, &url, "\"stable\"").await;
        let file = PathBuf::from(item.file_path.as_ref().unwrap());
        let parent = file.parent().unwrap();
        let validator = parent.join(RESUME_VALIDATOR_FILE);
        let unknown = parent.join("authored-do-not-delete.txt");
        fs::write(&unknown, b"unrelated user file").unwrap();
        assert!(file.is_file());
        assert!(validator.is_file());
        assert!(engine.cancel_download(&item.id).await.is_err());
        let pending = engine.get(&item.id).unwrap();
        assert_eq!(pending.status, DownloadStatus::Cancelled);
        assert_eq!(
            pending.error_message.as_deref(),
            Some(DOWNLOAD_CANCEL_CLEANUP_PENDING)
        );
        assert_eq!(fs::read(&unknown).unwrap(), b"unrelated user file");
        assert!(!file.exists());
        assert!(!validator.exists());
        assert!(parent.is_dir());
        drop(engine);

        let restored = loopback_engine(&temp);
        assert_eq!(restored.list_checked().unwrap()[0], pending);
        assert!(restored.resume_download(&item.id).await.is_err());
        assert!(restored.cancel_download(&item.id).await.is_err());
        assert_eq!(fs::read(&unknown).unwrap(), b"unrelated user file");
        // Only the authored fixture owner removes the unrelated file.
        fs::remove_file(&unknown).unwrap();
        restored.cancel_download(&item.id).await.unwrap();
        let cancelled = restored.get(&item.id).unwrap();
        assert_eq!(cancelled.status, DownloadStatus::Cancelled);
        assert_eq!(cancelled.downloaded_bytes, 0);
        assert_eq!(cancelled.total_bytes, 0);
        assert!(cancelled.file_path.is_none());
        assert!(cancelled.error_message.is_none());
        assert!(!parent.exists());
        drop(restored);
        let restarted = loopback_engine(&temp);
        assert_eq!(restarted.list_checked().unwrap()[0], cancelled);
        assert!(restarted.resume_download(&item.id).await.is_err());
        assert!(!parent.exists());
    }

    #[tokio::test]
    async fn known_low_space_refuses_range_without_discarding_partial_then_recovers() {
        use tokio::io::AsyncWriteExt;
        let temp = TempDir::new("known-low-space");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = partial_fixture(&engine, &listener, &url, "\"stable\"").await;
        let file = PathBuf::from(item.file_path.as_ref().unwrap());
        let validator = file.parent().unwrap().join(RESUME_VALIDATOR_FILE);
        let tag = fs::read(&validator).unwrap();
        drop(engine);
        let mut restored = loopback_engine(&temp);
        // Inject only the bounded capacity reading into the real native worker.
        // Native HTTP, owner path, persisted state and actual bytes are real.
        Arc::get_mut(&mut restored).unwrap().capacity_query = |_| (100, 2);
        restored.resume_download(&item.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut response).await.to_ascii_lowercase();
        assert!(request.contains("range: bytes=3-\r\n"));
        assert!(request.contains("if-range: \"stable\"\r\n"));
        response.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"stable\"\r\nConnection: close\r\n\r\ndef").await.unwrap();
        let refused = wait_for_failed_download(&restored, &item.id).await;
        assert_eq!(
            refused.error_message.as_deref(),
            Some(DOWNLOAD_SPACE_INSUFFICIENT)
        );
        assert_eq!(fs::read(&file).unwrap(), b"abc");
        assert_eq!(fs::read(&validator).unwrap(), tag);
        drop(restored);
        let recovered = loopback_engine(&temp);
        recovered.resume_download(&item.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut response).await.to_ascii_lowercase();
        assert!(request.contains("range: bytes=3-\r\n"));
        assert!(request.contains("if-range: \"stable\"\r\n"));
        response.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"stable\"\r\nConnection: close\r\n\r\ndef").await.unwrap();
        let completed = wait_for_item(&recovered, &item.id, |i| {
            i.status == DownloadStatus::Completed
        })
        .await;
        assert_eq!(completed.downloaded_bytes, 6);
        assert_eq!(fs::read(&file).unwrap(), b"abcdef");
    }

    #[tokio::test]
    async fn changed_range_response_restarts_without_mixing_versions() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("resume-changed");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = partial_fixture(&engine, &listener, &url, "\"old\"").await;
        engine.resume_download(&item.id).await.unwrap();
        let (mut partial, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(read_request(&mut partial)
            .await
            .to_ascii_lowercase()
            .contains("if-range: \"old\"\r\n"));
        partial.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"new\"\r\nConnection: close\r\n\r\nxyz").await.unwrap();

        let (mut full, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut full).await.to_ascii_lowercase();
        assert!(!request.contains("range:"));
        assert_eq!(fs::read(item.file_path.unwrap()).unwrap(), b"abc");
        full.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nETag: \"new\"\r\nConnection: close\r\n\r\nnewxyz").await.unwrap();

        let completed = wait_for_item(&engine, &item.id, |item| {
            item.status == DownloadStatus::Completed
        })
        .await;
        assert_eq!(fs::read(completed.file_path.unwrap()).unwrap(), b"newxyz");
    }

    #[tokio::test]
    async fn weak_validator_uses_full_request_without_appending() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("resume-weak");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = partial_fixture(&engine, &listener, &url, "W/\"weak\"").await;
        engine.resume_download(&item.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(!read_request(&mut response)
            .await
            .to_ascii_lowercase()
            .contains("range:"));
        response
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nuvwxyz")
            .await
            .unwrap();
        let completed = wait_for_item(&engine, &item.id, |item| {
            item.status == DownloadStatus::Completed
        })
        .await;
        assert_eq!(fs::read(completed.file_path.unwrap()).unwrap(), b"uvwxyz");
    }

    #[test]
    fn restart_reports_actual_partial_bytes_instead_of_stale_saved_progress() {
        let temp = TempDir::new("restart-after-stop");
        let engine = DownloadEngine::new(Some(temp.path().into()));
        let item = engine
            .queue_download(
                "https://example.com/video.mp4",
                "Video",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let own = temp.path().join("downloads").join(&item.id);
        fs::create_dir_all(&own).unwrap();
        let file = own.join("video.mp4");
        fs::write(&file, b"already written bytes").unwrap();
        engine.update_status(
            &item.id,
            DownloadStatus::Downloading,
            Some(file.to_string_lossy().into()),
        );
        assert_eq!(engine.get(&item.id).unwrap().downloaded_bytes, 0);
        drop(engine);

        let restored = DownloadEngine::new(Some(temp.path().into()))
            .get(&item.id)
            .unwrap();
        assert_eq!(restored.status, DownloadStatus::Paused);
        assert_eq!(
            restored.downloaded_bytes,
            b"already written bytes".len() as u64
        );
        assert_eq!(restored.speed_bps, 0);
        assert_eq!(restored.eta_seconds, None);
    }

    #[test]
    fn restart_retries_missing_owned_media_but_keeps_intact_downloads() {
        let temp = TempDir::new("restart-unavailable-media");
        let engine = DownloadEngine::new(Some(temp.path().into()));
        let make_completed = |title, content: &[u8]| {
            let item = engine
                .queue_download("https://example.com/video.mp4", title, "movie", "mp4", None)
                .unwrap();
            let own = temp.path().join("downloads").join(&item.id);
            fs::create_dir_all(&own).unwrap();
            let file = own.join("video.mp4");
            fs::write(&file, content).unwrap();
            engine.mark_completed(&item.id, &file.to_string_lossy(), content.len() as u64);
            (item.id, file)
        };
        let (missing, missing_file) = make_completed("Missing", b"was here");
        let (truncated, truncated_file) = make_completed("Truncated", b"was longer");
        let (intact, intact_file) = make_completed("Intact", b"still here");
        fs::remove_file(missing_file).unwrap();
        fs::write(&truncated_file, b"was").unwrap();
        drop(engine);

        let restored = DownloadEngine::new(Some(temp.path().into()));
        assert_eq!(
            restored.get(&missing).unwrap().status,
            DownloadStatus::Failed
        );
        assert_eq!(restored.get(&missing).unwrap().downloaded_bytes, 0);
        assert_eq!(
            restored.get(&truncated).unwrap().status,
            DownloadStatus::Failed
        );
        assert_eq!(restored.get(&truncated).unwrap().downloaded_bytes, 3);
        assert!(restored.get(&truncated).unwrap().file_path.is_none());
        assert_eq!(
            restored.get(&intact).unwrap().status,
            DownloadStatus::Completed
        );
        assert_eq!(fs::read(intact_file).unwrap(), b"still here");
        assert_eq!(fs::read(truncated_file).unwrap(), b"was");
    }

    #[test]
    fn media_deadlines_allow_large_transfers_but_not_indefinite_stalls() {
        let playlist_policy = Policy::default();
        let download_policy = media_download_policy();
        assert_eq!(DOWNLOAD_HEADER_TIMEOUT, playlist_policy.total_timeout);
        assert!(download_policy.total_timeout > playlist_policy.total_timeout);
        assert!(download_policy.total_timeout < Duration::from_secs(25 * 60 * 60));
        assert_eq!(
            download_policy.read_timeout,
            Some(DOWNLOAD_BODY_IDLE_TIMEOUT)
        );
    }

    #[test]
    fn capacity_uses_only_the_existing_download_directory_without_disclosing_it() {
        let temp = TempDir::new("download-capacity");
        let engine = loopback_engine(&temp);
        let downloads = temp.path().join("downloads");
        assert_eq!(
            engine.storage_capacity(Some(|_: &Path| panic!(
                "missing target must not be queried"
            ))),
            DownloadStorageCapacity::Unavailable
        );
        assert!(!downloads.exists());

        fs::create_dir(&downloads).unwrap();
        let reading = engine.storage_capacity(Some(|path: &Path| {
            assert_eq!(path, downloads.as_path());
            (100, 0)
        }));
        assert_eq!(
            serde_json::to_value(reading).unwrap(),
            serde_json::json!({ "status": "available", "availableBytes": 0, "totalBytes": 100 })
        );
        assert_eq!(
            engine.storage_capacity(Some(|_: &Path| (0, 0))),
            DownloadStorageCapacity::Unavailable
        );
        assert_eq!(
            engine.storage_capacity(Some(|_: &Path| (100, 101))),
            DownloadStorageCapacity::Unavailable
        );
        assert_eq!(
            engine.storage_capacity(None::<fn(&Path) -> (u64, u64)>),
            DownloadStorageCapacity::Unsupported
        );
        fs::rename(&downloads, temp.path().join("unmounted")).unwrap();
        assert_eq!(
            engine.storage_capacity(Some(|_: &Path| panic!(
                "removed target must not be queried"
            ))),
            DownloadStorageCapacity::Unavailable
        );
        assert!(engine.list().is_empty());
        assert!(!downloads.exists());
    }

    #[tokio::test]
    async fn capacity_timeout_does_not_start_more_probes_until_the_driver_returns() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let temp = TempDir::new("blocked-capacity");
        let engine = loopback_engine(&temp);
        fs::create_dir(temp.path().join("downloads")).unwrap();
        let probes = Arc::new(AtomicUsize::new(0));
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let running = tokio::spawn({
            let engine = Arc::clone(&engine);
            let probes = Arc::clone(&probes);
            async move {
                engine
                    .read_storage_capacity(
                        Some(move |_: &Path| {
                            probes.fetch_add(1, Ordering::SeqCst);
                            started_tx.send(()).unwrap();
                            // Also bound the fixture's lifetime if an assertion fails.
                            let _ = release_rx.recv_timeout(Duration::from_secs(2));
                            (100, 40)
                        }),
                        Duration::from_millis(35),
                    )
                    .await
            }
        });
        tokio::time::timeout(Duration::from_secs(1), started_rx)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(running.await.unwrap(), DownloadStorageCapacity::Unavailable);

        for _ in 0..5 {
            let probes = Arc::clone(&probes);
            let repeated = engine
                .read_storage_capacity(
                    Some(move |_: &Path| {
                        probes.fetch_add(1, Ordering::SeqCst);
                        (100, 60)
                    }),
                    Duration::from_millis(100),
                )
                .await;
            assert_eq!(repeated, DownloadStorageCapacity::Unavailable);
        }
        assert_eq!(probes.load(Ordering::SeqCst), 1);

        let interactive = engine
            .read_interactive_storage_capacity(
                Some(|_: &Path| panic!("timed-out interactive wait must never start a query")),
                Duration::from_millis(35),
            )
            .await;
        assert_eq!(interactive, DownloadStorageCapacity::Unavailable);
        assert_eq!(engine.interactive_capacity_waiter.available_permits(), 1);
        assert_eq!(probes.load(Ordering::SeqCst), 1);

        release_tx.send(()).unwrap();
        let recovered = tokio::time::timeout(Duration::from_secs(1), async {
            loop {
                let capacity = engine
                    .read_storage_capacity(Some(|_: &Path| (100, 80)), Duration::from_millis(100))
                    .await;
                if matches!(capacity, DownloadStorageCapacity::Available { .. }) {
                    break capacity;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(
            recovered,
            DownloadStorageCapacity::Available {
                available_bytes: 80,
                total_bytes: 100,
            }
        );
    }

    #[tokio::test]
    async fn interactive_capacity_waits_once_for_current_background_probe() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let temp = TempDir::new("interactive-capacity");
        let engine = loopback_engine(&temp);
        fs::create_dir(temp.path().join("downloads")).unwrap();
        assert_eq!(
            engine
                .read_interactive_storage_capacity(
                    Some(|_: &Path| panic!("expired interactive deadline must never query")),
                    Duration::ZERO,
                )
                .await,
            DownloadStorageCapacity::Unavailable
        );
        let probes = Arc::new(AtomicUsize::new(0));
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let background = tokio::spawn({
            let engine = Arc::clone(&engine);
            let probes = Arc::clone(&probes);
            async move {
                engine
                    .read_storage_capacity(
                        Some(move |_: &Path| {
                            probes.fetch_add(1, Ordering::SeqCst);
                            started_tx.send(()).unwrap();
                            release_rx.recv_timeout(Duration::from_secs(2)).unwrap();
                            (100, 40)
                        }),
                        Duration::from_secs(2),
                    )
                    .await
            }
        });
        tokio::time::timeout(Duration::from_secs(1), started_rx)
            .await
            .unwrap()
            .unwrap();
        let interactive = tokio::spawn({
            let engine = Arc::clone(&engine);
            let probes = Arc::clone(&probes);
            async move {
                engine
                    .read_interactive_storage_capacity(
                        Some(move |_: &Path| {
                            probes.fetch_add(1, Ordering::SeqCst);
                            (100, 60)
                        }),
                        Duration::from_secs(1),
                    )
                    .await
            }
        });
        tokio::time::timeout(Duration::from_millis(500), async {
            while engine.interactive_capacity_waiter.available_permits() != 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        // Additional UI or background calls cannot queue a second worker.
        assert_eq!(
            engine
                .read_interactive_storage_capacity(
                    Some(|_: &Path| panic!("second interactive waiter must not start")),
                    Duration::from_secs(1),
                )
                .await,
            DownloadStorageCapacity::Unavailable
        );
        assert_eq!(
            engine
                .read_storage_capacity(
                    Some(|_: &Path| panic!("background probe must not wait or start")),
                    Duration::from_secs(1),
                )
                .await,
            DownloadStorageCapacity::Unavailable
        );
        assert_eq!(probes.load(Ordering::SeqCst), 1);
        release_tx.send(()).unwrap();
        assert_eq!(
            background.await.unwrap(),
            DownloadStorageCapacity::Available {
                available_bytes: 40,
                total_bytes: 100,
            }
        );
        assert_eq!(
            interactive.await.unwrap(),
            DownloadStorageCapacity::Available {
                available_bytes: 60,
                total_bytes: 100,
            }
        );
        assert_eq!(probes.load(Ordering::SeqCst), 2);
        assert_eq!(engine.interactive_capacity_waiter.available_permits(), 1);
    }

    async fn wait_for_failed_download(engine: &DownloadEngine, id: &str) -> DownloadItem {
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let item = engine.get(id).unwrap();
                assert_ne!(item.status, DownloadStatus::Completed);
                if item.status == DownloadStatus::Failed {
                    break item;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn cancel_preserves_a_completed_file_but_explicit_delete_removes_it() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("cancel-completed");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = engine
            .start_download(&url, "Video", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut response).await;
        response
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc")
            .await
            .unwrap();
        let completed = wait_for_item(&engine, &item.id, |item| {
            item.status == DownloadStatus::Completed
        })
        .await;
        let path = completed.file_path.as_ref().unwrap();

        let error = engine.cancel_download(&item.id).await.unwrap_err();
        assert!(error.message.contains("Use Delete"));
        assert_eq!(engine.get(&item.id), Some(completed.clone()));
        assert_eq!(fs::read(path).unwrap(), b"abc");

        engine.delete_download(&item.id).await.unwrap();
        assert!(engine.get(&item.id).is_none());
        assert!(!Path::new(path).exists());
    }

    #[tokio::test]
    async fn empty_success_fails_but_nonempty_unknown_length_retry_completes() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("download-empty");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = engine
            .start_download(&url, "Video", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut response).await;
        response.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n0\r\n\r\n").await.unwrap();

        let failed = wait_for_failed_download(&engine, &item.id).await;
        assert_eq!(failed.downloaded_bytes, 0);
        assert_eq!(failed.completed_at, None);
        assert!(failed.error_message.unwrap().contains("empty download"));

        engine.resume_download(&item.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut response).await.to_ascii_lowercase();
        assert!(!request.contains("range:"));
        response.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n3\r\nabc\r\n3\r\ndef\r\n0\r\n\r\n").await.unwrap();

        let done = wait_for_item(&engine, &item.id, |item| {
            item.status == DownloadStatus::Completed
        })
        .await;
        assert_eq!(done.total_bytes, 6);
        assert_eq!(fs::read(done.file_path.unwrap()).unwrap(), b"abcdef");
    }

    #[tokio::test]
    async fn empty_full_response_does_not_discard_a_resumable_partial() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("resume-empty-replacement");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let item = partial_fixture(&engine, &listener, &url, "\"stable\"").await;
        engine.resume_download(&item.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut response).await.to_ascii_lowercase();
        assert!(request.contains("range: bytes=3-\r\n"));
        response
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();

        let failed = wait_for_failed_download(&engine, &item.id).await;
        assert_eq!(failed.downloaded_bytes, 3);
        assert_eq!(fs::read(failed.file_path.unwrap()).unwrap(), b"abc");

        engine.resume_download(&item.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut response).await.to_ascii_lowercase();
        assert!(request.contains("range: bytes=3-\r\n"));
        assert!(request.contains("if-range: \"stable\"\r\n"));
        response.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"stable\"\r\nConnection: close\r\n\r\ndef").await.unwrap();

        let done = wait_for_item(&engine, &item.id, |item| {
            item.status == DownloadStatus::Completed
        })
        .await;
        assert_eq!(fs::read(done.file_path.unwrap()).unwrap(), b"abcdef");
    }

    #[tokio::test]
    async fn progressing_body_is_not_mistaken_for_a_stalled_download() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("slow-but-progressing");
        let engine = DownloadEngine::new_with_policy(
            Some(temp.path().into()),
            Policy {
                allow_loopback: true,
                read_timeout: Some(Duration::from_millis(220)),
                ..media_download_policy()
            },
        );
        let (listener, url) = fixture_listener().await;
        let item = engine
            .start_download(&url, "Video", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut response).await;
        response
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\na")
            .await
            .unwrap();
        for byte in b"bcde" {
            tokio::time::sleep(Duration::from_millis(75)).await;
            response.write_all(&[*byte]).await.unwrap();
        }

        let done =
            wait_for_item(&engine, &item.id, |i| i.status == DownloadStatus::Completed).await;
        assert_eq!(fs::read(done.file_path.unwrap()).unwrap(), b"abcde");
    }

    #[tokio::test]
    async fn stalled_body_fails_and_preserves_the_partial_file_for_retry() {
        use tokio::io::AsyncWriteExt;

        let temp = TempDir::new("stalled-body");
        let engine = DownloadEngine::new_with_policy(
            Some(temp.path().into()),
            Policy {
                allow_loopback: true,
                read_timeout: Some(Duration::from_millis(100)),
                ..media_download_policy()
            },
        );
        let (listener, url) = fixture_listener().await;
        let item = engine
            .start_download(&url, "Video", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut response).await;
        response
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nab")
            .await
            .unwrap();

        let failed = tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let received = engine.get(&item.id).unwrap();
                if received.status == DownloadStatus::Failed {
                    break received;
                }
                assert_ne!(received.status, DownloadStatus::Completed);
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(fs::read(failed.file_path.unwrap()).unwrap(), b"ab");
        assert_eq!(failed.downloaded_bytes, 2);
        assert_eq!(failed.total_bytes, 5);
        assert_eq!(failed.speed_bps, 0);
        let saved: Vec<DownloadItem> = serde_json::from_slice(
            &fs::read(temp.path().join("downloads").join(DOWNLOADS_FILE)).unwrap(),
        )
        .unwrap();
        assert_eq!(saved[0].downloaded_bytes, 2);
        assert!(failed
            .error_message
            .unwrap()
            .starts_with("Stream read error:"));
    }

    #[test]
    fn download_storage_feedback_identifies_the_next_user_action() {
        use std::io::{Error, ErrorKind};
        for kind in [ErrorKind::StorageFull, ErrorKind::QuotaExceeded] {
            assert!(
                download_storage_error(&Error::new(kind, "/private/downloads"))
                    .contains("Free some space")
            );
            assert!(
                !download_storage_error(&Error::new(kind, "/private/downloads"))
                    .contains("/private")
            );
        }
        assert!(download_storage_error(&ErrorKind::PermissionDenied.into()).contains("permissions"));
    }

    #[tokio::test]
    async fn serve_handles_range_requests_accurately() {
        let temp = TempDir::new("serve");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));

        let item = engine
            .queue_download(
                "http://example.com/sample.mp4",
                "Sample Clip",
                "movie",
                "mp4",
                None,
            )
            .unwrap();

        engine.update_status(&item.id, DownloadStatus::Downloading, None);

        // Create sample file on disk
        let data_dir = engine.data_dir.as_ref().unwrap();
        let item_dir = data_dir.join(&item.id);
        let _ = fs::create_dir_all(&item_dir);
        let file_path = item_dir.join("video.mp4");
        let dummy_data = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        fs::write(&file_path, dummy_data).unwrap();

        engine.mark_completed(
            &item.id,
            file_path.to_str().unwrap(),
            dummy_data.len() as u64,
        );

        // Test normal GET
        let path = format!("/downloads/{}/video.mp4", item.id);
        let res = engine.serve("GET", &path, None, &[]).await;
        assert_eq!(res.status, 200);
        assert_eq!(res.body, dummy_data);

        // Test Range request: bytes 10-19
        let ranges = vec!["bytes=10-19"];
        let range_res = engine.serve("GET", &path, None, &ranges).await;
        assert_eq!(range_res.status, 206);
        assert_eq!(range_res.body, b"ABCDEFGHIJ");

        // Test traversal security check
        let bad_path = format!("/downloads/{}/../secret.txt", item.id);
        let bad_res = engine.serve("GET", &bad_path, None, &[]).await;
        assert_eq!(bad_res.status, 403);
    }

    #[tokio::test]
    async fn saved_wav_head_and_range_identify_the_recorded_audio_format_after_engine_reload() {
        let temp = TempDir::new("saved-wav-mime-reload");
        let engine = DownloadEngine::new(Some(temp.path().into()));
        let item = engine
            .queue_download(
                "https://example.com/enclosure?id=local-test",
                "Owned PCM",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let directory = temp.path().join("downloads").join(&item.id);
        fs::create_dir_all(&directory).unwrap();
        let audio = directory.join("video.wav");
        let mut wave = b"RIFF\x2c\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data\x08\0\0\0".to_vec();
        wave.extend_from_slice(&[1, 0, 2, 0, 3, 0, 4, 0]);
        fs::write(&audio, &wave).unwrap();
        engine.update_status(&item.id, DownloadStatus::Downloading, None);
        engine.mark_completed(&item.id, audio.to_str().unwrap(), wave.len() as u64);
        drop(engine);

        let restored = DownloadEngine::new(Some(temp.path().into()));
        assert_eq!(
            restored.get(&item.id).unwrap().status,
            DownloadStatus::Completed
        );
        let path = format!("/downloads/{}/video.wav", item.id);
        let head = restored.serve("HEAD", &path, None, &[]).await;
        assert_eq!(head.status, 200);
        assert!(head.body.is_empty());
        assert!(head.headers.contains(&("Content-Type", "audio/wav".into())));
        assert!(head.headers.contains(&("Accept-Ranges", "bytes".into())));
        assert!(head
            .headers
            .contains(&("Content-Length", wave.len().to_string())));
        let range = restored.serve("GET", &path, None, &["bytes=44-47"]).await;
        assert_eq!(range.status, 206);
        assert_eq!(range.body, wave[44..48]);
        assert!(range
            .headers
            .contains(&("Content-Type", "audio/wav".into())));
        assert!(range
            .headers
            .contains(&("Content-Range", "bytes 44-47/52".into())));
    }

    #[tokio::test]
    async fn offline_play_reconciles_confirmed_missing_media_without_a_restart() {
        let temp = TempDir::new("offline-file-missing");
        let engine = DownloadEngine::new(Some(temp.path().into()));
        let item = engine
            .queue_download(
                "https://example.com/video.mp4",
                "Video",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let directory = temp.path().join("downloads").join(&item.id);
        fs::create_dir_all(&directory).unwrap();
        let file = directory.join("video.mp4");
        fs::write(&file, b"video").unwrap();
        engine.mark_completed(&item.id, &file.to_string_lossy(), 5);
        let route = format!("/downloads/{}/video.mp4", item.id);
        assert_eq!(engine.serve("HEAD", &route, None, &[]).await.status, 200);
        fs::remove_file(&file).unwrap();

        assert_eq!(
            engine
                .serve("GET", &route, None, &["bytes=0-1"])
                .await
                .status,
            404
        );
        let retryable = engine.get(&item.id).unwrap();
        assert_eq!(retryable.status, DownloadStatus::Failed);
        assert_eq!(retryable.downloaded_bytes, 0);
        assert!(retryable
            .error_message
            .unwrap()
            .contains("Retry the download"));
        let saved: Vec<DownloadItem> = serde_json::from_slice(
            &fs::read(temp.path().join("downloads").join(DOWNLOADS_FILE)).unwrap(),
        )
        .unwrap();
        assert_eq!(saved[0].status, DownloadStatus::Failed);
    }

    #[tokio::test]
    async fn offline_probe_preserves_state_when_the_storage_directory_is_unavailable() {
        let temp = TempDir::new("offline-storage-unavailable");
        let engine = DownloadEngine::new(Some(temp.path().into()));
        let item = engine
            .queue_download(
                "https://example.com/video.mp4",
                "Video",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let directory = temp.path().join("downloads").join(&item.id);
        fs::create_dir_all(&directory).unwrap();
        let file = directory.join("video.mp4");
        fs::write(&file, b"video").unwrap();
        engine.mark_completed(&item.id, &file.to_string_lossy(), 5);

        let unmounted = temp.path().join("temporarily-unavailable");
        fs::rename(&directory, &unmounted).unwrap();
        let route = format!("/downloads/{}/video.mp4", item.id);
        assert_eq!(engine.serve("HEAD", &route, None, &[]).await.status, 404);
        assert_eq!(
            engine.get(&item.id).unwrap().status,
            DownloadStatus::Completed
        );
        fs::rename(unmounted, directory).unwrap();
        assert_eq!(engine.serve("GET", &route, None, &[]).await.body, b"video");
    }

    #[tokio::test]
    async fn probes_and_seeks_do_not_load_a_large_offline_movie() {
        const LOGICAL_SIZE: u64 = 1024 * 1024 * 1024;
        let temp = TempDir::new("large-offline-seek");
        let engine = DownloadEngine::new(Some(temp.path().into()));
        let item = engine
            .queue_download(
                "https://example.com/video.mp4",
                "Video",
                "movie",
                "mp4",
                None,
            )
            .unwrap();
        let dir = temp.path().join("downloads").join(&item.id);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("video.mp4");
        let mut sparse = fs::File::create(&path).unwrap();
        // Sparse fixture: metadata describes a 1 GiB movie, only a few bytes are stored.
        sparse.set_len(LOGICAL_SIZE).unwrap();
        sparse.seek(SeekFrom::End(-5)).unwrap();
        sparse.write_all(b"TAIL!").unwrap();
        drop(sparse);
        engine.mark_completed(&item.id, &path.to_string_lossy(), LOGICAL_SIZE);
        let route = format!("/downloads/{}/video.mp4", item.id);
        let header = |reply: DownloadReply, name| {
            reply
                .headers
                .into_iter()
                .find(|(key, _)| *key == name)
                .unwrap()
                .1
        };

        let head = engine.serve("HEAD", &route, None, &[]).await;
        assert_eq!(head.status, 200);
        assert!(head.body.is_empty());
        assert_eq!(header(head, "Content-Length"), LOGICAL_SIZE.to_string());

        let tail = engine.serve("GET", &route, None, &["bytes=-5"]).await;
        assert_eq!(tail.status, 206);
        assert_eq!(tail.body, b"TAIL!");
        assert_eq!(
            header(tail, "Content-Range"),
            format!(
                "bytes {}-{}/{LOGICAL_SIZE}",
                LOGICAL_SIZE - 5,
                LOGICAL_SIZE - 1
            )
        );

        let part = engine.serve("GET", &route, None, &["bytes=0-"]).await;
        assert_eq!(part.status, 206);
        assert_eq!(part.body.len() as u64, MAX_OFFLINE_RANGE_BYTES);
        assert_eq!(
            header(part, "Content-Range"),
            format!("bytes 0-{}/{LOGICAL_SIZE}", MAX_OFFLINE_RANGE_BYTES - 1)
        );

        let range = format!("bytes={LOGICAL_SIZE}-");
        let invalid = engine.serve("GET", &route, None, &[&range]).await;
        assert_eq!(invalid.status, 416);
        assert!(invalid.body.is_empty());
        assert_eq!(
            header(invalid, "Content-Range"),
            format!("bytes */{LOGICAL_SIZE}")
        );
    }

    #[test]
    fn download_response_prefix_probe_distinguishes_fragmented_signatures_and_binary() {
        use DownloadPrefix::*;
        for bytes in [
            b"\xef".as_slice(),
            b"\xef\xbb",
            b"\xef\xbb\xbf  #EX",
            b"<",
            b"<!DOC",
            b"<?xml version=\"1.0\"",
            b"<!--fixture",
            b"<dash:MP",
            b"<html",
        ] {
            assert_eq!(sniff_download_prefix(bytes, false), NeedMore, "{bytes:?}");
        }
        for bytes in [
            b"#EXTM3U\n".as_slice(),
            b"\xef\xbb\xbf #EXTM3U\n",
            b"<MPD >",
            b"<?xml version=\"1.0\"?><dash:MPD xmlns:dash=\"urn:mpeg:dash:schema:mpd:2011\">",
        ] {
            assert_eq!(sniff_download_prefix(bytes, false), Manifest, "{bytes:?}");
        }
        for bytes in [
            b"<!DOCTYPE html>".as_slice(),
            b"<HTML lang=\"en\">",
            b"<head>",
            b"<!--fixture--><form>",
        ] {
            assert_eq!(sniff_download_prefix(bytes, false), WebPage, "{bytes:?}");
        }
        for bytes in [
            b"abc".as_slice(),
            b"RIF",
            b"\0\x01<MPD",
            b"<MPDfake >",
            b"<htmlish >",
            b"<?xml version=\"1.0\"?><book>",
        ] {
            assert_eq!(sniff_download_prefix(bytes, false), Clear, "{bytes:?}");
        }
        assert_eq!(sniff_download_prefix(b"#EXTM3U", true), Manifest);
        assert_eq!(sniff_download_prefix(b"<html", true), WebPage);
        assert_eq!(sniff_download_prefix(b"<", true), Clear);
    }

    #[tokio::test]
    async fn download_extensionless_binary_wave_replays_all_admitted_chunks_exactly() {
        use tokio::io::AsyncWriteExt;
        let temp = TempDir::new("extensionless-binary-wave");
        let engine = loopback_engine(&temp);
        let (listener, fixture_url) = fixture_listener().await;
        let url = fixture_url.replace("/video.mp4", "/enclosure");
        let queued = engine
            .start_download(&url, "Authored PCM", "audio", "wav", None)
            .await
            .unwrap();
        let mut wave = b"RIFF\x2c\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data\x08\0\0\0".to_vec();
        wave.extend_from_slice(&[1, 0, 2, 0, 3, 0, 4, 0]);
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut response).await;
        response.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n", wave.len()).as_bytes()).await.unwrap();
        response.write_all(&wave[..3]).await.unwrap();
        tokio::time::sleep(Duration::from_millis(25)).await;
        response.write_all(&wave[3..]).await.unwrap();
        drop(response);
        let completed = wait_download_terminal(&engine, &queued.id).await;
        assert_eq!(completed.status, DownloadStatus::Completed);
        assert_eq!(completed.downloaded_bytes, wave.len() as u64);
        assert_eq!(fs::read(completed.file_path.unwrap()).unwrap(), wave);
    }

    #[test]
    fn generic_download_address_screen_refuses_obvious_credentials_and_allows_bounded_benign_query()
    {
        let temp = TempDir::new("credential-address-admission");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        for denied in [
            "https://example.com/video.mp4?token=authored-private",
            "https://example.com/video.mp4?X-Amz-Signature=authored-private",
            "https://example.com/video.mp4?unknown=short",
            "https://example.com/video.mp4?id=one&ID=two",
            "https://example.com/video.mp4?hint=a%2Fb",
            "https://example.com/movie/fixture-user/fixture-pass/25.mp4",
            "https://example.com/%74oken/authored-private/video.mp4",
            "https://example.com/public%2Fprivate/video.mp4",
            "https://example.com/token/authored-private/../../video.mp4",
            "https://example.com/token/authored-private/%2e%2e/%2E%2E/video.mp4",
            "https://example.com/tok\nen/authored-private/../../video.mp4",
            "https://example.com/vi\tdeo.mp4",
            "https://example.com/%00video.mp4",
            "https://example.com/video.mp4#authored-private",
            "https://fixture-user:fixture-pass@example.com/video.mp4",
            "https://example.com/0123456789abcdef0123456789abcdef/video.mp4",
        ] {
            assert!(!generic_download_address_allowed(denied));
            let err = engine
                .queue_download(denied, "Authored", "movie", "mp4", None)
                .unwrap_err();
            assert_eq!(err.message, GENERIC_DOWNLOAD_ADDRESS_ERROR);
            assert!(!err.message.contains("authored-private"));
        }
        assert!(engine.list().is_empty());
        assert!(!temp.path().join("downloads").join(DOWNLOADS_FILE).exists());
        let allowed = "https://example.com/enclosure?id=disc-090&hint=playlist.m3u8";
        assert!(generic_download_address_allowed(allowed));
        let item = engine
            .queue_download(
                allowed,
                "Authored",
                "audio",
                "wav",
                Some("https://example.com/poster.jpg?token=authored-private".into()),
            )
            .unwrap();
        assert_eq!(item.url, allowed);
        assert!(item.artwork_url.is_none());
        let persisted =
            fs::read_to_string(temp.path().join("downloads").join(DOWNLOADS_FILE)).unwrap();
        assert!(!persisted.contains("authored-private"));
        assert!(persisted.contains("disc-090"));
    }

    #[tokio::test]
    async fn generic_download_legacy_addresses_migrate_without_exposing_or_removing_saved_bytes() {
        let temp = TempDir::new("legacy-address-scrub");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let one = engine
            .queue_download(
                "https://example.com/audio.wav",
                "Retained",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let two = engine
            .queue_download(
                "https://example.com/partial.wav",
                "Partial",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let downloads = temp.path().join("downloads");
        let dir = downloads.join(&one.id);
        fs::create_dir(&dir).unwrap();
        let file = dir.join("video.wav");
        fs::write(&file, b"retained owned bytes").unwrap();
        engine.mark_completed(&one.id, &file.to_string_lossy(), 20);
        let mut completed = engine.get(&one.id).unwrap();
        completed.url = "https://example.com/movie/fixture-user/fixture-pass/25.wav".into();
        completed.artwork_url =
            Some("https://example.com/art.jpg?token=old-authored-private".into());
        let mut paused = engine.get(&two.id).unwrap();
        paused.url = "https://example.com/partial.wav?signature=old-authored-private".into();
        paused.status = DownloadStatus::Paused;
        paused.error_message = Some("Previous request had old-authored-private".into());
        let metadata = downloads.join(DOWNLOADS_FILE);
        fs::write(
            &metadata,
            serde_json::to_vec_pretty(&vec![completed, paused]).unwrap(),
        )
        .unwrap();
        drop(engine);

        let restarted = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let all = restarted.list();
        assert_eq!(all.len(), 2);
        assert!(all
            .iter()
            .all(|item| item.url.is_empty() && item.artwork_url.is_none()));
        let public = serde_json::to_string(&all).unwrap();
        for token in ["fixture-user", "fixture-pass", "old-authored-private"] {
            assert!(!public.contains(token));
            assert!(!fs::read_to_string(&metadata).unwrap().contains(token));
        }
        assert_eq!(
            restarted.get(&one.id).unwrap().status,
            DownloadStatus::Completed
        );
        assert_eq!(
            restarted.get(&two.id).unwrap().status,
            DownloadStatus::Failed
        );
        assert!(restarted.resume_download(&one.id).await.is_err());
        assert!(restarted.resume_download(&two.id).await.is_err());
        let route = format!("/downloads/{}/video.wav", one.id);
        assert_eq!(
            restarted.serve("GET", &route, None, &[]).await.body,
            b"retained owned bytes"
        );
        assert_eq!(fs::read(file).unwrap(), b"retained owned bytes");
    }

    #[test]
    fn generic_download_historical_errors_are_scrubbed_even_for_safe_current_addresses() {
        let temp = TempDir::new("legacy-error-scrub");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let address = "https://example.com/audio.wav?id=disc-090&hint=playlist.m3u8";
        let row = engine
            .queue_download(address, "Authored", "audio", "wav", None)
            .unwrap();
        let safe = engine
            .queue_download(
                "https://example.com/other.wav",
                "Other",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let mut historical = engine.get(&row.id).unwrap();
        historical.status = DownloadStatus::Failed;
        historical.error_message = Some("Network request failed: redirect to https://example.com/audio.wav?token=old-authored-private".into());
        let mut valid = engine.get(&safe.id).unwrap();
        valid.status = DownloadStatus::Failed;
        valid.error_message = Some(DOWNLOAD_STREAM_ERROR.into());
        let metadata = temp.path().join("downloads").join(DOWNLOADS_FILE);
        fs::write(
            &metadata,
            serde_json::to_vec_pretty(&vec![historical, valid]).unwrap(),
        )
        .unwrap();
        drop(engine);
        let restarted = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = restarted.get(&row.id).unwrap();
        assert_eq!(item.status, DownloadStatus::Failed);
        assert_eq!(item.url, address);
        assert_eq!(
            item.error_message.as_deref(),
            Some(HISTORICAL_DOWNLOAD_ERROR)
        );
        assert_eq!(
            restarted.get(&safe.id).unwrap().error_message.as_deref(),
            Some(DOWNLOAD_STREAM_ERROR)
        );
        assert!(!serde_json::to_string(&restarted.list())
            .unwrap()
            .contains("old-authored-private"));
        assert!(!fs::read_to_string(&metadata)
            .unwrap()
            .contains("old-authored-private"));
    }

    #[tokio::test]
    async fn generic_download_legacy_migration_refusal_retains_original_metadata_and_bytes_but_no_secret_receipts(
    ) {
        let temp = TempDir::new("legacy-refused-migration");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/audio.wav",
                "Retained",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let downloads = temp.path().join("downloads");
        let dir = downloads.join(&item.id);
        fs::create_dir(&dir).unwrap();
        let file = dir.join("video.wav");
        fs::write(&file, b"retained owned bytes").unwrap();
        engine.mark_completed(&item.id, &file.to_string_lossy(), 20);
        let mut old = engine.get(&item.id).unwrap();
        old.url = "https://example.com/audio.wav?token=old-authored-private".into();
        old.artwork_url = Some("https://example.com/art.jpg?signature=old-authored-private".into());
        let raw = serde_json::to_vec_pretty(&vec![old.clone(), old]).unwrap();
        let metadata = downloads.join(DOWNLOADS_FILE);
        fs::write(&metadata, &raw).unwrap(); // Duplicate identity forces real checked migration refusal.
        drop(engine);
        let refused = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let public = refused.list();
        assert_eq!(public.len(), 2);
        assert!(public
            .iter()
            .all(|item| item.status == DownloadStatus::Failed
                && item.url.is_empty()
                && item.artwork_url.is_none()
                && item
                    .error_message
                    .as_deref()
                    .is_some_and(|message| message.contains("recovery"))));
        assert!(!serde_json::to_string(&public)
            .unwrap()
            .contains("old-authored-private"));
        assert!(refused.get(&item.id).is_none());
        assert_eq!(
            refused
                .serve(
                    "GET",
                    &format!("/downloads/{}/video.wav", item.id),
                    None,
                    &[]
                )
                .await
                .status,
            503
        );
        assert!(refused.resume_download(&item.id).await.is_err());
        assert!(refused.delete_download(&item.id).await.is_err());
        assert_eq!(fs::read(&metadata).unwrap(), raw);
        assert_eq!(fs::read(file).unwrap(), b"retained owned bytes");
    }

    #[test]
    fn queue_download_rejects_adaptive_manifests() {
        let temp = TempDir::new("reject-hls");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));

        let hls_err = engine
            .queue_download(
                "http://example.com/live/master.m3u8?token=abc",
                "HLS Stream",
                "movie",
                "mp4",
                None,
            )
            .unwrap_err();
        assert_eq!(hls_err.code, ErrorCode::UnsupportedStream);

        let dash_err = engine
            .queue_download(
                "http://example.com/stream/manifest",
                "DASH Stream",
                "movie",
                "mpd",
                None,
            )
            .unwrap_err();
        assert_eq!(dash_err.code, ErrorCode::UnsupportedStream);

        assert!(is_adaptive_manifest_url(
            "https://example.com/master.%6d3u8"
        ));
        assert!(!is_adaptive_manifest_url(
            "https://example.com/file.mp4?hint=master.m3u8"
        ));
        assert!(is_adaptive_manifest_content_type(
            "application/vnd.apple.mpegurl; charset=utf-8"
        ));
        assert!(is_adaptive_manifest_content_type("application/dash+xml"));
        assert!(!is_adaptive_manifest_content_type("video/mp4"));
    }

    #[test]
    fn queue_download_refuses_known_license_descriptors_without_creating_records() {
        let temp = TempDir::new("license-descriptor-admission");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));

        for (url, extension) in [
            ("https://example.com/ebook.ACSM?id=one", "epub"),
            ("https://example.com/book.LCPL", "pdf"),
            ("https://example.com/book%2Elcpl", "pdf"),
            ("https://example.com/book.%61csm", "pdf"),
            ("https://example.com/opaque", "acsm"),
            ("https://example.com/opaque", "LCPL"),
        ] {
            let error = engine
                .queue_download(url, "Authored descriptor", "book", extension, None)
                .unwrap_err();
            assert_eq!(error.code, ErrorCode::UnsupportedStream);
            assert_eq!(error.message, DOWNLOAD_LICENSE_ERROR);
            assert!(engine.list().is_empty());
        }

        let admitted = engine
            .queue_download(
                "https://example.com/ordinary.epub",
                "Authored ordinary book",
                "book",
                "epub",
                None,
            )
            .unwrap();
        assert_eq!(admitted.status, DownloadStatus::Queued);
    }

    #[test]
    fn download_completion_receipt_refusal_never_reports_completed_and_keeps_bytes() {
        let temp = TempDir::new("completion-state-refusal");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let downloads = temp.path().join("downloads");
        let item_dir = downloads.join(&item.id);
        fs::create_dir(&item_dir).unwrap();
        let file = item_dir.join("video.wav");
        fs::write(&file, b"owned bytes").unwrap();
        assert!(engine.update_status(
            &item.id,
            DownloadStatus::Downloading,
            Some(file.to_string_lossy().into_owned())
        ));
        let saved = downloads.join(DOWNLOADS_FILE);
        let previous = downloads.join("authored-prior.json");
        fs::rename(&saved, &previous).unwrap();
        fs::create_dir(&saved).unwrap();
        engine.mark_completed(&item.id, &file.to_string_lossy(), 11);
        let failed = engine.get(&item.id).unwrap();
        assert_eq!(failed.status, DownloadStatus::Failed);
        assert_eq!(failed.downloaded_bytes, 11);
        assert!(failed.error_message.unwrap().contains("could not be saved"));
        assert_eq!(fs::read(&file).unwrap(), b"owned bytes");
        fs::remove_dir(&saved).unwrap();
        fs::rename(previous, saved).unwrap();
        let restored = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let retained = restored.get(&item.id).unwrap();
        assert_eq!(retained.status, DownloadStatus::Paused);
        assert_eq!(retained.downloaded_bytes, 11);
    }

    #[tokio::test]
    async fn download_delete_does_not_recursively_remove_unexpected_contents() {
        let temp = TempDir::new("unexpected-contents");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let dir = temp.path().join("downloads").join(&item.id);
        fs::create_dir(&dir).unwrap();
        let unrelated = dir.join("authored-keep.txt");
        fs::write(&unrelated, b"keep").unwrap();
        assert!(engine.delete_download(&item.id).await.is_err());
        assert_eq!(fs::read(&unrelated).unwrap(), b"keep");
        let pending = engine.get(&item.id).unwrap();
        assert_eq!(pending.status, DownloadStatus::Cancelled);
        assert_eq!(
            pending.error_message.as_deref(),
            Some(DOWNLOAD_DELETE_CLEANUP_PENDING)
        );
        drop(engine);
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        assert_eq!(
            engine.get(&item.id).unwrap().error_message.as_deref(),
            Some(DOWNLOAD_DELETE_CLEANUP_PENDING)
        );
        assert!(engine.cancel_download(&item.id).await.is_err());
        assert!(engine.resume_download(&item.id).await.is_err());
        assert_eq!(fs::read(&unrelated).unwrap(), b"keep");
        fs::remove_file(unrelated).unwrap();
        engine.delete_download(&item.id).await.unwrap();
        assert!(engine.get(&item.id).is_none());
        assert!(!dir.exists());
    }

    #[test]
    fn download_queue_never_overwrites_unreadable_prior_metadata() {
        let temp = TempDir::new("corrupt-before-admission");
        let downloads = temp.path().join("downloads");
        fs::create_dir(&downloads).unwrap();
        let record = downloads.join(DOWNLOADS_FILE);
        fs::write(&record, b"authored corrupt JSON").unwrap();
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        assert!(engine
            .queue_download(
                "https://example.com/fixture",
                "Authored",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert!(engine.list().is_empty());
        assert!(engine.list_checked().is_err());
        assert_eq!(fs::read(&record).unwrap(), b"authored corrupt JSON");
        fs::write(&record, b"[]").unwrap();
        // The old unverified engine is still fenced; only restart can admit it.
        assert!(engine.list_checked().is_err());
        let restarted = DownloadEngine::new(Some(temp.path().to_path_buf()));
        assert!(restarted.list_checked().unwrap().is_empty());
    }

    #[tokio::test]
    async fn download_restart_duplicate_ids_are_ambiguous_and_never_touch_owned_bytes() {
        let temp = TempDir::new("ambiguous-restart");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let item = engine
            .queue_download(
                "https://example.com/fixture-a",
                "First",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let downloads = temp.path().join("downloads");
        let dir = downloads.join(&item.id);
        fs::create_dir(&dir).unwrap();
        let file = dir.join("video.wav");
        fs::write(&file, b"authored retained bytes").unwrap();
        engine.mark_completed(&item.id, &file.to_string_lossy(), 23);
        let existing = engine.get(&item.id).unwrap();
        let mut decoy = existing.clone();
        decoy.title = "Different source".into();
        decoy.url = "https://example.com/fixture-b".into();
        let raw = serde_json::to_vec_pretty(&vec![existing, decoy]).unwrap();
        fs::write(downloads.join(DOWNLOADS_FILE), &raw).unwrap();
        drop(engine);

        let restarted = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let records = restarted.list();
        assert!(restarted.list_checked().is_err());
        assert_eq!(records.len(), 2);
        assert!(records
            .iter()
            .all(|entry| entry.status == DownloadStatus::Failed
                && entry
                    .error_message
                    .as_deref()
                    .is_some_and(|message| message.contains("ambiguous"))));
        assert!(restarted.get(&item.id).is_none());
        let route = format!("/downloads/{}/video.wav", item.id);
        assert_eq!(restarted.serve("GET", &route, None, &[]).await.status, 404);
        assert!(restarted.pause_download(&item.id).await.is_err());
        assert!(restarted.resume_download(&item.id).await.is_err());
        assert!(restarted.cancel_download(&item.id).await.is_err());
        assert!(restarted.delete_download(&item.id).await.is_err());
        assert!(restarted
            .queue_download(
                "https://example.com/fixture-c",
                "Third",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert_eq!(restarted.list(), records);
        assert_eq!(fs::read(downloads.join(DOWNLOADS_FILE)).unwrap(), raw);
        assert_eq!(fs::read(file).unwrap(), b"authored retained bytes");
    }

    #[cfg(unix)]
    #[test]
    fn download_startup_refuses_symlinked_root_and_metadata_without_admitting_outside_json() {
        let temp = TempDir::new("unsafe-startup-metadata");
        let authored_app = temp.path().join("authored-outside");
        let authored_engine = DownloadEngine::new(Some(authored_app.clone()));
        let authored = authored_engine
            .queue_download(
                "https://example.com/fixture",
                "Keep private",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let outside_root = authored_app.join("downloads");
        let outside_metadata = outside_root.join(DOWNLOADS_FILE);
        let raw = fs::read(&outside_metadata).unwrap();
        drop(authored_engine);
        let app = temp.path().join("app");
        fs::create_dir(&app).unwrap();
        let root = app.join("downloads");
        std::os::unix::fs::symlink(&outside_root, &root).unwrap();
        let unverified = DownloadEngine::new(Some(app.clone()));
        assert!(unverified.list().is_empty());
        assert!(unverified.get(&authored.id).is_none());
        assert!(unverified
            .queue_download(
                "https://example.com/fixture-b",
                "Not admitted",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert_eq!(fs::read(&outside_metadata).unwrap(), raw);
        assert!(fs::symlink_metadata(&root)
            .unwrap()
            .file_type()
            .is_symlink());

        fs::remove_file(&root).unwrap();
        fs::create_dir(&root).unwrap();
        let metadata = root.join(DOWNLOADS_FILE);
        std::os::unix::fs::symlink(&outside_metadata, &metadata).unwrap();
        let refused_file = DownloadEngine::new(Some(app.clone()));
        assert!(refused_file.list().is_empty());
        assert!(refused_file.get(&authored.id).is_none());
        assert!(refused_file
            .queue_download(
                "https://example.com/fixture-b",
                "Not admitted",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert_eq!(fs::read(&outside_metadata).unwrap(), raw);
        assert!(fs::symlink_metadata(&metadata)
            .unwrap()
            .file_type()
            .is_symlink());

        // Making storage readable later does not authorize the engine that
        // started without a verified inventory to replace newly restored data.
        fs::remove_file(&metadata).unwrap();
        fs::write(&metadata, &raw).unwrap();
        assert!(unverified
            .queue_download(
                "https://example.com/fixture-c",
                "Stale engine",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert!(refused_file
            .queue_download(
                "https://example.com/fixture-c",
                "Stale engine",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert_eq!(fs::read(&metadata).unwrap(), raw);
        let fresh = DownloadEngine::new(Some(app));
        assert!(fresh.get(&authored.id).is_some());
    }

    #[tokio::test]
    async fn download_restart_case_collision_refuses_both_variants_before_inspecting_files() {
        let temp = TempDir::new("case-collision-restart");
        let engine = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let template = engine
            .queue_download(
                "https://example.com/fixture-a",
                "First",
                "audio",
                "wav",
                None,
            )
            .unwrap();
        let downloads = temp.path().join("downloads");
        let valid_id = "dl-aabbccddeeff";
        let variant_id = "dl-AABBCCDDEEFF";
        let dir = downloads.join(valid_id);
        fs::create_dir(&dir).unwrap();
        let file = dir.join("video.wav");
        fs::write(&file, b"keep authored bytes").unwrap();
        let mut lower = template;
        lower.id = valid_id.into();
        lower.status = DownloadStatus::Completed;
        lower.file_path = Some(file.to_string_lossy().into_owned());
        lower.downloaded_bytes = 100; // If inspected, this would look truncated.
        let mut upper = lower.clone();
        upper.id = variant_id.into();
        upper.title = "Conflicting identity".into();
        upper.url = "https://example.com/fixture-b".into();
        let raw = serde_json::to_vec_pretty(&vec![lower, upper]).unwrap();
        fs::write(downloads.join(DOWNLOADS_FILE), &raw).unwrap();
        drop(engine);

        assert!(valid_download_id(valid_id));
        assert!(!valid_download_id(variant_id));
        let restarted = DownloadEngine::new(Some(temp.path().to_path_buf()));
        let records = restarted.list();
        assert!(restarted.list_checked().is_err());
        assert_eq!(records.len(), 2);
        assert!(records
            .iter()
            .all(|entry| entry.status == DownloadStatus::Failed
                && entry.downloaded_bytes == 100
                && entry
                    .error_message
                    .as_deref()
                    .is_some_and(|message| message.contains("ambiguous"))));
        for id in [valid_id, variant_id] {
            assert!(restarted.get(id).is_none());
            assert_eq!(
                restarted
                    .serve("GET", &format!("/downloads/{id}/video.wav"), None, &[])
                    .await
                    .status,
                404
            );
            assert!(restarted.resume_download(id).await.is_err());
            assert!(restarted.delete_download(id).await.is_err());
        }
        assert!(restarted
            .queue_download(
                "https://example.com/fixture-c",
                "Third",
                "audio",
                "wav",
                None
            )
            .is_err());
        assert_eq!(restarted.list(), records);
        assert_eq!(fs::read(downloads.join(DOWNLOADS_FILE)).unwrap(), raw);
        assert_eq!(fs::read(file).unwrap(), b"keep authored bytes");
    }

    async fn wait_download_terminal(engine: &DownloadEngine, id: &str) -> DownloadItem {
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                let item = engine.get(id).unwrap();
                if matches!(
                    item.status,
                    DownloadStatus::Failed | DownloadStatus::Completed
                ) {
                    return item;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap()
    }

    async fn extensionless_fixture_response(
        engine: &Arc<DownloadEngine>,
        body: &[u8],
        content_type: &str,
        split: usize,
    ) -> DownloadItem {
        use tokio::io::AsyncWriteExt;
        let (listener, fixture_url) = fixture_listener().await;
        let url = fixture_url.replace("/video.mp4", "/enclosure");
        let queued = engine
            .start_download(&url, "Authored fixture", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut stream).await;
        stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: {content_type}\r\nConnection: close\r\n\r\n", body.len()).as_bytes()).await.unwrap();
        let split = split.min(body.len());
        stream.write_all(&body[..split]).await.unwrap();
        if split < body.len() {
            tokio::time::sleep(Duration::from_millis(25)).await;
            let _ = stream.write_all(&body[split..]).await;
        }
        drop(stream);
        wait_download_terminal(engine, &queued.id).await
    }

    #[tokio::test]
    async fn download_refuses_extensionless_hls_body_with_misleading_mime() {
        let temp = TempDir::new("extensionless-hls");
        let engine = loopback_engine(&temp);
        let response = extensionless_fixture_response(
            &engine,
            b"\xef\xbb\xbf  #EXTM3U\n#EXT-X-VERSION:3\n",
            "text/plain",
            8,
        )
        .await;
        assert_eq!(response.status, DownloadStatus::Failed);
        assert!(response.error_message.unwrap().contains("manifest"));
        assert_eq!(response.downloaded_bytes, 0);
        assert!(!temp
            .path()
            .join("downloads")
            .join(&response.id)
            .join("video.mp4")
            .exists());
    }

    #[tokio::test]
    async fn download_refuses_extensionless_dash_body_with_xml_prolog_and_comment() {
        let temp = TempDir::new("extensionless-dash");
        let engine = loopback_engine(&temp);
        let response = extensionless_fixture_response(&engine, b"<?xml version=\"1.0\"?>\n<!--fixture-->\n<MPD xmlns=\"urn:mpeg:dash:schema:mpd:2011\"></MPD>", "application/octet-stream", 7).await;
        assert_eq!(response.status, DownloadStatus::Failed);
        assert!(response.error_message.unwrap().contains("manifest"));
        assert_eq!(response.downloaded_bytes, 0);
        assert!(!temp
            .path()
            .join("downloads")
            .join(&response.id)
            .join("video.mp4")
            .exists());
    }

    #[tokio::test]
    async fn download_accepts_authored_epub_with_exact_bytes_and_valid_mime() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use tokio::io::AsyncWriteExt;
        // A tiny authored EPUB 3 archive: uncompressed mimetype first, OCF
        // container, package, navigation, and a single original text chapter.
        let epub = STANDARD
            .decode(concat!(
                "UEsDBBQAAAAAAAAAIVxvYassFAAAABQAAAAIAAAAbWltZXR5cGVhcHBsaWNhdGlvbi9lcHViK3ppcFBLAwQUAAAAAAAAACFc",
                "hxXScdwAAADcAAAAFgAAAE1FVEEtSU5GL2NvbnRhaW5lci54bWw8P3htbCB2ZXJzaW9uPSIxLjAiPz48Y29udGFpbmVyIHZl",
                "cnNpb249IjEuMCIgeG1sbnM9InVybjpvYXNpczpuYW1lczp0YzpvcGVuZG9jdW1lbnQ6eG1sbnM6Y29udGFpbmVyIj48cm9v",
                "dGZpbGVzPjxyb290ZmlsZSBmdWxsLXBhdGg9IkVQVUIvcGFja2FnZS5vcGYiIG1lZGlhLXR5cGU9ImFwcGxpY2F0aW9uL29l",
                "YnBzLXBhY2thZ2UreG1sIi8+PC9yb290ZmlsZXM+PC9jb250YWluZXI+UEsDBBQAAAAAAAAAIVxgpgX2YAIAAGACAAAQAAAA",
                "RVBVQi9wYWNrYWdlLm9wZjw/eG1sIHZlcnNpb249IjEuMCI/PjxwYWNrYWdlIHhtbG5zPSJodHRwOi8vd3d3LmlkcGYub3Jn",
                "LzIwMDcvb3BmIiB2ZXJzaW9uPSIzLjAiIHVuaXF1ZS1pZGVudGlmaWVyPSJib29raWQiPjxtZXRhZGF0YSB4bWxuczpkYz0i",
                "aHR0cDovL3B1cmwub3JnL2RjL2VsZW1lbnRzLzEuMS8iPjxkYzppZGVudGlmaWVyIGlkPSJib29raWQiPnVybjpraW5vcmE6",
                "MDkwOmF1dGhvcmVkPC9kYzppZGVudGlmaWVyPjxkYzp0aXRsZT5BdXRob3JlZCBkb3dubG9hZCBmaXh0dXJlPC9kYzp0aXRs",
                "ZT48ZGM6bGFuZ3VhZ2U+ZW48L2RjOmxhbmd1YWdlPjxtZXRhIHByb3BlcnR5PSJkY3Rlcm1zOm1vZGlmaWVkIj4yMDI2LTAx",
                "LTAxVDAwOjAwOjAwWjwvbWV0YT48L21ldGFkYXRhPjxtYW5pZmVzdD48aXRlbSBpZD0ibmF2IiBocmVmPSJuYXYueGh0bWwi",
                "IG1lZGlhLXR5cGU9ImFwcGxpY2F0aW9uL3hodG1sK3htbCIgcHJvcGVydGllcz0ibmF2Ii8+PGl0ZW0gaWQ9ImNoYXB0ZXIi",
                "IGhyZWY9ImNoYXB0ZXIueGh0bWwiIG1lZGlhLXR5cGU9ImFwcGxpY2F0aW9uL3hodG1sK3htbCIvPjwvbWFuaWZlc3Q+PHNw",
                "aW5lPjxpdGVtcmVmIGlkcmVmPSJjaGFwdGVyIi8+PC9zcGluZT48L3BhY2thZ2U+UEsDBBQAAAAAAAAAIVyYmqJDCQEAAAkB",
                "AAAOAAAARVBVQi9uYXYueGh0bWw8P3htbCB2ZXJzaW9uPSIxLjAiPz48aHRtbCB4bWxucz0iaHR0cDovL3d3dy53My5vcmcv",
                "MTk5OS94aHRtbCIgeG1sbnM6ZXB1Yj0iaHR0cDovL3d3dy5pZHBmLm9yZy8yMDA3L29wcyIgeG1sOmxhbmc9ImVuIj48aGVh",
                "ZD48dGl0bGU+Q29udGVudHM8L3RpdGxlPjwvaGVhZD48Ym9keT48bmF2IGVwdWI6dHlwZT0idG9jIiBpZD0idG9jIj48b2w+",
                "PGxpPjxhIGhyZWY9ImNoYXB0ZXIueGh0bWwiPkZpeHR1cmU8L2E+PC9saT48L29sPjwvbmF2PjwvYm9keT48L2h0bWw+UEsD",
                "BBQAAAAAAAAAIVz5kPIGpwAAAKcAAAASAAAARVBVQi9jaGFwdGVyLnhodG1sPD94bWwgdmVyc2lvbj0iMS4wIj8+PGh0bWwg",
                "eG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGh0bWwiIHhtbDpsYW5nPSJlbiI+PGhlYWQ+PHRpdGxlPkZpeHR1cmU8",
                "L3RpdGxlPjwvaGVhZD48Ym9keT48cD5BdXRob3JlZCBvZmZsaW5lIHRlc3QgdGV4dC48L3A+PC9ib2R5PjwvaHRtbD5QSwEC",
                "FAMUAAAAAAAAACFcb2GrLBQAAAAUAAAACAAAAAAAAAAAAAAAgAEAAAAAbWltZXR5cGVQSwECFAMUAAAAAAAAACFchxXScdwA",
                "AADcAAAAFgAAAAAAAAAAAAAAgAE6AAAATUVUQS1JTkYvY29udGFpbmVyLnhtbFBLAQIUAxQAAAAAAAAAIVxgpgX2YAIAAGAC",
                "AAAQAAAAAAAAAAAAAACAAUoBAABFUFVCL3BhY2thZ2Uub3BmUEsBAhQDFAAAAAAAAAAhXJiaokMJAQAACQEAAA4AAAAAAAAA",
                "AAAAAIAB2AMAAEVQVUIvbmF2LnhodG1sUEsBAhQDFAAAAAAAAAAhXPmQ8ganAAAApwAAABIAAAAAAAAAAAAAAIABDQUAAEVQ",
                "VUIvY2hhcHRlci54aHRtbFBLBQYAAAAABQAFADQBAADkBQAAAAA=",
            ))
            .unwrap();
        let temp = TempDir::new("authored-epub-licensed-download");
        let engine = loopback_engine(&temp);
        let (listener, fixture_url) = fixture_listener().await;
        let url = fixture_url.replace("/video.mp4", "/authored.epub");
        let item = engine
            .start_download(&url, "Authored EPUB", "book", "epub", None)
            .await
            .unwrap();
        let (mut stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(read_request(&mut stream)
            .await
            .contains("GET /authored.epub"));
        stream
            .write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/epub+zip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", epub.len()).as_bytes())
            .await
            .unwrap();
        stream.write_all(&epub).await.unwrap();
        drop(stream);
        let completed = wait_download_terminal(&engine, &item.id).await;
        assert_eq!(completed.status, DownloadStatus::Completed);
        assert_eq!(completed.downloaded_bytes, epub.len() as u64);
        assert_eq!(completed.total_bytes, epub.len() as u64);
        assert_eq!(fs::read(completed.file_path.unwrap()).unwrap(), epub);
    }

    #[tokio::test]
    async fn download_license_refusal_preserves_existing_partial_and_validator() {
        use tokio::io::AsyncWriteExt;
        for redirect in [false, true] {
            let temp = TempDir::new("license-preserves-partial");
            let engine = loopback_engine(&temp);
            let (listener, url) = fixture_listener().await;
            let paused = partial_fixture(&engine, &listener, &url, "\"stable\"").await;
            let file = PathBuf::from(paused.file_path.as_ref().unwrap());
            let validator = file.parent().unwrap().join(RESUME_VALIDATOR_FILE);
            let previous_tag = fs::read(&validator).unwrap();
            engine.resume_download(&paused.id).await.unwrap();
            let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
                .await
                .unwrap()
                .unwrap();
            let request = read_request(&mut response).await.to_ascii_lowercase();
            assert!(request.contains("range: bytes=3-\r\n"));
            assert!(request.contains("if-range: \"stable\"\r\n"));
            if redirect {
                response.write_all(b"HTTP/1.1 302 Found\r\nLocation: /book.lcpl\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
                drop(response);
                let (mut redirected, _) =
                    tokio::time::timeout(Duration::from_secs(2), listener.accept())
                        .await
                        .unwrap()
                        .unwrap();
                assert!(read_request(&mut redirected)
                    .await
                    .contains("GET /book.lcpl"));
                redirected.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: 3\r\nConnection: close\r\n\r\nxyz").await.unwrap();
                drop(redirected);
            } else {
                response.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/vnd.adobe.adept+xml\r\nContent-Length: 3\r\nConnection: close\r\n\r\nxyz").await.unwrap();
                drop(response);
            }
            let refused = wait_download_terminal(&engine, &paused.id).await;
            assert_eq!(refused.status, DownloadStatus::Failed);
            assert_eq!(
                refused.error_message.as_deref(),
                Some(DOWNLOAD_LICENSE_ERROR)
            );
            assert_eq!(refused.downloaded_bytes, 3);
            assert_eq!(fs::read(&file).unwrap(), b"abc");
            assert_eq!(fs::read(&validator).unwrap(), previous_tag);

            // A later actual, validated resume is still possible.
            engine.resume_download(&paused.id).await.unwrap();
            let (mut retry, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
                .await
                .unwrap()
                .unwrap();
            let request = read_request(&mut retry).await.to_ascii_lowercase();
            assert!(request.contains("range: bytes=3-\r\n"));
            assert!(request.contains("if-range: \"stable\"\r\n"));
            retry.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"stable\"\r\nConnection: close\r\n\r\ndef").await.unwrap();
            drop(retry);
            let completed = wait_download_terminal(&engine, &paused.id).await;
            assert_eq!(completed.status, DownloadStatus::Completed);
            assert_eq!(fs::read(file).unwrap(), b"abcdef");
        }
    }

    #[tokio::test]
    async fn download_refuses_extensionless_license_mime_without_writing_media() {
        let temp = TempDir::new("extensionless-license-descriptor");
        let engine = loopback_engine(&temp);
        for mime in [
            "application/vnd.adobe.adept+xml; charset=utf-8",
            "APPLICATION/VND.READIUM.LCP.LICENSE.V1.0+JSON",
        ] {
            let response = extensionless_fixture_response(
                &engine,
                b"authored non-media test representation",
                mime,
                8,
            )
            .await;
            assert_eq!(response.status, DownloadStatus::Failed);
            assert_eq!(
                response.error_message.as_deref(),
                Some(DOWNLOAD_LICENSE_ERROR)
            );
            assert_eq!(response.downloaded_bytes, 0);
            assert!(!temp
                .path()
                .join("downloads")
                .join(&response.id)
                .join("video.mp4")
                .exists());
        }
    }

    #[tokio::test]
    async fn download_refuses_redirect_to_known_license_descriptor() {
        use tokio::io::AsyncWriteExt;
        let temp = TempDir::new("redirect-license-descriptor");
        let engine = loopback_engine(&temp);
        let (listener, fixture_url) = fixture_listener().await;
        let url = fixture_url.replace("/video.mp4", "/enclosure");
        let item = engine
            .start_download(&url, "Authored", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut initial, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut initial).await;
        initial.write_all(b"HTTP/1.1 302 Found\r\nLocation: /book.lcpl\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
        drop(initial);
        let (mut redirected, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(read_request(&mut redirected)
            .await
            .contains("GET /book.lcpl"));
        redirected.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc").await.unwrap();
        drop(redirected);
        let response = wait_download_terminal(&engine, &item.id).await;
        assert_eq!(response.status, DownloadStatus::Failed);
        assert_eq!(
            response.error_message.as_deref(),
            Some(DOWNLOAD_LICENSE_ERROR)
        );
        assert_eq!(response.downloaded_bytes, 0);
        assert!(!temp
            .path()
            .join("downloads")
            .join(&item.id)
            .join("video.mp4")
            .exists());
    }

    #[tokio::test]
    async fn download_refuses_html_authorization_page_not_a_media_file() {
        let temp = TempDir::new("html-auth-page");
        let engine = loopback_engine(&temp);
        let response = extensionless_fixture_response(
            &engine,
            b"<!doctype html><html><title>Sign in</title></html>",
            "text/html; charset=utf-8",
            4,
        )
        .await;
        assert_eq!(response.status, DownloadStatus::Failed);
        assert!(response.error_message.unwrap().contains("web page"));
        assert_eq!(response.downloaded_bytes, 0);
        assert!(!temp
            .path()
            .join("downloads")
            .join(&response.id)
            .join("video.mp4")
            .exists());
    }

    #[tokio::test]
    async fn download_refuses_final_redirect_to_known_manifest_even_if_mime_is_generic() {
        use tokio::io::AsyncWriteExt;
        let temp = TempDir::new("redirect-manifest");
        let engine = loopback_engine(&temp);
        let (listener, fixture_url) = fixture_listener().await;
        let url = fixture_url.replace("/video.mp4", "/enclosure");
        let item = engine
            .start_download(&url, "Authored", "movie", "mp4", None)
            .await
            .unwrap();
        let (mut initial, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        read_request(&mut initial).await;
        initial.write_all(b"HTTP/1.1 302 Found\r\nLocation: /playlist.m3u8\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
        drop(initial);
        let (mut redirected, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(read_request(&mut redirected)
            .await
            .contains("GET /playlist.m3u8"));
        redirected.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc").await.unwrap();
        drop(redirected);
        let response = wait_download_terminal(&engine, &item.id).await;
        assert_eq!(response.status, DownloadStatus::Failed);
        assert!(response.error_message.unwrap().contains("manifest"));
        assert!(!temp
            .path()
            .join("downloads")
            .join(&item.id)
            .join("video.mp4")
            .exists());
    }

    #[tokio::test]
    async fn download_refuses_html_full_replacement_without_losing_resumable_partial_or_validator()
    {
        use tokio::io::AsyncWriteExt;
        let temp = TempDir::new("html-preserves-partial");
        let engine = loopback_engine(&temp);
        let (listener, url) = fixture_listener().await;
        let paused = partial_fixture(&engine, &listener, &url, "\"stable\"").await;
        let file = PathBuf::from(paused.file_path.as_ref().unwrap());
        let validator = file.parent().unwrap().join(RESUME_VALIDATOR_FILE);
        let previous_tag = fs::read(&validator).unwrap();
        engine.resume_download(&paused.id).await.unwrap();
        let (mut response, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(read_request(&mut response)
            .await
            .to_ascii_lowercase()
            .contains("if-range: \"stable\""));
        let body = b"  <!DOCTYPE html><html><form>Sign in</form></html>";
        response.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n", body.len()).as_bytes()).await.unwrap();
        response.write_all(&body[..5]).await.unwrap();
        tokio::time::sleep(Duration::from_millis(25)).await;
        let _ = response.write_all(&body[5..]).await;
        drop(response);
        let refused = wait_download_terminal(&engine, &paused.id).await;
        assert_eq!(refused.status, DownloadStatus::Failed);
        assert!(refused.error_message.unwrap().contains("web page"));
        assert_eq!(fs::read(&file).unwrap(), b"abc");
        assert_eq!(fs::read(&validator).unwrap(), previous_tag);
        assert_eq!(refused.downloaded_bytes, 3);

        // The previous validator is still suitable for an actual same-resource continuation.
        engine.resume_download(&paused.id).await.unwrap();
        let (mut retry, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = read_request(&mut retry).await.to_ascii_lowercase();
        assert!(request.contains("range: bytes=3-\r\n"));
        assert!(request.contains("if-range: \"stable\"\r\n"));
        retry.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 3\r\nContent-Range: bytes 3-5/6\r\nETag: \"stable\"\r\nConnection: close\r\n\r\ndef").await.unwrap();
        drop(retry);
        let completed = wait_download_terminal(&engine, &paused.id).await;
        assert_eq!(completed.status, DownloadStatus::Completed);
        assert_eq!(fs::read(file).unwrap(), b"abcdef");
    }

    #[tokio::test]
    async fn download_http_access_refusal_identifies_authorization_without_claiming_entitlement() {
        use tokio::io::AsyncWriteExt;
        let temp = TempDir::new("http-access-refusal");
        let engine = loopback_engine(&temp);
        for (status, phrase) in [
            ("401 Unauthorized", "authentication"),
            ("403 Forbidden", "permission"),
        ] {
            let (listener, url) = fixture_listener().await;
            let item = engine
                .start_download(&url, "Authored", "movie", "mp4", None)
                .await
                .unwrap();
            let (mut stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
                .await
                .unwrap()
                .unwrap();
            read_request(&mut stream).await;
            stream
                .write_all(
                    format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                        .as_bytes(),
                )
                .await
                .unwrap();
            drop(stream);
            let response = wait_download_terminal(&engine, &item.id).await;
            assert_eq!(response.status, DownloadStatus::Failed);
            assert!(response.error_message.unwrap().contains(phrase));
            assert!(!temp
                .path()
                .join("downloads")
                .join(&item.id)
                .join("video.mp4")
                .exists());
        }
    }
}
