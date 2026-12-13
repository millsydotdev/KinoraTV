# Deploying Kinora Media Server

Kinora Media Server runs as a standalone, zero-GUI Rust binary (`kinora-server`) with no WebKitGTK, GTK, X11, or Wayland dependencies. It is designed for always-on Linux home servers, Raspberry Pi / ARM SBCs, NAS boxes, and Docker hosts.

## Capabilities Provided by the Headless Server

- **LAN Client API & Sync**: Serves shared channels, sources, XMLTV EPG listings, cached raster artwork, local media catalogues, and live SSE watch-progress / library synchronization on TCP port `5198`.
- **Guarded LAN Stream Proxy**: Rewrites HLS playlists and proxies live IPTV streams plus local media library files (bounded 4 MiB HTTP Range `206 Partial Content` streaming with canonicalized library root containment) so upstream URLs, credentials, and host file paths never leave the server.
- **Mobile & Tablet Web Remote**: Serves the embedded 5-tab browser remote (Remote, Keypad, Channels, TV Guide EPG, Media) at the configured LAN server origin, over its verified HTTPS connection.
- **UDP LAN Discovery**: Broadcasts `KINORA_BEACON_V1` on UDP port `5197` so Kinora Clients on the same subnet find the server automatically.
- **Trusted Devices & Capability Scoping**: Enforces pairing PINs, 30-second lockout after 5 failed attempts, device revocation, capability checks, and an audit trail persisted under `KINORA_DATA_DIR` (`0700` directory, `0600` files).

## Optional headless server assessment (v0.6.2 source)

Reviewed at `7a832c0129c39a3409f5f1e774bbfc762f14fda5`. The standalone desktop client does not need a server. The headless build is an optional home-network deployment. The older commands below are historical starting points; neither their presence nor a tracked image workflow confirms a current image, binary, NAS, Raspberry Pi, or installed service.

| Scope | What the source establishes | What still needs deployment evidence |
| --- | --- | --- |
| Library, sources and cache | [Headless startup](../src-tauri/src/headless.rs) hydrates previously configured URL playlists and guides, refreshes periodically, and serves a shared catalogue and bounded artwork/source paths via the [remote service](../src-tauri/src/remote_server.rs). | A healthy process is not proof of source refresh, usable artwork/guide, real media decode or cache recovery. Use only authorized/test media and keep external provider availability separate. |
| Recordings | The desktop DVR registrations live in [native desktop code](../src-tauri/src/lib.rs); the [headless entry point](../src-tauri/src/bin/kinora_server.rs) starts the standalone service. A shared channel/programme or library item shows neither remote scheduling nor completed recording evidence. | Do not offer headless DVR as working until an owned scheduling/state/permissions/recorded-file pipeline exists and is verified. Local DVR and authorized playback of a library file are distinct. |
| Pairing, synchronization and server selection | The documented paired LAN client/server path scopes device capability, pins server identity and supports catalogue/library/progress updates. The existing [client sync state](../src/lib/clientSync.ts) holds one active server URL and identity; changing server must not be mistaken for simultaneous multi-server or merged household state. | Verify actual isolated pairing/invalidation, offline/retry and merge/replay on matching hosts. Do not claim physical handoff, SyncPlay, or multiple-server failover here. |
| Lifecycle and deployment alternatives | The standalone Rust binary and [systemd unit](../deploy/kinora-server.service) provide source-backed Linux deployment shapes. [Dockerfile](../Dockerfile) and [Compose](../docker-compose.yml) describe the dedicated non-root image and mounted state. The [container workflow](../.github/workflows/docker.yml) declares a local-build startup probe and conditional GHCR push as separate steps. | A manifest is not an installed verification or a published GHCR tag. Test systemd lifecycle/permissions, OCI architecture, NAS storage mount and SBC memory/CPU independently. Do not infer ARM support for an exact deployed artifact from an example or host family. |
| Storage, restore and rollback | Persist and back up the app data directory or named volume rather than the image itself, with restrictive access. An isolated restore can use a compatible pinned image/binary plus matching data/recovery manifest. | A real backup may contain trust and source configuration; never expose it in logs/share links. Verify restore with synthetic data and a separate target first, label failed/unavailable data truthfully, retain prior state on an unsuccessful restore and avoid deleting volumes. |
| Health and guard integrity | `/api/info` is a shallow health/version/API-compatibility response, not paired authorization, storage writability, source readiness or playback. The image's internal health command uses HTTP, while the workflow's isolated loopback startup probe uses HTTPS without peer verification. That protocol mismatch is an unresolved deployment check, and the workflow mode is not client-identity evidence. | Validate the exact image's health transport and match server identity through the approved trusted/pinned mechanism. No public port exposure, broad listener relaxation, raw provider URI, host path, credentials or access token disclosure is part of this assessment. Preserve guarded fetch/proxy and existing trust gates. |

### Bounded verification sequence

On an authorized isolated LAN or fixture only: confirm expected artifacts and version/API identity, persistent data mount and non-root service; check start/restart/shutdown and shallow health; use two permitted fixture clients to verify pairing, unpairing/revocation, source/cache refresh, account-owned progress and offline/resume; confirm one active server at a time unless a future multi-server contract is approved. Exercise backup/restore of authored fixture bytes and revert to the prior compatible image/data on failure. Keep provider/media/deployed-device evidence and health separate; this source assessment ran no server, port probe, fixture, container workflow or actual restore.

## Option 1: Docker Compose (Recommended)

Build and run the dedicated `server` target from the repository root:

```bash
docker compose up -d --build server
docker compose logs -f server
```

The container stores persistent data in `/data` (`KINORA_DATA_DIR=/data`), exposes `5198/tcp` and `5197/udp`, runs as non-root user `kinora` (UID 1000), and shuts down cleanly on `SIGTERM`.

## Option 2: Standalone Linux / Raspberry Pi Binary

Build the headless server binary (zero GUI dependencies):

```bash
cargo build --manifest-path src-tauri/Cargo.toml --release --no-default-features --bin kinora-server
```

Run directly:

```bash
KINORA_DATA_DIR="$HOME/.local/share/kinora" \
KINORA_PORT=5198 \
./src-tauri/target/release/kinora-server
```

CLI flags override environment variables:

```bash
./kinora-server --port 5198 --pin 847291 --data-dir /var/lib/kinora
```

## Option 3: Linux `systemd` Service

1. Create a dedicated system user and install the binary:

   ```bash
   sudo useradd --system --home /var/lib/kinora --shell /usr/sbin/nologin kinora
   sudo install -m 0755 src-tauri/target/release/kinora-server /usr/local/bin/kinora-server
   sudo install -m 0644 deploy/kinora-server.service /etc/systemd/system/kinora-server.service
   ```

2. (Optional) Configure a fixed 6-digit pairing PIN in `/etc/kinora/server.env` (`chmod 0600`):

   ```ini
   KINORA_PIN=847291
   KINORA_PORT=5198
   ```

3. Enable and start the service:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now kinora-server
   sudo journalctl -u kinora-server -f
   ```

## Firewall & Network Notes

- Open **TCP `5198`** on your local network interface only (do **not** expose port `5198` directly to the public internet without a private VPN such as WireGuard or Tailscale).
- Open **UDP `5197`** on your local LAN if you want zero-configuration server discovery.
- Pairing a desktop Kinora Client: open **Settings -> Platform & Devices**, select **Client Mode**, scan for your server (or enter `https://<server-ip>:5198`), compare the SHA-256 TLS fingerprint shown in the server log, then enter the pairing PIN.
- Opening the Mobile Web Remote: open `https://<server-ip>:5198` on the same Wi-Fi. Confirm the browser certificate fingerprint matches the server log before proceeding, then enter the pairing PIN.

## Upgrading, Health Verification & Rollback

### Safe Upgrade Procedure (Docker)

> **Important:** Desktop application updates (handled by the signed Tauri updater inside the Kinora desktop app) are completely separate from headless Kinora Server / Docker updates. Updating a desktop client never mutates your Docker container, and upgrading the Docker image never touches desktop installations.

The workflow targets `ghcr.io/millsydotdev/kinoratv/kinora-server:<version>` when publication is authorized; verify an exact version and image digest before upgrade. For a local candidate, use `docker compose build server` and retain the exact source revision and build output.

Persistent volumes (`kinora-server-data` mounted at `/data`) store `sources.json`, `devices.json`, `library_sync.json`, `platform_config.json`, and cached EPG/artwork files. Never run `docker compose down -v` during an upgrade, as `-v` deletes named volumes.

1. **Back up the persistent data volume before upgrading:**

   ```bash
   docker run --rm -v kinora-server-data:/data -v "$PWD":/backup debian:bookworm-slim \
     tar czf "/backup/kinora-server-data-$(date +%Y%m%d).tar.gz" -C /data .
   ```

2. **Pull or rebuild the target versioned image and recreate only the container:**

   ```bash
   docker compose build server
   docker compose up -d --no-deps server
   ```

3. **Verify health, version, and client compatibility:**

   ```bash
   # Use the approved certificate/hostname for the isolated server.
   curl -fsS --cacert "$KINORA_TRUSTED_SERVER_CA" "$KINORA_TRUSTED_SERVER_ORIGIN/api/info"
   ```

   Verify the response health, the exact installed server version, the API version, and the minimum compatible client version. Desktop clients display compatibility status automatically in **Settings > About > Kinora Server compatibility**.

### Rollback Procedure

If an upgrade introduces a regression on your host:

1. Stop the upgraded container without deleting volumes:

   ```bash
   docker compose stop server
   ```

2. Restore the previous image tag or binary (`git checkout v0.5.0` or prior tagged image) and, if schema migration occurred, restore the tarball backup created in step 1 into `/data`.
3. Restart the service and re-verify `GET /api/info`.
