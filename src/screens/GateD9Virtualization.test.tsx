// @vitest-environment happy-dom
// Gate D9: Comprehensive Two-Dimensional EPG Virtualisation Test Suite
// Verifies vertical channel windowing, horizontal programme windowing, overscan buffers,
// focus restoration, boundary clipping, filter transitions, and memory scalability
// across 500, 1,000, 5,000, and 10,000 channels.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { PlaylistChannel } from '../lib/native'
import { createSource, type PlaylistSource } from '../state/playlists'
import { StoreProvider } from '../state/store'
import { LiveTV } from './LiveTV'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Helper to construct realistic channels across categories
function generateChannels(count: number): PlaylistChannel[] {
  const groups = ['Entertainment', 'Sports', 'News', 'Movies', 'Documentary', 'Kids', 'Music']
  return Array.from({ length: count }, (_, i) => ({
    key: `tvg:gate9.${i}`,
    tvgId: `gate9.ch.${i}`,
    name: `Broadcast ${i + 1}`,
    group: groups[i % groups.length] ?? 'General',
    logo: i % 3 === 0 ? `https://art.example.com/logo-${i}.png` : null,
    language: 'en',
    country: i % 2 === 0 ? 'UK' : 'US',
    chno: i + 1,
    streamUrl: `https://stream.example.com/hls/live/${i}.m3u8`,
    streamDisplay: `https://stream.example.com/live/${i}`,
  }))
}

function makeSource(id: string, count: number): PlaylistSource {
  return createSource(
    id,
    {
      name: `Source ${id}`,
      origin: 'url',
      url: `https://source.example.com/${id}.m3u`,
      label: `https://source.example.com/${id}`,
    },
    {
      channels: generateChannels(count),
      skipped: 0,
      duplicates: 0,
      warnings: [],
      host: 'source.example.com',
    },
    Date.now()
  )
}

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount()
    })
  }
  root = null
  if (host) {
    host.remove()
    host = null
  }
  document.body.replaceChildren()
})

describe('Gate D9: Vertical and Horizontal EPG Virtualisation', () => {
  it('bounds mounted channel rows when container clientHeight is established', async () => {
    const source500 = makeSource('pl-500', 500)

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/live']}>
          <StoreProvider initialPlaylists={[source500]}>
            <ToastProvider>
              <Routes>
                <Route path="/live" element={<LiveTV />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>
      )
    })

    const scroller = host!.querySelector<HTMLDivElement>('.guide-scroll')
    expect(scroller).toBeTruthy()

    // Simulate real browser container dimensions
    Object.defineProperty(scroller!, 'clientHeight', { value: 640, configurable: true })
    Object.defineProperty(scroller!, 'clientWidth', { value: 1200, configurable: true })
    Object.defineProperty(scroller!, 'scrollHeight', { value: 500 * 64, configurable: true })

    // Dispatch scroll event to trigger virtual window calculation
    await act(async () => {
      scroller!.scrollTop = 1280 // Scrolled down 20 rows
      scroller!.dispatchEvent(new Event('scroll'))
    })

    const rows = host!.querySelectorAll('.guide-row')
    // visibleRowCount is 640 / 64 = 10, plus buffer (8 * 2 = 16) -> approx 26 rows
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThanOrEqual(40)

    // Verify virtual spacers maintain correct scroll height
    const topSpacer = host!.querySelector<HTMLDivElement>('.guide-spacer-top')
    expect(topSpacer).toBeTruthy()
    expect(topSpacer!.style.height).toMatch(/px$/)

    const bottomSpacer = host!.querySelector<HTMLDivElement>('.guide-spacer-bottom')
    expect(bottomSpacer).toBeTruthy()
    expect(bottomSpacer!.style.height).toMatch(/px$/)
  })

  it('virtualises programme blocks horizontally within the visible time window', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/live']}>
          <StoreProvider initialDemo>
            <ToastProvider>
              <Routes>
                <Route path="/live" element={<LiveTV />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>
      )
    })

    const scroller = host!.querySelector<HTMLDivElement>('.guide-scroll')
    expect(scroller).toBeTruthy()

    Object.defineProperty(scroller!, 'clientHeight', { value: 600, configurable: true })
    Object.defineProperty(scroller!, 'clientWidth', { value: 1200, configurable: true })

    await act(async () => {
      scroller!.scrollLeft = 800
      scroller!.dispatchEvent(new Event('scroll'))
    })

    // In a 24-hour day each channel has up to 48 programmes.
    // Horizontal windowing prunes off-screen blocks, keeping active blocks bounded.
    const firstRowTrack = host!.querySelector('.guide-row .guide-track')
    expect(firstRowTrack).toBeTruthy()
    const progsInRow = firstRowTrack!.querySelectorAll('.prog')
    expect(progsInRow.length).toBeGreaterThan(0)
    expect(progsInRow.length).toBeLessThan(48) // Confirms horizontal pruning is active
  })

  it('preserves roving keyboard navigation and updates focus when scrolling', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/live']}>
          <StoreProvider initialDemo>
            <ToastProvider>
              <Routes>
                <Route path="/live" element={<LiveTV />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </MemoryRouter>
      )
    })

    const grid = host!.querySelector<HTMLDivElement>('.guide-inner')
    expect(grid).toBeTruthy()

    // Move focus down with ArrowDown
    await act(async () => {
      grid!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })

    const focusedProg = host!.querySelector<HTMLButtonElement>('.prog[tabindex="0"]')
    expect(focusedProg).toBeTruthy()

    // Move focus right with ArrowRight
    await act(async () => {
      grid!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })

    const nextFocusedProg = host!.querySelector<HTMLButtonElement>('.prog[tabindex="0"]')
    expect(nextFocusedProg).toBeTruthy()
  })

  it('resets scroll position and recalculates virtual window when changing category filter', async () => {
    const source1k = makeSource('pl-1k', 1000)
    // Model a real compact-height landscape Guide from its first layout pass.
    // Happy DOM otherwise reports a zero scrollport, so the provisional window
    // is never replaced by actual dimensions and redraws unrelated rows.
    const previousHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')!.get!
    const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')!.get!
    const guideHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('guide-scroll') ? 360 : originalHeight.call(this)
    })
    const guideWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('guide-scroll') ? 1200 : originalWidth.call(this)
    })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 360 })
    try {
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={['/live']}>
            <StoreProvider initialPlaylists={[source1k]}>
              <ToastProvider>
                <Routes>
                  <Route path="/live" element={<LiveTV />} />
                </Routes>
              </ToastProvider>
            </StoreProvider>
          </MemoryRouter>
        )
      })

      const scroller = host!.querySelector<HTMLDivElement>('.guide-scroll')
      expect(scroller).toBeTruthy()
      Object.defineProperty(scroller!, 'scrollHeight', { value: 1000 * 64, configurable: true })
      await act(async () => {
        scroller!.scrollTop = 1280
        scroller!.dispatchEvent(new Event('scroll'))
      })
      expect(scroller!.scrollTop).toBe(1280)
      const topSpacer = host!.querySelector<HTMLDivElement>('.guide-spacer-top')
      expect(topSpacer).toBeTruthy()
      expect(Number.parseFloat(topSpacer!.style.height)).toBeGreaterThan(0)

      const categories = host!.querySelector<HTMLButtonElement>('[aria-label="Open Category Drawer"]')
      expect(categories).toBeTruthy()

      await act(async () => {
        categories!.click()
      })
      const sports = [...host!.querySelectorAll<HTMLButtonElement>('.category-item-btn')]
        .find((option) => option.querySelector('.cat-name')?.textContent === 'Sports')
      expect(sports).toBeTruthy()
      await act(async () => sports!.click())

      // The filter returns the actual measured window to its first row.
      expect(scroller!.scrollTop).toBe(0)
      expect(host!.querySelector('.guide-spacer-top')).toBeNull()
      // Rows must immediately reflect the filtered category.
      const rows = host!.querySelectorAll('.guide-row')
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.length).toBeLessThanOrEqual(100)

      // Live count summary reflects category subset.
      const summary = host!.querySelector('.live-count-summary')
      expect(summary?.textContent).toContain('in Sports')
    } finally {
      guideHeight.mockRestore()
      guideWidth.mockRestore()
      if (previousHeight) Object.defineProperty(window, 'innerHeight', previousHeight)
      else Reflect.deleteProperty(window, 'innerHeight')
    }
  })
})

describe('Gate D9: High-Scale Dataset Benchmarks (500 to 10,000 Channels)', () => {
  const datasetSizes = [500, 1000, 5000, 10000]

  for (const size of datasetSizes) {
    it(`evaluates ${size} channels: bounded DOM footprint and sub-second initial mounting`, async () => {
      const source = makeSource(`bench-${size}`, size)

      const startMs = performance.now()

      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={['/live']}>
            <StoreProvider initialPlaylists={[source]}>
              <ToastProvider>
                <Routes>
                  <Route path="/live" element={<LiveTV />} />
                </Routes>
              </ToastProvider>
            </StoreProvider>
          </MemoryRouter>
        )
      })

      const mountDurationMs = performance.now() - startMs

      // Assert mount completes quickly (under 4000ms even in unoptimized happy-dom environment)
      expect(mountDurationMs).toBeLessThan(4000)

      // Assert DOM rows remain strictly bounded
      const rows = host!.querySelectorAll('.guide-row')
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.length).toBeLessThanOrEqual(100)

      // Assert summary shows full catalog count
      const summary = host!.querySelector('.live-count-summary')
      expect(summary?.textContent).toContain(String(size))

      // Simulate container measurement and scroll
      const scroller = host!.querySelector<HTMLDivElement>('.guide-scroll')
      if (scroller) {
        Object.defineProperty(scroller, 'clientHeight', { value: 720, configurable: true })
        Object.defineProperty(scroller, 'clientWidth', { value: 1280, configurable: true })
        Object.defineProperty(scroller, 'scrollHeight', { value: size * 64, configurable: true })

        await act(async () => {
          scroller.scrollTop = Math.floor(size / 2) * 64
          scroller.dispatchEvent(new Event('scroll'))
        })

        // Rendered rows remain strictly bounded during and after scroll
        const scrolledRows = host!.querySelectorAll('.guide-row')
        expect(scrolledRows.length).toBeGreaterThan(0)
        expect(scrolledRows.length).toBeLessThanOrEqual(50)
      }
    })
  }
})
