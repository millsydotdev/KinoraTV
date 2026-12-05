# Package 02 implementation record

Package 02 covers the television, cinema, broadcast and playback surfaces in Stages 08 through 12. This report records the current implementation work and verification. It is not owner acceptance or independent design review.

## Production changes

- The TV Guide no longer repeats Live TV destinations as page tabs. The page now has a consolidated utility row, a category rail, an optional full-day navigator and one duration-proportional schedule grid. Category organisation is in Tools; the channel count remains in the grid heading and accessible status.
- The day navigator selects local dates, moves the viewing window by keyboard or pointer, shows the current time and visible range, and stays aligned with the detailed timeline. The timeline adapts major and minor ticks, omits labels that would clip, labels the current scheduled time in its sticky header, and keeps that marker out of programme text. Local day navigation uses calendar arithmetic, including 23-hour and 25-hour dates.
- Guide viewport height is owned by the route's available flex layout. Resizing between 375px and 1440px was checked in Chromium; the same 17:00 to 20:00 range remained visible at both sizes and after returning to mobile. Row density, channel-column width, metadata, time format, zoom, overview visibility and prime-time hour remain configurable through existing preferences.
- Programme cells retain their scheduled duration geometry. Selection, keyboard focus, current scheduled broadcast, recording state and actual player state use separate states. The guide does not infer a Live badge from the clock. Channel labels identify advertised metadata as source-provided and do not claim detected quality or device output.
- The resource verification dialog reports the operation's actual completion rather than a fixed timer. Browser-only source checks are shown as unsupported and do not issue a cross-origin no-cors request. The sample player has no fabricated seek duration or connected playback state. Recording storage in browser preview distinguishes configured quota from unavailable actual disk capacity.
- Movie and series browse heroes use “View details” when a sample has no playable stream. Demo detail actions no longer advertise Watch, Resume or Play without a source. The Player Control Hub reports “No stream” for media-dependent categories and labels the picture swatch as illustrative.
- Shared context menus use measured layout and can render within a native dialog top layer. Long press suppresses the synthetic click after extended holds.

## Rendered review

Production Chromium screenshots were captured at 1440x900 and 375x812 with Spatial Glass active. The new guide captures show the schedule, day overview, timeline and mobile layout. The pre-change capture is retained for comparison. Additional package captures cover the demo movie and series browse routes, catch-up empty state, recordings browser state, no-stream player and Player Control Hub.

Evidence files in the transfer archive include:

- `guide-before-redesign.png`
- `guide-package02-spatial-1440.png`
- `guide-package02-spatial-mobile-375.png`
- `guide-programme-detail-spatial-1440.png`
- `guide-programme-scheduled-now-spatial-1440.png`
- `movies-1440.png`
- `series-1440.png`
- `movie-detail-no-stream-1440.png`
- `catchup-1440.png`
- `recordings-1440.png`
- `demo-no-stream-1440.png`
- `control-hub-overview-1440.png`

The capture set is representative route evidence, not full state coverage. Classic captures are retained separately and are not presented as Spatial Glass evidence.

## Verification

`npm run test:gate` passed: repository guard, Markdown, version and changelog checks; TypeScript; 5 performance-budget tests; 1,506 frontend tests; 23 schedule tests in each of London, New York and Auckland; Rust formatting, clippy and 296 Rust tests (one ignored); plus 3 updater-signature tests. The gate skipped isolated native smoke because the fixture server on port 18765 was offline.

`npm run build` passed. The existing entry chunk is 1.71 MB minified (461.69 kB gzip); HLS, DASH and PDF worker code are separate chunks. The build still reports its existing large-entry warning. No dependency or bundler change was made in this package.

`npm audit --audit-level=high` found zero vulnerabilities. `git diff --check` passed. Native smoke playback, real media-source behavior, fullscreen on a supported native display, screen-reader operation, physical remote/gamepad input and TV hardware were not exercised in this browser session. No real media sources or credentials were used.

## Work that remains open

- The original independent 66 findings remain unavailable and unclassified. The existing 30 open findings and 22 source observations are preserved; this package does not reinterpret them or claim independent acceptance.
- The comprehensive Package 02 contract includes deeper provider/guide health, recording conflicts and native scheduling, all player recovery and source-switch states, Mini Guide and Broadcast Hub transitions, live multiview resources, fullscreen and device capabilities, and the full supported profile/device customization matrix. This implementation record does not claim exhaustive coverage of those states or hardware.
- Package 01's complete state, overlay, colour and material verification remains open. Spatial Glass remains the current configured appearance; this report does not grant owner approval to the provisional palette.
