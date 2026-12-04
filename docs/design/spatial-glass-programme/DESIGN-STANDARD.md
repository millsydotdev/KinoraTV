# Design Standard

## Product direction

Kinora should feel premium, contemporary and purpose-built for entertainment. The long-term direction is modern Spatial Glass with Kinora's own visual identity. It is not an imitation of Apple's window decorations and it is not generic glassmorphism. Preserve the approved mockup and current application structure while each stage redesigns only its assigned surfaces.

The programme should deliver configurable environmental color, user-selected accents, global and per-surface material controls, sophisticated geometry, elegant typography, thoughtful navigation, integrated control groups, contextual menus and submenus, responsive composition, purpose-designed media interfaces, voice and assistant integration, and accessible, performant behavior. Stage 01 supplies the semantic color foundation. The full Appearance Studio remains Stage 17; the Stage 01 controls must stay small and serve the current preference model.

## Color ownership

- Use semantic roles from `src/lib/theme.ts`; use compatibility aliases only when migrating a legacy consumer.
- Keep environmental surfaces, interactive accents, semantic status, official classification marks, brand artwork, media artwork, technical visualizations, and cinematic contexts distinct.
- Fixed colors require an explicit purpose. Do not recolor a logo, classification mark, independent broadcast state, or meaningful technical indicator to match the accent.
- Record literal source colors and the reason for retaining exceptions in `COLOUR-USAGE-INVENTORY.json` and `COLOUR-EXCEPTIONS.md`.
- Verify tokens after resolution in computed styles. A preference value alone does not prove that a surface uses it.

## Material and composition

- Build material hierarchy from structural, floating, interactive, dense, modal, menu, player, and cinematic roles. Check actual opacity, backdrop, edge, highlight and shadow over bright and dark media.
- Use material controls only where the surface benefits from them. Preserve fallbacks for reduced transparency and unsupported rendering.
- Design geometry, grouping, typography and navigation for the task and input mode. A blanket CSS refresh or repeated glass effect is not a redesign.
- Keep media controls legible over artwork and preserve the intended dark cinematic context in every application theme.

## Evidence before judgment

- Trace each reviewed surface to its route, conditional mount, runtime and state.
- Record source commit, viewport, theme mode, resolved theme, accents, relevant preference values, computed styles, fixture provenance and screenshot hash.
- Label evidence as directly captured, representative, or not captured. Do not upgrade representative evidence into direct verification.
- Do not infer native, Android, physical-device, provider or real-stream behavior from a browser capture.
- Preserve screenshot provenance when the capture predates the source commit; compare build hashes without calling that a post-commit capture.

## Interaction, responsive and accessibility

- Check resting, hover, focus-visible, pressed, selected, disabled, expanded, loading, success and error states where applicable.
- Check keyboard, directional remote/gamepad, touch, focus restoration, dialog behavior, reduced motion, reduced transparency, forced colors, large text, safe areas, clipping, overflow, and persistent-player collisions.
- Test readable text, large text, non-text controls, actual backgrounds, and context-specific focus. Contrast samples alone do not establish WCAG compliance.
- Do not rely on color alone to communicate a functional status.
- Responsive composition, accessibility, visual verification and performance apply throughout the programme.

## Product and repository constraints

- Keep illustrative catalogue content labelled as demonstration data.
- Do not fetch real stream URLs or guide links to create visual evidence. Use sanitized fictional fixtures and exclude private data and credentials.
- Do not enable microphone capture without an explicit user action.
- Preserve the Tauri security boundary, strict CSP, native access policy, profile isolation, playback continuity, and current-version release controls.
- Stage 01 does not authorize Stage 02 or independent acceptance.

## Material foundation (Stage 02)

Use `src/lib/material.ts` and `.material-surface` for integrated structural and floating surfaces. Theme tokens provide tint; material settings provide composition and alpha. Keep foregrounds independent from surface alpha. Reduced transparency and forced colours use opaque/system fills. The active integration list is in `MATERIAL-ROLE-REGISTER.json`; registered future roles are not evidence of migration.

## Geometry, type, spacing and motion (Stage 03)

- `src/lib/geometry.ts`, `src/lib/typography.ts`, and `src/lib/motion.ts` own independent versioned profile preferences. Geometry does not change the color or material schema.
- Use the semantic roles and compatibility aliases in `GEOMETRY-TOKEN-REGISTER.json`. Preserve intentional full-pill status, slider and progress geometry. Functional EPG, media, player and scroll dimensions remain owned by their feature.
- Density controls internal spacing and guide row height. Layout controls page width, TV overscan and view mode. Do not couple density to layout geometry.
- Keep bundled Hanken Grotesk and Outfit. Use role tokens for display, page, section, panel, body, supporting, metadata, caption and control text. Numeric values align with tabular figures.
- System reduced motion has highest precedence. Focus has its own outline and cannot be represented by selected state or color alone. TV focus must not scale cards.
- Coarse pointer and TV minimum target rules are accessibility constraints above visual geometry. Check high text scale for reflow and clipping.
