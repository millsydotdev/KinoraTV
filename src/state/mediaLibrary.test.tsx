// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePersonalMediaLibrary, type AudioTrackState, type PersonalMediaLibrary } from './mediaLibrary'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import type { MediaResource } from '../data/personalLibrary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('usePersonalMediaLibrary', () => {
  let root: Root
  let host: HTMLDivElement
  let currentLib!: PersonalMediaLibrary
let currentProfileId = 'default'

  function TestHookComponent() {
  currentLib = usePersonalMediaLibrary(currentProfileId)
    return null
  }

  beforeEach(async () => {
    localStorage.clear()
    currentProfileId = 'default'
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root.render(<TestHookComponent />)
    })
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('loads discovered resources on initial state', () => {
    expect(currentLib.allResources.length).toBeGreaterThanOrEqual(DISCOVERED_RESOURCES.length)
    expect(currentLib.mySources.length).toBe(0)
    expect(currentLib.isAudioPlaying).toBe(false)
    expect(currentLib.currentAudio).toBeNull()
  })

  it('starts a sequence, queues its remaining songs before other media, and avoids repeats from the existing queue', async () => {
    const song = (id: string): AudioTrackState => ({
      id, name: id, provider: 'Local', streamUrl: `kstream://localhost/local/${id}/stream`, mediaType: 'music',
    })
    const first = song('la_1')
    const second = song('la_2')
    const old = song('la_3')
    await act(async () => { currentLib.addToQueue(old); currentLib.addToQueue(second) })
    await act(async () => currentLib.playAudioSequence([first, second]))
    expect(currentLib.currentAudio).toEqual(first)
    expect(currentLib.audioQueue).toEqual([second, old])
    await act(async () => currentLib.playNextInQueue())
    expect(currentLib.currentAudio).toEqual(second)
    expect(currentLib.audioQueue).toEqual([old])
    await act(async () => currentLib.playAudioSequence([]))
    expect(currentLib.currentAudio).toEqual(second)
    expect(currentLib.audioQueue).toEqual([old])
  })

  it('signals only an actual same-source Music queue selection and leaves repeat policy intact', async () => {
    const first: AudioTrackState = {
      id: 'track-one', name: 'First', provider: 'Local', streamUrl: 'https://music.example/one.ogg', mediaType: 'music',
    }
    const duplicate = { ...first, name: 'Same source, separate queued occurrence' }
    const other = { ...first, streamUrl: 'https://music.example/two.ogg' }
    await act(async () => {
      currentLib.playAudio(first)
      currentLib.addToQueue(duplicate)
      currentLib.addToQueue(other)
      currentLib.cycleAudioRepeatMode()
    })
    expect(currentLib.audioRepeatMode).toBe('all')
    await act(async () => { currentLib.playNextInQueue() })
    expect(currentLib.currentAudio).toBe(duplicate)
    expect(currentLib.queuedMusicReplay).toEqual({ profileId: 'default', trackId: first.id, streamUrl: first.streamUrl })
    expect(currentLib.audioQueue).toEqual([other, first])
    await act(async () => { currentLib.playNextInQueue() })
    expect(currentLib.currentAudio).toBe(other)
    expect(currentLib.queuedMusicReplay).toBeNull()
    expect(currentLib.audioQueue).toEqual([first, duplicate])
  })

  it('moves an exact queue occurrence without restarting playback or changing repeat/shuffle', async () => {
    const playing: AudioTrackState = {
      id: 'playing', name: 'Playing track', provider: 'Local', streamUrl: 'https://music.example/now.mp3', mediaType: 'music',
    }
    const one = { ...playing, id: 'twice', name: 'Duplicate', streamUrl: 'https://music.example/twice.mp3' }
    const other = { ...playing, id: 'other', name: 'Other' }
    const repeated = { ...one }
    await act(async () => {
      currentLib.playAudio(playing)
      currentLib.addToQueue(one)
      currentLib.addToQueue(other)
      currentLib.addToQueue(repeated)
      currentLib.toggleAudioShuffle()
      currentLib.cycleAudioRepeatMode()
    })
    const rendered = currentLib.audioQueue
    await act(async () => currentLib.moveInQueue(rendered, 2, -1))
    expect(currentLib.audioQueue).toEqual([one, repeated, other])
    expect(currentLib.audioQueue[1]).toBe(repeated)
    expect(currentLib.currentAudio).toBe(playing)
    expect(currentLib.isAudioPlaying).toBe(true)
    expect(currentLib.audioShuffle).toBe(true)
    expect(currentLib.audioRepeatMode).toBe('all')
    expect(currentLib.queuedMusicReplay).toBeNull()
    await act(async () => currentLib.moveInQueue(rendered, 0, 1))
    expect(currentLib.audioQueue[0]).toBe(one)

    currentProfileId = 'different-queue-profile'
    localStorage.setItem('kinora.audio_queue.v1.different-queue-profile', JSON.stringify([other, playing]))
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.moveInQueue(rendered, 0, 1))
    expect(currentLib.audioQueue).toEqual([other, playing])
    expect(currentLib.currentAudio).toBeNull()
  })

  it('adds and removes a resource to/from personal library', async () => {
    const initialCount = currentLib.mySources.length
    const target = currentLib.allResources.find((r) => !currentLib.isInPersonalLibrary(r.id))!
    expect(currentLib.isInPersonalLibrary(target.id)).toBe(false)

    await act(async () => {
      currentLib.addToPersonalLibrary(target.id, 'My private note')
    })

    expect(currentLib.isInPersonalLibrary(target.id)).toBe(true)
    expect(currentLib.getResourceNotes(target.id)).toBe('My private note')
    expect(currentLib.mySources.length).toBe(initialCount + 1)
    expect(currentLib.mySources.some((s) => s.resourceId === target.id)).toBe(true)

    await act(async () => {
      currentLib.removeFromPersonalLibrary(target.id)
    })

    expect(currentLib.isInPersonalLibrary(target.id)).toBe(false)
    expect(currentLib.mySources.length).toBe(initialCount)
  })

  it('edits the latest profile when saving, disabling or removing a station', async () => {
    const station = DISCOVERED_RESOURCES.find((entry) => entry.category === 'radio' && entry.playbackUrl)!
    await act(async () => currentLib.addToPersonalLibrary(station.id))
    const owner = localStorage.getItem('kinora.personalMediaLibrary.v1')
    currentProfileId = 'new-radio-profile'
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.addToPersonalLibrary(station.id))
    expect(currentLib.isInPersonalLibrary(station.id)).toBe(true)
    await act(async () => currentLib.toggleSourceEnabled(station.id))
    expect(currentLib.isSourceEnabled(station.id)).toBe(false)
    await act(async () => currentLib.toggleResourcePlayback(station))
    expect(currentLib.currentAudio).toBeNull()
    await act(async () => currentLib.removeFromPersonalLibrary(station.id))
    expect(currentLib.isInPersonalLibrary(station.id)).toBe(false)
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1')).toBe(owner)
  })

  it('toggles favourite status', async () => {
    const target = currentLib.allResources[1]!
    expect(currentLib.isResourceFavourite(target.id)).toBe(false)

    await act(async () => {
      currentLib.toggleResourceFavourite(target.id)
    })

    expect(currentLib.isInPersonalLibrary(target.id)).toBe(true)
    expect(currentLib.isResourceFavourite(target.id)).toBe(true)

    await act(async () => {
      currentLib.toggleResourceFavourite(target.id)
    })

    expect(currentLib.isResourceFavourite(target.id)).toBe(false)
  })

  it('updates personal notes for a resource', async () => {
    const target = currentLib.allResources[2]!

    await act(async () => {
      currentLib.updateResourceNotes(target.id, 'Initial review')
    })
    expect(currentLib.getResourceNotes(target.id)).toBe('Initial review')

    await act(async () => {
      currentLib.updateResourceNotes(target.id, 'Updated review comments')
    })
    expect(currentLib.getResourceNotes(target.id)).toBe('Updated review comments')
  })

  it('does not claim an availability check succeeded in browser preview', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    const resource = currentLib.allResources[0]!

    await act(async () => {
      await currentLib.verifyResourceNow(resource.id)
    })

    const updated = currentLib.allResources.find((item) => item.id === resource.id)!
    expect(fetch).not.toHaveBeenCalled()
    expect(updated.verificationStatus).toBe('unsupported')
    expect(updated.lastVerified).toBe('Not checked')
    expect(updated.compatibilityNotes).toContain('no browser request was sent')
  })

  it('adds a custom resource and integrates it into allResources and mySources', async () => {
    const customData: Omit<MediaResource, 'id'> = {
      name: 'Custom Community FM',
      description: 'Independent local community radio station',
      resourceType: 'stream',
      category: 'radio',
      subcategory: 'Community radio',
      url: 'https://stream.community.example/live.mp3',
      provider: 'Community Radio Org',
      discoveryUrl: 'https://community.example',
      dateDiscovered: '2026-11-11',
      lastVerified: '2026-11-11',
      verificationStatus: 'verified',
      provides: 'Live FM audio broadcast',
      supportedByKinora: true,
      playbackUrl: 'https://stream.community.example/live.mp3',
      playbackType: 'audio',
      tags: ['community', 'radio', 'local'],
    }

    let generatedId = ''
    await act(async () => {
      generatedId = currentLib.addCustomResource(customData, 'Personal community favourite')
    })

    expect(generatedId).toMatch(/^custom-res-/)
    expect(currentLib.isInPersonalLibrary(generatedId)).toBe(true)
    expect(currentLib.getResourceNotes(generatedId)).toBe('Personal community favourite')

    const found = currentLib.allResources.find((r) => r.id === generatedId)
    expect(found).toBeDefined()
    expect(found?.name).toBe('Custom Community FM')
    expect(found?.category).toBe('radio')
  })

  it('exports and imports personal library correctly with JSON', async () => {
    const target = currentLib.allResources.find((r) => !currentLib.isInPersonalLibrary(r.id))!

    await act(async () => {
      currentLib.addToPersonalLibrary(target.id, 'Backup test note')
      currentLib.toggleResourceFavourite(target.id)
    })

    const exportedJson = currentLib.exportPersonalLibrary()
    expect(exportedJson).toContain('"app": "Kinora"')
    expect(exportedJson).toContain('"version": 1')
    expect(exportedJson).toContain(target.id)
    expect(exportedJson).toContain('Backup test note')

    let res!: { success: boolean; count: number }
    await act(async () => {
      res = currentLib.importPersonalLibrary(exportedJson)
    })
    expect(res.success).toBe(true)
    expect(res.count).toBeGreaterThanOrEqual(1)
    expect(currentLib.isInPersonalLibrary(target.id)).toBe(true)
    expect(currentLib.getResourceNotes(target.id)).toBe('Backup test note')
    expect(currentLib.isResourceFavourite(target.id)).toBe(true)
  })

  it('rejects malformed personal-library backup sections without changing saved items', async () => {
    const before = currentLib.mySources.map((item) => item.resourceId)
    let result!: { success: boolean; count: number; error?: string }
    await act(async () => {
      result = currentLib.importPersonalLibrary(JSON.stringify({ app: 'Kinora', version: 1, items: [], customResources: {} }))
    })
    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid personal library backup format')
    expect(currentLib.mySources.map((item) => item.resourceId)).toEqual(before)
  })

  it('manages audio playback controls and volume', async () => {
    await act(async () => {
      currentLib.playAudio({
        id: 'test-track',
        name: 'BBC Radio 6 Music',
        provider: 'BBC',
        streamUrl: 'https://stream.live.vc.bbcmedia.co.uk/bbc_6music',
      })
    })

    expect(currentLib.isAudioPlaying).toBe(true)
    expect(currentLib.currentAudio?.name).toBe('BBC Radio 6 Music')

    await act(async () => {
      currentLib.setAudioVolume(0.65)
    })
    expect(currentLib.audioVolume).toBe(0.65)

    await act(async () => {
      currentLib.toggleAudioPlay()
    })
    expect(currentLib.isAudioPlaying).toBe(false)

    await act(async () => {
      currentLib.stopAudio()
    })
    expect(currentLib.currentAudio).toBeNull()
    expect(currentLib.isAudioPlaying).toBe(false)
  })

  it('keeps the sleep timer through Pause and audio continuation but not a subsequent session after Stop', async () => {
    const chapter = (id: string): AudioTrackState => ({
      id, name: id, provider: 'Owned fixture', streamUrl: `https://fixture.invalid/${id}.wav`, mediaType: 'audiobook',
    })
    const first = chapter('first'), second = chapter('second'), nextSession = chapter('new-session')
    vi.useFakeTimers()
    try {
      await act(async () => { currentLib.playAudio(first); currentLib.setSleepTimer(1) })
      expect(currentLib.sleepTimerRemaining).toBe(60)
      await act(async () => currentLib.toggleAudioPlay())
      expect(currentLib.isAudioPlaying).toBe(false)
      expect(currentLib.sleepTimerRemaining).toBe(60)
      await act(async () => currentLib.playAudio(second))
      expect(currentLib.sleepTimerRemaining).toBe(60)
      await act(async () => currentLib.stopAudio())
      expect(currentLib.currentAudio).toBeNull()
      expect(currentLib.sleepTimerRemaining).toBeNull()
      await act(async () => currentLib.playAudio(nextSession))
      await act(async () => { vi.advanceTimersByTime(61_000) })
      expect(currentLib.currentAudio?.id).toBe(nextSession.id)
      expect(currentLib.isAudioPlaying).toBe(true)
      expect(currentLib.sleepTimerRemaining).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps custom radio URLs in memory but out of persisted station history', async () => {
    const customStation = {
      id: 'custom-radio-test',
      name: 'Private test station',
      provider: 'Custom Radio Stream',
      streamUrl: 'https://radio.example/live?token=private-value',
      mediaType: 'radio' as const,
    }

    await act(async () => {
      currentLib.playAudio(customStation)
    })

    expect(currentLib.currentAudio?.streamUrl).toBe(customStation.streamUrl)
    expect(currentLib.recentlyPlayedStations).toEqual([])
    await act(async () => currentLib.reportRadioPlayback(customStation, true))
    expect(currentLib.recentlyPlayedStations[0]?.streamUrl).toBe(customStation.streamUrl)
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).not.toContain('private-value')
  })

  it('removes legacy custom radio URLs when restoring persisted station history', async () => {
    await act(async () => root.unmount())
    localStorage.setItem('kinora.recently_played_stations.v1', JSON.stringify([
      { id: 'custom-radio-old', name: 'Old custom station', provider: 'Custom Radio Stream', streamUrl: 'https://radio.example/live?token=legacy-secret' },
      { id: 'public-station', name: 'Public station', provider: 'Example Radio', streamUrl: 'https://radio.example/public.mp3' },
      { id: 'old-music-item', name: 'Old Music Item', provider: 'Music Provider', streamUrl: 'https://audio.example/music.mp3', mediaType: 'music' },
    ]))

    root = createRoot(host)
    await act(async () => root.render(<TestHookComponent />))

    expect(currentLib.recentlyPlayedStations.map((station) => station.id)).toEqual(['public-station'])
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).not.toContain('legacy-secret')
  })

  it('keeps only radio tracks in recently played stations', async () => {
    await act(async () => currentLib.playAudio({
      id: 'music-track', name: 'Music Track', provider: 'Music Source',
      streamUrl: 'https://audio.example/music.mp3', mediaType: 'music',
    }))
    expect(currentLib.recentlyPlayedStations).toEqual([])

    const station: AudioTrackState = {
      id: 'radio-track', name: 'Radio Track', provider: 'Radio Source',
      streamUrl: 'https://radio.example/live.mp3', mediaType: 'radio',
    }
    await act(async () => currentLib.playAudio(station))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.recentlyPlayedStations).toEqual([])
    await act(async () => currentLib.reportRadioPlayback(station, true))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    expect(currentLib.recentlyPlayedStations.map((track) => track.id)).toEqual(['radio-track'])
    await act(async () => currentLib.reportRadioPlayback(station, false))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    const replacement = { ...station, id: 'other-station', streamUrl: 'https://other.example/live.mp3' }
    await act(async () => currentLib.playAudio(replacement))
    await act(async () => currentLib.reportRadioPlayback(station, true))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.recentlyPlayedStations.map((track) => track.id)).toEqual(['radio-track'])
  })

  it('only exposes a running analyzer reported for the exact current confirmed station', async () => {
    const station: AudioTrackState = {
      id: 'station-id', name: 'Exact station', provider: 'Local radio',
      streamUrl: 'https://radio.example/first.ogg', mediaType: 'radio',
    }
    const replacement = { ...station, streamUrl: 'https://radio.example/replacement.ogg' }
    const firstAnalyser = { id: 'first-analyser-must-not-persist' } as unknown as AnalyserNode
    const secondAnalyser = { id: 'second-analyser' } as unknown as AnalyserNode
    await act(async () => currentLib.playAudio(station))
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(station, true, firstAnalyser))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    expect(currentLib.radioAnalyser).toBe(firstAnalyser)
    expect(localStorage.getItem('kinora.recently_played_stations.v1')).not.toContain('first-analyser-must-not-persist')

    await act(async () => currentLib.playAudio(replacement))
    await act(async () => currentLib.reportRadioPlayback(station, true, firstAnalyser))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(replacement, true))
    expect(currentLib.radioPlaybackConfirmed).toBe(true)
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(replacement, true, secondAnalyser))
    expect(currentLib.radioAnalyser).toBe(secondAnalyser)
    await act(async () => currentLib.reportRadioPlayback(replacement, false))
    expect(currentLib.radioAnalyser).toBeNull()
    await act(async () => currentLib.reportRadioPlayback(replacement, true, secondAnalyser))
    currentProfileId = 'different-listener'
    await act(async () => root.render(<TestHookComponent />))
    expect(currentLib.radioPlaybackConfirmed).toBe(false)
    expect(currentLib.radioAnalyser).toBeNull()
  })

  it('isolates personal library data across different profiles', async () => {
    let lib1!: PersonalMediaLibrary
    let lib2!: PersonalMediaLibrary

    function DualProfileHarness() {
      lib1 = usePersonalMediaLibrary('profile-alpha')
      lib2 = usePersonalMediaLibrary('profile-beta')
      return null
    }

    await act(async () => {
      root.render(<DualProfileHarness />)
    })

    const target = lib1.allResources.find((r) => !lib1.isInPersonalLibrary(r.id))!

    await act(async () => {
      lib1.addToPersonalLibrary(target.id, 'Alpha specific note')
      lib1.toggleResourceFavourite(target.id)
    })

    // Profile Alpha has the item
    expect(lib1.isInPersonalLibrary(target.id)).toBe(true)
    expect(lib1.getResourceNotes(target.id)).toBe('Alpha specific note')
    expect(lib1.isResourceFavourite(target.id)).toBe(true)

    // Profile Beta does not leak Alpha data
    expect(lib2.isInPersonalLibrary(target.id)).toBe(false)
    expect(lib2.getResourceNotes(target.id)).toBe('')
    expect(lib2.isResourceFavourite(target.id)).toBe(false)

    // Scoped storage keys exist independently
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1.profile-alpha')).not.toBeNull()
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1.profile-beta')).not.toBeNull()
  })

  it('does not copy the previous profile library when switching profiles', async () => {
    const target = currentLib.allResources[0]!
    await act(async () => currentLib.addToPersonalLibrary(target.id, 'primary only'))
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1')).toContain(target.id)
    const writesForChild: string[] = []
    const nativeSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'kinora.personalMediaLibrary.v1.profile-child') writesForChild.push(value)
      nativeSetItem(key, value)
    })

    currentProfileId = 'profile-child'
    await act(async () => root.render(<TestHookComponent />))

    expect(writesForChild.every((value) => !value.includes(target.id))).toBe(true)
    expect(currentLib.isInPersonalLibrary(target.id)).toBe(false)
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1.profile-child')).not.toContain(target.id)
  })

  it('keeps Previous Music history limited to acknowledged selections without changing Up Next', async () => {
    const makeMusic = (suffix: string): AudioTrackState => ({
      id: 'la_history' + suffix, name: suffix, provider: 'Local Music',
      streamUrl: 'http://kstream.localhost/local/la_history' + suffix + '/stream', mediaType: 'music',
    })
    const [heard, refused, next, queued] = [
      makeMusic('Heard'), makeMusic('Refused'), makeMusic('Next'), makeMusic('Queued'),
    ] as const
    await act(async () => root.render(<TestHookComponent />))
    await act(async () => currentLib.addToQueue(queued))
    await act(async () => currentLib.playAudio(heard))
    const acknowledged = currentLib.musicHistoryOccurrence!
    await act(async () => currentLib.reportMusicHistoryPlayback(acknowledged))
    // Same source can be selected again without a new native playing event.
    await act(async () => currentLib.playAudio({ ...heard }))
    expect(currentLib.musicHistoryOccurrence).toBe(acknowledged)
    await act(async () => currentLib.updateAudioLyrics('local authored text'))
    expect(currentLib.musicHistoryOccurrence).toBe(acknowledged)
    await act(async () => currentLib.playAudio(refused))
    const retired = currentLib.musicHistoryOccurrence!
    await act(async () => currentLib.playAudio(next))
    const live = currentLib.musicHistoryOccurrence!
    expect(retired).not.toBe(live)
    await act(async () => currentLib.reportMusicHistoryPlayback(retired))
    await act(async () => currentLib.reportMusicHistoryPlayback(live))
    expect(currentLib.audioHistory.map((track) => track.id)).toEqual([heard.id])
    expect(currentLib.audioQueue.map((track) => track.id)).toEqual([queued.id])
    await act(async () => currentLib.playPreviousTrack())
    expect(currentLib.currentAudio?.id).toBe(heard.id)
    expect(currentLib.musicHistoryOccurrence).not.toBe(acknowledged)
    expect(currentLib.audioHistory).toEqual([])
    expect(currentLib.audioQueue.map((track) => track.id)).toEqual([next.id, queued.id])
  })

  it('shows the next profile audio queue immediately when switching profiles', async () => {
    const betaTrack: AudioTrackState = {
      id: 'beta-track', name: 'Beta Track', provider: 'Beta Library',
      streamUrl: 'https://audio.example/beta.mp3', mediaType: 'music',
    }
    localStorage.setItem('kinora.audio_queue.v1.profile-beta', JSON.stringify([betaTrack]))
    currentProfileId = 'profile-alpha'
    let queueSeenDuringSwitch: string[] = []
    let audioStateSeenDuringSwitch: { current: string | null; playing: boolean; error: string | null; history: string[]; recent: string[]; sleepTimer: number | null } | null = null
    function ProfileHarness() {
      currentLib = usePersonalMediaLibrary(currentProfileId)
      if (currentProfileId === 'profile-beta') {
        queueSeenDuringSwitch = currentLib.audioQueue.map((track) => track.id)
        audioStateSeenDuringSwitch = {
          current: currentLib.currentAudio?.id ?? null,
          playing: currentLib.isAudioPlaying,
          error: currentLib.audioError,
          history: currentLib.audioHistory.map((track) => track.id),
          recent: currentLib.recentlyPlayedStations.map((track) => track.id),
          sleepTimer: currentLib.sleepTimerRemaining,
        }
      }
      return null
    }

    await act(async () => root.render(<ProfileHarness />))
    const alphaTrack: AudioTrackState = {
      id: 'alpha-track', name: 'Alpha Track', provider: 'Alpha Library',
      streamUrl: 'https://audio.example/alpha.mp3', mediaType: 'music',
    }
    await act(async () => currentLib.playAudio(alphaTrack))
    await act(async () => currentLib.playAudio({ ...alphaTrack, id: 'alpha-track-2', name: 'Alpha Track 2' }))
    await act(async () => currentLib.setAudioError('Alpha error'))
    await act(async () => currentLib.setSleepTimer(10))
    expect(currentLib.currentAudio?.id).toBe('alpha-track-2')
    expect(currentLib.isAudioPlaying).toBe(true)
    expect(currentLib.sleepTimerRemaining).toBe(600)

    currentProfileId = 'profile-beta'
    await act(async () => root.render(<ProfileHarness />))
    expect(queueSeenDuringSwitch).toEqual(['beta-track'])
    expect(audioStateSeenDuringSwitch).toEqual({ current: null, playing: false, error: null, history: [], recent: [], sleepTimer: null })
    expect(currentLib.currentAudio).toBeNull()
    expect(currentLib.isAudioPlaying).toBe(false)
    expect(currentLib.audioHistory).toEqual([])
    expect(currentLib.sleepTimerRemaining).toBeNull()
    expect(currentLib.audioQueue.map((track) => track.id)).toEqual(['beta-track'])
  })
})
