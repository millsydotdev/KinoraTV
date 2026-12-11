import { lazy, Suspense, useMemo, useRef, useState, type ComponentType } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { useOpticalLayerSettings } from '../components/OpticalSearchLayer'
import type { LinkedGlassButtonOptions } from '../vendor/liquid-glass/glass-button'
import { HELP_ARTICLES, searchHelpArticles, type HelpArticle } from '../lib/onboardingLearning'
import { useStore } from '../state/store'
import './HelpCentre.css'

const TOPICS = ['Basics', 'Media', 'Personalisation', 'Data and privacy', 'Discover'] as const
type Topic = typeof TOPICS[number] | 'All topics'

const GlassButton = lazy<ComponentType<LinkedGlassButtonOptions>>(() => import('../vendor/liquid-glass/glass-button').then(
  (module) => ({ default: module.GlassButton }),
  () => ({ default: ({ children }) => children }),
))

function SetupHelpLink() {
  const optical = useOpticalLayerSettings('command')
  const destination = HELP_ARTICLES.find(({ id }) => id === 'getting-started')?.route ?? '/setup'
  const link = <Link className="help-setup-link" to={destination}><Icon name="settings" size={17} aria-hidden="true" />Open setup</Link>
  if (!optical) return link
  return <Suspense fallback={link}><GlassButton asChild material="tinted" pull={false}>{link}</GlassButton></Suspense>
}

function GuideRow({ article, setupDone, profileId }: { article: HelpArticle; setupDone: boolean; profileId: string }) {
  const titleId = `help-guide-${article.id}`
  const descriptionId = `${titleId}-summary`
  const canStart = article.action !== 'tour' || setupDone
  const copy = (
    <span className="help-guide-copy">
      <span className="help-guide-title" id={titleId}>{article.title}</span>
      <span className="help-guide-summary" id={descriptionId}>{article.summary}</span>
    </span>
  )

  if (article.route) {
    return <Link className="help-guide-row" to={article.route} aria-labelledby={titleId} aria-describedby={descriptionId}>
      {copy}<Icon name="right" size={18} className="help-guide-icon" aria-hidden="true" />
    </Link>
  }
  if (!article.action || !canStart) {
    return <div className="help-guide-row help-guide-static">
      {copy}{!canStart && <span className="help-guide-note">Available after setup</span>}
    </div>
  }
  return <button type="button" className="help-guide-row" aria-labelledby={titleId} aria-describedby={descriptionId} onClick={() => {
    if (article.action === 'whats-new') window.dispatchEvent(new CustomEvent('kinora:open-whats-new'))
    else window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: article.tourId, profileId } }))
  }}>
    {copy}<Icon name={article.action === 'tour' ? 'play' : 'right'} size={18} className="help-guide-icon" aria-hidden="true" />
  </button>
}

export function HelpCentre() {
  const store = useStore()
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState<Topic>('All topics')
  const searchInput = useRef<HTMLInputElement>(null)
  const searching = query.trim().length > 0
  const articles = useMemo(() => {
    if (searching) return searchHelpArticles(query)
    return topic === 'All topics' ? HELP_ARTICLES : HELP_ARTICLES.filter((article) => article.section === topic)
  }, [query, searching, topic])
  const groups = TOPICS.filter((group) => articles.some(({ section }) => section === group))

  const clearSearch = () => {
    setQuery('')
    searchInput.current?.focus()
  }

  return (
    <div className="help-centre-page">
      <PageHeader title="Help & Learning" search={false} />
      <div className="help-centre-content" aria-labelledby="help-centre-heading">
        <section className="help-search-zone" aria-labelledby="help-centre-heading">
          <h2 id="help-centre-heading">Find a guide</h2>
          <p>Look up a feature or find help with something that isn’t working.</p>
          <form className="help-search-form" role="search" aria-label="Help guides" onSubmit={(event) => event.preventDefault()}>
            <label htmlFor="help-centre-search" className="sr-only">Search Help and Learning</label>
            <div className="help-search-field">
              <Icon name="search" size={22} aria-hidden="true" />
              <input ref={searchInput} id="help-centre-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try playlist, backup or remote" onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.preventDefault()
                  event.stopPropagation()
                  clearSearch()
                }
              }} />
              {query && <button type="button" className="help-search-clear" onClick={clearSearch} aria-label="Clear search" title="Clear search"><Icon name="close" size={18} aria-hidden="true" /></button>}
            </div>
          </form>
        </section>

        {!searching && <nav className="help-quick" aria-label="Quick help">
          <span className="help-quick-label">Quick help</span>
          <div className="help-quick-links">
            <SetupHelpLink />
            <Link to="/sources"><Icon name="sources" size={17} aria-hidden="true" />Manage sources</Link>
            <Link to="/settings/data"><Icon name="activity" size={17} aria-hidden="true" />Open diagnostics</Link>
          </div>
        </nav>}

        <div className={`help-index${searching ? ' is-searching' : ''}`}>
          {!searching && <nav className="help-topic-nav" aria-label="Guide topics">
            <p className="help-topic-label" aria-hidden="true">Browse topics</p>
            <div className="help-topic-list">
              {(['All topics', ...TOPICS] as const).map((item) => <button type="button" key={item} aria-pressed={topic === item} onClick={() => setTopic(item)}>
                {item}
              </button>)}
            </div>
          </nav>}

          <section className="help-directory" aria-labelledby="help-directory-title">
            <header className="help-directory-heading">
              <h2 id="help-directory-title">{searching ? 'Search results' : topic === 'All topics' ? 'Guide index' : topic}</h2>
              <p className="help-result-count" role="status" aria-live="polite">{articles.length} {articles.length === 1 ? 'guide' : 'guides'}{searching ? ' found' : ''}</p>
            </header>
            {articles.length === 0 ? <div className="help-empty">
              <strong>No matching guides</strong>
              <p>Try a shorter search or look for a feature by name.</p>
              <button type="button" onClick={clearSearch}>Clear search and browse guides</button>
            </div> : groups.map((group) => {
              const groupId = `help-section-${group.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`
              return <section key={group} className="help-group" aria-labelledby={groupId}>
                <h3 id={groupId} className={!searching && topic === group ? 'sr-only' : undefined}>{group}</h3>
                <ul className="help-guide-list">
                  {articles.filter((article) => article.section === group).map((article) => <li key={article.id}>
                    <GuideRow article={article} setupDone={store.setupDone} profileId={store.activeProfile.id} />
                  </li>)}
                </ul>
              </section>
            })}
          </section>
        </div>
      </div>
    </div>
  )
}
