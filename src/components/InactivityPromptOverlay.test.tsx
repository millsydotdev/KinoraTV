// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InactivityPromptOverlay } from './InactivityPromptOverlay'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('InactivityPromptOverlay', () => {
  let root: Root | null = null
  let container: HTMLDivElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount()
      })
      root = null
    }
    document.body.replaceChildren()
  })

  it('renders nothing when open is false', () => {
    act(() => {
      root!.render(
        <InactivityPromptOverlay
          open={false}
          countdownSecs={60}
          onConfirmStillWatching={vi.fn()}
          onStopPlayback={vi.fn()}
        />
      )
    })
    expect(container.firstChild).toBeNull()
  })

  it('renders countdown and messages when open', () => {
    act(() => {
      root!.render(
        <InactivityPromptOverlay
          open={true}
          countdownSecs={45}
          onConfirmStillWatching={vi.fn()}
          onStopPlayback={vi.fn()}
        />
      )
    })

    expect(container.querySelector('[role="dialog"]')).toBeTruthy()
    expect(container.textContent).toContain('Are you still watching?')
    expect(container.textContent).toContain('45s')
    expect(container.textContent).toContain("I'm Still Watching")
  })

  it('triggers onConfirmStillWatching when clicking primary button or pressing Escape', () => {
    const onConfirm = vi.fn()
    act(() => {
      root!.render(
        <InactivityPromptOverlay
          open={true}
          countdownSecs={30}
          onConfirmStillWatching={onConfirm}
          onStopPlayback={vi.fn()}
        />
      )
    })

    const primaryBtn = container.querySelector('.inactivity-btn-primary') as HTMLButtonElement
    expect(primaryBtn).toBeTruthy()
    act(() => {
      primaryBtn.click()
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    })
    expect(onConfirm).toHaveBeenCalledTimes(2)
  })

  it('keeps Stop focused across countdown renders and leaves its activation keys to the button', () => {
    const confirm = vi.fn()
    const stop = vi.fn()
    const render = (seconds: number) => act(() => root!.render(
      <InactivityPromptOverlay open countdownSecs={seconds}
        onConfirmStillWatching={() => confirm()} onStopPlayback={() => stop()} />,
    ))
    render(30)
    const keep = container.querySelector<HTMLButtonElement>('.inactivity-btn-primary')!
    const button = container.querySelector<HTMLButtonElement>('.inactivity-btn-secondary')!
    expect(document.activeElement).toBe(keep)
    button.focus()
    render(29)
    expect(container.textContent).toContain('29s')
    expect(document.activeElement).toBe(button)
    for (const key of ['Enter', ' ']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      act(() => { button.dispatchEvent(event) })
      expect(event.defaultPrevented).toBe(false)
    }
    // Happy DOM does not supply trusted default keyboard clicks.
    act(() => { button.click() })
    expect(stop).toHaveBeenCalledTimes(1)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('triggers onStopPlayback when clicking secondary button', () => {
    const onStop = vi.fn()
    act(() => {
      root!.render(
        <InactivityPromptOverlay
          open={true}
          countdownSecs={30}
          onConfirmStillWatching={vi.fn()}
          onStopPlayback={onStop}
        />
      )
    })

    const secondaryBtn = container.querySelector('.inactivity-btn-secondary') as HTMLButtonElement
    expect(secondaryBtn).toBeTruthy()
    act(() => {
      secondaryBtn.click()
    })
    expect(onStop).toHaveBeenCalledTimes(1)
  })
})

it('owns Tab in both directions and restores focus without moving it on countdown updates', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const confirm = vi.fn()
  const stopPlayback = vi.fn()
  const render = (open: boolean, countdownSecs = 60) => act(async () => {
    root.render(<>
      <button type="button">Previous control</button>
      <InactivityPromptOverlay open={open} countdownSecs={countdownSecs}
        onConfirmStillWatching={confirm} onStopPlayback={stopPlayback} />
    </>)
  })
  const tab = (shiftKey: boolean) => {
    const key = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(true)
  }
  try {
    await render(false)
    const previous = host.querySelector<HTMLButtonElement>('button')!
    previous.focus()
    await render(true)
    const keep = host.querySelector('.inactivity-btn-primary')
    const stop = host.querySelector('.inactivity-btn-secondary')
    expect(document.activeElement).toBe(keep)
    tab(false)
    expect(document.activeElement).toBe(stop)
    tab(false)
    expect(document.activeElement).toBe(keep)
    tab(true)
    expect(document.activeElement).toBe(stop)
    await render(true, 59)
    expect(document.activeElement).toBe(stop)
    await render(false)
    expect(document.activeElement).toBe(previous)
    expect(confirm).not.toHaveBeenCalled()
    expect(stopPlayback).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
