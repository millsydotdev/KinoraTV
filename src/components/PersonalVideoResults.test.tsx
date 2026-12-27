// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaServerConfig, MediaServerItem } from '../lib/mediaServer'
import { StoreProvider, useStore } from '../state/store'
import { PlaybackProvider } from '../state/playbackContext'
import { ToastProvider } from './Toast'
import { PersonalServerCatalogue } from './PersonalServerCatalogue'
import { pickPersonalVideoResults } from './PersonalVideoResults'

const fixtures = vi.hoisted(() => ({
  servers: [] as MediaServerConfig[], items: [] as MediaServerItem[],
}))
vi.mock('../state/mediaServers', () => ({ useMediaServers: () => ({ ...fixtures, isLoading: false }) }))
// The unrelated shell header is not the consumer under test. Real catalogue,
// selector, preference and PosterCard stay mounted, including accessible text.
vi.mock('./PageHeader', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const plex: MediaServerConfig = { id:'a',serverType:'plex',name:'Owned Plex',url:'https://private-host.invalid',authToken:'PRIVATE-AUTH' }
const jellyfin: MediaServerConfig = { id:'b',serverType:'jellyfin',name:'Owned Jellyfin',url:'https://another-private.invalid',authToken:'PRIVATE-B' }
function item(id: string, title: string, extra: Partial<MediaServerItem> = {}): MediaServerItem {
  return { id, title, serverId:'a',serverType:'plex',libraryId:'owned-library',kind:'movie',year:2024,
    streamUrl:'https://private-host.invalid/stream?token=PRIVATE-STREAM', ...extra }
}
const sources = [
  item('one','Same title',{sourceClassification:{sourceField:'contentRating',value:'MPA: PG-13'}}),
  item('one','Same title',{serverId:'b',serverType:'jellyfin',sourceClassification:{sourceField:'OfficialRating',value:'BBFC: 15'}}),
  item('two','Unknown authority',{sourceClassification:{sourceField:'contentRating',value:'Mystery: R'}}),
  item('three','Community score only',{rating:'PG-13'}),
  item('four','Series classification',{serverId:'b',serverType:'jellyfin',kind:'series',sourceClassification:{sourceField:'OfficialRating',value:'US TV Parental Guidelines: TV-14'}}),
  item('five','Unconfigured source',{serverId:'retired',sourceClassification:{sourceField:'contentRating',value:'MPA: R'}}),
  item('six','Wrong adapter identity',{serverType:'emby',sourceClassification:{sourceField:'OfficialRating',value:'MPA: R'}}),
]

function groups(kind:'movie'|'series',showMediaRatings:boolean){
  return pickPersonalVideoResults({kind,local:[],items:sources,servers:[plex,jellyfin],query:'',sort:'title',isKidsMode:false,watched:[],hideWatched:false,showMediaRatings})
}
function PreferenceControl(){
  const {prefs,setPref}=useStore()
  return <button type="button" onClick={()=>setPref('showMediaRatings',!prefs.showMediaRatings)}>Toggle ratings</button>
}

describe('personal server source classification captions',()=>{
  let host:HTMLDivElement
  let root:Root
  beforeEach(()=>{
    localStorage.clear()
    fixtures.servers=[plex,jellyfin];fixtures.items=sources
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
    // Never obtain real provider media or metadata from a test.
    vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('External fetch not admitted in fixture')}))
  })
  afterEach(async()=>{
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals()
  })

  it('labels only recognized source classification, keeps distinct owner titles and never promotes community score',()=>{
    const rows=groups('movie',true).flatMap(group=>group.rows)
    expect(rows.find(row=>row.ref.includes('a:one'))?.line).toBe('2024 · Owned Plex · PLEX · Source US MPA rating: PG-13')
    expect(rows.find(row=>row.ref.includes('b:one'))?.line).toBe('2024 · Owned Jellyfin · JELLYFIN')
    expect(rows.find(row=>row.title==='Unknown authority')?.line).toBe('2024 · Owned Plex · PLEX')
    expect(rows.find(row=>row.title==='Community score only')?.line).toBe('2024 · Owned Plex · PLEX')
    expect(rows.some(row=>row.title==='Unconfigured source'||row.title==='Wrong adapter identity')).toBe(false)
    expect(groups('series',true).flatMap(group=>group.rows)[0]?.line).toBe('2024 · Owned Jellyfin · JELLYFIN · Source US TV rating: TV-14')
    expect(JSON.stringify(rows)).not.toMatch(/PRIVATE-AUTH|PRIVATE-STREAM|private-host|PRIVATE-B/)
    expect(groups('movie',false).flatMap(group=>group.rows).every(row=>!row.line.includes('rating:'))).toBe(true)
  })

  it.each(['movie','series'] as const)('updates the real %s card caption and accessible label when ratings are hidden and shown again',async kind=>{
    await act(async()=>root.render(<MemoryRouter><StoreProvider initialDemo={false}><PlaybackProvider><ToastProvider>
      <PreferenceControl/><PersonalServerCatalogue kind={kind} owner={kind==='movie'?'a':'b'}/>
    </ToastProvider></PlaybackProvider></StoreProvider></MemoryRouter>))
    const title=kind==='movie'?'Same title':'Series classification'
    const label=kind==='movie'?'Source US MPA rating: PG-13':'Source US TV rating: TV-14'
    const owner=kind==='movie'?'Owned Plex · PLEX':'Owned Jellyfin · JELLYFIN'
    const card=()=>[...host.querySelectorAll<HTMLAnchorElement>('a.card-poster')].find(a=>a.getAttribute('aria-label')?.startsWith(title+','))
    expect(card()?.getAttribute('aria-label')).toContain(owner+' · '+label)
    expect(card()?.querySelector('.card-caption span')?.textContent).toContain(owner+' · '+label)
    expect(card()?.querySelector('.card-caption span')?.getAttribute('title')).toContain(label)
    const toggle=()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Toggle ratings')!
    await act(async()=>toggle().click())
    expect(card()?.getAttribute('aria-label')).toContain(owner)
    expect(card()?.getAttribute('aria-label')).not.toContain(label)
    expect(card()?.querySelector('.card-caption span')?.textContent).not.toContain(label)
    await act(async()=>toggle().click())
    expect(card()?.getAttribute('aria-label')).toContain(label)
    expect(card()?.querySelector('.card-caption span')?.textContent).toContain(label)
    expect(host.innerHTML).not.toMatch(/PRIVATE-AUTH|PRIVATE-STREAM|private-host|PRIVATE-B/)
  })
})
