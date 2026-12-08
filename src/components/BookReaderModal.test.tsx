// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BookReaderModal } from './BookReaderModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const chapters = [
  { title: 'First chapter', content: ['First chapter text.'] },
  { title: 'Second chapter', content: ['Second chapter text.'] },
]

function ReaderHarness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <dialog aria-label="Book details">
        <button type="button" onClick={() => setOpen(true)}>Open reader</button>
      </dialog>
      <BookReaderModal isOpen={open} onClose={() => setOpen(false)} title="Test book" chapters={chapters} />
    </>
  )
}

describe('Book reader keyboard and modal behavior', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    localStorage.clear()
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

  it('changes chapters only from the reading surface and leaves standard scroll and toolbar keys alone', async () => {
    const { content, reader } = await openReader()
    const progress = reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')!
    const toolbar = reader.querySelector<HTMLButtonElement>('button[aria-label="Close reader"]')!
    async function press(target: HTMLElement, key: string, options?: KeyboardEventInit) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
      await act(async () => { target.dispatchEvent(event) })
      return event.defaultPrevented
    }

    expect(progress.getAttribute('aria-valuenow')).toBe('1')
    expect(await press(content, 'PageDown')).toBe(false)
    expect(await press(content, ' ')).toBe(false)
    expect(await press(content, 'ArrowRight', { altKey: true })).toBe(false)
    toolbar.focus()
    expect(await press(toolbar, ' ')).toBe(false)
    expect(await press(toolbar, 'ArrowRight')).toBe(false)
    expect(progress.getAttribute('aria-valuenow')).toBe('1')

    content.focus()
    expect(await press(content, 'ArrowRight')).toBe(true)
    expect(content.querySelector('h2')?.textContent).toBe('Second chapter')
    expect(progress.getAttribute('aria-valuenow')).toBe('2')
    expect(await press(content, 'ArrowLeft')).toBe(true)
    expect(progress.getAttribute('aria-valuenow')).toBe('1')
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

  it('keeps bookmark feedback inside the modal top layer', async () => {
    const { reader } = await openReader()
    const bookmark = reader.querySelector<HTMLButtonElement>('button[title="Save bookmark for this section"]')!
    const status = reader.querySelector('[role="status"]')!
    await act(async () => bookmark.click())
    expect(status.textContent).toBe('Bookmarked Section 1')
    await act(async () => bookmark.click())
    expect(status.textContent).toContain('Already bookmarked')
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
    expect(reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')?.getAttribute('aria-valuenow')).toBe('2')

    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Table of contents and bookmarks"]')?.click())
    expect(reader.querySelector('[aria-label="Table of contents and bookmarks"]')?.textContent).toContain('Saved section')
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
    await act(async () => contents.querySelector<HTMLButtonElement>('button')?.click())
    expect(reader.querySelector('[aria-label="Reading content"] h2')?.textContent).toBe('Second chapter')
    expect(reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')?.getAttribute('aria-valuenow')).toBe('2')
  })
})
