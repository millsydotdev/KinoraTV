// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, expect, vi } from 'vitest'
import { PrismActionButton, PrismAsyncActionButton, PrismButton, PrismButtonGroup, PrismSwitch } from './PrismControls'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('uses real buttons, preserves the controlled switch contract, and blocks disabled actions', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const toggle = vi.fn()
  const play = vi.fn()
  const render = (checked: boolean) => act(() => root.render(
    <PrismButtonGroup aria-label="Playback">
      <PrismSwitch label="Subtitles" checked={checked} onCheckedChange={toggle} />
      <PrismButton disabled onClick={play}>Unavailable</PrismButton>
    </PrismButtonGroup>,
  ))
  try {
    render(false)
    const target = host.querySelector<HTMLButtonElement>('button[role=switch]')!
    expect(host.querySelector('[role=group]')?.getAttribute('aria-label')).toBe('Playback')
    expect(target.textContent).toBe('Subtitles')
    expect(target.getAttribute('aria-checked')).toBe('false')
    act(() => target.click())
    expect(toggle).toHaveBeenCalledExactlyOnceWith(true)
    expect(target.getAttribute('aria-checked')).toBe('false')
    render(true)
    expect(document.body.contains(target)).toBe(true)
    expect(target.getAttribute('aria-checked')).toBe('true')
    act(() => host.querySelector<HTMLButtonElement>('button:disabled')!.click())
    expect(play).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('pending action blocks activation without removing focus and announces owner-supplied status', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const action = vi.fn()
  const render = (pending: boolean) => act(() => root.render(
    <PrismActionButton state={pending ? 'pending' : 'ready'} message={pending ? 'Waiting for TV' : ''}
      onAction={action}>Play</PrismActionButton>,
  ))
  try {
    render(false)
    const target = host.querySelector('button')!
    target.focus()
    act(() => target.click())
    render(true)
    expect(document.activeElement).toBe(target)
    expect(target.getAttribute('aria-busy')).toBe('true')
    expect(host.querySelector('[role=status]')?.textContent).toBe('Waiting for TV')
    act(() => target.click())
    expect(action).toHaveBeenCalledTimes(1)
    render(false)
    act(() => target.click())
    expect(action).toHaveBeenCalledTimes(2)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('real promise action blocks duplicates, reflects rejection and retry, keeps owner focus, and never succeeds from time alone',async()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const failures=vi.fn()
  let fulfill:()=>void=()=>{},reject:(error:unknown)=>void=()=>{}
  const action=vi.fn(()=>new Promise<void>((resolve,fail)=>{fulfill=resolve;reject=fail}))
  const render=(key=0)=>act(()=>root.render(<PrismAsyncActionButton onAction={action} onActionError={failures} resetKey={key}
    pendingLabel="Requesting" successLabel="Acknowledged" errorLabel="Retry" pendingMessage="Waiting for TV" successMessage="Owner confirmed" errorMessage="Owner refused">Request</PrismAsyncActionButton>))
  try{
    render();const button=host.querySelector('button')!;button.focus()
    act(()=>{button.click();button.click()});expect(action).toHaveBeenCalledTimes(1)
    expect(button.getAttribute('aria-busy')).toBe('true');expect(button.textContent).toBe('Requesting');expect(document.activeElement).toBe(button)
    expect(host.querySelector('.kp-action-spinner')).not.toBeNull()
    await act(async()=>reject(new Error('authored rejection')))
    expect(button.textContent).toBe('Retry');expect(failures).toHaveBeenCalledTimes(1);expect(document.activeElement).toBe(button)
    act(()=>button.click());expect(action).toHaveBeenCalledTimes(2)
    await act(async()=>fulfill());expect(button.textContent).toBe('Acknowledged');expect(button.getAttribute('aria-disabled')).toBe('true')
    act(()=>button.click());expect(action).toHaveBeenCalledTimes(2)
    render(1);expect(button.textContent).toBe('Request');expect(button.getAttribute('aria-disabled')).toBeNull()
    act(()=>button.click());expect(action).toHaveBeenCalledTimes(3)
    const stale=fulfill;render(2)
    await act(async()=>stale());expect(button.textContent).toBe('Request');expect(document.activeElement).toBe(button)
  }finally{act(()=>root.unmount());host.remove()}
})

test('the two resting optical faces share a single native action and retire on pending', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const run = vi.fn()
  const scene = {source:document.createElement('canvas'),signal:new AbortController().signal,
    bounds:{left:0,top:0,width:320,height:120},revision:1,isCurrent:()=>true}
  const show = (state: 'ready'|'pending') => act(() => root.render(
    <PrismActionButton restingOptics={{scene}} state={state} message="" onAction={run}>Deploy</PrismActionButton>))
  try {
    show('ready')
    expect(host.querySelectorAll('button')).toHaveLength(1)
    const button = host.querySelector('button')!
    for (const part of ['face','glyph']) {
      expect(button.querySelector('.kp-action-'+part+' > .kp-scene-face')?.getAttribute('aria-hidden')).toBe('true')
    }
    button.click()
    show('pending')
    expect(host.querySelector('button')).toBe(button)
    expect(button.querySelector('.kp-scene-face')).toBeNull()
    button.click()
    expect(run).toHaveBeenCalledTimes(1)
  } finally { act(()=>root.unmount()); host.remove() }
})

test('tinted action owns a single connected decoration and releases it when disabled or busy',()=>{
  const host=document.createElement('div')
  document.body.append(host)
  const root=createRoot(host)
  const scene={source:document.createElement('canvas'),signal:new AbortController().signal,
    bounds:{left:0,top:0,width:320,height:120},revision:1,isCurrent:()=>true}
  const draw=(pending=false,disabled=false)=>act(()=>root.render(
    <PrismActionButton restingOptics={{scene,material:'hybrid',edgeFamily:'button',profile:'action-tint-dark',tint:[10,108,255]}}
      disabled={disabled} state={pending?'pending':'ready'} message="" onAction={()=>{}}>Send</PrismActionButton>))
  try{
    draw()
    const trigger=host.querySelector('button')!
    expect(trigger.querySelectorAll('.kp-scene-face')).toHaveLength(1)
    expect(trigger.querySelector(':scope > .kp-scene-face')?.getAttribute('aria-hidden')).toBe('true')
    draw(false,true)
    expect(trigger.querySelector('.kp-scene-face')).toBeNull()
    draw(true)
    expect(host.querySelector('button')).toBe(trigger)
    expect(trigger.querySelector('.kp-scene-face')).toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('opted-in feedback keeps a single optical owner and forwards only the first action',async()=>{
  const host=document.createElement('div')
  document.body.append(host)
  const root=createRoot(host)
  const scene={source:document.createElement('canvas'),signal:new AbortController().signal,
    bounds:{left:0,top:0,width:320,height:120},revision:1,isCurrent:()=>true}
  let finish!:()=>void
  const run=vi.fn(()=>new Promise<void>(ok=>{finish=ok}))
  const show=(resetKey:number)=>act(()=>root.render(
    <PrismAsyncActionButton resetKey={resetKey} feedbackOptics restingOptics={{scene,material:'hybrid',edgeFamily:'button',profile:'action-tint-dark',tint:[10,108,255]}}
      pendingMessage="Sending" successMessage="Delivered" errorMessage="Failed" pendingLabel="Sending" successLabel="Delivered"
      onAction={run}>Send message</PrismAsyncActionButton>))
  try{
    show(1)
    const owner=host.querySelector('button')!
    const plane=owner.querySelector('.kp-scene-face')
    expect(plane).not.toBeNull()
    owner.focus()
    await act(async()=>{owner.click();owner.click()})
    expect(owner.dataset.actionFeedback).toBe('pending')
    expect(owner.querySelector('.kp-scene-face')).toBe(plane)
    expect(owner.querySelector('.kp-action-reserve')?.getAttribute('aria-hidden')).toBe('true')
    expect(owner.getAttribute('aria-busy')).toBe('true')
    await act(async()=>{finish()})
    expect(owner.dataset.actionFeedback).toBe('success')
    expect(host.querySelector('[role=status]')?.textContent).toBe('Delivered')
    expect(owner.querySelector('.kp-scene-face')).toBe(plane)
    expect(document.activeElement).toBe(owner)
    act(()=>owner.click())
    expect(run).toHaveBeenCalledTimes(1)
    show(2)
    expect(owner.dataset.actionFeedback).toBeUndefined()
    expect(owner.getAttribute('aria-disabled')).toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})
