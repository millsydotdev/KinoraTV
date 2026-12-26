import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { Art } from '../components/ui'
import { inNativeShell } from '../lib/native'
import {
  audiobookChapterTrack, continueAudiobookIndex, fetchFeedAudiobook, checkedFeedRefresh,
  MAX_FEED_BOOKS, replaceFeedAudiobooks, FEED_AUDIOBOOK_CHANGED, feedAudiobookKey, type FeedAudiobook, type FeedAudiobookReceipt, type AudiobookChapter,
} from '../lib/audiobookFeed'
import { getEpisodePlaybackProgress } from '../state/podcastSubscriptions'
import { audiobookOfflineExtension } from '../lib/audiobookOffline'
import { downloadCleanupPending, statusLabel } from '../lib/downloader'
import { useAudiobookOfflineDownloads } from './useAudiobookOfflineDownloads'
import { useStore } from '../state/store'
import { useProfiles,isProfileStoreMutationAllowed } from '../state/profiles'
import { useFeedAudiobookReceipt } from '../state/useFeedAudiobookReceipt'
import './AudiobookFeedShelf.css'

export function AudiobookFeedShelf({ requestedBookId }: { requestedBookId: string | null }) {
  const { activeProfile, isKidsMode } = useStore()
  const authority=useProfiles()
  const epoch=authority.getProfileOwnershipSnapshot()?.epoch??null
  if (isKidsMode) return null
  return <ProfileAudiobookShelf key={JSON.stringify([activeProfile.id,authority.activeProfile.createdAt,epoch])} profileId={activeProfile.id} requestedBookId={requestedBookId} />
}

function ProfileAudiobookShelf({ profileId, requestedBookId }: { profileId: string; requestedBookId: string | null }) {
  const { mediaLibrary } = useStore()
  const id = useId()
  const {getProfileOwnershipSnapshot}=useProfiles()
  const renderedOwner=getProfileOwnershipSnapshot()
  const ownerCurrent=()=>{
    const current=getProfileOwnershipSnapshot()
    return Boolean(renderedOwner&&renderedOwner.profileId===profileId&&current?.profileId===profileId&&current.epoch===renderedOwner.epoch&&isProfileStoreMutationAllowed())
  }
  const {receipt,refresh:reloadReceipt}=useFeedAudiobookReceipt(profileId)
  const books=receipt.status==='ready'?receipt.books:null
  const [address, setAddress] = useState('')
  const [active, setActive] = useState<string | null>(() => books?.some((book) => book.id === requestedBookId) ? requestedBookId : null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [limit, setLimit] = useState(20)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const generation = useRef(0)
  const busy=useRef(false)
  const chapterHeading = useRef<HTMLHeadingElement | null>(null)
  const rootSelection = useRef<HTMLSelectElement | null>(null)
  const feedAddress = useRef<HTMLInputElement | null>(null)
  const book = books?.find((entry) => entry.id === active)
  const offlineGeneration=useRef(0)
  const activeSelection=useRef(active)
  const [,refreshOfflineSelection]=useState(0)
  const chooseActive=useCallback((next:string|null)=>{
    if(activeSelection.current!==next){activeSelection.current=next;offlineGeneration.current++;refreshOfflineSelection(value=>value+1)}
    setActive(next)
  },[])
  const renderedOfflineGeneration=offlineGeneration.current
  const sourceCurrent=(expectedBook:FeedAudiobook,chapter:AudiobookChapter)=>{
    if(!ownerCurrent()||offlineGeneration.current!==renderedOfflineGeneration||receipt.status!=='ready')return false
    try{
      const confirmed=receipt.books.find(row=>row.id===expectedBook.id)
      return activeSelection.current===expectedBook.id&&!!confirmed&&JSON.stringify(confirmed)===JSON.stringify(expectedBook)&&
        confirmed.chapters.some(row=>JSON.stringify(row)===JSON.stringify(chapter))&&localStorage.getItem(feedAudiobookKey(profileId))===receipt.raw&&
        offlineGeneration.current===renderedOfflineGeneration&&ownerCurrent()
    }catch{return false}
  }
  const offlineScope=JSON.stringify([receipt.status,receipt.status==='ready'?receipt.raw:null,renderedOfflineGeneration])
  const offline = useAudiobookOfflineDownloads(profileId, book?.id ?? null,offlineScope,sourceCurrent)
  const openDownloads = () => window.dispatchEvent(new CustomEvent('kinora:open-downloads'))
  useLayoutEffect(() => {
    const retire=(event:StorageEvent)=>{
      if(event.key!==null&&event.key!==feedAudiobookKey(profileId))return
      generation.current++;offlineGeneration.current++;busy.current=false;setPending(false);setConfirmRemove(false)
    }
    const changed=(event:Event)=>{if((event as CustomEvent).detail===profileId)offlineGeneration.current++}
    window.addEventListener('storage',retire)
    window.addEventListener(FEED_AUDIOBOOK_CHANGED,changed)
    return ()=>{generation.current++;offlineGeneration.current++;window.removeEventListener('storage',retire);window.removeEventListener(FEED_AUDIOBOOK_CHANGED,changed)}
  },[profileId])
  const previousRequestedBookId = useRef(requestedBookId)
  useEffect(() => {
    if (previousRequestedBookId.current === requestedBookId) return
    previousRequestedBookId.current = requestedBookId
    if (!requestedBookId) return
    chooseActive(books?.some((book) => book.id === requestedBookId) ? requestedBookId : null)
    setConfirmRemove(false)
    setLimit(20)
  }, [books, requestedBookId,chooseActive])
  useEffect(() => { if (active) chapterHeading.current?.focus() }, [active])

  function commit(items: FeedAudiobook[],expected:FeedAudiobookReceipt=receipt) {
    const result=replaceFeedAudiobooks(localStorage,profileId,expected,items,ownerCurrent)
    reloadReceipt()
    if(result==='saved'){
      window.dispatchEvent(new CustomEvent(FEED_AUDIOBOOK_CHANGED,{detail:profileId}))
      return true
    }
    if(ownerCurrent())setError(result==='stale'?'The audiobook sources changed before this action completed. Recheck the shelf and retry.':'Could not confirm this bookshelf change. Recheck saved audiobooks before retrying.')
    return false
  }

  async function importBook(event: React.FormEvent) {
    event.preventDefault()
    if (!books || busy.current || !ownerCurrent() || books.length >= MAX_FEED_BOOKS) return
    busy.current=true
    const request = ++generation.current
    setError('')
    setAnnouncement('')
    setPending(true)
    try {
      const imported = await fetchFeedAudiobook(address)
      if (request !== generation.current || !ownerCurrent()) return
      const alreadySaved = books.some((entry) => entry.id === imported.id)
      if (alreadySaved && receipt.status==='ready'&&localStorage.getItem(feedAudiobookKey(profileId))!==receipt.raw){
        reloadReceipt();setError('The audiobook sources changed. Recheck the shelf and retry.');return
      }
      if (alreadySaved || commit([...books, imported])) {
        setAddress('')
        chooseActive(imported.id)
        setConfirmRemove(false)
        setLimit(20)
        setAnnouncement(alreadySaved ? 'This book is already on your shelf.' : `Saved ${imported.title} to your shelf.`)
      }
    } catch (cause) {
      if (request === generation.current&&ownerCurrent()) setError(cause instanceof Error ? cause.message : 'Could not read this audiobook feed.')
    } finally {
      if (request === generation.current){busy.current=false;setPending(false)}
    }
  }

  async function refreshBook(selected:FeedAudiobook){
    if(!books||busy.current||!ownerCurrent())return
    const request=++generation.current
    busy.current=true;setPending(true);setError('');setAnnouncement('')
    try{
      const fresh=checkedFeedRefresh(selected,await fetchFeedAudiobook(selected.feedUrl))
      if(request!==generation.current||!ownerCurrent())return
      if(commit(books.map(book=>book===selected?fresh:book))){
        setAnnouncement(`Refreshed ${fresh.title}. Recordings have not been playback-tested.`)
        setLimit(20)
      }
    }catch(cause){
      if(request===generation.current&&ownerCurrent())setError(cause instanceof Error?cause.message:'Could not refresh this audiobook feed.')
    }finally{
      if(request===generation.current){busy.current=false;setPending(false)}
    }
  }

  function playFrom(selectedBook: FeedAudiobook, chapterIndex: number) {
    offline.cancelPendingPlay()
    mediaLibrary.playAudioSequence(selectedBook.chapters.slice(chapterIndex).map((chapter) => audiobookChapterTrack(selectedBook, chapter)))
  }

  return <section className="audiobook-shelf material-surface" aria-labelledby={`${id}-shelf`}>
    <header>
      <h2 id={`${id}-shelf`}>Audiobook shelf</h2>
      <p className="faint">Add a public RSS or Atom feed for a single audiobook. Kinora lists only the titled audio recordings in that feed. You can save direct MP3 and M4A recordings for offline listening.</p>
    </header>
    {!inNativeShell() ? <p>Adding audiobook feeds requires the native Kinora app.</p> : !books ? (
      <p role="alert">Could not read saved audiobooks. The stored bookshelf has not been changed.</p>
    ) : <>
      <form className="audiobook-shelf-actions" onSubmit={(event) => void importBook(event)} aria-busy={pending}>
        <div>
          <label htmlFor={`${id}-url`}>Public audiobook feed address</label>
          <input ref={feedAddress} className="input" type="url" id={`${id}-url`} value={address} maxLength={2048} disabled={pending}
            onChange={(event) => setAddress(event.target.value)} placeholder="https://publisher.example/book.rss" required />
        </div>
        <button type="submit" className="btn btn-secondary" disabled={pending || books.length >= MAX_FEED_BOOKS}>
          {pending ? 'Reading feed…' : 'Add audiobook'}
        </button>
      </form>
      {books.length >= MAX_FEED_BOOKS && <p>Your shelf is full. Remove a book before adding another.</p>}
      {error && <p role="alert">{error}</p>}
      {requestedBookId && !books.some((entry) => entry.id === requestedBookId) &&
        <p role="status">This audiobook is not on this profile’s shelf.</p>}
      {announcement && <p role="status">{announcement}</p>}
      {books.length === 0 ? <p>No audiobook feeds added to this profile.</p> : <>
        <label htmlFor={`${id}-books`}>Your audiobooks</label>
        <select id={`${id}-books`} className="input" value={active ?? ''} ref={rootSelection}
          onChange={(event) => { chooseActive(event.target.value || null); setConfirmRemove(false); setLimit(20) }}>
          <option value="">Choose a book</option>
          {books.map((entry) => <option key={entry.id} value={entry.id}>{[entry.title, entry.author].filter(Boolean).join(' · ')}</option>)}
        </select>
      </>}
      {book && <div className="audiobook-chapters">
        <div className="audiobook-edition-heading">
          <Art key={book.id} src={book.artworkUrl ?? ''} alt={book.artworkUrl ? `Cover for ${book.title}` : ''}
            fitMode="poster" className="audiobook-edition-cover" fallbackIcon="book" eager />
          <div>
        <h3 ref={chapterHeading} tabIndex={-1}>{book.title}</h3>
        {(book.author || book.narrator) && <p className="faint">{[book.author && `Credited: ${book.author}`, book.narrator && `Narrated by ${book.narrator}`].filter(Boolean).join(' · ')}</p>}
        <p className="faint">{book.chapters.length} {book.chapters.length === 1 ? 'recording' : 'recordings'} · {new URL(book.feedUrl).host}</p>
          </div>
        </div>
        <div className="audiobook-shelf-actions">
          <button type="button" className="btn btn-secondary" onClick={() => playFrom(book, continueAudiobookIndex(book,
            (chapter) => getEpisodePlaybackProgress(`audiobook:${chapter.id}`, profileId)))}>
            <Icon name="play" size={16} /> Continue book
          </button>
          <button type="button" className="btn btn-secondary btn-small" disabled={pending} onClick={()=>void refreshBook(book)}>{pending?'Reading feed…':'Refresh audiobook feed'}</button>
          <button type="button" className="btn btn-secondary btn-small" disabled={pending} onClick={() => setConfirmRemove(!confirmRemove)}>
            {confirmRemove ? 'Cancel removal' : 'Remove from shelf'}
          </button>
          {confirmRemove && <button type="button" className="btn btn-secondary btn-small" disabled={pending} onClick={() => {
            if(!ownerCurrent()||busy.current)return
            const remaining = books.filter((entry) => entry.id !== book.id)
            if (commit(remaining)) {
              setError('')
              chooseActive(null); setConfirmRemove(false); setAnnouncement('Book removed from the shelf. Playback progress is retained.')
              const target = remaining.length ? rootSelection.current : feedAddress.current
              target?.focus()
            }
          }}>Confirm remove</button>}
        </div>
        {offline.bindings === null && <p role="alert">Saved audiobook links could not be read. They have not been changed.</p>}
        {offline.listError && <p role="alert">Could not check saved chapters. <button type="button" className="btn btn-secondary btn-small"
          onClick={() => void offline.refresh()}>Check again</button></p>}
        {offline.notice && <p role={offline.notice.error ? 'alert' : 'status'}>{offline.notice.message}</p>}
        <ol className="audiobook-chapter-list">
          {book.chapters.slice(0, limit).map((chapter, index) => {
            const playing = mediaLibrary.currentAudio?.id === chapter.id && mediaLibrary.isAudioPlaying
            const { item, complete, working, checking, mismatched, unlinked, unavailable } = offline.status(chapter)
            const canSave = offline.bindings && audiobookOfflineExtension(chapter.url)
            const cleanup = item ? downloadCleanupPending(item) : null
            const manage = unlinked || mismatched || Boolean(cleanup) || (item && item.status !== 'cancelled' && !complete)
            return <li key={chapter.id}>
              <strong>{index + 1}. {chapter.title}</strong>
              <div className="audiobook-chapter-actions">
                <button type="button" className="btn btn-secondary btn-small" aria-label={`${playing ? 'Pause' : 'Play'} ${chapter.title}`}
                  onClick={() => {
                    if (playing) {
                      offline.cancelPendingPlay()
                      mediaLibrary.toggleAudioPlay()
                    } else {
                      playFrom(book, index)
                    }
                  }}>{playing ? 'Pause' : 'Play'}</button>
                {complete ? <button type="button" className="btn btn-secondary btn-small" aria-disabled={working}
                  aria-label={`${unavailable ? 'Recheck saved copy of' : 'Play saved'} ${chapter.title}`}
                  onClick={() => void offline.play(book, chapter, (url) => mediaLibrary.playAudio({
                    ...audiobookChapterTrack(book, chapter), streamUrl: url,
                  }))}>
                  {working ? 'Checking…' : unavailable ? 'Recheck saved copy' : 'Play saved'}
                </button> : manage ? <>
                  {item && <span className="faint">{cleanup === 'delete' ? 'Removal pending' : cleanup === 'cancel' ? 'Cleanup pending' : item.status === 'completed' ? 'Saved file unavailable' : statusLabel(item.status)}</span>}
                  <button type="button" className="btn btn-secondary btn-small"
                    aria-label={`Manage download for ${chapter.title}`} onClick={openDownloads}>Downloads</button>
                  {cleanup && <button type="button" className="btn btn-secondary btn-small"
                    aria-label={`Check download for ${chapter.title}`} onClick={() => void offline.refresh()}>Check again</button>}
                </> : canSave && !checking ? <button type="button" className="btn btn-secondary btn-small" aria-disabled={working}
                  aria-label={`Save ${chapter.title} offline`} onClick={() => void offline.save(book, chapter)}>
                  {working ? 'Starting…' : 'Save offline'}
                </button> : null}
              </div>
            </li>
          })}
        </ol>
        {book.chapters.length > limit && <button type="button" className="btn btn-secondary" onClick={() => setLimit((previous) => previous + 20)}>Show more recordings</button>}
      </div>}
    </>}
  </section>
}
