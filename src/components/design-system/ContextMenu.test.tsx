// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'
import { getTopOverlay } from '../../lib/overlayFocus'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ContextMenu', () => {
  let root: Root
  let host: HTMLDivElement
  let dialog: HTMLDialogElement | null = null
  let originalVisualViewport: PropertyDescriptor | undefined
  const box = (left:number,top:number,width:number,height:number) => ({x:left,y:top,left,top,right:left+width,bottom:top+height,width,height,toJSON:()=>({})} as DOMRect)
  const nativeBounds = HTMLElement.prototype.getBoundingClientRect

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
    originalVisualViewport=Object.getOwnPropertyDescriptor(window,'visualViewport')
    Object.defineProperty(window,'visualViewport',{configurable:true,value:undefined})
    // Happy DOM does not calculate layout. Supply ordinary positive panel
    // dimensions for semantic tests; explicit geometry tests override them.
    vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(this.matches('[data-menu-item-id]')){
        const panel=this.closest<HTMLElement>('.ds-context-menu')!
        const r=panel.getBoundingClientRect()
        return box(r.left+7,r.top+7,r.width-14,34)
      }
      if(!this.matches('.ds-context-menu'))return nativeBounds.call(this)
      return box(Number.parseFloat(this.style.left)||0,Number.parseFloat(this.style.top)||0,
        Math.min(256,Number.parseFloat(this.style.maxWidth)||256),Math.min(100,Number.parseFloat(this.style.maxHeight)||100))
    })
    host = document.createElement('div')
    host.style.transform = 'translateX(100px)'
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    dialog?.remove()
    dialog = null
    vi.restoreAllMocks()
    if(originalVisualViewport)Object.defineProperty(window,'visualViewport',originalVisualViewport)
    else Reflect.deleteProperty(window,'visualViewport')
  })

  it('portals into its owning dialog so it remains in the native top layer', async () => {
    dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.appendChild(dialog)
    await act(async () => root.render(
      <ContextMenu open x={20} y={20} items={[]} onClose={() => {}} portalContainer={dialog} />,
    ))
    const menu = dialog.querySelector<HTMLElement>('[role="menu"]')
    expect(menu).toBeTruthy()
    expect(getTopOverlay()).toBe(menu)
  })

  it('portals outside transformed surfaces and clamps by its measured size', async () => {
    const getBounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(!this.matches('.ds-context-menu'))return nativeBounds.call(this)
      return box(Number.parseFloat(this.style.left)||0,Number.parseFloat(this.style.top)||0,256,408)
    })

    await act(async () => root.render(<ContextMenu open x={700} y={500} items={[]} onClose={() => {}} />))

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')
    expect(menu?.parentElement).toBe(document.body)
    expect(menu?.style.left).toBe('536px')
    expect(menu?.style.top).toBe('184px')
    getBounds.mockRestore()
  })

  it('keeps focus within a nested submenu and restores focus to its parent', async () => {
    const items = [{
      id: 'collections',
      label: 'Collections',
      children: [{ id: 'saved', label: 'Saved collection', run: vi.fn() }],
    }]
    const onClose = vi.fn()
    await act(async () => root.render(<><button type="button">Open menu</button></>))
    const trigger = host.querySelector('button')!
    trigger.focus()
    await act(async () => root.render(<>
      <button type="button">Open menu</button>
      <ContextMenu open x={20} y={20} items={items} onClose={onClose} />
    </>))

    const parent = document.body.querySelector<HTMLElement>('[data-menu-item-id="collections"]')!
    await act(async () => {
      parent.focus()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    const child = document.body.querySelector<HTMLElement>('.ds-context-submenu [role="menuitem"]')!
    expect(child.closest('[role="menu"]')?.getAttribute('data-material-surface')).toBe('submenu')
    expect(parent.closest('[role="menu"]')?.getAttribute('data-material-surface')).toBe('contextMenu')
    expect(document.activeElement).toBe(child)

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(parent)

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()
    await act(async () => root.render(<>
      <button type="button">Open menu</button>
      <ContextMenu open={false} x={20} y={20} items={items} onClose={onClose} />
    </>))
    expect(document.activeElement).toBe(trigger)
  })

  it('lets an explicit surface transition keep its owner while ordinary actions still dismiss', async () => {
    const advance = vi.fn()
    const ordinary = vi.fn()
    const onClose = vi.fn()
    const items = [
      { id: 'show-detail', label: 'Open details', closeOnSelect: false, run: advance },
      { id: 'copy', label: 'Copy link', run: ordinary },
    ]
    await act(async () => root.render(<ContextMenu open x={20} y={20} items={items} onClose={onClose} />))
    const menu = document.body.querySelector('[role="menu"]')!
    await act(async () => menu.querySelector<HTMLButtonElement>('[data-menu-item-id="show-detail"]')!.click())
    expect(advance).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => menu.querySelector<HTMLButtonElement>('[data-menu-item-id="copy"]')!.click())
    expect(ordinary).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('keeps a pointer-opened submenu visible after selecting its parent', async () => {
    const items = [{
      id: 'collections',
      label: 'Collections',
      children: [{ id: 'saved', label: 'Saved collection', run: vi.fn() }],
    }]
    await act(async () => root.render(<ContextMenu open x={20} y={20} items={items} onClose={() => {}} />))
    const parent = document.body.querySelector<HTMLElement>('[data-menu-item-id="collections"]')!
    await act(async () => {
      parent.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    await act(async () => parent.click())
    expect(document.body.querySelector('.ds-context-submenu [role="menuitem"]')?.textContent).toBe('Saved collection')
  })

  it('keeps the compact media submenu as the only active menu and restores the parent action', async () => {
    const width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    try {
      const items = [{
        id: 'more-actions',
        label: 'More actions',
        children: [{ id: 'copy', label: 'Copy Link', run: vi.fn() }],
      }]
      await act(async () => root.render(<ContextMenu open x={350} y={20} items={items}
        mediaCardLabel="Options for Low Orbit" onClose={() => {}} />))
      const parent = document.querySelector<HTMLButtonElement>('[data-menu-item-id="more-actions"]')!
      await act(async () => parent.click())
      const menu = document.querySelector('[aria-label="Options for Low Orbit"]')!
      const submenu = document.querySelector('[aria-label="More actions submenu"]')!
      expect(menu.getAttribute('aria-hidden')).toBe('true')
      expect(document.activeElement?.textContent).toBe('Copy Link')
      const back = submenu.querySelector<HTMLButtonElement>('.ds-context-back')!
      await act(async () => back.click())
      expect(document.querySelector('[aria-label="More actions submenu"]')).toBeNull()
      expect(menu.getAttribute('aria-hidden')).toBeNull()
      expect(document.activeElement).toBe(parent)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    }
  })

  it('clamps measured root and child into the actual visual viewport and follows pan/resize', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'visualViewport')
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 80, offsetTop: 40, width: 240, height: 160 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    const box = (left:number,top:number,width:number,height:number) => ({x:left,y:top,left,top,right:left+width,bottom:top+height,width,height,toJSON:()=>({})} as DOMRect)
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this:HTMLElement) {
      if(this.matches('.ds-context-menu')) {
        return box(Number.parseFloat(this.style.left)||0,Number.parseFloat(this.style.top)||0,
          Math.min(256,Number.parseFloat(this.style.maxWidth)||256),Math.min(408,Number.parseFloat(this.style.maxHeight)||408))
      }
      if(this.matches('[data-menu-item-id="parent"]')) return box(100,70,180,44)
      return box(100,70,180,44)
    })
    const onClose=vi.fn()
    const items=[{id:'parent',label:'Parent',children:[{id:'child',label:'Child'}]}]
    try {
      await act(async()=>root.render(<ContextMenu open x={700} y={500} items={items} mediaCardLabel="Media actions" onClose={onClose}/>))
      const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="parent"]')!
      const menu=parent.closest<HTMLElement>('[role="menu"]')!
      expect(menu.style.maxWidth).toBe('224px')
      expect(menu.style.maxHeight).toBe('144px')
      expect(menu.style.left).toBe('88px')
      expect(menu.style.top).toBe('48px')
      await act(async()=>parent.click())
      const child=document.querySelector<HTMLElement>('.ds-context-submenu')!
      expect(child.style.left).toBe('88px')
      expect(child.style.top).toBe('48px')
      expect(document.activeElement?.textContent).toBe('Child')
      expect(menu.getAttribute('aria-hidden')).toBe('true')
      expect(menu.inert).toBe(true)
      await act(async()=>{
        Object.assign(viewport,{offsetLeft:120,offsetTop:60,width:180,height:120})
        viewport.dispatchEvent(new Event('resize'))
        viewport.dispatchEvent(new Event('scroll'))
      })
      expect(child.style.maxWidth).toBe('164px')
      expect(child.style.maxHeight).toBe('104px')
      expect(child.style.left).toBe('128px')
      expect(child.style.top).toBe('68px')
      expect(onClose).not.toHaveBeenCalled()
      expect(document.activeElement?.textContent).toBe('Child')
      await act(async()=>root.render(<ContextMenu open x={700} y={500} items={[{...items[0]!,disabled:true}]} mediaCardLabel="Media actions" onClose={onClose}/>))
      expect(document.querySelector('.ds-context-submenu')).toBeNull()
      expect(parent.getAttribute('aria-expanded')).toBe('false')
    } finally {
      bounds.mockRestore()
      if(original)Object.defineProperty(window,'visualViewport',original)
      else Reflect.deleteProperty(window,'visualViewport')
    }
  })

  it.each([false,true])('switches the actual menu tree from side-by-side to compact and back, with mediaCard=%s', async mediaCard => {
    const viewport=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:800,height:600})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    const items=[{id:'parent',label:'Parent',children:[{id:'child',label:'Child',run:vi.fn()}]}]
    const onClose=vi.fn()
    await act(async()=>root.render(<ContextMenu open x={20} y={20} items={items}
      mediaCardLabel={mediaCard?'Card menu':undefined} onClose={onClose}/>))
    const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="parent"]')!
    const menu=parent.closest<HTMLElement>('[role="menu"]')!
    await act(async()=>{parent.focus();parent.dispatchEvent(new MouseEvent('mouseover',{bubbles:true,relatedTarget:document.body}))})
    const child=document.querySelector<HTMLElement>('.ds-context-submenu')!
    expect(child).not.toBeNull()
    expect(document.activeElement).toBe(parent)
    expect(menu.inert).toBe(false)
    await act(async()=>{
      Object.assign(viewport,{offsetLeft:80,offsetTop:40,width:240,height:160})
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(window.innerWidth).toBe(800)
    expect(menu.inert).toBe(true)
    expect(menu.getAttribute('aria-hidden')).toBe('true')
    const currentChild=child.querySelector<HTMLButtonElement>('[data-submenu-item-id="child"]')!
    expect(document.activeElement).toBe(currentChild)
    expect(child.querySelector('.ds-context-back')?.textContent).toContain(mediaCard?'Back to card options':'Back to menu')
    await act(async()=>{
      Object.assign(viewport,{offsetLeft:0,offsetTop:0,width:800,height:600})
      viewport.dispatchEvent(new Event('resize'))
    })
    expect(menu.inert).toBe(false)
    expect(menu.getAttribute('aria-hidden')).toBeNull()
    expect(child.querySelector('.ds-context-back')).toBeNull()
    expect(document.activeElement).toBe(currentChild)
    await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(document.querySelector('.ds-context-submenu')).toBeNull()
    expect(document.activeElement).toBe(parent)
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([0,NaN,70])('refuses a present unusable visual viewport width %s rather than falling back to layout', async width => {
    Object.defineProperty(window,'visualViewport',{configurable:true,value:Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width,height:160})})
    const onClose=vi.fn(),run=vi.fn()
    await act(async()=>root.render(<ContextMenu open x={20} y={20} items={[{id:'run',label:'Run',run}]} onClose={onClose}/>))
    expect(document.querySelector('.ds-context-menu')).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
  })

  it.each(['root','submenu'] as const)('refuses the actually measured oversized %s panel without publishing a fictitious clamped size', async which => {
    const viewport=Object.assign(new EventTarget(),{offsetLeft:80,offsetTop:40,width:240,height:160})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    const onClose=vi.fn(),run=vi.fn()
    // Deliberately ignore the inline maxWidth/Height on the selected panel.
    // Actual measured 256x180 exceeds the 224x144 usable rectangle.
    vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(this.matches('[data-menu-item-id]'))return box(95,55,186,34)
      if(!this.matches('.ds-context-menu'))return nativeBounds.call(this)
      const oversize=which==='root'?!this.matches('.ds-context-submenu'):this.matches('.ds-context-submenu')
      return box(Number.parseFloat(this.style.left)||0,Number.parseFloat(this.style.top)||0,oversize?256:200,oversize?180:100)
    })
    await act(async()=>root.render(<ContextMenu open x={20} y={20} items={[{id:'parent',label:'Parent',children:[{id:'run',label:'Run',run}]}]} onClose={onClose}/>))
    if(which==='submenu'){
      const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="parent"]')!
      expect(parent).not.toBeNull()
      await act(async()=>parent.click())
    }
    expect(document.querySelector('.ds-context-menu')).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
  })

  it.each([[600,154],[800,250]])('uses measured side fit at wide visible width %s with root x=%s', async (width,blockedX) => {
    const viewport=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width,height:600})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(this.matches('[data-menu-item-id]')){
        const r=this.closest<HTMLElement>('.ds-context-menu')!.getBoundingClientRect()
        return box(r.left+7,r.top+7,r.width-14,34)
      }
      if(!this.matches('.ds-context-menu'))return nativeBounds.call(this)
      return box(Number.parseFloat(this.style.left)||0,Number.parseFloat(this.style.top)||0,292,100)
    })
    const onClose=vi.fn(),run=vi.fn()
    const items=[{id:'parent',label:'Parent',children:[{id:'child',label:'Child',run}]}]
    const render=(x:number)=>act(async()=>root.render(<ContextMenu open x={x} y={20} items={items} onClose={onClose}/>))
    // 600 cannot contain two 292px panels with actual 16px outer + 4px
    // separation. Start at a wider genuine viewport and then reproduce 600.
    if(width===600)viewport.width=800
    await render(20)
    const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="parent"]')!
    const menu=parent.closest<HTMLElement>('[role="menu"]')!
    await act(async()=>{parent.focus();parent.dispatchEvent(new MouseEvent('mouseover',{bubbles:true,relatedTarget:document.body}))})
    const child=document.querySelector<HTMLElement>('.ds-context-submenu')!
    expect(child).not.toBeNull()
    let r=menu.getBoundingClientRect(),c=child.getBoundingClientRect()
    expect(c.left).toBeGreaterThanOrEqual(r.right+4)
    expect(menu.inert).toBe(false)
    expect(document.activeElement).toBe(parent)
    // Actual both-side impossibility, not merely the narrow breakpoint.
    await act(async()=>{viewport.width=width;viewport.dispatchEvent(new Event('resize'))})
    await render(blockedX)
    r=menu.getBoundingClientRect();c=child.getBoundingClientRect()
    expect(r.width).toBe(292);expect(c.width).toBe(292)
    expect(r.right+4+c.width).toBeGreaterThan(width-8)
    expect(r.left-4-c.width).toBeLessThan(8)
    expect(menu.inert).toBe(true)
    expect(menu.getAttribute('aria-hidden')).toBe('true')
    expect(child.querySelector('.ds-context-back')?.textContent).toContain('Back to menu')
    const target=child.querySelector<HTMLButtonElement>('[data-submenu-item-id="child"]')!
    expect(document.activeElement).toBe(target)
    expect(c.left).toBeGreaterThanOrEqual(8);expect(c.right).toBeLessThanOrEqual(width-8)
    expect(onClose).not.toHaveBeenCalled()
    // Space returns: side-by-side, still focused on the exact same child.
    await act(async()=>{viewport.width=800;viewport.dispatchEvent(new Event('resize'))})
    await render(20)
    r=menu.getBoundingClientRect();c=child.getBoundingClientRect()
    expect(c.left).toBeGreaterThanOrEqual(r.right+4)
    expect(menu.inert).toBe(false);expect(menu.getAttribute('aria-hidden')).toBeNull()
    expect(child.querySelector('.ds-context-back')).toBeNull()
    expect(document.activeElement).toBe(target)
    // An actually available left side is still admitted, without shifting
    // the root or the current child owner.
    await render(500)
    r=menu.getBoundingClientRect();c=child.getBoundingClientRect()
    expect(c.right).toBeLessThanOrEqual(r.left-4)
    expect(menu.inert).toBe(false);expect(document.activeElement).toBe(target)
    await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(document.querySelector('.ds-context-submenu')).toBeNull()
    expect(document.activeElement).toBe(parent)
    expect(run).not.toHaveBeenCalled();expect(onClose).not.toHaveBeenCalled()
  })

  it.each([false,true])('keeps all-disabled compact submenu reachable and returns focus to its exact parent on widening, with mediaCard=%s', async mediaCard => {
    const viewport=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:240,height:160})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    const run=vi.fn(),onClose=vi.fn()
    const items=[
      {id:'sibling',label:'Other root action',run},
      {id:'parent',label:'Parent',children:[{id:'disabled',label:'Unavailable',disabled:true,run}]},
    ]
    const key=(key:string)=>act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})))
    const render=()=>act(async()=>root.render(<ContextMenu open x={20} y={20} items={items}
      onClose={onClose} mediaCardLabel={mediaCard?'Card menu':undefined}/>))
    await render()
    const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="parent"]')!
    const menu=parent.closest<HTMLElement>('[role="menu"]')!
    parent.focus()
    await key('ArrowRight')
    const child=document.querySelector<HTMLElement>('.ds-context-submenu')!
    const back=child.querySelector<HTMLButtonElement>('.ds-context-back')!
    const unavailable=child.querySelector<HTMLButtonElement>('[data-submenu-item-id="disabled"]')!
    expect(unavailable.disabled).toBe(true)
    expect(menu.inert).toBe(true)
    expect(menu.getAttribute('aria-hidden')).toBe('true')
    expect(back.textContent).toContain(mediaCard?'Back to card options':'Back to menu')
    expect(document.activeElement).toBe(back)
    await key('ArrowDown')
    expect(document.activeElement).toBe(back)
    // Widening retires Back; no disabled row or unrelated root action can
    // receive fallback focus instead of this exact submenu owner.
    await act(async()=>{viewport.width=800;viewport.height=600;viewport.dispatchEvent(new Event('resize'))})
    expect(menu.inert).toBe(false)
    expect(child.querySelector('.ds-context-back')).toBeNull()
    expect(back.isConnected).toBe(false)
    expect(document.activeElement).toBe(parent)
    expect(parent.getAttribute('aria-expanded')).toBe('true')
    // Shrink again while root parent owns focus: cross into the one usable
    // compact row even though this is now an already-open child occurrence.
    await act(async()=>{viewport.width=240;viewport.height=160;viewport.dispatchEvent(new Event('resize'))})
    const newBack=child.querySelector<HTMLButtonElement>('.ds-context-back')!
    expect(newBack).not.toBe(back)
    expect(menu.inert).toBe(true)
    expect(document.activeElement).toBe(newBack)
    await key('Escape')
    expect(child.isConnected).toBe(false)
    expect(document.activeElement).toBe(parent)
    expect(run).not.toHaveBeenCalled();expect(onClose).not.toHaveBeenCalled()
  })

  it('does not claim a foreign focused element when the compact Back row retires', async () => {
    const viewport=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:240,height:160})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    const onClose=vi.fn()
    await act(async()=>root.render(<>
      <button data-foreign>Unrelated focus</button>
      <ContextMenu open x={20} y={20} onClose={onClose} items={[
        {id:'parent',label:'Parent',children:[{id:'disabled',label:'Unavailable',disabled:true}]}
      ]}/>
    </>))
    const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="parent"]')!
    await act(async()=>parent.click())
    const back=document.querySelector<HTMLButtonElement>('.ds-context-back')!
    expect(document.activeElement).toBe(back)
    const foreign=host.querySelector<HTMLButtonElement>('[data-foreign]')!
    foreign.focus()
    expect(document.activeElement).toBe(foreign)
    await act(async()=>{viewport.width=800;viewport.height=600;viewport.dispatchEvent(new Event('resize'))})
    expect(back.isConnected).toBe(false)
    expect(document.activeElement).toBe(foreign)
    expect(parent.closest<HTMLElement>('[role="menu"]')?.inert).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('refuses a committed side pane whose actual measured rectangle still overlaps its root', async () => {
    const viewport=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:800,height:600})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    const onClose=vi.fn(),run=vi.fn()
    const items=[{id:'parent',label:'Parent',children:[{id:'child',label:'Child',run}]}]
    vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(this.matches('[data-menu-item-id]')){
        const r=this.closest<HTMLElement>('.ds-context-menu')!.getBoundingClientRect()
        return box(r.left+7,r.top+7,r.width-14,34)
      }
      if(!this.matches('.ds-context-menu'))return nativeBounds.call(this)
      if(this.matches('.ds-context-submenu')){
        // A CSS/containing-block discrepancy: style says right side, but
        // the actual measured child remains on top of the root.
        return box(50,20,256,100)
      }
      return box(Number.parseFloat(this.style.left)||0,Number.parseFloat(this.style.top)||0,256,100)
    })
    await act(async()=>root.render(<ContextMenu open x={20} y={20} items={items} onClose={onClose}/>))
    const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="parent"]')!
    await act(async()=>{parent.focus();document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))})
    expect(document.querySelector('.ds-context-menu')).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
  })

})
