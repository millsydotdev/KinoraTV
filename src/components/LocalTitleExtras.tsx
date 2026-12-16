import { useId, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { localMovieRef, localSeriesRef } from '../data/refs'
import type { LocalMovie } from '../lib/native'
import { useLocalMedia } from '../state/localMedia'
import './LocalTitleExtras.css'

type ExtraLink = { id: string; libraryId: string; title: string }
type ExtraMap = Record<string, unknown>
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readLinks(storageKey: string): ExtraMap {
  const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
  if (!isRecord(value)) throw new Error('Invalid extra links')
  return value
}

function linksFor(map: ExtraMap, owner: string): ExtraLink[] {
  const list = map[owner]
  if (list === undefined) return []
  if (!Array.isArray(list) || !list.every((link): link is ExtraLink =>
    isRecord(link) && typeof link.id === 'string' && typeof link.libraryId === 'string' && typeof link.title === 'string'
  )) throw new Error('Invalid title extra links')
  return list
}

const identity = (item: { id: string; libraryId: string }) => JSON.stringify([item.libraryId, item.id])

type Props = { profileId: string; kidsMode: boolean; ownerRef: string; libraryId: string }

export function LocalTitleExtras({ profileId, kidsMode, ownerRef, libraryId }: Props) {
  if (kidsMode) return null
  const owner = JSON.stringify([libraryId, ownerRef])
  // Also suffix the default profile, so the existing profile deletion path removes its links.
  const storageKey = 'kinora.local_title_extras.v1.' + profileId
  return <ExtraLinks key={JSON.stringify([storageKey, owner])} storageKey={storageKey} owner={owner} ownerRef={ownerRef} libraryId={libraryId} />
}

function ExtraLinks({ storageKey, owner, ownerRef, libraryId }: { storageKey: string; owner: string; ownerRef: string; libraryId: string }) {
  const { catalogue, libraries, catalogueStatus, catalogueHasReceipt, librariesStatus } = useLocalMedia()
  const listId = useId()
  const [saved, setSaved] = useState<ExtraLink[] | null>(() => {
    try {
      return linksFor(readLinks(storageKey), owner)
    } catch {
      return null
    }
  })
  const [editing, setEditing] = useState(false)
  const [query, setQuery] = useState('')
  const [choice, setChoice] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const isReady = catalogueHasReceipt && catalogueStatus === 'ready' && librariesStatus === 'ready'
  const isChecking = catalogueStatus === 'checking' || librariesStatus === 'checking'
  const waitingLabel = isChecking ? 'Checking local library…' : 'Local library unavailable'
  const { uniqueParent, movieByIdentity, counts, libraryNames } = useMemo(() => {
    const libraryNames = new Map(libraries.map(library => [library.id, library.name]))
    const parents = ownerRef.startsWith('local-movie:')
      ? catalogue.movies.filter(movie => localMovieRef(movie.id) === ownerRef)
      : catalogue.series.filter(series => localSeriesRef(series.id) === ownerRef)
    const uniqueParent = isReady && parents.length === 1 && parents[0]?.libraryId === libraryId && libraryNames.has(libraryId)
    const movieByIdentity = new Map<string, LocalMovie>()
    const counts = new Map<string, number>()
    // The Player/kstream ref uses the bare ID, so even a valid pair is ambiguous if the ID is shared.
    if (uniqueParent) {
      for (const movie of catalogue.movies) counts.set(movie.id, (counts.get(movie.id) ?? 0) + 1)
      for (const movie of catalogue.movies) {
        if (counts.get(movie.id) === 1 && libraryNames.has(movie.libraryId)) movieByIdentity.set(identity(movie), movie)
      }
    }
    return { uniqueParent, movieByIdentity, counts, libraryNames }
  }, [isReady, catalogue, libraries, ownerRef, libraryId])
  const eligible = editing && saved && uniqueParent && query.trim() ? [...movieByIdentity.values()]
    .filter(movie => localMovieRef(movie.id) !== ownerRef)
    .filter(movie => movie.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .filter(movie => !saved.some(link => identity(link) === identity(movie)))
    .sort((a, b) => a.title.localeCompare(b.title) || identity(a).localeCompare(identity(b))) : []
  const shown = eligible.slice(0, 30)
  const chosen = shown.find(movie => identity(movie) === choice)
  const localLabel = (movie: LocalMovie) => [libraryNames.get(movie.libraryId), movie.filePath.replace(/.*[\\/]/, '')].filter(Boolean).join(' · ')
  const optionLabel = (movie: LocalMovie) => [movie.title, localLabel(movie)].filter(Boolean).join(' · ')
  const linkedTitleCounts = new Map<string, number>()
  for (const item of saved ?? []) {
    const title = movieByIdentity.get(identity(item))?.title ?? item.title
    linkedTitleCounts.set(title, (linkedTitleCounts.get(title) ?? 0) + 1)
  }
  const labelCounts = new Map<string, number>()
  for (const movie of shown) {
    const label = optionLabel(movie)
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
  }

  const change = (nextLinks: (current: ExtraLink[]) => ExtraLink[], message: string) => {
    if (!uniqueParent) return
    setError('')
    setNotice('')
    try {
      // Reread at user action time; never rewrite another title or an unreadable owner list.
      const map = readLinks(storageKey)
      const next = nextLinks(linksFor(map, owner))
      if (next.length > 0) map[owner] = next
      else delete map[owner]
      localStorage.setItem(storageKey, JSON.stringify(map))
      setSaved(next)
      setNotice(message)
    } catch {
      setError('Could not save extras. Your current links have not changed.')
    }
  }

  return (
    <details className="local-title-extras">
      <summary className="title-m">Extras</summary>
      {!isReady ? <p role="status">{waitingLabel}{isChecking ? '' : '.'} Saved links are retained.</p>
        : !uniqueParent ? <p role="status">Extras are unavailable because this title cannot be confirmed in one local library.</p>
        : saved === null ? <p role="alert">Saved extras could not be read.</p> : (
        <>
          {saved.length === 0 && <p>No bonus videos linked for this profile.</p>}
          {saved.length > 0 && (
            <ul className="local-title-extras-list" aria-label="Linked bonus videos">
              {saved.map(link => {
                const key = identity(link)
                const movie = movieByIdentity.get(key)
                const title = movie?.title ?? link.title
                const detail = movie ? localLabel(movie) : libraryNames.get(link.libraryId)
                const suffix = (linkedTitleCounts.get(title) ?? 0) > 1 && detail ? ' · ' + detail : ''
                return (
                  <li key={key} className="local-title-extra-row">
                    <div className="local-title-extra-info">
                      {movie ? (
                        <Link className="btn btn-secondary" aria-label={'Play extra: ' + title + suffix}
                          to={'/watch/' + encodeURIComponent(localMovieRef(movie.id))}>Play extra: {title}</Link>
                      ) : (
                        <span>{title}: {(counts.get(link.id) ?? 0) > 1 ? 'Conflicting local video identity' : 'Not in current local library'}</span>
                      )}
                      {detail && <small>{detail}</small>}
                    </div>
                    {editing && <button type="button" className="btn btn-ghost"
                      aria-label={'Unlink ' + title + suffix}
                      onClick={() => change(rows => rows.filter(row => identity(row) !== key), 'Bonus video unlinked. The file has not changed.')}>Unlink {title}</button>}
                  </li>
                )
              })}
            </ul>
          )}
          <button type="button" className="btn btn-ghost" aria-expanded={editing} aria-controls={listId} onClick={() => setEditing(value => !value)}>
            Manage local extras
          </button>
          <div id={listId} hidden={!editing}>
            <p>Choose a video you’ve added to Local Media. This links the video to this title without changing the original file.</p>
            <form onSubmit={event => {
                event.preventDefault()
                if (!chosen) return
                change(rows => rows.some(row => identity(row) === choice) ? rows : [...rows, {
                  id: chosen.id, libraryId: chosen.libraryId, title: chosen.title,
                }], 'Bonus video linked to this title.')
              }}>
                <label className="field">
                  <span>Find local bonus video</span>
                  <input type="search" className="input" value={query} onChange={event => { setQuery(event.currentTarget.value); setChoice('') }} />
                </label>
                {query.trim() && shown.length === 0 && <p>No matching unlinked local videos.</p>}
                {eligible.length > shown.length && <p>Showing the first 30 matches. Narrow your search to find another video.</p>}
                {shown.length > 0 && (
                  <label className="field">
                    <span>Local bonus video</span>
                    <select className="input" value={choice} onChange={event => setChoice(event.currentTarget.value)}>
                      <option value="">Choose a video</option>
                      {shown.map(movie => {
                        const label = optionLabel(movie)
                        return <option value={identity(movie)} key={identity(movie)}>
                          {(labelCounts.get(label) ?? 0) > 1 ? label + ' · ' + movie.filePath : label}
                        </option>
                      })}
                    </select>
                  </label>
                )}
                <button type="submit" className="btn btn-secondary" disabled={!chosen}>Link bonus video</button>
            </form>
          </div>
          {notice && <p role="status">{notice}</p>}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </details>
  )
}
