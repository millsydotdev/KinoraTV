//! Encrypted credential storage for metadata providers and saved source addresses.
//!
//! Stores API keys and optional subscriber PINs in `<app data>/sources/.metadata.vault` and
//! encrypts saved source URLs with a separate salt. Both use PBKDF2-HMAC-SHA256 key derivation
//! and AES-256-GCM authenticated encryption. Credentials are never logged or echoed in errors.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use openssl::hash::MessageDigest;
use openssl::pkcs5::pbkdf2_hmac;
use openssl::rand::rand_bytes;
use openssl::symm::{decrypt_aead, encrypt_aead, Cipher};
use serde::{Deserialize, Serialize};

use crate::ingest::{ErrorCode, IngestError};
use crate::sources;

const VAULT_FILE: &str = ".metadata.vault";
const SALT_FILE: &str = ".metadata.salt";
const VAULT_VERSION: u32 = 1;
const VAULT_ITERATIONS: usize = 100_000;
const MAX_VAULT_PLAINTEXT_BYTES: usize = 64 * 1024 * 1024;
const MAX_VAULT_FILE_BYTES: u64 = (MAX_VAULT_PLAINTEXT_BYTES as u64) * 2 + 16 * 1024;
const MAX_SALT_FILE_BYTES: u64 = 128;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;
const AAD_BYTES: &[u8] = b"kinora-metadata-credentials-v1";
const SOURCE_URL_SALT_FILE: &str = ".source-url.salt";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MetadataCredentials {
    #[serde(default)]
    pub tmdb_api_key: String,
    #[serde(default)]
    pub tvdb_api_key: String,
    #[serde(default)]
    pub tvdb_pin: String,
    #[serde(default)]
    pub opensubtitles_api_key: String,
    #[serde(default)]
    pub media_server_tokens: BTreeMap<String, String>,
    #[serde(default)]
    pub trakt_profiles: BTreeMap<String, TraktProfileCredentials>,
    #[serde(default)]
    podcast_profiles: BTreeMap<String, String>,
}

impl MetadataCredentials {
    pub fn clear_podcast_profiles(&mut self) {
        self.podcast_profiles.clear();
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TraktProfileCredentials {
    #[serde(default)]
    pub client_secret: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub expires_at: u64,
}

#[derive(Serialize, Deserialize)]
struct VaultPayload {
    version: u32,
    nonce: String,
    ciphertext: String,
    tag: String,
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hex_decode(s: &str) -> Result<Vec<u8>, &'static str> {
    let bytes = s.as_bytes();
    if !bytes.len().is_multiple_of(2) {
        return Err("Hex string length must be even");
    }
    bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            let digit = |byte: u8| match byte {
                b'0'..=b'9' => Some(byte - b'0'),
                b'a'..=b'f' => Some(byte - b'a' + 10),
                b'A'..=b'F' => Some(byte - b'A' + 10),
                _ => None,
            };
            let high = digit(pair[0]).ok_or("Invalid hex digit")?;
            let low = digit(pair[1]).ok_or("Invalid hex digit")?;
            Ok((high << 4) | low)
        })
        .collect()
}

fn get_machine_identifier() -> Vec<u8> {
    for path in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(content) = fs::read_to_string(path) {
            let trimmed = content.trim();
            if !trimmed.is_empty() {
                return trimmed.as_bytes().to_vec();
            }
        }
    }
    let user = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "kinora-user".into());
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| "kinora-home".into());
    format!("kinora-meta-machine-{user}-{home}").into_bytes()
}

fn read_salt_file(dir: &Path, name: &str) -> Result<Option<Vec<u8>>, IngestError> {
    let failed = || {
        IngestError::new(
            ErrorCode::Storage,
            "Saved credentials key could not be verified.",
        )
    };
    let Some(file) = sources::open_regular_receipt_file(&dir.join(name), MAX_SALT_FILE_BYTES)
        .map_err(|_| failed())?
    else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.take(MAX_SALT_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| failed())?;
    if bytes.len() as u64 > MAX_SALT_FILE_BYTES {
        return Err(failed());
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| failed())?
        .trim_matches(|character: char| character.is_ascii_whitespace());
    if text.len() != 64 || !text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(failed());
    }
    let salt = hex_decode(text).map_err(|_| failed())?;
    if salt.len() != 32 {
        return Err(failed());
    }
    Ok(Some(salt))
}

fn get_or_create_salt_file(dir: &Path, name: &str) -> Result<Vec<u8>, IngestError> {
    if let Some(salt) = read_salt_file(dir, name)? {
        return Ok(salt);
    }
    let mut salt = [0u8; 32];
    rand_bytes(&mut salt).map_err(|_| {
        IngestError::new(
            ErrorCode::Network,
            "Failed to generate random salt for metadata credentials vault.",
        )
    })?;
    let hex = hex_encode(&salt);
    let _ = fs::create_dir_all(dir);
    #[cfg(unix)]
    let _ = sources::private(dir, 0o700);
    sources::write_atomically(dir, name, hex.as_bytes()).map_err(|_| {
        IngestError::new(
            ErrorCode::Network,
            "Failed to persist metadata credentials salt.",
        )
    })?;
    Ok(salt.to_vec())
}

fn get_or_create_salt(dir: &Path) -> Result<Vec<u8>, IngestError> {
    get_or_create_salt_file(dir, SALT_FILE)
}

fn derive_key(dir: &Path) -> Result<[u8; 32], IngestError> {
    let machine_id = get_machine_identifier();
    let vault_exists =
        sources::open_regular_receipt_file(&dir.join(VAULT_FILE), MAX_VAULT_FILE_BYTES)
            .map_err(|_| {
                IngestError::new(
                    ErrorCode::Storage,
                    "Saved credentials could not be read safely.",
                )
            })?
            .is_some();
    let salt = match read_salt_file(dir, SALT_FILE)? {
        Some(salt) => salt,
        None if vault_exists => {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Saved credentials key could not be verified.",
            ));
        }
        None => get_or_create_salt(dir)?,
    };
    let mut key = [0u8; 32];
    pbkdf2_hmac(
        &machine_id,
        &salt,
        VAULT_ITERATIONS,
        MessageDigest::sha256(),
        &mut key,
    )
    .map_err(|_| {
        IngestError::new(
            ErrorCode::Network,
            "Failed to derive metadata encryption key.",
        )
    })?;
    Ok(key)
}

// The producer writes exactly 64 ASCII hex characters. Permit bounded
// surrounding ASCII whitespace for existing files, never an unlimited read.
fn read_source_url_salt(dir: &Path) -> Result<Vec<u8>, IngestError> {
    const MAX_SALT_BYTES: u64 = 128;
    let failed = || IngestError::new(ErrorCode::Storage, "Saved source URL key is unavailable.");
    let file = sources::open_regular_receipt_file(&dir.join(SOURCE_URL_SALT_FILE), MAX_SALT_BYTES)
        .map_err(|_| failed())?
        .ok_or_else(failed)?;
    let mut bytes = Vec::new();
    file.take(MAX_SALT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| failed())?;
    if bytes.len() as u64 > MAX_SALT_BYTES {
        return Err(failed());
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| failed())?
        .trim_matches(|c: char| c.is_ascii_whitespace());
    if text.len() != 64 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(failed());
    }
    hex_decode(text).map_err(|_| failed())
}

fn derive_source_url_key(dir: &Path, allow_create: bool) -> Result<[u8; 32], IngestError> {
    let machine_id = get_machine_identifier();
    let salt = if allow_create {
        get_or_create_salt_file(dir, SOURCE_URL_SALT_FILE)?
    } else {
        read_source_url_salt(dir)?
    };
    let mut key = [0u8; 32];
    pbkdf2_hmac(
        &machine_id,
        &salt,
        VAULT_ITERATIONS,
        MessageDigest::sha256(),
        &mut key,
    )
    .map_err(|_| {
        IngestError::new(
            ErrorCode::Network,
            "Failed to derive source URL encryption key.",
        )
    })?;
    Ok(key)
}

pub(crate) fn seal_source_url(dir: &Path, id: &str, url: &str) -> Result<String, IngestError> {
    let key = derive_source_url_key(dir, true)?;
    let mut nonce = [0u8; NONCE_LEN];
    rand_bytes(&mut nonce).map_err(|_| {
        IngestError::new(
            ErrorCode::Network,
            "Failed to generate source URL encryption nonce.",
        )
    })?;
    let mut tag = [0u8; TAG_LEN];
    let aad = format!("kinora-source-url-v1:{id}");
    let ciphertext = encrypt_aead(
        Cipher::aes_256_gcm(),
        &key,
        Some(&nonce),
        aad.as_bytes(),
        url.as_bytes(),
        &mut tag,
    )
    .map_err(|_| IngestError::new(ErrorCode::Network, "Failed to encrypt a saved source URL."))?;
    Ok(format!(
        "kinora:v1:{}:{}:{}",
        hex_encode(&nonce),
        hex_encode(&tag),
        hex_encode(&ciphertext)
    ))
}

pub(crate) fn open_source_url(dir: &Path, id: &str, value: &str) -> Result<String, IngestError> {
    let fail = || {
        IngestError::new(
            ErrorCode::Storage,
            "A saved source URL could not be opened.",
        )
    };
    let mut parts = value.split(':');
    if parts.next() != Some("kinora") || parts.next() != Some("v1") {
        return Err(fail());
    }
    let (Some(nonce), Some(tag), Some(ciphertext), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(fail());
    };
    let (Ok(nonce), Ok(tag), Ok(ciphertext)) =
        (hex_decode(nonce), hex_decode(tag), hex_decode(ciphertext))
    else {
        return Err(fail());
    };
    if nonce.len() != NONCE_LEN || tag.len() != TAG_LEN {
        return Err(fail());
    }
    let key = derive_source_url_key(dir, false).map_err(|_| fail())?;
    let aad = format!("kinora-source-url-v1:{id}");
    let plaintext = decrypt_aead(
        Cipher::aes_256_gcm(),
        &key,
        Some(&nonce),
        aad.as_bytes(),
        &ciphertext,
        &tag,
    )
    .map_err(|_| fail())?;
    String::from_utf8(plaintext).map_err(|_| fail())
}

pub struct MetadataVault {
    dir: Option<PathBuf>,
    cached: Mutex<Option<MetadataCredentials>>,
    operation: Mutex<()>,
}

impl MetadataVault {
    pub fn new(app_dir: Option<PathBuf>) -> Self {
        let dir = app_dir.map(|d| d.join("sources"));
        if let Some(ref path) = dir {
            let _ = fs::create_dir_all(path);
            #[cfg(unix)]
            let _ = sources::private(path, 0o700);
        }
        Self {
            dir,
            cached: Mutex::new(None),
            operation: Mutex::new(()),
        }
    }

    #[cfg(test)]
    pub fn load(&self) -> MetadataCredentials {
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        self.load_unlocked().unwrap_or_default()
    }

    pub fn load_checked(&self) -> Result<MetadataCredentials, IngestError> {
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        self.load_unlocked()
    }

    fn load_unlocked(&self) -> Result<MetadataCredentials, IngestError> {
        let damaged = || {
            IngestError::new(
                ErrorCode::Storage,
                "Saved credentials could not be read safely.",
            )
        };
        {
            let guard = self.cached.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(ref c) = *guard {
                return Ok(c.clone());
            }
        }
        let Some(ref dir) = self.dir else {
            return Ok(MetadataCredentials::default());
        };
        let path = dir.join(VAULT_FILE);
        let file = match sources::open_regular_receipt_file(&path, MAX_VAULT_FILE_BYTES) {
            Ok(Some(file)) => file,
            Ok(None) => {
                return Ok(MetadataCredentials::default());
            }
            Err(_) => return Err(damaged()),
        };
        let mut bounded = Vec::new();
        file.take(MAX_VAULT_FILE_BYTES + 1)
            .read_to_end(&mut bounded)
            .map_err(|_| damaged())?;
        if bounded.len() as u64 > MAX_VAULT_FILE_BYTES {
            return Err(damaged());
        }
        let payload = serde_json::from_slice::<VaultPayload>(&bounded).map_err(|_| damaged())?;
        if payload.version != VAULT_VERSION
            || payload.ciphertext.len() > MAX_VAULT_PLAINTEXT_BYTES * 2
        {
            return Err(damaged());
        }
        let key = derive_key(dir).map_err(|_| damaged())?;
        let (Ok(nonce), Ok(ciphertext), Ok(tag)) = (
            hex_decode(&payload.nonce),
            hex_decode(&payload.ciphertext),
            hex_decode(&payload.tag),
        ) else {
            return Err(damaged());
        };
        if nonce.len() != NONCE_LEN || tag.len() != TAG_LEN {
            return Err(damaged());
        }
        let plaintext = decrypt_aead(
            Cipher::aes_256_gcm(),
            &key,
            Some(&nonce),
            AAD_BYTES,
            &ciphertext,
            &tag,
        )
        .map_err(|_| damaged())?;
        let creds =
            serde_json::from_slice::<MetadataCredentials>(&plaintext).map_err(|_| damaged())?;
        let mut guard = self.cached.lock().unwrap_or_else(|p| p.into_inner());
        *guard = Some(creds.clone());
        Ok(creds)
    }

    pub fn save_metadata(&self, mut creds: MetadataCredentials) -> Result<(), IngestError> {
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        let existing = self.load_unlocked()?;
        creds.media_server_tokens = existing.media_server_tokens;
        creds.trakt_profiles = existing.trakt_profiles;
        creds.podcast_profiles = existing.podcast_profiles;
        self.save_unlocked(creds)
    }

    fn save_unlocked(&self, creds: MetadataCredentials) -> Result<(), IngestError> {
        let clean = MetadataCredentials {
            tmdb_api_key: creds.tmdb_api_key.trim().to_string(),
            tvdb_api_key: creds.tvdb_api_key.trim().to_string(),
            tvdb_pin: creds.tvdb_pin.trim().to_string(),
            opensubtitles_api_key: creds.opensubtitles_api_key.trim().to_string(),
            media_server_tokens: creds
                .media_server_tokens
                .into_iter()
                .filter_map(|(id, token)| {
                    let id = id.trim().to_string();
                    let token = token.trim().to_string();
                    (!id.is_empty() && !token.is_empty()).then_some((id, token))
                })
                .collect(),
            trakt_profiles: validate_trakt_profiles(creds.trakt_profiles)?,
            podcast_profiles: validate_podcast_profiles(creds.podcast_profiles)?,
        };
        if let Some(ref dir) = self.dir {
            let _ = fs::create_dir_all(dir);
            #[cfg(unix)]
            let _ = sources::private(dir, 0o700);
            let key = derive_key(dir)?;
            let mut nonce = [0u8; NONCE_LEN];
            rand_bytes(&mut nonce).map_err(|_| {
                IngestError::new(ErrorCode::Network, "Failed to generate encryption nonce.")
            })?;
            let plaintext = serde_json::to_vec(&clean).map_err(|_| {
                IngestError::new(
                    ErrorCode::NotCatalogue,
                    "Metadata credential encoding failed.",
                )
            })?;
            if plaintext.len() > MAX_VAULT_PLAINTEXT_BYTES {
                return Err(IngestError::new(
                    ErrorCode::Storage,
                    "Saved data exceeds the encrypted vault limit.",
                ));
            }
            let mut tag = [0u8; TAG_LEN];
            let ciphertext = encrypt_aead(
                Cipher::aes_256_gcm(),
                &key,
                Some(&nonce),
                AAD_BYTES,
                &plaintext,
                &mut tag,
            )
            .map_err(|_| {
                IngestError::new(
                    ErrorCode::Network,
                    "Failed to encrypt metadata credentials.",
                )
            })?;
            let payload = VaultPayload {
                version: VAULT_VERSION,
                nonce: hex_encode(&nonce),
                ciphertext: hex_encode(&ciphertext),
                tag: hex_encode(&tag),
            };
            let encoded = serde_json::to_vec_pretty(&payload)
                .map_err(|_| IngestError::new(ErrorCode::NotCatalogue, "Vault encoding failed."))?;
            sources::write_atomically(dir, VAULT_FILE, &encoded).map_err(|_| {
                IngestError::new(ErrorCode::Network, "Failed to write metadata vault.")
            })?;
        }
        let mut guard = self.cached.lock().unwrap_or_else(|p| p.into_inner());
        *guard = Some(clean);
        Ok(())
    }

    pub fn media_server_tokens_are_persistent(&self) -> bool {
        self.dir.is_some()
    }

    pub fn save_media_server_tokens(
        &self,
        tokens: BTreeMap<String, String>,
    ) -> Result<(), IngestError> {
        if tokens.len() > 256
            || tokens.iter().any(|(id, token)| {
                id.trim().is_empty()
                    || id.len() > 128
                    || token.trim().is_empty()
                    || token.len() > 4096
                    || id.chars().chain(token.chars()).any(char::is_control)
            })
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Media-server credentials were not in an accepted format.",
            ));
        }
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        let mut credentials = self.load_unlocked()?;
        credentials.media_server_tokens = tokens;
        self.save_unlocked(credentials)
    }

    #[cfg(test)]
    pub fn load_media_server_tokens(&self) -> BTreeMap<String, String> {
        self.load().media_server_tokens
    }

    #[cfg(test)]
    pub fn load_trakt_profile(&self, profile_id: &str) -> Option<TraktProfileCredentials> {
        self.load_trakt_profile_checked(profile_id).ok().flatten()
    }

    pub fn load_trakt_profile_checked(
        &self,
        profile_id: &str,
    ) -> Result<Option<TraktProfileCredentials>, IngestError> {
        if !valid_profile_id(profile_id) {
            return Ok(None);
        }
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        Ok(self
            .load_unlocked()?
            .trakt_profiles
            .get(profile_id)
            .cloned())
    }

    pub fn save_trakt_profile(
        &self,
        profile_id: &str,
        credentials: TraktProfileCredentials,
    ) -> Result<(), IngestError> {
        if !valid_profile_id(profile_id) {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Trakt profile credentials were not accepted.",
            ));
        }
        let clean = validate_trakt_profile(credentials)?;
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        let mut credentials = self.load_unlocked()?;
        credentials
            .trakt_profiles
            .insert(profile_id.to_string(), clean);
        self.save_unlocked(credentials)
    }

    pub fn clear_trakt_profile(&self, profile_id: &str) -> Result<(), IngestError> {
        if !valid_profile_id(profile_id) {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Trakt profile credentials were not accepted.",
            ));
        }
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        let mut credentials = self.load_unlocked()?;
        credentials.trakt_profiles.remove(profile_id);
        self.save_unlocked(credentials)
    }

    pub fn load_podcast_profile(&self, profile_id: &str) -> Result<Option<String>, IngestError> {
        if !valid_profile_id(profile_id) {
            return Ok(None);
        }
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        Ok(self
            .load_unlocked()?
            .podcast_profiles
            .get(profile_id)
            .cloned())
    }

    pub fn save_podcast_profile(&self, profile_id: &str, data: String) -> Result<(), IngestError> {
        if !valid_profile_id(profile_id) || data.len() > 16 * 1024 * 1024 {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Podcast data was not in an accepted format.",
            ));
        }
        let parsed: serde_json::Value = serde_json::from_str(&data).map_err(|_| {
            IngestError::new(
                ErrorCode::Storage,
                "Podcast data was not in an accepted format.",
            )
        })?;
        // A source-owned radio station is session-only; a forged mediaType
        // does not permit its private stream address to enter a podcast queue.
        // Check only the incoming queue, not legacy or other profile records:
        // existing encrypted bytes remain available for explicit recovery.
        if parsed
            .get("queue")
            .and_then(serde_json::Value::as_array)
            .is_some_and(|queue| {
                queue.iter().any(|track| {
                    track
                        .get("id")
                        .and_then(serde_json::Value::as_str)
                        .is_some_and(|id| id.starts_with("playlist-radio:"))
                })
            })
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Podcast data was not in an accepted format.",
            ));
        }
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        let mut credentials = self.load_unlocked()?;
        if credentials.podcast_profiles.len() >= 128
            && !credentials.podcast_profiles.contains_key(profile_id)
        {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Podcast data was not in an accepted format.",
            ));
        }
        credentials
            .podcast_profiles
            .insert(profile_id.to_string(), data);
        self.save_unlocked(credentials)
    }

    pub fn clear_podcast_profile(&self, profile_id: &str) -> Result<(), IngestError> {
        if !valid_profile_id(profile_id) {
            return Err(IngestError::new(
                ErrorCode::Storage,
                "Podcast data was not in an accepted format.",
            ));
        }
        let _operation = self.operation.lock().unwrap_or_else(|p| p.into_inner());
        let mut credentials = self.load_unlocked()?;
        credentials.podcast_profiles.remove(profile_id);
        self.save_unlocked(credentials)
    }
}

fn valid_profile_id(profile_id: &str) -> bool {
    (1..=80).contains(&profile_id.len())
        && profile_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn validate_trakt_profile(
    credentials: TraktProfileCredentials,
) -> Result<TraktProfileCredentials, IngestError> {
    let clean = TraktProfileCredentials {
        client_secret: credentials.client_secret.trim().to_string(),
        access_token: credentials.access_token.trim().to_string(),
        refresh_token: credentials.refresh_token.trim().to_string(),
        expires_at: credentials.expires_at,
    };
    if clean.client_secret.len() > 512
        || clean.access_token.len() > 4096
        || clean.refresh_token.len() > 4096
        || clean
            .client_secret
            .chars()
            .chain(clean.access_token.chars())
            .chain(clean.refresh_token.chars())
            .any(char::is_control)
    {
        return Err(IngestError::new(
            ErrorCode::Storage,
            "Trakt profile credentials were not accepted.",
        ));
    }
    Ok(clean)
}

fn validate_trakt_profiles(
    profiles: BTreeMap<String, TraktProfileCredentials>,
) -> Result<BTreeMap<String, TraktProfileCredentials>, IngestError> {
    if profiles.len() > 128 {
        return Err(IngestError::new(
            ErrorCode::Storage,
            "Trakt profile credentials were not accepted.",
        ));
    }
    profiles
        .into_iter()
        .map(|(id, credentials)| {
            if !valid_profile_id(&id) {
                return Err(IngestError::new(
                    ErrorCode::Storage,
                    "Trakt profile credentials were not accepted.",
                ));
            }
            Ok((id, validate_trakt_profile(credentials)?))
        })
        .collect()
}

fn validate_podcast_profiles(
    profiles: BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, IngestError> {
    if profiles.len() > 128
        || profiles.iter().any(|(id, data)| {
            !valid_profile_id(id)
                || data.len() > 16 * 1024 * 1024
                || serde_json::from_str::<serde_json::Value>(data).is_err()
        })
    {
        return Err(IngestError::new(
            ErrorCode::Storage,
            "Podcast data was not in an accepted format.",
        ));
    }
    Ok(profiles)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{mpsc, Arc};
    use std::time::Duration;

    fn temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("kinora-meta-vault-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    // Synthetic fixed-length provider-key fixtures for this vault round-trip test only.
    #[test]
    fn metadata_vault_roundtrip_and_metadata_clear() {
        let dir = temp_dir("roundtrip");
        let vault = MetadataVault::new(Some(dir.clone()));
        assert_eq!(vault.load(), MetadataCredentials::default());

        let creds = MetadataCredentials {
            tmdb_api_key: "test-tmdb-key01".into(),
            tvdb_api_key: "test-tvdb-key01".into(),
            tvdb_pin: "pin-789".into(),
            opensubtitles_api_key: "os-secret-321".into(),
            ..Default::default()
        };
        vault.save_metadata(creds.clone()).unwrap();

        // Read with a fresh instance (simulates app restart)
        let fresh = MetadataVault::new(Some(dir.clone()));
        assert_eq!(fresh.load(), creds);

        // Verify file on disk does not contain plaintext key
        let raw = fs::read_to_string(dir.join("sources").join(VAULT_FILE)).unwrap();
        assert!(!raw.contains("test-tmdb-key01"));
        assert!(!raw.contains("test-tvdb-key01"));
        assert!(!raw.contains("os-secret-321"));

        fresh.save_metadata(MetadataCredentials::default()).unwrap();
        let after_clear = MetadataVault::new(Some(dir.clone()));
        assert_eq!(after_clear.load(), MetadataCredentials::default());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unreadable_metadata_salt_preserves_vault_and_salt_for_recovery() {
        for damaged_salt in ["malformed", "missing"] {
            let dir = temp_dir(&format!("salt-recovery-{damaged_salt}"));
            let vault = MetadataVault::new(Some(dir.clone()));
            vault
                .save_metadata(MetadataCredentials {
                    tmdb_api_key: "nonsecret-fixture-key".into(),
                    ..Default::default()
                })
                .unwrap();

            let source_dir = dir.join("sources");
            let vault_path = source_dir.join(VAULT_FILE);
            let salt_path = source_dir.join(SALT_FILE);
            let original_vault = fs::read(&vault_path).unwrap();
            let source_url_ciphertext = seal_source_url(
                &source_dir,
                "fixture-source",
                "https://example.invalid/fixture.m3u",
            )
            .unwrap();
            if damaged_salt == "malformed" {
                fs::write(&salt_path, b"not-a-32-byte-hex-salt").unwrap();
            } else {
                fs::remove_file(&salt_path).unwrap();
            }
            let damaged_salt_bytes = fs::read(&salt_path).ok();

            let cold = MetadataVault::new(Some(dir.clone()));
            assert!(cold.load_checked().is_err(), "{damaged_salt}");
            assert!(
                cold.save_metadata(MetadataCredentials::default()).is_err(),
                "{damaged_salt}"
            );
            assert_eq!(
                fs::read(&vault_path).unwrap(),
                original_vault,
                "{damaged_salt}"
            );
            assert_eq!(
                fs::read(&salt_path).ok(),
                damaged_salt_bytes,
                "{damaged_salt}"
            );
            assert_eq!(
                open_source_url(&source_dir, "fixture-source", &source_url_ciphertext).unwrap(),
                "https://example.invalid/fixture.m3u",
                "source URL salt is independent of the metadata vault salt"
            );
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[cfg(unix)]
    #[test]
    fn special_or_oversized_metadata_salt_preserves_vault_for_recovery() {
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::symlink;

        for damaged_salt in ["symlink", "fifo", "oversized"] {
            let dir = temp_dir(&format!("salt-special-{damaged_salt}"));
            let vault = MetadataVault::new(Some(dir.clone()));
            vault
                .save_metadata(MetadataCredentials {
                    tmdb_api_key: "fixture-key-for-recovery".into(),
                    ..Default::default()
                })
                .unwrap();

            let source_dir = dir.join("sources");
            let vault_path = source_dir.join(VAULT_FILE);
            let salt_path = source_dir.join(SALT_FILE);
            let original_vault = fs::read(&vault_path).unwrap();
            let original_salt = fs::read(&salt_path).unwrap();
            fs::remove_file(&salt_path).unwrap();
            let symlink_target = match damaged_salt {
                "symlink" => {
                    let target = source_dir.join("salt-target-fixture");
                    fs::write(&target, &original_salt).unwrap();
                    symlink(&target, &salt_path).unwrap();
                    Some(target)
                }
                "fifo" => {
                    let path = std::ffi::CString::new(salt_path.as_os_str().as_bytes()).unwrap();
                    // This is a filesystem fixture only; the reader must reject it without opening
                    // in blocking mode or altering the existing vault.
                    let result = unsafe { libc::mkfifo(path.as_ptr(), 0o600) };
                    assert_eq!(result, 0, "failed to create FIFO fixture");
                    None
                }
                "oversized" => {
                    fs::write(&salt_path, vec![b'a'; MAX_SALT_FILE_BYTES as usize + 1]).unwrap();
                    None
                }
                _ => unreachable!(),
            };
            let oversized_salt =
                (damaged_salt == "oversized").then(|| fs::read(&salt_path).unwrap());

            let cold = MetadataVault::new(Some(dir.clone()));
            assert!(cold.load_checked().is_err(), "{damaged_salt}");
            assert!(
                cold.save_metadata(MetadataCredentials::default()).is_err(),
                "{damaged_salt}"
            );
            assert_eq!(
                fs::read(&vault_path).unwrap(),
                original_vault,
                "{damaged_salt}"
            );
            let after = fs::symlink_metadata(&salt_path).unwrap();
            match damaged_salt {
                "symlink" => {
                    assert!(after.file_type().is_symlink());
                    assert_eq!(fs::read_link(&salt_path).unwrap(), symlink_target.unwrap());
                }
                "fifo" => {
                    use std::os::unix::fs::FileTypeExt;
                    assert!(after.file_type().is_fifo());
                }
                "oversized" => assert_eq!(fs::read(&salt_path).unwrap(), oversized_salt.unwrap()),
                _ => unreachable!(),
            }
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn source_url_encryption_uses_separate_salt_and_preserves_metadata_vault() {
        let dir = temp_dir("source-url-salt");
        let vault = MetadataVault::new(Some(dir.clone()));
        let credentials = MetadataCredentials {
            tmdb_api_key: "metadata-key-survives".into(),
            ..Default::default()
        };
        vault.save_metadata(credentials.clone()).unwrap();
        let source_dir = dir.join("sources");
        let metadata_salt = fs::read(source_dir.join(SALT_FILE)).unwrap();
        let encrypted = seal_source_url(
            &source_dir,
            "pl-one",
            "https://playlist.example/list.m3u?token=private",
        )
        .unwrap();

        assert_eq!(
            open_source_url(&source_dir, "pl-one", &encrypted).unwrap(),
            "https://playlist.example/list.m3u?token=private"
        );
        assert_eq!(fs::read(source_dir.join(SALT_FILE)).unwrap(), metadata_salt);
        assert!(source_dir.join(SOURCE_URL_SALT_FILE).exists());
        assert_eq!(MetadataVault::new(Some(dir.clone())).load(), credentials);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn media_server_token_persistence_requires_an_app_data_directory() {
        let temporary = MetadataVault::new(None);
        let tokens = BTreeMap::from([("srv-authored".into(), "authored-token".into())]);
        temporary.save_media_server_tokens(tokens.clone()).unwrap();
        assert!(!temporary.media_server_tokens_are_persistent());
        assert_eq!(temporary.load_media_server_tokens(), tokens);
        let dir = temp_dir("media-server-token-persistence");
        let durable = MetadataVault::new(Some(dir.clone()));
        durable.save_media_server_tokens(tokens.clone()).unwrap();
        assert!(durable.media_server_tokens_are_persistent());
        assert_eq!(
            MetadataVault::new(Some(dir.clone())).load_media_server_tokens(),
            tokens
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn media_server_tokens_roundtrip_and_survive_metadata_updates() {
        let dir = temp_dir("media-server-tokens");
        let vault = MetadataVault::new(Some(dir.clone()));
        let tokens = BTreeMap::from([("srv-home".to_string(), "server-secret-123".to_string())]);
        vault.save_media_server_tokens(tokens.clone()).unwrap();
        vault
            .save_metadata(MetadataCredentials {
                tmdb_api_key: "metadata-key".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(
            MetadataVault::new(Some(dir.clone())).load_media_server_tokens(),
            tokens
        );
        let fresh = MetadataVault::new(Some(dir.clone()));
        fresh.save_metadata(MetadataCredentials::default()).unwrap();
        assert_eq!(fresh.load_media_server_tokens(), tokens);

        let raw = fs::read_to_string(dir.join("sources").join(VAULT_FILE)).unwrap();
        assert!(!raw.contains("server-secret-123"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trakt_credentials_are_encrypted_profile_scoped_and_survive_metadata_updates() {
        let dir = temp_dir("trakt-profile-credentials");
        let vault = MetadataVault::new(Some(dir.clone()));
        let primary = TraktProfileCredentials {
            client_secret: "trakt-client-secret".into(),
            access_token: "primary-access-token".into(),
            refresh_token: "primary-refresh-token".into(),
            expires_at: 123,
        };
        vault
            .save_trakt_profile("default", primary.clone())
            .unwrap();
        vault
            .save_trakt_profile(
                "profile-2",
                TraktProfileCredentials {
                    access_token: "second-profile-token".into(),
                    ..Default::default()
                },
            )
            .unwrap();

        assert_eq!(
            MetadataVault::new(Some(dir.clone())).load_trakt_profile("default"),
            Some(primary)
        );
        assert_eq!(
            MetadataVault::new(Some(dir.clone()))
                .load_trakt_profile("profile-2")
                .unwrap()
                .access_token,
            "second-profile-token"
        );
        assert_eq!(
            MetadataVault::new(Some(dir.clone())).load_trakt_profile("unknown"),
            None
        );

        vault
            .save_metadata(MetadataCredentials {
                tmdb_api_key: "metadata-key".into(),
                ..Default::default()
            })
            .unwrap();
        let fresh = MetadataVault::new(Some(dir.clone()));
        assert_eq!(
            fresh.load_trakt_profile("default").unwrap().refresh_token,
            "primary-refresh-token"
        );
        let raw = fs::read_to_string(dir.join("sources").join(VAULT_FILE)).unwrap();
        assert!(!raw.contains("trakt-client-secret"));
        assert!(!raw.contains("primary-access-token"));
        assert!(!raw.contains("second-profile-token"));

        fresh.clear_trakt_profile("default").unwrap();
        assert_eq!(
            MetadataVault::new(Some(dir.clone())).load_trakt_profile("default"),
            None
        );
        assert_eq!(
            MetadataVault::new(Some(dir.clone()))
                .load_trakt_profile("profile-2")
                .unwrap()
                .access_token,
            "second-profile-token"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn podcast_data_is_encrypted_profile_scoped_and_hidden_from_metadata_reads() {
        let dir = temp_dir("podcasts");
        let vault = MetadataVault::new(Some(dir.clone()));
        let private_data = r#"{"feedUrl":"https://private.example/feed?token=secret","audioUrl":"https://private.example/episode.mp3"}"#.to_string();
        vault
            .save_podcast_profile("profile-a", private_data.clone())
            .unwrap();
        assert_eq!(
            vault.load_podcast_profile("profile-a").unwrap(),
            Some(private_data)
        );
        assert_eq!(vault.load_podcast_profile("profile-b").unwrap(), None);

        let raw = fs::read_to_string(dir.join("sources").join(VAULT_FILE)).unwrap();
        assert!(!raw.contains("private.example"));
        assert!(!raw.contains("token=secret"));

        let mut credentials = MetadataVault::new(Some(dir.clone()))
            .load_checked()
            .unwrap();
        credentials.clear_podcast_profiles();
        assert!(credentials.podcast_profiles.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn podcast_data_rejects_invalid_profile_ids_and_non_json() {
        let vault = MetadataVault::new(None);
        assert!(vault.save_podcast_profile("../bad", "{}".into()).is_err());
        assert!(vault
            .save_podcast_profile("default", "not-json".into())
            .is_err());
    }

    #[test]
    fn podcast_native_queue_refuses_imported_radio_prefix_even_if_maltyped_and_preserves_vault() {
        let dir = temp_dir("podcast-reserved-radio-237");
        let vault = MetadataVault::new(Some(dir.clone()));
        let owner = r#"{"subscriptions":[],"episodes":{},"queue":[{"id":"real-podcast","mediaType":"podcast","streamUrl":"https://audio.example.test/owned"}]}"#;
        let peer = r#"{"subscriptions":[],"episodes":{},"queue":[]}"#;
        vault
            .save_podcast_profile("profile-a", owner.into())
            .unwrap();
        vault
            .save_podcast_profile("profile-b", peer.into())
            .unwrap();
        let path = dir.join("sources").join(VAULT_FILE);
        let before = fs::read(&path).unwrap();
        for media_type in ["podcast", "radio", "music", "audiobook"] {
            let raw=serde_json::json!({"subscriptions":[],"episodes":{},"queue":[{"id":"playlist-radio:owner~radio","mediaType":media_type,"streamUrl":"https://private.example.test/stream?token=authored-only"}]}).to_string();
            assert!(vault.save_podcast_profile("profile-a", raw).is_err());
            assert_eq!(fs::read(&path).unwrap(), before);
            let cold = MetadataVault::new(Some(dir.clone()));
            assert_eq!(
                cold.load_podcast_profile("profile-a").unwrap().as_deref(),
                Some(owner)
            );
            assert_eq!(
                cold.load_podcast_profile("profile-b").unwrap().as_deref(),
                Some(peer)
            );
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trakt_profile_credentials_reject_invalid_profile_ids_and_control_characters() {
        let vault = MetadataVault::new(None);
        assert!(vault
            .save_trakt_profile("../default", TraktProfileCredentials::default())
            .is_err());
        assert!(vault
            .save_trakt_profile(
                "default",
                TraktProfileCredentials {
                    access_token: "token\nvalue".into(),
                    ..Default::default()
                }
            )
            .is_err());
    }

    #[test]
    fn malformed_hex_never_panics_on_non_ascii_input() {
        assert!(hex_decode("é").is_err());
        assert!(hex_decode("0é").is_err());
        assert!(hex_decode("abc").is_err());
    }

    #[test]
    fn vault_operations_wait_for_prior_cache_and_file_operations() {
        let vault = Arc::new(MetadataVault::new(None));
        let operation = vault.operation.lock().unwrap();
        let worker_vault = Arc::clone(&vault);
        let (started_tx, started_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            done_tx.send(worker_vault.load()).unwrap();
        });
        started_rx.recv().unwrap();
        assert!(done_rx.recv_timeout(Duration::from_millis(20)).is_err());
        drop(operation);
        assert_eq!(
            done_rx.recv_timeout(Duration::from_secs(1)).unwrap(),
            MetadataCredentials::default()
        );
        worker.join().unwrap();
    }

    #[test]
    fn metadata_vault_tamper_fails_safely() {
        let dir = temp_dir("tamper");
        let vault = MetadataVault::new(Some(dir.clone()));
        vault
            .save_metadata(MetadataCredentials {
                tmdb_api_key: "valid-key".into(),
                ..Default::default()
            })
            .unwrap();

        let vault_path = dir.join("sources").join(VAULT_FILE);
        let tampered = fs::read_to_string(&vault_path).unwrap().replace('a', "b");
        fs::write(&vault_path, tampered).unwrap();
        let damaged = fs::read(&vault_path).unwrap();

        let fresh = MetadataVault::new(Some(dir.clone()));
        assert_eq!(fresh.load(), MetadataCredentials::default());
        assert!(fresh.load_checked().is_err());
        assert!(fresh
            .save_metadata(MetadataCredentials {
                tmdb_api_key: "replacement".into(),
                ..Default::default()
            })
            .is_err());
        assert!(fresh
            .save_trakt_profile("default", TraktProfileCredentials::default())
            .is_err());
        assert_eq!(fs::read(&vault_path).unwrap(), damaged);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unsupported_vault_versions_fail_closed_without_destroying_recoverable_bytes() {
        for unsupported_version in [Some(0), Some(VAULT_VERSION + 1), None] {
            let label = unsupported_version.map_or("missing", |version| {
                if version == 0 {
                    "legacy"
                } else {
                    "future"
                }
            });
            let dir = temp_dir(&format!("version-recovery-{label}"));
            let vault = MetadataVault::new(Some(dir.clone()));
            let fixture = MetadataCredentials {
                tmdb_api_key: "synthetic-nonsecret-recovery-fixture".into(),
                ..Default::default()
            };
            vault.save_metadata(fixture.clone()).unwrap();

            let source_dir = dir.join("sources");
            let path = source_dir.join(VAULT_FILE);
            let salt_path = source_dir.join(SALT_FILE);
            let compatible_bytes = fs::read(&path).unwrap();
            let original_salt = fs::read(&salt_path).unwrap();
            let mut unsupported: serde_json::Value =
                serde_json::from_slice(&compatible_bytes).unwrap();
            if let Some(version) = unsupported_version {
                unsupported["version"] = serde_json::json!(version);
            } else {
                unsupported.as_object_mut().unwrap().remove("version");
            }
            fs::write(&path, serde_json::to_vec(&unsupported).unwrap()).unwrap();
            let unsupported_bytes = fs::read(&path).unwrap();

            let incompatible = MetadataVault::new(Some(dir.clone()));
            assert!(
                incompatible.load_checked().is_err(),
                "{label} vault version"
            );
            assert!(
                incompatible
                    .save_metadata(MetadataCredentials::default())
                    .is_err(),
                "{label} vault version"
            );
            assert_eq!(
                fs::read(&path).unwrap(),
                unsupported_bytes,
                "{label} vault version"
            );
            assert_eq!(
                fs::read(&salt_path).unwrap(),
                original_salt,
                "{label} vault version"
            );

            fs::write(&path, &compatible_bytes).unwrap();
            assert_eq!(
                MetadataVault::new(Some(dir.clone()))
                    .load_checked()
                    .unwrap(),
                fixture
            );
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn vault_rollback_requires_matching_salt_and_preserves_recoverable_pair() {
        let source_dir_a = temp_dir("rollback-pair-a").join("sources");
        let source_dir_b = temp_dir("rollback-pair-b").join("sources");
        fs::create_dir_all(&source_dir_a).unwrap();
        fs::create_dir_all(&source_dir_b).unwrap();

        let salt_a = [0x24_u8; 32];
        let salt_b = [0x42_u8; 32];
        fs::write(source_dir_a.join(SALT_FILE), hex_encode(&salt_a)).unwrap();
        fs::write(source_dir_b.join(SALT_FILE), hex_encode(&salt_b)).unwrap();

        let credentials_a = MetadataCredentials {
            tmdb_api_key: "synthetic-rollback-fixture-a".into(),
            ..Default::default()
        };
        let credentials_b = MetadataCredentials {
            tmdb_api_key: "synthetic-rollback-fixture-b".into(),
            ..Default::default()
        };
        MetadataVault::new(Some(source_dir_a.parent().unwrap().to_path_buf()))
            .save_metadata(credentials_a)
            .unwrap();
        MetadataVault::new(Some(source_dir_b.parent().unwrap().to_path_buf()))
            .save_metadata(credentials_b.clone())
            .unwrap();

        let vault_a_bytes = fs::read(source_dir_a.join(VAULT_FILE)).unwrap();
        let vault_b_path = source_dir_b.join(VAULT_FILE);
        let salt_b_path = source_dir_b.join(SALT_FILE);
        let vault_b_bytes = fs::read(&vault_b_path).unwrap();
        let salt_b_bytes = fs::read(&salt_b_path).unwrap();

        // Simulate rolling back the encrypted payload without its paired salt.
        fs::write(&vault_b_path, &vault_a_bytes).unwrap();
        let mismatched_vault_bytes = fs::read(&vault_b_path).unwrap();
        let cold = MetadataVault::new(Some(source_dir_b.parent().unwrap().to_path_buf()));
        assert!(cold.load_checked().is_err());
        assert!(cold.save_metadata(MetadataCredentials::default()).is_err());
        assert_eq!(fs::read(&vault_b_path).unwrap(), mismatched_vault_bytes);
        assert_eq!(fs::read(&salt_b_path).unwrap(), salt_b_bytes);

        // Restoring the matching B pair recovers the previous supported value.
        fs::write(&vault_b_path, &vault_b_bytes).unwrap();
        let recovered = MetadataVault::new(Some(source_dir_b.parent().unwrap().to_path_buf()));
        assert_eq!(recovered.load_checked().unwrap(), credentials_b);

        let _ = fs::remove_dir_all(source_dir_a.parent().unwrap());
        let _ = fs::remove_dir_all(source_dir_b.parent().unwrap());
    }
}
