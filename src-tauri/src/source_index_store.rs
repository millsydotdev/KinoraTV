//! Private on-disk storage for user-supplied Source Index reports. Reports include URLs that may
//! carry tokens, so the webview must never persist them in JavaScript-readable browser storage.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};
use crate::{source_index, sources};

const FILE_NAME: &str = "source-indexes.json";
const MAX_FILE_BYTES: usize = 32 * 1024 * 1024;
const MAX_INDEXES: usize = 32;
const MAX_ENTRIES: usize = 5000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSourceIndex {
    pub id: String,
    #[serde(flatten)]
    pub report: source_index::SourceIndexReport,
}

pub struct Store {
    dir: Option<PathBuf>,
    read_only: Mutex<bool>,
    writing: Mutex<()>,
}

fn storage_error() -> IngestError {
    IngestError::new(
        ErrorCode::Storage,
        "Saved source indexes could not be read or written safely.",
    )
}

fn public_url(url: &str) -> bool {
    !url.is_empty() && url.len() <= 2048 && fetch::check_url(url, &Policy::source_index()).is_ok()
}

fn valid(indexes: &[SavedSourceIndex]) -> bool {
    indexes.len() <= MAX_INDEXES
        && indexes.iter().all(|index| {
            let id_ok = index.id.strip_prefix("sidx-").is_some_and(|suffix| {
                !suffix.is_empty()
                    && suffix
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            });
            id_ok
                && index.report.title.chars().count() <= 256
                && index.report.fetched_at >= 0
                && public_url(&index.report.source_url)
                && public_url(&index.report.resolved_url)
                && index.report.entries.len() <= MAX_ENTRIES
                && index.report.entries.iter().all(|entry| {
                    entry.id.chars().count() <= 128
                        && entry.name.chars().count() <= 256
                        && entry.category.chars().count() <= 128
                        && entry
                            .country
                            .as_ref()
                            .is_none_or(|v| v.chars().count() <= 64)
                        && public_url(&entry.url)
                })
        })
}

impl Store {
    /// `dir` is the private `<app data>/sources` directory shared with saved playlists and guides.
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self {
            dir,
            read_only: Mutex::new(false),
            writing: Mutex::new(()),
        }
    }

    fn mark_read_only(&self) {
        *self.read_only.lock().unwrap_or_else(|p| p.into_inner()) = true;
    }

    pub fn load(&self) -> Result<Vec<SavedSourceIndex>, IngestError> {
        let Some(dir) = &self.dir else {
            return Err(storage_error());
        };
        let path = dir.join(FILE_NAME);
        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => {
                self.mark_read_only();
                return Err(storage_error());
            }
        };
        if metadata.len() > MAX_FILE_BYTES as u64 {
            self.mark_read_only();
            return Err(storage_error());
        }
        let bytes = fs::read(path).map_err(|_| {
            self.mark_read_only();
            storage_error()
        })?;
        let indexes: Vec<SavedSourceIndex> = serde_json::from_slice(&bytes).map_err(|_| {
            self.mark_read_only();
            storage_error()
        })?;
        if !valid(&indexes) {
            self.mark_read_only();
            return Err(storage_error());
        }
        Ok(indexes)
    }

    pub fn save(&self, indexes: &[SavedSourceIndex]) -> Result<(), IngestError> {
        let _write = self.writing.lock().unwrap_or_else(|p| p.into_inner());
        if *self.read_only.lock().unwrap_or_else(|p| p.into_inner()) || !valid(indexes) {
            return Err(storage_error());
        }
        let dir = self.dir.as_ref().ok_or_else(storage_error)?;
        let path = dir.join(FILE_NAME);
        if path.exists() && self.load().is_err() {
            return Err(storage_error());
        }
        let bytes = serde_json::to_vec(indexes).map_err(|_| storage_error())?;
        if bytes.len() > MAX_FILE_BYTES {
            return Err(storage_error());
        }
        sources::write_atomically(dir, FILE_NAME, &bytes).map_err(|_| storage_error())
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let mut random = [0u8; 8];
            getrandom::fill(&mut random).unwrap();
            let path = std::env::temp_dir().join(format!(
                "kinora-source-indexes-{}",
                random
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect::<String>()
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

    fn sample() -> SavedSourceIndex {
        SavedSourceIndex {
            id: "sidx-test-1".into(),
            report: source_index::SourceIndexReport {
                source_url: "https://example.com/index.json?token=secret".into(),
                resolved_url: "https://example.com/index.json?token=secret".into(),
                title: "Test index".into(),
                fetched_at: 10,
                entries: vec![source_index::SourceIndexEntry {
                    id: "idx-0".into(),
                    name: "Playlist".into(),
                    url: "https://example.com/list.m3u?token=secret".into(),
                    kind: source_index::SourceIndexEntryKind::Playlist,
                    category: "General".into(),
                    country: None,
                    channels: None,
                }],
                skipped: 0,
            },
        }
    }

    #[test]
    fn stores_token_urls_in_a_private_file_and_rejects_invalid_addresses() {
        let dir = TempDir::new();
        let store = Store::new(Some(dir.0.clone()));
        let indexes = vec![sample()];
        store.save(&indexes).unwrap();
        assert_eq!(store.load().unwrap(), indexes);
        assert_eq!(
            fs::metadata(&dir.0).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(dir.0.join(FILE_NAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );

        let mut invalid = sample();
        invalid.report.entries[0].url = "http://10.0.0.1/private.m3u".into();
        assert!(store.save(&[invalid]).is_err());
    }
}
