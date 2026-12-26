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
