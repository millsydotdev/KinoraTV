import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
import type { OpticalColor } from './prismOpticalSurfaceMath'
import './PrismReferenceDialog.css'

export type ReferenceDialogDismissal = 'cancel' | 'escape' | 'backdrop' | 'native' | 'apply'
export type ReferenceDialogProps = {
  open: boolean
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  onDismiss: (reason: ReferenceDialogDismissal) => void
  onApply: () => void | Promise<unknown>
  cancelLabel?: string
  applyLabel?: string
  applyErrorLabel?: string
  applyDisabled?: boolean
  alert?: boolean
  dismissOnBackdrop?: boolean
  /** Match the explicitly normalized reference palette, not a global app preset. */
  referenceStudy?: boolean
  /** Optional exact, fully registered static scene (before the modal scrim). */
  scene?: PrismOpticalScene | null
  /** Report a missing or refused native modal, never substitute an untrapped visual pane. */
  onUnavailable?: () => void
}

export type ReferenceDialogPolicyInput = {
  tier: string; filter: string; opacity: string
  mode?: string; style?: string; capability?: string; transparency?: string; accessibility?: string; motion?: string
  systemBlocked: boolean; systemReducedMotion: boolean; filterSupported: boolean
  paletteKey?: string
}

export function referenceDialogPolicy(input: ReferenceDialogPolicyInput) {
  const filter = /^saturate\((\d+(?:\.\d+)?)\)\s+blur\((\d+(?:\.\d+)?)px\)$/.exec(input.filter)
  const opacity = /^(\d+(?:\.\d+)?)%$/.exec(input.opacity)
  const blur = Number(filter?.[2]), saturation = Number(filter?.[1]), alpha = Number(opacity?.[1])
  const knownMode = input.mode === 'desktop' || input.mode === 'tv'
  const safe = knownMode && input.transparency === 'full' && input.accessibility === 'inactive' && !input.systemBlocked
  const backdrop = safe && input.mode === 'desktop' && input.style === 'optical' && input.capability === 'backdrop' &&
    (input.tier === 'full' || input.tier === 'balanced') && input.filterSupported &&
    Number.isFinite(alpha) && alpha >= 62 && alpha <= 100 && Number.isFinite(blur) && blur > 0 &&
    Number.isFinite(saturation) && saturation >= 0
  const motion = safe && !input.systemReducedMotion && ['full', 'refined', 'minimal'].includes(input.motion ?? '')
  return {
    backdrop,
    paletteKey: input.paletteKey ?? '',
    // The current static renderer has a .8 tint cap. More opaque custom
    // roles retain their exact CSS fallback rather than leaking extra scene.
    optical: backdrop && input.tier === 'full' && motion && alpha <= 80,
    frost: backdrop ? Math.min(10, blur) : 0,
    motion,
    opacity: backdrop ? alpha + '%' : '100%',
    filter: backdrop ? 'blur(' + Math.min(blur, input.tier === 'balanced' ? 8 : 10.25) + 'px) saturate(' + Math.min(2, saturation) + ')' : 'none',
  }
}

const noPolicy = { backdrop: false, paletteKey: '', optical: false, frost: 0, motion: false, opacity: '100%', filter: 'none' }

/** Pin the reference specimen's documented 60% tint without changing normal role-driven Dialogs. */
export function referenceDialogTintAmount(opacityPercent: number, referenceStudy = false) {
  return referenceStudy && opacityPercent === 62 ? 0.6 : Math.min(0.8, Math.max(0, Number.isFinite(opacityPercent) ? opacityPercent / 100 : 0.8))
}

function readPigment(dialog: HTMLDialogElement, css: CSSStyleDeclaration): OpticalColor | null {
  try {
    const value = css.getPropertyValue('--kp-dialog-pigment').trim()
    const probe = dialog.ownerDocument.createElement('canvas'); probe.width = probe.height = 1
    const context = probe.getContext('2d', { willReadFrequently: true })
    if (!context || !value || !CSS.supports('color', value)) return null
    context.fillStyle = '#010203'; context.fillStyle = value; const first = context.fillStyle
    context.fillStyle = '#a0b0c0'; context.fillStyle = value
    if (context.fillStyle !== first) return null
    context.fillRect(0, 0, 1, 1)
    const rgba = context.getImageData(0, 0, 1, 1).data
    return rgba[3] === 255 ? [rgba[0]!, rgba[1]!, rgba[2]!] : null
  } catch { return null }
}
const outside = (rect: DOMRect, x: number, y: number) =>
  Number.isFinite(x) && Number.isFinite(y) && (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom)

function soleModal(dialog: HTMLDialogElement) {
  try { return dialog.matches(':modal') && dialog.ownerDocument.querySelectorAll('dialog:modal').length === 1 }
  catch { return false }
}

function restoreFocus(dialog: HTMLDialogElement, previous: HTMLElement | null) {
  const document = dialog.ownerDocument
  if (!previous?.isConnected || previous.closest('[inert]') || previous.matches(':disabled')) return
  // Do not take focus from a different current owner (including a newer modal).
  if (document.activeElement === document.body || document.activeElement === dialog || dialog.contains(document.activeElement)) {
    previous.focus({ preventScroll: true })
  }
}

/** Keep sequential keyboard focus cycling inside the native modal at its edges.
 * Chromium can leave a native <dialog> after the last control on some setups;
 * only intervene when a real Tab keydown starts at a known boundary. */
function wrapDialogTab(dialog: HTMLDialogElement, event: ReactKeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !dialog.open) return
  const candidates = Array.from(dialog.querySelectorAll<HTMLElement>(
    'a[href], area[href], button, input:not([type="hidden"]), select, textarea, iframe, object, embed, [contenteditable="true"], [tabindex]',
  )).filter(element => {
    if (element.tabIndex < 0 || element.matches(':disabled') || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
    const style = getComputedStyle(element)
    return style.display !== 'none' && style.visibility !== 'hidden'
  })
  const first = candidates[0], last = candidates[candidates.length - 1]
  if (!first || !last) return
  const active = dialog.ownerDocument.activeElement
  const target = event.shiftKey ? active === first ? last : null : active === last ? first : null
  if (!target) return
  event.preventDefault()
  target.focus({ preventScroll: true })
}

/**
 * New opt-in modal family. The browser owns top-layer isolation and focus
 * containment. The previous production Dialog and design-system Modal are
 * deliberately untouched. No arbitrary page capture; CSS backdrop material
 * is a real browser fallback, not a claim of optical refraction.
 */
export function PrismReferenceDialog({
  open, title, description, children, onDismiss, onApply, cancelLabel = 'Cancel', applyLabel = 'Apply',
  applyErrorLabel = 'Could not apply. Try again.',
  applyDisabled = false, alert = false, dismissOnBackdrop = !alert, referenceStudy = false, scene, onUnavailable,
}: ReferenceDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const titleId = useId(), descriptionId = useId()
  const latest = useRef({ open, onDismiss, onUnavailable })
  const [policy, setPolicy] = useState(noPolicy)
  const [applyPending, setApplyPending] = useState(false)
  const [applyError, setApplyError] = useState(false)
  const applyAttempt = useRef(0)
  const currentPolicy = useRef(noPolicy)
  const roleOwner = useRef<AbortController | null>(null)
  const [registration, setRegistration] = useState<{ scene: PrismOpticalScene; tint: OpticalColor; light: 'dark'|'light'; strength: number; radius: number; role: typeof noPolicy } | null>(null)
  const press = useRef<{ id: number; released: boolean } | null>(null)
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clearPress = () => { press.current = null; if (expiry.current !== undefined) clearTimeout(expiry.current); expiry.current = undefined }

  useLayoutEffect(() => { latest.current = { open, onDismiss, onUnavailable } })
  useLayoutEffect(() => {
    if (open) return
    applyAttempt.current += 1
    setApplyPending(false)
    setApplyError(false)
  }, [open])
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog || !open || typeof matchMedia !== 'function' || typeof MutationObserver !== 'function') {
      roleOwner.current?.abort(); currentPolicy.current = noPolicy; setPolicy(noPolicy); return
    }
    const root = dialog.ownerDocument.documentElement
    const accessibility = matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-transparency: reduce)')
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      if (!dialog.isConnected) { roleOwner.current?.abort(); currentPolicy.current = noPolicy; setPolicy(noPolicy); return }
      const css = getComputedStyle(dialog)
      const filter = css.getPropertyValue('--material-dialog-filter-effective').trim()
      const next = referenceDialogPolicy({
        tier: css.getPropertyValue('--material-dialog-tier-effective').trim(),
        opacity: css.getPropertyValue('--material-dialog-opacity-effective').trim(), filter,
        mode: root.dataset.mode, style: root.dataset.materialStyle, capability: root.dataset.materialCapability,
        transparency: root.dataset.transparency, accessibility: root.dataset.materialAccessibilityFallback, motion: root.dataset.motion,
        systemBlocked: accessibility.matches, systemReducedMotion: motion.matches,
        paletteKey: [root.dataset.theme, css.getPropertyValue('--kp-dialog-pigment').trim(), css.getPropertyValue('--material-dialog-depth-effective').trim(), css.borderTopLeftRadius].join('|'),
        filterSupported: typeof CSS !== 'undefined' && !!filter && (CSS.supports('backdrop-filter', filter) || CSS.supports('-webkit-backdrop-filter', filter)),
      })
      const previous = currentPolicy.current
      if (Object.keys(next).some(key => previous[key as keyof typeof next] !== next[key as keyof typeof next])) {
        roleOwner.current?.abort()
        currentPolicy.current = next
        setPolicy(next)
      }
    }
    const observer = new MutationObserver(update)
    // Observe only role authority ancestry. No extra or cloned backdrop.
    for (let node: HTMLElement | null = dialog.parentElement; node; node = node.parentElement) observer.observe(node, {
      attributes: true, attributeFilter: ['class','style','data-mode','data-theme','data-motion','data-material-tier','data-material-style','data-material-capability','data-material-accessibility-fallback','data-transparency'],
    })
    accessibility.addEventListener('change', update); motion.addEventListener('change', update)
    update()
    return () => { observer.disconnect(); accessibility.removeEventListener('change', update); motion.removeEventListener('change', update) }
  }, [open])

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog || !open) return
    const active = dialog.ownerDocument.activeElement
    const previous = active instanceof HTMLElement ? active : null
    let opened = false
    try {
      if (typeof dialog.showModal !== 'function' || typeof dialog.close !== 'function') throw new Error('Native modal unavailable')
      if (!dialog.open) dialog.showModal()
      opened = dialog.open
      if (!opened) throw new Error('Native modal did not open')
      // The pinned Rename Board specimen places focus in its editable name
      // field; ordinary reference dialogs retain the harmless Cancel default.
      // Native modal still owns Tab containment in both cases.
      const initial = referenceStudy ? dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]') : null
      ;(initial ?? cancel.current)?.focus({ preventScroll: true })
      if (initial instanceof HTMLInputElement) initial.select()
    } catch { latest.current.onUnavailable?.() }
    return () => {
      clearPress()
      if (opened && dialog.open) dialog.close()
      if (opened) restoreFocus(dialog, previous)
    }
  }, [open, referenceStudy])

  useLayoutEffect(() => {
    const dialog = ref.current
    roleOwner.current?.abort()
    roleOwner.current = null
    setRegistration(null)
    if (!open || !dialog?.open || !scene || !policy.optical || typeof AbortSignal.any !== 'function') return
    try {
      if (scene.signal.aborted || scene.isCurrent() !== true) return
      const css = getComputedStyle(dialog)
      const tint = readPigment(dialog, css)
      const depthText = css.getPropertyValue('--material-dialog-depth-effective').trim()
      const depth = depthText ? Number(depthText) : NaN
      const radius = Number.parseFloat(css.borderTopLeftRadius) - (Number.parseFloat(css.borderTopWidth) || 0)
      if (!Number.isFinite(radius) || radius < -1 || !tint || !Number.isFinite(depth) || depth < 0 || depth > 1) return
      const controller = new AbortController()
      roleOwner.current = controller
      const signal = AbortSignal.any([controller.signal, scene.signal])
      const registered: PrismOpticalScene = { ...scene, signal,
        isCurrent: () => !signal.aborted && roleOwner.current === controller && currentPolicy.current === policy &&
          dialog.isConnected && dialog.open && latest.current.open && scene.isCurrent() === true }
      setRegistration({ scene: registered, tint, light: dialog.ownerDocument.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
        strength: depth, radius: Math.max(0, radius), role: policy })
      return () => { controller.abort(); if (roleOwner.current === controller) roleOwner.current = null }
    } catch { return }
  }, [open, scene, policy, referenceStudy])

  const optical = registration && registration.role === policy && !registration.scene.signal.aborted ? registration : null
  const style = { '--kp-dialog-opacity': policy.opacity, '--kp-dialog-filter': policy.filter } as CSSProperties
  return <dialog ref={ref} className="kp-reference-dialog" role={alert ? 'alertdialog' : undefined}
    aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}
    data-material-surface="dialog" data-reference-study={referenceStudy || undefined}
    data-reference-dialog-material={policy.backdrop ? 'backdrop-fallback' : 'solid-fallback'}
    data-reference-dialog-motion={policy.motion && !scene ? 'enabled' : 'off'} data-reference-dialog-optics={optical ? 'scene-requested' : 'off'} data-reference-alert={alert || undefined} style={style}
    onCancel={event => {
      event.preventDefault()
      clearPress()
      if (latest.current.open && event.currentTarget.open) latest.current.onDismiss('escape')
    }}
    onClose={event => {
      clearPress()
      // An old queued close must never dismiss a reopened modal.
      if (latest.current.open && !event.currentTarget.open) latest.current.onDismiss('native')
    }}
    onPointerDown={event => {
      clearPress()
      if (!event.isTrusted || !event.isPrimary || event.button !== 0 || alert || !dismissOnBackdrop ||
          event.target !== event.currentTarget || !soleModal(event.currentTarget) ||
          !outside(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)) return
      press.current = { id: event.pointerId, released: false }
    }}
    onPointerUp={event => {
      const owner = press.current
      if (!owner || owner.id !== event.pointerId || !event.isTrusted || !event.isPrimary ||
          event.target !== event.currentTarget || !soleModal(event.currentTarget) ||
          !outside(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)) { clearPress(); return }
      owner.released = true
      // Only the actual click following this gesture owns dismissal.
      expiry.current = setTimeout(clearPress, 0)
    }}
    onPointerCancel={clearPress} onLostPointerCapture={clearPress}
    onClick={event => {
      const owner = press.current
      clearPress()
      const click = event.nativeEvent as MouseEvent & { pointerId?: number }
      if (!owner?.released || !event.isTrusted || event.detail <= 0 || (click.pointerId !== undefined && click.pointerId !== owner.id) ||
          !latest.current.open || alert || !dismissOnBackdrop || event.target !== event.currentTarget ||
          !soleModal(event.currentTarget) || !outside(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)) return
      latest.current.onDismiss('backdrop')
    }}
    onKeyDown={event => {
      wrapDialogTab(event.currentTarget, event)
      if (event.metaKey && event.key === '.' && !event.repeat && event.currentTarget.open && latest.current.open) {
        event.preventDefault(); event.stopPropagation(); clearPress(); latest.current.onDismiss('escape')
      }
    }}>
    {open && <>
      {optical && <PrismOpticalSurface scene={optical.scene} radius={optical.radius} material="frosted" light={optical.light}
        profile={referenceStudy ? 'smoke-dialog-dark' : undefined} edgeFamily={referenceStudy ? 'panel' : undefined}
        tint={optical.tint} tintAmount={referenceDialogTintAmount(Number.parseFloat(policy.opacity), referenceStudy)} frost={policy.frost}
        strength={optical.strength} className="kp-reference-dialog-optical" />}
      <header className="kp-reference-dialog-heading">
        <h2 id={titleId}>{title}</h2>
        {description && <p id={descriptionId}>{description}</p>}
      </header>
      {children != null && <div className="kp-reference-dialog-body">{children}</div>}
      {applyError && <p role="alert" className="kp-reference-dialog-apply-error">{applyErrorLabel}</p>}
      <footer className="kp-reference-dialog-actions">
        <button ref={cancel} type="button" className="kp-reference-dialog-cancel" onClick={() => { if (ref.current?.open && latest.current.open) latest.current.onDismiss('cancel') }}>{cancelLabel}</button>
        <button type="button" className="kp-reference-dialog-apply" disabled={applyDisabled || applyPending}
          aria-busy={applyPending || undefined} onClick={() => {
            if (!ref.current?.open || !latest.current.open || applyDisabled || applyPending) return
            setApplyError(false)
            let result: void | Promise<unknown>
            try { result = onApply() } catch { setApplyError(true); return }
            if (!result || typeof result.then !== 'function') return
            const attempt = ++applyAttempt.current
            setApplyPending(true)
            Promise.resolve(result).then(() => {
              if (applyAttempt.current !== attempt || !latest.current.open || !ref.current?.open) return
              setApplyPending(false)
              latest.current.onDismiss('apply')
            }, () => {
              if (applyAttempt.current !== attempt || !latest.current.open || !ref.current?.open) return
              setApplyPending(false)
              setApplyError(true)
            })
          }}>{applyLabel}</button>
      </footer>
    </>}
  </dialog>
}
