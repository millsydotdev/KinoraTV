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

#[derive(Debug, Clone, Serialize, Deserialize)]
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

#[derive(Clone)]
pub struct LocalMediaEngine {
    dir: Option<PathBuf>,
    libraries: Arc<Mutex<Vec<LocalLibrary>>>,
    catalogue: Arc<Mutex<LocalMediaCatalogue>>,
    fingerprints: Arc<Mutex<HashMap<String, FolderFingerprint>>>,
}

impl LocalMediaEngine {
    pub fn new(app_data_dir: Option<PathBuf>) -> Self {
        let dir = app_data_dir.map(|p| p.join("sources"));
        let mut engine = Self {
            dir,
            libraries: Arc::new(Mutex::new(Vec::new())),
            catalogue: Arc::new(Mutex::new(LocalMediaCatalogue::default())),
            fingerprints: Arc::new(Mutex::new(HashMap::new())),
        };
        engine.load();
        engine
    }

    fn load(&mut self) {
        if let Some(ref d) = self.dir {
            let lib_file = d.join("local_libraries.json");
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

    fn save_libraries(&self) -> Result<(), IngestError> {
        let dir = match &self.dir {
            Some(d) => d,
            None => return Ok(()),
        };
        fs::create_dir_all(dir).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Failed to create storage directory.")
        })?;

        let (music, legacy): (Vec<_>, Vec<_>) = self
            .get_libraries()
            .into_iter()
            .partition(|library| library.media_type == LocalMediaType::Music);
        for (name, libraries) in [
            ("local_libraries.json", legacy),
            ("local_music_libraries.json", music),
        ] {
            if name == "local_music_libraries.json"
                && libraries.is_empty()
                && !dir.join(name).exists()
            {
                continue;
            }
            let json = serde_json::to_string_pretty(&libraries).map_err(|_| {
                IngestError::new(ErrorCode::Storage, "Failed to serialise library list.")
            })?;
            let tmp = dir.join(format!("{name}.tmp"));
            fs::write(&tmp, json).map_err(|_| {
                IngestError::new(ErrorCode::Storage, "Failed to write temp libraries.")
            })?;
            fs::rename(&tmp, dir.join(name))
                .map_err(|_| IngestError::new(ErrorCode::Storage, "Failed to commit libraries."))?;
        }
        Ok(())
    }

    fn save_catalogue(&self) -> Result<(), IngestError> {
        let dir = match &self.dir {
            Some(d) => d,
            None => return Ok(()),
        };
        fs::create_dir_all(dir).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Failed to create storage directory.")
        })?;

        let cat = self.get_catalogue();
        let json = serde_json::to_string_pretty(&cat).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Failed to serialise media catalogue.")
        })?;

        let path = dir.join("local_catalogue.json");
        let tmp = dir.join("local_catalogue.json.tmp");
        fs::write(&tmp, json)
            .map_err(|_| IngestError::new(ErrorCode::Storage, "Failed to write temp catalogue."))?;
        fs::rename(&tmp, &path)
            .map_err(|_| IngestError::new(ErrorCode::Storage, "Failed to commit catalogue."))?;
        Ok(())
    }

    pub fn get_libraries(&self) -> Vec<LocalLibrary> {
        self.libraries
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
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
                let path = PathBuf::from(folder).canonicalize().map_err(|_| {
                    IngestError::new(ErrorCode::Storage, "Media folder is unavailable.")
                })?;
                if !path.is_dir() {
                    return Err(IngestError::new(
                        ErrorCode::Storage,
                        "Media folder must be a directory.",
                    ));
                }
                Ok(path.to_string_lossy().to_string())
            })
            .collect::<Result<_, _>>()?;

        {
            let mut libs = self.libraries.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(pos) = libs.iter().position(|l| l.id == library.id) {
                libs[pos] = library.clone();
            } else {
                libs.push(library.clone());
            }
        }

        self.save_libraries()?;
        Ok(library)
    }

    pub fn delete_library(&self, library_id: &str) -> Result<bool, IngestError> {
        {
            let mut libs = self.libraries.lock().unwrap_or_else(|p| p.into_inner());
            libs.retain(|l| l.id != library_id);
        }
        self.save_libraries()?;

        {
            let mut cat = self.catalogue.lock().unwrap_or_else(|p| p.into_inner());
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
        self.save_catalogue()?;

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

        let (items_indexed, items_removed) = {
            let mut cat = self.catalogue.lock().unwrap_or_else(|p| p.into_inner());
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

        // Update library last_scanned_at timestamp
        {
            let mut libs = self.libraries.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(l) = libs.iter_mut().find(|l| l.id == library_id) {
                l.last_scanned_at = Some(now_secs());
            }
        }

        self.save_libraries()?;
        self.save_catalogue()?;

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
        let art_path = find_sibling_artwork(file_path, POSTER_NAMES);
        let backdrop_path = find_sibling_artwork(file_path, BACKDROP_NAMES);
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
        let art_path = find_sibling_artwork(file_path, &["still.jpg", "thumb.jpg"]);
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
        const MAX_LOCAL_ART_BYTES: u64 = 5 * 1024 * 1024;
        if !matches!(variant, "poster" | "backdrop" | "still") {
            return None;
        }
        let cat = self.get_catalogue();
        let art_path = if let Some(m) = cat.movies.iter().find(|m| m.id == media_id) {
            match variant {
                "poster" => m.art_path.as_deref(),
                "backdrop" => m.backdrop_path.as_deref(),
                _ => None,
            }
        } else if let Some(s) = cat.series.iter().find(|s| s.id == media_id) {
            match variant {
                "poster" => s.art_path.as_deref(),
                "backdrop" => s.backdrop_path.as_deref(),
                _ => None,
            }
        } else if let Some(e) = cat
            .series
            .iter()
            .flat_map(|s| &s.seasons)
            .flat_map(|sn| &sn.episodes)
            .find(|e| e.id == media_id)
        {
            (variant == "still")
                .then_some(e.art_path.as_deref())
                .flatten()
        } else {
            None
        }?;

        let art_buf = PathBuf::from(art_path);
        if !self.is_path_in_library(&art_buf) || !art_buf.is_file() {
            return None;
        }
        let meta = fs::metadata(&art_buf).ok()?;
        if meta.len() == 0 || meta.len() > MAX_LOCAL_ART_BYTES {
            return None;
        }
        let bytes = fs::read(&art_buf).ok()?;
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

        let cat = self.get_catalogue();

        if file_type == "art" || file_type == "poster" || file_type == "backdrop" {
            let art_path_opt = if let Some(m) = cat.movies.iter().find(|m| m.id == media_id) {
                if file_type == "backdrop" {
                    m.backdrop_path.as_deref()
                } else {
                    m.art_path.as_deref()
                }
            } else if let Some(s) = cat.series.iter().find(|s| s.id == media_id) {
                if file_type == "backdrop" {
                    s.backdrop_path.as_deref()
                } else {
                    s.art_path.as_deref()
                }
            } else if let Some(e) = cat
                .series
                .iter()
                .flat_map(|s| &s.seasons)
                .flat_map(|sn| &sn.episodes)
                .find(|e| e.id == media_id)
            {
                (file_type == "art")
                    .then_some(e.art_path.as_deref())
                    .flatten()
            } else {
                None
            };

            if let Some(art_path) = art_path_opt {
                let art_buf = PathBuf::from(art_path);
                if self.is_path_in_library(&art_buf) && art_buf.is_file() {
                    if let Ok(bytes) = fs::read(&art_buf) {
                        let ext = art_buf
                            .extension()
                            .and_then(|e| e.to_str())
                            .unwrap_or("")
                            .to_lowercase();
                        let mime = match ext.as_str() {
                            "png" => "image/png",
                            "webp" => "image/webp",
                            "gif" => "image/gif",
                            _ => "image/jpeg",
                        };
                        return LocalMediaReply {
                            status: 200,
                            headers: vec![
                                ("content-type", mime.into()),
                                ("cache-control", "max-age=86400".into()),
                                ("access-control-allow-origin", "*".into()),
                            ],
                            body: bytes,
                        };
                    }
                }
            }

            return LocalMediaReply {
                status: 404,
                headers: vec![("content-type", "text/plain".into())],
                body: b"Artwork not found".to_vec(),
            };
        }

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

fn find_sibling_artwork(file_path: &Path, names: &[&str]) -> Option<String> {
    let parent = file_path.parent()?;
    let stem = file_path.file_stem()?.to_str()?;

    for ext in &["jpg", "jpeg", "png", "webp"] {
        let candidate = parent.join(format!("{stem}-poster.{ext}"));
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
        let candidate2 = parent.join(format!("{stem}.{ext}"));
        if candidate2.is_file() {
            return Some(candidate2.to_string_lossy().to_string());
        }
    }

    find_artwork_in_dir(parent, names)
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
        tauri::async_runtime::block_on(async {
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

        tauri::async_runtime::block_on(async {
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

        tauri::async_runtime::block_on(async {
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
}
