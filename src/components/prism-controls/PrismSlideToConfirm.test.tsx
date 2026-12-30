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

test('registered scene optics are opt-in on the native thumb and keep a first-party fallback face',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  const props={hintId:'slide-help',label:'Archive',confirmLabel:'Confirm archive',slideLabel:'Slide',releaseLabel:'Release',onConfirm:vi.fn()}
  const source=document.createElement('canvas');source.width=source.height=8
  const controller=new AbortController()
  const scene={source,bounds:{left:0,top:0,width:8,height:8},revision:1,signal:controller.signal,isCurrent:()=>!controller.signal.aborted}
  try{
    act(()=>root.render(<><p id="slide-help">Enter twice</p><PrismSlideToConfirm {...props}/></>))
    expect(host.querySelector('button')?.classList.contains('kp-scene-host')).toBe(false)
    expect(host.querySelector('.kp-scene-face')).toBeNull()
    act(()=>root.render(<><p id="slide-help">Enter twice</p><PrismSlideToConfirm {...props} optical={{scene:null}}/></>))
    expect(host.querySelector('button')?.classList.contains('kp-scene-host')).toBe(true)
    expect(host.querySelector('.kp-scene-face')).not.toBeNull()
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Archive')
    expect(host.querySelector('[data-inline-confirm]')).toBeNull()
    expect(host.querySelector('canvas[data-optical-ready]')).toBeNull()
    act(()=>root.render(<><p id="slide-help">Enter twice</p><PrismSlideToConfirm {...props} optical={{scene}}/></>))
    expect(host.querySelector('button')?.classList.contains('kp-scene-host')).toBe(true)
    expect(host.querySelector('.kp-scene-face')).not.toBeNull()
    expect(host.querySelector('canvas[data-optical-ready]')).toBeNull()
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Archive')
    act(()=>root.render(<><p id="slide-help">Enter twice</p><PrismSlideToConfirm {...props} disabled optical={{scene}}/></>))
    expect(host.querySelector('button')?.disabled).toBe(true)
    expect(host.querySelector('button')?.classList.contains('kp-scene-host')).toBe(false)
    expect(host.querySelector('[data-inline-confirm]')).toBeNull()
    expect(host.querySelector('.kp-scene-face')).toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('partial pointer travel advances thumb and highlight from one native travel span',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  const pointer=(type:string,x:number)=>{
    const event=new Event(type,{bubbles:true,cancelable:true})
    Object.defineProperties(event,{pointerId:{value:7},isPrimary:{value:true},button:{value:0},clientX:{value:x},clientY:{value:12}})
    return event
  }
  try{
    act(()=>root.render(<><p id="slide-help">Enter twice</p><PrismSlideToConfirm hintId="slide-help" label="Archive" confirmLabel="Confirm" slideLabel="Slide" releaseLabel="Release" onConfirm={vi.fn()}/></>))
    const button=host.querySelector('button')!
    const track=button.parentElement!
    Object.defineProperty(track,'clientWidth',{configurable:true,value:248})
    Object.defineProperty(button,'setPointerCapture',{configurable:true,value:vi.fn()})
    act(()=>button.dispatchEvent(pointer('pointerdown',100)))
    act(()=>button.dispatchEvent(pointer('pointermove',200)))
    expect(track.dataset.progress).toBe('active')
    expect(button.style.insetInlineStart).toContain('0.5')
    expect(track.style.getPropertyValue('--sweep')).toContain('0.5')
  }finally{act(()=>root.unmount());host.remove()}
})

test('pointer capture retires on cancel, disabled, changed outcome and unmount',()=>{
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host),onConfirm=vi.fn(),release=vi.fn()
 const props={hintId:'help',label:'Send',confirmLabel:'Confirm',slideLabel:'Send',releaseLabel:'Release',onConfirm}
 const pointer=(type:string,id:number)=>{
  const event=new Event(type,{bubbles:true,cancelable:true})
  Object.defineProperties(event,{pointerId:{value:id},isPrimary:{value:true},button:{value:0},clientX:{value:100},clientY:{value:12}})
  return event
 }
 const render=(disabled=false,outcome?:'pending'|'success')=>act(()=>root.render(<PrismSlideToConfirm {...props} disabled={disabled}
   outcome={outcome?{state:outcome,label:outcome==='pending'?'Sending':'Sent'}:undefined}/>))
 try{
  render()
  let button=host.querySelector('button')!
  Object.defineProperty(button,'setPointerCapture',{configurable:true,value:vi.fn()})
  Object.defineProperty(button,'hasPointerCapture',{configurable:true,value:()=>true})
  Object.defineProperty(button,'releasePointerCapture',{configurable:true,value:release})
  const begin=()=>{Object.defineProperty(button.parentElement!,'clientWidth',{configurable:true,value:248});act(()=>button.dispatchEvent(pointer('pointerdown',9)))}
  begin();act(()=>button.dispatchEvent(pointer('pointercancel',9)))
  expect(release).toHaveBeenCalledWith(9)
  render();button=host.querySelector('button')!
  Object.defineProperty(button,'setPointerCapture',{configurable:true,value:vi.fn()})
  Object.defineProperty(button,'hasPointerCapture',{configurable:true,value:()=>true})
  Object.defineProperty(button,'releasePointerCapture',{configurable:true,value:release})
  begin();render(true)
  expect(release).toHaveBeenCalledTimes(2)
  render();button=host.querySelector('button')!
  Object.defineProperty(button,'setPointerCapture',{configurable:true,value:vi.fn()})
  Object.defineProperty(button,'hasPointerCapture',{configurable:true,value:()=>true})
  Object.defineProperty(button,'releasePointerCapture',{configurable:true,value:release})
  begin();render(false,'pending')
  expect(release).toHaveBeenCalledTimes(3)
  render();button=host.querySelector('button')!
  Object.defineProperty(button,'setPointerCapture',{configurable:true,value:vi.fn()})
  Object.defineProperty(button,'hasPointerCapture',{configurable:true,value:()=>true})
  Object.defineProperty(button,'releasePointerCapture',{configurable:true,value:release})
  begin();act(()=>root.unmount())
  expect(release).toHaveBeenCalledTimes(4)
 }finally{host.remove()}
})

test('controlled sending and completion retain the button, announce status and reject repeat activation',()=>{
 const host=document.createElement('div'); document.body.append(host)
 const root=createRoot(host),run=vi.fn()
 const render=(state?:'pending'|'success')=>act(()=>root.render(<PrismSlideToConfirm
  label="Send" hintId="help" slideLabel="Send" confirmLabel="Confirm" releaseLabel="Release"
  outcome={state?{state,label:state==='pending'?'Sending':'Sent'}:undefined} onConfirm={run}/>))
 try{
  render()
  const button=host.querySelector('button')!
  for(const phase of ['pending','success'] as const){
   render(phase)
   expect(host.querySelector('button')).toBe(button)
   expect(button.getAttribute('aria-disabled')).toBe('true')
   expect(host.querySelector('[role=status]')?.textContent).toBe(phase==='pending'?'Sending':'Sent')
   act(()=>button.click());act(()=>button.click())
   expect(run).not.toHaveBeenCalled()
  }
  render()
  act(()=>button.click());act(()=>button.click())
  expect(run).toHaveBeenCalledTimes(1)
 }finally{act(()=>root.unmount());host.remove()}
})

test('same owner retains a gesture and replacement cannot inherit drag or confirmation',()=>{
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host),a=vi.fn(),b=vi.fn(),release=vi.fn()
 const render=(key:string,run:()=>void)=>act(()=>root.render(<PrismSlideToConfirm hintId="hint" occurrenceAuthority={key}
  label="Send" slideLabel="Send" confirmLabel="Confirm" releaseLabel="Release" onConfirm={()=>run()}/>))
 try{
  render('a',a)
  const target=host.querySelector('button')!
  Object.defineProperty(target.parentElement!,'clientWidth',{value:248})
  Object.assign(target,{setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:release})
  const fire=(type:string,x:number,id=7)=>act(()=>{
    const event=new Event(type,{bubbles:true,cancelable:true})
    Object.assign(event,{pointerId:id,isPrimary:true,button:0,clientX:x,clientY:0})
    target.dispatchEvent(event)
  })
  fire('pointerdown',0);render('a',a);fire('pointerup',200,8)
  expect(release).not.toHaveBeenCalled()
  render('b',b);expect(release).toHaveBeenCalledWith(7)
  render('a',a);fire('pointerup',200)
  expect(a).not.toHaveBeenCalled();expect(b).not.toHaveBeenCalled()
  act(()=>target.click());render('b',b);act(()=>target.click())
  expect(b).not.toHaveBeenCalled()
  fire('pointerdown',0);render('b',b);fire('pointerup',200)
  expect(b).toHaveBeenCalledTimes(1)
 }finally{act(()=>root.unmount());host.remove()}
})

test('Promise confirmation stays pending, announces success, and returns to an accessible error state on rejection', async()=>{
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host)
 let resolveFirst!:()=>void, resolveSecond!:()=>void
 const first=new Promise<void>(resolve=>{resolveFirst=resolve})
 const second=new Promise<void>(resolve=>{resolveSecond=resolve})
 const onConfirm=vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second)
 const onConfirmError=vi.fn()
 const render=()=>act(()=>root.render(<PrismSlideToConfirm
  hintId="help" label="Send" confirmLabel="Confirm" slideLabel="Slide to send" releaseLabel="Release"
  pendingLabel="Sending" successLabel="Sent" errorLabel="Could not send" onConfirm={onConfirm} onConfirmError={onConfirmError}/>))
 const keyboardActivate=(button:HTMLButtonElement)=>act(()=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:0})))
 try{
  render()
  const button=host.querySelector('button')!
  keyboardActivate(button);keyboardActivate(button)
  expect(onConfirm).toHaveBeenCalledTimes(1)
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(host.querySelector('[role=status]')?.textContent).toBe('Sending')
  keyboardActivate(button)
  expect(onConfirm).toHaveBeenCalledTimes(1)
  await act(async()=>{resolveFirst();await first})
  expect(button.getAttribute('aria-busy')).toBeNull()
  expect(host.querySelector('[role=status]')?.textContent).toBe('Sent')
  expect(button.getAttribute('aria-label')).toBe('Sent')
  expect((host.querySelector('.kitTrack') as HTMLElement|null)?.dataset.outcome).toBe('success')
 }finally{act(()=>root.unmount());host.remove()}

 const errorHost=document.createElement('div');document.body.append(errorHost)
 const errorRoot=createRoot(errorHost)
 const retry=vi.fn().mockReturnValueOnce(Promise.reject(new Error('offline'))).mockReturnValueOnce(second)
 const failed=vi.fn()
 try{
  act(()=>errorRoot.render(<PrismSlideToConfirm
   hintId="help" label="Send" confirmLabel="Confirm" slideLabel="Slide to send" releaseLabel="Release"
   pendingLabel="Sending" successLabel="Sent" errorLabel="Could not send" onConfirm={retry} onConfirmError={failed}/>))
  const button=errorHost.querySelector('button')!
  keyboardActivate(button);keyboardActivate(button)
  await act(async()=>{await Promise.resolve();await Promise.resolve()})
  expect(button.getAttribute('aria-busy')).toBeNull()
  expect(button.getAttribute('aria-label')).toBe('Could not send')
  expect(errorHost.querySelector('[role=status]')?.textContent).toBe('Could not send')
  expect(failed).toHaveBeenCalledTimes(1)
  keyboardActivate(button);keyboardActivate(button)
  expect(retry).toHaveBeenCalledTimes(2)
  expect(button.getAttribute('aria-busy')).toBe('true')
  await act(async()=>{resolveSecond();await second})
  expect(errorHost.querySelector('[role=status]')?.textContent).toBe('Sent')
 }finally{act(()=>errorRoot.unmount());errorHost.remove()}
})

test('settlement after unmount is ignored without an unhandled rejection', async()=>{
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host)
 let reject!: (error:Error)=>void
 const pending=new Promise<void>((_resolve,rejectPromise)=>{reject=rejectPromise})
 const onConfirmError=vi.fn()
 act(()=>root.render(<PrismSlideToConfirm hintId="help" label="Send" confirmLabel="Confirm" slideLabel="Slide" releaseLabel="Release" onConfirm={()=>pending} onConfirmError={onConfirmError}/>))
 const button=host.querySelector('button')!
 act(()=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:0})))
 act(()=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:0})))
 expect(button.getAttribute('aria-busy')).toBe('true')
 act(()=>root.unmount())
 await act(async()=>{reject(new Error('late'));await pending.catch(()=>undefined)})
 expect(onConfirmError).not.toHaveBeenCalled()
 host.remove()
})
