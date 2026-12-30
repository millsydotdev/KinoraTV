import { PrismLayeredSearch, type PrismSearchLayer } from './PrismLayeredSearch'

// Deterministic first-party sample catalog. It mirrors GlassSearch's layered,
// local plus delayed-layer contract without using the reference demo's data or network.
const layers: PrismSearchLayer[] = [
  { id: 'films', label: 'Films', icon: 'film', items: [
    { id: 'low-orbit', label: 'Low Orbit', description: 'Authored sample film' },
    { id: 'night-film', label: 'Night Lines', description: 'Authored sample film' },
  ] },
  { id: 'series', label: 'Series', icon: 'series', items: [
    { id: 'night-series', label: 'Night Lines', description: 'Authored sample series' },
    { id: 'ocean-scenes', label: 'Ocean Scenes', description: 'Authored sample series' },
  ] },
  { id: 'library', label: 'Library', icon: 'library', search: async (query, signal) => {
    await new Promise<void>(resolve => {
      const timer = window.setTimeout(resolve, 250)
      signal.addEventListener('abort', () => { window.clearTimeout(timer); resolve() }, { once: true })
    })
    if (signal.aborted) return []
    return [{ id: 'night-list', label: 'Night listening list' }, { id: 'ocean-list', label: 'Ocean collection' }]
      .filter(item => item.label.toLowerCase().includes(query.toLowerCase()))
  } },
  { id: 'actions', label: 'Actions', icon: 'settings', items: [
    { id: 'night-mode', label: 'Night mode', keywords: ['dark'] },
    { id: 'manage-sources', label: 'Manage sources', keywords: ['library'] },
  ] },
]

export function LabSearchParityFixture() {
  return <section className="kp-parity-search-fixture" aria-label="Layered Search specimen">
    <PrismLayeredSearch label="Search" placeholder="Search" layers={layers} limit={3}
      onAction={() => { /* Safe local comparison fixture: selecting a result has no external effect. */ }} />
  </section>
}
