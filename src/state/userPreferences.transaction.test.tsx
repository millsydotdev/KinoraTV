// @vitest-environment happy-dom
import { act, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadUserPreferences, useUserPreferencesStore } from './userPreferences'
import { reserveProfilePreferenceMutation } from './profilePreferenceAuthority'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const key = 'kinora.userPreferences.v1.default'
const peer = 'kinora.userPreferences.v1.guest'
const legacyKey = 'kinora.home_sections.v1.default'
const aliasKey = 'kinora.userPreferences.v1'
let api: ReturnType<typeof useUserPreferencesStore>
let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
const admitFixture = () => true
function Probe({ id }: { id: string }) { const fixtureOwner = useMemo(() => ({}), [id]); api = useUserPreferencesStore(id, admitFixture, fixtureOwner); return null }
const mount = (id = 'default') => act(async () => root.render(<Probe id={id} />))
const read = () => JSON.parse(localStorage.getItem(key)!)
const edit = async (run: () => boolean, expected = true) => act(async () => expect(run()).toBe(expected))
beforeEach(() => {
  localStorage.clear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
})

describe('live profile preference mutation authority', () => {
  it('does not qualify fallback preferences during owner hydration, and refuses an unconfirmed owner', async()=>{
    localStorage.setItem(key,JSON.stringify({version:1,hiddenItems:['channel:first']}))
    localStorage.setItem(peer,JSON.stringify({version:1,hiddenItems:['channel:guest']}))
    const renders: Array<{id:string;ready:boolean;hidden:string[]}>=[]
    function ReadProbe({id}:{id:string}){
      const owner=useMemo(()=>({}),[id])
      const state=useUserPreferencesStore(id,admitFixture,owner)
      renders.push({id,ready:state.readAuthorityReady,hidden:[...state.preferences.hiddenItems]})
      return null
    }
    await act(async()=>root.render(<ReadProbe id="default"/>))
    expect(renders.at(-1)).toMatchObject({id:'default',ready:true,hidden:['channel:first']})
    await act(async()=>root.render(<ReadProbe id="guest"/>))
    expect(renders.some(row=>row.id==='guest'&&!row.ready)).toBe(true)
    expect(renders.filter(row=>row.id==='guest'&&row.ready).every(row=>row.hidden[0]==='channel:guest')).toBe(true)
    expect(renders.at(-1)).toMatchObject({id:'guest',ready:true,hidden:['channel:guest']})
    localStorage.setItem(key,'{"version":0}')
    await act(async()=>root.render(<ReadProbe id="default"/>))
    expect(renders.at(-1)).toMatchObject({id:'default',ready:false})
  })
  it('preserves a different effective legacy layout and raw unrelated fields across Activity, rating, navigation, visibility and server edits', async () => {
    const canonical = [{ id: 'continue-watching', title: 'Canonical rail', visible: false, order: 2 }]
    const legacy = [{ id: 'trending-popular', title: 'Legacy films', visible: true, order: 1 }]
    const legacyBytes = JSON.stringify(legacy)
    localStorage.setItem(legacyKey, legacyBytes)
    localStorage.setItem(aliasKey, JSON.stringify({ version: 1, ratings: { legacyAlias: 'like' } }))
    const alias = localStorage.getItem(aliasKey)
    localStorage.setItem(key, JSON.stringify({ version: 1, homeSectionsConfig: canonical, ratings: { first: 'like' },
      hiddenItems: ['keep'], preferredServers: { prior: 'server1' }, futureField: { preserve: true } }))
    await mount()
    expect(api.preferences.homeSectionsConfig).toEqual(legacy)
    await edit(() => api.setHomeHubActivityVisible('tasks', false))
    expect(api.preferences.homeSectionsConfig).toEqual(legacy)
    expect(read().homeSectionsConfig).toEqual(canonical)
    expect(read().homeSectionsCommitted).toBeUndefined()
    expect(localStorage.getItem(legacyKey)).toBe(legacyBytes)
    // External independent update happens after render. The next named edit
    // must merge from canonical storage, not the older render's entire model.
    const external = read()
    localStorage.setItem(key, JSON.stringify({ ...external, ratings: { ...external.ratings, external: 'strong-like' }, hiddenItems: ['keep', 'foreign'] }))
    await act(async () => {
      expect(api.setRating('mine', 4)).toBe(true)
      expect(api.setDislikeFeedback('disliked', 'not-my-type')).toBe(true)
      expect(api.setLastActiveScreen('/movies')).toBe(true)
      expect(api.setItemHiddenChecked('mine', true)).toBe(true)
      expect(api.setPreferredServer('channel2', 'server2', () => true)).toBe(true)
      expect(api.setCardDensity('compact')).toBe(true)
    })
    expect(read()).toMatchObject({ ratings: { first: 'like', external: 'strong-like', mine: 4, disliked: 'dislike' },
      hiddenItems: ['keep', 'foreign', 'mine'], preferredServers: { prior: 'server1', channel2: 'server2' },
      lastActiveScreen: '/movies', cardDensity: 'compact', homeHubActivityVisibility: { tasks: false },
      futureField: { preserve: true }, homeSectionsConfig: canonical })
    expect(api.preferences).toEqual(loadUserPreferences())
    expect(api.preferences.homeSectionsConfig).toEqual(legacy)
    expect(localStorage.getItem(aliasKey)).toBe(alias)
    expect(localStorage.getItem(legacyKey)).toBe(legacyBytes)
    await mount('guest'); await mount('default')
    expect(api.preferences.homeSectionsConfig).toEqual(legacy)
    expect(api.preferences.homeHubActivityVisibility?.tasks).toBe(false)
  })
  it('never publishes refused writes, fences a possibly durable result and blocks all further mutations until fresh owner load', async () => {
    localStorage.setItem(key, JSON.stringify({ version: 1, ratings: { keep: 'like' } }))
    await mount()
    const original = localStorage.getItem(key), before = api.preferences
    const set = localStorage.setItem.bind(localStorage), get = localStorage.getItem.bind(localStorage)
    let mode: 'refuse' | 'uncertain' | 'normal' = 'refuse', unreadable = false, writes = 0
    vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name !== key) { set(name, value); return }
      writes++
      if (mode === 'refuse') throw Error('refused')
      set(name, value)
      if (mode === 'uncertain') unreadable = true
    })
    vi.spyOn(localStorage, 'getItem').mockImplementation(name => {
      if (name === key && unreadable) throw Error('readback failed')
      return get(name)
    })
    await edit(() => api.setRating('failed', 5), false)
    expect(api.preferences).toEqual(before)
    expect(get(key)).toBe(original)
    expect(api.saveState).toBe('error')
    mode = 'uncertain'
    await edit(() => api.setHomeHubActivityVisible('tasks', false), false)
    expect(api.saveState).toBe('unconfirmed')
    expect(api.preferences).toEqual(before)
    const durable = get(key)
    expect(JSON.parse(durable!).homeHubActivityVisibility.tasks).toBe(false)
    const count = writes
    await act(async () => {
      expect(api.setRating('blocked', 5)).toBe(false)
      expect(api.setLastActiveScreen('/blocked')).toBe(false)
      expect(api.hideItem('blocked')).toBe(false)
      expect(api.setPreferredServer('blocked', 'server', () => true)).toBe(false)
      expect(api.restorePreferences({ version: 1 })).toBe(false)
    })
    expect(writes).toBe(count)
    expect(get(key)).toBe(durable)
    unreadable = false
    mode = 'normal'
    await mount('guest'); await mount('default')
    expect(api.preferences.homeHubActivityVisibility?.tasks).toBe(false)
    expect(api.saveState).toBe('idle')
  })
  it('rejects captured A→B→A writers and refuses a disappeared known canonical record even with a legacy alias', async () => {
    localStorage.setItem(key, JSON.stringify({ version: 1, ratings: { keep: 'like' } }))
    localStorage.setItem(peer, JSON.stringify({ version: 1, ratings: { guest: 'dislike' } }))
    localStorage.setItem(aliasKey, JSON.stringify({ version: 1, ratings: { legacy: 'like' } }))
    await mount()
    const old = api; const saved = localStorage.getItem(key); const other = localStorage.getItem(peer)
    await mount('guest'); await mount('default')
    await act(async () => {
      expect(old.setRating('stale', 5)).toBe(false)
      expect(old.setLastActiveScreen('/stale')).toBe(false)
      expect(old.setItemHiddenChecked('stale', true)).toBe(false)
      expect(old.setPreferredServer('stale', 'server', () => true)).toBe(false)
      expect(old.restorePreferences({ version: 1 })).toBe(false)
      expect(old.refreshRestoredPreferences()).toBe(false)
    })
    expect(localStorage.getItem(key)).toBe(saved)
    expect(localStorage.getItem(peer)).toBe(other)
    localStorage.removeItem(key)
    await edit(() => api.setRating('no-resurrection', 5), false)
    expect(localStorage.getItem(key)).toBeNull()
    expect(api.saveState).toBe('unconfirmed')
    await mount('guest'); await mount('default')
    expect(api.saveState).toBe('unconfirmed')
    expect(api.setLastActiveScreen('/no-resurrection')).toBe(false)
    expect(localStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem(peer)).toBe(other)
  })
  it('remembers a malformed-but-present canonical record and refuses stale alias resurrection after switching profiles', async () => {
    localStorage.setItem(key, '{broken canonical')
    localStorage.setItem(aliasKey, JSON.stringify({ version: 1, ratings: { ancient: 'like' } }))
    await mount()
    expect(api.saveState).toBe('unconfirmed')
    localStorage.removeItem(key)
    await mount('guest'); await mount('default')
    expect(api.saveState).toBe('unconfirmed')
    expect(api.setRating('notAllowed', 5)).toBe(false)
    expect(localStorage.getItem(key)).toBeNull()
  })
  it('rejects escaped callbacks after provider unmount and after same-profile remount', async () => {
    localStorage.setItem(key, JSON.stringify({ version: 1, ratings: { keep: 'like' } }))
    await mount()
    const escaped = api
    const before = localStorage.getItem(key)
    await act(async () => root.unmount())
    expect(escaped.setRating('unmounted', 5)).toBe(false)
    expect(escaped.setItemHiddenChecked('unmounted', true)).toBe(false)
    expect(escaped.setPreferredServer('unmounted', 'server', () => true)).toBe(false)
    expect(escaped.restorePreferences({ version: 1 })).toBe(false)
    expect(escaped.refreshRestoredPreferences()).toBe(false)
    expect(localStorage.getItem(key)).toBe(before)
    root = createRoot(host)
    await mount()
    await edit(() => api.setRating('newOwner', 4))
    const after = localStorage.getItem(key)
    expect(escaped.setLastActiveScreen('/stale')).toBe(false)
    expect(escaped.setRating('staleAfterRemount', 5)).toBe(false)
    expect(localStorage.getItem(key)).toBe(after)
    expect(read().ratings.newOwner).toBe(4)
  })
  it('holds a prepared restore lease, defers publication and recovers exact raw after an unconfirmed durable attempt', async () => {
    const before = JSON.stringify({ version: 1, ratings: { keep: 'like' }, customFutureField: 7 })
    localStorage.setItem(key, before)
    await mount()
    expect(api.writerStatus).toBe('ready')
    const lease = reserveProfilePreferenceMutation()!
    expect(lease.isHeld()).toBe(true)
    try {
      const receipt = api.preparePreferenceRestore({ version: 1, ratings: { replacement: 'like' } }, lease)!
      expect(api.setRating('blocked', 5)).toBe(false)
      const read = localStorage.getItem.bind(localStorage)
      const write = localStorage.setItem.bind(localStorage)
      let failRead = false
      const getSpy = vi.spyOn(localStorage, 'getItem').mockImplementation(k => {
        if (k === key && failRead) throw Error('readback unavailable')
        return read(k)
      })
      const setSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, value) => {
        write(k, value)
        if (k === key) failRead = true
      })
      await edit(() => api.applyPreparedPreferenceRestore(receipt), false)
      expect(api.preferences.ratings.keep).toBe('like')
      expect(api.saveState).toBe('unconfirmed')
      failRead = false
      getSpy.mockRestore(); setSpy.mockRestore()
      expect(localStorage.getItem(key)).toBe(receipt.attemptedRaw)
      await edit(() => api.recoverPreparedPreferenceRestore(receipt))
      expect(localStorage.getItem(key)).toBe(before)
      expect(api.preferences.ratings.keep).toBe('like')
      expect(api.preferences.ratings.replacement).toBeUndefined()
    } finally { lease.release() }
    await act(async () => root.unmount())
    root=createRoot(host)
    await mount()
    expect(localStorage.getItem(key)).toBe(before)
    expect(api.preferences.ratings.keep).toBe('like')
  })
  it('refuses full replacement after a newer external record, and refuses malformed known fields without rewriting', async () => {
    localStorage.setItem(key, JSON.stringify({ version: 1, ratings: { keep: 'like' } }))
    await mount()
    const external = JSON.stringify({ version: 1, ratings: { externallyChanged: 'dislike' } })
    localStorage.setItem(key, external)
    await edit(() => api.restorePreferences({ version: 1, ratings: { replacement: 'like' } }), false)
    expect(localStorage.getItem(key)).toBe(external)
    const corrupt = JSON.stringify({ version: 1, hiddenItems: [42], ratings: { keep: 'like' } })
    localStorage.setItem(key, corrupt)
    await edit(() => api.setRating('new', 5), false)
    expect(localStorage.getItem(key)).toBe(corrupt)
  })
})
