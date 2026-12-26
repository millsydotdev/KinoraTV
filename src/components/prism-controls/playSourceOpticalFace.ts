import type { GlassOptics } from '../../vendor/liquid-glass-source/glass-layer'

// The Appearance resolver remains the role authority. The shared Search-derived
// optical signal is intentionally narrowed for this transparent, fixed Play face.
// The last genuine held raster was still flatter than the reference and its
// normalized Dim Graphite contrast fell from 5.90 to 5.63. Reduce rather than
// increase face flash; strengthen only the existing optical edge and grow the
// painted lens, not the native hit target. Actual contrast must be remeasured.
// The subtle second rim still reads the actual Appearance text role.
export const PLAY_PRESS_FLASH=.22
export const PLAY_FIXED_PRESS_LIFT=.075
export const PLAY_SOURCE_OPTICS:GlassOptics={
  pointerLight:false,
  rim:1.02,rimWidth:.94,bevel:1.04,fresnel:1.05,
  // At full actual press, preserve more of the stage texture rather than
  // increasing the flash under the label. The same rim bends into a slightly
  // deeper shoulder and the separation below the body remains optical only.
  pressTransmission:.32,bendDepth:1.10,bendCurve:1.72,
  pressShoulder:{refraction:.34,innerShade:.28,rimClarity:.22},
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
