import {describe,it,expect} from 'vitest'
import {parseCatchupIdentity,stableCatchupRef,ownedCatchupTransport,parseOwnedCatchupTransport,exactCatchupReceipt,migrateCurrentCatchupIdentity} from './xtreamCatchupIdentity'
import type { Library } from '../data/types'

const pub='a'.repeat(32),fresh='b'.repeat(32)
const owner={accountSha256:'c'.repeat(64),channelSha256:'d'.repeat(64)}
const receipt={sourceId:'xt-one',streamId:'101',startTimestamp:1700000000,durationMins:60,publication:pub,owner}
const legacy=`catchup:xt:xt-one:101:1700000000:60:${pub}`
const stable=stableCatchupRef(receipt)
const oldLibrary=():Library=>({favourites:[legacy,'movie:one'],watchlist:[],watched:[],
  progress:{[legacy]:{at:12,pos:15,dur:300}},history:[{ref:legacy,at:11}],
  collections:[{id:'one',name:'Fixture',createdAt:1,items:[legacy]}],reminders:[],recentSearches:[]})

describe('owned Xtream catch-up identity',()=>{
  it('keeps stable history independent of fresh publication; transport is exact and explicit',()=>{
    const selection=parseCatchupIdentity(stable)!
    expect(selection.kind).toBe('owned')
    expect(stableCatchupRef({...receipt,publication:fresh} as typeof receipt)).toBe(stable)
    const changed={...receipt,publication:fresh}
    expect(exactCatchupReceipt(changed,selection)).toEqual(changed)
    expect(parseOwnedCatchupTransport(ownedCatchupTransport(changed))).toEqual(changed)
    expect(parseOwnedCatchupTransport(ownedCatchupTransport(changed)+'&publication='+pub)).toBeNull()
    expect(parseOwnedCatchupTransport('catchup://xt-one/101/1700000000/60?publication='+pub)).toBeNull()
  })
  it('refuses missing/forged/wrong owner and ambiguous/noncanonical IDs',()=>{
    const selection=parseCatchupIdentity(stable)!
    expect(exactCatchupReceipt({...receipt,sourceId:'xt-peer'},selection)).toBeNull()
    expect(exactCatchupReceipt({...receipt,owner:{...owner,accountSha256:'e'.repeat(64)}},selection)).toBeNull()
    expect(exactCatchupReceipt({...receipt,secret:'private'},selection)).toBeNull()
    expect(parseCatchupIdentity('catchup:xt:xt-one:101:0:60')).toBeNull()
    expect(parseCatchupIdentity('catchup:xt:xt-one:101:1700000000:1441')).toBeNull()
    expect(parseCatchupIdentity('catchup:xt:xt-one:101:01700000000:60')).toBeNull()
  })
  it('migrates exactly current legacy owner; no blind stale migration or collisions',()=>{
    const before=oldLibrary(),copy=JSON.stringify(before)
    const migrated=migrateCurrentCatchupIdentity(before,legacy,receipt)
    expect(migrated.status).toBe('migrated')
    expect(migrated.value.progress[stable]).toEqual(before.progress[legacy])
    expect(migrated.value.progress[legacy]).toBeUndefined()
    expect(migrated.value.history).toEqual([{ref:stable,at:11}])
    expect(migrated.value.favourites).toEqual([stable,'movie:one'])
    expect(JSON.stringify(before)).toBe(copy)
    expect(migrateCurrentCatchupIdentity(before,legacy,{...receipt,publication:fresh}).value).toBe(before)
    const collision={...before,progress:{...before.progress,[stable]:{at:3,pos:20,dur:300}}}
    expect(migrateCurrentCatchupIdentity(collision,legacy,receipt)).toEqual({value:collision,status:'collision'})
  })
})
