// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { PrismButton, PrismCard } from './PrismControls'
import { PrismSettingSwitch } from './PrismSettingSwitch'
import { LabParitySwitchLens } from './LabParitySwitchLens'
import { parityRouteIdentity, readPrismSceneRole, resolvePrismSceneEdgeFamily, usePrismSceneRole } from './PrismSceneDecoration'
import type { PrismOpticalScene } from './PrismOpticalSurface'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Vitest's HappyDOM CSS transform can return an empty raw import. Read the
// actual checked-in stylesheet from the ordinary project-root test cwd.
const css = readFileSync(resolve(process.cwd(), 'src/components/prism-controls/prism-controls.css'), 'utf8')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const rootElement = document.documentElement
const originalStyle = rootElement.getAttribute('style')
const originalAttributes = new Map(Array.from(rootElement.attributes, attr => [attr.name, attr.value]))
const roleTokens = () => {
  Object.assign(rootElement.dataset, { materialStyle: 'optical', materialCapability: 'backdrop',
    materialAccessibilityFallback: 'inactive', transparency: 'full', motion: 'standard', mode: 'desktop' })
  rootElement.style.setProperty('--material-content-tier-effective', 'full')
  rootElement.style.setProperty('--material-content-filter-effective', 'blur(8px)')
  rootElement.style.setProperty('--material-content-opacity-effective', '62%')
  rootElement.style.setProperty('--material-content-blur-effective', '8px')
}
afterEach(() => {
  for (const attr of Array.from(rootElement.attributes)) if (!originalAttributes.has(attr.name)) rootElement.removeAttribute(attr.name)
  for (const [name, value] of originalAttributes) rootElement.setAttribute(name, value)
  if (originalStyle == null) rootElement.removeAttribute('style')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('admits only the actual effective role, not requested full glass or accessibility fallback', () => {
  roleTokens()
  expect(readPrismSceneRole(rootElement, 'content')).toEqual({ opacity: 62, blur: 8 })
  expect(readPrismSceneRole(rootElement, 'playbackControls')).toBeNull()
  for (const [name, value] of [['motion','reduce'],['mode','tv'],['materialAccessibilityFallback','active'],['transparency','reduced'],['materialCapability','unsupported']] as const) {
    const old = rootElement.dataset[name]
    rootElement.dataset[name] = value
    expect(readPrismSceneRole(rootElement,'content')).toBeNull()
    if (old === undefined) delete rootElement.dataset[name]
    else rootElement.dataset[name] = old
  }
  rootElement.style.setProperty('--material-content-filter-effective','none')
  expect(readPrismSceneRole(rootElement,'content')).toBeNull()
})

it('keeps explicit semantic Card/Button edge families and validates caller overrides', () => {
  expect(resolvePrismSceneEdgeFamily({scene:null},'button')).toBe('button')
  expect(resolvePrismSceneEdgeFamily({scene:null},'card')).toBe('card')
  expect(resolvePrismSceneEdgeFamily({scene:null,edgeFamily:'panel'},'button')).toBe('panel')
  expect(resolvePrismSceneEdgeFamily({scene:null,edgeFamily:'unknown' as never},'card')).toBe('card')
})

/** Browser API fixture only: actual consumer, actual optical renderer and
 * actual pixel math execute. The framebuffer below supports real read-after-
 * write receipts without claiming happy-dom is a compositor/browser capture. */
it('mounts the genuine face below native content, invalidates a retired lease, and restores role fallback', async () => {
  roleTokens()
  const parent = document.createElement('div')
  const source = document.createElement('canvas')
  source.width = 480; source.height = 340
  source.style.width = '480px'; source.style.height = '340px'
  parent.append(source)
  const host = document.createElement('div'); parent.append(host); document.body.append(parent)
  const root = createRoot(host)
  const controller = new AbortController()
  const bounds = new DOMRect(0,0,480,340)
  const face = new DOMRect(196,146,88,48)
  const rect = vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    return this === source ? bounds : this.classList.contains('kp-scene-optical-canvas') ? face : bounds
  })
  const originalComputed = window.getComputedStyle.bind(window)
  vi.stubGlobal('getComputedStyle', (element: Element) => {
    const style = originalComputed(element)
    if (!element.classList.contains('kp-scene-optical-canvas')) return style
    return new Proxy(style, { get(target, key) {
      if (key === 'width') return '88px'
      if (key === 'height') return '48px'
      const value = Reflect.get(target,key,target)
      return typeof value === 'function' ? value.bind(target) : value
    } })
  })
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }))
  const observations: Array<() => void> = []
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      observations.push(() => this.callback([{
        target, time: performance.now(), isIntersecting: true, intersectionRatio: 1, boundingClientRect: face, intersectionRect: face,
      } as IntersectionObserverEntry], this as unknown as IntersectionObserver))
    }
    disconnect() {}
  })
  let nextFrame = 0
  const frames = new Map<number, FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame',(callback: FrameRequestCallback) => { const id = ++nextFrame; frames.set(id, callback); return id })
  vi.stubGlobal('cancelAnimationFrame',(id: number) => { frames.delete(id) })
  const pixels = (width: number,height: number) => ({ width,height,data: new Uint8ClampedArray(width*height*4) }) as ImageData
  const contextMap = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>()
  const putImageData = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    let context = contextMap.get(this)
    if (!context) {
      let backing: ImageData | null = null
      const element = this
      context = {
        clearRect() { backing = null },
        drawImage(received: CanvasImageSource) {
          expect(received).toBe(source)
          backing = pixels(element.width,element.height)
          for (let i=0;i<backing.data.length;i+=4) backing.data.set([37,40,46,255],i)
        },
        createImageData: pixels,
        putImageData(frame: ImageData) { putImageData(); backing = frame },
        getImageData(x:number,y:number,w:number,h:number) {
          const result = pixels(w,h)
          if (backing) for(let row=0;row<h;row++) for(let col=0;col<w;col++) {
            const i=((y+row)*backing.width+x+col)*4
            result.data.set(backing.data.subarray(i,i+4),(row*w+col)*4)
          }
          return result
        },
      } as unknown as CanvasRenderingContext2D
      contextMap.set(this,context)
    }
    return context
  })
  const scene: PrismOpticalScene = { source,bounds,revision:1,signal:controller.signal,isCurrent:()=>!controller.signal.aborted }
  const activate = vi.fn()
  try {
    await act(async () => root.render(<PrismButton size="large" optical={{scene}} onClick={activate}>Open</PrismButton>))
    const button = host.querySelector('button')!
    expect(button.tagName).toBe('BUTTON')
    expect(button.textContent).toBe('Open')
    expect(button.querySelector(':scope > .kp-scene-button-face-layout > .kp-scene-face')?.getAttribute('aria-hidden')).toBe('true')
    const optical = button.querySelector<HTMLCanvasElement>('.kp-scene-optical-canvas')!
    expect(optical).not.toBeNull()
    expect(optical.dataset.opticalEdgeFamily).toBe('button')
    expect(optical.hasAttribute('data-optical-ready')).toBe(false)
    await act(async () => {
      observations.forEach(observe=>observe())
      for (const [id, run] of [...frames]) { frames.delete(id); run(0) }
    })
    expect(putImageData).toHaveBeenCalled()
    expect(optical.hasAttribute('data-optical-ready')).toBe(true)
    expect(optical.style.visibility).toBe('visible')
    act(()=>button.click())
    expect(activate).toHaveBeenCalledOnce()
    controller.abort()
    expect(optical.hasAttribute('data-optical-ready')).toBe(false)
    expect(optical.style.visibility).toBe('hidden')
    await act(async()=>{rootElement.dataset.transparency = 'reduced'; await new Promise(resolve=>setTimeout(resolve,0))})
    expect(button.querySelector('canvas')).toBeNull()
    expect(button.querySelector('.kp-scene-face')).not.toBeNull()
    await act(async()=>root.render(<PrismCard padding="large" optical={{scene:null}}><strong>Playback</strong></PrismCard>))
    const card=host.querySelector('.ds-card')!
    expect(card.getAttribute('role')).toBeNull()
    expect(card.querySelector(':scope > .kp-scene-face')).not.toBeNull()
    expect(card.querySelector(':scope > .ds-card-body')?.textContent).toBe('Playback')
    expect(card.querySelector('canvas')).toBeNull()
    // Exact source cascade contract; real CSS geometry/visual pixels are a
    // separately required Chromium benchmark, not happy-dom layout evidence.
    expect(css).toContain('overflow: visible;')
    expect(css).toContain('.kp-scene-card.ds-card > .ds-card-body { overflow: visible; }')
    expect(css).toContain('flex-direction: column;\n  justify-content: space-between;\n  min-height: 0;')
    expect(css).toContain('box-shadow: var(--kp-scene-exterior-shadow) !important')
    expect(css).toContain('min-block-size: 44px; min-inline-size: 44px')
    expect(css).toContain('inline-size: max-content')
    expect(css).toContain('.kp-scene-button.ds-btn:active:not(:disabled) { transform: none; }')
    expect(css).toContain('[data-optical-ready]')
    expect(rect).toHaveBeenCalled()
  } finally {
    await act(async()=>root.unmount()); parent.remove()
  }
})

it('routes actual PrismButton and PrismCard scenes through semantic edge families and validated overrides',async()=>{
  roleTokens()
  vi.stubGlobal('matchMedia',(media:string)=>({media,matches:false,addEventListener(){},removeEventListener(){}}))
  const host=document.createElement('div'),source=document.createElement('canvas'),controller=new AbortController()
  document.body.append(host)
  const scene:PrismOpticalScene={source,bounds:{left:0,top:0,width:200,height:100},revision:1,signal:controller.signal,isCurrent:()=>!controller.signal.aborted}
  const root=createRoot(host)
  try{
    await act(async()=>root.render(<PrismButton optical={{scene}}>Open</PrismButton>))
    expect(host.querySelector<HTMLCanvasElement>('.kp-scene-optical-canvas')?.dataset.opticalEdgeFamily).toBe('button')
    await act(async()=>root.render(<PrismCard optical={{scene}}><strong>Card</strong></PrismCard>))
    expect(host.querySelector<HTMLCanvasElement>('.kp-scene-optical-canvas')?.dataset.opticalEdgeFamily).toBe('card')
    await act(async()=>root.render(<PrismCard optical={{scene,edgeFamily:'panel'}}><strong>Custom edge role</strong></PrismCard>))
    expect(host.querySelector<HTMLCanvasElement>('.kp-scene-optical-canvas')?.dataset.opticalEdgeFamily).toBe('panel')
  }finally{await act(async()=>root.unmount());controller.abort();host.remove()}
})

it('requires the actual Lab document/root, exact ancestor marker and current route after real History API writes', async () => {
  roleTokens()
  vi.stubGlobal('matchMedia', (media:string) => ({ media,matches:media.includes('pointer: coarse'),addEventListener(){},removeEventListener(){} }))
  const originalUrl=window.location.href
  const originalPush=window.history.pushState, originalReplace=window.history.replaceState
  const source=document.createElement('canvas');document.body.append(source)
  const labRoot=document.createElement('div');labRoot.id='controls-lab';document.body.append(labRoot)
  const sibling=document.createElement('main')
  sibling.dataset.cardParityBenchmark='';sibling.dataset.parityFamily='button';labRoot.append(sibling)
  const controller=new AbortController()
  const scene:PrismOpticalScene={source,bounds:{left:0,top:0,width:480,height:340},revision:1,signal:controller.signal,isCurrent:()=>!controller.signal.aborted}
  const host=document.createElement('main');labRoot.append(host)
  const root=createRoot(host)
  const render=(benchmarkCoarse:boolean)=>act(()=>root.render(<PrismButton size="small" optical={{scene,benchmarkCoarse}}>I</PrismButton>))
  const flush=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,0))})
  const valid='/prism-controls-lab.html?study=component-parity&family=button&coarse-optics=1'
  const wrong='/prism-controls-lab.html?study=component-parity&family=card&coarse-optics=1'
  const otherPage='/another-dev-page.html?study=component-parity&family=button&coarse-optics=1'
  try {
    window.history.replaceState(null,'',otherPage)
    host.dataset.cardParityBenchmark='';host.dataset.parityFamily='button';host.dataset.parityRoute=parityRouteIdentity()
    render(true)
    expect(host.querySelector('canvas')).toBeNull()
    expect(window.history.pushState).toBe(originalPush)
    expect(window.history.replaceState).toBe(originalReplace) // wrong DEV document cannot subscribe
    delete host.dataset.cardParityBenchmark
    window.history.replaceState(null,'',valid)
    sibling.dataset.parityRoute=parityRouteIdentity()
    render(false);render(true)
    expect(host.querySelector('canvas')).toBeNull() // sibling must not authorize this component
    const verifiedRoute=parityRouteIdentity()
    window.history.replaceState(null,'',wrong)
    host.dataset.cardParityBenchmark='';host.dataset.parityFamily='button';host.dataset.parityRoute=verifiedRoute
    await flush()
    expect(host.querySelector('canvas')).toBeNull()
    act(()=>window.history.replaceState(null,'',valid))
    expect(host.querySelector('canvas')).not.toBeNull()
    const native=host.querySelector('button')!
    expect(native.querySelector(':scope > .kp-scene-button-face-layout')?.textContent).toBe('I')
    expect(host.querySelectorAll('button')).toHaveLength(1)
    // Actual methods, no manual popstate. Both must immediately retire the old layer.
    act(()=>window.history.pushState(null,'',otherPage))
    expect(host.querySelector('canvas')).toBeNull()
    act(()=>window.history.replaceState(null,'',valid))
    expect(host.querySelector('canvas')).not.toBeNull()
    act(()=>window.history.replaceState(null,'',wrong))
    expect(host.querySelector('canvas')).toBeNull()
    act(()=>window.history.replaceState(null,'',valid))
    expect(host.querySelector('canvas')).not.toBeNull()
    delete host.dataset.cardParityBenchmark
    await flush()
    expect(host.querySelector('canvas')).toBeNull()
    expect(native.textContent).toBe('I')
    host.dataset.cardParityBenchmark=''
    await flush()
    expect(host.querySelector('canvas')).not.toBeNull()
    await act(async()=>{rootElement.dataset.materialAccessibilityFallback='active';await new Promise(resolve=>setTimeout(resolve,0))})
    expect(host.querySelector('canvas')).toBeNull()
    expect(native.textContent).toBe('I')
  }finally {
    controller.abort();act(()=>root.unmount());labRoot.remove();source.remove()
    expect(window.history.pushState).toBe(originalPush)
    expect(window.history.replaceState).toBe(originalReplace)
    window.history.replaceState(null,'',originalUrl)
  }
})

it('retires the exact committed role lease even when native policy has an ABA mutation', async () => {
  roleTokens()
  vi.stubGlobal('matchMedia', (media:string) => ({ media,matches:false,addEventListener(){},removeEventListener(){} }))
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  const receipts: Array<NonNullable<ReturnType<typeof usePrismSceneRole>>> = []
  function Probe(){
    const role=usePrismSceneRole('content')
    if(role) receipts.push(role)
    return null
  }
  try {
    act(()=>root.render(<Probe/>))
    const first=receipts.at(-1)!
    expect(first.isCurrent()).toBe(true)
    await act(async()=>{
      rootElement.dataset.transparency='reduced'
      rootElement.dataset.transparency='full'
      await new Promise(resolve=>setTimeout(resolve,0))
    })
    const second=receipts.at(-1)!
    expect(first.signal.aborted).toBe(true)
    expect(first.isCurrent()).toBe(false)
    expect(second.signal).not.toBe(first.signal)
    expect(second.isCurrent()).toBe(true)
    await act(async()=>{
      rootElement.style.setProperty('--material-content-filter-effective','none')
      rootElement.style.setProperty('--material-content-filter-effective','blur(8px)')
      await new Promise(resolve=>setTimeout(resolve,0))
    })
    expect(second.signal.aborted).toBe(true)
    expect(receipts.at(-1)?.isCurrent()).toBe(true)
  }finally{act(()=>root.unmount());host.remove()}
})

it('equal-value role ABA disposes the actual Switch lens instance without replacing its native control', async () => {
  roleTokens()
  for(const property of ['tier','filter','opacity','blur']) {
    rootElement.style.setProperty(`--material-playbackControls-${property}-effective`,rootElement.style.getPropertyValue(`--material-content-${property}-effective`))
  }
  vi.stubGlobal('matchMedia', (media:string) => ({ media,matches:false,addEventListener(){},removeEventListener(){} }))
  const originalUrl=window.location.href
  window.history.replaceState(null,'','/prism-controls-lab.html?study=component-parity&family=switch')
  const labRoot=document.createElement('div');labRoot.id='controls-lab';document.body.append(labRoot)
  const host=document.createElement('main');host.dataset.cardParityBenchmark='';host.dataset.parityFamily='switch';host.dataset.parityRoute=parityRouteIdentity();labRoot.append(host)
  const root=createRoot(host)
  const actions=vi.fn()
  const receipts:Array<NonNullable<ReturnType<typeof usePrismSceneRole>>>=[]
  function Probe(){
    const role=usePrismSceneRole('playbackControls',true,false,host,'switch',true)
    if(role) receipts.push(role)
    return <PrismSettingSwitch label="Subtitles" checked onCheckedChange={actions}
      renderLens={role?state=><LabParitySwitchLens role={role} state={state}/>:undefined}/>
  }
  try {
    act(()=>root.render(<Probe/>))
    const native=host.querySelector<HTMLButtonElement>('button[role=switch]')!
    const first=host.querySelector<HTMLCanvasElement>('.kp-setting-switch-optical-canvas')!
    const firstRole=receipts.at(-1)!
    expect(first?.isConnected).toBe(true)
    expect(native.getAttribute('aria-checked')).toBe('true')
    await act(async()=>{
      rootElement.dataset.transparency='reduced';rootElement.dataset.transparency='full'
      await new Promise(resolve=>setTimeout(resolve,0))
    })
    const second=host.querySelector<HTMLCanvasElement>('.kp-setting-switch-optical-canvas')!
    const secondRole=receipts.at(-1)!
    expect(firstRole.signal.aborted).toBe(true)
    expect(secondRole.revision).not.toBe(firstRole.revision)
    expect(secondRole.opacity).toBe(firstRole.opacity)
    expect(secondRole.blur).toBe(firstRole.blur)
    expect(first.isConnected).toBe(false)
    expect(second?.isConnected).toBe(true)
    expect(second).not.toBe(first)
    expect(host.querySelector('button[role=switch]')).toBe(native)
    expect(native.getAttribute('aria-checked')).toBe('true')
    expect(actions).not.toHaveBeenCalled()
    // HappyDOM is layoutless; never fabricate optical readiness.
    expect(host.querySelector('[data-glass-ready]')).toBeNull()
    await act(async()=>{
      rootElement.style.setProperty('--material-playbackControls-filter-effective','none')
      rootElement.style.setProperty('--material-playbackControls-filter-effective','blur(8px)')
      await new Promise(resolve=>setTimeout(resolve,0))
    })
    expect(secondRole.signal.aborted).toBe(true)
    expect(second.isConnected).toBe(false)
    expect(host.querySelector('.kp-setting-switch-optical-canvas')).not.toBe(second)
    expect(host.querySelector('button[role=switch]')).toBe(native)
  }finally{act(()=>root.unmount());labRoot.remove();window.history.replaceState(null,'',originalUrl)}
})

it('keeps a single labelled Dialog trigger usable before a scene exists and after the modal is removed', async () => {
  const {PrismDialogTrigger} = await import('./PrismDialogTrigger')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const launch = vi.fn()
  const render = async (disabled: boolean) => act(async () => {
    root.render(<PrismDialogTrigger leading={<svg />} disabled={disabled} onClick={launch}>Rename</PrismDialogTrigger>)
  })
  try {
    await render(false)
    const button = host.querySelector('button')!
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.type).toBe('button')
    expect(button.textContent).toBe('Rename')
    expect(button.querySelector('svg')?.parentElement?.getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('[data-optical-ready]')).toBeNull()
    button.focus()
    button.click()
    await render(true)
    button.click()
    expect(launch).toHaveBeenCalledOnce()
    await render(false)
    expect(host.querySelector('button')).toBe(button)
    expect(host.querySelectorAll('button')).toHaveLength(1)
  } finally { await act(async () => root.unmount()); host.remove() }
})

it('allows coarse Dialog trigger optics only on the marked exact Dialog Lab route', async () => {
  roleTokens()
  const density = Object.assign(new EventTarget(), {matches:false})
  vi.stubGlobal('matchMedia',(media:string)=>media.includes('resolution') ? density :
    {media,matches:media.includes('pointer: coarse'),addEventListener(){},removeEventListener(){}})
  const {PrismDialogTrigger}=await import('./PrismDialogTrigger')
  const originalUrl=window.location.href
  const host=document.createElement('div'),lab=document.createElement('div'),marker=document.createElement('div'),source=document.createElement('canvas')
  lab.id='controls-lab';marker.append(source,host);lab.append(marker);document.body.append(lab)
  const controller=new AbortController()
  const scene:PrismOpticalScene={source,bounds:{left:0,top:0,width:480,height:340},revision:1,signal:controller.signal,isCurrent:()=>!controller.signal.aborted}
  const root=createRoot(host)
  try {
    window.history.replaceState(null,'','/prism-controls-lab.html?study=component-parity&family=dialog')
    marker.dataset.cardParityBenchmark='';marker.dataset.parityFamily='dialog';marker.dataset.parityRoute=parityRouteIdentity()
    await act(async()=>root.render(<PrismDialogTrigger scene={scene}>Open dialog</PrismDialogTrigger>))
    expect(host.querySelector('button')).not.toBeNull()
    expect(host.querySelector('.kp-scene-optical-canvas')).toBeNull()
    window.history.replaceState(null,'','/prism-controls-lab.html?study=component-parity&family=dialog&coarse-optics=1')
    marker.dataset.parityRoute=parityRouteIdentity()
    await act(async()=>root.render(<PrismDialogTrigger scene={scene}>Open dialog</PrismDialogTrigger>))
    // Admission only requests the face; the surface still has to publish a
    // real, current frame before CSS treats it as ready.
    expect(host.querySelector('.kp-scene-optical-canvas')).not.toBeNull()
    const trigger=host.querySelector('button')
    density.matches=true
    await act(async()=>{density.dispatchEvent(new Event('change'))})
    expect(host.querySelector('.kp-scene-optical-canvas')).toBeNull()
    expect(host.querySelector('button')).toBe(trigger)
    expect(host.querySelectorAll('button')).toHaveLength(1)
  } finally {
    await act(async()=>root.unmount());controller.abort();lab.remove();window.history.replaceState(null,'',originalUrl)
  }
})

it('leases low-density passive notification paint only while full Appearance and device policy agree', async () => {
  roleTokens()
  Object.assign(rootElement.dataset,{materialTier:'full',motion:'full'})
  for (const key of ['tier','filter','opacity','blur']) {
    rootElement.style.setProperty('--material-notification-'+key+'-effective',
      rootElement.style.getPropertyValue('--material-content-'+key+'-effective'))
  }
  const density = '(max-resolution: 2dppx)'
  const listeners = new Map<string,Set<() => void>>()
  let lowDensity = true, reduced = false
  vi.stubGlobal('matchMedia',(media:string) => {
    const observers = listeners.get(media) ?? new Set<() => void>()
    listeners.set(media,observers)
    return {
      media,
      get matches() {
        return media === density ? lowDensity : media.includes('pointer: coarse') ||
          (reduced && media.includes('prefers-reduced-transparency'))
      },
      addEventListener(_:string,fn:()=>void){observers.add(fn)},
      removeEventListener(_:string,fn:()=>void){observers.delete(fn)},
    }
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const receipts: Array<NonNullable<ReturnType<typeof usePrismSceneRole>>> = []
  function Probe({passive,role}:{passive:boolean;role:'notification'|'content'}) {
    const value = usePrismSceneRole(role,true,false,null,'card',false,passive)
    if (value) receipts.push(value)
    return value ? <span data-lease="active"/> : null
  }
  const render = (passive:boolean,role:'notification'|'content') =>
    act(()=>root.render(<Probe passive={passive} role={role}/>))
  const notify = (query:string) => act(()=>{
    for(const [media,observers] of listeners) if(media.includes(query)) {
      for(const listener of [...observers]) listener()
    }
  })
  try {
    render(false,'notification')
    render(true,'content')
    expect(receipts).toHaveLength(0)
    render(true,'notification')
    const first = receipts.at(-1)!
    expect(first.isCurrent()).toBe(true)
    lowDensity = false
    expect(first.isCurrent()).toBe(false)
    notify(density)
    expect(first.signal.aborted).toBe(true)
    expect(host.firstChild).toBeNull()
    lowDensity = true
    notify(density)
    const second = receipts.at(-1)!
    expect(second.signal).not.toBe(first.signal)
    expect(second.isCurrent()).toBe(true)
    reduced = true
    notify('prefers-reduced-transparency')
    expect(second.signal.aborted).toBe(true)
    expect(host.firstChild).toBeNull()
    reduced = false
    notify('prefers-reduced-transparency')
    const third = receipts.at(-1)!
    expect(third.isCurrent()).toBe(true)
    await act(async()=>{
      rootElement.dataset.materialTier='balanced'
      await new Promise(resolve=>setTimeout(resolve,0))
    })
    expect(third.signal.aborted).toBe(true)
    expect(host.firstChild).toBeNull()
  } finally {
    act(()=>root.unmount())
    host.remove()
  }
  expect(listeners.get(density)?.size).toBe(0)
})
