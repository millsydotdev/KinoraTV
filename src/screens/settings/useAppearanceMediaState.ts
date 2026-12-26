import { useLayoutEffect, useState } from 'react'

const queries = [
  '(prefers-color-scheme: dark)',
  '(forced-colors: active)',
  '(prefers-contrast: more)',
  '(prefers-reduced-transparency: reduce)',
] as const

function currentQueries(): Array<MediaQueryList | undefined> {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return queries.map(() => undefined)
  return queries.map((query) => {
    try { return window.matchMedia(query) } catch { return undefined }
  })
}

function snapshot(lists: Array<MediaQueryList | undefined>): number {
  return lists.reduce((bits, query, index) => {
    try { return bits | (query?.matches === true ? 1 << index : 0) } catch { return bits }
  }, 0)
}

/** Subscribe once per actual media query. Keep callbacks distinct and inert
 * after retirement; old WebViews with a paired legacy listener also work. */
function listen(query: MediaQueryList, publish: () => void): () => void {
  if (typeof query.addEventListener === 'function' && typeof query.removeEventListener === 'function') {
    let current = true
    const callback = () => { if (current) publish() }
    const remove = () => {
      current = false
      try { query.removeEventListener('change', callback) } catch { /* already inert */ }
    }
    try {
      query.addEventListener('change', callback)
      return remove
    } catch { remove() }
  }
  if (typeof query.addListener === 'function' && typeof query.removeListener === 'function') {
    let current = true
    const callback = () => { if (current) publish() }
    const remove = () => {
      current = false
      try { query.removeListener(callback) } catch { /* already inert */ }
    }
    try {
      query.addListener(callback)
      return remove
    } catch { remove() }
  }
  return () => {}
}

/** The Settings preview must not depend on the optical-layer hook happening
 * to produce a non-null value. A four-bit primitive changes only when an
 * actual media preference changes, not for duplicate events or object churn. */
export function useAppearanceMediaState() {
  const [bits, setBits] = useState(() => snapshot(currentQueries()))
  useLayoutEffect(() => {
    const lists = currentQueries()
    let active = true
    const publish = () => { if (active) setBits(snapshot(lists)) }
    const removers = lists.map((query) => query ? listen(query, publish) : () => {})
    // Close the render-to-subscription gap before paint.
    publish()
    return () => {
      active = false
      for (const remove of removers) remove()
    }
  }, [])
  return {
    systemTheme: (bits & 1) !== 0 ? 'dark' as const : 'light' as const,
    forcedColors: (bits & 2) !== 0,
    increasedContrast: (bits & 4) !== 0,
    systemReducedTransparency: (bits & 8) !== 0,
  }
}
