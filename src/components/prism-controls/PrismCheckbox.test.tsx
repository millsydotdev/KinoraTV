// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test,expect,vi } from 'vitest'
import { PrismCheckbox } from './PrismCheckbox'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('native label and forms own checked, mixed, disabled and uncontrolled state; no fabricated optical readiness',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const change=vi.fn()
  try{
    act(()=>root.render(<form><PrismCheckbox label="Original audio" description="Source language" name="audio" value="original" defaultChecked onChange={change}/>
      <PrismCheckbox label="Read only" readOnly defaultChecked/><PrismCheckbox label="Unavailable" disabled/>
      <PrismCheckbox label="Mixed" indeterminate checked={false} onChange={()=>{}}/></form>))
    const [input,readOnly,disabled,mixed]=Array.from(host.querySelectorAll('input'))
    if(!input||!readOnly||!disabled||!mixed)throw Error('Missing native controls')
    const form=host.querySelector('form')
    if(!form)throw Error('Missing form')
    expect(new FormData(form).get('audio')).toBe('original')
    expect(input.labels?.length).toBe(1)
    expect(input.getAttribute('aria-describedby')).toBeTruthy()
    act(()=>input.click())
    expect(input.checked).toBe(false)
    expect(change).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.ds-checkbox-box')?.classList.contains('is-checked')).toBe(false)
    expect(new FormData(form).has('audio')).toBe(false)
    act(()=>readOnly.click());expect(readOnly.checked).toBe(true)
    act(()=>disabled.click());expect(disabled.checked).toBe(false)
    expect(mixed.indeterminate).toBe(true)
    expect(host.querySelector('[data-glass-ready]')).toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('native input blur retires keyboard but never cancels an owned primary pointer hold',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const change=vi.fn()
  const dispatch=(target:EventTarget,type:string,id:number,button=0,primary=true)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:id,isPrimary:primary,button}))
  const render=(disabled=false)=>act(()=>root.render(<PrismCheckbox label="Original audio" disabled={disabled} onChange={change}/>))
  try{
    render()
    const input=host.querySelector('input'),label=host.querySelector('label'),face=host.querySelector('.ds-checkbox-box')
    if(!input||!label||!face)throw Error('Missing native checkbox')
    act(()=>input.focus())
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
    expect(label.dataset.kpPressSource).toBe('keyboard')
    act(()=>{dispatch(face,'pointerdown',7);input.blur()})
    expect(label.dataset.kpPressSource).toBe('pointer')
    expect(input.checked).toBe(false)
    expect(change).not.toHaveBeenCalled()
    act(()=>dispatch(window,'pointerup',9))
    expect(label.dataset.kpPressSource).toBe('pointer')
    act(()=>dispatch(window,'pointerup',7))
    expect(label.dataset.kpPressSource).toBeUndefined()
    expect(input.checked).toBe(false)
    act(()=>input.click())
    expect(input.checked).toBe(true)
    expect(change).toHaveBeenCalledTimes(1)
    act(()=>dispatch(face,'pointerdown',8,2))
    expect(label.dataset.kpPressSource).toBeUndefined()
    act(()=>dispatch(face,'pointerdown',8,0,false))
    expect(label.dataset.kpPressSource).toBeUndefined()
    act(()=>dispatch(face,'pointerdown',8))
    expect(label.dataset.kpPressSource).toBe('pointer')
    act(()=>dispatch(window,'pointercancel',8))
    expect(label.dataset.kpPressSource).toBeUndefined()
    act(()=>dispatch(face,'pointerdown',10))
    expect(label.dataset.kpPressSource).toBe('pointer')
    render(true)
    expect(label.dataset.kpPressSource).toBeUndefined()
    expect(change).toHaveBeenCalledTimes(1)
  }finally{act(()=>root.unmount());host.remove()}
})
