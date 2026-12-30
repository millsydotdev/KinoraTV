// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { ComponentsParityLab } from './ComponentsParityLab'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<{ root: Root; host: HTMLElement }> = []
afterEach(() => {
  for (const { root, host } of roots.splice(0)) { act(() => root.unmount()); host.remove() }
  window.history.replaceState(null, '', '/')
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function mountToastFixture() {
  window.history.replaceState(null, '', '/prism-controls-lab.html?study=component-parity&family=toast')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push({ root, host })
  act(() => root.render(<ComponentsParityLab />))
  return host
}

it('routes family=toast to the five-type parity specimen at bottom/end without changing the app default', () => {
  const host = mountToastFixture()
  expect(host.querySelector('main')?.getAttribute('data-family')).toBe('toast')
  expect(host.querySelector('[data-sample="toast-types"]')).not.toBeNull()
  expect(host.querySelector('.ds-toast-stack')?.getAttribute('data-toast-placement')).toBe('bottom-end')
  expect([...host.querySelectorAll('button')].map(button => button.textContent?.trim())).toEqual([
    'Success', 'Info', 'Warning', 'Error', 'Promise',
  ])
  const css = readFileSync('src/components/Notifications.css', 'utf8')
  expect(css).toContain(".ds-toast-stack[data-toast-placement='bottom-end']")
  expect(css).toContain(".ds-toast-stack[data-toast-placement='top-end']")
  expect(css).toContain('position: fixed')
})

it('settles promises deterministically and offers a working retry after rejection', async () => {
  vi.useFakeTimers()
  const host = mountToastFixture()
  const state = () => host.querySelector<HTMLOutputElement>('[aria-label="Upload state"]')?.dataset.toastUploadState
  const promiseButton = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Promise')!
  const activeToasts = () => [...host.querySelectorAll<HTMLElement>('.ds-toast')]

  act(() => promiseButton.click())
  expect(state()).toBe('pending')
  expect(host.querySelector('.ds-toast-stack')?.textContent).toContain('Uploading photos…')
  const lifecycleToast = activeToasts()[0]
  expect(lifecycleToast).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(state()).toBe('success')
  expect(host.querySelector('.ds-toast-stack')?.textContent).toContain('Photos uploaded')
  expect(activeToasts()[0]).toBe(lifecycleToast)

  act(() => promiseButton.click())
  expect(state()).toBe('pending')
  const retryToast = activeToasts()[1]!
  expect(retryToast).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(state()).toBe('error')
  expect(host.querySelector('.ds-toast-stack')?.textContent).toContain('Upload failed')
  expect(activeToasts()[0]).toBe(lifecycleToast)
  expect(activeToasts()[1]).toBe(retryToast)
  const retry = [...retryToast.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Retry')
  expect(retry).toBeTruthy()
  act(() => retry!.click())
  expect(state()).toBe('pending')
  expect(activeToasts()[1]).toBe(retryToast)
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(state()).toBe('success')
  expect(host.querySelector('.ds-toast-stack')?.textContent).toContain('Photos uploaded')
  expect(activeToasts()[0]).toBe(lifecycleToast)
  expect(activeToasts()[1]).toBe(retryToast)
})

it('keeps rapid Promise invocations independent and cancels pending uploads on unmount', async () => {
  vi.useFakeTimers()
  const host = mountToastFixture()
  const state = () => host.querySelector<HTMLOutputElement>('[aria-label="Upload state"]')?.dataset.toastUploadState
  const promiseButton = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Promise')!
  act(() => { promiseButton.click(); promiseButton.click() })
  const toasts = [...host.querySelectorAll<HTMLElement>('.ds-toast')]
  expect(toasts).toHaveLength(2)
  const firstToast = toasts[0]!
  const secondToast = toasts[1]!
  expect(firstToast).not.toBe(secondToast)
  expect(state()).toBe('pending')
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(firstToast.textContent).toContain('Photos uploaded')
  expect(secondToast.textContent).toContain('Upload failed')
  const retry = [...secondToast.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Retry')!
  act(() => retry.click())
  expect(state()).toBe('pending')
  expect(host.querySelectorAll('.ds-toast')[1]).toBe(secondToast)
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(firstToast.textContent).toContain('Photos uploaded')
  expect(secondToast.textContent).toContain('Photos uploaded')

  act(() => promiseButton.click())
  const pending = [...host.querySelectorAll('.ds-toast')].at(-1)
  expect(pending?.textContent).toContain('Uploading photos…')
  const entry = roots.pop()!
  act(() => entry.root.unmount())
  entry.host.remove()
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(vi.getTimerCount()).toBe(0)
})
