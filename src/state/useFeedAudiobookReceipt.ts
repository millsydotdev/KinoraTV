import { useEffect, useState } from 'react'
import { FEED_AUDIOBOOK_CHANGED, feedAudiobookKey, readFeedAudiobookReceipt, type FeedAudiobookReceipt } from '../lib/audiobookFeed'

/** React surfaces re-read the exact profile's bounded shelf after same-tab or storage events. */
export function useFeedAudiobookReceipt(profileId:string,enabled=true){
  const [,rerender]=useState(0)
  const refresh=()=>rerender(value=>value+1)
  useEffect(()=>{
    if(!enabled)return
    const update=(event:Event)=>{
      if(event.type===FEED_AUDIOBOOK_CHANGED){
        if((event as CustomEvent<string>).detail!==profileId)return
      }else{
        const storage=event as StorageEvent
        if(storage.key!==null&&storage.key!==feedAudiobookKey(profileId))return
      }
      rerender(value=>value+1)
    }
    window.addEventListener(FEED_AUDIOBOOK_CHANGED,update)
    window.addEventListener('storage',update)
    return ()=>{window.removeEventListener(FEED_AUDIOBOOK_CHANGED,update);window.removeEventListener('storage',update)}
  },[profileId,enabled])
  // Acquiring Web Storage can itself throw (denied getter, non-browser
  // render), before the receipt reader has a chance to catch getItem.
  let receipt:FeedAudiobookReceipt={status:'ready',raw:null,books:[]}
  if(enabled){
    try {receipt=readFeedAudiobookReceipt(localStorage,profileId)}
    catch {receipt={status:'unavailable'}}
  }
  return {receipt,refresh}
}
