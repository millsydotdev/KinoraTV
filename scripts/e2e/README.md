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

## Compact podcast seek regression (original #040)

Start an isolated loopback preview for the exact built app, then run:

```sh
KINORA_BROWSER_TOOLS=/path/to/browser-tools/node_modules \
KINORA_ORIGIN=http://127.0.0.1:4173 \
node scripts/e2e/compact-audio-seek.browser.mjs
```

The script starts its own temporary Chromium context and blocks external requests. It subscribes through Podcasts, verifies disposable IPC vault save/readback, and plays an authored WAV from the Inbox. It tests trusted keyboard/pointer seeking with real Chromium decoder events, then emulates only the reported seekable ranges to verify refusal and continuing audio. The negative does not prove real non-range HTTP or native Tauri playback. The JSON log records bounded result data; set KINORA_E2E_EVIDENCE_DIR to an isolated directory for a final screenshot.
