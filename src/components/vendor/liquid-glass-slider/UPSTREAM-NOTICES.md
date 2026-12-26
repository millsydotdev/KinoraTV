# Upstream source notices

The files in this directory are adapted from the MIT-licensed `liquid-glass` project:

- Repository: [Liquid Glass](https://github.com/bilalgursen/liquid-glass)
- Pinned source tree used for this adaptation: `38ed8b9b2792e80cc6878230f395318a9c1d4d61`
- Source paths: `src/components/liquid-glass/controls/glass/{runtime.ts,draw.ts,physics.ts,tokens.ts,useGlassCanvas.ts}` and the narrow `stepSpring`, `LIGHT`, and `HANDED_ON` subset of `src/components/liquid-glass/engine.ts`.
- The original upstream MIT license is retained in `LICENSE.upstream`; `LICENSE`
  covers Kinora contributor changes.

The renderer's source comments describe its WebGL shader as a port of a three.js WebGPU/TSL node graph. The adapter includes no three.js or WebGPU dependency. Upstream engine comments attribute the `LIGHT` constants to Glass HQ's `liquid-glass` 0.0.2 (MIT); the constants and attribution are retained here. This isolated component does not copy sponsor artwork, fonts, or media.
