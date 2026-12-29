// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { getMusicHistoryStorage, readMusicHistory } from '../lib/musicHistory'
import { usePersonalMediaLibrary } from './mediaLibrary'

describe('music history server rendering', () => {
  it('never opens process storage for personal library, queue or audio preferences on the server', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const reads: string[] = []
    let opens = 0
    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() {
          opens++
          return { getItem(key: string) {
            reads.push(key)
            if (key.startsWith('kinora.audio_shuffle.')) return '1'
            if (key.startsWith('kinora.audio_repeat.')) return 'all'
            return null
          } }
        },
      })
      function ServerAudio() {
        const lib = usePersonalMediaLibrary('ssr-profile-fixture')
        return <output>{[lib.audioQueue.length, lib.audioShuffle, lib.audioRepeatMode, lib.recentlyPlayedStations.length].join('/')}</output>
      }
      const markup = renderToStaticMarkup(<ServerAudio />)
      expect(reads).toEqual([])
      expect(opens).toBe(0)
      expect(markup).toBe('<output>0/false/off/0</output>')
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('renders an empty initial history when no browser window or storage exists', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    if (original?.configurable) Reflect.deleteProperty(globalThis, 'localStorage')
    try {
    function ServerRenderedLibrary() {
      const library = usePersonalMediaLibrary('ssr-profile-fixture')
      return <output>{library.musicHistory.length}</output>
    }

    expect(typeof window).toBe('undefined')
    expect(getMusicHistoryStorage()).toBeNull()
    expect(readMusicHistory(null, 'ssr-profile-fixture')).toEqual({ raw: null, entries: [], unavailable: false })
    expect(renderToStaticMarkup(<ServerRenderedLibrary />)).toBe('<output>0</output>')
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original)
    }
  })

  it('does not use process-global localStorage for music history during server rendering', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const touched = { getItem: 0, setItem: 0, removeItem: 0 }
    const isMusicHistoryKey = (key: string) => key.startsWith('kinora.music_history.v1.')
    const processGlobalStorage = {
      getItem: (key: string) => { if (isMusicHistoryKey(key)) touched.getItem += 1; return null },
      setItem: (key: string) => { if (isMusicHistoryKey(key)) touched.setItem += 1 },
      removeItem: (key: string) => { if (isMusicHistoryKey(key)) touched.removeItem += 1 },
    }
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => processGlobalStorage,
      set: () => {},
    })
    try {
      function ServerRenderedLibrary() {
        const library = usePersonalMediaLibrary('ssr-profile-fixture')
        return <output>{library.musicHistory.length}</output>
      }

      expect(typeof window).toBe('undefined')
      expect(renderToStaticMarkup(<ServerRenderedLibrary />)).toBe('<output>0</output>')
      expect(getMusicHistoryStorage()).toBeNull()
      expect(readMusicHistory(null, 'ssr-profile-fixture')).toEqual({ raw: null, entries: [], unavailable: false })
      expect(touched).toEqual({ getItem: 0, setItem: 0, removeItem: 0 })
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})
