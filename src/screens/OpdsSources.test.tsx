// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPDS_CATALOGS_STORAGE_KEY, OPDS_CATALOG_RECOVERY_KEY, getOpdsCatalogs } from '../state/opdsCatalogs'
import { configuredOpdsCatalogs, OpdsSources } from './OpdsSources'
import { ProfileProvider } from '../state/profiles'

const { fetchFeedXml } = vi.hoisted(() => ({ fetchFeedXml: vi.fn() }))
vi.mock('../lib/native', async (actual) => ({ ...await actual<typeof import('../lib/native')>(), inNativeShell: () => true, fetchFeedXml }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><id>books</id><title>Owned shelf</title></feed>'
const address = 'https://owned-opds.test/feed?opaque=private-qa-token'

describe('shared OPDS source authority', () => {
  let host: HTMLElement
  let root: Root
  let revision = 0
  const scrollToSource = () => render()
  const render = (canManage = true) => root.render(
    <MemoryRouter><ProfileProvider>
      <OpdsSources key={revision} focused canManage={canManage}
        catalogues={canManage ? configuredOpdsCatalogs(getOpdsCatalogs()) : []} onChanged={scrollToSource} />
    </ProfileProvider></MemoryRouter>,
  )
  beforeEach(async () => {
    revision = 0
    localStorage.clear()
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Owner',avatarColor:'#e32643',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    fetchFeedXml.mockReset().mockResolvedValue(atom)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { render() })
  })
  afterEach(async () => {
    await act(async () => { root.unmount() })
    host.remove()
    localStorage.clear()
  })

  async function addressInput(value: string) {
    const input = host.querySelector<HTMLInputElement>('input[required]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
      input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  }
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === label)
  const saved = () => configuredOpdsCatalogs(getOpdsCatalogs())

  it('admits only a public address, validates via the guarded owner and keeps the raw address out of navigation', async () => {
    await addressInput('not a valid catalogue')
    await addressInput('https://user:secret@owned-opds.test/feed')
    expect(fetchFeedXml).not.toHaveBeenCalled()
    expect(host.textContent).toContain('without sign-in details')
    await addressInput(address)
    expect(fetchFeedXml).toHaveBeenCalledExactlyOnceWith(address, expect.stringContaining('application/opds+json'))
    expect(saved()).toHaveLength(1)
    expect(saved()[0]?.lastValidatedAt).toBeGreaterThan(0)
    const link = host.querySelector<HTMLAnchorElement>('a[aria-label="Browse Owned shelf"]')!
    expect(link.getAttribute('href')).toBe('/books?catalogue='+saved()[0]!.id)
    expect(host.innerHTML).not.toContain('private-qa-token')
    await addressInput(address+'#book')
    expect(fetchFeedXml).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('already exists')
  })

  it('only removes a confirmed custom entry and leaves books, progress and built-in catalogues unchanged', async () => {
    await addressInput(address)
    const bookKey = 'kinora.bookshelf.v1.default', progressKey = 'kinora.reading_progress.v1'
    localStorage.setItem(bookKey, '[{"existing":"owned book"}]')
    localStorage.setItem(progressKey, '{"owned":{"chapterIndex":5}}')
    await act(async () => { button('Remove')!.click() })
    expect(host.textContent).toContain('Downloaded books and reading progress are kept.')
    expect(saved()).toHaveLength(1)
    await act(async () => { button('Remove catalogue')!.click() })
    expect(saved()).toEqual([])
    expect(getOpdsCatalogs().filter(item => item.isDefault)).toHaveLength(2)
    expect(localStorage.getItem(bookKey)).toBe('[{"existing":"owned book"}]')
    expect(localStorage.getItem(progressKey)).toBe('{"owned":{"chapterIndex":5}}')
  })

  it('exposes unavailable source index and restores only explicit defaults after preserving exact corrupt bytes',async()=>{
    const raw='{"corrupt":true}'
    localStorage.setItem(OPDS_CATALOGS_STORAGE_KEY,raw)
    await act(async()=>render())
    expect(host.textContent).toContain('No saved catalogue count or default restoration is assumed')
    expect(button('Connect catalogue')).toBeUndefined()
    expect(fetchFeedXml).not.toHaveBeenCalled()
    expect(localStorage.getItem(OPDS_CATALOGS_STORAGE_KEY)).toBe(raw)
    await act(async()=>button('Recover default catalogues')!.click())
    expect(host.textContent).toContain('The exact previous unreadable settings will be kept locally')
    await act(async()=>button('Restore defaults and retain previous settings')!.click())
    expect(localStorage.getItem(OPDS_CATALOG_RECOVERY_KEY)).toBe(raw)
    expect(getOpdsCatalogs().filter(item=>item.isDefault)).toHaveLength(2)
    expect(host.textContent).toContain('Previous unreadable settings were retained locally')
  })
  it('does not save a typed refusal or an interrupted source check after the view owner changes', async () => {
    fetchFeedXml.mockRejectedValueOnce({ code: 'http-status', message: 'Owned host answered with HTTP 403 instead of a feed document.' })
    await addressInput(address)
    expect(host.textContent).toContain('requires permission')
    expect(localStorage.getItem(OPDS_CATALOGS_STORAGE_KEY)).toBeNull()
    let complete!: (xml: string) => void
    fetchFeedXml.mockReturnValueOnce(new Promise<string>(resolve => { complete = resolve }))
    await addressInput(address)
    await act(async () => { revision++; render(false) })
    await act(async () => { complete(atom) })
    expect(localStorage.getItem(OPDS_CATALOGS_STORAGE_KEY)).toBeNull()
    expect(button('Connect catalogue')).toBeUndefined()
  })
})
