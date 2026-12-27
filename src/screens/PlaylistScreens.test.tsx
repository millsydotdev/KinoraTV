// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import type { PlaylistChannel, PlaylistReport } from '../lib/native'
import { addressLabel, createSource, removeSource, type PlaylistSource } from '../state/playlists'
import { restoreGuide } from '../state/guides'
import { StoreProvider } from '../state/store'
import { renderMountedCatalogue } from '../state/mountedCatalogue.fixture'
import { Home } from './Home'
import { LiveTV, ProgrammePanel } from './LiveTV'
import type { Programme } from '../data/types'
import { Player } from './Player'
import { Search } from './Search'
import { Settings } from './Settings'
import { AddSource, Sources } from './Sources'

// Real screens rendered to HTML with the store seeded, so these cover what users see on each screen.
// The real local-channel catalogue requires a mounted, committed profile owner;
// static tests below retain server-render coverage for other screen paths.

// LiveTV reads the viewport width while rendering; no DOM here, so answer "wide window".
beforeAll(() => vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }))
afterAll(() => vi.unstubAllGlobals())

const SECRET_STREAM = 'http://alice:pw1@provider.example:8080/live/alice/hunter2/1.ts?token=SECRET123'
const SECRETS = ['alice', 'pw1', 'hunter2', 'SECRET123', 'provider.example', 'img.example', 'LOGOSIG', '/live/']

const entry = (key: string, name: string, group: string | null): PlaylistChannel => ({
  key, tvgId: null, name, group, logo: 'https://img.example/l.png?sig=LOGOSIG', language: null, country: null, chno: null,
  streamUrl: SECRET_STREAM, streamDisplay: 'http://provider.example:8080/…',
})
const report = (channels: PlaylistChannel[]): PlaylistReport => ({ channels, skipped: 0, duplicates: 0, warnings: [], host: 'playlists.example' })
const lineup = createSource('pl-a', { name: 'My lineup', origin: 'url', url: 'https://playlists.example/get.php?password=hunter2', label: addressLabel('https://playlists.example/get.php?password=hunter2') }, report([
  entry('tvg:toons.uk', 'Toon Time', 'Animation;Comedy'),
  entry('tvg:laughs:uk/hd#2', 'Laugh Line', ' comedy '),
  entry('name:00ff00ff00ff00ff', 'Mystery Feed', null),
]), Date.now())
const [toons, laughs, mystery] = lineup.channels as [PlaylistSource['channels'][number], PlaylistSource['channels'][number], PlaylistSource['channels'][number]]

function render(path: string, element: ReactNode, playlists: PlaylistSource[] = [lineup], route = '*', demo = playlists.length === 0) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <StoreProvider initialPlaylists={playlists} initialDemo={demo}>
        <ToastProvider><Routes><Route path={route} element={element} /></Routes></ToastProvider>
      </StoreProvider>
    </MemoryRouter>,
  )
}
const parseHtml = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const text = (html: string) => parseHtml(html).body.textContent?.replace(/\s+/g, ' ') ?? ''
const chips = (html: string) => [...parseHtml(html).querySelectorAll('button.chip')].map((button) => button.textContent?.trim() ?? '')
const hrefs = (html: string) => [...parseHtml(html).querySelectorAll('a[href]')].map((link) => link.getAttribute('href') ?? '')

describe('Live TV catalogue', () => {

  it('does not borrow a rating from a same-title demo film, and respects the guide-source authority',()=>{
    const now=Date.now()
    const programme:Programme={id:'independent-programme',channelId:toons.id,title:'Harbour Lights',category:'Fixture',episode:null,desc:'Different scheduled work',start:now-1000,stop:now+60_000}
    const renderRating=(p:Programme)=>parseHtml(render('/live',<ProgrammePanel programme={p} channel={toons} now={now} hasActiveStreamSession={false} isSelection onTune={()=>{}} onClear={()=>{}} onSelect={()=>{}}/>))
    expect(renderRating(programme).querySelector('.age-rating-badge')).toBeNull()
    expect(renderRating({ ...programme, rating: 'PG-13', ratingSystem: 'MPAA' }).querySelector('.age-rating-badge')?.textContent)
      .toBe('Source US MPA rating: PG-13')
    expect(renderRating({ ...programme, rating: 'TV-14', ratingSystem: 'TV Parental Guidelines' }).querySelector('.age-rating-badge')?.textContent)
      .toBe('Source US TV rating: TV-14')
    expect(renderRating({ ...programme, rating: 'TV-14', ratingSystem: 'MPAA' }).querySelector('.age-rating-badge')).toBeNull()
    expect(renderRating({ ...programme, rating: '15', ratingSystem: 'unknown' }).querySelector('.age-rating-badge')).toBeNull()
    expect(renderRating({...programme,rating:'15',ratingSystem:'BBFC'}).querySelector('.age-rating-badge')).toBeNull()
    expect(renderRating({...programme,rating:'15',ratingSystem:null}).querySelector('.age-rating-badge')?.textContent).toBe('Source rating (territory/authority not reported): 15')
    const prefsKey = 'kinora.prefs.v2'
    const before = localStorage.getItem(prefsKey)
    try {
      localStorage.setItem(prefsKey, JSON.stringify({ showMediaRatings: false }))
      const hidden = renderRating({...programme,rating:'15',ratingSystem:null})
      expect(hidden.querySelector('.age-rating-badge')).toBeNull()
      expect(hidden.body.textContent).toContain(programme.title)
      localStorage.setItem(prefsKey, JSON.stringify({ showMediaRatings: true }))
      expect(renderRating({...programme,rating:'15',ratingSystem:null}).querySelector('.age-rating-badge')?.textContent).toBe('Source rating (territory/authority not reported): 15')
    } finally {
      if (before === null) localStorage.removeItem(prefsKey)
      else localStorage.setItem(prefsKey, before)
    }
  })

  it('shows later recognized source ratings without inventing withheld ratings or bypassing preferences',()=>{
    const now=Date.now()
    const programme:Programme={id:'source-programme',channelId:toons.id,title:'Real source programme',category:'Fixture',episode:null,desc:'Source schedule',start:now-1000,stop:now+60_000,rating:'15',ratingSystem:'BBFC',ratings:[
      {value:'15',system:'BBFC'},{value:'12',system:'unknown'},{value:'PG-13',system:'MPAA'},{value:'TV-14',system:'US TV Parental Guidelines'},
    ]}
    const badges=(p:Programme)=>[...parseHtml(render('/live',<ProgrammePanel programme={p} channel={toons} now={now} hasActiveStreamSession={false} isSelection onTune={()=>{}} onClear={()=>{}} onSelect={()=>{}}/>)).querySelectorAll('.age-rating-badge')].map(b=>b.textContent)
    const preferenceStorage = 'kinora.prefs.v2'
    const before = localStorage.getItem(preferenceStorage)
    try {
      localStorage.setItem(preferenceStorage,JSON.stringify({showMediaRatings:true}))
      expect(badges(programme)).toEqual(['Source US MPA rating: PG-13','Source US TV rating: TV-14'])
      expect(badges({...programme,ratings:[],rating:'PG-13',ratingSystem:'MPAA'})).toEqual([])
      localStorage.setItem(preferenceStorage,JSON.stringify({showMediaRatings:false}))
      expect(badges(programme)).toEqual([])
    } finally {
      if(before===null)localStorage.removeItem(preferenceStorage)
      else localStorage.setItem(preferenceStorage,before)
    }
  })

  it('shows the demonstration catalogue when there are no playlist sources', () => {
    const t = text(render('/live', <LiveTV />, []))
    expect(t).toContain('Northlight One')
    expect(render('/live', <LiveTV />, [])).toContain('Fictional demonstration listings')
    expect(t).not.toContain('Toon Time')
  })

  it('leaves the lineup empty when an XMLTV guide exists without its own playlist', () => {
    const guide = restoreGuide({
      id: 'gd-only', name: 'Fixture', origin: 'file', label: 'fixture.xml', url: null, playlists: [], addedAt: 1, lastSuccess: null,
    })
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/live']}>
        <StoreProvider initialDemo initialGuides={[guide]}>
          <ToastProvider><LiveTV /></ToastProvider>
        </StoreProvider>
      </MemoryRouter>,
    )
    expect(text(html)).not.toContain('Northlight One')
    expect(html).not.toContain('Fictional demonstration listings')
    expect(parseHtml(html).querySelector('.guide-row')).toBeNull()
  })

  it('labels a real lineup by its current mode even when the sample preference is still set', async () => {
    const html = await renderMountedCatalogue('/live', '*', <LiveTV />, [lineup], true, true)
    expect(text(html)).toContain('Toon Time')
    expect(html).not.toContain('Fictional demonstration listings')
    expect(text(html)).not.toContain('Northlight One')
  })

  it('shows only playlist channels while a playlist source exists', async () => {
    const html = await renderMountedCatalogue('/live', '*', <LiveTV />, [lineup], false, true)
    const t = text(html)
    for (const name of ['Toon Time', 'Laugh Line', 'Mystery Feed']) expect(t).toContain(name)
    expect(t).not.toContain('Northlight One')
    // Count the three status containers, rather than similarly named nested labels.
    expect(html.match(/class="guide-noinfo(?:\s|")/g)).toHaveLength(3)
    for (const s of SECRETS) expect(html).not.toContain(s)
  })

  it('shows nothing fictional when the last source is removed', () => {
    const t = text(render('/live', <LiveTV />, removeSource([lineup], 'pl-a'), '*', false))
    expect(t).not.toContain('Northlight One')
    expect(t).toContain('No channels yet')
    expect(t).not.toContain('Toon Time')
  })

  it('offers each category once and filters multi-category channels into each of them', async () => {
    const all = await renderMountedCatalogue('/live?view=channels', '*', <LiveTV />, [lineup])
    expect(chips(all)).toEqual(['All', 'Favourites'])
    expect(all).toContain('Open Category Drawer')
    expect(chips(await renderMountedCatalogue('/live?view=channels&group=Comedy', '*', <LiveTV />, [lineup]))).toEqual(['All', 'Favourites', 'Comedy'])
    const comedy = text(await renderMountedCatalogue('/live?view=channels&group=Comedy', '*', <LiveTV />, [lineup]))
    expect(comedy).toContain('Toon Time')
    expect(comedy).toContain('Laugh Line')
    expect(comedy).not.toContain('Mystery Feed')
    expect(comedy.split('Toon Time').length - 1).toBe(1) // listed once, not once per category
    const none = text(await renderMountedCatalogue('/live?view=channels&group=Uncategorised', '*', <LiveTV />, [lineup]))
    expect(none).toContain('Mystery Feed')
    expect(none).not.toContain('Toon Time')
  })

  it('links each channel to itself, including ids built from punctuated keys', async () => {
    const links = hrefs(await renderMountedCatalogue('/live?view=channels', '*', <LiveTV />, [lineup])).filter((h) => h.startsWith('/live?channel='))
    const ids = links.map((h) => new URLSearchParams(h.split('?')[1]).get('channel'))
    expect(ids).toEqual([toons.id, laughs.id, mystery.id])
    // Following the link selects that channel, not the first one.
    const html = await renderMountedCatalogue(`/live?channel=${laughs.id}`, '*', <LiveTV />, [lineup])
    expect(html.match(/aria-current="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-label="Watch \d+ Laugh Line" aria-current="true"/)
    expect(html).not.toContain('now watching') // chosen is not playing
  })
})

describe('player for a playlist channel', () => {
  const player = (id: string, playlists = [lineup]) => render(`/watch/${encodeURIComponent(`channel:${id}`)}`, <Player />, playlists, '/watch/:ref')

  it('starts in a loading state with nothing shown as playing and no controls before there is media', () => {
    const html = player(laughs.id)
    const t = text(html)
    expect(t).toContain('Laugh Line')
    expect(t).toContain('Loading stream…')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Play, unavailable until the stream loads"/)
    expect(html).toContain('<video class="player-video')
    for (const control of ['aria-label="Mute"', 'aria-label="Volume"', 'aria-label="Subtitles"', 'aria-label="Audio"', 'aria-label="Quality"', 'aria-label="Pause"']) expect(html).not.toContain(control)
    expect(t).not.toMatch(/\bLive\b/)
    for (const s of SECRETS) expect(html).not.toContain(s)
  })

  it('keeps the demonstration player controls for demo channels', () => {
    const html = render(`/watch/${encodeURIComponent('channel:northlight-one')}`, <Player />, [], '/watch/:ref')
    for (const control of ['aria-label="Mute"', 'aria-label="Volume"', 'aria-label="Subtitles"']) expect(html).toContain(control)
    expect(html).toContain('aria-label="Play, unavailable: no stream connected"')
  })
})

describe('other channel screens and Sources', () => {
  it('Home shows playlist channels without guide or live claims', async () => {
    const t = text(await renderMountedCatalogue('/', '*', <Home />, [lineup], false, true))
    expect(t).toContain('Toon Time')
    expect(t).toContain('No guide information')
    expect(t).toContain('Channels come from your imported playlists')
  })

  it('Search finds playlist channels by individual category', () => {
    const t = text(render('/search?q=animation', <Search />))
    expect(t).toContain('Toon Time')
    expect(t).toContain('Animation · Comedy')
    expect(t).not.toContain('Laugh Line')
  })

  it('Sources lists imported playlists apart from the sample sources, with no addresses shown', () => {
    const html = render('/sources', <Sources />)
    const t = text(html)
    expect(t).toContain('My lineup')
    expect(t).toContain('Parsed · 3 channels')
    expect(t).toContain('Streams not playback-tested')
    expect(t).not.toContain('Sample')
    expect(html).not.toContain('get.php')
    for (const s of SECRETS) expect(html).not.toContain(s)
  })

  it('Settings › Sources describes refresh and stream health with no controls for features that do not exist', () => {
    const html = render('/settings/sources', <Settings />, [], '/settings/:section')
    const t = text(html)
    expect(t).toContain('Automatic refresh schedule')
    expect(t).toContain('Monitored during playback')
    expect(html).not.toMatch(/role="switch"|aria-label="Parallel checks"/)
    expect(t).not.toMatch(/Refresh sources automatically|Default refresh interval|Drop a stream after|Streams checked at once/)
  })

  it('groups the alternative source routes into two separately named links without offering them to a publisher feed', () => {
    const html = render('/sources/add', <AddSource />)
    const nav = html.match(/<nav[^>]+aria-label="Other ways to add a source"[^>]*>(.*?)<\/nav>/)?.[1]
    expect(nav).toBeDefined()
    expect(nav?.match(/<a\b/g)).toHaveLength(2)
    expect(nav).toMatch(/href="\/sources\?section=local-folders"[^>]*>Connect a local media folder in Sources<\/a>/)
    expect(nav).toMatch(/href="\/sources\?section=opds"[^>]*>Connect an OPDS book catalogue in Sources<\/a>/)
    expect(render('/sources/add?kind=custom&sportsFeed=1', <AddSource />)).not.toContain('aria-label="Other ways to add a source"')
    expect(render('/sources/add?kind=custom&newsFeed=1', <AddSource />)).not.toContain('aria-label="Other ways to add a source"')
  })

  it('Add Source describes native-only playlist and guide import truthfully in a browser preview', () => {
    const t = text(render('/sources/add', <AddSource />))
    expect(t).toContain('Scan & Validate')
    expect(t).toContain('Import a playlist file')
    expect(t).toContain('Playlist and XMLTV guide imports require the installed Kinora app')
    expect(t).toContain('This browser preview cannot fetch, read or save these sources.')
    expect(t).not.toMatch(/Refresh every|Check before adding|Every 12 hours/)
  })
})
