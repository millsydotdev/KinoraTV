//! Local media library and real storage management.
//!
//! Provides Plex-style local Movies and TV Shows library management,
//! recursive file scanning, metadata and artwork extraction from folder
//! structures, incremental indexing, and real storage capacity measurements.
//!
//! Strict invariants:
//! - Never modifies, renames, or deletes original media files on disk.
//! - Restricts scanning exclusively to roots explicitly configured by the user.
//! - Canonicalises paths to prevent directory traversal outside library roots.
//! - Cross-platform storage metrics for Linux, macOS, and Windows.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::ingest::{ErrorCode, IngestError};

#[path = "local_audio.rs"]
mod local_audio;

/// Bounded, ordered preflight receipts for the local media backup wizard.
pub(crate) fn check_local_paths_exist(paths: Vec<String>) -> Vec<bool> {
    paths
        .into_iter()
        .take(64)
        .map(|path| {
            let trimmed = path.trim();
            !trimmed.is_empty()
                && trimmed.len() <= 1024
                && existing_media_directory(Path::new(trimmed)).is_ok()
        })
        .collect()
}

/// Shared native acceptance policy for a user-selected local media root.
/// Follow canonical paths as save_library already does, then require a directory.
fn existing_media_directory(path: &Path) -> Result<PathBuf, IngestError> {
    let canonical = path
        .canonicalize()
        .map_err(|_| IngestError::new(ErrorCode::Storage, "Media folder is unavailable."))?;
    if !canonical.is_dir() {
        return Err(IngestError::new(
            ErrorCode::Storage,
            "Media folder must be a directory.",
        ));
    }
    Ok(canonical)
}

const SUPPORTED_VIDEO_EXTENSIONS: &[&str] = &[
    "mkv", "mp4", "m4v", "mov", "avi", "webm", "ts", "wmv", "mpg", "mpeg",
];

const POSTER_NAMES: &[&str] = &[
    "poster.jpg",
    "poster.png",
    "cover.jpg",
    "cover.png",
    "folder.jpg",
    "folder.png",
];

const STILL_NAMES: &[&str] = &["still.jpg", "thumb.jpg"];

const BACKDROP_NAMES: &[&str] = &[
    "backdrop.jpg",
    "backdrop.png",
    "fanart.jpg",
    "fanart.png",
    "background.jpg",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LocalMediaType {
    Movies,
    Tv,
    Music,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalLibrary {
    pub id: String,
    pub name: String,
    pub media_type: LocalMediaType,
    pub folders: Vec<String>,
    pub last_scanned_at: Option<i64>,
    pub auto_scan: bool,
    pub scan_interval_hours: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSubtitleTrack {
    pub id: String,
    pub label: String,
    pub lang: Option<String>,
    pub format: String,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMovie {
    pub id: String,
    pub library_id: String,
    pub file_path: String,
    pub title: String,
    pub year: Option<u32>,
    pub edition: Option<String>,
    pub resolution: Option<String>,
    pub container: String,
    pub file_size_bytes: u64,
    pub duration_secs: Option<u64>,
    pub art_path: Option<String>,
    pub backdrop_path: Option<String>,
    pub discovered_at: i64,
    pub modified_at: i64,
    #[serde(default)]
    pub subtitles: Vec<LocalSubtitleTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEpisode {
    pub id: String,
    pub series_id: String,
    pub file_path: String,
    pub season_number: u32,
    pub episode_number: u32,
    pub title: Option<String>,
    pub file_size_bytes: u64,
    pub duration_secs: Option<u64>,
    pub art_path: Option<String>,
    pub resolution: Option<String>,
    pub container: String,
    #[serde(default)]
    pub subtitles: Vec<LocalSubtitleTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSeason {
    pub season_number: u32,
    pub episodes: Vec<LocalEpisode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSeries {
    pub id: String,
    pub library_id: String,
    pub folder_path: String,
    pub title: String,
    pub year: Option<u32>,
    pub art_path: Option<String>,
    pub backdrop_path: Option<String>,
    pub seasons: Vec<LocalSeason>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMusicTrack {
    pub id: String,
    pub library_id: String,
    pub file_path: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub track_number: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disc_number: Option<u32>,
    pub file_size_bytes: u64,
    pub duration_secs: u64,
    #[serde(default = "legacy_music_format")]
    pub format: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embedded_cover_sha256: Option<String>,
}

fn legacy_music_format() -> String {
    "wav".into()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMediaCatalogue {
    pub movies: Vec<LocalMovie>,
    pub series: Vec<LocalSeries>,
    #[serde(default)]
    pub music: Vec<LocalMusicTrack>,
    pub total_media_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalScanResult {
    pub library_id: String,
    pub items_indexed: usize,
    pub items_removed: usize,
    pub errors: Vec<String>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageVolumeInfo {
    pub id: String,
    pub mount_point: String,
    pub label: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub used_bytes: u64,
    pub percent_used: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageVolumesSummary {
    pub volumes: Vec<StorageVolumeInfo>,
    pub total_disk_bytes: u64,
    pub available_disk_bytes: u64,
    pub used_disk_bytes: u64,
    pub percent_used: f64,
    pub media_indexed_bytes: u64,
    pub media_item_count: usize,
}

#[derive(Debug, Clone)]
pub struct LocalMediaReply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

#[cfg(feature = "desktop")]
pub fn into_response(reply: LocalMediaReply) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder().status(reply.status);
    for (name, val) in reply.headers {
        builder = builder.header(name, val);
    }
    builder.body(reply.body).unwrap_or_default()
}

/// Lightweight folder signature used for real-time change detection.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderFingerprint {
    pub file_count: usize,
    pub total_bytes: u64,
    pub latest_mtime: u64,
    pub path_hash: u64,
}

fn hash_str(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h = (h ^ (b as u64)).wrapping_mul(0x100000001b3);
    }
    h
}

/// Recursively computes a directory fingerprint based on metadata and entries.
pub fn compute_folder_fingerprint(root: &Path, depth: usize) -> FolderFingerprint {
    if depth > 10 || !root.exists() {
        return FolderFingerprint::default();
    }
    let mut fp = FolderFingerprint::default();
    if let Ok(m) = root.metadata() {
        if let Ok(modified) = m.modified() {
            if let Ok(dur) = modified.duration_since(UNIX_EPOCH) {
                fp.latest_mtime = dur.as_secs();
            }
        }
    }
    let entries = match fs::read_dir(root) {
        Ok(e) => e,
        Err(_) => return fp,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Ok(m) = entry.metadata() {
                fp.file_count += 1;
                fp.total_bytes += m.len();
                if let Ok(mod_time) = m.modified() {
                    if let Ok(dur) = mod_time.duration_since(UNIX_EPOCH) {
                        fp.latest_mtime = fp.latest_mtime.max(dur.as_secs());
                    }
                }
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    fp.path_hash = fp.path_hash.wrapping_add(hash_str(name));
                }
            }
        } else if path.is_dir() {
            let sub_fp = compute_folder_fingerprint(&path, depth + 1);
            fp.file_count += sub_fp.file_count;
            fp.total_bytes += sub_fp.total_bytes;
            fp.latest_mtime = fp.latest_mtime.max(sub_fp.latest_mtime);
            fp.path_hash = fp.path_hash.wrapping_add(sub_fp.path_hash);
        }
    }
    fp
}

const LOCAL_LIBRARIES_FILE: &str = "local_libraries.json";
const LOCAL_MUSIC_LIBRARIES_FILE: &str = "local_music_libraries.json";
const LOCAL_CATALOGUE_FILE: &str = "local_catalogue.json";
const LOCAL_TRANSACTION_FILE: &str = "local_media_transaction.json";
const LOCAL_TRANSACTION_VERSION: u8 = 1;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalTransactionEntry {
    name: String,
    // Existing files are UTF-8 JSON. Preserve exact bytes, including whitespace.
    // None means the file did not exist before this attempt.
    previous: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct LocalTransaction {
    version: u8,
    entries: Vec<LocalTransactionEntry>,
}

fn local_storage_error(message: &'static str) -> IngestError {
    IngestError::new(ErrorCode::Storage, message)
}

fn local_io_error() -> std::io::Error {
    std::io::Error::other("Could not verify local media storage transaction.")
}

fn local_transaction_target(name: &str) -> bool {
    matches!(
        name,
        LOCAL_LIBRARIES_FILE | LOCAL_MUSIC_LIBRARIES_FILE | LOCAL_CATALOGUE_FILE
    )
}

fn local_read_regular(path: &Path) -> std::io::Result<Option<String>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => {
            fs::read_to_string(path).map(Some)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err(local_io_error()),
    }
}

fn local_remove_regular(path: &Path) -> std::io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => fs::remove_file(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err(local_io_error()),
    }
}

fn local_write_new(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    let result = crate::sources::private(path, 0o600)
        .and_then(|_| file.write_all(contents))
        .and_then(|_| file.sync_all());
    drop(file);
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}

fn local_sync_directory(dir: &Path) {
    // Match the existing native atomic writer's best-effort directory sync.
    // File contents are synced before rename; this is not a power-loss guarantee.
    #[cfg(unix)]
    if let Ok(file) = fs::File::open(dir) {
        let _ = file.sync_all();
    }
    #[cfg(not(unix))]
    let _ = dir;
}

fn local_stage_name(name: &str) -> String {
    format!("{name}.tmp")
}
fn local_recovery_name(name: &str) -> String {
    format!("{name}.recovery.tmp")
}

fn local_no_pending_transaction(dir: &Path) -> std::io::Result<()> {
    for name in [
        LOCAL_TRANSACTION_FILE,
        LOCAL_LIBRARIES_FILE,
        LOCAL_MUSIC_LIBRARIES_FILE,
        LOCAL_CATALOGUE_FILE,
    ] {
        for path in [
            dir.join(local_stage_name(name)),
            dir.join(local_recovery_name(name)),
        ] {
            match fs::symlink_metadata(path) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                _ => return Err(local_io_error()),
            }
        }
    }
    match fs::symlink_metadata(dir.join(LOCAL_TRANSACTION_FILE)) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err(local_io_error()),
    }
}

// Validate the whole prospective pre-transaction snapshot, not merely the
// marker's filenames. A corrupt marker must never overwrite a good target.
fn validate_local_snapshot(dir: &Path, prior: Option<&LocalTransaction>) -> std::io::Result<()> {
    let snapshot = |name: &str| -> std::io::Result<Option<String>> {
        if let Some(entry) =
            prior.and_then(|journal| journal.entries.iter().find(|entry| entry.name == name))
        {
            return Ok(entry.previous.clone());
        }
        local_read_regular(&dir.join(name))
    };
    let mut ids = HashSet::new();
    for (name, music) in [
        (LOCAL_LIBRARIES_FILE, false),
        (LOCAL_MUSIC_LIBRARIES_FILE, true),
    ] {
        let Some(raw) = snapshot(name)? else {
            continue;
        };
        let libraries: Vec<LocalLibrary> =
            serde_json::from_str(&raw).map_err(std::io::Error::other)?;
        for library in libraries {
            if library.id.trim().is_empty()
                || library.name.trim().is_empty()
                || library.folders.is_empty()
                || library
                    .folders
                    .iter()
                    .any(|folder| folder.trim().is_empty())
                || (library.media_type == LocalMediaType::Music) != music
                || !ids.insert(library.id.clone())
            {
                return Err(local_io_error());
            }
        }
    }
    if let Some(raw) = snapshot(LOCAL_CATALOGUE_FILE)? {
        let _: LocalMediaCatalogue = serde_json::from_str(&raw).map_err(std::io::Error::other)?;
    }
    Ok(())
}

// Before the journal is installed, no final target is renamed. On startup,
// with no marker and valid final files, remove only exact, regular staging
// names used by this single-engine transaction. Do not touch obstructing
// directories, links, unrelated files, or a possible interrupted recovery.
fn cleanup_local_orphan_stages(dir: &Path) -> std::io::Result<()> {
    match fs::symlink_metadata(dir.join(LOCAL_TRANSACTION_FILE)) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        _ => return Err(local_io_error()),
    }
    let mut stages = Vec::new();
    for name in [
        LOCAL_TRANSACTION_FILE,
        LOCAL_LIBRARIES_FILE,
        LOCAL_MUSIC_LIBRARIES_FILE,
        LOCAL_CATALOGUE_FILE,
    ] {
        match fs::symlink_metadata(dir.join(local_recovery_name(name))) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            _ => return Err(local_io_error()),
        }
        let stage = dir.join(local_stage_name(name));
        match fs::symlink_metadata(&stage) {
            Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => stages.push(stage),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            _ => return Err(local_io_error()),
        }
    }
    if stages.is_empty() {
        return Ok(());
    }
    validate_local_snapshot(dir, None)?;
    // Startup cleanup is a single-engine operation, not a cross-process lease.
    // Recheck marker presence immediately before cleanup, without claiming
    // this closes an independently running process's race.
    match fs::symlink_metadata(dir.join(LOCAL_TRANSACTION_FILE)) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        _ => return Err(local_io_error()),
    }
    for stage in stages {
        local_remove_regular(&stage)?;
    }
    local_sync_directory(dir);
    Ok(())
}

// Publish the already-synced exclusive stage without replacing a journal
// from another engine. Same-directory hard-link is atomic/no-replace on
// supported filesystems; unsupported filesystems fail before target writes.
fn install_local_journal(stage: &Path, marker: &Path) -> std::io::Result<()> {
    fs::hard_link(stage, marker)
}

// Roll back an interrupted multi-file publication. A marker is removed only
// after every prior file is restored. If recovery is refused, leave the marker
// and every remaining artifact for a later retry; do not admit a mixed snapshot.
fn recover_local_transaction(dir: &Path) -> std::io::Result<bool> {
    let marker = dir.join(LOCAL_TRANSACTION_FILE);
    let Some(raw) = local_read_regular(&marker)? else {
        return Ok(false);
    };
    let transaction: LocalTransaction =
        serde_json::from_str(&raw).map_err(std::io::Error::other)?;
    let mut names = HashSet::new();
    if transaction.version != LOCAL_TRANSACTION_VERSION
        || transaction.entries.is_empty()
        || transaction.entries.len() > 3
        || !transaction
            .entries
            .iter()
            .all(|entry| local_transaction_target(&entry.name) && names.insert(entry.name.as_str()))
    {
        return Err(local_io_error());
    }
    validate_local_snapshot(dir, Some(&transaction))?;
    for entry in &transaction.entries {
        let target = dir.join(&entry.name);
        let recovery = dir.join(local_recovery_name(&entry.name));
        local_remove_regular(&recovery)?;
        if let Some(previous) = &entry.previous {
            local_write_new(&recovery, previous.as_bytes())?;
            fs::rename(&recovery, &target)?;
        } else {
            local_remove_regular(&target)?;
        }
    }
    for entry in &transaction.entries {
        local_remove_regular(&dir.join(local_stage_name(&entry.name)))?;
    }
    local_remove_regular(&dir.join(local_stage_name(LOCAL_TRANSACTION_FILE)))?;
    local_sync_directory(dir);
    fs::remove_file(marker)?;
    local_sync_directory(dir);
    Ok(true)
}

#[derive(Debug, PartialEq, Eq)]
enum LocalCommitFailure {
    Unchanged,
    RecoveryRequired,
}

// Stage every output before publishing any one. The journal is the rollback
// authority until all renames finish and the marker is removed. Test injection
// changes only the commit rename operation, never production configuration.
fn commit_local_transaction_with(
    dir: &Path,
    updates: &[(&str, String)],
    mut rename: impl FnMut(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), LocalCommitFailure> {
    if updates.is_empty() {
        return Ok(());
    }
    if fs::create_dir_all(dir).is_err()
        || crate::sources::private(dir, 0o700).is_err()
        || local_no_pending_transaction(dir).is_err()
        || validate_local_snapshot(dir, None).is_err()
    {
        return Err(LocalCommitFailure::Unchanged);
    }
    let mut entries = Vec::new();
    let mut staged = Vec::new();
    let mut published_marker = false;
    let prepare = (|| -> std::io::Result<()> {
        let mut names = HashSet::new();
        for (name, contents) in updates {
            if !local_transaction_target(name) || !names.insert(*name) {
                return Err(local_io_error());
            }
            let previous = local_read_regular(&dir.join(name))?;
            let stage = dir.join(local_stage_name(name));
            local_write_new(&stage, contents.as_bytes())?;
            staged.push(stage);
            entries.push(LocalTransactionEntry {
                name: (*name).to_owned(),
                previous,
            });
        }
        let journal = LocalTransaction {
            version: LOCAL_TRANSACTION_VERSION,
            entries,
        };
        let journal_bytes = serde_json::to_vec(&journal).map_err(std::io::Error::other)?;
        let journal_stage = dir.join(local_stage_name(LOCAL_TRANSACTION_FILE));
        local_write_new(&journal_stage, &journal_bytes)?;
        staged.push(journal_stage.clone());
        install_local_journal(&journal_stage, &dir.join(LOCAL_TRANSACTION_FILE))?;
        published_marker = true;
        local_sync_directory(dir);
        local_remove_regular(&journal_stage)?;
        local_sync_directory(dir);
        Ok(())
    })();
    if prepare.is_err() {
        if published_marker {
            return Err(match recover_local_transaction(dir) {
                Ok(true) => LocalCommitFailure::Unchanged,
                _ => LocalCommitFailure::RecoveryRequired,
            });
        }
        // Only remove files this attempt successfully created; never delete a
        // preexisting obstructing path. No final target has been committed.
        for stage in staged {
            let _ = local_remove_regular(&stage);
        }
        return Err(LocalCommitFailure::Unchanged);
    }
    let committed = (|| -> std::io::Result<()> {
        for (name, _) in updates {
            rename(&dir.join(local_stage_name(name)), &dir.join(name))?;
        }
        local_sync_directory(dir);
        fs::remove_file(dir.join(LOCAL_TRANSACTION_FILE))?;
        local_sync_directory(dir);
        Ok(())
    })();
    if committed.is_err() {
        return Err(match recover_local_transaction(dir) {
            Ok(true) => LocalCommitFailure::Unchanged,
            _ => LocalCommitFailure::RecoveryRequired,
        });
    }
    Ok(())
}

#[derive(Clone)]
pub struct LocalMediaEngine {
    dir: Option<PathBuf>,
    // Serializes all definition/index mutations and authoritative snapshots.
    // False means a failed recovery has left the durable state unknown.
    mutation_known: Arc<Mutex<bool>>,
    libraries: Arc<Mutex<Vec<LocalLibrary>>>,
    catalogue: Arc<Mutex<LocalMediaCatalogue>>,
    fingerprints: Arc<Mutex<HashMap<String, FolderFingerprint>>>,
}

impl LocalMediaEngine {
    pub fn new(app_data_dir: Option<PathBuf>) -> Self {
        let dir = app_data_dir.map(|p| p.join("sources"));
        let mut engine = Self {
            dir,
            mutation_known: Arc::new(Mutex::new(true)),
            libraries: Arc::new(Mutex::new(Vec::new())),
            catalogue: Arc::new(Mutex::new(LocalMediaCatalogue::default())),
            fingerprints: Arc::new(Mutex::new(HashMap::new())),
        };
        engine.load();
        engine
    }

    fn load(&mut self) {
        if let Some(ref d) = self.dir {
            match recover_local_transaction(d) {
                Err(_) => {
                    *self
                        .mutation_known
                        .lock()
                        .unwrap_or_else(|p| p.into_inner()) = false;
                    return;
                }
                Ok(false) if cleanup_local_orphan_stages(d).is_err() => {
                    *self
                        .mutation_known
                        .lock()
                        .unwrap_or_else(|p| p.into_inner()) = false;
                    // No marker and no final write by this transaction. If the
                    // final snapshot is verified, retain its read-only display
                    // despite an unsafe staging obstruction. Never call it a
                    // durable backup receipt or allow mutations in this session.
                    if validate_local_snapshot(d, None).is_err() {
                        return;
                    }
                }
                _ => {}
            }
            let lib_file = d.join(LOCAL_LIBRARIES_FILE);
            if let Ok(content) = fs::read_to_string(&lib_file) {
                if let Ok(libs) = serde_json::from_str::<Vec<LocalLibrary>>(&content) {
                    *self.libraries.lock().unwrap_or_else(|p| p.into_inner()) = libs;
                }
            }

            // Keep the new kind outside the legacy list: older versions can still read film/TV folders.
            if let Ok(content) = fs::read_to_string(d.join("local_music_libraries.json")) {
                if let Ok(music) = serde_json::from_str::<Vec<LocalLibrary>>(&content) {
                    let mut libraries = self.libraries.lock().unwrap_or_else(|p| p.into_inner());
                    let mut ids: HashSet<String> =
                        libraries.iter().map(|entry| entry.id.clone()).collect();
                    libraries.extend(music.into_iter().filter(|entry| {
                        entry.media_type == LocalMediaType::Music && ids.insert(entry.id.clone())
                    }));
                }
            }

            let cat_file = d.join("local_catalogue.json");
            if let Ok(content) = fs::read_to_string(&cat_file) {
                if let Ok(cat) = serde_json::from_str::<LocalMediaCatalogue>(&content) {
                    *self.catalogue.lock().unwrap_or_else(|p| p.into_inner()) = cat;
                }
            }
        }
    }

    fn commit_media_state(
        &self,
        known: &mut bool,
        libraries: Vec<LocalLibrary>,
        catalogue: Option<LocalMediaCatalogue>,
    ) -> Result<(), IngestError> {
        if !*known {
            return Err(local_storage_error(
                "Local media storage recovery is required before changes can be saved.",
            ));
        }
        if let Some(dir) = self.dir.as_ref() {
            // Do not overwrite a corrupt, partial or externally changed prior
            // snapshot. A genuinely missing initial file is supported.
            self.backup_libraries_unlocked()?;
            let (music, legacy): (Vec<_>, Vec<_>) = libraries
                .iter()
                .partition(|library| library.media_type == LocalMediaType::Music);
            let serialize = |data: &Vec<&LocalLibrary>| {
                serde_json::to_string_pretty(data).map_err(|_| {
                    local_storage_error("Could not serialise local folder definitions.")
                })
            };
            let mut updates = vec![(LOCAL_LIBRARIES_FILE, serialize(&legacy)?)];
            if !music.is_empty() || dir.join(LOCAL_MUSIC_LIBRARIES_FILE).exists() {
                updates.push((LOCAL_MUSIC_LIBRARIES_FILE, serialize(&music)?));
            }
            if let Some(ref next) = catalogue {
                let prior = local_read_regular(&dir.join(LOCAL_CATALOGUE_FILE)).map_err(|_| {
                    local_storage_error("Could not verify the current local media index.")
                })?;
                let previous: LocalMediaCatalogue = match prior {
                    Some(raw) => serde_json::from_str(&raw).map_err(|_| {
                        local_storage_error("Could not verify the current local media index.")
                    })?,
                    None => LocalMediaCatalogue::default(),
                };
                let compare_error =
                    || local_storage_error("Could not verify the current local media index.");
                if serde_json::to_value(previous).map_err(|_| compare_error())?
                    != serde_json::to_value(self.get_catalogue()).map_err(|_| compare_error())?
                {
                    return Err(local_storage_error(
                        "The local media index changed before it could be saved.",
                    ));
                }
                let bytes = serde_json::to_string_pretty(next).map_err(|_| {
                    local_storage_error("Could not serialise the local media index.")
                })?;
                updates.push((LOCAL_CATALOGUE_FILE, bytes));
            }
            match commit_local_transaction_with(dir, &updates, |from, to| fs::rename(from, to)) {
                Ok(()) => {}
                Err(LocalCommitFailure::Unchanged) => {
                    return Err(local_storage_error(
                        "Local media changes could not be saved; previous data was not replaced.",
                    ))
                }
                Err(LocalCommitFailure::RecoveryRequired) => {
                    *known = false;
                    return Err(local_storage_error(
                        "Local media changes could not be saved and recovery could not be verified. Restart Kinora to retry storage recovery."));
                }
            }
        }
        // Publish only after all durable files commit. Session-only engines
        // retain their existing non-durable test/preview behavior.
        *self.libraries.lock().unwrap_or_else(|p| p.into_inner()) = libraries;
        if let Some(catalogue) = catalogue {
            *self.catalogue.lock().unwrap_or_else(|p| p.into_inner()) = catalogue;
        }
        Ok(())
    }

    pub fn get_libraries(&self) -> Vec<LocalLibrary> {
        self.libraries
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    /// Read both durable folder definition files without changing them. A missing
    /// file is empty; invalid/unreadable files or uncommitted memory are not.
    pub fn get_backup_libraries(&self) -> Result<Vec<LocalLibrary>, IngestError> {
        let known = self
            .mutation_known
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if !*known {
            return Err(local_storage_error(
                "Local media storage recovery is required.",
            ));
        }
        self.backup_libraries_unlocked()
    }

    fn backup_libraries_unlocked(&self) -> Result<Vec<LocalLibrary>, IngestError> {
        let fail = || {
            IngestError::new(
                ErrorCode::Storage,
                "Local media folder definitions could not be read safely.",
            )
        };
        let dir = self.dir.as_ref().ok_or_else(fail)?;
        local_no_pending_transaction(dir).map_err(|_| fail())?;
        let mut durable = Vec::new();
        let mut ids = HashSet::new();
        for (name, music) in [
            ("local_libraries.json", false),
            ("local_music_libraries.json", true),
        ] {
            let Some(bytes) = local_read_regular(&dir.join(name)).map_err(|_| fail())? else {
                continue;
            };
            let libraries: Vec<LocalLibrary> = serde_json::from_str(&bytes).map_err(|_| fail())?;
            for library in libraries {
                if library.id.trim().is_empty()
                    || library.name.trim().is_empty()
                    || library.folders.is_empty()
                    || library
                        .folders
                        .iter()
                        .any(|folder| folder.trim().is_empty())
                    || (library.media_type == LocalMediaType::Music) != music
                    || !ids.insert(library.id.clone())
                {
                    return Err(fail());
                }
                durable.push(library);
            }
        }
        let current = self.get_libraries();
        let mut compare = current.clone();
        durable.sort_by(|a, b| a.id.cmp(&b.id));
        compare.sort_by(|a, b| a.id.cmp(&b.id));
        if durable != compare {
            return Err(fail());
        }
        Ok(current)
    }

    pub fn save_library(&self, mut library: LocalLibrary) -> Result<LocalLibrary, IngestError> {
        if library.name.trim().is_empty() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Library name cannot be empty.",
            ));
        }

        if library.folders.is_empty() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Choose at least one existing media folder.",
            ));
        }
        if library.media_type == LocalMediaType::Music {
            library.auto_scan = false;
        }
        library.folders = library
            .folders
            .iter()
            .map(|folder| {
                let path = existing_media_directory(Path::new(folder))?;
                Ok(path.to_string_lossy().to_string())
            })
            .collect::<Result<_, _>>()?;

        if library.id.trim().is_empty() {
            return Err(local_storage_error("Library identifier cannot be empty."));
        }
        let mut known = self
            .mutation_known
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let mut libs = self.get_libraries();
        if let Some(pos) = libs.iter().position(|l| l.id == library.id) {
            libs[pos] = library.clone();
        } else {
            libs.push(library.clone());
        }
        self.commit_media_state(&mut known, libs, None)?;
        Ok(library)
    }

    pub fn delete_library(&self, library_id: &str) -> Result<bool, IngestError> {
        let mut known = self
            .mutation_known
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let mut libs = self.get_libraries();
        libs.retain(|l| l.id != library_id);
        let mut cat = self.get_catalogue();
        {
            cat.movies.retain(|m| m.library_id != library_id);
            cat.series.retain(|s| s.library_id != library_id);
            cat.music.retain(|track| track.library_id != library_id);
            cat.total_media_bytes = cat.movies.iter().map(|m| m.file_size_bytes).sum::<u64>()
                + cat
                    .series
                    .iter()
                    .flat_map(|s| &s.seasons)
                    .flat_map(|sn| &sn.episodes)
                    .map(|e| e.file_size_bytes)
                    .sum::<u64>()
                + cat
                    .music
                    .iter()
                    .map(|track| track.file_size_bytes)
                    .sum::<u64>();
        }
        self.commit_media_state(&mut known, libs, Some(cat))?;

        self.fingerprints
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(library_id);

        Ok(true)
    }

    pub fn get_catalogue(&self) -> LocalMediaCatalogue {
        self.catalogue
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn scan_library(&self, library_id: &str) -> Result<LocalScanResult, IngestError> {
        let mut known = self
            .mutation_known
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if !*known {
            return Err(local_storage_error(
                "Local media storage recovery is required.",
            ));
        }
        let start_time = SystemTime::now();
        let lib = self
            .get_libraries()
            .into_iter()
            .find(|l| l.id == library_id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Library not found."))?;

        let mut errors = Vec::new();
        let mut newly_scanned_movies = Vec::new();
        let mut newly_scanned_series = Vec::new();
        let mut newly_scanned_music = Vec::new();

        for folder in &lib.folders {
            let path = PathBuf::from(folder);
            if !path.exists() {
                errors.push(format!("Folder does not exist: {folder}"));
                continue;
            }

            match lib.media_type {
                LocalMediaType::Movies => {
                    self.scan_movies_folder(&path, &lib.id, &mut newly_scanned_movies, &mut errors);
                }
                LocalMediaType::Tv => {
                    self.scan_tv_folder(&path, &lib.id, &mut newly_scanned_series, &mut errors);
                }
                LocalMediaType::Music => {
                    let (tracks, notice) = local_audio::scan(&path);
                    if let Some(notice) = notice {
                        errors.push(notice.into());
                    }
                    newly_scanned_music.extend(tracks.into_iter().filter_map(|track| {
                        let path = track.path.to_str()?;
                        Some(LocalMusicTrack {
                            id: format!("la_{}", hash_str(&format!("{}:{path}", lib.id))),
                            library_id: lib.id.clone(),
                            file_path: path.to_string(),
                            title: track.title,
                            artist: track.artist,
                            album: track.album,
                            track_number: track.track_number,
                            disc_number: track.disc_number,
                            file_size_bytes: track.bytes,
                            duration_secs: track.duration_secs,
                            format: track.format.into(),
                            embedded_cover_sha256: track.embedded_cover_sha256,
                        })
                    }));
                }
            }
        }
        if lib.media_type == LocalMediaType::Music && !errors.is_empty() {
            return Ok(LocalScanResult {
                library_id: library_id.to_string(),
                items_indexed: 0,
                items_removed: 0,
                errors,
                duration_ms: start_time.elapsed().unwrap_or_default().as_millis() as u64,
            });
        }

        let mut cat = self.get_catalogue();
        let (items_indexed, items_removed) = {
            let (indexed, removed) = match lib.media_type {
                LocalMediaType::Movies => {
                    let before_count = cat.movies.iter().filter(|m| m.library_id == lib.id).count();
                    cat.movies.retain(|m| m.library_id != lib.id);
                    let count = newly_scanned_movies.len();
                    cat.movies.extend(newly_scanned_movies);
                    (count, before_count)
                }
                LocalMediaType::Tv => {
                    let before_count = cat.series.iter().filter(|s| s.library_id == lib.id).count();
                    cat.series.retain(|s| s.library_id != lib.id);
                    let count = newly_scanned_series.len();
                    cat.series.extend(newly_scanned_series);
                    (count, before_count)
                }
                LocalMediaType::Music => {
                    let mut seen = HashSet::new();
                    newly_scanned_music.retain(|track| seen.insert(track.id.clone()));
                    newly_scanned_music.sort_by(|a, b| {
                        (
                            &a.artist,
                            &a.album,
                            a.disc_number.unwrap_or(u32::MAX),
                            a.track_number.unwrap_or(u32::MAX),
                            &a.title,
                            &a.id,
                        )
                            .cmp(&(
                                &b.artist,
                                &b.album,
                                b.disc_number.unwrap_or(u32::MAX),
                                b.track_number.unwrap_or(u32::MAX),
                                &b.title,
                                &b.id,
                            ))
                    });
                    let missing = cat
                        .music
                        .iter()
                        .filter(|track| track.library_id == lib.id && !seen.contains(&track.id))
                        .count();
                    cat.music.retain(|track| track.library_id != lib.id);
                    let count = newly_scanned_music.len();
                    cat.music.extend(newly_scanned_music);
                    (count, missing)
                }
            };

            cat.total_media_bytes = cat.movies.iter().map(|m| m.file_size_bytes).sum::<u64>()
                + cat
                    .series
                    .iter()
                    .flat_map(|s| &s.seasons)
                    .flat_map(|sn| &sn.episodes)
                    .map(|e| e.file_size_bytes)
                    .sum::<u64>()
                + cat
                    .music
                    .iter()
                    .map(|track| track.file_size_bytes)
                    .sum::<u64>();

            (indexed, removed)
        };

        // Commit the scan timestamp and index together before publishing either.
        let mut libs = self.get_libraries();
        if let Some(l) = libs.iter_mut().find(|l| l.id == library_id) {
            l.last_scanned_at = Some(now_secs());
        }
        self.commit_media_state(&mut known, libs, Some(cat))?;

        // Compute and record the combined folder fingerprint for change detection
        let mut combined_fp = FolderFingerprint::default();
        for folder in lib
            .folders
            .iter()
            .filter(|_| lib.media_type != LocalMediaType::Music)
        {
            let fp = compute_folder_fingerprint(Path::new(folder), 0);
            combined_fp.file_count += fp.file_count;
            combined_fp.total_bytes += fp.total_bytes;
            combined_fp.latest_mtime = combined_fp.latest_mtime.max(fp.latest_mtime);
            combined_fp.path_hash = combined_fp.path_hash.wrapping_add(fp.path_hash);
        }
        self.fingerprints
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(library_id.to_string(), combined_fp);

        let elapsed = start_time.elapsed().unwrap_or_default().as_millis() as u64;

        Ok(LocalScanResult {
            library_id: library_id.to_string(),
            items_indexed,
            items_removed,
            errors,
            duration_ms: elapsed,
        })
    }

    /// Checks watched library folders for additions, deletions or modifications.
    /// Automatically re-indexes modified libraries and returns scan summaries.
    pub fn check_watched_folders(&self) -> Vec<LocalScanResult> {
        let libs = self.get_libraries();
        let mut results = Vec::new();
        for lib in libs {
            if !lib.auto_scan || lib.media_type == LocalMediaType::Music {
                continue;
            }
            let mut combined_fp = FolderFingerprint::default();
            for folder in &lib.folders {
                let fp = compute_folder_fingerprint(Path::new(folder), 0);
                combined_fp.file_count += fp.file_count;
                combined_fp.total_bytes += fp.total_bytes;
                combined_fp.latest_mtime = combined_fp.latest_mtime.max(fp.latest_mtime);
                combined_fp.path_hash = combined_fp.path_hash.wrapping_add(fp.path_hash);
            }
            let changed = {
                let fps = self.fingerprints.lock().unwrap_or_else(|p| p.into_inner());
                match fps.get(&lib.id) {
                    Some(prev) => prev != &combined_fp,
                    None => true,
                }
            };
            if changed {
                if let Ok(scan_res) = self.scan_library(&lib.id) {
                    results.push(scan_res);
                }
            }
        }
        results
    }

    fn scan_movies_folder(
        &self,
        root: &Path,
        library_id: &str,
        movies: &mut Vec<LocalMovie>,
        errors: &mut Vec<String>,
    ) {
        let entries = match fs::read_dir(root) {
            Ok(e) => e,
            Err(err) => {
                errors.push(format!("Failed to read {}: {err}", root.display()));
                return;
            }
        };

        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(movie) = self.parse_movie_file(&path, library_id, None) {
                    movies.push(movie);
                }
            } else if path.is_dir() {
                // If it is a directory, check if it's a dedicated movie directory
                // like "Film Name (2024)/" containing the video file and posters.
                let mut folder_movies = Vec::new();
                let dir_poster = find_artwork_in_dir(&path, POSTER_NAMES);
                let dir_backdrop = find_artwork_in_dir(&path, BACKDROP_NAMES);

                if let Ok(sub_entries) = fs::read_dir(&path) {
                    for sub_entry in sub_entries.flatten() {
                        let sub_path = sub_entry.path();
                        if sub_path.is_file() {
                            if let Some(mut movie) =
                                self.parse_movie_file(&sub_path, library_id, Some(&path))
                            {
                                if movie.art_path.is_none() {
                                    movie.art_path = dir_poster.clone();
                                }
                                if movie.backdrop_path.is_none() {
                                    movie.backdrop_path = dir_backdrop.clone();
                                }
                                folder_movies.push(movie);
                            }
                        }
                    }
                }
                movies.extend(folder_movies);
            }
        }
    }

    fn parse_movie_file(
        &self,
        file_path: &Path,
        library_id: &str,
        parent_dir: Option<&Path>,
    ) -> Option<LocalMovie> {
        let ext = file_path.extension()?.to_str()?.to_lowercase();
        if !SUPPORTED_VIDEO_EXTENSIONS.contains(&ext.as_str()) {
            return None;
        }

        let file_name = file_path.file_stem()?.to_str()?;
        let metadata = fs::metadata(file_path).ok()?;
        let file_size_bytes = metadata.len();
        let modified_at = metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or_else(now_secs);

        // Parse title, year, edition, resolution from filename or parent folder
        let (title, year, edition, resolution) =
            parse_video_filename(file_name, parent_dir.and_then(|p| p.file_name()?.to_str()));

        let id = format!("lm_{}", hash_path(file_path.to_str()?));
        let art_path = find_sibling_artwork(file_path, LocalArtRole::Poster);
        let backdrop_path = find_sibling_artwork(file_path, LocalArtRole::Backdrop);
        let subtitles = discover_sidecar_subtitles(file_path);

        Some(LocalMovie {
            id,
            library_id: library_id.to_string(),
            file_path: file_path.to_string_lossy().to_string(),
            title,
            year,
            edition,
            resolution,
            container: ext.to_uppercase(),
            file_size_bytes,
            duration_secs: None,
            art_path,
            backdrop_path,
            discovered_at: now_secs(),
            modified_at,
            subtitles,
        })
    }

    fn scan_tv_folder(
        &self,
        root: &Path,
        library_id: &str,
        series_list: &mut Vec<LocalSeries>,
        errors: &mut Vec<String>,
    ) {
        let entries = match fs::read_dir(root) {
            Ok(e) => e,
            Err(err) => {
                errors.push(format!("Failed to read {}: {err}", root.display()));
                return;
            }
        };

        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                if let Some(series) = self.parse_tv_series(&path, library_id) {
                    series_list.push(series);
                }
            }
        }
    }

    fn parse_tv_series(&self, series_dir: &Path, library_id: &str) -> Option<LocalSeries> {
        let dir_name = series_dir.file_name()?.to_str()?;
        let (series_title, series_year) = parse_series_name(dir_name);
        let series_id = format!("ls_{}", hash_path(series_dir.to_str()?));

        let art_path = find_artwork_in_dir(series_dir, POSTER_NAMES);
        let backdrop_path = find_artwork_in_dir(series_dir, BACKDROP_NAMES);

        let mut seasons_map: HashMap<u32, Vec<LocalEpisode>> = HashMap::new();

        self.collect_episodes(series_dir, &series_id, &mut seasons_map);

        if seasons_map.is_empty() {
            return None;
        }

        let mut seasons = Vec::new();
        let mut season_numbers: Vec<u32> = seasons_map.keys().copied().collect();
        season_numbers.sort_unstable();

        for sn in season_numbers {
            if let Some(mut eps) = seasons_map.remove(&sn) {
                eps.sort_by_key(|e| e.episode_number);
                seasons.push(LocalSeason {
                    season_number: sn,
                    episodes: eps,
                });
            }
        }

        Some(LocalSeries {
            id: series_id,
            library_id: library_id.to_string(),
            folder_path: series_dir.to_string_lossy().to_string(),
            title: series_title,
            year: series_year,
            art_path,
            backdrop_path,
            seasons,
        })
    }

    fn collect_episodes(
        &self,
        current_dir: &Path,
        series_id: &str,
        seasons_map: &mut HashMap<u32, Vec<LocalEpisode>>,
    ) {
        let entries = match fs::read_dir(current_dir) {
            Ok(e) => e,
            Err(_) => return,
        };

        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                self.collect_episodes(&path, series_id, seasons_map);
            } else if path.is_file() {
                if let Some(ep) = self.parse_episode_file(&path, series_id) {
                    seasons_map.entry(ep.season_number).or_default().push(ep);
                }
            }
        }
    }

    fn parse_episode_file(&self, file_path: &Path, series_id: &str) -> Option<LocalEpisode> {
        let ext = file_path.extension()?.to_str()?.to_lowercase();
        if !SUPPORTED_VIDEO_EXTENSIONS.contains(&ext.as_str()) {
            return None;
        }

        let file_name = file_path.file_stem()?.to_str()?;
        let metadata = fs::metadata(file_path).ok()?;
        let file_size_bytes = metadata.len();

        let (season_number, episode_number, ep_title, resolution) =
            parse_tv_episode_name(file_name, file_path.parent());

        let id = format!("le_{}", hash_path(file_path.to_str()?));
        let art_path = find_sibling_artwork(file_path, LocalArtRole::Still);
        let subtitles = discover_sidecar_subtitles(file_path);

        Some(LocalEpisode {
            id,
            series_id: series_id.to_string(),
            file_path: file_path.to_string_lossy().to_string(),
            season_number,
            episode_number,
            title: ep_title,
            file_size_bytes,
            duration_secs: None,
            art_path,
            resolution,
            container: ext.to_uppercase(),
            subtitles,
        })
    }

    /// Queries real operating-system storage capacity for volumes used by configured libraries.
    pub fn get_storage_volumes_info(&self) -> StorageVolumesSummary {
        let mut paths_to_check: Vec<PathBuf> = Vec::new();

        let libs = self.get_libraries();
        for lib in &libs {
            for folder in &lib.folders {
                let p = PathBuf::from(folder);
                paths_to_check.push(p);
            }
        }

        let mut seen_keys = HashSet::new();
        let mut volumes = Vec::new();

        let mut total_disk_bytes: u64 = 0;
        let mut available_disk_bytes: u64 = 0;
        let mut used_disk_bytes: u64 = 0;

        for path in paths_to_check {
            if !path.exists() {
                continue;
            }

            let fs_key = get_filesystem_id(&path);
            if !seen_keys.insert(fs_key.clone()) {
                // Volume already queried to prevent double-counting
                continue;
            }

            let (total, avail) = query_disk_metrics(&path);
            let used = total.saturating_sub(avail);
            let percent_used = if total > 0 {
                ((used as f64) / (total as f64)) * 100.0
            } else {
                0.0
            };

            let mount_point = get_mount_point_label(&path);
            let fallback_label = if mount_point == "/" {
                "System Storage".to_string()
            } else {
                "Media Storage".to_string()
            };
            let label = native_volume_label(&path).unwrap_or(fallback_label);

            total_disk_bytes = total_disk_bytes.saturating_add(total);
            available_disk_bytes = available_disk_bytes.saturating_add(avail);
            used_disk_bytes = used_disk_bytes.saturating_add(used);

            volumes.push(StorageVolumeInfo {
                id: fs_key,
                mount_point,
                label,
                total_bytes: total,
                available_bytes: avail,
                used_bytes: used,
                percent_used,
            });
        }

        let cat = self.get_catalogue();
        let media_indexed_bytes = cat.total_media_bytes;
        let media_item_count = cat.movies.len()
            + cat.music.len()
            + cat
                .series
                .iter()
                .map(|s| s.seasons.iter().map(|sn| sn.episodes.len()).sum::<usize>())
                .sum::<usize>();

        let combined_percent_used = if total_disk_bytes > 0 {
            ((used_disk_bytes as f64) / (total_disk_bytes as f64)) * 100.0
        } else {
            0.0
        };

        StorageVolumesSummary {
            volumes,
            total_disk_bytes,
            available_disk_bytes,
            used_disk_bytes,
            percent_used: combined_percent_used,
            media_indexed_bytes,
            media_item_count,
        }
    }

    /// Reads validated local poster, backdrop, or episode still bytes for a scanned media item.
    /// Strictly verifies that the artwork path lies within a configured local library folder and
    /// carries valid raster image magic bytes (PNG, JPEG, GIF, or WebP), capped at 5 MB.
    pub fn read_local_artwork(
        &self,
        media_id: &str,
        variant: &str,
    ) -> Option<crate::artwork::Artwork> {
        if variant == "cover" {
            return self.read_indexed_embedded_cover(media_id);
        }
        if !matches!(variant, "poster" | "backdrop" | "still") {
            return None;
        }
        self.read_indexed_local_artwork(media_id, variant)
    }

    /// Read only a currently indexed exact FLAC track's declared front
    /// cover. No file path from the renderer, no cross-track title/album
    /// fallback, and no stale bytes when the cover changed before rescan.
    fn read_indexed_embedded_cover(&self, media_id: &str) -> Option<crate::artwork::Artwork> {
        if media_id.len() > 35
            || !media_id.starts_with("la_")
            || !media_id[3..].bytes().all(|b| b.is_ascii_digit())
        {
            return None;
        }
        let known = self
            .mutation_known
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if !*known {
            return None;
        }
        let cat = self.catalogue.lock().unwrap_or_else(|p| p.into_inner());
        let mut tracks = cat.music.iter().filter(|t| t.id == media_id);
        let track = tracks.next()?;
        if tracks.next().is_some() || track.format != "flac" {
            return None;
        }
        let digest = track.embedded_cover_sha256.as_deref()?;
        if digest.len() != 64
            || !digest
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return None;
        }
        let path = Path::new(&track.file_path);
        if !path.extension()?.to_str()?.eq_ignore_ascii_case("flac")
            || format!(
                "la_{}",
                hash_str(&format!("{}:{}", track.library_id, track.file_path))
            ) != media_id
        {
            return None;
        }
        let libraries = self.libraries.lock().unwrap_or_else(|p| p.into_inner());
        let mut rows = libraries.iter().filter(|lib| lib.id == track.library_id);
        let library = rows.next()?;
        if rows.next().is_some() || library.media_type != LocalMediaType::Music {
            return None;
        }
        let root = library.folders.iter().map(Path::new).find(|root| {
            path.strip_prefix(root).is_ok_and(|relative| {
                !relative.as_os_str().is_empty()
                    && relative
                        .components()
                        .all(|c| matches!(c, std::path::Component::Normal(_)))
            })
        })?;
        let file = open_owned_local_artwork(root, path)?;
        let length = file.metadata().ok()?.len();
        if length == 0 || length != track.file_size_bytes {
            return None;
        }
        let art = local_audio::read_embedded_flac_cover(file, length)?;
        (local_audio::cover_digest(&art.bytes) == digest).then_some(art)
    }

    /// Shared exact-role validation for explicit IPC and legacy kstream art aliases.
    fn read_indexed_local_artwork(
        &self,
        media_id: &str,
        variant: &str,
    ) -> Option<crate::artwork::Artwork> {
        use std::io::Read;

        const MAX_LOCAL_ART_BYTES: u64 = 5 * 1024 * 1024;
        // A removed/reconfigured library cannot race this owner snapshot.
        let known = self
            .mutation_known
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if !*known {
            return None;
        }
        let cat = self.catalogue.lock().unwrap_or_else(|p| p.into_inner());
        let movies = cat.movies.iter().filter(|m| m.id == media_id).map(|m| {
            let role = LocalArtRole::for_title(variant);
            let path = match role {
                Some(LocalArtRole::Poster) => m.art_path.as_deref(),
                Some(LocalArtRole::Backdrop) => m.backdrop_path.as_deref(),
                _ => None,
            };
            (
                m.library_id.as_str(),
                LocalMediaType::Movies,
                Path::new(&m.file_path),
                false,
                role,
                path,
            )
        });
        let series = cat.series.iter().filter(|s| s.id == media_id).map(|s| {
            let role = LocalArtRole::for_title(variant);
            let path = match role {
                Some(LocalArtRole::Poster) => s.art_path.as_deref(),
                Some(LocalArtRole::Backdrop) => s.backdrop_path.as_deref(),
                _ => None,
            };
            (
                s.library_id.as_str(),
                LocalMediaType::Tv,
                Path::new(&s.folder_path),
                true,
                role,
                path,
            )
        });
        let episodes = cat.series.iter().flat_map(|s| {
            s.seasons
                .iter()
                .flat_map(|sn| &sn.episodes)
                .filter(move |e| e.id == media_id)
                .map(move |e| {
                    let role = matches!(variant, "still" | "art").then_some(LocalArtRole::Still);
                    let path = if role.is_some()
                        && e.series_id == s.id
                        && Path::new(&e.file_path).starts_with(Path::new(&s.folder_path))
                    {
                        e.art_path.as_deref()
                    } else {
                        None
                    };
                    (
                        s.library_id.as_str(),
                        LocalMediaType::Tv,
                        Path::new(&e.file_path),
                        false,
                        role,
                        path,
                    )
                })
        });
        // Path hashes are shared by an overlapping configured library; an
        // ambiguous owner must not depend on catalogue insertion order.
        let mut owners = movies.chain(series).chain(episodes);
        let (library_id, library_type, owner_path, folder_owner, role, art_path) = owners.next()?;
        if owners.next().is_some() {
            return None;
        }
        let role = role?;
        let art_path = Path::new(art_path?);
        // Reject stale/legacy role substitutions, even when the old row still
        // calls a poster a backdrop. Never guess a different image at read time.
        let candidates = if folder_owner {
            role.names()
                .iter()
                .map(|name| owner_path.join(name))
                .collect()
        } else {
            sibling_artwork_candidates(owner_path, role)
        };
        if !candidates.iter().any(|path| path.as_path() == art_path) {
            return None;
        }
        let libraries = self.libraries.lock().unwrap_or_else(|p| p.into_inner());
        let mut matches = libraries.iter().filter(|lib| lib.id == library_id);
        let library = matches.next()?;
        if matches.next().is_some() || library.media_type != library_type {
            return None;
        }
        // Use the selected item's own admitted library, not any configured
        // library. Root paths are stored canonical at save time.
        let root = library.folders.iter().map(Path::new).find(|root| {
            owner_path.starts_with(root)
                && art_path.strip_prefix(root).is_ok_and(|relative| {
                    !relative.as_os_str().is_empty()
                        && relative
                            .components()
                            .all(|c| matches!(c, std::path::Component::Normal(_)))
                })
        })?;
        let file = open_owned_local_artwork(root, art_path)?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_LOCAL_ART_BYTES {
            return None;
        }
        // Bound the actual read even if the selected sidecar grows after metadata.
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        file.take(MAX_LOCAL_ART_BYTES + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        if bytes.is_empty() || bytes.len() as u64 > MAX_LOCAL_ART_BYTES {
            return None;
        }
        let mime_type = crate::artwork::detect_raster_mime(&bytes)?;
        Some(crate::artwork::Artwork { mime_type, bytes })
    }

    /// Serves local media files safely for the kstream protocol handler.
    pub async fn serve(
        &self,
        _method: &str,
        uri_path: &str,
        _origin: Option<&str>,
        ranges: &[&str],
    ) -> LocalMediaReply {
        let trimmed = uri_path.trim_start_matches("/local/");
        let mut parts = trimmed.splitn(2, '/');
        let media_id = match parts.next() {
            Some(id) if !id.is_empty() => id,
            _ => {
                return LocalMediaReply {
                    status: 404,
                    headers: vec![("content-type", "text/plain".into())],
                    body: b"Not found".to_vec(),
                }
            }
        };
        let file_type = parts.next().unwrap_or("");

        if matches!(file_type, "art" | "poster" | "backdrop" | "still") {
            if let Some(art) = self.read_indexed_local_artwork(media_id, file_type) {
                return LocalMediaReply {
                    status: 200,
                    headers: vec![
                        ("content-type", art.mime_type.into()),
                        ("cache-control", "max-age=86400".into()),
                        ("access-control-allow-origin", "*".into()),
                    ],
                    body: art.bytes,
                };
            }
            return LocalMediaReply {
                status: 404,
                headers: vec![("content-type", "text/plain".into())],
                body: b"Artwork not found".to_vec(),
            };
        }

        let cat = self.get_catalogue();
        let target_path_buf = if let Some(m) = cat.movies.iter().find(|m| m.id == media_id) {
            PathBuf::from(&m.file_path)
        } else if let Some(track) = cat.music.iter().find(|track| track.id == media_id) {
            if file_type != "stream" {
                return LocalMediaReply {
                    status: 404,
                    headers: vec![],
                    body: Vec::new(),
                };
            }
            PathBuf::from(&track.file_path)
        } else if let Some(e) = cat
            .series
            .iter()
            .flat_map(|s| &s.seasons)
            .flat_map(|sn| &sn.episodes)
            .find(|e| e.id == media_id)
        {
            PathBuf::from(&e.file_path)
        } else {
            return LocalMediaReply {
                status: 404,
                headers: vec![("content-type", "text/plain".into())],
                body: b"Media item not found".to_vec(),
            };
        };

        if !self.is_path_in_library(&target_path_buf) {
            return LocalMediaReply {
                status: 403,
                headers: vec![("content-type", "text/plain".into())],
                body: b"Access denied: path not inside approved library roots".to_vec(),
            };
        }

        if let Some(sub_idx_str) = file_type.strip_prefix("sub-") {
            if let Ok(sub_idx) = sub_idx_str.parse::<usize>() {
                let tracks: Option<&[LocalSubtitleTrack]> = cat
                    .movies
                    .iter()
                    .find(|m| m.id == media_id)
                    .map(|m| m.subtitles.as_slice())
                    .or_else(|| {
                        cat.series
                            .iter()
                            .flat_map(|s| &s.seasons)
                            .flat_map(|sn| &sn.episodes)
                            .find(|e| e.id == media_id)
                            .map(|e| e.subtitles.as_slice())
                    });

                if let Some(track) = tracks.and_then(|list| list.get(sub_idx)) {
                    let sub_path = PathBuf::from(&track.file_path);
                    if !self.is_path_in_library(&sub_path) {
                        return LocalMediaReply {
                            status: 403,
                            headers: vec![("content-type", "text/plain".into())],
                            body: b"Access denied: subtitle path outside approved library roots"
                                .to_vec(),
                        };
                    }
                    const MAX_SUBTITLE_BYTES: u64 = 5 * 1024 * 1024;
                    if let Ok(meta) = fs::metadata(&sub_path) {
                        if meta.is_file() && meta.len() <= MAX_SUBTITLE_BYTES {
                            if let Ok(raw_bytes) = fs::read(&sub_path) {
                                let raw_text = String::from_utf8_lossy(&raw_bytes);
                                let vtt_body = if track.format == "srt" {
                                    convert_srt_to_vtt(&raw_text).into_bytes()
                                } else {
                                    raw_text.into_owned().into_bytes()
                                };
                                return LocalMediaReply {
                                    status: 200,
                                    headers: vec![
                                        ("content-type", "text/vtt; charset=utf-8".into()),
                                        ("content-length", vtt_body.len().to_string()),
                                        ("access-control-allow-origin", "*".into()),
                                    ],
                                    body: vtt_body,
                                };
                            }
                        }
                    }
                }
            }
            return LocalMediaReply {
                status: 404,
                headers: vec![("content-type", "text/plain".into())],
                body: b"Subtitle track not found".to_vec(),
            };
        }

        if file_type == "playlist.m3u8" {
            let m3u8_content = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:7200\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:7200.0,\nstream\n#EXT-X-ENDLIST\n";
            return LocalMediaReply {
                status: 200,
                headers: vec![
                    ("content-type", "application/vnd.apple.mpegurl".into()),
                    ("access-control-allow-origin", "*".into()),
                ],
                body: m3u8_content.as_bytes().to_vec(),
            };
        }

        if file_type == "stream" || file_type.starts_with("stream.") {
            let file_len = match fs::metadata(&target_path_buf) {
                Ok(m) => m.len(),
                Err(_) => {
                    return LocalMediaReply {
                        status: 500,
                        headers: vec![("content-type", "text/plain".into())],
                        body: b"Failed to inspect media file".to_vec(),
                    }
                }
            };

            let ext_str = target_path_buf
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            let mime = match ext_str.as_str() {
                "wav" => "audio/wav",
                "flac" if media_id.starts_with("la_") => "audio/flac",
                "mkv" => "video/x-matroska",
                "webm" => "video/webm",
                "mov" => "video/quicktime",
                "avi" => "video/x-msvideo",
                _ => "video/mp4",
            };

            let mut start: u64 = 0;
            let mut end: u64 = file_len.saturating_sub(1);
            let is_range = !ranges.is_empty() && ranges[0].starts_with("bytes=");

            if is_range {
                let range_str = ranges[0].trim_start_matches("bytes=");
                if let Some(dash_idx) = range_str.find('-') {
                    let s_str = range_str[..dash_idx].trim();
                    let e_str = range_str[dash_idx + 1..].trim();
                    if s_str.is_empty() && !e_str.is_empty() {
                        if let Ok(suffix) = e_str.parse::<u64>() {
                            start = file_len.saturating_sub(suffix);
                            end = file_len.saturating_sub(1);
                        }
                    } else if !s_str.is_empty() && e_str.is_empty() {
                        if let Ok(s) = s_str.parse::<u64>() {
                            start = s;
                            end = file_len.saturating_sub(1);
                        }
                    } else if let (Ok(s), Ok(e)) = (s_str.parse::<u64>(), e_str.parse::<u64>()) {
                        start = s;
                        end = e.min(file_len.saturating_sub(1));
                    }
                }

                if start >= file_len || start > end {
                    return LocalMediaReply {
                        status: 416,
                        headers: vec![("content-range", format!("bytes */{file_len}"))],
                        body: Vec::new(),
                    };
                }
            }

            let to_read = (end.saturating_sub(start) + 1).min(16 * 1024 * 1024);
            let actual_end = start + to_read - 1;

            use std::io::{Read, Seek, SeekFrom};
            let mut f = match fs::File::open(&target_path_buf) {
                Ok(file) => file,
                Err(_) => {
                    return LocalMediaReply {
                        status: 500,
                        headers: vec![("content-type", "text/plain".into())],
                        body: b"Failed to open media file".to_vec(),
                    }
                }
            };

            if f.seek(SeekFrom::Start(start)).is_err() {
                return LocalMediaReply {
                    status: 416,
                    headers: vec![("content-range", format!("bytes */{file_len}"))],
                    body: Vec::new(),
                };
            }

            let mut buf = vec![0u8; to_read as usize];
            let read_bytes = f.read(&mut buf).unwrap_or(0);
            buf.truncate(read_bytes);

            let status = if is_range { 206 } else { 200 };
            return LocalMediaReply {
                status,
                headers: vec![
                    ("content-type", mime.into()),
                    ("accept-ranges", "bytes".into()),
                    (
                        "content-range",
                        format!("bytes {start}-{actual_end}/{file_len}"),
                    ),
                    ("content-length", buf.len().to_string()),
                    ("access-control-allow-origin", "*".into()),
                ],
                body: buf,
            };
        }

        LocalMediaReply {
            status: 404,
            headers: vec![("content-type", "text/plain".into())],
            body: b"Not found".to_vec(),
        }
    }

    /// Validates that a file path resides strictly inside one of the approved library root paths.
    pub fn is_path_in_library(&self, file_path: &Path) -> bool {
        let canonical_target = match file_path.canonicalize() {
            Ok(p) => p,
            Err(_) => return false,
        };

        let libs = self.get_libraries();
        for lib in libs {
            for folder in lib.folders {
                if let Ok(canonical_root) = Path::new(&folder).canonicalize() {
                    if canonical_target.starts_with(&canonical_root) {
                        return true;
                    }
                }
            }
        }
        false
    }
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn hash_path(path_str: &str) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut hasher = DefaultHasher::new();
    path_str.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn discover_sidecar_subtitles(video_path: &Path) -> Vec<LocalSubtitleTrack> {
    let Some(parent) = video_path.parent() else {
        return Vec::new();
    };
    let Some(video_stem) = video_path.file_stem().and_then(|s| s.to_str()) else {
        return Vec::new();
    };
    let video_stem_lower = video_stem.to_lowercase();
    let Ok(entries) = fs::read_dir(parent) else {
        return Vec::new();
    };

    let mut tracks = Vec::new();
    let mut candidate_paths: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file())
        .collect();
    candidate_paths.sort();

    for path in candidate_paths {
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let ext_lower = ext.to_lowercase();
        if ext_lower != "vtt" && ext_lower != "srt" {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let stem_lower = stem.to_lowercase();
        let suffix = if stem_lower == video_stem_lower {
            ""
        } else if let Some(rest) = stem_lower.strip_prefix(&format!("{video_stem_lower}.")) {
            rest
        } else {
            continue;
        };

        let tags: Vec<&str> = suffix.split('.').filter(|part| !part.is_empty()).collect();
        let lang = tags
            .first()
            .filter(|tag| {
                (2..=3).contains(&tag.len()) && tag.chars().all(|c| c.is_ascii_alphabetic())
            })
            .map(|tag| (*tag).to_lowercase());
        let suffix_label = if suffix.is_empty() {
            "Default".to_string()
        } else {
            tags.join(" ").to_uppercase()
        };
        let label = format!("{suffix_label} ({})", ext_lower.to_uppercase());
        let id = format!("sub_{}", hash_path(path.to_string_lossy().as_ref()));

        tracks.push(LocalSubtitleTrack {
            id,
            label,
            lang,
            format: ext_lower,
            file_path: path.to_string_lossy().to_string(),
        });
        if tracks.len() >= 16 {
            break;
        }
    }

    tracks
}

fn convert_srt_to_vtt(raw: &str) -> String {
    let cleaned = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let mut out = String::from("WEBVTT\n\n");
    for line in cleaned.lines() {
        let trimmed = line.trim_end_matches('\r');
        if trimmed.contains("-->") {
            out.push_str(&trimmed.replace(',', "."));
        } else {
            out.push_str(trimmed);
        }
        out.push('\n');
    }
    out
}

/// Parses video file names for Title, Year, Edition and Resolution.
/// E.g. "Film.Name.2024.1080p.BluRay.x264" -> ("Film Name", Some(2024), None, Some("1080p"))
fn parse_video_filename(
    filename: &str,
    parent_dir_name: Option<&str>,
) -> (String, Option<u32>, Option<String>, Option<String>) {
    let clean_name = filename.replace(['.', '_'], " ");

    let resolution = if clean_name.to_lowercase().contains("2160p")
        || clean_name.to_lowercase().contains("4k")
    {
        Some("4K HDR".to_string())
    } else if clean_name.to_lowercase().contains("1080p") {
        Some("1080p".to_string())
    } else if clean_name.to_lowercase().contains("720p") {
        Some("720p".to_string())
    } else {
        None
    };

    let edition = if clean_name.to_lowercase().contains("director's cut")
        || clean_name.to_lowercase().contains("directors cut")
    {
        Some("Director's Cut".to_string())
    } else if clean_name.to_lowercase().contains("extended") {
        Some("Extended Edition".to_string())
    } else if clean_name.to_lowercase().contains("remastered") {
        Some("Remastered".to_string())
    } else {
        None
    };

    let mut year = None;
    for token in clean_name.split_whitespace() {
        let stripped = token.trim_matches(|c| c == '(' || c == ')' || c == '[' || c == ']');
        if let Ok(y) = stripped.parse::<u32>() {
            if (1900..=2099).contains(&y) {
                year = Some(y);
                break;
            }
        }
    }

    if year.is_none() {
        if let Some(p_dir) = parent_dir_name {
            for token in p_dir.replace(['.', '_'], " ").split_whitespace() {
                let stripped = token.trim_matches(|c| c == '(' || c == ')' || c == '[' || c == ']');
                if let Ok(y) = stripped.parse::<u32>() {
                    if (1900..=2099).contains(&y) {
                        year = Some(y);
                        break;
                    }
                }
            }
        }
    }

    // Strip technical tags from title
    let tech_tags = [
        "1080p", "2160p", "720p", "4k", "bluray", "bdrip", "webrip", "web-dl", "dvdrip", "x264",
        "x265", "hevc", "aac", "dts",
    ];

    let mut title_parts = Vec::new();
    for token in clean_name.split_whitespace() {
        let stripped = token.trim_matches(|c| c == '(' || c == ')' || c == '[' || c == ']');
        if let Ok(y) = stripped.parse::<u32>() {
            if (1900..=2099).contains(&y) {
                break;
            }
        }
        if tech_tags.contains(&token.to_lowercase().as_str()) {
            break;
        }
        title_parts.push(token);
    }

    let title = if !title_parts.is_empty() {
        title_parts.join(" ")
    } else if let Some(p_dir) = parent_dir_name {
        let p_clean = p_dir.replace(['.', '_'], " ");
        let mut p_parts = Vec::new();
        for token in p_clean.split_whitespace() {
            let stripped = token.trim_matches(|c| c == '(' || c == ')' || c == '[' || c == ']');
            if let Ok(y) = stripped.parse::<u32>() {
                if (1900..=2099).contains(&y) {
                    break;
                }
            }
            p_parts.push(token);
        }
        p_parts.join(" ")
    } else {
        filename.to_string()
    };

    (title, year, edition, resolution)
}

fn parse_series_name(dir_name: &str) -> (String, Option<u32>) {
    let clean = dir_name.replace(['.', '_'], " ");
    let mut year = None;
    let mut title_parts = Vec::new();

    for token in clean.split_whitespace() {
        let stripped = token.trim_matches(|c| c == '(' || c == ')' || c == '[' || c == ']');
        if let Ok(y) = stripped.parse::<u32>() {
            if (1900..=2099).contains(&y) {
                year = Some(y);
                break;
            }
        }
        title_parts.push(token);
    }

    let title = if title_parts.is_empty() {
        dir_name.to_string()
    } else {
        title_parts.join(" ")
    };

    (title, year)
}

/// Parses TV episode filename: detects S01E02, 1x02, Season folder fallback.
fn parse_tv_episode_name(
    filename: &str,
    parent_dir: Option<&Path>,
) -> (u32, u32, Option<String>, Option<String>) {
    let lower = filename.to_lowercase();

    let resolution = if lower.contains("2160p") || lower.contains("4k") {
        Some("4K HDR".to_string())
    } else if lower.contains("1080p") {
        Some("1080p".to_string())
    } else if lower.contains("720p") {
        Some("720p".to_string())
    } else {
        None
    };

    // Check S01E02 or S1E2 pattern
    let mut season = 1;
    let mut episode = 1;
    let mut found = false;

    if let Some(s_pos) = lower.find('s') {
        let after_s = &lower[s_pos + 1..];
        if let Some(e_pos) = after_s.find('e') {
            let season_str = &after_s[..e_pos];
            let after_e = &after_s[e_pos + 1..];
            let ep_end = after_e
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(after_e.len());
            let ep_str = &after_e[..ep_end];

            if let (Ok(s), Ok(e)) = (season_str.parse::<u32>(), ep_str.parse::<u32>()) {
                season = s;
                episode = e;
                found = true;
            }
        }
    }

    // Fallback: 1x02 pattern
    if !found {
        if let Some(x_pos) = lower.find('x') {
            if x_pos > 0 {
                let before_x = &lower[..x_pos];
                let s_start = before_x
                    .rfind(|c: char| !c.is_ascii_digit())
                    .map(|i| i + 1)
                    .unwrap_or(0);
                let season_str = &before_x[s_start..];

                let after_x = &lower[x_pos + 1..];
                let ep_end = after_x
                    .find(|c: char| !c.is_ascii_digit())
                    .unwrap_or(after_x.len());
                let ep_str = &after_x[..ep_end];

                if let (Ok(s), Ok(e)) = (season_str.parse::<u32>(), ep_str.parse::<u32>()) {
                    season = s;
                    episode = e;
                    found = true;
                }
            }
        }
    }

    // Fallback: check parent directory name for "Season 02"
    if !found {
        if let Some(parent) = parent_dir {
            if let Some(p_name) = parent.file_name().and_then(|n| n.to_str()) {
                let p_lower = p_name.to_lowercase();
                if let Some(pos) = p_lower.find("season") {
                    let num_part = p_lower[pos + 6..].trim();
                    let digits: String = num_part
                        .chars()
                        .take_while(|c| c.is_ascii_digit())
                        .collect();
                    if let Ok(s) = digits.parse::<u32>() {
                        season = s;
                    }
                }
            }
        }
    }

    // Episode title extraction: take parts after S01E02 - Title
    let clean = filename.replace(['.', '_'], " ");
    let mut ep_title = None;
    if let Some(dash_pos) = clean.rfind(" - ") {
        let t = clean[dash_pos + 3..].trim();
        if !t.is_empty() {
            ep_title = Some(t.to_string());
        }
    }

    (season, episode, ep_title, resolution)
}

fn find_artwork_in_dir(dir: &Path, names: &[&str]) -> Option<String> {
    for name in names {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    None
}

#[derive(Clone, Copy)]
enum LocalArtRole {
    Poster,
    Backdrop,
    Still,
}

impl LocalArtRole {
    fn for_title(variant: &str) -> Option<Self> {
        match variant {
            "art" | "poster" => Some(Self::Poster),
            "backdrop" => Some(Self::Backdrop),
            _ => None,
        }
    }

    fn names(self) -> &'static [&'static str] {
        match self {
            Self::Poster => POSTER_NAMES,
            Self::Backdrop => BACKDROP_NAMES,
            Self::Still => STILL_NAMES,
        }
    }
}

fn sibling_artwork_candidates(file_path: &Path, role: LocalArtRole) -> Vec<PathBuf> {
    let Some(parent) = file_path.parent() else {
        return Vec::new();
    };
    let Some(stem) = file_path.file_stem().and_then(|s| s.to_str()) else {
        return Vec::new();
    };
    let suffixes: &[&str] = match role {
        LocalArtRole::Poster => &["-poster", ""],
        LocalArtRole::Backdrop => &["-backdrop", "-fanart", "-background"],
        LocalArtRole::Still => &["-still", "-thumb", ""],
    };
    let mut candidates = Vec::new();
    for ext in &["jpg", "jpeg", "png", "webp"] {
        for suffix in suffixes {
            candidates.push(parent.join(format!("{stem}{suffix}.{ext}")));
        }
    }
    candidates.extend(role.names().iter().map(|name| parent.join(name)));
    candidates
}

fn find_sibling_artwork(file_path: &Path, role: LocalArtRole) -> Option<String> {
    sibling_artwork_candidates(file_path, role)
        .into_iter()
        .find(|candidate| candidate.is_file())
        .map(|candidate| candidate.to_string_lossy().into_owned())
}

/// Open the exact sidecar through owned directory descriptors. Never follow a
/// substituted symlink at any ancestor or block on a substituted FIFO. The
/// already selected owner root is canonical and the requested sidecar is a
/// strict lexical descendant.
#[cfg(unix)]
fn open_owned_local_artwork(root: &Path, path: &Path) -> Option<fs::File> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::Component;

    if root.as_os_str().is_empty() || !root.is_absolute() || !path.starts_with(root) {
        return None;
    }
    let mut components = path.components().peekable();
    if !matches!(components.next(), Some(Component::RootDir)) {
        return None;
    }
    let directory_flags = libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;
    let mut directory = fs::OpenOptions::new()
        .read(true)
        .custom_flags(directory_flags)
        .open("/")
        .ok()?;
    while let Some(component) = components.next() {
        let Component::Normal(name) = component else {
            return None;
        };
        let name = CString::new(name.as_bytes()).ok()?;
        let last = components.peek().is_none();
        let flags = libc::O_RDONLY
            | libc::O_NONBLOCK
            | libc::O_NOFOLLOW
            | libc::O_CLOEXEC
            | if last { 0 } else { libc::O_DIRECTORY };
        // SAFETY: a live directory descriptor and a NUL-terminated, single
        // component name. No symlink following and no descriptor reuse.
        let fd = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return None;
        }
        // SAFETY: openat returned a new descriptor; File owns it from here on.
        let opened = unsafe { fs::File::from_raw_fd(fd) };
        if last {
            return opened.metadata().ok()?.is_file().then_some(opened);
        }
        directory = opened;
    }
    None
}

/// Windows can resolve intermediate reparse points during open. Check the
/// normalized final path of the actual descriptor, not just an earlier path
/// lookup. Reject a reparse-point leaf as well.
#[cfg(windows)]
fn open_owned_local_artwork(root: &Path, path: &Path) -> Option<fs::File> {
    use std::ffi::{c_void, OsString};
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::AsRawHandle;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetFinalPathNameByHandleW(
            handle: *mut c_void,
            path: *mut u16,
            len: u32,
            flags: u32,
        ) -> u32;
    }
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x00200000;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x00000400;
    if !root.is_absolute() || !path.starts_with(root) {
        return None;
    }
    if path.symlink_metadata().ok()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return None;
    }
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .ok()?;
    let opened = file.metadata().ok()?;
    if !opened.is_file() || opened.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return None;
    }
    let mut name = vec![0u16; 32768];
    // SAFETY: live file handle, allocated writable UTF-16 buffer, matching
    // length. Zero flags requests normalized DOS path (same canonical form).
    let len = unsafe {
        GetFinalPathNameByHandleW(
            file.as_raw_handle(),
            name.as_mut_ptr(),
            name.len() as u32,
            0,
        )
    } as usize;
    if len == 0 || len >= name.len() {
        return None;
    }
    let final_path = PathBuf::from(OsString::from_wide(&name[..len]));
    (final_path == path && final_path.starts_with(root)).then_some(file)
}

#[cfg(unix)]
fn get_filesystem_id(path: &Path) -> String {
    use std::ffi::CString;
    use std::mem::MaybeUninit;
    use std::os::unix::ffi::OsStrExt;

    if let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) {
        unsafe {
            let mut stat: MaybeUninit<libc::stat> = MaybeUninit::uninit();
            if libc::stat(c_path.as_ptr(), stat.as_mut_ptr()) == 0 {
                let s = stat.assume_init();
                return format!("dev_{}", s.st_dev);
            }
        }
    }
    path.to_string_lossy().to_string()
}

#[cfg(not(unix))]
fn get_filesystem_id(path: &Path) -> String {
    if let Some(prefix) = path.components().next() {
        return prefix.as_os_str().to_string_lossy().to_string();
    }
    path.to_string_lossy().to_string()
}

#[cfg(unix)]
pub(crate) fn query_disk_metrics(path: &Path) -> (u64, u64) {
    use std::ffi::CString;
    use std::mem::MaybeUninit;
    use std::os::unix::ffi::OsStrExt;

    if let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) {
        unsafe {
            let mut stat: MaybeUninit<libc::statvfs> = MaybeUninit::uninit();
            if libc::statvfs(c_path.as_ptr(), stat.as_mut_ptr()) == 0 {
                let s = stat.assume_init();
                #[cfg(any(target_os = "macos", target_pointer_width = "32"))]
                let (total, avail) = (
                    (s.f_blocks as u64) * (s.f_frsize as u64),
                    (s.f_bavail as u64) * (s.f_frsize as u64),
                );
                #[cfg(all(not(target_os = "macos"), target_pointer_width = "64"))]
                let (total, avail) = (s.f_blocks * s.f_frsize, s.f_bavail * s.f_frsize);
                return (total, avail);
            }
        }
    }
    (0, 0)
}

#[cfg(windows)]
pub(crate) fn query_disk_metrics(path: &Path) -> (u64, u64) {
    use std::os::windows::ffi::OsStrExt;
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    wide.push(0);
    let mut free_bytes_available: u64 = 0;
    let mut total_number_of_bytes: u64 = 0;
    let mut total_number_of_free_bytes: u64 = 0;
    extern "system" {
        fn GetDiskFreeSpaceExW(
            lpDirectoryName: *const u16,
            lpFreeBytesAvailableToCaller: *mut u64,
            lpTotalNumberOfBytes: *mut u64,
            lpTotalNumberOfFreeBytes: *mut u64,
        ) -> i32;
    }
    unsafe {
        if GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_bytes_available,
            &mut total_number_of_bytes,
            &mut total_number_of_free_bytes,
        ) != 0
        {
            return (total_number_of_bytes, free_bytes_available);
        }
    }
    (0, 0)
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn query_disk_metrics(_path: &Path) -> (u64, u64) {
    (0, 0)
}

fn get_mount_point_label(path: &Path) -> String {
    let Ok(mut mount) = path.canonicalize() else {
        return path.to_string_lossy().to_string();
    };
    let fs_key = get_filesystem_id(&mount);
    while let Some(parent) = mount.parent() {
        if get_filesystem_id(parent) != fs_key {
            break;
        }
        mount = parent.to_path_buf();
    }
    mount.to_string_lossy().to_string()
}

#[cfg(target_os = "linux")]
fn native_volume_label(path: &Path) -> Option<String> {
    let output = std::process::Command::new("findmnt")
        .args(["--noheadings", "--target"])
        .arg(path)
        .args(["--output", "LABEL"])
        .output()
        .ok()?;
    output.status.success().then_some(())?;
    valid_volume_label(std::str::from_utf8(&output.stdout).ok()?)
}

#[cfg(target_os = "macos")]
fn native_volume_label(path: &Path) -> Option<String> {
    let output = std::process::Command::new("diskutil")
        .args(["info"])
        .arg(path)
        .output()
        .ok()?;
    output.status.success().then_some(())?;
    let output = std::str::from_utf8(&output.stdout).ok()?;
    let label = output.lines().find_map(|line| {
        line.trim_start()
            .strip_prefix("Volume Name:")
            .map(str::trim)
    })?;
    valid_volume_label(label)
}

#[cfg(windows)]
fn native_volume_label(path: &Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;

    let mut path_wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    path_wide.push(0);
    let mut root = [0u16; 261];
    let mut label = [0u16; 261];
    extern "system" {
        fn GetVolumePathNameW(
            file_name: *const u16,
            volume_path_name: *mut u16,
            length: u32,
        ) -> i32;
        fn GetVolumeInformationW(
            root_path_name: *const u16,
            volume_name_buffer: *mut u16,
            volume_name_size: u32,
            volume_serial_number: *mut u32,
            maximum_component_length: *mut u32,
            file_system_flags: *mut u32,
            file_system_name_buffer: *mut u16,
            file_system_name_size: u32,
        ) -> i32;
    }
    unsafe {
        if GetVolumePathNameW(path_wide.as_ptr(), root.as_mut_ptr(), root.len() as u32) == 0
            || GetVolumeInformationW(
                root.as_ptr(),
                label.as_mut_ptr(),
                label.len() as u32,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
            ) == 0
        {
            return None;
        }
    }
    valid_volume_label(&String::from_utf16_lossy(&label))
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn native_volume_label(_path: &Path) -> Option<String> {
    None
}

fn valid_volume_label(label: &str) -> Option<String> {
    let label = label.lines().next()?.split('\0').next()?.trim();
    if label.is_empty() || label == "-" || label == "--" || label.chars().any(char::is_control) {
        return None;
    }
    Some(label.chars().take(128).collect())
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn music_catalogue_persists_and_serves_validated_wav_and_flac() {
        use std::time::{SystemTime, UNIX_EPOCH};
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "kinora-music-catalogue-{}-{unique}",
            std::process::id()
        ));
        let root = directory.join("selected");
        let album = root.join("Artist").join("Album");
        let app_data = directory.join("app");
        fs::create_dir_all(&album).unwrap();
        let mut wave = b"RIFF".to_vec();
        wave.extend(16036u32.to_le_bytes());
        wave.extend(b"WAVEfmt ");
        wave.extend(16u32.to_le_bytes());
        wave.extend([1, 0, 1, 0]);
        wave.extend(8000u32.to_le_bytes());
        wave.extend(16000u32.to_le_bytes());
        wave.extend([2, 0, 16, 0]);
        wave.extend(b"data");
        wave.extend(16000u32.to_le_bytes());
        wave.resize(16044, 0);
        fs::write(album.join("01 - Fixture.wav"), &wave).unwrap();
        fs::write(album.join("Fake.wav"), b"not sound").unwrap();
        let mut comment = vec![0; 4];
        let tag = b"DISCNUMBER=2/2";
        comment.extend(1u32.to_le_bytes());
        comment.extend((tag.len() as u32).to_le_bytes());
        comment.extend(tag);
        let flac = local_audio::flac_header(&comment);
        fs::write(album.join("02 - Lossless.FLAC"), &flac).unwrap();
        fs::write(album.join("Fake.flac"), &wave).unwrap();
        let engine = LocalMediaEngine::new(Some(app_data.clone()));
        engine
            .save_library(LocalLibrary {
                id: "music_fixture".into(),
                name: "Music QA".into(),
                media_type: LocalMediaType::Music,
                folders: vec![root.to_string_lossy().to_string()],
                last_scanned_at: None,
                auto_scan: false,
                scan_interval_hours: 6,
            })
            .unwrap();
        let result = engine.scan_library("music_fixture").unwrap();
        assert_eq!(result.items_indexed, 2);
        let legacy =
            fs::read_to_string(app_data.join("sources").join("local_libraries.json")).unwrap();
        assert_eq!(legacy.trim(), "[]");
        let saved = LocalMediaEngine::new(Some(app_data));
        assert_eq!(saved.get_libraries()[0].media_type, LocalMediaType::Music);
        let cat = saved.get_catalogue();
        assert!(cat.movies.is_empty() && cat.series.is_empty());
        let wave_entry = cat
            .music
            .iter()
            .find(|track| track.format == "wav")
            .unwrap();
        assert_eq!(wave_entry.title, "Fixture");
        assert_eq!(wave_entry.artist.as_deref(), Some("Artist"));
        assert_eq!(cat.total_media_bytes, 16044 + flac.len() as u64);
        let path = format!("/local/{}/stream", wave_entry.id);
        let flac_entry = cat
            .music
            .iter()
            .find(|track| track.format == "flac")
            .unwrap();
        assert_eq!(flac_entry.title, "Lossless");
        assert_eq!(flac_entry.disc_number, Some(2));
        let untagged = cat
            .music
            .iter()
            .find(|track| track.format == "wav")
            .unwrap();
        assert_eq!(untagged.disc_number, None);
        let legacy = serde_json::to_value(untagged).unwrap();
        assert!(legacy.get("discNumber").is_none());
        assert_eq!(
            serde_json::from_value::<LocalMusicTrack>(legacy)
                .unwrap()
                .disc_number,
            None
        );
        let flac_url = format!("/local/{}/stream", flac_entry.id);
        let response = saved.serve("GET", &flac_url, None, &["bytes=0-43"]).await;
        assert_eq!(response.status, 206);
        assert_eq!(response.body, flac[..44]);
        assert!(response
            .headers
            .contains(&("content-type", "audio/flac".into())));
        let response = saved.serve("GET", &path, None, &["bytes=0-43"]).await;
        assert_eq!(response.status, 206);
        assert_eq!(response.body, wave[..44]);
        assert!(response
            .headers
            .contains(&("content-type", "audio/wav".into())));
        fs::rename(&root, directory.join("unavailable")).unwrap();
        assert!(!saved
            .scan_library("music_fixture")
            .unwrap()
            .errors
            .is_empty());
        assert_eq!(saved.get_catalogue().music.len(), 2);
        saved.delete_library("music_fixture").unwrap();
        assert_eq!(saved.get_catalogue().total_media_bytes, 0);
        assert_eq!(saved.serve("GET", &path, None, &[]).await.status, 404);
        fs::remove_dir_all(directory).unwrap();
    }

    use super::*;

    struct BackupMutationTempDir(PathBuf);
    impl BackupMutationTempDir {
        fn new() -> Self {
            let mut bytes = [0u8; 12];
            getrandom::fill(&mut bytes).unwrap();
            let suffix = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
            let path = std::env::temp_dir().join(format!("kinora-local-backup-mutation-{suffix}"));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for BackupMutationTempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn authored_backup_library(
        folder: &Path,
        id: &str,
        media_type: LocalMediaType,
    ) -> LocalLibrary {
        LocalLibrary {
            id: id.to_owned(),
            name: id.to_owned(),
            media_type,
            folders: vec![folder.to_string_lossy().to_string()],
            last_scanned_at: None,
            auto_scan: false,
            scan_interval_hours: 24,
        }
    }

    #[test]
    #[ignore = "explicit authorized retained authored FLAC derivative fixture"]
    fn explicit_embedded_flac_cover_owner_and_cold_rescan() {
        // This exact FLAC contains only retained authored audio decoded to
        // PCM24 and losslessly re-encoded; exact PNG is actually embedded.
        // No audio generation or external media access in this test.
        let source = PathBuf::from(std::env::var("KINORA_TEST_EMBEDDED_FLAC").unwrap());
        assert!(source.is_absolute());
        let bytes = fs::read(source).unwrap();
        assert_eq!(bytes.len(), 805369);
        assert_eq!(
            local_audio::cover_digest(&bytes),
            "7c0d4b1d621f55613870144e81d0bd9483325d6c151392596720f72bd2f16312"
        );
        const COVER: &str = "29c0bc7bc089aa4ef0925f40746b20430143979bc7662dd4f325510b636ee2ba";
        // Remove only the real PICTURE block, retaining original audio frames
        // and Vorbis title/album. The exact same-title second track has no cover.
        assert_eq!(&bytes[..4], b"fLaC");
        let mut offset = 4;
        let mut unpictured = bytes[..4].to_vec();
        let mut removed = 0;
        loop {
            let h = &bytes[offset..offset + 4];
            let n = u32::from_be_bytes([0, h[1], h[2], h[3]]) as usize;
            let end = offset + 4 + n;
            if h[0] & 127 == 6 {
                assert_eq!(h[0] & 128, 0);
                removed += 1;
            } else {
                unpictured.extend_from_slice(&bytes[offset..end]);
            }
            offset = end;
            if h[0] & 128 != 0 {
                break;
            }
        }
        assert_eq!(removed, 1);
        unpictured.extend_from_slice(&bytes[offset..]);
        let tmp = BackupMutationTempDir::new();
        let root = tmp.0.join("owned");
        fs::create_dir(&root).unwrap();
        let track = root.join("one.flac");
        let twin = root.join("two.flac");
        fs::write(&track, &bytes).unwrap();
        fs::write(&twin, &unpictured).unwrap();
        let app = tmp.0.join("app");
        let engine = LocalMediaEngine::new(Some(app.clone()));
        engine
            .save_library(authored_backup_library(
                &root,
                "embedded-fixture",
                LocalMediaType::Music,
            ))
            .unwrap();
        assert_eq!(
            engine
                .scan_library("embedded-fixture")
                .unwrap()
                .items_indexed,
            2
        );
        let rows = engine.get_catalogue().music;
        let owner = rows
            .iter()
            .find(|m| m.file_path.ends_with("one.flac"))
            .unwrap();
        let absent = rows
            .iter()
            .find(|m| m.file_path.ends_with("two.flac"))
            .unwrap();
        assert_eq!(owner.title, absent.title);
        assert_eq!(owner.album, absent.album);
        assert_eq!(owner.embedded_cover_sha256.as_deref(), Some(COVER));
        assert!(absent.embedded_cover_sha256.is_none());
        let id = owner.id.clone();
        let assert_cover = |engine: &LocalMediaEngine| {
            let art = engine.read_local_artwork(&id, "cover").unwrap();
            assert_eq!(art.mime_type, "image/png");
            assert_eq!(art.bytes.len(), 78);
            assert_eq!(local_audio::cover_digest(&art.bytes), COVER);
            for role in ["poster", "backdrop", "still", "art"] {
                assert!(engine.read_local_artwork(&id, role).is_none());
            }
            assert!(engine.read_local_artwork(&absent.id, "cover").is_none());
            assert!(engine
                .read_local_artwork("la_99999999999999999999", "cover")
                .is_none());
        };
        assert_cover(&engine);
        let cold = LocalMediaEngine::new(Some(app));
        assert_cover(&cold);
        // Same-ID mutation, no stale cover even before rescan.
        fs::write(&track, &unpictured).unwrap();
        assert!(cold.read_local_artwork(&id, "cover").is_none());
        cold.scan_library("embedded-fixture").unwrap();
        assert!(cold
            .get_catalogue()
            .music
            .iter()
            .find(|m| m.id == id)
            .unwrap()
            .embedded_cover_sha256
            .is_none());
        fs::write(&track, &bytes).unwrap();
        cold.scan_library("embedded-fixture").unwrap();
        assert_cover(&cold);
        #[cfg(unix)]
        {
            let outside = tmp.0.join("outside.flac");
            fs::write(&outside, &bytes).unwrap();
            fs::remove_file(&track).unwrap();
            std::os::unix::fs::symlink(&outside, &track).unwrap();
            assert!(cold.read_local_artwork(&id, "cover").is_none());
            fs::remove_file(&track).unwrap();
            fs::write(&track, &bytes).unwrap();
        }
        cold.delete_library("embedded-fixture").unwrap();
        assert!(cold.read_local_artwork(&id, "cover").is_none());
    }

    #[test]
    fn backup_folder_preflight_rejects_regular_files_and_preserves_bounded_order() {
        let tmp = BackupMutationTempDir::new();
        let directory = tmp.0.join("media-dir");
        let file = tmp.0.join("regular-file");
        fs::create_dir(&directory).unwrap();
        fs::write(&file, b"authored fixture bytes").unwrap();
        let missing = tmp.0.join("no-such-directory");
        let inputs = vec![
            missing.to_string_lossy().into_owned(),
            format!("  {}  ", directory.display()),
            file.to_string_lossy().into_owned(),
            "  ".into(),
            "x".repeat(1025),
            directory.to_string_lossy().into_owned(),
        ];
        assert_eq!(
            check_local_paths_exist(inputs),
            vec![false, true, false, false, false, true]
        );
        let mut many = vec![directory.to_string_lossy().into_owned(); 64];
        many.push(file.to_string_lossy().into_owned());
        assert_eq!(check_local_paths_exist(many), vec![true; 64]);
        assert_eq!(check_local_paths_exist(vec![]), Vec::<bool>::new());
        assert_eq!(fs::read(&file).unwrap(), b"authored fixture bytes");
    }

    #[test]
    fn backup_folder_save_refusal_preserves_old_memory_both_files_and_restart() {
        let root = BackupMutationTempDir::new();
        let media = root.0.join("media");
        fs::create_dir(&media).unwrap();
        let engine = LocalMediaEngine::new(Some(root.0.clone()));
        let movie = authored_backup_library(&media, "authored-movie", LocalMediaType::Movies);
        let music = authored_backup_library(&media, "authored-music", LocalMediaType::Music);
        engine.save_library(movie.clone()).unwrap();
        engine.save_library(music.clone()).unwrap();
        let dir = root.0.join("sources");
        let legacy_path = dir.join("local_libraries.json");
        let music_path = dir.join("local_music_libraries.json");
        let old_legacy = fs::read(&legacy_path).unwrap();
        let old_music = fs::read(&music_path).unwrap();
        let old_libraries = engine.get_libraries();
        let blocked = dir.join("local_music_libraries.json.tmp");
        fs::create_dir(&blocked).unwrap();
        // This changes both partitions on the same logical identity.
        let mut changed = movie;
        changed.media_type = LocalMediaType::Music;
        changed.name = "Changed kind".to_owned();
        assert!(engine.save_library(changed.clone()).is_err());
        assert_eq!(engine.get_libraries(), old_libraries);
        assert_eq!(fs::read(&legacy_path).unwrap(), old_legacy);
        assert_eq!(fs::read(&music_path).unwrap(), old_music);
        assert_eq!(
            LocalMediaEngine::new(Some(root.0.clone())).get_libraries(),
            old_libraries
        );
        fs::remove_dir(blocked).unwrap();
        assert_eq!(engine.get_backup_libraries().unwrap(), old_libraries);
        engine.save_library(changed.clone()).unwrap();
        let reopened = LocalMediaEngine::new(Some(root.0.clone()));
        let rest = reopened.get_backup_libraries().unwrap();
        assert_eq!(rest.len(), 2);
        assert!(rest.iter().any(|lib| lib.id == changed.id
            && lib.media_type == LocalMediaType::Music
            && lib.name == changed.name));
        assert!(rest.iter().any(|lib| lib.id == music.id));
    }

    #[test]
    fn backup_folder_delete_refusal_preserves_definitions_index_and_media_bytes() {
        let root = BackupMutationTempDir::new();
        let media = root.0.join("media");
        fs::create_dir(&media).unwrap();
        let video = media.join("Authored Movie (2025).mp4");
        fs::write(&video, b"authored bytes; index metadata only").unwrap();
        let engine = LocalMediaEngine::new(Some(root.0.clone()));
        let movie = authored_backup_library(&media, "authored-movie", LocalMediaType::Movies);
        let music = authored_backup_library(&media, "authored-music", LocalMediaType::Music);
        engine.save_library(movie.clone()).unwrap();
        engine.save_library(music.clone()).unwrap();
        assert_eq!(engine.scan_library(&movie.id).unwrap().items_indexed, 1);
        let dir = root.0.join("sources");
        let legacy_path = dir.join("local_libraries.json");
        let music_path = dir.join("local_music_libraries.json");
        let catalogue_path = dir.join("local_catalogue.json");
        let old_legacy = fs::read(&legacy_path).unwrap();
        let old_music = fs::read(&music_path).unwrap();
        let old_catalogue = fs::read(&catalogue_path).unwrap();
        let old_index = serde_json::to_value(engine.get_catalogue()).unwrap();
        let old_libraries = engine.get_libraries();
        let blocked = dir.join("local_catalogue.json.tmp");
        fs::create_dir(&blocked).unwrap();
        assert!(engine.delete_library(&movie.id).is_err());
        assert_eq!(engine.get_libraries(), old_libraries);
        assert_eq!(
            serde_json::to_value(engine.get_catalogue()).unwrap(),
            old_index
        );
        assert_eq!(fs::read(&legacy_path).unwrap(), old_legacy);
        assert_eq!(fs::read(&music_path).unwrap(), old_music);
        assert_eq!(fs::read(&catalogue_path).unwrap(), old_catalogue);
        let reopened = LocalMediaEngine::new(Some(root.0.clone()));
        assert_eq!(reopened.get_libraries(), old_libraries);
        assert_eq!(
            serde_json::to_value(reopened.get_catalogue()).unwrap(),
            old_index
        );
        fs::remove_dir(blocked).unwrap();
        assert_eq!(engine.get_backup_libraries().unwrap(), old_libraries);
        assert!(engine.delete_library(&movie.id).unwrap());
        let reopened = LocalMediaEngine::new(Some(root.0.clone()));
        assert_eq!(reopened.get_backup_libraries().unwrap().len(), 1);
        assert_eq!(reopened.get_libraries()[0].id, music.id);
        assert!(reopened.get_catalogue().movies.is_empty());
        assert_eq!(
            fs::read(&video).unwrap(),
            b"authored bytes; index metadata only"
        );
    }

    #[test]
    fn backup_folder_receipt_distinguishes_missing_corrupt_and_partial_files() {
        let dir =
            std::env::temp_dir().join(format!("kinora-test-backup-folders-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let source = dir.join("sources");
        fs::create_dir_all(&source).unwrap();
        assert!(LocalMediaEngine::new(Some(dir.clone()))
            .get_backup_libraries()
            .unwrap()
            .is_empty());
        let library = LocalLibrary {
            id: "authored-folder".into(),
            name: "Authored".into(),
            media_type: LocalMediaType::Movies,
            folders: vec!["/authored/offline-folder".into()],
            last_scanned_at: None,
            auto_scan: false,
            scan_interval_hours: 24,
        };
        fs::write(
            source.join("local_libraries.json"),
            serde_json::to_string(&vec![library.clone()]).unwrap(),
        )
        .unwrap();
        fs::write(source.join("local_music_libraries.json"), "[]").unwrap();
        let engine = LocalMediaEngine::new(Some(dir.clone()));
        assert_eq!(
            engine.get_backup_libraries().unwrap(),
            vec![library.clone()]
        );
        fs::write(source.join("local_music_libraries.json"), "{damaged").unwrap();
        assert!(engine.get_backup_libraries().is_err());
        assert_eq!(
            fs::read_to_string(source.join("local_music_libraries.json")).unwrap(),
            "{damaged"
        );
        fs::write(
            source.join("local_music_libraries.json"),
            serde_json::to_string(&vec![LocalLibrary {
                media_type: LocalMediaType::Music,
                ..library
            }])
            .unwrap(),
        )
        .unwrap();
        assert!(engine.get_backup_libraries().is_err());
        assert!(LocalMediaEngine::new(None).get_backup_libraries().is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_movie_filename_with_year_and_resolution() {
        let (title, year, edition, res) = parse_video_filename(
            "Inception.2010.1080p.BluRay.x264.mkv",
            Some("Inception (2010)"),
        );
        assert_eq!(title, "Inception");
        assert_eq!(year, Some(2010));
        assert_eq!(edition, None);
        assert_eq!(res, Some("1080p".to_string()));
    }

    #[test]
    fn parses_movie_with_directors_cut_and_4k() {
        let (title, year, edition, res) =
            parse_video_filename("Blade.Runner.1982.Director's.Cut.2160p.mkv", None);
        assert_eq!(title, "Blade Runner");
        assert_eq!(year, Some(1982));
        assert_eq!(edition, Some("Director's Cut".to_string()));
        assert_eq!(res, Some("4K HDR".to_string()));
    }

    #[test]
    fn parses_tv_episode_s01e02_format() {
        let (s, e, title, res) = parse_tv_episode_name(
            "Breaking.Bad.S01E02.Cat's.in.the.Bag - Episode Title.1080p.mkv",
            None,
        );
        assert_eq!(s, 1);
        assert_eq!(e, 2);
        assert_eq!(res, Some("1080p".to_string()));
        assert!(title.is_some());
    }

    #[test]
    fn parses_tv_episode_1x03_format() {
        let (s, e, _title, _res) = parse_tv_episode_name("Severance.1x03.In.Perpetuity.mp4", None);
        assert_eq!(s, 1);
        assert_eq!(e, 3);
    }

    #[test]
    fn library_lifecycle_and_persistence() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_test_lib_{}", now_secs()));
        let _ = fs::create_dir_all(&temp_dir);

        let engine = LocalMediaEngine::new(Some(temp_dir.clone()));

        let lib = LocalLibrary {
            id: "lib_movies_1".into(),
            name: "My Feature Films".into(),
            media_type: LocalMediaType::Movies,
            folders: vec![temp_dir.to_string_lossy().to_string()],
            last_scanned_at: None,
            auto_scan: true,
            scan_interval_hours: 24,
        };

        let saved = engine.save_library(lib).unwrap();
        assert_eq!(saved.name, "My Feature Films");

        let loaded = engine.get_libraries();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, "lib_movies_1");

        // Scan the empty folder
        let scan_result = engine.scan_library("lib_movies_1").unwrap();
        assert_eq!(scan_result.items_indexed, 0);

        // Delete library
        let deleted = engine.delete_library("lib_movies_1").unwrap();
        assert!(deleted);
        assert_eq!(engine.get_libraries().len(), 0);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn storage_volumes_cover_library_filesystems_but_not_application_data() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_storage_test_{}", now_secs()));
        let media_dir = temp_dir.join("media");
        let app_data_dir = temp_dir.join("app-data");
        fs::create_dir_all(&media_dir).unwrap();
        fs::create_dir_all(&app_data_dir).unwrap();
        let engine = LocalMediaEngine::new(Some(app_data_dir.clone()));
        engine
            .save_library(LocalLibrary {
                id: "library_test".into(),
                name: "Test library".into(),
                media_type: LocalMediaType::Movies,
                folders: vec![media_dir.to_string_lossy().to_string()],
                last_scanned_at: None,
                auto_scan: false,
                scan_interval_hours: 24,
            })
            .unwrap();
        let summary = engine.get_storage_volumes_info();
        assert!(!summary.volumes.is_empty());
        assert!(summary.total_disk_bytes > 0);
        assert!(summary.available_disk_bytes > 0);
        assert!(summary.percent_used >= 0.0 && summary.percent_used <= 100.0);
        assert!(summary
            .volumes
            .iter()
            .all(|volume| volume.mount_point != app_data_dir.to_string_lossy()));
        assert!(summary
            .volumes
            .iter()
            .all(|volume| media_dir.starts_with(&volume.mount_point)));
        assert!(summary.volumes.iter().all(|volume| {
            let fallback = if volume.mount_point == "/" {
                "System Storage"
            } else {
                "Media Storage"
            };
            volume.label == native_volume_label(&media_dir).unwrap_or_else(|| fallback.to_string())
        }));
        assert!(summary
            .volumes
            .iter()
            .all(|volume| !volume.label.contains(&volume.mount_point)));
        let _ = fs::remove_dir_all(temp_dir);
    }

    #[test]
    fn volume_labels_are_trimmed_and_reject_missing_or_controlled_values() {
        assert_eq!(
            valid_volume_label("  My Media Disk  \n"),
            Some("My Media Disk".into())
        );
        assert_eq!(
            valid_volume_label("My Media Disk\0\0"),
            Some("My Media Disk".into())
        );
        assert_eq!(valid_volume_label("--\n"), None);
        assert_eq!(valid_volume_label("\n"), None);
        assert_eq!(valid_volume_label("bad\u{7}label"), None);
    }

    #[test]
    fn storage_volumes_are_empty_without_configured_media_libraries() {
        let engine = LocalMediaEngine::new(Some(std::env::temp_dir().join("kinora-app-data-only")));
        assert!(engine.get_storage_volumes_info().volumes.is_empty());
    }

    #[test]
    fn library_save_rejects_missing_folder_without_persisting_it() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_invalid_media_{}", now_secs()));
        let engine = LocalMediaEngine::new(Some(temp_dir.clone()));
        let result = engine.save_library(LocalLibrary {
            id: "library_invalid".into(),
            name: "Unavailable".into(),
            media_type: LocalMediaType::Movies,
            folders: vec![temp_dir.join("missing").to_string_lossy().to_string()],
            last_scanned_at: None,
            auto_scan: false,
            scan_interval_hours: 24,
        });
        assert!(result.is_err());
        assert!(engine.get_libraries().is_empty());
        let _ = fs::remove_dir_all(temp_dir);
    }

    #[test]
    fn storage_volume_returns_after_an_offline_library_folder_is_remounted() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_remount_test_{}", now_secs()));
        let media_dir = temp_dir.join("removable-media");
        fs::create_dir_all(&media_dir).unwrap();
        let engine = LocalMediaEngine::new(Some(temp_dir.join("app-data")));
        engine
            .save_library(LocalLibrary {
                id: "library_remount".into(),
                name: "Removable media".into(),
                media_type: LocalMediaType::Movies,
                folders: vec![media_dir.to_string_lossy().to_string()],
                last_scanned_at: None,
                auto_scan: false,
                scan_interval_hours: 24,
            })
            .unwrap();
        assert!(!engine.get_storage_volumes_info().volumes.is_empty());
        fs::remove_dir_all(&media_dir).unwrap();
        assert!(engine.get_storage_volumes_info().volumes.is_empty());
        fs::create_dir_all(&media_dir).unwrap();
        assert!(!engine.get_storage_volumes_info().volumes.is_empty());
        let _ = fs::remove_dir_all(temp_dir);
    }

    #[test]
    fn serves_local_media_stream_and_artwork_safely() {
        crate::fetch::test_support::run(async {
            let temp_dir = std::env::temp_dir().join(format!("kinora_test_serve_{}", now_secs()));
            let movie_folder = temp_dir.join("Test Movie (2024)");
            let _ = fs::create_dir_all(&movie_folder);

            let video_path = movie_folder.join("Test.Movie.2024.1080p.mp4");
            let poster_path = movie_folder.join("poster.jpg");

            let video_data = b"MOCK_VIDEO_STREAM_BYTES_FOR_RANGE_TESTING_0123456789";
            let poster_data = b"\xFF\xD8\xFF\xE0\x00\x10JFIF_MOCK_JPEG_DATA";

            fs::write(&video_path, video_data).unwrap();
            fs::write(&poster_path, poster_data).unwrap();

            let engine = LocalMediaEngine::new(Some(temp_dir.clone()));

            let lib = LocalLibrary {
                id: "lib_serve_test".into(),
                name: "Serve Test".into(),
                media_type: LocalMediaType::Movies,
                folders: vec![temp_dir.to_string_lossy().to_string()],
                last_scanned_at: None,
                auto_scan: true,
                scan_interval_hours: 24,
            };

            engine.save_library(lib).unwrap();
            let scan_result = engine.scan_library("lib_serve_test").unwrap();
            assert_eq!(scan_result.items_indexed, 1);

            let cat = engine.get_catalogue();
            assert_eq!(cat.movies.len(), 1);
            let movie_id = &cat.movies[0].id;

            // Test range request for direct media streaming
            let reply_range = engine
                .serve(
                    "GET",
                    &format!("/local/{movie_id}/stream"),
                    None,
                    &["bytes=0-9"],
                )
                .await;
            assert_eq!(reply_range.status, 206);
            assert_eq!(reply_range.body, &video_data[0..10]);
            let has_range_header = reply_range
                .headers
                .iter()
                .any(|(k, v)| *k == "content-range" && v.starts_with("bytes 0-9/"));
            assert!(has_range_header);

            // Test artwork serving
            let reply_art = engine
                .serve("GET", &format!("/local/{movie_id}/art"), None, &[])
                .await;
            assert_eq!(reply_art.status, 200);
            assert_eq!(reply_art.body, poster_data);
            let has_content_type = reply_art
                .headers
                .iter()
                .any(|(k, v)| *k == "content-type" && v == "image/jpeg");
            assert!(has_content_type);

            // The two native routes must agree after a selected sidecar changes.
            // This is PNG magic-byte validation, not a browser decoding test.
            let png_bytes = b"\x89PNG\r\n\x1A\nSIDECAR_TYPE_TEST";
            fs::write(&poster_path, png_bytes).unwrap();
            let selected = engine.read_local_artwork(movie_id, "poster").unwrap();
            let art_uri = format!("/local/{movie_id}/poster");
            let png = engine.serve("GET", &art_uri, None, &[]).await;
            assert_eq!(png.status, 200);
            assert_eq!(png.body, selected.bytes);
            assert_eq!(selected.mime_type, "image/png");
            assert!(png
                .headers
                .iter()
                .any(|(k, v)| *k == "content-type" && v == "image/png"));

            fs::write(&poster_path, b"not a raster image").unwrap();
            assert!(engine.read_local_artwork(movie_id, "poster").is_none());
            assert_eq!(engine.serve("GET", &art_uri, None, &[]).await.status, 404);

            // Sparse test file; reject from its size rather than reading it.
            let sparse = fs::OpenOptions::new()
                .write(true)
                .open(&poster_path)
                .unwrap();
            sparse.set_len(5 * 1024 * 1024 + 1).unwrap();
            drop(sparse);
            assert!(engine.read_local_artwork(movie_id, "poster").is_none());
            assert_eq!(engine.serve("GET", &art_uri, None, &[]).await.status, 404);

            fs::remove_file(&poster_path).unwrap();
            assert!(engine.read_local_artwork(movie_id, "poster").is_none());
            assert_eq!(engine.serve("GET", &art_uri, None, &[]).await.status, 404);

            // Test non-existent media item
            let reply_404 = engine
                .serve("GET", "/local/lm_non_existent/stream", None, &[])
                .await;
            assert_eq!(reply_404.status, 404);

            let _ = fs::remove_dir_all(&temp_dir);
        });
    }

    #[test]
    fn local_artwork_roles_do_not_fall_back_between_poster_and_backdrop() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_test_art_roles_{}", now_secs()));
        let poster_only = temp_dir.join("Poster Only");
        let with_backdrop = temp_dir.join("With Backdrop");
        fs::create_dir_all(&poster_only).unwrap();
        fs::create_dir_all(&with_backdrop).unwrap();
        let poster_bytes = b"\xFF\xD8\xFF\xE0\x00\x10JFIF_POSTER";
        let backdrop_bytes = b"\xFF\xD8\xFF\xE0\x00\x10JFIF_BACKDROP";
        for folder in [&poster_only, &with_backdrop] {
            fs::write(folder.join("Film.2024.mp4"), b"video").unwrap();
            fs::write(folder.join("poster.jpg"), poster_bytes).unwrap();
        }
        fs::write(with_backdrop.join("backdrop.jpg"), backdrop_bytes).unwrap();

        let engine = LocalMediaEngine::new(Some(temp_dir.clone()));
        engine
            .save_library(LocalLibrary {
                id: "lib_art_roles".into(),
                name: "Artwork roles".into(),
                media_type: LocalMediaType::Movies,
                folders: vec![temp_dir.to_string_lossy().to_string()],
                last_scanned_at: None,
                auto_scan: false,
                scan_interval_hours: 24,
            })
            .unwrap();
        engine.scan_library("lib_art_roles").unwrap();

        let catalogue = engine.get_catalogue();
        assert_eq!(catalogue.movies.len(), 2);
        let poster_only_id = &catalogue
            .movies
            .iter()
            .find(|movie| movie.backdrop_path.is_none())
            .unwrap()
            .id;
        let with_backdrop_id = &catalogue
            .movies
            .iter()
            .find(|movie| movie.backdrop_path.is_some())
            .unwrap()
            .id;

        assert_eq!(
            engine
                .read_local_artwork(poster_only_id, "poster")
                .unwrap()
                .bytes,
            poster_bytes
        );
        assert!(engine
            .read_local_artwork(poster_only_id, "backdrop")
            .is_none());
        assert!(engine.read_local_artwork(poster_only_id, "still").is_none());
        assert!(engine.read_local_artwork(poster_only_id, "logo").is_none());
        assert_eq!(
            engine
                .read_local_artwork(with_backdrop_id, "backdrop")
                .unwrap()
                .bytes,
            backdrop_bytes
        );

        crate::fetch::test_support::run(async {
            let missing_backdrop = engine
                .serve(
                    "GET",
                    &format!("/local/{poster_only_id}/backdrop"),
                    None,
                    &[],
                )
                .await;
            assert_eq!(missing_backdrop.status, 404);
            let backdrop = engine
                .serve(
                    "GET",
                    &format!("/local/{with_backdrop_id}/backdrop"),
                    None,
                    &[],
                )
                .await;
            assert_eq!(backdrop.status, 200);
            assert_eq!(backdrop.body, backdrop_bytes);
        });

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn missing_episode_still_does_not_fall_back_to_series_art() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_test_episode_art_{}", now_secs()));
        let show = temp_dir.join("Sample Show");
        let episode_with_art = show.join("Season 01/Episode 01");
        let episode_without_art = show.join("Season 01/Episode 02");
        fs::create_dir_all(&episode_with_art).unwrap();
        fs::create_dir_all(&episode_without_art).unwrap();
        let poster_bytes = b"\xFF\xD8\xFF\xE0\x00\x10JFIF_SHOW_POSTER";
        let backdrop_bytes = b"\xFF\xD8\xFF\xE0\x00\x10JFIF_SHOW_BACKDROP";
        let still_bytes = b"\xFF\xD8\xFF\xE0\x00\x10JFIF_EPISODE_STILL";
        fs::write(show.join("poster.jpg"), poster_bytes).unwrap();
        fs::write(show.join("backdrop.jpg"), backdrop_bytes).unwrap();
        fs::write(episode_with_art.join("S01E01.mkv"), b"video").unwrap();
        fs::write(episode_with_art.join("still.jpg"), still_bytes).unwrap();
        fs::write(episode_without_art.join("S01E02.mkv"), b"video").unwrap();

        let engine = LocalMediaEngine::new(Some(temp_dir.clone()));
        engine
            .save_library(LocalLibrary {
                id: "lib_episode_art".into(),
                name: "Episode artwork".into(),
                media_type: LocalMediaType::Tv,
                folders: vec![temp_dir.to_string_lossy().to_string()],
                last_scanned_at: None,
                auto_scan: false,
                scan_interval_hours: 24,
            })
            .unwrap();
        engine.scan_library("lib_episode_art").unwrap();

        let catalogue = engine.get_catalogue();
        let episodes = &catalogue.series[0].seasons[0].episodes;
        let episode_with_art = episodes
            .iter()
            .find(|episode| episode.episode_number == 1)
            .unwrap();
        let episode_without_art = episodes
            .iter()
            .find(|episode| episode.episode_number == 2)
            .unwrap();
        assert_eq!(
            engine
                .read_local_artwork(&episode_with_art.id, "still")
                .unwrap()
                .bytes,
            still_bytes
        );
        assert!(engine
            .read_local_artwork(&episode_without_art.id, "still")
            .is_none());

        crate::fetch::test_support::run(async {
            let owned_still = engine
                .serve(
                    "GET",
                    &format!("/local/{}/art", episode_with_art.id),
                    None,
                    &[],
                )
                .await;
            assert_eq!(owned_still.status, 200);
            assert_eq!(owned_still.body, still_bytes);
            assert_eq!(
                engine
                    .serve(
                        "GET",
                        &format!("/local/{}/poster", episode_with_art.id),
                        None,
                        &[],
                    )
                    .await
                    .status,
                404,
            );
            let missing_still = engine
                .serve(
                    "GET",
                    &format!("/local/{}/art", episode_without_art.id),
                    None,
                    &[],
                )
                .await;
            assert_eq!(missing_still.status, 404);
        });

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn actual_local_artwork_rasters_keep_exact_roles_and_route_bytes() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::io::Write;
        let fixture = |encoded: &str| STANDARD.decode(encoded).unwrap();
        // Authored small solid-colour images, valid complete raster payloads.
        // The deliberately mismatched .jpg filenames below exercise magic MIME detection.
        let movie_poster = fixture(concat!(
            "iVBORw0KGgoAAAANSUhEUgAAAAkAAAAHCAIAAABV+fA3AAAAFElEQVR4nGOcKaHBgAMw4ZIYZHIA",
            "qwMA57TYDGwAAAAASUVORK5CYII=",
        ));
        let poster_only_art = fixture(concat!(
            "iVBORw0KGgoAAAANSUhEUgAAAAYAAAAJCAIAAACe+MrKAAAAFUlEQVR4nGPkcrvEgAqYGDDAoBAC",
            "AMVYATQvdS+2AAAAAElFTkSuQmCC",
        ));
        let movie_backdrop = fixture(concat!(
            "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYF",
            "BgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoK",
            "CgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAGAAsDAREA",
            "AhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQA",
            "AAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3",
            "ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWm",
            "p6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEA",
            "AwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSEx",
            "BhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElK",
            "U1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3",
            "uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5/r+y",
            "D+GwoA//2Q==",
        ));
        let series_poster = fixture(concat!(
            "R0lGODdhCAAMAIEAABuRRwAAAAAAAAAAACwAAAAACAAMAAAIEgABCBxIsKDBgwgTKlzIsGHBgAA7",
        ));
        let series_backdrop = fixture(concat!(
            "UklGRh4AAABXRUJQVlA4TBEAAAAvDMABAAdQjGbVt/+BiOh/AAA=",
        ));
        let episode_still = fixture(concat!(
            "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAFElEQVR4nGO8tEWEATdgwiNHa2kA",
            "+WoBpEC/0/QAAAAASUVORK5CYII=",
        ));

        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir =
            std::env::temp_dir().join(format!("kinora-real-art-{}-{nonce}", std::process::id()));
        fs::create_dir(&temp_dir).unwrap();
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = Cleanup(temp_dir.clone());

        let movies = temp_dir.join("movies");
        let film = movies.join("Actual Film (2024)");
        let poster_only = movies.join("Poster Only (2024)");
        let tv = temp_dir.join("tv");
        let show = tv.join("Actual Series");
        let ep1 = show.join("Season 01/Episode 01");
        let ep2 = show.join("Season 01/Episode 02");
        for dir in [&film, &poster_only, &ep1, &ep2] {
            fs::create_dir_all(dir).unwrap();
        }
        let movie_poster_path = film.join("poster.jpg");
        fs::write(film.join("Actual.Film.2024.mp4"), b"catalogue-only-video").unwrap();
        fs::write(&movie_poster_path, &movie_poster).unwrap();
        fs::write(film.join("backdrop.jpg"), &movie_backdrop).unwrap();
        fs::write(
            poster_only.join("Poster.Only.2024.mp4"),
            b"catalogue-only-video",
        )
        .unwrap();
        fs::write(
            poster_only.join("Poster.Only.2024-poster.jpg"),
            &poster_only_art,
        )
        .unwrap();
        fs::write(show.join("poster.jpg"), &series_poster).unwrap();
        fs::write(show.join("backdrop.jpg"), &series_backdrop).unwrap();
        fs::write(ep1.join("S01E01.mkv"), b"catalogue-only-video").unwrap();
        fs::write(ep2.join("S01E02.mkv"), b"catalogue-only-video").unwrap();
        fs::write(ep1.join("still.jpg"), &episode_still).unwrap();
        // Co-located poster decoys are not an episode still. The first episode
        // has its own actual still; the second has only an irrelevant poster.
        fs::write(ep1.join("S01E01-poster.jpg"), &movie_poster).unwrap();
        fs::write(ep2.join("S01E02-poster.jpg"), &movie_poster).unwrap();

        let engine = LocalMediaEngine::new(Some(temp_dir.join("app-data")));
        for (id, media_type, folder) in [
            ("actual_movies", LocalMediaType::Movies, &movies),
            ("actual_tv", LocalMediaType::Tv, &tv),
        ] {
            engine
                .save_library(LocalLibrary {
                    id: id.into(),
                    name: id.into(),
                    media_type,
                    folders: vec![folder.to_string_lossy().into_owned()],
                    last_scanned_at: None,
                    auto_scan: false,
                    scan_interval_hours: 24,
                })
                .unwrap();
            engine.scan_library(id).unwrap();
        }
        let catalogue = engine.get_catalogue();
        assert_eq!(catalogue.movies.len(), 2);
        assert_eq!(catalogue.series.len(), 1);
        let movie_id = &catalogue
            .movies
            .iter()
            .find(|m| Path::new(&m.file_path) == film.join("Actual.Film.2024.mp4"))
            .unwrap()
            .id;
        let poster_only_id = &catalogue
            .movies
            .iter()
            .find(|m| Path::new(&m.file_path) == poster_only.join("Poster.Only.2024.mp4"))
            .unwrap()
            .id;
        let series = &catalogue.series[0];
        let episodes = &series.seasons[0].episodes;
        let still_id = &episodes.iter().find(|e| e.episode_number == 1).unwrap().id;
        let absent_id = &episodes.iter().find(|e| e.episode_number == 2).unwrap().id;
        assert_ne!(still_id, absent_id);

        // When explicitly requested, persist the actual returned response bytes,
        // not the input fixture or a reconstructed image. The operator then
        // uses an independent decoder to check all emitted files and identities.
        let output =
            std::env::var_os("KINORA_BE_MEDIA007_ART_OUTPUT").map(std::path::PathBuf::from);
        if let Some(dir) = &output {
            assert!(
                dir.is_dir(),
                "operator must provide an existing output directory"
            );
        }
        let emit = |label: &str, route: &str, bytes: &[u8]| {
            if let Some(dir) = &output {
                let mut file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(dir.join(format!("{label}.{route}.raster")))
                    .unwrap();
                file.write_all(bytes).unwrap();
            }
        };

        crate::fetch::test_support::run(async {
            for (label, owner, role, legacy, mime, expected) in [
                (
                    "movie-poster",
                    movie_id,
                    "poster",
                    true,
                    "image/png",
                    &movie_poster,
                ),
                (
                    "poster-only",
                    poster_only_id,
                    "poster",
                    true,
                    "image/png",
                    &poster_only_art,
                ),
                (
                    "movie-backdrop",
                    movie_id,
                    "backdrop",
                    false,
                    "image/jpeg",
                    &movie_backdrop,
                ),
                (
                    "series-poster",
                    &series.id,
                    "poster",
                    true,
                    "image/gif",
                    &series_poster,
                ),
                (
                    "series-backdrop",
                    &series.id,
                    "backdrop",
                    false,
                    "image/webp",
                    &series_backdrop,
                ),
                (
                    "episode-still",
                    still_id,
                    "still",
                    true,
                    "image/png",
                    &episode_still,
                ),
            ] {
                let ipc = engine.read_local_artwork(owner, role).unwrap();
                assert_eq!(ipc.mime_type, mime, "{label} IPC MIME");
                assert_eq!(&ipc.bytes, expected, "{label} IPC bytes");
                emit(label, "ipc", &ipc.bytes);
                for (endpoint, route) in [(role, "kstream"), ("art", "legacy-art")] {
                    if endpoint == "art" && !legacy {
                        continue;
                    }
                    let response = engine
                        .serve("GET", &format!("/local/{owner}/{endpoint}"), None, &[])
                        .await;
                    assert_eq!(response.status, 200, "{label} {endpoint}");
                    assert_eq!(
                        response
                            .headers
                            .iter()
                            .find(|(k, _)| *k == "content-type")
                            .map(|(_, v)| v.as_str()),
                        Some(mime),
                        "{label} {endpoint} MIME"
                    );
                    assert_eq!(&response.body, expected, "{label} {endpoint} bytes");
                    emit(label, route, &response.body);
                }
            }

            for (owner, role) in [
                (movie_id, "still"),
                (poster_only_id, "backdrop"),
                (&series.id, "still"),
                (still_id, "poster"),
                (still_id, "backdrop"),
                (absent_id, "still"),
                (absent_id, "poster"),
                (absent_id, "backdrop"),
            ] {
                assert!(engine.read_local_artwork(owner, role).is_none());
                assert_eq!(
                    engine
                        .serve("GET", &format!("/local/{owner}/{role}"), None, &[])
                        .await
                        .status,
                    404,
                    "must not substitute art for {owner}/{role}"
                );
            }
            assert_eq!(
                engine
                    .serve("GET", &format!("/local/{absent_id}/art"), None, &[])
                    .await
                    .status,
                404
            );
            assert!(engine.read_local_artwork(still_id, "art").is_none());

            // Only the known raster signature is validated here, not the
            // validity of arbitrary correctly signed compressed raster data.
            // Refuse malformed non-raster, empty and oversized data equally.
            for replacement in [b"<html>not an image</html>".as_slice(), b"".as_slice()] {
                fs::write(&movie_poster_path, replacement).unwrap();
                assert!(engine.read_local_artwork(movie_id, "poster").is_none());
                for role in ["poster", "art"] {
                    assert_eq!(
                        engine
                            .serve("GET", &format!("/local/{movie_id}/{role}"), None, &[])
                            .await
                            .status,
                        404
                    );
                }
            }
            fs::write(&movie_poster_path, &movie_poster).unwrap();
            let oversized = fs::OpenOptions::new()
                .write(true)
                .open(&movie_poster_path)
                .unwrap();
            oversized.set_len(5 * 1024 * 1024 + 1).unwrap();
            drop(oversized);
            assert!(engine.read_local_artwork(movie_id, "poster").is_none());
            for role in ["poster", "art"] {
                assert_eq!(
                    engine
                        .serve("GET", &format!("/local/{movie_id}/{role}"), None, &[])
                        .await
                        .status,
                    404
                );
            }
            fs::remove_file(&movie_poster_path).unwrap();
            assert!(engine.read_local_artwork(movie_id, "poster").is_none());
            assert_eq!(
                engine
                    .serve("GET", &format!("/local/{movie_id}/poster"), None, &[])
                    .await
                    .status,
                404
            );
            #[cfg(unix)]
            {
                let outside = temp_dir.join("outside.jpg");
                fs::write(&outside, &movie_poster).unwrap();
                std::os::unix::fs::symlink(&outside, &movie_poster_path).unwrap();
                assert!(engine.read_local_artwork(movie_id, "poster").is_none());
                assert_eq!(
                    engine
                        .serve("GET", &format!("/local/{movie_id}/art"), None, &[])
                        .await
                        .status,
                    404
                );
                fs::remove_file(&movie_poster_path).unwrap();
            }
            // Exact approved root removal denies despite the genuine art file
            // still existing. The unrelated TV library remains available.
            fs::write(&movie_poster_path, &movie_poster).unwrap();
            assert!(engine.delete_library("actual_movies").unwrap());
            assert!(movie_poster_path.is_file());
            assert!(engine.read_local_artwork(movie_id, "poster").is_none());
            assert_eq!(
                engine
                    .serve("GET", &format!("/local/{movie_id}/art"), None, &[])
                    .await
                    .status,
                404
            );
            assert_eq!(
                engine.read_local_artwork(still_id, "still").unwrap().bytes,
                episode_still
            );
        });
    }

    #[test]
    fn check_watched_folders_detects_additions_and_deletions_in_real_time() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_test_watch_{}", now_secs()));
        let media_folder = temp_dir.join("WatchedMovies");
        fs::create_dir_all(&media_folder).unwrap();

        let engine = LocalMediaEngine::new(Some(temp_dir.clone()));
        let lib = LocalLibrary {
            id: "lib_watch_test".into(),
            name: "Watched Library".into(),
            media_type: LocalMediaType::Movies,
            folders: vec![media_folder.to_string_lossy().to_string()],
            last_scanned_at: None,
            auto_scan: true,
            scan_interval_hours: 1,
        };
        engine.save_library(lib).unwrap();

        // 1. Initial empty check
        let initial_changes = engine.check_watched_folders();
        assert_eq!(initial_changes.len(), 1);
        assert_eq!(initial_changes[0].items_indexed, 0);

        // 2. Unchanged check: no rescans
        let no_changes = engine.check_watched_folders();
        assert_eq!(no_changes.len(), 0);

        // 3. Add movie1: detected and indexed automatically
        let movie1 = media_folder.join("Film.One.2023.1080p.mkv");
        fs::write(&movie1, b"MOCK_MOVIE_1_DATA").unwrap();

        let change_add = engine.check_watched_folders();
        assert_eq!(change_add.len(), 1);
        assert_eq!(change_add[0].items_indexed, 1);
        assert_eq!(engine.get_catalogue().movies.len(), 1);

        // 4. Add movie2: detected and indexed automatically
        let movie2 = media_folder.join("Film.Two.2024.2160p.mkv");
        fs::write(&movie2, b"MOCK_MOVIE_2_DATA").unwrap();

        let change_add2 = engine.check_watched_folders();
        assert_eq!(change_add2.len(), 1);
        assert_eq!(change_add2[0].items_indexed, 2);
        assert_eq!(engine.get_catalogue().movies.len(), 2);

        // 5. Delete movie1: detected and catalogue updated automatically
        fs::remove_file(&movie1).unwrap();

        let change_del = engine.check_watched_folders();
        assert_eq!(change_del.len(), 1);
        assert_eq!(change_del[0].items_indexed, 1);
        let cat = engine.get_catalogue();
        assert_eq!(cat.movies.len(), 1);
        assert_eq!(cat.movies[0].title, "Film Two");

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn sidecar_subtitles_discovered_and_served_as_webvtt() {
        let temp_dir = std::env::temp_dir().join(format!("kinora_test_subs_{}", now_secs()));
        let media_folder = temp_dir.join("MoviesWithSubs");
        fs::create_dir_all(&media_folder).unwrap();

        let movie_file = media_folder.join("Signal.Run.2025.1080p.mp4");
        let sub_srt = media_folder.join("Signal.Run.2025.1080p.en.srt");
        let unrelated_srt = media_folder.join("Other.Movie.en.srt");
        fs::write(&movie_file, b"MOCK_MP4_DATA").unwrap();
        fs::write(
            &sub_srt,
            "1\n00:00:01,000 --> 00:00:03,500\nHello from sidecar SRT\n",
        )
        .unwrap();
        fs::write(&unrelated_srt, "1\n00:00:01,000 --> 00:00:02,000\nWrong\n").unwrap();

        let engine = LocalMediaEngine::new(Some(temp_dir.clone()));
        engine
            .save_library(LocalLibrary {
                id: "lib_subs".into(),
                name: "Movies".into(),
                media_type: LocalMediaType::Movies,
                folders: vec![media_folder.to_string_lossy().to_string()],
                last_scanned_at: None,
                auto_scan: false,
                scan_interval_hours: 1,
            })
            .unwrap();

        engine.scan_library("lib_subs").unwrap();
        let catalogue = engine.get_catalogue();
        assert_eq!(catalogue.movies.len(), 1);
        let movie = &catalogue.movies[0];
        assert_eq!(movie.subtitles.len(), 1);
        assert_eq!(movie.subtitles[0].lang.as_deref(), Some("en"));
        assert_eq!(movie.subtitles[0].format, "srt");

        let reply = engine
            .serve("GET", &format!("/local/{}/sub-0", movie.id), None, &[])
            .await;
        assert_eq!(reply.status, 200);
        let body = String::from_utf8(reply.body).unwrap();
        assert!(body.starts_with("WEBVTT\n\n"));
        assert!(body.contains("00:00:01.000 --> 00:00:03.500"));
        assert!(body.contains("Hello from sidecar SRT"));

        let missing = engine
            .serve("GET", &format!("/local/{}/sub-9", movie.id), None, &[])
            .await;
        assert_eq!(missing.status, 404);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn backup_folder_late_commit_failure_restores_each_exact_previous_file() {
        let root = BackupMutationTempDir::new();
        let dir = root.0.join("sources");
        fs::create_dir(&dir).unwrap();
        let legacy = "  []
";
        let music = "[]  \n";
        fs::write(dir.join(LOCAL_LIBRARIES_FILE), legacy).unwrap();
        fs::write(dir.join(LOCAL_MUSIC_LIBRARIES_FILE), music).unwrap();
        let updates = [
            (LOCAL_LIBRARIES_FILE, "[]".to_owned()),
            (LOCAL_MUSIC_LIBRARIES_FILE, "[]".to_owned()),
        ];
        let mut calls = 0;
        let result = commit_local_transaction_with(&dir, &updates, |from, to| {
            calls += 1;
            if calls == 2 {
                return Err(local_io_error());
            }
            fs::rename(from, to)
        });
        assert_eq!(calls, 2);
        assert_eq!(result, Err(LocalCommitFailure::Unchanged));
        assert_eq!(
            fs::read_to_string(dir.join(LOCAL_LIBRARIES_FILE)).unwrap(),
            legacy
        );
        assert_eq!(
            fs::read_to_string(dir.join(LOCAL_MUSIC_LIBRARIES_FILE)).unwrap(),
            music
        );
        assert!(!dir.join(LOCAL_TRANSACTION_FILE).exists());
        assert!(LocalMediaEngine::new(Some(root.0.clone()))
            .get_backup_libraries()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn backup_folder_interrupted_rollback_refuses_receipts_until_restart_recovers() {
        let root = BackupMutationTempDir::new();
        let dir = root.0.join("sources");
        fs::create_dir(&dir).unwrap();
        let legacy = "  []
";
        let music = "[]  \n";
        fs::write(dir.join(LOCAL_LIBRARIES_FILE), legacy).unwrap();
        fs::write(dir.join(LOCAL_MUSIC_LIBRARIES_FILE), music).unwrap();
        let updates = [
            (LOCAL_LIBRARIES_FILE, "[]".to_owned()),
            (LOCAL_MUSIC_LIBRARIES_FILE, "[]".to_owned()),
        ];
        let blocked = dir.join(local_recovery_name(LOCAL_LIBRARIES_FILE));
        let mut calls = 0;
        let result = commit_local_transaction_with(&dir, &updates, |from, to| {
            calls += 1;
            if calls == 2 {
                fs::create_dir(&blocked).unwrap();
                return Err(local_io_error());
            }
            fs::rename(from, to)
        });
        assert_eq!(result, Err(LocalCommitFailure::RecoveryRequired));
        assert!(dir.join(LOCAL_TRANSACTION_FILE).is_file());
        let mixed = LocalMediaEngine::new(Some(root.0.clone()));
        assert!(mixed.get_backup_libraries().is_err());
        let media = root.0.join("media");
        fs::create_dir(&media).unwrap();
        assert!(mixed
            .save_library(authored_backup_library(
                &media,
                "authored",
                LocalMediaType::Movies
            ))
            .is_err());
        assert!(dir.join(LOCAL_TRANSACTION_FILE).exists());
        fs::remove_dir(blocked).unwrap();
        let recovered = LocalMediaEngine::new(Some(root.0.clone()));
        assert!(recovered.get_backup_libraries().unwrap().is_empty());
        assert_eq!(
            fs::read_to_string(dir.join(LOCAL_LIBRARIES_FILE)).unwrap(),
            legacy
        );
        assert_eq!(
            fs::read_to_string(dir.join(LOCAL_MUSIC_LIBRARIES_FILE)).unwrap(),
            music
        );
        assert!(!dir.join(LOCAL_TRANSACTION_FILE).exists());
        assert!(recovered
            .save_library(authored_backup_library(
                &media,
                "authored",
                LocalMediaType::Movies
            ))
            .is_ok());
    }

    #[test]
    fn backup_folder_startup_recovers_crash_after_first_commit_and_prior_absence() {
        let root = BackupMutationTempDir::new();
        let dir = root.0.join("sources");
        fs::create_dir(&dir).unwrap();
        let old_music = "[]  \n";
        fs::write(dir.join(LOCAL_MUSIC_LIBRARIES_FILE), old_music).unwrap();
        let journal = LocalTransaction {
            version: LOCAL_TRANSACTION_VERSION,
            entries: vec![
                LocalTransactionEntry {
                    name: LOCAL_LIBRARIES_FILE.to_owned(),
                    previous: None,
                },
                LocalTransactionEntry {
                    name: LOCAL_MUSIC_LIBRARIES_FILE.to_owned(),
                    previous: Some(old_music.to_owned()),
                },
            ],
        };
        fs::write(
            dir.join(LOCAL_TRANSACTION_FILE),
            serde_json::to_vec(&journal).unwrap(),
        )
        .unwrap();
        // First target was formerly absent, but its candidate is visible; the
        // second candidate is still staged. Startup must restore prior absence.
        fs::write(dir.join(LOCAL_LIBRARIES_FILE), "[]").unwrap();
        fs::write(dir.join(local_stage_name(LOCAL_MUSIC_LIBRARIES_FILE)), "[]").unwrap();
        let recovered = LocalMediaEngine::new(Some(root.0.clone()));
        assert!(recovered.get_backup_libraries().unwrap().is_empty());
        assert!(!dir.join(LOCAL_LIBRARIES_FILE).exists());
        assert_eq!(
            fs::read_to_string(dir.join(LOCAL_MUSIC_LIBRARIES_FILE)).unwrap(),
            old_music
        );
        assert!(!dir.join(LOCAL_TRANSACTION_FILE).exists());
        assert!(!dir
            .join(local_stage_name(LOCAL_MUSIC_LIBRARIES_FILE))
            .exists());
    }

    #[test]
    fn backup_folder_scan_refusal_preserves_last_scanned_and_index() {
        let root = BackupMutationTempDir::new();
        let media = root.0.join("media");
        fs::create_dir(&media).unwrap();
        fs::write(media.join("One (2025).mp4"), b"authored").unwrap();
        let engine = LocalMediaEngine::new(Some(root.0.clone()));
        let lib = authored_backup_library(&media, "authored", LocalMediaType::Movies);
        engine.save_library(lib.clone()).unwrap();
        assert_eq!(engine.scan_library(&lib.id).unwrap().items_indexed, 1);
        let dir = root.0.join("sources");
        let old_libs = engine.get_libraries();
        let old_index = serde_json::to_value(engine.get_catalogue()).unwrap();
        let previous_file = fs::read(dir.join(LOCAL_CATALOGUE_FILE)).unwrap();
        fs::write(media.join("Two (2026).mp4"), b"authored second").unwrap();
        let blocked = dir.join(local_stage_name(LOCAL_CATALOGUE_FILE));
        fs::create_dir(&blocked).unwrap();
        assert!(engine.scan_library(&lib.id).is_err());
        assert_eq!(engine.get_libraries(), old_libs);
        assert_eq!(
            serde_json::to_value(engine.get_catalogue()).unwrap(),
            old_index
        );
        assert_eq!(
            fs::read(dir.join(LOCAL_CATALOGUE_FILE)).unwrap(),
            previous_file
        );
        fs::remove_dir(blocked).unwrap();
        assert_eq!(engine.scan_library(&lib.id).unwrap().items_indexed, 2);
        assert_eq!(engine.get_catalogue().movies.len(), 2);
    }

    #[test]
    fn backup_folder_startup_cleans_only_regular_orphan_staging_after_verifying_finals() {
        let root = BackupMutationTempDir::new();
        let dir = root.0.join("sources");
        fs::create_dir(&dir).unwrap();
        let final_bytes = b"  []\n";
        fs::write(dir.join(LOCAL_LIBRARIES_FILE), final_bytes).unwrap();
        let stage = dir.join(local_stage_name(LOCAL_LIBRARIES_FILE));
        let journal_stage = dir.join(local_stage_name(LOCAL_TRANSACTION_FILE));
        fs::write(&stage, b"partial candidate").unwrap();
        fs::write(&journal_stage, b"partial journal").unwrap();
        let unrelated = dir.join("unrelated.tmp");
        fs::write(&unrelated, b"keep").unwrap();
        let opened = LocalMediaEngine::new(Some(root.0.clone()));
        assert!(opened.get_backup_libraries().unwrap().is_empty());
        assert_eq!(
            fs::read(dir.join(LOCAL_LIBRARIES_FILE)).unwrap(),
            final_bytes
        );
        assert!(!stage.exists() && !journal_stage.exists());
        assert_eq!(fs::read(&unrelated).unwrap(), b"keep");

        // Do not erase even known staged files if any final snapshot is invalid.
        fs::write(dir.join(LOCAL_MUSIC_LIBRARIES_FILE), b"{broken").unwrap();
        fs::write(&stage, b"preserve candidate").unwrap();
        let refused = LocalMediaEngine::new(Some(root.0.clone()));
        assert!(refused.get_backup_libraries().is_err());
        assert_eq!(fs::read(&stage).unwrap(), b"preserve candidate");
        assert_eq!(
            fs::read(dir.join(LOCAL_MUSIC_LIBRARIES_FILE)).unwrap(),
            b"{broken"
        );
        fs::remove_file(dir.join(LOCAL_MUSIC_LIBRARIES_FILE)).unwrap();
        fs::remove_file(&stage).unwrap();

        // A directory is not an orphan file. Keep it and any other staging file.
        fs::create_dir(&stage).unwrap();
        fs::write(&journal_stage, b"keep journal stage").unwrap();
        let obstructed = LocalMediaEngine::new(Some(root.0.clone()));
        assert!(obstructed.get_backup_libraries().is_err());
        assert!(stage.is_dir());
        assert_eq!(fs::read(&journal_stage).unwrap(), b"keep journal stage");
    }

    #[cfg(unix)]
    #[test]
    fn backup_folder_startup_never_removes_or_follows_orphan_stage_symlink() {
        let root = BackupMutationTempDir::new();
        let dir = root.0.join("sources");
        fs::create_dir(&dir).unwrap();
        let external = root.0.join("preserve.txt");
        fs::write(&external, b"outside").unwrap();
        let stage = dir.join(local_stage_name(LOCAL_LIBRARIES_FILE));
        std::os::unix::fs::symlink(&external, &stage).unwrap();
        let opened = LocalMediaEngine::new(Some(root.0.clone()));
        assert!(opened.get_backup_libraries().is_err());
        assert!(fs::symlink_metadata(stage)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read(external).unwrap(), b"outside");
    }

    #[test]
    fn backup_folder_recovery_validates_all_prior_json_and_cross_partition_ids_before_writing() {
        let root = BackupMutationTempDir::new();
        let dir = root.0.join("sources");
        fs::create_dir(&dir).unwrap();
        let media = root.0.join("media");
        fs::create_dir(&media).unwrap();
        let movie = authored_backup_library(&media, "authored", LocalMediaType::Movies);
        let music = authored_backup_library(&media, "authored", LocalMediaType::Music);
        let old_movie = serde_json::to_string(&vec![movie.clone()]).unwrap();
        let old_music = serde_json::to_string(&vec![music.clone()]).unwrap();
        let final_legacy = "[]";
        let final_music = "  [] ";
        fs::write(dir.join(LOCAL_LIBRARIES_FILE), final_legacy).unwrap();
        fs::write(dir.join(LOCAL_MUSIC_LIBRARIES_FILE), final_music).unwrap();
        let marker = dir.join(LOCAL_TRANSACTION_FILE);
        for (legacy, music, index) in [
            (old_movie.clone(), "{malformed".to_owned(), None),
            (old_movie.clone(), old_music.clone(), None),
            (old_music.clone(), "[]".to_owned(), None),
            (old_movie.clone(), "[]".to_owned(), Some("{}".to_owned())),
        ] {
            let journal = LocalTransaction {
                version: LOCAL_TRANSACTION_VERSION,
                entries: vec![
                    LocalTransactionEntry {
                        name: LOCAL_LIBRARIES_FILE.to_owned(),
                        previous: Some(legacy),
                    },
                    LocalTransactionEntry {
                        name: LOCAL_MUSIC_LIBRARIES_FILE.to_owned(),
                        previous: Some(music),
                    },
                    LocalTransactionEntry {
                        name: LOCAL_CATALOGUE_FILE.to_owned(),
                        previous: index,
                    },
                ],
            };
            let bytes = serde_json::to_vec(&journal).unwrap();
            fs::write(&marker, &bytes).unwrap();
            let opened = LocalMediaEngine::new(Some(root.0.clone()));
            assert!(opened.get_backup_libraries().is_err());
            assert_eq!(
                fs::read_to_string(dir.join(LOCAL_LIBRARIES_FILE)).unwrap(),
                final_legacy
            );
            assert_eq!(
                fs::read_to_string(dir.join(LOCAL_MUSIC_LIBRARIES_FILE)).unwrap(),
                final_music
            );
            assert_eq!(fs::read(&marker).unwrap(), bytes);
            assert!(!dir.join(LOCAL_CATALOGUE_FILE).exists());
        }
    }

    #[test]
    fn local_art_roles_reject_legacy_stem_substitution_and_accept_exact_backdrop() {
        let temp = BackupMutationTempDir::new();
        let folder = temp.0.join("movies");
        let movie = folder.join("A Film (2024)");
        fs::create_dir_all(&movie).unwrap();
        fs::write(movie.join("Film.2024.mp4"), b"video").unwrap();
        let poster = b"\xff\xd8\xffposter";
        let backdrop = b"\x89PNG\r\n\x1a\nbackdrop";
        fs::write(movie.join("Film.2024-poster.jpg"), poster).unwrap();
        let engine = LocalMediaEngine::new(Some(temp.0.join("state")));
        engine
            .save_library(authored_backup_library(
                &folder,
                "movie_role",
                LocalMediaType::Movies,
            ))
            .unwrap();
        engine.scan_library("movie_role").unwrap();
        let row = engine.get_catalogue().movies[0].clone();
        assert!(row.backdrop_path.is_none());
        assert_eq!(
            engine.read_local_artwork(&row.id, "poster").unwrap().bytes,
            poster
        );
        // Simulate a historical *durable* catalogue from the former scanner.
        // Reload it as a cold engine; do not bypass the existing save-time
        // memory/disk consistency guard by mutating only one copy.
        let mut legacy = engine.get_catalogue();
        legacy.movies[0].backdrop_path = row.art_path.clone();
        let index_path = engine.dir.as_ref().unwrap().join(LOCAL_CATALOGUE_FILE);
        fs::write(index_path, serde_json::to_string_pretty(&legacy).unwrap()).unwrap();
        drop(engine);
        let engine = LocalMediaEngine::new(Some(temp.0.join("state")));
        assert_eq!(engine.get_catalogue().movies[0].backdrop_path, row.art_path);
        assert!(engine.read_local_artwork(&row.id, "backdrop").is_none());
        fs::write(movie.join("Film.2024-backdrop.png"), backdrop).unwrap();
        engine.scan_library("movie_role").unwrap();
        assert_eq!(
            engine
                .read_local_artwork(&row.id, "backdrop")
                .unwrap()
                .bytes,
            backdrop
        );
    }

    #[test]
    fn local_art_owner_refuses_duplicate_ids_and_stale_library_definition() {
        let temp = BackupMutationTempDir::new();
        let first = temp.0.join("first");
        let second = temp.0.join("second");
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        fs::write(first.join("Film.2024.mp4"), b"video").unwrap();
        fs::write(first.join("poster.jpg"), b"\xff\xd8\xffposter").unwrap();
        let engine = LocalMediaEngine::new(Some(temp.0.join("state")));
        engine
            .save_library(authored_backup_library(
                &first,
                "first",
                LocalMediaType::Movies,
            ))
            .unwrap();
        engine.scan_library("first").unwrap();
        let id = engine.get_catalogue().movies[0].id.clone();
        // Another configured library allows the same root but has not scanned.
        engine
            .save_library(authored_backup_library(
                &first,
                "other",
                LocalMediaType::Movies,
            ))
            .unwrap();
        assert!(engine.read_local_artwork(&id, "poster").is_some());
        engine
            .save_library(authored_backup_library(
                &second,
                "first",
                LocalMediaType::Movies,
            ))
            .unwrap();
        assert!(engine.read_local_artwork(&id, "poster").is_none());
        // Exact path hash collision from overlapping scanned libraries.
        engine
            .save_library(authored_backup_library(
                &first,
                "first",
                LocalMediaType::Movies,
            ))
            .unwrap();
        engine.scan_library("other").unwrap();
        assert_eq!(
            engine
                .get_catalogue()
                .movies
                .iter()
                .filter(|m| m.id == id)
                .count(),
            2
        );
        assert!(engine.read_local_artwork(&id, "poster").is_none());
        crate::fetch::test_support::run(async {
            assert_eq!(
                engine
                    .serve("GET", &format!("/local/{id}/art"), None, &[])
                    .await
                    .status,
                404
            );
        });
    }

    #[cfg(unix)]
    #[test]
    fn local_art_descriptor_refuses_symlink_leaf_ancestor_and_fifo() {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::symlink;
        let temp = BackupMutationTempDir::new();
        let folder = temp.0.join("owned");
        let movie = folder.join("Film");
        let outside = temp.0.join("outside");
        fs::create_dir_all(&movie).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(movie.join("Film.2024.mp4"), b"video").unwrap();
        fs::write(movie.join("poster.jpg"), b"\xff\xd8\xffposter").unwrap();
        fs::write(outside.join("poster.jpg"), b"\x89PNG\r\n\x1a\noutside").unwrap();
        let engine = LocalMediaEngine::new(Some(temp.0.join("state")));
        engine
            .save_library(authored_backup_library(
                &folder,
                "own",
                LocalMediaType::Movies,
            ))
            .unwrap();
        engine.scan_library("own").unwrap();
        let id = engine.get_catalogue().movies[0].id.clone();
        assert!(engine.read_local_artwork(&id, "poster").is_some());
        let poster = movie.join("poster.jpg");
        fs::remove_file(&poster).unwrap();
        symlink(outside.join("poster.jpg"), &poster).unwrap();
        assert!(engine.read_local_artwork(&id, "poster").is_none());
        fs::remove_file(&poster).unwrap();
        let fifo = CString::new(poster.as_os_str().as_bytes()).unwrap();
        // SAFETY: a unique temporary fixture path in the test-owned directory.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        assert!(engine.read_local_artwork(&id, "poster").is_none());
        fs::remove_file(&poster).unwrap();
        fs::rename(&movie, folder.join("former")).unwrap();
        symlink(&outside, &movie).unwrap();
        assert!(engine.read_local_artwork(&id, "poster").is_none());
        crate::fetch::test_support::run(async {
            assert_eq!(
                engine
                    .serve("GET", &format!("/local/{id}/poster"), None, &[])
                    .await
                    .status,
                404
            );
        });
    }

    #[test]
    fn backup_folder_journal_install_never_replaces_existing_marker() {
        let root = BackupMutationTempDir::new();
        let stage = root.0.join("stage");
        let marker = root.0.join("marker");
        local_write_new(&stage, b"new candidate").unwrap();
        local_write_new(&marker, b"existing authority").unwrap();
        assert!(install_local_journal(&stage, &marker).is_err());
        assert_eq!(fs::read(&marker).unwrap(), b"existing authority");
        assert_eq!(fs::read(&stage).unwrap(), b"new candidate");
    }
}
