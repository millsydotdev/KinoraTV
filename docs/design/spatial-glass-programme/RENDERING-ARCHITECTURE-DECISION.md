# Spatial Glass rendering architecture decision

Date: 2026-12-07

Baseline: `0a9567ae2704c311b2bbe62dd850ced4077a9b97` (`v0.6.2`)
Status: provisional engineering decision; production visual acceptance remains with the owner.

## Decision

Keep application surfaces as semantic DOM and keep CSS as the production material compositor. Improve the existing resolver and composition in measured, bounded steps. Do not place a continuously rendered WebGL/WebGPU canvas behind or over ordinary application surfaces. Do not read back pixels from the application, protected video, or arbitrary remote artwork.

Use CSS `backdrop-filter` only on explicitly registered focal and floating surfaces. Use surface-local CSS layers for tint, directional highlights, edge definition, contact shadow and state response. These are controlled visual cues, not claims of physically correct refraction. SVG may be evaluated for static, bounded edge masks in the Material Lab, but it is not part of the production decision until it demonstrates a visible advantage without clipping, focus, contrast or compositing regressions.

The existing preference model remains authoritative: preset, global values, role values, surface overrides, environmental constraints, then effective values. Preserve requested/effective diagnostics and high-contrast, forced-colour, reduced-transparency and unsupported-filter fallbacks. Keep components responsible for geometry, content and interaction, with one shared composition contract responsible for material paint.

## Evidence and trade-offs

| Approach | Useful capability | Constraint in Kinora | Disposition |
|---|---|---|---|
| CSS optical composition | Samples pixels painted behind a DOM surface, retains real semantic controls, composes with current theme and native WebView | Backdrop roots and stacking contexts can change what is sampled. Large or nested filters need real frame-time and memory measurements. | Production base; constrain to focal roles and verify in the Lab. |
| CSS gradients and borders | Cheap directional highlight, rim, tint and state cues without a new renderer | A gradient is illustrative lighting, not measured refraction. Excess layers can appear decorative. | Use sparingly as bounded surface layers. |
| SVG filters and masks | Can describe static edge and shape effects | Filter regions, masks and clipping complicate focus outlines, nested surfaces and portability; no Kinora-specific performance evidence yet. | Lab candidate only. |
| WebGL/WebGPU canvas | Supports custom shader rendering and GPU textures where available | A canvas does not automatically sample arbitrary DOM. WebGPU import rules and origin-clean restrictions apply; video texture import is a separate explicit path, not permission to inspect protected/native surfaces. Another canvas also adds context, lifecycle, fallback and compositing work. | No app-wide renderer. Evaluate only as an isolated candidate if CSS misses a specific proven requirement. |
| Hybrid DOM + GPU | Could render a bounded decorative effect alongside real controls | Requires a clearly isolated input and output, synchronization, context-loss handling and performance budget. It cannot silently become an app-screen capture mechanism. | Not justified by current evidence. |
| Native platform materials | Can use platform-specific compositor capabilities | Kinora ships through multiple WebViews; no common implementation or measured portability evidence has been established. | Keep optional platform work out of the shared renderer. |
| Opaque / reduced effects | Predictable contrast and broad fallback support | Less translucency and optical depth | Required fallback tier and user preference. |

The CSS Working Group's [Filter Effects Level 2](https://www.w3.org/TR/filter-effects-2/) draft describes `backdrop-filter` as sampling a Backdrop Root Image, with opacity, filters, masks, clipping, and other effects able to bound the sampled content. The First Public Working Draft itself states the Backdrop Root definition has not reached Working Group consensus. Treat that model as an implementation risk to test across actual engines, not a portability guarantee. This makes DOM ancestry and overlay placement part of material correctness, not just styling. See also [MDN: backdrop-filter](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/backdrop-filter) and [MDN: stacking contexts](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Positioned_layout/Stacking_context).

The WebGPU specification restricts cross-origin image access to origin-clean sources and describes external video textures as explicit imported frame snapshots. HTML canvas pixel-reading APIs likewise reject non-origin-clean sources. WebGL's specification warns that preserving the drawing buffer can significantly reduce performance, and WebGL 2 `readPixels` blocks for preceding GPU work. These constraints argue against a generic shader layer that samples the application or media surface. See [WebGPU origin restrictions](https://gpuweb.github.io/gpuweb/#origin-restrictions), [HTML canvas security](https://html.spec.whatwg.org/multipage/canvas.html#security-with-canvas-elements), [WebGL 1 drawing-buffer guidance](https://registry.khronos.org/webgl/specs/latest/1.0/), and [WebGL 2 pixel readback](https://registry.khronos.org/webgl/specs/latest/2.0/#5.14.12).

## Source check (2026-12-07)

- The current [W3C Filter Effects Level 2 First Public Working Draft](https://www.w3.org/TR/2026/WD-filter-effects-2-20261124/) describes backdrop filtering as copying and filtering a bounded backdrop image, and says the Backdrop Root definition has not reached Working Group consensus. This supports testing ancestry and clipping in each target WebView; it does not establish performance for Kinora's screens.
- The [Tauri process model](https://v2.tauri.app/concept/process-model/) says WebViews are supplied by the operating system and identifies WebView2 on Windows, WKWebView on macOS, and WebKitGTK on Linux. Therefore browser-only visual evidence cannot stand in for all desktop targets.
- The [WebGPU Editor's Draft](https://gpuweb.github.io/gpuweb/#origin-restrictions) permits clean image, video and canvas inputs while refusing non-origin-clean sources. Its [external texture API](https://gpuweb.github.io/gpuweb/#dom-gpudevice-importexternaltexture) requires an explicit `HTMLVideoElement` or `VideoFrame` source and a short-lived imported texture. The [HTML canvas security rules](https://html.spec.whatwg.org/multipage/canvas.html#security-with-canvas-elements) prevent pixel export after tainted cross-origin input. These APIs are not a general way to sample arbitrary DOM, native protected video, or remote artwork.
- The [W3C Filter Effects Level 1 draft](https://www.w3.org/TR/filter-effects-1/) and [SVG 2 Candidate Recommendation](https://www.w3.org/TR/2026/CR-SVG2-20261006/single-page.html) describe offscreen filter rendering and bounded filter regions. The region determines clipping and affects processing work; static SVG effects remain Lab candidates until checked at realistic surface sizes and scale factors.
- No comparative render measurements were found for Kinora's current target platforms. The research supports the existing provisional CSS-first decision, but cannot replace per-engine and real-device measurements.

## Primary specification recheck (2026-12-07)

The current primary specifications add useful limits to the candidate comparison:

- The [Filter Effects Level 2 First Public Working Draft](https://www.w3.org/TR/2026/WD-filter-effects-2-20261124/) models backdrop filtering as copying the bounded backdrop root into a temporary image, filtering it, clipping it to the transformed element border box and compositing it back. A non-`none` backdrop filter also creates a stacking context and containing block. The draft explicitly says its Backdrop Root definition does not yet have Working Group consensus. This explains why DOM ancestry, transforms, clipping, nesting and overlay placement must be tested, not inferred from one isolated card.
- The [WebGPU editor's draft](https://gpuweb.github.io/gpuweb/) rejects image uploads that are not origin-clean. Importing an `HTMLVideoElement` creates a short-lived external texture that expires after the task. This can support explicit, eligible video-frame effects, but does not provide general access to arbitrary DOM, cross-origin artwork or protected/native video pixels. Kinora's material renderer will not import the player video as a sample source.
- The [WHATWG canvas security rules](https://html.spec.whatwg.org/multipage/canvas.html#security-with-canvas-elements) propagate origin-clean state to derived bitmaps and throw `SecurityError` for pixel export/readback after unapproved cross-origin content. A separate canvas is therefore not a privileged screen sampler.
- The [current WebGL specification](https://registry.khronos.org/webgl/specs/latest/1.0/) warns that preserving the drawing buffer can significantly affect performance. The [WebGL 2 readback rules](https://registry.khronos.org/webgl/specs/latest/2.0/#5.14.12) define `readPixels` as blocking until previous framebuffer work completes, with an inter-process round trip in multiprocess implementations. This rules out synchronous GPU readback as a routine material measurement technique.
- The [SVG filter specification](https://www.w3.org/TR/SVG11/filters) ties processing time and memory to filter-region dimensions and intermediate resolution, and defines hard clipping at filter-region and primitive-subregion bounds. SVG filters can still be useful for small, static edge masks, but broad animated filters need candidate-specific visual and performance tests.

These facts narrow the engineering choices without proving that CSS has sufficient visual quality or performance for Kinora. The provisional decision remains semantic DOM, bounded CSS composition, explicit low-cost SVG experiments in the Lab, and no application-wide GPU or native-material backend until matched production-component comparisons establish a specific gap and a measurable benefit. Tauri's current [process model](https://v2.tauri.app/concept/process-model/) continues to make multi-engine verification mandatory: Windows uses WebView2, macOS uses WKWebView, and Linux uses WebKitGTK.

## WebKit SVG reference-filter compatibility recheck (2026-12-07)

The [Filter Effects Level 2 draft](https://www.w3.org/TR/filter-effects-2/) allows a `backdrop-filter` value list to contain filter references, and defines the first operation as taking the Backdrop Root Image as input. That makes `backdrop-filter: url(#svg-filter)` a plausible way to experiment with displacement of the painted backdrop in engines that implement it.

It is not currently a safe shared-renderer assumption. WebKit's [bug 245510](https://bugs.webkit.org/show_bug.cgi?id=245510) remains `NEW` and its latest status note is dated 2026-09-05. The issue records that reference filters are dropped on the WebKit path and that the test case can crash the GPU process on trunk without a related fix. The proposed [implementation pull request](https://github.com/WebKit/WebKit/pull/68614) and [reference-filter test pull request](https://github.com/WebKit/WebKit/pull/69566) were still open when checked on 2026-12-07. Tauri ships WKWebView on macOS and WebKitGTK on Linux, so a Chromium-only SVG backdrop filter would introduce a platform-dependent material with an unsafe failure mode.

Disposition: do not add SVG URL filters to the production material contract or rely on them in the shared Material Lab acceptance path. A bounded browser experiment may be useful for discovery, but it must be explicitly labelled renderer-specific and cannot support a cross-platform decision until the fix lands in the WebKit versions Kinora actually ships and is directly verified in the target Tauri WebViews. Ordinary CSS backdrop functions, semantic DOM, and accessible solid fallbacks remain the shared path. This compatibility result does not prove the existing CSS renderer is visually sufficient or performant.

## Repository fit

- `src/lib/theme.ts` owns semantic color tokens.
- `src/lib/material.ts` owns preference sanitization, role/surface resolution, capability constraints and requested/effective diagnostics.
- `src/App.tsx` applies resolved CSS variables and capability state at the document root.
- `src/styles/global.css` owns shared optical composition for `.material-surface`.
- Components own shape, geometry, content and interaction; production components opt into named material roles.
- Tauri video remains a native media element surface. No material code may capture, sample or read protected video pixels.

The repository already has a role-aware resolver, surface tokens, fallback tiers and 35 registered surfaces, of which 31 are active. Four roles remain registered for future use. Keep those useful foundations. A development-only `/dev/material-lab` compares the 11 existing presets on a shared synthetic environment using production design-system cards, buttons, fields and checkboxes. It is not available as a production route. Existing presets describe optical parameter sets; the laboratory starts comparative, reproducible browser evidence but does not yet cover every requested surface or platform.

The previously raised Home setup-banner material concern does not match the current source: `Home.tsx` renders the shared design-system `Card` with `variant="surface"`, and `Card.tsx` applies the shared `content` material role. `Home.css` adds geometry and an accent strip but does not define a separate background, border or shadow. This is a source-level reconciliation only; it is not visual acceptance or proof of the banner's rendered appearance across WebViews.

## Required evidence before replacing the compositor

The Material Lab must compare identical geometry, content, theme accent and backgrounds. Capture standard and high-frequency patterns, light and dark artwork, overlapping surfaces, motion and video coexistence. Record the requested and effective values, browser/WebView, viewport, device pixel ratio, render tier, screenshots, console output and available frame-time/memory measurements. No native, 4K or television performance claim is valid until measured on that target.

Do not promote an SVG or GPU candidate to the application based on one static browser screenshot. A candidate must improve visible edge or depth cues across the scenario matrix, retain semantic controls and focus visibility, degrade cleanly, and meet a measured budget on target platforms.

## Open evidence gaps

- No comparative CPU, GPU, memory, frame-time or dropped-frame measurements exist yet.
- The current test environment is Chromium; WebKitGTK, WebView2, macOS WebKit, Android WebView and television-class hardware need their own measurements.
- Static CSS can suggest direction and thickness but cannot establish physically accurate refraction.
- The allowed video/media boundary and current Tauri backend must be verified per device before describing a material effect as visible over video.
- This is an engineering direction, not acceptance of the current visual quality or the Phase 01 work.
