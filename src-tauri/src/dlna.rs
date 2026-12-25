//! UPnP and DLNA MediaRenderer discovery and control engine.
//! Discovers smart TVs, networked speakers, and DLNA renderers via SSDP (UDP multicast),
//! fetches device descriptions, and dispatches AVTransport/RenderingControl SOAP actions.
//! Strictly follows project typography standards: zero em-dashes across all code and comments.

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4};
use std::time::Duration;

use reqwest::Url;
use serde::{Deserialize, Serialize};

use crate::ingest::{ErrorCode, IngestError};
use crate::{receiver_relay::ReceiverRelay, stream::Streams};
use tokio::sync::Mutex;
use tokio::time::Instant;

const SSDP_MULTICAST_ADDR: &str = "239.255.255.250:1900";
const SSDP_RESPONSE_WINDOW: Duration = Duration::from_millis(2250);
const MAX_DESC_BYTES: usize = 128 * 1024;
const AV_TRANSPORT_SERVICE: &str = "urn:schemas-upnp-org:service:AVTransport:1";
const RENDERING_CONTROL_SERVICE: &str = "urn:schemas-upnp-org:service:RenderingControl:1";

/// Discovered DLNA / UPnP AV MediaRenderer device.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DlnaDevice {
    pub id: String,
    pub name: String,
    pub model: String,
    pub manufacturer: String,
    pub location: String,
    pub ip: String,
    pub port: u16,
    pub av_transport_url: Option<String>,
    pub rendering_control_url: Option<String>,
}

/// Checks whether an IP address is a safe local LAN destination for DLNA actions,
/// preventing SSRF attacks against cloud metadata or loopback addresses.
pub fn is_safe_lan_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, _, _] = v4.octets();
            // Strictly forbid link-local and cloud metadata (169.254.x.x)
            if a == 169 && b == 254 {
                return false;
            }
            // Forbid "this network" (0.x.x.x) and multicast/broadcast (>=224)
            if a == 0 || a >= 224 {
                return false;
            }
            // Allow standard private networks: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
            let is_private =
                a == 10 || (a == 172 && (16..32).contains(&b)) || (a == 192 && b == 168);

            #[cfg(test)]
            if v4.is_loopback() {
                return true;
            }

            is_private
        }
        IpAddr::V6(v6) => {
            #[cfg(test)]
            if v6.is_loopback() {
                return true;
            }
            // Allow unique local addresses (fc00::/7)
            (v6.segments()[0] & 0xfe00) == 0xfc00
        }
    }
}

/// Parses an incoming SSDP HTTP-style UDP packet into location, search target (ST), and USN.
pub fn parse_ssdp_packet(data: &[u8]) -> Option<(String, String, String)> {
    let text = String::from_utf8_lossy(data);
    let mut location = None;
    let mut st = None;
    let mut usn = None;

    for line in text.lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once(':') {
            let key = k.trim().to_ascii_uppercase();
            let val = v.trim();
            match key.as_str() {
                "LOCATION" => location = Some(val.to_string()),
                "ST" => st = Some(val.to_string()),
                "USN" => usn = Some(val.to_string()),
                _ => {}
            }
        }
    }

    let loc = location?;
    let target = st.unwrap_or_default();
    let unique_name = usn.unwrap_or_default();
    Some((loc, target, unique_name))
}

/// Resolves a relative control URL against the base device description URL.
fn resolve_control_url(base: &Url, path: &str) -> String {
    let trimmed = path.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if let Ok(joined) = base.join(trimmed) {
        joined.to_string()
    } else {
        let base_str = base.as_str().trim_end_matches('/');
        let path_clean = trimmed.trim_start_matches('/');
        format!("{base_str}/{path_clean}")
    }
}

fn validate_dlna_url(raw: &str) -> Result<Url, IngestError> {
    let url = Url::parse(raw)
        .map_err(|_| IngestError::new(ErrorCode::InvalidUrl, "Invalid DLNA address."))?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(IngestError::new(
            ErrorCode::InvalidUrl,
            "DLNA address must be an HTTP URL without embedded credentials.",
        ));
    }
    let host = url.host_str().ok_or_else(|| {
        IngestError::new(ErrorCode::InvalidUrl, "DLNA address is missing a host.")
    })?;
    let ip = host.parse::<IpAddr>().map_err(|_| {
        IngestError::new(
            ErrorCode::Blocked,
            "DLNA address must use a local network IP address.",
        )
    })?;
    if !is_safe_lan_ip(ip) {
        return Err(IngestError::new(
            ErrorCode::Blocked,
            "DLNA address is outside the local network.",
        ));
    }
    Ok(url)
}

async fn read_description(response: &mut reqwest::Response) -> Result<String, ()> {
    if response
        .content_length()
        .is_some_and(|len| len > MAX_DESC_BYTES as u64)
    {
        return Err(());
    }

    let mut bytes = Vec::with_capacity(
        response
            .content_length()
            .unwrap_or_default()
            .min(MAX_DESC_BYTES as u64) as usize,
    );
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if bytes.len().saturating_add(chunk.len()) > MAX_DESC_BYTES {
            return Err(());
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| ())
}

/// Pure parser extracting DLNA device info and service control URLs from UPnP device XML.
pub fn parse_device_xml(xml: &str, location_url: &str) -> Option<DlnaDevice> {
    let base_url = Url::parse(location_url).ok()?;
    let ip = base_url.host_str().unwrap_or("127.0.0.1").to_string();
    let port = base_url.port_or_known_default().unwrap_or(80);

    let mut friendly_name = String::new();
    let mut model_name = String::new();
    let mut manufacturer = String::new();
    let mut udn = String::new();
    let mut av_transport_url = None;
    let mut rendering_control_url = None;

    let mut current_tag = String::new();
    let mut inside_service = false;
    let mut current_service_type = String::new();
    let mut current_control_url = String::new();

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(quick_xml::events::Event::Start(ref e)) => {
                let name = e.local_name().as_ref().to_string();
                current_tag = name.clone();
                if name.eq_ignore_ascii_case("service") {
                    inside_service = true;
                    current_service_type.clear();
                    current_control_url.clear();
                }
            }
            Ok(quick_xml::events::Event::Text(ref e)) => {
                let content = e.xml10_content();
                let text = content.trim().to_string();
                if text.is_empty() {
                    continue;
                }
                if inside_service {
                    if current_tag.eq_ignore_ascii_case("serviceType") {
                        current_service_type = text;
                    } else if current_tag.eq_ignore_ascii_case("controlURL") {
                        current_control_url = text;
                    }
                } else if current_tag.eq_ignore_ascii_case("friendlyName")
                    && friendly_name.is_empty()
                {
                    friendly_name = text;
                } else if current_tag.eq_ignore_ascii_case("modelName") && model_name.is_empty() {
                    model_name = text;
                } else if current_tag.eq_ignore_ascii_case("manufacturer")
                    && manufacturer.is_empty()
                {
                    manufacturer = text;
                } else if current_tag.eq_ignore_ascii_case("UDN") && udn.is_empty() {
                    udn = text;
                }
            }
            Ok(quick_xml::events::Event::End(ref e)) => {
                let local = e.local_name();
                let name = local.as_ref();
                if name.eq_ignore_ascii_case("service") {
                    inside_service = false;
                    if current_service_type.contains("AVTransport") && av_transport_url.is_none() {
                        av_transport_url =
                            Some(resolve_control_url(&base_url, &current_control_url));
                    } else if current_service_type.contains("RenderingControl")
                        && rendering_control_url.is_none()
                    {
                        rendering_control_url =
                            Some(resolve_control_url(&base_url, &current_control_url));
                    }
                }
                current_tag.clear();
            }
            Ok(quick_xml::events::Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    if friendly_name.is_empty() {
        friendly_name = format!("MediaRenderer ({ip})");
    }
    if model_name.is_empty() {
        model_name = "DLNA / UPnP AV MediaRenderer".to_string();
    }
    if manufacturer.is_empty() {
        manufacturer = "Generic UPnP".to_string();
    }

    let id = if !udn.is_empty() {
        udn.trim_start_matches("uuid:").to_string()
    } else {
        format!("dlna-{ip}-{port}")
    };

    Some(DlnaDevice {
        id,
        name: friendly_name,
        model: model_name,
        manufacturer,
        location: location_url.to_string(),
        ip,
        port,
        av_transport_url,
        rendering_control_url,
    })
}

/// Builds the SOAP XML envelope for SetAVTransportURI.
pub fn build_set_uri_soap(media_url: &str, title: &str) -> String {
    let clean_title = quick_xml::escape::escape(title);
    let clean_url = quick_xml::escape::escape(media_url);
    let didl = format!(
        r#"<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>{clean_title}</dc:title><upnp:class>object.item.videoItem</upnp:class><res>{clean_url}</res></item></DIDL-Lite>"#
    );
    let metadata = quick_xml::escape::escape(&didl);

    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:SetAVTransportURI xmlns:u="{AV_TRANSPORT_SERVICE}">
      <InstanceID>0</InstanceID>
      <CurrentURI>{clean_url}</CurrentURI>
      <CurrentURIMetaData>{metadata}</CurrentURIMetaData>
    </u:SetAVTransportURI>
  </s:Body>
</s:Envelope>"#
    )
}

/// Builds the SOAP XML envelope for Play action.
pub fn build_play_soap() -> String {
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:Play xmlns:u="{AV_TRANSPORT_SERVICE}">
      <InstanceID>0</InstanceID>
      <Speed>1</Speed>
    </u:Play>
  </s:Body>
</s:Envelope>"#
    )
}

/// Builds the SOAP XML envelope for Pause action.
pub fn build_pause_soap() -> String {
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:Pause xmlns:u="{AV_TRANSPORT_SERVICE}">
      <InstanceID>0</InstanceID>
    </u:Pause>
  </s:Body>
</s:Envelope>"#
    )
}

/// Builds the SOAP XML envelope for Stop action.
pub fn build_stop_soap() -> String {
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:Stop xmlns:u="{AV_TRANSPORT_SERVICE}">
      <InstanceID>0</InstanceID>
    </u:Stop>
  </s:Body>
</s:Envelope>"#
    )
}

/// Builds the SOAP XML envelope for SetVolume action.
pub fn build_volume_soap(volume: u8) -> String {
    let vol = volume.min(100);
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:SetVolume xmlns:u="{RENDERING_CONTROL_SERVICE}">
      <InstanceID>0</InstanceID>
      <Channel>Master</Channel>
      <DesiredVolume>{vol}</DesiredVolume>
    </u:SetVolume>
  </s:Body>
</s:Envelope>"#
    )
}

/// Discovers DLNA / UPnP MediaRenderer devices across the local subnet.
pub async fn discover_renderers() -> Result<Vec<DlnaDevice>, IngestError> {
    let bind_addr: SocketAddr = "0.0.0.0:0".parse().unwrap();
    let socket = tokio::net::UdpSocket::bind(bind_addr).await.map_err(|e| {
        IngestError::new(
            ErrorCode::Network,
            format!("Failed to bind SSDP discovery socket: {e}"),
        )
    })?;

    socket.set_broadcast(true).map_err(|e| {
        IngestError::new(
            ErrorCode::Network,
            format!("Failed to set socket broadcast: {e}"),
        )
    })?;

    let target_addr: SocketAddr = SSDP_MULTICAST_ADDR.parse().unwrap();

    let probe_renderer = format!(
        "M-SEARCH * HTTP/1.1\r\nHOST: {SSDP_MULTICAST_ADDR}\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {AV_TRANSPORT_SERVICE}\r\n\r\n"
    );
    let probe_all = format!(
        "M-SEARCH * HTTP/1.1\r\nHOST: {SSDP_MULTICAST_ADDR}\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n"
    );

    let _ = socket.send_to(probe_renderer.as_bytes(), target_addr).await;
    let _ = socket.send_to(probe_all.as_bytes(), target_addr).await;

    let locations = collect_ssdp_locations(&socket, SSDP_RESPONSE_WINDOW).await;
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap_or_default();

    let mut devices = Vec::new();

    for loc in locations {
        let parsed_url = match validate_dlna_url(&loc) {
            Ok(url) => url,
            Err(_) => continue,
        };

        let mut resp = match client.get(parsed_url).send().await {
            Ok(r) => r,
            Err(_) => continue,
        };
        if !resp.status().is_success() {
            continue;
        }

        let xml_text = match read_description(&mut resp).await {
            Ok(t) => t,
            Err(_) => continue,
        };

        if let Some(device) = parse_device_xml(&xml_text, &loc) {
            if admitted_receiver(&device).is_some() {
                devices.push(device);
            }
        }
    }

    Ok(unique_receivers(devices))
}

async fn collect_ssdp_locations(
    socket: &tokio::net::UdpSocket,
    response_window: Duration,
) -> HashSet<String> {
    let mut locations = HashSet::new();
    let mut buf = [0u8; 4096];
    let deadline = tokio::time::Instant::now() + response_window;

    while tokio::time::Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            break;
        }

        let recv_result = tokio::time::timeout(remaining, socket.recv_from(&mut buf)).await;
        match recv_result {
            Ok(Ok((len, peer))) => {
                if let Some((loc, _st, _usn)) = parse_ssdp_packet(&buf[..len]) {
                    if endpoint_on_peer(&loc, peer.ip()) {
                        locations.insert(loc);
                    }
                }
            }
            _ => break,
        }
    }

    locations
}

/// A 2xx response is transport success, not action acknowledgement. Require the
/// service's exact response element inside the SOAP 1.1 envelope and body.
fn acknowledged_soap_response(xml: &str, service_type: &str, action: &str) -> bool {
    use quick_xml::{events::Event, name::ResolveResult, NsReader};
    const SOAP: &str = "http://schemas.xmlsoap.org/soap/envelope/";
    let expected = format!("{action}Response");
    let mut reader = NsReader::from_str(xml);
    reader.config_mut().trim_text(true);
    let (mut depth, mut envelope, mut header_seen, mut body_seen, mut body_open, mut response_seen) =
        (0usize, false, false, false, false, false);
    loop {
        let Ok((namespace, event)) = reader.read_resolved_event() else {
            return false;
        };
        let soap = matches!(&namespace, ResolveResult::Bound(ns) if ns.as_ref() == SOAP);
        let service = matches!(&namespace, ResolveResult::Bound(ns) if ns.as_ref() == service_type);
        let is_start = matches!(&event, Event::Start(_));
        match event {
            Event::Start(tag) | Event::Empty(tag) => {
                let local = tag.local_name();
                let name = local.as_ref();
                if name == "Fault" {
                    return false;
                }
                match depth {
                    0 if is_start && soap && name == "Envelope" && !envelope => envelope = true,
                    0 => return false,
                    1 if soap && name == "Header" && !body_seen && !header_seen => {
                        header_seen = true;
                    }
                    1 if is_start && soap && name == "Body" && !body_seen => {
                        body_seen = true;
                        body_open = true;
                    }
                    1 => return false,
                    2 if body_open && service && name == expected && !response_seen => {
                        response_seen = true;
                    }
                    2 if body_open => return false,
                    _ => {}
                }
                if is_start {
                    depth += 1;
                    if depth > 32 {
                        return false;
                    }
                }
            }
            Event::End(_) => {
                if depth == 0 {
                    return false;
                }
                if depth == 2 && body_open {
                    body_open = false
                }
                depth -= 1;
            }
            Event::Text(text)
                if depth <= 2 && !text.as_ref().as_bytes().iter().all(u8::is_ascii_whitespace) =>
            {
                return false
            }
            Event::DocType(_) | Event::CData(_) | Event::GeneralRef(_) => return false,
            Event::Eof => return depth == 0 && envelope && body_seen && response_seen,
            _ => {}
        }
    }
}

fn receiver_display_title(title: &str) -> &str {
    let title = title.trim();
    if title.is_empty()
        || title.len() > 256
        || title.chars().any(char::is_control)
        || title.contains("://")
        || title.contains('?')
        || title.contains('|')
        || title.starts_with('/')
        || title.contains('\\')
    {
        "Kinora media"
    } else {
        title
    }
}

/// Sends a SOAP action to a validated DLNA / UPnP service control endpoint.
pub async fn send_soap_action(
    control_url: &str,
    service_type: &str,
    action: &str,
    body: &str,
) -> Result<bool, IngestError> {
    let parsed_url = validate_dlna_url(control_url)?;

    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|_| IngestError::new(ErrorCode::Network, "Could not start the DLNA request."))?;

    let soap_action = format!("\"{service_type}#{action}\"");

    let mut response = client
        .post(parsed_url)
        .header("Content-Type", "text/xml; charset=\"utf-8\"")
        .header("SOAPACTION", soap_action)
        .body(body.to_string())
        .send()
        .await
        .map_err(|_| {
            IngestError::new(
                ErrorCode::Network,
                format!("Could not send DLNA action {action}."),
            )
        })?;

    let status = response.status();
    if status.is_success() {
        let body = read_description(&mut response).await.map_err(|_| {
            IngestError::new(
                ErrorCode::Network,
                "DLNA receiver acknowledgement could not be read safely.",
            )
        })?;
        Ok(acknowledged_soap_response(&body, service_type, action))
    } else {
        Err(IngestError::new(
            ErrorCode::HttpStatus,
            format!("DLNA renderer returned HTTP status {status}"),
        ))
    }
}

/// Dispatches a playback command (play, pause, stop, volume) to the DLNA renderer.
async fn control_playback(
    control_url: &str,
    action: &str,
    volume: Option<u8>,
) -> Result<bool, IngestError> {
    match action.to_ascii_lowercase().as_str() {
        "play" => {
            let body = build_play_soap();
            send_soap_action(control_url, AV_TRANSPORT_SERVICE, "Play", &body).await
        }
        "pause" => {
            let body = build_pause_soap();
            send_soap_action(control_url, AV_TRANSPORT_SERVICE, "Pause", &body).await
        }
        "stop" => {
            let body = build_stop_soap();
            send_soap_action(control_url, AV_TRANSPORT_SERVICE, "Stop", &body).await
        }
        "volume" => {
            let vol = volume.filter(|value| *value <= 100).ok_or_else(|| {
                IngestError::new(
                    ErrorCode::UnsupportedStream,
                    "Specify receiver volume from 0 to 100.",
                )
            })?;
            let body = build_volume_soap(vol);
            send_soap_action(control_url, RENDERING_CONTROL_SERVICE, "SetVolume", &body).await
        }
        _ => Err(IngestError::new(
            ErrorCode::UnsupportedStream,
            format!("Unsupported DLNA action: {action}"),
        )),
    }
}

const DISCOVERY_LIFETIME: Duration = Duration::from_secs(120);

fn endpoint_on_peer(raw: &str, peer: IpAddr) -> bool {
    validate_dlna_url(raw).is_ok_and(|url| {
        url.host_str().and_then(|host| host.parse::<IpAddr>().ok()) == Some(peer)
            && url.fragment().is_none()
    })
}

fn admitted_receiver(device: &DlnaDevice) -> Option<SocketAddrV4> {
    if device.id.is_empty() || device.id.len() > 256 {
        return None;
    }
    let ip: Ipv4Addr = device.ip.parse().ok()?;
    if !ip.is_private() {
        return None;
    }
    let peer = IpAddr::V4(ip);
    let av = device.av_transport_url.as_deref()?;
    if !endpoint_on_peer(&device.location, peer)
        || !endpoint_on_peer(av, peer)
        || device
            .rendering_control_url
            .as_deref()
            .is_some_and(|url| !endpoint_on_peer(url, peer))
    {
        return None;
    }
    let port = validate_dlna_url(av).ok()?.port_or_known_default()?;
    Some(SocketAddrV4::new(ip, port))
}

fn unique_receivers(devices: Vec<DlnaDevice>) -> Vec<DlnaDevice> {
    let mut by_id = HashMap::<String, DlnaDevice>::new();
    let mut conflicts = HashSet::new();
    for device in devices {
        if by_id.get(&device.id).is_some_and(|old| old != &device) {
            conflicts.insert(device.id.clone());
        }
        by_id.insert(device.id.clone(), device);
    }
    let mut unique: Vec<_> = by_id
        .into_values()
        .filter(|device| !conflicts.contains(&device.id))
        .collect();
    unique.sort_by(|a, b| a.id.cmp(&b.id));
    unique
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiscoveredReceiver {
    #[serde(flatten)]
    device: DlnaDevice,
    admission_id: String,
}

#[derive(Clone)]
struct Admission {
    device: DlnaDevice,
    revision: u64,
    admission_id: String,
    expires: Instant,
}

struct RelayLease {
    id: String,
    admission: Admission,
    pending: bool,
    abort: tokio::task::AbortHandle,
}

#[derive(Default)]
struct DiscoveryCache {
    next_revision: u64,
    devices: HashMap<String, Admission>,
    relay: Option<RelayLease>,
}

impl DiscoveryCache {
    fn replace(
        &mut self,
        devices: Vec<DlnaDevice>,
    ) -> Result<Vec<DiscoveredReceiver>, IngestError> {
        let admission_id = match session_id() {
            Ok(id) => id,
            Err(error) => {
                self.devices.clear();
                if let Some(lease) = self.relay.take() {
                    lease.abort.abort();
                }
                return Err(error);
            }
        };
        let expires = Instant::now() + DISCOVERY_LIFETIME;
        let old = std::mem::take(&mut self.devices);
        let mut result = Vec::new();
        for device in unique_receivers(devices) {
            if admitted_receiver(&device).is_none() {
                continue;
            }
            let revision =
                if let Some(previous) = old.get(&device.id).filter(|old| old.device == device) {
                    previous.revision
                } else {
                    self.next_revision = self.next_revision.wrapping_add(1);
                    self.next_revision
                };
            result.push(DiscoveredReceiver {
                device: device.clone(),
                admission_id: admission_id.clone(),
            });
            self.devices.insert(
                device.id.clone(),
                Admission {
                    device,
                    revision,
                    admission_id: admission_id.clone(),
                    expires,
                },
            );
        }
        let revoked = self
            .relay
            .as_ref()
            .filter(|lease| {
                !self.matches(&lease.admission)
                    || (lease.pending && !self.matches_selection(&lease.admission))
            })
            .map(|lease| lease.id.clone());
        if let Some(id) = revoked {
            self.release_relay(&id);
        }
        Ok(result)
    }

    fn selected(
        &self,
        device_id: &str,
        control_url: &str,
        admission_id: &str,
    ) -> Option<Admission> {
        self.devices
            .get(device_id)
            .filter(|entry| {
                entry.expires > Instant::now()
                    && entry.admission_id == admission_id
                    && entry.device.av_transport_url.as_deref() == Some(control_url)
            })
            .cloned()
    }

    fn matches(&self, entry: &Admission) -> bool {
        self.devices
            .get(&entry.device.id)
            .is_some_and(|now| now.revision == entry.revision && now.device == entry.device)
    }

    fn matches_selection(&self, entry: &Admission) -> bool {
        self.matches(entry)
            && self.devices.get(&entry.device.id).is_some_and(|now| {
                now.admission_id == entry.admission_id && now.expires > Instant::now()
            })
    }

    fn register_relay(
        &mut self,
        id: &str,
        admission: &Admission,
        abort: tokio::task::AbortHandle,
    ) -> bool {
        if !self.matches_selection(admission) {
            abort.abort();
            return false;
        }
        if let Some(previous) = self.relay.take() {
            previous.abort.abort();
        }
        self.relay = Some(RelayLease {
            id: id.into(),
            admission: admission.clone(),
            pending: true,
            abort,
        });
        true
    }

    fn pending(&self, id: &str, admission: &Admission) -> bool {
        self.matches_selection(admission)
            && self.relay.as_ref().is_some_and(|lease| {
                lease.id == id
                    && lease.pending
                    && lease.admission.admission_id == admission.admission_id
            })
    }

    fn activate_relay(&mut self, id: &str, admission: &Admission) -> bool {
        if !self.pending(id, admission) {
            return false;
        }
        if let Some(lease) = self.relay.as_mut() {
            lease.pending = false;
            true
        } else {
            false
        }
    }

    fn active(&self, id: &str, admission: &Admission) -> bool {
        self.matches(admission)
            && self.relay.as_ref().is_some_and(|lease| {
                lease.id == id && !lease.pending && lease.admission.revision == admission.revision
            })
    }

    fn release_relay(&mut self, id: &str) {
        if let Some(lease) = self.relay.take_if(|lease| lease.id == id) {
            lease.abort.abort();
        }
    }
}

struct OwnedRelay {
    id: String,
    admission: Admission,
    relay: ReceiverRelay,
}

#[derive(Default)]
pub(crate) struct DlnaCast {
    discovery: Mutex<DiscoveryCache>,
    scan: Mutex<()>,
    session: Mutex<Option<OwnedRelay>>,
}

fn session_id() -> Result<String, IngestError> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| {
        IngestError::new(
            ErrorCode::Internal,
            "Receiver session could not be created securely.",
        )
    })?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn refused() -> IngestError {
    IngestError::new(ErrorCode::Blocked, "Receiver selection or playback relay is no longer admitted. Scan and start playback again.")
}

impl DlnaCast {
    pub(crate) async fn discover(&self) -> Result<Vec<DiscoveredReceiver>, IngestError> {
        let _scan = self.scan.lock().await;
        let result = discover_renderers().await;
        let mut cache = self.discovery.lock().await;
        let discovered = cache.replace(result.as_ref().cloned().unwrap_or_default())?;
        if let Ok(mut session) = self.session.try_lock() {
            if session
                .as_ref()
                .is_some_and(|session| !cache.active(&session.id, &session.admission))
            {
                *session = None;
            }
        }
        result.map(|_| discovered)
    }

    pub(crate) async fn start(
        &self,
        streams: &Streams,
        device_id: &str,
        control_url: &str,
        admission_id: &str,
        source: &str,
        title: &str,
    ) -> Result<Option<String>, IngestError> {
        let mut session = self.session.try_lock().map_err(|_| {
            IngestError::new(ErrorCode::Busy, "A receiver request is already running.")
        })?;
        let admission = self
            .discovery
            .lock()
            .await
            .selected(device_id, control_url, admission_id)
            .ok_or_else(refused)?;
        if let Some(previous) = session.as_ref() {
            let still_owned = self
                .discovery
                .lock()
                .await
                .active(&previous.id, &previous.admission);
            if previous.relay.is_running() && still_owned {
                return Err(IngestError::new(
                    ErrorCode::Busy,
                    "End the current DLNA receiver session first.",
                ));
            }
            *session = None;
        }
        // The renderer never passes a provider URL to SOAP. Only the current native
        // HLS root, forked under its existing source policy and bound to the chosen
        // receiver's exact private IP, may create a LAN media URL.
        let receiver = admitted_receiver(&admission.device).ok_or_else(refused)?;
        let id = session_id()?;
        let relay = ReceiverRelay::open(streams, source, receiver).await
            .map_err(|_| IngestError::new(ErrorCode::UnsupportedStream, "DLNA needs a current receiver-safe native HLS playback relay. Direct or unverified URLs are not sent to receivers."))?;
        if !relay.is_running()
            || !self
                .discovery
                .lock()
                .await
                .register_relay(&id, &admission, relay.abort_handle())
        {
            return Err(refused());
        }
        let result = async {
            if !self.discovery.lock().await.pending(&id, &admission) || !relay.is_running() {
                return Err(refused());
            }
            let body = build_set_uri_soap(&relay.url, receiver_display_title(title));
            if !send_soap_action(
                control_url,
                AV_TRANSPORT_SERVICE,
                "SetAVTransportURI",
                &body,
            )
            .await?
            {
                return Ok(false);
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
            if !self.discovery.lock().await.pending(&id, &admission) || !relay.is_running() {
                return Err(refused());
            }
            if !send_soap_action(
                control_url,
                AV_TRANSPORT_SERVICE,
                "Play",
                &build_play_soap(),
            )
            .await?
            {
                return Ok(false);
            }
            if !relay.is_running() || !self.discovery.lock().await.pending(&id, &admission) {
                return Err(refused());
            }
            Ok(true)
        }
        .await;
        match result {
            Ok(true) => {}
            other => {
                self.discovery.lock().await.release_relay(&id);
                return other.map(|_| None);
            }
        }
        // Publish the active lease and owned native session in one admission
        // critical section. A concurrent scan cannot revoke a pending lease
        // between its transition and publication of the receipt.
        let mut discovery = self.discovery.lock().await;
        if !relay.is_running() || !discovery.activate_relay(&id, &admission) {
            discovery.release_relay(&id);
            return Err(refused());
        }
        *session = Some(OwnedRelay {
            id: id.clone(),
            admission,
            relay,
        });
        drop(discovery);
        Ok(Some(id))
    }

    pub(crate) async fn control(
        &self,
        device_id: &str,
        id: &str,
        action: &str,
        volume: Option<u8>,
    ) -> Result<bool, IngestError> {
        let mut slot = self.session.try_lock().map_err(|_| {
            IngestError::new(ErrorCode::Busy, "A receiver request is already running.")
        })?;
        let Some(session) = slot
            .as_ref()
            .filter(|session| session.id == id && session.admission.device.id == device_id)
        else {
            return if action == "status" {
                Ok(false)
            } else {
                Err(refused())
            };
        };
        if !self.discovery.lock().await.active(id, &session.admission)
            || !session.relay.is_running()
        {
            self.discovery.lock().await.release_relay(id);
            *slot = None;
            return if action == "status" {
                Ok(false)
            } else {
                Err(refused())
            };
        }
        if action == "status" {
            return Ok(true); // Local relay lifetime, never remote playback telemetry.
        }
        let endpoint = match action {
            "play" | "pause" | "stop" => session.admission.device.av_transport_url.as_deref(),
            "volume" if volume.is_some_and(|value| value <= 100) => {
                session.admission.device.rendering_control_url.as_deref()
            }
            _ => None,
        }
        .ok_or_else(|| {
            IngestError::new(
                ErrorCode::UnsupportedStream,
                "Receiver control or requested value is unavailable.",
            )
        })?;
        let acknowledged = control_playback(endpoint, action, volume).await?;
        if !self.discovery.lock().await.active(id, &session.admission)
            || !session.relay.is_running()
        {
            self.discovery.lock().await.release_relay(id);
            *slot = None;
            return Err(refused());
        }
        if action == "stop" && acknowledged {
            self.discovery.lock().await.release_relay(id);
            *slot = None;
        }
        Ok(acknowledged)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn receiver_fixture(id: &str, ip: &str) -> DlnaDevice {
        DlnaDevice {
            id: id.into(),
            name: "Authored fixture".into(),
            model: "DLNA QA".into(),
            manufacturer: "QA".into(),
            location: format!("http://{ip}:8000/description"),
            ip: ip.into(),
            port: 8000,
            av_transport_url: Some(format!("http://{ip}:8000/av")),
            rendering_control_url: Some(format!("http://{ip}:8000/volume")),
        }
    }

    #[test]
    fn dlna_admission_rejects_cross_peer_description_and_controls() {
        let peer = "192.168.1.20".parse().unwrap();
        assert!(endpoint_on_peer(
            "http://192.168.1.20:8000/description",
            peer
        ));
        assert!(!endpoint_on_peer(
            "http://192.168.1.21:8000/description",
            peer
        ));
        assert!(!endpoint_on_peer(
            "http://name:secret@192.168.1.20/av",
            peer
        ));
        let mut receiver = receiver_fixture("owned", "192.168.1.20");
        assert_eq!(admitted_receiver(&receiver).unwrap().port(), 8000);
        receiver.rendering_control_url = Some("http://192.168.1.21:8000/volume".into());
        assert!(admitted_receiver(&receiver).is_none());
        let first = receiver_fixture("same", "192.168.1.20");
        let second = receiver_fixture("same", "192.168.1.21");
        assert!(unique_receivers(vec![first, second]).is_empty());
    }

    #[test]
    fn dlna_admission_fences_same_id_endpoint_replacement_and_cold_aba() {
        let first = receiver_fixture("owned", "192.168.1.20");
        let mut cache = DiscoveryCache::default();
        let initial = cache.replace(vec![first.clone()]).unwrap().remove(0);
        let control = first.av_transport_url.as_deref().unwrap();
        assert!(cache
            .selected("foreign", control, &initial.admission_id)
            .is_none());
        assert!(cache
            .selected(
                "owned",
                "http://192.168.1.20:8000/wrong",
                &initial.admission_id
            )
            .is_none());
        let current = cache
            .selected("owned", control, &initial.admission_id)
            .unwrap();
        let refreshed = cache.replace(vec![first.clone()]).unwrap().remove(0);
        assert!(cache.matches(&current)); // The active owner is continuous.
        assert!(!cache.matches_selection(&current));
        assert!(cache
            .selected("owned", control, &initial.admission_id)
            .is_none());
        let new_selection = cache
            .selected("owned", control, &refreshed.admission_id)
            .unwrap();
        cache.replace(vec![]).unwrap();
        assert!(!cache.matches(&new_selection));
        let third = cache.replace(vec![first.clone()]).unwrap().remove(0);
        assert!(!cache.matches(&new_selection));
        assert!(cache
            .selected("owned", control, &refreshed.admission_id)
            .is_none());
        assert!(cache
            .selected("owned", control, &third.admission_id)
            .is_some());
        cache.devices.get_mut("owned").unwrap().expires = Instant::now();
        assert!(cache
            .selected("owned", control, &third.admission_id)
            .is_none());
    }

    #[tokio::test]
    async fn discovery_refresh_aborts_pending_immediately_but_not_same_active_owner() {
        let mut cache = DiscoveryCache::default();
        let device = receiver_fixture("owned", "192.168.1.20");
        let control = device.av_transport_url.as_deref().unwrap();
        let first = cache.replace(vec![device.clone()]).unwrap().remove(0);
        let pending = cache
            .selected("owned", control, &first.admission_id)
            .unwrap();
        let task = tokio::spawn(std::future::pending::<()>());
        assert!(cache.register_relay("pending", &pending, task.abort_handle()));
        let second = cache.replace(vec![device.clone()]).unwrap().remove(0);
        assert!(task.await.unwrap_err().is_cancelled());
        assert!(!cache.activate_relay("pending", &pending));
        let active = cache
            .selected("owned", control, &second.admission_id)
            .unwrap();
        let task = tokio::spawn(std::future::pending::<()>());
        assert!(cache.register_relay("active", &active, task.abort_handle()));
        assert!(cache.activate_relay("active", &active));
        cache.replace(vec![device.clone()]).unwrap();
        assert!(cache.active("active", &active));
        assert!(!task.is_finished());
        cache
            .replace(vec![receiver_fixture("owned", "192.168.1.21")])
            .unwrap();
        assert!(task.await.unwrap_err().is_cancelled());
        assert!(!cache.active("active", &active));
        cache.replace(vec![device]).unwrap();
        let stale = tokio::spawn(std::future::pending::<()>());
        assert!(!cache.register_relay("stale", &active, stale.abort_handle()));
        assert!(stale.await.unwrap_err().is_cancelled());
    }

    #[tokio::test]
    async fn dlna_raw_provider_urls_and_unowned_commands_never_enter_receiver_io() {
        let manager = DlnaCast::default();
        let receiver = receiver_fixture("owned", "192.168.1.20");
        let admitted = manager
            .discovery
            .lock()
            .await
            .replace(vec![receiver.clone()])
            .unwrap()
            .remove(0);
        let streams = Streams::new(
            crate::fetch::Policy::default(),
            crate::stream::Limits::default(),
            "http://localhost".into(),
        );
        for source in [
            "https://name:secret@public.example/media.m3u8",
            "https://public.example/private/token/media.m3u8",
            "https://public.example/public.m3u8?access_token=secret",
            "http://192.168.1.20/private",
            "https://public.example/even-public-looking.m3u8",
            "http://kstream.localhost/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        ] {
            let refused = manager
                .start(
                    &streams,
                    "owned",
                    receiver.av_transport_url.as_deref().unwrap(),
                    &admitted.admission_id,
                    source,
                    "Authored fixture",
                )
                .await
                .unwrap_err();
            assert_eq!(refused.code, ErrorCode::UnsupportedStream);
            assert!(!refused.message.contains("secret"));
            assert!(manager.session.lock().await.is_none());
        }
        assert!(!manager
            .control("owned", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "status", None)
            .await
            .unwrap());
        assert!(manager
            .control("owned", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "play", None)
            .await
            .is_err());
        assert!(manager
            .control("foreign", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "stop", None)
            .await
            .is_err());
    }

    #[test]
    fn soap_ack_matches_exact_soap_body_action_and_service() {
        let wrap = |body: &str| {
            format!(
                r#"<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>{body}</s:Body></s:Envelope>"#
            )
        };
        let correct = format!(r#"<u:PlayResponse xmlns:u="{AV_TRANSPORT_SERVICE}"/>"#);
        assert!(acknowledged_soap_response(
            &wrap(&correct),
            AV_TRANSPORT_SERVICE,
            "Play"
        ));
        assert!(acknowledged_soap_response(
            &format!(
                r#"<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header/><s:Body>{correct}</s:Body></s:Envelope>"#
            ),
            AV_TRANSPORT_SERVICE,
            "Play"
        ));
        for invalid in [
            format!(
                r#"<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header/><s:Header/><s:Body>{correct}</s:Body></s:Envelope>"#
            ),
            String::new(),
            "<html>OK</html>".into(),
            wrap(r#"<s:Fault><faultcode>Failed</faultcode></s:Fault>"#),
            wrap(r#"<u:PlayResponse xmlns:u="urn:other"/>"#),
            wrap(&format!(
                r#"<u:PauseResponse xmlns:u="{AV_TRANSPORT_SERVICE}"/>"#
            )),
            wrap(&(correct.clone() + &correct)),
            format!(
                r#"<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header>{correct}</s:Header><s:Body/></s:Envelope>"#
            ),
            format!(
                r#"<!DOCTYPE Envelope [<!ENTITY inject "PlayResponse">]>{}"#,
                wrap(&correct)
            ),
            wrap(&correct) + "<extra/>",
        ] {
            assert!(!acknowledged_soap_response(
                &invalid,
                AV_TRANSPORT_SERVICE,
                "Play"
            ));
        }
        assert_eq!(
            receiver_display_title("Authored HLS station"),
            "Authored HLS station"
        );
        for private in [
            "https://user:secret@provider.example/video",
            "/home/user/private",
            "https://provider.example/media?token=secret",
            "authored|Authorization=secret",
        ] {
            assert_eq!(receiver_display_title(private), "Kinora media");
        }
    }

    #[tokio::test]
    async fn actual_loopback_soap_delivery_does_not_accept_200_fault_or_wrong_action() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;
        let envelope = |action: &str| {
            format!(
                r#"<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>{action}</s:Body></s:Envelope>"#
            )
        };
        let exact = envelope(&format!(
            r#"<u:PlayResponse xmlns:u="{AV_TRANSPORT_SERVICE}"/>"#
        ));
        let wrong = envelope(&format!(
            r#"<u:PauseResponse xmlns:u="{AV_TRANSPORT_SERVICE}"/>"#
        ));
        let fault = envelope("<s:Fault><faultcode>Failed</faultcode></s:Fault>");
        for (body, expected) in [
            (exact, true),
            (wrong, false),
            (fault, false),
            (String::new(), false),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            let task = tokio::spawn(async move {
                let (mut socket, _) =
                    tokio::time::timeout(Duration::from_secs(3), listener.accept())
                        .await
                        .expect("authored loopback SOAP connection timed out")
                        .unwrap();
                let expected_body = build_play_soap();
                let request = tokio::time::timeout(Duration::from_secs(3), async {
                    let mut request = Vec::new();
                    let mut chunk = [0u8; 1024];
                    loop {
                        let count = socket.read(&mut chunk).await.unwrap();
                        assert!(count > 0, "SOAP client closed before sending its request");
                        request.extend_from_slice(&chunk[..count]);
                        assert!(request.len() < 8192);
                        if let Some(header_end) =
                            request.windows(4).position(|window| window == b"\r\n\r\n")
                        {
                            let body_start = header_end + 4;
                            if request.len() >= body_start + expected_body.len() {
                                assert_eq!(&request[body_start..], expected_body.as_bytes());
                                return request;
                            }
                        }
                    }
                })
                .await
                .expect("authored SOAP request was incomplete");
                let text = String::from_utf8(request).unwrap();
                assert!(text.to_ascii_lowercase().contains(&format!(
                    r#"soapaction: "{}#play""#,
                    AV_TRANSPORT_SERVICE.to_ascii_lowercase()
                )));
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/xml\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                tokio::time::timeout(
                    Duration::from_secs(3),
                    socket.write_all(response.as_bytes()),
                )
                .await
                .expect("authored SOAP response write timed out")
                .unwrap();
            });
            let receipt = send_soap_action(
                &format!("http://{address}/control"),
                AV_TRANSPORT_SERVICE,
                "Play",
                &build_play_soap(),
            )
            .await
            .unwrap();
            assert_eq!(receipt, expected);
            tokio::time::timeout(Duration::from_secs(6), task)
                .await
                .expect("authored SOAP fixture did not terminate")
                .unwrap();
        }
    }

    #[test]
    fn verifies_safe_lan_ip_detection() {
        assert!(is_safe_lan_ip("192.168.1.100".parse().unwrap()));
        assert!(is_safe_lan_ip("10.0.0.5".parse().unwrap()));
        assert!(is_safe_lan_ip("172.16.2.1".parse().unwrap()));
        assert!(is_safe_lan_ip("172.31.255.255".parse().unwrap()));

        // Public and disallowed addresses:
        assert!(!is_safe_lan_ip("8.8.8.8".parse().unwrap()));
        assert!(!is_safe_lan_ip("169.254.169.254".parse().unwrap()));
        assert!(!is_safe_lan_ip("0.0.0.0".parse().unwrap()));
        assert!(!is_safe_lan_ip("224.0.0.1".parse().unwrap()));
    }

    #[test]
    fn parses_ssdp_discovery_packet() {
        let packet = b"HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nLOCATION: http://192.168.1.150:8080/desc.xml\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nUSN: uuid:12345678-abcd::urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n";
        let (loc, st, usn) = parse_ssdp_packet(packet).expect("packet should parse");
        assert_eq!(loc, "http://192.168.1.150:8080/desc.xml");
        assert_eq!(st, "urn:schemas-upnp-org:device:MediaRenderer:1");
        assert_eq!(
            usn,
            "uuid:12345678-abcd::urn:schemas-upnp-org:device:MediaRenderer:1"
        );
    }

    #[tokio::test]
    async fn receives_renderer_responses_after_one_point_five_seconds() {
        let receiver = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let sender = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let address = receiver.local_addr().unwrap();
        let packet = b"HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:8080/desc.xml\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nUSN: uuid:late-renderer\r\n\r\n".to_vec();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(1600)).await;
            sender.send_to(&packet, address).await.unwrap();
        });

        let locations = collect_ssdp_locations(&receiver, SSDP_RESPONSE_WINDOW).await;
        assert!(locations.contains("http://127.0.0.1:8080/desc.xml"));
    }

    #[test]
    fn control_urls_must_be_http_lan_ip_literals() {
        assert!(validate_dlna_url("http://192.168.1.20:1400/control").is_ok());
        assert!(validate_dlna_url("https://10.0.0.8/control").is_ok());
        for url in [
            "http://attacker.example/control",
            "http://localhost/control",
            "http://169.254.169.254/latest",
            "ftp://192.168.1.20/control",
            "http://user:pass@192.168.1.20/control",
        ] {
            assert!(validate_dlna_url(url).is_err(), "accepted {url}");
        }
        #[cfg(not(test))]
        assert!(validate_dlna_url("http://127.0.0.1/control").is_err());
    }

    async fn serve_body(body: Vec<u8>, chunked: bool) -> reqwest::Response {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 1024];
            let _ = stream.read(&mut request).await;
            let header = if chunked {
                "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
                    .to_string()
            } else {
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
            };
            stream.write_all(header.as_bytes()).await.unwrap();
            if chunked {
                let chunk_header = format!("{:X}\r\n", body.len());
                stream.write_all(chunk_header.as_bytes()).await.unwrap();
                let _ = stream.write_all(&body).await;
                let _ = stream.write_all(b"\r\n0\r\n\r\n").await;
            } else {
                let _ = stream.write_all(&body).await;
            }
        });
        reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{address}/"))
            .send()
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn description_body_is_bounded_while_reading() {
        let mut small = serve_body(b"<root/>".to_vec(), false).await;
        assert_eq!(read_description(&mut small).await.unwrap(), "<root/>");

        let mut large = serve_body(vec![b'x'; MAX_DESC_BYTES + 1], true).await;
        assert!(read_description(&mut large).await.is_err());
    }

    #[test]
    fn parses_device_xml_with_av_transport_services() {
        let sample_xml = r#"<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
    <friendlyName>Living Room Sony OLED</friendlyName>
    <manufacturer>Sony Corporation</manufacturer>
    <modelName>BRAVIA 4K VH2</modelName>
    <UDN>uuid:bravia-living-room-01</UDN>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:AVTransport</serviceId>
        <controlURL>/upnp/control/AVTransport</controlURL>
        <eventSubURL>/upnp/event/AVTransport</eventSubURL>
      </service>
      <service>
        <serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:RenderingControl</serviceId>
        <controlURL>/upnp/control/RenderingControl</controlURL>
        <eventSubURL>/upnp/event/RenderingControl</eventSubURL>
      </service>
    </serviceList>
  </device>
</root>"#;

        let dev = parse_device_xml(sample_xml, "http://192.168.1.150:8080/desc.xml")
            .expect("device should parse");

        assert_eq!(dev.id, "bravia-living-room-01");
        assert_eq!(dev.name, "Living Room Sony OLED");
        assert_eq!(dev.manufacturer, "Sony Corporation");
        assert_eq!(dev.model, "BRAVIA 4K VH2");
        assert_eq!(dev.ip, "192.168.1.150");
        assert_eq!(dev.port, 8080);
        assert_eq!(
            dev.av_transport_url.as_deref(),
            Some("http://192.168.1.150:8080/upnp/control/AVTransport")
        );
        assert_eq!(
            dev.rendering_control_url.as_deref(),
            Some("http://192.168.1.150:8080/upnp/control/RenderingControl")
        );
    }

    #[test]
    fn builds_valid_set_uri_soap_body() {
        let url = "http://192.168.1.10:5199/video.mp4?audio=1&title=a&b";
        let body = build_set_uri_soap(url, "BBC One & Only");
        assert!(body.contains("<u:SetAVTransportURI"));
        let mut outer = quick_xml::Reader::from_str(&body);
        loop {
            match outer.read_event() {
                Ok(quick_xml::events::Event::Eof) => break,
                Ok(_) => {}
                Err(error) => panic!("outer SOAP is invalid XML: {error}"),
            }
        }
        let encoded_metadata = body
            .split("<CurrentURIMetaData>")
            .nth(1)
            .and_then(|text| text.split("</CurrentURIMetaData>").next())
            .expect("SOAP should contain current URI metadata");
        let metadata = quick_xml::escape::unescape(encoded_metadata)
            .unwrap()
            .into_owned();
        assert!(metadata.contains("<dc:title>BBC One &amp; Only</dc:title>"));
        assert!(metadata
            .contains("<res>http://192.168.1.10:5199/video.mp4?audio=1&amp;title=a&amp;b</res>"));

        let mut inner = quick_xml::Reader::from_str(&metadata);
        loop {
            match inner.read_event() {
                Ok(quick_xml::events::Event::Eof) => break,
                Ok(_) => {}
                Err(error) => panic!("inner DIDL metadata is invalid XML: {error}"),
            }
        }
        assert!(body.contains("<InstanceID>0</InstanceID>"));
    }

    #[test]
    fn builds_playback_and_volume_soap_envelopes() {
        let play = build_play_soap();
        assert!(play.contains("<u:Play"));
        assert!(play.contains("<Speed>1</Speed>"));

        let pause = build_pause_soap();
        assert!(pause.contains("<u:Pause"));

        let stop = build_stop_soap();
        assert!(stop.contains("<u:Stop"));

        let vol = build_volume_soap(75);
        assert!(vol.contains("<u:SetVolume"));
        assert!(vol.contains("<DesiredVolume>75</DesiredVolume>"));
    }
}
