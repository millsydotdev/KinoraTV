import type { TargetRect } from '../lib/guidedTourLayout'

type Props = {
  target: TargetRect
  viewport: { width: number; height: number; left?: number; top?: number; right?: number; bottom?: number }
  reduceMotion: boolean
}

export function GuidedTourSpotlight({ target, viewport, reduceMotion }: Props) {
  const padding=target.clipped ? 0 : 10
  const left=Math.max(viewport.left??0,target.left-padding)
  const top=Math.max(viewport.top??0,target.top-padding)
  const right=Math.min(viewport.right??viewport.width,target.right+padding)
  const bottom=Math.min(viewport.bottom??viewport.height,target.bottom+padding)
  const width=Math.max(0,right-left),height=Math.max(0,bottom-top)
  const area={x:left,y:top,width,height,rx:Math.min(target.radius+padding,width/2,height/2)}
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
