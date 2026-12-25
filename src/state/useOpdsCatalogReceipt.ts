import { useEffect,useState } from 'react'
import { OPDS_CATALOG_CHANGED,OPDS_CATALOGS_STORAGE_KEY,readOpdsCatalogReceipt } from './opdsCatalogs'
export function useOpdsCatalogReceipt(){
  const [,rerender]=useState(0)
  const refresh=()=>rerender(value=>value+1)
  useEffect(()=>{
    const changed=(event:Event)=>{
      if(event.type==='storage'){
        const key=(event as StorageEvent).key
        if(key!==null&&key!==OPDS_CATALOGS_STORAGE_KEY)return
      }
      rerender(value=>value+1)
    }
    window.addEventListener(OPDS_CATALOG_CHANGED,changed)
    window.addEventListener('storage',changed)
    return()=>{window.removeEventListener(OPDS_CATALOG_CHANGED,changed);window.removeEventListener('storage',changed)}
  },[])
  return {receipt:readOpdsCatalogReceipt(),refresh}
}
