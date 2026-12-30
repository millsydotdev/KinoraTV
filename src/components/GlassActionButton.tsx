import { lazy, Suspense, useEffect, useId, useRef, useState, type ComponentProps, type ComponentType, type MouseEvent } from 'react'
import { Icon, type IconName } from './Icon'
import type { GlassLayerOptions } from '../vendor/liquid-glass/glass-layer'
import '../vendor/liquid-glass/glass-layer.css'
import './GlassActionButton.css'
import { runGlassAction } from './prism-controls/glassActionLifecycle'

const ACTION_OPTICS = { cursorLight: false } satisfies GlassLayerOptions['optics']

const GlassLayer = lazy<ComponentType<GlassLayerOptions>>(() => import('../vendor/liquid-glass/glass-layer').then(
  (module) => ({ default: module.GlassLayer }),
  () => ({ default: () => null }),
))

type ActionState = 'idle' | 'pending' | 'success' | 'error'

interface GlassActionButtonProps extends Omit<ComponentProps<'button'>, 'children' | 'onClick'> {
  label: string
  icon: IconName
  /** Omit state to let the button own a promise-based action lifecycle. */
  state?: ActionState
  onClick: () => unknown
  onActionError?: (error: unknown) => void
  pendingLabel?: string
  successLabel?: string
  errorLabel?: string
  resetAfter?: number
  resetKey?: unknown
}

/** The action remains caller-owned; an omitted state lets the button reflect its promise lifecycle. */
export function GlassActionButton({ label, icon, state, onClick, onActionError, pendingLabel, successLabel, errorLabel, resetAfter = 0, resetKey, disabled = false, type = 'button', className, ...buttonProps }: GlassActionButtonProps) {
  const id = useId()
  const [optics, setOptics] = useState<{ tint: number; blur: number } | null>(null)
  const [internalState, setInternalState] = useState<ActionState>('idle')
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const alive = useRef(true)
  const actionPending = useRef(false)
  const submitIntent = useRef<{button:HTMLButtonElement;form:HTMLFormElement|null}|null>(null)
  const [submitVersion, setSubmitVersion] = useState(0)
  const previousResetKey = useRef(resetKey)
  const visibleState = state ?? internalState
  const pending = visibleState === 'pending'
  const hasFailed = failed || visibleState === 'error'
  const glyph = visibleState === 'success' ? 'check' : icon

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; actionPending.current = false; submitIntent.current = null; generation.current++ }
  }, [])
  useEffect(() => {
    if (Object.is(previousResetKey.current, resetKey)) return
    previousResetKey.current = resetKey
    generation.current++
    actionPending.current = false
    submitIntent.current = null
    setInternalState('idle')
    setFailed(false)
  }, [resetKey])
  useEffect(() => {
    const intent = submitIntent.current
    if (!intent || visibleState === 'pending') return
    submitIntent.current = null
    actionPending.current = false
    const {button,form}=intent
    if (visibleState === 'error' || disabled || button.disabled || !button.isConnected) return
    if (form?.isConnected && button.form === form) form.requestSubmit(button)
  }, [visibleState, disabled, submitVersion])
  useEffect(() => {
    if (state !== undefined || visibleState !== 'success' || resetAfter <= 0) return
    const timer = window.setTimeout(() => { setInternalState('idle'); setFailed(false) }, resetAfter)
    return () => window.clearTimeout(timer)
  }, [state, visibleState, resetAfter])

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (disabled || visibleState !== 'idle' || actionPending.current) {
      if (type === 'submit') event.preventDefault()
      return
    }
    const button = event.currentTarget
    const submitForm = type === 'submit' ? button.form : null
    if (state !== undefined) {
      if (type !== 'submit') { onClick(); return }
      event.preventDefault()
      actionPending.current = true
      const current = ++generation.current
      void Promise.resolve().then(onClick).then(() => {
        if (!alive.current || current !== generation.current) return
        submitIntent.current = {button,form:submitForm}
        setSubmitVersion(version => version + 1)
      }, error => {
        if (!alive.current || current !== generation.current) return
        actionPending.current = false
        onActionError?.(error)
      })
      return
    }
    if (type === 'submit') event.preventDefault()
    actionPending.current = true
    const current = ++generation.current
    setFailed(false)
    void runGlassAction(onClick, setInternalState, () => alive.current && current === generation.current, error => {
      actionPending.current = false
      if (alive.current && current === generation.current) setFailed(true)
      onActionError?.(error)
    }, () => {
      actionPending.current = false
      if (type === 'submit') {
        submitIntent.current = {button,form:submitForm}
        setSubmitVersion(version => version + 1)
      }
    })
  }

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
        {...buttonProps}
        type={type}
        className={`btn btn-ghost btn-small kinora-glass-action${optics ? ' btn-pill' : ''}${className ? ` ${className}` : ''}`}
        data-glass-host={optics ? '' : undefined}
        data-kinora-action-state={visibleState}
        aria-busy={pending || undefined}
        disabled={disabled || pending}
        onClick={handleClick}
      >
        <span className="kinora-glass-action-label">{pending ? pendingLabel ?? label : visibleState === 'success' ? successLabel ?? label : hasFailed ? errorLabel ?? label : label}</span>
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
              droplet={pending || visibleState === 'success' ? 'merged' : 'apart'}
              optics={ACTION_OPTICS}
            />
          </Suspense>
        )}
      </button>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {pending ? pendingLabel ?? `${label} in progress` : visibleState === 'success' ? successLabel ?? `${label} complete` : hasFailed ? errorLabel ?? `${label} failed` : ''}
      </span>
    </span>
  )
}
