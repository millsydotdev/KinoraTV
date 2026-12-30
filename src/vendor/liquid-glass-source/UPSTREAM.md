# Upstream source notes

## Carousel comparison fixture

The Watermelon slide artwork and seven wall/table/plate palettes used by the
DEV-only Carousel comparison are adapted from the pinned `glass-carousel-basic`
and `glass-carousel-vertical` demos in `bilalgursen/liquid-glass` at
`38ed8b9b2792e80cc6878230f395318a9c1d4d61`. The upstream repository is MIT
licensed; its license is retained in `LICENSE.upstream`. The fixture uses the
demo's plain CSS boxes, circles, and colors. It does not bundle upstream
screenshots, bitmap artwork, or fonts. The exact fixture route identifies the
reference revision and distinguishes its source-backed geometry from a matched
pixel comparison.

## Play fixed-host press adaptation

The Lab Play candidate uses the already pinned MIT GlassLayer at `38ed8b9b2792e80cc6878230f395318a9c1d4d61`. Kinora's opt-in `fixedPressLift` expands the actual pill geometry within the renderer on a primary press without changing the native host scale, flash share or pull ownership. The new bounded helper is authored for Kinora; unselected upstream and other Lab controls retain their existing defaults. Lab Appearance still owns focus, material and accessibility fallback.

## Floating Tab Bar source adaptation

`glass-tab-bar.tsx`, `glass-tab-bar-motion.ts`, and `glass-lens.tsx` are adapted from `bilalgursen/liquid-glass` at pinned commit `38ed8b9b2792e80cc6878230f395318a9c1d4d61` (MIT; see adjacent `LICENSE.upstream`). Kinora adds a resolver-driven optical gate so the same semantic tabs remain available through the local CSS fallback when the effective `content` role, motion preferences, or platform policy does not admit the renderer. Existing Kinora Appearance tokens own fallback, focus, and forced-colors paint. No third-party runtime dependency was added.
