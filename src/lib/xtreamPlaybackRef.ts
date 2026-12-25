export const validXtreamPublication=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value)
export function ownedXtreamStreamUrl(sourceId:string,role:'live'|'movie'|'series',itemId:string,publication?:string,extension?:string,episode?:{parentSeries:string;detailPublication:string}):string{
  const query=new URLSearchParams()
  if(extension)query.set('ext',extension)
  if(validXtreamPublication(publication))query.set('publication',publication)
  if(role==='series'&&episode&&/^[A-Za-z0-9_-]{1,128}$/.test(episode.parentSeries)&&validXtreamPublication(episode.detailPublication)){
    query.set('parentSeries',episode.parentSeries)
    query.set('detailPublication',episode.detailPublication)
  }
  const suffix=query.toString()
  return `xtream://${sourceId}/${role}/${itemId}${suffix?`?${suffix}`:''}`
}

/** Preserve logical IDs; only the navigation entry receives a transient selection. */
export function xtreamEpisodeSelection(sourceId:string,seriesId:string,episode:{id:string;extension:string;playbackPublication?:string;parentSeries?:string;detailPublication?:string}):{xtreamEpisodeSelection:string}{
  const bound=episode.parentSeries===seriesId&&validXtreamPublication(episode.detailPublication)?{parentSeries:seriesId,detailPublication:episode.detailPublication}:undefined
  return {xtreamEpisodeSelection:ownedXtreamStreamUrl(sourceId,'series',episode.id,episode.playbackPublication,episode.extension,bound)}
}
