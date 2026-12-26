use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use openssl::hash::MessageDigest;
use openssl::pkcs5::pbkdf2_hmac;
use openssl::rand::rand_bytes;
use openssl::symm::{decrypt_aead, encrypt_aead, Cipher};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Semaphore;

use crate::fetch::{self, Policy};
use crate::ingest::{ErrorCode, IngestError};
use crate::sources;
#[cfg(test)]
use crate::xtream_ref::parse_owned_stream_ref;
use crate::xtream_ref::{valid_item_id, valid_source_id, OwnedStreamRef};

const MAX_ITEMS: usize = 25_000;
const MAX_TEXT: usize = 2_048;
const MAX_EXT: usize = 12;
const MAX_ARTWORK_URLS: usize = 50_000;
const MAX_BACKDROPS: usize = 16_384;
const MAX_BACKDROPS_PER_KIND: usize = 2_048;
const MAX_BACKDROP_CANDIDATES: usize = 8;
static REQUESTS: Semaphore = Semaphore::const_new(4);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveStream {
    pub id: String,
    #[serde(default)]
    pub num: Option<u32>,
    pub name: String,
    #[serde(default)]
    pub stream_type: String,
    #[serde(default)]
    pub stream_icon: Option<String>,
    #[serde(default)]
    pub epg_channel_id: Option<String>,
    #[serde(default)]
    pub category_id: Option<String>,
    #[serde(default)]
    pub category_ids: Vec<String>,
    #[serde(default)]
    pub tv_archive: u32,
    #[serde(default)]
    pub tv_archive_duration: u32,
    #[serde(default)]
    pub artwork_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserInfo {
    pub username: String,
    pub status: String,
    #[serde(default)]
    pub exp_date: Option<String>,
    #[serde(default)]
    pub is_trial: Option<String>,
    #[serde(default)]
    pub active_cons: Option<String>,
    #[serde(default)]
    pub max_connections: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub auth: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub port: Option<String>,
    #[serde(default)]
    pub https_port: Option<String>,
    #[serde(default)]
    pub server_protocol: Option<String>,
    #[serde(default)]
    pub rtmp_port: Option<String>,
    #[serde(default)]
    pub timezone: Option<String>,
    #[serde(default)]
    pub time_now: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub has_live: bool,
    pub has_vod: bool,
    pub has_series: bool,
    pub has_epg: bool,
    pub has_catchup: bool,
    pub live_count: u32,
    pub vod_count: u32,
    pub series_count: u32,
    pub live_categories_count: u32,
    pub vod_categories_count: u32,
    pub series_categories_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MovieDetails {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub plot: Option<String>,
    #[serde(default)]
    pub cast: Option<String>,
    #[serde(default)]
    pub director: Option<String>,
    #[serde(default)]
    pub genre: Option<String>,
    #[serde(default)]
    pub release_date: Option<String>,
    #[serde(default)]
    pub duration_secs: Option<u32>,
    #[serde(default)]
    pub rating: Option<f64>,
    // Legacy compatibility field; backdrop addresses remain native-only.
    #[serde(default)]
    pub backdrop: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backdrop_artwork_key: Option<String>,
    #[serde(default)]
    pub stream_icon: Option<String>,
    #[serde(default)]
    pub container_extension: String,
    #[serde(default)]
    pub artwork_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EpgListing {
    pub id: String,
    #[serde(default)]
    pub epg_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub lang: Option<String>,
    pub start: String,
    pub end: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub channel_id: Option<String>,
    #[serde(default)]
    pub start_timestamp: Option<i64>,
    #[serde(default)]
    pub stop_timestamp: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct XtreamConnectionReport {
    pub success: bool,
    pub message: String,
    pub user_info: Option<UserInfo>,
    pub server_info: Option<ServerInfo>,
    pub capabilities: Option<ProviderCapabilities>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub category_id: Option<String>,
    #[serde(default)]
    pub category_name: Option<String>,
    pub year: Option<i32>,
    #[serde(default)]
    pub rating: Option<f64>,
    pub plot: Option<String>,
    pub extension: String,
    pub artwork_key: String,
    #[serde(default)]
    pub icon_url: Option<String>,
    // A native-cache field: stripped from every frontend projection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    backdrop_url: Option<String>,
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    backdrop_artwork_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Catalogue {
    // Process-local receipt; never written to the catalogue cache or IPC.
    #[serde(skip)]
    poster_owner: Option<[u8; 16]>,
    // Wire-only exact catalogue publication; native cache never restores it.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    playback_publication: Option<String>,
    pub movies: Vec<Entry>,
    pub series: Vec<Entry>,
    #[serde(default)]
    pub live_streams: Vec<LiveStream>,
    #[serde(default)]
    pub live_categories: Vec<Category>,
    #[serde(default)]
    pub vod_categories: Vec<Category>,
    #[serde(default)]
    pub series_categories: Vec<Category>,
    #[serde(default)]
    pub user_info: Option<UserInfo>,
    #[serde(default)]
    pub server_info: Option<ServerInfo>,
    #[serde(default)]
    pub capabilities: Option<ProviderCapabilities>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Artwork {
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesDetails {
    pub playback_publication: Option<String>,
    pub source_id: String,
    pub series_id: String,
    pub detail_publication: String,
    pub plot: Option<String>,
    pub genre: Option<String>,
    pub cast: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backdrop_artwork_key: Option<String>,
    pub seasons: Vec<Season>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Season {
    pub number: u32,
    pub episodes: Vec<Episode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Episode {
    pub id: String,
    pub number: u32,
    pub title: String,
    pub plot: Option<String>,
    pub runtime_seconds: Option<u32>,
    pub release_date: Option<String>,
    pub extension: String,
    pub artwork_key: String,
}

const VAULT_FILE: &str = ".credentials.vault";
const MAX_VAULT_RECEIPT_BYTES: u64 = 16 * 1024 * 1024;
const SALT_FILE: &str = ".credentials.salt";
const VAULT_VERSION: u32 = 1;
const VAULT_ITERATIONS: usize = 100_000;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;
const AAD_BYTES: &[u8] = b"kinora-provider-credentials-v1";

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hex_decode(s: &str) -> Result<Vec<u8>, &'static str> {
    if !s.len().is_multiple_of(2) {
        return Err("Hex string length must be even");
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|_| "Invalid hexadecimal digit"))
        .collect()
}

#[derive(Clone, Serialize, Deserialize)]
struct StoredCredentials {
    server: String,
    username: String,
    password: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    catalogue_binding: Option<[u8; 16]>,
}

#[derive(Serialize, Deserialize)]
struct EncryptedVaultRecord {
    version: u32,
    algorithm: String,
    nonce: String,
    tag: String,
    ciphertext: String,
}

fn get_machine_identifier() -> Vec<u8> {
    if let Ok(id) = fs::read_to_string("/etc/machine-id") {
        let trimmed = id.trim();
        if !trimmed.is_empty() {
            return trimmed.as_bytes().to_vec();
        }
    }
    if let Ok(id) = fs::read_to_string("/var/lib/dbus/machine-id") {
        let trimmed = id.trim();
        if !trimmed.is_empty() {
            return trimmed.as_bytes().to_vec();
        }
    }
    let user = std::env::var("USER")
        .or_else(|_| std::env::var("LOGNAME"))
        .unwrap_or_else(|_| "kinora-user".to_string());
    format!("kinora-host-id:{user}").into_bytes()
}

fn vault_unavailable() -> IngestError {
    IngestError::new(
        ErrorCode::Storage,
        "The saved provider credentials could not be read safely. No credentials were changed.",
    )
}

/// Read only a bounded, regular, non-symlink receipt from one opened file.
/// A file growing after open cannot bypass the admitted byte limit.
fn read_provider_bytes(path: &std::path::Path, limit: u64) -> Result<Option<Vec<u8>>, IngestError> {
    use std::io::Read;
    let Some(file) =
        sources::open_regular_receipt_file(path, limit).map_err(|_| vault_unavailable())?
    else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| vault_unavailable())?;
    if bytes.len() as u64 > limit {
        return Err(vault_unavailable());
    }
    Ok(Some(bytes))
}

/// A private, randomly named, exclusive stage. Never open, truncate or chmod
/// a fixed temporary path; exact stage bytes are checked before publication.
fn stage_provider_bytes(
    dir: &std::path::Path,
    prefix: &str,
    bytes: &[u8],
) -> Result<PathBuf, IngestError> {
    use std::io::{Read, Seek, SeekFrom, Write};
    let path = dir.join(format!(
        ".{prefix}-{}.tmp",
        hex_encode(&new_catalogue_binding()?)
    ));
    let mut options = fs::OpenOptions::new();
    options.read(true).write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000);
    }
    let mut file = options.open(&path).map_err(|_| vault_unavailable())?;
    let prepared = (|| -> Result<(), IngestError> {
        file.write_all(bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| vault_unavailable())?;
        let opened = file.metadata().map_err(|_| vault_unavailable())?;
        if !opened.is_file() || opened.len() != bytes.len() as u64 {
            return Err(vault_unavailable());
        }
        file.seek(SeekFrom::Start(0))
            .map_err(|_| vault_unavailable())?;
        let mut actual = Vec::new();
        (&mut file)
            .take(bytes.len() as u64 + 1)
            .read_to_end(&mut actual)
            .map_err(|_| vault_unavailable())?;
        if actual.as_slice() != bytes {
            return Err(vault_unavailable());
        }
        let named = fs::symlink_metadata(&path).map_err(|_| vault_unavailable())?;
        if !named.is_file() || named.file_type().is_symlink() || named.len() != opened.len() {
            return Err(vault_unavailable());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if opened.dev() != named.dev()
                || opened.ino() != named.ino()
                || opened.nlink() != 1
                || named.nlink() != 1
            {
                return Err(vault_unavailable());
            }
        }
        if read_provider_bytes(&path, bytes.len() as u64)?
            .is_none_or(|read| read.as_slice() != bytes)
        {
            return Err(vault_unavailable());
        }
        Ok(())
    })();
    drop(file);
    if prepared.is_err() {
        let _ = fs::remove_file(&path);
    }
    prepared.map(|_| path)
}

fn no_legacy_provider_stage(dir: &std::path::Path, name: &str) -> Result<(), IngestError> {
    match fs::symlink_metadata(dir.join(sources::temp_name(name))) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        // An old fixed-name stage is unowned recovery material, including
        // a symlink. Never open or remove it implicitly.
        _ => Err(vault_unavailable()),
    }
}

fn vault_salt(dir: &std::path::Path, allow_create: bool) -> Result<[u8; 32], IngestError> {
    let salt_path = dir.join(SALT_FILE);
    if let Some(existing) = read_provider_bytes(&salt_path, 32)? {
        return existing.try_into().map_err(|_| vault_unavailable());
    }
    if !allow_create {
        return Err(vault_unavailable());
    }
    // Missing salt beside an existing vault is corruption, not permission
    // to create a different authentication key. New publication is exclusive.
    match fs::symlink_metadata(dir.join(VAULT_FILE)) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
        _ => return Err(vault_unavailable()),
    }
    no_legacy_provider_stage(dir, SALT_FILE)?;
    fs::create_dir_all(dir).map_err(|_| vault_unavailable())?;
    sources::private(dir, 0o700).map_err(|_| vault_unavailable())?;
    let mut salt = [0u8; 32];
    rand_bytes(&mut salt).map_err(|_| vault_unavailable())?;
    let stage = stage_provider_bytes(dir, "xtream-salt", &salt)?;
    let result = (|| {
        fs::hard_link(&stage, &salt_path).map_err(|_| vault_unavailable())?;
        sync_provider_dir(dir)?;
        fs::remove_file(&stage).map_err(|_| vault_unavailable())?;
        sync_provider_dir(dir)?;
        if read_provider_bytes(&salt_path, 32)?
            .is_none_or(|bytes| bytes.as_slice() != salt.as_slice())
        {
            return Err(vault_unavailable());
        }
        Ok(salt)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&stage);
    }
    result
}
fn derive_vault_key(dir: &std::path::Path, allow_create: bool) -> Result<[u8; 32], IngestError> {
    let machine_id = get_machine_identifier();
    let salt = vault_salt(dir, allow_create)?;
    let mut key = [0u8; 32];
    pbkdf2_hmac(
        &machine_id,
        &salt,
        VAULT_ITERATIONS,
        MessageDigest::sha256(),
        &mut key,
    )
    .map_err(|_| vault_unavailable())?;
    Ok(key)
}

fn encrypt_credentials_vault(
    dir: &std::path::Path,
    creds_map: &HashMap<String, Credentials>,
    allow_create: bool,
) -> Result<Vec<u8>, IngestError> {
    let stored_map: HashMap<String, StoredCredentials> = creds_map
        .iter()
        .map(|(k, v)| {
            (
                k.clone(),
                StoredCredentials {
                    server: v.server.to_string(),
                    username: v.username.clone(),
                    password: v.password.clone(),
                    catalogue_binding: v.catalogue_binding,
                },
            )
        })
        .collect();

    let plaintext = serde_json::to_vec(&stored_map)
        .map_err(|_| IngestError::new(ErrorCode::NotCatalogue, "Serialization error"))?;

    let key = derive_vault_key(dir, allow_create)?;
    let mut nonce = [0u8; NONCE_LEN];
    rand_bytes(&mut nonce)
        .map_err(|_| IngestError::new(ErrorCode::Network, "Cryptographic random failed"))?;

    let cipher = Cipher::aes_256_gcm();
    let mut tag = [0u8; TAG_LEN];
    let ciphertext = encrypt_aead(cipher, &key, Some(&nonce), AAD_BYTES, &plaintext, &mut tag)
        .map_err(|_| IngestError::new(ErrorCode::Network, "Failed to encrypt credentials"))?;

    let record = EncryptedVaultRecord {
        version: VAULT_VERSION,
        algorithm: "aes-256-gcm+pbkdf2-sha256".to_string(),
        nonce: hex_encode(&nonce),
        tag: hex_encode(&tag),
        ciphertext: hex_encode(&ciphertext),
    };

    let bytes = serde_json::to_vec(&record)
        .map_err(|_| IngestError::new(ErrorCode::NotCatalogue, "Serialization error"))?;
    if bytes.len() as u64 > MAX_VAULT_RECEIPT_BYTES {
        return Err(vault_unavailable());
    }
    Ok(bytes)
}

fn save_credentials_vault(
    dir: &std::path::Path,
    creds_map: &HashMap<String, Credentials>,
) -> Result<(), IngestError> {
    // Refuse an unowned legacy stage before creating any key or envelope.
    no_legacy_provider_stage(dir, VAULT_FILE)?;
    let (_, expected) = read_credentials_vault_receipt(dir)?;
    let bytes = encrypt_credentials_vault(dir, creds_map, true)?;
    write_credentials_envelope(dir, &bytes, &expected, || Ok(()))
}

/// Publish exactly one admitted ciphertext envelope, retaining the previous
/// bytes until a create-new stage has been synced and checked. The old and
/// new envelope identities are authenticated, not plaintext password hashes.
fn write_credentials_envelope(
    dir: &std::path::Path,
    bytes: &[u8],
    expected: &VaultEnvelopeIdentity,
    current: impl Fn() -> Result<(), IngestError>,
) -> Result<(), IngestError> {
    current()?;
    no_legacy_provider_stage(dir, VAULT_FILE)?;
    if read_credentials_vault_receipt(dir)?.1 != *expected {
        return Err(vault_unavailable());
    }
    current()?;
    let stage = stage_provider_bytes(dir, "xtream-vault", bytes)?;
    let target = dir.join(VAULT_FILE);
    let result = (|| {
        current()?;
        if read_provider_bytes(&stage, bytes.len() as u64)?
            .is_none_or(|read| read.as_slice() != bytes)
            || read_credentials_vault_receipt(dir)?.1 != *expected
        {
            return Err(vault_unavailable());
        }
        current()?;
        match expected {
            VaultEnvelopeIdentity::Absent => {
                fs::hard_link(&stage, &target).map_err(|_| vault_unavailable())?;
                sync_provider_dir(dir)?;
                fs::remove_file(&stage).map_err(|_| vault_unavailable())?;
            }
            VaultEnvelopeIdentity::Encrypted { .. } => {
                fs::rename(&stage, &target).map_err(|_| vault_unavailable())?;
            }
        }
        current()?;
        sync_provider_dir(dir)?;
        current()?;
        if read_credentials_vault_receipt(dir)?.1 != VaultEnvelopeIdentity::encrypted(bytes) {
            return Err(vault_unavailable());
        }
        Ok(())
    })();
    if result.is_err() && current().is_ok() {
        let _ = fs::remove_file(&stage);
    }
    result
}

/// Only authenticated encrypted envelope identities enter the journal.
/// No plaintext credential digest, password-derived verifier or new key
/// material is used to identify a genuinely absent vault.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum VaultEnvelopeIdentity {
    Absent,
    Encrypted { sha256: String },
}
impl VaultEnvelopeIdentity {
    fn encrypted(bytes: &[u8]) -> Self {
        Self::Encrypted {
            sha256: hex_encode(&openssl::sha::sha256(bytes)),
        }
    }
    fn valid(&self) -> bool {
        match self {
            Self::Absent => true,
            Self::Encrypted { sha256 } => {
                sha256.len() == 64
                    && sha256
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            }
        }
    }
}

fn load_credentials_vault(
    dir: &std::path::Path,
) -> Result<HashMap<String, Credentials>, IngestError> {
    read_credentials_vault_receipt(dir).map(|(map, _)| map)
}

/// Parse, authenticate and fingerprint the same bounded opened ciphertext.
fn read_credentials_vault_receipt(
    dir: &std::path::Path,
) -> Result<(HashMap<String, Credentials>, VaultEnvelopeIdentity), IngestError> {
    let Some(data) = read_provider_bytes(&dir.join(VAULT_FILE), MAX_VAULT_RECEIPT_BYTES)? else {
        return Ok((HashMap::new(), VaultEnvelopeIdentity::Absent));
    };
    let record: EncryptedVaultRecord =
        serde_json::from_slice(&data).map_err(|_| vault_unavailable())?;
    if record.version != VAULT_VERSION || record.algorithm != "aes-256-gcm+pbkdf2-sha256" {
        return Err(vault_unavailable());
    }
    let key = derive_vault_key(dir, false)?;
    let nonce = hex_decode(&record.nonce).map_err(|_| vault_unavailable())?;
    let tag = hex_decode(&record.tag).map_err(|_| vault_unavailable())?;
    let ciphertext = hex_decode(&record.ciphertext).map_err(|_| vault_unavailable())?;
    if nonce.len() != NONCE_LEN || tag.len() != TAG_LEN {
        return Err(vault_unavailable());
    }
    let plaintext = decrypt_aead(
        Cipher::aes_256_gcm(),
        &key,
        Some(&nonce),
        AAD_BYTES,
        &ciphertext,
        &tag,
    )
    .map_err(|_| vault_unavailable())?;
    let stored_map: HashMap<String, StoredCredentials> =
        serde_json::from_slice(&plaintext).map_err(|_| vault_unavailable())?;
    let mut result = HashMap::new();
    for (source_id, stored) in stored_map {
        if !valid_source_id(&source_id) || !valid_login(&stored.username, &stored.password) {
            return Err(vault_unavailable());
        }
        let server = Url::parse(&stored.server).map_err(|_| vault_unavailable())?;
        result.insert(
            source_id,
            Credentials {
                server,
                username: stored.username,
                password: stored.password,
                catalogue_binding: stored.catalogue_binding,
            },
        );
    }
    Ok((result, VaultEnvelopeIdentity::encrypted(&data)))
}

#[derive(Clone, PartialEq, Eq)]
struct Credentials {
    server: Url,
    username: String,
    password: String,
    catalogue_binding: Option<[u8; 16]>,
}

const CATALOGUE_CACHE_VERSION: u8 = 1;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BoundCatalogueWrite<'a> {
    version: u8,
    source_id: &'a str,
    binding: [u8; 16],
    catalogue: &'a Catalogue,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BoundCatalogue {
    version: u8,
    source_id: String,
    binding: [u8; 16],
    catalogue: Catalogue,
}

fn bound_cache_name(source_id: &str, binding: &[u8; 16]) -> Option<String> {
    valid_source_id(source_id).then(|| format!("xtream-{source_id}-{}.json", hex_encode(binding)))
}

fn new_catalogue_binding() -> Result<[u8; 16], IngestError> {
    let mut binding = [0u8; 16];
    rand_bytes(&mut binding).map_err(|_| {
        IngestError::new(
            ErrorCode::Storage,
            "Could not create a provider cache identity.",
        )
    })?;
    Ok(binding)
}

/// Durable logical authorization for one scheduled live channel. This
/// record contains only safe identifiers and SHA-256 digests of the exact
/// account binding and channel identity, never an address or credentials.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScheduledXtreamOwner {
    source_id: String,
    item_id: String,
    role: String,
    account_sha256: String,
    channel_sha256: String,
}
impl ScheduledXtreamOwner {
    pub(crate) fn matches_channel(&self, channel_id: &str) -> bool {
        self.role == "live"
            && xtream_channel_identity(channel_id)
                == Some((self.source_id.as_str(), self.item_id.as_str()))
    }
}
pub(crate) fn xtream_channel_identity(channel_id: &str) -> Option<(&str, &str)> {
    let (source, item) = channel_id.split_once('~')?;
    (valid_source_id(source) && id(&Value::String(item.into())).is_some()).then_some((source, item))
}
fn account_fingerprint(source: &str, binding: &[u8; 16]) -> String {
    let mut digest = openssl::sha::Sha256::new();
    digest.update(b"kinora-xtream-scheduled-owner-v1");
    digest.update(source.as_bytes());
    digest.update(&[0]);
    digest.update(binding);
    hex_encode(&digest.finish())
}
fn live_channel_fingerprint(row: &LiveStream) -> String {
    // Do not infer channel identity from a playable URL or a reused raw ID.
    // If a provider changes its channel name/declared role/guide identity,
    // force explicit rescheduling rather than record a different programme.
    let mut digest = openssl::sha::Sha256::new();
    digest.update(b"kinora-xtream-live-channel-v1");
    for value in [
        row.id.as_str(),
        row.name.as_str(),
        row.stream_type.as_str(),
        row.epg_channel_id.as_deref().unwrap_or(""),
    ] {
        digest.update(&(value.len() as u64).to_be_bytes());
        digest.update(value.as_bytes());
    }
    hex_encode(&digest.finish())
}
fn scheduled_provider_error(message: &'static str) -> IngestError {
    IngestError::new(ErrorCode::Storage, message)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatchupOwnerProof {
    account_sha256: String,
    channel_sha256: String,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatchupOwnerReceipt {
    source_id: String,
    stream_id: String,
    start_timestamp: i64,
    duration_mins: u32,
    publication: String,
    owner: CatchupOwnerProof,
}
pub(crate) struct ExactStreamRequest<'a> {
    pub source_id: &'a str,
    pub stream_type: &'a str,
    pub item_id: &'a str,
    pub requested_ext: Option<&'a str>,
    pub publication: Option<&'a str>,
    pub parent_series: Option<&'a str>,
    pub detail_publication: Option<&'a str>,
}

pub(crate) struct CatchupOpenRequest<'a> {
    pub source_id: &'a str,
    pub stream_id: &'a str,
    pub start_timestamp: i64,
    pub duration_mins: u32,
    pub publication: Option<&'a str>,
    pub expected_owner: Option<&'a CatchupOwnerProof>,
}

fn catchup_now() -> Result<i64, IngestError> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|v| i64::try_from(v.as_secs()).ok())
        .ok_or_else(source_changed)
}
fn exact_catchup_owner(
    source: &str,
    item: &str,
    creds: &Credentials,
    members: &PlaybackMembers,
    start: i64,
    duration: u32,
    now: i64,
) -> Result<CatchupOwnerProof, IngestError> {
    let days = members
        .catchup
        .get(item)
        .copied()
        .filter(|d| *d > 0)
        .ok_or_else(source_changed)?;
    if !valid_source_id(source)
        || id(&Value::String(item.into())).is_none()
        || !(1..=1440).contains(&duration)
        || start <= 0
        || start > now
        || start.checked_add(i64::from(duration) * 60).is_none()
        || now
            .checked_sub(start)
            .is_none_or(|age| age > i64::from(days) * 86_400)
    {
        return Err(source_changed());
    }
    let binding = creds.catalogue_binding.ok_or_else(source_changed)?;
    Ok(CatchupOwnerProof {
        account_sha256: account_fingerprint(source, &binding),
        channel_sha256: members
            .live_fingerprints
            .get(item)
            .cloned()
            .ok_or_else(source_changed)?,
    })
}

#[derive(Default)]
struct PlaybackMembers {
    publication: String,
    live: HashSet<String>,
    live_fingerprints: HashMap<String, String>,
    catchup: HashMap<String, u32>,
    movies: HashMap<String, String>,
    series: HashSet<String>,
    episodes: HashMap<String, (String, String, String)>,
    episode_requests: HashMap<String, String>,
    ambiguous_episodes: HashSet<String>,
}
impl PlaybackMembers {
    fn catalogue(catalogue: &Catalogue) -> Result<Self, IngestError> {
        // A repeated raw ID is ambiguous within its exact provider/role.
        fn unique<T>(items: impl Iterator<Item = (String, T)>) -> HashMap<String, T> {
            let mut rows = HashMap::new();
            let mut duplicates = HashSet::new();
            for (id, value) in items {
                if duplicates.contains(&id) {
                    continue;
                }
                if rows.insert(id.clone(), value).is_some() {
                    rows.remove(&id);
                    duplicates.insert(id);
                }
            }
            rows
        }
        let live = unique(catalogue.live_streams.iter().map(|row| {
            (
                row.id.clone(),
                (
                    if row.tv_archive > 0 {
                        row.tv_archive_duration
                    } else {
                        0
                    },
                    live_channel_fingerprint(row),
                ),
            )
        }));
        Ok(Self {
            publication: hex_encode(&new_catalogue_binding()?),
            catchup: live
                .iter()
                .filter(|(_, (archive, _))| *archive > 0)
                .map(|(id, (days, _))| (id.clone(), *days))
                .collect(),
            live_fingerprints: live
                .iter()
                .map(|(id, (_, digest))| (id.clone(), digest.clone()))
                .collect(),
            live: live.into_keys().collect(),
            movies: unique(
                catalogue
                    .movies
                    .iter()
                    .map(|row| (row.id.clone(), row.extension.clone())),
            ),
            series: unique(catalogue.series.iter().map(|row| (row.id.clone(), ())))
                .into_keys()
                .collect(),
            ..Self::default()
        })
    }
    fn install_episodes(&mut self, series: &str, detail: &str, seasons: &[Season]) {
        self.episodes.retain(|_, (owner, _, _)| owner != series);
        for episode in seasons.iter().flat_map(|season| &season.episodes) {
            // Never choose between equal IDs returned by different series or
            // duplicate rows. A fresh catalogue is needed to retire ambiguity.
            if self.ambiguous_episodes.contains(&episode.id) {
                continue;
            }
            if self.episodes.contains_key(&episode.id) {
                self.episodes.remove(&episode.id);
                self.ambiguous_episodes.insert(episode.id.clone());
                continue;
            }
            if self.episodes.len() + self.ambiguous_episodes.len() >= MAX_ITEMS {
                continue;
            }
            self.episodes.insert(
                episode.id.clone(),
                (series.into(), episode.extension.clone(), detail.into()),
            );
        }
    }
}
// All source ownership transitions and artwork publication occur while this
// lock is held. An opaque generation changes even when credentials don't.
#[derive(Default)]
struct SourceOwners {
    credentials: HashMap<String, Credentials>,
    vault_known: bool,
    generations: HashMap<String, Arc<()>>,
    poster_scopes: HashMap<String, [u8; 16]>,
    playback: HashMap<String, PlaybackMembers>,
}

impl SourceOwners {
    fn contains_key(&self, source_id: &str) -> bool {
        self.vault_known && self.credentials.contains_key(source_id)
    }

    fn get(&self, source_id: &str) -> Option<&Credentials> {
        if !self.vault_known {
            return None;
        }
        self.credentials.get(source_id)
    }

    fn generation(&mut self, source_id: &str) -> Arc<()> {
        // Collect failed/unconnected attempts once their admission is dropped.
        self.generations.retain(|id, generation| {
            self.credentials.contains_key(id) || Arc::strong_count(generation) > 1
        });
        self.generations
            .entry(source_id.to_owned())
            .or_default()
            .clone()
    }

    fn is_current(&self, source_id: &str, generation: &Arc<()>) -> bool {
        self.vault_known
            && self
                .generations
                .get(source_id)
                .is_some_and(|current| Arc::ptr_eq(current, generation))
    }

    fn advance(&mut self, source_id: &str) {
        self.generations.insert(source_id.to_owned(), Arc::new(()));
    }

    fn poster_scope(&mut self, source_id: &str) -> Option<[u8; 16]> {
        if !self.contains_key(source_id) {
            return None;
        }
        if let Some(scope) = self.poster_scopes.get(source_id) {
            return Some(*scope);
        }
        // Bound owners can reuse their own URL-revision cache after restart.
        // Legacy credentials may still fetch fresh details using a process-only
        // scope, but cannot admit their historical catalogue files.
        let scope = if let Some(binding) = self.get(source_id)?.catalogue_binding {
            binding
        } else {
            new_catalogue_binding().ok()?
        };
        self.poster_scopes.insert(source_id.to_owned(), scope);
        Some(scope)
    }

    fn insert(&mut self, source_id: String, credentials: Credentials) {
        self.advance(&source_id);
        self.poster_scopes.remove(&source_id);
        self.credentials.insert(source_id, credentials);
    }

    fn remove(&mut self, source_id: &str) {
        self.credentials.remove(source_id);
        self.generations.remove(source_id);
        self.poster_scopes.remove(source_id);
        self.playback.remove(source_id);
    }
}

const PREPARED_TTL: std::time::Duration = std::time::Duration::from_secs(300);
const PROVIDER_INTENT: &str = "xtream-source-transaction-v1.json";
const MAX_PROVIDER_INTENT_BYTES: u64 = 256 * 1024;
static PREPARE_REQUESTS: Semaphore = Semaphore::const_new(2);

struct PreparedProvider {
    source_id: String,
    expected: Option<sources::SavedXtreamSource>,
    generation: Arc<()>,
    credentials: Credentials,
    catalogue: Catalogue,
    expires: std::time::Instant,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedProviderReceipt {
    token: String,
    source_id: String,
    movies: usize,
    series: usize,
    live_channels: usize,
    live_categories: usize,
    vod_categories: usize,
    series_categories: usize,
    has_epg: bool,
    has_catchup: bool,
    status: Option<String>,
    exp_date: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommittedProviderReceipt {
    source: sources::SavedXtreamSource,
    catalogue: Catalogue,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProviderIntent {
    version: u8,
    source_id: String,
    old: Option<sources::SavedXtreamSource>,
    new: sources::SavedXtreamSource,
    old_connected: bool,
    old_binding: Option<[u8; 16]>,
    new_binding: [u8; 16],
    new_cache_sha256: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProviderRemovalIntent {
    version: u8,
    source_id: String,
    old: sources::SavedXtreamSource,
    original_rows: Vec<sources::SavedXtreamSource>,
    old_connected: bool,
    old_binding: Option<[u8; 16]>,
    previous_vault: VaultEnvelopeIdentity,
    removed_vault: VaultEnvelopeIdentity,
}
impl ProviderRemovalIntent {
    fn removed_rows(&self) -> Vec<sources::SavedXtreamSource> {
        self.original_rows
            .iter()
            .filter(|row| row.id != self.source_id)
            .cloned()
            .collect()
    }
    fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.version == 2
            && valid_source_id(&self.source_id)
            && self.old.id == self.source_id
            && !self.original_rows.is_empty()
            && self.original_rows.len() <= 100
            && self
                .original_rows
                .iter()
                .all(|row| valid_source_id(&row.id) && ids.insert(&row.id))
            && self
                .original_rows
                .iter()
                .find(|row| row.id == self.source_id)
                == Some(&self.old)
            && self.previous_vault.valid()
            && self.removed_vault.valid()
            && if self.old_connected {
                matches!(
                    &self.previous_vault,
                    VaultEnvelopeIdentity::Encrypted { .. }
                ) && matches!(&self.removed_vault, VaultEnvelopeIdentity::Encrypted { .. })
                    && self.previous_vault != self.removed_vault
            } else {
                self.old_binding.is_none() && self.previous_vault == self.removed_vault
            }
    }
}
#[derive(Deserialize)]
#[serde(untagged)]
enum ProviderJournal {
    Setup(Box<ProviderIntent>),
    Remove(Box<ProviderRemovalIntent>),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovedProviderReceipt {
    source_id: String,
    cache_cleanup_pending: bool,
}

fn removal_refused() -> IngestError {
    IngestError::new(
        ErrorCode::Cancelled,
        "Provider removal was not committed. Review Sources before trying again.",
    )
}
fn setup_refused() -> IngestError {
    IngestError::new(ErrorCode::Cancelled,"Provider setup was not committed. The previous source is unchanged; validate the provider again.")
}
fn transaction_error() -> IngestError {
    IngestError::new(
        ErrorCode::Storage,
        "Provider setup could not be durably verified. Reload Sources before retrying.",
    )
}
fn sync_provider_dir(dir: &std::path::Path) -> Result<(), IngestError> {
    #[cfg(unix)]
    fs::File::open(dir)
        .and_then(|file| file.sync_all())
        .map_err(|_| transaction_error())?;
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}
fn write_provider_intent(
    dir: &std::path::Path,
    intent: &impl Serialize,
) -> Result<(), IngestError> {
    use std::io::Write;
    let path = dir.join(PROVIDER_INTENT);
    if !matches!(fs::symlink_metadata(&path),Err(error) if error.kind()==std::io::ErrorKind::NotFound)
    {
        return Err(transaction_error());
    }
    let temporary = dir.join(format!(
        ".xtream-source-transaction-{}.tmp",
        hex_encode(&new_catalogue_binding()?)
    ));
    let prepared = (|| {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|_| transaction_error())?;
        sources::private(&temporary, 0o600).map_err(|_| transaction_error())?;
        let bytes = serde_json::to_vec(intent).map_err(|_| transaction_error())?;
        if bytes.len() as u64 > MAX_PROVIDER_INTENT_BYTES {
            return Err(transaction_error());
        }
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| transaction_error())?;
        drop(file);
        // Atomic create-new publication; never replace a journal owned by
        // another process. An unsupported filesystem refuses setup safely.
        fs::hard_link(&temporary, &path).map_err(|_| transaction_error())?;
        sync_provider_dir(dir)?;
        fs::remove_file(&temporary).map_err(|_| transaction_error())?;
        sync_provider_dir(dir)
    })();
    if prepared.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    prepared
}
fn read_provider_intent(dir: &std::path::Path) -> Result<Option<ProviderJournal>, IngestError> {
    let Some(bytes) = read_provider_bytes(&dir.join(PROVIDER_INTENT), MAX_PROVIDER_INTENT_BYTES)
        .map_err(|_| transaction_error())?
    else {
        return Ok(None);
    };
    let journal: ProviderJournal =
        serde_json::from_slice(&bytes).map_err(|_| transaction_error())?;
    let valid = match &journal {
        ProviderJournal::Setup(journal) => {
            journal.version == 1
                && valid_source_id(&journal.source_id)
                && journal.new.id == journal.source_id
                && journal
                    .old
                    .as_ref()
                    .is_none_or(|row| row.id == journal.source_id)
                && journal.old_binding != Some(journal.new_binding)
                && (journal.old_connected || journal.old_binding.is_none())
                && journal.new_cache_sha256.len() == 64
                && journal
                    .new_cache_sha256
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        }
        ProviderJournal::Remove(journal) => journal.valid(),
    };
    if !valid {
        return Err(transaction_error());
    }
    Ok(Some(journal))
}
fn clear_provider_intent(dir: &std::path::Path) -> Result<(), IngestError> {
    fs::remove_file(dir.join(PROVIDER_INTENT)).map_err(|_| transaction_error())?;
    sync_provider_dir(dir)
}
fn provider_status(catalogue: &Catalogue) -> Option<String> {
    let status = catalogue.user_info.as_ref()?.status.to_ascii_lowercase();
    match status.as_str() {
        "active" => Some("Active".into()),
        "disabled" => Some("Disabled".into()),
        "expired" => Some("Expired".into()),
        "banned" => Some("Banned".into()),
        _ => None,
    }
}
fn provider_expiry(catalogue: &Catalogue) -> Option<String> {
    catalogue
        .user_info
        .as_ref()?
        .exp_date
        .as_ref()
        .filter(|value| {
            ((1..=20).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit()))
                || (value.len() == 10
                    && value.bytes().enumerate().all(|(i, b)| {
                        if i == 4 || i == 7 {
                            b == b'-'
                        } else {
                            b.is_ascii_digit()
                        }
                    }))
        })
        .cloned()
}

#[derive(Clone)]
pub struct Providers {
    dir: Option<PathBuf>,
    connected: Arc<Mutex<SourceOwners>>,
    source_authority: Option<sources::XtreamAuthority>,
    directory_authority:
        Option<std::sync::Arc<crate::source_directory_authority::SourceDirectoryAuthority>>,
    prepared: Arc<Mutex<HashMap<String, PreparedProvider>>>,
    artwork: Arc<Mutex<HashMap<String, Url>>>,
    backdrops: Arc<Mutex<HashMap<String, Url>>>,
}

// Native-only receipt for an exact typed artwork revision. Never serialized.
pub(crate) struct OwnedArtworkReceipt {
    key: String,
    address: String,
    generation: Arc<()>,
    source_epoch: Option<Arc<()>>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OwnedArtworkWireReceipt {
    artwork_key: String,
    mime_type: String,
    bytes: Vec<u8>,
    sha256: String,
}
impl OwnedArtworkWireReceipt {
    fn new(key: &str, art: crate::artwork::Artwork) -> Self {
        let sha256 = hex_encode(&openssl::sha::sha256(&art.bytes));
        Self {
            artwork_key: key.into(),
            mime_type: art.mime_type.into(),
            bytes: art.bytes,
            sha256,
        }
    }
}
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub(crate) enum OwnedArtworkRetryOutcome {
    Replaced {
        artwork: OwnedArtworkWireReceipt,
    },
    Changed {
        artwork: OwnedArtworkWireReceipt,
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

impl Default for Providers {
    fn default() -> Self {
        Self::new(None)
    }
}

impl Providers {
    pub fn new(dir: Option<PathBuf>) -> Self {
        let (connected, vault_known) = match dir.as_ref().map(|d| load_credentials_vault(d)) {
            Some(Ok(connected)) => (connected, true),
            Some(Err(_)) => (HashMap::new(), false),
            None => (HashMap::new(), true),
        };
        // Only the exact connected source's load_cache may hydrate its maps.
        // Directory-wide scanning otherwise admits unowned legacy poster rows.
        Self {
            dir,
            connected: Arc::new(Mutex::new(SourceOwners {
                credentials: connected,
                vault_known,
                ..Default::default()
            })),
            source_authority: None,
            directory_authority: None,
            prepared: Arc::default(),
            artwork: Arc::default(),
            backdrops: Arc::default(),
        }
    }

    pub(crate) fn with_source_authority(mut self, authority: sources::XtreamAuthority) -> Self {
        self.source_authority = Some(authority);
        self
    }
    /// Reconcile the exact provider transaction before publishing either store.
    /// Failure preserves the journal and fences subsequent source operations.
    pub(crate) fn open_source_runtime(
        dir: Option<PathBuf>,
        source_authority: Option<
            std::sync::Arc<crate::source_directory_authority::SourceDirectoryAuthority>,
        >,
    ) -> (sources::Store, Self) {
        let store =
            sources::Store::new(dir.clone()).with_directory_authority(source_authority.clone());
        let mut providers = Self::new(dir).with_source_authority(store.xtream_authority());
        providers.directory_authority = source_authority;
        if providers.recover_source_transaction(&store).is_ok() {
            // Background scheduled capture must not wait for UI hydration.
            let _ = store.initialize_xtream_authority();
        }
        (store, providers)
    }

    fn require_configured(&self, id: &str) -> Result<(), IngestError> {
        self.ensure_directory_current()?;
        if self
            .source_authority
            .as_ref()
            .map_or(cfg!(test), |authority| authority.configured(id))
        {
            Ok(())
        } else {
            Err(IngestError::new(
                ErrorCode::Storage,
                "The provider is not an exact configured source.",
            ))
        }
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

    fn require_enabled(&self, id: &str) -> Result<Option<Arc<()>>, IngestError> {
        self.ensure_directory_current()?;
        match &self.source_authority {
            Some(authority) => authority.enabled_epoch(id).map(Some).ok_or_else(|| {
                IngestError::new(
                    ErrorCode::Storage,
                    "The provider is disabled or no longer configured.",
                )
            }),
            None if cfg!(test) => Ok(None),
            None => Err(IngestError::new(
                ErrorCode::Storage,
                "The provider source authority is unavailable.",
            )),
        }
    }
    fn with_enabled<T>(
        &self,
        id: &str,
        epoch: &Option<Arc<()>>,
        run: impl FnOnce() -> T,
    ) -> Option<T> {
        self.ensure_directory_current().ok()?;
        match (&self.source_authority, epoch) {
            (Some(authority), Some(epoch)) => authority.with_enabled(id, epoch, run),
            (None, None) if cfg!(test) => Some(run()),
            _ => None,
        }
    }
    fn enabled_current(&self, id: &str, epoch: &Option<Arc<()>>) -> bool {
        self.with_enabled(id, epoch, || ()).is_some()
    }
    pub fn connection_status(&self, source_id: &str) -> Option<bool> {
        self.require_configured(source_id).ok()?;
        let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        owners.vault_known.then(|| owners.contains_key(source_id))
    }

    #[cfg(test)]
    pub fn is_connected(&self, source_id: &str) -> bool {
        self.connection_status(source_id) == Some(true)
    }

    // The vault is now unknown: retire all in-memory provider admissions and
    // pending generations, preserving every on-disk record for recovery.
    fn invalidate_unknown_vault(&self, owners: &mut SourceOwners) {
        self.artwork
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clear();
        self.backdrops
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clear();
        *owners = SourceOwners {
            vault_known: false,
            ..Default::default()
        };
    }

    fn verify_vault_matches(
        &self,
        dir: &std::path::Path,
        owners: &mut SourceOwners,
    ) -> Result<(), IngestError> {
        if let Err(error) = self.ensure_directory_current() {
            self.invalidate_unknown_vault(owners);
            return Err(error);
        }
        match load_credentials_vault(dir) {
            Ok(persisted) if persisted == owners.credentials => Ok(()),
            _ => {
                self.invalidate_unknown_vault(owners);
                Err(vault_unavailable())
            }
        }
    }

    #[allow(dead_code)]
    pub fn restore_credentials(&self) {
        if let Some(ref dir) = self.dir {
            let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
            if self.ensure_directory_current().is_err() {
                self.invalidate_unknown_vault(&mut owners);
                return;
            }
            match load_credentials_vault(dir) {
                Ok(loaded) => {
                    for source_id in owners.credentials.keys() {
                        self.retire_artwork(source_id);
                    }
                    // Invalidate every pending owner receipt, including removed IDs.
                    *owners = SourceOwners {
                        credentials: loaded,
                        vault_known: true,
                        ..Default::default()
                    };
                }
                Err(_) => self.invalidate_unknown_vault(&mut owners),
            }
        }
    }

    fn write_cache(
        &self,
        source_id: &str,
        binding: &[u8; 16],
        catalogue: &Catalogue,
    ) -> Result<(), IngestError> {
        self.ensure_directory_current()?;
        let failure = || {
            IngestError::new(
                ErrorCode::Storage,
                "The provider catalogue could not be saved. The previous catalogue was kept.",
            )
        };
        let name = bound_cache_name(source_id, binding).ok_or_else(failure)?;
        let Some(dir) = self.dir.as_ref() else {
            return Ok(());
        };
        let envelope = BoundCatalogueWrite {
            version: CATALOGUE_CACHE_VERSION,
            source_id,
            binding: *binding,
            catalogue,
        };
        let json = serde_json::to_vec(&envelope).map_err(|_| failure())?;
        self.ensure_directory_current()?;
        sources::write_atomically(dir, &name, &json).map_err(|_| failure())
    }

    // Caller owns the source lock. Keep the lock order owner -> poster -> backdrop.
    fn retire_artwork(&self, source_id: &str) {
        let prefix = format!("{source_id}:");
        self.artwork
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .retain(|key, _| !key.starts_with(&prefix));
        self.backdrops
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .retain(|key, _| !key.starts_with(&prefix));
    }

    fn install_posters(&self, source_id: &str, cat: &Catalogue) {
        let mut artwork = self.artwork.lock().unwrap_or_else(|p| p.into_inner());
        let prefix = format!("{source_id}:");
        artwork.retain(|key, _| !key.starts_with(&prefix));
        let mut insert = |kind: &str, id: &str, key: &str, address: Option<&str>| {
            if key != format!("{source_id}:{kind}:{id}") {
                return;
            }
            if let Some(checked) =
                address.and_then(|url| fetch::check_url(url, &Policy::artwork()).ok())
            {
                if artwork.contains_key(key) || artwork.len() < MAX_ARTWORK_URLS {
                    artwork.insert(key.to_owned(), checked);
                }
            }
        };
        for stream in &cat.live_streams {
            insert(
                "live",
                &stream.id,
                &stream.artwork_key,
                stream.stream_icon.as_deref(),
            );
        }
        for (kind, items) in [("movie", &cat.movies), ("series", &cat.series)] {
            for entry in items {
                insert(
                    kind,
                    &entry.id,
                    &entry.artwork_key,
                    entry.icon_url.as_deref(),
                );
            }
        }
    }

    fn publish_catalogue_owned(
        &self,
        source_id: &str,
        generation: &Arc<()>,
        credentials: Option<Credentials>,
        catalogue: &Catalogue,
    ) -> Result<(Option<[u8; 16]>, String), IngestError> {
        let members = PlaybackMembers::catalogue(catalogue)?;
        let publication = members.publication.clone();
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if credentials.is_none() {
            self.require_configured(source_id)?;
        }
        if !owners.is_current(source_id, generation)
            || (credentials.is_none() && !owners.contains_key(source_id))
        {
            return Err(source_changed());
        }
        if self.dir.is_some() && !owners.vault_known {
            return Err(vault_unavailable());
        }
        let previous_binding = owners.get(source_id).and_then(|c| c.catalogue_binding);
        let replacing = credentials.is_some() || previous_binding.is_none();
        let mut candidate = credentials
            .or_else(|| owners.get(source_id).cloned())
            .ok_or_else(source_changed)?;
        let binding = if replacing {
            new_catalogue_binding()?
        } else {
            previous_binding.ok_or_else(source_changed)?
        };
        if replacing && previous_binding == Some(binding) {
            return Err(vault_unavailable());
        }
        if let Some(dir) = self.dir.as_ref() {
            // Refuse to overwrite a vault that has changed or become unreadable
            // since this process admitted its owner map.
            self.verify_vault_matches(dir, &mut owners)?;
            if replacing {
                let name = bound_cache_name(source_id, &binding).ok_or_else(source_changed)?;
                match fs::symlink_metadata(dir.join(name)) {
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    _ => return Err(vault_unavailable()),
                }
            }
        }
        candidate.catalogue_binding = Some(binding);

        // Write a new owner's cache first. The existing vault still points at
        // its old immutable owner filename until the checked vault commit.
        self.write_cache(source_id, &binding, catalogue)?;
        if replacing {
            if let Some(ref dir) = self.dir {
                let mut candidate_map = owners.credentials.clone();
                candidate_map.insert(source_id.to_owned(), candidate.clone());
                if let Err(error) = save_credentials_vault(dir, &candidate_map) {
                    // A checked envelope publication can fail after rename.
                    // Retire an unconfirmed in-memory owner, retaining the new
                    // cache unless the exact old vault remains authenticated.
                    if self.verify_vault_matches(dir, &mut owners).is_ok() {
                        if let Some(name) = bound_cache_name(source_id, &binding) {
                            let _ = fs::remove_file(dir.join(name));
                        }
                    }
                    return Err(error);
                }
            }
            self.retire_artwork(source_id);
            owners.insert(source_id.to_owned(), candidate);
            // Old bound files are no longer reachable after vault commit.
            if let Some(dir) = self.dir.as_ref() {
                if let Some(old) = previous_binding.filter(|old| old != &binding) {
                    if let Some(name) = bound_cache_name(source_id, &old) {
                        let _ = fs::remove_file(dir.join(name));
                    }
                }
            }
        } else {
            owners.advance(source_id);
        }
        owners.playback.insert(source_id.into(), members);
        self.install_posters(source_id, catalogue);
        let scope = owners.poster_scope(source_id);
        self.replace_backdrops(source_id, catalogue, scope.as_ref());
        Ok((scope, publication))
    }

    #[cfg(test)]
    fn publish_catalogue(
        &self,
        source_id: &str,
        generation: &Arc<()>,
        credentials: Option<Credentials>,
        catalogue: &Catalogue,
    ) -> Result<Option<[u8; 16]>, IngestError> {
        self.publish_catalogue_owned(source_id, generation, credentials, catalogue)
            .map(|(scope, _)| scope)
    }

    fn admitted_owner(
        &self,
        source_id: &str,
        message: &'static str,
    ) -> Result<(Credentials, Arc<()>), IngestError> {
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.vault_known {
            return Err(vault_unavailable());
        }
        let credentials = owners
            .get(source_id)
            .cloned()
            .ok_or_else(|| IngestError::new(ErrorCode::Network, message))?;
        let _ = owners.poster_scope(source_id);
        Ok((credentials, owners.generation(source_id)))
    }

    fn replace_backdrops(&self, source_id: &str, catalogue: &Catalogue, scope: Option<&[u8; 16]>) {
        let prefix = format!("{source_id}:");
        let policy = Policy::artwork();
        let mut backdrops = self.backdrops.lock().unwrap_or_else(|p| p.into_inner());
        backdrops.retain(|key, _| !key.starts_with(&prefix));
        let Some(scope) = scope else {
            return;
        };
        for (kind, items) in [("movie", &catalogue.movies), ("series", &catalogue.series)] {
            for entry in items
                .iter()
                .filter(|entry| entry.backdrop_url.is_some())
                .take(MAX_BACKDROPS_PER_KIND)
            {
                if backdrops.len() >= MAX_BACKDROPS {
                    return;
                }
                if entry.artwork_key != format!("{source_id}:{kind}:{}", entry.id) {
                    continue;
                }
                if let Some(checked) = entry
                    .backdrop_url
                    .as_deref()
                    .and_then(|url| fetch::check_url(url, &policy).ok())
                {
                    let handle = backdrop_handle(&entry.artwork_key, scope, checked.as_str());
                    if handle.len() <= 256 {
                        backdrops.entry(handle).or_insert(checked);
                    }
                }
            }
        }
    }

    pub fn frontend_catalogue(&self, source_id: &str, mut catalogue: Catalogue) -> Catalogue {
        let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        let connected = owners.contains_key(source_id);
        let captured_scope = catalogue.poster_owner.take();
        if self.source_authority.is_some()
            && !owners.playback.get(source_id).is_some_and(|members| {
                catalogue.playback_publication.as_deref() == Some(members.publication.as_str())
            })
        {
            catalogue.playback_publication = None;
        }
        let scope = captured_scope.filter(|scope| {
            connected
                && owners.poster_scopes.get(source_id) == Some(scope)
                && (self.source_authority.is_none() || catalogue.playback_publication.is_some())
        });
        let posters = self.artwork.lock().unwrap_or_else(|p| p.into_inner());
        let backdrops = self.backdrops.lock().unwrap_or_else(|p| p.into_inner());
        let project = |base: &str, address: Option<&str>| -> Option<String> {
            let scope = scope.as_ref()?;
            let expected = fetch::check_url(address?, &Policy::artwork()).ok()?;
            let current = posters.get(base)?;
            if current != &expected {
                return None;
            }
            Some(poster_handle(base, scope, current.as_str()))
        };
        for stream in &mut catalogue.live_streams {
            let base = format!("{source_id}:live:{}", stream.id);
            stream.artwork_key = if stream.artwork_key == base {
                project(&base, stream.stream_icon.as_deref()).unwrap_or_default()
            } else {
                String::new()
            };
        }
        for (kind, items) in [
            ("movie", &mut catalogue.movies),
            ("series", &mut catalogue.series),
        ] {
            for entry in items {
                let base = format!("{source_id}:{kind}:{}", entry.id);
                let address = entry.backdrop_url.take();
                entry.backdrop_artwork_key = address
                    .filter(|_| entry.artwork_key == base)
                    .and_then(|url| fetch::check_url(&url, &Policy::artwork()).ok())
                    .and_then(|url| {
                        scope
                            .as_ref()
                            .map(|scope| backdrop_handle(&base, scope, url.as_str()))
                    })
                    .filter(|key| backdrops.contains_key(key));
                entry.artwork_key = if entry.artwork_key == base {
                    project(&base, entry.icon_url.as_deref()).unwrap_or_default()
                } else {
                    String::new()
                };
            }
        }
        if let Some(user) = catalogue.user_info.as_mut() {
            user.username.clear();
        }
        if let Some(server) = catalogue.server_info.as_mut() {
            server.url = None;
        }
        for stream in &mut catalogue.live_streams {
            stream.stream_icon = None;
        }
        for row in catalogue
            .movies
            .iter_mut()
            .chain(catalogue.series.iter_mut())
        {
            row.icon_url = None;
        }
        catalogue
    }

    // Called with the source owner lock held. A detail-admitted poster updates
    // its source item; a missing detail image retains the current catalogue poster.
    fn admit_detail_poster(
        &self,
        owners: &mut SourceOwners,
        source_id: &str,
        generation: &Arc<()>,
        base: &str,
        address: Option<&str>,
    ) -> String {
        if !owners.contains_key(source_id) || !owners.is_current(source_id, generation) {
            return String::new();
        }
        let Some(scope) = owners.poster_scope(source_id) else {
            return String::new();
        };
        let mut posters = self.artwork.lock().unwrap_or_else(|p| p.into_inner());
        // Retire previous detail receipts for the exact item even on omission.
        let detail_prefix = format!("{base}:poster:");
        posters.retain(|key, _| !key.starts_with(&detail_prefix));
        if let Some(checked) =
            address.and_then(|url| fetch::check_url(url, &Policy::artwork()).ok())
        {
            // Detail-specific art may differ from the catalogue's poster. Keep
            // its independently typed handle without invalidating mounted rails.
            let handle = poster_handle(base, &scope, checked.as_str());
            if posters.len() < MAX_ARTWORK_URLS {
                posters.insert(handle.clone(), checked);
                return handle;
            }
        }
        posters
            .get(base)
            .map(|url| poster_handle(base, &scope, url.as_str()))
            .unwrap_or_default()
    }

    fn poster_admission(&self, key: &str) -> Option<(String, String, Arc<()>)> {
        let base = key.split_once(":poster:").map_or(key, |(base, _)| base);
        let mut parts = base.split(':');
        let source_id = parts.next()?;
        let kind = parts.next()?;
        let item = parts.next()?;
        if parts.next().is_some()
            || !matches!(kind, "movie" | "series" | "episode" | "live")
            || id(&Value::String(item.to_owned())).is_none()
        {
            return None;
        }
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        self.require_enabled(source_id).ok()?;
        let scope = owners.poster_scope(source_id)?;
        let posters = self.artwork.lock().unwrap_or_else(|p| p.into_inner());
        let address = posters
            .get(key)
            .or_else(|| posters.get(base))?
            .as_str()
            .to_owned();
        let handle = poster_handle(base, &scope, &address);
        // Old callers may resolve their stable key only to a current admitted
        // revision, never to historical stable-key or global URL cache bytes.
        if key != base && key != handle {
            return None;
        }
        Some((handle, address, owners.generation(source_id)))
    }

    fn admit_detail_backdrop(
        &self,
        source_id: &str,
        owners: &SourceOwners,
        generation: &Arc<()>,
        kind: &str,
        item_id: &str,
        address: Option<&str>,
    ) -> Option<String> {
        if !matches!(kind, "movie" | "series") || id(&Value::String(item_id.to_owned())).is_none() {
            return None;
        }
        let checked = fetch::check_url(address?, &Policy::artwork()).ok()?;
        let scope = owners.poster_scopes.get(source_id)?;
        let handle = backdrop_handle(
            &format!("{source_id}:{kind}:{item_id}"),
            scope,
            checked.as_str(),
        );
        if handle.len() > 256 {
            return None;
        }
        // A retired or replaced authentication attempt cannot admit artwork.
        // Hold the same source-owner lock used by catalogue replacement.
        if !owners.contains_key(source_id) || !owners.is_current(source_id, generation) {
            return None;
        }
        let mut backdrops = self.backdrops.lock().unwrap_or_else(|p| p.into_inner());
        if backdrops.contains_key(&handle) || backdrops.len() < MAX_BACKDROPS {
            backdrops.insert(handle.clone(), checked);
            Some(handle)
        } else {
            None
        }
    }

    fn backdrop_admission(&self, key: &str) -> Option<(String, Arc<()>)> {
        let (source_id, _) = key.split_once(':')?;
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        self.require_enabled(source_id).ok()?;
        if !owners.contains_key(source_id) {
            return None;
        }
        let scope = owners.poster_scopes.get(source_id)?;
        let address = self
            .backdrops
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(key)?
            .as_str()
            .to_owned();
        let (base, _) = key.split_once(":backdrop:")?;
        if backdrop_handle(base, scope, &address) != key {
            return None;
        }
        Some((address, owners.generation(source_id)))
    }

    // Paired requests must not resolve legacy logical aliases or trigger a
    // provider network request. Admission and cache access remain separate so
    // callers can recheck native ownership after disk I/O.
    pub(crate) fn owned_artwork_receipt(&self, key: &str) -> Option<OwnedArtworkReceipt> {
        if key.len() > 256
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'-' | b'_'))
        {
            return None;
        }
        let source = key.split(':').next()?;
        let source_epoch = self.require_enabled(source).ok()?;
        let (address, generation) = if key.contains(":backdrop:") {
            self.backdrop_admission(key)?
        } else if key.contains(":poster:") {
            let (handle, address, generation) = self.poster_admission(key)?;
            if handle != key {
                return None;
            }
            (address, generation)
        } else {
            return None;
        };
        if !self.enabled_current(source, &source_epoch) {
            return None;
        }
        Some(OwnedArtworkReceipt {
            key: key.to_owned(),
            address,
            generation,
            source_epoch,
        })
    }

    // Stripe is acquired before this helper. Lock order:
    // connected -> exact role map -> synchronous cache mutation.
    fn with_current_artwork_owner<T>(
        &self,
        receipt: &OwnedArtworkReceipt,
        run: impl FnOnce() -> T,
    ) -> Option<T> {
        let source = receipt.key.split(':').next()?;
        let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.contains_key(source) || !owners.is_current(source, &receipt.generation) {
            return None;
        }
        let scope = owners.poster_scopes.get(source)?;
        if let Some((base, _)) = receipt.key.split_once(":backdrop:") {
            let map = self.backdrops.lock().unwrap_or_else(|p| p.into_inner());
            let address = map.get(&receipt.key)?.as_str();
            if address != receipt.address || backdrop_handle(base, scope, address) != receipt.key {
                return None;
            }
            self.with_enabled(source, &receipt.source_epoch, run)
        } else if let Some((base, _)) = receipt.key.split_once(":poster:") {
            let map = self.artwork.lock().unwrap_or_else(|p| p.into_inner());
            let address = map.get(&receipt.key).or_else(|| map.get(base))?.as_str();
            if address != receipt.address || poster_handle(base, scope, address) != receipt.key {
                return None;
            }
            self.with_enabled(source, &receipt.source_epoch, run)
        } else {
            None
        }
    }

    pub(crate) fn owned_artwork_receipt_current(&self, receipt: &OwnedArtworkReceipt) -> bool {
        self.owned_artwork_receipt(&receipt.key)
            .is_some_and(|current| {
                current.address == receipt.address
                    && Arc::ptr_eq(&current.generation, &receipt.generation)
                    && match (&current.source_epoch, &receipt.source_epoch) {
                        (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                        (None, None) => true,
                        _ => false,
                    }
            })
    }

    #[cfg(test)]
    fn backdrop_address(&self, key: &str) -> Option<String> {
        self.backdrop_admission(key).map(|(address, _)| address)
    }

    pub fn load_cache(&self, source_id: &str) -> Option<Catalogue> {
        self.require_configured(source_id).ok()?;
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.vault_known {
            return None;
        }
        let binding = owners.get(source_id)?.catalogue_binding?;
        let dir = self.dir.as_ref()?;
        let path = dir.join(bound_cache_name(source_id, &binding)?);
        let bytes = fs::read(path).ok()?;
        let envelope: BoundCatalogue = serde_json::from_slice(&bytes).ok()?;
        if envelope.version != CATALOGUE_CACHE_VERSION
            || envelope.source_id != source_id
            || envelope.binding != binding
        {
            return None;
        }
        let mut cat = envelope.catalogue;
        let members = PlaybackMembers::catalogue(&cat).ok()?;
        self.ensure_directory_current().ok()?;
        cat.playback_publication = Some(members.publication.clone());
        owners.advance(source_id);
        owners.playback.insert(source_id.into(), members);
        self.install_posters(source_id, &cat);
        cat.poster_owner = owners.poster_scope(source_id);
        self.replace_backdrops(source_id, &cat, cat.poster_owner.as_ref());
        Some(cat)
    }
}

fn source_changed() -> IngestError {
    IngestError::new(
        ErrorCode::Network,
        "The provider connection changed before its result was saved.",
    )
}

fn invalid(message: &'static str) -> IngestError {
    IngestError::new(ErrorCode::InvalidUrl, message)
}

fn provider_error() -> IngestError {
    IngestError::new(
        ErrorCode::NotCatalogue,
        "The provider returned data Kinora could not read.",
    )
}

fn checked_server(raw: &str) -> Result<Url, IngestError> {
    let mut url = fetch::check_url(raw, &Policy::xtream())?;
    if url.query().is_some() || url.fragment().is_some() {
        return Err(invalid(
            "Enter the provider server address without a query or fragment.",
        ));
    }
    url.set_path(&format!("{}/", url.path().trim_end_matches('/')));
    Ok(url)
}

fn valid_login(username: &str, password: &str) -> bool {
    (1..=256).contains(&username.chars().count())
        && (1..=256).contains(&password.chars().count())
        && !username.chars().any(char::is_control)
        && !password.chars().any(char::is_control)
}

fn id(value: &Value) -> Option<String> {
    let id = match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    valid_item_id(&id).then_some(id)
}

fn text(value: Option<&Value>, max: usize) -> Option<String> {
    let value = value?.as_str()?.trim();
    (!value.is_empty() && value.chars().count() <= max && !value.chars().any(char::is_control))
        .then(|| value.to_owned())
}

fn series_metadata(info: Option<&Value>) -> (Option<String>, Option<String>) {
    (
        text(info.and_then(|value| value.get("genre")), 512),
        text(info.and_then(|value| value.get("cast")), 2048),
    )
}

fn catalogue_backdrop(row: &Value) -> Option<String> {
    let value = row.get("backdrop_path")?;
    let policy = Policy::artwork();
    let checked = |value: &Value| {
        text(Some(value), 2_048)
            .and_then(|url| fetch::check_url(&url, &policy).ok())
            .map(|url| url.as_str().to_owned())
    };
    if let Some(values) = value.as_array() {
        values
            .iter()
            .take(MAX_BACKDROP_CANDIDATES)
            .find_map(checked)
    } else {
        checked(value)
    }
}

fn backdrop_handle(artwork_key: &str, scope: &[u8; 16], url: &str) -> String {
    let mut value = scope.to_vec();
    value.extend_from_slice(url.as_bytes());
    let fingerprint = openssl::sha::sha256(&value);
    // A refresh that changes this URL must not reuse fetched bytes or retry state.
    format!("{artwork_key}:backdrop:{}", hex_encode(&fingerprint[..12]))
}

fn poster_handle(base: &str, scope: &[u8; 16], url: &str) -> String {
    let mut value = scope.to_vec();
    value.extend_from_slice(url.as_bytes());
    let fingerprint = openssl::sha::sha256(&value);
    format!("{base}:poster:{}", hex_encode(&fingerprint[..12]))
}

fn episode_release_date(info: Option<&Value>) -> Option<String> {
    text(
        info.and_then(|value| {
            value
                .get("releasedate")
                .or_else(|| value.get("release_date"))
                .or_else(|| value.get("air_date"))
        }),
        64,
    )
}

fn number(value: Option<&Value>) -> Option<i32> {
    value?
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .or_else(|| value?.as_str()?.parse::<i32>().ok())
}

fn float(value: Option<&Value>) -> Option<f64> {
    let v = value?;
    if let Some(f) = v.as_f64() {
        return Some(f);
    }
    if let Some(s) = v.as_str() {
        return s.trim().parse::<f64>().ok();
    }
    None
}

fn rows(value: &Value) -> Result<&Vec<Value>, IngestError> {
    let rows = value.as_array().ok_or_else(provider_error)?;
    if rows.len() > MAX_ITEMS {
        return Err(IngestError::new(
            ErrorCode::TooManyEntries,
            "The provider returned more than 25,000 items in one catalogue.",
        ));
    }
    Ok(rows)
}

#[derive(Clone, Copy)]
enum CatalogueSection {
    Categories,
    Live,
    Movies,
    Series,
}

fn catalogue_row_identity(row: &Value, section: CatalogueSection) -> Option<(String, String)> {
    let (id_field, name_field) = match section {
        CatalogueSection::Categories => ("category_id", "category_name"),
        CatalogueSection::Live | CatalogueSection::Movies => ("stream_id", "name"),
        CatalogueSection::Series => ("series_id", "name"),
    };
    Some((
        row.get(id_field).and_then(id)?,
        text(row.get(name_field), MAX_TEXT)?,
    ))
}

fn confirmed_catalogue_array(
    response: Result<Value, IngestError>,
    section: CatalogueSection,
) -> Result<Value, IngestError> {
    let value = response?;
    // An explicit empty array is valid. A failed identity/name parse must
    // never turn a malformed response into a successful partial replacement.
    if rows(&value)?
        .iter()
        .any(|row| catalogue_row_identity(row, section).is_none())
    {
        return Err(IngestError::new(
            ErrorCode::Network,
            "The provider returned an incomplete catalogue. Existing data was not replaced.",
        ));
    }
    Ok(value)
}

fn connection_report_after_auth(
    user_info: Option<UserInfo>,
    server_info: Option<ServerInfo>,
    capabilities: Result<Option<ProviderCapabilities>, IngestError>,
) -> XtreamConnectionReport {
    match capabilities {
        Ok(Some(capabilities)) => XtreamConnectionReport {
            success: true,
            message: "Provider credentials and catalogue listings verified. Playback is not tested.".to_string(),
            user_info,
            server_info,
            capabilities: Some(capabilities),
        },
        _ => XtreamConnectionReport {
            success: false,
            message: "Provider credentials verified, but one or more catalogue listings could not be verified. Import is not ready.".to_string(),
            user_info,
            server_info,
            capabilities: None,
        },
    }
}

fn extension(value: Option<&Value>) -> String {
    let value = text(value, MAX_EXT).unwrap_or_else(|| "m3u8".to_owned());
    if value.bytes().all(|b| b.is_ascii_alphanumeric()) {
        value.to_ascii_lowercase()
    } else {
        "m3u8".to_owned()
    }
}

pub fn format_xtream_catchup_time(timestamp_secs: i64) -> String {
    let secs = timestamp_secs.max(0);
    let days = secs / 86400;
    let day_secs = secs % 86400;
    let hours = day_secs / 3600;
    let minutes = (day_secs % 3600) / 60;

    let mut y = 1970;
    let mut d = days;
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0);
        let days_in_year = if leap { 366 } else { 365 };
        if d < days_in_year {
            break;
        }
        d -= days_in_year;
        y += 1;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0);
    let days_in_months = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let mut m = 1;
    for &dim in &days_in_months {
        if d < dim {
            break;
        }
        d -= dim;
        m += 1;
    }
    let day = d + 1;
    format!("{:04}-{:02}-{:02}:{:02}-{:02}", y, m, day, hours, minutes)
}

fn parse_category(v: &Value) -> Option<Category> {
    let (cat_id, cat_name) = catalogue_row_identity(v, CatalogueSection::Categories)?;
    let parent_id = v.get("parent_id").and_then(id);
    Some(Category {
        id: cat_id,
        name: cat_name,
        parent_id,
    })
}

fn parse_categories(val: &Value) -> Vec<Category> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(parse_category)
        .take(MAX_ITEMS)
        .collect()
}

fn parse_user_info(val: Option<&Value>) -> Option<UserInfo> {
    let u = val?;
    let username = text(u.get("username"), 256)?;
    let status = text(u.get("status"), 64).unwrap_or_else(|| "Unknown".to_string());
    let exp_date = text(u.get("exp_date"), 64);
    let is_trial = text(u.get("is_trial"), 16);
    let active_cons = text(u.get("active_cons"), 16);
    let max_connections = text(u.get("max_connections"), 16);
    let created_at = text(u.get("created_at"), 64);
    let auth = u
        .get("auth")
        .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()))
        .unwrap_or(0);
    Some(UserInfo {
        username,
        status,
        exp_date,
        is_trial,
        active_cons,
        max_connections,
        created_at,
        auth,
    })
}

fn parse_server_info(val: Option<&Value>) -> Option<ServerInfo> {
    let s = val?;
    Some(ServerInfo {
        url: text(s.get("url"), 256),
        port: text(s.get("port"), 16),
        https_port: text(s.get("https_port"), 16),
        server_protocol: text(s.get("server_protocol"), 16),
        rtmp_port: text(s.get("rtmp_port"), 16),
        timezone: text(s.get("timezone"), 64),
        time_now: text(s.get("time_now"), 64),
    })
}

fn parse_live_stream(
    source_id: &str,
    row: &Value,
    artwork_map: &mut HashMap<String, Url>,
) -> Option<LiveStream> {
    let (raw_id, name) = catalogue_row_identity(row, CatalogueSection::Live)?;
    let num = row
        .get("num")
        .and_then(|v| v.as_u64().and_then(|n| u32::try_from(n).ok()));
    let stream_type = text(row.get("stream_type"), 64).unwrap_or_else(|| "live".to_string());
    let epg_channel_id = text(row.get("epg_channel_id"), 128);
    let category_id = row.get("category_id").and_then(id);
    let tv_archive = row
        .get("tv_archive")
        .and_then(|v| v.as_u64().and_then(|n| u32::try_from(n).ok()))
        .unwrap_or(0);
    let tv_archive_duration = row
        .get("tv_archive_duration")
        .and_then(|v| v.as_u64().and_then(|n| u32::try_from(n).ok()))
        .unwrap_or(0);
    let artwork_key = format!("{source_id}:live:{raw_id}");

    let stream_icon = text(row.get("stream_icon"), 2048);
    if let Some(ref icon_url) = stream_icon {
        if let Ok(checked) = fetch::check_url(icon_url, &Policy::artwork()) {
            if artwork_map.contains_key(&artwork_key) || artwork_map.len() < MAX_ARTWORK_URLS {
                artwork_map.insert(artwork_key.clone(), checked);
            }
        }
    }

    Some(LiveStream {
        id: raw_id,
        num,
        name,
        stream_type,
        stream_icon,
        epg_channel_id,
        category_id,
        category_ids: Vec::new(),
        tv_archive,
        tv_archive_duration,
        artwork_key,
    })
}

impl Providers {
    /// Read-only provider preview. The exact existing source and its owner
    /// generation are captured; no credentials, cache or catalogue are saved.
    pub async fn prepare_source(
        &self,
        store: &sources::Store,
        source_id: &str,
        reconnect: bool,
        server: &str,
        username: &str,
        password: &str,
    ) -> Result<PreparedProviderReceipt, IngestError> {
        if !valid_source_id(source_id) || !valid_login(username, password) {
            return Err(invalid(
                "Enter a valid provider address, username and password.",
            ));
        }
        if self.dir.is_none() {
            return Err(transaction_error());
        }
        let expected = store.xtream_row(source_id)?;
        if expected.is_some() != reconnect {
            return Err(source_changed());
        }
        let credentials = Credentials {
            server: checked_server(server)?,
            username: username.into(),
            password: password.into(),
            catalogue_binding: None,
        };
        let generation = {
            let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
            if !owners.vault_known || (!reconnect && owners.contains_key(source_id)) {
                return Err(source_changed());
            }
            owners.generation(source_id)
        };
        let _permit = PREPARE_REQUESTS.try_acquire().map_err(|_| {
            IngestError::new(
                ErrorCode::Busy,
                "Provider validation is busy. Try again shortly.",
            )
        })?;
        let mut catalogue = self.catalogue_for(source_id, &credentials).await?;
        let account_status = provider_status(&catalogue);
        let account_expiry = provider_expiry(&catalogue);
        if let Some(ref mut account) = catalogue.user_info {
            account.username.clear();
            account.status = account_status.unwrap_or_else(|| "Unknown".into());
            account.exp_date = account_expiry;
        }
        if let Some(ref mut server) = catalogue.server_info {
            server.url = None;
        }
        let token = hex_encode(&new_catalogue_binding()?);
        {
            let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
            if !owners.is_current(source_id, &generation)
                || store.xtream_row(source_id)? != expected
            {
                return Err(source_changed());
            }
        }
        let receipt = PreparedProviderReceipt {
            token: token.clone(),
            source_id: source_id.into(),
            movies: catalogue.movies.len(),
            series: catalogue.series.len(),
            live_channels: catalogue.live_streams.len(),
            live_categories: catalogue.live_categories.len(),
            vod_categories: catalogue.vod_categories.len(),
            series_categories: catalogue.series_categories.len(),
            has_epg: catalogue.capabilities.as_ref().is_some_and(|c| c.has_epg),
            has_catchup: catalogue
                .capabilities
                .as_ref()
                .is_some_and(|c| c.has_catchup),
            status: provider_status(&catalogue),
            exp_date: provider_expiry(&catalogue),
        };
        let expires = std::time::Instant::now() + PREPARED_TTL;
        {
            let mut prepared = self.prepared.lock().unwrap_or_else(|p| p.into_inner());
            prepared.retain(|_, draft| draft.expires > std::time::Instant::now());
            if prepared.len() >= 2 || prepared.contains_key(&token) {
                return Err(transaction_error());
            }
            prepared.insert(
                token.clone(),
                PreparedProvider {
                    source_id: source_id.into(),
                    expected,
                    generation,
                    credentials,
                    catalogue,
                    expires,
                },
            );
        }
        let prepared = self.prepared.clone();
        tokio::spawn(async move {
            tokio::time::sleep(PREPARED_TTL).await;
            prepared
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .remove(&token);
        });
        Ok(receipt)
    }

    pub fn cancel_prepared_source(&self, token: &str) -> bool {
        self.prepared
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(token)
            .is_some()
    }

    // The existing bound cache format is immutable for a fresh binding. A
    // checked read is required before a source transaction may reference it.
    fn verify_transaction_cache(
        &self,
        dir: &std::path::Path,
        source_id: &str,
        binding: &[u8; 16],
        expected: Option<&Catalogue>,
    ) -> Result<String, IngestError> {
        use std::io::{BufReader, Read};
        struct HashRead<R> {
            input: R,
            digest: openssl::sha::Sha256,
            count: u64,
        }
        impl<R: Read> Read for HashRead<R> {
            fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
                let read = self.input.read(bytes)?;
                self.count += read as u64;
                if self.count > 256 * 1024 * 1024 {
                    return Err(std::io::Error::other(
                        "Provider cache receipt limit exceeded",
                    ));
                }
                self.digest.update(&bytes[..read]);
                Ok(read)
            }
        }
        let name = bound_cache_name(source_id, binding).ok_or_else(transaction_error)?;
        let file = sources::open_regular_receipt_file(&dir.join(name), 256 * 1024 * 1024)?
            .ok_or_else(transaction_error)?;
        let mut reader = HashRead {
            input: file,
            digest: openssl::sha::Sha256::new(),
            count: 0,
        };
        let raw: BoundCatalogue = serde_json::from_reader(BufReader::new(&mut reader))
            .map_err(|_| transaction_error())?;
        if raw.version != CATALOGUE_CACHE_VERSION
            || raw.source_id != source_id
            || raw.binding != *binding
            || expected.is_some_and(|catalogue| raw.catalogue != *catalogue)
        {
            return Err(transaction_error());
        }
        Ok(hex_encode(&reader.digest.finish()))
    }

    /// Recover before the application exposes sources. Only exact journaled
    /// metadata and exact old/new vault binding may be reconciled. Unknown
    /// state refuses both stores rather than guessing or overwriting an owner.
    pub(crate) fn recover_source_transaction(
        &self,
        store: &sources::Store,
    ) -> Result<(), IngestError> {
        let Some(dir) = self.dir.as_ref() else {
            return Ok(());
        };
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        let run = (|| {
            self.ensure_directory_current()?;
            let Some(journal) = read_provider_intent(dir)? else {
                return Ok(());
            };
            self.verify_vault_matches(dir, &mut owners)?;
            let intent = match journal {
                ProviderJournal::Setup(intent) => *intent,
                ProviderJournal::Remove(intent) => {
                    let intent = *intent;
                    let (vault, identity) = read_credentials_vault_receipt(dir)?;
                    if vault != owners.credentials {
                        return Err(transaction_error());
                    }
                    let binding = owners
                        .get(&intent.source_id)
                        .and_then(|creds| creds.catalogue_binding);
                    let connected = owners.contains_key(&intent.source_id);
                    let current = store.xtream_rows()?;
                    let removed_rows = intent.removed_rows();
                    let current_removed = current == removed_rows;
                    if !current_removed && current != intent.original_rows {
                        return Err(transaction_error());
                    }
                    let old_vault = identity == intent.previous_vault;
                    let new_vault = identity == intent.removed_vault;
                    if !old_vault && !new_vault {
                        return Err(transaction_error());
                    }
                    if old_vault
                        && (connected != intent.old_connected || binding != intent.old_binding)
                        || new_vault && (connected || binding.is_some())
                    {
                        return Err(transaction_error());
                    }
                    // For an already disconnected provider, the authenticated
                    // vault is unchanged either way. Only an exact ordered
                    // native row vector selects the committed or old state.
                    let removed = if old_vault && new_vault {
                        current_removed
                    } else {
                        new_vault
                    };
                    if current_removed != removed {
                        store.xtream_removal_transaction(
                            &intent.source_id,
                            &intent.original_rows,
                            current_removed,
                            removed,
                            || Ok(()),
                        )?;
                    }
                    let wanted = if removed {
                        &removed_rows
                    } else {
                        &intent.original_rows
                    };
                    if store.xtream_rows()?.as_slice() != wanted.as_slice() {
                        return Err(transaction_error());
                    }
                    self.ensure_directory_current()?;
                    if removed {
                        owners.remove(&intent.source_id);
                        self.retire_artwork(&intent.source_id);
                        if !self.cleanup_removed_provider_cache(
                            dir,
                            &intent.source_id,
                            intent.old_binding,
                        ) {
                            // Keep the exact same durable intent for a later
                            // qualified restart. Never silently discard a
                            // confirmed removal's cleanup obligation.
                            store.mark_provider_cleanup_pending();
                            return Err(transaction_error());
                        }
                    }
                    clear_provider_intent(dir)?;
                    return Ok(());
                }
            };
            let binding = owners
                .get(&intent.source_id)
                .and_then(|creds| creds.catalogue_binding);
            let connected = owners.contains_key(&intent.source_id);
            let current = store.xtream_row(&intent.source_id)?;
            let new = connected && binding == Some(intent.new_binding);
            let old = connected == intent.old_connected && binding == intent.old_binding;
            if !new && !old || current != intent.old && current.as_ref() != Some(&intent.new) {
                return Err(transaction_error());
            }
            let replacement = if new {
                if self.verify_transaction_cache(
                    dir,
                    &intent.source_id,
                    &intent.new_binding,
                    None,
                )? != intent.new_cache_sha256
                {
                    return Err(transaction_error());
                }
                Some(&intent.new)
            } else {
                intent.old.as_ref()
            };
            if current.as_ref() != replacement {
                store.xtream_row_transaction(
                    &intent.source_id,
                    current.as_ref(),
                    replacement,
                    || Ok(()),
                )?;
            }
            clear_provider_intent(dir)?;
            let retired = if new {
                intent.old_binding
            } else {
                Some(intent.new_binding)
            };
            if let Some(name) =
                retired.and_then(|binding| bound_cache_name(&intent.source_id, &binding))
            {
                let _ = fs::remove_file(dir.join(name));
            }
            Ok(())
        })();
        if run.is_err() {
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
        }
        run
    }

    pub fn commit_prepared_source(
        &self,
        store: &sources::Store,
        source_id: &str,
        token: &str,
        name: &str,
        now: f64,
    ) -> Result<CommittedProviderReceipt, IngestError> {
        self.ensure_directory_current()?;
        let dir = self.dir.as_ref().ok_or_else(transaction_error)?;
        if !valid_source_id(source_id)
            || name.trim().is_empty()
            || name.chars().count() > 48
            || !now.is_finite()
            || now < 0.0
        {
            return Err(setup_refused());
        }
        let draft = {
            let mut prepared = self.prepared.lock().unwrap_or_else(|p| p.into_inner());
            if !prepared.get(token).is_some_and(|draft| {
                draft.source_id == source_id && draft.expires > std::time::Instant::now()
            }) {
                return Err(setup_refused());
            }
            prepared.remove(token).ok_or_else(setup_refused)?
        };
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.is_current(source_id, &draft.generation)
            || store.xtream_row(source_id)? != draft.expected
        {
            return Err(setup_refused());
        }
        self.verify_vault_matches(dir, &mut owners)?;
        // Never overwrite unresolved recovery material.
        if read_provider_intent(dir)?.is_some() {
            return Err(transaction_error());
        }
        let previous = owners.credentials.clone();
        let old_connected = owners.contains_key(source_id);
        let old_binding = owners
            .get(source_id)
            .and_then(|creds| creds.catalogue_binding);
        let new_binding = new_catalogue_binding()?;
        if old_binding == Some(new_binding) {
            return Err(setup_refused());
        }
        let mut credentials = draft.credentials;
        credentials.catalogue_binding = Some(new_binding);
        let mut candidate = previous.clone();
        candidate.insert(source_id.to_owned(), credentials.clone());
        let mut catalogue = draft.catalogue;
        let members = PlaybackMembers::catalogue(&catalogue)?;
        let publication = members.publication.clone();
        let caps = catalogue.capabilities.as_ref();
        let row = sources::SavedXtreamSource {
            id: source_id.into(),
            name: name.trim().into(),
            added_at: draft.expected.as_ref().map_or(now, |row| row.added_at),
            last_success: Some(now),
            movies: catalogue.movies.len() as u32,
            series: catalogue.series.len() as u32,
            live_channels: catalogue.live_streams.len() as u32,
            has_live: caps.map_or(!catalogue.live_streams.is_empty(), |c| c.has_live),
            has_vod: caps.map_or(!catalogue.movies.is_empty(), |c| c.has_vod),
            has_series: caps.map_or(!catalogue.series.is_empty(), |c| c.has_series),
            has_epg: caps.is_some_and(|c| c.has_epg),
            has_catchup: caps.is_some_and(|c| c.has_catchup),
            status: provider_status(&catalogue),
            exp_date: provider_expiry(&catalogue),
            enabled: draft.expected.as_ref().is_none_or(|row| row.enabled),
        };
        let cache_name = bound_cache_name(source_id, &new_binding).ok_or_else(transaction_error)?;
        if !matches!(fs::symlink_metadata(dir.join(&cache_name)),Err(error) if error.kind()==std::io::ErrorKind::NotFound)
        {
            return Err(setup_refused());
        }
        self.write_cache(source_id, &new_binding, &catalogue)
            .map_err(|_| setup_refused())?;
        let new_cache_sha256 = match sync_provider_dir(dir).and_then(|_| {
            self.verify_transaction_cache(dir, source_id, &new_binding, Some(&catalogue))
        }) {
            Ok(digest) => digest,
            Err(_) => {
                let _ = fs::remove_file(dir.join(&cache_name));
                return Err(setup_refused());
            }
        };
        let intent = ProviderIntent {
            version: 1,
            source_id: source_id.into(),
            old: draft.expected.clone(),
            new: row.clone(),
            old_connected,
            old_binding,
            new_binding,
            new_cache_sha256,
        };
        if write_provider_intent(dir, &intent).is_err() {
            // Intent creation may have reached disk. Do not continue with a
            // partially written or uncertain journal.
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
            return Err(transaction_error());
        }
        let result =
            store.xtream_row_transaction(source_id, draft.expected.as_ref(), Some(&row), || {
                let written =
                    save_credentials_vault(dir, &candidate).and_then(|_| sync_provider_dir(dir));
                let verified = load_credentials_vault(dir);
                if written.is_ok() && verified.as_ref().is_ok_and(|vault| *vault == candidate) {
                    return Ok(());
                }
                // If the vault is precisely old, source metadata can safely be
                // reverted; otherwise retain the journal for cold recovery.
                Err((
                    transaction_error(),
                    !verified.as_ref().is_ok_and(|vault| *vault == previous),
                ))
            });
        if result.is_err() {
            let rolled_back = store
                .xtream_row(source_id)
                .is_ok_and(|row| row == draft.expected)
                && load_credentials_vault(dir).is_ok_and(|vault| vault == previous);
            if rolled_back && clear_provider_intent(dir).is_ok() {
                let _ = fs::remove_file(dir.join(&cache_name));
                return Err(setup_refused());
            }
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
            return Err(transaction_error());
        }
        if clear_provider_intent(dir).is_err() {
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
            return Err(transaction_error());
        }
        self.retire_artwork(source_id);
        owners.insert(source_id.into(), credentials);
        owners.playback.insert(source_id.into(), members);
        catalogue.playback_publication = Some(publication);
        self.install_posters(source_id, &catalogue);
        catalogue.poster_owner = owners.poster_scope(source_id);
        self.replace_backdrops(source_id, &catalogue, catalogue.poster_owner.as_ref());
        if let Some(name) = old_binding.and_then(|binding| bound_cache_name(source_id, &binding)) {
            let _ = fs::remove_file(dir.join(name));
        }
        drop(owners);
        let mut catalogue = self.frontend_catalogue(source_id, catalogue);
        if let Some(ref mut user) = catalogue.user_info {
            user.username.clear();
        }
        if let Some(ref mut server) = catalogue.server_info {
            server.url = None;
        }
        for stream in &mut catalogue.live_streams {
            stream.stream_icon = None;
        }
        for entry in catalogue
            .movies
            .iter_mut()
            .chain(catalogue.series.iter_mut())
        {
            entry.icon_url = None;
        }
        Ok(CommittedProviderReceipt {
            source: row,
            catalogue,
        })
    }

    fn cleanup_removed_provider_cache(
        &self,
        dir: &std::path::Path,
        source_id: &str,
        binding: Option<[u8; 16]>,
    ) -> bool {
        if self.ensure_directory_current().is_err() {
            return false;
        }
        let mut paths = vec![dir.join(format!("xtream-{source_id}.json"))];
        if let Some(name) = binding.and_then(|value| bound_cache_name(source_id, &value)) {
            paths.push(dir.join(name));
        }
        let mut complete = true;
        for path in paths {
            if self.ensure_directory_current().is_err() {
                return false;
            }
            match fs::remove_file(path) {
                Ok(()) => (),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                Err(_) => complete = false,
            }
        }
        complete && sync_provider_dir(dir).is_ok()
    }

    /// An exact saved provider removal is distinct from merely disconnecting
    /// its credentials. Use the same single-row/vault journal as setup and
    /// never acknowledge a provider still present in saved configuration.
    pub fn remove_saved_source(
        &self,
        store: &sources::Store,
        source_id: &str,
        expected: &sources::SavedXtreamSource,
    ) -> Result<RemovedProviderReceipt, IngestError> {
        self.ensure_directory_current()?;
        let dir = self.dir.as_ref().ok_or_else(transaction_error)?;
        if !valid_source_id(source_id) || expected.id != source_id {
            return Err(removal_refused());
        }
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        self.require_configured(source_id)?;
        let original_rows = store.xtream_rows()?;
        if original_rows.iter().find(|row| row.id == source_id) != Some(expected) {
            return Err(removal_refused());
        }
        let (previous, previous_vault) = match read_credentials_vault_receipt(dir) {
            Ok(receipt) => receipt,
            Err(error) => {
                self.invalidate_unknown_vault(&mut owners);
                return Err(error);
            }
        };
        if !owners.vault_known || previous != owners.credentials {
            self.invalidate_unknown_vault(&mut owners);
            return Err(vault_unavailable());
        }
        if read_provider_intent(dir)?.is_some() {
            return Err(transaction_error());
        }
        let old_connected = owners.contains_key(source_id);
        let old_binding = owners
            .get(source_id)
            .and_then(|creds| creds.catalogue_binding);
        let mut candidate = previous.clone();
        candidate.remove(source_id);
        // Prepare the exact encrypted bytes once, before journal admission.
        // An already-disconnected source needs no new envelope or salt.
        let prepared = if old_connected {
            Some(encrypt_credentials_vault(dir, &candidate, false)?)
        } else {
            None
        };
        let removed_vault = prepared
            .as_deref()
            .map_or_else(|| previous_vault.clone(), VaultEnvelopeIdentity::encrypted);
        let intent = ProviderRemovalIntent {
            version: 2,
            source_id: source_id.into(),
            old: expected.clone(),
            original_rows,
            old_connected,
            old_binding,
            previous_vault,
            removed_vault,
        };
        if !intent.valid() {
            return Err(transaction_error());
        }
        let removed_rows = intent.removed_rows();
        self.ensure_directory_current()?;
        if write_provider_intent(dir, &intent).is_err() {
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
            return Err(transaction_error());
        }
        let verified = |wanted: &HashMap<String, Credentials>, identity: &VaultEnvelopeIdentity| {
            self.ensure_directory_current().is_ok()
                && read_credentials_vault_receipt(dir)
                    .is_ok_and(|(actual, receipt)| actual == *wanted && receipt == *identity)
        };
        let result =
            store.xtream_removal_transaction(source_id, &intent.original_rows, false, true, || {
                if !verified(&previous, &intent.previous_vault) {
                    return Err((transaction_error(), true));
                }
                let written = if let Some(bytes) = prepared.as_ref() {
                    write_credentials_envelope(dir, bytes, &intent.previous_vault, || {
                        self.ensure_directory_current()
                    })
                } else {
                    Ok(())
                };
                if written.is_ok() && verified(&candidate, &intent.removed_vault) {
                    return Ok(());
                }
                Err((
                    transaction_error(),
                    !verified(&previous, &intent.previous_vault),
                ))
            });
        if result.is_err() {
            let rolled_back = store
                .xtream_rows()
                .is_ok_and(|rows| rows == intent.original_rows)
                && verified(&previous, &intent.previous_vault);
            if rolled_back
                && self.ensure_directory_current().is_ok()
                && clear_provider_intent(dir).is_ok()
            {
                return Err(removal_refused());
            }
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
            return Err(transaction_error());
        }
        if !store.xtream_rows().is_ok_and(|rows| rows == removed_rows)
            || !verified(&candidate, &intent.removed_vault)
        {
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
            return Err(transaction_error());
        }
        owners.remove(source_id);
        self.retire_artwork(source_id);
        let cache_cleanup_pending =
            !self.cleanup_removed_provider_cache(dir, source_id, old_binding);
        if cache_cleanup_pending {
            // Durable identity and exact row removal are confirmed. Leave
            // the journal and block additional edits until cleanup recovers.
            store.mark_provider_cleanup_pending();
        } else if self.ensure_directory_current().is_err() || clear_provider_intent(dir).is_err() {
            store.mark_provider_recovery_required();
            self.invalidate_unknown_vault(&mut owners);
            return Err(transaction_error());
        }
        Ok(RemovedProviderReceipt {
            source_id: source_id.into(),
            cache_cleanup_pending,
        })
    }

    pub async fn test_connection(
        &self,
        server: &str,
        username: &str,
        password: &str,
    ) -> Result<XtreamConnectionReport, IngestError> {
        let server_url = checked_server(server)?;
        if !valid_login(username, password) {
            return Ok(XtreamConnectionReport {
                success: false,
                message: "Enter a valid username and password.".to_string(),
                user_info: None,
                server_info: None,
                capabilities: None,
            });
        }
        let credentials = Credentials {
            catalogue_binding: None,
            server: server_url,
            username: username.to_string(),
            password: password.to_string(),
        };

        let auth_val = match self.request(&credentials, None).await {
            Ok(v) => v,
            Err(e) => {
                return Ok(XtreamConnectionReport {
                    success: false,
                    message: format!("Connection failed: {}", e.message),
                    user_info: None,
                    server_info: None,
                    capabilities: None,
                });
            }
        };

        let mut user_info = parse_user_info(auth_val.get("user_info"));
        let mut server_info = parse_server_info(auth_val.get("server_info"));
        if let Some(user) = user_info.as_mut() {
            user.username.clear();
        }
        if let Some(info) = server_info.as_mut() {
            info.url = None;
        }

        if user_info.as_ref().map(|u| u.auth).unwrap_or(0) != 1 {
            return Ok(XtreamConnectionReport {
                success: false,
                message: "Authentication rejected by provider. Check your username and password."
                    .to_string(),
                user_info,
                server_info,
                capabilities: None,
            });
        }

        let capabilities = self
            .catalogue_sections(
                "xt-probe",
                &credentials,
                user_info.clone(),
                server_info.clone(),
            )
            .await
            .map(|catalogue| catalogue.capabilities);
        Ok(connection_report_after_auth(
            user_info,
            server_info,
            capabilities,
        ))
    }

    pub async fn catalogue(&self, source_id: &str) -> Result<Catalogue, IngestError> {
        self.require_configured(source_id)?;
        let (credentials, generation) = self.admitted_owner(
            source_id,
            "Reconnect to this provider before refreshing its channels and catalogue.",
        )?;
        let mut catalogue = self.catalogue_for(source_id, &credentials).await?;
        let (scope, publication) =
            self.publish_catalogue_owned(source_id, &generation, None, &catalogue)?;
        catalogue.poster_owner = scope;
        catalogue.playback_publication = Some(publication);
        Ok(catalogue)
    }

    async fn catalogue_for(
        &self,
        source_id: &str,
        credentials: &Credentials,
    ) -> Result<Catalogue, IngestError> {
        let auth_val = self.request(credentials, None).await?;
        let user_info = parse_user_info(auth_val.get("user_info"));
        let authenticated = auth_val
            .get("user_info")
            .and_then(|info| info.get("auth"))
            .and_then(|value| value.as_i64().or_else(|| value.as_str()?.parse().ok()))
            == Some(1);
        if !authenticated {
            return Err(IngestError::new(
                ErrorCode::Network,
                "The provider did not accept this login.",
            ));
        }
        let server_info = parse_server_info(auth_val.get("server_info"));

        self.catalogue_sections(source_id, credentials, user_info, server_info)
            .await
    }

    // Used both for import/refresh and for the read-only connection probe.
    async fn catalogue_sections(
        &self,
        source_id: &str,
        credentials: &Credentials,
        user_info: Option<UserInfo>,
        server_info: Option<ServerInfo>,
    ) -> Result<Catalogue, IngestError> {
        let live_categories_val = confirmed_catalogue_array(
            self.request(credentials, Some(("get_live_categories", None)))
                .await,
            CatalogueSection::Categories,
        )?;
        let vod_categories_val = confirmed_catalogue_array(
            self.request(credentials, Some(("get_vod_categories", None)))
                .await,
            CatalogueSection::Categories,
        )?;
        let series_categories_val = confirmed_catalogue_array(
            self.request(credentials, Some(("get_series_categories", None)))
                .await,
            CatalogueSection::Categories,
        )?;

        let live_categories = parse_categories(&live_categories_val);
        let vod_categories = parse_categories(&vod_categories_val);
        let series_categories = parse_categories(&series_categories_val);

        let vod_cat_names: HashMap<String, String> = vod_categories
            .iter()
            .map(|c| (c.id.clone(), c.name.clone()))
            .collect();
        let series_cat_names: HashMap<String, String> = series_categories
            .iter()
            .map(|c| (c.id.clone(), c.name.clone()))
            .collect();

        let live_val = confirmed_catalogue_array(
            self.request(credentials, Some(("get_live_streams", None)))
                .await,
            CatalogueSection::Live,
        )?;
        let mut live_streams = Vec::new();
        if let Some(arr) = live_val.as_array() {
            let mut artwork = HashMap::new();
            for row in arr.iter().take(MAX_ITEMS) {
                live_streams.push(
                    parse_live_stream(source_id, row, &mut artwork).ok_or_else(provider_error)?,
                );
            }
        }

        let movies = confirmed_catalogue_array(
            self.request(credentials, Some(("get_vod_streams", None)))
                .await,
            CatalogueSection::Movies,
        )?;
        let series = confirmed_catalogue_array(
            self.request(credentials, Some(("get_series", None))).await,
            CatalogueSection::Series,
        )?;

        let mut movie_rows = Vec::new();
        let mut series_rows = Vec::new();
        for (kind, value, output, cat_names) in [
            ("movie", &movies, &mut movie_rows, &vod_cat_names),
            ("series", &series, &mut series_rows, &series_cat_names),
        ] {
            let item_rows = rows(value)?;
            let mut backdrop_count = 0;
            for row in item_rows {
                let section = if kind == "movie" {
                    CatalogueSection::Movies
                } else {
                    CatalogueSection::Series
                };
                let (raw_id, name) =
                    catalogue_row_identity(row, section).ok_or_else(provider_error)?;
                let image = if kind == "movie" {
                    "stream_icon"
                } else {
                    "cover"
                };
                let artwork_key = format!("{source_id}:{kind}:{raw_id}");
                let cat_id = row.get("category_id").and_then(id);
                let cat_name = cat_id.as_ref().and_then(|c| cat_names.get(c)).cloned();
                let backdrop_url = if backdrop_count < MAX_BACKDROPS_PER_KIND {
                    catalogue_backdrop(row)
                } else {
                    None
                };
                if backdrop_url.is_some() {
                    backdrop_count += 1;
                }
                let icon_url = text(row.get(image), 2_048);
                output.push(Entry {
                    id: raw_id,
                    name,
                    category_id: cat_id,
                    category_name: cat_name,
                    year: number(row.get("year").or_else(|| row.get("releaseDate"))),
                    rating: float(row.get("rating")),
                    plot: text(row.get("plot"), 8_192),
                    extension: extension(row.get("container_extension")),
                    artwork_key,
                    icon_url,
                    backdrop_url,
                    backdrop_artwork_key: None,
                });
            }
        }

        let has_live = !live_streams.is_empty();
        let has_vod = !movie_rows.is_empty();
        let has_series = !series_rows.is_empty();
        let has_epg = live_streams.iter().any(|s| s.epg_channel_id.is_some());
        let has_catchup = live_streams.iter().any(|s| s.tv_archive > 0);

        let capabilities = ProviderCapabilities {
            has_live,
            has_vod,
            has_series,
            has_epg,
            has_catchup,
            live_count: live_streams.len() as u32,
            vod_count: movie_rows.len() as u32,
            series_count: series_rows.len() as u32,
            live_categories_count: live_categories.len() as u32,
            vod_categories_count: vod_categories.len() as u32,
            series_categories_count: series_categories.len() as u32,
        };

        let catalogue = Catalogue {
            poster_owner: None,
            playback_publication: None,
            movies: movie_rows,
            series: series_rows,
            live_streams,
            live_categories,
            vod_categories,
            series_categories,
            user_info,
            server_info,
            capabilities: Some(capabilities),
        };
        Ok(catalogue)
    }

    /// Resolve the exact enabled, currently published item under the same
    /// owner lock that prevents reconnect from replacing its credentials.
    /// Direct native stream opening keeps that lock and the durable source
    /// epoch held through admission, not merely through URL construction.
    /// At schedule creation, bind the exact native live channel and the
    /// credential-vault binding, not the process-local playback URL.
    /// Explicit IPC callers pass their selected publication. Only the native
    /// automatic rule engine may capture the current owner's publication.
    pub(crate) fn capture_scheduled_owner(
        &self,
        channel_id: &str,
        publication: Option<&str>,
    ) -> Result<ScheduledXtreamOwner, IngestError> {
        let (source, item) = xtream_channel_identity(channel_id).ok_or_else(source_changed)?;
        let epoch = self.require_enabled(source)?;
        if publication.is_none()
            && !self
                .connected
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .playback
                .contains_key(source)
        {
            // A background rule may run before a renderer hydrates the cache.
            let _ = self.load_cache(source);
        }
        let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        let credentials = owners.get(source).ok_or_else(source_changed)?;
        let binding = credentials.catalogue_binding.ok_or_else(source_changed)?;
        let members = owners.playback.get(source).ok_or_else(source_changed)?;
        if publication.is_some_and(|requested| requested != members.publication) {
            return Err(source_changed());
        }
        let channel_sha256 = members
            .live_fingerprints
            .get(item)
            .cloned()
            .ok_or_else(source_changed)?;
        self.with_enabled(source, &epoch, || ScheduledXtreamOwner {
            source_id: source.into(),
            item_id: item.into(),
            role: "live".into(),
            account_sha256: account_fingerprint(source, &binding),
            channel_sha256,
        })
        .ok_or_else(source_changed)
    }

    /// Resolve only at the scheduled capture's due time. The durable account
    /// and channel identity must match the current enabled native source,
    /// with a currently admitted catalogue (cold exact cache if necessary).
    /// Hold both provider and source authority across actual capture admission.
    pub(crate) fn with_due_scheduled_owner<T>(
        &self,
        owner: &ScheduledXtreamOwner,
        channel_id: &str,
        open: impl FnOnce(&Url) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        if !owner.matches_channel(channel_id) {
            return Err(scheduled_provider_error("Recording source identity is invalid. Recreate this schedule from the current provider channel."));
        }
        let source = owner.source_id.as_str();
        let item = owner.item_id.as_str();
        // A fresh read is affordable at scheduled admission (unlike per
        // artwork request). Detect a changed durable document even if an
        // external process has not updated our in-memory source snapshot.
        let dir = self.dir.as_ref().ok_or_else(|| {
            scheduled_provider_error("Recording provider storage is unavailable.")
        })?;
        let receipt_store = sources::Store::new(Some(dir.clone()))
            .with_directory_authority(self.directory_authority.clone());
        let persisted = receipt_store.xtream_row(source).map_err(|_| {
            scheduled_provider_error("Recording source configuration could not be verified.")
        })?;
        if !persisted.is_some_and(|row| row.enabled) {
            return Err(scheduled_provider_error(
                "Recording source is disabled or no longer configured.",
            ));
        }
        let epoch = self.require_enabled(source).map_err(|_| {
            scheduled_provider_error("Recording source is disabled or no longer configured.")
        })?;
        if !self
            .connected
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .playback
            .contains_key(source)
        {
            let _ = self.load_cache(source);
        }
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        self.verify_vault_matches(dir, &mut owners).map_err(|_| {
            scheduled_provider_error(
                "Recording provider credential vault changed or could not be verified.",
            )
        })?;
        let credentials=owners.get(source).ok_or_else(||scheduled_provider_error("Recording provider credentials are unavailable. Reconnect and recreate this schedule."))?;
        let binding = credentials.catalogue_binding.ok_or_else(|| {
            scheduled_provider_error(
                "Recording provider account identity is unavailable. Recreate this schedule.",
            )
        })?;
        if account_fingerprint(source, &binding) != owner.account_sha256 {
            return Err(scheduled_provider_error(
                "Recording provider account changed after scheduling. Recreate this schedule.",
            ));
        }
        let members=owners.playback.get(source).ok_or_else(||scheduled_provider_error("Recording provider catalogue is unavailable. Refresh the provider and recreate this schedule."))?;
        if members.live_fingerprints.get(item) != Some(&owner.channel_sha256) {
            return Err(scheduled_provider_error("Recording provider channel changed or is no longer available. Recreate this schedule."));
        }
        // The current publication and its exact live membership are held by
        // this owner lock until the DVR has admitted the local capture.
        let path = format!(
            "live/{}/{}/{}.m3u8",
            credentials.username, credentials.password, item
        );
        let mut url = credentials.server.clone();
        url.set_path(&format!("{}{}", url.path(), path));
        self.with_enabled(source, &epoch, || open(&url))
            .ok_or_else(|| {
                scheduled_provider_error(
                    "Recording provider was disabled or changed before capture began.",
                )
            })?
    }

    pub(crate) fn with_stream_url<T>(
        &self,
        source_id: &str,
        stream_type: &str,
        item_id: &str,
        requested_ext: Option<&str>,
        publication: Option<&str>,
        open: impl FnOnce(&Url) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        self.with_exact_stream_url(
            ExactStreamRequest {
                source_id,
                stream_type,
                item_id,
                requested_ext,
                publication,
                parent_series: None,
                detail_publication: None,
            },
            open,
        )
    }

    pub(crate) fn with_exact_stream_url<T>(
        &self,
        request: ExactStreamRequest<'_>,
        open: impl FnOnce(&Url) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let ExactStreamRequest {
            source_id,
            stream_type,
            item_id,
            requested_ext,
            publication,
            parent_series,
            detail_publication,
        } = request;
        if !["live", "movie", "series"].contains(&stream_type)
            || id(&Value::String(item_id.into())).is_none()
        {
            return Err(invalid("Invalid provider stream identifier or role."));
        }
        let source_epoch = self.require_enabled(source_id)?;
        let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        let creds = owners.get(source_id).ok_or_else(source_changed)?;
        let legal_ext = |e: &str| {
            !e.is_empty() && e.len() <= 12 && e.chars().all(|c| c.is_ascii_alphanumeric())
        };
        let fallback = if stream_type == "live" { "m3u8" } else { "mp4" };
        let mut ext = requested_ext.filter(|e| legal_ext(e)).unwrap_or(fallback);
        if self.source_authority.is_some() {
            let members = owners.playback.get(source_id).ok_or_else(source_changed)?;
            if publication != Some(members.publication.as_str()) {
                return Err(source_changed());
            }
            if stream_type != "series" && (parent_series.is_some() || detail_publication.is_some())
            {
                return Err(source_changed());
            }
            match stream_type {
                "live" => {
                    if !members.live.contains(item_id) || !matches!(ext, "m3u8" | "ts") {
                        return Err(source_changed());
                    }
                }
                "movie" | "series" => {
                    let actual = if stream_type == "movie" {
                        members.movies.get(item_id)
                    } else {
                        members
                            .episodes
                            .get(item_id)
                            .and_then(|(parent, ext, detail)| {
                                (parent_series == Some(parent.as_str())
                                    && detail_publication == Some(detail.as_str())
                                    && requested_ext == Some(ext.as_str()))
                                .then_some(ext)
                            })
                    }
                    .ok_or_else(source_changed)?;
                    if !legal_ext(actual)
                        || requested_ext.is_some_and(|requested| requested != actual)
                    {
                        return Err(source_changed());
                    }
                    ext = actual;
                }
                _ => return Err(source_changed()),
            }
        }
        let path = format!(
            "{}/{}/{}/{}.{}",
            stream_type, creds.username, creds.password, item_id, ext
        );
        let mut url = creds.server.clone();
        url.set_path(&format!("{}{}", url.path(), path));
        self.with_enabled(source_id, &source_epoch, || open(&url))
            .ok_or_else(source_changed)?
    }

    /// Paired playback must never use the compatibility path available to an
    /// unconfigured test/standalone provider. Keep the current durable source
    /// epoch and exact catalogue publication held through proxy admission.
    pub(crate) fn with_paired_stream_url<T>(
        &self,
        reference: OwnedStreamRef<'_>,
        open: impl FnOnce(&Url) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        if self.source_authority.is_none() {
            return Err(source_changed());
        }
        self.with_stream_url(
            reference.source_id,
            reference.role,
            reference.item_id,
            reference.extension,
            Some(reference.publication),
            open,
        )
    }

    #[cfg(test)]
    pub fn get_stream_url(
        &self,
        source_id: &str,
        stream_type: &str,
        item_id: &str,
        extension: Option<&str>,
    ) -> Result<Url, IngestError> {
        let publication = self
            .connected
            .lock()
            .unwrap()
            .playback
            .get(source_id)
            .map(|member| member.publication.clone());
        self.with_stream_url(
            source_id,
            stream_type,
            item_id,
            extension,
            publication.as_deref(),
            |url| Ok(url.clone()),
        )
    }

    /// Resolve a current catch-up capability only from a selected publication
    /// or exact durable source/account/channel proof, never both or neither.
    pub(crate) fn resolve_catchup_owner(
        &self,
        source_id: &str,
        stream_id: &str,
        start_timestamp: i64,
        duration_mins: u32,
        selected_publication: Option<&str>,
        expected_owner: Option<&CatchupOwnerProof>,
    ) -> Result<CatchupOwnerReceipt, IngestError> {
        if self.source_authority.is_none()
            || selected_publication.is_some() == expected_owner.is_some()
        {
            return Err(source_changed());
        }
        let epoch = self.require_enabled(source_id)?;
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        let dir = self.dir.as_ref().ok_or_else(source_changed)?;
        self.verify_vault_matches(dir, &mut owners)?;
        let creds = owners.get(source_id).ok_or_else(source_changed)?;
        let members = owners.playback.get(source_id).ok_or_else(source_changed)?;
        let proof = exact_catchup_owner(
            source_id,
            stream_id,
            creds,
            members,
            start_timestamp,
            duration_mins,
            catchup_now()?,
        )?;
        if selected_publication.is_some_and(|p| p != members.publication)
            || expected_owner.is_some_and(|p| p != &proof)
        {
            return Err(source_changed());
        }
        self.with_enabled(source_id, &epoch, || CatchupOwnerReceipt {
            source_id: source_id.into(),
            stream_id: stream_id.into(),
            start_timestamp,
            duration_mins,
            publication: members.publication.clone(),
            owner: proof,
        })
        .ok_or_else(source_changed)
    }

    pub(crate) fn with_catchup_url<T>(
        &self,
        request: CatchupOpenRequest<'_>,
        open: impl FnOnce(&Url) -> Result<T, IngestError>,
    ) -> Result<T, IngestError> {
        let CatchupOpenRequest {
            source_id,
            stream_id,
            start_timestamp,
            duration_mins,
            publication,
            expected_owner,
        } = request;
        if id(&Value::String(stream_id.into())).is_none() {
            return Err(invalid("Invalid stream identifier."));
        }
        if !(1..=1440).contains(&duration_mins) {
            return Err(invalid("Duration must be between 1 minute and 24 hours."));
        }
        let epoch = self.require_enabled(source_id)?;
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if self.source_authority.is_some() {
            let dir = self.dir.as_ref().ok_or_else(source_changed)?;
            self.verify_vault_matches(dir, &mut owners)?;
        }
        let creds = owners.get(source_id).ok_or_else(source_changed)?;
        if self.source_authority.is_some() {
            let members = owners.playback.get(source_id).ok_or_else(source_changed)?;
            if publication != Some(members.publication.as_str()) {
                return Err(source_changed());
            }
            let proof = exact_catchup_owner(
                source_id,
                stream_id,
                creds,
                members,
                start_timestamp,
                duration_mins,
                catchup_now()?,
            )?;
            if expected_owner != Some(&proof) {
                return Err(source_changed());
            }
        }
        let path = format!(
            "timeshift/{}/{}/{}/{}/{}.m3u8",
            creds.username,
            creds.password,
            duration_mins,
            format_xtream_catchup_time(start_timestamp),
            stream_id
        );
        let mut url = creds.server.clone();
        let base_path = url.path().trim_end_matches('/');
        let full_path = if base_path.is_empty() {
            format!("/{}", path)
        } else {
            format!("{}/{}", base_path, path)
        };
        url.set_path(&full_path);
        self.with_enabled(source_id, &epoch, || open(&url))
            .ok_or_else(source_changed)?
    }
    #[cfg(test)]
    pub fn get_catchup_url(
        &self,
        source_id: &str,
        stream_id: &str,
        start_timestamp: i64,
        duration_mins: u32,
    ) -> Result<Url, IngestError> {
        let publication = self
            .connected
            .lock()
            .unwrap()
            .playback
            .get(source_id)
            .map(|member| member.publication.clone());
        self.with_catchup_url(
            CatchupOpenRequest {
                source_id,
                stream_id,
                start_timestamp,
                duration_mins,
                publication: publication.as_deref(),
                expected_owner: None,
            },
            |url| Ok(url.clone()),
        )
    }

    pub async fn vod_details(
        &self,
        source_id: &str,
        vod_id: &str,
    ) -> Result<MovieDetails, IngestError> {
        if id(&Value::String(vod_id.to_string())).is_none() {
            return Err(invalid("That movie identifier is not valid."));
        }
        let source_epoch = self.require_enabled(source_id)?;
        if self.source_authority.is_some() {
            let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
            if !owners
                .playback
                .get(source_id)
                .is_some_and(|member| member.movies.contains_key(vod_id))
            {
                return Err(source_changed());
            }
        }
        let (creds, generation) = self.admitted_owner(
            source_id,
            "Reconnect to this provider before loading movie details.",
        )?;

        let val = self
            .request(&creds, Some(("get_vod_info", Some(("vod_id", vod_id)))))
            .await?;

        let info = val.get("info");
        let movie_data = val.get("movie_data");

        let name = info
            .and_then(|i| text(i.get("name"), MAX_TEXT))
            .or_else(|| movie_data.and_then(|m| text(m.get("name"), MAX_TEXT)))
            .unwrap_or_else(|| "Unknown".to_string());

        let base = format!("{source_id}:movie:{vod_id}");
        let stream_icon = info.and_then(|i| text(i.get("movie_image"), 2048));
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.is_current(source_id, &generation)
            || !self.enabled_current(source_id, &source_epoch)
            || !owners.contains_key(source_id)
        {
            return Err(source_changed());
        }
        let artwork_key = self.admit_detail_poster(
            &mut owners,
            source_id,
            &generation,
            &base,
            stream_icon.as_deref(),
        );

        let backdrop_url = info.and_then(catalogue_backdrop);
        let backdrop_artwork_key = self.admit_detail_backdrop(
            source_id,
            &owners,
            &generation,
            "movie",
            vod_id,
            backdrop_url.as_deref(),
        );

        let ext = movie_data
            .and_then(|m| m.get("container_extension"))
            .map(|e| extension(Some(e)))
            .unwrap_or_else(|| "mp4".to_string());

        let rating = info.and_then(|i| float(i.get("rating")));

        Ok(MovieDetails {
            id: vod_id.to_string(),
            name,
            plot: info.and_then(|i| text(i.get("plot"), 8192)),
            cast: info.and_then(|i| text(i.get("cast"), 2048)),
            director: info.and_then(|i| text(i.get("director"), 1024)),
            genre: info.and_then(|i| text(i.get("genre"), 512)),
            release_date: info.and_then(|i| text(i.get("release_date"), 64)),
            duration_secs: info
                .and_then(|i| number(i.get("duration_secs")))
                .and_then(|n| u32::try_from(n).ok()),
            rating,
            backdrop: None,
            backdrop_artwork_key,
            stream_icon: None,
            container_extension: ext,
            artwork_key,
        })
    }

    pub async fn channel_epg(
        &self,
        source_id: &str,
        stream_id: &str,
    ) -> Result<Vec<EpgListing>, IngestError> {
        if id(&Value::String(stream_id.to_string())).is_none() {
            return Err(invalid("That stream identifier is not valid."));
        }
        let source_epoch = self.require_enabled(source_id)?;
        if self.source_authority.is_some() {
            let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
            if !owners
                .playback
                .get(source_id)
                .is_some_and(|member| member.live.contains(stream_id))
            {
                return Err(source_changed());
            }
        }
        let (creds, generation) = self.admitted_owner(
            source_id,
            "Reconnect to this provider before loading guide listings.",
        )?;

        let val = self
            .request(
                &creds,
                Some(("get_short_epg", Some(("stream_id", stream_id)))),
            )
            .await?;

        let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.vault_known {
            return Err(vault_unavailable());
        }
        if !owners.is_current(source_id, &generation)
            || !self.enabled_current(source_id, &source_epoch)
        {
            return Err(source_changed());
        }
        let Some(listings_val) = val.get("epg_listings").and_then(|v| v.as_array()) else {
            return Ok(Vec::new());
        };

        let mut results = Vec::new();
        for item in listings_val.iter().take(50) {
            let Some(epg_id) = item.get("id").and_then(id) else {
                continue;
            };
            let Some(title) = text(item.get("title"), MAX_TEXT) else {
                continue;
            };
            let start = text(item.get("start"), 64).unwrap_or_default();
            let end = text(item.get("end"), 64).unwrap_or_default();
            let description = text(item.get("description"), 8192);
            let channel_id = text(item.get("channel_id"), 128);
            let start_ts = item
                .get("start_timestamp")
                .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()));
            let stop_ts = item
                .get("stop_timestamp")
                .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()));

            results.push(EpgListing {
                id: epg_id,
                epg_id: channel_id.clone(),
                title,
                lang: text(item.get("lang"), 16),
                start,
                end,
                description,
                channel_id,
                start_timestamp: start_ts,
                stop_timestamp: stop_ts,
            });
        }

        Ok(results)
    }

    pub async fn series_details(
        &self,
        source_id: &str,
        series_id: &str,
    ) -> Result<SeriesDetails, IngestError> {
        if id(&Value::String(series_id.to_owned())).is_none() {
            return Err(invalid("That series identifier is not valid."));
        }
        let source_epoch = self.require_enabled(source_id)?;
        let detail_publication = hex_encode(&new_catalogue_binding()?);
        let expected_catalogue = if self.source_authority.is_some() {
            let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
            let member = owners
                .playback
                .get_mut(source_id)
                .ok_or_else(source_changed)?;
            if !member.series.contains(series_id) {
                return Err(source_changed());
            }
            member
                .episode_requests
                .insert(series_id.into(), detail_publication.clone());
            Some(member.publication.clone())
        } else {
            None
        };
        let (credentials, generation) = self.admitted_owner(
            source_id,
            "Reconnect to this provider to load series episodes.",
        )?;
        let data = self
            .request(
                &credentials,
                Some(("get_series_info", Some(("series_id", series_id)))),
            )
            .await?;
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.is_current(source_id, &generation)
            || !self.enabled_current(source_id, &source_epoch)
            || !owners.contains_key(source_id)
        {
            return Err(source_changed());
        }
        if let Some(expected) = expected_catalogue.as_deref() {
            let member = owners.playback.get(source_id).ok_or_else(source_changed)?;
            if member.publication != expected
                || member.episode_requests.get(series_id) != Some(&detail_publication)
            {
                return Err(source_changed());
            }
        }
        let mut seasons = Vec::new();
        let episodes = data
            .get("episodes")
            .and_then(Value::as_object)
            .ok_or_else(provider_error)?;
        if episodes.len() > 200 {
            return Err(IngestError::new(
                ErrorCode::TooManyEntries,
                "The provider returned too many seasons for this series.",
            ));
        }
        let mut total_episodes = 0usize;
        for (season_key, values) in episodes {
            let Ok(season_number) = season_key.parse::<u32>() else {
                continue;
            };
            let values = rows(values)?;
            total_episodes = total_episodes.saturating_add(values.len());
            if total_episodes > MAX_ITEMS {
                return Err(IngestError::new(
                    ErrorCode::TooManyEntries,
                    "The provider returned more than 25,000 episodes for this series.",
                ));
            }
            let mut season = Vec::new();
            for value in values {
                let Some(episode_id) = value.get("id").and_then(id) else {
                    continue;
                };
                let Some(title) = text(value.get("title"), MAX_TEXT) else {
                    continue;
                };
                let info = value.get("info");
                let base = format!("{source_id}:episode:{episode_id}");
                let address = info.and_then(|v| text(v.get("movie_image"), 2_048));
                let artwork_key = self.admit_detail_poster(
                    &mut owners,
                    source_id,
                    &generation,
                    &base,
                    address.as_deref(),
                );
                season.push(Episode {
                    id: episode_id,
                    number: number(value.get("episode_num"))
                        .and_then(|n| u32::try_from(n).ok())
                        .unwrap_or(0),
                    title,
                    plot: info.and_then(|v| text(v.get("plot"), 8_192)),
                    runtime_seconds: info
                        .and_then(|v| number(v.get("duration_secs")))
                        .and_then(|n| u32::try_from(n).ok()),
                    release_date: episode_release_date(info),
                    extension: extension(value.get("container_extension")),
                    artwork_key,
                });
            }
            if !season.is_empty() {
                seasons.push(Season {
                    number: season_number,
                    episodes: season,
                });
            }
        }
        seasons.sort_by_key(|s| s.number);
        let info = data.get("info");
        let (genre, cast) = series_metadata(info);
        let backdrop_url = info.and_then(catalogue_backdrop);
        let backdrop_artwork_key = self.admit_detail_backdrop(
            source_id,
            &owners,
            &generation,
            "series",
            series_id,
            backdrop_url.as_deref(),
        );
        if let Some(members) = owners.playback.get_mut(source_id) {
            members.install_episodes(series_id, &detail_publication, &seasons);
        }
        Ok(SeriesDetails {
            source_id: source_id.into(),
            series_id: series_id.into(),
            detail_publication,
            playback_publication: owners
                .playback
                .get(source_id)
                .map(|member| member.publication.clone()),
            plot: info.and_then(|value| text(value.get("plot"), 8_192)),
            genre,
            cast,
            backdrop_artwork_key,
            seasons,
        })
    }

    pub async fn artwork(
        &self,
        key: &str,
        store: &crate::artwork::ArtworkStore,
    ) -> Result<Option<(String, Vec<u8>)>, IngestError> {
        self.artwork_with_policy(key, store, &Policy::artwork())
            .await
    }

    async fn artwork_with_policy(
        &self,
        key: &str,
        store: &crate::artwork::ArtworkStore,
        policy: &Policy,
    ) -> Result<Option<(String, Vec<u8>)>, IngestError> {
        if key.len() > 256
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'-' | b'_'))
        {
            return Ok(None);
        }
        // Every typed role (movie/series poster, live logo, episode still,
        // movie/series backdrop) must retain the configured source epoch.
        // Only old isolated unit fixtures may resolve an untyped logical alias.
        let receipt = if crate::artwork::is_typed_xtream_artwork_handle(key) {
            self.owned_artwork_receipt(key)
        } else if cfg!(test) && self.source_authority.is_none() && key.split(':').count() == 3 {
            self.poster_admission(key)
                .map(|(key, address, generation)| OwnedArtworkReceipt {
                    key,
                    address,
                    generation,
                    source_epoch: None,
                })
        } else {
            None
        };
        let Some(receipt) = receipt else {
            return Ok(None);
        };
        let Some(op) = store.begin_owned_artwork_operation(&receipt.key).await else {
            return Ok(None);
        };
        let Some(cached) = self.with_current_artwork_owner(&receipt, || op.read()) else {
            return Ok(None);
        };
        if let Some(art) = cached? {
            return Ok(Some((art.mime_type.to_owned(), art.bytes)));
        }
        if self.with_current_artwork_owner(&receipt, || op.failed()) != Some(false) {
            return Ok(None);
        }
        // No lock is held across await. A generation retired while fetch was
        // in flight cannot publish bytes or failure for a newer owner.
        use crate::artwork::OwnedArtworkFetchError as F;
        let fetched = op
            .fetch_only(&receipt.address, policy, || {
                match self.with_current_artwork_owner(&receipt, || op.dispatch_current()) {
                    None => Err(F::OwnerRetired),
                    Some(false) => Err(F::CacheChanged),
                    Some(true) => Ok(()),
                }
            })
            .await;
        let Some(current) = self.with_current_artwork_owner(&receipt, || match fetched {
            Ok(art) => op.install_normal(art).map(Some),
            Err(F::Unavailable(reason)) => {
                op.mark_failure(reason);
                Ok(None)
            }
            Err(F::OwnerRetired) => Ok(None),
            Err(F::CacheChanged) => Err(IngestError::new(
                ErrorCode::Storage,
                "Provider artwork cache changed before fetching.",
            )),
        }) else {
            return Ok(None);
        };
        Ok(current?.map(|a| (a.mime_type.to_owned(), a.bytes)))
    }

    /// Strict typed artwork read for decoder-aware UI. Legacy logical
    /// aliases are only supported by isolated unit fixtures without authority.
    pub(crate) async fn owned_artwork_wire(
        &self,
        key: &str,
        store: &crate::artwork::ArtworkStore,
    ) -> Result<Option<OwnedArtworkWireReceipt>, IngestError> {
        self.owned_artwork_wire_with_policy(key, store, &Policy::artwork())
            .await
    }
    async fn owned_artwork_wire_with_policy(
        &self,
        key: &str,
        store: &crate::artwork::ArtworkStore,
        policy: &Policy,
    ) -> Result<Option<OwnedArtworkWireReceipt>, IngestError> {
        if !crate::artwork::is_typed_xtream_artwork_handle(key) {
            return Ok(None);
        }
        let Some(receipt) = self.owned_artwork_receipt(key) else {
            return Ok(None);
        };
        let result = self.artwork_with_policy(key, store, policy).await?;
        Ok(self
            .with_current_artwork_owner(&receipt, || {
                let (mime_type, bytes) = result?;
                let checked = crate::artwork::detect_raster_mime(&bytes)
                    .filter(|m| *m == mime_type.as_str())?;
                Some(OwnedArtworkWireReceipt::new(
                    key,
                    crate::artwork::Artwork {
                        mime_type: checked,
                        bytes,
                    },
                ))
            })
            .flatten())
    }

    pub(crate) async fn retry_owned_artwork(
        &self,
        key: &str,
        failed_sha256: &str,
        store: &crate::artwork::ArtworkStore,
    ) -> OwnedArtworkRetryOutcome {
        self.retry_owned_artwork_with_policy(key, failed_sha256, store, &Policy::artwork())
            .await
    }

    async fn retry_owned_artwork_with_policy(
        &self,
        key: &str,
        failed_sha256: &str,
        store: &crate::artwork::ArtworkStore,
        policy: &Policy,
    ) -> OwnedArtworkRetryOutcome {
        use crate::artwork::{OwnedArtworkInspection as I, OwnedArtworkReplace as R};
        use OwnedArtworkRetryOutcome as O;
        if !crate::artwork::is_typed_xtream_artwork_handle(key) {
            return O::Refused;
        }
        if failed_sha256.len() != 64
            || !failed_sha256
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return O::Refused;
        }
        let Ok(digest) = hex_decode(failed_sha256) else {
            return O::Refused;
        };
        let Ok(digest): Result<[u8; 32], _> = digest.try_into() else {
            return O::Refused;
        };
        let Some(receipt) = self.owned_artwork_receipt(key) else {
            return O::OwnerRetired;
        };
        let Some(op) = store.begin_owned_artwork_operation(&receipt.key).await else {
            return O::Refused;
        };
        let Some(inspect) = self.with_current_artwork_owner(&receipt, || op.inspect_digest(digest))
        else {
            return O::OwnerRetired;
        };
        match inspect {
            I::Matches => {}
            I::Changed(art) => {
                return O::Changed {
                    artwork: OwnedArtworkWireReceipt::new(&receipt.key, art),
                }
            }
            I::Missing => return O::Missing,
            I::Refused => return O::Refused,
            I::RecoveryRequired => return O::RecoveryRequired,
        }
        use crate::artwork::OwnedArtworkFetchError as F;
        let fetched = op
            .fetch_only(&receipt.address, policy, || {
                match self.with_current_artwork_owner(&receipt, || op.dispatch_current()) {
                    None => Err(F::OwnerRetired),
                    Some(false) => Err(F::CacheChanged),
                    Some(true) => Ok(()),
                }
            })
            .await;
        self.with_current_artwork_owner(&receipt, || match fetched {
            Err(F::Unavailable(reason)) => O::Unavailable { reason },
            Err(F::OwnerRetired) => O::OwnerRetired,
            Err(F::CacheChanged) => O::Refused,
            Ok(art) => match op.replace_if_digest(digest, &art.bytes) {
                R::Replaced(art) => O::Replaced {
                    artwork: OwnedArtworkWireReceipt::new(&receipt.key, art),
                },
                R::Changed(art) => O::Changed {
                    artwork: OwnedArtworkWireReceipt::new(&receipt.key, art),
                },
                R::SameBytes => O::SameBytes,
                R::Missing => O::Missing,
                R::Refused => O::Refused,
                R::RecoveryRequired => O::RecoveryRequired,
            },
        })
        .unwrap_or(O::OwnerRetired)
    }

    async fn request(
        &self,
        credentials: &Credentials,
        action: Option<(&str, Option<(&str, &str)>)>,
    ) -> Result<Value, IngestError> {
        let mut url = credentials
            .server
            .join("player_api.php")
            .map_err(|_| invalid("Enter a valid provider server address."))?;
        {
            let mut query = url.query_pairs_mut();
            query
                .append_pair("username", &credentials.username)
                .append_pair("password", &credentials.password);
            if let Some((action, extra)) = action {
                query.append_pair("action", action);
                if let Some((key, value)) = extra {
                    query.append_pair(key, value);
                }
            }
        }
        let _permit = REQUESTS
            .acquire()
            .await
            .map_err(|_| IngestError::new(ErrorCode::Busy, "Provider is busy. Try again later."))?;
        let (bytes, _) =
            fetch::download_bytes(url.as_str(), &Policy::xtream(), "application/json").await?;
        serde_json::from_slice(&bytes).map_err(|_| provider_error())
    }

    #[cfg(test)]
    pub fn disconnect(&self, source_id: &str) -> Result<(), IngestError> {
        self.require_configured(source_id)?;
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if self.dir.is_some() && !owners.vault_known {
            return Err(vault_unavailable());
        }
        let binding = owners.get(source_id).and_then(|c| c.catalogue_binding);
        if let Some(dir) = self.dir.as_ref() {
            if owners.contains_key(source_id) {
                self.verify_vault_matches(dir, &mut owners)?;
                let mut candidate_map = owners.credentials.clone();
                candidate_map.remove(source_id);
                if let Err(error) = save_credentials_vault(dir, &candidate_map) {
                    let _ = self.verify_vault_matches(dir, &mut owners);
                    return Err(error);
                }
            }
        }
        owners.remove(source_id);
        self.retire_artwork(source_id);
        if let Some(dir) = self.dir.as_ref() {
            if let Some(name) = binding
                .as_ref()
                .and_then(|id| bound_cache_name(source_id, id))
            {
                let _ = fs::remove_file(dir.join(name));
            }
            if valid_source_id(source_id) {
                let _ = fs::remove_file(dir.join(format!("xtream-{source_id}.json")));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[cfg(unix)]
    #[tokio::test(flavor = "current_thread")]
    async fn held_owned_retry_rotation_cannot_commit_and_current_exact_digest_recovers() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::sync::atomic::Ordering;
        use OwnedArtworkRetryOutcome as O;
        let retained=STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAkAAAAHCAIAAABV+fA3AAAAFElEQVR4nGOcKaHBgAMw4ZIYZHIAqwMA57TYDGwAAAAASUVORK5CYII=").unwrap();
        let old = retained[..24].to_vec();
        let old_digest = hex_encode(&openssl::sha::sha256(&old));
        let response = retained.clone();
        let (port, hits) = crate::fetch::test_support::server(move |_, _, _| {
            crate::fetch::test_support::http_bytes(
                "200 OK",
                "Content-Type: image/png\r\n",
                &response,
            )
        });
        // Production lexical admission unchanged. Only this test's guarded
        // resolver maps the fixed authored hostname to its loopback server.
        let address = format!("http://owned-art.example.test:{port}/slow/retry.png");
        let policy = Policy {
            allow_loopback: true,
            fake_dns: Some(vec!["127.0.0.1".parse().unwrap()]),
            ..Policy::artwork()
        };
        let source = "xt-owned-retry";
        let provider = Providers::new(None);
        let raw:Catalogue=serde_json::from_value(serde_json::json!({
            "movies":[{"id":"1","name":"Owned","extension":"mp4","artworkKey":format!("{source}:movie:1"),"iconUrl":address}],
            "series":[]
        })).unwrap();
        let credentials = Credentials {
            catalogue_binding: None,
            server: Url::parse("https://example.invalid/").unwrap(),
            username: "fixture".into(),
            password: "fixture".into(),
        };
        let publish = |creds: Option<Credentials>| {
            let generation = provider.connected.lock().unwrap().generation(source);
            let mut cat = raw.clone();
            cat.poster_owner = provider
                .publish_catalogue(source, &generation, creds, &cat)
                .unwrap();
            provider.frontend_catalogue(source, cat).movies[0]
                .artwork_key
                .clone()
        };
        let key = publish(Some(credentials.clone()));
        let internal = crate::artwork::owned_artwork_cache_key(&key);
        let dir = TempDir::new("held-owned-retry");
        let store = Arc::new(crate::artwork::ArtworkStore::new(Some(dir.0.clone())));
        store.write_cached(&internal, &old);
        // Exact initial receipt serialization, no alias/URL/internal key
        // admission. Strict malformed values cannot initiate a fetch.
        let wire = provider
            .owned_artwork_wire_with_policy(&key, &store, &policy)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            serde_json::to_value(&wire).unwrap(),
            serde_json::json!({
                "artworkKey":key,"mimeType":"image/png","bytes":old,"sha256":old_digest
            })
        );
        for bad in [
            format!("{source}:movie:1"),
            internal.clone(),
            address.clone(),
            format!("{source}:movie:1:poster:{}", "A".repeat(24)),
            format!("{source}:movie:1:episode:{}", "0".repeat(24)),
            format!("xt-{}:movie:1:poster:{}", "a".repeat(49), "0".repeat(24)),
        ] {
            assert!(provider
                .owned_artwork_wire_with_policy(&bad, &store, &policy)
                .await
                .unwrap()
                .is_none());
            assert_eq!(
                provider
                    .retry_owned_artwork_with_policy(&bad, &old_digest, &store, &policy)
                    .await,
                O::Refused
            );
        }
        for bad in [
            "0".repeat(63),
            "0".repeat(65),
            "A".repeat(64),
            "g".repeat(64),
            " ".repeat(64),
        ] {
            assert_eq!(
                provider
                    .retry_owned_artwork_with_policy(&key, &bad, &store, &policy)
                    .await,
                O::Refused
            );
        }
        let unknown = format!("{source}:movie:999:poster:{}", "0".repeat(24));
        assert!(provider
            .owned_artwork_wire_with_policy(&unknown, &store, &policy)
            .await
            .unwrap()
            .is_none());
        assert_eq!(
            provider
                .retry_owned_artwork_with_policy(&unknown, &old_digest, &store, &policy)
                .await,
            O::OwnerRetired
        );
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        assert!(matches!(
            provider
                .retry_owned_artwork_with_policy(&key, &"00".repeat(32), &store, &policy)
                .await,
            O::Changed { .. }
        ));
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        let p = provider.clone();
        let a = store.clone();
        let k = key.clone();
        let dg = old_digest.clone();
        let test_policy = policy.clone();
        let first = tokio::spawn(async move {
            p.retry_owned_artwork_with_policy(&k, &dg, &a, &test_policy)
                .await
        });
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while hits.load(Ordering::SeqCst) == 0 {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        // Same URL/typed handle, newer catalogue generation: stale in-flight
        // fetched bytes are not allowed to replace the current cache.
        assert_eq!(publish(None), key);
        assert_eq!(first.await.unwrap(), O::OwnerRetired);
        assert_eq!(store.read_cached(&internal).unwrap().bytes, old);
        let recovered = provider
            .retry_owned_artwork_with_policy(&key, &old_digest, &store, &policy)
            .await;
        match recovered {
            O::Replaced { artwork } => {
                assert_eq!(artwork.bytes, retained);
                assert_eq!(artwork.artwork_key, key);
                assert_eq!(artwork.sha256, hex_encode(&openssl::sha::sha256(&retained)));
            }
            other => panic!("unexpected exact retry outcome {other:?}"),
        }
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        let cold = crate::artwork::ArtworkStore::new(Some(dir.0.clone()));
        assert_eq!(cold.read_cached(&internal).unwrap().bytes, retained);
        // Old digest now observes changed bytes without network.
        assert!(matches!(
            provider
                .retry_owned_artwork_with_policy(&key, &old_digest, &store, &policy)
                .await,
            O::Changed { .. }
        ));
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        // An old queued receipt behind the owner stripe cannot fetch once
        // disconnected/rotated. New connection uses a different typed handle.
        let hold = store.begin_owned_artwork_operation(&key).await.unwrap();
        let p = provider.clone();
        let a = store.clone();
        let k = key.clone();
        let dg = old_digest.clone();
        let test_policy = policy.clone();
        let queued = tokio::spawn(async move {
            p.retry_owned_artwork_with_policy(&k, &dg, &a, &test_policy)
                .await
        });
        tokio::task::yield_now().await;
        provider.disconnect(source).unwrap();
        let next = publish(Some(credentials));
        assert_ne!(next, key);
        drop(hold);
        assert_eq!(queued.await.unwrap(), O::OwnerRetired);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        assert_eq!(cold.read_cached(&internal).unwrap().bytes, retained);
        // New normal owner has a genuine cache miss; retirement while
        // its network request is held must not seed the same typed key.
        let p = provider.clone();
        let a = store.clone();
        let k = next.clone();
        let test_policy = policy.clone();
        let normal =
            tokio::spawn(async move { p.artwork_with_policy(&k, &a, &test_policy).await.unwrap() });
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while hits.load(Ordering::SeqCst) < 3 {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(publish(None), next);
        assert!(normal.await.unwrap().is_none());
        assert!(store
            .read_cached(&crate::artwork::owned_artwork_cache_key(&next))
            .is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        // The network request semaphore is a separate queue after owner
        // stripe admission. Retire here, before releasing all 24 permits.
        let permits = crate::artwork::hold_artwork_request_permits_for_test().await;
        use std::{future::Future, task::Poll};
        let mut queued_normal = Box::pin(provider.artwork_with_policy(&next, &store, &policy));
        // Directly poll this future once while the uncontended owner stripe
        // can be acquired synchronously and all network permits are held.
        assert!(
            std::future::poll_fn(|cx| Poll::Ready(queued_normal.as_mut().poll(cx).is_pending()))
                .await
        );
        assert_eq!(publish(None), next);
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        drop(permits);
        assert!(queued_normal.await.unwrap().is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        let next_internal = crate::artwork::owned_artwork_cache_key(&next);
        assert!(store.read_cached(&next_internal).is_none());
        store.write_cached(&next_internal, &old);
        let permits = crate::artwork::hold_artwork_request_permits_for_test().await;
        let mut queued_retry =
            Box::pin(provider.retry_owned_artwork_with_policy(&next, &old_digest, &store, &policy));
        assert!(
            std::future::poll_fn(|cx| Poll::Ready(queued_retry.as_mut().poll(cx).is_pending()))
                .await
        );
        assert_eq!(publish(None), next);
        drop(permits);
        assert_eq!(queued_retry.await, O::OwnerRetired);
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        assert_eq!(store.read_cached(&next_internal).unwrap().bytes, old);
        // Cache clear independently invalidates a queued operation.
        let permits = crate::artwork::hold_artwork_request_permits_for_test().await;
        let mut queued_clear =
            Box::pin(provider.retry_owned_artwork_with_policy(&next, &old_digest, &store, &policy));
        assert!(
            std::future::poll_fn(|cx| Poll::Ready(queued_clear.as_mut().poll(cx).is_pending()))
                .await
        );
        store.clear_cache();
        drop(permits);
        assert_eq!(queued_clear.await, O::Refused);
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        assert!(store.read_cached(&next_internal).is_none());
        // Exact current normal fetch must save checked bytes, including cold
        // readback; a suspicious leaf must produce Storage, not fake success.
        let actual = provider
            .artwork_with_policy(&next, &store, &policy)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(actual.1, retained);
        assert_eq!(
            crate::artwork::ArtworkStore::new(Some(dir.0.clone()))
                .read_cached(&next_internal)
                .unwrap()
                .bytes,
            retained
        );
        store.clear_cache();
        let path = dir
            .0
            .join("artwork")
            .join(crate::artwork::cache_filename(&next_internal));
        std::os::unix::fs::symlink(dir.0.join("unowned-never-created"), &path).unwrap();
        assert_eq!(
            provider
                .artwork_with_policy(&next, &store, &policy)
                .await
                .unwrap_err()
                .code,
            ErrorCode::Storage
        );
        assert!(fs::symlink_metadata(&path)
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(!dir.0.join("unowned-never-created").exists());
    }

    #[test]
    fn reads_bounded_series_and_episode_metadata() {
        let info = serde_json::json!({
            "genre": "Drama, Mystery",
            "cast": "Ada Actor, Bo Performer",
            "releasedate": "2023-10-12"
        });
        assert_eq!(
            series_metadata(Some(&info)),
            (
                Some("Drama, Mystery".to_string()),
                Some("Ada Actor, Bo Performer".to_string())
            )
        );
        assert_eq!(episode_release_date(Some(&info)), Some("2023-10-12".into()));

        let fallback = serde_json::json!({ "air_date": "2023-10-13" });
        assert_eq!(
            episode_release_date(Some(&fallback)),
            Some("2023-10-13".into())
        );

        let oversized = serde_json::json!({ "genre": "g".repeat(513), "cast": "c".repeat(2049) });
        assert_eq!(series_metadata(Some(&oversized)), (None, None));
        let oversized_date = serde_json::json!({ "releasedate": "d".repeat(65) });
        assert_eq!(episode_release_date(Some(&oversized_date)), None);
    }

    #[test]
    fn server_address_validation_and_normalization() {
        let valid = checked_server("http://example.com:8080/path").unwrap();
        assert_eq!(valid.as_str(), "http://example.com:8080/path/");

        assert!(checked_server("http://example.com?token=123").is_err());
        assert!(checked_server("http://example.com#section").is_err());
    }

    #[test]
    fn login_validation_enforces_boundaries() {
        assert!(valid_login("user123", "pass456"));
        assert!(!valid_login("", "pass456"));
        assert!(!valid_login("user", ""));
        assert!(!valid_login("user\nnewline", "pass"));
        assert!(!valid_login("user", "pass\0null"));
    }

    #[test]
    fn parses_user_and_server_info() {
        let user_json = serde_json::json!({
            "username": "tester",
            "status": "Active",
            "exp_date": "1735689600",
            "is_trial": "0",
            "active_cons": "1",
            "max_connections": "2",
            "auth": 1
        });
        let user_info = parse_user_info(Some(&user_json)).unwrap();
        assert_eq!(user_info.username, "tester");
        assert_eq!(user_info.status, "Active");
        assert_eq!(user_info.auth, 1);
        assert_eq!(user_info.max_connections, Some("2".to_string()));

        let server_json = serde_json::json!({
            "url": "iptv.example.com",
            "port": "8080",
            "server_protocol": "http",
            "timezone": "Europe/London",
            "time_now": "2026-11-15 00:00:00"
        });
        let server_info = parse_server_info(Some(&server_json)).unwrap();
        assert_eq!(server_info.url, Some("iptv.example.com".to_string()));
        assert_eq!(server_info.timezone, Some("Europe/London".to_string()));
    }

    #[test]
    fn parses_categories_cleanly() {
        let cat_json = serde_json::json!([
            { "category_id": "1", "category_name": "Entertainment", "parent_id": 0 },
            { "category_id": "2", "category_name": "Sports" }
        ]);
        let cats = parse_categories(&cat_json);
        assert_eq!(cats.len(), 2);
        assert_eq!(cats[0].name, "Entertainment");
        assert_eq!(cats[1].name, "Sports");
    }

    #[test]
    fn parses_live_streams_and_artwork() {
        let stream_json = serde_json::json!({
            "num": 1,
            "name": "Sky News UK",
            "stream_type": "live",
            "stream_id": 1001,
            "stream_icon": "http://example.com/art/skynews.png",
            "epg_channel_id": "skynews.uk",
            "category_id": "1",
            "tv_archive": 1,
            "tv_archive_duration": 3
        });
        let mut artwork_map = HashMap::new();
        let stream = parse_live_stream("xt-test", &stream_json, &mut artwork_map).unwrap();
        assert_eq!(stream.id, "1001");
        assert_eq!(stream.name, "Sky News UK");
        assert_eq!(stream.tv_archive, 1);
        assert_eq!(stream.tv_archive_duration, 3);
        assert_eq!(stream.epg_channel_id, Some("skynews.uk".to_string()));
        assert_eq!(stream.artwork_key, "xt-test:live:1001");
    }

    #[test]
    fn generates_stream_url_safely() {
        let providers = Providers::new(None);
        let creds = Credentials {
            catalogue_binding: None,
            server: checked_server("http://example.com:8080/").unwrap(),
            username: "myuser".to_string(),
            password: "mypassword".to_string(),
        };
        providers
            .connected
            .lock()
            .unwrap()
            .insert("xt-test".to_string(), creds);

        let live_url = providers
            .get_stream_url("xt-test", "live", "1001", None)
            .unwrap();
        assert_eq!(
            live_url.as_str(),
            "http://example.com:8080/live/myuser/mypassword/1001.m3u8"
        );

        let movie_url = providers
            .get_stream_url("xt-test", "movie", "2002", Some("mp4"))
            .unwrap();
        assert_eq!(
            movie_url.as_str(),
            "http://example.com:8080/movie/myuser/mypassword/2002.mp4"
        );

        let series_url = providers
            .get_stream_url("xt-test", "series", "3003", Some("mkv"))
            .unwrap();
        assert_eq!(
            series_url.as_str(),
            "http://example.com:8080/series/myuser/mypassword/3003.mkv"
        );

        // Refuses bad input
        assert!(providers
            .get_stream_url("xt-test", "unsupported", "1001", None)
            .is_err());
        assert!(providers
            .get_stream_url("xt-test", "live", "bad/id", None)
            .is_err());
        assert!(providers
            .get_stream_url("xt-notconnected", "live", "1001", None)
            .is_err());
    }

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let mut bytes = [0u8; 8];
            getrandom::fill(&mut bytes).unwrap();
            let path = std::env::temp_dir().join(format!(
                "kinora-xtream-{tag}-{}",
                bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> &std::path::Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn explicit_catalogue_backdrops_keep_native_addresses_and_retire_old_handles() {
        let primary = "https://images.example.com/movie-wide.png";
        let wide_show = "https://images.example.com/show-wide.png";
        assert_eq!(
            catalogue_backdrop(&serde_json::json!({ "backdrop_path": [null, primary] })).as_deref(),
            Some(primary)
        );
        assert_eq!(
            catalogue_backdrop(&serde_json::json!({ "backdrop_path": wide_show })).as_deref(),
            Some(wide_show)
        );
        assert!(catalogue_backdrop(&serde_json::json!({
            "backdrop_path": ["not an address"], "cover": primary, "stream_icon": wide_show,
        }))
        .is_none());
        assert!(catalogue_backdrop(&serde_json::json!({
            "backdrop_path": ["http://169.254.169.254/image", "https://user:password@images.example.com/image"]
        })).is_none());
        let loopback = "http://127.0.0.1/image";
        let fixture = catalogue_backdrop(&serde_json::json!({
            "backdrop_path": [loopback, "https://user:password@images.example.com/image"]
        }));
        if cfg!(all(feature = "loopback-fixtures", dev)) {
            assert_eq!(fixture.as_deref(), Some(loopback));
        } else {
            assert!(fixture.is_none());
        }
        let mut oversized = vec![Value::Null; MAX_BACKDROP_CANDIDATES];
        oversized.push(Value::String(primary.to_owned()));
        assert!(catalogue_backdrop(&serde_json::json!({ "backdrop_path": oversized })).is_none());

        let folder = TempDir::new("backdrop-roles");
        let source = "xt-backdrop-test";
        let provider = Providers::new(Some(folder.0.clone()));
        let make_entry = |kind: &str, name: &str, key: &str, url: &str| {
            serde_json::json!({
                "id": key, "name": name, "categoryId": null, "year": null, "plot": null,
                "extension": "webm", "artworkKey": format!("{source}:{kind}:{key}"),
                "backdropUrl": url
            })
        };
        // Same raw ID in both families must not share a handle or address.
        let catalogue: Catalogue = serde_json::from_value(serde_json::json!({
            "movies": [make_entry("movie", "Owned Film", "25", primary)],
            "series": [make_entry("series", "Owned Series", "25", wide_show)]
        }))
        .unwrap();
        let admission = provider.connected.lock().unwrap().generation(source);
        provider
            .publish_catalogue(
                source,
                &admission,
                Some(Credentials {
                    catalogue_binding: None,
                    server: Url::parse("https://fixture.example.com/").unwrap(),
                    username: "authored-only".to_owned(),
                    password: "authored-only".to_owned(),
                }),
                &catalogue,
            )
            .unwrap();
        let restarted = Providers::new(Some(folder.0.clone()));
        let restored = restarted.load_cache(source).unwrap();
        assert_eq!(restored.movies[0].backdrop_url.as_deref(), Some(primary));
        let published = restarted.frontend_catalogue(source, restored);
        let film_handle = published.movies[0].backdrop_artwork_key.as_ref().unwrap();
        let series_handle = published.series[0].backdrop_artwork_key.as_ref().unwrap();
        assert_ne!(film_handle, series_handle);
        assert_eq!(
            restarted.backdrop_address(film_handle).as_deref(),
            Some(primary)
        );
        assert_eq!(
            restarted.backdrop_address(series_handle).as_deref(),
            Some(wide_show)
        );
        let projected = serde_json::to_string(&published).unwrap();
        assert!(!projected.contains("backdropUrl"));
        assert!(!projected.contains("images.example.com"));
        assert!(projected.contains(film_handle.as_str()));
        assert!(published.movies[0].artwork_key.is_empty());

        let mut changed = catalogue;
        let new_wide = "https://images.example.com/new-film-wide.png";
        changed.movies[0].backdrop_url = Some(new_wide.to_owned());
        changed.series[0].backdrop_url = None;
        let (_, admission) = restarted.admitted_owner(source, "missing").unwrap();
        restarted
            .publish_catalogue(source, &admission, None, &changed)
            .unwrap();
        let next = restarted.load_cache(source).unwrap();
        let projected = restarted.frontend_catalogue(source, next);
        let new_handle = projected.movies[0].backdrop_artwork_key.as_ref().unwrap();
        assert_ne!(new_handle, film_handle);
        assert!(restarted.backdrop_address(film_handle).is_none());
        assert!(restarted.backdrop_address(series_handle).is_none());
        assert!(projected.series[0].backdrop_artwork_key.is_none());
        assert_eq!(
            restarted.backdrop_address(new_handle).as_deref(),
            Some(new_wide)
        );
        restarted.disconnect(source).unwrap();
        assert!(restarted.backdrop_address(new_handle).is_none());
    }

    #[test]
    fn backdrop_catalogue_refuses_unwritable_cache() {
        let folder = TempDir::new("backdrop-cache-refusal");
        let providers = Providers::new(Some(folder.0.clone()));
        let catalogue: Catalogue =
            serde_json::from_value(serde_json::json!({ "movies": [], "series": [] })).unwrap();
        let binding = [1u8; 16];
        let target = folder
            .0
            .join(bound_cache_name("xt-refused", &binding).unwrap());
        fs::create_dir(&target).unwrap();
        assert!(providers
            .write_cache("xt-refused", &binding, &catalogue)
            .is_err());
        assert!(target.is_dir());
    }

    #[test]
    fn detail_backdrops_are_guarded_opaque_and_owned_by_exact_provider() {
        let provider = Providers::new(None);
        let owner = |host: &str| Credentials {
            catalogue_binding: None,
            server: Url::parse(host).unwrap(),
            username: "fixture-only".to_owned(),
            password: "fixture-only".to_owned(),
        };
        let a = owner("https://fixture-a.example/");
        let b = owner("https://fixture-b.example/");
        {
            let mut connected = provider.connected.lock().unwrap();
            connected.insert("xt-owner-a".to_owned(), a.clone());
            connected.insert("xt-owner-b".to_owned(), b.clone());
        }
        let (_, generation_a) = provider.admitted_owner("xt-owner-a", "missing").unwrap();
        let (_, generation_b) = provider.admitted_owner("xt-owner-b", "missing").unwrap();
        let admit = |source: &str, generation: &Arc<()>, kind: &str, url: Option<&str>| {
            let owners = provider.connected.lock().unwrap();
            provider.admit_detail_backdrop(source, &owners, generation, kind, "25", url)
        };
        let url = "https://images.example.com/detail.png?fixture=remote-only";
        let film = admit("xt-owner-a", &generation_a, "movie", Some(url)).unwrap();
        let show = admit("xt-owner-a", &generation_a, "series", Some(url)).unwrap();
        let other = admit("xt-owner-b", &generation_b, "movie", Some(url)).unwrap();
        assert_ne!(film, show);
        assert_ne!(film, other);
        assert!(!film.contains("remote-only"));
        assert!(film.contains(":movie:25:backdrop:"));
        assert_eq!(provider.backdrop_address(&film).as_deref(), Some(url));
        assert!(admit("xt-owner-a", &generation_b, "movie", Some(url)).is_none());
        assert!(admit("xt-owner-a", &generation_a, "movie", None).is_none());
        let loopback = "http://127.0.0.1/image";
        let fixture = {
            let owners = provider.connected.lock().unwrap();
            provider.admit_detail_backdrop(
                "xt-owner-a",
                &owners,
                &generation_a,
                "movie",
                "26",
                Some(loopback),
            )
        };
        if cfg!(all(feature = "loopback-fixtures", dev)) {
            let handle = fixture.expect("dev fixture loopback must be admitted");
            assert!(handle.contains(":movie:26:backdrop:"));
            assert_eq!(
                provider.backdrop_address(&handle).as_deref(),
                Some(loopback)
            );
        } else {
            assert!(fixture.is_none());
        }
        assert!(admit(
            "xt-owner-a",
            &generation_a,
            "movie",
            Some("http://169.254.169.254/image")
        )
        .is_none());
        assert!(admit(
            "xt-owner-a",
            &generation_a,
            "movie",
            Some("https://name:password@images.example.com/detail.png")
        )
        .is_none());
        let movie = MovieDetails {
            id: "25".to_owned(),
            name: "Owned Film".to_owned(),
            plot: None,
            cast: None,
            director: None,
            genre: None,
            release_date: None,
            duration_secs: None,
            rating: None,
            backdrop: None,
            backdrop_artwork_key: Some(film.clone()),
            stream_icon: None,
            container_extension: "mp4".to_owned(),
            artwork_key: "xt-owner-a:movie:25".to_owned(),
        };
        let wire = serde_json::to_string(&movie).unwrap();
        assert!(wire.contains(film.as_str()));
        assert!(!wire.contains("images.example.com"));
        let series = SeriesDetails {
            playback_publication: None,
            source_id: "xt-owner-a".into(),
            series_id: "1".into(),
            detail_publication: "0".repeat(32),
            plot: None,
            genre: None,
            cast: None,
            backdrop_artwork_key: Some(show.clone()),
            seasons: Vec::new(),
        };
        let wire = serde_json::to_string(&series).unwrap();
        assert!(wire.contains(show.as_str()));
        assert!(!wire.contains("remote-only"));
        provider.disconnect("xt-owner-a").unwrap();
        assert!(provider.backdrop_address(&film).is_none());
        assert!(provider.backdrop_address(&show).is_none());
        assert!(admit("xt-owner-a", &generation_a, "movie", Some(url)).is_none());
        assert!(provider.backdrop_address(&other).is_some());
    }

    #[test]
    fn stale_same_credentials_detail_and_catalogue_cannot_republish_retired_artwork() {
        let provider = Providers::new(None);
        let source = "xt-race";
        let creds = Credentials {
            catalogue_binding: None,
            server: Url::parse("https://fixture.example/").unwrap(),
            username: "fixture-only".to_owned(),
            password: "fixture-only".to_owned(),
        };
        let empty: Catalogue = serde_json::from_value(serde_json::json!({
            "movies": [], "series": []
        }))
        .unwrap();
        let pending_connect = provider.connected.lock().unwrap().generation(source);
        provider
            .publish_catalogue(source, &pending_connect, Some(creds.clone()), &empty)
            .unwrap();
        let (_, before_refresh) = provider.admitted_owner(source, "missing").unwrap();
        let old_url = "https://images.example.com/old.png";
        let admit = |generation: &Arc<()>| {
            let owners = provider.connected.lock().unwrap();
            provider.admit_detail_backdrop(
                source,
                &owners,
                generation,
                "movie",
                "25",
                Some(old_url),
            )
        };
        let old_key = admit(&before_refresh).unwrap();
        provider
            .publish_catalogue(source, &before_refresh, None, &empty)
            .unwrap();
        assert!(provider.backdrop_address(&old_key).is_none());
        assert!(admit(&before_refresh).is_none());
        assert!(provider
            .publish_catalogue(source, &before_refresh, None, &empty)
            .is_err());

        let (_, before_disconnect) = provider.admitted_owner(source, "missing").unwrap();
        // This is also the token attendant to a connect request started before disconnect.
        provider.disconnect(source).unwrap();
        let reconnect = provider.connected.lock().unwrap().generation(source);
        provider
            .publish_catalogue(source, &reconnect, Some(creds), &empty)
            .unwrap();
        assert!(admit(&before_disconnect).is_none());
        assert!(provider
            .publish_catalogue(source, &before_disconnect, None, &empty)
            .is_err());
        assert!(provider.backdrop_address(&old_key).is_none());
        let (_, current) = provider.admitted_owner(source, "missing").unwrap();
        let fresh = admit(&current).unwrap();
        assert_ne!(fresh, old_key);
    }

    #[test]
    fn poster_revision_is_owned_and_replaced_without_legacy_cache_alias() {
        let provider = Providers::new(None);
        let source = "xt-poster-fixture";
        let base = format!("{source}:movie:25");
        let creds = Credentials {
            catalogue_binding: None,
            server: Url::parse("https://fixture.example/").unwrap(),
            username: "fixture-only".to_owned(),
            password: "fixture-only".to_owned(),
        };
        let make = |url: Option<&str>| -> Catalogue {
            serde_json::from_value(serde_json::json!({
                "movies": [{"id":"25","name":"Fixture","extension":"mp4","artworkKey":base,
                    "iconUrl":url}],
                "series":[]
            }))
            .unwrap()
        };
        let a = "https://images.example.com/old.png";
        let b = "https://images.example.com/current.png";
        let mut catalogue = make(Some(a));
        let admission = provider.connected.lock().unwrap().generation(source);
        catalogue.poster_owner = provider
            .publish_catalogue(source, &admission, Some(creds.clone()), &catalogue)
            .unwrap();
        let stale_catalogue = catalogue.clone();
        let old = provider.frontend_catalogue(source, catalogue).movies[0]
            .artwork_key
            .clone();
        assert_ne!(old, base);
        assert_eq!(provider.poster_admission(&old).unwrap().1, a);
        let store = crate::artwork::ArtworkStore::new(None);
        let fetch =
            |key: &str| crate::fetch::test_support::run(provider.artwork(key, &store)).unwrap();
        let old_bytes = b"GIF89a-old-owner";
        let new_bytes = b"GIF89a-new-owner";
        let detail_bytes = b"GIF89a-detail-owner";
        let reconnected_bytes = b"GIF89a-reconnected-owner";
        store.write_cached(&crate::artwork::owned_artwork_cache_key(&old), old_bytes);
        // A misleading unscoped cache row must never be returned by a legacy alias.
        store.write_cached(&base, b"GIF89a-unowned-decoy");
        assert_eq!(fetch(&old).unwrap().1.as_slice(), old_bytes);
        assert_eq!(fetch(&base).unwrap().1.as_slice(), old_bytes);
        let (_, admission) = provider.admitted_owner(source, "missing").unwrap();
        let mut same = make(Some(a));
        same.poster_owner = provider
            .publish_catalogue(source, &admission, None, &same)
            .unwrap();
        assert_eq!(
            provider.frontend_catalogue(source, same).movies[0].artwork_key,
            old
        );
        let (_, admission) = provider.admitted_owner(source, "missing").unwrap();
        let mut changed = make(Some(b));
        changed.poster_owner = provider
            .publish_catalogue(source, &admission, None, &changed)
            .unwrap();
        let old_scope = changed.poster_owner;
        let new = provider.frontend_catalogue(source, changed).movies[0]
            .artwork_key
            .clone();
        assert_ne!(old, new);
        assert!(
            provider.frontend_catalogue(source, stale_catalogue).movies[0]
                .artwork_key
                .is_empty()
        );
        let mut wrong = make(Some(b));
        wrong.poster_owner = provider.connected.lock().unwrap().poster_scope(source);
        wrong.movies[0].artwork_key = "xt-peer:movie:25".to_owned();
        assert!(provider.frontend_catalogue(source, wrong).movies[0]
            .artwork_key
            .is_empty());
        assert!(provider.poster_admission(&old).is_none());
        assert_eq!(provider.poster_admission(&base).unwrap().0, new);
        store.write_cached(&crate::artwork::owned_artwork_cache_key(&new), new_bytes);
        assert!(fetch(&old).is_none());
        assert_eq!(fetch(&new).unwrap().1.as_slice(), new_bytes);
        assert_eq!(fetch(&base).unwrap().1.as_slice(), new_bytes);
        let detail = {
            let (_, admission) = provider.admitted_owner(source, "missing").unwrap();
            let mut owners = provider.connected.lock().unwrap();
            provider.admit_detail_poster(&mut owners, source, &admission, &base, Some(a))
        };
        assert_ne!(detail, new);
        assert_eq!(provider.poster_admission(&detail).unwrap().1, a);
        assert_eq!(provider.poster_admission(&new).unwrap().1, b);
        store.write_cached(
            &crate::artwork::owned_artwork_cache_key(&detail),
            detail_bytes,
        );
        assert_eq!(fetch(&detail).unwrap().1.as_slice(), detail_bytes);
        assert_eq!(fetch(&base).unwrap().1.as_slice(), new_bytes);
        let (_, admission) = provider.admitted_owner(source, "missing").unwrap();
        let absent = make(None);
        provider
            .publish_catalogue(source, &admission, None, &absent)
            .unwrap();
        assert!(provider.poster_admission(&new).is_none());
        assert!(provider.poster_admission(&detail).is_none());
        assert!(provider.poster_admission(&base).is_none());
        assert!(fetch(&old).is_none());
        assert!(fetch(&new).is_none());
        assert!(fetch(&detail).is_none());
        assert!(fetch(&base).is_none());
        provider.disconnect(source).unwrap();
        let reconnect = provider.connected.lock().unwrap().generation(source);
        let mut same_address = make(Some(b));
        same_address.movies[0].backdrop_url = Some(b.to_owned());
        same_address.poster_owner = provider
            .publish_catalogue(source, &reconnect, Some(creds), &same_address)
            .unwrap();
        let mut stale_owner = same_address.clone();
        // A projected old connection receipt cannot be rebound even to the same URL.
        stale_owner.poster_owner = old_scope;
        stale_owner.movies[0].backdrop_url = Some(b.to_owned());
        let rejected = provider.frontend_catalogue(source, stale_owner);
        assert!(rejected.movies[0].artwork_key.is_empty());
        assert!(rejected.movies[0].backdrop_artwork_key.is_none());
        let current = provider.frontend_catalogue(source, same_address).movies[0]
            .artwork_key
            .clone();
        assert_ne!(new, current);
        assert!(provider.poster_admission(&new).is_none());
        assert_eq!(provider.poster_admission(&current).unwrap().1, b);
        store.write_cached(
            &crate::artwork::owned_artwork_cache_key(&current),
            reconnected_bytes,
        );
        assert!(fetch(&new).is_none());
        assert_eq!(fetch(&current).unwrap().1.as_slice(), reconnected_bytes);
        assert_eq!(fetch(&base).unwrap().1.as_slice(), reconnected_bytes);
    }

    #[test]
    fn cache_round_trip_for_full_provider_catalogue() {
        let tmp = TempDir::new("roundtrip");
        let providers = Providers::new(Some(tmp.0.clone()));

        let catalogue = Catalogue {
            poster_owner: None,
            playback_publication: None,
            movies: vec![Entry {
                id: "201".to_string(),
                name: "Test Film".to_string(),
                category_id: Some("1".to_string()),
                category_name: Some("Drama".to_string()),
                year: Some(2025),
                rating: Some(8.5),
                plot: Some("A gripping story.".to_string()),
                extension: "mp4".to_string(),
                artwork_key: "xt-p1:movie:201".to_string(),
                icon_url: Some("https://images.example.com/movie.jpg".to_string()),
                backdrop_url: None,
                backdrop_artwork_key: None,
            }],
            series: vec![],
            live_streams: vec![LiveStream {
                id: "101".to_string(),
                num: Some(1),
                name: "BBC One".to_string(),
                stream_type: "live".to_string(),
                stream_icon: None,
                epg_channel_id: Some("bbcone.uk".to_string()),
                category_id: Some("1".to_string()),
                category_ids: vec![],
                tv_archive: 1,
                tv_archive_duration: 7,
                artwork_key: "xt-p1:live:101".to_string(),
            }],
            live_categories: vec![Category {
                id: "1".to_string(),
                name: "UK Channels".to_string(),
                parent_id: None,
            }],
            vod_categories: vec![Category {
                id: "1".to_string(),
                name: "Drama".to_string(),
                parent_id: None,
            }],
            series_categories: vec![],
            user_info: Some(UserInfo {
                username: "alice".to_string(),
                status: "Active".to_string(),
                exp_date: Some("1735689600".to_string()),
                is_trial: Some("0".to_string()),
                active_cons: Some("1".to_string()),
                max_connections: Some("2".to_string()),
                created_at: Some("1672531200".to_string()),
                auth: 1,
            }),
            server_info: Some(ServerInfo {
                url: Some("provider.tv".to_string()),
                port: Some("80".to_string()),
                https_port: Some("443".to_string()),
                server_protocol: Some("https".to_string()),
                rtmp_port: None,
                timezone: Some("UTC".to_string()),
                time_now: Some("2026-11-15 00:00:00".to_string()),
            }),
            capabilities: Some(ProviderCapabilities {
                has_live: true,
                has_vod: true,
                has_series: false,
                has_epg: true,
                has_catchup: true,
                live_count: 1,
                vod_count: 1,
                series_count: 0,
                live_categories_count: 1,
                vod_categories_count: 1,
                series_categories_count: 0,
            }),
        };

        let admission = providers.connected.lock().unwrap().generation("xt-p1");
        providers
            .publish_catalogue(
                "xt-p1",
                &admission,
                Some(Credentials {
                    catalogue_binding: None,
                    server: Url::parse("https://fixture.example/").unwrap(),
                    username: "authored-only".to_owned(),
                    password: "authored-only".to_owned(),
                }),
                &catalogue,
            )
            .unwrap();
        let loaded = providers.load_cache("xt-p1").unwrap();
        assert_eq!(loaded.movies.len(), 1);
        assert_eq!(loaded.live_streams.len(), 1);
        assert_eq!(loaded.live_categories.len(), 1);
        assert!(loaded.capabilities.as_ref().unwrap().has_live);
        assert!(loaded.capabilities.as_ref().unwrap().has_catchup);
    }

    fn bound_fixture(source: &str, title: &str) -> Catalogue {
        serde_json::from_value(serde_json::json!({
            "movies": [{"id":"25","name":title,"extension":"mp4","artworkKey":format!("{source}:movie:25"),
                "iconUrl":"https://images.example.com/same.png","backdropUrl":"https://images.example.com/wide.png"}],
            "series": []
        })).unwrap()
    }

    fn fixture_login(password: &str) -> Credentials {
        Credentials {
            catalogue_binding: None,
            server: Url::parse("https://fixture.example/").unwrap(),
            username: "authored-only".to_owned(),
            password: password.to_owned(),
        }
    }

    pub(crate) fn bind_fixture(
        provider: &Providers,
        source: &str,
        password: &str,
        title: &str,
    ) -> Result<Option<[u8; 16]>, IngestError> {
        let admission = provider.connected.lock().unwrap().generation(source);
        provider.publish_catalogue(
            source,
            &admission,
            Some(fixture_login(password)),
            &bound_fixture(source, title),
        )
    }

    /// Native test fixture: use the actual source document, credential vault
    /// and bound cache, with an authored public-host address never fetched.
    pub(crate) fn bind_live_schedule_fixture(
        provider: &Providers,
        store: &sources::Store,
        source: &str,
        password: &str,
        name: &str,
    ) -> ScheduledXtreamOwner {
        let token = hex_encode(&new_catalogue_binding().unwrap());
        let generation = provider.connected.lock().unwrap().generation(source);
        let catalogue:Catalogue=serde_json::from_value(serde_json::json!({
            "movies":[],"series":[],
            "liveStreams":[{"id":"101","name":name,"streamType":"live","epgChannelId":"fixture.channel","artworkKey":format!("{source}:live:101")}]
        })).unwrap();
        let credentials = Credentials {
            catalogue_binding: None,
            server: Url::parse("https://example.com/").unwrap(),
            username: "fixture-dvr-user".into(),
            password: password.into(),
        };
        provider.prepared.lock().unwrap().insert(
            token.clone(),
            PreparedProvider {
                source_id: source.into(),
                expected: store.xtream_row(source).unwrap(),
                generation,
                credentials,
                catalogue,
                expires: std::time::Instant::now() + PREPARED_TTL,
            },
        );
        let receipt = provider
            .commit_prepared_source(store, source, &token, "Scheduled fixture provider", 1000.)
            .unwrap();
        provider
            .capture_scheduled_owner(
                &format!("{source}~101"),
                receipt.catalogue.playback_publication.as_deref(),
            )
            .unwrap()
    }

    pub(crate) fn refresh_live_schedule_fixture(provider: &Providers, source: &str, name: &str) {
        let generation = provider.connected.lock().unwrap().generation(source);
        let catalogue:Catalogue=serde_json::from_value(serde_json::json!({
            "movies":[],"series":[],
            "liveStreams":[{"id":"101","name":name,"streamType":"live","epgChannelId":"fixture.channel","artworkKey":format!("{source}:live:101")}]
        })).unwrap();
        provider
            .publish_catalogue_owned(source, &generation, None, &catalogue)
            .unwrap();
    }

    fn stage_provider_fixture(
        provider: &Providers,
        store: &sources::Store,
        source: &str,
        password: &str,
        title: &str,
    ) -> String {
        let token = hex_encode(&new_catalogue_binding().unwrap());
        let generation = provider.connected.lock().unwrap().generation(source);
        provider.prepared.lock().unwrap().insert(
            token.clone(),
            PreparedProvider {
                source_id: source.into(),
                expected: store.xtream_row(source).unwrap(),
                generation,
                credentials: fixture_login(password),
                catalogue: bound_fixture(source, title),
                expires: std::time::Instant::now() + PREPARED_TTL,
            },
        );
        token
    }

    pub(crate) fn paired_playback_fixture(
        provider: &Providers,
        store: &sources::Store,
        source: &str,
        password: &str,
    ) -> (sources::SavedXtreamSource, String) {
        let token =
            stage_provider_fixture(provider, store, source, password, "Authored paired fixture");
        provider
            .prepared
            .lock()
            .unwrap()
            .get_mut(&token)
            .unwrap()
            .catalogue
            .live_streams
            .push(
                serde_json::from_value(
                    serde_json::json!({"id":"25","name":"Authored Live","streamType":"live"}),
                )
                .unwrap(),
            );
        let receipt = provider
            .commit_prepared_source(store, source, &token, "Authored", 1000.)
            .unwrap();
        (
            receipt.source,
            receipt.catalogue.playback_publication.unwrap(),
        )
    }

    #[test]
    fn catchup_receipt_is_stable_over_refresh_but_refuses_rebound_account_and_expired_archive() {
        let folder = TempDir::new("exact-catchup-owner");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider =
            Providers::new(Some(folder.0.clone())).with_source_authority(store.xtream_authority());
        let source = "xt-catchup-current";
        let catalogue = |name: &str, days: u32| -> Catalogue {
            serde_json::from_value(serde_json::json!({"movies":[],"series":[],"liveStreams":[
                {"id":"101","name":name,"streamType":"live","epgChannelId":"fixture.archive","tvArchive":1,"tvArchiveDuration":days}
            ]})).unwrap()
        };
        let bind = |password: &str| {
            let token = stage_provider_fixture(
                &provider,
                &store,
                source,
                password,
                "Authored catch-up fixture",
            );
            provider
                .prepared
                .lock()
                .unwrap()
                .get_mut(&token)
                .unwrap()
                .catalogue = catalogue("Authored channel", 7);
            provider
                .commit_prepared_source(&store, source, &token, "Fixture", 1000.)
                .unwrap()
        };
        let first = bind("authored-first-secret");
        let initial_pub = first.catalogue.playback_publication.unwrap();
        let now = catchup_now().unwrap();
        let start = now - 3600;
        let receipt = provider
            .resolve_catchup_owner(source, "101", start, 60, Some(&initial_pub), None)
            .unwrap();
        assert!(!serde_json::to_string(&receipt)
            .unwrap()
            .contains("authored-first-secret"));
        assert!(provider
            .resolve_catchup_owner(source, "101", start, 60, None, None)
            .is_err());
        assert!(provider
            .resolve_catchup_owner(
                source,
                "101",
                start,
                60,
                Some(&initial_pub),
                Some(&receipt.owner)
            )
            .is_err());
        assert!(provider
            .resolve_catchup_owner(source, "101", now + 60, 60, None, Some(&receipt.owner))
            .is_err());
        assert!(provider
            .resolve_catchup_owner(
                source,
                "101",
                now - 8 * 86400,
                60,
                None,
                Some(&receipt.owner)
            )
            .is_err());
        assert!(provider
            .resolve_catchup_owner(source, "101", 0, 60, None, Some(&receipt.owner))
            .is_err());
        assert!(provider
            .resolve_catchup_owner(source, "101", start, 1441, None, Some(&receipt.owner))
            .is_err());
        assert!(provider
            .resolve_catchup_owner(source, "101", start, 0, None, Some(&receipt.owner))
            .is_err());
        assert!(provider
            .resolve_catchup_owner(source, "102", start, 60, None, Some(&receipt.owner))
            .is_err());
        let admitted = std::cell::Cell::new(0);
        let open = |publication: &str, proof: Option<&CatchupOwnerProof>| {
            provider.with_catchup_url(
                CatchupOpenRequest {
                    source_id: source,
                    stream_id: "101",
                    start_timestamp: start,
                    duration_mins: 60,
                    publication: Some(publication),
                    expected_owner: proof,
                },
                |url| {
                    assert!(url.path().ends_with("/101.m3u8"));
                    admitted.set(admitted.get() + 1);
                    Ok(())
                },
            )
        };
        assert!(open(&initial_pub, None).is_err());
        assert!(open(&initial_pub, Some(&receipt.owner)).is_ok());
        let generation = provider.connected.lock().unwrap().generation(source);
        let (_, refreshed) = provider
            .publish_catalogue_owned(source, &generation, None, &catalogue("Authored channel", 7))
            .unwrap();
        assert_ne!(refreshed, initial_pub);
        assert!(provider
            .resolve_catchup_owner(source, "101", start, 60, Some(&initial_pub), None)
            .is_err());
        let next = provider
            .resolve_catchup_owner(source, "101", start, 60, None, Some(&receipt.owner))
            .unwrap();
        assert_eq!(next.owner, receipt.owner);
        assert_eq!(next.publication, refreshed);
        assert!(open(&initial_pub, Some(&receipt.owner)).is_err());
        assert!(open(&refreshed, Some(&receipt.owner)).is_ok());
        let generation = provider.connected.lock().unwrap().generation(source);
        provider
            .publish_catalogue_owned(
                source,
                &generation,
                None,
                &catalogue("Renamed/reused channel", 7),
            )
            .unwrap();
        assert!(provider
            .resolve_catchup_owner(source, "101", start, 60, None, Some(&receipt.owner))
            .is_err());
        let rebound = bind("authored-rebound-secret");
        let current_pub = rebound.catalogue.playback_publication.unwrap();
        let current = provider
            .resolve_catchup_owner(source, "101", start, 60, Some(&current_pub), None)
            .unwrap();
        assert_ne!(current.owner, receipt.owner);
        assert!(provider
            .resolve_catchup_owner(source, "101", start, 60, None, Some(&receipt.owner))
            .is_err());
        let mut disabled = rebound.source.clone();
        disabled.enabled = false;
        store
            .xtream_row_transaction(source, Some(&rebound.source), Some(&disabled), || Ok(()))
            .unwrap();
        assert!(open(&current_pub, Some(&current.owner)).is_err());
        assert_eq!(admitted.get(), 2);
    }

    #[test]
    fn exact_episode_detail_binding_refuses_reused_item_and_cross_series_collision() {
        let folder = TempDir::new("episode-detail-publication");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider =
            Providers::new(Some(folder.0.clone())).with_source_authority(store.xtream_authority());
        let source = "xt-episode-reference";
        let token =
            stage_provider_fixture(&provider, &store, source, "fixture-first", "Fixture title");
        let receipt = provider
            .commit_prepared_source(&store, source, &token, "Provider", 1000.)
            .unwrap();
        let publication = receipt.catalogue.playback_publication.unwrap();
        let make_seasons = |title: &str| {
            vec![Season {
                number: 1,
                episodes: vec![Episode {
                    id: "same".into(),
                    number: 1,
                    title: title.into(),
                    plot: None,
                    runtime_seconds: None,
                    release_date: None,
                    extension: "mp4".into(),
                    artwork_key: String::new(),
                }],
            }]
        };
        let old = hex_encode(&new_catalogue_binding().unwrap());
        let current = hex_encode(&new_catalogue_binding().unwrap());
        let peer = hex_encode(&new_catalogue_binding().unwrap());
        let install = |series: &str, detail: &str, title: &str| {
            let mut owners = provider.connected.lock().unwrap();
            let members = owners.playback.get_mut(source).unwrap();
            members.install_episodes(series, detail, &make_seasons(title));
        };
        let open_count = std::cell::Cell::new(0);
        let admit = |parent: Option<&str>, detail: Option<&str>, ext: Option<&str>| {
            provider.with_exact_stream_url(
                ExactStreamRequest {
                    source_id: source,
                    stream_type: "series",
                    item_id: "same",
                    requested_ext: ext,
                    publication: Some(&publication),
                    parent_series: parent,
                    detail_publication: detail,
                },
                |_| {
                    open_count.set(open_count.get() + 1);
                    Ok(())
                },
            )
        };
        install("series-a", &old, "Initial episode");
        assert!(admit(Some("series-a"), Some(&old), Some("mp4")).is_ok());
        install("series-a", &current, "Reused raw ID for new episode");
        assert!(admit(Some("series-a"), Some(&old), Some("mp4")).is_err());
        assert!(admit(Some("series-b"), Some(&current), Some("mp4")).is_err());
        assert!(admit(Some("series-a"), None, Some("mp4")).is_err());
        assert!(admit(Some("series-a"), Some(&current), None).is_err());
        assert!(admit(Some("series-a"), Some(&current), Some("mkv")).is_err());
        assert!(admit(Some("series-a"), Some(&current), Some("mp4")).is_ok());
        install("series-b", &peer, "Ambiguous episode");
        assert!(admit(Some("series-a"), Some(&current), Some("mp4")).is_err());
        assert!(admit(Some("series-b"), Some(&peer), Some("mp4")).is_err());
        assert_eq!(open_count.get(), 2);
        assert!(provider
            .with_stream_url(
                source,
                "movie",
                "25",
                Some("mp4"),
                Some(&publication),
                |_| Ok(())
            )
            .is_ok());
    }

    #[test]
    fn exact_playback_publication_rejects_same_id_after_reconnect_and_missing_publication() {
        let folder = TempDir::new("exact-playback-publication");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider =
            Providers::new(Some(folder.0.clone())).with_source_authority(store.xtream_authority());
        let source = "xt-current-reference";
        let token =
            stage_provider_fixture(&provider, &store, source, "fixture-first", "First title");
        let first = provider
            .commit_prepared_source(&store, source, &token, "Provider", 1000.)
            .unwrap();
        let old = first.catalogue.playback_publication.unwrap();
        let opened = std::cell::Cell::new(0);
        let admit = |publication: Option<&str>| {
            provider.with_stream_url(source, "movie", "25", Some("mp4"), publication, |_| {
                opened.set(opened.get() + 1);
                Ok(())
            })
        };
        assert!(admit(Some(&old)).is_ok());
        assert!(admit(None).is_err());
        let token =
            stage_provider_fixture(&provider, &store, source, "fixture-second", "Second title");
        let second = provider
            .commit_prepared_source(&store, source, &token, "Provider", 2000.)
            .unwrap();
        let current = second.catalogue.playback_publication.unwrap();
        assert_ne!(current, old);
        assert!(admit(Some(&old)).is_err());
        assert!(admit(Some(&current)).is_ok());
        assert_eq!(opened.get(), 2);
        let raw = format!("xtream://{source}/movie/25?ext=mp4&publication={current}");
        let parsed = parse_owned_stream_ref(&raw).unwrap();
        assert_eq!(
            (
                parsed.source_id,
                parsed.role,
                parsed.item_id,
                parsed.publication
            ),
            (source, "movie", "25", current.as_str())
        );
        assert!(parse_owned_stream_ref(&format!("{raw}&publication={current}")).is_none());
        assert!(parse_owned_stream_ref(&format!("xtream://{source}/movie/25")).is_none());
    }

    #[test]
    fn configured_source_authority_rejects_disabled_removed_wrong_role_and_old_art_admissions() {
        let folder = TempDir::new("configured-native-authority");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider =
            Providers::new(Some(folder.0.clone())).with_source_authority(store.xtream_authority());
        let source = "xt-native-owned";
        let token =
            stage_provider_fixture(&provider, &store, source, "fixture-secret", "Native owner");
        let receipt = provider
            .commit_prepared_source(&store, source, &token, "Native owner", 1000.)
            .unwrap();
        assert!(provider
            .get_stream_url(source, "movie", "25", Some("mp4"))
            .is_ok());
        assert!(provider
            .get_stream_url(source, "movie", "26", None)
            .is_err());
        assert!(provider.get_stream_url(source, "live", "25", None).is_err());
        assert!(provider
            .get_stream_url(source, "series", "25", None)
            .is_err());
        assert!(provider
            .get_stream_url(source, "movie", "25", Some("ts"))
            .is_err());
        let key = receipt.catalogue.movies[0].artwork_key.clone();
        let art = provider.owned_artwork_receipt(&key).unwrap();
        assert!(provider.owned_artwork_receipt_current(&art));
        assert!(receipt.catalogue.movies[0].icon_url.is_none());
        let mut disabled = receipt.source.clone();
        disabled.enabled = false;
        store
            .xtream_row_transaction(source, Some(&receipt.source), Some(&disabled), || Ok(()))
            .unwrap();
        // Same encrypted account and on-disk catalogue remain configured;
        // existing owner may be refreshed, but no enabled playback/artwork is admitted.
        assert_eq!(provider.connection_status(source), Some(true));
        assert!(provider
            .get_stream_url(source, "movie", "25", None)
            .is_err());
        assert!(provider.owned_artwork_receipt(&key).is_none());
        assert!(!provider.owned_artwork_receipt_current(&art));
        assert!(provider.load_cache(source).is_some());
        store
            .xtream_row_transaction(source, Some(&disabled), Some(&receipt.source), || Ok(()))
            .unwrap();
        assert!(!provider.owned_artwork_receipt_current(&art));
        assert!(provider.get_stream_url(source, "movie", "25", None).is_ok());
        store
            .xtream_row_transaction(source, Some(&receipt.source), None, || Ok(()))
            .unwrap();
        assert_eq!(provider.connection_status(source), None);
        assert!(provider.load_cache(source).is_none());
        assert!(provider
            .get_stream_url(source, "movie", "25", None)
            .is_err());
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "current_thread")]
    async fn configured_authority_fetches_each_exact_artwork_role_and_refuses_retired_bytes() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::sync::atomic::Ordering;
        let image = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAkAAAAHCAIAAABV+fA3AAAAFElEQVR4nGOcKaHBgAMw4ZIYZHIAqwMA57TYDGwAAAAASUVORK5CYII=").unwrap();
        let body = image.clone();
        let (port, hits) = crate::fetch::test_support::server(move |_, _, _| {
            crate::fetch::test_support::http_bytes("200 OK", "Content-Type: image/png\r\n", &body)
        });
        // The lexical URL admission and actual HTTP/cache code remain
        // production code. Only the test resolver maps the authored host.
        let policy = Policy {
            allow_loopback: true,
            fake_dns: Some(vec!["127.0.0.1".parse().unwrap()]),
            ..Policy::artwork()
        };
        let address = |role: &str| format!("http://owned-art.example.test:{port}/{role}.png");
        let folder = TempDir::new("configured-artwork-bytes");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider =
            Providers::new(Some(folder.0.clone())).with_source_authority(store.xtream_authority());
        let cache = crate::artwork::ArtworkStore::new(Some(folder.0.clone()));
        let source = "xt-native-artwork";
        let stage = |name: &str| {
            let token = stage_provider_fixture(&provider, &store, source, name, name);
            let mut prepared = provider.prepared.lock().unwrap();
            prepared.get_mut(&token).unwrap().catalogue =
                serde_json::from_value(serde_json::json!({
                    "movies": [{"id":"25","name":name,"extension":"mp4",
                        "artworkKey":format!("{source}:movie:25"),
                        "iconUrl":address("movie"),"backdropUrl":address("wide")}],
                    "series": [{"id":"25","name":"Series","extension":"mp4",
                        "artworkKey":format!("{source}:series:25"),"iconUrl":address("series")}],
                    "liveStreams": [{"id":"25","name":"Channel",
                        "artworkKey":format!("{source}:live:25"),"streamIcon":address("live")}]
                }))
                .unwrap();
            token
        };
        let first = provider
            .commit_prepared_source(&store, source, &stage("first"), "First", 1000.)
            .unwrap();
        let poster = first.catalogue.movies[0].artwork_key.clone();
        let wide = first.catalogue.movies[0]
            .backdrop_artwork_key
            .clone()
            .unwrap();
        let series = first.catalogue.series[0].artwork_key.clone();
        let logo = first.catalogue.live_streams[0].artwork_key.clone();
        let episode = {
            let mut owners = provider.connected.lock().unwrap();
            let generation = owners.generation(source);
            provider.admit_detail_poster(
                &mut owners,
                source,
                &generation,
                &format!("{source}:episode:25"),
                Some(&address("episode")),
            )
        };
        let keys = [&poster, &wide, &series, &logo, &episode];
        for key in keys {
            assert!(crate::artwork::is_typed_xtream_artwork_handle(key));
            let owner = provider.owned_artwork_receipt(key).unwrap();
            assert!(provider.owned_artwork_receipt_current(&owner));
            // No preloaded cache: fetch real bytes from the guarded local
            // HTTP server and read them through the actual artwork command.
            assert_eq!(
                provider
                    .artwork_with_policy(key, &cache, &policy)
                    .await
                    .unwrap(),
                Some(("image/png".to_owned(), image.clone()))
            );
            let wire = provider
                .owned_artwork_wire_with_policy(key, &cache, &policy)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(
                serde_json::to_value(wire).unwrap(),
                serde_json::json!({
                    "artworkKey":key, "mimeType":"image/png", "bytes":image,
                    "sha256":hex_encode(&openssl::sha::sha256(&image)),
                })
            );
        }
        assert_eq!(hits.load(Ordering::SeqCst), keys.len());
        // Equal raw ID across roles is NOT authority to change the role or
        // use the old bare cache alias (even after the exact bytes exist).
        for bad in [
            format!("{source}:movie:25"),
            poster.replacen(":movie:", ":live:", 1),
            poster.replacen(":poster:", ":backdrop:", 1),
            poster.replacen(":movie:", ":episode:", 1),
        ] {
            assert!(provider
                .artwork_with_policy(&bad, &cache, &policy)
                .await
                .unwrap()
                .is_none());
            assert!(provider
                .owned_artwork_wire_with_policy(&bad, &cache, &policy)
                .await
                .unwrap()
                .is_none());
        }
        assert_eq!(hits.load(Ordering::SeqCst), keys.len());

        let original = provider.owned_artwork_receipt(&poster).unwrap();
        let mut disabled = first.source.clone();
        disabled.enabled = false;
        store
            .xtream_row_transaction(source, Some(&first.source), Some(&disabled), || Ok(()))
            .unwrap();
        for key in keys {
            assert!(provider
                .artwork_with_policy(key, &cache, &policy)
                .await
                .unwrap()
                .is_none());
        }
        assert!(!provider.owned_artwork_receipt_current(&original));
        store
            .xtream_row_transaction(source, Some(&disabled), Some(&first.source), || Ok(()))
            .unwrap();
        assert!(!provider.owned_artwork_receipt_current(&original));
        assert_eq!(
            provider
                .artwork_with_policy(&poster, &cache, &policy)
                .await
                .unwrap(),
            Some(("image/png".to_owned(), image.clone()))
        );
        assert_eq!(hits.load(Ordering::SeqCst), keys.len());

        let second = provider
            .commit_prepared_source(&store, source, &stage("second"), "Second", 2000.)
            .unwrap();
        let next = second.catalogue.movies[0].artwork_key.clone();
        assert_ne!(next, poster);
        for key in keys {
            assert!(provider
                .artwork_with_policy(key, &cache, &policy)
                .await
                .unwrap()
                .is_none());
        }
        assert_eq!(
            provider
                .artwork_with_policy(&next, &cache, &policy)
                .await
                .unwrap(),
            Some(("image/png".to_owned(), image.clone()))
        );
        assert_eq!(hits.load(Ordering::SeqCst), keys.len() + 1);

        store
            .xtream_row_transaction(source, Some(&second.source), None, || Ok(()))
            .unwrap();
        assert!(provider
            .artwork_with_policy(&next, &cache, &policy)
            .await
            .unwrap()
            .is_none());
        assert!(provider
            .owned_artwork_wire_with_policy(&next, &cache, &policy)
            .await
            .unwrap()
            .is_none());
        assert_eq!(hits.load(Ordering::SeqCst), keys.len() + 1);
    }

    #[test]
    fn prepared_provider_cancel_never_disconnects_and_commit_matches_saved_row_and_bound_cache() {
        let folder = TempDir::new("prepared-provider");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider = Providers::new(Some(folder.0.clone()));
        let source = "xt-prepared";
        let first =
            stage_provider_fixture(&provider, &store, source, "first-secret", "First account");
        assert!(store.xtream_row(source).unwrap().is_none());
        assert!(!provider.connected.lock().unwrap().contains_key(source));
        assert!(provider.cancel_prepared_source(&first));
        assert!(provider
            .commit_prepared_source(&store, source, &first, "First", 1000.)
            .is_err());
        let first =
            stage_provider_fixture(&provider, &store, source, "first-secret", "First account");
        let receipt = provider
            .commit_prepared_source(&store, source, &first, "First", 1000.)
            .unwrap();
        assert_eq!(receipt.catalogue.movies[0].name, "First account");
        assert_eq!(
            store.xtream_row(source).unwrap(),
            Some(receipt.source.clone())
        );
        let old_binding = provider
            .connected
            .lock()
            .unwrap()
            .get(source)
            .unwrap()
            .catalogue_binding
            .unwrap();
        let old_vault = fs::read(folder.0.join(VAULT_FILE)).unwrap();
        let old_cache = fs::read(
            folder
                .0
                .join(bound_cache_name(source, &old_binding).unwrap()),
        )
        .unwrap();
        let second =
            stage_provider_fixture(&provider, &store, source, "second-secret", "Second account");
        assert!(provider.cancel_prepared_source(&second));
        assert_eq!(fs::read(folder.0.join(VAULT_FILE)).unwrap(), old_vault);
        assert_eq!(
            fs::read(
                folder
                    .0
                    .join(bound_cache_name(source, &old_binding).unwrap())
            )
            .unwrap(),
            old_cache
        );
        assert_eq!(
            store.xtream_row(source).unwrap(),
            Some(receipt.source.clone())
        );
        let second =
            stage_provider_fixture(&provider, &store, source, "second-secret", "Second account");
        let receipt2 = provider
            .commit_prepared_source(&store, source, &second, "Renamed", 2000.)
            .unwrap();
        assert_eq!(receipt2.source.added_at, 1000.);
        assert_eq!(receipt2.catalogue.movies[0].name, "Second account");
        let cold = Providers::new(Some(folder.0.clone()));
        let cold_store = sources::Store::new(Some(folder.0.clone()));
        cold.recover_source_transaction(&cold_store).unwrap();
        assert_eq!(
            cold_store.xtream_row(source).unwrap(),
            Some(receipt2.source)
        );
        assert_eq!(
            cold.load_cache(source).unwrap().movies[0].name,
            "Second account"
        );
        assert!(!folder.0.join(PROVIDER_INTENT).exists());
    }

    #[test]
    fn provider_journal_rolls_back_metadata_when_process_stops_before_vault_commit() {
        let folder = TempDir::new("prepared-provider-recovery");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider = Providers::new(Some(folder.0.clone()));
        let source = "xt-recover";
        let token =
            stage_provider_fixture(&provider, &store, source, "existing-secret", "Old account");
        let old = provider
            .commit_prepared_source(&store, source, &token, "Old", 1000.)
            .unwrap()
            .source;
        let binding = provider
            .connected
            .lock()
            .unwrap()
            .get(source)
            .unwrap()
            .catalogue_binding;
        let new_binding = new_catalogue_binding().unwrap();
        let mut next = old.clone();
        next.name = "Interrupted replacement".into();
        provider
            .write_cache(source, &new_binding, &bound_fixture(source, "Replacement"))
            .unwrap();
        let intent = ProviderIntent {
            version: 1,
            source_id: source.into(),
            old: Some(old.clone()),
            new: next.clone(),
            old_connected: true,
            old_binding: binding,
            new_binding,
            new_cache_sha256: provider
                .verify_transaction_cache(folder.path(), source, &new_binding, None)
                .unwrap(),
        };
        write_provider_intent(folder.path(), &intent).unwrap();
        // Crash cut: metadata is new, encrypted vault still refers to old.
        store
            .xtream_row_transaction(source, Some(&old), Some(&next), || Ok(()))
            .unwrap();
        drop(provider);
        drop(store);
        let cold = Providers::new(Some(folder.0.clone()));
        let cold_store = sources::Store::new(Some(folder.0.clone()));
        cold.recover_source_transaction(&cold_store).unwrap();
        assert_eq!(cold_store.xtream_row(source).unwrap(), Some(old));
        assert_eq!(
            cold.load_cache(source).unwrap().movies[0].name,
            "Old account"
        );
        assert!(!folder.0.join(PROVIDER_INTENT).exists());
    }

    #[test]
    fn exact_saved_provider_removal_refuses_changed_row_and_preserves_peer_after_restart() {
        let folder = TempDir::new("remove-saved-provider");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider = Providers::new(Some(folder.0.clone()));
        let source = "xt-remove-a";
        let peer = "xt-remove-b";
        let a = stage_provider_fixture(&provider, &store, source, "fixture-a", "First");
        let b = stage_provider_fixture(&provider, &store, peer, "fixture-b", "Peer");
        let old = provider
            .commit_prepared_source(&store, source, &a, "First", 1000.)
            .unwrap()
            .source;
        let sibling = provider
            .commit_prepared_source(&store, peer, &b, "Peer", 1100.)
            .unwrap()
            .source;
        let mut stale = old.clone();
        stale.name = "Another owner".into();
        assert!(provider
            .remove_saved_source(&store, source, &stale)
            .is_err());
        assert_eq!(store.xtream_row(source).unwrap(), Some(old.clone()));
        assert!(!folder.0.join(PROVIDER_INTENT).exists());
        let receipt = provider.remove_saved_source(&store, source, &old).unwrap();
        assert_eq!(receipt.source_id, source);
        assert!(!receipt.cache_cleanup_pending);
        assert!(store.xtream_row(source).unwrap().is_none());
        assert_eq!(store.xtream_row(peer).unwrap(), Some(sibling.clone()));
        assert!(provider.remove_saved_source(&store, source, &old).is_err());
        drop(provider);
        drop(store);
        let cold = Providers::new(Some(folder.0.clone()));
        let cold_store = sources::Store::new(Some(folder.0.clone()));
        cold.recover_source_transaction(&cold_store).unwrap();
        assert!(cold_store.xtream_row(source).unwrap().is_none());
        assert_eq!(cold_store.xtream_row(peer).unwrap(), Some(sibling));
        assert!(cold.load_cache(source).is_none());
        assert_eq!(cold.load_cache(peer).unwrap().movies[0].name, "Peer");
        assert!(!folder.0.join(PROVIDER_INTENT).exists());
    }

    #[test]
    fn removal_journal_recovers_exact_order_on_both_sides_of_vault_commit_and_refuses_third_envelope(
    ) {
        for mode in [
            "old",
            "new",
            "third",
            "third-peer",
            "third-row",
            "third-name",
        ] {
            let folder = TempDir::new("remove-provider-recovery");
            let store = sources::Store::new(Some(folder.0.clone()));
            let provider = Providers::new(Some(folder.0.clone()));
            let source = "xt-remove-a";
            let token = stage_provider_fixture(&provider, &store, source, "fixture-a", "First");
            let old = provider
                .commit_prepared_source(&store, source, &token, "First", 1000.)
                .unwrap()
                .source;
            let token =
                stage_provider_fixture(&provider, &store, "xt-remove-b", "fixture-b", "Peer");
            let sibling = provider
                .commit_prepared_source(&store, "xt-remove-b", &token, "Peer", 1100.)
                .unwrap()
                .source;
            let original_rows = vec![old.clone(), sibling.clone()];
            let (previous, previous_vault) = read_credentials_vault_receipt(folder.path()).unwrap();
            let binding = previous.get(source).unwrap().catalogue_binding;
            let mut candidate = previous.clone();
            candidate.remove(source);
            let prepared = encrypt_credentials_vault(folder.path(), &candidate, false).unwrap();
            let intent = ProviderRemovalIntent {
                version: 2,
                source_id: source.into(),
                old: old.clone(),
                original_rows: original_rows.clone(),
                old_connected: true,
                old_binding: binding,
                previous_vault,
                removed_vault: VaultEnvelopeIdentity::encrypted(&prepared),
            };
            write_provider_intent(folder.path(), &intent).unwrap();
            store
                .xtream_removal_transaction(source, &original_rows, false, true, || Ok(()))
                .unwrap();
            if mode == "new" {
                sources::write_atomically(folder.path(), VAULT_FILE, &prepared).unwrap();
            } else if mode == "third" || mode == "third-peer" {
                // Even an authenticated re-encryption of identical peer
                // credentials is not the exact journal-admitted envelope.
                // A changed unrelated peer is likewise never reconciled.
                if mode == "third-peer" {
                    candidate.get_mut("xt-remove-b").unwrap().password =
                        "fixture-replaced-peer".into();
                }
                let third = encrypt_credentials_vault(folder.path(), &candidate, false).unwrap();
                sources::write_atomically(folder.path(), VAULT_FILE, &third).unwrap();
            } else if mode == "third-row" {
                // An unrelated provider metadata write after the cut is not
                // permission to restore the target into a guessed position.
                let mut changed = sibling.clone();
                changed.name = "Changed peer".into();
                store
                    .xtream_row_transaction(
                        "xt-remove-b",
                        Some(&sibling),
                        Some(&changed),
                        || Ok(()),
                    )
                    .unwrap();
            } else if mode == "third-name" {
                let (mut peers, _) = add_recovery_sentinels(&store, &folder);
                peers.sources[0].name = old.name.clone();
                store.save_owned_with_receipt(peers, true).unwrap();
            }
            drop(provider);
            drop(store);
            let cold = Providers::new(Some(folder.0.clone()));
            let cold_store = sources::Store::new(Some(folder.0.clone()));
            if mode.starts_with("third") {
                let before = recovery_snapshot(folder.path());
                assert!(cold.recover_source_transaction(&cold_store).is_err());
                assert_eq!(recovery_snapshot(folder.path()), before);
                assert!(folder.0.join(PROVIDER_INTENT).exists());
            } else {
                cold.recover_source_transaction(&cold_store).unwrap();
                if mode == "new" {
                    assert_eq!(cold_store.xtream_rows().unwrap(), vec![sibling]);
                    assert!(cold.load_cache(source).is_none());
                } else {
                    assert_eq!(cold_store.xtream_rows().unwrap(), original_rows);
                    assert_eq!(cold.load_cache(source).unwrap().movies[0].name, "First");
                }
                assert_eq!(
                    cold.load_cache("xt-remove-b").unwrap().movies[0].name,
                    "Peer"
                );
                assert!(!folder.0.join(PROVIDER_INTENT).exists());
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn removal_refuses_legacy_vault_temp_link_and_linked_salt_without_touching_foreign_bytes() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let folder = TempDir::new("remove-provider-foreign-link");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider = Providers::new(Some(folder.0.clone()));
        let source = "xt-remove-a";
        let token = stage_provider_fixture(&provider, &store, source, "fixture", "First");
        let old = provider
            .commit_prepared_source(&store, source, &token, "First", 1000.)
            .unwrap()
            .source;
        let victim = folder.0.join("authored-foreign-file");
        fs::write(&victim, b"unrelated fixture bytes").unwrap();
        fs::set_permissions(&victim, fs::Permissions::from_mode(0o640)).unwrap();
        let before_mode = fs::metadata(&victim).unwrap().permissions().mode();
        let old_vault = fs::read(folder.0.join(VAULT_FILE)).unwrap();
        let legacy = folder.0.join(sources::temp_name(VAULT_FILE));
        symlink(&victim, &legacy).unwrap();
        assert!(provider.remove_saved_source(&store, source, &old).is_err());
        assert_eq!(store.xtream_rows().unwrap(), vec![old.clone()]);
        assert_eq!(fs::read(folder.0.join(VAULT_FILE)).unwrap(), old_vault);
        assert_eq!(fs::read(&victim).unwrap(), b"unrelated fixture bytes");
        assert_eq!(
            fs::metadata(&victim).unwrap().permissions().mode(),
            before_mode
        );
        assert!(fs::symlink_metadata(&legacy)
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(!folder.0.join(PROVIDER_INTENT).exists());
        fs::remove_file(legacy).unwrap();
        let salt = folder.0.join(SALT_FILE);
        let saved_salt = fs::read(&salt).unwrap();
        fs::remove_file(&salt).unwrap();
        fs::write(&victim, &saved_salt).unwrap();
        symlink(&victim, &salt).unwrap();
        let before = fs::read(&victim).unwrap();
        assert!(provider.remove_saved_source(&store, source, &old).is_err());
        assert_eq!(fs::read(&victim).unwrap(), before);
        assert_eq!(
            fs::metadata(&victim).unwrap().permissions().mode(),
            before_mode
        );
        assert!(fs::symlink_metadata(&salt)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read(folder.0.join(VAULT_FILE)).unwrap(), old_vault);
        assert_eq!(store.xtream_rows().unwrap(), vec![old]);
    }

    #[test]
    fn removal_of_disconnected_saved_provider_never_creates_a_vault_or_salt() {
        let folder = TempDir::new("remove-disconnected-provider");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider = Providers::new(Some(folder.0.clone()));
        let source = "xt-remove-disconnected";
        let token = stage_provider_fixture(&provider, &store, source, "fixture", "Disconnected");
        let old = provider
            .commit_prepared_source(&store, source, &token, "Disconnected", 1000.)
            .unwrap()
            .source;
        // Author an exact disconnected historical row with no vault or salt.
        drop(provider);
        fs::remove_file(folder.0.join(VAULT_FILE)).unwrap();
        fs::remove_file(folder.0.join(SALT_FILE)).unwrap();
        let cold = Providers::new(Some(folder.0.clone()));
        let receipt = cold.remove_saved_source(&store, source, &old).unwrap();
        assert!(!receipt.cache_cleanup_pending);
        assert!(store.xtream_rows().unwrap().is_empty());
        assert!(!folder.0.join(VAULT_FILE).exists());
        assert!(!folder.0.join(SALT_FILE).exists());
    }

    #[test]
    fn removal_retains_cleanup_intent_until_exact_cold_retry() {
        let folder = TempDir::new("remove-provider-cleanup");
        let store = sources::Store::new(Some(folder.0.clone()));
        let provider = Providers::new(Some(folder.0.clone()));
        let source = "xt-remove-a";
        let token = stage_provider_fixture(&provider, &store, source, "fixture", "First");
        let old = provider
            .commit_prepared_source(&store, source, &token, "First", 1000.)
            .unwrap()
            .source;
        // Ordinary remove_file refuses a directory on every supported OS.
        // No external file access, permissions manipulation or mock cleanup.
        let obstruction = folder.0.join(format!("xtream-{source}.json"));
        fs::create_dir(&obstruction).unwrap();
        let receipt = provider.remove_saved_source(&store, source, &old).unwrap();
        assert!(receipt.cache_cleanup_pending);
        assert!(store.provider_cleanup_pending());
        assert!(folder.0.join(PROVIDER_INTENT).exists());
        drop(provider);
        drop(store);
        let blocked = Providers::new(Some(folder.0.clone()));
        let blocked_store = sources::Store::new(Some(folder.0.clone()));
        assert!(blocked.recover_source_transaction(&blocked_store).is_err());
        assert!(blocked_store.provider_cleanup_pending());
        assert!(folder.0.join(PROVIDER_INTENT).exists());
        drop(blocked);
        drop(blocked_store);
        fs::remove_dir(&obstruction).unwrap();
        let cold = Providers::new(Some(folder.0.clone()));
        let cold_store = sources::Store::new(Some(folder.0.clone()));
        cold.recover_source_transaction(&cold_store).unwrap();
        assert!(cold_store.xtream_rows().unwrap().is_empty());
        assert!(!cold_store.provider_cleanup_pending());
        assert!(!folder.0.join(PROVIDER_INTENT).exists());
    }

    fn add_recovery_sentinels(
        store: &sources::Store,
        folder: &TempDir,
    ) -> (sources::Saved, Vec<u8>) {
        let mut peers = store.read_receipt().unwrap().saved;
        peers.sources.push(sources::SavedSource {
            id: "pl-sentinel".into(),
            name: "Unrelated playlist".into(),
            origin: sources::Origin::File,
            url: None,
            label: "sentinel.m3u".into(),
            added_at: 900.,
            last_success: Some(900.),
            skipped: 0,
            duplicates: 0,
            channels: vec![sources::SavedChannel {
                key: "sentinel".into(),
                tvg_id: Some("sentinel.uk".into()),
                name: "Sentinel channel".into(),
                group: None,
                chno: Some(1),
                broadcast_role: None,
                logo: None,
            }],
        });
        peers.guides.push(sources::SavedGuide {
            id: "gd-sentinel".into(),
            name: "Unrelated guide".into(),
            origin: sources::Origin::File,
            url: None,
            label: "sentinel.xml".into(),
            added_at: 900.,
            last_success: Some(900.),
            playlists: vec!["pl-sentinel".into()],
        });
        peers.mappings.push(sources::SavedMapping {
            channel: "pl-sentinel~sentinel".into(),
            guide: "gd-sentinel".into(),
            xmltv_id: "sentinel.uk".into(),
        });
        store.save_owned_with_receipt(peers.clone(), true).unwrap();
        let guides = crate::guides::GuideStore::new(Some(folder.0.clone()));
        let xml = br#"<tv><channel id="sentinel.uk"/><programme start="20260329120000" stop="20260329130000" channel="sentinel.uk"><title>Owned</title></programme></tv>"#;
        guides
            .import("gd-sentinel", xml.to_vec(), 1774785600000)
            .unwrap();
        // The orphan would be eligible for normal pruning. While the source
        // provider recovery fence is active, even this cache must be preserved.
        guides
            .import("gd-orphan", xml.to_vec(), 1774785600000)
            .unwrap();
        let bytes = fs::read(folder.0.join("guide-gd-sentinel.json")).unwrap();
        (peers, bytes)
    }

    fn recovery_snapshot(
        dir: &std::path::Path,
    ) -> std::collections::BTreeMap<std::ffi::OsString, Vec<u8>> {
        fs::read_dir(dir)
            .unwrap()
            .map(|entry| {
                let entry = entry.unwrap();
                assert!(entry.file_type().unwrap().is_file());
                (entry.file_name(), fs::read(entry.path()).unwrap())
            })
            .collect()
    }

    #[test]
    fn prepared_provider_journal_cut_fences_live_session_and_boot_recovers_exact_owner() {
        for vault_committed in [false, true] {
            let folder = TempDir::new("provider-native-recovery-cut");
            let dir = folder.path();
            let (store, provider) = Providers::open_source_runtime(Some(folder.0.clone()), None);
            let source = "xt-recover";
            let old_token =
                stage_provider_fixture(&provider, &store, source, "old-secret", "Old title");
            let old = provider
                .commit_prepared_source(&store, source, &old_token, "Old", 1000.)
                .unwrap()
                .source;
            let peer = "xt-peer";
            let peer_token =
                stage_provider_fixture(&provider, &store, peer, "peer-secret", "Peer title");
            let peer_row = provider
                .commit_prepared_source(&store, peer, &peer_token, "Peer", 1100.)
                .unwrap()
                .source;
            let (peers, guide_bytes) = add_recovery_sentinels(&store, &folder);
            let guides = crate::guides::GuideStore::new(Some(folder.0.clone()));
            let stale_token =
                stage_provider_fixture(&provider, &store, source, "stale-secret", "Stale title");
            let before_vault = load_credentials_vault(dir).unwrap();
            let old_binding = before_vault.get(source).unwrap().catalogue_binding.unwrap();
            let peer_binding = before_vault.get(peer).unwrap().catalogue_binding.unwrap();
            let peer_cache_path = dir.join(bound_cache_name(peer, &peer_binding).unwrap());
            let peer_cache = fs::read(&peer_cache_path).unwrap();
            let new_binding = new_catalogue_binding().unwrap();
            let mut next = old.clone();
            next.name = "Replacement".into();
            next.last_success = Some(2000.);
            let catalogue = bound_fixture(source, "Replacement title");
            provider
                .write_cache(source, &new_binding, &catalogue)
                .unwrap();
            sync_provider_dir(dir).unwrap();
            let intent = ProviderIntent {
                version: 1,
                source_id: source.into(),
                old: Some(old.clone()),
                new: next.clone(),
                old_connected: true,
                old_binding: Some(old_binding),
                new_binding,
                new_cache_sha256: provider
                    .verify_transaction_cache(dir, source, &new_binding, Some(&catalogue))
                    .unwrap(),
            };
            write_provider_intent(dir, &intent).unwrap();
            let mut new_vault = before_vault.clone();
            let mut next_creds = fixture_login("new-secret");
            next_creds.catalogue_binding = Some(new_binding);
            new_vault.insert(source.into(), next_creds);
            let err = store.xtream_row_transaction(source, Some(&old), Some(&next), || {
                if vault_committed {
                    save_credentials_vault(dir, &new_vault).unwrap();
                    sync_provider_dir(dir).unwrap();
                }
                // Real metadata and optional real vault write completed.
                // Simulate receipt loss at the exact journal cut.
                Err((transaction_error(), true))
            });
            assert!(err.is_err());
            assert!(dir.join(PROVIDER_INTENT).is_file());
            fs::write(
                dir.join(sources::temp_name("sources.json")),
                b"retain fenced temp",
            )
            .unwrap();
            let bytes = recovery_snapshot(dir);
            let (loaded, cleanup_pending) = store.load_with_guide_prune(&guides);
            assert_eq!(loaded.notice, Some(sources::Notice::Unreadable));
            assert!(!cleanup_pending); // no verified census, no cleanup attempted
            let (again, cleanup_pending) = store.load_with_guide_prune(&guides);
            assert!(!cleanup_pending);
            assert!(again.saved.xtream_sources.is_empty());
            assert!(store.read_receipt().is_err());
            assert!(store
                .save_owned_with_receipt(sources::Saved::default(), true)
                .is_err());
            assert!(!store.xtream_authority().configured(source));
            assert!(store.xtream_authority().enabled_epoch(peer).is_none());
            assert_eq!(provider.connection_status(source), None);
            assert!(provider.load_cache(peer).is_none());
            assert!(provider
                .commit_prepared_source(&store, source, &stale_token, "Stale", 3000.)
                .is_err());
            assert!(provider.recover_source_transaction(&store).is_err());
            assert_eq!(recovery_snapshot(dir), bytes);
            drop(provider);
            drop(store);
            let (cold_store, cold) = Providers::open_source_runtime(Some(folder.0.clone()), None);
            let cold_guides = crate::guides::GuideStore::new(Some(folder.0.clone()));
            let (loaded, cleanup_pending) = cold_store.load_with_guide_prune(&cold_guides);
            assert!(!cleanup_pending);
            assert!(loaded.notice.is_none());
            assert_eq!(loaded.saved.sources, peers.sources);
            assert_eq!(loaded.saved.guides, peers.guides);
            assert_eq!(loaded.saved.mappings, peers.mappings);
            assert_eq!(
                fs::read(dir.join("guide-gd-sentinel.json")).unwrap(),
                guide_bytes
            );
            assert!(!dir.join("guide-gd-orphan.json").exists());
            let expected = if vault_committed { &next } else { &old };
            assert_eq!(
                cold_store.xtream_row(source).unwrap().as_ref(),
                Some(expected)
            );
            assert_eq!(cold_store.xtream_row(peer).unwrap(), Some(peer_row.clone()));
            assert_eq!(cold.connection_status(source), Some(true));
            assert_eq!(cold.connection_status(peer), Some(true));
            assert!(cold_store
                .xtream_authority()
                .enabled_epoch(source)
                .is_some());
            assert_eq!(
                cold.load_cache(source).unwrap().movies[0].name,
                if vault_committed {
                    "Replacement title"
                } else {
                    "Old title"
                }
            );
            assert_eq!(cold.load_cache(peer).unwrap().movies[0].name, "Peer title");
            assert!(
                load_credentials_vault(dir).unwrap()
                    == if vault_committed {
                        new_vault.clone()
                    } else {
                        before_vault.clone()
                    }
            );
            assert_eq!(fs::read(&peer_cache_path).unwrap(), peer_cache);
            assert!(!dir.join(PROVIDER_INTENT).exists());
            assert!(!dir
                .join(
                    bound_cache_name(
                        source,
                        &(if vault_committed {
                            old_binding
                        } else {
                            new_binding
                        })
                    )
                    .unwrap()
                )
                .exists());
            let cold_bytes = recovery_snapshot(dir);
            // Old session token is not reusable after boot.
            let failure = cold
                .commit_prepared_source(&cold_store, source, &stale_token, "Stale", 3000.)
                .err()
                .unwrap();
            assert_eq!(failure.code, ErrorCode::Cancelled);
            assert_eq!(recovery_snapshot(dir), cold_bytes);
            // New explicit validation and real checked native write post-recovery.
            let revalidated =
                stage_provider_fixture(&cold, &cold_store, source, "fresh-secret", "Fresh title");
            let final_receipt = cold
                .commit_prepared_source(&cold_store, source, &revalidated, "Fresh", 4000.)
                .unwrap();
            assert_eq!(
                cold_store.xtream_row(source).unwrap(),
                Some(final_receipt.source.clone())
            );
            assert_eq!(final_receipt.catalogue.movies[0].name, "Fresh title");
            assert_eq!(cold_store.xtream_row(peer).unwrap(), Some(peer_row.clone()));
            assert_eq!(fs::read(&peer_cache_path).unwrap(), peer_cache);
            let verified = cold_store.read_receipt().unwrap().saved;
            assert_eq!(verified.xtream_sources.len(), 2);
            let mut changed = verified.clone();
            changed
                .xtream_sources
                .iter_mut()
                .find(|row| row.id == peer)
                .unwrap()
                .name = "Peer renamed".into();
            let peer_vault = load_credentials_vault(dir).unwrap();
            cold_store
                .save_owned_with_receipt(changed.clone(), true)
                .unwrap();
            assert_eq!(cold_store.read_receipt().unwrap().saved, changed);
            assert_eq!(changed.sources, peers.sources);
            assert_eq!(changed.guides, peers.guides);
            assert_eq!(changed.mappings, peers.mappings);
            assert_eq!(
                fs::read(dir.join("guide-gd-sentinel.json")).unwrap(),
                guide_bytes
            );
            assert!(load_credentials_vault(dir).unwrap() == peer_vault);
            assert_eq!(fs::read(&peer_cache_path).unwrap(), peer_cache);
        }
    }

    #[test]
    fn unknown_provider_journal_state_fences_cold_reads_and_preserves_peers_and_bytes() {
        for corrupt_cache in [false, true] {
            let folder = TempDir::new("provider-native-recovery-unknown");
            let dir = folder.path();
            let (store, provider) = Providers::open_source_runtime(Some(folder.0.clone()), None);
            let source = "xt-recover";
            let old_token =
                stage_provider_fixture(&provider, &store, source, "old-secret", "Old title");
            let old = provider
                .commit_prepared_source(&store, source, &old_token, "Old", 1000.)
                .unwrap()
                .source;
            let peer = "xt-peer";
            let peer_token =
                stage_provider_fixture(&provider, &store, peer, "peer-secret", "Peer title");
            provider
                .commit_prepared_source(&store, peer, &peer_token, "Peer", 1100.)
                .unwrap();
            let (_peers, _) = add_recovery_sentinels(&store, &folder);
            let mut vault = load_credentials_vault(dir).unwrap();
            let old_binding = vault.get(source).unwrap().catalogue_binding;
            let new_binding = new_catalogue_binding().unwrap();
            let mut next = old.clone();
            next.name = "Replacement".into();
            next.last_success = Some(2000.);
            let catalogue = bound_fixture(source, "Replacement title");
            provider
                .write_cache(source, &new_binding, &catalogue)
                .unwrap();
            sync_provider_dir(dir).unwrap();
            let intent = ProviderIntent {
                version: 1,
                source_id: source.into(),
                old: Some(old.clone()),
                new: next.clone(),
                old_connected: true,
                old_binding,
                new_binding,
                new_cache_sha256: provider
                    .verify_transaction_cache(dir, source, &new_binding, Some(&catalogue))
                    .unwrap(),
            };
            write_provider_intent(dir, &intent).unwrap();
            let mut next_creds = fixture_login("replacement-secret");
            next_creds.catalogue_binding = Some(new_binding);
            vault.insert(source.into(), next_creds);
            store
                .xtream_row_transaction(source, Some(&old), Some(&next), || {
                    save_credentials_vault(dir, &vault).unwrap();
                    sync_provider_dir(dir).unwrap();
                    Ok(())
                })
                .unwrap();
            // Model two different failed cold-recovery states; never accept a
            // new catalogue whose bytes or exact owner metadata are unknown.
            if corrupt_cache {
                fs::write(
                    dir.join(bound_cache_name(source, &new_binding).unwrap()),
                    b"corrupt authored cache",
                )
                .unwrap();
            } else {
                let mut unjournalled = next.clone();
                unjournalled.name = "Unjournalled metadata".into();
                store
                    .xtream_row_transaction(source, Some(&next), Some(&unjournalled), || Ok(()))
                    .unwrap();
            }
            fs::write(
                dir.join(sources::temp_name("sources.json")),
                b"retain fenced source temp",
            )
            .unwrap();
            fs::write(
                dir.join("guide-gd-sentinel.json.tmp"),
                b"retain fenced guide temp",
            )
            .unwrap();
            let bytes = recovery_snapshot(dir);
            drop(provider);
            drop(store);
            let (cold_store, cold) = Providers::open_source_runtime(Some(folder.0.clone()), None);
            let guides = crate::guides::GuideStore::new(Some(folder.0.clone()));
            for _ in 0..2 {
                let (loaded, cleanup_pending) = cold_store.load_with_guide_prune(&guides);
                assert!(!cleanup_pending); // no verified census, no cleanup attempted
                assert_eq!(loaded.notice, Some(sources::Notice::Unreadable));
                assert_eq!(loaded.saved, sources::Saved::default());
                assert!(cold_store.read_receipt().is_err());
                assert!(cold_store
                    .save_owned_with_receipt(sources::Saved::default(), true)
                    .is_err());
                assert!(!cold_store.xtream_authority().configured(source));
                assert!(!cold_store.xtream_authority().configured(peer));
                assert_eq!(cold.connection_status(source), None);
                assert_eq!(cold.connection_status(peer), None);
                assert!(cold.load_cache(source).is_none());
                assert!(cold.load_cache(peer).is_none());
                assert_eq!(recovery_snapshot(dir), bytes);
            }
        }
    }

    #[test]
    fn bound_reconnect_is_pointer_atomic_and_rejects_mismatched_restart() {
        let folder = TempDir::new("bound-vault");
        let provider = Providers::new(Some(folder.0.clone()));
        let source = "xt-owner";
        let a = bind_fixture(&provider, source, "first", "Account A")
            .unwrap()
            .unwrap();
        let peer = bind_fixture(&provider, "xt-peer", "peer", "Peer")
            .unwrap()
            .unwrap();
        let old_path = folder.0.join(bound_cache_name(source, &a).unwrap());
        let vault = folder.0.join(VAULT_FILE);
        let old_vault = fs::read(&vault).unwrap();
        let old_cache = fs::read(&old_path).unwrap();
        let old = provider.frontend_catalogue(source, provider.load_cache(source).unwrap());
        let old_poster = old.movies[0].artwork_key.clone();
        let old_wide = old.movies[0].backdrop_artwork_key.clone().unwrap();
        let image = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde";
        let artwork = crate::artwork::ArtworkStore::new(None);
        artwork.write_cached(&crate::artwork::owned_artwork_cache_key(&old_poster), image);
        artwork.write_cached(&crate::artwork::owned_artwork_cache_key(&old_wide), image);

        let cache_tmp = folder
            .0
            .join(sources::temp_name(&bound_cache_name(source, &a).unwrap()));
        fs::create_dir(&cache_tmp).unwrap();
        let (_, admission) = provider.admitted_owner(source, "missing").unwrap();
        assert!(provider
            .publish_catalogue(
                source,
                &admission,
                None,
                &bound_fixture(source, "Refused refresh")
            )
            .is_err());
        fs::remove_dir(&cache_tmp).unwrap();
        assert_eq!(fs::read(&old_path).unwrap(), old_cache);
        assert_eq!(fs::read(&vault).unwrap(), old_vault);

        let vault_tmp = folder.0.join(sources::temp_name(VAULT_FILE));
        fs::create_dir(&vault_tmp).unwrap();
        assert!(bind_fixture(&provider, source, "second", "Account B").is_err());
        assert!(provider.disconnect(source).is_err());
        assert!(provider.is_connected(source));
        assert!(provider.poster_admission(&old_poster).is_some());
        assert!(provider.backdrop_admission(&old_wide).is_some());
        assert_eq!(fs::read(&old_path).unwrap(), old_cache);
        assert_eq!(fs::read(&vault).unwrap(), old_vault);
        let reopened = Providers::new(Some(folder.0.clone()));
        assert_eq!(
            reopened.load_cache(source).unwrap().movies[0].name,
            "Account A"
        );
        assert_eq!(
            reopened.load_cache("xt-peer").unwrap().movies[0].name,
            "Peer"
        );
        assert_eq!(
            crate::fetch::test_support::run(reopened.artwork(&old_poster, &artwork))
                .unwrap()
                .unwrap()
                .1,
            image
        );
        assert_eq!(
            crate::fetch::test_support::run(reopened.artwork(&old_wide, &artwork))
                .unwrap()
                .unwrap()
                .1,
            image
        );
        fs::remove_dir(&vault_tmp).unwrap();

        // Same source, server, username and image URL; only password changes.
        let b = bind_fixture(&provider, source, "second", "Account B")
            .unwrap()
            .unwrap();
        assert_ne!(a, b);
        let reopened = Providers::new(Some(folder.0.clone()));
        let current = reopened.frontend_catalogue(source, reopened.load_cache(source).unwrap());
        assert_eq!(current.movies[0].name, "Account B");
        assert_ne!(current.movies[0].artwork_key, old_poster);
        assert_ne!(
            current.movies[0].backdrop_artwork_key.as_deref(),
            Some(old_wide.as_str())
        );
        assert!(reopened.poster_admission(&old_poster).is_none());
        assert!(reopened.backdrop_admission(&old_wide).is_none());
        assert!(
            crate::fetch::test_support::run(reopened.artwork(&old_poster, &artwork))
                .unwrap()
                .is_none()
        );
        assert!(
            crate::fetch::test_support::run(reopened.artwork(&old_wide, &artwork))
                .unwrap()
                .is_none()
        );
        assert_eq!(
            reopened.load_cache("xt-peer").unwrap().poster_owner,
            Some(peer)
        );
        let new_path = folder.0.join(bound_cache_name(source, &b).unwrap());
        let new_cache = fs::read(&new_path).unwrap();
        // Simulate a copied/renamed old envelope under the new pointer.
        fs::write(&new_path, old_cache).unwrap();
        let mismatched = Providers::new(Some(folder.0.clone()));
        assert!(mismatched.load_cache(source).is_none());
        assert!(mismatched.poster_admission(&old_poster).is_none());
        assert!(mismatched
            .poster_admission(&format!("{source}:movie:25"))
            .is_none());
        fs::write(&new_path, new_cache).unwrap();
        // Removal is committed before best-effort cache deletion. Make deletion
        // fail without touching any real account or using filesystem permissions.
        fs::remove_file(&new_path).unwrap();
        fs::create_dir(&new_path).unwrap();
        reopened.disconnect(source).unwrap();
        assert!(new_path.is_dir());
        let final_owner = Providers::new(Some(folder.0.clone()));
        assert!(!final_owner.is_connected(source));
        assert!(final_owner.load_cache(source).is_none());
        assert!(final_owner.is_connected("xt-peer"));
    }

    #[test]
    fn unbound_legacy_catalogue_never_rebinds_and_unreadable_vault_never_overwrites_peers() {
        let folder = TempDir::new("legacy-binding");
        let source = "xt-legacy";
        let mut original = HashMap::new();
        original.insert(source.to_owned(), fixture_login("legacy"));
        save_credentials_vault(folder.path(), &original).unwrap();
        let legacy_file = folder.0.join(format!("xtream-{source}.json"));
        fs::write(
            &legacy_file,
            serde_json::to_vec(&bound_fixture(source, "Unbound legacy")).unwrap(),
        )
        .unwrap();
        let provider = Providers::new(Some(folder.0.clone()));
        assert!(provider.is_connected(source));
        assert!(provider.load_cache(source).is_none());
        assert!(provider
            .poster_admission(&format!("{source}:movie:25"))
            .is_none());
        let (_, admission) = provider.admitted_owner(source, "missing").unwrap();
        let binding = provider
            .publish_catalogue(
                source,
                &admission,
                None,
                &bound_fixture(source, "Fresh receipt"),
            )
            .unwrap()
            .unwrap();
        let reopened = Providers::new(Some(folder.0.clone()));
        let admitted = reopened.frontend_catalogue(source, reopened.load_cache(source).unwrap());
        let old_key = admitted.movies[0].artwork_key.clone();
        let old_wide = admitted.movies[0].backdrop_artwork_key.clone().unwrap();
        assert!(reopened.poster_admission(&old_key).is_some());
        assert!(reopened.backdrop_admission(&old_wide).is_some());
        assert_eq!(admitted.movies[0].name, "Fresh receipt");
        assert_eq!(
            reopened.load_cache(source).unwrap().poster_owner,
            Some(binding)
        );

        let vault_path = folder.0.join(VAULT_FILE);
        let original_vault = fs::read(&vault_path).unwrap();
        let salt_path = folder.0.join(SALT_FILE);
        let original_salt = fs::read(&salt_path).unwrap();
        fs::remove_file(&salt_path).unwrap();
        reopened.restore_credentials();
        assert_eq!(reopened.connection_status(source), None);
        assert!(reopened.admitted_owner(source, "missing").is_err());
        assert!(reopened
            .get_stream_url(source, "movie", "25", None)
            .is_err());
        assert!(reopened.get_catchup_url(source, "25", 0, 1).is_err());
        assert!(reopened.poster_admission(&old_key).is_none());
        assert!(reopened.backdrop_admission(&old_wide).is_none());
        assert!(reopened.load_cache(source).is_none());
        let unreadable = Providers::new(Some(folder.0.clone()));
        assert_eq!(unreadable.connection_status(source), None);
        assert!(!salt_path.exists());
        assert!(!unreadable.is_connected(source));
        assert!(bind_fixture(&unreadable, "xt-other", "other", "Other").is_err());
        assert!(unreadable.disconnect(source).is_err());
        assert!(!salt_path.exists());
        assert_eq!(fs::read(&vault_path).unwrap(), original_vault);
        fs::write(&salt_path, b"corrupt salt").unwrap();
        let corrupt = Providers::new(Some(folder.0.clone()));
        assert!(bind_fixture(&corrupt, "xt-other", "other", "Other").is_err());
        assert_eq!(fs::read(&salt_path).unwrap(), b"corrupt salt");
        assert_eq!(fs::read(&vault_path).unwrap(), original_vault);
        fs::write(&salt_path, original_salt).unwrap();
        let restored = Providers::new(Some(folder.0.clone()));
        assert_eq!(
            restored.load_cache(source).unwrap().movies[0].name,
            "Fresh receipt"
        );
    }

    #[test]
    fn catalogue_sections_require_confirmed_arrays_not_fabricated_empty() {
        use CatalogueSection::*;
        for section in [Categories, Live, Movies, Series] {
            assert_eq!(
                confirmed_catalogue_array(Ok(serde_json::json!([])), section).unwrap(),
                serde_json::json!([])
            );
            assert!(confirmed_catalogue_array(
                Ok(serde_json::json!({"error":"not enumerated"})),
                section
            )
            .is_err());
            assert!(confirmed_catalogue_array(
                Err(IngestError::new(ErrorCode::Network, "authored refusal")),
                section
            )
            .is_err());
            assert!(confirmed_catalogue_array(
                Ok(Value::Array(vec![Value::Null; MAX_ITEMS + 1])),
                section
            )
            .is_err());
            assert!(confirmed_catalogue_array(Ok(serde_json::json!([null])), section).is_err());
            let valid = match section {
                Categories => {
                    serde_json::json!({"category_id":"1","category_name":"Category","parent_id":null})
                }
                Live | Movies => {
                    serde_json::json!({"stream_id":1,"name":"Title","stream_icon":"not checked optional"})
                }
                Series => serde_json::json!({"series_id":"1","name":"Series","backdrop_path":null}),
            };
            assert!(
                confirmed_catalogue_array(Ok(serde_json::json!([valid.clone()])), section).is_ok()
            );
            assert!(confirmed_catalogue_array(
                Ok(serde_json::json!([valid, {"name":"missing id"}])),
                section
            )
            .is_err());
        }
        assert!(confirmed_catalogue_array(
            Ok(serde_json::json!([{"stream_id":"1","name":" "}])),
            Live
        )
        .is_err());
        assert!(confirmed_catalogue_array(
            Ok(serde_json::json!([{"stream_id":"1","name":"Movie"}])),
            Series
        )
        .is_err());
        assert!(confirmed_catalogue_array(
            Ok(serde_json::json!([{"category_id":"bad/id","category_name":"Category"}])),
            Categories
        )
        .is_err());
    }

    #[test]
    fn refused_enumeration_reports_authenticated_but_not_verified_capabilities() {
        let user = parse_user_info(Some(&serde_json::json!({"username":"fixture","auth":1})));
        let report = connection_report_after_auth(
            user.clone(),
            None,
            Err(IngestError::new(ErrorCode::Network, "authored refusal")),
        );
        assert!(!report.success);
        assert_eq!(report.user_info, user);
        assert!(report.capabilities.is_none());
        assert!(report.message.contains("credentials verified"));
        assert!(report.message.contains("could not be verified"));
        let missing = connection_report_after_auth(user.clone(), None, Ok(None));
        assert!(!missing.success);
        assert!(missing.capabilities.is_none());
        let capabilities = ProviderCapabilities {
            has_live: false,
            has_vod: false,
            has_series: false,
            has_epg: false,
            has_catchup: false,
            live_count: 0,
            vod_count: 0,
            series_count: 0,
            live_categories_count: 0,
            vod_categories_count: 0,
            series_categories_count: 0,
        };
        let confirmed = connection_report_after_auth(user, None, Ok(Some(capabilities.clone())));
        assert!(confirmed.success);
        assert_eq!(confirmed.capabilities, Some(capabilities));
        assert!(confirmed.message.contains("Playback is not tested"));
    }

    #[test]
    fn credentials_vault_encryption_roundtrip() {
        let temp = TempDir::new("xtream-vault-test");
        let _providers = Providers::new(Some(temp.path().to_path_buf()));

        let mut map = HashMap::new();
        map.insert(
            "xt-secure-1".to_string(),
            Credentials {
                catalogue_binding: None,
                server: Url::parse("https://provider.example:8080/").unwrap(),
                username: "alice_vault".to_string(),
                password: "secret_password_123".to_string(),
            },
        );

        save_credentials_vault(temp.path(), &map).unwrap();

        let vault_file = temp.path().join(VAULT_FILE);
        let salt_file = temp.path().join(SALT_FILE);
        assert!(vault_file.exists());
        assert!(salt_file.exists());

        // Ensure plaintext credentials never appear in the stored vault file
        let raw_vault = fs::read_to_string(&vault_file).unwrap();
        assert!(!raw_vault.contains("alice_vault"));
        assert!(!raw_vault.contains("secret_password_123"));

        // New Providers instance simulates application restart
        let restored_providers = Providers::new(Some(temp.path().to_path_buf()));
        assert!(restored_providers.is_connected("xt-secure-1"));
        assert!(!restored_providers.is_connected("xt-unknown"));

        let stream_url = restored_providers
            .get_stream_url("xt-secure-1", "movie", "5005", Some("m3u8"))
            .unwrap();
        assert_eq!(
            stream_url.as_str(),
            "https://provider.example:8080/movie/alice_vault/secret_password_123/5005.m3u8"
        );
    }

    #[test]
    fn credentials_vault_tamper_fails_safely() {
        let temp = TempDir::new("xtream-tamper-test");
        let mut map = HashMap::new();
        map.insert(
            "xt-tamper".to_string(),
            Credentials {
                catalogue_binding: None,
                server: Url::parse("https://tamper.example/").unwrap(),
                username: "user".to_string(),
                password: "pass".to_string(),
            },
        );
        save_credentials_vault(temp.path(), &map).unwrap();

        // Corrupt the vault file
        let vault_file = temp.path().join(VAULT_FILE);
        fs::write(&vault_file, b"corrupted payload").unwrap();

        assert!(load_credentials_vault(temp.path()).is_err());
    }

    #[test]
    fn credentials_vault_removal_on_disconnect() {
        let temp = TempDir::new("xtream-disconnect-test");
        let providers = Providers::new(Some(temp.path().to_path_buf()));
        providers.connected.lock().unwrap().insert(
            "xt-removable".to_string(),
            Credentials {
                catalogue_binding: None,
                server: Url::parse("https://remove.example/").unwrap(),
                username: "u".to_string(),
                password: "p".to_string(),
            },
        );
        let current_map = providers.connected.lock().unwrap().credentials.clone();
        save_credentials_vault(temp.path(), &current_map).unwrap();
        assert!(providers.is_connected("xt-removable"));

        providers.disconnect("xt-removable").unwrap();
        assert!(!providers.is_connected("xt-removable"));

        // Verify across restart
        let restart_providers = Providers::new(Some(temp.path().to_path_buf()));
        assert!(!restart_providers.is_connected("xt-removable"));
    }

    #[test]
    fn xtream_catchup_url_generation() {
        let temp = TempDir::new("xtream-catchup-test");
        let providers = Providers::new(Some(temp.path().to_path_buf()));
        providers.connected.lock().unwrap().insert(
            "xt-catchup".to_string(),
            Credentials {
                catalogue_binding: None,
                server: Url::parse("https://provider.example:8080/").unwrap(),
                username: "alice".to_string(),
                password: "secret".to_string(),
            },
        );

        // Test time formatting for fixed timestamp (1731636000 is 2024-11-15 02:00:00 UTC)
        let formatted = format_xtream_catchup_time(1731636000);
        assert_eq!(formatted, "2024-11-15:02-00");

        let catchup_url = providers
            .get_catchup_url("xt-catchup", "1001", 1731636000, 60)
            .unwrap();
        assert_eq!(
            catchup_url.as_str(),
            "https://provider.example:8080/timeshift/alice/secret/60/2024-11-15:02-00/1001.m3u8"
        );
    }
}
