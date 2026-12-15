// @vitest-environment happy-dom
// Live TV with a large playlist renders a bounded number of rows and cards (D8: 10,000 channels made
// the unbounded guide take seconds per render and per scrolled frame), and still reaches every channel.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { PlaylistChannel } from '../lib/native'
import { createSource } from '../state/playlists'
import { PlaybackProvider } from '../state/playbackContext'
import { StoreProvider } from '../state/store'
import { LiveTV } from './LiveTV'
import { localTimeOnDay } from '../lib/time'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const channel = (i: number): PlaylistChannel => ({
  key: `tvg:ch.${i}`, tvgId: `ch.${i}`, name: `Channel ${i}`, group: i % 2 ? 'Odd' : 'Even', logo: null, language: null, country: null, chno: i + 1,
  streamUrl: `https://cdn.example/${i}.m3u8`, streamDisplay: 'https://cdn.example/…',
})
const big = createSource('pl-big', { name: 'Big', origin: 'url', url: 'https://playlists.example/big.m3u', label: 'https://playlists.example/…' },
  { channels: Array.from({ length: 250 }, (_, i) => channel(i)), skipped: 0, duplicates: 0, warnings: [], host: 'playlists.example' }, Date.now())
const manyGroups = createSource('pl-many', { name: 'Many groups', origin: 'url', url: 'https://playlists.example/many.m3u', label: 'https://playlists.example/…' },
  { channels: Array.from({ length: 32 }, (_, i) => ({ ...channel(i), group: `Group ${i}` })), skipped: 0, duplicates: 0, warnings: [], host: 'playlists.example' }, Date.now())
const unsupportedCatchup = createSource('pl-catchup', { name: 'Catch-up', origin: 'url', url: 'https://playlists.example/catchup.m3u', label: 'https://playlists.example/…' },
  { channels: [{ ...channel(0), group: 'Catch-up', catchupDays: 3 }], skipped: 0, duplicates: 0, warnings: [], host: 'playlists.example' }, Date.now())

let root: Root | null = null
async function mount(path: string, playlists = [big]) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <StoreProvider initialPlaylists={playlists}>
          <PlaybackProvider>
            <ToastProvider><Routes><Route path="/live" element={<LiveTV />} /></Routes></ToastProvider>
          </PlaybackProvider>
        </StoreProvider>
      </MemoryRouter>,
    )
  })
}
const click = (el: Element) => act(async () => { (el as HTMLElement).click() })
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label))
const selectCategory = async (label: string) => {
  await click(document.querySelector('[aria-label="Open Category Drawer"]')!)
  await click([...document.querySelectorAll('.category-item-btn')].find((item) => item.textContent?.includes(label))!)
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('Live TV with a large playlist', () => {
  it('shows an accessible full-day navigator and keeps the guide viewport bounded', async () => {
    const now = new Date(2026, 11, 11, 6, 4).getTime()
    vi.useFakeTimers({ toFake: ['Date'], now })
    await mount('/live')
    expect(document.querySelector('[role="group"][aria-label="Full-day guide navigation"]')).toBeTruthy()
    expect(document.querySelector('[aria-label="Move through the full day"]')).toBeTruthy()
    expect(document.querySelector('.guide-overview-window')).toBeTruthy()
    expect(document.querySelectorAll('.guide-overview-tick')).toHaveLength(5)
    const marker = document.querySelector<HTMLElement>('.guide-overview-current')
    expect(marker?.getAttribute('aria-hidden')).toBe('true')
    expect(Number.parseFloat(marker?.style.left ?? '')).toBeCloseTo((6 * 60 + 4) / (24 * 60) * 100)
    expect(document.querySelector('.guide-current-time-note[role="note"]')?.textContent).toBe('Current time 06:04.')
    expect(document.querySelector('[aria-label="Jump to current time"]')?.textContent).toContain('Now')
    expect(document.querySelector('.guide-scroll')).toBeTruthy()
    expect(document.querySelector('.page-header .tabs')).toBeNull()
  })

  it('moves precisely by keyboard and reaches both actual scroll boundaries', async () => {
    await mount('/live')
    const range = document.querySelector<HTMLInputElement>('[aria-label="Move through the full day"]')!
    const guide = document.querySelector<HTMLDivElement>('.guide-scroll')!
    Object.defineProperty(guide, 'clientWidth', { configurable: true, value: 1200 })
    const max = 6453
    Object.defineProperty(guide, 'scrollWidth', { configurable: true, value: 1200 + max })
    vi.spyOn(guide, 'scrollTo').mockImplementation((...args: unknown[]) => {
      const opts = args[0] as ScrollToOptions | undefined
      if (typeof opts === 'object' && typeof opts.left === 'number') guide.scrollLeft = opts.left
    })
    const key = (value: string) => act(async () => {
      range.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }))
    })
    await act(async () => { (window as any).__kinora_store.setPref('guideStart', 'midnight') })
    await key('Home')
    expect(guide.scrollLeft).toBe(0)
    expect(range.valueAsNumber).toBe(0)
    await key('ArrowRight')
    expect(guide.scrollLeft).toBeGreaterThan(0)
    await key('ArrowLeft')
    expect(guide.scrollLeft).toBe(0)
    await key('End')
    expect(guide.scrollLeft).toBe(max)
  })

  it('aligns local clock ticks to the selected day and hides Now off today', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 29, 12).getTime() })
    await mount('/live')
    const ticks = [...document.querySelectorAll<HTMLElement>('.guide-overview-tick')]
    const start = new Date(2026, 2, 29).setHours(0, 0, 0, 0)
    const end = new Date(2026, 2, 30).setHours(0, 0, 0, 0)
    expect(ticks.map((tick) => Number.parseFloat(tick.style.left))).toEqual([0, 6, 12, 18, 24].map((hour) =>
      ((localTimeOnDay(start, hour) - start) / (end - start)) * 100,
    ))

    await act(async () => (window as any).__kinora_store.setPref('timeFormat', '12h'))
    expect(document.querySelector('.guide-overview-tick')?.textContent?.toLowerCase()).toContain('am')
    await click(document.querySelector('[aria-label="Next day"]')!)
    expect(document.querySelector('.guide-overview-current')).toBeNull()
  })

  it('keeps category shortcuts compact while the searchable drawer retains every group', async () => {
    await mount('/live')
    expect([...document.querySelectorAll('.live-chips button')].map((item) => item.textContent?.trim())).toEqual(['Categories', 'All', 'Favourites'])
    await click(document.querySelector('[aria-label="Open Category Drawer"]')!)
    expect(document.querySelectorAll('.category-item-btn')).toHaveLength(4)
    expect(document.querySelector('.category-drawer-panel')?.textContent).toContain('Odd')
    expect(document.querySelector('.category-drawer-panel')?.textContent).toContain('Even')
  })

  it('shows only the selected category shortcut when a playlist has many groups', async () => {
    await mount('/live?group=Group%2031', [manyGroups])
    expect([...document.querySelectorAll('.live-chips button')].map((item) => item.textContent?.trim())).toEqual(['Categories', 'All', 'Favourites', 'Group 31'])
    await click(document.querySelector('[aria-label="Open Category Drawer"]')!)
    const drawer = document.querySelector('.category-drawer-panel')!
    expect(drawer.querySelectorAll('.category-item-btn').length).toBeGreaterThan(30)
    expect(drawer.textContent).toContain('Group 0')
    expect(drawer.textContent).toContain('Group 31')
  })

  it('keeps date selection available when the optional full-day navigator is hidden', async () => {
    await mount('/live')
    await act(async () => (window as any).__kinora_store.setPref('guideShowOverview', false))
    expect(document.querySelector('[aria-label="Full-day guide navigation"]')).toBeNull()
    expect(document.querySelector('.guide-date-inline [aria-label="Guide day"]')).toBeTruthy()
  })

  it('moves Tomorrow Prime Time to tomorrow without a delayed stale-day jump', async () => {
    await mount('/live')
    await click(button('Time')!)
    await click(button('Tomorrow Prime Time')!)
    expect(document.querySelector('.guide-inner')?.getAttribute('aria-label')).toContain('Tomorrow')
  })

  it('keeps the Time panel closed when Now is used before or after opening it', async () => {
    await mount('/live')
    await click(document.querySelector('[aria-label="Next day"]')!)
    expect(document.querySelector('.guide-inner')?.getAttribute('aria-label')).toContain('Tomorrow')
    await click(document.querySelector('[aria-label="Jump to current time"]')!)
    expect(document.querySelector('.guide-inner')?.getAttribute('aria-label')).not.toContain('Tomorrow')
    expect(document.querySelector('[aria-label="Timeline controls"]')).toBeNull()

    await click(button('Time')!)
    expect(document.querySelector('[aria-label="Timeline controls"]')).toBeTruthy()
    await click(document.querySelector('[aria-label="Jump to current time"]')!)
    expect(document.querySelector('[aria-label="Timeline controls"]')).toBeNull()
  })

  it('restores keyboard focus on Escape and leaves outside pointer focus alone', async () => {
    await mount('/live')
    const trigger = button('Time')!
    await click(trigger)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.querySelector('[aria-label="Timeline controls"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()
    await click(trigger)
    await act(async () => { outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })) })
    expect(document.querySelector('[aria-label="Timeline controls"]')).toBeNull()
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })

  it('scrolls to the relative time and returns focus when the target remains today', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 20, 12).getTime() })
    await mount('/live')
    const scroller = document.querySelector<HTMLElement>('.guide-scroll')!
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 1000 })
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 5000 })
    const scrollTo = vi.fn()
    Object.defineProperty(scroller, 'scrollTo', { configurable: true, value: scrollTo })

    expect(document.querySelector('[aria-label="Guide day"]')?.textContent).toContain('Today')
    scrollTo.mockClear()
    await click(button('Time')!)
    await click(button('In 2 hours')!)

    expect(document.querySelector('[aria-label="Guide day"]')?.textContent).toContain('Today')
    expect(scrollTo.mock.lastCall?.[0].left).toBeGreaterThan(0)
    expect(document.querySelector('[aria-label="Timeline controls"]')).toBeNull()
    expect(document.activeElement).toBe(button('Time'))
  })

  it('does not expose the Catch-up filter for a category with no playable replay route', async () => {
    await mount('/live', [unsupportedCatchup])
    expect([...document.querySelectorAll('.live-chips button')].some((item) => item.textContent?.trim() === 'Catch-up')).toBe(false)
  })

  it('keeps the Guide bounded from its first render and can scroll to the last channel', async () => {
    await mount('/live')
    const grid = document.querySelector('[role="grid"]')!
    const guide = document.querySelector<HTMLDivElement>('.guide-scroll')!
    const renderedRows = () => [...grid.querySelectorAll('.guide-row')]
    expect(guide.clientHeight).toBe(0)
    expect(grid.getAttribute('aria-rowcount')).toBe('251')
    expect(guide.getAttribute('data-virtualized')).toBe('true')
    expect(renderedRows().length).toBeGreaterThan(0)
    expect(renderedRows().length).toBeLessThan(100)
    expect(renderedRows()[0]?.textContent).toContain('Channel 0')
    expect(renderedRows().some((row) => row.id.endsWith('ch.249'))).toBe(false)
    expect(button('more of')).toBeUndefined()

    Object.defineProperties(guide, { clientHeight: { value: 640 }, clientWidth: { value: 1280 } })
    const rowHeight = Number.parseInt(guide.style.getPropertyValue('--row-h'), 10)
    await act(async () => {
      guide.scrollTop = 240 * rowHeight
      guide.dispatchEvent(new Event('scroll'))
    })
    expect(renderedRows().length).toBeLessThan(100)
    expect(renderedRows().some((row) => row.id.endsWith('ch.249'))).toBe(true)
    expect(grid.querySelectorAll('[data-tour="live-channel"]')).toHaveLength(1)
    expect(grid.querySelector('[data-tour="live-channel"]')?.closest('.guide-row')?.id).toMatch(/ch\.240$/)

    await act(async () => {
      guide.scrollTop = 240 * rowHeight + 1
      guide.dispatchEvent(new Event('scroll'))
    })
    expect(grid.querySelector('[data-tour="live-channel"]')?.closest('.guide-row')?.id).toMatch(/ch\.241$/)


    await selectCategory('Odd')
    expect(grid.getAttribute('aria-rowcount')).toBe('126')
    expect(renderedRows().length).toBeLessThan(100)
    expect(renderedRows()[0]?.textContent).toContain('Channel 1')
  })

  it('keeps favourites and recent channel lists correct in a large playlist', async () => {
    await mount('/live')
    const channelId = document.querySelector('.guide-row')?.id.replace('guide-row-', '')
    expect(channelId).toBeTruthy()

    await act(async () => {
      ;(window as any).__kinora_store.toggleFavourite(`channel:${channelId}`)
      ;(window as any).__kinora_store.restoreHistoryItem(`channel:${channelId}`)
    })
    await click([...document.querySelectorAll('.live-chips button')].find((item) => item.textContent?.trim() === 'Favourites')!)
    expect(document.querySelectorAll('.guide-row')).toHaveLength(1)
    expect(document.querySelector('.guide-row')?.textContent).toContain('Channel 0')

    await selectCategory('Recently Watched')
    expect(document.querySelectorAll('.guide-row')).toHaveLength(1)
    expect(document.querySelector('.guide-row')?.textContent).toContain('Channel 0')
  })

  it('channel up and down still reach channels outside the rendered Guide window via the PersistentPlayerDock', async () => {
    await mount('/live?channel=pl-big~tvg_3a_ch.199')
    expect(document.querySelector('[role="grid"]')?.getAttribute('aria-rowcount')).toBe('251')
    expect(document.querySelectorAll('.guide-row').length).toBeLessThan(100)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true })) })
    expect(document.querySelector('.mini-player')).toBeNull()
    expect(document.querySelector('.now-playing')).toBeNull()
    expect(document.querySelector('.pip-dock-container')?.textContent).toContain('Channel 200')
  })

  it('the channels view shows a page of cards with a button for more', async () => {
    await mount('/live?view=channels')
    expect(document.querySelectorAll('article.channel-card')).toHaveLength(120)
    await click(button('Show 120 more of 130 channels')!)
    expect(document.querySelectorAll('article.channel-card')).toHaveLength(240)
  })
})
