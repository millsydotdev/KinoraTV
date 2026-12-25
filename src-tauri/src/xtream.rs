use std::collections::HashMap;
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

fn vault_salt(dir: &std::path::Path, allow_create: bool) -> Result<[u8; 32], IngestError> {
    let salt_path = dir.join(SALT_FILE);
    match fs::read(&salt_path) {
        Ok(existing) => return existing.try_into().map_err(|_| vault_unavailable()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && allow_create => {}
        Err(_) => return Err(vault_unavailable()),
    }
    // Only initialize a genuinely new vault; a missing salt beside an
    // existing vault is corruption, not permission to replace its key.
    match fs::symlink_metadata(dir.join(VAULT_FILE)) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        _ => return Err(vault_unavailable()),
    }
    let mut salt = [0u8; 32];
    rand_bytes(&mut salt).map_err(|_| vault_unavailable())?;
    sources::write_atomically(dir, SALT_FILE, &salt).map_err(|_| vault_unavailable())?;
    Ok(salt)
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

fn save_credentials_vault(
    dir: &std::path::Path,
    creds_map: &HashMap<String, Credentials>,
) -> Result<(), IngestError> {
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

    let key = derive_vault_key(dir, true)?;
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

    let record_bytes = serde_json::to_vec(&record)
        .map_err(|_| IngestError::new(ErrorCode::NotCatalogue, "Serialization error"))?;

    sources::write_atomically(dir, VAULT_FILE, &record_bytes)
        .map_err(|_| IngestError::new(ErrorCode::Network, "Could not write credentials vault."))
}

fn load_credentials_vault(
    dir: &std::path::Path,
) -> Result<HashMap<String, Credentials>, IngestError> {
    let vault_path = dir.join(VAULT_FILE);
    let data = match fs::read(&vault_path) {
        Ok(data) => data,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            // A dangling symlink or inaccessible target is not a new vault.
            return match fs::symlink_metadata(&vault_path) {
                Err(meta) if meta.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
                _ => Err(vault_unavailable()),
            };
        }
        Err(_) => return Err(vault_unavailable()),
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
    Ok(result)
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

fn valid_source_id(source_id: &str) -> bool {
    source_id.starts_with("xt-")
        && source_id.len() > 3
        && source_id.len() <= 48
        && source_id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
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

// All source ownership transitions and artwork publication occur while this
// lock is held. An opaque generation changes even when credentials don't.
#[derive(Default)]
struct SourceOwners {
    credentials: HashMap<String, Credentials>,
    vault_known: bool,
    generations: HashMap<String, Arc<()>>,
    poster_scopes: HashMap<String, [u8; 16]>,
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
    }
}

#[derive(Clone)]
pub struct Providers {
    dir: Option<PathBuf>,
    connected: Arc<Mutex<SourceOwners>>,
    artwork: Arc<Mutex<HashMap<String, Url>>>,
    backdrops: Arc<Mutex<HashMap<String, Url>>>,
}

// Native-only receipt for an exact typed artwork revision. Never serialized.
pub(crate) struct OwnedArtworkReceipt {
    key: String,
    address: String,
    generation: Arc<()>,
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
            artwork: Arc::default(),
            backdrops: Arc::default(),
        }
    }

    pub fn connection_status(&self, source_id: &str) -> Option<bool> {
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

    fn publish_catalogue(
        &self,
        source_id: &str,
        generation: &Arc<()>,
        credentials: Option<Credentials>,
        catalogue: &Catalogue,
    ) -> Result<Option<[u8; 16]>, IngestError> {
        let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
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
                    if let Some(name) = bound_cache_name(source_id, &binding) {
                        let _ = fs::remove_file(dir.join(name));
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
        self.install_posters(source_id, catalogue);
        let scope = owners.poster_scope(source_id);
        self.replace_backdrops(source_id, catalogue, scope.as_ref());
        Ok(scope)
    }

    fn checked_credentials(
        &self,
        source_id: &str,
        message: &'static str,
    ) -> Result<Credentials, IngestError> {
        let owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
        if !owners.vault_known {
            return Err(vault_unavailable());
        }
        owners
            .get(source_id)
            .cloned()
            .ok_or_else(|| IngestError::new(ErrorCode::Network, message))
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
        let scope = captured_scope
            .filter(|scope| connected && owners.poster_scopes.get(source_id) == Some(scope));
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
        Some(OwnedArtworkReceipt {
            key: key.to_owned(),
            address,
            generation,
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
            Some(run())
        } else if let Some((base, _)) = receipt.key.split_once(":poster:") {
            let map = self.artwork.lock().unwrap_or_else(|p| p.into_inner());
            let address = map.get(&receipt.key).or_else(|| map.get(base))?.as_str();
            if address != receipt.address || poster_handle(base, scope, address) != receipt.key {
                return None;
            }
            Some(run())
        } else {
            None
        }
    }

    pub(crate) fn owned_artwork_receipt_current(&self, receipt: &OwnedArtworkReceipt) -> bool {
        self.owned_artwork_receipt(&receipt.key)
            .is_some_and(|current| {
                current.address == receipt.address
                    && Arc::ptr_eq(&current.generation, &receipt.generation)
            })
    }

    #[cfg(test)]
    fn backdrop_address(&self, key: &str) -> Option<String> {
        self.backdrop_admission(key).map(|(address, _)| address)
    }

    pub fn load_cache(&self, source_id: &str) -> Option<Catalogue> {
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
        owners.advance(source_id);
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
    (!id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
    .then_some(id)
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
    pub async fn connect(
        &self,
        source_id: &str,
        server: &str,
        username: &str,
        password: &str,
    ) -> Result<Catalogue, IngestError> {
        if !valid_source_id(source_id) || !valid_login(username, password) {
            return Err(invalid(
                "Enter a valid provider address, username and password.",
            ));
        }
        let credentials = Credentials {
            catalogue_binding: None,
            server: checked_server(server)?,
            username: username.to_owned(),
            password: password.to_owned(),
        };
        let generation = {
            let mut owners = self.connected.lock().unwrap_or_else(|p| p.into_inner());
            if !owners.vault_known {
                return Err(vault_unavailable());
            }
            owners.generation(source_id)
        };
        let auth = self.request(&credentials, None).await?;
        let authenticated = auth
            .get("user_info")
            .and_then(|v| v.get("auth"))
            .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()))
            == Some(1);
        if !authenticated {
            return Err(IngestError::new(
                ErrorCode::Network,
                "The provider did not accept this login.",
            ));
        }
        let mut catalogue = self.catalogue_for(source_id, &credentials).await?;
        catalogue.poster_owner =
            self.publish_catalogue(source_id, &generation, Some(credentials), &catalogue)?;
        Ok(catalogue)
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

        let user_info = parse_user_info(auth_val.get("user_info"));
        let server_info = parse_server_info(auth_val.get("server_info"));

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
        let (credentials, generation) = self.admitted_owner(
            source_id,
            "Reconnect to this provider before refreshing its channels and catalogue.",
        )?;
        let mut catalogue = self.catalogue_for(source_id, &credentials).await?;
        catalogue.poster_owner =
            self.publish_catalogue(source_id, &generation, None, &catalogue)?;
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

    pub fn get_stream_url(
        &self,
        source_id: &str,
        stream_type: &str,
        item_id: &str,
        extension: Option<&str>,
    ) -> Result<Url, IngestError> {
        let creds = self.checked_credentials(
            source_id,
            "Provider is not connected. Reconnect before playing.",
        )?;

        if !["live", "movie", "series"].contains(&stream_type) {
            return Err(invalid("Unsupported stream type."));
        }
        if item_id.is_empty()
            || item_id.len() > 128
            || !item_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(invalid("Invalid stream identifier."));
        }

        let ext = match extension {
            Some(e)
                if !e.is_empty()
                    && e.len() <= 12
                    && e.chars().all(|c| c.is_ascii_alphanumeric()) =>
            {
                e
            }
            _ => {
                if stream_type == "live" {
                    "m3u8"
                } else {
                    "mp4"
                }
            }
        };

        let path = format!(
            "{}/{}/{}/{}.{}",
            stream_type, creds.username, creds.password, item_id, ext
        );
        let mut url = creds.server.clone();
        url.set_path(&format!("{}{}", url.path(), path));
        Ok(url)
    }

    pub fn get_catchup_url(
        &self,
        source_id: &str,
        stream_id: &str,
        start_timestamp: i64,
        duration_mins: u32,
    ) -> Result<Url, IngestError> {
        let creds = self.checked_credentials(
            source_id,
            "Provider is not connected. Reconnect before playing.",
        )?;

        if stream_id.is_empty()
            || stream_id.len() > 128
            || !stream_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(invalid("Invalid stream identifier."));
        }

        if !(1..=1440).contains(&duration_mins) {
            return Err(invalid("Duration must be between 1 minute and 24 hours."));
        }

        let time_str = format_xtream_catchup_time(start_timestamp);
        let path = format!(
            "timeshift/{}/{}/{}/{}/{}.m3u8",
            creds.username, creds.password, duration_mins, time_str, stream_id
        );
        let mut url = creds.server.clone();
        let base_path = url.path().trim_end_matches('/');
        let full_path = if base_path.is_empty() {
            format!("/{}", path)
        } else {
            format!("{}/{}", base_path, path)
        };
        url.set_path(&full_path);
        Ok(url)
    }

    pub async fn vod_details(
        &self,
        source_id: &str,
        vod_id: &str,
    ) -> Result<MovieDetails, IngestError> {
        if id(&Value::String(vod_id.to_string())).is_none() {
            return Err(invalid("That movie identifier is not valid."));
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
        if !owners.is_current(source_id, &generation) || !owners.contains_key(source_id) {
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
            stream_icon,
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
        if !owners.is_current(source_id, &generation) {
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
        if !owners.is_current(source_id, &generation) || !owners.contains_key(source_id) {
            return Err(source_changed());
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
        Ok(SeriesDetails {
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
        // Legacy logical poster callers resolve once to an exact current
        // typed handle; retries below never allow a legacy alias.
        let receipt = if key.contains(":backdrop:") {
            self.owned_artwork_receipt(key)
        } else {
            self.poster_admission(key)
                .map(|(key, address, generation)| OwnedArtworkReceipt {
                    key,
                    address,
                    generation,
                })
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
    /// aliases continue to use artwork(); never issue a retry receipt for them.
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

    pub fn disconnect(&self, source_id: &str) -> Result<(), IngestError> {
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
                save_credentials_vault(dir, &candidate_map)?;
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
