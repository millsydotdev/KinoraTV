import test from 'node:test'
import assert from 'node:assert/strict'
import {isReaderTabKeydown} from './reader-focus-observer.mjs'

test('only the qualified GTK reverse Tab can admit its exact raw Unidentified labeling',()=>{
 const canonical={type:'keydown',key:'Tab',code:'Tab',keyCode:9,shift:false,ctrl:false,alt:false,meta:false,repeat:false}
 const gtk={...canonical,key:'Unidentified',shift:true}
 assert.equal(isReaderTabKeydown(canonical),true)
 assert.equal(isReaderTabKeydown({...canonical,shift:true}),true)
 assert.equal(isReaderTabKeydown(gtk),false)
 assert.equal(isReaderTabKeydown(gtk,true),true)
 for(const wrong of [
  {...gtk,type:'keyup'},{...gtk,key:'Escape'},{...gtk,code:'Escape'},{...gtk,keyCode:0},{...gtk,shift:false},
  {...gtk,ctrl:true},{...gtk,alt:true},{...gtk,meta:true},{...gtk,repeat:true},
 ])assert.equal(isReaderTabKeydown(wrong,true),false)
})
