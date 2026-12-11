// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { handleRemoteBack } from '../lib/remoteNav'
import { BackgroundTaskProvider, BackgroundTaskTrigger, useBackgroundTasks } from './BackgroundTaskCenter'

it('restores the opener on Back and never resurrects cleared background task history', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  function Fixture() {
    const { startTask, completeTask } = useBackgroundTasks()
    return <>
      <button type="button" onClick={() => completeTask(startTask('Fixture refresh', 'Reading…'))}>Finish refresh</button>
      <button type="button" onClick={() => { startTask('Another refresh', 'Reading…') }}>Start refresh</button>
      <BackgroundTaskTrigger />
    </>
  }
  try {
    await act(async () => root.render(<BackgroundTaskProvider><Fixture /></BackgroundTaskProvider>))
    const toggle = () => host.querySelector<HTMLButtonElement>('.ds-task-btn')
    const clear = () => host.querySelector<HTMLButtonElement>('.ds-task-clear-btn')
    const pop = () => host.querySelector('.ds-task-pop')
    expect(toggle()).toBeNull()
    await act(async () => host.querySelectorAll<HTMLButtonElement>('button')[0]!.click())
    await act(async () => toggle()!.click())
    clear()!.focus()
    await act(async () => expect(handleRemoteBack()).toBe(true))
    expect(pop()).toBeNull()
    expect(document.activeElement).toBe(toggle())
    await act(async () => toggle()!.click())
    clear()!.focus()
    await act(async () => clear()!.click())
    expect(pop()).toBeNull()
    expect(document.activeElement).toBe(toggle())
    await act(async () => host.querySelectorAll<HTMLButtonElement>('button')[1]!.click())
    expect(pop()).toBeNull()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false')
    await act(async () => toggle()!.click())
    expect(pop()?.textContent).toContain('Another refresh')
    expect(pop()?.textContent).not.toContain('Fixture refresh')

    await act(async () => host.querySelectorAll<HTMLButtonElement>('button')[0]!.click())
    clear()!.focus()
    await act(async () => clear()!.click())
    expect(pop()?.textContent).toContain('Another refresh')
    expect(pop()?.textContent).not.toContain('Fixture refresh')
    expect(document.activeElement).toBe(toggle())
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
