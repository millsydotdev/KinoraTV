import { useMemo, useSyncExternalStore } from 'react'
import { getStalkerRevision, loadStalkerVodItems, subscribeStalkerRevision } from './stalker'

/** One revision-bound owner snapshot for every full catalogue consumer. */
export function useOwnedStalkerVodItems() {
  const revision = useSyncExternalStore(subscribeStalkerRevision, getStalkerRevision, getStalkerRevision)
  return useMemo(() => loadStalkerVodItems(), [revision])
}
