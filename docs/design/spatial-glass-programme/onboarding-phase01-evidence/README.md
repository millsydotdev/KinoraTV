# Phase 01 production review evidence

**Disposition: owner review pending.** These are real production-route browser captures, not prototype renders or generated concepts. The reference images remain the authority. Browser emulation does not establish native, remote-control or physical television behavior.

## Build and capture conditions

- Repository baseline: `49b4e35152a1f213fb9aecbaa59fbc08566ec5aa` on `v0.6.2`; capture was made from the current uncommitted working tree.
- Route: `/setup` in the local Vite development build at `http://localhost:5199`.
- State: onboarding version 2, status `in_progress`; Studio screenshot uses the `advanced` path with TV, Films and Podcasts interests. Welcome captures show the initial Welcome state.
- Theme and mode: Mineral Smoke environment tint. The setup surfaces use the Kinora red accent independently of the saved teal accent; the shared Kinora TV wordmark uses the fixed brand red. Latest parity captures use 1487×1058. Desktop except the TV and mobile captures.
- Input: Playwright browser interaction and viewport emulation. No physical remote, touchscreen, keyboard-only, screen reader or native shell session was used for these captures.
- Data: no provider account, real playlist, guide, personal library, credential or watch history was connected.

## Captures and references

| Surface | Reference | Production implementation |
|---|---|---|
| Desktop Welcome, 1440×900 | [Approved Welcome reference](../onboarding-phase4-prototype/review-evidence/approved-welcome-reference.webp) | [Welcome at 1440×900](welcome-desktop-1440x900.png) |
| Configuration Studio, 1440×900 | [Studio reference](../onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp) | [Studio at 1440×900](studio-desktop-1440x900.png) |
| Configuration Studio, mobile 375×812 | Responsive implementation check | [Studio at 375×812](studio-mobile-375x812.png) |
| Television Welcome, 1920×1080 | [TV Welcome reference](../onboarding-phase4-prototype/review-evidence/references/television-welcome.webp) | [TV Welcome at 1920×1080](welcome-tv-1920x1080.png) |
| Television Welcome, mobile emulation 390×844 | Supporting responsive evidence | [Mobile at 390×844](welcome-tv-mobile-390x844.png) |
| Desktop Welcome with brand red, 1487×1058 | [Approved Welcome reference](../onboarding-phase4-prototype/review-evidence/approved-welcome-reference.webp) | [Red Welcome at 1487×1058](welcome-desktop-red-1487x1058.png) |
| Configuration Studio with brand red, 1487×1058 | [Studio reference](../onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp) | [Red Studio at 1487×1058](studio-red-1487x1058.png) |
| Television Welcome with brand red, 1487×1058 | [TV Welcome reference](../onboarding-phase4-prototype/review-evidence/references/television-welcome.webp) | [Red TV Welcome at 1487×1058](welcome-tv-red-1487x1058.png) |
| Welcome, mobile emulation 375×812 | Responsive implementation check | [Mobile Welcome with brand red](welcome-mobile-red-375x812.png) |
| Configuration Studio, mobile emulation 375×812 | Responsive implementation check | [Mobile Studio with brand red](studio-mobile-red-375x812.png) |

The desktop room composition uses the user's direction to keep the original framing and position, with the foreground chair changed to a couch. The Studio includes working path and interest controls plus a contextual setup preview. The latest Studio capture uses Advanced Setup with TV and Films selected; the TV Welcome capture uses TV only. Setup highlights and the `TV` wordmark are red in the new captures without changing the saved theme accent. These changes are not visual acceptance. Direct comparison still identifies remaining differences in geometry, responsive coverage, Studio flow and composition.

## Limits

No compact desktop, tablet portrait/landscape, mobile landscape, 320 px, 4K television, large-text, high-contrast, reduced-motion, reduced-transparency, forced-colors, touch, keyboard-only, directional-navigation, gamepad, remote, screen-reader, native-shell or physical-device evidence is included. No visual similarity score is used as acceptance. The owner or independent reviewer must decide whether the reference fidelity is acceptable.
