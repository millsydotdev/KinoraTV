// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from './profiles'
import { defaultPrefs, StoreProvider, useStore } from './store'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('profile registry active Store write admission', () => {
  it('permits current profile operations but retires captured prefs/setup/media callbacks on same-document registry corruption', async () => {
    const key = 'kinora.profiles.v1'
    const primary = { id: 'default', name: 'Fixture owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 }
    const peer = { ...primary, id: 'fixture-peer', name: 'Fixture peer' }
    localStorage.setItem(key, JSON.stringify([primary, peer]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, demoMode: false, autoplayNext: false }))
    localStorage.setItem('kinora.prefs.v2.fixture-peer', JSON.stringify({ ...defaultPrefs, audioLanguage: 'French' }))
    let current: ReturnType<typeof useStore> | null = null
    const captured = () => { if (!current) throw new Error('Store not mounted'); return current }
    function Harness() { current = useStore(); return null }
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    try {
      await act(async () => root.render(<ProfileProvider><StoreProvider initialDemo={false}><Harness /></StoreProvider></ProfileProvider>))
      const resource = DISCOVERED_RESOURCES[0]!
      await act(async () => {
        captured().setPref('autoplayNext', true)
        expect(captured().beginSetup('easy', 'welcome')).toBe(true)
        expect(captured().beginSetupOperation('guide-fixture-owned')).toBe(true)
        expect(captured().mediaLibrary.addToPersonalLibrary(resource.id, 'Original note')).toBe(true)
        expect(captured().mediaLibrary.setLocalMusicFavourite('la_1001', true)).toBe(true)
      })
      expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).autoplayNext).toBe(true)
      const keys = [
        'kinora.prefs.v2', 'kinora.prefs.v2.fixture-peer',
        'kinora.onboarding.v2', 'kinora.personalMediaLibrary.v1',
        'kinora.audio_queue.v1', 'kinora.recently_played_stations.v1',
      ]
      const previous = keys.map(k => localStorage.getItem(k))
      expect(previous[2]).not.toBeNull()
      expect(previous[3]).toContain('Original note')
      const retired = captured()
      const portable = retired.mediaLibrary.exportPersonalLibrary()
      // Same document edit: no storage event can rescue a stale callback.
      // Every mutation boundary must independently check the current owner.
      await act(async () => {
        localStorage.setItem(key, '{authored-corruption')
        retired.setPref('autoplayNext', false)
        expect(retired.saveSetupStep('appearance')).toBe(false)
        expect(retired.finishSetupOperation('guide-fixture-owned')).toBe(false)
        expect(retired.mediaLibrary.updateResourceNotes(resource.id, 'Must not write')).toBe(false)
        expect(retired.mediaLibrary.setLocalMusicFavourite('la_1002', true)).toBe(false)
        expect(retired.mediaLibrary.importPersonalLibrary(portable).success).toBe(false)
        retired.mediaLibrary.addToQueue({ id: 'stale-track', name: 'Stale fixture', provider: 'Fixture', streamUrl: 'https://fixture.invalid/audio', mediaType: 'music' })
      })
      expect(host.textContent).toContain('Household profiles unavailable')
      expect(keys.map(k => localStorage.getItem(k))).toEqual(previous)
      expect(localStorage.getItem(key)).toBe('{authored-corruption')
      expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
      // After unmount, captured direct callbacks still cannot write.
      retired.setPref('autoplayNext', false)
      expect(retired.finishSetup()).toBe(false)
      expect(retired.mediaLibrary.removeFromPersonalLibrary(resource.id)).toBe(false)
      expect(keys.map(k => localStorage.getItem(k))).toEqual(previous)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  }, 20_000)

  it('retires only a registered inactive operation against fresh exact disk fields and does not publish into the active peer', async () => {
    const primary = { id: 'default', name: 'Fixture owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 }
    const peer = { ...primary, id: 'fixture-peer', name: 'Fixture peer' }
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([primary, peer]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    let current: ReturnType<typeof useStore> | null = null
    let profiles: ReturnType<typeof useProfiles> | null = null
    const captured=()=>{if(!current)throw Error('Store unavailable');return current}
    const capturedProfiles=()=>{if(!profiles)throw Error('Profiles unavailable');return profiles}
    function Harness(){current=useStore();profiles=useProfiles();return null}
    const host=document.body.appendChild(document.createElement('div'))
    const root=createRoot(host)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    try {
      await act(async()=>root.render(<ProfileProvider><StoreProvider initialDemo={false}><Harness/></StoreProvider></ProfileProvider>))
      await act(async()=>{
        expect(captured().beginSetup('easy','guide')).toBe(true)
        expect(captured().beginSetupOperation('guide-fixture-old')).toBe(true)
      })
      const original=captured()
      await act(async()=>capturedProfiles().switchProfile('fixture-peer'))
      expect(captured().activeProfile.id).toBe('fixture-peer')
      const primaryKey='kinora.onboarding.v2',peerKey=primaryKey+'.fixture-peer'
      const latest={...JSON.parse(localStorage.getItem(primaryKey)!),step:'appearance',completedSteps:['guide'],pendingOperations:['guide-fixture-old','index-fixture-new'],unrelatedFixture:'retain'}
      localStorage.setItem(primaryKey,JSON.stringify(latest))
      const peerBytes=localStorage.getItem(peerKey)
      await act(async()=>{expect(original.finishSetupOperation('guide-fixture-old')).toBe(true)})
      const result=JSON.parse(localStorage.getItem(primaryKey)!)
      expect(result).toEqual({...latest,pendingOperations:['index-fixture-new'],updatedAt:result.updatedAt})
      expect(localStorage.getItem(peerKey)).toBe(peerBytes)
      expect(captured().activeProfile.id).toBe('fixture-peer')
      expect(captured().setupStep).toBe('welcome')
      expect(original.finishSetupOperation('guide-fixture-old')).toBe(false)
    } finally {await act(async()=>root.unmount());host.remove()}
  },20_000)

})
