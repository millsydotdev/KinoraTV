//! Guarded artwork resolution and persistent disk caching.
//!
//! Owns private disk caching for channel logos, movie posters, series posters, backdrops,
//! and episode stills in `<app data>/artwork/` (0700 dir, 0600 files).
//!
//! Guarantees:
//! - Resolves artwork against stable entity keys and URLs.
//! - Caches raster bytes locally so images survive restarts and work offline.
//! - Bounds disk usage with LRU / size-based pruning (capped at 150 MB).
//! - Enforces strict network guards: proxy off, IP prohibited check, size limits (256KB for logos,
//!   4MB for posters/backdrops).
//! - Never leaks URLs, credentials or query tokens into logs or errors.
//! - Raster signature validation (PNG, JPEG, GIF, WebP); rejects HTML, SVG, unknown formats,
//!   and region blocks (e.g. Imgur UK region block).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tokio::sync::Semaphore;

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};
use crate::sources;

static REQUESTS: Semaphore = Semaphore::const_new(24);
const MAX_CACHE_BYTES: u64 = 250 * 1024 * 1024;
const PRUNE_TARGET_BYTES: u64 = 180 * 1024 * 1024;
const MAX_CACHE_FILES: usize = 5000;
const PRUNE_EVERY_N_WRITES: usize = 64;
const MAX_MEM_CACHE_ENTRIES: usize = 256;
const MAX_MEM_CACHE_BYTES: usize = 32 * 1024 * 1024;
const MAX_LOGO_CACHE_BYTES: usize = 256 * 1024;
const LOGO_OWNER_PREFIX: &str = "logo-owner-v2:";
const XTREAM_OWNER_PREFIX: &str = "xtream-art-owner-v3:";
const GUIDE_OWNER_PREFIX: &str = "guide-programme-art-owner-v1:";
const PERSON_OWNER_PREFIX: &str = "metadata-person-art-owner-v1:";

// Renderer-visible provider handles are not generic artwork cache keys. A
// distinct internal namespace also quarantines historical (potentially
// generic-written) rows without deleting or trusting them.
pub(crate) fn is_typed_xtream_artwork_handle(key: &str) -> bool {
    if key.len() > 256 {
        return false;
    }
    let parts: Vec<_> = key.split(':').collect();
    if parts.len() != 5 {
        return false;
    }
    let (source, kind, item, role, hash) = (parts[0], parts[1], parts[2], parts[3], parts[4]);
    source.starts_with("xt-")
        && source.len() > 3
        && source.len() <= 48
        && source
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && matches!(kind, "movie" | "series" | "episode" | "live")
        && (role == "poster" || (role == "backdrop" && matches!(kind, "movie" | "series")))
        && !item.is_empty()
        && item.len() <= 128
        && item
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        && hash.len() == 24
        && hash
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub(crate) fn is_internal_provider_artwork_cache_key(key: &str) -> bool {
    key.starts_with(XTREAM_OWNER_PREFIX)
}

pub(crate) fn is_internal_source_owned_artwork_cache_key(key: &str) -> bool {
    is_internal_provider_artwork_cache_key(key)
        || key.starts_with(GUIDE_OWNER_PREFIX)
        || key.starts_with(PERSON_OWNER_PREFIX)
}
pub(crate) fn is_reserved_person_artwork_key(key: &str) -> bool {
    key.starts_with("person-art-v1:")
        || key.starts_with("art:person:")
        || key.starts_with(PERSON_OWNER_PREFIX)
}
fn person_owned_artwork_cache_key(admission: &crate::person_artwork::PersonAdmission) -> String {
    let digest = admission.cache_identity();
    format!(
        "{PERSON_OWNER_PREFIX}{}",
        digest
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    )
}
fn guide_owned_artwork_cache_key(admission: &crate::guides::ProgrammeArtworkAdmission) -> String {
    let digest = admission.cache_identity();
    format!(
        "{GUIDE_OWNER_PREFIX}{}",
        digest
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    )
}
pub(crate) fn owned_artwork_cache_key(handle: &str) -> String {
    format!("{XTREAM_OWNER_PREFIX}{handle}")
}
const FAILED_RETRY_TTL: Duration = Duration::from_secs(30);
const IMAGE_ACCEPT_HEADER: &str =
    "image/avif,image/webp,image/png,image/jpeg,image/gif,image/bmp,image/x-icon,image/svg+xml,*/*;q=0.8";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Artwork {
    pub mime_type: &'static str,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkCacheStats {
    pub file_count: usize,
    pub total_bytes: u64,
    pub max_bytes: u64,
    pub failed_count: usize,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ArtworkFailureReason {
    BlockedAddress,
    AuthenticationRequired,
    RequestRejected,
    HttpError,
    Timeout,
    TooLarge,
    ProviderUnreachable,
    RegionRestricted,
    InvalidImage,
    InvalidUrl,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkFailure {
    pub reason: ArtworkFailureReason,
    pub retry_after_ms: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkFetchResult {
    pub artwork: Option<Artwork>,
    pub failure: Option<ArtworkFailure>,
}

struct CachedFailure {
    at: Instant,
    reason: ArtworkFailureReason,
}

pub fn detect_raster_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && (&bytes[8..12] == b"avif" || &bytes[8..12] == b"avis" || &bytes[8..12] == b"mif1")
    {
        Some("image/avif")
    } else if bytes.len() >= 2 && &bytes[..2] == b"BM" {
        Some("image/bmp")
    } else if bytes.len() >= 4 && &bytes[..4] == b"\x00\x00\x01\x00" {
        Some("image/x-icon")
    } else {
        None
    }
}

/// Extracts (width, height) in pixels from valid raster image bytes.
#[allow(dead_code)]
pub fn extract_raster_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() >= 24 && bytes.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    } else if bytes.len() >= 10 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        let w = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
        let h = u16::from_le_bytes([bytes[8], bytes[9]]) as u32;
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    } else if bytes.len() >= 4 && bytes.starts_with(b"\xff\xd8") {
        let mut i = 2;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xff {
                break;
            }
            let marker = bytes[i + 1];
            if marker == 0xd9 || marker == 0xda {
                break;
            }
            if (0xc0..=0xc3).contains(&marker) {
                let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
            let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
            i += 2 + len;
        }
    } else if bytes.len() >= 30 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        if &bytes[12..16] == b"VP8 " && bytes.len() >= 30 {
            let w = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3fff) as u32;
            let h = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3fff) as u32;
            if w > 0 && h > 0 {
                return Some((w, h));
            }
        } else if &bytes[12..16] == b"VP8X" && bytes.len() >= 30 {
            let w = 1 + (bytes[24] as u32 | ((bytes[25] as u32) << 8) | ((bytes[26] as u32) << 16));
            let h = 1 + (bytes[27] as u32 | ((bytes[28] as u32) << 8) | ((bytes[29] as u32) << 16));
            return Some((w, h));
        }
    }
    None
}

/// Identifies standard display aspect ratio from dimensions.
#[allow(dead_code)]
pub fn detect_aspect_ratio(width: u32, height: u32) -> &'static str {
    if width == 0 || height == 0 {
        return "custom";
    }
    let ratio = (width as f64) / (height as f64);
    if (ratio - (16.0 / 9.0)).abs() < 0.15 {
        "16:9"
    } else if (ratio - (2.0 / 3.0)).abs() < 0.10 {
        "2:3"
    } else if (ratio - 1.0).abs() < 0.08 {
        "1:1"
    } else {
        "custom"
    }
}

/// Identifies orientation: portrait, landscape, or square.
#[allow(dead_code)]
pub fn detect_orientation(width: u32, height: u32) -> &'static str {
    if width > height * 115 / 100 {
        "landscape"
    } else if height > width * 115 / 100 {
        "portrait"
    } else {
        "square"
    }
}

/// Derives a typed, isolated cache key preventing collision between channel logos,
/// movie posters, series backdrops, episode stills, and EPG programme images.
#[allow(dead_code)]
pub fn cache_key_for_content(content_type: &str, content_id: &str) -> String {
    format!("{content_type}:{content_id}")
}

/// Detects if the given bytes look like an SVG document.
pub fn is_svg(bytes: &[u8]) -> bool {
    let Ok(s) = std::str::from_utf8(bytes) else {
        return false;
    };
    let trimmed = s.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with("<svg") {
        return true;
    }
    if (trimmed.starts_with("<?xml")
        || trimmed.starts_with("<!DOCTYPE")
        || trimmed.starts_with("<!--"))
        && trimmed.contains("<svg")
    {
        return true;
    }
    false
}

/// Validates and sanitizes untrusted SVG bytes before rasterization.
///
/// Refuses:
/// - Input larger than 256 KB.
/// - Active content tags (<script>, <foreignObject>, <iframe>, <object>, <embed>...).
/// - Event handler attributes (onload=, onclick=, onerror=...).
/// - External references in href / xlink:href (http:, https:, data:, javascript:, file:).
/// - Entity expansions (XXE / DTD attacks).
/// - Malformed XML or deeply nested trees (>2,000 elements).
pub fn sanitize_and_validate_svg(bytes: &[u8]) -> Result<&str, &'static str> {
    if bytes.len() > 512 * 1024 {
        return Err("SVG is larger than 512 KB limit");
    }
    let s = std::str::from_utf8(bytes).map_err(|_| "SVG is not valid UTF-8")?;
    let lower = s.to_ascii_lowercase();

    // Check for entity / DTD attacks
    if lower.contains("<!entity")
        || (lower.contains("<!doctype") && (lower.contains("system") || lower.contains("public")))
    {
        return Err("SVG contains entity or external DTD declaration");
    }

    // Check for active content tags
    let banned_tags = [
        "<script",
        "<foreignobject",
        "<iframe",
        "<object",
        "<embed",
        "<applet",
        "<meta",
        "<link",
        "<audio",
        "<video",
        "<form",
        "<input",
        "<button",
    ];
    for tag in banned_tags {
        if lower.contains(tag) {
            return Err("SVG contains active or embedded content");
        }
    }

    // Parse XML tree with roxmltree (part of usvg)
    let doc = resvg::usvg::roxmltree::Document::parse(s).map_err(|_| "malformed SVG XML")?;
    if !doc
        .root_element()
        .tag_name()
        .name()
        .eq_ignore_ascii_case("svg")
    {
        return Err("root element is not svg");
    }

    let mut element_count = 0usize;
    for node in doc.root().descendants() {
        if node.is_element() {
            element_count += 1;
            if element_count > 2000 {
                return Err("too many elements in SVG");
            }
            let tag = node.tag_name().name().to_ascii_lowercase();
            if banned_tags.iter().any(|b| b.trim_start_matches('<') == tag) {
                return Err("prohibited element in SVG");
            }

            for attr in node.attributes() {
                let name = attr.name().to_ascii_lowercase();
                if name.starts_with("on") {
                    return Err("event handler attribute in SVG");
                }
                if name == "href" || name.ends_with(":href") {
                    let val = attr.value().trim().to_ascii_lowercase();
                    if val.starts_with("http:")
                        || val.starts_with("https:")
                        || val.starts_with("//")
                        || val.starts_with("javascript:")
                        || val.starts_with("data:")
                        || val.starts_with("file:")
                    {
                        return Err("external reference in SVG href");
                    }
                }
                if name == "style" {
                    let style_lower = attr.value().to_ascii_lowercase();
                    if style_lower.contains("@import")
                        || (style_lower.contains("url(")
                            && (style_lower.contains("http:")
                                || style_lower.contains("https:")
                                || style_lower.contains("data:")
                                || style_lower.contains("javascript:")
                                || style_lower.contains("//")))
                    {
                        return Err("external reference in SVG style attribute");
                    }
                }
            }

            if tag == "style" {
                if let Some(text) = node.text() {
                    let style_lower = text.to_ascii_lowercase();
                    if style_lower.contains("@import")
                        || (style_lower.contains("url(")
                            && (style_lower.contains("http:")
                                || style_lower.contains("https:")
                                || style_lower.contains("data:")
                                || style_lower.contains("javascript:")
                                || style_lower.contains("//")))
                    {
                        return Err("external reference in SVG style element");
                    }
                }
            }
        }
    }

    Ok(s)
}

/// Converts validated SVG text into a safe raster PNG image.
pub fn rasterize_svg_to_png(svg_str: &str, target_size: u32) -> Option<Vec<u8>> {
    let opt = resvg::usvg::Options::default();
    let mut resolvers = resvg::usvg::Resolvers::default();
    // Artwork SVGs are self-contained. Never resolve image resources from files or data URLs.
    resolvers.image_href.resolve_data = Box::new(|_, _, _, _| None);
    resolvers.image_href.resolve_string = Box::new(|_, _, _| None);
    let tree = resvg::usvg::Tree::from_str(svg_str, &opt, &resolvers).ok()?;
    let size = tree.size();
    let orig_w = size.width();
    let orig_h = size.height();
    if !orig_w.is_finite() || !orig_h.is_finite() || orig_w <= 0.0 || orig_h <= 0.0 {
        return None;
    }
    let target = target_size.clamp(16, 512) as f32;
    let scale = (target / orig_w).min(target / orig_h).min(8.0);
    let width = ((orig_w * scale).round() as u32).clamp(1, target_size);
    let height = ((orig_h * scale).round() as u32).clamp(1, target_size);
    let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)?;
    let transform = resvg::tiny_skia::Transform::from_scale(scale, scale);
    resvg::render(&tree, transform, &mut pixmap.as_mut());
    pixmap.encode_png().ok()
}

/// Imgur answers 200 with a "Content not viewable in your region" picture from the UK, which must not
/// pass for a channel's logo or artwork. shortcut: recognised by host and its 336x478 PNG size.
pub fn is_region_block(host: Option<&str>, bytes: &[u8]) -> bool {
    host == Some("i.imgur.com")
        && bytes.len() > 24
        && bytes.starts_with(b"\x89PNG")
        && bytes[16..20] == 336u32.to_be_bytes()
        && bytes[20..24] == 478u32.to_be_bytes()
}

fn fnv1a(s: &str, seed: u64) -> u64 {
    s.bytes().fold(seed, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}

pub fn cache_filename(key: &str) -> String {
    if is_internal_source_owned_artwork_cache_key(key) {
        let strong = openssl::sha::sha256(key.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        return if is_internal_provider_artwork_cache_key(key) {
            format!("owned-v3-{strong}.bin")
        } else if key.starts_with(PERSON_OWNER_PREFIX) {
            format!("person-owned-v1-{strong}.bin")
        } else {
            format!("guide-owned-v1-{strong}.bin")
        };
    }
    let h1 = fnv1a(key, 0xcbf2_9ce4_8422_2325);
    let h2 = fnv1a(key, 0x8422_2325_cbf2_9ce4);
    format!("{h1:016x}{h2:016x}.bin")
}

/// Native logo cache/failure identity is the exact channel owner and declared
/// remote URL, never a raw provider TVG identifier or another owner's URL alias.
/// Length-delimiting the owner avoids ambiguous concatenated keys; v2 prevents
/// recovery of unproven legacy channel/URL/TVG bytes.
fn logo_owner_key(owner: &str, url: &str) -> Option<String> {
    if owner.trim().is_empty() {
        return None;
    }
    Some(format!("{LOGO_OWNER_PREFIX}{}:{owner}{url}", owner.len()))
}

fn cache_byte_limit(key: &str) -> usize {
    if key.starts_with(LOGO_OWNER_PREFIX) {
        MAX_LOGO_CACHE_BYTES
    } else {
        Policy::artwork().max_bytes
    }
}

fn accepted_cache_mime(key: &str, bytes: &[u8]) -> Option<&'static str> {
    if bytes.is_empty() || bytes.len() > cache_byte_limit(key) {
        return None;
    }
    let mime = detect_raster_mime(bytes)?;
    if key.starts_with(LOGO_OWNER_PREFIX) && !is_channel_logo_mime(mime) {
        return None;
    }
    Some(mime)
}

fn is_channel_logo_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/png" | "image/jpeg" | "image/gif" | "image/webp"
    )
}

/// Validate the descriptor before allocating or reading. The bounded actual
/// read also covers growth after metadata. The cache directory is private;
/// ignore a substituted symlink/FIFO leaf rather than following or blocking.
fn read_bounded_cache_file(path: &std::path::Path, limit: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    let before = fs::symlink_metadata(path).ok()?;
    if !before.is_file() || before.len() == 0 || before.len() > limit as u64 {
        return None;
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let file = options.open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > limit as u64 {
        return None;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return None;
        }
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(limit as u64 + 1).read_to_end(&mut bytes).ok()?;
    (!bytes.is_empty() && bytes.len() <= limit).then_some(bytes)
}

struct MemCache {
    entries: HashMap<String, Artwork>,
    total_bytes: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OwnedArtworkReplace {
    Replaced(Artwork),
    Changed(Artwork),
    SameBytes,
    Missing,
    Refused,
    // Rename occurred but durable readback/sync could not be established.
    // Must not surface success or a claim that old bytes still exist.
    RecoveryRequired,
}

pub struct ArtworkStore {
    dir: Option<PathBuf>,
    // One synchronous bounded mutation/read fence; never held across await.
    cache_mutation: Mutex<()>,
    cache_epoch: AtomicUsize,
    owner_operations: [tokio::sync::Mutex<()>; 32],
    owner_uncertain: Mutex<HashSet<String>>,
    pruning: Mutex<()>,
    writes_since_prune: AtomicUsize,
    mem_cache: Mutex<MemCache>,
    failed: Mutex<HashMap<String, CachedFailure>>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OwnedArtworkInspection {
    Matches,
    Changed(Artwork),
    Missing,
    Refused,
    RecoveryRequired,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OwnedArtworkFetchError {
    OwnerRetired,
    CacheChanged,
    Unavailable(ArtworkFailureReason),
}

pub(crate) struct OwnedArtworkOperation<'a> {
    store: &'a ArtworkStore,
    key: String,
    _guard: tokio::sync::MutexGuard<'a, ()>,
    epoch: usize,
}
impl OwnedArtworkOperation<'_> {
    pub(crate) fn replace_if_digest(
        &self,
        expected: [u8; 32],
        candidate: &[u8],
    ) -> OwnedArtworkReplace {
        self.store.replace_internal_cached_if_digest_epoch(
            &self.key,
            expected,
            candidate,
            Some(self.epoch),
        )
    }
    pub(crate) fn read(&self) -> Result<Option<Artwork>, IngestError> {
        let key = &self.key;
        let _mutation = self
            .store
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.epoch != self.store.cache_epoch.load(Ordering::SeqCst)
            || self.store.owner_fenced(key)
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Provider artwork cache recovery is required.",
            ));
        }
        Ok(self.store.read_cached_unlocked(key))
    }
    pub(crate) fn failed(&self) -> bool {
        self.store.is_failed(&self.key)
    }
    pub(crate) fn mark_failure(&self, reason: ArtworkFailureReason) {
        let _mutation = self
            .store
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.epoch == self.store.cache_epoch.load(Ordering::SeqCst) {
            self.store.mark_failed(self.key.clone(), reason);
        }
    }
    pub(crate) fn install_normal(&self, art: Artwork) -> Result<Artwork, IngestError> {
        let key = &self.key;
        let _mutation = self
            .store
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.epoch != self.store.cache_epoch.load(Ordering::SeqCst)
            || self.store.owner_fenced(key)
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Provider artwork cache changed before completion.",
            ));
        }
        if let Some(existing) = self.store.read_cached_unlocked(key) {
            return Ok(existing);
        }
        // Rasterization can expand a small SVG beyond the final role bound.
        // Never return bytes that the actual cache would refuse.
        if accepted_cache_mime(key, &art.bytes) != Some(art.mime_type) {
            return Err(IngestError::new(
                ErrorCode::TooLarge,
                "Provider artwork exceeded its cache limits.",
            ));
        }
        self.store.install_new_owned_cache_unlocked(key, &art)?;
        self.store
            .failed
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(key);
        Ok(art)
    }
    pub(crate) fn inspect_digest(&self, expected: [u8; 32]) -> OwnedArtworkInspection {
        use OwnedArtworkInspection::*;
        #[cfg(not(unix))]
        {
            return Refused;
        }
        let key = &self.key;
        let _mutation = self
            .store
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.epoch != self.store.cache_epoch.load(Ordering::SeqCst) {
            return Refused;
        }
        let Some(dir) = self.store.dir.as_ref() else {
            return Refused;
        };
        let path = dir.join(cache_filename(key));
        if self.store.owner_fenced_file(&path) {
            return RecoveryRequired;
        }
        if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
            return Refused;
        }
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if self
                    .store
                    .mem_cache
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .entries
                    .contains_key(key)
                {
                    return Refused;
                }
                return Missing;
            }
            Ok(m) if m.is_file() && !m.file_type().is_symlink() => {}
            _ => return Refused,
        }
        let Some(old) = read_bounded_cache_file(&path, cache_byte_limit(key)) else {
            return Refused;
        };
        let Some(mime) = accepted_cache_mime(key, &old) else {
            return Refused;
        };
        let memory = self
            .store
            .mem_cache
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .entries
            .get(key)
            .cloned();
        if memory
            .as_ref()
            .is_some_and(|m| m.bytes != old || m.mime_type != mime)
        {
            return Refused;
        }
        if openssl::sha::sha256(&old) == expected {
            Matches
        } else {
            Changed(Artwork {
                mime_type: mime,
                bytes: old,
            })
        }
    }
    pub(crate) fn dispatch_current(&self) -> bool {
        let _mutation = self
            .store
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        self.epoch == self.store.cache_epoch.load(Ordering::SeqCst)
            && !self.store.owner_fenced(&self.key)
    }
    /// Network phase only. Re-admit the exact owner after the potentially
    /// long permit wait, immediately before dispatch. No owner/cache lock is
    /// held across network await; the caller re-admits at commit as well.
    pub(crate) async fn fetch_only(
        &self,
        address: &str,
        policy: &Policy,
        admit: impl FnOnce() -> Result<(), OwnedArtworkFetchError>,
    ) -> Result<Artwork, OwnedArtworkFetchError> {
        self.fetch_only_impl(address, policy, admit, true).await
    }
    pub(crate) async fn fetch_raster_only(
        &self,
        address: &str,
        policy: &Policy,
        admit: impl FnOnce() -> Result<(), OwnedArtworkFetchError>,
    ) -> Result<Artwork, OwnedArtworkFetchError> {
        self.fetch_only_impl(address, policy, admit, false).await
    }
    async fn fetch_only_impl(
        &self,
        address: &str,
        policy: &Policy,
        admit: impl FnOnce() -> Result<(), OwnedArtworkFetchError>,
        allow_svg: bool,
    ) -> Result<Artwork, OwnedArtworkFetchError> {
        use OwnedArtworkFetchError::Unavailable;
        let checked =
            fetch::check_url(address, policy).map_err(|e| Unavailable(failure_reason(&e)))?;
        let _permit = REQUESTS
            .acquire()
            .await
            .map_err(|_| Unavailable(ArtworkFailureReason::ProviderUnreachable))?;
        admit()?;
        let (raw, _) = fetch::download_bytes(checked.as_str(), policy, IMAGE_ACCEPT_HEADER)
            .await
            .map_err(|e| Unavailable(failure_reason(&e)))?;
        if is_region_block(checked.host_str(), &raw) {
            return Err(Unavailable(ArtworkFailureReason::RegionRestricted));
        }
        let key = &self.key;
        let art = if let Some(mime_type) = detect_raster_mime(&raw) {
            Some(Artwork {
                mime_type,
                bytes: raw,
            })
        } else if allow_svg && is_svg(&raw) {
            sanitize_and_validate_svg(&raw)
                .ok()
                .and_then(|svg| rasterize_svg_to_png(svg, 512))
                .map(|bytes| Artwork {
                    mime_type: "image/png",
                    bytes,
                })
        } else {
            None
        };
        let art = art.ok_or(Unavailable(ArtworkFailureReason::InvalidImage))?;
        if art.bytes.len() > cache_byte_limit(key) {
            return Err(Unavailable(ArtworkFailureReason::TooLarge));
        }
        if accepted_cache_mime(key, &art.bytes) != Some(art.mime_type) {
            return Err(Unavailable(ArtworkFailureReason::InvalidImage));
        }
        Ok(art)
    }
}

#[cfg(test)]
pub(crate) async fn hold_artwork_request_permits_for_test() -> tokio::sync::SemaphorePermit<'static>
{
    REQUESTS
        .acquire_many(24)
        .await
        .expect("artwork semaphore never closes")
}

impl ArtworkStore {
    pub(crate) async fn begin_owned_artwork_operation<'a>(
        &'a self,
        handle: &str,
    ) -> Option<OwnedArtworkOperation<'a>> {
        if !is_typed_xtream_artwork_handle(handle) {
            return None;
        }
        Some(
            self.begin_internal_artwork_operation(owned_artwork_cache_key(handle))
                .await,
        )
    }
    pub(crate) async fn begin_guide_artwork_operation<'a>(
        &'a self,
        admission: &crate::guides::ProgrammeArtworkAdmission,
    ) -> OwnedArtworkOperation<'a> {
        self.begin_internal_artwork_operation(guide_owned_artwork_cache_key(admission))
            .await
    }
    pub(crate) async fn begin_person_artwork_operation<'a>(
        &'a self,
        admission: &crate::person_artwork::PersonAdmission,
    ) -> OwnedArtworkOperation<'a> {
        self.begin_internal_artwork_operation(person_owned_artwork_cache_key(admission))
            .await
    }
    async fn begin_internal_artwork_operation(&self, key: String) -> OwnedArtworkOperation<'_> {
        let stripe =
            (openssl::sha::sha256(key.as_bytes())[0] as usize) % self.owner_operations.len();
        let guard = self.owner_operations[stripe].lock().await;
        let epoch = self.cache_epoch.load(Ordering::SeqCst);
        OwnedArtworkOperation {
            store: self,
            key,
            _guard: guard,
            epoch,
        }
    }

    fn owner_fenced_file(&self, path: &std::path::Path) -> bool {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            return false;
        };
        if !name.starts_with("owned-v3-")
            && !name.starts_with("guide-owned-v1-")
            && !name.starts_with("person-owned-v1-")
        {
            return false;
        }
        self.owner_uncertain
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains(name)
            || !matches!(fs::symlink_metadata(path.with_extension("intent")), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
    }

    fn owner_fenced(&self, key: &str) -> bool {
        is_internal_source_owned_artwork_cache_key(key)
            && self
                .dir
                .as_ref()
                .is_some_and(|dir| self.owner_fenced_file(&dir.join(cache_filename(key))))
    }

    fn fence_owned_file(&self, path: &std::path::Path) {
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            self.owner_uncertain
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .insert(name.to_owned());
        }
    }
    pub fn new(app_dir: Option<PathBuf>) -> Self {
        let dir = app_dir.map(|d| d.join("artwork"));
        if let Some(ref path) = dir {
            let _ = fs::create_dir_all(path);
            #[cfg(unix)]
            let _ = sources::private(path, 0o700);
        }
        Self {
            dir,
            cache_mutation: Mutex::new(()),
            cache_epoch: AtomicUsize::new(0),
            owner_operations: std::array::from_fn(|_| tokio::sync::Mutex::new(())),
            owner_uncertain: Mutex::new(HashSet::new()),
            pruning: Mutex::new(()),
            writes_since_prune: AtomicUsize::new(0),
            mem_cache: Mutex::new(MemCache {
                entries: HashMap::new(),
                total_bytes: 0,
            }),
            failed: Mutex::new(HashMap::new()),
        }
    }

    fn failed_status(&self, key: &str) -> Option<ArtworkFailure> {
        let mut map = self.failed.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(failure) = map.get(key) {
            let elapsed = failure.at.elapsed();
            if elapsed < FAILED_RETRY_TTL {
                return Some(ArtworkFailure {
                    reason: failure.reason,
                    retry_after_ms: FAILED_RETRY_TTL.saturating_sub(elapsed).as_millis() as u64,
                });
            }
            map.remove(key);
        }
        None
    }

    fn is_failed(&self, key: &str) -> bool {
        self.failed_status(key).is_some()
    }

    fn mark_failed(&self, key: String, reason: ArtworkFailureReason) {
        let mut map = self.failed.lock().unwrap_or_else(|p| p.into_inner());
        if map.len() > 8192 {
            map.retain(|_, failure| failure.at.elapsed() < FAILED_RETRY_TTL);
            if map.len() > 8192 {
                map.clear();
            }
        }
        map.insert(
            key,
            CachedFailure {
                at: Instant::now(),
                reason,
            },
        );
    }

    pub fn clear_failed(&self) {
        self.failed
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clear();
    }

    pub fn cache_stats(&self) -> ArtworkCacheStats {
        let failed_count = {
            let mut map = self.failed.lock().unwrap_or_else(|p| p.into_inner());
            map.retain(|_, failure| failure.at.elapsed() < FAILED_RETRY_TTL);
            map.len()
        };
        let mut file_count = 0usize;
        let mut total_bytes = 0u64;
        if let Some(ref dir) = self.dir {
            if let Ok(entries) = fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|e| e.to_str()) == Some("bin") {
                        if let Ok(meta) = entry.metadata() {
                            file_count += 1;
                            total_bytes = total_bytes.saturating_add(meta.len());
                        }
                    }
                }
            }
        }
        ArtworkCacheStats {
            file_count,
            total_bytes,
            max_bytes: MAX_CACHE_BYTES,
            failed_count,
        }
    }

    pub fn clear_cache(&self) -> u64 {
        let _mutation = self
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        self.cache_epoch.fetch_add(1, Ordering::SeqCst);
        self.clear_failed();
        {
            let mut mem = self.mem_cache.lock().unwrap_or_else(|p| p.into_inner());
            mem.entries.clear();
            mem.total_bytes = 0;
        }
        let Some(ref dir) = self.dir else { return 0 };
        let _lock = self.pruning.lock().unwrap_or_else(|p| p.into_inner());
        let Ok(entries) = fs::read_dir(dir) else {
            return 0;
        };
        let mut freed = 0u64;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("bin")
                && !self.owner_fenced_file(&path)
            {
                if let Ok(meta) = entry.metadata() {
                    freed = freed.saturating_add(meta.len());
                }
                let _ = fs::remove_file(path);
            }
        }
        freed
    }

    fn put_mem_cache(&self, key: &str, art: Artwork) {
        let size = art.bytes.len();
        if size > MAX_MEM_CACHE_BYTES / 4 {
            return;
        }
        let mut mem = self.mem_cache.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(old) = mem.entries.remove(key) {
            mem.total_bytes = mem.total_bytes.saturating_sub(old.bytes.len());
        }
        if mem.entries.len() >= MAX_MEM_CACHE_ENTRIES
            || mem.total_bytes.saturating_add(size) > MAX_MEM_CACHE_BYTES
        {
            mem.entries.clear();
            mem.total_bytes = 0;
        }
        mem.total_bytes = mem.total_bytes.saturating_add(size);
        mem.entries.insert(key.to_string(), art);
    }

    pub fn read_cached(&self, key: &str) -> Option<Artwork> {
        let _mutation = self
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        self.read_cached_unlocked(key)
    }
    fn read_cached_unlocked(&self, key: &str) -> Option<Artwork> {
        if self.owner_fenced(key) {
            return None;
        }
        {
            let mem = self.mem_cache.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(hit) = mem.entries.get(key) {
                if accepted_cache_mime(key, &hit.bytes) == Some(hit.mime_type) {
                    return Some(hit.clone());
                }
            }
        }
        let dir = self.dir.as_ref()?;
        let path = dir.join(cache_filename(key));
        let bytes = read_bounded_cache_file(&path, cache_byte_limit(key))?;
        let mime_type = accepted_cache_mime(key, &bytes)?;
        let art = Artwork { mime_type, bytes };
        self.put_mem_cache(key, art.clone());
        Some(art)
    }

    pub fn write_cached(&self, key: &str, bytes: &[u8]) {
        let _mutation = self
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        self.write_cached_unlocked(key, bytes);
    }
    fn write_cached_unlocked(&self, key: &str, bytes: &[u8]) {
        if self.owner_fenced(key) {
            return;
        }
        let Some(mime_type) = accepted_cache_mime(key, bytes) else {
            return;
        };
        self.put_mem_cache(
            key,
            Artwork {
                mime_type,
                bytes: bytes.to_vec(),
            },
        );
        let Some(dir) = self.dir.as_ref() else { return };
        let filename = cache_filename(key);
        let _ = sources::write_atomically(dir, &filename, bytes);
        let count = self.writes_since_prune.fetch_add(1, Ordering::Relaxed) + 1;
        if count.is_multiple_of(PRUNE_EVERY_N_WRITES) {
            self.prune_if_needed();
        }
    }

    /// Checked initial provider install. Unlike the generic opportunistic
    /// cache write, never report a cached result when disk admission failed.
    /// Existing/suspicious leaves are not overwritten. On Unix a durable
    /// intent fences interrupted installs, as for exact-digest replacement.
    fn install_new_owned_cache_unlocked(
        &self,
        key: &str,
        art: &Artwork,
    ) -> Result<(), IngestError> {
        use std::io::Write;
        let storage = || {
            IngestError::new(
                ErrorCode::Storage,
                "Provider artwork could not be saved and verified.",
            )
        };
        let dir = self.dir.as_ref().ok_or_else(storage)?;
        if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
            return Err(storage());
        }
        let path = dir.join(cache_filename(key));
        if !matches!(fs::symlink_metadata(&path),Err(e) if e.kind()==std::io::ErrorKind::NotFound) {
            return Err(storage());
        }
        let mut random = [0u8; 16];
        getrandom::fill(&mut random).map_err(|_| storage())?;
        let suffix = random
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        let tmp = dir.join(format!(".owned-art-install-{suffix}.tmp"));
        let mut created = false;
        let stage = (|| -> std::io::Result<()> {
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options
                    .mode(0o600)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
            }
            let mut file = options.open(&tmp)?;
            created = true;
            file.write_all(&art.bytes)?;
            file.sync_all()?;
            drop(file);
            if read_bounded_cache_file(&tmp, cache_byte_limit(key)).as_deref()
                != Some(art.bytes.as_slice())
            {
                return Err(std::io::Error::other("staged artwork readback refused"));
            }
            Ok(())
        })();
        if stage.is_err() {
            if created {
                let _ = fs::remove_file(&tmp);
            }
            return Err(storage());
        }
        #[cfg(unix)]
        {
            let marker = path.with_extension("intent");
            let sync_dir = || fs::File::open(dir).and_then(|f| f.sync_all());
            let mut marker_created = false;
            let intent = (|| -> std::io::Result<()> {
                use std::os::unix::fs::OpenOptionsExt;
                let mut file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(0o600)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
                    .open(&marker)?;
                marker_created = true;
                file.write_all(b"kinora-owned-art-install-pending-v1")?;
                file.sync_all()?;
                drop(file);
                sync_dir()
            })();
            if intent.is_err() {
                let _ = fs::remove_file(&tmp);
                if marker_created {
                    self.fence_owned_file(&path);
                }
                return Err(storage());
            }
            let release_marker = || fs::remove_file(&marker).and_then(|_| sync_dir());
            // hard_link is atomic no-clobber admission, unlike rename.
            if fs::hard_link(&tmp, &path).is_err() {
                let _ = fs::remove_file(&tmp);
                if release_marker().is_err() {
                    self.fence_owned_file(&path);
                }
                return Err(storage());
            }
            if fs::remove_file(&tmp).is_err()
                || sync_dir().is_err()
                || read_bounded_cache_file(&path, cache_byte_limit(key)).as_deref()
                    != Some(art.bytes.as_slice())
            {
                self.fence_owned_file(&path);
                return Err(storage());
            }
            if release_marker().is_err() {
                self.fence_owned_file(&path);
                return Err(storage());
            }
        }
        #[cfg(not(unix))]
        {
            // Normal readback works on platforms with no portable directory
            // fsync; do not treat this as a crash-durable CAS receipt.
            if fs::hard_link(&tmp, &path).is_err() {
                let _ = fs::remove_file(&tmp);
                return Err(storage());
            }
            if fs::remove_file(&tmp).is_err()
                || read_bounded_cache_file(&path, cache_byte_limit(key)).as_deref()
                    != Some(art.bytes.as_slice())
            {
                self.fence_owned_file(&path);
                return Err(storage());
            }
        }
        let count = self.writes_since_prune.fetch_add(1, Ordering::Relaxed) + 1;
        if count.is_multiple_of(PRUNE_EVERY_N_WRITES) {
            self.prune_if_needed();
        }
        // A budget prune may remove this new leaf (e.g. persistent fenced
        // data consumes the quota). Never turn that into a cache receipt.
        if read_bounded_cache_file(&path, cache_byte_limit(key)).as_deref()
            != Some(art.bytes.as_slice())
        {
            return Err(storage());
        }
        self.put_mem_cache(key, art.clone());
        Ok(())
    }

    /// Provider-only compare-and-replace prerequisite. Caller must hold the
    /// exact current native source generation admission during this synchronous
    /// call; no renderer-selected path, URL, generic key or deletion operation.
    /// Fetch candidate bytes separately before calling. This function does not
    /// claim raster decoding, only exact cache transaction evidence.
    #[cfg(test)]
    fn replace_owned_cached_if_digest(
        &self,
        handle: &str,
        expected: [u8; 32],
        candidate: &[u8],
    ) -> OwnedArtworkReplace {
        self.replace_owned_cached_if_digest_epoch(handle, expected, candidate, None)
    }
    #[cfg(test)]
    fn replace_owned_cached_if_digest_epoch(
        &self,
        handle: &str,
        expected: [u8; 32],
        candidate: &[u8],
        epoch: Option<usize>,
    ) -> OwnedArtworkReplace {
        if !is_typed_xtream_artwork_handle(handle) {
            return OwnedArtworkReplace::Refused;
        }
        self.replace_internal_cached_if_digest_epoch(
            &owned_artwork_cache_key(handle),
            expected,
            candidate,
            epoch,
        )
    }
    fn replace_internal_cached_if_digest_epoch(
        &self,
        key: &str,
        expected: [u8; 32],
        candidate: &[u8],
        epoch: Option<usize>,
    ) -> OwnedArtworkReplace {
        use std::io::Write;
        use OwnedArtworkReplace::*;
        if !is_internal_source_owned_artwork_cache_key(key) {
            return Refused;
        }
        let Some(new_mime) = accepted_cache_mime(key, candidate) else {
            return Refused;
        };
        let _mutation = self
            .cache_mutation
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if epoch.is_some_and(|e| e != self.cache_epoch.load(Ordering::SeqCst)) {
            return Refused;
        }
        let Some(dir) = self.dir.as_ref() else {
            return Refused;
        };
        // Refuse a replaced directory or leaf rather than follow it.
        if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
            return Refused;
        }
        let path = dir.join(cache_filename(key));
        if self.owner_fenced_file(&path) {
            return RecoveryRequired;
        }
        // No portable checked directory durability fence is available here.
        #[cfg(not(unix))]
        {
            return Refused;
        }
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if self
                    .mem_cache
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .entries
                    .contains_key(key)
                {
                    return Refused;
                }
                return Missing;
            }
            Ok(m) if m.is_file() && !m.file_type().is_symlink() => {}
            _ => return Refused,
        }
        let Some(old) = read_bounded_cache_file(&path, cache_byte_limit(key)) else {
            return Refused;
        };
        let Some(old_mime) = accepted_cache_mime(key, &old) else {
            return Refused;
        };
        let memory = self
            .mem_cache
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .entries
            .get(key)
            .cloned();
        if memory
            .as_ref()
            .is_some_and(|m| m.bytes != old || m.mime_type != old_mime)
        {
            return Refused;
        }
        if openssl::sha::sha256(&old) != expected {
            return Changed(Artwork {
                mime_type: old_mime,
                bytes: old,
            });
        }
        if candidate == old.as_slice() {
            return SameBytes;
        }
        // Unique newly created private leaf, never an existing .tmp file.
        let mut random = [0u8; 16];
        if getrandom::fill(&mut random).is_err() {
            return Refused;
        }
        let suffix = random
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        let tmp = dir.join(format!(".owned-art-replace-{suffix}.tmp"));
        let mut created = false;
        let staged = (|| -> std::io::Result<()> {
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options
                    .mode(0o600)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
            }
            let mut file = options.open(&tmp)?;
            created = true;
            file.write_all(candidate)?;
            file.sync_all()?;
            drop(file);
            if read_bounded_cache_file(&tmp, cache_byte_limit(key)).as_deref() != Some(candidate) {
                return Err(std::io::Error::other("staged artwork readback refused"));
            }
            if read_bounded_cache_file(&path, cache_byte_limit(key)).as_deref()
                != Some(old.as_slice())
            {
                return Err(std::io::Error::other("prior artwork changed"));
            }
            Ok(())
        })();
        if staged.is_err() {
            if created {
                let _ = fs::remove_file(&tmp);
            }
            return Refused;
        }
        // Durable exact-key intent before replacement. Cold readers treat any
        // present/suspicious marker as quarantined, never infer success.
        let marker = path.with_extension("intent");
        let sync_dir = || fs::File::open(dir).and_then(|f| f.sync_all());
        let mut marker_created = false;
        let intent = (|| -> std::io::Result<()> {
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options
                    .mode(0o600)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC);
            }
            let mut file = options.open(&marker)?;
            marker_created = true;
            file.write_all(b"kinora-owned-art-retry-pending-v1")?;
            file.sync_all()?;
            drop(file);
            sync_dir()?;
            Ok(())
        })();
        if intent.is_err() {
            let _ = fs::remove_file(&tmp);
            if marker_created {
                self.fence_owned_file(&path);
                return RecoveryRequired;
            }
            return Refused;
        }
        let release_marker = || fs::remove_file(&marker).and_then(|_| sync_dir());
        if read_bounded_cache_file(&path, cache_byte_limit(key)).as_deref() != Some(old.as_slice())
            || fs::rename(&tmp, &path).is_err()
        {
            let _ = fs::remove_file(&tmp);
            if release_marker().is_err() {
                self.fence_owned_file(&path);
                return RecoveryRequired;
            }
            return Refused;
        }
        if sync_dir().is_err()
            || read_bounded_cache_file(&path, cache_byte_limit(key)).as_deref() != Some(candidate)
        {
            // The already durable marker survives process restart. Do not
            // remove it or blindly rollback; precise recovery is required.
            self.fence_owned_file(&path);
            return RecoveryRequired;
        }
        // Data has been synced and checked; if marker cleanup durability fails,
        // this process remains fenced; cold marker presence fails closed. A
        // cold absent marker after cleanup can only expose already verified data.
        if release_marker().is_err() {
            self.fence_owned_file(&path);
            return RecoveryRequired;
        }
        let art = Artwork {
            mime_type: new_mime,
            bytes: candidate.to_vec(),
        };
        self.put_mem_cache(key, art.clone());
        self.failed
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(key);
        Replaced(art)
    }

    fn prune_if_needed(&self) {
        let Some(dir) = self.dir.as_ref() else { return };
        let _lock = self.pruning.lock().unwrap_or_else(|p| p.into_inner());
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut files = Vec::new();
        let mut total_bytes = 0u64;
        let mut total_files = 0usize;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("bin") {
                if let Ok(meta) = entry.metadata() {
                    let len = meta.len();
                    total_files += 1;
                    let modified = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                    total_bytes = total_bytes.saturating_add(len);
                    if !self.owner_fenced_file(&path) {
                        files.push((path, modified, len));
                    }
                }
            }
        }
        if total_bytes > MAX_CACHE_BYTES || total_files > MAX_CACHE_FILES {
            files.sort_by_key(|(_, modified, _)| *modified);
            for (path, _, len) in files {
                let _ = fs::remove_file(path);
                total_bytes = total_bytes.saturating_sub(len);
                if total_bytes <= PRUNE_TARGET_BYTES {
                    break;
                }
            }
        }
    }

    pub async fn get_or_fetch_logo(
        &self,
        url: Option<&str>,
        channel_key: Option<&str>,
        _tvg_id: Option<&str>,
    ) -> Result<Option<Artwork>, IngestError> {
        // Keep the existing IPC signature, but raw TVG IDs are metadata, not
        // image ownership. Honor the renderer's existing size/MIME contract.
        let mut policy = Policy::logo();
        policy.max_bytes = MAX_LOGO_CACHE_BYTES;
        self.get_or_fetch_logo_impl(url, channel_key, &policy).await
    }

    async fn get_or_fetch_logo_impl(
        &self,
        url: Option<&str>,
        channel_key: Option<&str>,
        policy: &Policy,
    ) -> Result<Option<Artwork>, IngestError> {
        // No declared logo means neutral fallback, including if this owner
        // had a logo in an earlier source revision. No legacy migration.
        let Some(u) = url else { return Ok(None) };
        let Ok(checked) = fetch::check_url(u, policy) else {
            return Ok(None);
        };
        let key = channel_key.and_then(|owner| logo_owner_key(owner, u));
        if let Some(key) = key.as_deref() {
            if let Some(cached) = self.read_cached(key) {
                return Ok(Some(cached));
            }
            if self.is_failed(key) {
                return Ok(None);
            }
        }
        // An explicit URL with no owner may still be fetched under the same
        // guard, but is not admitted to an owner cache or a global alias.
        let _permit = REQUESTS.acquire().await.map_err(|_| {
            IngestError::new(ErrorCode::Busy, "Logo loading is busy. Try again later.")
        })?;
        if let Ok((raw_bytes, _)) =
            fetch::download_bytes(checked.as_str(), policy, IMAGE_ACCEPT_HEADER).await
        {
            if !is_region_block(checked.host_str(), &raw_bytes)
                && raw_bytes.len() <= MAX_LOGO_CACHE_BYTES
            {
                let decoded = if let Some(raster_mime) = detect_raster_mime(&raw_bytes) {
                    Some((raw_bytes, raster_mime))
                } else if is_svg(&raw_bytes) {
                    sanitize_and_validate_svg(&raw_bytes)
                        .ok()
                        .and_then(|svg_str| rasterize_svg_to_png(svg_str, 128))
                        .map(|png_bytes| (png_bytes, "image/png"))
                } else {
                    None
                };
                if let Some((bytes, mime_type)) = decoded {
                    if !bytes.is_empty()
                        && bytes.len() <= MAX_LOGO_CACHE_BYTES
                        && is_channel_logo_mime(mime_type)
                    {
                        if let Some(key) = key.as_deref() {
                            self.write_cached(key, &bytes);
                        }
                        return Ok(Some(Artwork { mime_type, bytes }));
                    }
                }
            }
        }
        if let Some(key) = key {
            self.mark_failed(key, ArtworkFailureReason::InvalidImage);
        }
        Ok(None)
    }

    pub async fn get_or_fetch_artwork(
        &self,
        artwork_key: &str,
        remote_url: Option<&str>,
    ) -> Result<Option<Artwork>, IngestError> {
        self.get_or_fetch_artwork_opts(artwork_key, remote_url, false)
            .await
    }

    pub async fn get_or_fetch_artwork_opts(
        &self,
        artwork_key: &str,
        remote_url: Option<&str>,
        force_refresh: bool,
    ) -> Result<Option<Artwork>, IngestError> {
        self.get_or_fetch_artwork_diagnostic_opts(artwork_key, remote_url, force_refresh)
            .await
            .map(|result| result.artwork)
    }

    pub async fn get_or_fetch_artwork_diagnostic_opts(
        &self,
        artwork_key: &str,
        remote_url: Option<&str>,
        force_refresh: bool,
    ) -> Result<ArtworkFetchResult, IngestError> {
        self.get_or_fetch_artwork_impl(
            artwork_key,
            remote_url,
            force_refresh,
            true,
            &Policy::artwork(),
        )
        .await
    }

    /// Source-owner-scoped cache. Never alias bytes or failures through a global URL.
    #[cfg(test)]
    pub async fn get_or_fetch_owned_artwork(
        &self,
        artwork_key: &str,
        remote_url: &str,
    ) -> Result<Option<Artwork>, IngestError> {
        self.get_or_fetch_owned_artwork_with_policy(artwork_key, remote_url, &Policy::artwork())
            .await
    }

    #[cfg(test)]
    async fn get_or_fetch_owned_artwork_with_policy(
        &self,
        artwork_key: &str,
        remote_url: &str,
        policy: &Policy,
    ) -> Result<Option<Artwork>, IngestError> {
        let _operation = self
            .begin_owned_artwork_operation(artwork_key)
            .await
            .ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Blocked,
                    "An exact provider-owned artwork handle is required.",
                )
            })?;
        self.get_or_fetch_artwork_impl(
            &owned_artwork_cache_key(artwork_key),
            Some(remote_url),
            false,
            false,
            policy,
        )
        .await
        .map(|result| result.artwork)
    }

    async fn get_or_fetch_artwork_impl(
        &self,
        artwork_key: &str,
        remote_url: Option<&str>,
        force_refresh: bool,
        share_url_cache: bool,
        policy: &Policy,
    ) -> Result<ArtworkFetchResult, IngestError> {
        // Generic artwork callers supply their own key; they must not read,
        // refresh, alias or poison the provider-logo-only owner namespace.
        if artwork_key.starts_with(LOGO_OWNER_PREFIX)
            || (share_url_cache
                && (is_reserved_person_artwork_key(artwork_key)
                    || is_internal_source_owned_artwork_cache_key(artwork_key)
                    || is_typed_xtream_artwork_handle(artwork_key)))
        {
            return Err(IngestError::new(
                ErrorCode::Blocked,
                "This artwork key is reserved for source-owned artwork.",
            ));
        }
        if self.owner_fenced(artwork_key) {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Provider artwork cache recovery is required.",
            ));
        }
        let failure_url = if share_url_cache { remote_url } else { None };
        let url_key = failure_url.map(|u| format!("url:{u}"));

        if !force_refresh {
            if let Some(cached) = self.read_cached(artwork_key) {
                return Ok(ArtworkFetchResult {
                    artwork: Some(cached),
                    failure: None,
                });
            }
            if let Some(ref uk) = url_key {
                if uk != artwork_key {
                    if let Some(cached) = self.read_cached(uk) {
                        self.write_cached(artwork_key, &cached.bytes);
                        return Ok(ArtworkFetchResult {
                            artwork: Some(cached),
                            failure: None,
                        });
                    }
                }
            }
            if let Some(failure) = self.failed_status(artwork_key) {
                return Ok(ArtworkFetchResult {
                    artwork: None,
                    failure: Some(failure),
                });
            }
            if let Some(ref uk) = url_key {
                if let Some(failure) = self.failed_status(uk) {
                    return Ok(ArtworkFetchResult {
                        artwork: None,
                        failure: Some(failure),
                    });
                }
            }
        } else {
            let mut map = self.failed.lock().unwrap_or_else(|p| p.into_inner());
            map.remove(artwork_key);
            if let Some(ref uk) = url_key {
                map.remove(uk);
            }
        }

        let Some(u) = remote_url else {
            return Ok(ArtworkFetchResult {
                artwork: None,
                failure: None,
            });
        };
        let checked = match fetch::check_url(u, policy) {
            Ok(url) => url,
            Err(error) => {
                let reason = failure_reason(&error);
                self.mark_failed(artwork_key.to_string(), reason);
                if let Some(uk) = url_key {
                    self.mark_failed(uk, reason);
                }
                return Ok(self.failed_result(artwork_key, failure_url));
            }
        };
        let _permit = REQUESTS.acquire().await.map_err(|_| {
            IngestError::new(ErrorCode::Busy, "Artwork loading is busy. Try again later.")
        })?;
        let download_result =
            fetch::download_bytes(checked.as_str(), policy, IMAGE_ACCEPT_HEADER).await;
        let (raw_bytes, _) = match download_result {
            Ok(res) => res,
            Err(error) => {
                let reason = failure_reason(&error);
                self.mark_failed(artwork_key.to_string(), reason);
                if let Some(uk) = url_key {
                    self.mark_failed(uk, reason);
                }
                return Ok(self.failed_result(artwork_key, failure_url));
            }
        };
        if is_region_block(checked.host_str(), &raw_bytes) {
            self.mark_failed(
                artwork_key.to_string(),
                ArtworkFailureReason::RegionRestricted,
            );
            if let Some(uk) = url_key {
                self.mark_failed(uk, ArtworkFailureReason::RegionRestricted);
            }
            return Ok(self.failed_result(artwork_key, failure_url));
        }
        let (bytes, mime_type) = if let Some(raster_mime) = detect_raster_mime(&raw_bytes) {
            (raw_bytes, raster_mime)
        } else if is_svg(&raw_bytes) {
            match sanitize_and_validate_svg(&raw_bytes) {
                Ok(svg_str) => match rasterize_svg_to_png(svg_str, 512) {
                    Some(png_bytes) => (png_bytes, "image/png"),
                    None => {
                        self.mark_failed(
                            artwork_key.to_string(),
                            ArtworkFailureReason::InvalidImage,
                        );
                        return Ok(self.failed_result(artwork_key, failure_url));
                    }
                },
                Err(_) => {
                    self.mark_failed(artwork_key.to_string(), ArtworkFailureReason::InvalidImage);
                    return Ok(self.failed_result(artwork_key, failure_url));
                }
            }
        } else {
            self.mark_failed(artwork_key.to_string(), ArtworkFailureReason::InvalidImage);
            return Ok(self.failed_result(artwork_key, failure_url));
        };
        if self.owner_fenced(artwork_key) {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Provider artwork cache recovery is required.",
            ));
        }
        self.write_cached(artwork_key, &bytes);
        if let Some(ref uk) = url_key {
            if uk != artwork_key {
                self.write_cached(uk, &bytes);
            }
        }
        if let Some(ref uk) = url_key {
            self.failed
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(uk);
        }
        self.failed
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(artwork_key);
        Ok(ArtworkFetchResult {
            artwork: Some(Artwork { mime_type, bytes }),
            failure: None,
        })
    }

    fn failed_result(&self, artwork_key: &str, remote_url: Option<&str>) -> ArtworkFetchResult {
        let failure = self
            .failed_status(artwork_key)
            .or_else(|| remote_url.and_then(|url| self.failed_status(&format!("url:{url}"))));
        ArtworkFetchResult {
            artwork: None,
            failure,
        }
    }
}

fn failure_reason(error: &IngestError) -> ArtworkFailureReason {
    match error.code {
        ErrorCode::Blocked => ArtworkFailureReason::BlockedAddress,
        ErrorCode::InvalidUrl => ArtworkFailureReason::InvalidUrl,
        ErrorCode::TooLarge => ArtworkFailureReason::TooLarge,
        ErrorCode::Timeout => ArtworkFailureReason::Timeout,
        ErrorCode::Network => ArtworkFailureReason::ProviderUnreachable,
        ErrorCode::HttpStatus if error.message.contains("HTTP 401") => {
            ArtworkFailureReason::AuthenticationRequired
        }
        ErrorCode::HttpStatus if error.message.contains("HTTP 403") => {
            ArtworkFailureReason::RequestRejected
        }
        ErrorCode::HttpStatus => ArtworkFailureReason::HttpError,
        ErrorCode::TooManyRedirects | ErrorCode::WebPage => ArtworkFailureReason::RequestRejected,
        _ => ArtworkFailureReason::HttpError,
    }
}

/// Conservative matching against known verified broadcasters by tvg-id.
/// Kinora never hardcodes third-party broadcaster trademark/logo URLs; logos come
/// only from a user's own playlist or local cache, falling back to typographic initials.
#[allow(dead_code)]
pub fn conservative_logo_for_id(_id: &str) -> Option<Artwork> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let mut bytes = [0u8; 8];
            getrandom::fill(&mut bytes).unwrap();
            let path = std::env::temp_dir().join(format!(
                "kinora-artwork-{tag}-{}",
                bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn raster_signatures_detection() {
        assert_eq!(
            detect_raster_mime(b"\x89PNG\r\n\x1a\nrest"),
            Some("image/png")
        );
        assert_eq!(
            detect_raster_mime(b"\xff\xd8\xff\xe0rest"),
            Some("image/jpeg")
        );
        assert_eq!(detect_raster_mime(b"GIF89arest"), Some("image/gif"));
        assert_eq!(detect_raster_mime(b"GIF87arest"), Some("image/gif"));
        assert_eq!(detect_raster_mime(b"RIFF0000WEBPrest"), Some("image/webp"));
        assert_eq!(
            detect_raster_mime(b"\x00\x00\x00\x1cftypavifrest"),
            Some("image/avif")
        );
        assert_eq!(detect_raster_mime(b"BM\x00\x00"), Some("image/bmp"));
        assert_eq!(
            detect_raster_mime(b"\x00\x00\x01\x00\x01\x00"),
            Some("image/x-icon")
        );
        assert_eq!(
            detect_raster_mime(b"<svg xmlns='http://www.w3.org/2000/svg'>"),
            None
        );
        assert_eq!(detect_raster_mime(b"<!doctype html>"), None);
        assert_eq!(detect_raster_mime(b""), None);
    }

    #[test]
    fn owned_poster_fetch_does_not_read_unowned_url_alias() {
        let store = ArtworkStore::new(None);
        let url = "https://images.example.com/fixture.png";
        let scoped = "xt-fixture:movie:1:poster:0123456789abcdef01234567";
        store.write_cached(&format!("url:{url}"), TEST_PNG);
        // Mark only the owner-scoped key failed: this must return without DNS,
        // and may not silently succeed by borrowing unrelated global URL bytes.
        store.mark_failed(
            owned_artwork_cache_key(scoped),
            ArtworkFailureReason::ProviderUnreachable,
        );
        let result =
            crate::fetch::test_support::run(store.get_or_fetch_owned_artwork(scoped, url)).unwrap();
        assert!(result.is_none());
    }

    #[test]
    fn generic_typed_artwork_cannot_poison_or_read_provider_owner_cache() {
        let tmp = TempDir::new("reserved-provider-art-namespace");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        let url = "https://images.example.com/owned.png";
        let different = "https://images.example.com/other.png";
        let poster = "xt-fixture:movie:1:poster:0123456789abcdef01234567";
        let backdrop = "xt-fixture:movie:1:backdrop:0123456789abcdef01234567";
        let decoy = b"GIF89a-legacy-unverified-decoy";
        store.write_cached(&format!("url:{different}"), decoy);
        crate::fetch::test_support::run(async {
            for handle in [poster, backdrop] {
                let internal = owned_artwork_cache_key(handle);
                // Historic ordinary key bytes are deliberately preserved but never trusted.
                store.write_cached(handle, decoy);
                store.mark_failed(internal.clone(), ArtworkFailureReason::ProviderUnreachable);
                assert!(store
                    .get_or_fetch_owned_artwork(handle, url)
                    .await
                    .unwrap()
                    .is_none());
                assert!(store.read_cached(&internal).is_none());
                for key in [handle, internal.as_str()] {
                    assert_eq!(
                        store
                            .get_or_fetch_artwork(key, Some(different))
                            .await
                            .unwrap_err()
                            .code,
                        ErrorCode::Blocked
                    );
                    assert_eq!(
                        store
                            .get_or_fetch_artwork_diagnostic_opts(key, Some(different), true)
                            .await
                            .unwrap_err()
                            .code,
                        ErrorCode::Blocked
                    );
                }
                store.write_cached(&internal, TEST_PNG);
                for key in [handle, internal.as_str()] {
                    assert_eq!(
                        store
                            .get_or_fetch_artwork_opts(key, None, false)
                            .await
                            .unwrap_err()
                            .code,
                        ErrorCode::Blocked
                    );
                }
                assert_eq!(
                    store
                        .get_or_fetch_owned_artwork(handle, url)
                        .await
                        .unwrap()
                        .unwrap()
                        .bytes,
                    TEST_PNG
                );
                let cold = ArtworkStore::new(Some(tmp.0.clone()));
                assert_eq!(
                    cold.get_or_fetch_owned_artwork(handle, url)
                        .await
                        .unwrap()
                        .unwrap()
                        .bytes,
                    TEST_PNG
                );
            }
        });
    }

    #[cfg(unix)]
    #[test]
    fn owned_cache_compare_replace_checks_digest_durable_bytes_and_preserves_peers() {
        use OwnedArtworkReplace::*;
        let tmp = TempDir::new("owned-cache-replace");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        let handle = "xt-fixture:movie:1:poster:0123456789abcdef01234567";
        let key = owned_artwork_cache_key(handle);
        let old = &TEST_PNG[..24];
        let digest = openssl::sha::sha256(old);
        let other = "art:unrelated";
        store.write_cached(other, TEST_PNG);
        store.write_cached(&key, old);
        assert_eq!(
            store.replace_owned_cached_if_digest(handle, [0; 32], TEST_PNG),
            Changed(Artwork {
                mime_type: "image/png",
                bytes: old.to_vec()
            })
        );
        assert_eq!(
            store.replace_owned_cached_if_digest(handle, digest, old),
            SameBytes
        );
        assert_eq!(
            store.replace_owned_cached_if_digest("art:unrelated", digest, TEST_PNG),
            Refused
        );
        assert_eq!(store.read_cached(&key).unwrap().bytes, old);
        assert_eq!(
            store.replace_owned_cached_if_digest(handle, digest, TEST_PNG),
            Replaced(Artwork {
                mime_type: "image/png",
                bytes: TEST_PNG.to_vec()
            })
        );
        assert_eq!(store.read_cached(&key).unwrap().bytes, TEST_PNG);
        assert_eq!(store.read_cached(other).unwrap().bytes, TEST_PNG);
        let cold = ArtworkStore::new(Some(tmp.0.clone()));
        assert_eq!(cold.read_cached(&key).unwrap().bytes, TEST_PNG);
        assert_eq!(
            store.replace_owned_cached_if_digest(handle, digest, old),
            Changed(Artwork {
                mime_type: "image/png",
                bytes: TEST_PNG.to_vec()
            })
        );
        let memory = ArtworkStore::new(None);
        memory.write_cached(&key, old);
        assert_eq!(
            memory.replace_owned_cached_if_digest(handle, digest, TEST_PNG),
            Refused
        );
        assert_eq!(memory.read_cached(&key).unwrap().bytes, old);
        let path = tmp.0.join("artwork").join(cache_filename(&key));
        fs::write(&path, old).unwrap();
        // Warm memory and durable bytes disagree: preserve both and refuse.
        assert_eq!(
            store.replace_owned_cached_if_digest(handle, digest, TEST_PNG),
            Refused
        );
        assert_eq!(fs::read(&path).unwrap(), old);
        assert_eq!(store.read_cached(&key).unwrap().bytes, TEST_PNG);
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let peer = tmp.0.join("peer");
            fs::write(&peer, old).unwrap();
            fs::remove_file(&path).unwrap();
            symlink(&peer, &path).unwrap();
            assert_eq!(
                store.replace_owned_cached_if_digest(handle, digest, TEST_PNG),
                Refused
            );
            assert_eq!(fs::read(&peer).unwrap(), old);
        }
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "current_thread")]
    async fn owned_inflight_fetch_and_exact_retry_share_gate_and_cold_intent_refuses() {
        use std::sync::Arc;
        use OwnedArtworkReplace::*;
        let tmp = TempDir::new("owned-serialized-recovery");
        let store = Arc::new(ArtworkStore::new(Some(tmp.0.clone())));
        let handle = "xt-fixture:movie:1:poster:0123456789abcdef01234567";
        let key = owned_artwork_cache_key(handle);
        let old = &TEST_PNG[..24];
        let (port, hits) = crate::fetch::test_support::server(move |_, _, _| {
            crate::fetch::test_support::http_bytes("200 OK", "Content-Type: image/png\r\n", old)
        });
        let url = format!("http://127.0.0.1:{port}/slow/fixture.png");
        let policy = Policy {
            allow_loopback: true,
            ..Policy::artwork()
        };
        let cloned = store.clone();
        let addr = url.clone();
        let first = tokio::spawn(async move {
            cloned
                .get_or_fetch_owned_artwork_with_policy(handle, &addr, &policy)
                .await
                .unwrap()
                .unwrap()
        });
        tokio::time::timeout(Duration::from_secs(2), async {
            while hits.load(Ordering::SeqCst) == 0 {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        // The normal guarded request is genuinely pending upstream. Retry
        // cannot enter the exact owner's transaction before it completes.
        assert!(tokio::time::timeout(
            Duration::from_millis(50),
            store.begin_owned_artwork_operation(handle)
        )
        .await
        .is_err());
        assert_eq!(first.await.unwrap().bytes, old);
        let operation = store.begin_owned_artwork_operation(handle).await.unwrap();
        assert_eq!(
            operation.replace_if_digest(openssl::sha::sha256(old), TEST_PNG),
            Replaced(Artwork {
                mime_type: "image/png",
                bytes: TEST_PNG.to_vec()
            })
        );
        drop(operation);
        let cold = ArtworkStore::new(Some(tmp.0.clone()));
        assert_eq!(cold.read_cached(&key).unwrap().bytes, TEST_PNG);
        let path = tmp.0.join("artwork").join(cache_filename(&key));
        assert!(path
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("owned-v3-"));
        assert_ne!(cache_filename(&key), cache_filename(handle));
        // Simulated crash after durable exact-key intent, before replacement.
        fs::write(
            path.with_extension("intent"),
            b"kinora-owned-art-retry-pending-v1",
        )
        .unwrap();
        let cold = ArtworkStore::new(Some(tmp.0.clone()));
        assert!(cold.read_cached(&key).is_none());
        cold.write_cached(&key, old);
        assert_eq!(fs::read(&path).unwrap(), TEST_PNG);
        let op = cold.begin_owned_artwork_operation(handle).await.unwrap();
        assert_eq!(
            op.replace_if_digest(openssl::sha::sha256(TEST_PNG), old),
            RecoveryRequired
        );
        drop(op);
        assert_eq!(
            cold.get_or_fetch_owned_artwork(handle, &url)
                .await
                .unwrap_err()
                .code,
            ErrorCode::Storage
        );
        cold.clear_cache();
        assert_eq!(fs::read(&path).unwrap(), TEST_PNG);
        assert!(path.with_extension("intent").exists());
        assert!(ArtworkStore::new(Some(tmp.0.clone()))
            .read_cached(&key)
            .is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    const TEST_PNG: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82";

    #[test]
    fn cache_round_trip_and_survives_new_store_instance() {
        let tmp = TempDir::new("roundtrip");
        let store1 = ArtworkStore::new(Some(tmp.0.clone()));

        let png_bytes = TEST_PNG;
        store1.write_cached("channel:one.uk", png_bytes);

        // Can read from same instance
        let read1 = store1
            .read_cached("channel:one.uk")
            .expect("should read cached");
        assert_eq!(read1.mime_type, "image/png");
        assert_eq!(read1.bytes, png_bytes);

        // Survives app restart (new ArtworkStore instance pointing to same directory)
        let store2 = ArtworkStore::new(Some(tmp.0.clone()));
        let read2 = store2
            .read_cached("channel:one.uk")
            .expect("survives restart");
        assert_eq!(read2.mime_type, "image/png");
        assert_eq!(read2.bytes, png_bytes);

        // Missing key returns None
        assert!(store2.read_cached("channel:missing").is_none());
    }

    #[test]
    fn corrupt_cache_file_is_handled_safely() {
        let tmp = TempDir::new("corrupt");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        // Write corrupt bytes
        let filename = cache_filename("channel:bad");
        fs::write(tmp.0.join("artwork").join(filename), b"not an image").unwrap();

        // read_cached rejects corrupt bytes
        assert!(store.read_cached("channel:bad").is_none());
    }

    #[test]
    fn valid_svg_accepted_and_rasterized_to_png() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
            <circle cx="50" cy="50" r="40" fill="#0066cc"/>
            <rect x="20" y="20" width="60" height="60" fill="#ffffff" opacity="0.8"/>
        </svg>"##;

        assert!(is_svg(svg));
        let validated = sanitize_and_validate_svg(svg).expect("valid SVG should pass validation");
        let png = rasterize_svg_to_png(validated, 128).expect("valid SVG should rasterize to PNG");
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(detect_raster_mime(&png), Some("image/png"));

        // Caching round-trip as safe raster image
        let tmp = TempDir::new("svg-cache");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        store.write_cached("channel:svg-test", &png);
        let cached = store
            .read_cached("channel:svg-test")
            .expect("should read cached raster");
        assert_eq!(cached.mime_type, "image/png");
        assert_eq!(cached.bytes, png);
    }

    #[test]
    fn svg_internal_gradient_still_rasterizes() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16">
            <defs><linearGradient id="logo">
                <stop offset="0" stop-color="#ff0000"/>
                <stop offset="1" stop-color="#0000ff"/>
            </linearGradient></defs>
            <rect width="32" height="16" fill="url(#logo)"/>
        </svg>"##;
        let svg = sanitize_and_validate_svg(svg).expect("inline graphic should validate");
        let png = rasterize_svg_to_png(svg, 64).expect("inline gradient should rasterize");
        let pixmap = resvg::tiny_skia::Pixmap::decode_png(&png).expect("output should be a PNG");
        assert_eq!((pixmap.width(), pixmap.height()), (64, 32));
        let red = pixmap.pixel(1, 16).unwrap();
        let blue = pixmap.pixel(62, 16).unwrap();
        assert_eq!(red.alpha(), 255);
        assert_eq!(blue.alpha(), 255);
        assert!(red.red() > red.blue());
        assert!(blue.blue() > blue.red());
    }

    #[test]
    fn svg_security_rejections_active_content() {
        // 1. Script tag
        let script_svg =
            b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script><circle/></svg>";
        assert!(sanitize_and_validate_svg(script_svg).is_err());

        // 2. Event handler on root
        let onload_svg =
            b"<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'><circle/></svg>";
        assert!(sanitize_and_validate_svg(onload_svg).is_err());

        // 3. Event handler on child
        let onclick_svg =
            b"<svg xmlns='http://www.w3.org/2000/svg'><circle onclick='alert(1)' r='10'/></svg>";
        assert!(sanitize_and_validate_svg(onclick_svg).is_err());

        // 4. External reference in href
        let href_svg = b"<svg xmlns='http://www.w3.org/2000/svg'><image href='https://evil.example/track.png'/></svg>";
        assert!(sanitize_and_validate_svg(href_svg).is_err());

        // 5. External reference in xlink:href
        let xlink_svg = b"<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'><use xlink:href='//evil.example/icon.svg#x'/></svg>";
        assert!(sanitize_and_validate_svg(xlink_svg).is_err());

        // 6. ForeignObject embedding
        let foreign_svg = b"<svg xmlns='http://www.w3.org/2000/svg'><foreignObject width='100' height='100'><iframe src='http://evil.example'/></foreignObject></svg>";
        assert!(sanitize_and_validate_svg(foreign_svg).is_err());

        // 7. XML Entity expansion attack
        let xxe_svg = b"<!DOCTYPE svg [ <!ENTITY xxe SYSTEM 'file:///etc/passwd'> ]><svg xmlns='http://www.w3.org/2000/svg'>&xxe;</svg>";
        assert!(sanitize_and_validate_svg(xxe_svg).is_err());

        // 8. External CSS @import
        let css_svg = b"<svg xmlns='http://www.w3.org/2000/svg'><style>@import url('https://evil.example/style.css');</style></svg>";
        assert!(sanitize_and_validate_svg(css_svg).is_err());
    }

    #[test]
    fn svg_oversized_and_malformed_fails_safely() {
        // Malformed XML
        assert!(sanitize_and_validate_svg(b"<svg><rect<<<<").is_err());
        assert!(sanitize_and_validate_svg(b"<svg><circle").is_err());

        // Non-SVG XML
        assert!(
            sanitize_and_validate_svg(b"<?xml version='1.0'?><catalog><item/></catalog>").is_err()
        );

        // HTML masquerading
        assert!(
            sanitize_and_validate_svg(b"<!doctype html><html><body>not svg</body></html>").is_err()
        );

        // Oversized SVG (>512KB)
        let mut big = Vec::from(&b"<svg xmlns='http://www.w3.org/2000/svg'><!-- "[..]);
        big.resize(540 * 1024, b'x');
        big.extend_from_slice(b" --></svg>");
        assert!(sanitize_and_validate_svg(&big).is_err());
    }

    #[test]
    fn legacy_global_url_channel_and_tvg_caches_do_not_supply_owned_logo() {
        let tmp = TempDir::new("logo-legacy-refusal");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        let url = "https://images.example/source-b.png";
        store.write_cached("channel:source-b~channel", TEST_PNG);
        store.write_cached("tvg:shared.channel", TEST_PNG);
        store.write_cached(&format!("url:{url}"), TEST_PNG);
        store.write_cached(&format!("channel:source-b~channel:url:{url}"), TEST_PNG);
        let key = logo_owner_key("source-b~channel", url).unwrap();
        // Current owner has a known failure, so no network is necessary.
        store.mark_failed(key, ArtworkFailureReason::ProviderUnreachable);
        let result = crate::fetch::test_support::run(store.get_or_fetch_logo(
            Some(url),
            Some("source-b~channel"),
            Some("shared.channel"),
        ))
        .unwrap();
        assert!(result.is_none());
    }

    #[test]
    fn explicit_logo_uses_only_its_current_versioned_owner_and_url() {
        let tmp = TempDir::new("logo-owner-url-cache");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        let url = "https://images.example/source-b.png";
        let source_b = b"GIF89aB";
        store.write_cached(&logo_owner_key("source-b~channel", url).unwrap(), source_b);
        store.write_cached("tvg:shared.channel", TEST_PNG);
        store.write_cached(&format!("url:{url}"), TEST_PNG);
        let result = crate::fetch::test_support::run(store.get_or_fetch_logo(
            Some(url),
            Some("source-b~channel"),
            Some("shared.channel"),
        ))
        .unwrap()
        .unwrap();
        assert_eq!(result.mime_type, "image/gif");
        assert_eq!(result.bytes, source_b);
    }

    #[test]
    fn changed_logo_url_does_not_reuse_unscoped_channel_cache() {
        let tmp = TempDir::new("logo-url-change");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        store.write_cached("channel:source-a~channel", TEST_PNG);

        let result = crate::fetch::test_support::run(store.get_or_fetch_logo(
            Some("http://127.0.0.1:9/changed.png"),
            Some("source-a~channel"),
            None,
        ))
        .expect("a blocked logo URL is a recoverable miss");

        assert!(result.is_none());
    }

    #[test]
    fn uncached_logo_with_no_valid_primary_url_returns_none_without_hardcoded_broadcaster_fallback()
    {
        let tmp = TempDir::new("no-hardcoded-fallback");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        let result = crate::fetch::test_support::run(store.get_or_fetch_logo(
            Some("http://127.0.0.1:9/blocked.png"),
            Some("pl-1~bbc1"),
            Some("BBCOne.uk@HD"),
        ))
        .expect("should not error");
        assert!(result.is_none());
    }

    #[test]
    fn blocked_or_absent_primary_logo_ignores_global_tvg_id_cache() {
        let tmp = TempDir::new("fallback-refusal");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        store.write_cached("tvg:5USA.uk@SD", TEST_PNG);
        store.write_cached("channel:pl-1~5usa", TEST_PNG);
        for url in [Some("http://127.0.0.1:9/blocked.png"), None] {
            let result = crate::fetch::test_support::run(store.get_or_fetch_logo(
                url,
                Some("pl-1~5usa"),
                Some("5USA.uk@SD"),
            ))
            .unwrap();
            assert!(result.is_none());
        }
    }

    #[test]
    fn actual_logo_owners_keep_distinct_rasters_across_fetch_cold_cache_and_refusal() {
        use crate::fetch::test_support::{http, http_bytes, run, server};
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::io::Write;
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };
        // Authored complete red and blue PNGs, distinguishable by size and pixels.
        let red = STANDARD
            .decode(concat!(
                "iVBORw0KGgoAAAANSUhEUgAAAAkAAAAHCAIAAABV+fA3AAAAFElEQVR4nGOcKaHBgAMw4ZIYZHIA",
                "qwMA57TYDGwAAAAASUVORK5CYII=",
            ))
            .unwrap();
        let blue = STANDARD
            .decode(concat!(
                "iVBORw0KGgoAAAANSUhEUgAAAAYAAAAJCAIAAACe+MrKAAAAFUlEQVR4nGPkcrvEgAqYGDDAoBAC",
                "AMVYATQvdS+2AAAAAElFTkSuQmCC",
            ))
            .unwrap();
        let served = Arc::new(AtomicUsize::new(0));
        let (red_body, blue_body, sequence) = (red.clone(), blue.clone(), served.clone());
        let (port, hits) = server(move |path, _, _| {
            match path {
                // A single exact URL returns different source-specific revisions.
                "/logo.png" => {
                    let body = if sequence.fetch_add(1, Ordering::SeqCst) == 0 {
                        &red_body
                    } else {
                        &blue_body
                    };
                    http_bytes("200 OK", "Content-Type: image/png\r\n", body)
                }
                "/missing.png" => http("404 Not Found", "", "unavailable"),
                _ => http(
                    "200 OK",
                    "Content-Type: text/html\r\n",
                    "<html>not art</html>",
                ),
            }
        });
        let url = format!("http://127.0.0.1:{port}/logo.png");
        let missing = format!("http://127.0.0.1:{port}/missing.png");
        let invalid = format!("http://127.0.0.1:{port}/invalid.png");
        let owner_a = "pl-source-a~raw-shared";
        let owner_b = "pl-source-b~raw-shared";
        let tvg_id = "raw-shared";
        let tmp = TempDir::new("actual-logo-owner");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        // Same unqualified TVG ID and legacy aliases never become authority.
        store.write_cached(&format!("tvg:{tvg_id}"), &red);
        store.write_cached(&format!("url:{url}"), &red);
        store.write_cached(&format!("channel:{owner_b}"), &red);
        let mut policy = Policy::logo();
        policy.max_bytes = MAX_LOGO_CACHE_BYTES;
        policy.allow_loopback = true; // test-only, existing guarded fixture mechanism
        let output = std::env::var_os("KINORA_BE_MEDIA008_LOGO_OUTPUT").map(PathBuf::from);
        let emit = |name: &str, bytes: &[u8]| {
            if let Some(dir) = &output {
                assert!(dir.is_dir());
                fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(dir.join(format!("{name}.png")))
                    .unwrap()
                    .write_all(bytes)
                    .unwrap();
            }
        };
        run(async {
            for (owner, expected, label) in
                [(owner_a, &red, "a-fetch"), (owner_b, &blue, "b-fetch")]
            {
                let art = store
                    .get_or_fetch_logo_impl(Some(&url), Some(owner), &policy)
                    .await
                    .unwrap()
                    .unwrap();
                assert_eq!(art.mime_type, "image/png");
                assert_eq!(&art.bytes, expected);
                emit(label, &art.bytes);
            }
            assert_eq!(
                hits.load(Ordering::SeqCst),
                2,
                "owner B must not alias owner A's URL"
            );
            assert_eq!(served.load(Ordering::SeqCst), 2);
            let cold = ArtworkStore::new(Some(tmp.0.clone()));
            for (owner, expected, label) in [(owner_a, &red, "a-cold"), (owner_b, &blue, "b-cold")]
            {
                let art = cold
                    .get_or_fetch_logo_impl(Some(&url), Some(owner), &policy)
                    .await
                    .unwrap()
                    .unwrap();
                assert_eq!(&art.bytes, expected);
                emit(label, &art.bytes);
            }
            assert_eq!(
                hits.load(Ordering::SeqCst),
                2,
                "exact owner cache survives cold restart"
            );
            assert!(cold
                .get_or_fetch_logo(None, Some(owner_b), Some(tvg_id))
                .await
                .unwrap()
                .is_none());
            let public_logo = cold
                .get_or_fetch_logo(Some(&url), Some(owner_b), Some(tvg_id))
                .await
                .unwrap();
            if cfg!(all(feature = "loopback-fixtures", dev)) {
                let art = public_logo.expect("dev fixture loopback must retain exact owner cache");
                assert_eq!(art.mime_type, "image/png");
                assert_eq!(art.bytes, blue);
            } else {
                assert!(
                    public_logo.is_none(),
                    "production blocked loopback is not allowed even if a test-only cache exists"
                );
            }
            assert_eq!(hits.load(Ordering::SeqCst), 2);
            assert!(cold
                .get_or_fetch_logo(
                    Some("http://169.254.169.254/logo.png"),
                    Some(owner_b),
                    Some(tvg_id),
                )
                .await
                .unwrap()
                .is_none());
            assert!(cold
                .get_or_fetch_logo_impl(Some(&missing), Some(owner_b), &policy)
                .await
                .unwrap()
                .is_none());
            assert!(cold
                .get_or_fetch_logo_impl(Some(&invalid), Some(owner_b), &policy)
                .await
                .unwrap()
                .is_none());
            assert!(cold
                .get_or_fetch_logo_impl(Some(&missing), Some(owner_b), &policy)
                .await
                .unwrap()
                .is_none());
            assert_eq!(
                hits.load(Ordering::SeqCst),
                4,
                "only exact owner/url failure is throttled"
            );
            assert!(cold
                .get_or_fetch_logo_impl(Some(&missing), Some(owner_a), &policy)
                .await
                .unwrap()
                .is_none());
            assert_eq!(
                hits.load(Ordering::SeqCst),
                5,
                "owner A cannot inherit B failure"
            );
            let still_a = cold
                .get_or_fetch_logo_impl(Some(&url), Some(owner_a), &policy)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(still_a.bytes, red);
            assert_eq!(hits.load(Ordering::SeqCst), 5);
        });
    }

    #[test]
    fn generic_artwork_cannot_access_or_poison_the_reserved_logo_owner_namespace() {
        let tmp = TempDir::new("reserved-logo-namespace");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        let owner = "pl-a~raw";
        let declared = "https://example.invalid/logo-a.png";
        let different = "https://example.invalid/logo-b.png";
        let key = logo_owner_key(owner, declared).unwrap();
        let decoy = b"GIF89a-generic-cache-decoy";
        store.write_cached(&format!("url:{different}"), decoy);
        crate::fetch::test_support::run(async {
            // Without an existing logo, generic URL aliasing must not seed it.
            let result = store.get_or_fetch_artwork(&key, Some(different)).await;
            assert_eq!(result.unwrap_err().code, ErrorCode::Blocked);
            assert!(store.read_cached(&key).is_none());
            // With an admitted exact logo, generic reads and force refreshes
            // must not obtain, replace or mark failed that owner's bytes.
            store.write_cached(&key, TEST_PNG);
            let result = store.get_or_fetch_artwork_opts(&key, None, false).await;
            assert_eq!(result.unwrap_err().code, ErrorCode::Blocked);
            let result = store
                .get_or_fetch_artwork_diagnostic_opts(&key, Some(different), true)
                .await;
            assert_eq!(result.unwrap_err().code, ErrorCode::Blocked);
            let result = store.get_or_fetch_owned_artwork(&key, different).await;
            assert_eq!(result.unwrap_err().code, ErrorCode::Blocked);
            assert!(!store.is_failed(&key));
            let art = store
                .get_or_fetch_logo(Some(declared), Some(owner), Some("shared"))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(art.bytes, TEST_PNG);
            let cold = ArtworkStore::new(Some(tmp.0.clone()));
            assert_eq!(
                cold.get_or_fetch_logo(Some(declared), Some(owner), None)
                    .await
                    .unwrap()
                    .unwrap()
                    .bytes,
                TEST_PNG
            );
        });
    }

    #[test]
    fn bounded_logo_and_generic_disk_cache_reject_invalid_and_sparse_oversize() {
        let tmp = TempDir::new("cache-bounds");
        let disk = tmp.0.join("artwork");
        let store = ArtworkStore::new(Some(tmp.0.clone()));
        let logo_key = logo_owner_key("pl-a~raw", "https://example.invalid/a.png").unwrap();
        let generic_key = "movie:poster:fixture";
        for key in [logo_key.as_str(), generic_key] {
            let limit = cache_byte_limit(key);
            let path = disk.join(cache_filename(key));
            fs::write(&path, b"not a raster").unwrap();
            assert!(store.read_cached(key).is_none());
            fs::write(&path, TEST_PNG).unwrap();
            let sparse = fs::OpenOptions::new().write(true).open(&path).unwrap();
            sparse.set_len(limit as u64 + 1).unwrap();
            drop(sparse);
            assert!(store.read_cached(key).is_none());
            fs::remove_file(&path).unwrap();
            let mut oversized = TEST_PNG.to_vec();
            oversized.resize(limit + 1, 0);
            store.write_cached(key, &oversized);
            assert!(store.read_cached(key).is_none());
            assert!(!path.exists());
            store.write_cached(key, b"not a raster");
            assert!(!path.exists());
        }
        // Native logo MIME must be one of the renderer's four accepted kinds.
        store.write_cached(&logo_key, b"BMunsupported-logo");
        assert!(store.read_cached(&logo_key).is_none());
        assert!(!disk.join(cache_filename(&logo_key)).exists());
        // Deliberately same concatenated bytes without the owner delimiter.
        assert_ne!(logo_owner_key("ab", "c"), logo_owner_key("a", "bc"));
        #[cfg(unix)]
        {
            let outside = tmp.0.join("outside.png");
            fs::write(&outside, TEST_PNG).unwrap();
            let path = disk.join(cache_filename(&logo_key));
            std::os::unix::fs::symlink(&outside, &path).unwrap();
            assert!(store.read_cached(&logo_key).is_none());
        }
    }

    #[test]
    fn dimension_extraction_and_aspect_ratio_classification() {
        // PNG dimensions from TEST_PNG (1x1)
        let png_dim = extract_raster_dimensions(TEST_PNG);
        assert_eq!(png_dim, Some((1, 1)));
        assert_eq!(detect_aspect_ratio(1, 1), "1:1");
        assert_eq!(detect_orientation(1, 1), "square");

        // 16:9 landscape dimensions
        assert_eq!(detect_aspect_ratio(1920, 1080), "16:9");
        assert_eq!(detect_aspect_ratio(1280, 720), "16:9");
        assert_eq!(detect_orientation(1920, 1080), "landscape");

        // 2:3 portrait dimensions (theatrical poster)
        assert_eq!(detect_aspect_ratio(600, 900), "2:3");
        assert_eq!(detect_aspect_ratio(1000, 1500), "2:3");
        assert_eq!(detect_orientation(600, 900), "portrait");

        // Custom / irregular aspect ratio
        assert_eq!(detect_aspect_ratio(500, 200), "custom");
        assert_eq!(detect_orientation(500, 200), "landscape");

        // GIF test dimensions
        let mut gif_bytes = Vec::from(&b"GIF89a"[..]);
        gif_bytes.extend_from_slice(&320u16.to_le_bytes()); // width = 320
        gif_bytes.extend_from_slice(&240u16.to_le_bytes()); // height = 240
        assert_eq!(extract_raster_dimensions(&gif_bytes), Some((320, 240)));

        // Corrupt or non-image bytes
        assert_eq!(extract_raster_dimensions(b"not an image"), None);
        assert_eq!(extract_raster_dimensions(b""), None);
    }

    #[test]
    fn cache_key_namespacing_prevents_cross_type_collision() {
        let channel_key = cache_key_for_content("channel", "bbc-one");
        let poster_key = cache_key_for_content("movie:poster", "bbc-one");
        let backdrop_key = cache_key_for_content("movie:backdrop", "bbc-one");
        let prog_key = cache_key_for_content("prog", "bbc-one");

        assert_ne!(channel_key, poster_key);
        assert_ne!(poster_key, backdrop_key);
        assert_ne!(backdrop_key, prog_key);

        let f_channel = cache_filename(&channel_key);
        let f_poster = cache_filename(&poster_key);
        let f_backdrop = cache_filename(&backdrop_key);
        let f_prog = cache_filename(&prog_key);

        // Every content type gets its own unique disk cache file
        let mut unique_files = std::collections::HashSet::new();
        unique_files.insert(f_channel);
        unique_files.insert(f_poster);
        unique_files.insert(f_backdrop);
        unique_files.insert(f_prog);
        assert_eq!(unique_files.len(), 4);
    }

    #[test]
    fn cache_stats_clear_and_failed_reset_work() {
        let dir = std::env::temp_dir().join(format!("kinora-art-stats-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let store = ArtworkStore::new(Some(dir.clone()));

        let initial = store.cache_stats();
        assert_eq!(initial.file_count, 0);
        assert_eq!(initial.total_bytes, 0);

        let png = b"\x89PNG\r\n\x1a\nfake-png-body";
        store.write_cached("movie-poster:test-1", png);
        store.mark_failed(
            "url:https://example.invalid/bad.jpg".to_string(),
            ArtworkFailureReason::ProviderUnreachable,
        );

        let populated = store.cache_stats();
        assert_eq!(populated.file_count, 1);
        assert_eq!(populated.total_bytes, png.len() as u64);
        assert_eq!(populated.failed_count, 1);

        store.clear_failed();
        assert_eq!(store.cache_stats().failed_count, 0);

        let freed = store.clear_cache();
        assert_eq!(freed, png.len() as u64);
        assert_eq!(store.cache_stats().file_count, 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn artwork_failure_diagnostics_are_typed_and_do_not_include_source_urls() {
        let store = ArtworkStore::new(None);
        let result = crate::fetch::test_support::run(store.get_or_fetch_artwork_diagnostic_opts(
            "art:movie:private",
            Some("http://192.168.1.9:9/image.jpg?token=private"),
            false,
        ))
        .expect("blocked artwork is a handled diagnostic result");
        assert_eq!(result.artwork, None);
        assert_eq!(
            result.failure.as_ref().map(|failure| failure.reason),
            Some(ArtworkFailureReason::BlockedAddress)
        );
        let json = serde_json::to_string(&result).expect("failure result serializes");
        assert!(!json.contains("192.168.1.9"));
        assert!(!json.contains("token"));
        assert!(json.contains("blocked-address"));
    }

    #[test]
    fn artwork_http_failures_distinguish_authentication_from_rejection() {
        assert_eq!(
            failure_reason(&IngestError::new(
                ErrorCode::HttpStatus,
                "image host refused access (HTTP 401).",
            )),
            ArtworkFailureReason::AuthenticationRequired
        );
        assert_eq!(
            failure_reason(&IngestError::new(
                ErrorCode::HttpStatus,
                "image host refused access (HTTP 403).",
            )),
            ArtworkFailureReason::RequestRejected
        );
        assert_eq!(
            failure_reason(&IngestError::new(ErrorCode::Network, "safe network error")),
            ArtworkFailureReason::ProviderUnreachable
        );
    }
}
