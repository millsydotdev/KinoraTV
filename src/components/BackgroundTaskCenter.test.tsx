// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { handleRemoteBack } from '../lib/remoteNav'
import type { TaskFeedbackDetail } from '../lib/taskFeedback'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { BackgroundTaskProvider, BackgroundTaskTrigger, useBackgroundTasks } from './BackgroundTaskCenter'

it('names each running task progress bar by its visible operation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  function Fixture() {
    const { startTask } = useBackgroundTasks()
    return <>
      <button type="button" id="start-task-progress" onClick={() => {
        startTask('Playlist refresh', 'Downloading playlist…', 25)
        startTask('Guide update', 'Reading listings…', 70)
      }}>Start tasks</button>
      <BackgroundTaskTrigger />
    </>
  }
  try {
    await act(async () => root.render(<BackgroundTaskProvider><Fixture /></BackgroundTaskProvider>))
    await act(async () => host.querySelector<HTMLButtonElement>('#start-task-progress')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    const progress = [...host.querySelectorAll<HTMLElement>('.ds-task-item [role="progressbar"]')]
    expect(progress.map((bar) => bar.getAttribute('aria-label'))).toEqual([
      'Progress for Guide update: Reading listings…',
      'Progress for Playlist refresh: Downloading playlist…',
    ])
    expect(progress.map((bar) => bar.getAttribute('aria-valuenow'))).toEqual(['70', '25'])
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('distinguishes duplicate task names by the visible running stage', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  function Fixture() {
    const { startTask } = useBackgroundTasks()
    return <>
      <button type="button" id="start-duplicate-task-progress" onClick={() => {
        startTask('Catalogue update', 'Refreshing guide…', 25)
        startTask('Catalogue update', 'Refreshing playlist…', 70)
      }}>Start duplicate tasks</button>
      <BackgroundTaskTrigger detail="detailed" />
    </>
  }
  try {
    await act(async () => root.render(<BackgroundTaskProvider><Fixture /></BackgroundTaskProvider>))
    await act(async () => host.querySelector<HTMLButtonElement>('#start-duplicate-task-progress')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    const progress = [...host.querySelectorAll<HTMLElement>('.ds-task-item [role="progressbar"]')]
    expect(progress.map((bar) => bar.getAttribute('aria-label'))).toEqual([
      'Progress for Catalogue update: Refreshing playlist…',
      'Progress for Catalogue update: Refreshing guide…',
    ])
    expect(progress.map((bar) => bar.getAttribute('aria-valuenow'))).toEqual(['70', '25'])
    expect(host.textContent).toContain('Refreshing playlist…')
    expect(host.textContent).toContain('Refreshing guide…')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it.each(['essential', 'detailed', 'technical'] as const)('disambiguates matching progress names at %s detail without exposing hidden data', async (detail) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  let newest = ''
  function Fixture() {
    const { startTask, completeTask } = useBackgroundTasks()
    return <>
      <button type="button" id="start-matching" onClick={() => {
        startTask('Catalogue update', 'Reading guide…', 25)
        startTask('Other task', 'Preparing…', 70)
        newest = startTask('Catalogue update', detail === 'essential' ? 'Reading playlist…' : 'Reading guide…')
      }}>Start tasks</button>
      <button type="button" id="finish-newest" onClick={() => completeTask(newest)}>Finish newest</button>
      <BackgroundTaskTrigger detail={detail} />
    </>
  }
  try {
    await act(async () => root.render(<BackgroundTaskProvider><Fixture /></BackgroundTaskProvider>))
    const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
    await click('#start-matching')
    await click('.ds-task-btn')
    const progress = () => [...host.querySelectorAll('.ds-task-item [role="progressbar"]')]
      .map(bar => [bar.getAttribute('aria-label'), bar.getAttribute('aria-valuenow')])
    const catalogue = detail === 'essential' ? 'Progress for Catalogue update' : 'Progress for Catalogue update: Reading guide…'
    const other = detail === 'essential' ? 'Progress for Other task' : 'Progress for Other task: Preparing…'
    expect(progress()).toEqual([
      [`Active task 1 of 3. ${catalogue}`, null],
      [other, '70'],
      [`Active task 3 of 3. ${catalogue}`, '25'],
    ])
    if (detail === 'essential') expect(host.textContent).not.toMatch(/Reading|Preparing|Operation ID/)
    await click('#finish-newest')
    expect(progress()).toEqual([[other, '70'], [catalogue, '25']])
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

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

it('recovers unreadable history through a checked user recheck, and admits new external receipts only for the current profile incarnation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const saved = new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i)!;if(key.startsWith('kinora.'))saved.set(key,localStorage.getItem(key)!)}
  for(const key of saved.keys())localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owned',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owned')
  const seed=(id:string,profileId:string,profileCreatedAt:number,kind:string,status:string)=>({
    id,profileId,profileCreatedAt,kind,status,startedAt:100,...(status==='running'?{}:{completedAt:101}),
  })
  const prior=seed('task-100-prior','owned',0,'download-delete','completed')
  const current=seed('task-101-current','owned',1,'local-scan','completed')
  const broken=seed('task-102-broken','owned',1,'recording-stop','broken')
  const external=seed('task-103-external','owned',1,'guide-refresh','running')
  const guest=seed('task-104-guest','guest',2,'recording-schedule','completed')
  const key=(receipt:ReturnType<typeof seed>)=>'kinora.task_receipt.v1.'+receipt.id+'.'+receipt.profileId
  for(const receipt of [prior,current,broken,guest])localStorage.setItem(key(receipt),JSON.stringify(receipt))
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let api!:ReturnType<typeof useBackgroundTasks>,switchProfile!:(id:string)=>void
  function Fixture(){api=useBackgroundTasks();switchProfile=useProfiles().switchProfile;return <BackgroundTaskTrigger/>}
  const button=(text:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===text)!
  const pop=()=>host.querySelector('.ds-task-pop')?.textContent??''
  try{
    await act(async()=>root.render(<ProfileProvider><BackgroundTaskProvider><Fixture/></BackgroundTaskProvider></ProfileProvider>))
    expect(api.historyUnavailable).toBe(true)
    expect(api.tasks).toHaveLength(0)
    await act(async()=>host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    expect(pop()).toContain('Some task history could not be read or cleared')
    expect(pop()).not.toContain('No background tasks')
    await act(async()=>button('Recheck saved history').click())
    expect(api.historyUnavailable).toBe(true)
    expect(localStorage.getItem(key(broken))).toBe(JSON.stringify(broken))
    expect(pop()).not.toContain('No background tasks')
    // The test fixture repairs its own malformed record outside the task
    // provider. Recheck is read-only and must not invent a new operation.
    localStorage.removeItem(key(broken))
    await act(async()=>button('Recheck saved history').click())
    expect(api.historyUnavailable).toBe(false)
    expect(api.tasks.map(t=>[t.id,t.status,t.restored])).toEqual([[current.id,'completed',true]])
    expect(pop()).toContain('Local folder scan')
    expect(pop()).not.toContain('Delete download')
    expect(pop()).not.toContain('Schedule recording')
    expect(localStorage.getItem(key(prior))).toBe(JSON.stringify(prior))
    expect(localStorage.getItem(key(current))).toBe(JSON.stringify(current))
    expect(document.activeElement).toBe(host.querySelector('.ds-task-btn'))
    localStorage.setItem(key(broken),JSON.stringify(broken))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:key(broken)})))
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'unconfirmed',historyUnverified:true,receiptSaved:false})
    expect(pop()).not.toContain('Done')
    localStorage.removeItem(key(broken))
    await act(async()=>expect(api.recheckTaskHistory()).toBe(true))
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'completed',receiptSaved:true,historyUnverified:false})
    // Load an actual other-profile row, then inject a duplicate task ID in
    // this profile. Global checked-read refusal must retire prior Done too.
    await act(async()=>switchProfile('guest'))
    expect(api.tasks.map(t=>t.id)).toEqual([guest.id])
    await act(async()=>switchProfile('owned'))
    const collision={...guest,profileId:'owned',profileCreatedAt:1}
    localStorage.setItem(key(collision),JSON.stringify(collision))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:key(collision)})))
    expect(api.historyUnavailable).toBe(true)
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'unconfirmed',historyUnverified:true,receiptSaved:false})
    localStorage.removeItem(key(collision))
    await act(async()=>expect(api.recheckTaskHistory()).toBe(true))
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'completed',historyUnverified:false,receiptSaved:true})
    const oldApi=api
    localStorage.setItem(key(external),JSON.stringify(external))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:key(external),newValue:JSON.stringify(external)})))
    expect(api.tasks.map(t=>[t.id,t.status,t.pendingReceipt])).toContainEqual([external.id,'unconfirmed',true])
    expect(api.activeTasks).toHaveLength(0)
    expect(localStorage.getItem(key(external))).toBe(JSON.stringify(external))
    const replaced={...current,status:'failed'}
    localStorage.setItem(key(current),JSON.stringify(replaced))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:key(current),newValue:JSON.stringify(replaced)})))
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'unconfirmed',receiptSaved:false,pendingReceipt:true})
    expect(pop()).not.toContain('Done')
    // A later unreadable inventory followed by the old identical bytes
    // cannot remove the already-observed dispute without deliberate recheck.
    localStorage.setItem(key(broken),JSON.stringify(broken))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:key(broken)})))
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'unconfirmed',receiptDisputed:true,historyUnverified:true})
    localStorage.removeItem(key(broken))
    localStorage.setItem(key(current),JSON.stringify(current))
    await act(async()=>expect(api.recheckTaskHistory()).toBe(true))
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'unconfirmed',receiptDisputed:true,historyUnverified:false,receiptSaved:false,pendingReceipt:true})
    localStorage.setItem(key(current),JSON.stringify(replaced))
    await act(async()=>expect(api.recheckPendingReceipt(current.id)).toBe(true))
    expect(api.tasks.find(t=>t.id===current.id)).toMatchObject({status:'failed',receiptSaved:true,pendingReceipt:false,restored:true})
    const realRemove=localStorage.removeItem.bind(localStorage)
    const clearDenied=vi.spyOn(localStorage,'removeItem').mockImplementation(k=>{if(k===key(current))throw Error('fixture refusal');realRemove(k)})
    try{await act(async()=>expect(api.clearCompleted()).toBe(false));expect(api.historyUnavailable).toBe(true)}finally{clearDenied.mockRestore()}
    localStorage.removeItem(key(current))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:key(current),newValue:null})))
    expect(api.tasks.map(t=>t.id)).toEqual([external.id])
    expect(api.historyUnavailable).toBe(false)

    let localId=''
    await act(async()=>{localId=api.startTask('Local authoritative result','Reading…',undefined,'profile','local-scan');api.completeTask(localId,'Only this session confirmed success')})
    const localKey='kinora.task_receipt.v1.'+localId+'.owned'
    localStorage.setItem(key(broken),JSON.stringify(broken))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:key(broken)})))
    expect(api.tasks.find(t=>t.id===localId)).toMatchObject({status:'completed',result:'Only this session confirmed success',historyUnverified:true})
    localStorage.removeItem(key(broken))
    await act(async()=>expect(api.recheckTaskHistory()).toBe(true))
    expect(api.tasks.find(t=>t.id===localId)).toMatchObject({status:'completed',historyUnverified:false})
    const localRaw=JSON.parse(localStorage.getItem(localKey)!)
    const peerResult=JSON.stringify({...localRaw,status:'failed'})
    localStorage.setItem(localKey,peerResult)
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:localKey,newValue:peerResult})))
    expect(api.tasks.find(t=>t.id===localId)).toMatchObject({status:'completed',result:'Only this session confirmed success',receiptSaved:false,pendingReceipt:false})
    await act(async()=>expect(api.clearCompleted()).toBe(true))
    expect(localStorage.getItem(localKey)).toBe(peerResult)
    expect(api.tasks.find(t=>t.id===localId)).toMatchObject({status:'failed',restored:true,receiptSaved:true})
    await act(async()=>expect(api.recheckTaskHistory()).toBe(true))
    expect(api.tasks.find(t=>t.id===localId)).toMatchObject({status:'failed',restored:true,receiptSaved:true})
    await act(async()=>expect(api.clearCompleted()).toBe(true))
    expect(localStorage.getItem(localKey)).toBeNull()
    await act(async()=>switchProfile('guest'))
    expect(oldApi.recheckTaskHistory()).toBe(false)
    expect(api.tasks.map(t=>t.id)).toEqual([guest.id])
    await act(async()=>switchProfile('owned'))
    expect(oldApi.recheckTaskHistory()).toBe(false)
    expect(api.tasks.map(t=>t.id)).toEqual([external.id])
    expect(localStorage.getItem(key(prior))).toBe(JSON.stringify(prior))
  }finally{
    await act(async()=>root.unmount());host.remove()
    const keys=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!)
    for(const k of keys)if(k.startsWith('kinora.'))localStorage.removeItem(k)
    for(const [k,v] of saved)localStorage.setItem(k,v)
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
    // Registry authority is revoked while the same visible profile id is
    // still rendered. ProfileProvider then unmounts the task consumer rather
    // than rendering it with a new array. Its previously captured context
    // snapshot is not a new owner or a live view.
    const escapedApi=api
    const exactSaved=localStorage.getItem(rowKey)
    const beforeKeys=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!).filter(k=>k.startsWith('kinora.task_receipt.v1.')).sort()
    localStorage.setItem('kinora.active_profile.v1', 'not-a-profile')
    await act(async () => window.dispatchEvent(new StorageEvent('storage', {key:'kinora.active_profile.v1'})))
    expect(host.querySelector('#profile-registry-title')?.textContent).toBe('Household profiles unavailable')
    expect(host.querySelector('.ds-task-item')).toBeNull()
    expect(host.querySelector('.ds-task-btn')).toBeNull()
    expect(escapedApi.recheckTaskHistory()).toBe(false)
    expect(escapedApi.clearCompleted()).toBe(false)
    await act(async()=>{
      escapedApi.startTask('Unadmitted private task','Waiting',undefined,'profile','local-scan')
      escapedApi.completeTask(savedId,'Unadmitted late result')
    })
    expect(localStorage.getItem(rowKey)).toBe(exactSaved)
    expect(Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!).filter(k=>k.startsWith('kinora.task_receipt.v1.')).sort()).toEqual(beforeKeys)
    expect(host.textContent).not.toContain('Unadmitted private task')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    for (const key of keys) if (key.startsWith('kinora.')) localStorage.removeItem(key)
    for (const [key, value] of saved) localStorage.setItem(key, value)
    vi.unstubAllGlobals()
  }
})

it('does not mutate exact task receipt storage when its read retires the same visible owner', async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i)!;if(k.startsWith('kinora.'))saved.set(k,localStorage.getItem(k)!)}
  for(const k of saved.keys())localStorage.removeItem(k)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owned',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owned')
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let api!:ReturnType<typeof useBackgroundTasks>,switchProfile!:(id:string)=>void
  function Fixture(){api=useBackgroundTasks();switchProfile=useProfiles().switchProfile;return <BackgroundTaskTrigger/>}
  const prefix='kinora.task_receipt.v1.'
  const key=(id:string)=>prefix+id+'.owned'
  async function duringRead(match:(k:string)=>boolean,action:()=>void){
    const original=localStorage.getItem.bind(localStorage);let hit=false
    const spy=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{
      const raw=original(k)
      if(!hit&&match(k)){hit=true;switchProfile('guest');switchProfile('owned')}
      return raw
    })
    try{await act(async()=>action());expect(hit).toBe(true)}finally{spy.mockRestore()}
  }
  try{
    await act(async()=>root.render(<ProfileProvider><BackgroundTaskProvider><Fixture/></BackgroundTaskProvider></ProfileProvider>))
    let stale=''
    await duringRead(k=>k.startsWith(prefix),()=>{stale=api.startTask('retired start','Loading',undefined,'profile','local-scan')})
    expect(localStorage.getItem(key(stale))).toBeNull()
    expect(api.tasks.some(t=>t.id===stale)).toBe(false)
    let id=''
    await act(async()=>{id=api.startTask('actual local scan','Loading',undefined,'profile','local-scan')})
    const running=localStorage.getItem(key(id))!
    expect(JSON.parse(running).status).toBe('running')
    await duringRead(k=>k===key(id),()=>api.completeTask(id,'retired result'))
    expect(localStorage.getItem(key(id))).toBe(running)
    expect(JSON.stringify(api.tasks)).not.toContain('retired result')
    await act(async()=>expect(api.recheckTaskHistory()).toBe(true))
    expect(api.tasks.find(t=>t.id===id)).toMatchObject({status:'unconfirmed',pendingReceipt:true})
    await duringRead(k=>k===key(id),()=>expect(api.forgetPendingReceipt(id)).toBe(false))
    expect(localStorage.getItem(key(id))).toBe(running)
    let done=''
    await act(async()=>{done=api.startTask('actual current result','Loading',undefined,'profile','local-scan');api.completeTask(done,'confirmed')})
    const completed=localStorage.getItem(key(done))!
    expect(JSON.parse(completed).status).toBe('completed')
    await duringRead(k=>k===key(done),()=>expect(api.clearCompleted()).toBe(false))
    expect(localStorage.getItem(key(done))).toBe(completed)
  }finally{
    await act(async()=>root.unmount());host.remove()
    for(const k of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(k.startsWith('kinora.'))localStorage.removeItem(k)
    for(const [k,v] of saved)localStorage.setItem(k,v)
    vi.unstubAllGlobals()
  }
})
