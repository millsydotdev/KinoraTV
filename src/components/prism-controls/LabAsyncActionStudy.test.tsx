// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { LabAsyncActionStudy } from './LabAsyncActionStudy'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('comparison Start over retires the pending timer and an old elapsed receipt cannot publish over its successor', async () => {
  const previous=window.location.href
  window.history.replaceState(null,'','/prism-controls-lab.html?comparison=action-button')
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']})
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  const action=()=>host.querySelector<HTMLButtonElement>('.kp-action-button')!
  const reset=()=>host.querySelector<HTMLButtonElement>('.kp-action-comparison-reset')!
  const duration=()=>host.querySelector('output[aria-label="Local comparison action duration"]')?.textContent
  const count=()=>host.querySelector('output[aria-label="Actual action request count"]')?.textContent
  const state=()=>action().closest('.kp-action')?.getAttribute('data-action-state')
  const advance=async(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms)})
  try {
    await act(async()=>root.render(<LabAsyncActionStudy/>))
    expect(state()).toBe('ready')
    await act(async()=>action().click())
    expect(state()).toBe('pending');expect(count()).toBe('1')
    await advance(500)
    await act(async()=>reset().click())
    expect(state()).toBe('ready');expect(duration()).toBe('')
    await act(async()=>action().click())
    expect(state()).toBe('pending');expect(count()).toBe('2')
    await advance(900)
    expect(state()).toBe('pending');expect(duration()).toBe('')
    await advance(500)
    expect(state()).toBe('success');expect(Number(duration())).toBe(1400)
    await act(async()=>reset().click())
    expect(state()).toBe('ready');expect(duration()).toBe('')
  } finally {
    await act(async()=>root.unmount())
    host.remove();vi.useRealTimers();window.history.replaceState(null,'',previous)
  }
})

test('stock comparator is a separate local Deploy fixture and does not replace the playback sample', async () => {
  const previous=window.location.href
  window.history.replaceState(null,'','/prism-controls-lab.html?comparison=action-button')
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']})
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  try {
    await act(async()=>root.render(<LabAsyncActionStudy/>))
    const fixture=host.querySelector<HTMLElement>('[data-sample="action-button-stock"][data-comparison-only="true"]')
    expect(fixture?.getAttribute('data-comparison-scenario')).toBe('liquid-glass-action-button-basic-v1')
    expect(fixture?.getAttribute('data-comparison-duration-ms')).toBe('1400')
    expect(fixture?.querySelector('.kp-action-comparison-note')?.textContent).toContain('no service is contacted')
    const action=fixture?.querySelector<HTMLButtonElement>('.kp-action-button')
    expect(action?.textContent).toContain('Deploy to production')
    expect(action?.getAttribute('aria-describedby')).toBe('kp-action-comparison-note')
    expect(action?.querySelector('.kp-action-glyph svg')?.classList.contains('tabler-icon-arrow-left')).toBe(true)
    await act(async()=>action?.click())
    expect(action?.closest('.kp-action')?.getAttribute('data-action-state')).toBe('pending')
    await act(async()=>{await vi.advanceTimersByTimeAsync(1400)})
    expect(action?.closest('.kp-action')?.getAttribute('data-action-state')).toBe('success')
    expect(action?.textContent).toContain('Deployed')
    expect(host.querySelector('output[aria-label="Actual action request count"]')?.textContent).toBe('1')
    expect(host.querySelector('[data-sample="action-button"]')).toBeNull()
  } finally {
    await act(async()=>root.unmount())
    host.remove();vi.useRealTimers();window.history.replaceState(null,'',previous)
  }
})
