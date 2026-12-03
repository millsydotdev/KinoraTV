use super::{
    extract_body, now_unix_secs, record_audit_action, DeviceCapability, RemoteCommandEvent,
    RemoteEpgProgramme, RemoteServerManager, ServerInner,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Map, Value};
use std::net::SocketAddr;
use tokio::io::{AsyncWrite, AsyncWriteExt};

pub(super) const PATH: &str = "/api/mcp";
const MODERN_VERSION: &str = "2026-07-28";
const LEGACY_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26"];
const PROTOCOL_VERSION: &str = "io.modelcontextprotocol/protocolVersion";
const CLIENT_CAPABILITIES: &str = "io.modelcontextprotocol/clientCapabilities";
const SEARCH: &str = "kinora_search_catalog";
const NOW_PLAYING: &str = "kinora_get_now_playing";
const SCHEDULE: &str = "kinora_get_schedule";
const PLAYBACK: &str = "kinora_playback_control";

#[derive(Default)]
struct MetadataHeaders<'a> {
    version: Option<&'a str>,
    method: Option<&'a str>,
    name: Option<&'a str>,
}

pub(super) async fn handle<S, F>(
    stream: &mut S,
    request: &[u8],
    peer: SocketAddr,
    local: Option<SocketAddr>,
    manager: &RemoteServerManager,
    on_command: &F,
) where
    S: AsyncWrite + Unpin,
    F: Fn(RemoteCommandEvent),
{
    let Some(local) = local.filter(|addr| addr.ip().is_loopback() && peer.ip().is_loopback())
    else {
        return respond(stream, "403 Forbidden", "", None).await;
    };
    let Ok(request) = std::str::from_utf8(request) else {
        return respond(stream, "400 Bad Request", "", None).await;
    };
    let mut lines = request.lines();
    let mut start = lines.next().unwrap_or_default().split_whitespace();
    let method = start.next().unwrap_or_default();
    if start.next() != Some(PATH) {
        return respond(stream, "400 Bad Request", "", None).await;
    }

    let (mut host, mut origin, mut authorization, mut content_type) = (None, None, None, None);
    let mut metadata = MetadataHeaders::default();
    for line in lines.take_while(|line| !line.is_empty()) {
        let Some((name, value)) = line.split_once(':') else {
            return respond(stream, "400 Bad Request", "", None).await;
        };
        if name.trim() != name {
            return respond(stream, "400 Bad Request", "", None).await;
        }
        let destination = match name.to_ascii_lowercase().as_str() {
            "origin" if origin.is_some() => {
                return respond(stream, "403 Forbidden", "", None).await
            }
            "origin" => &mut origin,
            "host" => &mut host,
            "authorization" => &mut authorization,
            "content-type" => &mut content_type,
            "mcp-protocol-version" => &mut metadata.version,
            "mcp-method" => &mut metadata.method,
            "mcp-name" => &mut metadata.name,
            _ => continue,
        };
        if destination.replace(value.trim()).is_some() {
            return respond(stream, "400 Bad Request", "", None).await;
        }
    }
    let is_local_authority = |authority: &str| {
        authority.parse::<SocketAddr>().ok() == Some(local)
            || (local.port() == 443 && authority.parse().ok() == Some(local.ip()))
    };
    if !host.is_some_and(is_local_authority)
        || origin.is_some_and(|value| {
            !value
                .strip_prefix("https://")
                .is_some_and(is_local_authority)
        })
    {
        return respond(stream, "403 Forbidden", "", None).await;
    }
    let Some((scheme, token)) = authorization.and_then(|value| value.split_once(' ')) else {
        return unauthorized(stream).await;
    };
    if !scheme.eq_ignore_ascii_case("bearer") || token.is_empty() {
        return unauthorized(stream).await;
    }

    let mut state = manager.inner.lock().await;
    let Some(device) = state.trusted_devices.iter_mut().find(|device| {
        !device.revoked
            && device.auth_token.len() == token.len()
            && openssl::memcmp::eq(device.auth_token.as_bytes(), token.as_bytes())
    }) else {
        drop(state);
        return unauthorized(stream).await;
    };
    if !device.capabilities.contains(&DeviceCapability::AiAgent) {
        drop(state);
        return respond(stream, "403 Forbidden", "", None).await;
    }
    device.last_seen_at = now_unix_secs();
    let caller = (device.id.clone(), device.name.clone());
    let can_play = device
        .capabilities
        .contains(&DeviceCapability::PlaybackControl);

    if method != "POST" {
        drop(state);
        return respond(stream, "405 Method Not Allowed", "Allow: POST\r\n", None).await;
    }
    if !content_type.is_some_and(|value| {
        value
            .split(';')
            .next()
            .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("application/json"))
    }) {
        drop(state);
        return respond(stream, "415 Unsupported Media Type", "", None).await;
    }

    let (status, body, command) = rpc(
        extract_body(request),
        metadata,
        &mut state,
        &caller,
        can_play,
    );
    drop(state);
    if let Some(command) = command {
        on_command(command);
    }
    respond(stream, status, "", body).await;
}

async fn unauthorized(stream: &mut (impl AsyncWrite + Unpin)) {
    respond(
        stream,
        "401 Unauthorized",
        "WWW-Authenticate: Bearer\r\n",
        None,
    )
    .await;
}

async fn respond(
    stream: &mut (impl AsyncWrite + Unpin),
    status: &str,
    extra_headers: &str,
    body: Option<Value>,
) {
    let body = body.map_or_else(String::new, |value| value.to_string());
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nContent-Length: {}\r\n{extra_headers}Connection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
}

fn rpc(
    body: &str,
    headers: MetadataHeaders<'_>,
    state: &mut ServerInner,
    caller: &(String, String),
    can_play: bool,
) -> (&'static str, Option<Value>, Option<RemoteCommandEvent>) {
    let Ok(request) = serde_json::from_str::<Value>(body) else {
        return (
            "400 Bad Request",
            Some(error(&Value::Null, -32700, "Parse error")),
            None,
        );
    };
    let id = request.get("id");
    let method = request.get("method").and_then(Value::as_str);
    let params = request.get("params");
    let valid_id =
        id.is_none_or(|id| id.is_string() || id.as_i64().is_some() || id.as_u64().is_some());
    let valid = request.get("jsonrpc").and_then(Value::as_str) == Some("2.0")
        && valid_id
        && params.is_none_or(Value::is_object);
    let Some(method) = method.filter(|_| valid) else {
        return (
            "400 Bad Request",
            Some(error(
                id.filter(|_| valid_id).unwrap_or(&Value::Null),
                -32600,
                "Invalid request",
            )),
            None,
        );
    };
    let meta = params.and_then(|params| params.get("_meta"));
    let version = meta.and_then(|meta| meta.get(PROTOCOL_VERSION));
    let modern = method == "server/discover"
        || version.is_some()
        || meta.is_some_and(|meta| meta.get(CLIENT_CAPABILITIES).is_some())
        || headers
            .version
            .is_some_and(|version| !LEGACY_VERSIONS.contains(&version));
    let Some(id) = id else {
        return if modern {
            ("400 Bad Request", None, None)
        } else {
            ("202 Accepted", None, None)
        };
    };
    if modern {
        if let Err(error) = validate_modern(id, method, params, headers) {
            return ("400 Bad Request", Some(error), None);
        }
    }

    let mut command = None;
    let mut status = "200 OK";
    let result = match method {
        "server/discover" => Ok(json!({
            "supportedVersions": supported_versions(),
            "capabilities": {"tools": {}},
            "ttlMs": 0,
            "cacheScope": "private"
        })),
        "initialize" if !modern => match params
            .and_then(|params| params.get("protocolVersion"))
            .and_then(Value::as_str)
        {
            Some(version) if !version.is_empty() => {
                let version = if LEGACY_VERSIONS.contains(&version) {
                    version
                } else {
                    LEGACY_VERSIONS[0]
                };
                Ok(json!({
                    "protocolVersion": version,
                    "capabilities": {"tools": {}},
                    "serverInfo": server_info()
                }))
            }
            _ => Err((-32602, "A protocol version is required")),
        },
        "ping" => Ok(json!({})),
        "tools/list" => {
            let mut result = tools(can_play && state.playback_state.has_active_media());
            if modern {
                result["ttlMs"] = json!(0);
                result["cacheScope"] = json!("private");
            }
            Ok(result)
        }
        "tools/call" => match call_tool(state, caller, can_play, params) {
            Ok((data, event)) => {
                command = event;
                let mut result = json!({"content": [{"type": "text", "text": data.to_string()}]});
                if modern {
                    result["structuredContent"] = data;
                    result["isError"] = json!(false);
                }
                Ok(result)
            }
            Err(ToolCallError::Failed(message)) => Ok(json!({
                "content": [{"type": "text", "text": message}],
                "isError": true
            })),
            Err(ToolCallError::Invalid(message)) => Err((-32602, message)),
        },
        _ => {
            if modern {
                status = "404 Not Found";
            }
            Err((-32601, "Method not found"))
        }
    };
    let response = match result {
        Ok(mut result) => {
            if modern {
                result["resultType"] = json!("complete");
                result["_meta"] = json!({"io.modelcontextprotocol/serverInfo": server_info()});
            }
            json!({"jsonrpc": "2.0", "id": id, "result": result})
        }
        Err((code, message)) => error(id, code, message),
    };
    (status, Some(response), command)
}

fn validate_modern(
    id: &Value,
    method: &str,
    params: Option<&Value>,
    headers: MetadataHeaders<'_>,
) -> Result<(), Value> {
    let meta = params.and_then(|params| params.get("_meta"));
    let Some(version) = meta
        .and_then(|meta| meta.get(PROTOCOL_VERSION))
        .and_then(Value::as_str)
    else {
        return Err(error(
            id,
            -32602,
            "Request protocol version metadata is required",
        ));
    };
    if headers.version != Some(version) || headers.method != Some(method) {
        return Err(error(
            id,
            -32020,
            "MCP protocol version or method header mismatch",
        ));
    }
    if version != MODERN_VERSION {
        let mut result = error(id, -32022, "Unsupported protocol version");
        result["error"]["data"] = json!({"requested": version, "supported": supported_versions()});
        return Err(result);
    }
    if !meta
        .and_then(|meta| meta.get(CLIENT_CAPABILITIES))
        .is_some_and(Value::is_object)
    {
        return Err(error(
            id,
            -32602,
            "Request client capabilities metadata is required",
        ));
    }
    let name_key = match method {
        "tools/call" | "prompts/get" => Some("name"),
        "resources/read" => Some("uri"),
        _ => None,
    };
    let matches_name = match name_key {
        Some(key) => params
            .and_then(|params| params.get(key))
            .and_then(Value::as_str)
            .is_some_and(|name| {
                headers.name.is_some_and(|header| {
                    if let Some(encoded) = header
                        .strip_prefix("=?base64?")
                        .and_then(|value| value.strip_suffix("?="))
                    {
                        STANDARD
                            .decode(encoded)
                            .is_ok_and(|value| value == name.as_bytes())
                    } else {
                        header.is_ascii() && header == name
                    }
                })
            }),
        None => headers.name.is_none(),
    };
    if !matches_name {
        return Err(error(id, -32020, "MCP name header mismatch"));
    }
    Ok(())
}

fn supported_versions() -> Vec<&'static str> {
    std::iter::once(MODERN_VERSION)
        .chain(LEGACY_VERSIONS.iter().copied())
        .collect()
}

fn server_info() -> Value {
    json!({"name": "kinora-mcp", "version": env!("CARGO_PKG_VERSION")})
}

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

fn tools(can_play: bool) -> Value {
    let mut list = vec![
        tool(
            SEARCH,
            "Search the published channel, media, and programme catalogue.",
            json!({
                "properties": {"query": {"type": "string", "minLength": 1, "maxLength": 200}},
                "required": ["query"]
            }),
            true,
        ),
        tool(
            NOW_PLAYING,
            "Read the local player's current state.",
            json!({}),
            true,
        ),
        tool(
            SCHEDULE,
            "Read current and upcoming listings for a channel ID.",
            json!({
                "properties": {"channelId": {"type": "string", "minLength": 1, "maxLength": 512}},
                "required": ["channelId"]
            }),
            true,
        ),
    ];
    if can_play {
        list.push(tool(PLAYBACK, "Control local playback. Relative seek uses deltaSec and volume uses level from 0 to 1.", json!({
            "oneOf": [
                {"properties": {"action": {"enum": ["play", "resume", "pause", "stop"]}}, "required": ["action"], "additionalProperties": false},
                {"properties": {"action": {"const": "seek_relative"}, "deltaSec": {"type": "number", "minimum": -3600, "maximum": 3600}}, "required": ["action", "deltaSec"], "additionalProperties": false},
                {"properties": {"action": {"const": "volume"}, "level": {"type": "number", "minimum": 0, "maximum": 1}}, "required": ["action", "level"], "additionalProperties": false}
            ]
        }), false));
    }
    json!({"tools": list})
}

fn tool(name: &str, description: &str, mut schema: Value, read_only: bool) -> Value {
    schema["type"] = json!("object");
    if read_only {
        schema["additionalProperties"] = json!(false);
    }
    json!({
        "name": name,
        "description": description,
        "inputSchema": schema,
        "annotations": {"readOnlyHint": read_only, "destructiveHint": false, "openWorldHint": false}
    })
}

enum ToolCallError {
    Invalid(&'static str),
    Failed(&'static str),
}

fn call_tool(
    state: &mut ServerInner,
    caller: &(String, String),
    can_play: bool,
    params: Option<&Value>,
) -> Result<(Value, Option<RemoteCommandEvent>), ToolCallError> {
    use ToolCallError::{Failed, Invalid};

    let params = params.ok_or(Invalid("Tool parameters are required"))?;
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .ok_or(Invalid("Tool name is required"))?;
    let empty = Map::new();
    let args = match params.get("arguments") {
        Some(args) => args
            .as_object()
            .ok_or(Invalid("Tool arguments must be an object"))?,
        None => &empty,
    };
    let (data, event, status) = match name {
        SEARCH => {
            let query = string_arg(args, "query", 200)
                .map_err(Failed)?
                .to_lowercase();
            (search(state, &query), None, "executed")
        }
        NOW_PLAYING if args.is_empty() => {
            let playback = state
                .playback_state
                .has_active_media()
                .then_some(&state.playback_state);
            (json!({"playback": playback}), None, "executed")
        }
        SCHEDULE => {
            let id = string_arg(args, "channelId", 512).map_err(Failed)?;
            let now = (now_unix_secs() as i64).saturating_mul(1000);
            let mut programmes: Vec<_> = state
                .epg
                .iter()
                .filter(|p| p.channel_id == id && p.stop > now)
                .collect();
            programmes.sort_unstable_by_key(|p| p.start);
            let programmes: Vec<_> = programmes.into_iter().take(50).map(programme).collect();
            (json!({"programmes": programmes}), None, "executed")
        }
        PLAYBACK if can_play && state.playback_state.has_active_media() => {
            let (command, payload) = playback_command(args).map_err(Failed)?;
            let event = RemoteCommandEvent {
                command: command.to_owned(),
                payload,
                client_id: Some(caller.0.clone()),
                timestamp: now_unix_secs(),
            };
            (json!({"dispatched": true}), Some(event), "dispatched")
        }
        PLAYBACK if can_play => return Err(Failed("No media is active in the local player")),
        PLAYBACK => return Err(Invalid("Local playback control is unavailable")),
        NOW_PLAYING => return Err(Failed("This tool takes no arguments")),
        _ => return Err(Invalid("Unknown tool")),
    };
    record_audit_action(
        &mut state.audit_log,
        &caller.0,
        &caller.1,
        "AiAgent",
        name,
        "MCP tool call",
        status,
    );
    Ok((data, event))
}

fn string_arg<'a>(
    args: &'a Map<String, Value>,
    name: &str,
    max: usize,
) -> Result<&'a str, &'static str> {
    args.get(name)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| args.len() == 1 && !value.is_empty() && value.chars().count() <= max)
        .ok_or("Missing or invalid tool argument")
}

fn search(state: &ServerInner, query: &str) -> Value {
    let matches = |text: &str| text.to_lowercase().contains(query);
    let channels: Vec<_> = state
        .channels
        .iter()
        .filter(|c| matches(&c.name) || c.group.as_deref().is_some_and(matches))
        .take(25)
        .map(|c| json!({"id": c.id, "name": c.name, "number": c.number, "group": c.group}))
        .collect();
    let media: Vec<_> = state
        .media
        .iter()
        .filter(|m| matches(&m.title))
        .take(25)
        .map(|m| json!({"id": m.id, "title": m.title, "kind": m.kind, "year": m.year}))
        .collect();
    let programmes: Vec<_> = state
        .epg
        .iter()
        .filter(|p| matches(&p.title))
        .take(25)
        .map(programme)
        .collect();
    json!({"channels": channels, "media": media, "programmes": programmes})
}

fn programme(p: &RemoteEpgProgramme) -> Value {
    json!({"channelId": p.channel_id, "title": p.title, "start": p.start, "stop": p.stop})
}

fn playback_command(args: &Map<String, Value>) -> Result<(&'static str, Value), &'static str> {
    let number = |key: &str, min: f64, max: f64| {
        args.get(key)
            .and_then(Value::as_f64)
            .filter(|n| args.len() == 2 && (min..=max).contains(n))
            .ok_or("Missing or out-of-range playback value")
    };
    match args.get("action").and_then(Value::as_str) {
        Some("play" | "resume") if args.len() == 1 => Ok(("play", Value::Null)),
        Some("pause") if args.len() == 1 => Ok(("pause", Value::Null)),
        Some("stop") if args.len() == 1 => Ok(("mcp_stop", Value::Null)),
        Some("seek_relative") => Ok((
            "mcp_seek_relative",
            json!({"deltaSec": number("deltaSec", -3600.0, 3600.0)?}),
        )),
        Some("volume") => Ok((
            "mcp_set_volume",
            json!({"level": number("level", 0.0, 1.0)?}),
        )),
        _ => Err("Invalid playback action or arguments"),
    }
}
