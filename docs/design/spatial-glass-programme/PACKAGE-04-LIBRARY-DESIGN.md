# Package 04 design: personal Library and viewing habits

Design scope: Continue Player Redesign C22 (original #234), source lines 1254–1288. Source snapshot SHA256 `1313a4f18e4751b085cdf26a8117df6af7b1040dfde643490ab1cb3f04af07fd`. Current behavior was inspected against KinoraTV v0.6.2 cloud v266 `375beff7629d615136a4a6788e6c8aee62648f56`. This is the requested personal Library design direction, not implementation acceptance or a redesign of Sources and Artwork Manager (C23).

## 1. Keep personal entertainment first

Keep the existing Library and stable tabs, links and profile filter. Give the Overview one task-led scroll rail. At desktop, a single item in progress can take a wide lead position only when it is the active profile's real resume point and can actually be opened. Otherwise show the first available personal shelf: Watchlist, Favourites, Recently watched, or Collections. An empty first-run Overview offers **Add media** and a smaller **Explore the library** action only when the latter opens useful content. Sample content has its own explicitly named destination. Do not use a sample poster to fill a personal empty state.

```text
Library                       [Profile]
Overview | Local Media | Watchlist | Favourites | Collections | More
Continue watching             [Last saved title] [Resume]
Watchlist                     [Saved title A] [Saved title B] [See all]
Favourites                    [Saved station] [Saved title C] [See all]
Collections                   [Weekend films] [See all]
Recently watched              [Saved activity …] [See all]
Viewing Habits ›              [Optional, short summary or no activity]
```

Illustrative only; omit empty shelves instead of showing a wall of empty cards. Entries skipped by width in the wireframe, including Artwork, Ratings & Preferences, Saved Sources and Hidden Items, keep their actual routes and accessible tab labels; `More` is a composition option, not an authorization to hide controls or introduce a second nested navigation. At 390 px prefer the already working horizontally scrollable Library tab strip, one rail and 44 px actions; restore active tab and focus on return from details. At TV map the same top-to-bottom sequence, no automatic playback from focus, and test remote behavior separately. No viewing chart sits above an entertainment shelf.

## 2. Keep the verbs and data separate

| View | What belongs there | Primary action and failure behavior |
| --- | --- | --- |
| Overview / Continue | Active profile's saved position in a known, permitted title. Row label describes its origin. | Resume only a resolved item with known playback capability. If the source disappeared, retain the reference and show **Unavailable** with an intentional route to its source, not a similar title. |
| Watchlist | Deliberately saved for later; no implied completion or queue membership. | **Open title** first, **Remove from Watchlist** in its own menu. Retain saves across refresh; failed deletion keeps the row and focus. |
| Favourites | Profile-owned explicit favourites. Music favourites keep the owned Music list and exact track identity. | **Open** the exact supported item; **Remove favourite** changes only this list. Never substitute another copy or tune while opening a station's details. |
| Collections | User-curated account/profile titles in their chosen order; smart rules, when supported, count current eligible results rather than pretending those are pinned. | **Open collection**, then edit/reorder in its detail. Remove means remove the reference. Delete collection doesn't delete titles, favourites, or watchlist items. Empty and failed rule evaluation aren't the same. |
| Playlists | Explicit playable sequence, using the existing Music Playlists surface for local tracks. | **Open playlist**, then **Play** only after an intentional user action. Reorder preserves occurrences; missing files retain positions and an unavailable label; deleting playlist does not delete files. |
| Recently watched | Actual saved activity and separately labelled manual watched markers. Resume position is not elapsed viewing. | **Open details**, **Resume** when truthful, and explicit history removal. Keep known unavailable identity pending refresh. Not a reason to expose provider-only metadata or another profile's rows. |
| Local Media | Connected folder and imported titles, not generic discovery. Preserve exact shared-device mount behavior and profile permission checks. | **Open** a connected collection or **Connect folder** when empty. On failure show **Check connection / Retry** without discarding saved references. Reuse the shared add-media location and permission flow; disconnect never deletes media files. |

An owner action does not turn a provider assertion into a Kinora verification. User-set attributes (favourite, list placement, marked watched), imported local catalogues, provider metadata, and **Sample** are four provenance classes. Labels attach to the relevant content, not to one blended count. Keep visibility scoped to the active household profile; a shared device folder is not proof that its previous reader or viewer belonged to this profile. Seeded samples are not added to personal totals, recents, sync, or analytics. Saved Sources is a profile’s short list of references, not a clone of the provider management console. Setup uses the same acquisition handoff and checkpoints as Library when local media is missing.

## 3. Make Viewing Habits optional and legible without colour

Use the existing Viewing Habits tab as the secondary destination, never a dashboard above the personal shelves. Its display contract is **activity recorded on this device for this profile**. Distinguish known zero from unavailable data. Use dated saved-activity counts, titles marked watched, saved resume positions and known format counts. Do not invent elapsed watch time, bytes consumed or reporting across devices. Keep resume values as positions, not an additive consumption metric. Use `Unclassified` for data without an authoritative media kind rather than assuming a genre.

- Weekly activity uses date and title-record count in a readable list with identical totals to its accompanying bars. Every zero remains an explicit value where data is available. Screen readers get one date/count pair per bar. A small **No saved activity** caption replaces an unnecessary gridded empty chart.
- Format distribution uses neutral comparison plus template contrast-checked text, and visible format names with counts and percentages. No label requires its colour or position. A visible total and explicit denominator (saved title records in the period) avoid mixing distinct metrics. Decorative fills and axes stay out of the accessibility tree.
- Existing accent/material tokens provide bar/fill boundaries; ordinary values use normal foreground. Distinct semantic tokens are reserved for genuine states such as unavailable or retry, not arbitrary genre colours. Use an outline/line and numeric labels when forced colours flatten the fill. Prefer a count list rather than cramped charts on small phones. No animation required to read a change.
- Keep analytic copy and graphs subordinate in the visual hierarchy, and never assign play actions to a count, graph bar or sample.

## 4. Workgroup dependencies and proof gates

| Finding | Current source boundary | Required later implementation evidence |
| --- | --- | --- |
| KUI-AUD-014 | [Library](../../../src/screens/Library.tsx) already separates Overview and Viewing Habits. [Viewing Habits](../../../src/screens/ViewingHabitsTab.tsx) already discloses positions versus time and supplies labelled counts. [Chart styles](../../../src/screens/ViewingHabitsTab.css) include an accent fallback and still need styled-state and contrast evidence. | Report the measurement scope, fixture totals, empty/unknown rows, text/forced colours and contrast, keyboard/touch and actual phone/desktop layout. Verify Overview remains entertainment first. |
| KUI-AUD-007 | [Sources](../../../src/screens/Sources.tsx) retains directory and owned-source entry points; the historical concern is provider assertion provenance, not an inherent quality score. | Coordinate C23; verify source-reported status does not masquerade as connected/checked. Show the time and scope of any genuine check. Do not change provider behavior in this Library direction. |
| KUI-AUD-012 | Sources owns contextual add; its route still contains both header and empty-state Add Source candidates. This design only governs the Library handoff. | Coordinate C23; verify one contextual primary action in an empty connected-source view, return to the exact opener and no removed route. |
| Data/ownership | [Media acquisition](MEDIA-ACQUISITION-DESIGN.md) defines the shared location flow. [Collections evidence](../../release/v0.6.2-collections-surface.md) proves a narrow demo workflow, not cross-provider or cross-profile acceptance. | Owner/Guest, demo off/on, unavailable and returning source, save/remove cancellation/retry, two same-title identities, resume opening the original content, and profile-local counts on refresh/reload. Fixtures are distinct from real provider/native/hardware proof. |

Allow collection cards, tab strips, ordinary list rows, dialogs and diagnostics to reuse the existing shared language, but do not add a parallel Library store, copied Setup form, source credential surface or new analytics tracker. Review C22 composition first, coordinate C23 and onboarding, then implement and verify each separately authorized product row. No provider was contacted and no new live, native or visual implementation is asserted.
