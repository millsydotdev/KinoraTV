import { lazy, Suspense, useEffect, useId, useState, type ComponentType } from 'react'
import { Icon, type IconName } from './Icon'
import type { GlassLayerOptions } from '../vendor/liquid-glass/glass-layer'
import '../vendor/liquid-glass/glass-layer.css'
import './GlassActionButton.css'

const ACTION_OPTICS = { cursorLight: false } satisfies GlassLayerOptions['optics']

const GlassLayer = lazy<ComponentType<GlassLayerOptions>>(() => import('../vendor/liquid-glass/glass-layer').then(
  (module) => ({ default: module.GlassLayer }),
  () => ({ default: () => null }),
))

type ActionState = 'idle' | 'pending' | 'success' | 'error'

interface GlassActionButtonProps {
  label: string
  icon: IconName
  state: ActionState
  onClick: () => void
}

/** The caller owns the actual action and its outcome. The upstream optics never owns a click. */
export function GlassActionButton({ label, icon, state, onClick }: GlassActionButtonProps) {
  const id = useId()
  const [optics, setOptics] = useState<{ tint: number; blur: number } | null>(null)
  const pending = state === 'pending'
  const glyph = state === 'success' ? 'check' : icon

  useEffect(() => {
    if (!window.matchMedia) return
    const root = document.documentElement
    const fallback = window.matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse)')
    const update = () => {
      if (fallback.matches || root.dataset.materialTier !== 'full' || root.dataset.materialStyle !== 'optical'
        || root.dataset.mode === 'tv' || root.dataset.transparency === 'reduced' || root.dataset.motion === 'reduce') {
        setOptics(null)
        return
      }
      const opacity = parseFloat(root.style.getPropertyValue('--material-settings-opacity-effective'))
      const blur = parseFloat(root.style.getPropertyValue('--material-settings-blur-effective'))
      const tint = Number.isFinite(opacity) ? Math.min(0.85, 0.52 + opacity * 0.003) : 0.72
      const density = Number.isFinite(blur) ? Math.min(6, blur * 0.2) : 3
      setOptics((previous) => previous?.tint === tint && previous.blur === density ? previous : { tint, blur: density })
    }
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['data-material-tier', 'data-material-style', 'data-mode', 'data-transparency', 'data-motion', 'style'] })
    fallback.addEventListener('change', update)
    update()
    return () => { observer.disconnect(); fallback.removeEventListener('change', update) }
  }, [])

  return (
    <span className="kinora-glass-action-wrap" data-kinora-action-backdrop={optics ? id : undefined}>
      {optics && <span className="kinora-glass-action-backdrop" aria-hidden="true" />}
      <button
        type="button"
        className={`btn btn-ghost btn-small kinora-glass-action${optics ? ' btn-pill' : ''}`}
        data-glass-host={optics ? '' : undefined}
        data-kinora-action-state={state}
        aria-busy={pending || undefined}
        disabled={pending}
        onClick={onClick}
      >
        <span className="kinora-glass-action-label">{label}</span>
        <span className="kinora-glass-action-icon" data-glass-drop={optics ? '' : undefined} aria-hidden="true">
          <Icon name={glyph} size={16} className={optics && pending ? 'kinora-glass-action-spinning' : undefined} />
        </span>
        {optics && (
          <Suspense fallback={null}>
            <GlassLayer
              material="clear"
              backdrop={`[data-kinora-action-backdrop="${id}"]`}
              tint={optics.tint}
              blur={optics.blur}
              live={false}
              swell={false}
              droplet={pending || state === 'success' ? 'merged' : 'apart'}
              optics={ACTION_OPTICS}
            />
          </Suspense>
        )}
      </button>
    </span>
  )
}
