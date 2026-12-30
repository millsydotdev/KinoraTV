# Local browser end-to-end checks

These checks exercise Kinora in Chromium with temporary browser profiles and local fixtures. They do not validate Tauri, signing, physical remotes, or third-party media providers.

1. Run `npm ci` and `npm run build` from the repository root.
2. Set `KINORA_BROWSER_TOOLS` to the `node_modules` directory of a separate local tools installation containing `playwright-core` and `@sparticuz/chromium`.
3. Run the scripts individually:

```sh
node scripts/e2e/local-book-reader.browser.mjs
node scripts/e2e/guided-tour.browser.mjs
node scripts/e2e/material-lab.browser.mjs
node scripts/e2e/home-hero.browser.mjs
node scripts/e2e/setup-checkpoint.browser.mjs
```

Use the matching script's environment variables to select a Chromium executable, change the loopback port, or save browser evidence where supported. Do not add production dependencies for this local browser tooling. A failure in a genuine user journey should be investigated before changing the assertion.

## Compact podcast seek regression (part of original #250)

Start an isolated loopback preview for the exact built app, then run:

```sh
KINORA_BROWSER_TOOLS=/path/to/browser-tools/node_modules \
KINORA_ORIGIN=http://127.0.0.1:4173 \
node scripts/e2e/compact-audio-seek.browser.mjs
```

The script starts its own temporary Chromium context and blocks external requests. It subscribes through Podcasts, verifies disposable IPC vault save/readback, and plays an authored WAV from the Inbox. It tests trusted keyboard/pointer seeking with real Chromium decoder events, then emulates only the reported seekable ranges to verify refusal and continuing audio. The negative does not prove real non-range HTTP or native Tauri playback. The JSON log records bounded result data; set KINORA_E2E_EVIDENCE_DIR to an isolated directory for a final screenshot.

## Repeatable regression scope

These runners reuse the separately installed local browser tooling rather than adding browser dependencies to Kinora. The compact seek runner was verified with an authored WAV at `59bfe3f9`. Guide, backup and listening checks were verified with disposable inputs at `bbbb6056`. Reuse these entry points for the same behaviors. Use a loopback preview and a disposable browser profile. A prior pass establishes only its exact revision and exercised states, not installed or physical-device acceptance.

## Guide, backup and listening journeys

```sh
node scripts/e2e/guide-catch-up.browser.mjs
node scripts/e2e/settings-plain-backup.browser.mjs
```

Both start an isolated loopback server. The Guide check needs FFmpeg on PATH to make a disposable WebM clip. It checks missing schedule responses, archive refusal and retry, input isolation, and decoded archive replay at 1440px, 390px and 320px. The backup check uses the actual download and file picker at desktop and phone widths, and verifies that restoring portable settings preserves the receiving profile's private source settings and keeps Guest data separate.

For the Live TV guided tour's disappearing-target regression only, use `KINORA_GUIDE_E2E_SCENE=tour-target node scripts/e2e/guide-catch-up.browser.mjs`. It starts in Help and uses the real Guide filter to remove and then restore the channel target on the same saved step. Restoring focus does not start playback. Only the operator's explicit selection opens the same authored 640×360 clip, and the app stores the completed tour without altering the unrelated saved tour. This is browser verification of tour behavior, not a native stream test.

## Material tier on production overlays (#149, #193, #215)

The material witness is part of the real `catch-up` Guide-to-Player route. Run each case in a separate process so the browser profile starts with one explicit material environment:

```sh
for tier in full lightweight solid reduced-transparency forced-colors; do
  KINORA_GUIDE_E2E_SCENE=catch-up KINORA_149_MATERIAL_WITNESS="$tier" \
    node scripts/e2e/guide-catch-up.browser.mjs
done
```

The mounted Catch-up modal measures the legacy scrim blur token and computed filter; the decoded local replay then measures the production `videoDock` material role over the actual video rectangle, including its border, radius, shadow, depth and elevation tokens. The decoder must advance and render different frame pixels at both default widths. At desktop width, the full tier additionally hashes a small raster sample where the `videoDock` top padding intersects the displayed 16:9 video; the portrait layout retains decoded-frame and layer-geometry checks because its contained picture does not reach the bottom dock. `full` requires active backdrop blur; lightweight, solid, reduced-transparency and forced-colors require zero scrim blur and no `videoDock` backdrop filter. This loop is intentionally explicit because the default broad run uses the default material preference; it is not a native GPU or OS accessibility-engine result.

For audio rotation, start a preview bound to loopback, then run:

```sh
KINORA_E2E_ORIGIN=http://127.0.0.1:4173 node scripts/e2e/audio-rotation.browser.mjs
```

The audio check plays locally authored podcast audio. It changes the browser viewport during playback and exercises queue, sleep timer and Guest profile behavior. This is not a physical rotation or a native media-session test.

## Guided tour overlay ownership

With the exact built app preview bound to loopback, run:

```sh
KINORA_E2E_ORIGIN=http://127.0.0.1:4173 node scripts/e2e/tour-overlay-escape.browser.mjs
```

The runner opens the real Appearance tour and Live Interface Preview. It checks that the first Escape closes the preview and restores its opener without changing the saved tour step, and that a second Escape pauses the tour.

## Home composition while audio plays

With the exact built app preview bound to loopback, run:

```sh
KINORA_E2E_ORIGIN=http://127.0.0.1:4173 node scripts/e2e/home-persistent-audio.browser.mjs
```

The runner starts a decoded authored podcast and uses actual navigation to reach Home. It checks the hero, all four Live & Library quick destinations, focus while the panel is open, correct keyboard or touch return, and the same continuing decoder at desktop and phone widths. Set `KINORA_E2E_EVIDENCE_DIR` for captures.

## Local Reader format and profile matrix

With a current production build, run:

```sh
node scripts/e2e/reader-local-format-matrix.browser.mjs
```

The runner hosts the built app locally and uses authored, temporary EPUB, TXT, Markdown, HTML and CBZ files. It checks exact editions, chapter and paragraph progress, bookmarks, profile isolation, and decoded image page state at desktop and phone widths. This complements the separate PDF evidence.

## Shared tour guidance material

With a production preview bound to loopback, run `node scripts/e2e/tour-guidance-material.browser.mjs`. It opens a real Appearance tour, waits for the actual look controls to settle, and checks shared role styling, Classic preview and Discard, and forced-colors readability. Set `KINORA_E2E_EVIDENCE_DIR` to save the settled captures for visual review.

## Illustrated Reader presentation and PDF surface

With a current production build, run `node scripts/e2e/reader-illustrated-presentation.browser.mjs`. The runner checks real illustrated EPUB and PDF rendering, themes and reading controls, actual browser fullscreen, PDF zoom and navigation, and reopened preferences on desktop and phone. Fixtures are authored and temporary; no provider or installed-device behavior is implied.

## Movie, series and episode continuity

Run `node scripts/e2e/title-episode-continuity.browser.mjs` against a current loopback production preview, with `KINORA_BROWSER_TOOLS` pointing to the runner's Playwright Core and Sparticuz Chromium modules. Use `KINORA_271_SURFACE=curated` for sample catalogue and drawer checks without video fixtures. For the owned-media arm, provide two independently digest-checked authored 640×360 WebM clips, each longer than 12 seconds, using `KINORA_079_CLIP_ALPHA`, `KINORA_079_CLIP_BETA`, `KINORA_271_CLIP_ALPHA_SHA` and `KINORA_271_CLIP_BETA_SHA`. The local catalogue bridge is isolated; playback, browser navigation and progress writes are real.

Use `KINORA_271_SURFACE=local KINORA_271_LINEAGE=green` for the narrower owned TV rail, exact episode playback and Back regression. `KINORA_271_LINEAGE=old` asserts the former generic Library destination. This is not an installed indexer, licensed provider or physical device test.

## Representative material and feedback grammar

Run `node scripts/e2e/material-grammar.browser.mjs` from the built app checkout against its loopback production preview. Set `KINORA_ORIGIN` to the preview, `PW_REQUIRE` to the browser tools' package path, and `KINORA_E2E_EVIDENCE_DIR` to a scratch directory. Standard, Compact, Wide, and TV layouts are selected in Settings. The Library checks hold and then release unchanged app bytes to observe actual loading, then exercise keyboard focus, modal validation, successful creation and persistence. This verifies Chromium UI and a TV-sized viewport, not physical TV input.

## Shared production components inside the development Material Lab

With the dev server bound to loopback, set `KINORA_ORIGIN` to its origin, `PW_REQUIRE` to the browser tools' package path and optionally `KINORA_E2E_EVIDENCE_DIR`. Run `node scripts/e2e/material-lab-component-roles.browser.mjs` from the app checkout. The keyboard/pointer and touch runs exercise the real control and overlay hierarchy, including Escape dismissal of a hovered tooltip and reopen. The Hub is a mounted paint specimen, not a live decoder. The development route is intentionally absent from production builds.

## Guided tour spotlight in forced colours

Run `node scripts/e2e/tour-forced-colours-ring.browser.mjs` against an exact current loopback production preview. Set `KINORA_E2E_ORIGIN`, `KINORA_BROWSER_TOOLS` and optionally `KINORA_E2E_EVIDENCE_DIR`. The replay switches system forced colours while a real tour is open, checks that its target and status stay intact, and exercises the Getting Started source picker group without submitting a source. `KINORA_177_BASELINE=1` checks the formerly animated optical state instead of the fixed static ring.
