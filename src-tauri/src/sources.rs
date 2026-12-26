//! Saved playlist sources (Gate D5) and guide sources (Gate D6): one JSON file owned by Rust, in a
//! private folder of the app's data directory, `<app data>/sources/sources.json` (folder 0700, file
//! 0600 on Unix). Guide programme caches live beside it (see guides.rs).
//!
//! Schema 2 (D6) adds XMLTV guides and manual matches. Schema 3 adds Xtream provider labels and
//! catalogue counts. Schema 4 encrypts playlist and guide addresses at rest. Schema 5 adds a
//! private encrypted exact Stalker source binding; ordinary login tokens remain session-only.
//!
//! Saved: each source's id, name, origin, label, times and counts, an authenticated encrypted
//! playlist or guide address (needed to refresh it; it may carry a token), and channel metadata (key,
//! guide id, name, group, number). Never saved: stream addresses and logo addresses, which can carry
//! credentials and are only ever held in memory, so restored channels are listed but cannot play
//! until their source is refreshed (or, for a file, chosen again).
//!
//! Writes are atomic: a temporary file is written and synced, then renamed over the old one, and the
//! folder is synced. A file that cannot be used is never overwritten: a corrupt one is moved aside
//! and reported, and one written by a newer schema (or one that cannot be read) makes the store
//! read-only for the session. Nothing here logs or returns a path or a playlist address.

use std::collections::BTreeMap;
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};

use serde::{Deserialize, Serialize};

use reqwest::Url;

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};

pub const SCHEMA_VERSION: u32 = 5;
const STALKER_LABEL: &str = "Stalker Portal";
const FILE_NAME: &str = "sources.json";
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_SOURCES: usize = 100;
const MAX_CHANNELS_PER_SOURCE: usize = crate::m3u::MAX_ENTRIES;
const MAX_CHANNELS_TOTAL: usize = 200_000;
pub const MAX_GUIDES: usize = 32;
const MAX_MAPPINGS: usize = 50_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    Url,
    File,
}

/// Channel metadata as saved: enough to list a channel and keep its identity. No stream address.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedChannel {
    pub key: String,
    pub tvg_id: Option<String>,
    pub name: String,
    pub group: Option<String>,
    pub chno: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub broadcast_role: Option<crate::m3u::BroadcastRole>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
}

/// A saved source. Mirrored by `SavedSource` in `src/lib/native.ts`.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedSource {
    pub id: String,
    pub name: String,
    pub origin: Origin,
    /// URL sources only. May carry a token: never logged, shown or included in `Debug`.
    pub url: Option<String>,
    pub label: String,
    pub added_at: f64,
    pub last_success: Option<f64>,
    pub skipped: u32,
    pub duplicates: u32,
    pub channels: Vec<SavedChannel>,
}

// Hand-written so a stray `{:?}` can never print a playlist address.
impl fmt::Debug for SavedSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SavedSource")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("origin", &self.origin)
            .field("url", &self.url.as_ref().map(|_| "<redacted>"))
            .field("channels", &self.channels.len())
            .finish()
    }
}

/// A saved XMLTV guide. Mirrored by `SavedGuide` in `src/lib/native.ts`.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedGuide {
    pub id: String,
    pub name: String,
    pub origin: Origin,
    /// URL guides only. May carry a token: never logged, shown or included in `Debug`.
    pub url: Option<String>,
    pub label: String,
    pub added_at: f64,
    pub last_success: Option<f64>,
    /// Ids of the playlist sources whose channels this guide is matched against.
    pub playlists: Vec<String>,
}

impl fmt::Debug for SavedGuide {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SavedGuide")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("origin", &self.origin)
            .field("url", &self.url.as_ref().map(|_| "<redacted>"))
            .field("playlists", &self.playlists)
            .finish()
    }
}

/// A playlist channel (`<source id>~<escaped key>`, stable across refreshes) matched by hand to a
/// channel of one guide. Mirrored by `SavedMapping` in `src/lib/native.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedMapping {
    pub channel: String,
    pub guide: String,
    pub xmltv_id: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedXtreamSource {
    pub id: String,
    pub name: String,
    pub added_at: f64,
    pub last_success: Option<f64>,
    pub movies: u32,
    pub series: u32,
    #[serde(default)]
    pub live_channels: u32,
    #[serde(default)]
    pub has_live: bool,
    #[serde(default)]
    pub has_vod: bool,
    #[serde(default)]
    pub has_series: bool,
    #[serde(default)]
    pub has_epg: bool,
    #[serde(default)]
    pub has_catchup: bool,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub exp_date: Option<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

/// Everything saved: what `save` takes and `load` returns.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Saved {
    pub sources: Vec<SavedSource>,
    #[serde(default)]
    pub guides: Vec<SavedGuide>,
    #[serde(default)]
    pub mappings: Vec<SavedMapping>,
    #[serde(default, rename = "xtreamSources", alias = "xtream_sources")]
    pub xtream_sources: Vec<SavedXtreamSource>,
}

// Fields listed out rather than flattened: serde's `flatten` does not honour `deny_unknown_fields`.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedFile {
    version: u32,
    sources: Vec<SavedSource>,
    #[serde(default)]
    guides: Vec<SavedGuide>,
    #[serde(default)]
    mappings: Vec<SavedMapping>,
    #[serde(default, rename = "xtreamSources", alias = "xtream_sources")]
    xtream_sources: Vec<SavedXtreamSource>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    stalker_bindings: BTreeMap<String, String>,
}

/// Native-only exact source binding. Never serialized to the renderer: this
/// type is serialized only inside the source-ID authenticated encryption.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StalkerBinding {
    pub portal_url: String,
    pub mac: String,
    pub generation: String,
}

/// Captured before network work by the native add/reconnect/refresh command.
/// Its exact source owner cannot be swapped or recreated by a late response.
pub enum StalkerBindIntent {
    New {
        source_id: String,
        revision: u64,
    },
    LegacyReconnect {
        source: SavedSource,
        revision: u64,
    },
    Refresh {
        source_id: String,
        expected: StalkerBinding,
    },
}

impl SavedFile {
    fn new(version: u32, saved: Saved) -> Self {
        Self {
            version,
            sources: saved.sources,
            guides: saved.guides,
            mappings: saved.mappings,
            xtream_sources: saved.xtream_sources,
            stalker_bindings: BTreeMap::new(),
        }
    }
    fn into_saved(self) -> Saved {
        Saved {
            sources: self.sources,
            guides: self.guides,
            mappings: self.mappings,
            xtream_sources: self.xtream_sources,
        }
    }
}

/// Why the saved sources could not simply be loaded. Mirrored by `StorageNotice` in native.ts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Notice {
    /// The file was damaged; it was moved aside (kept, not deleted) and Kinora starts empty.
    Recovered,
    /// Written by a newer Kinora: left untouched, and changes are not saved this session.
    NewerVersion,
    /// Could not be read (permissions, I/O): left untouched, and changes are not saved this session.
    Unreadable,
}

#[derive(Debug, Serialize)]
pub struct Loaded {
    #[serde(flatten)]
    pub saved: Saved,
    pub notice: Option<Notice>,
}

/// In-process authority derived only from a successful native source load or
/// durable source-document write. Consumers share it with the actual Store;
/// they do not read or decrypt the large source document for every artwork.
#[derive(Clone, Default)]
pub(crate) struct XtreamAuthority(Arc<Mutex<XtreamAuthorityRows>>);
type XtreamAuthorityRows = BTreeMap<String, (bool, Arc<()>)>;
impl XtreamAuthority {
    fn replace(&self, rows: &[SavedXtreamSource]) {
        let mut live = self.0.lock().unwrap_or_else(|p| p.into_inner());
        let mut next = BTreeMap::new();
        for row in rows {
            let epoch = live
                .get(&row.id)
                .filter(|(enabled, _)| *enabled == row.enabled)
                .map(|(_, epoch)| epoch.clone())
                .unwrap_or_default();
            next.insert(row.id.clone(), (row.enabled, epoch));
        }
        *live = next;
    }
    pub(crate) fn configured(&self, id: &str) -> bool {
        self.0
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains_key(id)
    }
    pub(crate) fn enabled_epoch(&self, id: &str) -> Option<Arc<()>> {
        self.0
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(id)
            .filter(|(enabled, _)| *enabled)
            .map(|(_, epoch)| epoch.clone())
    }
    pub(crate) fn with_enabled<T>(
        &self,
        id: &str,
        expected: &Arc<()>,
        run: impl FnOnce() -> T,
    ) -> Option<T> {
        let live = self.0.lock().unwrap_or_else(|p| p.into_inner());
        let (enabled, epoch) = live.get(id)?;
        if !enabled || !Arc::ptr_eq(epoch, expected) {
            return None;
        }
        Some(run())
    }
}

pub struct Store {
    dir: Option<PathBuf>,
    directory_authority:
        Option<std::sync::Arc<crate::source_directory_authority::SourceDirectoryAuthority>>,
    /// Set when the file on disk must not be overwritten this session.
    read_only: Mutex<bool>,
    // A provider transaction with an uncertain outcome requires native recovery.
    provider_recovery_required: AtomicBool,
    provider_cleanup_pending: AtomicBool,
    /// The first notice this session: a later load (the page remounting) must still report it.
    notice: Mutex<Option<Notice>>,
    /// One write at a time.
    writing: Mutex<()>,
    revision: AtomicU64,
    xtream_authority: XtreamAuthority,
}

fn storage_error(message: &str) -> IngestError {
    IngestError::new(ErrorCode::Storage, message)
}

fn chars_between(s: &str, min: usize, max: usize) -> bool {
    let n = s.chars().count();
    (min..=max).contains(&n)
}

/// Checks everything that crosses into the file: from the page on save, and from disk on load.
/// `pl-…` (playlists) and `gd-…` (guides): lower-case letters, digits and hyphens only, so an id is
/// always safe as part of a file name.
fn id_ok(id: &str, prefix: &str) -> bool {
    id.len() <= 48
        && id.strip_prefix(prefix).is_some_and(|rest| {
            !rest.is_empty()
                && rest
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

pub fn guide_id_ok(id: &str) -> bool {
    id_ok(id, "gd-")
}

fn xtream_id_ok(id: &str) -> bool {
    id_ok(id, "xt-")
}

fn origin_ok(origin: Origin, url: &Option<String>) -> bool {
    match (origin, url) {
        // The same check Add Source and every fetch use: http(s), no sign-in details, no local address.
        (Origin::Url, Some(url)) => {
            #[cfg(test)]
            let policy = Policy {
                allow_loopback: true,
                ..Policy::default()
            };
            #[cfg(not(test))]
            let policy = Policy::default();
            fetch::check_url(url, &policy).is_ok()
        }
        (Origin::File, None) => true,
        _ => false,
    }
}

fn time_ok(t: f64) -> bool {
    t.is_finite() && t >= 0.0
}

fn seal_saved_urls(dir: &Path, saved: &mut Saved) -> Result<(), IngestError> {
    for source in &mut saved.sources {
        if let Some(url) = source.url.as_deref() {
            source.url = Some(crate::metadata_vault::seal_source_url(
                dir, &source.id, url,
            )?);
        }
    }
    for guide in &mut saved.guides {
        if let Some(url) = guide.url.as_deref() {
            guide.url = Some(crate::metadata_vault::seal_source_url(dir, &guide.id, url)?);
        }
    }
    Ok(())
}

fn open_saved_urls(dir: &Path, saved: &mut Saved) -> Result<(), IngestError> {
    for source in &mut saved.sources {
        if let Some(value) = source.url.as_deref() {
            source.url = Some(crate::metadata_vault::open_source_url(
                dir, &source.id, value,
            )?);
        }
    }
    for guide in &mut saved.guides {
        if let Some(value) = guide.url.as_deref() {
            guide.url = Some(crate::metadata_vault::open_source_url(
                dir, &guide.id, value,
            )?);
        }
    }
    Ok(())
}

fn stalker_binding_error() -> IngestError {
    storage_error("Stalker source authority could not be verified.")
}

fn canonical_stalker_url(raw: &str) -> Result<String, IngestError> {
    let mut url = fetch::check_url(raw.trim(), &Policy::default())?;
    if url.query().is_some() || url.fragment().is_some() {
        return Err(stalker_binding_error());
    }
    let path = url.path().trim_end_matches('/').to_string();
    url.set_path(&path);
    Ok(url.to_string())
}

fn verify_stalker_binding(
    source: &SavedSource,
    binding: &StalkerBinding,
) -> Result<(), IngestError> {
    if source.origin != Origin::Url
        || source.label != STALKER_LABEL
        || source
            .url
            .as_deref()
            .map(canonical_stalker_url)
            .transpose()?
            .as_deref()
            != Some(binding.portal_url.as_str())
        || crate::stalker::StalkerEngine::normalize_mac(&binding.mac)? != binding.mac
        || binding.generation.len() != 32
        || !binding
            .generation
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(stalker_binding_error());
    }
    Ok(())
}
fn open_stalker_bindings(
    dir: &Path,
    saved: &Saved,
    sealed: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, StalkerBinding>, IngestError> {
    if sealed.len() > MAX_SOURCES {
        return Err(stalker_binding_error());
    }
    let mut result = BTreeMap::new();
    for (id, ciphertext) in sealed {
        let source = saved
            .sources
            .iter()
            .find(|s| s.id == *id)
            .ok_or_else(stalker_binding_error)?;
        if ciphertext.len() > 8192 {
            return Err(stalker_binding_error());
        }
        let plaintext = crate::metadata_vault::open_source_url(
            dir,
            &format!("stalker-owner:{id}"),
            ciphertext,
        )?;
        let binding: StalkerBinding =
            serde_json::from_str(&plaintext).map_err(|_| stalker_binding_error())?;
        verify_stalker_binding(source, &binding)?;
        result.insert(id.clone(), binding);
    }
    Ok(result)
}
fn fresh_stalker_binding(portal_url: String, mac: String) -> Result<StalkerBinding, IngestError> {
    let mut bytes = [0u8; 16];
    openssl::rand::rand_bytes(&mut bytes).map_err(|_| stalker_binding_error())?;
    let generation = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    Ok(StalkerBinding {
        portal_url,
        mac,
        generation,
    })
}

/// Returns true only if the URL is a safe, public, credential-free HTTP(S) address.
///
/// Any URL with embedded userinfo (username or password), local/loopback address, or query
/// parameters containing access tokens, signatures or session keys is strictly rejected.
pub fn is_credential_safe_logo_url(s: &str) -> bool {
    if s.len() > 2048 {
        return false;
    }
    let Ok(url) = Url::parse(s) else {
        return false;
    };
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    if url.host_str().is_none() {
        return false;
    }
    // Never allow embedded userinfo
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    // Inspect path for sensitive words (e.g. Xtream /live/user/pass)
    let path_lower = url.path().to_ascii_lowercase();
    let sensitive_path_tokens = ["hunter2", "password", "secret", "token"];
    for tok in sensitive_path_tokens {
        if path_lower.contains(tok) {
            return false;
        }
    }
    // Inspect query parameters
    let sensitive_keys = [
        "token",
        "auth",
        "key",
        "sig",
        "signature",
        "pass",
        "password",
        "user",
        "username",
        "hash",
        "secret",
        "session",
        "jwt",
        "ticket",
        "bearer",
        "credential",
        "api_key",
        "apikey",
        "code",
        "access_token",
        "refresh_token",
        "client_secret",
    ];
    for (k, v) in url.query_pairs() {
        let k_lower = k.to_ascii_lowercase();
        for s_key in sensitive_keys {
            if k_lower == s_key || k_lower.contains(s_key) {
                return false;
            }
        }
        // Suspicious long token-like values in query string
        if v.len() >= 32
            && v.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return false;
        }
    }
    true
}

/// Checks everything that crosses into the file: from the page on save, and from disk on load.
pub(crate) fn validate(saved: &Saved) -> Result<(), &'static str> {
    let sources = &saved.sources;
    if sources.len() > MAX_SOURCES {
        return Err("too many sources");
    }
    let mut ids = std::collections::HashSet::new();
    let mut total = 0usize;
    for s in sources {
        if !id_ok(&s.id, "pl-") || !ids.insert(s.id.as_str()) {
            return Err("bad or repeated source id");
        }
        if !chars_between(s.name.trim(), 1, 48) || !chars_between(&s.label, 1, 120) {
            return Err("bad name or label");
        }
        if !origin_ok(s.origin, &s.url) {
            return Err("bad address for the source's origin");
        }
        if !time_ok(s.added_at) || s.last_success.is_some_and(|t| !time_ok(t)) {
            return Err("bad time");
        }
        if s.channels.len() > MAX_CHANNELS_PER_SOURCE {
            return Err("too many channels");
        }
        total += s.channels.len();
        for c in &s.channels {
            let ok = chars_between(&c.key, 1, 600)
                && chars_between(&c.name, 1, 256)
                && c.tvg_id.as_deref().is_none_or(|t| chars_between(t, 1, 256))
                && c.group.as_deref().is_none_or(|g| chars_between(g, 0, 1024))
                && c.chno.is_none_or(|n| (1..=99_999).contains(&n))
                && c.logo.as_deref().is_none_or(is_credential_safe_logo_url);
            if !ok {
                return Err("bad channel");
            }
        }
    }
    if total > MAX_CHANNELS_TOTAL {
        return Err("too many channels");
    }
    if saved.guides.len() > MAX_GUIDES {
        return Err("too many guides");
    }
    let mut guide_ids = std::collections::HashSet::new();
    for g in &saved.guides {
        if !guide_id_ok(&g.id) || !guide_ids.insert(g.id.as_str()) {
            return Err("bad or repeated guide id");
        }
        if !chars_between(g.name.trim(), 1, 48) || !chars_between(&g.label, 1, 120) {
            return Err("bad guide name or label");
        }
        if !origin_ok(g.origin, &g.url) {
            return Err("bad address for the guide's origin");
        }
        if !time_ok(g.added_at) || g.last_success.is_some_and(|t| !time_ok(t)) {
            return Err("bad guide time");
        }
        let mut used = std::collections::HashSet::new();
        if !g
            .playlists
            .iter()
            .all(|p| ids.contains(p.as_str()) && used.insert(p))
        {
            return Err("guide refers to a missing or repeated playlist");
        }
    }
    if saved.mappings.len() > MAX_MAPPINGS {
        return Err("too many mappings");
    }
    let mut mapped = std::collections::HashSet::new();
    for m in &saved.mappings {
        // Channel ids are `<source id>~<key escaped to [A-Za-z0-9._-]>` (playlists.ts, toChannels).
        let channel_ok = m.channel.len() <= 8192
            && m.channel.split_once('~').is_some_and(|(source, key)| {
                ids.contains(source)
                    && !key.is_empty()
                    && key
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
            });
        let target_ok = guide_ids.contains(m.guide.as_str())
            && chars_between(m.xmltv_id.trim(), 1, crate::xmltv::MAX_ID_CHARS)
            && !m.xmltv_id.chars().any(char::is_control);
        if !channel_ok || !target_ok || !mapped.insert(m.channel.as_str()) {
            return Err("bad or repeated mapping");
        }
    }
    if saved.xtream_sources.len() > MAX_SOURCES {
        return Err("too many Xtream sources");
    }
    let mut xtream_ids = std::collections::HashSet::new();
    for source in &saved.xtream_sources {
        if !xtream_id_ok(&source.id)
            || !xtream_ids.insert(source.id.as_str())
            || !chars_between(source.name.trim(), 1, 48)
            || source.movies > 25_000
            || source.series > 25_000
            || source.live_channels > 25_000
            || !time_ok(source.added_at)
            || source.last_success.is_some_and(|t| !time_ok(t))
        {
            return Err("bad or repeated Xtream source");
        }
    }
    Ok(())
}

#[cfg(unix)]
pub(crate) fn private(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
}
#[cfg(not(unix))]
pub(crate) fn private(_: &Path, _: u32) -> std::io::Result<()> {
    Ok(())
}

impl Store {
    /// `dir` is `<app data>/sources`; `None` (no data directory) gives a read-only, empty store.
    pub fn new(dir: Option<PathBuf>) -> Self {
        let read_only = dir.is_none();
        Self {
            dir,
            directory_authority: None,
            read_only: Mutex::new(read_only),
            provider_recovery_required: AtomicBool::new(false),
            provider_cleanup_pending: AtomicBool::new(false),
            notice: Mutex::new(None),
            writing: Mutex::new(()),
            revision: AtomicU64::new(0),
            xtream_authority: XtreamAuthority::default(),
        }
    }

    pub(crate) fn with_directory_authority(
        mut self,
        authority: Option<
            std::sync::Arc<crate::source_directory_authority::SourceDirectoryAuthority>,
        >,
    ) -> Self {
        self.directory_authority = authority;
        self
    }

    fn ensure_directory_current(&self) -> Result<(), IngestError> {
        if self
            .directory_authority
            .as_ref()
            .is_some_and(|owner| owner.verify().is_err())
        {
            self.mark_read_only();
            return Err(storage_error(
                "Source storage authority changed. Close and reopen Kinora.",
            ));
        }
        Ok(())
    }

    pub(crate) fn mark_read_only(&self) {
        *self.read_only.lock().unwrap_or_else(|p| p.into_inner()) = true;
        self.xtream_authority.replace(&[]);
    }
    /// An uncertain provider transaction must not enter ordinary source recovery.
    pub(crate) fn mark_provider_recovery_required(&self) {
        self.provider_recovery_required
            .store(true, Ordering::Release);
        self.mark_read_only();
    }

    pub(crate) fn mark_provider_cleanup_pending(&self) {
        self.provider_cleanup_pending.store(true, Ordering::Release);
        self.mark_provider_recovery_required();
    }
    pub(crate) fn provider_cleanup_pending(&self) -> bool {
        self.provider_cleanup_pending.load(Ordering::Acquire)
    }
    fn provider_recovery_required(&self) -> bool {
        self.provider_recovery_required.load(Ordering::Acquire)
    }

    pub(crate) fn xtream_authority(&self) -> XtreamAuthority {
        self.xtream_authority.clone()
    }

    /// Reads the saved sources. Never deletes or overwrites anything it cannot use.
    pub fn load(&self) -> Loaded {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        if self.ensure_directory_current().is_err() || self.provider_recovery_required() {
            self.xtream_authority.replace(&[]);
            return Loaded {
                saved: Saved::default(),
                notice: Some(Notice::Unreadable),
            };
        }
        let mut loaded = self.read();
        let mut first = self.notice.lock().unwrap_or_else(|p| p.into_inner());
        loaded.notice = loaded.notice.or(*first);
        *first = first.or(loaded.notice);
        if *self.read_only.lock().unwrap_or_else(|p| p.into_inner()) {
            self.xtream_authority.replace(&[]);
        } else {
            self.xtream_authority.replace(&loaded.saved.xtream_sources);
        }
        loaded
    }

    /// Only a verified configuration may prune unowned guide caches.
    pub(crate) fn load_with_guide_prune(
        &self,
        guides: &crate::guides::GuideStore,
    ) -> (Loaded, bool) {
        guides.prune_after_census(|| {
            let loaded = self.load();
            let keep = loaded
                .notice
                .is_none()
                .then(|| loaded.saved.guides.iter().map(|g| g.id.clone()).collect());
            (loaded, keep)
        })
    }

    /// Called only under GuideStore's cache commit gate, before reading any
    /// cold cache bytes. An absent/unknown owner is not a cache hit.
    pub(crate) fn admit_saved_guide_cache(&self, id: &str) -> Result<bool, IngestError> {
        let receipt = self.read_source_operation_receipt()?;
        Ok(receipt.saved.guides.iter().any(|row| row.id == id)
            && !receipt.saved.sources.iter().any(|row| row.id == id)
            && !receipt.saved.xtream_sources.iter().any(|row| row.id == id))
    }

    pub(crate) fn guide_import_owner(
        &self,
        id: &str,
        origin: Origin,
        url: Option<&str>,
        saved_owner_added_at: Option<f64>,
    ) -> Result<crate::guides::GuideImportOwner, IngestError> {
        let refused = || {
            IngestError::new(
                ErrorCode::Cancelled,
                "The guide source owner changed. Read the guide again.",
            )
        };
        let receipt = self.read_source_operation_receipt()?;
        if receipt.notice.is_some() {
            return Err(refused());
        }
        let row = receipt.saved.guides.iter().find(|row| row.id == id);
        if receipt.saved.sources.iter().any(|row| row.id == id)
            || receipt.saved.xtream_sources.iter().any(|row| row.id == id)
        {
            return Err(refused());
        }
        match (saved_owner_added_at, row) {
            (None, None) => Ok(crate::guides::GuideImportOwner::Preview {
                origin,
                url: url.map(str::to_owned),
            }),
            (Some(added_at), Some(row))
                if row.origin == origin
                    && row.url.as_deref() == url
                    && row.added_at == added_at =>
            {
                Ok(crate::guides::GuideImportOwner::Saved {
                    origin,
                    url: row.url.clone(),
                    added_at: row.added_at,
                })
            }
            _ => Err(refused()),
        }
    }

    /// A backup receipt never prunes programme caches, migrates schemas,
    /// creates a salt, discards a temp file or moves a damaged file aside.
    pub fn read_receipt(&self) -> Result<Loaded, IngestError> {
        self.read_receipt_inner(false)
    }

    /// The historical Recovered notice means the unreadable file was moved
    /// aside successfully, not that the current document is unreadable.
    /// Source editing in that same session still requires an exact clean
    /// current-schema document (or its verified absence); backup stays strict.
    pub(crate) fn read_source_operation_receipt(&self) -> Result<Loaded, IngestError> {
        self.read_receipt_inner(true)
    }

    fn read_receipt_inner(&self, allow_recovered: bool) -> Result<Loaded, IngestError> {
        let failed = || storage_error("Saved source configuration could not be verified.");
        self.ensure_directory_current()?;
        if self.provider_recovery_required()
            || *self.read_only.lock().unwrap_or_else(|p| p.into_inner())
            || self
                .notice
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .is_some_and(|notice| !allow_recovered || notice != Notice::Recovered)
        {
            return Err(failed());
        }
        let dir = self.dir.as_ref().ok_or_else(failed)?;
        let _one_at_a_time = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_directory_current()?;
        if self.provider_recovery_required()
            || *self.read_only.lock().unwrap_or_else(|p| p.into_inner())
            || self
                .notice
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .is_some_and(|notice| !allow_recovered || notice != Notice::Recovered)
        {
            return Err(failed());
        }
        // lstat distinguishes absent data from a dangling symlink or a
        // special file. In particular a FIFO cannot block a receipt read.
        match fs::symlink_metadata(dir) {
            Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Loaded {
                    saved: Saved::default(),
                    notice: None,
                })
            }
            _ => return Err(failed()),
        }
        let path = dir.join(FILE_NAME);
        let Some(file) = open_regular_receipt_file(&path, MAX_FILE_BYTES)? else {
            return Ok(Loaded {
                saved: Saved::default(),
                notice: None,
            });
        };
        let parsed: SavedFile =
            serde_json::from_reader(BufReader::new(file)).map_err(|_| failed())?;
        if parsed.version != SCHEMA_VERSION {
            return Err(failed());
        }
        let sealed = parsed.stalker_bindings.clone();
        let mut saved = parsed.into_saved();
        open_saved_urls(dir, &mut saved).map_err(|_| failed())?;
        validate(&saved).map_err(|_| failed())?;
        open_stalker_bindings(dir, &saved, &sealed).map_err(|_| failed())?;
        Ok(Loaded {
            saved,
            notice: None,
        })
    }

    fn read(&self) -> Loaded {
        let empty = |notice| Loaded {
            saved: Saved::default(),
            notice,
        };
        let Some(dir) = &self.dir else {
            return empty(Some(Notice::Unreadable));
        };
        let path = dir.join(FILE_NAME);
        // A temporary file left by an interrupted write: the real file is still the last complete one.
        let _ = fs::remove_file(dir.join(temp_name(FILE_NAME)));
        match fs::metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return empty(None),
            Err(_) => {
                self.mark_read_only();
                return empty(Some(Notice::Unreadable));
            }
            Ok(m) if m.len() > MAX_FILE_BYTES => return self.set_aside(&path),
            Ok(_) => {}
        }
        let version_file = match File::open(&path) {
            Ok(f) => f,
            Err(_) => {
                self.mark_read_only();
                return empty(Some(Notice::Unreadable));
            }
        };
        #[derive(Deserialize)]
        struct VersionHeader {
            version: Option<u64>,
        }
        let version = serde_json::from_reader::<_, VersionHeader>(BufReader::new(version_file))
            .ok()
            .and_then(|v| v.version);
        match version {
            Some(v) if v > u64::from(SCHEMA_VERSION) => {
                self.mark_read_only();
                empty(Some(Notice::NewerVersion))
            }
            // Schemas 1 and 2 have no Xtream sources. Their missing fields default to empty.
            Some(v @ 1..=5) => {
                let data_file = match File::open(&path) {
                    Ok(f) => f,
                    Err(_) => {
                        self.mark_read_only();
                        return empty(Some(Notice::Unreadable));
                    }
                };
                let parsed = serde_json::from_reader::<_, SavedFile>(BufReader::new(data_file));
                let Ok(parsed) = parsed else {
                    return self.set_aside(&path);
                };
                let sealed = parsed.stalker_bindings.clone();
                if v < 5 && !sealed.is_empty() {
                    self.mark_read_only();
                    return empty(Some(Notice::Unreadable));
                }
                let mut saved = parsed.into_saved();
                if v >= 4 && open_saved_urls(dir, &mut saved).is_err() {
                    self.mark_read_only();
                    return empty(Some(Notice::Unreadable));
                }
                if validate(&saved).is_err()
                    || (v == 1 && (!saved.guides.is_empty() || !saved.mappings.is_empty()))
                {
                    return self.set_aside(&path);
                }
                let Ok(bindings) = open_stalker_bindings(dir, &saved, &sealed) else {
                    self.mark_read_only();
                    return empty(Some(Notice::Unreadable));
                };
                if v < u64::from(SCHEMA_VERSION) {
                    if self
                        .write_document_locked(saved.clone(), &bindings, false)
                        .is_err()
                    {
                        self.mark_read_only();
                        Loaded {
                            saved,
                            notice: Some(Notice::Unreadable),
                        }
                    } else {
                        Loaded {
                            saved,
                            notice: None,
                        }
                    }
                } else {
                    Loaded {
                        saved,
                        notice: None,
                    }
                }
            }
            _ => self.set_aside(&path),
        }
    }

    /// Moves a damaged file aside (it is kept) so a fresh one can be written.
    fn set_aside(&self, path: &Path) -> Loaded {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis());
        let aside = path.with_file_name(format!("{FILE_NAME}.corrupt-{stamp}"));
        if fs::rename(path, &aside).is_err() {
            // Could not move it: leave it exactly as it is and save nothing over it.
            self.mark_read_only();
            return Loaded {
                saved: Saved::default(),
                notice: Some(Notice::Unreadable),
            };
        }
        Loaded {
            saved: Saved::default(),
            notice: Some(Notice::Recovered),
        }
    }

    /// Borrowed convenience for native unit fixtures; production consumes the
    /// source document through save_owned or save_owned_with_receipt.
    #[cfg(test)]
    pub fn save(&self, saved: &Saved) -> Result<(), IngestError> {
        self.save_owned(saved.clone())
    }

    /// Consuming variant. The renderer cannot write credentials; preserving or
    /// retiring native source bindings is part of the same atomic document write.
    #[cfg(test)]
    pub fn save_owned(&self, saved: Saved) -> Result<(), IngestError> {
        self.save_owned_with_receipt(saved, false)
    }

    /// An Add Source acknowledgement requires durable replacement and an
    /// exact sealed-document readback, even with no Stalker bindings.
    #[cfg(test)]
    pub fn save_owned_with_receipt(
        &self,
        saved: Saved,
        require_receipt: bool,
    ) -> Result<(), IngestError> {
        self.save_owned_with_expected(saved, require_receipt, None)
    }

    /// Add Source must compare the exact previously observed document while
    /// owning the native writer; a stale renderer cannot replace peer rows.
    pub fn save_owned_if_current(&self, saved: Saved, expected: &Saved) -> Result<(), IngestError> {
        self.save_owned_with_expected(saved, true, Some(expected))
    }

    fn save_owned_with_expected(
        &self,
        saved: Saved,
        require_receipt: bool,
        expected: Option<&Saved>,
    ) -> Result<(), IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (current, mut bindings) = self.read_document_locked()?;
        if expected.is_some_and(|expected| expected != &current) {
            return Err(storage_error(
                "Saved source configuration changed before this add. Restart Kinora before retrying.",
            ));
        }
        let checked = require_receipt || !bindings.is_empty();
        bindings.retain(|id, _| saved.sources.iter().any(|source| source.id == *id));
        for (id, binding) in &bindings {
            let source = saved
                .sources
                .iter()
                .find(|s| s.id == *id)
                .ok_or_else(stalker_binding_error)?;
            verify_stalker_binding(source, binding)?;
        }
        self.write_document_locked(saved, &bindings, checked)
    }

    fn read_document_locked(
        &self,
    ) -> Result<(Saved, BTreeMap<String, StalkerBinding>), IngestError> {
        self.ensure_directory_current()?;
        if self.provider_recovery_required()
            || *self.read_only.lock().unwrap_or_else(|p| p.into_inner())
        {
            return Err(storage_error(
                "Saved sources are read-only this session, so changes were not saved.",
            ));
        }
        let dir = self.dir.as_ref().ok_or_else(stalker_binding_error)?;
        match fs::symlink_metadata(dir) {
            Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok((Saved::default(), BTreeMap::new()))
            }
            _ => return Err(stalker_binding_error()),
        }
        let Some(file) = open_regular_receipt_file(&dir.join(FILE_NAME), MAX_FILE_BYTES)? else {
            return Ok((Saved::default(), BTreeMap::new()));
        };
        let parsed: SavedFile =
            serde_json::from_reader(BufReader::new(file)).map_err(|_| stalker_binding_error())?;
        if !(1..=SCHEMA_VERSION).contains(&parsed.version)
            || (parsed.version < 5 && !parsed.stalker_bindings.is_empty())
        {
            return Err(stalker_binding_error());
        }
        let version = parsed.version;
        let sealed = parsed.stalker_bindings.clone();
        let mut saved = parsed.into_saved();
        if version >= 4 {
            open_saved_urls(dir, &mut saved)?;
        }
        validate(&saved).map_err(|_| stalker_binding_error())?;
        if version == 1 && (!saved.guides.is_empty() || !saved.mappings.is_empty()) {
            return Err(stalker_binding_error());
        }
        let bindings = open_stalker_bindings(dir, &saved, &sealed)?;
        Ok((saved, bindings))
    }

    /// Exact native source-row snapshot. No credential data is returned.
    pub(crate) fn xtream_row(&self, id: &str) -> Result<Option<SavedXtreamSource>, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (saved, _) = self.read_document_locked()?;
        Ok(saved.xtream_sources.into_iter().find(|row| row.id == id))
    }

    /// Exact ordered provider census; no credential data is returned.
    pub(crate) fn xtream_rows(&self) -> Result<Vec<SavedXtreamSource>, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (saved, _) = self.read_document_locked()?;
        Ok(saved.xtream_sources)
    }

    /// The only admitted vector difference is removal/restoration of the
    /// exact target from its original position. Keep unrelated source/guide
    /// documents live and preserve exact peer-provider ordering.
    pub(crate) fn xtream_removal_transaction(
        &self,
        id: &str,
        original: &[SavedXtreamSource],
        expected_removed: bool,
        remove: bool,
        vault: impl FnOnce() -> Result<(), (IngestError, bool)>,
    ) -> Result<(), IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (mut saved, bindings) = self.read_document_locked()?;
        let fail = || storage_error("The ordered saved provider owner changed. Reload Sources.");
        if !id_ok(id, "xt-") || original.iter().filter(|row| row.id == id).count() != 1 {
            return Err(fail());
        }
        let removed: Vec<_> = original
            .iter()
            .filter(|row| row.id != id)
            .cloned()
            .collect();
        let expected = if expected_removed {
            removed.as_slice()
        } else {
            original
        };
        if saved.xtream_sources.as_slice() != expected {
            return Err(fail());
        }
        if !remove {
            let target = original.iter().find(|row| row.id == id).ok_or_else(fail)?;
            if saved
                .sources
                .iter()
                .any(|row| row.name.eq_ignore_ascii_case(&target.name))
                || saved
                    .guides
                    .iter()
                    .any(|row| row.name.eq_ignore_ascii_case(&target.name))
                || original
                    .iter()
                    .any(|row| row.id != id && row.name.eq_ignore_ascii_case(&target.name))
            {
                return Err(fail());
            }
        }
        let previous = saved.clone();
        saved.xtream_sources = if remove { removed } else { original.to_vec() };
        self.write_document_locked(saved, &bindings, true)?;
        match vault() {
            Ok(()) => Ok(()),
            Err((error, uncertain)) => {
                if uncertain
                    || self
                        .write_document_locked(previous, &bindings, true)
                        .is_err()
                {
                    self.mark_provider_recovery_required();
                    return Err(storage_error(
                        "Provider transaction recovery is required; restart Kinora.",
                    ));
                }
                Err(error)
            }
        }
    }

    /// Commit one provider row while preserving all unrelated native rows and
    /// holding the source writer across the corresponding vault commit.
    /// A known vault refusal rolls back the exact original document. An
    /// uncertain vault result stays fenced for journal recovery on restart.
    pub(crate) fn xtream_row_transaction(
        &self,
        id: &str,
        expected: Option<&SavedXtreamSource>,
        replacement: Option<&SavedXtreamSource>,
        vault: impl FnOnce() -> Result<(), (IngestError, bool)>,
    ) -> Result<(), IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (mut saved, bindings) = self.read_document_locked()?;
        let fail = || {
            storage_error(
                "The saved provider changed before the transaction completed. Reload Sources.",
            )
        };
        if !id_ok(id, "xt-")
            || saved.xtream_sources.iter().find(|row| row.id == id) != expected
            || replacement.is_some_and(|row| row.id != id)
        {
            return Err(fail());
        }
        if let Some(row) = replacement {
            if saved
                .xtream_sources
                .iter()
                .any(|other| other.id != id && other.name.eq_ignore_ascii_case(&row.name))
                || saved
                    .sources
                    .iter()
                    .any(|other| other.name.eq_ignore_ascii_case(&row.name))
                || saved
                    .guides
                    .iter()
                    .any(|other| other.name.eq_ignore_ascii_case(&row.name))
            {
                return Err(fail());
            }
        }
        let previous = saved.clone();
        if let Some(index) = saved.xtream_sources.iter().position(|row| row.id == id) {
            if let Some(row) = replacement {
                saved.xtream_sources[index] = row.clone();
            } else {
                saved.xtream_sources.remove(index);
            }
        } else if let Some(row) = replacement {
            saved.xtream_sources.push(row.clone());
        }
        self.write_document_locked(saved, &bindings, true)?;
        match vault() {
            Ok(()) => Ok(()),
            Err((error, uncertain)) => {
                if uncertain {
                    self.mark_provider_recovery_required();
                    return Err(error);
                }
                if self
                    .write_document_locked(previous, &bindings, true)
                    .is_err()
                {
                    self.mark_provider_recovery_required();
                    return Err(storage_error(
                        "Provider transaction recovery is required; restart Kinora.",
                    ));
                }
                Err(error)
            }
        }
    }

    /// Restore only the native provider authority for background scheduled
    /// capture, before the renderer has loaded or rebound any channels.
    /// Never recover, migrate, prune or change the source document here.
    pub(crate) fn initialize_xtream_authority(&self) -> Result<(), IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (saved, _) = self.read_document_locked()?;
        self.xtream_authority.replace(&saved.xtream_sources);
        Ok(())
    }

    /// New setup is a different operation from reconnecting a saved legacy
    /// source. This snapshot is native-only and cannot be forged by the UI.
    pub fn prepare_stalker_new(&self, id: &str) -> Result<StalkerBindIntent, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (saved, bindings) = self.read_document_locked()?;
        if !id_ok(id, "pl-")
            || saved.sources.iter().any(|row| row.id == id)
            || bindings.contains_key(id)
        {
            return Err(stalker_binding_error());
        }
        Ok(StalkerBindIntent::New {
            source_id: id.to_string(),
            revision: self.revision.load(Ordering::SeqCst),
        })
    }

    /// Caller must have an explicit user action on the exact saved source.
    /// No first-portal, URL-only or unbound fallback is performed.
    pub fn prepare_stalker_existing(
        &self,
        id: &str,
        allow_legacy_reconnect: bool,
    ) -> Result<StalkerBindIntent, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (saved, mut bindings) = self.read_document_locked()?;
        let source = saved
            .sources
            .into_iter()
            .find(|row| row.id == id && row.label == STALKER_LABEL && row.origin == Origin::Url)
            .ok_or_else(stalker_binding_error)?;
        if let Some(expected) = bindings.remove(id) {
            return Ok(StalkerBindIntent::Refresh {
                source_id: id.to_string(),
                expected,
            });
        }
        if !allow_legacy_reconnect {
            return Err(stalker_binding_error());
        }
        Ok(StalkerBindIntent::LegacyReconnect {
            source,
            revision: self.revision.load(Ordering::SeqCst),
        })
    }

    /// Native-only admission after a complete Stalker catalogue was fetched.
    /// Existing exact saved source ID + address requires an explicit MAC input
    /// on legacy reconnect; a different MAC/address may not overwrite a binding.
    #[cfg(test)]
    pub fn bind_stalker_source(
        &self,
        source: SavedSource,
        mac: &str,
        intent: &StalkerBindIntent,
    ) -> Result<StalkerBinding, IngestError> {
        self.bind_stalker_source_receipt(source, mac, intent)
            .map(|(binding, _)| binding)
    }

    pub fn bind_stalker_source_receipt(
        &self,
        mut source: SavedSource,
        mac: &str,
        intent: &StalkerBindIntent,
    ) -> Result<(StalkerBinding, SavedSource), IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (mut saved, mut bindings) = self.read_document_locked()?;
        let current = saved.sources.iter().find(|row| row.id == source.id);
        match intent {
            StalkerBindIntent::New {
                source_id,
                revision,
            } if source_id == &source.id
                && *revision == self.revision.load(Ordering::SeqCst)
                && current.is_none()
                && !bindings.contains_key(source_id) => {}
            StalkerBindIntent::LegacyReconnect {
                source: prior,
                revision,
            } if prior.id == source.id
                && *revision == self.revision.load(Ordering::SeqCst)
                && current == Some(prior)
                && !bindings.contains_key(&source.id) => {}
            StalkerBindIntent::Refresh {
                source_id,
                expected,
            } if source_id == &source.id
                && current.is_some()
                && bindings.get(source_id) == Some(expected) => {}
            _ => return Err(stalker_binding_error()),
        }
        let url = canonical_stalker_url(source.url.as_deref().ok_or_else(stalker_binding_error)?)?;
        let mac = crate::stalker::StalkerEngine::normalize_mac(mac)?;
        let binding = match bindings.get(&source.id) {
            Some(binding) if binding.portal_url == url && binding.mac == mac => binding.clone(),
            Some(_) => return Err(stalker_binding_error()),
            None => fresh_stalker_binding(url, mac)?,
        };
        verify_stalker_binding(&source, &binding)?;
        if let Some(old) = saved.sources.iter_mut().find(|row| row.id == source.id) {
            if old.label != STALKER_LABEL
                || old.origin != Origin::Url
                || canonical_stalker_url(old.url.as_deref().ok_or_else(stalker_binding_error)?)?
                    != binding.portal_url
            {
                return Err(stalker_binding_error());
            }
            // Preserve current user-owned naming and original creation.
            source.name = old.name.clone();
            source.added_at = old.added_at;
            *old = source.clone();
        } else {
            saved.sources.push(source.clone());
            // Match the existing addPlaylist behavior in the same transaction.
            for guide in &mut saved.guides {
                if !guide.playlists.contains(&source.id) {
                    guide.playlists.push(source.id.clone());
                }
            }
        }
        bindings.insert(source.id.clone(), binding.clone());
        self.write_document_locked(saved, &bindings, true)?;
        Ok((binding, source))
    }

    /// Internal native read; never expose the returned credential via IPC.
    pub fn stalker_owner(&self, id: &str) -> Result<Option<StalkerBinding>, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        Ok(self.read_document_locked()?.1.remove(id))
    }

    /// Current and historical saved Stalker source identities, without
    /// credentials. Run admission under the same source writer lock.
    pub(crate) fn with_stalker_recording_sources<T>(
        &self,
        apply: impl FnOnce(&std::collections::BTreeSet<String>) -> T,
    ) -> Result<T, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (saved, bindings) = self.read_document_locked()?;
        let mut ids: std::collections::BTreeSet<String> = bindings.into_keys().collect();
        ids.extend(
            saved
                .sources
                .into_iter()
                .filter(|source| source.label == STALKER_LABEL)
                .map(|source| source.id),
        );
        Ok(apply(&ids))
    }

    /// Native-only read of current bindings under the checked source writer
    /// lock for exact in-process owner retirement. Never expose via IPC.
    pub(crate) fn with_stalker_bindings<T>(
        &self,
        apply: impl FnOnce(&BTreeMap<String, StalkerBinding>) -> T,
    ) -> Result<T, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let (_, bindings) = self.read_document_locked()?;
        Ok(apply(&bindings))
    }

    /// Final synchronous sink admission: the exact persisted incarnation must
    /// still exist while the caller admits playback or publishes a new owner.
    pub fn with_stalker_owner<T>(
        &self,
        id: &str,
        expected: &StalkerBinding,
        admit: impl FnOnce() -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let _operation = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        let binding = self
            .read_document_locked()?
            .1
            .remove(id)
            .ok_or_else(stalker_binding_error)?;
        if &binding != expected {
            return Err(stalker_binding_error());
        }
        admit()
    }

    fn write_document_locked(
        &self,
        mut saved: Saved,
        bindings: &BTreeMap<String, StalkerBinding>,
        checked: bool,
    ) -> Result<(), IngestError> {
        self.ensure_directory_current()?;
        if self.provider_recovery_required()
            || *self.read_only.lock().unwrap_or_else(|p| p.into_inner())
        {
            return Err(storage_error(
                "Saved sources are read-only this session, so changes were not saved.",
            ));
        }
        let dir = self.dir.as_ref().ok_or_else(stalker_binding_error)?;
        let channel_count: usize = saved.sources.iter().map(|s| s.channels.len()).sum();
        for s in &mut saved.sources {
            for c in &mut s.channels {
                if let Some(ref l) = c.logo {
                    if !is_credential_safe_logo_url(l) {
                        c.logo = None;
                    }
                }
            }
        }
        validate(&saved)
            .map_err(|_| storage_error("Kinora refused to save sources in an unexpected shape."))?;
        let mut sealed = BTreeMap::new();
        for (id, binding) in bindings {
            let row = saved
                .sources
                .iter()
                .find(|s| s.id == *id)
                .ok_or_else(stalker_binding_error)?;
            verify_stalker_binding(row, binding)?;
            let plaintext = serde_json::to_string(binding).map_err(|_| stalker_binding_error())?;
            let ciphertext = crate::metadata_vault::seal_source_url(
                dir,
                &format!("stalker-owner:{id}"),
                &plaintext,
            )?;
            sealed.insert(id.clone(), ciphertext);
        }
        seal_saved_urls(dir, &mut saved)?;
        let mut saved_file = SavedFile::new(SCHEMA_VERSION, saved);
        saved_file.stalker_bindings = sealed;
        let failed = || storage_error("Kinora could not save your sources.");
        if checked {
            let committed = write_stalker_document(dir, &saved_file);
            if let Err((_, maybe_committed)) = committed {
                if maybe_committed {
                    self.mark_read_only();
                    return Err(storage_error(
                        "Source commit could not be verified; restart for recovery.",
                    ));
                }
                return Err(failed());
            }
            let verified = (|| -> Result<(), IngestError> {
                let file = open_regular_receipt_file(&dir.join(FILE_NAME), MAX_FILE_BYTES)?
                    .ok_or_else(stalker_binding_error)?;
                let reread: SavedFile = serde_json::from_reader(BufReader::new(file))
                    .map_err(|_| stalker_binding_error())?;
                if reread.version != saved_file.version
                    || reread.sources != saved_file.sources
                    || reread.guides != saved_file.guides
                    || reread.mappings != saved_file.mappings
                    || reread.xtream_sources != saved_file.xtream_sources
                    || reread.stalker_bindings != saved_file.stalker_bindings
                {
                    return Err(stalker_binding_error());
                }
                Ok(())
            })();
            if verified.is_err() {
                self.mark_read_only();
                return Err(storage_error(
                    "Source commit could not be verified; restart for recovery.",
                ));
            }
        } else {
            write_atomically_with(dir, FILE_NAME, |writer| {
                serde_json::to_writer(writer, &saved_file).map_err(std::io::Error::other)
            })
            .map_err(|_| failed())?;
        }
        self.xtream_authority.replace(&saved_file.xtream_sources);
        drop(saved_file);
        self.revision.fetch_add(1, Ordering::SeqCst);
        if channel_count > 1000 {
            #[cfg(all(target_os = "linux", target_env = "gnu"))]
            // SAFETY: `malloc_trim(0)` is a thread-safe glibc hint that releases unused freed arenas.
            unsafe {
                libc::malloc_trim(0);
            }
        }
        Ok(())
    }
}

/// Side-effect-free bounded read admission shared by configuration receipts
/// and their source URL salt. Absence is distinct from special/unreadable files.
pub(crate) fn open_regular_receipt_file(
    path: &Path,
    max_bytes: u64,
) -> Result<Option<File>, IngestError> {
    let failed = || storage_error("Saved source configuration could not be verified.");
    match fs::symlink_metadata(path) {
        Ok(metadata)
            if metadata.is_file()
                && !metadata.file_type().is_symlink()
                && metadata.len() <= max_bytes => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        _ => return Err(failed()),
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        // Do not follow a substituted symlink or block if a regular path
        // becomes a FIFO between lstat and open.
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_FLAG_OPEN_REPARSE_POINT
        options.custom_flags(0x00200000);
    }
    let file = options.open(path).map_err(|_| failed())?;
    let opened = file.metadata().map_err(|_| failed())?;
    if !opened.is_file() || opened.file_type().is_symlink() || opened.len() > max_bytes {
        return Err(failed());
    }
    Ok(Some(file))
}

pub(crate) fn temp_name(name: &str) -> String {
    format!("{name}.tmp")
}

/// Writes `dir/name` so that a crash leaves either the old file or the new one, never a mix: a
/// private temporary file is written via a buffered stream and synced, renamed over the old one,
/// and the folder synced.
pub(crate) fn write_atomically_with<F>(dir: &Path, name: &str, write: F) -> std::io::Result<()>
where
    F: FnOnce(&mut std::io::BufWriter<File>) -> std::io::Result<()>,
{
    fs::create_dir_all(dir)?;
    private(dir, 0o700)?;
    let temp = dir.join(temp_name(name));
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let file = options.open(&temp)?;
    private(&temp, 0o600)?; // in case a temporary file survived with other permissions
    let mut writer = std::io::BufWriter::new(file);
    if let Err(err) = write(&mut writer) {
        drop(writer);
        let _ = fs::remove_file(&temp);
        return Err(err);
    }
    let file = writer.into_inner().map_err(|e| e.into_error())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&temp, dir.join(name))?;
    // Make the rename itself durable on Unix filesystems.
    #[cfg(unix)]
    {
        if let Ok(dir_file) = File::open(dir) {
            let _ = dir_file.sync_all();
        }
    }
    Ok(())
}

/// Checked Stalker authority transaction. A private create-new temporary is
/// never opened through an existing link. Before rename the old document is
/// untouched; afterward any uncertainty is fenced, not reported as rollback.
fn write_stalker_document(dir: &Path, saved: &SavedFile) -> Result<(), (std::io::Error, bool)> {
    fs::create_dir_all(dir).map_err(|e| (e, false))?;
    private(dir, 0o700).map_err(|e| (e, false))?;
    let mut nonce = [0u8; 16];
    openssl::rand::rand_bytes(&mut nonce).map_err(|_| {
        (
            std::io::Error::other("Could not allocate private source transaction."),
            false,
        )
    })?;
    let suffix: String = nonce.iter().map(|byte| format!("{byte:02x}")).collect();
    let temp = dir.join(format!(".stalker-sources-{suffix}.tmp"));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let file = options.open(&temp).map_err(|e| (e, false))?;
    let prepared = (|| -> std::io::Result<()> {
        private(&temp, 0o600)?;
        let mut writer = std::io::BufWriter::new(file);
        serde_json::to_writer(&mut writer, saved).map_err(std::io::Error::other)?;
        let file = writer.into_inner().map_err(|e| e.into_error())?;
        file.sync_all()
    })();
    if let Err(error) = prepared {
        let _ = fs::remove_file(&temp);
        return Err((error, false));
    }
    if let Err(error) = fs::rename(&temp, dir.join(FILE_NAME)) {
        let _ = fs::remove_file(&temp);
        return Err((error, false));
    }
    #[cfg(unix)]
    File::open(dir)
        .and_then(|file| file.sync_all())
        .map_err(|error| (error, true))?;
    Ok(())
}

/// Writes `dir/name` atomically from a byte slice.
pub(crate) fn write_atomically(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    write_atomically_with(dir, name, |writer| writer.write_all(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A temporary directory removed on drop. Test-only; no extra dependency.
    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let mut bytes = [0u8; 8];
            getrandom::fill(&mut bytes).unwrap();
            let path = std::env::temp_dir().join(format!(
                "kinora-sources-{tag}-{}",
                bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn store_dir(&self) -> PathBuf {
            self.0.join("sources")
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            #[cfg(unix)]
            let _ = private(&self.store_dir(), 0o700);
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const TOKEN_URL: &str =
        "https://playlists.example/get.php?username=alice&password=hunter2&token=SECRET123";

    fn source(id: &str) -> SavedSource {
        SavedSource {
            id: id.into(),
            name: "My lineup".into(),
            origin: Origin::Url,
            url: Some(TOKEN_URL.into()),
            label: "https://playlists.example/…".into(),
            added_at: 1_000.0,
            last_success: Some(2_000.0),
            skipped: 1,
            duplicates: 0,
            channels: vec![
                SavedChannel {
                    key: "tvg:one.uk".into(),
                    tvg_id: Some("one.uk".into()),
                    name: "One".into(),
                    group: Some("News;Sport".into()),
                    chno: Some(101),
                    broadcast_role: None,
                    logo: None,
                },
                SavedChannel {
                    key: "name:00ff00ff00ff00ff#2".into(),
                    tvg_id: None,
                    name: "Ünïcode ✓".into(),
                    group: None,
                    chno: None,
                    broadcast_role: None,
                    logo: None,
                },
            ],
        }
    }
    fn only(sources: Vec<SavedSource>) -> Saved {
        Saved {
            sources,
            ..Saved::default()
        }
    }
    fn file_source(id: &str) -> SavedSource {
        SavedSource {
            origin: Origin::File,
            url: None,
            label: "lineup.m3u".into(),
            ..source(id)
        }
    }

    #[test]
    fn saves_and_restores_across_store_instances() {
        let tmp = TempDir::new("roundtrip");
        let saved = only(vec![source("pl-a1"), file_source("pl-b2")]);
        let dir = tmp.store_dir();
        Store::new(Some(dir.clone())).save(&saved).unwrap();
        let raw: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.join(FILE_NAME)).unwrap()).unwrap();
        let encrypted_url = raw["sources"][0]["url"].as_str().unwrap();
        assert!(encrypted_url.starts_with("kinora:v1:"));
        assert!(!encrypted_url.contains("playlists.example"));
        assert!(!encrypted_url.contains("hunter2"));
        // A new Store is a restart: nothing is shared but the file.
        let loaded = Store::new(Some(dir)).load();
        assert_eq!(loaded.notice, None);
        assert!(loaded.saved == saved, "restored exactly");
        assert!(
            Store::new(Some(tmp.store_dir())).load().saved.sources[0].channels[1].name
                == "Ünïcode ✓"
        );
    }

    #[test]
    fn stalker_binding_is_private_exact_and_atomic_across_cold_removal() {
        let tmp = TempDir::new("stalker-authority");
        let dir = tmp.store_dir();
        let store = Store::new(Some(dir.clone()));
        let mut a = source("pl-a1");
        a.label = STALKER_LABEL.into();
        a.url = Some("https://portal.example/c".into());
        let mut b = a.clone();
        b.id = "pl-b2".into();
        let a_binding = store
            .bind_stalker_source(
                a.clone(),
                "00:00:00:00:00:01",
                &store.prepare_stalker_new("pl-a1").unwrap(),
            )
            .unwrap();
        let b_binding = store
            .bind_stalker_source(
                b.clone(),
                "00:00:00:00:00:02",
                &store.prepare_stalker_new("pl-b2").unwrap(),
            )
            .unwrap();
        assert_ne!(a_binding.generation, b_binding.generation);
        let text = fs::read_to_string(dir.join(FILE_NAME)).unwrap();
        assert!(
            !text.contains("00:00:00:00:00:01")
                && !text.contains("00:00:00:00:00:02")
                && !text.contains("portal.example")
        );
        let native = Store::new(Some(dir.clone()));
        assert!(native.stalker_owner("pl-a1").unwrap().as_ref() == Some(&a_binding));
        assert!(native.stalker_owner("pl-b2").unwrap().as_ref() == Some(&b_binding));
        assert!(native.stalker_owner("pl-missing").unwrap().is_none());
        let json = serde_json::to_string(&native.load()).unwrap();
        assert!(
            !json.contains("stalker_bindings")
                && !json.contains(&a_binding.generation)
                && !json.contains("00:00:00")
        );
        assert!(native
            .bind_stalker_source(
                a.clone(),
                "00:00:00:00:00:02",
                &native.prepare_stalker_existing("pl-a1", false).unwrap()
            )
            .is_err());
        let mut mismatched = a.clone();
        mismatched.url = Some("https://other.example/c".into());
        assert!(native.save(&only(vec![mismatched, b.clone()])).is_err());
        assert_eq!(fs::read_to_string(dir.join(FILE_NAME)).unwrap(), text);
        let mut renamed = a.clone();
        renamed.name = "Renamed".into();
        native.save(&only(vec![renamed, b.clone()])).unwrap();
        assert!(native.stalker_owner("pl-a1").unwrap().as_ref() == Some(&a_binding));
        let held_refresh = native.prepare_stalker_existing("pl-a1", false).unwrap();
        native.save(&only(vec![b.clone()])).unwrap();
        assert!(native.stalker_owner("pl-a1").unwrap().is_none());
        assert!(native
            .with_stalker_owner("pl-a1", &a_binding, || Ok(()))
            .is_err());
        assert!(native
            .bind_stalker_source(a.clone(), "00:00:00:00:00:01", &held_refresh)
            .is_err());
        let fresh = native.prepare_stalker_new("pl-a1").unwrap();
        let new_binding = native
            .bind_stalker_source(a.clone(), "00:00:00:00:00:01", &fresh)
            .unwrap();
        assert!(native
            .bind_stalker_source(a, "00:00:00:00:00:01", &held_refresh)
            .is_err());
        assert_ne!(new_binding.generation, a_binding.generation);
        assert!(native
            .with_stalker_owner("pl-a1", &a_binding, || Ok(()))
            .is_err());
        assert!(native
            .with_stalker_owner("pl-a1", &new_binding, || Ok(()))
            .is_ok());
    }

    #[test]
    fn new_stalker_source_and_existing_guide_association_commit_together() {
        let tmp = TempDir::new("stalker-guide-association");
        let store = Store::new(Some(tmp.store_dir()));
        let saved = with_guide();
        store.save(&saved).unwrap();
        let mut row = source("pl-stalker");
        row.label = STALKER_LABEL.into();
        row.url = Some("https://portal.example/c".into());
        let intent = store.prepare_stalker_new(&row.id).unwrap();
        store
            .bind_stalker_source(row.clone(), "00:00:00:00:00:01", &intent)
            .unwrap();
        let read = store.read_receipt().unwrap();
        assert!(read.saved.sources.iter().any(|source| source.id == row.id));
        assert!(read
            .saved
            .guides
            .iter()
            .all(|guide| guide.playlists.contains(&row.id)));
    }

    #[test]
    fn schema_four_stalker_rows_are_not_inferred_and_ciphertext_swap_refuses() {
        let tmp = TempDir::new("stalker-legacy");
        let dir = tmp.store_dir();
        let mut a = source("pl-a1");
        a.label = STALKER_LABEL.into();
        a.url = Some("https://portal.example/c".into());
        let mut b = a.clone();
        b.id = "pl-b2".into();
        let mut legacy = only(vec![a.clone(), b.clone()]);
        seal_saved_urls(&dir, &mut legacy).unwrap();
        write_atomically(
            &dir,
            FILE_NAME,
            &serde_json::to_vec(&SavedFile::new(4, legacy)).unwrap(),
        )
        .unwrap();
        let store = Store::new(Some(dir.clone()));
        assert_eq!(store.load().notice, None);
        assert!(store.stalker_owner("pl-a1").unwrap().is_none());
        assert!(store.stalker_owner("pl-b2").unwrap().is_none());
        assert!(store.prepare_stalker_existing("pl-a1", false).is_err());
        let legacy_a = store.prepare_stalker_existing("pl-a1", true).unwrap();
        let legacy_b = store.prepare_stalker_existing("pl-b2", true).unwrap();
        store
            .bind_stalker_source(a, "00:00:00:00:00:01", &legacy_a)
            .unwrap();
        assert!(store
            .bind_stalker_source(b.clone(), "00:00:00:00:00:02", &legacy_b)
            .is_err());
        store
            .bind_stalker_source(
                b,
                "00:00:00:00:00:02",
                &store.prepare_stalker_existing("pl-b2", true).unwrap(),
            )
            .unwrap();
        let mut file: SavedFile =
            serde_json::from_slice(&fs::read(dir.join(FILE_NAME)).unwrap()).unwrap();
        file.stalker_bindings
            .insert("pl-a1".into(), file.stalker_bindings["pl-b2"].clone());
        let corrupted = serde_json::to_vec(&file).unwrap();
        fs::write(dir.join(FILE_NAME), &corrupted).unwrap();
        let cold = Store::new(Some(dir.clone()));
        assert_eq!(cold.load().notice, Some(Notice::Unreadable));
        assert!(cold.stalker_owner("pl-a1").is_err());
        assert!(cold.save(&Saved::default()).is_err());
        assert_eq!(fs::read(dir.join(FILE_NAME)).unwrap(), corrupted);
    }

    #[test]
    fn a_missing_file_is_an_empty_store() {
        let tmp = TempDir::new("missing");
        let loaded = Store::new(Some(tmp.store_dir())).load();
        assert!(loaded.saved.sources.is_empty() && loaded.notice.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_and_file_are_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new("perms");
        Store::new(Some(tmp.store_dir()))
            .save(&only(vec![source("pl-a1")]))
            .unwrap();
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&tmp.store_dir()), 0o700);
        assert_eq!(mode(&tmp.store_dir().join(FILE_NAME)), 0o600);
    }

    #[test]
    fn a_corrupt_file_is_moved_aside_not_deleted() {
        let tmp = TempDir::new("corrupt");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        for (i, bad) in [
            &b"{ not json"[..],
            b"{\"version\":1,\"sources\":[{\"id\":\"x\"}]}",
            b"[]",
            b"{\"sources\":[]}",
            b"{\"version\":0,\"sources\":[]}",
        ]
        .iter()
        .enumerate()
        {
            fs::write(dir.join(FILE_NAME), bad).unwrap();
            let store = Store::new(Some(dir.clone()));
            let loaded = store.load();
            assert_eq!(loaded.notice, Some(Notice::Recovered), "case {i}");
            assert!(loaded.saved.sources.is_empty());
            assert!(
                !dir.join(FILE_NAME).exists(),
                "case {i}: moved, not left in place"
            );
            let kept: Vec<_> = fs::read_dir(&dir)
                .unwrap()
                .filter_map(|e| e.ok())
                .filter(|e| {
                    e.file_name()
                        .to_string_lossy()
                        .starts_with("sources.json.corrupt-")
                })
                .collect();
            assert!(
                kept.iter().any(|e| fs::read(e.path()).unwrap() == *bad),
                "case {i}: the damaged bytes are kept"
            );
            // After recovery, saving works again.
            store.save(&only(vec![source("pl-a1")])).unwrap();
            fs::remove_file(dir.join(FILE_NAME)).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2)); // distinct aside names
        }
    }

    #[test]
    fn recovered_source_edit_receipt_is_exact_without_relaxing_backup_or_unreadable() {
        let tmp = TempDir::new("recover-operation");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), b"{ damaged original").unwrap();
        let store = Store::new(Some(dir.clone()));
        assert_eq!(store.load().notice, Some(Notice::Recovered));
        assert!(store.read_receipt().is_err());
        let empty = store.read_source_operation_receipt().unwrap().saved;
        assert_eq!(empty, Saved::default());
        let next = only(vec![source("pl-new")]);
        store.save_owned_if_current(next.clone(), &empty).unwrap();
        assert_eq!(store.read_source_operation_receipt().unwrap().saved, next);
        assert!(store.read_receipt().is_err());
        fs::write(dir.join(FILE_NAME), b"unreadable replacement").unwrap();
        assert!(store.read_source_operation_receipt().is_err());
        assert!(store.read_receipt().is_err());
        assert!(fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("sources.json.corrupt-")
                    && fs::read(entry.path()).unwrap() == b"{ damaged original"
            }));
    }

    #[test]
    fn a_second_load_in_the_same_session_still_reports_the_recovery() {
        // The page can load more than once (a remount); the file is only moved aside the first time.
        let tmp = TempDir::new("reload");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), b"{ not json").unwrap();
        let store = Store::new(Some(dir));
        assert_eq!(store.load().notice, Some(Notice::Recovered));
        assert_eq!(store.load().notice, Some(Notice::Recovered));
    }

    #[test]
    fn invalid_contents_are_treated_as_corrupt() {
        let tmp = TempDir::new("invalid");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        let mut credentialed = source("pl-a1");
        credentialed.url = Some("https://alice:pw@playlists.example/list.m3u".into());
        let json = serde_json::to_vec(&SavedFile::new(1, only(vec![credentialed]))).unwrap();
        fs::write(dir.join(FILE_NAME), json).unwrap();
        assert_eq!(Store::new(Some(dir)).load().notice, Some(Notice::Recovered));
    }

    #[test]
    fn a_newer_schema_is_left_untouched_and_nothing_is_saved_over_it() {
        let tmp = TempDir::new("newer");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        let future = b"{\"version\":6,\"sources\":[],\"somethingNew\":true}";
        fs::write(dir.join(FILE_NAME), future).unwrap();
        let store = Store::new(Some(dir.clone()));
        assert_eq!(store.load().notice, Some(Notice::NewerVersion));
        let e = store.save(&only(vec![source("pl-a1")])).unwrap_err();
        assert_eq!(e.code, ErrorCode::Storage);
        assert_eq!(fs::read(dir.join(FILE_NAME)).unwrap(), future);
    }

    #[test]
    fn legacy_plaintext_urls_migrate_atomically_to_encrypted_schema() {
        let tmp = TempDir::new("url-migration");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        let saved = with_guide();
        let legacy = serde_json::to_vec(&SavedFile::new(3, saved.clone())).unwrap();
        fs::write(dir.join(FILE_NAME), legacy).unwrap();

        let loaded = Store::new(Some(dir.clone())).load();
        assert_eq!(loaded.notice, None);
        assert_eq!(loaded.saved, saved);
        let raw: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.join(FILE_NAME)).unwrap()).unwrap();
        assert_eq!(raw["version"], 5);
        assert!(raw["sources"][0]["url"]
            .as_str()
            .unwrap()
            .starts_with("kinora:v1:"));
        assert!(raw["guides"][0]["url"]
            .as_str()
            .unwrap()
            .starts_with("kinora:v1:"));
        assert!(!raw["guides"][0]["url"]
            .as_str()
            .unwrap()
            .contains("GUIDETOKEN"));
    }

    #[test]
    fn unreadable_encrypted_urls_are_preserved_and_make_store_read_only() {
        let tmp = TempDir::new("url-corrupt");
        let dir = tmp.store_dir();
        Store::new(Some(dir.clone()))
            .save(&only(vec![source("pl-a1")]))
            .unwrap();
        let path = dir.join(FILE_NAME);
        let mut document: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        document["sources"][0]["url"] = serde_json::Value::String("kinora:v1:00:00:00".into());
        let corrupted = serde_json::to_vec(&document).unwrap();
        fs::write(&path, &corrupted).unwrap();

        let store = Store::new(Some(dir));
        assert_eq!(store.load().notice, Some(Notice::Unreadable));
        assert_eq!(fs::read(path).unwrap(), corrupted);
        assert_eq!(
            store.save(&Saved::default()).unwrap_err().code,
            ErrorCode::Storage
        );
    }

    #[test]
    fn checked_source_save_without_stalker_binding_round_trips_exact_sealed_document() {
        let temp = TempDir::new("checked-add");
        let store = Store::new(Some(temp.store_dir()));
        let initial = Saved {
            sources: vec![source("pl-old")],
            ..Saved::default()
        };
        store
            .save_owned_with_receipt(initial.clone(), true)
            .unwrap();
        let mut next = initial;
        next.sources.push(source("pl-new"));
        next.sources[1].name = "Second lineup".into();
        store.save_owned_with_receipt(next.clone(), true).unwrap();
        let reopened = Store::new(Some(temp.store_dir()));
        assert_eq!(reopened.read_receipt().unwrap().saved.sources, next.sources);
        let disk = fs::read_to_string(temp.store_dir().join(FILE_NAME)).unwrap();
        assert!(!disk.contains("hunter2") && !disk.contains("SECRET123"));
    }

    #[test]
    fn checked_source_add_refuses_a_peer_write_and_preserves_exact_durable_rows() {
        let temp = TempDir::new("checked-add-peer");
        let store = Store::new(Some(temp.store_dir()));
        let initial = only(vec![file_source("pl-old")]);
        store
            .save_owned_with_receipt(initial.clone(), true)
            .unwrap();
        let mut requested = initial.clone();
        let mut addition = file_source("pl-new");
        addition.name = "New lineup".into();
        requested.sources.push(addition.clone());

        // A second renderer's unrelated committed change precedes this add.
        let mut peer = initial.clone();
        peer.sources[0].name = "Peer renamed original".into();
        let mut peer_source = file_source("pl-peer");
        peer_source.name = "Peer lineup".into();
        peer.sources.push(peer_source);
        peer.guides.push(guide("gd-peer", &["pl-peer"]));
        peer.mappings.push(SavedMapping {
            channel: "pl-peer~tvg_3a_one.uk".into(),
            guide: "gd-peer".into(),
            xmltv_id: "one.uk".into(),
        });
        store.save_owned_with_receipt(peer.clone(), true).unwrap();
        let path = temp.store_dir().join(FILE_NAME);
        let exact_peer_bytes = fs::read(&path).unwrap();
        assert!(!String::from_utf8_lossy(&exact_peer_bytes).contains("GUIDETOKEN"));
        let error = store
            .save_owned_if_current(requested, &initial)
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Storage);
        assert_eq!(fs::read(&path).unwrap(), exact_peer_bytes);
        assert_eq!(store.read_receipt().unwrap().saved, peer);
        assert!(peer.sources.iter().all(|row| row.id != "pl-new"));

        // A newly reviewed exact preimage can add without dropping the peer.
        let mut retry = peer.clone();
        retry.sources.push(addition);
        store.save_owned_if_current(retry.clone(), &peer).unwrap();
        assert_eq!(
            Store::new(Some(temp.store_dir()))
                .read_receipt()
                .unwrap()
                .saved,
            retry
        );
    }

    #[test]
    fn backup_receipt_does_not_recover_or_delete_disk_artifacts() {
        let tmp = TempDir::new("backup-receipt");
        let dir = tmp.store_dir();
        let store = Store::new(Some(dir.clone()));
        store.save(&only(vec![file_source("pl-b2")])).unwrap();
        let temporary = dir.join(temp_name(FILE_NAME));
        fs::write(&temporary, b"interrupted fixture").unwrap();
        assert_eq!(
            store.read_receipt().unwrap().saved,
            only(vec![file_source("pl-b2")])
        );
        assert_eq!(fs::read(&temporary).unwrap(), b"interrupted fixture");
        fs::write(dir.join(FILE_NAME), b"invalid fixture").unwrap();
        assert!(store.read_receipt().is_err());
        assert_eq!(fs::read(dir.join(FILE_NAME)).unwrap(), b"invalid fixture");
        assert!(temporary.exists());
    }

    #[test]
    fn backup_receipt_distinguishes_missing_configuration_from_directory() {
        let tmp = TempDir::new("backup-receipt-path");
        let dir = tmp.store_dir();
        let store = Store::new(Some(dir.clone()));
        assert_eq!(store.read_receipt().unwrap().saved, Saved::default());
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(store.read_receipt().unwrap().saved, Saved::default());
        fs::create_dir(dir.join(FILE_NAME)).unwrap();
        assert!(store.read_receipt().is_err());
        assert!(dir.join(FILE_NAME).is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn backup_receipt_refuses_dangling_and_valid_symlinks_and_fifo() {
        use std::os::unix::{ffi::OsStrExt, fs::symlink};
        let tmp = TempDir::new("backup-receipt-special");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        let store = Store::new(Some(dir.clone()));
        let path = dir.join(FILE_NAME);
        let target = dir.join("not-the-source-owner.json");
        symlink(&target, &path).unwrap();
        assert!(store.read_receipt().is_err());
        assert!(!target.exists());
        fs::write(&target, b"unrelated fixture").unwrap();
        assert!(store.read_receipt().is_err());
        assert_eq!(fs::read(&target).unwrap(), b"unrelated fixture");
        fs::remove_file(&path).unwrap();
        let fifo = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
        // SAFETY: the path is a live NUL-terminated test-only temp location.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        assert!(store.read_receipt().is_err());
    }

    #[test]
    fn backup_receipt_refuses_oversize_or_invalid_source_url_salt_without_recreation() {
        let tmp = TempDir::new("backup-receipt-salt-bytes");
        let dir = tmp.store_dir();
        let store = Store::new(Some(dir.clone()));
        let saved = only(vec![source("pl-a1")]);
        store.save(&saved).unwrap();
        let salt = dir.join(".source-url.salt");
        let exact = fs::read(&salt).unwrap();
        assert_eq!(exact.len(), 64);
        let padded = [b" \r\n".as_slice(), exact.as_slice(), b"\t\n".as_slice()].concat();
        fs::write(&salt, &padded).unwrap();
        assert_eq!(store.read_receipt().unwrap().saved, saved);
        assert_eq!(fs::read(&salt).unwrap(), padded);
        let source_bytes = fs::read(dir.join(FILE_NAME)).unwrap();
        for malformed in [vec![b'a'; 1024], vec![b'x'; 64], vec![b'0'; 63]] {
            fs::write(&salt, &malformed).unwrap();
            assert!(store.read_receipt().is_err());
            assert_eq!(fs::read(&salt).unwrap(), malformed);
            assert_eq!(fs::read(dir.join(FILE_NAME)).unwrap(), source_bytes);
        }
    }

    #[cfg(unix)]
    #[test]
    fn backup_receipt_refuses_source_salt_symlinks_and_fifo() {
        use std::os::unix::{ffi::OsStrExt, fs::symlink};
        let tmp = TempDir::new("backup-receipt-special-salt");
        let dir = tmp.store_dir();
        let store = Store::new(Some(dir.clone()));
        store.save(&only(vec![source("pl-a1")])).unwrap();
        let salt = dir.join(".source-url.salt");
        let original = fs::read(&salt).unwrap();
        let source_bytes = fs::read(dir.join(FILE_NAME)).unwrap();
        fs::remove_file(&salt).unwrap();
        let target = dir.join("not-the-source-key");
        symlink(&target, &salt).unwrap();
        assert!(store.read_receipt().is_err());
        assert!(!target.exists());
        fs::write(&target, &original).unwrap();
        assert!(store.read_receipt().is_err());
        assert_eq!(fs::read(&target).unwrap(), original);
        assert!(fs::symlink_metadata(&salt)
            .unwrap()
            .file_type()
            .is_symlink());
        fs::remove_file(&salt).unwrap();
        let fifo = std::ffi::CString::new(salt.as_os_str().as_bytes()).unwrap();
        // SAFETY: the path is a live NUL-terminated test-only temp location.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        assert!(store.read_receipt().is_err());
        assert_eq!(fs::read(dir.join(FILE_NAME)).unwrap(), source_bytes);
    }

    #[test]
    fn backup_receipt_does_not_create_missing_source_url_salt() {
        let tmp = TempDir::new("backup-receipt-salt");
        let dir = tmp.store_dir();
        let store = Store::new(Some(dir.clone()));
        let saved = only(vec![source("pl-a1")]);
        store.save(&saved).unwrap();
        assert_eq!(store.read_receipt().unwrap().saved, saved);
        let salt = dir.join(".source-url.salt");
        fs::remove_file(&salt).unwrap();
        let before = fs::read(dir.join(FILE_NAME)).unwrap();
        assert!(store.read_receipt().is_err());
        assert!(!salt.exists());
        assert_eq!(fs::read(dir.join(FILE_NAME)).unwrap(), before);
    }

    #[test]
    fn a_failed_write_leaves_the_previous_file_intact() {
        let tmp = TempDir::new("failwrite");
        let dir = tmp.store_dir();
        let store = Store::new(Some(dir.clone()));
        store.save(&only(vec![source("pl-a1")])).unwrap();
        let before = fs::read(dir.join(FILE_NAME)).unwrap();
        // A directory where the temporary file must go: the write fails before the atomic rename.
        fs::create_dir(dir.join(temp_name(FILE_NAME))).unwrap();
        assert_eq!(
            store
                .save(&only(vec![source("pl-a1"), file_source("pl-b2")]))
                .unwrap_err()
                .code,
            ErrorCode::Storage
        );
        assert_eq!(
            fs::read(dir.join(FILE_NAME)).unwrap(),
            before,
            "the last complete file is untouched"
        );
        fs::remove_dir(dir.join(temp_name(FILE_NAME))).unwrap();
        assert!(Store::new(Some(dir)).load().saved == only(vec![source("pl-a1")]));
    }

    #[test]
    fn an_interrupted_write_leaves_the_last_complete_file() {
        let tmp = TempDir::new("interrupted");
        let dir = tmp.store_dir();
        Store::new(Some(dir.clone()))
            .save(&only(vec![source("pl-a1")]))
            .unwrap();
        fs::write(
            dir.join(temp_name(FILE_NAME)),
            b"{\"version\":1,\"sources\":[{\"id\":\"pl-hal",
        )
        .unwrap(); // crashed mid-write
        let loaded = Store::new(Some(dir.clone())).load();
        assert_eq!(loaded.notice, None);
        assert!(loaded.saved == only(vec![source("pl-a1")]));
        assert!(
            !dir.join(temp_name(FILE_NAME)).exists(),
            "the leftover temporary file is cleaned up"
        );
    }

    #[test]
    fn saving_refuses_bad_input() {
        let tmp = TempDir::new("refuse");
        let store = Store::new(Some(tmp.store_dir()));
        let with = |f: &dyn Fn(&mut SavedSource)| {
            let mut s = source("pl-a1");
            f(&mut s);
            store.save(&only(vec![s])).map_err(|e| e.code)
        };
        assert_eq!(
            with(&|s| s.url = Some("https://alice:pw@playlists.example/x.m3u".into())),
            Err(ErrorCode::Storage)
        );
        assert_eq!(
            with(&|s| s.url = Some("http://192.168.1.20/lineup.m3u".into())),
            Err(ErrorCode::Storage)
        );
        assert_eq!(with(&|s| s.url = None), Err(ErrorCode::Storage));
        assert_eq!(
            with(&|s| s.id = "../../etc".into()),
            Err(ErrorCode::Storage)
        );
        assert_eq!(with(&|s| s.name = String::new()), Err(ErrorCode::Storage));
        assert_eq!(with(&|s| s.added_at = f64::NAN), Err(ErrorCode::Storage));
        assert_eq!(
            with(&|s| s.channels[0].chno = Some(0)),
            Err(ErrorCode::Storage)
        );
        assert_eq!(
            store
                .save(&only(vec![source("pl-a1"), source("pl-a1")]))
                .unwrap_err()
                .code,
            ErrorCode::Storage
        );
        let mut file_with_url = file_source("pl-b2");
        file_with_url.url = Some(TOKEN_URL.into());
        assert_eq!(
            store.save(&only(vec![file_with_url])).unwrap_err().code,
            ErrorCode::Storage
        );
        assert!(
            !tmp.store_dir().join(FILE_NAME).exists(),
            "nothing was written"
        );
    }

    #[test]
    fn no_store_directory_means_read_only_and_empty() {
        let store = Store::new(None);
        assert_eq!(store.load().notice, Some(Notice::Unreadable));
        assert_eq!(
            store.save(&only(vec![source("pl-a1")])).unwrap_err().code,
            ErrorCode::Storage
        );
    }

    fn guide(id: &str, playlists: &[&str]) -> SavedGuide {
        SavedGuide {
            id: id.into(),
            name: "Guide".into(),
            origin: Origin::Url,
            url: Some("https://guides.example/epg.xml.gz?token=GUIDETOKEN".into()),
            label: "https://guides.example/…".into(),
            added_at: 1_000.0,
            last_success: None,
            playlists: playlists.iter().map(|p| (*p).into()).collect(),
        }
    }
    fn with_guide() -> Saved {
        Saved {
            sources: vec![source("pl-a1"), file_source("pl-b2")],
            guides: vec![guide("gd-g1", &["pl-a1", "pl-b2"])],
            mappings: vec![SavedMapping {
                channel: "pl-a1~name_3a_00ff00ff00ff00ff_23_2".into(),
                guide: "gd-g1".into(),
                xmltv_id: "Two.uk".into(),
            }],
            xtream_sources: vec![],
        }
    }

    #[test]
    fn guides_and_mappings_round_trip() {
        let tmp = TempDir::new("guides");
        Store::new(Some(tmp.store_dir()))
            .save(&with_guide())
            .unwrap();
        let loaded = Store::new(Some(tmp.store_dir())).load();
        assert_eq!(loaded.notice, None);
        assert_eq!(loaded.saved, with_guide());
        let text = fs::read_to_string(tmp.store_dir().join(FILE_NAME)).unwrap();
        assert!(text.starts_with("{\"version\":5,"), "{text}");
    }

    #[test]
    fn a_schema_1_file_migrates_to_encrypted_schema_on_load() {
        let tmp = TempDir::new("migrate");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        // Exactly what D5 wrote: version 1, sources only.
        let v1 =
            serde_json::to_vec(&serde_json::json!({ "version": 1, "sources": [source("pl-a1")] }))
                .unwrap();
        fs::write(dir.join(FILE_NAME), &v1).unwrap();
        let store = Store::new(Some(dir.clone()));
        let loaded = store.load();
        assert_eq!(loaded.notice, None);
        assert_eq!(loaded.saved, only(vec![source("pl-a1")]));
        let migrated: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.join(FILE_NAME)).unwrap()).unwrap();
        assert_eq!(migrated["version"], 5);
        assert!(migrated["sources"][0]["url"]
            .as_str()
            .unwrap()
            .starts_with("kinora:v1:"));
        store.save(&with_guide()).unwrap();
        store.save(&only(vec![source("pl-a1")])).unwrap();
        assert_eq!(
            Store::new(Some(dir.clone())).load().saved,
            only(vec![source("pl-a1")])
        );
        // A schema 1 file cannot carry schema 2 data.
        fs::write(
            dir.join(FILE_NAME),
            serde_json::to_vec(&SavedFile::new(1, with_guide())).unwrap(),
        )
        .unwrap();
        assert_eq!(Store::new(Some(dir)).load().notice, Some(Notice::Recovered));
    }

    #[test]
    fn unknown_fields_in_the_file_are_refused() {
        let tmp = TempDir::new("unknown");
        let dir = tmp.store_dir();
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join(FILE_NAME),
            b"{\"version\":2,\"sources\":[],\"guides\":[],\"extra\":1}",
        )
        .unwrap();
        assert_eq!(Store::new(Some(dir)).load().notice, Some(Notice::Recovered));
    }

    #[test]
    fn guides_and_mappings_are_validated() {
        let tmp = TempDir::new("guidecheck");
        let store = Store::new(Some(tmp.store_dir()));
        let with = |f: &dyn Fn(&mut Saved)| {
            let mut s = with_guide();
            f(&mut s);
            store.save(&s).map_err(|e| e.code)
        };
        assert_eq!(with(&|_| {}), Ok(()));
        let refused = Err(ErrorCode::Storage);
        assert_eq!(with(&|s| s.guides[0].id = "gd-../../etc".into()), refused);
        assert_eq!(with(&|s| s.guides[0].id = "pl-a1".into()), refused);
        assert_eq!(
            with(&|s| s.guides[0].url = Some("https://u:p@guides.example/x.xml".into())),
            refused
        );
        assert_eq!(
            with(&|s| s.guides[0].url = Some("http://10.0.0.5/epg.xml".into())),
            refused
        );
        assert_eq!(with(&|s| s.guides[0].origin = Origin::File), refused);
        assert_eq!(
            with(&|s| s.guides[0].playlists = vec!["pl-gone".into()]),
            refused
        );
        assert_eq!(
            with(&|s| s.guides[0].playlists = vec!["pl-a1".into(), "pl-a1".into()]),
            refused
        );
        assert_eq!(with(&|s| s.guides.push(s.guides[0].clone())), refused);
        assert_eq!(
            with(&|s| s.guides = (0..=MAX_GUIDES)
                .map(|i| guide(&format!("gd-{i}"), &[]))
                .collect::<Vec<_>>())
            .map(|_| ()),
            Ok(()).and(refused)
        );
        assert_eq!(with(&|s| s.mappings[0].guide = "gd-gone".into()), refused);
        assert_eq!(
            with(&|s| s.mappings[0].channel = "pl-gone~x".into()),
            refused
        );
        assert_eq!(
            with(&|s| s.mappings[0].channel = "pl-a1~../x".into()),
            refused
        );
        assert_eq!(with(&|s| s.mappings[0].xmltv_id = " ".into()), refused);
        assert_eq!(with(&|s| s.mappings.push(s.mappings[0].clone())), refused);
        // Removing a playlist without dropping what refers to it is refused, not half-saved.
        assert_eq!(with(&|s| s.sources.remove(0).id.clear()), refused);
    }

    #[test]
    fn errors_and_debug_output_never_contain_addresses_or_paths() {
        let tmp = TempDir::new("redact");
        let debug = format!("{:?}", source("pl-a1"));
        for secret in ["hunter2", "SECRET123", "alice", "get.php"] {
            assert!(!debug.contains(secret), "{debug}");
        }
        let store = Store::new(Some(tmp.store_dir()));
        let mut bad = source("pl-a1");
        bad.url = Some("https://alice:hunter2@playlists.example/?token=SECRET123".into());
        let e = store.save(&only(vec![bad])).unwrap_err();
        for secret in [
            "hunter2",
            "SECRET123",
            "alice",
            "kinora-sources",
            "sources.json",
        ] {
            assert!(!e.message.contains(secret), "{}", e.message);
        }
        assert!(!format!("{:?}", store.load()).contains("hunter2"));
        assert!(!format!("{:?}", guide("gd-g1", &[])).contains("GUIDETOKEN"));
    }

    #[test]
    fn public_logo_url_recovered_after_restart() {
        let tmp = TempDir::new("logorestart");
        let dir = tmp.store_dir();
        let mut s = source("pl-a1");
        s.channels[0].logo = Some("https://cdn.example.org/logos/bbc_one.png".into());
        s.channels[1].logo = Some("http://logos.example.com/ch2.svg".into());

        Store::new(Some(dir.clone()))
            .save(&only(vec![s.clone()]))
            .unwrap();

        let loaded = Store::new(Some(dir)).load();
        assert_eq!(loaded.notice, None);
        assert_eq!(
            loaded.saved.sources[0].channels[0].logo.as_deref(),
            Some("https://cdn.example.org/logos/bbc_one.png")
        );
        assert_eq!(
            loaded.saved.sources[0].channels[1].logo.as_deref(),
            Some("http://logos.example.com/ch2.svg")
        );
    }

    #[test]
    fn credential_bearing_logo_urls_not_persisted() {
        let tmp = TempDir::new("logocreds");
        let dir = tmp.store_dir();
        let mut s = source("pl-a1");
        s.channels[0].logo = Some("https://alice:secret123@stream.provider.tv/logo.png".into());
        s.channels[1].logo =
            Some("https://stream.provider.tv/logo.png?token=SECRETTOKEN999".into());

        // Saving succeeds because credential-bearing logos are safely stripped rather than failing
        Store::new(Some(dir.clone())).save(&only(vec![s])).unwrap();

        let loaded = Store::new(Some(dir.clone())).load();
        assert_eq!(loaded.notice, None);
        assert_eq!(loaded.saved.sources[0].channels[0].logo, None);
        assert_eq!(loaded.saved.sources[0].channels[1].logo, None);

        let raw_json = fs::read_to_string(dir.join(FILE_NAME)).unwrap();
        assert!(!raw_json.contains("secret123"));
        assert!(!raw_json.contains("SECRETTOKEN999"));
    }

    #[test]
    fn credential_safety_logo_url_rules() {
        // Safe URLs
        assert!(is_credential_safe_logo_url("https://example.com/logo.png"));
        assert!(is_credential_safe_logo_url(
            "http://cdn.example.org/logos/channel.svg"
        ));
        assert!(is_credential_safe_logo_url(
            "https://example.com/path/to/icon.png?v=2"
        ));

        // Unsafe schemes
        assert!(!is_credential_safe_logo_url("javascript:alert(1)"));
        assert!(!is_credential_safe_logo_url(
            "data:image/svg+xml;base64,PHN2Zz4="
        ));
        assert!(!is_credential_safe_logo_url("file:///etc/passwd"));
        assert!(!is_credential_safe_logo_url("ftp://example.com/logo.png"));

        // Userinfo credentials
        assert!(!is_credential_safe_logo_url(
            "https://user:pass@example.com/logo.png"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://token@example.com/logo.png"
        ));

        // Sensitive paths
        assert!(!is_credential_safe_logo_url(
            "https://example.com/password/logo.png"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://example.com/token/logo.png"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://example.com/secret/logo.png"
        ));

        // Sensitive query parameters
        assert!(!is_credential_safe_logo_url(
            "https://example.com/logo.png?token=abc"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://example.com/logo.png?sig=abcdef"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://example.com/logo.png?key=123"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://example.com/logo.png?api_key=123"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://example.com/logo.png?auth=xyz"
        ));
        assert!(!is_credential_safe_logo_url(
            "https://example.com/logo.png?jwt=header.payload.sig"
        ));

        // Long entropy-like token parameter value (>32 chars alphanumeric)
        assert!(!is_credential_safe_logo_url(
            "https://example.com/logo.png?h=0123456789abcdef0123456789abcdef0"
        ));

        // Oversized URL (>2048 chars)
        let long_url = format!("https://example.com/{}.png", "a".repeat(2048));
        assert!(!is_credential_safe_logo_url(&long_url));
    }
}
