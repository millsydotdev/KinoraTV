// @vitest-environment happy-dom
import { act, useLayoutEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GuidedTourHost } from './GuidedTourHost'
import { StoreProvider } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let ownerApi: ReturnType<typeof useProfiles>
function ProfileProbe() { ownerApi = useProfiles(); return null }
function CurrentPath() { return <output>{useLocation().pathname}</output> }
function TourPages({ cinematic = true }: { cinematic?: boolean }) {
  const path = useLocation().pathname
  const [menuOpen, setMenuOpen] = useState(false)
  useLayoutEffect(() => {
    document.querySelectorAll<HTMLElement>('[data-tour], [data-tour] button').forEach((element, index) => {
      const rect = new DOMRect(40 + index * 180, 80, 140, 44)
      Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => [rect] })
      Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => rect })
    })
  })
  return <>
    {path === '/' && <>
      {cinematic && <div data-tour="home-cinematic-guide" />}
      <nav data-tour="home-quick-jump" tabIndex={-1}>Home links</nav>
      <input data-tour="global-search" aria-label="Search Kinora" />
      <button type="button" data-tour="nav-toggle" onClick={() => setMenuOpen((open) => !open)}>Menu</button>
      {menuOpen && <Link to="/live" data-tour="nav-live">Live TV</Link>}
      <Link to="/podcasts" data-tour="nav-podcasts">Podcasts</Link>
      <Link to="/sources" data-tour="nav-sources">Sources</Link>
    </>}
    {path === '/sources' && <Link to="/sources/add" data-tour="source-add">Add Source</Link>}
    {path === '/sources/add' && <div data-tour="source-type"><div className="type-picker"><button type="button" onClick={() => localStorage.setItem('tour-source-type-activated', 'true')}>M3U Playlist</button></div></div>}
    {path === '/settings/appearance' && <><button type="button" data-tour="appearance-product-preset">Classic</button><select aria-label="Spatial environment" data-tour="appearance-environment" /><details><summary data-tour="appearance-fine-tune">Fine tune</summary><div><input type="range" aria-label="Global text scale" data-tour="appearance-text-scale" /><select aria-label="Motion intensity" data-tour="appearance-motion" /></div></details></>}
    {(path === '/live' || path === '/podcasts') && <h1 data-tour="page-heading">{path === '/live' ? 'Live TV' : 'Podcasts'}</h1>}
    {path === '/help' && <Link to="/help" data-tour="nav-help">Help &amp; Learning</Link>}
    {path === '/setup' && <button type="button" data-tour="setup-current-action">Next setup action</button>}
    {path === '/live' && <><input data-tour="live-filter" aria-label="Filter channels" /><button type="button" data-tour="live-channel">Watch sample channel</button></>}
  </>
}
async function settle() { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) }) }
async function click(label: string) {
  const control = [...document.querySelectorAll<HTMLElement>('button,a')].find((item) => item.textContent?.includes(label))
  if (!control) throw new Error(`Missing control ${label}`)
  await act(async () => { control.click() })
  await settle()
}

const originalHitTest = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint')
const geometryFixtureHitTest = (x: number, y: number) =>
  [...document.querySelectorAll<HTMLElement>('[data-tour], [data-tour] button')].filter(element => {
    const rect = element.getBoundingClientRect()
    return rect.left <= x && x < rect.right && rect.top <= y && y < rect.bottom
  })

beforeEach(() => {
  localStorage.clear()
  // happy-dom fixture owns the authored rectangles; actual Chromium
  // reachability and stacking are exercised by tour-measured-179.
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: geometryFixtureHitTest })
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  if (originalHitTest) Object.defineProperty(document, 'elementsFromPoint', originalHitTest)
  else Reflect.deleteProperty(document, 'elementsFromPoint')
})

describe('guided tour', () => {
  async function mountAt(path: string, cinematic = true, withProfiles = false) {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const content = <>
      <Routes><Route path="*" element={<><CurrentPath /><TourPages cinematic={cinematic} /></>} /></Routes>
      <StoreProvider><GuidedTourHost /></StoreProvider>
    </>
    await act(async () => root.render(
      <MemoryRouter initialEntries={[path]}>
        {withProfiles ? <ProfileProvider><ProfileProbe />{content}</ProfileProvider> : content}
      </MemoryRouter>,
    ))
    await settle()
  }

  it('spotlights real click targets, follows their routes, and places a compact callout beside them', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/help')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'getting-started' } })))
    await settle()
    expect(document.body.textContent).toContain('Step 1 of 4')
    expect(document.querySelector('output')?.textContent).toBe('/')
    expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull()
    expect(document.querySelector('.guided-tour-callout')?.getAttribute('data-placement')).not.toBe('bottom')
    expect(document.querySelector('.guided-tour-callout')?.getAttribute('data-interaction')).toBe('navigate')
    expect(document.querySelector<HTMLElement>('.guided-tour-callout')?.style.getPropertyValue('--guided-tour-arrow-offset')).toMatch(/px$/)
    expect(document.querySelector('.guided-tour-callout')?.textContent).toContain('Choose the highlighted control to open the next area')

    await act(async () => document.querySelector<HTMLElement>('[data-tour="nav-sources"]')?.click())
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('/sources')
    expect(document.body.textContent).toContain('Step 2 of 4')

    await act(async () => document.querySelector<HTMLElement>('[data-tour="source-add"]')?.click())
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('/sources/add')
    expect(document.body.textContent).toContain('Step 3 of 4')
    expect(localStorage.getItem('tour-source-type-activated')).toBeNull()
    expect(document.body.textContent).toContain('Skip this step')
    await click('Skip this step')
    expect(localStorage.getItem('tour-source-type-activated')).toBeNull()
    expect(document.querySelector('output')?.textContent).toBe('/settings/appearance')
    expect(document.body.textContent).toContain('Step 4 of 4')
    await click('Finish tour')
    expect(document.querySelector('[role="region"][aria-label="Guided tour"]')).toBeNull()
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toContain('"status":"completed"')

    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'getting-started' } })))
    await settle()
    expect(document.body.textContent).toContain('Step 1 of 4')
    await click('End tour')
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toContain('"status":"dismissed"')
  })

  it('removes a misleading spotlight when the visual viewport hides the target and restores it on reflow without changing progress',async()=>{
    const original=Object.getOwnPropertyDescriptor(window,'visualViewport')
    const visual=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:window.innerWidth,height:window.innerHeight})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:visual})
    try{
      localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed'}))
      await mountAt('/')
      await act(async()=>window.dispatchEvent(new CustomEvent('kinora:start-tour',{detail:{tourId:'getting-started'}})))
      await settle()
      const target=document.querySelector<HTMLElement>('[data-tour="nav-sources"]')!
      expect(target).not.toBeNull()
      const measured=new DOMRect(60,400,140,44)
      Object.defineProperty(target,'getClientRects',{configurable:true,value:()=>[measured]})
      Object.defineProperty(target,'getBoundingClientRect',{configurable:true,value:()=>measured})
      await act(async()=>visual.dispatchEvent(new Event('resize')))
      await settle()
      expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull()
      const before=localStorage.getItem('kinora.guided_tour.v2.default.getting-started')
      await act(async()=>{visual.height=220;visual.dispatchEvent(new Event('resize'))})
      await settle()
      const callout=document.querySelector<HTMLElement>('.guided-tour-callout')!
      expect(callout.getAttribute('data-target-obscured')).toBe('true')
      expect(callout.textContent).toContain('outside the visible area')
      expect(callout.querySelector('.guided-tour-cue')).toBeNull()
      expect(document.querySelector('[data-tour-spotlight]')).toBeNull()
      expect(callout.getAttribute('data-placement')).toBe('center')
      expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toBe(before)
      await act(async()=>{visual.offsetTop=360;visual.height=220;visual.dispatchEvent(new Event('scroll'))})
      await settle()
      expect(callout.hasAttribute('data-target-obscured')).toBe(false)
      expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull()
      expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toBe(before)
    }finally{
      if(original)Object.defineProperty(window,'visualViewport',original)
      else Reflect.deleteProperty(window,'visualViewport')
    }
  })

  it('withdraws a covered target without changing its rectangle, progress or covering control focus', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/settings/appearance')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance' } })))
    await settle()
    const target = document.querySelector<HTMLElement>('[data-tour="appearance-product-preset"]')!
    const rect = target.getBoundingClientRect()
    const before = localStorage.getItem('kinora.guided_tour.v2.default.appearance')
    expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull()
    const covering = document.createElement('button')
    covering.textContent = 'Covering control'
    await act(async () => {
      Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [covering, target] })
      document.body.append(covering)
      covering.focus()
    })
    await vi.waitFor(() => {
      expect(document.querySelector('[data-tour-spotlight]')).toBeNull()
      expect(document.querySelector('.guided-tour-cue')).toBeNull()
      expect(document.querySelector('.guided-tour-callout')?.getAttribute('data-target-obscured')).toBe('true')
    })
    expect(target.getBoundingClientRect()).toEqual(rect)
    expect(document.activeElement).toBe(covering)
    expect(localStorage.getItem('kinora.guided_tour.v2.default.appearance')).toBe(before)
    await act(async () => {
      Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: geometryFixtureHitTest })
      covering.remove()
    })
    await vi.waitFor(() => expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull())
    expect(localStorage.getItem('kinora.guided_tour.v2.default.appearance')).toBe(before)
    expect(document.activeElement).not.toBe(target)
  })

  it('keeps a still-active modal authoritative even with a higher nonmodal sibling and viewport resize', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/settings/appearance')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance' } })))
    await settle()
    const target = document.querySelector<HTMLElement>('[data-tour="appearance-product-preset"]')!
    const before = localStorage.getItem('kinora.guided_tour.v2.default.appearance')
    const modal = document.createElement('section')
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true')
    modal.style.zIndex = '100'
    const modalRect = new DOMRect(5, 5, 30, 30)
    Object.defineProperty(modal, 'getClientRects', { configurable: true, value: () => [modalRect] })
    Object.defineProperty(modal, 'getBoundingClientRect', { configurable: true, value: () => modalRect })
    const focus = document.createElement('button'); modal.append(focus)
    const menu = document.createElement('section')
    menu.setAttribute('role', 'menu'); menu.style.zIndex = '10000'
    await act(async () => { document.body.append(modal, menu); focus.focus() })
    await vi.waitFor(() => expect(document.querySelector('[data-tour-spotlight]')).toBeNull())
    const offscreen = new DOMRect(40, window.innerHeight + 200, 140, 44)
    Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => offscreen })
    const scrollIntoView = vi.fn()
    Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    await act(async () => window.dispatchEvent(new Event('resize')))
    await settle()
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(focus)
    expect(document.querySelector('.guided-tour-cue')).toBeNull()
    expect(localStorage.getItem('kinora.guided_tour.v2.default.appearance')).toBe(before)
    await act(async () => { menu.remove(); modal.remove() })
  })

  it('removes a CSS-hidden target despite unchanged geometry and re-resolves it after style or class restoration',async()=>{
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed'}))
    await mountAt('/')
    await act(async()=>window.dispatchEvent(new CustomEvent('kinora:start-tour',{detail:{tourId:'getting-started'}})))
    await settle()
    const target=document.querySelector<HTMLElement>('[data-tour="nav-sources"]')!
    const fallback=document.querySelector<HTMLElement>('[data-tour="nav-toggle"]')!
    const before=localStorage.getItem('kinora.guided_tour.v2.default.getting-started')
    const rect=target.getBoundingClientRect()
    const anchoredTo=async(element:HTMLElement)=>vi.waitFor(()=>{
      const ring=document.querySelector('[data-tour-spotlight] .guided-tour-ring')
      expect(ring).not.toBeNull()
      expect(Math.abs(Number(ring!.getAttribute('x'))-element.getBoundingClientRect().left)).toBeLessThanOrEqual(10)
    })
    const detached=async()=>vi.waitFor(()=>{
      expect(document.querySelector('[data-tour-spotlight]')).toBeNull()
      expect(document.querySelector('.guided-tour-cue')).toBeNull()
    })
    await anchoredTo(target)
    await act(async()=>{target.style.visibility='hidden'})
    expect(target.getBoundingClientRect()).toEqual(rect)
    // Getting started explicitly permits the navigation-menu fallback.
    // The hidden primary must no longer own the spotlight, but the genuinely
    // visible alternative is still an honest route to Sources.
    await anchoredTo(fallback)
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toBe(before)
    await act(async()=>{fallback.style.visibility='hidden'})
    await detached()
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toBe(before)
    await act(async()=>{target.style.removeProperty('visibility');fallback.style.removeProperty('visibility')})
    await anchoredTo(target)
    const style=document.createElement('style')
    style.textContent='.tour-hidden-test [data-tour="nav-sources"] { visibility:hidden; } .tour-hidden-test [data-tour="nav-toggle"] { visibility:hidden; }'
    document.head.append(style)
    try{
      await act(async()=>{document.documentElement.classList.add('tour-hidden-test')})
      await detached()
      expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toBe(before)
      // Happy DOM caches descendant styles across ancestor class removal; remove
      // the diagnostic stylesheet as well. The hosted Chromium test exercises
      // actual class restoration before removing its fixture.
      await act(async()=>{document.documentElement.classList.remove('tour-hidden-test');style.remove()})
      await anchoredTo(target)
      expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toBe(before)
    }finally{document.documentElement.classList.remove('tour-hidden-test');style.remove()}
  })

  it('presents the quick overview as guidance without a control, and keeps detailed tours anchored', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/')
    const start = (tourId: string) => act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId } })))
    await start('first-run-quick')
    await settle()
    const panel = document.querySelector('.guided-tour-callout')
    expect(panel?.getAttribute('data-placement')).toBe('dock')
    expect(panel?.hasAttribute('data-target-missing')).toBe(false)
    expect(document.querySelector('[data-tour-spotlight]')).toBeNull()
    await click('Next')
    expect(document.querySelector('output')?.textContent).toBe('/help')
    expect(panel?.querySelector('h2')?.textContent).toBe('Find Help and learning')
    await click('Finish tour')
    await start('getting-started')
    await settle()
    expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull()
  })

  it('uses the existing Home target when the route has no cinematic slot', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/', false)
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'first-run' } })))
    await settle()
    const panel = document.querySelector('.guided-tour-callout')
    expect(panel?.getAttribute('data-placement')).not.toBe('cinematic')
    expect(panel?.hasAttribute('data-target-missing')).toBe(false)
    expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull()
    expect(document.activeElement).toBe(document.querySelector('[data-tour="home-quick-jump"]'))
  })

  it('pauses with Escape and resumes at the recorded route and target', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/help')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'getting-started' } })))
    await settle()
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await settle()
    expect(document.querySelector('[role="region"][aria-label="Guided tour"]')).toBeNull()
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toContain('"stepId":"open-sources"')

    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'getting-started' } })))
    await settle()
    expect(document.body.textContent).toContain('Step 1 of 4')
    expect(document.querySelector('output')?.textContent).toBe('/')
  })

  it('keeps Back, Skip, Pause, Resume, and Finish progress ordered and resumable', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/help')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'getting-started' } })))
    await settle()

    const progress = () => document.querySelector('[role="progressbar"][aria-label="Tour progress"]')?.getAttribute('aria-valuenow')
    expect(progress()).toBe('1')
    expect(document.querySelector<HTMLButtonElement>('.guided-tour-actions .btn-ghost')?.disabled).toBe(true)
    await click('Skip this step')
    expect(progress()).toBe('2')
    await click('Back')
    expect(progress()).toBe('1')
    await click('Skip this step')
    await click('Pause tour')
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toContain('"status":"paused"')
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toContain('"stepId":"add-source"')

    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'getting-started' } })))
    await settle()
    expect(progress()).toBe('2')
    expect(document.querySelector('output')?.textContent).toBe('/sources')
    await click('Skip this step')
    expect(progress()).toBe('3')
    await click('Skip this step')
    expect(progress()).toBe('4')
    await click('Finish tour')
    expect(localStorage.getItem('kinora.guided_tour.v2.default.getting-started')).toContain('"status":"completed"')
  })

  it('restores focus for the same admitted profile but refuses a held close frame after an actual profile switch', async () => {
    seedProfileRegistryFixture('profile-peer')
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/help', true, true)
    const opener = document.createElement('button')
    const peerFocus = document.createElement('button')
    document.body.append(opener, peerFocus)
    const start = async () => {
      opener.focus()
      await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance' } })))
      await settle()
      expect(document.querySelector('.guided-tour-callout')).not.toBeNull()
    }
    await start()
    await click('Pause tour')
    await vi.waitFor(() => expect(document.activeElement).toBe(opener))
    await start()
    const pause = [...document.querySelectorAll<HTMLButtonElement>('.guided-tour-callout button')].find(b => b.textContent === 'Pause tour')!
    const frames: FrameRequestCallback[] = []
    const hold = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => {
      frames.push(fn); return 10000 + frames.length
    })
    try {
      await act(async () => pause.click())
      expect(frames.length).toBeGreaterThan(0)
      expect(document.querySelector('.guided-tour-callout')).toBeNull()
    } finally { hold.mockRestore() }
    const oldOwner = ownerApi.getProfileOwnershipSnapshot()!
    await act(async () => {
      ownerApi.switchProfile('profile-peer')
      expect(ownerApi.getProfileOwnershipSnapshot()).toEqual({ profileId: 'profile-peer', epoch: oldOwner.epoch + 1 })
      peerFocus.focus()
    })
    expect(opener.isConnected).toBe(true)
    await act(async () => { frames.forEach(fn => fn(performance.now())) })
    expect(document.activeElement).toBe(peerFocus)
  })

  it('does not restore a connected old opener behind a newly admitted modal after close', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/help')
    const opener = document.createElement('button'); document.body.append(opener); opener.focus()
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance' } })))
    await settle()
    const pause = [...document.querySelectorAll<HTMLButtonElement>('.guided-tour-callout button')].find(b => b.textContent === 'Pause tour')!
    const modal = document.createElement('section'); modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true')
    const rect = new DOMRect(5, 5, 100, 100)
    Object.defineProperty(modal, 'getClientRects', { configurable: true, value: () => [rect] })
    const focus = document.createElement('button'); modal.append(focus)
    await act(async () => { pause.click(); document.body.append(modal); focus.focus() })
    await settle()
    expect(document.querySelector('.guided-tour-callout')).toBeNull()
    expect(opener.isConnected).toBe(true)
    expect(document.activeElement).toBe(focus)
    expect(localStorage.getItem('kinora.guided_tour.v2.default.appearance')).toContain('"status":"paused"')
  })

  it('refuses covered mapped directional focus and activation, then admits the same reachable target after retirement', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/live')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'live-tv' } })))
    await settle()
    await click('Next')
    const target = document.querySelector<HTMLElement>('[data-tour="live-channel"]')!
    const callout = document.querySelector<HTMLElement>('.guided-tour-callout')!
    const controls = [...callout.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const active = controls[0]
    if (!active) throw new Error("Expected the mounted tour action control")
    const targetRect = new DOMRect(420, 80, 80, 44)
    Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => targetRect })
    Object.defineProperty(target, 'getClientRects', { configurable: true, value: () => [targetRect] })
    controls.forEach((control, i) => {
      const rect = new DOMRect(i === 0 ? 80 : 10, 80, 40, 44)
      Object.defineProperty(control, 'getBoundingClientRect', { configurable: true, value: () => rect })
    })
    const scrollTarget = vi.fn()
    Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: scrollTarget })
    const cover = document.createElement('div')
    const key = 'kinora.guided_tour.v2.default.live-tv'
    const before = localStorage.getItem(key)
    await act(async () => {
      document.body.append(cover)
      Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [cover, target] })
      active.focus()
    })
    await vi.waitFor(() => expect(document.querySelector('[data-tour-spotlight]')).toBeNull())
    const right = () => window.dispatchEvent(new CustomEvent('kinora:input-action', {
      detail: { action: 'right', source: 'remote' }, cancelable: true,
    }))
    await act(async () => { right(); target.click() })
    await settle()
    expect(document.activeElement).toBe(active)
    expect(scrollTarget).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBe(before)
    expect(document.querySelector('.guided-tour-callout')).toBe(callout)
    await act(async () => {
      Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: geometryFixtureHitTest })
      cover.remove()
    })
    await vi.waitFor(() => expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull())
    await act(async () => { right() })
    expect(document.activeElement).toBe(target)
    expect(scrollTarget).toHaveBeenCalledOnce()
    await act(async () => target.click())
    await settle()
    expect(document.querySelector('.guided-tour-callout')).toBeNull()
    expect(localStorage.getItem(key)).toContain('"status":"completed"')
  })

  it('ends after the user activates the highlighted channel', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/help')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'live-tv' } })))
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('/live')
    expect(document.querySelector('[data-tour="live-filter"]')).not.toBeNull()
    await click('Next')
    expect(document.querySelector('[data-tour="live-channel"]')).not.toBeNull()
    await act(async () => document.querySelector<HTMLElement>('[data-tour="live-channel"]')?.click())
    await settle()
    expect(document.querySelector('[role="region"][aria-label="Guided tour"]')).toBeNull()
  })

  it('offers a first-run tour through Home, Search, and only selected media areas', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed', path: 'easy', interests: ['tv', 'podcasts'] }))
    await mountAt('/help')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'first-run' } })))
    await settle()
    expect(document.querySelector('[data-tour="home-cinematic-guide"] .guided-tour-callout')?.getAttribute('data-placement')).toBe('cinematic')
    expect(document.querySelector('[data-tour-spotlight]')).toBeNull()
    expect(document.body.textContent).toContain('Step 1 of 7')
    expect(document.querySelector('[data-tour="home-quick-jump"]')).not.toBeNull()

    await click('Next')
    expect(document.querySelector('[data-tour="global-search"]')).not.toBeNull()
    await click('Next')
    expect(document.querySelector('[data-tour="nav-toggle"]')).not.toBeNull()
    await act(async () => document.querySelector<HTMLButtonElement>('[data-tour="nav-toggle"]')?.click())
    await settle()
    expect(document.querySelector('[data-tour="nav-live"]')).not.toBeNull()
    await act(async () => document.querySelector<HTMLElement>('[data-tour="nav-live"]')?.click())
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('/live')
    expect(document.body.textContent).toContain('Step 4 of 7')

    await click('Next')
    await settle()
    await act(async () => document.querySelector<HTMLElement>('[data-tour="nav-podcasts"]')?.click())
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('/podcasts')
    expect(document.body.textContent).toContain('Step 6 of 7')
    await click('Next')
    expect(document.querySelector('output')?.textContent).toBe('/help')
    await click('Finish tour')
  })

  it('opens and highlights a selected checklist step before setup is complete', async () => {
    await mountAt('/')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'setup-step-guide' } })))
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('/setup')
    expect(document.body.textContent).toContain('TV guide')
    expect(document.querySelector('[data-tour-spotlight]')).not.toBeNull()
    await click('Next setup action')
    expect(document.querySelector('[role="region"][aria-label="Guided tour"]')).toBeNull()
  })

  it('walks through real Appearance and accessibility controls without changing them automatically', async () => {
    await mountAt('/help')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance' } })))
    await settle()
    expect(document.querySelector('output')?.textContent).toBe('/settings/appearance')
    expect(document.querySelector('[data-tour="appearance-product-preset"]')).not.toBeNull()
    await click('Next')
    expect(document.querySelector('[data-tour="appearance-environment"]')).not.toBeNull()
    await click('Next')
    expect(document.querySelector('[data-tour="appearance-fine-tune"]')).not.toBeNull()
    await act(async () => document.querySelector<HTMLElement>('[data-tour="appearance-fine-tune"]')?.click())
    await settle()
    expect(document.querySelector('[data-tour="appearance-fine-tune"]')?.parentElement?.hasAttribute('open')).toBe(true)
    await click('Next')
    expect(document.querySelector('[data-tour="appearance-text-scale"]')).not.toBeNull()
    await click('Next')
    expect(document.querySelector('[data-tour="appearance-motion"]')).not.toBeNull()
    await click('Finish tour')
  })

  it('persists a distinct deferred status when choosing Continue later and resumes from that step', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
    await mountAt('/help')
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance' } })))
    await settle()
    await click('Next')
    expect(document.body.textContent).toContain('Step 2 of 5')
    await click('Continue later')

    expect(document.querySelector('[role="region"][aria-label="Guided tour"]')).toBeNull()
    const saved = JSON.parse(localStorage.getItem('kinora.guided_tour.v2.default.appearance') ?? '{}')
    expect(saved).toMatchObject({ status: 'deferred', step: 1, stepId: 'appearance-environment' })

    // Reopening the tour resumes at the deferred step
    await act(async () => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: 'appearance' } })))
    await settle()
    expect(document.body.textContent).toContain('Step 2 of 5')
  })
})
