# Spatial Glass craftsmanship review

**Review date:** 2026-12-05
**Scope:** Visual execution of the existing Spatial Glass implementation at `v0.6.2`; no implementation or acceptance decision.

## Design intent and observed result

The Spatial Glass standard calls for a dark, mineral environment with controlled highlights, translucent surfaces, functional depth, and readable media content. It explicitly rejects generic glassmorphism and blanket blur, and expects materially different roles for structural, floating, dense, modal, menu, player and cinematic surfaces. The program also says visual approval of the environment palette is pending.

The production screenshots show that the design system is architecturally present: appearance and material preferences resolve, surfaces carry roles, and fallback tiers exist. This proves a configurable material architecture, not a convincing result. At the captured default, the rendered canvas is warm brown while content and overlays are blue-gray. Most large surfaces look opaque. Menus, dialogs and guide panels rely on filled rounded rectangles, thin outlines and drop shadows. There are few visible signs of directional reflection, localized edge response or backdrop-sensitive translucency. A few compact surfaces, notably the notification and profile popovers, layer cleanly, but they do not establish a distinct material language for the whole product.

The overall craftsmanship score is **4.7/10** in the captured-state scorecard. This is not a general usability score. It reflects strong art-led hierarchy on select screens and a capable design-system foundation, offset by uneven material expression, surface repetition, inconsistent geometry, metadata density, clipping and misleading sample activity.

## Optical and environmental critique

### The canvas and panel temperatures diverge

The captured appearance places a strongly amber/brown ambient canvas around cool slate panels. The Stage 01/04A standard describes Mineral Smoke, but the current screenshot does not read as one mineral environment with restrained amber light. It reads as a warm shell and cool cards occupying the same page. This should be evaluated against the approved reference at the same route, crop, viewport and brightness before changing any tokens. This is a comparison request, not a palette rejection.

### Material roles collapse toward one opaque treatment

On the Guide, Settings, Sources, Library and media details, boundaries are generally announced by a solid fill, thin stroke and rounded rectangle. Context menu, guide filters and episode dialog present the same general dark-panel vocabulary despite different depth and task. In the context menu (SG-42), the menu is readable but is a tall slab over a busy top rail. In the guide overlays (SG-44/45), popovers float above dense schedule cells but do not visually separate through a distinctive optical treatment. The episode dialog (SG-43) has a flat header bar and solid body with the artwork doing most of the visual work.

Material detail should be selective: translucency must preserve text contrast, while dense reading and data areas can remain more solid. Current use tends toward opacity as the primary means of achieving legibility. The production result needs perceptible backdrop response, controlled edge lighting and distinct depth, not additional blur or stronger outlines by themselves.

### Geometry is present but not yet a composition system

The large sidebar, modal, popover, card, settings section, guide row and chip use varying corner treatment. Some variation is necessary, but nested corners and internal insets do not consistently relate. Dense card footers and menu rows sometimes have the same capsule/card weight as the primary action. The result is an interface built from many individually rounded parts rather than a small geometry scale that helps explain hierarchy.

### Lighting lacks a consistent source

Artwork receives cinematic scrims and the hero uses light and dark image regions effectively. Interface panels do not always appear to share a lighting direction with each other or with the environmental canvas. Highlights are subtle enough that many surfaces read as dark opaque UI. Stronger lighting should not be applied indiscriminately: focus, selected, active playback and live broadcast need different shapes and semantic meanings from a material reflection.

## Detailed craft dimensions

| Dimension | Observed strength | Craft gap | Remediation outcome |
|---|---|---|---|
| Composition | Home, Discover and film detail establish a clear image-led first read. The Guide aligns the day overview with the timeline. | Long rails, repeated cards and large companion hubs compete with the primary job. Search and several directory screens leave broad areas under-composed. | Give each route one dominant task and stage supporting controls/content by importance. |
| Spatial Glass | Shared material roles and user preferences exist. Profile and notification surfaces are compact. | Most surfaces appear opaque; menu, filter and dialog roles are not optically distinct. | Show restrained translucent floating controls above a stable environmental canvas, with solid dense data regions. |
| Geometry | Rounded cards and clear selected control states are broadly consistent within some families. | Corner radii, nested insets, outlines and shadows vary by lineage. | Define and apply a small geometry rhythm for shell, content, card, control, popover and dialog. |
| Spacing/alignment | Main Guide channels align and timeline rows map consistently. | Small-card metadata compresses; broad page spacing is not always purposeful; chip rails clip. | Align text baselines, reserve metadata space, and expose intentional overflow or reflow. |
| Typography | Page and hero titles have useful scale and weight. | Supporting metadata, chips and labels are often too small/quiet compared with primary pills and buttons. | Rebalance title, body, supporting, metadata and control roles; test distance and large text. |
| Surface separation | Overlay stacking is visible and generally understandable. | Borders and shadow carry too much of the separation; flat panels are common. | Use meaningful light falloff and backdrop modulation with legible fallbacks. |
| Artwork | Hero and detail artwork adds the strongest premium quality. | Blank episode/related blocks and monogram/gradient resource cards reduce identity and completion. | Use correct resolved artwork or designed, category-appropriate fallbacks. |
| Motion/state | Static selected and active controls are identifiable. | Resting captures do not show motion, focus, pressed, busy, recovery or state transitions. | Capture real state transitions; do not infer quality from static stills. |

## Recommendations by priority

### P1: protect trust before surface polish

Make synthetic progress, watched marks and player actions unmistakably sample-only. Hide or rename playback actions when no playable source is connected. Align the hero, card, context menu, episode detail and Library behavior. This is a cross-screen craft issue because contradictions undermine the premium finish even when the cards are attractive.

### P1: resolve the environmental reference

Compare the actual Mineral Smoke default against the approved reference using matched production captures and computed-style evidence. Preserve user customization and Classic styling. The owner must decide whether the warm/cool split is desired; do not normalize it by taste alone.

### P2: complete the material language

Tune structural, floating, menu, modal and dense reading roles separately. Show backdrop response and localized edge light on floating surfaces while retaining solid fills where readability needs them. Validate over both bright and dark artwork and under reduced transparency. Reuse the registered material system rather than adding component-specific hardcoded glass.

### P2: unify geometry and rhythm

Use the existing geometry tokens, spacing scale, typography roles and focus architecture. Check sidebar-to-content insets, card art-to-footer boundaries, button groups, menu spacing and dialog nesting. Do not add more nested capsules as a substitute for hierarchy.

### P2: raise content-specific craft

Use real identity and content structure for resource families. Tune card layout for station/listening, book/reading, series/episode, news/current affairs and archive/catalogue. Remove empty artwork appearance where an intentional fallback can carry identity. Keep classification and technical marks authoritative and separately styled.

## Reference and stage relationship

The authoritative guidance is `DESIGN.md`, `docs/design/spatial-glass-programme/DESIGN-STANDARD.md`, `MATERIAL-ARCHITECTURE.md`, `MATERIAL-ROLE-REGISTER.json`, `GEOMETRY-ARCHITECTURE.md`, `TYPOGRAPHY-STANDARD.md`, `SPACING-STANDARD.md`, `ICONOGRAPHY-STANDARD.md`, `FOCUS-ARCHITECTURE.md`, `MOTION-STANDARD.md` and `STAGE-04A-REPORT.md`. The screenshots document the implementation output; they do not supersede approved mockups.

The required visual work stays within the existing eight packages and stage IDs. Package 01 owns shared shell, overlay and material language. Package 02 owns the Guide, cinema, player and broadcast surfaces. Packages 03 and 04 own resource families and library/source/artwork. Package 05 owns Settings organization and the appearance controls. Package 08 owns integrated responsive/accessibility/performance refinement and final review. This review does not open, authorize or accept a stage.

## Not assessed

No physical display, native Tauri compositing, live video, HDR, actual output formats, viewing-distance legibility, screen reader, touch hardware, gamepad, forced colors, reduced transparency, high text scale, GPU performance or color-managed comparison was performed. These are explicit verification items, not assumed pass states.
