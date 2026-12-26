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
    expect(host.querySelector('[role=option]')?.textContent).toBe('Blue Library')
    expect(document.getElementById(input.getAttribute('aria-activedescendant')??'')).not.toBeNull()
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})))
    expect(choose).toHaveBeenCalledExactlyOnceWith({id:'current',label:'Blue Library'},layers[1])
    expect(input.value).toBe('');expect(document.activeElement).toBe(input)
  }finally{act(()=>root.unmount());host.remove()}
})
