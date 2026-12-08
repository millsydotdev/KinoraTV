// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ToastProvider, useToast, type ToastPush } from '../components/Toast'
import {
  UIStateProvider,
  nextWidgetCorner,
  resolveWidgetLayout,
  snapCornerFromPoint,
  useUIState,
  type UIStateContextValue,
} from './uiState'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('UIStateManager and Floating Widget System', () => {
  let host: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount())
      root = null
    }
    host?.remove()
    host = null
  })

  it('floating corner widgets never reserve page layout height while docked bars do', () => {
    const layout = resolveWidgetLayout(
      {
        'pip-player': {
          id: 'pip-player',
          kind: 'floating',
          visible: true,
          mode: 'docked',
          corner: 'bottom-right',
          reservesLayout: false,
          width: 360,
          height: 202,
        },
      },
      {},
      {},
    )
    expect(layout.bottomBarHeight).toBe(0)
    expect(layout.hasFloatingOverlay).toBe(true)
    expect(layout.pipCorner).toBe('bottom-right')

    const withAudioBar = resolveWidgetLayout(
      {
        'pip-player': {
          id: 'pip-player',
          kind: 'floating',
          visible: true,
          mode: 'docked',
          corner: 'bottom-right',
          reservesLayout: false,
          width: 360,
          height: 202,
        },
        'audio-bar': {
          id: 'audio-bar',
          kind: 'bar',
          visible: true,
          mode: 'docked',
          corner: 'bottom-left',
          reservesLayout: true,
          width: 1200,
          height: 76,
        },
      },
      { 'live-detail-sheet': { id: 'live-detail-sheet', side: 'right', width: 420 } },
      { 'pip-player': 'top-right' },
    )
    expect(withAudioBar.bottomBarHeight).toBe(76)
    expect(withAudioBar.rightDrawerWidth).toBe(420)
    expect(withAudioBar.pipCorner).toBe('top-right')
  })

  it('cycles and snaps widget corners cleanly across all four viewport quadrants', () => {
    expect(nextWidgetCorner('bottom-right')).toBe('bottom-left')
    expect(nextWidgetCorner('bottom-left')).toBe('top-left')
    expect(nextWidgetCorner('top-left')).toBe('top-right')
    expect(nextWidgetCorner('top-right')).toBe('bottom-right')

    expect(snapCornerFromPoint(100, 100, 1440, 900)).toBe('top-left')
    expect(snapCornerFromPoint(1300, 100, 1440, 900)).toBe('top-right')
    expect(snapCornerFromPoint(100, 800, 1440, 900)).toBe('bottom-left')
    expect(snapCornerFromPoint(1300, 800, 1440, 900)).toBe('bottom-right')
  })

  it('persists corner preferences and publishes CSS inset variables for drawers without shifting floating boxes', async () => {
    let api!: UIStateContextValue
    function Harness() {
      api = useUIState()
      return null
    }

    await act(async () => {
      root!.render(
        <UIStateProvider>
          <Harness />
        </UIStateProvider>,
      )
    })

    await act(async () => {
      api.registerWidget({
        id: 'pip-player',
        kind: 'floating',
        visible: true,
        mode: 'docked',
        reservesLayout: false,
        width: 360,
        height: 202,
      })
      api.setDrawerOpen('programme-sheet', true, 'right', 420)
    })

    expect(document.documentElement.style.getPropertyValue('--ui-right-drawer-width')).toBe('420px')
    expect(document.documentElement.style.getPropertyValue('--ui-bottom-bar-height')).toBe('0px')

    await act(async () => {
      api.cycleWidgetCorner('pip-player')
      api.toggleWidgetSize('pip-player')
    })
    expect(api.layout.pipCorner).toBe('bottom-left')
    expect(api.layout.pipSize).toBe('compact')
    const savedPrefs = JSON.parse(localStorage.getItem('kinora.ui.widgets.v1')!)
    expect(savedPrefs.corners['pip-player']).toBe('bottom-left')
    expect(savedPrefs.sizes['pip-player']).toBe('compact')

    await act(async () => {
      api.registerWidget({
        id: 'audio-bar',
        kind: 'bar',
        visible: true,
        mode: 'docked',
        reservesLayout: true,
        width: 1280,
        height: 76,
      })
      api.setActiveModal('command-palette')
    })
    expect(api.activeModal).toBe('command-palette')
    expect(document.documentElement.style.getPropertyValue('--ui-bottom-bar-height')).toBe('76px')
    expect(document.documentElement.style.getPropertyValue('--audio-bar-height')).toBe('76px')

    await act(async () => {
      api.unregisterWidget('audio-bar')
      api.setDrawerOpen('programme-sheet', false)
      api.setActiveModal(null)
    })
    expect(api.activeModal).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--ui-right-drawer-width')).toBe('0px')
    expect(document.documentElement.style.getPropertyValue('--ui-bottom-bar-height')).toBe('0px')
    expect(document.documentElement.style.getPropertyValue('--audio-bar-height')).toBe('0px')
  })

  it('deduplicates identical active toasts and replaces transient channel-switch pills', async () => {
    let pushToast!: ToastPush
    function ToastHarness() {
      pushToast = useToast()
      return null
    }

    await act(async () => {
      root!.render(
        <UIStateProvider>
          <ToastProvider>
            <ToastHarness />
          </ToastProvider>
        </UIStateProvider>,
      )
    })

    await act(async () => {
      pushToast('Switched to 268 Big Channel 267')
      pushToast('Switched to 268 Big Channel 267')
    })
    const identicalPills = document.querySelectorAll('.toast, .ds-toast')
    expect(identicalPills).toHaveLength(1)

    await act(async () => {
      pushToast('Switched to 269 Big Channel 268', { dedupeKey: 'live-channel-switch' })
      pushToast('Switched to 270 Big Channel 269', { dedupeKey: 'live-channel-switch' })
    })
    const switchedText = [...document.querySelectorAll('.toast, .ds-toast')].map((el) => el.textContent)
    expect(switchedText.filter((text) => text?.includes('Switched to 269'))).toHaveLength(0)
    expect(switchedText.filter((text) => text?.includes('Switched to 270'))).toHaveLength(1)
  })
})
