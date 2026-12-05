# Kinora v0.6.2 - repository-wide Spatial Glass design audit

**Audit date:** 2026-12-05
**Audited ref:** `v0.6.2` at `7b1773a93984aeff0549073e80b222277f81e5bc`
**Working tree at start:** clean; branch remained `v0.6.2`
**Result:** audit and remediation plan only. No application source changed. This report does not accept the visual direction or close any existing finding.

## Scope and method

Read the current Spatial Glass design standard, programme roadmap, package reports, defect register and review ledger, plus colour, material, geometry, focus, typography, spacing, iconography and motion records. Reviewed route definitions and mounted consumers where findings required source tracing. Built the production frontend with `npm run build` (passed; existing Vite large-entry warning remains). Captures use the production preview at `127.0.0.1:5201`, Chromium, device scale factor 1, 1440 x 900 unless specified, Spatial Glass and isolated opt-in sample data. No real source address, stream, profile data or credential was used.

The gallery contains 36 retained captures with SHA-256 digests and stable `SG-01` through `SG-36` capture IDs. Every retained image was opened and visually inspected. Setup has additional 320 x 568 and 375 x 812 captures. One full-page series-detail capture is 1440 x 2491. Two invalid captures were excluded: a transient preview-server disconnect and a series detail request with an invalid ID. The latter was replaced with `/series/ninth-ward`. Exclusions and capture metadata are in `.local/spatial-glass-audit/capture-manifest.json`.

This is an evidence-bounded visual and source review. Capture claims below do not establish physical TV, native Tauri, screen reader, forced-colors, touch hardware or gamepad behavior. Those limits are listed in the verification matrix.

## Executive assessment

The production build renders the broad product surface consistently and the production guide is materially better composed than a conventional multi-toolbar schedule: schedule durations remain proportional, timeline and day overview align, and the visible channel and programme hierarchy is legible at desktop scale. Home, movie detail, series detail, setup, guide, recording and source management have purpose-built compositions. Token and preference infrastructure exists and is visible in Settings.

The overall result is not yet demonstrated as an exceptionally coherent, information-truthful premium media experience. The sample fixture contains synthetic watch history and progress, but some surfaces present it as ordinary watched/resume activity without a nearby sample marker. One valid series-detail state combines “No playable source connected” with a Resume action. Repeated blank artwork slots reduce the perceived finish of detail and related-title areas. Discovery pages for distinct media families reuse almost identical cards and promotional hierarchy. The screenshot set also shows a warm brown application canvas around cool blue-gray content surfaces under Spatial Glass. Resolved browser tokens were `--bg: #181109`, global material opacity 70%, blur 20px, saturation 1.28, sidebar/header opacity 47%, and environment tint `#b59d82`. This is an observed composition that needs owner review against the selected Mineral Smoke environment, not a token defect declared by this audit.

### Coverage summary

| Area | Evidence | Disposition |
|---|---|---|
| Routes | 36 retained captures individually inspected; route list below | Representative visible states, not every conditional route |
| Shared shell | Sidebar, PageHeader, navigation, selected route states visible across the route set | Broad visual review; not every collapsed/TV configuration |
| TV Guide | Guide, channels, catch-up and recordings captures inspected | Desktop composition reviewed; no complete keyboard/remote sequence |
| Movie and series | Browse, movie detail, series browse, valid series detail and no-stream player inspected | Sample fixture only; episode-detail alias route not separately captured |
| Audio and books | Radio, music, podcasts, audiobooks and books inspected | Resource-directory states only; active playback not exercised |
| Discovery families | Documentaries, news, sports, education, culture, gaming, languages, nature/science and archives inspected | Representative catalogue viewport only |
| Sources and artwork | Sources empty state, Add Source and Artwork Manager inspected | No import, network validation or upload performed |
| Settings/setup | Appearance, Playback & Video and setup at three widths inspected | Other Settings sections and full onboarding flow not covered |
| Overlay/input states | No-stream player route and visible controls inspected | Dialogs, nested menus, notifications, context menus, tooltip states and focus restoration not exhaustively inspected |
| Responsive | Setup at 320 x 568 and 375 x 812; main route set at 1440 x 900 | 768, 1280x720, 1920, 2560, 3840, short-window and orientation coverage not performed |
| Accessibility | Visual focus and visible text reviewed in captures | No contrast computation, screen reader, forced-colors or complete keyboard audit |
| Runtime and assets | Production render and screenshot review | No native decoder, moving-video compositing, physical display or full asset provenance audit |

## Route and component coverage matrix

`Inspected` means the retained screenshot was opened directly. `Not covered` means no claim is made for that state.

| Product area | Captured routes/state | Interaction/state coverage | Status |
|---|---|---|---|
| Setup and first run | `/setup`, 1440x900, 375x812, 320x568 | Welcome step, visible setup progress; no form completion | Inspected; 320px progress label visibly clips |
| Home | `/` | Opt-in sample catalogue; hero and rails | Inspected; demo disclosure visible in hero per prior capture |
| Discovery and search | `/discover`, `/search` | Initial route content only | Inspected; filters and result states not exercised |
| Live television | `/live`, `/live?view=channels`, `/live?tab=catchup` | Guide, channel cards, catch-up empty state | Inspected at desktop; no channel playback or selected programme drawer |
| Recordings | `/recordings` | Browser preview storage-unavailable state | Inspected; native storage state not exercised |
| Movies | `/movies`, `/movies/low-orbit` | Browse and sample detail | Inspected; no provider-backed detail |
| Series and episodes | `/series`, `/series/ninth-ward` | Browse and Season 2 detail | Inspected; `/series/:id/episode/:epId` not captured as a distinct route |
| Cinematic playback | `/watch/movie%3Alow-orbit` | Sample no-stream state | Inspected; no active video or audio element |
| Radio and music | `/radio`, `/music` | Featured resource catalogs | Inspected; no stream starts |
| Podcasts, audiobooks, books | `/podcasts`, `/audiobooks`, `/books` | Resource catalogs and import affordances | Inspected; no feed/catalogue import or reader playback |
| Discovery categories | `/documentaries`, `/news`, `/sports`, `/education`, `/culture`, `/gaming`, `/language`, `/nature-science`, `/archives` | Initial catalogue viewport | Inspected; resource details/import status not exercised |
| Library | `/library` | Overview with sample activity | Inspected; sample metrics lack a proximate disclosure in the captured viewport |
| Sources | `/sources`, `/sources/add` | Empty active-source state and Add Source form | Inspected; validation/import was not performed |
| Artwork | `/artwork` | Empty personal artwork state | Inspected; upload/assignment not exercised |
| Settings | `/settings`, `/settings/appearance`, `/settings/playback` | Default Appearance and Playback & Video sections | Inspected; full preference matrix not exercised |
| Broadcast and advanced player | Broadcast Hub, Player Control Hub, Mini Guide, audio player, expanded player | Not captured in this audit pass | Not visually verified here; previous package evidence is implementation evidence, not substituted for this inspection |
| Shared overlays | Dialogs, popovers, notifications, context menus, nested submenus, tooltips, drawers, command palette | Not captured systematically | Not visually verified here |

## Major interface assessment

- **Shell and Home:** The shell remains recognizable and persistent, while Home uses cinematic artwork and a conventional content rail structure. At the tested desktop size, shared header controls and sidebar are readable. The repeated warm shell canvas and cool slate panels create a noticeable temperature split. Home/discovery continue to depend heavily on supplied artwork and overlays; this sample does not prove matching or source provenance for real media.
- **TV Guide and channels:** The current production guide is the strongest dense interface in this set. The timeline, day overview and duration-based programme blocks read as one schedule, and the top area does not repeat the full Live TV destination list as tabs. Channel cards present status and now/next information. Package 02's own report correctly leaves native playback, full input coverage and independent review open. The audit did not test every zoom, row density, selected/focused/current/playing state, or an active stream.
- **Recordings and Catch-up:** Empty/storage-unavailable states say what is unavailable and provide next actions. The screenshot shows adequate negative space; the native recording path, conflicts and real storage capacity remain unverified.
- **Movies and Series:** Cinematic detail heroes establish title hierarchy and the series detail includes season and episode structure, watch status and demo notice. The series detail screenshot also shows repeated blank still/poster regions and the no-source/Resume contradiction recorded below. Text truncation in dense resource cards is frequent, though the captured cards retain a visible ellipsis and a detail affordance.
- **Audio, books and discovery families:** Resource pages provide category-specific names, icons, labels and source actions. Their shared resource card composition is consistent, but it gives music, radio, books, journalism, sport, education, gaming, nature and archives essentially the same discovery rhythm. Current use of initials and category gradients leaves many cards without source-identifying artwork or logos. This is coherent as a component but not yet a distinct media-family experience.
- **Library:** The page offers a useful analytics overview and continuation rail, but the captured sample metrics and activity read as real account history. The local sample dataset is explicitly synthetic and isolated in code; that distinction is not visible beside the metrics in the captured viewport.
- **Sources and Artwork Manager:** Empty states explain how to proceed. Add Source makes its source types and validation action legible. Artwork Manager's empty state describes the priority of user-assigned artwork. No network, file or persistence operation was attempted.
- **Settings and Setup:** Settings makes the two product appearance presets legible and exposes capability information as a section. At 320px, setup progress exceeds its visible container and the final step label is clipped. Other responsive layouts and all settings categories remain uncovered.

## Shared design-system adoption

| System | Evidence in mounted routes | Audit view |
|---|---|---|
| Semantic colour | Common dark text/surface palette and teal action state appear consistently across tested screens | Visual integration exists. The canvas/material temperature split deserves review. No exhaustive semantic-token census was repeated. |
| Spatial Glass material | Sidebar and floating header groups use translucency; content cards use mostly opaque slate surfaces | A useful structural hierarchy is visible, but many content panels read as solid dashboard cards. Actual material roles need route-by-route compositing and preference comparison. |
| Geometry | Rounded shell, cards, controls and detail hero repeat across routes | Consistency is visible. Nested geometry and all component states were not measured. |
| Typography | Headings, small uppercase category labels, metadata and body copy have stable roles | High-level hierarchy is readable; dense microcopy and truncated titles should be checked at larger text and smaller widths. |
| Spacing | Major page sections and cards align consistently at desktop | No complete density or viewport comparison; blank card artwork creates avoidable perceived bulk. |
| Iconography | Shared line icons appear in navigation and buttons | No exhaustive glyph/optical alignment review was made. |
| Motion/focus | No transition or full focus sequence inspected | Adoption and reduced-motion behavior remain unverified in this pass. |
| Preferences | Appearance page shows Spatial Glass and Classic; guide customization is documented in Package 02 | Settings controls exist, but persistence and visible effect were not tested for every preference/surface pair. |

## Information presentation gaps

| Gap | Evidence and risk | Needed evidence/remediation direction |
|---|---|---|
| Sample playback progress | `demoLibrary()` seeds watch history/progress; captured series says “8 of 18 episodes watched” and the library overview shows sample counts. A page note says title/episode details are illustrative, but does not say watch activity is simulated. | Label sample activity at each personal-metrics surface, or visually distinguish fixture activity from saved user activity. Keep the real/sample storage separation. |
| Playback availability | Valid series detail shows “No playable source connected” and still exposes a Resume action for an episode with sample progress. This may lead users to an unavailable playback path. | Make the primary action reflect source availability and sample fixture status; preserve resume when a playable provider exists. |
| Resource claims | Discovery banners/cards include descriptive phrases such as “verified reporting,” “verified direct streams,” “non-partisan” and “legal.” This audit did not validate those claims against current providers or capture their provenance. | Treat these as unverified source copy until each claim has a source and update policy; distinguish a resource description from a Kinora verification result. |
| Technical media facts | Movie and series fixtures include certificates, audio, subtitles and other metadata. Sample mode has disclosure, but no full property-by-property provenance or regional rating review was done here. | Keep sample labels adjacent to technical specifications; verify the regional authority before presenting any rating as official. |
| Device capability | Playback settings reports browser/system codec capability in the captured state. Source code documents the platform dependency; native OS/device variation was not sampled. | Validate the rendered result in native WebKit on supported platforms and distinguish browser capability from actual stream/device output. |
| Artwork/source identity | Many resource cards use initials and abstract category gradients; several series episode/related-title images render as blank solid blocks in the capture. | Audit all shipped raster/vector assets, broken/missing paths, match identity and fallback lifecycle. Use a meaningful category fallback when a title image is unavailable. |

## Asset and classification register

| Asset group | Inspected evidence | Finding/status |
|---|---|---|
| Movie/series hero art | Home, movie and valid series detail captures | Cinematic crops generally support text legibility. Full per-title match/provenance audit not completed. |
| Episode and recommendation art | `34-series-detail-valid-1440.png` | Several card art regions are visibly blank. Confirmed visual quality defect KUI-AUD-003. |
| Discovery resource marks | Radio through archive route screenshots | Many cards use initials/gradients without an authentic provider mark; consistent fallback style but weak source identity. Recommendation KUI-AUD-004. |
| Official rating marks | `AgeRatingBadge.tsx` selects authority-specific vector files for BBFC and MPA values; code comments call assets official | This pass did not independently verify every asset's authority, region, copyright/provenance or rendered legibility. Do not infer authenticity from the component comments alone. |
| AI-created catalogue artwork | Repo says fictional-catalogue art is AI-generated and must not be regenerated without owner approval | No new art generated. Existing asset matching and the entire `public/art/` inventory were not individually reconciled in this pass. |
| UI mockup contamination | Not exhaustively checked against all production assets | Incomplete verification; retain the existing artwork contamination record and do not close it here. |

## Prioritised audit findings

These IDs are new to this audit. Existing `KUI-*`, `LOCAL-*` and historical records are unchanged. No entries were inserted into the established defect register, and its 30 open findings, 22 Stage 04A source observations and 66 unavailable historical findings remain as recorded.

### Must address before visual acceptance

#### KUI-AUD-001 - Sample viewing activity reads as real user history

- **Priority/type:** P1, confirmed presentation/provenance issue.
- **Case:** With opt-in sample mode, the valid series detail renders “8 of 18 episodes watched” and progress, while the disclosure only says the title and episode details are illustrative. The Library overview also presents counts and viewing activity without a nearby sample label in the captured viewport (`src/screens/Library.tsx:233-285`).
- **Source:** `src/state/store.tsx:176-213` seeds the sample progress/history; `src/screens/SeriesDetail.tsx:327-335` displays progress and narrower disclosure; Library overview metric surface is in `src/screens/Library.tsx`.
- **Impact:** A user may mistake fixture activity for saved personal viewing history.
- **Minimal direction:** Add a concise sample activity label at the progress/analytics surface or distinguish synthetic activity visually and semantically. Do not mix with real profile data.
- **Programme mapping:** Package 02, Stage 10; shared provenance treatment belongs with Package 01/03 shared patterns.

#### KUI-AUD-002 - Resume conflicts with explicit no-source state

- **Priority/type:** P1, confirmed rendered contradiction; source-level action path needs follow-up.
- **Case:** `/series/ninth-ward` shows “No playable source connected” while the sample episode with progress exposes “Resume.” The visible action communicates playback availability the same screen denies.
- **Source:** `src/screens/SeriesDetail.tsx:327-335` and episode rendering/action region near `src/screens/SeriesDetail.tsx:390-430`; sample progress comes from `src/state/store.tsx:176-213`.
- **Impact:** Users can enter an unavailable player flow and cannot tell whether Resume is a real playback action or sample decoration.
- **Minimal direction:** Gate playback actions on a playable source; where progress is synthetic, label it and use a non-playback action such as details. Preserve Resume for genuinely playable items.
- **Programme mapping:** Package 02, Stage 10 and Stage 11.

### Should address in the next authorised design pass

#### KUI-AUD-003 - Series episode and recommendation art falls back to blank blocks

- **Priority/type:** P2, confirmed visual defect.
- **Case:** The valid series-detail full-page capture shows several episode stills and recommendation images as flat empty blocks, while other cards have full artwork. This creates a broken/missing-image impression inside a cinematic detail page.
- **Source:** `src/screens/SeriesDetail.tsx:264-299` and episode cards near `src/screens/SeriesDetail.tsx:390-430`; inspect corresponding artwork keys in `src/data/catalog.ts` and `public/art/` during remediation.
- **Impact:** The detail surface looks unfinished and loses episode recognition and hierarchy.
- **Minimal direction:** Provide a designed, title-specific fallback or fix the unresolved asset mapping. Verify loading/failure and fit/crop states against each item.
- **Programme mapping:** Package 02, Stage 10; do not generate replacement art without owner approval.

#### KUI-AUD-004 - Discovery cards flatten distinct media families into one directory pattern

- **Priority/type:** P2, subjective design recommendation supported by captures.
- **Case:** Music, radio, books, podcasts, news, sports, education, culture, games, languages, nature/science and archives share the same gradient/initials card, metadata footer and Add Source/Details actions. The repeated structure is consistent but gives little sense of listening, reading, watching, learning or live event use.
- **Source:** representative routes under `src/screens/` and the shared resource-card family in `src/components/ResourceCard.tsx`.
- **Impact:** The product reads as a collection of source directories rather than a premium media centre with purposeful family-specific information hierarchy.
- **Minimal direction:** Keep shared identity and controls but vary the leading information and presentation by resource type; surface artwork/provider identity where available and distinguish actual playback-capable resources from catalogues/APIs.
- **Programme mapping:** Existing Package 02, Stages 10-12; shared pattern direction in Package 01. This is a design recommendation, not an authorization for additional scope.

#### KUI-AUD-005 - Setup progress clips at the minimum supported width

- **Priority/type:** P2, confirmed responsive visual defect.
- **Case:** At 320 x 568 the final “Finish” step is clipped by the horizontal progress container.
- **Source:** `src/screens/Setup.tsx:33-39, 57-63`; corresponding rules in `src/screens/Setup.css`.
- **Impact:** Users cannot read all steps at the narrowest requested viewport.
- **Minimal direction:** Reflow, abbreviate with accessible full labels, or make the step list intentionally scrollable with a visible cue. Recheck 320 and 375 widths.
- **Programme mapping:** Package 01, Stage 06B.

#### KUI-AUD-006 - Spatial Glass canvas and content surfaces have a strong temperature split

- **Priority/type:** P2, confirmed visual observation; acceptance is subjective and requires owner comparison.
- **Case:** In the Spatial Glass production captures, the outer canvas/sidebar read warm brown while many main content surfaces read cool blue-gray. The split is repeated across discovery, library, sources and settings; it competes with the preset description “Mineral night tones, soft amber highlights.”
- **Source:** `src/lib/theme.ts:173` and appearance resolution around `src/lib/theme.ts:221-298`; theme backgrounds are also defined in `src/styles/global.css:103-205`.
- **Impact:** Warm ambient canvas and cool slate panels can look like unrelated themes instead of one optically lit material system.
- **Minimal direction:** Compare the default Spatial preset with a matched capture of each intended environment/tint; adjust only if the approved reference confirms this is outside the desired palette. Preserve user tint and accent customisation.
- **Programme mapping:** Package 01, Stages 01-03; requires owner visual decision and independent review, not an audit-side palette replacement.

### Verify before asserting

#### KUI-AUD-007 - Discovery copy makes provider-verification claims without visible evidence

- **Priority/type:** P2, source risk/incomplete verification.
- **Case:** Several category banners and resource descriptions use terms such as “verified,” “non-partisan,” “legal” or “direct streams.” These are static catalogue descriptions; this pass did not establish that Kinora recently verified each claim or that the provider remains available.
- **Source:** `src/data/discoveredResources.ts` and shared resource rendering in `src/components/ResourceCard.tsx`.
- **Impact:** A user may read catalogue copy as a current Kinora validation or quality guarantee.
- **Minimal direction:** Audit each assertion against a dated source and define what “verified” means; present source-reported claims separately from checks Kinora actually performs.
- **Programme mapping:** Package 02, Stage 12; retain guarded fetch and explicit import boundaries.

No other new candidates are promoted to findings from this pass. Smaller typography, spacing and optical-alignment observations remain in the grouped recommendations above pending full state and viewport evidence.

## Existing programme mapping and remediation plan

The current eight-package programme remains intact. This audit does not start or authorize another package. The following maps the findings to the existing programme only:

| Existing package/stages | Audit work to carry forward |
|---|---|
| Package 01, Stages 01-03, 05-07 | Compare default Spatial and environment-tint captures; complete shared material, geometry, typography, motion, overlays, setup responsive and accessibility review. Address KUI-AUD-005/006. |
| Package 02, Stages 08-09 | Finish Guide, channel, Catch-up and DVR interaction/device verification. The desktop guide composition was inspected here; do not infer full acceptance. |
| Package 02, Stage 10 | Align sample disclosure, progress provenance, source-aware actions and title/episode artwork. Address KUI-AUD-001/002/003 and verify provider/resource claims. |
| Package 02, Stage 11 | Exercise real supported playback, no-source/recovery states, controls and bright/dark moving video compositing. Ensure source-aware resume/play actions. |
| Package 02, Stage 12 | Visually audit Broadcast Hub, Mini Guide and Player Control Hub transitions; distinguish verified device output from advertised/detected format; review family-specific resource discovery. |
| Packages 03-08 | No new findings are assigned in this audit. Keep their existing scope and owner authorization requirements. |

### Recommended order

1. Reconcile sample progress and action availability with the already-implemented demo disclosure and no-source states.
2. Repair or intentionally design missing episode/recommendation artwork fallback without generating assets.
3. Fix the 320px setup step overflow.
4. Review the current default Spatial render against the approved reference; change tokens only after that comparison.
5. Complete the missing routes, overlays, device modes and accessibility matrix before making a visual acceptance claim.
6. Verify discovery claims and classification/art provenance as a separate content/asset pass.

## Production screenshot gallery

Open the [local screenshot gallery](../../../.local/spatial-glass-audit/gallery.html). Its [capture manifest](../../../.local/spatial-glass-audit/capture-manifest.json) records each retained file's dimensions, commit, route, viewport, fixture, appearance, resolved material settings, input mode, capture ID and SHA-256. Captures are local ignored evidence and are not added to the repository. The valid series-detail capture is full-page; the rest are viewport captures unless their filename indicates an alternate setup viewport.

## Verification limits and blockers

- Build: `npm run build` passed on the audited commit. Existing large entry chunk warning remains; no new build comparison was performed in this audit.
- Visual verification: 36 retained PNGs were inspected individually. The route set is broad but not exhaustive for conditional states or every mounted overlay.
- Viewports: most captures are 1440 x 900. Only setup was inspected at 320 x 568 and 375 x 812. No audit evidence at 768 x 1024, 1280 x 720, 1920 x 1080, 2560 x 1440 or 3840 x 2160.
- Input/accessibility: no complete keyboard-only sequence, screen reader, touch hardware, remote/gamepad, focus restoration, forced-colors, reduced-transparency or large-text verification. Screenshot review alone is not WCAG conformance evidence.
- Playback/hardware: no active media was played. No native Tauri window, decoder output, moving video, subtitle collision, casting device, physical TV overscan or hardware performance was reviewed.
- Source/data: no live source or external resource was fetched. Static catalogue claims and official rating artwork provenance are not independently substantiated by these captures.
- Historical findings: the register states that the original 66 independent findings are unavailable and zero have been reconciled. This audit does not reconstruct or invent them. Existing 30 open findings and 22 source observations are preserved unchanged.
- Acceptance: owner palette approval and independent visual acceptance remain pending. This report is not a release or stage acceptance decision.

## Audit record

No application source or version was changed. The only repository deliverable from this pass is this report. Screenshots, manifest and gallery are under ignored `.local/spatial-glass-audit/`. No tests were added or run. Production build was inspected from current `v0.6.2` HEAD; no branch, commit or release action was taken.
