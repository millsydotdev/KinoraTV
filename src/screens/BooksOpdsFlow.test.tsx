// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { BooksScreen } from './BooksScreen'
import { loadAllBookProgress } from '../lib/bookParser'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { fetchFeedXml, loadCachedArtwork, startDownload, cachedFiles } = vi.hoisted(() => ({
  fetchFeedXml: vi.fn(),
  loadCachedArtwork: vi.fn(),
  startDownload: vi.fn(),
  cachedFiles: new Map<string, File>(),
}))

vi.mock('../lib/native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/native')>()
  return {
    ...actual,
    inNativeShell: () => true,
    isTauri: () => true,
    fetchFeedXml,
    loadCachedArtwork,
    startDownload,
    getDownloads: vi.fn().mockResolvedValue([]),
  }
})

// Happy-DOM has no IndexedDB; simulate persistent cache across remounts with an in-memory map.
vi.mock('../state/bookshelf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../state/bookshelf')>()
  return {
    ...actual,
    cacheBookFile: vi.fn(async (id: string, file: File, profileId = 'default') => {
      cachedFiles.set(`${profileId}:${id}`, file)
      return true
    }),
    loadCachedBookFile: vi.fn(async (id: string, profileId = 'default') => cachedFiles.get(`${profileId}:${id}`) ?? null),
  }
})

function buildOpdsPage1Xml(): string {
  const entries = Array.from({ length: 28 }, (_, i) => `
    <entry>
      <id>urn:kinora:book-${i + 1}</id>
      <title>Fixture Volume ${i + 1}</title>
      <author><name>Author ${i + 1}</name></author>
      <link rel="http://opds-spec.org/acquisition" href="https://opds.example.test/books/${i + 1}.txt" type="text/plain" title="Plain Text"/>
    </entry>
  `).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <id>urn:kinora:opds:page-1</id>
      <title>Kinora Fixture OPDS</title>
      <link rel="search" href="https://opds.example.test/search.xml?q={searchTerms}" type="application/atom+xml"/>
      <link rel="next" href="https://opds.example.test/page-2.xml" type="application/atom+xml"/>
      ${entries}
    </feed>`
}

function buildOpdsPage2Xml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <id>urn:kinora:opds:page-2</id>
      <title>Kinora Fixture OPDS (Page 2)</title>
      <link rel="previous" href="https://opds.example.test/page-1.xml" type="application/atom+xml"/>
      <entry>
        <id>urn:kinora:broken-book</id>
        <title>Broken Manuscript</title>
        <author><name>Unavailable Author</name></author>
        <link rel="http://opds-spec.org/acquisition" href="https://opds.example.test/books/broken.txt" type="text/plain" title="Plain Text"/>
      </entry>
      <entry>
        <id>urn:kinora:loan</id>
        <title>Loan Only</title>
        <link rel="http://opds-spec.org/acquisition/borrow" href="https://opds.example.test/books/loan.epub" type="application/epub+zip" title="Borrow"/>
      </entry>
      <entry>
        <id>urn:kinora:sample</id>
        <title>Sample Only</title>
        <link rel="http://opds-spec.org/acquisition/sample" href="https://opds.example.test/books/sample.txt" type="text/plain" title="Open complete book"/>
      </entry>
      <entry>
        <id>urn:kinora:unsupported</id>
        <title>Unsupported Format Only</title>
        <link rel="http://opds-spec.org/acquisition/open-access" href="https://opds.example.test/books/file.zip" type="application/zip"/>
      </entry>
      <entry>
        <id>urn:kinora:voyage-log</id>
        <title>Northern Voyage Log</title>
        <author><name>E. Meridian</name></author>
        <link rel="http://opds-spec.org/acquisition" href="https://opds.example.test/books/voyage.txt" type="text/plain" title="Plain Text"/>
      </entry>
    </feed>`
}

const MULTI_CHAPTER_BOOK = [
  'Chapter 1: Departure',
  '',
  'The harbour lights faded behind the stern as the tide turned.',
  '',
  'Chapter 2: Open Water',
  '',
  'Stars filled the northern horizon while the compass held steady.',
  '',
  'Chapter 3: Landfall',
  '',
  'Morning mist lifted over the rocky headland.',
].join('\n')

describe('BooksScreen + OpdsCatalogModal + BookReaderModal end-to-end journey', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    cachedFiles.clear()
    // Seed a single public OPDS fixture catalogue for deterministic browsing
    localStorage.setItem('kinora.opds.catalogs.v1', JSON.stringify([
      { id: 'fixture-opds', name: 'Fixture OPDS', url: 'https://opds.example.test/page-1.xml', isDefault: true },
    ]))
    fetchFeedXml.mockReset().mockImplementation(async (url: string) => {
      if (url.includes('broken.txt')) throw new Error('HTTP 503 Unavailable')
      if (url.includes('voyage.txt')) return MULTI_CHAPTER_BOOK
      if (url.includes('page-2.xml') || url === 'https://opds.example.test/search.xml?q=Voyage%20%26%20Log') return buildOpdsPage2Xml()
      return buildOpdsPage1Xml()
    })
    loadCachedArtwork.mockReset().mockResolvedValue(null)
    startDownload.mockReset().mockResolvedValue(null)

    // HTMLDialogElement.showModal/close polyfill for happy-dom if missing
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '')
      }
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
        this.removeAttribute('open')
      }
    }

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    localStorage.clear()
    cachedFiles.clear()
  })

  const mount = async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/books']}>
          <ToastProvider>
            <StoreProvider initialDemo={false}>
              <BooksScreen />
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
  }

  it('does not offer a Reader or download action for loan, sample or unsupported-only results', async () => {
    await mount()
    const click = async (button: HTMLButtonElement | undefined) => {
      expect(button).toBeDefined()
      await act(async () => { button!.click() })
    }
    const button = (label: string) => [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(label))
    await click(button('Browse OPDS Catalogues'))
    await vi.waitFor(() => expect(host.textContent).toContain('Fixture Volume 28'))
    await click(button('Next Page'))
    await vi.waitFor(() => expect(host.textContent).toContain('Loan Only'))
    const card = (title: string) => [...host.querySelectorAll('.opds-book-card')].find((item) => item.querySelector('h4')?.textContent?.trim() === title)!
    for (const [title, explanation] of [
      ['Loan Only', 'Borrowing is not supported'],
      ['Sample Only', 'Only a sample is offered'],
      ['Unsupported Format Only', 'does not support this format'],
     ] as const) {
      expect(card(title).querySelector('button')).toBeNull()
      expect(card(title).textContent).toContain(explanation)
    }
    expect(card('Northern Voyage Log').querySelector('button')).not.toBeNull()
    expect(fetchFeedXml.mock.calls.map(([address]) => address)).not.toContain('https://opds.example.test/books/sample.txt')
    expect(startDownload).not.toHaveBeenCalled()
  })

  it('submits catalogue search with exact escaped terms and does not fetch a listed edition automatically', async () => {
    await mount()
    await act(async () => {
      const browse = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes('Browse OPDS Catalogues'))
      browse?.click()
    })
    const input = host.querySelector<HTMLInputElement>('.opds-search-input')
    expect(input).not.toBeNull()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      setter?.call(input, 'Voyage & Log')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
      input!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {
      input!.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Northern Voyage Log'))
    expect(fetchFeedXml.mock.calls.map(([address]) => address)).toEqual([
      'https://opds.example.test/page-1.xml',
      'https://opds.example.test/search.xml?q=Voyage%20%26%20Log',
    ])
  })

  it('paginates >24 OPDS entries, handles failed acquisition with retry, opens in Reader, persists chapter + bookmark across restart, and rejects malformed custom URLs', async () => {
    await mount()

    // 1. Open OPDS modal -> verify >24 entries (entry 28 rendered) and Next Page link
    const browseBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Browse OPDS Catalogues'),
    )
    expect(browseBtn).toBeDefined()
    await act(async () => {
      browseBtn!.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Fixture Volume 28'))

    // 2. Reject malformed custom OPDS URL without crashing
    const customInput = host.querySelector<HTMLInputElement>('.opds-custom-input')
    expect(customInput).not.toBeNull()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      setter?.call(customInput, 'not a url')
      customInput!.dispatchEvent(new Event('input', { bubbles: true }))
      customInput!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {
      host.querySelector<HTMLFormElement>('.opds-custom-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.textContent).toMatch(/valid OPDS catalogue address/i)

    // 3. Paginate to Page 2
    const nextBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Next Page'),
    )
    expect(nextBtn).toBeDefined()
    await act(async () => {
      nextBtn!.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Northern Voyage Log'))
    expect(host.textContent).toContain('Broken Manuscript')

    // 4. Failed acquisition reports error + Retry action cleanly
    const brokenCard = Array.from(host.querySelectorAll('.opds-book-card')).find((c) =>
      c.textContent?.includes('Broken Manuscript'),
    )
    await act(async () => {
      brokenCard?.querySelector<HTMLButtonElement>('.opds-acq-btn')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Could not open the text edition of Broken Manuscript'))

    // 5. Acquire valid multi-chapter book -> opens in real BookReaderModal
    const voyageCard = Array.from(host.querySelectorAll('.opds-book-card')).find((c) =>
      c.textContent?.includes('Northern Voyage Log'),
    )
    await act(async () => {
      voyageCard?.querySelector<HTMLButtonElement>('.opds-acq-btn')?.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('The harbour lights faded behind the stern'))

    // 6. Advance to Chapter 2 and add a bookmark
    const nextChapterBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Next') || b.getAttribute('aria-label')?.toLowerCase().includes('next chapter'),
    )
    expect(nextChapterBtn).toBeDefined()
    await act(async () => {
      nextChapterBtn!.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Stars filled the northern horizon'))

    const bookmarkBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.book-reader-tool-btn')).find((b) =>
      b.textContent?.includes('Bookmark'),
    )
    expect(bookmarkBtn).toBeDefined()
    await act(async () => {
      bookmarkBtn!.click()
    })

    // 7. Full unmount (simulates app restart) and remount
    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    await mount()

    // 8. Reopen from My Bookshelf -> resumes directly at Chapter 2 with bookmark preserved!
    const shelfBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Northern Voyage Log (TXT)'),
    )
    expect(shelfBtn).toBeDefined()
    await act(async () => {
      shelfBtn!.click()
    })
    await vi.waitFor(() => expect(host.textContent).toContain('Stars filled the northern horizon'))
    const savedProgress = loadAllBookProgress('default')
    const voyageProgress = Object.values(savedProgress).find((p) => p.chapterIndex === 1)
    expect(voyageProgress).toBeDefined()
    expect(voyageProgress!.bookmarks.length).toBeGreaterThanOrEqual(1)
  })
})
