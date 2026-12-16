# Geometry Architecture

Geometry belongs to `src/lib/geometry.ts`; the material resolver does not own radii, spacing, or hit areas. Profile preferences hold schema version 1 with a preset, intensity, and bounded overrides for structural, floating, control, artwork, navigation, and player surfaces.

Resolution order is: refined defaults, selected preset blend, semantic role derivation, supported role override, then component and responsive constraints. The CSS tokens are applied to the document root by `src/App.tsx`. Unsupported or malformed values fall back safely. Per-role override maxima are exported as `GEOMETRY_ROLE_MAX` and used by both sanitization and the settings sliders. The structural, floating and control group values do not alter opacity, palette, layout mode, or playback state.

The 29 semantic radius roles are listed in `GEOMETRY-TOKEN-REGISTER.json`. Nested elements use smaller values derived from their parent role. Sliders and progress tracks keep intentional pill geometry. Compatibility aliases remain while historical consumers migrate. Functional dimensions such as guide duration mapping, media aspect ratios, video controls, safe areas, scroll bounds, and virtualized rows remain owned by their feature.

`src/styles/presentation.css` applies semantic geometry to shared production surfaces, including navigation, details, dialogs, settings, player hubs and common controls. Individual components may keep contextual geometry where content or hit-area requirements demand it. The generated `GEOMETRY-USAGE-INVENTORY.json` is a source declaration census, not a rendered mount graph or an automatic approval to replace a value.

Responsive and accessibility constraints win over visual preferences. Coarse pointers receive a 44 CSS pixel minimum for listed compact controls. TV mode uses a 52 pixel minimum. Geometry never shrinks the underlying target to match its visible icon.

Reset restores the geometry default independently of color and material preferences. Store sanitization normalizes stored configurations on read and settings writes remain profile scoped.

The standard app header is a layout region, not a geometry surface. History and System keep the existing floating Header group radius. Search keeps its semantic pill shape. The distinct immersive art header owns only its intentional accessibility backing in Solid, reduced transparency or forced colours, rather than a second radius around the standard chrome. See the [actual shared header replay](../../release/v0.6.2-shared-classic-header-ownership.md).
