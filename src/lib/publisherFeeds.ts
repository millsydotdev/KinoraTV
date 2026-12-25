import { useEffect, useState } from 'react'
import { isNewsPublisherFeedRecord, isSportsPublisherFeedRecord, type MediaResource } from '../data/personalLibrary'
export { SPORTS_PUBLISHER_FEED } from '../data/personalLibrary'
import { fetchFeedXml } from './native'

export interface PublisherArticle {
  url: string
  title: string
  summary: string
  publishedAt?: string
}
export interface PublisherFeed { title: string; articles: PublisherArticle[] }

export function publisherFeedUrl(raw: string, base?: string): string | null {
  try {
    if (!raw.trim() || raw.length > 2048) return null
    const url = new URL(raw.trim(), base)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    url.hash = ''
    return url.href
  } catch { return null }
}

const children = (node: Element | undefined, name: string) =>
  Array.from(node?.children ?? []).filter((child) => child.localName.toLowerCase() === name)
const field = (node: Element | undefined, name: string) => children(node, name)[0]?.textContent?.trim()

function articleSummary(raw: string) {
  // Detached template contents are inert: no script, frame, image or link is inserted into the page.
  const template = document.createElement('template')
  template.innerHTML = raw.slice(0, 4096)
  template.content.querySelectorAll('script, style, iframe, object, template').forEach((node) => node.remove())
  const description = (template.content.textContent || '').replace(/\s+/g, ' ').trim()
  return description.length > 320 ? description.slice(0, 319).trimEnd() + '…' : description
}

export function parsePublisherFeed(raw: string, sourceUrl: string): PublisherFeed {
  if (!raw.trim() || raw.length > 8 * 1024 * 1024 || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)) {
    throw new Error('Could not read a supported public RSS or Atom feed at this address.')
  }
  const doc = new DOMParser().parseFromString(raw, 'application/xml')
  const root = doc.documentElement
  const format = root?.localName.toLowerCase() ?? ''
  if (!root || doc.querySelector('parsererror') || !['rss', 'rdf', 'feed'].includes(format)) {
    throw new Error('This address did not return a public RSS or Atom feed.')
  }
  const channel = format === 'feed' ? root : children(root, 'channel')[0]
  // Missing RSS/RDF structure is a failed read, not an empty publication.
  // Do not replace the last usable snapshot with content from a partial response.
  if (!channel) throw new Error('This RSS feed did not contain a channel.')
  const entries = format === 'feed' ? children(root, 'entry') : children(format === 'rss' ? channel : root, 'item')
  const articles: PublisherArticle[] = []
  const seen = new Set<string>()
  for (const item of entries.slice(0, 200)) {
    const candidate = format === 'feed'
      ? children(item, 'link').find((link) => [null, 'alternate'].includes(link.getAttribute('rel')))?.getAttribute('href')
      : field(item, 'link')
    const url = candidate && publisherFeedUrl(candidate, sourceUrl)
    const title = field(item, 'title')?.slice(0, 220)
    if (!url || !title || seen.has(url)) continue
    seen.add(url)
    const date = field(item, 'published') || field(item, 'pubdate') || field(item, 'updated')
    const millis = date ? Date.parse(date) : NaN
    const summary = field(item, 'summary') || field(item, 'description') || ''
    articles.push({ url, title, summary: articleSummary(summary), ...(Number.isFinite(millis) ? { publishedAt: new Date(millis).toISOString() } : {}) })
    if (articles.length >= 80) break
  }
  return { title: field(channel, 'title')?.slice(0, 140) || new URL(sourceUrl).hostname, articles }
}

export async function loadPublisherFeed(address: string, signal?: AbortSignal): Promise<PublisherFeed> {
  const url = publisherFeedUrl(address)
  if (!url) throw new Error('Enter a public HTTP or HTTPS RSS or Atom feed address without credentials.')
  // This stops waiting and prevents stale UI. The existing native IPC still completes under its own bounded timeout.
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  const accept = 'application/rss+xml, application/atom+xml, application/xml, text/xml'
  const raw = await (signal ? new Promise<string | null>((resolve, reject) => {
    const abort = () => reject(new DOMException('Cancelled', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    void fetchFeedXml(url, accept).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  }) : fetchFeedXml(url, accept))
  if (!raw) throw new Error('The feed was unavailable. Check its address or retry from the desktop app.')
  return parsePublisherFeed(raw, url)
}

export function isSportsPublisherFeed(resource: Pick<MediaResource, 'category' | 'resourceType' | 'tags' | 'playbackUrl' | 'playbackType'>): boolean {
  return isSportsPublisherFeedRecord(resource)
    && !resource.playbackUrl && !resource.playbackType
}

/** Intentionally does not include the path, query, fragment, or authentication material. */
export function publisherFeedHostname(address: string): string {
  const current = publisherFeedUrl(address)
  return current ? new URL(current).hostname : ''
}


/** Declared source kind, never inferred from headline text or hostname. */
export function isPublisherFeed(resource: Pick<MediaResource,'category'|'resourceType'|'tags'|'playbackUrl'|'playbackType'>): boolean {
  return (isNewsPublisherFeedRecord(resource) || isSportsPublisherFeedRecord(resource)) && !resource.playbackUrl && !resource.playbackType
}
export type PublisherSourceRow = { id:string; name:string; url:string; category:'news'|'sports'; enabled:boolean }
export type PublisherSourceReceipt = {status:'ready';sources:readonly PublisherSourceRow[]} | {status:'unavailable';sources:readonly []}
export function readPublisherSourceReceipt(profileId:string):PublisherSourceReceipt {
  const unavailable:PublisherSourceReceipt={status:'unavailable',sources:[]}
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(profileId))return unavailable
  const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value))
  try{
    const key=profileId==='default'?'kinora.personalMediaLibrary.v1':`kinora.personalMediaLibrary.v1.${profileId}`
    const raw=localStorage.getItem(key)
    if(raw===null)return{status:'ready',sources:[]}
    const state=JSON.parse(raw)
    if(!record(state)||state.version!==1||!record(state.items)||!record(state.customResources))return unavailable
    const sources:PublisherSourceRow[]=[],urls=new Set<string>()
    for(const [id,item] of Object.entries(state.items)){
      if(!record(item)||item.resourceId!==id)return unavailable
      const mirror=state.customResources[id], embedded=item.customResource
      if(mirror!==undefined&&!record(mirror)||embedded!==undefined&&!record(embedded))return unavailable
      const candidate=(mirror??embedded) as MediaResource|undefined
      const isDeclared=(value:unknown)=>record(value)&&Array.isArray(value.tags)&&
        (value.tags.includes('news-feed')||value.tags.includes('sports-publisher-feed'))
      if(!isDeclared(candidate)&&!isDeclared(embedded))continue
      if(!candidate||!isPublisherFeed(candidate)||candidate.id!==id||typeof candidate.name!=='string'||!candidate.name.trim()||typeof candidate.url!=='string')return unavailable
      if(embedded!==undefined&&JSON.stringify(embedded)!==JSON.stringify(candidate))return unavailable
      const url=publisherFeedUrl(candidate.url)
      if(!url||urls.has(url))return unavailable
      urls.add(url);sources.push({id,name:candidate.name,url,category:candidate.category as 'news'|'sports',enabled:item.enabled!==false})
    }
    for(const [id,value] of Object.entries(state.customResources)){
      if(record(value)&&Array.isArray(value.tags)&&(value.tags.includes('news-feed')||value.tags.includes('sports-publisher-feed'))&&!Object.hasOwn(state.items,id))return unavailable
    }
    return{status:'ready',sources}
  }catch{return unavailable}
}
/** A render follows same-window committed resource changes; a storage event
 * also invalidates another document's removed/replaced source projection. */
export function usePublisherSourceReceipt(profileId:string):PublisherSourceReceipt {
  const [,bump]=useState(0)
  useEffect(()=>{
    const key=profileId==='default'?'kinora.personalMediaLibrary.v1':`kinora.personalMediaLibrary.v1.${profileId}`
    const changed=(event:StorageEvent)=>{if(event.key===null||event.key===key)bump(n=>n+1)}
    window.addEventListener('storage',changed)
    return()=>window.removeEventListener('storage',changed)
  },[profileId])
  return readPublisherSourceReceipt(profileId)
}
