# Kinora Production Evidence Gallery

The current Stage 00B evidence bundle is local-only at `.local/stage00b/Kinora-v0.6.2-Stage-00B-Complete-UI-Baseline.zip`. It contains 271 Chromium production-preview screenshots, an offline gallery, contact sheets, capture metadata, and historical comparisons. Its checksum is stored beside the archive.

The earlier 72-image gallery and four older native screenshots are preserved as historical comparison evidence inside that archive. They do not establish the appearance of the current committed frontend. The screenshots in the bundle were captured before the source commit; a post-commit Vite build hash comparison verifies that the latest frontend assets are equivalent.

The archive `.local/evidence/Kinora_COMPLETE_UI_Evidence.zip` contains real-user evidence and is intentionally excluded from this public review package and Git.

## UI Recovery visual reference census

This is the one-screen-per-state map for original 227 / D01 (UI Recovery, messages 6, 8–9 and 11–13). The image inventory was checked at Kinora v0.6.2 source revision dec523e5. Capture dates and build provenance belong to the images, not that inventory revision.

**User-selected direction:** Keep Kinora's existing sidebar design, logo and route organization; refine grouped bars and separators rather than replacing the shell. The UI Recovery messages approve that direction, not a particular capture. The later Sidebar redesign plan governs more specific Sidebar behavior. No exact screenshot approval for a core state was found in these original messages. Do not infer that a selected look, a running screenshot or a test pass is approval of a screen.

**Running captures:** The [v0.6.2 evidence manifest](v0.6.2-evidence/MANIFEST.md) gives historical browser context. The older README images are explicitly identified as native 0.6.0 comparisons. Neither group proves current-build behavior, device support, art rights or owner approval. Stage 00B's [state checklist](spatial-glass-programme/UI-STATE-CHECKLIST.json) lists archived evidence but does not bring the archive into this checkout.

**Exploration:** The original Home proposal and image-search boards are inspiration, not product captures or approved assets. The [Phase 1B screen studies](phase-1b-studio/screens.html) and [player studies](phase-1b-studio/player.html) are separate design studies, not implementation. The [onboarding direction gallery](spatial-glass-programme/ONBOARDING-DIRECTION-GALLERY.md) is a separate Setup workstream; its concepts do not approve the rest of the app.

### Core reference map

| Screen or state | Running entry | One visual reference | Provenance and next action |
|---|---|---|---|
| Home | `/` | [Open image](v0.6.2-evidence/2026-12-09-home-desktop-1440x900.png) | Historical running v0.6.2, 1440 x 900 px. Editorial hero and rails after explicit sample opt-in. |
| Live TV Guide | `/live` | [Open image](v0.6.2-evidence/2026-12-11-live-guide-default-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Populated sample EPG grid, distinct from the Channels layout and current empty state. |
| Live TV: Now & Next | `/live/now-next` | **Image pending** | Standalone authored runtime is recorded under original 080 (91a4601). Recover the real 1440 overview; the historical Broadcast Hub overlay is not this page. |
| Live TV: What's On | `/live/whats-on` | **Image pending** | Standalone authored runtime is recorded under original 080 (7bb7ba5 and 60e38d9). Recover the dated agenda, not a Guide grid. |
| Live TV Channels cards | `/live?view=channels` | [Open image](../images/screenshots/live-tv-channels.png) | Historical native 0.6.0, 1920 x 999 px. Current 120/240/245 boundaries are recorded under original 080; pick an authored channel-card capture when refreshing. |
| Movies browsing | `/movies` | [Open image](v0.6.2-evidence/2026-12-10-browse-movies-grid-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. The A-Z poster grid and browse controls, not movie detail. |
| Movie detail | `/movies/:id` | [Open image](../images/screenshots/movie-detail.png) | Historical native 0.6.0, 1920 x 999 px. Poster, backdrop, synopsis and actions. |
| Series browsing | `/series` | [Open image](v0.6.2-evidence/2026-12-10-browse-series-grid-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. The separate A-Z TV Shows catalogue and poster grid. |
| Series detail and season browse | `/series/:id` | [Open image](v0.6.2-evidence/2026-12-10-artwork-series-stills-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Sample S2 grid and individual episode still roles. |
| Episode details | `/series/:id/episode/:epId` | **Image pending** | The previous sample capture shows the dialog in transition. Capture a settled exact episode detail; preserve the prior still-identity evidence. |
| Library Overview | `/library` | [Open image](../images/screenshots/media-library.png) | Historical native 0.6.0, 1920 x 999 px. Do not substitute current Viewing Habits for Library Overview. |
| Library Collections | `/library?tab=collections` | [Open image](v0.6.2-evidence/2026-12-10-collections-list-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Actual list following the authored collection flow, not Movies Collections. |
| Fullscreen on-demand playback | `/watch/:ref` | **Image pending** | Capture a playing authored movie in fullscreen after checking the fullscreen element. The existing Control Hub capture is neither fullscreen nor playback proof. |
| Fullscreen Live TV playback | `/watch/:ref` | **Image pending** | Capture an advancing authored live channel with its distinct live controls; refuse a still/sample substitution. |
| Playback controls and Control Hub | `/watch/:ref` | [Open image](v0.6.2-evidence/2026-12-09-player-control-hub-1440x900.png) | Historical running v0.6.2, 1440 x 900 px. Open, focused Control Hub on an illustrative VOD route. Reference is for controls, not stream playback. |
| Persistent video mini-player | `/ while a video is docked` | **Image pending** | Use the same advancing owned decoder in the actual dock. A Browse still, audio bar or native PiP concept is not this state. |
| DVR Recordings | `/recordings` | **Image pending** | Stage 00B indexes screenshots/008-recordings.png, but its archive is not in the checked-out gallery. Recover the archived view or capture the current actual fixture state with the next capture and one saved recording. |
| Sources management | `/sources` | [Open image](../images/screenshots/sources.png) | Historical native 0.6.0, 1920 x 999 px. Current My Sources is a different organization and needs a representative refreshed reference when reviewed. |
| Audio: Radio | `/radio` | [Open image](v0.6.2-evidence/2026-12-10-audio-radio-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Discovery-only fixture, not a stream or provider endorsement. See signed 252 for distinct actual listening. |
| Audio: Music library | `/music` | [Open image](v0.6.2-evidence/2026-12-10-audio-music-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Discovery-only fixture; do not use its directory cards as the target for actual Music. |
| Settings overview | `/settings` | [Open image](v0.6.2-evidence/2026-12-09-settings-grouped-navigation-1440x900.png) | Historical running v0.6.2, 1440 x 900 px. Reference for the visible category architecture and grouped desktop navigation; snapshot at /settings/appearance. |
| Settings detail: navigation | `/settings/appearance` | [Open image](v0.6.2-evidence/2026-12-09-settings-appearance-navigation-1440x900.png) | Historical running v0.6.2, 1440 x 900 px. Reference for the detailed appearance/settings controls and Sidebar configuration location. |
| Navigation: expanded sidebar | `/settings/appearance at desktop width` | [Open image](v0.6.2-evidence/2026-12-10-shell-settings-desktop-1440x900.png) | Historical running v0.6.2, 1440 x 900 px. Historical v0.6.2 Chromium desktop shell. Owner approval applies to the existing sidebar direction, not to this exact capture. |
| Navigation: collapsed sidebar and flyout | `/settings/appearance at compact desktop width` | [Open image](v0.6.2-evidence/2026-12-10-shell-compact-flyout-1024x768.png) | Historical running v0.6.2, 1024 x 768 px. The Live TV flyout overlays Settings. The selected teal category shows through the old glass; evidence of that state, not a styling target. |

### Related states already represented or explicitly pending

| Screen or state | Running entry | One visual reference | Provenance and next action |
|---|---|---|---|
| Live TV: Catch-Up | `/live?tab=catchup` | **Image pending** | Original 080 (6ab05878) has exact run receipts. Recover a confirmed replay-scope screenshot if extending the gallery; Stage 00B 007 is historical only. |
| Phone navigation drawer | `/ at phone width` | [Open image](v0.6.2-evidence/2026-12-09-mobile-navigation-drawer-375x812.png) | Historical running v0.6.2, 375 x 812 px. Drawer focus and mobile presentation, separate from the desktop compact rail. |
| Library Viewing Habits | `/library?tab=insights` | [Open image](v0.6.2-evidence/2026-12-10-library-viewing-habits-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. The dashboard, not the Library Overview. |
| Discover genres | `/discover` | [Open image](v0.6.2-evidence/2026-12-10-discover-genres-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Genre-specific editorial layout. |
| Search results | `/search` | [Open image](v0.6.2-evidence/2026-12-10-search-results-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Actual sampled results interface. |
| Audio: Podcasts | `/podcasts` | [Open image](v0.6.2-evidence/2026-12-10-audio-podcasts-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Discovery-only fixture; not a reference for the newer subscription and Inbox arrangement. |
| Audio: Audiobooks | `/audiobooks` | [Open image](v0.6.2-evidence/2026-12-10-audio-audiobooks-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Discovery-only fixture, not availability or current chapter playback. |
| Bookshelf | `/books` | [Open image](v0.6.2-evidence/2026-12-10-audio-books-shelf-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. Running Bookshelf compared separately from spoken books. |
| Artwork Manager | `/library?tab=artwork` | [Open image](v0.6.2-evidence/2026-12-10-artwork-custom-assigned-1440x900.png) | Historical running v0.6.2, 1440 x 813 px. One actual authored custom poster record, not provider artwork or native compatibility. |

### Fill only these reference gaps

The seven pending core reference rows are Now & Next, What's On, settled Episode Details, fullscreen on-demand, fullscreen Live TV, the persistent video mini-player and DVR Recordings. Catch-Up is a related optional eighth state, not extra Home work. First recover an exact matching archived image from the existing project evidence if available. Otherwise capture just that state in the running app with authored content and record the exact build, viewport, source kind and observed state in the existing evidence manifest. The newer Guide runtime is tracked under [original 080](../release/v0.6.2-275-row-disposition.md); that text evidence is not a substitute for an image. Do not generate additional Home variants, publish a real-user archive, or use mockups as running proof.

Owner choices remain pending for individual images without recorded approval. This census does not change code or declare any product, provider or hardware requirements done.
