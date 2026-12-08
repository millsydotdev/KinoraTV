// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { getBookshelfStorageKey } from '../state/bookshelf'
import { StoreProvider } from '../state/store'
import { Search } from './Search'

vi.mock('../state/localMedia', () => ({ useLocalMedia: () => ({ catalogue: { movies: [], series: [], totalMediaBytes: 0 } }) }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Search Bookshelf items', () => {
  let root: Root | null = null

  afterEach(async () => {
    if (root) await act(async () => root!.unmount())
    root = null
    document.body.replaceChildren()
    localStorage.clear()
  })

  it('finds saved book titles and authors with a direct Bookshelf open route', async () => {
    localStorage.setItem(getBookshelfStorageKey('default'), JSON.stringify([{
      id: 'book-42', title: 'A Saved Book', author: 'A. Reader', format: 'epub',
      addedAt: '2026-12-01T00:00:00.000Z', lastOpenedAt: '2026-12-07T00:00:00.000Z', hasCachedFile: true,
    }]))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=A.+Reader']}>
        <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    const result = document.querySelector<HTMLAnchorElement>('.result-group[aria-labelledby="group-books"] a[data-result]')
    expect(result?.textContent).toContain('A Saved Book')
    expect(result?.textContent).toContain('A. Reader')
    expect(result?.getAttribute('href')).toContain('/books?open=book-42')
  })
})
