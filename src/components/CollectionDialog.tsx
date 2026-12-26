import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../state/store'
import { useProfiles } from '../state/profiles'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { useToast } from './Toast'

export function CollectionDialog({ open, onClose, itemRef, itemTitle }: { open: boolean; onClose: () => void; itemRef: string; itemTitle: string }) {
  // Detail views keep this owner mounted while closed. Keep both hooks and
  // the native Dialog stable; its open prop alone controls presentation.
  const store = useStore()
  const toast = useToast()
  const { activeProfile } = useProfiles()
  const owner = useMemo(() => ({}), [itemRef, activeProfile.id, activeProfile.createdAt, store.demoTitles])
  const committedOwner = useRef<object | null>(null)
  const emptyDraft = () => ({ owner, name: '', error: '', membershipError: '' })
  const [draft, setDraft] = useState(emptyDraft)
  // An incoming title/profile must never render an old owner's draft, even
  // before the layout effect clears that state. A same-item close is not an
  // ownership change and therefore retains an uncommitted draft.
  const { name, error, membershipError } = draft.owner === owner ? draft : emptyDraft()
  useLayoutEffect(() => {
    committedOwner.current = owner
    setDraft(previous => previous.owner === owner ? previous : { owner, name: '', error: '', membershipError: '' })
    return () => { if (committedOwner.current === owner) committedOwner.current = null }
  }, [owner])
  const current = () => committedOwner.current === owner
  const updateDraft = (changes: Partial<Pick<typeof draft, 'name' | 'error' | 'membershipError'>>) => {
    if (!current()) return
    setDraft(previous => current() ? { ...(previous.owner === owner ? previous : emptyDraft()), ...changes } : previous)
  }
  const setError = (error: string) => updateDraft({ error })

  const create = () => {
    if (!current()) return
    const trimmed = name.trim()
    if (!trimmed) return setError('Give the collection a name.')
    if (store.library.collections.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) return setError('You already have a collection with that name.')
    if (!current()) return
    const result = store.createCollection(trimmed, [itemRef])
    if (!current()) return
    if (!result.ok) {
      if (result.reason === 'storage') setError('Could not save this collection. Check storage and try again.')
      return
    }
    toast(`Created “${trimmed}” with ${itemTitle}`)
    updateDraft({ name: '', error: '' })
  }

  return (
    <Dialog open={open} onClose={onClose} title="Add to a collection" footer={<button
      type="button"
      className="btn btn-secondary"
      onClick={(event) => {
        // Let the browser restore the opener while the dialog is mounted.
        // Dialog's native close event then notifies the React owner.
        event.currentTarget.closest('dialog')?.close()
      }}
    >Done</button>}>
      <p className="muted" style={{ marginBottom: 16 }}>Choose where {itemTitle} belongs. Collections are saved on this device.</p>
      {store.library.collections.length === 0 ? (
        <p className="faint" style={{ marginBottom: 16 }}>No collections yet. Name your first one below.</p>
      ) : (
        <ul className="collection-picks">
          {store.library.collections.map((c) => {
            const has = c.items.includes(itemRef)
            return (
              <li key={c.id}>
                <button type="button" role="checkbox" aria-checked={has} onClick={() => {
                  if (!current()) return
                  const outcome = store.setCollectionMembership(c.id, c.createdAt, itemRef, !has)
                  updateDraft({ membershipError: outcome === 'storage' ? 'Could not save the membership change. The collection is unchanged.'
                    : outcome === 'missing' ? 'This collection is no longer available.' : '' })
                }}>
                  <span className="pick-box">{has && <Icon name="check" size={16} />}</span>
                  <span className="pick-name">{c.name}</span>
                  <span className="faint">{c.items.length} {c.items.length === 1 ? 'title' : 'titles'}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {membershipError && <p className="field-error" role="alert">{membershipError}</p>}
      <form className="new-collection" onSubmit={(e) => { e.preventDefault(); create() }}>
        <label className="field" style={{ flex: 1 }}>
          <span>New collection</span>
          <input className="input" value={name} onChange={(e) => updateDraft({ name: e.currentTarget.value, error: '' })} placeholder="Collection name" maxLength={40} aria-invalid={error ? true : undefined} />
        </label>
        <button type="submit" className="btn btn-ghost">Create</button>
      </form>
      {error && <p className="field-error" role="alert">{error}</p>}
    </Dialog>
  )
}
