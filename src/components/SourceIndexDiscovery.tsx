/**
 * User-Supplied Source Index Discovery component.
 * Lets users add any GitHub repository, Markdown playlist index, JSON source manifest,
 * or playlist/guide list URL, browse its entries locally from cache, and import individual
 * playlists or XMLTV guides through Kinora's ordinary guarded import path.
 * Zero hardcoded third-party providers or channels.
 */

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icon'
import { DemoNote, StateBlock } from './ui'
import { useToast } from './Toast'
import {
  fetchGuide,
  fetchPlaylist,
  fetchSourceIndex,
  loadSourceIndexes,
  removeGuide,
  saveSourceIndexes,
  type SourceIndexEntry,
  type SourceIndexEntryKind,
} from '../lib/native'
import { addressLabel, readForPreview } from '../state/playlists'
import { readGuideForPreview } from '../state/guides'
import { useSourceImportLease } from '../state/useSourceImportLease'
import {
  filterSourceIndexEntries,
  isSourceIndexStale,
  listSourceIndexCategories,
  removeSavedSourceIndex,
  saveSourceIndex,
  uniqueImportName,
  type SavedSourceIndex,
} from '../lib/sourceIndex'
import { relative, useNow } from '../lib/time'
import { useStore } from '../state/store'

const INDEX_PAGE_SIZE = 50

export function SourceIndexDiscovery() {
  const store = useStore()
  const toast = useToast()
  const now = useNow()

  const [indexes, setIndexes] = useState<SavedSourceIndex[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [indexUrl, setIndexUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [importingUrl, setImportingUrl] = useState<string | null>(null)
  const beginSourceIndexMutation = useSourceImportLease(store.sourceEditOwner, store.canWriteSourceOwner, !store.isKidsMode)
  const [error, setError] = useState<string | null>(null)
  const [loadState, setLoadState] = useState<'checking' | 'ready' | 'unavailable' | 'desktop-required'>('checking')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [loadedOwner, setLoadedOwner] = useState<object | null>(null)
  const latestAuthority = useRef({ owner: store.sourceEditOwner, kids: store.isKidsMode, canWrite: store.canWriteSourceOwner })
  latestAuthority.current = { owner: store.sourceEditOwner, kids: store.isKidsMode, canWrite: store.canWriteSourceOwner }
  const permissionAllowed = !store.isKidsMode && store.canWriteSourceOwner()
  const ownerIndexesReady = loadedOwner === store.sourceEditOwner && loadState === 'ready'
  const sourceMutationAllowed = permissionAllowed && ownerIndexesReady

  useLayoutEffect(() => {
    let current = true
    const owner = store.sourceEditOwner
    const isCurrentMigrationOwner = () => {
      const latest = latestAuthority.current
      return current && latest.owner === owner && !latest.kids && latest.canWrite()
    }
    setLoadedOwner(null)
    setIndexes([])
    setSelectedId(null)
    setLoadState('checking')
    void loadSourceIndexes(isCurrentMigrationOwner).then((saved) => {
      if (!current) return
      if (!saved) {
        setLoadState('desktop-required')
        return
      }
      setIndexes(saved)
      setSelectedId(saved[0]?.id ?? null)
      setLoadedOwner(owner)
      setLoadState('ready')
    }).catch(() => {
      if (current) setLoadState('unavailable')
    })
    return () => { current = false }
  }, [loadAttempt, store.sourceEditOwner, store.isKidsMode, store.canWriteSourceOwner])


  const [kindFilter, setKindFilter] = useState<SourceIndexEntryKind | 'all'>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(INDEX_PAGE_SIZE)

  // A draft address can contain private provider details. Clear it before
  // painting another profile, including a new epoch of the same profile.
  useLayoutEffect(() => {
    setIndexUrl('')
    setQuery('')
    setKindFilter('all')
    setCategoryFilter('all')
    setShown(INDEX_PAGE_SIZE)
    setBusy(false)
    setImportingUrl(null)
    setError(null)
  }, [store.sourceEditOwner, store.isKidsMode])

  const activeIndex = useMemo(
    () => indexes.find((idx) => idx.id === selectedId) ?? indexes[0] ?? null,
    [indexes, selectedId],
  )

  const categories = useMemo(
    () => (activeIndex ? listSourceIndexCategories(activeIndex.entries) : []),
    [activeIndex],
  )

  const filteredEntries = useMemo(
    () =>
      activeIndex
        ? filterSourceIndexEntries(activeIndex.entries, {
            kind: kindFilter,
            category: categoryFilter,
            query,
          })
        : [],
    [activeIndex, kindFilter, categoryFilter, query],
  )

  const handleAddIndex = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = indexUrl.trim()
    if (!trimmed || !sourceMutationAllowed) return
    const lease = beginSourceIndexMutation()
    if (!lease) return
    setBusy(true)
    setError(null)
    try {
      const report = await fetchSourceIndex(trimmed)
      if (!lease.current()) return
      if (!report) {
        setError('Source index fetching requires the Kinora desktop app.')
        return
      }
      const updated = saveSourceIndex(indexes, report)
      const persisted = await saveSourceIndexes(updated, lease.current)
      if (!persisted || !lease.current()) return
      setIndexes(updated)
      const saved = updated.find((u) => u.sourceUrl.trim() === report.sourceUrl.trim())
      if (saved) setSelectedId(saved.id)
      setIndexUrl('')
      setKindFilter('all')
      setCategoryFilter('all')
      setQuery('')
      setShown(INDEX_PAGE_SIZE)
      toast(`Indexed ${report.entries.length} source(s) from ${report.title}`)
    } catch (err) {
      if (lease.current()) setError(err instanceof Error ? err.message : 'Kinora could not read this source index.')
    } finally {
      const current = lease.current()
      lease.finish()
      if (current) setBusy(false)
    }
  }

  const handleRefreshIndex = async (idx: SavedSourceIndex) => {
    if (!sourceMutationAllowed) return
    const lease = beginSourceIndexMutation()
    if (!lease) return
    setBusy(true)
    setError(null)
    try {
      const report = await fetchSourceIndex(idx.sourceUrl)
      if (!lease.current()) return
      if (!report) {
        setError('Source index refresh requires the Kinora desktop app.')
        return
      }
      const updated = saveSourceIndex(indexes, report)
      const saved = await saveSourceIndexes(updated, lease.current)
      if (!saved || !lease.current()) return
      setIndexes(updated)
      toast(`Refreshed ${report.title} (${report.entries.length} entries)`)
    } catch (err) {
      if (lease.current()) setError(err instanceof Error ? err.message : 'Could not refresh this source index.')
    } finally {
      const current = lease.current()
      lease.finish()
      if (current) setBusy(false)
    }
  }

  const handleRemoveIndex = async (id: string) => {
    if (!sourceMutationAllowed) return
    const lease = beginSourceIndexMutation()
    if (!lease) return
    setBusy(true)
    setError(null)
    try {
      const next = removeSavedSourceIndex(indexes, id)
      const saved = await saveSourceIndexes(next, lease.current)
      if (!saved || !lease.current()) return
      setIndexes(next)
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null)
      }
      toast('Removed source index')
    } catch (err) {
      if (lease.current()) setError(err instanceof Error ? err.message : 'Could not remove this source index.')
    } finally {
      const current = lease.current()
      lease.finish()
      if (current) setBusy(false)
    }
  }

  const handleImportEntry = async (entry: SourceIndexEntry) => {
    if (!activeIndex || !sourceMutationAllowed) return
    const lease = beginSourceIndexMutation()
    if (!lease) return
    setImportingUrl(entry.url)
    let guideId: string | null = null
    let preserveCache = false
    let publication:string|undefined
    const taken = [...store.playlists, ...store.guides, ...store.sources, ...store.xtreamSources].map(row => row.name)
    const refusal = (uncertain: boolean) => {
      if (lease.current()) toast(uncertain ? 'The source save could not be verified. Restart Kinora before retrying.' : 'The source could not be saved. Try again.')
    }
    try {
      if (entry.kind === 'guide') {
        const existingGuide = store.guides.find((g) => g.url === entry.url)
        if (existingGuide) {
          if (lease.current()) toast(`Guide already imported as ${existingGuide.name}`)
          return
        }
        const name = uniqueImportName(entry.name, activeIndex.title, taken)
        guideId = `gd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        const id = guideId
        const result = await readGuideForPreview(async()=>{const summary=await fetchGuide(id,entry.url);publication=summary?.publication;return summary}, async () => ({ matched: 0, wanted: 0 }))
        if (!lease.current()) return
        if ('error' in result) { toast(result.error); return }
        // Once native admission starts, an unexpected failure may still own the
        // cache. Only an explicit safe refusal permits deletion.
        preserveCache = true
        const receipt = await store.addCheckedGuide(id, {
          name, origin: 'url', url: entry.url, label: addressLabel(entry.url),
          playlists: store.playlists.map((p) => p.id),
        }, result.summary, lease.current)
        preserveCache = receipt.status !== 'failed'
        if (receipt.status !== 'saved') { refusal(receipt.status === 'uncertain'); return }
        if (lease.current()) toast(`Imported EPG guide: ${name}`)
      } else {
        const existingPlaylist = store.playlists.find((p) => p.url === entry.url)
        if (existingPlaylist) {
          if (lease.current()) toast(`Playlist already imported as ${existingPlaylist.name}`)
          return
        }
        const name = uniqueImportName(entry.name, activeIndex.title, taken)
        const result = await readForPreview(() => fetchPlaylist(entry.url))
        if (!lease.current()) return
        if ('error' in result) { toast(result.error); return }
        const receipt = await store.addCheckedPlaylist({ name, origin: 'url', url: entry.url, label: addressLabel(entry.url) }, result.report, lease.current)
        if (receipt.status !== 'saved') { refusal(receipt.status === 'uncertain'); return }
        if (lease.current()) toast(`Imported playlist: ${name}`)
      }
    } catch {
      if (lease.current()) toast('The source could not be confirmed. Check saved sources before retrying.')
    } finally {
      // A stale/failed preview owns only this unique generated guide ID.
      if (guideId && !preserveCache) await removeGuide(guideId,publication).catch(() => undefined)
      const current = lease.current()
      lease.finish()
      if (current) setImportingUrl(null)
    }
  }

  return (
    <div className="discovery source-index-discovery">
      <DemoNote>
        Kinora ships with zero hardcoded third-party playlists or channel lists. Paste any GitHub
        repository URL, raw Markdown index, JSON source manifest, or M3U/XMLTV directory you trust
        to browse and import entries on demand. Nothing is fetched until you choose it.
      </DemoNote>

      <form
        className="source-index-form"
        onSubmit={handleAddIndex}
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}
      >
        {!permissionAllowed && (
          <p className="muted" role="note" style={{ flexBasis: '100%', margin: 0 }}>
            {store.isKidsMode
              ? 'Source indexes are read-only in Kids Mode. Switch to an adult profile to add, refresh, remove, or import sources.'
              : 'Source index changes require the current profile’s source-edit permission.'}
          </p>
        )}
        <label className="sr-only" htmlFor="source-index-url-input">
          Source index URL (GitHub repo, Markdown index, or JSON manifest)
        </label>
        <input
          id="source-index-url-input"
          type="url"
          className="input"
          style={{ flex: '1 1 320px' }}
          placeholder="https://github.com/owner/repo or https://example.com/index.json"
          value={indexUrl}
          onChange={(e) => setIndexUrl(e.target.value)}
          disabled={busy || !sourceMutationAllowed}
          required
        />
        <button type="submit" className="btn btn-primary btn-small" disabled={busy || !sourceMutationAllowed || loadState !== 'ready' || !indexUrl.trim()}>
          <Icon name="plus" size={16} />
          {busy ? 'Reading Index...' : 'Add Source Index'}
        </button>
      </form>

      {error && (
        <p className="field-error" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </p>
      )}

      {indexes.length > 0 && (
        <div
          className="source-index-tabs"
          role="tablist"
          aria-label="Saved source indexes"
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}
        >
          {indexes.map((idx) => (
            <button
              key={idx.id}
              type="button"
              role="tab"
              aria-selected={activeIndex?.id === idx.id}
              className={`chip${activeIndex?.id === idx.id ? ' is-active' : ''}`}
              onClick={() => {
                setSelectedId(idx.id)
                setKindFilter('all')
                setCategoryFilter('all')
                setQuery('')
                setShown(INDEX_PAGE_SIZE)
              }}
            >
              <span>{idx.title}</span>
              <span className="faint tnum"> ({idx.entries.length})</span>
            </button>
          ))}
        </div>
      )}

      {loadState === 'checking' ? (
        <p role="status">Checking saved source indexes…</p>
      ) : loadState === 'unavailable' ? (
        <StateBlock icon="radar" title="Saved source indexes could not be read" action={
          <button type="button" className="btn btn-secondary" onClick={() => {
            setLoadState('checking')
            setLoadAttempt((attempt) => attempt + 1)
          }}>Retry reading indexes</button>
        }>
          Your previously saved indexes were not changed.
        </StateBlock>
      ) : loadState === 'desktop-required' ? (
        <StateBlock icon="radar" title="Source indexes require the Kinora desktop app">
          The browser preview cannot read saved indexes or import their entries.
        </StateBlock>
      ) : !activeIndex ? (
        <StateBlock icon="radar" title="No source indexes added yet">
          Paste a GitHub repository URL, Markdown playlist index, or JSON source manifest above to
          browse playlists and XMLTV guides locally without hardcoding any third-party provider.
        </StateBlock>
      ) : (
        <>
          <div className="catalogue-bar" role="status">
            <span className="faint">
              {activeIndex.entries.length} entries · cached {relative(activeIndex.fetchedAt, now)}
              {isSourceIndexStale(activeIndex, now) ? ' (update recommended)' : ''}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => void handleRefreshIndex(activeIndex)}
                disabled={busy || !sourceMutationAllowed}
              >
                <Icon name="refresh" size={15} />
                Refresh index
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => handleRemoveIndex(activeIndex.id)}
                disabled={busy || !sourceMutationAllowed}
              >
                <Icon name="trash" size={15} />
                Remove
              </button>
            </div>
          </div>

          <div className="catalogue-filters" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <div className="chips" role="group" aria-label="Filter entry type">
              {(['all', 'playlist', 'guide'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`chip${kindFilter === k ? ' is-active' : ''}`}
                  aria-pressed={kindFilter === k}
                  onClick={() => {
                    setKindFilter(k)
                    setShown(INDEX_PAGE_SIZE)
                  }}
                >
                  {k === 'all' ? 'All' : k === 'playlist' ? 'Playlists' : 'EPG Guides'}
                </button>
              ))}
            </div>

            {categories.length > 1 && (
              <select
                className="input"
                aria-label="Filter by category"
                style={{ width: 'auto', minWidth: 150 }}
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value)
                  setShown(INDEX_PAGE_SIZE)
                }}
              >
                <option value="all">All categories ({categories.length})</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            )}

            <label className="field catalogue-search" style={{ flex: '1 1 200px', marginBottom: 0 }}>
              <span className="sr-only">Search index entries</span>
              <input
                className="input"
                type="search"
                value={query}
                placeholder="Search playlists or guides..."
                onChange={(e) => {
                  setQuery(e.target.value)
                  setShown(INDEX_PAGE_SIZE)
                }}
              />
            </label>
          </div>

          {filteredEntries.length === 0 ? (
            <p className="muted" role="status">
              No entries match your current filter.
            </p>
          ) : (
            <>
              {importingUrl && <p className="faint" role="status">Import in progress. Wait before importing another source.</p>}
              <ul className="source-list">
                {filteredEntries.slice(0, shown).map((entry) => {
                  const alreadyImported =
                    entry.kind === 'guide'
                      ? store.guides.some((g) => g.url === entry.url)
                      : store.playlists.some((p) => p.url === entry.url)
                  const isImporting = importingUrl === entry.url
                  return (
                    <li key={entry.id} className="source-row">
                      <div className="source-main" style={{ cursor: 'default' }}>
                        <Icon name={entry.kind === 'guide' ? 'guide' : 'live'} size={18} />
                        <span className="cell-stack">
                          <strong>{entry.name}</strong>
                          <span className="faint">
                            {entry.kind === 'guide' ? 'XMLTV Guide' : 'M3U Playlist'} · {entry.category}
                            {entry.channels != null ? ` · ${entry.channels} channels` : ''}
                          </span>
                        </span>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-small ${alreadyImported ? 'btn-ghost' : 'btn-secondary'}`}
                        disabled={alreadyImported || !sourceMutationAllowed || busy}
                        aria-disabled={!alreadyImported && importingUrl !== null ? true : undefined}
                        aria-busy={isImporting || undefined}
                        onClick={() => void handleImportEntry(entry)}
                      >
                        <Icon name={alreadyImported ? 'check' : 'plus'} size={15} />
                        {alreadyImported ? 'Imported' : isImporting ? 'Importing...' : 'Import'}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {filteredEntries.length > shown && (
                <button
                  type="button"
                  className="btn btn-secondary catalogue-more"
                  onClick={() => setShown((n) => n + INDEX_PAGE_SIZE)}
                >
                  Show {Math.min(INDEX_PAGE_SIZE, filteredEntries.length - shown)} more of {filteredEntries.length - shown}
                </button>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
