import { useEffect, useMemo, useState } from 'react'
import { findSavedVideo, parseSavedVideoRef } from '../lib/downloadPlayback'
import { getDownloads, type DownloadItem } from '../lib/native'

type SavedVideoLookup =
  | { status: 'not-offline' | 'restricted' | 'loading' | 'unavailable' }
  | { status: 'ready'; item: DownloadItem }

export function useSavedVideo(ref: string, profileId: string, allowed: boolean): SavedVideoLookup {
  const scope = useMemo(() => ({ ref, profileId, allowed }), [ref, profileId, allowed])
  const isOffline = ref.startsWith('download:')
  const [result, setResult] = useState<{ scope: typeof scope; item: DownloadItem | null } | null>(null)
  useEffect(() => {
    if (!isOffline || !scope.allowed || !parseSavedVideoRef(scope.ref)) return
    let superseded = false
    const complete = (item: DownloadItem | null) => {
      if (!superseded) setResult({ scope, item })
    }
    void getDownloads(true).then((items) => complete(findSavedVideo(scope.ref, items)), () => complete(null))
    return () => { superseded = true }
  }, [isOffline, scope])

  if (!isOffline) return { status: 'not-offline' }
  if (!allowed) return { status: 'restricted' }
  if (!parseSavedVideoRef(ref)) return { status: 'unavailable' }
  if (result?.scope !== scope) return { status: 'loading' }
  return result.item ? { status: 'ready', item: result.item } : { status: 'unavailable' }
}
