# Stage 03C Production Benchmark

Date: 2026-12-04
Source commit: `33798cb`

## Captured states

| Surface | Evidence | Runtime status |
|---|---|---|
| Home and shell | `evidence/current/benchmarks/home-before-1440x900.png`, `home-after-1440x900.png` | Matched 1440x900 viewport; CSS highlight change visible on functional chrome |
| Sidebar | Home before/after captures | Mounted, computed `saturate(1.06) blur(12px)`, background alpha 0.62 |
| Header | Home before/after captures | Mounted, computed `saturate(1.06) blur(12px)`, background alpha 0.55 |
| Settings | `settings-appearance-after.png`, `settings-appearance-classic.png` | Rendered; preset previews remain static shapes |
| Context menu | `context-menu-after.png` | Open production menu; placement bounded; trigger retained focus |
| Player transport | `player-transport-after.png` | Rendered no-stream state; computed `saturate(1.06) blur(8.1px)`; no active playback verification |
| Broadcast Hub | No current screenshot | Not mounted; no source or live stream was used |

## Interpretation

The current CSS composes theme-derived fill, backdrop filtering, borders, inset shadow and restrained directional specular gradients on selected functional layers. It does not implement or measure optical refraction and should not be described as native Apple Liquid Glass. Gradient/filter enhancements are disabled in reduced-transparency and forced-colors conditions, where opaque theme-derived fills provide the fallback. The reduced-transparency check in this run simulated DOM preference state; it did not verify OS-level settings on each supported platform.

The Home before/after captures are matched at 1440x900. The change demonstrates a restrained shell highlight and does not show a complete redesign of control grouping or screen composition. The Settings material previews are illustrative, not live previews. There is no matched Broadcast Hub comparison or active-player comparison. Therefore this benchmark is intentionally partial and does not satisfy the full seven-surface benchmark request.
