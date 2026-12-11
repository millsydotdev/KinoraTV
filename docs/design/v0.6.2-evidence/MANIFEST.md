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
| `2026-12-10-help-centre-1440x900.png` | `/help` | 1440 x 900, DPR 1 | Full Help Centre: search, 23 guides found, Basics and Media groups. |
| `2026-12-10-help-centre-1024x768.png` | `/help` | 1024 x 768, DPR 1 | Compact sidebar, two-column cards, no clipping. |
| `2026-12-10-help-centre-720x450-dpr2.png` | `/help` | 720 x 450, DPR 2 | 200 percent of 1440x900. One-column cards, no horizontal overflow. |
| `2026-12-10-help-centre-375x812.png` | `/help` | 375 x 812, DPR 2 | Phone layout with the menu button and stacked guidance cards. |
| `2026-12-10-help-tour-prerequisite-1440x900.png` | `/help`, Discover and Data and privacy | 1440 x 900, DPR 1 | Without completed setup, the four tour cards show the setup prerequisite instead of a tour action. |
| `2026-12-10-guided-tour-1024x768.png` | `/`, getting started step 1 | 1024 x 768, DPR 1 | Callout beside the highlighted Sources control, spotlight visible. |
| `2026-12-10-guided-tour-720x450-dpr2.png` | `/`, getting started step 1 | 720 x 450, DPR 2 | 200 percent of 1440x900. Callout inside the viewport, target visible. |
| `2026-12-10-guided-tour-375x812.png` | `/`, getting started step 1 | 375 x 812, DPR 2 | Phone layout with the menu control focused and the callout above it. |
| `2026-12-10-help-tour-flow.txt` | `/help`, `/`, `/sources`, `/settings/data` | Chromium over DevTools, four viewports | Search, empty state, tour pause, resume and end, setup prerequisite, diagnostic report payload and the before-fix focus failure. Note: `docs/release/v0.6.2-help-tour-flow.md`. |
| `2026-12-10-material-spatial-full-1440x900.png` | `/` | 1440 x 900, slate | Spatial Glass at the full tier: 70 percent opacity, 20px blur. The Sample flag now clears the card controls. |
| `2026-12-10-material-spatial-balanced-1440x900.png` | `/` | 1440 x 900, slate | Spatial Glass at the balanced tier: the blur caps at 12px. |
| `2026-12-10-material-spatial-lightweight-1440x900.png` | `/` | 1440 x 900, slate | Spatial Glass at the lightweight tier: no backdrop filter. |
| `2026-12-10-material-spatial-solid-1440x900.png` | `/` | 1440 x 900, slate | Spatial Glass at the solid tier: 100 percent opacity, solid style. |
| `2026-12-10-material-liquid-full-1440x900.png` | `/` | 1440 x 900, slate | Liquid Glass at the full tier: 68 percent opacity, 24px blur. |
| `2026-12-10-material-matte-solid-1440x900.png` | `/` | 1440 x 900, slate | Matte resolves to the solid style and tier. |
| `2026-12-10-material-high-contrast-1440x900.png` | `/` | 1440 x 900, slate | The High contrast preset resolves to the solid style and tier. |
| `2026-12-10-material-reduced-transparency-1440x900.png` | `/` | 1440 x 900, slate, reduced transparency | The accessibility fallback removes the image layers and forces the solid tier. |
| `2026-12-10-material-forced-colors-1440x900.png` | `/` | 1440 x 900, forced colors | Canvas palette. The decorative hero wordmark and grid are hidden so they do not cover the title and actions. |
| `2026-12-10-material-increased-contrast-1440x900.png` | `/` | 1440 x 900, prefers-contrast more | The accessibility fallback forces the solid tier. |
| `2026-12-10-material-spatial-full-light-1440x900.png` | `/` | 1440 x 900, light | Spatial full in the light theme. The hero keeps the cinema text tokens (18.05:1 kicker, 5:1 action). |
| `2026-12-10-material-spatial-solid-light-1440x900.png` | `/` | 1440 x 900, light | Spatial solid in the light theme. |
| `2026-12-10-material-spatial-full-720x450-dpr2.png` | `/` | 720 x 450 at DPR 2 | 200 percent of 1440x900. Optical style, sidebar backdrop and no horizontal overflow. |
| `2026-12-10-material-settings-controls-1440x900.png` | `/settings/appearance` | 1440 x 900, slate | The Material preset select with 11 presets and the Performance tier select with four tiers, showing the saved spatial and full values. |
| `2026-12-10-material-lab-comparison-1440x900.png` | `/dev/material-lab` | 1440 x 900, slate | Baseline and candidate cards side by side, plus 14 preset samples. Dev server only. |
| `2026-12-10-material-lab-overlap-1440x900.png` | `/dev/material-lab` | 1440 x 900, slate | The overlap environment with two nested material surfaces and no overflow. Dev server only. |
| `2026-12-10-setup-welcome-1440x900.png` | `/setup` | 1440 x 900, slate | Welcome: five interests, Easy Setup first, both exits present. Heading focused. |
| `2026-12-10-setup-welcome-375x812.png` | `/setup` | 375 x 812 at DPR 2 | Phone Welcome with no horizontal overflow. |
| `2026-12-10-setup-channels-1440x900.png` | `/setup`, channel step | 1440 x 900, slate | The channel source step with the checklist and the skip action. |
| `2026-12-10-setup-channels-375x812.png` | `/setup`, channel step | 375 x 812 at DPR 2 | Phone channel step. The checklist sits above the step content. |
| `2026-12-10-setup-guide-1440x900.png` | `/setup`, guide step | 1440 x 900, slate | The XMLTV guide step with Skip guide. |
| `2026-12-10-setup-artwork-1440x900.png` | `/setup`, artwork step | 1440 x 900, slate | The artwork and privacy step with Finish setup. |
| `2026-12-10-setup-review-1440x900.png` | `/setup`, review | 1440 x 900, slate | Setup review with the optional steps named and Go to Home. |
| `2026-12-10-setup-advanced-studio-1440x900.png` | `/setup`, Advanced | 1440 x 900, slate | Spatial Configuration Studio with the path preview, the actions and the sample catalogue. The footer covers the lower centre column. |
| `2026-12-10-setup-home-after-easy-1440x900.png` | `/` | 1440 x 900, slate | Home after finishing the Easy path. |
| `2026-12-10-setup-home-deferred-1440x900.png` | `/` | 1440 x 900, slate | Home after Set up later, with the connect sources banner. |
| `2026-12-10-setup-resumed-channels-1440x900.png` | `/setup` | 1440 x 900, slate | The channel step restored after Save and leave. |
| `2026-12-10-visual-welcome-1440x900.png` | `/setup` | 1440 x 900, slate | Desktop Welcome, Easy Setup first, both exits. |
| `2026-12-10-visual-welcome-light-1440x900.png` | `/setup` | 1440 x 900, light | The light theme keeps the dark artwork text tokens. |
| `2026-12-10-visual-welcome-375x812.png` | `/setup` | 375 x 812 at DPR 2 | Phone Welcome, page 993 px tall, no horizontal overflow. |
| `2026-12-10-visual-welcome-tv-1920x1080.png` | `/setup` | 1920 x 1080, TV mode | Five actions in reference order. Page 1431 px tall, so it scrolls. |
| `2026-12-10-visual-welcome-tv-3840x2160.png` | `/setup` | 3840 x 2160, TV mode | The Welcome fits one 4K screen. |
| `2026-12-10-visual-studio-1440x900.png` | `/setup` Advanced | 1440 x 900, slate | Spatial Configuration Studio on desktop. |
| `2026-12-10-visual-studio-1024x768.png` | `/setup` Advanced | 1024 x 768, slate | Studio on a tablet viewport. |
| `2026-12-10-visual-studio-375x812.png` | `/setup` Advanced | 375 x 812 at DPR 2 | Studio on a phone viewport, page 1833 px tall. |
| `2026-12-10-visual-home-3840x2160.png` | `/` | 3840 x 2160, slate | A real Home capture at 4K: hero, sample rails, Live TV rail and catalogue. Not Settings. |
| `2026-12-10-visual-motion-reduced-system-1440x900.png` | `/` | 1440 x 900, system reduce motion | Home with transitions at 0 s and the system as the motion source. |
| `2026-12-10-shell-settings-desktop-1440x900.png` | `/settings/appearance` | 1440 x 900, slate | Grouped Settings categories and the Navigation group. The sidebar has no customise control. |
| `2026-12-10-shell-settings-hidden-movies-1440x900.png` | `/settings/appearance` | 1440 x 900, slate | Movies & Series hidden in Settings. The sidebar no longer shows `/movies`. |
| `2026-12-10-shell-settings-tablet-1024x768.png` | `/settings/appearance` | 1024 x 768, slate | Grouped list on a tablet viewport. |
| `2026-12-10-shell-settings-phone-375x812.png` | `/settings/appearance` | 375 x 812 at DPR 2 | Grouped category select on a phone viewport. |
| `2026-12-10-shell-settings-tv-1920x1080.png` | `/settings/appearance` | 1920 x 1080, slate | Grouped list and the Navigation group at 10 feet. |
| `2026-12-10-shell-settings-4k-3840x2160.png` | `/settings/appearance` | 3840 x 2160, slate | Grouped list at 4K, no horizontal overflow. |
| `2026-12-10-shell-settings-zoom200-720x450.png` | `/settings/appearance` | 720 x 450 at scale 2 (200%) | The grouped select replaces the flat list. |
| `2026-12-10-shell-compact-flyout-1024x768.png` | `/` | 1024 x 768, slate | The Live TV flyout from the icon dock, 4 destinations. The Settings column behind it shows through the glass. |
| `2026-12-10-shell-phone-drawer-375x812.png` | `/` | 375 x 812 at DPR 2 | The phone drawer with 14 destinations and the close control. |
| `2026-12-10-native-guide.txt` | Native app, `/live`, `/sources` | Linux WebKitGTK 2.54.2 through tauri-driver, six phases, 84 checks | The native guide, playback, format, recovery and full screen runs, the harness fix and the data isolation hash. Note: `docs/release/v0.6.2-native-guide.md`. |
| `2026-12-10-sound-opt-out-setting-on-1440x900.png` | `/settings/audio` | 1440 x 900, slate | Audio & Sound with Interface sounds on. |
| `2026-12-10-sound-opt-out-setting-off-1440x900.png` | `/settings/audio` | 1440 x 900, slate | The same section with Interface sounds off. |
| `2026-12-10-sound-default-on-live-1440x900.png` | `/live` | 1440 x 900, slate | Live TV with the default sound setting before the opt-out. |
| `2026-12-10-sound-opt-out.txt` | `/settings/audio`, `/live` | Chromium over DevTools | The control, the saved preference, the reload path, the AudioContext counts and the missing audible check. Note: `docs/release/v0.6.2-sound-opt-out.md`. |
| `2026-12-10-art-provenance.txt` | `public/art` | 103 images hashed, 49 warnings | The artwork register: dimensions, SHA-256, first commit and use site for every image, the five unused files, the 44 byte copies and the three photorealistic live scenes. Note: `docs/release/v0.6.2-artwork-provenance.md`. |
| `2026-12-10-shell-settings.txt` | `/`, `/settings/appearance` | Chromium over DevTools, nine measurements | Navigation placement, the saved customisation, flyout and drawer Escape and focus, the Settings map, the line counts and the limits. Note: `docs/release/v0.6.2-shell-settings.md`. |
| `2026-12-10-visual-acceptance.txt` | `/setup`, `/` | Chromium over DevTools, eleven measurements | Welcome and Studio matrix, Home at 4K, the motion trace, the missing feedback-sound opt-out and the limits. Note: `docs/release/v0.6.2-visual-acceptance.md`. |
| `2026-12-10-setup-flow.txt` | `/setup`, `/` | Chromium over DevTools, nine measurements | Easy and Advanced paths, the exits, pause and resume, the phone layout and the light-theme contrast. Note: `docs/release/v0.6.2-setup-workflow.md`. |
| `2026-12-10-material-appearance.txt` | `/`, `/settings/appearance`, `/dev/material-lab` | Chromium over DevTools, 12 states | State measurements, contrast figures, the three before and after fixes and the limits. Note: `docs/release/v0.6.2-material-appearance.md`. |
| `2026-12-10-reader-open-1440x900.png` | `/books`, Reader open | 1440 x 900, DPR 1 | A local text book with three chapters, chapter one open, 12 paragraphs and the Contents (3) control. |
| `2026-12-10-reader-appearance-wide-1440x900.png` | `/books`, Reader appearance | 1440 x 900, DPR 1 | Wide measure, wide margins and continuous flow selected, 840 px reading column. |
| `2026-12-10-reader-bookmark-return-1440x900.png` | `/books`, Reader bookmark | 1440 x 900, DPR 1 | The bookmark chip returned the reader to chapter three, paragraph five. |
| `2026-12-10-reader-resume-1440x900.png` | `/books`, Reader reopened after a reload | 1440 x 900, DPR 1 | The bookshelf entry reopened at chapter three with the saved paragraph and the saved appearance. |
| `2026-12-10-reader-hostile-html-1440x900.png` | `/books`, hostile HTML book | 1440 x 900, DPR 1 | The visible prose is kept and the iframe, SVG and canvas fallback text is absent. |
| `2026-12-10-reader-hostile-html-375x812.png` | `/books`, hostile HTML book | 375 x 812, DPR 1 | Phone width, no horizontal page overflow, reader width 375 px. |
| `2026-12-10-reader-surface.txt` | `/books` | Chromium over DevTools, nine measurements | Open, appearance, contents, search, bookmark, bookshelf, resume, hostile HTML and phone width. Note: `docs/release/v0.6.2-reader-surface.md`. |
| `2026-12-10-library-watchlist-1440x900.png` | `/library?tab=watchlist` | 1440 x 900, DPR 1 | Low Orbit with the All 1 and Movies 1 counts and its remove control. |
| `2026-12-10-library-favourites-1440x900.png` | `/library?tab=favourites` | 1440 x 900, DPR 1 | The same film in favourites, with the channel, movie and TV show counts. |
| `2026-12-10-library-hidden-1440x900.png` | `/library?tab=hidden` | 1440 x 900, DPR 1 | Harbour Lights after Hide from discovery, with Unhide all and a per-item Unhide control. |
| `2026-12-10-library-watchlist-empty-1440x900.png` | `/library?tab=watchlist` | 1440 x 900, DPR 1 | The empty state after the film was removed. |
| `2026-12-10-library-watchlist-empty-375x812.png` | `/library?tab=watchlist` | 375 x 812, DPR 1 | Phone width, no horizontal page overflow. |
| `2026-12-10-library-surface.txt` | `/movies/low-orbit`, `/movies/harbour-lights`, `/library` | Chromium over DevTools, nine measurements | Watchlist and favourites add, the tabs and counts, a reload, hidden items and unhide, removal and phone width. Note: `docs/release/v0.6.2-library-surface.md`. |
| `2026-12-10-artwork-series-stills-1440x900.png` | `/series/ninth-ward` | 1440 x 900, DPR 1 | Three season 2 episode cards with three different stills and no fallback tag. |
| `2026-12-10-artwork-episode-detail-1440x900.png` | `/series/ninth-ward` | 1440 x 900, DPR 1 | The S02 E01 detail dialog with the same still as its card. |
| `2026-12-10-artwork-custom-assigned-1440x900.png` | `/library?tab=artwork` | 1440 x 900, DPR 1 | One custom artwork, the red 2:3 poster record for `movie:low-orbit` and the saved toast. |
| `2026-12-10-artwork-movies-custom-poster-1440x900.png` | `/movies` | 1440 x 900, DPR 1 | The Movies route after the assignment. The custom card sits down the page, so the card itself is not in this frame. |
| `2026-12-10-artwork-restored-1440x900.png` | `/movies` | 1440 x 900, DPR 1 | The Movies route after Restore Auto. |
| `2026-12-10-artwork-phone-375x812.png` | `/library?tab=artwork` | 375 x 812, DPR 1 | The Artwork Library at phone width. The Library tab strip adds 141 px of page overflow. |
| `2026-12-11-live-guide-default-1440x900.png` | `/live` | 1440 x 900, DPR 1 | The guide with 14 channel rows, 158 programme blocks, the day label Fri 11 Dec and the now indicator. |
| `2026-12-11-live-guide-next-day-1440x900.png` | `/live` (next day) | 1440 x 900, DPR 1 | The guide after the Next day step, labelled Sat 12 Dec (Tomorrow). |
| `2026-12-11-live-guide-search-1440x900.png` | `/live` with the query news | 1440 x 900, DPR 1 | The guide filtered to the Meridian News row. |
| `2026-12-11-live-guide-details-1440x900.png` | `/live` with a programme selected | 1440 x 900, DPR 1 | The programme details panel for The Ninth Ward with its time, certificate, description and the recording and catch-up states. |
| `2026-12-11-live-guide-favourites-empty-1440x900.png` | `/live` (Favourites chip) | 1440 x 900, DPR 1 | The Favourites empty state: "No favourite channels set yet", the heart hint and a Show all channels action. |
| `2026-12-11-live-guide-category-drawer-1440x900.png` | `/live` (category drawer) | 1440 x 900, DPR 1 | The Channel Categories and Bouquets drawer with its counts. |
| `2026-12-11-live-guide-phone-375x812.png` | `/live` | 375 x 812, DPR 1 | The guide at phone width, no horizontal page overflow. |
| `2026-12-11-live-guide.txt` | `/live` | Chromium over DevTools, 14 measurements | The guide render and its timing, the channels and programmes, the day label and stepping, the search, the details panel and its close, the chips and the Favourites empty state, the category drawer and phone width. Note: `docs/release/v0.6.2-live-guide.md`. |
| `2026-12-10-browse-movies-default-1440x900.png` | `/movies` | 1440 x 900, DPR 1 | The Movies browse tab with its eight section tabs, the controls and the rails. |
| `2026-12-10-browse-movies-grid-1440x900.png` | `/movies` (A-Z tab) | 1440 x 900, DPR 1 | The 29 poster grid in title order. |
| `2026-12-10-browse-movies-sort-oldest-1440x900.png` | `/movies?sort=oldest` | 1440 x 900, DPR 1 | The same grid in oldest first order. |
| `2026-12-10-browse-movies-search-1440x900.png` | `/movies` with the query orbit | 1440 x 900, DPR 1 | The grid filtered to one poster. |
| `2026-12-10-browse-movies-top-rated-1440x900.png` | `/movies` (Top Rated tab) | 1440 x 900, DPR 1 | The Top Rated tab pressed with its grid. |
| `2026-12-10-browse-movies-genres-1440x900.png` | `/movies` (Genres tab) | 1440 x 900, DPR 1 | The Genres tab with its genre cards. |
| `2026-12-10-browse-movies-phone-375x812.png` | `/movies` | 375 x 812, DPR 1 | The Movies screen at phone width, no horizontal page overflow. |
| `2026-12-10-browse-series-default-1440x900.png` | `/series` | 1440 x 900, DPR 1 | The TV Shows browse tab with its seven section tabs, the controls and the rails. |
| `2026-12-10-browse-series-grid-1440x900.png` | `/series` (A-Z tab) | 1440 x 900, DPR 1 | The six poster grid in title order. |
| `2026-12-10-browse-series-search-1440x900.png` | `/series` with the query ward | 1440 x 900, DPR 1 | The grid filtered to one poster. |
| `2026-12-10-browse-series-phone-375x812.png` | `/series` | 375 x 812, DPR 1 | The TV Shows screen at phone width, no horizontal page overflow. |
| `2026-12-10-browse-screens.txt` | `/movies`, `/series` | Chromium over DevTools, 13 measurements | The tabs, the sort and category controls, the A-Z grid order, the sort reorder and address, the search filter, the Top Rated and Genres tabs and phone width. Note: `docs/release/v0.6.2-browse-screens.md`. |
| `2026-12-10-audio-music-1440x900.png` | `/music` | 1440 x 900, DPR 1 | The Music Discovery & Archives hub with 11 discovery sources. |
| `2026-12-10-audio-radio-1440x900.png` | `/radio` | 1440 x 900, DPR 1 | The Internet Radio & Broadcasters hub with 2 discovery sources. |
| `2026-12-10-audio-podcasts-1440x900.png` | `/podcasts` | 1440 x 900, DPR 1 | The Podcasts & Audio Series hub with 46 discovery sources and its featured cards. |
| `2026-12-10-audio-audiobooks-1440x900.png` | `/audiobooks` | 1440 x 900, DPR 1 | The Audiobooks & Spoken Word hub with 7 discovery sources. |
| `2026-12-10-audio-books-shelf-1440x900.png` | `/books` | 1440 x 900, DPR 1 | The Books hero after opening a local text book: reading progress and My Bookshelf (1) with the Shelf Proof Book entry. |
| `2026-12-10-audio-books-shelf-empty-1440x900.png` | `/books` | 1440 x 900, DPR 1 | The same hero after the shelf entry was removed. |
| `2026-12-10-audio-books-phone-375x812.png` | `/books` | 375 x 812, DPR 1 | The Books screen at phone width, no horizontal page overflow. |
| `2026-12-10-audio-books.txt` | `/music`, `/radio`, `/podcasts`, `/audiobooks`, `/books` | Chromium over DevTools, six measurements | The four hubs and their source counts, opening a local text book, the shelf entry, the reopen, the removal and phone width. Note: `docs/release/v0.6.2-audio-books.md`. |
| `2026-12-10-library-rating-title-1440x900.png` | `/movies/low-orbit` | 1440 x 900, DPR 1 | The title page after Love this, with the control reading Remove love. |
| `2026-12-10-library-ratings-1440x900.png` | `/library?tab=ratings` | 1440 x 900, DPR 1 | All ratings 1, Loved 1, and the Low Orbit row with the Loved badge. |
| `2026-12-10-library-ratings-empty-1440x900.png` | `/library?tab=ratings` | 1440 x 900, DPR 1 | Every rating count at 0 after Clear rating. |
| `2026-12-10-library-history-1440x900.png` | `/library?tab=history` | 1440 x 900, DPR 1 | The two seeded history rows, newest first. |
| `2026-12-10-library-history-empty-1440x900.png` | `/library?tab=history` | 1440 x 900, DPR 1 | The Nothing watched yet state after Clear history. |
| `2026-12-10-library-viewing-habits-1440x900.png` | `/library?tab=insights` | 1440 x 900, DPR 1 | The Viewing Habits dashboard with its six stat cards and the weekly chart. |
| `2026-12-10-library-saved-sources-1440x900.png` | `/library?tab=sources` | 1440 x 900, DPR 1 | The Saved Sources tab with the empty personal media library state. |
| `2026-12-10-library-ratings-phone-375x812.png` | `/library?tab=ratings` | 375 x 812, DPR 1 | The Ratings tab at phone width, no horizontal page overflow. |
| `2026-12-10-library-tabs.txt` | `/movies/low-orbit`, `/library` tabs | Chromium over DevTools, eight measurements | The love rating, the ratings counts and filters, the clear, the seeded history and its removal and clear, viewing habits, saved sources and phone width. Note: `docs/release/v0.6.2-library-tabs.md`. |
| `2026-12-10-discover-genres-1440x900.png` | `/discover` | 1440 x 900, DPR 1 | The category tabs, the genre filter and 32 genre cards. |
| `2026-12-10-discover-genre-filter-1440x900.png` | `/discover` | 1440 x 900, DPR 1 | The sci filter with one Science Fiction card. |
| `2026-12-10-discover-genre-page-1440x900.png` | `/genres/science-fiction` | 1440 x 900, DPR 1 | The hero count, subgenre pills, format filters, sort and the grid. |
| `2026-12-10-discover-genre-movies-1440x900.png` | `/genres/science-fiction` | 1440 x 900, DPR 1 | The Movies format filter with 7 cards. |
| `2026-12-10-discover-genre-sorted-1440x900.png` | `/genres/science-fiction` | 1440 x 900, DPR 1 | The newest sort with The Salt Meridian first. |
| `2026-12-10-discover-genre-missing-1440x900.png` | `/genres/not-a-genre` | 1440 x 900, DPR 1 | The Genre Not Found state. |
| `2026-12-10-discover-genre-phone-375x812.png` | `/genres/science-fiction` | 375 x 812, DPR 1 | The genre page at phone width, no horizontal page overflow. |
| `2026-12-10-discover-genres.txt` | `/discover`, `/genres/science-fiction`, `/genres/not-a-genre` | Chromium over DevTools, eight measurements | The genre grid, the filter and its empty state, the genre count and controls, the format filters, sorting, the unknown genre and phone width. Note: `docs/release/v0.6.2-discover-genres.md`. |
| `2026-12-10-search-idle-1440x900.png` | `/search` | 1440 x 900, DPR 1 | The idle state with Recent Searches, Browse by Genre and the scope chips. |
| `2026-12-10-search-results-1440x900.png` | `/search` | 1440 x 900, DPR 1 | The orbit query with three groups and the type counts. |
| `2026-12-10-search-movies-filter-1440x900.png` | `/search` | 1440 x 900, DPR 1 | The Movies filter with one group and one card. |
| `2026-12-10-search-library-scope-1440x900.png` | `/search` | 1440 x 900, DPR 1 | My Library Only with the scope notice and the empty state. |
| `2026-12-10-search-no-results-1440x900.png` | `/search` | 1440 x 900, DPR 1 | The zzzz query with the no-results state. |
| `2026-12-10-search-phone-375x812.png` | `/search?q=orbit` | 375 x 812, DPR 1 | The results at phone width, no horizontal page overflow. |
| `2026-12-10-search-surface.txt` | `/search` | Chromium over DevTools, nine measurements | Idle, scope chips, a grouped query, the Movies filter, the library scope, a saved search, a recent search, no results and phone width. Note: `docs/release/v0.6.2-search-surface.md`. |
| `2026-12-10-collections-dialog-1440x900.png` | `/movies/low-orbit` | 1440 x 900, DPR 1 | Add to a collection, with no collections yet and the new name entered. |
| `2026-12-10-collections-list-1440x900.png` | `/library?tab=collections` | 1440 x 900, DPR 1 | The Collections tab with Rainy Sunday at 2 titles. |
| `2026-12-10-collections-detail-1440x900.png` | `/library?tab=collections` | 1440 x 900, DPR 1 | Rainy Sundays with Rename, Export M3U and Delete, one item and its remove control. |
| `2026-12-10-collections-empty-1440x900.png` | `/library?tab=collections` | 1440 x 900, DPR 1 | The empty state after the delete. |
| `2026-12-10-collections-smart-editor-1440x900.png` | `/library?tab=collections` | 1440 x 900, DPR 1 | The smart editor with the Sci-Fi Shelf name, genre rule and live match count. |
| `2026-12-10-collections-smart-list-1440x900.png` | `/library?tab=collections` | 1440 x 900, DPR 1 | The smart card at 8 matching and 1 rule, next to the starter collections. |
| `2026-12-10-collections-smart-detail-1440x900.png` | `/library?tab=collections` | 1440 x 900, DPR 1 | The smart detail with 8 matching items and 8 poster cards. |
| `2026-12-10-collections-phone-375x812.png` | `/library?tab=collections` | 375 x 812, DPR 1 | The Collections tab at phone width, no horizontal page overflow. |
| `2026-12-10-collections-surface.txt` | `/movies/low-orbit`, `/movies/harbour-lights`, `/library?tab=collections` | Chromium over DevTools, 14 measurements | Create, add, reorder, remove, rename, delete, the smart rule and its live count, the smart detail and delete, and phone width. Note: `docs/release/v0.6.2-collections-surface.md`. |
| `2026-12-10-artwork-identity.txt` | `/series/ninth-ward`, `/movies`, `/library?tab=artwork` | Chromium over DevTools, eight measurements | Episode still identity, the episode detail still, the baseline poster, the upload and its record, the custom poster on the grid, the restore and the phone width. Note: `docs/release/v0.6.2-artwork-identity.md`. |

Runtime check in Google Chrome at 375x812: Escape closed the drawer and focus
returned to the "Open menu" button.

The Control Hub captures, the setup matrix captures, the Help and tour
captures and their traces come from Google Chrome 156 driven over the DevTools
protocol by `scripts/e2e/player-control-hub.cdp.mjs`,
`scripts/e2e/setup-matrix.cdp.mjs` and `scripts/e2e/help-tour.cdp.mjs`, not
from Playwright. The material appearance captures and their trace come from the
same Chrome build driven by `scripts/e2e/material-appearance.cdp.mjs` against a
Vite 8 dev server on 127.0.0.1:4193, because `/dev/material-lab` exists only in
the dev build.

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
- The Help and guided tour captures use Chrome key events, not a physical
  keyboard, TV remote or touch input. The tour is not a modal and does not lock
  the page behind it.
- The diagnostic report is read from the generated Blob. The downloaded file
  was not opened.
