import { useCallback, useMemo, useRef, useState } from 'react'
import { curatedSeries } from '../data/catalog'
import { getCustomArtwork } from '../state/customArtwork'
import type { RenderedArtwork } from '../components/ui'

/** Only an exact authored sample episode may borrow its own existing series
 * illustration. Never use provider/local/unknown identities or infer a still. */
export function sampleSeriesArtworkForRef(ref?: string): string | undefined {
  const match = ref?.match(/^episode:([^:/]+)\/([^:/]+)$/)
  if (!match) return undefined
  const series = curatedSeries.find(item => item.id === match[1])
  if (!series || !series.seasons.some(season => season.some(episode => episode.id === match[2] && episode.seriesId === series.id))) return undefined
  return /^\/art\/[a-z0-9-]+\.jpg$/.test(series.art) ? series.art : undefined
}

export function useSampleEpisodeArtwork(ref: string | undefined, src: string | null | undefined, candidates: string[] | undefined) {
  const fallback = sampleSeriesArtworkForRef(ref)
  const custom = fallback && ref ? getCustomArtwork(ref, 'episode-still')?.dataUrl : undefined
  const primary = fallback ? [...new Set([src, ...(candidates ?? [])].filter((value): value is string => Boolean(value && value !== fallback)))] : []
  const key = JSON.stringify([ref, fallback, custom, primary])
  const request = useMemo(() => ({ key }), [key])
  const activeRequest = useRef(request)
  activeRequest.current = request
  const [receipt, setReceipt] = useState<{request: {key: string}; result: RenderedArtwork} | null>(null)
  const remember = useCallback((result: RenderedArtwork) => {
    if (activeRequest.current === request) setReceipt({ request, result })
  }, [request])
  const result = receipt?.request === request ? receipt.result : undefined
  const role = !fallback ? undefined : result?.status === 'loaded' ?
    result.sourceUrl === fallback && custom !== fallback ? 'series-fallback' : undefined :
    result?.status === 'unavailable' ? 'unavailable' : 'loading'
  const label = role === 'series-fallback' ? 'Series art · Still unavailable' : role === 'unavailable' ? 'Still unavailable' : role === 'loading' ? 'Checking episode art' : undefined
  return {
    fallback, role, label, key: fallback ? key : undefined,
    src: fallback ? primary[0] ?? fallback : src ?? '',
    candidates: fallback ? [...primary, fallback] : candidates,
    onArtworkState: fallback ? remember : undefined,
  }
}
