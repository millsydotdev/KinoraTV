# Material fallbacks

- User or OS reduced transparency, increased contrast, or forced colors: retain requested preferences but render opaque material without backdrop sampling. Forced colors use system Canvas and CanvasText colors.
- Unsupported `backdrop-filter`: retain requested preferences, report blur and saturation as unsupported for rendering, and use opaque theme-derived fills.
- Lightweight: no backdrop sampling, with requested opacity retained unless an accessibility or preset constraint requires opacity.
- Solid: opaque material with no backdrop sampling.
- Balanced: blur capped at 12px. Full: blur capped at 32px.
- Dense surfaces default to no sampling. Large TV Guide grids do not receive per-cell backdrop filters.
- Cinema controls retain the cinema palette. Native video remains native and is not read back or sampled.
- Foreground text and controls remain fully opaque and preserve their existing semantic theme colours.

Production Chromium verified the appearance route's computed styles and forced-colour fallback. WebKitGTK, WebView2, macOS WebKit, Android WebView and television hardware still require native verification.

The Broadcast Hub channel number remains a precision exception: its fill stays at or above 94% opacity for small digit contrast over artwork.
