# Stage 03C Product Design and Frontend Audit

Date: 2026-12-04
Repository: `millsydotdev/KinoraTV`
Branch: `v0.6.2`
Starting commit: `cd528753c21133b765272a5dcff589d44a497404`
Implementation commit: `33798cb`
Application version: `0.6.2`

## Decision and scope

Engineering checks passed for the scoped code change; visual acceptance remains a separate status and is not claimed. Stage 03 remains unaccepted and Stage 04 remains blocked pending independent review. The isolated production preview captured 62 routes with fictional sample data. The bounded 2026-12-04 implementation review examined selected full-resolution captures. The 2026-12-05 closeout opened all 62 route PNGs directly; 61 were usable for visual review and `tv-shows-episode-alias.png` was rejected as predominantly black. Neither pass inspected all meaningful states, every icon or artwork asset, native platforms, Android or active playback. See `STAGE-03C-CLOSEOUT-REPORT.md`. The original 66 findings remain blocked and unreconciled because their original source files were unavailable. The supplied ZIP is contextual material, not a substitute for the original source files.

The register's pre-existing total was 16 open rows. Stage 03C adds 13 (the seven glass findings, three rating findings and three UX/artwork/technical observations), for 29 open rows at implementation close. The closeout adds one header finding, bringing the total to 30. Every open row carries the common evidence and disposition fields while preserving existing IDs and legacy data. The initial artwork observation was upgraded after the original Harbour Lights asset was inspected directly; see the closeout report.

## Material implementation and benchmark

CSS adds restrained directional specular gradients to functional surfaces: sidebar, non-overlay header, context menu, player transport and Broadcast Hub. Existing tinted fills, backdrop filters, borders and inset shadows remain the material foundation. This is a layered CSS effect, not measured optical refraction or native Apple Liquid Glass. Reduced-transparency and forced-colors rules disable the gradients. The 1440x900 Home before/after screenshots are matched viewport renders. Context menu and no-stream transport captures show current production states. The no-stream image does not verify active playback controls. Broadcast Hub was not mounted because no live channel/source was used. Thus the requested complete seven-surface benchmark and matched comparisons are incomplete; no generated mockup is presented as implementation.

The Settings Appearance preview remains static. Home displays successive Continue Watching, Live TV, Movies, Series, Genres and Recommendations rails; this is a Stage 07 improvement opportunity rather than a confirmed functional defect. Recommendation art is incomplete/lazy in the captured view, but no asset-by-asset diagnosis was done.

## Material-role review

The 34-role register now has 6 fully integrated and runtime-verified roles, 20 integrated but runtime-unverified, 4 partial and 4 future/unmounted. Context menu and player transport gained runtime status from direct mounted captures and computed CSS inspection. Broadcast Hub remains unverified. The 94% settings/content opacity remains unchanged: source value alone is not a defect, and dense text needs per-role contrast review. Reduced-transparency was simulated in browser DOM state, not tested as an OS preference across platforms. No native Tauri, physical display, GPU performance or device test was made.

## Classifications and branding

The shared resolver now omits ambiguous `PG` unless its authority is explicit, and accepts only an exact TV rating allowlist. BBFC symbol size is 24x24 CSS pixels; the Movie Detail capture confirms the rendered dimensions. Current BBFC online guidance recommends 24px minimum and requires correct classification use. TV marks remain text because official assets and permission were not established. The bundled BBFC/MPA SVGs were inventoried and copied into the package, but authenticity, provenance and usage rights were not verified. MPA terms make rights relevant; the package does not provide permission. This is a distribution risk until owner records confirm the permitted use. Shared rating-component consumer coverage remains partial.

## Interaction and technical truth

The card context menu opens at the card and remains in the viewport. Runtime inspection showed focus remained on its trigger. Escape/outside dismissal exist in source; arrow traversal and focus restoration are unverified. This remains Stage 05. Quality badge code can derive values from video dimensions, HLS levels/tracks, with metadata fallback. No stream or device-output run occurred; stream properties must not imply device output, and unknown values should remain unknown or absent.

## Evidence and checks

The route manifest records 62 full-page captures at 1440x900 CSS pixels, DPR 1, and screenshot hashes. The Home route was recaptured after navigating through the SPA's `Kinora home` link, correcting the earlier wrong-route capture. Focused evidence includes matched Home viewport, 375x812 Home, Spatial and Classic views, context menu, no-stream transport and Movie Detail.

`npm run doctor`, `npm run typecheck`, full `npm test` (194 files, 1,489 passed), and `npm run build` passed. Vite reports a primary chunk above its 500kB advisory. Source checks ran before documentation/archive assembly; final guard validation follows the docs changes. Hosted CI run `47450118866` passed all nine jobs on pushed head `c786309`, including macOS/Windows native packages, Linux package compilation, Android validation, security scans and the quality gate. The push also triggered container workflow `47450118850`, which was cancelled before registry login or image-push steps; no GHCR images were published.

## Remaining limits and state

Full iconography, branding, metadata, artwork, overlays, accessibility, performance and missing-capability audits are incomplete. Original 66 findings are unclassified. The ZIP is local and not externally hosted. No public release or paid artifact service was used. `README.md` and version `0.6.2` are unchanged. No independent acceptance is claimed; Stage 04 was not started.
