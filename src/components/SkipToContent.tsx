import { useLayoutEffect, useRef, useState } from 'react'

export type SkipFocusLane = {
  noticeTop: number
  viewportBottom: number
  viewportLeft: number
  viewportWidth: number
  skipFocused: boolean
  constrained: boolean
}

/** Keep the first real fragment link native. Only its focused, physically
 * measured occurrence reserves the next fixed notice lane in the player. */
export function SkipToContent({ protectPlayerNotice, onFocusLane }: {
  protectPlayerNotice: boolean
  onFocusLane: (lane: SkipFocusLane | null) => void
}) {
  const owner = useRef<HTMLAnchorElement>(null)
  const [focused, setFocused] = useState(false)
  useLayoutEffect(() => {
    const anchor = owner.current
    if (!anchor || (!focused && !protectPlayerNotice)) return
    let current = true
    const visual = window.visualViewport
    const finite = (value: number | undefined, fallback: number) =>
      typeof value === 'number' && Number.isFinite(value) ? value : fallback
    const properties = ['--skip-visual-left', '--skip-visual-top', '--skip-visual-width', '--skip-visual-height']
    const safe = (name: string) => {
      const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
      return /^\d+(?:\.\d+)?px$/.test(value) ? Math.max(0, Number.parseFloat(value)) : 0
    }
    const measure = () => {
      if (!current || owner.current !== anchor || !anchor.isConnected) return
      const left = Math.max(0, finite(visual?.offsetLeft, 0))
      const top = Math.max(0, finite(visual?.offsetTop, 0))
      const width = Math.max(1, finite(visual?.width, window.innerWidth))
      const height = Math.max(1, finite(visual?.height, window.innerHeight))
      const ownsFocus = focused && document.activeElement === anchor
      const values = [left, top, width, height]
      if (ownsFocus) properties.forEach((name, index) => {
        const value = `${values[index]}px`
        if (anchor.style.getPropertyValue(name) !== value) anchor.style.setProperty(name, value)
      })
      if (!protectPlayerNotice) { onFocusLane(null); return }
      const viewportBottom = top + height
      const safeBottom = safe('--safe-bottom')
      const rect = ownsFocus ? anchor.getBoundingClientRect() : null
      const skipFocused = Boolean(rect && rect.width > 0 && rect.height > 0 && Number.isFinite(rect.bottom))
      const zoomed = left > .5 || top > .5 || width < window.innerWidth - .5 || height < window.innerHeight - .5
      // After Tab leaves Skip, the zoomed notice stays in the actual visual
      // viewport rather than returning its dismiss button to the layout edge.
      if (!skipFocused && !zoomed) { onFocusLane(null); return }
      const visualSafeTop = top + safe('--safe-top')
      const rest = rect && skipFocused ? Math.max(visualSafeTop, rect.bottom) : visualSafeTop
      const gap = skipFocused ? Math.min(8, Math.max(0, (viewportBottom - safeBottom - rest) / 4)) : 0
      const noticeTop = rest + gap
      if (current && owner.current === anchor && anchor.isConnected &&
          (!ownsFocus || document.activeElement === anchor)) {
        onFocusLane({ noticeTop, viewportBottom, viewportLeft: left, viewportWidth: width,
          skipFocused, constrained: viewportBottom - safeBottom - noticeTop < 44 })
      }
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    if (focused) observer?.observe(anchor)
    window.addEventListener('resize', measure)
    visual?.addEventListener('resize', measure)
    visual?.addEventListener('scroll', measure)
    return () => {
      current = false
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      visual?.removeEventListener('resize', measure)
      visual?.removeEventListener('scroll', measure)
      properties.forEach(name => anchor.style.removeProperty(name))
      onFocusLane(null)
    }
  }, [focused, protectPlayerNotice, onFocusLane])
  return <a ref={owner} href="#main" className="skip-link" data-protect-player-notice={protectPlayerNotice || undefined}
    onClick={event => event.currentTarget.ownerDocument.getElementById('main')?.focus({ preventScroll: true })}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>Skip to content</a>
}
