// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,test,vi} from 'vitest'
import {PrismSlideToConfirm} from './PrismSlideToConfirm'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('explicit reversible keyboard confirmation arms then commits once, Escape and disabled never commit',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const onConfirm=vi.fn()
  const render=(disabled=false)=>act(()=>root.render(<><p id="slide-help">Enter twice</p><PrismSlideToConfirm hintId="slide-help" label="Archive" confirmLabel="Confirm archive" slideLabel="Slide" releaseLabel="Release" disabled={disabled} onConfirm={onConfirm}/></>))
  try{
    render()
    const button=host.querySelector('button')!
    const keyboardActivation=()=>act(()=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:0})))
    keyboardActivation()
    expect(button.getAttribute('aria-label')).toBe('Confirm archive');expect(onConfirm).not.toHaveBeenCalled()
    act(()=>button.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
    expect(button.getAttribute('aria-label')).toBe('Archive');expect(onConfirm).not.toHaveBeenCalled()
    keyboardActivation();keyboardActivation()
    expect(onConfirm).toHaveBeenCalledTimes(1);expect(button.getAttribute('aria-label')).toBe('Archive')
    keyboardActivation()
    expect(onConfirm).toHaveBeenCalledTimes(1)
    render(true)
    keyboardActivation()
    expect(onConfirm).toHaveBeenCalledTimes(1);expect(button.disabled).toBe(true)
  }finally{act(()=>root.unmount());host.remove()}
})
