# Kinora Docker Infrastructure Guide

This document specifies the containerized development, testing, and fixture infrastructure for Kinora.

---

## 1. Architectural Principles

Kinora is a native desktop application combining a React 19 frontend with a Rust + Tauri 2 native shell.

### Why We Containerize Supporting Services, Not the Desktop Shell

1. **Host Display Server Integration:**
   Native desktop applications require direct hardware acceleration, Wayland/X11 display sockets, and PulseAudio/PipeWire audio routing. Containerizing the desktop GUI introduces unnecessary latency, permissions friction, and brittle IPC socket pass-throughs.
2. **Containerized Build and Test Parity:**
   Compiling Linux desktop packages (`.rpm`, `.deb`, `.AppImage`) requires heavy C/C++ system libraries (`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf`). A containerized builder provides a controlled Ubuntu 26.04 builder environment; exact image resolutions, required host capabilities and build results remain separate evidence on each host.
3. **Local Mock Streaming & EPG Services:**
   Kinora's native smoke tests and IPTV ingest workflows require reproducible HLS streams, XMLTV guides, and Xtream Codes APIs without touching external networks or user data. A lightweight Python 3.15 Alpine 3.24 container serves these fixtures offline with integrated health monitoring.

---

## 2. Multi-Stage Dockerfile Architecture

The root `Dockerfile` defines frontend and native builder targets plus a separate headless server:

```text
frontend-base (Node 24 Bookworm Slim)
  -> web-dev (Vite dev / port 5199)
  -> frontend-builder (compiled Web bundle and resolved SBOM)
builder (Ubuntu 26.04, Node 22, Rust stable, WebKitGTK 4.1)
  -> native build and core quality gate
server-builder (rust:1-bookworm)
  -> server (Debian Bookworm Slim; headless, no desktop GUI)
```

### Target 1: `web-dev`

- **Base:** `node:24-bookworm-slim`
- **Execution User:** `node` (non-root)
- **Port:** 5199 (exposed with host binding)
- **Healthcheck:** `curl -f http://localhost:5199/ || exit 1`
- **Purpose:** Enables frontend engineers to develop screens, themes, and UI components in an isolated container without needing Rust installed on their workstation.

### Target 2: `frontend-builder`

- **Base:** `node:24-bookworm-slim`
- **Execution User:** `node`
- **Purpose:** Compiles the production React 19 bundle (`dist/`) with strict TypeScript typechecking.

### Target 3: `builder`

- **Base:** `ubuntu:26.04`
- **Installed Toolchains:** Stable Rust (`rustup`, `clippy`, `rustfmt`), Node.js 22 LTS, `libwebkit2gtk-4.1-dev`, `libssl-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev`, `patchelf`, `rpm`.
- **Execution User:** `developer` (UID 1000:1000)
- **Purpose:** Headless compilation of native Linux distribution packages and execution of the master quality gate.

---

## 3. Docker Compose Services

`docker-compose.yml` orchestrates the local supporting ecosystem:

| Service | Image / Target | Internal Port | Host Port | Purpose |
|---|---|---|---|---|
| **fixtures** | `docker/fixtures/Dockerfile` | 18765 | `${FIXTURE_PORT:-18765}` | Mock IPTV, HLS master/media playlists, XMLTV EPG, and Xtream Codes API |
| **web** | `Dockerfile (target: web-dev)` | 5199 | `${WEB_PORT:-5199}` | React 19 web development server with hot reload |
| **test** | `Dockerfile (target: builder)` | - | - | Runs full `bash scripts/quality-gate.sh` in container |
| **builder** | `Dockerfile (target: builder)` | - | - | Compiles native `.deb`, `.rpm`, and `.AppImage` packages |
| **server** | `Dockerfile (target: server)` | 5198/tcp, 5197/udp | `${SERVER_PORT:-5198}`, `${DISCOVERY_PORT:-5197}` | Headless Kinora Media Server (zero GUI dependencies) |

### Persistent Build Caching

Docker Compose utilizes named persistent volumes to eliminate redundant dependency compilation:

- `kinora-cargo-cache`: Caches the Cargo registry index and downloaded crates; the builder separately mounts the checkout target directory for build artifacts.
- `kinora-npm-cache`: Caches downloaded NPM tarballs in `/home/developer/.npm`.

### Resource Constraints

Compose declares resource limits for fixtures (0.5 CPU/256M) and web (2 CPU/2G); test, builder and server have no explicit equivalent caps. Verify actual runtime limits and use an authorized capped host for heavy work. Example:

```yaml
deploy:
  resources:
    limits:
      cpus: "0.50"
      memory: 256M  # For fixtures service
```

---

## 4. Local Mock Fixture Server (`docker/fixtures/`)

The fixture service (`docker/fixtures/server.py`) is written using standard Python library primitives (`http.server`), using only the standard library; no measured startup time or memory claim is made here.

### Available Mock Endpoints

- `GET /health`: JSON service status and timestamp (`{"status": "healthy", "service": "kinora-fixtures", "version": "development"}`).
- `GET /channels.m3u`: Synthetic M3U playlist with valid channel tags (`tvg-id`, `tvg-name`, `tvg-logo`, `group-title`).
- `GET /live/master.m3u8`: Dynamic HLS master playlist with multi-rendition streams (Low 800k, High 1.8M).
- `GET /live/index.m3u8`: Rolling live HLS media playlist with rolling sequence numbers and discontinuity markers.
- `GET /live/segment_*.ts`: Synthetic MPEG-TS packet chunks (188-byte packets with sync byte 0x47).
- `GET /guide.xml`: XMLTV EPG schedule with rolling current, previous, and next programme listings.
- `GET /player_api.php`: Mock Xtream Codes API supporting authentication, live categories, and VOD streams.

The health version defaults to development unless APP_VERSION is supplied for the image. Synthetic packet chunks are not decoder acceptance. Native release builds refuse loopback; use only the fixture-enabled debug path in [native smoke](scripts/native-smoke/README.md) for native local fixtures.

---

## 5. Common Docker Commands

Run this optional workflow only on an authorized isolated host with a disposable, dedicated Docker daemon/project, synthetic data and no real provider or signing credentials. Compose defines fixed container and volume names; a unique project name does not isolate those names from other projects. Refuse to start if any of the names already exist. Default numeric port mappings publish to all interfaces, so use explicit loopback bindings. Run in one fresh Bash session; an unsuccessful preflight must stop the sequence:

```bash
set -e
docker info >/dev/null
project="kinora-doc-$(date +%s)-$$"
for name in kinora-fixtures kinora-web kinora-test-runner kinora-package-builder kinora-server; do
  if docker container inspect "$name" >/dev/null 2>&1; then
    echo "Refusing: existing container $name"; exit 1
  fi
done
for volume in kinora-cargo-cache kinora-npm-cache kinora-server-data; do
  if docker volume inspect "$volume" >/dev/null 2>&1; then
    echo "Refusing: existing volume $volume"; exit 1
  fi
done
export FIXTURE_PORT=127.0.0.1:18765 WEB_PORT=127.0.0.1:5199
docker compose -p "$project" config
# Confirm the host bindings are 127.0.0.1 before starting.
docker compose -p "$project" up -d fixtures web
docker compose -p "$project" port fixtures 18765
curl -fsS http://127.0.0.1:18765/health
```

Inspect the local config without sharing sensitive environment values; stop before starting if bindings are not loopback. Preserve the project variable and keep this disposable project separate. Do not run the optional headless server here. Stop only the exact containers belonging to the selected disposable project, after any permitted checks finish:

```bash
for name in kinora-web kinora-fixtures; do
  id=$(docker container inspect --format '{{.Id}}' "$name")
  owner=$(docker container inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$id")
  test "$owner" = "$project" || { echo "Refusing to stop another project"; exit 1; }
  docker container stop "$id"
done
```

Do not run broad Compose down, remove shared volumes or stop another project. Leave cleanup of these disposable containers and volumes to a separately authorized operation. If an existing named container or volume prevents setup, use a separate clean daemon or the local Python fixture path in [CONTRIBUTING.md](CONTRIBUTING.md#credential-free-local-checkout-and-staging-preparation).

For container core checks, use a separate full clone: the test service binds `./.git` read-only and a linked worktree's pointer may refer outside the container. The builder requires the public host CA bundle as a BuildKit secret; on Fedora use the existing readable `/etc/pki/tls/certs/ca-bundle.crt` if the default is absent. Run only with authorized caps and the same loopback bindings:

```bash
test -r "${RUNNER_CA_CERT:-/etc/ssl/certs/ca-certificates.crt}"
docker compose -p "$project" run --rm test
```

The stock builder does not install CMake, which the Linux x64 Tauri speech wrapper requires. Native packaging inside that image is not certified; use the compatible native-host path in [DEVELOPMENT.md](DEVELOPMENT.md), or report a reproducible builder failure. A container core gate can report native smoke NOT RUN; fixture health is not installed-app, physical-device or deployment evidence.

---

## 6. Container Security & Best Practices

1. **Non-Root Execution:** Runtime users are `node` for frontend, `developer` for test/builder and `kinora` for fixture/headless server. Build stages may run as root.
2. **Minimal Attack Surface:** The fixtures service runs on Python 3.15 Alpine 3.24 with zero third-party dependencies.
3. **Build Context Optimization:** `.dockerignore` excludes `.git`, `node_modules`, `src-tauri/target`, `.env`, and release archives; actual build context size depends on checkout.
4. **Vulnerability Scanning:** The CI workflow includes Trivy scanning of its configured container image target; this is not an assertion that every image or deployment passed.
