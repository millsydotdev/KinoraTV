// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { ArtworkLibraryScreen } from './ArtworkLibraryScreen'
import { clearCustomArtworksForTesting, hydrateCustomArtworkFromIDB, listCustomArtworks, readCustomArtworkStorage, saveCustomArtwork } from '../state/customArtwork'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mNk+M9QzwAEAAH+Afm22o3NAAAAAElFTkSuQmCC'

function makeDisposablePng(name = 'disposable-logo.png'): File {
  const bytes = Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0))
  return new File([bytes], name, { type: 'image/png' })
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

function SwitchArtworkTestProfile() {
  const { switchProfile, activeProfile } = useProfiles()
  return <>
    <output data-testid="artwork-active-profile">{activeProfile.id}</output>
    <button type="button" onClick={() => switchProfile('peer')}>Switch test profile</button>
  </>
}

describe('ArtworkLibraryScreen persistence and failure handling', () => {
  let host: HTMLDivElement
  let root: Root
  const OriginalImage = window.Image
  let deferDecode = false
  let finishDecode: (() => void) | undefined

  beforeEach(() => {
    deferDecode = false
    finishDecode = undefined
    localStorage.clear()
    clearCustomArtworksForTesting()
    seedProfileRegistryFixture()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    // Happy-DOM does not decode PNG dimensions automatically; simulate raster decode for data URLs.
    class FakeImage {
      naturalWidth = 256
      naturalHeight = 256
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(value: string) {
        const complete = () => {
          if (value.startsWith('data:image/')) {
            this.onload?.()
          } else {
            this.onerror?.()
          }
        }
        if (deferDecode) finishDecode = complete
        else queueMicrotask(complete)
      }
    }
    Object.defineProperty(window, 'Image', { value: FakeImage, configurable: true })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    Object.defineProperty(window, 'Image', { value: OriginalImage, configurable: true })
    await act(async () => {
      root.unmount()
    })
    host.remove()
    localStorage.clear()
    clearCustomArtworksForTesting()
  })

  const mount = async (seeds: Pick<ComponentProps<typeof StoreProvider>, 'initialDemo' | 'initialXtreamSources' | 'initialXtreamCatalogue'> = {}) => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ToastProvider>
            <ProfileProvider><SwitchArtworkTestProfile /><StoreProvider {...seeds}>
              <ArtworkLibraryScreen />
            </StoreProvider></ProfileProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
  }

  const selectFileInModal = async (file: File) => {
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')
    expect(fileInput).not.toBeNull()
    Object.defineProperty(fileInput!, 'files', { value: [file], configurable: true })
    await act(async () => {
      fileInput!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.artwork-preview-name')?.textContent).toBe(file.name)
    })
  }

  const buttonContaining = (text: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes(text))!
  const click = (button: HTMLButtonElement) => act(async () => { button.click() })
  const chooseTarget = (id: string) => act(async () => {
    const select = host.querySelector<HTMLSelectElement>('[aria-label="Choose a movie"]')!
    select.value = id
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const startArtwork = async () => {
    await click(buttonContaining('Upload & Assign Artwork'))
    await selectFileInModal(makeDisposablePng('poster.png'))
    const category = Array.from(host.querySelectorAll<HTMLButtonElement>('.artwork-type-btn')).find((button) => button.textContent?.includes('Movie Poster'))!
    await click(category)
  }

  it('searches by title without turning search text into an assignment', async () => {
    await mount({ initialDemo: true })
    await startArtwork()
    const search = host.querySelector<HTMLInputElement>('[aria-label="Find a movie by title or ID"]')!
    expect(search).not.toBeNull()
    await act(async () => { setInputValue(search, 'Movie that is not in Kinora') })
    expect(host.textContent).toContain('No catalogue matches')
    await click(buttonContaining('Save & Assign Artwork'))
    expect(listCustomArtworks()).toHaveLength(0)
    await act(async () => { setInputValue(search, 'Low Orbit') })
    expect(host.querySelector('[aria-label="Choose a movie"] option[value="movie:low-orbit"]')?.textContent).toContain('Sample catalogue')
    await click(buttonContaining('Save & Assign Artwork'))
    expect(listCustomArtworks()).toHaveLength(0)
    await chooseTarget('movie:low-orbit')
    await click(buttonContaining('Save & Assign Artwork'))
    expect(listCustomArtworks()).toEqual([expect.objectContaining({ contentId: 'movie:low-orbit', title: 'Low Orbit' })])
  })

  it('lets users select the intended provider when titles match and excludes disabled sources', async () => {
    const sources = ['One', 'Two', 'Disabled'].map((name, i) => ({
      id: `source-${i}`, name, addedAt: 0, lastSuccess: null, movies: 1, series: 0,
      enabled: i !== 2, connected: false, server: null,
    }))
    await mount({ initialXtreamSources: sources, initialXtreamCatalogue: {
      movies: sources.map((source, i) => ({
        sourceId: source.id, id: `${i + 10}`, kind: 'movie', name: 'Shared Title', year: 2024,
        categoryId: null, plot: null, extension: 'mp4', artworkKey: '',
      })),
    } })
    await startArtwork()
    const search = host.querySelector<HTMLInputElement>('[aria-label="Find a movie by title or ID"]')!
    await act(async () => { setInputValue(search, 'Shared Title') })
    const labels = Array.from(host.querySelectorAll('[aria-label="Choose a movie"] option'), (option) => option.textContent)
    expect(labels).toEqual(['Select an exact catalogue match', 'Shared Title · 2024 · One', 'Shared Title · 2024 · Two'])
    await chooseTarget('movie:xt:source-1:11')
    await click(buttonContaining('Save & Assign Artwork'))
    expect(listCustomArtworks()).toEqual([expect.objectContaining({ contentId: 'movie:xt:source-1:11', title: 'Shared Title' })])
  })

  it('keeps TV series selections separate from movie targets', async () => {
    await mount({ initialDemo: true })
    await startArtwork()
    await click(buttonContaining('TV Series'))
    const search = host.querySelector<HTMLInputElement>('[aria-label="Find a TV series by title or ID"]')!
    expect(search).not.toBeNull()
    await act(async () => { setInputValue(search, 'The Ninth Ward') })
    const select = host.querySelector<HTMLSelectElement>('[aria-label="Choose a TV series"]')!
    expect(select.querySelector('option[value="series:ninth-ward"]')).not.toBeNull()
    await act(async () => {
      select.value = 'series:ninth-ward'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await click(buttonContaining('Save & Assign Artwork'))
    expect(listCustomArtworks()).toEqual([expect.objectContaining({
      contentId: 'series:ninth-ward', title: 'The Ninth Ward', artworkType: 'series-poster',
    })])
  })

  it('allows only an existing canonical ID when pasting a custom movie target', async () => {
    await mount({ initialDemo: true })
    await startArtwork()
    await click(buttonContaining('Custom ID'))
    const target = host.querySelector<HTMLInputElement>('.artwork-custom-inputs input')!
    await act(async () => { setInputValue(target, 'Low Orbit') })
    await click(buttonContaining('Save & Assign Artwork'))
    expect(host.querySelector('.artwork-modal-error')?.textContent).toContain('exact catalogue ID')
    expect(listCustomArtworks()).toHaveLength(0)
    await act(async () => { setInputValue(target, 'movie:low-orbit') })
    await click(buttonContaining('Save & Assign Artwork'))
    expect(listCustomArtworks()).toEqual([expect.objectContaining({ contentId: 'movie:low-orbit', title: 'Low Orbit' })])
  })

  it('does not overwrite a valid existing title assignment from the Add flow', async () => {
    const original = saveCustomArtwork({
      contentId: 'movie:low-orbit', title: 'Low Orbit', artworkType: 'movie-backdrop', aspectRatio: '16:9',
      dataUrl: `data:image/png;base64,${TINY_PNG_BASE64}`, fileName: 'existing.png', fileSize: 96,
      width: 640, height: 360, mimeType: 'image/png',
    })
    await mount({ initialDemo: true })
    await startArtwork()
    await chooseTarget('movie:low-orbit')
    await click(buttonContaining('Save & Assign Artwork'))
    expect(host.querySelector('.artwork-modal-error')?.textContent).toContain('This title already has custom artwork')
    expect(listCustomArtworks()).toEqual([original])
  })

  it('keeps a checked replacement editor open when storage silently ignores the write', async () => {
    const entry = saveCustomArtwork({contentId:'channel:checked',title:'Checked channel',artworkType:'channel-logo',
      aspectRatio:'1:1',dataUrl:'data:image/png;base64,'+TINY_PNG_BASE64,fileName:'old.png',fileSize:12,width:2,height:2,mimeType:'image/png'})
    const raw = localStorage.getItem('kinora.custom_artwork.v1')
    await mount()
    await click(buttonContaining('Replace'))
    await selectFileInModal(makeDisposablePng('new.png'))
    const originalSet = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{
      if(k!=='kinora.custom_artwork.v1') originalSet(k,v)
    })
    await click(buttonContaining('Save Replacement'))
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.querySelector('.artwork-modal-error')?.textContent).toContain('could not be saved')
    expect(host.textContent).not.toContain('Replaced artwork for Checked channel')
    expect(localStorage.getItem('kinora.custom_artwork.v1')).toBe(raw)
    expect(listCustomArtworks()).toEqual([entry])
    write.mockRestore()
    await click(buttonContaining('Save Replacement'))
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(listCustomArtworks()[0]?.fileName).toBe('new.png')
  })

  it('shows an unconfirmed write without success and offers the actual recheck in the open editor', async () => {
    const entry = saveCustomArtwork({contentId:'channel:uncertain',title:'Uncertain channel',artworkType:'channel-logo',
      aspectRatio:'1:1',dataUrl:'data:image/png;base64,'+TINY_PNG_BASE64,fileName:'old.png',fileSize:12,width:2,height:2,mimeType:'image/png'})
    await mount()
    await click(buttonContaining('Replace'))
    await selectFileInModal(makeDisposablePng('held.png'))
    const originalSet = localStorage.setItem.bind(localStorage)
    const originalGet = localStorage.getItem.bind(localStorage)
    let refused=false
    const read=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{
      if(refused && k==='kinora.custom_artwork.v1') throw new Error('Receipt unavailable')
      return originalGet(k)
    })
    const write=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{
      originalSet(k,v)
      if(k==='kinora.custom_artwork.v1') refused=true
    })
    await click(buttonContaining('Save Replacement'))
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.querySelector('.artwork-modal-error')?.textContent).toContain('could not be confirmed')
    expect(host.textContent).not.toContain('Replaced artwork for Uncertain channel')
    expect(listCustomArtworks()).toEqual([entry])
    expect(buttonContaining('Save Replacement').disabled).toBe(true)
    refused=false;write.mockRestore();read.mockRestore()
    const modalRecheck=Array.from(host.querySelector('[role="dialog"]')!.querySelectorAll('button')).find(b=>b.textContent?.includes('Recheck artwork storage'))!
    await click(modalRecheck)
    expect(listCustomArtworks()[0]?.fileName).toBe('held.png')
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(host.textContent).not.toContain('Replaced artwork for Uncertain channel')
    // The old replacement receipt is still stale; recheck is read-only, not a Saved event.
    await click(buttonContaining('Save Replacement'))
    expect(host.querySelector('.artwork-modal-error')?.textContent).toContain('assignment changed')
  })

  it('does not display historical mirror rows or an empty library before explicit recovery', async () => {
    const record=saveCustomArtwork({contentId:'channel:historical',title:'Historical channel',artworkType:'channel-logo',
      aspectRatio:'1:1',dataUrl:'data:image/png;base64,'+TINY_PNG_BASE64,fileName:'old.png',fileSize:12,width:2,height:2,mimeType:'image/png'})
    const another=saveCustomArtwork({...record,contentId:'channel:historical-second',title:'Another historical channel',fileName:'second.png'})
    clearCustomArtworksForTesting()
    type HeldRequest={result?:unknown;onsuccess?:()=>void}
    const request:HeldRequest={},read:HeldRequest={}
    const tx:{objectStore:()=>{getAll:()=>HeldRequest};abort:()=>void;onabort?:()=>void;oncomplete?:()=>void}={
      objectStore:()=>({getAll:()=>read}),abort:()=>tx.onabort?.(),
    }
    const rows=[record,another]
    const db={transaction:(_store:unknown,mode:string)=>{expect(mode).toBe('readonly');return tx},close:()=>{},objectStoreNames:{contains:()=>true}}
    const descriptor=Object.getOwnPropertyDescriptor(window,'indexedDB')
    Object.defineProperty(window,'indexedDB',{configurable:true,value:{open(){request.result=db;return request}}})
    try {
      const pending=hydrateCustomArtworkFromIDB()
      await mount()
      expect(host.textContent).toContain('Checking previous artwork storage')
      expect(host.textContent).not.toContain('Personal Artwork Library is Empty')
      expect(buttonContaining('Upload & Assign Artwork').disabled).toBe(true)
      await act(async()=>{request.onsuccess?.();read.result=rows;read.onsuccess?.();tx.oncomplete?.();await pending})
      expect(readCustomArtworkStorage().status).toBe('legacy-recovery')
      expect(host.textContent).toContain('2 historical artwork assignments can be recovered together')
      expect(host.textContent).not.toContain('Historical channel')
      expect(host.textContent).not.toContain('Another historical channel')
      expect(localStorage.getItem('kinora.custom_artwork.v1')).toBeNull()
      await click(buttonContaining('Recover all previous artwork'))
      expect(readCustomArtworkStorage().status).toBe('ready')
      expect(host.textContent).toContain('Historical channel')
      expect(host.textContent).toContain('Another historical channel')
      expect(listCustomArtworks()).toHaveLength(2)
      expect(listCustomArtworks()).toEqual(expect.arrayContaining([record,another]))
      expect(rows).toEqual([record,another])
    } finally {
      if(descriptor) Object.defineProperty(window,'indexedDB',descriptor)
      else Reflect.deleteProperty(window,'indexedDB')
    }
  })

  it('keeps the upload dialog and user inputs open on storage quota failure, then succeeds on retry', async () => {
    await mount()

    const openBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Upload & Assign Artwork'),
    )
    expect(openBtn).toBeDefined()
    await act(async () => {
      openBtn!.click()
    })

    await selectFileInModal(makeDisposablePng('bbc-logo.png'))
    expect(host.querySelector('.artwork-preview-name')?.textContent).toBe('bbc-logo.png')

    const customTab = Array.from(host.querySelectorAll<HTMLButtonElement>('.artwork-target-tab')).find((b) =>
      b.textContent?.includes('Custom ID'),
    )
    await act(async () => {
      customTab!.click()
    })

    const textInputs = host.querySelectorAll<HTMLInputElement>('.artwork-text-input')
    await act(async () => {
      setInputValue(textInputs[0]!, 'channel:bbc-one')
      setInputValue(textInputs[1]!, 'BBC One')
    })

    const originalSetItem = window.localStorage.setItem.bind(window.localStorage)
    let failWrites = true
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (failWrites && key === 'kinora.custom_artwork.v1') {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      }
      return originalSetItem(key, value)
    })

    const saveBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.artwork-modal-footer button')).find((b) =>
      b.textContent?.includes('Save & Assign Artwork'),
    )
    expect(saveBtn).toBeDefined()

    await act(async () => {
      saveBtn!.click()
    })

    // Modal remains open with error alert and preserved inputs/preview; no success toast.
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    const alert = host.querySelector('.artwork-modal-error[role="alert"]')
    expect(alert?.textContent).toMatch(/storage is full/i)
    expect(host.querySelector('.artwork-preview-name')?.textContent).toBe('bbc-logo.png')
    expect(host.querySelectorAll<HTMLInputElement>('.artwork-text-input')[0]?.value).toBe('channel:bbc-one')
    expect(host.querySelectorAll<HTMLInputElement>('.artwork-text-input')[1]?.value).toBe('BBC One')
    expect(host.textContent).not.toContain('Custom artwork assigned to BBC One')
    expect(listCustomArtworks()).toHaveLength(0)

    // Storage recovers: retrying saves cleanly without re-entering inputs.
    failWrites = false
    await act(async () => {
      saveBtn!.click()
    })

    expect(setItemSpy).toHaveBeenCalled()
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(listCustomArtworks()).toHaveLength(1)
    expect(host.textContent).toContain('BBC One')
    expect(host.textContent).toContain('channel:bbc-one')
  })

  it('waits for the selected replacement to decode before saving', async () => {
    const before = saveCustomArtwork({
      contentId: 'episode:ninth-ward/s2e1', title: 'Return Fare', artworkType: 'episode-still',
      aspectRatio: '16:9', dataUrl: `data:image/png;base64,${TINY_PNG_BASE64}`,
      fileName: 'existing-still.png', fileSize: 96, width: 640, height: 360, mimeType: 'image/png',
    })
    await mount()
    await click(host.querySelector<HTMLButtonElement>('button[title="Replace with a new image"]')!)
    deferDecode = true
    const selection = selectFileInModal(makeDisposablePng('delayed.png'))
    await vi.waitFor(() => expect(finishDecode).toBeTypeOf('function'))
    let selectionReady = false
    void selection.then(() => { selectionReady = true })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) })
    expect(selectionReady).toBe(false)
    const save = buttonContaining('Save Replacement')
    expect(save.disabled).toBe(true)
    await act(async () => { finishDecode!() })
    await selection
    expect(save.disabled).toBe(false)
    await click(save)
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(listCustomArtworks()).toEqual([expect.objectContaining({
      id: before.id, contentId: before.contentId, artworkType: 'episode-still', fileName: 'delayed.png',
    })])
  })

  it('replaces the image without changing the saved artwork role or media target', async () => {
    const before = saveCustomArtwork({
      contentId: 'episode:ninth-ward/s2e1', title: 'Return Fare', artworkType: 'episode-still',
      aspectRatio: '16:9', dataUrl: `data:image/png;base64,${TINY_PNG_BASE64}`,
      fileName: 'existing-still.png', fileSize: 96, width: 640, height: 360, mimeType: 'image/png',
    })
    await mount()
    const replace = host.querySelector<HTMLButtonElement>('button[title="Replace with a new image"]')
    expect(replace).not.toBeNull()
    await act(async () => { replace!.click() })
    await selectFileInModal(makeDisposablePng('square-replacement.png'))
    expect(host.querySelector('[aria-label="Existing artwork assignment"]')?.textContent).toContain('Episode Still · Return Fare')
    expect(host.querySelector('.artwork-type-btn')).toBeNull()
    const save = Array.from(host.querySelectorAll<HTMLButtonElement>('.artwork-modal-footer button')).find((button) => button.textContent?.includes('Save Replacement'))
    expect(save).toBeDefined()
    await vi.waitFor(() => expect(save!.disabled).toBe(false))
    await act(async () => { save!.click() })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(listCustomArtworks()).toEqual([expect.objectContaining({
      id: before.id, contentId: before.contentId, title: before.title, artworkType: 'episode-still',
      fileName: 'square-replacement.png', aspectRatio: '1:1', width: 256, height: 256,
    })])
  })

  it('preserves existing artwork and shows an error alert when removal persistence fails, then removes on retry', async () => {
    saveCustomArtwork({
      contentId: 'channel:bbc-two',
      title: 'BBC Two',
      artworkType: 'channel-logo',
      aspectRatio: '1:1',
      dataUrl: `data:image/png;base64,${TINY_PNG_BASE64}`,
      fileName: 'bbc-two.png',
      fileSize: 96,
      width: 256,
      height: 256,
      mimeType: 'image/png',
    })

    await mount()
    expect(host.textContent).toContain('BBC Two')

    const originalSetItem = window.localStorage.setItem.bind(window.localStorage)
    let failWrites = true
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (failWrites && key === 'kinora.custom_artwork.v1') {
        return // silent storage refusal
      }
      return originalSetItem(key, value)
    })

    const removeBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Restore Auto'),
    )
    expect(removeBtn).toBeDefined()

    await act(async () => {
      removeBtn!.click()
    })

    // Failed removal must not report success or drop the saved record.
    expect(host.querySelector('.artwork-action-error[role="alert"]')?.textContent).toContain(
      'Could not restore automatic artwork for BBC Two',
    )
    expect(host.textContent).not.toContain('Restored automatic artwork for BBC Two')
    expect(host.querySelectorAll('.artwork-card')).toHaveLength(1)
    expect(listCustomArtworks()).toHaveLength(1)

    // Retrying after storage recovers succeeds and clears the error banner.
    failWrites = false
    await act(async () => {
      removeBtn!.click()
    })

    expect(host.querySelector('.artwork-action-error[role="alert"]')).toBeNull()
    expect(host.querySelectorAll('.artwork-card')).toHaveLength(0)
    expect(listCustomArtworks()).toHaveLength(0)
  })
  it.each(['failure', 'success'] as const)('retires a previous profile image %s after switching profiles', async (outcome) => {
    seedProfileRegistryFixture('peer')
    await mount({ initialDemo: true })
    await click(buttonContaining('Upload & Assign Artwork'))
    let decoding!: () => void
    let started!: () => void
    const decodeStarted = new Promise<void>(resolve => { started = resolve })
    class PendingImage {
      naturalWidth = 256
      naturalHeight = 256
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) {
        decoding = () => outcome === 'failure' ? this.onerror?.() : this.onload?.()
        started()
      }
    }
    Object.defineProperty(window, 'Image', { value: PendingImage, configurable: true })
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [makeDisposablePng()], configurable: true })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await decodeStarted
    })
    expect(host.querySelector('[data-testid="artwork-active-profile"]')?.textContent).toBe('default')
    expect(host.querySelector('.artwork-modal-backdrop')).not.toBeNull()
    await click(buttonContaining('Switch test profile'))
    // The old owner disappears before the held decoder resolves, not as a consequence of its callback.
    expect(host.querySelector('[data-testid="artwork-active-profile"]')?.textContent).toBe('peer')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('peer')
    expect(host.querySelector('.artwork-modal-backdrop')).toBeNull()
    expect(listCustomArtworks()).toHaveLength(0)
    let peerRecord!: ReturnType<typeof saveCustomArtwork>
    await act(async () => {
      peerRecord = saveCustomArtwork({contentId:'channel:peer-fixture',title:'Peer channel',artworkType:'channel-logo',
        aspectRatio:'1:1',dataUrl:'data:image/png;base64,'+TINY_PNG_BASE64,fileName:'peer.png',fileSize:12,width:2,height:2,mimeType:'image/png'})
    })
    const peerBytes = localStorage.getItem('kinora.custom_artwork.v1')
    expect(peerBytes).not.toBeNull()
    await act(async () => { decoding() })
    expect(host.querySelector('[data-testid="artwork-active-profile"]')?.textContent).toBe('peer')
    expect(host.querySelector('.artwork-modal-backdrop')).toBeNull()
    expect(host.querySelector('.artwork-modal-error')).toBeNull()
    expect(localStorage.getItem('kinora.custom_artwork.v1')).toBe(peerBytes)
    expect(listCustomArtworks()).toEqual([peerRecord])
  })

})
