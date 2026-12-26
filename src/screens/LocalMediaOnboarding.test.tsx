// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { BackgroundTaskProvider } from '../components/BackgroundTaskCenter'
import type { LocalLibrary } from '../lib/native'
import { StoreProvider } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { LocalMediaTab } from './LocalMediaTab'
import { Setup } from './Setup'

const media = vi.hoisted(() => ({
  addLibrary: vi.fn(),
  chooseFolder: vi.fn(),
  removeLibrary: vi.fn(),
  scanLibrary: vi.fn(),
  refreshStorage: vi.fn(),
  refreshCatalogue: vi.fn(),
}))
const mockLibraries = vi.hoisted(()=>[] as LocalLibrary[])
const native = vi.hoisted(() => ({ inNativeShell: vi.fn(), loadSources: vi.fn(), saveSources: vi.fn() }))
vi.mock('../state/localMedia', async (load) => ({ ...(await load<typeof import('../state/localMedia')>()), useLocalMedia: () => ({
  libraries: mockLibraries, catalogue: { movies: [], series: [], totalMediaBytes: 0 }, storageSummary: null,
  scanning: {}, lastScanResult: null, loading: false, ...media,
}) }))
vi.mock('../lib/native', async (load) => ({ ...(await load<typeof import('../lib/native')>()), ...native }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let switchProfile!:(id:string)=>void
function ProfileProbe(){switchProfile=useProfiles().switchProfile;return null}
function LocationProbe() {
  return <output data-testid="location">{useLocation().pathname}{useLocation().search}</output>
}

async function mount(initialEntry = '/library?tab=local&onboarding=films', realProfiles=false) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    const app=<StoreProvider><ToastProvider><LocationProbe /><Routes>
        <Route path="/library" element={<LocalMediaTab />} />
        <Route path="/sources" element={<LocalMediaTab manageFolders />} />
        <Route path="/setup" element={<Setup />} />
      </Routes></ToastProvider></StoreProvider>
    root.render(<MemoryRouter initialEntries={[initialEntry]}>
      {realProfiles?<ProfileProvider><BackgroundTaskProvider><ProfileProbe/>{app}</BackgroundTaskProvider></ProfileProvider>:app}
    </MemoryRouter>)
  })
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve() })
}

const text = () => document.body.textContent ?? ''
const click = async (label: string) => {
  const el = [...document.querySelectorAll<HTMLElement>('button, a')].find((item) => item.textContent?.includes(label))
  if (!el) throw new Error(`no ${label} in: ${text().slice(0, 240)}`)
  await act(async () => { el.click() })
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve() })
}
const setInput = async (selector: string, value: string) => {
  const el = document.querySelector<HTMLInputElement>(selector)
  if (!el) throw new Error(`no input matching ${selector}`)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  localStorage.clear()
  mockLibraries.length=0
  native.inNativeShell.mockReturnValue(true)
  native.loadSources.mockResolvedValue({ sources: [], guides: [], mappings: [], notice: null })
  native.saveSources.mockResolvedValue(undefined)
  for (const fn of Object.values(media)) fn.mockReset()
  media.addLibrary.mockResolvedValue({ id: 'lib-movies', name: 'Films', mediaType: 'movies', folders: ['/media/films'], lastScannedAt: null, autoScan: true, scanIntervalHours: 6 } satisfies LocalLibrary)
})
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  document.body.replaceChildren()
})

describe('local media onboarding', () => {
  it('opens one folder picker and preserves a manual path typed before its stale response', async () => {
    let resolve!: (value: { status: string; path: string }) => void
    media.chooseFolder.mockImplementationOnce(() => new Promise((complete) => { resolve = complete }))
    await mount('/library?tab=local&addFolder=1')
    const browse = document.querySelector<HTMLButtonElement>('button[title="Browse folder via system dialog"]')!
    await act(async () => { browse.click(); browse.click() })
    expect(media.chooseFolder).toHaveBeenCalledTimes(1)
    expect(browse.getAttribute('aria-disabled')).toBe('true')
    const folderInput = 'input[placeholder="Enter a folder path"]'
    await setInput(folderInput, '/fixture/manual')
    await act(async () => resolve({ status: 'selected', path: '/fixture/stale-picker' }))
    expect(document.querySelector<HTMLInputElement>(folderInput)?.value).toBe('/fixture/manual')
    expect(browse.getAttribute('aria-disabled')).toBe('false')
  })

  it('returns to setup and completes only after a local library is saved', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'paused', path: 'easy', step: 'films', interests: ['films'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount()

    expect(text()).toContain('Return to setup')
    expect(text()).not.toContain('A browser cannot grant access to arbitrary folders.')
    await click('Connect Folder')
    await setInput('input[placeholder="Enter a folder path"]', '/media/films')
    await click('Connect & Scan')

    expect(media.addLibrary).toHaveBeenCalledWith('Movies', 'movies', '/media/films',expect.objectContaining({current:expect.any(Function),beginInitialScan:expect.any(Function)}))
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ step: 'appearance', completedSteps: ['films'] })
    expect(document.querySelector('[data-testid="location"]')?.textContent).toBe('/sources?section=local-folders&onboarding=films')
    await click('Return to setup')
    expect(document.querySelector('[data-testid="location"]')?.textContent).toBe('/setup')
  })

  it('does not let a held old folder connection close, reset or claim the new same-profile form after ABA',async()=>{
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    let oldFinish!:(l:LocalLibrary)=>void,newFinish!:(l:LocalLibrary)=>void
    media.addLibrary.mockImplementationOnce(()=>new Promise(resolve=>{oldFinish=resolve}))
      .mockImplementationOnce(()=>new Promise(resolve=>{newFinish=resolve}))
    await mount('/sources?section=local-folders',true)
    await click('Connect Folder')
    const path='input[placeholder="Enter a folder path"]'
    await setInput(path,'/fixture/previous')
    await click('Connect & Scan')
    expect(media.addLibrary).toHaveBeenCalledTimes(1)
    const old=media.addLibrary.mock.calls[0]![3]
    expect(old.current()).toBe(true)
    await act(async()=>{switchProfile('guest');switchProfile('default')})
    expect(old.current()).toBe(false)
    expect(old.beginInitialScan({id:'retired',name:'Retired',mediaType:'movies',folders:['/fixture/previous'],lastScannedAt:null,autoScan:true,scanIntervalHours:6})).toBeNull()
    await click('Connect Folder')
    await setInput(path,'/fixture/current')
    await click('Connect & Scan')
    expect(media.addLibrary).toHaveBeenCalledTimes(2)
    const current=media.addLibrary.mock.calls[1]![3]
    expect(current.current()).toBe(true)
    await act(async()=>oldFinish({id:'retired',name:'Retired',mediaType:'movies',folders:['/fixture/previous'],lastScannedAt:null,autoScan:true,scanIntervalHours:6}))
    expect(document.querySelector<HTMLInputElement>(path)?.value).toBe('/fixture/current')
    expect(text()).toContain('Connecting...')
    expect(text()).not.toContain('Added library "Movies"')
    await act(async()=>newFinish({id:'fresh',name:'Movies',mediaType:'movies',folders:['/fixture/current'],lastScannedAt:null,autoScan:true,scanIntervalHours:6}))
    expect(text()).toContain('Initial scan was not submitted. Use Scan Now when ready.')
    expect(document.querySelector(path)).toBeNull()
  })

  it('rejects manual scan before native dispatch when its task receipt synchronously retires the profile',async()=>{
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    mockLibraries.push({id:'exact-scan',name:'Authored folder',mediaType:'movies',folders:['/fixture/scan'],lastScannedAt:null,autoScan:true,scanIntervalHours:6})
    media.scanLibrary.mockResolvedValue({libraryId:'exact-scan',itemsIndexed:1,itemsRemoved:0,errors:[],durationMs:1})
    await mount('/sources?section=local-folders',true)
    const original=localStorage.getItem.bind(localStorage)
    let hit=false
    const spy=vi.spyOn(localStorage,'getItem').mockImplementation(key=>{
      const value=original(key)
      if(!hit&&key.startsWith('kinora.task_receipt.v1.')){hit=true;switchProfile('guest');switchProfile('default')}
      return value
    })
    try{await click('Scan Now');expect(hit).toBe(true)}finally{spy.mockRestore()}
    expect(media.scanLibrary).not.toHaveBeenCalled()
    expect(text()).not.toContain('Scan complete: 1 indexed')
    await click('Scan Now')
    expect(media.scanLibrary).toHaveBeenCalledExactlyOnceWith('exact-scan',expect.any(Function))
    expect(text()).toContain('Scan complete: 1 indexed, 0 removed.')
  })

  it('does not complete when saving the local library fails', async () => {
    media.addLibrary.mockResolvedValue(null)
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'paused', path: 'easy', step: 'films', interests: ['films'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount()
    const before=localStorage.getItem('kinora.onboarding.v2')
    await click('Connect Folder')
    await setInput('input[placeholder="Enter a folder path"]', '/media/films')
    await click('Connect & Scan')

    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ step: 'films' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').completedSteps ?? []).not.toContain('films')
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(before)
    expect(text()).toContain('Failed to save library. Ensure the folder is accessible and does not overlap another library for the same media family.')
    expect(text()).not.toContain('Added library "Movies". Scanning started.')
  })

  it('keeps the entered path unchanged when the native folder picker is cancelled', async () => {
    media.chooseFolder.mockResolvedValue({ status: 'cancelled' })
    await mount()
    await click('Connect Folder')
    await setInput('input[placeholder="Enter a folder path"]', '/media/films')
    await click('Browse')

    expect(document.querySelector<HTMLInputElement>('input[placeholder="Enter a folder path"]')?.value).toBe('/media/films')
    expect(media.chooseFolder).toHaveBeenCalledWith('/media/films')
  })

  it('does not connect a folder or complete Films from an old browser setup link', async () => {
    native.inNativeShell.mockReturnValue(false)
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'paused', path: 'easy', step: 'films', interests: ['films'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    const initialProgress = localStorage.getItem('kinora.onboarding.v2')
    await mount('/library?tab=local&onboarding=films&addFolder=1')
    expect(text()).toContain('A browser cannot grant access to arbitrary folders.')
    expect(text()).not.toContain('Connect & Scan')
    expect(document.querySelector('[data-testid="add-local-folder-btn"]')).toBeNull()
    expect(document.querySelector('[data-testid="location"]')?.textContent).toBe('/sources?section=local-folders&onboarding=films')
    expect(media.chooseFolder).not.toHaveBeenCalled()
    expect(media.addLibrary).not.toHaveBeenCalled()
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(initialProgress)
    await click('Return to setup')
    expect(document.querySelector('[data-testid="location"]')?.textContent).toBe('/setup')
  })

  it('shows folder picker failures separately from cancellation', async () => {
    media.chooseFolder.mockRejectedValue(new Error('picker unavailable'))
    await mount()
    await click('Connect Folder')
    await click('Browse')

    expect(text()).toContain('Could not open the folder picker. Enter a folder path manually')
  })

  it('opens the existing folder form from the Settings add-folder link', async () => {
    await mount('/library?tab=local&addFolder=1')

    expect(text()).toContain('Connect Local Media Folder')
    expect(document.querySelector('[data-testid="location"]')?.textContent).toBe('/sources?section=local-folders')
  })
})
