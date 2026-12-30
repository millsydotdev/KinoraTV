// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'
import { getTopOverlay } from '../../lib/overlayFocus'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ContextMenu', () => {
  let root: Root
  let host: HTMLDivElement
  let dialog: HTMLDialogElement | null = null

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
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
    const getBounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 256, bottom: 408, width: 256, height: 408,
      toJSON: () => ({}),
    } as DOMRect)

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

  it('supports checkbox menu items with checked semantics, retained open state and keyboard navigation', async () => {
    const onCheckedChange = vi.fn()
    const onClose = vi.fn()
    const items = [
      { id: 'captions', label: 'Captions', defaultChecked: false, onCheckedChange },
      { id: 'copy', label: 'Copy link', run: vi.fn() },
    ]
    await act(async () => root.render(<ContextMenu open x={20} y={20} items={items} onClose={onClose} />))
    const checkbox = document.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]')!
    expect(checkbox.getAttribute('aria-checked')).toBe('false')
    expect(document.activeElement).toBe(checkbox)

    await act(async () => checkbox.click())
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    expect(onCheckedChange).toHaveBeenCalledWith(true)
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => checkbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true })))
    expect(document.activeElement?.getAttribute('data-menu-item-id')).toBe('copy')
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })))
    expect(document.activeElement).toBe(checkbox)
  })

  it('keeps nested checkbox selection in its submenu until explicitly dismissed', async () => {
    const onCheckedChange = vi.fn()
    const onClose = vi.fn()
    await act(async () => root.render(<ContextMenu open x={20} y={20} items={[{
      id: 'settings', label: 'Settings', children: [{ id: 'captions', label: 'Captions', defaultChecked: false, onCheckedChange }],
    }]} onClose={onClose} />))
    const parent = document.querySelector<HTMLButtonElement>('[data-menu-item-id="settings"]')!
    await act(async () => parent.click())
    const checkbox = document.querySelector<HTMLButtonElement>('.ds-context-submenu [role="menuitemcheckbox"]')!
    await act(async () => checkbox.click())
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    expect(onCheckedChange).toHaveBeenCalledWith(true)
    expect(document.querySelector('.ds-context-submenu')).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('supports controlled radio groups, typeahead, disabled choices and default stay-open selection', async () => {
    const onValueChange = vi.fn()
    const onClose = vi.fn()
    const group = (value: string) => ({
      type: 'radio-group' as const,
      id: 'sort',
      label: 'Sort by',
      value,
      onValueChange,
      items: [
        { id: 'sort-name', label: 'Name', value: 'name' },
        { id: 'sort-date', label: 'Date modified', value: 'date' },
        { id: 'sort-word', label: 'Word', value: 'word', disabled: true },
        { id: 'sort-markdown', label: 'Markdown', value: 'markdown' },
      ],
    })
    const render = (value: string) => root.render(<ContextMenu open x={20} y={20} items={[group(value)]} onClose={onClose} />)
    await act(async () => render('name'))
    const radio = (id: string) => document.querySelector<HTMLButtonElement>(`[data-radio-item-id="${id}"]`)!
    expect(radio('sort-name').getAttribute('role')).toBe('menuitemradio')
    expect(radio('sort-name').getAttribute('aria-checked')).toBe('true')
    expect(radio('sort-date').getAttribute('aria-checked')).toBe('false')

    await act(async () => radio('sort-date').click())
    expect(onValueChange).toHaveBeenCalledWith('date')
    expect(onClose).not.toHaveBeenCalled()
    expect(radio('sort-name').getAttribute('aria-checked')).toBe('true')
    await act(async () => render('date'))
    expect(radio('sort-date').getAttribute('aria-checked')).toBe('true')

    const date = radio('sort-date')
    date.focus()
    await act(async () => date.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true })))
    expect(document.activeElement).toBe(radio('sort-markdown'))
    await act(async () => radio('sort-markdown').click())
    expect(onValueChange).toHaveBeenLastCalledWith('markdown')
    expect(onClose).not.toHaveBeenCalled()

    const markdown = radio('sort-markdown')
    await act(async () => markdown.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })))
    expect(document.activeElement).toBe(radio('sort-word'))
    await act(async () => radio('sort-word').click())
    expect(onValueChange).toHaveBeenCalledTimes(2)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps an uncontrolled radio group selection after its defaultValue changes', async () => {
    const onValueChange = vi.fn()
    const makeGroup = (defaultValue: string) => ({ type: 'radio-group' as const, id: 'density', label: 'Density', defaultValue,
      onValueChange, items: [{ id: 'compact', label: 'Compact', value: 'compact' }, { id: 'comfortable', label: 'Comfortable', value: 'comfortable' }] })
    const render = (defaultValue: string) => root.render(<ContextMenu open x={20} y={20} items={[makeGroup(defaultValue)]} onClose={vi.fn()} />)
    await act(async () => render('compact'))
    const compact = () => document.querySelector<HTMLButtonElement>('[data-radio-item-id="compact"]')!
    const comfortable = () => document.querySelector<HTMLButtonElement>('[data-radio-item-id="comfortable"]')!
    expect(compact().getAttribute('aria-checked')).toBe('true')
    await act(async () => render('comfortable'))
    expect(compact().getAttribute('aria-checked')).toBe('true')
    await act(async () => comfortable().click())
    expect(onValueChange).toHaveBeenCalledWith('comfortable')
    await act(async () => render('compact'))
    expect(comfortable().getAttribute('aria-checked')).toBe('true')
  })

  it('supports an uncontrolled radio group inside a submenu', async () => {
    const onValueChange = vi.fn()
    await act(async () => root.render(<ContextMenu open x={20} y={20} onClose={vi.fn()} items={[{
      id: 'sort-menu', label: 'Sort options', children: [{ type: 'radio-group', id: 'sort-submenu', label: 'Sort by',
        defaultValue: 'name', onValueChange, items: [
          { id: 'submenu-name', label: 'Name', value: 'name' },
          { id: 'submenu-date', label: 'Date', value: 'date' },
        ] }, 'separator', { id: 'other', label: 'Other action' }],
    }]} />))
    await act(async () => document.querySelector<HTMLButtonElement>('[data-menu-item-id="sort-menu"]')!.click())
    const date = document.querySelector<HTMLButtonElement>('[data-radio-item-id="submenu-date"]')!
    expect(document.querySelector('[aria-label="Sort options submenu"]')).not.toBeNull()
    await act(async () => date.click())
    expect(onValueChange).toHaveBeenCalledWith('date')
    expect(document.querySelector('[aria-label="Sort options submenu"]')).not.toBeNull()
  })

  it('allows a radio item to explicitly close its menu on selection', async () => {
    const onClose = vi.fn()
    const onValueChange = vi.fn()
    await act(async () => root.render(<ContextMenu open x={20} y={20} onClose={onClose} items={[{
      type: 'radio-group', id: 'format', label: 'Format', defaultValue: 'pdf', onValueChange,
      items: [{ id: 'pdf', label: 'PDF', value: 'pdf' }, { id: 'docx', label: 'Word', value: 'docx', closeOnSelect: true }],
    }]} />))
    await act(async () => document.querySelector<HTMLButtonElement>('[data-radio-item-id="docx"]')!.click())
    expect(onValueChange).toHaveBeenCalledWith('docx')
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

  it.each([false,true])('fits a tall actual submenu to the reduced visual viewport and scrolls its focused owner (compact=%s)',async compact=>{
    const savedViewport=Object.getOwnPropertyDescriptor(window,'visualViewport')
    const savedWidth=window.innerWidth
    const viewport=Object.assign(new EventTarget(),{offsetLeft:90,offsetTop:120,width:210,height:180})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    Object.defineProperty(window,'innerWidth',{configurable:true,value:compact?390:800})
    const rect=(left:number,top:number,width:number,height:number):DOMRect=>({x:left,y:top,left,top,width,height,right:left+width,bottom:top+height,toJSON:()=>({})} as DOMRect)
    const bounds=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(this.classList.contains('ds-context-submenu'))return rect(parseFloat(this.style.left)||0,parseFloat(this.style.top)||0,
        Math.min(292,parseFloat(this.style.maxWidth)||292),Math.min(600,parseFloat(this.style.maxHeight)||600))
      const panel=this.closest<HTMLElement>('.ds-context-submenu')
      if(panel&&this.getAttribute('role')==='menuitem'){
        const index=[...panel.querySelectorAll('[role="menuitem"]')].indexOf(this)
        const box=panel.getBoundingClientRect()
        return rect(box.left+1,box.top+1+index*44-panel.scrollTop,box.width-2,44)
      }
      if(this.getAttribute('data-menu-item-id')==='more')return rect(260,252,36,44)
      return rect(0,0,216,260)
    })
    const onClose=vi.fn(),run=vi.fn()
    const children=Array.from({length:12},(_,i)=>({id:'child-'+i,label:i===11?'Zulu last':'Child '+i,run}))
    const key=(value:string)=>act(()=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true})))
    try{
      await act(async()=>root.render(<ContextMenu open x={350} y={280} items={[{id:'more',label:'More actions',children}]} onClose={onClose}
        {...(compact?{mediaCardLabel:'Media options'}:{})}/>))
      const parent=document.querySelector<HTMLButtonElement>('[data-menu-item-id="more"]')!
      if(compact)await act(async()=>parent.click())
      else {
        await act(async()=>parent.dispatchEvent(new MouseEvent('mouseover',{bubbles:true,relatedTarget:document.body})))
        expect(document.activeElement).toBe(parent)
        key('ArrowRight')
      }
      const panel=document.querySelector<HTMLElement>('.ds-context-submenu')!
      expect(panel).not.toBeNull()
      Object.defineProperty(panel,'clientHeight',{configurable:true,get:()=>Math.max(0,panel.getBoundingClientRect().height-2)})
      Object.defineProperty(panel,'clientTop',{configurable:true,value:1})
      const rows=[...panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      const last=rows[rows.length-1]!
      const assertBounds=()=>{
        const box=panel.getBoundingClientRect()
        expect(panel.style.minWidth).toBe(Math.min(192,viewport.width-16)+'px')
        expect(panel.style.maxWidth).toBe(Math.min(292,viewport.width-16)+'px')
        expect(panel.style.maxHeight).toBe(viewport.height-16+'px')
        expect(box.left).toBeGreaterThanOrEqual(viewport.offsetLeft+8)
        expect(box.top).toBeGreaterThanOrEqual(viewport.offsetTop+8)
        expect(box.right).toBeLessThanOrEqual(viewport.offsetLeft+viewport.width-8)
        expect(box.bottom).toBeLessThanOrEqual(viewport.offsetTop+viewport.height-8)
      }
      const assertLastVisible=()=>{
        expect(document.activeElement).toBe(last)
        const box=panel.getBoundingClientRect(),row=last.getBoundingClientRect()
        expect(panel.scrollTop).toBeGreaterThan(0)
        expect(row.top).toBeGreaterThanOrEqual(box.top+panel.clientTop)
        expect(row.bottom).toBeLessThanOrEqual(box.top+panel.clientTop+panel.clientHeight)
      }
      assertBounds();key('End');assertLastVisible()
      expect(run).not.toHaveBeenCalled()
      key('Home');expect(panel.scrollTop).toBe(0)
      key('z');assertLastVisible()
      // The same focused row must remain visible and the panel has smaller
      // actual border-box constraints after reduced viewport resize and pan.
      act(()=>{viewport.width=162;viewport.height=132;viewport.dispatchEvent(new Event('resize'))})
      assertBounds();assertLastVisible()
      act(()=>{viewport.offsetLeft=34;viewport.offsetTop=176;viewport.dispatchEvent(new Event('scroll'))})
      assertBounds();assertLastVisible()
      key('Escape')
      expect(document.querySelector('.ds-context-submenu')).toBeNull()
      expect(document.activeElement).toBe(parent)
      expect(onClose).not.toHaveBeenCalled()
      expect(run).not.toHaveBeenCalled()
    }finally{
      await act(async()=>root.render(null))
      bounds.mockRestore()
      if(savedViewport)Object.defineProperty(window,'visualViewport',savedViewport)
      else Reflect.deleteProperty(window,'visualViewport')
      Object.defineProperty(window,'innerWidth',{configurable:true,value:savedWidth})
    }
  })

  it('retires an exact removed or disabled parent and never reopens a reinserted same-ID submenu',async()=>{
    const outside=()=>host.querySelector<HTMLButtonElement>('[aria-label="Outside"]')!
    const onClose=vi.fn()
    const parentEntry=(disabled=false)=>({id:'owner',label:'Owner',disabled,children:[{id:'child',label:'Child'}]})
    const render=(mode:'present'|'missing'|'disabled')=>act(()=>root.render(<>
      <button aria-label="Outside">Outside</button>
      <ContextMenu open x={20} y={20} onClose={onClose} items={[
        ...(mode==='missing'?[]:[parentEntry(mode==='disabled')]),
        {id:'safe',label:'Safe action'},
      ]}/>
    </>))
    const parent=()=>document.querySelector<HTMLButtonElement>('[data-menu-item-id="owner"]')!
    const child=()=>document.querySelector<HTMLButtonElement>('.ds-context-submenu [data-submenu-item-id="child"]')!
    const safe=()=>document.querySelector<HTMLButtonElement>('[data-menu-item-id="safe"]')!
    const key=(value:string)=>act(()=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true})))
    const openChild=()=>{act(()=>parent().focus());key('ArrowRight');expect(document.activeElement).toBe(child())}
    render('present');openChild()
    const oldParent=parent(),oldChild=child(),oldPanel=oldChild.closest('.ds-context-submenu')!
    render('missing')
    expect(oldParent.isConnected).toBe(false);expect(oldChild.isConnected).toBe(false);expect(oldPanel.isConnected).toBe(false)
    expect(document.querySelector('.ds-context-submenu')).toBeNull();expect(document.activeElement).toBe(safe())
    render('present')
    expect(parent()).not.toBe(oldParent);expect(parent().getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.ds-context-submenu')).toBeNull()
    openChild();expect(child()).not.toBe(oldChild)
    render('disabled')
    expect(parent().disabled).toBe(true);expect(parent().getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.ds-context-submenu')).toBeNull();expect(document.activeElement).toBe(safe())
    render('present');openChild()
    act(()=>outside().focus());render('missing')
    expect(document.activeElement).toBe(outside());expect(onClose).not.toHaveBeenCalled()
  })

  it('rebinds the committed same-parent submenu when its child or portal is replaced',async()=>{
    const first=document.createElement('div'),second=document.createElement('div');document.body.append(first,second)
    const viewportSaved=Object.getOwnPropertyDescriptor(window,'visualViewport')
    Object.defineProperty(window,'visualViewport',{configurable:true,value:Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:800,height:600})})
    const rect=(left:number,top:number,width:number,height:number):DOMRect=>({x:left,y:top,left,top,width,height,right:left+width,bottom:top+height,toJSON:()=>({})} as DOMRect)
    const bounds=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(this.getAttribute('data-menu-item-id')==='owner')return rect(120,180-(this.closest<HTMLElement>('[role="menu"]')?.scrollTop??0),40,44)
      if(this.classList.contains('ds-context-submenu'))return rect(parseFloat(this.style.left)||0,parseFloat(this.style.top)||0,192,120)
      return rect(0,0,216,260)
    })
    const onClose=vi.fn(),run=vi.fn()
    const render=(portal:HTMLElement,id:string)=>act(()=>root.render(<ContextMenu open x={20} y={20} onClose={onClose}
      portalContainer={portal} items={[{id:'owner',label:'Owner',children:[{id,label:'Child '+id,run}]},
        ...Array.from({length:24},(_,i)=>({id:'other-'+i,label:'Other '+i}))]}/>))
    const key=(value:string)=>act(()=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true})))
    try{
      render(first,'initial')
      const parent=first.querySelector<HTMLButtonElement>('[data-menu-item-id="owner"]')!
      act(()=>parent.focus());key('ArrowRight')
      const old=first.querySelector<HTMLButtonElement>('.ds-context-submenu [role="menuitem"]')!
      expect(document.activeElement).toBe(old)
      render(first,'replacement')
      const replacement=first.querySelector<HTMLButtonElement>('.ds-context-submenu [role="menuitem"]')!
      expect(old.isConnected).toBe(false);expect(document.activeElement).toBe(replacement)
      render(second,'replacement')
      const current=second.querySelector<HTMLButtonElement>('.ds-context-submenu [role="menuitem"]')!
      expect(replacement.isConnected).toBe(false);expect(document.activeElement).toBe(current)
      expect(current).not.toBe(replacement);expect(current.textContent).toBe('Child replacement')
      const currentRoot=second.querySelector<HTMLElement>('.ds-context-menu:not(.ds-context-submenu)')!
      const currentPanel=second.querySelector<HTMLElement>('.ds-context-submenu')!
      Object.defineProperty(currentRoot,'clientHeight',{configurable:true,value:260})
      Object.defineProperty(currentRoot,'scrollHeight',{configurable:true,value:1000})
      expect(currentRoot.scrollHeight).toBeGreaterThan(currentRoot.clientHeight)
      expect(currentPanel.style.top).toBe('174px')
      // A non-bubbling native-style scroll travels through the real new root
      // capture path and the current parent's local positioning listener.
      act(()=>{currentRoot.scrollTop=50;currentRoot.dispatchEvent(new Event('scroll'))})
      expect(second.querySelector('.ds-context-submenu')).toBe(currentPanel)
      expect(currentPanel.style.top).toBe('124px')
      expect(onClose).not.toHaveBeenCalled();expect(document.activeElement).toBe(current)
      key('Escape')
      expect(second.querySelector('.ds-context-submenu')).toBeNull()
      expect(document.activeElement).toBe(second.querySelector('[data-menu-item-id="owner"]'))
      expect(run).not.toHaveBeenCalled();expect(onClose).not.toHaveBeenCalled()
    }finally{
      act(()=>root.render(null));bounds.mockRestore();first.remove();second.remove()
      if(viewportSaved)Object.defineProperty(window,'visualViewport',viewportSaved)
      else Reflect.deleteProperty(window,'visualViewport')
    }
  })

  it('rejects disconnected and measurement-retired observer publications across a genuine same-ID submenu reopen',async()=>{
    const saved=Object.getOwnPropertyDescriptor(globalThis,'ResizeObserver')
    const viewportSaved=Object.getOwnPropertyDescriptor(window,'visualViewport')
    Object.defineProperty(window,'visualViewport',{configurable:true,value:Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:800,height:600})})
    const observers:Array<{callback:()=>void;targets:Element[];retired:boolean}>=[]
    class HeldObserver{
      private receipt:{callback:()=>void;targets:Element[];retired:boolean}
      constructor(callback:()=>void){this.receipt={callback,targets:[],retired:false};observers.push(this.receipt)}
      observe(target:Element){this.receipt.targets.push(target)}
      disconnect(){this.receipt.retired=true}
    }
    Object.defineProperty(globalThis,'ResizeObserver',{configurable:true,writable:true,value:HeldObserver})
    const rect=(left:number,top:number,width:number,height:number):DOMRect=>({x:left,y:top,left,top,width,height,right:left+width,bottom:top+height,toJSON:()=>({})} as DOMRect)
    let parentX=100,retireDuringMeasure:(()=>void)|null=null
    const nativeBounds=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
      if(this.getAttribute('data-menu-item-id')==='owner'){
        const x=parentX,retire=retireDuringMeasure
        retireDuringMeasure=null;retire?.()
        return rect(x,100,40,44)
      }
      if(this.classList.contains('ds-context-submenu'))return rect(parseFloat(this.style.left)||0,parseFloat(this.style.top)||0,192,120)
      return rect(0,0,216,200)
    })
    const onClose=vi.fn()
    const render=(open:boolean)=>root.render(<ContextMenu open={open} x={20} y={20} onClose={onClose}
      items={[{id:'owner',label:'Owner',children:[{id:'child',label:'Child'}]}]}/>)
    const parent=()=>document.querySelector<HTMLButtonElement>('[data-menu-item-id="owner"]')!
    const panel=()=>document.querySelector<HTMLElement>('.ds-context-submenu')!
    const press=(key:string)=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
    const openChild=()=>{parent().focus();press('ArrowRight')}
    const observerFor=(node:HTMLElement)=>observers.filter(x=>!x.retired&&x.targets.includes(node)).at(-1)!
    try{
      act(()=>render(true));act(openChild)
      const old=panel(),oldObserver=observerFor(old),oldLeft=old.style.left
      expect(oldObserver).toBeTruthy()
      act(()=>press('Escape'));expect(oldObserver.retired).toBe(true)
      parentX=230;act(openChild)
      const next=panel(),nextObserver=observerFor(next),nextLeft=next.style.left
      expect(next).not.toBe(old);expect(nextLeft).not.toBe(oldLeft)
      act(()=>oldObserver.callback())
      expect(panel()).toBe(next);expect(panel().style.left).toBe(nextLeft)
      // A still-current observer begins a native measurement. The measurement
      // synchronously retires the exact panel and opens a fresh same-ID owner.
      // Its old sampled x must never overwrite the new pane's actual placement.
      parentX=350
      retireDuringMeasure=()=>{
        flushSync(()=>render(false))
        parentX=160
        flushSync(()=>render(true))
        flushSync(openChild)
      }
      act(()=>nextObserver.callback())
      const current=panel()
      expect(nextObserver.retired).toBe(true);expect(next.isConnected).toBe(false)
      expect(current).not.toBe(next)
      expect(parseFloat(current.style.left)).toBe(204)
      expect(document.activeElement).toBe(current.querySelector('[role="menuitem"]'));expect(onClose).not.toHaveBeenCalled()
    }finally{
      act(()=>root.render(null));nativeBounds.mockRestore()
      if(saved)Object.defineProperty(globalThis,'ResizeObserver',saved)
      else Reflect.deleteProperty(globalThis,'ResizeObserver')
      if(viewportSaved)Object.defineProperty(window,'visualViewport',viewportSaved)
      else Reflect.deleteProperty(window,'visualViewport')
    }
  })

  it('crosses the actual compact layout-width threshold with a pointer-open child and never steals exterior focus',async()=>{
    const savedViewport=Object.getOwnPropertyDescriptor(window,'visualViewport'),savedWidth=window.innerWidth
    const viewport=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:800,height:600})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    const resize=(width:number)=>act(()=>{Object.defineProperty(window,'innerWidth',{configurable:true,value:width});viewport.width=width;window.dispatchEvent(new Event('resize'));viewport.dispatchEvent(new Event('resize'))})
    const onClose=vi.fn()
    const outside=()=>host.querySelector<HTMLButtonElement>('[aria-label="Outside"]')!
    const parent=()=>document.querySelector<HTMLButtonElement>('[data-menu-item-id="owner"]')!
    const submenu=()=>document.querySelector<HTMLElement>('.ds-context-submenu')!
    const pointerOpen=()=>act(()=>{parent().focus();parent().dispatchEvent(new MouseEvent('mouseover',{bubbles:true,relatedTarget:document.body}))})
    const key=(value:string)=>act(()=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true})))
    try{
      act(()=>root.render(<><button aria-label="Outside">Outside</button><ContextMenu open x={20} y={20} mediaCardLabel="Media options" onClose={onClose}
        items={[{id:'owner',label:'Owner',children:[{id:'child',label:'Child'}]}]}/></>))
      pointerOpen();expect(submenu()).not.toBeNull();expect(document.activeElement).toBe(parent())
      resize(390)
      expect(parent().closest('[role="menu"]')?.getAttribute('aria-hidden')).toBe('true')
      expect(document.activeElement).toBe(submenu().querySelector('[data-submenu-item-id="child"]'))
      key('Escape');expect(document.activeElement).toBe(parent())
      resize(800);pointerOpen()
      act(()=>outside().focus());resize(390)
      expect(document.activeElement).toBe(outside());expect(onClose).not.toHaveBeenCalled()
    }finally{
      act(()=>root.render(null))
      if(savedViewport)Object.defineProperty(window,'visualViewport',savedViewport)
      else Reflect.deleteProperty(window,'visualViewport')
      Object.defineProperty(window,'innerWidth',{configurable:true,value:savedWidth})
    }
  })

  it('typeahead cycles enabled visible labels, extends a prefix, expires at 700ms and resets on foreign focus', async () => {
    let now = 100
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const onRun = vi.fn()
    try {
      await act(async () => root.render(<ContextMenu open x={20} y={20} onClose={vi.fn()} items={[
        { id: 'alpha', label: 'Alpha', run: onRun },
        { id: 'apple', label: 'Apple', disabled: true },
        { id: 'archive', label: 'Archive', shortcut: 'Z' },
        { id: 'beta', label: 'Beta' },
        { id: 'bravo', label: 'Bravo' },
        { id: 'broad', label: 'Broad' },
      ]} />))
      const item = (id: string) => document.querySelector<HTMLButtonElement>(`[data-menu-item-id="${id}"]`)!
      const key = (value: string, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...init })
        document.activeElement!.dispatchEvent(event)
        return event
      }
      expect(document.activeElement).toBe(item('alpha'))
      expect(key('a').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(item('archive'))
      now += 100
      expect(key('A', { shiftKey: true }).defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(item('alpha'))
      now += 700
      key('b')
      expect(document.activeElement).toBe(item('beta'))
      now += 100
      key('r')
      expect(document.activeElement).toBe(item('bravo'))
      now += 100
      key('o')
      expect(document.activeElement).toBe(item('broad'))
      now += 700
      key('a')
      expect(document.activeElement).toBe(item('alpha'))
      // Even an ABA focus change within the deadline is a different owner.
      item('archive').focus()
      item('alpha').focus()
      now += 1
      key('b')
      expect(document.activeElement).toBe(item('beta'))
      key('Home')
      expect(document.activeElement).toBe(item('alpha'))
      expect(key('z').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(item('alpha')) // shortcut hint is not a label
      expect(onRun).not.toHaveBeenCalled()
      for (const init of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) {
        const e = key('a', init)
        expect(e.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(item('alpha'))
      }
      expect(key(' ').defaultPrevented).toBe(false)
      expect(key('Enter').defaultPrevented).toBe(false)
      expect(onRun).not.toHaveBeenCalled()
      await act(async () => item('alpha').click())
      expect(onRun).toHaveBeenCalledOnce()
    } finally { clock.mockRestore() }
  })

  it('typeahead separates root and submenu ownership, skips disabled children and resets after ArrowLeft', async () => {
    let now = 100
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    try {
      const items = [
        { id: 'collections', label: 'Collections', children: [
          { id: 'saved-child', label: 'Saved child' },
          { id: 'disabled-child', label: 'Selected child', disabled: true },
          { id: 'send-child', label: 'Send child' },
        ] },
        { id: 'saved-root', label: 'Saved root' },
        { id: 'send-root', label: 'Send root' },
      ]
      await act(async () => root.render(<ContextMenu open x={20} y={20} items={items} onClose={vi.fn()} />))
      const parent = document.querySelector<HTMLButtonElement>('[data-menu-item-id="collections"]')!
      const key = (value: string) => {
        const e = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
        document.activeElement!.dispatchEvent(e)
        return e
      }
      expect(document.activeElement).toBe(parent)
      expect(key('c').defaultPrevented).toBe(true)
      await act(async () => { key('ArrowRight') })
      const submenu = document.querySelector<HTMLElement>('[aria-label="Collections submenu"]')!
      const buttons = [...submenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      expect(document.activeElement).toBe(buttons[0])
      now += 100
      expect(key('s').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(buttons[2])
      now += 100
      key('a')
      expect(document.activeElement).toBe(buttons[0])
      await act(async () => { key('ArrowLeft') })
      expect(document.activeElement).toBe(parent)
      expect(document.querySelector('[aria-label="Collections submenu"]')).toBeNull()
      now += 100
      key('s')
      expect(document.activeElement).toBe(document.querySelector('[data-menu-item-id="saved-root"]'))
      now += 100
      key('s')
      expect(document.activeElement).toBe(document.querySelector('[data-menu-item-id="send-root"]'))
      // A hover-open child is topmost, but actual root focus still owns
      // its own typeahead and must not be silently moved into that child.
      await act(async () => {
        parent.focus()
        parent.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
      })
      expect(document.querySelector('[aria-label="Collections submenu"]')).toBeTruthy()
      expect(document.activeElement).toBe(parent)
      expect(key('s').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(document.querySelector('[data-menu-item-id="saved-root"]'))
    } finally { clock.mockRestore() }
  })

  it('retires a root prefix on pointer-open, switch and close while the same root node keeps focus', async () => {
    let now = 100
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    try {
      await act(async () => root.render(<ContextMenu open x={20} y={20} onClose={vi.fn()} items={[
        { id: 'alpha', label: 'Alpha' },
        { id: 'beta', label: 'Beta' },
        { id: 'collections', label: 'Collections', children: [{ id: 'child-1', label: 'Child one' }] },
        { id: 'details', label: 'Details', children: [{ id: 'child-2', label: 'Child two' }] },
      ]} />))
      const item = (id: string) => document.querySelector<HTMLButtonElement>(`[data-menu-item-id="${id}"]`)!
      const alpha = item('alpha'), beta = item('beta')
      const key = (value: string) => {
        const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
        document.activeElement!.dispatchEvent(event)
        return event
      }
      const hoverAndSearch = async (id: string, expectedSubmenu: string | null) => {
        key('Home')
        expect(document.activeElement).toBe(alpha)
        now += 100
        expect(key('a').defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(alpha)
        await act(async () => {
          item(id).dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
        })
        expect(document.querySelector('.ds-context-submenu')?.getAttribute('aria-label') ?? null).toBe(expectedSubmenu)
        // No focusin, replacement root, or elapsed buffer expiry can explain the reset.
        expect(document.activeElement).toBe(alpha)
        expect(item('alpha')).toBe(alpha)
        now += 100
        expect(key('b').defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(beta)
      }
      await hoverAndSearch('collections', 'Collections submenu')
      await hoverAndSearch('details', 'Details submenu')
      await hoverAndSearch('beta', null)
    } finally { clock.mockRestore() }
  })

  it('does not capture printable keys from another menu or a foreign focused element', async () => {
    const items = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }]
    await act(async () => root.render(<>
      <ContextMenu open x={20} y={20} items={items} menuLabel="Lower menu" onClose={vi.fn()} />
      <ContextMenu open x={50} y={50} items={items} menuLabel="Upper menu" onClose={vi.fn()} />
      <button type="button">Outside</button>
    </>))
    const lower = document.querySelector<HTMLElement>('[aria-label="Lower menu"]')!
    const upper = document.querySelector<HTMLElement>('[aria-label="Upper menu"]')!
    const lowerFirst = lower.querySelector<HTMLButtonElement>('[role="menuitem"]')!
    const upperFirst = upper.querySelector<HTMLButtonElement>('[role="menuitem"]')!
    const upperSecond = upper.querySelector<HTMLButtonElement>('[data-menu-item-id="two"]')!
    expect(getTopOverlay()).toBe(upper)
    const press = (target: HTMLElement) => {
      const e = new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true })
      target.dispatchEvent(e)
      return e
    }
    lowerFirst.focus()
    expect(press(lowerFirst).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(lowerFirst)
    upperFirst.focus()
    expect(press(lowerFirst).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(upperFirst)
    expect(press(upperFirst).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(upperSecond)
    const outside = host.querySelector('button')!
    outside.focus()
    expect(press(outside).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(outside)
  })

})
