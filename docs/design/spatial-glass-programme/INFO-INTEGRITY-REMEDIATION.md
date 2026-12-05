# Information Integrity Remediation

Scope: authorized KUI-AUD-001, KUI-AUD-002 and KUI-AUD-008 work on `v0.6.2`. Finding IDs and historical dispositions remain unchanged; this report records implementation evidence without changing the audit register's status.

## KUI-AUD-001: synthetic activity versus personal history

Demo-mode library state is no longer sent through the outbound client-library sync effect or direct client-sync mutations. In sample mode, remote library data is not merged into the displayed library. Home labels its seeded rail as sample activity and says that simulated progress is separate from personal history. Cards carry a Sample marker and open details without entering playback. Library analytics, continuation and history identify sample data. Sample series progress and episode dialogs disclose simulated data and source availability.

Changed: `src/state/store.tsx`, `src/screens/Home.tsx`, `src/screens/Library.tsx`, `src/screens/SeriesDetail.tsx`, `src/components/EpisodeDetailModal.tsx`.

## KUI-AUD-002: unavailable playback actions

Shared media context menus only show Watch Now for a resolved item with a real stream URL outside demo mode. EpisodeCard defaults to nonplayable and requires callers with real sources to opt in. Episode dialogs hide playback actions unless explicitly marked playable. Home sample hero and continuation items open details, and companion status differentiates scheduled content, connecting state and actual playback. Scheduled Home items no longer use a LIVE label.

Changed: `src/components/Tiles.tsx`, `src/components/EpisodeDetailModal.tsx`, `src/screens/Home.tsx`, `src/screens/Library.tsx`, `src/screens/LiveTV.tsx`, `src/screens/SeriesDetail.tsx`.

## KUI-AUD-008: browser storage measurement

The browser implementation of `getStorageVolumesInfo()` reports no measured volumes and zero measurement totals. Home and Local Media show capacity as unavailable unless a positive measured capacity is present. Native storage reporting is unchanged.

Changed: `src/lib/native.ts`, `src/screens/Home.tsx`, `src/screens/LocalMediaTab.tsx`.

## Regression evidence and limitations

Regression coverage was added or updated in `src/state/storePrivacy.test.tsx`, `src/lib/native.test.ts`, `src/screens/HomeAcceptanceFunctional.test.tsx`, `src/components/Tiles.test.tsx` and `src/components/EpisodeDetailModal.test.tsx`. The isolated native fixture run also exercised real source playback and confirmed playback history records the fixture channel, with no tokens or upstream URLs exposed in the page.

Before captures are retained in `.local/spatial-glass-audit/screenshots/`: Home `01-home-1440-spatial.png`, Home/player `02-home-watch-demo-player-1440.png`, Library `27-library-1440.png`, Series detail `34-series-detail-valid-1440.png`, Home companion panel `40-live-library-panel-open-1440.png`, context menu `42-home-context-menu-open-1440.png` and episode dialog `43-episode-detail-modal-1440.png`. After captures are in `.local/visual-craftsmanship-recovery/`: matched Home, context menu and browser player states in `gallery.html`, plus `integrity-after-library.png`, `integrity-after-series-detail.png`, `integrity-after-episode-dialog.png` and `integrity-after-local-media-storage.png`. The gallery links both evidence sets and records hashes. The capture conditions differ between the published before set and new after set; these are evidence of the changed labels/actions, not a controlled visual score comparison.

The tests verify demo-mode publication suppression, sample routes/actions, nonplayable and explicitly playable episode states, shared context menu gating, and unavailable browser storage. Full provider-reported history, profile migration, every playback connection/failure state, native storage edge cases and all mounted consumers remain subject to their owning Package 02/04 stages. This report does not close the KUI findings in the published register.

## Additional frontend integrity work (2026-12-05)

The separate comprehensive frontend refinement also removes automatic BBFC/MPA inference from bare rating strings, removes fabricated `PG` values from local/reference media, makes demo movie/series certificates optional, and applies the existing Show media ratings preference to classification marks and browse captions. Current verification is limited to targeted tests and isolated browser interaction; full rating-system/country/source propagation and asset usage permissions remain unresolved. Category hero claims and status controls now describe recorded catalogue information, but curated resource descriptions still contain historical verification language and no live availability check was performed. These changes are tracked as `LOCAL-*` findings in the established defect register; they do not close KUI-AUD-001/002/008.
