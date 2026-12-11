import { describe, expect, it } from 'vitest'
import { isAudiobookPositionSeekable, readAudiobookBookmarks, removeAudiobookBookmark, saveAudiobookBookmark } from './audiobookBookmarks'

const storage = () => {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('audiobook bookmarks', () => {
  it('keeps exact milliseconds and limits mutations to the right profile and chapter', () => {
    const backing = storage()
    const one = { id: 'first', trackId: 'chapter1', label: ' River crossing ', positionMs: 1832 }
    const two = { id: 'second', trackId: 'chapter2', label: ' Village ', positionMs: 59171 }
    saveAudiobookBookmark(backing, 'alice', one)
    saveAudiobookBookmark(backing, 'alice', two)
    expect(readAudiobookBookmarks(backing, 'bob')).toEqual([])
    expect(removeAudiobookBookmark(backing, 'alice', 'chapter1', two.id)).toHaveLength(2)
    expect(removeAudiobookBookmark(backing, 'alice', 'chapter1', one.id)).toEqual([{ ...two, label: 'Village' }])
  })

  it('does not evict an unreadable legacy value while saving', () => {
    const backing = storage()
    backing.setItem('kinora.audiobook_bookmarks.v1.default', '{bad json')
    expect(() => saveAudiobookBookmark(backing, 'default', { id: 'mark', trackId: 'ch', label: 'Mark', positionMs: 1 })).toThrow()
    expect(backing.getItem('kinora.audiobook_bookmarks.v1.default')).toBe('{bad json')
  })

  it('only accepts supported, nonterminal seek ranges', () => {
    const media = { duration: 100, seekable: { length: 2, start: (index: number) => index ? 80 : 20, end: (index: number) => index ? 100 : 45 } }
    expect(isAudiobookPositionSeekable(media, 83.254)).toBe(true)
    expect(isAudiobookPositionSeekable(media, 60)).toBe(false)
    expect(isAudiobookPositionSeekable(media, 100)).toBe(false)
    expect(isAudiobookPositionSeekable({ ...media, duration: Infinity }, 38)).toBe(false)
  })
})
