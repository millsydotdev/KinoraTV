// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { StoreProvider } from '../state/store'
import { UIStateProvider } from '../state/uiState'
import { PlaybackProvider, useUniversalPlayback, type UniversalPlaybackContextValue } from '../state/playbackContext'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
it.each([false, true])('announces each keyboard-activated dock corner with UI state %s', async (withUIState) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  let playback: UniversalPlaybackContextValue | undefined
  function Witness() {
    const context = useUniversalPlayback()
    useEffect(() => { playback = context })
    return null
  }
  try {
    const content = <StoreProvider><PlaybackProvider><Witness/></PlaybackProvider></StoreProvider>
    await act(async () => root.render(<MemoryRouter>{withUIState ? <UIStateProvider>{content}</UIStateProvider> : content}</MemoryRouter>))
    await act(async () => { playback!.playStream({ ref: 'local-movie:corner-fixture', streamUrl: 'https://example.invalid/video.webm', title: 'Corner fixture' }) })
    const dock = host.querySelector<HTMLElement>('.pip-dock-container')!
    const move = dock.querySelector<HTMLButtonElement>('button[aria-label="Move player corner"]')!
    move.focus()
    for (const corner of ['bottom-left', 'top-left', 'top-right', 'bottom-right']) {
      await act(async () => { move.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); move.click() })
      expect(dock.dataset.corner).toBe(corner)
      expect(document.activeElement).toBe(move)
      expect(dock.querySelectorAll('[data-testid="dock-corner-status"]')).toHaveLength(1)
      expect(dock.querySelector('[data-testid="dock-corner-status"]')?.textContent).toBe('Player moved to ' + corner.replace('-', ' ') + '.')
    }
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
