# Design Standard

This baseline uses the existing product direction in `DESIGN.md` and the repository UI reviewer rules. It establishes review criteria; it does not introduce a new visual design or authorize a redesign.

## Evidence before judgment

- Trace each surface to the application route or runtime entry point before calling it production UI.
- Record source path, runtime, data fixture, route/state, viewport, theme, accent, resolved tokens and screenshot hash.
- Keep source-level risk separate from confirmed rendered defect.
- Do not infer native, Android, physical device, or provider behavior from a browser capture.

## Visual and material review

For each major surface, capture its resolved background color and alpha, backdrop filter and saturation, border and alpha, shadow, edge highlights, geometry, foreground contrast, parent material, backdrop availability, rendering support and accessibility fallback. Blur declarations alone do not establish a visible glass effect. Avoid blanket transparency changes during audit.

Use existing semantic theme tokens. Distinguish branding, functional status colors, artwork treatments and hardcoded presentation colors. Verify portal surfaces, detached windows and forced-dark contexts independently.

## Interaction, responsive and accessibility review

Record resting, hover, focus-visible, pressed, selected, disabled, expanded, loading, success and error states where applicable. Check keyboard, directional remote/gamepad, touch, focus restoration, dialog trapping, reduced motion, reduced transparency, high contrast, large text, safe areas, clipping, overflow and persistent-player collisions.

Viewport classes requested for later evidence include 1920x1080, 1440x900, 1280x720, 1024x768, 768x1024, 430x932 and 390x844, plus mobile landscape, ultrawide and supported 4K TV presentation. Actual supported environments must be verified first.

## Product constraints

- Do not fetch remote stream URLs or guide links to generate demo evidence.
- Use sanitized fictional fixtures and never include source addresses or secrets.
- Do not enable microphone capture without explicit user action.
- Preserve the main app's accessibility and Tauri security boundaries.
- Do not mark an implementation stage independently accepted; that status belongs to the independent reviewer.
