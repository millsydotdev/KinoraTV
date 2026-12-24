import { useRef, useState } from 'react'
import { useStore } from '../state/store'
import { useToast } from './Toast'

type SavedList = 'watchlist' | 'favourites'

/** UI feedback belongs to an admitted owner mutation, not merely a dispatched click. */
export function useSavedMembershipAction() {
  const store = useStore()
  const toast = useToast()
  const unavailable = store.libraryAccess === 'unavailable'
  const pending = useRef(new Set<string>())
  const [pendingKeys, setPendingKeys] = useState<string[]>([])
  const keyFor = (list: SavedList, ref: string) => JSON.stringify([store.activeProfile.id, store.demoTitles, list, ref])
  const isPending = (list: SavedList, ref: string) => pendingKeys.includes(keyFor(list, ref))

  const change = (list: SavedList, ref: string, include: boolean, success?: string, offerUndo = false) => {
    if (unavailable) { toast('Library access is unavailable. Retry access before making changes.'); return 'storage' as const }
    const key = keyFor(list, ref)
    if (pending.current.has(key)) return 'pending' as const
    const result = store.setSavedMembershipChecked(list, ref, include)
    if (result.status === 'saved') {
      if (offerUndo && success) {
        const label = list === 'watchlist' ? 'Watchlist' : 'Favourites'
        toast(success, {
          label: 'Undo',
          run: () => {
            if (result.undo() === 'saved') toast(`${label} change undone.`)
            else toast(`Could not undo this ${list} change. Your current list is unchanged.`)
          },
        })
      } else if (success) toast(success)
    } else if (result.status === 'storage' || result.status === 'stale') {
      toast(`Could not update your ${list}. Your previous selection is unchanged.`)
    } else if (result.status === 'paired-unavailable') {
      toast('Could not reach the paired library. Check your connection and try again.')
    } else if (result.status === 'paired-busy') {
      toast('A change for this paired list item is already awaiting confirmation.')
    } else if (result.status === 'paired-pending') {
      pending.current.add(key)
      setPendingKeys([...pending.current])
      // Menu actions close immediately, so the status is visible outside that menu too.
      toast('Paired library change requested. Waiting for confirmation.')
      void result.completion.then((receipt) => {
        if (receipt === 'accepted') toast('Paired server accepted the request. Storage confirmation is unavailable.')
        else if (receipt === 'failed') toast('Could not confirm the paired-server change. Check the list and try again.')
        else if (receipt === 'busy') toast('A change for this paired list item is already awaiting confirmation.')
      }).catch(() => {
        toast('Could not confirm the paired-server change. Check the list and try again.')
      }).finally(() => {
        pending.current.delete(key)
        setPendingKeys([...pending.current])
      })
    }
    return result.status
  }
  const batchKey = (list: SavedList) => keyFor(list, '@batch')
  const isBatchPending = (list: SavedList) => pendingKeys.includes(batchKey(list))
  const changeBatch = (list: SavedList, refs: readonly string[], include: boolean, offerUndo = false) => {
    if (unavailable) { toast('Library access is unavailable. Retry access before making changes.'); return { confirmed: [] as string[] } }
    const key = batchKey(list)
    if (pending.current.has(key)) return { confirmed: [] as string[] }
    const result = store.setSavedMembershipBatchChecked(list, refs, include)
    if (result.status === 'saved') {
      const count = result.changed.length
      const message = `${include ? 'Added' : 'Removed'} ${count} item${count === 1 ? '' : 's'} ${include ? 'to' : 'from'} ${list}`
      if (offerUndo) {
        toast(message, { label:'Undo', run: () => {
          const outcome = result.undo()
          if (outcome.restored) toast(`Undid changes to ${outcome.restored} item${outcome.restored === 1 ? '' : 's'} in ${list}.`)
          if (outcome.skipped) toast(`Could not undo ${outcome.skipped} item${outcome.skipped === 1 ? '' : 's'}. Remaining selections are unchanged.`)
        } })
      } else toast(message)
      return { confirmed: [...result.changed, ...result.unchanged] }
    }
    if (result.status === 'unchanged') return { confirmed: result.unchanged }
    if (result.status === 'paired-pending') {
      pending.current.add(key)
      setPendingKeys([...pending.current])
      toast('Paired library requests are in progress. Waiting for confirmation.')
      void result.completion.then(receipt => {
        if (receipt.stale) return
        if (receipt.accepted.length) toast(`Paired server accepted ${receipt.accepted.length} request${receipt.accepted.length === 1 ? '' : 's'}. Storage confirmation is unavailable.`)
        if (receipt.unchanged.length) toast(`${receipt.unchanged.length} selected item${receipt.unchanged.length === 1 ? ' was' : 's were'} already in the requested state.`)
        if (receipt.unconfirmed.length) toast(`Could not confirm ${receipt.unconfirmed.length} paired library request${receipt.unconfirmed.length === 1 ? '' : 's'}. Check the list and try again.`)
      }).catch(() => {
        toast('Could not confirm the paired library requests. Check the list and try again.')
      }).finally(() => {
        pending.current.delete(key)
        setPendingKeys([...pending.current])
      })
    } else if (result.status === 'paired-limit') toast('Select 100 or fewer items for each paired library batch.')
    else if (result.status === 'paired-busy') toast('Paired library requests are already awaiting confirmation.')
    else if (result.status === 'paired-unavailable') toast('Could not reach the paired library. Check your connection and try again.')
    else toast(`Could not update your ${list}. Your previous selection is unchanged.`)
    return { confirmed: [] as string[] }
  }
  return { change, isPending, changeBatch, isBatchPending, unavailable }
}
