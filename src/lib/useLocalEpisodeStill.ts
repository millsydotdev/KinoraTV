import { useEffect, useMemo, useState, type RefObject } from 'react'
import { inNativeShell, loadLocalMediaArtwork } from './native'

/** Only the indexed current episode's native still role is admitted; never expose filesystem paths to <img>. */
export function useLocalEpisodeStill(episodeId: string | undefined, artPath: string | null | undefined, viewportRef?: RefObject<HTMLElement | null>, catalogueKey?: number | 'checking' | 'unavailable') {
  const blocked = catalogueKey === 'checking' || catalogueKey === 'unavailable'
  const owner = episodeId !== undefined && artPath !== undefined && !blocked ? JSON.stringify([episodeId, artPath, catalogueKey]) : null
  // A new generation even for A→B→A. A retained A result cannot satisfy a renewed read.
  const request = useMemo(() => owner ? { owner } : null, [owner])
  const [receipt, setReceipt] = useState<{ request: { owner: string }; src: string | null } | null>(null)
  useEffect(() => {
    if (!request || !episodeId) return
    let active = true
    const admit = (src: string | null) => { if (active) setReceipt({ request, src }) }
    const read = () => {
      if (!inNativeShell()) {
        // Browser preview has no indexed filesystem authority; only its explicit safe preview assets.
        admit(artPath && (artPath.startsWith('data:image/') || artPath.startsWith('/art/')) ? artPath : null)
      } else {
        void loadLocalMediaArtwork(episodeId, 'still', true).then(admit, () => admit(null))
      }
    }
    const target = viewportRef?.current
    if (target && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(([entry]) => {
        if (entry?.isIntersecting) { observer.disconnect(); read() }
      }, { rootMargin: '160px' })
      observer.observe(target)
      return () => { active = false; observer.disconnect() }
    }
    read()
    return () => { active = false }
  }, [request, episodeId, artPath, viewportRef])
  return { src: receipt && receipt.request === request ? receipt.src : null, checking: catalogueKey === 'checking' || Boolean(request && receipt?.request !== request) }
}
