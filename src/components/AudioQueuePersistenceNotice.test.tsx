// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioQueuePersistenceNotice } from './AudioQueuePersistenceNotice'
import type { AudioQueueSaveStatus } from '../state/mediaLibrary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Audio queue persistence notice focus ownership', () => {
  let host: HTMLDivElement
  let root: Root
  const onRetry = vi.fn()
  const render = async (status: AudioQueueSaveStatus) => {
    await act(async () => root.render(<div>
      <button type="button" data-other>Other control</button>
      <AudioQueuePersistenceNotice status={status} onRetry={onRetry} />
    </div>))
  }
  const action = () => host.querySelector<HTMLButtonElement>('.audio-queue-persistence button')!
  const notice = () => host.querySelector<HTMLSpanElement>('.audio-queue-persistence [role=status]')!
  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    onRetry.mockClear()
  })
  afterEach(async () => { await act(async () => root.unmount()); host.remove() })

  it.each([
    ['retired-legacy', 'retired-legacy-reviewed'],
    ['unconfirmed', 'saving'],
    ['unavailable', 'saved'],
  ] as const)('retains focus inside the notice when %s advances to %s', async (before, after) => {
    await render(before)
    action().focus()
    expect(document.activeElement).toBe(action())
    const initialTarget = [action().style.minHeight, action().style.minWidth]
    await render(after)
    expect(action()).toBeNull()
    expect(document.activeElement).toBe(notice())
    expect(notice().tabIndex).toBe(-1)
    expect(initialTarget).toEqual(['52px','52px'])
  })

  it('does not steal focus when the user moves elsewhere before persistence returns', async () => {
    await render('unconfirmed')
    action().focus()
    const other = host.querySelector<HTMLButtonElement>('[data-other]')!
    other.focus()
    await render('saved')
    expect(document.activeElement).toBe(other)
  })

  it('keeps an existing recovery action focused when the outcome still supports recovery', async () => {
    await render('unconfirmed')
    const before = action()
    before.focus()
    await render('conflict')
    expect(action()).toBe(before)
    expect(document.activeElement).toBe(before)
    expect(action().textContent).toBe('Reload saved audio queue')
  })
})
