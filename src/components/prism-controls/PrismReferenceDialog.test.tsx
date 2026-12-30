// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { PrismReferenceDialog, referenceDialogPolicy, referenceDialogTintAmount, type ReferenceDialogPolicyInput } from './PrismReferenceDialog'
import { LabReferenceDialogStudy } from './LabReferenceDialogStudy'
import type { PrismOpticalScene } from './PrismOpticalSurface'
import { readFileSync } from 'node:fs'
const css = readFileSync('src/components/prism-controls/PrismReferenceDialog.css', 'utf8')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const authority: ReferenceDialogPolicyInput = {
  tier: 'full', filter: 'saturate(1.24) blur(22px)', opacity: '62%', mode: 'desktop',
  style: 'optical', capability: 'backdrop', transparency: 'full', accessibility: 'inactive', motion: 'refined',
  systemBlocked: false, systemReducedMotion: false, filterSupported: true,
}
describe('reference dialog material policy', () => {
  it('pins the comparison Dialog to the upstream 60% tint while ordinary roles stay effective', () => {
    expect(referenceDialogTintAmount(62, true)).toBe(0.6)
    expect(referenceDialogTintAmount(62)).toBe(0.62)
    expect(referenceDialogTintAmount(75, true)).toBe(0.75)
    expect(referenceDialogTintAmount(88)).toBe(0.8)
  })
  it('uses exact resolved dialog role, caps sampling and fails closed on missing authority', () => {
    expect(referenceDialogPolicy(authority)).toMatchObject({ backdrop: true, optical: true, opacity: '62%', filter: 'blur(10.25px) saturate(1.24)' })
    expect(referenceDialogPolicy({ ...authority, tier: 'balanced' })).toMatchObject({ backdrop: true, optical: false, filter: 'blur(8px) saturate(1.24)' })
    for (const patch of [{ tier: 'solid' }, { tier: 'lightweight' }, { mode: 'tv' }, { mode: undefined },
      { opacity: '' }, { opacity: '30%' }, { filter: 'none' }, { filter: 'blur(1px)' }, { style: 'solid' },
      { capability: 'unsupported' }, { transparency: 'reduced' }, { accessibility: 'active' }, { systemBlocked: true }, { filterSupported: false }]) {
      expect(referenceDialogPolicy({ ...authority, ...patch })).toMatchObject({ backdrop: false, optical: false, opacity: '100%', filter: 'none' })
    }
    expect(referenceDialogPolicy({ ...authority, systemReducedMotion: true })).toMatchObject({ optical: false, motion: false })
    expect(referenceDialogPolicy({ ...authority, motion: 'reduce' })).toMatchObject({ optical: false, motion: false })
    expect(referenceDialogPolicy({ ...authority, opacity: '88%' })).toMatchObject({ backdrop: true, optical: false, opacity: '88%' })
  })
})

function mount() {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  return { host, root, dispose: () => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks() } }
}

it('opens the pinned Rename Board fixture with its name field selected, cancels and restores', async () => {
  const { host, root, dispose } = mount()
  try {
    await act(async () => root.render(<LabReferenceDialogStudy />))
    const trigger = host.querySelector<HTMLButtonElement>('.kp-reference-dialog-trigger')!
    trigger.focus()
    await act(async () => trigger.click())
    const dialog = host.querySelector<HTMLDialogElement>('dialog')!
    expect(dialog.open).toBe(true)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Rename Board')
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toBe('Everyone on the team will see the new name.')
    const name = dialog.querySelector<HTMLInputElement>('input[name="name"]')!
    expect(name.value).toBe('Spring launch')
    expect(document.activeElement).toBe(name)
    expect(name.selectionStart).toBe(0)
    expect(name.selectionEnd).toBe(name.value.length)
    const buttons = dialog.querySelectorAll<HTMLButtonElement>('button')
    expect(Array.from(buttons, button => button.textContent)).toEqual(['Cancel', 'Save'])
    expect(dialog.querySelector('canvas')).toBeNull()
    expect(dialog.dataset.referenceDialogMaterial).toBe('solid-fallback')
    const escape = new Event('cancel', { cancelable: true })
    await act(async () => dialog.dispatchEvent(escape))
    expect(escape.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(false)
    expect(document.activeElement).toBe(trigger)
    expect(host.querySelector('.kp-reference-dialog-study')?.getAttribute('data-reference-actions')).toBe('0')
    await act(async () => trigger.click())
    await act(async () => dialog.querySelector<HTMLButtonElement>('.kp-reference-dialog-apply')!.click())
    expect(dialog.open).toBe(false)
    expect(host.querySelector('.kp-reference-dialog-study')?.getAttribute('data-reference-actions')).toBe('1')
    expect(document.activeElement).toBe(trigger)
  } finally { dispose() }
})

it('wraps real Tab boundaries in the Rename Board modal without intercepting interior Tab or Escape', async () => {
  const { host, root, dispose } = mount()
  try {
    await act(async () => root.render(<LabReferenceDialogStudy />))
    const trigger = host.querySelector<HTMLButtonElement>('.kp-reference-dialog-trigger')!
    await act(async () => trigger.click())
    const dialog = host.querySelector<HTMLDialogElement>('dialog')!
    const field = dialog.querySelector<HTMLInputElement>('input[name="name"]')!
    const buttons = dialog.querySelectorAll<HTMLButtonElement>('button')
    expect(buttons).toHaveLength(2)
    const cancel = buttons[0]!
    const save = buttons[1]!
    const interior = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    await act(async () => cancel.dispatchEvent(interior))
    expect(interior.defaultPrevented).toBe(false)

    save.focus()
    const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    await act(async () => save.dispatchEvent(forward))
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(field)

    const reverse = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    await act(async () => field.dispatchEvent(reverse))
    expect(reverse.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(save)
  } finally { dispose() }
})

it('keeps the Dialog study trigger on the first-party owned-scene glass path', async () => {
  const { host, root, dispose } = mount()
  const controller = new AbortController()
  const source = document.createElement('canvas')
  const scene: PrismOpticalScene = {
    source, bounds: { left: 0, top: 0, width: 640, height: 480 }, revision: 'dialog-trigger',
    signal: controller.signal, isCurrent: () => !controller.signal.aborted,
  }
  try {
    await act(async () => root.render(<LabReferenceDialogStudy scene={scene} />))
    const trigger = host.querySelector<HTMLButtonElement>('.kp-reference-dialog-trigger')!
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    expect(trigger.classList.contains('kp-scene-host')).toBe(true)
    expect(trigger.querySelector('.kp-scene-face')).not.toBeNull()
    expect(host.querySelectorAll('button')).toHaveLength(1)
  } finally { controller.abort(); dispose() }
})

it('uses native alert semantics, rejects synthetic backdrop, never applies through Cancel or an old close event', async () => {
  const { host, root, dispose } = mount()
  const onApply = vi.fn(), onDismiss = vi.fn()
  function Fixture() {
    const [open, setOpen] = useState(true)
    return <><button onClick={() => setOpen(true)}>Reopen</button>
      <PrismReferenceDialog open={open} alert title="Question" description="Details" applyDisabled onApply={onApply}
        onDismiss={reason => { onDismiss(reason); setOpen(false) }}>Body</PrismReferenceDialog></>
  }
  try {
    await act(async () => root.render(<Fixture />))
    const dialog = host.querySelector<HTMLDialogElement>('dialog')!
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    expect(document.activeElement).toBe(dialog.querySelector('.kp-reference-dialog-cancel'))
    expect(dialog.querySelector<HTMLButtonElement>('.kp-reference-dialog-apply')?.disabled).toBe(true)
    await act(async () => {
      dialog.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, isPrimary: true, button: 0 }))
      dialog.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9, isPrimary: true, button: 0 }))
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(onDismiss).not.toHaveBeenCalled()
    await act(async () => dialog.querySelector<HTMLButtonElement>('.kp-reference-dialog-cancel')!.click())
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith('cancel')
    expect(onApply).not.toHaveBeenCalled()
    await act(async () => host.querySelector<HTMLButtonElement>('button')!.click())
    expect(dialog.open).toBe(true)
    await act(async () => dialog.dispatchEvent(new Event('close')))
    expect(dialog.open).toBe(true)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  } finally { dispose() }
})

it('keeps Apply pending until an async action settles, then closes with the apply result', async () => {
  const { host, root, dispose } = mount()
  let settle!: (value: void) => void
  const action = vi.fn(() => new Promise<void>(resolve => { settle = resolve }))
  const onDismiss = vi.fn()
  function Fixture() {
    const [open, setOpen] = useState(true)
    return <><output>{open ? 'open' : 'closed'}</output><PrismReferenceDialog open={open} title="Save changes"
      onDismiss={reason => { onDismiss(reason); setOpen(false) }} onApply={action}>Body</PrismReferenceDialog></>
  }
  try {
    await act(async () => root.render(<Fixture />))
    const dialog = host.querySelector<HTMLDialogElement>('dialog')!
    const apply = dialog.querySelector<HTMLButtonElement>('.kp-reference-dialog-apply')!
    await act(async () => apply.click())
    expect(action).toHaveBeenCalledOnce()
    expect(dialog.open).toBe(true)
    expect(apply.disabled).toBe(true)
    expect(apply.getAttribute('aria-busy')).toBe('true')
    await act(async () => { settle(); await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith('apply')
    expect(host.querySelector('output')?.textContent).toBe('closed')
  } finally { dispose() }
})

it('keeps a failed async Apply open, reports the failure, and allows a retry', async () => {
  const { host, root, dispose } = mount()
  const action = vi.fn().mockRejectedValueOnce(new Error('save failed')).mockResolvedValueOnce(undefined)
  const onDismiss = vi.fn()
  function Fixture() {
    const [open, setOpen] = useState(true)
    return <><output>{open ? 'open' : 'closed'}</output><PrismReferenceDialog open={open} title="Save changes"
      onDismiss={reason => { onDismiss(reason); setOpen(false) }} onApply={action}>Body</PrismReferenceDialog></>
  }
  try {
    await act(async () => root.render(<Fixture />))
    const dialog = host.querySelector<HTMLDialogElement>('dialog')!
    const apply = dialog.querySelector<HTMLButtonElement>('.kp-reference-dialog-apply')!
    await act(async () => apply.click())
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(dialog.open).toBe(true)
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('Could not apply. Try again.')
    expect(apply.disabled).toBe(false)
    await act(async () => apply.click())
    await act(async () => { await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(action).toHaveBeenCalledTimes(2)
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith('apply')
    expect(host.querySelector('output')?.textContent).toBe('closed')
  } finally { dispose() }
})

it('reports refused native modal without inventing an open fallback', async () => {
  const { host, root, dispose } = mount()
  const unavailable = vi.fn()
  const show = vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => { throw new Error('native denied') })
  try {
    await act(async () => root.render(<PrismReferenceDialog open title="Unavailable" onDismiss={() => {}} onApply={() => {}} onUnavailable={unavailable} />))
    expect(show).toHaveBeenCalledOnce()
    expect(unavailable).toHaveBeenCalledOnce()
    expect(host.querySelector('dialog')?.open).toBe(false)
  } finally { dispose() }
})

it('keeps comparison geometry scoped, equal native actions and the backdrop free of blur', () => {
  expect(css).toContain('inline-size: min(448px, calc(100% - 32px))')
  expect(css).toContain('calc(var(--geometry-radius-dialog, 20px) * 1.9)')
  expect(css).toContain('border-radius: var(--kp-dialog-radius)')
  expect(css).toContain('var(--type-scale-heading, 1)')
  expect(css).toContain('var(--material-dialog-shadow-effective, 54%)')
  expect(css).toContain('flex: 1 1 calc(50% - 5px)')
  expect(css).toContain('min-block-size: 48px')
  expect(css).toContain(".kp-reference-dialog[data-reference-study='true'] .kp-reference-dialog-actions button")
  expect(css).toContain('line-height: calc(22.5px * var(--type-scale-body, 1))')
  expect(css).toMatch(/\.kp-reference-dialog::backdrop\s*\{\s*background: rgb\(0 0 0 \/ \.30\);\s*backdrop-filter: none/)
})

it('reads the current mounted dialog role, then retires material on dynamic role or accessibility changes', async () => {
  const { host, root, dispose } = mount()
  const html = document.documentElement
  const attrs = { 'data-mode': 'desktop', 'data-material-style': 'optical', 'data-material-capability': 'backdrop',
    'data-transparency': 'full', 'data-material-accessibility-fallback': 'inactive', 'data-motion': 'refined' }
  const previous = Object.keys(attrs).map(key => [key, html.getAttribute(key)] as const)
  const originalStyle = html.getAttribute('style')
  vi.stubGlobal('CSS', { supports: () => true })
  // HappyDOM is not a CSS layout/compositor. Supply the authored effective
  // role tokens at the computed-style seam; actual mutation observer,
  // resolve policy and native open/close owner still execute.
  const actualStyle = globalThis.getComputedStyle.bind(globalThis)
  vi.stubGlobal('getComputedStyle', (element: Element) => {
    const actual = actualStyle(element)
    if (!element.classList.contains('kp-reference-dialog')) return actual
    return new Proxy(actual, { get(target, key) {
      if (key === 'getPropertyValue') return (name: string) => name.startsWith('--material-dialog-')
        ? html.style.getPropertyValue(name) : target.getPropertyValue(name)
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    } })
  })
  const media = vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {},
  }) as unknown as MediaQueryList)
  try {
    for (const [key, value] of Object.entries(attrs)) html.setAttribute(key, value)
    html.style.setProperty('--material-dialog-tier-effective', 'full')
    html.style.setProperty('--material-dialog-filter-effective', 'saturate(1.24) blur(22px)')
    html.style.setProperty('--material-dialog-opacity-effective', '62%')
    await act(async () => root.render(<PrismReferenceDialog open title="Role" onDismiss={() => {}} onApply={() => {}} />))
    const dialog = host.querySelector('dialog')!
    expect(dialog.dataset.referenceDialogMaterial).toBe('backdrop-fallback')
    expect(dialog.style.getPropertyValue('--kp-dialog-filter')).toBe('blur(10.25px) saturate(1.24)')
    expect(dialog.querySelector('canvas')).toBeNull() // genuine scene was not supplied, never claim optical
    const change = async (action: () => void) => act(async () => { action(); await new Promise(resolve => setTimeout(resolve, 0)) })
    await change(() => html.style.setProperty('--material-dialog-tier-effective', 'lightweight'))
    expect(dialog.dataset.referenceDialogMaterial).toBe('solid-fallback')
    expect(dialog.style.getPropertyValue('--kp-dialog-filter')).toBe('none')
    await change(() => html.style.setProperty('--material-dialog-tier-effective', 'full'))
    expect(dialog.dataset.referenceDialogMaterial).toBe('backdrop-fallback')
    await change(() => html.setAttribute('data-material-accessibility-fallback', 'active'))
    expect(dialog.dataset.referenceDialogMaterial).toBe('solid-fallback')
    expect(dialog.dataset.referenceDialogMotion).toBe('off')
    expect(dialog.querySelector('canvas')).toBeNull()
    expect(dialog.open).toBe(true); expect(media).toHaveBeenCalled()
  } finally {
    dispose()
    for (const [key, value] of previous) { if (value === null) html.removeAttribute(key); else html.setAttribute(key, value) }
    if (originalStyle === null) html.removeAttribute('style'); else html.setAttribute('style', originalStyle)
    vi.unstubAllGlobals()
  }
})
