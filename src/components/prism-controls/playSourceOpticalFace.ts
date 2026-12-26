// The Appearance resolver remains the role authority. The shared Search-derived
// optical signal is intentionally narrowed for this transparent, fixed Play face.
export function playSourceOpticalFace(tint: number, blur: number) {
  return {
    tint: Number.isFinite(tint) ? Math.max(.02, Math.min(.16, .02 + (tint - .60) * (.14 / .26))) : .09,
    blur: Number.isFinite(blur) ? Math.max(0, Math.min(1.2, blur * (1.2 / 8))) : .6,
  }
}
