import { useState } from 'react'
import { localMovieRef, localSeriesRef, mediaServerMovieRef, mediaServerSeriesRef } from '../data/refs'
import { isExternalItemKidSafe } from '../lib/kidsMode'
import type { MediaServerConfig, MediaServerItem } from '../lib/mediaServer'
import type { LocalMovie, LocalSeries } from '../lib/native'
import { Icon } from './Icon'
import { PosterCard } from './Tiles'

type VideoResult = {
  ref: string
  to: string
  title: string
  line: string
  year?: number | null
  art?: string
  localMedia?: { id: string; artworkPath: string | null }
  episodes?: number
  added?: number
  watched: boolean
}

type ResultGroup = { label: string; rows: VideoResult[] }

export function pickPersonalVideoResults({
  kind, local, items, servers, query, sort, year = 'All', isKidsMode, watched, hideWatched,
}: {
  kind: 'movie' | 'series'
  local: readonly (LocalMovie | LocalSeries)[]
  items: readonly MediaServerItem[]
  servers: readonly MediaServerConfig[]
  query: string
  sort: string
  year?: string
  isKidsMode: boolean
  watched: readonly string[]
  hideWatched: boolean
}): ResultGroup[] {
  const path = kind === 'movie' ? '/movies/' : '/series/'
  const watchedRefs = new Set(watched)
  const sourceNames = new Map(servers.map(server => [server.id, server.name]))
  const matches = (title: string, itemYear?: number | null, edition?: string | null) =>
    (year === 'All' || String(itemYear) === year) &&
    (!query || title.toLowerCase().includes(query) || Boolean(edition?.toLowerCase().includes(query)))
  const sortByTitle = (a: VideoResult, b: VideoResult) => a.title.localeCompare(b.title) || a.ref.localeCompare(b.ref)
  const compare = (a: VideoResult, b: VideoResult) => {
    const aYear = a.year ?? null
    const bYear = b.year ?? null
    if ((sort === 'newest' || sort === 'oldest') && aYear !== bYear) {
      if (aYear === null) return 1
      if (bYear === null) return -1
      return sort === 'newest' ? bYear - aYear : aYear - bYear
    }
    if (sort === 'episodes' && a.episodes !== undefined && b.episodes !== undefined) {
      return b.episodes - a.episodes || sortByTitle(a, b)
    }
    if (sort === 'added' && a.added !== undefined && b.added !== undefined) {
      return b.added - a.added || sortByTitle(a, b)
    }
    return sortByTitle(a, b)
  }
  const localRows = local.flatMap(item => {
    const isFilm = 'edition' in item
    if ((kind === 'movie') !== isFilm || !matches(item.title, item.year, isFilm ? item.edition : null)) return []
    if (isKidsMode && !isExternalItemKidSafe(item.title)) return []
    const ref = isFilm ? localMovieRef(item.id) : localSeriesRef(item.id)
    const isWatched = watchedRefs.has(ref)
    if (hideWatched && isWatched) return []
    const episodes = isFilm ? undefined : item.seasons.reduce((count, season) => count + season.episodes.length, 0)
    return [{
      ref, to: path + encodeURIComponent(ref), title: item.title, year: item.year, watched: isWatched,
      localMedia: { id: item.id, artworkPath: item.artPath },
      line: [item.year, isFilm ? item.edition : (episodes === 1 ? '1 episode' : episodes + ' episodes'), 'Local Library'].filter(Boolean).join(' · '),
      episodes, added: isFilm ? item.discoveredAt : undefined,
    }]
  }).sort(compare)
  const serverRows = items.flatMap(item => {
    if (item.kind !== kind || !sourceNames.has(item.serverId) || !matches(item.title, item.year)) return []
    if (isKidsMode && !isExternalItemKidSafe(item.title, item.rating, item.overview)) return []
    const routeId = 'ms:' + item.serverId + ':' + item.id
    const ref = kind === 'movie' ? mediaServerMovieRef(item.serverId, item.id) : mediaServerSeriesRef(item.serverId, item.id)
    const isWatched = watchedRefs.has(ref)
    if (hideWatched && isWatched) return []
    return [{
      ref, to: path + encodeURIComponent(routeId), title: item.title, year: item.year, watched: isWatched,
      art: item.posterUrl ?? undefined,
      line: [item.year, sourceNames.get(item.serverId) || 'Media server', item.serverType.toUpperCase()].filter(Boolean).join(' · '),
    }]
  }).sort(compare)
  return [
    { label: 'From Your Local Media Library', rows: localRows },
    { label: 'From Your Personal Media Servers', rows: serverRows },
  ].filter(group => group.rows.length > 0)
}

const pageSize = 100

function PersonalVideoResultGroup({ group, layout }: { group: ResultGroup; layout: 'grid' | 'list' }) {
  const [limit, setLimit] = useState(pageSize)
  return (
    <section className="personal-video-results" aria-label={group.label}>
      <h2>{group.label}</h2>
      <div className="grid-posters" data-results-layout={layout}>
        {group.rows.slice(0, limit).map(row => (
          <PosterCard compactRow={layout === 'list'} key={row.ref} to={row.to} itemRef={row.ref} title={row.title}
            line={row.line} year={row.year} art={row.art} localMedia={row.localMedia}
            flag={row.watched ? <><Icon name="check" size={12} />Watched</> : undefined} />
        ))}
      </div>
      {group.rows.length > limit && (
        <button type="button" className="btn btn-secondary" onClick={() => setLimit(value => value + pageSize)}>
          Show {Math.min(pageSize, group.rows.length - limit)} more
        </button>
      )}
    </section>
  )
}

export function PersonalVideoResults({ groups, layout }: { groups: ResultGroup[]; layout: 'grid' | 'list' }) {
  return groups.map(group => <PersonalVideoResultGroup key={group.label} group={group} layout={layout} />)
}
