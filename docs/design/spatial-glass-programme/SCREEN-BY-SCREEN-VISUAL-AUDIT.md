# Screen-by-screen visual audit

**Audit date:** 2026-12-05
**Ref:** `v0.6.2` at `7b1773a93984aeff0549073e80b222277f81e5bc`
**Capture environment:** Chromium production preview, isolated sample data, Spatial Glass, device scale 1. The 36 original retained images were individually reopened and inspected. Nine additional production captures cover search results, Home overlays, the episode dialog and Guide menus. See the local gallery and capture manifest for provenance and hashes.

This is a visual and information-design review, not acceptance. The browser evidence does not establish native Tauri, physical display, live provider, playback, assistive technology or remote-control behavior. No source implementation or programme finding was changed. Scores use the rubric in `VISUAL-QUALITY-SCORECARD.json`; dimensions without direct evidence are marked `unverified`.

## Overall assessment

The application has a recognisable shell, broad route coverage and a handful of purpose-shaped media compositions. Home, Discovery, movie detail and the Guide use artwork or task structure to create a stronger first read than a generic settings dashboard. The Guide’s overview and duration-scaled schedule have a sound visual foundation. The notification popover, profile menu and command palette also show that small surfaces can be compact and readable.

The work does not yet read as one exceptional premium product. On the captured Spatial Glass default, the environment is distinctly warm brown while the content and overlay surfaces remain cool slate. Most interface surfaces are still solid rectangular panels with border, shadow and rounded corners; blur is not consistently doing visible compositional work. Surface geometry, line weight and corner relationships vary by family. The number of control chips, title rails and card footers often wins over editorial hierarchy. Dense source and media metadata wraps into narrow lines. Repeated resource-directory cards make unlike media families feel interchangeable.

The clearest stop-ship quality issue is information truth in sample mode: synthetic watch progress is presented as ordinary watched/resume activity, while the episode dialog and context actions still say “Watch Now” when the sample cannot play. A second concrete issue is narrow setup clipping. Several visual concerns are subjective recommendations, not defects: notably the amber/brown environment against slate surfaces and how far the product should lean into glass.

## Route-by-route review

Scores are in the scorecard by route and capture ID. The notes below explain the most consequential score deductions. All route captures are 1440 x 900 except where listed.

| Route / screen | Evidence | Visual review |
|---|---|---|
| Setup | SG-01 1440x900, SG-02 320x568, SG-03 375x812 | The welcome content is centered and legible at desktop and 375px. At 320px the last step label “Finish” is cut by the progress row. The screen is a plain canvas with small inset panel styling and does not establish the material identity set by the main shell. The step sequence is useful, but the horizontal list has no visible overflow cue. |
| Home | SG-04, SG-37 notifications, SG-38 profile, SG-42 context menu | Strongest full-bleed cinematic composition in the set. The fixed left rail and content rail pattern make the page legible, but the number of rails and the large side hub compete for the hero. Its primary “Watch Now” action and continuation actions are not made source-aware in sample mode. The expanded context menu is tall and covers the top content; action groups lack hierarchy. |
| Sample player | SG-05 | The captured no-stream state relies on poster artwork, so a stopped/failed/unavailable state is not apparent while controls are hidden. This is a state-coverage concern, not a claim that the player cannot reveal controls on interaction. Active playback, loading, recovery, subtitles and moving-image contrast were not captured. |
| Discover | SG-06 | The featured artwork and broad title hierarchy are inviting. Below the hero, category tiles and rails return to repeated dashboard rows. The page’s visual rhythm depends heavily on supplied artwork; asset identity and rights are outside this screenshot review. |
| Search | SG-07 initial, SG-41 results | Initial search has useful recent/genre entry points but leaves a large lower field unused. Results are grouped by media type and are easier to scan, though the right half remains low-information and metadata has little typographic separation. Suggestions/autocomplete are not directly captured; SG-41 is results, not suggestion state. |
| Live TV Guide | SG-08, SG-44 Tools, SG-45 Filters | The day overview, major time labels, channel identity and proportional programme widths form a coherent schedule. The category chip rail continues beyond the visible right edge with a partially clipped item. The programme grid still has heavy cell boundaries, and channels with long programme titles compress text at narrow durations. Filters and Tools use visually dense popovers that sit over the schedule. Time zoom, density and row-count alternatives were not exhaustively captured. |
| Live TV channels | SG-09 | Channel marks, number, name and programme summary are useful. Status badges appear as broad red LIVE capsules across sample channels; the screen does not clearly distinguish scheduled/on-air status from an active stream in this view. Compact channel identity could use more source/availability hierarchy. |
| Catch-up | SG-10 | The empty-state action is understandable and the page has an explicit destination. The hierarchy is sparse relative to the large shell area. Real archive capability, expiry and playable item states were not tested. |
| Recordings | SG-11 | Storage unavailability is explicit and the empty-state action is clear. The information panel and tabs occupy two horizontal bands before the empty state, which leaves little editorial focus. Browser-preview state is not evidence for native DVR storage. |
| Movies | SG-12 | Hero treatment and title metadata establish cinematic intent. Rail controls, metadata, demo notice and action row are crowded around the feature. The source-availability meaning of Watch Now should be kept consistent with the no-source state. |
| Movie detail | SG-13 | Artwork and title lead the page; technical details are grouped and readable. A stronger separation between verified metadata, sample information and unsupported playback capability would increase trust. Rating asset provenance is not verified. |
| Series browse | SG-14 | The hero/rail approach is familiar and readable, but repeats the same hierarchy as Movies instead of using episodic or collection-oriented information. |
| Series detail | SG-36 full page | Seasons and episodes are scannable, but the page is very long and repeats card structures. Several episode or related-art slots show empty/flat fallbacks. A synthetic watched count and Resume affordance sit beside a demo notice that says title/episode details are illustrative, not that progress is simulated. |
| Episode detail dialog | SG-43 | The large artwork and metadata columns have an intentional hierarchy. The dialog is nearly full width, with a solid slate body and independent header surface; the hero image, playback CTA, watched state and season controls occupy a long stacked panel. “Watched” and “Watch Now” are visibly contradictory in sample mode. The backdrop is very dark and the panel has little visible optical separation. |
| Radio, Music, Podcasts, Audiobooks, Books | SG-15 to SG-19 | Category identity icons help distinguish routes, but resource cards share gradient/monogram artwork, a title, dense metadata, and repeated action groups. One radio result leaves conspicuous unused area; audiobook “Add Source” wraps at the card width. Reading and listening use cases are not sufficiently distinct in the card hierarchy. |
| Documentaries, News, Sports, Education, Culture, Gaming, Languages, Nature/Science, Archives | SG-20 to SG-28 | Each page has a category identity, yet the catalogue and cards reuse the same directory grammar. Metadata such as provider names and classifications can wrap into narrow blocks; cards are visually uniform even when the user task differs (watch, read, learn, browse an archive). |
| Library | SG-29 | Useful filters and overview counts, but many secondary tabs, metrics and activity surfaces compete for first position. Demo activity appears as ordinary library data without an adjacent sample disclosure in the capture. The distribution bar uses literal orange and blue alongside the accent token. |
| Sources | SG-30 | Empty state communicates how to start. The header and empty-state repeat Add Source, adding a second primary action without a new decision. The large open area is purposeful but the empty panel reads as a generic bordered card rather than a designed setup surface. |
| Add Source | SG-31 | The form is logically grouped and the user can understand source type. It reads as a conventional dark form; staged import feedback, invalid URL and source test states were not captured. |
| Artwork Manager | SG-32 | Metrics and filters precede a large empty panel. The first viewport does not explain which artwork is available locally, missing, matched or waiting for provider data. Empty-state language should prioritize the next useful action. |
| Settings | SG-33 | The long left subnavigation is dense and has many peers; its vertical list competes with the app sidebar. Generic row/control form remains the dominant visual language. Search, section expansion and long-window behavior were not tested. |
| Appearance | SG-34 | Preview cards help users understand theme choice, but the captured actual composition does not resolve the central warm-canvas/cool-surface split. The page should show the active rendered environment, not only preview tiles. |
| Playback & Video | SG-35 | The page is readable but dense, form-led and long. Capability and hardware-result labels are not evidenced by the image; no control outcome or supported-device state is asserted here. |

## Shared composition observations

### Spatial Glass and environmental composition

Computed appearance evidence in the preceding audit and the captured result show a warm brown canvas/tint around cool slate content surfaces. The design standard describes Spatial Glass as mineral night tones with soft amber highlights. This combination may be intended, but the current scale of warm tint makes the canvas and inner panels read as separate themes. Across the Gallery, the sidebar, page controls and overlay panels mostly read as tinted solids; a material token or blur value alone is not proof of optical glass. The review does not recommend changing the palette before owner comparison against the approved references.

The modal, Tools and Filters screenshots demonstrate the contrast: these are uniformly opaque-looking slate blocks with narrow borders and generic depth shadows. Their content remains legible, but their edge treatment and corner scale are not visibly related to the larger page shell. Most cards likewise rely on dark fill, thin outline and shadow rather than a considered combination of backdrop response, localized light and media context.

### Type, spacing and information density

Primary titles and body text are generally readable at 1440 x 900. Secondary labels, timestamps, provider identities and category metadata are frequently small and low contrast relative to high-contrast title/action treatments. Several card footers compress year, classification, provider and action into the same narrow region. Horizontal chip rows expose overflow by clipping rather than by indicating continuation. Dense information is not consistently progressive: some screens repeat counts, pills, technical tags and section subtitles where a single well-composed line would suffice.

### Geometry and repetition

The shell sidebar, Settings cards, menu panels, media cards, Guide cells and dialogs use different corner radii and surface boundaries. The variation can be valid by task, but it currently reads as component ancestry rather than a deliberate geometry scale. Repeated content rails give Home and media discovery a broad library feel, while the small-screen reader and source catalogue still look like lists of generic cards.

## Required design direction for remediation

1. Resolve sample-data truth and source-aware actions before polishing playback visuals.
2. Recompose the shared environmental/material hierarchy against the approved Spatial Glass references. Preserve separate user accent, environment tint and material settings.
3. Establish a small, visible geometry and spacing grammar for shell, content, menus, dialogs, dense rows and media artwork; apply it through existing shared components.
4. Redesign repetitive discovery cards around user task and actual resource type while retaining shared identity and action conventions.
5. Make overflow intentional and discoverable. Reflow setup progress, guide categories and metadata at the sizes that currently clip or wrap.
6. Complete interaction-state evidence for keyboard focus, pointer hover, pressed/selected, busy/error, reduced transparency, large text and remote navigation before scoring those states.

## Evidence limits

The audit directly covers the 36 original captures and 9 added captured states. It does not cover every conditional route, content size, profile, accent, material preset, native Tauri window, active stream, actual hardware output, screen reader, remote/gamepad, touch device, forced colors, reduced transparency, large text or physical viewing distance. The component review marks those states as unverified. The detailed route and capture matrix is in the JSON scorecard and annotated gallery.
