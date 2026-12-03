use std::collections::HashMap;
use std::net::{IpAddr, SocketAddrV4};
use std::time::Duration;

use oxicast::{CastApp, CastClient, CastEvent, MediaInfo, MediaStatus, PlayerState, StreamType};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use tokio::time::{self, Instant};

use crate::{receiver_relay::ReceiverRelay, stream::Streams};

const CAST_PORT: u16 = 8009;
const MAX_RECEIVERS: usize = 32;
const DISCOVERY_WINDOW: Duration = Duration::from_secs(3);
const DISCOVERY_TTL: Duration = Duration::from_secs(90);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Device {
    id: String,
    name: String,
    model: Option<String>,
    ip: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Start {
    device_id: String,
    source: String,
    live: bool,
    position: Option<f64>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub(crate) enum Action {
    Status,
    Stop,
    Play,
    Pause,
    Seek(f64),
    Volume(u8),
    Mute(bool),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    state: &'static str,
    volume: u8,
    muted: bool,
    position: f64,
    duration: f64,
}

struct Session {
    client: CastClient,
    relay: ReceiverRelay,
    media_id: i32,
    monitor: JoinHandle<()>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.monitor.abort();
    }
}

#[derive(Default)]
pub(crate) struct GoogleCast {
    discovery: Mutex<HashMap<String, (SocketAddrV4, Instant)>>,
    session: Mutex<Option<Session>>,
}

impl GoogleCast {
    pub(crate) async fn discover(&self) -> Result<Vec<Device>, String> {
        let mut cache = self
            .discovery
            .try_lock()
            .map_err(|_| "Cast discovery is already running.")?;
        let mut scan = oxicast::discovery::discover(DISCOVERY_WINDOW)
            .map_err(|_| "Google Cast discovery is unavailable on this network.")?;
        let expires = Instant::now() + DISCOVERY_WINDOW + DISCOVERY_TTL;
        let mut devices = Vec::new();
        cache.clear();
        while devices.len() < MAX_RECEIVERS {
            let Ok(Some(device)) = time::timeout(DISCOVERY_WINDOW, scan.recv()).await else {
                break;
            };
            let IpAddr::V4(ip) = device.ip else { continue };
            if !ip.is_private()
                || device.port != CAST_PORT
                || !device
                    .capabilities
                    .contains(&oxicast::Capability::VideoOutput)
            {
                continue;
            }
            let id = format!("cast-{ip}");
            let name = clean_label(&device.name);
            if name.is_empty() || cache.contains_key(&id) {
                continue;
            }
            cache.insert(id.clone(), (SocketAddrV4::new(ip, device.port), expires));
            devices.push(Device {
                id,
                name,
                model: device.model.as_deref().map(clean_label),
                ip: ip.to_string(),
            });
        }
        Ok(devices)
    }

    pub(crate) async fn start(&self, streams: &Streams, input: Start) -> Result<Status, String> {
        if input.device_id.len() > 32
            || input.source.len() > 64
            || input.position.is_some_and(|value| !valid_position(value))
        {
            return Err("Invalid Cast playback request.".into());
        }
        let mut session = self
            .session
            .try_lock()
            .map_err(|_| "A Cast request is already running.")?;
        let receiver = self
            .discovery
            .try_lock()
            .ok()
            .and_then(|cache| cache.get(&input.device_id).copied())
            .filter(|(_, expiry)| *expiry > Instant::now())
            .map(|(address, _)| address)
            .ok_or("Scan again and select a Google Cast receiver.")?;
        if let Some(previous) = session.take() {
            stop(previous).await;
        }
        let client = CastClient::builder(receiver.ip().to_string(), receiver.port())
            .auto_reconnect(false)
            .connect_timeout(Duration::from_secs(5))
            .request_timeout(Duration::from_secs(12))
            .connect()
            .await
            .map_err(|_| "Could not connect to the selected Google Cast receiver.")?;
        let relay = match ReceiverRelay::open(streams, &input.source, receiver).await {
            Ok(relay) => relay,
            Err(error) => {
                let _ = client.close().await;
                return Err(error);
            }
        };
        if client
            .launch_app(&CastApp::DefaultMediaReceiver)
            .await
            .is_err()
        {
            drop(relay);
            let _ = client.close().await;
            return Err("Could not open the Google Cast media receiver.".into());
        }
        let media =
            MediaInfo::new(&relay.url, "application/x-mpegURL").stream_type(if input.live {
                StreamType::Live
            } else {
                StreamType::Buffered
            });
        let media_status = match client
            .load_media(
                &media,
                true,
                if input.live {
                    0.0
                } else {
                    input.position.unwrap_or(0.0)
                },
                None,
            )
            .await
        {
            Ok(status) if status.player_state != PlayerState::Idle && relay.is_running() => status,
            _ => {
                drop(relay);
                let _ = client.stop_and_close().await;
                return Err("The Google Cast receiver could not start this HLS stream.".into());
            }
        };
        let watch = client.clone();
        let relay_task = relay.abort_handle();
        let media_id = media_status.media_session_id;
        let monitor = tokio::spawn(async move {
            let mut expiry = time::interval(Duration::from_secs(1));
            loop {
                tokio::select! {
                    _ = expiry.tick() => {
                        if relay_task.is_finished() {
                            stop_if_current(&watch, media_id).await;
                            return;
                        }
                    }
                    event = watch.next_event() => match event {
                        None | Some(CastEvent::Disconnected(_) | CastEvent::HeartbeatTimeout | CastEvent::LoadFailed { .. }) => break,
                        Some(CastEvent::MediaSessionEnded { media_session_id, .. }) if media_session_id == media_id => break,
                        _ => {}
                    }
                }
            }
            relay_task.abort();
            let _ = watch.close().await;
        });
        let active = Session {
            client,
            relay,
            media_id,
            monitor,
        };
        let result = snapshot(&active, &media_status);
        *session = Some(active);
        Ok(result)
    }

    pub(crate) async fn control(&self, action: Action) -> Result<Option<Status>, String> {
        if matches!(action, Action::Stop) {
            if let Some(session) = self.session.lock().await.take() {
                stop(session).await;
            }
            return Ok(None);
        }
        let mut current = self
            .session
            .try_lock()
            .map_err(|_| "A Cast request is already running.")?;
        let Some(session) = current.as_ref() else {
            return Ok(None);
        };
        if !session.relay.is_running() || !session.client.is_connected() {
            if let Some(session) = current.take() {
                stop(session).await;
            }
            return Ok(None);
        }
        let client = &session.client;
        let response = match action {
            Action::Play => client.play().await.map(Some),
            Action::Pause => client.pause().await.map(Some),
            Action::Seek(position) if valid_position(position) => {
                client.seek(position).await.map(Some)
            }
            Action::Volume(value) if value <= 100 => client
                .set_volume(f32::from(value) / 100.0)
                .await
                .map(|_| None),
            Action::Mute(value) => client.set_muted(value).await.map(|_| None),
            Action::Status => Ok(None),
            _ => return Err("Invalid Cast playback control.".into()),
        };
        let observed = match response {
            Ok(observed) => observed.or_else(|| client.watch_media_status().borrow().clone()),
            Err(_) => {
                if let Some(session) = current.take() {
                    stop(session).await;
                }
                return Err("The Google Cast receiver stopped responding.".into());
            }
        };
        Ok(observed
            .filter(|status| status.media_session_id == session.media_id)
            .map(|status| snapshot(session, &status)))
    }
}

async fn stop(session: Session) {
    session.relay.abort_handle().abort();
    session.monitor.abort();
    stop_if_current(&session.client, session.media_id).await;
}

async fn stop_if_current(client: &CastClient, media_id: i32) {
    let owns_media = client
        .watch_media_status()
        .borrow()
        .as_ref()
        .is_none_or(|status| status.media_session_id == media_id);
    if owns_media {
        let _ = client.stop_and_close().await;
    } else {
        let _ = client.close().await;
    }
}

fn snapshot(session: &Session, media: &MediaStatus) -> Status {
    let volume = session
        .client
        .watch_receiver_status()
        .borrow()
        .as_ref()
        .map(|receiver| receiver.volume)
        .unwrap_or(media.volume);
    Status {
        state: match media.player_state {
            PlayerState::Playing => "playing",
            PlayerState::Paused => "paused",
            PlayerState::Idle => "idle",
            _ => "buffering",
        },
        volume: (volume.level.clamp(0.0, 1.0) * 100.0).round() as u8,
        muted: volume.muted,
        position: if valid_position(media.current_time) {
            media.current_time
        } else {
            0.0
        },
        duration: media
            .duration
            .filter(|value| valid_position(*value))
            .unwrap_or_default(),
    }
}

fn valid_position(value: f64) -> bool {
    (0.0..=86_400.0).contains(&value)
}

fn clean_label(value: &str) -> String {
    value
        .chars()
        .filter(|ch| !ch.is_control())
        .take(100)
        .collect::<String>()
        .trim()
        .into()
}
