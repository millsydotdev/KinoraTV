# Kinora v0.6.2: Dependency Refresh and Release Readiness

**Release Date:** 2026-12-01<br>
**Channel:** stable

Kinora 0.6.2 refreshes frontend, Rust, container, and GitHub Actions dependencies, fixes a download cancellation race, and blocks release builds while Dependabot updates or dependency audits are outstanding.

## Bug Fixes

- **Download Cancellation and Late Network Errors:** Cancelled and paused downloads keep their correct status if an in-flight request later fails.
  Persists queued state before starting or resuming workers to close a race that could replace cancellation with Failed.

## Engineering and Infrastructure Notes

- **Frontend, Rust, Container, and CI Dependency Refresh:** Updated 11 frontend packages, Tauri and other Rust dependencies, resvg 0.50.0, GitHub Actions, and container bases to Node 24, Ubuntu 26.04, and Python 3.15.
- **Release Dependency Readiness Gate:** Production release builds stop when Dependabot updates remain open or npm and Rust dependency audits fail.
