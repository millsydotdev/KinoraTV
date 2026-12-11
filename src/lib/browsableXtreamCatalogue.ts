import type { XtreamCatalogueState, XtreamSource } from '../state/store'

const PAIRED_SERVER_ID = 'kinora-server'

export function browsableXtreamCatalogue(catalogue: XtreamCatalogueState, sources: readonly XtreamSource[]): XtreamCatalogueState {
  // A disabled provider can still have cached titles and saved references.
  // Browse/search read only connected, enabled entries without deleting that
  // cache. StoreProvider supplies the reserved paired-server items when live.
  const enabled = new Set(sources.filter((source) => source.connected && source.enabled !== false).map((source) => source.id))
  const includes = (title: { sourceId: string }) => title.sourceId === PAIRED_SERVER_ID || enabled.has(title.sourceId)
  const movies = catalogue.movies.filter(includes)
  const series = catalogue.series.filter(includes)
  if (movies.length === catalogue.movies.length && series.length === catalogue.series.length) return catalogue
  return { ...catalogue, movies, series }
}
