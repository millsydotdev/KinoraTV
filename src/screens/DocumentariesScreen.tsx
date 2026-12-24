import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { PosterCard } from '../components/Tiles'
import { genreEntryHref, useGenreCatalogue, type GenreMediaEntry } from '../lib/useGenreCatalogue'
import { useStore } from '../state/store'
import './DocumentariesScreen.css'

const PAGE_LENGTH = 18

function DocumentaryShelf({ name, items }: { name: string; items: GenreMediaEntry[] }) {
  const [limit, setLimit] = useState(PAGE_LENGTH)
  if (!items.length) return null
  return (
    <section className="documentary-shelf" aria-label={name}>
      <div className="documentary-shelf-head">
        <h2>{name}</h2>
        <span className="faint">{items.length} {items.length === 1 ? 'title' : 'titles'}</span>
      </div>
      <div className="documentary-shelf-grid">
        {items.slice(0, limit).map((item) => (
          <PosterCard key={item.ref} to={genreEntryHref(item)} title={item.title}
            art={item.posterUrl ?? undefined} artworkKey={item.artworkKey ?? undefined} itemRef={item.itemRef}
            year={typeof item.year === 'number' ? item.year : undefined} line={item.year ? String(item.year) : undefined} />
        ))}
      </div>
      {limit < items.length && <button type="button" className="btn btn-secondary"
        onClick={(event) => {
          const shelf = event.currentTarget.closest('section')
          setLimit((previous) => previous + PAGE_LENGTH)
          requestAnimationFrame(() => shelf?.querySelectorAll<HTMLElement>('[data-rail-primary]')[limit]?.focus())
        }}>Show more {name.toLocaleLowerCase()}</button>}
    </section>
  )
}

export function DocumentariesScreen() {
  const store = useStore()
  const catalogue = useGenreCatalogue()
  const [query, setQuery] = useState('')
  const connected = useMemo(() => new Set(store.xtreamSources
    .filter((source) => source.connected && source.enabled !== false).map((source) => source.id)), [store.xtreamSources])
  const documentaries = useMemo(() => catalogue.getEntriesForGenre('documentary').filter((item) => {
    if (item.mediaType !== 'movies' && item.mediaType !== 'series') return false
    if (!item.id.startsWith('xt:')) return true
    const sourceId = item.id.split(':', 3)[1]
    return Boolean(sourceId && (sourceId === 'kinora-server' || connected.has(sourceId)))
  }).sort((a, b) => a.title.localeCompare(b.title)), [catalogue, connected])
  const needle = query.trim().toLocaleLowerCase()
  const results = documentaries.filter((item) => !needle ||
    [item.title, item.overview, item.year].some((value) => String(value ?? '').toLocaleLowerCase().includes(needle)))
  const film = results.filter((item) => item.mediaType === 'movies')
  const television = results.filter((item) => item.mediaType === 'series')
  const featured = !needle ? documentaries.find((item) => item.overview?.trim()) ?? documentaries[0] : undefined

  return (
    <>
      <PageHeader title="Documentaries" />
      <div className="page documentary-page">
        <section className="documentary-intro" aria-label="Documentary collection">
          <div>
            <span className="documentary-kicker">Factual film and television</span>
            <h2>{featured?.title ?? 'Documentary collection'}</h2>
            <p>{featured?.overview || 'Browse documentary films and series already available in your catalogue.'}</p>
            {featured && <Link className="btn btn-primary" to={genreEntryHref(featured)}>View {featured.mediaType === 'movies' ? 'film' : 'series'} details</Link>}
          </div>
          {featured && <PosterCard to={genreEntryHref(featured)} title={featured.title}
            art={featured.posterUrl ?? undefined} artworkKey={featured.artworkKey ?? undefined}
            itemRef={featured.itemRef} hideCaption />}
        </section>
        <div className="documentary-controls">
          {documentaries.length > 0 && <label><span>Find a documentary</span>
            <input className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>}
          <Link className="btn btn-secondary" to="/sources?tab=discovery&amp;media=documentaries"><Icon name="sources" size={16} /> Find documentary sources</Link>
        </div>
        {results.length > 0 ? <>
          <DocumentaryShelf key={`films:${needle}`} name="Documentary films" items={film} />
          <DocumentaryShelf key={`series:${needle}`} name="Documentary series" items={television} />
        </> : (
          <section className="documentary-empty material-surface" data-material-surface="content" aria-label="Documentary results">
            <p role="status">{needle ? 'No documentaries match this search.' : 'No documentary films or series are available in your connected sources.'}</p>
            {needle && <button type="button" className="btn btn-secondary" onClick={(event) => {
              setQuery('')
              event.currentTarget.closest('.documentary-page')?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
            }}>Clear search</button>}
            {!needle && <Link className="btn btn-secondary" to="/sources?tab=active">Manage connected sources</Link>}
          </section>
        )}
      </div>
    </>
  )
}
