import type { ReactElement } from 'react'

/** Typed subset consumed by Kinora; implementation is vendored upstream JavaScript. */
export interface GlassLayerOptions {
  material?: 'clear' | 'tinted'
  droplet?: 'none' | 'apart' | 'merged'
  tint?: number
  blur?: number
  backdrop?: string
  except?: string
  live?: boolean
  swell?: boolean
  pull?: boolean
  optics?: {
    outlineColor?: string
    outlineAlpha?: number
    outlineWidth?: number
    inner?: number
    reflection?: number
    caustic?: number
    rim?: number
    mirror?: number
    saturation?: number
    shadow?: number
    shadowSoftness?: number
    shadowOffset?: number
    shadowFlush?: boolean
    tintColor?: string
    cursorLight?: boolean
    bendMode?: 'radial'
    borderColor?: string
    borderAlpha?: number
    borderWidth?: number
    frostMix?: number
    frostEdge?: number
    refraction?: number
    bendDepth?: number
    bendCurve?: number
    dispersion?: number
    magnify?: number
    light?: number
  }
}

export function GlassLayer(props: GlassLayerOptions): ReactElement
