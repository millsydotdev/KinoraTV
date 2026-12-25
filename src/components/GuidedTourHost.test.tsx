// @vitest-environment happy-dom
import { act, useLayoutEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GuidedTourHost } from './GuidedTourHost'
import { StoreProvider } from '../state/store'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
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

beforeEach(() => localStorage.clear())
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

describe('guided tour', () => {
  async function mountAt(path: string, cinematic = true) {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="*" element={<><CurrentPath /><TourPages cinematic={cinematic} /></>} /></Routes>
        <StoreProvider><GuidedTourHost /></StoreProvider>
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
