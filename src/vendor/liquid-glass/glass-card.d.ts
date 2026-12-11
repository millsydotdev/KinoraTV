import type { HTMLAttributes, ReactElement } from 'react'
import type { GlassLayerOptions } from './glass-layer'

export interface GlassCardOptions extends HTMLAttributes<HTMLDivElement> {
  material?: 'clear' | 'tinted'
  tint?: number
  blur?: number
  live?: boolean
  optics?: GlassLayerOptions['optics']
}

export function GlassCard(props: GlassCardOptions): ReactElement
