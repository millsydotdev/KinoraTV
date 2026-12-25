// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import type { MediaResource } from '../data/personalLibrary'
import { usePersonalMediaLibrary, type PersonalMediaLibrary } from '../state/mediaLibrary'
import {
  isSportsPublisherFeed, loadPublisherFeed, parsePublisherFeed, publisherFeedHostname, publisherFeedUrl, SPORTS_PUBLISHER_FEED, readPublisherSourceReceipt,
} from './publisherFeeds'

const guarded = vi.hoisted(() => ({ fetchFeedXml: vi.fn() }))
vi.mock('./native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./native')>()), fetchFeedXml: guarded.fetchFeedXml,
}))

const endpoint = 'https://publisher.example/feed.xml?edition=local'
const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>Local fixture</title>' +
  '<entry><title>Match report</title><link rel="enclosure" href="/match.mp4"/>' +
  '<link rel="alternate" href="/report"/><summary>&lt;p&gt;Local recap.&lt;/p&gt;</summary></entry></feed>'
const sports: Omit<MediaResource, 'id'> = {
  name: 'Local fixture', description: 'Fixture sports publisher', category: 'sports', subcategory: 'sports-news',
  resourceType: 'rss', url: endpoint, discoveryUrl: endpoint, provider: 'Fixture', dateDiscovered: '2026-12-11',
  lastVerified: '2026-12-11', verificationStatus: 'verified', provides: 'Headlines', supportedByKinora: true,
  tags: [SPORTS_PUBLISHER_FEED, 'sports', 'personal'],
}
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('publisher-only Sports RSS/Atom', () => {
  it('uses explicit article links and does not expose URL credential or query data in the host summary', () => {
    const feed = parsePublisherFeed(atom, endpoint)
    expect(feed.articles).toEqual([{ title: 'Match report', url: 'https://publisher.example/report', summary: 'Local recap.' }])
    expect(publisherFeedHostname(endpoint + '&token=test#fragment')).toBe('publisher.example')
    expect(publisherFeedUrl('https://user:secret@publisher.example/feed')).toBeNull()
    expect(publisherFeedHostname('https://user:secret@publisher.example/feed')).toBe('')
    expect(isSportsPublisherFeed(sports)).toBe(true)
    expect(isSportsPublisherFeed({ ...sports, category: 'news' })).toBe(false)
    expect(isSportsPublisherFeed({ ...sports, playbackType: 'audio' })).toBe(false)
  })

  it('rejects a missing RSS or RDF channel without rejecting a genuinely empty feed', () => {
    const orphanItem = '<item><title>Orphaned entry</title><link>/no-channel</link></item>'
    expect(() => parsePublisherFeed('<rss>'+orphanItem+'</rss>', endpoint)).toThrow(/did not contain a channel/)
    const rdf = '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    expect(() => parsePublisherFeed(rdf+orphanItem+'</rdf:RDF>', endpoint)).toThrow(/did not contain a channel/)
    expect(parsePublisherFeed('<rss><channel><title>Valid empty RSS</title></channel></rss>', endpoint))
      .toEqual({ title: 'Valid empty RSS', articles: [] })
    expect(parsePublisherFeed(rdf+'<channel><title>Valid RDF</title></channel>'+orphanItem+'</rdf:RDF>', endpoint))
      .toEqual({ title: 'Valid RDF', articles: [{ title: 'Orphaned entry', url: 'https://publisher.example/no-channel', summary: '' }] })
    expect(parsePublisherFeed('<feed xmlns="http://www.w3.org/2005/Atom"><title>Valid empty Atom</title></feed>', endpoint))
      .toEqual({ title: 'Valid empty Atom', articles: [] })
  })

  it('uses only the current guarded native operation and discards an aborted response even if it later arrives', async () => {
    let finish!: (raw: string) => void
    guarded.fetchFeedXml.mockReset().mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve }))
    const controller = new AbortController()
    const result = loadPublisherFeed(endpoint, controller.signal)
    controller.abort()
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    finish(atom)
    await expect(loadPublisherFeed(endpoint, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(guarded.fetchFeedXml).toHaveBeenCalledExactlyOnceWith(endpoint, 'application/rss+xml, application/atom+xml, application/xml, text/xml')
    guarded.fetchFeedXml.mockResolvedValueOnce(atom)
    await expect(loadPublisherFeed(endpoint)).resolves.toMatchObject({ title: 'Local fixture' })
  })

  it('admits exactly one publisher endpoint across declared News/Sports, including disabled owners, and refuses cross-kind replacement', async()=>{
    localStorage.clear()
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
    let state!:PersonalMediaLibrary
    function Test(){state=usePersonalMediaLibrary();return null}
    const news:Omit<MediaResource,'id'>={...sports,name:'News owner',category:'news',subcategory:'General',tags:['news-feed','news','personal']}
    try{
      await act(async()=>root.render(<Test/>))
      await act(async()=>{
        expect(state.savePublisherFeed(news)).toBe('saved')
        expect(state.savePublisherFeed({...sports,url:endpoint+'#same'})).toBe('exists')
      })
      const newsId=state.mySources[0]!.resourceId
      expect(readPublisherSourceReceipt('default')).toEqual({status:'ready',sources:[{id:newsId,name:'News owner',url:endpoint,category:'news',enabled:true}]})
      await act(async()=>state.toggleSourceEnabled(newsId))
      expect(state.savePublisherFeed(sports)).toBe('exists')
      const different='https://publisher.example/other.xml'
      await act(async()=>{expect(state.savePublisherFeed({...sports,url:different})).toBe('saved')})
      const sportId=state.mySources.find(x=>x.resource.category==='sports')!.resourceId
      expect(state.updateSourceConfig(sportId,{url:endpoint})).toBe(false)
      expect(state.updateSourceConfig(newsId,{url:different})).toBe(false)
      expect(readPublisherSourceReceipt('default').sources.map(x=>x.url)).toEqual([endpoint,different])
      const key='kinora.personalMediaLibrary.v1'
      const raw=localStorage.getItem(key)!
      localStorage.setItem(key,'{malformed')
      expect(readPublisherSourceReceipt('default').status).toBe('unavailable')
      expect(state.savePublisherFeed({...sports,url:'https://publisher.example/fresh.xml'})).toBe('failed')
      expect(localStorage.getItem(key)).toBe('{malformed')
      localStorage.setItem(key,raw)
    }finally{await act(async()=>root.unmount());host.remove();localStorage.clear()}
  })

  it('saves exactly one current-profile source, checking storage and allowing normal disable/removal', async () => {
    const nativeWrite = localStorage.setItem.bind(localStorage)
    const fail = (writer: typeof localStorage.setItem) => Object.defineProperty(localStorage, 'setItem', { value: writer, configurable: true })
    const key = 'kinora.personalMediaLibrary.v1'
    localStorage.clear()
    let state!: PersonalMediaLibrary
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    function Test({ profile }: { profile: string }) { state = usePersonalMediaLibrary(profile); return null }
    const render = (profile = 'default') => act(async () => root.render(<Test profile={profile} />))
    try {
      await render()
      const firstProfile = state.saveSportsPublisherFeed
      await act(async () => {
        expect(state.saveSportsPublisherFeed(sports)).toBe('saved')
        // Same task, before React publishes; fragment trimming also makes this the same connection.
        expect(state.saveSportsPublisherFeed({ ...sports, url: endpoint + '#other' })).toBe('exists')
      })
      expect(state.mySources).toHaveLength(1)
      const id = state.mySources[0]!.resourceId
      await act(async () => state.toggleSourceEnabled(id))
      expect(state.mySources[0]?.enabled).toBe(false)
      expect(state.saveSportsPublisherFeed(sports)).toBe('exists')
      await act(async () => { expect(state.updateSourceConfig(id, { name: 'Renamed source' })).toBe(true) })
      expect(state.mySources[0]?.resource.url).toBe(endpoint)
      expect(state.mySources[0]?.resource.verificationStatus).toBe('verified')
      expect(state.updateSourceConfig(id, { url: 'https://user:secret@publisher.example/feed' })).toBe(false)
      expect(state.mySources[0]?.resource.url).toBe(endpoint)
      await act(async () => { expect(state.updateSourceConfig(id, { url: 'https://publisher.example/new.xml?edition=local' })).toBe(true) })
      expect(state.mySources[0]?.resource).toMatchObject({ url: 'https://publisher.example/new.xml?edition=local',
        discoveryUrl: 'https://publisher.example/new.xml?edition=local', verificationStatus: 'discovered', lastVerified: 'Not checked' })
      expect(state.mySources[0]?.enabled).toBe(false)
      const original = localStorage.getItem(key)
      fail((name, value) => {
        if (name === key) throw new Error('Synthetic storage refusal')
        nativeWrite(name, value)
      })
      expect(state.saveSportsPublisherFeed({ ...sports, url: 'https://example.test/other.xml' })).toBe('failed')
      expect(localStorage.getItem(key)).toBe(original)
      expect(state.mySources).toHaveLength(1)
      fail(nativeWrite)
      await render('other')
      expect(firstProfile(sports)).toBe('failed')
      expect(state.mySources).toHaveLength(0)
      await act(async () => { expect(state.saveSportsPublisherFeed(sports)).toBe('saved') })
      expect(state.mySources).toHaveLength(1)
      expect(localStorage.getItem(key)).toBe(original)
      await render()
      await act(async () => state.removeFromPersonalLibrary(id))
      expect(state.mySources).toHaveLength(0)
      expect(localStorage.getItem(key + '.other')).toContain(SPORTS_PUBLISHER_FEED)
    } finally {
      fail(nativeWrite)
      await act(async () => root.unmount())
      host.remove()
      localStorage.clear()
    }
  })
})
