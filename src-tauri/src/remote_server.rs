// remote_server.rs - Wireless LAN mobile remote control and platform server for Kinora.
// Serves touch-optimized web interface to phones and tablets on the local network.
// Manages persistent trusted devices, capability-based security, and AI agent interfaces.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

use openssl::{
    hash::MessageDigest,
    pkey::PKey,
    rsa::Rsa,
    ssl::{Ssl, SslAcceptor, SslMethod},
    x509::{
        extension::{BasicConstraints, SubjectAlternativeName},
        X509NameBuilder, X509,
    },
};
use serde::{Deserialize, Serialize};
#[cfg(any(test, feature = "syncplay-room-membership"))]
use std::collections::VecDeque;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot, watch, Mutex, OwnedRwLockReadGuard, RwLock};

#[path = "remote_mcp.rs"]
mod mcp;

pub const DEFAULT_REMOTE_PORT: u16 = 5198;
pub const DEFAULT_DISCOVERY_PORT: u16 = 5197;
const MAX_REQUEST_SIZE: usize = 128 * 1024;
const MAX_REQUEST_HEADERS: usize = 16 * 1024;
const MAX_SSE_QUEUE: usize = 32;
const MAX_ACTIVE_CONNECTIONS: usize = if cfg!(test) { 4 } else { 64 };
const TLS_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(5);
const REMOTE_REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const REMOTE_RESPONSE_WRITE_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_FAILED_ATTEMPTS: u32 = 5;
const LOCKOUT_DURATION_SECS: u64 = 30;
const CLIENT_SYNC_OWNER_LOCKOUT_SECS: u64 = 300;
const MAX_AUDIT_LOG_ITEMS: usize = 100;
const MAX_CLIENT_SYNC_SCOPE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_CLIENT_SYNC_PROFILE_BYTES: usize = 2 * 1024 * 1024;
#[cfg(any(test, feature = "syncplay-room-membership"))]
const MAX_SYNCPLAY_ROOMS: usize = 64;
#[cfg(any(test, feature = "syncplay-room-membership"))]
const MAX_SYNCPLAY_ROOMS_PER_PROFILE: usize = 8;
#[cfg(any(test, feature = "syncplay-room-membership"))]
const MAX_SYNCPLAY_ROOM_MEMBERS: usize = 8;
#[cfg(any(test, feature = "syncplay-room-membership"))]
const MAX_SYNCPLAY_ROOM_ID_BYTES: usize = 64;
#[cfg(any(test, feature = "syncplay-room-membership"))]
const MAX_SYNCPLAY_COMMAND_IDS: usize = 128;
#[cfg(any(test, feature = "syncplay-room-membership"))]
const MAX_SYNCPLAY_SEEK_MS: u64 = 604_800_000;
#[cfg(any(test, feature = "syncplay-room-membership"))]
const SYNCPLAY_CLOSED_ROOM_TTL: Duration = Duration::from_secs(30);
const API_RATE_LIMIT_WINDOW_SECS: u64 = 10;
const API_RATE_LIMIT_MAX_REQUESTS: u32 = 240;
const MAX_RATE_LIMIT_ENTRIES: usize = 256;
pub const SERVER_API_VERSION: &str = "1.0";
pub const MIN_COMPATIBLE_CLIENT_VERSION: &str = "0.6.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlatformMode {
    #[default]
    Standalone,
    Server,
    Client,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceType {
    Phone,
    Tablet,
    Tv,
    #[default]
    RemoteWeb,
    AiAgent,
    DesktopClient,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceCapability {
    RemoteControl,
    PlaybackControl,
    InputText,
    MediaBrowse,
    MediaCast,
    AiAgent,
    ClientSync,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustedDevice {
    pub id: String,
    pub name: String,
    pub device_type: DeviceType,
    pub capabilities: Vec<DeviceCapability>,
    pub auth_token: String,
    pub paired_at: u64,
    pub last_seen_at: u64,
    pub ip_address: Option<String>,
    pub user_agent: Option<String>,
    pub revoked: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustedDeviceSummary {
    pub id: String,
    pub name: String,
    pub device_type: DeviceType,
    pub capabilities: Vec<DeviceCapability>,
    pub paired_at: u64,
    pub last_seen_at: u64,
    pub ip_address: Option<String>,
    pub user_agent: Option<String>,
    pub revoked: bool,
}

impl From<&TrustedDevice> for TrustedDeviceSummary {
    fn from(device: &TrustedDevice) -> Self {
        Self {
            id: device.id.clone(),
            name: device.name.clone(),
            device_type: device.device_type.clone(),
            capabilities: device.capabilities.clone(),
            paired_at: device.paired_at,
            last_seen_at: device.last_seen_at,
            ip_address: device.ip_address.clone(),
            user_agent: device.user_agent.clone(),
            revoked: device.revoked,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditedAction {
    pub id: String,
    pub timestamp: u64,
    pub device_id: String,
    pub device_name: String,
    pub capability: String,
    pub action: String,
    pub details: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePlaybackState {
    pub title: String,
    pub subtitle: Option<String>,
    pub is_playing: bool,
    pub volume: f32,
    pub is_muted: bool,
    pub duration_sec: f64,
    pub position_sec: f64,
    #[serde(default)]
    pub is_live: bool,
    pub channel_name: Option<String>,
    pub channel_number: Option<u32>,
}

impl RemotePlaybackState {
    const IDLE_TITLE: &'static str = "Kinora TV";

    fn has_active_media(&self) -> bool {
        self.is_playing
            || self.is_live
            || self.channel_name.is_some()
            || self.channel_number.is_some()
            || self.duration_sec > 0.0
            || (!self.title.trim().is_empty() && self.title != Self::IDLE_TITLE)
    }
}

impl Default for RemotePlaybackState {
    fn default() -> Self {
        Self {
            title: Self::IDLE_TITLE.to_string(),
            subtitle: None,
            is_playing: false,
            volume: 0.8,
            is_muted: false,
            duration_sec: 0.0,
            position_sec: 0.0,
            is_live: false,
            channel_name: None,
            channel_number: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteChannelSummary {
    pub id: String,
    pub name: String,
    pub number: Option<u32>,
    pub group: Option<String>,
    pub logo: Option<String>,
    pub current_programme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
}

/// Renderer-to-native publication only. Public paired channel summaries and
/// stream address sanitization remain unchanged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RemoteChannelOwnerKind {
    Playlist,
    Xtream,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoteChannelOwner {
    pub id: String,
    pub kind: RemoteChannelOwnerKind,
    pub pending: bool,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RemoteBroadcastRole {
    Channel,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoteOwnedChannel {
    pub owner_id: String,
    pub member_id: String,
    pub role: RemoteBroadcastRole,
    pub channel: RemoteChannelSummary,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteChannelPublicationReceipt {
    pub published: usize,
    pub retained_pending: usize,
    pub omitted_ready: usize,
    pub retired_legacy_unowned: usize,
}

struct RemoteChannelOwnership {
    atomic_sources: bool,
    by_member: HashMap<String, String>,
    pending: HashSet<String>,
}

const MAX_REMOTE_CHANNELS: usize = 300;
const MAX_REMOTE_CHANNEL_OWNERS: usize = 200;

fn remote_channel_owner_id_valid(owner: &RemoteChannelOwner) -> bool {
    let prefix = match owner.kind {
        RemoteChannelOwnerKind::Playlist => "pl-",
        RemoteChannelOwnerKind::Xtream => "xt-",
    };
    owner.id.len() <= 48
        && owner.id.strip_prefix(prefix).is_some_and(|tail| {
            !tail.is_empty()
                && tail
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        && (!owner.pending || owner.kind == RemoteChannelOwnerKind::Xtream)
}

fn remote_owned_channel_valid(row: &RemoteOwnedChannel, owner: &RemoteChannelOwner) -> bool {
    // Exact explicitly declared owner/member identity, not an ownership
    // inference from an arbitrary id prefix. This equality additionally
    // prevents a row from using another declared owner's member id.
    let Some(member) = row.member_id.strip_prefix(&format!("{}~", owner.id)) else {
        return false;
    };
    if owner.pending
        || !matches!(row.role, RemoteBroadcastRole::Channel)
        || row.channel.id != row.member_id
        || member.is_empty()
        || row.member_id.len() > 4096
        || row.member_id.chars().any(char::is_control)
        || row.channel.name.trim().is_empty()
        || row.channel.name.len() > 1024
    {
        return false;
    }
    match owner.kind {
        RemoteChannelOwnerKind::Xtream => {
            member
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                && row.channel.stream_url.as_deref().is_some_and(|raw| {
                    crate::xtream_ref::parse_owned_stream_ref(raw).is_some_and(|reference| {
                        reference.source_id == owner.id
                            && reference.role == "live"
                            && reference.item_id == member
                            && reference.extension.is_none()
                    })
                })
        }
        RemoteChannelOwnerKind::Playlist => {
            // Proprietary provider roles cannot be smuggled through a playlist
            // member. Stalker is local-only until an exact paired owner resolver exists.
            // Cold metadata may have no address.
            row.channel.stream_url.as_ref().is_none_or(|url| {
                let lower = url.to_ascii_lowercase();
                url.len() <= 4096
                    && !url.chars().any(char::is_control)
                    && ![
                        "xtream:",
                        "stalker:",
                        "stalker-vod:",
                        "stalker-catchup:",
                        "stalker-owned:",
                        "stalker-owned-catchup:",
                    ]
                    .iter()
                    .any(|scheme| lower.starts_with(*scheme))
            })
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSourceSummary {
    pub id: String,
    pub label: String,
    pub origin: String,
    pub channel_count: usize,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLibrarySummary {
    pub favourites: Vec<String>,
    pub watchlist: Vec<String>,
    pub watch_progress: Vec<RemoteWatchProgressItem>,
}

fn remote_library_has_data(library: &RemoteLibrarySummary) -> bool {
    !library.favourites.is_empty()
        || !library.watchlist.is_empty()
        || !library.watch_progress.is_empty()
}

/// Server-owned ClientSync scope. `profile_id` is assigned only through the
/// local owner approval API; request bodies never create or select a scope.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ClientSyncPrincipal {
    profile_id: String,
    profile_created_at: u64,
    epoch: u64,
    /// Cryptographically random for each server process. Numeric epochs alone
    /// can repeat after restoring an older otherwise-valid registry file.
    binding_generation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct HostProfileIdentity {
    id: String,
    created_at: u64,
}

/// Current household profile identities submitted through local owner IPC.
/// The list becomes native authority only after bootstrap or a matching native
/// owner PIN; it is never accepted from the paired network API.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClientSyncHostProfile {
    pub id: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientSyncProfileAuthorityStatus {
    pub available: bool,
    pub configured: bool,
    pub generation: Option<u64>,
    pub profiles: Vec<ClientSyncHostProfile>,
    pub legacy_library_available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientSyncDeviceProfileBinding {
    pub device_id: String,
    pub profile_id: String,
    pub profile_created_at: u64,
    pub epoch: u64,
}

fn client_sync_profile_storage_key(profile_id: &str, profile_created_at: u64) -> String {
    format!("{}:{profile_id}:{profile_created_at}", profile_id.len())
}

fn valid_client_sync_binding_generation(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Independently persisted profile data for explicitly enrolled ClientSync
/// devices. The legacy singleton library is intentionally not copied here.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClientSyncScopeRegistry {
    #[serde(default = "current_client_sync_scope_schema")]
    schema_version: u8,
    /// Native-owned first-owner PIN verifier. Never accept this field from a
    /// paired ClientSync request; only the local bootstrap/owner IPC writes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    owner_pin: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    legacy_migrated_to: Option<String>,
    next_epoch: u64,
    host_profile_generation: Option<u64>,
    host_profiles: Vec<HostProfileIdentity>,
    principals: HashMap<String, ClientSyncPrincipal>,
    libraries: HashMap<String, RemoteLibrarySummary>,
}

fn current_client_sync_scope_schema() -> u8 {
    1
}

impl Default for ClientSyncScopeRegistry {
    fn default() -> Self {
        Self {
            schema_version: current_client_sync_scope_schema(),
            owner_pin: None,
            legacy_migrated_to: None,
            next_epoch: 0,
            host_profile_generation: None,
            host_profiles: Vec::new(),
            principals: HashMap::new(),
            libraries: HashMap::new(),
        }
    }
}

impl ClientSyncScopeRegistry {
    fn publish_host_profiles(
        &mut self,
        generation: u64,
        profiles: Vec<HostProfileIdentity>,
    ) -> Result<(), &'static str> {
        if profiles.iter().any(|profile| {
            profile.id.is_empty()
                || profile.id.len() > 80
                || !profile
                    .id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        }) {
            return Err("invalid_profile_registry");
        }
        let mut ids = HashSet::new();
        if profiles
            .iter()
            .any(|profile| !ids.insert(profile.id.as_str()))
        {
            return Err("duplicate_profile_id");
        }
        match self.host_profile_generation {
            Some(current) if generation < current => return Err("stale_profile_registry"),
            Some(current) if generation == current && profiles != self.host_profiles => {
                return Err("conflicting_profile_registry")
            }
            Some(current) if generation == current => return Ok(()),
            _ => {}
        }
        self.host_profile_generation = Some(generation);
        self.host_profiles = profiles;
        Ok(())
    }

    fn bind_owner_approved(
        &mut self,
        device_id: &str,
        profile_id: &str,
        profile_created_at: u64,
        profile_generation: u64,
        expected_epoch: Option<u64>,
        binding_generation: &str,
    ) -> Result<ClientSyncPrincipal, &'static str> {
        let profile_id = profile_id.trim();
        if device_id.trim().is_empty()
            || profile_id.is_empty()
            || profile_id.len() > 128
            || profile_id.chars().any(char::is_control)
        {
            return Err("invalid_scope");
        }
        if !valid_client_sync_binding_generation(binding_generation) {
            return Err("invalid_scope_generation");
        }
        if self.host_profile_generation != Some(profile_generation)
            || !self
                .host_profiles
                .iter()
                .any(|profile| profile.id == profile_id && profile.created_at == profile_created_at)
        {
            return Err("profile_unavailable");
        }
        let current = self.principals.get(device_id);
        if current.map(|principal| principal.epoch) != expected_epoch {
            return Err("stale_scope");
        }
        self.next_epoch = self.next_epoch.checked_add(1).ok_or("epoch_exhausted")?;
        let principal = ClientSyncPrincipal {
            profile_id: profile_id.to_string(),
            profile_created_at,
            epoch: self.next_epoch,
            binding_generation: binding_generation.to_ascii_lowercase(),
        };
        self.libraries
            .entry(client_sync_profile_storage_key(
                profile_id,
                profile_created_at,
            ))
            .or_default();
        self.principals
            .insert(device_id.to_string(), principal.clone());
        Ok(principal)
    }

    fn principal_for_device(&self, authenticated_device_id: &str) -> Option<&ClientSyncPrincipal> {
        self.principals.get(authenticated_device_id)
    }

    fn library_for_device(
        &self,
        authenticated_device_id: &str,
        expected: &ClientSyncPrincipal,
    ) -> Option<&RemoteLibrarySummary> {
        let principal = self.principal_for_device(authenticated_device_id)?;
        if principal != expected
            || !self.host_profiles.iter().any(|profile| {
                profile.id == principal.profile_id
                    && profile.created_at == principal.profile_created_at
            })
        {
            return None;
        }
        self.libraries.get(&client_sync_profile_storage_key(
            &principal.profile_id,
            principal.profile_created_at,
        ))
    }

    fn event_scope_is_current(&self, authenticated_device_id: &str, epoch: u64) -> bool {
        self.principal_for_device(authenticated_device_id)
            .is_some_and(|principal| {
                principal.epoch == epoch
                    && self.host_profiles.iter().any(|profile| {
                        profile.id == principal.profile_id
                            && profile.created_at == principal.profile_created_at
                    })
            })
    }

    fn replace_library_for_device(
        &mut self,
        authenticated_device_id: &str,
        expected: &ClientSyncPrincipal,
        library: RemoteLibrarySummary,
    ) -> Result<(), &'static str> {
        let principal = self
            .principal_for_device(authenticated_device_id)
            .ok_or("unbound")?;
        if principal != expected {
            return Err("stale_scope");
        }
        if !self.host_profiles.iter().any(|profile| {
            profile.id == principal.profile_id && profile.created_at == principal.profile_created_at
        }) {
            return Err("profile_retired");
        }
        self.libraries.insert(
            client_sync_profile_storage_key(&principal.profile_id, principal.profile_created_at),
            library,
        );
        Ok(())
    }
}

/// Server-owned, profile-scoped room state. Room event delivery is separately
/// fenced at SSE enqueue and write; the feature remains off by default until
/// native client integration and runtime qualification are complete.
#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone)]
struct SyncPlayRoom {
    generation: u64,
    next_sequence: u64,
    profile_id: String,
    profile_created_at: u64,
    host_device_id: String,
    host_principal: ClientSyncPrincipal,
    members: HashMap<String, ClientSyncPrincipal>,
    closed_at: Option<Instant>,
    command_receipts: HashMap<String, (u64, SyncPlayPlaybackCommand)>,
    command_order: VecDeque<String>,
    retired_through_sequence: u64,
    media: Option<SyncPlayMedia>,
}

// The host selects one opaque edition digest for the lifetime of a media
// room. The server owns the desired position, never the peer's decoder state.
#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone)]
struct SyncPlayMedia {
    id: String,
    origin: Instant,
    anchor_ms: u64,
    position_ms: u64,
    playing: bool,
    last_command: Option<(u64, String)>,
    acknowledgements: HashMap<String, SyncPlayDecoderAck>,
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncPlayDecoderAck {
    room_id: String,
    generation: u64,
    media_id: String,
    device_id: String,
    command_id: String,
    sequence: u64,
    position_ms: u64,
    playing: bool,
    applied: bool,
    sampled_at_ms: u64,
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
impl SyncPlayMedia {
    fn new(id: String, position_ms: u64, playing: bool) -> Self {
        Self {
            id,
            origin: Instant::now(),
            anchor_ms: 0,
            position_ms,
            playing,
            last_command: None,
            acknowledgements: HashMap::new(),
        }
    }

    fn elapsed_ms(&self, now: Instant) -> u64 {
        now.saturating_duration_since(self.origin).as_millis() as u64
    }

    fn position_at(&self, sample_ms: u64) -> u64 {
        if self.playing {
            self.position_ms
                .saturating_add(sample_ms.saturating_sub(self.anchor_ms))
                .min(MAX_SYNCPLAY_SEEK_MS)
        } else {
            self.position_ms
        }
    }

    fn sample(&self, now: Instant) -> serde_json::Value {
        let sample_ms = self.elapsed_ms(now);
        serde_json::json!({
            "mediaId": self.id,
            "sampledAtMs": sample_ms,
            "positionMs": self.position_at(sample_ms),
            "playing": self.playing,
            "commandId": self.last_command.as_ref().map(|(_, id)| id),
            "commandSequence": self.last_command.as_ref().map(|(sequence, _)| sequence)
        })
    }

    fn apply(
        &mut self,
        command: &SyncPlayPlaybackCommand,
        sequence: u64,
        command_id: &str,
        now: Instant,
    ) {
        let sample_ms = self.elapsed_ms(now);
        self.position_ms = self.position_at(sample_ms);
        self.anchor_ms = sample_ms;
        match command {
            SyncPlayPlaybackCommand::Play => self.playing = true,
            SyncPlayPlaybackCommand::Pause => self.playing = false,
            SyncPlayPlaybackCommand::Seek { position_ms } => self.position_ms = *position_ms,
        }
        self.last_command = Some((sequence, command_id.to_string()));
        self.acknowledgements.clear();
    }

    fn acknowledge(
        &mut self,
        ack: SyncPlayDecoderAck,
    ) -> Result<serde_json::Value, SyncPlayRoomError> {
        if !matches!(&self.last_command, Some((seq, id)) if *seq == ack.sequence && id == &ack.command_id)
        {
            return Err(SyncPlayRoomError::StaleSequence);
        }
        // A decoder sampled after dispatch and before receipt can be anywhere
        // on this segment. Check obvious contradictions without pretending to
        // know the one-way network delay or treating a peer report as proof.
        // Keep in sync with DRIFT_TOLERANCE_SECS in src/lib/syncPlay.ts.
        const TOLERANCE_MS: u64 = 500;
        if ack.applied
            && (ack.playing != self.playing
                || ack.position_ms < self.position_ms.saturating_sub(TOLERANCE_MS)
                || ack.position_ms > self.position_at(ack.sampled_at_ms) + TOLERANCE_MS)
        {
            return Err(SyncPlayRoomError::CommandIdConflict);
        }
        if let Some(prior) = self.acknowledgements.get(&ack.device_id) {
            // Network retries retain the original sample. Only a later
            // successful application can supersede a negative report.
            if prior.applied == ack.applied
                && prior.position_ms == ack.position_ms
                && prior.playing == ack.playing
            {
                return Ok(serde_json::json!({"ok":true, "acknowledgement":prior}));
            }
            if prior.applied || !ack.applied {
                return Err(SyncPlayRoomError::CommandIdConflict);
            }
        }
        let response = serde_json::json!({"ok":true, "acknowledgement":ack});
        self.acknowledgements.insert(ack.device_id.clone(), ack);
        Ok(response)
    }
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
impl SyncPlayRoom {
    fn permits_delivery(
        &self,
        media_id: Option<&str>,
        device_id: &str,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) -> bool {
        if self.media.as_ref().map(|media| media.id.as_str()) != media_id {
            return false;
        }
        self.media.is_none()
            || (syncplay_can_control(devices, device_id)
                && syncplay_can_control(devices, &self.host_device_id)
                && syncplay_device_principal_is_current(
                    scopes,
                    devices,
                    revoking,
                    &self.host_device_id,
                    &self.host_principal,
                ))
    }

    fn attach_media_snapshot(
        &self,
        reply: &mut serde_json::Value,
        device_id: &str,
        include_roster: bool,
    ) {
        let Some(media) = &self.media else {
            return;
        };
        reply["selfDeviceId"] = serde_json::json!(device_id);
        reply["timeline"] = media.sample(Instant::now());
        if include_roster {
            let mut ids: Vec<_> = self.members.keys().collect();
            ids.sort_unstable();
            let mut peers = Vec::new();
            let mut acknowledgements = Vec::new();
            for id in ids {
                let role = if id == &self.host_device_id {
                    "host"
                } else {
                    "member"
                };
                peers.push(serde_json::json!({"deviceId":id, "role":role}));
                if let Some(ack) = media.acknowledgements.get(id) {
                    acknowledgements.push(ack);
                }
            }
            reply["peers"] = serde_json::json!(peers);
            reply["acknowledgements"] = serde_json::json!(acknowledgements);
        }
    }
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
fn syncplay_can_control(devices: &[TrustedDevice], device_id: &str) -> bool {
    devices.iter().any(|device| {
        device.id == device_id
            && !device.revoked
            && device
                .capabilities
                .contains(&DeviceCapability::PlaybackControl)
    })
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Default)]
struct SyncPlayRoomRegistry {
    next_generation: u64,
    rooms: HashMap<String, SyncPlayRoom>,
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SyncPlayRoomError {
    Unavailable,
    StaleGeneration,
    AlreadyMember,
    NotMember,
    NotHost,
    HandoffToSelf,
    CommandIdConflict,
    StaleSequence,
    OutOfOrder,
    Capacity,
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncPlayRoomReceipt {
    room_id: String,
    generation: u64,
    sequence: u64,
    role: &'static str,
    member_count: usize,
    room_closed: bool,
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum SyncPlayPlaybackCommand {
    Play,
    Pause,
    Seek {
        #[serde(rename = "positionMs")]
        position_ms: u64,
    },
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncPlayCommandReceipt {
    room_id: String,
    generation: u64,
    sequence: u64,
    accepted: bool,
    duplicate: bool,
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncPlayRoomSnapshot {
    room_id: String,
    generation: u64,
    sequence: u64,
    role: &'static str,
    member_count: usize,
    room_closed: bool,
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
// Omitted fields select the legacy membership protocol. Explicit null is
// invalid, so malformed media requests cannot become legacy requests.
fn syncplay_present<'de, T, D>(deserializer: D) -> Result<Option<T>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
#[derive(Debug, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum SyncPlayRoomRequest {
    Capabilities {},
    Create {
        #[serde(default, deserialize_with = "syncplay_present")]
        media_id: Option<String>,
        #[serde(default, deserialize_with = "syncplay_present")]
        position_ms: Option<u64>,
        #[serde(default, deserialize_with = "syncplay_present")]
        playing: Option<bool>,
    },
    Resume {
        room_id: String,
        generation: u64,
        #[serde(default, deserialize_with = "syncplay_present")]
        media_id: Option<String>,
    },
    Join {
        room_id: String,
        generation: u64,
        #[serde(default, deserialize_with = "syncplay_present")]
        media_id: Option<String>,
    },
    Leave {
        room_id: String,
        generation: u64,
        #[serde(default, deserialize_with = "syncplay_present")]
        media_id: Option<String>,
    },
    Handoff {
        room_id: String,
        generation: u64,
        target_device_id: String,
        #[serde(default, deserialize_with = "syncplay_present")]
        media_id: Option<String>,
    },
    Command {
        room_id: String,
        generation: u64,
        command_id: String,
        sequence: u64,
        command: SyncPlayPlaybackCommand,
        #[serde(default, deserialize_with = "syncplay_present")]
        media_id: Option<String>,
    },
    Ack {
        room_id: String,
        generation: u64,
        command_id: String,
        sequence: u64,
        applied: bool,
        media_id: String,
        position_ms: u64,
        playing: bool,
    },
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
impl SyncPlayRoomRegistry {
    fn prune_stale(
        &mut self,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) {
        // Stale membership is pruned opportunistically during an authenticated room request.
        // This does not allocate a room sequence or emit a revocation event; remaining members
        // observe the refreshed count on their next authenticated resume snapshot.
        self.rooms.retain(|_, room| {
            if room
                .closed_at
                .is_some_and(|closed_at| closed_at.elapsed() >= SYNCPLAY_CLOSED_ROOM_TTL)
            {
                return false;
            }
            let requires_control = room.media.is_some();
            if (requires_control && !syncplay_can_control(devices, &room.host_device_id))
                || !syncplay_device_principal_is_current(
                    scopes,
                    devices,
                    revoking,
                    &room.host_device_id,
                    &room.host_principal,
                )
            {
                return false;
            }
            room.members.retain(|member_id, member_principal| {
                (!requires_control || syncplay_can_control(devices, member_id))
                    && syncplay_device_principal_is_current(
                        scopes,
                        devices,
                        revoking,
                        member_id,
                        member_principal,
                    )
            });
            if let Some(media) = &mut room.media {
                let members = &room.members;
                media
                    .acknowledgements
                    .retain(|id, _| members.contains_key(id));
            }
            true
        });
    }

    fn create(
        &mut self,
        room_id: String,
        media: Option<SyncPlayMedia>,
        device_id: &str,
        principal: &ClientSyncPrincipal,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) -> Result<SyncPlayRoomReceipt, SyncPlayRoomError> {
        self.prune_stale(scopes, devices, revoking);
        if !syncplay_device_principal_is_current(scopes, devices, revoking, device_id, principal) {
            return Err(SyncPlayRoomError::Unavailable);
        }
        if self.rooms.len() >= MAX_SYNCPLAY_ROOMS
            || self
                .rooms
                .values()
                .filter(|room| {
                    room.profile_id == principal.profile_id
                        && room.profile_created_at == principal.profile_created_at
                })
                .count()
                >= MAX_SYNCPLAY_ROOMS_PER_PROFILE
            || room_id.is_empty()
            || room_id.len() > MAX_SYNCPLAY_ROOM_ID_BYTES
            || !room_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            || self.rooms.contains_key(&room_id)
        {
            return Err(SyncPlayRoomError::Capacity);
        }
        let generation = self
            .next_generation
            .checked_add(1)
            .ok_or(SyncPlayRoomError::Capacity)?;
        self.next_generation = generation;
        self.rooms.insert(
            room_id.clone(),
            SyncPlayRoom {
                generation,
                next_sequence: 1,
                profile_id: principal.profile_id.clone(),
                profile_created_at: principal.profile_created_at,
                host_device_id: device_id.to_string(),
                host_principal: principal.clone(),
                members: HashMap::from([(device_id.to_string(), principal.clone())]),
                closed_at: None,
                command_receipts: HashMap::new(),
                command_order: VecDeque::new(),
                retired_through_sequence: 0,
                media,
            },
        );
        Ok(SyncPlayRoomReceipt {
            room_id,
            generation,
            sequence: 1,
            role: "host",
            member_count: 1,
            room_closed: false,
        })
    }

    fn resume(
        &mut self,
        room_id: &str,
        generation: u64,
        device_id: &str,
        principal: &ClientSyncPrincipal,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) -> Result<SyncPlayRoomSnapshot, SyncPlayRoomError> {
        self.prune_stale(scopes, devices, revoking);
        let Some(room) = self.rooms.get(room_id) else {
            return Err(SyncPlayRoomError::Unavailable);
        };
        if room.generation != generation {
            return Err(SyncPlayRoomError::StaleGeneration);
        }
        if room.closed_at.is_some()
            || room.profile_id != principal.profile_id
            || room.profile_created_at != principal.profile_created_at
            || !syncplay_device_principal_is_current(
                scopes, devices, revoking, device_id, principal,
            )
            || room.members.get(device_id) != Some(principal)
        {
            return Err(SyncPlayRoomError::Unavailable);
        }
        Ok(SyncPlayRoomSnapshot {
            room_id: room_id.to_string(),
            generation,
            sequence: room.next_sequence,
            role: if room.host_device_id == device_id {
                "host"
            } else {
                "member"
            },
            member_count: room.members.len(),
            room_closed: false,
        })
    }

    fn join(
        &mut self,
        room_id: &str,
        generation: u64,
        device_id: &str,
        principal: &ClientSyncPrincipal,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) -> Result<SyncPlayRoomReceipt, SyncPlayRoomError> {
        self.prune_stale(scopes, devices, revoking);
        let Some(room) = self.rooms.get_mut(room_id) else {
            return Err(SyncPlayRoomError::Unavailable);
        };
        if room.generation != generation {
            return Err(SyncPlayRoomError::StaleGeneration);
        }
        if room.closed_at.is_some() {
            return Err(SyncPlayRoomError::Unavailable);
        }
        if room.profile_id != principal.profile_id
            || room.profile_created_at != principal.profile_created_at
            || !syncplay_device_principal_is_current(
                scopes, devices, revoking, device_id, principal,
            )
        {
            return Err(SyncPlayRoomError::Unavailable);
        }
        room.members.retain(|member_id, member_principal| {
            syncplay_device_principal_is_current(
                scopes,
                devices,
                revoking,
                member_id,
                member_principal,
            )
        });
        if room.members.contains_key(device_id) {
            return Err(SyncPlayRoomError::AlreadyMember);
        }
        if room.members.len() >= MAX_SYNCPLAY_ROOM_MEMBERS {
            return Err(SyncPlayRoomError::Capacity);
        }
        let sequence = room
            .next_sequence
            .checked_add(1)
            .ok_or(SyncPlayRoomError::Capacity)?;
        room.next_sequence = sequence;
        room.members
            .insert(device_id.to_string(), principal.clone());
        Ok(SyncPlayRoomReceipt {
            room_id: room_id.to_string(),
            generation,
            sequence,
            role: "member",
            member_count: room.members.len(),
            room_closed: false,
        })
    }

    fn leave(
        &mut self,
        room_id: &str,
        generation: u64,
        device_id: &str,
        principal: &ClientSyncPrincipal,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) -> Result<SyncPlayRoomReceipt, SyncPlayRoomError> {
        self.prune_stale(scopes, devices, revoking);
        let Some(room) = self.rooms.get_mut(room_id) else {
            return Err(SyncPlayRoomError::Unavailable);
        };
        if room.generation != generation {
            return Err(SyncPlayRoomError::StaleGeneration);
        }
        if room.closed_at.is_some() {
            return Err(SyncPlayRoomError::Unavailable);
        }
        if room.profile_id != principal.profile_id
            || room.profile_created_at != principal.profile_created_at
            || !syncplay_device_principal_is_current(
                scopes, devices, revoking, device_id, principal,
            )
        {
            return Err(SyncPlayRoomError::Unavailable);
        }
        if room.members.get(device_id) != Some(principal) {
            return Err(SyncPlayRoomError::NotMember);
        }
        let sequence = room
            .next_sequence
            .checked_add(1)
            .ok_or(SyncPlayRoomError::Capacity)?;
        room.next_sequence = sequence;
        if room.host_device_id == device_id {
            room.closed_at = Some(Instant::now());
            // Keep the bounded roster only for fenced delivery of room_closed.
            if let Some(media) = &mut room.media {
                media.acknowledgements.clear();
                room.command_receipts.clear();
                room.command_order.clear();
            }
            return Ok(SyncPlayRoomReceipt {
                room_id: room_id.to_string(),
                generation,
                sequence,
                role: "host",
                member_count: room.members.len(),
                room_closed: true,
            });
        }
        room.members.remove(device_id);
        if let Some(media) = &mut room.media {
            media.acknowledgements.remove(device_id);
        }
        Ok(SyncPlayRoomReceipt {
            room_id: room_id.to_string(),
            generation,
            sequence,
            role: "member",
            member_count: room.members.len(),
            room_closed: false,
        })
    }

    fn handoff(
        &mut self,
        room_id: &str,
        generation: u64,
        device_id: &str,
        principal: &ClientSyncPrincipal,
        target_device_id: &str,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) -> Result<SyncPlayRoomReceipt, SyncPlayRoomError> {
        self.prune_stale(scopes, devices, revoking);
        let Some(room) = self.rooms.get_mut(room_id) else {
            return Err(SyncPlayRoomError::Unavailable);
        };
        if room.generation != generation {
            return Err(SyncPlayRoomError::StaleGeneration);
        }
        if room.closed_at.is_some()
            || room.profile_id != principal.profile_id
            || room.profile_created_at != principal.profile_created_at
            || !syncplay_device_principal_is_current(
                scopes, devices, revoking, device_id, principal,
            )
        {
            return Err(SyncPlayRoomError::Unavailable);
        }
        if room.host_device_id != device_id || room.members.get(device_id) != Some(principal) {
            return Err(SyncPlayRoomError::NotHost);
        }
        if target_device_id == device_id {
            return Err(SyncPlayRoomError::HandoffToSelf);
        }
        let Some(target_principal) = room.members.get(target_device_id).cloned() else {
            return Err(SyncPlayRoomError::NotMember);
        };
        if !syncplay_device_principal_is_current(
            scopes,
            devices,
            revoking,
            target_device_id,
            &target_principal,
        ) {
            return Err(SyncPlayRoomError::Unavailable);
        }
        if !devices.iter().any(|device| {
            device.id == target_device_id
                && !device.revoked
                && device
                    .capabilities
                    .contains(&DeviceCapability::PlaybackControl)
        }) {
            return Err(SyncPlayRoomError::Unavailable);
        }
        let sequence = room
            .next_sequence
            .checked_add(1)
            .ok_or(SyncPlayRoomError::Capacity)?;
        room.next_sequence = sequence;
        room.host_device_id = target_device_id.to_string();
        room.host_principal = target_principal;
        Ok(SyncPlayRoomReceipt {
            room_id: room_id.to_string(),
            generation,
            sequence,
            role: "member",
            member_count: room.members.len(),
            room_closed: false,
        })
    }

    fn command(
        &mut self,
        room_id: &str,
        generation: u64,
        device_id: &str,
        principal: &ClientSyncPrincipal,
        command_id: &str,
        sequence: u64,
        command: &SyncPlayPlaybackCommand,
        scopes: &ClientSyncScopeRegistry,
        devices: &[TrustedDevice],
        revoking: &HashSet<String>,
    ) -> Result<(SyncPlayCommandReceipt, bool), SyncPlayRoomError> {
        self.prune_stale(scopes, devices, revoking);
        let Some(room) = self.rooms.get_mut(room_id) else {
            return Err(SyncPlayRoomError::Unavailable);
        };
        if room.generation != generation {
            return Err(SyncPlayRoomError::StaleGeneration);
        }
        if room.closed_at.is_some()
            || room.profile_id != principal.profile_id
            || room.profile_created_at != principal.profile_created_at
            || !syncplay_device_principal_is_current(
                scopes, devices, revoking, device_id, principal,
            )
        {
            return Err(SyncPlayRoomError::Unavailable);
        }
        if room.host_device_id != device_id || room.members.get(device_id) != Some(principal) {
            return Err(SyncPlayRoomError::NotHost);
        }
        if command_id.is_empty()
            || command_id.len() > 64
            || !command_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
            || matches!(command, SyncPlayPlaybackCommand::Seek { position_ms } if *position_ms > MAX_SYNCPLAY_SEEK_MS)
        {
            return Err(SyncPlayRoomError::Capacity);
        }
        if !command_id.starts_with(&format!("{generation}.{sequence}.")) {
            return Err(SyncPlayRoomError::CommandIdConflict);
        }
        if let Some((saved_sequence, saved_command)) = room.command_receipts.get(command_id) {
            if *saved_sequence != sequence || saved_command != command {
                return Err(SyncPlayRoomError::CommandIdConflict);
            }
            return Ok((
                SyncPlayCommandReceipt {
                    room_id: room_id.to_string(),
                    generation,
                    sequence: *saved_sequence,
                    accepted: true,
                    duplicate: true,
                },
                false,
            ));
        }
        let expected_sequence = room
            .next_sequence
            .checked_add(1)
            .ok_or(SyncPlayRoomError::Capacity)?;
        if sequence <= room.retired_through_sequence || sequence < expected_sequence {
            return Err(SyncPlayRoomError::StaleSequence);
        }
        if sequence > expected_sequence {
            return Err(SyncPlayRoomError::OutOfOrder);
        }
        room.next_sequence = sequence;
        if let Some(media) = &mut room.media {
            media.apply(command, sequence, command_id, Instant::now());
        }
        room.command_order.push_back(command_id.to_string());
        room.command_receipts
            .insert(command_id.to_string(), (sequence, command.clone()));
        if room.command_order.len() > MAX_SYNCPLAY_COMMAND_IDS {
            if let Some(retired_id) = room.command_order.pop_front() {
                if let Some((retired_sequence, _)) = room.command_receipts.remove(&retired_id) {
                    room.retired_through_sequence =
                        room.retired_through_sequence.max(retired_sequence);
                }
            }
        }
        Ok((
            SyncPlayCommandReceipt {
                room_id: room_id.to_string(),
                generation,
                sequence,
                accepted: true,
                duplicate: false,
            },
            true,
        ))
    }
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
fn syncplay_device_principal_is_current(
    scopes: &ClientSyncScopeRegistry,
    devices: &[TrustedDevice],
    revoking: &HashSet<String>,
    device_id: &str,
    principal: &ClientSyncPrincipal,
) -> bool {
    !revoking.contains(device_id)
        && devices.iter().any(|device| {
            device.id == device_id
                && !device.revoked
                && device.capabilities.contains(&DeviceCapability::ClientSync)
        })
        && scopes.principal_for_device(device_id) == Some(principal)
        && scopes.host_profiles.iter().any(|profile| {
            profile.id == principal.profile_id && profile.created_at == principal.profile_created_at
        })
}

#[cfg(any(feature = "desktop", test))]
fn checked_client_sync_profiles(
    profiles: Vec<ClientSyncHostProfile>,
) -> Result<Vec<HostProfileIdentity>, &'static str> {
    if profiles.is_empty() || profiles.len() > 64 {
        return Err("invalid_profile_registry");
    }
    let mut seen = HashSet::new();
    let mut result = Vec::with_capacity(profiles.len());
    for profile in profiles {
        if profile.id.is_empty()
            || profile.id.len() > 80
            || !profile
                .id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
            || !seen.insert(profile.id.clone())
        {
            return Err("invalid_profile_registry");
        }
        result.push(HostProfileIdentity {
            id: profile.id,
            created_at: profile.created_at,
        });
    }
    Ok(result)
}

#[cfg(any(feature = "desktop", test))]
fn verify_client_sync_owner_pin(
    state: &mut ServerInner,
    registry: &ClientSyncScopeRegistry,
    candidate: &str,
) -> Result<(), &'static str> {
    let stored = registry.owner_pin.as_ref().ok_or("owner_not_initialized")?;
    let now = Instant::now();
    if state
        .client_sync_owner_failures
        .is_some_and(|(last, attempts)| {
            attempts >= MAX_FAILED_ATTEMPTS
                && now.duration_since(last) < Duration::from_secs(CLIENT_SYNC_OWNER_LOCKOUT_SECS)
        })
    {
        return Err("owner_authentication_locked");
    }
    match crate::pin::verify_pin(candidate, stored) {
        Ok(result) if result.valid => {
            state.client_sync_owner_failures = None;
            Ok(())
        }
        Ok(_) => {
            let attempts = state
                .client_sync_owner_failures
                .filter(|(last, _)| {
                    now.duration_since(*last) < Duration::from_secs(CLIENT_SYNC_OWNER_LOCKOUT_SECS)
                })
                .map(|(_, count)| count.saturating_add(1))
                .unwrap_or(1);
            state.client_sync_owner_failures = Some((now, attempts));
            Err("owner_authentication_failed")
        }
        Err(_) => Err("owner_authority_invalid"),
    }
}

fn client_sync_profile_authority_status(
    registry: &ClientSyncScopeRegistry,
    legacy_library_available: bool,
) -> ClientSyncProfileAuthorityStatus {
    ClientSyncProfileAuthorityStatus {
        available: !cfg!(windows),
        configured: registry.owner_pin.is_some(),
        generation: registry.host_profile_generation,
        profiles: registry
            .host_profiles
            .iter()
            .map(|profile| ClientSyncHostProfile {
                id: profile.id.clone(),
                created_at: profile.created_at,
            })
            .collect(),
        legacy_library_available: legacy_library_available && registry.legacy_migrated_to.is_none(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ClientSyncScopeSaveError {
    Capacity,
    Unavailable,
}

fn client_sync_scope_save_failure(
    state: &mut ServerInner,
    error: ClientSyncScopeSaveError,
) -> &'static str {
    match error {
        ClientSyncScopeSaveError::Capacity => "scope_capacity_exceeded",
        ClientSyncScopeSaveError::Unavailable => {
            state.client_sync_scopes_readable = false;
            "scope_persist_failed"
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWatchProgressItem {
    pub item_ref: String,
    pub title: String,
    pub position: f64,
    pub duration: f64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEpgProgramme {
    pub channel_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub start: i64,
    pub stop: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub episode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMediaItem {
    pub id: String,
    /// "movie" | "series" | "local"
    pub kind: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub year: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overview: Option<String>,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rating: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_secs: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artwork_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backdrop_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    /// Kept strictly in server RAM; stripped before returning from `GET /api/media`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServerStatus {
    pub running: bool,
    pub port: u16,
    pub local_ip: String,
    pub pairing_pin: String,
    pub server_url: String,
    pub tls_fingerprint: String,
    pub connected_clients: usize,
    pub mode: PlatformMode,
    pub trusted_devices_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformModeInfo {
    pub mode: PlatformMode,
    pub server_url: Option<String>,
    pub is_server_active: bool,
    pub trusted_devices_count: usize,
    pub active_connections: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCommandEvent {
    pub command: String,
    pub payload: serde_json::Value,
    pub client_id: Option<String>,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredServer {
    pub name: String,
    pub ip: String,
    pub port: u16,
    pub version: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerUpdateSummary {
    pub status: String,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub same_version_refresh: Option<bool>,
}

type SseRevocationCompletion = Option<Result<(), String>>;
type SseRevocationReceiver = watch::Receiver<SseRevocationCompletion>;
type SseRevocationEntry = (u64, SseRevocationReceiver);

// Only the local renderer can bind or replace this cache. The owner key
// identifies the profile incarnation and Kids policy, not a paired principal.
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum RemoteMediaUpdate {
    Bind {
        owner: Option<String>,
    },
    Replace {
        generation: u64,
        media: Vec<RemoteMediaItem>,
    },
}

struct ServerInner {
    data_dir: Option<PathBuf>,
    running: bool,
    port: u16,
    local_ip: String,
    pairing_pin: String,
    tls_fingerprint: String,
    mode: PlatformMode,
    server_client_url: Option<String>,
    trusted_devices: Vec<TrustedDevice>,
    client_sync_scopes: ClientSyncScopeRegistry,
    client_sync_scopes_readable: bool,
    #[cfg(any(test, feature = "syncplay-room-membership"))]
    syncplay_rooms: SyncPlayRoomRegistry,
    command_dispatch_locks: HashMap<String, Arc<RwLock<()>>>,
    revoking_devices: HashSet<String>,
    audit_log: Vec<AuditedAction>,
    channels: Vec<RemoteChannelSummary>,
    channel_ownership: Option<RemoteChannelOwnership>,
    sources: Vec<RemoteSourceSummary>,
    library: RemoteLibrarySummary,
    epg: Vec<RemoteEpgProgramme>,
    media: Vec<RemoteMediaItem>,
    media_owner: Option<String>,
    media_generation: u64,
    // Invalidates in-flight reads on any media or local-art publication.
    artwork_publication: Arc<()>,
    local_media_roots: Vec<PathBuf>,
    local_media_files: HashMap<String, PathBuf>,
    local_artwork_files: HashMap<String, PathBuf>,
    pairing_failures: HashMap<String, (Instant, u32)>,
    client_sync_owner_failures: Option<(Instant, u32)>,
    started_at: Instant,
    rate_limits: HashMap<String, (Instant, u32)>,
    playback_state: RemotePlaybackState,
    update_status: Option<ServerUpdateSummary>,
    sse_senders: Vec<(u64, String, mpsc::Sender<String>)>,
    // ClientSync subscriptions capture the server-issued principal at connect
    // time. General remote-control SSE remains device-scoped as before.
    sse_client_sync_principals: HashMap<u64, ClientSyncPrincipal>,
    sse_controls: HashMap<u64, SseControl>,
    sse_revocations: HashMap<String, SseRevocationEntry>,
    next_sse_revocation_id: u64,
    next_sse_id: u64,
    shutdown_tx: Option<oneshot::Sender<()>>,
    shutdown_done_rx: Option<oneshot::Receiver<()>>,
    beacon_shutdown_tx: Option<oneshot::Sender<()>>,
}

#[derive(Clone)]
pub struct RemoteServerManager {
    inner: Arc<Mutex<ServerInner>>,
    lifecycle: Arc<Mutex<()>>,
    profile_scope_lock: Arc<RwLock<()>>,
    #[cfg(any(test, feature = "syncplay-room-membership"))]
    syncplay_publication_lock: Arc<Mutex<()>>,
    client_sync_binding_generation: Option<String>,
    stream_proxy: crate::lan_proxy::LanStreamProxy,
    artwork_store: Arc<crate::artwork::ArtworkStore>,
    #[cfg(any(feature = "desktop", test))]
    xtream_providers: Option<crate::xtream::Providers>,
    updater_cache: Arc<crate::updater::UpdaterCache>,
    update_lane: crate::updater::UpdateBundleLane,
}

struct SseControl {
    cancel: Option<oneshot::Sender<()>>,
    drained: Option<oneshot::Receiver<()>>,
}

struct SseRegistrationGuard {
    manager: RemoteServerManager,
    id: u64,
    drained: Option<oneshot::Sender<()>>,
}

impl Drop for SseRegistrationGuard {
    fn drop(&mut self) {
        if let Some(done) = self.drained.take() {
            let _ = done.send(());
        }
        let manager = self.manager.clone();
        let id = self.id;
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move { remove_sse_subscriber(&manager, id).await });
        }
    }
}

enum PairedArtworkKind {
    Cached,
    Local {
        path: PathBuf,
        roots: Vec<PathBuf>,
    },
    #[cfg(any(feature = "desktop", test))]
    Xtream(crate::xtream::OwnedArtworkReceipt),
}

struct PairedArtworkAdmission {
    publication: Arc<()>,
    kind: PairedArtworkKind,
}

// Match the exact ID and role published by the current native media list.
// An Xtream-looking key must never fall through to generic or local cache.
fn published_xtream_artwork(state: &ServerInner, key: &str) -> bool {
    let mut found = false;
    for item in &state.media {
        let roles = [
            ("poster", item.artwork_key.as_deref()),
            ("backdrop", item.backdrop_key.as_deref()),
        ];
        for (role, published) in roles {
            if published != Some(key) {
                continue;
            }
            let Some(source) = item
                .source_id
                .as_deref()
                .filter(|source| source.starts_with("xt-"))
            else {
                return false;
            };
            let Some(raw_id) = item.id.strip_prefix(&format!("{source}:")) else {
                return false;
            };
            if !matches!(item.kind.as_str(), "movie" | "series")
                || raw_id.is_empty()
                || raw_id.contains(':')
                || !key.starts_with(&format!("{source}:{}:{raw_id}:{role}:", item.kind))
            {
                return false;
            }
            found = true;
        }
    }
    found
}

fn published_generic_artwork(state: &ServerInner, key: &str) -> bool {
    let mut found = false;
    for item in &state.media {
        if item.artwork_key.as_deref() == Some(key) || item.backdrop_key.as_deref() == Some(key) {
            if item
                .source_id
                .as_deref()
                .is_some_and(|source| source.starts_with("xt-"))
            {
                return false;
            }
            found = true;
        }
    }
    found
}

impl Default for RemoteServerManager {
    fn default() -> Self {
        Self::new(None)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlatformConfig {
    pub mode: PlatformMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pairing_pin: Option<String>,
}

impl RemoteServerManager {
    pub fn new(data_dir: Option<PathBuf>) -> Self {
        Self::with_stream_policy(data_dir, crate::fetch::Policy::default())
    }

    pub fn with_stream_policy(data_dir: Option<PathBuf>, policy: crate::fetch::Policy) -> Self {
        Self::with_stream_policy_at_ip(data_dir, policy, detect_local_ip())
    }

    fn with_stream_policy_at_ip(
        data_dir: Option<PathBuf>,
        policy: crate::fetch::Policy,
        ip: String,
    ) -> Self {
        let client_sync_binding_generation = {
            let mut nonce = [0u8; 16];
            getrandom::fill(&mut nonce).ok().map(|()| {
                nonce
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect::<String>()
            })
        };
        let (loaded_devices, loaded_cfg, loaded_library) = if let Some(ref dir) = data_dir {
            (
                load_trusted_devices_from_disk(dir),
                load_platform_config_from_disk(dir),
                load_library_sync_from_disk(dir).unwrap_or_default(),
            )
        } else {
            (Vec::new(), None, RemoteLibrarySummary::default())
        };

        let pin = loaded_cfg
            .as_ref()
            .and_then(|c| c.pairing_pin.as_ref())
            .filter(|p| p.trim().len() >= 4)
            .cloned()
            .unwrap_or_else(|| generate_pairing_pin().unwrap_or_default());
        let port = loaded_cfg
            .as_ref()
            .and_then(|c| c.port)
            .filter(|&p| p > 0)
            .unwrap_or(DEFAULT_REMOTE_PORT);
        let mode = loaded_cfg
            .as_ref()
            .map(|c| c.mode)
            .unwrap_or(PlatformMode::Standalone);
        let server_client_url = loaded_cfg.and_then(|c| c.server_url);

        let artwork_dir = data_dir.as_ref().map(|d| d.join("sources"));
        let (client_sync_scopes, client_sync_scopes_readable) = data_dir
            .as_ref()
            .map(|dir| load_client_sync_scope_registry(dir.as_path()))
            .unwrap_or_else(|| (ClientSyncScopeRegistry::default(), true));

        Self {
            inner: Arc::new(Mutex::new(ServerInner {
                data_dir,
                running: false,
                port,
                local_ip: ip,
                pairing_pin: pin,
                tls_fingerprint: String::new(),
                mode,
                server_client_url,
                trusted_devices: loaded_devices,
                client_sync_scopes,
                client_sync_scopes_readable,
                #[cfg(any(test, feature = "syncplay-room-membership"))]
                syncplay_rooms: SyncPlayRoomRegistry::default(),
                command_dispatch_locks: HashMap::new(),
                revoking_devices: HashSet::new(),
                audit_log: Vec::new(),
                channels: Vec::new(),
                channel_ownership: None,
                sources: Vec::new(),
                library: loaded_library,
                epg: Vec::new(),
                media: Vec::new(),
                media_owner: None,
                media_generation: 0,
                artwork_publication: Arc::new(()),
                local_media_roots: Vec::new(),
                local_media_files: HashMap::new(),
                local_artwork_files: HashMap::new(),
                pairing_failures: HashMap::new(),
                client_sync_owner_failures: None,
                started_at: Instant::now(),
                rate_limits: HashMap::new(),
                playback_state: RemotePlaybackState::default(),
                update_status: None,
                sse_senders: Vec::new(),
                sse_client_sync_principals: HashMap::new(),
                sse_controls: HashMap::new(),
                sse_revocations: HashMap::new(),
                next_sse_revocation_id: 0,
                next_sse_id: 0,
                shutdown_tx: None,
                shutdown_done_rx: None,
                beacon_shutdown_tx: None,
            })),
            lifecycle: Arc::new(Mutex::new(())),
            profile_scope_lock: Arc::new(RwLock::new(())),
            #[cfg(any(test, feature = "syncplay-room-membership"))]
            syncplay_publication_lock: Arc::new(Mutex::new(())),
            client_sync_binding_generation,
            stream_proxy: crate::lan_proxy::LanStreamProxy::new(policy),
            artwork_store: Arc::new(crate::artwork::ArtworkStore::new(artwork_dir)),
            #[cfg(any(feature = "desktop", test))]
            xtream_providers: None,
            updater_cache: Arc::new(crate::updater::UpdaterCache::default()),
            update_lane: crate::updater::UpdateBundleLane::Production,
        }
    }

    #[cfg(feature = "desktop")]
    pub(crate) fn with_update_lane(mut self, lane: crate::updater::UpdateBundleLane) -> Self {
        self.update_lane = lane;
        self
    }

    #[cfg(any(feature = "desktop", test))]
    pub(crate) fn with_xtream_providers(mut self, providers: crate::xtream::Providers) -> Self {
        self.xtream_providers = Some(providers);
        self
    }

    async fn admit_paired_artwork(&self, key: &str) -> Option<PairedArtworkAdmission> {
        if key.is_empty()
            || key.len() > 256
            || key.chars().any(char::is_control)
            || crate::artwork::is_internal_source_owned_artwork_cache_key(key)
            || crate::artwork::is_reserved_person_artwork_key(key)
        {
            return None;
        }
        let state = self.inner.lock().await;
        let kind = if key.starts_with("xt-") {
            if !published_xtream_artwork(&state, key) {
                return None;
            }
            #[cfg(any(feature = "desktop", test))]
            {
                PairedArtworkKind::Xtream(
                    self.xtream_providers.as_ref()?.owned_artwork_receipt(key)?,
                )
            }
            #[cfg(not(any(feature = "desktop", test)))]
            {
                return None;
            }
        } else if let Some(path) = state.local_artwork_files.get(key) {
            // Server-internal local indexing explicitly registers current artwork
            // and roots, including items beyond the truncated media publication.
            // Registration is the local authority; the read still checks containment.
            PairedArtworkKind::Local {
                path: path.clone(),
                roots: state.local_media_roots.clone(),
            }
        } else if !key.starts_with("local:") && published_generic_artwork(&state, key) {
            PairedArtworkKind::Cached
        } else {
            return None;
        };
        Some(PairedArtworkAdmission {
            publication: state.artwork_publication.clone(),
            kind,
        })
    }

    async fn read_paired_artwork(
        &self,
        key: &str,
    ) -> Option<(crate::artwork::Artwork, PairedArtworkAdmission)> {
        let admission = self.admit_paired_artwork(key).await?;
        // No manager or provider mutex is held while reading disk/cache.
        // The local path remains contained by the registered, canonical roots.
        let local = match &admission.kind {
            PairedArtworkKind::Local { path, roots } => Some((path.clone(), roots.clone())),
            _ => None,
        };
        let store = self.artwork_store.clone();
        let cache_key = key.to_owned();
        #[cfg(any(feature = "desktop", test))]
        let cache_key = if matches!(&admission.kind, PairedArtworkKind::Xtream(_)) {
            crate::artwork::owned_artwork_cache_key(key)
        } else {
            cache_key
        };
        let artwork = tokio::task::spawn_blocking(move || {
            if let Some((path, roots)) = local {
                use std::io::Read;
                let safe_path =
                    crate::lan_proxy::canonicalize_contained_path(&path, &roots).ok()?;
                let meta = fs::metadata(&safe_path).ok()?;
                const MAX_LOCAL_ART: u64 = 5 * 1024 * 1024;
                if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_LOCAL_ART {
                    return None;
                }
                let mut bytes = Vec::new();
                fs::File::open(safe_path)
                    .ok()?
                    .take(MAX_LOCAL_ART + 1)
                    .read_to_end(&mut bytes)
                    .ok()?;
                if bytes.len() as u64 > MAX_LOCAL_ART {
                    return None;
                }
                let mime_type = crate::artwork::detect_raster_mime(&bytes)?;
                Some(crate::artwork::Artwork { mime_type, bytes })
            } else {
                // Exact key only; no URL alias lookup and no network fetch.
                store.read_cached(&cache_key)
            }
        })
        .await
        .ok()
        .flatten()?;
        Some((artwork, admission))
    }

    fn paired_artwork_current_in_state(
        &self,
        state: &ServerInner,
        admission: &PairedArtworkAdmission,
    ) -> bool {
        if !Arc::ptr_eq(&state.artwork_publication, &admission.publication) {
            return false;
        }
        match &admission.kind {
            #[cfg(any(feature = "desktop", test))]
            PairedArtworkKind::Xtream(receipt) => self
                .xtream_providers
                .as_ref()
                .is_some_and(|providers| providers.owned_artwork_receipt_current(receipt)),
            _ => true,
        }
    }

    #[cfg(test)]
    async fn paired_artwork_current(&self, admission: &PairedArtworkAdmission) -> bool {
        let state = self.inner.lock().await;
        self.paired_artwork_current_in_state(&state, admission)
    }

    // Final response admission: authenticate capability and validate the exact
    // publication/owner under one server-state lock. This linearizes the reply
    // before releasing the lock; no network write or disk I/O holds it.
    // None = unauthorized, Some(false) = unavailable/stale, Some(true) = admitted.
    async fn paired_artwork_reply_admission(
        &self,
        token: Option<&str>,
        required_caps: &[DeviceCapability],
        admission: Option<&PairedArtworkAdmission>,
    ) -> Option<bool> {
        let mut state = self.inner.lock().await;
        if !validate_token_in_state(&mut state, token, required_caps) {
            return None;
        }
        Some(admission.is_some_and(|receipt| self.paired_artwork_current_in_state(&state, receipt)))
    }

    pub async fn set_update_status(&self, res: &crate::updater::UpdateCheckResult) {
        let summary = ServerUpdateSummary {
            status: res.status.clone(),
            current_version: res.current_version.clone(),
            latest_version: res.latest_version.clone(),
            release_date: res.release_date.clone(),
            release_url: res.release_url.clone(),
            same_version_refresh: res.same_version_refresh,
        };
        let mut state = self.inner.lock().await;
        state.update_status = Some(summary.clone());
        let payload = serde_json::json!({
            "type": "update_status",
            "updateStatus": summary
        });
        let msg = format!("data: {payload}\n\n");
        state
            .sse_senders
            .retain(|(_, _, sender)| sender.try_send(msg.clone()).is_ok());
    }

    pub async fn get_update_status(&self) -> Option<ServerUpdateSummary> {
        let state = self.inner.lock().await;
        state.update_status.clone()
    }

    pub async fn get_status(&self) -> RemoteServerStatus {
        let state = self.inner.lock().await;
        let server_url = format!("https://{}:{}", state.local_ip, state.port);
        let active_count = state
            .trusted_devices
            .iter()
            .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
            .count();
        RemoteServerStatus {
            running: state.running,
            port: state.port,
            local_ip: state.local_ip.clone(),
            pairing_pin: state.pairing_pin.clone(),
            server_url,
            tls_fingerprint: state.tls_fingerprint.clone(),
            connected_clients: active_count,
            mode: state.mode,
            trusted_devices_count: state.trusted_devices.len(),
        }
    }

    pub async fn get_platform_mode(&self) -> PlatformModeInfo {
        let state = self.inner.lock().await;
        let active_count = state
            .trusted_devices
            .iter()
            .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
            .count();
        PlatformModeInfo {
            mode: state.mode,
            server_url: state.server_client_url.clone(),
            is_server_active: state.running,
            trusted_devices_count: state.trusted_devices.len(),
            active_connections: active_count,
        }
    }

    pub async fn set_platform_mode(
        &self,
        mode: PlatformMode,
        server_url: Option<String>,
    ) -> PlatformModeInfo {
        let mut state = self.inner.lock().await;
        state.mode = mode;
        state.server_client_url = server_url;
        persist_platform_config(&state);
        let active_count = state
            .trusted_devices
            .iter()
            .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
            .count();
        PlatformModeInfo {
            mode: state.mode,
            server_url: state.server_client_url.clone(),
            is_server_active: state.running,
            trusted_devices_count: state.trusted_devices.len(),
            active_connections: active_count,
        }
    }

    pub async fn get_trusted_devices(&self) -> Vec<TrustedDeviceSummary> {
        let state = self.inner.lock().await;
        state.trusted_devices.iter().map(Into::into).collect()
    }

    pub async fn revoke_device(&self, device_id: &str) -> Result<bool, String> {
        let dispatch_lock = {
            let mut state = self.inner.lock().await;
            if !state
                .trusted_devices
                .iter()
                .any(|device| device.id == device_id)
            {
                return Ok(false);
            }
            state
                .command_dispatch_locks
                .entry(device_id.to_string())
                .or_insert_with(|| Arc::new(RwLock::new(())))
                .clone()
        };
        // Close admission without setting `revoked` yet. SSE cancellation must
        // run before the device write fence, because an admitted scoped SSE
        // write holds a device read fence. The final revoked bit is committed
        // only after every already-admitted command has drained.
        let (mut completion, start_drain) = {
            let mut state = self.inner.lock().await;
            let Some(index) = state
                .trusted_devices
                .iter()
                .position(|device| device.id == device_id)
            else {
                return Ok(false);
            };
            if state.trusted_devices[index].revoked || state.revoking_devices.contains(device_id) {
                if let Some((_, completion)) = state.sse_revocations.get(device_id) {
                    (completion.clone(), None)
                } else {
                    return Ok(true);
                }
            } else {
                let dev_name = state.trusted_devices[index].name.clone();
                state.revoking_devices.insert(device_id.to_string());
                let retired_ids: Vec<u64> = state
                    .sse_senders
                    .iter()
                    .filter(|(_, owner_id, _)| owner_id == device_id)
                    .map(|(id, _, _)| *id)
                    .collect();
                state
                    .sse_senders
                    .retain(|(_, owner_id, _)| owner_id != device_id);
                let mut drained = Vec::new();
                let mut cancel = Vec::new();
                for id in retired_ids {
                    state.sse_client_sync_principals.remove(&id);
                    if let Some(mut control) = state.sse_controls.remove(&id) {
                        if let Some(tx) = control.cancel.take() {
                            cancel.push(tx);
                        }
                        if let Some(rx) = control.drained.take() {
                            drained.push(rx);
                        }
                    }
                }
                let barrier_id = state.next_sse_revocation_id;
                state.next_sse_revocation_id = state.next_sse_revocation_id.wrapping_add(1);
                let (done_tx, done_rx) = watch::channel(None);
                state
                    .sse_revocations
                    .insert(device_id.to_string(), (barrier_id, done_rx.clone()));
                (
                    done_rx,
                    Some((
                        barrier_id,
                        done_tx,
                        drained,
                        cancel,
                        dev_name,
                        dispatch_lock.clone(),
                    )),
                )
            }
        };

        if let Some((barrier_id, done_tx, drained, cancel, dev_name, dispatch_lock)) = start_drain {
            for tx in cancel {
                let _ = tx.send(());
            }
            let manager = self.clone();
            let drain_device_id = device_id.to_string();
            tokio::spawn(async move {
                for receiver in drained {
                    let _ = receiver.await;
                }
                // SSE cancellation releases its read lease first. This writer
                // fence then drains commands admitted before `revoking_devices`
                // was set; commands arriving later fail their admission check.
                let _dispatch_guard = dispatch_lock.write_owned().await;
                // Admitted stream-open work has now finished. New segments
                // were denied by `revoking_devices`, so this final cleanup
                // catches every session without invalidating in-flight work.
                manager.stream_proxy.revoke_device(&drain_device_id);
                let result = {
                    let mut state = manager.inner.lock().await;
                    let result = if let Some(index) = state
                        .trusted_devices
                        .iter()
                        .position(|device| device.id == drain_device_id)
                    {
                        state.trusted_devices[index].revoked = true;
                        if let Some(ref dir) = state.data_dir {
                            if save_trusted_devices_to_disk(dir, &state.trusted_devices).is_err() {
                                Err("Device revocation could not be saved safely.".to_string())
                            } else {
                                Ok(())
                            }
                        } else {
                            Ok(())
                        }
                    } else {
                        Ok(())
                    };
                    if result.is_ok() {
                        state.revoking_devices.remove(&drain_device_id);
                    }
                    record_audit_action(
                        &mut state.audit_log,
                        &drain_device_id,
                        &dev_name,
                        "DeviceManagement",
                        "RevokeDevice",
                        "Device authorization revoked",
                        if result.is_err() { "error" } else { "success" },
                    );
                    result
                };
                let _ = done_tx.send(Some(result));
                let mut state = manager.inner.lock().await;
                if state
                    .sse_revocations
                    .get(&drain_device_id)
                    .is_some_and(|(id, _)| *id == barrier_id)
                {
                    state.sse_revocations.remove(&drain_device_id);
                }
            });
        }

        loop {
            if let Some(result) = completion.borrow().clone() {
                return result.map(|()| true);
            }
            if completion.changed().await.is_err() {
                return Err("Device revocation drain was interrupted.".into());
            }
        }
    }

    pub async fn is_device_active(&self, device_id: &str) -> bool {
        let state = self.inner.lock().await;
        state
            .trusted_devices
            .iter()
            .any(|d| d.id == device_id && !d.revoked && !state.revoking_devices.contains(device_id))
    }

    async fn device_command_lock(&self, device_id: &str) -> Arc<RwLock<()>> {
        let mut state = self.inner.lock().await;
        state
            .command_dispatch_locks
            .entry(device_id.to_string())
            .or_insert_with(|| Arc::new(RwLock::new(())))
            .clone()
    }

    async fn admit_device_command(
        &self,
        device_id: &str,
        token: Option<&str>,
        required: &[DeviceCapability],
    ) -> Result<(OwnedRwLockReadGuard<()>, TrustedDevice), CastDispatchRefusal> {
        let dispatch_lock = self.device_command_lock(device_id).await;
        // Reject a device already entering revocation before joining the fair
        // read/write queue. A queued writer must not make a new unauthorized
        // admission wait behind in-flight work; the post-lock check below is
        // still authoritative for revocation that races this preflight.
        {
            let state = self.inner.lock().await;
            if state.revoking_devices.contains(device_id) {
                return Err(CastDispatchRefusal::Unauthorized);
            }
            current_cast_dispatch_owner(&state.trusted_devices, device_id, token, required)?;
        }
        let guard = dispatch_lock.read_owned().await;
        let owner = {
            let state = self.inner.lock().await;
            if state.revoking_devices.contains(device_id) {
                return Err(CastDispatchRefusal::Unauthorized);
            }
            current_cast_dispatch_owner(&state.trusted_devices, device_id, token, required).cloned()
        }?;
        Ok((guard, owner))
    }

    async fn admit_stream_segment(
        &self,
        device_id: &str,
        session_key: &str,
    ) -> Result<OwnedRwLockReadGuard<()>, CastDispatchRefusal> {
        let guard = self.device_command_lock(device_id).await.read_owned().await;
        let state = self.inner.lock().await;
        let active = state
            .trusted_devices
            .iter()
            .any(|device| device.id == device_id && !device.revoked)
            && !state.revoking_devices.contains(device_id);
        let session_owned = self
            .stream_proxy
            .session_owner(session_key)
            .is_some_and(|owner_id| owner_id == device_id);
        if active && session_owned {
            Ok(guard)
        } else {
            Err(CastDispatchRefusal::Unauthorized)
        }
    }

    pub async fn rename_device(&self, device_id: &str, new_name: &str) -> Result<bool, String> {
        let mut state = self.inner.lock().await;
        let mut found = false;
        for dev in &mut state.trusted_devices {
            if dev.id == device_id {
                dev.name = new_name.trim().to_string();
                found = true;
                break;
            }
        }
        if found {
            if let Some(ref dir) = state.data_dir {
                save_trusted_devices_to_disk(dir, &state.trusted_devices)
                    .map_err(|_| "Device name could not be saved safely.".to_string())?;
            }
        }
        Ok(found)
    }

    pub async fn get_audit_log(&self) -> Vec<AuditedAction> {
        let state = self.inner.lock().await;
        state.audit_log.clone()
    }

    pub async fn update_channels(&self, channels: Vec<RemoteChannelSummary>) -> bool {
        let mut state = self.inner.lock().await;
        // An older renderer cannot overwrite an already owner-qualified
        // publication and resurrect an unowned legacy address.
        if state.channel_ownership.is_some() {
            return false;
        }
        state.channels = channels;
        true
    }

    pub async fn update_owned_channels(
        &self,
        owners: Vec<RemoteChannelOwner>,
        rows: Vec<RemoteOwnedChannel>,
    ) -> Result<RemoteChannelPublicationReceipt, String> {
        self.update_owned_broadcast_inner(owners, rows, None).await
    }

    pub async fn update_owned_broadcast(
        &self,
        owners: Vec<RemoteChannelOwner>,
        rows: Vec<RemoteOwnedChannel>,
        sources: Vec<RemoteSourceSummary>,
    ) -> Result<RemoteChannelPublicationReceipt, String> {
        self.update_owned_broadcast_inner(owners, rows, Some(sources))
            .await
    }

    async fn update_owned_broadcast_inner(
        &self,
        owners: Vec<RemoteChannelOwner>,
        rows: Vec<RemoteOwnedChannel>,
        sources: Option<Vec<RemoteSourceSummary>>,
    ) -> Result<RemoteChannelPublicationReceipt, String> {
        let invalid = || "Invalid owner-qualified remote channel publication.".to_owned();
        if owners.len() > MAX_REMOTE_CHANNEL_OWNERS || rows.len() > MAX_REMOTE_CHANNELS {
            return Err(invalid());
        }
        let mut declared = HashMap::new();
        for owner in &owners {
            if !remote_channel_owner_id_valid(owner)
                || declared.insert(owner.id.as_str(), owner).is_some()
            {
                return Err(invalid());
            }
        }
        if let Some(summaries) = sources.as_ref() {
            let mut seen = HashSet::new();
            for summary in summaries {
                let Some(owner) = declared.get(summary.id.as_str()) else {
                    return Err(invalid());
                };
                if owner.kind != RemoteChannelOwnerKind::Playlist
                    || summary.kind != "playlist"
                    || owner.pending
                    || !seen.insert(summary.id.as_str())
                    || !["url", "file"].contains(&summary.origin.as_str())
                    || summary.label.is_empty()
                    || summary.label.len() > 512
                    || summary.label.chars().any(char::is_control)
                {
                    return Err(invalid());
                }
            }
            if declared
                .values()
                .filter(|owner| owner.kind == RemoteChannelOwnerKind::Playlist)
                .count()
                != seen.len()
            {
                return Err(invalid());
            }
            let mut counts: HashMap<&str, usize> = HashMap::new();
            for row in &rows {
                *counts.entry(row.owner_id.as_str()).or_default() += 1;
            }
            if summaries.iter().any(|summary| {
                counts.get(summary.id.as_str()).copied().unwrap_or(0) > summary.channel_count
            }) {
                return Err(invalid());
            }
        }
        let mut input_ids = HashSet::new();
        for row in &rows {
            let Some(owner) = declared.get(row.owner_id.as_str()) else {
                return Err(invalid());
            };
            if !remote_owned_channel_valid(row, owner) || !input_ids.insert(row.member_id.as_str())
            {
                return Err(invalid());
            }
        }
        let pending: HashSet<String> = owners
            .iter()
            .filter(|owner| owner.pending)
            .map(|owner| owner.id.clone())
            .collect();
        let mut state = self.inner.lock().await;
        if sources.is_none()
            && state
                .channel_ownership
                .as_ref()
                .is_some_and(|previous| previous.atomic_sources)
        {
            return Err(invalid());
        }
        let mut output = Vec::new();
        let mut by_member = HashMap::new();
        let mut retired_legacy_unowned = 0;
        if let Some(previous) = state.channel_ownership.as_ref() {
            for channel in &state.channels {
                if let Some(owner) = previous.by_member.get(&channel.id) {
                    if pending.contains(owner) {
                        // A pending owner retains precisely its last admitted
                        // rows, never a row from an owner that was removed.
                        if input_ids.contains(channel.id.as_str())
                            || by_member
                                .insert(channel.id.clone(), owner.clone())
                                .is_some()
                        {
                            return Err(invalid());
                        }
                        output.push(channel.clone());
                    }
                } else {
                    retired_legacy_unowned += 1;
                }
            }
        } else {
            retired_legacy_unowned = state.channels.len();
        }
        if output.len() > MAX_REMOTE_CHANNELS {
            return Err(invalid());
        }
        let retained_pending = output.len();
        // Never evict a pending peer's admitted snapshot to fit unrelated
        // ready rows. Keep the original 300-row budget and report the limit.
        let capacity = MAX_REMOTE_CHANNELS - retained_pending;
        let omitted_ready = rows.len().saturating_sub(capacity);
        for row in rows.into_iter().take(capacity) {
            by_member.insert(row.member_id, row.owner_id);
            output.push(row.channel);
        }
        let published = output.len();
        state
            .epg
            .retain(|programme| by_member.contains_key(&programme.channel_id));
        state.channels = output;
        let atomic_sources = sources.is_some();
        if let Some(summaries) = sources {
            state.sources = summaries;
        }
        state.channel_ownership = Some(RemoteChannelOwnership {
            by_member,
            pending,
            atomic_sources,
        });
        Ok(RemoteChannelPublicationReceipt {
            published,
            retained_pending,
            omitted_ready,
            retired_legacy_unowned,
        })
    }

    pub async fn update_sources(&self, sources: Vec<RemoteSourceSummary>) -> bool {
        let mut state = self.inner.lock().await;
        if state
            .channel_ownership
            .as_ref()
            .is_some_and(|previous| previous.atomic_sources)
        {
            return false;
        }
        state.sources = sources;
        true
    }

    #[allow(dead_code)]
    pub async fn get_sources(&self) -> Vec<RemoteSourceSummary> {
        let state = self.inner.lock().await;
        state.sources.clone()
    }

    pub async fn update_library(&self, library: RemoteLibrarySummary) {
        let mut state = self.inner.lock().await;
        state.library = library;
        if let Some(ref dir) = state.data_dir {
            save_library_sync_to_disk(dir, &state.library);
        }
    }

    #[allow(dead_code)]
    pub async fn get_library(&self) -> RemoteLibrarySummary {
        let state = self.inner.lock().await;
        state.library.clone()
    }

    /// Binds an authenticated ClientSync device to a profile only when called
    /// by a local owner-approval path. This method is intentionally not
    /// exposed to LAN request handlers or registered as a Tauri command until
    /// the host UI can obtain explicit owner intent.
    #[cfg(test)]
    pub(crate) async fn publish_client_sync_host_profiles_after_owner_snapshot(
        &self,
        generation: u64,
        profiles: Vec<(String, u64)>,
    ) -> Result<(), &'static str> {
        let _profile_fence = self.profile_scope_lock.write().await;
        let device_ids = {
            let state = self.inner.lock().await;
            let mut ids: Vec<String> = state
                .client_sync_scopes
                .principals
                .keys()
                .cloned()
                .collect();
            ids.sort();
            ids
        };
        let mut fences = Vec::with_capacity(device_ids.len());
        for id in device_ids {
            fences.push(self.device_command_lock(&id).await.write_owned().await);
        }
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.as_ref().ok_or("persistence_unavailable")?;
        let mut candidate = state.client_sync_scopes.clone();
        candidate.publish_host_profiles(
            generation,
            profiles
                .into_iter()
                .map(|(id, created_at)| HostProfileIdentity { id, created_at })
                .collect(),
        )?;
        if let Err(error) = save_client_sync_scope_registry_to_disk(dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate;
        Ok(())
    }

    #[cfg(test)]
    pub(crate) async fn bind_client_sync_profile_after_owner_approval(
        &self,
        device_id: &str,
        profile_id: &str,
        profile_created_at: u64,
        profile_generation: u64,
        expected_epoch: Option<u64>,
    ) -> Result<ClientSyncPrincipal, &'static str> {
        let _profile_fence = self.profile_scope_lock.read().await;
        let dispatch_lock = self.device_command_lock(device_id).await;
        let _scope_fence = dispatch_lock.write_owned().await;
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.as_ref().ok_or("persistence_unavailable")?;
        let device = state
            .trusted_devices
            .iter()
            .find(|device| device.id == device_id && !device.revoked)
            .ok_or("device_unavailable")?;
        if !device.capabilities.contains(&DeviceCapability::ClientSync) {
            return Err("capability_missing");
        }
        let mut candidate = state.client_sync_scopes.clone();
        let generation = self
            .client_sync_binding_generation
            .as_deref()
            .ok_or("scope_generation_unavailable")?;
        let principal = candidate.bind_owner_approved(
            device_id,
            profile_id,
            profile_created_at,
            profile_generation,
            expected_epoch,
            generation,
        )?;
        if let Err(error) = save_client_sync_scope_registry_to_disk(dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate;
        Ok(principal)
    }

    /// One-time native first-owner bootstrap for profile-scoped ClientSync.
    /// The renderer submits an import snapshot and a newly chosen PIN only
    /// after explicit owner confirmation. Native hashes the PIN and persists
    /// the verifier with the registry; later calls cannot replace it.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) async fn bootstrap_client_sync_profile_authority(
        &self,
        profiles: Vec<ClientSyncHostProfile>,
        owner_pin: &str,
        owner_pin_confirmation: &str,
    ) -> Result<ClientSyncProfileAuthorityStatus, &'static str> {
        if owner_pin != owner_pin_confirmation {
            return Err("owner_pin_mismatch");
        }
        let pin = crate::pin::hash_pin(owner_pin).map_err(|_| "invalid_owner_pin")?;
        let identities = checked_client_sync_profiles(profiles)?;
        let _profile_fence = self.profile_scope_lock.write().await;
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.as_ref().ok_or("persistence_unavailable")?;
        let mut candidate = state.client_sync_scopes.clone();
        if candidate.owner_pin.is_some()
            || !candidate.principals.is_empty()
            || candidate.host_profile_generation.is_some()
        {
            return Err("profile_authority_already_initialized");
        }
        candidate.owner_pin = Some(serde_json::to_value(pin).map_err(|_| "owner_pin_unavailable")?);
        candidate.publish_host_profiles(1, identities)?;
        if let Err(error) = save_client_sync_scope_registry_to_disk(dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate.clone();
        let legacy_available = remote_library_has_data(&state.library);
        Ok(client_sync_profile_authority_status(
            &candidate,
            legacy_available,
        ))
    }

    /// The owner explicitly refreshes the native profile snapshot after local
    /// profile add/remove. A valid native owner PIN is required, and owner
    /// identity cannot be silently deleted or recreated under the same ID.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) async fn refresh_client_sync_owner_profiles(
        &self,
        owner_pin: &str,
        expected_generation: Option<u64>,
        profiles: Vec<ClientSyncHostProfile>,
    ) -> Result<ClientSyncProfileAuthorityStatus, &'static str> {
        let identities = checked_client_sync_profiles(profiles)?;
        let _profile_fence = self.profile_scope_lock.write().await;
        let device_ids = {
            let state = self.inner.lock().await;
            let mut ids: Vec<String> = state
                .client_sync_scopes
                .principals
                .keys()
                .cloned()
                .collect();
            ids.sort();
            ids
        };
        let mut fences = Vec::with_capacity(device_ids.len());
        for id in device_ids {
            fences.push(self.device_command_lock(&id).await.write_owned().await);
        }
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.clone().ok_or("persistence_unavailable")?;
        let mut candidate = state.client_sync_scopes.clone();
        verify_client_sync_owner_pin(&mut state, &candidate, owner_pin)?;
        if candidate.host_profile_generation != expected_generation {
            return Err("stale_profile_registry");
        }
        let generation = candidate
            .host_profile_generation
            .unwrap_or(0)
            .checked_add(1)
            .ok_or("profile_generation_exhausted")?;
        candidate.publish_host_profiles(generation, identities)?;
        if let Err(error) = save_client_sync_scope_registry_to_disk(&dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate.clone();
        let legacy_available = remote_library_has_data(&state.library);
        Ok(client_sync_profile_authority_status(
            &candidate,
            legacy_available,
        ))
    }

    /// Local profile deletion may only reduce ClientSync access. This
    /// idempotent revocation-only notification fences the exact profile
    /// identity before renderer deletion; it never deletes per-profile data.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) async fn retire_client_sync_profile(
        &self,
        profile_id: &str,
        profile_created_at: u64,
    ) -> Result<bool, &'static str> {
        let _profile_fence = self.profile_scope_lock.write().await;
        let device_ids = {
            let state = self.inner.lock().await;
            state
                .client_sync_scopes
                .principals
                .iter()
                .filter_map(|(device, principal)| {
                    (principal.profile_id == profile_id
                        && principal.profile_created_at == profile_created_at)
                        .then_some(device.clone())
                })
                .collect::<Vec<_>>()
        };
        let mut fences = Vec::with_capacity(device_ids.len());
        for id in device_ids {
            fences.push(self.device_command_lock(&id).await.write_owned().await);
        }
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        if state.client_sync_scopes.owner_pin.is_none() {
            return Ok(true);
        }
        if !state
            .client_sync_scopes
            .host_profiles
            .iter()
            .any(|profile| profile.id == profile_id && profile.created_at == profile_created_at)
        {
            return Ok(true);
        }
        let dir = state.data_dir.as_ref().ok_or("persistence_unavailable")?;
        let generation = state
            .client_sync_scopes
            .host_profile_generation
            .unwrap_or(0)
            .checked_add(1)
            .ok_or("profile_generation_exhausted")?;
        let profiles = state
            .client_sync_scopes
            .host_profiles
            .iter()
            .filter(|profile| {
                !(profile.id == profile_id && profile.created_at == profile_created_at)
            })
            .cloned()
            .collect();
        let mut candidate = state.client_sync_scopes.clone();
        candidate.publish_host_profiles(generation, profiles)?;
        if let Err(error) = save_client_sync_scope_registry_to_disk(dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate;
        Ok(true)
    }

    /// Owner-authenticated, profile-list refresh and device bind are one
    /// transaction under the profile and device fences. No requested profile
    /// ID is trusted unless it is in the owner-authenticated snapshot.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) async fn owner_bind_client_sync_device(
        &self,
        owner_pin: &str,
        device_id: &str,
        profile_id: &str,
        profiles: Vec<ClientSyncHostProfile>,
        expected_generation: Option<u64>,
        expected_epoch: Option<u64>,
    ) -> Result<ClientSyncPrincipal, &'static str> {
        let identities = checked_client_sync_profiles(profiles)?;
        let _profile_fence = self.profile_scope_lock.write().await;
        let dispatch_lock = self.device_command_lock(device_id).await;
        let _device_fence = dispatch_lock.write_owned().await;
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.clone().ok_or("persistence_unavailable")?;
        if state.revoking_devices.contains(device_id) {
            return Err("device_unavailable");
        }
        if !state.trusted_devices.iter().any(|device| {
            device.id == device_id
                && !device.revoked
                && device.capabilities.contains(&DeviceCapability::ClientSync)
        }) {
            return Err("device_unavailable");
        }
        let mut candidate = state.client_sync_scopes.clone();
        verify_client_sync_owner_pin(&mut state, &candidate, owner_pin)?;
        if candidate.host_profile_generation != expected_generation {
            return Err("stale_profile_registry");
        }
        let generation = candidate
            .host_profile_generation
            .unwrap_or(0)
            .checked_add(1)
            .ok_or("profile_generation_exhausted")?;
        candidate.publish_host_profiles(generation, identities)?;
        let target = candidate
            .host_profiles
            .iter()
            .find(|profile| profile.id == profile_id)
            .cloned()
            .ok_or("profile_unavailable")?;
        let binding_generation = self
            .client_sync_binding_generation
            .as_deref()
            .ok_or("scope_generation_unavailable")?;
        let principal = candidate.bind_owner_approved(
            device_id,
            profile_id,
            target.created_at,
            generation,
            expected_epoch,
            binding_generation,
        )?;
        if let Err(error) = save_client_sync_scope_registry_to_disk(&dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate;
        Ok(principal)
    }

    /// Copies, never moves, the old singleton personal library into one
    /// owner-selected profile. A nonempty profile library is never overwritten.
    #[cfg(any(feature = "desktop", test))]
    pub(crate) async fn migrate_legacy_client_sync_library(
        &self,
        owner_pin: &str,
        profile_id: &str,
        profile_created_at: u64,
        expected_generation: Option<u64>,
    ) -> Result<ClientSyncProfileAuthorityStatus, &'static str> {
        let _profile_fence = self.profile_scope_lock.write().await;
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.clone().ok_or("persistence_unavailable")?;
        let mut candidate = state.client_sync_scopes.clone();
        verify_client_sync_owner_pin(&mut state, &candidate, owner_pin)?;
        if candidate.host_profile_generation != expected_generation {
            return Err("stale_profile_registry");
        }
        if candidate.legacy_migrated_to.is_some() {
            return Err("legacy_library_already_migrated");
        }
        let profile = candidate
            .host_profiles
            .iter()
            .find(|profile| profile.id == profile_id && profile.created_at == profile_created_at)
            .cloned()
            .ok_or("profile_unavailable")?;
        if !remote_library_has_data(&state.library) {
            return Err("legacy_library_empty");
        }
        let key = client_sync_profile_storage_key(&profile.id, profile.created_at);
        if candidate
            .libraries
            .get(&key)
            .is_some_and(remote_library_has_data)
        {
            return Err("profile_library_not_empty");
        }
        candidate
            .libraries
            .insert(key.clone(), state.library.clone());
        candidate.legacy_migrated_to = Some(key);
        if let Err(error) = save_client_sync_scope_registry_to_disk(&dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate.clone();
        Ok(client_sync_profile_authority_status(&candidate, false))
    }

    #[cfg(any(feature = "desktop", test))]
    pub(crate) async fn client_sync_profile_authority_status(
        &self,
    ) -> ClientSyncProfileAuthorityStatus {
        let _profile_fence = self.profile_scope_lock.read().await;
        let state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return ClientSyncProfileAuthorityStatus {
                available: false,
                configured: false,
                generation: None,
                profiles: Vec::new(),
                legacy_library_available: false,
            };
        }
        let mut status = client_sync_profile_authority_status(
            &state.client_sync_scopes,
            remote_library_has_data(&state.library),
        );
        status.available = !cfg!(windows) && state.data_dir.is_some();
        status
    }

    #[cfg(any(feature = "desktop", test))]
    pub(crate) async fn client_sync_device_profile_bindings(
        &self,
    ) -> Vec<ClientSyncDeviceProfileBinding> {
        let _profile_fence = self.profile_scope_lock.read().await;
        let state = self.inner.lock().await;
        state
            .client_sync_scopes
            .principals
            .iter()
            .map(|(device_id, principal)| ClientSyncDeviceProfileBinding {
                device_id: device_id.clone(),
                profile_id: principal.profile_id.clone(),
                profile_created_at: principal.profile_created_at,
                epoch: principal.epoch,
            })
            .collect()
    }

    /// Resolve scope from the authenticated server-side device identity. A
    /// caller-supplied profile ID is never accepted as authority.
    #[allow(dead_code)]
    pub(crate) async fn client_sync_scope_for_authenticated_device(
        &self,
        authenticated_device_id: &str,
    ) -> Option<ClientSyncPrincipal> {
        let _profile_fence = self.profile_scope_lock.read().await;
        let state = self.inner.lock().await;
        if !state.client_sync_scopes_readable
            || !state.trusted_devices.iter().any(|device| {
                device.id == authenticated_device_id
                    && !device.revoked
                    && device.capabilities.contains(&DeviceCapability::ClientSync)
            })
        {
            return None;
        }
        state
            .client_sync_scopes
            .principal_for_device(authenticated_device_id)
            .cloned()
    }

    async fn client_sync_sse_admission(
        &self,
        subscriber_id: u64,
    ) -> Option<(String, String, ClientSyncPrincipal)> {
        let state = self.inner.lock().await;
        let (_, device_id, _) = state
            .sse_senders
            .iter()
            .find(|(id, _, _)| *id == subscriber_id)?;
        if state.revoking_devices.contains(device_id) {
            return None;
        }
        let principal = state
            .sse_client_sync_principals
            .get(&subscriber_id)?
            .clone();
        let device = state.trusted_devices.iter().find(|device| {
            device.id == *device_id
                && !device.revoked
                && device.capabilities.contains(&DeviceCapability::ClientSync)
        })?;
        Some((device.id.clone(), device.auth_token.clone(), principal))
    }

    /// Enqueue a personal sync event only for live subscribers bound to the
    /// exact current profile principal. Delivery is re-admitted by the SSE
    /// writer and retains its fences through the socket write.
    async fn broadcast_client_sync_event(
        &self,
        principal: &ClientSyncPrincipal,
        event_type: &str,
        data: serde_json::Value,
    ) {
        let envelope =
            serde_json::json!({ "type": event_type, "data": data, "timestamp": now_unix_secs() });
        let Ok(json) = serde_json::to_string(&envelope) else {
            return;
        };
        let message = format!("data: {json}\n\n");
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return;
        }
        let subscribers: HashSet<u64> = state
            .sse_senders
            .iter()
            .filter_map(|(id, device_id, _)| {
                (state.sse_client_sync_principals.get(id) == Some(principal)
                    && state.client_sync_scopes.principal_for_device(device_id) == Some(principal)
                    && state.trusted_devices.iter().any(|device| {
                        device.id == *device_id
                            && !device.revoked
                            && device.capabilities.contains(&DeviceCapability::ClientSync)
                    }))
                .then_some(*id)
            })
            .collect();
        state.sse_senders.retain(|(id, _, sender)| {
            !subscribers.contains(id) || sender.try_send(message.clone()).is_ok()
        });
    }

    #[cfg(any(test, feature = "syncplay-room-membership"))]
    async fn broadcast_syncplay_room_event(
        &self,
        room_id: &str,
        generation: u64,
        data: serde_json::Value,
    ) {
        let envelope = serde_json::json!({
            "type": "syncplay_room",
            "data": data,
            "timestamp": now_unix_secs()
        });
        let Ok(json) = serde_json::to_string(&envelope) else {
            return;
        };
        let message = format!("data: {json}\n\n");
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return;
        }
        let Some(room) = state.syncplay_rooms.rooms.get(room_id) else {
            return;
        };
        if room.generation != generation {
            return;
        }
        let media_id = data.get("mediaId").and_then(|value| value.as_str());
        let subscribers: HashSet<u64> = state
            .sse_senders
            .iter()
            .filter_map(|(id, device_id, _)| {
                let Some(principal) = room.members.get(device_id) else {
                    return None;
                };
                (state.sse_client_sync_principals.get(id) == Some(principal)
                    && room.permits_delivery(
                        media_id,
                        device_id,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    && syncplay_device_principal_is_current(
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                        device_id,
                        principal,
                    ))
                .then_some(*id)
            })
            .collect();
        state.sse_senders.retain(|(id, _, sender)| {
            !subscribers.contains(id) || sender.try_send(message.clone()).is_ok()
        });
    }

    #[cfg(any(test, feature = "syncplay-room-membership"))]
    async fn syncplay_room_sse_delivery_is_current(
        &self,
        subscriber_id: u64,
        principal: &ClientSyncPrincipal,
        room_id: &str,
        generation: u64,
        kind: &str,
        media_id: Option<&str>,
    ) -> bool {
        let state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return false;
        }
        let Some((_, device_id, _)) = state
            .sse_senders
            .iter()
            .find(|(id, _, _)| *id == subscriber_id)
        else {
            return false;
        };
        let Some(room) = state.syncplay_rooms.rooms.get(room_id) else {
            return false;
        };
        let closed = room.closed_at.is_some();
        if room
            .closed_at
            .is_some_and(|closed_at| closed_at.elapsed() >= SYNCPLAY_CLOSED_ROOM_TTL)
        {
            return false;
        }
        room.generation == generation
            && room.permits_delivery(
                media_id,
                device_id,
                &state.client_sync_scopes,
                &state.trusted_devices,
                &state.revoking_devices,
            )
            && state.sse_client_sync_principals.get(&subscriber_id) == Some(principal)
            && room.members.get(device_id) == Some(principal)
            && syncplay_device_principal_is_current(
                &state.client_sync_scopes,
                &state.trusted_devices,
                &state.revoking_devices,
                device_id,
                principal,
            )
            && if kind == "room_closed" {
                closed
            } else {
                !closed
            }
    }

    /// Read the profile library admitted by the current authenticated device
    /// principal and epoch. A stale queued request cannot read a new profile.
    #[allow(dead_code)]
    pub(crate) async fn read_client_sync_library_for_device(
        &self,
        authenticated_device_id: &str,
        auth_token: Option<&str>,
        principal: &ClientSyncPrincipal,
    ) -> Result<
        (
            RemoteLibrarySummary,
            OwnedRwLockReadGuard<()>,
            OwnedRwLockReadGuard<()>,
        ),
        &'static str,
    > {
        let profile_fence = self.profile_scope_lock.clone().read_owned().await;
        let (dispatch_fence, _) = self
            .admit_device_command(
                authenticated_device_id,
                auth_token,
                &[DeviceCapability::ClientSync],
            )
            .await
            .map_err(|_| "device_unavailable")?;
        let state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        if state.data_dir.is_none() {
            return Err("persistence_unavailable");
        }
        let device = state
            .trusted_devices
            .iter()
            .find(|device| device.id == authenticated_device_id && !device.revoked)
            .ok_or("device_unavailable")?;
        if !device.capabilities.contains(&DeviceCapability::ClientSync) {
            return Err("capability_missing");
        }
        let current = state
            .client_sync_scopes
            .principal_for_device(authenticated_device_id)
            .ok_or("unbound")?;
        if current != principal {
            return Err("stale_scope");
        }
        let library = state
            .client_sync_scopes
            .library_for_device(authenticated_device_id, principal)
            .cloned()
            .ok_or("profile_library_unavailable")?;
        // Route code must retain both guards until the complete response write
        // finishes. Rebind/revoke and profile retirement take the writer fence.
        Ok((library, profile_fence, dispatch_fence))
    }

    /// Admission predicate for a queued profile event. Callers must keep the
    /// returned read lease through delivery; a later rebind/revoke takes the
    /// same device writer fence and therefore waits for admitted delivery.
    #[allow(dead_code)]
    pub(crate) async fn admit_client_sync_event_for_device(
        &self,
        authenticated_device_id: &str,
        auth_token: Option<&str>,
        principal: &ClientSyncPrincipal,
    ) -> Result<(OwnedRwLockReadGuard<()>, OwnedRwLockReadGuard<()>), &'static str> {
        let profile_fence = self.profile_scope_lock.clone().read_owned().await;
        let (guard, _) = self
            .admit_device_command(
                authenticated_device_id,
                auth_token,
                &[DeviceCapability::ClientSync],
            )
            .await
            .map_err(|_| "device_unavailable")?;
        let state = self.inner.lock().await;
        if !state.client_sync_scopes_readable
            || !state
                .client_sync_scopes
                .event_scope_is_current(authenticated_device_id, principal.epoch)
            || state
                .client_sync_scopes
                .principal_for_device(authenticated_device_id)
                != Some(principal)
        {
            return Err("stale_scope");
        }
        Ok((profile_fence, guard))
    }

    #[cfg(any(test, feature = "syncplay-room-membership"))]
    async fn admit_syncplay_room_action_for_device(
        &self,
        authenticated_device_id: &str,
        auth_token: Option<&str>,
        principal: &ClientSyncPrincipal,
    ) -> Result<(OwnedRwLockReadGuard<()>, OwnedRwLockReadGuard<()>), &'static str> {
        let profile_fence = self.profile_scope_lock.clone().read_owned().await;
        let (device_fence, _) = self
            .admit_device_command(
                authenticated_device_id,
                auth_token,
                &[
                    DeviceCapability::ClientSync,
                    DeviceCapability::PlaybackControl,
                ],
            )
            .await
            .map_err(|_| "device_unavailable")?;
        let state = self.inner.lock().await;
        if !state.client_sync_scopes_readable
            || !state
                .client_sync_scopes
                .event_scope_is_current(authenticated_device_id, principal.epoch)
            || state
                .client_sync_scopes
                .principal_for_device(authenticated_device_id)
                != Some(principal)
        {
            return Err("stale_scope");
        }
        Ok((profile_fence, device_fence))
    }

    /// Replace only the library selected by the current server-owned
    /// principal. The expected epoch is checked while holding the same lock as
    /// the write and the new profile data is persisted before publication.
    #[allow(dead_code)]
    pub(crate) async fn replace_client_sync_library_for_device(
        &self,
        authenticated_device_id: &str,
        auth_token: Option<&str>,
        principal: &ClientSyncPrincipal,
        library: RemoteLibrarySummary,
    ) -> Result<(), &'static str> {
        let _profile_fence = self.profile_scope_lock.read().await;
        let (_dispatch_fence, _) = self
            .admit_device_command(
                authenticated_device_id,
                auth_token,
                &[DeviceCapability::ClientSync],
            )
            .await
            .map_err(|_| "device_unavailable")?;
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.as_ref().ok_or("persistence_unavailable")?;
        let device = state
            .trusted_devices
            .iter()
            .find(|device| device.id == authenticated_device_id && !device.revoked)
            .ok_or("device_unavailable")?;
        if !device.capabilities.contains(&DeviceCapability::ClientSync) {
            return Err("capability_missing");
        }
        let mut candidate = state.client_sync_scopes.clone();
        candidate.replace_library_for_device(authenticated_device_id, principal, library)?;
        if candidate.principal_for_device(authenticated_device_id) != Some(principal) {
            return Err("stale_scope");
        }
        if let Err(error) = save_client_sync_scope_registry_to_disk(dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate;
        Ok(())
    }

    /// Apply one authenticated ClientSync mutation to the library owned by the
    /// exact current principal. Keep both fences in the returned lease until
    /// the caller has finished its complete HTTP response write.
    #[allow(dead_code)]
    pub(crate) async fn mutate_client_sync_library_for_device<F, R>(
        &self,
        authenticated_device_id: &str,
        auth_token: Option<&str>,
        principal: &ClientSyncPrincipal,
        mutate: F,
    ) -> Result<(R, OwnedRwLockReadGuard<()>, OwnedRwLockReadGuard<()>), &'static str>
    where
        F: FnOnce(&mut RemoteLibrarySummary) -> R,
    {
        let profile_fence = self.profile_scope_lock.clone().read_owned().await;
        let (device_fence, _) = self
            .admit_device_command(
                authenticated_device_id,
                auth_token,
                &[DeviceCapability::ClientSync],
            )
            .await
            .map_err(|_| "device_unavailable")?;
        let mut state = self.inner.lock().await;
        if !state.client_sync_scopes_readable {
            return Err("scope_store_unavailable");
        }
        let dir = state.data_dir.as_ref().ok_or("persistence_unavailable")?;
        let device = state
            .trusted_devices
            .iter()
            .find(|device| device.id == authenticated_device_id && !device.revoked)
            .ok_or("device_unavailable")?;
        if !device.capabilities.contains(&DeviceCapability::ClientSync) {
            return Err("capability_missing");
        }
        if state
            .client_sync_scopes
            .principal_for_device(authenticated_device_id)
            != Some(principal)
        {
            return Err("stale_scope");
        }
        let key =
            client_sync_profile_storage_key(&principal.profile_id, principal.profile_created_at);
        let mut candidate = state.client_sync_scopes.clone();
        let library = candidate
            .libraries
            .get_mut(&key)
            .ok_or("profile_library_unavailable")?;
        if !candidate.host_profiles.iter().any(|profile| {
            profile.id == principal.profile_id && profile.created_at == principal.profile_created_at
        }) {
            return Err("profile_retired");
        }
        let result = mutate(library);
        if let Err(error) = save_client_sync_scope_registry_to_disk(dir, &candidate) {
            let code = client_sync_scope_save_failure(&mut state, error);
            return Err(code);
        }
        state.client_sync_scopes = candidate;
        Ok((result, profile_fence, device_fence))
    }

    pub async fn update_epg(&self, mut programmes: Vec<RemoteEpgProgramme>) {
        if programmes.len() > 25_000 {
            programmes.truncate(25_000);
        }
        let mut state = self.inner.lock().await;
        if let Some(ownership) = state.channel_ownership.as_ref() {
            // Late ready-owner EPG writes cannot resurrect a retired channel.
            // Keep a still-unresolved peer's last admitted EPG, not a fake empty.
            let is_pending = |id: &str| {
                ownership
                    .by_member
                    .get(id)
                    .is_some_and(|owner| ownership.pending.contains(owner))
            };
            programmes.retain(|programme| {
                ownership.by_member.contains_key(&programme.channel_id)
                    && !is_pending(&programme.channel_id)
            });
            let mut retained: Vec<_> = state
                .epg
                .iter()
                .filter(|programme| is_pending(&programme.channel_id))
                .cloned()
                .collect();
            retained.truncate(25_000);
            retained.extend(programmes.into_iter().take(25_000 - retained.len()));
            state.epg = retained;
        } else {
            state.epg = programmes;
        }
    }

    #[allow(dead_code)]
    pub async fn get_epg(&self) -> Vec<RemoteEpgProgramme> {
        let state = self.inner.lock().await;
        state.epg.clone()
    }

    // The same lock protects the owner transition, catalogue and artwork
    // admission. A pending provider may retain only its own last-good listing.
    pub(crate) async fn update_renderer_media(&self, update: RemoteMediaUpdate) -> Option<u64> {
        let mut state = self.inner.lock().await;
        match update {
            RemoteMediaUpdate::Bind { owner } => {
                let owner = owner.filter(|key| !key.is_empty() && key.len() <= 256);
                if owner.is_none() || state.media_owner != owner {
                    state.media.clear();
                    state.artwork_publication = Arc::new(());
                }
                state.media_owner = None;
                state.media_generation = state.media_generation.checked_add(1)?;
                state.media_owner = owner;
                // Zero acknowledges retirement only. It is never a write token.
                Some(if state.media_owner.is_some() {
                    state.media_generation
                } else {
                    0
                })
            }
            RemoteMediaUpdate::Replace {
                generation,
                mut media,
            } => {
                if state.media_owner.is_none() || state.media_generation != generation {
                    return None;
                }
                media.truncate(10_000);
                state.media = media;
                state.artwork_publication = Arc::new(());
                Some(generation)
            }
        }
    }

    // Headless hosts publish a server-owned catalogue without a renderer.
    pub async fn update_media(&self, mut items: Vec<RemoteMediaItem>) {
        if items.len() > 10_000 {
            items.truncate(10_000);
        }
        let mut state = self.inner.lock().await;
        state.media = items;
        state.artwork_publication = Arc::new(());
    }

    #[allow(dead_code)]
    pub async fn get_media(&self) -> Vec<RemoteMediaItem> {
        let state = self.inner.lock().await;
        state.media.clone()
    }

    /// Registers server-internal local media roots and file/artwork paths (never serialized to clients).
    pub async fn update_local_media_paths(
        &self,
        roots: Vec<PathBuf>,
        media_files: HashMap<String, PathBuf>,
        artwork_files: HashMap<String, PathBuf>,
    ) {
        let mut state = self.inner.lock().await;
        state.local_media_roots = roots;
        state.local_media_files = media_files;
        state.local_artwork_files = artwork_files;
        state.artwork_publication = Arc::new(());
    }

    pub async fn update_playback_state(&self, new_state: RemotePlaybackState) {
        let mut state = self.inner.lock().await;
        state.playback_state = new_state.clone();

        // Broadcast to SSE streams
        if let Ok(json) = serde_json::to_string(&new_state) {
            let msg = format!("data: {json}\n\n");
            state
                .sse_senders
                .retain(|(_, _, sender)| sender.try_send(msg.clone()).is_ok());
        }
    }

    pub async fn start<F>(
        &self,
        port: Option<u16>,
        custom_pin: Option<String>,
        on_command: F,
    ) -> Result<RemoteServerStatus, String>
    where
        F: Fn(RemoteCommandEvent) + Send + Sync + 'static,
    {
        let _lifecycle = self.lifecycle.lock().await;
        let mut state = self.inner.lock().await;
        if state.running {
            let server_url = format!("https://{}:{}", state.local_ip, state.port);
            let active_count = state
                .trusted_devices
                .iter()
                .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
                .count();
            return Ok(RemoteServerStatus {
                running: true,
                port: state.port,
                local_ip: state.local_ip.clone(),
                pairing_pin: state.pairing_pin.clone(),
                server_url,
                tls_fingerprint: state.tls_fingerprint.clone(),
                connected_clients: active_count,
                mode: state.mode,
                trusted_devices_count: state.trusted_devices.len(),
            });
        }

        let chosen_port = port.unwrap_or(state.port);
        if chosen_port == 0 {
            return Err("Server port must be greater than zero.".to_string());
        }
        let mut cfg_changed = false;
        if let Some(pin) = custom_pin {
            if pin.trim().len() >= 4 {
                state.pairing_pin = pin.trim().to_string();
                cfg_changed = true;
            }
        }
        if state.pairing_pin.trim().len() < 4 {
            return Err("Secure pairing credentials are unavailable.".to_string());
        }
        if state.port != chosen_port {
            state.port = chosen_port;
            cfg_changed = true;
        }
        if cfg_changed {
            persist_platform_config(&state);
        }
        state.local_ip = detect_local_ip();
        let (acceptor, fingerprint) =
            create_tls_acceptor(state.data_dir.as_deref(), &state.local_ip)?;
        state.tls_fingerprint = fingerprint;

        let bind_addr = SocketAddr::from(([0, 0, 0, 0], chosen_port));
        let listener = TcpListener::bind(bind_addr)
            .await
            .map_err(|e| format!("Failed to bind server on port {chosen_port}: {e}"))?;

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel();
        let (shutdown_done_tx, shutdown_done_rx) = oneshot::channel();
        state.shutdown_tx = Some(shutdown_tx);
        state.shutdown_done_rx = Some(shutdown_done_rx);
        state.running = true;

        let server_manager_clone = self.clone();
        let on_command_arc = Arc::new(on_command);
        let connection_slots = Arc::new(tokio::sync::Semaphore::new(MAX_ACTIVE_CONNECTIONS));

        tokio::spawn(async move {
            let mut connections = tokio::task::JoinSet::new();
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        break;
                    }
                    Some(_) = connections.join_next(), if !connections.is_empty() => {}
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, addr)) => {
                                if let Ok(permit) = connection_slots.clone().try_acquire_owned() {
                                    let mgr = server_manager_clone.clone();
                                    let cmd_cb = on_command_arc.clone();
                                    let acceptor = acceptor.clone();
                                    connections.spawn(async move {
                                        let _permit = permit;
                                        let local_addr = stream.local_addr().ok();
                                        let Ok(ssl) = Ssl::new(acceptor.context()) else { return; };
                                        let Ok(mut tls_stream) = tokio_openssl::SslStream::new(ssl, stream) else { return; };
                                        let handshake = tokio::time::timeout(
                                            TLS_HANDSHAKE_TIMEOUT,
                                            std::pin::Pin::new(&mut tls_stream).accept(),
                                        ).await;
                                        if matches!(handshake, Ok(Ok(()))) {
                                            let _ = tokio::time::timeout(
                                                REMOTE_REQUEST_TIMEOUT,
                                                handle_connection(tls_stream, addr, local_addr, mgr, cmd_cb),
                                            ).await;
                                        }
                                    });
                                }
                            }
                            Err(_) => {
                                break;
                            }
                        }
                    }
                }
            }
            connections.abort_all();
            while connections.join_next().await.is_some() {}
            let _ = shutdown_done_tx.send(());
        });

        // Start UDP LAN Discovery Beacon
        let (beacon_tx, mut beacon_rx) = oneshot::channel();
        state.beacon_shutdown_tx = Some(beacon_tx);
        let beacon_ip = state.local_ip.clone();
        let beacon_port = state.port;

        tokio::spawn(async move {
            let socket = match UdpSocket::bind("0.0.0.0:0") {
                Ok(s) => {
                    let _ = s.set_broadcast(true);
                    s
                }
                Err(_) => return,
            };
            let broadcast_addr = SocketAddr::new(
                IpAddr::V4(Ipv4Addr::new(255, 255, 255, 255)),
                DEFAULT_DISCOVERY_PORT,
            );
            let beacon_payload = format!(
                r#"{{"name":"Kinora Media Server","ip":"{}","port":{},"version":"{}","mode":"server"}}"#,
                beacon_ip,
                beacon_port,
                env!("CARGO_PKG_VERSION")
            );
            let beacon_bytes = format!("KINORA_BEACON_V1:{beacon_payload}").into_bytes();

            loop {
                let _ = socket.send_to(&beacon_bytes, broadcast_addr);
                tokio::select! {
                    _ = &mut beacon_rx => {
                        break;
                    }
                    _ = tokio::time::sleep(Duration::from_secs(10)) => {}
                }
            }
        });

        let server_url = format!("https://{}:{}", state.local_ip, state.port);
        let active_count = state
            .trusted_devices
            .iter()
            .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
            .count();
        Ok(RemoteServerStatus {
            running: true,
            port: state.port,
            local_ip: state.local_ip.clone(),
            pairing_pin: state.pairing_pin.clone(),
            server_url,
            tls_fingerprint: state.tls_fingerprint.clone(),
            connected_clients: active_count,
            mode: state.mode,
            trusted_devices_count: state.trusted_devices.len(),
        })
    }

    pub async fn stop(&self) {
        let _lifecycle = self.lifecycle.lock().await;
        let (shutdown_tx, shutdown_done_rx, beacon_shutdown_tx) = {
            let mut state = self.inner.lock().await;
            state.running = false;
            state.sse_senders.clear();
            state.sse_client_sync_principals.clear();
            state.sse_controls.clear();
            (
                state.shutdown_tx.take(),
                state.shutdown_done_rx.take(),
                state.beacon_shutdown_tx.take(),
            )
        };
        if let Some(tx) = shutdown_tx {
            let _ = tx.send(());
        }
        if let Some(rx) = shutdown_done_rx {
            let _ = rx.await;
        }
        if let Some(btx) = beacon_shutdown_tx {
            let _ = btx.send(());
        }
    }
}

fn generate_pairing_pin_with<E>(
    fill: impl FnOnce(&mut [u8]) -> Result<(), E>,
) -> Result<String, E> {
    let mut bytes = [0u8; 2];
    fill(&mut bytes)?;
    let num = (u16::from_be_bytes(bytes) % 9000) + 1000;
    Ok(num.to_string())
}

fn create_tls_acceptor(
    data_dir: Option<&Path>,
    ip: &str,
) -> Result<(Arc<SslAcceptor>, String), String> {
    let (cert, key) = if let Some(dir) = data_dir {
        let dir = dir.join("remote-tls");
        let cert_path = dir.join("certificate.pem");
        let key_path = dir.join("private-key.pem");
        match (fs::read(&cert_path), fs::read(&key_path)) {
            (Ok(cert), Ok(key)) => (cert, key),
            _ => {
                let (cert, key) = generate_tls_pair(ip)?;
                crate::sources::write_atomically(&dir, "certificate.pem", &cert)
                    .and_then(|_| crate::sources::write_atomically(&dir, "private-key.pem", &key))
                    .map_err(|_| "Unable to save secure remote access certificate.".to_string())?;
                (cert, key)
            }
        }
    } else {
        generate_tls_pair(ip)?
    };
    let certificate =
        X509::from_pem(&cert).map_err(|_| "Remote access certificate is invalid.".to_string())?;
    let private_key = PKey::private_key_from_pem(&key)
        .map_err(|_| "Remote access key is invalid.".to_string())?;
    let fingerprint = certificate
        .digest(MessageDigest::sha256())
        .map_err(|_| "Unable to fingerprint remote access certificate.".to_string())?
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":");
    let mut builder = SslAcceptor::mozilla_intermediate(SslMethod::tls())
        .map_err(|_| "Unable to initialize secure remote access.".to_string())?;
    builder
        .set_certificate(&certificate)
        .map_err(|_| "Unable to configure remote access certificate.".to_string())?;
    builder
        .set_private_key(&private_key)
        .map_err(|_| "Unable to configure remote access key.".to_string())?;
    builder
        .check_private_key()
        .map_err(|_| "Remote access certificate key does not match.".to_string())?;
    Ok((Arc::new(builder.build()), fingerprint))
}

fn generate_tls_pair(ip: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let key = PKey::from_rsa(
        Rsa::generate(2048).map_err(|_| "Unable to generate remote access key.".to_string())?,
    )
    .map_err(|_| "Unable to initialize remote access key.".to_string())?;
    let mut name = X509NameBuilder::new()
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    name.append_entry_by_text("CN", "Kinora Media Server")
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    let name = name.build();
    let mut builder =
        X509::builder().map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .set_version(2)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .set_subject_name(&name)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .set_issuer_name(&name)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .set_pubkey(&key)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    let not_before = openssl::asn1::Asn1Time::days_from_now(0)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    let not_after = openssl::asn1::Asn1Time::days_from_now(3650)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .set_not_before(&not_before)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .set_not_after(&not_after)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    let mut san = SubjectAlternativeName::new();
    san.ip(ip);
    san.ip("127.0.0.1");
    let san = san
        .build(&builder.x509v3_context(None, None))
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .append_extension(san)
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .append_extension(
            BasicConstraints::new()
                .critical()
                .ca()
                .build()
                .map_err(|_| "Unable to create remote access certificate.".to_string())?,
        )
        .map_err(|_| "Unable to create remote access certificate.".to_string())?;
    builder
        .sign(&key, MessageDigest::sha256())
        .map_err(|_| "Unable to sign remote access certificate.".to_string())?;
    Ok((
        builder
            .build()
            .to_pem()
            .map_err(|_| "Unable to encode remote access certificate.".to_string())?,
        key.private_key_to_pem_pkcs8()
            .map_err(|_| "Unable to encode remote access key.".to_string())?,
    ))
}

pub fn generate_pairing_pin() -> Result<String, getrandom::Error> {
    generate_pairing_pin_with(getrandom::fill)
}

fn generate_auth_token_with<E>(fill: impl FnOnce(&mut [u8]) -> Result<(), E>) -> Result<String, E> {
    let mut bytes = [0u8; 16];
    fill(&mut bytes)?;
    let mut hex = String::with_capacity(32);
    for b in bytes {
        hex.push_str(&format!("{:02x}", b));
    }
    Ok(hex)
}

pub fn generate_auth_token() -> Result<String, getrandom::Error> {
    generate_auth_token_with(getrandom::fill)
}

fn generate_device_id_with<E>(fill: impl FnOnce(&mut [u8]) -> Result<(), E>) -> Result<String, E> {
    let mut bytes = [0u8; 8];
    fill(&mut bytes)?;
    let mut hex = String::with_capacity(20);
    hex.push_str("dev-");
    for b in bytes {
        hex.push_str(&format!("{:02x}", b));
    }
    Ok(hex)
}

pub fn generate_device_id() -> Result<String, getrandom::Error> {
    generate_device_id_with(getrandom::fill)
}

pub fn detect_local_ip() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(local_addr) = socket.local_addr() {
                let ip = local_addr.ip();
                if let IpAddr::V4(ipv4) = ip {
                    if !ipv4.is_loopback() {
                        return ipv4.to_string();
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum DiscoveryError {
    Bind,
    Receive,
    InvalidBeacon,
    Worker,
}

pub(crate) async fn discover_servers_on_lan(
    timeout_secs: u64,
) -> Result<Vec<DiscoveredServer>, DiscoveryError> {
    tokio::task::spawn_blocking(move || {
        let socket = UdpSocket::bind(format!("0.0.0.0:{DEFAULT_DISCOVERY_PORT}"));
        discover_with_socket(socket, Duration::from_secs(timeout_secs.max(1)))
    })
    .await
    .map_err(|_| DiscoveryError::Worker)?
}

fn discover_with_socket(
    bound: std::io::Result<UdpSocket>,
    timeout: Duration,
) -> Result<Vec<DiscoveredServer>, DiscoveryError> {
    let socket = bound.map_err(|_| DiscoveryError::Bind)?;
    collect_beacons(timeout, |buf, remaining| {
        socket.set_read_timeout(Some(remaining))?;
        socket.recv_from(buf).map(|(len, _)| len)
    })
}

fn collect_beacons(
    timeout: Duration,
    mut receive: impl FnMut(&mut [u8], Duration) -> std::io::Result<usize>,
) -> Result<Vec<DiscoveredServer>, DiscoveryError> {
    use std::io::ErrorKind;
    let mut results = Vec::new();
    let mut seen = HashSet::new();
    let mut malformed = false;
    let mut buf = [0u8; 2048];
    let start = Instant::now();
    loop {
        let remaining = timeout.saturating_sub(start.elapsed());
        if remaining.is_zero() {
            break;
        }
        let len = match receive(&mut buf, remaining) {
            Ok(len) => len,
            Err(err) => match err.kind() {
                ErrorKind::WouldBlock | ErrorKind::TimedOut => break,
                ErrorKind::Interrupted => continue,
                _ => return Err(DiscoveryError::Receive),
            },
        };
        let Some(json) = buf[..len].strip_prefix(b"KINORA_BEACON_V1:") else {
            continue;
        };
        // An unparseable announcement is not a receiver at the default port.
        let Ok(server) = serde_json::from_slice::<DiscoveredServer>(json) else {
            malformed = true;
            continue;
        };
        if server.port == 0 || server.ip.parse::<IpAddr>().is_err() {
            malformed = true;
            continue;
        }
        if seen.insert((server.ip.clone(), server.port)) {
            results.push(server);
        }
    }
    if results.is_empty() && malformed {
        return Err(DiscoveryError::InvalidBeacon);
    }
    Ok(results)
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn record_audit_action(
    log: &mut Vec<AuditedAction>,
    device_id: &str,
    device_name: &str,
    capability: &str,
    action: &str,
    details: &str,
    status: &str,
) {
    let entry = AuditedAction {
        id: format!("aud-{}", now_unix_secs()),
        timestamp: now_unix_secs(),
        device_id: device_id.to_string(),
        device_name: device_name.to_string(),
        capability: capability.to_string(),
        action: action.to_string(),
        details: details.to_string(),
        status: status.to_string(),
    };
    log.push(entry);
    if log.len() > MAX_AUDIT_LOG_ITEMS {
        log.remove(0);
    }
}

fn persist_platform_config(state: &ServerInner) {
    if let Some(ref dir) = state.data_dir {
        let cfg = PlatformConfig {
            mode: state.mode,
            server_url: state.server_client_url.clone(),
            port: Some(state.port),
            pairing_pin: Some(state.pairing_pin.clone()),
        };
        save_platform_config_to_disk(dir, &cfg);
    }
}

fn load_platform_config_from_disk(data_dir: &Path) -> Option<PlatformConfig> {
    let file_path = data_dir.join("platform_config.json");
    let data = fs::read_to_string(file_path).ok()?;
    serde_json::from_str::<PlatformConfig>(&data).ok()
}

fn save_platform_config_to_disk(data_dir: &Path, cfg: &PlatformConfig) {
    let _ = fs::create_dir_all(data_dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(data_dir, fs::Permissions::from_mode(0o700));
    }

    let file_path = data_dir.join("platform_config.json");
    let temp_path = data_dir.join("platform_config.json.tmp");

    if let Ok(json) = serde_json::to_string_pretty(cfg) {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }

        if let Ok(mut file) = options.open(&temp_path) {
            if file.write_all(json.as_bytes()).is_ok() && file.sync_all().is_ok() {
                drop(file);
                let _ = fs::rename(&temp_path, &file_path);
            } else {
                let _ = fs::remove_file(&temp_path);
            }
        }
    }
}

fn load_library_sync_from_disk(data_dir: &Path) -> Option<RemoteLibrarySummary> {
    let file_path = data_dir.join("remote_library_sync.json");
    let data = fs::read_to_string(file_path).ok()?;
    serde_json::from_str::<RemoteLibrarySummary>(&data).ok()
}

fn save_library_sync_to_disk(data_dir: &Path, lib: &RemoteLibrarySummary) {
    let _ = fs::create_dir_all(data_dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(data_dir, fs::Permissions::from_mode(0o700));
    }

    let file_path = data_dir.join("remote_library_sync.json");
    let temp_path = data_dir.join("remote_library_sync.json.tmp");

    if let Ok(json) = serde_json::to_string_pretty(lib) {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }

        if let Ok(mut file) = options.open(&temp_path) {
            if file.write_all(json.as_bytes()).is_ok() && file.sync_all().is_ok() {
                drop(file);
                let _ = fs::rename(&temp_path, &file_path);
            } else {
                let _ = fs::remove_file(&temp_path);
            }
        }
    }
}

fn load_trusted_devices_from_disk(data_dir: &Path) -> Vec<TrustedDevice> {
    let file_path = data_dir.join("devices.json");
    if let Ok(data) = fs::read_to_string(file_path) {
        if let Ok(devices) = serde_json::from_str::<Vec<TrustedDevice>>(&data) {
            return devices;
        }
    }
    Vec::new()
}

fn load_client_sync_scope_registry(data_dir: &Path) -> (ClientSyncScopeRegistry, bool) {
    let file_path = data_dir.join("client_sync_profiles.json");
    let file =
        match crate::sources::open_regular_receipt_file(&file_path, MAX_CLIENT_SYNC_SCOPE_BYTES) {
            Ok(Some(file)) => file,
            Ok(None) => return (ClientSyncScopeRegistry::default(), true),
            Err(_) => return (ClientSyncScopeRegistry::default(), false),
        };
    let mut data = Vec::new();
    if std::io::Read::take(file, MAX_CLIENT_SYNC_SCOPE_BYTES + 1)
        .read_to_end(&mut data)
        .is_err()
        || data.len() as u64 > MAX_CLIENT_SYNC_SCOPE_BYTES
    {
        return (ClientSyncScopeRegistry::default(), false);
    }
    match serde_json::from_slice::<ClientSyncScopeRegistry>(&data) {
        Ok(mut registry)
            if registry.schema_version == current_client_sync_scope_schema()
                && registry.principals.values().all(|principal| {
                    principal.epoch > 0
                        && principal.epoch <= registry.next_epoch
                        && valid_client_sync_binding_generation(&principal.binding_generation)
                })
                && registry.libraries.values().all(|library| {
                    serde_json::to_vec(library)
                        .is_ok_and(|bytes| bytes.len() <= MAX_CLIENT_SYNC_PROFILE_BYTES)
                }) =>
        {
            // Persisted bindings cannot prove they were not rolled back as a
            // valid older file. Keep partitioned data, but require a fresh
            // owner approval after every server process start.
            registry.principals.clear();
            registry.host_profiles.clear();
            registry.host_profile_generation = None;
            (registry, true)
        }
        Ok(_) => (ClientSyncScopeRegistry::default(), false),
        // Never overwrite unreadable scope authority with an empty store.
        Err(_) => (ClientSyncScopeRegistry::default(), false),
    }
}

fn save_client_sync_scope_registry_to_disk(
    data_dir: &Path,
    registry: &ClientSyncScopeRegistry,
) -> Result<(), ClientSyncScopeSaveError> {
    let bytes =
        serde_json::to_vec_pretty(registry).map_err(|_| ClientSyncScopeSaveError::Unavailable)?;
    if bytes.len() > MAX_CLIENT_SYNC_SCOPE_BYTES as usize
        || registry.libraries.values().any(|library| {
            serde_json::to_vec(library)
                .map_or(true, |bytes| bytes.len() > MAX_CLIENT_SYNC_PROFILE_BYTES)
        })
    {
        return Err(ClientSyncScopeSaveError::Capacity);
    }
    // This scope registry is authorization state. Until the Windows path has
    // a durable replace plus parent-directory flush implementation, fail closed
    // rather than publishing a binding whose rename durability is unknown.
    #[cfg(windows)]
    {
        let _ = (data_dir, registry);
        return Err(ClientSyncScopeSaveError::Unavailable);
    }
    #[cfg(not(windows))]
    {
        fs::create_dir_all(data_dir).map_err(|_| ClientSyncScopeSaveError::Unavailable)?;
        let dir_meta =
            fs::symlink_metadata(data_dir).map_err(|_| ClientSyncScopeSaveError::Unavailable)?;
        if !dir_meta.is_dir() || dir_meta.file_type().is_symlink() {
            return Err(ClientSyncScopeSaveError::Unavailable);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(data_dir, fs::Permissions::from_mode(0o700))
                .map_err(|_| ClientSyncScopeSaveError::Unavailable)?;
        }
        let path = data_dir.join("client_sync_profiles.json");
        let previous = read_client_sync_scope_bytes(&path)
            .map_err(|_| ClientSyncScopeSaveError::Unavailable)?;
        let temp = create_client_sync_stage(data_dir, "client-sync-profiles", &bytes)
            .map_err(|_| ClientSyncScopeSaveError::Unavailable)?;
        if read_client_sync_scope_bytes(&path).map_err(|_| ClientSyncScopeSaveError::Unavailable)?
            != previous
        {
            let _ = fs::remove_file(&temp);
            return Err(ClientSyncScopeSaveError::Unavailable);
        }
        fs::rename(&temp, &path).map_err(|_| ClientSyncScopeSaveError::Unavailable)?;
        #[cfg(unix)]
        if File::open(data_dir).and_then(|dir| dir.sync_all()).is_err() {
            let rollback = match previous {
                Some(bytes) => write_client_sync_scope_bytes(data_dir, &path, &bytes),
                None => fs::remove_file(&path)
                    .and_then(|_| File::open(data_dir)?.sync_all())
                    .map_err(|_| ()),
            };
            if rollback.is_err() {
                return Err(ClientSyncScopeSaveError::Unavailable);
            }
            return Err(ClientSyncScopeSaveError::Unavailable);
        }
        Ok(())
    }
}

fn read_client_sync_scope_bytes(path: &Path) -> Result<Option<Vec<u8>>, ()> {
    let Some(file) = crate::sources::open_regular_receipt_file(path, MAX_CLIENT_SYNC_SCOPE_BYTES)
        .map_err(|_| ())?
    else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    std::io::Read::take(file, MAX_CLIENT_SYNC_SCOPE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    if bytes.len() as u64 > MAX_CLIENT_SYNC_SCOPE_BYTES {
        return Err(());
    }
    Ok(Some(bytes))
}

fn write_client_sync_scope_bytes(data_dir: &Path, path: &Path, bytes: &[u8]) -> Result<(), ()> {
    let temp = create_client_sync_stage(data_dir, "client-sync-rollback", bytes)?;
    fs::rename(&temp, path).map_err(|_| ())?;
    #[cfg(unix)]
    File::open(data_dir)
        .and_then(|dir| dir.sync_all())
        .map_err(|_| ())?;
    Ok(())
}

fn create_client_sync_stage(data_dir: &Path, prefix: &str, bytes: &[u8]) -> Result<PathBuf, ()> {
    let mut nonce = [0u8; 16];
    openssl::rand::rand_bytes(&mut nonce).map_err(|_| ())?;
    create_client_sync_stage_with_nonce(data_dir, prefix, bytes, nonce)
}

fn create_client_sync_stage_with_nonce(
    data_dir: &Path,
    prefix: &str,
    bytes: &[u8],
    nonce: [u8; 16],
) -> Result<PathBuf, ()> {
    let suffix: String = nonce.iter().map(|byte| format!("{byte:02x}")).collect();
    let temp = data_dir.join(format!(".{prefix}-{suffix}.tmp"));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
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
    let mut file = options.open(&temp).map_err(|_| ())?;
    let opened_result = file
        .write_all(bytes)
        .and_then(|_| file.sync_all())
        .and_then(|_| file.metadata());
    let opened = match opened_result {
        Ok(metadata) if metadata.is_file() && metadata.len() == bytes.len() as u64 => metadata,
        _ => {
            drop(file);
            let _ = fs::remove_file(&temp);
            return Err(());
        }
    };
    drop(file);
    let named = match fs::symlink_metadata(&temp) {
        Ok(metadata)
            if metadata.is_file()
                && !metadata.file_type().is_symlink()
                && metadata.len() == opened.len() =>
        {
            metadata
        }
        _ => {
            let _ = fs::remove_file(&temp);
            return Err(());
        }
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if opened.dev() != named.dev()
            || opened.ino() != named.ino()
            || opened.nlink() != 1
            || named.nlink() != 1
        {
            let _ = fs::remove_file(&temp);
            return Err(());
        }
    }
    Ok(temp)
}

fn save_trusted_devices_to_disk(data_dir: &Path, devices: &[TrustedDevice]) -> Result<(), ()> {
    fs::create_dir_all(data_dir).map_err(|_| ())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(data_dir, fs::Permissions::from_mode(0o700)).map_err(|_| ())?;
    }

    let file_path = data_dir.join("devices.json");
    let temp_path = data_dir.join("devices.json.tmp");

    let json = serde_json::to_vec_pretty(devices).map_err(|_| ())?;
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp_path).map_err(|_| ())?;
    if file.write_all(&json).is_err() || file.sync_all().is_err() {
        drop(file);
        let _ = fs::remove_file(&temp_path);
        return Err(());
    }
    drop(file);
    fs::rename(&temp_path, &file_path).map_err(|_| ())
}

fn api_rate_limit_exceeded(
    limits: &mut HashMap<String, (Instant, u32)>,
    peer_ip: &str,
    now: Instant,
) -> bool {
    if !limits.contains_key(peer_ip) && limits.len() >= MAX_RATE_LIMIT_ENTRIES {
        limits.retain(|_, (started, _)| {
            now.duration_since(*started) < Duration::from_secs(API_RATE_LIMIT_WINDOW_SECS * 2)
        });
        while limits.len() >= MAX_RATE_LIMIT_ENTRIES {
            let oldest = limits
                .iter()
                .min_by_key(|(_, (started, _))| *started)
                .map(|(peer, _)| peer.clone());
            if let Some(peer) = oldest {
                limits.remove(&peer);
            } else {
                break;
            }
        }
    }

    let entry = limits.entry(peer_ip.to_string()).or_insert((now, 0));
    if now.duration_since(entry.0) >= Duration::from_secs(API_RATE_LIMIT_WINDOW_SECS) {
        *entry = (now, 1);
    } else {
        entry.1 = entry.1.saturating_add(1);
    }
    entry.1 > API_RATE_LIMIT_MAX_REQUESTS
}

async fn handle_connection<S, F>(
    mut stream: S,
    addr: SocketAddr,
    local_addr: Option<SocketAddr>,
    manager: RemoteServerManager,
    on_command: Arc<F>,
) where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
    F: Fn(RemoteCommandEvent) + Send + Sync + 'static,
{
    let request = match read_http_request(&mut stream).await {
        Ok(request) => request,
        Err(status) => {
            let body = if status == 413 {
                "Request body is too large."
            } else {
                "Malformed HTTP request."
            };
            let response = format!(
                "HTTP/1.1 {status} Error\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes()).await;
            return;
        }
    };

    let req_str = String::from_utf8_lossy(&request);
    let mut lines = req_str.lines();
    let first_line = match lines.next() {
        Some(l) => l,
        None => return,
    };

    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let full_path = parts.next().unwrap_or("/");

    let (path, query_str) = full_path.split_once('?').unwrap_or((full_path, ""));

    // Extract headers
    let mut auth_token = None;
    let mut user_agent = None;
    let mut range_header = None;
    let mut host_header = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        let lower = line.to_lowercase();
        if lower.starts_with("authorization: bearer ") {
            auth_token = Some(line[21..].trim().to_string());
        } else if lower.starts_with("user-agent:") {
            user_agent = Some(line[11..].trim().to_string());
        } else if lower.starts_with("range:") {
            range_header = Some(line[6..].trim().to_string());
        } else if lower.starts_with("host:") {
            host_header = Some(line[5..].trim().to_string());
        }
    }

    if auth_token.is_none() && !query_str.is_empty() {
        for pair in query_str.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                if k == "token" && !v.is_empty() {
                    auth_token = Some(v.to_string());
                    break;
                }
            }
        }
    }

    // CORS preflight
    if method == "OPTIONS" && path != mcp::PATH {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\nAccess-Control-Allow-Headers: Authorization, Content-Type, Range\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes()).await;
        return;
    }

    // Per-IP fixed-window rate limiting on control and metadata API endpoints
    // (excludes /api/stream/h/ media segment transfers so video playback is never throttled).
    if path.starts_with("/api/") && !path.starts_with("/api/stream/h/") {
        let peer_ip = addr.ip().to_string();
        let now_inst = Instant::now();
        let mut state = manager.inner.lock().await;
        if api_rate_limit_exceeded(&mut state.rate_limits, &peer_ip, now_inst) {
            drop(state);
            let body = r#"{"error":"Rate limit exceeded. Retry shortly."}"#;
            let resp = format!(
                "HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nRetry-After: {API_RATE_LIMIT_WINDOW_SECS}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }
    }

    // Router
    match (method, path) {
        (_, mcp::PATH) => {
            mcp::handle(
                &mut stream,
                &request,
                addr,
                local_addr,
                &manager,
                &*on_command,
            )
            .await;
        }
        ("GET", "/") => {
            let html = get_embedded_remote_html();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                html.len(),
                html
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/manifest.webmanifest") => {
            let manifest = get_pwa_manifest_json();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/manifest+json; charset=utf-8\r\nCache-Control: public, max-age=3600\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                manifest.len(),
                manifest
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/icon.svg") => {
            let svg = get_pwa_icon_svg();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: image/svg+xml; charset=utf-8\r\nCache-Control: public, max-age=86400\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                svg.len(),
                svg
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("POST", "/pair") => {
            let body = extract_body(&req_str);
            let result =
                handle_pair_request(&manager, body, addr.ip().to_string(), user_agent).await;
            let (status_code, json_resp) = match result {
                Ok(pair_resp) => (
                    200,
                    serde_json::to_string(&pair_resp)
                        .unwrap_or_else(|_| r#"{"ok":true}"#.to_string()),
                ),
                Err(err) => (401, format!(r#"{{"ok":false,"error":"{err}"}}"#)),
            };
            let resp = format!(
                "HTTP/1.1 {status_code} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json_resp.len(),
                json_resp
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/info") | ("GET", "/info") => {
            let state = manager.inner.lock().await;
            let active_devices = state
                .trusted_devices
                .iter()
                .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
                .count();
            let info = serde_json::json!({
                "appName": "Kinora",
                "version": env!("CARGO_PKG_VERSION"),
                "apiVersion": SERVER_API_VERSION,
                "minCompatibleClientVersion": MIN_COMPATIBLE_CLIENT_VERSION,
                "health": "ok",
                "uptimeSecs": state.started_at.elapsed().as_secs(),
                "mode": state.mode,
                "localIp": state.local_ip,
                "port": state.port,
                "trustedDevicesCount": active_devices,
                "connectedClients": state.sse_senders.len(),
                "serverUrl": format!("https://{}:{}", state.local_ip, state.port),
                "updateStatus": state.update_status
            });
            let json = info.to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("POST", "/api/update/check") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[
                    DeviceCapability::RemoteControl,
                    DeviceCapability::MediaBrowse,
                    DeviceCapability::ClientSync,
                    DeviceCapability::AiAgent,
                ],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }
            let allow_pre = std::env::var("KINORA_UPDATE_CHANNEL")
                .map(|v| v.trim().eq_ignore_ascii_case("prerelease"))
                .unwrap_or(false);
            let (status_line, json) = match crate::updater::check_for_updates_in_lane(
                &manager.updater_cache,
                manager.update_lane,
                None,
                env!("CARGO_PKG_VERSION"),
                allow_pre,
                false,
            )
            .await
            {
                Ok(res) => {
                    manager.set_update_status(&res).await;
                    let summary = manager.get_update_status().await;
                    (
                        "200 OK",
                        serde_json::json!({
                            "ok": true,
                            "version": env!("CARGO_PKG_VERSION"),
                            "updateStatus": summary
                        })
                        .to_string(),
                    )
                }
                Err(err) => (
                    "502 Bad Gateway",
                    serde_json::json!({
                        "ok": false,
                        "error": err.message
                    })
                    .to_string(),
                ),
            };
            let resp = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/status") | ("GET", "/status") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[
                    DeviceCapability::RemoteControl,
                    DeviceCapability::PlaybackControl,
                    DeviceCapability::MediaBrowse,
                    DeviceCapability::AiAgent,
                ],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let state = manager.inner.lock().await;
            let json =
                serde_json::to_string(&state.playback_state).unwrap_or_else(|_| "{}".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/channels") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[
                    DeviceCapability::MediaBrowse,
                    DeviceCapability::RemoteControl,
                    DeviceCapability::ClientSync,
                    DeviceCapability::AiAgent,
                ],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let now_ms = (now_unix_secs() as i64).saturating_mul(1000);
            let state = manager.inner.lock().await;
            let sanitized: Vec<RemoteChannelSummary> = state
                .channels
                .iter()
                .map(|c| {
                    let mut s = c.clone();
                    s.stream_url = None;
                    if s.current_programme.is_none() {
                        s.current_programme = state
                            .epg
                            .iter()
                            .find(|p| p.channel_id == s.id && p.start <= now_ms && now_ms < p.stop)
                            .map(|p| p.title.clone());
                    }
                    s
                })
                .collect();
            let json = serde_json::to_string(&sanitized).unwrap_or_else(|_| "[]".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/epg") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[
                    DeviceCapability::MediaBrowse,
                    DeviceCapability::RemoteControl,
                    DeviceCapability::ClientSync,
                    DeviceCapability::AiAgent,
                ],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let mut filter_channel: Option<String> = None;
            let mut filter_from: Option<i64> = None;
            let mut filter_to: Option<i64> = None;
            for pair in query_str.split('&') {
                if let Some((k, v)) = pair.split_once('=') {
                    if v.is_empty() {
                        continue;
                    }
                    match k {
                        "channelId" => filter_channel = Some(percent_decode_simple(v)),
                        "from" => filter_from = v.parse::<i64>().ok(),
                        "to" => filter_to = v.parse::<i64>().ok(),
                        _ => {}
                    }
                }
            }

            let state = manager.inner.lock().await;
            let filtered: Vec<&RemoteEpgProgramme> = state
                .epg
                .iter()
                .filter(|p| {
                    if let Some(ref cid) = filter_channel {
                        if &p.channel_id != cid {
                            return false;
                        }
                    }
                    if let Some(from) = filter_from {
                        if p.stop <= from {
                            return false;
                        }
                    }
                    if let Some(to) = filter_to {
                        if p.start >= to {
                            return false;
                        }
                    }
                    true
                })
                .take(10_000)
                .collect();

            let json = serde_json::to_string(&filtered).unwrap_or_else(|_| "[]".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/media") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[
                    DeviceCapability::MediaBrowse,
                    DeviceCapability::ClientSync,
                    DeviceCapability::AiAgent,
                ],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let mut filter_kind: Option<String> = None;
            let mut filter_q: Option<String> = None;
            for pair in query_str.split('&') {
                if let Some((k, v)) = pair.split_once('=') {
                    if v.is_empty() {
                        continue;
                    }
                    match k {
                        "kind" => filter_kind = Some(percent_decode_simple(v).to_ascii_lowercase()),
                        "q" => filter_q = Some(percent_decode_simple(v).to_ascii_lowercase()),
                        _ => {}
                    }
                }
            }

            let state = manager.inner.lock().await;
            let sanitized: Vec<RemoteMediaItem> = state
                .media
                .iter()
                .filter(|m| {
                    if let Some(ref kind) = filter_kind {
                        if !m.kind.eq_ignore_ascii_case(kind) {
                            return false;
                        }
                    }
                    if let Some(ref q) = filter_q {
                        if !m.title.to_ascii_lowercase().contains(q) {
                            return false;
                        }
                    }
                    true
                })
                .take(2_000)
                .map(|m| {
                    let mut clean = m.clone();
                    clean.stream_url = None;
                    clean
                })
                .collect();

            let json = serde_json::to_string(&sanitized).unwrap_or_else(|_| "[]".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/artwork") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[
                    DeviceCapability::MediaBrowse,
                    DeviceCapability::RemoteControl,
                    DeviceCapability::ClientSync,
                    DeviceCapability::AiAgent,
                ],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let mut art_key: Option<String> = None;
            for pair in query_str.split('&') {
                if let Some((k, v)) = pair.split_once('=') {
                    if k == "key" && !v.is_empty() {
                        art_key = Some(percent_decode_simple(v));
                        break;
                    }
                }
            }

            let prepared = match art_key.as_deref() {
                Some(key) => manager.read_paired_artwork(key).await,
                None => None,
            };
            let allowed = manager
                .paired_artwork_reply_admission(
                    auth_token.as_deref(),
                    &[
                        DeviceCapability::MediaBrowse,
                        DeviceCapability::RemoteControl,
                        DeviceCapability::ClientSync,
                        DeviceCapability::AiAgent,
                    ],
                    prepared.as_ref().map(|(_, receipt)| receipt),
                )
                .await;
            let cached = match allowed {
                None => {
                    send_unauthorized(&mut stream).await;
                    return;
                }
                Some(true) => prepared.map(|(art, _)| art),
                Some(false) => None,
            };
            if let Some(art) = cached {
                let hdr = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: private, no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
                    art.mime_type,
                    art.bytes.len()
                );
                let _ = stream.write_all(hdr.as_bytes()).await;
                let _ = stream.write_all(&art.bytes).await;
            } else {
                let err = r#"{"ok":false,"error":"Artwork not cached"}"#;
                let resp = format!(
                    "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: private, no-store\r\nConnection: close\r\n\r\n{}",
                    err.len(),
                    err
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            }
        }
        ("POST", "/api/stream/open") => {
            let caller_opt = get_device_by_token(&manager, auth_token.as_deref()).await;
            if caller_opt.is_none() {
                send_unauthorized(&mut stream).await;
                return;
            }
            let caller = caller_opt.unwrap();
            if !caller.capabilities.contains(&DeviceCapability::ClientSync)
                && !caller
                    .capabilities
                    .contains(&DeviceCapability::PlaybackControl)
            {
                send_forbidden(
                    &mut stream,
                    "Device lacks ClientSync or PlaybackControl capability",
                )
                .await;
                return;
            }

            let body = extract_body(&req_str);
            let parsed_body = serde_json::from_str::<serde_json::Value>(body).ok();
            let target_cid = parsed_body.as_ref().and_then(|v| {
                v.get("channelId")
                    .and_then(|c| c.as_str())
                    .map(|s| s.to_string())
            });
            let target_mid = parsed_body.as_ref().and_then(|v| {
                v.get("mediaId")
                    .and_then(|c| c.as_str())
                    .map(|s| s.to_string())
            });

            let required = if caller.capabilities.contains(&DeviceCapability::ClientSync) {
                &[DeviceCapability::ClientSync][..]
            } else {
                &[DeviceCapability::PlaybackControl][..]
            };
            let (dispatch_guard, caller) = match manager
                .admit_device_command(&caller.id, auth_token.as_deref(), required)
                .await
            {
                Ok(admitted) => admitted,
                Err(CastDispatchRefusal::Unauthorized) => {
                    send_unauthorized(&mut stream).await;
                    return;
                }
                Err(CastDispatchRefusal::MissingCapability) => {
                    send_forbidden(
                        &mut stream,
                        "Device lacks ClientSync or PlaybackControl capability",
                    )
                    .await;
                    return;
                }
            };

            handle_open_proxy_stream(
                &mut stream,
                &manager,
                &caller,
                target_cid,
                target_mid,
                host_header.as_deref(),
            )
            .await;
            drop(dispatch_guard);
        }
        ("POST", "/api/stream/close") => {
            let caller_opt = get_device_by_token(&manager, auth_token.as_deref()).await;
            if caller_opt.is_none() {
                send_unauthorized(&mut stream).await;
                return;
            }
            let caller = caller_opt.unwrap();
            let body = extract_body(&req_str);
            let session_key = serde_json::from_str::<serde_json::Value>(body)
                .ok()
                .and_then(|v| {
                    v.get("sessionKey")
                        .and_then(|s| s.as_str())
                        .map(|s| s.to_string())
                })
                .unwrap_or_default();
            let closed = manager.stream_proxy.close(&session_key, &caller.id);
            let json_body = serde_json::json!({ "ok": closed }).to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json_body.len(),
                json_body
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", p) if p.starts_with("/api/stream/resolve") => {
            let caller_opt = get_device_by_token(&manager, auth_token.as_deref()).await;
            if caller_opt.is_none() {
                send_unauthorized(&mut stream).await;
                return;
            }
            let caller = caller_opt.unwrap();
            if !caller.capabilities.contains(&DeviceCapability::ClientSync)
                && !caller
                    .capabilities
                    .contains(&DeviceCapability::PlaybackControl)
            {
                send_forbidden(
                    &mut stream,
                    "Device lacks ClientSync or PlaybackControl capability",
                )
                .await;
                return;
            }

            let mut target_cid: Option<String> = None;
            for pair in query_str.split('&') {
                if let Some((k, v)) = pair.split_once('=') {
                    if k == "channelId" && !v.is_empty() {
                        target_cid = Some(percent_decode_simple(v));
                        break;
                    }
                }
            }

            let required = if caller.capabilities.contains(&DeviceCapability::ClientSync) {
                &[DeviceCapability::ClientSync][..]
            } else {
                &[DeviceCapability::PlaybackControl][..]
            };
            let (dispatch_guard, caller) = match manager
                .admit_device_command(&caller.id, auth_token.as_deref(), required)
                .await
            {
                Ok(admitted) => admitted,
                Err(CastDispatchRefusal::Unauthorized) => {
                    send_unauthorized(&mut stream).await;
                    return;
                }
                Err(CastDispatchRefusal::MissingCapability) => {
                    send_forbidden(
                        &mut stream,
                        "Device lacks ClientSync or PlaybackControl capability",
                    )
                    .await;
                    return;
                }
            };

            handle_open_proxy_stream(
                &mut stream,
                &manager,
                &caller,
                target_cid,
                None,
                host_header.as_deref(),
            )
            .await;
            drop(dispatch_guard);
        }
        ("GET", p) if p.starts_with("/api/stream/h/") => {
            let rest = &p["/api/stream/h/".len()..];
            let Some((session_key, handle)) = rest.split_once('/') else {
                let err = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\nNot Found";
                let _ = stream.write_all(err.as_bytes()).await;
                return;
            };

            let Some(owner_id) = manager.stream_proxy.session_owner(session_key) else {
                let err = "HTTP/1.1 410 Gone\r\nContent-Length: 24\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\nStream session has ended";
                let _ = stream.write_all(err.as_bytes()).await;
                return;
            };

            // Admit before proxy work: revoke either waits for this bounded
            // segment operation to finish or wins and prevents the upstream read.
            let segment_guard = match manager.admit_stream_segment(&owner_id, session_key).await {
                Ok(guard) => guard,
                Err(CastDispatchRefusal::Unauthorized) => {
                    send_forbidden(&mut stream, "Device authorization has been revoked").await;
                    return;
                }
                Err(CastDispatchRefusal::MissingCapability) => {
                    send_forbidden(&mut stream, "Device authorization is unavailable").await;
                    return;
                }
            };
            let reply = manager
                .stream_proxy
                .serve(session_key, handle, range_header.as_deref())
                .await;

            let reason = match reply.status {
                200 => "OK",
                206 => "Partial Content",
                403 => "Forbidden",
                404 => "Not Found",
                410 => "Gone",
                413 => "Payload Too Large",
                415 => "Unsupported Media Type",
                416 => "Range Not Satisfiable",
                502 => "Bad Gateway",
                503 => "Service Unavailable",
                504 => "Gateway Timeout",
                _ => "Error",
            };

            let mut hdr = format!(
                "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n",
                reply.status,
                reason,
                reply.content_type,
                reply.body.len()
            );
            if let Some(cr) = reply.content_range {
                hdr.push_str(&format!("Content-Range: {cr}\r\n"));
            }
            for (k, v) in reply.extra_headers {
                hdr.push_str(&format!("{k}: {v}\r\n"));
            }
            hdr.push_str("\r\n");
            let _ = tokio::time::timeout(REMOTE_RESPONSE_WRITE_TIMEOUT, async {
                stream.write_all(hdr.as_bytes()).await?;
                stream.write_all(&reply.body).await
            })
            .await;
            drop(segment_guard);
        }
        ("GET", "/api/sources") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[
                    DeviceCapability::MediaBrowse,
                    DeviceCapability::ClientSync,
                    DeviceCapability::AiAgent,
                ],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let state = manager.inner.lock().await;
            let json = serde_json::to_string(&state.sources).unwrap_or_else(|_| "[]".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/library") => {
            let Some(caller) = get_device_by_token(&manager, auth_token.as_deref()).await else {
                send_unauthorized(&mut stream).await;
                return;
            };
            if !caller.capabilities.contains(&DeviceCapability::ClientSync) {
                send_forbidden(
                    &mut stream,
                    "Profile-scoped ClientSync authorization is required",
                )
                .await;
                return;
            }
            let Some(principal) = manager
                .client_sync_scope_for_authenticated_device(&caller.id)
                .await
            else {
                send_forbidden(
                    &mut stream,
                    "Owner-approved ClientSync profile binding is required",
                )
                .await;
                return;
            };
            let (library, profile_fence, device_fence) = match manager
                .read_client_sync_library_for_device(&caller.id, auth_token.as_deref(), &principal)
                .await
            {
                Ok(receipt) => receipt,
                Err(_) => {
                    send_forbidden(
                        &mut stream,
                        "Owner-approved ClientSync profile binding is required",
                    )
                    .await;
                    return;
                }
            };
            let json = serde_json::to_string(&library).unwrap_or_else(|_| "{}".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = tokio::time::timeout(
                REMOTE_RESPONSE_WRITE_TIMEOUT,
                stream.write_all(resp.as_bytes()),
            )
            .await;
            drop(device_fence);
            drop(profile_fence);
        }
        ("GET", "/api/devices") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[DeviceCapability::ClientSync],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let state = manager.inner.lock().await;
            let devices: Vec<TrustedDeviceSummary> =
                state.trusted_devices.iter().map(Into::into).collect();
            let json = serde_json::to_string(&devices).unwrap_or_else(|_| "[]".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("GET", "/api/audit") => {
            if !validate_token(
                &manager,
                auth_token.as_deref(),
                &[DeviceCapability::ClientSync, DeviceCapability::AiAgent],
            )
            .await
            {
                send_unauthorized(&mut stream).await;
                return;
            }

            let state = manager.inner.lock().await;
            let json = serde_json::to_string(&state.audit_log).unwrap_or_else(|_| "[]".to_string());
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json.len(),
                json
            );
            let _ = stream.write_all(resp.as_bytes()).await;
        }
        ("POST", "/api/command") | ("POST", "/command") => {
            let caller_opt = get_device_by_token(&manager, auth_token.as_deref()).await;
            if caller_opt.is_none() {
                send_unauthorized(&mut stream).await;
                return;
            }
            let caller = caller_opt.unwrap();

            let body = extract_body(&req_str);
            if let Ok(cmd_obj) = serde_json::from_str::<serde_json::Value>(body) {
                let cmd_str = cmd_obj
                    .get("command")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|command| !command.is_empty() && command.len() <= 64)
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let Some(required) = remote_command_capabilities(&cmd_str) else {
                    send_bad_request(&mut stream, "Unsupported remote command").await;
                    return;
                };
                if !required
                    .iter()
                    .all(|capability| caller.capabilities.contains(capability))
                {
                    send_forbidden(
                        &mut stream,
                        "Device lacks capability for this remote command",
                    )
                    .await;
                    return;
                }
                let payload = cmd_obj
                    .get("payload")
                    .cloned()
                    .unwrap_or(serde_json::Value::Null);

                let (dispatch_guard, caller) = match manager
                    .admit_device_command(&caller.id, auth_token.as_deref(), required)
                    .await
                {
                    Ok(admitted) => admitted,
                    Err(CastDispatchRefusal::Unauthorized) => {
                        send_unauthorized(&mut stream).await;
                        return;
                    }
                    Err(CastDispatchRefusal::MissingCapability) => {
                        send_forbidden(
                            &mut stream,
                            "Device lacks capability for this remote command",
                        )
                        .await;
                        return;
                    }
                };

                if cmd_str == "cast_media" {
                    // The per-device dispatch guard serializes this authorization,
                    // audit and synchronous event with device revocation.
                    let mut state = manager.inner.lock().await;
                    record_audit_action(
                        &mut state.audit_log,
                        &caller.id,
                        &caller.name,
                        "RemoteControl",
                        &cmd_str,
                        "Remote command dispatched",
                        "dispatched",
                    );
                    on_command(RemoteCommandEvent {
                        command: cmd_str,
                        payload,
                        client_id: Some(caller.id),
                        timestamp: now_unix_secs(),
                    });
                    drop(state);
                } else {
                    // Keep unrelated command behavior unchanged.
                    {
                        let mut state = manager.inner.lock().await;
                        record_audit_action(
                            &mut state.audit_log,
                            &caller.id,
                            &caller.name,
                            "RemoteControl",
                            &cmd_str,
                            "Remote command dispatched",
                            "dispatched",
                        );
                    }
                    on_command(RemoteCommandEvent {
                        command: cmd_str,
                        payload,
                        client_id: Some(caller.id),
                        timestamp: now_unix_secs(),
                    });
                }

                drop(dispatch_guard);

                let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":true}";
                let _ = stream.write_all(resp.as_bytes()).await;
            } else {
                let err_resp = "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 26\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"error\":\"Invalid JSON\"}";
                let _ = stream.write_all(err_resp.as_bytes()).await;
            }
        }
        ("POST", "/api/agent/command") => {
            let caller_opt = get_device_by_token(&manager, auth_token.as_deref()).await;
            if caller_opt.is_none() {
                send_unauthorized(&mut stream).await;
                return;
            }
            let caller = caller_opt.unwrap();
            if !caller.capabilities.contains(&DeviceCapability::AiAgent) {
                send_forbidden(&mut stream, "Device lacks AiAgent capability").await;
                return;
            }

            let body = extract_body(&req_str);
            if let Ok(cmd_obj) = serde_json::from_str::<serde_json::Value>(body) {
                let action = cmd_obj
                    .get("action")
                    .or_else(|| cmd_obj.get("command"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .trim()
                    .to_ascii_lowercase();
                let payload = cmd_obj
                    .get("payload")
                    .cloned()
                    .unwrap_or(serde_json::Value::Null);
                let Some(required_capabilities) = agent_command_capabilities(&action) else {
                    let mut state = manager.inner.lock().await;
                    record_audit_action(
                        &mut state.audit_log,
                        &caller.id,
                        &caller.name,
                        "AiAgent",
                        "unsupported_agent_action",
                        "Unsupported agent action",
                        "rejected",
                    );
                    drop(state);
                    send_bad_request(&mut stream, "Unsupported agent action").await;
                    return;
                };
                let mut required_capabilities = required_capabilities.to_vec();
                if action == "search"
                    && payload
                        .get("navigate")
                        .and_then(|value| value.as_bool())
                        .unwrap_or(false)
                {
                    required_capabilities.push(DeviceCapability::RemoteControl);
                }
                required_capabilities.push(DeviceCapability::AiAgent);
                if !required_capabilities
                    .iter()
                    .all(|capability| caller.capabilities.contains(capability))
                {
                    let mut state = manager.inner.lock().await;
                    record_audit_action(
                        &mut state.audit_log,
                        &caller.id,
                        &caller.name,
                        "AiAgent",
                        &action,
                        "Required command capability is not authorized",
                        "rejected",
                    );
                    drop(state);
                    send_forbidden(&mut stream, "Agent command capability is not authorized").await;
                    return;
                }

                let (dispatch_guard, caller) = match manager
                    .admit_device_command(&caller.id, auth_token.as_deref(), &required_capabilities)
                    .await
                {
                    Ok(admitted) => admitted,
                    Err(CastDispatchRefusal::Unauthorized) => {
                        send_unauthorized(&mut stream).await;
                        return;
                    }
                    Err(CastDispatchRefusal::MissingCapability) => {
                        send_forbidden(&mut stream, "Agent command capability is not authorized")
                            .await;
                        return;
                    }
                };

                let (status_code, response_json) = match action.as_str() {
                    "search" => {
                        let q = payload
                            .get("query")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_ascii_lowercase();
                        let state = manager.inner.lock().await;
                        let matched_channels: Vec<RemoteChannelSummary> = state
                            .channels
                            .iter()
                            .filter(|c| {
                                q.is_empty()
                                    || c.name.to_ascii_lowercase().contains(&q)
                                    || c.group
                                        .as_deref()
                                        .unwrap_or("")
                                        .to_ascii_lowercase()
                                        .contains(&q)
                            })
                            .take(25)
                            .map(|c| {
                                let mut clean = c.clone();
                                clean.stream_url = None;
                                clean
                            })
                            .collect();
                        let matched_programmes: Vec<&RemoteEpgProgramme> = state
                            .epg
                            .iter()
                            .filter(|p| {
                                q.is_empty()
                                    || p.title.to_ascii_lowercase().contains(&q)
                                    || p.description
                                        .as_deref()
                                        .unwrap_or("")
                                        .to_ascii_lowercase()
                                        .contains(&q)
                            })
                            .take(25)
                            .collect();
                        let matched_media: Vec<RemoteMediaItem> = state
                            .media
                            .iter()
                            .filter(|m| {
                                q.is_empty()
                                    || m.title.to_ascii_lowercase().contains(&q)
                                    || m.overview
                                        .as_deref()
                                        .unwrap_or("")
                                        .to_ascii_lowercase()
                                        .contains(&q)
                            })
                            .take(25)
                            .map(|m| {
                                let mut clean = m.clone();
                                clean.stream_url = None;
                                clean
                            })
                            .collect();
                        let json = serde_json::json!({
                            "ok": true,
                            "action": "search",
                            "data": {
                                "channels": matched_channels,
                                "programmes": matched_programmes,
                                "media": matched_media
                            }
                        })
                        .to_string();
                        drop(state);
                        if payload
                            .get("navigate")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false)
                        {
                            on_command(RemoteCommandEvent {
                                command: "agent_search".to_string(),
                                payload: payload.clone(),
                                client_id: Some(caller.id.clone()),
                                timestamp: now_unix_secs(),
                            });
                        }
                        let mut state = manager.inner.lock().await;
                        record_audit_action(
                            &mut state.audit_log,
                            &caller.id,
                            &caller.name,
                            "AiAgent",
                            "search",
                            &format!("query_len={}", q.len()),
                            "executed",
                        );
                        (200, json)
                    }
                    "query_epg" => {
                        let cid = payload
                            .get("channelId")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string());
                        let cname = payload
                            .get("channelName")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_ascii_lowercase());
                        let q = payload
                            .get("query")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_ascii_lowercase());
                        let state = manager.inner.lock().await;
                        let matched_ids: Vec<String> = if let Some(ref name_q) = cname {
                            state
                                .channels
                                .iter()
                                .filter(|c| c.name.to_ascii_lowercase().contains(name_q))
                                .map(|c| c.id.clone())
                                .collect()
                        } else {
                            Vec::new()
                        };
                        let programmes: Vec<&RemoteEpgProgramme> = state
                            .epg
                            .iter()
                            .filter(|p| {
                                if let Some(ref target_cid) = cid {
                                    if &p.channel_id != target_cid {
                                        return false;
                                    }
                                }
                                if cname.is_some() && !matched_ids.contains(&p.channel_id) {
                                    return false;
                                }
                                if let Some(ref text_q) = q {
                                    if !p.title.to_ascii_lowercase().contains(text_q)
                                        && !p
                                            .description
                                            .as_deref()
                                            .unwrap_or("")
                                            .to_ascii_lowercase()
                                            .contains(text_q)
                                    {
                                        return false;
                                    }
                                }
                                true
                            })
                            .take(50)
                            .collect();
                        let json = serde_json::json!({
                            "ok": true,
                            "action": "query_epg",
                            "data": { "programmes": programmes }
                        })
                        .to_string();
                        drop(state);
                        let mut state = manager.inner.lock().await;
                        record_audit_action(
                            &mut state.audit_log,
                            &caller.id,
                            &caller.name,
                            "AiAgent",
                            "query_epg",
                            "EPG query answered",
                            "executed",
                        );
                        (200, json)
                    }
                    "status" => {
                        let mut state = manager.inner.lock().await;
                        let active_devices = state
                            .trusted_devices
                            .iter()
                            .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
                            .count();
                        let json = serde_json::json!({
                            "ok": true,
                            "action": "status",
                            "data": {
                                "mode": state.mode,
                                "playback": state.playback_state,
                                "channelCount": state.channels.len(),
                                "mediaCount": state.media.len(),
                                "epgCount": state.epg.len(),
                                "activeDevices": active_devices
                            }
                        })
                        .to_string();
                        record_audit_action(
                            &mut state.audit_log,
                            &caller.id,
                            &caller.name,
                            "AiAgent",
                            "status",
                            "Status snapshot returned",
                            "executed",
                        );
                        (200, json)
                    }
                    "list_devices" => {
                        let mut state = manager.inner.lock().await;
                        let safe_devices: Vec<serde_json::Value> = state
                            .trusted_devices
                            .iter()
                            .filter(|d| !d.revoked && !state.revoking_devices.contains(&d.id))
                            .map(|d| {
                                serde_json::json!({
                                    "id": d.id,
                                    "name": d.name,
                                    "deviceType": d.device_type,
                                    "capabilities": d.capabilities,
                                    "lastSeenAt": d.last_seen_at
                                })
                            })
                            .collect();
                        let json = serde_json::json!({
                            "ok": true,
                            "action": "list_devices",
                            "data": { "devices": safe_devices }
                        })
                        .to_string();
                        record_audit_action(
                            &mut state.audit_log,
                            &caller.id,
                            &caller.name,
                            "AiAgent",
                            "list_devices",
                            "Listed active devices",
                            "executed",
                        );
                        (200, json)
                    }
                    // Only forward events handled by remoteServerSync.ts. Dispatch
                    // does not acknowledge completion in the renderer.
                    "tune" | "navigate" => {
                        {
                            let mut state = manager.inner.lock().await;
                            record_audit_action(
                                &mut state.audit_log,
                                &caller.id,
                                &caller.name,
                                "AiAgent",
                                &action,
                                "Agent command dispatched",
                                "dispatched",
                            );
                        }
                        on_command(RemoteCommandEvent {
                            command: format!("agent_{action}"),
                            payload,
                            client_id: Some(caller.id),
                            timestamp: now_unix_secs(),
                        });
                        let json = serde_json::json!({
                            "ok": true,
                            "action": action,
                            "dispatched": true
                        })
                        .to_string();
                        (200, json)
                    }
                    _ => {
                        let mut state = manager.inner.lock().await;
                        record_audit_action(
                            &mut state.audit_log,
                            &caller.id,
                            &caller.name,
                            "AiAgent",
                            &action,
                            "Unsupported agent action",
                            "rejected",
                        );
                        (
                            400,
                            r#"{"ok":false,"error":"Unsupported agent action"}"#.to_string(),
                        )
                    }
                };

                drop(dispatch_guard);

                let reason = if status_code == 200 {
                    "OK"
                } else {
                    "Bad Request"
                };
                let resp = format!(
                    "HTTP/1.1 {status_code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                    response_json.len(),
                    response_json
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            } else {
                let err_resp = "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 26\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"error\":\"Invalid JSON\"}";
                let _ = stream.write_all(err_resp.as_bytes()).await;
            }
        }
        ("POST", "/api/input") => {
            let caller_opt = get_device_by_token(&manager, auth_token.as_deref()).await;
            if caller_opt.is_none() {
                send_unauthorized(&mut stream).await;
                return;
            }
            let caller = caller_opt.unwrap();
            if !caller.capabilities.contains(&DeviceCapability::InputText)
                && !caller
                    .capabilities
                    .contains(&DeviceCapability::RemoteControl)
            {
                send_forbidden(&mut stream, "Device lacks InputText capability").await;
                return;
            }

            let body = extract_body(&req_str);
            if let Ok(input_obj) = serde_json::from_str::<serde_json::Value>(body) {
                let text = input_obj
                    .get("text")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let char_len = text.chars().count();
                let required = if caller.capabilities.contains(&DeviceCapability::InputText) {
                    &[DeviceCapability::InputText][..]
                } else {
                    &[DeviceCapability::RemoteControl][..]
                };
                let (dispatch_guard, caller) = match manager
                    .admit_device_command(&caller.id, auth_token.as_deref(), required)
                    .await
                {
                    Ok(admitted) => admitted,
                    Err(CastDispatchRefusal::Unauthorized) => {
                        send_unauthorized(&mut stream).await;
                        return;
                    }
                    Err(CastDispatchRefusal::MissingCapability) => {
                        send_forbidden(&mut stream, "Device lacks InputText capability").await;
                        return;
                    }
                };

                {
                    let mut state = manager.inner.lock().await;
                    record_audit_action(
                        &mut state.audit_log,
                        &caller.id,
                        &caller.name,
                        "InputText",
                        "InputText",
                        &format!("Injected {char_len} characters"),
                        "dispatched",
                    );
                }

                let evt = RemoteCommandEvent {
                    command: "input_text".to_string(),
                    payload: serde_json::json!({ "text": text }),
                    client_id: Some(caller.id),
                    timestamp: now_unix_secs(),
                };

                on_command(evt);
                drop(dispatch_guard);

                let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":true}";
                let _ = stream.write_all(resp.as_bytes()).await;
            } else {
                let err_resp = "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 26\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"error\":\"Invalid JSON\"}";
                let _ = stream.write_all(err_resp.as_bytes()).await;
            }
        }
        #[cfg(any(test, feature = "syncplay-room-membership"))]
        ("POST", "/api/syncplay/room") => {
            handle_syncplay_room_request(
                &manager,
                &mut stream,
                auth_token.as_deref(),
                extract_body(&req_str),
            )
            .await;
        }
        ("POST", "/api/sync/progress") => {
            let Some(caller) = get_device_by_token(&manager, auth_token.as_deref()).await else {
                send_unauthorized(&mut stream).await;
                return;
            };
            if !caller.capabilities.contains(&DeviceCapability::ClientSync) {
                send_forbidden(
                    &mut stream,
                    "Profile-scoped ClientSync authorization is required",
                )
                .await;
                return;
            }
            let Some(principal) = manager
                .client_sync_scope_for_authenticated_device(&caller.id)
                .await
            else {
                send_forbidden(
                    &mut stream,
                    "Owner-approved ClientSync profile binding is required",
                )
                .await;
                return;
            };
            let body = extract_body(&req_str);
            let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
                let resp = "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 26\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"error\":\"Invalid JSON\"}";
                let _ = stream.write_all(resp.as_bytes()).await;
                return;
            };
            let item_ref = value
                .get("itemRef")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if item_ref.is_empty() {
                send_forbidden(&mut stream, "A profile-owned progress item is required").await;
                return;
            }
            let title = value
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let position = value
                .get("position")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let duration = value
                .get("duration")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let remove = value
                .get("remove")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let client_updated_at = value.get("updatedAt").and_then(|v| v.as_u64());
            let now = now_unix_secs();
            let effective_ts = client_updated_at
                .unwrap_or(now)
                .min(now.saturating_add(300));
            let mut ignored_stale = false;
            let mutation = manager.mutate_client_sync_library_for_device(
                &caller.id, auth_token.as_deref(), &principal, |library| {
                    if remove {
                        library.watch_progress.retain(|item| item.item_ref != item_ref);
                    } else if let Some(existing) = library.watch_progress.iter_mut().find(|item| item.item_ref == item_ref) {
                        if client_updated_at.is_some_and(|incoming| incoming < existing.updated_at) {
                            ignored_stale = true;
                        } else {
                            existing.position = position;
                            existing.duration = duration;
                            existing.updated_at = effective_ts;
                            if !title.is_empty() { existing.title = title.clone(); }
                        }
                    } else {
                        library.watch_progress.push(RemoteWatchProgressItem {
                            item_ref: item_ref.clone(), title: title.clone(), position, duration, updated_at: effective_ts,
                        });
                    }
                    if ignored_stale { None } else if remove {
                        Some(serde_json::json!({ "itemRef": item_ref, "remove": true }))
                    } else {
                        library.watch_progress.iter().find(|item| item.item_ref == item_ref).map(|item| serde_json::json!({
                            "itemRef": item.item_ref, "title": item.title, "position": item.position,
                            "duration": item.duration, "updatedAt": item.updated_at
                        }))
                    }
                },
            ).await;
            let (event, profile_fence, device_fence) = match mutation {
                Ok(guards) => guards,
                Err(_) => {
                    send_forbidden(
                        &mut stream,
                        "Owner-approved ClientSync profile binding is required",
                    )
                    .await;
                    return;
                }
            };
            if let Some(event) = event {
                manager
                    .broadcast_client_sync_event(&principal, "sync_progress", event)
                    .await;
            }
            let response_body = if ignored_stale {
                r#"{"ok":true,"ignored":"stale"}"#
            } else {
                r#"{"ok":true}"#
            };
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{response_body}",
                response_body.len()
            );
            let _ = tokio::time::timeout(
                REMOTE_RESPONSE_WRITE_TIMEOUT,
                stream.write_all(response.as_bytes()),
            )
            .await;
            drop(device_fence);
            drop(profile_fence);
        }
        ("POST", "/api/sync/library") => {
            let Some(caller) = get_device_by_token(&manager, auth_token.as_deref()).await else {
                send_unauthorized(&mut stream).await;
                return;
            };
            if !caller.capabilities.contains(&DeviceCapability::ClientSync) {
                send_forbidden(
                    &mut stream,
                    "Profile-scoped ClientSync authorization is required",
                )
                .await;
                return;
            }
            let Some(principal) = manager
                .client_sync_scope_for_authenticated_device(&caller.id)
                .await
            else {
                send_forbidden(
                    &mut stream,
                    "Owner-approved ClientSync profile binding is required",
                )
                .await;
                return;
            };
            let body = extract_body(&req_str);
            let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
                let resp = "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 26\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"error\":\"Invalid JSON\"}";
                let _ = stream.write_all(resp.as_bytes()).await;
                return;
            };
            let action = value
                .get("action")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let id = value
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if id.is_empty()
                || !matches!(
                    action.as_str(),
                    "toggle_favourite"
                        | "add_favourite"
                        | "remove_favourite"
                        | "toggle_watchlist"
                        | "add_watchlist"
                        | "remove_watchlist"
                        | "mark_watched"
                )
            {
                send_forbidden(
                    &mut stream,
                    "A valid profile-owned library action is required",
                )
                .await;
                return;
            }
            let mutation = manager.mutate_client_sync_library_for_device(
                &caller.id, auth_token.as_deref(), &principal, |library| {
                    match action.as_str() {
                    "toggle_favourite" => {
                        if let Some(index) = library.favourites.iter().position(|item| item == &id) {
                            library.favourites.remove(index);
                        } else { library.favourites.push(id.clone()); }
                    }
                    "add_favourite" => {
                        if !library.favourites.iter().any(|item| item == &id) { library.favourites.push(id.clone()); }
                    }
                    "remove_favourite" => library.favourites.retain(|item| item != &id),
                    "toggle_watchlist" => {
                        if let Some(index) = library.watchlist.iter().position(|item| item == &id) {
                            library.watchlist.remove(index);
                        } else { library.watchlist.push(id.clone()); }
                    }
                    "add_watchlist" => {
                        if !library.watchlist.iter().any(|item| item == &id) { library.watchlist.push(id.clone()); }
                    }
                    "remove_watchlist" => library.watchlist.retain(|item| item != &id),
                    "mark_watched" => library.watch_progress.retain(|item| item.item_ref != id),
                    _ => {}
                    }
                    serde_json::json!({ "favourites": &library.favourites, "watchlist": &library.watchlist })
                },
            ).await;
            let (event, profile_fence, device_fence) = match mutation {
                Ok(guards) => guards,
                Err(_) => {
                    send_forbidden(
                        &mut stream,
                        "Owner-approved ClientSync profile binding is required",
                    )
                    .await;
                    return;
                }
            };
            manager
                .broadcast_client_sync_event(&principal, "sync_library", event)
                .await;
            // Personal sync events are not emitted to the legacy global SSE bus.
            let response = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":true}";
            let _ = tokio::time::timeout(
                REMOTE_RESPONSE_WRITE_TIMEOUT,
                stream.write_all(response.as_bytes()),
            )
            .await;
            drop(device_fence);
            drop(profile_fence);
        }
        ("POST", "/api/cast") => {
            let caller_opt = get_device_by_token(&manager, auth_token.as_deref()).await;
            if caller_opt.is_none() {
                send_unauthorized(&mut stream).await;
                return;
            }
            let caller = caller_opt.unwrap();
            if !caller.capabilities.contains(&DeviceCapability::MediaCast) {
                send_forbidden(&mut stream, "Device lacks MediaCast capability").await;
                return;
            }

            let body = extract_body(&req_str);
            if let Ok(cast_obj) = serde_json::from_str::<serde_json::Value>(body) {
                let (dispatch_guard, caller) = match manager
                    .admit_device_command(
                        &caller.id,
                        auth_token.as_deref(),
                        &[DeviceCapability::MediaCast],
                    )
                    .await
                {
                    Ok(admitted) => admitted,
                    Err(CastDispatchRefusal::Unauthorized) => {
                        send_unauthorized(&mut stream).await;
                        return;
                    }
                    Err(CastDispatchRefusal::MissingCapability) => {
                        send_forbidden(&mut stream, "Device lacks MediaCast capability").await;
                        return;
                    }
                };
                let mut state = manager.inner.lock().await;
                record_audit_action(
                    &mut state.audit_log,
                    &caller.id,
                    &caller.name,
                    "MediaCast",
                    "CastMedia",
                    "Received media cast request",
                    "dispatched",
                );

                on_command(RemoteCommandEvent {
                    command: "cast_media".to_string(),
                    payload: cast_obj,
                    client_id: Some(caller.id),
                    timestamp: now_unix_secs(),
                });
                drop(state);
                drop(dispatch_guard);

                let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":true}";
                let _ = stream.write_all(resp.as_bytes()).await;
            } else {
                let err_resp = "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 26\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"error\":\"Invalid JSON\"}";
                let _ = stream.write_all(err_resp.as_bytes()).await;
            }
        }
        ("GET", "/api/events") | ("GET", "/events") => {
            let (tx, mut rx) = mpsc::channel(MAX_SSE_QUEUE);
            let (cancel_tx, mut cancel_rx) = oneshot::channel();
            let (drained_tx, drained_rx) = oneshot::channel();
            let subscriber = {
                let mut state = manager.inner.lock().await;
                let state = &mut *state;
                let revoking = &state.revoking_devices;
                let owner_id = state.trusted_devices.iter_mut().find_map(|device| {
                    if Some(device.auth_token.as_str()) == auth_token.as_deref()
                        && !device.revoked
                        && !revoking.contains(&device.id)
                        && !device.capabilities.is_empty()
                    {
                        device.last_seen_at = now_unix_secs();
                        Some(device.id.clone())
                    } else {
                        None
                    }
                });
                owner_id.map(|owner_id| {
                    let id = state.next_sse_id;
                    state.next_sse_id = state.next_sse_id.wrapping_add(1);
                    if state.trusted_devices.iter().any(|device| {
                        device.id == owner_id
                            && device.capabilities.contains(&DeviceCapability::ClientSync)
                    }) {
                        if let Some(principal) = state
                            .client_sync_scopes
                            .principal_for_device(&owner_id)
                            .cloned()
                        {
                            state.sse_client_sync_principals.insert(id, principal);
                        }
                    }
                    state.sse_senders.push((id, owner_id, tx));
                    state.sse_controls.insert(
                        id,
                        SseControl {
                            cancel: Some(cancel_tx),
                            drained: Some(drained_rx),
                        },
                    );
                    id
                })
            };
            let Some(subscriber_id) = subscriber else {
                send_unauthorized(&mut stream).await;
                return;
            };
            let mut _registration = SseRegistrationGuard {
                manager: manager.clone(),
                id: subscriber_id,
                drained: Some(drained_tx),
            };

            let initial_json = {
                let state = manager.inner.lock().await;
                serde_json::to_string(&state.playback_state).unwrap_or_else(|_| "{}".to_string())
            };

            let headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\nAccess-Control-Allow-Origin: *\r\n\r\n";
            if !write_sse_or_cancel(&mut stream, headers.as_bytes(), &mut cancel_rx).await {
                return;
            }

            let init_msg = format!("data: {initial_json}\n\n");
            if !write_sse_or_cancel(&mut stream, init_msg.as_bytes(), &mut cancel_rx).await {
                return;
            }

            loop {
                tokio::select! {
                    _ = &mut cancel_rx => break,
                    msg = rx.recv() => match msg {
                        Some(msg) => {
                            let sync_fences = match sse_client_sync_delivery_fences(&manager, subscriber_id, &msg).await {
                                Ok(fences) => fences,
                                Err(()) => continue,
                            };
                            if !write_sse_or_cancel(&mut stream, msg.as_bytes(), &mut cancel_rx).await { break; }
                            drop(sync_fences);
                        }
                        None => break,
                    }
                }
            }
        }
        _ => {
            let not_found =
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(not_found.as_bytes()).await;
        }
    }
}

#[cfg(any(test, feature = "syncplay-room-membership"))]
async fn handle_syncplay_room_request<S: tokio::io::AsyncWrite + Unpin>(
    manager: &RemoteServerManager,
    stream: &mut S,
    auth_token: Option<&str>,
    body: &str,
) {
    let Some(caller) = get_device_by_token(manager, auth_token).await else {
        send_unauthorized(stream).await;
        return;
    };
    if !caller.capabilities.contains(&DeviceCapability::ClientSync) {
        send_forbidden(stream, "Profile-scoped room membership is required").await;
        return;
    }
    let Some(principal) = manager
        .client_sync_scope_for_authenticated_device(&caller.id)
        .await
    else {
        send_forbidden(
            stream,
            "Owner-approved ClientSync profile binding is required",
        )
        .await;
        return;
    };
    let request = match serde_json::from_str::<SyncPlayRoomRequest>(body) {
        Ok(request) => request,
        Err(_) => {
            send_bad_request(stream, "Invalid room membership request").await;
            return;
        }
    };
    let invalid_room_id = |room_id: &str| {
        room_id.is_empty()
            || room_id.len() > MAX_SYNCPLAY_ROOM_ID_BYTES
            || !room_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    };
    let is_create = matches!(&request, SyncPlayRoomRequest::Create { .. });
    let is_resume = matches!(&request, SyncPlayRoomRequest::Resume { .. });
    let (requested_room, media_id) = match &request {
        SyncPlayRoomRequest::Capabilities {} => (None, None),
        SyncPlayRoomRequest::Create { media_id, .. } => (None, media_id.clone()),
        SyncPlayRoomRequest::Resume {
            room_id, media_id, ..
        }
        | SyncPlayRoomRequest::Join {
            room_id, media_id, ..
        }
        | SyncPlayRoomRequest::Leave {
            room_id, media_id, ..
        }
        | SyncPlayRoomRequest::Handoff {
            room_id, media_id, ..
        }
        | SyncPlayRoomRequest::Command {
            room_id, media_id, ..
        } => (Some(room_id.as_str()), media_id.clone()),
        SyncPlayRoomRequest::Ack {
            room_id, media_id, ..
        } => (Some(room_id.as_str()), Some(media_id.clone())),
    };
    let invalid_media = media_id.as_ref().is_some_and(|id| {
        id.len() != 64
            || !id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    });
    let invalid_request = match &request {
        SyncPlayRoomRequest::Create {
            media_id,
            position_ms,
            playing,
        } => {
            media_id.is_some() != position_ms.is_some()
                || media_id.is_some() != playing.is_some()
                || position_ms.is_some_and(|position| position > MAX_SYNCPLAY_SEEK_MS)
        }
        SyncPlayRoomRequest::Handoff {
            target_device_id, ..
        } => invalid_room_id(target_device_id),
        SyncPlayRoomRequest::Command {
            command_id,
            sequence,
            ..
        }
        | SyncPlayRoomRequest::Ack {
            command_id,
            sequence,
            ..
        } => {
            command_id.is_empty()
                || command_id.len() > 64
                || !command_id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
                || *sequence == 0
                || matches!(&request,
                    SyncPlayRoomRequest::Command {
                        command: SyncPlayPlaybackCommand::Seek { position_ms }, ..
                    } | SyncPlayRoomRequest::Ack { position_ms, .. }
                    if *position_ms > MAX_SYNCPLAY_SEEK_MS)
        }
        _ => false,
    };
    if invalid_request || invalid_media || requested_room.is_some_and(invalid_room_id) {
        send_bad_request(stream, "Invalid room membership request").await;
        return;
    }
    let admission = if media_id.is_some()
        || matches!(
            &request,
            SyncPlayRoomRequest::Command { .. } | SyncPlayRoomRequest::Handoff { .. }
        ) {
        manager
            .admit_syncplay_room_action_for_device(&caller.id, auth_token, &principal)
            .await
    } else {
        manager
            .admit_client_sync_event_for_device(&caller.id, auth_token, &principal)
            .await
    };
    let (profile_fence, device_fence) = match admission {
        Ok(guards) => guards,
        Err(_) => {
            send_forbidden(stream, "Current owner-approved profile binding is required").await;
            return;
        }
    };
    let room_id = if is_create {
        match generate_auth_token() {
            Ok(id) => format!("room-{id}"),
            Err(_) => {
                let response = r#"{"ok":false,"error":"Room service unavailable"}"#;
                let full = format!(
                    "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{response}",
                    response.len()
                );
                let _ = tokio::time::timeout(
                    REMOTE_RESPONSE_WRITE_TIMEOUT,
                    stream.write_all(full.as_bytes()),
                )
                .await;
                drop(device_fence);
                drop(profile_fence);
                return;
            }
        }
    } else {
        requested_room.unwrap_or_default().to_owned()
    };
    // Serialize room state transitions through event enqueue. Sequence numbers
    // are assigned while mutating state below; keeping this guard until the
    // event is enqueued prevents a later sequence from overtaking an earlier
    // request after the state lock is released.
    let _publication_order = manager.syncplay_publication_lock.lock().await;
    let mut room_event = None;
    let result = {
        let mut state = manager.inner.lock().await;
        let state = &mut *state;
        let binding = state
            .syncplay_rooms
            .rooms
            .get(&room_id)
            .and_then(|room| room.media.as_ref())
            .map(|media| media.id.as_str());
        if !state.client_sync_scopes_readable
            || state.client_sync_scopes.principal_for_device(&caller.id) != Some(&principal)
            || (!is_create && binding != media_id.as_deref())
        {
            Err(SyncPlayRoomError::Unavailable)
        } else {
            let reply = match request {
                SyncPlayRoomRequest::Capabilities {} => Ok(serde_json::json!({
                    "ok": true,
                    "capabilities": {
                        "syncPlayRooms": true,
                        "protocolVersion": 1,
                        "mediaProtocolVersion": syncplay_can_control(&state.trusted_devices, &caller.id).then_some(2),
                        "resumeSnapshot": "membership_sequence",
                        "playbackState": "not_authoritative",
                        "commandReceipt": "accepted_not_applied"
                    }
                })),
                SyncPlayRoomRequest::Create {
                    media_id,
                    position_ms,
                    playing,
                } => state
                    .syncplay_rooms
                    .create(
                        room_id.clone(),
                        media_id
                            .zip(position_ms)
                            .zip(playing)
                            .map(|((id, position), playing)| {
                                SyncPlayMedia::new(id, position, playing)
                            }),
                        &caller.id,
                        &principal,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    .map(|receipt| {
                        room_event = Some(serde_json::json!({
                            "roomId": receipt.room_id.clone(),
                            "generation": receipt.generation,
                            "sequence": receipt.sequence,
                            "kind": "room_created"
                        }));
                        serde_json::json!({"ok":true,"room":receipt})
                    }),
                SyncPlayRoomRequest::Resume {
                    room_id,
                    generation,
                    ..
                } => state
                    .syncplay_rooms
                    .resume(
                        &room_id,
                        generation,
                        &caller.id,
                        &principal,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    .map(|snapshot| serde_json::json!({"ok":true,"snapshot":snapshot})),
                SyncPlayRoomRequest::Join {
                    room_id,
                    generation,
                    ..
                } => state
                    .syncplay_rooms
                    .join(
                        &room_id,
                        generation,
                        &caller.id,
                        &principal,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    .map(|receipt| {
                        room_event = Some(serde_json::json!({
                            "roomId": receipt.room_id.clone(),
                            "generation": receipt.generation,
                            "sequence": receipt.sequence,
                            "kind": "member_joined",
                            "memberCount": receipt.member_count
                        }));
                        serde_json::json!({"ok":true,"room":receipt})
                    }),
                SyncPlayRoomRequest::Leave {
                    room_id,
                    generation,
                    ..
                } => state
                    .syncplay_rooms
                    .leave(
                        &room_id,
                        generation,
                        &caller.id,
                        &principal,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    .map(|receipt| {
                        room_event = Some(serde_json::json!({
                            "roomId": receipt.room_id.clone(),
                            "generation": receipt.generation,
                            "sequence": receipt.sequence,
                            "kind": if receipt.room_closed { "room_closed" } else { "member_left" },
                            "memberCount": receipt.member_count
                        }));
                        serde_json::json!({"ok":true,"room":receipt})
                    }),
                SyncPlayRoomRequest::Handoff {
                    room_id,
                    generation,
                    target_device_id,
                    ..
                } => state
                    .syncplay_rooms
                    .handoff(
                        &room_id,
                        generation,
                        &caller.id,
                        &principal,
                        &target_device_id,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    .map(|receipt| {
                        room_event = Some(serde_json::json!({
                            "roomId": receipt.room_id.clone(),
                            "generation": receipt.generation,
                            "sequence": receipt.sequence,
                            "kind": "host_transferred",
                            "hostDeviceId": target_device_id
                        }));
                        serde_json::json!({"ok":true,"room":receipt})
                    }),
                SyncPlayRoomRequest::Command {
                    room_id,
                    generation,
                    command_id,
                    sequence,
                    command,
                    ..
                } => state
                    .syncplay_rooms
                    .command(
                        &room_id,
                        generation,
                        &caller.id,
                        &principal,
                        &command_id,
                        sequence,
                        &command,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    .map(|(receipt, publish)| {
                        if publish {
                            room_event = Some(serde_json::json!({
                                "roomId": receipt.room_id.clone(),
                                "generation": receipt.generation,
                                "sequence": receipt.sequence,
                                "kind": "command",
                                "commandId": command_id,
                                "command": command.clone()
                            }));
                        }
                        serde_json::json!({"ok":true,"command":receipt})
                    }),
                SyncPlayRoomRequest::Ack {
                    room_id,
                    generation,
                    command_id,
                    sequence,
                    applied,
                    position_ms,
                    playing,
                    ..
                } => state
                    .syncplay_rooms
                    .resume(
                        &room_id,
                        generation,
                        &caller.id,
                        &principal,
                        &state.client_sync_scopes,
                        &state.trusted_devices,
                        &state.revoking_devices,
                    )
                    .and_then(|_| {
                        let media = state
                            .syncplay_rooms
                            .rooms
                            .get_mut(&room_id)
                            .and_then(|room| room.media.as_mut())
                            .ok_or(SyncPlayRoomError::Unavailable)?;
                        let ack = SyncPlayDecoderAck {
                            room_id,
                            generation,
                            media_id: media.id.clone(),
                            device_id: caller.id.clone(),
                            command_id,
                            sequence,
                            position_ms,
                            playing,
                            applied,
                            sampled_at_ms: media.elapsed_ms(Instant::now()),
                        };
                        media.acknowledge(ack)
                    }),
            };
            reply.and_then(|mut value| {
                if let Some(id) = media_id {
                    let room = state
                        .syncplay_rooms
                        .rooms
                        .get(&room_id)
                        .ok_or(SyncPlayRoomError::Unavailable)?;
                    room.attach_media_snapshot(&mut value, &caller.id, is_resume);
                    if let Some(event) = &mut room_event {
                        event["mediaId"] = serde_json::json!(id);
                    }
                }
                Ok(value)
            })
        }
    };
    let (status, reason, response) = match result {
        Ok(response) => (200, "OK", response.to_string()),
        Err(SyncPlayRoomError::Unavailable) => (
            404,
            "Not Found",
            r#"{"ok":false,"error":"Room unavailable"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::StaleGeneration) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Stale room generation"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::AlreadyMember) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Already a room member"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::NotMember) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Not a room member"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::NotHost) => (
            403,
            "Forbidden",
            r#"{"ok":false,"error":"Room host authorization required"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::HandoffToSelf) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Cannot hand off a room to its current host"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::CommandIdConflict) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Command identifier conflict"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::StaleSequence) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Stale room sequence"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::OutOfOrder) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Out-of-order room sequence"}"#.to_string(),
        ),
        Err(SyncPlayRoomError::Capacity) => (
            409,
            "Conflict",
            r#"{"ok":false,"error":"Room capacity reached"}"#.to_string(),
        ),
    };
    if let Some(event) = room_event {
        if let Some(generation) = event.get("generation").and_then(|value| value.as_u64()) {
            manager
                .broadcast_syncplay_room_event(&room_id, generation, event)
                .await;
        }
    }
    let full = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{response}",
        response.len()
    );
    let _ = tokio::time::timeout(
        REMOTE_RESPONSE_WRITE_TIMEOUT,
        stream.write_all(full.as_bytes()),
    )
    .await;
    drop(device_fence);
    drop(profile_fence);
}

#[derive(Debug, PartialEq, Eq)]
enum CastDispatchRefusal {
    Unauthorized,
    MissingCapability,
}

fn current_cast_dispatch_owner<'a>(
    devices: &'a [TrustedDevice],
    caller_id: &str,
    token: Option<&str>,
    required: &[DeviceCapability],
) -> Result<&'a TrustedDevice, CastDispatchRefusal> {
    let owner = devices
        .iter()
        .find(|device| {
            device.id == caller_id && !device.revoked && Some(device.auth_token.as_str()) == token
        })
        .ok_or(CastDispatchRefusal::Unauthorized)?;
    if !required
        .iter()
        .all(|scope| owner.capabilities.contains(scope))
    {
        return Err(CastDispatchRefusal::MissingCapability);
    }
    Ok(owner)
}

fn remote_command_capabilities(command: &str) -> Option<&'static [DeviceCapability]> {
    use DeviceCapability::{InputText, MediaBrowse, MediaCast, PlaybackControl, RemoteControl};

    match command {
        "dpad_up" | "dpad_down" | "dpad_left" | "dpad_right" | "dpad_select" | "back" | "home"
        | "subtitles" | "aspect" | "digit" | "keypad_digit" => Some(&[RemoteControl]),
        "play" | "pause" | "play_pause" | "seek_forward" | "seek_backward" | "seek_to"
        | "step_back" | "step_forward" | "mute" | "toggle_mute" | "vol_up" | "volume_up"
        | "vol_down" | "volume_down" | "ch_up" | "channel_up" | "ch_down" | "channel_down"
        | "tune_channel" => Some(&[RemoteControl, PlaybackControl]),
        "remote_search" => Some(&[RemoteControl, MediaBrowse]),
        "play_media_item" => Some(&[RemoteControl, MediaBrowse, PlaybackControl]),
        "input_text" => Some(&[RemoteControl, InputText]),
        "cast_media" => Some(&[RemoteControl, PlaybackControl, MediaCast]),
        _ => None,
    }
}

fn agent_command_capabilities(action: &str) -> Option<&'static [DeviceCapability]> {
    use DeviceCapability::{MediaBrowse, PlaybackControl, RemoteControl};

    match action {
        "search" | "query_epg" => Some(&[MediaBrowse]),
        "tune" => Some(&[RemoteControl, PlaybackControl]),
        "navigate" => Some(&[RemoteControl]),
        // Status and device summaries stay within the explicitly paired AiAgent scope.
        "status" | "list_devices" => Some(&[]),
        _ => None,
    }
}

async fn remove_sse_subscriber(manager: &RemoteServerManager, id: u64) {
    let mut state = manager.inner.lock().await;
    state
        .sse_senders
        .retain(|(subscriber_id, _, _)| *subscriber_id != id);
    state.sse_client_sync_principals.remove(&id);
    state.sse_controls.remove(&id);
}

async fn sse_client_sync_delivery_fences(
    manager: &RemoteServerManager,
    subscriber_id: u64,
    message: &str,
) -> Result<Option<(OwnedRwLockReadGuard<()>, OwnedRwLockReadGuard<()>)>, ()> {
    let envelope = serde_json::from_str::<serde_json::Value>(
        message.strip_prefix("data: ").unwrap_or("").trim(),
    )
    .ok();
    let Some(envelope) = envelope else {
        return Ok(None);
    };
    let Some(kind) = envelope.get("type").and_then(|kind| kind.as_str()) else {
        return Ok(None);
    };
    if kind == "sync_progress" || kind == "sync_library" {
        let (device_id, token, principal) = manager
            .client_sync_sse_admission(subscriber_id)
            .await
            .ok_or(())?;
        return manager
            .admit_client_sync_event_for_device(&device_id, Some(&token), &principal)
            .await
            .map(Some)
            .map_err(|_| ());
    }
    #[cfg(any(test, feature = "syncplay-room-membership"))]
    if kind == "syncplay_room" {
        let data = envelope.get("data").ok_or(())?;
        let room_id = data
            .get("roomId")
            .and_then(|value| value.as_str())
            .ok_or(())?;
        let generation = data
            .get("generation")
            .and_then(|value| value.as_u64())
            .ok_or(())?;
        let room_kind = data
            .get("kind")
            .and_then(|value| value.as_str())
            .ok_or(())?;
        if !matches!(
            room_kind,
            "room_created"
                | "member_joined"
                | "member_left"
                | "room_closed"
                | "host_transferred"
                | "command"
        ) {
            return Err(());
        }
        let (device_id, token, principal) = manager
            .client_sync_sse_admission(subscriber_id)
            .await
            .ok_or(())?;
        let guards = manager
            .admit_client_sync_event_for_device(&device_id, Some(&token), &principal)
            .await
            .map_err(|_| ())?;
        if !manager
            .syncplay_room_sse_delivery_is_current(
                subscriber_id,
                &principal,
                room_id,
                generation,
                room_kind,
                data.get("mediaId").and_then(|value| value.as_str()),
            )
            .await
        {
            return Err(());
        }
        return Ok(Some(guards));
    }
    Ok(None)
}

async fn write_sse_or_cancel<S: tokio::io::AsyncWrite + Unpin>(
    stream: &mut S,
    bytes: &[u8],
    cancel: &mut oneshot::Receiver<()>,
) -> bool {
    tokio::time::timeout(REMOTE_RESPONSE_WRITE_TIMEOUT, async {
        tokio::select! {
            _ = cancel => false,
            result = stream.write_all(bytes) => result.is_ok(),
        }
    })
    .await
    .unwrap_or(false)
}

async fn read_http_request<S: tokio::io::AsyncRead + Unpin>(
    stream: &mut S,
) -> Result<Vec<u8>, u16> {
    let mut request = Vec::with_capacity(4096);
    let mut chunk = [0_u8; 4096];
    let header_end = loop {
        if let Some(end) = request
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .map(|index| index + 4)
            .or_else(|| {
                request
                    .windows(2)
                    .position(|window| window == b"\n\n")
                    .map(|index| index + 2)
            })
        {
            break end;
        }
        if request.len() >= MAX_REQUEST_HEADERS || request.len() >= MAX_REQUEST_SIZE {
            return Err(413);
        }
        let limit = chunk
            .len()
            .min(MAX_REQUEST_HEADERS - request.len())
            .min(MAX_REQUEST_SIZE - request.len());
        let read = stream.read(&mut chunk[..limit]).await.map_err(|_| 400u16)?;
        if read == 0 {
            return Err(400);
        }
        request.extend_from_slice(&chunk[..read]);
    };
    if header_end > MAX_REQUEST_HEADERS {
        return Err(413);
    }

    let headers = std::str::from_utf8(&request[..header_end]).map_err(|_| 400u16)?;
    let mut content_length = None;
    for line in headers.lines().skip(1) {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        if name.eq_ignore_ascii_case("transfer-encoding") {
            return Err(400);
        }
        if name.eq_ignore_ascii_case("content-length") {
            if content_length.is_some() {
                return Err(400);
            }
            let value = value.trim();
            if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
                return Err(400);
            }
            content_length = Some(value.parse::<usize>().map_err(|_| 413u16)?);
        }
    }
    let content_length = content_length.unwrap_or(0);
    let request_end = header_end
        .checked_add(content_length)
        .filter(|end| *end <= MAX_REQUEST_SIZE)
        .ok_or(413u16)?;
    if request.len() > request_end {
        return Err(400);
    }

    while request.len() < request_end {
        let limit = chunk.len().min(request_end - request.len());
        let read = stream.read(&mut chunk[..limit]).await.map_err(|_| 400u16)?;
        if read == 0 {
            return Err(400);
        }
        request.extend_from_slice(&chunk[..read]);
    }
    Ok(request)
}

fn extract_body(request: &str) -> &str {
    if let Some(idx) = request.find("\r\n\r\n") {
        return &request[idx + 4..];
    }
    if let Some(idx) = request.find("\n\n") {
        return &request[idx + 2..];
    }
    ""
}

async fn get_device_by_token(
    manager: &RemoteServerManager,
    token: Option<&str>,
) -> Option<TrustedDevice> {
    let tok = token?;
    let mut state = manager.inner.lock().await;
    let state = &mut *state;
    let revoking = &state.revoking_devices;
    for dev in &mut state.trusted_devices {
        if dev.auth_token == tok && !dev.revoked && !revoking.contains(&dev.id) {
            dev.last_seen_at = now_unix_secs();
            return Some(dev.clone());
        }
    }
    None
}

async fn validate_token(
    manager: &RemoteServerManager,
    token: Option<&str>,
    required_caps: &[DeviceCapability],
) -> bool {
    let mut state = manager.inner.lock().await;
    validate_token_in_state(&mut state, token, required_caps)
}

fn validate_token_in_state(
    state: &mut ServerInner,
    token: Option<&str>,
    required_caps: &[DeviceCapability],
) -> bool {
    let tok = match token {
        Some(t) => t,
        None => return false,
    };
    let revoking = &state.revoking_devices;
    for dev in &mut state.trusted_devices {
        if dev.auth_token == tok && !dev.revoked && !revoking.contains(&dev.id) {
            dev.last_seen_at = now_unix_secs();
            if required_caps.is_empty() {
                return true;
            }
            return required_caps
                .iter()
                .any(|cap| dev.capabilities.contains(cap));
        }
    }
    false
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PairResponse {
    ok: bool,
    token: String,
    device_id: String,
    device_name: String,
    server_version: String,
    capabilities: Vec<DeviceCapability>,
}

async fn handle_pair_request(
    manager: &RemoteServerManager,
    body_str: &str,
    ip: String,
    ua: Option<String>,
) -> Result<PairResponse, String> {
    let parsed: serde_json::Value =
        serde_json::from_str(body_str).map_err(|_| "Malformed request body.".to_string())?;
    let pin_attempt = parsed
        .get("pin")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let client_name = parsed
        .get("deviceName")
        .and_then(|v| v.as_str())
        .unwrap_or("Mobile Remote")
        .trim();
    let dev_type_str = parsed
        .get("deviceType")
        .and_then(|v| v.as_str())
        .unwrap_or("phone");

    let device_type = match dev_type_str.to_lowercase().as_str() {
        "tablet" => DeviceType::Tablet,
        "tv" => DeviceType::Tv,
        "aiagent" | "agent" => DeviceType::AiAgent,
        "desktopclient" | "desktop" => DeviceType::DesktopClient,
        _ => DeviceType::Phone,
    };

    let mut state = manager.inner.lock().await;

    let now = Instant::now();
    if let Some((last_failure, attempts)) = state.pairing_failures.get(&ip) {
        if *attempts >= MAX_FAILED_ATTEMPTS
            && now.duration_since(*last_failure) < Duration::from_secs(LOCKOUT_DURATION_SECS)
        {
            let secs_left = Duration::from_secs(LOCKOUT_DURATION_SECS)
                .saturating_sub(now.duration_since(*last_failure))
                .as_secs();
            return Err(format!(
                "Too many failed attempts. Try again in {secs_left}s."
            ));
        }
    }

    if state.pairing_pin.trim().len() < 4 {
        return Err("Secure pairing credentials are unavailable.".to_string());
    }

    if pin_attempt == state.pairing_pin {
        let token = generate_auth_token()
            .map_err(|_| "Could not generate secure pairing credentials.".to_string())?;
        let device_id = generate_device_id()
            .map_err(|_| "Could not generate secure pairing credentials.".to_string())?;
        state.pairing_failures.remove(&ip);

        let capabilities = match device_type {
            DeviceType::AiAgent => vec![
                DeviceCapability::AiAgent,
                DeviceCapability::MediaBrowse,
                DeviceCapability::PlaybackControl,
                DeviceCapability::RemoteControl,
            ],
            DeviceType::DesktopClient => vec![
                DeviceCapability::ClientSync,
                DeviceCapability::MediaBrowse,
                DeviceCapability::PlaybackControl,
                DeviceCapability::MediaCast,
            ],
            _ => vec![
                DeviceCapability::RemoteControl,
                DeviceCapability::PlaybackControl,
                DeviceCapability::InputText,
                DeviceCapability::MediaBrowse,
                DeviceCapability::MediaCast,
            ],
        };

        let trusted = TrustedDevice {
            id: device_id.clone(),
            name: client_name.to_string(),
            device_type,
            capabilities: capabilities.clone(),
            auth_token: token.clone(),
            paired_at: now_unix_secs(),
            last_seen_at: now_unix_secs(),
            ip_address: Some(ip),
            user_agent: ua,
            revoked: false,
        };

        if let Some(ref dir) = state.data_dir {
            let mut devices = state.trusted_devices.clone();
            devices.push(trusted.clone());
            save_trusted_devices_to_disk(dir, &devices)
                .map_err(|_| "Device pairing could not be saved safely.".to_string())?;
        }
        state.trusted_devices.push(trusted.clone());

        record_audit_action(
            &mut state.audit_log,
            &device_id,
            client_name,
            "Authentication",
            "PairDevice",
            "Device paired successfully via PIN",
            "success",
        );

        Ok(PairResponse {
            ok: true,
            token,
            device_id,
            device_name: client_name.to_string(),
            server_version: env!("CARGO_PKG_VERSION").to_string(),
            capabilities,
        })
    } else {
        let entry = state.pairing_failures.entry(ip.clone()).or_insert((now, 0));
        if now.duration_since(entry.0) >= Duration::from_secs(LOCKOUT_DURATION_SECS) {
            *entry = (now, 0);
        }
        entry.0 = now;
        entry.1 = entry.1.saturating_add(1);
        let attempts = entry.1;
        if state.pairing_failures.len() > 256 {
            state.pairing_failures.retain(|_, (last, _)| {
                now.duration_since(*last) < Duration::from_secs(LOCKOUT_DURATION_SECS)
            });
            while state.pairing_failures.len() > 256 {
                let oldest = state
                    .pairing_failures
                    .iter()
                    .min_by_key(|(_, (last, _))| *last)
                    .map(|(peer, _)| peer.clone());
                if let Some(peer) = oldest {
                    state.pairing_failures.remove(&peer);
                }
            }
        }
        if attempts >= MAX_FAILED_ATTEMPTS {
            Err("Maximum attempts exceeded. Server locked for 30s.".to_string())
        } else {
            let remaining = MAX_FAILED_ATTEMPTS - attempts;
            Err(format!(
                "Invalid pairing PIN. {remaining} attempts remaining."
            ))
        }
    }
}

async fn send_unauthorized<S: tokio::io::AsyncWrite + Unpin>(stream: &mut S) {
    let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: 35\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":false,\"error\":\"Unauthorized\"}";
    let _ = stream.write_all(resp.as_bytes()).await;
}

async fn send_bad_request<S: tokio::io::AsyncWrite + Unpin>(stream: &mut S, reason: &str) {
    let body = format!(r#"{{"ok":false,"error":"{reason}"}}"#);
    let resp = format!(
        "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes()).await;
}

async fn send_forbidden<S: tokio::io::AsyncWrite + Unpin>(stream: &mut S, reason: &str) {
    let body = format!(r#"{{"ok":false,"error":"{reason}"}}"#);
    let resp = format!(
        "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes()).await;
}

fn percent_decode_simple(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Only an exact current owner-qualified published row may open a paired
/// provider stream. Hold the remote publication lock while the native
/// provider's owner + durable source lock admits the opaque proxy session.
/// No network awaits or renderer-supplied URL resolution occur in this section.
async fn open_paired_xtream_stream(
    manager: &RemoteServerManager,
    caller: &TrustedDevice,
    target_cid: Option<&str>,
    target_mid: Option<&str>,
    expected_url: &str,
) -> Result<crate::lan_proxy::OpenedLanStream, String> {
    let refused = || "Provider stream is unavailable; refresh the source and try again.".to_owned();
    let reference = crate::xtream_ref::parse_owned_stream_ref(expected_url).ok_or_else(refused)?;
    let state = manager.inner.lock().await;
    if !state.trusted_devices.iter().any(|d| {
        d.id == caller.id
            && d.auth_token == caller.auth_token
            && !d.revoked
            && (d.capabilities.contains(&DeviceCapability::ClientSync)
                || d.capabilities.contains(&DeviceCapability::PlaybackControl))
    }) {
        return Err(refused());
    }
    // Check the target again after acquiring the lock, including owner and
    // item identity, the exact requested URL, and role. Pending retained rows
    // are browse-only until their own source has a current ready publication.
    match (target_cid, target_mid) {
        (Some(cid), None) => {
            let ownership = state.channel_ownership.as_ref().ok_or_else(refused)?;
            if reference.role != "live"
                || reference.extension.is_some()
                || cid != format!("{}~{}", reference.source_id, reference.item_id)
                || ownership.by_member.get(cid).map(String::as_str) != Some(reference.source_id)
                || ownership.pending.contains(reference.source_id)
                || state.channels.iter().filter(|c| c.id == cid).count() != 1
                || !state
                    .channels
                    .iter()
                    .any(|c| c.id == cid && c.stream_url.as_deref() == Some(expected_url))
            {
                return Err(refused());
            }
        }
        (None, Some(mid)) => {
            // A series catalogue title is not an episode. Current paired
            // media publication has title IDs, not verified episode IDs.
            // Allow only exact movie rows; no live/series masquerading.
            if reference.role != "movie"
                || mid != format!("{}:{}", reference.source_id, reference.item_id)
                || state.media.iter().filter(|m| m.id == mid).count() != 1
                || !state.media.iter().any(|m| {
                    m.id == mid
                        && m.kind == "movie"
                        && m.source_id.as_deref() == Some(reference.source_id)
                        && m.stream_url.as_deref() == Some(expected_url)
                })
            {
                return Err(refused());
            }
        }
        _ => return Err(refused()),
    }
    #[cfg(any(feature = "desktop", test))]
    {
        let providers = manager.xtream_providers.as_ref().ok_or_else(refused)?;
        // Map every failure to a fixed message: upstream URL paths may
        // contain credentials and must not appear in a paired response.
        providers
            .with_paired_stream_url(reference, |url| {
                manager
                    .stream_proxy
                    .open(&caller.id, url.as_str())
                    .map_err(|_| {
                        crate::ingest::IngestError::new(
                            crate::ingest::ErrorCode::Storage,
                            "Paired provider stream admission failed.",
                        )
                    })
            })
            .map_err(|_| refused())
    }
    #[cfg(not(any(feature = "desktop", test)))]
    {
        Err(refused())
    }
}

async fn handle_open_proxy_stream<S: tokio::io::AsyncWrite + Unpin>(
    stream: &mut S,
    manager: &RemoteServerManager,
    caller: &TrustedDevice,
    target_cid: Option<String>,
    target_mid: Option<String>,
    host_header: Option<&str>,
) {
    let (found_stream, found_local_file, local_roots, local_ip, port) = {
        let state = manager.inner.lock().await;
        let found = if let Some(ref cid) = target_cid {
            state
                .channels
                .iter()
                .find(|c| &c.id == cid)
                .and_then(|c| c.stream_url.clone())
        } else if let Some(ref mid) = target_mid {
            state
                .media
                .iter()
                .find(|m| &m.id == mid)
                .and_then(|m| m.stream_url.clone())
        } else {
            None
        };
        let local_file = target_mid
            .as_ref()
            .and_then(|mid| state.local_media_files.get(mid).cloned());
        (
            found,
            local_file,
            state.local_media_roots.clone(),
            state.local_ip.clone(),
            state.port,
        )
    };

    let target_label = if let Some(ref cid) = target_cid {
        format!("channelId={cid}")
    } else if let Some(ref mid) = target_mid {
        format!("mediaId={mid}")
    } else {
        "unknown".to_string()
    };

    let open_result = if let Some(ref local_path) = found_local_file {
        manager
            .stream_proxy
            .open_local_file(&caller.id, local_path, &local_roots)
    } else if let Some(upstream_url) = found_stream {
        if upstream_url.to_ascii_lowercase().starts_with("xtream:") {
            open_paired_xtream_stream(
                manager,
                caller,
                target_cid.as_deref(),
                target_mid.as_deref(),
                &upstream_url,
            )
            .await
        } else {
            manager.stream_proxy.open(&caller.id, &upstream_url)
        }
    } else {
        let err_body = r#"{"ok":false,"error":"Channel or media stream not found"}"#;
        let resp = format!(
            "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
            err_body.len(),
            err_body
        );
        let _ = tokio::time::timeout(
            REMOTE_RESPONSE_WRITE_TIMEOUT,
            stream.write_all(resp.as_bytes()),
        )
        .await;
        return;
    };

    match open_result {
        Ok(opened) => {
            {
                let mut state = manager.inner.lock().await;
                record_audit_action(
                    &mut state.audit_log,
                    &caller.id,
                    &caller.name,
                    "ClientSync",
                    "OpenProxyStream",
                    &target_label,
                    "success",
                );
            }
            let host_authority = host_header
                .map(|h| h.trim().to_string())
                .filter(|h| !h.is_empty() && !h.contains('/') && !h.contains('@'))
                .unwrap_or_else(|| format!("{local_ip}:{port}"));
            let proxy_url = format!("http://{host_authority}{}", opened.proxy_path);
            let json_body = serde_json::json!({
                "ok": true,
                "channelId": target_cid.unwrap_or_default(),
                "mediaId": target_mid.unwrap_or_default(),
                "sessionKey": opened.session_key,
                "proxyPath": opened.proxy_path,
                "streamUrl": proxy_url,
                "format": opened.format
            })
            .to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json_body.len(),
                json_body
            );
            let _ = tokio::time::timeout(
                REMOTE_RESPONSE_WRITE_TIMEOUT,
                stream.write_all(resp.as_bytes()),
            )
            .await;
        }
        Err(reason) => {
            let json_body = serde_json::json!({
                "ok": false,
                "error": reason
            })
            .to_string();
            let resp = format!(
                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
                json_body.len(),
                json_body
            );
            let _ = tokio::time::timeout(
                REMOTE_RESPONSE_WRITE_TIMEOUT,
                stream.write_all(resp.as_bytes()),
            )
            .await;
        }
    }
}

pub fn get_pwa_manifest_json() -> &'static str {
    r##"{"name":"Kinora TV Remote","short_name":"Kinora","description":"Wireless companion remote for Kinora TV","start_url":"/","display":"standalone","orientation":"portrait","background_color":"#050507","theme_color":"#050507","icons":[{"src":"/icon.svg","sizes":"any","type":"image/svg+xml","purpose":"any maskable"}]}"##
}

pub fn get_pwa_icon_svg() -> &'static str {
    r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#050507"/><g transform="translate(8 8) scale(1.5)"><path d="M6 5.5C6 4.7 6.7 4 7.5 4h3c.8 0 1.5.7 1.5 1.5v21c0 .8-.7 1.5-1.5 1.5h-3C6.7 28 6 27.3 6 26.5z" fill="#E50914"/><path d="M11 15l9.5-10.2c.5-.5 1.2-.8 1.9-.8H25c.8 0 1.4.8 1 1.6L24 10l-8.5 5.5z" fill="#ff3d4a"/><path d="M15.5 16.5L24 22l2 4.4c.4.8-.2 1.6-1 1.6h-2.6c-.7 0-1.4-.3-1.9-.8L11 17z" fill="#9e040c"/><path d="M7.5 9.5c0-.7.8-1.2 1.4-.8L19 15.2c.6.4.6 1.2 0 1.6L8.9 23.3c-.6.4-1.4-.1-1.4-.8z" fill="#050507"/><path d="M9.2 11.4c0-.5.6-.8 1-.6L17 15.5c.4.3.4.7 0 1l-6.8 4.7c-.4.2-1-.1-1-.6z" fill="#E50914"/></g></svg>"##
}

pub fn get_embedded_remote_html() -> &'static str {
    r##"<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Kinora Remote</title>
  <meta name="theme-color" content="#050507">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Kinora">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="apple-touch-icon" href="/icon.svg">
  <link rel="icon" type="image/svg+xml" href="/icon.svg">
  <style>
    :root {
      --bg: #050507;
      --nav: #000000;
      --surface: #0e0e12;
      --surface-2: #14141a;
      --surface-3: #1a1a22;
      --line: rgba(255, 255, 255, 0.08);
      --line-strong: rgba(255, 255, 255, 0.16);
      --text: #f5f5f5;
      --text-2: #b4b7bd;
      --text-3: #9a9fa8;
      --accent: #E50914;
      --accent-hover: #F40612;
      --accent-active: #B90018;
      --accent-text: #ff6b73;
      --ok: #3ecf8e;
      --warn: #f2b84b;
      --bad: #ff7070;
      --radius-sm: 6px;
      --radius: 8px;
      --radius-lg: 12px;
      --focus-ring: 0 0 0 2px #050507, 0 0 0 4px #ff6b73;
      --header-h: 52px;
      --nav-h: 58px;
    }

    * {
      box-sizing: border-box;
      -webkit-tap-highlight-color: transparent;
      margin: 0;
      padding: 0;
    }

    html, body {
      height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: "Hanken Grotesk", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      overflow-x: hidden;
    }

    body {
      height: 100dvh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      padding-top: env(safe-area-inset-top);
      padding-left: env(safe-area-inset-left);
      padding-right: env(safe-area-inset-right);
    }

    button, input {
      font-family: inherit;
      color: inherit;
    }

    button:focus-visible,
    input:focus-visible {
      outline: none;
      box-shadow: var(--focus-ring);
    }

    /* Top App Header */
    .header {
      flex: none;
      height: var(--header-h);
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0 16px;
      background: var(--nav);
      border-bottom: 1px solid var(--line);
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .brand-mark {
      flex: none;
      filter: drop-shadow(0 2px 8px rgba(229, 9, 20, 0.35));
    }

    .brand-wordmark {
      display: inline-flex;
      align-items: flex-start;
      gap: 3.5px;
      white-space: nowrap;
      line-height: 1;
    }

    .brand-name {
      font-size: 1.05rem;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: #ffffff;
      line-height: 1;
    }

    .brand-tag {
      font-size: 0.68rem;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: var(--accent);
      background: transparent;
      border: none;
      padding: 0;
      line-height: 1;
      align-self: flex-start;
      margin-top: 0.5px;
    }

    .header-right {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    .conn-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.75rem;
      font-weight: 600;
      line-height: 1;
      color: var(--ok);
    }

    .conn-pill.offline { color: var(--warn); }

    .conn-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
      flex-shrink: 0;
    }

    .btn-unpair {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 32px;
      padding: 0 12px;
      background: var(--surface-2);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius-sm);
      color: var(--text-2);
      font-size: 0.78rem;
      font-weight: 600;
      line-height: 1;
      cursor: pointer;
    }

    .btn-unpair:active {
      background: var(--surface-3);
      color: var(--text);
    }

    /* Pairing Screen */
    #pairingView {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px 20px calc(24px + env(safe-area-inset-bottom));
    }

    .pairing-card {
      width: 100%;
      max-width: 360px;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius-lg);
      padding: 28px 22px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .pairing-brand {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      text-align: center;
    }

    .pairing-title {
      font-size: 1.25rem;
      font-weight: 700;
      letter-spacing: -0.01em;
    }

    .pairing-sub {
      font-size: 0.875rem;
      line-height: 1.45;
      color: var(--text-2);
    }

    .field-label {
      display: block;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--text-2);
      margin-bottom: 6px;
    }

    .pin-input {
      width: 100%;
      min-height: 56px;
      font-size: 1.75rem;
      font-weight: 800;
      letter-spacing: 0.35em;
      text-align: center;
      padding: 10px 14px;
      background: var(--surface-2);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      color: var(--text);
      font-variant-numeric: tabular-nums;
    }

    .text-input {
      width: 100%;
      min-height: 46px;
      font-size: 0.95rem;
      padding: 10px 14px;
      background: var(--surface-2);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      color: var(--text);
    }

    .text-input::placeholder,
    .pin-input::placeholder {
      color: var(--text-3);
    }

    .btn-primary {
      width: 100%;
      min-height: 48px;
      background: var(--accent);
      border: 1px solid var(--accent);
      color: #ffffff;
      font-size: 0.95rem;
      font-weight: 700;
      border-radius: var(--radius);
      cursor: pointer;
      transition: background-color 120ms ease, transform 90ms ease;
    }

    .btn-primary:hover { background: var(--accent-hover); }
    .btn-primary:active { background: var(--accent-active); transform: scale(0.98); }

    .pair-error {
      min-height: 20px;
      font-size: 0.84rem;
      color: var(--bad);
      text-align: center;
    }

    /* Authenticated Main Shell */
    #mainViews {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: hidden;
    }

    .view-content {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 12px 14px calc(var(--nav-h) + 16px + env(safe-area-inset-bottom));
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      max-width: 520px;
      width: 100%;
      margin: 0 auto;
      min-height: 0;
    }

    /* Main Remote Tab: engineered to fit cleanly on ONE phone screen without scrolling */
    #viewRemote {
      gap: 10px;
      padding: 10px 14px calc(var(--nav-h) + 10px + env(safe-area-inset-bottom));
      justify-content: space-between;
      overflow-y: auto;
    }

    /* Feedback Toast */
    .toast {
      position: fixed;
      top: calc(var(--header-h) + 8px + env(safe-area-inset-top));
      left: 50%;
      transform: translateX(-50%) translateY(-8px);
      z-index: 40;
      background: var(--surface-3);
      border: 1px solid var(--line-strong);
      color: var(--text);
      padding: 7px 14px;
      border-radius: var(--radius);
      font-size: 0.8rem;
      font-weight: 600;
      opacity: 0;
      pointer-events: none;
      transition: opacity 150ms ease, transform 150ms ease;
      max-width: calc(100vw - 32px);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .toast.show {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }

    /* Update Banner */
    .update-bar {
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 14px;
      background: var(--surface-2);
      border-bottom: 1px solid color-mix(in oklab, var(--accent) 45%, var(--line));
      font-size: 0.8rem;
      color: var(--text);
    }

    .update-bar.show {
      display: flex;
    }

    .update-bar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: none;
    }

    .update-bar a {
      color: var(--accent);
      font-weight: 600;
      text-decoration: none;
    }

    .update-bar button {
      background: transparent;
      border: 1px solid var(--line-strong);
      color: var(--text-2);
      border-radius: 6px;
      padding: 3px 8px;
      font-size: 0.75rem;
      cursor: pointer;
    }

    /* Now Playing Card */
    .now-playing {
      flex: none;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      padding: 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .np-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .np-meta { min-width: 0; flex: 1; }

    .np-title {
      font-size: 0.94rem;
      font-weight: 700;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .np-channel {
      font-size: 0.76rem;
      color: var(--text-2);
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .live-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 3px 8px;
      border-radius: 4px;
      background: var(--accent);
      color: #ffffff;
      font-size: 0.68rem;
      font-weight: 800;
      letter-spacing: 0.06em;
      line-height: 1;
      flex-shrink: 0;
    }

    .live-badge.vod {
      background: var(--surface-3);
      color: var(--text-2);
      border: 1px solid var(--line-strong);
    }

    .seek-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .seek-time {
      font-size: 0.72rem;
      color: var(--text-2);
      font-variant-numeric: tabular-nums;
      min-width: 36px;
    }

    .seek-time.right { text-align: right; }

    .seek-slider {
      flex: 1;
      accent-color: var(--accent);
      height: 5px;
      cursor: pointer;
    }

    .seek-slider:disabled {
      opacity: 0.45;
      cursor: default;
    }

    /* Sculpted Hardware D-Pad & Couch Swipe Trackpad */
    .dpad-stage {
      flex: 1;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 176px;
    }

    .pad-mode-bar {
      position: absolute;
      top: 0;
      right: 0;
      display: inline-flex;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: 999px;
      padding: 2px;
      gap: 2px;
      z-index: 4;
    }

    .pad-mode-btn {
      min-height: 26px;
      padding: 2px 9px;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: var(--text-2);
      font-size: 0.68rem;
      font-weight: 700;
      cursor: pointer;
    }

    .pad-mode-btn.active {
      background: var(--accent);
      color: #ffffff;
    }

    .trackpad-surface {
      width: min(260px, 100%);
      height: clamp(168px, 24dvh, 206px);
      border-radius: 18px;
      background: radial-gradient(circle at 50% 45%, var(--surface-2) 0%, var(--surface) 100%);
      border: 1px solid var(--line-strong);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 10px 26px rgba(0, 0, 0, 0.45);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      touch-action: none;
      user-select: none;
      cursor: pointer;
      transition: border-color 120ms ease, background-color 120ms ease;
    }

    .trackpad-surface.active-pulse {
      border-color: var(--accent);
    }

    .trackpad-hint {
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--text);
    }

    .trackpad-sub {
      font-size: 0.7rem;
      color: var(--text-3);
    }

    .keypad-actions-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }

    .dpad-ring {
      width: clamp(176px, 26dvh, 212px);
      height: clamp(176px, 26dvh, 212px);
      position: relative;
      border-radius: 50%;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.55);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .dpad-btn {
      position: absolute;
      width: 50px;
      height: 44px;
      background: var(--surface-2);
      border: 1px solid var(--line);
      color: var(--text);
      border-radius: var(--radius);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 100ms ease, transform 90ms ease;
    }

    .dpad-btn:active {
      background: var(--surface-3);
      border-color: var(--line-strong);
      transform: scale(0.94);
    }

    .dpad-up { top: 8px; left: 50%; transform: translateX(-50%); }
    .dpad-up:active { transform: translateX(-50%) scale(0.94); }
    .dpad-down { bottom: 8px; left: 50%; transform: translateX(-50%); }
    .dpad-down:active { transform: translateX(-50%) scale(0.94); }
    .dpad-left { left: 8px; top: 50%; width: 44px; height: 50px; transform: translateY(-50%); }
    .dpad-left:active { transform: translateY(-50%) scale(0.94); }
    .dpad-right { right: 8px; top: 50%; width: 44px; height: 50px; transform: translateY(-50%); }
    .dpad-right:active { transform: translateY(-50%) scale(0.94); }

    .dpad-ok {
      width: 68px;
      height: 68px;
      border-radius: 50%;
      background: var(--accent);
      border: 2px solid #ff4d57;
      color: #ffffff;
      font-size: 0.92rem;
      font-weight: 800;
      letter-spacing: 0.04em;
      cursor: pointer;
      box-shadow: 0 0 20px rgba(229, 9, 20, 0.35);
      transition: background-color 100ms ease, transform 90ms ease;
    }

    .dpad-ok:active {
      background: var(--accent-active);
      transform: scale(0.93);
    }

    /* Action & Transport Rows */
    .remote-controls {
      flex: none;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .action-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }

    .ctrl-btn {
      min-height: 44px;
      padding: 6px 6px;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      color: var(--text);
      font-size: 0.82rem;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      cursor: pointer;
      transition: background-color 100ms ease, transform 90ms ease;
    }

    .ctrl-btn:active {
      background: var(--surface-3);
      transform: scale(0.96);
    }

    .ctrl-btn.is-active {
      background: rgba(229, 9, 20, 0.16);
      border-color: var(--accent);
      color: var(--text);
    }

    /* Compact Horizontal Volume & Channel Rockers (fits one screen, >=44px targets) */
    .rockers {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }

    .rocker {
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      display: grid;
      grid-template-columns: 44px 1fr 44px;
      align-items: center;
      min-height: 46px;
      overflow: hidden;
    }

    .rocker-btn {
      min-height: 46px;
      width: 44px;
      background: var(--surface-2);
      border: none;
      color: var(--text);
      font-size: 1.15rem;
      font-weight: 700;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .rocker-btn:active { background: var(--surface-3); }

    .rocker-label {
      text-align: center;
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--text-2);
      padding: 0 4px;
      border-left: 1px solid var(--line);
      border-right: 1px solid var(--line);
      line-height: 46px;
    }

    /* Keypad & Typing View */
    .panel {
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .section-heading {
      font-size: 0.82rem;
      font-weight: 700;
      color: var(--text-2);
      letter-spacing: 0.02em;
    }

    .keypad-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      max-width: 340px;
      width: 100%;
      margin: 0 auto;
    }

    .key-btn {
      min-height: 48px;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      color: var(--text);
      font-size: 1.2rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
    }

    .key-btn:active {
      background: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }

    .key-btn.key-action {
      font-size: 0.85rem;
      color: var(--text-2);
      background: var(--surface-2);
    }

    /* Search & Filter Toolbar */
    .toolbar {
      display: flex;
      gap: 8px;
      align-items: center;
      flex: none;
    }

    .btn-ghost {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 46px;
      padding: 0 14px;
      background: var(--surface-2);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      color: var(--text);
      font-size: 0.82rem;
      font-weight: 600;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }

    .btn-ghost:active { background: var(--surface-3); }

    /* Channel Rows with Crisp Logos / Kinora Monogram Tiles */
    .list-stack {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .channel-item {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 12px;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      cursor: pointer;
      transition: border-color 120ms ease, background-color 120ms ease;
    }

    .channel-item:active {
      background: var(--surface-2);
      border-color: var(--accent);
    }

    .art-tile {
      width: 52px;
      height: 38px;
      border-radius: var(--radius-sm);
      background: var(--surface-2);
      border: 1px solid var(--line-strong);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      overflow: hidden;
      position: relative;
      font-size: 0.76rem;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: var(--text);
    }

    .art-tile.poster {
      width: 46px;
      height: 68px;
    }

    .art-tile img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .item-body {
      min-width: 0;
      flex: 1;
    }

    .item-head {
      display: flex;
      align-items: baseline;
      gap: 6px;
    }

    .channel-num {
      font-size: 0.76rem;
      font-weight: 700;
      color: var(--accent-text);
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }

    .item-title {
      font-size: 0.94rem;
      font-weight: 700;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .item-sub {
      font-size: 0.78rem;
      color: var(--text-2);
      margin-top: 3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .kind-tag {
      display: inline-block;
      font-size: 0.66rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 2px 6px;
      border-radius: 4px;
      background: var(--surface-3);
      border: 1px solid var(--line-strong);
      color: var(--text-2);
      margin-right: 6px;
      vertical-align: middle;
    }

    .btn-watch {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 36px;
      padding: 0 12px;
      background: var(--accent);
      border: none;
      border-radius: var(--radius-sm);
      color: #ffffff;
      font-size: 0.78rem;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }

    .btn-watch:active { background: var(--accent-active); }

    /* EPG Guide Cards */
    .epg-card {
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      cursor: pointer;
    }

    .epg-card:active {
      background: var(--surface-2);
      border-color: var(--accent);
    }

    .epg-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .epg-ch {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }

    .epg-now {
      font-size: 0.94rem;
      font-weight: 700;
      color: var(--text);
    }

    .epg-meta {
      font-size: 0.78rem;
      color: var(--text-2);
      font-variant-numeric: tabular-nums;
    }

    .epg-bar {
      width: 100%;
      height: 4px;
      background: var(--surface-3);
      border-radius: 2px;
      overflow: hidden;
    }

    .epg-bar-fill {
      height: 100%;
      background: var(--accent);
    }

    .epg-next {
      font-size: 0.78rem;
      color: var(--text-2);
      border-top: 1px solid var(--line);
      padding-top: 7px;
    }

    /* Empty, Loading, and Error States (R-27) */
    .state-box {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 28px 18px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }

    .state-title {
      font-size: 0.95rem;
      font-weight: 700;
      color: var(--text);
    }

    .state-desc {
      font-size: 0.84rem;
      color: var(--text-2);
      line-height: 1.45;
      max-width: 280px;
    }

    /* Fixed Mobile Bottom Tab Bar */
    .bottom-nav {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 30;
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      background: var(--nav);
      border-top: 1px solid var(--line-strong);
      padding-bottom: env(safe-area-inset-bottom);
      padding-left: env(safe-area-inset-left);
      padding-right: env(safe-area-inset-right);
    }

    .tab-btn {
      min-height: var(--nav-h);
      background: transparent;
      border: none;
      border-top: 2px solid transparent;
      color: var(--text-3);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      padding: 6px 2px;
      font-size: 0.7rem;
      font-weight: 600;
      cursor: pointer;
      transition: color 120ms ease, background-color 120ms ease;
    }

    .tab-btn.active {
      color: var(--text);
      border-top-color: var(--accent);
      background: linear-gradient(180deg, rgba(229, 9, 20, 0.16) 0%, rgba(229, 9, 20, 0) 100%);
    }

    .tab-btn.active svg {
      color: var(--accent-text);
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
      }
    }
  </style>
</head>
<body>
  <header class="header">
    <div class="brand">
      <svg class="brand-mark" width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
        <defs>
          <linearGradient id="kp-stem" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#b80610"/>
            <stop offset="40%" stop-color="#e50914"/>
            <stop offset="100%" stop-color="#ff3d4a"/>
          </linearGradient>
          <linearGradient id="kp-up" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stop-color="#e50914"/>
            <stop offset="55%" stop-color="#ff3d4a"/>
            <stop offset="100%" stop-color="#ff6b75"/>
          </linearGradient>
          <linearGradient id="kp-lo" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#9e040c"/>
            <stop offset="100%" stop-color="#5e0105"/>
          </linearGradient>
          <linearGradient id="kp-core" x1="0" y1="0" x2="1" y2="0.5">
            <stop offset="0%" stop-color="#ff4f5c"/>
            <stop offset="50%" stop-color="#e50914"/>
            <stop offset="100%" stop-color="#b80610"/>
          </linearGradient>
        </defs>
        <path d="M6 5.5 C6 4.7 6.7 4 7.5 4 L10.5 4 C11.3 4 12 4.7 12 5.5 L12 26.5 C12 27.3 11.3 28 10.5 28 L7.5 28 C6.7 28 6 27.3 6 26.5 Z" fill="url(#kp-stem)"/>
        <path d="M11 15 L20.5 4.8 C21 4.3 21.7 4 22.4 4 L25 4 C25.8 4 26.4 4.8 26 5.6 L24 10 L15.5 15.5 Z" fill="url(#kp-up)"/>
        <path d="M15.5 16.5 L24 22 L26 26.4 C26.4 27.2 25.8 28 25 28 L22.4 28 C21.7 28 21 27.7 20.5 27.2 L11 17 Z" fill="url(#kp-lo)"/>
        <path d="M7.5 9.5 C7.5 8.8 8.3 8.3 8.9 8.7 L19 15.2 C19.6 15.6 19.6 16.4 19 16.8 L8.9 23.3 C8.3 23.7 7.5 23.2 7.5 22.5 Z" fill="#050507" stroke="#1a1a22" stroke-width="0.6"/>
        <path d="M9.2 11.4 C9.2 10.9 9.8 10.6 10.2 10.8 L17 15.5 C17.4 15.8 17.4 16.2 17 16.5 L10.2 21.2 C9.8 21.4 9.2 21.1 9.2 20.6 Z" fill="url(#kp-core)"/>
      </svg>
      <div class="brand-wordmark">
        <span class="brand-name">KINORA</span>
        <span class="brand-tag">TV</span>
      </div>
    </div>
    <div class="header-right">
      <span class="conn-pill" id="connPill" style="display:none;">
        <span class="conn-dot" aria-hidden="true"></span>
        <span id="connText">Connected</span>
      </span>
      <button type="button" class="btn-unpair" id="btnCheckUpdates" style="display:none;" onclick="triggerServerUpdateCheck()">Updates</button>
      <button type="button" class="btn-unpair" id="btnDisconnect" style="display:none;" onclick="disconnect()">Unpair</button>
    </div>
  </header>

  <div id="updateBanner" class="update-bar" role="status" aria-live="polite">
    <span id="updateBannerText"></span>
    <div class="update-bar-actions">
      <a id="updateBannerLink" href="#" target="_blank" rel="noopener noreferrer">Release</a>
      <button type="button" id="updateBannerDismiss">Dismiss</button>
    </div>
  </div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>

  <!-- Pairing PIN View -->
  <main id="pairingView">
    <div class="pairing-card">
      <div class="pairing-brand">
        <svg width="48" height="48" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M6 5.5 C6 4.7 6.7 4 7.5 4 L10.5 4 C11.3 4 12 4.7 12 5.5 L12 26.5 C12 27.3 11.3 28 10.5 28 L7.5 28 C6.7 28 6 27.3 6 26.5 Z" fill="url(#kp-stem)"/>
          <path d="M11 15 L20.5 4.8 C21 4.3 21.7 4 22.4 4 L25 4 C25.8 4 26.4 4.8 26 5.6 L24 10 L15.5 15.5 Z" fill="url(#kp-up)"/>
          <path d="M15.5 16.5 L24 22 L26 26.4 C26.4 27.2 25.8 28 25 28 L22.4 28 C21.7 28 21 27.7 20.5 27.2 L11 17 Z" fill="url(#kp-lo)"/>
          <path d="M7.5 9.5 C7.5 8.8 8.3 8.3 8.9 8.7 L19 15.2 C19.6 15.6 19.6 16.4 19 16.8 L8.9 23.3 C8.3 23.7 7.5 23.2 7.5 22.5 Z" fill="#050507" stroke="#1a1a22" stroke-width="0.6"/>
          <path d="M9.2 11.4 C9.2 10.9 9.8 10.6 10.2 10.8 L17 15.5 C17.4 15.8 17.4 16.2 17 16.5 L10.2 21.2 C9.8 21.4 9.2 21.1 9.2 20.6 Z" fill="url(#kp-core)"/>
        </svg>
        <h1 class="pairing-title">Pair With Kinora</h1>
        <p class="pairing-sub">Enter the pairing PIN shown on your Kinora screen to connect this remote.</p>
      </div>
      <div>
        <label class="field-label" for="pinInput">Pairing PIN</label>
        <input type="text" id="pinInput" class="pin-input" pattern="[0-9]*" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="one-time-code" autofocus>
      </div>
      <div>
        <label class="field-label" for="nameInput">Device Name</label>
        <input type="text" id="nameInput" class="text-input" placeholder="Your Phone Name">
      </div>
      <div id="pairError" class="pair-error" role="alert"></div>
      <button type="button" class="btn-primary" id="btnPair" onclick="pairWithPin()">Pair Remote</button>
    </div>
  </main>

  <!-- Active Remote Shell -->
  <div id="mainViews" style="display:none;">
    <!-- Tab 1: Remote Control -->
    <main id="viewRemote" class="view-content">
      <section class="now-playing" aria-label="Now Playing">
        <div class="np-top">
          <div class="np-meta">
            <div class="np-title" id="npTitle">Kinora TV</div>
            <div class="np-channel" id="npChannel">Connected and ready</div>
          </div>
          <span class="live-badge" id="npBadge">LIVE</span>
        </div>
        <div class="seek-row">
          <span class="seek-time" id="npTimeCur">0:00</span>
          <input type="range" id="seekSlider" class="seek-slider" min="0" max="100" value="0" aria-label="Playback position" disabled>
          <span class="seek-time right" id="npTimeDur">LIVE</span>
        </div>
      </section>

      <section class="dpad-stage" aria-label="Navigation pad">
        <div class="pad-mode-bar" role="tablist" aria-label="Navigation mode">
          <button type="button" class="pad-mode-btn active" id="modeDpadBtn" onclick="setPadMode('dpad')">D-Pad</button>
          <button type="button" class="pad-mode-btn" id="modeTrackpadBtn" onclick="setPadMode('trackpad')">Swipe</button>
        </div>
        <div class="dpad-ring" id="dpadRing">
          <button type="button" class="dpad-btn dpad-up" aria-label="Navigate Up" onclick="sendCmd('dpad_up')">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
          </button>
          <button type="button" class="dpad-btn dpad-down" aria-label="Navigate Down" onclick="sendCmd('dpad_down')">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          <button type="button" class="dpad-btn dpad-left" aria-label="Navigate Left" onclick="sendCmd('dpad_left')">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <button type="button" class="dpad-btn dpad-right" aria-label="Navigate Right" onclick="sendCmd('dpad_right')">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
          <button type="button" class="dpad-ok" aria-label="Select OK" onclick="sendCmd('dpad_select')">OK</button>
        </div>
        <div class="trackpad-surface" id="trackpadSurface" style="display:none;" role="application" aria-label="Swipe trackpad">
          <div class="trackpad-hint" id="trackpadLabel">Swipe to Navigate</div>
          <div class="trackpad-sub">Tap = OK / Double-Tap = Back</div>
        </div>
      </section>

      <div class="remote-controls">
        <div class="action-grid">
          <button type="button" class="ctrl-btn" onclick="sendCmd('back')">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
            <span>Back</span>
          </button>
          <button type="button" class="ctrl-btn" onclick="sendCmd('home')">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>
            <span>Home</span>
          </button>
          <button type="button" class="ctrl-btn" id="btnPlayPause" onclick="sendCmd('play_pause')">Play/Pause</button>
        </div>

        <div class="action-grid">
          <button type="button" class="ctrl-btn" onclick="sendCmd('step_back')">-10s</button>
          <button type="button" class="ctrl-btn" onclick="sendCmd('step_forward')">+30s</button>
          <button type="button" class="ctrl-btn" id="btnMute" onclick="sendCmd('toggle_mute')">Mute</button>
        </div>

        <div class="rockers">
          <div class="rocker">
            <button type="button" class="rocker-btn" aria-label="Volume Down" onclick="sendCmd('volume_down')">-</button>
            <div class="rocker-label">Vol</div>
            <button type="button" class="rocker-btn" aria-label="Volume Up" onclick="sendCmd('volume_up')">+</button>
          </div>
          <div class="rocker">
            <button type="button" class="rocker-btn" aria-label="Channel Down" onclick="sendCmd('channel_down')">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
            <div class="rocker-label">Ch</div>
            <button type="button" class="rocker-btn" aria-label="Channel Up" onclick="sendCmd('channel_up')">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
            </button>
          </div>
        </div>
      </div>
    </main>

    <!-- Tab 2: Keyboard & Number Keypad -->
    <main id="viewKeypad" class="view-content" style="display:none;">
      <section class="panel">
        <label class="section-heading" for="typeInput">Search or Type to Kinora TV</label>
        <input type="text" id="typeInput" class="text-input" placeholder="Search a movie, show, or channel...">
        <div class="keypad-actions-row">
          <button type="button" class="btn-primary" onclick="sendSearchToTv()">Search on TV</button>
          <button type="button" class="ctrl-btn" onclick="sendTypedText()">Type Text</button>
        </div>
      </section>

      <div class="section-heading" style="text-align:center;">Direct Channel Keypad</div>
      <div class="keypad-grid">
        <button type="button" class="key-btn" onclick="sendDigit('1')">1</button>
        <button type="button" class="key-btn" onclick="sendDigit('2')">2</button>
        <button type="button" class="key-btn" onclick="sendDigit('3')">3</button>
        <button type="button" class="key-btn" onclick="sendDigit('4')">4</button>
        <button type="button" class="key-btn" onclick="sendDigit('5')">5</button>
        <button type="button" class="key-btn" onclick="sendDigit('6')">6</button>
        <button type="button" class="key-btn" onclick="sendDigit('7')">7</button>
        <button type="button" class="key-btn" onclick="sendDigit('8')">8</button>
        <button type="button" class="key-btn" onclick="sendDigit('9')">9</button>
        <button type="button" class="key-btn key-action" onclick="sendCmd('back')">Back</button>
        <button type="button" class="key-btn" onclick="sendDigit('0')">0</button>
        <button type="button" class="key-btn key-action" onclick="sendCmd('dpad_select')">Enter</button>
      </div>
    </main>

    <!-- Tab 3: Channels Browser -->
    <main id="viewChannels" class="view-content" style="display:none;">
      <div class="toolbar">
        <input type="search" id="channelFilter" class="text-input" placeholder="Filter channels..." oninput="filterChannels()">
        <button type="button" class="btn-ghost" onclick="fetchChannels()">Refresh</button>
      </div>
      <div id="channelsList" class="list-stack"></div>
    </main>

    <!-- Tab 4: EPG / TV Guide Browser -->
    <main id="viewGuide" class="view-content" style="display:none;">
      <div class="toolbar">
        <input type="search" id="guideFilter" class="text-input" placeholder="Search TV guide..." oninput="filterGuide()">
        <button type="button" class="btn-ghost" onclick="fetchGuide()">Refresh</button>
      </div>
      <div id="guideList" class="list-stack"></div>
    </main>

    <!-- Tab 5: Media Library Browser -->
    <main id="viewMedia" class="view-content" style="display:none;">
      <div class="toolbar">
        <input type="search" id="mediaFilter" class="text-input" placeholder="Search movies and series..." oninput="filterMedia()">
        <button type="button" class="btn-ghost" onclick="fetchMedia()">Refresh</button>
      </div>
      <div id="mediaList" class="list-stack"></div>
    </main>

    <!-- Fixed Mobile Bottom Navigation -->
    <nav class="bottom-nav" aria-label="Remote views">
      <button type="button" class="tab-btn active" id="tabRemoteBtn" onclick="switchTab('remote')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="4"/><circle cx="12" cy="9" r="2.2"/><line x1="9" y1="15" x2="15" y2="15"/><line x1="9" y1="18" x2="15" y2="18"/></svg>
        <span>Remote</span>
      </button>
      <button type="button" class="tab-btn" id="tabKeypadBtn" onclick="switchTab('keypad')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="6" y1="9" x2="6.01" y2="9"/><line x1="10" y1="9" x2="10.01" y2="9"/><line x1="14" y1="9" x2="14.01" y2="9"/><line x1="18" y1="9" x2="18.01" y2="9"/><line x1="7" y1="15" x2="17" y2="15"/></svg>
        <span>Keypad</span>
      </button>
      <button type="button" class="tab-btn" id="tabChannelsBtn" onclick="switchTab('channels')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/></svg>
        <span>Channels</span>
      </button>
      <button type="button" class="tab-btn" id="tabGuideBtn" onclick="switchTab('guide')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="4" x2="9" y2="20"/></svg>
        <span>Guide</span>
      </button>
      <button type="button" class="tab-btn" id="tabMediaBtn" onclick="switchTab('media')">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2"/><polygon points="10 8 16 12 10 16 10 8"/></svg>
        <span>Media</span>
      </button>
    </nav>
  </div>

  <script>
    let authToken = localStorage.getItem('kinora_token') || null;
    let sseSource = null;
    let channelsData = [];
    let guideData = [];
    let mediaData = [];
    let isSeeking = false;
    let toastTimer = null;

    window.addEventListener('load', () => {
      initDelegatedHandlers();
      checkServerUpdateStatus();
      if (authToken) {
        showRemote();
      } else {
        showPairing();
      }
    });

    function showToast(msg, durationMs) {
      const el = document.getElementById('toast');
      if (!el) return;
      el.textContent = msg;
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), durationMs || 1800);
    }

    function applyServerUpdateStatus(upd, runningVersion, isManual) {
      if (!upd || !upd.status) return;
      if (upd.status !== 'available' || !upd.latestVersion) {
        if (isManual) {
          showToast('Kinora Server is up to date (v' + (runningVersion || upd.currentVersion || '') + ')', 3000);
        }
        return;
      }
      const ver = String(upd.latestVersion);
      let dismissed = null;
      try { dismissed = localStorage.getItem('kinora_web_dismissed_update_v1'); } catch (_) {}
      if (!isManual && dismissed === ver) return;
      if (isManual) {
        try { localStorage.removeItem('kinora_web_dismissed_update_v1'); } catch (_) {}
      }

      const bar = document.getElementById('updateBanner');
      const txt = document.getElementById('updateBannerText');
      const link = document.getElementById('updateBannerLink');
      const dismissBtn = document.getElementById('updateBannerDismiss');
      const safeUrl = typeof upd.releaseUrl === 'string' && upd.releaseUrl.startsWith('https://github.com/millsydotdev/KinoraTV/releases/')
        ? upd.releaseUrl
        : 'https://github.com/millsydotdev/KinoraTV/releases/tag/v' + encodeURIComponent(ver);
      if (txt) txt.textContent = 'Kinora Server v' + ver + ' is available (running v' + (runningVersion || upd.currentVersion) + ')';
      if (link) link.href = safeUrl;
      if (bar) bar.classList.add('show');
      if (dismissBtn) {
        dismissBtn.onclick = () => {
          try { localStorage.setItem('kinora_web_dismissed_update_v1', ver); } catch (_) {}
          if (bar) bar.classList.remove('show');
        };
      }
      showToast('Update available: Kinora Server v' + ver, 4500);
    }

    async function checkServerUpdateStatus() {
      try {
        const res = await fetch('/api/info');
        if (!res.ok) return;
        const info = await res.json();
        applyServerUpdateStatus(info && info.updateStatus, info && info.version, false);
      } catch (_) {}
    }

    async function triggerServerUpdateCheck() {
      if (!authToken) return;
      showToast('Checking Kinora Server updates...', 2000);
      try {
        const res = await fetch('/api/update/check', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + authToken }
        });
        if (res.status === 401) { disconnect(true); return; }
        const data = await res.json();
        if (!res.ok || !data || !data.ok) {
          showToast('Update check failed: ' + ((data && data.error) || 'could not reach releases'), 4000);
          return;
        }
        applyServerUpdateStatus(data.updateStatus, data.version, true);
      } catch (_) {
        showToast('Update check failed: network error', 4000);
      }
    }

    function setConnectionStatus(online) {
      const pill = document.getElementById('connPill');
      const txt = document.getElementById('connText');
      if (!pill || !txt) return;
      pill.classList.toggle('offline', !online);
      txt.textContent = online ? 'Connected' : 'Reconnecting';
    }

    function initDelegatedHandlers() {
      const pinInput = document.getElementById('pinInput');
      if (pinInput) {
        pinInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') pairWithPin();
        });
      }

      const typeInput = document.getElementById('typeInput');
      if (typeInput) {
        typeInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') sendSearchToTv();
        });
      }

      const pad = document.getElementById('trackpadSurface');
      if (pad) {
        let sx = 0, sy = 0, moved = false, lastTap = 0;
        const flash = (label) => {
          const el = document.getElementById('trackpadLabel');
          if (el) el.textContent = label;
          pad.classList.add('active-pulse');
          if (navigator.vibrate) navigator.vibrate(10);
          setTimeout(() => pad.classList.remove('active-pulse'), 140);
        };
        pad.addEventListener('pointerdown', (e) => {
          sx = e.clientX; sy = e.clientY; moved = false;
        });
        pad.addEventListener('pointermove', (e) => {
          if (!sx && !sy) return;
          const dx = e.clientX - sx, dy = e.clientY - sy;
          if (Math.abs(dx) < 28 && Math.abs(dy) < 28) return;
          moved = true;
          if (Math.abs(dx) > Math.abs(dy)) {
            sendCmd(dx > 0 ? 'dpad_right' : 'dpad_left');
            flash(dx > 0 ? 'Right' : 'Left');
          } else {
            sendCmd(dy > 0 ? 'dpad_down' : 'dpad_up');
            flash(dy > 0 ? 'Down' : 'Up');
          }
          sx = e.clientX; sy = e.clientY;
        });
        pad.addEventListener('pointerup', () => {
          if (!moved) {
            const now = Date.now();
            if (now - lastTap < 280) {
              sendCmd('back');
              flash('Back');
              lastTap = 0;
            } else {
              lastTap = now;
              setTimeout(() => {
                if (lastTap === now) {
                  sendCmd('dpad_select');
                  flash('OK');
                  lastTap = 0;
                }
              }, 290);
            }
          }
          sx = 0; sy = 0;
        });
      }

      const seekSlider = document.getElementById('seekSlider');
      if (seekSlider) {
        const startSeek = () => { isSeeking = true; };
        const endSeek = () => { isSeeking = false; };
        seekSlider.addEventListener('pointerdown', startSeek);
        seekSlider.addEventListener('touchstart', startSeek, { passive: true });
        seekSlider.addEventListener('pointerup', endSeek);
        seekSlider.addEventListener('touchend', endSeek);
        seekSlider.addEventListener('input', () => {
          isSeeking = true;
          document.getElementById('npTimeCur').textContent = formatTime(Number(seekSlider.value));
        });
        seekSlider.addEventListener('change', () => {
          isSeeking = false;
          const pos = Math.max(0, Math.round(Number(seekSlider.value) || 0));
          document.getElementById('npTimeCur').textContent = formatTime(pos);
          sendCmd('seek_to', { positionSec: pos });
          showToast('Seeked to ' + formatTime(pos));
        });
      }

      const channelsList = document.getElementById('channelsList');
      if (channelsList) {
        channelsList.addEventListener('click', (e) => {
          const item = e.target.closest('.channel-item');
          if (!item) return;
          const id = item.getAttribute('data-channel-id') || '';
          const num = Number(item.getAttribute('data-channel-num') || '0');
          const name = item.getAttribute('data-channel-name') || 'Channel';
          if (id) {
            tuneToChannel(id, num);
            showToast('Tuning ' + name);
          }
        });
      }

      const guideList = document.getElementById('guideList');
      if (guideList) {
        guideList.addEventListener('click', (e) => {
          const card = e.target.closest('.epg-card');
          if (!card) return;
          const id = card.getAttribute('data-channel-id') || '';
          const num = Number(card.getAttribute('data-channel-num') || '0');
          const name = card.getAttribute('data-channel-name') || 'Channel';
          if (id) {
            tuneToChannel(id, num);
            showToast('Tuning ' + name);
          }
        });
      }

      const mediaList = document.getElementById('mediaList');
      if (mediaList) {
        mediaList.addEventListener('click', (e) => {
          const item = e.target.closest('.media-item');
          if (!item) return;
          const mediaId = item.getAttribute('data-media-id') || '';
          const title = item.getAttribute('data-media-title') || '';
          const kind = item.getAttribute('data-media-kind') || 'movie';
          if (mediaId || title) {
            sendCmd('play_media_item', { mediaId, title, kind });
            showToast('Opening ' + (title || 'Media'));
          }
        });
      }
    }

    function formatTime(secs) {
      const total = Math.max(0, Math.floor(Number(secs) || 0));
      const h = Math.floor(total / 3600);
      const m = Math.floor((total % 3600) / 60);
      const s = total % 60;
      const ss = s < 10 ? '0' + s : '' + s;
      if (h > 0) {
        const mm = m < 10 ? '0' + m : '' + m;
        return h + ':' + mm + ':' + ss;
      }
      return m + ':' + ss;
    }

    function formatClock(ts) {
      const ms = ts > 1e12 ? ts : ts * 1000;
      const d = new Date(ms);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return hh + ':' + mm;
    }

    function monogram(name) {
      const words = String(name || 'TV').trim().split(/\s+/).filter(Boolean);
      if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
      return String(name || 'TV').slice(0, 3).toUpperCase();
    }

    function artworkUrl(key) {
      if (!key || !authToken) return '';
      return '/api/artwork?key=' + encodeURIComponent(key) + '&token=' + encodeURIComponent(authToken);
    }

    function renderArtTile(key, fallbackText, extraClass) {
      const url = artworkUrl(key);
      const label = escapeHtml(monogram(fallbackText));
      if (!url) {
        return `<div class="art-tile ${extraClass || ''}" aria-hidden="true">${label}</div>`;
      }
      return `<div class="art-tile ${extraClass || ''}" aria-hidden="true"><img src="${url}" alt="" loading="lazy" onerror="var p=this.parentNode;this.remove();if(p)p.textContent='${label}';"></div>`;
    }

    function showPairing() {
      document.getElementById('pairingView').style.display = 'flex';
      document.getElementById('mainViews').style.display = 'none';
      document.getElementById('btnCheckUpdates').style.display = 'none';
      document.getElementById('btnDisconnect').style.display = 'none';
      document.getElementById('connPill').style.display = 'none';
      if (sseSource) { sseSource.close(); sseSource = null; }
    }

    function showRemote() {
      document.getElementById('pairingView').style.display = 'none';
      document.getElementById('mainViews').style.display = 'flex';
      document.getElementById('btnCheckUpdates').style.display = 'inline-flex';
      document.getElementById('btnDisconnect').style.display = 'inline-flex';
      document.getElementById('connPill').style.display = 'inline-flex';
      setConnectionStatus(true);
      connectSse();
      fetchChannels();
    }

    function switchTab(tab) {
      document.getElementById('tabRemoteBtn').classList.toggle('active', tab === 'remote');
      document.getElementById('tabKeypadBtn').classList.toggle('active', tab === 'keypad');
      document.getElementById('tabChannelsBtn').classList.toggle('active', tab === 'channels');
      document.getElementById('tabGuideBtn').classList.toggle('active', tab === 'guide');
      document.getElementById('tabMediaBtn').classList.toggle('active', tab === 'media');

      document.getElementById('viewRemote').style.display = tab === 'remote' ? 'flex' : 'none';
      document.getElementById('viewKeypad').style.display = tab === 'keypad' ? 'flex' : 'none';
      document.getElementById('viewChannels').style.display = tab === 'channels' ? 'flex' : 'none';
      document.getElementById('viewGuide').style.display = tab === 'guide' ? 'flex' : 'none';
      document.getElementById('viewMedia').style.display = tab === 'media' ? 'flex' : 'none';

      if (tab === 'channels' && channelsData.length === 0) fetchChannels();
      if (tab === 'guide' && guideData.length === 0) fetchGuide();
      if (tab === 'media' && mediaData.length === 0) fetchMedia();
    }

    async function pairWithPin() {
      const pin = document.getElementById('pinInput').value.trim();
      const deviceName = document.getElementById('nameInput').value.trim() || 'Mobile Remote';
      const errBox = document.getElementById('pairError');
      const btn = document.getElementById('btnPair');
      errBox.textContent = '';

      if (pin.length < 4) {
        errBox.textContent = 'Enter at least 4 digits from your Kinora screen.';
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Pairing...';
      try {
        const res = await fetch('/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin, deviceName, deviceType: 'phone' })
        });
        const data = await res.json();
        if (data.ok && data.token) {
          authToken = data.token;
          localStorage.setItem('kinora_token', authToken);
          showRemote();
        } else {
          errBox.textContent = data.error || 'Pairing failed. Check the PIN and try again.';
        }
      } catch (e) {
        errBox.textContent = 'Could not reach Kinora. Confirm both devices are on the same Wi-Fi.';
      } finally {
        btn.disabled = false;
        btn.textContent = 'Pair Remote';
      }
    }

    function disconnect(skipConfirm) {
      if (skipConfirm || confirm('Unpair this remote from Kinora?')) {
        authToken = null;
        localStorage.removeItem('kinora_token');
        channelsData = [];
        guideData = [];
        mediaData = [];
        showPairing();
      }
    }

    async function sendCmd(command, payload = {}) {
      if (!authToken) return;
      try {
        const res = await fetch('/api/command', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + authToken
          },
          body: JSON.stringify({ command, payload })
        });
        if (res.status === 401) {
          disconnect(true);
        }
      } catch (e) {
        setConnectionStatus(false);
      }
    }

    async function sendTypedText() {
      const input = document.getElementById('typeInput');
      const text = input.value.trim();
      if (!text || !authToken) return;
      try {
        const res = await fetch('/api/input', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + authToken
          },
          body: JSON.stringify({ text })
        });
        if (res.status === 401) {
          disconnect(true);
          return;
        }
        input.value = '';
        showToast('Sent to TV');
      } catch (e) {
        showToast('Could not send text');
      }
    }

    function sendDigit(d) {
      sendCmd('keypad_digit', { digit: d });
    }

    function renderStateBox(boxId, title, desc, retryFnName) {
      const box = document.getElementById(boxId);
      if (!box) return;
      box.innerHTML = `
        <div class="state-box">
          <div class="state-title">${escapeHtml(title)}</div>
          <div class="state-desc">${escapeHtml(desc)}</div>
          ${retryFnName ? `<button type="button" class="btn-ghost" onclick="${retryFnName}()">Try Again</button>` : ''}
        </div>
      `;
    }

    async function fetchChannels() {
      if (!authToken) return;
      renderStateBox('channelsList', 'Loading channels...', 'Reading live channels from Kinora Server.');
      try {
        const res = await fetch('/api/channels', {
          headers: { 'Authorization': 'Bearer ' + authToken }
        });
        if (res.status === 401) { disconnect(true); return; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        channelsData = await res.json();
        renderChannels(channelsData);
      } catch (e) {
        renderStateBox('channelsList', 'Could not load channels', 'Check that Kinora Server is still running on your network.', 'fetchChannels');
      }
    }

    function renderChannels(list) {
      const box = document.getElementById('channelsList');
      if (!list || list.length === 0) {
        renderStateBox('channelsList', 'No channels available', 'Add a playlist source on Kinora Server, then tap Refresh.', 'fetchChannels');
        return;
      }
      box.innerHTML = list.map(c => `
        <div class="channel-item" role="button" tabindex="0" data-channel-id="${escapeHtml(c.id)}" data-channel-num="${Number(c.number) || 0}" data-channel-name="${escapeHtml(c.name)}">
          ${renderArtTile('channel:' + c.id, c.name, 'logo-fit')}
          <div class="item-body">
            <div class="item-head">
              ${c.number ? `<span class="channel-num">${escapeHtml(c.number)}</span>` : ''}
              <span class="item-title">${escapeHtml(c.name)}</span>
            </div>
            <div class="item-sub">${escapeHtml(c.currentProgramme || c.group || 'Live TV')}</div>
          </div>
          <button type="button" class="btn-watch">Watch</button>
        </div>
      `).join('');
    }

    function filterChannels() {
      const q = document.getElementById('channelFilter').value.toLowerCase();
      const filtered = channelsData.filter(c => (c.name || '').toLowerCase().includes(q) || (c.group || '').toLowerCase().includes(q));
      if (filtered.length === 0 && q) {
        renderStateBox('channelsList', 'No matching channels', 'Try clearing your search filter.');
        return;
      }
      renderChannels(filtered);
    }

    async function fetchGuide() {
      if (!authToken) return;
      renderStateBox('guideList', 'Loading TV guide...', 'Fetching current and upcoming schedules from Kinora Server.');
      try {
        if (channelsData.length === 0) {
          const chRes = await fetch('/api/channels', { headers: { 'Authorization': 'Bearer ' + authToken } });
          if (chRes.ok) channelsData = await chRes.json();
        }
        const res = await fetch('/api/epg', {
          headers: { 'Authorization': 'Bearer ' + authToken }
        });
        if (res.status === 401) { disconnect(true); return; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        guideData = await res.json();
        renderGuide(guideData);
      } catch (e) {
        renderStateBox('guideList', 'Could not load TV guide', 'Check your Wi-Fi connection and retry.', 'fetchGuide');
      }
    }

    function renderGuide(programmes) {
      const box = document.getElementById('guideList');
      if (!programmes || programmes.length === 0) {
        renderStateBox('guideList', 'No guide listings yet', 'Import an XMLTV guide on Kinora Server to browse schedules here.', 'fetchGuide');
        return;
      }
      const nowMs = Date.now();
      const chMap = new Map();
      for (const c of channelsData) chMap.set(c.id, c);

      const byChannel = new Map();
      for (const p of programmes) {
        const startMs = p.start > 1e12 ? p.start : p.start * 1000;
        const stopMs = p.stop > 1e12 ? p.stop : p.stop * 1000;
        if (stopMs <= nowMs) continue;
        if (!byChannel.has(p.channelId)) byChannel.set(p.channelId, []);
        byChannel.get(p.channelId).push({ ...p, startMs, stopMs });
      }

      const cards = [];
      for (const [channelId, list] of byChannel.entries()) {
        list.sort((a, b) => a.startMs - b.startMs);
        const current = list.find(p => p.startMs <= nowMs && p.stopMs > nowMs) || list[0];
        const next = list.find(p => p !== current && p.startMs >= current.stopMs) || list[1] || null;
        const ch = chMap.get(channelId);
        const chName = ch ? ch.name : channelId;
        const chNum = ch && ch.number ? ch.number : 0;
        const pct = current.stopMs > current.startMs
          ? Math.max(0, Math.min(100, Math.round(((nowMs - current.startMs) / (current.stopMs - current.startMs)) * 100)))
          : 0;
        const minsLeft = Math.max(1, Math.round((current.stopMs - nowMs) / 60000));
        cards.push(`
          <div class="epg-card" role="button" tabindex="0" data-channel-id="${escapeHtml(channelId)}" data-channel-num="${chNum}" data-channel-name="${escapeHtml(chName)}">
            <div class="epg-top">
              <div class="epg-ch">
                ${renderArtTile('channel:' + channelId, chName, 'logo-fit')}
                <div class="item-body">
                  <div class="item-head">
                    ${chNum ? `<span class="channel-num">${escapeHtml(chNum)}</span>` : ''}
                    <span class="item-title">${escapeHtml(chName)}</span>
                  </div>
                  <div class="epg-meta">${formatClock(current.startMs)} - ${formatClock(current.stopMs)} (${minsLeft}m left)</div>
                </div>
              </div>
              <button type="button" class="btn-watch">Watch</button>
            </div>
            <div class="epg-now">${escapeHtml(current.title)}</div>
            <div class="epg-bar"><div class="epg-bar-fill" style="width:${pct}%"></div></div>
            ${next ? `<div class="epg-next">Next ${formatClock(next.startMs)}: ${escapeHtml(next.title)}</div>` : ''}
          </div>
        `);
      }

      if (cards.length === 0) {
        renderStateBox('guideList', 'No matching programmes', 'Try a different search term or tap Refresh.', 'fetchGuide');
        return;
      }
      box.innerHTML = cards.join('');
    }

    function filterGuide() {
      const q = document.getElementById('guideFilter').value.toLowerCase();
      if (!q) { renderGuide(guideData); return; }
      const chMap = new Map();
      for (const c of channelsData) chMap.set(c.id, (c.name || '').toLowerCase());
      const filtered = guideData.filter(p =>
        (p.title || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        (chMap.get(p.channelId) || '').includes(q)
      );
      renderGuide(filtered);
    }

    async function fetchMedia() {
      if (!authToken) return;
      renderStateBox('mediaList', 'Loading media library...', 'Reading movies and series from Kinora Server.');
      try {
        const res = await fetch('/api/media', {
          headers: { 'Authorization': 'Bearer ' + authToken }
        });
        if (res.status === 401) { disconnect(true); return; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        mediaData = await res.json();
        renderMedia(mediaData);
      } catch (e) {
        renderStateBox('mediaList', 'Could not load media library', 'Check your Wi-Fi connection and retry.', 'fetchMedia');
      }
    }

    function renderMedia(list) {
      const box = document.getElementById('mediaList');
      if (!list || list.length === 0) {
        renderStateBox('mediaList', 'No media items found', 'Add local libraries or VOD sources on Kinora Server, then tap Refresh.', 'fetchMedia');
        return;
      }
      box.innerHTML = list.map(m => {
        const metaParts = [];
        if (m.year) metaParts.push(String(m.year));
        if (Array.isArray(m.genres) && m.genres.length > 0) metaParts.push(m.genres.slice(0, 2).join(', '));
        const subtitle = metaParts.join(' / ') || 'Library';
        return `
          <div class="channel-item media-item" role="button" tabindex="0" data-media-id="${escapeHtml(m.id)}" data-media-title="${escapeHtml(m.title)}" data-media-kind="${escapeHtml(m.kind || 'movie')}">
            ${renderArtTile(m.artworkKey || m.id, m.title, 'poster')}
            <div class="item-body">
              <div>
                <span class="kind-tag">${escapeHtml(m.kind || 'movie')}</span>
                <span class="item-title">${escapeHtml(m.title)}</span>
              </div>
              <div class="item-sub">${escapeHtml(subtitle)}</div>
            </div>
            <button type="button" class="btn-watch">Play</button>
          </div>
        `;
      }).join('');
    }

    function filterMedia() {
      const q = document.getElementById('mediaFilter').value.toLowerCase();
      const filtered = mediaData.filter(m =>
        (m.title || '').toLowerCase().includes(q) ||
        (m.kind || '').toLowerCase().includes(q) ||
        (Array.isArray(m.genres) && m.genres.some(g => String(g).toLowerCase().includes(q)))
      );
      if (filtered.length === 0 && q) {
        renderStateBox('mediaList', 'No matching titles', 'Try clearing your search filter.');
        return;
      }
      renderMedia(filtered);
    }

    function setPadMode(mode) {
      const isTrack = mode === 'trackpad';
      const ring = document.getElementById('dpadRing');
      const pad = document.getElementById('trackpadSurface');
      const b1 = document.getElementById('modeDpadBtn');
      const b2 = document.getElementById('modeTrackpadBtn');
      if (ring) ring.style.display = isTrack ? 'none' : 'flex';
      if (pad) pad.style.display = isTrack ? 'flex' : 'none';
      if (b1) b1.classList.toggle('active', !isTrack);
      if (b2) b2.classList.toggle('active', isTrack);
      try { localStorage.setItem('kinora_pad_mode', mode); } catch (_) {}
    }

    function sendSearchToTv() {
      const el = document.getElementById('typeInput');
      const q = (el && el.value || '').trim();
      if (!q) return;
      sendCmd('remote_search', { query: q });
      showToast('Searching TV: ' + q);
      el.value = '';
    }

    function tuneToChannel(channelId, channelNumber) {
      sendCmd('tune_channel', { channelId, channelNumber });
    }

    function escapeHtml(str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function connectSse() {
      if (sseSource) sseSource.close();
      sseSource = new EventSource('/api/events?token=' + encodeURIComponent(authToken || ''));
      sseSource.onopen = () => setConnectionStatus(true);
      sseSource.onmessage = (e) => {
        try {
          const state = JSON.parse(e.data);
          if (state && state.type === 'update_status' && state.updateStatus) {
            applyServerUpdateStatus(state.updateStatus, state.updateStatus.currentVersion, false);
          } else if (state && !state.type) {
            updatePlaybackUi(state);
          }
        } catch (err) {}
      };
      sseSource.onerror = () => {
        setConnectionStatus(false);
        if (sseSource) sseSource.close();
        setTimeout(connectSse, 4000);
      };
    }

    function updatePlaybackUi(state) {
      document.getElementById('npTitle').textContent = state.title || 'Kinora TV';
      document.getElementById('npChannel').textContent = state.channelName
        ? (state.channelNumber ? state.channelName + ' (' + state.channelNumber + ')' : state.channelName)
        : (state.subtitle || 'Connected and ready');

      const playBtn = document.getElementById('btnPlayPause');
      if (playBtn && typeof state.isPlaying === 'boolean') {
        playBtn.textContent = state.isPlaying ? 'Pause' : 'Play';
        playBtn.classList.toggle('is-active', state.isPlaying);
      }
      const muteBtn = document.getElementById('btnMute');
      if (muteBtn && typeof state.isMuted === 'boolean') {
        muteBtn.textContent = state.isMuted ? 'Unmute' : 'Mute';
        muteBtn.classList.toggle('is-active', state.isMuted);
      }

      const slider = document.getElementById('seekSlider');
      const curLabel = document.getElementById('npTimeCur');
      const durLabel = document.getElementById('npTimeDur');
      const badge = document.getElementById('npBadge');
      const dur = Number(state.durationSec) || 0;
      const pos = Math.max(0, Number(state.positionSec) || 0);
      if (slider && curLabel && durLabel && badge) {
        if (dur > 0 && !state.isLive) {
          slider.disabled = false;
          slider.max = String(Math.floor(dur));
          durLabel.textContent = formatTime(dur);
          badge.textContent = state.isPlaying ? 'PLAYING' : 'PAUSED';
          badge.classList.add('vod');
          if (!isSeeking) {
            slider.value = String(Math.min(Math.floor(dur), Math.floor(pos)));
            curLabel.textContent = formatTime(pos);
          }
        } else {
          slider.disabled = true;
          slider.max = '100';
          slider.value = '0';
          curLabel.textContent = formatTime(pos);
          durLabel.textContent = 'LIVE';
          badge.textContent = 'LIVE';
          badge.classList.remove('vod');
        }
      }
    }
  </script>
</body>
</html>"##
}

#[cfg(test)]
mod tests {
    use super::*;
    const TEST_BINDING_GENERATION: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const NEXT_BINDING_GENERATION: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    #[test]
    fn discovery_distinguishes_unavailable_from_a_quiet_network() {
        use std::io::{Error, ErrorKind};
        let timeout = Duration::from_secs(2);
        let denied = Error::new(ErrorKind::PermissionDenied, "private bind detail");
        assert_eq!(
            discover_with_socket(Err(denied), timeout).unwrap_err(),
            DiscoveryError::Bind
        );
        let failed = collect_beacons(timeout, |_, _| Err(ErrorKind::PermissionDenied.into()));
        assert_eq!(failed.unwrap_err(), DiscoveryError::Receive);
        for kind in [ErrorKind::WouldBlock, ErrorKind::TimedOut] {
            let quiet = collect_beacons(timeout, |_, _| Err(kind.into()));
            assert!(quiet.unwrap().is_empty());
        }
    }

    #[test]
    fn discovery_never_invents_a_receiver_from_a_malformed_beacon() {
        const BROKEN: &[u8] = b"KINORA_BEACON_V1:{";
        const VALID: &[u8] = br#"KINORA_BEACON_V1:{"name":"Demo","ip":"192.0.2.5","port":5298,"version":"0.7.0","mode":"server"}"#;
        let scan = |packets: &[&[u8]]| {
            let mut packets = packets.iter();
            collect_beacons(Duration::from_secs(2), |buf, _| {
                let Some(packet) = packets.next() else {
                    return Err(std::io::ErrorKind::TimedOut.into());
                };
                buf[..packet.len()].copy_from_slice(packet);
                Ok(packet.len())
            })
        };
        assert_eq!(scan(&[BROKEN]).unwrap_err(), DiscoveryError::InvalidBeacon);
        let servers = scan(&[b"other traffic", BROKEN, VALID, VALID]).unwrap();
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0].ip, "192.0.2.5");
        assert_eq!(servers[0].port, 5298);
    }

    #[test]
    fn syncplay_room_wire_uses_camel_case_fields_and_snake_case_actions() {
        assert!(matches!(
            serde_json::from_value::<SyncPlayRoomRequest>(
                serde_json::json!({"action":"capabilities"})
            ),
            Ok(SyncPlayRoomRequest::Capabilities {})
        ));
        assert!(matches!(
            serde_json::from_value::<SyncPlayRoomRequest>(serde_json::json!({"action":"create"})),
            Ok(SyncPlayRoomRequest::Create {
                media_id: None,
                position_ms: None,
                playing: None,
            })
        ));
        assert!(matches!(
            serde_json::from_value::<SyncPlayRoomRequest>(serde_json::json!({"action":"resume","roomId":"room-a","generation":7})),
            Ok(SyncPlayRoomRequest::Resume { room_id, generation: 7, media_id: None }) if room_id == "room-a"
        ));
        assert!(matches!(
            serde_json::from_value::<SyncPlayRoomRequest>(serde_json::json!({"action":"join","roomId":"room-a","generation":7})),
            Ok(SyncPlayRoomRequest::Join { room_id, generation: 7, media_id: None }) if room_id == "room-a"
        ));
        assert!(matches!(
            serde_json::from_value::<SyncPlayRoomRequest>(serde_json::json!({"action":"leave","roomId":"room-a","generation":7})),
            Ok(SyncPlayRoomRequest::Leave { room_id, generation: 7, media_id: None }) if room_id == "room-a"
        ));
        assert!(matches!(
            serde_json::from_value::<SyncPlayRoomRequest>(serde_json::json!({"action":"handoff","roomId":"room-a","generation":7,"targetDeviceId":"device-b"})),
            Ok(SyncPlayRoomRequest::Handoff { room_id, generation: 7, media_id: None, target_device_id }) if room_id == "room-a" && target_device_id == "device-b"
        ));
        assert!(matches!(
            serde_json::from_value::<SyncPlayRoomRequest>(serde_json::json!({"action":"command","roomId":"room-a","generation":7,"commandId":"7.2.test","sequence":2,"command":{"action":"seek","positionMs":1250}})),
            Ok(SyncPlayRoomRequest::Command { room_id, generation: 7, media_id: None, command_id, sequence: 2, command: SyncPlayPlaybackCommand::Seek { position_ms: 1250 } }) if room_id == "room-a" && command_id == "7.2.test"
        ));

        let seek: SyncPlayPlaybackCommand =
            serde_json::from_value(serde_json::json!({"action":"seek","positionMs":1250})).unwrap();
        assert_eq!(
            serde_json::to_value(seek).unwrap(),
            serde_json::json!({"action":"seek","positionMs":1250})
        );

        for invalid in [
            serde_json::json!({"action":"resume","room_id":"room-a","generation":7}),
            serde_json::json!({"action":"handoff","roomId":"room-a","generation":7,"target_device_id":"device-b"}),
            serde_json::json!({"action":"command","roomId":"room-a","generation":7,"command_id":"7.2.test","sequence":2,"command":{"action":"play"}}),
            serde_json::json!({"action":"resume","roomId":"room-a","generation":7,"unknown":true}),
        ] {
            assert!(serde_json::from_value::<SyncPlayRoomRequest>(invalid).is_err());
        }
        assert!(serde_json::from_value::<SyncPlayPlaybackCommand>(
            serde_json::json!({"action":"seek","position_ms":1250}),
        )
        .is_err());
    }

    fn syncplay_test_device(id: &str, token: &str) -> TrustedDevice {
        TrustedDevice {
            id: id.into(),
            name: id.into(),
            device_type: DeviceType::DesktopClient,
            capabilities: vec![
                DeviceCapability::ClientSync,
                DeviceCapability::PlaybackControl,
            ],
            auth_token: token.into(),
            paired_at: 1,
            last_seen_at: 1,
            ip_address: None,
            user_agent: None,
            revoked: false,
        }
    }

    async fn syncplay_test_manager() -> RemoteServerManager {
        let manager = RemoteServerManager::new(None);
        let mut scopes = ClientSyncScopeRegistry::default();
        scopes
            .publish_host_profiles(
                1,
                vec![
                    HostProfileIdentity {
                        id: "profile-a".into(),
                        created_at: 1,
                    },
                    HostProfileIdentity {
                        id: "profile-b".into(),
                        created_at: 2,
                    },
                ],
            )
            .unwrap();
        scopes
            .bind_owner_approved(
                "room-host",
                "profile-a",
                1,
                1,
                None,
                TEST_BINDING_GENERATION,
            )
            .unwrap();
        scopes
            .bind_owner_approved(
                "room-peer",
                "profile-a",
                1,
                1,
                None,
                NEXT_BINDING_GENERATION,
            )
            .unwrap();
        scopes
            .bind_owner_approved(
                "room-foreign",
                "profile-b",
                2,
                1,
                None,
                TEST_BINDING_GENERATION,
            )
            .unwrap();
        {
            let mut state = manager.inner.lock().await;
            state.trusted_devices = vec![
                syncplay_test_device("room-host", "room-host-token"),
                syncplay_test_device("room-peer", "room-peer-token"),
                syncplay_test_device("room-foreign", "room-foreign-token"),
            ];
            state.client_sync_scopes = scopes;
        }
        manager
    }

    async fn syncplay_test_request(
        manager: &RemoteServerManager,
        token: &str,
        body: serde_json::Value,
    ) -> (u16, serde_json::Value) {
        use tokio::io::AsyncReadExt;
        let (mut client, mut server) = tokio::io::duplex(4096);
        let manager = manager.clone();
        let token = token.to_string();
        let body = body.to_string();
        let task = tokio::spawn(async move {
            handle_syncplay_room_request(&manager, &mut server, Some(&token), &body).await;
        });
        let mut bytes = Vec::new();
        client.read_to_end(&mut bytes).await.unwrap();
        task.await.unwrap();
        let response = String::from_utf8(bytes).unwrap();
        let (headers, body) = response.split_once("\r\n\r\n").unwrap();
        let status = headers
            .split_whitespace()
            .nth(1)
            .unwrap()
            .parse::<u16>()
            .unwrap();
        (status, serde_json::from_str(body).unwrap())
    }

    #[test]
    fn syncplay_media_clock_projects_play_pause_and_seek_without_wall_time() {
        let mut media = SyncPlayMedia::new("a".repeat(64), 800, false);
        let origin = media.origin;
        let at = |ms| origin + Duration::from_millis(ms);
        assert_eq!(media.sample(at(1100))["positionMs"], 800);
        media.apply(&SyncPlayPlaybackCommand::Play, 2, "1.2.play", at(1200));
        assert_eq!(media.sample(at(1350))["positionMs"], 950);
        media.apply(&SyncPlayPlaybackCommand::Pause, 3, "1.3.pause", at(1400));
        assert_eq!(media.sample(at(2400))["positionMs"], 1000);
        media.apply(
            &SyncPlayPlaybackCommand::Seek {
                position_ms: MAX_SYNCPLAY_SEEK_MS - 10,
            },
            4,
            "1.4.seek",
            at(3000),
        );
        assert_eq!(media.sample(at(3100))["playing"], false);
        media.apply(&SyncPlayPlaybackCommand::Play, 5, "1.5.play", at(3200));
        let sample = media.sample(at(3400));
        assert_eq!(sample["positionMs"], MAX_SYNCPLAY_SEEK_MS);
        assert_eq!(sample["commandSequence"], 5);
        assert_eq!(sample["sampledAtMs"], 3400);
    }

    #[tokio::test]
    async fn syncplay_media_rooms_isolate_editions_and_recheck_queued_playback_consent() {
        use serde_json::json;
        let manager = syncplay_test_manager().await;
        let host = "room-host-token";
        let peer = "room-peer-token";
        let id = "a".repeat(64);
        let (_, caps) =
            syncplay_test_request(&manager, host, json!({"action":"capabilities"})).await;
        assert_eq!(caps["capabilities"]["mediaProtocolVersion"], 2);
        for invalid in [
            json!({"action":"create","media_id":id}),
            json!({"action":"create","mediaId":null}),
            json!({"action":"create","mediaId":id,"positionMs":100}),
            json!({"action":"create","mediaId":"invalid","playing":false,"positionMs":0}),
            json!({"action":"create","mediaId":id,"playing":true,"positionMs":MAX_SYNCPLAY_SEEK_MS + 1}),
            json!({"action":"create","playing":false,"positionMs":0}),
        ] {
            assert_eq!(syncplay_test_request(&manager, host, invalid).await.0, 400);
        }
        let (_, legacy) = syncplay_test_request(&manager, host, json!({"action":"create"})).await;
        let legacy_join = json!({
            "action":"join","roomId":legacy["room"]["roomId"],
            "generation":legacy["room"]["generation"],"mediaId":id
        });
        assert_eq!(
            syncplay_test_request(&manager, peer, legacy_join).await.0,
            404
        );
        let (status, created) = syncplay_test_request(
            &manager,
            host,
            json!({"action":"create","mediaId":id,"positionMs":100,"playing":false}),
        )
        .await;
        assert_eq!(status, 200);
        assert_eq!(created["timeline"]["positionMs"], 100);
        assert!(created["timeline"]["commandId"].is_null());
        let room = &created["room"];
        let mut join = json!({
            "action":"join","roomId":room["roomId"],"generation":room["generation"]
        });
        assert_eq!(
            syncplay_test_request(&manager, peer, join.clone()).await.0,
            404
        );
        join["mediaId"] = json!("b".repeat(64));
        assert_eq!(
            syncplay_test_request(&manager, peer, join.clone()).await.0,
            404
        );
        join["mediaId"] = json!(id);
        assert_eq!(
            syncplay_test_request(&manager, "room-foreign-token", join.clone())
                .await
                .0,
            404
        );
        let principal = manager
            .client_sync_scope_for_authenticated_device("room-peer")
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(2);
        {
            let mut state = manager.inner.lock().await;
            state.sse_senders.push((102, "room-peer".into(), tx));
            state.sse_client_sync_principals.insert(102, principal);
        }
        let (status, joined) = syncplay_test_request(&manager, peer, join.clone()).await;
        assert_eq!(status, 200);
        assert_eq!(joined["room"]["sequence"], 2);
        let event = rx.try_recv().unwrap();
        assert!(event.contains(&id));
        assert!(sse_client_sync_delivery_fences(&manager, 102, &event)
            .await
            .unwrap()
            .is_some());
        {
            let mut state = manager.inner.lock().await;
            let device = state
                .trusted_devices
                .iter_mut()
                .find(|d| d.id == "room-peer")
                .unwrap();
            device.capabilities = vec![DeviceCapability::ClientSync];
        }
        assert!(sse_client_sync_delivery_fences(&manager, 102, &event)
            .await
            .is_err());
        join["action"] = json!("resume");
        assert_eq!(
            syncplay_test_request(&manager, peer, join.clone()).await.0,
            403
        );
        let (_, resumed) = syncplay_test_request(&manager, host, join).await;
        assert_eq!(resumed["snapshot"]["memberCount"], 1);
        assert_eq!(
            resumed["peers"],
            json!([{"deviceId":"room-host","role":"host"}])
        );
    }

    #[tokio::test]
    async fn syncplay_media_reports_bind_authenticated_decoder_to_latest_command_across_handoff() {
        use serde_json::json;
        let manager = syncplay_test_manager().await;
        let host = "room-host-token";
        let peer = "room-peer-token";
        let id = "c".repeat(64);
        let (_, created) = syncplay_test_request(
            &manager,
            host,
            json!({"action":"create","mediaId":id,"positionMs":50,"playing":false}),
        )
        .await;
        let room_id = &created["room"]["roomId"];
        let generation = created["room"]["generation"].as_u64().unwrap();
        let request = |action| {
            json!({
                "action":action,"roomId":room_id,"generation":generation,"mediaId":id
            })
        };
        let (_, joined) = syncplay_test_request(&manager, peer, request("join")).await;
        assert_eq!(joined["selfDeviceId"], "room-peer");
        let mut command = request("command");
        command["sequence"] = json!(3);
        command["commandId"] = json!(format!("{generation}.3.seek"));
        command["command"] = json!({"action":"seek","positionMs":9000});
        assert_eq!(
            syncplay_test_request(&manager, peer, command.clone())
                .await
                .0,
            403
        );
        let (_, accepted) = syncplay_test_request(&manager, host, command.clone()).await;
        assert_eq!(accepted["command"]["accepted"], true);
        assert_eq!(accepted["timeline"]["commandId"], command["commandId"]);
        assert_eq!(accepted["timeline"]["positionMs"], 9000);
        let (_, before) = syncplay_test_request(&manager, host, request("resume")).await;
        assert_eq!(before["acknowledgements"], json!([]));
        let mut report = request("ack");
        report["commandId"] = command["commandId"].clone();
        report["sequence"] = json!(3);
        report["positionMs"] = json!(12);
        report["playing"] = json!(false);
        report["applied"] = json!(false);
        let mut forged = report.clone();
        forged["deviceId"] = json!("room-host");
        assert_eq!(syncplay_test_request(&manager, peer, forged).await.0, 400);
        let mut wrong = report.clone();
        wrong["commandId"] = json!(format!("{generation}.3.other"));
        assert_eq!(syncplay_test_request(&manager, peer, wrong).await.0, 409);
        let (_, negative) = syncplay_test_request(&manager, peer, report.clone()).await;
        assert_eq!(negative["acknowledgement"]["applied"], false);
        assert_eq!(negative["timeline"]["positionMs"], 9000);
        report["applied"] = json!(true);
        assert_eq!(
            syncplay_test_request(&manager, peer, report.clone())
                .await
                .0,
            409
        );
        report["positionMs"] = json!(8995);
        let (_, observed) = syncplay_test_request(&manager, peer, report.clone()).await;
        let ack = &observed["acknowledgement"];
        assert_eq!(ack["deviceId"], "room-peer");
        assert_eq!(ack["mediaId"], id);
        assert_eq!(ack["roomId"], *room_id);
        assert_eq!(ack["generation"], generation);
        assert_eq!(ack["sequence"], 3);
        assert_eq!(ack["positionMs"], 8995);
        assert_eq!(ack["applied"], true);
        let (_, retry) = syncplay_test_request(&manager, peer, report.clone()).await;
        assert_eq!(retry["acknowledgement"], *ack);
        let mut contradiction = report.clone();
        contradiction["applied"] = json!(false);
        assert_eq!(
            syncplay_test_request(&manager, peer, contradiction).await.0,
            409
        );
        let (_, duplicate) = syncplay_test_request(&manager, host, command.clone()).await;
        assert_eq!(duplicate["command"]["duplicate"], true);
        let mut transfer = request("handoff");
        transfer["targetDeviceId"] = json!("room-peer");
        let (_, handed) = syncplay_test_request(&manager, host, transfer).await;
        assert_eq!(handed["room"]["role"], "member");
        let (_, snapshot) = syncplay_test_request(&manager, peer, request("resume")).await;
        assert_eq!(snapshot["snapshot"]["role"], "host");
        assert_eq!(snapshot["snapshot"]["sequence"], 4);
        assert_eq!(snapshot["timeline"]["commandSequence"], 3);
        assert_eq!(snapshot["timeline"]["positionMs"], 9000);
        assert_eq!(snapshot["acknowledgements"], json!([ack]));
        assert_eq!(snapshot["peers"][1]["role"], "host");
        command["sequence"] = json!(5);
        command["commandId"] = json!(format!("{generation}.5.start"));
        command["command"] = json!({"action":"play"});
        assert_eq!(
            syncplay_test_request(&manager, host, command.clone())
                .await
                .0,
            403
        );
        let (_, next) = syncplay_test_request(&manager, peer, command).await;
        assert_eq!(next["timeline"]["playing"], true);
        assert_eq!(syncplay_test_request(&manager, peer, report).await.0, 409);
        let (_, snapshot) = syncplay_test_request(&manager, host, request("resume")).await;
        assert_eq!(snapshot["acknowledgements"], json!([]));
        assert_eq!(snapshot["timeline"]["commandSequence"], 5);
        let (_, left) = syncplay_test_request(&manager, host, request("leave")).await;
        assert_eq!(left["room"]["roomClosed"], false);
        let (_, closed) = syncplay_test_request(&manager, peer, request("leave")).await;
        assert_eq!(closed["room"]["roomClosed"], true);
        assert_eq!(
            syncplay_test_request(&manager, peer, request("resume"))
                .await
                .0,
            404
        );
        assert_eq!(
            syncplay_test_request(&manager, host, request("join"))
                .await
                .0,
            404
        );
    }

    #[cfg(test)]
    #[tokio::test]
    async fn syncplay_room_membership_is_profile_scoped_and_generation_bound() {
        let manager = syncplay_test_manager().await;
        let (created_status, created) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"create"}),
        )
        .await;
        assert_eq!(created_status, 200);
        let room_id = created["room"]["roomId"].as_str().unwrap().to_string();
        let generation = created["room"]["generation"].as_u64().unwrap();
        assert_eq!(created["room"]["role"], "host");

        // A profile identifier supplied by the caller is not accepted as an
        // authority override, and another bound profile cannot join by ID.
        let (forged_status, _) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({
                "action":"join", "roomId":room_id, "generation":generation,
                "profileId":"profile-b"
            }),
        )
        .await;
        assert_eq!(forged_status, 400);
        let (foreign_status, _) = syncplay_test_request(
            &manager,
            "room-foreign-token",
            serde_json::json!({"action":"join", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(foreign_status, 404);

        let (stale_status, _) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"join", "roomId":room_id, "generation":generation + 1}),
        )
        .await;
        assert_eq!(stale_status, 409);
        let (joined_status, joined) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"join", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(joined_status, 200);
        assert_eq!(joined["room"]["memberCount"], 2);
        let (duplicate_status, _) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"join", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(duplicate_status, 409);

        let (host_leave_status, left) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"leave", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(host_leave_status, 200);
        assert_eq!(left["room"]["roomClosed"], true);
        let (duplicate_leave_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"leave", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(duplicate_leave_status, 404);
        let (closed_join_status, _) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"join", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(closed_join_status, 404);
    }

    #[cfg(test)]
    #[tokio::test]
    async fn syncplay_room_rejects_revoked_and_rebound_members() {
        let manager = syncplay_test_manager().await;
        let (_, created) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"create"}),
        )
        .await;
        let room_id = created["room"]["roomId"].as_str().unwrap().to_string();
        let generation = created["room"]["generation"].as_u64().unwrap();
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-peer-token",
                serde_json::json!({"action":"join", "roomId":room_id, "generation":generation}),
            )
            .await
            .0,
            200
        );

        assert!(manager.revoke_device("room-peer").await.unwrap());
        let (revoked_status, _) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"leave", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(revoked_status, 401);
        let (revoked_command_status, _) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "commandId":format!("{generation}.2.revoked-command"), "sequence":2, "command":{"action":"play"}
            }),
        )
        .await;
        assert_eq!(revoked_command_status, 401);
        let (host_resume_status, host_resume) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"resume", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(host_resume_status, 200);
        assert_eq!(host_resume["snapshot"]["memberCount"], 1);

        {
            let mut state = manager.inner.lock().await;
            let mut replacement = state
                .client_sync_scopes
                .principal_for_device("room-host")
                .unwrap()
                .clone();
            replacement.epoch += 1;
            replacement.binding_generation = "cccccccccccccccccccccccccccccccc".into();
            state
                .client_sync_scopes
                .principals
                .insert("room-host".into(), replacement);
        }
        let (rebound_host_status, rebound_host_body) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"leave", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(rebound_host_status, 404);
        assert_eq!(rebound_host_body["error"], "Room unavailable");
        let stale_room_remains = manager
            .inner
            .lock()
            .await
            .syncplay_rooms
            .rooms
            .contains_key(&room_id);
        assert!(
            !stale_room_remains,
            "a rebound host cannot retain or use the prior principal's room"
        );
    }

    #[cfg(test)]
    #[tokio::test]
    async fn syncplay_room_bounds_receipts_and_rejects_retired_or_out_of_order_commands() {
        let manager = syncplay_test_manager().await;
        let (_, created) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"create"}),
        )
        .await;
        let room_id = created["room"]["roomId"].as_str().unwrap().to_string();
        let generation = created["room"]["generation"].as_u64().unwrap();

        let first_body = serde_json::json!({
            "action":"command", "roomId":room_id, "generation":generation,
            "commandId":format!("{generation}.2.bounded-0"), "sequence":2, "command":{"action":"play"}
        });
        let (first_status, first) =
            syncplay_test_request(&manager, "room-host-token", first_body.clone()).await;
        assert_eq!(first_status, 200);

        for index in 1..=MAX_SYNCPLAY_COMMAND_IDS + 1 {
            let (status, _) = syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"command", "roomId":room_id, "generation":generation,
                    "sequence":index as u64 + 2,
                    "commandId":format!("{generation}.{}.bounded-{index}", index as u64 + 2),
                    "command":{"action":"pause"}
                }),
            )
            .await;
            assert_eq!(status, 200, "command {index} should fit within the bound");
        }

        let (duplicate_status, duplicate) =
            syncplay_test_request(&manager, "room-host-token", first_body).await;
        assert_eq!(
            duplicate_status, 409,
            "an evicted ID is rejected by its retired sequence fence"
        );

        let (conflict_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "sequence":2,
                "commandId":format!("{generation}.2.bounded-0"), "command":{"action":"pause"}
            }),
        )
        .await;
        assert_eq!(conflict_status, 409);

        let (reused_id_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "sequence":MAX_SYNCPLAY_COMMAND_IDS as u64 + 4,
                "commandId":format!("{generation}.2.bounded-0"),
                "command":{"action":"play"}
            }),
        )
        .await;
        assert_eq!(
            reused_id_status, 409,
            "command IDs cannot be reused with a new sequence"
        );

        let (overflow_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "sequence":MAX_SYNCPLAY_COMMAND_IDS as u64 + 5,
                "commandId":format!("{generation}.133.bounded-overflow"), "command":{"action":"seek","positionMs":9}
            }),
        )
        .await;
        assert_eq!(
            overflow_status, 409,
            "future commands cannot overtake the current sequence"
        );
        assert_eq!(first["command"]["sequence"], 2);

        let (_, resumed) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"resume", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(
            resumed["snapshot"]["sequence"],
            MAX_SYNCPLAY_COMMAND_IDS as u64 + 3
        );
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"command", "roomId":room_id, "generation":generation,
                    "sequence":MAX_SYNCPLAY_COMMAND_IDS as u64 + 4,
                    "commandId":format!("{generation}.{}.after-resume", MAX_SYNCPLAY_COMMAND_IDS as u64 + 4),
                    "command":{"action":"play"}
                }),
            )
            .await
            .0,
            200
        );
    }

    #[cfg(test)]
    #[tokio::test]
    async fn syncplay_room_resume_and_host_handoff_preserve_authority_fences() {
        let manager = syncplay_test_manager().await;
        let (capability_status, capability_response) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"capabilities"}),
        )
        .await;
        assert_eq!(capability_status, 200);
        assert_eq!(capability_response["capabilities"]["syncPlayRooms"], true);
        assert_eq!(
            capability_response["capabilities"]["resumeSnapshot"],
            "membership_sequence"
        );
        assert_eq!(
            capability_response["capabilities"]["playbackState"],
            "not_authoritative"
        );

        let (_, created) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"create"}),
        )
        .await;
        let room_id = created["room"]["roomId"].as_str().unwrap().to_string();
        let generation = created["room"]["generation"].as_u64().unwrap();
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-peer-token",
                serde_json::json!({"action":"join", "roomId":room_id, "generation":generation}),
            )
            .await
            .0,
            200
        );
        let (_, peer_resume) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"resume", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(peer_resume["snapshot"]["role"], "member");
        assert_eq!(peer_resume["snapshot"]["sequence"], 2);

        let old_host_command_id = format!("{generation}.3.old-host-before-handoff");
        let (old_command_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "sequence":3, "commandId":old_host_command_id, "command":{"action":"pause"}
            }),
        )
        .await;
        assert_eq!(old_command_status, 200);

        {
            let mut state = manager.inner.lock().await;
            state
                .trusted_devices
                .iter_mut()
                .find(|device| device.id == "room-host")
                .unwrap()
                .capabilities
                .retain(|capability| *capability != DeviceCapability::PlaybackControl);
        }
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"handoff", "roomId":room_id, "generation":generation,
                    "targetDeviceId":"room-peer"
                }),
            )
            .await
            .0,
            403
        );
        {
            let mut state = manager.inner.lock().await;
            state
                .trusted_devices
                .iter_mut()
                .find(|device| device.id == "room-host")
                .unwrap()
                .capabilities
                .push(DeviceCapability::PlaybackControl);
        }
        let (self_handoff_status, self_handoff_response) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"handoff", "roomId":room_id, "generation":generation,
                "targetDeviceId":"room-host"
            }),
        )
        .await;
        assert_eq!(self_handoff_status, 409);
        assert_eq!(
            self_handoff_response["error"],
            "Cannot hand off a room to its current host"
        );
        {
            let mut state = manager.inner.lock().await;
            state
                .trusted_devices
                .iter_mut()
                .find(|device| device.id == "room-peer")
                .unwrap()
                .capabilities
                .retain(|capability| *capability != DeviceCapability::PlaybackControl);
        }
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"handoff", "roomId":room_id, "generation":generation,
                    "targetDeviceId":"room-peer"
                }),
            )
            .await
            .0,
            404
        );
        {
            let mut state = manager.inner.lock().await;
            state
                .trusted_devices
                .iter_mut()
                .find(|device| device.id == "room-peer")
                .unwrap()
                .capabilities
                .push(DeviceCapability::PlaybackControl);
        }

        let (handoff_status, handoff) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"handoff", "roomId":room_id, "generation":generation,
                "targetDeviceId":"room-peer"
            }),
        )
        .await;
        assert_eq!(handoff_status, 200);
        assert_eq!(handoff["room"]["sequence"], 4);
        assert_eq!(handoff["room"]["role"], "member");
        let (_, old_host_resume) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"resume", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(old_host_resume["snapshot"]["role"], "member");
        let (_, target_resume) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"resume", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(target_resume["snapshot"]["role"], "host");
        let (duplicate_after_handoff_status, duplicate_after_handoff) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "sequence":3, "commandId":old_host_command_id, "command":{"action":"pause"}
            }),
        )
        .await;
        assert_eq!(duplicate_after_handoff_status, 200);
        assert_eq!(duplicate_after_handoff["command"]["accepted"], true);
        assert_eq!(duplicate_after_handoff["command"]["duplicate"], true);
        assert_eq!(duplicate_after_handoff["command"]["sequence"], 3);
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"command", "roomId":room_id, "generation":generation,
                    "sequence":5,
                    "commandId":format!("{generation}.5.old-host"),
                    "command":{"action":"pause"}
                }),
            )
            .await
            .0,
            403
        );
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-peer-token",
                serde_json::json!({
                    "action":"command", "roomId":room_id, "generation":generation,
                    "sequence":5,
                    "commandId":format!("{generation}.5.new-host"),
                    "command":{"action":"play"}
                }),
            )
            .await
            .0,
            200
        );
        let (_, resumed) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({"action":"resume", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(resumed["snapshot"]["role"], "host");
        assert_eq!(resumed["snapshot"]["sequence"], 5);

        assert!(manager.revoke_device("room-peer").await.unwrap());
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-peer-token",
                serde_json::json!({"action":"resume", "roomId":room_id, "generation":generation}),
            )
            .await
            .0,
            401
        );
    }

    #[cfg(test)]
    #[tokio::test]
    async fn syncplay_room_sse_is_membership_scoped_and_host_commands_are_replay_safe() {
        let manager = syncplay_test_manager().await;
        let (_, created) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"create"}),
        )
        .await;
        let room_id = created["room"]["roomId"].as_str().unwrap().to_string();
        let generation = created["room"]["generation"].as_u64().unwrap();
        let host_principal = manager
            .client_sync_scope_for_authenticated_device("room-host")
            .await
            .unwrap();
        let peer_principal = manager
            .client_sync_scope_for_authenticated_device("room-peer")
            .await
            .unwrap();
        let foreign_principal = manager
            .client_sync_scope_for_authenticated_device("room-foreign")
            .await
            .unwrap();
        let (host_tx, mut host_rx) = mpsc::channel(8);
        let (peer_tx, mut peer_rx) = mpsc::channel(8);
        let (foreign_tx, mut foreign_rx) = mpsc::channel(8);
        {
            let mut state = manager.inner.lock().await;
            state.sse_senders.extend([
                (101, "room-host".into(), host_tx),
                (102, "room-peer".into(), peer_tx),
                (103, "room-foreign".into(), foreign_tx),
            ]);
            state.sse_client_sync_principals.insert(101, host_principal);
            state
                .sse_client_sync_principals
                .insert(102, peer_principal.clone());
            state
                .sse_client_sync_principals
                .insert(103, foreign_principal);
        }

        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-peer-token",
                serde_json::json!({"action":"join", "roomId":room_id, "generation":generation}),
            )
            .await
            .0,
            200
        );
        let joined_event = peer_rx.try_recv().unwrap();
        assert!(joined_event.contains("member_joined"));
        assert!(
            sse_client_sync_delivery_fences(&manager, 102, &joined_event)
                .await
                .unwrap()
                .is_some()
        );
        assert!(foreign_rx.try_recv().is_err());

        let (other_room_status, other_room) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"create"}),
        )
        .await;
        assert_eq!(other_room_status, 200);
        let other_room_id = other_room["room"]["roomId"].as_str().unwrap();
        let other_generation = other_room["room"]["generation"].as_u64().unwrap();
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"command", "roomId":other_room_id, "generation":other_generation,
                    "commandId":format!("{other_generation}.2.other-room-command"), "sequence":2, "command":{"action":"pause"}
                }),
            )
            .await
            .0,
            200
        );
        assert!(
            peer_rx.try_recv().is_err(),
            "same-profile nonmembers do not receive room events"
        );
        assert!(
            foreign_rx.try_recv().is_err(),
            "other profiles do not receive room events"
        );
        while host_rx.try_recv().is_ok() {}

        let (guest_command_status, _) = syncplay_test_request(
            &manager,
            "room-peer-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "commandId":format!("{generation}.3.guest-1"), "sequence":3, "command":{"action":"pause"}
            }),
        )
        .await;
        assert_eq!(guest_command_status, 403);
        assert!(
            peer_rx.try_recv().is_err(),
            "non-host actions emit no room event"
        );

        let (stale_action_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation + 1,
                "commandId":format!("{generation}.3.stale-generation"), "sequence":3, "command":{"action":"pause"}
            }),
        )
        .await;
        assert_eq!(stale_action_status, 409);
        assert!(
            peer_rx.try_recv().is_err(),
            "stale generations emit no room event"
        );

        {
            let mut state = manager.inner.lock().await;
            state
                .trusted_devices
                .iter_mut()
                .find(|device| device.id == "room-host")
                .unwrap()
                .capabilities
                .retain(|capability| *capability != DeviceCapability::PlaybackControl);
        }
        let (missing_control_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "commandId":format!("{generation}.3.without-playback-capability"), "sequence":3, "command":{"action":"pause"}
            }),
        )
        .await;
        assert_eq!(missing_control_status, 403);
        assert!(
            peer_rx.try_recv().is_err(),
            "missing playback capability emits no room event"
        );
        {
            let mut state = manager.inner.lock().await;
            state
                .trusted_devices
                .iter_mut()
                .find(|device| device.id == "room-host")
                .unwrap()
                .capabilities
                .push(DeviceCapability::PlaybackControl);
        }

        let (host_command_status, accepted) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "commandId":format!("{generation}.3.host-command-1"), "sequence":3, "command":{"action":"seek","positionMs":12000}
            }),
        )
        .await;
        assert_eq!(host_command_status, 200);
        assert_eq!(accepted["command"]["accepted"], true);
        let command_event = peer_rx.try_recv().unwrap();
        assert!(command_event.contains("host-command-1"));
        assert!(
            sse_client_sync_delivery_fences(&manager, 102, &command_event)
                .await
                .unwrap()
                .is_some()
        );
        assert!(foreign_rx.try_recv().is_err());
        assert!(host_rx.try_recv().is_ok());

        let (duplicate_status, duplicate) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "commandId":format!("{generation}.3.host-command-1"), "sequence":3, "command":{"action":"seek","positionMs":12000}
            }),
        )
        .await;
        assert_eq!(duplicate_status, 200);
        assert_eq!(duplicate["command"]["duplicate"], true);
        assert!(
            peer_rx.try_recv().is_err(),
            "duplicate command IDs are not rebroadcast"
        );
        let (conflict_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({
                "action":"command", "roomId":room_id, "generation":generation,
                "commandId":format!("{generation}.3.host-command-1"), "sequence":3, "command":{"action":"pause"}
            }),
        )
        .await;
        assert_eq!(conflict_status, 409);

        let (closed_status, _) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"leave", "roomId":room_id, "generation":generation}),
        )
        .await;
        assert_eq!(closed_status, 200);
        let closed_event = peer_rx.try_recv().unwrap();
        assert!(closed_event.contains("room_closed"));
        assert!(
            sse_client_sync_delivery_fences(&manager, 102, &closed_event)
                .await
                .unwrap()
                .is_some()
        );
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"command", "roomId":room_id, "generation":generation,
                    "commandId":format!("{generation}.4.closed-room-command"), "sequence":4, "command":{"action":"play"}
                }),
            )
            .await
            .0,
            404
        );

        let (_, event_room) = syncplay_test_request(
            &manager,
            "room-host-token",
            serde_json::json!({"action":"create"}),
        )
        .await;
        let event_room_id = event_room["room"]["roomId"].as_str().unwrap().to_string();
        let event_generation = event_room["room"]["generation"].as_u64().unwrap();
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-peer-token",
                serde_json::json!({"action":"join", "roomId":event_room_id, "generation":event_generation}),
            )
            .await
            .0,
            200
        );
        let _ = peer_rx.try_recv().unwrap();

        // Queue two events, then rebind and revoke the member before delivery.
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"command", "roomId":event_room_id, "generation":event_generation,
                    "commandId":format!("{event_generation}.3.host-command-2"), "sequence":3, "command":{"action":"play"}
                }),
            )
            .await
            .0,
            200
        );
        assert_eq!(
            syncplay_test_request(
                &manager,
                "room-host-token",
                serde_json::json!({
                    "action":"command", "roomId":event_room_id, "generation":event_generation,
                    "commandId":format!("{event_generation}.4.host-command-3"), "sequence":4, "command":{"action":"pause"}
                }),
            )
            .await
            .0,
            200
        );
        let queued_before_rebind = peer_rx.try_recv().unwrap();
        let queued_before_revoke = peer_rx.try_recv().unwrap();
        {
            let mut state = manager.inner.lock().await;
            let mut replacement = state
                .client_sync_scopes
                .principal_for_device("room-peer")
                .unwrap()
                .clone();
            replacement.epoch += 1;
            replacement.binding_generation = "dddddddddddddddddddddddddddddddd".into();
            state
                .client_sync_scopes
                .principals
                .insert("room-peer".into(), replacement);
        }
        assert!(
            sse_client_sync_delivery_fences(&manager, 102, &queued_before_rebind)
                .await
                .is_err()
        );
        assert!(manager.revoke_device("room-peer").await.unwrap());
        assert!(
            sse_client_sync_delivery_fences(&manager, 102, &queued_before_revoke)
                .await
                .is_err()
        );
    }

    #[test]
    fn client_sync_scope_registry_is_owner_bound_partitioned_and_replay_safe() {
        let mut scopes = ClientSyncScopeRegistry::default();
        assert!(scopes.principal_for_device("desktop").is_none());
        scopes
            .publish_host_profiles(
                1,
                vec![
                    HostProfileIdentity {
                        id: "profile-a".into(),
                        created_at: 1,
                    },
                    HostProfileIdentity {
                        id: "profile-b".into(),
                        created_at: 2,
                    },
                ],
            )
            .unwrap();
        assert!(scopes
            .bind_owner_approved("desktop", "profile-a", 1, 1, None, TEST_BINDING_GENERATION)
            .is_ok());
        let a1 = scopes.principal_for_device("desktop").unwrap().clone();
        assert!(scopes
            .replace_library_for_device(
                "desktop",
                &a1,
                RemoteLibrarySummary {
                    favourites: vec!["movie:a".into()],
                    ..Default::default()
                }
            )
            .is_ok());
        assert_eq!(
            scopes
                .library_for_device("desktop", &a1)
                .unwrap()
                .favourites,
            vec!["movie:a".to_string()]
        );

        let b = scopes
            .bind_owner_approved(
                "desktop",
                "profile-b",
                2,
                1,
                Some(a1.epoch),
                TEST_BINDING_GENERATION,
            )
            .unwrap();
        assert_ne!(a1.epoch, b.epoch);
        assert!(scopes.library_for_device("desktop", &a1).is_none());
        assert!(scopes
            .library_for_device("desktop", &b)
            .unwrap()
            .favourites
            .is_empty());
        assert_eq!(
            scopes.bind_owner_approved(
                "desktop",
                "profile-a",
                1,
                1,
                Some(a1.epoch),
                TEST_BINDING_GENERATION
            ),
            Err("stale_scope")
        );

        assert!(scopes
            .bind_owner_approved(
                "desktop",
                "foreign",
                3,
                1,
                Some(b.epoch),
                TEST_BINDING_GENERATION
            )
            .is_err());
        assert!(scopes
            .bind_owner_approved(
                "desktop",
                "profile-a",
                1,
                0,
                Some(b.epoch),
                TEST_BINDING_GENERATION
            )
            .is_err());
        let a2 = scopes
            .bind_owner_approved(
                "desktop",
                "profile-a",
                1,
                1,
                Some(b.epoch),
                TEST_BINDING_GENERATION,
            )
            .unwrap();
        assert_ne!(a1.epoch, a2.epoch);
        assert!(scopes.library_for_device("desktop", &a1).is_none());
        assert_eq!(
            scopes
                .library_for_device("desktop", &a2)
                .unwrap()
                .favourites,
            vec!["movie:a".to_string()]
        );

        let mut round_trip: ClientSyncScopeRegistry =
            serde_json::from_slice(&serde_json::to_vec(&scopes).unwrap()).unwrap();
        assert_eq!(round_trip.principal_for_device("desktop"), Some(&a2));
        assert_eq!(
            round_trip
                .library_for_device("desktop", &a2)
                .unwrap()
                .favourites,
            vec!["movie:a".to_string()]
        );
        assert!(round_trip.publish_host_profiles(0, vec![]).is_err());
        assert!(round_trip.library_for_device("desktop", &a2).is_some());
        round_trip
            .publish_host_profiles(
                2,
                vec![HostProfileIdentity {
                    id: "profile-b".into(),
                    created_at: 2,
                }],
            )
            .unwrap();
        assert!(round_trip.library_for_device("desktop", &a2).is_none());
        round_trip
            .publish_host_profiles(
                3,
                vec![
                    HostProfileIdentity {
                        id: "profile-a".into(),
                        created_at: 3,
                    },
                    HostProfileIdentity {
                        id: "profile-b".into(),
                        created_at: 2,
                    },
                ],
            )
            .unwrap();
        let recreated = round_trip
            .bind_owner_approved(
                "desktop",
                "profile-a",
                3,
                3,
                Some(a2.epoch),
                TEST_BINDING_GENERATION,
            )
            .unwrap();
        assert!(round_trip.library_for_device("desktop", &a2).is_none());
        assert!(round_trip
            .library_for_device("desktop", &recreated)
            .unwrap()
            .favourites
            .is_empty());
    }

    #[tokio::test]
    async fn client_sync_native_owner_bootstrap_is_one_time_and_profile_inputs_are_not_credentials()
    {
        let dir = std::env::temp_dir().join(format!(
            "kinora-client-owner-bootstrap-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        let manager = RemoteServerManager::new(Some(dir.clone()));
        let profiles = vec![
            ClientSyncHostProfile {
                id: "owner-profile".into(),
                created_at: 10,
            },
            ClientSyncHostProfile {
                id: "child-profile".into(),
                created_at: 20,
            },
        ];
        let status = manager
            .bootstrap_client_sync_profile_authority(profiles.clone(), "5729", "5729")
            .await
            .unwrap();
        assert!(status.configured);
        assert_eq!(status.profiles.len(), 2);
        assert!(
            manager
                .bootstrap_client_sync_profile_authority(profiles.clone(), "1111", "1111")
                .await
                .is_err(),
            "a second renderer bootstrap cannot replace the native owner verifier"
        );

        {
            let mut state = manager.inner.lock().await;
            state.trusted_devices.push(TrustedDevice {
                id: "fixture-device".into(),
                name: "Synthetic client".into(),
                device_type: DeviceType::DesktopClient,
                capabilities: vec![DeviceCapability::ClientSync],
                auth_token: "synthetic-token".into(),
                paired_at: 1,
                last_seen_at: 1,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        }
        assert!(manager
            .owner_bind_client_sync_device(
                "1111",
                "fixture-device",
                "owner-profile",
                profiles.clone(),
                Some(1),
                None
            )
            .await
            .is_err());
        let fake_pin_payload: ClientSyncHostProfile = serde_json::from_str(
            r#"{"id":"child-profile","createdAt":20,"ownerPin":{"algorithm":"pbkdf2-sha256","salt":"00","hash":"00","iterations":100000,"version":2}}"#
        ).unwrap();
        assert_eq!(fake_pin_payload.id, "child-profile");
        let principal = manager
            .owner_bind_client_sync_device(
                "5729",
                "fixture-device",
                &fake_pin_payload.id,
                profiles.clone(),
                Some(1),
                None,
            )
            .await
            .unwrap();
        assert_eq!(principal.profile_id, "child-profile");

        let saved: ClientSyncScopeRegistry =
            serde_json::from_slice(&fs::read(dir.join("client_sync_profiles.json")).unwrap())
                .unwrap();
        assert!(saved.owner_pin.is_some());
        assert_eq!(
            saved.principal_for_device("fixture-device"),
            Some(&principal)
        );
        assert!(manager
            .client_sync_device_profile_bindings()
            .await
            .iter()
            .any(|binding| binding.device_id == "fixture-device"
                && binding.profile_id == "child-profile"));
        drop(manager);
        let restarted = RemoteServerManager::new(Some(dir.clone()));
        let after_restart = restarted.client_sync_profile_authority_status().await;
        assert!(after_restart.configured);
        assert!(
            after_restart.profiles.is_empty(),
            "restart requires an owner-authenticated current snapshot"
        );
        assert!(restarted
            .refresh_client_sync_owner_profiles("1111", None, profiles.clone())
            .await
            .is_err());
        assert!(restarted
            .refresh_client_sync_owner_profiles("5729", None, profiles)
            .await
            .is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn client_sync_owner_profile_refresh_retires_old_scope_and_keeps_data() {
        let dir = std::env::temp_dir().join(format!(
            "kinora-client-owner-retire-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        let manager = RemoteServerManager::new(Some(dir.clone()));
        let profiles = vec![
            ClientSyncHostProfile {
                id: "profile-a".into(),
                created_at: 1,
            },
            ClientSyncHostProfile {
                id: "profile-b".into(),
                created_at: 2,
            },
        ];
        manager
            .bootstrap_client_sync_profile_authority(profiles.clone(), "5729", "5729")
            .await
            .unwrap();
        {
            let mut state = manager.inner.lock().await;
            state.trusted_devices.push(TrustedDevice {
                id: "retire-device".into(),
                name: "Synthetic client".into(),
                device_type: DeviceType::DesktopClient,
                capabilities: vec![DeviceCapability::ClientSync],
                auth_token: "synthetic-token".into(),
                paired_at: 1,
                last_seen_at: 1,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        }
        let principal = manager
            .owner_bind_client_sync_device(
                "5729",
                "retire-device",
                "profile-b",
                profiles,
                Some(1),
                None,
            )
            .await
            .unwrap();
        {
            let mut state = manager.inner.lock().await;
            state
                .client_sync_scopes
                .libraries
                .get_mut(&client_sync_profile_storage_key("profile-b", 2))
                .unwrap()
                .favourites
                .push("synthetic-favourite".into());
            let dir = state.data_dir.as_ref().unwrap();
            save_client_sync_scope_registry_to_disk(dir, &state.client_sync_scopes).unwrap();
        }
        manager
            .refresh_client_sync_owner_profiles(
                "5729",
                Some(2),
                vec![ClientSyncHostProfile {
                    id: "profile-a".into(),
                    created_at: 1,
                }],
            )
            .await
            .unwrap();
        let state = manager.inner.lock().await;
        assert!(state
            .client_sync_scopes
            .library_for_device("retire-device", &principal)
            .is_none());
        assert_eq!(
            state
                .client_sync_scopes
                .libraries
                .get(&client_sync_profile_storage_key("profile-b", 2))
                .unwrap()
                .favourites,
            vec!["synthetic-favourite".to_string()],
            "profile retirement must preserve remote bytes"
        );
        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn client_sync_stale_owner_snapshot_cannot_resurrect_retired_profile_or_rebind_device() {
        let dir = std::env::temp_dir().join(format!(
            "kinora-client-owner-stale-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        let manager = RemoteServerManager::new(Some(dir.clone()));
        let original_profiles = vec![
            ClientSyncHostProfile {
                id: "profile-a".into(),
                created_at: 1,
            },
            ClientSyncHostProfile {
                id: "profile-b".into(),
                created_at: 2,
            },
        ];
        manager
            .bootstrap_client_sync_profile_authority(original_profiles.clone(), "5729", "5729")
            .await
            .unwrap();
        {
            let mut state = manager.inner.lock().await;
            state.trusted_devices.push(TrustedDevice {
                id: "stale-device".into(),
                name: "Synthetic client".into(),
                device_type: DeviceType::DesktopClient,
                capabilities: vec![DeviceCapability::ClientSync],
                auth_token: "synthetic-token".into(),
                paired_at: 1,
                last_seen_at: 1,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        }
        let initial = manager.client_sync_profile_authority_status().await;
        assert_eq!(initial.generation, Some(1));

        // A current owner-authorized refresh retires profile B and advances the
        // authority generation. Delayed snapshots from before that transaction
        // must fail even though they carry a correct owner PIN.
        manager
            .refresh_client_sync_owner_profiles(
                "5729",
                Some(1),
                vec![ClientSyncHostProfile {
                    id: "profile-a".into(),
                    created_at: 1,
                }],
            )
            .await
            .unwrap();
        assert_eq!(
            manager
                .client_sync_profile_authority_status()
                .await
                .generation,
            Some(2)
        );
        assert!(matches!(
            manager
                .refresh_client_sync_owner_profiles("5729", Some(1), original_profiles.clone())
                .await,
            Err("stale_profile_registry")
        ));
        assert!(matches!(
            manager
                .owner_bind_client_sync_device(
                    "5729",
                    "stale-device",
                    "profile-b",
                    original_profiles,
                    Some(1),
                    None
                )
                .await,
            Err("stale_profile_registry")
        ));
        assert!(manager
            .client_sync_device_profile_bindings()
            .await
            .is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn client_sync_profile_capacity_rejects_one_owner_without_poisoning_other_profiles() {
        let dir = std::env::temp_dir().join(format!(
            "kinora-client-scope-capacity-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        let manager = RemoteServerManager::new(Some(dir.clone()));
        let profiles = vec![
            ClientSyncHostProfile {
                id: "profile-a".into(),
                created_at: 1,
            },
            ClientSyncHostProfile {
                id: "profile-b".into(),
                created_at: 2,
            },
        ];
        manager
            .bootstrap_client_sync_profile_authority(profiles.clone(), "5729", "5729")
            .await
            .unwrap();
        {
            let mut state = manager.inner.lock().await;
            for id in ["device-a", "device-b"] {
                state.trusted_devices.push(TrustedDevice {
                    id: id.into(),
                    name: "Synthetic client".into(),
                    device_type: DeviceType::DesktopClient,
                    capabilities: vec![DeviceCapability::ClientSync],
                    auth_token: format!("token-{id}"),
                    paired_at: 1,
                    last_seen_at: 1,
                    ip_address: None,
                    user_agent: None,
                    revoked: false,
                });
            }
        }
        let principal_a = manager
            .owner_bind_client_sync_device(
                "5729",
                "device-a",
                "profile-a",
                profiles.clone(),
                Some(1),
                None,
            )
            .await
            .unwrap();
        let principal_b = manager
            .owner_bind_client_sync_device("5729", "device-b", "profile-b", profiles, Some(2), None)
            .await
            .unwrap();
        let scope_path = dir.join("client_sync_profiles.json");
        let previous = fs::read(&scope_path).unwrap();

        let rejected = manager
            .mutate_client_sync_library_for_device(
                "device-a",
                Some("token-device-a"),
                &principal_a,
                |library| {
                    library
                        .favourites
                        .push("oversized-synthetic-item".repeat(MAX_CLIENT_SYNC_PROFILE_BYTES / 16))
                },
            )
            .await;
        assert!(matches!(rejected, Err("scope_capacity_exceeded")));
        assert!(
            manager.inner.lock().await.client_sync_scopes_readable,
            "known capacity rejection must not poison unrelated profile authority"
        );
        assert_eq!(
            fs::read(&scope_path).unwrap(),
            previous,
            "known capacity rejection must not write or publish the candidate registry"
        );
        {
            let state = manager.inner.lock().await;
            assert!(state
                .client_sync_scopes
                .library_for_device("device-a", &principal_a)
                .unwrap()
                .favourites
                .is_empty());
            assert!(state
                .client_sync_scopes
                .library_for_device("device-b", &principal_b)
                .unwrap()
                .favourites
                .is_empty());
        }
        let ((), _, _) = manager
            .mutate_client_sync_library_for_device(
                "device-b",
                Some("token-device-b"),
                &principal_b,
                |library| library.favourites.push("fixture:small-valid-item".into()),
            )
            .await
            .unwrap();
        assert_eq!(
            manager
                .inner
                .lock()
                .await
                .client_sync_scopes
                .library_for_device("device-b", &principal_b)
                .unwrap()
                .favourites,
            vec!["fixture:small-valid-item".to_string()]
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn client_sync_uncertain_persistence_failure_still_fails_closed() {
        use std::os::unix::fs::symlink;
        let dir = std::env::temp_dir().join(format!(
            "kinora-client-scope-fail-closed-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let held = dir.with_extension("held");
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&held);
        let manager = RemoteServerManager::new(Some(dir.clone()));
        let profiles = vec![ClientSyncHostProfile {
            id: "profile-a".into(),
            created_at: 1,
        }];
        manager
            .bootstrap_client_sync_profile_authority(profiles.clone(), "5729", "5729")
            .await
            .unwrap();
        {
            let mut state = manager.inner.lock().await;
            state.trusted_devices.push(TrustedDevice {
                id: "device-a".into(),
                name: "Synthetic client".into(),
                device_type: DeviceType::DesktopClient,
                capabilities: vec![DeviceCapability::ClientSync],
                auth_token: "token-a".into(),
                paired_at: 1,
                last_seen_at: 1,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        }
        let principal = manager
            .owner_bind_client_sync_device("5729", "device-a", "profile-a", profiles, Some(1), None)
            .await
            .unwrap();
        fs::rename(&dir, &held).unwrap();
        symlink(&held, &dir).unwrap();

        assert!(matches!(
            manager
                .mutate_client_sync_library_for_device(
                    "device-a",
                    Some("token-a"),
                    &principal,
                    |library| library.favourites.push("fixture:uncertain-write".into()),
                )
                .await,
            Err("scope_persist_failed")
        ));
        let status = manager.client_sync_profile_authority_status().await;
        assert!(
            !status.available && !status.configured,
            "an uncertain authority write failure must fail closed for all scoped routes"
        );
        assert!(manager
            .inner
            .lock()
            .await
            .client_sync_scopes
            .libraries
            .get(&client_sync_profile_storage_key("profile-a", 1))
            .unwrap()
            .favourites
            .is_empty());

        let _ = fs::remove_file(&dir);
        let _ = fs::remove_dir_all(&held);
    }

    #[cfg(not(windows))]
    #[test]
    fn client_sync_scope_loader_rejects_oversized_profile_library() {
        let dir = std::env::temp_dir().join(format!(
            "kinora-client-scope-load-cap-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let mut registry = ClientSyncScopeRegistry::default();
        registry.host_profiles.push(HostProfileIdentity {
            id: "profile-a".into(),
            created_at: 1,
        });
        registry.host_profile_generation = Some(1);
        registry.libraries.insert(
            client_sync_profile_storage_key("profile-a", 1),
            RemoteLibrarySummary {
                favourites: vec!["x".repeat(MAX_CLIENT_SYNC_PROFILE_BYTES + 1)],
                ..Default::default()
            },
        );
        let bytes = serde_json::to_vec(&registry).unwrap();
        assert!(
            (bytes.len() as u64) < MAX_CLIENT_SYNC_SCOPE_BYTES,
            "fixture exceeds the per-profile bound while staying below the whole-store bound"
        );
        fs::write(dir.join("client_sync_profiles.json"), bytes).unwrap();

        let (_, readable) = load_client_sync_scope_registry(&dir);
        assert!(
            !readable,
            "a persisted registry must not bypass per-profile admission limits"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn client_sync_legacy_library_migrates_only_after_owner_confirmation_and_keeps_original()
    {
        let dir = std::env::temp_dir().join(format!(
            "kinora-client-owner-migrate-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        let manager = RemoteServerManager::new(Some(dir.clone()));
        let legacy = RemoteLibrarySummary {
            favourites: vec!["fixture:legacy-favourite".into()],
            watchlist: vec!["fixture:legacy-watchlist".into()],
            watch_progress: vec![RemoteWatchProgressItem {
                item_ref: "fixture:legacy-episode".into(),
                title: "Synthetic episode".into(),
                position: 12.0,
                duration: 30.0,
                updated_at: 2,
            }],
        };
        {
            let mut state = manager.inner.lock().await;
            state.library = legacy.clone();
            let data_dir = state.data_dir.as_ref().unwrap();
            save_library_sync_to_disk(data_dir, &legacy);
        }
        let profiles = vec![
            ClientSyncHostProfile {
                id: "profile-a".into(),
                created_at: 1,
            },
            ClientSyncHostProfile {
                id: "profile-b".into(),
                created_at: 2,
            },
        ];
        let setup = manager
            .bootstrap_client_sync_profile_authority(profiles, "5729", "5729")
            .await
            .unwrap();
        assert!(setup.legacy_library_available);
        assert!(manager
            .migrate_legacy_client_sync_library("1111", "profile-a", 1, setup.generation)
            .await
            .is_err());
        let migrated = manager
            .migrate_legacy_client_sync_library("5729", "profile-a", 1, setup.generation)
            .await
            .unwrap();
        assert!(!migrated.legacy_library_available);
        assert!(
            manager
                .migrate_legacy_client_sync_library("5729", "profile-b", 2, setup.generation)
                .await
                .is_err(),
            "legacy data can be assigned once to one explicit profile"
        );
        let state = manager.inner.lock().await;
        assert_eq!(
            state.library.favourites, legacy.favourites,
            "the previous singleton is preserved byte-for-byte at the logical record boundary"
        );
        let migrated_profile = state
            .client_sync_scopes
            .libraries
            .get(&client_sync_profile_storage_key("profile-a", 1))
            .unwrap();
        assert_eq!(migrated_profile.favourites, legacy.favourites);
        assert_eq!(migrated_profile.watchlist, legacy.watchlist);
        assert_eq!(migrated_profile.watch_progress.len(), 1);
        assert_eq!(
            migrated_profile.watch_progress[0].item_ref,
            "fixture:legacy-episode"
        );
        assert!(!state
            .client_sync_scopes
            .libraries
            .contains_key(&client_sync_profile_storage_key("profile-b", 2)));
        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(not(windows))]
    #[test]
    fn client_sync_scope_persistence_never_migrates_or_overwrites_legacy_library() {
        let dir =
            std::env::temp_dir().join(format!("kinora_client_scope_test_{}", now_unix_secs()));
        fs::create_dir_all(&dir).unwrap();
        let legacy = br#"{"favourites":["fixture-legacy"],"watchlist":[],"watchProgress":[]}"#;
        fs::write(dir.join("remote_library_sync.json"), legacy).unwrap();
        let mut registry = ClientSyncScopeRegistry::default();
        registry
            .publish_host_profiles(
                1,
                vec![HostProfileIdentity {
                    id: "profile".into(),
                    created_at: 1,
                }],
            )
            .unwrap();
        registry
            .bind_owner_approved("device", "profile", 1, 1, None, TEST_BINDING_GENERATION)
            .unwrap();
        save_client_sync_scope_registry_to_disk(&dir, &registry).unwrap();
        let restored_old_scope = fs::read(dir.join("client_sync_profiles.json")).unwrap();
        let old_epoch = registry.principal_for_device("device").unwrap().epoch;
        let later_principal = registry
            .bind_owner_approved(
                "device",
                "profile",
                1,
                1,
                Some(old_epoch),
                TEST_BINDING_GENERATION,
            )
            .unwrap();
        save_client_sync_scope_registry_to_disk(&dir, &registry).unwrap();
        // Simulate restoring a valid but older authorization file over a newer one.
        fs::write(dir.join("client_sync_profiles.json"), restored_old_scope).unwrap();
        let (mut loaded, readable) = load_client_sync_scope_registry(&dir);
        assert!(readable);
        assert!(loaded.principal_for_device("device").is_none());
        assert!(loaded.host_profiles.is_empty());
        assert!(
            loaded.libraries[&client_sync_profile_storage_key("profile", 1)]
                .favourites
                .is_empty()
        );
        // A valid restored file cannot prove freshness. Data remains partitioned,
        // while every old principal is retired until the owner re-approves it.
        assert_eq!(
            fs::read(dir.join("remote_library_sync.json")).unwrap(),
            legacy
        );
        loaded
            .publish_host_profiles(
                1,
                vec![HostProfileIdentity {
                    id: "profile".into(),
                    created_at: 1,
                }],
            )
            .unwrap();
        let rebound = loaded
            .bind_owner_approved("device", "profile", 1, 1, None, NEXT_BINDING_GENERATION)
            .unwrap();
        // The restored older counter deliberately reuses the numeric epoch;
        // process generation still makes the later pre-restore principal stale.
        assert_eq!(rebound.epoch, later_principal.epoch);
        assert_ne!(
            rebound.binding_generation,
            later_principal.binding_generation
        );
        assert!(loaded
            .library_for_device("device", &later_principal)
            .is_none());
        assert!(loaded.library_for_device("device", &rebound).is_some());

        fs::write(dir.join("client_sync_profiles.json"), b"{broken").unwrap();
        let (_, readable) = load_client_sync_scope_registry(&dir);
        assert!(!readable);
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn client_sync_scope_store_rejects_symlink_oversize_and_preserves_old_bytes() {
        use std::os::unix::fs::symlink;
        let dir =
            std::env::temp_dir().join(format!("kinora_client_scope_fs_test_{}", now_unix_secs()));
        fs::create_dir_all(&dir).unwrap();
        let sentinel = dir.join("sentinel");
        fs::write(&sentinel, b"keep-this-file").unwrap();
        let scope_path = dir.join("client_sync_profiles.json");
        symlink(&sentinel, &scope_path).unwrap();
        assert!(!load_client_sync_scope_registry(&dir).1);
        assert!(
            save_client_sync_scope_registry_to_disk(&dir, &ClientSyncScopeRegistry::default())
                .is_err()
        );
        assert_eq!(fs::read(&sentinel).unwrap(), b"keep-this-file");
        fs::remove_file(&scope_path).unwrap();
        fs::write(
            &scope_path,
            vec![b'x'; MAX_CLIENT_SYNC_SCOPE_BYTES as usize + 1],
        )
        .unwrap();
        assert!(!load_client_sync_scope_registry(&dir).1);
        assert!(
            save_client_sync_scope_registry_to_disk(&dir, &ClientSyncScopeRegistry::default())
                .is_err()
        );
        assert_eq!(
            fs::metadata(&scope_path).unwrap().len(),
            MAX_CLIENT_SYNC_SCOPE_BYTES + 1
        );

        fs::remove_file(&scope_path).unwrap();
        let nonce = [7u8; 16];
        let stage_name = format!(
            ".client-sync-test-{}.tmp",
            nonce
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>()
        );
        let stage_path = dir.join(stage_name);
        symlink(&sentinel, &stage_path).unwrap();
        assert!(
            create_client_sync_stage_with_nonce(&dir, "client-sync-test", b"new-scope", nonce)
                .is_err()
        );
        assert_eq!(fs::read(&sentinel).unwrap(), b"keep-this-file");
        assert!(fs::symlink_metadata(&stage_path)
            .unwrap()
            .file_type()
            .is_symlink());
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn client_sync_internal_admission_requires_live_capable_device_and_current_scope() {
        let dir = std::env::temp_dir().join(format!(
            "kinora_client_scope_manager_test_{}",
            now_unix_secs()
        ));
        let manager = RemoteServerManager::new(Some(dir.clone()));
        manager
            .inner
            .lock()
            .await
            .trusted_devices
            .push(TrustedDevice {
                id: "scope-device".into(),
                name: "Fixture".into(),
                device_type: DeviceType::DesktopClient,
                capabilities: vec![DeviceCapability::ClientSync],
                auth_token: "fixture-only".into(),
                paired_at: 1,
                last_seen_at: 1,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        manager
            .publish_client_sync_host_profiles_after_owner_snapshot(
                1,
                vec![("profile-a".into(), 1), ("profile-b".into(), 2)],
            )
            .await
            .unwrap();
        assert!(manager
            .bind_client_sync_profile_after_owner_approval("scope-device", "foreign", 3, 1, None)
            .await
            .is_err());
        assert!(manager
            .bind_client_sync_profile_after_owner_approval("scope-device", "profile-a", 1, 0, None)
            .await
            .is_err());
        let a1 = manager
            .bind_client_sync_profile_after_owner_approval("scope-device", "profile-a", 1, 1, None)
            .await
            .unwrap();
        assert!(valid_client_sync_binding_generation(&a1.binding_generation));
        assert_ne!(a1.binding_generation, TEST_BINDING_GENERATION);
        assert!(manager
            .read_client_sync_library_for_device("scope-device", Some("wrong-token"), &a1)
            .await
            .is_err());
        manager
            .replace_client_sync_library_for_device(
                "scope-device",
                Some("fixture-only"),
                &a1,
                RemoteLibrarySummary {
                    watchlist: vec!["movie:a".into()],
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let (first_read, profile_read, device_read) = manager
            .read_client_sync_library_for_device("scope-device", Some("fixture-only"), &a1)
            .await
            .unwrap();
        assert_eq!(first_read.watchlist, vec!["movie:a".to_string()]);
        // The response payload is consumed; release response fences before rebinding.
        drop(device_read);
        drop(profile_read);
        let event_guard = manager
            .admit_client_sync_event_for_device("scope-device", Some("fixture-only"), &a1)
            .await
            .unwrap();
        drop(event_guard);
        let b = manager
            .bind_client_sync_profile_after_owner_approval(
                "scope-device",
                "profile-b",
                2,
                1,
                Some(a1.epoch),
            )
            .await
            .unwrap();
        assert!(manager
            .read_client_sync_library_for_device("scope-device", Some("fixture-only"), &a1)
            .await
            .is_err());
        assert!(manager
            .admit_client_sync_event_for_device("scope-device", Some("fixture-only"), &a1)
            .await
            .is_err());
        let (b_read, profile_read, device_read) = manager
            .read_client_sync_library_for_device("scope-device", Some("fixture-only"), &b)
            .await
            .unwrap();
        assert!(b_read.watchlist.is_empty());
        // The response payload is consumed; release response fences before publishing.
        drop(device_read);
        drop(profile_read);
        let event_guard = manager
            .admit_client_sync_event_for_device("scope-device", Some("fixture-only"), &b)
            .await
            .unwrap();
        let publish_manager = manager.clone();
        let mut publish = tokio::spawn(async move {
            publish_manager
                .publish_client_sync_host_profiles_after_owner_snapshot(
                    2,
                    vec![("profile-a".into(), 1)],
                )
                .await
        });
        assert!(
            tokio::time::timeout(Duration::from_millis(20), &mut publish)
                .await
                .is_err()
        );
        drop(event_guard);
        publish.await.unwrap().unwrap();
        assert!(manager
            .admit_client_sync_event_for_device("scope-device", Some("fixture-only"), &b)
            .await
            .is_err());
        manager.inner.lock().await.trusted_devices[0].revoked = true;
        assert_eq!(
            manager
                .read_client_sync_library_for_device("scope-device", Some("fixture-only"), &b)
                .await
                .unwrap_err(),
            "device_unavailable"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn client_sync_read_holds_scope_and_device_fences_until_response_delivery_finishes() {
        let dir = std::env::temp_dir().join(format!(
            "kinora_client_scope_read_fence_{}",
            now_unix_secs()
        ));
        let manager = RemoteServerManager::new(Some(dir.clone()));
        manager
            .inner
            .lock()
            .await
            .trusted_devices
            .push(TrustedDevice {
                id: "response-device".into(),
                name: "Fixture".into(),
                device_type: DeviceType::DesktopClient,
                capabilities: vec![DeviceCapability::ClientSync],
                auth_token: "fixture-only".into(),
                paired_at: 1,
                last_seen_at: 1,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        manager
            .publish_client_sync_host_profiles_after_owner_snapshot(
                1,
                vec![("profile-a".into(), 1), ("profile-b".into(), 2)],
            )
            .await
            .unwrap();
        let a = manager
            .bind_client_sync_profile_after_owner_approval(
                "response-device",
                "profile-a",
                1,
                1,
                None,
            )
            .await
            .unwrap();
        manager
            .replace_client_sync_library_for_device(
                "response-device",
                Some("fixture-only"),
                &a,
                RemoteLibrarySummary {
                    favourites: vec!["fixture-a".into()],
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        let (response, profile_fence, device_fence) = manager
            .read_client_sync_library_for_device("response-device", Some("fixture-only"), &a)
            .await
            .unwrap();
        assert_eq!(response.favourites, vec!["fixture-a".to_string()]);
        let boot_generation = a.binding_generation.clone();
        let rebind_manager = manager.clone();
        let mut rebind = tokio::spawn(async move {
            rebind_manager
                .bind_client_sync_profile_after_owner_approval(
                    "response-device",
                    "profile-b",
                    2,
                    1,
                    Some(a.epoch),
                )
                .await
        });
        assert!(tokio::time::timeout(Duration::from_millis(20), &mut rebind)
            .await
            .is_err());

        // This point models the route finishing its full response write while
        // retaining both leases. No rebind can finish before this release.
        drop(device_fence);
        drop(profile_fence);
        let b = rebind.await.unwrap().unwrap();
        assert_ne!(b.profile_id, "profile-a");
        assert_eq!(b.binding_generation, boot_generation);
        assert!(manager
            .read_client_sync_library_for_device(
                "response-device",
                Some("fixture-only"),
                &ClientSyncPrincipal {
                    profile_id: "profile-a".into(),
                    profile_created_at: 1,
                    epoch: 1,
                    binding_generation: TEST_BINDING_GENERATION.into(),
                }
            )
            .await
            .is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn client_sync_devices_cannot_cross_profiles_and_revoke_waits_for_admitted_response() {
        let dir =
            std::env::temp_dir().join(format!("kinora_client_scope_devices_{}", now_unix_secs()));
        let manager = RemoteServerManager::new(Some(dir.clone()));
        {
            let mut state = manager.inner.lock().await;
            for (id, token) in [("device-a", "token-a"), ("device-b", "token-b")] {
                state.trusted_devices.push(TrustedDevice {
                    id: id.into(),
                    name: id.into(),
                    device_type: DeviceType::DesktopClient,
                    capabilities: vec![DeviceCapability::ClientSync],
                    auth_token: token.into(),
                    paired_at: 1,
                    last_seen_at: 1,
                    ip_address: None,
                    user_agent: None,
                    revoked: false,
                });
            }
        }
        manager
            .publish_client_sync_host_profiles_after_owner_snapshot(
                1,
                vec![("profile-a".into(), 1), ("profile-b".into(), 2)],
            )
            .await
            .unwrap();
        let a = manager
            .bind_client_sync_profile_after_owner_approval("device-a", "profile-a", 1, 1, None)
            .await
            .unwrap();
        let b = manager
            .bind_client_sync_profile_after_owner_approval("device-b", "profile-b", 2, 1, None)
            .await
            .unwrap();
        manager
            .replace_client_sync_library_for_device(
                "device-a",
                Some("token-a"),
                &a,
                RemoteLibrarySummary {
                    favourites: vec!["fixture-profile-a".into()],
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        manager
            .replace_client_sync_library_for_device(
                "device-b",
                Some("token-b"),
                &b,
                RemoteLibrarySummary {
                    favourites: vec!["fixture-profile-b".into()],
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        let (a_read, profile_fence, device_fence) = manager
            .read_client_sync_library_for_device("device-a", Some("token-a"), &a)
            .await
            .unwrap();
        let (b_read, _profile_b, _device_b) = manager
            .read_client_sync_library_for_device("device-b", Some("token-b"), &b)
            .await
            .unwrap();
        assert_eq!(a_read.favourites, vec!["fixture-profile-a".to_string()]);
        assert_eq!(b_read.favourites, vec!["fixture-profile-b".to_string()]);
        assert!(manager
            .read_client_sync_library_for_device("device-b", Some("token-b"), &a)
            .await
            .is_err());

        let revoke_manager = manager.clone();
        let mut revoke =
            tokio::spawn(async move { revoke_manager.revoke_device("device-a").await });
        assert!(tokio::time::timeout(Duration::from_millis(20), &mut revoke)
            .await
            .is_err());
        drop(device_fence);
        drop(profile_fence);
        assert!(revoke.await.unwrap().unwrap());
        assert!(manager
            .read_client_sync_library_for_device("device-a", Some("token-a"), &a)
            .await
            .is_err());
        let (still_owned, _profile_b, _device_b) = manager
            .read_client_sync_library_for_device("device-b", Some("token-b"), &b)
            .await
            .unwrap();
        assert_eq!(
            still_owned.favourites,
            vec!["fixture-profile-b".to_string()]
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn client_sync_scope_loader_rejects_principal_epochs_above_persisted_counter() {
        let dir =
            std::env::temp_dir().join(format!("kinora_client_scope_epoch_{}", now_unix_secs()));
        fs::create_dir_all(&dir).unwrap();
        let mut registry = ClientSyncScopeRegistry::default();
        registry
            .publish_host_profiles(
                1,
                vec![HostProfileIdentity {
                    id: "profile".into(),
                    created_at: 1,
                }],
            )
            .unwrap();
        let principal = registry
            .bind_owner_approved("device", "profile", 1, 1, None, TEST_BINDING_GENERATION)
            .unwrap();
        registry.next_epoch = principal.epoch - 1;
        fs::write(
            dir.join("client_sync_profiles.json"),
            serde_json::to_vec(&registry).unwrap(),
        )
        .unwrap();
        let (_, readable) = load_client_sync_scope_registry(&dir);
        assert!(!readable);
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(windows)]
    #[test]
    fn client_sync_scope_persistence_fails_closed_until_windows_durability_is_implemented() {
        let dir =
            std::env::temp_dir().join(format!("kinora_client_scope_windows_{}", now_unix_secs()));
        fs::create_dir_all(&dir).unwrap();
        assert!(
            save_client_sync_scope_registry_to_disk(&dir, &ClientSyncScopeRegistry::default())
                .is_err()
        );
        let _ = fs::remove_dir_all(dir);
    }

    struct PairedArtTempDir(PathBuf);
    impl PairedArtTempDir {
        fn new() -> Self {
            let mut bytes = [0u8; 12];
            getrandom::fill(&mut bytes).unwrap();
            let name = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
            let path = std::env::temp_dir().join(format!("kinora-paired-art-{name}"));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for PairedArtTempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const PAIRED_ART_PNG: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde";

    fn paired_fixture_item(
        id: &str,
        source: Option<&str>,
        poster: &str,
        backdrop: Option<&str>,
    ) -> RemoteMediaItem {
        RemoteMediaItem {
            id: id.to_owned(),
            kind: "movie".to_owned(),
            title: "Authored fixture".to_owned(),
            year: None,
            overview: None,
            genres: Vec::new(),
            rating: None,
            duration_secs: None,
            artwork_key: Some(poster.to_owned()),
            backdrop_key: backdrop.map(str::to_owned),
            source_id: source.map(str::to_owned),
            stream_url: None,
        }
    }

    fn paired_fixture_manager() -> RemoteServerManager {
        RemoteServerManager::with_stream_policy_at_ip(
            None,
            crate::fetch::Policy::default(),
            "127.0.0.1".to_owned(),
        )
    }

    #[tokio::test]
    async fn renderer_media_owner_switch_retires_pending_and_late_catalogues() {
        let mgr = paired_fixture_manager();
        let bind = |owner: &str| RemoteMediaUpdate::Bind {
            owner: Some(owner.to_owned()),
        };
        let replace = |generation| RemoteMediaUpdate::Replace {
            generation,
            media: vec![paired_fixture_item("adult", None, "poster:adult", None)],
        };
        assert_eq!(mgr.update_renderer_media(replace(0)).await, None);
        let adult = mgr.update_renderer_media(bind("adult")).await.unwrap();
        assert_eq!(mgr.update_renderer_media(replace(adult)).await, Some(adult));
        let refresh = mgr.update_renderer_media(bind("adult")).await.unwrap();
        assert_ne!(adult, refresh);
        assert_eq!(mgr.get_media().await[0].id, "adult");
        let artwork = mgr.inner.lock().await.artwork_publication.clone();

        // No replacement arrives for the child: the provider is unreadable.
        let child = mgr.update_renderer_media(bind("child")).await.unwrap();
        assert!(mgr.get_media().await.is_empty());
        assert!(!Arc::ptr_eq(
            &artwork,
            &mgr.inner.lock().await.artwork_publication
        ));
        assert_eq!(mgr.update_renderer_media(replace(refresh)).await, None);
        let back = mgr.update_renderer_media(bind("adult")).await.unwrap();
        assert_eq!(mgr.update_renderer_media(replace(adult)).await, None);
        assert_eq!(mgr.update_renderer_media(replace(child)).await, None);
        assert!(mgr.get_media().await.is_empty());
        assert_eq!(mgr.update_renderer_media(replace(back)).await, Some(back));
        let retire = RemoteMediaUpdate::Bind { owner: None };
        assert_eq!(mgr.update_renderer_media(retire).await, Some(0));
        assert_eq!(mgr.update_renderer_media(replace(0)).await, None);
        assert_eq!(mgr.update_renderer_media(replace(back)).await, None);
        assert!(mgr.get_media().await.is_empty());
    }

    #[tokio::test]
    async fn paired_artwork_requires_current_publication_or_contained_local_registration() {
        let mgr = paired_fixture_manager();
        mgr.artwork_store
            .write_cached("poster:current", PAIRED_ART_PNG);
        mgr.artwork_store
            .write_cached("poster:unpublished", PAIRED_ART_PNG);
        assert!(mgr.read_paired_artwork("poster:current").await.is_none()); // cold publication
        mgr.update_media(vec![paired_fixture_item(
            "one",
            None,
            "poster:current",
            None,
        )])
        .await;
        let (art, admission) = mgr.read_paired_artwork("poster:current").await.unwrap();
        assert_eq!(art.bytes, PAIRED_ART_PNG);
        assert!(mgr.paired_artwork_current(&admission).await);
        let caps = [DeviceCapability::MediaBrowse];
        assert_eq!(
            mgr.paired_artwork_reply_admission(None, &caps, Some(&admission))
                .await,
            None
        );
        {
            let mut state = mgr.inner.lock().await;
            state.trusted_devices.push(TrustedDevice {
                id: "authored-device".to_owned(),
                name: "Fixture".to_owned(),
                device_type: DeviceType::DesktopClient,
                capabilities: caps.to_vec(),
                auth_token: "authored-token".to_owned(),
                paired_at: 0,
                last_seen_at: 0,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        }
        let token = Some("authored-token");
        assert_eq!(
            mgr.paired_artwork_reply_admission(token, &caps, Some(&admission))
                .await,
            Some(true)
        );
        assert_eq!(
            mgr.paired_artwork_reply_admission(token, &caps, None).await,
            Some(false)
        );
        assert_eq!(
            mgr.paired_artwork_reply_admission(
                token,
                &[DeviceCapability::ClientSync],
                Some(&admission)
            )
            .await,
            None
        );
        mgr.inner.lock().await.trusted_devices[0].revoked = true;
        assert_eq!(
            mgr.paired_artwork_reply_admission(token, &caps, Some(&admission))
                .await,
            None
        );
        mgr.inner.lock().await.trusted_devices[0].revoked = false;
        assert!(mgr
            .read_paired_artwork("poster:unpublished")
            .await
            .is_none());
        mgr.update_media(Vec::new()).await;
        assert!(!mgr.paired_artwork_current(&admission).await);
        assert_eq!(
            mgr.paired_artwork_reply_admission(token, &caps, Some(&admission))
                .await,
            Some(false)
        );
        assert!(mgr.read_paired_artwork("poster:current").await.is_none());

        let folder = PairedArtTempDir::new();
        let roots = folder.path().join("authorized");
        fs::create_dir(&roots).unwrap();
        let image = roots.join("poster.png");
        let outside = folder.path().join("outside.png");
        fs::write(&image, PAIRED_ART_PNG).unwrap();
        fs::write(&outside, PAIRED_ART_PNG).unwrap();
        mgr.update_local_media_paths(
            vec![roots.clone()],
            HashMap::new(),
            HashMap::from([
                ("local:one".to_owned(), image),
                ("local:outside".to_owned(), outside),
            ]),
        )
        .await;
        let (local, receipt) = mgr.read_paired_artwork("local:one").await.unwrap();
        assert_eq!(local.bytes, PAIRED_ART_PNG);
        assert!(mgr.paired_artwork_current(&receipt).await);
        assert!(mgr.read_paired_artwork("local:outside").await.is_none());
        mgr.artwork_store.write_cached("local:one", PAIRED_ART_PNG);
        mgr.update_local_media_paths(vec![roots], HashMap::new(), HashMap::new())
            .await;
        mgr.update_media(vec![paired_fixture_item("one", None, "local:one", None)])
            .await;
        assert!(!mgr.paired_artwork_current(&receipt).await);
        assert!(mgr.read_paired_artwork("local:one").await.is_none());
        // A generic-looking key from an Xtream publication is NOT generic.
        mgr.update_media(vec![paired_fixture_item(
            "xt-owner:25",
            Some("xt-owner"),
            "poster:current",
            None,
        )])
        .await;
        assert!(mgr.read_paired_artwork("poster:current").await.is_none());
    }

    #[tokio::test]
    async fn paired_proxy_requires_current_enabled_owner_publication_and_exact_role() {
        let folder = PairedArtTempDir::new();
        let store = crate::sources::Store::new(Some(folder.path().to_path_buf()));
        let provider = crate::xtream::Providers::new(Some(folder.path().to_path_buf()))
            .with_source_authority(store.xtream_authority());
        let source = "xt-paired-owner";
        let (_, old) = crate::xtream::tests::paired_playback_fixture(
            &provider,
            &store,
            source,
            "authored-old-secret",
        );
        let mgr = paired_fixture_manager().with_xtream_providers(provider.clone());
        let caller = TrustedDevice {
            id: "fixture-device".into(),
            name: "Fixture".into(),
            device_type: DeviceType::DesktopClient,
            capabilities: vec![DeviceCapability::ClientSync],
            auth_token: "fixture-pair".into(),
            paired_at: 0,
            last_seen_at: 0,
            ip_address: None,
            user_agent: None,
            revoked: false,
        };
        mgr.inner.lock().await.trusted_devices.push(caller.clone());
        let owner = RemoteChannelOwner {
            id: source.into(),
            kind: RemoteChannelOwnerKind::Xtream,
            pending: false,
        };
        let cid = format!("{source}~25");
        let row = |publication: &str| RemoteOwnedChannel {
            owner_id: source.into(),
            member_id: cid.clone(),
            role: RemoteBroadcastRole::Channel,
            channel: RemoteChannelSummary {
                id: cid.clone(),
                name: "Authored Live".into(),
                number: Some(1),
                group: None,
                logo: None,
                current_programme: None,
                stream_url: Some(format!(
                    "xtream://{source}/live/25?publication={publication}"
                )),
            },
        };
        let url =
            |publication: &str| format!("xtream://{source}/live/25?publication={publication}");
        let old_url = url(&old);
        mgr.update_owned_channels(vec![owner.clone()], vec![row(&old)])
            .await
            .unwrap();

        // Run the actual HTTP-handler admission, not a mock resolver. The
        // resulting response/session is opaque and bound to this device.
        let (mut writer, mut reader) = tokio::io::duplex(4096);
        handle_open_proxy_stream(&mut writer, &mgr, &caller, Some(cid.clone()), None, None).await;
        drop(writer);
        let mut response = String::new();
        tokio::io::AsyncReadExt::read_to_string(&mut reader, &mut response)
            .await
            .unwrap();
        assert!(response.starts_with("HTTP/1.1 200 OK"));
        assert!(!response.contains("authored-old-secret") && !response.contains("fixture.example"));
        let json: serde_json::Value =
            serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap();
        let key = json["sessionKey"].as_str().unwrap();
        assert_eq!(
            mgr.stream_proxy.session_owner(key).as_deref(),
            Some(caller.id.as_str())
        );
        assert!(mgr.stream_proxy.close(key, &caller.id));

        let mid = format!("{source}:25");
        let movie_url = format!("xtream://{source}/movie/25?ext=mp4&publication={old}");
        let mut movie = paired_fixture_item(&mid, Some(source), "", None);
        movie.stream_url = Some(movie_url.clone());
        mgr.update_media(vec![movie.clone()]).await;
        assert!(
            open_paired_xtream_stream(&mgr, &caller, None, Some(&mid), &movie_url)
                .await
                .is_ok()
        );
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &movie_url)
                .await
                .is_err()
        );
        movie.kind = "series".to_owned();
        mgr.update_media(vec![movie]).await;
        assert!(
            open_paired_xtream_stream(&mgr, &caller, None, Some(&mid), &movie_url)
                .await
                .is_err()
        );
        let missing_url = format!("xtream://{source}/live/99?publication={old}");
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &missing_url)
                .await
                .is_err()
        );

        let (current_source, current) = crate::xtream::tests::paired_playback_fixture(
            &provider,
            &store,
            source,
            "authored-current-secret",
        );
        assert_ne!(old, current);
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &old_url)
                .await
                .is_err()
        );
        mgr.update_owned_channels(vec![owner.clone()], vec![row(&current)])
            .await
            .unwrap();
        let current_url = url(&current);
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &current_url)
                .await
                .is_ok()
        );
        // A published row can remain while the durable source is disabled.
        let mut disabled = current_source.clone();
        disabled.enabled = false;
        store
            .xtream_row_transaction(source, Some(&current_source), Some(&disabled), || Ok(()))
            .unwrap();
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &current_url)
                .await
                .is_err()
        );
        store
            .xtream_row_transaction(source, Some(&disabled), Some(&current_source), || Ok(()))
            .unwrap();
        let mut pending = owner.clone();
        pending.pending = true;
        mgr.update_owned_channels(vec![pending], vec![])
            .await
            .unwrap();
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &current_url)
                .await
                .is_err()
        );
        mgr.update_owned_channels(vec![owner.clone()], vec![row(&current)])
            .await
            .unwrap();
        mgr.inner.lock().await.trusted_devices[0].revoked = true;
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &current_url)
                .await
                .is_err()
        );
        mgr.inner.lock().await.trusted_devices[0].revoked = false;
        store
            .xtream_row_transaction(source, Some(&current_source), None, || Ok(()))
            .unwrap();
        assert!(
            open_paired_xtream_stream(&mgr, &caller, Some(&cid), None, &current_url)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn paired_artwork_checks_exact_native_revision_and_retires_stale_receipts() {
        let folder = PairedArtTempDir::new();
        let provider = crate::xtream::Providers::new(Some(folder.path().to_path_buf()));
        let source = "xt-owner";
        crate::xtream::tests::bind_fixture(&provider, source, "first", "Account A").unwrap();
        let catalogue = provider.frontend_catalogue(source, provider.load_cache(source).unwrap());
        let poster = catalogue.movies[0].artwork_key.clone();
        let published = serde_json::to_value(&catalogue).unwrap();
        let wide = published["movies"][0]["backdropArtworkKey"]
            .as_str()
            .unwrap()
            .to_owned();
        let mgr = paired_fixture_manager().with_xtream_providers(provider.clone());
        for key in [&poster, &wide] {
            mgr.artwork_store.write_cached(key, b"GIF89a-legacy-decoy");
            mgr.artwork_store.write_cached(
                &crate::artwork::owned_artwork_cache_key(key),
                PAIRED_ART_PNG,
            );
        }
        mgr.artwork_store
            .write_cached("xt-owner:movie:25", PAIRED_ART_PNG);
        let current = paired_fixture_item("xt-owner:25", Some(source), &poster, Some(&wide));
        mgr.update_media(vec![current.clone()]).await;
        let (art, receipt) = mgr.read_paired_artwork(&poster).await.unwrap();
        assert_eq!(art.bytes, PAIRED_ART_PNG);
        assert!(mgr.paired_artwork_current(&receipt).await);
        assert_eq!(
            mgr.read_paired_artwork(&wide).await.unwrap().0.bytes,
            PAIRED_ART_PNG
        );
        let private_key = crate::artwork::owned_artwork_cache_key(&poster);
        mgr.update_media(vec![paired_fixture_item(
            "generic",
            None,
            &private_key,
            None,
        )])
        .await;
        assert!(mgr.read_paired_artwork(&private_key).await.is_none());
        mgr.update_media(vec![paired_fixture_item(
            "xt-owner:26",
            Some(source),
            &poster,
            Some(&wide),
        )])
        .await;
        assert!(mgr.read_paired_artwork(&poster).await.is_none());
        mgr.update_media(vec![paired_fixture_item(
            "xt-peer:25",
            Some("xt-peer"),
            &poster,
            None,
        )])
        .await;
        assert!(mgr.read_paired_artwork(&poster).await.is_none());
        mgr.update_media(vec![paired_fixture_item(
            "xt-owner:25",
            Some(source),
            &wide,
            Some(&poster),
        )])
        .await;
        assert!(mgr.read_paired_artwork(&poster).await.is_none());
        mgr.update_media(vec![paired_fixture_item(
            "xt-owner:25",
            Some(source),
            "xt-owner:movie:25",
            None,
        )])
        .await;
        assert!(mgr.read_paired_artwork("xt-owner:movie:25").await.is_none());
        mgr.update_media(vec![current.clone()]).await;

        let without_authority = paired_fixture_manager();
        without_authority
            .artwork_store
            .write_cached(&poster, PAIRED_ART_PNG);
        without_authority.update_media(vec![current]).await;
        assert!(without_authority
            .read_paired_artwork(&poster)
            .await
            .is_none());

        let (_, before_reconnect) = mgr.read_paired_artwork(&poster).await.unwrap();
        // Keep stale server publication and old warm cache bytes while changing
        // the actual provider owner. Only the shared native authority retires it.
        crate::xtream::tests::bind_fixture(&provider, source, "second", "Account B").unwrap();
        assert!(!mgr.paired_artwork_current(&before_reconnect).await);
        assert!(mgr.read_paired_artwork(&poster).await.is_none());
        assert!(mgr.read_paired_artwork(&wide).await.is_none());
        let next = provider.frontend_catalogue(source, provider.load_cache(source).unwrap());
        let next_key = next.movies[0].artwork_key.clone();
        assert_ne!(next_key, poster);
        mgr.update_media(vec![paired_fixture_item(
            "xt-owner:25",
            Some(source),
            &next_key,
            None,
        )])
        .await;
        // No warm bytes: a valid admitted key still returns None, never fetches.
        assert!(mgr.read_paired_artwork(&next_key).await.is_none());
        mgr.artwork_store.write_cached(
            &crate::artwork::owned_artwork_cache_key(&next_key),
            PAIRED_ART_PNG,
        );
        let (_, before_disconnect) = mgr.read_paired_artwork(&next_key).await.unwrap();
        provider.disconnect(source).unwrap();
        assert!(!mgr.paired_artwork_current(&before_disconnect).await);
        assert!(mgr.read_paired_artwork(&next_key).await.is_none());
    }

    #[test]
    fn api_rate_limit_map_stays_capped_for_recent_unique_addresses() {
        let now = Instant::now();
        let mut limits = (0..MAX_RATE_LIMIT_ENTRIES)
            .map(|index| (format!("192.0.2.{index}"), (now, 1)))
            .collect();

        assert!(!api_rate_limit_exceeded(&mut limits, "198.51.100.1", now));
        assert_eq!(limits.len(), MAX_RATE_LIMIT_ENTRIES);
        assert!(limits.contains_key("198.51.100.1"));
    }

    #[test]
    fn api_rate_limit_resets_after_its_window() {
        let now = Instant::now();
        let mut limits = HashMap::new();
        for _ in 0..API_RATE_LIMIT_MAX_REQUESTS {
            assert!(!api_rate_limit_exceeded(&mut limits, "192.0.2.1", now));
        }
        assert!(api_rate_limit_exceeded(&mut limits, "192.0.2.1", now));
        assert!(!api_rate_limit_exceeded(
            &mut limits,
            "192.0.2.1",
            now + Duration::from_secs(API_RATE_LIMIT_WINDOW_SECS)
        ));
    }

    #[tokio::test]
    async fn stores_and_returns_server_update_status_and_web_remote_hook() {
        let mgr = RemoteServerManager::new(None);
        assert!(mgr.get_update_status().await.is_none());

        let result = crate::updater::UpdateCheckResult {
            status: "available".into(),
            current_version: env!("CARGO_PKG_VERSION").into(),
            latest_version: Some("0.6.3".into()),
            release_date: Some("2026-12-05T00:00:00Z".into()),
            release_notes: Some("Maintenance release".into()),
            download_url: None,
            has_signature: true,
            platform_key: "linux-x86_64".into(),
            platform_supported: true,
            error: None,
            manifest_url: None,
            asset_size_bytes: None,
            release_url: Some(
                "https://github.com/millsydotdev/KinoraTV/releases/tag/v0.6.3".into(),
            ),
            cached: Some(false),
            build_commit: None,
            same_version_refresh: None,
            install_kind: Some("linux-binary".into()),
            can_self_install: Some(false),
            install_hint: None,
            current_build_commit: None,
        };
        let (tx, mut rx) = mpsc::channel(4);
        mgr.inner
            .lock()
            .await
            .sse_senders
            .push((1, "test-client".into(), tx));
        mgr.set_update_status(&result).await;
        let stored = mgr.get_update_status().await.unwrap();
        assert_eq!(stored.status, "available");
        assert_eq!(stored.latest_version.as_deref(), Some("0.6.3"));
        let sse_event = rx.try_recv().expect("expected SSE update_status event");
        assert!(sse_event.contains("\"type\":\"update_status\""));
        assert!(sse_event.contains("0.6.3"));
        assert!(get_embedded_remote_html().contains("checkServerUpdateStatus"));
        assert!(get_embedded_remote_html().contains("triggerServerUpdateCheck"));
        assert!(get_embedded_remote_html().contains("updateBanner"));
    }

    #[tokio::test]
    async fn failed_revocation_persistence_keeps_the_device_blocked_and_reports_failure() {
        let blocker =
            std::env::temp_dir().join(format!("kinora-device-blocker-{}", now_unix_secs()));
        fs::write(&blocker, b"file blocks directory creation").unwrap();
        let manager = RemoteServerManager::new(None);
        let pin = manager.inner.lock().await.pairing_pin.clone();
        let device = handle_pair_request(
            &manager,
            &format!(r#"{{"pin":"{pin}","deviceName":"Phone","deviceType":"phone"}}"#),
            "192.168.1.12".to_string(),
            None,
        )
        .await
        .unwrap();
        manager.inner.lock().await.data_dir = Some(blocker.join("not-a-directory"));

        assert!(manager.revoke_device(&device.device_id).await.is_err());
        assert!(!manager.is_device_active(&device.device_id).await);
        let _ = fs::remove_file(blocker);
    }

    #[tokio::test]
    async fn cast_dispatch_rechecks_current_owner_after_initial_token_snapshot() {
        let manager = RemoteServerManager::new(None);
        let pin = manager.inner.lock().await.pairing_pin.clone();
        let paired = handle_pair_request(
            &manager,
            &format!(r#"{{"pin":"{pin}","deviceName":"Scope fixture","deviceType":"tablet"}}"#),
            "192.0.2.203".to_string(),
            None,
        )
        .await
        .unwrap();
        let snapshot = get_device_by_token(&manager, Some(&paired.token))
            .await
            .unwrap();
        assert!(snapshot.capabilities.contains(&DeviceCapability::MediaCast));
        let mut state = manager.inner.lock().await;
        assert!(current_cast_dispatch_owner(
            &state.trusted_devices,
            &snapshot.id,
            Some(&paired.token),
            &[DeviceCapability::MediaCast]
        )
        .is_ok());
        let alias = remote_command_capabilities("cast_media").unwrap();
        assert!(current_cast_dispatch_owner(
            &state.trusted_devices,
            &snapshot.id,
            Some(&paired.token),
            alias
        )
        .is_ok());
        state
            .trusted_devices
            .iter_mut()
            .find(|device| device.id == snapshot.id)
            .unwrap()
            .capabilities
            .retain(|scope| scope != &DeviceCapability::PlaybackControl);
        assert_eq!(
            current_cast_dispatch_owner(
                &state.trusted_devices,
                &snapshot.id,
                Some(&paired.token),
                alias
            )
            .unwrap_err(),
            CastDispatchRefusal::MissingCapability
        );
        assert!(current_cast_dispatch_owner(
            &state.trusted_devices,
            &snapshot.id,
            Some(&paired.token),
            &[DeviceCapability::MediaCast]
        )
        .is_ok());
        state
            .trusted_devices
            .iter_mut()
            .find(|device| device.id == snapshot.id)
            .unwrap()
            .capabilities
            .retain(|scope| scope != &DeviceCapability::MediaCast);
        assert_eq!(
            current_cast_dispatch_owner(
                &state.trusted_devices,
                &snapshot.id,
                Some(&paired.token),
                &[DeviceCapability::MediaCast]
            )
            .unwrap_err(),
            CastDispatchRefusal::MissingCapability
        );
        state
            .trusted_devices
            .iter_mut()
            .find(|device| device.id == snapshot.id)
            .unwrap()
            .revoked = true;
        assert_eq!(
            current_cast_dispatch_owner(
                &state.trusted_devices,
                &snapshot.id,
                Some(&paired.token),
                &[DeviceCapability::MediaCast]
            )
            .unwrap_err(),
            CastDispatchRefusal::Unauthorized
        );
        assert!(snapshot.capabilities.contains(&DeviceCapability::MediaCast));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn device_command_fence_orders_in_flight_dispatch_before_revoke_and_rechecks_waiters() {
        let manager = RemoteServerManager::new(None);
        let pin = manager.inner.lock().await.pairing_pin.clone();
        let paired = handle_pair_request(
            &manager,
            &format!(r#"{{"pin":"{pin}","deviceName":"Fence fixture","deviceType":"aiagent"}}"#),
            "192.0.2.205".to_string(),
            None,
        )
        .await
        .unwrap();
        let required = [DeviceCapability::AiAgent, DeviceCapability::RemoteControl];
        let snapshot = get_device_by_token(&manager, Some(&paired.token))
            .await
            .expect("paired command owner");
        let opened_stream = manager
            .stream_proxy
            .open(&snapshot.id, "https://example.com/fence-fixture.m3u8")
            .expect("synthetic stream session");
        let stream_guard = manager
            .admit_stream_segment(&snapshot.id, &opened_stream.session_key)
            .await
            .unwrap();
        drop(stream_guard);

        // This guard models an admitted request which is across its action
        // boundary. Revocation must wait for it to finish before marking it.
        let (in_flight, admitted) = manager
            .admit_device_command(&snapshot.id, Some(&paired.token), &required)
            .await
            .unwrap();
        assert_eq!(admitted.id, snapshot.id);
        let (parallel_in_flight, parallel_owner) = manager
            .admit_device_command(&snapshot.id, Some(&paired.token), &required)
            .await
            .unwrap();
        assert_eq!(parallel_owner.id, snapshot.id);

        let revoke_manager = manager.clone();
        let revoke_id = snapshot.id.clone();
        let (revoke_queued_tx, revoke_queued_rx) = oneshot::channel();
        let revoke = tokio::spawn(async move {
            use std::future::Future;
            use std::task::Poll;
            let mut operation = Box::pin(revoke_manager.revoke_device(&revoke_id));
            let mut queued_signal = Some(revoke_queued_tx);
            std::future::poll_fn(move |context| match operation.as_mut().poll(context) {
                Poll::Pending => {
                    if let Some(signal) = queued_signal.take() {
                        let _ = signal.send(());
                    }
                    Poll::Pending
                }
                Poll::Ready(result) => Poll::Ready(result),
            })
            .await
        });
        tokio::time::timeout(Duration::from_secs(1), revoke_queued_rx)
            .await
            .expect("revoke reached the queued write lease")
            .unwrap();
        assert!(!revoke.is_finished(), "revoke crossed an admitted command");
        {
            let state = manager.inner.lock().await;
            assert!(
                !state
                    .trusted_devices
                    .iter()
                    .find(|device| device.id == snapshot.id)
                    .unwrap()
                    .revoked,
                "the final revoked bit is committed only after admitted commands drain"
            );
            assert!(
                state.revoking_devices.contains(&snapshot.id),
                "new admissions are closed while existing commands finish"
            );
        }
        assert_eq!(manager.stream_proxy.session_owner(&opened_stream.session_key).as_deref(), Some(snapshot.id.as_str()),
            "proxy cleanup waits for admitted device work instead of invalidating the session early");

        // This request carries a token captured before revocation, but starts
        // after the revoking marker is visible. It must be rejected before it
        // can join the fair read queue behind the pending revoke writer.
        let waiting_manager = manager.clone();
        let waiting_id = snapshot.id.clone();
        let waiting_token = paired.token.clone();
        let waiting = tokio::spawn(async move {
            waiting_manager
                .admit_device_command(&waiting_id, Some(&waiting_token), &required)
                .await
                .map(|(_, owner)| owner.id)
        });
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(1), waiting)
                .await
                .expect("revoking state rejects new admission promptly")
                .unwrap()
                .unwrap_err(),
            CastDispatchRefusal::Unauthorized
        );
        drop(in_flight);
        drop(parallel_in_flight);

        assert!(revoke.await.unwrap().unwrap());
        assert!(
            manager
                .stream_proxy
                .session_owner(&opened_stream.session_key)
                .is_none(),
            "all sessions are retired after the final device fence drains"
        );
        assert_eq!(
            manager
                .admit_stream_segment(&snapshot.id, &opened_stream.session_key)
                .await
                .unwrap_err(),
            CastDispatchRefusal::Unauthorized
        );
        assert!(!manager.is_device_active(&snapshot.id).await);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn device_command_admission_rechecks_revocation_after_queue_wait() {
        use std::future::Future;
        use std::task::{Context, Poll, Waker};

        let manager = RemoteServerManager::new(None);
        let pin = manager.inner.lock().await.pairing_pin.clone();
        let paired = handle_pair_request(
            &manager,
            &format!(r#"{{"pin":"{pin}","deviceName":"Queued admission fixture","deviceType":"aiagent"}}"#),
            "192.0.2.206".to_string(),
            None,
        )
        .await
        .unwrap();
        let required = [DeviceCapability::AiAgent, DeviceCapability::RemoteControl];
        let snapshot = get_device_by_token(&manager, Some(&paired.token))
            .await
            .expect("paired command owner");

        // Hold the write fence so the admission can pass its initial owner
        // preflight, then wait before the authoritative post-lock check.
        let dispatch_lock = manager.device_command_lock(&snapshot.id).await;
        let write_guard = dispatch_lock.write_owned().await;
        let mut admission =
            Box::pin(manager.admit_device_command(&snapshot.id, Some(&paired.token), &required));
        let mut context = Context::from_waker(Waker::noop());
        assert!(
            matches!(admission.as_mut().poll(&mut context), Poll::Pending),
            "valid admission passes preflight and waits on the held write fence"
        );

        manager
            .inner
            .lock()
            .await
            .revoking_devices
            .insert(snapshot.id.clone());
        drop(write_guard);

        let result = tokio::time::timeout(Duration::from_secs(1), admission)
            .await
            .expect("queued admission resumes after the fence is released");
        assert!(matches!(result, Err(CastDispatchRefusal::Unauthorized)));
    }

    #[tokio::test]
    async fn agent_route_only_dispatches_supported_renderer_commands() {
        let manager = RemoteServerManager::new(None);
        let pin = manager.inner.lock().await.pairing_pin.clone();
        let paired = handle_pair_request(
            &manager,
            &format!(r#"{{"pin":"{pin}","deviceName":"Agent fixture","deviceType":"aiagent"}}"#),
            "192.0.2.203".to_string(),
            None,
        )
        .await
        .unwrap();
        let deliveries = Arc::new(std::sync::Mutex::new(Vec::<RemoteCommandEvent>::new()));
        let received = deliveries.clone();
        let callback = Arc::new(move |event| received.lock().unwrap().push(event));
        let cases = [
            ("action", "playback", false),
            ("command", " private-fixture-text ", false),
            ("action", "handoff", false),
            ("action", "tune", true),
            ("command", "Navigate", true),
        ];
        let payload = serde_json::json!({"channelId": "fixture", "destination": "/guide"});
        let mut replies = Vec::new();
        for (key, action, _) in cases {
            let body = serde_json::json!({(key): action, "payload": payload}).to_string();
            let request = format!(
                "POST /api/agent/command HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{body}",
                paired.token,
                body.len()
            );
            let (mut client, server) = tokio::io::duplex(4096);
            let task = tokio::spawn(handle_connection(
                server,
                "192.0.2.203:5000".parse().unwrap(),
                None,
                manager.clone(),
                callback.clone(),
            ));
            client.write_all(request.as_bytes()).await.unwrap();
            let mut response = String::new();
            client.read_to_string(&mut response).await.unwrap();
            task.await.unwrap();
            let (headers, body) = response.split_once("\r\n\r\n").unwrap();
            let status = headers.split_whitespace().nth(1).unwrap().to_string();
            replies.push((
                status,
                serde_json::from_str::<serde_json::Value>(body).unwrap(),
            ));
        }
        assert_eq!(
            replies.iter().map(|r| r.0.as_str()).collect::<Vec<_>>(),
            ["400", "400", "400", "200", "200"]
        );
        let audit = manager.get_audit_log().await;
        let entries = &audit[audit.len() - cases.len()..];
        let events = deliveries.lock().unwrap();
        let mut dispatched = events.iter();
        for (((_, action, supported), (_, reply)), entry) in
            cases.into_iter().zip(replies).zip(entries)
        {
            let action = action.trim().to_ascii_lowercase();
            assert_eq!(
                entry.action,
                if supported {
                    action.as_str()
                } else {
                    "unsupported_agent_action"
                }
            );
            assert_eq!(entry.device_id, paired.device_id);
            assert_eq!(reply["ok"], supported);
            if supported {
                assert_eq!(reply["dispatched"], true);
                assert_eq!(entry.status, "dispatched");
                assert!(!entry.details.contains("fixture"));
                let event = dispatched.next().unwrap();
                assert_eq!(event.command, format!("agent_{action}"));
                assert_eq!(event.payload, payload);
                assert_eq!(event.client_id.as_deref(), Some(paired.device_id.as_str()));
            } else {
                assert_eq!(reply["error"], "Unsupported agent action");
                assert!(reply.get("dispatched").is_none());
                assert_eq!(entry.status, "rejected");
                assert!(!entry.action.contains("private-fixture-text"));
            }
        }
        assert!(dispatched.next().is_none());
    }

    #[tokio::test]
    async fn agent_route_rejects_commands_without_their_specific_capability() {
        let cases = [
            ("search", DeviceCapability::MediaBrowse),
            ("query_epg", DeviceCapability::MediaBrowse),
            ("search-navigate", DeviceCapability::RemoteControl),
            ("tune", DeviceCapability::PlaybackControl),
            ("tune", DeviceCapability::RemoteControl),
            ("navigate", DeviceCapability::RemoteControl),
        ];

        for (action, missing_capability) in cases {
            let (action, payload) = match action {
                "search-navigate" => ("search", serde_json::json!({"navigate": true})),
                _ => (action, serde_json::json!({"channelId": "fixture"})),
            };
            let manager = RemoteServerManager::new(None);
            let pin = manager.inner.lock().await.pairing_pin.clone();
            let paired = handle_pair_request(
                &manager,
                &format!(r#"{{"pin":"{pin}","deviceName":"Scoped agent fixture","deviceType":"aiagent"}}"#),
                "192.0.2.204".to_string(),
                None,
            )
            .await
            .unwrap();
            manager
                .inner
                .lock()
                .await
                .trusted_devices
                .iter_mut()
                .find(|device| device.id == paired.device_id)
                .unwrap()
                .capabilities
                .retain(|capability| capability != &missing_capability);

            let deliveries = Arc::new(std::sync::Mutex::new(Vec::<RemoteCommandEvent>::new()));
            let received = deliveries.clone();
            let callback = Arc::new(move |event| received.lock().unwrap().push(event));
            let body = serde_json::json!({"action": action, "payload": payload}).to_string();
            let request = format!(
                "POST /api/agent/command HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{body}",
                paired.token,
                body.len()
            );
            let (mut client, server) = tokio::io::duplex(4096);
            let task = tokio::spawn(handle_connection(
                server,
                "192.0.2.204:5000".parse().unwrap(),
                None,
                manager.clone(),
                callback,
            ));
            client.write_all(request.as_bytes()).await.unwrap();
            let mut response = String::new();
            client.read_to_string(&mut response).await.unwrap();
            task.await.unwrap();

            let (headers, body) = response.split_once("\r\n\r\n").unwrap();
            assert_eq!(headers.split_whitespace().nth(1), Some("403"), "{action}");
            let reply: serde_json::Value = serde_json::from_str(body).unwrap();
            assert_eq!(reply["error"], "Agent command capability is not authorized");
            assert!(
                deliveries.lock().unwrap().is_empty(),
                "{action} was dispatched"
            );
            let audit = manager.get_audit_log().await;
            assert_eq!(audit.last().unwrap().action, action);
            assert_eq!(audit.last().unwrap().status, "rejected");
        }
    }

    #[tokio::test]
    async fn cast_route_requires_media_cast_and_rejects_revoked_device() {
        let manager = RemoteServerManager::new(None);
        let pin = manager.inner.lock().await.pairing_pin.clone();
        let paired = handle_pair_request(
            &manager,
            &format!(
                r#"{{"pin":"{pin}","deviceName":"Receiver scope fixture","deviceType":"tablet"}}"#
            ),
            "192.0.2.203".to_string(),
            None,
        )
        .await
        .unwrap();
        let deliveries = Arc::new(std::sync::Mutex::new(Vec::<RemoteCommandEvent>::new()));
        let received = deliveries.clone();
        let callback = Arc::new(move |event| received.lock().unwrap().push(event));
        let body = r#"{"title":"Authored dispatch fixture"}"#;
        for (capabilities, expected, dispatched) in [
            (vec![DeviceCapability::PlaybackControl], 403, false),
            (vec![DeviceCapability::RemoteControl], 403, false),
            (
                vec![
                    DeviceCapability::PlaybackControl,
                    DeviceCapability::RemoteControl,
                ],
                403,
                false,
            ),
            (vec![DeviceCapability::MediaCast], 200, true),
            (
                vec![DeviceCapability::MediaCast, DeviceCapability::RemoteControl],
                200,
                true,
            ),
        ] {
            {
                let mut state = manager.inner.lock().await;
                state
                    .trusted_devices
                    .iter_mut()
                    .find(|device| device.id == paired.device_id)
                    .unwrap()
                    .capabilities = capabilities;
            }
            let before = deliveries.lock().unwrap().len();
            let request = format!(
                "POST /api/cast HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{body}",
                paired.token,
                body.len()
            );
            let (mut client, server) = tokio::io::duplex(4096);
            let task = tokio::spawn(handle_connection(
                server,
                "192.0.2.203:5000".parse().unwrap(),
                None,
                manager.clone(),
                callback.clone(),
            ));
            client.write_all(request.as_bytes()).await.unwrap();
            let mut response = String::new();
            client.read_to_string(&mut response).await.unwrap();
            task.await.unwrap();
            assert!(response.starts_with(&format!("HTTP/1.1 {expected} ")));
            let events = deliveries.lock().unwrap();
            assert_eq!(events.len(), before + usize::from(dispatched));
            if dispatched {
                let event = events.last().unwrap();
                assert_eq!(event.command, "cast_media");
                assert_eq!(event.client_id.as_deref(), Some(paired.device_id.as_str()));
                assert_eq!(event.payload["title"], "Authored dispatch fixture");
            }
        }
        let alias_body = r#"{"command":"cast_media","payload":{"title":"Authored alias fixture"}}"#;
        for (capabilities, expected, dispatched) in [
            (vec![DeviceCapability::MediaCast], 403, false),
            (
                vec![
                    DeviceCapability::MediaCast,
                    DeviceCapability::PlaybackControl,
                ],
                403,
                false,
            ),
            (
                vec![DeviceCapability::MediaCast, DeviceCapability::RemoteControl],
                403,
                false,
            ),
            (
                vec![
                    DeviceCapability::PlaybackControl,
                    DeviceCapability::RemoteControl,
                ],
                403,
                false,
            ),
            (
                vec![
                    DeviceCapability::MediaCast,
                    DeviceCapability::PlaybackControl,
                    DeviceCapability::RemoteControl,
                ],
                200,
                true,
            ),
        ] {
            {
                let mut state = manager.inner.lock().await;
                state
                    .trusted_devices
                    .iter_mut()
                    .find(|device| device.id == paired.device_id)
                    .unwrap()
                    .capabilities = capabilities;
            }
            let before = deliveries.lock().unwrap().len();
            let request = format!(
                "POST /api/command HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{alias_body}",
                paired.token,
                alias_body.len(),
            );
            let (mut client, server) = tokio::io::duplex(4096);
            let task = tokio::spawn(handle_connection(
                server,
                "192.0.2.203:5000".parse().unwrap(),
                None,
                manager.clone(),
                callback.clone(),
            ));
            client.write_all(request.as_bytes()).await.unwrap();
            let mut response = String::new();
            client.read_to_string(&mut response).await.unwrap();
            task.await.unwrap();
            assert!(response.starts_with(&format!("HTTP/1.1 {expected} ")));
            let events = deliveries.lock().unwrap();
            assert_eq!(events.len(), before + usize::from(dispatched));
            if dispatched {
                let event = events.last().unwrap();
                assert_eq!(event.command, "cast_media");
                assert_eq!(event.client_id.as_deref(), Some(paired.device_id.as_str()));
                assert_eq!(event.payload["title"], "Authored alias fixture");
            }
        }
        assert!(manager.revoke_device(&paired.device_id).await.unwrap());
        let before = deliveries.lock().unwrap().len();
        let request = format!(
            "POST /api/cast HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{body}",
            paired.token,
            body.len()
        );
        let (mut client, server) = tokio::io::duplex(4096);
        let task = tokio::spawn(handle_connection(
            server,
            "192.0.2.203:5000".parse().unwrap(),
            None,
            manager,
            callback,
        ));
        client.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).await.unwrap();
        task.await.unwrap();
        assert!(response.starts_with("HTTP/1.1 401 "));
        assert_eq!(deliveries.lock().unwrap().len(), before);
    }

    #[test]
    fn remote_command_policy_enforces_capabilities_and_rejects_internal_events() {
        let remote_only = [DeviceCapability::RemoteControl];
        let client_sync = [DeviceCapability::ClientSync];
        let full_remote = [
            DeviceCapability::RemoteControl,
            DeviceCapability::PlaybackControl,
            DeviceCapability::MediaBrowse,
            DeviceCapability::InputText,
            DeviceCapability::MediaCast,
        ];

        assert!(remote_command_capabilities("dpad_up")
            .unwrap()
            .iter()
            .all(|cap| remote_only.contains(cap)));
        assert!(!remote_command_capabilities("play_pause")
            .unwrap()
            .iter()
            .all(|cap| remote_only.contains(cap)));
        assert!(!remote_command_capabilities("sync_library")
            .is_some_and(|required| required.iter().all(|cap| client_sync.contains(cap))));
        assert!(remote_command_capabilities("play_media_item")
            .unwrap()
            .iter()
            .all(|cap| full_remote.contains(cap)));
        assert!(remote_command_capabilities("agent_search").is_none());
        assert!(remote_command_capabilities("unknown").is_none());
    }

    #[test]
    fn remote_tls_certificate_has_a_sha256_fingerprint_and_private_key_file() {
        let dir = std::env::temp_dir().join(format!("kinora-tls-test-{}", now_unix_secs()));
        let (_, fingerprint) = create_tls_acceptor(Some(&dir), "192.168.1.25").unwrap();
        assert_eq!(fingerprint.len(), 95);
        assert!(fingerprint.split(':').all(|byte| byte.len() == 2));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(dir.join("remote-tls"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
            assert_eq!(
                fs::metadata(dir.join("remote-tls/private-key.pem"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn pin_generation_produces_four_digits() {
        let pin = generate_pairing_pin().expect("secure randomness should be available");
        assert_eq!(pin.len(), 4);
        assert!(pin.chars().all(|c| c.is_ascii_digit()));
    }

    #[test]
    fn pairing_pin_generation_propagates_randomness_failure() {
        assert_eq!(
            generate_pairing_pin_with(|_| Err("unavailable")),
            Err("unavailable")
        );
    }

    #[test]
    fn embedded_remote_html_includes_guide_media_and_seek_controls() {
        let html = get_embedded_remote_html();
        assert!(html.contains(r#"id="seekSlider""#));
        assert!(html.contains(r#"id="tabGuideBtn""#));
        assert!(html.contains(r#"id="viewGuide""#));
        assert!(html.contains(r#"id="viewMedia""#));
        assert!(html.contains("fetchGuide()"));
        assert!(html.contains("play_media_item"));
        assert!(!html.contains(r#"onclick="tuneToChannel("#));
        // Brand identity: Kinora obsidian + crimson, zero generic AI indigo/purple
        assert!(html.contains("#E50914"));
        assert!(html.contains("#050507"));
        assert!(html.contains("kp-stem"));
        assert!(!html.contains("#6366f1"));
        assert!(!html.contains("user-scalable=no"));
    }

    #[test]
    fn playback_state_deserializes_with_is_live_default() {
        let raw = r#"{"title":"BBC One","subtitle":null,"isPlaying":true,"volume":0.8,"isMuted":false,"durationSec":0,"positionSec":12,"channelName":"BBC One","channelNumber":101}"#;
        let parsed: RemotePlaybackState = serde_json::from_str(raw).unwrap();
        assert!(!parsed.is_live);
        assert_eq!(parsed.title, "BBC One");

        let live_raw = r#"{"title":"BBC One","subtitle":null,"isPlaying":true,"volume":0.8,"isMuted":false,"durationSec":3600,"positionSec":12,"isLive":true,"channelName":"BBC One","channelNumber":101}"#;
        let parsed_live: RemotePlaybackState = serde_json::from_str(live_raw).unwrap();
        assert!(parsed_live.is_live);
    }

    #[test]
    fn auth_token_generation_produces_32_hex_chars() {
        let tok = generate_auth_token().expect("secure randomness should be available");
        assert_eq!(tok.len(), 32);
        assert!(tok.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn auth_token_generation_propagates_randomness_failure() {
        assert_eq!(
            generate_auth_token_with(|_| Err("unavailable")),
            Err("unavailable")
        );
    }

    #[test]
    fn device_id_generation_propagates_randomness_failure() {
        assert_eq!(
            generate_device_id_with(|_| Err("unavailable")),
            Err("unavailable")
        );
    }

    #[tokio::test]
    async fn remote_server_refuses_to_start_without_a_pairing_pin() {
        let manager = RemoteServerManager::new(None);
        manager.inner.lock().await.pairing_pin.clear();
        assert!(manager.start(Some(0), None, |_| {}).await.is_err());
        assert!(!manager.inner.lock().await.running);
    }

    #[tokio::test]
    async fn remote_server_refuses_port_zero() {
        let manager = RemoteServerManager::new(None);
        let result = manager
            .start(Some(0), Some("4829".to_string()), |_| {})
            .await;
        manager.stop().await;
        assert!(result.is_err());
        assert_eq!(manager.get_status().await.port, DEFAULT_REMOTE_PORT);
    }

    #[tokio::test]
    async fn remote_server_bounds_idle_connections_and_closes_them_on_stop() {
        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);
        let manager = RemoteServerManager::new(None);
        manager
            .start(Some(port), Some("4829".to_string()), |_| {})
            .await
            .unwrap();

        let mut idle = Vec::new();
        for _ in 0..MAX_ACTIVE_CONNECTIONS {
            idle.push(
                tokio::net::TcpStream::connect(("127.0.0.1", port))
                    .await
                    .unwrap(),
            );
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        let mut overflow = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        let mut byte = [0_u8; 1];
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(1), overflow.read(&mut byte))
                .await
                .expect("excess connection should be dropped promptly")
                .unwrap(),
            0
        );

        tokio::time::timeout(Duration::from_secs(1), manager.stop())
            .await
            .expect("server shutdown should cancel idle connections");
        for stream in &mut idle {
            assert_eq!(
                tokio::time::timeout(Duration::from_secs(1), stream.read(&mut byte))
                    .await
                    .expect("connection should close after server shutdown")
                    .unwrap(),
                0
            );
        }
    }

    #[tokio::test]
    async fn remote_server_can_restart_while_stop_is_finishing() {
        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);

        let manager = RemoteServerManager::new(None);
        manager
            .start(Some(port), Some("4829".to_string()), |_| {})
            .await
            .unwrap();

        let ((), restarted) =
            tokio::join!(manager.stop(), manager.start(Some(port), None, |_| {}),);
        assert!(restarted.is_ok(), "restart failed: {restarted:?}");
        assert!(manager.get_status().await.running);
        manager.stop().await;
    }

    #[test]
    fn local_ip_detection_returns_valid_ip() {
        let ip = detect_local_ip();
        assert!(!ip.is_empty());
        assert!(ip.parse::<IpAddr>().is_ok());
    }

    #[tokio::test]
    async fn manager_initial_status_and_lifecycle() {
        let mgr = RemoteServerManager::new(None);
        let status = mgr.get_status().await;
        assert!(!status.running);
        assert_eq!(status.port, DEFAULT_REMOTE_PORT);
        assert_eq!(status.pairing_pin.len(), 4);
        assert_eq!(status.mode, PlatformMode::Standalone);

        let test_state = RemotePlaybackState {
            title: "Planet Earth".to_string(),
            subtitle: Some("Episode 1".to_string()),
            is_playing: true,
            volume: 0.9,
            is_muted: false,
            duration_sec: 3600.0,
            position_sec: 120.0,
            is_live: false,
            channel_name: Some("BBC One".to_string()),
            channel_number: Some(101),
        };

        mgr.update_playback_state(test_state).await;
        let inner = mgr.inner.lock().await;
        assert_eq!(inner.playback_state.title, "Planet Earth");
        assert_eq!(inner.playback_state.channel_number, Some(101));
    }

    #[tokio::test]
    async fn pairing_logic_enforces_pin_and_creates_trusted_device() {
        let mgr = RemoteServerManager::new(None);
        let pin = {
            let state = mgr.inner.lock().await;
            state.pairing_pin.clone()
        };

        // Correct PIN with client metadata
        let good_res = handle_pair_request(
            &mgr,
            &format!(r#"{{"pin":"{pin}","deviceName":"Test Phone","deviceType":"phone"}}"#),
            "192.168.1.10".to_string(),
            Some("Mozilla/5.0".to_string()),
        )
        .await;
        assert!(good_res.is_ok());
        let pair_resp = good_res.unwrap();
        assert_eq!(pair_resp.token.len(), 32);
        assert_eq!(pair_resp.device_name, "Test Phone");
        assert!(pair_resp
            .capabilities
            .contains(&DeviceCapability::RemoteControl));

        // Verify trusted device was added
        let devices = mgr.get_trusted_devices().await;
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].name, "Test Phone");
        assert_eq!(devices[0].device_type, DeviceType::Phone);
        assert!(!devices[0].revoked);
        let public_devices = serde_json::to_string(&devices).unwrap();
        assert!(!public_devices.contains("authToken"));
        assert!(!public_devices.contains(&pair_resp.token));

        // Incorrect PIN
        let bad_res =
            handle_pair_request(&mgr, r#"{"pin":"0000"}"#, "192.168.1.10".to_string(), None).await;
        assert!(bad_res.is_err());
    }

    #[tokio::test]
    async fn pairing_lockout_is_scoped_to_the_failing_peer() {
        let mgr = RemoteServerManager::new(None);
        for _ in 0..MAX_FAILED_ATTEMPTS {
            assert!(handle_pair_request(
                &mgr,
                r#"{"pin":"0000"}"#,
                "192.168.1.10".to_string(),
                None,
            )
            .await
            .is_err());
        }
        let pin = mgr.inner.lock().await.pairing_pin.clone();
        assert!(handle_pair_request(
            &mgr,
            &format!(r#"{{"pin":"{pin}"}}"#),
            "192.168.1.11".to_string(),
            None,
        )
        .await
        .is_ok());
        assert!(matches!(handle_pair_request(
            &mgr,
            &format!(r#"{{"pin":"{pin}"}}"#),
            "192.168.1.10".to_string(),
            None,
        )
        .await, Err(message) if message.contains("Too many failed attempts")));
    }

    #[tokio::test]
    async fn sse_queue_is_bounded_and_full_subscribers_are_removed() {
        let mgr = RemoteServerManager::new(None);
        let (tx, mut rx) = mpsc::channel(1);
        mgr.inner
            .lock()
            .await
            .sse_senders
            .push((7, "device-7".into(), tx));
        mgr.update_playback_state(RemotePlaybackState::default())
            .await;
        mgr.update_playback_state(RemotePlaybackState::default())
            .await;
        assert!(rx.try_recv().is_ok());
        assert!(mgr.inner.lock().await.sse_senders.is_empty());
    }

    #[tokio::test]
    async fn sse_disconnect_removes_subscriber() {
        let mgr = RemoteServerManager::new(None);
        let (tx, rx) = mpsc::channel(1);
        mgr.inner
            .lock()
            .await
            .sse_senders
            .push((9, "device-9".into(), tx));
        drop(rx);
        remove_sse_subscriber(&mgr, 9).await;
        assert!(mgr.inner.lock().await.sse_senders.is_empty());
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn client_sync_sse_is_profile_scoped_and_rejects_queued_old_principal() {
        let dir = std::env::temp_dir().join(format!("kinora_client_sse_scope_{}", now_unix_secs()));
        let manager = RemoteServerManager::new(Some(dir.clone()));
        {
            let mut state = manager.inner.lock().await;
            for (id, token) in [("sync-a", "token-a"), ("sync-b", "token-b")] {
                state.trusted_devices.push(TrustedDevice {
                    id: id.into(),
                    name: id.into(),
                    device_type: DeviceType::DesktopClient,
                    capabilities: vec![DeviceCapability::ClientSync],
                    auth_token: token.into(),
                    paired_at: 1,
                    last_seen_at: 1,
                    ip_address: None,
                    user_agent: None,
                    revoked: false,
                });
            }
        }
        manager
            .publish_client_sync_host_profiles_after_owner_snapshot(
                1,
                vec![("profile-a".into(), 1), ("profile-b".into(), 2)],
            )
            .await
            .unwrap();
        let a = manager
            .bind_client_sync_profile_after_owner_approval("sync-a", "profile-a", 1, 1, None)
            .await
            .unwrap();
        let b = manager
            .bind_client_sync_profile_after_owner_approval("sync-b", "profile-b", 2, 1, None)
            .await
            .unwrap();
        let (a_tx, mut a_rx) = mpsc::channel(4);
        let (b_tx, mut b_rx) = mpsc::channel(4);
        {
            let mut state = manager.inner.lock().await;
            state
                .sse_senders
                .extend([(31, "sync-a".into(), a_tx), (32, "sync-b".into(), b_tx)]);
            state.sse_client_sync_principals.insert(31, a.clone());
            state.sse_client_sync_principals.insert(32, b);
        }
        manager
            .broadcast_client_sync_event(
                &a,
                "sync_library",
                serde_json::json!({
                    "favourites": ["movie:a"], "watchlist": []
                }),
            )
            .await;
        let queued = a_rx.try_recv().unwrap();
        assert!(queued.contains("movie:a"));
        assert!(b_rx.try_recv().is_err());

        manager
            .broadcast_client_sync_event(
                &a,
                "sync_library",
                serde_json::json!({
                    "favourites": ["queued-before-rebind"], "watchlist": []
                }),
            )
            .await;
        assert!(a_rx.try_recv().unwrap().contains("queued-before-rebind"));
        manager
            .broadcast_client_sync_event(
                &a,
                "sync_library",
                serde_json::json!({
                    "favourites": ["queued-old-principal"], "watchlist": []
                }),
            )
            .await;
        let queued_old = a_rx.try_recv().unwrap();
        assert!(queued_old.contains("queued-old-principal"));
        let in_flight_fences = sse_client_sync_delivery_fences(&manager, 31, &queued_old)
            .await
            .unwrap()
            .unwrap();
        let rebind_manager = manager.clone();
        let expected_epoch = a.epoch;
        let mut rebind = tokio::spawn(async move {
            rebind_manager
                .bind_client_sync_profile_after_owner_approval(
                    "sync-a",
                    "profile-b",
                    2,
                    1,
                    Some(expected_epoch),
                )
                .await
        });
        assert!(tokio::time::timeout(Duration::from_millis(20), &mut rebind)
            .await
            .is_err());
        drop(in_flight_fences);
        let next = rebind.await.unwrap().unwrap();
        assert_eq!(a.binding_generation, next.binding_generation);
        assert_eq!(next.profile_id, "profile-b");
        assert!(next.epoch > a.epoch);
        let (subscriber_device, subscriber_token, captured_principal) =
            manager.client_sync_sse_admission(31).await.unwrap();
        assert_eq!(subscriber_device, "sync-a");
        assert_eq!(subscriber_token, "token-a");
        assert!(manager
            .admit_client_sync_event_for_device(
                &subscriber_device,
                Some(&subscriber_token),
                &captured_principal
            )
            .await
            .is_err());
        assert!(sse_client_sync_delivery_fences(&manager, 31, &queued_old)
            .await
            .is_err());
        manager
            .broadcast_client_sync_event(
                &a,
                "sync_library",
                serde_json::json!({
                    "favourites": ["stale-profile-event"], "watchlist": []
                }),
            )
            .await;
        assert!(a_rx.try_recv().is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn sse_outer_timeout_cancellation_retires_registration() {
        let mgr = RemoteServerManager::new(None);
        insert_sse_test_device(&mgr, "sse-timeout", "timeout-token").await;
        let (server, mut client) = tokio::io::duplex(2048);
        let timeout_mgr = mgr.clone();
        let task = tokio::spawn(async move {
            tokio::time::timeout(
                Duration::from_millis(200),
                handle_connection(
                    server,
                    "127.0.0.1:43210".parse().unwrap(),
                    None,
                    timeout_mgr,
                    Arc::new(|_| {}),
                ),
            )
            .await
        });
        client
            .write_all(b"GET /api/events?token=timeout-token HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        wait_for_sse_count(&mgr, 1).await;
        assert!(task.await.unwrap().is_err());
        wait_for_sse_count(&mgr, 0).await;
        assert!(mgr.inner.lock().await.sse_controls.is_empty());
    }

    #[tokio::test]
    async fn sse_unknown_revocation_does_not_create_barrier() {
        let mgr = RemoteServerManager::new(None);
        for _ in 0..3 {
            assert!(!mgr.revoke_device("missing-sse-device").await.unwrap());
        }
        assert!(mgr.inner.lock().await.sse_revocations.is_empty());
    }

    #[tokio::test]
    async fn cancelled_revoke_caller_leaves_shared_barrier_for_duplicate_waiter() {
        let mgr = RemoteServerManager::new(None);
        insert_sse_test_device(&mgr, "sse-held-drain", "held-token").await;
        let (sender, _receiver) = mpsc::channel(1);
        let (cancel_tx, cancel_rx) = oneshot::channel();
        let (drained_tx, drained_rx) = oneshot::channel();
        {
            let mut state = mgr.inner.lock().await;
            state
                .sse_senders
                .push((41, "sse-held-drain".into(), sender));
            state.sse_controls.insert(
                41,
                SseControl {
                    cancel: Some(cancel_tx),
                    drained: Some(drained_rx),
                },
            );
        }
        let first_mgr = mgr.clone();
        let first = tokio::spawn(async move { first_mgr.revoke_device("sse-held-drain").await });
        cancel_rx.await.unwrap();
        first.abort();
        assert!(first.await.unwrap_err().is_cancelled());
        let second_mgr = mgr.clone();
        let mut second =
            tokio::spawn(async move { second_mgr.revoke_device("sse-held-drain").await });
        assert!(tokio::time::timeout(Duration::from_millis(20), &mut second)
            .await
            .is_err());
        drained_tx.send(()).unwrap();
        assert!(second.await.unwrap().unwrap());
        for _ in 0..100 {
            if mgr.inner.lock().await.sse_revocations.is_empty() {
                break;
            }
            tokio::task::yield_now().await;
        }
        assert!(mgr.inner.lock().await.sse_revocations.is_empty());
    }

    #[tokio::test]
    async fn duplicate_revocation_cancels_backpressured_write_and_preserves_peer() {
        let mgr = RemoteServerManager::new(None);
        insert_sse_test_device(&mgr, "sse-revoke-a", "token-a").await;
        insert_sse_test_device(&mgr, "sse-revoke-b", "token-b").await;
        let (task_a, mut client_a) = start_sse_test_connection(mgr.clone(), "token-a", 64).await;
        let (task_b, mut client_b) = start_sse_test_connection(mgr.clone(), "token-b", 2048).await;
        wait_for_sse_count(&mgr, 2).await;
        read_sse_handshake(&mut client_b).await;
        let target_sentinel = "revoked-target-private-event";
        {
            let state = mgr.inner.lock().await;
            let sender = state
                .sse_senders
                .iter()
                .find(|(_, owner, _)| owner == "sse-revoke-a")
                .unwrap();
            sender
                .2
                .try_send(format!("data: {target_sentinel}\n\n"))
                .unwrap();
        }
        let first_mgr = mgr.clone();
        let second_mgr = mgr.clone();
        let first = tokio::spawn(async move { first_mgr.revoke_device("sse-revoke-a").await });
        let second = tokio::spawn(async move { second_mgr.revoke_device("sse-revoke-a").await });
        assert!(tokio::time::timeout(Duration::from_secs(1), first)
            .await
            .unwrap()
            .unwrap()
            .unwrap());
        assert!(tokio::time::timeout(Duration::from_secs(1), second)
            .await
            .unwrap()
            .unwrap()
            .unwrap());
        wait_for_sse_count(&mgr, 1).await;
        mgr.update_playback_state(RemotePlaybackState::default())
            .await;
        let state = mgr.inner.lock().await;
        assert_eq!(
            state
                .sse_senders
                .iter()
                .map(|(_, owner, _)| owner.as_str())
                .collect::<Vec<_>>(),
            vec!["sse-revoke-b"]
        );
        assert_eq!(state.sse_controls.len(), 1);
        drop(state);
        task_a.await.unwrap();
        let mut target_bytes = Vec::new();
        tokio::time::timeout(
            Duration::from_secs(1),
            client_a.read_to_end(&mut target_bytes),
        )
        .await
        .unwrap()
        .unwrap();
        assert!(!String::from_utf8_lossy(&target_bytes).contains(target_sentinel));
        let sentinel = "peer-only-after-target-revoke";
        mgr.update_playback_state(RemotePlaybackState {
            title: sentinel.into(),
            ..RemotePlaybackState::default()
        })
        .await;
        let mut peer_bytes = Vec::new();
        let mut chunk = [0u8; 512];
        while !peer_bytes
            .windows(sentinel.len())
            .any(|window| window == sentinel.as_bytes())
        {
            let count = tokio::time::timeout(Duration::from_secs(1), client_b.read(&mut chunk))
                .await
                .unwrap()
                .unwrap();
            assert!(count > 0);
            peer_bytes.extend_from_slice(&chunk[..count]);
        }
        assert!(String::from_utf8_lossy(&peer_bytes).contains(sentinel));
        mgr.revoke_device("sse-revoke-b").await.unwrap();
        task_b.await.unwrap();
        assert!(mgr.inner.lock().await.sse_revocations.is_empty());
    }

    #[tokio::test]
    async fn profile_scoped_sse_revoke_cancels_delivery_before_waiting_for_device_fence() {
        let dir = std::env::temp_dir().join(format!(
            "kinora-sync-sse-revoke-order-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&dir);
        let manager = RemoteServerManager::new(Some(dir.clone()));
        let profiles = vec![ClientSyncHostProfile {
            id: "profile-a".into(),
            created_at: 1,
        }];
        manager
            .bootstrap_client_sync_profile_authority(profiles.clone(), "5729", "5729")
            .await
            .unwrap();
        {
            let mut state = manager.inner.lock().await;
            state.trusted_devices.push(TrustedDevice {
                id: "sync-sse-device".into(),
                name: "Synthetic ClientSync device".into(),
                device_type: DeviceType::DesktopClient,
                capabilities: vec![DeviceCapability::ClientSync],
                auth_token: "sync-sse-token".into(),
                paired_at: 1,
                last_seen_at: 1,
                ip_address: None,
                user_agent: None,
                revoked: false,
            });
        }
        let principal = manager
            .owner_bind_client_sync_device(
                "5729",
                "sync-sse-device",
                "profile-a",
                profiles,
                Some(1),
                None,
            )
            .await
            .unwrap();
        let (sender, _receiver) = mpsc::channel(1);
        let (cancel_tx, cancel_rx) = oneshot::channel();
        let (drained_tx, drained_rx) = oneshot::channel();
        {
            let mut state = manager.inner.lock().await;
            state
                .sse_senders
                .push((71, "sync-sse-device".into(), sender));
            state
                .sse_client_sync_principals
                .insert(71, principal.clone());
            state.sse_controls.insert(
                71,
                SseControl {
                    cancel: Some(cancel_tx),
                    drained: Some(drained_rx),
                },
            );
        }
        let event = "data: {\"type\":\"sync_library\",\"data\":{\"favourites\":[\"fixture\"]}}\n\n";
        let fences = sse_client_sync_delivery_fences(&manager, 71, event)
            .await
            .unwrap()
            .unwrap();
        let cancellation_writer = tokio::spawn(async move {
            cancel_rx.await.unwrap();
            drop(fences);
            drained_tx.send(()).unwrap();
        });

        let revoke_manager = manager.clone();
        let result = tokio::time::timeout(Duration::from_secs(1), async move {
            revoke_manager.revoke_device("sync-sse-device").await
        })
        .await
        .expect("revoke must cancel the SSE writer before waiting on its delivery lease")
        .unwrap();
        assert!(result);
        cancellation_writer.await.unwrap();
        let state = manager.inner.lock().await;
        assert!(
            state
                .trusted_devices
                .iter()
                .find(|device| device.id == "sync-sse-device")
                .unwrap()
                .revoked
        );
        assert!(state.sse_senders.is_empty());
        assert!(state.sse_controls.is_empty());
        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    async fn wait_for_sse_count(mgr: &RemoteServerManager, expected: usize) {
        for _ in 0..100 {
            if mgr.inner.lock().await.sse_senders.len() == expected {
                return;
            }
            tokio::task::yield_now().await;
        }
        assert_eq!(mgr.inner.lock().await.sse_senders.len(), expected);
    }

    async fn start_sse_test_connection(
        mgr: RemoteServerManager,
        token: &'static str,
        capacity: usize,
    ) -> (tokio::task::JoinHandle<()>, tokio::io::DuplexStream) {
        let (server, mut client) = tokio::io::duplex(capacity);
        let task = tokio::spawn(async move {
            handle_connection(
                server,
                "127.0.0.1:43210".parse().unwrap(),
                None,
                mgr,
                Arc::new(|_| {}),
            )
            .await;
        });
        client
            .write_all(
                format!("GET /api/events?token={token} HTTP/1.1\r\nHost: localhost\r\n\r\n")
                    .as_bytes(),
            )
            .await
            .unwrap();
        (task, client)
    }

    async fn read_sse_handshake(stream: &mut tokio::io::DuplexStream) {
        let mut bytes = Vec::new();
        let mut chunk = [0u8; 512];
        loop {
            let count = tokio::time::timeout(Duration::from_secs(1), stream.read(&mut chunk))
                .await
                .unwrap()
                .unwrap();
            assert!(count > 0);
            bytes.extend_from_slice(&chunk[..count]);
            if let Some(header_end) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
                if bytes[header_end + 4..]
                    .windows(2)
                    .any(|window| window == b"\n\n")
                {
                    return;
                }
            }
        }
    }

    async fn insert_sse_test_device(mgr: &RemoteServerManager, id: &str, token: &str) {
        mgr.inner.lock().await.trusted_devices.push(TrustedDevice {
            id: id.into(),
            name: id.into(),
            device_type: DeviceType::Phone,
            capabilities: vec![DeviceCapability::RemoteControl],
            auth_token: token.into(),
            paired_at: 1,
            last_seen_at: 1,
            ip_address: None,
            user_agent: None,
            revoked: false,
        });
    }

    #[tokio::test]
    async fn request_reader_handles_fragmented_headers_and_body() {
        let (mut writer, mut reader) = tokio::io::duplex(128);
        let write_task = tokio::spawn(async move {
            writer
                .write_all(b"POST /api/test HTTP/1.1\r\nContent-")
                .await
                .unwrap();
            tokio::task::yield_now().await;
            writer.write_all(b"Length: 4\r\n\r\nte").await.unwrap();
            tokio::task::yield_now().await;
            writer.write_all(b"st!!").await.unwrap();
        });
        assert_eq!(
            read_http_request(&mut reader).await.unwrap(),
            b"POST /api/test HTTP/1.1\r\nContent-Length: 4\r\n\r\ntest"
        );
        write_task.await.unwrap();
    }

    #[tokio::test]
    async fn request_reader_rejects_chunked_and_oversized_bodies() {
        let (mut writer, mut reader) = tokio::io::duplex(256);
        writer
            .write_all(b"POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n")
            .await
            .unwrap();
        assert_eq!(read_http_request(&mut reader).await.unwrap_err(), 400);

        let (mut writer, mut reader) = tokio::io::duplex(256);
        writer
            .write_all(
                format!(
                    "POST / HTTP/1.1\r\nContent-Length: {}\r\n\r\n",
                    MAX_REQUEST_SIZE
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        assert_eq!(read_http_request(&mut reader).await.unwrap_err(), 413);
    }

    #[tokio::test]
    async fn device_revocation_and_audit_logging() {
        let mgr = RemoteServerManager::new(None);
        let pin = {
            let state = mgr.inner.lock().await;
            state.pairing_pin.clone()
        };

        let pair_resp = handle_pair_request(
            &mgr,
            &format!(r#"{{"pin":"{pin}","deviceName":"Revokable iPad","deviceType":"tablet"}}"#),
            "192.168.1.20".to_string(),
            None,
        )
        .await
        .unwrap();

        // Validate token works
        let is_valid = validate_token(
            &mgr,
            Some(&pair_resp.token),
            &[DeviceCapability::RemoteControl],
        )
        .await;
        assert!(is_valid);

        let (sse_tx, mut sse_rx) = mpsc::channel(1);
        mgr.inner
            .lock()
            .await
            .sse_senders
            .push((1, pair_resp.device_id.clone(), sse_tx));

        // Revoke device
        let revoked = mgr.revoke_device(&pair_resp.device_id).await.unwrap();
        assert!(revoked);
        assert!(mgr.inner.lock().await.sse_senders.is_empty());
        assert!(sse_rx.recv().await.is_none());

        // Token should now be refused
        let is_valid_after = validate_token(
            &mgr,
            Some(&pair_resp.token),
            &[DeviceCapability::RemoteControl],
        )
        .await;
        assert!(!is_valid_after);

        // Audit log should contain Pair and Revoke entries
        let audit = mgr.get_audit_log().await;
        assert!(audit.iter().any(|a| a.action == "PairDevice"));
        assert!(audit.iter().any(|a| a.action == "RevokeDevice"));
    }

    #[tokio::test]
    async fn ai_agent_pairing_and_capability_assignment() {
        let mgr = RemoteServerManager::new(None);
        let pin = {
            let state = mgr.inner.lock().await;
            state.pairing_pin.clone()
        };

        let pair_resp = handle_pair_request(
            &mgr,
            &format!(
                r#"{{"pin":"{pin}","deviceName":"Local Jarvis Agent","deviceType":"aiAgent"}}"#
            ),
            "127.0.0.1".to_string(),
            None,
        )
        .await
        .unwrap();

        assert!(pair_resp.capabilities.contains(&DeviceCapability::AiAgent));
        assert!(pair_resp
            .capabilities
            .contains(&DeviceCapability::MediaBrowse));
    }

    #[tokio::test]
    async fn trusted_devices_file_persistence_roundtrip() {
        let temp_dir = std::env::temp_dir().join(format!("kinora-dev-test-{}", now_unix_secs()));
        let _ = fs::create_dir_all(&temp_dir);

        let mgr = RemoteServerManager::new(Some(temp_dir.clone()));
        let pin = {
            let state = mgr.inner.lock().await;
            state.pairing_pin.clone()
        };

        let pair_resp = handle_pair_request(
            &mgr,
            &format!(
                r#"{{"pin":"{pin}","deviceName":"Living Room Tablet","deviceType":"tablet"}}"#
            ),
            "192.168.1.55".to_string(),
            None,
        )
        .await
        .unwrap();

        // Check device was saved to disk
        let saved_devices = load_trusted_devices_from_disk(&temp_dir);
        assert_eq!(saved_devices.len(), 1);
        assert_eq!(saved_devices[0].id, pair_resp.device_id);
        assert_eq!(saved_devices[0].name, "Living Room Tablet");

        // Create a new manager instance pointing to the same directory
        let mgr2 = RemoteServerManager::new(Some(temp_dir.clone()));
        let devices2 = mgr2.get_trusted_devices().await;
        assert_eq!(devices2.len(), 1);
        assert_eq!(devices2[0].name, "Living Room Tablet");

        // Clean up
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn rename_device_updates_name_and_persists() {
        let temp_dir =
            std::env::temp_dir().join(format!("kinora-dev-rename-test-{}", now_unix_secs()));
        let _ = fs::create_dir_all(&temp_dir);

        let mgr = RemoteServerManager::new(Some(temp_dir.clone()));
        let pin = {
            let state = mgr.inner.lock().await;
            state.pairing_pin.clone()
        };

        let pair_resp = handle_pair_request(
            &mgr,
            &format!(r#"{{"pin":"{pin}","deviceName":"Old Name","deviceType":"phone"}}"#),
            "192.168.1.60".to_string(),
            None,
        )
        .await
        .unwrap();

        let renamed = mgr
            .rename_device(&pair_resp.device_id, "New Friendly Name")
            .await
            .unwrap();
        assert!(renamed);

        let devices = mgr.get_trusted_devices().await;
        assert_eq!(devices[0].name, "New Friendly Name");

        let disk_devices = load_trusted_devices_from_disk(&temp_dir);
        assert_eq!(disk_devices[0].name, "New Friendly Name");

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn platform_mode_transitions() {
        let mgr = RemoteServerManager::new(None);
        let initial_mode = mgr.get_platform_mode().await;
        assert_eq!(initial_mode.mode, PlatformMode::Standalone);
        assert!(!initial_mode.is_server_active);

        let server_mode = mgr.set_platform_mode(PlatformMode::Server, None).await;
        assert_eq!(server_mode.mode, PlatformMode::Server);

        let client_mode = mgr
            .set_platform_mode(
                PlatformMode::Client,
                Some("http://192.168.1.100:5198".to_string()),
            )
            .await;
        assert_eq!(client_mode.mode, PlatformMode::Client);
        assert_eq!(
            client_mode.server_url.as_deref(),
            Some("http://192.168.1.100:5198")
        );
    }

    #[tokio::test]
    async fn remote_channel_summary_cache() {
        let mgr = RemoteServerManager::new(None);
        let channels = vec![
            RemoteChannelSummary {
                id: "ch-1".to_string(),
                name: "BBC One HD".to_string(),
                number: Some(101),
                group: Some("National".to_string()),
                logo: None,
                current_programme: Some("News at Six".to_string()),
                stream_url: None,
            },
            RemoteChannelSummary {
                id: "ch-2".to_string(),
                name: "ITV1".to_string(),
                number: Some(102),
                group: Some("National".to_string()),
                logo: None,
                current_programme: Some("Coronation Street".to_string()),
                stream_url: None,
            },
        ];

        mgr.update_channels(channels).await;
        let inner = mgr.inner.lock().await;
        assert_eq!(inner.channels.len(), 2);
        assert_eq!(inner.channels[0].name, "BBC One HD");
        assert_eq!(
            inner.channels[0].current_programme.as_deref(),
            Some("News at Six")
        );
    }

    #[tokio::test]
    async fn remote_broadcast_empty_replacements_retire_previous_source_stream() {
        let mgr = RemoteServerManager::new(None);
        mgr.update_channels(vec![RemoteChannelSummary {
            id: "owner~tv".into(),
            name: "Old TV".into(),
            number: Some(1),
            group: None,
            logo: None,
            current_programme: None,
            stream_url: Some("https://owned.example.test/tv?token=authored-only".into()),
        }])
        .await;
        let source = RemoteSourceSummary {
            id: "owner".into(),
            label: "Owned source".into(),
            origin: "url".into(),
            channel_count: 1,
            kind: "playlist".into(),
        };
        mgr.update_sources(vec![source.clone()]).await;
        assert_eq!(mgr.inner.lock().await.channels.len(), 1);
        mgr.update_channels(vec![]).await;
        mgr.update_sources(vec![RemoteSourceSummary {
            channel_count: 0,
            ..source
        }])
        .await;
        assert!(mgr.inner.lock().await.channels.is_empty());
        assert_eq!(mgr.get_sources().await[0].channel_count, 0);
        mgr.update_sources(vec![]).await;
        assert!(mgr.get_sources().await.is_empty());
    }

    #[tokio::test]
    async fn owner_qualified_remote_channels_retain_pending_peer_and_retire_ready_owner() {
        let mgr = RemoteServerManager::new(None);
        let m3u = RemoteChannelOwner {
            id: "pl-owned".into(),
            kind: RemoteChannelOwnerKind::Playlist,
            pending: false,
        };
        let xt = RemoteChannelOwner {
            id: "xt-peer".into(),
            kind: RemoteChannelOwnerKind::Xtream,
            pending: false,
        };
        let channel =
            |owner: &RemoteChannelOwner, raw_id: &str, name: &str, url: &str| RemoteOwnedChannel {
                owner_id: owner.id.clone(),
                member_id: format!("{}~{raw_id}", owner.id),
                role: RemoteBroadcastRole::Channel,
                channel: RemoteChannelSummary {
                    id: format!("{}~{raw_id}", owner.id),
                    name: name.into(),
                    number: Some(1),
                    group: None,
                    logo: None,
                    current_programme: None,
                    stream_url: Some(url.into()),
                },
            };
        let a = channel(
            &m3u,
            "101",
            "Owned old TV",
            "https://owned.example.test/tv?token=authored-only",
        );
        let b = channel(
            &xt,
            "101",
            "Independent pending provider",
            "xtream://xt-peer/live/101?publication=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        );
        let result = mgr
            .update_owned_channels(vec![m3u.clone(), xt.clone()], vec![a.clone(), b.clone()])
            .await
            .unwrap();
        assert_eq!(result.published, 2);
        let epg = |id: &str, title: &str| RemoteEpgProgramme {
            channel_id: id.into(),
            title: title.into(),
            subtitle: None,
            description: None,
            start: 1,
            stop: 2,
            category: None,
            episode: None,
        };
        mgr.update_epg(vec![
            epg(&a.member_id, "Old programme"),
            epg(&b.member_id, "Peer programme"),
        ])
        .await;
        let mut pending = xt.clone();
        pending.pending = true;
        // Renderer has confirmed the M3U now contains only explicit radio.
        let result = mgr
            .update_owned_channels(vec![m3u.clone(), pending.clone()], vec![])
            .await
            .unwrap();
        assert_eq!((result.published, result.retained_pending), (1, 1));
        {
            let state = mgr.inner.lock().await;
            assert_eq!(state.channels[0].id, b.member_id);
            assert_eq!(state.channels[0].stream_url, b.channel.stream_url);
            assert!(!state.channels.iter().any(|c| c.id == a.member_id));
            assert_eq!(
                state
                    .epg
                    .iter()
                    .map(|p| p.title.as_str())
                    .collect::<Vec<_>>(),
                vec!["Peer programme"]
            );
        }
        // An older EPG publication and older unqualified channel publication
        // cannot recreate the retired M3U row or overwrite the pending peer.
        mgr.update_epg(vec![epg(&a.member_id, "Late old programme")])
            .await;
        assert!(!mgr.update_channels(vec![a.channel.clone()]).await);
        assert_eq!(mgr.get_epg().await[0].title, "Peer programme");
        let result = mgr
            .update_owned_channels(vec![pending.clone()], vec![])
            .await
            .unwrap();
        assert_eq!(result.retained_pending, 1);
        // A pending peer cannot provide new rows or alias another owner.
        assert!(mgr
            .update_owned_channels(vec![pending.clone()], vec![b.clone()])
            .await
            .is_err());
        let mut wrong = a.clone();
        wrong.owner_id = xt.id.clone();
        assert!(mgr
            .update_owned_channels(vec![m3u.clone(), xt.clone()], vec![wrong])
            .await
            .is_err());
        assert!(mgr
            .update_owned_channels(vec![m3u.clone(), m3u.clone()], vec![])
            .await
            .is_err());
        assert!(mgr
            .update_owned_channels(vec![m3u.clone()], vec![a.clone(), a.clone()])
            .await
            .is_err());
        let mut alias = a.clone();
        alias.channel.stream_url =
            Some("xtream://xt-peer/live/101?publication=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into());
        assert!(mgr
            .update_owned_channels(vec![m3u.clone()], vec![alias])
            .await
            .is_err());
        for url in [
            "stalker://legacy",
            "Stalker-VOD://legacy",
            "stalker-catchup://legacy",
            "stalker-owned://pl-owned/live/101",
            "stalker-owned-catchup://pl-owned/live/101?start=1&duration=2",
        ] {
            let mut alias = a.clone();
            alias.channel.stream_url = Some(url.into());
            assert!(mgr
                .update_owned_channels(vec![m3u.clone()], vec![alias])
                .await
                .is_err());
        }
        assert_eq!(mgr.inner.lock().await.channels[0].id, b.member_id);
        let result = mgr
            .update_owned_channels(vec![xt.clone()], vec![b.clone()])
            .await
            .unwrap();
        assert_eq!((result.published, result.retained_pending), (1, 0));
        assert_eq!(mgr.inner.lock().await.channels[0].id, b.member_id);
        mgr.update_owned_channels(vec![], vec![]).await.unwrap();
        assert!(mgr.inner.lock().await.channels.is_empty());
        assert!(mgr.get_epg().await.is_empty());
    }

    #[tokio::test]
    async fn owner_qualified_remote_channels_do_not_infer_legacy_owner_or_truncate_pending_peer() {
        let mgr = RemoteServerManager::new(None);
        let xt = RemoteChannelOwner {
            id: "xt-peer".into(),
            kind: RemoteChannelOwnerKind::Xtream,
            pending: false,
        };
        let pl = RemoteChannelOwner {
            id: "pl-ready".into(),
            kind: RemoteChannelOwnerKind::Playlist,
            pending: false,
        };
        let row = |owner: &RemoteChannelOwner, i: usize| RemoteOwnedChannel {
            owner_id: owner.id.clone(),
            member_id: format!("{}~{i}", owner.id),
            role: RemoteBroadcastRole::Channel,
            channel: RemoteChannelSummary {
                id: format!("{}~{i}", owner.id),
                name: format!("Owned {i}"),
                number: None,
                group: None,
                logo: None,
                current_programme: None,
                stream_url: if owner.kind == RemoteChannelOwnerKind::Xtream {
                    Some(format!(
                        "xtream://{}/live/{i}?publication=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                        owner.id
                    ))
                } else {
                    None
                },
            },
        };
        assert!(mgr.update_channels(vec![row(&xt, 0).channel]).await);
        let mut pending = xt.clone();
        pending.pending = true;
        let receipt = mgr
            .update_owned_channels(vec![pending.clone()], vec![])
            .await
            .unwrap();
        assert_eq!((receipt.published, receipt.retired_legacy_unowned), (0, 1));
        mgr.update_owned_channels(vec![xt.clone()], (0..299).map(|i| row(&xt, i)).collect())
            .await
            .unwrap();
        let receipt = mgr
            .update_owned_channels(vec![pending, pl.clone()], vec![row(&pl, 0), row(&pl, 1)])
            .await
            .unwrap();
        assert_eq!(
            (
                receipt.published,
                receipt.retained_pending,
                receipt.omitted_ready
            ),
            (300, 299, 1)
        );
        let state = mgr.inner.lock().await;
        assert_eq!(
            state
                .channels
                .iter()
                .filter(|c| state
                    .channel_ownership
                    .as_ref()
                    .unwrap()
                    .by_member
                    .get(&c.id)
                    == Some(&xt.id))
                .count(),
            299
        );
    }

    #[tokio::test]
    async fn atomic_remote_broadcast_refusal_retains_channels_sources_epg_and_fences_old_writes() {
        let mgr = RemoteServerManager::new(None);
        let owner = RemoteChannelOwner {
            id: "pl-atomic".into(),
            kind: RemoteChannelOwnerKind::Playlist,
            pending: false,
        };
        let row = RemoteOwnedChannel {
            owner_id: owner.id.clone(),
            member_id: "pl-atomic~tv".into(),
            role: RemoteBroadcastRole::Channel,
            channel: RemoteChannelSummary {
                id: "pl-atomic~tv".into(),
                name: "Owned TV".into(),
                number: None,
                group: None,
                logo: None,
                current_programme: None,
                stream_url: None,
            },
        };
        let source = RemoteSourceSummary {
            id: owner.id.clone(),
            label: "Authored file".into(),
            origin: "file".into(),
            channel_count: 1,
            kind: "playlist".into(),
        };
        let receipt = mgr
            .update_owned_broadcast(vec![owner.clone()], vec![row.clone()], vec![source.clone()])
            .await
            .unwrap();
        assert_eq!(receipt.published, 1);
        mgr.update_epg(vec![RemoteEpgProgramme {
            channel_id: row.member_id.clone(),
            title: "Owned programme".into(),
            subtitle: None,
            description: None,
            start: 1,
            stop: 2,
            category: None,
            episode: None,
        }])
        .await;
        assert_eq!(mgr.get_epg().await.len(), 1);
        let before = {
            let state = mgr.inner.lock().await;
            serde_json::to_value((&state.channels, &state.sources, &state.epg)).unwrap()
        };
        assert!(mgr
            .update_owned_broadcast(vec![owner.clone()], vec![row.clone()], vec![])
            .await
            .is_err());
        assert!(mgr
            .update_owned_broadcast(
                vec![owner.clone()],
                vec![row.clone()],
                vec![RemoteSourceSummary {
                    channel_count: 0,
                    ..source.clone()
                }]
            )
            .await
            .is_err());
        assert!(mgr
            .update_owned_broadcast(
                vec![owner.clone()],
                vec![],
                vec![source.clone(), source.clone()]
            )
            .await
            .is_err());
        assert!(mgr.update_owned_channels(vec![], vec![]).await.is_err());
        assert!(!mgr.update_sources(vec![]).await);
        assert!(!mgr.update_channels(vec![]).await);
        let after = {
            let state = mgr.inner.lock().await;
            serde_json::to_value((&state.channels, &state.sources, &state.epg)).unwrap()
        };
        assert_eq!(before, after);
        let receipt = mgr
            .update_owned_broadcast(
                vec![owner],
                vec![],
                vec![RemoteSourceSummary {
                    channel_count: 0,
                    ..source
                }],
            )
            .await
            .unwrap();
        assert_eq!(receipt.published, 0);
        assert_eq!(mgr.get_sources().await[0].channel_count, 0);
        assert!(mgr.get_epg().await.is_empty());
        mgr.update_owned_broadcast(vec![], vec![], vec![])
            .await
            .unwrap();
        assert!(mgr.get_sources().await.is_empty());
    }

    #[tokio::test]
    async fn atomic_remote_broadcast_public_authenticated_read_retains_exact_peer_and_redacts_stream(
    ) {
        let probe = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);
        let temp = std::env::temp_dir().join(format!(
            "kinora_atomic_public_test_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&temp).unwrap();
        let mgr = RemoteServerManager::new(Some(temp.clone()));
        let pl = RemoteChannelOwner {
            id: "pl-api-test".into(),
            kind: RemoteChannelOwnerKind::Playlist,
            pending: false,
        };
        let xt = RemoteChannelOwner {
            id: "xt-api-test".into(),
            kind: RemoteChannelOwnerKind::Xtream,
            pending: false,
        };
        let row = |owner: &RemoteChannelOwner, name: &str, url: &str| RemoteOwnedChannel {
            owner_id: owner.id.clone(),
            member_id: format!("{}~101", owner.id),
            role: RemoteBroadcastRole::Channel,
            channel: RemoteChannelSummary {
                id: format!("{}~101", owner.id),
                name: name.into(),
                number: None,
                group: None,
                logo: None,
                current_programme: None,
                stream_url: Some(url.into()),
            },
        };
        let a = row(
            &pl,
            "Exact source TV",
            "https://owned.example.test/live?token=AUTHORED_INTERNAL_ONLY",
        );
        let b = row(
            &xt,
            "Exact independent peer",
            "xtream://xt-api-test/live/101?publication=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        );
        let summary = RemoteSourceSummary {
            id: pl.id.clone(),
            label: "Authored playlist".into(),
            origin: "file".into(),
            channel_count: 1,
            kind: "playlist".into(),
        };
        mgr.update_owned_broadcast(
            vec![pl.clone(), xt.clone()],
            vec![a.clone(), b.clone()],
            vec![summary.clone()],
        )
        .await
        .unwrap();
        let current = (now_unix_secs() as i64) * 1000;
        let epg = |id: &str, title: &str| RemoteEpgProgramme {
            channel_id: id.into(),
            title: title.into(),
            subtitle: None,
            description: None,
            start: current - 60_000,
            stop: current + 60_000,
            category: None,
            episode: None,
        };
        mgr.update_epg(vec![
            epg(&a.member_id, "First programme"),
            epg(&b.member_id, "Peer programme"),
        ])
        .await;
        mgr.start(Some(port), Some("619283".to_owned()), |_| {})
            .await
            .unwrap();
        let client = reqwest::Client::builder()
            .no_proxy()
            .tls_danger_accept_invalid_certs(true)
            .build()
            .unwrap();
        let base = format!("https://127.0.0.1:{port}");
        for route in ["/api/channels", "/api/sources", "/api/epg"] {
            assert_eq!(
                client
                    .get(format!("{base}{route}"))
                    .send()
                    .await
                    .unwrap()
                    .status()
                    .as_u16(),
                401
            );
        }
        let pair:serde_json::Value=client.post(format!("{base}/pair")).header("Content-Type","application/json")
            .body(r#"{"pin":"619283","deviceName":"Disposable atomic reader","deviceType":"desktopClient"}"#)
            .send().await.unwrap().json().await.unwrap();
        let token = pair["token"].as_str().unwrap();
        async fn read(
            client: &reqwest::Client,
            base: &str,
            token: &str,
            route: &str,
        ) -> serde_json::Value {
            let response = client
                .get(format!("{base}{route}"))
                .header("Authorization", format!("Bearer {token}"))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status().as_u16(), 200);
            let text = response.text().await.unwrap();
            assert!(
                !text.contains("AUTHORED_INTERNAL_ONLY")
                    && !text.contains("xtream://")
                    && !text.contains("owned.example.test")
            );
            serde_json::from_str(&text).unwrap()
        }
        let channels = read(&client, &base, token, "/api/channels").await;
        let sources = read(&client, &base, token, "/api/sources").await;
        let programmes = read(&client, &base, token, "/api/epg").await;
        assert_eq!(channels.as_array().unwrap().len(), 2);
        assert_eq!(channels[0]["id"], a.member_id);
        assert_eq!(channels[1]["id"], b.member_id);
        assert_eq!(channels[1]["currentProgramme"], "Peer programme");
        assert_eq!(sources[0]["channelCount"], 1);
        assert_eq!(programmes.as_array().unwrap().len(), 2);
        let mut pending = xt.clone();
        pending.pending = true;
        assert!(mgr
            .update_owned_broadcast(vec![pl.clone(), pending.clone()], vec![], vec![])
            .await
            .is_err());
        assert_eq!(read(&client, &base, token, "/api/channels").await, channels);
        assert_eq!(read(&client, &base, token, "/api/sources").await, sources);
        assert_eq!(read(&client, &base, token, "/api/epg").await, programmes);
        let receipt = mgr
            .update_owned_broadcast(
                vec![pl, pending],
                vec![],
                vec![RemoteSourceSummary {
                    channel_count: 0,
                    ..summary
                }],
            )
            .await
            .unwrap();
        assert_eq!((receipt.published, receipt.retained_pending), (1, 1));
        assert_eq!(
            read(&client, &base, token, "/api/channels").await,
            serde_json::json!([channels[1].clone()])
        );
        assert_eq!(
            read(&client, &base, token, "/api/sources").await[0]["channelCount"],
            0
        );
        let epg = read(&client, &base, token, "/api/epg").await;
        assert_eq!(epg.as_array().unwrap().len(), 1);
        assert_eq!(epg[0]["channelId"], b.member_id);
        mgr.update_owned_broadcast(vec![xt], vec![b], vec![])
            .await
            .unwrap();
        assert_eq!(
            read(&client, &base, token, "/api/channels").await,
            serde_json::json!([channels[1].clone()])
        );
        assert_eq!(
            read(&client, &base, token, "/api/sources").await,
            serde_json::json!([])
        );
        mgr.stop().await;
        fs::remove_dir_all(temp).unwrap();
    }

    #[tokio::test]
    async fn remote_sources_and_library_cache() {
        let mgr = RemoteServerManager::new(None);
        let sources = vec![RemoteSourceSummary {
            id: "src-1".to_string(),
            label: "UK Freeview".to_string(),
            origin: "https://example.com/playlist.m3u".to_string(),
            channel_count: 42,
            kind: "playlist".to_string(),
        }];
        mgr.update_sources(sources).await;
        let fetched_sources = mgr.get_sources().await;
        assert_eq!(fetched_sources.len(), 1);
        assert_eq!(fetched_sources[0].label, "UK Freeview");
        assert_eq!(fetched_sources[0].channel_count, 42);

        let library = RemoteLibrarySummary {
            favourites: vec!["ch-1".to_string(), "mov-1".to_string()],
            watchlist: vec!["mov-2".to_string()],
            watch_progress: vec![RemoteWatchProgressItem {
                item_ref: "mov-1".to_string(),
                title: "Night of the Living Dead".to_string(),
                position: 150.0,
                duration: 5800.0,
                updated_at: 1700000000,
            }],
        };
        mgr.update_library(library).await;
        let fetched_library = mgr.get_library().await;
        assert_eq!(fetched_library.favourites.len(), 2);
        assert_eq!(fetched_library.watchlist.len(), 1);
        assert_eq!(fetched_library.watch_progress.len(), 1);
        assert_eq!(fetched_library.watch_progress[0].position, 150.0);
    }

    #[tokio::test]
    async fn remote_channel_stream_url_resolution() {
        let mgr = RemoteServerManager::new(None);
        let channels = vec![RemoteChannelSummary {
            id: "ch-test-1".to_string(),
            name: "Test Stream HD".to_string(),
            number: Some(101),
            group: Some("Test".to_string()),
            logo: None,
            current_programme: None,
            stream_url: Some("https://example.com/live/ch1.m3u8".to_string()),
        }];

        mgr.update_channels(channels).await;
        let inner = mgr.inner.lock().await;
        assert_eq!(
            inner.channels[0].stream_url.as_deref(),
            Some("https://example.com/live/ch1.m3u8")
        );
    }

    #[tokio::test]
    async fn platform_config_persists_across_restarts() {
        let temp_dir = std::env::temp_dir().join(format!(
            "kinora_platform_cfg_test_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::create_dir_all(&temp_dir);

        let mgr = RemoteServerManager::new(Some(temp_dir.clone()));
        mgr.set_platform_mode(
            PlatformMode::Client,
            Some("http://192.168.1.42:5198".to_string()),
        )
        .await;

        let reloaded = RemoteServerManager::new(Some(temp_dir.clone()));
        let info = reloaded.get_platform_mode().await;
        assert_eq!(info.mode, PlatformMode::Client);
        assert_eq!(info.server_url.as_deref(), Some("http://192.168.1.42:5198"));

        reloaded.set_platform_mode(PlatformMode::Server, None).await;
        let reloaded_server = RemoteServerManager::new(Some(temp_dir.clone()));
        let srv_info = reloaded_server.get_platform_mode().await;
        assert_eq!(srv_info.mode, PlatformMode::Server);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn end_to_end_guarded_lan_stream_proxy_over_http() {
        // 1. Start a local upstream HLS fixture server carrying a secret token in its URL.
        let upstream = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_addr = upstream.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = upstream.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let Ok(n) = sock.read(&mut buf).await else {
                        return;
                    };
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let path = req
                        .lines()
                        .next()
                        .and_then(|l| l.split_whitespace().nth(1))
                        .unwrap_or("/");
                    if path == "/private-user/live.m3u8" {
                        let body = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nchunk0.ts?auth=topsecret\n";
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = sock.write_all(resp.as_bytes()).await;
                    } else if path == "/private-user/chunk0.ts?auth=topsecret" {
                        let body = b"MPEGTS_PROXIED_OK";
                        let hdr = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: video/mp2t\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = sock.write_all(hdr.as_bytes()).await;
                        let _ = sock.write_all(body).await;
                    }
                });
            }
        });

        // 2. Pick a free local port for the Kinora Server and start it with test loopback policy.
        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let srv_port = probe.local_addr().unwrap().port();
        drop(probe);

        let policy = crate::fetch::Policy {
            allow_loopback: true,
            ..crate::fetch::Policy::default()
        };
        let mgr = RemoteServerManager::with_stream_policy(None, policy);
        mgr.update_channels(vec![RemoteChannelSummary {
            id: "ch-live-1".to_string(),
            name: "Live One".to_string(),
            number: Some(1),
            group: Some("News".to_string()),
            logo: None,
            current_programme: None,
            stream_url: Some(format!("http://{upstream_addr}/private-user/live.m3u8")),
        }])
        .await;

        let status = mgr
            .start(Some(srv_port), Some("482910".to_string()), |_| {})
            .await
            .unwrap();
        assert!(status.running);

        let client = reqwest::Client::builder()
            .no_proxy()
            .tls_danger_accept_invalid_certs(true)
            .build()
            .unwrap();
        let base = format!("https://127.0.0.1:{srv_port}");

        // 3. Pair a desktop client device.
        let pair_json: serde_json::Value = client
            .post(format!("{base}/pair"))
            .header("Content-Type", "application/json")
            .body(r#"{"pin":"482910","deviceName":"Bedroom TV","deviceType":"desktopClient"}"#)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let token = pair_json["token"].as_str().unwrap().to_string();
        let device_id = pair_json["deviceId"].as_str().unwrap().to_string();

        // 4. Open a proxied stream: response must NOT expose upstream URL or credentials.
        let open_json: serde_json::Value = client
            .post(format!("{base}/api/stream/open"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(r#"{"channelId":"ch-live-1"}"#)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(open_json["ok"], true);
        let proxy_path = open_json["proxyPath"].as_str().unwrap().to_string();
        assert!(proxy_path.starts_with("/api/stream/h/"));
        assert!(!open_json.to_string().contains("private-user"));
        assert!(!open_json.to_string().contains(&upstream_addr.to_string()));

        // 5. Fetch rewritten playlist through proxy and follow rewritten segment handle.
        let playlist = client
            .get(format!("{base}{proxy_path}"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(playlist.contains("#EXTM3U"));
        assert!(!playlist.contains("topsecret"));
        assert!(!playlist.contains("private-user"));

        let seg_path = playlist
            .lines()
            .find(|l| l.starts_with("/api/stream/h/"))
            .expect("rewritten segment path");
        let seg_bytes = client
            .get(format!("{base}{seg_path}"))
            .send()
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap();
        assert_eq!(seg_bytes.as_ref(), b"MPEGTS_PROXIED_OK");

        // 6. Revoking the device immediately cuts off the proxied stream.
        assert!(mgr.revoke_device(&device_id).await.unwrap());
        let revoked_status = client
            .get(format!("{base}{proxy_path}"))
            .send()
            .await
            .unwrap()
            .status()
            .as_u16();
        assert!(revoked_status == 403 || revoked_status == 410);

        mgr.stop().await;
    }

    #[tokio::test]
    async fn end_to_end_epg_media_and_artwork_endpoints() {
        let temp_dir = std::env::temp_dir().join(format!(
            "kinora_sync_cat_test_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::create_dir_all(&temp_dir);

        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let srv_port = probe.local_addr().unwrap().port();
        drop(probe);

        let mgr = RemoteServerManager::new(Some(temp_dir.clone()));

        // Seed a valid PNG into the server's ArtworkStore cache.
        let png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde";
        mgr.artwork_store.write_cached("poster:mov-42", png_bytes);
        mgr.artwork_store.write_cached("poster:local-42", png_bytes);

        let now_ms = (now_unix_secs() as i64) * 1000;
        mgr.update_channels(vec![RemoteChannelSummary {
            id: "ch-1".to_string(),
            name: "BBC One".to_string(),
            number: Some(1),
            group: Some("National".to_string()),
            logo: None,
            current_programme: None,
            stream_url: None,
        }])
        .await;

        mgr.update_epg(vec![
            RemoteEpgProgramme {
                channel_id: "ch-1".to_string(),
                title: "Evening News".to_string(),
                subtitle: Some("Live bulletin".to_string()),
                description: Some("Headlines".to_string()),
                start: now_ms - 600_000,
                stop: now_ms + 1_200_000,
                category: Some("News".to_string()),
                episode: None,
            },
            RemoteEpgProgramme {
                channel_id: "ch-2".to_string(),
                title: "Other Show".to_string(),
                subtitle: None,
                description: None,
                start: now_ms - 600_000,
                stop: now_ms + 1_200_000,
                category: None,
                episode: None,
            },
        ])
        .await;

        mgr.update_media(vec![
            RemoteMediaItem {
                id: "mov-42".to_string(),
                kind: "movie".to_string(),
                title: "Blade Runner".to_string(),
                year: Some(1982),
                overview: Some("Sci-fi classic".to_string()),
                genres: vec!["Sci-Fi".to_string()],
                rating: Some(8.1),
                duration_secs: Some(7020),
                artwork_key: Some("poster:mov-42".to_string()),
                backdrop_key: None,
                source_id: Some("xt-1".to_string()),
                stream_url: Some("https://provider.example/user/pass/42.mp4".to_string()),
            },
            paired_fixture_item("local-42", Some("local-library"), "poster:local-42", None),
            RemoteMediaItem {
                id: "ser-9".to_string(),
                kind: "series".to_string(),
                title: "Planet Earth".to_string(),
                year: Some(2006),
                overview: None,
                genres: vec!["Documentary".to_string()],
                rating: Some(9.4),
                duration_secs: None,
                artwork_key: None,
                backdrop_key: None,
                source_id: Some("xt-1".to_string()),
                stream_url: None,
            },
        ])
        .await;

        let status = mgr
            .start(Some(srv_port), Some("619283".to_string()), |_| {})
            .await
            .unwrap();

        let client = reqwest::Client::builder()
            .no_proxy()
            .tls_danger_accept_invalid_certs(true)
            .build()
            .unwrap();
        let base = format!("https://127.0.0.1:{srv_port}");

        let pair_json: serde_json::Value = client
            .post(format!("{base}/pair"))
            .header("Content-Type", "application/json")
            .body(r#"{"pin":"619283","deviceName":"Living Room Client","deviceType":"desktopClient"}"#)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let token = pair_json["token"].as_str().unwrap().to_string();

        // 1. /api/channels enriches currentProgramme from live EPG.
        let channels: serde_json::Value = client
            .get(format!("{base}/api/channels"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(channels[0]["currentProgramme"], "Evening News");

        // 2. /api/epg filters by channelId.
        let epg: serde_json::Value = client
            .get(format!("{base}/api/epg?channelId=ch-1"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(epg.as_array().unwrap().len(), 1);
        assert_eq!(epg[0]["title"], "Evening News");

        // 3. /api/media filters by kind & search query and strips streamUrl.
        let media: serde_json::Value = client
            .get(format!("{base}/api/media?kind=movie&q=blade"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(media.as_array().unwrap().len(), 1);
        assert_eq!(media[0]["title"], "Blade Runner");
        assert_eq!(media[0]["sourceId"], "xt-1");
        assert!(media[0].get("streamUrl").is_none());
        assert!(!media.to_string().contains("provider.example"));

        // 4. /api/artwork serves cached PNG bytes and rejects unknown/traversal keys with 404.
        let art = crate::lan_proxy::fetch_server_artwork(
            &base,
            &status.tls_fingerprint,
            &token,
            "poster:local-42",
        )
        .await
        .unwrap()
        .expect("cached PNG returned");
        assert_eq!(art.mime_type, "image/png");
        assert_eq!(art.bytes, png_bytes);

        let retired_legacy = crate::lan_proxy::fetch_server_artwork(
            &base,
            &status.tls_fingerprint,
            &token,
            "poster:mov-42",
        )
        .await
        .unwrap();
        assert!(retired_legacy.is_none());

        let missing = crate::lan_proxy::fetch_server_artwork(
            &base,
            &status.tls_fingerprint,
            &token,
            "../../etc/passwd",
        )
        .await
        .unwrap();
        assert!(missing.is_none());

        mgr.stop().await;
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn pwa_manifest_icon_and_library_sync_persistence() {
        let temp_dir = std::env::temp_dir().join(format!(
            "kinora_pwa_sync_test_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::create_dir_all(&temp_dir);

        let probe = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let srv_port = probe.local_addr().unwrap().port();
        drop(probe);

        let mgr = RemoteServerManager::new(Some(temp_dir.clone()));
        mgr.update_library(RemoteLibrarySummary {
            favourites: vec!["fixture-host-private".into()],
            ..Default::default()
        })
        .await;
        let status = mgr
            .start(Some(srv_port), Some("739104".to_string()), |_| {})
            .await
            .unwrap();
        assert!(status.running);

        let client = reqwest::Client::builder()
            .no_proxy()
            .tls_danger_accept_invalid_certs(true)
            .build()
            .unwrap();
        let base = format!("https://127.0.0.1:{srv_port}");

        // 1. PWA manifest & SVG icon endpoints respond with valid content.
        let manifest_resp = client
            .get(format!("{base}/manifest.webmanifest"))
            .send()
            .await
            .unwrap();
        assert_eq!(manifest_resp.status().as_u16(), 200);
        let manifest: serde_json::Value = manifest_resp.json().await.unwrap();
        assert_eq!(manifest["short_name"], "Kinora");
        assert_eq!(manifest["display"], "standalone");

        let icon_resp = client.get(format!("{base}/icon.svg")).send().await.unwrap();
        assert_eq!(icon_resp.status().as_u16(), 200);
        assert!(icon_resp.text().await.unwrap().contains("<svg"));

        // 2. Pair a client. Personal library requests fail closed until the host has explicitly bound it.
        let pair_json: serde_json::Value = client
            .post(format!("{base}/pair"))
            .header("Content-Type", "application/json")
            .body(
                r#"{"pin":"739104","deviceName":"Sync Test Client","deviceType":"desktopClient"}"#,
            )
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let token = pair_json["token"].as_str().unwrap().to_string();
        let unbound_library = client
            .get(format!("{base}/api/library"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap();
        assert_eq!(unbound_library.status().as_u16(), 403);
        let unbound_progress = client
            .post(format!("{base}/api/sync/progress"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(r#"{"itemRef":"movie:blade","title":"Blade","position":420,"duration":7000}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(unbound_progress.status().as_u16(), 403);

        let unbound_membership = client
            .post(format!("{base}/api/sync/library"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(r#"{"action":"add_favourite","id":"movie:blade"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(unbound_membership.status().as_u16(), 403);

        // Explicit first-owner bootstrap and owner-authenticated binding use
        // native-saved PIN authority, not a renderer-supplied PIN hash.
        let device = get_device_by_token(&mgr, Some(&token)).await.unwrap();
        let initial_profiles = vec![
            ClientSyncHostProfile {
                id: "profile-primary".into(),
                created_at: 1,
            },
            ClientSyncHostProfile {
                id: "profile-other".into(),
                created_at: 2,
            },
        ];
        let bootstrapped = mgr
            .bootstrap_client_sync_profile_authority(initial_profiles.clone(), "5729", "5729")
            .await
            .unwrap();
        assert!(bootstrapped.configured);
        assert!(
            mgr.bootstrap_client_sync_profile_authority(initial_profiles.clone(), "0000", "0000")
                .await
                .is_err(),
            "a renderer cannot replace the native first-owner verifier"
        );
        assert!(
            mgr.owner_bind_client_sync_device(
                "1111",
                &device.id,
                "profile-primary",
                initial_profiles.clone(),
                Some(1),
                None
            )
            .await
            .is_err(),
            "a renderer-supplied PIN guess cannot bind a device"
        );
        let principal = mgr
            .owner_bind_client_sync_device(
                "5729",
                &device.id,
                "profile-primary",
                initial_profiles.clone(),
                Some(1),
                None,
            )
            .await
            .unwrap();
        let second_pair: serde_json::Value = client.post(format!("{base}/pair"))
            .header("Content-Type", "application/json")
            .body(r#"{"pin":"739104","deviceName":"Second Sync Client","deviceType":"desktopClient"}"#)
            .send().await.unwrap().json().await.unwrap();
        let second_token = second_pair["token"].as_str().unwrap().to_string();
        let second_device = get_device_by_token(&mgr, Some(&second_token))
            .await
            .unwrap();
        mgr.owner_bind_client_sync_device(
            "5729",
            &second_device.id,
            "profile-other",
            initial_profiles.clone(),
            Some(2),
            None,
        )
        .await
        .unwrap();
        let library: serde_json::Value = client
            .get(format!("{base}/api/library"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(library["favourites"], serde_json::json!([]));

        let prog_resp = client.post(format!("{base}/api/sync/progress"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(r#"{"itemRef":"movie:blade","title":"Blade","position":420,"duration":7000,"profileId":"profile-other"}"#)
            .send().await.unwrap();
        assert_eq!(prog_resp.status().as_u16(), 200);
        let lib_resp = client
            .post(format!("{base}/api/sync/library"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .body(r#"{"action":"add_favourite","id":"movie:blade"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(lib_resp.status().as_u16(), 200);

        let scoped: serde_json::Value = client
            .get(format!("{base}/api/library"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(scoped["favourites"], serde_json::json!(["movie:blade"]));
        assert_eq!(scoped["watchProgress"][0]["position"], 420.0);
        let other_write = client
            .post(format!("{base}/api/sync/library"))
            .header("Authorization", format!("Bearer {second_token}"))
            .header("Content-Type", "application/json")
            .body(r#"{"action":"add_favourite","id":"movie:other"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(other_write.status().as_u16(), 200);
        let other_library: serde_json::Value = client
            .get(format!("{base}/api/library"))
            .header("Authorization", format!("Bearer {second_token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            other_library["favourites"],
            serde_json::json!(["movie:other"])
        );
        let primary_again: serde_json::Value = client
            .get(format!("{base}/api/library"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            primary_again["favourites"],
            serde_json::json!(["movie:blade"])
        );
        assert_eq!(
            mgr.get_library().await.favourites,
            vec!["fixture-host-private".to_string()],
            "profile sync must not modify the legacy singleton"
        );

        mgr.stop().await;

        // 3. Restart preserves profile-partitioned data but retires the old principal.
        let reloaded = RemoteServerManager::new(Some(temp_dir.clone()));
        let restored = reloaded.get_library().await;
        assert_eq!(
            restored.favourites,
            vec!["fixture-host-private".to_string()]
        );
        let state = reloaded.inner.lock().await;
        assert!(state
            .client_sync_scopes
            .principal_for_device(&device.id)
            .is_none());
        let saved = state
            .client_sync_scopes
            .libraries
            .get(&client_sync_profile_storage_key("profile-primary", 1))
            .unwrap();
        assert_eq!(saved.favourites, vec!["movie:blade".to_string()]);
        assert_eq!(saved.watch_progress.len(), 1);
        assert_eq!(saved.watch_progress[0].item_ref, "movie:blade");
        assert_eq!(saved.watch_progress[0].position, 420.0);
        assert_eq!(principal.profile_id, "profile-primary");

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
