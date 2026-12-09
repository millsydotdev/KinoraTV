# v0.6.2 UI evidence captures

Captured on 2026-12-09 from the Vite dev server at `http://127.0.0.1:5199`.
Browser: Google Chrome driven by Playwright, true viewports, fresh profile,
no browser extensions.
Code under test: commit `a7112113cddd0c85cd579e8fe8bf24dd737d2bf0` on branch
`neon/v0.6.2-finish-20261209` (the same commit that adds these files).

Input mode for every capture: pointer. Onboarding was left with a pointer
click; no keyboard-only or TV-remote pass was run for these images.

| File | Route | Viewport | Notes |
|---|---|---|---|
| `2026-12-09-home-desktop-1440x900.png` | `/` | 1440 x 900 | Home after leaving onboarding with sample content. Sidebar, hero, rails. |
| `2026-12-09-home-mobile-375x812.png` | `/` | 375 x 812 | Home with menu button and search. No horizontal overflow. |
| `2026-12-09-settings-appearance-navigation-1440x900.png` | `/settings` | 1440 x 900 | Appearance is the default section. The Navigation group, density control, Reset and destination rows are visible. No sidebar customize trigger. |
| `2026-12-09-live-tv-empty-state-1440x900.png` | `/live?guideDay=0` | 1440 x 900 | Honest empty state: "No channels yet". Now and Time are visible. A blank browser profile has no channels, so this is not a populated guide capture. |
| `2026-12-09-onboarding-mobile-375x812.png` | `/setup` | 375 x 812 | First-run welcome, goals and the Easy Setup path. |

## Limits

- These are browser dev captures, not Tauri (WebKitGTK) captures.
- A populated Live TV guide needs an imported M3U playlist. The browser dev
  path cannot import a playlist, so the guide capture is the empty state.
- The compact flyout duplicate-destination fix is covered by
  `src/components/Sidebar.test.tsx`, not by a screenshot here.
- The Settings folder picker flow (open, cancel, select, save, reopen) is
  covered by `src/screens/SettingsHonesty.test.tsx` with native mocks. The real
  native picker was not opened in this pass.
