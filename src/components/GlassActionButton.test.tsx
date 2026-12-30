// @vitest-environment happy-dom
import {act, StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,it,vi} from 'vitest'
import {GlassActionButton} from './GlassActionButton'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

function setup(node:React.ReactNode){
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host);act(()=>root.render(node))
 return {host,render:(next:React.ReactNode)=>act(()=>root.render(next)),close:()=>{act(()=>root.unmount());host.remove()}}
}

it('resolves in StrictMode and announces the pending and success states',async()=>{
 let finish!:()=>void
 const action=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve}))
 const {host,close}=setup(<StrictMode><GlassActionButton label="Save" icon="check" onClick={action} pendingLabel="Saving" successLabel="Saved" /></StrictMode>)
 try{
  const button=host.querySelector('button')!
  act(()=>button.click())
  expect(button.disabled).toBe(true)
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(host.querySelector('[role=status]')?.textContent).toBe('Saving')
  await act(async()=>{finish();await Promise.resolve()})
  expect(button.disabled).toBe(false)
  expect(button.dataset.kinoraActionState).toBe('success')
  expect(host.querySelector('[role=status]')?.textContent).toBe('Saved')
 }finally{close()}
})

it('announces rejection, returns to idle and permits a retry',async()=>{
 const failure=new Error('save failed')
 const action=vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined)
 const onActionError=vi.fn()
 const {host,close}=setup(<GlassActionButton label="Save" icon="check" onClick={action} errorLabel="Try again" onActionError={onActionError} />)
 try{
  const button=host.querySelector('button')!
  await act(async()=>{button.click();await Promise.resolve();await Promise.resolve()})
  expect(button.dataset.kinoraActionState).toBe('idle')
  expect(host.querySelector('[role=status]')?.textContent).toBe('Try again')
  expect(onActionError).toHaveBeenCalledExactlyOnceWith(failure)
  await act(async()=>{button.click();await Promise.resolve();await Promise.resolve()})
  expect(button.dataset.kinoraActionState).toBe('success')
  expect(action).toHaveBeenCalledTimes(2)
 }finally{close()}
})

it('ignores rapid repeated activation while pending',async()=>{
 let finish!:()=>void
 const action=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve}))
 const {host,close}=setup(<GlassActionButton label="Save" icon="check" onClick={action} />)
 try{
  const button=host.querySelector('button')!
  act(()=>{button.click();button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))})
  expect(action).toHaveBeenCalledTimes(1)
  await act(async()=>{finish();await Promise.resolve()})
 }finally{close()}
})

it('preserves disabled, type, form, name, value and accessible native attributes',()=>{
 const form=document.createElement('form');form.id='playlist-form';document.body.append(form)
 const action=vi.fn()
 const {host,close}=setup(<GlassActionButton label="Import" icon="check" onClick={action} disabled type="submit" form="playlist-form" name="action" value="import" aria-label="Import playlist" data-owner="source" />)
 try{
  const button=host.querySelector('button')!
  expect(button.disabled).toBe(true);expect(button.type).toBe('submit');expect(button.form).toBe(form)
  expect(button.name).toBe('action');expect(button.value).toBe('import')
  expect(button.getAttribute('aria-label')).toBe('Import playlist');expect(button.dataset.owner).toBe('source')
  act(()=>button.click());expect(action).not.toHaveBeenCalled()
 }finally{close();form.remove()}
})

it('submits once after a successful promise and never before it lands',async()=>{
 const form=document.createElement('form');form.id='action-form';document.body.append(form)
 const submitted=vi.fn(event=>event.preventDefault());form.addEventListener('submit',submitted)
 let finish!:()=>void
 const {host,close}=setup(<GlassActionButton label="Save" icon="check" onClick={()=>new Promise<void>(resolve=>{finish=resolve})} type="submit" form="action-form" name="commit" value="save" />)
 try{
  const button=host.querySelector('button')!
  act(()=>button.click())
  expect(submitted).not.toHaveBeenCalled()
  await act(async()=>{finish();await Promise.resolve();await Promise.resolve()})
  expect(submitted).toHaveBeenCalledTimes(1)
  expect((submitted.mock.calls[0]?.[0] as SubmitEvent).submitter).toBe(button)
 }finally{close();form.remove()}
})

it('does not override a disabled change while a submit action is pending',async()=>{
 const form=document.createElement('form');form.id='disabled-action-form';document.body.append(form)
 const submitted=vi.fn(event=>event.preventDefault());form.addEventListener('submit',submitted)
 let finish!:()=>void
 const action=()=>new Promise<void>(resolve=>{finish=resolve})
 const render=(disabled:boolean)=><GlassActionButton label="Save" icon="check" onClick={action} type="submit" form="disabled-action-form" disabled={disabled}/>
 const {host,render:rerender,close}=setup(render(false))
 try{
  act(()=>host.querySelector('button')!.click())
  rerender(render(true))
  await act(async()=>{finish();await Promise.resolve();await Promise.resolve()})
  expect(host.querySelector('button')?.disabled).toBe(true)
  expect(submitted).not.toHaveBeenCalled()
 }finally{close();form.remove()}
})

it('drops a pending completion after unmount',async()=>{
 let finish!:()=>void
 const action=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve}))
 const {host,close}=setup(<GlassActionButton label="Save" icon="check" onClick={action} />)
 act(()=>host.querySelector('button')!.click())
 close()
 await act(async()=>{finish();await Promise.resolve()})
})

it('resets a landed success after resetAfter',async()=>{
 vi.useFakeTimers()
 const {host,close}=setup(<GlassActionButton label="Save" icon="check" onClick={()=>Promise.resolve()} resetAfter={25} />)
 try{
  const button=host.querySelector('button')!
  await act(async()=>{button.click();await Promise.resolve()})
  expect(button.dataset.kinoraActionState).toBe('success')
  act(()=>vi.advanceTimersByTime(25))
  expect(button.dataset.kinoraActionState).toBe('idle')
 }finally{close();vi.useRealTimers()}
})

it('drops an in-flight result when resetKey changes',async()=>{
 let finish!:()=>void
 const action=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve}))
 const render=(key:string)=><GlassActionButton label="Save" icon="check" onClick={action} resetKey={key}/>
 const {host,render:rerender,close}=setup(render('first'))
 try{
  act(()=>host.querySelector('button')!.click())
  expect(host.querySelector('button')?.disabled).toBe(true)
  rerender(render('second'))
  expect(host.querySelector('button')?.disabled).toBe(false)
  await act(async()=>{finish();await Promise.resolve()})
  expect(host.querySelector('button')?.dataset.kinoraActionState).toBe('idle')
 }finally{close()}
})

it('announces a caller-controlled error state',()=>{
 const {host,close}=setup(<GlassActionButton label="Save" icon="check" state="error" errorLabel="Save failed" onClick={()=>{}} />)
 try{expect(host.querySelector('[role=status]')?.textContent).toBe('Save failed')}finally{close()}
})

it('does not submit a different form after the button is reassociated during its action',async()=>{
 const original=document.createElement('form');original.id='original-action-form';document.body.append(original)
 const replacement=document.createElement('form');replacement.id='replacement-action-form';document.body.append(replacement)
 const originalSubmit=vi.fn(event=>event.preventDefault());original.addEventListener('submit',originalSubmit)
 const replacementSubmit=vi.fn(event=>event.preventDefault());replacement.addEventListener('submit',replacementSubmit)
 let finish!:()=>void
 const {host,close}=setup(<GlassActionButton label="Save" icon="check" onClick={()=>new Promise<void>(resolve=>{finish=resolve})} type="submit" form="original-action-form" />)
 try{
  const button=host.querySelector('button')!
  act(()=>button.click())
  button.setAttribute('form','replacement-action-form')
  await act(async()=>{finish();await Promise.resolve();await Promise.resolve()})
  expect(originalSubmit).not.toHaveBeenCalled()
  expect(replacementSubmit).not.toHaveBeenCalled()
 }finally{close();original.remove();replacement.remove()}
})
