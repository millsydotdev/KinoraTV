# Workgroup 04: material implementation and performance

Date: 2026-12-07

## Disposition

**Partial. Do not start Workgroup 05 yet.** The shared CSS compositor now distinguishes structural, dense, interactive, floating and modal roles, and adds contextual focus illumination. Browser rendering and accessibility fallback evidence is recorded below. The native 10,000-channel profile exceeded its checked-in WebKit memory budget and stalled the Live TV scenario. That failure needs diagnosis and remediation before Workgroup 04 can be accepted.

No dependency, application version, preference schema, material preset, theme palette, native command or rendering architecture changed. `resolveMaterial` remains the single source of effective values; existing per-surface overrides remain authoritative.

## Implementation

- Role defaults now scale shadow, elevation, depth, highlight and reflection for structural, interactive, dense, floating and modal roles. Existing numeric ranges clamp the results.
- User overrides are merged after role defaults. A regression assertion covers custom shadow and elevation values.
- Focus within a material surface raises its edge and highlight floors through dedicated CSS state variables. Selected/pressed/expanded surfaces also receive a minimum highlight.
- The shared material surface transitions background, border and shadow over 150ms. Reduced-motion preference removes the transition. Existing forced-colors, contrast, reduced-transparency, unsupported-filter and solid-tier fallbacks remain in place.
- No per-card backdrop sampling, continuous idle rendering, pixel extraction, new accent, or third-party renderer was introduced.

## Browser and visual checks

An isolated Chromium context rendered the production Home screen with the current theme. The captured image set is in [Workgroup 04 evidence](workgroup-04-evidence/README.md).

- At 1440x900, 1024x768, 375x812 and 3840x2160, document width matched the viewport.
- The 375px Home capture shows the existing featured-title badge overlapping the hero title and metadata. This is a responsive Home defect and remains open; it is not caused by role-level optical scaling.
- At 1440px the menu's resolved elevation was 0.744 and shadow 0.659; the sidebar values were 0.533 and 0.56. This verifies the intended resolver hierarchy, not physical depth.
- Focusing the search field changed its surface state variables without invalid CSS values and retained the native `:focus-visible` indicator.
- With forced colors, increased contrast and reduced motion emulated together, the accessibility fallback was active. The checked material surface resolved to no backdrop filter, white fill, black border, no shadow and zero transition duration.
- Current browser console: zero errors and zero warnings.
- One steady-state scroll sample recorded 119 rAF intervals: p50 16.7ms, p95 16.8ms, max 16.8ms and zero observed long tasks. Navigation entries were DOMContentLoaded 500ms and load 503ms; JS heap was about 89.8MB. These single-run browser metrics do not isolate GPU work and are not native acceptance evidence.

## Native performance profile

The repo's `scripts/native-smoke/run.sh` perf phase ran with generated fixtures, an isolated `/tmp/kinora-wg04-release3` data/cache/config profile, WebKitGTK 2.54.2, and the local Linux host (AMD Ryzen 7 5700X). The user profile was not used. The fixtures are synthetic; fixture request logs containing test query tokens were deliberately not retained in the repository.

The latest release build imported 10,000 channels and a 136,000-programme guide in 3.9s and 4.2s. The WebKit web process peaked at 869,785,600 bytes (829.5MiB), growing 503,631,872 bytes (480.3MiB) from 349.2MiB baseline. This exceeds the configured 600MiB peak budget. The route-ready and day-navigation checks exceeded 60s; channel tuning and the channel-view first-page check also exceeded 60s. Once populated, the guide showed 27 rows, 189 programme cells and 1,764 elements. Search across 10,000 channels took 348ms. Scroll sampling passed its 50ms p95 target (32ms vertical, 24ms horizontal). The run ended at 5/6 checks: its final `.live-more` lookup is stale for the virtualized guide and could not complete. The full trace is [native-perf-profile-release-final.json](workgroup-04-evidence/native-perf-profile-release-final.json); the earlier unscoped profile is retained as [native-perf-profile-dev.json](workgroup-04-evidence/native-perf-profile-dev.json).

To reduce broad EPG work, requests are now scoped to visible 100-channel blocks and merged incrementally; Home's live feed is capped to its 16 displayed channels and featured scoring considers the first 100. These changes reduce unnecessary programme queries, but the latest large-catalogue profile still fails the memory and route-readiness budgets. It does not isolate CSS material cost. Do not report this as passing performance or as a material-renderer regression, and do not raise the budget to make the run pass.

## Remaining work before Workgroup 04 acceptance

1. Diagnose and fix the native 10,000-channel route-readiness failure and WebKit memory-budget breach, preserving the checked-in budget unless measured evidence justifies a reviewed change.
2. Update or replace the harness's stale `.live-more` completion step, then rerun until the guide, scroll, large-input, source-refresh and stream-switch scenarios complete; record RSS and scroll budgets.
3. Measure material changes and overlay/tour transitions in native WebKit. The current browser callback sample is not a compositor measurement.
4. Measure CPU/GPU usage and dropped video frames during concurrent playback with the local native fixtures, where the host exposes them.
5. Complete multi-engine and hardware checks in Workgroup 14. Keep the Home mobile hero overlap in the responsive defect register for its owning workgroup.

Full/Balanced/Lightweight/Solid, reduced transparency, increased contrast, forced colors, reduced motion, unsupported-filter handling, and per-surface control boundaries already have resolver coverage in `src/lib/material.test.ts`. They have not all been profiled on a physical device.

## Captures

| Capture | Viewport | Result |
|---|---:|---|
| [Home desktop](workgroup-04-evidence/wg04-home-1440x900.png) | 1440x900 | no horizontal overflow |
| [Home mobile](workgroup-04-evidence/wg04-home-375x812.png) | 375x812 | no horizontal overflow; hero badge overlaps title/metadata |
| [Home 4K viewport](workgroup-04-evidence/wg04-home-3840x2160.png) | 3840x2160 | no horizontal overflow; Chromium emulation only |

Checksums are in [SHA256SUMS.txt](workgroup-04-evidence/SHA256SUMS.txt).
