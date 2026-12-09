# v0.6.2 UI evidence captures

Captured on 2026-12-09 from the Vite dev server at `http://127.0.0.1:5199`.
Browser: Google Chrome driven by Playwright, true viewports, fresh profile,
no browser extensions.
Code under test: commit `a7112113cddd0c85cd579e8fe8bf24dd737d2bf0` for the
Home, Settings Navigation, Live and onboarding captures. Commit
`51d4bfc2d7267979f205688ad013f0854648f3f6` adds the visible Settings group
label and is the code state for the 200 percent recapture and the drawer.

Input mode for every capture: pointer. Onboarding was left with a pointer
click; no keyboard-only or TV-remote pass was run for these images.

| File | Route | Viewport | Notes |
|---|---|---|---|
| `2026-12-09-home-desktop-1440x900.png` | `/` | 1440 x 900 | Home after leaving onboarding with sample content. Sidebar, hero, rails. |
| `2026-12-09-home-mobile-375x812.png` | `/` | 375 x 812 | Home with menu button and search. No horizontal overflow. |
| `2026-12-09-settings-appearance-navigation-1440x900.png` | `/settings` | 1440 x 900 | Appearance is the default section. The Navigation group, density control, Reset and destination rows are visible. No sidebar customize trigger. |
| `2026-12-09-live-tv-empty-state-1440x900.png` | `/live?guideDay=0` | 1440 x 900 | Honest empty state: "No channels yet". Now and Time are visible. A blank browser profile has no channels, so this is not a populated guide capture. |
| `2026-12-09-onboarding-mobile-375x812.png` | `/setup` | 375 x 812 | First-run welcome, goals and the Easy Setup path. |
| `2026-12-09-settings-grouped-navigation-1440x900.png` | `/settings/appearance` | 1440 x 900 | Four named groups and 19 categories in the desktop navigation column. |
| `2026-12-09-settings-200-percent-720x450-dpr2.png` | `/settings/appearance` | 720 x 450 at DPR 2 | 200 percent of a 1440x900 screen. The active group label is visible above the grouped category select. No horizontal overflow. |
| `2026-12-09-mobile-navigation-drawer-375x812.png` | `/` | 375 x 812 | Open navigation drawer with dialog role and focus on the close button. |
| `2026-12-09-dvr-rewind-native-trace.txt` | `/watch/channel:Fixture Live DVR` | Native 1600 x 960 | 14 of 14 native DVR checks. Three 15 s rewinds on a real 70 s window reached a 50.85 s delay; Jump to Live returned to the edge. Trace notes and hash are in `docs/release/v0.6.2-dvr-rewind-trace.md`. |
| `2026-12-09-player-control-hub-1440x900.png` | `/watch/movie:harbour-lights` | 1440 x 900, DPR 1 | Control Hub open in the player drawer, close control focused. 392 x 667 drawer, 12 px clear of the dock. |
| `2026-12-09-player-control-hub-1024x768.png` | `/watch/movie:harbour-lights` | 1024 x 768, DPR 1 | Compact desktop. Hub body scrolls 424 of 464 px. 12 px clear of the dock. |
| `2026-12-09-player-control-hub-720x450-dpr2.png` | `/watch/movie:harbour-lights` | 720 x 450, DPR 2 | 200 percent of 1440 x 900. 252 px tall drawer, 137 of 464 px of hub body visible, 12 px clear of the dock. |
| `2026-12-09-player-control-hub-375x812.png` | `/watch/movie:harbour-lights` | 375 x 812, DPR 2 | Mobile. 343 px wide drawer, no horizontal overflow, 12 px clear of the dock. |
| `2026-12-09-player-control-hub-audio-375x812.png` | `/watch/movie:harbour-lights` | 375 x 812, DPR 2 | Audio and 5-band EQ submenu at mobile width. The panel scrolls inside the hub body and adds no page overflow. |
| `2026-12-09-setup-welcome-375x812.png` | `/setup` | 375 x 812, DPR 2 | Phone Welcome. Two path actions, three secondary actions, page 993 px tall and scrollable. |
| `2026-12-09-setup-welcome-768x1024.png` | `/setup` | 768 x 1024, DPR 1 | Tablet portrait Welcome, page fits the viewport. |
| `2026-12-09-setup-welcome-1440x900.png` | `/setup` | 1440 x 900, DPR 1 | Desktop Welcome, page fits the viewport. |
| `2026-12-09-setup-welcome-1920x1080-tv.png` | `/setup` | 1920 x 1080, DPR 1, TV mode | Five large actions. Page is 1431 px tall, so the last action needs a scroll. Recorded as a finding, not changed. |
| `2026-12-09-setup-welcome-3840x2160-tv.png` | `/setup` | 3840 x 2160, DPR 1, TV mode | Five large actions fit one screen. |
| `2026-12-09-setup-studio-375x812.png` | `/setup` Advanced | 375 x 812, DPR 2 | Studio in one column. Navigation strip scrolls sideways, compact preview shown. |
| `2026-12-09-setup-studio-1024x768.png` | `/setup` Advanced | 1024 x 768, DPR 1 | Studio with 220 px navigation, 444 px workspace and 360 px preview. Both footer actions fit on one row after the fix. |
| `2026-12-09-setup-studio-1440x900.png` | `/setup` Advanced | 1440 x 900, DPR 1 | Studio desktop layout, unchanged 281 px primary action. |
| `2026-12-09-setup-studio-3840x2160-tv.png` | `/setup` Advanced | 3840 x 2160, DPR 1, TV mode | Three columns fill the viewport, no overflow. |
| `2026-12-09-setup-responsive-matrix.txt` | `/setup` and `/setup` Advanced | Chromium over DevTools, six viewports | Measurements per viewport, the pass line and the before-fix assertion. Note: `docs/release/v0.6.2-setup-responsive-matrix.md`. |
| `2026-12-09-player-control-hub-focus.txt` | `/watch/movie:harbour-lights` | Chromium over DevTools, four viewports | Focus containment, Tab and Shift+Tab wrap, Escape focus return and dock clearance measurements. Includes the negative control line. Note: `docs/release/v0.6.2-player-control-hub-focus.md`. |

Runtime check in Google Chrome at 375x812: Escape closed the drawer and focus
returned to the "Open menu" button.

The Control Hub captures, the setup matrix captures and their traces come from
Google Chrome 156 driven over the DevTools protocol by
`scripts/e2e/player-control-hub.cdp.mjs` and `scripts/e2e/setup-matrix.cdp.mjs`,
not from Playwright.

## Limits

- These are browser dev captures, not Tauri (WebKitGTK) captures.
- Keyboard checks in the Control Hub run use real browser key events, not a TV
  remote or a gamepad.
- A populated Live TV guide needs an imported M3U playlist. The browser dev
  path cannot import a playlist, so the guide capture is the empty state.
- The compact flyout duplicate-destination fix is covered by
  `src/components/Sidebar.test.tsx`, not by a screenshot here.
- The Settings folder picker flow (open, cancel, select, save, reopen) is
  covered by `src/screens/SettingsHonesty.test.tsx` with native mocks. The real
  native picker was not opened in this pass.
