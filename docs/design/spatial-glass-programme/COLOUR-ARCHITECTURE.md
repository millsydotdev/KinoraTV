# Color Architecture

## Ownership and precedence

`src/lib/theme.ts` is the single runtime owner of color resolution. `src/styles/global.css` retains pre-hydration defaults and structural CSS aliases. The settings screen edits existing profile preferences; it does not own palette math.

Resolution order:

1. `sanitizePrefs` validates saved theme, accent and versioned `appearance` fields. Invalid optional colors become automatic (`null`); invalid modes and intensity use safe defaults or clamp to the supported range.
2. An explicit `themeMode` chooses one of the six stored themes. In `system` mode, the live operating-system scheme selects Dark or Light without rewriting the stored theme or mode.
3. The selected curated accent or validated custom accent supplies the interactive accent. An optional companion accent overrides the deterministic hue-rotated companion.
4. The theme environment supplies canvas, navigation, surfaces, text, borders and shadows. An optional environmental tint blends into the supporting surfaces in OKLCH.
5. Accent distribution and intensity determine how strongly accent and tint influence selected surfaces, soft fills and illumination.
6. Contrast-aware accent text, accent ink, focus, progress, selections and semantic status roles are resolved.
7. Compatibility aliases map existing CSS consumers onto semantic roles. `.force-dark` reads explicit cinema tokens, including when the app theme is Light. Selected body portals in Player carry a local cinema context.

Presets set a concrete theme mode, theme, accent, companion accent and preset intensity, and clear custom environment tint. This exits System mode intentionally. Individual theme and accent controls preserve unrelated appearance preferences.

## Palette generation

Hex input is validated as six-digit sRGB. Conversion uses OKLCH for hue-aware tint and supporting-color derivation; out-of-gamut colors reduce chroma before conversion back to sRGB. The automatic companion rotates hue by 38 degrees and reduces chroma. Text on accent fills chooses the higher-contrast of white or near-black. Accent text is adjusted along the OKLCH lightness axis to meet 4.5:1 against the resolved theme's secondary surface.

The contrast target is a resolver guard for the sampled surface. It is not a claim of full WCAG conformance: every component, font size, alpha-composited backdrop, forced-color mode, media artwork and device rendering still needs direct review.

## Semantic roles

The resolver provides environment roles (`--bg`, `--nav`, `--surface`, `--surface-1` through `--surface-3`, `--raised`, text, borders and shadow); accent roles (`--accent`, `--accent-secondary`, ink, text, hover, pressed, selected, subtle, gradient, glow, focus and progress); selection, slider and icon roles; material tint, edge, ambient and shadow roles; cinema context roles; and independent status roles (`--ok`, `--warn`, `--bad`, `--info`, `--live`, and broadcast-specific tokens).

Compatibility aliases are derived in the resolver where their values should follow the selected palette. CSS-only aliases remain in `global.css` for existing layouts, density, glass geometry and component spacing. They do not own color choices.

## Persistence and runtime

`appearanceVersion: 1` and the nested `appearance` object live in `Prefs`, serialized with the existing `kinora.prefs.v2[.<profileId>]` key. Existing records migrate by receiving `defaultAppearance`; each profile continues to read and write its own key. Preset and theme settings do not touch playback state or remount the shell. OS scheme changes reapply tokens in place.

Reduced transparency continues to use the existing `data-transparency` preference/media-query path and glass fallbacks. Forced colors remain a browser/system concern and are not disabled by the resolver.

## Future material integration

Stage 02 can consume environmental surface, material tint, edge highlight, ambient illumination and shadow tint roles. It should add material composition and per-surface controls without creating a second theme engine or changing the requested-versus-resolved mode model.
