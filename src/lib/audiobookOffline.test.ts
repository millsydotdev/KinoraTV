// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AudiobookChapter } from './audiobookFeed'
import {
  audiobookOfflineExtension, exactAudiobookDownload, isCompleteAudiobookDownload,
  loadAudiobookDownloadBindings, openSavedAudiobookChapter, saveAudiobookDownloadBinding,
} from './audiobookOffline'
import { parseDownloadItem } from './native'

const chapter: AudiobookChapter = {
  id: 'ab-' + '1'.repeat(64), title: 'Chapter One', url: 'https://books.example.test/one.mp3?fixture=1',
}
const other = { ...chapter, id: 'ab-' + '2'.repeat(64), url: 'https://books.example.test/two.mp3' }
const item = parseDownloadItem({
  id: 'owned-download', url: chapter.url, title: 'Different stored title', kind: 'audio',
  extension: 'mp3', status: 'completed', downloadedBytes: 512,
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('authored audiobook offline ownership', () => {
  it('stores only IDs, preserves another chapter, and does not adopt bindings into another profile', () => {
    saveAudiobookDownloadBinding(localStorage, 'first', chapter.id, item.id)
    const bindings = saveAudiobookDownloadBinding(localStorage, 'first', other.id, 'other-download')
    expect(bindings).toEqual({ [chapter.id]: item.id, [other.id]: 'other-download' })
    expect(loadAudiobookDownloadBindings(localStorage, 'second')).toEqual({})
    const saved = localStorage.getItem('kinora.audiobook_offline_ids.v1.first')
    expect(saved).not.toContain('books.example')
    expect(saved).not.toContain('Chapter')
    expect(() => saveAudiobookDownloadBinding(localStorage, 'first', other.id, item.id)).toThrow()
    expect(localStorage.getItem('kinora.audiobook_offline_ids.v1.first')).toBe(saved)
  })

  it('does not overwrite unreadable or failed binding storage', () => {
    const key = 'kinora.audiobook_offline_ids.v1.first'
    localStorage.setItem(key, '{"invalid-binding":"owned-download"}')
    expect(() => saveAudiobookDownloadBinding(localStorage, 'first', chapter.id, item.id)).toThrow()
    expect(localStorage.getItem(key)).toBe('{"invalid-binding":"owned-download"}')
    const failure = { getItem: () => null, setItem: vi.fn(() => { throw new Error('quota') }) }
    expect(() => saveAudiobookDownloadBinding(failure, 'first', chapter.id, item.id)).toThrow('quota')
  })

  it('checks exact prior binding and current owner before mutation, and never rolls back a different readback',()=>{
    const key='kinora.audiobook_offline_ids.v1.first'
    const original=JSON.stringify({[chapter.id]:'previous'})
    let raw=original,owner=true,reads=0
    const storage={getItem:vi.fn(()=>{if(++reads===2)owner=false;return raw}),setItem:vi.fn((_key:string,value:string)=>{raw=value})}
    expect(()=>saveAudiobookDownloadBinding(storage,'first',chapter.id,item.id,()=>owner,'previous')).toThrow()
    expect(storage.setItem).not.toHaveBeenCalled();expect(raw).toBe(original)
    owner=true;reads=0;storage.getItem.mockImplementation(()=>raw)
    expect(()=>saveAudiobookDownloadBinding(storage,'first',chapter.id,item.id,()=>owner,'different-peer')).toThrow()
    expect(storage.setItem).not.toHaveBeenCalled();expect(raw).toBe(original)
    const peer=JSON.stringify({[chapter.id]:'peer-winner'})
    storage.setItem.mockImplementation((slot)=>{expect(slot).toBe(key);raw=peer})
    expect(()=>saveAudiobookDownloadBinding(storage,'first',chapter.id,item.id,()=>owner,'previous')).toThrow('could not be confirmed')
    expect(storage.setItem).toHaveBeenCalledOnce();expect(raw).toBe(peer)
  })

  it('offers only direct known audio extensions and checks original URL, item ID and kind rather than titles', () => {
    expect(audiobookOfflineExtension(chapter.url)).toBe('mp3')
    expect(audiobookOfflineExtension('https://books.example.test/book.M4A?part=3')).toBe('m4a')
    expect(audiobookOfflineExtension('https://books.example.test/book.flac')).toBeNull()
    expect(audiobookOfflineExtension('https://books.example.test/list.m3u8?as=book.mp3')).toBeNull()
    expect(audiobookOfflineExtension('https://test:hidden@books.example.test/book.mp3')).toBeNull()
    expect(exactAudiobookDownload(chapter, item.id, [item])).toBe(item)
    expect(exactAudiobookDownload(other, item.id, [item])).toBeUndefined()
    expect(exactAudiobookDownload(chapter, 'other-download', [{ ...item, title: chapter.title }])).toBeUndefined()
    expect(exactAudiobookDownload(chapter, item.id, [{ ...item, kind: 'video' }])).toBeUndefined()
    expect(exactAudiobookDownload(chapter, item.id, [{ ...item, extension: 'm4a' }])).toBeUndefined()
    expect(isCompleteAudiobookDownload({ ...item, downloadedBytes: 0 })).toBe(false)
    expect(isCompleteAudiobookDownload({ ...item, status: 'queued' })).toBe(false)
  })

  it('uses HEAD only for an owned exact completed file, and needs the recorded byte length', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { headers: { 'Content-Length': '12' } }))
      .mockResolvedValueOnce(new Response(null, { headers: { 'Content-Length': '512' } }))
    vi.stubGlobal('fetch', fetch)
    await expect(openSavedAudiobookChapter(other, item.id, [item])).resolves.toBeNull()
    await expect(openSavedAudiobookChapter(chapter, item.id, [{ ...item, status: 'downloading' }])).resolves.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    await expect(openSavedAudiobookChapter(chapter, item.id, [item])).resolves.toBeNull()
    await expect(openSavedAudiobookChapter(chapter, item.id, [item])).resolves.toBeNull()
    await expect(openSavedAudiobookChapter(chapter, item.id, [item])).resolves.toBe('kstream://localhost/downloads/owned-download/video.mp3')
    expect(fetch).toHaveBeenCalledWith('kstream://localhost/downloads/owned-download/video.mp3', { method: 'HEAD', cache: 'no-store' })
  })
})
