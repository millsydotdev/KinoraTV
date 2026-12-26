import { useTrackedDownloadAdmission } from '../components/useTrackedDownloadAdmission'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AudiobookChapter, FeedAudiobook } from '../lib/audiobookFeed'
import {
  audiobookOfflineExtension, audiobookDownloadBindingKey, exactAudiobookDownload, isCompleteAudiobookDownload, loadAudiobookDownloadBindings,
  openSavedAudiobookChapter, saveAudiobookDownloadBinding, type AudiobookDownloadBindings,
} from '../lib/audiobookOffline'
import { getDownloads, type DownloadItem } from '../lib/native'
import { downloadCleanupPending } from '../lib/downloader'
import { DownloadAdmissionBusyError } from '../lib/downloadAdmission'

export function useAudiobookOfflineDownloads(profileId: string, bookId: string | null, sourceScope:string, sourceCurrent:(book:FeedAudiobook,chapter:AudiobookChapter)=>boolean) {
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
  const bindingGeneration=useRef(0)
  const locked = useRef(new Map<string,symbol>())
  const scope=useMemo(()=>Symbol('audiobook-offline-source'),[profileId,bookId,sourceScope])
  const currentScope=useRef<symbol|null>(null)
  const activeBook = useRef(bookId)
  const playSequence = useRef(0)
  const cancelPendingPlay = () => { playSequence.current++ }
  useLayoutEffect(() => {
    activeBook.current = bookId
    currentScope.current=scope
    lifetime.current++;refreshId.current++;playSequence.current++
    locked.current.clear();setWorking(new Set());setNotice(null)
    // A→B→A book/source selection cannot renew an old admitted chapter action.
    return ()=>{if(currentScope.current===scope)currentScope.current=null;lifetime.current++;refreshId.current++;playSequence.current++}
  }, [bookId,scope])

  useEffect(()=>{
    const changed=(event:StorageEvent)=>{
      if(event.key!==null&&event.key!==audiobookDownloadBindingKey(profileId))return
      bindingGeneration.current++;refreshId.current++;setItems(null)
      try{setBindings(loadAudiobookDownloadBindings(localStorage,profileId))}
      catch{setBindings(null);setListError(true)}
    }
    window.addEventListener('storage',changed)
    return()=>window.removeEventListener('storage',changed)
  },[profileId])

  const refresh = useCallback(async () => {
    if (currentScope.current!==scope || !bindings || Object.keys(bindings).length === 0) return null
    const request = ++refreshId.current
    const view = lifetime.current
    try {
      const ids = new Set(Object.values(bindings))
      const next = (await getDownloads(true)).filter((item) => ids.has(item.id))
      if (currentScope.current===scope && view === lifetime.current && request === refreshId.current) {
        setItems(next)
        setListError(false)
      }
      return next
    } catch {
      if (currentScope.current===scope && view === lifetime.current && request === refreshId.current) {
        setItems(null)
        setListError(true)
      }
      return null
    }
  }, [bindings,scope])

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

  const withChapter = async (book:FeedAudiobook,chapter: AudiobookChapter, task: (witness:{current:()=>boolean;viewCurrent:()=>boolean;publicationCurrent:()=>boolean;raw:string|null}) => Promise<void>) => {
    if (currentScope.current!==scope||locked.current.has(chapter.id)||!sourceCurrent(book,chapter)) return
    const view = lifetime.current,token=Symbol('audiobook-chapter-action'),revision=bindingGeneration.current
    let raw:string|null
    try{raw=localStorage.getItem(audiobookDownloadBindingKey(profileId))}catch{return}
    if(currentScope.current!==scope||view!==lifetime.current||revision!==bindingGeneration.current||!sourceCurrent(book,chapter))return
    locked.current.set(chapter.id,token)
    const viewCurrent=()=>currentScope.current===scope&&view===lifetime.current&&locked.current.get(chapter.id)===token&&sourceCurrent(book,chapter)
    const publicationCurrent=()=>revision===bindingGeneration.current&&viewCurrent()&&revision===bindingGeneration.current
    const owns=()=>{
      if(!publicationCurrent())return false
      try{return localStorage.getItem(audiobookDownloadBindingKey(profileId))===raw&&publicationCurrent()}catch{return false}
    }
    setWorking((previous) => new Set(previous).add(chapter.id))
    setNotice(null)
    try {
      if(owns())await task({current:owns,viewCurrent,publicationCurrent,raw})
    } finally {
      if(locked.current.get(chapter.id)===token){
        locked.current.delete(chapter.id)
        if (currentScope.current===scope&&view === lifetime.current) setWorking((previous) => {
          const next = new Set(previous)
          next.delete(chapter.id)
          return next
        })
      }
    }
  }

  const save = (book: FeedAudiobook, chapter: AudiobookChapter) => withChapter(book,chapter, async (witness) => {
    const owns=witness.current
    const ext = audiobookOfflineExtension(chapter.url)
    if (!bindings || !ext || unlinked.has(chapter.id)) return
    const id = bindings[chapter.id]
    if (id) {
      const current = await refresh()
      const item = exactAudiobookDownload(chapter, id, current ?? [])
      if (!owns() || !current) return
      if (item && downloadCleanupPending(item)) {
        setNotice({ bookId: book.id, message: 'Finish the previous download cleanup in Downloads before saving this chapter again.', error: true })
        return
      }
      if (item && item.status !== 'cancelled') return
      // An unknown row with the bound ID is not permission to overwrite the binding.
      if (!item && current.some((row) => row.id === id)) return
    }
    if(!owns())return
    try{
      const live=loadAudiobookDownloadBindings(localStorage,profileId)
      if((live[chapter.id]??null)!==(id??null)||!owns()){
        if(owns())setNotice({bookId:book.id,message:'The saved chapter link changed. Check Downloads before retrying.',error:true})
        return
      }
    }catch{if(owns())setNotice({bookId:book.id,message:'Saved chapter links could not be checked.',error:true});return}
    let started: DownloadItem
    try {
      const item = await startDownload('provider-file', chapter.url, `${book.title} · ${chapter.title}`, 'audio', ext,undefined,owns)
      if (!item || !exactAudiobookDownload(chapter, item.id, [item]) ||
          !['queued', 'downloading', 'completed'].includes(item.status)) {
        throw new Error('No matching download was started.')
      }
      started = item
    } catch(error) {
      if (owns()) setNotice({ bookId: book.id, message: error instanceof DownloadAdmissionBusyError?error.message:'Could not confirm this chapter download. Check Downloads before retrying.', error: !(error instanceof DownloadAdmissionBusyError) })
      return
    }
    try {
      // The native transfer is real even on retirement; never adopt it into
      // an escaped profile/book/chapter binding or replace a peer's link.
      if(!owns()){
        if(witness.viewCurrent())setNotice({bookId:book.id,message:'The download is in Downloads, but it could not be linked to this chapter.',error:true})
        return
      }
      const linked = saveAudiobookDownloadBinding(localStorage, profileId, chapter.id, started.id,witness.publicationCurrent,id??null,witness.raw)
      if (!witness.publicationCurrent() || localStorage.getItem(audiobookDownloadBindingKey(profileId))!==JSON.stringify(linked) || !witness.publicationCurrent()) return
      refreshId.current++
      setBindings(linked)
      setItems((previous) => [...(previous ?? []).filter((item) => item.id !== started.id), started])
      setNotice({ bookId: book.id, message: started.status==='completed'?'Chapter download complete. Check Downloads.':started.status==='downloading'?'Chapter download in progress. Follow it in Downloads.':'Chapter download queued. Follow its progress in Downloads.' })
    } catch {
      if (!witness.viewCurrent()) return
      if(witness.publicationCurrent())setUnlinked((previous) => new Set(previous).add(chapter.id))
      setNotice({ bookId: book.id, message: 'The download is in Downloads, but it could not be linked to this chapter.', error: true })
    }
  })

  const play = (book: FeedAudiobook, chapter: AudiobookChapter, onReady: (url: string) => void) => {
    const id = bindings?.[chapter.id]
    if (!id || locked.current.has(chapter.id) || activeBook.current !== book.id) return
    const request = ++playSequence.current
    return withChapter(book,chapter, async (witness) => {
      const owns=witness.current
      const ownsPlayback = () => {
        if(!owns()||activeBook.current!==book.id||request!==playSequence.current)return false
        try{return loadAudiobookDownloadBindings(localStorage,profileId)[chapter.id]===id&&owns()&&request===playSequence.current}
        catch{return false}
      }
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
      if(ownsPlayback())onReady(saved)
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
