# Stage 02 validation results

- Focused material, theme, preference migration and profile isolation tests: 3 files, 87 tests passed.
- Full frontend test suite: 190 files, 1,470 tests passed.
- `npm run typecheck`: passed.
- `npm run build`: passed. The existing large JavaScript chunk warning remains; CSS minification is disabled so the production bundle retains both standard and WebKit backdrop-filter declarations.
- `npm run guard`: passed, 994 files checked.
- `git diff --check`: passed.
- `npm audit --omit=dev`: 0 vulnerabilities.
- Full `npm run test:gate`: passed, including 5 performance-budget tests, 22 timezone tests in each of three zones, Rust fmt/clippy, 296 Rust tests passed and 1 ignored; native smoke was skipped because its isolated fixture environment was inactive.
- Baseline remote CI for starting commit `f46118a26d983076cf326c8311613f176c8b91e3`: CI and Docker Build & GHCR Publish passed.
- Chromium computed-style checks: sidebar, page header, search and Settings panel; a 72% sidebar opacity override rendered at 72% and remained independent from the header; toggling the actual Reduce transparency setting produced opaque fills and no blur. See the local evidence archive and its computed style records.

Native app capture, native platform builds for this patch, hardware performance measurements, current audio/video playback continuity and the full route/responsive/accessibility capture matrix were not run. The registered inventory's automated classifications do not count as human review.
