// @vitest-environment happy-dom
// User-supplied Source Index Discovery end to end: zero hardcoded third-party playlists,
// adding any GitHub/Markdown/JSON index URL, caching locally, filtering, and explicit import
// through the ordinary guarded playlist and XMLTV guide flows.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { PlaylistChannel, PlaylistReport, SavedSource, SavedState, SavedSourceIndex, SourceIndexReport } from '../lib/native'
import { StoreProvider } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { LiveTV } from './LiveTV'
import { Sources } from './Sources'

const native = vi.hoisted(() => ({
  inNativeShell: vi.fn(() => true),
  loadSources: vi.fn(),
  saveSources: vi.fn(),
  fetchPlaylist: vi.fn(),
  readPlaylistFile: vi.fn(),
  loadGuide: vi.fn(),
  fetchGuide: vi.fn(),
  removeGuide: vi.fn(),
  guideProgrammes: vi.fn(),
  fetchSourceIndex: vi.fn(),
  loadSourceIndexes: vi.fn(),
  saveSourceIndexes: vi.fn(),
}))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  ...native,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const sampleIndex: SourceIndexReport = {
  sourceUrl: 'https://github.com/example-org/public-broadcasts',
  resolvedUrl: 'https://raw.githubusercontent.com/example-org/public-broadcasts/main/README.md',
  title: 'Public Broadcasts',
  fetchedAt: Date.now(),
  skipped: 0,
  entries: [
    {
      id: 'idx-0',
      name: 'United Kingdom',
      url: 'https://lists.example.com/uk.m3u',
      kind: 'playlist',
      category: 'Countries',
      country: 'UK',
      channels: 24,
    },
    {
      id: 'idx-1',
      name: 'UK XMLTV Schedule',
      url: 'https://lists.example.com/uk.xml.gz',
      kind: 'guide',
      category: 'Guides',
      country: 'UK',
      channels: null,
    },
  ],
}

const channel = (key: string, name: string): PlaylistChannel => ({
  key,
  tvgId: null,
  name,
  group: 'News',
  logo: null,
  language: null,
  country: null,
  chno: null,
  streamUrl: 'https://cdn.example/live/1.m3u8',
  streamDisplay: 'https://cdn.example/...',
})

const report: PlaylistReport = {
  channels: [channel('name:1', 'News One'), channel('name:2', 'News Two')],
  skipped: 0,
  duplicates: 0,
  warnings: [],
  host: 'lists.example.com',
}

const saved: SavedSource = {
  id: 'pl-mine',
  name: 'My lineup',
  origin: 'url',
  url: 'https://playlists.example/list.m3u',
  label: 'https://playlists.example/...',
  addedAt: 1,
  lastSuccess: 1,
  skipped: 0,
  duplicates: 0,
  channels: [{ key: 'name:x', tvgId: null, name: 'Mine One', group: null, chno: null }],
}

let root: Root | null = null
let host: HTMLDivElement

function ProfileSwitchFixture() {
  const profiles = useProfiles()
  return <>
    <button type="button" data-testid="switch-test-profile-b" onClick={() => profiles.switchProfile('adult-b')}>Switch to adult B</button>
    <button type="button" data-testid="switch-test-profile-a" onClick={() => profiles.switchProfile('default')}>Switch to adult A</button>
  </>
}

function seedProfiles(activeId: string, profiles: Array<{ id: string; name: string; isKids: boolean }>) {
  localStorage.setItem('kinora.profiles.v1', JSON.stringify(profiles.map(profile => ({
    ...profile, avatarColor: '#123456', avatarIcon: 'user', createdAt: 1,
  }))))
  localStorage.setItem('kinora.active_profile.v1', activeId)
}

async function mount(path: string) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <ProfileProvider>
          <StoreProvider>
            <ToastProvider>
              <ProfileSwitchFixture />
              <Routes>
                <Route path="/sources" element={<Sources />} />
                <Route path="/live" element={<LiveTV />} />
              </Routes>
            </ToastProvider>
          </StoreProvider>
        </ProfileProvider>
      </MemoryRouter>,
    )
  })
  await settle()
}

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() })
}
const text = () => document.body.textContent ?? ''

beforeEach(() => {
  localStorage.clear()
  for (const fn of Object.values(native)) fn.mockReset()
  native.inNativeShell.mockReturnValue(true)
  native.loadSources.mockResolvedValue({ sources: [saved], guides: [], mappings: [], notice: null })
  native.saveSources.mockResolvedValue(undefined)
  native.fetchPlaylist.mockResolvedValue(report)
  native.loadGuide.mockResolvedValue(null)
  native.guideProgrammes.mockResolvedValue([])
  native.fetchGuide.mockResolvedValue({ publication:'a'.repeat(32), channels: 10, programmes: 120, fetchedAt: Date.now(), warnings: [] })
  native.removeGuide.mockResolvedValue(undefined)
  native.fetchSourceIndex.mockResolvedValue(sampleIndex)
  let savedIndexes: SavedSourceIndex[] = []
  native.loadSourceIndexes.mockImplementation(async () => structuredClone(savedIndexes))
  native.saveSourceIndexes.mockImplementation(async (indexes: SavedSourceIndex[], isCurrent: () => boolean = () => true) => {
    if (!isCurrent()) return false
    savedIndexes = structuredClone(indexes)
    return true
  })
})

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  host.remove()
  document.body.replaceChildren()
})

describe('User-supplied Source Index Discovery', () => {
  it('ships with zero hardcoded third-party playlists and never auto-fetches remote indexes', async () => {
    await mount('/sources?tab=discovery')
    expect(native.loadSourceIndexes).toHaveBeenCalledTimes(1)
    expect(native.fetchSourceIndex).not.toHaveBeenCalled()
    expect(text()).toContain('zero hardcoded third-party playlists')
    expect(text()).toContain('No source indexes added yet')
  })

  it('does not advertise a new index playlist before checked persistence; refusal retains the actual Import action', async () => {
    native.loadSourceIndexes.mockResolvedValue([{id:'idx-owned',...sampleIndex}])
    await mount('/sources?tab=discovery')
    const row=()=>[...document.querySelectorAll('.source-row')].find(el=>el.textContent?.includes('United Kingdom'))!
    const action=()=>row().querySelector<HTMLButtonElement>('button')!
    let reject!: (error:Error)=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>((_resolve,fail)=>{reject=fail}))
    await act(async()=>action().click());await settle()
    expect(action().textContent).toContain('Importing...')
    expect(text()).not.toContain('Imported playlist:')
    const attempted=native.saveSources.mock.calls.at(-1)!
    expect(attempted).toEqual([expect.objectContaining({sources:expect.arrayContaining([expect.objectContaining({url:sampleIndex.entries[0]!.url})])}),undefined,true,expect.objectContaining({sources:expect.any(Array),guides:expect.any(Array),mappings:expect.any(Array)})])
    const writes=native.saveSources.mock.calls.length
    await act(async()=>action().click());await settle()
    expect(native.saveSources.mock.calls.length).toBe(writes)
    native.loadSources.mockResolvedValueOnce({...native.saveSources.mock.calls.at(-1)![3],notice:null})
    await act(async()=>reject(new Error('Authored storage refusal')));await settle()
    expect(text()).toContain('The source could not be saved. Try again.')
    expect(action().textContent?.trim()).toBe('Import')
    let accept!: ()=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>(resolve=>{accept=resolve}))
    await act(async()=>action().click());await settle()
    expect(action().textContent).toContain('Importing...')
    await act(async()=>accept());await settle()
    expect(action().textContent?.trim()).toBe('Imported')
    expect(text()).toContain('Imported playlist:')
    expect(native.saveSources.mock.calls.slice(writes).filter(([doc])=>(doc as SavedState).sources.some(source=>source.url===sampleIndex.entries[0]!.url))).toHaveLength(1)
  })

  it('preserves a pending index guide cache, cleans only the safely refused ID, and retains an acknowledged retry', async () => {
    native.loadSourceIndexes.mockResolvedValue([{id:'idx-owned',...sampleIndex}])
    await mount('/sources?tab=discovery')
    const row=()=>[...document.querySelectorAll('.source-row')].find(el=>el.textContent?.includes('UK XMLTV Schedule'))!
    const action=()=>row().querySelector<HTMLButtonElement>('button')!
    let reject!: (error:Error)=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>((_resolve,fail)=>{reject=fail}))
    await act(async()=>action().click());await settle()
    const [first]=native.fetchGuide.mock.calls.at(-1)!
    expect(action().textContent).toContain('Importing...')
    expect(native.removeGuide.mock.calls.some(([target])=>target===first)).toBe(false)
    expect(native.saveSources.mock.calls.at(-1)).toEqual([expect.objectContaining({guides:[expect.objectContaining({id:first,url:sampleIndex.entries[1]!.url})]}),undefined,true,expect.objectContaining({sources:expect.any(Array),guides:expect.any(Array),mappings:expect.any(Array)}),{id:first,publication:'a'.repeat(32)}])
    native.loadSources.mockResolvedValueOnce({...native.saveSources.mock.calls.at(-1)![3],notice:null})
    await act(async()=>reject(new Error('Authored storage refusal')));await settle()
    expect(action().textContent?.trim()).toBe('Import')
    expect(native.removeGuide).toHaveBeenCalledExactlyOnceWith(first,'a'.repeat(32))
    let accept!: ()=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>(resolve=>{accept=resolve}))
    await act(async()=>action().click());await settle()
    const [second]=native.fetchGuide.mock.calls.at(-1)!
    expect(second).not.toBe(first)
    expect(native.removeGuide.mock.calls.some(([target])=>target===second)).toBe(false)
    await act(async()=>accept());await settle()
    expect(action().textContent?.trim()).toBe('Imported')
    expect(text()).toContain('Imported EPG guide:')
    expect(native.removeGuide.mock.calls.some(([target])=>target===second)).toBe(false)
  })

  it('keeps the exact uncertain index guide cache and fences further edits when native commit reply is lost', async () => {
    native.loadSourceIndexes.mockResolvedValue([{id:'idx-owned',...sampleIndex}])
    await mount('/sources?tab=discovery')
    const row=[...document.querySelectorAll('.source-row')].find(el=>el.textContent?.includes('UK XMLTV Schedule'))!
    const action=row.querySelector<HTMLButtonElement>('button')!
    let reject!: (error:Error)=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>((_resolve,fail)=>{reject=fail}))
    await act(async()=>action.click());await settle()
    const [id]=native.fetchGuide.mock.calls.at(-1)!
    const attempted=native.saveSources.mock.calls.at(-1)![0] as SavedState
    expect(attempted.guides).toEqual([expect.objectContaining({id,url:sampleIndex.entries[1]!.url})])
    const writes=native.saveSources.mock.calls.length
    expect(action.textContent).toContain('Importing...')
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    native.loadSources.mockResolvedValueOnce({...attempted,notice:null})
    await act(async()=>reject(new Error('Authored commit receipt lost')));await settle()
    expect(native.loadSources).toHaveBeenLastCalledWith({receiptOnly:true,sourceOperation:true})
    expect(text()).toContain('The source save could not be verified.')
    expect(text()).not.toContain('Imported EPG guide:')
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    expect(native.saveSources.mock.calls.length).toBe(writes)
    expect(action.isConnected).toBe(false)
    expect([...document.querySelectorAll('button')].some(el=>el.textContent?.trim()==='Restart Kinora')).toBe(true)
  })

  it('retiring the actual Discovery view during held guide read permits only exact uncommitted-cache cleanup', async () => {
    native.loadSourceIndexes.mockResolvedValue([{id:'idx-owned',...sampleIndex}])
    await mount('/sources?tab=discovery')
    const row=[...document.querySelectorAll('.source-row')].find(el=>el.textContent?.includes('UK XMLTV Schedule'))!
    const action=row.querySelector<HTMLButtonElement>('button')!
    let resolve!: (value:unknown)=>void
    native.fetchGuide.mockReturnValueOnce(new Promise<unknown>(done=>{resolve=done}))
    await act(async()=>action.click());await settle()
    const [id]=native.fetchGuide.mock.calls.at(-1)!
    expect(action.textContent).toContain('Importing...')
    expect(native.removeGuide).not.toHaveBeenCalled()
    const activeTab=[...document.querySelectorAll('[role="tab"]')].find(el=>el.textContent?.includes('Active Sources')) as HTMLButtonElement
    await act(async()=>activeTab.click());await settle()
    expect(action.isConnected).toBe(false)
    expect(native.removeGuide).not.toHaveBeenCalled()
    await act(async()=>resolve({publication:'a'.repeat(32),channels:10,programmes:120,fetchedAt:Date.now(),warnings:[]}));await settle()
    expect(native.removeGuide).toHaveBeenCalledExactlyOnceWith(id,'a'.repeat(32))
    expect(native.saveSources.mock.calls.every(([doc])=>!(doc as SavedState).guides.some(guide=>guide.id===id))).toBe(true)
    expect(text()).not.toContain('Imported EPG guide:')
  })

  it('keeps every source-index mutation locked in Kids Mode and enables it for an adult owner', async () => {
    // No saved playlists here. Their startup refresh is independent of Discovery.
    native.loadSources.mockResolvedValue({ sources: [], guides: [], mappings: [], notice: null })
    seedProfiles('kid', [
      { id: 'default', name: 'Adult A', isKids: false },
      { id: 'adult-b', name: 'Adult B', isKids: false },
      { id: 'kid', name: 'Kid', isKids: true },
    ])
    native.loadSourceIndexes.mockResolvedValue([{ id: 'idx-owned', ...sampleIndex }])
    await mount('/sources?tab=discovery')

    const input = document.querySelector<HTMLInputElement>('#source-index-url-input')!
    const refresh = () => [...document.querySelectorAll('button')].find(button => button.textContent?.includes('Refresh index')) as HTMLButtonElement
    const remove = [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Remove') as HTMLButtonElement
    const importButton = [...document.querySelectorAll('.source-row button')][0] as HTMLButtonElement
    expect(text()).toContain('read-only in Kids Mode')
    expect(input.disabled).toBe(true)
    expect(refresh().disabled).toBe(true)
    expect(remove.disabled).toBe(true)
    expect(importButton.disabled).toBe(true)
    await act(async () => {
      input.removeAttribute('disabled')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'https://example.invalid/authored-index.json')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(input.value).toBe('https://example.invalid/authored-index.json')
    await act(async () => {
      document.querySelector<HTMLFormElement>('.source-index-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      refresh().click()
      remove.click()
      importButton.click()
    })
    expect(native.fetchSourceIndex).not.toHaveBeenCalled()
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
    expect(native.fetchGuide).not.toHaveBeenCalled()
    expect(native.saveSourceIndexes).not.toHaveBeenCalled()

    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="switch-test-profile-b"]')!.click())
    await settle()
    expect(document.querySelector<HTMLInputElement>('#source-index-url-input')!.value).toBe('')
    expect(refresh().disabled).toBe(false)
    await act(async () => refresh().click())
    await settle()
    expect(native.fetchSourceIndex).toHaveBeenCalledExactlyOnceWith(sampleIndex.sourceUrl)
    expect(native.saveSourceIndexes).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Refreshed Public Broadcasts')
  })

  it('lets owner B act while A is unresolved and drops A stale results', async () => {
    seedProfiles('default', [
      { id: 'default', name: 'Adult A', isKids: false },
      { id: 'adult-b', name: 'Adult B', isKids: false },
    ])
    native.loadSourceIndexes.mockResolvedValue([{ id: 'idx-owned', ...sampleIndex }])
    let resolve!: (value: SourceIndexReport) => void
    native.fetchSourceIndex.mockReturnValueOnce(new Promise<SourceIndexReport>(done => { resolve = done }))
    await mount('/sources?tab=discovery')
    const refresh = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('Refresh index')) as HTMLButtonElement
    await act(async () => refresh.click())
    expect(native.fetchSourceIndex).toHaveBeenCalledTimes(1)

    let resolveOwnerB!: (value: SavedSourceIndex[]) => void
    native.loadSourceIndexes.mockReturnValueOnce(new Promise<SavedSourceIndex[]>(done => { resolveOwnerB = done }))
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="switch-test-profile-b"]')!.click())
    await settle()
    expect(native.fetchSourceIndex).toHaveBeenCalledTimes(1)
    expect([...document.querySelectorAll('button')].some(button => button.textContent?.includes('Refresh index'))).toBe(false)

    await act(async () => resolveOwnerB([{ id: 'idx-owned', ...sampleIndex }]))
    await settle()
    const refreshB = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('Refresh index')) as HTMLButtonElement
    await act(async () => refreshB.click())
    await settle()
    expect(native.fetchSourceIndex).toHaveBeenCalledTimes(2)
    expect(native.saveSourceIndexes).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Refreshed Public Broadcasts')

    await act(async () => resolve({ ...sampleIndex, title: 'Stale owner result' }))
    await settle()
    expect(native.saveSourceIndexes).toHaveBeenCalledTimes(1)
    expect(text()).not.toContain('Refreshed Stale owner result')
  })

  it('retires owner A lease across A→B→A epoch change while the first A fetch remains held', async () => {
    seedProfiles('default', [
      { id: 'default', name: 'Adult A', isKids: false },
      { id: 'adult-b', name: 'Adult B', isKids: false },
    ])
    native.loadSourceIndexes.mockResolvedValue([{ id: 'idx-owned', ...sampleIndex }])
    let resolveOldA!: (value: SourceIndexReport) => void
    native.fetchSourceIndex.mockReturnValueOnce(new Promise<SourceIndexReport>(done => { resolveOldA = done }))
    await mount('/sources?tab=discovery')
    const refresh = () => [...document.querySelectorAll('button')].find(button => button.textContent?.includes('Refresh index')) as HTMLButtonElement
    await act(async () => refresh().click())
    expect(native.fetchSourceIndex).toHaveBeenCalledTimes(1)

    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="switch-test-profile-b"]')!.click())
    await settle()
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="switch-test-profile-a"]')!.click())
    await settle()
    expect(refresh().disabled).toBe(false)
    await act(async () => refresh().click())
    await settle()
    expect(native.fetchSourceIndex).toHaveBeenCalledTimes(2)
    expect(native.saveSourceIndexes).toHaveBeenCalledTimes(1)

    await act(async () => resolveOldA({ ...sampleIndex, title: 'Retired A epoch' }))
    await settle()
    expect(native.saveSourceIndexes).toHaveBeenCalledTimes(1)
    expect(text()).not.toContain('Refreshed Retired A epoch')
  })

  it('adds a GitHub source index, saves it natively, reopens it and imports a playlist', async () => {
    await mount('/sources?tab=discovery')

    const input = document.querySelector<HTMLInputElement>('#source-index-url-input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'https://github.com/example-org/public-broadcasts',
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const form = document.querySelector<HTMLFormElement>('.source-index-form')!
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await settle()

    expect(native.fetchSourceIndex).toHaveBeenCalledWith('https://github.com/example-org/public-broadcasts')
    expect(text()).toContain('Public Broadcasts')
    expect(text()).toContain('United Kingdom')
    expect(text()).toContain('UK XMLTV Schedule')
    expect(native.saveSourceIndexes).toHaveBeenCalledTimes(1)
    expect(native.saveSourceIndexes).toHaveBeenCalledWith([expect.objectContaining({ id: expect.any(String), ...sampleIndex })], expect.any(Function))
    await act(async () => root!.unmount())
    host.remove()
    await mount('/sources?tab=discovery')
    expect(native.fetchSourceIndex).toHaveBeenCalledTimes(1)
    expect(native.loadSourceIndexes).toHaveBeenCalledTimes(2)
    expect(text()).toContain('Public Broadcasts')
    expect(text()).toContain('United Kingdom')

    // Click Import on United Kingdom playlist
    const importButtons = [...document.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Import',
    )
    expect(importButtons.length).toBeGreaterThan(0)
    await act(async () => {
      importButtons[0]!.click()
    })
    await settle()

    expect(native.fetchPlaylist).toHaveBeenCalledWith('https://lists.example.com/uk.m3u')
    expect(text()).toContain('Imported')
  })
})
