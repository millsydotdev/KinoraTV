// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OpdsCatalogModal } from './OpdsCatalogModal'
import { BackgroundTaskProvider, BackgroundTaskTrigger } from './BackgroundTaskCenter'
import type { OpdsEntry, OpdsFeedResult } from '../lib/opds'
import { OPDS_CATALOGS_STORAGE_KEY } from '../state/opdsCatalogs'

const { fetchOpdsCatalogue, fetchFeedXml, loadCachedArtwork, startDownload, toast, catalogs, markOpdsCatalogValidated } = vi.hoisted(() => ({
  fetchOpdsCatalogue: vi.fn(),
  fetchFeedXml: vi.fn(),
  loadCachedArtwork: vi.fn(),
  startDownload: vi.fn(),
  toast: vi.fn(),
  catalogs: [
    { id: 'catalogue', name: 'Fixture catalogue', url: 'https://books.example.test/page-1', isDefault: true },
    { id: 'custom-catalogue', name: 'Custom catalogue', url: 'https://books.example.test/custom', isDefault: false },
  ],
  markOpdsCatalogValidated: vi.fn(),
}))

// Keep format, link and error policy real; only the catalogue transport is stubbed.
vi.mock(import('../lib/opds'), async (importOriginal) => ({
  ...await importOriginal(),
  fetchOpdsCatalogue,
}))
vi.mock('../state/opdsCatalogs', async (importOriginal) => {
  const { OPDS_CATALOGS_STORAGE_KEY, OPDS_CATALOG_CHANGED } =
    await importOriginal<typeof import('../state/opdsCatalogs')>()
  return {
    OPDS_CATALOGS_STORAGE_KEY,
    OPDS_CATALOG_CHANGED,
    getOpdsCatalogs: () => catalogs,
    markOpdsCatalogValidated,
    saveOpdsCatalog: () => true,
  }
})
vi.mock('../lib/native', () => ({
  fetchFeedXml,
  inNativeShell: () => true,
  loadCachedArtwork,
  startDownload,
}))
vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./Toast', () => ({ useToast: () => toast }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const entry = (id: string, acquisitionLinks: OpdsEntry['acquisitionLinks'] = []): OpdsEntry => ({
  id,
  title: `Book ${id}`,
  authors: ['Fixture Author'],
  summary: '',
  acquisitionLinks,
  supportedFormats: [],
})

const feed = (id: string, entries: OpdsEntry[], nextPageUrl: string | null = null): OpdsFeedResult => ({
  id,
  title: 'Fixture catalogue',
  navigation: [],
  entries,
  nextPageUrl,
})

describe('OPDS catalogue browse and acquisition flow', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    catalogs.splice(2)
    for(const name of ['protected','root','pending','unsupported','covers','text-retry','download','retry','auth']){
      catalogs.push({id:'fixture-'+name,name:'Fixture '+name,url:'https://books.example.test/'+name,isDefault:true})
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    fetchOpdsCatalogue.mockReset()
    fetchFeedXml.mockReset()
    loadCachedArtwork.mockReset().mockResolvedValue(null)
    startDownload.mockReset()
    loadCachedArtwork.mockReset().mockResolvedValue('data:image/jpeg;base64,fixture')
    toast.mockReset()
    markOpdsCatalogValidated.mockReset().mockReturnValue(true)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('does not offer an advertised EPUB whose acquisition requires DRM or an indirect transfer', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('protected', [entry('protected', [{
      rel: 'http://opds-spec.org/acquisition/open-access', href: 'https://books.example.test/protected.epub',
      type: 'application/epub+zip', title: 'Protected edition', protectedAcquisition: true,
    }])]))
    await act(async () => root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/protected" />))
    await vi.waitFor(() => expect(host.textContent).toContain('Protected or indirect acquisitions are not supported'))
    expect(host.querySelector('.opds-acq-btn')).toBeNull()
    expect(startDownload).not.toHaveBeenCalled()
  })

  it('shows feeds larger than 24, follows the next page, and supports download and verified text open', async () => {
    const firstPage = feed('page-1', [
      entry('download', [{ rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/book.pdf', type: 'application/pdf', title: 'PDF edition' }]),
      ...Array.from({ length: 29 }, (_, index) => entry(`first-${index}`)),
    ], 'https://books.example.test/page-2')
    const textBook = entry('text', [{ rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/book.txt', type: 'text/plain', title: 'Text edition' }])
    fetchOpdsCatalogue.mockImplementation(async (url: string) => url.endsWith('page-2')
      ? feed('page-2', [textBook])
      : firstPage)
    fetchFeedXml.mockResolvedValue('# Chapter One\n\nThe complete fixture text.')
    startDownload.mockImplementation(async (url: string,_title:string,kind:string,extension:string) => ({ id: 'download-1', status: 'queued', url,kind,extension }))
    const onOpenBook = vi.fn()
    const onDownloadStarted = vi.fn()

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/page-1" onOpenBook={onOpenBook} onDownloadStarted={onDownloadStarted} />)
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Book first-28'))
    expect(host.textContent).toContain('Book download')

    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-acq-btn')).find((button) => button.textContent?.includes('PDF edition'))?.click()
    })
    expect(startDownload).toHaveBeenCalledWith('https://books.example.test/book.pdf', 'Book download', 'book', 'pdf', null)
    expect(onDownloadStarted).toHaveBeenCalledWith(expect.objectContaining({ title: 'Book download' }), expect.objectContaining({ id: 'download-1' }))

    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes('Next Page'))?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Book text'))
    expect(fetchOpdsCatalogue).toHaveBeenLastCalledWith('https://books.example.test/page-2')

    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-acq-btn')).find((button) => button.textContent?.includes('Text edition'))?.click()
    })
    await vi.waitFor(() => expect(onOpenBook).toHaveBeenCalledOnce())
    expect(fetchFeedXml).toHaveBeenCalledWith('https://books.example.test/book.txt', 'text/plain')
    const [openedBook, sourceFile] = onOpenBook.mock.calls[0] as [ { title: string; format: string }, File ]
    expect(openedBook).toMatchObject({ title: 'Book text', format: 'txt' })
    expect(sourceFile.name).toBe('Book text.txt')
    expect(await sourceFile.text()).toBe('# Chapter One\n\nThe complete fixture text.')
  })

  it('keeps the newest catalogue result when an older search finishes later', async () => {
    let resolveOlder!: (value: OpdsFeedResult) => void
    let resolveNewer!: (value: OpdsFeedResult) => void
    const searchable = { ...feed('search-root', []), searchUrl: 'https://books.example.test/search' }
    fetchOpdsCatalogue.mockImplementation((url: string) => {
      if (url === 'https://books.example.test/page-1') return Promise.resolve(searchable)
      if (url.includes('older')) return new Promise<OpdsFeedResult>((resolve) => { resolveOlder = resolve })
      return new Promise<OpdsFeedResult>((resolve) => { resolveNewer = resolve })
    })

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/page-1" />)
    })
    await vi.waitFor(() => expect(host.querySelector('.opds-search-form')).not.toBeNull())

    const input = host.querySelector<HTMLInputElement>('.opds-search-input')!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    const form = host.querySelector('form.opds-search-form')!
    await act(async () => {
      setValue?.call(input, 'older')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => {
      setValue?.call(input, 'newer')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    await act(async () => resolveNewer(feed('newer', [entry('newest-result')])))
    expect(host.textContent).toContain('Book newest-result')
    await act(async () => resolveOlder(feed('older', [entry('stale-result')])))
    expect(host.textContent).toContain('Book newest-result')
    expect(host.textContent).not.toContain('Book stale-result')
  })

  it('keeps the same back target when navigating back fails', async () => {
    const rootUrl = 'https://books.example.test/root'
    const sectionUrl = 'https://books.example.test/section'
    const topicUrl = 'https://books.example.test/topic'
    let sectionRequests = 0
    fetchOpdsCatalogue.mockImplementation((url: string) => {
      if (url === rootUrl) return Promise.resolve({ ...feed('root', []), navigation: [{ title: 'Section', href: sectionUrl, rel: 'subsection' }] })
      if (url === sectionUrl) {
        sectionRequests += 1
        return sectionRequests === 1
          ? Promise.resolve({ ...feed('section', []), navigation: [{ title: 'Topic', href: topicUrl, rel: 'subsection' }] })
          : sectionRequests === 2
            ? Promise.reject(new Error('Temporary catalogue failure'))
            : Promise.resolve(feed('section-returned', [entry('section-returned')]))
      }
      return Promise.resolve(feed('topic', [entry('topic-entry')]))
    })

    await act(async () => root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl={rootUrl} />))
    await vi.waitFor(() => expect(host.textContent).toContain('Section'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-nav-btn')).find((button) => button.textContent === 'Section')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Topic'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-nav-btn')).find((button) => button.textContent === 'Topic')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Book topic-entry'))

    const back = () => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.trim() === 'Back')
    await act(async () => back()?.click())
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Retry'))
    await act(async () => back()?.click())

    await vi.waitFor(() => expect(fetchOpdsCatalogue).toHaveBeenLastCalledWith(sectionUrl))
    await vi.waitFor(() => expect(host.textContent).toContain('Book section-returned'))
  })

  it('completes the pending back navigation when Retry succeeds', async () => {
    const rootUrl = 'https://books.example.test/root'
    const sectionUrl = 'https://books.example.test/section'
    const topicUrl = 'https://books.example.test/topic'
    let sectionRequests = 0
    fetchOpdsCatalogue.mockImplementation((url: string) => {
      if (url === rootUrl) return Promise.resolve({ ...feed('root', [entry('root-entry')]), navigation: [{ title: 'Section', href: sectionUrl, rel: 'subsection' }] })
      if (url === sectionUrl) {
        sectionRequests += 1
        return sectionRequests === 1
          ? Promise.resolve({ ...feed('section', []), navigation: [{ title: 'Topic', href: topicUrl, rel: 'subsection' }] })
          : sectionRequests === 2
            ? Promise.reject(new Error('Temporary catalogue failure'))
            : Promise.resolve(feed('section-returned', [entry('section-returned')]))
      }
      return Promise.resolve(feed('topic', [entry('topic-entry')]))
    })

    await act(async () => root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl={rootUrl} />))
    await vi.waitFor(() => expect(host.textContent).toContain('Section'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-nav-btn')).find((button) => button.textContent === 'Section')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Topic'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-nav-btn')).find((button) => button.textContent === 'Topic')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Book topic-entry'))
    const clickBack = async () => act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.trim() === 'Back')?.click()
    })
    await clickBack()
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Retry'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.trim() === 'Retry')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Book section-returned'))

    await clickBack()
    await vi.waitFor(() => expect(fetchOpdsCatalogue).toHaveBeenLastCalledWith(rootUrl))
    await vi.waitFor(() => expect(host.textContent).toContain('Book root-entry'))
  })

  it('retries saving a custom catalogue validation after a storage failure', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('custom', [entry('custom-entry')]))
    markOpdsCatalogValidated.mockReturnValueOnce(false).mockReturnValue(true)
    const onCatalogConnected = vi.fn()

    await act(async () => root.render(<OpdsCatalogModal open onClose={() => {}} onCatalogConnected={onCatalogConnected} initialCatalogUrl="https://books.example.test/page-1" />))
    await vi.waitFor(() => expect(host.querySelector('.opds-chip')).not.toBeNull())
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-chip')).find((button) => button.textContent?.includes('Custom catalogue'))?.click()
    })
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('could not save its verified status'))
    expect(markOpdsCatalogValidated).toHaveBeenCalledOnce()

    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.trim() === 'Retry')?.click()
    })
    await vi.waitFor(() => expect(markOpdsCatalogValidated).toHaveBeenCalledTimes(2))
    expect(markOpdsCatalogValidated).toHaveBeenLastCalledWith('custom-catalogue',expect.any(Number),'https://books.example.test/custom')
    expect(onCatalogConnected).toHaveBeenCalledOnce()
    expect(host.textContent).toContain('Book custom-entry')
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows one pending acquisition and prevents duplicate download starts', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('pending-download', [entry('pending', [
      { rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/pending.epub', type: 'application/epub+zip', title: 'EPUB edition' },
    ])]))
    let resolveDownload!: (value: { id: string; status: string; url: string;kind:string;extension:string }) => void
    startDownload.mockReturnValue(new Promise((resolve) => { resolveDownload = resolve }))

    await act(async () => root.render(
      <BackgroundTaskProvider>
        <BackgroundTaskTrigger />
        <OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/pending" />
      </BackgroundTaskProvider>,
    ))
    await vi.waitFor(() => expect(host.querySelector('.opds-acq-btn')).not.toBeNull())
    const acquire = host.querySelector<HTMLButtonElement>('.opds-acq-btn')!
    await act(async () => { acquire.click(); acquire.click() })

    expect(acquire.disabled).toBe(true)
    expect(acquire.getAttribute('aria-busy')).toBe('true')
    expect(acquire.textContent).toContain('Starting download...')
    expect(startDownload).toHaveBeenCalledOnce()
    const trigger = host.querySelector<HTMLButtonElement>('.ds-task-btn')!
    await act(async () => trigger.click())
    const row = () => host.querySelector('.ds-task-item')!
    expect(row().textContent).toContain('Start download')
    expect(row().textContent).toContain('Active')
    expect(row().querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false)
    expect(row().textContent).not.toContain('pending.epub')

    await act(async () => resolveDownload({ id: 'download-pending', status: 'queued', url: 'https://books.example.test/pending.epub',kind:'book',extension:'epub' }))
    expect(row().textContent).toContain('Download queued. Follow the transfer in Downloads.')
    expect(row().textContent).not.toContain('file is complete')
    expect(acquire.disabled).toBe(false)
    expect(acquire.getAttribute('aria-busy')).toBe('false')
  })

  it('loads remote book covers through the guarded artwork cache', async () => {
    const coverUrl = 'https://books.example.test/cover.jpg'
    fetchOpdsCatalogue.mockResolvedValue(feed('with-cover', [{ ...entry('cover'), coverUrl }]))
    loadCachedArtwork.mockReturnValue(new Promise(() => {}))

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/page-1" />)
    })

    await vi.waitFor(() => expect(loadCachedArtwork).toHaveBeenCalledWith('art:book:cover:' + coverUrl, coverUrl))
    expect(host.querySelector(`img[src="${coverUrl}"]`)).toBeNull()
  })

  it('explains unsupported acquisition formats without treating them as EPUB downloads', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('unsupported', [entry('kindle', [
      { rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/book.mobi', type: 'application/x-mobipocket-ebook', title: 'Kindle edition' },
    ])]))

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/unsupported" />)
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Kinora Reader does not support this format yet.'))

    expect(host.textContent).toContain('Kindle edition')
    expect(host.querySelector('.opds-acq-btn')).toBeNull()
    expect(startDownload).not.toHaveBeenCalled()
    expect(fetchFeedXml).not.toHaveBeenCalled()
  })

  it('loads OPDS covers through guarded artwork and shows a labelled fallback when unavailable', async () => {
    const coverUrl = 'https://books.example.test/cover.jpg'
    fetchOpdsCatalogue.mockResolvedValue(feed('covers', [{ ...entry('cover'), coverUrl }]))
    loadCachedArtwork.mockResolvedValueOnce(null)

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/covers" />)
    })

    await act(async () => {
      await vi.waitFor(() => expect(loadCachedArtwork).toHaveBeenCalledWith(expect.stringContaining('book:cover'), coverUrl))
    })
    expect(host.querySelector('.opds-book-cover-wrap img')?.getAttribute('src')).not.toBe(coverUrl)
    expect(host.querySelector('[role="img"][aria-label="Artwork for Book cover"]')).not.toBeNull()
  })

  it('does not download an unreadable text edition as EPUB and offers retry', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('text-retry', [entry('text', [
      { rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/book.txt', type: 'text/plain', title: 'Text edition' },
    ])]))
    fetchFeedXml.mockRejectedValueOnce(new Error('Fixture fetch failed')).mockResolvedValueOnce('The recovered text.')
    const onOpenBook = vi.fn()

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/text-retry" onOpenBook={onOpenBook} />)
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Text edition'))
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.opds-acq-btn')?.click()
    })

    expect(startDownload).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not open the text edition of Book text in Kinora Reader.'))
    const retry = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Retry edition')
    expect(retry).not.toBeUndefined()
    await act(async () => retry?.click())
    expect(startDownload).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(onOpenBook).toHaveBeenCalledOnce())
  })

  it('keeps an unreadable XHTML acquisition in the catalogue and retries it without opening an external page', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('html-retry', [entry('xhtml', [
      { rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/book.xhtml', type: 'application/xhtml+xml', title: 'XHTML edition' },
    ])]))
    fetchFeedXml.mockResolvedValueOnce('<script>not book text</script>').mockResolvedValueOnce('<p>Readable catalogue prose.</p>')
    const onOpenBook = vi.fn()
    const openWindow = vi.spyOn(window, 'open')
    try {
      await act(async () => root.render(<OpdsCatalogModal open onClose={() => {}} onOpenBook={onOpenBook} />))
      await vi.waitFor(() => expect(host.textContent).toContain('XHTML edition'))
      await act(async () => host.querySelector<HTMLButtonElement>('.opds-acq-btn')?.click())
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not open the HTML edition'))
      expect(openWindow).not.toHaveBeenCalled()
      expect(startDownload).not.toHaveBeenCalled()
      expect(onOpenBook).not.toHaveBeenCalled()
      const retry = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Retry edition')
      await act(async () => retry?.click())
      await vi.waitFor(() => expect(onOpenBook).toHaveBeenCalledWith(
        expect.objectContaining({ format: 'html', chapters: [expect.objectContaining({ content: ['Readable catalogue prose.'] })] }),
        expect.any(File),
        expect.any(String),
      ))
    } finally {
      openWindow.mockRestore()
    }
  })

  it('offers retry when the native OPDS download is not queued', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('download', [entry('epub', [
      { rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/book.epub', type: 'application/epub+zip', title: 'EPUB edition' },
    ])]))
    startDownload.mockResolvedValueOnce(null).mockImplementationOnce(async (url: string,_title:string,kind:string,extension:string) => ({ id: 'download-retried', status: 'queued', url,kind,extension }))

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/download" />)
    })
    await vi.waitFor(() => expect(host.textContent).toContain('EPUB edition'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-acq-btn'))[0]?.click()
    })

    expect(startDownload).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('Could not confirm download for Book epub. Check Downloads before retrying.', expect.objectContaining({ label: 'Retry', run: expect.any(Function) }))
    const retry = toast.mock.calls.find(([message]) => message === 'Could not confirm download for Book epub. Check Downloads before retrying.')?.[1]?.run
    await act(async () => retry?.())
    expect(startDownload).toHaveBeenCalledTimes(2)
    expect(toast).toHaveBeenCalledWith('Download queued: Book epub', expect.objectContaining({ label: 'View Downloads' }))
  })

  it('offers retry when the native OPDS download command throws', async () => {
    fetchOpdsCatalogue.mockResolvedValue(feed('download', [entry('epub', [
      { rel: 'http://opds-spec.org/acquisition', href: 'https://books.example.test/book.epub', type: 'application/epub+zip', title: 'EPUB edition' },
    ])]))
    startDownload.mockRejectedValueOnce(new Error('Native queue unavailable')).mockImplementationOnce(async (url: string,_title:string,kind:string,extension:string) => ({ id: 'download-retried', status: 'queued', url,kind,extension }))

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/download" />)
    })
    await vi.waitFor(() => expect(host.textContent).toContain('EPUB edition'))
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('.opds-acq-btn'))[0]?.click()
    })

    expect(toast).toHaveBeenCalledWith('Could not confirm download for Book epub. Check Downloads before retrying.', expect.objectContaining({ label: 'Retry', run: expect.any(Function) }))
    expect(JSON.stringify(toast.mock.calls)).not.toContain('Native queue unavailable')
    const retry = toast.mock.calls.find(([message]) => message === 'Could not confirm download for Book epub. Check Downloads before retrying.')?.[1]?.run
    await act(async () => retry?.())
    expect(startDownload).toHaveBeenCalledTimes(2)
  })

  it('retires a closed catalogue download and a stale retry action without clearing the newer pending acquisition',async()=>{
    const href='https://books.example.test/owned.epub'
    fetchOpdsCatalogue.mockResolvedValue(feed('download',[entry('owned',[{rel:'http://opds-spec.org/acquisition',href,type:'application/epub+zip',title:'EPUB edition'}])]))
    type Reply={id:string;status:string;url:string;kind:string;extension:string}|null
    let first!: (v:Reply)=>void,second!:(v:Reply)=>void
    startDownload.mockImplementationOnce(()=>new Promise(resolve=>{first=resolve})).mockImplementationOnce(()=>new Promise(resolve=>{second=resolve}))
    const connected=vi.fn()
    const render=(open:boolean)=>act(async()=>root.render(<OpdsCatalogModal open={open} onClose={()=>{}} initialCatalogUrl="https://books.example.test/download" onDownloadStarted={connected}/>))
    const acquire=()=>host.querySelector<HTMLButtonElement>('.opds-acq-btn')!
    await render(true)
    await vi.waitFor(()=>expect(acquire()).not.toBeNull())
    await act(async()=>acquire().click())
    expect(startDownload).toHaveBeenCalledTimes(1)
    await render(false);await render(true)
    await vi.waitFor(()=>expect(acquire()).not.toBeNull())
    await act(async()=>acquire().click())
    expect(startDownload).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledExactlyOnceWith('An equivalent download request is still being submitted. Wait for it to finish and check Downloads before retrying.')
    expect(acquire().disabled).toBe(false)
    await act(async()=>first({id:'retired-opds-download',status:'queued',url:href,kind:'book',extension:'epub'}))
    expect(connected).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledTimes(1)
    toast.mockClear()
    await act(async()=>acquire().click())
    expect(startDownload).toHaveBeenCalledTimes(2)
    expect(acquire().disabled).toBe(true)
    expect(acquire().textContent).toContain('Starting download')
    await act(async()=>second(null))
    expect(toast).toHaveBeenCalledWith('Could not confirm download for Book owned. Check Downloads before retrying.',expect.objectContaining({label:'Retry'}))
    const retry=toast.mock.calls.at(-1)?.[1]?.run
    expect(retry).toBeTypeOf('function')
    await render(false);await render(true)
    await vi.waitFor(()=>expect(acquire().disabled).toBe(false))
    await act(async()=>retry?.())
    expect(startDownload).toHaveBeenCalledTimes(2)
    startDownload.mockResolvedValueOnce({id:'fresh-opds-download',status:'queued',url:href,kind:'book',extension:'epub'})
    await act(async()=>acquire().click())
    expect(connected).toHaveBeenCalledOnce()
    expect(toast).toHaveBeenLastCalledWith('Download queued: Book owned',expect.objectContaining({label:'View Downloads'}))
  })

  it('keeps a recoverable catalogue page error and retries the failed feed', async () => {
    fetchOpdsCatalogue
      .mockRejectedValueOnce(new Error('Catalogue unavailable'))
      .mockResolvedValueOnce(feed('recovered', [entry('recovered')]))

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/retry" />)
    })
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load this catalogue page.'))
    expect(host.textContent).toContain('Retry')

    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.trim() === 'Retry')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Book recovered'))
    expect(fetchOpdsCatalogue).toHaveBeenCalledTimes(2)
    expect(fetchOpdsCatalogue).toHaveBeenLastCalledWith('https://books.example.test/retry')
  })

  it('distinguishes unsupported authentication from feed parse failure without exposing raw errors', async () => {
    fetchOpdsCatalogue
      .mockRejectedValueOnce(new Error('Authenticated OPDS catalogues are not supported in this build.'))
      .mockRejectedValueOnce(new Error('Failed to parse OPDS catalogue: /private/feed?token=fixture-secret'))

    await act(async () => {
      root.render(<OpdsCatalogModal open onClose={() => {}} initialCatalogUrl="https://books.example.test/auth" />)
    })
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Authenticated OPDS catalogues are not supported'))
    expect(host.textContent).toContain('Use a public catalogue.')

    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.trim() === 'Retry')?.click()
    })
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Kinora could not read this catalogue response.'))
    expect(host.textContent).not.toContain('fixture-secret')
    expect(host.textContent).not.toContain('/private/feed')
  })
})

describe('OPDS current configured source quarantine',()=>{
  it('does not start a request for a missing exact configured ID',async()=>{
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
    fetchOpdsCatalogue.mockClear()
    try{
      await act(async()=>root.render(<OpdsCatalogModal open onClose={()=>{}} initialCatalogUrl="https://books.example.test/page-1" initialCatalogId="missing-owner"/>))
      expect(fetchOpdsCatalogue).not.toHaveBeenCalled()
      expect(host.textContent).toContain('no longer configured')
    }finally{await act(async()=>root.unmount());host.remove()}
  })
  it('retires a held next page and does not restore it after exact catalogue removal',async()=>{
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
    const source={id:'held-owner',name:'Held owner',url:'https://books.example.test/held-root',isDefault:true}
    catalogs.push(source)
    let release!:(value:OpdsFeedResult)=>void
    fetchOpdsCatalogue.mockImplementation((url:string)=>url===source.url
      ?Promise.resolve(feed('owner',[entry('owner-entry')],'https://books.example.test/held-page'))
      :new Promise(resolve=>{release=resolve}))
    try{
      await act(async()=>root.render(<OpdsCatalogModal open onClose={()=>{}} initialCatalogId={source.id} initialCatalogUrl={source.url}/>))
      await vi.waitFor(()=>expect(host.textContent).toContain('Book owner-entry'))
      await act(async()=>[...host.querySelectorAll('button')].find(x=>x.textContent?.includes('Next Page'))?.click())
      const before=JSON.stringify(catalogs)
      catalogs.splice(catalogs.indexOf(source),1)
      await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:OPDS_CATALOGS_STORAGE_KEY,oldValue:before,newValue:JSON.stringify(catalogs)})))
      await act(async()=>release(feed('retired',[entry('retired-entry')])))
      expect(host.textContent).not.toContain('Book retired-entry')
      expect(host.textContent).toContain('no longer configured')
    }finally{const index=catalogs.indexOf(source);if(index>=0)catalogs.splice(index,1);await act(async()=>root.unmount());host.remove()}
  })
})
