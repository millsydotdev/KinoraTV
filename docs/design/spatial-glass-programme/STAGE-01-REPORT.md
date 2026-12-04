# Stage 01: Semantic Colour Architecture

## Outcome

Stage 01 implements versioned appearance preferences and a single runtime colour resolver in `src/lib/theme.ts`. It supports the existing six themes, nine curated accents, System mode, validated custom/companion accents, four accent distributions, bounded intensity, optional environment tint, semantic status roles, and an explicit cinema context. Existing profiles keep their current storage keys; legacy records receive safe defaults without changing profile isolation. Presets select a concrete theme and clear custom environment tint.

The shared MediaCategoryPage toolbar now fits its search field and filter controls on the same row at the reproduced 1440×900 News viewport, leaving the TV remote hint unobstructed. This addresses the Stage 00B overlap at the shared layout source.

No dependency or app version change was made. Stage 02 material composition and any global visual restyling remain out of scope.

## Inventory and evidence

- `COLOUR-USAGE-INVENTORY.json` contains 6,829 generated declaration/literal records. `npm run check:colors` checks that this generated evidence remains synchronized with source.
- `UI-STATE-CHECKLIST.json` preserves the Stage 00B archive and records 50 captured, 569 representative-only, and 160 not-captured items in its reconciled current view. These are coverage labels, not acceptance.
- Local evidence under `.local/stage01/` contains 90 screenshots: 33 desktop routes, responsive samples at 430, 768, and 1920 pixels, the appearance/theme/accent/distribution matrix, the News overlap before/after, and forced-colors/reduced-transparency samples. Screenshots use demonstration catalogue content and do not include saved source addresses.
- Browser checks covered requested/resolved theme behavior, system scheme changes without rewriting the stored request, curated and custom accents, distribution tokens, Settings presets, viewport width, and the corrected News toolbar bounds.
- The overlap is classified as locally corrected in `DEFECT-REGISTER.json`; the reported zero open visual findings refers only to the local reviewed set. It does not mean the app is defect-free.

The ZIP review package is generated separately from this report and contains the evidence gallery, screenshots, generated inventory, and machine-readable test results.

## Verification

The repository CI-equivalent command is `bash scripts/ci-local.sh`; its final result is recorded in the adjacent evidence package. Additional Stage 01 checks include the generated colour-inventory check, version validation, production build, and JSON parsing of the checklist, inventory, and defect register. The build succeeds with Vite's existing warning that the main JavaScript chunk exceeds 500 kB. Cargo audit exits successfully with the repository's configured exceptions and reports the allowed `chrono` unmaintained advisory.

Native GUI smoke testing was not performed for this stage. This stage does not change Rust, Tauri capabilities, CSP, IPC, or native storage behavior. Forced-colors and reduced-transparency were sampled in browser emulation; reduced-motion behavior, current-audio overlap, hardware TV navigation, and a full dialog/menu/focus-state sweep were not captured here.

## Review state

Implementation and local verification are recorded as evidence for independent review. Stage 01 is **not accepted**. The independent reviewer owns acceptance, and the broader cross-family UI audit remains open.
