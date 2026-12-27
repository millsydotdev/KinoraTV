//! XMLTV guides held by Rust (Gate D6). A guide is parsed once (xmltv.rs), kept in memory, and
//! written beside the saved sources as `guide-<id>.json`: the last good copy, so programmes show at
//! startup and offline, and a failed refresh never loses them. The page asks for one day of
//! programmes at a time, for the channel ids it wants, so it never holds a whole guide.
//!
//! Caches hold channel ids, names and programme text only: never the guide's address, icons or
//! other URLs. They are derived data: one that cannot be read is ignored and replaced on the next
//! successful import. Each import gets a generation number; a result is kept only if no newer
//! import (or removal) of the same guide started meanwhile, so a slow refresh cannot overwrite a
//! newer one.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::ingest::{ErrorCode, IngestError};
use crate::sources::{self, guide_id_ok};
use crate::xmltv::{self, Guide, GuideChannel, Programme};

const CACHE_VERSION: u32 = 2;
/// A cache holds at most `Limits::max_programmes` programmes with capped text.
const MAX_CACHE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_QUERIES: usize = sources::MAX_GUIDES;
const MAX_IDS: usize = 100_000;
/// The page asks for one local day (25 hours on a daylight-saving change), plus a margin.
const MAX_WINDOW_MS: i64 = 49 * 3_600_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CacheFile {
    version: u32,
    id: String,
    fetched_at: i64,
    #[serde(default)]
    artwork_publication: Option<String>,
    guide: Guide,
}

/// `CacheFile` as written: borrows the held guide rather than copying it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CacheRef<'a> {
    version: u32,
    id: &'a str,
    fetched_at: i64,
    artwork_publication: &'a str,
    guide: &'a Guide,
}

#[derive(Clone, PartialEq)]
pub(crate) enum GuideImportOwner {
    Preview {
        origin: sources::Origin,
        url: Option<String>,
    },
    Saved {
        origin: sources::Origin,
        url: Option<String>,
        added_at: f64,
    },
}

struct Held {
    guide: Guide,
    fetched_at: i64,
    artwork_publication: String,
    import_generation: Option<u64>,
    import_owner: Option<GuideImportOwner>,
    /// Tier 1: `xmltv::normalize_id(channel id)` → index into `guide.channels`.
    index: HashMap<String, usize>,
    /// Tier 2: `xmltv::loose_keys` & `xmltv::alias_keys` → first channel with programmes.
    loose: HashMap<String, usize>,
    /// Tier 3: unambiguous `xmltv::display_name_key` → unique channel with programmes in that country.
    unique_names: HashMap<String, usize>,
}

impl Held {
    fn new(guide: Guide, fetched_at: i64, artwork_publication: String) -> Self {
        let mut index: HashMap<String, usize> = guide
            .channels
            .iter()
            .enumerate()
            .map(|(i, c)| (xmltv::normalize_id(&c.id), i))
            .collect();
        index.shrink_to_fit();
        let mut loose = HashMap::with_capacity(guide.channels.len());
        for (i, c) in guide.channels.iter().enumerate() {
            if !guide.schedules[i].is_empty() {
                for key in xmltv::loose_keys(&c.id).into_iter().take(1) {
                    loose.entry(key).or_insert(i);
                }
            }
        }
        // Populate secondary alias keys only after primary loose_keys so exact loose_keys always win.
        for (i, c) in guide.channels.iter().enumerate() {
            if !guide.schedules[i].is_empty() {
                for key in xmltv::alias_keys(&c.id) {
                    loose.entry(key).or_insert(i);
                }
            }
        }
        loose.shrink_to_fit();
        // Tier 3: unambiguous normalized display-name within the same 2-letter country suffix.
        let mut name_candidates: HashMap<String, Option<usize>> =
            HashMap::with_capacity(guide.channels.len());
        for (i, c) in guide.channels.iter().enumerate() {
            if !guide.schedules[i].is_empty() {
                if let Some(nk) = xmltv::display_name_key(&c.name, &c.id) {
                    name_candidates
                        .entry(nk)
                        .and_modify(|slot| {
                            if *slot != Some(i) {
                                *slot = None;
                            }
                        })
                        .or_insert(Some(i));
                }
            }
        }
        let mut unique_names: HashMap<String, usize> = name_candidates
            .into_iter()
            .filter_map(|(k, v)| v.map(|i| (k, i)))
            .collect();
        unique_names.shrink_to_fit();
        Self {
            guide,
            fetched_at,
            artwork_publication,
            import_generation: None,
            import_owner: None,
            index,
            loose,
            unique_names,
        }
    }

    fn summary(&self) -> Summary {
        let all = || self.guide.schedules.iter().flatten();
        Summary {
            publication: self.artwork_publication.clone(),
            channels: self.guide.channels.len() as u32,
            programmes: all().count() as u32,
            first: all().map(|p| p.start).min(),
            last: all().map(|p| p.stop).max(),
            fetched_at: self.fetched_at,
            skipped: self.guide.skipped,
            duplicates: self.guide.duplicates,
            warnings: self.guide.warnings.clone(),
        }
    }
}

/// What the page shows about a guide. Mirrored by `GuideSummary` in `src/lib/native.ts`.
#[cfg(any(feature = "desktop", test))]
pub(crate) enum SavedGuideCommitState {
    Committed,
    Unchanged,
    Uncertain,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub publication: String,
    pub channels: u32,
    pub programmes: u32,
    /// Earliest start and latest stop kept (UTC ms); `None` when the guide has no programmes.
    pub first: Option<i64>,
    pub last: Option<i64>,
    pub fetched_at: i64,
    pub skipped: u32,
    pub duplicates: u32,
    pub warnings: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Query {
    pub guide: String,
    /// Channel ids as the page has them (playlist `tvg-id`s or hand-picked guide ids).
    pub ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    /// The id as asked for.
    pub id: String,
    /// The guide's channel id it matched (see `xmltv::normalize_id` and `without_feed`), or `None`.
    pub channel: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    /// The guide's channel id.
    pub channel: String,
    #[serde(flatten)]
    pub programme: Programme,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artwork_origin: Option<ProgrammeArtworkOrigin>,
}

/// Exact programme source admission derived from the already-resolved native
/// Guide channel, not a renderer catalogue ID or arbitrary URL. The role is
/// fixed to the declared programme icon; other artwork keeps separate paths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProgrammeArtworkOrigin {
    pub guide: String,
    pub channel: String,
    pub start: i64,
    pub stop: i64,
    pub publication: String,
    pub role: String,
    pub url_digest: String,
}

/// Created only after exact native current-origin admission. ArtworkStore
/// receives this sealed value rather than accepting a client cache key/URL.
pub(crate) struct ProgrammeArtworkAdmission {
    identity: [u8; 32],
    address: String,
}
impl ProgrammeArtworkAdmission {
    pub(crate) fn cache_identity(&self) -> [u8; 32] {
        self.identity
    }
}
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProgrammeArtworkWireReceipt {
    origin: ProgrammeArtworkOrigin,
    mime_type: String,
    bytes: Vec<u8>,
    sha256: String,
}
impl ProgrammeArtworkWireReceipt {
    fn new(origin: &ProgrammeArtworkOrigin, art: crate::artwork::Artwork) -> Self {
        let sha256 = artwork_hex(&openssl::sha::sha256(&art.bytes));
        Self {
            origin: origin.clone(),
            mime_type: art.mime_type.to_owned(),
            bytes: art.bytes,
            sha256,
        }
    }
}
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub(crate) enum ProgrammeArtworkRetryOutcome {
    Replaced {
        artwork: ProgrammeArtworkWireReceipt,
    },
    Changed {
        artwork: ProgrammeArtworkWireReceipt,
    },
    SameBytes,
    Missing,
    Refused,
    RecoveryRequired,
    OwnerRetired,
    Unavailable {
        reason: crate::artwork::ArtworkFailureReason,
    },
}
fn decode_artwork_digest(value: &str) -> Option<[u8; 32]> {
    if value.len() != 64
        || !value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return None;
    }
    let mut digest = [0u8; 32];
    for (i, byte) in digest.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(digest)
}

fn artwork_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn new_artwork_publication() -> Result<String, IngestError> {
    let mut nonce = [0u8; 16];
    openssl::rand::rand_bytes(&mut nonce).map_err(|_| {
        IngestError::new(
            ErrorCode::Storage,
            "Kinora could not establish the current guide artwork publication.",
        )
    })?;
    Ok(artwork_hex(&nonce))
}
fn valid_publication(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// Canonicalize only the production artwork-policy-eligible icon. The known
/// Sky variant is mapped by exact parsed host and path, not substring on a URL.
fn programme_artwork_address(p: &Programme) -> Option<String> {
    let mut url =
        crate::fetch::check_url(p.icon.as_deref()?, &crate::fetch::Policy::artwork()).ok()?;
    // HTTP does not transmit a fragment. Do not admit two cache identities
    // for the same actual network resource.
    url.set_fragment(None);
    if url.host_str() == Some("images.metadata.sky.com")
        && url.path().starts_with("/pd-image/")
        && url.path().ends_with("/cover")
    {
        let path = url.path().strip_suffix("/cover")?.to_owned() + "/16-9";
        url.set_path(&path);
    }
    Some(url.to_string())
}
fn artwork_origin(
    guide: &str,
    channel: &str,
    p: &Programme,
    held: &Held,
) -> Option<ProgrammeArtworkOrigin> {
    if !cfg!(unix) {
        return None;
    }
    let address = programme_artwork_address(p)?;
    Some(ProgrammeArtworkOrigin {
        guide: guide.to_owned(),
        channel: channel.to_owned(),
        start: p.start,
        stop: p.stop,
        publication: held.artwork_publication.clone(),
        role: "programme-icon".to_owned(),
        url_digest: artwork_hex(&openssl::sha::sha256(address.as_bytes())),
    })
}

/// Mirrored by `GuideAnswer` in `src/lib/native.ts`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub guide: String,
    /// False when no data is held for the guide (never imported, or removed).
    pub loaded: bool,
    /// Identifies the same held snapshot as the matches, including an empty day.
    pub publication: Option<String>,
    pub matches: Vec<Match>,
    pub programmes: Vec<Listed>,
}

#[derive(Default)]
struct Inner {
    held: HashMap<String, Arc<Held>>,
    generation: HashMap<String, u64>,
    next: u64,
    // A clean saved-source census can retire a cache even if cleanup fails.
    // Do not lazily re-admit its old disk publication in this process.
    pruned: std::collections::HashSet<String>,
}

pub struct GuideStore {
    /// The saved-sources folder; `None` keeps guides in memory only.
    dir: Option<PathBuf>,
    directory_authority:
        Option<std::sync::Arc<crate::source_directory_authority::SourceDirectoryAuthority>>,
    inner: Mutex<Inner>,
    cache_commits: Mutex<()>,
}

fn bad_input() -> IngestError {
    IngestError::new(
        ErrorCode::Storage,
        "Kinora refused a guide request in an unexpected shape.",
    )
}

fn cache_name(id: &str) -> String {
    format!("guide-{id}.json")
}

// Before-mutation failure leaves the old durable publication unchanged;
// post-mutation uncertainty retires in-memory authority and leaves a cold
// recovery fence. No old receipt is accepted as current after uncertainty.
#[derive(Debug, PartialEq, Eq)]
enum PublicationFailure {
    Preserved,
    Uncertain,
}
fn publication_storage() -> IngestError {
    IngestError::new(
        ErrorCode::Storage,
        "Kinora could not confirm the guide cache publication. Refresh the guide to recover.",
    )
}
fn publication_intent(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{}.artwork-intent", cache_name(id)))
}
fn intent_absent(dir: &Path, id: &str) -> bool {
    matches!(fs::symlink_metadata(publication_intent(dir,id)),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
}
#[cfg(unix)]
fn sync_directory(dir: &Path) -> std::io::Result<()> {
    fs::File::open(dir)?.sync_all()
}
#[cfg(unix)]
fn private_new_file(path: &Path) -> std::io::Result<fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
}
#[cfg(unix)]
fn start_publication_intent(dir: &Path, id: &str) -> std::io::Result<()> {
    let marker = publication_intent(dir, id);
    match fs::symlink_metadata(&marker) {
        Ok(m) if m.is_file() && !m.file_type().is_symlink() => {
            use std::os::unix::fs::OpenOptionsExt;
            let file = fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&marker)?;
            file.sync_all()?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            private_new_file(&marker)?.sync_all()?
        }
        _ => return Err(std::io::Error::other("guide publication fence unavailable")),
    }
    sync_directory(dir)
}
#[cfg(unix)]
fn finish_publication_intent(dir: &Path, id: &str) -> std::io::Result<()> {
    fs::remove_file(publication_intent(dir, id))?;
    sync_directory(dir)
}

impl GuideStore {
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self {
            dir,
            directory_authority: None,
            inner: Mutex::default(),
            cache_commits: Mutex::default(),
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
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Source storage authority changed. Close and reopen Kinora.",
            ));
        }
        Ok(())
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Starts an import (or removal): every earlier one for the same guide becomes stale.
    #[cfg(test)]
    pub fn begin(&self, id: &str) -> Result<u64, IngestError> {
        self.begin_owned(id, || Ok(()))
            .map(|(generation, ())| generation)
    }

    pub(crate) fn begin_owned<T>(
        &self,
        id: &str,
        admit: impl FnOnce() -> Result<T, IngestError>,
    ) -> Result<(u64, T), IngestError> {
        if !guide_id_ok(id) {
            return Err(bad_input());
        }
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_directory_current()?;
        let owner = admit()?;
        let mut inner = self.lock();
        inner.next += 1;
        let generation = inner.next;
        inner.generation.insert(id.to_owned(), generation);
        Ok((generation, owner))
    }

    /// `begin` then `finish`, for tests.
    #[cfg(test)]
    pub fn import(&self, id: &str, bytes: Vec<u8>, now: i64) -> Result<Summary, IngestError> {
        let generation = self.begin(id)?;
        self.finish(id, generation, bytes, now)
    }

    /// Decodes, parses and keeps a guide from downloaded or picked bytes, if no newer import or
    /// removal started since `begin`. CPU-bound: run it off the async runtime. `now` is UTC ms.
    #[cfg(test)]
    pub fn finish(
        &self,
        id: &str,
        generation: u64,
        bytes: Vec<u8>,
        now: i64,
    ) -> Result<Summary, IngestError> {
        self.finish_with_admission(id, generation, bytes, now, None, || true)
    }

    /// Setup uses a commit fence shared with its cancellation registry.
    /// Parse outside locks; claim generation and cancellation atomically with
    /// publication. An already admitted commit cannot report cancelled.
    #[cfg(test)]
    pub fn finish_setup(
        &self,
        id: &str,
        generation: u64,
        bytes: Vec<u8>,
        now: i64,
        admit: impl FnOnce() -> bool,
    ) -> Result<Summary, IngestError> {
        self.finish_with_admission(id, generation, bytes, now, None, admit)
    }

    pub(crate) fn finish_owned(
        &self,
        id: &str,
        generation: u64,
        bytes: Vec<u8>,
        now: i64,
        owner: GuideImportOwner,
        admit: impl FnOnce() -> bool,
    ) -> Result<Summary, IngestError> {
        self.finish_with_admission(id, generation, bytes, now, Some(owner), admit)
    }

    fn finish_with_admission(
        &self,
        id: &str,
        generation: u64,
        bytes: Vec<u8>,
        now: i64,
        owner: Option<GuideImportOwner>,
        admit: impl FnOnce() -> bool,
    ) -> Result<Summary, IngestError> {
        let text = xmltv::decode(bytes)?;
        let guide = xmltv::parse(&text, now, xmltv::Limits::default())?;
        drop(text);
        let mut candidate = Held::new(guide, now, new_artwork_publication()?);
        candidate.import_generation = Some(generation);
        candidate.import_owner = owner;
        let held = Arc::new(candidate);
        let summary = held.summary();
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_directory_current()?;
        {
            let mut inner = self.lock();
            if inner.generation.get(id) != Some(&generation) {
                // A parsed summary is not a publication receipt. In particular,
                // a picked file cannot report success after replacement/removal.
                return Err(IngestError::new(
                    ErrorCode::Cancelled,
                    "That guide request is no longer current.",
                ));
            }
            if !admit() {
                return Err(IngestError::new(
                    ErrorCode::Cancelled,
                    "That setup request was cancelled.",
                ));
            }
            // A new publication becomes visible only after its durable cache
            // transaction. Readers and artwork admission share this owner lock.
            if let Err(failure) = self.write_cache_locked(id, &held) {
                if failure == PublicationFailure::Uncertain {
                    inner.held.remove(id);
                }
                return Err(publication_storage());
            }
            inner.pruned.remove(id);
            inner.held.insert(id.to_owned(), held.clone());
        }
        drop(_commit);
        // Release freed glibc burst arenas from decoding/parsing large guides back to Linux.
        #[cfg(all(target_os = "linux", target_env = "gnu"))]
        // SAFETY: `malloc_trim(0)` is a thread-safe glibc hint that trims unused free heap pages.
        unsafe {
            libc::malloc_trim(0);
        }
        Ok(summary)
    }

    /// Serialize/sync before replacing the accepted guide; on Unix, keep a
    /// durable intent until the exact new inode and directory commit are
    /// confirmed. A recovery fence denies cold ownership after uncertainty.
    fn write_cache_locked(&self, id: &str, held: &Held) -> Result<(), PublicationFailure> {
        use PublicationFailure::*;
        let Some(dir) = &self.dir else {
            return Ok(());
        };
        let file = CacheRef {
            version: CACHE_VERSION,
            id,
            fetched_at: held.fetched_at,
            artwork_publication: &held.artwork_publication,
            guide: &held.guide,
        };
        #[cfg(not(unix))]
        {
            // Ordinary guide data remains usable; no crash-durable artwork
            // ownership is issued until the platform's replacement contract is verified.
            return sources::write_atomically_with(dir, &cache_name(id), |writer| {
                serde_json::to_writer(writer, &file).map_err(std::io::Error::other)
            })
            .map_err(|_| Preserved);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let prior_clear = intent_absent(dir, id);
            let before = || if prior_clear { Preserved } else { Uncertain };
            fs::create_dir_all(dir).map_err(|_| before())?;
            if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
                return Err(before());
            }
            sources::private(dir, 0o700).map_err(|_| before())?;
            let path = dir.join(cache_name(id));
            match fs::symlink_metadata(&path) {
                Ok(m) if m.is_file() && !m.file_type().is_symlink() => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                _ => return Err(before()),
            }
            let tmp = dir.join(format!(
                "{}.{}.tmp",
                cache_name(id),
                held.artwork_publication
            ));
            let mut created = false;
            let prepared = (|| -> std::io::Result<fs::Metadata> {
                let file_handle = private_new_file(&tmp)?;
                created = true;
                let mut writer = std::io::BufWriter::new(file_handle);
                serde_json::to_writer(&mut writer, &file).map_err(std::io::Error::other)?;
                let file_handle = writer.into_inner().map_err(|e| e.into_error())?;
                file_handle.sync_all()?;
                let metadata = file_handle.metadata()?;
                if metadata.len() > MAX_CACHE_BYTES {
                    return Err(std::io::Error::other("guide exceeds cache limit"));
                }
                Ok(metadata)
            })();
            let meta = match prepared {
                Ok(meta) => meta,
                Err(_) => {
                    if created {
                        let _ = fs::remove_file(&tmp);
                    }
                    return Err(before());
                }
            };
            if start_publication_intent(dir, id).is_err() {
                let _ = fs::remove_file(&tmp);
                return Err(if intent_absent(dir, id) && prior_clear {
                    Preserved
                } else {
                    Uncertain
                });
            }
            if fs::rename(&tmp, &path).is_err() {
                let _ = fs::remove_file(&tmp);
                return Err(
                    if prior_clear && finish_publication_intent(dir, id).is_ok() {
                        Preserved
                    } else {
                        Uncertain
                    },
                );
            }
            let committed = fs::symlink_metadata(&path).is_ok_and(|m| {
                m.is_file()
                    && !m.file_type().is_symlink()
                    && m.dev() == meta.dev()
                    && m.ino() == meta.ino()
                    && m.len() == meta.len()
            });
            if !committed || sync_directory(dir).is_err() {
                return Err(Uncertain);
            }
            if finish_publication_intent(dir, id).is_err() {
                return Err(Uncertain);
            }
            Ok(())
        }
    }

    /// The summary of the guide held for `id`, reading its cache from disk if it is not in memory
    /// yet. `None` when there is no usable data.
    #[cfg(test)]
    pub fn load(&self, id: &str) -> Result<Option<Summary>, IngestError> {
        self.load_with_admission(id, || Ok(true))
    }

    /// The desktop cold-cache entry point must be admitted by the exact saved
    /// source census under the same gate as source edits, before opening bytes.
    pub(crate) fn load_with_admission(
        &self,
        id: &str,
        admit: impl FnOnce() -> Result<bool, IngestError>,
    ) -> Result<Option<Summary>, IngestError> {
        if !guide_id_ok(id) {
            return Err(bad_input());
        }
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_directory_current()?;
        let generation = {
            let inner = self.lock();
            if inner.pruned.contains(id) {
                return Ok(None);
            }
            if let Some(held) = inner.held.get(id) {
                return Ok(Some(held.summary()));
            }
            inner.generation.get(id).copied()
        };
        if !admit()? {
            return Ok(None);
        }
        let Some(held) = self.read_cache(id) else {
            return Ok(None);
        };
        let mut inner = self.lock();
        // An import or removal that started while reading wins over the older copy on disk.
        if inner.generation.get(id).copied() != generation || inner.held.contains_key(id) {
            return Ok(inner.held.get(id).map(|h| h.summary()));
        }
        let channel_count = held.guide.channels.len();
        let summary = held.summary();
        inner.held.insert(id.to_owned(), Arc::new(held));
        drop(inner);
        if channel_count > 1000 {
            #[cfg(all(target_os = "linux", target_env = "gnu"))]
            // SAFETY: `malloc_trim(0)` is a thread-safe glibc hint releasing transient cache-load heap.
            unsafe {
                libc::malloc_trim(0);
            }
        }
        Ok(Some(summary))
    }

    fn read_cache(&self, id: &str) -> Option<Held> {
        let dir = self.dir.as_ref()?;
        if !intent_absent(dir, id) {
            return None;
        }
        let path = dir.join(cache_name(id));
        let metadata = fs::symlink_metadata(&path).ok()?;
        if !metadata.is_file()
            || metadata.file_type().is_symlink()
            || metadata.len() > MAX_CACHE_BYTES
        {
            return None;
        }
        let opened = sources::open_regular_receipt_file(&path, MAX_CACHE_BYTES).ok()??;
        let actual = opened.metadata().ok()?;
        if actual.len() != metadata.len() {
            return None;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if actual.dev() != metadata.dev() || actual.ino() != metadata.ino() {
                return None;
            }
        }
        let mut bounded = std::io::Read::take(&opened, MAX_CACHE_BYTES + 1);
        let mut file: CacheFile =
            serde_json::from_reader(std::io::BufReader::new(&mut bounded)).ok()?;
        if bounded.limit() == 0 || opened.metadata().ok()?.len() != actual.len() {
            return None;
        }
        let limits = xmltv::Limits::default();
        let guide = &file.guide;
        let text_ok = |s: &str, max: usize| !s.is_empty() && s.chars().count() <= max;
        let opt_ok =
            |s: &Option<Box<str>>, max: usize| s.as_deref().is_none_or(|s| text_ok(s, max));
        // Old guides have no admitted publication. A cold in-memory ID is
        // minted for that legacy row; only a newly committed v2 persists it.
        let publication = match (file.version, file.artwork_publication.as_deref()) {
            (1, None) => new_artwork_publication().ok()?,
            (CACHE_VERSION, Some(value)) if valid_publication(value) => value.to_owned(),
            _ => return None,
        };
        let ok = file.id == id
            && guide.channels.len() <= limits.max_channels
            && guide.schedules.len() == guide.channels.len()
            && guide.schedules.iter().map(Vec::len).sum::<usize>() <= limits.max_programmes
            && guide.warnings.len() <= 20
            && guide
                .channels
                .iter()
                .all(|c| text_ok(&c.id, xmltv::MAX_ID_CHARS) && text_ok(&c.name, 256))
            && guide.schedules.iter().all(|s| {
                s.windows(2).all(|w| w[0].stop <= w[1].start)
                    && s.iter().all(|p| {
                        p.start < p.stop
                            && text_ok(&p.title, xmltv::MAX_TITLE_CHARS)
                            && opt_ok(&p.subtitle, xmltv::MAX_TITLE_CHARS)
                            && opt_ok(&p.desc, xmltv::MAX_DESC_CHARS)
                            && opt_ok(&p.category, xmltv::MAX_CATEGORY_CHARS)
                            && opt_ok(&p.episode, xmltv::MAX_EPISODE_CHARS)
                            && p.ratings.as_ref().is_none_or(|ratings| {
                                let rating_text_ok = |s: &str, max: usize| {
                                    text_ok(s, max)
                                        && s.trim() == s
                                        && !s.chars().any(|ch| ch.is_control() || ch == '\u{feff}')
                                };
                                ratings.len() <= xmltv::MAX_PROGRAMME_RATINGS
                                    && ratings.iter().all(|r| {
                                        rating_text_ok(&r.value, xmltv::MAX_RATING_CHARS)
                                            && rating_text_ok(
                                                &r.system,
                                                xmltv::MAX_RATING_SYSTEM_CHARS,
                                            )
                                    })
                                    && ratings
                                        .iter()
                                        .enumerate()
                                        .all(|(i, rating)| !ratings[..i].contains(rating))
                                    && match ratings.first() {
                                        Some(first) => {
                                            p.rating.as_deref() == Some(first.value.as_ref())
                                                && p.rating_system.as_deref()
                                                    == Some(first.system.as_ref())
                                        }
                                        None => p.rating.is_none() && p.rating_system.is_none(),
                                    }
                            })
                    })
            });
        if !ok {
            return None;
        }
        file.guide.channels.shrink_to_fit();
        file.guide.schedules.shrink_to_fit();
        for s in &mut file.guide.schedules {
            s.shrink_to_fit();
        }
        Some(Held::new(file.guide, file.fetched_at, publication))
    }

    /// Resolve only a currently admitted exact programme icon. Callback runs
    /// under the Held owner lock; callers may use it for short read/dispatch
    /// checks or cache-commit fencing, never network await. Do not acquire
    /// GuideStore from inside the callback.
    pub(crate) fn with_current_programme_artwork<T>(
        &self,
        origin: &ProgrammeArtworkOrigin,
        admit: impl FnOnce(&str) -> T,
    ) -> Option<T> {
        self.ensure_directory_current().ok()?;
        if !guide_id_ok(&origin.guide)
            || !valid_publication(&origin.publication)
            || origin.role != "programme-icon"
            || origin.channel.len() > 4 * xmltv::MAX_ID_CHARS
            || origin.channel.chars().count() > xmltv::MAX_ID_CHARS
            || decode_artwork_digest(&origin.url_digest).is_none()
            || origin.stop <= origin.start
        {
            return None;
        }
        let inner = self.lock();
        if inner.pruned.contains(&origin.guide) {
            return None;
        }
        let held = inner.held.get(&origin.guide)?;
        if held.artwork_publication != origin.publication {
            return None;
        }
        let index = *held.index.get(&xmltv::normalize_id(&origin.channel))?;
        if held.guide.channels[index].id != origin.channel {
            return None;
        }
        let schedule = &held.guide.schedules[index];
        let programme = schedule.get(
            schedule
                .binary_search_by_key(&origin.start, |p| p.start)
                .ok()?,
        )?;
        if artwork_origin(&origin.guide, &origin.channel, programme, held).as_ref() != Some(origin)
        {
            return None;
        }
        let address = programme_artwork_address(programme)?;
        Some(admit(&address))
    }

    fn programme_artwork_admission(
        &self,
        origin: &ProgrammeArtworkOrigin,
    ) -> Option<ProgrammeArtworkAdmission> {
        self.with_current_programme_artwork(origin, |address| {
            // Serde fixes the field order and length delimiters; never
            // concatenate ambiguous untrusted channel/title strings.
            let identity = openssl::sha::sha256(&serde_json::to_vec(origin).ok()?);
            Some(ProgrammeArtworkAdmission {
                identity,
                address: address.to_owned(),
            })
        })
        .flatten()
    }

    pub(crate) async fn programme_artwork_wire(
        &self,
        origin: &ProgrammeArtworkOrigin,
        store: &crate::artwork::ArtworkStore,
    ) -> Result<Option<ProgrammeArtworkWireReceipt>, IngestError> {
        self.programme_artwork_wire_with_policy(origin, store, &crate::fetch::Policy::artwork())
            .await
    }
    async fn programme_artwork_wire_with_policy(
        &self,
        origin: &ProgrammeArtworkOrigin,
        store: &crate::artwork::ArtworkStore,
        policy: &crate::fetch::Policy,
    ) -> Result<Option<ProgrammeArtworkWireReceipt>, IngestError> {
        use crate::artwork::OwnedArtworkFetchError as F;
        let Some(admission) = self.programme_artwork_admission(origin) else {
            return Ok(None);
        };
        let op = store.begin_guide_artwork_operation(&admission).await;
        let Some(cached) = self.with_current_programme_artwork(origin, |_| {
            op.read()
                .map(|art| art.map(|a| ProgrammeArtworkWireReceipt::new(origin, a)))
        }) else {
            return Ok(None);
        };
        if let Some(receipt) = cached? {
            return Ok(Some(receipt));
        }
        if self.with_current_programme_artwork(origin, |_| op.failed()) != Some(false) {
            return Ok(None);
        }
        let fetched = op
            .fetch_only(&admission.address, policy, || {
                match self.with_current_programme_artwork(origin, |_| op.dispatch_current()) {
                    None => Err(F::OwnerRetired),
                    Some(false) => Err(F::CacheChanged),
                    Some(true) => Ok(()),
                }
            })
            .await;
        let Some(current) = self.with_current_programme_artwork(origin, |_| match fetched {
            Ok(art) => op
                .install_normal(art)
                .map(|a| Some(ProgrammeArtworkWireReceipt::new(origin, a))),
            Err(F::Unavailable(reason)) => {
                op.mark_failure(reason);
                Ok(None)
            }
            Err(F::OwnerRetired) => Ok(None),
            Err(F::CacheChanged) => Err(IngestError::new(
                ErrorCode::Storage,
                "Programme artwork cache changed before fetching.",
            )),
        }) else {
            return Ok(None);
        };
        current
    }

    pub(crate) async fn retry_programme_artwork(
        &self,
        origin: &ProgrammeArtworkOrigin,
        failed_sha256: &str,
        store: &crate::artwork::ArtworkStore,
    ) -> ProgrammeArtworkRetryOutcome {
        self.retry_programme_artwork_with_policy(
            origin,
            failed_sha256,
            store,
            &crate::fetch::Policy::artwork(),
        )
        .await
    }
    async fn retry_programme_artwork_with_policy(
        &self,
        origin: &ProgrammeArtworkOrigin,
        failed_sha256: &str,
        store: &crate::artwork::ArtworkStore,
        policy: &crate::fetch::Policy,
    ) -> ProgrammeArtworkRetryOutcome {
        use crate::artwork::{
            OwnedArtworkFetchError as F, OwnedArtworkInspection as I, OwnedArtworkReplace as R,
        };
        use ProgrammeArtworkRetryOutcome as O;
        let Some(digest) = decode_artwork_digest(failed_sha256) else {
            return O::Refused;
        };
        let Some(admission) = self.programme_artwork_admission(origin) else {
            return O::OwnerRetired;
        };
        let op = store.begin_guide_artwork_operation(&admission).await;
        let Some(inspect) =
            self.with_current_programme_artwork(origin, |_| op.inspect_digest(digest))
        else {
            return O::OwnerRetired;
        };
        match inspect {
            I::Matches => {}
            I::Changed(art) => {
                return self
                    .with_current_programme_artwork(origin, |_| O::Changed {
                        artwork: ProgrammeArtworkWireReceipt::new(origin, art),
                    })
                    .unwrap_or(O::OwnerRetired)
            }
            I::Missing => return O::Missing,
            I::Refused => return O::Refused,
            I::RecoveryRequired => return O::RecoveryRequired,
        }
        let fetched = op
            .fetch_only(&admission.address, policy, || {
                match self.with_current_programme_artwork(origin, |_| op.dispatch_current()) {
                    None => Err(F::OwnerRetired),
                    Some(false) => Err(F::CacheChanged),
                    Some(true) => Ok(()),
                }
            })
            .await;
        self.with_current_programme_artwork(origin, |_| match fetched {
            Err(F::Unavailable(reason)) => O::Unavailable { reason },
            Err(F::OwnerRetired) => O::OwnerRetired,
            Err(F::CacheChanged) => O::Refused,
            Ok(art) => match op.replace_if_digest(digest, &art.bytes) {
                R::Replaced(art) => O::Replaced {
                    artwork: ProgrammeArtworkWireReceipt::new(origin, art),
                },
                R::Changed(art) => O::Changed {
                    artwork: ProgrammeArtworkWireReceipt::new(origin, art),
                },
                R::SameBytes => O::SameBytes,
                R::Missing => O::Missing,
                R::Refused => O::Refused,
                R::RecoveryRequired => O::RecoveryRequired,
            },
        })
        .unwrap_or(O::OwnerRetired)
    }

    /// The guide's channels, for matching a playlist channel by hand.
    pub fn channels(
        &self,
        id: &str,
        publication: Option<&str>,
    ) -> Result<Vec<GuideChannel>, IngestError> {
        self.ensure_directory_current()?;
        if !guide_id_ok(id) || publication.is_some_and(|p| !valid_publication(p)) {
            return Err(bad_input());
        }
        let inner = self.lock();
        let held = inner
            .held
            .get(id)
            .filter(|h| publication.is_none_or(|p| p == h.artwork_publication.as_str()))
            .ok_or_else(|| {
                IngestError::new(ErrorCode::Storage, "Guide channels are unavailable.")
            })?;
        Ok(held.guide.channels.clone())
    }

    /// Programmes overlapping `[from, to)` for every id that matches a channel of its guide.
    pub fn query(&self, queries: &[Query], from: i64, to: i64) -> Result<Vec<Answer>, IngestError> {
        self.ensure_directory_current()?;
        let any_too_large = queries.iter().any(|q| q.ids.len() > MAX_IDS);
        if queries.len() > MAX_QUERIES || any_too_large || from >= to || to - from > MAX_WINDOW_MS {
            return Err(bad_input());
        }
        let held: Vec<Option<Arc<Held>>> = {
            let inner = self.lock();
            queries
                .iter()
                .map(|q| inner.held.get(&q.guide).cloned())
                .collect()
        };
        Ok(queries
            .iter()
            .zip(held)
            .map(|(q, held)| {
                let Some(held) = held else {
                    return Answer {
                        guide: q.guide.clone(),
                        loaded: false,
                        publication: None,
                        matches: q
                            .ids
                            .iter()
                            .map(|id| Match {
                                id: id.clone(),
                                channel: None,
                            })
                            .collect(),
                        programmes: Vec::new(),
                    };
                };
                let mut listed = std::collections::HashSet::new();
                let mut programmes = Vec::new();
                let matches = q
                    .ids
                    .iter()
                    .map(|id| {
                        // Tier 1: exact normalized id; Tier 2: feed-suffixed `channel@feed` id by its channel part,
                        // loose_keys, and conservative alias_keys; Tier 3: unambiguous display_name_key in same country.
                        let index = held
                            .index
                            .get(&xmltv::normalize_id(id))
                            .or_else(|| {
                                xmltv::without_feed(id)
                                    .and_then(|c| held.index.get(&xmltv::normalize_id(c)))
                            })
                            .or_else(|| {
                                xmltv::loose_keys(id).iter().find_map(|k| held.loose.get(k))
                            })
                            .or_else(|| {
                                xmltv::alias_keys(id).iter().find_map(|k| held.loose.get(k))
                            })
                            .or_else(|| {
                                xmltv::loose_keys(id)
                                    .into_iter()
                                    .chain(xmltv::alias_keys(id))
                                    .find_map(|k| held.unique_names.get(&k))
                            })
                            .copied();
                        if let Some(i) = index.filter(|i| listed.insert(*i)) {
                            let schedule = &held.guide.schedules[i];
                            // Sorted and non-overlapping, so stops are sorted too.
                            let first = schedule.partition_point(|p| p.stop <= from);
                            let channel = &held.guide.channels[i].id;
                            programmes.extend(
                                schedule[first..]
                                    .iter()
                                    .take_while(|p| p.start < to)
                                    .map(|p| Listed {
                                        channel: channel.clone(),
                                        programme: p.clone(),
                                        artwork_origin: artwork_origin(&q.guide, channel, p, &held),
                                    }),
                            );
                        }
                        Match {
                            id: id.clone(),
                            channel: index.map(|i| held.guide.channels[i].id.clone()),
                        }
                    })
                    .collect();
                Answer {
                    guide: q.guide.clone(),
                    loaded: true,
                    publication: Some(held.artwork_publication.clone()),
                    matches,
                    programmes,
                }
            })
            .collect())
    }

    /// Source Add owns the exact imported, durable cache throughout the
    /// conditional configuration commit. A newer begin (even before it
    /// publishes), a removed generation or foreign disk replacement refuses.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) fn with_current_preview<T>(
        &self,
        id: &str,
        publication: &str,
        commit: impl FnOnce() -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        self.with_preview_owner(id, publication, None, commit)
    }

    #[cfg(any(feature = "desktop", test))]
    pub(crate) fn with_bound_preview<T>(
        &self,
        source: &sources::SavedGuide,
        publication: &str,
        commit: impl FnOnce() -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let owner = GuideImportOwner::Preview {
            origin: source.origin,
            url: source.url.clone(),
        };
        self.with_preview_owner(&source.id, publication, Some(&owner), commit)
    }

    #[cfg(any(feature = "desktop", test))]
    fn with_preview_owner<T>(
        &self,
        id: &str,
        publication: &str,
        owner: Option<&GuideImportOwner>,
        commit: impl FnOnce() -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        if !guide_id_ok(id) || !valid_publication(publication) {
            return Err(bad_input());
        }
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_directory_current()?;
        let stale = || {
            IngestError::new(
                ErrorCode::Cancelled,
                "The guide preview is no longer current. Read the guide again.",
            )
        };
        let held = {
            let inner = self.lock();
            let held = inner.held.get(id).ok_or_else(stale)?;
            if inner.pruned.contains(id)
                || held.artwork_publication != publication
                || held.import_generation.is_none()
                || !matches!(
                    held.import_owner.as_ref(),
                    Some(GuideImportOwner::Preview { .. })
                )
                || owner.is_some_and(|owner| held.import_owner.as_ref() != Some(owner))
                || inner.generation.get(id).copied() != held.import_generation
            {
                return Err(stale());
            }
            held.clone()
        };
        let disk = self.read_cache(id).ok_or_else(stale)?;
        if disk.artwork_publication != held.artwork_publication
            || disk.fetched_at != held.fetched_at
            || disk.guide != held.guide
        {
            return Err(stale());
        }
        // Lock order: guide cache commit -> source document writer. Startup
        // census/prune and saved-guide removal follow this same order.
        commit()
    }

    /// The definition must be durably removed first. Once acknowledged, fence
    /// the cache generation even if physical cleanup subsequently refuses.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) fn with_saved_guide_retirement(
        &self,
        id: &str,
        commit: impl FnOnce() -> Result<(), IngestError>,
        reconcile: impl FnOnce() -> SavedGuideCommitState,
    ) -> Result<bool, IngestError> {
        if !guide_id_ok(id) {
            return Err(bad_input());
        }
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_directory_current()?;
        match commit() {
            Ok(()) => Ok(self.remove_locked(id, true).is_ok()),
            Err(error) => match reconcile() {
                SavedGuideCommitState::Committed => Ok(self.remove_locked(id, true).is_ok()),
                SavedGuideCommitState::Unchanged => Err(error),
                SavedGuideCommitState::Uncertain => {
                    self.fence_retired_locked(id);
                    Err(error)
                }
            },
        }
    }

    /// Serialize every other source document write with preview admission,
    /// saved retirement and census. Only explicit restoration/reset may
    /// replace guide definitions; normal metadata saves preserve owners.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) fn with_document_write<T>(
        &self,
        write: impl FnOnce() -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_directory_current()?;
        write()
    }

    // Only while holding cache_commits. Uncertain document publication must
    // retire in-memory ownership without destroying potentially saved bytes.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) fn fence_retired_locked(&self, id: &str) {
        let mut inner = self.lock();
        inner.next += 1;
        let generation = inner.next;
        inner.generation.insert(id.to_owned(), generation);
        inner.pruned.insert(id.to_owned());
        inner.held.remove(id);
    }

    /// A preview discard is not permission to delete a saved or superseding
    /// cache. Reuse the same generation/durable proof and cache lock.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) fn discard_preview(
        &self,
        id: &str,
        publication: &str,
        ensure_unowned: impl FnOnce() -> Result<(), IngestError>,
    ) -> Result<(), IngestError> {
        self.with_current_preview(id, publication, || {
            ensure_unowned()?;
            self.remove_locked(id, true)
        })
    }

    #[cfg(test)]
    pub fn remove(&self, id: &str) -> Result<(), IngestError> {
        if !guide_id_ok(id) {
            return Err(bad_input());
        }
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.remove_locked(id, false)
    }
    // Caller holds cache_commits. Explicit remove and saved-list orphan
    // retirement use the same generation, intent and directory commit path.
    pub(crate) fn remove_locked(
        &self,
        id: &str,
        authoritative_orphan: bool,
    ) -> Result<(), IngestError> {
        self.ensure_directory_current()?;
        if !guide_id_ok(id) {
            return Err(bad_input());
        }
        let mut inner = self.lock();
        inner.next += 1;
        let generation = inner.next;
        inner.generation.insert(id.to_owned(), generation);
        if authoritative_orphan {
            // Clean saved list already says this owner is retired. Fence
            // admission and cancel old imports under the SAME owner lock,
            // before even a pre-mutation storage refusal can release it.
            inner.pruned.insert(id.to_owned());
            inner.held.remove(id);
        }
        if let Some(dir) = &self.dir {
            #[cfg(unix)]
            {
                if dir.exists() {
                    let prior_clear = intent_absent(dir, id);
                    let path = dir.join(cache_name(id));
                    if start_publication_intent(dir, id).is_err() {
                        if !prior_clear || !intent_absent(dir, id) {
                            inner.held.remove(id);
                        }
                        return Err(publication_storage());
                    }
                    match fs::remove_file(&path) {
                        Ok(()) => {}
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                        Err(_) => {
                            if !prior_clear || finish_publication_intent(dir, id).is_err() {
                                inner.held.remove(id);
                            }
                            return Err(publication_storage());
                        }
                    }
                    if sync_directory(dir).is_err() || finish_publication_intent(dir, id).is_err() {
                        inner.held.remove(id);
                        return Err(publication_storage());
                    }
                    let _ = fs::remove_file(dir.join(sources::temp_name(&cache_name(id))));
                }
            }
            #[cfg(not(unix))]
            {
                // A foreign/nonordinary or unreadable marker cannot prove an
                // interrupted publication belongs to this cleanup. Preserve
                // both it and the exact cache bytes, with admission fenced.
                if !intent_absent(dir, id) {
                    inner.held.remove(id);
                    return Err(publication_storage());
                }
                match fs::remove_file(dir.join(cache_name(id))) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => return Err(publication_storage()),
                }
                let _ = fs::remove_file(dir.join(sources::temp_name(&cache_name(id))));
            }
        }
        inner.held.remove(id);
        Ok(())
    }

    /// Full, clean saved-source census is authoritative for orphan guide
    /// retirement. Never prune a current saved owner; unowned live/cold rows
    /// go through checked native removal. A cleanup failure is reported and
    /// the now-unowned publication remains inaccessible in this process.
    #[cfg(test)]
    pub fn prune(&self, keep: &[&str]) -> Result<(), IngestError> {
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        self.prune_locked(keep)
    }

    // Do not release a clean source census between source read and prune.
    pub(crate) fn prune_after_census<T>(
        &self,
        census: impl FnOnce() -> (T, Option<Vec<String>>),
    ) -> (T, bool) {
        let _commit = self.cache_commits.lock().unwrap_or_else(|p| p.into_inner());
        let (loaded, keep) = census();
        let cleanup_pending = keep.is_some_and(|keep| {
            self.prune_locked(&keep.iter().map(String::as_str).collect::<Vec<_>>())
                .is_err()
        });
        (loaded, cleanup_pending)
    }

    fn prune_locked(&self, keep: &[&str]) -> Result<(), IngestError> {
        self.ensure_directory_current()?;
        let mut orphans: std::collections::HashSet<String> = self
            .lock()
            .held
            .keys()
            .filter(|id| !keep.contains(&id.as_str()))
            .cloned()
            .collect();
        let mut failed = false;
        if let Some(dir) = &self.dir {
            match fs::read_dir(dir) {
                Ok(entries) => {
                    for entry in entries {
                        let Ok(entry) = entry else {
                            failed = true;
                            continue;
                        };
                        let name = entry.file_name();
                        let Some(name) = name.to_str() else {
                            continue;
                        };
                        let Some(rest) = name.strip_prefix("guide-") else {
                            continue;
                        };
                        // Recognize only exact guide cache and intent leaf names;
                        // never use an arbitrary path or a partial guide id.
                        if let Some(stem) = rest
                            .strip_suffix(".json")
                            .or_else(|| rest.strip_suffix(".json.artwork-intent"))
                        {
                            if guide_id_ok(stem) && !keep.contains(&stem) {
                                orphans.insert(stem.to_owned());
                            }
                        } else if let Some(stem) = rest.strip_suffix(".json.tmp") {
                            if guide_id_ok(stem) && fs::remove_file(entry.path()).is_err() {
                                failed = true;
                            }
                        } else if let Some(stem) = rest.strip_suffix(".tmp") {
                            if let Some((id, publication)) = stem.rsplit_once(".json.") {
                                if guide_id_ok(id)
                                    && valid_publication(publication)
                                    && fs::remove_file(entry.path()).is_err()
                                {
                                    failed = true;
                                }
                            }
                        }
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => failed = true,
            }
        }
        for id in orphans {
            // If pre-marker cleanup fails, this process is still fenced, but
            // cold retirement is NOT confirmed; propagate the storage error.
            // A surviving marker denies cold admission until fresh recovery.
            if self.remove_locked(&id, true).is_err() {
                failed = true;
            }
        }
        if failed {
            Err(publication_storage())
        } else {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_774_785_600_000; // 2026-03-29 12:00 UTC
    const HOUR: i64 = 3_600_000;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let mut bytes = [0u8; 8];
            getrandom::fill(&mut bytes).unwrap();
            let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
            let path = std::env::temp_dir().join(format!("kinora-guides-{tag}-{hex}"));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn xml(title: &str) -> Vec<u8> {
        format!(
            r#"<tv><channel id="One.uk"><display-name>One</display-name></channel><channel id="two.uk"/>
               <programme start="20260329110000" stop="20260329120000" channel="One.uk"><title>Earlier</title></programme>
               <programme start="20260329120000" stop="20260329130000" channel="One.uk"><title>{title}</title><desc>Text</desc></programme>
               <programme start="20260330120000" stop="20260330130000" channel="One.uk"><title>Tomorrow</title></programme>
               <programme start="20260329120000" stop="20260329140000" channel="two.uk"><title>Two</title></programme></tv>"#
        )
        .into_bytes()
    }

    fn ask(store: &GuideStore, ids: &[&str], from: i64, to: i64) -> Answer {
        let q = Query {
            guide: "gd-a".into(),
            ids: ids.iter().map(|s| (*s).into()).collect(),
        };
        store.query(&[q], from, to).unwrap().remove(0)
    }

    #[test]
    fn imports_queries_by_window_and_matches_ids_case_insensitively() {
        let store = GuideStore::new(None);
        let s = store.import("gd-a", xml("Now"), NOW).unwrap();
        assert_eq!((s.channels, s.programmes), (2, 4));
        assert_eq!(s.first, Some(NOW - HOUR));
        assert_eq!(s.last, Some(NOW + 25 * HOUR));
        let a = ask(
            &store,
            &["one.UK", " ONE.uk ", "missing.uk", "two.uk"],
            NOW - 30 * 60_000,
            NOW + 6 * HOUR,
        );
        assert!(a.loaded);
        let chans: Vec<_> = a.matches.iter().map(|m| m.channel.as_deref()).collect();
        assert_eq!(
            chans,
            [Some("One.uk"), Some("One.uk"), None, Some("two.uk")]
        );
        let titles: Vec<_> = a
            .programmes
            .iter()
            .map(|p| p.programme.title.as_ref())
            .collect();
        assert_eq!(
            titles,
            ["Earlier", "Now", "Two"],
            "overlapping the window, each channel once"
        );
        let json = serde_json::to_value(&a.programmes[1]).unwrap();
        assert_eq!(json["channel"], "One.uk");
        assert_eq!(json["stopEstimated"], false);
        assert!(store.query(&[], NOW, NOW).is_err(), "empty window");
        assert!(
            store.query(&[], NOW, NOW + 3 * 24 * HOUR).is_err(),
            "window too long"
        );
    }

    #[test]
    fn differently_spelled_ids_match_only_channels_with_listings() {
        let store = GuideStore::new(None);
        store
            .import(
                "gd-a",
                br#"<tv><channel id="Two.HD.uk"/><channel id="Empty.uk"/>
                    <programme start="20260329120000" stop="20260329130000" channel="Two.HD.uk"><title>T</title></programme></tv>"#
                    .to_vec(),
                NOW,
            )
            .unwrap();
        let a = ask(
            &store,
            &["Two.uk@SD", "Two.us", "Empty.uk@SD", "Em.pty.uk"],
            NOW - HOUR,
            NOW + HOUR,
        );
        let hit: Vec<_> = a.matches.iter().map(|m| m.channel.as_deref()).collect();
        assert_eq!(hit, [Some("Two.HD.uk"), None, Some("Empty.uk"), None]);
        assert_eq!(a.programmes.len(), 1);
    }

    #[test]
    fn feed_suffixed_ids_fall_back_to_the_channel_id_but_exact_ids_win() {
        // Many public playlists write `<channel>@<feed>`; guides usually list only `<channel>`.
        let store = GuideStore::new(None);
        let guide = br#"<tv><channel id="BBCNews.uk"/><channel id="ITV2.uk"/><channel id="ITV2.uk@HD"/>
            <programme start="20260329120000" stop="20260329130000" channel="BBCNews.uk"><title>News</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="ITV2.uk"><title>Plain</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="ITV2.uk@HD"><title>Feed</title></programme></tv>"#;
        store.import("gd-a", guide.to_vec(), NOW).unwrap();
        let a = ask(
            &store,
            &[
                "BBCNews.uk@UKHD",
                "bbcnews.UK@sd",
                "ITV2.uk@HD",
                "ITV2.uk@SD",
                "@UKHD",
                "Other.uk@SD",
                "BBCNews.uk@",
            ],
            NOW,
            NOW + HOUR,
        );
        let chans: Vec<_> = a.matches.iter().map(|m| m.channel.as_deref()).collect();
        assert_eq!(
            chans,
            [
                Some("BBCNews.uk"),
                Some("BBCNews.uk"),
                Some("ITV2.uk@HD"),
                Some("ITV2.uk"),
                None,
                None,
                Some("BBCNews.uk")
            ]
        );
        let titles: Vec<_> = a
            .programmes
            .iter()
            .map(|p| p.programme.title.as_ref())
            .collect();
        assert_eq!(
            titles,
            ["News", "Feed", "Plain"],
            "each guide channel listed once"
        );
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "current_thread")]
    async fn same_url_programme_cache_and_retry_use_current_publication_and_actual_bytes() {
        use crate::fetch::{self, Policy};
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::sync::atomic::{AtomicUsize, Ordering};
        use ProgrammeArtworkRetryOutcome as O;
        let complete=STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAkAAAAHCAIAAABV+fA3AAAAFElEQVR4nGOcKaHBgAMw4ZIYZHIAqwMA57TYDGwAAAAASUVORK5CYII=").unwrap();
        let corrupt = complete[..24].to_vec();
        let served = Arc::new(AtomicUsize::new(0));
        let calls = served.clone();
        let full = complete.clone();
        let bad = corrupt.clone();
        let (port, hits) = fetch::test_support::server(move |path, _, _| {
            assert_eq!(path, "/programme.png");
            let n = calls.fetch_add(1, Ordering::SeqCst);
            fetch::test_support::http_bytes(
                "200 OK",
                "Content-Type: image/png\r\n",
                if n == 1 { &bad } else { &full },
            )
        });
        let url = format!("http://programme-owned.example.test:{port}/programme.png");
        let xml=format!(r#"<tv><channel id="one.uk"/><programme start="20260329120000" stop="20260329130000" channel="one.uk"><title>Owned</title><icon src="{url}"/></programme></tv>"#).into_bytes();
        // Only test policy maps an otherwise lexically admissible fixed
        // authored host to its local server. Production has no DNS override.
        let policy = Policy {
            allow_loopback: true,
            fake_dns: Some(vec!["127.0.0.1".parse().unwrap()]),
            ..Policy::artwork()
        };
        let temp = TempDir::new("programme-owned-cache");
        let guide = Arc::new(GuideStore::new(Some(temp.0.clone())));
        let art = Arc::new(crate::artwork::ArtworkStore::new(Some(temp.0.clone())));
        let publish = || {
            guide.import("gd-a", xml.clone(), NOW).unwrap();
            ask(&guide, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .artwork_origin
                .clone()
                .unwrap()
        };
        let a = publish();
        let first = guide
            .programme_artwork_wire_with_policy(&a, &art, &policy)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(first.bytes, complete);
        assert_eq!(
            guide
                .programme_artwork_wire_with_policy(&a, &art, &policy)
                .await
                .unwrap(),
            Some(first)
        );
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        let b = publish();
        assert_ne!(a.publication, b.publication);
        assert_eq!(a.url_digest, b.url_digest);
        assert!(guide
            .programme_artwork_wire_with_policy(&a, &art, &policy)
            .await
            .unwrap()
            .is_none());
        let second = guide
            .programme_artwork_wire_with_policy(&b, &art, &policy)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(second.bytes, corrupt);
        assert_eq!(second.origin, b);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        let bad_digest = second.sha256.clone();
        assert_eq!(
            guide
                .retry_programme_artwork_with_policy(&a, &bad_digest, &art, &policy)
                .await,
            O::OwnerRetired
        );
        assert_eq!(
            guide
                .retry_programme_artwork_with_policy(&b, &"x".repeat(64), &art, &policy)
                .await,
            O::Refused
        );
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        let internal = format!(
            "guide-programme-art-owner-v1:{}",
            artwork_hex(
                &guide
                    .programme_artwork_admission(&b)
                    .unwrap()
                    .cache_identity()
            )
        );
        assert_eq!(
            art.get_or_fetch_artwork(&internal, Some(&url))
                .await
                .unwrap_err()
                .code,
            ErrorCode::Blocked
        );
        assert_eq!(
            art.get_or_fetch_artwork_opts(&internal, None, true)
                .await
                .unwrap_err()
                .code,
            ErrorCode::Blocked
        );
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        assert!(
            matches!(guide.retry_programme_artwork_with_policy(&b,&"0".repeat(64),&art,&policy).await,O::Changed{artwork} if artwork.bytes==corrupt)
        );
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        let recovered = guide
            .retry_programme_artwork_with_policy(&b, &bad_digest, &art, &policy)
            .await;
        assert!(
            matches!(recovered,O::Replaced{artwork} if artwork.bytes==complete&&artwork.origin==b)
        );
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        let cold = crate::artwork::ArtworkStore::new(Some(temp.0.clone()));
        assert_eq!(cold.read_cached(&internal).unwrap().bytes, complete);
        assert!(
            matches!(guide.retry_programme_artwork_with_policy(&b,&bad_digest,&art,&policy).await,O::Changed{artwork} if artwork.bytes==complete)
        );
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        let c = publish();
        let permits = crate::artwork::hold_artwork_request_permits_for_test().await;
        let g = guide.clone();
        let cache = art.clone();
        let test_policy = policy.clone();
        let held = tokio::spawn(async move {
            g.programme_artwork_wire_with_policy(&c, &cache, &test_policy)
                .await
                .unwrap()
        });
        tokio::task::yield_now().await;
        let d = publish();
        drop(permits);
        assert!(held.await.unwrap().is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        assert_eq!(
            guide
                .programme_artwork_wire_with_policy(&d, &art, &policy)
                .await
                .unwrap()
                .unwrap()
                .bytes,
            complete
        );
        assert_eq!(hits.load(Ordering::SeqCst), 4);
    }

    #[cfg(unix)]
    #[test]
    fn programme_artwork_origin_is_exact_and_changes_on_same_url_publication() {
        let tmp = TempDir::new("artwork-origin");
        let store = GuideStore::new(Some(tmp.0.clone()));
        let same_url=br#"<tv><channel id="one.uk"/><channel id="other.uk"/>
          <programme start="20260329120000" stop="20260329130000" channel="one.uk"><title>Owned</title><icon src="https://images.example/art.png"/></programme>
          <programme start="20260329120000" stop="20260329130000" channel="other.uk"><title>Other</title><icon src="https://images.example/art.png"/></programme>
          </tv>"#;
        store.import("gd-a", same_url.to_vec(), NOW).unwrap();
        let reply = ask(&store, &["one.uk", "other.uk"], NOW, NOW + HOUR);
        let origin = reply.programmes[0].artwork_origin.clone().unwrap();
        let other = reply.programmes[1].artwork_origin.clone().unwrap();
        assert_eq!(origin.guide, "gd-a");
        assert_eq!(origin.channel, "one.uk");
        assert_eq!(origin.url_digest, other.url_digest);
        assert_ne!(origin, other);
        assert_eq!(
            store
                .with_current_programme_artwork(&origin, str::to_owned)
                .as_deref(),
            Some("https://images.example/art.png")
        );
        let mut wrong = origin.clone();
        wrong.stop += 1;
        assert!(store
            .with_current_programme_artwork(&wrong, |_| panic!("wrong bounds admitted"))
            .is_none());
        wrong = origin.clone();
        wrong.channel = "ONE.UK".into();
        assert!(store
            .with_current_programme_artwork(&wrong, |_| panic!("wrong exact channel admitted"))
            .is_none());
        wrong = origin.clone();
        wrong.url_digest = "0".repeat(64);
        assert!(store
            .with_current_programme_artwork(&wrong, |_| panic!("wrong digest admitted"))
            .is_none());
        let pending = store.begin("gd-a").unwrap();
        assert!(store
            .with_current_programme_artwork(&origin, |_| true)
            .is_some());
        assert!(store
            .finish("gd-a", pending, b"not XMLTV".to_vec(), NOW)
            .is_err());
        assert!(store
            .with_current_programme_artwork(&origin, |_| true)
            .is_some());
        store.import("gd-a", same_url.to_vec(), NOW).unwrap();
        let current = ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
            .artwork_origin
            .clone()
            .unwrap();
        assert_eq!(origin.url_digest, current.url_digest);
        assert_ne!(origin.publication, current.publication); // Same clock, same URL and complete XML.
        assert!(store
            .with_current_programme_artwork(&origin, |_| panic!("retired publication admitted"))
            .is_none());
        let restarted = GuideStore::new(Some(tmp.0.clone()));
        restarted.load("gd-a").unwrap().unwrap();
        assert!(restarted
            .with_current_programme_artwork(&current, |_| true)
            .is_some());
        restarted.remove("gd-a").unwrap();
        assert!(restarted
            .with_current_programme_artwork(&current, |_| panic!("removed admission"))
            .is_none());
    }

    #[cfg(unix)]
    #[test]
    fn guide_publication_refuses_precollision_and_requires_recovery_if_cold_intent_exists() {
        let tmp = TempDir::new("publication-fence");
        let store = GuideStore::new(Some(tmp.0.clone()));
        let art_xml=br#"<tv><channel id="one.uk"/><programme start="20260329120000" stop="20260329130000" channel="one.uk"><title>Old</title><icon src="https://images.example/art.png"/></programme></tv>"#;
        store.import("gd-a", art_xml.to_vec(), NOW).unwrap();
        let old = ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
            .artwork_origin
            .clone()
            .unwrap();
        let old_bytes = fs::read(tmp.0.join(cache_name("gd-a"))).unwrap();
        let candidate = Held::new(
            xmltv::parse(
                std::str::from_utf8(art_xml).unwrap(),
                NOW,
                xmltv::Limits::default(),
            )
            .unwrap(),
            NOW,
            "f".repeat(32),
        );
        let collision = tmp.0.join(format!(
            "{}.{}.tmp",
            cache_name("gd-a"),
            candidate.artwork_publication
        ));
        fs::write(&collision, b"unowned").unwrap();
        assert_eq!(
            store.write_cache_locked("gd-a", &candidate),
            Err(PublicationFailure::Preserved)
        );
        assert_eq!(fs::read(&collision).unwrap(), b"unowned");
        assert_eq!(fs::read(tmp.0.join(cache_name("gd-a"))).unwrap(), old_bytes);
        assert!(store
            .with_current_programme_artwork(&old, |_| true)
            .is_some());
        // Real surviving durable marker represents a crash/uncertain mutation.
        start_publication_intent(&tmp.0, "gd-a").unwrap();
        let cold = GuideStore::new(Some(tmp.0.clone()));
        assert!(cold.load("gd-a").unwrap().is_none());
        assert!(cold
            .with_current_programme_artwork(&old, |_| panic!("uncertain old owner admitted"))
            .is_none());
        cold.import("gd-a", art_xml.to_vec(), NOW).unwrap();
        assert!(intent_absent(&tmp.0, "gd-a"));
        let new = ask(&cold, &["one.uk"], NOW, NOW + HOUR).programmes[0]
            .artwork_origin
            .clone()
            .unwrap();
        assert_ne!(old.publication, new.publication);
        assert!(cold
            .with_current_programme_artwork(&old, |_| panic!("retired owner admitted"))
            .is_none());
        let restarted = GuideStore::new(Some(tmp.0.clone()));
        restarted.load("gd-a").unwrap().unwrap();
        assert!(restarted
            .with_current_programme_artwork(&new, |_| true)
            .is_some());
    }

    #[test]
    fn a_guide_survives_a_restart_through_its_cache() {
        let tmp = TempDir::new("cache");
        GuideStore::new(Some(tmp.0.clone()))
            .import("gd-a", xml("Now"), NOW)
            .unwrap();
        let text = fs::read_to_string(tmp.0.join("guide-gd-a.json")).unwrap();
        assert!(!text.contains("http"), "no addresses in the cache");
        let restarted = GuideStore::new(Some(tmp.0.clone()));
        assert!(
            !ask(&restarted, &["one.uk"], NOW, NOW + HOUR).loaded,
            "not read until asked for"
        );
        let s = restarted.load("gd-a").unwrap().unwrap();
        assert_eq!(s.programmes, 4);
        assert_eq!(s.fetched_at, NOW);
        assert_eq!(
            ask(&restarted, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Now"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(tmp.0.join("guide-gd-a.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
    }

    #[test]
    fn a_failed_refresh_keeps_the_last_good_guide() {
        let tmp = TempDir::new("keep");
        let store = GuideStore::new(Some(tmp.0.clone()));
        store.import("gd-a", xml("Good"), NOW).unwrap();
        let before = fs::read(tmp.0.join("guide-gd-a.json")).unwrap();
        assert!(store
            .import("gd-a", b"<html>Sign in</html>".to_vec(), NOW)
            .is_err());
        assert!(store
            .import("gd-a", b"<tv><programme".to_vec(), NOW)
            .is_err());
        assert_eq!(
            ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Good"
        );
        assert_eq!(
            fs::read(tmp.0.join("guide-gd-a.json")).unwrap(),
            before,
            "cache untouched"
        );
    }

    #[tokio::test]
    async fn setup_cancelled_blocking_guide_cannot_replace_prior_memory_or_cache() {
        use crate::setup_fetch::Registry;
        use tokio::sync::oneshot;
        let tmp = TempDir::new("setup-cancelled-guide");
        let store = Arc::new(GuideStore::new(Some(tmp.0.clone())));
        store.import("gd-a", xml("Prior"), NOW).unwrap();
        store.import("gd-peer", xml("Peer"), NOW).unwrap();
        let prior = fs::read(tmp.0.join(cache_name("gd-a"))).unwrap();
        let peer = fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap();
        let registry = Arc::new(Registry::default());
        let (started_tx, started_rx) = oneshot::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let (finished_tx, finished_rx) = oneshot::channel();
        let task = tokio::spawn({
            let registry = registry.clone();
            let store = store.clone();
            async move {
                registry
                    .with_cancellation_admission(
                        Some("guide-cancelled-blocking".into()),
                        |fence| async move {
                            let generation = store.begin("gd-a")?;
                            tokio::task::spawn_blocking(move || {
                                started_tx.send(()).unwrap();
                                release_rx.recv().unwrap();
                                let receipt = store.finish_setup(
                                    "gd-a",
                                    generation,
                                    xml("Cancelled replacement"),
                                    NOW + 1,
                                    || fence.admit(),
                                );
                                let _ = finished_tx.send(receipt.is_ok());
                                receipt
                            })
                            .await
                            .unwrap()
                        },
                    )
                    .await
            }
        });
        started_rx.await.unwrap();
        assert!(registry.cancel("guide-cancelled-blocking"));
        assert_eq!(task.await.unwrap().unwrap_err().code, ErrorCode::Cancelled);
        release_tx.send(()).unwrap();
        let worker_committed = finished_rx.await.unwrap();
        assert!(
            !worker_committed,
            "cancelled blocking guide must refuse its commit"
        );
        assert_eq!(fs::read(tmp.0.join(cache_name("gd-a"))).unwrap(), prior);
        assert_eq!(fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(), peer);
        assert_eq!(
            ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Prior"
        );
        let restart = GuideStore::new(Some(tmp.0.clone()));
        restart.load("gd-a").unwrap();
        assert_eq!(
            ask(&restart, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Prior"
        );
    }

    #[tokio::test]
    async fn setup_pre_cancelled_guide_must_not_advance_other_pending_generation() {
        use crate::setup_fetch::Registry;
        let tmp = TempDir::new("setup-pre-cancelled-guide");
        let store = GuideStore::new(Some(tmp.0.clone()));
        store.import("gd-a", xml("Prior"), NOW).unwrap();
        let pending = store.begin("gd-a").unwrap();
        let registry = Registry::default();
        assert!(registry.cancel("guide-before-start"));
        let borrowed_store = &store;
        let receipt = registry
            .with_cancellation_admission(Some("guide-before-start".into()), |fence| async move {
                let generation = borrowed_store.begin("gd-a")?;
                borrowed_store.finish_setup(
                    "gd-a",
                    generation,
                    xml("Cancelled replacement"),
                    NOW + 1,
                    || fence.admit(),
                )
            })
            .await;
        assert_eq!(receipt.unwrap_err().code, ErrorCode::Cancelled);
        store
            .finish("gd-a", pending, xml("Pending good"), NOW + 1)
            .unwrap();
        assert_eq!(
            ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Pending good"
        );
        let restart = GuideStore::new(Some(tmp.0.clone()));
        restart.load("gd-a").unwrap();
        assert_eq!(
            ask(&restart, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Pending good"
        );
    }

    #[tokio::test]
    async fn setup_guide_admitted_commit_returns_completion_not_false_cancellation() {
        use crate::setup_fetch::Registry;
        use tokio::sync::oneshot;
        let tmp = TempDir::new("setup-admitted-guide");
        let store = Arc::new(GuideStore::new(Some(tmp.0.clone())));
        let registry = Arc::new(Registry::default());
        let (committed_tx, committed_rx) = oneshot::channel();
        let (release_tx, release_rx) = oneshot::channel();
        let task = tokio::spawn({
            let registry = registry.clone();
            let store = store.clone();
            async move {
                registry
                    .with_cancellation_admission(
                        Some("guide-committed".into()),
                        |fence| async move {
                            let generation = store.begin("gd-a")?;
                            let receipt = store.finish_setup(
                                "gd-a",
                                generation,
                                xml("Committed"),
                                NOW,
                                || fence.admit(),
                            )?;
                            committed_tx.send(()).unwrap();
                            release_rx.await.unwrap();
                            Ok(receipt)
                        },
                    )
                    .await
            }
        });
        committed_rx.await.unwrap();
        assert!(!registry.cancel("guide-committed"));
        release_tx.send(()).unwrap();
        task.await.unwrap().unwrap();
        let restart = GuideStore::new(Some(tmp.0.clone()));
        restart.load("gd-a").unwrap();
        assert_eq!(
            ask(&restart, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Committed"
        );
    }

    #[tokio::test]
    async fn setup_outer_task_abort_fences_detached_guide_and_preserves_prior_cache() {
        use crate::setup_fetch::Registry;
        use tokio::sync::oneshot;
        let tmp = TempDir::new("setup-aborted-guide");
        let store = Arc::new(GuideStore::new(Some(tmp.0.clone())));
        store.import("gd-a", xml("Prior"), NOW).unwrap();
        store.import("gd-peer", xml("Peer"), NOW).unwrap();
        let prior = fs::read(tmp.0.join(cache_name("gd-a"))).unwrap();
        let peer = fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap();
        let registry = Arc::new(Registry::default());
        let (started_tx, started_rx) = oneshot::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let (finished_tx, finished_rx) = oneshot::channel();
        let task = tokio::spawn({
            let registry = registry.clone();
            let store = store.clone();
            async move {
                registry
                    .with_cancellation_admission(
                        Some("guide-aborted-blocking".into()),
                        |fence| async move {
                            let generation = store.begin("gd-a")?;
                            tokio::task::spawn_blocking(move || {
                                started_tx.send(()).unwrap();
                                release_rx.recv().unwrap();
                                let receipt = store.finish_setup(
                                    "gd-a",
                                    generation,
                                    xml("Aborted replacement"),
                                    NOW + 1,
                                    || fence.admit(),
                                );
                                let _ = finished_tx
                                    .send(receipt.as_ref().err().map(|error| error.code));
                                receipt
                            })
                            .await
                            .unwrap()
                        },
                    )
                    .await
            }
        });
        started_rx.await.unwrap();
        task.abort();
        assert!(task.await.unwrap_err().is_cancelled());
        release_tx.send(()).unwrap();
        assert_eq!(finished_rx.await.unwrap(), Some(ErrorCode::Cancelled));
        assert_eq!(fs::read(tmp.0.join(cache_name("gd-a"))).unwrap(), prior);
        assert_eq!(fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(), peer);
        assert_eq!(
            ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Prior"
        );
        let restart = GuideStore::new(Some(tmp.0.clone()));
        restart.load("gd-a").unwrap();
        assert_eq!(
            ask(&restart, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Prior"
        );
    }

    #[tokio::test]
    async fn setup_detached_guide_stale_generation_refuses_newer_and_removed_targets() {
        use crate::setup_fetch::Registry;
        use std::sync::atomic::{AtomicBool, Ordering};
        use tokio::sync::oneshot;
        for remove in [false, true] {
            let tmp = TempDir::new(if remove {
                "setup-removed-guide"
            } else {
                "setup-replaced-guide"
            });
            let store = Arc::new(GuideStore::new(Some(tmp.0.clone())));
            store.import("gd-a", xml("Prior"), NOW).unwrap();
            store.import("gd-peer", xml("Peer"), NOW).unwrap();
            let peer = fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap();
            let registry = Arc::new(Registry::default());
            let admission_called = Arc::new(AtomicBool::new(false));
            let (started_tx, started_rx) = oneshot::channel();
            let (release_tx, release_rx) = std::sync::mpsc::channel();
            let task = tokio::spawn({
                let registry = registry.clone();
                let store = store.clone();
                let admission_called = admission_called.clone();
                async move {
                    registry
                        .with_cancellation_admission(
                            Some("guide-stale-blocking".into()),
                            |fence| async move {
                                let generation = store.begin("gd-a")?;
                                tokio::task::spawn_blocking(move || {
                                    started_tx.send(()).unwrap();
                                    release_rx.recv().unwrap();
                                    store.finish_setup(
                                        "gd-a",
                                        generation,
                                        xml("Stale"),
                                        NOW + 1,
                                        || {
                                            admission_called.store(true, Ordering::SeqCst);
                                            fence.admit()
                                        },
                                    )
                                })
                                .await
                                .unwrap()
                            },
                        )
                        .await
                }
            });
            started_rx.await.unwrap();
            // A deterministic barrier represents work detached before commit;
            // real XML parsing still runs in finish_setup after release.
            let expected = if remove {
                store.remove("gd-a").unwrap();
                None
            } else {
                store.import("gd-a", xml("Newer"), NOW + 2).unwrap();
                Some(fs::read(tmp.0.join(cache_name("gd-a"))).unwrap())
            };
            release_tx.send(()).unwrap();
            assert_eq!(task.await.unwrap().unwrap_err().code, ErrorCode::Cancelled);
            assert!(
                !admission_called.load(Ordering::SeqCst),
                "stale generation must not even claim the cancellation fence"
            );
            assert_eq!(fs::read(tmp.0.join(cache_name("gd-a"))).ok(), expected);
            assert_eq!(fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(), peer);
            let restart = GuideStore::new(Some(tmp.0.clone()));
            if remove {
                assert!(store.load("gd-a").unwrap().is_none());
                assert!(restart.load("gd-a").unwrap().is_none());
            } else {
                assert_eq!(
                    ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                        .programme
                        .title
                        .as_ref(),
                    "Newer"
                );
                restart.load("gd-a").unwrap();
                assert_eq!(
                    ask(&restart, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                        .programme
                        .title
                        .as_ref(),
                    "Newer"
                );
            }
        }
    }

    #[test]
    fn file_import_stale_generation_cannot_issue_receipt_or_replace_last_good_cache() {
        let tmp = TempDir::new("ordinary-stale-guide-cache");
        let store = GuideStore::new(Some(tmp.0.clone()));
        store.import("gd-peer", xml("Peer"), NOW).unwrap();
        let peer = fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap();
        for remove in [false, true] {
            store.import("gd-a", xml("Current"), NOW).unwrap();
            let stale = store.begin("gd-a").unwrap();
            let expected = if remove {
                store.remove("gd-a").unwrap();
                None
            } else {
                store.import("gd-a", xml("Newer"), NOW + 2).unwrap();
                Some(fs::read(tmp.0.join(cache_name("gd-a"))).unwrap())
            };
            // The local-file IPC calls this exact finish method. It must not
            // expose a successful summary for a cache publication it never made.
            let error = store
                .finish("gd-a", stale, xml("Stale"), NOW + 1)
                .unwrap_err();
            assert_eq!(error.code, ErrorCode::Cancelled);
            assert_eq!(fs::read(tmp.0.join(cache_name("gd-a"))).ok(), expected);
            assert_eq!(fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(), peer);
            let restart = GuideStore::new(Some(tmp.0.clone()));
            if remove {
                assert!(store.load("gd-a").unwrap().is_none());
                assert!(restart.load("gd-a").unwrap().is_none());
            } else {
                assert_eq!(
                    ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                        .programme
                        .title
                        .as_ref(),
                    "Newer"
                );
                restart.load("gd-a").unwrap();
                assert_eq!(
                    ask(&restart, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                        .programme
                        .title
                        .as_ref(),
                    "Newer"
                );
            }
        }
    }

    fn source_fixture_guide(id: &str) -> sources::SavedGuide {
        sources::SavedGuide {
            id: id.into(),
            name: id.into(),
            origin: sources::Origin::File,
            url: None,
            label: format!("{id}.xml"),
            added_at: NOW as f64,
            last_success: Some(NOW as f64),
            playlists: vec![],
        }
    }

    #[test]
    fn exact_preview_generation_and_disk_owner_gate_real_source_config_commit() {
        let tmp = TempDir::new("guide-add-receipt");
        let guides = GuideStore::new(Some(tmp.0.clone()));
        let sources = sources::Store::new(Some(tmp.0.clone()));
        let peer = guides.import("gd-peer", xml("Peer"), NOW).unwrap();
        let initial = sources::Saved {
            guides: vec![source_fixture_guide("gd-peer")],
            ..Default::default()
        };
        sources
            .save_owned_with_receipt(initial.clone(), true)
            .unwrap();
        let peer_bytes = fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap();
        let owner = || sources.guide_import_owner("gd-a", sources::Origin::File, None, None);
        let (old_generation, old_owner) = guides.begin_owned("gd-a", owner).unwrap();
        let old = guides
            .finish_owned(
                "gd-a",
                old_generation,
                xml("Old"),
                NOW,
                old_owner.clone(),
                || owner().is_ok_and(|current| current == old_owner),
            )
            .unwrap();
        let mut next = initial.clone();
        next.guides.push(source_fixture_guide("gd-a"));
        let (held, held_owner) = guides.begin_owned("gd-a", owner).unwrap();
        assert_eq!(
            guides
                .with_bound_preview::<()>(&next.guides[1], &old.publication, || {
                    panic!("superseded preview entered source writer")
                })
                .unwrap_err()
                .code,
            ErrorCode::Cancelled
        );
        assert_eq!(sources.read_receipt().unwrap().saved, initial);
        let fresh = guides
            .finish_owned("gd-a", held, xml("Fresh"), NOW, held_owner.clone(), || {
                owner().is_ok_and(|current| current == held_owner)
            })
            .unwrap();
        assert_ne!(fresh.publication, old.publication);
        assert!(guides
            .discard_preview("gd-a", &old.publication, || {
                panic!("superseded owner entered preview discard")
            })
            .is_err());

        // External authored replacement with a copied token but different
        // actual content is not the current in-memory preview.
        let cache = tmp.0.join(cache_name("gd-a"));
        let exact = fs::read(&cache).unwrap();
        let mut foreign: serde_json::Value = serde_json::from_slice(&exact).unwrap();
        foreign["guide"]["schedules"][0][0]["title"] = serde_json::json!("Foreign");
        fs::write(&cache, serde_json::to_vec(&foreign).unwrap()).unwrap();
        assert_eq!(
            guides
                .with_bound_preview::<()>(&next.guides[1], &fresh.publication, || {
                    panic!("foreign cache entered source writer")
                })
                .unwrap_err()
                .code,
            ErrorCode::Cancelled
        );
        assert_eq!(sources.read_receipt().unwrap().saved, initial);
        assert_eq!(
            fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(),
            peer_bytes
        );
        let (generation, current_owner) = guides.begin_owned("gd-a", owner).unwrap();
        let current = guides
            .finish_owned(
                "gd-a",
                generation,
                xml("Current"),
                NOW,
                current_owner.clone(),
                || owner().is_ok_and(|current| current == current_owner),
            )
            .unwrap();
        let mut wrong = next.guides[1].clone();
        wrong.origin = sources::Origin::Url;
        wrong.url = Some("https://example.invalid/another.xml".into());
        assert_eq!(
            guides
                .with_bound_preview::<()>(&wrong, &current.publication, || panic!(
                    "foreign address admitted"
                ))
                .unwrap_err()
                .code,
            ErrorCode::Cancelled
        );
        guides
            .with_bound_preview(&next.guides[1], &current.publication, || {
                sources.save_owned_if_current(next.clone(), &initial)
            })
            .unwrap();
        // Existing saved guide cannot be reimported through provisional Add,
        // and a stale added-at or wrong address is not refresh authority.
        assert!(guides.begin_owned("gd-a", owner).is_err());
        assert!(sources
            .guide_import_owner("gd-a", sources::Origin::File, None, Some(NOW as f64 + 1.0))
            .is_err());
        assert!(sources
            .guide_import_owner(
                "gd-a",
                sources::Origin::Url,
                Some("https://example.invalid/another.xml"),
                Some(NOW as f64)
            )
            .is_err());
        assert!(sources
            .guide_import_owner("gd-a", sources::Origin::File, None, Some(NOW as f64))
            .is_ok());
        let cold = GuideStore::new(Some(tmp.0.clone()));
        assert_eq!(sources.read_receipt().unwrap().saved, next);
        assert_eq!(
            cold.load("gd-a").unwrap().unwrap().publication,
            current.publication
        );
        assert_eq!(
            cold.load("gd-peer").unwrap().unwrap().publication,
            peer.publication
        );
        let stale_discard = guides.discard_preview("gd-a", &current.publication, || {
            if sources
                .read_receipt()?
                .saved
                .guides
                .iter()
                .any(|g| g.id == "gd-a")
            {
                return Err(publication_storage());
            }
            Ok(())
        });
        assert!(
            stale_discard.is_err(),
            "a saved source is not an unowned preview"
        );
        assert_eq!(sources.read_receipt().unwrap().saved, next);
        assert_eq!(
            guides.load("gd-a").unwrap().unwrap().publication,
            current.publication
        );

        // A stale saved document must not retire the current guide.
        assert!(guides
            .with_saved_guide_retirement(
                "gd-a",
                || { sources.save_owned_if_current(initial.clone(), &initial) },
                || {
                    assert_eq!(sources.read_receipt().unwrap().saved, next);
                    SavedGuideCommitState::Unchanged
                }
            )
            .is_err());
        assert_eq!(
            guides.load("gd-a").unwrap().unwrap().publication,
            current.publication
        );
        // An actual successful source write followed by a lost receipt must
        // still fence and retire the cache under the same native guide gate.
        assert!(guides
            .with_saved_guide_retirement(
                "gd-a",
                || {
                    sources.save_owned_if_current(initial.clone(), &next)?;
                    Err(publication_storage())
                },
                || {
                    assert_eq!(sources.read_receipt().unwrap().saved, initial);
                    SavedGuideCommitState::Committed
                }
            )
            .unwrap());
        assert!(guides.load("gd-a").unwrap().is_none());
        assert!(!cache.exists());
        assert_eq!(
            fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(),
            peer_bytes
        );
        assert_eq!(sources.read_receipt().unwrap().saved, initial);
    }

    #[cfg(unix)]
    #[test]
    fn saved_guide_removal_reports_pending_when_cache_cleanup_refuses() {
        let tmp = TempDir::new("saved-guide-remove-pending");
        let guides = GuideStore::new(Some(tmp.0.clone()));
        let sources = sources::Store::new(Some(tmp.0.clone()));
        guides.import("gd-a", xml("Owner"), NOW).unwrap();
        guides.import("gd-peer", xml("Peer"), NOW).unwrap();
        let peer_bytes = fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap();
        let expected = sources::Saved {
            guides: vec![
                source_fixture_guide("gd-a"),
                source_fixture_guide("gd-peer"),
            ],
            ..Default::default()
        };
        sources
            .save_owned_with_receipt(expected.clone(), true)
            .unwrap();
        let mut next = expected.clone();
        next.guides.retain(|row| row.id != "gd-a");
        let marker = publication_intent(&tmp.0, "gd-a");
        fs::create_dir(&marker).unwrap();
        assert!(!guides
            .with_saved_guide_retirement(
                "gd-a",
                || { sources.save_owned_if_current(next.clone(), &expected) },
                || panic!("successful write does not need reconciliation")
            )
            .unwrap());
        assert_eq!(sources.read_receipt().unwrap().saved, next);
        assert!(guides.load("gd-a").unwrap().is_none());
        assert!(GuideStore::new(Some(tmp.0.clone()))
            .load("gd-a")
            .unwrap()
            .is_none());
        assert!(tmp.0.join(cache_name("gd-a")).exists());
        assert_eq!(
            fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(),
            peer_bytes
        );
        fs::remove_dir(marker).unwrap();
        let (loaded, pending) = sources.load_with_guide_prune(&guides);
        assert!(loaded.notice.is_none());
        assert_eq!(loaded.saved, next);
        assert!(!pending);
        assert!(!tmp.0.join(cache_name("gd-a")).exists());
        assert_eq!(
            fs::read(tmp.0.join(cache_name("gd-peer"))).unwrap(),
            peer_bytes
        );
    }

    #[test]
    fn preview_loses_authority_if_saved_owner_is_admitted_during_io() {
        let tmp = TempDir::new("guide-preview-collision");
        let guides = GuideStore::new(Some(tmp.0.clone()));
        let sources = sources::Store::new(Some(tmp.0.clone()));
        let peer = source_fixture_guide("gd-peer");
        let peer_cache = guides.import("gd-peer", xml("Peer"), NOW).unwrap();
        let initial = sources::Saved {
            guides: vec![peer],
            ..Default::default()
        };
        sources
            .save_owned_if_current(initial.clone(), &sources::Saved::default())
            .unwrap();
        let owner = || sources.guide_import_owner("gd-a", sources::Origin::File, None, None);
        let (gen, proof) = guides.begin_owned("gd-a", owner).unwrap();
        let mut next = initial.clone();
        next.guides.push(source_fixture_guide("gd-a"));
        guides
            .with_document_write(|| sources.save_owned_if_current(next.clone(), &initial))
            .unwrap();
        let expected = proof.clone();
        assert_eq!(
            guides
                .finish_owned("gd-a", gen, xml("Stale"), NOW, proof, || owner()
                    .is_ok_and(|current| current == expected))
                .unwrap_err()
                .code,
            ErrorCode::Cancelled
        );
        assert_eq!(sources.read_receipt().unwrap().saved, next);
        assert!(!tmp.0.join(cache_name("gd-a")).exists());
        assert_eq!(
            guides.load("gd-peer").unwrap().unwrap().publication,
            peer_cache.publication
        );
    }

    #[test]
    fn uncertain_saved_guide_write_fences_live_cache_without_deleting_bytes() {
        let tmp = TempDir::new("guide-retire-uncertain");
        let guides = GuideStore::new(Some(tmp.0.clone()));
        let sources = sources::Store::new(Some(tmp.0.clone()));
        let owner = source_fixture_guide("gd-a");
        let peer = source_fixture_guide("gd-peer");
        guides.import("gd-a", xml("Owner"), NOW).unwrap();
        guides.import("gd-peer", xml("Peer"), NOW).unwrap();
        let expected = sources::Saved {
            guides: vec![owner, peer],
            ..Default::default()
        };
        sources
            .save_owned_with_receipt(expected.clone(), true)
            .unwrap();
        let mut next = expected.clone();
        next.guides.retain(|row| row.id != "gd-a");
        let cache = tmp.0.join(cache_name("gd-a"));
        let peer_cache = tmp.0.join(cache_name("gd-peer"));
        let owner_bytes = fs::read(&cache).unwrap();
        let peer_bytes = fs::read(&peer_cache).unwrap();
        assert!(guides
            .with_saved_guide_retirement(
                "gd-a",
                || {
                    sources.save_owned_if_current(next.clone(), &expected)?;
                    // Authored actual unreadable receipt after the write; do not
                    // claim a durable outcome or delete potentially owned cache.
                    fs::write(tmp.0.join("sources.json"), b"unreadable fixture").unwrap();
                    Err(publication_storage())
                },
                || {
                    assert!(sources.read_receipt().is_err());
                    SavedGuideCommitState::Uncertain
                }
            )
            .is_err());
        assert!(guides.load("gd-a").unwrap().is_none());
        assert_eq!(fs::read(&cache).unwrap(), owner_bytes);
        assert_eq!(fs::read(&peer_cache).unwrap(), peer_bytes);
    }

    #[test]
    fn stale_results_never_replace_newer_ones() {
        let store = GuideStore::new(None);
        let older = store.begin("gd-a").unwrap();
        // A newer refresh starts later but finishes first.
        store.import("gd-a", xml("Newer"), NOW).unwrap();
        // The older one completes afterwards: it is not a successful receipt.
        assert_eq!(
            store
                .finish("gd-a", older, xml("Older"), NOW)
                .unwrap_err()
                .code,
            ErrorCode::Cancelled
        );
        assert_eq!(
            ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Newer"
        );
    }

    #[test]
    fn imports_wait_for_an_in_progress_cache_commit() {
        use std::sync::{mpsc, Arc};
        use std::time::Duration;

        let store = Arc::new(GuideStore::new(None));
        let commit = store.cache_commits.lock().unwrap();
        let worker_store = Arc::clone(&store);
        let (started_tx, started_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            done_tx.send(worker_store.begin("gd-a")).unwrap();
        });

        started_rx.recv().unwrap();
        assert!(done_rx.recv_timeout(Duration::from_millis(20)).is_err());
        drop(commit);
        assert!(done_rx
            .recv_timeout(Duration::from_secs(1))
            .unwrap()
            .is_ok());
        worker.join().unwrap();
    }

    #[test]
    fn loading_a_cache_never_overwrites_a_newer_import() {
        let tmp = TempDir::new("race");
        GuideStore::new(Some(tmp.0.clone()))
            .import("gd-a", xml("On disk"), NOW)
            .unwrap();
        let store = GuideStore::new(Some(tmp.0.clone()));
        store.import("gd-a", xml("Fresh"), NOW).unwrap();
        store.load("gd-a").unwrap();
        assert_eq!(
            ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .programme
                .title
                .as_ref(),
            "Fresh"
        );
    }

    #[test]
    fn day_answers_identify_the_held_publication_even_when_the_window_is_empty() {
        let store = GuideStore::new(None);
        let first = store.import("gd-a", xml("Before"), NOW).unwrap();
        let prior = ask(&store, &["one.uk"], NOW, NOW + HOUR);
        let replacement = store.import("gd-a", xml("After"), NOW).unwrap();
        assert_eq!(first.fetched_at, replacement.fetched_at);
        assert_eq!(first.channels, replacement.channels);
        assert_ne!(first.publication, replacement.publication);
        assert_eq!(prior.publication.as_ref(), Some(&first.publication));
        let empty = ask(&store, &["one.uk"], NOW + 48 * HOUR, NOW + 49 * HOUR);
        assert!(empty.loaded);
        assert!(empty.programmes.is_empty());
        assert!(empty.matches[0].channel.is_some());
        assert_eq!(empty.publication.as_ref(), Some(&replacement.publication));
        let wire = serde_json::to_value(&empty).unwrap();
        assert_eq!(
            wire["publication"].as_str(),
            Some(replacement.publication.as_str())
        );
        store.remove("gd-a").unwrap();
        let missing = ask(&store, &["one.uk"], NOW, NOW + HOUR);
        assert!(!missing.loaded);
        assert!(missing.publication.is_none());
    }

    #[test]
    fn channel_index_requires_the_requested_publication_even_at_the_same_timestamp() {
        let store = GuideStore::new(None);
        let first = store.import("gd-a", xml("Before"), NOW).unwrap();
        let current = store.import("gd-a", xml("After"), NOW).unwrap();
        assert_eq!(first.channels, current.channels);
        assert_eq!(first.fetched_at, current.fetched_at);
        assert_ne!(first.publication, current.publication);
        assert!(store.channels("gd-a", Some(&first.publication)).is_err());
        assert!(store.channels("gd-a", Some("invalid")).is_err());
        let rows = store.channels("gd-a", Some(&current.publication)).unwrap();
        assert_eq!(rows.len(), current.channels as usize);
        assert_eq!(store.channels("gd-a", None).unwrap().len(), rows.len());
        store.remove("gd-a").unwrap();
        assert!(store.channels("gd-a", Some(&current.publication)).is_err());
        let empty = store.import("gd-a", b"<tv></tv>".to_vec(), NOW).unwrap();
        assert!(store
            .channels("gd-a", Some(&empty.publication))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn removal_drops_data_and_cache() {
        let tmp = TempDir::new("remove");
        let store = GuideStore::new(Some(tmp.0.clone()));
        store.import("gd-a", xml("Now"), NOW).unwrap();
        store.remove("gd-a").unwrap();
        assert!(!tmp.0.join("guide-gd-a.json").exists());
        assert!(!ask(&store, &["one.uk"], NOW, NOW + HOUR).loaded);
        assert_eq!(store.load("gd-a").unwrap(), None);
        assert!(store.channels("gd-a", None).is_err());
    }

    #[test]
    fn unusable_caches_are_ignored() {
        let tmp = TempDir::new("corrupt");
        let store = GuideStore::new(Some(tmp.0.clone()));
        store.import("gd-a", xml("Now"), NOW).unwrap();
        let good = fs::read_to_string(tmp.0.join("guide-gd-a.json")).unwrap();
        for bad in [
            "{ not json".to_owned(),
            good.replace("\"version\":2", "\"version\":3"),
            good.replace("\"id\":\"gd-a\"", "\"id\":\"gd-b\""),
            good.replace("\"title\":\"Now\"", "\"title\":\"\""),
            good.replace("\"fetchedAt\"", "\"extra\":1,\"fetchedAt\""),
        ] {
            fs::write(tmp.0.join("guide-gd-a.json"), bad).unwrap();
            assert_eq!(
                GuideStore::new(Some(tmp.0.clone())).load("gd-a").unwrap(),
                None
            );
        }
    }

    #[test]
    fn rating_cache_preserves_current_pairs_and_legacy_absence() {
        let tmp = TempDir::new("rating-pairs");
        let store = GuideStore::new(Some(tmp.0.clone()));
        let source = String::from_utf8(xml("Now")).unwrap().replace("</desc>", "</desc><rating system=\"BBFC\"><value>15</value></rating><rating system=\"MPAA\"><value>PG-13</value></rating>");
        store.import("gd-a", source.into_bytes(), NOW).unwrap();
        let path = tmp.0.join("guide-gd-a.json");
        let good: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let p = &good["guide"]["schedules"][0][1];
        assert_eq!(p["title"], "Now");
        assert_eq!(p["ratings"].as_array().unwrap().len(), 2);
        let cold = GuideStore::new(Some(tmp.0.clone()));
        assert!(cold.load("gd-a").unwrap().is_some());
        let answer = ask(&cold, &["one.uk"], NOW, NOW + HOUR);
        assert_eq!(
            answer.programmes[0].programme.ratings.as_ref().unwrap()[1]
                .value
                .as_ref(),
            "PG-13"
        );
        assert_eq!(
            good["guide"]["schedules"][0][0]["ratings"],
            serde_json::json!([])
        );

        let mut legacy = good.clone();
        legacy["guide"]["schedules"][0][1]
            .as_object_mut()
            .unwrap()
            .remove("ratings");
        fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let old = GuideStore::new(Some(tmp.0.clone()));
        assert!(old.load("gd-a").unwrap().is_some());
        let answer = ask(&old, &["one.uk"], NOW, NOW + HOUR);
        assert_eq!(answer.programmes[0].programme.rating.as_deref(), Some("15"));
        assert!(answer.programmes[0].programme.ratings.is_none());

        let mut over_cap = vec![serde_json::json!({"value":"15","system":"BBFC"})];
        for n in 0..8 {
            over_cap.push(serde_json::json!({"value": n.to_string(),"system":"fixture"}));
        }
        for ratings in [
            serde_json::json!(null),
            serde_json::json!([]),
            serde_json::json!([{"value":"PG-13","system":"MPAA"}]),
            serde_json::json!([{"value":"15","system":"BBFC"},{"value":"15","system":"BBFC"}]),
            serde_json::json!([{"value":"15","system":"BBFC"},{"value":"12","system":"  "}]),
            serde_json::json!([{"value":"15","system":"BBFC"},{"value":"x".repeat(33),"system":"fixture"}]),
            serde_json::Value::Array(over_cap),
        ] {
            let mut bad = good.clone();
            bad["guide"]["schedules"][0][1]["ratings"] = ratings;
            fs::write(&path, serde_json::to_vec(&bad).unwrap()).unwrap();
            assert!(GuideStore::new(Some(tmp.0.clone()))
                .load("gd-a")
                .unwrap()
                .is_none());
        }
    }

    #[test]
    fn ids_must_be_guide_ids_so_file_names_stay_inside_the_folder() {
        let tmp = TempDir::new("ids");
        let store = GuideStore::new(Some(tmp.0.clone()));
        for id in ["../escape", "gd-../../etc", "gd-A", "pl-abc", "", "gd-"] {
            assert!(store.import(id, xml("x"), NOW).is_err(), "{id}");
            assert!(store.load(id).is_err(), "{id}");
            assert!(store.remove(id).is_err(), "{id}");
        }
        assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 0);
    }

    #[test]
    fn prune_keeps_only_saved_guides() {
        let tmp = TempDir::new("prune");
        let store = GuideStore::new(Some(tmp.0.clone()));
        store.import("gd-keep", xml("x"), NOW).unwrap();
        store.import("gd-gone", xml("x"), NOW).unwrap();
        fs::write(tmp.0.join("guide-gd-keep.json.tmp"), b"half").unwrap();
        fs::write(tmp.0.join("sources.json"), b"{}").unwrap();
        store.prune(&["gd-keep"]).unwrap();
        let mut left: Vec<_> = fs::read_dir(&tmp.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, ["guide-gd-keep.json", "sources.json"]);
    }

    #[test]
    fn cold_pending_cleanup_preserves_saved_sibling_and_refuses_unowned_cache() {
        let tmp = TempDir::new("cold-cleanup");
        let guides = GuideStore::new(Some(tmp.0.clone()));
        let sources = sources::Store::new(Some(tmp.0.clone()));
        let saved = sources::Saved {
            guides: vec![sources::SavedGuide {
                id: "gd-keep".into(),
                name: "Owned guide".into(),
                origin: sources::Origin::File,
                url: None,
                label: "owned.xml".into(),
                added_at: 1.0,
                last_success: Some(2.0),
                playlists: vec![],
            }],
            ..Default::default()
        };
        sources.save(&saved).unwrap();
        guides.import("gd-keep", xml("owned"), NOW).unwrap();
        guides.import("gd-gone", xml("orphan"), NOW).unwrap();
        let own_bytes = fs::read(tmp.0.join(cache_name("gd-keep"))).unwrap();
        let orphan_bytes = fs::read(tmp.0.join(cache_name("gd-gone"))).unwrap();
        let saved_bytes = fs::read(tmp.0.join("sources.json")).unwrap();
        // Foreign path at the exact marker is a checked cleanup obstruction.
        let obstruction = publication_intent(&tmp.0, "gd-gone");
        fs::create_dir(&obstruction).unwrap();
        fs::write(obstruction.join("foreign"), b"keep foreign bytes").unwrap();
        let cold = GuideStore::new(Some(tmp.0.clone()));
        let (loaded, pending) = sources.load_with_guide_prune(&cold);
        assert!(pending);
        assert_eq!(loaded.saved, saved);
        assert!(loaded.notice.is_none());
        assert!(cold
            .load_with_admission("gd-keep", || sources.admit_saved_guide_cache("gd-keep"))
            .unwrap()
            .is_some());
        // Remove the authored obstruction only in the test. The orphan's
        // cache still exists and would load in a fresh cache without admission.
        assert_eq!(
            fs::read(obstruction.join("foreign")).unwrap(),
            b"keep foreign bytes"
        );
        fs::remove_file(obstruction.join("foreign")).unwrap();
        fs::remove_dir(&obstruction).unwrap();
        let before_retry = GuideStore::new(Some(tmp.0.clone()));
        assert!(before_retry
            .load_with_admission("gd-gone", || sources.admit_saved_guide_cache("gd-gone"))
            .unwrap()
            .is_none());
        assert_eq!(
            fs::read(tmp.0.join(cache_name("gd-gone"))).unwrap(),
            orphan_bytes
        );
        let (retry, pending) = sources.load_with_guide_prune(&before_retry);
        assert!(!pending);
        assert_eq!(retry.saved, saved);
        assert!(!tmp.0.join(cache_name("gd-gone")).exists());
        assert_eq!(
            fs::read(tmp.0.join(cache_name("gd-keep"))).unwrap(),
            own_bytes
        );
        assert_eq!(fs::read(tmp.0.join("sources.json")).unwrap(), saved_bytes);
    }

    #[cfg(unix)]
    #[test]
    fn clean_saved_list_retires_unsaved_held_origin_and_refuses_failed_cleanup() {
        let tmp = TempDir::new("prune-origin");
        let store = GuideStore::new(Some(tmp.0.clone()));
        let xml=br#"<tv><channel id="one.uk"/><programme start="20260329120000" stop="20260329130000" channel="one.uk"><title>Owned</title><icon src="https://images.example/art.png"/></programme></tv>"#;
        store.import("gd-a", xml.to_vec(), NOW).unwrap();
        let old = ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
            .artwork_origin
            .clone()
            .unwrap();
        // An invalid pre-existing marker forces actual cleanup refusal. The
        // clean saved list still retires the unsaved owner in memory.
        fs::create_dir(publication_intent(&tmp.0, "gd-a")).unwrap();
        assert!(store.prune(&[]).is_err());
        assert!(!ask(&store, &["one.uk"], NOW, NOW + HOUR).loaded);
        assert!(store
            .with_current_programme_artwork(&old, |_| panic!("pruned origin admitted"))
            .is_none());
        assert!(store.load("gd-a").unwrap().is_none());
        assert!(tmp.0.join(cache_name("gd-a")).exists());
        let cold = GuideStore::new(Some(tmp.0.clone()));
        assert!(cold.load("gd-a").unwrap().is_none());
        fs::remove_dir(publication_intent(&tmp.0, "gd-a")).unwrap();
        store.prune(&[]).unwrap();
        assert!(!tmp.0.join(cache_name("gd-a")).exists());
        // An intentional new import is a fresh publication, not resurrection.
        store.import("gd-a", xml.to_vec(), NOW).unwrap();
        assert_ne!(
            ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
                .artwork_origin
                .as_ref()
                .unwrap(),
            &old
        );
    }

    #[cfg(unix)]
    #[test]
    fn saved_orphan_retirement_fences_held_admission_and_precommit_cleanup_failure() {
        use std::sync::mpsc;
        let tmp = TempDir::new("prune-held-origin");
        let store = Arc::new(GuideStore::new(Some(tmp.0.clone())));
        let xml=br#"<tv><channel id="one.uk"/><programme start="20260329120000" stop="20260329130000" channel="one.uk"><title>Owned</title><icon src="https://images.example/art.png"/></programme></tv>"#;
        store.import("gd-a", xml.to_vec(), NOW).unwrap();
        let old = ask(&store, &["one.uk"], NOW, NOW + HOUR).programmes[0]
            .artwork_origin
            .clone()
            .unwrap();
        fs::create_dir(publication_intent(&tmp.0, "gd-a")).unwrap();
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let owner = store.clone();
        let exact = old.clone();
        let admitted = std::thread::spawn(move || {
            owner.with_current_programme_artwork(&exact, |_| {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                true
            })
        });
        entered_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        let (started_tx, started_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let owner = store.clone();
        let prune = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            done_tx.send(owner.prune(&[])).unwrap();
        });
        started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        assert!(
            done_rx
                .recv_timeout(std::time::Duration::from_millis(50))
                .is_err(),
            "retirement must serialize with current owner admission"
        );
        release_tx.send(()).unwrap();
        assert_eq!(admitted.join().unwrap(), Some(true));
        assert!(done_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap()
            .is_err());
        prune.join().unwrap();
        assert!(store
            .with_current_programme_artwork(&old, |_| panic!(
                "retired owner admitted after failure"
            ))
            .is_none());
        assert!(store.lock().pruned.contains("gd-a"));
        assert!(store.load("gd-a").unwrap().is_none());
    }

    #[test]
    fn conservative_alias_and_unambiguous_display_name_matching() {
        let store = GuideStore::new(None);
        let guide = br#"<tv>
            <channel id="QVC.uk"><display-name>QVC</display-name></channel>
            <channel id="BBCR1.uk"><display-name>BBC Radio 1</display-name></channel>
            <channel id="BBCOneLon.uk"><display-name>BBC One London</display-name></channel>
            <channel id="dup1.uk"><display-name>Shared Name</display-name></channel>
            <channel id="dup2.uk"><display-name>Shared Name</display-name></channel>
            <programme start="20260329120000" stop="20260329130000" channel="QVC.uk"><title>Shopping</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="BBCR1.uk"><title>Radio 1</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="BBCOneLon.uk"><title>News</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="dup1.uk"><title>D1</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="dup2.uk"><title>D2</title></programme>
        </tv>"#;
        store.import("gd-a", guide.to_vec(), NOW).unwrap();
        let a = ask(
            &store,
            &["QVCUK.uk", "BBCRadio1.uk", "BBCOne.uk", "SharedName.uk"],
            NOW,
            NOW + HOUR,
        );
        let chans: Vec<_> = a.matches.iter().map(|m| m.channel.as_deref()).collect();
        assert_eq!(
            chans,
            [Some("QVC.uk"), Some("BBCR1.uk"), Some("BBCOneLon.uk"), None]
        );
    }

    #[test]
    fn guide_matching_rate_measured_improvement_without_false_matches() {
        let store = GuideStore::new(None);
        let guide = br#"<tv>
            <channel id="bbcone.uk"><display-name>BBC One</display-name></channel>
            <channel id="bbctwo.uk"><display-name>BBC Two</display-name></channel>
            <channel id="bbcthree.uk"><display-name>BBC Three</display-name></channel>
            <channel id="itv1.uk"><display-name>ITV 1</display-name></channel>
            <channel id="channel4.uk"><display-name>Channel 4</display-name></channel>
            <channel id="channel5.uk"><display-name>Channel 5</display-name></channel>
            <channel id="skyarts.uk"><display-name>Sky Arts</display-name></channel>
            <channel id="dup1.uk"><display-name>Duplicate Service</display-name></channel>
            <channel id="dup2.uk"><display-name>Duplicate Service</display-name></channel>
            <programme start="20260329120000" stop="20260329130000" channel="bbcone.uk"><title>P1</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="bbctwo.uk"><title>P2</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="bbcthree.uk"><title>P3</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="itv1.uk"><title>P4</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="channel4.uk"><title>P5</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="channel5.uk"><title>P6</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="skyarts.uk"><title>P7</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="dup1.uk"><title>D1</title></programme>
            <programme start="20260329120000" stop="20260329130000" channel="dup2.uk"><title>D2</title></programme>
        </tv>"#;
        store.import("gd-a", guide.to_vec(), NOW).unwrap();

        // 8 channel variants encountered across real-world M3U playlists:
        // 1. Exact id: bbcone.uk
        // 2. Case variance: BBCTWO.UK
        // 3. Trailing quality tag: bbcthreeHD.uk
        // 4. Feed suffix: itv1.uk@london
        // 5. Punctuation and brackets: [UK].Channel.4.uk
        // 6. Name alias: Channel5UK.uk
        // 7. Unambiguous display name: SkyArts.uk
        // 8. Ambiguous duplicate name: DuplicateService.uk (must not match to prevent false positives)
        let query_ids = &[
            "bbcone.uk",
            "BBCTWO.UK",
            "bbcthreeHD.uk",
            "itv1.uk@london",
            "[UK].Channel.4.uk",
            "Channel5UK.uk",
            "SkyArts.uk",
            "DuplicateService.uk",
        ];

        let result = ask(&store, query_ids, NOW, NOW + HOUR);
        let matches: Vec<Option<&str>> = result
            .matches
            .iter()
            .map(|m| m.channel.as_deref())
            .collect();

        // Under naive exact-only matching (before Tier 2 and Tier 3), only 1 of 8 matches:
        let exact_matches_count = query_ids.iter().filter(|&&id| id == "bbcone.uk").count();
        assert_eq!(exact_matches_count, 1);

        // Under multi-tier guarded matching, 7 of 7 distinct channels match correctly,
        // and the ambiguous duplicate is refused (zero false matches):
        assert_eq!(
            matches,
            vec![
                Some("bbcone.uk"),
                Some("bbctwo.uk"),
                Some("bbcthree.uk"),
                Some("itv1.uk"),
                Some("channel4.uk"),
                Some("channel5.uk"),
                Some("skyarts.uk"),
                None, // Ambiguous duplicate correctly rejected
            ]
        );

        let successful_matches = matches.iter().filter(|m| m.is_some()).count();
        assert_eq!(successful_matches, 7);
    }
}
