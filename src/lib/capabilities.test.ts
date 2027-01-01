// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { kinoraCapabilities, callerHasScope } from './capabilities'
import { parseNaturalLanguageIntent, executeAgentIntent, voiceAndAgentManager } from './voiceAndAgent'
import { registerCommandHandler } from './commands'

describe('kinoraCapabilities unified service', () => {
  beforeEach(() => {
    kinoraCapabilities.clearAuditLog()
    kinoraCapabilities.registerDelegates({})
    localStorage.clear()
  })

  it('enforces granular and legacy scopes cleanly', () => {
    const readOnly = { id: 'agent-1', name: 'Read Agent', capabilities: ['read:media', 'read:epg'] }
    expect(callerHasScope(readOnly, 'read:media')).toBe(true)
    expect(callerHasScope(readOnly, 'read:epg')).toBe(true)
    expect(callerHasScope(readOnly, 'control:playback')).toBe(false)
    expect(callerHasScope(readOnly, 'admin:sensitive')).toBe(false)

    const unconfirmedAdmin = { id: 'admin-1', name: 'Admin', capabilities: ['admin:sensitive'], confirmed: false }
    expect(callerHasScope(unconfirmedAdmin, 'admin:sensitive')).toBe(false)

    const confirmedAdmin = { id: 'admin-1', name: 'Admin', capabilities: ['admin:sensitive'], confirmed: true }
    expect(callerHasScope(confirmedAdmin, 'admin:sensitive')).toBe(true)
  })

  it('routes capability navigation through the command handler exactly once', () => {
    const navSpy = vi.fn()
    const unregister = kinoraCapabilities.registerDelegates({ navigate: navSpy })
    const commandHandler = vi.fn()
    const unregisterCommand = registerCommandHandler('navigate', commandHandler)

    const res = kinoraCapabilities.navigate('livetv')
    expect(res.ok).toBe(true)
    expect(commandHandler).toHaveBeenCalledWith(expect.objectContaining({ payload: { to: '/live' } }))
    expect(navSpy).not.toHaveBeenCalled()

    unregister()
    unregisterCommand()
  })

  it('reports navigation unavailable without an application handler', () => {
    const result = kinoraCapabilities.navigate('livetv')

    expect(result).toMatchObject({ ok: false, code: 'UNAVAILABLE' })
    expect(kinoraCapabilities.getAuditLog()[0]).toMatchObject({ status: 'error' })
  })

  it('reports search unavailable without an application handler', () => {
    const result = kinoraCapabilities.search('movie')

    expect(result).toMatchObject({ ok: false, code: 'UNAVAILABLE' })
    expect(kinoraCapabilities.getAuditLog()[0]).toMatchObject({ status: 'error' })
  })

  it('runs the capability search delegate once and dispatches one typed search command with media kind', () => {
    const searchSpy = vi.fn(() => [{ id: 'movie-1', title: 'Cosmos', kind: 'movie' as const, route: '/movies/movie-1' }])
    const unregister = kinoraCapabilities.registerDelegates({ searchMedia: searchSpy })
    const commandHandler = vi.fn()
    const unregisterCommand = registerCommandHandler('searchMedia', commandHandler)

    try {
      const result = kinoraCapabilities.search('  Cosmos  ', { mediaKind: 'movie' })
      expect(result.ok).toBe(true)
      expect(result.data?.hits).toEqual([{ id: 'movie-1', title: 'Cosmos', kind: 'movie', route: '/movies/movie-1' }])
      expect(searchSpy).toHaveBeenCalledOnce()
      expect(searchSpy).toHaveBeenCalledWith('Cosmos', 'movie')
      expect(commandHandler).toHaveBeenCalledOnce()
      expect(commandHandler).toHaveBeenCalledWith(expect.objectContaining({ payload: { query: 'Cosmos', mediaKind: 'movie' } }))
    } finally {
      unregister()
      unregisterCommand()
    }
  })

  it('preserves explicit add and remove actions for library delegates', () => {
    const add = vi.fn(() => true)
    const remove = vi.fn(() => true)
    const unregister = kinoraCapabilities.registerDelegates({ toggleWatchlist: add })
    expect(kinoraCapabilities.updateLibraryList('watchlist', 'add', 'movie:one').ok).toBe(true)
    expect(add).toHaveBeenCalledWith('movie:one', 'add')
    unregister()

    const unregisterRemove = kinoraCapabilities.registerDelegates({ toggleWatchlist: remove })
    expect(kinoraCapabilities.updateLibraryList('watchlist', 'remove', 'movie:one').ok).toBe(true)
    expect(remove).toHaveBeenCalledWith('movie:one', 'remove')
    unregisterRemove()
  })

  it('reports a library delegate failure instead of claiming the item changed', () => {
    const fail = vi.fn(() => false)
    const unregister = kinoraCapabilities.registerDelegates({ toggleFavourite: fail })

    const result = kinoraCapabilities.updateLibraryList('favourites', 'add', 'movie:one')

    expect(result).toMatchObject({ ok: false, code: 'UNAVAILABLE' })
    expect(result.message).toContain('could not be updated')
    expect(kinoraCapabilities.getAuditLog()[0]).toMatchObject({ status: 'error' })
    unregister()
  })

  it('reports handoff unavailable when the delegate is missing or fails', async () => {
    const missing = await kinoraCapabilities.handoffPlayback('device-1')
    expect(missing).toMatchObject({ ok: false, code: 'UNAVAILABLE' })

    const unregister = kinoraCapabilities.registerDelegates({
      castHandoff: async () => { throw new Error('private failure') },
    })
    const failed = await kinoraCapabilities.handoffPlayback('device-1')
    expect(failed).toMatchObject({ ok: false, code: 'UNAVAILABLE' })
    expect(failed.message).not.toContain('private failure')
    expect(kinoraCapabilities.getAuditLog()[0]).toMatchObject({ status: 'error' })
    unregister()
  })

  it('rejects empty library, channel, and handoff targets before dispatch', async () => {
    const toggleFavourite = vi.fn(() => true)
    const castHandoff = vi.fn(() => true)
    const unregister = kinoraCapabilities.registerDelegates({ toggleFavourite, castHandoff })
    const tune = vi.fn()
    window.addEventListener('kinora:tune_channel', tune)

    expect(kinoraCapabilities.updateLibraryList('favourites', 'add', ' ').code).toBe('INVALID')
    expect(kinoraCapabilities.tuneChannel({}).code).toBe('INVALID')
    expect((await kinoraCapabilities.handoffPlayback(' ')).code).toBe('INVALID')
    expect(toggleFavourite).not.toHaveBeenCalled()
    expect(castHandoff).not.toHaveBeenCalled()
    expect(tune).not.toHaveBeenCalled()

    window.removeEventListener('kinora:tune_channel', tune)
    unregister()
  })

  it('reports channel tuning unavailable without the application navigation handler', () => {
    const tune = vi.fn()
    window.addEventListener('kinora:tune_channel', tune)

    const result = kinoraCapabilities.tuneChannel({ channelNumber: 102 })

    expect(result).toMatchObject({ ok: false, code: 'UNAVAILABLE' })
    expect(tune).not.toHaveBeenCalled()
    expect(kinoraCapabilities.getAuditLog()[0]).toMatchObject({ status: 'error' })
    window.removeEventListener('kinora:tune_channel', tune)
  })

  it('reports library updates unavailable when no application delegate is registered', () => {
    const result = kinoraCapabilities.updateLibraryList('favourites', 'add', 'movie:one')

    expect(result).toMatchObject({ ok: false, code: 'UNAVAILABLE' })
    expect(result.message).toContain('could not be updated')
    expect(kinoraCapabilities.getAuditLog()[0]).toMatchObject({ status: 'error' })
  })

  it('rejects invalid or unavailable playback commands and reports handler failure', () => {
    expect(kinoraCapabilities.controlPlayback('seek', Number.NaN).code).toBe('INVALID')
    expect(kinoraCapabilities.controlPlayback('volume', 0).code).toBe('INVALID')
    expect(kinoraCapabilities.controlPlayback('play').code).toBe('UNAVAILABLE')

    const unregister = registerCommandHandler('resumePlayback', () => { throw new Error('handler failed') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(kinoraCapabilities.controlPlayback('play').code).toBe('UNAVAILABLE')
    unregister()
  })

  it('sets mute and unmute as explicit desired states', () => {
    const setMuted = vi.fn()
    const unregister = registerCommandHandler('setMuted', setMuted)
    expect(kinoraCapabilities.controlPlayback('mute').ok).toBe(true)
    expect(kinoraCapabilities.controlPlayback('unmute').ok).toBe(true)
    expect(setMuted).toHaveBeenNthCalledWith(1, expect.objectContaining({ payload: { muted: true } }))
    expect(setMuted).toHaveBeenNthCalledWith(2, expect.objectContaining({ payload: { muted: false } }))
    unregister()
  })

  it('reports playback command dispatch without claiming playback completion', () => {
    const pause = vi.fn()
    const unregister = registerCommandHandler('pausePlayback', pause)

    const result = kinoraCapabilities.controlPlayback('pause')

    expect(pause).toHaveBeenCalledOnce()
    expect(result.ok).toBe(true)
    expect(result.message).toContain('dispatched')
    expect(result.message).toContain('not confirmed')
    unregister()
  })

  it('keeps delegate ownership when registrations overlap and clean up out of order', () => {
    const oldSearch = vi.fn(() => [])
    const currentSearch = vi.fn(() => [])
    const unregisterOld = kinoraCapabilities.registerDelegates({ searchMedia: oldSearch })
    const unregisterCurrent = kinoraCapabilities.registerDelegates({ searchMedia: currentSearch })

    unregisterOld()
    expect(kinoraCapabilities.search('test', { openResults: false }).data?.hits).toEqual([])
    expect(currentSearch).toHaveBeenCalledOnce()

    unregisterCurrent()
    expect(kinoraCapabilities.search('test', { openResults: false }).data?.hits).toEqual([])
    expect(oldSearch).not.toHaveBeenCalled()
  })

  it('restores the remaining delegate when the newer owner cleans up first', () => {
    const firstSearch = vi.fn(() => [])
    const secondSearch = vi.fn(() => [])
    const unregisterFirst = kinoraCapabilities.registerDelegates({ searchMedia: firstSearch })
    const unregisterSecond = kinoraCapabilities.registerDelegates({ searchMedia: secondSearch })

    try {
      kinoraCapabilities.search('test', { openResults: false })
      expect(secondSearch).toHaveBeenCalledOnce()
      expect(firstSearch).not.toHaveBeenCalled()

      unregisterSecond()
      kinoraCapabilities.search('test', { openResults: false })
      expect(firstSearch).toHaveBeenCalledOnce()
      expect(secondSearch).toHaveBeenCalledOnce()

      unregisterFirst()
      kinoraCapabilities.search('test', { openResults: false })
      expect(firstSearch).toHaveBeenCalledOnce()
      expect(secondSearch).toHaveBeenCalledOnce()
    } finally {
      unregisterSecond()
      unregisterFirst()
    }
  })

  it('queries live EPG through registered delegate and returns structured hits', () => {
    const unregister = kinoraCapabilities.registerDelegates({
      queryEpg: (channelName) => [
        {
          channelId: 'ch-bbc1',
          channelName: channelName || 'BBC One',
          channelNumber: 101,
          currentTitle: 'Evening News',
          nextTitle: 'Planet Earth',
        },
      ],
    })

    const res = kinoraCapabilities.queryEpg({ channelName: 'BBC One' })
    expect(res.ok).toBe(true)
    expect(res.message).toContain('BBC One: Evening News')
    expect(res.data?.programmes).toHaveLength(1)
    expect(kinoraCapabilities.getAuditLog()[0]?.operation).toBe('query_epg')

    unregister()
  })

  it('returns live now playing and continue watching state', () => {
    const unregister = kinoraCapabilities.registerDelegates({
      getNowPlaying: () => ({ active: true, isPlaying: true, title: 'The Cartographer', isLive: false }),
      getContinueWatchingRef: () => ({ ref: 'movie:cartographer', title: 'The Cartographer' }),
    })
    const commandHandler = vi.fn()
    const unregisterCommand = registerCommandHandler('navigate', commandHandler)

    const np = kinoraCapabilities.getNowPlaying()
    expect(np.ok).toBe(true)
    expect(np.message).toContain('Now playing: The Cartographer')

    const resume = kinoraCapabilities.controlPlayback('resume_last')
    expect(resume.ok).toBe(true)
    expect(commandHandler).toHaveBeenCalledWith(expect.objectContaining({ payload: { to: '/watch/movie%3Acartographer' } }))

    unregister()
    unregisterCommand()
  })

  it('parses extended natural language queries for EPG, recordings, devices, podcasts, and books', async () => {
    expect(parseNaturalLanguageIntent('What is currently on TV?')).toEqual({ type: 'query_epg' })
    expect(parseNaturalLanguageIntent("What's on BBC One?")).toEqual({ type: 'query_epg', channelName: 'BBC One' })
    expect(parseNaturalLanguageIntent('Continue what I was watching')).toEqual({ type: 'playback', action: 'resume_last' })
    expect(parseNaturalLanguageIntent('Check if my recording finished')).toEqual({ type: 'recordings_status' })
    expect(parseNaturalLanguageIntent('Show which devices are connected')).toEqual({ type: 'device_status' })
    expect(parseNaturalLanguageIntent('Find podcasts about history')).toEqual({ type: 'search', query: 'history', mediaKind: 'podcast' })
    expect(parseNaturalLanguageIntent('Find books about astronomy')).toEqual({ type: 'search', query: 'astronomy', mediaKind: 'book' })
    expect(parseNaturalLanguageIntent('Add Inception to my watchlist')).toEqual({ type: 'watchlist', action: 'add', itemRef: 'Inception' })

    const devStatus = await executeAgentIntent({ type: 'device_status' })
    expect(devStatus.success).toBe(false)
    expect(devStatus.message).toMatch(/unavailable|desktop|could not/i)
  })

  it('keeps microphone push-to-talk strictly opt-in and off by default', async () => {
    voiceAndAgentManager.updateConfig({ microphoneEnabled: false })
    await voiceAndAgentManager.startPushToTalk()
    expect(voiceAndAgentManager.getIsListening()).toBe(false)
    expect(voiceAndAgentManager.getLastError()).toContain('disabled')
  })
})
