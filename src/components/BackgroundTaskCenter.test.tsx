// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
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

it('restores generic owned receipts, keeps an unconfirmed stored-running record, and clears only finished history', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const saved = new Map<string, string>()
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (key.startsWith('kinora.')) saved.set(key, localStorage.getItem(key)!)
  }
  // Keep this fixture isolated from other profile histories.
  for (const key of saved.keys()) localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1', JSON.stringify([
    { id: 'owned', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
    { id: 'guest', name: 'Guest', avatarColor: '#2580cb', avatarIcon: 'user', isKids: false, createdAt: 2 },
  ]))
  localStorage.setItem('kinora.active_profile.v1', 'owned')
  const host = document.createElement('div')
  document.body.appendChild(host)
  let root = createRoot(host)
  let api!: ReturnType<typeof useBackgroundTasks>
  function Fixture() {
    api = useBackgroundTasks()
    return <BackgroundTaskTrigger />
  }
  const mount = () => act(async () => root.render(<ProfileProvider><BackgroundTaskProvider><Fixture /></BackgroundTaskProvider></ProfileProvider>))
  try {
    await mount()
    await act(async () => {
      api.completeTask(api.startTask('Private folder name', 'Private path', undefined, 'profile', 'local-scan'), 'Private source URL', 2)
      api.startTask('Private recording name', 'Private channel', undefined, 'profile', 'recording-start')
    })
    const bytes = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .filter(key => key.startsWith('kinora.task_receipt.v1.')).map(key => localStorage.getItem(key)).join('')
    expect(bytes).not.toContain('Private')
    expect(bytes).toContain('local-scan')
    await act(async () => root.unmount())
    root = createRoot(host)
    await mount()
    expect(api.tasks.map(task => task.status).sort()).toEqual(['completed', 'unconfirmed'])
    expect(api.activeTasks).toHaveLength(0)
    expect(api.tasks.map(task => task.name)).not.toContain('Private folder name')
    expect(api.tasks.find(task => task.receiptKind === 'local-scan')?.warningCount).toBe(2)
    const realRemove = localStorage.removeItem.bind(localStorage)
    const refusal = vi.spyOn(localStorage, 'removeItem').mockImplementation(key => {
      if (key.startsWith('kinora.task_receipt.v1.')) throw Error('fixture removal refused')
      realRemove(key)
    })
    try {
      await act(async () => expect(api.clearCompleted()).toBe(false))
      expect(api.historyUnavailable).toBe(true)
      expect(api.tasks).toHaveLength(2)
    } finally { refusal.mockRestore() }
    await act(async () => expect(api.clearCompleted()).toBe(true))
    expect(api.historyUnavailable).toBe(false)
    await act(async () => root.unmount())
    root = createRoot(host)
    await mount()
    expect(api.tasks).toHaveLength(1)
    expect(api.tasks[0]?.status).toBe('unconfirmed')
    expect(api.tasks[0]?.result).toContain('not confirmed in this window')
    expect(api.tasks[0]?.pendingReceipt).toBe(true)
    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === text)!
    expect(button('Clear finished')).toBeUndefined()
    await act(async () => button('Check saved receipt').click())
    expect(host.textContent).toContain('still has no confirmed outcome')
    await act(async () => button('Forget receipt').click())
    expect(host.textContent).toContain('does not stop or cancel')
    await act(async () => button('Keep receipt').click())
    expect(api.tasks).toHaveLength(1)
    await act(async () => button('Forget receipt').click())
    await act(async () => button('Confirm forget receipt').click())
    expect(api.tasks).toHaveLength(0)
    expect(Array.from({length: localStorage.length}, (_, i) => localStorage.key(i)!).filter(key => key.startsWith('kinora.task_receipt.v1.'))).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    for (const key of keys) if (key.startsWith('kinora.')) localStorage.removeItem(key)
    for (const [key, value] of saved) localStorage.setItem(key, value)
    vi.unstubAllGlobals()
  }
})

it('retires private A-B-A requests and stale callbacks even when the initial write was refused', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const saved = new Map<string, string>()
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (key.startsWith('kinora.')) saved.set(key, localStorage.getItem(key)!)
  }
  for (const key of saved.keys()) localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1', JSON.stringify([
    { id: 'owned', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
    { id: 'guest', name: 'Guest', avatarColor: '#2580cb', avatarIcon: 'user', isKids: false, createdAt: 2 },
  ]))
  localStorage.setItem('kinora.active_profile.v1', 'owned')
  const host = document.createElement('div')
  document.body.appendChild(host)
  let root = createRoot(host)
  let api!: ReturnType<typeof useBackgroundTasks>
  let switchProfile!: (id: string) => void
  let captureFeedback!: () => () => boolean
  function Fixture() {
    api = useBackgroundTasks()
    switchProfile = useProfiles().switchProfile
    captureFeedback = useProfileFeedbackOwner()
    return <BackgroundTaskTrigger />
  }
  const mount = () => act(async () => root.render(<ProfileProvider><BackgroundTaskProvider><Fixture /></BackgroundTaskProvider></ProfileProvider>))
  try {
    await mount()
    const oldApi = api
    const oldFeedback = captureFeedback()
    expect(oldFeedback()).toBe(true)
    let savedId = '', refusedId = ''
    await act(async () => {
      savedId = oldApi.startTask('Private first title', 'Private original step', undefined, 'profile', 'playlist-refresh')
      const real = localStorage.setItem.bind(localStorage)
      const denied = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key.startsWith('kinora.task_receipt.v1.')) throw Error('storage refused')
        real(key, value)
      })
      try {
        refusedId = oldApi.startTask('Private second title', 'Private other step', undefined, 'profile', 'recording-start')
      } finally { denied.mockRestore() }
    })
    expect(api.tasks.find(t => t.id === refusedId)?.receiptSaved).toBe(false)
    await act(async () => switchProfile('guest'))
    expect(api.tasks).toHaveLength(0)
    expect(oldFeedback()).toBe(false)
    await act(async () => switchProfile('owned'))
    expect(oldFeedback()).toBe(false)
    expect(captureFeedback()()).toBe(true)
    await act(async () => {
      oldApi.updateTask(savedId, { stage: 'retired sensitive progress', progress: 99 })
      oldApi.completeTask(savedId, 'retired sensitive success')
      oldApi.completeTask(refusedId, 'retired sensitive failure')
      expect(oldApi.clearCompleted()).toBe(false)
      oldApi.startTask('stale private new name', 'stale', undefined, 'profile', 'local-scan')
    })
    expect(api.tasks.map(t => t.status)).toEqual(['unconfirmed', 'unconfirmed'])
    expect(JSON.stringify(api.tasks)).not.toContain('Private')
    expect(JSON.stringify(api.tasks)).not.toContain('retired sensitive')
    const rowKey = `kinora.task_receipt.v1.${savedId}.owned`
    expect(JSON.parse(localStorage.getItem(rowKey)!).status).toBe('running')
    await act(async () => expect(api.clearCompleted()).toBe(true))
    expect(localStorage.getItem(rowKey)).not.toBeNull()
    await act(async () => root.unmount())
    root = createRoot(host)
    await mount()
    expect(api.tasks.map(t => t.status)).toEqual(['unconfirmed'])
    expect(api.tasks[0]?.pendingReceipt).toBe(true)
    const pending = JSON.parse(localStorage.getItem(rowKey)!)
    localStorage.setItem(rowKey, JSON.stringify({...pending, status: 'completed', completedAt: pending.startedAt + 1}))
    await act(async () => expect(api.forgetPendingReceipt(savedId)).toBe(false))
    expect(localStorage.getItem(rowKey)).not.toBeNull()
    await act(async () => expect(api.recheckPendingReceipt(savedId)).toBe(true))
    expect(api.tasks[0]?.status).toBe('completed')
    expect(api.tasks[0]?.pendingReceipt).toBe(false)
    // Registry authority is revoked while the same visible profile id is still rendered.
    localStorage.setItem('kinora.active_profile.v1', 'not-a-profile')
    await act(async () => window.dispatchEvent(new StorageEvent('storage', {key:'kinora.active_profile.v1'})))
    expect(host.querySelector('.ds-task-item')).toBeNull()
    expect(api.tasks).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    for (const key of keys) if (key.startsWith('kinora.')) localStorage.removeItem(key)
    for (const [key, value] of saved) localStorage.setItem(key, value)
    vi.unstubAllGlobals()
  }
})
