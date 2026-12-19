import { useId } from 'react'

type Point = readonly [number, number]
const W = 290
const H = 130
const center: Point = [145, 65]
const straightHalf = 35
const radius = 32
const darkStageInk = 'var(--kp-bench-secondary)'
const brightStageInk = 'var(--kp-bench-shine)'
const accentStageInk = 'var(--kp-bench-accent)'

/** Map this lab's own line art, not a snapshot. Return unchanged pixels outside the curved lens. */
export function warpLabOptics([x, y]: Point): Point {
  const dx = x - center[0]
  const dy = y - center[1]
  const axial = Math.max(-straightHalf, Math.min(straightHalf, dx))
  const nx = dx - axial
  const length = Math.hypot(nx, dy)
  if (length === 0 || length > radius) return [x, y]
  const t = length / radius
  // Offset grows toward the shoulder and relaxes before it meets the clear edge.
  // Continuous bounded vector distortion; this is not an optical ray trace.
  const amount = 4 * Math.sin(Math.PI * t) ** 2 * t
  return [x - amount * nx / length, y - amount * dy / length]
}

const artwork = [
  { ink: darkStageInk, width: 1, points: [[4, 116], [290, 116]] },
  { ink: darkStageInk, width: 1, points: [[5, 15], [290, 15]] },
  { ink: darkStageInk, width: 1, points: [[83, 0], [83, 130]] },
  { ink: darkStageInk, width: 1, points: [[206, 0], [206, 130]] },
  { ink: darkStageInk, width: 1, points: [[6, 94], [68, 54], [115, 79], [190, 34], [290, 102]] },
  { ink: accentStageInk, width: 2.4, points: [[0, 104], [94, 47], [148, 73], [214, 29], [290, 79]] },
  { ink: brightStageInk, width: 1.4, points: [[0, 88], [92, 32], [150, 60], [215, 16], [290, 65]] },
  { ink: brightStageInk, width: 1.2, points: [[2, 125], [85, 84], [143, 104], [215, 57], [290, 103]] },
  { ink: accentStageInk, width: 1.6, points: [[144, 3], [177, 54], [159, 93], [182, 129]] },
] satisfies { ink: string; width: number; points: Point[] }[]

export function calmLabOptics(point: Point): Point {
  const shoulder = Math.hypot(Math.max(Math.abs(point[0] - center[0]) - straightHalf, 0), point[1] - center[1]) / radius
  const strength = Math.max(0, Math.min(1, (shoulder - .43) / .24))
  const [x, y] = warpLabOptics(point)
  const envelope = strength * strength * (3 - 2 * strength)
  return [point[0] + (x - point[0]) * envelope, point[1] + (y - point[1]) * envelope]
}

function path(points: readonly Point[], bend: boolean, calm = false) {
  if (!bend) return points.map(point => point.join(',')).join(' ')
  const weighted: Point[] = [points[0]!]
  for (let index = 1; index < points.length; index++) {
    const [x0, y0] = points[index - 1]!
    const [x1, y1] = points[index]!
    const parts = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2))
    for (let part = 1; part <= parts; part++) {
      const t = part / parts
      weighted.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t])
    }
  }
  return weighted.map(point => (calm ? calmLabOptics(point) : warpLabOptics(point)).map(value => value.toFixed(2)).join(',')).join(' ')
}
const drawing = artwork.map(row => ({ ...row, plain: path(row.points, false), bent: path(row.points, true), calmer: path(row.points, true, true) }))

/** One static 290 x 130 stage SVG, with lab-owned line geometry only. No capture or animation. */
export function LabOpticalScene({ mode, quietShoulder = false }: { mode: 'flat' | 'v9' | 'calm' | 'finished'; quietShoulder?: boolean }) {
  const id = useId()
  const late = mode === 'finished'
  const quiet = late || mode === 'calm'
  return (
    <svg className="kp-lab-owned-scene" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true" focusable="false">
      <defs>
        {quietShoulder && <mask id={`${id}-shoulder`} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <rect width={W} height={H} fill="white" />
          <rect x="78" y="33" width="134" height="64" rx="32" fill="none" stroke="black" strokeWidth="7" strokeOpacity=".19" />
          <rect x="78" y="33" width="134" height="64" rx="32" fill="none" stroke="black" strokeWidth="4" strokeOpacity=".49" />
        </mask>}
        <clipPath id={`${id}-lens`}><rect x="78" y="33" width="134" height="64" rx="32" /></clipPath>
        <linearGradient id={`${id}-stage`} x2="1" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="var(--kp-bench-ground)" /><stop offset="1" stopColor="var(--surface-card)" />
        </linearGradient>
        <radialGradient id={`${id}-text-scrim`}>
          <stop stopColor="var(--surface-input)" stopOpacity=".76" />
          <stop offset=".6" stopColor="var(--surface-input)" stopOpacity=".73" />
          <stop offset=".85" stopColor="var(--surface-input)" stopOpacity=".33" />
          <stop offset="1" stopColor="var(--surface-input)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-specular`} x2=".7" y2="1">
          <stop stopColor="var(--kp-bench-specular)" />
          <stop offset=".39" stopColor="var(--kp-bench-specular)" stopOpacity=".26" />
          <stop offset=".65" stopColor="var(--kp-bench-specular)" stopOpacity=".08" />
          <stop offset="1" stopColor="var(--kp-bench-specular)" stopOpacity=".46" />
        </linearGradient>
      </defs>
      <rect width={W} height={H} fill={`url(#${id}-stage)`} />
      <g className="kp-lab-scene-lines" mask={quietShoulder ? `url(#${id}-shoulder)` : undefined}>{drawing.map((line, i) => <polyline key={i} points={line.plain} fill="none" stroke={line.ink} strokeWidth={line.width} />)}</g>
      {mode !== 'flat' && <>
        <g className="kp-lab-owned-bend" clipPath={`url(#${id}-lens)`}>
          <rect width={W} height={H} fill={`url(#${id}-stage)`} />
          <g className="kp-lab-scene-lines" mask={quietShoulder ? `url(#${id}-shoulder)` : undefined}>{drawing.map((line, i) => <polyline key={i} points={quiet ? line.calmer : line.bent} fill="none" stroke={line.ink} strokeWidth={line.width} />)}</g>
          {quiet && !late && <ellipse className="kp-lab-owned-text-scrim" cx="145" cy="65" rx="66" ry="31" fill={`url(#${id}-text-scrim)`} />}
        </g>
        {quiet && <rect className="kp-lab-owned-focus-contrast" x={late ? 77 : 74} y={late ? 32 : 29}
          width={late ? 136 : 142} height={late ? 66 : 72} rx={late ? 33 : 36} fill="none"
          stroke="var(--surface-1)" strokeWidth={late ? 4 : 6} />}
        {!late && <rect className="kp-lab-owned-specular" x="79" y="34" width="132" height="62" rx="31" fill="none" stroke={`url(#${id}-specular)`} strokeWidth="1.5" />}
      </>}
    </svg>
  )
}
