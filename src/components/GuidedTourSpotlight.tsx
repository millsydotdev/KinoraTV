import type { TargetRect } from '../lib/guidedTourLayout'

type Props = {
  target: TargetRect
  viewport: { width: number; height: number }
  reduceMotion: boolean
}

export function GuidedTourSpotlight({ target, viewport, reduceMotion }: Props) {
  const area = {
    x: Math.max(0, target.left - 10),
    y: Math.max(0, target.top - 10),
    width: target.width + 20,
    height: target.height + 20,
    rx: target.radius + 10,
  }
  const motion = reduceMotion ? ' is-still' : ''
  return (
    <svg className={`guided-tour-spotlight${motion}`} viewBox={`0 0 ${viewport.width} ${viewport.height}`} preserveAspectRatio="none" aria-hidden="true" data-tour-spotlight>
      <defs><mask id="guided-tour-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width={viewport.width} height={viewport.height}>
        <rect width={viewport.width} height={viewport.height} fill="white" />
        <rect {...area} fill="black" />
      </mask></defs>
      <rect className="guided-tour-shade" width={viewport.width} height={viewport.height} mask="url(#guided-tour-cutout)" />
      <rect className="guided-tour-focus-wash" {...area} />
      <rect className={`guided-tour-ring${motion}`} {...area} />
    </svg>
  )
}
