# Workgroup 04 evidence

Evidence captured on 2026-12-07. See the [implementation and performance report](../WORKGROUP-04-MATERIAL-IMPLEMENTATION-REPORT.md) for setup, results and limits.

| Evidence | Purpose |
|---|---|
| [Home at 1440x900](wg04-home-1440x900.png) | Desktop rendered shell and role hierarchy |
| [Home at 375x812](wg04-home-375x812.png) | Mobile layout; records the existing hero title overlap |
| [Home at 3840x2160](wg04-home-3840x2160.png) | 4K viewport emulation, not physical display evidence |
| [Latest native perf trace](native-perf-profile-release-final.json) | Release WebKitGTK 10,000-channel / 136,000-programme profile; 829.5MiB peak, scroll p95 passed, route readiness and memory budgets failed |
| [Earlier native perf trace](native-perf-profile-dev.json) | Initial isolated profile, retained for comparison |

All screenshots use local demonstration content. The native profile uses generated fixtures and `/tmp/kinora-wg04`; no user media, data or credentials are included. Synthetic fixture query tokens are excluded from this gallery.

SHA-256: [SHA256SUMS.txt](SHA256SUMS.txt).
