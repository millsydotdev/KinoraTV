# Dependency notes

## Reviewed dependency advisories

Tauri 2.13.0 and `tauri-build` 2.8.0 remove the earlier glib and `proc-macro-error` advisories from the resolved dependency graph. Rustix is updated to 1.1.6, and `cargo deny check advisories licenses bans sources` passes without advisory exceptions.

`cargo audit` reports `chrono` 0.4.45 as unmaintained (RUSTSEC-2026-0543). Keep the current Tauri dependency graph: `chrono` is an optional `serde_with` integration retained in Cargo.lock, but `cargo tree --locked --target all -e features -i chrono` has no active path and Kinora has no direct chrono use. RustSec recommends `jiff` or `time`; there is no application code to migrate today, and forking Tauri utilities solely to edit an inactive optional feature would add maintenance risk.

Recheck this decision when Tauri utilities or `serde_with` changes. If `chrono` becomes active in a shipped target, first upgrade to an upstream Tauri/`serde_with` release that disables or replaces that integration; if none exists, open an upstream fix and use `jiff` or `time` in any Kinora-owned date/time code. Keep the audit warning visible, with no blanket advisory ignore. [RustSec advisory](https://rustsec.org/advisories/RUSTSEC-2026-0543.html), [`serde_with` feature documentation](https://docs.rs/serde_with/latest/serde_with/guide/feature_flags/index.html).

## Licences

`public/THIRD-PARTY-NOTICES.txt` lists every shipped package with its own licence text. It is built by `scripts/third-party-notices.py`, ships inside the app, and CI fails if it goes out of date. `src-tauri/deny.toml` holds the allowed licences for Rust crates. No shipped package declares a GPL-only licence. System libraries (WebKitGTK, GTK, GStreamer) are linked dynamically and come from the OS. This is engineering inventory, not legal advice.
