# Defect Register

The register contains corrected, partial, source-risk and open findings. `LOCAL-TV-REMOTE-HINT-OVERLAP` is corrected: the current `/news` TV-mode capture at 1440x900 shows the search row ending at y=843.61 and the remote hint starting at y=852. Stage 03B removes this item from `openFindings` and keeps its original defect history and limits. The register had 16 open findings before Stage 03C. Stage 03C adds 13 structured rows, for 29 total. The closeout adds one new shared-header finding, bringing the current open total to 30. `KUI-ART-001` is now confirmed from direct inspection of its original asset.

The local remediation log contains 25 corrected findings, three unverified source risks and four partial material findings. Stage 03B adds the Home mobile action wrap and offscreen card context menu corrections. Three material concerns remain source-level risks rather than confirmed visual defects: Broadcast Hub opacity, Media Context Menu opacity, and Audio Player Bar mixed opacity/blur. These require rendered compositing evidence before deciding on changes.

Confirmed functional findings: 0 in this limited visual/evidence pass. No exhaustive functional audit was completed, so this does not establish defect-free behavior. The original independent review's 66 finding files were unavailable; all 66 remain blocked and unclassified, with zero reconciled. The closeout opened all 62 PNGs from the current route manifest directly; 61 were usable for visual review. `tv-shows-episode-alias.png` is predominantly black and is rejected as invalid evidence. This is a route-image review, not exhaustive state, interaction, native, hardware or accessibility verification.

The recovery search covered available programme documents, attachments and Git history. History contains a separate 10-entry `DEF-001` to `DEF-010` register from an older audit, not the missing independent 66-finding package. Its IDs were not presented as the original findings; none of the 66 has been reconstructed or reconciled.

## Stage 02B material findings

KUI-MAT-001 through KUI-MAT-009 have implementation corrections recorded in `STAGE-02B-REPORT.md`; runtime evidence is limited to exercised Chromium routes and states. KUI-MAT-010 is partial because the generated inventory does not replace contextual review of every material declaration. No independent acceptance is claimed. Four registered roles remain prepared or unmounted: Assistant workspace, Control Centre, submenu and bottom sheet.

## Stage 01B independent findings

KUI-COL-001, 002, 003, 004 and 006 are corrected within the audited resolver, settings consumers and cinema aliases. KUI-COL-005 remains partial. The current guarded inventory has 7,471 declarations: 400 manually reviewed, 8 fixed exceptions and 7,063 explicitly unverified consumers. Stage 01B historical counts remain in its own report. These dispositions are implementation records only; independent acceptance remains pending.

## Stage 03 geometry findings

KUI-GEO-001 through KUI-GEO-010 now use the original meanings supplied by the independent reviewer. Stage 03's displaced observations have new IDs KUI-GEO-011 through KUI-GEO-017. See `STAGE-03-REPORT.md` and the consolidated `geometryFindings` array in `DEFECT-REGISTER.json`. The shared geometry, type and motion preferences exist, but implementation does not close remaining runtime, focus, nested-surface, compositing or hardware evidence.

## Stage 03B correction

Stage 03 was not accepted. The Stage 03B report and coverage register record the current product appearance, screenshots, defects and limits. The original independent 66 finding files remain unavailable and unclassified. Source inventories are not counted as rendered defects or as proof of runtime integration.

## Stage 03C audit update

The Stage 03C report records the 62-route production-preview capture set and implementation evidence. The closeout report records direct review of the route images, invalid evidence, the newly confirmed shared-header title collapse, and the contaminated Harbour Lights original asset. The 13 Stage 03C additions bring the open total to 29; the closeout adds one header row, for 30. The Home screenshot was recaptured by SPA navigation after an earlier route mismatch. The original 66 findings remain unreconciled. No independent acceptance is claimed.

## Stage 04A update

The Stage 04A report records a local correction to shared header sizing and the Spatial Glass header surface. `KUI-HDR-001` remains open because full route, keyboard/focus, mobile/TV and reviewer acceptance are incomplete. The existing open total remains 30. Twenty-two source-reported observations are preserved separately in the JSON `stage04aSourceObservations` array with owning-stage assignments; they await source trace and runtime reproduction and are not asserted as runtime defects. The original historical 66 remain unavailable, with zero reconciled. See `STAGE-04A-REPORT.md` for evidence and limitations.

## Package 02 update

The owner rejected the prior TV Guide composition. Package 02 records the production redesign and rendered comparison in `PACKAGE-02-REPORT.md`: duplicate page tabs removed, guide rows consolidated, the local-day navigator and timeline aligned, viewport resize anchoring corrected, and scheduled time separated from actual playback state. The prior open count of 30 and the 22 source observations remain unchanged; the original historical 66 remain unavailable. Package work is implementation evidence only. Native playback, broad assistive-input coverage and independent visual review remain open.

## Comprehensive frontend refinement in progress (2026-12-05)

The owner authorised implementation on `v0.6.2`; version and release state are unchanged. Existing KUI identifiers and dispositions are preserved. The JSON register adds current `LOCAL-*` findings for card semantics, primary rail targets, filter semantics, rating provenance/preferences, catalogue status freshness, singleton feature composition, compact detail-header overlap, compact Movies hero overflow and native fullscreen. Corrected means the code change and stated check are recorded, not independent visual acceptance. Partial findings remain open where provider provenance, rights or native verification is unavailable.

Fresh isolated Chromium evidence is browsable at `.local/frontend-refinement/index.html`: 40 concrete routes at 1440x900 plus eight compact 390x844 captures. Sample mode is explicit, Setup was observed only, `/guide` is an alias, and no personal source or real playback was used. The full application audit remains in progress; source inspection, responsive captures and targeted tests do not cover every component, mounted state or input device. A separate settled viewport spot check covered Movies, movie detail, series detail and Radio at 320, 375, 390, 768 and 1280px; it found and corrected clipped Movies hero content and action overflow at 320px. See `movies-320x720.png` in the gallery. This is representative responsive evidence, not exhaustive route-by-viewport coverage.

The current local quality gate and production web build pass on this dirty worktree. Vitest passed 1,517 tests across 198 files; schedule tests passed 23/23 in London, New York and Auckland; Rust passed 296 tests with one ignored. Native smoke skipped because its isolated runtime fixture was offline. The original independent 66 findings remain unavailable and unreconciled. Native fullscreen, screen-reader output, physical remote/gamepad operation, licensed high-detail playback media and complete route/state coverage remain open. See the `currentFrontendRefinement` object and the added local findings in `DEFECT-REGISTER.json`.

Audiobooks, Music and Books now use compact source rows instead of large generic poster tiles and repeated featured strips. Books retains its local-reading and OPDS actions; Music drops its narrow decorative statistics row and Books' local-open action fits narrow screens. Matched 1440x900 comparisons and fresh 320x720 plus scrolled catalogue captures are linked in `.local/frontend-refinement/index.html`; long titles wrap to two lines and all three pages stay 320px wide. `LOCAL-AUDIOBOOK-CATALOGUE-DENSITY` and `LOCAL-MUSIC-BOOKS-CATALOGUE-COMPOSITION` record the corrections and limits. No external catalogue availability or media playback was tested.

The production entry is 1,715,237 bytes raw and 462,630 bytes in Vite's gzip report. Route components and HLS/DASH/PDF engines are already split; the heaviest approximate source-map attribution is `discoveredResources.ts` at 339.9 KiB generated. A single localhost `/setup` run measured 89ms to DOMContentLoaded and 90ms to load, with 464,694 bytes of initial script transfer; two remote sample posters added about 824 KB. The shared catalogue remains synchronous across Store, Home, categories and Search, so this pass made no code-splitting change and claims no performance improvement. These measurements are not representative device or network benchmarks.

## Podcast feed integrity correction (2026-12-05)

`LOCAL-PODCAST-FABRICATED-EPISODES` is corrected. Demo mode previously generated fictional podcast episodes when a real RSS request failed, assigning the feed URL as playable audio; changing feeds could also leave stale episodes visible. The modal now uses only the selected profile's saved episodes and the actual feed response, drops stale request completions, and reports empty or failed refreshes. `PodcastFeedModal.test.tsx`, TypeScript and the repository guard pass. No real feed or enclosure playback was tested. This confirms one functional defect, not completion of the wider integration audit.

## Browser casting state correction (2026-12-05)

`LOCAL-BROWSER-DLNA-CAST-FALSE-SUCCESS` is corrected. Browser mode previously marked direct-URL DLNA handoff as playing without sending a renderer command. It now reports that DLNA handoff requires the desktop app and creates no session. The CastModal browser test and TypeScript check pass. Native command delivery and a physical receiver were not tested.

## Subtitle transport and failure-state correction (2026-12-05)

`LOCAL-SUBTITLE-FAILURES-HIDDEN` is corrected. OpenSubtitles transport failures and malformed responses no longer appear as a successful empty search, and browser mode no longer sends subtitle requests outside the guarded Rust transport. Browser users can still load local SRT/VTT files. The subtitle UI, client, and native-boundary tests pass; npm audit, cargo audit and cargo deny pass. No live account, subtitle download, native render, or physical playback was tested. `cargo audit` reports the existing allowed warning for unmaintained `chrono` (`RUSTSEC-2026-0543`), with no vulnerability finding.

## Cast connection prerequisite correction (2026-12-05)

`LOCAL-CAST-WITHOUT-MEDIA-FALSE-CONNECTION` is corrected. The manager no longer creates a connected receiver session from a delay when no media is available to hand off. It asks the user to start playback, leaves the receiver available, and creates no session. The manager regression test passes. No native handoff or physical receiver was tested.

## Artwork queue recovery (2026-12-05)

`LOCAL-ARTWORK-QUEUE-OVERFLOW-RETRY` is corrected. A full 100-item on-demand queue silently rejected later candidates, while failed or empty lookups did not signal mounted artwork hooks to retry. Each completed lookup now notifies subscribers, and visible hooks request again on artwork revisions; pending and recent-attempt deduplication remain in place. The hook test fills all 100 waiting slots, mounts an overflow candidate, and confirms that it reaches the mocked provider once a slot opens. TypeScript, repository guard, and diff checks pass. No live provider or large-library runtime was exercised.

## Radiolab podcast source recovery (2026-12-05)

`LOCAL-RADIOLAB-FEED-AND-ARTWORK-STALE` is corrected. The featured RSS URL returned HTTP 404, and its artwork URL redirected to a response Chromium blocked. Radiolab's [official listening page](https://radiolab.org/how-to-listen) links the current Simplecast RSS feed; that feed returns show metadata and a current image URL. The catalogue uses those official values, records the feed check date, and says playback has not been live-verified. A static test passes, and the actual `/podcasts` route loaded the image at 3000x3000. Kinora subscription and episode playback remain untested.

`LOCAL-HARDCORE-HISTORY-ARTWORK-URL-STALE` is corrected. The previous WordPress image URL failed in the browser even though the public RSS feed provided the image URL at `https://www.dancarlin.com/graphics/DC_HH_iTunes.jpg`. The replacement responds with HTTP 200 `image/jpeg`, the catalogue test checks it, and the actual Podcasts route decodes it at 1400x1400. Audio playback has not been verified.

## Native smoke harness correction (2026-12-06)

`LOCAL-NATIVE-SMOKE-HARNESS-STALE-ASSUMPTIONS` is corrected. The smoke runner used an outdated channel-card selector, an incompatible global input setter, a browser fullscreen assertion for Tauri window fullscreen, and synthetic Escape events. It now follows current markup, dispatches through each selected input prototype, checks Kinora's native player state, and sends real key actions while unwinding overlays. Isolated native dev smoke passed fresh setup 15/15, playback 18/18, and fullscreen 5/5 using locally generated fixtures. Packaged release, physical remotes, and other platforms remain unverified.

## Bundled artwork role and identity correction (2026-12-06)

`LOCAL-BUNDLED-ARTWORK-ROLE-AND-ID-COLLISION` is corrected. The artwork resolver used curated posters for backdrop roles and matched bundled art by title alone. The artwork engine also seeded posters as backdrops, enriched posters from backdrop URLs, and restored old incorrectly seeded backdrop records. Home, search, genre, discovery and detail surfaces supplied cross-role fallbacks. The native local-media reader and route also fell back from a missing backdrop to poster art and from a missing episode still to series art. Bundled lookup now requires exact movie or series identity and the role-specific asset field; the engine seeds and enriches only matching roles and filters stale embedded backdrops on restore. Local details use variant-aware artwork IPC, and both local read and serve paths leave missing roles unavailable. The full frontend suite passed (201 files, 1,537 tests), TypeScript passed, and Rust passed (298 tests, 1 ignored, plus 3 updater verifier tests), including regressions for poster-only libraries and missing episode stills. `cargo audit` reports one allowed unmaintained-chrono advisory (`RUSTSEC-2026-0543`); `cargo deny` passes. External artwork dimensions, provider-account behavior, and download/decode failure fallback remain unverified.

## Artwork fetch diagnostics (2026-12-06)

`LOCAL-ARTWORK-FAILURE-DETAILS-DROPPED` is corrected for typed artwork requests. Before the change, Rust collapsed guarded fetch, HTTP, format and region failures to `null`, leaving Artwork Diagnostics unable to explain or retry a failed candidate. The existing `fetch_artwork` response now carries an allowlisted reason and the remaining bounded retry delay; the diagnostics modal renders that status and can force a retry. URLs, query strings, and raw transport messages are not part of the status. Rust artwork tests passed 13/13, native boundary tests passed 57/57, and TypeScript passed. Live network/provider failures, disk cache I/O failure reporting, webview image decode failure, and logo/programme artwork diagnostics were not verified or covered by this correction.

## Source-level functional integrity follow-up (2026-12-07)

Three local findings are corrected, with their limits retained in `DEFECT-REGISTER.json`:

- `LOCAL-LIFECYCLE-UNVERIFIED-PLAYBACK`: `getResourceLifecycle` no longer labels discovered, unverified audio/HLS resources playable or directly streamable. The helper currently has no production screen caller, so this is a corrected contract defect, not evidence of changed runtime playback.
- `LOCAL-CLIPBOARD-RESULT-FEEDBACK`: shared text clipboard operations now return failure when the API is absent or rejects. Share, card actions, podcast feed copy, SyncPlay, remote control, Trakt pairing, and virtual keyboard paste report unavailable access instead of silently failing or claiming success. Screenshot image-copy remains on its separate image clipboard API and capability check.
- `LOCAL-CONTEXT-MENU-TOGGLE-LABELS`: active Watchlist and Favourites actions now say “Remove from …” to match their toggle behavior.

Verification: focused tests passed (9 files, 43 tests) and TypeScript passed. The full `npm run test:gate` passed: guard, Markdown, version/changelog, TypeScript, performance-budget tests, 213 frontend files / 1,626 tests, timezone suites (23 each in London, New York and Auckland), Rust format/Clippy, 304 Rust tests plus 1 ignored, and 3 updater-verifier tests. Native smoke was skipped because the isolated fixture runtime was offline. Invalid release-fixture diagnostics are expected negative-test output. No live service, native clipboard, or real Trakt pairing was exercised. These corrections do not complete Workgroup 01 or accept any Phase 01 group.

## Accessibility and profile-isolation audit follow-up (2026-12-07)

Three more source-level issues are corrected in the same register:

- `LOCAL-PROGRESS-ARIA-NORMALIZATION`: shared progress components now clamp both visual and announced values to 0–100, invalid numbers resolve to zero, and the zapping overlay exposes its track as a labelled progressbar.
- `LOCAL-READER-PREFERENCES-PROFILE-SCOPE`: reader theme and typography preferences now use a per-profile storage key. Existing global preferences migrate to the default profile only; failed migration writes preserve the old value and continue using it.
- `LOCAL-GENRE-CARD-PORTRAIT-GEOMETRY`: the exposed portrait variant now renders portrait artwork geometry. No production call site currently selects this dormant variant.

Focused regression tests and TypeScript passed. Profile deletion already removes keys ending in the deleted profile ID, so the new reader-preference key participates in its existing cleanup path. Native screen-reader behavior and a production portrait-card route remain unverified.

The full `npm run test:gate` subsequently passed on this combined source checkpoint: 216 frontend test files / 1,633 tests, 23 schedule tests each in London, New York and Auckland, 304 Rust tests plus one ignored, and 3 updater-verifier tests. Native smoke skipped because its isolated fixture runtime was offline.
