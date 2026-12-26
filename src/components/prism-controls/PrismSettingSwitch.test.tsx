// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { PrismSettingSwitch } from './PrismSettingSwitch'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true

test('has distinct accessible name and description, native controlled action and form ownership',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const change=vi.fn()
  const render=(checked:boolean,disabled=false)=>act(()=>root.render(<form>
    <PrismSettingSwitch label="Notifications" description="Banners and sounds" checked={checked}
      disabled={disabled} name="notifications" onCheckedChange={change}/>
  </form>))
  try {
    render(false)
    const button=host.querySelector<HTMLButtonElement>('button[role=switch]')!
    expect(button.type).toBe('button')
    expect(document.getElementById(button.getAttribute('aria-labelledby')!)?.textContent).toBe('Notifications')
    expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toBe('Banners and sounds')
    expect(host.querySelector('label')?.htmlFor).toBe(button.id)
    expect(new FormData(host.querySelector('form')!).has('notifications')).toBe(false)
    act(()=>button.click())
    expect(change).toHaveBeenCalledExactlyOnceWith(true)
    expect(button.getAttribute('aria-checked')).toBe('false')
    render(true)
    expect(button.getAttribute('aria-checked')).toBe('true')
    expect(new FormData(host.querySelector('form')!).get('notifications')).toBe('on')
    render(true,true)
    expect(new FormData(host.querySelector('form')!).has('notifications')).toBe(false)
    act(()=>button.click())
    expect(change).toHaveBeenCalledTimes(1)
  } finally { act(()=>root.unmount());host.remove() }
})

test('size and appearance adapter exposes real upstream proportions, not a readiness claim',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const lens=vi.fn(()=>null)
  try {
    act(()=>root.render(<PrismSettingSwitch size="lg" label="Sound" checked onCheckedChange={()=>{}}
      labelSide="left" renderLens={lens}/>))
    expect(lens).toHaveBeenCalledWith(expect.objectContaining({pressed:false,dragging:false,position:1,
      width:81*36/60,height:51*36/60,lensWidth:81*36/60*1.55,lensHeight:51*36/60*1.55}))
    expect(host.querySelector('[data-label-side]')?.getAttribute('data-label-side')).toBe('left')
    expect(host.querySelector('[data-glass-ready]')).toBeNull()
  } finally {act(()=>root.unmount());host.remove()}
})

test('disabled settings retain their native checked state, never admit a lens or form write, and cannot activate',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const change=vi.fn();const lens=vi.fn(()=>null)
  try{
    act(()=>root.render(<form>
      <PrismSettingSwitch label="Unavailable off" checked={false} disabled name="off" onCheckedChange={change} renderLens={lens}/>
      <PrismSettingSwitch label="Unavailable on" checked disabled name="on" onCheckedChange={change} renderLens={lens}/>
      <button type="button">Next available</button>
    </form>))
    const [off,on]=Array.from(host.querySelectorAll<HTMLButtonElement>('button[role=switch]'))
    if(!off||!on)throw new Error('Expected two real disabled controls')
    expect(off.disabled).toBe(true);expect(on.disabled).toBe(true)
    expect(off.getAttribute('aria-checked')).toBe('false');expect(on.getAttribute('aria-checked')).toBe('true')
    expect(host.querySelector('[data-glass-host]')).toBeNull()
    expect(lens).not.toHaveBeenCalled()
    act(()=>{off.click();on.click()})
    expect(change).not.toHaveBeenCalled()
    const data=new FormData(host.querySelector('form')!)
    expect(data.has('off')).toBe(false);expect(data.has('on')).toBe(false)
  }finally{act(()=>root.unmount());host.remove()}
})
