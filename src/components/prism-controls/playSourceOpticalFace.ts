import type { GlassOptics } from '../../vendor/liquid-glass-source/glass-layer'

// The Appearance resolver remains the role authority. The shared Search-derived
// optical signal is intentionally narrowed for this transparent, fixed Play face.
// Keep the measured .24 press-glow share (Dim Graphite held contrast was
// 5.65:1). Restore the pinned source lens's meniscus and reflection rather
// than brightening the whole face beneath the glyphs. The subtle second
// rim reads the actual Appearance text role, never a fixed foreign accent.
export const PLAY_PRESS_FLASH=.24
export const PLAY_FIXED_PRESS_LIFT=.055
export const PLAY_SOURCE_OPTICS:GlassOptics={
  pointerLight:false,
  rim:1.02,rimWidth:.94,bevel:1.04,fresnel:1.05,
  // At full actual press, preserve more of the stage texture rather than
  // increasing the flash under the label. The same rim bends into a slightly
  // deeper shoulder and the separation below the body remains optical only.
  pressTransmission:.32,bendDepth:1.10,bendCurve:1.72,
  inner:1.08,reflection:1.14,caustic:.8,
  borderColor:'var(--text-primary)',borderAlpha:.12,borderWidth:.8,
  dark:{borderColor:'var(--text-primary)',borderAlpha:.10},
  shadow:1.09,shadowSoftness:1.08,shadowOffset:1.12,
}

export function playSourceOpticalFace(tint: number, blur: number) {
  return {
    tint: Number.isFinite(tint) ? Math.max(.02, Math.min(.16, .02 + (tint - .60) * (.14 / .26))) : .09,
    blur: Number.isFinite(blur) ? Math.max(0, Math.min(1.2, blur * (1.2 / 8))) : .6,
  }
}
