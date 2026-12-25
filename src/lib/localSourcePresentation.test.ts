import {describe,it,expect} from 'vitest'
import {localScanTimeLabel,localFolderPathLabel,localIndexPresentation} from './localSourcePresentation'
import type {LocalMediaCatalogue} from './native'

describe('checked local source presentation',()=>{
  it('renders epoch seconds and milliseconds consistently without claiming future timestamps',()=>{
    const now=Date.UTC(2026,11,24,12)
    expect(localScanTimeLabel(now/1000-30,now)).toBe('Just now')
    expect(localScanTimeLabel(now-90_000,now)).toBe('1m ago')
    expect(localScanTimeLabel(now/1000-7200,now)).toBe('2h ago')
    expect(localScanTimeLabel(null,now)).toBe('Never scanned')
    expect(localScanTimeLabel(now+120_000,now)).toBe('Scan time unavailable')
  })
  it('does not leak a saved raw path to masked text or tooltip',()=>{
    const paths=['/private/owner/media','/private/owner/second']
    expect(localFolderPathLabel(paths,false)).toEqual({text:'Folder path hidden'})
    expect(localFolderPathLabel(paths,true)).toEqual({text:paths[0],title:paths.join(', ')})
    expect(localFolderPathLabel([],false)).toEqual({text:'No path configured'})
  })
  it('counts exact checked native index and labels/refuses stale or unavailable receipts without reading permissive storage stats',()=>{
    const cat={movies:[{}],series:[{seasons:[{episodes:[{},{}]}]}],music:[{}],totalMediaBytes:420} as LocalMediaCatalogue
    expect(localIndexPresentation(cat,'ready','ready',true)).toEqual({label:'Indexed in Kinora',totals:{count:4,bytes:420}})
    expect(localIndexPresentation(cat,'unavailable','ready',true)).toEqual({label:'Last checked index',totals:{count:4,bytes:420}})
    expect(localIndexPresentation(cat,'ready','unavailable',true)).toEqual({label:'Last checked index',totals:{count:4,bytes:420}})
    expect(localIndexPresentation(cat,'unavailable','ready',false)).toEqual({label:'Indexed media could not be verified',totals:null})
    expect(localIndexPresentation(cat,'checking','ready',false)).toEqual({label:'Checking indexed media…',totals:null})
  })
})
