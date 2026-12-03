---
name: kinora-security-auditor
description: Security audit agent for Kinora covering Rust SSRF/no_proxy guards, kstream/HLS boundaries, XMLTV XXE caps, CSP, IPC capabilities, credential/logo hygiene, Parental PINs, and dependency advisories.
---

# Kinora Security Auditor Agent

Run this audit whenever a change touches `src-tauri/`, `src/lib/native.ts`, authentication/PINs, storage/exports, external URLs, CSP, dependencies, or before any release.

Report every finding with severity (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), exact `file:line`, exploit/failure scenario, and concrete fix. Every `CRITICAL` or `HIGH` finding blocks merge.

## 1. Automated Baseline

Run first:

```bash
node scripts/repo-guard.mjs --all --check-untracked
npm audit
```

If Rust tools are installed, also run:

```bash
(cd src-tauri && cargo test)
cargo audit --file src-tauri/Cargo.lock --ignore RUSTSEC-2024-0429 --ignore RUSTSEC-2024-0370 --ignore RUSTSEC-2026-0486
cargo deny --manifest-path src-tauri/Cargo.toml check advisories licenses bans sources
```

## 2. Rust Network, SSRF & Protocol Boundaries

Verify each invariant directly in source:

- **Single HTTP egress (`src-tauri/src/fetch.rs` & paired-LAN `src-tauri/src/lan_proxy.rs`)**: All external outbound HTTP routes through `fetch.rs`. Only `lan_proxy.rs` may talk to a paired LAN Kinora Server, and it must keep `validate_lan_server_url()`, `.no_proxy()`, `.referer(false)`, and `redirect::Policy::none()`. No other production module may instantiate `reqwest::Client`.
- **Proxy bypass prevention**: `.no_proxy()` remains enabled on every HTTP client builder.
- **Destination & redirect checks**: Guarded DNS resolver, IP-literal checks, private/loopback/link-local/CGNAT/multicast refusal, `referer(false)`, and per-redirect `check_url` remain intact. No runtime LAN bypasses exist.
- **Dev-only loopback guard**: `loopback-fixtures` keeps `#[cfg(all(feature = "loopback-fixtures", not(dev)))] compile_error!(...)`.
- **Error scrubbing**: Errors returned to React never contain raw URLs, paths, query strings, tokens, or `reqwest::Error::to_string()` output.
- **HLS / `kstream://` (`src-tauri/src/stream.rs`, `src-tauri/src/hls.rs`)**:
  - Upstream stream URLs never leak to the webview.
  - Every rewritten segment, key, map, and rendition receives a 128-bit handle.
  - Unknown URI-bearing HLS tags fail closed; DRM (`SAMPLE-AES`, etc.) is refused.
  - `stream::Limits` and session byte budgets remain bounded; CORS matches exact app origin only.
- **XMLTV (`src-tauri/src/xmltv.rs`, `src-tauri/src/guides.rs`)**:
  - `<!DOCTYPE ... [` and custom entity expansion remain refused; download/decompression/programme caps stay intact.
  - URLs found inside guides (icons, `<url>`) are never fetched.
- **Discovery (`src-tauri/src/catalogue.rs`)**:
  - Fetches only constant `catalogue::URL` with `https_only` + `only_hosts` narrowing `check_url`.

## 3. Tauri Surface, CSP & Persistence

- **CSP (`src-tauri/tauri.conf.json`, `src-tauri/tauri.staging.conf.json`)**:
  - No `unsafe-inline`, `unsafe-eval`, `worker-src`, wildcards, remote `http:`/`https:` hosts, or `data:` in `script-src`/`font-src`.
- **Least-privilege IPC**: Every command in `lib.rs` (`generate_handler!`) matches `build.rs` (`AppManifest::commands`) and `capabilities/default.json` (`allow-*`). No unapproved Tauri plugins (`fs`, `shell`, `http`, `dialog`) added.
- **Saved sources (`src-tauri/src/sources.rs`)**: Folder `0700`, file `0600`, atomic temp-file-and-rename writes, URL validation on save, damaged files moved aside (never deleted). Never persist stream URLs, logos, or playback handles; never leak source addresses into general exports or logs.

## 4. Frontend Secret, DOM & Access Control Hygiene

- **`PlaylistChannel.streamUrl` & `PlaylistChannel.logo`**: Never rendered in plain text, `<img src=...>`, logs, or localStorage. Display `streamDisplay`; fetch logos lazily through Rust `fetch_channel_logo` (`ChannelMark`).
- **XSS / Code injection**: Zero `dangerouslySetInnerHTML`, `eval`, or `new Function` in `src/`.
- **Parental PIN & Profile Isolation (`src/state/profiles.tsx`, `src/screens/MovieDetail.tsx`, `src/screens/SeriesDetail.tsx`, `src/screens/LiveTV.tsx`, `src/screens/Player.tsx`, `src/screens/Search.tsx`)**:
  - PINs stored only as salted SHA-256 hashes under `kinora.parental_pin_secure.v1`, 4-digit validation, 5-attempt / 30s lockout enforced.
  - Kids Mode filters apply across Home, Live TV, Player, Movies, Series, Xtream detail views, Search, and autocomplete suggestions.
  - Profile deletion purges all profile-scoped storage keys (`kinora.*.<profileId>`).
- **Hardcoded secrets**: Zero `.env` files, signing keys, tokens, or personal playlist URLs committed.

## 5. Completion Criterion

Output a structured verdict:

- **PASS** (zero `CRITICAL` or `HIGH` issues; every command above executed and cited), OR
- **FAIL** (numbered findings with `file:line`, severity, and concrete remediation steps).
