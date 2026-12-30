// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider } from '../state/store'
import { saveFeedAudiobooks, type FeedAudiobook } from '../lib/audiobookFeed'
import { Search } from './Search'
import { useFeedAudiobookReceipt } from '../state/useFeedAudiobookReceipt'

vi.mock('../state/localMedia', () => ({ useLocalMedia: () => ({ catalogue: { movies: [], series: [], music: [], totalMediaBytes: 0 } }) }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const shelfKey = (profile = 'default') => `kinora.feed_audiobooks.v1.${profile}`
const cover = 'https://audiobook-fixture.invalid/edition-cover.png'
const book: FeedAudiobook = {
  id: 'ab-' + 'a'.repeat(64),
  feedUrl: 'https://audiobook-fixture.invalid/edition.rss',
  title: 'Harbour Pilot Edition',
  author: 'Fixture Author',
  narrator: 'Fixture Narrator',
  artworkUrl: cover,
  chapters: [{ id: 'ab-' + 'b'.repeat(64), title: 'Chapter One', url: 'https://audiobook-fixture.invalid/chapter.mp3' }],
}
const sibling: FeedAudiobook = { ...book, title: 'Guest Harbour Edition', artworkUrl: 'https://audiobook-fixture.invalid/guest-cover.png' }
function SwitchProfile() {
  const { switchProfileWithPin } = useProfiles()
  return <><button type="button" onClick={() => switchProfileWithPin('guest')}>Switch guest</button>
    <button type="button" onClick={() => switchProfileWithPin('default')}>Switch owner</button></>
}
function ActiveAudiobookReceiptProbe() {
  const { activeProfile } = useProfiles()
  const { receipt, current } = useFeedAudiobookReceipt(activeProfile.id)
  const title = receipt.status === 'ready' ? receipt.books[0]?.title ?? 'empty' : 'unavailable'
  return <output data-testid="active-audiobook-receipt" data-current={current()}>{title}</output>
}
const resultLinks = (host: HTMLElement) => [...host.querySelectorAll<HTMLAnchorElement>('[aria-labelledby="group-audiobooks"] a[data-result]')]
const click = async (host: HTMLElement, label: string) => {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === label)
  if (!button) throw Error(`Missing ${label}`)
  await act(async () => button.click())
}

describe('Search saved audiobook edition art and unavailable index', () => {
  afterEach(() => { localStorage.clear(); document.body.replaceChildren(); vi.restoreAllMocks() })

  it('server renders an unavailable enabled shelf when storage acquisition is denied, without reading disabled shelves',()=>{
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
    let reads=0
    function Probe({enabled}:{enabled:boolean}){
      const {receipt}=useFeedAudiobookReceipt('default',enabled)
      return <output>{receipt.status}</output>
    }
    try{
      Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){reads++;throw new Error('Storage access denied')}})
      expect(renderToStaticMarkup(<Probe enabled={false}/>)).toContain('ready')
      expect(reads).toBe(0)
      expect(renderToStaticMarkup(<Probe enabled/>)).toContain('unavailable')
      expect(reads).toBe(1)
      // A non-browser render also must not fabricate an empty received shelf.
      Object.defineProperty(globalThis,'localStorage',{configurable:true,value:undefined})
      expect(renderToStaticMarkup(<Probe enabled/>)).toContain('unavailable')
    }finally{
      if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor)
      else Reflect.deleteProperty(globalThis,'localStorage')
    }
  })

  it('renders only the saved current edition cover and uses its exact shelf route; missing art remains branded', async () => {
    const absent: FeedAudiobook = { ...book, id: 'ab-' + 'c'.repeat(64), title: 'Harbour Unillustrated Edition',
      feedUrl:'https://audiobook-fixture.invalid/unillustrated.rss',artworkUrl:undefined,
      chapters:[{id:'ab-'+'d'.repeat(64),title:'Unillustrated Chapter',url:'https://audiobook-fixture.invalid/unillustrated.mp3'}] }
    const historicalBook = { ...book, artworkUrl: '  HTTPS://AUDIOBOOK-FIXTURE.INVALID/edition-cover.png#old  ' }
    saveFeedAudiobooks(localStorage, 'default', [historicalBook, absent])
    const originalBytes = localStorage.getItem(shelfKey())
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => root.render(<MemoryRouter initialEntries={['/search?q=Harbour&type=audiobooks']}>
        <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
      </MemoryRouter>))
      const links = resultLinks(host)
      const owned = links.find(link => link.textContent?.includes(book.title))!
      const unillustrated = links.find(link => link.textContent?.includes(absent.title))!
      expect(owned.getAttribute('href')).toBe(`/audiobooks?book=${book.id}`)
      expect(owned.querySelector('img')?.getAttribute('src')).toBe(cover)
      expect(owned.querySelector('img')?.getAttribute('alt')).toBe(`Cover for ${book.title}`)
      expect(owned.querySelector('.search-feed-audiobook-cover')).not.toBeNull()
      expect(unillustrated.querySelector('img')).toBeNull()
      expect(unillustrated.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Artwork unavailable')
      expect(book.chapters).toHaveLength(1)
      expect(host.textContent).not.toContain(book.chapters[0]!.url)
      expect(localStorage.getItem(shelfKey())).toBe(originalBytes)
    } finally { await act(async () => root.unmount()) }
  })

  it('reports unreadable shelf as incomplete, preserves another queued audiobook and retries without touching either shelf', async () => {
    localStorage.setItem(shelfKey(), '{ corrupt owner shelf')
    saveFeedAudiobooks(localStorage, 'guest', [sibling])
    const originalGuest = localStorage.getItem(shelfKey('guest'))
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([{ id: 'queued-harbour', name: 'Harbour Queue Recording',
      provider: 'Fixture audio', streamUrl: 'https://audiobook-fixture.invalid/queued.mp3', mediaType: 'audiobook' }]))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => root.render(<MemoryRouter initialEntries={['/search?q=Harbour&type=audiobooks']}>
        <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
      </MemoryRouter>))
      expect(host.querySelector('.search-audiobook-index-notice')?.textContent).toContain('Search results may be incomplete')
      expect(resultLinks(host).map(link => link.textContent).join(' ')).toContain('Harbour Queue Recording')
      expect(host.querySelector('.search-results-banner')?.textContent).toContain('1 available result')
      const partialChips = [...host.querySelectorAll<HTMLButtonElement>('.search-filters .chip[aria-describedby="search-audiobook-index-status"]')]
      expect(partialChips.map(chip => chip.textContent)).toEqual(['All 1 available', 'Audiobooks 1 available'])
      await click(host, 'Retry saved audiobooks')
      expect(host.querySelector('.search-audiobook-index-notice')).not.toBeNull()
      expect(localStorage.getItem(shelfKey())).toBe('{ corrupt owner shelf')
      expect(localStorage.getItem(shelfKey('guest'))).toBe(originalGuest)
      saveFeedAudiobooks(localStorage, 'default', [book])
      const recoveredOwner = localStorage.getItem(shelfKey())
      await click(host, 'Retry saved audiobooks')
      expect(host.querySelector('.search-audiobook-index-notice')).toBeNull()
      expect(resultLinks(host).map(link => link.textContent).join(' ')).toContain(book.title)
      expect(resultLinks(host).map(link => link.textContent).join(' ')).not.toContain(sibling.title)
      expect(localStorage.getItem(shelfKey())).toBe(recoveredOwner)
      expect(localStorage.getItem(shelfKey('guest'))).toBe(originalGuest)
      expect(document.activeElement).toBe(host.querySelector('.search-input'))
    } finally { await act(async () => root.unmount()) }
  })

  it('does not say Nothing found for an unchecked shelf, but confirms empty after a successful retry', async () => {
    localStorage.setItem(shelfKey(), '{ unreadable')
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => root.render(<MemoryRouter initialEntries={['/search?q=UniqueUnmatchedFeedBook&type=audiobooks']}>
        <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
      </MemoryRouter>))
      expect(host.querySelector('.search-audiobook-index-notice')).not.toBeNull()
      expect(host.textContent).not.toContain('Nothing found')
      const partialChips = [...host.querySelectorAll<HTMLButtonElement>('.search-filters .chip[aria-describedby="search-audiobook-index-status"]')]
      expect(partialChips.map(chip => chip.textContent)).toEqual(['All 0 available', 'Audiobooks 0 available'])
      saveFeedAudiobooks(localStorage, 'default', [])
      await click(host, 'Retry saved audiobooks')
      expect(host.querySelector('.search-audiobook-index-notice')).toBeNull()
      expect(host.textContent).toContain('Nothing found')
      expect(host.querySelector('.search-filters [aria-describedby="search-audiobook-index-status"]')).toBeNull()
      expect([...host.querySelectorAll('.search-filters .chip')].map(chip => chip.textContent)).toContain('Audiobooks 0')
    } finally { await act(async () => root.unmount()) }
  })

  it('does not retain a stale healthy shelf on an unchanged query rerender; Kids and guide scope do not read it', async () => {
    const healthy = JSON.stringify([book])
    localStorage.setItem(shelfKey(), healthy)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const render = () => root.render(<MemoryRouter initialEntries={['/search?q=Harbour']}>
      <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
    </MemoryRouter>)
    try {
      await act(async () => render())
      expect(resultLinks(host)[0]?.textContent).toContain(book.title)
      localStorage.setItem(shelfKey(), '{ changed while mounted')
      await act(async () => render())
      expect(host.querySelector('.search-audiobook-index-notice')).not.toBeNull()
      const read = vi.spyOn(localStorage, 'getItem')
      await click(host, 'Live Guide Only')
      expect(host.querySelector('.search-audiobook-index-notice')).toBeNull()
      expect(read.mock.calls.some(([key]) => key === shelfKey())).toBe(false)
      expect(localStorage.getItem(shelfKey())).toBe('{ changed while mounted')
    } finally { await act(async () => root.unmount()) }
    // A Kids profile must never read a saved public-feed shelf, even if corrupt.
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Kids', avatarColor: '#335577', avatarIcon: 'user', isKids: true, createdAt: 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    const kidsHost = document.body.appendChild(document.createElement('div'))
    const kidsRoot = createRoot(kidsHost)
    vi.restoreAllMocks()
    const read = vi.spyOn(localStorage, 'getItem')
    try {
      await act(async () => kidsRoot.render(<MemoryRouter initialEntries={['/search?q=Harbour&type=audiobooks']}>
        <ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider></ProfileProvider>
      </MemoryRouter>))
      expect(kidsHost.querySelector('.search-audiobook-index-notice')).toBeNull()
      expect(read.mock.calls.some(([key]) => key === shelfKey())).toBe(false)
      expect(resultLinks(kidsHost)).toEqual([])
    } finally { await act(async () => kidsRoot.unmount()) }
  })

  it('switches same-edition identity to the current profile cover and does not carry owner read failure into a healthy guest', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#335577', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#557733', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem(shelfKey(), '{ unavailable owner')
    saveFeedAudiobooks(localStorage, 'guest', [sibling])
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    try {
      await act(async () => root.render(<MemoryRouter initialEntries={['/search?q=Harbour&type=audiobooks']}>
        <ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><SwitchProfile /><Search /></StoreProvider></ToastProvider></ProfileProvider>
      </MemoryRouter>))
      expect(host.querySelector('.search-audiobook-index-notice')).not.toBeNull()
      await click(host, 'Switch guest')
      expect(host.querySelector('.search-audiobook-index-notice')).toBeNull()
      expect(resultLinks(host)[0]?.querySelector('img')?.getAttribute('src')).toBe(sibling.artworkUrl)
      saveFeedAudiobooks(localStorage, 'default', [book])
      await click(host, 'Switch owner')
      expect(resultLinks(host)[0]?.querySelector('img')?.getAttribute('src')).toBe(cover)
      expect(resultLinks(host)[0]?.textContent).not.toContain(sibling.title)
      expect(host.querySelector('.search-audiobook-index-notice')).toBeNull()
    } finally { await act(async () => root.unmount()) }
  })

  it('reads the active profile shelf through the real receipt hook and ignores retired-owner storage events', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#335577', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#557733', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    saveFeedAudiobooks(localStorage, 'default', [book])
    saveFeedAudiobooks(localStorage, 'guest', [sibling])
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const render = () => root.render(<ProfileProvider><SwitchProfile /><ActiveAudiobookReceiptProbe /></ProfileProvider>)
    const probe = () => host.querySelector<HTMLOutputElement>('[data-testid="active-audiobook-receipt"]')!
    try {
      await act(async () => render())
      expect(probe().textContent).toBe(book.title)
      expect(probe().dataset.current).toBe('true')
      const initialRender = probe().outerHTML

      await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: shelfKey('guest'), newValue: localStorage.getItem(shelfKey('guest')) })))
      expect(probe().outerHTML).toBe(initialRender)

      await click(host, 'Switch guest')
      expect(probe().textContent).toBe(sibling.title)
      expect(probe().dataset.current).toBe('true')
      const guestRender = probe().outerHTML
      await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: shelfKey(), newValue: '{ retired owner bytes' })))
      expect(probe().outerHTML).toBe(guestRender)
      expect(probe().textContent).toBe(sibling.title)

      // A receipt is only current while the exact raw bytes read for this owner remain authoritative.
      localStorage.setItem(shelfKey('guest'), '{ malformed guest shelf')
      await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: shelfKey('guest'), newValue: '{ malformed guest shelf' })))
      expect(probe().textContent).toBe('unavailable')
      expect(probe().dataset.current).toBe('false')
    } finally { await act(async () => root.unmount()) }
  })
})
