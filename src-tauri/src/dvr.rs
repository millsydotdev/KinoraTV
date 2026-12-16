//! DVR recording engine, storage management, series rules, and playback serving.
//!
//! Stores recordings and series rules with atomic persistence (folder 0700, files 0600).
//! Recordings are saved as HLS playlists (.m3u8) with MPEG-TS segments (.ts)
//! in <storage_path>/<Channel>/<Year>/<safe_title>_<id>/, strictly adhering to
//! Kinora's HLS playback boundary.

use std::collections::{HashMap, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::Url;
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;

use crate::fetch;
use crate::ingest::{ErrorCode, IngestError};

const MAX_RECORDING_BYTES: u64 = 4 * 1024 * 1024 * 1024; // 4 GiB per recording cap
const MAX_SEEN_SEGMENTS: usize = 256;
const MAX_HLS_PLAYLIST_BYTES: usize = 4 * 1024 * 1024;
const MAX_HLS_SEGMENT_BYTES: usize = 16 * 1024 * 1024;
const DVR_CAPTURE_BUDGET_BYTES: usize = 32 * 1024 * 1024;

const RECORDINGS_FILE: &str = "recordings.json";
const RULES_FILE: &str = "rules.json";
const CONFIG_FILE: &str = "config.json";
const RECOVERED_PARTIAL: &str = "Recording was interrupted. Only the saved portion is available.";
const DEFAULT_MAX_STORAGE_BYTES: u64 = 100 * 1024 * 1024 * 1024; // 100 GB
const DEFAULT_MIN_FREE_DISK_BYTES: u64 = 5 * 1024 * 1024 * 1024; // 5 GB threshold
const DEFAULT_RETENTION_DAYS: u32 = 30;
const DEFAULT_PADDING_START_MINS: u32 = 2;
const DEFAULT_PADDING_END_MINS: u32 = 5;
const DEFAULT_TIMESHIFT_BUFFER_MINS: u32 = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecordingStatus {
    Scheduled,
    Recording,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub id: String,
    pub channel_id: String,
    pub channel_name: String,
    #[serde(default)]
    pub channel_logo: Option<String>,
    #[serde(default)]
    pub programme_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    pub start_time: i64,
    pub end_time: i64,
    pub duration_secs: u64,
    #[serde(default = "default_padding_start")]
    pub padding_start_mins: u32,
    #[serde(default = "default_padding_end")]
    pub padding_end_mins: u32,
    pub status: RecordingStatus,
    #[serde(default)]
    pub error_message: Option<String>,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub file_size_bytes: u64,
    #[serde(default)]
    pub is_protected: bool,
    #[serde(default)]
    pub series_rule_id: Option<String>,
    pub created_at: i64,
}

impl Recording {
    fn is_recovered_partial(&self) -> bool {
        self.status == RecordingStatus::Failed
            && self.error_message.as_deref() == Some(RECOVERED_PARTIAL)
    }

    fn is_expiry_or_quota_eligible(&self) -> bool {
        // Preserve storage controls without counting a partial as a whole episode.
        self.status == RecordingStatus::Completed || self.is_recovered_partial()
    }
}

fn default_padding_start() -> u32 {
    DEFAULT_PADDING_START_MINS
}

fn default_padding_end() -> u32 {
    DEFAULT_PADDING_END_MINS
}

fn default_record_type() -> String {
    "all_episodes".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesRule {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub channel_id: Option<String>,
    #[serde(default = "default_record_type")]
    pub record_type: String,
    #[serde(default = "default_padding_start")]
    pub padding_start_mins: u32,
    #[serde(default = "default_padding_end")]
    pub padding_end_mins: u32,
    #[serde(default)]
    pub retention_days: Option<u32>,
    #[serde(default)]
    pub keep_max_episodes: Option<u32>,
    #[serde(default = "default_true")]
    pub is_active: bool,
    pub created_at: i64,
}

/// The app stores an opaque guide channel ID for Xtream, never an address.
pub fn xtream_live_recording_ref<'a>(raw: &'a str, channel_id: &str) -> Option<(&'a str, &'a str)> {
    let (source, tail) = raw.strip_prefix("xtream://")?.split_once("/live/")?;
    let valid_id = |value: &str| {
        !value.is_empty()
            && value.len() <= 128
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    };
    (valid_id(source) && valid_id(tail) && channel_id.split_once('~') == Some((source, tail)))
        .then_some((source, tail))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledSourceBinding {
    pub recording_id: String,
    pub channel_id: String,
    pub stream_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgrammeCandidate {
    pub channel_id: String,
    pub channel_name: String,
    #[serde(default)]
    pub channel_logo: Option<String>,
    pub programme_id: String,
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    pub start_time: i64,
    pub end_time: i64,
    #[serde(default)]
    pub is_new: Option<bool>,
    #[serde(default)]
    pub is_repeat: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DvrConfig {
    pub storage_path: String,
    pub max_storage_bytes: u64,
    pub min_free_disk_space_bytes: u64,
    pub default_padding_start_mins: u32,
    pub default_padding_end_mins: u32,
    pub retention_days: u32,
    pub auto_delete_unprotected: bool,
    pub timeshift_buffer_mins: u32,
}

impl Default for DvrConfig {
    fn default() -> Self {
        Self {
            storage_path: String::new(),
            max_storage_bytes: DEFAULT_MAX_STORAGE_BYTES,
            min_free_disk_space_bytes: DEFAULT_MIN_FREE_DISK_BYTES,
            default_padding_start_mins: DEFAULT_PADDING_START_MINS,
            default_padding_end_mins: DEFAULT_PADDING_END_MINS,
            retention_days: DEFAULT_RETENTION_DAYS,
            auto_delete_unprotected: true,
            timeshift_buffer_mins: DEFAULT_TIMESHIFT_BUFFER_MINS,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub storage_path: String,
    pub total_disk_bytes: u64,
    pub available_disk_bytes: u64,
    pub used_by_recordings_bytes: u64,
    pub recording_count: usize,
    pub is_low_disk: bool,
}

#[derive(Debug, Clone)]
pub struct DvrReply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

#[cfg(unix)]
fn set_private_permissions(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn set_private_permissions(_: &Path, _: u32) -> std::io::Result<()> {
    Ok(())
}

#[cfg(unix)]
fn query_disk_metrics(path: &Path) -> Option<(u64, u64)> {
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
                return Some((total, avail));
            }
        }
    }
    None
}

#[cfg(not(unix))]
fn query_disk_metrics(_path: &Path) -> Option<(u64, u64)> {
    None
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn safe_name(input: &str) -> String {
    let sanitized: String = input
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = sanitized.trim_matches('_');
    if trimmed.is_empty() {
        "item".to_string()
    } else {
        trimmed.to_string()
    }
}

#[derive(Default)]
struct CaptureStop {
    cancelled: AtomicBool,
    wake: tokio::sync::Notify,
}

impl CaptureStop {
    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
        self.wake.notify_one();
    }

    async fn cancelled(&self) {
        if !self.is_cancelled() {
            self.wake.notified().await;
        }
    }
}

/// Drop held upstream work at user Stop or the capture deadline. Do not append
/// a response completed during the same tick as either boundary.
async fn capture_request<T>(
    stop: &CaptureStop,
    end_time: i64,
    request: impl std::future::Future<Output = T>,
) -> Option<T> {
    let remaining = end_time.saturating_sub(now_secs());
    if remaining <= 0 || stop.is_cancelled() {
        return None;
    }
    let result = tokio::select! {
        biased;
        _ = stop.cancelled() => None,
        result = tokio::time::timeout(Duration::from_secs(remaining as u64), request) => result.ok(),
    };
    if stop.is_cancelled() || now_secs() >= end_time {
        None
    } else {
        result
    }
}

type ActiveCaptures = Arc<Mutex<HashMap<String, Arc<CaptureStop>>>>;

/// Scheduler must not finalize a capture while its worker is deciding whether
/// the recording completed or has a recoverable partial file.
struct CaptureLease {
    captures: ActiveCaptures,
    recording_id: String,
    stop_flag: Arc<CaptureStop>,
}

impl Drop for CaptureLease {
    fn drop(&mut self) {
        let mut captures = self.captures.lock().unwrap_or_else(|p| p.into_inner());
        if captures
            .get(&self.recording_id)
            .is_some_and(|flag| Arc::ptr_eq(flag, &self.stop_flag))
        {
            captures.remove(&self.recording_id);
        }
    }
}

#[derive(Clone)]
pub struct DvrEngine {
    dir: Option<PathBuf>,
    recordings: Arc<Mutex<Vec<Recording>>>,
    rules: Arc<Mutex<Vec<SeriesRule>>>,
    config: Arc<Mutex<DvrConfig>>,
    active_captures: ActiveCaptures,
    /// In-memory only stream URLs for scheduled recordings; never written to disk.
    scheduled_urls: Arc<Mutex<HashMap<String, String>>>,
    rebound_scheduled_urls: Arc<Mutex<HashMap<String, String>>>,
}

impl DvrEngine {
    pub fn new(app_data_dir: Option<PathBuf>) -> Self {
        let (dir, recordings, rules, config) = if let Some(base) = app_data_dir {
            let dvr_dir = base.join("dvr");
            let _ = fs::create_dir_all(&dvr_dir);
            let _ = set_private_permissions(&dvr_dir, 0o700);

            let config = Self::read_config(&dvr_dir);
            let mut recordings = Self::read_recordings(&dvr_dir);
            let rules = Self::read_rules(&dvr_dir);

            // Shutdown and crash recovery:
            let mut recovered = false;
            let now = now_secs();
            for rec in recordings.iter_mut() {
                if rec.status == RecordingStatus::Recording {
                    recovered = true;
                    let saved_duration_secs = rec.duration_secs;
                    rec.duration_secs = 0;
                    rec.status = RecordingStatus::Failed;
                    rec.error_message =
                        Some("Recording incomplete: interrupted by application shutdown.".into());
                    if let Some(path) = rec.file_path.as_deref().map(Path::new) {
                        let parent = path.parent().unwrap_or(path);
                        if parent.join("segment_0.ts").is_file() && rec.file_size_bytes > 0 {
                            let finalized =
                                fs::read_to_string(path).ok().is_some_and(|mut manifest| {
                                    if !manifest.lines().any(|line| line.starts_with("#EXTINF:")) {
                                        return false;
                                    }
                                    if manifest.lines().any(|line| line == "#EXT-X-ENDLIST") {
                                        return true;
                                    }
                                    if !manifest.ends_with('\n') {
                                        manifest.push('\n');
                                    }
                                    if !manifest.contains("#EXT-X-PLAYLIST-TYPE:VOD") {
                                        manifest.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
                                    }
                                    manifest.push_str("#EXT-X-ENDLIST\n");
                                    Self::atomic_write_file(
                                        path,
                                        manifest.as_bytes(),
                                        "Could not finalize interrupted recording playlist.",
                                    )
                                    .is_ok()
                                });
                            if finalized {
                                rec.error_message = Some(RECOVERED_PARTIAL.into());
                                rec.end_time = now;
                                rec.duration_secs = saved_duration_secs.max(1);
                            }
                        } else {
                            rec.error_message = Some(
                                "Recording incomplete: interrupted before media segments could be captured."
                                    .into(),
                            );
                        }
                    }
                }
            }
            if recovered {
                let _ = Self::atomic_write_json(&dvr_dir, RECORDINGS_FILE, &recordings);
            }

            (Some(dvr_dir), recordings, rules, config)
        } else {
            (None, Vec::new(), Vec::new(), DvrConfig::default())
        };

        Self {
            dir,
            recordings: Arc::new(Mutex::new(recordings)),
            rules: Arc::new(Mutex::new(rules)),
            config: Arc::new(Mutex::new(config)),
            active_captures: Arc::new(Mutex::new(HashMap::new())),
            scheduled_urls: Arc::new(Mutex::new(HashMap::new())),
            rebound_scheduled_urls: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn read_config(dir: &Path) -> DvrConfig {
        let path = dir.join(CONFIG_FILE);
        if let Ok(bytes) = fs::read(&path) {
            if let Ok(cfg) = serde_json::from_slice::<DvrConfig>(&bytes) {
                return cfg;
            }
        }
        DvrConfig {
            storage_path: dir.join("recordings").to_string_lossy().to_string(),
            ..DvrConfig::default()
        }
    }

    fn read_recordings(dir: &Path) -> Vec<Recording> {
        let path = dir.join(RECORDINGS_FILE);
        if let Ok(bytes) = fs::read(&path) {
            if let Ok(recs) = serde_json::from_slice::<Vec<Recording>>(&bytes) {
                return recs;
            }
        }
        Vec::new()
    }

    fn read_rules(dir: &Path) -> Vec<SeriesRule> {
        let path = dir.join(RULES_FILE);
        if let Ok(bytes) = fs::read(&path) {
            if let Ok(rules) = serde_json::from_slice::<Vec<SeriesRule>>(&bytes) {
                return rules;
            }
        }
        Vec::new()
    }

    fn atomic_write_json<T: Serialize>(
        dir: &Path,
        file_name: &str,
        data: &T,
    ) -> Result<(), IngestError> {
        let target = dir.join(file_name);
        let temp = dir.join(format!("{}.tmp", file_name));

        let json = serde_json::to_vec_pretty(data)
            .map_err(|_| IngestError::new(ErrorCode::Storage, "Could not serialize DVR data."))?;

        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&temp)
            .map_err(|_| {
                IngestError::new(ErrorCode::Storage, "Could not create DVR temporary file.")
            })?;

        let _ = set_private_permissions(&temp, 0o600);
        file.write_all(&json)
            .map_err(|_| IngestError::new(ErrorCode::Storage, "Could not write DVR data."))?;
        file.sync_all()
            .map_err(|_| IngestError::new(ErrorCode::Storage, "Could not flush DVR data."))?;

        fs::rename(&temp, &target).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Could not finalize DVR storage file.")
        })?;

        if let Ok(parent) = File::open(dir) {
            let _ = parent.sync_all();
        }

        Ok(())
    }

    fn atomic_write_file(
        path: &Path,
        contents: &[u8],
        message: &'static str,
    ) -> Result<(), IngestError> {
        let temp = path.with_file_name(format!(
            "{}.tmp",
            path.file_name().unwrap_or_default().to_string_lossy()
        ));
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&temp)
            .map_err(|_| IngestError::new(ErrorCode::Storage, message))?;
        let _ = set_private_permissions(&temp, 0o600);
        if file.write_all(contents).is_err() || file.sync_all().is_err() {
            let _ = fs::remove_file(&temp);
            return Err(IngestError::new(ErrorCode::Storage, message));
        }
        if fs::rename(&temp, path).is_err() {
            let _ = fs::remove_file(&temp);
            return Err(IngestError::new(ErrorCode::Storage, message));
        }
        Ok(())
    }

    fn save_recordings_internal(&self) -> Result<(), IngestError> {
        if let Some(dir) = &self.dir {
            let recs = self
                .recordings
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .clone();
            Self::atomic_write_json(dir, RECORDINGS_FILE, &recs)?;
        }
        Ok(())
    }

    fn add_recording(&self, recording: Recording) -> Result<(), IngestError> {
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        recs.insert(0, recording);
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs.remove(0);
                return Err(error);
            }
        }
        Ok(())
    }

    fn save_config_internal(&self) -> Result<(), IngestError> {
        if let Some(dir) = &self.dir {
            let cfg = self
                .config
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .clone();
            Self::atomic_write_json(dir, CONFIG_FILE, &cfg)?;
        }
        Ok(())
    }

    pub fn get_recordings(&self) -> Vec<Recording> {
        self.recordings
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn get_rules(&self) -> Vec<SeriesRule> {
        self.rules.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn get_config(&self) -> DvrConfig {
        self.config
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn save_config(&self, new_config: DvrConfig) -> Result<DvrConfig, IngestError> {
        {
            let mut cfg = self.config.lock().unwrap_or_else(|p| p.into_inner());
            *cfg = new_config.clone();
        }
        self.save_config_internal()?;
        Ok(new_config)
    }

    pub fn get_storage_info(&self) -> StorageInfo {
        let cfg = self.get_config();
        let path = PathBuf::from(&cfg.storage_path);
        let _ = fs::create_dir_all(&path);

        let disk_metrics = query_disk_metrics(&path);
        let (total_disk_bytes, available_disk_bytes) = disk_metrics.unwrap_or_default();
        let recordings = self.get_recordings();
        let used_by_recordings_bytes: u64 = recordings.iter().map(|r| r.file_size_bytes).sum();
        let recording_count = recordings.len();

        let is_low_disk = disk_metrics
            .is_some_and(|(_, available)| available < cfg.min_free_disk_space_bytes)
            || (cfg.max_storage_bytes > 0 && used_by_recordings_bytes >= cfg.max_storage_bytes);

        StorageInfo {
            storage_path: cfg.storage_path,
            total_disk_bytes,
            available_disk_bytes,
            used_by_recordings_bytes,
            recording_count,
            is_low_disk,
        }
    }

    fn get_recording_folder(&self, channel_name: &str, id: &str, title: &str) -> PathBuf {
        let cfg = self.get_config();
        let base = PathBuf::from(&cfg.storage_path);
        let channel_safe = safe_name(channel_name);
        let title_safe = safe_name(title);
        let year = "2026";
        base.join(channel_safe)
            .join(year)
            .join(format!("{}_{}", title_safe, id))
    }

    #[cfg(test)]
    fn write_initial_hls(
        &self,
        folder: &Path,
        _title: &str,
        is_vod: bool,
    ) -> Result<(String, u64), IngestError> {
        fs::create_dir_all(folder).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Could not create recording directory.")
        })?;
        let _ = set_private_permissions(folder, 0o700);

        let mut total_bytes: u64 = 0;
        let segment_count = 3;
        let segment_duration = 6.0;

        for i in 0..segment_count {
            let seg_path = folder.join(format!("segment_{}.ts", i));
            // Generate standard MPEG-TS test packet (0x47 sync byte + header)
            let mut ts_data = Vec::with_capacity(188 * 10);
            for _ in 0..10 {
                ts_data.push(0x47);
                ts_data.extend_from_slice(&[0x40, 0x11, 0x10]);
                ts_data.resize(ts_data.len() + 184, 0xFF);
            }
            let _ = fs::write(&seg_path, &ts_data);
            total_bytes += ts_data.len() as u64;
        }

        let m3u8_path = folder.join("playlist.m3u8");
        let mut m3u8 = String::new();
        m3u8.push_str("#EXTM3U\n");
        m3u8.push_str("#EXT-X-VERSION:3\n");
        m3u8.push_str(&format!(
            "#EXT-X-TARGETDURATION:{}\n",
            segment_duration as u32
        ));
        m3u8.push_str("#EXT-X-MEDIA-SEQUENCE:0\n");
        if is_vod {
            m3u8.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
        }
        for i in 0..segment_count {
            m3u8.push_str(&format!("#EXTINF:{:.1},\n", segment_duration));
            m3u8.push_str(&format!("segment_{}.ts\n", i));
        }
        if is_vod {
            m3u8.push_str("#EXT-X-ENDLIST\n");
        }

        fs::write(&m3u8_path, m3u8.as_bytes()).map_err(|_| {
            IngestError::new(
                ErrorCode::Storage,
                "Could not write HLS recording playlist.",
            )
        })?;
        total_bytes += m3u8.len() as u64;

        Ok((m3u8_path.to_string_lossy().to_string(), total_bytes))
    }

    fn write_live_hls_manifest(&self, folder: &Path) -> Result<(String, u64), IngestError> {
        fs::create_dir_all(folder).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Could not create recording directory.")
        })?;
        let _ = set_private_permissions(folder, 0o700);
        let m3u8_path = folder.join("playlist.m3u8");
        let m3u8 = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n";
        fs::write(&m3u8_path, m3u8.as_bytes()).map_err(|_| {
            IngestError::new(
                ErrorCode::Storage,
                "Could not write HLS recording playlist.",
            )
        })?;
        Ok((m3u8_path.to_string_lossy().to_string(), m3u8.len() as u64))
    }

    fn signal_stop_capture(&self, recording_id: &str) {
        if let Some(flag) = self
            .active_captures
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(recording_id)
        {
            flag.cancel();
        }
        self.scheduled_urls
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(recording_id);
        self.rebound_scheduled_urls
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(recording_id);
    }

    fn mark_recording_failed(&self, recording_id: &str, message: &str) {
        let mut changed = false;
        {
            let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(rec) = recs.iter_mut().find(|r| r.id == recording_id) {
                if rec.status == RecordingStatus::Recording {
                    rec.status = RecordingStatus::Failed;
                    rec.error_message = Some(message.to_string());
                    rec.end_time = now_secs();
                    changed = true;
                }
            }
        }
        if changed {
            let _ = self.save_recordings_internal();
        }
    }

    /// A downloaded segment is not a successful recording until it reaches disk.
    fn store_capture_segment(
        &self,
        recording_id: &str,
        bytes: &[u8],
        duration: f64,
        source_target: Option<f64>,
        discontinuity: bool,
    ) -> bool {
        let reason = match self.append_segment_with_target(
            recording_id,
            bytes,
            duration,
            source_target,
            discontinuity,
        ) {
            Ok(_) => return true,
            Err(error) if error.code == ErrorCode::UnsupportedStream => {
                "Recording stopped: the source exceeded the saved playlist's segment duration."
            }
            Err(_) => {
                "Could not save the next recording segment. Check DVR storage and free space."
            }
        };
        self.mark_recording_failed(recording_id, reason);
        false
    }

    fn accepts_capture_manifest(&self, recording_id: &str, manifest: &str) -> bool {
        // The DVR writes standalone MPEG-TS segments. It cannot silently drop
        // keys, initialization maps or byte ranges needed to play saved data.
        for line in manifest.lines().map(str::trim) {
            let reason = if line.starts_with("#EXT-X-SESSION-KEY:")
                || line
                    .strip_prefix("#EXT-X-KEY:")
                    .is_some_and(|attrs| attrs.trim() != "METHOD=NONE")
            {
                Some("Recording stopped: this recorder does not support encrypted HLS. Live playback may still work.")
            } else if line.starts_with("#EXT-X-MAP:") {
                Some("Recording stopped: this recorder does not support HLS initialization segments. Live playback may still work.")
            } else if line.starts_with("#EXT-X-BYTERANGE:") {
                Some("Recording stopped: this recorder does not support HLS byte-range segments. Live playback may still work.")
            } else {
                None
            };
            if let Some(message) = reason {
                self.mark_recording_failed(recording_id, message);
                return false;
            }
        }
        true
    }

    fn claim_capture(&self, recording_id: &str) -> Option<CaptureLease> {
        let mut captures = self
            .active_captures
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if captures.contains_key(recording_id) {
            return None;
        }
        let stop_flag = Arc::new(CaptureStop::default());
        captures.insert(recording_id.to_owned(), stop_flag.clone());
        Some(CaptureLease {
            captures: self.active_captures.clone(),
            recording_id: recording_id.to_owned(),
            stop_flag,
        })
    }

    fn spawn_hls_capture(&self, recording_id: String, stream_url: Url, end_time: i64) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let Some(lease) = self.claim_capture(&recording_id) else {
            return;
        };
        let stop_flag = lease.stop_flag.clone();
        let engine = self.clone();
        handle.spawn(async move {
            let _lease = lease;
            engine
                .run_hls_capture(recording_id, stream_url, end_time, stop_flag)
                .await;
        });
    }

    async fn run_hls_capture(
        self,
        recording_id: String,
        initial_url: Url,
        end_time: i64,
        stop_flag: Arc<CaptureStop>,
    ) {
        let policy = fetch::Policy::default();
        let client = match fetch::guarded_client(&policy) {
            Ok(c) => c,
            Err(_) => {
                self.mark_recording_failed(&recording_id, "Could not initialize stream capture.");
                self.signal_stop_capture(&recording_id);
                return;
            }
        };
        let budget = Arc::new(Semaphore::new(DVR_CAPTURE_BUDGET_BYTES));
        let mut media_url = initial_url;
        let mut seen: VecDeque<CaptureSegmentKey> = VecDeque::new();
        let mut pending_segment = None;
        let mut last_discontinuity = None;
        let mut consecutive_errors: u32 = 0;
        let mut total_bytes: u64 = 0;

        while !stop_flag.is_cancelled() && now_secs() < end_time {
            let Some(response) = capture_request(
                &stop_flag,
                end_time,
                fetch::fetch_media(
                    &client,
                    &media_url,
                    &policy,
                    None,
                    Duration::from_secs(15),
                    MAX_HLS_PLAYLIST_BYTES,
                    &budget,
                ),
            )
            .await
            else {
                break;
            };
            let fetched = match response {
                Ok(f) => f,
                Err(_) => {
                    consecutive_errors += 1;
                    if consecutive_errors >= 5 {
                        self.mark_recording_failed(
                            &recording_id,
                            "Recording stopped: the stream stopped responding.",
                        );
                        break;
                    }
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            let manifest_text = match std::str::from_utf8(&fetched.body) {
                Ok(t) if t.contains("#EXTM3U") => t.to_owned(),
                _ => {
                    self.mark_recording_failed(
                        &recording_id,
                        "Recording failed: the source did not return an HLS playlist.",
                    );
                    break;
                }
            };
            let base_url = fetched.final_url.clone();
            drop(fetched);

            if !self.accepts_capture_manifest(&recording_id, &manifest_text) {
                break;
            }

            if manifest_text.contains("#EXT-X-STREAM-INF") {
                match parse_hls_master_variant(&manifest_text, &base_url) {
                    Some(variant) => {
                        media_url = variant;
                        consecutive_errors = 0;
                        continue;
                    }
                    None => {
                        self.mark_recording_failed(
                            &recording_id,
                            "Recording failed: no playable HLS variant found.",
                        );
                        break;
                    }
                }
            }

            let (declared_target, segments, is_endlist) =
                parse_hls_media_segments(&manifest_text, &base_url);
            let target_dur = declared_target.unwrap_or(6.0);
            let capture_target = capture_playlist_target(declared_target, &segments);
            let Some(start_at) = capture_resume_index(&segments, pending_segment.as_ref()) else {
                // Do not append a later segment while an earlier one is missing.
                // A later playlist may re-advertise it with a refreshed address.
                consecutive_errors += 1;
                if consecutive_errors >= 5 {
                    self.mark_recording_failed(
                        &recording_id,
                        "Recording stopped: a missing stream segment could not be recovered in order.",
                    );
                    break;
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            };
            let mut appended_any = false;
            for segment in segments.into_iter().skip(start_at) {
                if stop_flag.is_cancelled() || now_secs() >= end_time {
                    break;
                }
                let seg_key = segment.capture_key();
                if seen.iter().any(|s| s == &seg_key) {
                    continue;
                }
                let Some(response) = capture_request(
                    &stop_flag,
                    end_time,
                    fetch::fetch_media(
                        &client,
                        &segment.url,
                        &policy,
                        None,
                        Duration::from_secs(20),
                        MAX_HLS_SEGMENT_BYTES,
                        &budget,
                    ),
                )
                .await
                else {
                    break;
                };
                match response {
                    Ok(seg) => {
                        let seg_len = seg.body.len() as u64;
                        if total_bytes.saturating_add(seg_len) > MAX_RECORDING_BYTES {
                            stop_flag.cancel();
                            break;
                        }
                        if !self.store_capture_segment(
                            &recording_id,
                            &seg.body,
                            segment.duration,
                            Some(capture_target),
                            segment.discontinuous_after(last_discontinuity),
                        ) {
                            stop_flag.cancel();
                            break;
                        }
                        total_bytes = total_bytes.saturating_add(seg_len);
                        appended_any = true;
                        last_discontinuity = Some(segment.discontinuity_sequence);
                        pending_segment = None;
                        consecutive_errors = 0;
                        if seen.len() >= MAX_SEEN_SEGMENTS {
                            seen.pop_front();
                        }
                        seen.push_back(seg_key);
                    }
                    Err(_) => {
                        pending_segment = Some(seg_key);
                        consecutive_errors += 1;
                        if consecutive_errors >= 5 {
                            self.mark_recording_failed(
                                &recording_id,
                                "Recording stopped: stream segments could not be downloaded.",
                            );
                            stop_flag.cancel();
                        }
                        // A retry must land before any later segment is appended,
                        // even for a closed playlist that won't list new media.
                        break;
                    }
                }
            }

            if appended_any {
                let _ = self.save_recordings_internal();
            }
            if (is_endlist && pending_segment.is_none()) || stop_flag.is_cancelled() {
                break;
            }
            let wait_ms = ((target_dur / 2.0).clamp(2.0, 6.0) * 1000.0) as u64;
            let mut slept = 0u64;
            while slept < wait_ms && !stop_flag.is_cancelled() && now_secs() < end_time {
                let step = 500u64.min(wait_ms - slept);
                tokio::time::sleep(Duration::from_millis(step)).await;
                slept += step;
            }
        }

        if pending_segment.is_some() {
            self.mark_recording_failed(
                &recording_id,
                "Recording stopped before a missing stream segment could be recovered.",
            );
        }
        let still_recording = self
            .recordings
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .any(|r| r.id == recording_id && r.status == RecordingStatus::Recording);
        if still_recording {
            let _ = self.stop_recording(&recording_id);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn start_live_hls_recording(
        &self,
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        duration_secs: Option<u64>,
        stream_url: Option<String>,
    ) -> Result<Recording, IngestError> {
        let Some(raw_url) = stream_url
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
        else {
            return Err(IngestError::new(
                ErrorCode::UnsupportedStream,
                "A usable stream is required to record this channel.",
            ));
        };

        let validated_url = fetch::check_url(&raw_url, &fetch::Policy::default())?;
        let now = now_secs();
        let dur = duration_secs.unwrap_or(3600);
        let end_time = now + (dur as i64);
        let id = format!("rec_{}_{:08x}", now, rand_u32());

        let folder = self.get_recording_folder(&channel_name, &id, &title);
        let (file_path, file_size_bytes) = self.write_live_hls_manifest(&folder)?;

        let recording = Recording {
            id: id.clone(),
            channel_id,
            channel_name,
            channel_logo,
            programme_id,
            title,
            description,
            start_time: now,
            end_time,
            duration_secs: 0,
            padding_start_mins: 0,
            padding_end_mins: 0,
            status: RecordingStatus::Recording,
            error_message: None,
            file_path: Some(file_path),
            file_size_bytes,
            is_protected: false,
            series_rule_id: None,
            created_at: now,
        };

        if let Err(error) = self.add_recording(recording.clone()) {
            let _ = fs::remove_dir_all(&folder);
            return Err(error);
        }
        self.spawn_hls_capture(id, validated_url, end_time);
        Ok(recording)
    }

    pub fn register_scheduled_stream_url(&self, recording_id: &str, stream_url: String) {
        if stream_url.starts_with("http://") || stream_url.starts_with("https://") {
            self.scheduled_urls
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .insert(recording_id.to_owned(), stream_url);
        }
    }

    /// Rebind real channels to restored or generated schedules without storing
    /// stream addresses (which may embed provider credentials) on disk.
    pub fn bind_scheduled_sources(&self, bindings: Vec<ScheduledSourceBinding>) {
        let sources: Vec<_> = bindings
            .into_iter()
            .filter_map(|binding| {
                let url = fetch::check_url(&binding.stream_url, &fetch::Policy::default()).ok()?;
                Some((binding.recording_id, binding.channel_id, url.to_string()))
            })
            .collect();
        let recordings = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let scheduled: HashMap<_, _> = recordings
            .iter()
            .filter(|recording| recording.status == RecordingStatus::Scheduled)
            .map(|recording| (recording.id.as_str(), recording.channel_id.as_str()))
            .collect();
        let mut urls = self
            .rebound_scheduled_urls
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        // Each call describes all current bindings. Removed or disabled channels
        // lose their automatic address, while explicit variants stay separate.
        urls.clear();
        for (recording_id, channel_id, url) in sources {
            if scheduled.get(recording_id.as_str()).copied() == Some(channel_id.as_str()) {
                urls.insert(recording_id, url);
            }
        }
    }

    pub fn prune_series_rule_episodes(&self, rule_id: &str, keep_max: u32) -> usize {
        if keep_max == 0 {
            return 0;
        }
        let mut to_remove_paths: Vec<PathBuf> = Vec::new();
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching: Vec<(usize, i64)> = recs
            .iter()
            .enumerate()
            .filter(|(_, r)| {
                r.series_rule_id.as_deref() == Some(rule_id)
                    && r.status == RecordingStatus::Completed
                    && !r.is_protected
            })
            .map(|(i, r)| (i, r.start_time))
            .collect();
        if matching.len() <= keep_max as usize {
            return 0;
        }
        // Sort newest first; drop oldest beyond keep_max.
        matching.sort_by_key(|item| std::cmp::Reverse(item.1));
        let mut drop_indices: Vec<usize> = matching
            .into_iter()
            .skip(keep_max as usize)
            .map(|(i, _)| i)
            .collect();
        drop_indices.sort_unstable_by(|a, b| b.cmp(a));
        let mut removed = Vec::with_capacity(drop_indices.len());
        for idx in drop_indices {
            let rec = recs.remove(idx);
            if let Some(fp) = &rec.file_path {
                if let Some(parent) = Path::new(fp).parent() {
                    to_remove_paths.push(parent.to_path_buf());
                }
            }
            removed.push((idx, rec));
        }
        if let Some(dir) = &self.dir {
            if Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs).is_err() {
                for (idx, rec) in removed.into_iter().rev() {
                    recs.insert(idx, rec);
                }
                return 0;
            }
        }
        drop(recs);
        for dir in to_remove_paths {
            let _ = fs::remove_dir_all(dir);
        }
        removed.len()
    }

    #[allow(dead_code)]
    pub fn append_segment(
        &self,
        recording_id: &str,
        segment_bytes: &[u8],
        duration_secs: f64,
    ) -> Result<u64, IngestError> {
        self.append_segment_with_target(recording_id, segment_bytes, duration_secs, None, false)
    }

    fn append_segment_with_target(
        &self,
        recording_id: &str,
        segment_bytes: &[u8],
        duration_secs: f64,
        source_target: Option<f64>,
        discontinuity: bool,
    ) -> Result<u64, IngestError> {
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let rec = recs
            .iter_mut()
            .find(|r| r.id == recording_id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;

        if rec.status != RecordingStatus::Recording {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording is not currently active.",
            ));
        }

        let folder = self.get_recording_folder(&rec.channel_name, &rec.id, &rec.title);
        let m3u8_path = folder.join("playlist.m3u8");

        if !duration_secs.is_finite() || duration_secs <= 0.0 || duration_secs > 86_400.0 {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recorded segment duration is invalid.",
            ));
        }

        let content = match fs::read_to_string(&m3u8_path) {
            Ok(content) => content,
            Err(_) => {
                return Err(IngestError::new(
                    ErrorCode::Storage,
                    "Could not read recording playlist.",
                ))
            }
        };
        let target = content
            .lines()
            .find_map(|line| line.strip_prefix("#EXT-X-TARGETDURATION:"))
            .and_then(|value| value.trim().parse::<u64>().ok())
            .filter(|value| *value > 0)
            .ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Recorded playlist has no valid target duration.",
                )
            })?;
        let target = if rec.duration_secs == 0 {
            let advertised = source_target
                .filter(|duration| duration.is_finite() && *duration > 0.0 && *duration <= 86_400.0)
                .map(|duration| duration.ceil() as u64)
                .unwrap_or(target);
            advertised.max(duration_secs.ceil() as u64)
        } else {
            // The player can already have opened this live playlist. HLS target
            // duration must remain stable after it becomes available.
            target
        };
        let duration_text = format!("{duration_secs:.3}");
        let printed_duration = duration_text.parse::<f64>().unwrap_or(duration_secs);
        if printed_duration.round() as u64 > target {
            return Err(IngestError::new(
                ErrorCode::UnsupportedStream,
                "The source exceeded the recording playlist's segment duration.",
            ));
        }
        let next_index = |index: u64| {
            index.checked_add(1).ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Recording segment index exceeded its limit.",
                )
            })
        };
        // The manifest already tells us how far a capture has progressed.
        // Do not stat each older segment again on every write.
        let mut index = match content.lines().rev().find_map(|line| {
            line.strip_prefix("segment_")
                .and_then(|line| line.strip_suffix(".ts"))
                .and_then(|index| index.parse::<u64>().ok())
        }) {
            Some(last) => next_index(last)?,
            None => 0,
        };
        let segment_name = |index| format!("segment_{index}.ts");
        let update_for = |name: &str| {
            let mut updated = String::with_capacity(content.len() + 64);
            for line in content.lines().filter(|line| *line != "#EXT-X-ENDLIST") {
                if line.starts_with("#EXT-X-TARGETDURATION:") {
                    updated.push_str(&format!("#EXT-X-TARGETDURATION:{target}"));
                } else {
                    updated.push_str(line);
                }
                updated.push('\n');
            }
            if discontinuity && rec.duration_secs > 0 {
                updated.push_str("#EXT-X-DISCONTINUITY\n");
            }
            updated.push_str(&format!("#EXTINF:{duration_text},\n{name}\n"));
            updated
        };
        let next_duration = rec
            .duration_secs
            .checked_add(duration_secs.round() as u64)
            .ok_or_else(|| {
                IngestError::new(ErrorCode::Storage, "Recording duration exceeded its limit.")
            })?;
        let old_playlist_bytes = content.len() as u64;
        let (seg_path, mut segment, updated, next_file_size) = loop {
            let name = segment_name(index);
            let path = folder.join(&name);
            let updated = update_for(&name);
            let next_file_size = rec
                .file_size_bytes
                .checked_sub(old_playlist_bytes)
                .and_then(|size| size.checked_add(updated.len() as u64))
                .and_then(|size| size.checked_add(segment_bytes.len() as u64))
                .ok_or_else(|| {
                    IngestError::new(ErrorCode::Storage, "Recording size exceeded its limit.")
                })?;
            match OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => break (path, file, updated, next_file_size),
                // An interrupted write may have left a filename outside the manifest.
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    index = next_index(index)?;
                }
                Err(_) => {
                    return Err(IngestError::new(
                        ErrorCode::Storage,
                        "Could not create the next recorded segment.",
                    ));
                }
            }
        };
        if segment.write_all(segment_bytes).is_err() {
            drop(segment);
            let _ = fs::remove_file(&seg_path);
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Could not write recorded segment.",
            ));
        }
        drop(segment);
        if let Err(error) = Self::atomic_write_file(
            &m3u8_path,
            updated.as_bytes(),
            "Could not update recording playlist.",
        ) {
            let _ = fs::remove_file(&seg_path);
            return Err(error);
        }

        rec.file_size_bytes = next_file_size;
        rec.duration_secs = next_duration.max(1);

        Ok(rec.file_size_bytes)
    }

    #[allow(clippy::too_many_arguments)]
    #[cfg(test)]
    pub fn start_manual_recording(
        &self,
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        duration_secs: Option<u64>,
    ) -> Result<Recording, IngestError> {
        let now = now_secs();
        let dur = duration_secs.unwrap_or(3600);
        let id = format!("rec_{}_{:08x}", now, rand_u32());

        let folder = self.get_recording_folder(&channel_name, &id, &title);
        let (file_path, file_size_bytes) = match self.write_initial_hls(&folder, &title, false) {
            Ok(files) => files,
            Err(error) => {
                let _ = fs::remove_dir_all(&folder);
                return Err(error);
            }
        };

        let recording = Recording {
            id,
            channel_id,
            channel_name,
            channel_logo,
            programme_id,
            title,
            description,
            start_time: now,
            end_time: now + (dur as i64),
            duration_secs: dur,
            padding_start_mins: 0,
            padding_end_mins: 0,
            status: RecordingStatus::Recording,
            error_message: None,
            file_path: Some(file_path),
            file_size_bytes,
            is_protected: false,
            series_rule_id: None,
            created_at: now,
        };

        if let Err(error) = self.add_recording(recording.clone()) {
            let _ = fs::remove_dir_all(folder);
            return Err(error);
        }
        Ok(recording)
    }

    pub fn stop_recording(&self, recording_id: &str) -> Result<Recording, IngestError> {
        let now = now_secs();
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let index = recs
            .iter()
            .position(|rec| rec.id == recording_id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        if recs[index].status != RecordingStatus::Recording {
            return Ok(recs[index].clone());
        }

        let path = recs[index]
            .file_path
            .as_ref()
            .map(PathBuf::from)
            .ok_or_else(|| {
                IngestError::new(ErrorCode::Storage, "Recording playlist path is missing.")
            })?;
        let content = fs::read_to_string(&path).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Could not read recording playlist.")
        })?;
        let has_media = content.lines().any(|line| line.starts_with("#EXTINF:"));
        let needs_finalize = has_media && !content.contains("#EXT-X-ENDLIST");
        if needs_finalize {
            let mut updated = content.clone();
            if !updated.contains("#EXT-X-PLAYLIST-TYPE:VOD") {
                updated.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
            }
            updated.push_str("#EXT-X-ENDLIST\n");
            Self::atomic_write_file(
                &path,
                updated.as_bytes(),
                "Could not finalize recording playlist.",
            )?;
        }

        let previous = recs[index].clone();
        recs[index].status = if has_media {
            RecordingStatus::Completed
        } else {
            recs[index].error_message =
                Some("No media was captured before recording stopped.".into());
            RecordingStatus::Failed
        };
        recs[index].end_time = now;
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs[index] = previous;
                if needs_finalize {
                    let _ = Self::atomic_write_file(
                        &path,
                        content.as_bytes(),
                        "Could not restore recording playlist.",
                    );
                }
                return Err(error);
            }
        }
        let finished = recs[index].clone();
        drop(recs);
        self.signal_stop_capture(recording_id);
        if let Some(rule_id) = &finished.series_rule_id {
            if let Some(keep_max) = self
                .get_rules()
                .into_iter()
                .find(|r| &r.id == rule_id)
                .and_then(|r| r.keep_max_episodes)
            {
                let _ = self.prune_series_rule_episodes(rule_id, keep_max);
            }
        }
        Ok(finished)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn schedule_recording(
        &self,
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        start_time: i64,
        end_time: i64,
        padding_start: Option<u32>,
        padding_end: Option<u32>,
        series_rule_id: Option<String>,
    ) -> Result<Recording, IngestError> {
        let duration = end_time
            .checked_sub(start_time)
            .filter(|duration| *duration > 0)
            .ok_or_else(|| {
                IngestError::new(
                    ErrorCode::InvalidSchedule,
                    "Recording end time must be after its start time.",
                )
            })?;
        let cfg = self.get_config();
        let pad_start = padding_start.unwrap_or(cfg.default_padding_start_mins);
        let pad_end = padding_end.unwrap_or(cfg.default_padding_end_mins);
        let now = now_secs();

        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        for r in recs.iter() {
            // The automatic Series Rule may run again while the interrupted
            // broadcast is still airing. Do not silently start a second child.
            // An explicit request carries no rule ID and can retry by choice.
            if r.is_recovered_partial() {
                if series_rule_id.is_some() && r.channel_id == channel_id {
                    let old_id = r.programme_id.as_deref().filter(|id| !id.is_empty());
                    let new_id = programme_id.as_deref().filter(|id| !id.is_empty());
                    let matches = match (old_id, new_id) {
                        (Some(old), Some(new)) => old == new,
                        _ => r.start_time == start_time && r.title == title,
                    };
                    if matches {
                        return Ok(r.clone());
                    }
                }
                continue;
            }
            if r.status != RecordingStatus::Cancelled && r.status != RecordingStatus::Failed {
                if r.channel_id == channel_id {
                    if let (Some(pid_a), Some(pid_b)) = (&r.programme_id, &programme_id) {
                        if pid_a == pid_b && !pid_a.is_empty() {
                            return Ok(r.clone());
                        }
                    }
                }
                if r.channel_id == channel_id && r.start_time == start_time && r.title == title {
                    return Ok(r.clone());
                }
            }
        }

        let dur = duration.max(60) as u64;
        let id = format!("rec_{}_{:08x}", start_time, rand_u32());

        let recording = Recording {
            id,
            channel_id,
            channel_name,
            channel_logo,
            programme_id,
            title,
            description,
            start_time,
            end_time,
            duration_secs: dur,
            padding_start_mins: pad_start,
            padding_end_mins: pad_end,
            status: RecordingStatus::Scheduled,
            error_message: None,
            file_path: None,
            file_size_bytes: 0,
            is_protected: false,
            series_rule_id,
            created_at: now,
        };

        recs.insert(0, recording.clone());
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs.remove(0);
                return Err(error);
            }
        }
        Ok(recording)
    }

    pub fn cancel_recording(&self, recording_id: &str) -> Result<Recording, IngestError> {
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let index = recs
            .iter()
            .position(|rec| rec.id == recording_id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        let previous = recs[index].clone();
        recs[index].status = RecordingStatus::Cancelled;
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs[index] = previous;
                return Err(error);
            }
        }
        let cancelled = recs[index].clone();
        drop(recs);
        self.signal_stop_capture(recording_id);
        Ok(cancelled)
    }

    pub fn delete_recording(
        &self,
        recording_id: &str,
        delete_files: bool,
    ) -> Result<(), IngestError> {
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let index = recs
            .iter()
            .position(|rec| rec.id == recording_id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        let removed = recs.remove(index);
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs.insert(index, removed);
                return Err(error);
            }
        }
        self.signal_stop_capture(recording_id);
        if delete_files {
            if let Some(fp) = &removed.file_path {
                if let Some(parent) = Path::new(fp).parent() {
                    if fs::remove_dir_all(parent).is_err() && parent.exists() {
                        let mut restored = removed;
                        if restored.status == RecordingStatus::Recording {
                            restored.status = RecordingStatus::Failed;
                            restored.end_time = now_secs();
                            restored.error_message = Some(
                                "Recording stopped because its files could not be deleted.".into(),
                            );
                        }
                        recs.insert(index, restored);
                        if let Some(dir) = &self.dir {
                            Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs)?;
                        }
                        return Err(IngestError::new(
                            ErrorCode::Storage,
                            "Could not delete recording files.",
                        ));
                    }
                }
            }
        }
        Ok(())
    }

    pub fn protect_recording(
        &self,
        recording_id: &str,
        is_protected: bool,
    ) -> Result<Recording, IngestError> {
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let index = recs
            .iter()
            .position(|rec| rec.id == recording_id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        let previous = recs[index].clone();
        recs[index].is_protected = is_protected;
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs[index] = previous;
                return Err(error);
            }
        }
        Ok(recs[index].clone())
    }

    pub fn save_rule(&self, rule: SeriesRule) -> Result<SeriesRule, IngestError> {
        let mut rules = self.rules.lock().unwrap_or_else(|p| p.into_inner());
        let index = rules.iter().position(|r| r.id == rule.id);
        let previous = index.map(|pos| rules[pos].clone());
        if let Some(pos) = index {
            rules[pos] = rule.clone();
        } else {
            rules.insert(0, rule.clone());
        }
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RULES_FILE, &*rules) {
                if let Some(pos) = index {
                    rules[pos] = previous.expect("replaced rule exists");
                } else {
                    rules.remove(0);
                }
                return Err(error);
            }
        }
        Ok(rule)
    }

    pub fn delete_rule(&self, rule_id: &str) -> Result<(), IngestError> {
        let mut rules = self.rules.lock().unwrap_or_else(|p| p.into_inner());
        let index = rules
            .iter()
            .position(|r| r.id == rule_id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Series rule not found."))?;
        let removed = rules.remove(index);
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RULES_FILE, &*rules) {
                rules.insert(index, removed);
                return Err(error);
            }
        }
        Ok(())
    }

    pub fn evaluate_series_rules_for_programmes(
        &self,
        programmes: &[ProgrammeCandidate],
    ) -> Vec<Recording> {
        let rules = self.get_rules();
        let mut scheduled = Vec::new();
        let active_rules: Vec<_> = rules.into_iter().filter(|r| r.is_active).collect();
        if active_rules.is_empty() {
            return scheduled;
        }

        for p in programmes {
            for rule in &active_rules {
                if let Some(ref cid) = rule.channel_id {
                    if cid != &p.channel_id {
                        continue;
                    }
                }
                if rule.record_type == "new_only"
                    && (p.is_repeat == Some(true) || p.is_new == Some(false))
                {
                    continue;
                }
                let norm_rule_title = rule.title.trim().to_lowercase();
                let norm_prog_title = p.title.trim().to_lowercase();
                if !norm_rule_title.is_empty() && norm_prog_title.contains(&norm_rule_title) {
                    if let Ok(rec) = self.schedule_recording(
                        p.channel_id.clone(),
                        p.channel_name.clone(),
                        p.channel_logo.clone(),
                        Some(p.programme_id.clone()),
                        p.title.clone(),
                        p.description.clone(),
                        p.start_time,
                        p.end_time,
                        Some(rule.padding_start_mins),
                        Some(rule.padding_end_mins),
                        Some(rule.id.clone()),
                    ) {
                        if !rec.is_recovered_partial() {
                            scheduled.push(rec);
                        }
                    }
                    break;
                }
            }
        }
        for rule in &active_rules {
            if let Some(keep_max) = rule.keep_max_episodes {
                let _ = self.prune_series_rule_episodes(&rule.id, keep_max);
            }
        }
        scheduled
    }

    #[allow(dead_code)]
    pub fn check_storage_and_cleanup(&self) -> Result<usize, IngestError> {
        let cfg = self.get_config();
        let path = PathBuf::from(&cfg.storage_path);
        let disk_metrics = query_disk_metrics(&path);

        let rule_retention: HashMap<_, _> = self
            .get_rules()
            .into_iter()
            .map(|rule| (rule.id, rule.retention_days))
            .collect();
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let total_used: u64 = recs.iter().map(|r| r.file_size_bytes).sum();

        let need_cleanup = (cfg.max_storage_bytes > 0 && total_used > cfg.max_storage_bytes)
            || disk_metrics.is_some_and(|(_, available)| available < cfg.min_free_disk_space_bytes);

        let now = now_secs();
        let mut deleted_count = 0;

        if cfg.auto_delete_unprotected || need_cleanup {
            // Prune expired recordings according to retention_days
            let mut to_remove_indices = Vec::new();
            for (idx, r) in recs.iter().enumerate() {
                if !r.is_protected && r.is_expiry_or_quota_eligible() {
                    let retention_days = r
                        .series_rule_id
                        .as_ref()
                        .and_then(|rule_id| rule_retention.get(rule_id).copied())
                        .unwrap_or(Some(cfg.retention_days));
                    let is_expired = retention_days.is_some_and(|days| {
                        days > 0 && now.saturating_sub(r.end_time) >= i64::from(days) * 86_400
                    });
                    if is_expired {
                        to_remove_indices.push(idx);
                    }
                }
            }

            // Remove expired first
            for idx in to_remove_indices.into_iter().rev() {
                let rec = recs.remove(idx);
                if let Some(dir) = &self.dir {
                    if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                        recs.insert(idx, rec);
                        return Err(error);
                    }
                }
                deleted_count += 1;
                if let Some(fp) = rec.file_path {
                    let p = PathBuf::from(fp);
                    if let Some(parent) = p.parent() {
                        let _ = fs::remove_dir_all(parent);
                    }
                }
            }

            // Recompute after expiry: do not delete another recording if pruning
            // already met quota and free-space targets. Use timestamps rather
            // than list position so an imported or freshly inserted entry is safe.
            let mut current_used: u64 = recs.iter().map(|r| r.file_size_bytes).sum();
            loop {
                let quota_exceeded =
                    cfg.max_storage_bytes > 0 && current_used > cfg.max_storage_bytes;
                let disk_low = query_disk_metrics(&path)
                    .is_some_and(|(_, available)| available < cfg.min_free_disk_space_bytes);
                if !quota_exceeded && !disk_low {
                    break;
                }
                let Some(pos) = recs
                    .iter()
                    .enumerate()
                    .filter(|(_, r)| !r.is_protected && r.is_expiry_or_quota_eligible())
                    .min_by_key(|(_, r)| (r.end_time, r.created_at, &r.id))
                    .map(|(index, _)| index)
                else {
                    break;
                };
                let rec = recs.remove(pos);
                if let Some(dir) = &self.dir {
                    if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                        recs.insert(pos, rec);
                        return Err(error);
                    }
                }
                deleted_count += 1;
                current_used = current_used.saturating_sub(rec.file_size_bytes);
                if let Some(fp) = rec.file_path {
                    let p = PathBuf::from(fp);
                    if let Some(parent) = p.parent() {
                        let _ = fs::remove_dir_all(parent);
                    }
                }
            }
        }

        Ok(deleted_count)
    }

    #[allow(dead_code)]
    pub fn tick(&self, current_time: i64) -> Result<(), IngestError> {
        let mut changed = false;
        let mut to_spawn: Vec<(String, Url, i64)> = Vec::new();
        let mut to_stop: Vec<String> = Vec::new();
        let mut completed_rules: Vec<String> = Vec::new();
        {
            let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            let original_recs = recs.clone();
            let mut folders_to_remove = Vec::new();
            let mut playlists_to_restore = Vec::new();
            let mut due_ids = Vec::new();
            for rec in recs.iter_mut() {
                let effective_start = rec.start_time - (rec.padding_start_mins as i64 * 60);
                let effective_end = rec.end_time + (rec.padding_end_mins as i64 * 60);

                if rec.status == RecordingStatus::Scheduled && current_time >= effective_start {
                    due_ids.push(rec.id.clone());
                    // This is actual captured duration from now on, not the
                    // scheduled duration estimated from the guide.
                    rec.duration_secs = 0;
                    // Padding is extra capture time, not permission to start
                    // after the programme has already ended during sleep/restart.
                    if current_time >= rec.end_time {
                        rec.status = RecordingStatus::Failed;
                        rec.error_message = Some(
                            "Recording missed: the programme ended before capture could start."
                                .into(),
                        );
                        changed = true;
                        continue;
                    }
                    let folder = self.get_recording_folder(&rec.channel_name, &rec.id, &rec.title);
                    let maybe_url = self
                        .scheduled_urls
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .get(&rec.id)
                        .cloned()
                        .or_else(|| {
                            self.rebound_scheduled_urls
                                .lock()
                                .unwrap_or_else(|p| p.into_inner())
                                .get(&rec.id)
                                .cloned()
                        });
                    if let Some(validated_url) = maybe_url
                        .and_then(|raw| fetch::check_url(&raw, &fetch::Policy::default()).ok())
                    {
                        match self.write_live_hls_manifest(&folder) {
                            Ok((file_path, size)) => {
                                folders_to_remove.push(folder);
                                rec.status = RecordingStatus::Recording;
                                rec.file_path = Some(file_path);
                                rec.file_size_bytes = size;
                                to_spawn.push((rec.id.clone(), validated_url, effective_end));
                            }
                            Err(_) => {
                                let _ = fs::remove_dir_all(&folder);
                                rec.status = RecordingStatus::Failed;
                                rec.error_message = Some(
                                    "Could not initialize stream capture for this recording."
                                        .into(),
                                );
                            }
                        }
                    } else {
                        rec.status = RecordingStatus::Failed;
                        rec.error_message = Some(
                            "No usable stream was available when this recording was due.".into(),
                        );
                    }
                    changed = true;
                } else if rec.status == RecordingStatus::Recording && current_time >= effective_end
                {
                    if self
                        .active_captures
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .contains_key(&rec.id)
                    {
                        // The bounded capture worker owns the outcome. An
                        // unresolved segment must never be masked as completed.
                        continue;
                    }
                    to_stop.push(rec.id.clone());
                    let has_media = rec.duration_secs > 0;
                    let playlist_finalized = has_media
                        && rec.file_path.as_ref().is_some_and(|fp| {
                            let path = PathBuf::from(fp);
                            let Ok(content) = fs::read_to_string(&path) else {
                                return false;
                            };
                            if content.contains("#EXT-X-ENDLIST") {
                                return true;
                            }
                            let mut updated = content.clone();
                            if !updated.contains("#EXT-X-PLAYLIST-TYPE:VOD") {
                                updated.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
                            }
                            updated.push_str("#EXT-X-ENDLIST\n");
                            if Self::atomic_write_file(
                                &path,
                                updated.as_bytes(),
                                "Could not finalize recording playlist.",
                            )
                            .is_err()
                            {
                                return false;
                            }
                            playlists_to_restore.push((path, content));
                            true
                        });
                    if playlist_finalized {
                        rec.status = RecordingStatus::Completed;
                        if let Some(rule_id) = &rec.series_rule_id {
                            completed_rules.push(rule_id.clone());
                        }
                    } else {
                        rec.status = RecordingStatus::Failed;
                        rec.error_message = Some(if has_media {
                            "Recording could not be finalized because its playlist was unavailable."
                                .into()
                        } else {
                            "No media was captured before the recording ended.".into()
                        });
                        rec.end_time = current_time;
                    }
                    changed = true;
                }
            }
            if changed {
                if let Some(dir) = &self.dir {
                    if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                        *recs = original_recs;
                        for folder in folders_to_remove {
                            let _ = fs::remove_dir_all(folder);
                        }
                        for (path, contents) in playlists_to_restore {
                            let _ = Self::atomic_write_file(
                                &path,
                                contents.as_bytes(),
                                "Could not restore recording playlist.",
                            );
                        }
                        return Err(error);
                    }
                }
            }
            drop(recs);
            for id in due_ids {
                self.rebound_scheduled_urls
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&id);
                self.scheduled_urls
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&id);
            }
            for id in to_stop {
                self.signal_stop_capture(&id);
            }
            for (id, url, end_time) in to_spawn {
                self.spawn_hls_capture(id, url, end_time);
            }
        }
        for rule_id in completed_rules {
            if let Some(keep_max) = self
                .get_rules()
                .into_iter()
                .find(|r| r.id == rule_id)
                .and_then(|r| r.keep_max_episodes)
            {
                let _ = self.prune_series_rule_episodes(&rule_id, keep_max);
            }
        }
        let _ = self.check_storage_and_cleanup();
        Ok(())
    }

    pub async fn serve(
        &self,
        method: &str,
        path: &str,
        origin: Option<&str>,
        ranges: &[&str],
    ) -> DvrReply {
        let headers_cors = vec![
            (
                "Access-Control-Allow-Origin",
                origin.unwrap_or("*").to_string(),
            ),
            ("Access-Control-Allow-Methods", "GET, OPTIONS".to_string()),
            ("Access-Control-Allow-Headers", "Range".to_string()),
            ("Access-Control-Max-Age", "600".to_string()),
        ];

        if method == "OPTIONS" {
            return DvrReply {
                status: 204,
                headers: headers_cors,
                body: Vec::new(),
            };
        }

        if method != "GET" {
            return DvrReply {
                status: 405,
                headers: headers_cors,
                body: b"Method Not Allowed".to_vec(),
            };
        }

        // Expected path: /dvr/<recording_id>/<file>
        let trimmed = path.trim_start_matches('/');
        let segments: Vec<&str> = trimmed.split('/').collect();
        if segments.len() < 3 || segments[0] != "dvr" {
            return DvrReply {
                status: 404,
                headers: headers_cors,
                body: b"Not Found".to_vec(),
            };
        }

        let recording_id = segments[1];
        let file_name = segments[2];

        if !recording_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            || !file_name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
            || file_name.contains("..")
        {
            return DvrReply {
                status: 400,
                headers: headers_cors,
                body: b"Invalid Path".to_vec(),
            };
        }

        // Playlist refreshes and segment reads for simultaneous playback should
        // not clone every recording or retain the lock during filesystem access.
        let recording = self
            .recordings
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .find(|rec| rec.id == recording_id)
            .map(|rec| (rec.duration_secs, rec.status, rec.file_path.clone()));
        let (file_path, status) = match recording {
            Some((duration, status, Some(fp))) if duration > 0 => {
                let p = PathBuf::from(fp);
                let parent = p.parent().unwrap_or(&p);
                (parent.join(file_name), status)
            }
            _ => {
                return DvrReply {
                    status: 404,
                    headers: headers_cors,
                    body: b"Recording media is not available.".to_vec(),
                };
            }
        };

        if !file_path.exists() {
            return DvrReply {
                status: 404,
                headers: headers_cors,
                body: b"File Not Found".to_vec(),
            };
        }

        if !ranges.is_empty()
            && matches!(
                file_path.extension().and_then(|v| v.to_str()),
                Some("ts" | "mp4")
            )
        {
            return serve_saved_media_range(&file_path, ranges, headers_cors);
        }

        let mut bytes = match fs::read(&file_path) {
            Ok(b) => b,
            Err(_) => {
                return DvrReply {
                    status: 500,
                    headers: headers_cors,
                    body: b"Read Error".to_vec(),
                };
            }
        };

        let mime = if file_name.ends_with(".m3u8") {
            if !bytes
                .split(|&byte| byte == b'\n')
                .any(|line| line.starts_with(b"#EXTINF:"))
            {
                return DvrReply {
                    status: 404,
                    headers: headers_cors,
                    body: b"Recording media is not available.".to_vec(),
                };
            }
            // A failed capture is still failed, but saved media is playable.
            // Serve the stopped playlist rather than asking HLS to poll forever.
            // Do not rewrite a user's potentially read-only or full DVR drive.
            if status == RecordingStatus::Failed
                && !bytes
                    .split(|&byte| byte == b'\n')
                    .any(|line| line.strip_suffix(b"\r").unwrap_or(line) == b"#EXT-X-ENDLIST")
            {
                if !bytes.ends_with(b"\n") {
                    bytes.push(b'\n');
                }
                bytes.extend_from_slice(b"#EXT-X-ENDLIST\n");
            }
            "application/vnd.apple.mpegurl"
        } else if file_name.ends_with(".ts") {
            "video/mp2t"
        } else if file_name.ends_with(".mp4") {
            "video/mp4"
        } else {
            "application/octet-stream"
        };

        let mut res_headers = headers_cors;
        res_headers.push(("Content-Type", mime.to_string()));
        if file_name.ends_with(".m3u8") {
            res_headers.push(("Cache-Control", "no-store".to_string()));
        }
        res_headers.push(("Accept-Ranges", "bytes".to_string()));

        // Handle simple range requests if requested
        if !ranges.is_empty() {
            if let Some(r_str) = ranges.first() {
                if let Some(rest) = r_str.strip_prefix("bytes=") {
                    if let Some((start_s, end_s)) = rest.split_once('-') {
                        let total_len = bytes.len();
                        let start: usize = start_s.parse().unwrap_or(0);
                        let end: usize = if end_s.is_empty() {
                            total_len.saturating_sub(1)
                        } else {
                            end_s
                                .parse()
                                .unwrap_or(total_len.saturating_sub(1))
                                .min(total_len.saturating_sub(1))
                        };

                        if start <= end && start < total_len {
                            let slice = bytes[start..=end].to_vec();
                            res_headers.push((
                                "Content-Range",
                                format!("bytes {}-{}/{}", start, end, total_len),
                            ));
                            res_headers.push(("Content-Length", slice.len().to_string()));
                            return DvrReply {
                                status: 206,
                                headers: res_headers,
                                body: slice,
                            };
                        }
                    }
                }
            }
        }

        res_headers.push(("Content-Length", bytes.len().to_string()));
        DvrReply {
            status: 200,
            headers: res_headers,
            body: bytes,
        }
    }
}

/// Return only the bytes the player sought, not a copy of the entire segment.
fn serve_saved_media_range(
    path: &Path,
    ranges: &[&str],
    mut headers: Vec<(&'static str, String)>,
) -> DvrReply {
    let read_error = |headers| DvrReply {
        status: 500,
        headers,
        body: b"Read Error".to_vec(),
    };
    let Ok(mut file) = File::open(path) else {
        return read_error(headers);
    };
    let Ok(metadata) = file.metadata() else {
        return read_error(headers);
    };
    let len = metadata.len();
    headers.push(("Accept-Ranges", "bytes".to_string()));
    let parsed = if let [range] = ranges {
        parse_saved_media_range(range, len)
    } else {
        None
    };
    let Some((start, end)) = parsed else {
        headers.push(("Content-Range", format!("bytes */{len}")));
        headers.push(("Content-Length", "0".to_string()));
        return DvrReply {
            status: 416,
            headers,
            body: Vec::new(),
        };
    };
    let end = end.min(start.saturating_add(MAX_HLS_SEGMENT_BYTES as u64 - 1));
    let count = (end - start + 1) as usize;
    let mut bytes = vec![0; count];
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut bytes).is_err() {
        return read_error(headers);
    }
    headers.push((
        "Content-Type",
        if path.extension().is_some_and(|ext| ext == "mp4") {
            "video/mp4".to_string()
        } else {
            "video/mp2t".to_string()
        },
    ));
    headers.push(("Content-Range", format!("bytes {start}-{end}/{len}")));
    headers.push(("Content-Length", count.to_string()));
    DvrReply {
        status: 206,
        headers,
        body: bytes,
    }
}

fn parse_saved_media_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let len_end = len.checked_sub(1)?;
    let (first, last) = value.strip_prefix("bytes=")?.split_once('-')?;
    let number = |text: &str| {
        if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
            None
        } else {
            text.parse::<u64>().ok()
        }
    };
    if first.is_empty() {
        let suffix = number(last)?;
        return (suffix > 0).then_some((len.saturating_sub(suffix), len_end));
    }
    let first = number(first)?;
    let last = if last.is_empty() {
        len_end
    } else {
        number(last)?.min(len_end)
    };
    (first < len && first <= last).then_some((first, last))
}

pub fn into_response(reply: DvrReply) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder().status(reply.status);
    for (name, val) in reply.headers {
        builder = builder.header(name, val);
    }
    builder.body(reply.body).unwrap_or_default()
}

fn parse_hls_master_variant(manifest: &str, base: &Url) -> Option<Url> {
    let mut best: Option<(u64, Url)> = None;
    let mut pending_bandwidth: Option<u64> = None;
    for raw_line in manifest.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(attrs) = line.strip_prefix("#EXT-X-STREAM-INF:") {
            let bw = attrs
                .split(',')
                .find_map(|part| part.trim().strip_prefix("BANDWIDTH="))
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            pending_bandwidth = Some(bw);
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        if let Some(bw) = pending_bandwidth.take() {
            if let Ok(resolved) = base.join(line) {
                if best.as_ref().is_none_or(|(best_bw, _)| bw > *best_bw) {
                    best = Some((bw, resolved));
                }
            }
        }
    }
    best.map(|(_, u)| u)
}

#[derive(Debug, PartialEq, Eq)]
enum CaptureSegmentKey {
    Sequence(u64),
    Url(String),
}

struct CaptureSegment {
    url: Url,
    duration: f64,
    sequence: Option<u64>,
    discontinuity_sequence: u64,
}

impl CaptureSegment {
    fn discontinuous_after(&self, previous: Option<u64>) -> bool {
        previous.is_some_and(|sequence| self.discontinuity_sequence > sequence)
    }

    fn capture_key(&self) -> CaptureSegmentKey {
        self.sequence
            .map(CaptureSegmentKey::Sequence)
            .unwrap_or_else(|| CaptureSegmentKey::Url(self.url.as_str().to_owned()))
    }
}

fn capture_resume_index(
    segments: &[CaptureSegment],
    pending: Option<&CaptureSegmentKey>,
) -> Option<usize> {
    match pending {
        Some(key) => segments
            .iter()
            .position(|segment| segment.capture_key() == *key),
        None => Some(0),
    }
}

fn capture_playlist_target(declared: Option<f64>, segments: &[CaptureSegment]) -> f64 {
    // The source is required to declare a target by RFC 8216. With incomplete
    // metadata, set a conservative initial target from the first window.
    segments
        .iter()
        .map(|segment| segment.duration)
        .fold(declared.unwrap_or(10.0), f64::max)
}

fn parse_hls_media_segments(
    manifest: &str,
    base: &Url,
) -> (Option<f64>, Vec<CaptureSegment>, bool) {
    let mut target_duration = None;
    // An invalid EXTINF still consumes a sequence when its URI is encountered.
    let mut pending_duration: Option<Option<f64>> = None;
    let mut segments = Vec::new();
    let mut is_endlist = false;
    let mut sequence = None;
    let mut discontinuity_sequence = 0_u64;

    for raw_line in manifest.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(value) = line.strip_prefix("#EXT-X-DISCONTINUITY-SEQUENCE:") {
            if let Ok(sequence) = value.trim().parse::<u64>() {
                discontinuity_sequence = sequence;
            }
            continue;
        }
        if line == "#EXT-X-DISCONTINUITY" {
            discontinuity_sequence = discontinuity_sequence.saturating_add(1);
            continue;
        }
        if let Some(val) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            sequence = val.trim().parse::<u64>().ok();
            continue;
        }
        if let Some(val) = line.strip_prefix("#EXT-X-TARGETDURATION:") {
            if let Ok(d) = val.trim().parse::<f64>() {
                if d.is_finite() && d > 0.0 && d <= 86_400.0 {
                    target_duration = Some(d);
                }
            }
            continue;
        }
        if line == "#EXT-X-ENDLIST" {
            is_endlist = true;
            continue;
        }
        if let Some(val) = line.strip_prefix("#EXTINF:") {
            let dur_str = val.split(',').next().unwrap_or("").trim();
            pending_duration = Some(
                dur_str
                    .parse::<f64>()
                    .ok()
                    .filter(|d| d.is_finite() && *d > 0.0),
            );
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        if let Some(duration) = pending_duration.take() {
            let segment_sequence = sequence;
            sequence = sequence.and_then(|value| value.checked_add(1));
            if let (Some(duration), Ok(url)) = (duration, base.join(line)) {
                segments.push(CaptureSegment {
                    url,
                    duration,
                    sequence: segment_sequence,
                    discontinuity_sequence,
                });
            }
        }
    }
    (target_duration, segments, is_endlist)
}

fn rand_u32() -> u32 {
    let mut buf = [0u8; 4];
    let _ = getrandom::fill(&mut buf);
    u32::from_le_bytes(buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("kinora-dvr-test-{}-{}", name, rand_u32()));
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
    fn test_dvr_lifecycle() {
        let temp = TempDir::new("lifecycle");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));

        // Start manual recording
        let rec = engine
            .start_manual_recording(
                "ch_1".into(),
                "BBC One HD".into(),
                Some("https://example.com/logo.png".into()),
                Some("prog_100".into()),
                "News at Ten".into(),
                Some("National headlines".into()),
                Some(1800),
            )
            .unwrap();

        assert_eq!(rec.status, RecordingStatus::Recording);
        assert_eq!(rec.channel_name, "BBC One HD");
        assert_eq!(rec.title, "News at Ten");
        assert!(rec.file_path.is_some());

        // Verify file exists on disk
        let fp = PathBuf::from(rec.file_path.as_ref().unwrap());
        assert!(fp.exists());
        let m3u8_content = fs::read_to_string(&fp).unwrap();
        assert!(m3u8_content.contains("#EXTM3U"));
        assert!(m3u8_content.contains("segment_0.ts"));

        // Stop recording
        let stopped = engine.stop_recording(&rec.id).unwrap();
        assert_eq!(stopped.status, RecordingStatus::Completed);
        let completed_m3u8 = fs::read_to_string(&fp).unwrap();
        assert!(completed_m3u8.contains("#EXT-X-ENDLIST"));

        // Protect recording
        let protected = engine.protect_recording(&rec.id, true).unwrap();
        assert!(protected.is_protected);

        // Schedule future recording
        let scheduled = engine
            .schedule_recording(
                "ch_2".into(),
                "ITV1".into(),
                None,
                Some("prog_200".into()),
                "Morning Show".into(),
                None,
                1800000000,
                1800003600,
                Some(3),
                Some(7),
                None,
            )
            .unwrap();
        assert_eq!(scheduled.status, RecordingStatus::Scheduled);
        assert_eq!(scheduled.padding_start_mins, 3);
        assert_eq!(scheduled.padding_end_mins, 7);

        // Cancel scheduled recording
        let cancelled = engine.cancel_recording(&scheduled.id).unwrap();
        assert_eq!(cancelled.status, RecordingStatus::Cancelled);

        // Delete recording
        engine.delete_recording(&rec.id, true).unwrap();
        assert!(!fp.exists());
    }

    #[test]
    fn invalid_schedule_ranges_are_rejected_without_creating_recordings() {
        let temp = TempDir::new("invalid-schedule");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));

        for (start, end) in [(100, 100), (101, 100), (i64::MIN, i64::MAX)] {
            let result = engine.schedule_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                start,
                end,
                None,
                None,
                None,
            );
            assert_eq!(result.unwrap_err().code, ErrorCode::InvalidSchedule);
        }

        assert!(engine.get_recordings().is_empty());
    }

    #[test]
    fn schedule_persistence_failure_rolls_back_the_pending_recording() {
        let temp = TempDir::new("schedule_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        let error = engine
            .schedule_recording(
                "channel".into(),
                "Channel".into(),
                None,
                Some("programme".into()),
                "Programme".into(),
                None,
                1_900_000_000,
                1_900_003_600,
                None,
                None,
                None,
            )
            .unwrap_err();

        assert_eq!(error.code, ErrorCode::Storage);
        assert!(engine.get_recordings().is_empty());
        assert!(!temp.path().join("dvr").join(RECORDINGS_FILE).exists());
    }

    #[test]
    fn manual_recording_persistence_failure_cleans_up_media_files() {
        let temp = TempDir::new("manual_recording_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine
            .start_manual_recording(
                "channel".into(),
                "Channel 4".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(60),
            )
            .is_err());

        assert!(engine.get_recordings().is_empty());
        let channel_dir = PathBuf::from(engine.get_config().storage_path).join("Channel_4/2026");
        assert_eq!(fs::read_dir(channel_dir).unwrap().count(), 0);
    }

    #[test]
    fn stop_persistence_failure_restores_recording_and_playlist() {
        let temp = TempDir::new("stop_recording_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let recording = engine
            .start_manual_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(60),
            )
            .unwrap();
        let playlist = PathBuf::from(recording.file_path.as_ref().unwrap());
        let original_playlist = fs::read_to_string(&playlist).unwrap();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine.stop_recording(&recording.id).is_err());

        let current = engine.get_recordings().remove(0);
        assert_eq!(current.status, RecordingStatus::Recording);
        assert_eq!(fs::read_to_string(playlist).unwrap(), original_playlist);
    }

    #[test]
    fn concurrent_duplicate_schedule_requests_create_one_recording() {
        let temp = TempDir::new("concurrent_schedule");
        let engine = Arc::new(DvrEngine::new(Some(temp.path().to_path_buf())));
        let barrier = Arc::new(std::sync::Barrier::new(8));
        let handles: Vec<_> = (0..8)
            .map(|_| {
                let engine = Arc::clone(&engine);
                let barrier = Arc::clone(&barrier);
                std::thread::spawn(move || {
                    barrier.wait();
                    engine
                        .schedule_recording(
                            "channel".into(),
                            "Channel".into(),
                            None,
                            Some("programme".into()),
                            "Programme".into(),
                            None,
                            1_900_000_000,
                            1_900_003_600,
                            None,
                            None,
                            None,
                        )
                        .unwrap()
                })
            })
            .collect();
        let recordings: Vec<_> = handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect();

        assert!(recordings
            .iter()
            .all(|recording| recording.id == recordings[0].id));
        assert_eq!(engine.get_recordings().len(), 1);
    }

    #[test]
    fn matching_programme_ids_on_different_channels_are_distinct_recordings() {
        let temp = TempDir::new("programme_id_channel_scope");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let first = engine
            .schedule_recording(
                "channel-a".into(),
                "Channel A".into(),
                None,
                Some("programme".into()),
                "Programme".into(),
                None,
                1_900_000_000,
                1_900_003_600,
                None,
                None,
                None,
            )
            .unwrap();
        let second = engine
            .schedule_recording(
                "channel-b".into(),
                "Channel B".into(),
                None,
                Some("programme".into()),
                "Programme".into(),
                None,
                1_900_000_000,
                1_900_003_600,
                None,
                None,
                None,
            )
            .unwrap();

        assert_ne!(first.id, second.id);
        assert_eq!(engine.get_recordings().len(), 2);
    }

    #[test]
    fn cancellation_and_protection_persistence_failures_restore_recording_state() {
        let temp = TempDir::new("recording_update_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let scheduled = engine
            .schedule_recording(
                "channel".into(),
                "Channel".into(),
                None,
                Some("programme".into()),
                "Programme".into(),
                None,
                1_900_000_000,
                1_900_003_600,
                None,
                None,
                None,
            )
            .unwrap();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine.cancel_recording(&scheduled.id).is_err());
        assert!(engine.protect_recording(&scheduled.id, true).is_err());
        let current = engine.get_recordings().remove(0);
        assert_eq!(current.status, RecordingStatus::Scheduled);
        assert!(!current.is_protected);
    }

    #[test]
    fn series_rule_persistence_failures_restore_the_previous_rules() {
        let save_temp = TempDir::new("save_rule_persist_failure");
        let save_engine = DvrEngine::new(Some(save_temp.path().to_path_buf()));
        fs::create_dir(
            save_temp
                .path()
                .join("dvr")
                .join(format!("{RULES_FILE}.tmp")),
        )
        .unwrap();
        let rule = SeriesRule {
            id: "rule-1".into(),
            title: "Programme".into(),
            channel_id: Some("channel".into()),
            record_type: "all_episodes".into(),
            padding_start_mins: 2,
            padding_end_mins: 5,
            retention_days: Some(30),
            keep_max_episodes: None,
            is_active: true,
            created_at: now_secs(),
        };
        assert!(save_engine.save_rule(rule.clone()).is_err());
        assert!(save_engine.get_rules().is_empty());

        let delete_temp = TempDir::new("delete_rule_persist_failure");
        let delete_engine = DvrEngine::new(Some(delete_temp.path().to_path_buf()));
        delete_engine.save_rule(rule.clone()).unwrap();
        fs::create_dir(
            delete_temp
                .path()
                .join("dvr")
                .join(format!("{RULES_FILE}.tmp")),
        )
        .unwrap();
        assert!(delete_engine.delete_rule(&rule.id).is_err());
        let rules = delete_engine.get_rules();
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].id, rule.id);
    }

    #[test]
    fn append_segment_keeps_playlist_and_counters_consistent_on_io_failures() {
        let temp = TempDir::new("append-errors");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "ch_1".into(),
                "BBC One".into(),
                None,
                None,
                "News".into(),
                None,
                Some(1800),
            )
            .unwrap();
        let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
        let folder = playlist.parent().unwrap().to_path_buf();
        let original_playlist_content = fs::read_to_string(&playlist).unwrap();
        let saved_playlist = folder.join("playlist.saved");
        fs::rename(&playlist, &saved_playlist).unwrap();
        fs::create_dir(&playlist).unwrap();

        assert!(engine.append_segment(&rec.id, b"new segment", 6.0).is_err());
        let segment = folder.join("segment_3.ts");
        assert!(!segment.exists());
        let after_read_failure = engine
            .get_recordings()
            .into_iter()
            .find(|item| item.id == rec.id)
            .unwrap();
        assert_eq!(after_read_failure.file_size_bytes, rec.file_size_bytes);
        assert_eq!(after_read_failure.duration_secs, rec.duration_secs);

        fs::remove_dir(&playlist).unwrap();
        fs::rename(&saved_playlist, &playlist).unwrap();
        fs::create_dir(folder.join("playlist.m3u8.tmp")).unwrap();
        assert!(engine.append_segment(&rec.id, b"new segment", 6.0).is_err());
        assert!(!segment.exists());
        let after_write_failure = engine
            .get_recordings()
            .into_iter()
            .find(|item| item.id == rec.id)
            .unwrap();
        assert_eq!(after_write_failure.file_size_bytes, rec.file_size_bytes);
        assert_eq!(
            fs::read_to_string(&playlist).unwrap(),
            original_playlist_content
        );
    }

    #[test]
    fn recording_uses_source_target_before_first_segment_and_never_changes_it_mid_capture() {
        let temp = TempDir::new("native-live-target");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_live_hls_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
                Some("https://example.com/channel.m3u8".into()),
            )
            .unwrap();
        let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
        engine
            .append_segment_with_target(&rec.id, b"first", 4.0, Some(10.0), false)
            .unwrap();
        assert!(fs::read_to_string(&playlist)
            .unwrap()
            .contains("#EXT-X-TARGETDURATION:10"));
        engine
            .append_segment_with_target(&rec.id, b"second", 10.0, Some(10.0), false)
            .unwrap();
        engine
            .append_segment_with_target(&rec.id, b"fractional valid", 10.49, Some(10.0), false)
            .unwrap();
        let saved = fs::read(&playlist).unwrap();
        assert!(String::from_utf8_lossy(&saved).contains("#EXTINF:10.490,"));
        assert!(!engine.store_capture_segment(&rec.id, b"exceeds", 10.51, Some(11.0), false));
        assert_eq!(fs::read(&playlist).unwrap(), saved);
        assert!(!playlist.parent().unwrap().join("segment_3.ts").exists());
        assert_eq!(engine.get_recordings()[0].duration_secs, 24);
        assert_eq!(engine.get_recordings()[0].status, RecordingStatus::Failed);

        let base = Url::parse("https://example.com/live/playlist.m3u8").unwrap();
        let (declared, window, _) = parse_hls_media_segments(
            "#EXTM3U\n#EXTINF:5.3,\nfirst.ts\n#EXTINF:12.4,\nsecond.ts\n",
            &base,
        );
        assert_eq!(declared, None);
        assert_eq!(capture_playlist_target(declared, &window), 12.4);
        let (declared, window, _) =
            parse_hls_media_segments("#EXTM3U\n#EXTINF:3.8,\nfirst.ts\n", &base);
        assert_eq!(capture_playlist_target(declared, &window), 10.0);
    }

    #[test]
    fn append_never_reuses_an_older_gap_or_overwrites_an_orphan_segment() {
        let temp = TempDir::new("dvr-segment-order");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
            )
            .unwrap();
        let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
        let directory = playlist.parent().unwrap();
        fs::remove_file(directory.join("segment_1.ts")).unwrap();
        fs::write(directory.join("segment_3.ts"), b"orphan bytes").unwrap();
        engine.append_segment(&rec.id, b"new bytes", 6.0).unwrap();
        let on_disk = fs::read_to_string(&playlist).unwrap();
        assert_eq!(on_disk.matches("segment_1.ts").count(), 1);
        assert!(!directory.join("segment_1.ts").exists());
        assert_eq!(
            fs::read(directory.join("segment_3.ts")).unwrap(),
            b"orphan bytes"
        );
        assert!(on_disk.ends_with("segment_4.ts\n"));
        assert_eq!(
            fs::read(directory.join("segment_4.ts")).unwrap(),
            b"new bytes"
        );
    }

    #[test]
    fn recorder_refuses_incompatible_layouts_without_touching_saved_plain_segments() {
        let temp = TempDir::new("dvr-capture-layouts");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let cases = [
            (
                "#EXT-X-KEY:METHOD=AES-128,URI=\"keys.key\"",
                "encrypted HLS",
            ),
            (
                "#EXT-X-KEY:METHOD=SAMPLE-AES,URI=\"drm://source\"",
                "encrypted HLS",
            ),
            (
                "#EXT-X-SESSION-KEY:METHOD=AES-128,URI=\"keys.key\"",
                "encrypted HLS",
            ),
            ("#EXT-X-MAP:URI=\"init.mp4\"", "initialization segments"),
            ("#EXT-X-BYTERANGE:100@0", "byte-range segments"),
        ];
        for (index, (tag, diagnostic)) in cases.into_iter().enumerate() {
            let rec = engine
                .start_manual_recording(
                    format!("source-{index}"),
                    "Channel".into(),
                    None,
                    None,
                    "Programme".into(),
                    None,
                    Some(120),
                )
                .unwrap();
            let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
            let previous = fs::read(&playlist).unwrap();
            let first_segment = playlist.parent().unwrap().join("segment_0.ts");
            let previous_media = fs::read(&first_segment).unwrap();
            assert!(engine.accepts_capture_manifest(
                &rec.id,
                "#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:6,Programme called SAMPLE-AES\npart.ts\n",
            ));
            let unsupported = format!("#EXTM3U\n{tag}\n#EXTINF:6,\nunsupported.ts\n");
            let base = Url::parse("https://example.com/live.m3u8").unwrap();
            // The pre-fix capture considered this an ordinary segment: the
            // segment parser drops the tag the player needs to decode it.
            assert_eq!(parse_hls_media_segments(&unsupported, &base).1.len(), 1);
            assert!(!engine.accepts_capture_manifest(&rec.id, &unsupported));
            let failed = engine
                .get_recordings()
                .into_iter()
                .find(|record| record.id == rec.id)
                .unwrap();
            assert_eq!(failed.status, RecordingStatus::Failed);
            assert!(failed
                .error_message
                .as_deref()
                .unwrap()
                .contains(diagnostic));
            assert_eq!(fs::read(playlist).unwrap(), previous);
            assert_eq!(fs::read(first_segment).unwrap(), previous_media);
        }
    }

    #[test]
    fn capture_reports_storage_failure_and_preserves_saved_media() {
        let temp = TempDir::new("capture-storage-failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
            )
            .unwrap();
        let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
        let media_dir = playlist.parent().unwrap();
        let first = fs::read(media_dir.join("segment_0.ts")).unwrap();
        let manifest = fs::read(&playlist).unwrap();
        fs::create_dir(media_dir.join("playlist.m3u8.tmp")).unwrap();

        assert!(!engine.store_capture_segment(&rec.id, b"later segment", 6.0, None, false));
        let failed = engine.get_recordings().remove(0);
        assert_eq!(failed.status, RecordingStatus::Failed);
        assert!(failed
            .error_message
            .as_deref()
            .unwrap()
            .contains("DVR storage"));
        assert_eq!(failed.file_size_bytes, rec.file_size_bytes);
        assert_eq!(fs::read(media_dir.join("segment_0.ts")).unwrap(), first);
        assert_eq!(fs::read(&playlist).unwrap(), manifest);
        assert!(!media_dir.join("segment_3.ts").exists());
        assert_eq!(
            DvrEngine::new(Some(temp.path().to_path_buf())).get_recordings()[0].status,
            RecordingStatus::Failed
        );
    }

    #[test]
    fn failed_playlist_finalization_does_not_complete_recording() {
        let temp = TempDir::new("stop-errors");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "ch_1".into(),
                "BBC One".into(),
                None,
                None,
                "News".into(),
                None,
                Some(1800),
            )
            .unwrap();
        let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
        let folder = playlist.parent().unwrap();
        fs::remove_file(&playlist).unwrap();
        fs::create_dir(&playlist).unwrap();

        assert!(engine.stop_recording(&rec.id).is_err());
        let stored = engine
            .get_recordings()
            .into_iter()
            .find(|item| item.id == rec.id)
            .unwrap();
        assert_eq!(stored.status, RecordingStatus::Recording);
        assert_eq!(stored.end_time, rec.end_time);
        assert!(folder.join("segment_0.ts").exists());
    }

    #[test]
    fn failed_file_deletion_keeps_recording_metadata() {
        let temp = TempDir::new("delete-errors");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "ch_1".into(),
                "BBC One".into(),
                None,
                None,
                "News".into(),
                None,
                Some(1800),
            )
            .unwrap();
        let folder = PathBuf::from(rec.file_path.as_ref().unwrap())
            .parent()
            .unwrap()
            .to_path_buf();
        fs::remove_dir_all(&folder).unwrap();
        fs::write(&folder, b"not a directory").unwrap();

        assert!(engine.delete_recording(&rec.id, true).is_err());
        assert!(engine.get_recordings().iter().any(|item| item.id == rec.id));
    }

    #[test]
    fn delete_persistence_failure_keeps_recording_media() {
        let temp = TempDir::new("delete_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "ch_1".into(),
                "BBC One".into(),
                None,
                None,
                "News".into(),
                None,
                Some(1800),
            )
            .unwrap();
        let folder = PathBuf::from(rec.file_path.as_ref().unwrap())
            .parent()
            .unwrap()
            .to_path_buf();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine.delete_recording(&rec.id, true).is_err());
        assert!(engine.get_recordings().iter().any(|item| item.id == rec.id));
        assert!(folder.join("playlist.m3u8").exists());
    }

    #[test]
    fn series_prune_persistence_failure_keeps_recordings_and_media() {
        let temp = TempDir::new("series_prune_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut paths = Vec::new();
        {
            let mut recordings = engine.recordings.lock().unwrap();
            for index in 0..3 {
                let folder = temp.path().join(format!("episode-{index}"));
                fs::create_dir_all(&folder).unwrap();
                let media = folder.join("playlist.m3u8");
                fs::write(&media, b"#EXTM3U\n").unwrap();
                paths.push(media.clone());
                recordings.push(Recording {
                    id: format!("episode-{index}"),
                    channel_id: "channel".into(),
                    channel_name: "Channel".into(),
                    channel_logo: None,
                    programme_id: None,
                    title: "Episode".into(),
                    description: None,
                    start_time: index,
                    end_time: index + 60,
                    duration_secs: 60,
                    padding_start_mins: 0,
                    padding_end_mins: 0,
                    status: RecordingStatus::Completed,
                    error_message: None,
                    file_path: Some(media.to_string_lossy().into_owned()),
                    file_size_bytes: 10,
                    is_protected: false,
                    series_rule_id: Some("rule".into()),
                    created_at: index,
                });
            }
        }
        engine.save_recordings_internal().unwrap();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert_eq!(engine.prune_series_rule_episodes("rule", 1), 0);
        assert_eq!(engine.get_recordings().len(), 3);
        assert!(paths.iter().all(|path| path.exists()));
    }

    #[test]
    fn tick_persistence_failure_rolls_back_due_recording_state() {
        let temp = TempDir::new("tick_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let scheduled = engine
            .schedule_recording(
                "channel".into(),
                "Channel".into(),
                None,
                Some("programme".into()),
                "Programme".into(),
                None,
                1_900_000_000,
                1_900_003_600,
                None,
                None,
                None,
            )
            .unwrap();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine.tick(scheduled.start_time).is_err());
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Scheduled
        );
    }

    #[test]
    fn tick_completion_persistence_failure_restores_recording_playlist() {
        let temp = TempDir::new("tick_complete_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let recording = engine
            .start_manual_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(60),
            )
            .unwrap();
        let playlist = PathBuf::from(recording.file_path.as_ref().unwrap());
        let original_playlist = fs::read_to_string(&playlist).unwrap();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine.tick(recording.end_time).is_err());
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Recording
        );
        assert_eq!(fs::read_to_string(playlist).unwrap(), original_playlist);
    }

    #[test]
    fn delayed_tick_does_not_record_another_programme_during_post_padding() {
        let temp = TempDir::new("missed-programme");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.min_free_disk_space_bytes = 0;
        config.auto_delete_unprotected = false;
        engine.save_config(config).unwrap();
        let now = now_secs();
        let create = |channel: &str, from: i64, to: i64| {
            let rec = engine
                .schedule_recording(
                    channel.into(),
                    "Channel".into(),
                    None,
                    None,
                    channel.into(),
                    None,
                    from,
                    to,
                    Some(0),
                    Some(5),
                    None,
                )
                .unwrap();
            engine
                .register_scheduled_stream_url(&rec.id, "https://example.com/channel.m3u8".into());
            rec
        };
        let padded = create("already-recording", now - 600, now - 180);
        engine.tick(now - 240).unwrap();
        assert!(engine.store_capture_segment(&padded.id, b"recorded programme", 6.0, None, false));
        let missed = create("missed", now - 600, now - 180);
        let still_on = create("still-on", now - 60, now + 600);
        engine.tick(now).unwrap();
        let recs = engine.get_recordings();
        let failed = recs.iter().find(|rec| rec.id == missed.id).unwrap();
        assert_eq!(failed.status, RecordingStatus::Failed);
        assert_eq!(failed.duration_secs, 0);
        assert!(failed.file_path.is_none());
        assert!(failed
            .error_message
            .as_deref()
            .unwrap()
            .contains("programme ended"));
        assert!(!engine
            .get_recording_folder(&failed.channel_name, &failed.id, &failed.title)
            .exists());
        let active = recs.iter().find(|rec| rec.id == still_on.id).unwrap();
        assert_eq!(active.status, RecordingStatus::Recording);
        assert!(active.file_path.is_some());
        assert_eq!(active.duration_secs, 0);
        assert_eq!(
            recs.iter().find(|rec| rec.id == padded.id).unwrap().status,
            RecordingStatus::Recording,
        );
        engine.tick(now + 121).unwrap();
        let completed = engine
            .get_recordings()
            .into_iter()
            .find(|rec| rec.id == padded.id)
            .unwrap();
        assert_eq!(completed.status, RecordingStatus::Completed);
        assert_eq!(completed.duration_secs, 6);
    }

    #[test]
    fn capture_cancellation_drops_held_upstream_and_deadline_does_not_start_new_work() {
        tauri::async_runtime::block_on(async {
            let stop = CaptureStop::default();
            let (started, observe) = tokio::sync::oneshot::channel();
            struct DropProbe<'a>(&'a AtomicBool);
            impl Drop for DropProbe<'_> {
                fn drop(&mut self) {
                    self.0.store(true, Ordering::Relaxed);
                }
            }
            let dropped = AtomicBool::new(false);
            let held = capture_request(&stop, now_secs() + 60, async {
                let _probe = DropProbe(&dropped);
                let _ = started.send(());
                std::future::pending::<()>().await;
            });
            let (reply, ()) = tokio::join!(held, async {
                observe.await.unwrap();
                stop.cancel();
            });
            assert_eq!(reply, None);
            assert!(dropped.load(Ordering::Relaxed));

            let unstarted = AtomicBool::new(true);
            let passed_deadline = capture_request(&CaptureStop::default(), now_secs(), async {
                unstarted.store(false, Ordering::Relaxed);
            })
            .await;
            assert_eq!(passed_deadline, None);
            assert!(unstarted.load(Ordering::Relaxed));
            assert_eq!(
                capture_request(
                    &CaptureStop::default(),
                    now_secs() + 30,
                    std::future::ready(7)
                )
                .await,
                Some(7)
            );
        });
    }

    #[test]
    fn stop_finalizes_saved_footage_and_blocks_a_late_upstream_write() {
        let temp = TempDir::new("capture-stop-finalization");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
            )
            .unwrap();
        let lease = engine.claim_capture(&rec.id).unwrap();
        let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
        let folder = playlist.parent().unwrap();
        let existing = fs::read(folder.join("segment_0.ts")).unwrap();

        tauri::async_runtime::block_on(async {
            let (started, observe) = tokio::sync::oneshot::channel();
            let (release, upstream) = tokio::sync::oneshot::channel();
            let receive = async {
                let response = capture_request(&lease.stop_flag, now_secs() + 60, async {
                    let _ = started.send(());
                    upstream.await.ok()
                })
                .await
                .flatten();
                if let Some(segment) = response {
                    let _ = engine.store_capture_segment(&rec.id, segment, 4.0, None, false);
                }
                response
            };
            let (late, stopped) = tokio::join!(receive, async {
                observe.await.unwrap();
                let stopped = engine.stop_recording(&rec.id).unwrap();
                let _ = release.send(b"late segment".as_slice());
                stopped
            });
            assert_eq!(late, None);
            assert_eq!(stopped.status, RecordingStatus::Completed);
            assert_eq!(stopped.duration_secs, rec.duration_secs);
        });
        assert_eq!(fs::read(folder.join("segment_0.ts")).unwrap(), existing);
        assert!(!folder.join("segment_3.ts").exists());
        assert!(fs::read_to_string(playlist)
            .unwrap()
            .contains("#EXT-X-ENDLIST"));
    }

    #[test]
    fn scheduler_does_not_complete_capture_before_worker_reports_partial_outcome() {
        let temp = TempDir::new("capture-deadline-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.auto_delete_unprotected = false;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();
        let rec = engine
            .start_manual_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
            )
            .unwrap();
        let lease = engine.claim_capture(&rec.id).unwrap();
        assert!(engine.claim_capture(&rec.id).is_none());
        engine.tick(rec.end_time + 1).unwrap();
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Recording
        );
        engine.mark_recording_failed(
            &rec.id,
            "Recording stopped before a missing stream segment could be recovered.",
        );
        drop(lease);
        engine.tick(rec.end_time + 2).unwrap();
        assert_eq!(engine.get_recordings()[0].status, RecordingStatus::Failed);

        let stale = engine
            .start_manual_recording(
                "stale".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
            )
            .unwrap();
        let previous_worker = engine.claim_capture(&stale.id).unwrap();
        engine.signal_stop_capture(&stale.id);
        let newer_worker = engine.claim_capture(&stale.id).unwrap();
        drop(previous_worker);
        assert!(engine.claim_capture(&stale.id).is_none());
        drop(newer_worker);
        engine.tick(stale.end_time + 3).unwrap();
        let stale = engine
            .get_recordings()
            .into_iter()
            .find(|rec| rec.id == stale.id)
            .unwrap();
        assert_eq!(stale.status, RecordingStatus::Completed);
    }

    #[test]
    fn tick_marks_recording_failed_when_playlist_cannot_be_finalized() {
        let temp = TempDir::new("tick_playlist_unavailable");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let recording = engine
            .start_manual_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(60),
            )
            .unwrap();
        fs::remove_file(recording.file_path.as_ref().unwrap()).unwrap();

        engine.tick(recording.end_time).unwrap();

        let finished = engine.get_recordings().remove(0);
        assert_eq!(finished.status, RecordingStatus::Failed);
        assert!(finished
            .error_message
            .as_deref()
            .is_some_and(|message| message.contains("playlist was unavailable")));
    }

    #[test]
    fn test_series_rules_and_storage() {
        let temp = TempDir::new("rules");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));

        let rule = SeriesRule {
            id: "rule_1".into(),
            title: "Planet Earth".into(),
            channel_id: Some("ch_1".into()),
            record_type: "all_episodes".into(),
            padding_start_mins: 2,
            padding_end_mins: 5,
            retention_days: Some(14),
            keep_max_episodes: Some(10),
            is_active: true,
            created_at: now_secs(),
        };

        engine.save_rule(rule.clone()).unwrap();
        let rules = engine.get_rules();
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].title, "Planet Earth");

        // Storage info
        let info = engine.get_storage_info();
        assert!(info.total_disk_bytes > 0);
        assert!(!info.storage_path.is_empty());

        // Delete rule
        engine.delete_rule("rule_1").unwrap();
        assert_eq!(engine.get_rules().len(), 0);
    }

    #[test]
    fn unavailable_disk_metrics_do_not_trigger_recording_cleanup() {
        let temp = TempDir::new("unknown_disk_metrics");
        let missing_storage = temp.path().join("missing-mount");
        assert_eq!(query_disk_metrics(&missing_storage), None);

        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.storage_path = missing_storage.to_string_lossy().into_owned();
        config.max_storage_bytes = 0;
        config.min_free_disk_space_bytes = u64::MAX;
        config.auto_delete_unprotected = false;
        engine.save_config(config).unwrap();
        engine.recordings.lock().unwrap().push(Recording {
            id: "rec_keep_unknown_disk".into(),
            channel_id: "channel".into(),
            channel_name: "Channel".into(),
            channel_logo: None,
            programme_id: None,
            title: "Keep this recording".into(),
            description: None,
            start_time: now_secs() - 60,
            end_time: now_secs(),
            duration_secs: 60,
            padding_start_mins: 0,
            padding_end_mins: 0,
            status: RecordingStatus::Completed,
            error_message: None,
            file_path: None,
            file_size_bytes: 1,
            is_protected: false,
            series_rule_id: None,
            created_at: now_secs(),
        });

        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert_eq!(engine.get_recordings().len(), 1);
    }

    #[test]
    fn quota_cleanup_removes_oldest_and_does_not_overshoot_after_retention() {
        let temp = TempDir::new("cleanup-oldest-first");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.auto_delete_unprotected = true;
        config.retention_days = 7;
        config.max_storage_bytes = 20;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();
        let now = now_secs();
        let media_path = |id: &str| temp.path().join("media").join(id).join("playlist.m3u8");
        let fixture = |id: &str, age: i64, protected: bool| {
            let media = media_path(id);
            fs::create_dir_all(media.parent().unwrap()).unwrap();
            fs::write(&media, b"#EXTM3U\n").unwrap();
            Recording {
                id: id.into(),
                channel_id: "channel".into(),
                channel_name: "Channel".into(),
                channel_logo: None,
                programme_id: None,
                title: id.into(),
                description: None,
                start_time: now - age - 60,
                end_time: now - age,
                duration_secs: 60,
                padding_start_mins: 0,
                padding_end_mins: 0,
                status: RecordingStatus::Completed,
                error_message: None,
                file_path: Some(media.to_string_lossy().into_owned()),
                file_size_bytes: 10,
                is_protected: protected,
                series_rule_id: None,
                created_at: now - age - 120,
            }
        };
        let ids = || {
            engine
                .get_recordings()
                .into_iter()
                .map(|r| r.id)
                .collect::<Vec<_>>()
        };
        let mut oldest = fixture("oldest", 240, false);
        oldest.status = RecordingStatus::Failed;
        oldest.error_message = Some(RECOVERED_PARTIAL.into());
        let mut protected = fixture("protected", 360, true);
        protected.status = RecordingStatus::Failed;
        protected.error_message = Some(RECOVERED_PARTIAL.into());
        *engine.recordings.lock().unwrap() = vec![fixture("newest", 60, false), oldest, protected];
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 1);
        assert_eq!(ids(), vec!["newest", "protected"]);
        assert!(media_path("newest").is_file());
        assert!(media_path("protected").is_file());
        assert!(!media_path("oldest").exists());

        engine
            .recordings
            .lock()
            .unwrap()
            .push(fixture("expired", 8 * 86_400, false));
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 1);
        assert_eq!(ids(), vec!["newest", "protected"]);
        assert!(media_path("newest").is_file());
        assert!(media_path("protected").is_file());
        assert!(!media_path("expired").exists());
    }

    #[test]
    fn series_retention_overrides_default_and_uses_recording_completion() {
        let temp = TempDir::new("series-retention-completion");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.auto_delete_unprotected = true;
        config.retention_days = 7;
        config.max_storage_bytes = 0;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();
        let now = now_secs();
        for (id, retention_days) in [("keep-forever", None), ("keep-one-day", Some(1))] {
            engine
                .save_rule(SeriesRule {
                    id: id.to_owned(),
                    title: "Test series".into(),
                    channel_id: None,
                    record_type: "all_episodes".into(),
                    padding_start_mins: 0,
                    padding_end_mins: 0,
                    retention_days,
                    keep_max_episodes: None,
                    is_active: false,
                    created_at: now,
                })
                .unwrap();
        }
        let fixture = |id: &str, age_days: i64, rule: Option<&str>, protected: bool| Recording {
            id: id.into(),
            channel_id: "channel".into(),
            channel_name: "Channel".into(),
            channel_logo: None,
            programme_id: None,
            title: id.into(),
            description: None,
            start_time: now - age_days * 86_400 - 60,
            end_time: now - age_days * 86_400,
            duration_secs: 60,
            padding_start_mins: 0,
            padding_end_mins: 0,
            status: RecordingStatus::Completed,
            error_message: None,
            file_path: None,
            file_size_bytes: 10,
            is_protected: protected,
            series_rule_id: rule.map(str::to_owned),
            created_at: now - 21 * 86_400,
        };
        *engine.recordings.lock().unwrap() = vec![
            fixture("completed-today", 0, None, false),
            fixture("global-older", 8, None, false),
            fixture("short-lived-series", 2, Some("keep-one-day"), false),
            fixture("protected-series", 2, Some("keep-one-day"), true),
            fixture("archived-series", 14, Some("keep-forever"), false),
        ];
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 2);
        let ids = engine
            .get_recordings()
            .into_iter()
            .map(|r| r.id)
            .collect::<Vec<_>>();
        assert_eq!(
            ids,
            vec!["completed-today", "protected-series", "archived-series"]
        );
    }

    #[test]
    fn cleanup_persistence_failure_keeps_recording_and_media_file() {
        let temp = TempDir::new("cleanup_persist_failure");
        let media_dir = temp.path().join("media").join("recording");
        fs::create_dir_all(&media_dir).unwrap();
        let media_file = media_dir.join("segment.ts");
        fs::write(&media_file, b"recording data").unwrap();

        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.storage_path = temp.path().join("media").to_string_lossy().into_owned();
        config.auto_delete_unprotected = true;
        config.retention_days = 1;
        engine.save_config(config).unwrap();
        engine.recordings.lock().unwrap().push(Recording {
            id: "rec_keep_on_persist_failure".into(),
            channel_id: "channel".into(),
            channel_name: "Channel".into(),
            channel_logo: None,
            programme_id: None,
            title: "Expired recording".into(),
            description: None,
            start_time: now_secs() - 3 * 86_400,
            end_time: now_secs() - 3 * 86_400 + 60,
            duration_secs: 60,
            padding_start_mins: 0,
            padding_end_mins: 0,
            status: RecordingStatus::Completed,
            error_message: None,
            file_path: Some(media_file.to_string_lossy().into_owned()),
            file_size_bytes: 14,
            is_protected: false,
            series_rule_id: None,
            created_at: now_secs() - 3 * 86_400,
        });
        engine.save_recordings_internal().unwrap();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine.check_storage_and_cleanup().is_err());
        assert_eq!(engine.get_recordings().len(), 1);
        assert!(media_file.exists());
    }

    #[test]
    fn test_series_rules_matching_and_tick() {
        let temp = TempDir::new("rules_matching");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.auto_delete_unprotected = false;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();

        let rule = SeriesRule {
            id: "rule_news".into(),
            title: "Global News".into(),
            channel_id: Some("ch_news".into()),
            record_type: "all_episodes".into(),
            padding_start_mins: 1,
            padding_end_mins: 1,
            retention_days: Some(7),
            keep_max_episodes: Some(5),
            is_active: true,
            created_at: 1000,
        };
        engine.save_rule(rule).unwrap();

        let candidates = vec![
            ProgrammeCandidate {
                channel_id: "ch_news".into(),
                channel_name: "News 24".into(),
                channel_logo: None,
                programme_id: "prog_news_101".into(),
                title: "Global News at Six".into(),
                description: Some("Daily news broadcast".into()),
                start_time: 2000,
                end_time: 2600,
                is_new: None,
                is_repeat: None,
            },
            ProgrammeCandidate {
                channel_id: "ch_other".into(),
                channel_name: "Other TV".into(),
                channel_logo: None,
                programme_id: "prog_news_other".into(),
                title: "Global News at Eight".into(),
                description: None,
                start_time: 2700,
                end_time: 3300,
                is_new: None,
                is_repeat: None,
            },
        ];

        let scheduled = engine.evaluate_series_rules_for_programmes(&candidates);
        assert_eq!(scheduled.len(), 1);
        assert_eq!(scheduled[0].programme_id.as_deref(), Some("prog_news_101"));
        assert_eq!(scheduled[0].status, RecordingStatus::Scheduled);

        engine.tick(1900).unwrap();
        let recs = engine.get_recordings();
        assert_eq!(recs[0].status, RecordingStatus::Scheduled);

        engine.tick(1945).unwrap();
        let recs = engine.get_recordings();
        assert_eq!(recs[0].status, RecordingStatus::Failed);
        assert!(recs[0]
            .error_message
            .as_deref()
            .is_some_and(|error| error.contains("stream")));

        engine.tick(2665).unwrap();
        let recs = engine.get_recordings();
        assert_eq!(recs[0].status, RecordingStatus::Failed);
    }

    #[test]
    fn missing_live_stream_does_not_create_a_synthetic_recording() {
        let temp = TempDir::new("missing-live-stream");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));

        let error = engine
            .start_live_hls_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(60),
                None,
            )
            .unwrap_err();

        assert_eq!(error.code, ErrorCode::UnsupportedStream);
        assert!(engine.get_recordings().is_empty());
    }

    #[test]
    fn test_dvr_http_serving() {
        tauri::async_runtime::block_on(async {
            let temp = TempDir::new("serving");
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));

            let rec = engine
                .start_manual_recording(
                    "ch_1".into(),
                    "Channel 4".into(),
                    None,
                    None,
                    "Documentary".into(),
                    None,
                    Some(1200),
                )
                .unwrap();

            let path = format!("/dvr/{}/playlist.m3u8", rec.id);
            let reply = engine
                .serve("GET", &path, Some("tauri://localhost"), &[])
                .await;
            assert_eq!(reply.status, 200);
            assert!(String::from_utf8_lossy(&reply.body).contains("#EXTM3U"));

            // Range test on segment
            let seg_path = format!("/dvr/{}/segment_0.ts", rec.id);
            let range_reply = engine
                .serve("GET", &seg_path, Some("tauri://localhost"), &["bytes=0-99"])
                .await;
            assert_eq!(range_reply.status, 206);
            assert_eq!(range_reply.body.len(), 100);
        });
    }

    #[test]
    fn xtream_dvr_ref_must_name_the_exact_live_channel() {
        assert_eq!(
            xtream_live_recording_ref("xtream://xt-1/live/706", "xt-1~706"),
            Some(("xt-1", "706"))
        );
        for raw in [
            "xtream://xt-2/live/706",
            "xtream://xt-1/live/707",
            "xtream://xt-1/movie/706",
            "xtream://xt-1/live/706?ext=ts",
            "xtream://xt-1/live/706/extra",
        ] {
            assert_eq!(xtream_live_recording_ref(raw, "xt-1~706"), None);
        }
    }

    #[test]
    fn rebind_restored_schedules_without_storing_urls_or_choosing_another_channel() {
        let temp = TempDir::new("restore-schedule-source");
        let start = now_secs() + 60;
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let scheduled = engine
            .schedule_recording(
                "exact-source".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                start,
                start + 600,
                Some(0),
                Some(0),
                None,
            )
            .unwrap();
        drop(engine);
        let restarted = DvrEngine::new(Some(temp.path().to_path_buf()));
        let binding = |channel: &str, url: &str| ScheduledSourceBinding {
            recording_id: scheduled.id.clone(),
            channel_id: channel.to_owned(),
            stream_url: url.to_owned(),
        };
        restarted.bind_scheduled_sources(vec![binding(
            "different-source",
            "https://example.com/other.m3u8",
        )]);
        assert!(restarted.rebound_scheduled_urls.lock().unwrap().is_empty());
        restarted.bind_scheduled_sources(vec![binding(
            "exact-source",
            "https://example.com/live.m3u8?key=fixture",
        )]);
        restarted.bind_scheduled_sources(Vec::new());
        assert!(restarted.rebound_scheduled_urls.lock().unwrap().is_empty());
        restarted.bind_scheduled_sources(vec![binding(
            "exact-source",
            "https://example.com/replaced.m3u8?key=fixture",
        )]);
        assert!(restarted
            .rebound_scheduled_urls
            .lock()
            .unwrap()
            .get(&scheduled.id)
            .unwrap()
            .contains("replaced.m3u8"));
        let saved = fs::read_to_string(temp.path().join("dvr").join(RECORDINGS_FILE)).unwrap();
        assert!(!saved.contains("key=fixture"));
        restarted.tick(start).unwrap();
        let recording = restarted
            .get_recordings()
            .into_iter()
            .find(|rec| rec.id == scheduled.id)
            .unwrap();
        assert_eq!(recording.status, RecordingStatus::Recording);
        assert!(recording.file_path.is_some());
    }

    #[test]
    fn watch_during_two_captures_waits_for_saved_media_and_reloads_playlist() {
        let temp = TempDir::new("capture-ready");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut settings = engine.get_config();
        settings.auto_delete_unprotected = false;
        settings.min_free_disk_space_bytes = 0;
        engine.save_config(settings).unwrap();
        // Start outside a runtime to exercise actual capture state and protocol
        // without contacting a provider; feed saved segments through append_segment.
        let start = |channel: &str| {
            engine
                .start_live_hls_recording(
                    channel.into(),
                    channel.into(),
                    None,
                    None,
                    format!("Watch {channel}"),
                    None,
                    Some(120),
                    Some("https://example.com/playlist.m3u8".into()),
                )
                .unwrap()
        };
        let first = start("First");
        let second = start("Second");
        let empty = start("No media");
        let due_empty = start("No media by deadline");
        let start = now_secs();
        let scheduled = engine
            .schedule_recording(
                "Scheduled".into(),
                "Scheduled".into(),
                None,
                None,
                "Scheduled".into(),
                None,
                start,
                start + 120,
                Some(0),
                Some(0),
                None,
            )
            .unwrap();
        engine.register_scheduled_stream_url(
            &scheduled.id,
            "https://example.com/playlist.m3u8".into(),
        );
        engine.tick(start).unwrap();
        let scheduled_started = engine
            .get_recordings()
            .into_iter()
            .find(|rec| rec.id == scheduled.id)
            .unwrap();
        assert_eq!(scheduled_started.status, RecordingStatus::Recording);
        assert_eq!(scheduled_started.duration_secs, 0);
        assert_eq!(
            engine.stop_recording(&empty.id).unwrap().status,
            RecordingStatus::Failed
        );
        tauri::async_runtime::block_on(async {
            let path = |id| format!("/dvr/{id}/playlist.m3u8");
            let initial = engine.serve("GET", &path(&first.id), None, &[]).await;
            assert_eq!(initial.status, 404);
            engine
                .append_segment(&first.id, b"first-channel segment", 0.25)
                .unwrap();
            engine
                .append_segment(&second.id, b"second-channel segment", 6.0)
                .unwrap();
            let serve = engine.serve("GET", &path(&first.id), None, &[]).await;
            assert_eq!(serve.status, 200);
            assert!(serve
                .headers
                .iter()
                .any(|(name, value)| *name == "Cache-Control" && value == "no-store"));
            let segment = engine
                .serve("GET", &format!("/dvr/{}/segment_0.ts", first.id), None, &[])
                .await;
            assert_eq!(segment.body, b"first-channel segment");
            assert_eq!(segment.status, 200);
            let playing_tail = engine
                .serve(
                    "GET",
                    &format!("/dvr/{}/segment_0.ts", first.id),
                    None,
                    &["bytes=-7"],
                )
                .await;
            assert_eq!(playing_tail.status, 206);
            assert_eq!(playing_tail.body, b"segment");
            let segment = engine
                .serve(
                    "GET",
                    &format!("/dvr/{}/segment_0.ts", second.id),
                    None,
                    &[],
                )
                .await;
            assert_eq!(segment.body, b"second-channel segment");
            engine
                .append_segment(&first.id, b"another first-channel segment", 6.0)
                .unwrap();
            let reload = engine.serve("GET", &path(&first.id), None, &[]).await;
            assert!(String::from_utf8_lossy(&reload.body).contains("segment_1.ts"));
        });
        assert_eq!(engine.stop_recording(&first.id).unwrap().duration_secs, 7);
        engine.tick(due_empty.end_time + 1).unwrap();
        let all = engine.get_recordings();
        assert_eq!(
            all.iter().find(|r| r.id == due_empty.id).unwrap().status,
            RecordingStatus::Failed
        );
        assert_eq!(
            all.iter()
                .find(|r| r.id == second.id)
                .unwrap()
                .duration_secs,
            6
        );
    }

    #[test]
    fn recorded_media_seeking_reads_small_exact_ranges_and_rejects_invalid_ones() {
        let temp = TempDir::new("dvr-bounded-seek");
        let path = temp.path().join("segment.ts");
        // A disposable sparse file demonstrates metadata-sized offsets without
        // actually filling or allocating a large file.
        let total = 512 * 1024 * 1024;
        let mut file = File::create(&path).unwrap();
        file.set_len(total).unwrap();
        file.seek(SeekFrom::Start(total - 8)).unwrap();
        file.write_all(b"lastbyte").unwrap();
        drop(file);
        let reply = serve_saved_media_range(&path, &["bytes=-8"], Vec::new());
        assert_eq!(reply.status, 206);
        assert_eq!(reply.body, b"lastbyte");
        assert!(reply.headers.iter().any(|(name, value)| {
            *name == "Content-Range"
                && *value == format!("bytes {}-{}/{total}", total - 8, total - 1)
        }));
        assert_eq!(
            serve_saved_media_range(&path, &[&format!("bytes={}-", total - 4)], Vec::new()).body,
            b"byte"
        );
        let duplicate = serve_saved_media_range(&path, &["bytes=1-3", "bytes=2-4"], Vec::new());
        assert_eq!(duplicate.status, 416);
        assert!(duplicate.body.is_empty());
        for invalid in [
            "bytes=999999999-",
            "bytes=1-0",
            "bytes=-0",
            "bytes=a-b",
            "bytes=1-2,5-8",
        ] {
            let reply = serve_saved_media_range(&path, &[invalid], Vec::new());
            assert_eq!(reply.status, 416);
            assert!(reply.body.is_empty());
        }
    }

    #[test]
    fn saved_portion_of_a_failed_capture_is_a_finite_read_only_playlist() {
        let temp = TempDir::new("watch-saved-partial");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_manual_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
            )
            .unwrap();
        let on_disk = fs::read(rec.file_path.as_ref().unwrap()).unwrap();
        assert!(!on_disk.ends_with(b"#EXT-X-ENDLIST\n"));
        engine.mark_recording_failed(&rec.id, "Capture stopped during fixture.");
        tauri::async_runtime::block_on(async {
            let reply = engine
                .serve("GET", &format!("/dvr/{}/playlist.m3u8", rec.id), None, &[])
                .await;
            assert_eq!(reply.status, 200);
            assert!(reply.body.starts_with(&on_disk));
            assert!(reply.body.ends_with(b"#EXT-X-ENDLIST\n"));
            let range = engine
                .serve(
                    "GET",
                    &format!("/dvr/{}/segment_0.ts", rec.id),
                    None,
                    &["bytes=0-31"],
                )
                .await;
            assert_eq!(range.status, 206);
            assert_eq!(range.body.len(), 32);
        });
        assert_eq!(fs::read(rec.file_path.as_ref().unwrap()).unwrap(), on_disk);
        assert_eq!(engine.get_recordings()[0].status, RecordingStatus::Failed);
    }

    #[test]
    fn test_dvr_restart_recovery_and_segment_appending() {
        let temp = TempDir::new("recovery");
        let path = temp.path().to_path_buf();

        let (rec_id, captured_bytes) = {
            let engine = DvrEngine::new(Some(path.clone()));
            let rec = engine
                .start_manual_recording(
                    "ch_live".into(),
                    "Live Channel".into(),
                    None,
                    None,
                    "Live Event".into(),
                    None,
                    Some(7200),
                )
                .unwrap();
            assert_eq!(rec.status, RecordingStatus::Recording);

            // Append live segment
            let seg_data = vec![0x47; 188 * 5];
            let new_size = engine.append_segment(&rec.id, &seg_data, 6.0).unwrap();
            assert!(new_size > rec.file_size_bytes);
            let segment = Path::new(rec.file_path.as_ref().unwrap())
                .parent()
                .unwrap()
                .join("segment_0.ts");
            (rec.id, fs::read(segment).unwrap())
        };

        // Simulate app restart: re-initialize DvrEngine from disk
        let engine2 = DvrEngine::new(Some(path));
        let recs2 = engine2.get_recordings();
        let recovered = recs2.iter().find(|r| r.id == rec_id).unwrap();

        assert_eq!(recovered.status, RecordingStatus::Failed);
        assert_eq!(recovered.error_message.as_deref(), Some(RECOVERED_PARTIAL));
        assert!(recovered.duration_secs > 0);
        assert!(recovered.is_expiry_or_quota_eligible());
        let manifest = fs::read_to_string(recovered.file_path.as_ref().unwrap()).unwrap();
        assert!(manifest.contains("#EXTINF:") && manifest.contains("#EXT-X-ENDLIST"));
        let segment = Path::new(recovered.file_path.as_ref().unwrap())
            .parent()
            .unwrap()
            .join("segment_0.ts");
        assert!(!captured_bytes.is_empty());
        assert_eq!(fs::read(segment).unwrap(), captured_bytes);

        // The previous binary accepts the unchanged status vocabulary and preserves the path.
        #[derive(Debug, PartialEq, serde::Deserialize)]
        #[serde(rename_all = "lowercase")]
        enum LegacyStatus {
            Scheduled,
            Recording,
            Completed,
            Failed,
            Cancelled,
        }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct LegacyRecording {
            status: LegacyStatus,
            file_path: Option<String>,
        }
        let current = serde_json::to_string(&recs2).unwrap();
        let legacy: Vec<LegacyRecording> = serde_json::from_str(&current).unwrap();
        assert_eq!(legacy[0].status, LegacyStatus::Failed);
        assert_eq!(legacy[0].file_path, recovered.file_path);
        let mut old_row = serde_json::to_value(recovered).unwrap();
        old_row.as_object_mut().unwrap().remove("errorMessage");
        let old_row: Recording = serde_json::from_value(old_row).unwrap();
        assert_eq!(old_row.status, RecordingStatus::Failed);
        assert_eq!(old_row.file_path, recovered.file_path);
        assert!(!old_row.is_recovered_partial());
    }

    #[test]
    fn recovered_partial_deduplicates_only_exact_automatic_series_attempts() {
        let temp = TempDir::new("series-interrupted-dedup");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let t = now_secs() + 300;
        let schedule = |ch: &str, id: Option<&str>, title: &str, t: i64, rule: Option<&str>| {
            engine
                .schedule_recording(
                    ch.into(),
                    ch.into(),
                    None,
                    id.map(str::to_owned),
                    title.into(),
                    None,
                    t,
                    t + 180,
                    Some(0),
                    Some(0),
                    rule.map(str::to_owned),
                )
                .unwrap()
        };
        let partial = schedule("ch-a", Some("episode"), "Fixture episode", t, Some("rule"));
        {
            let mut rows = engine.recordings.lock().unwrap();
            rows[0].status = RecordingStatus::Failed;
            rows[0].error_message = Some(RECOVERED_PARTIAL.into());
        }
        engine
            .save_rule(SeriesRule {
                id: "rule".into(),
                title: "Fixture episode".into(),
                channel_id: Some("ch-a".into()),
                record_type: "all_episodes".into(),
                is_active: true,
                keep_max_episodes: None,
                padding_start_mins: 0,
                padding_end_mins: 0,
                retention_days: None,
                created_at: t,
            })
            .unwrap();
        let same = ProgrammeCandidate {
            channel_id: "ch-a".into(),
            channel_name: "ch-a".into(),
            channel_logo: None,
            programme_id: "episode".into(),
            title: "Fixture episode".into(),
            description: None,
            start_time: t,
            end_time: t + 180,
            is_new: None,
            is_repeat: None,
        };
        assert!(engine
            .evaluate_series_rules_for_programmes(&[same])
            .is_empty());
        assert_eq!(engine.get_recordings().len(), 1);
        assert_eq!(
            schedule("ch-a", None, "Fixture episode", t, Some("rule")).id,
            partial.id
        );
        assert_ne!(
            schedule("ch-b", Some("episode"), "Fixture episode", t, Some("rule")).id,
            partial.id
        );
        let distinct = schedule("ch-a", Some("other"), "Fixture episode", t, Some("rule"));
        assert_ne!(distinct.id, partial.id);
        assert_eq!(distinct.programme_id.as_deref(), Some("other"));
        // Isolate the deliberate retry from the differently identified ordinary scheduled row.
        engine
            .recordings
            .lock()
            .unwrap()
            .retain(|row| row.id != distinct.id);
        let retry = schedule("ch-a", Some("episode"), "Fixture episode", t, None);
        assert_ne!(retry.id, partial.id);
        assert_eq!(retry.programme_id.as_deref(), Some("episode"));
        assert_eq!(retry.status, RecordingStatus::Scheduled);
        // Unrelated ordinary Failed and Cancelled keep their existing automatic retry behavior.
        let generic = schedule(
            "ch-a",
            Some("generic"),
            "Other title",
            t + 240,
            Some("rule"),
        );
        let cancelled = schedule(
            "ch-a",
            Some("cancelled"),
            "Cancelled title",
            t + 480,
            Some("rule"),
        );
        {
            let mut rows = engine.recordings.lock().unwrap();
            rows.iter_mut()
                .find(|row| row.id == generic.id)
                .unwrap()
                .status = RecordingStatus::Failed;
            rows.iter_mut()
                .find(|row| row.id == cancelled.id)
                .unwrap()
                .status = RecordingStatus::Cancelled;
        }
        assert_ne!(
            schedule(
                "ch-a",
                Some("generic"),
                "Other title",
                t + 240,
                Some("rule")
            )
            .id,
            generic.id
        );
        assert_ne!(
            schedule(
                "ch-a",
                Some("cancelled"),
                "Cancelled title",
                t + 480,
                Some("rule")
            )
            .id,
            cancelled.id
        );
    }

    #[test]
    fn interrupted_recording_without_saved_segments_is_not_playable() {
        let temp = TempDir::new("recovery-empty");
        let rec = {
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let rec = engine
                .start_live_hls_recording(
                    "empty".into(),
                    "Empty channel".into(),
                    None,
                    None,
                    "Empty programme".into(),
                    None,
                    Some(120),
                    Some("https://example.com/live.m3u8".into()),
                )
                .unwrap();
            let manifest = Path::new(rec.file_path.as_ref().unwrap());
            assert!(!fs::read_to_string(manifest).unwrap().contains("#EXTINF:"));
            assert!(!manifest.parent().unwrap().join("segment_0.ts").exists());
            // Simulate the older persisted planned duration, without seeding media.
            engine.recordings.lock().unwrap()[0].duration_secs = 120;
            engine.save_recordings_internal().unwrap();
            rec
        };
        let restarted = DvrEngine::new(Some(temp.path().to_path_buf()));
        let records = restarted.get_recordings();
        let interrupted = records.iter().find(|item| item.id == rec.id).unwrap();
        assert_eq!(interrupted.status, RecordingStatus::Failed);
        assert_eq!(interrupted.duration_secs, 0);
        assert_ne!(
            interrupted.error_message.as_deref(),
            Some(RECOVERED_PARTIAL)
        );
        assert!(!interrupted.is_expiry_or_quota_eligible());
    }

    #[test]
    fn saved_hls_preserves_real_discontinuity_across_rolling_source_windows() {
        let temp = TempDir::new("capture-source-discontinuity");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_live_hls_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                Some(120),
                Some("https://example.com/channel.m3u8".into()),
            )
            .unwrap();
        let base = Url::parse("https://example.com/live/playlist.m3u8").unwrap();
        let (_, legacy, _) = parse_hls_media_segments(
            "#EXTM3U\n#EXTINF:4,Ordinary title\na.ts\n#EXTINF:4,DISCONTINUITY is just a title here\nb.ts\n",
            &base,
        );
        assert!(legacy
            .iter()
            .all(|segment| segment.discontinuity_sequence == 0));
        assert!(!legacy[0].discontinuous_after(None));
        assert!(!legacy[1].discontinuous_after(Some(legacy[0].discontinuity_sequence)));

        let (_, start, _) = parse_hls_media_segments(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:40\n#EXT-X-DISCONTINUITY-SEQUENCE:2\n#EXTINF:4,\nstart.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:4,\nafter.ts\n",
            &base,
        );
        let (_, next, _) = parse_hls_media_segments(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:41\n#EXT-X-DISCONTINUITY-SEQUENCE:3\n#EXTINF:4,\nafter.ts?renewed\n#EXTINF:4,\nnext.ts\n",
            &base,
        );
        assert!(start[1].discontinuous_after(Some(start[0].discontinuity_sequence)));
        assert_eq!(start[1].capture_key(), next[0].capture_key());
        assert!(next[0].discontinuous_after(Some(start[0].discontinuity_sequence)));
        assert!(!next[1].discontinuous_after(Some(next[0].discontinuity_sequence)));

        let mut last = None;
        for segment in [&start[0], &next[0], &next[1]] {
            engine
                .append_segment_with_target(
                    &rec.id,
                    b"fixture bytes",
                    segment.duration,
                    Some(6.0),
                    segment.discontinuous_after(last),
                )
                .unwrap();
            last = Some(segment.discontinuity_sequence);
        }
        let saved = fs::read_to_string(rec.file_path.unwrap()).unwrap();
        assert_eq!(saved.matches("#EXT-X-DISCONTINUITY\n").count(), 1);
        assert!(
            saved.contains("segment_0.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:4.000,\nsegment_1.ts\n")
        );
        assert!(saved.ends_with("segment_1.ts\n#EXTINF:4.000,\nsegment_2.ts\n"));
    }

    #[test]
    fn rolling_capture_resumes_from_failed_segment_before_later_segments() {
        let base = Url::parse("https://example.com/live/playlist.m3u8").unwrap();
        let (_, initial, _) = parse_hls_media_segments(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:40\n#EXTINF:4,\na.ts\n#EXTINF:4,\nb.ts?old\n#EXTINF:4,\nc.ts\n",
            &base,
        );
        let failed = initial[1].capture_key();
        let (_, retry, ended) = parse_hls_media_segments(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:40\n#EXTINF:4,\na.ts\n#EXTINF:4,\nb.ts?new\n#EXTINF:4,\nc.ts\n#EXT-X-ENDLIST\n",
            &base,
        );
        assert!(ended);
        assert_eq!(capture_resume_index(&retry, Some(&failed)), Some(1));
        assert_eq!(retry[1].url.query(), Some("new"));
        assert_eq!(retry[2].capture_key(), CaptureSegmentKey::Sequence(42));
        let (_, expired, _) = parse_hls_media_segments(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:42\n#EXTINF:4,\nc.ts\n",
            &base,
        );
        assert_eq!(capture_resume_index(&expired, Some(&failed)), None);
        assert_eq!(capture_resume_index(&expired, None), Some(0));
    }

    #[test]
    fn rolling_capture_tracks_playlist_sequence_instead_of_refreshed_urls() {
        let base = Url::parse("https://example.com/live/playlist.m3u8").unwrap();
        let first = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:40\n#EXTINF:4,\na.ts?token=old\n#EXTINF:4,\nb.ts?token=old\n";
        let second = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:41\n#EXTINF:4,\nb.ts?token=new\n#EXTINF:4,\na.ts?token=old\n";
        let (_, previous, _) = parse_hls_media_segments(first, &base);
        let (_, updated, _) = parse_hls_media_segments(second, &base);
        assert_eq!(previous[1].capture_key(), updated[0].capture_key());
        assert_ne!(previous[1].url, updated[0].url);
        assert_eq!(previous[0].url, updated[1].url);
        assert_ne!(previous[0].capture_key(), updated[1].capture_key());
        let (_, malformed, _) = parse_hls_media_segments(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:50\n#EXTINF:invalid,\ninvalid.ts\n#EXTINF:4,\ngood.ts\n",
            &base,
        );
        assert_eq!(malformed[0].capture_key(), CaptureSegmentKey::Sequence(51));
        let (_, unnumbered, _) = parse_hls_media_segments("#EXTM3U\n#EXTINF:4,\na.ts\n", &base);
        assert_eq!(
            unnumbered[0].capture_key(),
            CaptureSegmentKey::Url("https://example.com/live/a.ts".to_owned())
        );
    }

    #[test]
    fn test_hls_master_and_media_playlist_parsers() {
        let base = Url::parse("https://cdn.example.com/live/master.m3u8").unwrap();
        let master = "#EXTM3U\n\
            #EXT-X-STREAM-INF:BANDWIDTH=1500000\n\
            low/index.m3u8\n\
            #EXT-X-STREAM-INF:BANDWIDTH=4800000\n\
            hd/index.m3u8\n";
        let picked = parse_hls_master_variant(master, &base).unwrap();
        assert_eq!(
            picked.as_str(),
            "https://cdn.example.com/live/hd/index.m3u8"
        );

        let media = "#EXTM3U\n\
            #EXT-X-TARGETDURATION:6\n\
            #EXTINF:6.0,\n\
            seg001.ts\n\
            #EXTINF:5.5,\n\
            seg002.ts\n\
            #EXT-X-ENDLIST\n";
        let (target, segs, ended) = parse_hls_media_segments(media, &picked);
        assert_eq!(target, Some(6.0));
        assert!(ended);
        assert_eq!(segs.len(), 2);
        assert_eq!(
            segs[0].url.as_str(),
            "https://cdn.example.com/live/hd/seg001.ts"
        );
        assert_eq!(segs[1].duration, 5.5);
    }

    #[test]
    fn test_series_rule_new_only_and_keep_max_episodes() {
        let temp = TempDir::new("rules-enforce");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rule = SeriesRule {
            id: "rule_new".into(),
            title: "Evening News".into(),
            channel_id: Some("ch_1".into()),
            record_type: "new_only".into(),
            padding_start_mins: 1,
            padding_end_mins: 2,
            retention_days: None,
            keep_max_episodes: Some(1),
            is_active: true,
            created_at: 1000,
        };
        engine.save_rule(rule).unwrap();

        let candidates = vec![
            ProgrammeCandidate {
                channel_id: "ch_1".into(),
                channel_name: "BBC One".into(),
                channel_logo: None,
                programme_id: "p_repeat".into(),
                title: "Evening News".into(),
                description: None,
                start_time: 1_900_000_000,
                end_time: 1_900_001_800,
                is_new: None,
                is_repeat: Some(true),
            },
            ProgrammeCandidate {
                channel_id: "ch_1".into(),
                channel_name: "BBC One".into(),
                channel_logo: None,
                programme_id: "p_new".into(),
                title: "Evening News".into(),
                description: None,
                start_time: 1_900_010_000,
                end_time: 1_900_011_800,
                is_new: Some(true),
                is_repeat: None,
            },
        ];
        let scheduled = engine.evaluate_series_rules_for_programmes(&candidates);
        assert_eq!(scheduled.len(), 1);
        assert_eq!(scheduled[0].programme_id.as_deref(), Some("p_new"));
    }
}
