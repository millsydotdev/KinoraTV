// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BookReaderModal } from './BookReaderModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function ReaderHarness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open reader</button>
      <BookReaderModal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Appearance journey"
        chapters={[{ title: 'Chapter one', content: ['A local chapter used for appearance preference persistence.'] }]}
      />
    </>
  )
}

describe('reader appearance preferences across UI and persistence', () => {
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

  it('saves theme and font-size changes made in the reader and restores them when reopened', async () => {
    await act(async () => container.querySelector('button')!.click())
    let reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Appearance journey"]')!
    await act(async () => reader.querySelector<HTMLButtonElement>('button[title="Typography and appearance settings"]')!.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('button[aria-label="sepia theme"]')!.click())
    await act(async () => reader.querySelector<HTMLButtonElement>('.book-setting-group:nth-child(3) button:last-of-type')!.click())

    expect(reader.classList.contains('theme-sepia')).toBe(true)
    expect(reader.querySelector('article')?.getAttribute('style')).toContain('font-size: 20px')
    expect(JSON.parse(localStorage.getItem('kinora.reader_prefs.v1.default') ?? '{}')).toMatchObject({ theme: 'sepia', fontSize: 20 })

    await act(async () => reader.querySelector<HTMLButtonElement>('button[aria-label="Close reader"]')!.click())
    await act(async () => container.querySelector('button')!.click())
    reader = container.querySelector<HTMLDialogElement>('dialog[aria-label="Reading: Appearance journey"]')!
    expect(reader.classList.contains('theme-sepia')).toBe(true)
    expect(reader.querySelector('article')?.getAttribute('style')).toContain('font-size: 20px')
  })
})
