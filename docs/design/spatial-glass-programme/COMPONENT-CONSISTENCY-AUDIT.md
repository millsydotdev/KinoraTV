# Component consistency audit

**Audit date:** 2026-12-05
**Evidence:** 45 production screenshots, with direct detail captures for notification, profile, context menu, command palette, episode dialog and Live TV Tools/Filters. Full mounted-component state coverage was not attempted; unobserved states are called out.

## Shared shell and navigation

The sidebar is recognizable and persistent across the desktop route set. Its grouping, icon/label pairing and selected route treatment are stable. Its dense label count makes the left rail feel like a complete information architecture by itself; screen-specific tabs, filters and category rails then add parallel navigation. The Guide combines the Live TV subsection, the selected Guide destination, Categories, All/Favourites/Recently Watched and genre filters in close succession. These are not all duplicates, but their visual priority is too similar.

The PageHeader is more compact than a single enclosing slab, as Package 01 intended, but route actions can still split across header and page content. Sources is a specific duplicate: Add Source appears as a header action and in its empty state. The Settings subnav is particularly long and uses one repeated row pattern for many categories.

## Surface families

| Family | Evidence | Consistency/craft finding |
|---|---|---|
| Header/sidebar | All desktop route captures | Persistent structure is clear. Canvas temperature and inner surface hue do not read as one resolved environment in the current default capture. Border, shadow and opacity dominate. |
| Buttons and chips | Home, Guide, detail, Settings | Primary teal fill is recognizable, but secondary actions range from pill, outline rectangle, text button and icon-only. Nearby Guide chips, toolbar buttons and category labels compete. Compact source-card actions wrap at narrow card widths. |
| Menus and popovers | SG-37/38/39/42/44/45 | Notification and profile menus are compact and clear; command palette has a useful focused hierarchy. Context menu is much taller and obscures content. Guide Tools and Filters use filled panels with dense content and no distinct material treatment. Anchoring, viewport collision, focus restoration and keyboard behavior were not fully tested. |
| Dialogs and drawers | SG-43, episode details | Episode dialog has strong artwork and readable title. It uses a broad solid body and a separate flat header, and repeats watched/play actions in the hero and body. Other dialogs/drawers were not visually captured in this pass. |
| Dropdowns and tooltips | SG-45 shows a closed sort selector; no rich tooltip state | The select is legible in its resting state, but option menu anchoring, keyboard selection, viewport collision and tooltip content/depth are unverified. |
| Media cards | Home, Movies, Series, Resource pages | Film artwork cards have coherent image-led identity. Resource cards rely on repeated monogram/gradient and footer geometry, which suppresses category differences. Some cards show blank art fallbacks. |
| Guide rows/cells | SG-08, SG-44, SG-45 | Duration-proportional geometry and row alignment are good foundations. Cell separators are visually assertive. Category overflow clips at the right edge; the open popovers obscure underlying schedule content. Focus/selected/current/playing states were not captured as a complete matrix. |
| Empty/loading/error | SG-10/11/30/32 and SG-05 | Empty states state a next action, but some large panels feel generic. Browser preview storage state differs from native. Skeletons, loading art, network failures, retry/undo and recovery variants were not systematically captured. |
| Ratings/progress/sliders/toggles | SG-13/34/35 and static components | Static rating and progress presence is visible. Hover, selected, keyboard focus, dragging, disabled and high text scale states remain unverified. Progress cannot be assumed genuine when seeded by sample mode. |
| Player and audio overlays | SG-05 only | One no-stream player capture does not show the complete overlay family. Broadcast Hub, Mini Guide, Player Control Hub, audio queue, playback controls, subtitle selector, recovery and persistent dock transitions remain unverified by this audit. |
| Remote hints | No direct hint-state capture | Contextual visibility, wording, TV focus behavior and occupied screen area are unverified. |
| Scrollbars | Various screens | No deliberate scrollbar-focused evidence. Width, thumb contrast, overlay behavior and remote focus are unverified. |

## Component-level consistency findings

### Context menu

SG-42 shows a single long menu with Watch Now, Open Details, watched state, watchlist, favorites, collection, progress removal, copy, diagnostics and hide. The surface is readable, but equal-weight rows and separators make frequent navigation and destructive/hide actions part of one undifferentiated vertical list. It overlaps the top content rail and takes roughly half the viewport height. `Tiles.tsx` generates Watch Now from route/ref shape, rather than verified playability; the sample card therefore offers an action with no actual source. Menu style is a dark rectangular glass-like panel but appears almost fully opaque in the capture.

### Guide tools and filters

SG-44 and SG-45 show the expected anchored controls, but the filter panel places a select, provider grouping, multiple colored genre chips and organize action in one compact stack. The Tools panel has five similarly weighted entries. The category rail beneath them reaches the viewport edge with a visibly cut item. The screenshot confirms these are visual collisions/overflow concerns; it does not prove that controls are unreachable with horizontal scrolling.

### Episode dialog

SG-43 has a very wide surface, artwork, breadcrumbs, episode number, runtime, age mark, watched status, synopsis, Watch Now, Watched, Add to Watchlist, season controls and next-episode context. Several actions repeat the same watched/play concepts already represented above. The sample state makes the duplication contradictory. The dialog needs fewer repeated action affordances and a clearly source-aware hero action; it should keep useful metadata.

### Resource cards and media tiles

`ResourceCard` supports compact, square, poster and wide variants, but the captured categories still repeat the same main information order. Long provider names, category labels and assertions compress or wrap. The audiobook add action breaks onto two lines. In broader catalogue routes the card monogram is repeated and the core functional type (stream, API, dataset, directory, RSS, OPDS) is often not the strongest visible fact.

### Settings controls

The Appearance page has preview cards that help, but Settings as a whole relies on a long subnavigation and many repeated form rows. In the screenshots, settings card backgrounds are comparatively opaque. Current on/off/focus and disabled states are not represented in these captures, so they are not scored as verified. A supported capability should be distinguishable from an unavailable platform capability, and toggles/sliders need an evident value/label pairing.

## Consistency principles for the next existing package work

1. Preserve one shell navigation model and make page-level filters subordinate to their content region.
2. Establish consistent control heights, label roles, focus rings and touch/remote targets from the existing tokens.
3. Give primary, secondary, tertiary and destructive actions visibly distinct roles; use disclosure to reduce menu length without hiding core tasks.
4. Use material roles by depth and density; do not make every panel equally opaque or equally rounded.
5. Treat artwork, source identity, capability, status and progress as separate semantic layers.
6. Reflow text and actions before ellipsizing or clipping; keep a discoverable overflow cue when horizontal scrolling is intentional.
7. Verify hover, pressed, selected, focus-visible, disabled, busy, success, error and dismiss/focus-restoration behavior for each overlay family.

## Evidence boundary

No code was changed. The screenshots are desktop Chromium captures using isolated fictional fixtures. This review does not establish runtime support or accessibility for the native shell, touch, screen reader, gamepad/remote, forced colors, reduced transparency, increased text scale, 320px layouts beyond Setup, or actual streaming/media output. Components without direct screenshot evidence remain unverified rather than assumed consistent.
