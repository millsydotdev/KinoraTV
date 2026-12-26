// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,test,vi } from 'vitest'
import { PrismGroupedActions } from './PrismGroupedActions'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('real grouped native buttons have one hit owner, adaptive accessible label and disabled guard',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),save=vi.fn(),blocked=vi.fn()
  const render=(pressed:boolean)=>act(()=>root.render(<PrismGroupedActions label="Media actions" groups={[{id:'one',label:'Library',actions:[
    {id:'save',label:'Save',icon:'bookmark',pressed,run:save},{id:'blocked',label:'Unavailable',icon:'archive',disabled:true,run:blocked},
  ]}]}/>))
  try{
    render(false);const target=host.querySelector<HTMLButtonElement>('[aria-label=Save]')!
    expect(host.querySelectorAll('button').length).toBe(2);expect(target.getAttribute('aria-pressed')).toBe('false')
    act(()=>target.focus());expect(host.querySelector('.kp-grouped-dock-reveal')?.textContent).toBe('Save')
    act(()=>target.click());expect(save).toHaveBeenCalledTimes(1);render(true);expect(document.activeElement).toBe(target)
    expect(target.getAttribute('aria-pressed')).toBe('true')
    act(()=>host.querySelector<HTMLButtonElement>('[aria-label=Unavailable]')!.click());expect(blocked).not.toHaveBeenCalled()
  }finally{act(()=>root.unmount());host.remove()}
})
