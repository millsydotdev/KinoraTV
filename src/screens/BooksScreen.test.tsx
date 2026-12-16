// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BooksScreen } from './BooksScreen'

const { cachedFiles, shelf, progressByProfile, store, nativeShell, catalogs, cacheBookFile, loadCachedBookFile, parseLocalBookFile, getDownloads, toast } = vi.hoisted(() => ({
  cachedFiles: new Map<string, File>(),
  shelf: new Map<string, Array<Record<string, unknown>>>(),
  progressByProfile: new Map<string, Record<string, Record<string, unknown>>>(),
  store: {
    activeProfile: { id: 'profile-reader' },
    setupStatus: 'idle',
    setupStep: '',
    setupCompletedSteps: [],
  },
  nativeShell: { current: false },
  catalogs: [{ id: 'fixture-catalog', name: 'Fixture Catalogue', url: 'https://books.example.test/opds', isDefault: true }],
  cacheBookFile: vi.fn(),
  loadCachedBookFile: vi.fn(),
  parseLocalBookFile: vi.fn(),
  getDownloads: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('../state/store', () => ({ useStore: () => store }))
vi.mock('../state/profiles', () => ({ useProfiles: () => ({ activeProfile: store.activeProfile }) }))
vi.mock('../components/MediaCategoryPage', () => ({ MediaCategoryPage: ({ customBannerHero }: { customBannerHero: React.ReactNode }) => <main>{customBannerHero}</main> }))
vi.mock('../components/BookReaderModal', () => ({
  BookReaderModal: ({ isOpen, title, initialBook }: { isOpen: boolean; title: string; initialBook: { id: string } | null }) =>
    isOpen ? <output data-testid="reader" data-book-id={initialBook?.id}>{title}</output> : null,
}))
vi.mock('../components/OpdsCatalogModal', () => ({
    OpdsCatalogModal: ({ open, onOpenBook, onDownloadStarted }: {
      open: boolean
      onOpenBook: (book: { id: string; title: string; author: string; format: 'html'; chapters: { title: string; content: string[] }[] }, sourceFile: File) => void
      onDownloadStarted: (entry: { id: string; title: string; authors: string[] }, download: { id: string; extension: string }) => void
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
        { id: 'book-download-opds', extension: 'epub' },
      )}>Queue OPDS EPUB</button>
    </> : null,
}))
vi.mock('../components/Icon', () => ({ Icon: () => null }))
vi.mock('../components/Toast', () => ({ useToast: () => toast }))
vi.mock('../lib/opds', () => ({ fetchOpdsCatalogue: vi.fn() }))
vi.mock('../state/opdsCatalogs', () => ({
  getOpdsCatalogs: () => catalogs,
  markOpdsCatalogValidated: () => true,
  removeOpdsCatalog: () => {},
  saveOpdsCatalog: () => true,
}))
vi.mock('../state/bookshelf', () => ({
  cacheBookFile,
  loadCachedBookFile,
  loadBookshelf: (profileId = 'default') => shelf.get(profileId) ?? [],
  removeBookshelfEntry: (id: string, profileId = 'default') => {
    const next = (shelf.get(profileId) ?? []).filter((entry) => entry.id !== id)
    shelf.set(profileId, next)
    return next
  },
  saveBookshelfEntry: (entry: Record<string, unknown>, profileId = 'default') => {
    const next = [entry, ...(shelf.get(profileId) ?? []).filter((item) => item.id !== entry.id)]
    shelf.set(profileId, next)
    return next
  },
}))
vi.mock('../lib/bookParser', () => ({
  extractParagraphsFromHtml: vi.fn(),
  loadAllBookProgress: (profileId = 'default') => progressByProfile.get(profileId) ?? {},
  parseLocalBookFile,
  parsePlainTextToChapters: vi.fn(),
}))
vi.mock('../lib/native', () => ({ fetchMetadata: vi.fn(), getDownloads, inNativeShell: () => nativeShell.current, startDownload: vi.fn() }))
vi.mock('../lib/downloader', () => ({
  getOfflinePlaybackUrl: (item: { id: string }) => `kstream://localhost/downloads/${item.id}/video.epub`,
  statusLabel: (status: string) => status,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('BooksScreen OPDS bookshelf persistence', () => {
  let host: HTMLDivElement
  let root: Root

  const mount = async (path = '/books', downloadId?: string) => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(<MemoryRouter initialEntries={[downloadId ? { pathname: path, state: { bookDownloadId: downloadId } } : path]}><BooksScreen /></MemoryRouter>))
  }

  beforeEach(() => {
    store.activeProfile = { id: 'profile-reader' }
    cachedFiles.clear()
    shelf.clear()
    progressByProfile.clear()
    nativeShell.current = false
    cacheBookFile.mockReset().mockImplementation(async (id: string, file: File, profileId: string) => {
      cachedFiles.set(`${profileId}:${id}`, file)
      return true
    })
    loadCachedBookFile.mockReset().mockImplementation(async (id: string, profileId: string) => cachedFiles.get(`${profileId}:${id}`) ?? null)
    parseLocalBookFile.mockReset().mockResolvedValue({
      id: 'html:fixture-opds-essay',
      title: 'Fixture OPDS Essay',
      author: 'Fixture Author',
      format: 'html',
      chapters: [{ title: 'First Chapter', content: ['Saved text.'] }],
    })
    getDownloads.mockReset().mockResolvedValue([])
    toast.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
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
    expect(cacheBookFile).not.toHaveBeenCalledWith(prior.id, expect.anything(), 'profile-reader')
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
    expect(cacheBookFile).toHaveBeenCalledWith('opds-entry-42', expect.any(File), 'profile-reader')

    parseLocalBookFile.mockResolvedValueOnce({
      id: 'html:cached-edition',
      title: 'Different embedded title',
      author: 'Local Resource',
      format: 'html',
      chapters: [{ title: 'First Chapter', content: ['Saved text.'] }],
    })

    act(() => root.unmount())
    await mount()
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Fixture OPDS Essay (HTML)'))?.click()
    })

    expect(loadCachedBookFile).toHaveBeenCalledWith('opds-entry-42', 'profile-reader')
    expect(parseLocalBookFile).toHaveBeenCalledWith(expect.any(File))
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
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('could not be cached'))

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
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Opened "Fixture Downloaded Book"'))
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
    expect(loadCachedBookFile).toHaveBeenCalledWith('download:book-download-opds', 'profile-reader')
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
    const retry = () => scope()?.querySelector<HTMLButtonElement>('button')
    expect(scope()?.dataset.phase).toBe('opening')
    expect(scope()?.querySelector('[role="status"]')?.textContent).toContain('Opening downloaded book')
    expect(retry()).toBeNull()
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
    expect(read.mock.calls).toEqual(Array.from({ length: 2 }, () => ['kstream://localhost/downloads/body-download-097/video.epub']))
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
    expect(loadCachedBookFile).not.toHaveBeenCalledWith('private-book', 'profile-other')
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
      return status
    })
    expect(recovery?.textContent).toContain('Your reading progress is still saved to this profile.')
    expect(Array.from(recovery?.querySelectorAll('button') ?? [], (button) => button.textContent)).toEqual([
      'Choose matching file', 'Browse OPDS Catalogues', 'View Downloads',
    ])
    expect(shelf.get('profile-reader')).toEqual([entry])
    expect(progressByProfile.get('profile-reader')?.[entry.id]).toEqual(progress)

    const downloadsOpened = vi.fn()
    window.addEventListener('kinora:open-downloads', downloadsOpened)
    await act(async () => recovery?.querySelector<HTMLButtonElement>('button')?.click())
    expect(document.querySelector<HTMLInputElement>('input[type="file"]')?.accept).toContain('.epub')
    await act(async () => recovery?.querySelector<HTMLButtonElement>('button:nth-of-type(3)')?.click())
    expect(downloadsOpened).toHaveBeenCalledOnce()
    window.removeEventListener('kinora:open-downloads', downloadsOpened)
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
      return node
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
      const node = host.querySelector('[role="status"]')
      expect(node?.textContent).toContain('Choose matching file')
      return node
    })
    await act(async () => status?.querySelector<HTMLButtonElement>('button')?.click())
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
    expect(loadCachedBookFile).toHaveBeenCalledWith('book-42', 'profile-reader')
  })
})
