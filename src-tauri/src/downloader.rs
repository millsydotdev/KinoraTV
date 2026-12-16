// downloader.rs - Background VOD and episode download manager for Kinora.
// Supports chunked HTTP downloads, pause, resume, progress monitoring, and offline playback serving.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

use std::collections::HashMap;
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

fn is_adaptive_manifest_extension(ext: &str) -> bool {
    matches!(ext.to_ascii_lowercase().as_str(), "m3u8" | "mpd" | "m3u")
}

fn is_adaptive_manifest_url(url: &str) -> bool {
    let path = url
        .split('?')
        .next()
        .unwrap_or(url)
        .trim()
        .to_ascii_lowercase();
    path.ends_with(".m3u8") || path.ends_with(".mpd")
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
            | "audio/mpegurl"
            | "audio/x-mpegurl"
            | "application/dash+xml"
    )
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

struct DownloadWorker {
    cancel: broadcast::Sender<()>,
    done: watch::Receiver<bool>,
}

pub struct DownloadEngine {
    data_dir: Option<PathBuf>,
    items: Mutex<Vec<DownloadItem>>,
    workers: Mutex<HashMap<String, DownloadWorker>>,
    lifecycle: AsyncMutex<()>,
    policy: Policy,
    persist_lock: Mutex<()>,
    capacity_probe: Arc<Semaphore>,
}

impl DownloadEngine {
    pub fn new(app_data_dir: Option<PathBuf>) -> Arc<Self> {
        Self::new_with_policy(app_data_dir, media_download_policy())
    }

    fn new_with_policy(app_data_dir: Option<PathBuf>, policy: Policy) -> Arc<Self> {
        let downloads_dir = app_data_dir.as_ref().map(|d| d.join("downloads"));
        let mut loaded_items = Vec::new();

        if let Some(ref dir) = downloads_dir {
            if let Ok(data) = fs::read(dir.join(DOWNLOADS_FILE)) {
                if let Ok(mut items) = serde_json::from_slice::<Vec<DownloadItem>>(&data) {
                    for item in &mut items {
                        Self::restore_item(item, dir);
                    }
                    loaded_items = items;
                }
            }
        }

        Arc::new(Self {
            data_dir: downloads_dir,
            items: Mutex::new(loaded_items),
            workers: Mutex::new(HashMap::new()),
            lifecycle: AsyncMutex::new(()),
            policy,
            persist_lock: Mutex::new(()),
            capacity_probe: Arc::new(Semaphore::new(1)),
        })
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
        let engine = Arc::clone(self);
        let probe = tokio::task::spawn_blocking(move || {
            // Timing out the caller cannot interrupt a filesystem syscall. Do
            // not allow another probe until this worker has actually exited.
            let _permit = permit;
            engine.storage_capacity(Some(query_disk_metrics))
        });
        match tokio::time::timeout(max_wait, probe).await {
            Ok(Ok(capacity)) => capacity,
            _ => DownloadStorageCapacity::Unavailable,
        }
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
        if !fs::metadata(path).is_ok_and(|metadata| metadata.is_dir()) {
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
        let valid_id = item
            .id
            .strip_prefix("dl-")
            .is_some_and(|id| id.len() == 12 && id.bytes().all(|byte| byte.is_ascii_hexdigit()));
        if !valid_id
            || item.extension.is_empty()
            || !item
                .extension
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric())
        {
            return None;
        }
        Some(
            downloads_dir
                .join(&item.id)
                .join(format!("video.{}", item.extension)),
        )
    }

    fn restore_item(item: &mut DownloadItem, downloads_dir: &Path) {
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
        let Some(target_path) = Self::owned_media_path(item, downloads_dir) else {
            return;
        };
        if item.file_path.as_deref().map(Path::new) != Some(target_path.as_path()) {
            return;
        }

        let stored_bytes = match fs::symlink_metadata(&target_path) {
            Ok(metadata) if metadata.is_file() => metadata.len(),
            Ok(_) => 0,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
            Err(_) => return, // An unavailable filesystem is not evidence the file is gone.
        };

        if item.status == DownloadStatus::Completed
            && (stored_bytes == 0 || stored_bytes != item.downloaded_bytes)
        {
            item.status = DownloadStatus::Failed;
            item.error_message = Some(
                "The saved download is missing or incomplete. Retry the download to restore it."
                    .into(),
            );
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

    fn rand_id() -> String {
        let mut buf = [0u8; 6];
        let _ = getrandom::fill(&mut buf);
        let hex = buf.iter().map(|b| format!("{b:02x}")).collect::<String>();
        format!("dl-{}", hex)
    }

    fn persist(&self) {
        let dir = match self.data_dir {
            Some(ref d) => d,
            None => return,
        };
        let _commit = self.persist_lock.lock().unwrap_or_else(|p| p.into_inner());

        let _ = fs::create_dir_all(dir);
        let items = match self.items.lock() {
            Ok(guard) => guard.clone(),
            Err(_) => return,
        };

        if let Ok(bytes) = serde_json::to_vec_pretty(&items) {
            let tmp = dir.join(format!("{}.tmp.{}", DOWNLOADS_FILE, Self::rand_id()));
            if fs::write(&tmp, bytes).is_ok() {
                let _ = fs::rename(&tmp, dir.join(DOWNLOADS_FILE));
            }
        }
    }

    pub fn list(&self) -> Vec<DownloadItem> {
        self.items.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn get(&self, id: &str) -> Option<DownloadItem> {
        self.items.lock().ok()?.iter().find(|i| i.id == id).cloned()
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
        fetch::check_url(url, &self.policy)?;

        let id = Self::rand_id();
        let safe_ext = extension
            .trim()
            .trim_start_matches('.')
            .to_ascii_lowercase();
        let clean_ext = if safe_ext.is_empty() {
            "mp4".to_string()
        } else {
            safe_ext
        };

        if is_adaptive_manifest_extension(&clean_ext) || is_adaptive_manifest_url(url) {
            return Err(IngestError::new(
                ErrorCode::UnsupportedStream,
                "Adaptive streams (HLS/DASH) cannot be downloaded as single files yet.",
            ));
        }

        let item = DownloadItem {
            id: id.clone(),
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

        {
            let mut guard = self.items.lock().unwrap();
            guard.push(item.clone());
        }
        self.persist();
        Ok(item)
    }

    pub async fn pause_download(&self, id: &str) -> Result<DownloadItem, IngestError> {
        let _transition = self.lifecycle.lock().await;
        {
            let mut items = self.items.lock().unwrap();
            let item = items
                .iter_mut()
                .find(|i| i.id == id)
                .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Download item not found."))?;
            if matches!(
                item.status,
                DownloadStatus::Completed | DownloadStatus::Cancelled
            ) {
                return Ok(item.clone());
            }
            item.status = DownloadStatus::Paused;
            item.speed_bps = 0;
            item.eta_seconds = None;
        }

        self.stop_worker(id).await;

        // A write already in progress may have finished after the last UI update.
        // Report the actual bytes held once the writer has closed the file.
        {
            let mut items = self.items.lock().unwrap();
            if let Some(item) = items.iter_mut().find(|i| i.id == id) {
                if let Some(len) = item
                    .file_path
                    .as_ref()
                    .and_then(|path| fs::metadata(path).ok())
                    .map(|m| m.len())
                {
                    item.downloaded_bytes = len;
                }
            }
        }
        self.persist();
        self.get(id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Download item not found."))
    }

    pub async fn resume_download(self: &Arc<Self>, id: &str) -> Result<DownloadItem, IngestError> {
        let _transition = self.lifecycle.lock().await;
        if let Some(item) = self.get(id) {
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
        let mut guard = self.items.lock().unwrap();
        let item = guard
            .iter_mut()
            .find(|i| i.id == id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Download item not found."))?;

        if matches!(
            item.status,
            DownloadStatus::Completed | DownloadStatus::Downloading | DownloadStatus::Queued
        ) {
            return Ok((item.clone(), false));
        }

        item.status = DownloadStatus::Downloading;
        item.error_message = None;
        let result = item.clone();
        drop(guard);
        self.persist();
        Ok((result, true))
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
        {
            let mut items = self.items.lock().unwrap();
            let item = items
                .iter_mut()
                .find(|i| i.id == id)
                .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Download item not found."))?;
            if item.status == DownloadStatus::Completed && !allow_completed {
                return Err(IngestError::new(
                    ErrorCode::Storage,
                    "This download already finished. Use Delete to remove the saved file.",
                ));
            }
            item.status = DownloadStatus::Cancelled;
            item.speed_bps = 0;
            item.eta_seconds = None;
        }

        self.persist();
        self.stop_worker(id).await;
        if let Some(dir) = &self.data_dir {
            remove_if_present(&dir.join(id).join(RESUME_VALIDATOR_FILE)).map_err(|_| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Could not remove the download resume record.",
                )
            })?;
        }
        let file_path = self.get(id).and_then(|item| {
            item.file_path.as_ref().map(PathBuf::from).or_else(|| {
                self.data_dir
                    .as_ref()
                    .and_then(|dir| Self::owned_media_path(&item, dir))
            })
        });
        if let Some(path) = file_path {
            remove_if_present(&path).map_err(|_| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Could not remove the partial download file.",
                )
            })?;
        }
        {
            let mut items = self.items.lock().unwrap();
            if let Some(item) = items.iter_mut().find(|i| i.id == id) {
                item.downloaded_bytes = 0;
                item.total_bytes = 0;
                item.completed_at = None;
                item.error_message = None;
            }
        }
        self.persist();
        Ok(())
    }

    pub async fn delete_download(&self, id: &str) -> Result<(), IngestError> {
        let _transition = self.lifecycle.lock().await;
        self.cancel_in_transition(id, true).await?;

        let mut guard = self.items.lock().unwrap();
        let idx = guard
            .iter()
            .position(|i| i.id == id)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Download item not found."))?;

        let item = guard[idx].clone();

        if let Some(ref path) = item.file_path {
            let p = Path::new(path);
            if let Err(error) = fs::remove_file(p) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err(IngestError::new(
                        ErrorCode::Storage,
                        "Could not delete the downloaded file.",
                    ));
                }
            }
            if let Some(parent) = p.parent() {
                if let Err(error) = fs::remove_dir(parent) {
                    if error.kind() != std::io::ErrorKind::NotFound {
                        return Err(IngestError::new(
                            ErrorCode::Storage,
                            "Could not remove the download folder.",
                        ));
                    }
                }
            }
        } else if let Some(ref dir) = self.data_dir {
            let item_dir = dir.join(id);
            if let Err(error) = fs::remove_dir_all(item_dir) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err(IngestError::new(
                        ErrorCode::Storage,
                        "Could not remove the download folder.",
                    ));
                }
            }
        }

        guard.remove(idx);
        drop(guard);
        self.persist();
        Ok(())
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

    async fn run_worker(&self, id: String, mut rx: broadcast::Receiver<()>) {
        let engine = self;
        let item_opt = engine.get(&id);
        let item = match item_opt {
            Some(i) => i,
            None => return,
        };

        if item.status == DownloadStatus::Paused || item.status == DownloadStatus::Cancelled {
            return;
        }

        let data_dir = match engine.data_dir {
            Some(ref d) => d.clone(),
            None => {
                engine.mark_failed(&id, "Download directory unavailable.");
                return;
            }
        };

        let item_dir = data_dir.join(&id);
        if let Err(e) = fs::create_dir_all(&item_dir) {
            engine.mark_failed(&id, download_storage_error(&e));
            return;
        }

        let file_name = format!("video.{}", item.extension);
        let target_path = item_dir.join(&file_name);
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

        engine.update_status(
            &id,
            DownloadStatus::Downloading,
            Some(target_path_str.clone()),
        );

        let client = match fetch::guarded_client(&self.policy) {
            Ok(c) => c,
            Err(e) => {
                engine.mark_failed(&id, &format!("Client error: {e}"));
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
                Ok(Err(error)) => {
                    engine.mark_failed(
                        &id,
                        &format!("Network request failed: {}", error.without_url()),
                    );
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

            engine.mark_failed(
                &id,
                &format!("HTTP server did not send a usable download: {status}"),
            );
            return;
        };

        if let Some(ct) = res
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
        {
            if is_adaptive_manifest_content_type(ct) {
                engine.mark_failed(
                    &id,
                    "Server returned an HLS/DASH manifest rather than a progressive media file.",
                );
                return;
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
        // A 200 can replace the existing partial only after it supplies actual media.
        // Empty or aborted replacements must not destroy bytes and their validator.
        let mut first_chunk = if is_partial {
            None
        } else {
            loop {
                let chunk = tokio::select! {
                    biased;
                    _ = rx.recv() => return,
                    chunk = res.chunk() => chunk,
                };
                match chunk {
                    Ok(Some(bytes)) if bytes.is_empty() => continue,
                    Ok(Some(bytes)) => break Some(bytes),
                    Ok(None) => {
                        engine.mark_failed(
                            &id,
                            "The server returned an empty download. Try again or check the source.",
                        );
                        return;
                    }
                    Err(error) => {
                        engine.mark_failed(
                            &id,
                            &format!("Stream read error: {}", error.without_url()),
                        );
                        return;
                    }
                }
            }
        };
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
                    if let Some(bytes) = first_chunk.take() {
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
                        Err(e) => {
                            let _ = file.flush();
                            engine.mark_transfer_failed(&id, &file, current_downloaded, total_bytes, &format!("Stream read error: {}", e.without_url()));
                            return;
                        }
                    }
                }
            }
        }
    }

    fn update_status(&self, id: &str, status: DownloadStatus, file_path: Option<String>) {
        let mut guard = match self.items.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if let Some(item) = guard.iter_mut().find(|i| i.id == id) {
            if item.status == DownloadStatus::Cancelled || item.status == DownloadStatus::Completed
            {
                return;
            }
            if item.status == DownloadStatus::Paused && status == DownloadStatus::Downloading {
                return;
            }
            item.status = status;
            if let Some(p) = file_path {
                item.file_path = Some(p);
            }
        }
        drop(guard);
        self.persist();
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
        let mut guard = match self.items.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if let Some(item) = guard.iter_mut().find(|i| i.id == id) {
            if matches!(
                item.status,
                DownloadStatus::Cancelled | DownloadStatus::Completed | DownloadStatus::Paused
            ) {
                return;
            }
            item.status = DownloadStatus::Completed;
            item.file_path = Some(file_path.to_string());
            item.downloaded_bytes = total_bytes;
            item.total_bytes = total_bytes;
            item.speed_bps = 0;
            item.eta_seconds = None;
            item.completed_at = Some(Self::now_secs());
        }
        drop(guard);
        self.persist();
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
        let mut guard = match self.items.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if let Some(item) = guard.iter_mut().find(|i| i.id == id) {
            if matches!(
                item.status,
                DownloadStatus::Completed | DownloadStatus::Cancelled | DownloadStatus::Paused
            ) {
                return;
            }
            if let Some((actual_bytes, total)) = progress {
                item.downloaded_bytes = actual_bytes;
                item.total_bytes = total;
            }
            item.status = DownloadStatus::Failed;
            item.error_message = Some(error.to_string());
            item.speed_bps = 0;
            item.eta_seconds = None;
        }
        drop(guard);
        self.persist();
    }

    fn reconcile_offline_file(&self, observed: &DownloadItem) {
        let Some(dir) = &self.data_dir else { return };
        let updated = {
            let mut items = self.items.lock().unwrap_or_else(|p| p.into_inner());
            let Some(current) = items.iter_mut().find(|current| &**current == observed) else {
                // A new download, cancellation or other change owns the current state.
                return;
            };
            Self::restore_item(current, dir);
            current.status == DownloadStatus::Failed
        };
        if updated {
            self.persist();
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

        let file_path = match item.file_path {
            Some(ref p) => PathBuf::from(p),
            None => {
                return DownloadReply {
                    status: 404,
                    headers: headers_cors,
                    body: b"File Not Available".to_vec(),
                };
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
            worker_engine.persist();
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

        assert!(is_adaptive_manifest_content_type(
            "application/vnd.apple.mpegurl; charset=utf-8"
        ));
        assert!(is_adaptive_manifest_content_type("application/dash+xml"));
        assert!(!is_adaptive_manifest_content_type("video/mp4"));
    }
}
