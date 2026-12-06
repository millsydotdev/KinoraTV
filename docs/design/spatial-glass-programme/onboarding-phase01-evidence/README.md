# Phase 01 production review evidence

**Disposition: owner review pending.** These are production `/setup` route captures from the local Vite app, not prototype renders. The approved references remain authoritative. Browser emulation does not establish native shell, physical TV, remote, touch or assistive technology behavior.

## Capture conditions

- Branch: `v0.6.2`; application version: `0.6.2`.
- Repository head before the current CSS-only visual correction: `fb60476f437a9224a2a641b98ac0d3893746e800`. The capture reflects the current working tree, including the warm room scrim, separate cool TV scrim and Studio viewport scrolling.
- Route: `/setup` at `http://127.0.0.1:5199`, in isolated Playwright context `kinora-phase01-baseline`.
- Welcome state: onboarding v2, in progress, no interests selected. Studio comparison: Easy Setup selected, Live TV and Films & Series selected.
- No provider account, real playlist, guide, personal library or watch history was connected. Browser storage is isolated from Kinora's real data.

## Current renders

| Surface | Viewport | Capture | Reference |
|---|---:|---|---|
| Room Welcome | 1920×1080 | [Current production render](welcome-room-verified-1920x1080.png) | [Approved Welcome reference](../onboarding-phase4-prototype/review-evidence/approved-welcome-reference.webp) and user's supplied room mock |
| TV Welcome | 1920×1080 | [Current production render](welcome-tv-verified-1920x1080.png) | [TV Welcome reference](../onboarding-phase4-prototype/review-evidence/references/television-welcome.webp) and user's supplied astronaut mock |
| Configuration Studio | 1487×1058 | [Current production render](studio-current-1487x1058.png) · [Reference beside production](studio-reference-vs-production.webp) | [Studio reference](../onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp) |
| Configuration Studio | 1440×900 | [Top](studio-current-1440x900.png) · [Footer reached by internal scroll](studio-current-1440x900-footer.png) | [Studio reference](../onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp) |
| Room Welcome | 390×844 | [Full-page mobile render](welcome-room-mobile-390x844.png) | Responsive inspection only |
| TV Welcome | 390×844 | [Full-page mobile render](welcome-tv-mobile-390x844.png) | Responsive inspection only |

## Comparison findings

- The separate layouts are retained: the desktop Welcome uses the warm room and couch composition, while TV Welcome uses the cool astronaut composition and its distinct headline, interest chips and five setup cards.
- At 1920×1080, the TV render is pixel-identical to the user-supplied astronaut screenshot (0 differing pixels). The room render differs in 3,402 pixels out of 2,073,600 (0.164%); the composition, palette, copy and control positions match by visual inspection. Small differences are renderer-level pixels, not a layout change.
- The Studio remains a close implementation rather than an accepted exact match. Production adds a **Save and leave** sidebar action, labels the reference's singular **Media Library** as **Media libraries**, and uses a less luminous selected Easy Setup treatment. The reference and production images are supplied side by side for review.
- At 1440×900 the page stays within the viewport; the Studio's center column scrolls internally to reach its footer. This was checked after the CSS change.
- At 390 px, both Welcome layouts are vertically scrollable. The TV cards reserve space for their right-arrow controls, so descriptions no longer sit beneath the arrows.

## Limits

This pass did not verify tablet, mobile landscape, 320 px, 4K, keyboard-only, gamepad, native remote, physical TV, screen reader, forced colors, large text, reduced motion, native shell or real provider behavior. Studio action destinations and production operation outcomes are not accepted by screenshot comparison. No Phase 01 requirement is closed by these captures.
