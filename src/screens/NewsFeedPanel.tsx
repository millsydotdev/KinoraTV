import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore } from '../state/store'
import { inNativeShell } from '../lib/native'
import { loadNewsFeed, type NewsArticle, type NewsFeed } from '../lib/newsFeeds'
import { usePublisherSourceReceipt } from '../lib/publisherFeeds'
import './NewsFeedPanel.css'

type Snapshot = { feed: NewsFeed; readAt: number; url: string }

export function NewsFeedPanel({ sports = false }: { sports?: boolean } = {}) {
  const { activeProfile, isKidsMode } = useStore()
  const receipt=usePublisherSourceReceipt(activeProfile.id)
  if (isKidsMode) return null
  const sources=receipt.sources.filter(source=>source.enabled&&source.category===(sports?'sports':'news'))
  return <ProfileNewsFeedPanel key={activeProfile.id} sports={sports} sources={sources} unavailable={receipt.status==='unavailable'} />
}

function ProfileNewsFeedPanel({ sources, sports, unavailable }: { sports: boolean; sources: readonly { id: string; name: string; url: string }[]; unavailable:boolean }) {
  const headingId = useId()
  const [sourceId, setSourceId] = useState('')
  const [snapshot, setSnapshot] = useState<Record<string, Snapshot>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, setPending] = useState(false)
  const [selected, setSelected] = useState<{ article: NewsArticle; sourceId: string } | null>(null)
  const [limit, setLimit] = useState(15)
  const requestId = useRef(0)
  const activeRequest = useRef<AbortController | null>(null)
  const cancelRequest = () => {
    requestId.current++
    activeRequest.current?.abort()
    activeRequest.current = null
  }
  const sourceKey = JSON.stringify(sources.map((source) => [source.id, source.url]))
  const sourceKeyRef = useRef(sourceKey)
  sourceKeyRef.current = sourceKey
  const readerHeading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const firstNewHeadline = useRef<{ sourceId: string; sourceUrl: string; articleUrl: string } | null>(null)
  const chosen = sources.find((source) => source.id === sourceId) ?? sources[0]
  const stored = chosen ? snapshot[chosen.id] : undefined
  const current = stored?.url === chosen?.url ? stored : undefined
  const articles = current?.feed.articles ?? []
  const reading = selected && current && chosen?.id === selected.sourceId ? selected.article : null

  useEffect(() => {
    const available = new Map(sources.map((source) => [source.id, source.url]))
    setSnapshot((previous) => Object.fromEntries(Object.entries(previous).filter(([key, value]) => available.get(key) === value.url)))
    setSelected(null)
    setPending(false)
    firstNewHeadline.current = null
    return cancelRequest
  }, [sourceKey])

  useEffect(() => { if (reading) readerHeading.current?.focus() }, [reading])

  async function refresh() {
    if (!chosen || pending) return
    const currentRequest = ++requestId.current
    const controller = new AbortController()
    activeRequest.current = controller
    const source = chosen
    const requestedSourceKey = sourceKey
    setErrors((previous) => ({ ...previous, [source.id]: '' }))
    setPending(true)
    try {
      const feed = await loadNewsFeed(source.url, controller.signal)
      if (currentRequest !== requestId.current || sourceKeyRef.current !== requestedSourceKey) return
      const sorted = [...feed.articles].sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''))
      setSelected(null)
      setSnapshot((previous) => ({ ...previous, [source.id]: { feed: { ...feed, articles: sorted }, readAt: Date.now(), url: source.url } }))
    } catch {
      if (currentRequest !== requestId.current || sourceKeyRef.current !== requestedSourceKey) return
      setErrors((previous) => ({ ...previous, [source.id]: 'Could not refresh this feed. Check the address in Sources and try again.' }))
    } finally {
      if (currentRequest === requestId.current) {
        activeRequest.current = null
        setPending(false)
      }
    }
  }

  return <section className="news-feed-panel material-surface" aria-labelledby={headingId}>
    <header className="news-feed-heading">
      <div>
        <h2 id={headingId}>{sports ? 'Sports reports' : 'News desk'}</h2>
        <p className="faint">{sports
          ? 'Follow headlines and summaries from sports publishers you connect. Kinora does not play or embed articles; full reports open on the publisher’s site.'
          : 'Read headlines and publisher-supplied summaries from your connected feeds. Full articles open on the publisher’s website.'}</p>
      </div>
      <Link to={sports ? '/sources/add?kind=custom&sportsFeed=1' : '/sources/add?kind=custom&newsFeed=1'}
        className="btn btn-secondary">{sports ? 'Connect sports feed' : 'Connect news feed'}</Link>
    </header>
    {!inNativeShell() ? <p>Reading connected feeds requires the native Kinora app.</p> : unavailable ? <p role="alert">Saved publisher feeds could not be verified. No feed count or availability is assumed.</p> : !chosen ? (
      <p>No {sports ? 'sports' : 'news'} feed connected. Add a public RSS or Atom address in Sources to start reading.</p>
    ) : <>
      <div className="news-feed-toolbar">
        <div>
          <label htmlFor={`${headingId}-source`}>Connected feed</label>
          <select id={`${headingId}-source`} className="input" value={chosen.id}
            onChange={(event) => { cancelRequest(); setSourceId(event.target.value); setPending(false); setSelected(null); setLimit(15) }}>
            {sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => void refresh()} disabled={pending}>
          {pending ? 'Loading headlines…' : current ? 'Refresh feed' : 'Load headlines'}
        </button>
        {sports && pending && <button type="button" className="btn btn-secondary"
          onClick={() => { cancelRequest(); setPending(false) }}>Cancel loading feed</button>}
        <Link to="/sources?tab=my-sources">Manage connected feeds</Link>
      </div>
      {errors[chosen.id] && <p role="alert">{errors[chosen.id]} {current ? 'Showing the last successful results.' : ''}</p>}
      {current && <p role="status">{current.feed.title} · {articles.length} {articles.length === 1 ? 'headline' : 'headlines'} · Updated {new Date(current.readAt).toLocaleTimeString()}</p>}
      {current && !articles.length && <p>No readable articles were found in this feed.</p>}
      {reading && <article className="news-feed-preview" aria-labelledby={`${headingId}-article`}>
        <h3 id={`${headingId}-article`} ref={readerHeading} tabIndex={-1}>{reading.title}</h3>
        <p className="faint">From {current?.feed.title || chosen.name} · Feed summary</p>
        <p>{reading.summary || 'This publisher did not supply a summary.'}</p>
        <div className="news-feed-toolbar">
          <a className="btn btn-secondary" href={reading.url} target="_blank" rel="noopener noreferrer">Read full article on publisher site</a>
          <button className="btn btn-secondary" type="button" onClick={() => { setSelected(null); trigger.current?.focus() }}>Back to headlines</button>
        </div>
      </article>}
      {articles.length > 0 && <ul className="news-feed-list">
        {articles.slice(0, limit).map((article, index) => {
          const lead = !sports && index === 0
          return <li key={article.url} className={lead ? 'news-feed-lead' : undefined}>
          <div className={!sports ? 'news-feed-story' : undefined}>
            {lead && <p className="news-feed-lead-label">Lead headline</p>}
            {lead ? <h3><strong>{article.title}</strong></h3> : <strong>{article.title}</strong>}
            {lead && <p className="news-feed-lead-byline faint">{current?.feed.title || chosen.name}</p>}
            {article.publishedAt && <time className="faint" dateTime={article.publishedAt}>{new Date(article.publishedAt).toLocaleDateString()}</time>}
            {lead && !reading && article.summary && <p className="news-feed-lead-summary">{article.summary}</p>}
          </div>
          <button type="button" className="btn btn-secondary btn-small" aria-label={`Read feed summary for ${article.title}`}
            ref={(button) => {
              const focus = firstNewHeadline.current
              if (!button || !focus || focus.sourceId !== chosen.id || focus.sourceUrl !== chosen.url || focus.articleUrl !== article.url) return
              firstNewHeadline.current = null
              button.focus()
            }}
            onClick={(event) => { trigger.current = event.currentTarget; setSelected({ article, sourceId: chosen.id }) }}>Read summary</button>
          </li>
        })}
      </ul>}
      {articles.length > limit && <button type="button" className="btn btn-secondary" onClick={() => {
        const next = articles[limit]
        if (!next) return
        firstNewHeadline.current = { sourceId: chosen.id, sourceUrl: chosen.url, articleUrl: next.url }
        setLimit(limit + 15)
      }}>Show more headlines</button>}
    </>}
  </section>
}
