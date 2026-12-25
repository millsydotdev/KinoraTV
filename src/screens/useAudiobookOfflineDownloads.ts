import { useTrackedDownloadAdmission } from '../components/useTrackedDownloadAdmission'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AudiobookChapter, FeedAudiobook } from '../lib/audiobookFeed'
import {
  audiobookOfflineExtension, exactAudiobookDownload, isCompleteAudiobookDownload, loadAudiobookDownloadBindings,
  openSavedAudiobookChapter, saveAudiobookDownloadBinding, type AudiobookDownloadBindings,
} from '../lib/audiobookOffline'
import { getDownloads, type DownloadItem } from '../lib/native'
import { downloadCleanupPending } from '../lib/downloader'

export function useAudiobookOfflineDownloads(profileId: string, bookId: string | null) {
  const startDownload = useTrackedDownloadAdmission()
  const [bindings, setBindings] = useState<AudiobookDownloadBindings | null>(() => {
    try { return loadAudiobookDownloadBindings(localStorage, profileId) } catch { return null }
  })
  const [items, setItems] = useState<DownloadItem[] | null>(null)
  const [listError, setListError] = useState(false)
  const [notice, setNotice] = useState<{ bookId: string; message: string; error?: boolean } | null>(null)
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set())
  const [unlinked, setUnlinked] = useState<ReadonlySet<string>>(new Set())
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set())
  const lifetime = useRef(0)
  const refreshId = useRef(0)
  const locked = useRef(new Set<string>())
  const activeBook = useRef(bookId)
  const playSequence = useRef(0)
  const cancelPendingPlay = () => { playSequence.current++ }
  useLayoutEffect(() => {
    activeBook.current = bookId
    // Even returning to a previous book cannot renew ownership of its old file check.
    playSequence.current++
  }, [bookId])

  useEffect(() => () => { lifetime.current++ }, [])

  const refresh = useCallback(async () => {
    if (!bindings || Object.keys(bindings).length === 0) return null
    const request = ++refreshId.current
    const view = lifetime.current
    try {
      const ids = new Set(Object.values(bindings))
      const next = (await getDownloads(true)).filter((item) => ids.has(item.id))
      if (view === lifetime.current && request === refreshId.current) {
        setItems(next)
        setListError(false)
      }
      return next
    } catch {
      if (view === lifetime.current && request === refreshId.current) {
        setItems(null)
        setListError(true)
      }
      return null
    }
  }, [bindings])

  useEffect(() => { if (bookId) void refresh() }, [bookId, refresh])
  const pending = !!items?.some((item) => item.status === 'queued' || item.status === 'downloading')
  useEffect(() => {
    if (!bookId || !pending) return
    let refreshing = false
    const timer = window.setInterval(() => {
      if (refreshing) return
      refreshing = true
      void refresh().finally(() => { refreshing = false })
    }, 1500)
    return () => window.clearInterval(timer)
  }, [bookId, pending, refresh])

  const withChapter = async (chapter: AudiobookChapter, task: (view: number) => Promise<void>) => {
    if (locked.current.has(chapter.id)) return
    const view = lifetime.current
    locked.current.add(chapter.id)
    setWorking((previous) => new Set(previous).add(chapter.id))
    setNotice(null)
    try {
      await task(view)
    } finally {
      locked.current.delete(chapter.id)
      if (view === lifetime.current) setWorking((previous) => {
        const next = new Set(previous)
        next.delete(chapter.id)
        return next
      })
    }
  }

  const save = (book: FeedAudiobook, chapter: AudiobookChapter) => withChapter(chapter, async (view) => {
    const ext = audiobookOfflineExtension(chapter.url)
    if (!bindings || !ext || unlinked.has(chapter.id)) return
    const id = bindings[chapter.id]
    if (id) {
      const current = await refresh()
      const item = exactAudiobookDownload(chapter, id, current ?? [])
      if (view !== lifetime.current || !current) return
      if (item && downloadCleanupPending(item)) {
        setNotice({ bookId: book.id, message: 'Finish the previous download cleanup in Downloads before saving this chapter again.', error: true })
        return
      }
      if (item && item.status !== 'cancelled') return
      // An unknown row with the bound ID is not permission to overwrite the binding.
      if (!item && current.some((row) => row.id === id)) return
    }
    let started: DownloadItem
    try {
      const item = await startDownload('provider-file', chapter.url, `${book.title} · ${chapter.title}`, 'audio', ext)
      if (!item || !exactAudiobookDownload(chapter, item.id, [item]) ||
          !['queued', 'downloading', 'completed'].includes(item.status)) {
        throw new Error('No matching download was started.')
      }
      started = item
    } catch {
      if (view === lifetime.current) setNotice({ bookId: book.id, message: 'Could not start this chapter download.', error: true })
      return
    }
    try {
      // Capture the original profile. A later profile transition must not adopt its download.
      const linked = saveAudiobookDownloadBinding(localStorage, profileId, chapter.id, started.id)
      if (view !== lifetime.current) return
      refreshId.current++
      setBindings(linked)
      setItems((previous) => [...(previous ?? []).filter((item) => item.id !== started.id), started])
      setNotice({ bookId: book.id, message: 'Chapter download requested. You can follow its progress in Downloads.' })
    } catch {
      if (view !== lifetime.current) return
      setUnlinked((previous) => new Set(previous).add(chapter.id))
      setNotice({ bookId: book.id, message: 'The download is in Downloads, but it could not be linked to this chapter.', error: true })
    }
  })

  const play = (book: FeedAudiobook, chapter: AudiobookChapter, onReady: (url: string) => void) => {
    const id = bindings?.[chapter.id]
    if (!id || locked.current.has(chapter.id) || activeBook.current !== book.id) return
    const request = ++playSequence.current
    return withChapter(chapter, async (view) => {
      const ownsPlayback = () => view === lifetime.current && activeBook.current === book.id && request === playSequence.current
      const current = await refresh()
      if (!ownsPlayback()) return
      const saved = await openSavedAudiobookChapter(chapter, id, current ?? [])
      if (!ownsPlayback()) return
      if (!saved) {
        setUnavailable((previous) => new Set(previous).add(id))
        setNotice({ bookId: book.id, message: 'The saved chapter is unavailable. Check it in Downloads.', error: true })
        void refresh()
        return
      }
      setUnavailable((previous) => {
        if (!previous.has(id)) return previous
        const next = new Set(previous)
        next.delete(id)
        return next
      })
      onReady(saved)
    })
  }

  function status(chapter: AudiobookChapter) {
    const id = bindings?.[chapter.id]
    const item = exactAudiobookDownload(chapter, id, items ?? [])
    return {
      item, complete: isCompleteAudiobookDownload(item), working: working.has(chapter.id), unlinked: unlinked.has(chapter.id),
      unavailable: !!id && unavailable.has(id),
      checking: !!id && items === null, mismatched: !!id && !item && !!items?.some((row) => row.id === id),
    }
  }

  return { bindings, listError, notice: notice?.bookId === bookId ? notice : null, refresh, save, play, cancelPendingPlay, status }
}
