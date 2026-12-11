import { useState } from 'react'
import type { StoryboardCue } from '../lib/trickplay'

/** Leave the timestamp visible by itself unless there is a decoded frame covering the cue. */
export function StoryboardFrame({ cue, src }: { cue: StoryboardCue; src: string }) {
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)
  const { x, y, w, h } = cue
  const usable = imageSize && [x, y, w, h].every(Number.isFinite) &&
    x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= imageSize.width && y + h <= imageSize.height
  const scale = usable ? Math.min(1, 132 / w, 76 / h) : 1
  return (
    <div className="scrub-hover-thumb" aria-hidden="true" hidden={!usable}
      style={usable ? { width: w * scale, height: h * scale } : undefined}>
      <img src={src} alt="" draggable={false}
        onLoad={({ currentTarget }) => setImageSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
        onError={() => setImageSize(null)}
        style={usable ? {
          left: -x * scale, top: -y * scale,
          width: imageSize.width * scale, height: imageSize.height * scale,
        } : undefined}
      />
    </div>
  )
}
