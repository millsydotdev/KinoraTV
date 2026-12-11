import type { ReactElement } from 'react'

export interface LinkedGlassButtonOptions {
  asChild: true
  children: ReactElement
  material?: 'clear' | 'tinted'
  pull?: boolean
}

export function GlassButton(props: LinkedGlassButtonOptions): ReactElement
