//! Session-scoped native admission of a person portrait from an exact
//! metadata title response. No renderer URL or generic artwork-cache authority.
use crate::{
    artwork::{Artwork, ArtworkFailureReason, ArtworkStore, OwnedArtworkFetchError},
    fetch::Policy,
    ingest::{ErrorCode, IngestError},
};
use reqwest::Url;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, Weak},
};

const MAX_TITLES: usize = 128;
const MAX_CREDITS: usize = 110;
const MAX_JSON_BYTES: usize = 512 * 1024;
const HANDLE_PREFIX: &str = "person-art-v1:";
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub(crate) fn is_person_handle(value: &str) -> bool {
    value.strip_prefix(HANDLE_PREFIX).is_some_and(|v| {
        v.len() == 32
            && v.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    })
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
enum Provider {
    Tmdb,
    Tvmaze,
}
impl Provider {
    fn portrait_host(self) -> &'static [&'static str] {
        match self {
            Self::Tmdb => &["image.tmdb.org"],
            Self::Tvmaze => &["static.tvmaze.com"],
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Movie,
    Series,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
enum Role {
    Cast,
    Director,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct Title {
    provider: Provider,
    kind: Kind,
    id: u64,
}
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Identity {
    provider: Provider,
    title_kind: Kind,
    title_id: u64,
    person_id: u64,
    role: Role,
    portrait_url: String,
}
#[derive(Clone)]
pub(crate) struct PersonAdmission {
    handle: String,
    identity: Identity,
    generation: Arc<()>,
}
impl PersonAdmission {
    pub(crate) fn cache_identity(&self) -> [u8; 32] {
        // Every committed title publication and consent lifecycle has new
        // handles; historical/generic bytes cannot hydrate this session.
        openssl::sha::sha256(
            serde_json::to_vec(&(&self.handle, &self.identity))
                .expect("bounded serializable identity")
                .as_slice(),
        )
    }
}
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PersonPortraitWire {
    artwork_key: String,
    #[serde(flatten)]
    identity: Identity,
    mime_type: String,
    bytes: Vec<u8>,
    sha256: String,
}
impl PersonPortraitWire {
    fn new(admission: &PersonAdmission, art: Artwork) -> Self {
        Self {
            artwork_key: admission.handle.clone(),
            identity: admission.identity.clone(),
            mime_type: art.mime_type.into(),
            sha256: hex(&openssl::sha::sha256(&art.bytes)),
            bytes: art.bytes,
        }
    }
}
#[derive(Default)]
struct Consent {
    tmdb: Option<[u8; 32]>,
    tvmaze: bool,
}
struct State {
    consent: Consent,
    pending: HashMap<Title, Arc<()>>,
    entries: HashMap<String, PersonAdmission>,
    title_handles: HashMap<Title, Vec<String>>,
    order: VecDeque<Title>,
}
impl Default for State {
    fn default() -> Self {
        Self {
            consent: Consent::default(),
            pending: HashMap::new(),
            entries: HashMap::new(),
            title_handles: HashMap::new(),
            order: VecDeque::new(),
        }
    }
}
#[derive(Default)]
pub(crate) struct PersonPortraitOwners {
    state: Arc<Mutex<State>>,
}
pub(crate) struct DetailTicket {
    title: Title,
    generation: Arc<()>,
    state: Weak<Mutex<State>>,
}
impl Drop for DetailTicket {
    fn drop(&mut self) {
        if let Some(state) = self.state.upgrade() {
            let mut state = state.lock().unwrap_or_else(|p| p.into_inner());
            if state
                .pending
                .get(&self.title)
                .is_some_and(|g| Arc::ptr_eq(g, &self.generation))
            {
                state.pending.remove(&self.title);
            }
        }
    }
}
fn safe_id(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .filter(|v| *v > 0 && *v <= 9_007_199_254_740_991)
}
fn id_segment(s: &str) -> Option<u64> {
    if s.is_empty() || s.len() > 16 || !s.bytes().all(|b| b.is_ascii_digit()) || s.starts_with('0')
    {
        return None;
    }
    safe_id(&Value::from(s.parse::<u64>().ok()?))
}
fn request_title(raw: &str) -> Option<(Url, Title)> {
    if raw.len() > 4096 {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let segments = url.path_segments()?.collect::<Vec<_>>();
    let (provider, kind, id) = match (url.host_str()?, segments.as_slice()) {
        ("api.themoviedb.org", ["3", "movie", id]) => {
            (Provider::Tmdb, Kind::Movie, id_segment(id)?)
        }
        ("api.themoviedb.org", ["3", "tv", id]) => (Provider::Tmdb, Kind::Series, id_segment(id)?),
        ("api.tvmaze.com", ["shows", id]) => (Provider::Tvmaze, Kind::Series, id_segment(id)?),
        _ => return None,
    };
    let declared = match provider {
        Provider::Tmdb => url
            .query_pairs()
            .filter(|(k, _)| k == "append_to_response")
            .map(|(_, v)| v)
            .collect::<Vec<_>>(),
        Provider::Tvmaze => url
            .query_pairs()
            .filter(|(k, _)| k == "embed")
            .map(|(_, v)| v)
            .collect::<Vec<_>>(),
    };
    if declared.len() != 1
        || !match provider {
            Provider::Tmdb => declared[0].split(',').any(|v| v == "credits"),
            Provider::Tvmaze => declared[0] == "cast",
        }
    {
        return None;
    }
    Some((url, Title { provider, kind, id }))
}
fn request_tmdb_digest(url: &Url, auth: Option<&str>) -> Option<[u8; 32]> {
    let keys = url
        .query_pairs()
        .filter(|(k, _)| k == "api_key")
        .map(|(_, v)| v)
        .collect::<Vec<_>>();
    let key = match (keys.as_slice(), auth) {
        ([key], None) => key.as_ref(),
        ([], Some(value)) => value.strip_prefix("Bearer ")?,
        _ => return None,
    };
    if key.is_empty() || key.len() > 4096 || key.trim() != key {
        return None;
    }
    Some(openssl::sha::sha256(key.as_bytes()))
}
fn valid_suffix(s: &str) -> bool {
    let Some((base, ext)) = s.rsplit_once('.') else {
        return false;
    };
    !base.is_empty()
        && base
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        && matches!(
            ext.to_ascii_lowercase().as_str(),
            "jpg" | "jpeg" | "png" | "webp"
        )
}
fn tmdb_portrait(raw: &str) -> Option<String> {
    let suffix = raw.strip_prefix('/')?;
    if raw.len() > 450 || !valid_suffix(suffix) {
        return None;
    }
    Some(format!("https://image.tmdb.org/t/p/w185/{suffix}"))
}
fn tvmaze_portrait(raw: &str) -> Option<String> {
    if raw.len() > 512 {
        return None;
    }
    let rest = raw.strip_prefix("https://static.tvmaze.com/uploads/images/")?;
    let pieces = rest.split('/').collect::<Vec<_>>();
    let [kind, dir, file] = pieces.as_slice() else {
        return None;
    };
    let (base, ext) = file.rsplit_once('.')?;
    if !matches!(*kind, "original_untouched" | "medium_portrait")
        || dir.is_empty()
        || base.is_empty()
        || !dir.bytes().all(|b| b.is_ascii_digit())
        || !base.bytes().all(|b| b.is_ascii_digit())
        || !matches!(
            ext.to_ascii_lowercase().as_str(),
            "jpg" | "jpeg" | "png" | "webp"
        )
    {
        return None;
    }
    Some(raw.into())
}
fn identity(title: Title, person: &Value, role: Role) -> Option<Identity> {
    let name = person.get("name")?.as_str()?;
    if name.trim().is_empty() || name.len() > 2048 {
        return None;
    }
    let person_id = safe_id(person.get("id")?)?;
    let portrait_url = match title.provider {
        Provider::Tmdb => tmdb_portrait(person.get("profile_path")?.as_str()?)?,
        Provider::Tvmaze => person
            .get("image")
            .and_then(|v| v.get("original"))
            .and_then(Value::as_str)
            .and_then(tvmaze_portrait)
            .or_else(|| {
                person
                    .get("image")
                    .and_then(|v| v.get("medium"))
                    .and_then(Value::as_str)
                    .and_then(tvmaze_portrait)
            })?,
    };
    Some(Identity {
        provider: title.provider,
        title_kind: title.kind,
        title_id: title.id,
        person_id,
        role,
        portrait_url,
    })
}
fn credits(title: Title, data: &Value) -> Vec<Identity> {
    if safe_id(&data["id"]) != Some(title.id) {
        return vec![];
    }
    let mut rows = Vec::new();
    match title.provider {
        Provider::Tmdb => {
            if let Some(crew) = data["credits"]["crew"].as_array() {
                for p in crew.iter().take(100).filter(|p| p["job"] == "Director") {
                    rows.push((p, Role::Director));
                }
            }
            if let Some(cast) = data["credits"]["cast"].as_array() {
                for p in cast.iter().take(10) {
                    rows.push((p, Role::Cast));
                }
            }
        }
        Provider::Tvmaze => {
            if let Some(cast) = data["_embedded"]["cast"].as_array() {
                for p in cast.iter().take(8) {
                    rows.push((&p["person"], Role::Cast));
                }
            }
        }
    }
    // Conflicting duplicate provider person+role rows are ambiguous. Do not
    // silently select a different portrait or a later character image.
    let mut unique: HashMap<(u64, Role), Option<Identity>> = HashMap::new();
    for (p, role) in rows {
        if let Some(id) = safe_id(&p["id"]) {
            let value = identity(title, p, role);
            unique
                .entry((id, role))
                .and_modify(|old| {
                    if *old != value {
                        *old = None;
                    }
                })
                .or_insert(value);
        }
    }
    let mut result = unique.into_values().flatten().collect::<Vec<_>>();
    result.sort_by_key(|i| (i.person_id, if i.role == Role::Director { 0 } else { 1 }));
    result
}
fn retire_title(state: &mut State, title: Title) {
    if let Some(handles) = state.title_handles.remove(&title) {
        for key in handles {
            state.entries.remove(&key);
        }
    }
    state.order.retain(|t| *t != title);
    state.pending.remove(&title);
}
fn retire_provider(state: &mut State, provider: Provider) {
    let titles = state
        .title_handles
        .keys()
        .copied()
        .filter(|t| t.provider == provider)
        .collect::<Vec<_>>();
    for title in titles {
        retire_title(state, title);
    }
    state.pending.retain(|t, _| t.provider != provider);
}
impl PersonPortraitOwners {
    /// Called only by main-window settings IPC with a checked native vault
    /// credential digest. Default denied on each process launch.
    #[cfg(test)]
    pub(crate) fn configure(&self, tmdb: Option<[u8; 32]>, tvmaze: bool) {
        self.configure_checked(|| tmdb, tvmaze);
    }
    /// Registry -> vault lock order. A credential mutation cannot race a
    /// consent snapshot and re-enable a retired credential generation.
    pub(crate) fn configure_checked(
        &self,
        checked: impl FnOnce() -> Option<[u8; 32]>,
        tvmaze: bool,
    ) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let tmdb = checked();
        if state.consent.tmdb != tmdb {
            retire_provider(&mut state, Provider::Tmdb);
        }
        if state.consent.tvmaze != tvmaze {
            retire_provider(&mut state, Provider::Tvmaze);
        }
        state.consent = Consent { tmdb, tvmaze };
        tmdb.is_some()
    }
    #[cfg(test)]
    pub(crate) fn revoke_tmdb(&self) {
        self.mutate_tmdb_credentials(|| ());
    }
    /// Native credential mutation retires TMDB before and holds off consent
    /// snapshots through the synchronous vault operation; no lock across await.
    pub(crate) fn mutate_tmdb_credentials<T>(&self, write: impl FnOnce() -> T) -> T {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        retire_provider(&mut state, Provider::Tmdb);
        state.consent.tmdb = None;
        write()
    }
    #[cfg(test)]
    pub(crate) fn begin_detail(
        &self,
        raw: &str,
        auth: Option<&str>,
        checked_vault: Option<[u8; 32]>,
    ) -> Option<DetailTicket> {
        self.begin_detail_checked(raw, auth, || checked_vault)
    }
    pub(crate) fn begin_detail_checked(
        &self,
        raw: &str,
        auth: Option<&str>,
        checked_vault: impl FnOnce() -> Option<[u8; 32]>,
    ) -> Option<DetailTicket> {
        let (url, title) = request_title(raw)?;
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let enabled = match title.provider {
            Provider::Tmdb => {
                state.consent.tmdb.is_some()
                    && state.consent.tmdb == checked_vault()
                    && state.consent.tmdb == request_tmdb_digest(&url, auth)
            }
            Provider::Tvmaze => {
                state.consent.tvmaze
                    && auth.is_none()
                    && !url.query_pairs().any(|(k, _)| k == "api_key")
            }
        };
        if !enabled {
            return None;
        }
        if state.pending.len() >= MAX_TITLES && !state.pending.contains_key(&title) {
            return None;
        }
        let generation = Arc::new(());
        state.pending.insert(title, generation.clone());
        Some(DetailTicket {
            title,
            generation,
            state: Arc::downgrade(&self.state),
        })
    }
    pub(crate) fn cancel(&self, ticket: Option<DetailTicket>) {
        if let Some(ticket) = ticket {
            let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
            if state
                .pending
                .get(&ticket.title)
                .is_some_and(|g| Arc::ptr_eq(g, &ticket.generation))
            {
                state.pending.remove(&ticket.title);
            }
        }
    }
    /// Annotate bounded exact metadata detail response. Never trust a
    /// provider-supplied annotation; only native-generated opaque handles.
    pub(crate) fn complete(
        &self,
        raw_request: &str,
        raw: String,
        exact_response: bool,
        ticket: Option<DetailTicket>,
    ) -> String {
        let Some((_, request)) = request_title(raw_request) else {
            self.cancel(ticket);
            return raw;
        };
        if raw.len() > MAX_JSON_BYTES {
            self.cancel(ticket);
            return raw;
        }
        let Ok(mut data) = serde_json::from_str::<Value>(&raw) else {
            self.cancel(ticket);
            return raw;
        };
        let Some(object) = data.as_object_mut() else {
            self.cancel(ticket);
            return raw;
        };
        object.remove("kinoraPersonPortraits");
        let mut annotations = Vec::new();
        if let Some(ticket) = ticket {
            let current_credits = if exact_response {
                credits(ticket.title, &data)
            } else {
                vec![]
            };
            let valid_title = exact_response
                && request == ticket.title
                && safe_id(&data["id"]) == Some(ticket.title.id);
            let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
            let current = state
                .pending
                .get(&ticket.title)
                .is_some_and(|g| Arc::ptr_eq(g, &ticket.generation));
            if current {
                state.pending.remove(&ticket.title);
            }
            if current && valid_title {
                retire_title(&mut state, ticket.title);
                while state.order.len() >= MAX_TITLES {
                    if let Some(old) = state.order.pop_front() {
                        retire_title(&mut state, old);
                    } else {
                        break;
                    }
                }
                let mut handles = Vec::new();
                for identity in current_credits.into_iter().take(MAX_CREDITS) {
                    let mut random = [0u8; 16];
                    if getrandom::fill(&mut random).is_err() {
                        continue;
                    }
                    let handle = format!("{HANDLE_PREFIX}{}", hex(&random));
                    if state.entries.contains_key(&handle) {
                        continue;
                    }
                    annotations.push(json!({"artworkKey":handle,"provider":identity.provider,"titleKind":identity.title_kind,
                        "titleId":identity.title_id,"personId":identity.person_id,"role":identity.role,"portraitUrl":identity.portrait_url}));
                    state.entries.insert(
                        handle.clone(),
                        PersonAdmission {
                            handle: handle.clone(),
                            identity,
                            generation: ticket.generation.clone(),
                        },
                    );
                    handles.push(handle);
                }
                state.title_handles.insert(ticket.title, handles);
                state.order.push_back(ticket.title);
            }
        }
        data.as_object_mut()
            .unwrap()
            .insert("kinoraPersonPortraits".into(), Value::Array(annotations));
        serde_json::to_string(&data).unwrap_or(raw)
    }
    fn admission(&self, handle: &str) -> Option<PersonAdmission> {
        if !is_person_handle(handle) {
            return None;
        }
        self.state
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .entries
            .get(handle)
            .cloned()
    }
    fn with_current<T>(&self, admission: &PersonAdmission, run: impl FnOnce() -> T) -> Option<T> {
        let state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let current = state.entries.get(&admission.handle)?;
        if current.identity != admission.identity
            || !Arc::ptr_eq(&current.generation, &admission.generation)
        {
            return None;
        }
        Some(run())
    }
    pub(crate) async fn portrait(
        &self,
        handle: &str,
        store: &ArtworkStore,
    ) -> Result<Option<PersonPortraitWire>, IngestError> {
        let Some(admission) = self.admission(handle) else {
            return Ok(None);
        };
        let policy = Policy {
            only_hosts: admission.identity.provider.portrait_host(),
            https_only: true,
            max_redirects: 0,
            ..Policy::artwork()
        };
        self.portrait_with_admission(&admission, store, &policy, &admission.identity.portrait_url)
            .await
    }
    async fn portrait_with_admission(
        &self,
        admission: &PersonAdmission,
        store: &ArtworkStore,
        policy: &Policy,
        address: &str,
    ) -> Result<Option<PersonPortraitWire>, IngestError> {
        let op = store.begin_person_artwork_operation(admission).await;
        let Some(cached) = self.with_current(admission, || {
            op.read().map(|art| {
                art.map(|art| portrait_shape(&art).then(|| PersonPortraitWire::new(admission, art)))
            })
        }) else {
            return Ok(None);
        };
        // Construct the exact receipt while owner lock remains held. A
        // present but wrong-shape cache leaf is refused, not re-fetched or
        // accidentally promoted by a later generic read.
        if let Some(receipt) = cached? {
            return Ok(receipt);
        }
        if self.with_current(admission, || op.failed()) != Some(false) {
            return Ok(None);
        }
        let fetched = op
            .fetch_raster_only(address, policy, || {
                match self.with_current(admission, || op.dispatch_current()) {
                    None => Err(OwnedArtworkFetchError::OwnerRetired),
                    Some(false) => Err(OwnedArtworkFetchError::CacheChanged),
                    Some(true) => Ok(()),
                }
            })
            .await;
        self.with_current(admission, || match fetched {
            Ok(art) if portrait_shape(&art) => op
                .install_normal(art)
                .map(|art| portrait_shape(&art).then(|| PersonPortraitWire::new(admission, art))),
            Ok(_) => {
                op.mark_failure(ArtworkFailureReason::InvalidImage);
                Ok(None)
            }
            Err(OwnedArtworkFetchError::Unavailable(reason)) => {
                op.mark_failure(reason);
                Ok(None)
            }
            Err(OwnedArtworkFetchError::OwnerRetired) => Ok(None),
            Err(OwnedArtworkFetchError::CacheChanged) => Err(IngestError::new(
                ErrorCode::Storage,
                "Person artwork cache changed before retrieval.",
            )),
        })
        .unwrap_or(Ok(None))
    }
}
fn portrait_shape(art: &Artwork) -> bool {
    let b = &art.bytes;
    let framed = match art.mime_type {
        "image/png" => b.len() >= 45 && b.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82"),
        "image/jpeg" => b.ends_with(b"\xff\xd9"),
        "image/webp" => {
            b.len() >= 20
                && b.get(4..8).is_some_and(|v| {
                    u32::from_le_bytes(v.try_into().unwrap()) as usize == b.len() - 8
                })
        }
        _ => false,
    };
    // Existing raster dimension parser covers JPEG/PNG/VP8/VP8X; lossless
    // VP8L stores two packed 14-bit dimensions after its 0x2f signature.
    let dims = crate::artwork::extract_raster_dimensions(b).or_else(|| {
        if art.mime_type != "image/webp"
            || !b.get(12..16).is_some_and(|v| v == b"VP8L")
            || b.get(20) != Some(&0x2f)
        {
            return None;
        }
        let packed = u32::from_le_bytes(b.get(21..25)?.try_into().ok()?);
        Some((1 + (packed & 0x3fff), 1 + ((packed >> 14) & 0x3fff)))
    });
    framed
        && dims.is_some_and(|(w, h)| {
            w > 0
                && h > w
                && w <= 4096
                && h <= 4096
                && u64::from(w) * u64::from(h) <= 16 * 1024 * 1024
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use std::{fs, path::PathBuf, sync::atomic::Ordering, time::Duration};

    const TMDB:&str="https://api.themoviedb.org/3/movie/42?append_to_response=credits,external_ids&api_key=fixture";
    fn body() -> String {
        json!({"id":42,"title":"Owned title","credits":{"cast":[
        {"id":1,"name":"Same Name","profile_path":"/one.png"},
        {"id":2,"name":"Same Name","profile_path":"/two.png"},
        {"id":3,"name":"Invalid","profile_path":"/../outside.png"},
        {"id":4,"name":"Conflict","profile_path":"/a.png"},
        {"id":4,"name":"Conflict","profile_path":"/b.png"}
    ],"crew":[{"id":1,"name":"Same Name","job":"Director","profile_path":"/director.png"}]},
        "kinoraPersonPortraits":[{"artworkKey":"provider-forgery"}]})
        .to_string()
    }
    fn publish(p: &PersonPortraitOwners, digest: [u8; 32]) -> Vec<Value> {
        let ticket = p.begin_detail(TMDB, None, Some(digest)).unwrap();
        let raw = p.complete(TMDB, body(), true, Some(ticket));
        serde_json::from_str::<Value>(&raw).unwrap()["kinoraPersonPortraits"]
            .as_array()
            .unwrap()
            .clone()
    }
    #[test]
    fn exact_provider_title_person_role_and_consent_lifecycle() {
        let owners = PersonPortraitOwners::default();
        let digest = openssl::sha::sha256(b"fixture");
        assert!(owners.begin_detail(TMDB, None, Some(digest)).is_none());
        let denied: Value =
            serde_json::from_str(&owners.complete(TMDB, body(), true, None)).unwrap();
        assert!(denied["kinoraPersonPortraits"]
            .as_array()
            .unwrap()
            .is_empty());
        owners.configure(Some(digest), true);
        assert!(owners.begin_detail(TMDB, None, Some([0; 32])).is_none());
        assert!(owners
            .begin_detail(TMDB, Some("Bearer different"), Some(digest))
            .is_none());
        assert!(owners
            .begin_detail(
                &TMDB.replace("api.themoviedb.org", "evil.invalid"),
                None,
                Some(digest)
            )
            .is_none());
        assert!(owners
            .begin_detail(
                &TMDB.replace("/movie/42", "/movie/42/credits"),
                None,
                Some(digest)
            )
            .is_none());
        let canceled = owners.begin_detail(TMDB, None, Some(digest)).unwrap();
        drop(canceled);
        assert!(owners.state.lock().unwrap().pending.is_empty());
        let a = owners.begin_detail(TMDB, None, Some(digest)).unwrap();
        let b = owners.begin_detail(TMDB, None, Some(digest)).unwrap();
        let stale: Value =
            serde_json::from_str(&owners.complete(TMDB, body(), true, Some(a))).unwrap();
        assert!(stale["kinoraPersonPortraits"]
            .as_array()
            .unwrap()
            .is_empty());
        let accepted: Value =
            serde_json::from_str(&owners.complete(TMDB, body(), true, Some(b))).unwrap();
        let rows = accepted["kinoraPersonPortraits"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows.iter().filter(|r| r["personId"] == 1).count(), 2);
        assert_eq!(
            rows.iter()
                .filter(|r| r["titleId"] == 42 && r["provider"] == "tmdb")
                .count(),
            3
        );
        let first = rows[0]["artworkKey"].as_str().unwrap();
        assert!(is_person_handle(first));
        let admission = owners.admission(first).unwrap();
        let wrong = owners.begin_detail(TMDB, None, Some(digest)).unwrap();
        let mismatch: Value = serde_json::from_str(&owners.complete(
            TMDB,
            body().replace("\"id\":42", "\"id\":43"),
            true,
            Some(wrong),
        ))
        .unwrap();
        assert!(mismatch["kinoraPersonPortraits"]
            .as_array()
            .unwrap()
            .is_empty());
        let redirected = owners.begin_detail(TMDB, None, Some(digest)).unwrap();
        let denied: Value =
            serde_json::from_str(&owners.complete(TMDB, body(), false, Some(redirected))).unwrap();
        assert!(denied["kinoraPersonPortraits"]
            .as_array()
            .unwrap()
            .is_empty());
        let new = publish(&owners, digest);
        assert_eq!(new.len(), 3);
        assert!(owners
            .with_current(&admission, || panic!("retired owner ran"))
            .is_none());
        let current = owners
            .admission(new[0]["artworkKey"].as_str().unwrap())
            .unwrap();
        owners.configure(None, true);
        owners.configure(Some(digest), true);
        assert!(owners
            .with_current(&current, || panic!("revoked owner ran"))
            .is_none());
        let tv = "https://api.tvmaze.com/shows/91?embed=cast";
        let raw=json!({"id":91,"_embedded":{"cast":[
            {"person":{"id":9,"name":"Person","image":{"original":"https://static.tvmaze.com/uploads/images/original_untouched/1/2.png"}},"character":{"image":{"original":"https://static.tvmaze.com/uploads/images/original_untouched/1/9.png"}}},
            {"person":{"id":10,"name":"No Person Image"},"character":{"image":{"original":"https://static.tvmaze.com/uploads/images/original_untouched/1/9.png"}}}
        ]}}).to_string();
        let t = owners.begin_detail(tv, None, None).unwrap();
        let out: Value = serde_json::from_str(&owners.complete(tv, raw, true, Some(t))).unwrap();
        let rows = out["kinoraPersonPortraits"].as_array().unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["personId"], 9);
        assert_eq!(
            rows[0]["portraitUrl"],
            "https://static.tvmaze.com/uploads/images/original_untouched/1/2.png"
        );
        let key = rows[0]["artworkKey"].as_str().unwrap();
        owners.configure(Some(digest), false);
        assert!(owners.admission(key).is_none());
    }
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let mut n = [0u8; 12];
            getrandom::fill(&mut n).unwrap();
            let p = std::env::temp_dir().join(format!("kinora-person-{}", hex(&n)));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[tokio::test(flavor = "current_thread")]
    async fn isolated_person_cache_and_held_retirement_refuse_generic_alias() {
        let portrait=STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAYAAAAJCAIAAACe+MrKAAAAFUlEQVR4nGPkcrvEgAqYGDDAoBACAMVYATQvdS+2AAAAAElFTkSuQmCC").unwrap();
        assert_eq!(
            hex(&openssl::sha::sha256(&portrait)),
            "29c0bc7bc089aa4ef0925f40746b20430143979bc7662dd4f325510b636ee2ba"
        );
        // Retained actual source bytes are verified below; metadata JSON is
        // authored controlled response, not an external provider claim.
        let portrait = if portrait_shape(&Artwork {
            mime_type: "image/png",
            bytes: portrait.clone(),
        }) {
            portrait
        } else {
            panic!("portrait test fixture shape drift")
        };
        let response = portrait.clone();
        let (port, hits) = crate::fetch::test_support::server(move |path, _, _| {
            assert_eq!(path, "/slow/person.png");
            crate::fetch::test_support::http_bytes(
                "200 OK",
                "Content-Type: image/png\r\n",
                &response,
            )
        });
        let address = format!("http://person-fixture.example.test:{port}/slow/person.png");
        let policy = Policy {
            allow_loopback: true,
            fake_dns: Some(vec!["127.0.0.1".parse().unwrap()]),
            only_hosts: &["person-fixture.example.test"],
            ..Policy::artwork()
        };
        let digest = openssl::sha::sha256(b"fixture");
        let owners = Arc::new(PersonPortraitOwners::default());
        owners.configure(Some(digest), false);
        let rows = publish(&owners, digest);
        let key = rows[0]["artworkKey"].as_str().unwrap().to_owned();
        let admission = owners.admission(&key).unwrap();
        let internal = format!(
            "metadata-person-art-owner-v1:{}",
            hex(&admission.cache_identity())
        );
        let tmp = Temp::new();
        let store = Arc::new(ArtworkStore::new(Some(tmp.0.clone())));
        let legacy = "art:person:legacy".to_string();
        store.write_cached(
            &format!("url:{}", admission.identity.portrait_url),
            &portrait,
        );
        store.write_cached(&legacy, &portrait);
        for reserved in [&key, &internal, &legacy] {
            assert_eq!(
                store
                    .get_or_fetch_artwork(reserved, Some(&address))
                    .await
                    .unwrap_err()
                    .code,
                ErrorCode::Blocked
            );
        }
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        let permits = crate::artwork::hold_artwork_request_permits_for_test().await;
        use std::{future::Future, task::Poll};
        let mut queued =
            Box::pin(owners.portrait_with_admission(&admission, &store, &policy, &address));
        assert!(
            std::future::poll_fn(|cx| Poll::Ready(queued.as_mut().poll(cx).is_pending())).await
        );
        owners.revoke_tmdb();
        drop(permits);
        assert!(queued.await.unwrap().is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        owners.configure(Some(digest), false);
        let rows = publish(&owners, digest);
        let key = rows[0]["artworkKey"].as_str().unwrap().to_owned();
        let admission = owners.admission(&key).unwrap();
        let internal = format!(
            "metadata-person-art-owner-v1:{}",
            hex(&admission.cache_identity())
        );
        let p = owners.clone();
        let a = store.clone();
        let current = admission.clone();
        let url = address.clone();
        let test_policy = policy.clone();
        let held = tokio::spawn(async move {
            p.portrait_with_admission(&current, &a, &test_policy, &url)
                .await
                .unwrap()
        });
        tokio::time::timeout(Duration::from_secs(2), async {
            while hits.load(Ordering::SeqCst) == 0 {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let rows = publish(&owners, digest);
        assert!(held.await.unwrap().is_none());
        assert!(store.read_cached(&internal).is_none());
        let current = owners
            .admission(rows[0]["artworkKey"].as_str().unwrap())
            .unwrap();
        let actual = owners
            .portrait_with_admission(&current, &store, &policy, &address)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(actual.bytes, portrait);
        assert_eq!(actual.sha256, hex(&openssl::sha::sha256(&portrait)));
        let cold = ArtworkStore::new(Some(tmp.0.clone()));
        assert_eq!(
            owners
                .portrait(&current.handle, &cold)
                .await
                .unwrap()
                .unwrap(),
            actual
        );
        assert!(PersonPortraitOwners::default()
            .portrait(&current.handle, &cold)
            .await
            .unwrap()
            .is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 2);
    }
}
