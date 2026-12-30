// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,test,vi } from 'vitest'
import { PrismLayeredSearch,prismSearchRank,type PrismSearchItem,type PrismSearchLayer } from './PrismLayeredSearch'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('real search ranks case and accents without accepting unrelated rows',()=>{
  expect(prismSearchRank({id:'c',label:'Café'},'cafe')).toBe(0)
  expect(prismSearchRank({id:'c',label:'The Café'},'cafe')).toBe(2)
  expect(prismSearchRank({id:'c',label:'Cinema',keywords:['films']},'films')).toBe(4)
  expect(prismSearchRank({id:'c',label:'Cinema'},'unrelated')).toBe(-1)
})
test('actual native query aborts stale async owner and selects exact current layer/item',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),choose=vi.fn()
  const pending=new Map<string,{signal:AbortSignal;settle:(items:readonly PrismSearchItem[])=>void}>()
  const layers:PrismSearchLayer[]=[{id:'movies',label:'Movies',icon:'film',items:[{id:'m',label:'Blue Planet'}]},
    {id:'library',label:'Library',icon:'library',search:(query,signal)=>new Promise(resolve=>pending.set(query,{signal,settle:resolve}))}]
  try{
    act(()=>root.render(<PrismLayeredSearch label="Media search" layers={layers} onAction={choose}/>))
    const input=host.querySelector<HTMLInputElement>('input')!,setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    const type=async(value:string)=>{await act(async()=>{setter?.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))})}
    input.focus();await type('old');expect(pending.has('old')).toBe(true)
    await type('blue');expect(pending.get('old')?.signal.aborted).toBe(true);expect(pending.has('blue')).toBe(true)
    await act(async()=>{pending.get('old')?.settle([{id:'stale',label:'Stale title'}]);pending.get('blue')?.settle([{id:'current',label:'Blue Library'}])})
    expect(host.textContent).not.toContain('Stale title');expect(host.textContent).toContain('Blue Planet');expect(host.textContent).toContain('Blue Library')
    const library=Array.from(host.querySelectorAll<HTMLButtonElement>('.kp-search-layer-chips button')).find(el=>el.textContent==='Library')!
    await act(async()=>library.click());await act(async()=>pending.get('blue')?.settle([{id:'current',label:'Blue Library'}]))
    expect(host.querySelector('.kp-search-layer-chips button[aria-pressed=true]')?.textContent).toBe('Library')
    expect(host.querySelector('[role=option]')?.textContent).toBe('Blue Library')
    expect(document.getElementById(input.getAttribute('aria-activedescendant')??'')).not.toBeNull()
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})))
    expect(choose).toHaveBeenCalledExactlyOnceWith({id:'current',label:'Blue Library'},layers[1])
    expect(input.value).toBe('');expect(document.activeElement).toBe(input)
  }finally{act(()=>root.unmount());host.remove()}
})

test('single-layer search stays compact and Escape closes without losing the native query focus',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),choose=vi.fn()
  const layers:PrismSearchLayer[]=[{id:'titles',label:'Titles',icon:'library',items:[{id:'night',label:'Night Train'}]}]
  try{
    act(()=>root.render(<PrismLayeredSearch label="Media search" layers={layers} onAction={choose}/>))
    const stage=host.querySelector('.kp-layered-search-stage')!,input=host.querySelector<HTMLInputElement>('input')!
    expect(host.querySelector('.kp-search-layer-chips')).toBeNull()
    input.focus()
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    await act(async()=>{setter?.call(input,'Night');input.dispatchEvent(new Event('input',{bubbles:true}))})
    expect(stage.hasAttribute('data-expanded')).toBe(true)
    expect(host.querySelector('.kp-search-layer-chips')).toBeNull()
    expect(host.querySelector('.kp-search-group-label')).toBeNull()
    expect(host.querySelector('[role=option]')?.textContent).toContain('Night Train')
    expect(host.querySelector('.kp-search-option-layer')?.textContent).toBe('Titles')
    expect(host.querySelector('[role=status]')).not.toBeNull()
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(input)
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})))
    const option=host.querySelector('[role=option]')!
    const down=new Event('pointerdown',{bubbles:true,cancelable:true})
    act(()=>option.dispatchEvent(down))
    expect(down.defaultPrevented).toBe(true)
    act(()=>option.dispatchEvent(new MouseEvent('click',{bubbles:true})))
    expect(choose).toHaveBeenCalledExactlyOnceWith({id:'night',label:'Night Train'},layers[0])
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
  }finally{act(()=>root.unmount());host.remove()}
})

test('async actions keep the selected query pending until resolve, then clear it',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let resolve!:()=>void
  const action=new Promise<void>(done=>{resolve=done})
  const choose=vi.fn(()=>action)
  try{
    act(()=>root.render(<PrismLayeredSearch label="Media search" layers={[{id:'titles',label:'Titles',icon:'library',items:[{id:'night',label:'Night Train'}]}]} onAction={choose}/>))
    const input=host.querySelector<HTMLInputElement>('input')!,setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    await act(async()=>{setter?.call(input,'Night');input.dispatchEvent(new Event('input',{bubbles:true}))})
    const option=host.querySelector('[role=option]')!
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    expect(choose).toHaveBeenCalledTimes(1)
    expect(input.value).toBe('Night')
    expect(option.getAttribute('aria-busy')).toBe('true')
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    expect(choose).toHaveBeenCalledTimes(1)
    await act(async()=>{resolve();await action})
    expect(input.value).toBe('')
    expect(host.querySelector('[role=alert]')).toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('rejected async search action keeps the query and exposes a retryable error',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let reject!: (reason?:unknown)=>void
  const action=new Promise<void>((_,fail)=>{reject=fail})
  const handled=action.catch(()=>undefined)
  const choose=vi.fn(()=>action)
  try{
    act(()=>root.render(<PrismLayeredSearch label="Media search" layers={[{id:'titles',label:'Titles',icon:'library',items:[{id:'night',label:'Night Train'}]}]} onAction={choose}/>))
    const input=host.querySelector<HTMLInputElement>('input')!,setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    await act(async()=>{setter?.call(input,'Night');input.dispatchEvent(new Event('input',{bubbles:true}))})
    const option=host.querySelector('[role=option]')!
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    await act(async()=>{reject(new Error('temporary'));await handled})
    expect(input.value).toBe('Night')
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('[role=alert]')?.textContent).toMatch(/try again/i)
    await act(async()=>{host.querySelector('[role=option]')?.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    expect(choose).toHaveBeenCalledTimes(2)
  }finally{act(()=>root.unmount());host.remove()}
})

test('pending async action keeps the combobox focused and read-only while blocking edits and duplicate actions',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let resolve!:()=>void
  const action=new Promise<void>(done=>{resolve=done})
  const choose=vi.fn(()=>action)
  try{
    act(()=>root.render(<PrismLayeredSearch label="Media search" layers={[{id:'titles',label:'Titles',icon:'library',items:[{id:'night',label:'Night Train'}]}]} onAction={choose}/>))
    const input=host.querySelector<HTMLInputElement>('input')!,setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    await act(async()=>{setter?.call(input,'Night');input.dispatchEvent(new Event('input',{bubbles:true}))})
    input.focus()
    const option=host.querySelector('[role=option]')!
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    expect(input.disabled).toBe(false)
    expect(input.readOnly).toBe(true)
    expect(document.activeElement).toBe(input)
    await act(async()=>{setter?.call(input,'Different');input.dispatchEvent(new Event('input',{bubbles:true}))})
    expect(input.value).toBe('Night')
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    expect(choose).toHaveBeenCalledTimes(1)
    await act(async()=>{resolve();await action})
    expect(input.value).toBe('')
  }finally{act(()=>root.unmount());host.remove()}
})

test('late async rejection does not reopen results or steal focus after the user closes them',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),outside=document.createElement('button')
  document.body.append(outside)
  let reject!:(reason?:unknown)=>void
  const action=new Promise<void>((_,fail)=>{reject=fail})
  const handled=action.catch(()=>undefined),choose=vi.fn(()=>action)
  try{
    act(()=>root.render(<PrismLayeredSearch label="Media search" layers={[{id:'titles',label:'Titles',icon:'library',items:[{id:'night',label:'Night Train'}]}]} onAction={choose}/>))
    const input=host.querySelector<HTMLInputElement>('input')!,setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    await act(async()=>{setter?.call(input,'Night');input.dispatchEvent(new Event('input',{bubbles:true}))})
    const option=host.querySelector('[role=option]')!
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    act(()=>{outside.focus();outside.dispatchEvent(new MouseEvent('pointerdown',{bubbles:true}))})
    expect(input.getAttribute('aria-expanded')).toBe('false')
    await act(async()=>{reject(new Error('temporary'));await handled})
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[role=alert]')).toBeNull()
    expect(document.activeElement).toBe(outside)
    expect(input.value).toBe('Night')
  }finally{act(()=>root.unmount());host.remove();outside.remove()}
})

test('pending actions block prefix completion and keep Tab available for normal focus movement',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let resolve!:()=>void
  const action=new Promise<void>(done=>{resolve=done}),choose=vi.fn(()=>action)
  try{
    act(()=>root.render(<PrismLayeredSearch completePrefix label="Media search" layers={[{id:'titles',label:'Titles',icon:'library',items:[{id:'night',label:'Night Train'}]}]} onAction={choose}/>))
    const input=host.querySelector<HTMLInputElement>('input')!,setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    await act(async()=>{setter?.call(input,'Night');input.dispatchEvent(new Event('input',{bubbles:true}))})
    const option=host.querySelector('[role=option]')!
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    const tab=new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true})
    act(()=>input.dispatchEvent(tab))
    expect(tab.defaultPrevented).toBe(false)
    expect(input.value).toBe('Night')
    const right=new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true})
    act(()=>input.dispatchEvent(right))
    expect(right.defaultPrevented).toBe(true)
    expect(input.value).toBe('Night')
    await act(async()=>{resolve();await action})
  }finally{act(()=>root.unmount());host.remove()}
})

test('pending action disables scope changes until the selected action settles',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let resolve!:()=>void
  const action=new Promise<void>(done=>{resolve=done}),choose=vi.fn(()=>action)
  const layers:PrismSearchLayer[]=[{id:'titles',label:'Titles',icon:'library',items:[{id:'night',label:'Night Train'}]},
    {id:'albums',label:'Albums',icon:'book',items:[{id:'night-album',label:'Night Train'}]}]
  try{
    act(()=>root.render(<PrismLayeredSearch label="Media search" layers={layers} onAction={choose}/>))
    const input=host.querySelector<HTMLInputElement>('input')!,setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    await act(async()=>{setter?.call(input,'Night');input.dispatchEvent(new Event('input',{bubbles:true}))})
    const titleChip=Array.from(host.querySelectorAll<HTMLButtonElement>('.kp-search-layer-chips button')).find(button=>button.textContent?.includes('Titles'))!
    await act(async()=>{titleChip.click()})
    const option=host.querySelector('[role=option]')!
    await act(async()=>{option.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
    const scopeClear=host.querySelector<HTMLButtonElement>('.kp-search-scope')!
    expect(scopeClear.disabled).toBe(true)
    await act(async()=>{scopeClear.click()})
    expect(host.querySelector('.kp-search-scope')?.textContent).toContain('Titles')
    expect(choose).toHaveBeenCalledTimes(1)
    await act(async()=>{resolve();await action})
  }finally{act(()=>root.unmount());host.remove()}
})

test('opted-in prefix completion accepts with Right and clears with Escape while retaining focus',async()=>{
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host),choose=vi.fn()
 try{
   act(()=>root.render(<PrismLayeredSearch completePrefix label="Find" layers={[{id:'titles',label:'Titles',icon:'book',items:[{id:'a',label:'Night Train'}]}]} onAction={choose}/>))
   const input=host.querySelector<HTMLInputElement>('input')!
   await act(async()=>{
     input.focus()
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Night')
     input.dispatchEvent(new Event('input',{bubbles:true}))
     input.setSelectionRange(5,5)
   })
   expect(host.querySelector('.kp-search-suggestion b')?.textContent).toBe(' Train')
   expect(host.querySelector('[aria-label="Search in Titles"]')).not.toBeNull()
   act(()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))})
   expect(input.value).toBe('Night Train')
   act(()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})
   expect(input.value).toBe('')
   expect(document.activeElement).toBe(input)
   expect(choose).not.toHaveBeenCalled()
 }finally{act(()=>root.unmount());host.remove()}
})
