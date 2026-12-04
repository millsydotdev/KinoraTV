# Stage 02 material architecture

`src/lib/theme.ts` resolves the palette, semantic accents, readability and tint colour. `src/lib/material.ts` validates material preferences and resolves material roles, global and per-surface values. `src/App.tsx` applies both resolvers to the document root in one update cycle. CSS composes the theme-derived tint with alpha fills and independent foreground content.

## Precedence

1. Built-in role tuning defines opacity and blur offsets.
2. The chosen preset supplies material defaults.
3. Global values override preset defaults.
4. Role tuning applies to a surface.
5. Individual surface properties override that result.
6. Dense, cinema and modal contexts retain their existing layout and foreground ownership.
7. Reduced transparency and forced colours force solid, readable fills.
8. Unsupported backdrop filters or a solid performance tier remove sampling and use theme-derived fills.

The UI stores requested values. The effective material has a 68% minimum background alpha for normal active surfaces; forced accessibility modes use opaque fills. Foreground opacity is never changed. Surface CSS variables are derived from a finite allowlist and remain independent across surfaces.

Preferences keep the existing storage key and profile scoping. The appearance schema is version 3. Version 2 colour settings are retained and material defaults are added. Invalid material preferences are bounded or discarded by `sanitizeMaterial`; unknown surface IDs are ignored. No playback state is part of the material settings update.

Portals render under the document root and receive the same root material tokens. Cinema surfaces keep `.force-dark` palette aliases. Native video is composited by the WebView and cannot be claimed as optically sampled by CSS; controls use a themed translucent fill and fallback.

Broadcast Hub's channel-number badge is a reviewed precision sub-surface. It inherits the Hub's theme-derived tint and material values, with a 94% minimum fill alpha so small digits remain legible over detailed artwork. The Hub panel itself remains independently adjustable.
