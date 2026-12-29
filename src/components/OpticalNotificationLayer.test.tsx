// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OpticalNotificationLayer } from './OpticalNotificationLayer'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

describe('first-party OpticalNotificationLayer', () => {
  let host: HTMLDivElement
  let root: Root
  const controller = new AbortController()
  const scene = {
    source: document.createElement('canvas'),
    bounds: { left: 0, top: 0, width: 400, height: 200 },
    revision: 'notice-scene-1',
    signal: controller.signal,
    isCurrent: () => !controller.signal.aborted,
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('keeps the native toast surface when no exact scene is supplied', () => {
    act(() => root.render(<div className="ds-toast"><button>Dismiss</button><OpticalNotificationLayer /></div>))
    expect(host.querySelector('.ds-toast button')?.textContent).toBe('Dismiss')
    expect(host.querySelector('.kp-material-face')).toBeNull()
    expect(host.querySelector('canvas[data-optical-ready]')).toBeNull()
  })

  it('uses the quiet profile only on explicit request', () => {
    act(() => root.render(<div className="ds-toast"><OpticalNotificationLayer optical={{ scene, role: 'notification', profile: 'smoke-panel-dark' }} /></div>))
    const face = host.querySelector<HTMLElement>('.kp-material-face')
    expect(face?.getAttribute('data-prism-surface')).toBe('notification')
    expect(face?.hasAttribute('data-quiet-notice')).toBe(true)
    // A scene prop alone is not a ready receipt or an optical pass.
    expect(host.querySelector('canvas[data-optical-ready]')).toBeNull()
  })

  it('keeps the native Appearance profile for an unstyled scene', () => {
    act(() => root.render(<OpticalNotificationLayer optical={{ scene }} />))
    expect(host.querySelector('.kp-material-face')?.hasAttribute('data-quiet-notice')).toBe(false)
  })

  it('preserves an explicit user-selected notification profile', () => {
    act(() => root.render(<OpticalNotificationLayer optical={{ scene, role: 'notification', profile: 'smoke-dialog-dark' }} />))
    const face = host.querySelector<HTMLElement>('.kp-material-face')
    expect(face?.getAttribute('data-prism-surface')).toBe('notification')
    expect(face?.hasAttribute('data-quiet-notice')).toBe(false)
  })
})
