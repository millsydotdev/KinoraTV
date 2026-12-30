// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BookReaderModal } from './BookReaderModal'
import { readFileSync } from 'node:fs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const book = {
  id: 'epub:v2:' + 'b'.repeat(64),
  title: 'Viewport acceptance book',
  author: 'Fixture author',
  format: 'epub' as const,
  chapters: [
    { title: 'One', content: ['One body.'] },
    { title: 'Two', content: ['Two body.'] },
    { title: 'Three', content: ['Three body.'] },
  ],
}

const readerCss = readFileSync('src/components/BookReaderModal.css', 'utf8')

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
  window.dispatchEvent(new Event('resize'))
}

async function syntheticTouchActivation(button: HTMLButtonElement) {
  // DOM-only approximation of the pointer/click sequence. It is not trusted
  // input and does not certify a physical touchscreen or browser compositor.
  for (const type of ['pointerdown', 'pointerup']) {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'pointerType', { value: 'touch' })
    await act(async () => { button.dispatchEvent(event) })
  }
  await act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
  })
}

describe('Book Reader touch and narrow viewport mounted checks', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    localStorage.clear()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(
      <BookReaderModal isOpen onClose={() => {}} title={book.title} initialBook={book} />,
    ))
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    setViewport(1024, 768)
  })

  it.each([
    { name: 'narrow portrait', width: 375, height: 812 },
    { name: 'short narrow landscape', width: 740, height: 360 },
  ])('keeps synthetic touch navigation, exact progress, and reading focus through %s and rotation', async viewport => {
    setViewport(viewport.width, viewport.height)
    const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Viewport acceptance book"]')!
    const content = reader.querySelector<HTMLElement>('[role="region"][aria-label="Reading content"]')!
    const progress = reader.querySelector<HTMLElement>('[role="progressbar"][aria-label="Reading progress"]')!
    const next = reader.querySelector<HTMLButtonElement>('button[aria-label="Next section"]')!
    const previous = reader.querySelector<HTMLButtonElement>('button[aria-label="Previous section"]')!

    expect(reader.open).toBe(true)
    expect(content.tabIndex).toBe(0)
    expect(progress.getAttribute('aria-valuemin')).toBe('0')
    expect(progress.getAttribute('aria-valuemax')).toBe('100')
    expect(progress.getAttribute('aria-valuenow')).toBe('33')
    expect(previous.disabled).toBe(true)
    expect(next.disabled).toBe(false)

    await syntheticTouchActivation(next)
    expect(reader.querySelector('.book-reader-chapter-title')?.textContent).toBe('Two')
    expect(progress.getAttribute('aria-valuenow')).toBe('67')
    expect(previous.disabled).toBe(false)
    const checkpoint = () => JSON.parse(localStorage.getItem('kinora.reading_progress.v1') ?? '{}')[book.id]
    expect(checkpoint()).toMatchObject({ chapterIndex: 1, totalChapters: 3, percent: 67 })

    content.focus()
    const keyboard = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    await act(async () => { content.dispatchEvent(keyboard) })
    expect(keyboard.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(content)
    expect(reader.querySelector('.book-reader-chapter-title')?.textContent).toBe('Three')
    expect(progress.getAttribute('aria-valuenow')).toBe('100')
    expect(next.disabled).toBe(true)
    expect(checkpoint()).toMatchObject({ chapterIndex: 2, totalChapters: 3, percent: 100 })

    setViewport(viewport.width === 375 ? 740 : 375, viewport.width === 375 ? 360 : 812)
    expect(reader.open).toBe(true)
    expect(reader.querySelector('[aria-label="Reading content"]')).toBe(content)
    expect(document.activeElement).toBe(content)
    expect(reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')?.getAttribute('aria-valuenow')).toBe('100')
    expect(checkpoint()).toMatchObject({ chapterIndex: 2, totalChapters: 3, percent: 100 })
  })

  it('keeps coarse-pointer targets and short-landscape controls in the Reader stylesheet contract', () => {
    expect(readerCss).toContain('@media (pointer: coarse)')
    expect(readerCss).toMatch(/\.book-reader-tool-btn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s)
    expect(readerCss).toContain('@media (max-width: 680px)')
    expect(readerCss).toContain('@media (orientation: landscape) and (max-height: 480px)')
    expect(readerCss).toContain('@media (orientation: landscape) and (max-height: 480px) and (max-width: 740px)')
    expect(readerCss).toMatch(/\.book-reader-header \.book-reader-tool-btn > span\s*\{[^}]*clip-path:\s*inset\(50%\);/s)

    const reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Viewport acceptance book"]')!
    expect(reader.querySelector('[role="region"][aria-label="Reading content"]')).toBeTruthy()
    expect(reader.querySelector('button[aria-label="Previous section"]')).toBeTruthy()
    expect(reader.querySelector('button[aria-label="Next section"]')).toBeTruthy()
    expect(reader.querySelector('[role="progressbar"][aria-label="Reading progress"]')).toBeTruthy()
  })
})
