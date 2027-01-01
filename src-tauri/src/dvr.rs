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
const RECOVERY_UNVERIFIED: &str =
    "Recording incomplete: saved media could not be verified after interruption.";
const RECOVERY_METADATA_UNAVAILABLE: &str = "DVR recording metadata is unreadable or not a regular owned file. Preserve it, correct storage access and restart.";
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PartialReason {
    SourceEndedEarly,
    StoppedEarly,
    StartedLate,
    CaptureLimit,
    Interrupted,
    InsufficientMedia,
}

#[derive(Debug, Clone, Copy)]
enum FinishKind {
    SourceEnded,
    Deadline,
    UnobservedDeadline,
    Manual,
    CaptureLimit,
    Interrupted,
}

#[derive(Debug, Clone)]
struct PendingFinish {
    expected_owner: Option<RecordingStopOwner>,
    observed_at: i64,
    kind: FinishKind,
    error: Option<String>,
    programme_covered: bool,
}

/// Exact user-reviewed schedule identity, without credential, file or media payloads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecordingCancelOwner {
    pub id: String,
    pub channel_id: String,
    pub programme_id: Option<String>,
    pub start_time: i64,
    pub end_time: i64,
    pub padding_start_mins: u32,
    pub padding_end_mins: u32,
    pub series_rule_id: Option<String>,
    pub created_at: i64,
    pub scheduled_capture: Option<bool>,
}

impl From<&Recording> for RecordingCancelOwner {
    fn from(row: &Recording) -> Self {
        Self {
            id: row.id.clone(),
            channel_id: row.channel_id.clone(),
            programme_id: row.programme_id.clone(),
            start_time: row.start_time,
            end_time: row.end_time,
            padding_start_mins: row.padding_start_mins,
            padding_end_mins: row.padding_end_mins,
            series_rule_id: row.series_rule_id.clone(),
            created_at: row.created_at,
            scheduled_capture: row.scheduled_capture,
        }
    }
}

/// Exact active capture generation reviewed by the caller, excluding mutable progress.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecordingStopOwner {
    pub schedule: RecordingCancelOwner,
    pub capture_started_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generation: Option<RecordingGeneration>,
}

impl From<&Recording> for RecordingStopOwner {
    fn from(row: &Recording) -> Self {
        Self {
            schedule: RecordingCancelOwner::from(row),
            capture_started_at: row.capture_started_at,
            generation: row.generation.clone(),
        }
    }
}

fn stop_request_matches(row: &Recording, expected: &RecordingStopOwner) -> bool {
    expected.schedule == RecordingCancelOwner::from(row)
        && expected.capture_started_at == row.capture_started_at
        // Older frontends do not send this field. Preserve that request shape
        // while making every generation-qualified request exact.
        && expected
            .generation
            .as_ref()
            .is_none_or(|generation| row.generation.as_ref() == Some(generation))
}

/// Opaque lineage for newly created recordings. Legacy rows remain unqualified.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct RecordingGeneration(String);

impl TryFrom<String> for RecordingGeneration {
    type Error = String;
    fn try_from(value: String) -> Result<Self, Self::Error> {
        if value.len() == 64
            && value
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            Ok(Self(value))
        } else {
            Err("Invalid recording generation.".into())
        }
    }
}

impl From<RecordingGeneration> for String {
    fn from(value: RecordingGeneration) -> Self {
        value.0
    }
}

impl RecordingGeneration {
    fn mint_with(fill: impl FnOnce(&mut [u8]) -> Result<(), ()>) -> Result<Self, IngestError> {
        let mut bytes = [0u8; 32];
        fill(&mut bytes).map_err(|_| {
            IngestError::new(ErrorCode::Storage, "Could not establish recording lineage.")
        })?;
        Ok(Self(bytes.iter().map(|b| format!("{b:02x}")).collect()))
    }

    fn mint() -> Result<Self, IngestError> {
        Self::mint_with(|bytes| getrandom::fill(bytes).map_err(|_| ()))
    }
}

#[cfg(test)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingLineageOwner {
    pub id: String,
    pub generation: RecordingGeneration,
}

#[cfg(test)]
impl RecordingLineageOwner {
    pub fn from_recording(row: &Recording) -> Option<Self> {
        Some(Self {
            id: row.id.clone(),
            generation: row.generation.clone()?,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generation: Option<RecordingGeneration>,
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
    #[serde(default)]
    pub scheduled_capture: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheduled_xtream_owner: Option<crate::xtream::ScheduledXtreamOwner>,
    #[serde(default)]
    pub capture_started_at: Option<i64>,
    #[serde(default)]
    pub capture_ended_at: Option<i64>,
    #[serde(default)]
    pub partial_reason: Option<PartialReason>,
    /// Output-only projection; unresolved durable finish is never terminal authority.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub finish_pending: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cleanup_intent: Option<CleanupIntent>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct CleanupIdentity {
    device: u64,
    file: u64,
    bytes: u64,
    modified_seconds: i64,
    modified_nanos: i64,
}
impl CleanupIdentity {
    fn same_object(&self, other: &Self) -> bool {
        self.device == other.device && self.file == other.file
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct CleanupFileReceipt {
    name: String,
    identity: CleanupIdentity,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct CleanupIntent {
    folder: String,
    directory: CleanupIdentity,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent: Option<CleanupIdentity>,
    files: Vec<CleanupFileReceipt>,
}
const CLEANUP_PENDING: &str = "Recording file cleanup pending. Retry deletion to verify and finish; unowned files will be preserved.";
const MAX_CLEANUP_ENTRIES: usize = 100_000;
#[cfg(test)]
#[derive(Clone, Copy, PartialEq, Eq)]
enum CleanupFault {
    AfterIntent,
    AfterFirstUnlink,
    BeforeFinalCommit,
    ForeignAfterEnumeration,
    DirectorySyncRefused,
    ParentSyncRefused,
}

#[cfg(unix)]
fn cleanup_identity(meta: &fs::Metadata) -> CleanupIdentity {
    use std::os::unix::fs::MetadataExt;
    CleanupIdentity {
        device: meta.dev(),
        file: meta.ino(),
        bytes: meta.len(),
        modified_seconds: meta.mtime(),
        modified_nanos: meta.mtime_nsec(),
    }
}

/// Directory fd pinned through every no-follow file admission/unlink.
/// Metadata from a pathname alone is insufficient to authorize deletion.
#[cfg(unix)]
struct CleanupDirectory {
    folder: PathBuf,
    parent: File,
    directory: File,
    leaf: std::ffi::CString,
}
#[cfg(unix)]
impl CleanupDirectory {
    fn changed() -> std::io::Error {
        std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Recording directory or file identity changed during cleanup.",
        )
    }
    fn open_at(parent: &File, name: &std::ffi::CStr, flags: i32) -> std::io::Result<File> {
        use std::os::fd::{AsRawFd, FromRawFd};
        // SAFETY: parent remains alive, name is NUL-terminated; returned fd is
        // uniquely owned by the File. Never follow a link or block on a FIFO.
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                flags | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
            )
        };
        if fd < 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(unsafe { File::from_raw_fd(fd) })
    }
    fn open(folder: &Path) -> std::io::Result<Self> {
        use std::os::unix::{ffi::OsStrExt, fs::OpenOptionsExt};
        let mut directory = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open("/")?;
        let mut parent = None;
        let mut leaf = None;
        for component in folder.components() {
            match component {
                std::path::Component::RootDir => (),
                std::path::Component::Normal(name) => {
                    let name =
                        std::ffi::CString::new(name.as_bytes()).map_err(|_| Self::changed())?;
                    let next =
                        Self::open_at(&directory, &name, libc::O_RDONLY | libc::O_DIRECTORY)?;
                    parent = Some(directory);
                    directory = next;
                    leaf = Some(name);
                }
                _ => return Err(Self::changed()),
            }
        }
        if !folder.is_absolute() {
            return Err(Self::changed());
        }
        Ok(Self {
            folder: folder.to_path_buf(),
            parent: parent.ok_or_else(Self::changed)?,
            directory,
            leaf: leaf.ok_or_else(Self::changed)?,
        })
    }
    fn identity(&self) -> std::io::Result<CleanupIdentity> {
        Ok(cleanup_identity(&self.directory.metadata()?))
    }
    fn file_identity(file: &File) -> std::io::Result<CleanupIdentity> {
        Ok(cleanup_identity(&file.metadata()?))
    }
    fn parent_identity(&self) -> std::io::Result<CleanupIdentity> {
        Ok(cleanup_identity(&self.parent.metadata()?))
    }
    fn verify_absent(folder: &Path, expected_parent: &CleanupIdentity) -> std::io::Result<()> {
        use std::os::unix::ffi::OsStrExt;
        let parent = Self::open(folder.parent().ok_or_else(Self::changed)?)?;
        if !parent.identity()?.same_object(expected_parent) {
            return Err(Self::changed());
        }
        let name = std::ffi::CString::new(folder.file_name().ok_or_else(Self::changed)?.as_bytes())
            .map_err(|_| Self::changed())?;
        let absent = || matches!(Self::open_at(&parent.directory,&name,libc::O_RDONLY|libc::O_DIRECTORY),Err(e) if e.kind()==std::io::ErrorKind::NotFound);
        if !absent() {
            return Err(Self::changed());
        }
        parent.directory.sync_all()?;
        parent.verify_path()?;
        if !absent() {
            return Err(Self::changed());
        }
        Ok(())
    }
    fn verify_path(&self) -> std::io::Result<()> {
        if !safe_existing_ancestors(&self.folder) {
            return Err(Self::changed());
        }
        let meta = fs::symlink_metadata(&self.folder)?;
        if !meta.is_dir() || !self.identity()?.same_object(&cleanup_identity(&meta)) {
            return Err(Self::changed());
        }
        Ok(())
    }
    fn open_file(&self, name: &str) -> std::io::Result<File> {
        if !DvrEngine::owned_cleanup_filename(name) {
            return Err(Self::changed());
        }
        let name = std::ffi::CString::new(name).map_err(|_| Self::changed())?;
        let file = Self::open_at(&self.directory, &name, libc::O_RDONLY)?;
        if !single_link_file(&file.metadata()?) {
            return Err(Self::changed());
        }
        Ok(file)
    }
    fn list(&self) -> std::io::Result<Vec<CleanupFileReceipt>> {
        self.verify_path()?;
        let mut files = Vec::new();
        for entry in fs::read_dir(&self.folder)? {
            if files.len() >= MAX_CLEANUP_ENTRIES {
                return Err(Self::changed());
            }
            let entry = entry?;
            let name = entry.file_name();
            let name = name.to_str().ok_or_else(Self::changed)?;
            let file = self.open_file(name)?;
            files.push(CleanupFileReceipt {
                name: name.into(),
                identity: cleanup_identity(&file.metadata()?),
            });
        }
        self.verify_path()?;
        files.sort_by(|a, b| {
            (a.name == "playlist.m3u8", &a.name).cmp(&(b.name == "playlist.m3u8", &b.name))
        });
        Ok(files)
    }
    fn remove_file(&self, expected: &CleanupFileReceipt) -> std::io::Result<()> {
        use std::os::fd::AsRawFd;
        self.verify_path()?;
        let file = match self.open_file(&expected.name) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error),
        };
        if cleanup_identity(&file.metadata()?) != expected.identity {
            return Err(Self::changed());
        }
        let name = std::ffi::CString::new(expected.name.as_str()).map_err(|_| Self::changed())?;
        // SAFETY: unlinkat operates on the pinned directory descriptor and
        // removes only this single entry, never traversing a symlink or tree.
        // No portable atomic compare-unlink exists against noncooperating
        // same-user replacement of this exact leaf; do not claim such a CAS.
        if unsafe { libc::unlinkat(self.directory.as_raw_fd(), name.as_ptr(), 0) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
    fn remove_empty(
        self,
        refuse_directory_sync: bool,
        refuse_parent_sync: bool,
    ) -> std::io::Result<()> {
        use std::os::fd::AsRawFd;
        self.verify_path()?;
        if !self.list()?.is_empty() {
            return Err(Self::changed());
        }
        // Flush all admitted unlink operations before removing the directory.
        // If the filesystem cannot confirm this, keep the durable pending row.
        if refuse_directory_sync {
            return Err(Self::changed());
        }
        self.directory.sync_all()?;
        let current = Self::open_at(&self.parent, &self.leaf, libc::O_RDONLY | libc::O_DIRECTORY)?;
        if !self
            .identity()?
            .same_object(&cleanup_identity(&current.metadata()?))
        {
            return Err(Self::changed());
        }
        // SAFETY: the final operation is nonrecursive and rooted in the pinned
        // parent descriptor. A newly added entry makes it fail, not disappear.
        if unsafe {
            libc::unlinkat(
                self.parent.as_raw_fd(),
                self.leaf.as_ptr(),
                libc::AT_REMOVEDIR,
            )
        } != 0
        {
            return Err(std::io::Error::last_os_error());
        }
        // The directory removal is a parent-directory metadata update.
        // Only a successful parent sync can authorize final row retirement.
        if refuse_parent_sync {
            return Err(Self::changed());
        }
        self.parent.sync_all()?;
        if !matches!(Self::open_at(&self.parent,&self.leaf,libc::O_RDONLY|libc::O_DIRECTORY),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
        {
            return Err(Self::changed());
        }
        Ok(())
    }
}

#[cfg(windows)]
mod cleanup_windows {
    use super::*;
    use std::ffi::{c_void, OsString};
    use std::os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::OpenOptionsExt,
        io::AsRawHandle,
    };
    type Handle = *mut c_void;
    const GENERIC_READ: u32 = 0x8000_0000;
    const GENERIC_WRITE: u32 = 0x4000_0000;
    const DELETE_ACCESS: u32 = 0x0001_0000;
    const SHARE_ALL: u32 = 1 | 2 | 4;
    const BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const DIRECTORY: u32 = 0x10;
    const REPARSE_POINT: u32 = 0x400;
    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        lo: u32,
        hi: u32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct FileInformation {
        attributes: u32,
        created: FileTime,
        accessed: FileTime,
        written: FileTime,
        volume: u32,
        size_hi: u32,
        size_lo: u32,
        links: u32,
        index_hi: u32,
        index_lo: u32,
    }
    #[repr(C)]
    struct Disposition {
        delete_file: u8,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(handle: Handle, info: *mut FileInformation) -> i32;
        fn GetFinalPathNameByHandleW(
            handle: Handle,
            buffer: *mut u16,
            count: u32,
            flags: u32,
        ) -> u32;
        fn SetFileInformationByHandle(
            handle: Handle,
            class: i32,
            data: *const c_void,
            size: u32,
        ) -> i32;
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }
    fn changed() -> std::io::Error {
        std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Recording directory or file identity changed during cleanup.",
        )
    }
    fn wide(path: &Path) -> std::io::Result<Vec<u16>> {
        let mut encoded: Vec<u16> = path.as_os_str().encode_wide().collect();
        if encoded.contains(&0) {
            return Err(changed());
        }
        encoded.push(0);
        Ok(encoded)
    }
    fn info(file: &File, directory: bool) -> std::io::Result<CleanupIdentity> {
        let mut value = FileInformation::default();
        // SAFETY: live std handle and correctly laid-out writable Win32 buffer.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle() as Handle, &mut value) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        if value.attributes & REPARSE_POINT != 0
            || (value.attributes & DIRECTORY != 0) != directory
            || (!directory && value.links != 1)
        {
            return Err(changed());
        }
        let wide = |hi: u32, lo: u32| ((hi as u64) << 32) | lo as u64;
        Ok(CleanupIdentity {
            device: value.volume as u64,
            file: wide(value.index_hi, value.index_lo),
            bytes: wide(value.size_hi, value.size_lo),
            modified_seconds: wide(value.written.hi, value.written.lo) as i64,
            modified_nanos: 0,
        })
    }
    fn handle_path(file: &File) -> std::io::Result<PathBuf> {
        let mut buffer = vec![0u16; 32768];
        // SAFETY: live file handle and writable UTF-16 buffer of advertised length.
        let n = unsafe {
            GetFinalPathNameByHandleW(
                file.as_raw_handle() as Handle,
                buffer.as_mut_ptr(),
                buffer.len() as u32,
                0,
            )
        };
        if n == 0 || n as usize >= buffer.len() {
            return Err(changed());
        }
        buffer.truncate(n as usize);
        Ok(PathBuf::from(OsString::from_wide(&buffer)))
    }
    fn open(path: &Path, directory: bool, delete: bool) -> std::io::Result<File> {
        let flags = OPEN_REPARSE_POINT | if directory { BACKUP_SEMANTICS } else { 0 };
        let mode = GENERIC_READ
            | if directory { GENERIC_WRITE } else { 0 }
            | if delete { DELETE_ACCESS } else { 0 };
        let file = OpenOptions::new()
            .access_mode(mode)
            .share_mode(SHARE_ALL)
            .custom_flags(flags)
            .open(path)?;
        info(&file, directory)?;
        Ok(file)
    }
    fn dispose(file: &File) -> std::io::Result<()> {
        // FILE_DISPOSITION_INFO.DeleteFile is BOOLEAN; handle refers to the
        // exact checked non-reparse object, not a later pathname replacement.
        let data = Disposition { delete_file: 1 };
        // SAFETY: valid handle, FileDispositionInfo=4, correct struct size.
        if unsafe {
            SetFileInformationByHandle(
                file.as_raw_handle() as Handle,
                4,
                (&data as *const Disposition).cast(),
                std::mem::size_of::<Disposition>() as u32,
            )
        } == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
    pub(super) struct CleanupDirectory {
        folder: PathBuf,
        directory: File,
        parent: File,
        resolved: PathBuf,
    }
    impl CleanupDirectory {
        pub(super) fn open(folder: &Path) -> std::io::Result<Self> {
            if !safe_existing_ancestors(folder) {
                return Err(changed());
            }
            let resolved = fs::canonicalize(folder)?;
            let directory = open(folder, true, true)?;
            if handle_path(&directory)? != resolved {
                return Err(changed());
            }
            let parent = open(folder.parent().ok_or_else(changed)?, true, false)?;
            if handle_path(&parent)?.as_path() != resolved.parent().ok_or_else(changed)? {
                return Err(changed());
            }
            Ok(Self {
                folder: folder.to_path_buf(),
                directory,
                parent,
                resolved,
            })
        }
        pub(super) fn identity(&self) -> std::io::Result<CleanupIdentity> {
            info(&self.directory, true)
        }
        pub(super) fn parent_identity(&self) -> std::io::Result<CleanupIdentity> {
            info(&self.parent, true)
        }
        pub(super) fn verify_absent(
            folder: &Path,
            expected_parent: &CleanupIdentity,
        ) -> std::io::Result<()> {
            let parent_path = folder.parent().ok_or_else(changed)?;
            if !safe_existing_ancestors(parent_path) {
                return Err(changed());
            }
            let parent = open(parent_path, true, false)?;
            if !info(&parent, true)?.same_object(expected_parent)
                || handle_path(&parent)? != fs::canonicalize(parent_path)?
            {
                return Err(changed());
            }
            if !matches!(fs::symlink_metadata(folder),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
            {
                return Err(changed());
            }
            // Windows filesystem directory flush support is a real runtime gate.
            // Do not substitute metadata MoveFileEx or infer a durable deletion.
            parent.sync_all()?;
            if !info(&parent, true)?.same_object(expected_parent)
                || handle_path(&parent)? != fs::canonicalize(parent_path)?
                || !matches!(fs::symlink_metadata(folder),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
            {
                return Err(changed());
            }
            Ok(())
        }
        fn verify_path(&self) -> std::io::Result<()> {
            if !safe_existing_ancestors(&self.folder) {
                return Err(changed());
            }
            let current = open(&self.folder, true, false)?;
            if handle_path(&current)? != self.resolved
                || !self.identity()?.same_object(&info(&current, true)?)
            {
                return Err(changed());
            }
            Ok(())
        }
        pub(super) fn open_file(&self, name: &str) -> std::io::Result<File> {
            if !DvrEngine::owned_cleanup_filename(name) {
                return Err(changed());
            }
            self.verify_path()?;
            let file = open(&self.folder.join(name), false, true)?;
            if handle_path(&file)?.parent() != Some(self.resolved.as_path()) {
                return Err(changed());
            }
            Ok(file)
        }
        pub(super) fn file_identity(file: &File) -> std::io::Result<CleanupIdentity> {
            info(file, false)
        }
        pub(super) fn list(&self) -> std::io::Result<Vec<CleanupFileReceipt>> {
            self.verify_path()?;
            let mut files = Vec::new();
            for entry in fs::read_dir(&self.folder)? {
                if files.len() >= MAX_CLEANUP_ENTRIES {
                    return Err(changed());
                }
                let entry = entry?;
                let name = entry.file_name();
                let name = name.to_str().ok_or_else(changed)?;
                let file = self.open_file(name)?;
                files.push(CleanupFileReceipt {
                    name: name.into(),
                    identity: info(&file, false)?,
                });
            }
            self.verify_path()?;
            files.sort_by(|a, b| {
                (a.name == "playlist.m3u8", &a.name).cmp(&(b.name == "playlist.m3u8", &b.name))
            });
            Ok(files)
        }
        pub(super) fn remove_file(&self, expected: &CleanupFileReceipt) -> std::io::Result<()> {
            let path = self.folder.join(&expected.name);
            let file = match self.open_file(&expected.name) {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(error) => return Err(error),
            };
            if info(&file, false)? != expected.identity {
                return Err(changed());
            }
            dispose(&file)?;
            drop(file);
            match fs::symlink_metadata(path) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                _ => Err(changed()),
            }
        }
        pub(super) fn remove_empty(
            self,
            refuse_directory_sync: bool,
            refuse_parent_sync: bool,
        ) -> std::io::Result<()> {
            self.verify_path()?;
            if !self.list()?.is_empty() {
                return Err(changed());
            }
            if refuse_directory_sync {
                return Err(changed());
            }
            // Handle-disposition alone does not prove crash durability. Only
            // proceed on an actual successful filesystem directory flush.
            self.directory.sync_all()?;
            dispose(&self.directory)?;
            let folder = self.folder.clone();
            let parent = self.parent;
            drop(self.directory);
            if !matches!(fs::symlink_metadata(&folder),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
            {
                return Err(changed());
            }
            if refuse_parent_sync {
                return Err(changed());
            }
            parent.sync_all()?;
            if !matches!(fs::symlink_metadata(folder),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
            {
                return Err(changed());
            }
            Ok(())
        }
    }
    pub(super) fn persist_metadata(path: &Path, expected: &[u8]) -> std::io::Result<()> {
        let parent = path.parent().ok_or_else(changed)?;
        if !safe_existing_ancestors(parent) {
            return Err(changed());
        }
        match fs::symlink_metadata(path) {
            Ok(m) if single_link_file(&m) => (),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err(changed()),
        }
        let tmp = path.with_file_name(format!(
            "{}.tmp",
            path.file_name().unwrap_or_default().to_string_lossy()
        ));
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .read(true)
            .share_mode(SHARE_ALL)
            .custom_flags(OPEN_REPARSE_POINT)
            .open(&tmp)?;
        let admitted = info(&file, false)?;
        let result = (|| {
            file.write_all(expected)?;
            file.sync_all()?;
            let named = open(&tmp, false, false)?;
            if !info(&named, false)?.same_object(&admitted) || !safe_existing_ancestors(parent) {
                return Err(changed());
            }
            let source = wide(&tmp)?;
            let target = wide(path)?;
            // SAFETY: NUL-terminated wide paths. REPLACE_EXISTING | WRITE_THROUGH
            // makes this same-volume metadata replacement wait for disk commit.
            if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0x1 | 0x8) } == 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        })();
        if result.is_err() {
            if open(&tmp, false, true)
                .is_ok_and(|named| info(&named, false).is_ok_and(|id| id.same_object(&admitted)))
            {
                if let Ok(named) = open(&tmp, false, true) {
                    if info(&named, false).is_ok_and(|id| id.same_object(&admitted)) {
                        let _ = dispose(&named);
                    }
                }
            }
        }
        result
    }
}
#[cfg(windows)]
use cleanup_windows::CleanupDirectory;

// Exact on-disk bytes and the decoded rows from that same admission read.
type RecordingsAdmission = (Vec<u8>, Vec<Recording>);

impl Recording {
    fn is_recovered_partial(&self) -> bool {
        self.status == RecordingStatus::Failed
            && self.error_message.as_deref() == Some(RECOVERED_PARTIAL)
    }

    fn has_partial_footage(&self) -> bool {
        self.is_recovered_partial()
            || (self.status == RecordingStatus::Failed
                && self.partial_reason.is_some()
                && self.duration_secs > 0
                && self.file_path.is_some())
    }

    fn finish_schedule(&mut self, finish: &PendingFinish, has_media: bool) {
        self.capture_ended_at = if matches!(finish.kind, FinishKind::UnobservedDeadline) {
            None
        } else {
            Some(finish.observed_at)
        };
        let reason = if !has_media {
            Some(PartialReason::InsufficientMedia)
        } else if matches!(
            finish.kind,
            FinishKind::Interrupted | FinishKind::UnobservedDeadline
        ) {
            Some(PartialReason::Interrupted)
        } else if matches!(finish.kind, FinishKind::CaptureLimit) {
            Some(PartialReason::CaptureLimit)
        } else if finish.observed_at < self.end_time {
            Some(match finish.kind {
                FinishKind::SourceEnded => PartialReason::SourceEndedEarly,
                FinishKind::Manual => PartialReason::StoppedEarly,
                _ => PartialReason::Interrupted,
            })
        } else if !finish.programme_covered {
            // A duration sum or wall-clock fetch duration cannot establish
            // programme coverage: padding, historical segments and gaps count too.
            Some(PartialReason::InsufficientMedia)
        } else {
            None
        };
        self.partial_reason = reason;
        self.status = if reason.is_some() {
            RecordingStatus::Failed
        } else {
            RecordingStatus::Completed
        };
        self.error_message = reason.map(|reason| finish.error.clone().unwrap_or_else(|| match reason {
            PartialReason::SourceEndedEarly => "Recording incomplete: the source ended before the scheduled programme ended.",
            PartialReason::StoppedEarly => "Recording incomplete: stopped before the scheduled programme ended.",
            PartialReason::StartedLate => "Recording incomplete: capture started after the scheduled programme began.",
            PartialReason::CaptureLimit => "Recording incomplete: the capture limit was reached.",
            PartialReason::Interrupted => "Recording incomplete: capture was interrupted.",
            PartialReason::InsufficientMedia => "Recording incomplete: insufficient saved media for the scheduled programme.",
        }.into()));
    }

    // Historical test fixture for recovered, unverified rows; production
    // deletion uses the checked cleanup-intent transaction.
    #[cfg(test)]
    fn quarantine_failed_scheduled_delete(&mut self) {
        // A failed recursive deletion can have already removed some of the
        // files, whether this row was active, completed, or partial.
        self.status = RecordingStatus::Failed;
        self.duration_secs = 0;
        self.partial_reason = None;
        self.error_message = Some(RECOVERY_UNVERIFIED.into());
    }

    fn is_expiry_or_quota_eligible(&self) -> bool {
        // Keep the previous automatic cleanup eligibility. Newly typed failed
        // scheduled captures retain their saved portion for explicit guarded
        // deletion; automatic expiry/quota deletion needs the same exact
        // owner checks before it can safely admit this additional class.
        self.cleanup_intent.is_none()
            && (self.status == RecordingStatus::Completed || self.is_recovered_partial())
    }
}

/// Persisted byte totals include the exact manifest as well as saved segments.
fn resized_manifest_total(
    total: u64,
    old_manifest_len: usize,
    new_manifest_len: usize,
) -> Result<u64, IngestError> {
    total
        .checked_sub(old_manifest_len as u64)
        .and_then(|segment_bytes| segment_bytes.checked_add(new_manifest_len as u64))
        .ok_or_else(|| {
            IngestError::new(ErrorCode::Storage, "Recording size could not be verified.")
        })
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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
#[cfg(test)]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DvrBackupConfiguration {
    pub config: DvrConfig,
    pub rules: Vec<SeriesRule>,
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

#[derive(Debug, Clone, PartialEq, Eq)]
struct CaptureWorkerOwner {
    schedule: RecordingCancelOwner,
    file_path: Option<String>,
    generation: Option<RecordingGeneration>,
}

impl From<&Recording> for CaptureWorkerOwner {
    fn from(row: &Recording) -> Self {
        Self {
            schedule: RecordingCancelOwner::from(row),
            file_path: row.file_path.clone(),
            generation: row.generation.clone(),
        }
    }
}

type CaptureWorkerGuard<'a> = (&'a CaptureWorkerOwner, &'a Arc<CaptureStop>);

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

fn single_link_file(meta: &fs::Metadata) -> bool {
    if !meta.is_file() || meta.file_type().is_symlink() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() != 1 {
            return false;
        }
    }
    true
}

fn safe_existing_ancestors(path: &Path) -> bool {
    path.is_absolute()
        && !path.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir | std::path::Component::CurDir
            )
        })
        && path
            .ancestors()
            .filter(|a| a.is_absolute())
            .all(|ancestor| match fs::symlink_metadata(ancestor) {
                Ok(meta) => meta.is_dir() && !meta.file_type().is_symlink(),
                Err(error) => error.kind() == std::io::ErrorKind::NotFound,
            })
}

fn open_owned_regular(path: &Path) -> std::io::Result<File> {
    let leaf = fs::symlink_metadata(path)?;
    if !single_link_file(&leaf) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Not an owned regular DVR file",
        ));
    }
    let file = File::open(path)?;
    let opened = file.metadata()?;
    if !single_link_file(&opened) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Not an owned regular DVR file",
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if opened.dev() != leaf.dev() || opened.ino() != leaf.ino() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "DVR file changed before read",
            ));
        }
    }
    Ok(file)
}

fn read_owned_regular(path: &Path) -> std::io::Result<Vec<u8>> {
    let mut file = open_owned_regular(path)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The local playback admission reads only the bounded manifest; referenced
/// media receipt validation below uses file metadata, not their payloads.
fn read_owned_playback_manifest(path: &Path) -> Option<String> {
    let file = open_owned_regular(path).ok()?;
    let len = file.metadata().ok()?.len();
    if len == 0 || len > MAX_HLS_PLAYLIST_BYTES as u64 {
        return None;
    }
    let mut bytes = Vec::with_capacity(len as usize);
    file.take(MAX_HLS_PLAYLIST_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.is_empty() || bytes.len() > MAX_HLS_PLAYLIST_BYTES {
        return None;
    }
    String::from_utf8(bytes).ok()
}

#[derive(Clone)]
struct ColdRecoveryReceipt {
    metadata_raw: Vec<u8>,
    storage_path: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesEvaluation {
    pub recordings: Vec<SeriesScheduled>,
    pub no_match: Vec<usize>,
    pub existing_partial: Vec<usize>,
    pub rejected: Vec<SeriesRejection>,
    pub retryable: Vec<usize>,
    pub retention_pending: bool,
    pub retention_changed: bool,
}

#[derive(Debug, Serialize)]
pub struct SeriesScheduled {
    pub index: usize,
    pub recording: Recording,
}

#[derive(Debug, Serialize)]
pub struct SeriesRejection {
    pub index: usize,
    pub reason: &'static str,
}

impl SeriesEvaluation {
    fn extend(&mut self, other: Self) {
        self.recordings.extend(other.recordings);
        self.no_match.extend(other.no_match);
        self.existing_partial.extend(other.existing_partial);
        self.rejected.extend(other.rejected);
        self.retryable.extend(other.retryable);
    }
}

#[derive(Clone)]
pub struct DvrEngine {
    dir: Option<PathBuf>,
    recordings: Arc<Mutex<Vec<Recording>>>,
    recovery_pending: Arc<Mutex<Option<ColdRecoveryReceipt>>>,
    metadata_unavailable: bool,
    rules: Arc<Mutex<Vec<SeriesRule>>>,
    config: Arc<Mutex<DvrConfig>>,
    active_captures: ActiveCaptures,
    pending_finishes: Arc<Mutex<HashMap<String, PendingFinish>>>,
    /// In-memory only stream URLs for scheduled recordings; never written to disk.
    scheduled_urls: Arc<Mutex<HashMap<String, String>>>,
    rebound_scheduled_urls: Arc<Mutex<HashMap<String, String>>>,
    xtream_providers: Option<crate::xtream::Providers>,
    #[cfg(test)]
    fixture_loopback: bool,
    #[cfg(test)]
    cleanup_fault: Arc<Mutex<Option<CleanupFault>>>,
}

/// Stalker native recording ownership is not implemented. Its reserved
/// playlist member namespace must not enter generic HLS scheduling.
pub(crate) fn stalker_recording_channel_id(channel: &str) -> bool {
    channel.starts_with("stalker-")
        || channel
            .split_once('~')
            .is_some_and(|(_, key)| key.starts_with("stalker-"))
}

pub(crate) fn stalker_recording_stream(raw: &str) -> bool {
    [
        "stalker://",
        "stalker-vod://",
        "stalker-owned://",
        "stalker-owned-catchup://",
        "stalker-catchup://",
    ]
    .iter()
    .any(|prefix| raw.starts_with(*prefix))
}

pub(crate) fn stalker_recording_unsupported() -> IngestError {
    IngestError::new(
        ErrorCode::UnsupportedStream,
        "Recording from a Stalker source requires native recording-owner integration.",
    )
}

impl DvrEngine {
    pub fn new(app_data_dir: Option<PathBuf>) -> Self {
        let (dir, recordings, rules, config, recovery_pending, metadata_unavailable) =
            if let Some(base) = app_data_dir {
                let dvr_dir = base.join("dvr");
                let directory_safe = safe_existing_ancestors(&dvr_dir)
                    && fs::create_dir_all(&dvr_dir).is_ok()
                    && safe_existing_ancestors(&dvr_dir);
                if directory_safe {
                    let _ = set_private_permissions(&dvr_dir, 0o700);
                }
                let config = if directory_safe {
                    Self::read_config(&dvr_dir)
                } else {
                    DvrConfig::default()
                };
                let loaded = if directory_safe {
                    Self::read_recordings_admission(&dvr_dir)
                } else {
                    Err(IngestError::new(
                        ErrorCode::Storage,
                        RECOVERY_METADATA_UNAVAILABLE,
                    ))
                };
                let metadata_unavailable = loaded.is_err();
                let (metadata_raw, mut recordings) = loaded
                    .ok()
                    .flatten()
                    .map(|(raw, rows)| (Some(raw), rows))
                    .unwrap_or_default();
                let rules = if directory_safe {
                    Self::read_rules(&dvr_dir)
                } else {
                    Vec::new()
                };

                // Cold recovery is transactional: no successful terminal state
                // is published before its metadata commit.
                let receipt = metadata_raw.map(|metadata_raw| ColdRecoveryReceipt {
                    metadata_raw,
                    storage_path: config.storage_path.clone(),
                });
                let recovery_pending = receipt.filter(|receipt| {
                    Self::recover_interrupted_recordings(&dvr_dir, &mut recordings, receipt)
                        .is_err()
                });
                (
                    Some(dvr_dir),
                    recordings,
                    rules,
                    config,
                    recovery_pending,
                    metadata_unavailable,
                )
            } else {
                (
                    None,
                    Vec::new(),
                    Vec::new(),
                    DvrConfig::default(),
                    None,
                    false,
                )
            };

        Self {
            dir,
            recordings: Arc::new(Mutex::new(recordings)),
            recovery_pending: Arc::new(Mutex::new(recovery_pending)),
            metadata_unavailable,
            rules: Arc::new(Mutex::new(rules)),
            config: Arc::new(Mutex::new(config)),
            active_captures: Arc::new(Mutex::new(HashMap::new())),
            pending_finishes: Arc::new(Mutex::new(HashMap::new())),
            scheduled_urls: Arc::new(Mutex::new(HashMap::new())),
            rebound_scheduled_urls: Arc::new(Mutex::new(HashMap::new())),
            xtream_providers: None,
            #[cfg(test)]
            fixture_loopback: false,
            #[cfg(test)]
            cleanup_fault: Arc::new(Mutex::new(None)),
        }
    }

    pub(crate) fn with_xtream_providers(mut self, providers: crate::xtream::Providers) -> Self {
        self.xtream_providers = Some(providers);
        self
    }

    fn capture_policy(&self) -> fetch::Policy {
        #[cfg(test)]
        if self.fixture_loopback {
            return fetch::Policy {
                allow_loopback: true,
                only_hosts: &["127.0.0.1"],
                max_redirects: 0,
                ..fetch::Policy::default()
            };
        }
        fetch::Policy::default()
    }

    fn recovery_owned_manifest(
        dir: &Path,
        receipt: &ColdRecoveryReceipt,
        rec: &Recording,
    ) -> Option<PathBuf> {
        Self::owned_manifest_at_roots(&receipt.storage_path, Some(dir), rec)
    }

    fn active_owned_manifest(&self, rec: &Recording) -> Option<PathBuf> {
        let storage_path = self.get_config().storage_path;
        Self::owned_manifest_at_roots(&storage_path, self.dir.as_deref(), rec)
    }

    /// Only a recorder-owned manifest and its exact, flat recording directory
    /// grant permission to remove files. A retained path is not an authority.
    /// This also prevents a corrupted row from deleting app-data (including
    /// the process-lifetime preference writer lock) or an ancestor of it.
    fn owned_recording_cleanup_directory(
        &self,
        rec: &Recording,
    ) -> Result<Option<PathBuf>, IngestError> {
        let refused = || {
            IngestError::new(ErrorCode::Storage,
            "Unverified recording files cannot be deleted. Their owner and location must be checked.")
        };
        if rec.error_message.as_deref() == Some(RECOVERY_UNVERIFIED) || rec.cleanup_intent.is_some()
        {
            return Err(refused());
        }
        if rec.file_path.is_none() {
            return if rec.file_size_bytes == 0 {
                Ok(None)
            } else {
                Err(refused())
            };
        }
        let manifest = self.active_owned_manifest(rec).ok_or_else(refused)?;
        let folder = manifest.parent().ok_or_else(refused)?;
        let application_data = self
            .dir
            .as_deref()
            .and_then(Path::parent)
            .ok_or_else(refused)?;
        let canonical_folder = fs::canonicalize(folder).map_err(|_| refused())?;
        let canonical_app_data = fs::canonicalize(application_data).map_err(|_| refused())?;
        if canonical_app_data.starts_with(&canonical_folder) {
            return Err(refused());
        }
        let meta = fs::symlink_metadata(&manifest).map_err(|_| refused())?;
        if !single_link_file(&meta) || meta.len() > MAX_HLS_PLAYLIST_BYTES as u64 {
            return Err(refused());
        }
        let bytes = read_owned_regular(&manifest).map_err(|_| refused())?;
        if !bytes.starts_with(b"#EXTM3U\n") {
            return Err(refused());
        }
        // Native captures are flat: playlists and numbered MPEG-TS segments,
        // including their atomic-write temporaries. Unknown regular files,
        // hardlinks, symlinks or nested folders may belong to someone else.
        for entry in fs::read_dir(folder).map_err(|_| refused())? {
            let entry = entry.map_err(|_| refused())?;
            let name = entry.file_name();
            let name = name.to_str().ok_or_else(refused)?;
            let meta = fs::symlink_metadata(entry.path()).map_err(|_| refused())?;
            if !Self::owned_cleanup_filename(name) || !single_link_file(&meta) {
                return Err(refused());
            }
        }
        Ok(Some(folder.to_path_buf()))
    }

    fn owned_cleanup_filename(name: &str) -> bool {
        let base = name.strip_suffix(".tmp").unwrap_or(name);
        base == "playlist.m3u8"
            || base
                .strip_prefix("segment_")
                .and_then(|v| v.strip_suffix(".ts"))
                .and_then(|v| v.parse::<u64>().ok())
                .is_some_and(|index| base == format!("segment_{index}.ts"))
    }

    /// The recording layout is flat. Never recurse into a directory named by
    /// retained metadata; remove only the admitted files, then remove the
    /// empty directory. A newly added foreign file cannot be recursively erased.
    #[cfg(test)]
    fn remove_owned_flat_recording_files(folder: &Path) -> std::io::Result<()> {
        let changed = || {
            std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Recording directory changed during cleanup.",
            )
        };
        if !safe_existing_ancestors(folder) {
            return Err(changed());
        }
        let canonical = fs::canonicalize(folder)?;
        let mut files = Vec::new();
        for entry in fs::read_dir(folder)? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                return Err(changed());
            };
            if !Self::owned_cleanup_filename(name)
                || !single_link_file(&fs::symlink_metadata(entry.path())?)
            {
                return Err(changed());
            }
            files.push(entry.path());
        }
        // Preserve the manifest until the other owned files were removed.
        files.sort_by_key(|path| path.file_name().is_some_and(|name| name == "playlist.m3u8"));
        for path in files {
            if !safe_existing_ancestors(folder)
                || fs::canonicalize(folder)? != canonical
                || !single_link_file(&fs::symlink_metadata(&path)?)
            {
                return Err(changed());
            }
            fs::remove_file(path)?;
        }
        if !safe_existing_ancestors(folder) || fs::canonicalize(folder)? != canonical {
            return Err(changed());
        }
        // Nonempty means another entry appeared: preserve it, refuse completion.
        fs::remove_dir(folder)
    }

    #[cfg(test)]
    fn take_cleanup_fault(&self, expected: CleanupFault) -> bool {
        let mut fault = self.cleanup_fault.lock().unwrap();
        if *fault == Some(expected) {
            *fault = None;
            true
        } else {
            false
        }
    }
    fn prepare_cleanup_intent(
        &self,
        rec: &Recording,
    ) -> Result<Option<CleanupIntent>, IngestError> {
        let refused = || {
            IngestError::new(
                ErrorCode::Storage,
                "Recording cleanup authority could not be verified.",
            )
        };
        let Some(folder) = self.owned_recording_cleanup_directory(rec)? else {
            return Ok(None);
        };
        #[cfg(any(unix, windows))]
        {
            let directory = CleanupDirectory::open(&folder).map_err(|_| refused())?;
            let files = directory.list().map_err(|_| refused())?;
            let manifest = files
                .iter()
                .find(|f| f.name == "playlist.m3u8")
                .ok_or_else(refused)?;
            if manifest.identity.bytes > MAX_HLS_PLAYLIST_BYTES as u64 {
                return Err(refused());
            }
            let mut file = directory
                .open_file("playlist.m3u8")
                .map_err(|_| refused())?;
            if CleanupDirectory::file_identity(&file).map_err(|_| refused())? != manifest.identity {
                return Err(refused());
            }
            let mut header = [0u8; 8];
            file.read_exact(&mut header).map_err(|_| refused())?;
            if &header != b"#EXTM3U\n" {
                return Err(refused());
            }
            Ok(Some(CleanupIntent {
                folder: folder.to_str().ok_or_else(refused)?.into(),
                directory: directory.identity().map_err(|_| refused())?,
                parent: Some(directory.parent_identity().map_err(|_| refused())?),
                files,
            }))
        }
        #[cfg(not(any(unix, windows)))]
        {
            let _ = folder;
            Err(IngestError::new(ErrorCode::Storage,"Safe file cleanup is unavailable on this platform. Keep the recording files until supported cleanup is available."))
        }
    }

    fn verified_cleanup_total(&self, recs: &[Recording]) -> Result<u64, IngestError> {
        let unavailable = || {
            IngestError::new(
                ErrorCode::Storage,
                "DVR recording usage could not be verified.",
            )
        };
        let mut ids = std::collections::HashSet::new();
        recs.iter().try_fold(0u64, |total, row| {
            if row.id.is_empty() || !ids.insert(row.id.as_str()) {
                return Err(unavailable());
            }
            let Some(intent) = self.prepare_cleanup_intent(row)? else {
                return Ok(total);
            };
            intent.files.iter().try_fold(total, |sum, file| {
                sum.checked_add(file.identity.bytes).ok_or_else(unavailable)
            })
        })
    }

    fn cleanup_rows_current(&self, recs: &[Recording]) -> bool {
        self.dir
            .as_deref()
            .and_then(|dir| read_owned_regular(&dir.join(RECORDINGS_FILE)).ok())
            .is_some_and(|raw| {
                serde_json::to_vec_pretty(recs).is_ok_and(|expected| raw == expected)
            })
    }
    fn persist_cleanup_rows_checked(&self, recs: &[Recording]) -> Result<(), IngestError> {
        let refuse = || {
            IngestError::new(
                ErrorCode::Storage,
                "Could not durably confirm recording cleanup intent.",
            )
        };
        let dir = self.dir.as_deref().ok_or_else(refuse)?;
        let expected = serde_json::to_vec_pretty(recs).map_err(|_| refuse())?;
        #[cfg(windows)]
        cleanup_windows::persist_metadata(&dir.join(RECORDINGS_FILE), &expected)
            .map_err(|_| refuse())?;
        #[cfg(not(windows))]
        {
            Self::atomic_write_file(
                &dir.join(RECORDINGS_FILE),
                &expected,
                "Could not commit recording cleanup intent.",
            )?;
            File::open(dir)
                .and_then(|directory| directory.sync_all())
                .map_err(|_| refuse())?;
        }
        if !read_owned_regular(&dir.join(RECORDINGS_FILE)).is_ok_and(|actual| actual == expected) {
            return Err(refuse());
        }
        Ok(())
    }

    fn resume_cleanup_intent(
        &self,
        row: &Recording,
        intent: &CleanupIntent,
        previously_pending: bool,
    ) -> Result<(), IngestError> {
        let refuse = || {
            IngestError::new(
                ErrorCode::Storage,
                "Recording cleanup is pending: exact files could not all be verified and removed.",
            )
        };
        let storage = self.get_config().storage_path;
        let expected = Self::expected_manifest_at_roots(&storage, self.dir.as_deref(), row)
            .ok_or_else(refuse)?;
        let folder = expected.parent().ok_or_else(refuse)?;
        if folder.to_str() != Some(intent.folder.as_str())
            || intent.files.is_empty()
            || intent.files.len() > MAX_CLEANUP_ENTRIES
            || !intent.files.iter().any(|f| f.name == "playlist.m3u8")
        {
            return Err(refuse());
        }
        let expected_parent = intent.parent.as_ref().ok_or_else(refuse)?;
        let mut names = std::collections::HashSet::new();
        if intent
            .files
            .iter()
            .any(|f| !Self::owned_cleanup_filename(&f.name) || !names.insert(f.name.as_str()))
        {
            return Err(refuse());
        }
        #[cfg(any(unix, windows))]
        {
            // Resolve a prior pending owner path only after its exact parent
            // confirms durable absence. This is not proof disk bytes were freed:
            // an external rename may have moved the admitted folder elsewhere.
            // Fresh automatic cleanup must not count such an absence as removal.
            match fs::symlink_metadata(folder) {
                Err(error)
                    if error.kind() == std::io::ErrorKind::NotFound && previously_pending =>
                {
                    CleanupDirectory::verify_absent(folder, expected_parent)
                        .map_err(|_| refuse())?;
                    return Ok(());
                }
                Err(_) => return Err(refuse()),
                Ok(_) => {}
            }
            let app_data = self
                .dir
                .as_deref()
                .and_then(Path::parent)
                .ok_or_else(refuse)?;
            let canonical = fs::canonicalize(folder).map_err(|_| refuse())?;
            if fs::canonicalize(app_data)
                .map_err(|_| refuse())?
                .starts_with(&canonical)
            {
                return Err(refuse());
            }
            let directory = CleanupDirectory::open(folder).map_err(|_| refuse())?;
            if !directory
                .identity()
                .map_err(|_| refuse())?
                .same_object(&intent.directory)
                || !directory
                    .parent_identity()
                    .map_err(|_| refuse())?
                    .same_object(expected_parent)
            {
                return Err(refuse());
            }
            let actual = directory.list().map_err(|_| refuse())?;
            if actual.iter().any(|file| !intent.files.contains(file)) {
                return Err(refuse());
            }
            // The list persisted before any unlink, including identity and size.
            // Missing members may already have been removed before a crash.
            #[cfg(test)]
            if self.take_cleanup_fault(CleanupFault::ForeignAfterEnumeration) {
                fs::write(
                    folder.join("foreign-after-admission.txt"),
                    b"authored foreign entry",
                )
                .map_err(|_| refuse())?;
            }
            for file in &intent.files {
                directory.remove_file(file).map_err(|_| refuse())?;
                #[cfg(test)]
                if self.take_cleanup_fault(CleanupFault::AfterFirstUnlink) {
                    return Err(refuse());
                }
            }
            #[cfg(test)]
            let (refuse_directory_sync, refuse_parent_sync) = (
                self.take_cleanup_fault(CleanupFault::DirectorySyncRefused),
                self.take_cleanup_fault(CleanupFault::ParentSyncRefused),
            );
            #[cfg(not(test))]
            let (refuse_directory_sync, refuse_parent_sync) = (false, false);
            directory
                .remove_empty(refuse_directory_sync, refuse_parent_sync)
                .map_err(|_| refuse())?;
            Ok(())
        }
        #[cfg(not(any(unix, windows)))]
        {
            Err(refuse())
        }
    }

    fn cleanup_plan(
        &self,
        recs: &[Recording],
        index: usize,
    ) -> Result<Option<CleanupIntent>, IngestError> {
        let rec = &recs[index];
        if recs.iter().filter(|row| row.id == rec.id).count() != 1 {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner is ambiguous; deletion refused.",
            ));
        }
        match &rec.cleanup_intent {
            Some(intent)
                if rec.status == RecordingStatus::Failed
                    && rec.error_message.as_deref() == Some(CLEANUP_PENDING) =>
            {
                Ok(Some(intent.clone()))
            }
            Some(_) => Err(IngestError::new(
                ErrorCode::Storage,
                "Recording cleanup intent is inconsistent. Preserve the files for review.",
            )),
            None => self.prepare_cleanup_intent(rec),
        }
    }

    /// A durable failed/pending row fences every capture writer before any
    /// file mutation, and is retained until an exact cleanup receipt.
    fn retire_recording_at(
        &self,
        recs: &mut Vec<Recording>,
        index: usize,
        delete_files: bool,
    ) -> Result<(), IngestError> {
        self.refuse_pending_finish(&recs[index].id)?;
        if !delete_files && recs[index].cleanup_intent.is_some() {
            return Err(IngestError::new(ErrorCode::Storage, CLEANUP_PENDING));
        }
        let plan = if delete_files {
            self.cleanup_plan(recs, index)?
        } else {
            None
        };
        if let Some(intent) = plan {
            let previously_pending = recs[index].cleanup_intent.is_some();
            if !previously_pending {
                // The file admission can take time. Recheck the exact durable
                // collection now, before installing our first pending intent.
                // This protects against stale receipts, not an external CAS.
                if !self.cleanup_rows_current(recs) {
                    return Err(IngestError::new(
                        ErrorCode::Storage,
                        "Recording cleanup metadata changed before intent. Reload before retrying.",
                    ));
                }
                let previous = recs[index].clone();
                recs[index].cleanup_intent = Some(intent.clone());
                recs[index].status = RecordingStatus::Failed;
                recs[index].error_message = Some(CLEANUP_PENDING.into());
                recs[index].duration_secs = 0;
                recs[index].partial_reason = None;
                let pending = recs[index].clone();
                if let Err(error) = self.persist_cleanup_rows_checked(recs) {
                    // No files were touched. Restore prior in-memory row only
                    // if exact durable prior still matches this collection.
                    recs[index] = previous;
                    let prior_exact = self
                        .dir
                        .as_deref()
                        .and_then(|dir| read_owned_regular(&dir.join(RECORDINGS_FILE)).ok())
                        .is_some_and(|raw| {
                            serde_json::to_vec_pretty(&*recs).is_ok_and(|expected| raw == expected)
                        });
                    if !prior_exact {
                        recs[index] = pending;
                        self.signal_stop_capture(&recs[index].id);
                    }
                    return Err(error);
                }
            } else {
                // A cold/pending resume may only use the same exact durable
                // receipt. Never overwrite a changed metadata collection.
                if !self.cleanup_rows_current(recs) {
                    return Err(IngestError::new(
                        ErrorCode::Storage,
                        "Recording cleanup metadata changed. Reload before retrying.",
                    ));
                }
                self.persist_cleanup_rows_checked(recs)?;
            }
            self.pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(&recs[index].id);
            self.signal_stop_capture(&recs[index].id);
            #[cfg(test)]
            if self.take_cleanup_fault(CleanupFault::AfterIntent) {
                return Err(IngestError::new(ErrorCode::Storage, CLEANUP_PENDING));
            }
            self.resume_cleanup_intent(&recs[index], &intent, previously_pending)?;
            #[cfg(test)]
            if self.take_cleanup_fault(CleanupFault::BeforeFinalCommit) {
                let dir = self.dir.as_ref().unwrap();
                fs::create_dir(dir.join(format!("{RECORDINGS_FILE}.tmp"))).unwrap();
            }
            if !self.cleanup_rows_current(recs) {
                return Err(IngestError::new(ErrorCode::Storage,"Recording cleanup metadata changed before finalization. Reload to verify the pending row."));
            }
            let pending = recs.remove(index);
            if let Err(error) = self.persist_cleanup_rows_checked(recs) {
                recs.insert(index, pending);
                return Err(error);
            }
            return Ok(());
        }
        // Metadata-only deletion or a scheduled row without any files.
        let removed = recs.remove(index);
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs.insert(index, removed);
                return Err(error);
            }
        }
        self.pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&removed.id);
        self.signal_stop_capture(&removed.id);
        Ok(())
    }

    fn expected_manifest_at_roots(
        storage_path: &str,
        dir: Option<&Path>,
        rec: &Recording,
    ) -> Option<PathBuf> {
        if rec.id.is_empty()
            || !rec
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return None;
        }
        let path = PathBuf::from(rec.file_path.as_deref()?);
        if !path.is_absolute()
            || path.components().any(|c| {
                matches!(
                    c,
                    std::path::Component::ParentDir | std::path::Component::CurDir
                )
            })
        {
            return None;
        }
        let expected_suffix = PathBuf::from(safe_name(&rec.channel_name))
            .join("2026")
            .join(format!("{}_{}", safe_name(&rec.title), rec.id))
            .join("playlist.m3u8");
        let roots = std::iter::once(PathBuf::from(storage_path))
            .chain(dir.map(|root| root.join("recordings")));
        let matches_root = roots
            .into_iter()
            .any(|root| root.is_absolute() && path == root.join(&expected_suffix));
        if !matches_root {
            return None;
        }
        Some(path)
    }

    fn owned_manifest_at_roots(
        storage_path: &str,
        dir: Option<&Path>,
        rec: &Recording,
    ) -> Option<PathBuf> {
        let path = Self::expected_manifest_at_roots(storage_path, dir, rec)?;
        // Reject both a leaf link and any symlinked directory in the supplied
        // string. In particular, a correctly named owner below a linked
        // channel directory must not grant authority over its target.
        for ancestor in path.ancestors().filter(|a| a.is_absolute()) {
            let meta = fs::symlink_metadata(ancestor).ok()?;
            if meta.file_type().is_symlink()
                || (ancestor == path && !single_link_file(&meta))
                || (ancestor != path && !meta.is_dir())
            {
                return None;
            }
        }
        Some(path)
    }

    fn read_recordings_admission(dir: &Path) -> Result<Option<RecordingsAdmission>, IngestError> {
        let fail = || IngestError::new(ErrorCode::Storage, RECOVERY_METADATA_UNAVAILABLE);
        let path = dir.join(RECORDINGS_FILE);
        match fs::symlink_metadata(&path) {
            Ok(meta) if single_link_file(&meta) => {
                let raw = read_owned_regular(&path).map_err(|_| fail())?;
                let rows = serde_json::from_slice::<Vec<Recording>>(&raw).map_err(|_| fail())?;
                Ok(Some((raw, rows)))
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                // No target plus a retained transaction temp is not an
                // established empty store.
                match fs::symlink_metadata(dir.join(format!("{RECORDINGS_FILE}.tmp"))) {
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                    _ => Err(fail()),
                }
            }
            _ => Err(fail()),
        }
    }

    fn recovery_metadata_current(dir: &Path, receipt: &ColdRecoveryReceipt) -> bool {
        safe_existing_ancestors(dir)
            && read_owned_regular(&dir.join(RECORDINGS_FILE))
                .is_ok_and(|current| current == receipt.metadata_raw)
    }

    /// Recover only the regular, uniquely named media actually referenced by
    /// a recorder-owned manifest. A crash may have saved a segment and
    /// manifest before the batched metadata checkpoint was written.
    fn saved_manifest_receipt(path: &Path, manifest: &str) -> Option<(u64, u64)> {
        if path.file_name()?.to_str()? != "playlist.m3u8" || !manifest.starts_with("#EXTM3U\n") {
            return None;
        }
        let mut size = u64::try_from(manifest.len()).ok()?;
        let mut duration = 0u64;
        let mut pending = None;
        let mut seen = std::collections::HashSet::new();
        let mut version = false;
        let mut target = None;
        let mut last_index = None;
        let mut sequence = false;
        let mut vod = false;
        let mut ended = false;
        for line in manifest.lines().skip(1) {
            if line.is_empty() {
                continue;
            }
            if ended {
                return None;
            }
            if let Some(value) = line.strip_prefix("#EXTINF:") {
                if pending.is_some() || !version || target.is_none() || !sequence {
                    return None;
                }
                let value = value.split_once(',')?.0.parse::<f64>().ok()?;
                if !value.is_finite() || value <= 0.0 || value > 86_400.0 {
                    return None;
                }
                let rounded = value.round() as u64;
                if rounded > target? {
                    return None;
                }
                pending = Some(rounded);
            } else if line.starts_with('#') {
                // The recorder writes only these tags. Reject external key,
                // map, variant, URI-bearing, and unknown tags rather than
                // certifying a malformed or unrelated playlist as recoverable.
                if pending.is_some() {
                    return None;
                }
                if line == "#EXT-X-VERSION:3" && !version && seen.is_empty() {
                    version = true;
                } else if let Some(value) = line.strip_prefix("#EXT-X-TARGETDURATION:") {
                    let parsed = value.parse::<u64>().ok()?;
                    if target.is_some() || !seen.is_empty() || !(1..=86_400).contains(&parsed) {
                        return None;
                    }
                    target = Some(parsed);
                } else if line == "#EXT-X-MEDIA-SEQUENCE:0" && !sequence && seen.is_empty() {
                    sequence = true;
                } else if line == "#EXT-X-DISCONTINUITY" && !seen.is_empty() {
                } else if line == "#EXT-X-PLAYLIST-TYPE:VOD" && !vod {
                    vod = true;
                } else if line == "#EXT-X-ENDLIST" {
                    ended = true;
                } else {
                    return None;
                }
            } else {
                let number = line.strip_prefix("segment_")?.strip_suffix(".ts")?;
                let index = number.parse::<u64>().ok()?;
                if number != index.to_string()
                    || !seen.insert(index)
                    || last_index.is_some_and(|last| index <= last)
                {
                    return None;
                }
                last_index = Some(index);
                let part = pending.take()?;
                let meta = fs::symlink_metadata(path.parent()?.join(line)).ok()?;
                if !single_link_file(&meta) || meta.len() == 0 {
                    return None;
                }
                size = size.checked_add(meta.len())?;
                duration = duration.checked_add(part)?.max(1);
            }
        }
        if pending.is_some() || !version || target.is_none() || !sequence {
            return None;
        }
        Some((size, duration))
    }

    fn recover_interrupted_recordings(
        dir: &Path,
        recordings: &mut Vec<Recording>,
        receipt: &ColdRecoveryReceipt,
    ) -> Result<(), IngestError> {
        if !recordings
            .iter()
            .any(|r| r.status == RecordingStatus::Recording)
        {
            return Ok(());
        }
        let changed_receipt = || {
            IngestError::new(ErrorCode::Storage, "DVR recording metadata changed during recovery. Restart to load the current records.")
        };
        if !Self::recovery_metadata_current(dir, receipt) {
            return Err(changed_receipt());
        }
        let mut owner_counts = HashMap::new();
        for rec in recordings.iter() {
            *owner_counts.entry(rec.id.clone()).or_insert(0usize) += 1;
        }
        let mut next = recordings.clone();
        let mut changed_playlists: Vec<(Recording, PathBuf, String, String)> = Vec::new();
        let mut failure = None;
        let now = now_secs();
        for rec in next
            .iter_mut()
            .filter(|r| r.status == RecordingStatus::Recording)
        {
            rec.status = RecordingStatus::Failed;
            rec.duration_secs = 0;
            rec.error_message = Some(RECOVERY_UNVERIFIED.into());
            if owner_counts.get(&rec.id) != Some(&1) {
                continue;
            }
            let Some(path) = Self::recovery_owned_manifest(dir, receipt, rec) else {
                continue;
            };
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if !meta.is_file() || meta.len() > MAX_HLS_PLAYLIST_BYTES as u64 {
                continue;
            }
            let Ok(content) = read_owned_regular(&path).and_then(|bytes| {
                String::from_utf8(bytes).map_err(|_| {
                    std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "Invalid DVR manifest encoding",
                    )
                })
            }) else {
                continue;
            };
            let Some((actual_size, actual_duration)) =
                Self::saved_manifest_receipt(&path, &content)
            else {
                continue;
            };
            // Only an exact recorder-owned empty manifest establishes that
            // no segments reached the playlist; corrupt/missing media is
            // explicitly unverified, not proof of zero capture.
            if actual_duration == 0 {
                rec.error_message = Some(
                    "Recording incomplete: interrupted before media segments could be captured."
                        .into(),
                );
                rec.file_size_bytes = actual_size;
                continue;
            }
            rec.file_size_bytes = actual_size;
            rec.error_message =
                Some("Recording incomplete: interrupted by application shutdown.".into());
            let mut finalized = content.clone();
            if !finalized.lines().any(|line| line == "#EXT-X-ENDLIST") {
                if !finalized.ends_with('\n') {
                    finalized.push('\n');
                }
                if !finalized.contains("#EXT-X-PLAYLIST-TYPE:VOD") {
                    finalized.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
                }
                finalized.push_str("#EXT-X-ENDLIST\n");
            }
            let Ok(exact_size) =
                resized_manifest_total(actual_size, content.len(), finalized.len())
            else {
                continue;
            };
            if finalized != content {
                if Self::recovery_owned_manifest(dir, receipt, rec).as_ref() != Some(&path)
                    || !read_owned_regular(&path).is_ok_and(|current| current == content.as_bytes())
                {
                    continue;
                }
                if let Err(error) = Self::atomic_write_file(
                    &path,
                    finalized.as_bytes(),
                    "Could not finalize interrupted recording playlist.",
                ) {
                    failure = Some(error);
                    break;
                }
                changed_playlists.push((rec.clone(), path, content, finalized));
            }
            rec.error_message = Some(RECOVERED_PARTIAL.into());
            if rec.scheduled_capture == Some(true) {
                rec.partial_reason = Some(PartialReason::Interrupted);
            } else {
                rec.end_time = now;
            }
            rec.duration_secs = actual_duration;
            rec.file_size_bytes = exact_size;
        }
        let committed = if let Some(error) = failure {
            Err(error)
        } else if Self::recovery_metadata_current(dir, receipt) {
            Self::atomic_write_json(dir, RECORDINGS_FILE, &next)
        } else {
            Err(changed_receipt())
        };
        if let Err(error) = committed {
            for (owner, path, old, candidate) in changed_playlists {
                // Roll back only our exact candidate in the same admitted
                // owner folder. Never replace a newer or relocated playlist.
                if Self::recovery_owned_manifest(dir, receipt, &owner).as_ref() == Some(&path)
                    && read_owned_regular(&path)
                        .is_ok_and(|current| current == candidate.as_bytes())
                {
                    let _ = Self::atomic_write_file(
                        &path,
                        old.as_bytes(),
                        "Could not restore interrupted recording playlist.",
                    );
                }
            }
            return Err(error);
        }
        *recordings = next;
        Ok(())
    }

    fn ensure_recovered(&self) -> Result<(), IngestError> {
        if self.metadata_unavailable {
            return Err(IngestError::new(
                ErrorCode::Storage,
                RECOVERY_METADATA_UNAVAILABLE,
            ));
        }
        let mut pending = self
            .recovery_pending
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let Some(receipt) = pending.as_ref() else {
            return Ok(());
        };
        let dir = self.dir.as_ref().ok_or_else(|| {
            IngestError::new(ErrorCode::Storage, "DVR recovery storage is unavailable.")
        })?;
        let mut rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        Self::recover_interrupted_recordings(dir, &mut rows, receipt)?;
        *pending = None;
        Ok(())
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
        let json = serde_json::to_vec_pretty(data)
            .map_err(|_| IngestError::new(ErrorCode::Storage, "Could not serialize DVR data."))?;
        Self::atomic_write_file(
            &dir.join(file_name),
            &json,
            "Could not commit DVR metadata.",
        )?;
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
        let refuse = || IngestError::new(ErrorCode::Storage, message);
        let parent = path.parent().ok_or_else(refuse)?;
        if !safe_existing_ancestors(parent) || !parent.is_dir() {
            return Err(refuse());
        }
        match fs::symlink_metadata(path) {
            Ok(meta) if single_link_file(&meta) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            _ => return Err(refuse()),
        }
        let temp = path.with_file_name(format!(
            "{}.tmp",
            path.file_name().unwrap_or_default().to_string_lossy()
        ));
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp).map_err(|_| refuse())?;
        // The exclusive create cannot follow or truncate an existing link.
        // On Unix, verify that the path still names this single-linked handle
        // before rename and before cleanup. This is not a descriptor-anchored
        // cross-process transaction; unrelated writers are not supported.
        let matches_handle = |file: &File| {
            let Ok(opened) = file.metadata() else {
                return false;
            };
            let Ok(named) = fs::symlink_metadata(&temp) else {
                return false;
            };
            if !single_link_file(&opened) || !single_link_file(&named) {
                return false;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if opened.dev() != named.dev() || opened.ino() != named.ino() {
                    return false;
                }
            }
            true
        };
        if file.write_all(contents).is_err()
            || file.sync_all().is_err()
            || !matches_handle(&file)
            || !safe_existing_ancestors(parent)
            || fs::rename(&temp, path).is_err()
        {
            if matches_handle(&file) {
                let _ = fs::remove_file(&temp);
            }
            return Err(refuse());
        }
        Ok(())
    }

    #[cfg(test)]
    fn save_recordings_internal(&self) -> Result<(), IngestError> {
        self.ensure_recovered()?;
        if let Some(dir) = &self.dir {
            let recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs)?;
        }
        Ok(())
    }

    fn save_worker_progress(
        &self,
        owner: &CaptureWorkerOwner,
        worker: &Arc<CaptureStop>,
    ) -> Result<bool, IngestError> {
        let recovery = self
            .recovery_pending
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if self.metadata_unavailable || recovery.is_some() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording recovery is pending; progress write refused.",
            ));
        }
        let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matches = rows.iter().filter(|row| row.id == owner.schedule.id);
        let Some(row) = matches.next() else {
            return Ok(false);
        };
        if matches.next().is_some()
            || row.status != RecordingStatus::Recording
            || !self.worker_matches_row(row, Some((owner, worker)))
            || self
                .pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .contains_key(&row.id)
        {
            return Ok(false);
        }
        if let Some(dir) = &self.dir {
            // Do not clone and release: Stop, Delete, and replacement must
            // serialize ahead of or after this exact metadata checkpoint.
            Self::atomic_write_json(dir, RECORDINGS_FILE, &*rows)?;
        }
        Ok(true)
    }

    // Caller holds the recording row lock. Pending finish reservation,
    // destructive mutation and new capture admission use rows -> finishes.
    fn refuse_pending_finish(&self, recording_id: &str) -> Result<(), IngestError> {
        if self
            .pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains_key(recording_id)
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording finish is not yet saved. Check storage and refresh recording state.",
            ));
        }
        Ok(())
    }

    fn refuse_pending_channel_finish(
        &self,
        rows: &[Recording],
        channel_id: &str,
    ) -> Result<(), IngestError> {
        let pending = self
            .pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        if rows
            .iter()
            .any(|row| row.channel_id == channel_id && pending.contains_key(&row.id))
        {
            return Err(IngestError::new(ErrorCode::Storage,
                "Check the previous recording state before starting or scheduling another capture on this channel."));
        }
        Ok(())
    }

    fn add_recording(&self, recording: Recording) -> Result<(), IngestError> {
        self.ensure_recovered()?;
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        self.refuse_pending_channel_finish(&recs, &recording.channel_id)?;
        if recs.iter().any(|row| row.id == recording.id)
            || self.active_owned_manifest(&recording).is_none()
        {
            // A manual creation can race a configuration change between
            // constructing its folder and committing its row.
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner or storage location changed before creation.",
            ));
        }
        recs.insert(0, recording);
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs.remove(0);
                return Err(error);
            }
        }
        Ok(())
    }

    pub fn get_recordings_checked(&self) -> Result<Vec<Recording>, IngestError> {
        if self.metadata_unavailable {
            return Err(IngestError::new(
                ErrorCode::Storage,
                RECOVERY_METADATA_UNAVAILABLE,
            ));
        }
        Ok(self.get_recordings())
    }

    fn checked_recording_total(rows: &[Recording]) -> Result<u64, IngestError> {
        let unavailable = || {
            IngestError::new(
                ErrorCode::Storage,
                "DVR recording usage could not be verified.",
            )
        };
        let mut ids = std::collections::HashSet::new();
        rows.iter().try_fold(0u64, |total, row| {
            // One structural admission predicate for both the UI usage
            // receipt and the quota/retention policy that may delete media.
            // This is not a re-stat of every historical terminal recording.
            let has_path = row
                .file_path
                .as_deref()
                .is_some_and(|path| !path.trim().is_empty());
            if row.id.is_empty()
                || !ids.insert(row.id.as_str())
                || matches!(
                    row.error_message.as_deref(),
                    Some(RECOVERY_UNVERIFIED)
                        | Some(CLEANUP_PENDING)
                        | Some("Recording incomplete: interrupted by application shutdown.")
                )
                || (row.file_size_bytes > 0 && !has_path)
                || (matches!(
                    row.status,
                    RecordingStatus::Recording | RecordingStatus::Completed
                ) && (!has_path || row.file_size_bytes == 0))
                || (row.status == RecordingStatus::Completed && row.duration_secs == 0)
                || (matches!(
                    row.status,
                    RecordingStatus::Scheduled | RecordingStatus::Cancelled
                ) && row.file_size_bytes > 0)
            {
                return Err(unavailable());
            }
            total
                .checked_add(row.file_size_bytes)
                .ok_or_else(unavailable)
        })
    }

    pub fn get_storage_info_checked(&self) -> Result<StorageInfo, IngestError> {
        // Do not sum the unavailable projection: its older metadata may not
        // describe present bytes. A successful retry must publish first.
        self.ensure_recovered()?;
        self.retry_pending_finishes()?;
        let (used_by_recordings_bytes, recording_count) = {
            let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            let total = Self::checked_recording_total(&rows)?;
            (total, rows.len())
        };
        Ok(self.storage_info_for_total(used_by_recordings_bytes, recording_count))
    }

    pub fn get_recordings(&self) -> Vec<Recording> {
        // Explicit Refresh and ordinary scheduler ticks retry a recoverable
        // storage obstruction, without admitting an uncommitted terminal row.
        if self.ensure_recovered().is_ok() {
            let _ = self.retry_pending_finishes();
        }
        let pending = self
            .recovery_pending
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let mut rows = {
            let owned_rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            let finishes = self
                .pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            let mut projection = owned_rows.clone();
            for row in projection
                .iter_mut()
                .filter(|row| finishes.contains_key(&row.id))
            {
                row.finish_pending = Some(true);
            }
            for row in projection.iter_mut().filter(|row| {
                row.status == RecordingStatus::Recording
                    && finishes.get(&row.id).is_some_and(|finish| {
                        row.scheduled_capture == Some(true)
                            || matches!(
                                finish.kind,
                                FinishKind::Interrupted
                                    | FinishKind::CaptureLimit
                                    | FinishKind::SourceEnded
                                    | FinishKind::UnobservedDeadline
                            )
                    })
            }) {
                row.status = RecordingStatus::Failed;
                row.duration_secs = 0;
                row.capture_ended_at = None;
                row.partial_reason = None;
                row.error_message = Some(
                    "Recording finish could not be saved. Check DVR storage and refresh to retry."
                        .into(),
                );
            }
            projection
        };
        if let Some(receipt) = pending.as_ref() {
            let dir = self.dir.as_deref();
            let receipt_current =
                dir.is_some_and(|dir| Self::recovery_metadata_current(dir, receipt));
            for rec in rows
                .iter_mut()
                .filter(|r| r.status == RecordingStatus::Recording)
            {
                // This is an unavailable projection only; original durable
                // bytes remain the retry authority, never a fake completion.
                rec.finish_pending = Some(true);
                rec.status = RecordingStatus::Failed;
                rec.duration_secs = 0;
                // If its published manifest is readable, distinguish exact
                // current owned bytes from the older metadata checkpoint.
                if let Some(path) = dir
                    .and_then(|dir| Self::recovery_owned_manifest(dir, receipt, rec))
                    .filter(|_| receipt_current)
                {
                    if let Ok(meta) = fs::symlink_metadata(&path) {
                        if meta.is_file() && meta.len() <= MAX_HLS_PLAYLIST_BYTES as u64 {
                            if let Ok(manifest) = read_owned_regular(&path).and_then(|bytes| {
                                String::from_utf8(bytes).map_err(|_| {
                                    std::io::Error::new(
                                        std::io::ErrorKind::InvalidData,
                                        "Invalid DVR manifest encoding",
                                    )
                                })
                            }) {
                                if let Some((bytes, _)) =
                                    Self::saved_manifest_receipt(&path, &manifest)
                                {
                                    rec.file_size_bytes = bytes;
                                }
                            }
                        }
                    }
                }
                rec.error_message = Some(if receipt_current { "Recording recovery could not be saved. Check DVR storage and refresh to retry." } else { "DVR recording metadata changed during recovery. Restart to load the current records." }.into());
            }
        }
        rows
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
        // Consistent lock order with recovery, tick, append, and serving.
        // Only an explicit root change needs to prove every retained owner.
        let pending = self
            .recovery_pending
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut cfg = self.config.lock().unwrap_or_else(|p| p.into_inner());
        if cfg.storage_path != new_config.storage_path {
            let would_lose_owner = self.metadata_unavailable
                || pending.is_some()
                || rows.iter().any(|row| {
                    (row.status == RecordingStatus::Recording || row.file_path.is_some())
                        && Self::owned_manifest_at_roots(
                            &new_config.storage_path,
                            self.dir.as_deref(),
                            row,
                        )
                        .is_none()
                });
            if would_lose_owner {
                return Err(IngestError::new(ErrorCode::Storage,
                    "DVR storage directory was not changed because existing recordings would lose their verified storage location. Keep the existing directory until those recordings are safely removed."));
            }
        }
        if let Some(dir) = &self.dir {
            Self::atomic_write_json(dir, CONFIG_FILE, &new_config)?;
        }
        *cfg = new_config.clone();
        Ok(new_config)
    }

    /// A backup snapshot cannot silently substitute constructor defaults after
    /// an unreadable file or export configuration that failed to reach disk.
    pub fn get_backup_configuration_checked(&self) -> Result<DvrBackupConfiguration, IngestError> {
        let fail = || {
            IngestError::new(
                ErrorCode::Storage,
                "DVR configuration could not be read safely.",
            )
        };
        let dir = self.dir.as_ref().ok_or_else(fail)?;
        if !fs::metadata(dir).map_err(|_| fail())?.is_dir() {
            return Err(fail());
        }
        // Mutations own either lock across their disk commit. Hold both for a
        // single receipt instead of reading configuration and rules separately.
        let current_config = self.config.lock().unwrap_or_else(|p| p.into_inner());
        let current_rules = self.rules.lock().unwrap_or_else(|p| p.into_inner());
        for name in [CONFIG_FILE, RULES_FILE] {
            match fs::symlink_metadata(dir.join(format!("{name}.tmp"))) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                _ => return Err(fail()),
            }
        }
        let config: DvrConfig = match fs::read(dir.join(CONFIG_FILE)) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| fail())?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => DvrConfig {
                storage_path: dir.join("recordings").to_string_lossy().to_string(),
                ..DvrConfig::default()
            },
            Err(_) => return Err(fail()),
        };
        let rules: Vec<SeriesRule> = match fs::read(dir.join(RULES_FILE)) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| fail())?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(_) => return Err(fail()),
        };
        let mut ids = std::collections::HashSet::new();
        if config.storage_path.trim().is_empty()
            || rules.iter().any(|rule| {
                rule.id.trim().is_empty()
                    || rule.title.trim().is_empty()
                    || !matches!(rule.record_type.as_str(), "all_episodes" | "new_only")
                    || !ids.insert(rule.id.clone())
            })
            || config != *current_config
            || rules != *current_rules
        {
            return Err(fail());
        }
        Ok(DvrBackupConfiguration { config, rules })
    }

    #[cfg(test)]
    fn get_storage_info(&self) -> StorageInfo {
        self.get_storage_info_checked()
            .expect("confirmed DVR storage receipt")
    }

    fn storage_info_for_total(
        &self,
        used_by_recordings_bytes: u64,
        recording_count: usize,
    ) -> StorageInfo {
        let cfg = self.get_config();
        let path = PathBuf::from(&cfg.storage_path);
        let _ = fs::create_dir_all(&path);

        let disk_metrics = query_disk_metrics(&path);
        let (total_disk_bytes, available_disk_bytes) = disk_metrics.unwrap_or_default();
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

    // Call only while the recording-row lock is held. Capture leases retire by
    // Arc identity, and row generation excludes mutable media progress.
    fn worker_matches_row(&self, row: &Recording, guard: Option<CaptureWorkerGuard<'_>>) -> bool {
        let Some((owner, worker)) = guard else {
            return true;
        };
        CaptureWorkerOwner::from(row) == *owner
            && self
                .active_captures
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .get(&row.id)
                .is_some_and(|active| Arc::ptr_eq(active, worker))
    }

    #[cfg(test)]
    fn mark_recording_failed(&self, recording_id: &str, message: &str) {
        self.mark_recording_failed_guarded(recording_id, message, None);
    }

    fn mark_recording_failed_guarded(
        &self,
        recording_id: &str,
        message: &str,
        guard: Option<CaptureWorkerGuard<'_>>,
    ) {
        let recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching = recs.iter().filter(|row| row.id == recording_id);
        let Some(rec) = matching.next() else {
            return;
        };
        if matching.next().is_some()
            || rec.status != RecordingStatus::Recording
            || !self.worker_matches_row(rec, guard)
        {
            return;
        }
        self.pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .entry(recording_id.to_owned())
            .or_insert(PendingFinish {
                expected_owner: Some(RecordingStopOwner::from(rec)),
                observed_at: now_secs(),
                kind: FinishKind::Interrupted,
                error: Some(message.into()),
                programme_covered: false,
            });
        // Retire the exact worker even if finalization cannot yet persist.
        // The owner-bound pending receipt blocks append/playback and is retried
        // by the normal recovery path; no terminal row is fabricated.
        self.signal_stop_capture(recording_id);
        let _pending_recovery = self.finish_recording_locked(recording_id, recs);
    }

    /// A downloaded segment is not a successful recording until it reaches disk.
    #[cfg(test)]
    fn store_capture_segment(
        &self,
        recording_id: &str,
        bytes: &[u8],
        duration: f64,
        source_target: Option<f64>,
        discontinuity: bool,
    ) -> bool {
        self.store_capture_segment_guarded(
            recording_id,
            bytes,
            duration,
            source_target,
            discontinuity,
            None,
        )
    }

    fn store_capture_segment_guarded(
        &self,
        recording_id: &str,
        bytes: &[u8],
        duration: f64,
        source_target: Option<f64>,
        discontinuity: bool,
        guard: Option<CaptureWorkerGuard<'_>>,
    ) -> bool {
        let reason = match self.append_segment_guarded(
            recording_id,
            bytes,
            duration,
            source_target,
            discontinuity,
            guard,
        ) {
            Ok(_) => return true,
            Err(error) if error.code == ErrorCode::UnsupportedStream => {
                "Recording stopped: the source exceeded the saved playlist's segment duration."
            }
            Err(_) => {
                "Could not save the next recording segment. Check DVR storage and free space."
            }
        };
        self.mark_recording_failed_guarded(recording_id, reason, guard);
        false
    }

    #[cfg(test)]
    fn accepts_capture_manifest(&self, recording_id: &str, manifest: &str) -> bool {
        self.accepts_capture_manifest_guarded(recording_id, manifest, None)
    }

    fn accepts_capture_manifest_guarded(
        &self,
        recording_id: &str,
        manifest: &str,
        guard: Option<CaptureWorkerGuard<'_>>,
    ) -> bool {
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
                self.mark_recording_failed_guarded(recording_id, message, guard);
                return false;
            }
        }
        true
    }

    fn claim_capture(&self, expected: &CaptureWorkerOwner) -> Option<CaptureLease> {
        let recording_id = &expected.schedule.id;
        let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matches = rows.iter().filter(|row| &row.id == recording_id);
        if !matches.next().is_some_and(|row| {
            row.status == RecordingStatus::Recording && CaptureWorkerOwner::from(row) == *expected
        }) || matches.next().is_some()
            || self
                .pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .contains_key(recording_id)
        {
            return None;
        }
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

    fn spawn_hls_capture(&self, owner: CaptureWorkerOwner, stream_url: Url, end_time: i64) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let Some(lease) = self.claim_capture(&owner) else {
            return;
        };
        let stop_flag = lease.stop_flag.clone();
        let engine = self.clone();
        handle.spawn(async move {
            let _lease = lease;
            engine
                .run_hls_capture(owner, stream_url, end_time, stop_flag)
                .await;
        });
    }

    async fn run_hls_capture(
        self,
        owner: CaptureWorkerOwner,
        initial_url: Url,
        end_time: i64,
        stop_flag: Arc<CaptureStop>,
    ) {
        let recording_id = owner.schedule.id.clone();
        let guard = Some((&owner, &stop_flag));
        let policy = self.capture_policy();
        let client = match fetch::guarded_client(&policy) {
            Ok(c) => c,
            Err(_) => {
                self.mark_recording_failed_guarded(
                    &recording_id,
                    "Could not initialize stream capture.",
                    guard,
                );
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
        let mut finish_kind = FinishKind::Deadline;
        let programme_window = if owner.schedule.scheduled_capture == Some(true) {
            owner
                .schedule
                .start_time
                .checked_mul(1000)
                .zip(owner.schedule.end_time.checked_mul(1000))
        } else {
            None
        };
        let mut coverage = ProgrammeCoverage::default();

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
                        self.mark_recording_failed_guarded(
                            &recording_id,
                            "Recording stopped: the stream stopped responding.",
                            guard,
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
                    self.mark_recording_failed_guarded(
                        &recording_id,
                        "Recording failed: the source did not return an HLS playlist.",
                        guard,
                    );
                    break;
                }
            };
            let base_url = fetched.final_url.clone();
            drop(fetched);

            if !self.accepts_capture_manifest_guarded(&recording_id, &manifest_text, guard) {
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
                        self.mark_recording_failed_guarded(
                            &recording_id,
                            "Recording failed: no playable HLS variant found.",
                            guard,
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
                    self.mark_recording_failed_guarded(&recording_id, "Recording stopped: a missing stream segment could not be recovered in order.", guard);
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
                            finish_kind = FinishKind::CaptureLimit;
                            stop_flag.cancel();
                            break;
                        }
                        if !self.store_capture_segment_guarded(
                            &recording_id,
                            &seg.body,
                            segment.duration,
                            Some(capture_target),
                            segment.discontinuous_after(last_discontinuity),
                            guard,
                        ) {
                            stop_flag.cancel();
                            break;
                        }
                        total_bytes = total_bytes.saturating_add(seg_len);
                        if let Some(window) = programme_window {
                            coverage.observe(&segment, window, last_discontinuity);
                        }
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
                            self.mark_recording_failed_guarded(
                                &recording_id,
                                "Recording stopped: stream segments could not be downloaded.",
                                guard,
                            );
                            stop_flag.cancel();
                        }
                        // A retry must land before any later segment is appended,
                        // even for a closed playlist that won't list new media.
                        break;
                    }
                }
            }

            if (is_endlist && pending_segment.is_none()) || stop_flag.is_cancelled() {
                if !stop_flag.is_cancelled() && now_secs() < end_time {
                    finish_kind = FinishKind::SourceEnded;
                }
                break;
            }
            if appended_any {
                match self.save_worker_progress(&owner, &stop_flag) {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(_) => {
                        self.mark_recording_failed_guarded(
                            &recording_id,
                            "Could not save recording progress. Check DVR storage and free space.",
                            guard,
                        );
                        break;
                    }
                }
            }
            let wait_ms = ((target_dur / 2.0).clamp(2.0, 6.0) * 1000.0) as u64;
            let mut slept = 0u64;
            while slept < wait_ms && !stop_flag.is_cancelled() && now_secs() < end_time {
                let step = 500u64.min(wait_ms - slept);
                tokio::time::sleep(Duration::from_millis(step)).await;
                slept += step;
            }
        }

        // A user stop or delete retires the worker map entry. A worker's own
        // capture-limit stop flag does not retire its authority to finalize.
        {
            let active = self
                .active_captures
                .lock()
                .unwrap_or_else(|p| p.into_inner());
            if !active
                .get(&recording_id)
                .is_some_and(|worker| Arc::ptr_eq(worker, &stop_flag))
            {
                return;
            }
        }
        if pending_segment.is_some() {
            self.mark_recording_failed_guarded(
                &recording_id,
                "Recording stopped before a missing stream segment could be recovered.",
                guard,
            );
        }
        // Publish the observed finish under the very same row lock as delete/stop.
        // A metadata retry cannot resample the end time or overwrite a prior cause.
        let _ = self.finish_worker(
            &owner,
            &stop_flag,
            PendingFinish {
                expected_owner: None,
                observed_at: now_secs(),
                kind: finish_kind,
                error: None,
                programme_covered: coverage.covered,
            },
        );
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
        if stalker_recording_channel_id(&channel_id)
            || stream_url
                .as_deref()
                .is_some_and(|url| stalker_recording_stream(url.trim()))
        {
            return Err(stalker_recording_unsupported());
        }
        self.ensure_recovered()?;
        let Some(raw_url) = stream_url
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
        else {
            return Err(IngestError::new(
                ErrorCode::UnsupportedStream,
                "A usable stream is required to record this channel.",
            ));
        };

        let validated_url = fetch::check_url(&raw_url, &self.capture_policy())?;
        let now = now_secs();
        let dur = duration_secs.unwrap_or(3600);
        let end_time = now + (dur as i64);
        let generation = RecordingGeneration::mint()?;
        let id = format!("rec_{}_{:08x}", now, rand_u32());

        let folder = self.get_recording_folder(&channel_name, &id, &title);
        let (file_path, file_size_bytes) = self.write_live_hls_manifest(&folder)?;

        let recording = Recording {
            generation: Some(generation),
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
            scheduled_capture: Some(false),
            scheduled_xtream_owner: None,
            capture_started_at: None,
            capture_ended_at: None,
            partial_reason: None,
            finish_pending: None,
            cleanup_intent: None,
        };

        if let Err(error) = self.add_recording(recording.clone()) {
            let _ = fs::remove_dir_all(&folder);
            return Err(error);
        }
        self.spawn_hls_capture(
            CaptureWorkerOwner::from(&recording),
            validated_url,
            end_time,
        );
        Ok(recording)
    }

    pub fn register_scheduled_stream_url(&self, recording_id: &str, stream_url: String) {
        if stalker_recording_stream(&stream_url)
            || (!stream_url.starts_with("http://") && !stream_url.starts_with("https://"))
        {
            return;
        }
        let recordings = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut rows = recordings.iter().filter(|rec| rec.id == recording_id);
        if !rows.next().is_some_and(|rec| {
            rec.status == RecordingStatus::Scheduled
                && rec.scheduled_xtream_owner.is_none()
                && !rec.channel_id.starts_with("xt-")
                && !stalker_recording_channel_id(&rec.channel_id)
        }) || rows.next().is_some()
        {
            return;
        }
        self.scheduled_urls
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(recording_id.into(), stream_url);
    }

    /// Rebind real channels to restored or generated schedules without storing
    /// stream addresses (which may embed provider credentials) on disk.
    pub fn bind_scheduled_sources(&self, bindings: Vec<ScheduledSourceBinding>) {
        let sources: Vec<_> = bindings
            .into_iter()
            .filter_map(|binding| {
                if binding.channel_id.starts_with("xt-")
                    || stalker_recording_channel_id(&binding.channel_id)
                    || stalker_recording_stream(&binding.stream_url)
                {
                    return None;
                }
                let url = fetch::check_url(&binding.stream_url, &self.capture_policy()).ok()?;
                Some((binding.recording_id, binding.channel_id, url.to_string()))
            })
            .collect();
        let recordings = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let scheduled: HashMap<_, _> = recordings
            .iter()
            .filter(|recording| {
                recording.status == RecordingStatus::Scheduled
                    && recording.scheduled_xtream_owner.is_none()
                    && !recording.channel_id.starts_with("xt-")
                    && !stalker_recording_channel_id(&recording.channel_id)
            })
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
        self.prune_series_rule_episodes_impl(rule_id, keep_max, false)
            .unwrap_or(0)
    }

    fn prune_series_rule_episodes_impl(
        &self,
        rule_id: &str,
        keep_max: u32,
        strict: bool,
    ) -> Result<usize, IngestError> {
        self.ensure_recovered()?;
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut removed = 0;
        if strict {
            // A failed cleanup is no longer Completed. Resume its exact durable
            // intent before counting completed episodes or acknowledging retention.
            let pending: Vec<_> = recs
                .iter()
                .enumerate()
                .filter(|(_, row)| {
                    row.series_rule_id.as_deref() == Some(rule_id) && row.cleanup_intent.is_some()
                })
                .map(|(index, _)| index)
                .rev()
                .collect();
            for index in pending {
                if recs[index].is_protected
                    || recs[index].status != RecordingStatus::Failed
                    || recs[index].error_message.as_deref() != Some(CLEANUP_PENDING)
                {
                    return Err(IngestError::new(ErrorCode::Storage, CLEANUP_PENDING));
                }
                self.retire_recording_at(&mut recs, index, true)?;
                removed += 1;
            }
        }
        if keep_max == 0 {
            return Ok(removed);
        }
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
            return Ok(removed);
        }
        // Sort newest first; drop oldest beyond keep_max.
        matching.sort_by_key(|item| std::cmp::Reverse(item.1));
        let mut drop_indices: Vec<usize> = matching
            .into_iter()
            .skip(keep_max as usize)
            .map(|(i, _)| i)
            .collect();
        drop_indices.sort_unstable_by(|a, b| b.cmp(a));
        for idx in drop_indices {
            match self.retire_recording_at(&mut recs, idx, true) {
                Ok(()) => removed += 1,
                Err(error) if strict => return Err(error),
                Err(_) => {}
            }
        }
        Ok(removed)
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
        self.append_segment_guarded(
            recording_id,
            segment_bytes,
            duration_secs,
            source_target,
            discontinuity,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn append_segment_guarded(
        &self,
        recording_id: &str,
        segment_bytes: &[u8],
        duration_secs: f64,
        source_target: Option<f64>,
        discontinuity: bool,
        guard: Option<CaptureWorkerGuard<'_>>,
    ) -> Result<u64, IngestError> {
        self.ensure_recovered()?;
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching = recs.iter_mut().filter(|row| row.id == recording_id);
        let rec = matching
            .next()
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        if matching.next().is_some() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner is ambiguous; append refused.",
            ));
        }

        if rec.status != RecordingStatus::Recording
            || !self.worker_matches_row(rec, guard)
            || self
                .pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .contains_key(recording_id)
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording is not currently active.",
            ));
        }

        // Use this row's exact admitted manifest; never recalculate its
        // folder from today's config while an older root still owns it.
        let m3u8_path = self.active_owned_manifest(rec).ok_or_else(|| {
            IngestError::new(
                ErrorCode::Storage,
                "Recording manifest owner is unavailable; append refused.",
            )
        })?;
        let folder = m3u8_path.parent().ok_or_else(|| {
            IngestError::new(
                ErrorCode::Storage,
                "Recording directory is unavailable; append refused.",
            )
        })?;

        if !duration_secs.is_finite() || duration_secs <= 0.0 || duration_secs > 86_400.0 {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recorded segment duration is invalid.",
            ));
        }

        let content = match read_owned_regular(&m3u8_path)
            .and_then(|bytes| String::from_utf8(bytes).map_err(std::io::Error::other))
        {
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
            if self.active_owned_manifest(rec).as_ref() != Some(&m3u8_path) {
                return Err(IngestError::new(
                    ErrorCode::Storage,
                    "Recording manifest owner changed; append refused.",
                ));
            }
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
        if self.active_owned_manifest(rec).as_ref() != Some(&m3u8_path)
            || !read_owned_regular(&m3u8_path)
                .is_ok_and(|bytes| bytes.as_slice() == content.as_bytes())
        {
            // Do not unlink through a now-unverified parent. Preserve any
            // newly written orphan for explicit storage recovery.
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording manifest changed during append.",
            ));
        }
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
        if rec.scheduled_capture == Some(true) && rec.capture_started_at.is_none() {
            rec.capture_started_at = Some(now_secs());
        }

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
        self.ensure_recovered()?;
        let now = now_secs();
        let dur = duration_secs.unwrap_or(3600);
        let generation = RecordingGeneration::mint()?;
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
            generation: Some(generation),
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
            scheduled_capture: Some(false),
            scheduled_xtream_owner: None,
            capture_started_at: None,
            capture_ended_at: None,
            partial_reason: None,
            finish_pending: None,
            cleanup_intent: None,
        };

        if let Err(error) = self.add_recording(recording.clone()) {
            let _ = fs::remove_dir_all(folder);
            return Err(error);
        }
        Ok(recording)
    }

    #[cfg(test)]
    fn reserve_finish(&self, recording_id: &str, finish: PendingFinish) -> bool {
        let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching = rows.iter().filter(|row| row.id == recording_id);
        if matching
            .next()
            .is_some_and(|row| row.status == RecordingStatus::Recording)
            && matching.next().is_none()
        {
            self.pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .entry(recording_id.to_owned())
                .or_insert(finish);
            true
        } else {
            false
        }
    }

    fn finish_worker(
        &self,
        owner: &CaptureWorkerOwner,
        expected_worker: &Arc<CaptureStop>,
        mut finish: PendingFinish,
    ) -> Result<Option<Recording>, IngestError> {
        let recording_id = &owner.schedule.id;
        let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matches = rows.iter().filter(|row| &row.id == recording_id);
        let Some(row) = matches.next() else {
            return Ok(None);
        };
        if row.status != RecordingStatus::Recording
            || matches.next().is_some()
            || !self.worker_matches_row(row, Some((owner, expected_worker)))
        {
            return Ok(None);
        }
        finish.expected_owner = Some(RecordingStopOwner::from(row));
        self.pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .entry(recording_id.to_owned())
            .or_insert(finish);
        self.finish_recording_locked(recording_id, rows).map(Some)
    }

    fn retry_pending_finishes(&self) -> Result<(), IngestError> {
        let ids: Vec<_> = self
            .pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .keys()
            .cloned()
            .collect();
        let mut first_error = None;
        for id in ids {
            if let Err(error) = self.finish_recording(&id) {
                let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
                if rows
                    .iter()
                    .any(|row| row.id == id && row.status == RecordingStatus::Recording)
                {
                    if first_error.is_none() {
                        first_error = Some(error);
                    }
                } else {
                    self.pending_finishes
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .remove(&id);
                }
            }
        }
        first_error.map_or(Ok(()), Err)
    }

    pub fn stop_recording(&self, expected: &RecordingStopOwner) -> Result<Recording, IngestError> {
        self.ensure_recovered()?;
        let recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let recording_id = &expected.schedule.id;
        let mut matching = recs.iter().filter(|row| &row.id == recording_id);
        let row = matching
            .next()
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        if matching.next().is_some()
            || row.status != RecordingStatus::Recording
            || !stop_request_matches(row, expected)
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner or capture state changed; stop refused.",
            ));
        }
        // An existing reservation belongs to its original observed outcome.
        // A stale Stop must not publish that outcome as its own acknowledgment;
        // the checked refresh/tick retry path remains the sole retry authority.
        self.refuse_pending_finish(recording_id)?;
        self.pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .entry(recording_id.to_owned())
            .or_insert(PendingFinish {
                // Capture the current durable lineage even when an older
                // frontend supplied the backward-compatible owner shape.
                expected_owner: Some(RecordingStopOwner::from(row)),
                observed_at: now_secs(),
                kind: FinishKind::Manual,
                error: None,
                programme_covered: false,
            });
        // Validation, reservation, finalize and worker retirement share the row
        // mutex. There is no unlocked ID lookup before the mutation.
        self.finish_recording_locked(recording_id, recs)
    }

    fn finish_deadline(&self, owner: &RecordingStopOwner) -> Result<(), IngestError> {
        let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matches = rows.iter().filter(|row| row.id == owner.schedule.id);
        if !matches.next().is_some_and(|row| {
            row.status == RecordingStatus::Recording && RecordingStopOwner::from(row) == *owner
        }) || matches.next().is_some()
        {
            // Do not let a stale timer act on another capture's pending finish.
            return Ok(());
        }
        self.finish_recording_locked(&owner.schedule.id, rows)
            .map(|_| ())
    }

    fn finish_recording(&self, recording_id: &str) -> Result<Recording, IngestError> {
        let recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        self.finish_recording_locked(recording_id, recs)
    }

    /// Call while holding recording rows. Compare exact published bytes before
    /// rollback, not just the path. This does not claim an external filesystem CAS.
    fn rollback_finalized_manifest(
        &self,
        rec: &Recording,
        path: &Path,
        original: &[u8],
        finalized: &[u8],
    ) -> Result<(), IngestError> {
        let refused = || {
            IngestError::new(
                ErrorCode::Storage,
                "Recording manifest rollback could not be verified; finish remains pending.",
            )
        };
        if self.active_owned_manifest(rec).as_deref() != Some(path)
            || !read_owned_regular(path).is_ok_and(|bytes| bytes == finalized)
        {
            return Err(refused());
        }
        Self::atomic_write_file(path, original, "Could not restore recording playlist.")?;
        if self.active_owned_manifest(rec).as_deref() != Some(path)
            || !read_owned_regular(path).is_ok_and(|bytes| bytes == original)
        {
            return Err(refused());
        }
        Ok(())
    }

    fn finish_recording_locked(
        &self,
        recording_id: &str,
        mut recs: std::sync::MutexGuard<'_, Vec<Recording>>,
    ) -> Result<Recording, IngestError> {
        let mut matching = recs
            .iter()
            .enumerate()
            .filter(|(_, row)| row.id == recording_id);
        let index = matching
            .next()
            .map(|(index, _)| index)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        if matching.next().is_some() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner is ambiguous; finish refused.",
            ));
        }
        if recs[index].status != RecordingStatus::Recording {
            self.pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(recording_id);
            return Ok(recs[index].clone());
        }
        let finish = self
            .pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(recording_id)
            .cloned()
            .ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Recording finish has not been observed.",
                )
            })?;

        if finish
            .expected_owner
            .as_ref()
            .is_some_and(|expected| RecordingStopOwner::from(&recs[index]) != *expected)
        {
            self.pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(recording_id);
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Pending stop belongs to a retired capture; no recording changed.",
            ));
        }

        let scheduled = recs[index].scheduled_capture == Some(true);
        let manual_failure = !scheduled
            && matches!(
                finish.kind,
                FinishKind::Interrupted | FinishKind::CaptureLimit | FinishKind::SourceEnded
            );
        let path = self.active_owned_manifest(&recs[index]).ok_or_else(|| {
            IngestError::new(
                ErrorCode::Storage,
                "Recording manifest owner could not be verified; finish remains pending.",
            )
        })?;
        let content = read_owned_regular(&path)
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Could not read owned recording playlist.",
                )
            })?;
        let (actual_size, actual_duration) = read_owned_regular(&path)
            .ok()
            .filter(|bytes| bytes.as_slice() == content.as_bytes())
            .and_then(|_| Self::saved_manifest_receipt(&path, &content))
            .filter(|(size, duration)| {
                !scheduled
                    || (*size == recs[index].file_size_bytes
                        && *duration == recs[index].duration_secs)
            })
            .ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Recording media could not be verified; finish remains pending.",
                )
            })?;
        let has_media = actual_duration > 0;
        let needs_finalize = has_media && !content.contains("#EXT-X-ENDLIST");
        let mut finalized_size = actual_size;
        let mut finalized_content = content.clone();
        if needs_finalize {
            let updated = &mut finalized_content;
            if !updated.contains("#EXT-X-PLAYLIST-TYPE:VOD") {
                updated.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
            }
            updated.push_str("#EXT-X-ENDLIST\n");
            finalized_size = resized_manifest_total(finalized_size, content.len(), updated.len())?;
            if self.active_owned_manifest(&recs[index]).as_ref() != Some(&path)
                || !read_owned_regular(&path).is_ok_and(|bytes| bytes == content.as_bytes())
                || Self::saved_manifest_receipt(&path, &content)
                    != Some((actual_size, actual_duration))
            {
                return Err(IngestError::new(
                    ErrorCode::Storage,
                    "Recording owner changed before finalization.",
                ));
            }
            Self::atomic_write_file(
                &path,
                updated.as_bytes(),
                "Could not finalize recording playlist.",
            )?;
        }

        // Recheck the exact file and referenced media after finalization,
        // including already-finite or empty manifests, before metadata commit.
        if self.active_owned_manifest(&recs[index]).as_ref() != Some(&path)
            || !read_owned_regular(&path).is_ok_and(|bytes| bytes == finalized_content.as_bytes())
            || Self::saved_manifest_receipt(&path, &finalized_content)
                != Some((finalized_size, actual_duration))
        {
            if needs_finalize {
                self.rollback_finalized_manifest(
                    &recs[index],
                    &path,
                    content.as_bytes(),
                    finalized_content.as_bytes(),
                )?;
            }
            return Err(IngestError::new(ErrorCode::Storage, "Recording manifest or saved media changed before metadata commit; finish remains pending."));
        }

        let previous = recs[index].clone();
        recs[index].file_size_bytes = finalized_size;
        recs[index].duration_secs = actual_duration;
        if scheduled {
            recs[index].finish_schedule(&finish, has_media);
        } else if manual_failure {
            recs[index].status = RecordingStatus::Failed;
            recs[index].partial_reason = Some(if !has_media {
                PartialReason::InsufficientMedia
            } else {
                match finish.kind {
                    FinishKind::SourceEnded => PartialReason::SourceEndedEarly,
                    FinishKind::CaptureLimit => PartialReason::CaptureLimit,
                    _ => PartialReason::Interrupted,
                }
            });
            recs[index].capture_ended_at = Some(finish.observed_at);
            recs[index].end_time = finish.observed_at;
            recs[index].error_message = finish.error.clone().or_else(|| {
                Some(
                    if has_media {
                        "Recording incomplete. Only the saved portion is available."
                    } else {
                        "No media was captured before recording stopped."
                    }
                    .into(),
                )
            });
        } else {
            recs[index].status = if has_media {
                recs[index].error_message = None;
                recs[index].partial_reason = None;
                RecordingStatus::Completed
            } else {
                recs[index].error_message =
                    Some("No media was captured before recording stopped.".into());
                recs[index].partial_reason = Some(PartialReason::InsufficientMedia);
                RecordingStatus::Failed
            };
            if !matches!(finish.kind, FinishKind::UnobservedDeadline) {
                recs[index].end_time = finish.observed_at;
            }
        }
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs[index] = previous;
                if needs_finalize {
                    self.rollback_finalized_manifest(
                        &recs[index],
                        &path,
                        content.as_bytes(),
                        finalized_content.as_bytes(),
                    )?;
                }
                return Err(error);
            }
        }
        let finished = recs[index].clone();
        self.pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(recording_id);
        self.signal_stop_capture(recording_id);
        drop(recs);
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
        // Native automatic rule expansion binds the exact current provider
        // owner, if present. If unavailable, due time refuses the unbound row
        // rather than silently retarget it to any later account.
        let owner = if crate::xtream::xtream_channel_identity(&channel_id).is_some() {
            self.xtream_providers
                .as_ref()
                .and_then(|providers| providers.capture_scheduled_owner(&channel_id, None).ok())
        } else {
            None
        };
        let explicit_request = series_rule_id.is_none();
        self.schedule_recording_owned(
            channel_id,
            channel_name,
            channel_logo,
            programme_id,
            title,
            description,
            start_time,
            end_time,
            padding_start,
            padding_end,
            series_rule_id,
            owner,
            explicit_request,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn schedule_recording_owned(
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
        owner: Option<crate::xtream::ScheduledXtreamOwner>,
        explicit_request: bool,
    ) -> Result<Recording, IngestError> {
        if stalker_recording_channel_id(&channel_id) {
            return Err(stalker_recording_unsupported());
        }
        self.ensure_recovered()?;
        if owner
            .as_ref()
            .is_some_and(|owner| !owner.matches_channel(&channel_id))
        {
            return Err(IngestError::new(
                ErrorCode::OwnerMismatch,
                "Recording provider owner does not match this channel.",
            ));
        }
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
        // Explicit origin comes from the native caller, not a renderer-supplied
        // rule ID. Keep distinct automatic future schedules available.
        if explicit_request {
            self.refuse_pending_channel_finish(&recs, &channel_id)?;
        }
        for r in recs.iter() {
            // The automatic Series Rule may run again while the interrupted
            // broadcast is still airing. Do not silently start a second child.
            // An explicit request carries no rule ID and can retry by choice.
            if r.has_partial_footage() {
                if series_rule_id.is_some() && r.channel_id == channel_id {
                    let old_id = r.programme_id.as_deref().filter(|id| !id.is_empty());
                    let new_id = programme_id.as_deref().filter(|id| !id.is_empty());
                    let matches = match (old_id, new_id) {
                        (Some(old), Some(new)) => old == new,
                        _ => r.start_time == start_time && r.title == title,
                    };
                    if matches {
                        if r.scheduled_xtream_owner != owner {
                            return Err(IngestError::new(ErrorCode::OwnerMismatch,"An existing schedule belongs to a different or unverified provider owner. Cancel and recreate it."));
                        }
                        self.refuse_pending_finish(&r.id)?;
                        return Ok(r.clone());
                    }
                }
                continue;
            }
            if r.status != RecordingStatus::Cancelled && r.status != RecordingStatus::Failed {
                if r.channel_id == channel_id {
                    if let (Some(pid_a), Some(pid_b)) = (&r.programme_id, &programme_id) {
                        if pid_a == pid_b && !pid_a.is_empty() {
                            if r.scheduled_xtream_owner != owner {
                                return Err(IngestError::new(ErrorCode::OwnerMismatch,"An existing schedule belongs to a different or unverified provider owner. Cancel and recreate it."));
                            }
                            self.refuse_pending_finish(&r.id)?;
                            return Ok(r.clone());
                        }
                    }
                }
                if r.channel_id == channel_id && r.start_time == start_time && r.title == title {
                    if r.scheduled_xtream_owner != owner {
                        return Err(IngestError::new(ErrorCode::OwnerMismatch,"An existing schedule belongs to a different or unverified provider owner. Cancel and recreate it."));
                    }
                    self.refuse_pending_finish(&r.id)?;
                    return Ok(r.clone());
                }
            }
        }

        let dur = duration.max(60) as u64;
        let generation = RecordingGeneration::mint()?;
        let id = format!("rec_{}_{:08x}", start_time, rand_u32());

        let recording = Recording {
            generation: Some(generation),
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
            scheduled_capture: Some(true),
            scheduled_xtream_owner: owner,
            capture_started_at: None,
            capture_ended_at: None,
            partial_reason: None,
            finish_pending: None,
            cleanup_intent: None,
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

    pub fn cancel_recording(
        &self,
        expected: &RecordingCancelOwner,
    ) -> Result<Recording, IngestError> {
        self.ensure_recovered()?;
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching = recs
            .iter()
            .enumerate()
            .filter(|(_, row)| row.id == expected.id);
        let index = matching
            .next()
            .map(|(index, _)| index)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        if matching.next().is_some() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner is ambiguous; cancellation refused.",
            ));
        }
        let previous = recs[index].clone();
        if RecordingCancelOwner::from(&previous) != *expected
            || previous.status != RecordingStatus::Scheduled
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner or schedule state changed; cancellation refused.",
            ));
        }
        recs[index].status = RecordingStatus::Cancelled;
        recs[index].duration_secs = 0;
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                recs[index] = previous;
                return Err(error);
            }
        }
        let cancelled = recs[index].clone();
        // Retire the exact admitted row's worker and URL state while the row
        // lock still excludes a replacement sharing this ID.
        self.signal_stop_capture(&expected.id);
        drop(recs);
        Ok(cancelled)
    }

    pub fn delete_recording(
        &self,
        recording_id: &str,
        delete_files: bool,
    ) -> Result<(), IngestError> {
        self.ensure_recovered()?;
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching = recs
            .iter()
            .enumerate()
            .filter(|(_, row)| row.id == recording_id);
        let index = matching
            .next()
            .map(|(index, _)| index)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        if matching.next().is_some() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner is ambiguous; deletion refused.",
            ));
        }
        self.retire_recording_at(&mut recs, index, delete_files)
    }

    pub fn protect_recording(
        &self,
        recording_id: &str,
        is_protected: bool,
    ) -> Result<Recording, IngestError> {
        self.ensure_recovered()?;
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching = recs
            .iter()
            .enumerate()
            .filter(|(_, row)| row.id == recording_id);
        let index = matching
            .next()
            .map(|(index, _)| index)
            .ok_or_else(|| IngestError::new(ErrorCode::Storage, "Recording not found."))?;
        if matching.next().is_some() {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Recording owner is ambiguous; protection change refused.",
            ));
        }
        self.refuse_pending_finish(recording_id)?;
        if recs[index].scheduled_capture == Some(true)
            && recs[index].status == RecordingStatus::Failed
        {
            // A typed saved portion cannot be protected (or unprotected)
            // on a stale, missing, pending, or unverified media receipt.
            let (row, manifest) = self
                .playback_manifest(&recs, recording_id, false)
                .ok_or_else(|| {
                    IngestError::new(
                        ErrorCode::Storage,
                        "Saved recording media is unavailable; protection change refused.",
                    )
                })?;
            if !self.has_exact_scheduled_saved_manifest(row, &manifest) {
                return Err(IngestError::new(
                    ErrorCode::Storage,
                    "Saved recording media is unavailable; protection change refused.",
                ));
            }
        }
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
        if rule
            .channel_id
            .as_deref()
            .is_some_and(stalker_recording_channel_id)
        {
            return Err(stalker_recording_unsupported());
        }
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

    // Unit-test entry point without source admission.
    #[cfg(test)]
    pub fn evaluate_series_rules_for_programmes(
        &self,
        programmes: &[ProgrammeCandidate],
    ) -> Vec<Recording> {
        let rules: Vec<_> = self
            .get_rules()
            .into_iter()
            .filter(|r| r.is_active)
            .collect();
        let indexed: Vec<_> = programmes.iter().enumerate().collect();
        let result = self.evaluate_series_rules_without_retention(&indexed, &rules);
        assert!(result.retryable.is_empty() && result.rejected.is_empty());
        self.prune_active_series_retention(&rules)
            .expect("test retention");
        result
            .recordings
            .into_iter()
            .map(|row| row.recording)
            .collect()
    }

    pub(crate) fn evaluate_series_rules_with_recording_sources(
        &self,
        programmes: Vec<ProgrammeCandidate>,
        store: &crate::sources::Store,
    ) -> SeriesEvaluation {
        let rules: Vec<_> = self
            .get_rules()
            .into_iter()
            .filter(|r| r.is_active)
            .collect();
        let (providers, generic): (Vec<_>, Vec<_>) = programmes
            .iter()
            .enumerate()
            .partition(|(_, row)| row.channel_id.starts_with("xt-"));
        let mut result = match store.with_stalker_recording_sources(|owners| {
            let mut eligible = Vec::new();
            let mut rejected = Vec::new();
            let mut no_match = Vec::new();
            for &(index, row) in &generic {
                if stalker_recording_channel_id(&row.channel_id)
                    || row
                        .channel_id
                        .split_once('~')
                        .is_some_and(|(source, _)| owners.contains(source))
                {
                    if rules
                        .iter()
                        .any(|rule| Self::series_rule_matches(row, rule))
                    {
                        rejected.push(SeriesRejection {
                            index,
                            reason: "unsupported_source",
                        });
                    } else {
                        no_match.push(index);
                    }
                } else {
                    eligible.push((index, row));
                }
            }
            let mut result = self.evaluate_series_rules_without_retention(&eligible, &rules);
            result.rejected.extend(rejected);
            result.no_match.extend(no_match);
            result
        }) {
            Ok(result) => result,
            Err(_) => {
                return SeriesEvaluation {
                    retryable: (0..programmes.len()).collect(),
                    retention_pending: true,
                    ..Default::default()
                }
            }
        };
        result.extend(self.evaluate_series_rules_without_retention(&providers, &rules));
        match self.prune_active_series_retention(&rules) {
            Ok(removed) => result.retention_changed = removed > 0,
            Err(_) => result.retention_pending = true,
        }
        result
    }

    fn evaluate_series_rules_without_retention(
        &self,
        programmes: &[(usize, &ProgrammeCandidate)],
        rules: &[SeriesRule],
    ) -> SeriesEvaluation {
        Self::evaluate_series_rules_with(programmes, rules, |p, rule| {
            self.schedule_series_candidate(p, rule)
        })
    }

    fn schedule_series_candidate(
        &self,
        p: &ProgrammeCandidate,
        rule: &SeriesRule,
    ) -> Result<Recording, IngestError> {
        let recording = self.schedule_recording(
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
        )?;
        if recording.channel_id != p.channel_id
            || recording.programme_id.as_deref() != Some(p.programme_id.as_str())
        {
            return Err(IngestError::new(
                ErrorCode::OwnerMismatch,
                "Existing recording does not match this programme owner.",
            ));
        }
        Ok(recording)
    }

    fn series_rule_matches(p: &ProgrammeCandidate, rule: &SeriesRule) -> bool {
        if rule
            .channel_id
            .as_ref()
            .is_some_and(|id| id != &p.channel_id)
        {
            return false;
        }
        if rule.record_type == "new_only" && (p.is_repeat == Some(true) || p.is_new == Some(false))
        {
            return false;
        }
        let title = rule.title.trim().to_lowercase();
        !title.is_empty() && p.title.trim().to_lowercase().contains(&title)
    }

    fn evaluate_series_rules_with(
        programmes: &[(usize, &ProgrammeCandidate)],
        active_rules: &[SeriesRule],
        mut schedule: impl FnMut(&ProgrammeCandidate, &SeriesRule) -> Result<Recording, IngestError>,
    ) -> SeriesEvaluation {
        let mut result = SeriesEvaluation::default();
        for &(index, p) in programmes {
            let Some(rule) = active_rules
                .iter()
                .find(|rule| Self::series_rule_matches(p, rule))
            else {
                result.no_match.push(index);
                continue;
            };
            match schedule(p, rule) {
                Ok(recording) if recording.has_partial_footage() => {
                    result.existing_partial.push(index)
                }
                Ok(recording) => result.recordings.push(SeriesScheduled { index, recording }),
                Err(error) if error.code == ErrorCode::OwnerMismatch => {
                    result.rejected.push(SeriesRejection {
                        index,
                        reason: "owner_mismatch",
                    });
                }
                Err(error) if error.code == ErrorCode::InvalidSchedule => {
                    result.rejected.push(SeriesRejection {
                        index,
                        reason: "invalid_schedule",
                    });
                }
                Err(_) => result.retryable.push(index),
            }
        }
        result
    }

    fn prune_active_series_retention(
        &self,
        active_rules: &[SeriesRule],
    ) -> Result<usize, IngestError> {
        let mut removed = 0;
        for rule in active_rules {
            if let Some(keep_max) = rule.keep_max_episodes {
                removed += self.prune_series_rule_episodes_impl(&rule.id, keep_max, true)?;
            }
        }
        Ok(removed)
    }

    #[allow(dead_code)]
    pub fn check_storage_and_cleanup(&self) -> Result<usize, IngestError> {
        self.ensure_recovered()?;
        self.retry_pending_finishes()?;
        let cfg = self.get_config();
        let path = PathBuf::from(&cfg.storage_path);
        let disk_metrics = query_disk_metrics(&path);

        let rule_retention: HashMap<_, _> = self
            .get_rules()
            .into_iter()
            .map(|rule| (rule.id, rule.retention_days))
            .collect();
        let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        // Structural metadata admission is still required, but quota deletion
        // must use the checked, current file bytes rather than persisted size.
        Self::checked_recording_total(&recs)?;
        let quota_bytes = if cfg.max_storage_bytes > 0 {
            self.verified_cleanup_total(&recs).ok()
        } else {
            None
        };
        let quota_exceeded = quota_bytes.is_some_and(|bytes| bytes > cfg.max_storage_bytes);
        let need_cleanup = quota_exceeded
            || disk_metrics.is_some_and(|(_, available)| available < cfg.min_free_disk_space_bytes);

        let now = now_secs();
        let mut deleted_count = 0;

        if cfg.auto_delete_unprotected || need_cleanup {
            // Prune expired recordings according to retention_days
            let mut to_remove_indices = Vec::new();
            for (idx, r) in recs.iter().enumerate() {
                if !r.is_protected
                    && r.is_expiry_or_quota_eligible()
                    && self.cleanup_plan(&recs, idx).is_ok()
                {
                    let retention_days = r
                        .series_rule_id
                        .as_ref()
                        .and_then(|rule_id| rule_retention.get(rule_id).copied())
                        .unwrap_or(Some(cfg.retention_days));
                    let is_expired = retention_days.is_some_and(|days| {
                        days > 0
                            && now.saturating_sub(r.capture_ended_at.unwrap_or(r.end_time))
                                >= i64::from(days) * 86_400
                    });
                    if is_expired {
                        to_remove_indices.push(idx);
                    }
                }
            }

            // Remove expired first
            for idx in to_remove_indices.into_iter().rev() {
                self.retire_recording_at(&mut recs, idx, true)?;
                deleted_count += 1;
            }

            // Recompute after expiry: do not delete another recording if pruning
            // already met quota and free-space targets. Use timestamps rather
            // than list position so an imported or freshly inserted entry is safe.
            loop {
                let quota_exceeded = cfg.max_storage_bytes > 0
                    && self
                        .verified_cleanup_total(&recs)
                        .is_ok_and(|bytes| bytes > cfg.max_storage_bytes);
                let disk_low = query_disk_metrics(&path)
                    .is_some_and(|(_, available)| available < cfg.min_free_disk_space_bytes);
                if !quota_exceeded && !disk_low {
                    break;
                }
                let Some(pos) = recs
                    .iter()
                    .enumerate()
                    .filter(|(index, r)| {
                        !r.is_protected
                            && r.is_expiry_or_quota_eligible()
                            && self.cleanup_plan(&recs, *index).is_ok()
                    })
                    .min_by_key(|(_, r)| (r.end_time, r.created_at, &r.id))
                    .map(|(index, _)| index)
                else {
                    break;
                };
                self.retire_recording_at(&mut recs, pos, true)?;
                deleted_count += 1;
            }
        }

        Ok(deleted_count)
    }

    /// The provider owner lock is held by the caller across this entire
    /// admission. Never hold the DVR recording mutex while asking Providers
    /// for a source (manual recording uses the opposite order as well).
    fn finish_due_xtream(
        &self,
        recording_id: &str,
        channel_id: &str,
        owner: &Option<crate::xtream::ScheduledXtreamOwner>,
        current_time: i64,
        admitted_url: Option<&Url>,
        failure: Option<&str>,
    ) -> Result<(), IngestError> {
        let mut rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let mut matching = rows
            .iter()
            .enumerate()
            .filter(|(_, row)| row.id == recording_id);
        let Some((index, row)) = matching.next() else {
            return Ok(());
        };
        if matching.next().is_some()
            || row.status != RecordingStatus::Scheduled
            || row.channel_id != channel_id
            || self
                .pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .contains_key(recording_id)
            || &row.scheduled_xtream_owner != owner
            || current_time
                < row
                    .start_time
                    .saturating_sub(i64::from(row.padding_start_mins) * 60)
        {
            return Ok(());
        }
        let previous = rows[index].clone();
        let row = &mut rows[index];
        row.scheduled_capture = Some(true);
        row.duration_secs = 0;
        let mut folder_created = None;
        let mut launch = None;
        if current_time >= row.end_time {
            row.status = RecordingStatus::Failed;
            row.error_message =
                Some("Recording missed: the programme ended before capture could start.".into());
        } else if let Some(url) =
            admitted_url.and_then(|url| fetch::check_url(url.as_str(), &self.capture_policy()).ok())
        {
            let folder = self.get_recording_folder(&row.channel_name, &row.id, &row.title);
            match self.write_live_hls_manifest(&folder) {
                Ok((file_path, size)) => {
                    folder_created = Some(folder);
                    row.status = RecordingStatus::Recording;
                    row.error_message = None;
                    row.file_path = Some(file_path);
                    row.file_size_bytes = size;
                    launch = Some((
                        CaptureWorkerOwner::from(&*row),
                        url,
                        row.end_time
                            .saturating_add(i64::from(row.padding_end_mins) * 60),
                    ));
                }
                Err(_) => {
                    let _ = fs::remove_dir_all(&folder);
                    row.status = RecordingStatus::Failed;
                    row.error_message =
                        Some("Could not initialize stream capture for this recording.".into());
                }
            }
        } else {
            row.status = RecordingStatus::Failed;
            row.error_message = Some(
                failure
                    .unwrap_or(
                        "No usable provider stream was available when this recording was due.",
                    )
                    .into(),
            );
        }
        if let Some(dir) = &self.dir {
            if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*rows) {
                rows[index] = previous;
                if let Some(folder) = folder_created {
                    let _ = fs::remove_dir_all(folder);
                }
                return Err(error);
            }
        }
        self.scheduled_urls
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(recording_id);
        self.rebound_scheduled_urls
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(recording_id);
        drop(rows);
        if let Some((id, url, end)) = launch {
            self.spawn_hls_capture(id, url, end);
        }
        Ok(())
    }

    fn resolve_due_xtream(&self, current_time: i64) -> Result<(), IngestError> {
        // Snapshot only safe logical rows, then release the DVR mutex before
        // native provider admission. The exact row is checked again at commit.
        let due: Vec<_> = {
            let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            rows.iter()
                .filter(|row| {
                    row.status == RecordingStatus::Scheduled
                        && (row.scheduled_xtream_owner.is_some()
                            || row.channel_id.starts_with("xt-"))
                        && current_time
                            >= row
                                .start_time
                                .saturating_sub(i64::from(row.padding_start_mins) * 60)
                })
                .map(|row| {
                    (
                        row.id.clone(),
                        row.channel_id.clone(),
                        row.scheduled_xtream_owner.clone(),
                        row.end_time,
                    )
                })
                .collect()
        };
        for (id, channel, owner, end) in due {
            if current_time >= end {
                self.finish_due_xtream(&id, &channel, &owner, current_time, None, None)?;
                continue;
            }
            let (Some(binding), Some(providers)) = (&owner, &self.xtream_providers) else {
                self.finish_due_xtream(&id,&channel,&owner,current_time,None,Some("Recording has no verified provider account binding. Recreate this schedule from the current channel."))?;
                continue;
            };
            let mut admitted = false;
            let result = providers.with_due_scheduled_owner(binding, &channel, |url| {
                admitted = true;
                self.finish_due_xtream(&id, &channel, &owner, current_time, Some(url), None)
            });
            if let Err(error) = result {
                if admitted {
                    return Err(error);
                }
                // Native owner refusal is a persisted failed recording, not a
                // successful timer or a fallback to an earlier credential URL.
                self.finish_due_xtream(
                    &id,
                    &channel,
                    &owner,
                    current_time,
                    None,
                    Some(&error.message),
                )?;
            }
        }
        Ok(())
    }

    #[allow(dead_code)]
    pub fn tick(&self, current_time: i64) -> Result<(), IngestError> {
        self.ensure_recovered()?;
        let pending_error = self.retry_pending_finishes().err();
        self.resolve_due_xtream(current_time)?;
        self.tick_generic(
            current_time,
            pending_error,
            Some(&std::collections::BTreeSet::new()),
        )
    }

    pub(crate) fn tick_with_recording_sources(
        &self,
        current_time: i64,
        store: &crate::sources::Store,
    ) -> Result<(), IngestError> {
        self.ensure_recovered()?;
        let pending_error = self.retry_pending_finishes().err();
        // Provider authority has its own lock order. Resolve it before taking
        // the saved source writer lock for generic capture admission.
        self.resolve_due_xtream(current_time)?;
        match store.with_stalker_recording_sources(|sources| {
            self.tick_generic(current_time, pending_error, Some(sources))
        }) {
            Ok(result) => result,
            Err(error) => {
                // Existing captures still finalize, but no new generic
                // source is admitted if current source authority is unknown.
                self.tick_generic(current_time, None, None)?;
                Err(error)
            }
        }
    }

    fn tick_generic(
        &self,
        current_time: i64,
        pending_error: Option<IngestError>,
        stalker_sources: Option<&std::collections::BTreeSet<String>>,
    ) -> Result<(), IngestError> {
        let mut changed = false;
        let mut to_spawn: Vec<(CaptureWorkerOwner, Url, i64)> = Vec::new();
        let mut to_finish: Vec<(RecordingStopOwner, PendingFinish)> = Vec::new();
        {
            let mut recs = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            let original_recs = recs.clone();
            let mut folders_to_remove = Vec::new();
            let mut due_ids = Vec::new();
            let mut owner_counts = HashMap::new();
            for row in recs.iter() {
                *owner_counts.entry(row.id.clone()).or_insert(0usize) += 1;
            }
            for rec in recs.iter_mut() {
                if owner_counts.get(&rec.id) != Some(&1) {
                    continue;
                }
                if self
                    .pending_finishes
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .contains_key(&rec.id)
                {
                    continue;
                }
                let effective_start = rec.start_time - (rec.padding_start_mins as i64 * 60);
                let effective_end = rec.end_time + (rec.padding_end_mins as i64 * 60);

                if rec.status == RecordingStatus::Scheduled && current_time >= effective_start {
                    if rec.scheduled_xtream_owner.is_some() || rec.channel_id.starts_with("xt-") {
                        // Only the provider-owned path above can admit these rows.
                        continue;
                    }
                    if stalker_recording_channel_id(&rec.channel_id)
                        || stalker_sources.is_some_and(|sources| {
                            rec.channel_id
                                .split_once('~')
                                .is_some_and(|(source, _)| sources.contains(source))
                        })
                    {
                        due_ids.push(rec.id.clone());
                        rec.status = RecordingStatus::Failed;
                        rec.error_message = Some("Recording from a Stalker source requires native recording-owner integration.".into());
                        changed = true;
                        continue;
                    }
                    if stalker_sources.is_none() {
                        continue;
                    }
                    due_ids.push(rec.id.clone());
                    rec.scheduled_capture = Some(true);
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
                        .and_then(|raw| fetch::check_url(&raw, &self.capture_policy()).ok())
                    {
                        match self.write_live_hls_manifest(&folder) {
                            Ok((file_path, size)) => {
                                folders_to_remove.push(folder);
                                rec.status = RecordingStatus::Recording;
                                rec.file_path = Some(file_path);
                                rec.file_size_bytes = size;
                                to_spawn.push((
                                    CaptureWorkerOwner::from(&*rec),
                                    validated_url,
                                    effective_end,
                                ));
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
                    let owner = RecordingStopOwner::from(&*rec);
                    to_finish.push((
                        owner.clone(),
                        PendingFinish {
                            expected_owner: Some(owner),
                            observed_at: current_time,
                            kind: FinishKind::UnobservedDeadline,
                            error: None,
                            programme_covered: false,
                        },
                    ));
                }
            }
            if changed {
                if let Some(dir) = &self.dir {
                    if let Err(error) = Self::atomic_write_json(dir, RECORDINGS_FILE, &*recs) {
                        *recs = original_recs;
                        for folder in folders_to_remove {
                            let _ = fs::remove_dir_all(folder);
                        }
                        return Err(error);
                    }
                }
            }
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
            // Reserve exact deadlines only after successful schedule/launch
            // metadata persistence, before releasing the row mutex. New
            // workers cannot claim a row whose finish is already pending.
            for (owner, finish) in &to_finish {
                self.pending_finishes
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .entry(owner.schedule.id.clone())
                    .or_insert(finish.clone());
            }
            drop(recs);
            for (id, url, end_time) in to_spawn {
                self.spawn_hls_capture(id, url, end_time);
            }
        }
        let mut finish_error = pending_error;
        for (owner, _) in to_finish {
            if let Err(error) = self.finish_deadline(&owner) {
                if finish_error.is_none() {
                    finish_error = Some(error);
                }
            }
        }
        let _ = self.check_storage_and_cleanup();
        finish_error.map_or(Ok(()), Err)
    }

    /// Shared exact-row/owner admission for opening and serving the native
    /// local recording route. The caller holds the same row snapshot while
    /// consulting pending finishes and validating the admitted manifest.
    fn playback_manifest<'a>(
        &self,
        rows: &'a [Recording],
        recording_id: &str,
        recovery_pending: bool,
    ) -> Option<(&'a Recording, PathBuf)> {
        if self.metadata_unavailable {
            return None;
        }
        let mut matching = rows.iter().filter(|rec| rec.id == recording_id);
        let rec = matching.next()?;
        if matching.next().is_some()
            || rec.duration_secs == 0
            || !matches!(
                rec.status,
                RecordingStatus::Recording | RecordingStatus::Completed | RecordingStatus::Failed
            )
            || rec.error_message.as_deref() == Some(RECOVERY_UNVERIFIED)
            || rec.cleanup_intent.is_some()
            || (recovery_pending && rec.status == RecordingStatus::Recording)
        {
            return None;
        }
        if rec.scheduled_capture == Some(true)
            && (self
                .pending_finishes
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .contains_key(recording_id)
                || (rec.status == RecordingStatus::Failed && rec.partial_reason.is_none())
                || (rec.status != RecordingStatus::Failed && rec.partial_reason.is_some()))
        {
            return None;
        }
        let manifest = self.active_owned_manifest(rec)?;
        Some((rec, manifest))
    }

    /// Validate a scheduled row's bounded manifest and exact positive saved
    /// receipt without reading segment payloads. Terminal saved portions
    /// require a finite manifest. Used for both playback and protection.
    fn has_exact_scheduled_saved_manifest(&self, rec: &Recording, manifest: &Path) -> bool {
        let Some(content) = read_owned_playback_manifest(manifest) else {
            return false;
        };
        let Some((size, duration)) = Self::saved_manifest_receipt(manifest, &content) else {
            return false;
        };
        duration > 0
            && size == rec.file_size_bytes
            && duration == rec.duration_secs
            && (rec.status == RecordingStatus::Recording
                || content.lines().any(|line| line == "#EXT-X-ENDLIST"))
            && self.active_owned_manifest(rec).as_deref() == Some(manifest)
    }

    /// A route handle is not a playback receipt until its exact owner and
    /// positive saved media are admitted. No repair, finalization, quota or
    /// retry is initiated by opening. The protocol rechecks on each read.
    pub fn open_recording_url(&self, recording_id: &str) -> Result<String, IngestError> {
        let unavailable =
            || IngestError::new(ErrorCode::Storage, "Saved recording media is unavailable.");
        let pending = self
            .recovery_pending
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
        let (rec, manifest) = self
            .playback_manifest(&rows, recording_id, pending.is_some())
            .ok_or_else(unavailable)?;
        // A manual finish may still be retryable; do not claim a newly
        // opened receipt while this exact row has an unresolved finish.
        if self
            .pending_finishes
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains_key(recording_id)
        {
            return Err(unavailable());
        }
        if rec.scheduled_capture == Some(true) {
            if !self.has_exact_scheduled_saved_manifest(rec, &manifest) {
                return Err(unavailable());
            }
        } else {
            let content = read_owned_playback_manifest(&manifest).ok_or_else(unavailable)?;
            Self::saved_manifest_receipt(&manifest, &content)
                .filter(|(_, duration)| *duration > 0)
                .ok_or_else(unavailable)?;
        }
        // Legacy rows may predate exact byte accounting or typed scheduled
        // timestamps. Their actual positive owned manifest remains playable;
        // a failed legacy row retains the existing finite served projection.
        if self.active_owned_manifest(rec).as_ref() != Some(&manifest) {
            return Err(unavailable());
        }
        Ok(format!(
            "{}dvr/{recording_id}/playlist.m3u8",
            crate::hls::HANDLE_BASE
        ))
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
        if segments.len() != 3 || segments[0] != "dvr" {
            return DvrReply {
                status: 404,
                headers: headers_cors,
                body: b"Not Found".to_vec(),
            };
        }

        let recording_id = segments[1];
        let file_name = segments[2];

        if recording_id.is_empty()
            || file_name.is_empty()
            || !recording_id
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
        let pending = self
            .recovery_pending
            .lock()
            .unwrap_or_else(|p| p.into_inner());
        let recording = {
            let rows = self.recordings.lock().unwrap_or_else(|p| p.into_inner());
            self.playback_manifest(&rows, recording_id, pending.is_some())
                .and_then(|(rec, manifest)| {
                    if rec.scheduled_capture == Some(true) {
                        // A previously opened handle (or guessed direct route) is
                        // not authority over a terminal saved portion after its
                        // manifest, sibling segments, or accounting have changed.
                        // Active capture retains its existing live read contract.
                        if rec.status != RecordingStatus::Recording
                            && !self.has_exact_scheduled_saved_manifest(rec, &manifest)
                        {
                            return None;
                        }
                        let body = read_owned_playback_manifest(&manifest)?;
                        // No unrelated files inside a recording folder are media for this row.
                        if file_name != "playlist.m3u8"
                            && !body.lines().any(|line| {
                                line == file_name
                                    && line.starts_with("segment_")
                                    && line.ends_with(".ts")
                            })
                        {
                            return None;
                        }
                    }
                    let file = manifest.parent()?.join(file_name);
                    if !fs::symlink_metadata(&file)
                        .ok()
                        .is_some_and(|meta| single_link_file(&meta))
                    {
                        return None;
                    }
                    Some((file, rec.status))
                })
        };
        drop(pending);
        let Some((file_path, status)) = recording else {
            return DvrReply {
                status: 404,
                headers: headers_cors,
                body: b"Recording media is not available.".to_vec(),
            };
        };

        if !ranges.is_empty()
            && matches!(
                file_path.extension().and_then(|v| v.to_str()),
                Some("ts" | "mp4")
            )
        {
            return serve_saved_media_range(&file_path, ranges, headers_cors);
        }

        let mut bytes = match read_owned_regular(&file_path) {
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
    let Ok(leaf) = fs::symlink_metadata(path) else {
        return read_error(headers);
    };
    if !single_link_file(&leaf) {
        return read_error(headers);
    }
    let Ok(mut file) = File::open(path) else {
        return read_error(headers);
    };
    let Ok(metadata) = file.metadata() else {
        return read_error(headers);
    };
    if !single_link_file(&metadata) {
        return read_error(headers);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if leaf.dev() != metadata.dev() || leaf.ino() != metadata.ino() {
            return read_error(headers);
        }
    }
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

#[cfg(feature = "desktop")]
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
    programme_start_ms: Option<i64>,
    programme_duration_ms: Option<i64>,
}

// Only source-timestamped, contiguous saved segments can establish the
// captured programme interval. This is source chronology, not title identity.
#[derive(Default)]
struct ProgrammeCoverage {
    current: Option<(i64, i64, u64)>,
    covered: bool,
}
impl ProgrammeCoverage {
    fn observe(
        &mut self,
        segment: &CaptureSegment,
        programme: (i64, i64),
        previous_discontinuity: Option<u64>,
    ) {
        let Some(sequence) = segment.sequence else {
            self.current = None;
            return;
        };
        let Some(start) = segment.programme_start_ms else {
            self.current = None;
            return;
        };
        let Some(milliseconds) = segment.programme_duration_ms else {
            self.current = None;
            return;
        };
        let Some(end) = start.checked_add(milliseconds) else {
            self.current = None;
            return;
        };
        let begin = self
            .current
            .filter(|(_, previous_end, previous_sequence)| {
                *previous_end == start
                    && previous_sequence.checked_add(1) == Some(sequence)
                    && previous_discontinuity == Some(segment.discontinuity_sequence)
            })
            .map(|(begin, _, _)| begin)
            .unwrap_or(start);
        self.current = Some((begin, end, sequence));
        self.covered |= begin <= programme.0 && end >= programme.1;
    }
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

// Parse textual duration exactly in whole milliseconds. Sub-millisecond
// declarations are unsuitable for exact continuity; no floating rounding
// may claim extra programme coverage.
fn exact_hls_duration_ms(raw: &str) -> Option<i64> {
    let (whole, fractional) = raw.split_once('.').unwrap_or((raw, ""));
    if whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !fractional.bytes().all(|b| b.is_ascii_digit())
        || fractional
            .as_bytes()
            .get(3..)
            .is_some_and(|tail| tail.iter().any(|b| *b != b'0'))
    {
        return None;
    }
    let whole: i64 = whole.parse().ok()?;
    let mut fraction = 0i64;
    for (i, byte) in fractional.bytes().take(3).enumerate() {
        fraction += i64::from(byte - b'0') * [100, 10, 1][i];
    }
    let millis = whole.checked_mul(1000)?.checked_add(fraction)?;
    (1..=86_400_000).contains(&millis).then_some(millis)
}

/// RFC 3339 source programme time must describe an exact millisecond instant.
/// Do not round a fractional timestamp into proof of contiguous programme coverage.
fn parse_programme_date_ms(raw: &str) -> Option<i64> {
    let value = raw.trim();
    // The maintained parser represents leap seconds as a saturated fraction.
    // Reject them explicitly rather than collapsing them into an ordinary instant.
    if value.get(17..19) == Some("60") {
        return None;
    }
    // Some RFC 3339 parsers truncate after nanosecond precision. Reject
    // nonzero fractional digits beyond millisecond precision before parsing.
    if let Some((_, fractional)) = value.split_once('.') {
        if fractional
            .bytes()
            .take_while(u8::is_ascii_digit)
            .skip(3)
            .any(|digit| digit != b'0')
        {
            return None;
        }
    }
    let parsed =
        time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339).ok()?;
    if parsed.nanosecond() % 1_000_000 != 0 {
        return None;
    }
    i64::try_from(parsed.unix_timestamp_nanos() / 1_000_000).ok()
}

fn parse_hls_media_segments(
    manifest: &str,
    base: &Url,
) -> (Option<f64>, Vec<CaptureSegment>, bool) {
    let mut target_duration = None;
    // An invalid EXTINF still consumes a sequence when its URI is encountered.
    let mut pending_duration: Option<Option<f64>> = None;
    let mut pending_programme_duration_ms = None;
    let mut segments = Vec::new();
    let mut is_endlist = false;
    let mut sequence = None;
    let mut discontinuity_sequence = 0_u64;
    let mut programme_start_ms = None;
    let mut seen_programme_date = false;
    let mut pending_gap = false;
    let mut seen_media_sequence = false;
    let mut seen_discontinuity_sequence = false;
    let mut seen_discontinuity_marker = false;
    let mut seen_media_uri = false;
    let mut chronology_valid = true;

    for raw_line in manifest.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(value) = line.strip_prefix("#EXT-X-DISCONTINUITY-SEQUENCE:") {
            if seen_discontinuity_sequence || seen_discontinuity_marker || seen_media_uri {
                chronology_valid = false;
            }
            seen_discontinuity_sequence = true;
            if let Ok(sequence) = value.trim().parse::<u64>() {
                discontinuity_sequence = sequence;
            } else {
                chronology_valid = false;
            }
            continue;
        }
        if line == "#EXT-X-DISCONTINUITY" {
            seen_discontinuity_marker = true;
            if let Some(next) = discontinuity_sequence.checked_add(1) {
                discontinuity_sequence = next;
            } else {
                chronology_valid = false;
            }
            continue;
        }
        if let Some(val) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            if seen_media_sequence || seen_media_uri {
                chronology_valid = false;
            }
            seen_media_sequence = true;
            sequence = val.trim().parse::<u64>().ok();
            if sequence.is_none() {
                chronology_valid = false;
            }
            continue;
        }
        if line == "#EXT-X-GAP" {
            pending_gap = true;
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
        if let Some(val) = line.strip_prefix("#EXT-X-PROGRAM-DATE-TIME:") {
            // Duplicate or malformed date tags for one segment are ambiguous.
            programme_start_ms = if seen_programme_date {
                None
            } else {
                parse_programme_date_ms(val)
            };
            seen_programme_date = true;
            continue;
        }
        if let Some(val) = line.strip_prefix("#EXTINF:") {
            let dur_str = val.split(',').next().unwrap_or("").trim();
            pending_programme_duration_ms = if pending_duration.is_none() {
                exact_hls_duration_ms(dur_str)
            } else {
                None
            };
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
        let date = programme_start_ms.take();
        let programme_duration_ms = pending_programme_duration_ms.take();
        seen_programme_date = false;
        // Every media URI occupies a sequence, even if its EXTINF was absent
        // or malformed. The next valid segment must not bridge that omission.
        seen_media_uri = true;
        let segment_sequence = sequence;
        sequence = sequence.and_then(|value| value.checked_add(1));
        let gap = std::mem::take(&mut pending_gap);
        if let Some(duration) = pending_duration.take() {
            if let (Some(duration), Ok(url)) = (duration, base.join(line)) {
                segments.push(CaptureSegment {
                    url,
                    duration,
                    sequence: segment_sequence,
                    discontinuity_sequence,
                    // GAP explicitly declares missing media. Regardless of
                    // any bytes returned by that URI, it is not proof.
                    programme_start_ms: if gap { None } else { date },
                    programme_duration_ms: if gap { None } else { programme_duration_ms },
                });
            }
        }
    }
    if !chronology_valid {
        // A duplicate, misplaced or invalid global sequence declaration
        // invalidates chronology in the whole manifest, including earlier
        // parsed entries. Preserve legacy download keys separately.
        for segment in &mut segments {
            segment.programme_start_ms = None;
            segment.programme_duration_ms = None;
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

    // Historical tests explicitly choose the current row rather than exercising an unsafe public ID-only command.
    fn stop_current(engine: &DvrEngine, id: &str) -> Result<Recording, IngestError> {
        let expected = {
            let rows = engine.recordings.lock().unwrap_or_else(|p| p.into_inner());
            let row = rows
                .iter()
                .find(|row| row.id == id)
                .expect("authored capture");
            RecordingStopOwner::from(row)
        };
        engine.stop_recording(&expected)
    }

    fn claim_current_worker(engine: &DvrEngine, id: &str) -> Option<CaptureLease> {
        let expected = {
            let rows = engine.recordings.lock().unwrap_or_else(|p| p.into_inner());
            CaptureWorkerOwner::from(rows.iter().find(|row| row.id == id)?)
        };
        engine.claim_capture(&expected)
    }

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

    // This is an explicit evidence operator, not a unit substitute for an
    // installed desktop. The ordinary suite never requires FFmpeg or fixture
    // files. Run this ignored case explicitly with authored playable HLS.
    #[test]
    #[ignore = "explicit #075 native overlap operator requires authored HLS fixture directory"]
    fn authored_timed_overlap_capture_and_storage_receipt() {
        use crate::fetch::test_support::{http, http_bytes, run, server};
        use serde_json::json;
        use std::sync::Condvar;
        use std::time::Instant;

        fn digest(bytes: &[u8]) -> String {
            openssl::sha::sha256(bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect()
        }
        fn get(engine: &DvrEngine, id: &str) -> Recording {
            engine
                .get_recordings()
                .into_iter()
                .find(|r| r.id == id)
                .expect("owned recording")
        }
        fn view(engine: &DvrEngine) -> serde_json::Value {
            let rows = engine
                .get_recordings()
                .into_iter()
                .map(|mut r| {
                    // Export app-visible identity/status, not the actual temp directory.
                    if r.file_path.is_some() {
                        r.file_path = Some(format!("fixture/{}/playlist.m3u8", r.id));
                    }
                    r
                })
                .collect::<Vec<_>>();
            json!(rows)
        }
        fn storage_view(engine: &DvrEngine) -> serde_json::Value {
            let mut info = engine.get_storage_info();
            info.storage_path = "authored-disposable-recordings".into();
            let mut config = engine.get_config();
            config.storage_path = info.storage_path.clone();
            json!({"storage":info,"config":config,"rules":engine.get_rules()})
        }
        async fn await_terminal(engine: &DvrEngine, ids: &[&str]) {
            let deadline = Instant::now() + Duration::from_secs(25);
            loop {
                let done = ids.iter().all(|id| {
                    matches!(
                        get(engine, id).status,
                        RecordingStatus::Completed
                            | RecordingStatus::Failed
                            | RecordingStatus::Cancelled
                    )
                });
                let retired = {
                    let captures = engine.active_captures.lock().unwrap();
                    ids.iter().all(|id| !captures.contains_key(*id))
                };
                if done && retired {
                    return;
                }
                assert!(
                    Instant::now() < deadline,
                    "capture deadline: {:?}",
                    view(engine)
                );
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
        }
        async fn export_capture(
            engine: &DvrEngine,
            recording: &Recording,
            fixture: &HashMap<String, Vec<u8>>,
            family: &str,
            out: &Path,
        ) -> serde_json::Value {
            let prefix = format!("/dvr/{}/", recording.id);
            let manifest = engine
                .serve("GET", &format!("{prefix}playlist.m3u8"), None, &[])
                .await;
            assert_eq!(manifest.status, 200);
            let text = std::str::from_utf8(&manifest.body).unwrap();
            assert_eq!(text.lines().filter(|l| *l == "#EXT-X-ENDLIST").count(), 1);
            assert!(text.contains("#EXT-X-PLAYLIST-TYPE:VOD"));
            let names = text
                .lines()
                .filter(|l| !l.is_empty() && !l.starts_with('#'))
                .collect::<Vec<_>>();
            let src_manifest =
                std::str::from_utf8(fixture.get(&format!("/{family}/playlist.m3u8")).unwrap())
                    .unwrap();
            let expected = src_manifest
                .lines()
                .filter(|l| !l.is_empty() && !l.starts_with('#'))
                .collect::<Vec<_>>();
            assert_eq!(names.len(), expected.len());
            assert!(names.len() >= 2);
            assert_eq!(
                recording.file_size_bytes,
                manifest.body.len() as u64
                    + expected
                        .iter()
                        .map(|name| fixture[&format!("/{family}/{name}")].len() as u64)
                        .sum::<u64>()
            );
            let sub = out.join(&recording.id);
            fs::create_dir(&sub).unwrap();
            fs::write(sub.join("playlist.m3u8"), &manifest.body).unwrap();
            let mut files = vec![
                json!({"name":"playlist.m3u8","sha256":digest(&manifest.body),"bytes":manifest.body.len()}),
            ];
            for (index, (name, expected_name)) in names.iter().zip(expected.iter()).enumerate() {
                assert_eq!(*name, format!("segment_{index}.ts"));
                let expected_bytes = &fixture[&format!("/{family}/{expected_name}")];
                let reply = engine
                    .serve("GET", &format!("{prefix}{name}"), None, &[])
                    .await;
                assert_eq!(reply.status, 200);
                assert_eq!(&reply.body, expected_bytes);
                let part = engine
                    .serve("GET", &format!("{prefix}{name}"), None, &["bytes=0-187"])
                    .await;
                assert_eq!(part.status, 206);
                assert_eq!(part.body, &expected_bytes[..188]);
                fs::write(sub.join(name), &reply.body).unwrap();
                files.push(json!({"name":name,"sha256":digest(&reply.body),"bytes":reply.body.len(),"authoredSource":expected_name}));
            }
            assert_eq!(
                engine
                    .serve("GET", &format!("{prefix}segment_9999.ts"), None, &[])
                    .await
                    .status,
                404
            );
            json!({"id":recording.id,"channelId":recording.channel_id,"programmeId":recording.programme_id,
                "durationSecs":recording.duration_secs,"fileSizeBytes":recording.file_size_bytes,"family":family,"files":files})
        }

        let input = PathBuf::from(
            std::env::var_os("KINORA_075_AUTHORED_HLS").expect("authored input directory"),
        );
        let output = PathBuf::from(
            std::env::var_os("KINORA_075_NATIVE_EVIDENCE").expect("fresh evidence directory"),
        );
        assert!(input.is_absolute() && output.is_absolute());
        // Refuse existing output, including links, rather than replace any data.
        assert!(!output.exists());
        fs::create_dir(&output).expect("new evidence directory");
        let mut assets = HashMap::new();
        for family in ["a", "b"] {
            let root = input.join(family);
            let playlist = fs::read(root.join("playlist.m3u8")).expect("authored HLS playlist");
            let text = std::str::from_utf8(&playlist).unwrap();
            assert!(text.starts_with("#EXTM3U"));
            assert!(text.contains("#EXT-X-ENDLIST"));
            for line in text
                .lines()
                .filter(|l| !l.is_empty() && !l.starts_with('#'))
            {
                assert!(
                    line.starts_with("segment_")
                        && line.ends_with(".ts")
                        && line
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.'))
                );
                let bytes = fs::read(root.join(line)).expect("authored TS");
                assert!(bytes.len() > 188 * 5 && bytes[0] == 0x47);
                assets.insert(format!("/{family}/{line}"), bytes);
            }
            assets.insert(format!("/{family}/playlist.m3u8"), playlist);
        }
        assert_ne!(
            assets["/a/segment_0.ts"], assets["/b/segment_0.ts"],
            "distinct actual source bytes"
        );
        let source_assets = Arc::new(assets);
        let trace = Arc::new((
            Mutex::new((Vec::<String>::new(), false, false, false)),
            Condvar::new(),
        ));
        let trace_http = trace.clone();
        let fixture_http = source_assets.clone();
        let (port, _hits) = server(move |request, _port, _head| {
            let (lock, signal) = &*trace_http;
            let mut events = lock.lock().unwrap();
            events.0.push(request.to_owned());
            // Prove both actual native workers requested their own playlist
            // before either initial response can be released.
            if request == "/a/playlist.m3u8" || request == "/b/playlist.m3u8" {
                if request.starts_with("/a/") {
                    events.1 = true
                } else {
                    events.2 = true
                }
                signal.notify_all();
                let (guard, _) = signal
                    .wait_timeout_while(events, Duration::from_secs(5), |v| !(v.1 && v.2))
                    .unwrap();
                events = guard;
                if !(events.1 && events.2) {
                    return http("503 Service Unavailable", "", "overlap not observed");
                }
                events.3 = true;
            }
            // First segment of A is refused once, then the same source and
            // segment recover below. B is independent and can finish earlier.
            let first_a_failure = request == "/a/segment_0.ts"
                && events.0.iter().filter(|p| p.as_str() == request).count() == 1;
            drop(events);
            if first_a_failure {
                return http(
                    "503 Service Unavailable",
                    "",
                    "authored transient segment refusal",
                );
            }
            if request == "/bad/playlist.m3u8" {
                return http(
                    "200 OK",
                    "Content-Type: text/plain
",
                    "not a playlist",
                );
            }
            if let Some(bytes) = fixture_http.get(request) {
                let mime = if request.ends_with(".m3u8") {
                    "application/vnd.apple.mpegurl"
                } else {
                    "video/mp2t"
                };
                return http_bytes(
                    "200 OK",
                    &format!(
                        "Content-Type: {mime}
"
                    ),
                    bytes,
                );
            }
            http("404 Not Found", "", "not an authored media path")
        });
        let temp = TempDir::new("authored-overlap");
        let mut engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let loopback = format!("http://127.0.0.1:{port}");
        // Ordinary default engine and release policy remain closed to local fixture transport.
        assert!(fetch::check_url(
            &format!("{loopback}/a/playlist.m3u8"),
            &engine.capture_policy()
        )
        .is_err());
        engine.fixture_loopback = true;
        let mut settings = engine.get_config();
        settings.min_free_disk_space_bytes = 0;
        settings.max_storage_bytes = 0;
        settings.auto_delete_unprotected = false;
        engine.save_config(settings.clone()).unwrap();
        let schedule = |channel: &str,
                        programme: &str,
                        title: &str,
                        start: i64,
                        end: i64,
                        before: u32,
                        after: u32| {
            engine
                .schedule_recording(
                    channel.into(),
                    channel.into(),
                    None,
                    Some(programme.into()),
                    title.into(),
                    None,
                    start,
                    end,
                    Some(before),
                    Some(after),
                    None,
                )
                .unwrap()
        };
        let bind = |recording: &Recording, family: &str| {
            engine.register_scheduled_stream_url(
                &recording.id,
                format!("{loopback}/{family}/playlist.m3u8"),
            )
        };
        let time = now_secs();
        let a = schedule(
            "Authored Alpha",
            "same-programme-id",
            "Padded Alpha",
            time + 5,
            time + 20,
            1,
            1,
        );
        let b = schedule(
            "Authored Bravo",
            "same-programme-id",
            "Padded Bravo",
            time + 25,
            time + 40,
            1,
            0,
        );
        assert_ne!(a.id, b.id);
        assert!(a.end_time < b.start_time);
        assert!(
            a.end_time + i64::from(a.padding_end_mins) * 60
                > b.start_time - i64::from(b.padding_start_mins) * 60
        );
        let cancelled = schedule(
            "Authored Cancel",
            "cancel-id",
            "Cancelled upcoming",
            time + 360,
            time + 380,
            0,
            0,
        );
        bind(&cancelled, "never");
        let cancelled = engine
            .cancel_recording(&RecordingCancelOwner::from(&cancelled))
            .unwrap();
        assert_eq!(cancelled.status, RecordingStatus::Cancelled);
        assert_eq!(cancelled.duration_secs, 0);
        bind(&a, "a");
        bind(&b, "b");
        let scheduled = view(&engine);
        let mut storage_stages = serde_json::Map::new();
        storage_stages.insert("scheduled".into(), storage_view(&engine));
        let mut transient_failure_count = 0;
        let (active, first_done, captures) = run(async {
            engine.tick(now_secs()).unwrap();
            assert_eq!(get(&engine, &a.id).status, RecordingStatus::Recording);
            assert_eq!(get(&engine, &b.id).status, RecordingStatus::Recording);
            assert_eq!(get(&engine, &a.id).duration_secs, 0);
            assert_eq!(get(&engine, &b.id).duration_secs, 0);
            let active = view(&engine);
            storage_stages.insert("active".into(), storage_view(&engine));
            await_terminal(&engine, &[&a.id, &b.id]).await;
            let aa = get(&engine, &a.id);
            let bb = get(&engine, &b.id);
            assert_eq!(aa.status, RecordingStatus::Failed);
            assert_eq!(bb.status, RecordingStatus::Failed);
            for (finished, planned) in [(&aa, &a), (&bb, &b)] {
                assert_eq!(
                    finished.partial_reason,
                    Some(PartialReason::SourceEndedEarly)
                );
                assert_eq!(
                    (finished.start_time, finished.end_time),
                    (planned.start_time, planned.end_time)
                );
                assert!(finished.capture_ended_at.unwrap() < planned.end_time);
            }
            assert!(aa.duration_secs >= 2 && bb.duration_secs >= 2);
            {
                let seen = trace.0.lock().unwrap();
                assert!(seen.3, "overlap barrier must have released");
                transient_failure_count = seen
                    .0
                    .iter()
                    .filter(|p| p.as_str() == "/a/segment_0.ts")
                    .count();
                assert!(transient_failure_count >= 2, "actual native segment retry");
                let retry = seen
                    .0
                    .iter()
                    .enumerate()
                    .filter(|(_, p)| p.as_str() == "/a/segment_0.ts")
                    .nth(1)
                    .unwrap()
                    .0;
                let next = seen.0.iter().position(|p| p == "/a/segment_1.ts").unwrap();
                assert!(
                    retry < next,
                    "later segment could not overtake a failed segment"
                );
                assert!(!seen.0.iter().any(|p| p.starts_with("/never/")));
            }
            let captures = vec![
                export_capture(&engine, &aa, &source_assets, "a", &output).await,
                export_capture(&engine, &bb, &source_assets, "b", &output).await,
            ];
            (active, view(&engine), captures)
        });
        storage_stages.insert("firstCompleted".into(), storage_view(&engine));
        let disk = fs::read(temp.path().join("dvr").join(RECORDINGS_FILE)).unwrap();
        let reopened = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert_eq!(view(&reopened), first_done, "cold native metadata readback");
        // Deterministic metadata-write refusal on a disposable path; actual
        // scheduler API must roll back and preserve the last committed bytes.
        let tmp = temp
            .path()
            .join("dvr")
            .join(format!("{RECORDINGS_FILE}.tmp"));
        fs::create_dir(&tmp).unwrap();
        let refused = engine.schedule_recording(
            "Authored Fail".into(),
            "Authored Fail".into(),
            None,
            Some("fail".into()),
            "Refused scheduling".into(),
            None,
            time + 300,
            time + 320,
            Some(0),
            Some(0),
            None,
        );
        assert!(refused.is_err());
        assert_eq!(
            fs::read(temp.path().join("dvr").join(RECORDINGS_FILE)).unwrap(),
            disk
        );
        assert_eq!(view(&engine), first_done);
        fs::remove_dir(tmp).unwrap();
        let now = now_secs();
        let failure = schedule(
            "Authored Recovery",
            "retry-id",
            "Retry after invalid source",
            now + 2,
            now + 30,
            1,
            1,
        );
        bind(&failure, "bad");
        let (failed, retried, retry_capture) = run(async {
            engine.tick(now_secs()).unwrap();
            await_terminal(&engine, &[&failure.id]).await;
            let unsuccessful = get(&engine, &failure.id);
            assert_eq!(unsuccessful.status, RecordingStatus::Failed);
            assert_eq!(unsuccessful.duration_secs, 0);
            let failed = view(&engine);
            storage_stages.insert("failed".into(), storage_view(&engine));
            let now = now_secs();
            let retry = schedule(
                "Authored Recovery",
                "retry-id",
                "Retry after invalid source",
                now + 2,
                now + 30,
                1,
                1,
            );
            assert_ne!(retry.id, failure.id);
            bind(&retry, "b");
            engine.tick(now_secs()).unwrap();
            await_terminal(&engine, &[&retry.id]).await;
            let success = get(&engine, &retry.id);
            assert_eq!(success.status, RecordingStatus::Failed);
            assert_eq!(
                success.partial_reason,
                Some(PartialReason::SourceEndedEarly)
            );
            let capture = export_capture(&engine, &success, &source_assets, "b", &output).await;
            (failed, success, capture)
        });
        // All three real finite captures are typed saved portions, not completed
        // programmes. Automatic cleanup must preserve these bytes even when
        // unprotected, quota is exceeded, or their retention age has elapsed.
        engine.protect_recording(&a.id, true).unwrap();
        engine.protect_recording(&retried.id, true).unwrap();
        let total = engine.get_storage_info().used_by_recordings_bytes;
        assert_eq!(
            engine
                .verified_cleanup_total(&engine.recordings.lock().unwrap())
                .unwrap(),
            total
        );
        let b_size = get(&engine, &b.id).file_size_bytes;
        assert!(b_size > 0 && total > b_size);
        settings.max_storage_bytes = total - b_size;
        engine.save_config(settings.clone()).unwrap();
        let quota_before = view(&engine);
        let quota_metadata = fs::read(temp.path().join("dvr").join(RECORDINGS_FILE)).unwrap();
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert_eq!(view(&engine), quota_before);
        assert_eq!(
            fs::read(temp.path().join("dvr").join(RECORDINGS_FILE)).unwrap(),
            quota_metadata
        );
        assert_eq!(engine.get_storage_info().used_by_recordings_bytes, total);
        assert!(total > settings.max_storage_bytes);
        assert!(get(&engine, &a.id).is_protected && get(&engine, &retried.id).is_protected);
        assert!(!get(&engine, &b.id).is_protected);
        let quota = view(&engine);
        storage_stages.insert("quota".into(), storage_view(&engine));
        let saved_captures = [
            captures[0].clone(),
            captures[1].clone(),
            retry_capture.clone(),
        ];
        let captured_ids = saved_captures
            .iter()
            .map(|capture| capture["id"].as_str().unwrap())
            .collect::<Vec<_>>();
        let exported_bytes = saved_captures
            .iter()
            .map(|capture| capture["fileSizeBytes"].as_u64().unwrap())
            .sum::<u64>();
        let mut non_media_rows = Vec::new();
        {
            let rows = engine.recordings.lock().unwrap();
            for row in rows
                .iter()
                .filter(|row| !captured_ids.contains(&row.id.as_str()))
            {
                assert_eq!(row.duration_secs, 0);
                let physical = engine
                    .prepare_cleanup_intent(row)
                    .unwrap()
                    .map_or(0, |intent| {
                        assert!(intent.files.iter().all(|file| file.name == "playlist.m3u8"));
                        intent
                            .files
                            .iter()
                            .map(|file| file.identity.bytes)
                            .sum::<u64>()
                    });
                assert_eq!(physical, row.file_size_bytes);
                non_media_rows.push(json!({"id":row.id,"bytes":physical}));
            }
        }
        assert_eq!(
            exported_bytes
                + non_media_rows
                    .iter()
                    .map(|row| row["bytes"].as_u64().unwrap())
                    .sum::<u64>(),
            total
        );
        let verified_after_quota = engine
            .verified_cleanup_total(&engine.recordings.lock().unwrap())
            .unwrap();
        assert_eq!(verified_after_quota, total);
        async fn verify_exported(engine: &DvrEngine, output: &Path, capture: &serde_json::Value) {
            let id = capture["id"].as_str().unwrap();
            let files = capture["files"].as_array().unwrap();
            for file in files {
                let name = file["name"].as_str().unwrap();
                let expected = fs::read(output.join(id).join(name)).unwrap();
                let response = engine
                    .serve("GET", &format!("/dvr/{id}/{name}"), None, &[])
                    .await;
                assert_eq!(response.status, 200);
                assert_eq!(response.body, expected);
                assert_eq!(digest(&response.body), file["sha256"].as_str().unwrap());
            }
        }
        run(async {
            for capture in &saved_captures {
                verify_exported(&engine, &output, capture).await;
            }
        });
        // Independently exercise retention on an unprotected typed partial.
        // Shift the disposable metadata's whole timeline, not its captured
        // bytes or status; the earlier real capture receipts remain unchanged.
        settings.max_storage_bytes = 0;
        settings.auto_delete_unprotected = true;
        settings.retention_days = 1;
        engine.save_config(settings).unwrap();
        engine.protect_recording(&a.id, false).unwrap();
        {
            let mut rows = engine.recordings.lock().unwrap();
            let aged = rows.iter_mut().find(|r| r.id == a.id).unwrap();
            let age = 2 * 86_400;
            aged.start_time -= age;
            aged.end_time -= age;
            aged.created_at -= age;
            aged.capture_started_at = aged.capture_started_at.map(|time| time - age);
            aged.capture_ended_at = aged.capture_ended_at.map(|time| time - age);
            assert!(now_secs() - aged.capture_ended_at.unwrap() >= 86_400);
            assert_eq!(aged.partial_reason, Some(PartialReason::SourceEndedEarly));
            DvrEngine::atomic_write_json(engine.dir.as_ref().unwrap(), RECORDINGS_FILE, &*rows)
                .unwrap();
        }
        let retention_before = view(&engine);
        let retention_metadata = fs::read(temp.path().join("dvr").join(RECORDINGS_FILE)).unwrap();
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert_eq!(view(&engine), retention_before);
        assert_eq!(
            fs::read(temp.path().join("dvr").join(RECORDINGS_FILE)).unwrap(),
            retention_metadata
        );
        assert_eq!(engine.get_storage_info().used_by_recordings_bytes, total);
        assert!(!get(&engine, &a.id).is_protected);
        assert!(get(&engine, &retried.id).is_protected);
        let retained = view(&engine);
        storage_stages.insert("retained".into(), storage_view(&engine));
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert_eq!(view(&cold), retained);
        let verified_after_retention = cold
            .verified_cleanup_total(&cold.recordings.lock().unwrap())
            .unwrap();
        assert_eq!(verified_after_retention, total);
        run(async {
            for capture in &saved_captures {
                verify_exported(&cold, &output, capture).await;
            }
        });
        drop(cold);
        let final_trace = trace.0.lock().unwrap().0.clone();
        let receipt = json!({"kind":"headless-native-dvr-authored-overlap","limits":"test-only localhost policy, no native UI/package/physical provider; retention uses explicitly authored age; typed partials are not automatic-cleanup candidates",
            "scheduled":scheduled,"active":active,"firstCompleted":first_done,"failed":failed,"quota":quota,"retained":retained,
            "captures":[captures[0].clone(),captures[1].clone(),retry_capture],"storageStages":storage_stages,"rawProgrammeGapSecs":b.start_time-a.end_time,
            "paddedOverlap":true,"concurrentManifestBarrier":true,"transientNativeRetryCount":transient_failure_count,
            "quotaDeletedCount":0,"retentionDeletedCount":0,"typedPartialQuotaRetained":true,"typedPartialRetentionRetained":true,"coldServedBytesExact":true,
            "verifiedPhysicalBytes":total,"verifiedAfterQuotaBytes":verified_after_quota,"verifiedAfterRetentionBytes":verified_after_retention,"nonMediaRows":non_media_rows,
            "coldReloadExact":true,"metadataWriteRefusedWithoutMutation":true,"trace":final_trace});
        fs::write(
            output.join("receipt.json"),
            serde_json::to_vec_pretty(&receipt).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn finalized_manifest_bytes_are_included_in_stop_tick_and_restart_storage_receipts() {
        fn actual_bytes(path: &str, rec: &Recording) -> u64 {
            let manifest = Path::new(rec.file_path.as_ref().unwrap());
            let text = fs::read_to_string(manifest).unwrap();
            assert!(
                text.contains("#EXT-X-ENDLIST"),
                "{path}: final manifest missing ENDLIST"
            );
            fs::metadata(manifest).unwrap().len()
                + text
                    .lines()
                    .filter(|line| line.starts_with("segment_") && line.ends_with(".ts"))
                    .map(|name| {
                        fs::metadata(manifest.parent().unwrap().join(name))
                            .unwrap()
                            .len()
                    })
                    .sum::<u64>()
        }
        for path in ["stop", "tick", "restart"] {
            let temp = TempDir::new(path);
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let mut settings = engine.get_config();
            settings.min_free_disk_space_bytes = 0;
            settings.auto_delete_unprotected = false;
            settings.max_storage_bytes = 0;
            engine.save_config(settings).unwrap();
            let rec = engine
                .start_live_hls_recording(
                    "accounted".into(),
                    "Accounted".into(),
                    None,
                    Some("owned".into()),
                    "Accounted".into(),
                    None,
                    Some(60),
                    Some("https://example.com/fixture.m3u8".into()),
                )
                .unwrap();
            engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
            let before = engine.get_recordings()[0].clone();
            let final_record = match path {
                "stop" => stop_current(&engine, &rec.id).unwrap(),
                "tick" => {
                    engine
                        .tick(before.end_time + i64::from(before.padding_end_mins) * 60 + 1)
                        .unwrap();
                    engine.get_recordings()[0].clone()
                }
                _ => {
                    drop(engine);
                    DvrEngine::new(Some(temp.path().to_path_buf())).get_recordings()[0].clone()
                }
            };
            assert_eq!(
                final_record.file_size_bytes,
                actual_bytes(path, &final_record),
                "{path}"
            );
            assert!(
                final_record.file_size_bytes > before.file_size_bytes,
                "{path}"
            );
            let persisted =
                DvrEngine::new(Some(temp.path().to_path_buf())).get_recordings()[0].clone();
            assert_eq!(
                persisted.file_size_bytes,
                actual_bytes(path, &persisted),
                "{path}"
            );
        }
    }

    #[test]
    fn cold_recovery_metadata_refusal_rolls_back_and_retries_exact_media() {
        let temp = TempDir::new("recovery-storage-retry");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_live_hls_recording(
                "owned".into(),
                "Owned".into(),
                None,
                None,
                "Authored".into(),
                None,
                Some(60),
                Some("https://example.com/fixture.m3u8".into()),
            )
            .unwrap();
        engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
        // No metadata flush: emulate the actual crash after the manifest/segment
        // commit and before the worker's batched checkpoint.
        let manifest = PathBuf::from(rec.file_path.as_ref().unwrap());
        let segment = manifest.parent().unwrap().join("segment_0.ts");
        let orphan = manifest.parent().unwrap().join("segment_7.ts");
        fs::write(&orphan, [0x33; 31]).unwrap();
        let old = fs::read(&manifest).unwrap();
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let before = fs::read(&metadata).unwrap();
        let obstruction = temp
            .path()
            .join("dvr")
            .join(format!("{RECORDINGS_FILE}.tmp"));
        drop(engine);
        fs::create_dir(&obstruction).unwrap();
        let recovered = DvrEngine::new(Some(temp.path().to_path_buf()));
        let pending = recovered.get_recordings().remove(0);
        assert_eq!(pending.status, RecordingStatus::Failed);
        assert!(recovered.get_storage_info_checked().is_err());
        assert_eq!(pending.duration_secs, 0);
        assert_eq!(pending.file_size_bytes, old.len() as u64 + 188);
        assert!(pending
            .error_message
            .unwrap()
            .contains("recovery could not be saved"));
        assert_eq!(fs::read(&manifest).unwrap(), old);
        assert_eq!(fs::read(&metadata).unwrap(), before);
        assert!(recovered.tick(now_secs() + 120).is_err());
        assert!(recovered.delete_recording(&rec.id, true).is_err());
        assert!(recovered.protect_recording(&rec.id, true).is_err());
        assert_eq!(fs::read(&manifest).unwrap(), old);
        assert_eq!(fs::read(&metadata).unwrap(), before);
        assert_eq!(fs::read(&segment).unwrap(), [0x47; 188]);
        assert_eq!(fs::read(&orphan).unwrap(), [0x33; 31]);
        // Simulate an earlier process dying after the ENDLIST rename and
        // before metadata commit/rollback. Reopening must not count it twice.
        let mut finalized = old.clone();
        finalized.extend_from_slice(b"#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-ENDLIST\n");
        fs::write(&manifest, &finalized).unwrap();
        fs::remove_dir(&obstruction).unwrap();
        let done = recovered.get_recordings().remove(0);
        assert!(done.is_recovered_partial());
        assert_eq!(done.duration_secs, 2);
        assert_eq!(done.file_size_bytes, finalized.len() as u64 + 188);
        assert_eq!(fs::read(&manifest).unwrap(), finalized);
        assert_eq!(fs::read(&segment).unwrap(), [0x47; 188]);
        assert_eq!(fs::read(&orphan).unwrap(), [0x33; 31]);
        assert_eq!(
            recovered
                .get_storage_info_checked()
                .unwrap()
                .used_by_recordings_bytes,
            done.file_size_bytes
        );
        let persisted = fs::read(&metadata).unwrap();
        let reopened = DvrEngine::new(Some(temp.path().to_path_buf()))
            .get_recordings()
            .remove(0);
        assert_eq!(reopened.file_size_bytes, done.file_size_bytes);
        assert_eq!(reopened.duration_secs, done.duration_secs);
        assert_eq!(fs::read(&metadata).unwrap(), persisted);
    }

    #[test]
    fn cold_recovery_refuses_unowned_manifest_and_preserves_exact_older_default_root() {
        for scenario in ["foreign", "historical-default", "current-custom"] {
            let temp = TempDir::new(scenario);
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let custom = temp.path().join("custom");
            if scenario == "current-custom" {
                let mut cfg = engine.get_config();
                cfg.storage_path = custom.to_string_lossy().into_owned();
                engine.save_config(cfg).unwrap();
            }
            let rec = engine
                .start_live_hls_recording(
                    "owned".into(),
                    "Owned".into(),
                    None,
                    None,
                    "Authored".into(),
                    None,
                    Some(60),
                    Some("https://example.com/fixture.m3u8".into()),
                )
                .unwrap();
            engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
            let original = PathBuf::from(rec.file_path.as_ref().unwrap());
            let before = fs::read(&original).unwrap();
            let manifest = if scenario == "foreign" {
                let foreign = temp.path().join("foreign");
                fs::create_dir(&foreign).unwrap();
                fs::write(foreign.join("segment_0.ts"), [0x47; 188]).unwrap();
                let path = foreign.join("playlist.m3u8");
                fs::write(&path, &before).unwrap();
                engine.recordings.lock().unwrap()[0].file_path =
                    Some(path.to_string_lossy().into_owned());
                engine.save_recordings_internal().unwrap();
                path
            } else {
                if scenario == "historical-default" {
                    let mut cfg = engine.get_config();
                    cfg.storage_path = custom.to_string_lossy().into_owned();
                    engine.save_config(cfg).unwrap();
                }
                original.clone()
            };
            drop(engine);
            let row = DvrEngine::new(Some(temp.path().to_path_buf()))
                .get_recordings()
                .remove(0);
            assert_eq!(row.status, RecordingStatus::Failed);
            if scenario == "foreign" {
                assert!(!row.is_recovered_partial());
                assert_eq!(row.duration_secs, 0);
                assert!(row.error_message.unwrap().contains("could not be verified"));
                assert_eq!(fs::read(&manifest).unwrap(), before);
                assert_eq!(fs::read(&original).unwrap(), before);
                assert_eq!(
                    fs::read(manifest.parent().unwrap().join("segment_0.ts")).unwrap(),
                    [0x47; 188]
                );
            } else {
                assert!(row.is_recovered_partial(), "{scenario}");
                let final_bytes = fs::read(&manifest).unwrap();
                assert!(String::from_utf8_lossy(&final_bytes).contains("#EXT-X-ENDLIST"));
                assert_eq!(row.file_size_bytes, final_bytes.len() as u64 + 188);
            }
        }
    }

    #[test]
    fn cold_recovery_does_not_certify_unsupported_or_corrupt_owned_manifests() {
        for tag in [
            "#EXT-X-KEY:METHOD=AES-128,URI=\"https://example.invalid/key\"",
            "#EXT-X-TARGETDURATION:bad",
            "#EXT-X-ENDLIST",
        ] {
            let temp = TempDir::new("recovery-corrupt");
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let rec = engine
                .start_live_hls_recording(
                    "owned".into(),
                    "Owned".into(),
                    None,
                    None,
                    "Authored".into(),
                    None,
                    Some(60),
                    Some("https://example.com/fixture.m3u8".into()),
                )
                .unwrap();
            engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
            let manifest = PathBuf::from(rec.file_path.as_ref().unwrap());
            let text = fs::read_to_string(&manifest)
                .unwrap()
                .replace("#EXTINF:", &format!("{tag}\n#EXTINF:"));
            fs::write(&manifest, &text).unwrap();
            drop(engine);
            let row = DvrEngine::new(Some(temp.path().to_path_buf()))
                .get_recordings()
                .remove(0);
            assert_eq!(row.status, RecordingStatus::Failed);
            assert_eq!(row.duration_secs, 0);
            assert!(row.error_message.unwrap().contains("could not be verified"));
            assert_eq!(fs::read_to_string(&manifest).unwrap(), text);
        }
    }

    #[test]
    #[cfg(unix)]
    fn cold_recovery_refuses_linked_owner_ancestor_without_touching_target() {
        let temp = TempDir::new("recovery-linked-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_live_hls_recording(
                "owned".into(),
                "Owned".into(),
                None,
                None,
                "Authored".into(),
                None,
                Some(60),
                Some("https://example.com/fixture.m3u8".into()),
            )
            .unwrap();
        engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
        let manifest = PathBuf::from(rec.file_path.as_ref().unwrap());
        let owner = manifest.parent().unwrap();
        let external = temp.path().join("foreign");
        let before = fs::read(&manifest).unwrap();
        drop(engine);
        fs::rename(owner, &external).unwrap();
        std::os::unix::fs::symlink(&external, owner).unwrap();
        let row = DvrEngine::new(Some(temp.path().to_path_buf()))
            .get_recordings()
            .remove(0);
        assert_eq!(row.status, RecordingStatus::Failed);
        assert_eq!(row.duration_secs, 0);
        assert!(row.error_message.unwrap().contains("could not be verified"));
        assert_eq!(fs::read(external.join("playlist.m3u8")).unwrap(), before);
        assert_eq!(
            fs::read(external.join("segment_0.ts")).unwrap(),
            [0x47; 188]
        );
    }

    #[test]
    fn pending_cold_recovery_never_replaces_a_newer_metadata_receipt() {
        let temp = TempDir::new("recovery-newer-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rec = engine
            .start_live_hls_recording(
                "owned".into(),
                "Owned".into(),
                None,
                None,
                "Authored".into(),
                None,
                Some(60),
                Some("https://example.com/fixture.m3u8".into()),
            )
            .unwrap();
        engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
        let manifest = PathBuf::from(rec.file_path.as_ref().unwrap());
        let before = fs::read(&manifest).unwrap();
        let dir = temp.path().join("dvr");
        let metadata = dir.join(RECORDINGS_FILE);
        let obstruction = dir.join(format!("{RECORDINGS_FILE}.tmp"));
        drop(engine);
        fs::create_dir(&obstruction).unwrap();
        let pending = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert!(pending.recovery_pending.lock().unwrap().is_some());
        assert_eq!(fs::read(&manifest).unwrap(), before);
        fs::remove_dir(&obstruction).unwrap();
        let mut rows: Vec<Recording> =
            serde_json::from_slice(&fs::read(&metadata).unwrap()).unwrap();
        rows[0].is_protected = true;
        DvrEngine::atomic_write_json(&dir, RECORDINGS_FILE, &rows).unwrap();
        let newer = fs::read(&metadata).unwrap();
        let refusal = pending.get_recordings().remove(0);
        assert_eq!(refusal.status, RecordingStatus::Failed);
        assert_eq!(refusal.duration_secs, 0);
        assert!(refusal.error_message.unwrap().contains("metadata changed"));
        assert!(pending.get_storage_info_checked().is_err());
        assert!(pending.tick(now_secs() + 100).is_err());
        assert!(pending.delete_recording(&rec.id, true).is_err());
        assert_eq!(fs::read(&metadata).unwrap(), newer);
        assert_eq!(fs::read(&manifest).unwrap(), before);
        let fresh = DvrEngine::new(Some(temp.path().to_path_buf()))
            .get_recordings()
            .remove(0);
        assert!(fresh.is_recovered_partial());
        assert!(fresh.is_protected);
        assert_eq!(
            fresh.file_size_bytes,
            fs::metadata(&manifest).unwrap().len() + 188
        );
    }

    #[test]
    fn cold_recording_metadata_unreadable_is_not_new_empty_store() {
        for scenario in ["invalid", "directory", "orphan-temp", "genuinely-absent"] {
            let temp = TempDir::new(scenario);
            let dir = temp.path().join("dvr");
            fs::create_dir_all(&dir).unwrap();
            let metadata = dir.join(RECORDINGS_FILE);
            let tmp = dir.join(format!("{RECORDINGS_FILE}.tmp"));
            match scenario {
                "invalid" => fs::write(&metadata, b"not valid JSON").unwrap(),
                "directory" => fs::create_dir(&metadata).unwrap(),
                "orphan-temp" => fs::write(&tmp, b"unresolved transaction").unwrap(),
                _ => {}
            }
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            if scenario == "genuinely-absent" {
                assert!(engine.get_recordings_checked().unwrap().is_empty());
                assert!(engine.get_storage_info_checked().is_ok());
                continue;
            }
            assert!(engine.get_recordings_checked().is_err());
            assert!(engine.get_storage_info_checked().is_err());
            assert!(engine.tick(now_secs()).is_err());
            assert!(engine
                .schedule_recording(
                    "owned".into(),
                    "Owned".into(),
                    None,
                    None,
                    "Authored".into(),
                    None,
                    now_secs() + 1,
                    now_secs() + 60,
                    Some(0),
                    Some(0),
                    None
                )
                .is_err());
            match scenario {
                "invalid" => assert_eq!(fs::read(&metadata).unwrap(), b"not valid JSON"),
                "directory" => assert!(metadata.is_dir()),
                "orphan-temp" => {
                    assert_eq!(fs::read(&tmp).unwrap(), b"unresolved transaction");
                    assert!(!metadata.exists());
                }
                _ => unreachable!(),
            }
        }
    }

    #[test]
    fn storage_usage_refuses_overflow_duplicate_and_contradictory_receipts() {
        for scenario in ["overflow", "duplicate", "missing-path"] {
            let temp = TempDir::new(scenario);
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let mut cfg = engine.get_config();
            cfg.min_free_disk_space_bytes = 0;
            cfg.max_storage_bytes = 1;
            cfg.auto_delete_unprotected = true;
            engine.save_config(cfg).unwrap();
            let a = engine
                .start_live_hls_recording(
                    "one".into(),
                    "One".into(),
                    None,
                    None,
                    "One".into(),
                    None,
                    Some(60),
                    Some("https://example.com/one.m3u8".into()),
                )
                .unwrap();
            let b = engine
                .start_live_hls_recording(
                    "two".into(),
                    "Two".into(),
                    None,
                    None,
                    "Two".into(),
                    None,
                    Some(60),
                    Some("https://example.com/two.m3u8".into()),
                )
                .unwrap();
            for rec in [&a, &b] {
                engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
                stop_current(&engine, &rec.id).unwrap();
            }
            let a_path = PathBuf::from(a.file_path.as_ref().unwrap());
            let b_path = PathBuf::from(b.file_path.as_ref().unwrap());
            {
                let mut rows = engine.recordings.lock().unwrap();
                match scenario {
                    "overflow" => rows[0].file_size_bytes = u64::MAX,
                    "duplicate" => rows[0].id = rows[1].id.clone(),
                    "missing-path" => rows[0].file_path = None,
                    _ => unreachable!(),
                }
            }
            engine.save_recordings_internal().unwrap();
            let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
            let raw = fs::read(&metadata).unwrap();
            let before_a = fs::read(&a_path).unwrap();
            let before_b = fs::read(&b_path).unwrap();
            let restarted = DvrEngine::new(Some(temp.path().to_path_buf()));
            assert!(restarted.get_storage_info_checked().is_err(), "{scenario}");
            // Both checked storage and quota/retention refuse the same
            // impossible receipt before deleting any peer media.
            assert!(restarted.check_storage_and_cleanup().is_err(), "{scenario}");
            assert_eq!(fs::read(&metadata).unwrap(), raw);
            assert_eq!(fs::read(&a_path).unwrap(), before_a);
            assert_eq!(fs::read(&b_path).unwrap(), before_b);
        }
    }

    #[test]
    #[cfg(unix)]
    fn cold_recording_metadata_link_leaf_is_refused_without_touching_sentinel() {
        for scenario in ["symlink", "hardlink"] {
            let temp = TempDir::new(scenario);
            let dir = temp.path().join("dvr");
            fs::create_dir_all(&dir).unwrap();
            let metadata = dir.join(RECORDINGS_FILE);
            let sentinel = temp.path().join("sentinel.json");
            fs::write(&sentinel, b"[]").unwrap();
            if scenario == "symlink" {
                std::os::unix::fs::symlink(&sentinel, &metadata).unwrap();
            } else {
                fs::hard_link(&sentinel, &metadata).unwrap();
            }
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            assert!(engine.get_recordings_checked().is_err());
            assert!(engine.get_storage_info_checked().is_err());
            assert!(engine
                .schedule_recording(
                    "owned".into(),
                    "Owned".into(),
                    None,
                    None,
                    "Authored".into(),
                    None,
                    now_secs() + 1,
                    now_secs() + 60,
                    Some(0),
                    Some(0),
                    None
                )
                .is_err());
            assert_eq!(fs::read(&sentinel).unwrap(), b"[]");
            assert_eq!(fs::read(&metadata).unwrap(), b"[]");
        }
    }

    #[test]
    #[cfg(unix)]
    fn cold_recovery_temp_links_cannot_truncate_unrelated_files_and_retry() {
        for scenario in [
            "metadata-symlink",
            "metadata-hardlink",
            "manifest-symlink",
            "manifest-hardlink",
        ] {
            let temp = TempDir::new(scenario);
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let rec = engine
                .start_live_hls_recording(
                    "owned".into(),
                    "Owned".into(),
                    None,
                    None,
                    "Authored".into(),
                    None,
                    Some(60),
                    Some("https://example.com/fixture.m3u8".into()),
                )
                .unwrap();
            engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
            let manifest = PathBuf::from(rec.file_path.as_ref().unwrap());
            let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
            let before = fs::read(&manifest).unwrap();
            let before_metadata = fs::read(&metadata).unwrap();
            let sentinel = temp.path().join("unrelated");
            fs::write(&sentinel, b"untouched sentinel").unwrap();
            let obstruction = if scenario.starts_with("metadata") {
                metadata.with_file_name(format!("{RECORDINGS_FILE}.tmp"))
            } else {
                manifest.with_file_name("playlist.m3u8.tmp")
            };
            if scenario.ends_with("symlink") {
                std::os::unix::fs::symlink(&sentinel, &obstruction).unwrap();
            } else {
                fs::hard_link(&sentinel, &obstruction).unwrap();
            }
            drop(engine);
            let pending = DvrEngine::new(Some(temp.path().to_path_buf()));
            let row = pending.get_recordings_checked().unwrap().remove(0);
            assert_eq!(row.status, RecordingStatus::Failed);
            assert_eq!(row.duration_secs, 0);
            assert!(row
                .error_message
                .unwrap()
                .contains("recovery could not be saved"));
            assert_eq!(fs::read(&sentinel).unwrap(), b"untouched sentinel");
            assert_eq!(fs::read(&obstruction).unwrap(), b"untouched sentinel");
            assert_eq!(fs::read(&manifest).unwrap(), before);
            assert_eq!(fs::read(&metadata).unwrap(), before_metadata);
            assert!(pending.delete_recording(&rec.id, true).is_err());
            fs::remove_file(&obstruction).unwrap();
            let done = pending.get_recordings_checked().unwrap().remove(0);
            assert!(done.is_recovered_partial(), "{scenario}");
            assert_eq!(done.duration_secs, 2);
            assert_eq!(
                done.file_size_bytes,
                fs::metadata(&manifest).unwrap().len() + 188
            );
            assert_eq!(fs::read(&sentinel).unwrap(), b"untouched sentinel");
        }
    }

    #[test]
    #[cfg(unix)]
    fn cold_recovery_refuses_linked_segment_and_invalid_order_or_duration() {
        for scenario in [
            "segment-symlink",
            "segment-hardlink",
            "backwards",
            "duration",
        ] {
            let temp = TempDir::new(scenario);
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let rec = engine
                .start_live_hls_recording(
                    "owned".into(),
                    "Owned".into(),
                    None,
                    None,
                    "Authored".into(),
                    None,
                    Some(60),
                    Some("https://example.com/fixture.m3u8".into()),
                )
                .unwrap();
            engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
            engine.append_segment(&rec.id, &[0x47; 188], 2.0).unwrap();
            let manifest = PathBuf::from(rec.file_path.as_ref().unwrap());
            let part = manifest.parent().unwrap().join("segment_0.ts");
            let sentinel = temp.path().join("unrelated");
            fs::write(&sentinel, [0x5a; 188]).unwrap();
            match scenario {
                "segment-symlink" | "segment-hardlink" => {
                    fs::remove_file(&part).unwrap();
                    if scenario == "segment-symlink" {
                        std::os::unix::fs::symlink(&sentinel, &part).unwrap();
                    } else {
                        fs::hard_link(&sentinel, &part).unwrap();
                    }
                }
                "backwards" => {
                    let text = fs::read_to_string(&manifest)
                        .unwrap()
                        .replace("segment_0.ts", "placeholder.ts")
                        .replace("segment_1.ts", "segment_0.ts")
                        .replace("placeholder.ts", "segment_1.ts");
                    fs::write(&manifest, text).unwrap();
                }
                "duration" => {
                    let text = fs::read_to_string(&manifest)
                        .unwrap()
                        .replace("#EXTINF:2.000", "#EXTINF:7.000");
                    fs::write(&manifest, text).unwrap();
                }
                _ => unreachable!(),
            }
            let before = fs::read(&manifest).unwrap();
            drop(engine);
            let restarted = DvrEngine::new(Some(temp.path().to_path_buf()));
            let row = restarted.get_recordings_checked().unwrap().remove(0);
            assert_eq!(row.status, RecordingStatus::Failed);
            assert_eq!(row.duration_secs, 0);
            assert_eq!(row.error_message.as_deref(), Some(RECOVERY_UNVERIFIED));
            assert!(restarted.get_storage_info_checked().is_err());
            assert!(restarted.check_storage_and_cleanup().is_err());
            assert!(restarted.delete_recording(&rec.id, true).is_err());
            assert_eq!(fs::read(&manifest).unwrap(), before);
            assert_eq!(fs::read(&sentinel).unwrap(), [0x5a; 188]);
        }
    }

    #[test]
    fn backup_configuration_rejects_invalid_disk_or_uncommitted_state() {
        let base =
            std::env::temp_dir().join(format!("kinora-dvr-backup-receipt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let engine = DvrEngine::new(Some(base.clone()));
        let dir = base.join("dvr");
        let fresh = engine.get_backup_configuration_checked().unwrap();
        assert!(fresh.rules.is_empty());
        assert_eq!(
            fresh.config.storage_path,
            dir.join("recordings").to_string_lossy().to_string()
        );
        assert!(!dir.join(CONFIG_FILE).exists());
        assert!(!dir.join(RULES_FILE).exists());
        let config = DvrConfig {
            retention_days: 14,
            ..fresh.config.clone()
        };
        engine.save_config(config.clone()).unwrap();
        let rule = SeriesRule {
            id: "authored-rule".into(),
            title: "Authored rule".into(),
            channel_id: None,
            record_type: "new_only".into(),
            padding_start_mins: 2,
            padding_end_mins: 5,
            retention_days: Some(14),
            keep_max_episodes: None,
            is_active: true,
            created_at: 1,
        };
        engine.save_rule(rule.clone()).unwrap();
        let saved = engine.get_backup_configuration_checked().unwrap();
        assert_eq!(saved.config, config);
        assert_eq!(saved.rules, vec![rule]);
        let config_bytes = fs::read(dir.join(CONFIG_FILE)).unwrap();
        fs::create_dir(dir.join("config.json.tmp")).unwrap();
        assert!(engine
            .save_config(DvrConfig {
                retention_days: 99,
                ..config.clone()
            })
            .is_err());
        assert_eq!(engine.get_config(), config);
        assert_eq!(fs::read(dir.join(CONFIG_FILE)).unwrap(), config_bytes);
        assert!(engine.get_backup_configuration_checked().is_err());
        fs::remove_dir(dir.join("config.json.tmp")).unwrap();
        assert!(engine.get_backup_configuration_checked().is_ok());
        fs::write(dir.join(CONFIG_FILE), "{damaged").unwrap();
        assert!(engine.get_backup_configuration_checked().is_err());
        fs::write(dir.join(CONFIG_FILE), config_bytes).unwrap();
        fs::write(dir.join(RULES_FILE), "{damaged").unwrap();
        assert!(engine.get_backup_configuration_checked().is_err());
        assert_eq!(
            fs::read_to_string(dir.join(RULES_FILE)).unwrap(),
            "{damaged"
        );
        assert!(DvrEngine::new(None)
            .get_backup_configuration_checked()
            .is_err());
        let _ = fs::remove_dir_all(&base);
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
        let stopped = stop_current(&engine, &rec.id).unwrap();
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
        let cancelled = engine
            .cancel_recording(&RecordingCancelOwner::from(&scheduled))
            .unwrap();
        assert_eq!(cancelled.status, RecordingStatus::Cancelled);

        // Delete recording
        engine.delete_recording(&rec.id, true).unwrap();
        assert!(!fp.exists());
    }

    #[test]
    fn checked_stop_refuses_stale_owner_and_worker_before_reservation() {
        let temp = TempDir::new("stop-exact-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = engine
            .start_manual_recording(
                "channel".into(),
                "Authored".into(),
                None,
                None,
                "Title".into(),
                None,
                None,
            )
            .unwrap();
        engine
            .append_segment(&row.id, b"authored media", 2.0)
            .unwrap();
        let expected = RecordingStopOwner::from(&row);
        let mut stale = expected.clone();
        stale.schedule.created_at += 1;
        assert!(engine.stop_recording(&stale).is_err());
        let mut stale_start = expected.clone();
        stale_start.capture_started_at = Some(99);
        assert!(engine.stop_recording(&stale_start).is_err());
        let mut stale_generation = expected.clone();
        stale_generation.generation = Some(
            RecordingGeneration::mint_with(|bytes| {
                bytes.fill(0x56);
                Ok(())
            })
            .unwrap(),
        );
        assert!(engine.stop_recording(&stale_generation).is_err());
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Recording
        );
        {
            let mut rows = engine.recordings.lock().unwrap();
            rows.push(row.clone());
        }
        assert!(engine.stop_recording(&expected).is_err());
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        engine.recordings.lock().unwrap().pop();
        let worker = claim_current_worker(&engine, &row.id).unwrap();
        let prior = worker.stop_flag.clone();
        let stopped = engine.stop_recording(&expected).unwrap();
        assert_eq!(stopped.status, RecordingStatus::Completed);
        assert!(prior.is_cancelled());
        assert!(claim_current_worker(&engine, &row.id).is_none());
        assert!(engine.stop_recording(&expected).is_err());
        assert!(engine
            .finish_worker(
                &CaptureWorkerOwner::from(&row),
                &prior,
                PendingFinish {
                    expected_owner: None,
                    observed_at: 123,
                    kind: FinishKind::Manual,
                    error: None,
                    programme_covered: false,
                }
            )
            .unwrap()
            .is_none());
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        {
            let mut rows = engine.recordings.lock().unwrap();
            rows[0].status = RecordingStatus::Recording;
            rows[0].created_at += 1;
        }
        let fresh = claim_current_worker(&engine, &row.id).unwrap();
        assert!(engine
            .finish_worker(
                &CaptureWorkerOwner::from(&row),
                &prior,
                PendingFinish {
                    expected_owner: None,
                    observed_at: 124,
                    kind: FinishKind::Manual,
                    error: None,
                    programme_covered: false,
                }
            )
            .unwrap()
            .is_none());
        assert!(engine.stop_recording(&expected).is_err());
        assert!(!fresh.stop_flag.is_cancelled());
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
    }

    #[test]
    fn stale_worker_append_and_failure_cannot_mutate_a_reused_capture() {
        let temp = TempDir::new("exact-worker-append");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let original = engine
            .start_live_hls_recording(
                "channel".into(),
                "Authored".into(),
                None,
                None,
                "Authored".into(),
                None,
                Some(120),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        let original_owner = CaptureWorkerOwner::from(&original);
        let old_lease = engine.claim_capture(&original_owner).unwrap();
        // Retire the worker as Stop would, then model a same-ID replacement whose
        // schedule and media path are unchanged but whose lineage is new.
        {
            let mut rows = engine.recordings.lock().unwrap();
            engine.signal_stop_capture(&original.id);
            rows[0].generation = Some(
                RecordingGeneration::mint_with(|bytes| {
                    bytes.fill(0x12);
                    Ok(())
                })
                .unwrap(),
            );
        }
        let replacement = engine.get_recordings()[0].clone();
        assert_eq!(original.id, replacement.id);
        assert_eq!(original.created_at, replacement.created_at);
        assert_eq!(original.file_path, replacement.file_path);
        assert_ne!(original.generation, replacement.generation);
        let fresh_owner = CaptureWorkerOwner::from(&replacement);
        assert!(engine.claim_capture(&original_owner).is_none());
        let fresh = engine.claim_capture(&fresh_owner).unwrap();
        let before = fs::read(replacement.file_path.as_ref().unwrap()).unwrap();
        let old = Some((&original_owner, &old_lease.stop_flag));
        assert!(!engine.store_capture_segment_guarded(
            &replacement.id,
            b"retired bytes",
            2.0,
            None,
            false,
            old
        ));
        engine.mark_recording_failed_guarded(&replacement.id, "retired failure", old);
        assert_eq!(
            fs::read(replacement.file_path.as_ref().unwrap()).unwrap(),
            before
        );
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Recording
        );
        let current = Some((&fresh_owner, &fresh.stop_flag));
        assert!(engine.store_capture_segment_guarded(
            &replacement.id,
            b"fresh media",
            2.0,
            None,
            false,
            current
        ));
        assert_eq!(engine.get_recordings()[0].duration_secs, 2);
        assert!(engine
            .save_worker_progress(&fresh_owner, &fresh.stop_flag)
            .unwrap());
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let committed = fs::read(&metadata).unwrap();
        let committed_rows: Vec<Recording> = serde_json::from_slice(&committed).unwrap();
        assert_eq!(committed_rows[0].created_at, replacement.created_at);
        assert_eq!(committed_rows[0].generation, replacement.generation);
        assert_eq!(committed_rows[0].duration_secs, 2);
        assert!(!engine
            .save_worker_progress(&original_owner, &old_lease.stop_flag)
            .unwrap());
        assert_eq!(fs::read(&metadata).unwrap(), committed);
        engine.mark_recording_failed_guarded(&replacement.id, "authored interruption", current);
        let saved = engine.get_recordings()[0].clone();
        assert_eq!(saved.status, RecordingStatus::Failed);
        assert_eq!(saved.duration_secs, 2);
        assert_eq!(
            saved.error_message.as_deref(),
            Some("authored interruption")
        );
        assert!(
            fs::read(replacement.file_path.as_ref().unwrap())
                .unwrap()
                .len()
                > before.len()
        );
    }

    #[test]
    fn pending_finish_refuses_same_schedule_with_replaced_generation() {
        let temp = TempDir::new("stale-pending-finish-generation");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = engine
            .start_manual_recording(
                "channel".into(),
                "Authored".into(),
                None,
                None,
                "Authored".into(),
                None,
                None,
            )
            .unwrap();
        engine
            .append_segment(&row.id, b"authored media", 2.0)
            .unwrap();
        let expected = RecordingStopOwner::from(&row);
        engine.pending_finishes.lock().unwrap().insert(
            row.id.clone(),
            PendingFinish {
                expected_owner: Some(expected),
                observed_at: now_secs(),
                kind: FinishKind::Manual,
                error: None,
                programme_covered: false,
            },
        );
        {
            let mut rows = engine.recordings.lock().unwrap();
            rows[0].generation = Some(
                RecordingGeneration::mint_with(|bytes| {
                    bytes.fill(0x34);
                    Ok(())
                })
                .unwrap(),
            );
        }
        let result = engine.finish_recording(&row.id);
        assert!(result.is_err());
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Recording
        );
    }

    #[test]
    fn worker_checkpoint_failure_preserves_exact_partial_and_retries_checked_terminal_commit() {
        let temp = TempDir::new("worker-checkpoint-failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = engine
            .start_live_hls_recording(
                "channel".into(),
                "Authored".into(),
                None,
                None,
                "Authored".into(),
                None,
                Some(120),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        let owner = CaptureWorkerOwner::from(&row);
        let lease = engine.claim_capture(&owner).unwrap();
        let current = Some((&owner, &lease.stop_flag));
        assert!(engine.store_capture_segment_guarded(
            &row.id,
            b"actual first segment",
            2.0,
            None,
            false,
            current
        ));
        assert!(engine
            .save_worker_progress(&owner, &lease.stop_flag)
            .unwrap());
        assert!(engine.store_capture_segment_guarded(
            &row.id,
            b"actual second segment",
            3.0,
            None,
            false,
            current
        ));
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let before = fs::read(&metadata).unwrap();
        let manifest = PathBuf::from(row.file_path.as_ref().unwrap());
        let original = fs::read(&manifest).unwrap();
        let obstruction = temp
            .path()
            .join("dvr")
            .join(format!("{RECORDINGS_FILE}.tmp"));
        fs::create_dir(&obstruction).unwrap();
        assert!(engine
            .save_worker_progress(&owner, &lease.stop_flag)
            .is_err());
        engine.mark_recording_failed_guarded(&row.id, "authored metadata refusal", current);
        assert!(lease.stop_flag.is_cancelled());
        assert_eq!(fs::read(&metadata).unwrap(), before);
        assert_eq!(fs::read(&manifest).unwrap(), original);
        assert_eq!(
            engine.recordings.lock().unwrap()[0].status,
            RecordingStatus::Recording
        );
        assert!(engine
            .pending_finishes
            .lock()
            .unwrap()
            .contains_key(&row.id));
        assert!(!engine.store_capture_segment_guarded(
            &row.id,
            b"retired worker segment",
            5.0,
            None,
            false,
            current
        ));
        let unresolved = engine.get_recordings()[0].clone();
        assert_eq!(unresolved.duration_secs, 0);
        assert_eq!(unresolved.finish_pending, Some(true));
        assert_eq!(
            serde_json::to_value(&unresolved).unwrap()["finishPending"],
            serde_json::json!(true)
        );
        assert!(unresolved
            .error_message
            .unwrap()
            .contains("finish could not be saved"));
        fs::remove_dir(&obstruction).unwrap();
        let final_row = engine.get_recordings()[0].clone();
        assert_eq!(final_row.status, RecordingStatus::Failed);
        assert_eq!(final_row.partial_reason, Some(PartialReason::Interrupted));
        assert_eq!(final_row.duration_secs, 5);
        assert_eq!(final_row.finish_pending, None);
        assert!(serde_json::to_value(&final_row)
            .unwrap()
            .get("finishPending")
            .is_none());
        assert!(final_row.has_partial_footage());
        assert_eq!(
            final_row.error_message.as_deref(),
            Some("authored metadata refusal")
        );
        let final_manifest = fs::read_to_string(&manifest).unwrap();
        assert!(final_manifest.contains("#EXT-X-ENDLIST"));
        assert_eq!(
            DvrEngine::saved_manifest_receipt(&manifest, &final_manifest),
            Some((final_row.file_size_bytes, 5))
        );
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
    }

    #[test]
    fn pending_finish_refuses_stale_mutations_and_preserves_original_retry_authority() {
        let temp = TempDir::new("pending-finish-native-mutation-fence");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
        let row = engine
            .start_live_hls_recording(
                "ch".into(),
                "Authored".into(),
                None,
                Some("programme".into()),
                "Authored".into(),
                None,
                Some(120),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        engine
            .append_segment(&row.id, b"preserve owned media", 2.0)
            .unwrap();
        let owner = {
            let rows = engine.recordings.lock().unwrap();
            RecordingStopOwner::from(&rows[0])
        };
        // A worker/deadline can reserve after a renderer has selected this
        // exact row, before its stale mutation arrives. Storage is healthy:
        // only pending admission, not an incidental write error, can refuse.
        let observed_at = row.start_time + 2;
        assert!(engine.reserve_finish(
            &row.id,
            PendingFinish {
                expected_owner: Some(owner.clone()),
                observed_at,
                kind: FinishKind::Interrupted,
                error: Some("authored interruption".into()),
                programme_covered: false,
            }
        ));
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let before = fs::read(&metadata).unwrap();
        let manifest = PathBuf::from(row.file_path.as_ref().unwrap());
        let original = fs::read(&manifest).unwrap();
        let segment = manifest.parent().unwrap().join("segment_0.ts");
        assert!(engine
            .stop_recording(&owner)
            .unwrap_err()
            .message
            .contains("not yet saved"));
        for delete_files in [false, true] {
            assert!(engine
                .delete_recording(&row.id, delete_files)
                .unwrap_err()
                .message
                .contains("not yet saved"));
        }
        assert!(engine
            .protect_recording(&row.id, true)
            .unwrap_err()
            .message
            .contains("not yet saved"));
        assert!(engine
            .start_live_hls_recording(
                "ch".into(),
                "Authored".into(),
                None,
                None,
                "Duplicate".into(),
                None,
                Some(120),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap_err()
            .message
            .contains("previous recording state"));
        for rule_id in [None, Some("renderer-rule-id".into())] {
            assert!(engine
                .schedule_recording_owned(
                    "ch".into(),
                    "Authored".into(),
                    None,
                    None,
                    "Later".into(),
                    None,
                    row.end_time + 60,
                    row.end_time + 120,
                    None,
                    None,
                    rule_id,
                    None,
                    true,
                )
                .unwrap_err()
                .message
                .contains("previous recording state"));
        }
        // Automatic evaluation may not misleadingly return a pending matching row.
        assert!(engine
            .schedule_recording(
                "ch".into(),
                "Authored".into(),
                None,
                Some("programme".into()),
                "Authored".into(),
                None,
                row.start_time,
                row.end_time,
                None,
                None,
                Some("rule".into()),
            )
            .unwrap_err()
            .message
            .contains("not yet saved"));
        assert_eq!(fs::read(&metadata).unwrap(), before);
        assert_eq!(fs::read(&manifest).unwrap(), original);
        assert_eq!(fs::read(&segment).unwrap(), b"preserve owned media");
        assert_eq!(engine.recordings.lock().unwrap().len(), 1);
        {
            let pending = engine.pending_finishes.lock().unwrap();
            assert_eq!(pending.len(), 1);
            let finish = pending.get(&row.id).unwrap();
            assert_eq!(finish.expected_owner.as_ref(), Some(&owner));
            assert_eq!(finish.observed_at, observed_at);
            assert!(matches!(finish.kind, FinishKind::Interrupted));
        }
        // Preserve distinct automatic future scheduling and unrelated manual scheduling.
        let future_start = row.end_time + 60;
        assert!(engine
            .schedule_recording(
                "ch".into(),
                "Authored".into(),
                None,
                Some("future".into()),
                "Future".into(),
                None,
                future_start,
                future_start + 60,
                None,
                None,
                Some("rule".into()),
            )
            .is_ok());
        assert!(engine
            .schedule_recording(
                "other".into(),
                "Other".into(),
                None,
                None,
                "Other".into(),
                None,
                future_start,
                future_start + 60,
                None,
                None,
                None,
            )
            .is_ok());
        // The original reservation, not the stale Stop, owns this terminal receipt.
        let finished = engine
            .get_recordings_checked()
            .unwrap()
            .into_iter()
            .find(|received| received.id == row.id)
            .unwrap();
        assert_eq!(finished.status, RecordingStatus::Failed);
        assert_eq!(finished.partial_reason, Some(PartialReason::Interrupted));
        assert_eq!(finished.duration_secs, 2);
        assert_eq!(finished.capture_ended_at, Some(observed_at));
        assert_eq!(
            finished.error_message.as_deref(),
            Some("authored interruption")
        );
        assert_eq!(finished.finish_pending, None);
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        assert_eq!(fs::read(&segment).unwrap(), b"preserve owned media");
        assert!(fs::read_to_string(&manifest)
            .unwrap()
            .contains("#EXT-X-ENDLIST"));
        assert!(engine.protect_recording(&row.id, true).is_ok());
    }

    #[test]
    fn stop_selected_before_first_segment_requires_fresh_capture_generation() {
        let temp = TempDir::new("first-segment-stop-race");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
        let start = now_secs() + 20;
        let planned = scheduled_finish_fixture(&engine, start, start + 120);
        let row = engine
            .get_recordings()
            .into_iter()
            .find(|r| r.id == planned.id)
            .unwrap();
        assert_eq!(row.status, RecordingStatus::Recording);
        assert!(row.capture_started_at.is_none());
        let selected = RecordingStopOwner::from(&row);
        let owner = CaptureWorkerOwner::from(&row);
        let lease = engine.claim_capture(&owner).unwrap();
        let current = Some((&owner, &lease.stop_flag));
        assert!(engine.store_capture_segment_guarded(
            &row.id,
            b"first saved segment",
            2.0,
            None,
            false,
            current
        ));
        assert!(engine.stop_recording(&selected).is_err());
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        assert!(!lease.stop_flag.is_cancelled());
        assert!(engine.store_capture_segment_guarded(
            &row.id,
            b"second saved segment",
            3.0,
            None,
            false,
            current
        ));
        let fresh = engine
            .get_recordings()
            .into_iter()
            .find(|r| r.id == row.id)
            .unwrap();
        assert!(fresh.capture_started_at.is_some());
        let stopped = engine
            .stop_recording(&RecordingStopOwner::from(&fresh))
            .unwrap();
        assert_eq!(stopped.partial_reason, Some(PartialReason::StoppedEarly));
        assert_eq!(stopped.duration_secs, 5);
        assert!(stopped.has_partial_footage());
        assert!(lease.stop_flag.is_cancelled());
    }

    #[test]
    fn exact_scheduled_worker_retains_current_partial_after_first_segment_sets_capture_start() {
        let temp = TempDir::new("exact-scheduled-worker");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
        let start = now_secs() + 20;
        let planned = scheduled_finish_fixture(&engine, start, start + 120);
        let scheduled = engine
            .get_recordings()
            .into_iter()
            .find(|r| r.id == planned.id)
            .unwrap();
        assert_eq!(scheduled.status, RecordingStatus::Recording);
        let owner = CaptureWorkerOwner::from(&scheduled);
        let lease = engine.claim_capture(&owner).unwrap();
        let current = Some((&owner, &lease.stop_flag));
        assert!(engine.store_capture_segment_guarded(
            &scheduled.id,
            b"first authored media",
            2.0,
            None,
            false,
            current
        ));
        assert!(engine.get_recordings()[0].capture_started_at.is_some());
        assert!(engine.store_capture_segment_guarded(
            &scheduled.id,
            b"second authored media",
            3.0,
            None,
            false,
            current
        ));
        engine.mark_recording_failed_guarded(
            &scheduled.id,
            "authored stream interruption",
            current,
        );
        let saved = engine
            .get_recordings()
            .into_iter()
            .find(|r| r.id == scheduled.id)
            .unwrap();
        assert_eq!(saved.status, RecordingStatus::Failed);
        assert_eq!(saved.duration_secs, 5);
        assert_eq!(saved.partial_reason, Some(PartialReason::Interrupted));
        assert!(saved.has_partial_footage());
        assert!(fs::read_to_string(saved.file_path.as_ref().unwrap())
            .unwrap()
            .contains("#EXT-X-ENDLIST"));
        assert!(lease.stop_flag.is_cancelled());
    }

    #[test]
    fn schedule_cancel_requires_unique_exact_expected_owner_and_current_scheduled_status() {
        let temp = TempDir::new("cancel-exact-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let scheduled = engine
            .schedule_recording(
                "source-a:channel".into(),
                "Authored".into(),
                None,
                Some("programme".into()),
                "Authored schedule".into(),
                None,
                1_900_000_000,
                1_900_003_600,
                Some(3),
                Some(7),
                None,
            )
            .unwrap();
        let expected = RecordingCancelOwner::from(&scheduled);
        let mut stale_generation = expected.clone();
        stale_generation.created_at += 1;
        let mut stale_padding = expected.clone();
        stale_padding.padding_end_mins += 1;
        let mut wrong_channel = expected.clone();
        wrong_channel.channel_id = "source-b:channel".into();
        for refused in [stale_generation, stale_padding, wrong_channel] {
            assert!(engine.cancel_recording(&refused).is_err());
            assert_eq!(
                engine.get_recordings()[0].status,
                RecordingStatus::Scheduled
            );
        }
        {
            let mut rows = engine.recordings.lock().unwrap_or_else(|p| p.into_inner());
            rows.push(scheduled.clone());
        }
        assert!(engine.cancel_recording(&expected).is_err());
        assert!(engine
            .get_recordings()
            .iter()
            .all(|r| r.status == RecordingStatus::Scheduled));
        {
            let mut rows = engine.recordings.lock().unwrap_or_else(|p| p.into_inner());
            rows.pop();
            rows[0].status = RecordingStatus::Recording;
        }
        assert!(engine.cancel_recording(&expected).is_err());
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Recording
        );
        {
            let mut rows = engine.recordings.lock().unwrap_or_else(|p| p.into_inner());
            rows[0].status = RecordingStatus::Completed;
        }
        assert!(engine.cancel_recording(&expected).is_err());
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Completed
        );
        {
            let mut rows = engine.recordings.lock().unwrap_or_else(|p| p.into_inner());
            rows[0].status = RecordingStatus::Scheduled;
        }
        let ack = engine.cancel_recording(&expected).unwrap();
        assert_eq!(ack.status, RecordingStatus::Cancelled);
        assert_eq!(RecordingCancelOwner::from(&ack), expected);
        assert!(engine.cancel_recording(&expected).is_err());
        assert_eq!(
            engine.get_recordings()[0].status,
            RecordingStatus::Cancelled
        );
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
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let before = fs::read(&metadata).unwrap();
        let obstruction = temp
            .path()
            .join("dvr")
            .join(format!("{RECORDINGS_FILE}.tmp"));
        fs::create_dir(&obstruction).unwrap();

        assert!(stop_current(&engine, &recording.id).is_err());

        let current = engine.get_recordings().remove(0);
        assert_eq!(current.status, RecordingStatus::Recording);
        assert_eq!(fs::read_to_string(&playlist).unwrap(), original_playlist);
        assert_eq!(
            engine.get_recordings()[0].file_size_bytes,
            recording.file_size_bytes
        );
        assert_eq!(fs::read(&metadata).unwrap(), before);
        fs::remove_dir(&obstruction).unwrap();
        assert!(stop_current(&engine, &recording.id).is_err());
        let done = engine.get_recordings_checked().unwrap().remove(0);
        assert_eq!(done.status, RecordingStatus::Completed);
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        let finalized = fs::read_to_string(&playlist).unwrap();
        assert!(finalized.contains("#EXT-X-ENDLIST"));
        let actual = finalized.len() as u64
            + finalized
                .lines()
                .filter(|line| line.starts_with("segment_"))
                .map(|name| {
                    fs::metadata(playlist.parent().unwrap().join(name))
                        .unwrap()
                        .len()
                })
                .sum::<u64>();
        assert_eq!(done.file_size_bytes, actual);
        assert_eq!(
            DvrEngine::new(Some(temp.path().to_path_buf())).get_recordings()[0].file_size_bytes,
            actual
        );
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

        assert!(engine
            .cancel_recording(&RecordingCancelOwner::from(&scheduled))
            .is_err());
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
        let finalized = fs::read_to_string(&playlist).unwrap();
        assert!(finalized.contains("#EXT-X-ENDLIST"));
        assert!(finalized.contains("#EXTINF:10.490,"));
        assert!(finalized.as_bytes().starts_with(&saved));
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
            let finalized = fs::read(&playlist).unwrap();
            assert!(finalized.starts_with(&previous));
            assert!(finalized.ends_with(b"#EXT-X-ENDLIST\n"));
            assert_eq!(fs::read(first_segment).unwrap(), previous_media);
            assert!(failed.has_partial_footage());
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
        let pending = engine.get_recordings().remove(0);
        assert_eq!(pending.status, RecordingStatus::Failed);
        assert_eq!(pending.duration_secs, 0);
        assert!(pending
            .error_message
            .as_deref()
            .unwrap()
            .contains("finish could not be saved"));
        assert_eq!(
            engine.recordings.lock().unwrap()[0].status,
            RecordingStatus::Recording
        );
        assert!(engine
            .pending_finishes
            .lock()
            .unwrap()
            .contains_key(&rec.id));
        assert_eq!(pending.file_size_bytes, rec.file_size_bytes);
        assert_eq!(fs::read(media_dir.join("segment_0.ts")).unwrap(), first);
        assert_eq!(fs::read(&playlist).unwrap(), manifest);
        assert!(!media_dir.join("segment_3.ts").exists());
        fs::remove_dir(media_dir.join("playlist.m3u8.tmp")).unwrap();
        let failed = engine.get_recordings().remove(0);
        assert_eq!(failed.status, RecordingStatus::Failed);
        assert!(failed
            .error_message
            .as_deref()
            .unwrap()
            .contains("DVR storage"));
        assert!(failed.has_partial_footage());
        assert!(fs::read(&playlist).unwrap().ends_with(b"#EXT-X-ENDLIST\n"));
        let restarted = DvrEngine::new(Some(temp.path().to_path_buf()))
            .get_recordings()
            .remove(0);
        assert_eq!(restarted.status, RecordingStatus::Failed);
        assert_eq!(restarted.duration_secs, failed.duration_secs);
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

        assert!(stop_current(&engine, &rec.id).is_err());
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

    #[cfg(any(unix, windows))]
    #[test]
    fn series_retention_never_acknowledges_an_unfinished_cleanup() {
        let temp = TempDir::new("series-retention-pending");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rule = SeriesRule {
            id: "rule".into(),
            title: "Show".into(),
            channel_id: None,
            record_type: "all_episodes".into(),
            padding_start_mins: 0,
            padding_end_mins: 0,
            retention_days: None,
            keep_max_episodes: Some(1),
            is_active: true,
            created_at: 1,
        };
        {
            let mut rows = engine.recordings.lock().unwrap();
            for i in 0..2 {
                let mut row =
                    owned_cleanup_fixture(&engine, &format!("episode-{i}"), "Episode", 60 + i);
                row.series_rule_id = Some(rule.id.clone());
                rows.push(row);
            }
        }
        engine.save_recordings_internal().unwrap();
        *engine.cleanup_fault.lock().unwrap() = Some(CleanupFault::AfterIntent);
        assert!(engine
            .prune_active_series_retention(std::slice::from_ref(&rule))
            .is_err());
        assert!(engine
            .get_recordings()
            .iter()
            .any(|row| row.cleanup_intent.is_some()));
        engine.save_rule(rule.clone()).unwrap();
        let unavailable_sources = crate::sources::Store::new(None);
        let receipt =
            engine.evaluate_series_rules_with_recording_sources(Vec::new(), &unavailable_sources);
        assert!(receipt.retention_pending);
        assert!(!receipt.retention_changed);
        assert!(engine
            .get_recordings()
            .iter()
            .any(|row| row.cleanup_intent.is_some()));
        *engine.cleanup_fault.lock().unwrap() = Some(CleanupFault::AfterIntent);
        assert!(engine
            .prune_active_series_retention(std::slice::from_ref(&rule))
            .is_err());
        assert!(engine
            .get_recordings()
            .iter()
            .any(|row| row.cleanup_intent.is_some()));
        engine.prune_active_series_retention(&[rule]).unwrap();
        let rows = engine.get_recordings();
        assert_eq!(rows.len(), 1);
        assert!(rows.iter().all(|row| row.cleanup_intent.is_none()));
    }

    #[test]
    fn series_prune_persistence_failure_keeps_recordings_and_media() {
        let temp = TempDir::new("series_prune_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut paths = Vec::new();
        {
            let mut recordings = engine.recordings.lock().unwrap();
            for index in 0..3 {
                let mut row = owned_cleanup_fixture(
                    &engine,
                    &format!("episode-{index}"),
                    "Episode",
                    index + 60,
                );
                row.series_rule_id = Some("rule".into());
                paths.push(PathBuf::from(row.file_path.as_deref().unwrap()));
                recordings.push(row);
            }
        }
        engine.save_recordings_internal().unwrap();
        fs::create_dir(
            temp.path()
                .join("dvr")
                .join(format!("{RECORDINGS_FILE}.tmp")),
        )
        .unwrap();

        assert!(engine
            .prune_series_rule_episodes_impl("rule", 1, true)
            .is_err());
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
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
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
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let before = fs::read(&metadata).unwrap();
        let obstruction = temp
            .path()
            .join("dvr")
            .join(format!("{RECORDINGS_FILE}.tmp"));
        fs::create_dir(&obstruction).unwrap();

        assert!(engine.tick(recording.end_time).is_err());
        let pending = engine.get_recordings()[0].clone();
        assert_eq!(pending.status, RecordingStatus::Failed);
        assert_eq!(pending.duration_secs, 0);
        assert!(pending
            .error_message
            .as_deref()
            .unwrap()
            .contains("finish could not be saved"));
        assert_eq!(
            engine.recordings.lock().unwrap()[0].status,
            RecordingStatus::Recording
        );
        assert_eq!(fs::read_to_string(&playlist).unwrap(), original_playlist);
        assert_eq!(
            engine.get_recordings()[0].file_size_bytes,
            recording.file_size_bytes
        );
        assert_eq!(fs::read(&metadata).unwrap(), before);
        fs::remove_dir(&obstruction).unwrap();
        let done = {
            engine.tick(recording.end_time).unwrap();
            engine.get_recordings().remove(0)
        };
        assert_eq!(done.status, RecordingStatus::Completed);
        assert_eq!(done.duration_secs, 18);
        let finalized = fs::read_to_string(&playlist).unwrap();
        assert!(finalized.contains("#EXT-X-ENDLIST"));
        let actual = finalized.len() as u64
            + finalized
                .lines()
                .filter(|line| line.starts_with("segment_"))
                .map(|name| {
                    fs::metadata(playlist.parent().unwrap().join(name))
                        .unwrap()
                        .len()
                })
                .sum::<u64>();
        assert_eq!(done.file_size_bytes, actual);
        assert_eq!(
            DvrEngine::new(Some(temp.path().to_path_buf())).get_recordings()[0].file_size_bytes,
            actual
        );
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
        assert_eq!(completed.status, RecordingStatus::Failed);
        assert_eq!(completed.partial_reason, Some(PartialReason::Interrupted));
        assert_eq!(
            (completed.start_time, completed.end_time),
            (padded.start_time, padded.end_time)
        );
        assert_eq!(completed.duration_secs, 6);
    }

    #[test]
    fn capture_cancellation_drops_held_upstream_and_deadline_does_not_start_new_work() {
        crate::fetch::test_support::run(async {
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
        let lease = claim_current_worker(&engine, &rec.id).unwrap();
        let playlist = PathBuf::from(rec.file_path.as_ref().unwrap());
        let folder = playlist.parent().unwrap();
        let existing = fs::read(folder.join("segment_0.ts")).unwrap();

        crate::fetch::test_support::run(async {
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
                let stopped = stop_current(&engine, &rec.id).unwrap();
                let _ = release.send(b"late segment".as_slice());
                stopped
            });
            assert_eq!(late, None);
            assert_eq!(stopped.status, RecordingStatus::Completed);
            assert_eq!(stopped.duration_secs, 18);
        });
        assert_eq!(fs::read(folder.join("segment_0.ts")).unwrap(), existing);
        assert!(!folder.join("segment_3.ts").exists());
        assert!(fs::read_to_string(playlist)
            .unwrap()
            .contains("#EXT-X-ENDLIST"));
    }

    // This explicit operator uses actual authored HLS; it never runs in the
    // ordinary unit suite. A finite source is deliberately delivered at a
    // pace that crosses one schedule window but not the other.
    #[test]
    #[ignore = "requires disposable authored HLS fixture via KINORA_075_AUTHORED_HLS"]
    fn authored_paced_and_preprogramme_eof_preserve_native_programme_window() {
        use crate::fetch::test_support::{http, http_bytes, run, server};
        // Explicit-only operator evidence: export the actual served response
        // bodies, never source fixtures or media read independently of serve().
        let evidence_dir = std::env::var_os("KINORA_075_AUTHORED_OUTPUT").map(PathBuf::from);
        if let Some(dir) = &evidence_dir {
            assert!(
                dir.is_dir(),
                "operator must provide an existing empty output directory"
            );
        }
        fn evidence_file(path: &Path, bytes: &[u8]) {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
                .unwrap();
            file.write_all(bytes).unwrap();
        }
        let root = PathBuf::from(
            std::env::var_os("KINORA_075_AUTHORED_HLS").expect("authored HLS folder"),
        )
        .join("a");
        let playlist = fs::read(root.join("playlist.m3u8")).unwrap();
        let text = std::str::from_utf8(&playlist).unwrap();
        assert!(text.contains("#EXT-X-ENDLIST"));
        let mut assets = HashMap::new();
        let mut names = Vec::new();
        for name in text
            .lines()
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
        {
            assert!(name.starts_with("segment_") && name.ends_with(".ts"));
            assert!(name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'.'));
            let bytes = fs::read(root.join(name)).unwrap();
            assert!(bytes.len() >= 188 && bytes[0] == 0x47);
            names.push(name.to_owned());
            assets.insert(name.to_owned(), bytes);
        }
        assert!(
            names.len() >= 3 && names.len() <= 10,
            "bounded paced test needs 3–10 authored segments"
        );
        let timeline_start = now_secs();
        let mut next_ms = timeline_start * 1000;
        let mut stamped = String::new();
        for line in text.lines() {
            if let Some(value) = line.strip_prefix("#EXTINF:") {
                let date = time::OffsetDateTime::from_unix_timestamp_nanos(
                    i128::from(next_ms) * 1_000_000,
                )
                .unwrap();
                let tag = format!(
                    "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
                    date.year(),
                    u8::from(date.month()),
                    date.day(),
                    date.hour(),
                    date.minute(),
                    date.second(),
                    date.millisecond(),
                );
                stamped.push_str(&format!("#EXT-X-PROGRAM-DATE-TIME:{tag}\n"));
                next_ms += exact_hls_duration_ms(value.split_once(',').unwrap().0)
                    .expect("authored fixture EXTINF has exact millisecond duration");
            }
            stamped.push_str(line);
            stamped.push('\n');
        }
        assets.insert("playlist.m3u8".into(), stamped.into_bytes());
        let assets = Arc::new(assets);
        let fixture_http = assets.clone();
        let (port, _hits) = server(move |request, _, _| {
            let Some((family, name)) = request.trim_start_matches('/').split_once('/') else {
                return http("404 Not Found", "", "not a fixture");
            };
            if !matches!(family, "paced" | "paced-retention" | "early") {
                return http("404 Not Found", "", "not a fixture");
            }
            let Some(bytes) = fixture_http.get(name) else {
                return http("404 Not Found", "", "not a fixture");
            };
            if matches!(family, "paced" | "paced-retention") && name.ends_with(".ts") {
                std::thread::sleep(Duration::from_secs(2));
            }
            http_bytes(
                "200 OK",
                if name.ends_with(".ts") {
                    "Content-Type: video/mp2t\n"
                } else {
                    "Content-Type: application/vnd.apple.mpegurl\n"
                },
                bytes,
            )
        });
        let temp = TempDir::new("paced-native-timed-eof");
        let mut engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        engine.fixture_loopback = true;
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
        let before = timeline_start;
        let schedule = |name: &str, start, end| {
            let row = engine
                .schedule_recording(
                    name.into(),
                    name.into(),
                    None,
                    None,
                    name.into(),
                    None,
                    start,
                    end,
                    Some(1),
                    Some(1),
                    None,
                )
                .unwrap();
            engine.register_scheduled_stream_url(
                &row.id,
                format!("http://127.0.0.1:{port}/{name}/playlist.m3u8"),
            );
            row
        };
        // The first authored segment is intentionally delayed by two seconds.
        // Keep the two-second planned window on the final authored segment,
        // while leaving four seconds for the paced first segment to be stored
        // before the window opens.
        let paced = schedule("paced", before + 6, before + 8);
        let paced_retention = schedule("paced-retention", before + 6, before + 8);
        let early = schedule("early", before + 30, before + 35);
        run(async {
            engine.tick(now_secs()).unwrap();
            tokio::time::timeout(Duration::from_secs(35), async {
                loop {
                    let rows = engine.get_recordings();
                    if rows.iter().all(|row| {
                        matches!(
                            row.status,
                            RecordingStatus::Completed | RecordingStatus::Failed
                        )
                    }) && engine.active_captures.lock().unwrap().is_empty()
                    {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            })
            .await
            .expect("native timed capture reached terminal state and retired workers");
            let rows = engine.get_recordings();
            for planned in [&paced, &paced_retention, &early] {
                let actual = rows.iter().find(|r| r.id == planned.id).unwrap();
                assert_eq!(
                    (actual.start_time, actual.end_time),
                    (planned.start_time, planned.end_time)
                );
                assert!(actual.capture_started_at.is_some());
                let case = if planned.id == paced.id {
                    "paced"
                } else if planned.id == paced_retention.id {
                    "paced-retention"
                } else {
                    "early"
                };
                if case != "early" {
                    assert!(
                        actual.capture_started_at.unwrap() <= planned.start_time,
                        "paced capture must begin before the planned programme window"
                    );
                    assert_eq!(actual.status, RecordingStatus::Completed);
                    assert_eq!(actual.partial_reason, None);
                    assert!(actual.capture_ended_at.unwrap() >= planned.end_time);
                } else {
                    assert_eq!(actual.status, RecordingStatus::Failed);
                    assert_eq!(actual.partial_reason, Some(PartialReason::SourceEndedEarly));
                    assert!(actual.capture_ended_at.unwrap() < planned.start_time);
                }
                let prefix = format!("/dvr/{}/", actual.id);
                let manifest = engine
                    .serve("GET", &format!("{prefix}playlist.m3u8"), None, &[])
                    .await;
                assert_eq!(manifest.status, 200);
                let manifest_mime = manifest
                    .headers
                    .iter()
                    .find(|(key, _)| key.eq_ignore_ascii_case("content-type"))
                    .map(|(_, value)| value.as_str());
                assert_eq!(manifest_mime, Some("application/vnd.apple.mpegurl"));
                let manifest_text = std::str::from_utf8(&manifest.body).unwrap();
                assert!(manifest_text.contains("#EXT-X-ENDLIST"));
                let case_dir = evidence_dir.as_ref().map(|dir| {
                    let target = dir.join(case);
                    fs::create_dir(&target).unwrap();
                    evidence_file(&target.join("playlist.m3u8"), &manifest.body);
                    target
                });
                let saved: Vec<_> = manifest_text
                    .lines()
                    .filter(|line| line.starts_with("segment_"))
                    .collect();
                assert_eq!(saved.len(), names.len());
                let mut total = manifest.body.len() as u64;
                let mut segment_receipts = Vec::new();
                for (saved_name, source_name) in saved.iter().zip(&names) {
                    assert!(
                        saved_name
                            .strip_prefix("segment_")
                            .and_then(|name| name.strip_suffix(".ts"))
                            .is_some_and(|digits| !digits.is_empty()
                                && digits.bytes().all(|b| b.is_ascii_digit())),
                        "saved segment must be a safe exact leaf filename"
                    );
                    let reply = engine
                        .serve("GET", &format!("{prefix}{saved_name}"), None, &[])
                        .await;
                    assert_eq!(reply.status, 200);
                    assert_eq!(&reply.body, &assets[source_name]);
                    let segment_mime = reply
                        .headers
                        .iter()
                        .find(|(key, _)| key.eq_ignore_ascii_case("content-type"))
                        .map(|(_, value)| value.as_str());
                    assert_eq!(segment_mime, Some("video/mp2t"));
                    total += reply.body.len() as u64;
                    if let Some(dir) = &case_dir {
                        evidence_file(&dir.join(saved_name), &reply.body);
                    }
                    segment_receipts.push(serde_json::json!({
                        "sourceName": source_name,
                        "savedName": saved_name,
                        "status": reply.status,
                        "mime": segment_mime,
                        "bytes": reply.body.len(),
                    }));
                }
                assert_eq!(actual.file_size_bytes, total);
                if case == "early" {
                    assert!(
                        engine
                            .protect_recording(&actual.id, true)
                            .unwrap()
                            .is_protected
                    );
                    let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
                    assert!(
                        cold.get_recordings()
                            .iter()
                            .find(|r| r.id == actual.id)
                            .unwrap()
                            .is_protected
                    );
                    drop(cold);
                    assert!(
                        !engine
                            .protect_recording(&actual.id, false)
                            .unwrap()
                            .is_protected
                    );
                    let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
                    assert!(
                        !cold
                            .get_recordings()
                            .iter()
                            .find(|r| r.id == actual.id)
                            .unwrap()
                            .is_protected
                    );
                    assert_eq!(
                        engine
                            .serve("GET", &format!("{prefix}playlist.m3u8"), None, &[])
                            .await
                            .body,
                        manifest.body
                    );
                }
                if let Some(dir) = &case_dir {
                    let receipt = serde_json::json!({
                        "case": case,
                        "timelineStart": timeline_start,
                        "planned": {
                            "id": &planned.id, "startTime": planned.start_time, "endTime": planned.end_time,
                        },
                        "actual": {
                            "id": &actual.id, "startTime": actual.start_time, "endTime": actual.end_time,
                            "captureStartedAt": actual.capture_started_at,
                            "captureEndedAt": actual.capture_ended_at,
                            "status": actual.status, "partialReason": actual.partial_reason,
                            "scheduledCapture": actual.scheduled_capture,
                            "durationSecs": actual.duration_secs, "fileSizeBytes": actual.file_size_bytes,
                        },
                        "manifest": {
                            "status": manifest.status, "mime": manifest_mime, "bytes": manifest.body.len(),
                        },
                        "segments": segment_receipts,
                    });
                    evidence_file(
                        &dir.join("receipt.json"),
                        &serde_json::to_vec_pretty(&receipt).unwrap(),
                    );
                }
            }
            // Positive automatic cleanup is a separate completed-media case.
            // Both candidates were genuinely captured and proven to cover their
            // programmes above; the early partial must remain playable.
            let paced_row = rows.iter().find(|r| r.id == paced.id).unwrap();
            let retention_row = rows.iter().find(|r| r.id == paced_retention.id).unwrap();
            let early_row = rows.iter().find(|r| r.id == early.id).unwrap();
            assert!(
                paced_row.is_expiry_or_quota_eligible()
                    && retention_row.is_expiry_or_quota_eligible()
            );
            assert!(!early_row.is_expiry_or_quota_eligible());
            let path = |row: &Recording| PathBuf::from(row.file_path.as_deref().unwrap());
            let paced_path = path(paced_row);
            let retention_path = path(retention_row);
            let absent = |path: &Path| matches!(fs::symlink_metadata(path),Err(error) if error.kind()==std::io::ErrorKind::NotFound);
            let early_prefix = format!("/dvr/{}/", early.id);
            let early_manifest = engine
                .serve("GET", &format!("{early_prefix}playlist.m3u8"), None, &[])
                .await;
            assert_eq!(early_manifest.status, 200);
            let early_segments = std::str::from_utf8(&early_manifest.body)
                .unwrap()
                .lines()
                .filter(|line| line.starts_with("segment_"))
                .map(str::to_owned)
                .collect::<Vec<_>>();
            assert_eq!(early_segments.len(), names.len());
            engine.protect_recording(&paced_retention.id, true).unwrap();
            let mut cleanup_cfg = engine.get_config();
            let total = engine.get_storage_info().used_by_recordings_bytes;
            assert_eq!(
                engine
                    .verified_cleanup_total(&engine.recordings.lock().unwrap())
                    .unwrap(),
                total
            );
            assert!(paced_row.file_size_bytes > 0 && total > paced_row.file_size_bytes);
            cleanup_cfg.max_storage_bytes = total - paced_row.file_size_bytes;
            engine.save_config(cleanup_cfg.clone()).unwrap();
            assert_eq!(engine.check_storage_and_cleanup().unwrap(), 1);
            assert_eq!(
                engine.get_storage_info().used_by_recordings_bytes,
                cleanup_cfg.max_storage_bytes
            );
            let verified_after_quota = engine
                .verified_cleanup_total(&engine.recordings.lock().unwrap())
                .unwrap();
            assert_eq!(verified_after_quota, cleanup_cfg.max_storage_bytes);
            assert!(absent(&paced_path) && absent(paced_path.parent().unwrap()));
            assert!(retention_path.is_file());
            assert!(!engine.get_recordings().iter().any(|r| r.id == paced.id));
            assert!(engine
                .get_recordings()
                .iter()
                .any(|r| r.id == paced_retention.id && r.is_protected));
            assert_eq!(
                engine
                    .serve(
                        "GET",
                        &format!("/dvr/{}/playlist.m3u8", paced.id),
                        None,
                        &[]
                    )
                    .await
                    .status,
                404
            );
            let after_quota = engine.get_recordings().len();
            assert_eq!(after_quota, 2);
            let retention_manifest = engine
                .serve(
                    "GET",
                    &format!("/dvr/{}/playlist.m3u8", paced_retention.id),
                    None,
                    &[],
                )
                .await;
            assert_eq!(retention_manifest.status, 200);
            assert_eq!(retention_manifest.body, fs::read(&retention_path).unwrap());
            let retention_segments = std::str::from_utf8(&retention_manifest.body)
                .unwrap()
                .lines()
                .filter(|line| line.starts_with("segment_"))
                .collect::<Vec<_>>();
            assert_eq!(retention_segments.len(), names.len());
            for (saved_name, source_name) in retention_segments.iter().zip(&names) {
                let response = engine
                    .serve(
                        "GET",
                        &format!("/dvr/{}/{saved_name}", paced_retention.id),
                        None,
                        &[],
                    )
                    .await;
                assert_eq!(response.status, 200);
                assert_eq!(&response.body, &assets[source_name]);
            }

            // Retention is independent of quota. Shift only the other completed
            // fixture's durable whole timeline by two days; no media is changed.
            cleanup_cfg.max_storage_bytes = 0;
            cleanup_cfg.auto_delete_unprotected = true;
            cleanup_cfg.retention_days = 1;
            engine.save_config(cleanup_cfg).unwrap();
            engine
                .protect_recording(&paced_retention.id, false)
                .unwrap();
            {
                let mut rows = engine.recordings.lock().unwrap();
                let aged = rows
                    .iter_mut()
                    .find(|r| r.id == paced_retention.id)
                    .unwrap();
                let age = 2 * 86_400;
                aged.start_time -= age;
                aged.end_time -= age;
                aged.created_at -= age;
                aged.capture_started_at = aged.capture_started_at.map(|time| time - age);
                aged.capture_ended_at = aged.capture_ended_at.map(|time| time - age);
                assert!(now_secs() - aged.capture_ended_at.unwrap() >= 86_400);
                assert_eq!(aged.status, RecordingStatus::Completed);
                DvrEngine::atomic_write_json(engine.dir.as_ref().unwrap(), RECORDINGS_FILE, &*rows)
                    .unwrap();
            }
            assert_eq!(engine.check_storage_and_cleanup().unwrap(), 1);
            assert!(absent(&retention_path) && absent(retention_path.parent().unwrap()));
            assert_eq!(
                engine
                    .serve(
                        "GET",
                        &format!("/dvr/{}/playlist.m3u8", paced_retention.id),
                        None,
                        &[]
                    )
                    .await
                    .status,
                404
            );
            assert_eq!(
                engine.get_storage_info().used_by_recordings_bytes,
                early_row.file_size_bytes
            );
            let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
            let kept = cold.get_recordings();
            assert_eq!(kept.len(), 1);
            assert_eq!(kept[0].id, early.id);
            assert_eq!(
                kept[0].partial_reason,
                Some(PartialReason::SourceEndedEarly)
            );
            assert!(!kept[0].is_protected);
            for deleted in [&paced, &paced_retention] {
                assert_eq!(
                    cold.serve(
                        "GET",
                        &format!("/dvr/{}/playlist.m3u8", deleted.id),
                        None,
                        &[]
                    )
                    .await
                    .status,
                    404
                );
            }
            assert!(absent(&paced_path) && absent(paced_path.parent().unwrap()));
            assert!(absent(&retention_path) && absent(retention_path.parent().unwrap()));
            let cold_manifest = cold
                .serve("GET", &format!("{early_prefix}playlist.m3u8"), None, &[])
                .await;
            assert_eq!(cold_manifest.status, 200);
            assert_eq!(cold_manifest.body, early_manifest.body);
            for (saved_name, source_name) in early_segments.iter().zip(&names) {
                let response = cold
                    .serve("GET", &format!("{early_prefix}{saved_name}"), None, &[])
                    .await;
                assert_eq!(response.status, 200);
                assert_eq!(&response.body, &assets[source_name]);
            }
            assert_eq!(
                cold.get_storage_info().used_by_recordings_bytes,
                early_row.file_size_bytes
            );
            let verified_retained = cold
                .verified_cleanup_total(&cold.recordings.lock().unwrap())
                .unwrap();
            assert_eq!(verified_retained, early_row.file_size_bytes);
            if let Some(dir) = &evidence_dir {
                let receipt = serde_json::json!({"kind":"native-completed-quota-and-retention","quotaDeleted":paced.id,
                    "retentionDeleted":paced_retention.id,"retainedTypedPartial":early.id,"quotaDeletedCount":1,"retentionDeletedCount":1,
                    "rowsAfterQuota":after_quota,"rowsAfterColdRetention":kept.len(),"beforeBytes":total,
                    "retainedBytes":early_row.file_size_bytes,"verifiedAfterQuotaBytes":verified_after_quota,"verifiedRetainedBytes":verified_retained,"coldServedBytesExact":true,"protectedCompletedBytesExactAfterQuota":true,
                    "exactDeletedPathsAndParentNotFound":true,"coldDeletedServeRefused":true,"authoredRetentionAgeDays":2});
                evidence_file(
                    &dir.join("cleanup-receipt.json"),
                    &serde_json::to_vec_pretty(&receipt).unwrap(),
                );
            }
        });
    }

    fn scheduled_finish_fixture(engine: &DvrEngine, start: i64, end: i64) -> Recording {
        let rec = engine
            .schedule_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Timed Programme".into(),
                None,
                start,
                end,
                Some(1),
                Some(1),
                None,
            )
            .unwrap();
        engine.register_scheduled_stream_url(&rec.id, "https://example.com/live.m3u8".into());
        engine.tick(start - 5).unwrap();
        rec
    }

    #[test]
    fn scheduled_source_eof_before_programme_retains_window_and_exact_retry_receipt() {
        let temp = TempDir::new("scheduled-early-eof");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
        let start = now_secs() + 20;
        let scheduled = scheduled_finish_fixture(&engine, start, start + 10);
        assert!(engine.store_capture_segment(&scheduled.id, b"fixture media", 6.0, None, false));
        let active = engine.get_recordings().remove(0);
        assert!(active.capture_started_at.is_some_and(|time| time <= start));
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let before = fs::read(&metadata).unwrap();
        let manifest = PathBuf::from(active.file_path.as_ref().unwrap());
        let pre_finish = fs::read(&manifest).unwrap();
        let obstruction = temp
            .path()
            .join("dvr")
            .join(format!("{RECORDINGS_FILE}.tmp"));
        fs::create_dir(&obstruction).unwrap();
        let observed = start - 1;
        assert!(engine.reserve_finish(
            &scheduled.id,
            PendingFinish {
                expected_owner: None,
                observed_at: observed,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false,
            }
        ));
        assert!(engine.finish_recording(&scheduled.id).is_err());
        assert!(engine.get_storage_info_checked().is_err());
        assert_eq!(fs::read(&manifest).unwrap(), pre_finish);
        assert_eq!(fs::read(&metadata).unwrap(), before);
        assert!(engine
            .append_segment(&scheduled.id, b"late media", 1.0)
            .is_err());
        // A second observer, even one after the programme end, cannot rewrite the receipt.
        assert!(engine.reserve_finish(
            &scheduled.id,
            PendingFinish {
                expected_owner: None,
                observed_at: scheduled.end_time + 5,
                kind: FinishKind::Deadline,
                error: None,
                programme_covered: false,
            }
        ));
        fs::remove_dir(&obstruction).unwrap();
        let done = engine.get_recordings().remove(0);
        assert_eq!(done.status, RecordingStatus::Failed);
        assert_eq!(done.partial_reason, Some(PartialReason::SourceEndedEarly));
        assert_eq!(
            (done.start_time, done.end_time),
            (scheduled.start_time, scheduled.end_time)
        );
        assert_eq!(done.capture_ended_at, Some(observed));
        assert_eq!(done.duration_secs, 6);
        let finite = fs::read(&manifest).unwrap();
        assert!(finite.ends_with(b"#EXT-X-ENDLIST\n"));
        assert_eq!(
            done.file_size_bytes,
            finite.len() as u64 + b"fixture media".len() as u64
        );
        assert!(engine.pending_finishes.lock().unwrap().is_empty());
        drop(engine);
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()))
            .get_recordings()
            .remove(0);
        assert_eq!(cold.partial_reason, done.partial_reason);
        assert_eq!(cold.capture_ended_at, done.capture_ended_at);
        assert_eq!(
            (cold.start_time, cold.end_time),
            (done.start_time, done.end_time)
        );
    }

    #[test]
    fn typed_failed_scheduled_partial_is_retained_under_automatic_storage_quota() {
        let temp = TempDir::new("scheduled-typed-partial-quota");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();

        let start = now_secs() + 20;
        let scheduled = scheduled_finish_fixture(&engine, start, start + 10);
        let payload = b"saved quota-test media";
        assert!(engine.store_capture_segment(&scheduled.id, payload, 6.0, None, false));
        assert!(engine.reserve_finish(
            &scheduled.id,
            PendingFinish {
                expected_owner: None,
                observed_at: start - 1,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false,
            }
        ));
        let row = engine.finish_recording(&scheduled.id).unwrap();
        assert_eq!(row.status, RecordingStatus::Failed);
        assert_eq!(row.partial_reason, Some(PartialReason::SourceEndedEarly));
        assert!(row.has_partial_footage());
        assert!(!row.is_expiry_or_quota_eligible());
        let manifest = PathBuf::from(row.file_path.as_ref().unwrap());
        let segment = manifest.parent().unwrap().join("segment_0.ts");
        let finite = fs::read(&manifest).unwrap();
        assert!(finite.ends_with(b"#EXT-X-ENDLIST\n"));
        assert_eq!(fs::read(&segment).unwrap(), payload);
        assert_eq!(
            row.file_size_bytes,
            finite.len() as u64 + payload.len() as u64
        );

        let mut cfg = engine.get_config();
        cfg.max_storage_bytes = 1;
        assert!(row.file_size_bytes > cfg.max_storage_bytes);
        cfg.auto_delete_unprotected = true;
        engine.save_config(cfg).unwrap();
        // Quota pressure cannot automatically erase the new typed partial.
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        let after = engine.get_recordings().remove(0);
        assert_eq!(after.id, row.id);
        assert_eq!(after.partial_reason, row.partial_reason);
        assert_eq!(after.file_size_bytes, row.file_size_bytes);
        assert_eq!(fs::read(&manifest).unwrap(), finite);
        assert_eq!(fs::read(&segment).unwrap(), payload);
        drop(engine);

        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        let after = cold.get_recordings().remove(0);
        assert_eq!(after.partial_reason, row.partial_reason);
        assert_eq!(cold.check_storage_and_cleanup().unwrap(), 0);
        assert!(manifest.is_file());
        assert!(segment.is_file());
        // Explicit owner-checked deletion remains available.
        cold.delete_recording(&row.id, true).unwrap();
        assert!(cold.get_recordings().is_empty());
        assert!(!manifest.exists());
        assert!(!segment.exists());
    }

    #[test]
    fn native_open_admits_exact_current_and_typed_saved_partial_but_refuses_stale_owner() {
        let temp = TempDir::new("native-open-typed-partial");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
        let start = now_secs() + 20;
        let planned = scheduled_finish_fixture(&engine, start, start + 10);
        let url = format!(
            "{}dvr/{}/playlist.m3u8",
            crate::hls::HANDLE_BASE,
            planned.id
        );
        // Scheduled declaration or empty current playlist is not playable.
        assert!(engine.open_recording_url(&planned.id).is_err());
        assert!(engine.store_capture_segment(
            &planned.id,
            b"real saved test bytes",
            6.0,
            None,
            false
        ));
        assert_eq!(engine.open_recording_url(&planned.id).unwrap(), url);
        assert!(engine.reserve_finish(
            &planned.id,
            PendingFinish {
                expected_owner: None,
                observed_at: start - 1,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false,
            }
        ));
        // The open itself must neither retry nor publish a pending finish.
        assert!(engine.open_recording_url(&planned.id).is_err());
        assert_eq!(
            engine.recordings.lock().unwrap()[0].status,
            RecordingStatus::Recording
        );
        assert!(engine
            .pending_finishes
            .lock()
            .unwrap()
            .contains_key(&planned.id));
        let finished = engine.finish_recording(&planned.id).unwrap();
        assert_eq!(finished.status, RecordingStatus::Failed);
        assert_eq!(
            finished.partial_reason,
            Some(PartialReason::SourceEndedEarly)
        );
        assert_eq!(engine.open_recording_url(&planned.id).unwrap(), url);
        let manifest = PathBuf::from(finished.file_path.as_ref().unwrap());
        let segment = manifest.parent().unwrap().join("segment_0.ts");
        let finite = fs::read(&manifest).unwrap();
        let media = fs::read(&segment).unwrap();
        let req = format!("/dvr/{}/playlist.m3u8", planned.id);
        crate::fetch::test_support::run(async {
            let reply = engine.serve("GET", &req, None, &[]).await;
            assert_eq!(reply.status, 200);
            assert_eq!(reply.body, finite);
        });
        // Duplicate or contradictory scheduled owners cannot be opened, even
        // if the first matching row has a good path/receipt.
        engine.recordings.lock().unwrap().push(finished.clone());
        assert!(engine.open_recording_url(&planned.id).is_err());
        engine.recordings.lock().unwrap().pop();
        engine.recordings.lock().unwrap()[0].partial_reason = None;
        assert!(engine.open_recording_url(&planned.id).is_err());
        engine.recordings.lock().unwrap()[0] = finished.clone();
        assert_eq!(engine.open_recording_url(&planned.id).unwrap(), url);

        fs::remove_file(&segment).unwrap();
        assert!(engine.open_recording_url(&planned.id).is_err());
        fs::write(&segment, b"wrong size").unwrap();
        assert!(engine.open_recording_url(&planned.id).is_err());
        fs::write(&segment, &media).unwrap();
        let nonfinite = String::from_utf8(finite.clone())
            .unwrap()
            .replace("#EXT-X-ENDLIST\n", "");
        fs::write(&manifest, nonfinite.as_bytes()).unwrap();
        // Even a matching changed byte/duration receipt cannot certify a
        // terminal typed partial when its owned manifest is not finite.
        engine.recordings.lock().unwrap()[0].file_size_bytes =
            nonfinite.len() as u64 + media.len() as u64;
        assert!(engine.open_recording_url(&planned.id).is_err());
        engine.recordings.lock().unwrap()[0] = finished.clone();
        fs::write(&manifest, &finite).unwrap();
        assert_eq!(engine.open_recording_url(&planned.id).unwrap(), url);
        #[cfg(unix)]
        {
            let owner_dir = manifest.parent().unwrap();
            let relocated = temp.path().join("relocated-owner");
            fs::rename(owner_dir, &relocated).unwrap();
            std::os::unix::fs::symlink(&relocated, owner_dir).unwrap();
            assert!(engine.open_recording_url(&planned.id).is_err());
            fs::remove_file(owner_dir).unwrap();
            fs::rename(&relocated, owner_dir).unwrap();
        }
        assert_eq!(engine.open_recording_url(&planned.id).unwrap(), url);
        drop(engine);
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert_eq!(cold.open_recording_url(&planned.id).unwrap(), url);
        assert_eq!(fs::read(&manifest).unwrap(), finite);
        assert_eq!(fs::read(&segment).unwrap(), media);
    }

    #[test]
    fn typed_terminal_direct_route_refuses_drift_even_after_successful_open() {
        let temp = TempDir::new("native-terminal-route-owner-drift");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        cfg.auto_delete_unprotected = false;
        engine.save_config(cfg).unwrap();
        let start = now_secs() + 20;
        let planned = scheduled_finish_fixture(&engine, start, start + 10);
        assert!(engine.store_capture_segment(
            &planned.id,
            b"first saved segment bytes",
            6.0,
            None,
            false
        ));
        assert!(engine.store_capture_segment(
            &planned.id,
            b"second saved segment bytes",
            6.0,
            None,
            false
        ));
        let prefix = format!("/dvr/{}/", planned.id);
        let playlist = format!("{prefix}playlist.m3u8");
        let first = format!("{prefix}segment_0.ts");
        let second = format!("{prefix}segment_1.ts");
        crate::fetch::test_support::run(async {
            // Live recording remains readable before the terminal finite receipt.
            let live = engine.serve("GET", &playlist, None, &[]).await;
            assert_eq!(live.status, 200);
            assert!(!String::from_utf8_lossy(&live.body).contains("#EXT-X-ENDLIST"));
            assert_eq!(engine.serve("GET", &first, None, &[]).await.status, 200);
            assert_eq!(engine.serve("GET", &second, None, &[]).await.status, 200);
        });
        assert!(engine.reserve_finish(
            &planned.id,
            PendingFinish {
                expected_owner: None,
                observed_at: start - 1,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false,
            }
        ));
        let row = engine.finish_recording(&planned.id).unwrap();
        assert_eq!(row.status, RecordingStatus::Failed);
        assert_eq!(row.partial_reason, Some(PartialReason::SourceEndedEarly));
        assert!(engine.open_recording_url(&row.id).is_ok());
        let manifest = PathBuf::from(row.file_path.as_ref().unwrap());
        let sibling = manifest.parent().unwrap().join("segment_1.ts");
        let finite = fs::read(&manifest).unwrap();
        let sibling_bytes = fs::read(&sibling).unwrap();
        let meta = temp.path().join("dvr").join(RECORDINGS_FILE);
        let original_metadata = fs::read(&meta).unwrap();

        crate::fetch::test_support::run(async {
            let assert_refused = async || {
                for path in [&playlist, &first, &second] {
                    let reply = engine.serve("GET", path, None, &[]).await;
                    assert_eq!(reply.status, 404, "{path} must refuse stale receipt");
                }
                assert_eq!(
                    engine
                        .serve("GET", &first, None, &["bytes=0-3"])
                        .await
                        .status,
                    404
                );
                assert_eq!(fs::read(&meta).unwrap(), original_metadata);
            };
            assert_eq!(engine.serve("GET", &playlist, None, &[]).await.body, finite);
            assert_eq!(
                engine.serve("GET", &first, None, &[]).await.body,
                b"first saved segment bytes"
            );
            assert_eq!(
                engine.serve("GET", &second, None, &[]).await.body,
                sibling_bytes
            );

            // One missing sibling invalidates the complete terminal receipt:
            // even the still-present segment may not be served directly.
            fs::remove_file(&sibling).unwrap();
            assert_refused().await;
            fs::write(&sibling, b"wrong length").unwrap();
            assert_refused().await;
            fs::write(&sibling, &sibling_bytes).unwrap();

            // Test finite status separately: even if byte accounting is
            // adjusted to match, an unfinalized terminal manifest must refuse.
            let nonfinite = String::from_utf8(finite.clone())
                .unwrap()
                .replace("#EXT-X-ENDLIST\n", "");
            assert_ne!(nonfinite.len(), finite.len());
            fs::write(&manifest, &nonfinite).unwrap();
            engine.recordings.lock().unwrap()[0].file_size_bytes -=
                (finite.len() - nonfinite.len()) as u64;
            assert_refused().await;
            assert_eq!(fs::read(&manifest).unwrap(), nonfinite.as_bytes());
            engine.recordings.lock().unwrap()[0] = row.clone();
            fs::write(&manifest, &finite).unwrap();

            assert_eq!(engine.serve("GET", &playlist, None, &[]).await.body, finite);
            assert_eq!(
                engine.serve("GET", &first, None, &[]).await.body,
                b"first saved segment bytes"
            );
            assert_eq!(
                engine.serve("GET", &second, None, &[]).await.body,
                sibling_bytes
            );
        });
        assert_eq!(fs::read(&meta).unwrap(), original_metadata);
        drop(engine);
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert!(cold.open_recording_url(&row.id).is_ok());
        crate::fetch::test_support::run(async {
            assert_eq!(cold.serve("GET", &playlist, None, &[]).await.body, finite);
        });
    }

    #[test]
    fn typed_saved_partial_protection_refuses_duplicate_pending_or_stale_owner() {
        let temp = TempDir::new("native-protect-typed-partial");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let start = now_secs() + 20;
        let planned = scheduled_finish_fixture(&engine, start, start + 10);
        assert!(engine.store_capture_segment(&planned.id, b"saved test bytes", 6.0, None, false));
        assert!(engine.reserve_finish(
            &planned.id,
            PendingFinish {
                expected_owner: None,
                observed_at: start - 1,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false,
            }
        ));
        let row = engine.finish_recording(&planned.id).unwrap();
        assert_eq!(row.status, RecordingStatus::Failed);
        assert_eq!(row.partial_reason, Some(PartialReason::SourceEndedEarly));
        assert!(
            engine
                .protect_recording(&row.id, true)
                .unwrap()
                .is_protected
        );
        let manifest = PathBuf::from(row.file_path.as_ref().unwrap());
        let segment = manifest.parent().unwrap().join("segment_0.ts");
        let media = fs::read(&segment).unwrap();
        let finite = fs::read(&manifest).unwrap();
        let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
        let protected = fs::read(&metadata).unwrap();
        let original = engine.get_recordings().remove(0);

        engine.recordings.lock().unwrap().push(original.clone());
        assert!(engine.protect_recording(&row.id, false).is_err());
        assert!(engine
            .recordings
            .lock()
            .unwrap()
            .iter()
            .all(|row| row.is_protected));
        assert_eq!(fs::read(&metadata).unwrap(), protected);
        engine.recordings.lock().unwrap().pop();

        engine.pending_finishes.lock().unwrap().insert(
            row.id.clone(),
            PendingFinish {
                expected_owner: None,
                observed_at: start - 1,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false,
            },
        );
        assert!(engine.protect_recording(&row.id, false).is_err());
        assert_eq!(fs::read(&metadata).unwrap(), protected);
        assert!(engine
            .pending_finishes
            .lock()
            .unwrap()
            .remove(&row.id)
            .is_some());

        fs::remove_file(&segment).unwrap();
        assert!(engine.protect_recording(&row.id, false).is_err());
        fs::write(&segment, b"wrong length").unwrap();
        assert!(engine.protect_recording(&row.id, false).is_err());
        assert_eq!(fs::read(&metadata).unwrap(), protected);
        assert!(engine.get_recordings()[0].is_protected);
        fs::write(&segment, &media).unwrap();

        engine.recordings.lock().unwrap()[0].partial_reason = None;
        assert!(engine.protect_recording(&row.id, false).is_err());
        assert_eq!(fs::read(&metadata).unwrap(), protected);
        engine.recordings.lock().unwrap()[0] = original;
        drop(engine);

        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert!(cold.get_recordings()[0].is_protected);
        assert!(!cold.protect_recording(&row.id, false).unwrap().is_protected);
        drop(cold);
        let reopened = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert!(!reopened.get_recordings()[0].is_protected);
        assert_eq!(fs::read(&manifest).unwrap(), finite);
        assert_eq!(fs::read(&segment).unwrap(), media);
    }

    #[test]
    fn native_open_legacy_positive_media_does_not_require_new_typed_accounting() {
        let temp = TempDir::new("native-open-legacy");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let manual = engine
            .start_live_hls_recording(
                "source".into(),
                "Channel".into(),
                None,
                None,
                "Legacy Media".into(),
                None,
                Some(600),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        engine
            .append_segment(&manual.id, b"legacy native saved bytes", 6.0)
            .unwrap();
        let row = stop_current(&engine, &manual.id).unwrap();
        let manifest = PathBuf::from(row.file_path.as_ref().unwrap());
        let finite = fs::read(&manifest).unwrap();
        let nonfinite = String::from_utf8(finite.clone())
            .unwrap()
            .replace("#EXT-X-ENDLIST\n", "");
        fs::write(&manifest, nonfinite.as_bytes()).unwrap();
        // Old failed manual/unknown captures could retain actual playable
        // media without finalized cost or new typed reason. Preserve those
        // bytes and the old finite served projection.
        let mut legacy = row.clone();
        legacy.scheduled_capture = None;
        legacy.status = RecordingStatus::Failed;
        legacy.error_message = Some("Historical capture stopped.".into());
        legacy.file_size_bytes = 1;
        let receipt = temp.path().join("dvr").join(RECORDINGS_FILE);
        fs::write(&receipt, serde_json::to_vec_pretty(&vec![legacy]).unwrap()).unwrap();
        drop(engine);
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        let url = format!("{}dvr/{}/playlist.m3u8", crate::hls::HANDLE_BASE, row.id);
        assert_eq!(cold.open_recording_url(&row.id).unwrap(), url);
        crate::fetch::test_support::run(async {
            let reply = cold
                .serve("GET", &format!("/dvr/{}/playlist.m3u8", row.id), None, &[])
                .await;
            assert_eq!(reply.status, 200);
            assert!(reply.body.ends_with(b"#EXT-X-ENDLIST\n"));
        });
        assert_eq!(fs::read(&manifest).unwrap(), nonfinite.as_bytes());
        fs::remove_file(manifest.parent().unwrap().join("segment_0.ts")).unwrap();
        assert!(cold.open_recording_url(&row.id).is_err());
    }

    #[test]
    fn duplicate_recording_owner_cannot_finish_delete_or_serve() {
        let temp = TempDir::new("duplicate-finish-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let start = now_secs() + 20;
        let row = scheduled_finish_fixture(&engine, start, start + 10);
        assert!(engine.store_capture_segment(&row.id, b"owned media", 6.0, None, false));
        let current = engine.get_recordings().remove(0);
        let manifest = PathBuf::from(current.file_path.as_ref().unwrap());
        let before = fs::read(&manifest).unwrap();
        // The same ID cannot become authoritative by appearing earlier in the vector.
        let mut duplicate = current.clone();
        duplicate.channel_name = "Different owner".into();
        engine.recordings.lock().unwrap().insert(0, duplicate);
        assert!(!engine.reserve_finish(
            &row.id,
            PendingFinish {
                expected_owner: None,
                observed_at: start - 1,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false
            }
        ));
        assert!(stop_current(&engine, &row.id).is_err());
        assert!(engine.delete_recording(&row.id, true).is_err());
        crate::fetch::test_support::run(async {
            assert_eq!(
                engine
                    .serve("GET", &format!("/dvr/{}/playlist.m3u8", row.id), None, &[])
                    .await
                    .status,
                404
            );
        });
        assert_eq!(fs::read(&manifest).unwrap(), before);
    }

    #[cfg(unix)]
    #[test]
    fn scheduled_finish_orphan_and_serve_refuse_symlinked_owner_ancestors() {
        use std::os::unix::fs::symlink;
        for worker in [true, false] {
            let temp = TempDir::new("linked-finish-owner");
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let mut cfg = engine.get_config();
            cfg.auto_delete_unprotected = false;
            cfg.max_storage_bytes = 0;
            cfg.min_free_disk_space_bytes = 0;
            engine.save_config(cfg).unwrap();
            let start = now_secs() + 20;
            let row = scheduled_finish_fixture(&engine, start, start + 10);
            assert!(engine.store_capture_segment(&row.id, b"owned media", 6.0, None, false));
            let current = engine.get_recordings().remove(0);
            let manifest = PathBuf::from(current.file_path.as_ref().unwrap());
            let channel = manifest
                .parent()
                .unwrap()
                .parent()
                .unwrap()
                .parent()
                .unwrap();
            let alternate = channel.with_file_name("moved-owner");
            let target_manifest = alternate.join(manifest.strip_prefix(channel).unwrap());
            let before = fs::read(&manifest).unwrap();
            fs::rename(channel, &alternate).unwrap();
            symlink(&alternate, channel).unwrap();
            crate::fetch::test_support::run(async {
                assert_eq!(
                    engine
                        .serve("GET", &format!("/dvr/{}/playlist.m3u8", row.id), None, &[])
                        .await
                        .status,
                    404
                );
                assert_eq!(
                    engine
                        .serve(
                            "GET",
                            &format!("/dvr/{}/segment_0.ts", row.id),
                            None,
                            &["bytes=0-3"]
                        )
                        .await
                        .status,
                    404
                );
            });
            if worker {
                assert!(engine.reserve_finish(
                    &row.id,
                    PendingFinish {
                        expected_owner: None,
                        observed_at: start - 1,
                        kind: FinishKind::SourceEnded,
                        error: None,
                        programme_covered: false
                    }
                ));
                assert!(engine.finish_recording(&row.id).is_err());
                assert!(engine.get_storage_info_checked().is_err());
            } else {
                assert!(engine.tick(row.end_time + 61).is_err());
                let finished = engine.get_recordings().remove(0);
                assert_eq!(finished.status, RecordingStatus::Failed);
                assert_eq!(finished.capture_ended_at, None);
                assert_eq!(finished.duration_secs, 0);
                assert!(finished
                    .error_message
                    .as_deref()
                    .unwrap()
                    .contains("finish could not be saved"));
                assert!(engine
                    .pending_finishes
                    .lock()
                    .unwrap()
                    .contains_key(&row.id));
            }
            assert!(engine.delete_recording(&row.id, true).is_err());
            assert_eq!(fs::read(&target_manifest).unwrap(), before);
            assert_eq!(
                fs::read(target_manifest.parent().unwrap().join("segment_0.ts")).unwrap(),
                b"owned media"
            );
        }
    }

    #[test]
    fn unresolved_scheduled_finish_does_not_starve_another_owner() {
        let temp = TempDir::new("pending-finish-isolation");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.auto_delete_unprotected = false;
        cfg.max_storage_bytes = 0;
        cfg.min_free_disk_space_bytes = 0;
        engine.save_config(cfg).unwrap();
        let start = now_secs() + 20;
        let a = scheduled_finish_fixture(&engine, start, start + 10);
        let b = engine
            .schedule_recording(
                "other".into(),
                "Other".into(),
                None,
                None,
                "Other Programme".into(),
                None,
                start + 1,
                start + 11,
                Some(1),
                Some(1),
                None,
            )
            .unwrap();
        engine.register_scheduled_stream_url(&b.id, "https://example.com/other.m3u8".into());
        engine.tick(start - 4).unwrap();
        assert!(engine.store_capture_segment(&a.id, b"fixture media a", 6.0, None, false));
        assert!(engine.store_capture_segment(&b.id, b"fixture media b", 6.0, None, false));
        let damaged = engine
            .get_recordings()
            .into_iter()
            .find(|row| row.id == a.id)
            .unwrap();
        let path = PathBuf::from(damaged.file_path.unwrap());
        fs::remove_file(path.parent().unwrap().join("segment_0.ts")).unwrap();
        for row in [&a, &b] {
            assert!(engine.reserve_finish(
                &row.id,
                PendingFinish {
                    expected_owner: None,
                    observed_at: start - 1,
                    kind: FinishKind::SourceEnded,
                    error: None,
                    programme_covered: false
                }
            ));
        }
        assert!(engine.retry_pending_finishes().is_err());
        let rows = engine.get_recordings();
        let unresolved = rows.iter().find(|row| row.id == a.id).unwrap();
        let healthy = rows.iter().find(|row| row.id == b.id).unwrap();
        assert_eq!(unresolved.status, RecordingStatus::Failed);
        assert_eq!(unresolved.duration_secs, 0);
        assert_eq!(unresolved.partial_reason, None);
        assert_eq!(
            healthy.partial_reason,
            Some(PartialReason::SourceEndedEarly)
        );
        assert_eq!(healthy.duration_secs, 6);
        assert!(engine.get_storage_info_checked().is_err());
        assert_eq!(engine.pending_finishes.lock().unwrap().len(), 1);
    }

    #[test]
    fn scheduled_finish_delete_has_no_pending_orphan_in_either_order() {
        for finish_first in [true, false] {
            let temp = TempDir::new("scheduled-finish-delete");
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let mut cfg = engine.get_config();
            cfg.min_free_disk_space_bytes = 0;
            cfg.max_storage_bytes = 0;
            cfg.auto_delete_unprotected = false;
            engine.save_config(cfg).unwrap();
            let start = now_secs() + 20;
            let row = scheduled_finish_fixture(&engine, start, start + 10);
            let initial = engine.get_recordings_checked().unwrap().remove(0);
            let worker_owner = CaptureWorkerOwner::from(&initial);
            let lease = engine.claim_capture(&worker_owner).unwrap();
            assert!(engine.store_capture_segment_guarded(
                &row.id,
                b"preserve scheduled segment",
                6.0,
                None,
                false,
                Some((&worker_owner, &lease.stop_flag))
            ));
            let active = engine.get_recordings_checked().unwrap().remove(0);
            let owner = RecordingStopOwner::from(&active);
            let manifest = PathBuf::from(active.file_path.as_ref().unwrap());
            let folder = manifest.parent().unwrap().to_path_buf();
            let segment = folder.join("segment_0.ts");
            let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
            // Appending a segment changes the owned manifest and in-memory
            // accounting before the worker's periodic durable checkpoint.
            // A cleanup must refuse that transient mismatch, not overwrite
            // the older durable receipt or touch the worker's media.
            let uncheckpointed = fs::read(&metadata).unwrap();
            let append_manifest = fs::read(&manifest).unwrap();
            assert_ne!(
                uncheckpointed,
                serde_json::to_vec_pretty(engine.recordings.lock().unwrap().as_slice()).unwrap()
            );
            let refused = engine.delete_recording(&row.id, true).unwrap_err();
            assert_eq!(refused.code, ErrorCode::Storage);
            assert!(refused.message.contains("metadata changed before intent"));
            assert_eq!(fs::read(&metadata).unwrap(), uncheckpointed);
            assert_eq!(fs::read(&manifest).unwrap(), append_manifest);
            assert_eq!(fs::read(&segment).unwrap(), b"preserve scheduled segment");
            assert!(!lease.stop_flag.is_cancelled());
            assert!(engine.pending_finishes.lock().unwrap().is_empty());
            // Use the real owner/generation-checked worker checkpoint, not a
            // fixture-only metadata overwrite, before testing either order.
            assert!(engine
                .save_worker_progress(&worker_owner, &lease.stop_flag)
                .unwrap());
            {
                let rows = engine.recordings.lock().unwrap();
                assert!(engine.cleanup_rows_current(&rows));
            }
            let receipt = PendingFinish {
                expected_owner: Some(owner.clone()),
                observed_at: start - 1,
                kind: FinishKind::SourceEnded,
                error: None,
                programme_covered: false,
            };
            if finish_first {
                // A stale Delete selected before the worker reserved its
                // finish cannot erase the original pending outcome.
                assert!(engine.reserve_finish(&row.id, receipt.clone()));
                let prior_metadata = fs::read(&metadata).unwrap();
                let prior_manifest = fs::read(&manifest).unwrap();
                for delete_files in [false, true] {
                    let refused = engine.delete_recording(&row.id, delete_files).unwrap_err();
                    assert_eq!(refused.code, ErrorCode::Storage);
                    assert!(refused.message.contains("not yet saved"));
                    assert_eq!(fs::read(&metadata).unwrap(), prior_metadata);
                    assert_eq!(fs::read(&manifest).unwrap(), prior_manifest);
                    assert_eq!(fs::read(&segment).unwrap(), b"preserve scheduled segment");
                    let pending = engine.pending_finishes.lock().unwrap();
                    assert_eq!(pending.len(), 1);
                    let exact = pending.get(&row.id).unwrap();
                    assert_eq!(exact.expected_owner.as_ref(), Some(&owner));
                    assert_eq!(exact.observed_at, receipt.observed_at);
                    assert!(matches!(exact.kind, FinishKind::SourceEnded));
                }
                assert_eq!(
                    engine.recordings.lock().unwrap()[0].status,
                    RecordingStatus::Recording
                );
                // The checked read, not the stale Delete, retries and commits
                // the worker's exact saved portion. Then an explicit fresh
                // Delete may retire it normally.
                let saved = engine.get_recordings_checked().unwrap().remove(0);
                assert_eq!(saved.id, row.id);
                assert_eq!(saved.status, RecordingStatus::Failed);
                assert_eq!(saved.partial_reason, Some(PartialReason::SourceEndedEarly));
                assert_eq!(saved.duration_secs, 6);
                assert_eq!(saved.capture_ended_at, Some(receipt.observed_at));
                assert!(saved.finish_pending.is_none());
                assert!(engine.pending_finishes.lock().unwrap().is_empty());
                let finalized = fs::read_to_string(&manifest).unwrap();
                assert!(finalized.contains("#EXT-X-ENDLIST"));
                assert_eq!(
                    DvrEngine::saved_manifest_receipt(&manifest, &finalized),
                    Some((saved.file_size_bytes, 6))
                );
                assert_eq!(fs::read(&segment).unwrap(), b"preserve scheduled segment");
                let rows = engine.recordings.lock().unwrap();
                assert!(engine.cleanup_rows_current(&rows));
            }
            // In delete-first order an ordinary deletion is still admitted;
            // in finish-first order this is the fresh checked deletion.
            engine.delete_recording(&row.id, true).unwrap();
            assert!(
                !folder.exists(),
                "owned recording directory must be retired"
            );
            assert!(!engine.reserve_finish(&row.id, receipt));
            assert!(engine.pending_finishes.lock().unwrap().is_empty());
            assert!(
                lease.stop_flag.is_cancelled(),
                "delete or finish retires exact worker"
            );
            assert_eq!(
                engine.get_storage_info_checked().unwrap().recording_count,
                0
            );
            let rows: Vec<Recording> =
                serde_json::from_slice(&fs::read(&metadata).unwrap()).unwrap();
            assert!(rows.is_empty());
            let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
            assert!(cold.get_recordings_checked().unwrap().is_empty());
            assert!(cold.pending_finishes.lock().unwrap().is_empty());
        }
    }

    #[test]
    fn dvr_root_change_refuses_stranded_custom_owner_but_preserves_existing_default_owner() {
        let temp = TempDir::new("dvr-root-retained-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let default = engine.get_config();
        let old = engine
            .start_live_hls_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Default".into(),
                None,
                Some(60),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        let old_manifest = PathBuf::from(old.file_path.as_ref().unwrap());
        engine.append_segment(&old.id, &[0x47; 188], 2.0).unwrap();
        let custom_a = temp.path().join("custom-a");
        let custom_b = temp.path().join("custom-b");
        fs::create_dir_all(&custom_a).unwrap();
        fs::create_dir_all(&custom_b).unwrap();
        let config_a = DvrConfig {
            storage_path: custom_a.to_string_lossy().into_owned(),
            ..default
        };
        engine.save_config(config_a.clone()).unwrap();
        // An active recording in the retained default directory continues
        // appending to its original owner after switching the config root.
        engine.append_segment(&old.id, &[0x47; 188], 2.0).unwrap();
        assert!(old_manifest.parent().unwrap().join("segment_1.ts").exists());
        assert_eq!(fs::read_dir(&custom_a).unwrap().count(), 0);

        let active = engine
            .start_live_hls_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Custom".into(),
                None,
                Some(60),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        engine
            .append_segment(&active.id, &[0x47; 188], 2.0)
            .unwrap();
        let config_path = engine.dir.as_ref().unwrap().join(CONFIG_FILE);
        let before = fs::read(&config_path).unwrap();
        let config_b = DvrConfig {
            storage_path: custom_b.to_string_lossy().into_owned(),
            ..config_a.clone()
        };
        assert!(engine.save_config(config_b.clone()).is_err());
        assert_eq!(engine.get_config(), config_a);
        assert_eq!(fs::read(&config_path).unwrap(), before);
        stop_current(&engine, &active.id).unwrap();
        assert!(engine.save_config(config_b.clone()).is_err());
        assert_eq!(fs::read(&config_path).unwrap(), before);
        let same_root = DvrConfig {
            retention_days: config_a.retention_days + 1,
            ..config_a
        };
        engine.save_config(same_root.clone()).unwrap();
        assert_eq!(engine.get_config(), same_root);
        // Retire the custom owner only; retained default remains admitted.
        engine.delete_recording(&active.id, true).unwrap();
        engine.save_config(config_b.clone()).unwrap();
        assert_eq!(engine.get_config(), config_b);
    }

    #[test]
    fn dvr_append_refuses_duplicate_or_relocated_manifest_and_does_not_fail_first_owner() {
        let temp = TempDir::new("dvr-append-exact-owner");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let active = engine
            .start_live_hls_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Exact".into(),
                None,
                Some(60),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        let original = PathBuf::from(active.file_path.as_ref().unwrap());
        let before = fs::read(&original).unwrap();
        engine.recordings.lock().unwrap().push(active.clone());
        assert!(engine
            .append_segment(&active.id, &[0x47; 188], 2.0)
            .is_err());
        engine.mark_recording_failed(&active.id, "Duplicate owner refusal");
        assert!(engine
            .recordings
            .lock()
            .unwrap()
            .iter()
            .all(|row| row.status == RecordingStatus::Recording));
        engine.recordings.lock().unwrap().pop();
        let foreign_folder = temp.path().join("foreign");
        fs::create_dir_all(&foreign_folder).unwrap();
        let foreign = foreign_folder.join("playlist.m3u8");
        fs::write(&foreign, &before).unwrap();
        engine.recordings.lock().unwrap()[0].file_path =
            Some(foreign.to_string_lossy().into_owned());
        assert!(engine
            .append_segment(&active.id, &[0x47; 188], 2.0)
            .is_err());
        assert_eq!(fs::read(&original).unwrap(), before);
        assert_eq!(fs::read(&foreign).unwrap(), before);
        assert!(!original.parent().unwrap().join("segment_0.ts").exists());
        assert!(!foreign_folder.join("segment_0.ts").exists());
    }

    #[test]
    fn scheduled_partial_delete_quarantines_active_completed_and_failed_rows() {
        let temp = TempDir::new("dvr-delete-quarantine");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = engine
            .schedule_recording(
                "channel".into(),
                "Channel".into(),
                None,
                None,
                "Programme".into(),
                None,
                now_secs() + 60,
                now_secs() + 120,
                Some(0),
                Some(0),
                None,
            )
            .unwrap();
        for status in [
            RecordingStatus::Recording,
            RecordingStatus::Completed,
            RecordingStatus::Failed,
        ] {
            let mut restored = row.clone();
            restored.status = status;
            restored.duration_secs = 6;
            restored.partial_reason = Some(PartialReason::StoppedEarly);
            restored.file_size_bytes = 200;
            restored.file_path = Some("/fixture/playlist.m3u8".into());
            restored.quarantine_failed_scheduled_delete();
            assert_eq!(restored.status, RecordingStatus::Failed);
            assert_eq!(restored.duration_secs, 0);
            assert!(restored.partial_reason.is_none());
            assert!(!restored.has_partial_footage());
            assert_eq!(restored.error_message.as_deref(), Some(RECOVERY_UNVERIFIED));
            assert_eq!(
                (restored.start_time, restored.end_time),
                (row.start_time, row.end_time)
            );
            assert!(DvrEngine::checked_recording_total(&[restored]).is_err());
        }
    }

    #[test]
    fn scheduled_coverage_refuses_declared_gap_missing_extinf_and_sequence_resets() {
        let base = Url::parse("https://example.org/live.m3u8").unwrap();
        let start = parse_programme_date_ms("2026-01-01T00:00:00Z").unwrap();
        let run = |first_extra: &str, between: &str, prefix: &str| {
            let manifest = format!("#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:1\n{prefix}#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z\n#EXTINF:2.0,\n{first_extra}a.ts\n{between}#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02Z\n#EXTINF:2.0,\nb.ts\n#EXT-X-ENDLIST\n");
            let (_, segments, _) = parse_hls_media_segments(&manifest, &base);
            let mut coverage = ProgrammeCoverage::default();
            let mut previous = None;
            for segment in segments {
                coverage.observe(&segment, (start + 500, start + 3500), previous);
                previous = Some(segment.discontinuity_sequence);
            }
            coverage.covered
        };
        assert!(run("", "", ""));
        assert!(!run("#EXT-X-GAP\n", "", ""));
        assert!(!run("", "#EXT-X-GAP\n", ""));
        assert!(!run("", "missing_extinf.ts\n", ""));
        // A reset to the expected next number must not make the preceding
        // malformed or missing segment disappear from the coverage proof.
        assert!(!run("", "missing_extinf.ts\n#EXT-X-MEDIA-SEQUENCE:2\n", ""));
        assert!(!run("", "#EXT-X-MEDIA-SEQUENCE:2\n", ""));
        assert!(!run("", "", "#EXT-X-DISCONTINUITY-SEQUENCE:invalid\n"));
        assert!(!run("", "#EXT-X-DISCONTINUITY-SEQUENCE:0\n", ""));
    }

    #[test]
    fn programme_dates_preserve_exact_utc_milliseconds_and_refuse_ambiguous_precision() {
        for (date, expected) in [
            ("1970-01-01T00:00:00Z", 0),
            ("1970-01-01T01:30:00.123+01:30", 123),
            ("1969-12-31T23:59:59.999Z", -1),
            ("1970-01-01T00:00:00.001000000Z", 1),
            ("1970-01-01T00:00:00.001-01:00", 3_600_001),
        ] {
            assert_eq!(parse_programme_date_ms(date), Some(expected), "{date}");
        }
        for date in [
            "1970-01-01T00:00:00.0001Z",
            "1970-01-01T00:00:00.0010000001Z",
            "2016-12-31T23:59:60Z",
            "1970-01-01T00:00:00",
            "1970-01-01T00:00:00+25:00",
            "2026-02-30T00:00:00Z",
            "not-a-date",
        ] {
            assert_eq!(parse_programme_date_ms(date), None, "{date}");
        }
    }

    #[test]
    fn source_programme_coverage_rejects_missing_dates_gaps_and_discontinuities() {
        let base = Url::parse("https://example.com/playlist.m3u8").unwrap();
        let start = parse_programme_date_ms("2026-01-01T00:00:00Z").unwrap();
        let run = |second_tag: &str, discontinuity: bool| {
            let manifest = format!("#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:1\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z\n#EXTINF:2.0,\na.ts\n{}{second_tag}#EXTINF:2.0,\nb.ts\n#EXT-X-ENDLIST\n",
                if discontinuity {"#EXT-X-DISCONTINUITY\n"} else {""});
            let (_, segments, _) = parse_hls_media_segments(&manifest, &base);
            let mut coverage = ProgrammeCoverage::default();
            let mut previous = None;
            for segment in segments {
                coverage.observe(&segment, (start + 500, start + 3500), previous);
                previous = Some(segment.discontinuity_sequence);
            }
            coverage.covered
        };
        assert!(run(
            "#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02Z\n",
            false
        ));
        assert!(!run("", false));
        assert!(!run(
            "#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:03Z\n",
            false
        ));
        assert!(!run(
            "#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02Z\n",
            true
        ));
        assert!(!run("#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02Z\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02Z\n", false));
        assert!(!run(
            "#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02.0001Z\n",
            false
        ));
        assert_eq!(exact_hls_duration_ms("2.000000"), Some(2000));
        assert_eq!(exact_hls_duration_ms("0.250"), Some(250));
        assert_eq!(exact_hls_duration_ms("1.999999999999999999"), None);
        assert_eq!(exact_hls_duration_ms("2.0011"), None);
        let coverage_from = |manifest: &str| {
            let (_, segments, _) = parse_hls_media_segments(manifest, &base);
            let mut coverage = ProgrammeCoverage::default();
            let mut previous = None;
            for segment in segments {
                coverage.observe(&segment, (start + 500, start + 3500), previous);
                previous = Some(segment.discontinuity_sequence);
            }
            coverage.covered
        };
        let unknown_sequence = "#EXTM3U\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z\n#EXTINF:2.0,\na.ts\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02Z\n#EXTINF:2.0,\nb.ts\n";
        assert!(!coverage_from(unknown_sequence));
        let skipped = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:1\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z\n#EXTINF:2.0,\na.ts\n#EXTINF:invalid,\nmissing.ts\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:02Z\n#EXTINF:2.0,\nc.ts\n";
        assert!(!coverage_from(skipped));
    }

    #[test]
    fn schedule_terminal_reason_is_separate_from_programme_window() {
        let temp = TempDir::new("scheduled-finish-reasons");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let start = now_secs() + 20;
        let mut row = scheduled_finish_fixture(&engine, start, start + 10);
        row.capture_started_at = Some(start - 5);
        for (kind, time, duration, began, expected) in [
            (
                FinishKind::SourceEnded,
                start - 1,
                10,
                start - 5,
                Some(PartialReason::SourceEndedEarly),
            ),
            (
                FinishKind::Manual,
                start + 5,
                5,
                start - 5,
                Some(PartialReason::StoppedEarly),
            ),
            (
                FinishKind::Deadline,
                start + 10,
                10,
                start + 1,
                Some(PartialReason::InsufficientMedia),
            ),
            (
                FinishKind::CaptureLimit,
                start + 10,
                10,
                start - 5,
                Some(PartialReason::CaptureLimit),
            ),
            (
                FinishKind::Interrupted,
                start + 10,
                10,
                start - 5,
                Some(PartialReason::Interrupted),
            ),
            (
                FinishKind::Deadline,
                start + 10,
                9,
                start - 5,
                Some(PartialReason::InsufficientMedia),
            ),
            (FinishKind::Deadline, start + 10, 10, start - 5, None),
        ] {
            let mut current = row.clone();
            current.capture_started_at = Some(began);
            current.duration_secs = duration;
            current.finish_schedule(
                &PendingFinish {
                    expected_owner: None,
                    observed_at: time,
                    kind,
                    error: None,
                    programme_covered: expected.is_none(),
                },
                true,
            );
            assert_eq!(current.partial_reason, expected);
            assert_eq!(
                current.status,
                if expected.is_some() {
                    RecordingStatus::Failed
                } else {
                    RecordingStatus::Completed
                }
            );
            assert_eq!(current.capture_ended_at, Some(time));
            assert_eq!((current.start_time, current.end_time), (start, start + 10));
        }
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
        let lease = claim_current_worker(&engine, &rec.id).unwrap();
        assert!(claim_current_worker(&engine, &rec.id).is_none());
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
        let previous_worker = claim_current_worker(&engine, &stale.id).unwrap();
        engine.signal_stop_capture(&stale.id);
        let newer_worker = claim_current_worker(&engine, &stale.id).unwrap();
        drop(previous_worker);
        assert!(claim_current_worker(&engine, &stale.id).is_none());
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
    fn rollback_of_failed_metadata_commit_refuses_newer_same_path_bytes() {
        let temp = TempDir::new("finish-rollback-ownership");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = engine
            .start_live_hls_recording(
                "ch".into(),
                "Authored".into(),
                None,
                None,
                "Manual".into(),
                None,
                Some(120),
                Some("https://example.com/live.m3u8".into()),
            )
            .unwrap();
        engine
            .append_segment(&row.id, b"actual segment", 2.0)
            .unwrap();
        let path = PathBuf::from(row.file_path.as_ref().unwrap());
        let original = fs::read(&path).unwrap();
        let mut finalized = original.clone();
        finalized.extend_from_slice(b"#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-ENDLIST\n");
        let mut newer = original.clone();
        newer.extend_from_slice(b"#EXT-X-DISCONTINUITY\n");
        fs::write(&path, &newer).unwrap();
        {
            let rows = engine.recordings.lock().unwrap();
            // This is the exact rollback helper used after an actual metadata
            // write refusal; simulate a newer external file before rollback.
            assert!(engine
                .rollback_finalized_manifest(&rows[0], &path, &original, &finalized)
                .is_err());
            assert_eq!(fs::read(&path).unwrap(), newer);
            fs::write(&path, &finalized).unwrap();
            engine
                .rollback_finalized_manifest(&rows[0], &path, &original, &finalized)
                .unwrap();
            assert_eq!(fs::read(&path).unwrap(), original);
        }
    }

    #[test]
    fn all_manual_finish_paths_refuse_unowned_playlist_or_unverified_segment_bytes() {
        for deadline in [false, true] {
            for defect in ["foreign-manifest", "missing-segment", "foreign-segment-uri"] {
                let temp = TempDir::new("manual-finish-owner-refusal");
                let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
                let mut cfg = engine.get_config();
                cfg.min_free_disk_space_bytes = 0;
                cfg.max_storage_bytes = 0;
                cfg.auto_delete_unprotected = false;
                engine.save_config(cfg).unwrap();
                let row = engine
                    .start_live_hls_recording(
                        "ch".into(),
                        "Authored".into(),
                        None,
                        None,
                        "Manual".into(),
                        None,
                        Some(120),
                        Some("https://example.com/live.m3u8".into()),
                    )
                    .unwrap();
                engine.append_segment(&row.id, b"owned media", 2.0).unwrap();
                let owned = PathBuf::from(row.file_path.as_ref().unwrap());
                let original = fs::read(&owned).unwrap();
                let foreign_dir = temp.path().join("foreign");
                fs::create_dir_all(&foreign_dir).unwrap();
                let foreign_manifest = foreign_dir.join("playlist.m3u8");
                let foreign_segment = foreign_dir.join("segment_0.ts");
                fs::write(&foreign_manifest, &original).unwrap();
                fs::write(&foreign_segment, b"foreign bytes").unwrap();
                match defect {
                    "foreign-manifest" => {
                        engine.recordings.lock().unwrap()[0].file_path =
                            Some(foreign_manifest.to_string_lossy().into_owned());
                    }
                    "missing-segment" => {
                        fs::remove_file(owned.parent().unwrap().join("segment_0.ts")).unwrap();
                    }
                    _ => {
                        let manifest = String::from_utf8(original.clone()).unwrap();
                        fs::write(&owned, manifest.replace("segment_0.ts", "../foreign.ts"))
                            .unwrap();
                        fs::write(
                            owned.parent().unwrap().parent().unwrap().join("foreign.ts"),
                            b"forbidden outside media",
                        )
                        .unwrap();
                    }
                }
                engine.save_recordings_internal().unwrap();
                let metadata = temp.path().join("dvr").join(RECORDINGS_FILE);
                let before = fs::read(&metadata).unwrap();
                let owned_before = fs::read(&owned).unwrap();
                if deadline {
                    assert!(engine.tick(row.end_time).is_err(), "{defect}");
                } else {
                    assert!(stop_current(&engine, &row.id).is_err(), "{defect}");
                }
                assert_eq!(fs::read(&metadata).unwrap(), before);
                assert_eq!(fs::read(&owned).unwrap(), owned_before);
                assert_eq!(fs::read(&foreign_manifest).unwrap(), original);
                assert_eq!(fs::read(&foreign_segment).unwrap(), b"foreign bytes");
                if defect == "foreign-segment-uri" {
                    assert_eq!(
                        fs::read(owned.parent().unwrap().parent().unwrap().join("foreign.ts"))
                            .unwrap(),
                        b"forbidden outside media"
                    );
                }
                assert_eq!(
                    engine.recordings.lock().unwrap()[0].status,
                    RecordingStatus::Recording
                );
                assert!(engine
                    .pending_finishes
                    .lock()
                    .unwrap()
                    .contains_key(&row.id));
            }
        }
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

        assert!(engine.tick(recording.end_time).is_err());

        let finished = engine.get_recordings().remove(0);
        assert_eq!(finished.status, RecordingStatus::Failed);
        assert_eq!(finished.duration_secs, 0);
        assert!(engine
            .pending_finishes
            .lock()
            .unwrap()
            .contains_key(&recording.id));
        assert!(finished
            .error_message
            .as_deref()
            .is_some_and(|message| message.contains("finish could not be saved")));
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
        let media = temp
            .path()
            .join("retained-previous-location")
            .join("recording.bin");
        fs::create_dir_all(media.parent().unwrap()).unwrap();
        fs::write(&media, b"x").unwrap();
        engine.recordings.lock().unwrap().push(Recording {
            generation: None,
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
            file_path: Some(media.to_string_lossy().into_owned()),
            file_size_bytes: 1,
            is_protected: false,
            series_rule_id: None,
            created_at: now_secs(),
            scheduled_capture: Some(false),
            scheduled_xtream_owner: None,
            capture_started_at: None,
            capture_ended_at: None,
            partial_reason: None,
            finish_pending: None,
            cleanup_intent: None,
        });

        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert_eq!(engine.get_recordings().len(), 1);
        assert_eq!(fs::read(&media).unwrap(), b"x");
        assert_eq!(query_disk_metrics(&missing_storage), None);
    }

    #[test]
    fn recording_generation_refuses_entropy_failure_and_invalid_input() {
        assert!(RecordingGeneration::mint_with(|_| Err(())).is_err());
        assert!(RecordingGeneration::try_from("invalid".to_string()).is_err());
        let generation = RecordingGeneration::mint_with(|bytes| {
            bytes.fill(0xab);
            Ok(())
        })
        .unwrap();
        let encoded: String = generation.clone().into();
        assert_eq!(encoded, "ab".repeat(32));
        assert_eq!(RecordingGeneration::try_from(encoded).unwrap(), generation);
        assert!(RecordingGeneration::try_from("AB".repeat(32)).is_err());
    }

    #[test]
    fn legacy_recording_remains_unqualified_and_keeps_protection() {
        let temp = tempfile::tempdir().unwrap();
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut row = owned_cleanup_fixture(&engine, "legacy", "Legacy", now_secs());
        row.is_protected = true;
        let mut value = serde_json::to_value(&row).unwrap();
        value.as_object_mut().unwrap().remove("generation");
        let decoded: Recording = serde_json::from_value(value).unwrap();
        assert!(decoded.is_protected);
        assert!(RecordingLineageOwner::from_recording(&decoded).is_none());
        row.generation = Some(
            RecordingGeneration::mint_with(|bytes| {
                bytes.fill(1);
                Ok(())
            })
            .unwrap(),
        );
        let owner = RecordingLineageOwner::from_recording(&row).unwrap();
        row.generation = Some(
            RecordingGeneration::mint_with(|bytes| {
                bytes.fill(2);
                Ok(())
            })
            .unwrap(),
        );
        assert_ne!(Some(owner), RecordingLineageOwner::from_recording(&row));
    }

    const CLEANUP_MANIFEST: &[u8] = b"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.000,\nsegment_0.ts\n#EXT-X-ENDLIST\n";
    const CLEANUP_SEGMENT: [u8; 188] = [0x47; 188];
    const CLEANUP_BYTES: u64 = (CLEANUP_MANIFEST.len() + CLEANUP_SEGMENT.len()) as u64;

    fn owned_cleanup_fixture(engine: &DvrEngine, id: &str, title: &str, end: i64) -> Recording {
        let media = PathBuf::from(engine.get_config().storage_path)
            .join("Channel")
            .join("2026")
            .join(format!("{}_{}", safe_name(title), id))
            .join("playlist.m3u8");
        fs::create_dir_all(media.parent().unwrap()).unwrap();
        fs::write(&media, CLEANUP_MANIFEST).unwrap();
        fs::write(
            media.parent().unwrap().join("segment_0.ts"),
            CLEANUP_SEGMENT,
        )
        .unwrap();
        Recording {
            generation: None,
            id: id.into(),
            channel_id: "channel".into(),
            channel_name: "Channel".into(),
            channel_logo: None,
            programme_id: None,
            title: title.into(),
            description: None,
            start_time: end - 2,
            end_time: end,
            duration_secs: 2,
            padding_start_mins: 0,
            padding_end_mins: 0,
            status: RecordingStatus::Completed,
            error_message: None,
            file_path: Some(media.to_string_lossy().into_owned()),
            file_size_bytes: CLEANUP_BYTES,
            is_protected: false,
            series_rule_id: None,
            created_at: end - 2,
            scheduled_capture: Some(false),
            scheduled_xtream_owner: None,
            capture_started_at: None,
            capture_ended_at: None,
            partial_reason: None,
            finish_pending: None,
            cleanup_intent: None,
        }
    }

    #[test]
    fn recursive_cleanup_refuses_even_exact_shape_enclosing_app_data_and_preserves_lock() {
        let temp = TempDir::new("cleanup-app-data-ancestor");
        let app_data = temp.path().join("Channel").join("2026").join("Foreign_bad");
        let engine = DvrEngine::new(Some(app_data.clone()));
        let mut cfg = engine.get_config();
        cfg.storage_path = temp.path().to_string_lossy().into_owned();
        cfg.auto_delete_unprotected = true;
        cfg.retention_days = 1;
        cfg.max_storage_bytes = CLEANUP_BYTES;
        cfg.min_free_disk_space_bytes = 0;
        engine.save_config(cfg).unwrap();
        // This path matches the recorder's syntactic suffix but its parent is
        // the app-data directory itself. Only authored disposable fixture data.
        let mut foreign = owned_cleanup_fixture(&engine, "bad", "Foreign", now_secs() - 2 * 86_400);
        foreign.series_rule_id = Some("rule".into());
        let lock = app_data.join("profile-preferences.writer.lock");
        fs::write(&lock, b"authored process authority sentinel").unwrap();
        let mut good = owned_cleanup_fixture(&engine, "valid", "Safe", now_secs());
        good.series_rule_id = Some("rule".into());
        *engine.recordings.lock().unwrap() = vec![foreign.clone(), good.clone()];
        engine.save_recordings_internal().unwrap();
        let before = fs::read(engine.dir.as_ref().unwrap().join(RECORDINGS_FILE)).unwrap();
        assert!(engine.active_owned_manifest(&foreign).is_some());
        assert!(engine.delete_recording(&foreign.id, true).is_err());
        assert_eq!(engine.prune_series_rule_episodes("rule", 1), 0);
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert_eq!(
            fs::read(engine.dir.as_ref().unwrap().join(RECORDINGS_FILE)).unwrap(),
            before
        );
        assert_eq!(
            fs::read(&lock).unwrap(),
            b"authored process authority sentinel"
        );
        assert!(Path::new(good.file_path.as_deref().unwrap()).is_file());
        assert_eq!(engine.get_recordings().len(), 2);
        // Explicit metadata-only retirement remains available; it does not
        // issue a filesystem deletion on this unverified row.
        engine.delete_recording(&foreign.id, false).unwrap();
        assert!(lock.is_file());
        assert!(app_data.join("playlist.m3u8").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn recursive_cleanup_refuses_linked_recording_directory_and_link_inside_exact_owner() {
        use std::os::unix::fs::symlink;
        let temp = TempDir::new("cleanup-links");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.auto_delete_unprotected = true;
        cfg.retention_days = 1;
        cfg.max_storage_bytes = 0;
        cfg.min_free_disk_space_bytes = 0;
        engine.save_config(cfg).unwrap();
        let row = owned_cleanup_fixture(&engine, "linked", "Linked", now_secs() - 2 * 86_400);
        let manifest = PathBuf::from(row.file_path.as_deref().unwrap());
        let folder = manifest.parent().unwrap();
        let foreign = temp.path().join("foreign-media");
        fs::rename(folder, &foreign).unwrap();
        let marker = foreign.join("profile-preferences.writer.lock");
        fs::write(&marker, b"unrelated authored bytes").unwrap();
        symlink(&foreign, folder).unwrap();
        engine.recordings.lock().unwrap().push(row.clone());
        engine.save_recordings_internal().unwrap();
        assert!(engine.delete_recording(&row.id, true).is_err());
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert_eq!(fs::read(&marker).unwrap(), b"unrelated authored bytes");
        fs::remove_file(folder).unwrap();
        fs::rename(&foreign, folder).unwrap();
        fs::remove_file(folder.join("profile-preferences.writer.lock")).unwrap();
        let unrelated = temp.path().join("unrelated");
        fs::write(&unrelated, b"peer").unwrap();
        symlink(&unrelated, folder.join("segment_1.ts")).unwrap();
        assert!(engine.active_owned_manifest(&row).is_some());
        assert!(engine.delete_recording(&row.id, true).is_err());
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert_eq!(fs::read(&unrelated).unwrap(), b"peer");
        fs::remove_file(folder.join("segment_1.ts")).unwrap();
        fs::write(folder.join("foreign.txt"), b"unowned").unwrap();
        assert!(DvrEngine::remove_owned_flat_recording_files(folder).is_err());
        assert!(manifest.is_file());
        assert!(engine.delete_recording(&row.id, true).is_err());
        assert_eq!(fs::read(folder.join("foreign.txt")).unwrap(), b"unowned");
        fs::remove_file(folder.join("foreign.txt")).unwrap();
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 1);
        assert!(!folder.exists());
        assert_eq!(fs::read(&unrelated).unwrap(), b"peer");
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn cleanup_pending_receipt_survives_each_crash_cut_and_exact_retry() {
        for fault in [
            CleanupFault::AfterIntent,
            CleanupFault::AfterFirstUnlink,
            CleanupFault::BeforeFinalCommit,
            CleanupFault::ForeignAfterEnumeration,
            CleanupFault::DirectorySyncRefused,
            CleanupFault::ParentSyncRefused,
        ] {
            let temp = TempDir::new("cleanup-pending-crash-cut");
            let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
            let row = owned_cleanup_fixture(&engine, "pending", "Pending", now_secs() - 10);
            let folder = PathBuf::from(row.file_path.as_deref().unwrap())
                .parent()
                .unwrap()
                .to_path_buf();
            engine.recordings.lock().unwrap().push(row.clone());
            engine.save_recordings_internal().unwrap();
            *engine.cleanup_fault.lock().unwrap() = Some(fault);
            assert!(engine.delete_recording(&row.id, true).is_err());
            let retained = engine.get_recordings().remove(0);
            assert_eq!(retained.status, RecordingStatus::Failed);
            assert_eq!(retained.error_message.as_deref(), Some(CLEANUP_PENDING));
            assert!(retained.cleanup_intent.is_some());
            let raw = fs::read(engine.dir.as_ref().unwrap().join(RECORDINGS_FILE)).unwrap();
            let persisted: Vec<Recording> = serde_json::from_slice(&raw).unwrap();
            assert_eq!(persisted[0].cleanup_intent, retained.cleanup_intent);
            assert!(engine.append_segment(&row.id, &[0x47; 188], 2.0).is_err());
            if fault == CleanupFault::AfterIntent {
                assert!(folder.join("playlist.m3u8").is_file());
                assert!(folder.join("segment_0.ts").is_file());
            }
            if fault == CleanupFault::AfterFirstUnlink {
                assert!(folder.join("playlist.m3u8").is_file());
                assert!(!folder.join("segment_0.ts").exists());
            }
            if fault == CleanupFault::DirectorySyncRefused {
                assert!(folder.is_dir());
                assert_eq!(fs::read_dir(&folder).unwrap().count(), 0);
            }
            if fault == CleanupFault::ParentSyncRefused {
                assert!(!folder.exists());
            }
            if fault == CleanupFault::BeforeFinalCommit {
                assert!(!folder.exists());
                fs::remove_dir(
                    engine
                        .dir
                        .as_ref()
                        .unwrap()
                        .join(format!("{RECORDINGS_FILE}.tmp")),
                )
                .unwrap();
            }
            let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
            let pending = cold.get_recordings().remove(0);
            assert_eq!(pending.error_message.as_deref(), Some(CLEANUP_PENDING));
            assert!(pending.cleanup_intent.is_some());
            assert!(cold.get_storage_info_checked().is_err());
            if fault == CleanupFault::ForeignAfterEnumeration {
                let foreign = folder.join("foreign-after-admission.txt");
                assert_eq!(fs::read(&foreign).unwrap(), b"authored foreign entry");
                assert!(cold.delete_recording(&row.id, true).is_err());
                assert_eq!(fs::read(&foreign).unwrap(), b"authored foreign entry");
                fs::remove_file(foreign).unwrap();
            }
            cold.delete_recording(&row.id, true).unwrap();
            assert!(!folder.exists());
            assert!(cold.get_recordings().is_empty());
            let final_cold = DvrEngine::new(Some(temp.path().to_path_buf()));
            assert!(final_cold.get_recordings().is_empty());
        }
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn pending_cleanup_refuses_replaced_same_name_identity_and_preserves_foreign_bytes() {
        let temp = TempDir::new("cleanup-pending-replaced-file");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = owned_cleanup_fixture(&engine, "replaced", "Pending", now_secs());
        let folder = PathBuf::from(row.file_path.as_deref().unwrap())
            .parent()
            .unwrap()
            .to_path_buf();
        engine.recordings.lock().unwrap().push(row.clone());
        engine.save_recordings_internal().unwrap();
        *engine.cleanup_fault.lock().unwrap() = Some(CleanupFault::AfterIntent);
        assert!(engine.delete_recording(&row.id, true).is_err());
        let segment = folder.join("segment_0.ts");
        let saved = temp.path().join("saved-original-segment");
        fs::rename(&segment, &saved).unwrap();
        fs::write(&segment, b"unrelated replacement").unwrap();
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert!(cold.delete_recording(&row.id, true).is_err());
        assert_eq!(fs::read(&segment).unwrap(), b"unrelated replacement");
        assert!(cold.get_recordings()[0].cleanup_intent.is_some());
        fs::remove_file(&segment).unwrap();
        fs::rename(saved, &segment).unwrap();
        // Rename keeps file identity and modification time; exact retry can finish.
        cold.delete_recording(&row.id, true).unwrap();
        assert!(!folder.exists());
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn fresh_cleanup_refuses_newer_durable_collection_before_pending_intent() {
        let temp = TempDir::new("cleanup-fresh-metadata-replaced");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.auto_delete_unprotected = true;
        cfg.retention_days = 1;
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 0;
        engine.save_config(cfg).unwrap();
        let row = owned_cleanup_fixture(&engine, "old-owner", "Old owner", now_secs() - 2 * 86_400);
        let original_media = PathBuf::from(row.file_path.as_deref().unwrap());
        engine.recordings.lock().unwrap().push(row.clone());
        engine.save_recordings_internal().unwrap();

        // Non-cooperating metadata changed after the stale engine read. It
        // must not be overwritten by the fresh pending-intent transaction.
        let metadata = engine.dir.as_ref().unwrap().join(RECORDINGS_FILE);
        let mut newer: Vec<Recording> =
            serde_json::from_slice(&fs::read(&metadata).unwrap()).unwrap();
        let peer = owned_cleanup_fixture(&engine, "peer", "Peer", now_secs());
        let peer_media = PathBuf::from(peer.file_path.as_deref().unwrap());
        newer[0].is_protected = true;
        newer.push(peer);
        let newer_raw = serde_json::to_vec_pretty(&newer).unwrap();
        fs::write(&metadata, &newer_raw).unwrap();

        assert!(engine.delete_recording(&row.id, true).is_err());
        assert!(engine.check_storage_and_cleanup().is_err());
        assert_eq!(fs::read(&metadata).unwrap(), newer_raw);
        assert_eq!(fs::read(&original_media).unwrap(), CLEANUP_MANIFEST);
        assert_eq!(
            fs::read(original_media.parent().unwrap().join("segment_0.ts")).unwrap(),
            CLEANUP_SEGMENT
        );
        assert_eq!(fs::read(&peer_media).unwrap(), CLEANUP_MANIFEST);
        assert_eq!(
            fs::read(peer_media.parent().unwrap().join("segment_0.ts")).unwrap(),
            CLEANUP_SEGMENT
        );
        let still = engine.get_recordings().remove(0);
        assert!(still.cleanup_intent.is_none());
        assert_eq!(still.status, RecordingStatus::Completed);
        assert!(!metadata
            .with_file_name(format!("{RECORDINGS_FILE}.tmp"))
            .exists());
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn pending_cleanup_refuses_newer_metadata_receipt_before_resuming() {
        let temp = TempDir::new("cleanup-pending-metadata-replaced");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = owned_cleanup_fixture(&engine, "pending", "Pending", now_secs());
        let original_media = PathBuf::from(row.file_path.as_deref().unwrap());
        engine.recordings.lock().unwrap().push(row.clone());
        engine.save_recordings_internal().unwrap();
        *engine.cleanup_fault.lock().unwrap() = Some(CleanupFault::AfterIntent);
        assert!(engine.delete_recording(&row.id, true).is_err());
        let metadata = engine.dir.as_ref().unwrap().join(RECORDINGS_FILE);
        let mut newer: Vec<Recording> =
            serde_json::from_slice(&fs::read(&metadata).unwrap()).unwrap();
        let peer = owned_cleanup_fixture(&engine, "peer", "Peer", now_secs());
        let peer_media = PathBuf::from(peer.file_path.as_deref().unwrap());
        newer.push(peer);
        let newer_raw = serde_json::to_vec_pretty(&newer).unwrap();
        fs::write(&metadata, &newer_raw).unwrap();
        assert!(engine.delete_recording(&row.id, true).is_err());
        assert_eq!(fs::read(&metadata).unwrap(), newer_raw);
        assert!(original_media.is_file() && peer_media.is_file());
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        cold.delete_recording(&row.id, true).unwrap();
        assert!(!original_media.exists() && peer_media.is_file());
        assert_eq!(cold.get_recordings()[0].id, "peer");
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn pending_absence_refuses_replaced_parent_and_never_claims_external_rename_freed_bytes() {
        let temp = TempDir::new("cleanup-absent-parent-receipt");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let row = owned_cleanup_fixture(&engine, "pending-parent", "Pending parent", now_secs());
        let folder = PathBuf::from(row.file_path.as_deref().unwrap())
            .parent()
            .unwrap()
            .to_path_buf();
        let parent = folder.parent().unwrap().to_path_buf();
        let saved_parent = temp.path().join("saved-original-parent");
        engine.recordings.lock().unwrap().push(row.clone());
        engine.save_recordings_internal().unwrap();
        *engine.cleanup_fault.lock().unwrap() = Some(CleanupFault::AfterIntent);
        assert!(engine.delete_recording(&row.id, true).is_err());
        fs::rename(&parent, &saved_parent).unwrap();
        fs::create_dir(&parent).unwrap();
        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert!(cold.delete_recording(&row.id, true).is_err());
        assert!(cold.get_recordings()[0].cleanup_intent.is_some());
        let saved_folder = saved_parent.join(folder.file_name().unwrap());
        assert!(saved_folder.join("playlist.m3u8").is_file());
        // Restore the exact parent identity but move the original recording
        // elsewhere. An explicit retry may resolve only the original path;
        // it must not erase the moved files or claim their bytes were freed.
        fs::remove_dir(&parent).unwrap();
        fs::rename(&saved_parent, &parent).unwrap();
        let moved = temp.path().join("externally-moved-recording");
        fs::rename(&folder, &moved).unwrap();
        cold.delete_recording(&row.id, true).unwrap();
        assert!(cold.get_recordings().is_empty());
        assert_eq!(
            fs::read(moved.join("playlist.m3u8")).unwrap(),
            CLEANUP_MANIFEST
        );
        assert_eq!(
            fs::read(moved.join("segment_0.ts")).unwrap(),
            CLEANUP_SEGMENT
        );
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn quota_uses_exact_file_bytes_not_inflated_persisted_size() {
        let temp = TempDir::new("cleanup-actual-quota");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut cfg = engine.get_config();
        cfg.auto_delete_unprotected = false;
        cfg.min_free_disk_space_bytes = 0;
        cfg.max_storage_bytes = 2 * CLEANUP_BYTES;
        engine.save_config(cfg.clone()).unwrap();
        let mut old = owned_cleanup_fixture(&engine, "old", "Old", now_secs() - 60);
        let current = owned_cleanup_fixture(&engine, "current", "Current", now_secs());
        old.file_size_bytes = CLEANUP_BYTES * 100;
        let old_manifest = PathBuf::from(old.file_path.as_deref().unwrap());
        *engine.recordings.lock().unwrap() = vec![old, current];
        engine.save_recordings_internal().unwrap();
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 0);
        assert!(old_manifest.is_file());
        cfg.max_storage_bytes = CLEANUP_BYTES;
        engine.save_config(cfg).unwrap();
        assert_eq!(engine.check_storage_and_cleanup().unwrap(), 1);
        assert!(!old_manifest.exists());
        assert_eq!(engine.get_recordings()[0].id, "current");
    }

    #[test]
    fn quota_cleanup_removes_oldest_and_does_not_overshoot_after_retention() {
        let temp = TempDir::new("cleanup-oldest-first");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.auto_delete_unprotected = true;
        config.retention_days = 7;
        config.max_storage_bytes = 2 * CLEANUP_BYTES;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();
        let now = now_secs();
        let media_root = PathBuf::from(engine.get_config().storage_path);
        let media_path = |id: &str| {
            media_root
                .join("Channel")
                .join("2026")
                .join(format!("{}_{}", safe_name(id), id))
                .join("playlist.m3u8")
        };
        let fixture = |id: &str, age: i64, protected: bool| {
            let mut row = owned_cleanup_fixture(&engine, id, id, now - age);
            row.is_protected = protected;
            row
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
        engine.save_recordings_internal().unwrap();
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
        engine.save_recordings_internal().unwrap();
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
        let media_root = PathBuf::from(engine.get_config().storage_path);
        let media_path = |id: &str| {
            media_root
                .join("Channel")
                .join("2026")
                .join(format!("{}_{}", safe_name(id), id))
                .join("playlist.m3u8")
        };
        let fixture = |id: &str, age_days: i64, rule: Option<&str>, protected: bool| {
            let mut row = owned_cleanup_fixture(&engine, id, id, now - age_days * 86_400);
            row.series_rule_id = rule.map(str::to_owned);
            row.is_protected = protected;
            row.created_at = now - 21 * 86_400;
            row
        };
        *engine.recordings.lock().unwrap() = vec![
            fixture("completed-today", 0, None, false),
            fixture("global-older", 8, None, false),
            fixture("short-lived-series", 2, Some("keep-one-day"), false),
            fixture("protected-series", 2, Some("keep-one-day"), true),
            fixture("archived-series", 14, Some("keep-forever"), false),
        ];
        engine.save_recordings_internal().unwrap();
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
        for kept in ["completed-today", "protected-series", "archived-series"] {
            assert_eq!(fs::read(media_path(kept)).unwrap(), CLEANUP_MANIFEST);
        }
        for expired in ["global-older", "short-lived-series"] {
            assert!(!media_path(expired).exists());
        }
    }

    #[test]
    fn dvr_075_series_retention_then_quota_preserves_exact_protected_owners_after_restart() {
        let temp = TempDir::new("dvr-075-retention-quota-restart");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.auto_delete_unprotected = true;
        config.retention_days = 0;
        config.max_storage_bytes = CLEANUP_BYTES * 3;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();

        let now = now_secs();
        let rule = SeriesRule {
            id: "dvr-075-series".into(),
            title: "Authored DVR series".into(),
            channel_id: None,
            record_type: "all_episodes".into(),
            padding_start_mins: 1,
            padding_end_mins: 1,
            retention_days: None,
            keep_max_episodes: Some(1),
            is_active: true,
            created_at: now,
        };
        engine.save_rule(rule.clone()).unwrap();

        let mut series_old = owned_cleanup_fixture(&engine, "series-old", "Series old", now - 300);
        series_old.series_rule_id = Some(rule.id.clone());
        let mut series_new = owned_cleanup_fixture(&engine, "series-new", "Series new", now - 100);
        series_new.series_rule_id = Some(rule.id.clone());
        let mut series_protected =
            owned_cleanup_fixture(&engine, "series-protected", "Series protected", now - 200);
        series_protected.series_rule_id = Some(rule.id.clone());
        series_protected.is_protected = true;
        let quota_old = owned_cleanup_fixture(&engine, "quota-old", "Quota old", now - 400);
        let quota_new = owned_cleanup_fixture(&engine, "quota-new", "Quota new", now - 50);
        let path_for = |row: &Recording| PathBuf::from(row.file_path.as_deref().unwrap());
        let series_old_path = path_for(&series_old);
        let series_new_path = path_for(&series_new);
        let series_protected_path = path_for(&series_protected);
        let quota_old_path = path_for(&quota_old);
        let quota_new_path = path_for(&quota_new);
        *engine.recordings.lock().unwrap() = vec![
            series_old,
            series_new,
            series_protected,
            quota_old,
            quota_new,
        ];
        engine.save_recordings_internal().unwrap();

        let retention = engine.evaluate_series_rules_with_recording_sources(
            Vec::new(),
            &crate::sources::Store::new(Some(temp.path().join("sources"))),
        );
        assert!(retention.retention_changed);
        assert!(!retention.retention_pending);
        assert!(!series_old_path.exists());
        assert!(series_new_path.is_file());
        assert!(series_protected_path.is_file());
        assert!(quota_old_path.is_file());
        assert!(quota_new_path.is_file());
        let mut after_rule = engine.get_recordings();
        after_rule.sort_by(|left, right| left.id.cmp(&right.id));
        assert_eq!(
            after_rule
                .iter()
                .map(|row| row.id.as_str())
                .collect::<Vec<_>>(),
            ["quota-new", "quota-old", "series-new", "series-protected"]
        );

        let cold = DvrEngine::new(Some(temp.path().to_path_buf()));
        assert!(cold
            .get_recordings()
            .iter()
            .all(|row| row.id != "series-old"));
        assert!(cold
            .get_recordings()
            .iter()
            .any(|row| row.id == "quota-old"));
        let removed = cold.check_storage_and_cleanup().unwrap();
        assert_eq!(removed, 1);
        assert!(!quota_old_path.exists());
        assert!(series_new_path.is_file());
        assert!(series_protected_path.is_file());
        assert!(quota_new_path.is_file());

        let mut after_quota = cold.get_recordings();
        after_quota.sort_by(|left, right| left.id.cmp(&right.id));
        assert_eq!(
            after_quota
                .iter()
                .map(|row| row.id.as_str())
                .collect::<Vec<_>>(),
            ["quota-new", "series-new", "series-protected"]
        );
        assert!(after_quota
            .iter()
            .find(|row| row.id == "series-protected")
            .is_some_and(|row| row.is_protected));
        let restarted = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut persisted = restarted.get_recordings();
        persisted.sort_by(|left, right| left.id.cmp(&right.id));
        assert_eq!(
            persisted
                .iter()
                .map(|row| row.id.as_str())
                .collect::<Vec<_>>(),
            ["quota-new", "series-new", "series-protected"]
        );
        assert!(persisted
            .iter()
            .find(|row| row.id == "series-protected")
            .is_some_and(|row| row.is_protected));
    }

    #[test]
    fn cleanup_persistence_failure_keeps_recording_and_media_file() {
        let temp = TempDir::new("cleanup_persist_failure");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let mut config = engine.get_config();
        config.auto_delete_unprotected = true;
        config.retention_days = 1;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();
        let row = owned_cleanup_fixture(
            &engine,
            "rec_keep_on_persist_failure",
            "Expired recording",
            now_secs() - 3 * 86_400,
        );
        let media_file = PathBuf::from(row.file_path.as_deref().unwrap());
        engine.recordings.lock().unwrap().push(row);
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
    fn series_storage_failure_is_not_a_no_match_and_retry_deduplicates() {
        let temp = TempDir::new("series-retry-storage");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rule = SeriesRule {
            id: "rule".into(),
            title: "Show".into(),
            channel_id: None,
            record_type: "all_episodes".into(),
            padding_start_mins: 0,
            padding_end_mins: 0,
            retention_days: None,
            keep_max_episodes: None,
            is_active: true,
            created_at: 1,
        };
        let rows: Vec<_> = (0..2)
            .map(|i| ProgrammeCandidate {
                channel_id: "channel".into(),
                channel_name: "Channel".into(),
                channel_logo: None,
                programme_id: format!("programme-{i}"),
                title: format!("Show {i}"),
                description: None,
                start_time: 1_900_000_000 + i * 100,
                end_time: 1_900_000_060 + i * 100,
                is_new: None,
                is_repeat: None,
            })
            .collect();
        let failure_path = temp
            .path()
            .join("dvr")
            .join(format!("{RECORDINGS_FILE}.tmp"));
        let indexed: Vec<_> = rows.iter().enumerate().collect();
        let result =
            DvrEngine::evaluate_series_rules_with(&indexed, std::slice::from_ref(&rule), |p, r| {
                let result = engine.schedule_series_candidate(p, r);
                if p.programme_id == "programme-0" && result.is_ok() {
                    fs::create_dir(&failure_path).unwrap();
                }
                result
            });
        assert_eq!(result.retryable, vec![1]);
        assert_eq!(result.recordings.len(), 1);
        let first = engine.get_recordings();
        assert_eq!(first.len(), 1);
        fs::remove_dir(&failure_path).unwrap();
        let retried = engine.evaluate_series_rules_without_retention(&indexed, &[rule]);
        assert!(retried.retryable.is_empty() && retried.rejected.is_empty());
        assert_eq!(retried.recordings.len(), 2);
        assert_eq!(retried.recordings[0].recording.id, first[0].id);
        assert_eq!(engine.get_recordings().len(), 2);
        assert_eq!(
            DvrEngine::new(Some(temp.path().to_path_buf()))
                .get_recordings()
                .len(),
            2
        );
    }

    #[test]
    fn permanent_series_owner_rejection_does_not_starve_later_rows() {
        let temp = TempDir::new("series-owner-rejected");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let rule = SeriesRule {
            id: "rule".into(),
            title: "Show".into(),
            channel_id: None,
            record_type: "all_episodes".into(),
            padding_start_mins: 0,
            padding_end_mins: 0,
            retention_days: None,
            keep_max_episodes: None,
            is_active: true,
            created_at: 1,
        };
        let rows: Vec<_> = (0..2)
            .map(|i| ProgrammeCandidate {
                channel_id: "channel".into(),
                channel_name: "Channel".into(),
                channel_logo: None,
                programme_id: format!("programme-{i}"),
                title: format!("Show {i}"),
                description: None,
                start_time: 1_900_000_000 + i * 100,
                end_time: 1_900_000_060 + i * 100,
                is_new: None,
                is_repeat: None,
            })
            .collect();
        let indexed: Vec<_> = rows.iter().enumerate().collect();
        let result = DvrEngine::evaluate_series_rules_with(&indexed, &[rule], |p, r| {
            if p.programme_id == "programme-0" {
                return Err(IngestError::new(
                    ErrorCode::OwnerMismatch,
                    "Owner mismatch.",
                ));
            }
            engine.schedule_series_candidate(p, r)
        });
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].index, 0);
        assert_eq!(result.rejected[0].reason, "owner_mismatch");
        assert!(result.retryable.is_empty());
        assert_eq!(result.recordings.len(), 1);
        assert_eq!(engine.get_recordings().len(), 1);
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
        crate::fetch::test_support::run(async {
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
    fn stalker_schedules_never_enter_generic_recording_persistence() {
        let temp = TempDir::new("stalker-schedule-refusal");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let start = now_secs() + 60;
        let channel = "pl-fixture~stalker-live_3a_7";
        assert!(stalker_recording_channel_id(channel));
        assert!(!stalker_recording_channel_id("pl-fixture~ordinary"));
        for raw in [
            "stalker://old",
            "stalker-vod://old",
            "stalker-catchup://old",
            "stalker-owned://pl-fixture/live/7?publication=1",
            "stalker-owned-catchup://pl-fixture/live/7?publication=1&start=1&duration=1",
        ] {
            assert!(stalker_recording_stream(raw));
        }
        assert!(!stalker_recording_stream("https://example.com/stream.m3u8"));
        assert!(engine
            .schedule_recording(
                channel.into(),
                "Live".into(),
                None,
                None,
                "Programme".into(),
                None,
                start,
                start + 60,
                Some(0),
                Some(0),
                None
            )
            .is_err());
        assert!(engine.recordings.lock().unwrap().is_empty());
        for legacy in ["stalker-7", "pl-fixture~stalker-7-0"] {
            assert!(stalker_recording_channel_id(legacy));
            assert!(engine
                .start_live_hls_recording(
                    legacy.into(),
                    "Live".into(),
                    None,
                    None,
                    "Programme".into(),
                    None,
                    None,
                    Some("https://example.com/stream.m3u8".into())
                )
                .is_err());
            assert!(engine
                .schedule_recording(
                    legacy.into(),
                    "Live".into(),
                    None,
                    None,
                    "Programme".into(),
                    None,
                    start,
                    start + 60,
                    Some(0),
                    Some(0),
                    None
                )
                .is_err());
        }
        assert!(engine
            .start_live_hls_recording(
                channel.into(),
                "Live".into(),
                None,
                None,
                "Programme".into(),
                None,
                None,
                Some("https://example.com/stream.m3u8".into())
            )
            .is_err());
        assert!(DvrEngine::new(Some(temp.path().to_path_buf()))
            .recordings
            .lock()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn unreadable_source_authority_refuses_both_series_candidate_families_before_persistence() {
        let dir = TempDir::new("series-unreadable-source");
        let engine = DvrEngine::new(Some(dir.path().to_path_buf()));
        let store = crate::sources::Store::new(None);
        let now = now_secs();
        engine
            .save_rule(SeriesRule {
                id: "rule-1".into(),
                title: "Show".into(),
                channel_id: None,
                record_type: "all".into(),
                padding_start_mins: 0,
                padding_end_mins: 0,
                retention_days: None,
                keep_max_episodes: Some(1),
                is_active: true,
                created_at: now,
            })
            .unwrap();
        let candidates = vec!["xt-one~7", "pl-one~ordinary"]
            .into_iter()
            .map(|id| ProgrammeCandidate {
                channel_id: id.into(),
                channel_name: "Channel".into(),
                channel_logo: None,
                programme_id: id.into(),
                title: "Show".into(),
                description: None,
                start_time: now + 60,
                end_time: now + 120,
                is_new: None,
                is_repeat: None,
            })
            .collect();
        let result = engine.evaluate_series_rules_with_recording_sources(candidates, &store);
        assert_eq!(result.retryable, vec![0, 1]);
        assert!(result.retention_pending);
        assert!(result.recordings.is_empty());
        assert!(engine.recordings.lock().unwrap().is_empty());
        assert!(DvrEngine::new(Some(dir.path().to_path_buf()))
            .recordings
            .lock()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn historical_stalker_due_never_captures_rebound_generic_url() {
        let temp = TempDir::new("stalker-historical-due");
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()));
        let start = now_secs() + 60;
        let row = engine
            .schedule_recording(
                "pl-old~ordinary".into(),
                "Live".into(),
                None,
                None,
                "Programme".into(),
                None,
                start,
                start + 60,
                Some(0),
                Some(0),
                None,
            )
            .unwrap();
        // Ordinary positive control, followed by a captured historical legacy
        // row as persisted by a pre-owner version. No network is started.
        engine.bind_scheduled_sources(vec![ScheduledSourceBinding {
            recording_id: row.id.clone(),
            channel_id: row.channel_id.clone(),
            stream_url: "https://example.com/stream.m3u8".into(),
        }]);
        assert!(!engine.rebound_scheduled_urls.lock().unwrap().is_empty());
        engine.recordings.lock().unwrap()[0].channel_id = "pl-old~stalker-7-0".into();
        engine.tick(start).unwrap();
        let rows = engine.recordings.lock().unwrap();
        assert_eq!(rows[0].status, RecordingStatus::Failed);
        assert!(engine.active_captures.lock().unwrap().is_empty());
        assert!(engine.rebound_scheduled_urls.lock().unwrap().is_empty());
        assert!(engine.scheduled_urls.lock().unwrap().is_empty());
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
    fn scheduled_xtream_cold_owner_admission_rejects_reconnect_disabled_and_unbound_without_raw_url(
    ) {
        use crate::{sources, xtream};
        let temp = TempDir::new("scheduled-provider-owned");
        let source_dir = temp.path().join("sources");
        let store = sources::Store::new(Some(source_dir.clone()));
        let providers = xtream::Providers::new(Some(source_dir.clone()))
            .with_source_authority(store.xtream_authority());
        let source = "xt-scheduled-fixture";
        let channel = format!("{source}~101");
        let owner = xtream::tests::bind_live_schedule_fixture(
            &providers,
            &store,
            source,
            "fixture-first-secret",
            "Fixture programme channel",
        );
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()))
            .with_xtream_providers(providers.clone());
        let mut config = engine.get_config();
        config.auto_delete_unprotected = false;
        config.min_free_disk_space_bytes = 0;
        engine.save_config(config).unwrap();
        let start = now_secs() + 3600;
        let schedule = |engine: &DvrEngine,
                        offset: i64,
                        title: &str,
                        binding: Option<xtream::ScheduledXtreamOwner>| {
            engine
                .schedule_recording_owned(
                    channel.clone(),
                    "Fixture channel".into(),
                    None,
                    None,
                    title.into(),
                    None,
                    start + offset,
                    start + offset + 60,
                    Some(0),
                    Some(0),
                    None,
                    binding,
                    true,
                )
                .unwrap()
        };
        let cold = schedule(&engine, 0, "Cold exact owner", Some(owner.clone()));
        let renamed = schedule(&engine, 60, "Channel changed", Some(owner.clone()));
        let changed = schedule(&engine, 120, "Stale account", Some(owner.clone()));
        let legacy = schedule(&engine, 240, "Legacy unbound", None);
        engine.register_scheduled_stream_url(
            &changed.id,
            "https://example.com/live/fixture-dvr-user/wrong-secret/101.m3u8".into(),
        );
        engine.bind_scheduled_sources(vec![ScheduledSourceBinding {
            recording_id: changed.id.clone(),
            channel_id: channel.clone(),
            stream_url: "https://example.com/wrong-secret.m3u8".into(),
        }]);
        assert!(engine.scheduled_urls.lock().unwrap().is_empty());
        assert!(engine.rebound_scheduled_urls.lock().unwrap().is_empty());
        let disk = temp.path().join("dvr").join(RECORDINGS_FILE);
        let document = fs::read_to_string(&disk).unwrap();
        assert!(document.contains("scheduledXtreamOwner"));
        for secret in [
            "fixture-first-secret",
            "fixture-dvr-user",
            "wrong-secret",
            "https://",
            "xtream://",
        ] {
            assert!(!document.contains(secret));
        }
        drop(engine);
        drop(providers);
        drop(store);
        let store = sources::Store::new(Some(source_dir.clone()));
        let providers = xtream::Providers::new(Some(source_dir))
            .with_source_authority(store.xtream_authority());
        providers.recover_source_transaction(&store).unwrap();
        store.initialize_xtream_authority().unwrap();
        let engine = DvrEngine::new(Some(temp.path().to_path_buf()))
            .with_xtream_providers(providers.clone());
        // No UI bind and no runtime worker: this exercises durable native
        // capture admission and manifest creation, not network/media capture.
        engine.tick(start).unwrap();
        let find = |id: &str| {
            engine
                .get_recordings()
                .into_iter()
                .find(|row| row.id == id)
                .unwrap()
        };
        assert_eq!(find(&cold.id).status, RecordingStatus::Recording);
        assert!(find(&cold.id).file_path.is_some());
        xtream::tests::refresh_live_schedule_fixture(
            &providers,
            source,
            "Different reused channel",
        );
        engine.tick(start + 60).unwrap();
        let changed_channel = find(&renamed.id);
        assert_eq!(changed_channel.status, RecordingStatus::Failed);
        assert!(changed_channel
            .error_message
            .as_deref()
            .unwrap()
            .contains("channel changed"));
        assert!(changed_channel.file_path.is_none());
        xtream::tests::refresh_live_schedule_fixture(
            &providers,
            source,
            "Fixture programme channel",
        );
        let replacement = xtream::tests::bind_live_schedule_fixture(
            &providers,
            &store,
            source,
            "fixture-second-secret",
            "Fixture programme channel",
        );
        engine.tick(start + 120).unwrap();
        let refused = find(&changed.id);
        assert_eq!(refused.status, RecordingStatus::Failed);
        assert!(refused
            .error_message
            .as_deref()
            .unwrap()
            .contains("account changed"));
        assert!(refused.file_path.is_none());
        engine.tick(start + 240).unwrap();
        let unbound = find(&legacy.id);
        assert_eq!(unbound.status, RecordingStatus::Failed);
        assert!(unbound
            .error_message
            .as_deref()
            .unwrap()
            .contains("no verified provider account binding"));
        let disabled = schedule(
            &engine,
            360,
            "Disabled before due",
            Some(replacement.clone()),
        );
        let active = store.xtream_row(source).unwrap().unwrap();
        let mut off = active.clone();
        off.enabled = false;
        store
            .xtream_row_transaction(source, Some(&active), Some(&off), || Ok(()))
            .unwrap();
        engine.tick(start + 360).unwrap();
        let disabled = find(&disabled.id);
        assert_eq!(disabled.status, RecordingStatus::Failed);
        assert!(disabled
            .error_message
            .as_deref()
            .unwrap()
            .contains("disabled"));
        assert!(disabled.file_path.is_none());
        // Re-enable same account, schedule, then remove before due. The old
        // encrypted vault and bound cache still cannot authorize capture.
        store
            .xtream_row_transaction(source, Some(&off), Some(&active), || Ok(()))
            .unwrap();
        let removed = schedule(&engine, 480, "Removed before due", Some(replacement));
        store
            .xtream_row_transaction(source, Some(&active), None, || Ok(()))
            .unwrap();
        engine.tick(start + 480).unwrap();
        assert_eq!(find(&removed.id).status, RecordingStatus::Failed);
        assert!(find(&removed.id)
            .error_message
            .as_deref()
            .unwrap()
            .contains("no longer configured"));
        let disk_rows: Vec<Recording> =
            serde_json::from_str(&fs::read_to_string(disk).unwrap()).unwrap();
        assert!(disk_rows.iter().any(|row| row.id == changed.id
            && row.status == RecordingStatus::Failed
            && row.file_path.is_none()));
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
            stop_current(&engine, &empty.id).unwrap().status,
            RecordingStatus::Failed
        );
        crate::fetch::test_support::run(async {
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
        assert_eq!(stop_current(&engine, &first.id).unwrap().duration_secs, 7);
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
        crate::fetch::test_support::run(async {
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
        let finalized = fs::read(rec.file_path.as_ref().unwrap()).unwrap();
        assert!(finalized.starts_with(&on_disk));
        assert!(finalized.ends_with(b"#EXT-X-ENDLIST\n"));
        let saved = engine.get_recordings()[0].clone();
        assert_eq!(saved.status, RecordingStatus::Failed);
        assert_eq!(saved.duration_secs, 18);
        assert!(saved.has_partial_footage());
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
