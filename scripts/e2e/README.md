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
```

Use the matching script's environment variables to select a Chromium executable, change the loopback port, or save browser evidence where supported. Do not add production dependencies for this local browser tooling. A failure in a genuine user journey should be investigated before changing the assertion.
