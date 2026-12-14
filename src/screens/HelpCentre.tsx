import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Link, useLocation, useNavigationType } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { HELP_ARTICLES, getGuidedTour, loadGuidedTourProgress, searchHelpArticles, type HelpArticle } from '../lib/onboardingLearning'
import type { OnboardingInterest } from '../lib/onboarding'
import { useStore } from '../state/store'
import './HelpCentre.css'

const TOPICS = ['Basics', 'Media', 'Personalisation', 'Data and privacy', 'Discover'] as const
type Topic = typeof TOPICS[number] | 'All topics'
type HelpViewState = { query: string; topic: Topic; returnGuideId?: string }
const recentHelpViews = new Map<string, HelpViewState>()
const maxRememberedHelpViews = 12

function rememberHelpView(entryKey: string, view: HelpViewState) {
  recentHelpViews.delete(entryKey)
  if (!view.query && view.topic === 'All topics' && !view.returnGuideId) return
  recentHelpViews.set(entryKey, view)
  if (recentHelpViews.size > maxRememberedHelpViews) {
    const oldestEntry = recentHelpViews.keys().next().value
    if (oldestEntry !== undefined) recentHelpViews.delete(oldestEntry)
  }
}

const QUICK_HELP = [
  { label: 'Open setup', route: '/setup', icon: 'settings' },
  { label: 'Sources', route: '/sources', icon: 'sources' },
  { label: 'Diagnostics', route: '/settings/data?highlight=set-diagnostic-report', icon: 'activity' },
] as const

function GuideRow({ article, setupDone, profileId, setupInterests, onLeaveViaGuide }: { article: HelpArticle; setupDone: boolean; profileId: string; setupInterests: OnboardingInterest[]; onLeaveViaGuide: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const titleId = `help-guide-${article.id}`
  const descriptionId = `${titleId}-summary`
  const canStart = article.action !== 'tour' || setupDone
  const tour = canStart && article.action === 'tour' && article.tourId ? getGuidedTour(article.tourId, setupInterests) : undefined
  const progress = tour ? loadGuidedTourProgress(
    profileId, tour.id, tour.id === 'first-run' ? setupInterests.join(',') : undefined, tour.steps.map((step) => step.id ?? ''),
  ) : null
  const step = tour && progress && ['in_progress', 'paused', 'deferred'].includes(progress.status) ? tour.steps[progress.step] : undefined
  const tourName = article.title.replace(/^Guided tour: /, '')
  const outcome = progress?.status === 'completed' ? 'Completed' : progress?.status === 'skipped' ? 'Skipped' : progress?.status === 'dismissed' ? 'Dismissed' : null
  const resumeTitle = step ? `Resume ${tourName} tour` : outcome ? `Replay ${tourName} tour` : article.title
  const activeStatus = progress?.status === 'paused' ? 'Paused' : progress?.status === 'deferred' ? 'Deferred' : 'In progress'
  const resumeDetail = step && tour && progress
    ? `${activeStatus}${progress.replayOf ? ' (replay)' : ''}. Step ${progress.step + 1} of ${tour.steps.length}: ${step.title}`
    : outcome
  const accessibleDetails = resumeDetail ? `${titleId}-step ${descriptionId}` : descriptionId
  const copy = (
    <span className="help-guide-copy">
      <span className="help-guide-title" id={titleId}>{resumeTitle}</span>
      {resumeDetail && <span className="help-guide-step" id={`${titleId}-step`}>{resumeDetail}</span>}
      <span className="help-guide-summary" id={descriptionId}>{article.summary}</span>
    </span>
  )

  if (article.route) {
    return <Link id={`help-entry-${article.id}`} className="help-guide-row" to={article.route} aria-labelledby={titleId} aria-describedby={descriptionId} data-preserve-route-focus onClick={onLeaveViaGuide}>
      {copy}<Icon name="right" size={18} className="help-guide-icon" aria-hidden="true" />
    </Link>
  }
  if (!article.action || !canStart) {
    return <div className="help-guide-row help-guide-static">
      {copy}{!canStart && <span className="help-guide-note">Available after setup</span>}
    </div>
  }
  return <button type="button" className="help-guide-row" aria-labelledby={titleId} aria-describedby={accessibleDetails} onClick={() => {
    if (article.action === 'whats-new') window.dispatchEvent(new CustomEvent('kinora:open-whats-new'))
    else window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: article.tourId, profileId } }))
  }}>
    {copy}<Icon name={article.action === 'tour' ? 'play' : 'right'} size={18} className="help-guide-icon" aria-hidden="true" />
  </button>
}

export function HelpCentre() {
  const { activeProfile, setupDone, setupInterests, prefs, importPrefs } = useStore()
  const { key } = useLocation()
  const entryKey = `${activeProfile.id}:${key}`
  return <HelpCentreEntry key={entryKey} entryKey={entryKey} profileId={activeProfile.id} setupDone={setupDone} setupInterests={setupInterests} contextualGuidance={prefs.contextualGuidance !== false} setContextualGuidance={(next) => importPrefs({ contextualGuidance: next })} />
}

function HelpCentreEntry({ entryKey, profileId, setupDone, setupInterests, contextualGuidance, setContextualGuidance }: { entryKey: string; profileId: string; setupDone: boolean; setupInterests: OnboardingInterest[]; contextualGuidance: boolean; setContextualGuidance: (next: boolean) => boolean }) {
  const [contextualGuidanceSaveFailed, setContextualGuidanceSaveFailed] = useState(false)
  const [, refreshTourStatus] = useState(0)
  useEffect(() => {
    const onProgress = (event: Event) => {
      if ((event as CustomEvent<{ profileId?: string }>).detail?.profileId === profileId) refreshTourStatus((value) => value + 1)
    }
    window.addEventListener('kinora:guided-tour-progress-changed', onProgress)
    return () => window.removeEventListener('kinora:guided-tour-progress-changed', onProgress)
  }, [profileId])
  // This is bounded, in-memory history state only. Queries never enter a URL or storage.
  const [query, setQuery] = useState(() => recentHelpViews.get(entryKey)?.query ?? '')
  const [topic, setTopic] = useState<Topic>(() => recentHelpViews.get(entryKey)?.topic ?? 'All topics')
  useEffect(() => rememberHelpView(entryKey, { query, topic }), [entryKey, query, topic])
  const returnGuideId = useRef(recentHelpViews.get(entryKey)?.returnGuideId)
  const navigationType = useNavigationType()
  useLayoutEffect(() => {
    if (navigationType !== 'POP' || !returnGuideId.current) return
    document.getElementById(returnGuideId.current)?.focus({ preventScroll: true })
    returnGuideId.current = undefined
  }, [navigationType])
  const onLeaveViaGuide = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    rememberHelpView(entryKey, { query, topic, returnGuideId: event.detail === 0 ? event.currentTarget.id : undefined })
  }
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
          <label className="help-contextual-guidance">
            <input
              type="checkbox"
              checked={contextualGuidance}
              aria-describedby={contextualGuidanceSaveFailed ? 'help-contextual-guidance-error' : undefined}
              onChange={(event) => setContextualGuidanceSaveFailed(!setContextualGuidance(event.currentTarget.checked))}
            />
            Show contextual tips
          </label>
          <p>Turning tips off does not remove this Help Centre or stop you starting a guide.</p>
          {contextualGuidanceSaveFailed && <p id="help-contextual-guidance-error" role="alert">Could not save your tips setting. Check storage and try again.</p>}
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
            {QUICK_HELP.map(({ label, route, icon }) => <Link key={route} className="help-quick-action" to={route}>
              <Icon name={icon} size={17} aria-hidden="true" />{label}
            </Link>)}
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
                    <GuideRow article={article} setupDone={setupDone} profileId={profileId} setupInterests={setupInterests} onLeaveViaGuide={onLeaveViaGuide} />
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
