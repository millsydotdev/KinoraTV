# Onboarding visual comparison

These comparisons put the three recovered references beside fresh browser captures of the isolated Phase 4 prototype. They record implementation evidence, not owner approval or production readiness.

## Selected desktop welcome

The selected reference is the owner's desktop welcome. It defines the room mood, left-aligned copy, five grouped interests, teal glass controls, one primary setup action, and quieter restore, sample, and defer actions.

| Selected desktop reference | Corrected Phase 4 at 1440 × 900 |
|---|---|
| ![Selected desktop reference](approved-welcome-reference.webp) | ![Corrected browser capture](a15-welcome-framing/desktop-1440-after.webp) |

The [earlier side-by-side](comparisons/approved-welcome-side-by-side.webp) records the original discrepancy: the room television sat farther right and was cropped at the viewport edge. The corrected desktop-only treatment uses the existing artwork and keeps the full television on screen. The prototype retains its preview disclosure and actual interactive controls.

| Desktop viewport | Earlier build | Current build |
|---|---|---|
| 1440 × 900 | [Earlier framing](a15-welcome-framing/desktop-1440-before.webp) | [Full television frame](a15-welcome-framing/desktop-1440-after.webp) |
| 1920 × 1080 | [Earlier framing](a15-welcome-framing/desktop-1920-before.webp) | [Full television frame](a15-welcome-framing/desktop-1920-after.webp) |

The browser comparison exercised the five actions' keyboard order and the Easy/Advanced entry, across desktop, handheld, tablet and TV layouts. The framing change is confined to this prototype's desktop Welcome. These captures don't certify the other Design Studio or Guided Setup sections, native/physical input, or owner approval.

The preserved reference sources are:

- Selected welcome: `approved-welcome-reference.webp`, source PNG `/home/millsy/.codex/generated_images/01a247a1-309e-7b30-8cea-24019790f7b9/exec-420e3c1e-3603-468e-bc4f-c73ce48c85c4.png`.
- Welcome style sample: `references/desktop-welcome-style-sample.webp`, source PNG `/home/millsy/.codex/generated_images/01a247a1-309e-7b30-8cea-24019790f7b9/exec-b42368c2-90be-4643-a805-0a3f33cdf33e.png`.
- Studio: `references/spatial-configuration-studio.webp`, source PNG `/home/millsy/.codex/generated_images/01a247a1-309e-7b30-8cea-24019790f7b9/exec-26111069-4b88-4d92-b220-9de01b9f3ce1.png`.
- TV: `references/television-welcome.webp`, source PNG `/home/millsy/.codex/generated_images/01a247a1-309e-7b30-8cea-24019790f7b9/exec-61293de5-099f-4945-b495-20c5392593e0.png`.

## TV setup keyboard replay

The isolated Phase 4 prototype passed all ten browser cases at TV dimensions (1920 × 1080 and 3840 × 2160). On each viewport, the five primary actions were fully visible. Actual arrow keys advanced through all five in both directions with visible focus, and Down reached the optional interests. Easy Setup opened and resumed the same path after Back. Separate fresh sessions activated Advanced, Restore inspection (Apply remains disabled), sample browsing, and defer. See the [exact interaction receipt](a05-tv-keyboard/receipt.json) and captured focus frames at [1080p](a05-tv-keyboard/1920-directional-controls.webp) and [4K](a05-tv-keyboard/3840-directional-controls.webp).

The replay used `scripts/verify-a05-tv-actions.browser.mjs` against the exact isolated build with a fresh browser context per case. Set `KINORA_ORIGIN` to the loopback HTTP preview of that build, `VERIFIED_INDEX` to its local built index, `EVIDENCE` to a writable evidence folder, and `PW_REQUIRE` and `KINORA_CHROMIUM` to the existing local browser tools.

The 1080p result is for this prototype, not the older production route that overflowed. It uses the retained astronaut artwork, but does not establish that file as the exact originally attached reference. TV dimensions and mapped keyboard events are not physical TV or remote acceptance.

## Spatial Configuration Studio

![Studio reference beside current Phase 4 at 1440 by 900](comparisons/studio-side-by-side.webp)

The prototype keeps the three-column relationship: grouped navigation, central setup choices, and a contextual preview. It expands the compact reference navigation into the complete configuration sections, uses a single illustrative catalogue item rather than three preview rows, and makes the selected setup path explicit. The selected state uses the same teal accent as the welcome. Individual views are captured for [appearance](33-studio-appearance-1440x900.webp), [Live TV sources](34-studio-live-tv-sources-1440x900.webp), [integrations](35-studio-integrations-1440x900.webp), and [backup and restoration](36-studio-backup-restoration-1440x900.webp).

## Television welcome

![TV reference beside current Phase 4 at 1920 by 1080](comparisons/tv-side-by-side.webp)

The TV mode now uses the supplied astronaut artwork, a TV-specific headline, five large vertical setup actions, optional interests after those actions, and restrained teal selection. The TV composition differs from the desktop view instead of scaling the desktop card layout. At 3840 by 2160 the content scales up and remains within the viewport.

## Earlier direction and Phase 3

The earlier routes are preserved in the [concept gallery](../../onboarding-concepts/). Phase 3 screen compositions and editable previews remain in the [Phase 3 gallery](../../ONBOARDING-PHASE-3-GALLERY.md). The closest Phase 3 welcome comparison is [the cinematic 1440 by 900 composition](../../onboarding-phase3/previews/01-welcome-1440x900.webp). The first Phase 4 Adaptive Hybrid capture remains available as [historical desktop evidence](01-welcome-desktop.png); its source remains in Git history at `a7b1b54`.

## Fresh capture set

The numbered captures below are from the isolated prototype served from its own Vite root on 2026-12-06. For desktop Welcome the corrected captures linked above supersede 20–21; the latter preserve the earlier framing. PNG originals at the same pixel dimensions are preserved outside the repository in `/home/millsy/.codex/generated_images/Kinora-onboarding-review-2026-12-06/`.

| Surface | Capture |
|---|---|
| Desktop welcome, 1440 by 900 | [20](20-welcome-1440x900.webp) |
| Desktop welcome, 1920 by 1080 | [21](21-welcome-1920x1080.webp) |
| Compact mobile, 320 by 640 | [22](22-welcome-320x640.webp) |
| Mobile, 390 by 844 | [23](23-welcome-390x844.webp) |
| Tablet portrait, 834 by 1112 | [24](24-welcome-tablet-portrait-834x1112.webp) |
| Tablet landscape, 1112 by 834 | [25](25-welcome-tablet-landscape-1112x834.webp) |
| TV welcome, 1920 by 1080 | [26](26-tv-welcome-1920x1080.webp) |
| TV welcome, 3840 by 2160 | [27](27-tv-welcome-3840x2160.webp) |
| Configuration Studio, 1440 by 900 | [28](28-studio-1440x900.webp) |
| Guided Live TV setup, 1440 by 900 | [29](29-guided-setup-live-tv-1440x900.webp) |
| Invalid source address, 1440 by 900 | [30](30-source-invalid-address-1440x900.webp) |
| Valid fixture retry, 1440 by 900 | [31](31-source-retry-success-1440x900.webp) |
| Guided review, 1440 by 900 | [32](32-guided-setup-review-1440x900.webp) |
| Studio appearance, 1440 by 900 | [33](33-studio-appearance-1440x900.webp) |
| Studio Live TV sources, 1440 by 900 | [34](34-studio-live-tv-sources-1440x900.webp) |
| Studio integrations, 1440 by 900 | [35](35-studio-integrations-1440x900.webp) |
| Studio backup and restoration, 1440 by 900 | [36](36-studio-backup-restoration-1440x900.webp) |
| Studio appearance, 390 by 844 | [37](37-studio-appearance-390x844.webp) |

Earlier Phase 4 screenshots numbered 01 to 19 are historical; they do not show this revision. The restored Adaptive Hybrid source and Phase 3 evidence remain preserved.

## Checks and limits

- Prototype build, unit tests, and Sites worker tests are run from the prototype directory and recorded in `design-qa.md`.
- Browser viewport checks found no horizontal overflow at any listed desktop, mobile, tablet, or TV size. The mobile welcome is vertically scrollable by design.
- Address rejection and fixture retry use only reserved example hosts. No provider, file, media server, device, account, backup, or network connection is contacted.
- Browser captures do not verify the native Tauri shell, real remote hardware, assistive technology, localization, or production integrations.
- Visual approval remains with the owner. The composition is not pixel-identical to the reference; the visible TV crop defect was repaired and the previous framing remains available for comparison.

### Independent A15 evidence check

Original A15 (Assess Onboarding Designs, source lines 242–265) is the isolated Phase 4 comparison and screenshot matrix, not installed production acceptance. At exact source `9c42994a668cd4e062427195d92438c5f05c8a26`, the entire prototype tree matched `a988c90`. The 18 numbered captures, three comparative images and four desktop framing frames decoded and were visually inspected together. This review used retained screenshots, not new browser runs for all 18 cases.

- The eight required Welcome viewports were verified from image dimensions: desktop 1440×900 and 1920×1080; compact phone 320×640; phone 390×844; tablet 834×1112 and 1112×834; TV 1920×1080 and 3840×2160.
- The mounted screenshots show the Guided Live TV and Review screens, grouped Studio and specific appearance, source, integration and backup sections. The invalid-address and successful local-fixture retry are visibly different states, with no implied live source.
- Desktop: the cropped television on the original comparison is now fully framed in the retained paired desktop captures at both resolutions. Studio: navigation, active workspace and contextual preview remain distinct; the more complete navigation and one preview item are recorded differences. TV: separate astronaut composition, five available start actions and quieter interests are visible; content density and relative spacing are not identical. The [directional replay](#tv-setup-keyboard-replay) independently shows that all five fit, focus and activate in each TV-sized browser layout.
- This evidence says nothing about owner approval, production setup, native integrations or physical device behavior.

A fresh [Chromium matrix receipt](a15-current-browser-matrix.json) on the same pinned source records 26 actual captures, with measured dimensions and file hashes. It repeats the eight Welcome layouts and exercises the Studio, Appearance, Sources, Integrations, Backup, guided Live TV, invalid address, successful local fixture retry, and Review on desktop and narrow touch layouts. No outside services or real user data were contacted.
