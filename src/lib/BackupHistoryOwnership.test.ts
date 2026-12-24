// @vitest-environment happy-dom
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import * as enc from './encryptedBackup'
describe('profile-owned backup history retention',()=>{
 beforeEach(()=>localStorage.clear())
 afterEach(()=>{vi.restoreAllMocks();localStorage.clear()})
 it('retains only newest 12 receipts, profile owned and exact across reload',()=>{
  const key=enc.BACKUP_HISTORY_STORAGE_KEY, peer='sibling-fixture'
  const legacy=JSON.stringify([{id:'bk-legacy',action:'restore',timestamp:'2026-12-01T00:00:00.000Z',version:'0.6.2',summary:'Legacy primary event'}])
  localStorage.setItem(key,legacy)
  expect(enc.loadBackupHistory(peer)).toEqual([])
  for(let i=0;i<15;i++)enc.recordBackupHistory(i%2?'restore':'export','0.6.2',`Owned receipt ${i}`,peer)
  const list=enc.loadBackupHistory(peer)
  expect(list.map(x=>x.summary)).toEqual(Array.from({length:12},(_,i)=>`Owned receipt ${14-i}`))
  expect(new Set(list.map(x=>x.id)).size).toBe(12)
  expect(list[0]!.action).toBe('export')
  expect(localStorage.getItem(key)).toBe(legacy)
  expect(enc.loadBackupHistory()).toEqual(JSON.parse(legacy))
  expect(JSON.parse(localStorage.getItem(`${key}.${peer}`)!)).toEqual(list)
  const bytes=localStorage.getItem(`${key}.${peer}`)
  const write=vi.spyOn(localStorage,'setItem').mockImplementationOnce(()=>{throw Error('quota')})
  enc.recordBackupHistory('restore','0.6.2','Refused receipt',peer)
  expect(localStorage.getItem(`${key}.${peer}`)).toBe(bytes);write.mockRestore()
  enc.recordBackupHistory('restore','0.6.2','Retry admitted',peer)
  expect(enc.loadBackupHistory(peer)[0]!.summary).toBe('Retry admitted')
  expect(enc.loadBackupHistory(peer)).toHaveLength(12)
  expect(localStorage.getItem(key)).toBe(legacy)
 })
 it('bounds malformed legacy history without exposing it to another profile',()=>{
  const key=enc.BACKUP_HISTORY_STORAGE_KEY
  localStorage.setItem(key,JSON.stringify([null,{action:'secret'},{id:'same',action:'restore',timestamp:'bad',version:'0.6.2',summary:'invalid'}]))
  expect(enc.loadBackupHistory()).toEqual([])
  expect(enc.loadBackupHistory('sibling-fixture')).toEqual([])
  localStorage.setItem(key,'corrupt')
  enc.recordBackupHistory('export','0.6.2','Recovered receipt')
  expect(enc.loadBackupHistory().map(x=>x.summary)).toEqual(['Recovered receipt'])
 })
 it('bounds reads and deduplicates imported history rows without hidden fields',()=>{
  const key=enc.BACKUP_HISTORY_STORAGE_KEY
  const good=Array.from({length:15},(_,i)=>({id:`bk-fixture-${i}`,action:'restore',timestamp:'2026-12-01T00:00:00.000Z',version:'0.6.2',summary:`Receipt ${i}`,privateData:'do not expose'}))
  localStorage.setItem(key,JSON.stringify([good[0],good[0],...good.slice(1)]))
  const observed=enc.loadBackupHistory()
  expect(observed.map(x=>x.id)).toEqual(good.slice(0,12).map(x=>x.id))
  expect(observed.every(x=>!('privateData' in x))).toBe(true)
 })
})
