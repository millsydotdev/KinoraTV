import { displayClassificationForTitle } from '../lib/titleClassification'
import { useTrackedDownloadAdmission } from './useTrackedDownloadAdmission'
import { downloadAdmissionNotice, DownloadAdmissionBusyError, type DownloadAuthority } from '../lib/downloadAdmission'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useProfiles } from '../state/profiles'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { inNativeShell } from '../lib/native'
import { episodeCode, episodeRef, movieRef, runtimeLabel, seriesRef } from '../data/refs'
import type { Title } from '../data/types'
import { seriesNextUp } from '../lib/library'
import { minutesLeft } from '../lib/time'
import { useStore } from '../state/store'
import { CollectionDialog } from './CollectionDialog'
import { Icon } from './Icon'
import { useToast } from './Toast'
import { RatingControls } from './RatingControls'
import { ShareModal } from './ShareModal'
import { useSavedMembershipAction } from './useSavedMembershipAction'

/** Primary watch action plus library toggles, shared by the hero and both detail pages. */
export function TitleActions({ title, compact = false, infoHref }: { title: Title; compact?: boolean; infoHref?: string }) {
  const startDownload = useTrackedDownloadAdmission()
  const store = useStore()
  const toast = useToast()
  const captureFeedbackOwner=useProfileFeedbackOwner()
  const profiles=useProfiles()
  const location=useLocation()
  const [collecting, setCollecting] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const membership = useSavedMembershipAction()
  const ref = title.kind === 'movie' ? movieRef(title.id) : seriesRef(title.id)
  const directStreamUrl = title.kind === 'movie' ? title.streamUrl : undefined
  const downloadAuthority: DownloadAuthority = title.kind === 'movie' && title.downloadPermission === 'allowed'
    ? 'provider-file' : title.kind === 'movie' && title.downloadPermission === 'denied' ? 'provider-denied' : 'unknown'
  const downloadNotice = directStreamUrl ? downloadAdmissionNotice(directStreamUrl, downloadAuthority) : null
  const profileEpoch=profiles.getProfileOwnershipSnapshot()?.epoch??null
  const downloadView=useMemo(()=>Symbol('title-download-view'),[
    profiles.activeProfile.id,profiles.activeProfile.createdAt,profileEpoch,location.key,ref,
    directStreamUrl,downloadAuthority,title.title,title.posterUrl,title.art,
  ])
  const currentDownloadView=useRef<symbol|null>(null)
  const downloadRequest=useRef<symbol|null>(null)
  useLayoutEffect(()=>{
    currentDownloadView.current=downloadView
    downloadRequest.current=null
    setDownloading(false)
    return ()=>{currentDownloadView.current=null;downloadRequest.current=null}
  },[downloadView])
  const canPlay = title.kind === 'movie'
    ? Boolean(title.streamUrl)
    : title.seasons.some((season) => season.some((episode) => Boolean(episode.streamUrl)))

  const handleDownload = async () => {
    const profileCurrent=captureFeedbackOwner()
    const href=window.location.href,historyKey=window.history.state?.key
    const viewCurrent=()=>profileCurrent()&&currentDownloadView.current===downloadView&&window.location.href===href&&window.history.state?.key===historyKey
    if (!directStreamUrl || downloadNotice || downloadRequest.current!==null || !viewCurrent()) return
    const request=Symbol('title-download-request')
    downloadRequest.current=request
    const current=()=>viewCurrent()&&downloadRequest.current===request
    setDownloading(true)
    try {
      const extMatch = directStreamUrl.split('?')[0]?.match(/\.([a-z0-9]{2,5})$/i)
      const ext = extMatch?.[1]?.toLowerCase() ?? 'mp4'
      const item = await startDownload(
        downloadAuthority, directStreamUrl,
        title.title,
        'movie',
        ext,
        title.posterUrl || title.art,
        current,
      )
      if (!current()) return
      if (item) {
        const status=item.status==='queued'?'Download queued':item.status==='downloading'?'Download in progress':'Download complete'
        toast(`${status}: ${title.title}`, {
          label: 'View Downloads',
          run: () => { if(viewCurrent())window.dispatchEvent(new CustomEvent('kinora:open-downloads')) },
        })
      } else {
        toast(inNativeShell()?'The download request could not be confirmed. Check Downloads before retrying.':'Offline downloads require the Kinora desktop app.')
      }
    } catch(error) {
      if(current())toast(error instanceof DownloadAdmissionBusyError?error.message:'Could not confirm this download request. Check Downloads before retrying.')
    } finally {
      if(downloadRequest.current===request){
        downloadRequest.current=null
        if(viewCurrent())setDownloading(false)
      }
    }
  }

  let playRef = ref
  let playLabel = 'Watch now'
  let playSub: string | null = title.kind === 'movie' ? runtimeLabel(title.runtime) : null
  if (title.kind === 'movie') {
    const p = store.library.progress[ref]
    if (p) { playLabel = 'Resume'; playSub = `${minutesLeft(p.pos, p.dur)} min left` }
  } else {
    const up = seriesNextUp(store.library, title)
    playRef = episodeRef(title.id, up.episode.id)
    playLabel = { resume: 'Resume', next: 'Next episode', start: 'Start watching', rewatch: 'Watch again' }[up.state]
    playSub = episodeCode(up.episode)
  }

  const inList = store.library.watchlist.includes(ref)
  const fav = store.library.favourites.includes(ref)

  const watchlistPending = membership.isPending('watchlist', ref)
  const favouritesPending = membership.isPending('favourites', ref)

  return (
    <div className="title-actions">
      <div className="title-actions-primary">
        {canPlay ? (
          <Link to={`/watch/${encodeURIComponent(playRef)}`} className="btn btn-primary">
            <Icon name="play" size={18} />
            <span>{playLabel}</span>
            {playSub && <span className="btn-sub">{playSub}</span>}
          </Link>
        ) : <span className="faint" role="status">No playable source connected</span>}
        {infoHref && (
          <Link to={infoHref} className="btn btn-secondary">
            <Icon name="info" size={18} />
            <span>More information</span>
          </Link>
        )}
        <button
          type="button"
          className={compact ? 'icon-btn ringed' : 'btn btn-secondary'}
          aria-pressed={inList}
          aria-label="Watchlist"
          disabled={watchlistPending}
          aria-busy={watchlistPending}
          onClick={() => membership.change('watchlist', ref, !inList, inList ? `Removed ${title.title} from your watchlist` : `Added ${title.title} to your watchlist`, true)}
        >
          <Icon name={inList ? 'check' : 'plus'} size={18} />
          {!compact && <span>{watchlistPending ? 'Requesting…' : inList ? 'In watchlist' : 'Watchlist'}</span>}
        </button>
      </div>

      <div className="title-actions-feedback">
        <RatingControls itemRef={ref} title={title.title} compact={compact} />
        <button
          type="button"
          className="icon-btn ringed share-btn"
          aria-label={`Share ${title.title}`}
          title="Share title"
          onClick={() => setSharing(true)}
        >
          <Icon name="share" size={16} />
        </button>
      </div>

      <ShareModal
        open={sharing}
        onClose={() => setSharing(false)}
        item={{
          title: title.title,
          kind: title.kind,
          year: title.kind === 'movie' ? title.year : (title.years || undefined),
          classification: store.prefs.showMediaRatings ? displayClassificationForTitle(title) : null,
          genres: title.genres,
          art: title.art,
          imdbId: (title as { imdbId?: string }).imdbId,
          tmdbId: (title as { tmdbId?: number | string }).tmdbId,
          synopsis: title.synopsis,
          deepLinkPath: `/${title.kind === 'movie' ? 'movies' : 'series'}/${encodeURIComponent(title.id)}`,
          linkNote: 'The recipient needs the same title in their Kinora catalogue. App links require a compatible Kinora installation.',
        }}
      />

      {!compact && (
        <div className="title-actions-library">
          <button
            type="button"
            className="icon-btn ringed fav-toggle"
            aria-pressed={fav}
            aria-label="Favourites"
            title={fav ? 'Favourite' : 'Add to favourites'}
            disabled={favouritesPending}
            aria-busy={favouritesPending}
            onClick={() => membership.change('favourites', ref, !fav, fav ? `Removed ${title.title} from favourites` : `Added ${title.title} to favourites`)}
          >
            <Icon name="heart" size={18} />
          </button>
          <button
            type="button"
            className="icon-btn ringed collection-toggle"
            aria-label="Add to a collection"
            title="Add to a collection"
            onClick={() => setCollecting(true)}
          >
            <Icon name="folder" size={18} />
          </button>
          {directStreamUrl && (
            <button
              type="button"
              className="icon-btn ringed"
              aria-label={`Download ${title.title} for offline viewing`}
              title={downloadNotice ?? (downloading ? 'Requesting download…' : 'Download for offline viewing')}
              disabled={downloading || Boolean(downloadNotice)}
              aria-busy={downloading}
              onClick={() => void handleDownload()}
            >
              <Icon name="download" size={18} />
            </button>
          )}
          {downloading && <span className="muted" role="status">Requesting download…</span>}
          {downloadNotice && <span className="muted" role="note">{downloadNotice}</span>}
          <CollectionDialog open={collecting} onClose={() => setCollecting(false)} itemRef={ref} itemTitle={title.title} />
        </div>
      )}
    </div>
  )
}
