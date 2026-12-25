import type { MediaServerItem } from '../lib/mediaServer'
import { Art } from './ui'

/** A decorative title layer must not repeat the readable detail heading when
 * source art is absent. Only this exact source title's two admitted roles
 * participate; the caller renders truthful role feedback beside its heading. */
export function MediaServerTitleBackdrop({ item, contentId, onArtworkRole }:{
  item:Pick<MediaServerItem,'backdropUrl'|'posterUrl'>;
  contentId:string;
  onArtworkRole:(role:string|undefined)=>void;
}){
  return <Art src={item.backdropUrl||''}
    posterFallbackSources={item.posterUrl?[item.posterUrl]:[]}
    contentId={contentId} fitMode="backdrop" eager
    className="detail-backdrop detail-media-server-backdrop"
    ariaHidden alt="" onArtworkRole={onArtworkRole}/>
}
