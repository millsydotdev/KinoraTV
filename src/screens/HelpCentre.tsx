import { lazy, Suspense, useMemo, useRef, useState, type ComponentType } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { useOpticalLayerSettings } from '../components/OpticalSearchLayer'
import type { LinkedGlassButtonOptions } from '../vendor/liquid-glass/glass-button'
import { searchHelpArticles } from '../lib/onboardingLearning'
import { useStore } from '../state/store'
import './HelpCentre.css'

const GlassButton = lazy<ComponentType<LinkedGlassButtonOptions>>(() => import('../vendor/liquid-glass/glass-button').then(
  (module) => ({ default: module.GlassButton }),
  () => ({ default: ({ children }) => children }),
))

function SetupHelpLink({ to }: { to: string }) {
  const optical = useOpticalLayerSettings('command')
  const link = <Link className="text-link help-setup-link" to={to}>Open setup<Icon name="right" size={15} aria-hidden="true" /></Link>
  if (!optical) return link
  return (
    <Suspense fallback={link}>
      <GlassButton asChild material="tinted" pull={false}>{link}</GlassButton>
    </Suspense>
  )
}

export function HelpCentre() {
  const store = useStore()
  const [query, setQuery] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const articles = useMemo(() => searchHelpArticles(query), [query])
  const groups = [...new Set(articles.map(({ section }) => section))]

  return (
    <div className="help-centre-page">
      <PageHeader title="Help & Learning" search={false} />
      <div className="help-centre-content" aria-labelledby="help-centre-heading">
        <div className="help-centre-intro">
          <h2 id="help-centre-heading">Find your way around Kinora</h2>
          <p>Search setup, media, profile, appearance, privacy, and recovery guidance. Instructions link to the current application screens.</p>
          <label htmlFor="help-centre-search">Search Help and Learning</label>
          <div className="help-centre-search">
            <Icon name="search" size={18} aria-hidden="true" />
            <input ref={searchInput} id="help-centre-search" className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try “XMLTV guide” or “backup”" />
            {query && <button type="button" className="btn btn-ghost btn-small" onClick={() => { setQuery(''); searchInput.current?.focus() }}>Clear search</button>}
          </div>
          <p className="help-centre-result-count" role="status" aria-live="polite">{articles.length} {articles.length === 1 ? 'guide' : 'guides'} found</p>
        </div>

        {articles.length === 0 ? <p className="help-centre-empty">No guides match that search. Try a source type, screen name, or setting.</p> : groups.map((group) => (
          <section key={group} aria-labelledby={`help-section-${group.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`}>
            <h2 id={`help-section-${group.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`} className="help-centre-section-title">{group}</h2>
            <div className="help-centre-grid">
              {articles.filter((article) => article.section === group).map((article) => (
                <article className="help-article material-surface" key={article.id}>
                  <h3>{article.title}</h3>
                  <p>{article.summary}</p>
                  {article.route && (article.id === 'getting-started'
                    ? <SetupHelpLink to={article.route} />
                    : <Link className="text-link" to={article.route}>Open {article.title}<Icon name="right" size={15} /></Link>)}
                  {article.action === 'whats-new' && <button type="button" className="text-link" onClick={() => window.dispatchEvent(new CustomEvent('kinora:open-whats-new'))}>Open version history<Icon name="right" size={15} /></button>}
                  {article.action === 'tour' && (store.setupDone
                    ? <button type="button" className="text-link" onClick={() => window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: article.tourId, profileId: store.activeProfile.id } }))}>Start or resume the tour<Icon name="right" size={15} /></button>
                    : <p className="help-tour-prerequisite">Complete or defer setup before starting this tour.</p>)}
                </article>
              ))}
            </div>
          </section>
        ))}
        <p className="help-centre-version">Guidance for Kinora v0.6.2. Manual Help remains available at any time.</p>
      </div>
    </div>
  )
}
