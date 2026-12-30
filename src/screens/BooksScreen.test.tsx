// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BooksScreen } from './BooksScreen'

const { cachedFiles, shelf, progressByProfile, store, nativeShell, catalogs, cacheBookFile, loadCachedBookFile, parseLocalBookFile, getDownloads, toast, removeBookshelfEntry, ownerEpoch, shelfDenied } = vi.hoisted(() => ({
  ownerEpoch: { current: 0 },
  shelfDenied: { current: false },
  cachedFiles: new Map<string, File>(),
  shelf: new Map<string, Array<Record<string, unknown>>>(),
  progressByProfile: new Map<string, Record<string, Record<string, unknown>>>(),
  store: {
    activeProfile: { id: 'profile-reader' },
    prefs: { contextualGuidance: true },
    setupStatus: 'idle',
    setupStep: '',
    setupCompletedSteps: [],
    isKidsMode: false,
  },
  nativeShell: { current: false },
  catalogs: [{ id: 'fixture-catalog', name: 'Fixture Catalogue', url: 'https://books.example.test/opds', isDefault: true }],
  cacheBookFile: vi.fn(),
  loadCachedBookFile: vi.fn(),
  parseLocalBookFile: vi.fn(),
  getDownloads: vi.fn(),
  toast: vi.fn(),
  removeBookshelfEntry: vi.fn(),
}))

vi.mock('../state/store', () => ({ useStore: () => store }))
vi.mock('../state/profiles', () => ({ isProfileStoreMutationAllowed:()=>true, useProfiles: () => ({ activeProfile: store.activeProfile, getProfileOwnershipSnapshot: () => ({profileId:store.activeProfile.id,epoch:ownerEpoch.current}) }) }))
vi.mock('../components/MediaCategoryPage', () => ({ MediaCategoryPage: ({ customBannerHero }: { customBannerHero: React.ReactNode }) => <main>{customBannerHero}</main> }))
vi.mock('../components/BookReaderModal', () => ({
  BookReaderModal: ({ isOpen, title, initialBook, onClose, shelfAdmission }: { isOpen: boolean; title: string; initialBook: { id: string } | null; onClose: () => void; shelfAdmission?: {bookId:string;message:string} }) =>
    isOpen ? <><output data-testid="reader" data-book-id={initialBook?.id}>{title}</output>{shelfAdmission?.bookId===initialBook?.id && <p data-testid="fixture-admission">{shelfAdmission?.message}</p>}<button data-testid="fixture-reader-close" type="button" onClick={onClose}>Close fixture reader</button></> : null,
}))
vi.mock('../components/OpdsCatalogModal', () => ({
    OpdsCatalogModal: ({ open, onOpenBook, onDownloadStarted }: {
      open: boolean
      onOpenBook: (book: { id: string; title: string; author: string; format: 'html'; chapters: { title: string; content: string[] }[] }, sourceFile: File) => void
      onDownloadStarted: (entry: { id: string; title: string; authors: string[] }, download: { id: string; extension: string; kind: string }) => void
    }) => open ? <>
      <button type="button" onClick={() => onOpenBook({
        id: 'opds-entry-42',
        title: 'Fixture OPDS Essay',
        author: 'Fixture Author',
        format: 'html',
        chapters: [{ title: 'First Chapter', content: ['Saved text.'] }],
      }, new File(['<h1>First Chapter</h1><p>Saved text.</p>'], 'Fixture OPDS Essay.html', { type: 'text/html' }))}>Open OPDS text book</button>
      <button type="button" onClick={() => onDownloadStarted(
        { id: 'opds-entry-epub', title: 'Fixture Downloaded Book', authors: ['Fixture Author'] },
        { id: 'book-download-opds', extension: 'epub', kind: 'book' },
      )}>Queue OPDS EPUB</button>
      <button type="button" onClick={() => onDownloadStarted(
        { id: 'opds-entry-epub', title: 'Fixture Downloaded Book', authors: ['Fixture Author'] },
        { id: 'book-download-opds', extension: 'epub', kind: 'video' },
      )}>Queue mismatched kind EPUB</button>
    </> : null,
}))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../components/Toast', () => ({ useToast: () => toast }))
vi.mock('../lib/opds', () => ({ fetchOpdsCatalogue: vi.fn() }))
vi.mock('../state/opdsCatalogs', async (importOriginal) => {
  const { OPDS_CATALOGS_STORAGE_KEY, OPDS_CATALOG_CHANGED } =
    await importOriginal<typeof import('../state/opdsCatalogs')>()
  return {
    OPDS_CATALOGS_STORAGE_KEY,
    OPDS_CATALOG_CHANGED,
    readOpdsCatalogReceipt:()=>({status:'ready',raw:null,catalogues:catalogs}),
    getOpdsCatalogs: () => catalogs,
    markOpdsCatalogValidated: () => true,
    removeOpdsCatalog: () => {},
    saveOpdsCatalog: () => true,
  }
})
vi.mock('../state/bookshelf', () => ({
  BOOKSHELF_CAPACITY: 60,
  cacheBookFile,
  loadCachedBookFile,
  loadBookshelf: (profileId = 'default') => shelf.get(profileId) ?? [],
  readBookshelf: (profileId = 'default') => {
    if(shelfDenied.current)return {status:'unavailable'}
    const entries=shelf.get(profileId)??[],raw=JSON.stringify(entries)
    return {status:'ready',entries,raw,isCurrent:()=>JSON.stringify(shelf.get(profileId)??[])===raw}
  },
  removeBookshelfEntry,
  saveBookshelfEntry: (entry: Record<string, unknown>, profileId = 'default', expectedRaw?: string | null, ownerCurrent:()=>boolean=()=>true) => {
    if(!ownerCurrent())return {status:'not-confirmed'}
    const current = shelf.get(profileId) ?? []
    if (expectedRaw !== undefined && expectedRaw !== JSON.stringify(current)) return { status: 'not-confirmed' }
    const previous = current.find(item => item.id === entry.id)
    if (!previous && current.length >= 60) return { status: 'full' }
    const merged={...previous,...entry}
    if(Object.prototype.hasOwnProperty.call(entry,'downloadId')&&entry.downloadId===undefined)delete merged.downloadId
    const next = [merged, ...current.filter((item) => item.id !== entry.id)]
    shelf.set(profileId, next)
    const raw = JSON.stringify(next)
    return { status: 'saved', entries: next, raw, isCurrent: () => ownerCurrent()&&JSON.stringify(shelf.get(profileId)) === raw }
  },
}))
vi.mock('../lib/bookParser', () => ({
  extractParagraphsFromHtml: vi.fn(),
  readBookProgress: (profileId: string) => ({ status: 'ready', profileId, raw: null, entries: progressByProfile.get(profileId) ?? {} }),
  parseLocalBookFile,
  parsePlainTextToChapters: vi.fn(),
}))
vi.mock('../lib/native', () => ({ fetchMetadata: vi.fn(), getDownloads, inNativeShell: () => nativeShell.current, startDownload: vi.fn() }))
vi.mock('../lib/downloader', async (read) => ({
  ...await read<typeof import('../lib/downloader')>(),
  getOfflinePlaybackUrl: (item: { id: string }) => `kstream://localhost/downloads/${item.id}/video.epub`,
  statusLabel: (status: string) => status,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('BooksScreen OPDS bookshelf persistence', () => {
  let host: HTMLDivElement
  let root: Root

  function RouteProbe() { const location=useLocation(); return <output data-testid="book-route">{location.pathname+location.search}</output> }

  const mount = async (path = '/books', downloadId?: string) => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(<MemoryRouter initialEntries={[downloadId ? { pathname: path, state: { bookDownloadId: downloadId } } : path]}><RouteProbe /><BooksScreen /></MemoryRouter>))
  }

  beforeEach(() => {
    ownerEpoch.current=0
    shelfDenied.current=false
    store.activeProfile = { id: 'profile-reader' }
    store.isKidsMode=false
    store.prefs.contextualGuidance = true
    cachedFiles.clear()
    shelf.clear()
    progressByProfile.clear()
    nativeShell.current = false
    cacheBookFile.mockReset().mockImplementation(async (id: string, file: File, profileId: string) => {
      cachedFiles.set(`${profileId}:${id}`, file)
      return true
    })
    loadCachedBookFile.mockReset().mockImplementation(async (id: string, profileId: string) => {const file=cachedFiles.get(`${profileId}:${id}`);return file?{status:'found',file}:{status:'missing'}})
    parseLocalBookFile.mockReset().mockResolvedValue({
      id: 'html:fixture-opds-essay',
      title: 'Fixture OPDS Essay',
      author: 'Fixture Author',
      format: 'html',
      chapters: [{ title: 'First Chapter', content: ['Saved text.'] }],
    })
    getDownloads.mockReset().mockResolvedValue([])
    toast.mockReset()
    removeBookshelfEntry.mockReset().mockImplementation(async (id: string, profileId = 'default') => {
      const next = (shelf.get(profileId) ?? []).filter(entry => entry.id !== id)
      shelf.set(profileId, next)
      return { status:'removed', entries:next, cleanup:'confirmed' }
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  it('keeps the exact shelf row and announces no removal on an unconfirmed write, then retries', async () => {
    const entry = { id:'txt:fixture', title:'Fixture saved book', author:'Reader', format:'txt',
      addedAt:'2026-12-10T00:00:00Z', lastOpenedAt:'2026-12-10T00:00:00Z', hasCachedFile:true }
    shelf.set('profile-reader',[entry])
    removeBookshelfEntry.mockResolvedValueOnce({status:'not-confirmed'})
    await mount()
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Remove Fixture saved book from bookshelf"]')!
    await act(async () => { button.focus(); button.click() })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Its cached file was kept')
    expect(document.activeElement).toBe(button)
    expect(host.textContent).toContain('Fixture saved book')
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Removed'),expect.anything())
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Removed'))
    await act(async () => button.click())
    expect(removeBookshelfEntry).toHaveBeenCalledWith(entry.id,'profile-reader',expect.any(Function),JSON.stringify([entry]))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector('[aria-label="Remove Fixture saved book from bookshelf"]')).toBeNull()
    expect(toast).toHaveBeenCalledWith('Removed "Fixture saved book" from bookshelf', {silent:true,level:'success'})
  })

  it('keeps sixty saved books and opens a new local book only for this session when capacity is reached',async()=>{
    const originals=Array.from({length:60},(_,i)=>({id:`book-${i}`,title:`Saved volume ${i}`,author:'Reader',format:'txt',
      addedAt:'2026-12-10T00:00:00Z',lastOpenedAt:'2026-12-10T00:00:00Z',hasCachedFile:true}))
    shelf.set('profile-reader',originals)
    const before=JSON.stringify(originals)
    parseLocalBookFile.mockResolvedValueOnce({id:'new-at-cap',title:'New at cap',author:'Reader',format:'txt',chapters:[{title:'Chapter 1',content:['Authored']} ]})
    await mount()
    await importFile(new File(['New at cap'],'new.txt'))
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('new-at-cap')
    expect(host.querySelector('[data-testid="fixture-admission"]')?.textContent).toContain('Session only. Bookshelf full (60).')
    expect(JSON.stringify(shelf.get('profile-reader'))).toBe(before)
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Bookshelf capacity reached (60 books)')
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Existing saved books and files were kept'), {silent:true,level:'warning'})
  })

  it('can reveal and reopen a saved book beyond the initial shelf page', async () => {
    shelf.set('profile-reader', Array.from({ length: 12 }, (_, index) => ({
      id: `twelve-book-${index}`, title: `Stored volume ${index + 1}`, author: 'Reader Fixture',
      format: 'txt', addedAt: '2026-12-10T00:00:00Z', lastOpenedAt: '2026-12-10T00:00:00Z',
      hasCachedFile: index === 8,
    })))
    cachedFiles.set('profile-reader:twelve-book-8', new File(['Ninth book content'], 'ninth.txt', { type: 'text/plain' }))
    await mount()
    const bookButton = () => [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Stored volume 9 (TXT)'))
    expect(bookButton()).toBeUndefined()
    const more = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Show more saved books'))
    await act(async () => { more?.click() })
    expect(bookButton()).not.toBeUndefined()
    expect(document.activeElement).toBe(bookButton())
    await act(async () => { bookButton()?.click() })
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('twelve-book-8')
  })

  const importFile = async (file: File) => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  }

  const parsedText = (id: string, title: string) => ({
    id, title, author: 'Authored books', format: 'txt', chapters: [{ title: 'Opening', content: [title] }],
  })

  it.each(['success', 'error'] as const)('keeps the newer local import when the first parse returns a late %s', async (outcome) => {
    const prior = parsedText('stale-first', 'Old import')
    const next = parsedText('active-next', 'Newest import')
    let release!: () => void
    parseLocalBookFile.mockImplementationOnce(() => new Promise((resolve, reject) => {
      release = () => outcome === 'success' ? resolve(prior) : reject(new Error('Obsolete file error'))
    })).mockResolvedValueOnce(next)
    await mount()
    await importFile(new File(['Older'], 'old.txt'))
    await importFile(new File(['Newer'], 'new.txt'))
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(next.id)
    await act(async () => { release() })
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(next.id)
    expect(shelf.get('profile-reader')?.map(item => item.id)).toEqual([next.id])
    expect(toast.mock.calls.flat()).not.toContain('Obsolete file error')
    expect(cacheBookFile.mock.calls.some(([id, , owner]) => id === prior.id && owner === 'profile-reader')).toBe(false)
  })

  it('retires a held local import after A to B to A before any render or effect',async()=>{
    let release!:()=>void
    const stale=parsedText('retired-edition','Retired import')
    parseLocalBookFile.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve(stale)}))
    await mount()
    await importFile(new File(['Retired bytes'],'retired.txt'))
    store.activeProfile={id:'profile-other'};ownerEpoch.current++
    store.activeProfile={id:'profile-reader'};ownerEpoch.current++
    await act(async()=>{release()})
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(shelf.get('profile-reader')).toBeUndefined()
    expect(shelf.get('profile-other')).toBeUndefined()
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    await act(async()=>root.render(<MemoryRouter><BooksScreen /></MemoryRouter>))
    const next=parsedText('current-edition','Current import')
    parseLocalBookFile.mockResolvedValueOnce(next)
    await importFile(new File(['Current bytes'],'current.txt'))
    expect(cacheBookFile).toHaveBeenCalledTimes(1)
    expect(shelf.get('profile-reader')?.map(entry=>entry.id)).toEqual([next.id])
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(next.id)
  })

  it('rejects OPDS callbacks captured by an old modal after A to B to A before render',async()=>{
    await mount()
    const click=(label:string)=>act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.includes(label))!.click())
    await click('Browse OPDS Catalogues')
    store.activeProfile={id:'profile-other'};ownerEpoch.current++
    store.activeProfile={id:'profile-reader'};ownerEpoch.current++
    await click('Queue OPDS EPUB')
    await click('Open OPDS text book')
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(shelf.get('profile-reader')).toBeUndefined()
    expect(shelf.get('profile-other')).toBeUndefined()
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
  })

  it.each(['changed','deleted'] as const)('refuses stale direct row when the persisted row is %s without using old download or cache flags',async(change)=>{
    const original={id:'download:changed',title:'Changed edition',author:'Reader',format:'txt',hasCachedFile:false,downloadId:'obsolete'}
    shelf.set('profile-reader',[original])
    await mount()
    const updated=change==='changed'?[{...original,title:'Changed current edition',hasCachedFile:true,downloadId:'current'}]:[]
    shelf.set('profile-reader',updated)
    await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.includes('Changed edition (TXT)'))!.click())
    expect(getDownloads).not.toHaveBeenCalled()
    expect(loadCachedBookFile).not.toHaveBeenCalled()
    expect(cacheBookFile).not.toHaveBeenCalled()
    if(change==='changed')expect(host.textContent).toContain('Changed current edition')
    else expect(host.textContent).not.toContain('Changed edition (TXT)')
    expect(shelf.get('profile-reader')).toEqual(updated)
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
  })

  it('does not cache or show a delayed completed download after the newer local file opens', async () => {
    const prior = parsedText('stale-download', 'Old download')
    const next = parsedText('local-winner', 'Newest import')
    const item = { id: 'old-download', title: 'Old download', kind: 'book', extension: 'epub', status: 'completed', totalBytes: 256 }
    getDownloads.mockResolvedValue([item])
    let release!: () => void
    const fetchFile = vi.fn(() => new Promise<Response>((resolve) => {
      release = () => resolve(new Response(new Blob(['Download'])))
    }))
    vi.stubGlobal('fetch', fetchFile)
    parseLocalBookFile.mockImplementation(async (file: File) => file.name === 'new.txt' ? next : prior)
    await mount('/books', item.id)
    await vi.waitFor(() => expect(fetchFile).toHaveBeenCalledOnce())
    await importFile(new File(['New local bytes'], 'new.txt'))
    await act(async () => { release() })
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(next.id)
    expect(cacheBookFile.mock.calls.map(([id]) => id)).toEqual([next.id])
    expect(shelf.get('profile-reader')?.map(item => item.id)).toEqual([next.id])
  })

  it.each(['succeeds', 'fails'] as const)('keeps the latest bookshelf selection when the earlier file %s late', async (lateOutcome) => {
    const savedAt = '2026-12-10T00:00:00Z'
    const earlier = { id: 'older-txt', title: 'First local book', author: 'Fixture', format: 'txt', addedAt: savedAt, lastOpenedAt: savedAt, hasCachedFile: true }
    const later = { ...earlier, id: 'newer-txt', title: 'Second local book' }
    shelf.set('profile-reader', [earlier, later])
    cachedFiles.set('profile-reader:older-txt', new File(['Old file'], 'first.txt'))
    cachedFiles.set('profile-reader:newer-txt', new File(['New file'], 'second.txt'))
    const book = { id: 'parsed-book', title: 'Fixture', author: 'Fixture', format: 'txt', chapters: [{ title: 'One', content: ['Generated text'] }] }
    let releaseFirst!: () => void
    parseLocalBookFile.mockImplementationOnce(() => new Promise((resolve, reject) => {
      releaseFirst = () => lateOutcome === 'succeeds' ? resolve(book) : reject(new Error('Old read failed'))
    }))
    parseLocalBookFile.mockResolvedValue(book)
    await mount()
    const choose = async (title: string) => {
      await act(async () => {
        [...host.querySelectorAll<HTMLButtonElement>('.bookshelf-item button')]
          .find((button) => button.textContent?.includes(title))!.click()
      })
    }
    await choose(earlier.title)
    await choose(later.title)
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(later.id)
    await act(async () => releaseFirst())
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(later.id)
    expect(shelf.get('profile-reader')?.[0]?.id).toBe(later.id)
    expect(shelf.get('profile-reader')?.find((entry) => entry.id === earlier.id)).toEqual(earlier)
    expect(host.textContent).not.toContain('could not be read')
    await choose(earlier.title)
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(earlier.id)
  })

  it('caches an opened OPDS text book and reopens it with the same progress key after remount', async () => {
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Browse OPDS Catalogues'))?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Open OPDS text book'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Open OPDS text book'))?.click()
    })

    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('opds-entry-42')
    expect(shelf.get('profile-reader')?.[0]).toMatchObject({ id: 'opds-entry-42', hasCachedFile: true, format: 'html' })
    expect(cacheBookFile).toHaveBeenCalledWith('opds-entry-42', expect.any(File), 'profile-reader', expect.any(Function))

    parseLocalBookFile.mockImplementationOnce(async (file: File, current: () => boolean, signal: AbortSignal) => {
      expect(file).toBeInstanceOf(File)
      expect(current()).toBe(true)
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal.aborted).toBe(false)
      return {
        id: 'html:cached-edition',
        title: 'Different embedded title',
        author: 'Local Resource',
        format: 'html',
        chapters: [{ title: 'First Chapter', content: ['Saved text.'] }],
      }
    })

    act(() => root.unmount())
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture OPDS Essay (HTML)'))?.click()
    })

    expect(loadCachedBookFile).toHaveBeenCalledWith('opds-entry-42', 'profile-reader', expect.objectContaining({isCurrent:expect.any(Function)}))
    expect(parseLocalBookFile).toHaveBeenCalledWith(expect.any(File), expect.any(Function), expect.any(AbortSignal))
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('opds-entry-42')
    expect(host.querySelector('[data-testid="reader"]')?.textContent).toBe('Fixture OPDS Essay')
  })

  it('keeps OPDS book metadata on the shelf when the local file cache fails', async () => {
    cacheBookFile.mockResolvedValue(false)
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Browse OPDS Catalogues'))?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Open OPDS text book'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Open OPDS text book'))?.click()
    })

    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('opds-entry-42')
    expect(shelf.get('profile-reader')?.[0]).toMatchObject({ id: 'opds-entry-42', hasCachedFile: false, format: 'html' })
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('could not be cached'), {silent:true,level:'error'})
    expect(host.querySelector('[data-testid="fixture-admission"]')?.textContent).toContain('Offline file not confirmed.')

    act(() => root.unmount())
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture OPDS Essay (HTML)'))?.click()
    })
    const recovery = await vi.waitFor(() => {
      const node = host.querySelector('[role="status"]')
      expect(node?.textContent).toContain('The saved book file is not available on this device.')
      return node
    })
    expect(recovery?.textContent).toContain('Your reading progress is still saved to this profile.')
  })

  it('opens a completed OPDS download and reopens it after remount through its saved download id', async () => {
    cacheBookFile.mockImplementation(async () => false)
    getDownloads.mockResolvedValue([{
      id: 'book-download-7',
      title: 'Fixture Downloaded Book',
      kind: 'book',
      extension: 'epub',
      status: 'completed',
      totalBytes: 64,
      downloadedBytes: 64,
    }])
    parseLocalBookFile.mockResolvedValue({
      id: 'epub:fixture-downloaded-book',
      title: 'Fixture Downloaded Book',
      author: 'Fixture Author',
      format: 'epub',
      chapters: [{ title: 'First Chapter', content: ['Downloaded text.'] }],
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['fixture epub']) }))

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(<MemoryRouter initialEntries={[{ pathname: '/books', state: { bookDownloadId: 'book-download-7' } }]}><BooksScreen /></MemoryRouter>))
    expect(getDownloads).toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Opened "Fixture Downloaded Book", but its file could not be cached or confirmed'), {silent:true,level:'error'})
    await vi.waitFor(() => expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('download:book-download-7'))
    expect(shelf.get('profile-reader')?.[0]).toMatchObject({ id: 'download:book-download-7', downloadId: 'book-download-7', hasCachedFile: false })

    act(() => root.unmount())
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture Downloaded Book (EPUB)'))?.click()
    })

    await vi.waitFor(() => expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('download:book-download-7'))
    expect(getDownloads).toHaveBeenCalledTimes(2)
    expect(parseLocalBookFile).toHaveBeenCalledTimes(2)
  })

  it('refuses an ordinary OPDS download receipt whose extension is EPUB but whose kind is not book', async () => {
    const owned = { id:'owned-book', title:'Owned book', author:'Reader', format:'txt', hasCachedFile:true }
    const peer = { ...owned, title:'Peer book' }
    const ownedFile = new File(['Owned bytes'], 'owned.txt')
    const peerFile = new File(['Peer bytes'], 'peer.txt')
    shelf.set('profile-reader',[owned]); shelf.set('profile-other',[peer])
    cachedFiles.set('profile-reader:owned-book',ownedFile)
    cachedFiles.set('profile-other:owned-book',peerFile)
    await mount()
    const click=(label:string)=>act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.includes(label))!.click())
    await click('Browse OPDS Catalogues')
    await click('Queue mismatched kind EPUB')
    expect(shelf.get('profile-reader')).toEqual([owned])
    expect(shelf.get('profile-other')).toEqual([peer])
    expect(cachedFiles.size).toBe(2)
    expect(cachedFiles.get('profile-reader:owned-book')).toBe(ownedFile)
    expect(cachedFiles.get('profile-other:owned-book')).toBe(peerFile)
    expect(cacheBookFile).not.toHaveBeenCalled()
    const message='A download was reported, but its item type is not a book. Existing bookshelf records and files were kept. View Downloads to inspect the reported item.'
    expect(toast).toHaveBeenCalledWith(message, expect.objectContaining({level:'error',transientKey:expect.stringContaining('bookshelf:profile-reader:')}))
    expect(host.querySelector('.bookshelf-persistent-notice')?.textContent).toContain(message)
    // A matching ordinary receipt is still admitted via the same callback.
    await click('Queue OPDS EPUB')
    expect(shelf.get('profile-reader')?.map(row=>row.id)).toEqual(['download:book-download-opds','owned-book'])
    expect(shelf.get('profile-other')).toEqual([peer])
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(host.querySelector('.bookshelf-persistent-notice')).toBeNull()
  })

  it('keeps an acquired OPDS title on the profile shelf until its download completes, then opens it', async () => {
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Browse OPDS Catalogues'))?.click()
    })
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Queue OPDS EPUB'))?.click()
    })
    expect(shelf.get('profile-reader')?.[0]).toMatchObject({
      id: 'download:book-download-opds', title: 'Fixture Downloaded Book', author: 'Fixture Author',
      format: 'epub', hasCachedFile: false, downloadId: 'book-download-opds',
    })

    const downloadsOpened = vi.fn()
    window.addEventListener('kinora:open-downloads', downloadsOpened)
    getDownloads.mockResolvedValue([{ id: 'book-download-opds', title: 'Fixture Downloaded Book', kind: 'book', extension: 'epub', status: 'downloading', totalBytes: 80, downloadedBytes: 32 }])
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture Downloaded Book (EPUB)'))?.click()
    })
    expect(getDownloads).toHaveBeenCalledWith(true)
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('is downloading'), expect.objectContaining({ label: 'View Downloads' }))
    expect(host.textContent).not.toContain('saved book file is not available')
    const viewDownloads = toast.mock.calls.at(-1)?.[1]?.run
    await act(async () => viewDownloads?.())
    expect(downloadsOpened).toHaveBeenCalledOnce()
    window.removeEventListener('kinora:open-downloads', downloadsOpened)

    const blockedFetch = vi.fn()
    vi.stubGlobal('fetch', blockedFetch)
    for (const [errorMessage, label] of [
      ['Cancellation cleanup is pending. Saved progress may remain; retry cleanup.', 'awaiting cancellation cleanup'],
      ['Download removal is pending. Saved data may remain; retry Delete.', 'awaiting removal'],
    ] as const) {
      getDownloads.mockResolvedValue([{ id: 'book-download-opds', title: 'Fixture Downloaded Book', kind: 'book', extension: 'epub', status: 'cancelled', totalBytes: 80, downloadedBytes: 32, filePath: '/authored/partial.epub', errorMessage }])
      await act(async () => {
        Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture Downloaded Book (EPUB)'))?.click()
      })
      expect(toast).toHaveBeenLastCalledWith(expect.stringContaining(label), expect.objectContaining({ label: 'View Downloads' }))
      expect(blockedFetch).not.toHaveBeenCalled()
      expect(parseLocalBookFile).not.toHaveBeenCalled()
      expect(shelf.get('profile-reader')?.[0]?.downloadId).toBe('book-download-opds')
    }
    getDownloads.mockResolvedValue([{ id: 'book-download-opds', title: 'Fixture Downloaded Book', kind: 'book', extension: 'epub', status: 'completed', totalBytes: 80, downloadedBytes: 80 }])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['fixture epub']) }))
    parseLocalBookFile.mockResolvedValue({
      id: 'epub:fixture-downloaded-book', title: 'Fixture Downloaded Book', author: 'Fixture Author', format: 'epub',
      chapters: [{ title: 'First Chapter', content: ['Downloaded text.'] }],
    })
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture Downloaded Book (EPUB)'))?.click()
    })
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('download:book-download-opds')

    act(() => root.unmount())
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture Downloaded Book (EPUB)'))?.click()
    })
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('download:book-download-opds')
    expect(loadCachedBookFile).toHaveBeenCalledWith('download:book-download-opds', 'profile-reader', expect.objectContaining({isCurrent:expect.any(Function)}))
  })

  it('reports a refused downloaded body in place and retries the same verified edition exactly once', async () => {
    const item = { id: 'body-download-097', kind: 'book', status: 'completed', title: 'Owned book', extension: 'epub',
      totalBytes: 32, downloadedBytes: 32 }
    getDownloads.mockResolvedValue([item])
    let releaseFailure!: (value: { ok: boolean }) => void
    let releaseSuccess!: (value: { ok: boolean; blob: () => Promise<Blob> }) => void
    const read = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { releaseFailure = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { releaseSuccess = resolve }))
    vi.stubGlobal('fetch', read)
    await mount('/books', item.id)
    const scope = () => host.querySelector<HTMLElement>('[data-downloaded-reader-opening]')
    const retry = () => [...(scope()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(button => button.textContent?.trim() === 'Retry opening download') ?? null
    const cancel = () => [...(scope()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(button => button.textContent?.trim() === 'Cancel opening book') ?? null
    expect(scope()?.dataset.phase).toBe('opening')
    expect(scope()?.querySelector('[role="status"]')?.textContent).toContain('Opening downloaded book')
    expect(retry()).toBeNull()
    expect(cancel()).not.toBeNull()
    expect(shelf.has('profile-reader')).toBe(false)
    await act(async () => { releaseFailure({ ok: false }) })
    expect(scope()?.dataset.phase).toBe('failed')
    expect(scope()?.querySelector('[role="status"]')?.textContent).toContain('Could not open the downloaded book.')
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    expect(parseLocalBookFile).not.toHaveBeenCalled()
    expect(cacheBookFile).not.toHaveBeenCalled()
    const control = retry()!
    control.focus()
    await act(async () => {
      control.click()
      control.click()
    })
    expect(scope()?.dataset.phase).toBe('opening')
    expect(retry()).toBe(control)
    expect(control.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(control)
    expect(getDownloads.mock.calls).toEqual([[true], [true]])
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls.map(([url]) => url)).toEqual(Array.from({ length: 2 }, () => 'kstream://localhost/downloads/body-download-097/video.epub'))
    const signals = read.mock.calls.map(([, options]) => options?.signal)
    expect(signals.every(signal => signal instanceof AbortSignal)).toBe(true)
    expect(signals[0]).not.toBe(signals[1])
    expect(signals[1]?.aborted).toBe(false)
    await act(async () => {
      releaseSuccess({ ok: true, blob: async () => new Blob(['owned book bytes']) })
    })
    expect(scope()).toBeNull()
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('download:body-download-097')
    expect(shelf.get('profile-reader')).toHaveLength(1)
    expect(shelf.get('profile-reader')?.[0]).toMatchObject({ id: 'download:body-download-097', downloadId: item.id, hasCachedFile: true })
    expect(cacheBookFile).toHaveBeenCalledTimes(1)
  })

  it('never publishes a late refused download after a newer saved book is selected', async () => {
    const previous = { id: 'kept-txt', title: 'Kept book', author: 'Owner', format: 'txt',
      fileName: 'kept.txt', hasCachedFile: true, addedAt: '2026-12-10', lastOpenedAt: '2026-12-10' }
    shelf.set('profile-reader', [previous])
    cachedFiles.set('profile-reader:kept-txt', new File(['owned newer text'], 'kept.txt'))
    getDownloads.mockResolvedValue([{ id: 'old-body-download', kind: 'book', status: 'completed', title: 'Retired book',
      extension: 'epub', totalBytes: 32, downloadedBytes: 32 }])
    let refuse!: (cause: Error) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise((_, reject) => { refuse = reject })))
    await mount('/books', 'old-body-download')
    expect(host.querySelector('[data-downloaded-reader-opening]')).not.toBeNull()
    const kept = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Kept book (TXT)'))
    expect(kept).toBeDefined()
    await act(async () => { kept?.click() })
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('kept-txt')
    await act(async () => { refuse(new Error('/private-retired-body')) })
    expect(host.querySelector('[data-downloaded-reader-opening]')).toBeNull()
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('kept-txt')
    expect(shelf.get('profile-reader')?.map(entry => entry.id)).toEqual(['kept-txt'])
    expect(toast).not.toHaveBeenCalled()
  })

  it('does not read a downloaded book larger than the reader cache limit', async () => {
    getDownloads.mockResolvedValue([{
      id: 'book-download-large',
      title: 'Large Fixture Book',
      kind: 'book',
      extension: 'epub',
      status: 'completed',
      totalBytes: 25 * 1024 * 1024 + 1,
      downloadedBytes: 25 * 1024 * 1024 + 1,
    }])
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(<MemoryRouter initialEntries={[{ pathname: '/books', state: { bookDownloadId: 'book-download-large' } }]}><BooksScreen /></MemoryRouter>))

    expect(fetch).not.toHaveBeenCalled()
    expect(parseLocalBookFile).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('Only completed books up to 25 MiB can be opened in Kinora Reader.')
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
  })

  it('does not open or save a missing, incomplete, or non-book download', async () => {
    for (const item of [undefined, {
      id: 'book-download-incomplete', title: 'Incomplete Book', kind: 'book', extension: 'epub', status: 'downloading', totalBytes: 8, downloadedBytes: 4,
    }, {
      id: 'video-download', title: 'Fixture Video', kind: 'video', extension: 'epub', status: 'completed', totalBytes: 8, downloadedBytes: 8,
    }]) {
      getDownloads.mockResolvedValueOnce(item ? [item] : [])
      host = document.createElement('div')
      document.body.appendChild(host)
      root = createRoot(host)
      await act(async () => root.render(<MemoryRouter initialEntries={[{ pathname: '/books', state: { bookDownloadId: item?.id ?? 'missing-book' } }]}><BooksScreen /></MemoryRouter>))

      expect(host.querySelector('[data-testid="reader"]')).toBeNull()
      expect(parseLocalBookFile).not.toHaveBeenCalled()
      expect(cacheBookFile).not.toHaveBeenCalled()
      expect(shelf.get('profile-reader')).toBeUndefined()
      expect(toast).toHaveBeenCalledWith('This completed book download is no longer available.')

      act(() => root.unmount())
      host.remove()
    }
  })

  it('does not expose another profile\'s saved book after switching profiles', async () => {
    shelf.set('profile-reader', [{ id: 'private-book', title: 'Private Reader Book', author: 'A', format: 'epub', fileName: 'private.epub', hasCachedFile: true }])
    cachedFiles.set('profile-reader:private-book', new File(['private book'], 'private.epub'))
    await mount()
    expect(host.textContent).toContain('Private Reader Book')
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Private Reader Book (EPUB)'))?.click()
    })
    await vi.waitFor(() => expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('private-book'))

    store.activeProfile = { id: 'profile-other' }
    await act(async () => root.render(<MemoryRouter><BooksScreen /></MemoryRouter>))

    expect(host.textContent).not.toContain('Private Reader Book')
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    expect(loadCachedBookFile.mock.calls.some(([id,owner])=>id==='private-book'&&owner==='profile-other')).toBe(false)
  })

  it('does not request or replace an existing download when cached file access is unavailable, then retries the owned cache',async()=>{
    const entry={id:'download:protected-fixture',title:'Protected cached book',author:'Reader',format:'txt',hasCachedFile:true,downloadId:'protected-fixture'}
    shelf.set('profile-reader',[entry])
    const original=JSON.stringify([entry])
    loadCachedBookFile.mockResolvedValueOnce({status:'unavailable'})
    cachedFiles.set('profile-reader:'+entry.id,new File(['Owned bytes'],'protected.txt'))
    await mount()
    await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.includes('Protected cached book (TXT)'))!.click())
    expect(host.textContent).toContain('Cache unavailable. No download or file change. Reading progress kept.')
    expect(getDownloads).not.toHaveBeenCalled()
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(parseLocalBookFile).not.toHaveBeenCalled()
    expect(JSON.stringify(shelf.get('profile-reader'))).toBe(original)
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    const retry=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Retry saved book')!
    await act(async()=>{retry.focus();retry.click()})
    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(entry.id)
    expect(getDownloads).not.toHaveBeenCalled()
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(retry.isConnected).toBe(false)
    const close=host.querySelector<HTMLButtonElement>('[data-testid="fixture-reader-close"]')!
    await act(async()=>{close.focus();close.click()})
    await vi.waitFor(()=>expect(document.activeElement).toBe(host.querySelector('.bookshelf-item-actions > button')))
  })

  it.each([true,false])('restores focus after an exact bookshelf retry (entries=%s)',async(hasEntries)=>{
    if(hasEntries)shelf.set('profile-reader',[{id:'owned-focus',title:'Owned focus',author:'Reader',format:'txt',hasCachedFile:true}])
    shelfDenied.current=true
    await mount()
    const retry=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Retry bookshelf')!
    await act(async()=>{retry.focus();retry.click()})
    expect(document.activeElement).toBe(retry)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('records could not be read safely')
    shelfDenied.current=false
    await act(async()=>retry.click())
    expect(retry.isConnected).toBe(false)
    const expected=hasEntries?host.querySelector('[type="search"]'):[...host.querySelectorAll('button')].find(b=>b.textContent?.includes('Open a local book'))
    expect(expected).toBeTruthy()
    await vi.waitFor(()=>expect(document.activeElement).toBe(expected))
  })

  it.each(['failure', 'success'] as const)('retires a held cached PDF decision when the same-profile durable shelf row changes before %s', async (outcome) => {
    const prior = { id: 'owned-pdf', title: 'Prior PDF', author: 'A', format: 'pdf', fileName: 'prior.pdf', hasCachedFile: true }
    const replacement = { ...prior, title: 'Current PDF', fileName: 'current.pdf' }
    shelf.set('profile-reader', [prior])
    const originalFile = new File(['authored prior header'], 'prior.pdf', { type: 'application/pdf' })
    cachedFiles.set('profile-reader:owned-pdf', originalFile)
    let finish!: () => void
    let admitted!: { current: () => boolean; signal: AbortSignal }
    parseLocalBookFile.mockImplementationOnce((file: File, current: () => boolean, signal: AbortSignal) => {
      expect(file).toBe(originalFile)
      admitted = {current, signal}
      return new Promise((resolve, reject) => {
        finish = () => outcome === 'failure'
          ? reject(new Error('Retired PDF decode failure'))
          : resolve({id: 'retired-pdf', title: 'Retired decoded PDF', author: 'A', format: 'pdf', chapters: []})
      })
    })
    await mount()
    await act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Prior PDF (PDF)'))!.click()
    })
    await vi.waitFor(() => expect(admitted).toBeTruthy())
    expect(admitted.current()).toBe(true)
    expect(admitted.signal.aborted).toBe(false)
    shelf.set('profile-reader', [replacement])
    expect(admitted.current()).toBe(false)
    await act(async () => finish())
    expect(admitted.signal.aborted).toBe(true)
    expect(host.textContent).toContain('Current PDF')
    expect(host.textContent).not.toContain('saved book file could not be read')
    expect(host.textContent).not.toContain('Retired PDF decode failure')
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    expect(shelf.get('profile-reader')).toEqual([replacement])
    expect(cachedFiles.get('profile-reader:owned-pdf')).toBe(originalFile)
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(toast.mock.calls.some(([message]) => String(message).includes('Saved bookshelf records changed'))).toBe(true)
  })

  it('distinguishes a cached book that cannot be parsed from a missing file', async () => {
    const entry = { id: 'corrupt-book', title: 'Unreadable Book', author: 'A', format: 'epub', fileName: 'unreadable.epub', hasCachedFile: true }
    shelf.set('profile-reader', [entry])
    cachedFiles.set('profile-reader:corrupt-book', new File(['bad epub'], 'unreadable.epub'))
    parseLocalBookFile.mockRejectedValueOnce(new Error('Fixture parser detail'))
    await mount()

    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Unreadable Book (EPUB)'))?.click()
    })

    const status = host.querySelector('[role="status"]')
    expect(status?.textContent).toContain('saved book file could not be read')
    expect(status?.textContent).toContain('reading progress is still saved')
    expect(status?.textContent).not.toContain('not available on this device')
    expect(status?.textContent).not.toContain('Fixture parser detail')
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
  })

  it('explains a missing downloaded book, offers available recovery routes, and keeps its profile progress', async () => {
    const entry = {
      id: 'download:book-removed',
      title: 'Fixture Downloaded Book',
      author: 'Fixture Author',
      format: 'epub',
      addedAt: '2026-11-30T00:00:00Z',
      lastOpenedAt: '2026-12-01T00:00:00Z',
      fileName: 'fixture.epub',
      hasCachedFile: false,
      downloadId: 'book-removed',
    }
    shelf.set('profile-reader', [entry])
    const progress = {
      bookKey: entry.id,
      title: entry.title,
      chapterIndex: 2,
      totalChapters: 5,
      percent: 60,
      bookmarks: [{ id: 'bookmark-3', chapterIndex: 2, label: 'Section 3' }],
      updatedAt: '2026-12-02T00:00:00Z',
    }
    progressByProfile.set('profile-reader', { [entry.id]: progress })
    nativeShell.current = true
    getDownloads.mockResolvedValue([])
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture Downloaded Book (EPUB)'))?.click()
    })

    const recovery = await vi.waitFor(() => {
      const status = host.querySelector('[role="status"]')
      expect(status?.textContent).toContain('The saved book file is not available on this device.')
      return status?.closest('.bookshelf-row-recovery')
    })
    expect(recovery?.querySelector('[role="status"]')?.textContent).toContain('Your reading progress is still saved to this profile.')
    expect(Array.from(recovery?.querySelectorAll('button') ?? [], (button) => button.textContent)).toEqual([
      'Retry saved book', 'Choose matching file', 'Browse OPDS Catalogues', 'View Downloads',
    ])
    expect(shelf.get('profile-reader')).toEqual([entry])
    expect(progressByProfile.get('profile-reader')?.[entry.id]).toEqual(progress)

    const downloadsOpened = vi.fn()
    window.addEventListener('kinora:open-downloads', downloadsOpened)
    await act(async () => [...recovery?.querySelectorAll<HTMLButtonElement>('button')??[]].find(b=>b.textContent==='Choose matching file')?.click())
    expect(document.querySelector<HTMLInputElement>('input[type="file"]')?.accept).toContain('.epub')
    await act(async () => [...recovery?.querySelectorAll<HTMLButtonElement>('button')??[]].find(b=>b.textContent==='View Downloads')?.click())
    expect(downloadsOpened).toHaveBeenCalledOnce()
    window.removeEventListener('kinora:open-downloads', downloadsOpened)
  })

  it.each([true, false])('keeps the browser capability message while optional guidance is %s', async (enabled) => {
    store.prefs.contextualGuidance = enabled
    await mount()
    expect(host.textContent).toContain('Browser preview cannot fetch OPDS catalogue addresses.')
    const tip = host.querySelector('aside.contextual-tip')
    if (enabled) {
      expect(tip?.textContent).toContain('To browse an OPDS address, use the desktop app.')
      expect(tip?.querySelector('a')?.getAttribute('href')).toBe('/help')
    } else {
      expect(tip).toBeNull()
    }
  })

  it('does not advertise native OPDS or Downloads recovery in browser preview', async () => {
    shelf.set('profile-reader', [{
      id: 'download:book-browser', title: 'Browser Fixture Book', author: 'Fixture Author', format: 'epub',
      addedAt: '2026-11-30T00:00:00Z', lastOpenedAt: '2026-12-01T00:00:00Z', hasCachedFile: false, downloadId: 'book-browser',
    }])
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Browser Fixture Book (EPUB)'))?.click()
    })
    const status = await vi.waitFor(() => {
      const node = host.querySelector('[role="status"]')
      expect(node?.textContent).toContain('The saved book file is not available on this device.')
      return node?.closest('.bookshelf-row-recovery')
    })
    expect(status?.textContent).toContain('Choose matching file')
    expect(status?.textContent).not.toContain('Browse OPDS Catalogues')
    expect(status?.textContent).not.toContain('View Downloads')
  })

  it('restores a matching local file under the missing book id and preserves its profile progress', async () => {
    const entry = {
      id: 'download:book-recovered', title: 'Recovered Fixture Book', author: 'Fixture Author', format: 'epub',
      addedAt: '2026-11-30T00:00:00Z', lastOpenedAt: '2026-12-01T00:00:00Z', fileName: 'old.epub', hasCachedFile: false, downloadId: 'book-gone',
    }
    const progress = {
      bookKey: entry.id, title: entry.title, chapterIndex: 1, totalChapters: 4, percent: 25,
      bookmarks: [{ id: 'bookmark-1', chapterIndex: 1, label: 'Saved place' }], updatedAt: '2026-12-02T00:00:00Z',
    }
    shelf.set('profile-reader', [entry])
    progressByProfile.set('profile-reader', { [entry.id]: progress })
    parseLocalBookFile.mockResolvedValue({
      id: 'epub:new-file-id', title: entry.title, author: entry.author, format: 'epub',
      chapters: [{ title: 'Chapter 1', content: ['Recovered text.'] }],
    })
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Recovered Fixture Book (EPUB)'))?.click()
    })
    const status = await vi.waitFor(() => {
      const node = host.querySelector('.bookshelf-row-recovery')
      expect(node?.textContent).toContain('Choose matching file')
      return node
    })
    await act(async () => [...status?.querySelectorAll<HTMLButtonElement>('button')??[]].find(b=>b.textContent==='Choose matching file')?.click())
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const file = new File(['book content'], 'Recovered Fixture Book.epub', { type: 'application/epub+zip' })
    await act(async () => {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe(entry.id)
    expect(shelf.get('profile-reader')?.[0]).toMatchObject({
      id: entry.id, title: entry.title, addedAt: entry.addedAt, fileName: file.name, hasCachedFile: true,
    })
    expect(shelf.get('profile-reader')?.[0]).not.toHaveProperty('downloadId')
    expect(progressByProfile.get('profile-reader')?.[entry.id]).toEqual(progress)
  })

  it.each(['changed','deleted'] as const)('refuses stale manual recovery when the selected row is %s',async(change)=>{
    const entry={id:'manual-recovery',title:'Recovery fixture',author:'Reader',format:'txt',hasCachedFile:false}
    shelf.set('profile-reader',[entry])
    const peer={id:'peer',title:'Peer',format:'txt'}
    shelf.set('profile-other',[peer])
    await mount()
    const click=(label:string,within:ParentNode=host)=>act(async()=>[...within.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent===label)!.click())
    await click('Recovery fixture (TXT)')
    const recovery=await vi.waitFor(()=>{const region=host.querySelector('.bookshelf-row-recovery')!;expect(region.textContent).toContain('Choose matching file');return region})
    await click('Choose matching file',recovery)
    const updated=change==='changed'?[{...entry,title:'Newer metadata',downloadId:'newer',hasCachedFile:true}]:[]
    shelf.set('profile-reader',updated)
    parseLocalBookFile.mockResolvedValueOnce(parsedText('new-file','Recovery fixture'))
    await importFile(new File(['Matching authored bytes'],'Recovery fixture.txt'))
    expect(shelf.get('profile-reader')).toEqual(updated)
    expect(shelf.get('profile-other')).toEqual([peer])
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Saved bookshelf records changed'),expect.any(Object))
  })

  it.each(['changed','deleted'] as const)('refuses stale selected OPDS recovery when the original row is %s',async(change)=>{
    const entry={id:'opds-entry-42',title:'Fixture OPDS Essay',author:'Fixture Author',format:'html',hasCachedFile:false}
    shelf.set('profile-reader',[entry]);nativeShell.current=true
    await mount()
    const click=(label:string,within:ParentNode=host)=>act(async()=>[...within.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent===label)!.click())
    await click('Fixture OPDS Essay (HTML)')
    const recovery=await vi.waitFor(()=>{const region=host.querySelector('.bookshelf-row-recovery')!;expect(region.textContent).toContain('Browse OPDS Catalogues');return region})
    await click('Browse OPDS Catalogues',recovery)
    const updated=change==='changed'?[{...entry,title:'Newer metadata',hasCachedFile:true}]:[]
    shelf.set('profile-reader',updated)
    await click('Open OPDS text book')
    expect(shelf.get('profile-reader')).toEqual(updated)
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Saved bookshelf records changed'),expect.any(Object))
  })

  it.each(['changed','deleted'] as const)('refuses stale selected OPDS download metadata when the original row is %s',async(change)=>{
    const entry={id:'opds-entry-epub',title:'Fixture Downloaded Book',author:'Fixture Author',format:'epub',hasCachedFile:false}
    const peer={...entry,title:'Peer edition'}
    shelf.set('profile-reader',[entry]);shelf.set('profile-other',[peer]);nativeShell.current=true
    await mount()
    const click=(label:string,within:ParentNode=host)=>act(async()=>[...within.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent===label)!.click())
    await click('Fixture Downloaded Book (EPUB)')
    const recovery=await vi.waitFor(()=>{const region=host.querySelector('.bookshelf-row-recovery')!;expect(region.textContent).toContain('Browse OPDS Catalogues');return region})
    await click('Browse OPDS Catalogues',recovery)
    const updated=change==='changed'?[{...entry,title:'Newer owned edition',hasCachedFile:true}]:[]
    shelf.set('profile-reader',updated)
    await click('Queue OPDS EPUB')
    expect(shelf.get('profile-reader')).toEqual(updated)
    expect(shelf.get('profile-other')).toEqual([peer])
    expect(cacheBookFile).not.toHaveBeenCalled()
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    // This callback is already a download-started receipt. The test doesn't
    // claim a native download was cancelled; only stale shelf binding refused.
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Download started separately, but the selected saved edition changed or could not be matched'),expect.objectContaining({transientKey:expect.stringContaining('bookshelf:profile-reader:')}))
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Existing bookshelf records and files were kept'),expect.objectContaining({transientKey:expect.stringContaining('bookshelf:profile-reader:')}))
  })

  it.each(['changed','deleted','different-download','exact'] as const)('attaches selected OPDS queue only with exact current edition: %s',async(mode)=>{
    const downloadId=mode==='different-download'?'old-download-id':'book-download-opds'
    const entry={id:'download:'+downloadId,title:'Fixture Downloaded Book',author:'Fixture Author',format:'epub',hasCachedFile:false,downloadId}
    shelf.set('profile-reader',[entry]);nativeShell.current=true
    const peer={id:'peer',title:'Peer unchanged'}
    shelf.set('profile-other',[peer])
    await mount()
    const click=(label:string,within:ParentNode=host)=>act(async()=>[...within.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent===label)!.click())
    await click('Fixture Downloaded Book (EPUB)')
    const recovery=await vi.waitFor(()=>{const region=host.querySelector('.bookshelf-row-recovery')!;expect(region.textContent).toContain('Browse OPDS Catalogues');return region})
    await click('Browse OPDS Catalogues',recovery)
    const updated=mode==='changed'?[{...entry,title:'Newer metadata',hasCachedFile:true}]:mode==='deleted'?[]:[entry]
    shelf.set('profile-reader',updated)
    await click('Queue OPDS EPUB')
    expect(shelf.get('profile-reader')).toEqual(updated)
    expect(shelf.get('profile-other')).toEqual([peer])
    expect(cacheBookFile).not.toHaveBeenCalled()
    if(mode==='exact')expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('Download started separately'),expect.anything())
    else expect(toast).toHaveBeenCalledWith(expect.stringContaining('Download started separately'),expect.objectContaining({level:'warning',transientKey:expect.stringContaining('bookshelf:profile-reader:')}))
  })

  it.each(['changed','deleted'] as const)('refuses stale destructive removal when the selected row is %s',async(change)=>{
    const entry={id:'stale-delete',title:'Old shelf row',author:'Reader',format:'txt',hasCachedFile:true}
    shelf.set('profile-reader',[entry])
    const cached=new File(['Owned bytes'],'owned.txt');cachedFiles.set('profile-reader:'+entry.id,cached)
    const peer={id:entry.id,title:'Peer',format:'txt'}
    shelf.set('profile-other',[peer])
    await mount()
    const button=host.querySelector<HTMLButtonElement>('[aria-label="Remove Old shelf row from bookshelf"]')!
    const updated=change==='changed'?[{...entry,title:'Newer shelf row',fileName:'newer.txt'}]:[]
    shelf.set('profile-reader',updated)
    await act(async()=>button.click())
    expect(removeBookshelfEntry).not.toHaveBeenCalled()
    expect(shelf.get('profile-reader')).toEqual(updated)
    expect(shelf.get('profile-other')).toEqual([peer])
    expect(cachedFiles.get('profile-reader:'+entry.id)).toBe(cached)
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Saved bookshelf records changed'),expect.any(Object))
  })


  it('opens a current owner-bound Discover book intent for its exact profile epoch', async () => {
    const entry = { id:'book-bound', title:'Current Owner Book', author:'Reader', format:'epub' as const,
      addedAt:'2026-12-01T00:00:00.000Z',lastOpenedAt:'2026-12-07T00:00:00.000Z',hasCachedFile:true }
    shelf.set('profile-reader',[entry])
    cachedFiles.set('profile-reader:book-bound',new File(['current owner bytes'],'book-bound.epub'))
    parseLocalBookFile.mockResolvedValue({id:'epub:bound',title:'Current Owner Book',author:'Reader',format:'epub',chapters:[{title:'Chapter 1',content:['Saved text.']}]})
    await mount('/books?open=book-bound&openProfile=profile-reader&openEpoch=0&fixture=preserved')
    await vi.waitFor(()=>expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('book-bound'))
    expect(host.querySelector('[data-testid="book-route"]')?.textContent).toBe('/books?fixture=preserved')
  })

  it('blocks an adult-title bookshelf route in Kids Mode before reading its cached file',async()=>{
    const entry={id:'book-kids-blocked',title:'Fixture horror stories',author:'Reader',format:'epub' as const,
      addedAt:'2026-12-01T00:00:00.000Z',lastOpenedAt:'2026-12-07T00:00:00.000Z',hasCachedFile:true}
    store.isKidsMode=true
    shelf.set('profile-reader',[entry])
    cachedFiles.set('profile-reader:book-kids-blocked',new File(['fixture bytes'],'book.epub'))
    await mount('/books?open=book-kids-blocked&openProfile=profile-reader&openEpoch=0')
    await vi.waitFor(()=>expect(host.querySelector('[data-testid="book-route"]')?.textContent).toBe('/books'))
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    expect(loadCachedBookFile).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('This saved book is not eligible in Kids Mode.')
  })

  it('keeps an eligible unscoped legacy book route available in Kids Mode',async()=>{
    const entry={id:'book-kids-safe',title:'Fixture family stories',author:'Reader',format:'epub' as const,
      addedAt:'2026-12-01T00:00:00.000Z',lastOpenedAt:'2026-12-07T00:00:00.000Z',hasCachedFile:true}
    store.isKidsMode=true
    shelf.set('profile-reader',[entry])
    cachedFiles.set('profile-reader:book-kids-safe',new File(['fixture bytes'],'book.epub'))
    parseLocalBookFile.mockResolvedValue({id:'epub:kids-safe',title:entry.title,author:entry.author,format:'epub',chapters:[{title:'Chapter 1',content:['Fixture text.']}]})
    await mount('/books?open=book-kids-safe')
    await vi.waitFor(()=>expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('book-kids-safe'))
  })

  it('consumes stale Discover open intent before a different profile can open its same-ID book', async () => {
    const origin = {id:'book-same-id',title:'Origin Book',author:'Origin',format:'epub' as const,
      addedAt:'2026-12-01T00:00:00.000Z',lastOpenedAt:'2026-12-07T00:00:00.000Z',hasCachedFile:true}
    const peer = {...origin,title:'Peer Book',author:'Peer'}
    shelf.set('profile-reader',[])
    await mount('/books?open=book-same-id&openProfile=profile-reader&openEpoch=0')
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()

    shelf.set('profile-peer',[peer])
    cachedFiles.set('profile-peer:book-same-id',new File(['peer bytes'],'peer.epub'))
    store.activeProfile={id:'profile-peer'}
    ownerEpoch.current++
    await act(async()=>root.render(<MemoryRouter initialEntries={['/books?open=book-same-id&openProfile=profile-reader&openEpoch=0']}><RouteProbe/><BooksScreen/></MemoryRouter>))
    await vi.waitFor(()=>expect(host.querySelector('[data-testid="book-route"]')?.textContent).toBe('/books'))
    expect(host.querySelector('[data-testid="reader"]')).toBeNull()
    expect(loadCachedBookFile).not.toHaveBeenCalled()
  })

  it('opens a Bookshelf search result directly in Reader', async () => {
    const entry = {
      id: 'book-42', title: 'A Saved Book', author: 'A. Reader', format: 'epub' as const,
      addedAt: '2026-12-01T00:00:00.000Z', lastOpenedAt: '2026-12-07T00:00:00.000Z', hasCachedFile: true,
    }
    shelf.set('profile-reader', [entry])
    cachedFiles.set('profile-reader:book-42', new File(['cached book'], 'book-42.epub'))
    parseLocalBookFile.mockResolvedValue({
      id: 'epub:parsed-book', title: 'A Saved Book', author: 'A. Reader', format: 'epub',
      chapters: [{ title: 'Chapter 1', content: ['Saved text.'] }],
    })

    await mount('/books?open=book-42')

    await vi.waitFor(() => expect(host.querySelector('[data-testid="reader"]')?.getAttribute('data-book-id')).toBe('book-42'))
    expect(loadCachedBookFile).toHaveBeenCalledWith('book-42', 'profile-reader', expect.objectContaining({isCurrent:expect.any(Function)}))
  })
})
