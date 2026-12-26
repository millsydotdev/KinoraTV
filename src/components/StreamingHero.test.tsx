// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { StreamingHero, type HeroSlideData } from './StreamingComponents'
import { ToastProvider } from './Toast'
import { StoreProvider } from '../state/store'

vi.mock('../lib/useArtwork', () => ({
  useArtwork: () => ({ src: '', candidateSrcs: [] }),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const slides: HeroSlideData[] = Array.from({ length: 6 }, (_, index) => ({
  id: 'authored-' + index, title: 'Authored title ' + (index + 1), kicker: 'FEATURED',
  synopsis: 'Authored fixture', year: 2026, genre: 'Documentary',
  playUrl: '/movies/authored-' + index, detailUrl: '/movies/authored-' + index,
  itemRef: 'movie:authored-' + index, canPlay: false,
}))

it('exposes all six native slide controls and tracks the exact current controlled slide', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const selected = vi.fn()
  function Fixture() {
    const [index, setIndex] = useState(5)
    return <StreamingHero slides={slides} activeIndex={index}
      onSelectIndex={value => { selected(value); setIndex(value) }}
      onPrev={() => setIndex(value => (value - 1 + slides.length) % slides.length)}
      onNext={() => setIndex(value => (value + 1) % slides.length)} />
  }
  try {
    await act(async () => root.render(<MemoryRouter><ToastProvider><StoreProvider><Fixture /></StoreProvider></ToastProvider></MemoryRouter>))
    const group = host.querySelector('[role="group"][aria-label="Featured carousel slides"]')!
    expect(group).not.toBeNull()
    const dots = Array.from(group.querySelectorAll('button'))
    expect(dots).toHaveLength(6)
    expect(host.querySelector('[role="tablist"],[role="tab"]')).toBeNull()
    expect(dots.every(dot => dot.type === 'button' && dot.tabIndex === 0)).toBe(true)
    const current = () => Array.from(group.querySelectorAll('button[aria-current="true"]'))
    expect(current()).toEqual([dots[5]])
    expect(dots[5]!.getAttribute('aria-label')).toBe('Go to slide 6 of 6: Authored title 6')
    expect(host.querySelector('h2')!.textContent).toBe('Authored title 6')
    // Happy DOM can prove native button focus and activation callback, not
    // synthesize trusted browser keyboard activation. The browser operator
    // exercises real Enter and Space on both production browse routes.
    dots[1]!.focus()
    expect(document.activeElement).toBe(dots[1])
    await act(async () => dots[1]!.click())
    expect(current()).toEqual([dots[1]])
    expect(host.querySelector('h2')!.textContent).toBe('Authored title 2')
    expect(selected).toHaveBeenCalledExactlyOnceWith(1)
    await act(async () => dots[5]!.click())
    expect(current()).toEqual([dots[5]])
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next slide"]')!.click())
    expect(current()).toEqual([dots[0]])
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Previous slide"]')!.click())
    expect(current()).toEqual([dots[5]])
    expect(host.querySelector('h2')!.textContent).toBe('Authored title 6')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
