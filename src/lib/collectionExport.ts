import type { Resolved } from '../data/refs'

/** Export visible collection metadata, never private source links or opaque item references. */
export function buildCollectionExport(
  name: string,
  items: readonly Pick<Resolved, 'title' | 'kind'>[],
  visibleItemCount: number,
) {
  const stem = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '') || 'kinora'
  return {
    filename: `${stem}.kinora-collection.json`,
    body: JSON.stringify({
      format: 'kinora.collection',
      version: 1,
      name,
      items: items.map(({ title, kind }) => ({ title, kind })),
      unavailableItemCount: Math.max(0, visibleItemCount - items.length),
    }, null, 2) + '\n',
  }
}
