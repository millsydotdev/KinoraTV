import { useEffect, useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getLastInputSource } from '../lib/inputManager'
import { useMediaServers } from '../state/mediaServers'
import { useStore } from '../state/store'
import { PageHeader } from './PageHeader'
import { PersonalVideoResults, pickPersonalVideoResults } from './PersonalVideoResults'

export function PersonalServerCatalogue({ kind, owner }: { kind: 'movie' | 'series'; owner: string }) {
  const [params, setParams] = useSearchParams()
  const header = useRef<HTMLDivElement>(null)
  const { items, servers } = useMediaServers()
  const { prefs, library, isKidsMode } = useStore()
  const isMovies = kind === 'movie'
  const browsePath = isMovies ? '/movies' : '/series'
  const title = isMovies ? 'Personal server movies' : 'Personal server TV shows'
  const mediaName = isMovies ? 'movies' : 'TV shows'
  const layout = params.get('layout') === 'list' ? 'list' : 'grid'

  useEffect(() => {
    // The rail and its entire results page share a pathname, so shell route focus may not run.
    window.scrollTo({ top: 0, behavior: 'instant' })
    const source = getLastInputSource()
    if (source !== 'pointer' && source !== 'touch') header.current?.querySelector<HTMLElement>('.page-title')?.focus({ preventScroll: true })
  }, [])

  const options = useMemo(() => {
    const ordered = servers.filter(server => server.id).map(server => ({
      id: server.id,
      name: server.name.trim() || 'Unnamed server',
      type: server.serverType.toUpperCase(),
    })).sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type) || a.id.localeCompare(b.id))
    const seen = new Map<string, number>()
    const totals = new Map<string, number>()
    for (const option of ordered) {
      const key = (option.name + '\u0000' + option.type).toLowerCase()
      totals.set(key, (totals.get(key) ?? 0) + 1)
    }
    return ordered.map(option => {
      const key = (option.name + '\u0000' + option.type).toLowerCase()
      const ordinal = (seen.get(key) ?? 0) + 1
      seen.set(key, ordinal)
      const displayName = (totals.get(key) ?? 0) > 1 ? option.name + ' (' + ordinal + ')' : option.name
      return { ...option, displayName, label: displayName + ' · ' + option.type }
    })
  }, [servers])

  const selected = owner ? options.find(option => option.id === owner) : undefined
  const unavailable = Boolean(owner && !selected)
  const groups = useMemo(() => unavailable ? [] : pickPersonalVideoResults({
    kind,
    local: [],
    items: owner ? items.filter(item => item.serverId === owner) : items,
    servers: servers.map(server => ({ ...server, name: options.find(option => option.id === server.id)?.displayName ?? server.name })),
    query: '',
    sort: 'title',
    isKidsMode,
    watched: library.watched,
    hideWatched: isMovies && prefs.hideWatched,
    showMediaRatings: prefs.showMediaRatings,
  }), [unavailable, kind, owner, items, servers, options, isKidsMode, library.watched, isMovies, prefs.hideWatched, prefs.showMediaRatings])
  const count = groups.reduce((sum, group) => sum + group.rows.length, 0)
  const locationLabel = selected?.label ?? 'all personal servers'

  const setOwner = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('mediaServer', id)
    setParams(next)
  }

  const setLayout = (value: string) => {
    const next = new URLSearchParams(params)
    if (value === 'list') next.set('layout', 'list')
    else next.delete('layout')
    setParams(next, { replace: true })
  }

  return (
    <div className={'streaming-page personal-server-catalogue ' + (isMovies ? 'movies-screen' : 'series-screen')} ref={header}>
      <PageHeader title={title} />
      <div className="streaming-body browse-results-body">
        <div className="browse-results-layout">
          <Link to={browsePath} className="btn btn-ghost">Back to {isMovies ? 'Movies' : 'TV Shows'}</Link>
          {(options.length > 0 || unavailable) && (
            <label className="field">
              <span>Personal media server</span>
              <select className="input" value={owner} onChange={event => setOwner(event.target.value)}>
                <option value="">All personal servers</option>
                {unavailable && <option value={owner} disabled>Server no longer configured</option>}
                {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
          )}
          {count > 0 && (
            <label className="field">
              <span>Results layout</span>
              <select className="input" value={layout} onChange={event => setLayout(event.target.value)}>
                <option value="grid">Poster grid</option>
                <option value="list">Compact list</option>
              </select>
            </label>
          )}
        </div>
        {unavailable ? <p role="status">This personal server is no longer configured. Choose another server or go back.</p>
          : options.length === 0 ? <p role="status">No personal media servers are configured.</p>
            : count === 0 ? <p role="status">No indexed {mediaName} are visible for {locationLabel}.</p>
              : <p role="status">{count} indexed {count === 1 ? 'title' : 'titles'} from {locationLabel}.</p>}
        {(options.length === 0 || (selected && count === 0)) && <Link to="/sources" className="btn btn-ghost">Manage sources</Link>}
        <PersonalVideoResults key={owner} groups={groups} layout={layout} />
      </div>
    </div>
  )
}
