# Spatial Glass material architecture

`src/lib/theme.ts` resolves semantic colour and theme tokens. `src/lib/material.ts` sanitises user preferences and resolves one effective record per registered surface. `src/App.tsx` applies the values and runtime capability state to the document root. The `.material-surface` rule in `src/styles/global.css` owns optical composition; components own geometry, layout and interaction.

## Resolution order

1. A preset supplies defaults. Global user values replace those defaults.
2. A material role adjusts opacity and blur for the surface's use.
3. A surface override replaces its role value.
4. The effective tier and rendering environment apply mandatory constraints. A local surface tier can be stricter than the global tier, never less restrictive.
5. Each resolved record retains global, role and override requests, effective values, inheritance, constraints, and backdrop capabilities.

The Settings editor displays the resolver's requested and effective values. It does not recalculate opacity or blur in the view. Opacity has per-surface legibility limits instead of a universal floor. Solid, reduced transparency, forced colors, increased contrast, and unsupported backdrop filters resolve to opaque fills without backdrop sampling. Balanced blur is capped at 12px; Full is capped at 32px. Lightweight disables sampling. Preset changes reset global values to the preset and retain per-surface overrides.

CSS consumes `--material-<surface>-*-effective` tokens from the resolver. The same composition controls tint, opacity, saturation, edge, highlight, reflection, shadow, elevation, depth and ambient illumination. Surfaces with no effective sampling receive a `none` filter value, rather than a zero-radius blur that may still composite.

Preferences retain the existing storage key and profile scoping. `sanitizeMaterial` bounds values and ignores unknown surface identifiers. Material preferences do not include playback state. Portals rendered under the document root receive the same CSS tokens.

The Broadcast Hub channel-number badge remains a precision sub-surface with a 94% minimum fill alpha. Cinema controls retain theme-derived cinema tokens. Native video remains a WebView media surface and is not sampled or read back by this CSS system.

Interaction state remains component-owned. The shared material rule composes state color through `--material-state-fill`; components can set `--material-border-width: 0` or `--material-shadow: none` where framing is not wanted. Focus outlines stay outside that material paint layer. These CSS precedence changes need per-surface composited browser verification.

## Current role and token contract

On revision `039d0b47`, the 35 typed surface IDs in `MATERIAL_SURFACES` match the 35 exact entries in the [role register](MATERIAL-ROLE-REGISTER.json). All 35 have the shared CSS selector and effective filter alias. The Settings editor offers a 31-role subset; it exposes resolver results rather than defining a separate resolver. This is the source contract, not a count of mounted surfaces or permission to extend the editor.

A dense role's guidance avoids blur on repeated items. A bounded parent panel can still have sampling within the effective tier; the role name alone does not disable the backdrop. Component-specific tint and overlay/precision constraints stay contextual and do not recalculate the platform cap. The independent mounted adoption, native measurements and Workgroup approvals remain separately tracked.

## Verification scope

Resolver tests cover preset/tier constraints, per-surface values, legibility limits and effective tokens. Production Chromium computed styles are recorded in the Stage 02B evidence. Native WebKitGTK, WebView2, macOS WebKit, Android WebView and television hardware are not claimed as verified in that report.

The development-only [Material Lab report](MATERIAL-LAB-REPORT.md) records the initial `/dev/material-lab` comparison, its current component coverage and its explicit evidence gaps. The [rendering architecture decision](RENDERING-ARCHITECTURE-DECISION.md) keeps CSS and semantic DOM as the production path while alternatives await comparative evidence.

The guided-tour coachmark now uses the registered `tourGuidance` floating role, with its own opacity floor and role values. It keeps semantic DOM and the same compositor; its profile-level material overrides follow the existing appearance preference model. Chromium evidence confirms the role's effective blur, but native and accessibility fallback evidence remains open.
