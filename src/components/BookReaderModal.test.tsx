// @vitest-environment happy-dom
import { act, StrictMode, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookReaderModal, readerTabCandidates } from './BookReaderModal'
import * as pdfAdmission from '../lib/localPdfDocument'
import { authoredPdf } from '../lib/testFixtures/localPdfFixture'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'

const pdfFixture = vi.hoisted(() => ({
  hold: false,
  generations: [] as Array<{ ready?: (pages: number) => number; rendered?: (page: number, pages: number) => void }>,
}))
vi.mock('./PdfCanvasViewer', () => ({
  PdfCanvasViewer: ({ pageIndex = 0, onDocumentReady, onPageChange }: {
    pageIndex?: number; onDocumentReady?: (pages: number) => number; onPageChange?: (page: number, pages: number) => void
  }) => {
    useEffect(() => {
      pdfFixture.generations.push({ ready: onDocumentReady, rendered: onPageChange })
      if (!pdfFixture.hold) {
        const admittedPage = onDocumentReady?.(5) ?? pageIndex
        onPageChange?.(admittedPage, 5)
      }
    }, [])
    return (
      <div data-testid="pdf-view" data-page-index={pageIndex}>
        <button type="button" onClick={() => onPageChange?.(pageIndex + 1, 5)}>Next PDF page</button>
      </div>
    )
  },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const chapters = [
  { title: 'First chapter', content: ['First chapter text.'] },
  { title: 'Second chapter', content: ['Second chapter text.'] },
]

const fixtureBook = { id: 'book:test book', title: 'Test book', author: 'Reader', format: 'txt' as const, chapters }

function ReaderHarness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <dialog aria-label="Book details">
        <button type="button" onClick={() => setOpen(true)}>Open reader</button>
      </dialog>
      <BookReaderModal isOpen={open} onClose={() => setOpen(false)} title="Test book" initialBook={fixtureBook} />
    </>
  )
}

describe('Book reader keyboard and modal behavior', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    localStorage.clear()
    pdfFixture.hold = false
    pdfFixture.generations.length = 0
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(<ReaderHarness />))
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  async function openReader() {
    const details = container.querySelector<HTMLDialogElement>('dialog[aria-label="Book details"]')!
    const opener = details.querySelector<HTMLButtonElement>('button')!
    details.showModal()
    opener.focus()
    await act(async () => opener.click())
    const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Test book"]')!
    const content = reader.querySelector<HTMLElement>('[aria-label="Reading content"]')!
    return { content, details, opener, reader }
  }

  it('opens above a native details dialog and restores focus without closing details on Escape', async () => {
    const { content, details, opener, reader } = await openReader()
    expect(reader.open).toBe(true)
    expect(details.open).toBe(true)
    expect(document.activeElement).toBe(content)

    const cancel = new Event('cancel', { cancelable: true })
    await act(async () => { reader.dispatchEvent(cancel) })

    expect(cancel.defaultPrevented).toBe(true)
    expect(container.querySelector('dialog[aria-label="Reading: Test book"]')).toBeNull()
    expect(details.open).toBe(true)
    expect(document.activeElement).toBe(opener)
  })

  function openingStatus() {
    return container.querySelector('.book-reader-status[role="status"]')
  }

  function openFileActions() {
    return [...container.querySelectorAll<HTMLButtonElement>('button')]
      .filter((button) => button.title.startsWith('Open a local') || button.textContent?.startsWith('Open Local Book ('))
  }

  async function chooseHeldText(name: string, text: string) {
    const file = new File([text], name + '.txt', { type: 'text/plain' })
    const bytes = await file.arrayBuffer()
    let resolve!: (bytes: ArrayBuffer) => void
    let reject!: (error: Error) => void
    const pending = new Promise<ArrayBuffer>((ok, fail) => { resolve = ok; reject = fail })
    vi.spyOn(file, 'arrayBuffer').mockReturnValueOnce(pending)
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    return {
      resolve: () => act(async () => resolve(bytes)),
      reject: (message: string) => act(async () => reject(new Error(message))),
    }
  }

  it.each(['success', 'failure'])('explicit typography preview retires the held PDF admission before late %s', async outcome => {
    await act(async () => root.render(<BookReaderModal isOpen onClose={() => {}} title="Owned empty reader" />))
    let satisfy!: () => void
    let admitted!: { current: () => boolean; signal: AbortSignal }
    const decoder = vi.spyOn(pdfAdmission, 'validateLocalPdfDocument').mockImplementationOnce((_bytes, current, _start, signal) => {
      if (!current || !signal) throw new Error('Missing exact fixture owner')
      admitted = {current, signal}
      return new Promise<void>((resolve,reject) => {
        satisfy = () => outcome === 'success' ? resolve() : reject(new Error('Retired decoder error'))
      })
    })
    try {
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
      const bytes = authoredPdf()
      const file = new File([bytes], 'Retired PDF.pdf', {type: 'application/pdf'})
      Object.defineProperty(input, 'files', {value: [file], configurable: true})
      await act(async () => input.dispatchEvent(new Event('change', {bubbles: true})))
      await vi.waitFor(() => expect(admitted).toBeTruthy())
      expect(admitted.current()).toBe(true)
      expect(admitted.signal.aborted).toBe(false)
      expect(openingStatus()?.textContent).toBe('Opening local book…')
      const preview = [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Preview Reader Typography'))!
      await act(async () => preview.click())
      expect(admitted.current()).toBe(false)
      expect(admitted.signal.aborted).toBe(true)
      expect(openingStatus()?.textContent).toBe('')
      expect(container.textContent).toContain('Sample Chapter: Typography & Reader Preview')
      await act(async () => satisfy())
      expect(container.textContent).toContain('Sample Chapter: Typography & Reader Preview')
      expect(container.textContent).not.toMatch(/Retired PDF|Retired decoder error/)
      expect(container.querySelector('[data-testid="pdf-view"]')).toBeNull()
      expect(openingStatus()?.textContent).toBe('')
    } finally { decoder.mockRestore() }
  })

  it.each(['success', 'failure'])('announces local book opening until the actual file read completes with %s', async (outcome) => {
    await act(async () => root.render(<BookReaderModal isOpen onClose={() => {}} title="Owned empty reader" />))
    expect(openFileActions()).toHaveLength(2)
    const held = await chooseHeldText('Selected edition', 'Selected text from the file.')
    expect(openingStatus()?.textContent).toBe('Opening local book…')
    expect(openFileActions().map((button) => button.disabled)).toEqual([true, true])
    if (outcome === 'success') {
      await held.resolve()
      // The real parser still awaits SHA-256 edition identity after the bytes.
      await vi.waitFor(async () => { await act(async () => {}); expect(openingStatus()?.textContent).toBe('Opened "Selected edition" (TXT)') })
      expect(container.querySelector('[aria-label="Reading content"]')?.textContent).toContain('Selected text from the file.')
      expect(container.textContent).not.toContain('No Book File Loaded')
      expect(openFileActions().map((button) => button.disabled)).toEqual([false])
    } else {
      await held.reject('Selected file could not be read.')
      expect(openingStatus()?.textContent).toBe('')
      expect(container.querySelector('[role="alert"]')?.textContent).toBe('Selected file could not be read.')
      expect(openFileActions().map((button) => button.disabled)).toEqual([false, false])
    }
  })

  it.each(['success', 'failure'])('keeps the replacement loading announcement when a retired file ends with %s', async (outcome) => {
    await openReader()
    const old = await chooseHeldText('Retired edition', 'Retired file contents.')
    const replacement = await chooseHeldText('Replacement edition', 'Replacement file contents.')
    if (outcome === 'success') await old.resolve()
    else await old.reject('Retired file failed.')
    expect(openingStatus()?.textContent).toBe('Opening local book…')
    expect(openFileActions().map((button) => button.disabled)).toEqual([true])
    expect(container.textContent).not.toMatch(/Retired edition|Retired file failed|Retired file contents/)
    await replacement.resolve()
    await vi.waitFor(async () => { await act(async () => {}); expect(openingStatus()?.textContent).toBe('Opened "Replacement edition" (TXT)') })
    expect(container.textContent).toContain('Replacement file contents.')
    expect(openFileActions().map((button) => button.disabled)).toEqual([false])
  })

  it.each(['success', 'failure'])('ignores a %s from a local file selected in a previous reader session', async (outcome) => {
    const first = { id: 'txt:first-reader', title: 'First reader', author: 'Author', format: 'txt' as const, chapters }
    const second = { id: 'txt:second-reader', title: 'Second reader', author: 'Author', format: 'txt' as const, chapters }
    const render = (isOpen: boolean, book = first) => act(async () => {
      root.render(<BookReaderModal isOpen={isOpen} onClose={() => {}} title={book.title} initialBook={book} />)
    })
    let release!: (bytes: ArrayBuffer) => void
    let fail!: (error: Error) => void
    const pending = new Promise<ArrayBuffer>((resolve, reject) => { release = resolve; fail = reject })
    await render(true)
    const file = new File(['# Stale chapter\n\nText not belonging to the new session.'], 'Stale edition.txt', { type: 'text/plain' })
    const staleBytes = await file.arrayBuffer()
    vi.spyOn(file, 'arrayBuffer').mockReturnValueOnce(pending)
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    const openFile = () => Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.title.startsWith('Open a local'))
    expect(openFile()?.disabled).toBe(true)
    expect(openingStatus()?.textContent).toBe('Opening local book…')

    await render(false)
    await render(true, second)
    expect(openFile()?.disabled).toBe(false)
    expect(openingStatus()?.textContent).toBe('')
    await act(async () => {
      if (outcome === 'success') release(staleBytes)
      else fail(new Error('Old session file failed.'))
    })
    const contents = container.querySelector('dialog[aria-label="Reading: Second reader"]')
    expect(contents?.textContent).toContain('First chapter text.')
    expect(contents?.textContent).not.toMatch(/Stale edition|Old session file failed/)
    expect(openingStatus()?.textContent).toBe('')
    expect(openFile()?.disabled).toBe(false)
    expect(localStorage.getItem('kinora.reading_progress.v1') ?? '').not.toContain('Stale edition')
  })

  it('renders EPUB illustrations with their accessible alternative text', async () => {
    await act(async () => root.render(
      <BookReaderModal
        isOpen
        onClose={() => {}}
        title="Illustrated book"
        chapters={[{ title: 'Chapter', content: ['Text.'], illustrations: [{ src: 'data:image/png;base64,AA==', alt: 'A route across the bay', afterParagraph: 1 }] }]}
      />,
    ))
    const illustration = container.querySelector<HTMLImageElement>('.book-reader-illustration img')
    expect(illustration?.getAttribute('src')).toBe('data:image/png;base64,AA==')
    expect(illustration?.alt).toBe('A route across the bay')
    expect(illustration?.closest('figure')?.previousElementSibling?.textContent).toBe('Text.')
  })

  it('retains the reading position when a chapter shortcut hits either boundary', async () => {
    const { content } = await openReader()
    content.focus()
    const press = async (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      await act(async () => { content.dispatchEvent(event) })
      expect(event.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(content)
    }
    content.scrollTop = 129
    await press('ArrowLeft')
    expect(content.scrollTop).toBe(129)
    await press('ArrowRight')
    expect(content.querySelector('h2')?.textContent).toBe('Second chapter')
    expect(content.scrollTop).toBe(0)
    content.scrollTop = 248
    await press('ArrowRight')
    expect(content.scrollTop).toBe(248)
    expect(content.querySelector('h2')?.textContent).toBe('Second chapter')
  })

  it('changes chapters only from the reading surface and leaves standard scroll and toolbar keys alone', async () => {
    const { content, reader } = await openReader()
    const progress = reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')!
    const toolbar = reader.querySelector<HTMLButtonElement>('button[aria-label="Close reader"]')!
    async function press(target: HTMLElement, key: string, options?: KeyboardEventInit) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
      await act(async () => { target.dispatchEvent(event) })
      return event.defaultPrevented
    }

    expect(progress.getAttribute('aria-valuenow')).toBe('50')
    expect(await press(content, 'PageDown')).toBe(false)
    expect(await press(content, ' ')).toBe(false)
    expect(await press(content, 'ArrowRight', { altKey: true })).toBe(false)
    toolbar.focus()
    expect(await press(toolbar, ' ')).toBe(false)
    expect(await press(toolbar, 'ArrowRight')).toBe(false)
    expect(progress.getAttribute('aria-valuenow')).toBe('50')

    content.focus()
    expect(await press(content, 'ArrowRight')).toBe(true)
    expect(content.querySelector('h2')?.textContent).toBe('Second chapter')
    expect(progress.getAttribute('aria-valuenow')).toBe('100')
    expect(await press(content, 'ArrowLeft')).toBe(true)
    expect(progress.getAttribute('aria-valuenow')).toBe('50')
  })

  it('uses reader navigation labels that match text sections and comic pages', async () => {
    await act(async () => root.render(
      <BookReaderModal isOpen onClose={() => {}} title="Text edition" initialBook={fixtureBook} />,
    ))
    let reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Test book"]')!
    expect(reader.querySelector('[aria-label="Previous section"]')).not.toBeNull()
    expect(reader.querySelector('[aria-label="Next section"]')).not.toBeNull()

    const comicBook = { ...fixtureBook, id: 'comic:fixture', title: 'Comic edition', format: 'cbz' as const }
    await act(async () => root.render(
      <BookReaderModal isOpen onClose={() => {}} title="Comic edition" initialBook={comicBook} />,
    ))
    reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Comic edition"]')!
    expect(reader.querySelector('[aria-label="Previous page"]')).not.toBeNull()
    expect(reader.querySelector('[aria-label="Next page"]')).not.toBeNull()
  })

  it('admits live Reader controls structurally, skipping disabled, hidden, inert and closed-detail stops', async () => {
    const { content, details, opener, reader } = await openReader()
    const controls = reader.querySelector('.book-reader-controls')!
    const openLocal = controls.querySelector<HTMLButtonElement>('button')!
    const next = reader.querySelector<HTMLButtonElement>('button[aria-label="Next section"]')!
    const previous = reader.querySelector<HTMLButtonElement>('button[aria-label="Previous section"]')!
    const close = controls.querySelector<HTMLButtonElement>('button[aria-label="Close reader"]')!
    const appearance = Array.from(controls.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Appearance')!
    const fixture = document.createElement('div')
    fixture.innerHTML = '<div hidden><button>Hidden</button></div><div inert><button>Inert</button></div><div aria-hidden="true"><button>ARIA hidden</button></div><div style="display:none"><button>Display hidden</button></div><div style="visibility:hidden"><button>Visibility hidden</button></div><details><summary>Summary</summary><button>Closed detail child</button></details>'
    reader.append(fixture)
    const injected = Array.from(fixture.querySelectorAll<HTMLElement>('button, summary'))
    const summary = fixture.querySelector('summary')!
    const closedChild = fixture.querySelector('details button')!
    try {
      expect(previous.disabled).toBe(true)
      const initial = readerTabCandidates(reader)
      expect(initial[0]).toBe(openLocal)
      expect(initial).toContain(content)
      expect(initial).toContain(next)
      expect(initial).not.toContain(previous)
      expect(initial).toContain(summary)
      for (const node of injected.filter(node => node !== summary)) expect(initial).not.toContain(node)
      fixture.querySelector('details')!.open = true
      expect(readerTabCandidates(reader)).toContain(closedChild)
      fixture.querySelector('details')!.open = false

      appearance.focus()
      await act(async () => appearance.click())
      const continuous = reader.querySelector<HTMLElement>('[role="group"][aria-label="Reading flow"] button:last-child')!
      const expanded = readerTabCandidates(reader)
      expect(expanded[expanded.indexOf(content) - 1]).toBe(continuous)
      await act(async () => appearance.click())
      const collapsed = readerTabCandidates(reader)
      expect(collapsed).not.toContain(continuous)
      expect(collapsed[collapsed.indexOf(content) - 1]).toBe(close)
    } finally { fixture.remove() }

    // Locked HappyDOM has no native :modal or rendered client rectangles.
    // It can prove the mounted structure and rejection, not real Tab travel.
    expect(reader.open).toBe(true)
    expect(reader.matches(':modal')).toBe(false)
    expect(Array.from(content.getClientRects()).some(rect => rect.width > 0 && rect.height > 0)).toBe(false)
    content.focus()
    for (const [target, modifiers] of [
      [content, {}], [content, { ctrlKey: true }], [content, { altKey: true }],
      [content, { metaKey: true }], [openLocal, {}], [opener, {}],
    ] as const) {
      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, ...modifiers })
      await act(async () => { target.dispatchEvent(event) })
      expect(event.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(content)
    }
    const cancel = new Event('cancel', { cancelable: true })
    await act(async () => { reader.dispatchEvent(cancel) })
    expect(details.open).toBe(true)
    expect(document.activeElement).toBe(opener)
  })

  it('keeps the paged Next button independent of reading-surface focus and late scroll events',async()=>{
    const id='epub:v2:'+'a'.repeat(64)
    const book={...fixtureBook,id,format:'epub' as const,chapters:[
      {title:'First chapter',content:['First paragraph','Second paragraph']},
      {title:'Second chapter',content:['Next chapter paragraph']},
    ]}
    await act(async()=>root.render(<BookReaderModal isOpen onClose={()=>{}} title={book.title} initialBook={book}/>))
    const reader=container.querySelector<HTMLDialogElement>('dialog.book-reader-overlay')!
    const content=reader.querySelector<HTMLElement>('[aria-label="Reading content"]')!
    const next=reader.querySelector<HTMLButtonElement>('button[aria-label="Next section"]')!
    const previous=reader.querySelector<HTMLButtonElement>('button[aria-label="Previous section"]')!
    const checkpoint=()=>JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[id]
    expect(reader.querySelector('.book-reader-chapter-title')?.textContent).toBe('First chapter')
    expect(previous.disabled).toBe(true)
    expect(next.disabled).toBe(false)
    content.focus()
    content.scrollTop=150
    await act(async()=>content.dispatchEvent(new Event('scroll')))
    expect(document.activeElement).toBe(content)
    expect(checkpoint()?.chapterIndex).toBe(0)
    // Mounted DOM activation, not a claim about physical touch/compositor
    // behavior. The hosted operator separately requires a trusted tap/click.
    await act(async()=>next.click())
    expect(reader.querySelector('.book-reader-chapter-title')?.textContent).toBe('Second chapter')
    expect(content.scrollTop).toBe(0)
    expect(checkpoint()?.chapterIndex).toBe(1)
    expect(next.disabled).toBe(true)
    expect(previous.disabled).toBe(false)
    await act(async()=>content.dispatchEvent(new Event('scroll')))
    expect(reader.querySelector('.book-reader-chapter-title')?.textContent).toBe('Second chapter')
    expect(checkpoint()?.chapterIndex).toBe(1)
    await act(async()=>previous.click())
    expect(reader.querySelector('.book-reader-chapter-title')?.textContent).toBe('First chapter')
    expect(checkpoint()?.chapterIndex).toBe(0)
  })

  it('limits Ctrl-wheel text resizing to the reading surface', async () => {
    const { content, reader } = await openReader()
    const article = content.querySelector('article')!
    const initialSize = Number.parseInt(article.style.fontSize)
    const toolbar = reader.querySelector('.book-reader-controls')!

    async function zoom(target: Element) {
      const event = new WheelEvent('wheel', { deltaY: -80, ctrlKey: true, bubbles: true, cancelable: true })
      // Happy DOM's WheelEvent does not yet inherit MouseEvent modifiers.
      if (!event.ctrlKey) Object.defineProperty(event, 'ctrlKey', { value: true })
      await act(async () => { target.dispatchEvent(event) })
      return event.defaultPrevented
    }

    expect(await zoom(toolbar)).toBe(false)
    expect(Number.parseInt(article.style.fontSize)).toBe(initialSize)
    expect(await zoom(article)).toBe(true)
    expect(Number.parseInt(article.style.fontSize)).toBe(initialSize + 1)
  })

  it('returns focus to the live reading surface after a bookmark jump and to Contents after removal', async () => {
    const { reader, content } = await openReader()
    const toc = reader.querySelector<HTMLButtonElement>('button[title="Table of contents and bookmarks"]')!
    const bookmark = reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')!
    await act(async () => bookmark.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('button[aria-label="Next section"]')!.click())
    await act(async () => toc.click())
    const panel = reader.querySelector('[aria-label="Table of contents and bookmarks"]')!
    const jump = Array.from(panel.querySelectorAll('button')).find((b) => b.textContent?.startsWith('Section 1, paragraph 1:'))!
    jump.focus()
    await act(async () => jump.click())
    expect(document.activeElement).toBe(content)
    expect(content.querySelector('h2')?.textContent).toBe('First chapter')
    expect(reader.querySelector('[aria-label="Table of contents and bookmarks"]')).toBeNull()
    await act(async () => toc.click())
    const remove = reader.querySelector<HTMLButtonElement>('button[aria-label^="Remove bookmark "]')!
    remove.focus()
    await act(async () => remove.click())
    expect(document.activeElement).toBe(toc)
    expect(toc.getAttribute('aria-expanded')).toBe('true')
    expect(reader.querySelector('button[aria-label^="Remove bookmark "]')).toBeNull()
  })

  it('exposes the current theme, font and spacing as accessible toggle choices', async () => {
    const { reader } = await openReader()
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Typography and appearance settings"]')!.click())
    const select = async (groupName: string, label: string) => {
      const group = reader.querySelector('[role="group"][aria-label="' + groupName + '"]')!
      const options = Array.from(group.querySelectorAll('button'))
      expect(options.filter((button) => button.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
      const next = options.find((button) => (button.getAttribute('aria-label') ?? button.textContent) === label)!
      expect(next.getAttribute('aria-pressed')).toBe('false')
      next.focus()
      await act(async () => next.click())
      expect(document.activeElement).toBe(next)
      expect(next.getAttribute('aria-pressed')).toBe('true')
      expect(options.filter((button) => button.getAttribute('aria-pressed') === 'true')).toEqual([next])
    }
    await select('Reading theme', 'sepia theme')
    expect(reader.classList.contains('theme-sepia')).toBe(true)
    await select('Reading font', 'Sans')
    expect(reader.querySelector('article')?.classList.contains('font-sans')).toBe(true)
    await select('Reading line spacing', 'Spacious')
    expect(reader.querySelector('article')?.style.lineHeight).toBe('2')
  })

  it('keeps bookmark feedback inside the modal top layer', async () => {
    const { reader } = await openReader()
    const bookmark = reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')!
    const status = reader.querySelector('[role="status"]')!
    await act(async () => bookmark.click())
    expect(status.textContent).toBe('Bookmarked Section 1, paragraph 1')
    await act(async () => bookmark.click())
    expect(status.textContent).toContain('Already bookmarked')
  })

  it('saves text bookmarks at the current paragraph', async () => {
    await act(async () => root.render(
      <BookReaderModal
        isOpen
        onClose={() => {}}
        title="Bookmark book"
        initialBook={{
          id: 'epub:bookmark', title: 'Bookmark book', author: 'Reader', format: 'epub',
          chapters: [{ title: 'Chapter', content: ['One', 'Two', 'Three'] }],
        }}
      />,
    ))
    const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Bookmark book"]')!
    const content = reader.querySelector<HTMLElement>('[aria-label="Reading content"]')!
    const paragraphs = Array.from(content.querySelectorAll<HTMLElement>('[data-reader-paragraph-index]'))
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 500))
    paragraphs.forEach((paragraph, index) => vi.spyOn(paragraph, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 10, 600, 10)))
    await act(async () => content.dispatchEvent(new Event('scroll')))
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')?.click())

    expect(JSON.parse(localStorage.getItem('kinora.reading_progress.v1') ?? '{}')['epub:bookmark'].bookmarks).toMatchObject([
      { chapterIndex: 0, paragraphIndex: 2, label: expect.stringContaining('paragraph 3') },
    ])
  })

  it('never overwrites malformed progress and exposes unavailable instead of bookmark success', async () => {
    const key = 'kinora.reading_progress.v1'
    const damaged = '{bad existing progress'
    localStorage.setItem(key, damaged)
    const { reader, content } = await openReader()
    expect(reader.textContent).toContain('Original data was not changed.')
    await act(async () => content.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')!.click())
    expect(reader.textContent).toContain('Bookmark was not confirmed.')
    expect(localStorage.getItem(key)).toBe(damaged)
    expect(reader.querySelector('[role="status"]')?.textContent).not.toContain('Bookmarked Section')
    expect([...reader.querySelectorAll('button')].find((button) => button.textContent === 'Retry saving progress')?.disabled).toBe(true)
  })

  it('retains the last confirmed checkpoint and bookmarks when a write fails; exact retry and cold reopen recover', async () => {
    const key = 'kinora.reading_progress.v1'
    const { reader, content } = await openReader()
    const before = localStorage.getItem(key)
    expect(before).not.toBeNull()
    const original = localStorage.setItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((name,value) => {
      if (name === key) throw new DOMException('quota', 'QuotaExceededError')
      original(name,value)
    })
    try {
      await act(async () => content.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
      expect(reader.textContent).toContain('This position is unsaved.')
      await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')!.click())
      expect(reader.textContent).toContain('Bookmark was not confirmed.')
      expect(localStorage.getItem(key)).toBe(before)
    } finally { spy.mockRestore() }
    await act(async () => [...reader.querySelectorAll('button')].find(b => b.textContent === 'Retry saving progress')!.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')!.click())
    expect(reader.querySelector('[role="status"]')?.textContent).toBe('Bookmarked Section 2, paragraph 1')
    const confirmed = localStorage.getItem(key)!
    expect(JSON.parse(confirmed)[fixtureBook.id]).toMatchObject({ chapterIndex: 1, paragraphIndex: 0, bookmarks: [{chapterIndex:1,paragraphIndex:0}] })
    await act(async () => root.render(null))
    await act(async () => root.render(<BookReaderModal isOpen onClose={() => {}} title={fixtureBook.title} initialBook={fixtureBook} />))
    expect(container.querySelector('h2')?.textContent).toBe('Second chapter')
    expect(localStorage.getItem(key)).toBe(confirmed)
    await act(async () => container.querySelector<HTMLButtonElement>('button[title="Table of contents and bookmarks"]')!.click())
    expect(container.textContent).toContain('Section 2, paragraph 1')
  })

  it('does not replace a concurrent newer edition checkpoint; explicit reload restores the saved sibling', async () => {
    const key = 'kinora.reading_progress.v1'
    const { reader } = await openReader()
    const old = JSON.parse(localStorage.getItem(key)!)
    old[fixtureBook.id] = { ...old[fixtureBook.id], chapterIndex: 1, paragraphIndex: 0, bookmarks: [{id:'newer',chapterIndex:1, label:'Newer saved section',createdAt:'2026-12-01T00:00:00Z'}] }
    const sibling = { ...old[fixtureBook.id], bookKey: 'txt:peer' }
    const newer = JSON.stringify({ ...old, 'txt:peer': sibling })
    localStorage.setItem(key, newer)
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')!.click())
    expect(reader.textContent).toContain('changed elsewhere')
    expect(localStorage.getItem(key)).toBe(newer)
    await act(async () => [...reader.querySelectorAll('button')].find(b => b.textContent === 'Reload saved progress (discard unsaved position)')!.click())
    expect(reader.querySelector('h2')?.textContent).toBe('Second chapter')
    expect(localStorage.getItem(key)).toBe(newer)
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Table of contents and bookmarks"]')!.click())
    expect(reader.textContent).toContain('Newer saved section')
  })

  it.each(['paged', 'continuous'])('restores the exact paragraph on a same-chapter conflict reload in %s mode', async (readingMode) => {
    const key = 'kinora.reading_progress.v1'
    const book = { ...fixtureBook, chapters: [{ title: 'One chapter', content: ['First', 'Second', 'Third'] }] }
    localStorage.setItem('kinora.reader_prefs.v1.default', JSON.stringify({ readingMode }))
    await act(async () => root.render(<BookReaderModal isOpen onClose={() => {}} title={book.title} initialBook={book} />))
    const content = container.querySelector<HTMLElement>('[aria-label="Reading content"]')!
    expect(content.classList.contains('is-continuous')).toBe(readingMode === 'continuous')
    const target = content.querySelector<HTMLElement>('[data-reader-paragraph-index="1"]')!
    const scrollIntoView = vi.fn()
    Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    const row = JSON.parse(localStorage.getItem(key)!)[book.id]
    const newer = JSON.stringify({ [book.id]: { ...row, paragraphIndex: 1, percent: 67 } })
    localStorage.setItem(key, newer)

    const bookmark = container.querySelector<HTMLButtonElement>('button[title="Save bookmark for this paragraph"]')!
    await act(async () => bookmark.click())
    expect(container.textContent).toContain('changed elsewhere')
    expect(scrollIntoView).not.toHaveBeenCalled()
    await act(async () => [...container.querySelectorAll('button')].find(b => b.textContent?.startsWith('Reload saved progress'))!.click())
    expect(localStorage.getItem(key)).toBe(newer)
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start' })
    await act(async () => bookmark.click())
    expect(JSON.parse(localStorage.getItem(key)!)[book.id].bookmarks).toMatchObject([{ chapterIndex: 0, paragraphIndex: 1 }])
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('keeps same-title different editions and A to B to A profile epochs separate', async () => {
    await act(async () => root.render(null))
    seedProfileRegistryFixture('reader-peer')
    const a = 'kinora.reading_progress.v1', b = 'kinora.reading_progress.v1.reader-peer'
    const peer = { ...fixtureBook, id: 'txt:other-edition' }
    const prior = { [peer.id]: { bookKey:peer.id, title:peer.title, format:'txt', chapterIndex:1,totalChapters:2,percent:100,bookmarks:[],updatedAt:'2026-12-01T00:00:00Z' } }
    const peerBytes = JSON.stringify(prior)
    localStorage.setItem(b,peerBytes)
    const control: { current: ReturnType<typeof useProfiles> | null } = {current:null}
    function Controller() {
      control.current = useProfiles()
      return <BookReaderModal isOpen onClose={() => {}} title={fixtureBook.title} initialBook={fixtureBook}/>
    }
    await act(async () => root.render(<ProfileProvider><Controller/></ProfileProvider>))
    for (let i=0;i<10;i++) await act(async () => { await Promise.resolve() })
    const reader = () => container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Test book"]')!
    await act(async () => reader().querySelector<HTMLButtonElement>('button[aria-label="Next section"]')!.click())
    const aBytes = localStorage.getItem(a)
    expect(JSON.parse(aBytes!)[fixtureBook.id].chapterIndex).toBe(1)
    await act(async () => control.current!.switchProfile('reader-peer'))
    expect(reader().querySelector('h2')?.textContent).toBe('First chapter')
    expect(JSON.parse(localStorage.getItem(b)!)[peer.id]).toEqual(prior[peer.id])
    const bBytes = localStorage.getItem(b)
    await act(async () => control.current!.switchProfile('default'))
    expect(reader().querySelector('h2')?.textContent).toBe('Second chapter')
    expect(localStorage.getItem(a)).toBe(aBytes)
    expect(localStorage.getItem(b)).toBe(bBytes)
  })

  it('qualifies held PDF page totals before publishing bookmarks and rejects callbacks from retired same-byte profile views', async () => {
    await act(async () => root.render(null))
    seedProfileRegistryFixture('reader-peer')
    pdfFixture.hold = true
    const a = 'kinora.reading_progress.v1', b = 'kinora.reading_progress.v1.reader-peer'
    const pdf = { id: 'pdf:qualified', title: 'Held PDF', author: 'Reader', format: 'pdf' as const, chapters: [], pdfBytes: new Uint8Array([37,80,68,70]) }
    const progress = (totalChapters: number, chapterIndex: number, label: string) => JSON.stringify({
      [pdf.id]: { bookKey: pdf.id, title: pdf.title, format: 'pdf', chapterIndex, totalChapters, percent: 60,
        bookmarks: [{ id: 'bm-held', chapterIndex, label, createdAt: '2026-12-01T00:00:00Z' }], updatedAt: '2026-12-01T00:00:00Z' },
    })
    const aBytes = progress(5, 3, 'Admitted page four')
    const bBytes = progress(8, 6, 'Wrong claimed page seven')
    localStorage.setItem(a, aBytes)
    localStorage.setItem(b, bBytes)
    const control: { current: ReturnType<typeof useProfiles> | null } = {current:null}
    function Controller() {
      control.current = useProfiles()
      return <BookReaderModal isOpen onClose={() => {}} title={pdf.title} initialBook={pdf}/>
    }
    await act(async () => root.render(<ProfileProvider><Controller/></ProfileProvider>))
    for (let i=0;i<10;i++) await act(async () => { await Promise.resolve() })
    const reader = () => container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Held PDF"]')!
    const page = () => reader().querySelector('[data-testid="pdf-view"]')?.getAttribute('data-page-index')
    const bookmark = () => reader().querySelector<HTMLButtonElement>('button[title="Save bookmark for this page"]')!
    const first = pdfFixture.generations.at(-1)!
    expect(page()).toBe('0')
    expect(bookmark().disabled).toBe(true)
    expect(reader().textContent).not.toContain('Admitted page four')
    await act(async () => { expect(first.ready?.(5)).toBe(3) })
    expect(page()).toBe('3')
    expect(bookmark().disabled).toBe(true)
    await act(async () => first.rendered?.(3,5))
    expect(bookmark().disabled).toBe(false)
    expect(localStorage.getItem(a)).toBe(aBytes)
    await act(async () => control.current!.switchProfile('reader-peer'))
    const second = pdfFixture.generations.at(-1)!
    expect(second).not.toBe(first)
    expect(page()).toBe('0')
    await act(async () => { first.ready?.(5); first.rendered?.(4,5) })
    expect(page()).toBe('0')
    expect(localStorage.getItem(a)).toBe(aBytes)
    expect(localStorage.getItem(b)).toBe(bBytes)
    await act(async () => { expect(second.ready?.(5)).toBe(0) })
    expect(reader().textContent).toContain('actual pages')
    expect(reader().textContent).not.toContain('Wrong claimed page seven')
    await act(async () => { second.rendered?.(0,5); second.rendered?.(1,5) })
    expect(page()).toBe('1')
    expect(localStorage.getItem(b)).toBe(bBytes)
    await act(async () => control.current!.switchProfile('default'))
    const third = pdfFixture.generations.at(-1)!
    expect(third).not.toBe(second)
    expect(page()).toBe('0')
    await act(async () => { second.rendered?.(2,5); expect(third.ready?.(5)).toBe(3); third.rendered?.(3,5) })
    expect(page()).toBe('3')
    expect(localStorage.getItem(a)).toBe(aBytes)
    expect(localStorage.getItem(b)).toBe(bBytes)
  })

  it('accepts a genuine alternate PDF page when navigation cancels the initial admitted render', async () => {
    pdfFixture.hold = true
    const key = 'kinora.reading_progress.v1'
    const pdf = { id: 'pdf:alternate', title: 'Alternate PDF', author: 'Reader', format: 'pdf' as const, chapters: [], pdfBytes: new Uint8Array([37,80,68,70]) }
    const before = JSON.stringify({ [pdf.id]: { bookKey: pdf.id, title: pdf.title, format: 'pdf', chapterIndex: 3,
      totalChapters: 5, percent: 80, bookmarks: [], updatedAt: '2026-12-01T00:00:00Z' } })
    localStorage.setItem(key, before)
    await act(async () => root.render(<BookReaderModal isOpen onClose={() => {}} title={pdf.title} initialBook={pdf}/>))
    const callbacks = pdfFixture.generations.at(-1)!
    const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Alternate PDF"]')!
    const bookmark = reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this page"]')!
    await act(async () => { expect(callbacks.ready?.(5)).toBe(3) })
    expect(bookmark.disabled).toBe(true)
    expect(localStorage.getItem(key)).toBe(before)
    // The viewer's initial page-three render was canceled. Its next receipt
    // represents the actual completed page, not a synthetic "initial" success.
    await act(async () => callbacks.rendered?.(4,5))
    expect(bookmark.disabled).toBe(false)
    expect(reader.querySelector('[data-testid="pdf-view"]')?.getAttribute('data-page-index')).toBe('4')
    expect(JSON.parse(localStorage.getItem(key)!)[pdf.id].chapterIndex).toBe(4)
    await act(async () => bookmark.click())
    expect(JSON.parse(localStorage.getItem(key)!)[pdf.id].bookmarks).toMatchObject([{chapterIndex:4,label:'Page 5'}])
  })

  it('restores the saved chapter and bookmarks when a book is reopened', async () => {
    localStorage.setItem('kinora.reading_progress.v1', JSON.stringify({
      'book:test book': {
        bookKey: 'book:test book',
        title: 'Test book',
        chapterIndex: 1,
        totalChapters: 2,
        percent: 100,
        bookmarks: [{ id: 'bookmark-2', chapterIndex: 1, label: 'Saved section', createdAt: '2026-12-01T00:00:00Z' }],
        updatedAt: '2026-12-01T00:00:00Z',
      },
    }))
    const { reader } = await openReader()
    expect(reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')?.getAttribute('aria-valuenow')).toBe('100')

    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Table of contents and bookmarks"]')?.click())
    expect(reader.querySelector('[aria-label="Table of contents and bookmarks"]')?.textContent).toContain('Saved section')
  })

  it('keeps the saved progress and bookmarks when a book reopens with its file loaded', async () => {
    localStorage.setItem('kinora.reading_progress.v1', JSON.stringify({
      'txt:saved-book': {
        bookKey: 'txt:saved-book',
        title: 'Saved book',
        chapterIndex: 1,
        paragraphIndex: 0,
        totalChapters: 2,
        percent: 50,
        bookmarks: [{ id: 'bm-1', chapterIndex: 1, label: 'Saved section', createdAt: '2026-12-09T00:00:00Z' }],
        updatedAt: '2026-12-09T00:00:00Z',
      },
    }))
    const initialBook = {
      id: 'txt:saved-book',
      title: 'Saved book',
      author: 'Reader',
      format: 'txt' as const,
      chapters: [
        { title: 'First chapter', content: ['First chapter text.'] },
        { title: 'Second chapter', content: ['Second chapter text.'] },
      ],
    }
    await act(async () => root.render(
      <StrictMode>
        <BookReaderModal isOpen onClose={() => {}} title="Saved book" initialBook={initialBook} />
      </StrictMode>,
    ))
    const stored = JSON.parse(localStorage.getItem('kinora.reading_progress.v1') ?? '{}')['txt:saved-book']
    expect(stored).toMatchObject({ chapterIndex: 1 })
    expect(stored.bookmarks).toHaveLength(1)
  })

  it.each(['paged','continuous'] as const)('keeps the new chapter heading at the reading start in %s mode', async (mode) => {
    localStorage.setItem('kinora.reader_prefs.v1.default', JSON.stringify({readingMode:mode}))
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    try {
      await act(async () => root.render(<BookReaderModal isOpen onClose={() => {}} title="Fresh chapter" initialBook={{id:'txt:fresh-chapter',title:'Fresh chapter',author:'Reader',format:'txt',chapters}} />))
      const content=container.querySelector<HTMLElement>('[aria-label="Reading content"]')!
      expect(content.classList.contains('is-continuous')).toBe(mode==='continuous')
      expect(content.scrollTop).toBe(0)
      expect(content.querySelector('h2')?.textContent).toBe('First chapter')
      expect(scrollIntoView).not.toHaveBeenCalled()
    } finally {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', descriptor)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  it('restores a later continuous chapter at its heading without skipping paragraph zero', async () => {
    localStorage.setItem('kinora.reader_prefs.v1.default', JSON.stringify({readingMode:'continuous'}))
    localStorage.setItem('kinora.reading_progress.v1',JSON.stringify({
      'txt:chapter-start':{bookKey:'txt:chapter-start',title:'Chapter start',chapterIndex:1,paragraphIndex:0,totalChapters:2,percent:100,bookmarks:[],updatedAt:'2026-12-22T00:00:00Z'},
    }))
    const descriptor=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'scrollIntoView')
    const scrolled:HTMLElement[]=[]
    Object.defineProperty(HTMLElement.prototype,'scrollIntoView',{configurable:true,value:vi.fn(function(this:HTMLElement){scrolled.push(this)})})
    try{
      await act(async()=>root.render(<BookReaderModal isOpen onClose={()=>{}} title="Chapter start" initialBook={{id:'txt:chapter-start',title:'Chapter start',author:'Reader',format:'txt',chapters}}/>))
      expect(container.querySelector('[aria-label="Reading content"]')?.classList.contains('is-continuous')).toBe(true)
      expect(scrolled.some(node=>node.matches('.book-reader-page')&&node.querySelector('h2')?.textContent==='Second chapter')).toBe(true)
      expect(scrolled.some(node=>node.hasAttribute('data-reader-paragraph-index'))).toBe(false)
      expect(JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')['txt:chapter-start']).toMatchObject({chapterIndex:1,paragraphIndex:0})
    }finally{
      if(descriptor)Object.defineProperty(HTMLElement.prototype,'scrollIntoView',descriptor)
      else Reflect.deleteProperty(HTMLElement.prototype,'scrollIntoView')
    }
  })

  it('restores and persists the paragraph position inside a long chapter', async () => {
    localStorage.setItem('kinora.reading_progress.v1', JSON.stringify({
      'epub:long': {
        bookKey: 'epub:long', title: 'Long book', chapterIndex: 0, paragraphIndex: 1,
        totalChapters: 1, percent: 67, bookmarks: [], updatedAt: '2026-12-08T00:00:00Z',
      },
    }))
    const props = {
      onClose: () => {},
      title: 'Long book',
      initialBook: { id: 'epub:long', title: 'Long book', author: 'Reader', format: 'epub' as const, chapters: [{ title: 'Long chapter', content: ['First', 'Second', 'Third'] }] },
    }
    const scrollIntoView = vi.fn()
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    try {
      await act(async () => root.render(<BookReaderModal {...props} isOpen />))
      const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Long book"]')!
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
      expect(reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')?.getAttribute('aria-valuenow')).toBe('67')
      expect(JSON.parse(localStorage.getItem('kinora.reading_progress.v1') ?? '{}')['epub:long']).toMatchObject({ paragraphIndex: 1, percent: 67 })
      const content = reader.querySelector<HTMLElement>('[aria-label="Reading content"]')!
      const paragraphs = Array.from(content.querySelectorAll<HTMLElement>('[data-reader-paragraph-index]'))
      vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 500))
      paragraphs.forEach((paragraph, index) => vi.spyOn(paragraph, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 10, 600, 10)))
      await act(async () => content.dispatchEvent(new Event('scroll')))
      expect(JSON.parse(localStorage.getItem('kinora.reading_progress.v1') ?? '{}')['epub:long']).toMatchObject({ paragraphIndex: 2, percent: 100 })
    } finally {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', descriptor)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  it('saves and reopens bookmarks on PDF pages', async () => {
    await act(async () => root.render(
      <BookReaderModal
        isOpen
        onClose={() => {}}
        title="PDF book"
        initialBook={{ id: 'pdf:sample', title: 'PDF book', author: 'Reader', format: 'pdf', chapters: [], pdfBytes: new Uint8Array([1]) }}
      />,
    ))
    const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: PDF book"]')!
    const pdfView = reader.querySelector<HTMLElement>('[data-testid="pdf-view"]')!

    await act(async () => pdfView.querySelector('button')?.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this page"]')?.click())
    expect(reader.querySelector('[role="status"]')?.textContent).toBe('Bookmarked Page 2')
    await act(async () => pdfView.querySelector('button')?.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="PDF bookmarks"]')?.click())

    const bookmarks = reader.querySelector('[aria-label="PDF bookmarks"]')!
    expect(bookmarks.textContent).toContain('Page 2')
    await act(async () => Array.from(bookmarks.querySelectorAll('button')).find((button) => button.textContent === 'Page 2')?.click())
    expect(reader.querySelector('[data-testid="pdf-view"]')?.getAttribute('data-page-index')).toBe('1')
    expect(JSON.parse(localStorage.getItem('kinora.reading_progress.v1') ?? '{}')['pdf:sample'].bookmarks[0].label).toBe('Page 2')
  })

  it('persists reading measure, margins, and continuous flow by profile', async () => {
    const { reader } = await openReader()
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Typography and appearance settings"]')?.click())

    await act(async () => Array.from(reader.querySelectorAll('button')).find((button) => button.textContent === 'Narrow')?.click())
    await act(async () => reader.querySelector('[aria-label="Page margins"]')?.querySelector<HTMLButtonElement>('button')?.click())
    await act(async () => Array.from(reader.querySelectorAll('button')).find((button) => button.textContent === 'Continuous')?.click())

    const content = reader.querySelector('[aria-label="Reading content"]')!
    expect(content.classList.contains('is-continuous')).toBe(true)
    expect(content.classList.contains('margins-compact')).toBe(true)
    expect(content.querySelectorAll('article')).toHaveLength(2)
    expect(content.querySelector('article')?.getAttribute('style')).toContain('max-width: 560px')

    const [firstChapter, secondChapter] = Array.from(content.querySelectorAll('article'))
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 700, 500))
    vi.spyOn(firstChapter!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -200, 680, 200))
    vi.spyOn(secondChapter!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 24, 680, 400))
    await act(async () => content.dispatchEvent(new Event('scroll')))
    expect(reader.querySelector('.book-reader-page-info')?.textContent).toContain('Section 2 of 2 (100%)')
    expect(JSON.parse(localStorage.getItem('kinora.reader_prefs.v1.default') ?? '{}')).toMatchObject({
      measure: 'narrow',
      margins: 'compact',
      readingMode: 'continuous',
    })
  })

  it('reports fullscreen support honestly when the view cannot enter fullscreen', async () => {
    const { reader } = await openReader()
    await act(async () => reader.querySelector<HTMLButtonElement>('button[aria-label="Enter fullscreen reader"]')?.click())
    expect(reader.querySelector('[role="status"]')?.textContent).toBe('Fullscreen is not supported in this view.')
  })

  it('finds text across chapters and opens the matching section', async () => {
    const { reader } = await openReader()
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Table of contents and bookmarks"]')?.click())
    const search = reader.querySelector<HTMLInputElement>('input[aria-label="Search this book"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, 'Second chapter text.')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const contents = reader.querySelector('[aria-label="Table of contents and bookmarks"]')!
    expect(Array.from(contents.querySelectorAll('button'), (button) => button.textContent)).toEqual(['2. Second chapter'])
    const result = contents.querySelector<HTMLButtonElement>('button')!
    result.focus()
    await act(async () => result.click())
    const content = reader.querySelector<HTMLElement>('[aria-label="Reading content"]')!
    expect(document.activeElement).toBe(content)
    expect(content.querySelector('h2')?.textContent).toBe('Second chapter')
    expect(reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')?.getAttribute('aria-valuenow')).toBe('100')
    const key = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    await act(async () => document.activeElement?.dispatchEvent(key))
    expect(key.defaultPrevented).toBe(true)
    expect(content.querySelector('h2')?.textContent).toBe('First chapter')
  })

  it('opens the paragraph that matched a text search', async () => {
    let scrolledParagraph = ''
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(function (this: HTMLElement) { scrolledParagraph = this.dataset.readerParagraphIndex ?? '' }),
    })
    try {
      await act(async () => root.render(
        <BookReaderModal
          isOpen
          onClose={() => {}}
          title="Searchable book"
          initialBook={{
            id: 'epub:searchable', title: 'Searchable book', author: 'Reader', format: 'epub',
            chapters: [{ title: 'Chapter', content: ['Opening', 'Middle', 'The hidden phrase is here.'] }],
          }}
        />,
      ))
      const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Searchable book"]')!
      const scrollIntoView = HTMLElement.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>
      scrollIntoView.mockClear()
      await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Table of contents and bookmarks"]')?.click())
      const search = reader.querySelector<HTMLInputElement>('input[aria-label="Search this book"]')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, 'hidden phrase')
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => Array.from(reader.querySelectorAll('button')).find((button) => button.textContent === '1. Chapter')?.click())

      expect(scrolledParagraph).toBe('2')
    } finally {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', descriptor)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })
})
