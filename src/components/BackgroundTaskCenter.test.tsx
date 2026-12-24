// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { handleRemoteBack } from '../lib/remoteNav'
import type { TaskFeedbackDetail } from '../lib/taskFeedback'
import { ProfileProvider, useProfiles } from '../state/profiles'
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


it('keeps actual task outcomes in every feedback mode without exposing another profile’s operation references', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const priorProfiles=localStorage.getItem('kinora.profiles.v1')
  const priorActive=localStorage.getItem('kinora.active_profile.v1')
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    { id:'default',name:'Owned QA',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1 },
    { id:'qa_guest',name:'Guest QA',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2 },
  ]))
  localStorage.setItem('kinora.active_profile.v1','default')
  let ownId=''
  function Fixture({ detail }: { detail: TaskFeedbackDetail }) {
    const { startTask, completeTask, failTask, cancelTask } = useBackgroundTasks()
    const { switchProfile } = useProfiles()
    return <>
      <button id="tasks-start" type="button" onClick={() => {
        ownId=startTask('Guide request','Fetching listings…')
        completeTask(startTask('Folder scan','Indexing files…'),'0 indexed, 0 removed')
        completeTask(startTask('Guide update','Fetching guide…'), undefined, 2)
        failTask(startTask('Playlist refresh','Downloading…'),'Could not refresh playlist. Try again.')
        cancelTask(startTask('Superseded check','Waiting…'))
      }}>Start owned tasks</button>
      <button id="switch-guest" type="button" onClick={() => switchProfile('qa_guest')}>Guest</button>
      <BackgroundTaskTrigger detail={detail} />
    </>
  }
  const render = (detail: TaskFeedbackDetail) => act(async () =>
    root.render(<ProfileProvider><BackgroundTaskProvider><Fixture detail={detail} /></BackgroundTaskProvider></ProfileProvider>),
  )
  const text=()=>host.querySelector('.ds-task-pop')?.textContent??''
  try {
    await render('essential')
    await act(async () => host.querySelector<HTMLButtonElement>('#tasks-start')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    for(const outcome of ['Active','Done','Failed','Cancelled']) expect(text()).toContain(outcome)
    expect(text()).not.toContain('Fetching listings')
    expect(text()).not.toContain('0 indexed')
    expect(text()).toContain('Done with warnings')
    const badges=[...host.querySelectorAll('.ds-task-status-pill')]
    for(const [label,tone] of Object.entries({'Active':'blue','Done':'emerald','Done with warnings':'amber','Failed':'crimson','Cancelled':'slate'})){
      const badge=badges.find(n=>n.textContent===label)
      expect(badge?.classList.contains('ds-badge')).toBe(true)
      expect(badge?.classList.contains('ds-badge-'+tone)).toBe(true)
    }
    expect(text()).not.toContain('2 import warnings')
    expect(host.querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false)

    await render('detailed')
    expect(text()).toContain('Fetching listings')
    expect(text()).toContain('0 indexed, 0 removed')
    expect(text()).toContain('2 import warnings. See source details.')
    expect(text()).toContain('Could not refresh playlist')
    expect(text()).not.toContain('Indexing files')
    expect(text()).not.toContain('Waiting…')
    expect(text()).not.toContain('Operation ID:')

    await render('technical')
    expect(ownId).toMatch(/^task-/)
    expect(text()).toContain('Operation ID: '+ownId)
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(1)
    expect(text()).not.toContain('100%')

    await act(async () => host.querySelector<HTMLButtonElement>('#switch-guest')!.click())
    expect(text()).not.toContain('Operation ID:')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    if(priorProfiles===null)localStorage.removeItem('kinora.profiles.v1')
    else localStorage.setItem('kinora.profiles.v1',priorProfiles)
    if(priorActive===null)localStorage.removeItem('kinora.active_profile.v1')
    else localStorage.setItem('kinora.active_profile.v1',priorActive)
    vi.unstubAllGlobals()
  }
})


it('does not relabel an already cancelled task when its retired native reply settles', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  let api: ReturnType<typeof useBackgroundTasks>
  let id = ''
  function Fixture() {
    api = useBackgroundTasks()
    return <BackgroundTaskTrigger />
  }
  try {
    await act(async () => root.render(<BackgroundTaskProvider><Fixture /></BackgroundTaskProvider>))
    await act(async () => { id = api.startTask('Owned playlist', 'Reading…') })
    await act(async () => { api.cancelTask(id) })
    const cancelled = api!.tasks[0]
    expect(cancelled?.status).toBe('cancelled')
    await act(async () => {
      api.updateTask(id, { stage: 'Late native result' })
      api.completeTask(id, 'A retired report')
      api.failTask(id, 'A retired failure')
    })
    expect(api!.tasks[0]).toBe(cancelled)
    expect(api!.activeTasks).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
