// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGuideClockCache, createGuideViewportDecorations, createGuideFrameOwner, createGuideDecorationInvalidator } from './guideViewportDecorations'

function rect(left: number, width: number): DOMRect {
  return { x: left, y: 0, left, right: left + width, top: 0, bottom: 20, width, height: 20, toJSON: () => ({}) }
}

function fixture() {
  const owner = document.createElement('div')
  owner.innerHTML = '<div class="guide-corner"></div><span class="tick-label">Hidden</span><span class="tick-label">Visible</span><span class="guide-now-indicator"><span class="guide-now-label">Now</span></span><button class="prog" data-p-left="20" data-p-width="200"><span class="prog-label">Programme</span></button>'
  document.body.append(owner)
  Object.defineProperty(owner, 'clientWidth', { value: 400, configurable: true })
  const reads: string[] = []
  const measurement = (selector: string, name: string, left: number, width: number) => {
    const element = owner.querySelector<HTMLElement>(selector)!
    const read = vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => {
      reads.push(name)
      // Every geometry read sees the old styles. A new hidden tick cannot
      // mutate before the real now-label and second tick have been measured.
      expect(owner.querySelector<HTMLElement>('.tick-label')!.style.visibility).toBe('')
      return rect(left, width)
    })
    return read
  }
  const ownerRead = vi.spyOn(owner, 'getBoundingClientRect').mockImplementation(() => { reads.push('owner'); return rect(0,400) })
  const cornerRead = measurement('.guide-corner','corner',0,92)
  const firstRead = measurement('.tick-label','tick-hidden',40,20)
  const secondRead = measurement('.tick-label + .tick-label','tick-visible',140,50)
  const nowRead = measurement('.guide-now-indicator','now-anchor',150,0)
  const labelRead = measurement('.guide-now-label','now-label',120,40)
  return { owner, reads, spies: [ownerRead,cornerRead,firstRead,secondRead,nowRead,labelRead] }
}

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks() })

describe('Guide viewport decoration admission', () => {
  it('batches actual geometry reads and skips repeated vertical scroll-only decoration work', () => {
    const sync = createGuideViewportDecorations()
    const { owner, reads, spies } = fixture()
    const overview = vi.fn()
    const labels = [...owner.querySelectorAll<HTMLElement>('.tick-label')]
    const programmeLabel = owner.querySelector<HTMLElement>('.prog-label')!
    expect(sync.sync(owner,70,400,overview,true)).toBe(true)
    expect(reads).toEqual(['corner','owner','tick-hidden','tick-visible','now-anchor','now-label'])
    expect(labels[0]!.style.visibility).toBe('hidden')
    expect(labels[1]!.style.visibility).toBe('')
    expect(programmeLabel.style.transform).toBe('translateX(50px)')
    expect(programmeLabel.style.getPropertyValue('--prog-label-shift')).toBe('50px')
    const query = vi.spyOn(owner,'querySelectorAll')
    const write = vi.spyOn(programmeLabel.style,'setProperty')
    // Actual scrollTop changes, but the horizontal geometry and owner do not.
    for(let i=1;i<=32;i++){
      owner.scrollTop=i*16
      expect(sync.sync(owner,70,400,overview)).toBe(false)
    }
    expect(overview).toHaveBeenCalledTimes(1)
    expect(query).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    for(const spy of spies)expect(spy).toHaveBeenCalledTimes(1)
    sync.clear()
    expect(programmeLabel.style.transform).toBe('')
    expect(programmeLabel.style.getPropertyValue('--prog-label-shift')).toBe('')
  })

  it('reconciles new committed rows at the same horizontal offset and owner/width changes', () => {
    const sync=createGuideViewportDecorations()
    const {owner}=fixture()
    // Geometry is deliberately modelled in this DOM test only; native
    // rendering remains the separate real viewport budget gate.
    const hidden=owner.querySelector<HTMLElement>('.tick-label')!
    vi.mocked(hidden.getBoundingClientRect).mockReturnValue(rect(40,20))
    for(const selector of ['.guide-corner','.tick-label + .tick-label','.guide-now-indicator','.guide-now-label']){
      vi.mocked(owner.querySelector<HTMLElement>(selector)!.getBoundingClientRect).mockReturnValue(rect(100,50))
    }
    const overview=vi.fn()
    sync.sync(owner,70,400,overview,true)
    const old=owner.querySelector<HTMLElement>('.prog-label')!
    const next=document.createElement('button')
    next.className='prog'
    next.dataset.pLeft='40';next.dataset.pWidth='180'
    next.innerHTML='<span class="prog-label">New row</span>'
    old.parentElement!.replaceWith(next)
    expect(sync.sync(owner,70,400,overview,true)).toBe(true)
    const label=next.firstElementChild as HTMLElement
    expect(old.style.transform).toBe('')
    expect(label.style.transform).toBe('translateX(30px)')
    const write=vi.spyOn(label.style,'setProperty')
    expect(sync.sync(owner,70,400,overview,true)).toBe(true)
    expect(write).not.toHaveBeenCalledWith('--prog-label-shift','30px')
    expect(sync.sync(owner,90,400,overview)).toBe(true)
    expect(label.style.transform).toBe('translateX(50px)')
    expect(sync.sync(owner,90,420,overview)).toBe(true)
    expect(sync.sync(owner,0,420,overview)).toBe(true)
    expect(label.style.transform).toBe('')
    const replacement=document.createElement('div')
    replacement.innerHTML='<button class="prog" data-p-left="20" data-p-width="200"><span class="prog-label">Other guide</span></button>'
    document.body.append(replacement)
    expect(sync.sync(replacement,70,400,overview)).toBe(true)
    expect(replacement.querySelector<HTMLElement>('.prog-label')!.style.transform).toBe('translateX(50px)')
    sync.clear()
  })

  it('reads the actual smooth-scroll position, never its speculative target, then admits the final frame', () => {
    const owner=document.createElement('div')
    document.body.append(owner)
    owner.scrollLeft=35
    vi.spyOn(owner,'scrollTo').mockImplementation(()=>{})
    const callbacks: FrameRequestCallback[]=[]
    const frames=createGuideFrameOwner(cb=>{callbacks.push(cb);return callbacks.length},()=>{})
    const positions:number[]=[]
    const receipt=frames.commit(owner,r=>{const frame=frames.read(r);if(frame)positions.push(frame.left)})!
    expect(frames.scroll(receipt,{left:900,behavior:'smooth'},'scroll')).toBe(true)
    expect(owner.scrollTo).toHaveBeenCalledWith({left:900,behavior:'smooth'})
    expect(positions).toEqual([35])
    owner.scrollLeft=410
    frames.enqueue(receipt)
    callbacks.shift()!(1)
    owner.scrollLeft=900
    frames.enqueue(receipt)
    callbacks.shift()!(2)
    expect(positions).toEqual([35,410,900])
  })

  it('refuses a late frame and reentrant geometry read after same-element commit retirement', () => {
    const owner=document.createElement('div')
    document.body.append(owner)
    const callbacks:FrameRequestCallback[]=[]
    const cancel=vi.fn()
    const frames=createGuideFrameOwner(cb=>{callbacks.push(cb);return callbacks.length},cancel)
    const oldApply=vi.fn()
    const old=frames.commit(owner,oldApply)!
    frames.enqueue(old)
    const oldFrame=callbacks[0]!
    const nextApply=vi.fn()
    const next=frames.commit(owner,nextApply)!
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(callbacks).toHaveLength(2)
    oldFrame(1)
    expect(oldApply).not.toHaveBeenCalled()
    expect(nextApply).not.toHaveBeenCalled()
    expect(frames.read(old)).toBeNull()
    expect(frames.scroll(old,{left:100},'jump')).toBe(false)
    callbacks[1]!(2)
    expect(nextApply).toHaveBeenCalledWith(next,'scroll')
    const successor=vi.fn()
    Object.defineProperty(owner,'scrollLeft',{configurable:true,get:()=>{
      frames.commit(owner,successor)
      return 500
    }})
    expect(frames.read(next)).toBeNull()
    expect(frames.forOwner(owner)?.apply).toBe(successor)
    frames.clear()
  })

  it('invalidates late size and font changes only for the exact observed owner without observing programme shifts', async () => {
    const owner=document.createElement('div')
    owner.innerHTML='<div class="guide-corner"></div><span class="tick-label">Tick</span><span class="guide-now-label">Now</span><span class="prog-label">Programme</span>'
    document.body.append(owner)
    const observations: Array<{ callback: ResizeObserverCallback; observe: ReturnType<typeof vi.fn>; unobserve: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = []
    const make=(callback:ResizeObserverCallback)=>{
      const item={callback,observe:vi.fn(),unobserve:vi.fn(),disconnect:vi.fn()}
      observations.push(item)
      return item as unknown as ResizeObserver
    }
    let finishFont!:()=>void
    const fontReady=new Promise<void>(resolve=>{finishFont=resolve})
    const fonts=Object.assign(new EventTarget(),{ready:fontReady}) as unknown as FontFaceSet
    const invalidate=vi.fn()
    const observer=createGuideDecorationInvalidator(make,fonts,invalidate)
    observer.commit(owner)
    const first=observations[0]!
    expect(first.observe).toHaveBeenCalledTimes(4)
    expect(first.observe).not.toHaveBeenCalledWith(owner.querySelector('.prog-label'))
    observer.commit(owner)
    expect(first.observe).toHaveBeenCalledTimes(4)
    const entry=(target:Element):ResizeObserverEntry=>({target,contentRect:rect(0,20),borderBoxSize:[{inlineSize:20,blockSize:20}],contentBoxSize:[{inlineSize:20,blockSize:20}],devicePixelContentBoxSize:[{inlineSize:20,blockSize:20}]})
    const tick=owner.querySelector('.tick-label')!
    first.callback([entry(tick)],first as unknown as ResizeObserver)
    expect(invalidate).toHaveBeenLastCalledWith(owner)
    const nextTick=document.createElement('span');nextTick.className='tick-label'
    tick.replaceWith(nextTick)
    observer.commit(owner)
    expect(first.unobserve).toHaveBeenCalledWith(tick)
    expect(first.observe).toHaveBeenCalledWith(nextTick)
    invalidate.mockClear()
    first.callback([entry(tick)],first as unknown as ResizeObserver)
    expect(invalidate).not.toHaveBeenCalled()
    const replacement=document.createElement('div');document.body.append(replacement)
    observer.commit(replacement)
    expect(first.disconnect).toHaveBeenCalledTimes(1)
    first.callback([entry(nextTick)],first as unknown as ResizeObserver)
    expect(invalidate).not.toHaveBeenCalled()
    finishFont()
    await fontReady
    await Promise.resolve()
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(invalidate).toHaveBeenLastCalledWith(replacement)
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(invalidate).toHaveBeenCalledTimes(2)
    observer.clear()
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(invalidate).toHaveBeenCalledTimes(2)
  })

  it('does not publish decorations after reentrant geometry retirement', () => {
    const sync=createGuideViewportDecorations()
    const {owner}=fixture()
    let current=true
    vi.mocked(owner.getBoundingClientRect).mockImplementation(()=>{current=false;return rect(0,400)})
    const overview=vi.fn()
    expect(sync.sync(owner,70,400,overview,true,()=>current)).toBe(false)
    expect(overview).not.toHaveBeenCalled()
    expect(owner.querySelector<HTMLElement>('.tick-label')!.style.visibility).toBe('')
    expect(owner.querySelector<HTMLElement>('.prog-label')!.style.transform).toBe('')
    current=true
    vi.mocked(owner.getBoundingClientRect).mockReturnValue(rect(0,400))
    expect(sync.sync(owner,70,400,overview,false,()=>current)).toBe(true)
    expect(owner.querySelector<HTMLElement>('.prog-label')!.style.transform).toBe('translateX(50px)')
    sync.clear()
  })

  it('formats shared fixed programme times once per cache, bounded by exact elapsed instant', () => {
    const format=vi.fn((instant:number)=>`clock-${instant}`)
    const clock=createGuideClockCache(format,2)
    expect(clock(1000)).toBe('clock-1000')
    expect(clock(1000)).toBe('clock-1000')
    expect(clock(2000)).toBe('clock-2000')
    expect(format).toHaveBeenCalledTimes(2)
    expect(clock(3000)).toBe('clock-3000')
    expect(clock(1000)).toBe('clock-1000')
    expect(format).toHaveBeenCalledTimes(4)
    const changedFold=createGuideClockCache(instant=>`other-fold-${instant}`)
    expect(changedFold(1000)).toBe('other-fold-1000')
  })
})
