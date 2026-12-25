use std::io;
use std::net::{Ipv4Addr, SocketAddrV4};
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{self, Instant};

use crate::stream::Streams;

const MAX_REQUEST_BYTES: usize = 8192;
const MAX_CONNECTIONS: usize = 6;
const IDLE_LIMIT: Duration = Duration::from_secs(300);
const SESSION_LIMIT: Duration = Duration::from_secs(6 * 60 * 60);

pub(crate) struct ReceiverRelay {
    pub(crate) url: String,
    task: JoinHandle<()>,
    source_lifetime: tokio::sync::watch::Receiver<()>,
}

impl ReceiverRelay {
    pub(crate) async fn open(
        active: &Streams,
        source: &str,
        receiver: SocketAddrV4,
    ) -> Result<Self, String> {
        if !receiver.ip().is_private() {
            return Err("The receiver must be on a private IPv4 network.".into());
        }
        let (streams, root, mut source_closed) = active
            .fork_hls_for_receiver(source)
            .map_err(|err| err.message)?;
        let route = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))
            .await
            .map_err(|_| "Could not resolve the network route to the receiver.")?;
        route
            .connect(receiver)
            .await
            .map_err(|_| "Could not resolve the network route to the receiver.")?;
        let ip = route
            .local_addr()
            .map_err(|_| "Could not resolve the local network address.")?
            .ip();
        let std::net::IpAddr::V4(ip) = ip else {
            return Err("The playback relay requires a private IPv4 address.".into());
        };
        if !ip.is_private() || &ip == receiver.ip() {
            return Err("The playback relay requires a private IPv4 address.".into());
        }
        let listener = TcpListener::bind((ip, 0))
            .await
            .map_err(|_| "Could not start the playback relay.")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Could not read the playback relay address.")?;
        // A route/listener can take time to acquire. Do not publish a relay if
        // the source owner was already closed while those awaits were pending.
        if !matches!(source_closed.has_changed(), Ok(false)) {
            return Err("The playback source closed before its relay was admitted.".into());
        }
        let source_lifetime = source_closed.clone();
        let streams = Arc::new(streams);
        let host = address.to_string();
        let receiver_ip = *receiver.ip();
        let task = tokio::spawn(async move {
            let mut requests = JoinSet::new();
            let absolute_expiry = Instant::now() + SESSION_LIMIT;
            let mut idle_expiry = Instant::now() + IDLE_LIMIT;
            loop {
                tokio::select! {
                    biased;
                    _ = source_closed.changed() => break,
                    _ = time::sleep_until(absolute_expiry.min(idle_expiry)) => break,
                    Some(result) = requests.join_next(), if !requests.is_empty() => {
                        if result.unwrap_or(false) {
                            idle_expiry = Instant::now() + IDLE_LIMIT;
                        }
                    }
                    accepted = listener.accept() => {
                        let Ok((socket, peer)) = accepted else { break };
                        if peer.ip() == receiver_ip && requests.len() < MAX_CONNECTIONS {
                            let streams = streams.clone();
                            let host = host.clone();
                            requests.spawn(async move {
                                serve(socket, &streams, &host).await.unwrap_or(false)
                            });
                        }
                    }
                }
            }
        });
        Ok(Self {
            url: format!("http://{address}/{root}"),
            task,
            source_lifetime,
        })
    }

    pub(crate) fn is_running(&self) -> bool {
        !self.task.is_finished() && matches!(self.source_lifetime.has_changed(), Ok(false))
    }

    pub(crate) fn abort_handle(&self) -> tokio::task::AbortHandle {
        self.task.abort_handle()
    }
}

impl Drop for ReceiverRelay {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn serve(mut socket: TcpStream, streams: &Streams, expected_host: &str) -> io::Result<bool> {
    let mut buffer = [0; MAX_REQUEST_BYTES];
    let Some(length) = time::timeout(
        Duration::from_secs(3),
        read_headers(&mut socket, &mut buffer),
    )
    .await
    .ok()
    .transpose()?
    .flatten() else {
        return Ok(false);
    };
    let Ok(header) = std::str::from_utf8(&buffer[..length]) else {
        return Ok(false);
    };
    let mut lines = header.split("\r\n");
    let mut request = lines.next().unwrap_or_default().split(' ');
    let (
        Some(method @ ("GET" | "HEAD" | "OPTIONS")),
        Some(path),
        Some("HTTP/1.1" | "HTTP/1.0"),
        None,
    ) = (
        request.next(),
        request.next(),
        request.next(),
        request.next(),
    )
    else {
        return Ok(false);
    };
    if !path.strip_prefix('/').is_some_and(|handle| {
        handle.len() == 32
            && handle
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    }) {
        return Ok(false);
    }
    let mut host = None;
    let mut ranges = Vec::with_capacity(1);
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            return Ok(false);
        };
        if name.eq_ignore_ascii_case("host") {
            if host.replace(value.trim()).is_some() {
                return Ok(false);
            }
        } else if name.eq_ignore_ascii_case("range") {
            if !ranges.is_empty() {
                return Ok(false);
            }
            ranges.push(value.trim());
        } else if name.eq_ignore_ascii_case("content-length")
            || name.eq_ignore_ascii_case("transfer-encoding")
        {
            return Ok(false);
        }
    }
    if host != Some(expected_host) {
        return Ok(false);
    }
    let reply = streams
        .serve(
            if method == "HEAD" { "GET" } else { method },
            path,
            None,
            &ranges,
        )
        .await;
    let status = reply.status;
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        206 => "Partial Content",
        403 => "Forbidden",
        404 => "Not Found",
        410 => "Gone",
        413 => "Content Too Large",
        415 => "Unsupported Media Type",
        416 => "Range Not Satisfiable",
        422 => "Unprocessable Content",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Error",
    };
    let mut response = format!(
        "HTTP/1.1 {status} {reason}\r\nConnection: close\r\nContent-Length: {}\r\n",
        reply.body.len()
    );
    for (key, value) in &reply.headers {
        response.push_str(&format!("{key}: {value}\r\n"));
    }
    if method == "OPTIONS" {
        response.push_str("Access-Control-Allow-Private-Network: true\r\n");
    }
    response.push_str("Access-Control-Expose-Headers: Content-Range, Accept-Ranges\r\n\r\n");
    time::timeout(Duration::from_secs(15), async {
        socket.write_all(response.as_bytes()).await?;
        if method != "HEAD" {
            socket.write_all(&reply.body).await?;
        }
        socket.shutdown().await
    })
    .await??;
    Ok(method == "GET" && matches!(status, 200 | 206))
}

async fn read_headers(socket: &mut TcpStream, buffer: &mut [u8]) -> io::Result<Option<usize>> {
    let mut used = 0;
    while used < buffer.len() {
        let count = socket.read(&mut buffer[used..]).await?;
        if count == 0 {
            break;
        }
        let previous = used;
        used += count;
        if let Some(index) = buffer[previous.saturating_sub(3)..used]
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
        {
            return Ok(Some(previous.saturating_sub(3) + index));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod lifetime_tests {
    use super::*;

    #[tokio::test]
    async fn source_close_is_immediately_visible_before_relay_task_cancellation() {
        let (source, source_lifetime) = tokio::sync::watch::channel(());
        let task = tokio::spawn(std::future::pending::<()>());
        let relay = ReceiverRelay {
            url: "http://192.0.2.203/authored".into(),
            task,
            source_lifetime,
        };
        assert!(relay.is_running());
        drop(source);
        // The task is deliberately still pending. The source owner, not the
        // scheduling of cancellation, determines whether commands are admitted.
        assert!(!relay.task.is_finished());
        assert!(!relay.is_running());
    }
}
