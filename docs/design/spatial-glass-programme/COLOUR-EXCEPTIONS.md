# Retained Fixed-Color Exceptions

The machine-readable inventory at `COLOUR-USAGE-INVENTORY.json` records source location, value, classification and reason for each CSS color declaration or frontend source color literal. Run `npm run check:colors` to detect a stale inventory after code changes. A `legacy or erroneous declaration` entry is a review candidate, not a finding that its meaning is known or that it should be recolored.

| Exception | Reason retained |
|---|---|
| Kinora logo and authored brand marks | Preserve the identity authored into the asset. Theme accent changes must not recolor brand artwork. |
| Official age and content classification marks | Preserve mandated symbol and backing contrast; local cinema context does not alter the official mark. |
| Media posters, backdrops, covers, thumbnails and artwork | These are content assets, not interface palette values. Use scrims and readable semantic overlays around them. |
| Live, recording, delayed, buffering, connection, success, warning, error and restricted states | Preserve independent operational meaning. Broadcast live remains red through `--live`; it no longer tracks accent text. |
| Hardware color-button hints | Red, green, yellow and blue communicate the physical TV remote buttons. |
| Technical visualizations | Keep colors that distinguish measured channels, status series or visual data. |
| Cinematic and artwork overlays | Retain dark controls and artwork scrims where contrast must remain stable over media. Surface and focus roles inherit the explicit cinema palette. |
| User-selected profile avatar colors | A profile's saved avatar color is independent profile decoration and is already user data, not an application accent alias. |
| Pre-hydration defaults | `global.css` retains a default dark/red fallback so first paint is styled before preferences resolve. Runtime values are replaced by the central resolver. |
| Theme picker previews and curated theme samples | Their swatches show the selected preset or fixed demonstration sample; they are not production application surfaces. |

The inventory currently reports literal colors across all production source files under `src/`, including values in dynamic data and authored assets. It is deliberately conservative and may list multiple values from a single gradient or shadow. Do not bulk-replace records based only on their literal value. Inspect the selector, caller and rendered use first.

`COLOUR-REVIEWED-BASELINE.json` records the current declaration IDs and one explicit status per record: manually reviewed declaration, confirmed legitimate fixed exception, or unverified consumer. The current baseline covers 8,976 declarations: 144 manually reviewed, 0 confirmed fixed exceptions and 8,832 explicitly unverified consumers. Sixty-five retired blur-length records remain in `retiredRecords` with their prior unverified statuses and notes preserved; they are not current color-inventory coverage. Automatic categories remain discovery hints. A new declaration must be classified and added to the reviewed baseline before `npm run check:colors` passes; regenerating the inventory alone cannot approve it. This is a tracked baseline, not a claim that every declaration has been individually reviewed. The scanner excludes custom properties named `--glass-blur` or `--glass-blur-*`: these are blur lengths consumed by `backdrop-filter`, not color declarations; other color-bearing declarations remain inventoried. When line shifts change generated IDs, preserve the prior status and note only for a one-to-one match on file, selector, property, value and source kind; unmatched declarations remain unverified and require review.

## Stage 02 material boundary

These existing source-level opacity values are registered for material review and intentionally unchanged in Stage 01B:

| Surface | Current source value | Owner for follow-up |
|---|---|---|
| Broadcast Hub | `src/components/BroadcastHub.css`: `rgba(13, 16, 24, 0.92)` and `rgba(10, 12, 18, 0.94)` | Stage 02 material composition |
| Media Context Menu | `src/components/MediaContextMenu.css`: `rgba(18, 20, 26, 0.96)` | Stage 02 material composition |
| Audio Player Bar | `src/components/AudioPlayerBar.css`: `color-mix(in oklab, var(--raised) 92%, transparent)` | Stage 02 material composition |
| Video Player panels | `src/screens/Player.css`: fixed panel fills at 0.92 (3), 0.94 (5), and 0.96 (2) | Stage 02 material composition |

These are implementation observations, not verified visual defects. Stage 02 can add global and per-surface opacity, blur, tint, saturation, highlights, shadows, reflections and material intensity. Stage 01B keeps ownership of semantic palette roles, contrast-aware foregrounds, interaction states and cinema-context aliases.

Component-specific visual craft issues remain owned by their corresponding later audit stage. They should be recorded as findings only after current rendered evidence establishes the issue.

Known inventory limits: source literals are recorded at their physical source line, while CSS declarations preserve their selector and property. Dynamic color expressions whose output is assembled entirely from runtime variables cannot be enumerated as concrete colors by static scanning. Native Android resources are outside this frontend inventory and remain in the Stage 21 visual scope.
