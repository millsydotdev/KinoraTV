import { lazy, Suspense, useEffect, useState } from 'react'
import './HomeSampleStatus.css'

const GlassBadge = lazy(() => import('../vendor/liquid-glass/glass-badge').then(
  (module) => ({ default: module.GlassBadge }),
  () => ({ default: () => null }),
))

const CSS_FALLBACK = '(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse), (max-width: 767px)'
const APPEARANCE_ATTRIBUTES = ['data-material-tier', 'data-material-style', 'data-mode', 'data-transparency', 'data-motion']

/** One decorative optic; status phrasing and accessibility do not depend on its availability. */
export function HomeSampleStatus() {
  const [optics, setOptics] = useState(false)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function' || typeof IntersectionObserver !== 'function' || typeof ResizeObserver !== 'function') return
    const preferences = window.matchMedia(CSS_FALLBACK)
    const root = document.documentElement
    const update = () => setOptics(
      !preferences.matches
      && root.dataset.materialTier === 'full'
      && root.dataset.materialStyle === 'optical'
      && root.dataset.mode !== 'tv'
      && root.dataset.transparency !== 'reduced'
      && root.dataset.motion !== 'reduce',
    )
    const changes = new MutationObserver(update)
    changes.observe(root, { attributes: true, attributeFilter: APPEARANCE_ATTRIBUTES })
    preferences.addEventListener('change', update)
    update()
    return () => {
      changes.disconnect()
      preferences.removeEventListener('change', update)
    }
  }, [])

  return (
    <small className="home-demo-status home-sample-status">
      {optics && (
        <Suspense fallback={null}>
          <GlassBadge className="home-sample-optic" />
        </Suspense>
      )}
      <span className="home-sample-label" data-glass-skip="">Sample titles and schedules</span>
    </small>
  )
}
