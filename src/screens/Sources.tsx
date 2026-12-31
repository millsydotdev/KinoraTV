import { canonicalPodcastAddress, verifiedPodcastAuthor } from '../lib/podcast/types'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { startOfDay } from '../data/channels'
import type { Channel, Source, SourceKind } from '../data/types'
import { Dialog } from '../components/Dialog'
import { Tabs } from '../components/design-system/Tabs'
import { ContextualTip } from '../components/ContextualTip'
import { Icon, type IconName } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/Toast'
import { validXtreamPublication } from '../lib/xtreamPlaybackRef'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { DemoNote, Segmented, StateBlock, Switch } from '../components/ui'
import { clock, dayLabel, relative, useNow } from '../lib/time'
import {
  prepareXtreamSource, cancelPreparedXtreamSource, type PreparedXtreamSource, fetchGuide, fetchPlaylist, guideChannels, guideProgrammes, inNativeShell, readGuideFile, readPlaylistFile, removeGuide, testSourceConnection, testXtreamConnection,
  type ConnectionTestResult, type GuideChannel, type GuideSummary, type PlaylistReport, type StorageNotice, type XtreamConnectionReport,
} from '../lib/native'
import { GUIDE_ACCEPT, checkGuideUrl, guideFileName, guideStatusText, guideStatusTone, readGuideForPreview, type GuideSource } from '../state/guides'
import {
  NOT_TESTED, UNCATEGORISED, addressLabel, channelGroups, checkPlaylistUrl, defaultName, fileLabel, readForPreview, statusText, playlistEntryCount, xtreamLiveRoleCount, statusTone, toChannels, unavailableReason,
  type PlaylistSource,
} from '../state/playlists'
import { useStore, type XtreamSource } from '../state/store'
import { loadNewsFeed, newsUrl } from '../lib/newsFeeds'
import { isPublisherFeed as isPublisherFeedResource, isSportsPublisherFeed, publisherFeedHostname, usePublisherSourceReceipt, SPORTS_PUBLISHER_FEED } from '../lib/publisherFeeds'
import { EDUCATION_LESSON_TAG, educationLessonUrl } from '../lib/educationLessons'
import { useFeatureFlag } from '../lib/featureFlags'
import { isPausedOnboardingHandoff, nextOnboardingWorkflowStep } from '../lib/onboardingWorkflow'
import { XtreamServerModal } from '../components/XtreamServerModal'
import { StreamCheckerModal } from '../components/StreamCheckerModal'
import { MediaServerModal } from '../components/MediaServerModal'
import { useMediaServers } from '../state/mediaServers'
import { useLocalMedia } from '../state/localMedia'
import { LOCAL_FOLDER_SOURCES, LocalMediaTab } from './LocalMediaTab'
import { MetadataSources } from './MetadataSources'
import { useBackgroundTasks } from '../components/BackgroundTaskCenter'
import { useTrackedProviderRefresh } from '../components/useTrackedProviderRefresh'
import { VirtualKeyboard } from '../components/VirtualKeyboard'
import {
  getOwnedStalkerStatus,
  cancelSetupFetch,
  type OwnedStalkerStatus,
} from '../lib/native'
import {
  formatMacInput,
  isValidMacAddress,

} from '../lib/stalker'
import { SourcesPersonalTab } from './SourcesPersonalTab'
import { SourcesTechnicalTab } from './SourcesTechnicalTab'
import { configuredOpdsCatalogs, OpdsSources } from './OpdsSources'
import { useOpdsCatalogReceipt } from '../state/useOpdsCatalogReceipt'
import { useFeedAudiobookReceipt } from '../state/useFeedAudiobookReceipt'
import { SourcesMasterDiscovery } from './SourcesMasterDiscovery'
import { SourceIndexDiscovery } from '../components/SourceIndexDiscovery'
import { MEDIA_TAXONOMY, getCategory } from '../data/mediaTaxonomy'
import { fetchPodcastFeed, type PodcastParseResult } from '../lib/podcast'
import { captureUnsavedPodcastSource, captureSavedPodcastResult, savePodcastSubscription, usePodcastSourceReceipt } from '../state/podcastSubscriptions'
import type { MediaResource } from '../data/personalLibrary'
import './Sources.css'

/** Why saved sources could not simply be used; none of these lose data. */
const STORAGE_NOTICES: Record<StorageNotice | 'save-failed', string> = {
  recovered: 'Your saved sources file was damaged. It was set aside, not deleted, and Kinora started without it.',
  'newer-version': 'Your saved sources were written by a newer version of Kinora. They are left untouched, and changes are not saved this session.',
  unreadable: 'Your saved sources could not be read. They are left untouched, and changes are not saved this session.',
  'save-failed': 'Recent changes to your sources could not be saved.',
}

/** File picker filter: M3U extensions and the MIME types servers commonly use for them. */
const PLAYLIST_ACCEPT = '.m3u,.m3u8,audio/x-mpegurl,audio/mpegurl,application/vnd.apple.mpegurl,application/x-mpegurl'

const kindLabel: Record<SourceKind, string> = { m3u: 'M3U playlist', m3u8: 'M3U8 playlist', xmltv: 'XMLTV guide', 'url-list': 'URL list' }
const kindIcon: Record<SourceKind, IconName> = { m3u: 'live', m3u8: 'live', xmltv: 'guide', 'url-list': 'link' }

function xtreamCredentialLabel(source: XtreamSource) {
  if (source.connectionUnknown) return 'Credential status unknown'
  return source.connected ? 'Credentials loaded' : 'Credentials not loaded'
}

function xtreamAccountStatusText(value: string | null | undefined): string | null {
  const status = value?.trim()
  if (!status || status.toLowerCase() === 'unknown') return null
  return status
}

function xtreamLastReportedAccountStatus(source: XtreamSource): string | null {
  const reported = xtreamAccountStatusText(source.userInfo?.status)
  if (reported) return reported
  const saved = xtreamAccountStatusText(source.status)
  // Older versions wrote "Active" even when the provider returned no account data.
  return saved?.toLowerCase() === 'active' ? null : saved
}

export function Sources() {
  const now = useNow()
  const store = useStore()
  const toast = useToast()
  const captureRemovalOwner = useProfileFeedbackOwner()
  const [params, setParams] = useSearchParams()
  const tabParam = params.get('tab')
  const localFoldersFocus = params.get('section') === 'local-folders'
  const metadataFocus = params.get('section') === 'metadata'
  const focusedSourceSettings = localFoldersFocus || metadataFocus
  const { libraries: localLibraries } = useLocalMedia()
  const localFolderCount = store.isKidsMode ? 0 : localLibraries.length
  const podcastReceipt=usePodcastSourceReceipt(store.activeProfile.id)
  const podcastCount=podcastReceipt.status==='ready'?podcastReceipt.subscriptions.length:null
  const publisherReceipt=usePublisherSourceReceipt(store.activeProfile.id)
  const publisherCount=store.isKidsMode?0:publisherReceipt.status==='ready'?publisherReceipt.sources.length:null
  const {receipt:audiobookReceipt,refresh:reloadAudiobookReceipt}=useFeedAudiobookReceipt(store.activeProfile.id,!store.isKidsMode)
  const audiobookCount=audiobookReceipt.status==='ready'?audiobookReceipt.books.length:null
  const opdsFocus = params.get('section') === 'opds'
  const {receipt:opdsReceipt,refresh:refreshOpdsReceipt}=useOpdsCatalogReceipt()
  const savedOpds=store.isKidsMode||opdsReceipt.status!=='ready'?[]:configuredOpdsCatalogs(opdsReceipt.catalogues)
  const opdsCount=store.isKidsMode?0:opdsReceipt.status==='ready'?savedOpds.length:null
  const booksSetupLink = params.get('onboarding') === 'books'
  const podcastSetupLink = params.get('onboarding') === 'podcasts'
  const fromPodcastSetup = isPausedOnboardingHandoff(params, 'podcasts', store.setupStatus, store.setupStep)
  const setupBookSource = useRef({ profileId: store.activeProfile.id, active: isPausedOnboardingHandoff(params, 'books', store.setupStatus, store.setupStep),
    path: store.setupPath, interests: store.setupInterests })
  setupBookSource.current = { profileId: store.activeProfile.id, active: isPausedOnboardingHandoff(params, 'books', store.setupStatus, store.setupStep),
    path: store.setupPath, interests: store.setupInterests }
  const fromFilmsSetup = !localFoldersFocus && isPausedOnboardingHandoff(params, 'films', store.setupStatus, store.setupStep)
  const highlightId = params.get('highlight')
  const [detailId, setDetailId] = useState<string | null>(null)
  const [removeId, setRemoveId] = useState<string | null>(null)
  const [removingSource, setRemovingSource] = useState(false)
  const inFlightRemove = useRef(false)
  const removeIdRef = useRef(removeId)
  removeIdRef.current = removeId
  const [sourceRemoveFailure, setSourceRemoveFailure] = useState<{ id: string; message: string; retired?:boolean } | null>(null)
  const [sourceRemovalConfirmation, setSourceRemovalConfirmation] = useState<{
    id: string; profileCurrent: () => boolean
  } | null>(null)
  const [providerRemovalConfirmation,setProviderRemovalConfirmation]=useState<{
    id:string;name:string;profileCurrent:()=>boolean;sourceCurrent:()=>boolean
  }|null>(null)
  useLayoutEffect(()=>{
    if(sourceRemovalConfirmation&&!sourceRemovalConfirmation.profileCurrent()){
      setSourceRemovalConfirmation(null)
      setRemoveId(current=>current===sourceRemovalConfirmation.id?null:current)
      setSourceRemoveFailure(null)
    }
    if(providerRemovalConfirmation&&!providerRemovalConfirmation.profileCurrent()){
      setProviderRemovalConfirmation(null)
      setRemoveId(current=>current===providerRemovalConfirmation.id?null:current)
      setSourceRemoveFailure(null)
    }
  })
  const closeRemove = () => {
    if(inFlightRemove.current)return
    setRemoveId(null)
    setSourceRemovalConfirmation(null)
    setProviderRemovalConfirmation(null)
    setSourceRemoveFailure(null)
  }
  const [streamCheckerOpen, setStreamCheckerOpen] = useState(false)
  const [mediaServerModalOpen, setMediaServerModalOpen] = useState(false)
  const { servers: mediaServers, reload: refreshMediaServers } = useMediaServers()

  const isStalkerEnabled = useFeatureFlag('stalkerPortal')
  const isMediaServersEnabled = useFeatureFlag('mediaServers')
  const isDeadStreamTrackerEnabled = useFeatureFlag('deadStreamTracker')
  const isSourceDiscoveryEnabled = useFeatureFlag('sourceDiscovery')
  const tab = isSourceDiscoveryEnabled && tabParam === 'discovery' ? 'discovery' : tabParam === 'my-sources' ? 'my-sources' : tabParam === 'technical' ? 'technical' : 'active'

  const detail = store.sources.find((s) => s.id === detailId)
  const playlistDetail = store.playlists.find((s) => s.id === detailId)
  const guideDetail = store.guides.find((g) => g.id === detailId)
  const xtreamDetail = store.xtreamSources.find((s) => s.id === detailId)
  const toRemove = store.sources.find((s) => s.id === removeId)
  const playlistToRemove = store.playlists.find((s) => s.id === removeId)
  const guideToRemove = store.guides.find((g) => g.id === removeId)
  const xtreamToRemove = providerRemovalConfirmation?.id===removeId?providerRemovalConfirmation:null
  const refresh = (s: Source) => {
    toast(store.resetSampleSource(s.id)
      ? `Reset ${s.name} to its sample values. Nothing was fetched.`
      : 'Could not reset this sample. Check storage and reload before trying again.')
  }
  const remove = () => {
    const target = playlistToRemove ?? guideToRemove
    if (target) {
      if (inFlightRemove.current) return
      const ownerCurrent = sourceRemovalConfirmation?.id === target.id
        ? sourceRemovalConfirmation.profileCurrent
        : null
      if (!ownerCurrent || !ownerCurrent()) {
        setRemoveId(current => current === target.id ? null : current)
        setSourceRemovalConfirmation(current => current?.id === target.id ? null : current)
        return
      }
      const isPlaylist = Boolean(playlistToRemove)
      inFlightRemove.current = true
      setRemovingSource(true)
      setSourceRemoveFailure(null)
      const reportFailure = () => {
        if (!ownerCurrent() || removeIdRef.current !== target.id) return
        const message = isPlaylist
          ? 'Could not save the removal. The playlist and saved items are unchanged.'
          : 'Could not save the removal. The guide and saved listings are unchanged.'
        if (removeIdRef.current === target.id) setSourceRemoveFailure({ id: target.id, message })
        else toast(message)
      }
      const request = isPlaylist ? store.removePlaylist(target.id) : store.removeGuide(target.id)
      void request.then((result) => {
        if (!ownerCurrent() || removeIdRef.current !== target.id) {
          setRemoveId(current => current === target.id ? null : current)
          setSourceRemovalConfirmation(current => current?.id === target.id ? null : current)
          return
        }
        if (result === 'failed') {
          reportFailure()
          return
        }
        if (result === 'uncertain') {
          if (ownerCurrent() && removeIdRef.current === target.id) {
            setSourceRemoveFailure({id:target.id,message:'Guide removal could not be confirmed. Restart Kinora before retrying.'})
          }
          return
        }
        if (result === 'saved') {
          toast(isPlaylist ? `Removed ${target.name} and its channels` : `Removed ${target.name} from Sources`)
        } else if(result==='saved-cache-pending'){
          toast(`Removed ${target.name} from Sources. Saved listings cleanup could not be confirmed. Restart Kinora to recover the cache.`,{level:'warning'})
        } else {
          toast(isPlaylist
            ? `Hidden ${target.name} for this session. Saved Library items were not changed.`
            : `Hidden ${target.name} for this session. Saved listings were not changed.`)
        }
        setRemoveId((current) => current === target.id ? null : current)
        setSourceRemovalConfirmation(current => current?.id === target.id ? null : current)
      }, reportFailure).finally(() => {
        inFlightRemove.current = false
        setRemovingSource(false)
      })
      return
    } else if (xtreamToRemove) {
      if(inFlightRemove.current)return
      const target=xtreamToRemove
      const ownerCurrent=target.profileCurrent
      if(!ownerCurrent())return
      if(!target.sourceCurrent()){
        setSourceRemoveFailure({id:target.id,retired:true,message:'This provider changed after confirmation opened. Keep it, then reopen the current provider before removing it.'})
        return
      }
      inFlightRemove.current=true
      setRemovingSource(true)
      setSourceRemoveFailure(null)
      const failed=()=>setSourceRemoveFailure({id:target.id,message:'Could not confirm provider removal. Review the current provider and try again.'})
      void store.removeXtreamSource(target.id,()=>ownerCurrent()&&target.sourceCurrent()&&removeIdRef.current===target.id).then(result=>{
        if(!ownerCurrent()||removeIdRef.current!==target.id){setRemoveId(current=>current===target.id?null:current);return}
        if(result==='failed'){failed();return}
        if(result==='uncertain'||result==='cleanup-pending'){
          setSourceRemoveFailure({id:target.id,message:result==='cleanup-pending'
            ?'Provider removal was saved, but cache cleanup remains pending. Restart Kinora to finish recovery.'
            :'Provider removal could not be verified. Restart Kinora before retrying.'});return
        }
        if(result==='saved')toast(`Removed ${target.name}`)
        else toast(`Hidden ${target.name} for this browser session. Saved provider configuration was not changed.`)
        setRemoveId(current=>current===target.id?null:current)
        setProviderRemovalConfirmation(current=>current===target?null:current)
      },()=>{if(ownerCurrent()&&removeIdRef.current===target.id)failed()}).finally(()=>{
        inFlightRemove.current=false
        setRemovingSource(false)
      })
      return
    } else if (toRemove) {
      if (sourceRemovalConfirmation?.id !== toRemove.id || !sourceRemovalConfirmation.profileCurrent()) {
        closeRemove()
        return
      }
      if (!store.removeSource(toRemove.id)) {
        setSourceRemoveFailure({ id: toRemove.id, message: 'Could not verify sample removal. Check storage and retry, or reload if the list changed.' })
        return
      }
      closeRemove()
      toast(`Removed ${toRemove.name}`)
      return
    }
    setRemoveId(null)
  }

  const savedSourceCountUnavailable = store.storageNotice === 'unreadable' || store.storageNotice === 'newer-version'
  const listedConfiguredCount = store.playlists.length + store.guides.length + store.xtreamSources.length
  const configuredServerCount = mediaServers.length
  const knownSourceCount=(savedSourceCountUnavailable ? 0 : listedConfiguredCount)+configuredServerCount+(opdsCount??0)+localFolderCount+(podcastCount??0)+(audiobookCount??0)+(publisherCount??0)
  const unavailableCounts=[...(savedSourceCountUnavailable?['Saved playlist, guide and IPTV provider count unavailable']:[]),...(podcastCount===null?['Podcast feed count unavailable']:[]),...(audiobookCount===null?['Audiobook feed count unavailable']:[]),...(opdsCount===null?['OPDS catalogue count unavailable']:[]),...(publisherCount===null?['Publisher feed count unavailable']:[])]
  const configuredCount=unavailableCounts.length?null:knownSourceCount
  const sampleCount = store.sources.length
  const showHeaderAddSource = !(tab === 'active' && !focusedSourceSettings && configuredCount === 0 && sampleCount === 0)
  const hasInlineSourceRows = listedConfiguredCount + sampleCount > 0
  const sourceTabs = [
    { id: 'active', label: 'Active Sources' },
    { id: 'my-sources', label: podcastCount!==null&&podcastCount>0?`My Sources (${store.mediaLibrary.mySources.length} ${store.mediaLibrary.mySources.length===1?'resource':'resources'} · ${podcastCount} ${podcastCount===1?'feed':'feeds'})`:`My Sources (${store.mediaLibrary.mySources.length})` },
    ...(isSourceDiscoveryEnabled ? [{ id: 'discovery', label: 'Discovery' }] : []),
    { id: 'technical', label: 'Technical & EPG' },
  ]
  const selectTab = useCallback((id: string) => {
    const next = new URLSearchParams(id === 'active' ? {} : { tab: id })
    if (fromFilmsSetup) next.set('onboarding', 'films')
    setParams(next, { replace: true })
  }, [fromFilmsSetup, setParams])
  const tabs = (
    <Tabs items={sourceTabs} activeId={tab} onChange={selectTab} ariaLabel="Sources" className="sources-tabs"
      route={{ idPrefix: 'sources-tab', panelId: 'sources-panel', mappedHorizontal: true }} />
  )

  return (
    <>
      <PageHeader
        title="Sources"
        tabs={tabs}
        search={false}
        actions={showHeaderAddSource && (
          <Link to={savedSourceCountUnavailable ? '/sources/add?kind=podcast' : '/sources/add'} className="btn btn-primary btn-small sources-add-header" aria-label={savedSourceCountUnavailable ? "Add a feed or personal resource" : "Add a source"} data-tour="source-add">
            <Icon name="plus" size={16} />
            <span>{savedSourceCountUnavailable ? 'Add feed or resource' : 'Add Source'}</span>
          </Link>
        )}
      />
      <div className="page sources" id="sources-panel" role="tabpanel" aria-labelledby={`sources-tab-${tab}`}>
        {(!store.isKidsMode || fromFilmsSetup || booksSetupLink || podcastSetupLink || isMediaServersEnabled || isStalkerEnabled || (isDeadStreamTrackerEnabled && store.channels.length > 0)) && (
          <div className="sources-tools-bar" role="toolbar" aria-label="Source tools and connectors">
            {(fromFilmsSetup || booksSetupLink || podcastSetupLink) && <Link className="btn btn-secondary" to="/setup">Return to setup</Link>}
            {focusedSourceSettings && <Link className="btn btn-secondary btn-small" to="/sources">Back to Active Sources</Link>}
            {!store.isKidsMode && !focusedSourceSettings && (
              <Link className="btn btn-secondary btn-small" to="/sources?section=metadata">
                <Icon name="sparkles" size={15} /> Metadata providers
              </Link>
            )}
            {!store.isKidsMode && !focusedSourceSettings && (
              <Link className="btn btn-secondary btn-small" to={LOCAL_FOLDER_SOURCES}>
                <Icon name="folder" size={15} /> Local folders{localFolderCount > 0 ? ` (${localFolderCount})` : ''}
              </Link>
            )}
            {isDeadStreamTrackerEnabled && store.channels.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => setStreamCheckerOpen(true)}
              >
                <Icon name="activity" size={15} />
                Check Stream Health
              </button>
            )}
            {isMediaServersEnabled && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => setMediaServerModalOpen(true)}
              >
                <Icon name="sources" size={15} />
                Media Servers {mediaServers.length > 0 ? `(${mediaServers.length})` : ''}
              </button>
            )}
            {isStalkerEnabled && !savedSourceCountUnavailable && (
              <Link className="btn btn-secondary btn-small" to="/sources/add?kind=stalker">
                <Icon name="sources" size={15} />
                Stalker / MAG
              </Link>
            )}
          </div>
        )}

        {fromFilmsSetup && !isMediaServersEnabled && (
          <p className="muted" role="status">Personal media servers are turned off. You can return to setup without connecting a server.</p>
        )}

        {store.remoteBroadcastSync==='failed'&&<div className="sources-foot" role="status">Remote channel and source sync could not be confirmed. <button type="button" className="btn btn-secondary btn-small" onClick={store.retryRemoteBroadcast}>Retry remote sync</button></div>}
        {store.remoteBroadcastSync==='limited'&&<div className="sources-foot" role="status">Remote channel limit reached. Some ready channels were not shared.</div>}
        {store.remoteStalkerUnsupported&&<div className="sources-foot" role="status">Stalker portal sources are not shared with paired devices; remote playback is not supported.</div>}
        {store.storageNotice && (
          <div className="sources-foot" role="status"><DemoNote>{STORAGE_NOTICES[store.storageNotice]}</DemoNote></div>
        )}
        {store.guideCleanupPending && (
          <div className="sources-foot" role="status">Saved sources are available, but Kinora could not finish removing old unowned guide cache data. Close and reopen Kinora to retry cleanup. Any unowned cache remains unavailable.</div>
        )}

        {tab === 'active' && (configuredCount===null || configuredCount > 0 || sampleCount > 0) && (
          <p className="sources-count-bar faint tnum" role="status">
            {configuredCount===null?`Other configured sources: ${knownSourceCount} · ${unavailableCounts.join(' · ')}`:`Configured sources: ${configuredCount}`}{sampleCount > 0 && <> · Sample sources: {sampleCount}</>}
          </p>
        )}

        {tab === 'active' && !focusedSourceSettings && (podcastCount===null || podcastCount>0) && (
          <StateBlock icon="audio" title={podcastCount===null?'Saved podcast feeds unavailable':'Podcast feeds are configured'} action={
            <Link className="btn btn-secondary" to="/sources?tab=my-sources">Manage podcast feeds</Link>
          }>
            {podcastCount===null?'The saved feed index could not be verified. No feed count or availability is assumed.':`${podcastCount} saved ${podcastCount===1?'feed supplies':'feeds supply'} the Podcasts and Search catalogues. Playback has not been checked.`}
          </StateBlock>
        )}

        {tab==='active'&&!focusedSourceSettings&&!store.isKidsMode&&(publisherCount===null||publisherCount>0)&&<section aria-label="Publisher feed sources" className="podcast-sources">
          <h2>Publisher feed sources</h2>
          <p className="muted">One configured publisher feed belongs to its declared News or Sports desk, not a playable media catalogue.</p>
          {publisherReceipt.status==='unavailable'?<p role="alert">Saved publisher feed sources could not be verified. No feed count or availability is assumed.</p>:
            <ul className="podcast-sources-list">{publisherReceipt.sources.map(source=><li key={source.id}>
              <div><h3>{source.name}</h3><p className="muted">{source.category==='sports'?'Sports':'News'} · {publisherFeedHostname(source.url)} · {source.enabled?'Enabled':'Disabled'}</p></div>
              <Link className="btn btn-secondary btn-small" to={'/sources?'+new URLSearchParams({tab:'my-sources',select:source.id})}>Manage publisher feed</Link>
            </li>)}</ul>}
        </section>}

        {tab==='active'&&!focusedSourceSettings&&!store.isKidsMode&&<section aria-label="Audiobook feed sources" className="podcast-sources">
          <h2>Audiobook feed sources</h2>
          <p className="muted">A public single-audiobook RSS or Atom feed belongs to this profile. Source listings do not verify playback.</p>
          {audiobookReceipt.status==='unavailable'?<p role="alert">Saved audiobook feed sources could not be verified. <button type="button" className="btn btn-secondary btn-small" onClick={reloadAudiobookReceipt}>Retry audiobook source index</button></p>:
            audiobookReceipt.books.length>0?<ul className="podcast-sources-list">{audiobookReceipt.books.map(book=><li key={book.id}>
              <div><h3>{book.title}</h3><p className="muted">{book.chapters.length} {book.chapters.length===1?'recording':'recordings'} · {new URL(book.feedUrl).host}</p></div>
              <Link className="btn btn-secondary btn-small" to={'/audiobooks?'+new URLSearchParams({book:book.id})} aria-label={`Manage ${book.title} audiobook feed`}>Manage in Audiobooks</Link>
            </li>)}</ul>:<p>No audiobook feeds added to this profile.</p>}
          {inNativeShell()&&<Link className="btn btn-secondary btn-small" to="/audiobooks">Add audiobook feed in Audiobooks</Link>}
        </section>}

        {tab === 'active' && !focusedSourceSettings && localFolderCount > 0 && (
          <StateBlock icon="folder" title="Local media libraries are configured" action={
            <Link className="btn btn-secondary" to="/sources?section=local-folders">View configured folders</Link>
          }>
            {localFolderCount} local {localFolderCount === 1 ? 'library is' : 'libraries are'} saved. Saved folders do not confirm availability.
          </StateBlock>
        )}

        {tab === 'active' && localFoldersFocus && (
          store.isKidsMode ? <StateBlock icon="lock" title="Local folder setup is unavailable in Kids Mode">
            A household member can manage device folders in Sources.
          </StateBlock> : <LocalMediaTab key={store.activeProfile.id} manageFolders />
        )}
        {tab === 'active' && metadataFocus && (
          store.isKidsMode ? <StateBlock icon="lock" title="Metadata provider management is unavailable in Kids Mode">
            A household member can manage provider and artwork options in Sources.
          </StateBlock> : <section aria-label="Metadata and subtitle providers">
            <h2 className="title-m">Metadata and subtitle providers</h2>
            <p className="faint">These connections supply descriptions, artwork and subtitles, not playable media.</p>
            <MetadataSources key={store.activeProfile.id} />
          </section>
        )}
        {tab === 'active' && !focusedSourceSettings && <OpdsSources key={store.activeProfile.id} catalogues={savedOpds} focused={opdsFocus}
          canManage={!store.isKidsMode} onChanged={refreshOpdsReceipt} onConnected={() => {
            const current = setupBookSource.current
            if (current.active && current.profileId === store.activeProfile.id) {
              store.saveSetupStep(nextOnboardingWorkflowStep(current.path, current.interests, 'books'), { completed: 'books' })
            }
          }} />}

        {tab === 'active' && focusedSourceSettings ? null : tab === 'my-sources' ? (
          <SourcesPersonalTab
            podcastOnboarding={podcastSetupLink}
            onPodcastConnected={fromPodcastSetup ? () => store.saveSetupStep(nextOnboardingWorkflowStep(store.setupPath, store.setupInterests, 'podcasts'), { completed: 'podcasts' }) : undefined}
            linkedResourceId={params.get('select')}
            onDismissLinkedResource={() => setParams((current) => {
              const next = new URLSearchParams(current)
              next.delete('select')
              return next
            }, { replace: true })}
          />
        ) : tab === 'technical' ? (
          <SourcesTechnicalTab />
        ) : tab === 'discovery' ? (
          <Discovery />
        ) : !hasInlineSourceRows ? (
          savedSourceCountUnavailable ? (
            <StateBlock icon="sources" title="Saved sources unavailable">
              Kinora could not verify saved source configuration. Kinora will not overwrite it. Restart Kinora before editing.
            </StateBlock>
          ) : configuredServerCount > 0 ? (
            <StateBlock icon="server" title="Media servers are configured">
              {isMediaServersEnabled
                ? 'Open Media Servers to manage these connections. Saved settings do not confirm availability.'
                : 'Media-server tools are turned off. Saved connections have not been removed.'}
            </StateBlock>
          ) : opdsCount===null || savedOpds.length > 0 || localFolderCount > 0 || podcastCount===null || podcastCount>0 || audiobookCount===null || audiobookCount>0 || publisherCount===null || publisherCount>0 ? null : (
            <>
              <StateBlock icon="sources" title="No sources yet" action={<Link to="/sources/add" className="btn btn-primary" data-tour="source-add"><Icon name="plus" size={18} />Add Source</Link>}>
                Add an M3U playlist you are allowed to use, such as your own tuner's channel lineup, or an XMLTV guide feed.
              </StateBlock>
              <ContextualTip>Start with channels if you want to watch Live TV. A programme guide supplies schedule information, not channels.</ContextualTip>
            </>
          )
        ) : (
          <>
            {store.playlists.length > 0 && (
              <p className="sources-count-bar faint tnum" role="status">
                {store.playlists.length} {store.playlists.length === 1 ? 'playlist' : 'playlists'} · {store.totalPlaylistEntries} playlist entries · {store.channels.length} unique {store.channels.length === 1 ? 'channel' : 'channels'} · {store.guides.length} XMLTV {store.guides.length === 1 ? 'guide' : 'guides'}
              </p>
            )}
            <div className="sources-refresh-bar" role="region" aria-label="Sources refresh controls">
              <div className="sources-refresh-status">
                <span className="faint">
                  Last refresh attempt: {store.lastRefreshedAt ? relative(store.lastRefreshedAt, now) : 'Never'}
                </span>
                <span className="faint">·</span>
                <span className="faint">
                  {store.prefs.refreshSchedule === 'manual'
                    ? 'Next: Manual'
                    : store.bulkRefreshEligibleCount === 0
                    ? 'Next: No eligible sources'
                    : store.nextRefreshScheduledAt
                    ? `Next: ${store.nextRefreshScheduledAt <= now ? 'Due now' : relative(store.nextRefreshScheduledAt, now)}`
                    : 'Next: Not scheduled'}
                </span>
              </div>
              <div className="sources-refresh-actions">
                <label className="sources-schedule-label">
                  <span className="faint">Schedule:</span>
                  <select
                    className="select select-small sources-schedule-select"
                    value={store.prefs.refreshSchedule}
                    onChange={(e) => store.setPref('refreshSchedule', e.target.value as any)}
                    aria-label="Refresh Schedule"
                  >
                    <option value="4h">Every 4 hours</option>
                    <option value="8h">Every 8 hours</option>
                    <option value="12h">Every 12 hours</option>
                    <option value="24h">Every 24 hours</option>
                    <option value="manual">Manual only</option>
                  </select>
                </label>
                {store.isRefreshingAll ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-small sources-cancel-refresh-btn"
                    onClick={()=>{store.cancelRefreshAll();toast('Stopped the refresh batch. A request already submitted may still finish.')}}
                  >
                    <Icon name="close" size={14} />
                    <span>Stop waiting</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-small sources-refresh-all-btn"
                    disabled={store.bulkRefreshEligibleCount === 0}
                    onClick={() => void store.refreshAllSources()}
                  >
                    <Icon name="refresh" size={14} />
                    <span>Refresh all</span>
                  </button>
                )}
              </div>
            </div>
            <ul className="source-list">
            {store.playlists.map((s) => <PlaylistRow key={s.id} source={s} now={now} onOpen={() => setDetailId(s.id)} highlighted={highlightId === s.id} />)}
            {store.guides.map((g) => <GuideRow key={g.id} guide={g} now={now} onOpen={() => setDetailId(g.id)} />)}
            {store.xtreamSources.map((source) => (
              <li key={source.id} className="source-row">
                <button type="button" className="source-main" onClick={() => setDetailId(source.id)} aria-label={`${source.name}, IPTV provider. Open details`}>
                  <span className="source-icon"><Icon name="live" /></span>
                  <span className="source-id">
                    <strong>{source.name}</strong>
                    <span className="faint">
                      {[
                        source.hasLive || (source.liveChannels ?? 0) > 0 ? `${source.liveChannels ?? 0} live service entries` : null,
                        source.hasVod || source.movies > 0 ? `${source.movies} movies` : null,
                        source.hasSeries || source.series > 0 ? `${source.series} series` : null,
                        source.hasEpg ? 'EPG' : null,
                        source.hasCatchup ? 'Catch-up' : null,
                      ].filter(Boolean).join(' · ')}
                      {source.expDate ? ` · Expires: ${source.expDate}` : ''}
                    </span>
                  </span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {source.enabled === false && <span className="pill pill-pending">Disabled</span>}
                    <span className="pill pill-pending">{xtreamCredentialLabel(source)}</span>
                  </div>
                </button>
              </li>
            ))}
            {store.sources.map((s) => (
              <li key={s.id} className="source-row">
                <button type="button" className="source-main" onClick={() => setDetailId(s.id)} aria-label={`${s.name}, sample demonstration source. Streams not checked. Open details`}>
                  <span className="source-icon"><Icon name={kindIcon[s.kind]} /></span>
                  <span className="source-id">
                    <strong>{s.name} <span className="pending-tag">Sample</span></strong>
                    <span className="faint">Illustrative sample · Streams not scanned or validated</span>
                  </span>
                  <span className="pill pill-pending">Sample · Not scanned</span>
                </button>
              </li>
            ))}
          </ul>
          </>
        )}

        <div className="sources-foot">
          <DemoNote>
            {store.playlists.length + store.guides.length > 0 && 'Imported playlists and guides are saved on this device, including their addresses, which can contain private tokens. Guide programmes are kept on this device too. Streams are only fetched when you play a channel. '}
            {store.xtreamSources.length > 0 && 'Provider names and catalogue counts are saved on this device. Provider credentials are encrypted securely in the local vault and restored at startup. '}
            {store.sources.length > 0 && ' Sources marked Sample are demonstration data: nothing is fetched, scanned or validated for them, and their counts are sample values.'}
            {' '}Open a source to refresh or remove it.
          </DemoNote>
        </div>

        <Dialog open={!!detail || !!playlistDetail || !!guideDetail || !!xtreamDetail} onClose={() => setDetailId(null)} title={playlistDetail?.name ?? guideDetail?.name ?? xtreamDetail?.name ?? detail?.name ?? ''} variant="sheet">
          {playlistDetail && <PlaylistDetail source={playlistDetail} onRemove={() => { const profileCurrent=captureRemovalOwner(); setSourceRemovalConfirmation({id:playlistDetail.id,profileCurrent}); setDetailId(null); setRemoveId(playlistDetail.id) }} />}
          {guideDetail && <GuideDetail guide={guideDetail} onRemove={() => { const profileCurrent=captureRemovalOwner(); setSourceRemovalConfirmation({id:guideDetail.id,profileCurrent}); setDetailId(null); setRemoveId(guideDetail.id) }} />}
          {xtreamDetail && <XtreamDetail key={xtreamDetail.id} source={xtreamDetail} onRemove={() => {
            const profileCurrent=captureRemovalOwner()
            const sourceCurrent=store.captureXtreamRemovalOwner(xtreamDetail.id)
            if(!profileCurrent()||!sourceCurrent){toast('This provider changed. Review the current provider before removing it.');return}
            setProviderRemovalConfirmation({id:xtreamDetail.id,name:xtreamDetail.name,profileCurrent,sourceCurrent})
            setSourceRemoveFailure(null)
            setDetailId(null);setRemoveId(xtreamDetail.id)
          }} />}
          {detail && <SourceDetail source={detail} onRefresh={() => refresh(detail)} onRemove={() => {
            setSourceRemovalConfirmation({ id: detail.id, profileCurrent: captureRemovalOwner() })
            setDetailId(null)
            setRemoveId(detail.id)
          }} />}
        </Dialog>

        <Dialog
          open={!!toRemove || !!playlistToRemove || !!guideToRemove || !!xtreamToRemove}
          onClose={closeRemove}
          title="Remove this source?"
          footer={<>
            <button type="button" className="btn btn-secondary" disabled={removingSource} onClick={closeRemove}>Keep it</button>
            <button type="button" className="btn btn-danger" disabled={sourceRemoveFailure?.id===removeId&&sourceRemoveFailure?.retired===true} aria-disabled={removingSource || undefined} onClick={remove}>
              {removingSource ? 'Removing…' : sourceRemoveFailure?.id === removeId ? sourceRemoveFailure?.retired?'Reopen provider to remove':'Retry removal' : 'Remove source'}
            </button>
          </>}
        >
          {playlistToRemove && <p className="muted">{playlistToRemove.name} and its {playlistEntryCount(playlistToRemove.channels)} {inNativeShell()
            ? 'will be removed from the TV and radio catalogues, where applicable, and from your favourites, history and collections. Other sources are not affected.'
            : 'will be hidden for this browser session. Saved Library items will not change.'}</p>}
          {removingSource && <p role="status">Saving this change…</p>}
          {sourceRemoveFailure && sourceRemoveFailure.id === removeId && <p className="field-error" role="alert">{sourceRemoveFailure.message}</p>}
          {guideToRemove && <p className="muted">{guideToRemove.name} {inNativeShell()
            ? 'will be removed from Sources, including its hand matches. Kinora can then clear its cached listings. Your channels, favourites and history are not affected.'
            : 'will be hidden for this browser session. Saved listings and Library items will not change.'}</p>}
          {xtreamToRemove && <p className="muted">{xtreamToRemove.name} {inNativeShell()?'and its imported movies and series will be removed.':'will be hidden for this browser session; saved provider configuration will not change.'} Your M3U playlists and XMLTV guides are not affected.</p>}
          {toRemove && <p className="muted">{toRemove.name} will be removed{toRemove.streams ? `, along with the ${toRemove.streams.total} streams it lists` : ''}. Channels other sources provide are not affected.</p>}
        </Dialog>

        <StreamCheckerModal
          key={`stream-checker:${store.activeProfile?.id ?? 'default'}`}
          open={streamCheckerOpen}
          onClose={() => setStreamCheckerOpen(false)}
          channels={store.channels}
          profileId={store.activeProfile?.id ?? 'default'}
          onBouquetCreated={(bName) => toast(`Saved verified streams to bouquet "${bName}"`)}
        />

        <MediaServerModal
          open={mediaServerModalOpen}
          onClose={() => setMediaServerModalOpen(false)}
          onServerUpdated={refreshMediaServers}
        />


      </div>
    </>
  )
}

/** One imported playlist in the source list. Exported for tests. */
export function PlaylistRow({ source: s, now, onOpen, highlighted = false }: { source: PlaylistSource; now: number; onOpen: () => void; highlighted?: boolean }) {
  return (
    <li className={`source-row ${highlighted ? 'is-highlighted-source' : ''}`}>
      <button type="button" className="source-main" onClick={onOpen} aria-label={`${s.name}, ${statusText(s)}. Open details`}>
        <span className="source-icon"><Icon name={s.origin === 'file' ? 'folder' : 'live'} /></span>
        <span className="source-id">
          <strong>{s.name}</strong>
          <span className="faint">{s.lastSuccess ? `Imported ${relative(s.lastSuccess, now)}` : 'Not imported'} · {NOT_TESTED}</span>
        </span>
        {highlighted && <span className="pill pill-pending">Source already active</span>}
        <span className={`pill pill-${statusTone(s)}`}>{statusText(s)}</span>
      </button>
    </li>
  )
}

function ConnectionStatusDisplay({ result }: { result: ConnectionTestResult }) {
  if (result.category === 'success') {
    return (
      <div className="connection-result" style={{ marginBottom: 12 }}>
        <p className="pill pill-healthy" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <Icon name="checkCircle" size={14} />
          <span>Host reachable (HTTP {result.status ?? 200} OK) · {result.roundTripMs} ms</span>
        </p>
      </div>
    )
  }
  if (result.category === 'auth-required') {
    return (
      <div className="connection-result" style={{ marginBottom: 12 }}>
        <p className="pill pill-degraded" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <Icon name="warning" size={14} />
          <span>Authentication required (HTTP {result.status})</span>
        </p>
        <p className="field-error" style={{ marginTop: 4 }}>{result.message}</p>
      </div>
    )
  }
  return (
    <div className="connection-result" style={{ marginBottom: 12 }}>
      <p className="pill pill-failing" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        <Icon name="warning" size={14} />
        <span>Connection test failed</span>
      </p>
      <p className="field-error" style={{ marginTop: 4 }}>{result.message}</p>
    </div>
  )
}

/** Details of an imported playlist: what was read, and nothing about playback. Exported for tests. */
export function PlaylistDetail({ source: s, onRemove }: { source: PlaylistSource; onRemove: () => void }) {
  const now = useNow()
  const store = useStore()
  const toast = useToast()
  const captureFeedbackOwner = useProfileFeedbackOwner()
  const fileInput = useRef<HTMLInputElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const connTokenRef = useRef(0)
  const [testingConn, setTestingConn] = useState(false)
  const [connResult, setConnResult] = useState<ConnectionTestResult | null>(null)
  const { startTask, completeTask, failTask, unconfirmTask, cancelTask } = useBackgroundTasks()
  const view=useMemo(()=>Symbol('playlist-refresh-view'),[s.id,s.addedAt,s.origin,s.url,s.label])
  const activeView=useRef<symbol|null>(null)
  useLayoutEffect(()=>{activeView.current=view;return()=>{if(activeView.current===view)activeView.current=null}},[view])
  const latestSource=useRef(s);latestSource.current=s
  const [cancelRequestedOp,setCancelRequestedOp]=useState<number|null>(null)
  const cancelFlight=useRef<number|null>(null)
  const isStalkerSource=s.label==='Stalker Portal'
  const [stalkerStatus,setStalkerStatus]=useState<OwnedStalkerStatus|null>(null)
  const busy = s.status === 'importing'
  useEffect(()=>{
    if(!isStalkerSource||busy)return
    let live=true
    void getOwnedStalkerStatus(s.id).then(status=>{if(live)setStalkerStatus(status)},()=>{if(live)setStalkerStatus(null)})
    return()=>{live=false}
  },[isStalkerSource,busy,s.id,s.lastSuccess])
  const refreshed = s.status === 'parsed' && s.op > 0 && !s.error
  const groups = channelGroups(s.channels).length
  const isFile = s.origin === 'file'
  const cancelled = s.error === 'Refresh cancelled'
  const retired = s.error === 'Refresh update stopped'
  const cancellationPending=busy&&cancelRequestedOp===s.op
  const availability = !busy && !isFile && s.status === 'saved' ? unavailableReason(s) : null

  const handleRefreshPlaylist = async () => {
    const profileCurrent=captureFeedbackOwner()
    const feedbackIsCurrent=()=>activeView.current===view&&profileCurrent()
    if (!feedbackIsCurrent()) return
    let taskId: string | undefined
    try {
      const result = await store.refreshPlaylist(s, () => {
        const id = startTask(`Refreshing ${s.name}`, 'Downloading playlist…', undefined, 'profile', 'playlist-refresh')
        taskId = id
        // Retirement of this observation is not native cancellation.
        return () => unconfirmTask(id,'Playlist update outcome was not applied to its retired source. Cancellation was not confirmed.')
      },feedbackIsCurrent)
      if (!taskId) {
        if (!result.ok && feedbackIsCurrent()) toast(result.error)
      } else if (result.ok) completeTask(taskId, undefined, result.warningCount)
      else if (result.cancelled) {
        cancelTask(taskId)
        if(feedbackIsCurrent()){refreshButton.current?.focus();toast(`Cancelled refresh for ${s.name}`)}
      }else if(result.ignored)unconfirmTask(taskId,'Playlist refresh was not submitted. Check the current source before retrying.')
      else if (result.superseded) unconfirmTask(taskId,'Playlist update outcome was not applied to its retired source. Cancellation was not confirmed.')
      else failTask(taskId, result.error)
    } catch {
      if (taskId) unconfirmTask(taskId,'Playlist refresh outcome could not be confirmed. Check the source before retrying.')
      else if (feedbackIsCurrent()) toast('Playlist refresh could not be submitted.')
    }
  }

  const handleCancelRefresh=async()=>{
    const owner=captureFeedbackOwner()
    const current=()=>activeView.current===view&&owner()
    const op=s.op
    if(!current()||cancellationPending||cancelFlight.current===op)return
    cancelFlight.current=op
    setCancelRequestedOp(op)
    const outcome=isStalkerSource?(await store.cancelStalkerRefresh(s.id,op,current)?'requested':'unavailable'):await store.cancelRefreshPlaylist(s.id,op,current)
    if(outcome!=='requested'&&cancelFlight.current===op){cancelFlight.current=null;setCancelRequestedOp(value=>value===op?null:value)}
    if(!current())return
    if(outcome==='retired'){
      setCancelRequestedOp(null);refreshButton.current?.focus()
      toast('Stopped waiting for this playlist update. A submitted request may still finish; its result will not be applied.')
      return
    }
    if(latestSource.current.op!==op||latestSource.current.status!=='importing')return
    if(outcome==='requested')toast('Cancellation requested. Waiting for the refresh result.')
    else{setCancelRequestedOp(null);toast('Cancellation could not be confirmed. The refresh may still be running.')}
  }

  const handleTestConnection = async () => {
    if (!s.url) return
    const token = ++connTokenRef.current
    setTestingConn(true)
    setConnResult(null)
    try {
      const res = await testSourceConnection(s.url)
      if (connTokenRef.current === token) {
        if (res) {
          setConnResult(res)
        } else {
          setConnResult({
            ok: false,
            status: null,
            host: 'desktop-shell-required',
            roundTripMs: 0,
            message: 'Testing source connection requires the Kinora desktop app.',
            category: 'unknown',
          })
        }
      }
    } finally {
      if (connTokenRef.current === token) {
        setTestingConn(false)
      }
    }
  }

  return (
    <div className="playlist-detail">
      <div className="playlist-detail-summary">
        <span className="source-icon"><Icon name={isFile ? 'folder' : 'live'} /></span>
        <div>
          <p className="playlist-detail-type">{isStalkerSource ? 'Stalker / MAG portal' : isFile ? 'M3U playlist file' : 'M3U playlist from an address'}</p>
          <div className="playlist-detail-status" role="status" aria-atomic="true">
            <span className={`pill pill-${cancelled||retired||cancellationPending ? 'pending' : statusTone(s)}`}>
              {cancelled ? 'Refresh cancelled' : retired ? 'Refresh update stopped' : cancellationPending ? 'Cancellation requested…' : busy && !isFile ? 'Refreshing…' : statusText(s)}
            </span>
            {(cancelled||retired) && s.lastSuccess && <span>The last imported channels are unchanged.</span>}
            {retired&&<span>An already submitted request may still finish; its result will not be applied.</span>}
            {availability && <span>{availability}</span>}
          </div>
        </div>
      </div>

      {s.status === 'failed' && s.error && !cancelled && !retired && (
        <>
          <p className="playlist-detail-error field-error" role="alert">
            {s.error}{s.lastSuccess ? (s.channels.some(c => c.broadcastRole === 'radio' || c.broadcastRole === 'unknown') ? ' The entries from the last successful import are still shown.' : ' The channels from the last successful import are still shown.') : ''}
          </p>
          <ContextualTip>Check whether this playlist still opens at its original location before refreshing it again.</ContextualTip>
        </>
      )}

      <section className="playlist-detail-section">
        <h3>Source information</h3>
        <dl className="playlist-detail-facts">
          <div><dt>{isFile ? 'File' : 'Address'}</dt><dd>{s.label}</dd></div>
          <div><dt>Added</dt><dd>{relative(s.addedAt, now)}</dd></div>
          <div><dt>Last import</dt><dd>{s.lastSuccess ? relative(s.lastSuccess, now) : 'Never'}</dd></div>
        </dl>
      </section>

      <section className="playlist-detail-section">
        <h3>Import and playback</h3>
        <dl className="playlist-detail-facts">
          <div><dt>{s.channels.some(c => c.broadcastRole === 'radio' || c.broadcastRole === 'unknown') ? 'Playlist entries' : 'Channels'}</dt><dd className="tnum">{playlistEntryCount(s.channels)} in {groups} {groups === 1 ? 'group' : 'groups'}</dd></div>
          <div><dt>Skipped</dt><dd className="tnum">{s.skipped} malformed, {s.duplicates} exact repeats</dd></div>
        </dl>
        <p className="playlist-detail-note"><strong>Playback not tested.</strong>{s.lastSuccess ? ' Kinora has read the channel list; it has not tried to play any stream.' : ' No successful playlist import yet.'}</p>
        <p className="playlist-detail-note">Saved on this device, without stream addresses.</p>
        {s.warnings.length > 0 && (
          <details className="playlist-detail-notes">
            <summary>Import notes ({s.warnings.length})</summary>
            <ul className="check-list">{s.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          </details>
        )}
      </section>

      <div className="playlist-detail-bottom">
        {isFile && <p className="playlist-detail-note">A file cannot be refreshed on its own: choose it again to read its current contents.</p>}
        {!isFile && (
          <div className="playlist-detail-connection" role="status" aria-atomic="true">
            {testingConn && <p className="pill pill-pending"><Icon name="refresh" size={14} className="spin" />Testing connection…</p>}
            {connResult && <ConnectionStatusDisplay result={connResult} />}
          </div>
        )}
        <div className="playlist-detail-actions" role="group" aria-label="Playlist actions">
          {s.origin === 'url' ? (
            <>
              <button
                ref={refreshButton}
                type="button"
                className="btn btn-secondary btn-small playlist-action-main"
                aria-busy={busy || undefined}
                aria-disabled={busy || undefined}
                onClick={() => { if (!busy) void handleRefreshPlaylist() }}
              >
                <Icon name={refreshed ? 'check' : 'refresh'} size={16} className={busy ? 'spin' : undefined} />
                <span>{busy ? 'Refreshing…' : 'Refresh now'}</span>
              </button>
              {busy && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={()=>void handleCancelRefresh()}
                  disabled={cancellationPending}
                  aria-busy={cancellationPending}
                >
                  <Icon name="close" size={16} />{cancellationPending?'Waiting for confirmation…':inNativeShell()?'Cancel':'Stop waiting'}
                </button>
              )}
              {isStalkerSource ? (stalkerStatus?.status==='reconnect-required' &&
                <Link className="btn btn-secondary btn-small" to={`/sources/add?kind=stalker&source=${encodeURIComponent(s.id)}`}>Reconnect saved Stalker portal</Link>) :
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => void handleTestConnection()}
                disabled={testingConn || busy}
              >
                <Icon name="activity" size={16} />{testingConn ? 'Testing…' : 'Test Connection'}
              </button>}
            </>
          ) : (
            <>
              <button type="button" className="btn btn-secondary btn-small playlist-action-main" onClick={() => fileInput.current?.click()} disabled={busy}>
                <Icon name="refresh" size={16} />{busy ? 'Importing…' : 'Choose the file again'}
              </button>
              <input ref={fileInput} type="file" accept={PLAYLIST_ACCEPT} hidden onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void store.reimportPlaylist(s.id, file)
              }} />
            </>
          )}
          <button type="button" className="btn btn-secondary btn-small playlist-action-remove" onClick={onRemove} disabled={busy}><Icon name="trash" size={16} />Remove</button>
        </div>
      </div>
    </div>
  )
}

function XtreamDetail({ source, onRemove }: { source: XtreamSource; onRemove: () => void }) {
  const store = useStore()
  const [toggleBlocked, setToggleBlocked] = useState(false)
  const storageWarning = store.storageNotice && store.storageNotice !== 'recovered'
    ? STORAGE_NOTICES[store.storageNotice] : null
  const { busy, run: refreshProvider } = useTrackedProviderRefresh(source.id)
  const [serverModalOpen, setServerModalOpen] = useState(false)
  const liveRows=store.xtreamCatalogue.liveStreams.filter(row=>row.sourceId===source.id)
  const liveCount=liveRows.length===source.liveChannels?xtreamLiveRoleCount(liveRows):`${source.liveChannels??0} entries last reported`
  return (
    <div className="source-detail xtream-detail">
      <div className="xtream-detail-status">
        <span className="pill pill-pending">{xtreamCredentialLabel(source)}</span>
        {source.enabled === false && <span className="pill pill-pending">Disabled</span>}
      </div>

      <div className="setting-line xtream-detail-enabled">
        <span role="status">{source.enabled !== false ? 'Provider enabled' : 'Provider disabled'}</span>
        <Switch
          checked={source.enabled !== false}
          label={source.enabled !== false ? 'Provider Enabled' : 'Provider Disabled'}
          onChange={(on) => {
            // The same profile, restore and provider-authority checks apply as for removal.
            // Announce the rendered switch state only. Persistence is a separate source write.
            const current = store.captureXtreamRemovalOwner(source.id)
            if (!current?.()) {
              setToggleBlocked(true)
              return
            }
            try {
              store.toggleXtreamSource(source.id, on)
              setToggleBlocked(false)
            } catch {
              setToggleBlocked(true)
            }
          }}
        />
      </div>

      {toggleBlocked && <p role="alert">Could not change provider availability. Check the current provider and try again when source editing is available.</p>}

      <dl className="playlist-detail-facts">
        <div><dt>Type</dt><dd>Managed IPTV Provider (Live TV, VOD, Series, EPG)</dd></div>
        <div><dt>Connection check</dt><dd>Credential status does not confirm account validity, availability or playback.</dd></div>
        <div><dt>Live services</dt><dd className="tnum">{liveCount}</dd></div>
        <div><dt>Movies</dt><dd className="tnum">{source.movies} titles</dd></div>
        <div><dt>Series</dt><dd className="tnum">{source.series} series</dd></div>
        <div><dt>EPG Guide</dt><dd>{source.hasEpg ? 'Supported' : 'Not reported'}</dd></div>
        <div><dt>Catch-up TV</dt><dd>{source.hasCatchup ? 'Supported' : 'Not reported'}</dd></div>
        <div><dt>Last reported account status</dt><dd>{xtreamLastReportedAccountStatus(source) ?? 'Not reported'}</dd></div>
        {source.expDate && <div><dt>Account Expiration</dt><dd>{source.expDate}</dd></div>}
        {source.serverInfo?.url && <div><dt>Server</dt><dd>{source.serverInfo.url}</dd></div>}
        {source.serverInfo?.timezone && <div><dt>Timezone</dt><dd>{source.serverInfo.timezone}</dd></div>}
        <div><dt>Last successful catalogue read</dt><dd>{source.lastSuccess ? relative(source.lastSuccess, Date.now()) : 'Never'}</dd></div>
        <div><dt>Saved</dt><dd>{storageWarning
          ? <span role="alert">{storageWarning}</span>
          : inNativeShell() ? 'Provider settings are stored on this device. Credentials use the local encrypted vault.'
            : 'Browser preview changes apply only to this session.'}</dd></div>
      </dl>

      <div className="playlist-detail-actions">
        {source.connected && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={busy}
            onClick={() => { void refreshProvider() }}
            aria-busy={busy}
          >
            <Icon name="refresh" size={16} />
            {busy ? 'Refreshing…' : 'Refresh all services'}
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => setServerModalOpen(true)}
        >
          <Icon name="link" size={16} />
          Server Mirrors & Failover
        </button>
        <Link to={`/sources/add?kind=xtream&source=${encodeURIComponent(source.id)}`} className="btn btn-ghost btn-small">
          <Icon name="link" size={16} />
          {source.connected ? 'Reconnect / Edit' : source.connectionUnknown ? 'Open provider login' : 'Enter login to reconnect'}
        </Link>
        <button type="button" className="btn btn-ghost btn-small" onClick={onRemove} disabled={busy}>
          <Icon name="trash" size={16} />
          Remove Provider
        </button>
      </div>

      <XtreamServerModal
        open={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
        sourceId={source.id}
        sourceName={source.name}
        primaryServer={source.serverInfo?.url || ''}
      />
    </div>
  )
}

/** When a guide's listings run, in local time. */
function listings(summary: GuideSummary, now: number, format: '24h' | '12h') {
  if (summary.programmes === 0) return 'No programmes listed'
  if (summary.first === null || summary.last === null) return 'Listing times unavailable'
  const at = (t: number) => `${dayLabel(t, now)} ${clock(t, format)}`
  return `${at(summary.first)} to ${at(summary.last)}`
}

/** One XMLTV guide in the source list. Exported for tests. */
export function GuideRow({ guide: g, now, onOpen }: { guide: GuideSource; now: number; onOpen: () => void }) {
  const { prefs, isRestoringGuide } = useStore()
  const restoring = isRestoringGuide(g)
  const until = g.summary?.last
  return (
    <li className="source-row">
      <button type="button" className="source-main" onClick={onOpen} aria-label={`${g.name}, programme guide, ${guideStatusText(g, now, restoring)}. Open details`}>
        <span className="source-icon"><Icon name="guide" /></span>
        <span className="source-id">
          <strong>{g.name}</strong>
          <span className="faint">
            {g.lastSuccess ? `Updated ${relative(g.lastSuccess, now)}` : 'Not updated yet'}
            {until && until > now ? ` · Listings until ${dayLabel(until, now)} ${clock(until, prefs.timeFormat)}` : ''}
          </span>
        </span>
        <span className={`pill pill-${guideStatusTone(g, now, restoring)}`}>{guideStatusText(g, now, restoring)}</span>
      </button>
    </li>
  )
}

const MISSING_REASON = {
  'no-id': 'No guide id in the playlist',
  unmatched: 'Its guide id is not in this guide',
  'match-lost': 'Matched by hand to an id this guide no longer lists',
} as const

/** Details of a guide: what Kinora holds, which playlists use it, and which channels it could not match. Exported for tests. */
export function GuideDetail({ guide: g, onRemove }: { guide: GuideSource; onRemove: () => void }) {
  const now = useNow()
  const store = useStore()
  const toast=useToast()
  const captureOwner=useProfileFeedbackOwner()
  const view=useMemo(()=>Symbol('guide-refresh-view'),[g.id,g.addedAt,g.origin,g.url])
  const activeView=useRef<symbol|null>(null)
  useLayoutEffect(()=>{activeView.current=view;return()=>{if(activeView.current===view)activeView.current=null}},[view])
  const fileInput = useRef<HTMLInputElement>(null)
  const [picking, setPicking] = useState<string | null>(null)
  const [missingFilter, setMissingFilter] = useState('')
  const connTokenRef = useRef(0)
  const [testingConn, setTestingConn] = useState(false)
  const [connResult, setConnResult] = useState<ConnectionTestResult | null>(null)
  const busy = g.status === 'importing'

  const handleTestConnection = async () => {
    if (!g.url) return
    const token = ++connTokenRef.current
    setTestingConn(true)
    setConnResult(null)
    try {
      const res = await testSourceConnection(g.url)
      if (connTokenRef.current === token) {
        if (res) {
          setConnResult(res)
        } else {
          setConnResult({
            ok: false,
            status: null,
            host: 'desktop-shell-required',
            roundTripMs: 0,
            message: 'Testing source connection requires the Kinora desktop app.',
            category: 'unknown',
          })
        }
      }
    } finally {
      if (connTokenRef.current === token) {
        setTestingConn(false)
      }
    }
  }
  const s = g.summary
  const restoring = store.isRestoringGuide(g)
  const mine = store.channels.filter((c) => (c.sourceIds ?? (c.sourceId ? [c.sourceId] : [])).some((id) => g.playlists.includes(id)))
  const state = (c: Channel) => store.guideMatch(c)
  const here = mine.filter((c) => { const m = state(c); return m?.state === 'matched' && m.guide === g.id })
  const elsewhere = mine.filter((c) => { const m = state(c); return m?.state === 'matched' && m.guide !== g.id })
  const missing = mine.filter((c) => { const m = state(c)?.state; return m === 'no-id' || m === 'unmatched' || m === 'match-lost' })
  const mf = missingFilter.trim().toLowerCase()
  const filteredMissing = mf
    ? missing.filter((c) => c.name.toLowerCase().includes(mf) || (c.tvgId ?? '').toLowerCase().includes(mf))
    : missing
  const day = startOfDay(now)
  const failed = g.status === 'failed' || mine.some(c => store.guideDayFailed(day, c))
  const incomplete = mine.some(c => {
    const match = state(c)
    return match?.state === 'no-data' || (match?.state === 'matched' && match.guide === g.id &&
      store.guideWindowReadiness(day, c) !== 'ready')
  })
  const handMatched = [...new Map(store.mappings.filter((m) => m.guide === g.id).map((m) => {
    const c = store.findChannel(m.channel)
    return [`${c?.id ?? m.channel}:${m.xmltvId}`, { m, c }] as const
  })).values()]
  const confirmedManual = (c: Channel | undefined, id: string) => {
    if (!c || g.status === 'failed' || busy || store.storageNotice === 'save-failed') return false
    const match = state(c)
    return match?.state === 'matched' && match.manual && match.guide === g.id &&
      match.channel === id && store.guideWindowReadiness(day, c) === 'ready'
  }
  const manualCount = handMatched.filter(({ m, c }) => confirmedManual(c, m.xmltvId)).length
  const togglePlaylist = (id: string, on: boolean) => store.setGuidePlaylists(g.id, on ? [...g.playlists, id] : g.playlists.filter((p) => p !== id))
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()
  const handleRefreshGuide = async (file?: File) => {
    const ownerCurrent=captureOwner()
    const current=()=>activeView.current===view&&ownerCurrent()
    if(!current())return
    let taskId:string|undefined
    const onAdmitted=()=>{taskId=startTask(`Updating ${g.name}`,file?'Reading XMLTV guide file…':'Fetching XMLTV guide…',undefined,'profile',file?'guide-reimport':'guide-refresh')}
    try {
      const result=file?await store.reimportGuide(g.id,file,onAdmitted,current):await store.refreshGuide(g,onAdmitted,current)
      if(!taskId){
        if(current())toast('Guide update was not submitted. An update may already be running or the saved guide may be unavailable.')
        return
      }
      if(result.kind==='applied')completeTask(taskId,undefined,result.warningCount)
      else if(result.kind==='failed')failTask(taskId,result.error)
      else unconfirmTask(taskId,result.kind==='ignored'?'Guide update was not submitted. Check the current guide before retrying.':'Guide update outcome was not applied to its retired source. Check the current guide; cancellation was not confirmed.')
    } catch {
      if(taskId)unconfirmTask(taskId,'Guide update outcome could not be confirmed. Check the current guide before retrying.')
      else if(current())toast('Guide update could not be submitted.')
    }
  }
  return (
    <div className="source-detail">
      <p><span className={`pill pill-${guideStatusTone(g, now, restoring)}`}>{guideStatusText(g, now, restoring)}</span></p>
      {g.status === 'failed' && g.error && (
        <p className="field-error" role="alert">{g.error}</p>
      )}
      {testingConn && (
        <p className="pill pill-pending" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginBottom: 12 }}>
          <Icon name="refresh" size={14} className="spin" />
          <span>Testing connection…</span>
        </p>
      )}
      {connResult && <ConnectionStatusDisplay result={connResult} />}
      <dl className="detail-facts">
        <div><dt>Type</dt><dd>{g.origin === 'url' ? 'XMLTV guide from an address' : 'XMLTV guide file'}</dd></div>
        <div><dt>{g.origin === 'url' ? 'Address' : 'File'}</dt><dd className="source-url-full">{g.label}</dd></div>
        <div><dt>Added</dt><dd>{relative(g.addedAt, now)}</dd></div>
        <div><dt>Last update</dt><dd>{g.lastSuccess ? relative(g.lastSuccess, now) : 'Never'}</dd></div>
        <div><dt>Listings</dt><dd className="tnum">{s ? listings(s, now, store.prefs.timeFormat) : restoring ? 'Loading…' : 'Not loaded'}</dd></div>
        {s && <div><dt>Guide</dt><dd className="tnum">{s.channels} channels, {s.programmes} programmes kept</dd></div>}
        {s && <div><dt>Skipped</dt><dd className="tnum">{s.skipped} unusable, {s.duplicates} repeats</dd></div>}
        {s && s.programmes > 0 && <div><dt>Artwork</dt><dd>Kinora can load programme artwork when you view listings.</dd></div>}
      </dl>
      <div className="title-actions">
        {g.origin === 'url' ? (
          <>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => void handleRefreshGuide()} disabled={busy}>
              <Icon name="refresh" size={16} />{busy ? 'Updating…' : 'Update now'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => void handleTestConnection()}
              disabled={testingConn || busy}
            >
              <Icon name="activity" size={16} />{testingConn ? 'Testing…' : 'Test Connection'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => fileInput.current?.click()} disabled={busy}>
              <Icon name="refresh" size={16} />{busy ? 'Reading…' : 'Choose the file again'}
            </button>
            <input ref={fileInput} type="file" accept={GUIDE_ACCEPT} hidden onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void handleRefreshGuide(file)
            }} />
          </>
        )}
        <button type="button" className="btn btn-ghost btn-small" onClick={onRemove} disabled={busy}><Icon name="trash" size={16} />Remove</button>
      </div>

      <section>
        <h3 className="label">Used for</h3>
        {store.playlists.length === 0 ? (
          <p className="faint">Add a playlist to see programmes for its channels.</p>
        ) : (
          <div className="guide-for">
            {store.playlists.map((p) => (
              <div key={p.id} className="setting-line">
                <span><strong>{p.name}</strong><span className="faint"> · {playlistEntryCount(p.channels)}</span></span>
                <Switch checked={g.playlists.includes(p.id)} label={`Use ${g.name} for ${p.name}`} onChange={(on) => togglePlaylist(p.id, on)} />
              </div>
            ))}
          </div>
        )}
      </section>

      {mine.length > 0 && (
        <section>
          <h3 className="label">Matching</h3>
          {failed ? (
            <p className="faint" role="status">Kinora could not verify current channel matches.</p>
          ) : !s || incomplete || busy ? (
            <p className="faint" role="status">Some channel matches are unconfirmed.</p>
          ) : (
            <ul className="check-list">
              <li><Icon name="check" size={16} />{here.length} of {mine.length} channels matched to this guide by guide id{manualCount ? `, ${manualCount} of them by hand` : ''}</li>
              {elsewhere.length > 0 && <li><Icon name="info" size={16} />{elsewhere.length} matched to another of your guides first</li>}
              {missing.length > 0 && <li><Icon name="warning" size={16} />{missing.length} not matched, so they show no programmes</li>}
            </ul>
          )}
          {s && missing.length > 0 && (
            <>
              {missing.length > 10 && (
                <label className="field">
                  <span className="faint">Filter unmatched channels ({filteredMissing.length} of {missing.length})</span>
                  <input
                    className="input"
                    value={missingFilter}
                    placeholder="Filter unmatched channels by name or guide id"
                    onChange={(e) => setMissingFilter(e.target.value)}
                  />
                </label>
              )}
              <ul className="guide-missing">
                {filteredMissing.slice(0, 50).map((c) => {
                  const why = state(c)?.state
                  return (
                    <li key={c.id}>
                      <span className="cell-stack">{c.name}<span className="faint">{why === 'no-id' || why === 'unmatched' || why === 'match-lost' ? MISSING_REASON[why] : ''}{c.tvgId ? ` · ${c.tvgId}` : ''}</span></span>
                      {picking === c.id
                        ? <MatchPicker key={JSON.stringify([store.sourceEditOwner, g.id, c.id])} guide={g} channel={c} onDone={() => setPicking(null)} />
                        : <button type="button" className="btn btn-ghost btn-small" onClick={() => setPicking(c.id)}>Match by hand</button>}
                    </li>
                  )
                })}
                {filteredMissing.length > 50 && <li className="faint">and {filteredMissing.length - 50} more</li>}
              </ul>
            </>
          )}
          {handMatched.length > 0 && (
            <ul className="guide-missing">
              {handMatched.map(({ m, c }) => (
                <li key={m.channel}>
                  <span className="cell-stack">{c?.name ?? 'Channel'}<span className="faint">{confirmedManual(c, m.xmltvId) ? 'Matched by hand to ' : 'Unconfirmed manual mapping to '}{m.xmltvId}</span></span>
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => store.clearMapping(m.channel)}>Undo match</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {s && s.warnings.length > 0 && (
        <section>
          <h3 className="label">Import notes</h3>
          <ul className="check-list">{s.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </section>
      )}
    </div>
  )
}

/** Search a guide's channels and match one to a playlist channel. Nothing is matched until a result is chosen. */
function MatchPicker({ guide, channel, onDone }: { guide: GuideSource; channel: Channel; onDone: () => void }) {
  const store = useStore()
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const publication = guide.summary?.publication
  const writable = !store.isKidsMode && store.storageNotice !== 'unreadable' && store.storageNotice !== 'newer-version'
  const available = writable && inNativeShell() && guide.status !== 'importing' && guide.status !== 'failed' &&
    validXtreamPublication(publication) && store.canWriteSourceOwner()
  const request = useMemo(() => Symbol('match-index'),
    [guide, channel, store.sourceEditOwner, attempt, available, publication])
  const committed = useRef<symbol | null>(null)
  const [index, setIndex] = useState<{ request: symbol; rows: GuideChannel[] | null; editFailed?: boolean } | null>(null)
  const current = index?.request === request ? index : null
  const list = current?.rows
  useLayoutEffect(() => {
    committed.current = request
    return () => { committed.current = null }
  }, [request, current])
  useEffect(() => {
    setIndex(null)
    if (!available || !publication || committed.current !== request) return
    let live = true
    guideChannels(guide.id, publication).catch(() => null).then(rows => {
      if (!live || committed.current !== request) return
      setIndex({ request, rows: rows && rows.length === guide.summary?.channels ? rows : null })
    })
    return () => { live = false }
  }, [request, available, guide, publication])
  const retire = () => {
    if (committed.current !== request) return false
    committed.current = null
    return true
  }
  const close = () => { if (retire()) onDone() }
  const choose = (id: string) => {
    if (!available || !list || !store.canWriteSourceOwner() || !retire()) return
    try {
      store.setMapping(channel.id, guide.id, id)
    } catch {
      setIndex({ request, rows: null, editFailed: true })
      return
    }
    onDone()
  }
  const q = query.trim().toLowerCase()
  const results = (list ?? []).filter((c) => !q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q)).slice(0, 12)
  return (
    <div className="match-picker">
      <label className="field">
        <span>Search {guide.name} for {channel.name}</span>
        <input className="input" value={query} placeholder="Channel name or id" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') close() }} autoFocus />
      </label>
      {!writable ? <p className="faint" role="status">Source editing is unavailable.</p>
        : guide.status === 'importing' ? <p className="faint" role="status">Updating this guide…</p>
        : !available ? <p className="faint" role="status">{guide.origin === 'file' ? 'Reimport this guide to match channels.' : 'Refresh this guide to match channels.'}</p>
        : list === undefined ? <p className="faint" role="status">Loading the guide’s channels…</p>
        : list === null ? (
          <>
            <p className="faint" role="status">{current?.editFailed ? 'Could not apply this mapping. Check Sources and try again.' : 'Could not read the guide’s channels.'}</p>
            <button type="button" className="text-link" onClick={() => { if (retire()) setAttempt(n => n + 1) }}>Retry</button>
          </>
        ) : list.length === 0 ? <p className="faint" role="status">This guide has no channels.</p>
        : results.length === 0 ? <p className="faint" role="status">No guide channel matches that search.</p> : (
          <ul>
            {results.map((r) => (
              <li key={r.id}>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => choose(r.id)}>
                  {r.name}<span className="faint"> · {r.id}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      <button type="button" className="text-link" onClick={close}>Cancel</button>
    </div>
  )
}

function SourceDetail({ source: s, onRefresh, onRemove }: { source: Source; onRefresh: () => void; onRemove: () => void }) {
  const now = useNow()

  return (
    <div className="source-detail">
      <p><span className="pill pill-pending">Sample demonstration source</span></p>
      <dl className="detail-facts">
        <div><dt>Type</dt><dd>{kindLabel[s.kind]} (Demonstration)</dd></div>
        <div><dt>Address</dt><dd className="source-url-full">{s.url}</dd></div>
        <div><dt>Status</dt><dd>Illustrative only. Kinora does not probe or validate sample streams.</dd></div>
        <div><dt>Channels</dt><dd className="tnum">{s.streams?.total ?? 0} illustrative entries</dd></div>
        <div><dt>Added</dt><dd>{relative(s.addedAt, now)}</dd></div>
      </dl>
      <div className="title-actions">
        <button type="button" className="btn btn-ghost btn-small" onClick={onRefresh}><Icon name="refresh" size={16} />Reset sample</button>
        <button type="button" className="btn btn-ghost btn-small" onClick={onRemove}><Icon name="trash" size={16} />Remove</button>
      </div>

      <section className="sample-source-notice" style={{ marginTop: 16 }}>
        <p className="faint" style={{ fontSize: '0.8125rem', lineHeight: 1.5 }}>
          This is a sample demonstration source for previewing Kinora layout and UI structure.
          In accordance with privacy and security policy, Kinora never probes or fetches external streams automatically.
          Add an authentic playlist or XMLTV guide in the Discovery or Add Source tabs to view genuine source data.
        </p>
      </section>
    </div>
  )
}


/** User-supplied Source Index Discovery: zero hardcoded third-party playlists. */
function Discovery() {
  const [params, setParams] = useSearchParams()
  const media = params.get('media')
  const category = MEDIA_TAXONOMY.some(({ id }) => id === media) ? media : null
  const isDirectory = Boolean(category) || params.get('directory') === '1'
  const origin = params.get('from')
  const podcastReturn = origin === 'podcasts-setup' ? '/podcasts?onboarding=podcasts' : origin === 'podcasts' ? '/podcasts' : null

  function selectDirectory(next: boolean, chosen?: string) {
    setParams((current) => {
      const updated = new URLSearchParams(current)
      updated.delete('podcastSource')
      if (next) updated.set('directory', '1')
      else updated.delete('directory')
      if (next && chosen && chosen !== 'all') updated.set('media', chosen)
      else updated.delete('media')
      return updated
    })
  }

  return (
    <div className="discovery">
      <div className="catalogue-mode-bar" style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
        <button
          type="button"
          className={`btn btn-small ${!isDirectory ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={!isDirectory}
          onClick={() => selectDirectory(false)}
        >
          <Icon name="live" size={16} /> Source Indexes (GitHub / M3U / JSON)
        </button>
        <button
          type="button"
          className={`btn btn-small ${isDirectory ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={isDirectory}
          onClick={() => selectDirectory(true, category ?? undefined)}
        >
          <Icon name="radar" size={16} /> All Media Directory
        </button>
      </div>

      {podcastReturn && <Link className="btn btn-secondary" to={podcastReturn}>Back to Podcasts</Link>}
      {isDirectory ? (
        <SourcesMasterDiscovery
          categorySelection={{ value: category ?? 'all', onChange: (value) => selectDirectory(true, value) }}
          podcastSourceSelection={category === 'podcasts' && params.has('podcastSource') ? {
            id: params.get('podcastSource'),
            onDismiss: () => setParams((current) => {
              const next = new URLSearchParams(current)
              next.delete('podcastSource')
              return next
            }, { replace: true }),
          } : undefined}
        />
      ) : (
        <SourceIndexDiscovery />
      )}
    </div>
  )
}

export type ExtendedSourceKind = SourceKind | 'xtream' | 'stalker' | 'radio' | 'podcast' | 'api' | 'custom'

const typeOptions: { value: ExtendedSourceKind; label: string; icon: IconName }[] = [
  { value: 'm3u', label: 'M3U Playlist', icon: 'live' },
  { value: 'm3u8', label: 'M3U8', icon: 'live' },
  { value: 'url-list', label: 'URL List', icon: 'link' },
  { value: 'xmltv', label: 'XMLTV Guide', icon: 'guide' },
  { value: 'xtream', label: 'Movies & Series', icon: 'film' },
  { value: 'stalker', label: 'Stalker / MAG', icon: 'sources' },
  { value: 'radio', label: 'Radio Stream', icon: 'audio' },
  { value: 'podcast', label: 'Podcast RSS', icon: 'audio' },
  { value: 'api', label: 'Metadata API', icon: 'database' },
  { value: 'custom', label: 'Custom Resource', icon: 'sources' },
]

/** Full-page add flow from the mockup: Discover, Validate, Add. Validate is a real import through Rust. */
export function AddSource() {
  // Every Add Source URL can enter Xtream through its source-type picker.
  // A router occurrence must therefore own the entire form, even when its
  // query initially names Radio/M3U. Local type selection does not navigate.
  const location=useLocation()
  const routeOwner=location.key
  return <AddSourceFlow key={routeOwner}/>
}

function AddSourceFlow() {
  const capturePodcastProfileOwner=useProfileFeedbackOwner()
  const store = useStore()
  const toast = useToast()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const sourceParam = searchParams.get('source')
  const [step, setStep] = useState(1)
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const kindParam = searchParams.get('kind')
  const initialKind: ExtendedSourceKind = sourceParam
    ? (kindParam==='stalker'?'stalker':'xtream')
    : typeOptions.some((o) => o.value === kindParam)
      ? (kindParam as ExtendedSourceKind)
      : 'm3u'
  const [kind, setKind] = useState<ExtendedSourceKind>(initialKind)
  const currentSourceKind=useRef(initialKind)
  const podcastSetupLink = searchParams.get('onboarding') === 'podcasts'
  const podcastManager = `/sources?tab=my-sources${podcastSetupLink ? '&onboarding=podcasts' : ''}`
  const podcastOwner = useRef({ profileId: store.activeProfile.id, active: false, path: store.setupPath, interests: store.setupInterests })
  podcastOwner.current = { profileId: store.activeProfile.id,
    active: isPausedOnboardingHandoff(searchParams, 'podcasts', store.setupStatus, store.setupStep),
    path: store.setupPath, interests: store.setupInterests }

  const isSportsFeed = kind === 'custom' && searchParams.get('sportsFeed') === '1'
  const isNewsFeed = kind === 'custom' && !isSportsFeed && searchParams.get('newsFeed') === '1'
  const isPublisherFeed = isSportsFeed || isNewsFeed
  const publisherName = isSportsFeed ? 'sports' : 'news'
  const [publisherPreview, setPublisherPreview] = useState<{ count: number; profileId: string } | null>(null)
  const sportsValidation = useRef<AbortController | null>(null)
  const linkedEducation = kind === 'custom' && searchParams.get('lesson') === '1'
  const [category, setCategory] = useState(isPublisherFeed ? publisherName : linkedEducation ? 'education' : 'radio')
  const [wantsLesson, setWantsLesson] = useState(linkedEducation)
  const isEducationLesson = kind === 'custom' && !isPublisherFeed && category === 'education' && wantsLesson
  const [lessonValidatedProfile, setLessonValidatedProfile] = useState<string | null>(null)
  const lessonAdding = useRef(false)
  const [subcategory, setSubcategory] = useState('')
  const [provider, setProvider] = useState('')
  const [description, setDescription] = useState('')
  const [notes, setNotes] = useState('')
  const [podcastPreview, setPodcastPreview] = useState<{ profileId: string; feed: PodcastParseResult; ownerCurrent:()=>boolean;profileCurrent:()=>boolean } | null>(null)
  const activeProfile = useRef(store.activeProfile.id)
  // The actual admitted profile epoch changes even if a batched A→B→A
  // transition never renders B. A draft belongs to that exact owner, not
  // merely the currently displayed profile ID.
  const sourceOwner = useRef(store.sourceEditOwner)
  sourceOwner.current = store.sourceEditOwner
  activeProfile.current = store.activeProfile.id
  const previewOwner=useRef<typeof sourceOwner.current|null>(null)
  const customPreviewOwner = useRef<string | null>(null)
  const [customPreview, setCustomPreview] = useState<Omit<MediaResource, 'id'> | null>(null)
  const [errors, setErrors] = useState<{ name?: string; url?: string }>({})
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{ origin: PlaylistSource['origin']; url: string | null; label: string; report: PlaylistReport } | null>(null)
  // Each import attempt gets a token; a result only lands if no newer attempt started since.
  const attempt = useRef(0)
  const reading = useRef(false)
  useEffect(() => () => { attempt.current++; sportsValidation.current?.abort() }, [])
  const sportsScope = useRef({ active: isSportsFeed, profileId: store.activeProfile.id })
  const cancelSportsValidation = () => {
    if (sportsValidation.current) {
      attempt.current++
      sportsValidation.current.abort()
      sportsValidation.current = null
      reading.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    const previous = sportsScope.current
    sportsScope.current = { active: isSportsFeed, profileId: store.activeProfile.id }
    if (!previous.active || (isSportsFeed && previous.profileId === store.activeProfile.id)) return
    cancelSportsValidation()
    setPublisherPreview(null)
    setCustomPreview(null)
    setStep(1)
  }, [isSportsFeed, store.activeProfile.id])
  const fileInput = useRef<HTMLInputElement>(null)
  const isGuide = kind === 'xmltv'
  const nativeSourceImportAvailable = inNativeShell()
  const nativeImportUnavailable = 'Playlist and XMLTV guide imports require the installed Kinora app. This browser preview cannot fetch, read or save these sources.'
  const isPersonalMedia = kind === 'radio' || kind === 'podcast' || kind === 'api' || kind === 'custom'
  // A guide is read under the id it keeps when added, so Rust's parsed copy is reused; if it is never
  // added, Rust forgets it when this page closes.
  const [guideId] = useState(() => `gd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
  const guideAdded = useRef(false)
  const guideImportStarted = useRef(false)
  const guidePreviewPublication = useRef<string|undefined>(undefined)
  const guideReadPending = useRef(false)
  const guideCommitPending=useRef(false)
  const sourcePageActive=useRef(true)
  useEffect(() => {
    sourcePageActive.current=true
    return () => {
      sourcePageActive.current=false
      if (guideImportStarted.current && !guideReadPending.current && !guideAdded.current && !guideCommitPending.current) void removeGuide(guideId,guidePreviewPublication.current).catch(() => undefined)
    }
  }, [guideId])
  const [guidePreview, setGuidePreview] = useState<{
    origin: GuideSource['origin']; url: string | null; label: string; summary: GuideSummary; matches: { matched: number; wanted: number } | null
  } | null>(null)
  const [forPlaylists, setForPlaylists] = useState(() => store.playlists.map((p) => p.id))
  type XtreamSetupOwner={profile:object;sourceId:string;profileCurrent:()=>boolean;sourceCurrent:()=>boolean}
  const [xtreamPreview, setXtreamPreview] = useState<{ server: string; prepared:PreparedXtreamSource; owner:XtreamSetupOwner } | null>(null)
  const xtreamDraftOwner=useRef<XtreamSetupOwner|null>(null)
  const [testingXtream, setTestingXtream] = useState(false)
  const xtreamTestPending=useRef<object|null>(null)
  const xtreamTestRevision=useRef(0)
  const [xtreamTestResult, setXtreamTestResult] = useState<XtreamConnectionReport | null>(null)
  const xtreamId = useRef(sourceParam ?? `xt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
  const xtreamPreparedToken=useRef<string|null>(null)
  const xtreamCommitting=useRef(false)
  const xtreamPageActive = useRef(true)
  // The Store's durable profile generation changes even across A→B→A
  // where React might never render the intermediate profile ID.
  const xtreamProfileOwner=useRef(store.sourceEditOwner)
  xtreamProfileOwner.current=store.sourceEditOwner
  const discardXtreamPreview=()=>{
    const token=xtreamPreparedToken.current
    xtreamPreparedToken.current=null
    if(token&&!xtreamCommitting.current)void cancelPreparedXtreamSource(token).catch(()=>false)
    setXtreamPreview(null)
  }
  const retireXtreamTest=()=>{
    ++xtreamTestRevision.current
    setXtreamTestResult(null)
    setErrors({})
  }
  const isXtream = kind === 'xtream'
  const isStalker = kind === 'stalker'
  const [stalkerMac, setStalkerMac] = useState('00:1A:79:')
  const [vkOpen, setVkOpen] = useState(false)
  const [importBundledEpg, setImportBundledEpg] = useState(false)
  const [stalkerPrepared,setStalkerPrepared]=useState(false)
  const stalkerOperation=useRef<string|null>(null)
  const stalkerReconnect=sourceParam&&kindParam==='stalker'?store.playlists.find(row=>row.id===sourceParam&&row.label==='Stalker Portal'):undefined
  useEffect(()=>{
    if(stalkerReconnect){setName(stalkerReconnect.name);setUrl(stalkerReconnect.url??'')}
  },[stalkerReconnect?.id,stalkerReconnect?.name,stalkerReconnect?.url])
  useEffect(()=>()=>{if(stalkerOperation.current)void cancelSetupFetch(stalkerOperation.current).catch(()=>false)},[])
  const sourceToReconnect = store.xtreamSources.find((source) => source.id === sourceParam)
  useEffect(() => {
    if (sourceToReconnect) setName(sourceToReconnect.name)
  }, [sourceToReconnect?.id])
  const captureXtreamSetupOwner=():XtreamSetupOwner|null=>{
    const profile=xtreamProfileOwner.current,profileCurrent=store.canWriteSourceOwner
    const sourceId=xtreamId.current
    if(currentSourceKind.current!=='xtream'||!xtreamPageActive.current||store.isKidsMode||!profileCurrent()||(sourceParam&&(!sourceToReconnect||sourceParam!==sourceId)))return null
    const sourceCurrent=sourceParam?store.captureXtreamRemovalOwner(sourceId):()=>true
    if(!sourceCurrent||!sourceCurrent()||!profileCurrent()||profile!==xtreamProfileOwner.current||!xtreamPageActive.current)return null
    return {profile,sourceId,profileCurrent,sourceCurrent}
  }
  const xtreamSetupCurrent=(owner:XtreamSetupOwner)=>{
    const exact=()=>currentSourceKind.current==='xtream'&&xtreamPageActive.current&&xtreamProfileOwner.current===owner.profile&&xtreamId.current===owner.sourceId
    return exact()&&owner.profileCurrent()&&owner.sourceCurrent()&&owner.profileCurrent()&&exact()
  }
  const retireXtreamSetup=()=>{
    ++attempt.current
    xtreamDraftOwner.current=null
    retireXtreamTest()
    discardXtreamPreview()
    reading.current=false;setBusy(false);setStep(1)
    setUsername('');setPassword('');setUrl('');setName(sourceToReconnect?.name??'')
    setErrors({url:'The source or active profile changed. Review this provider again.'})
  }
  const changeSourceKind=(next:ExtendedSourceKind)=>{
    const previous=currentSourceKind.current
    if(previous===next)return
    if(previous==='xtream'||next==='xtream'){
      if(reading.current||xtreamTestPending.current||xtreamCommitting.current)return
      // Retire the old occurrence before React commits the new picker state.
      // No radio/playlist field can inherit the provider address or credentials.
      currentSourceKind.current=next
      ++attempt.current
      xtreamDraftOwner.current=null
      retireXtreamTest();discardXtreamPreview()
      setUsername('');setPassword('');setUrl('');setName('')
    }else currentSourceKind.current=next
    setKind(next)
  }
  const editXtreamDraft=(apply:(value:string)=>void,value:string)=>{
    if(currentSourceKind.current!=='xtream'||!xtreamPageActive.current)return
    const draft=xtreamDraftOwner.current??captureXtreamSetupOwner()
    if(!draft||!xtreamSetupCurrent(draft)){retireXtreamSetup();return}
    xtreamDraftOwner.current=draft
    retireXtreamTest();apply(value)
  }
  useLayoutEffect(()=>{
    const draft=xtreamDraftOwner.current
    // The native commit already admitted owns its own transaction and may
    // advance this provider revision itself. Only retire uncommitted drafts.
    if(draft&&!xtreamCommitting.current&&!xtreamSetupCurrent(draft))retireXtreamSetup()
  },[store.sourceEditOwner,sourceToReconnect,sourceParam?store.xtreamSourceRevisions[sourceParam]:undefined])
  useLayoutEffect(() => {
    xtreamPageActive.current = true
    return () => {
      xtreamPageActive.current = false
      ++xtreamTestRevision.current
      // A preview is only an opaque native memory token, never a connected
      // source. Cancelling it cannot disconnect an existing provider.
      const token=xtreamPreparedToken.current
      if(token&&!xtreamCommitting.current)void cancelPreparedXtreamSource(token).catch(()=>false)
    }
  }, [])

  const handleTestXtream = async () => {
    if(currentSourceKind.current!=='xtream'||!xtreamPageActive.current)return
    if (!url.trim() || !username.trim() || !password) {
      setErrors({
        url: !url.trim() ? 'Enter your provider server address.' : undefined,
        name: !username.trim() || !password ? 'Enter the provider username and password.' : undefined,
      })
      return
    }
    if(reading.current||xtreamTestPending.current)return
    const owner=xtreamDraftOwner.current??captureXtreamSetupOwner()
    if(owner&&!xtreamSetupCurrent(owner)){retireXtreamSetup();return}
    if(!owner){
      setErrors({url:'The exact provider is unavailable. Return to Sources and try again.'});return
    }
    xtreamDraftOwner.current=owner
    const request={}
    const revision=++xtreamTestRevision.current
    xtreamTestPending.current=request
    const exact=()=>xtreamPageActive.current&&xtreamTestPending.current===request&&
      xtreamDraftOwner.current===owner&&xtreamTestRevision.current===revision
    const current=()=>exact()&&xtreamSetupCurrent(owner)&&exact()
    setTestingXtream(true)
    setXtreamTestResult(null)
    setErrors({})
    try {
      if(!current())return
      const res = await testXtreamConnection(url.trim(), username, password)
      if(!current())return
      if(!res)return setErrors({url:'Connection testing is unavailable. Use the installed Kinora app and try again.'})
      setXtreamTestResult(res)
      if (!res.success) setErrors({ url: res.message })
    } catch {
      if(current())setErrors({ url: 'Connection test failed. Check the address and login, then try again.' })
    } finally {
      if(xtreamTestPending.current===request){
        xtreamTestPending.current=null
        if(xtreamPageActive.current)setTestingXtream(false)
      }
    }
  }

  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false)
  const isDirty = (url.trim() !== '' || name.trim() !== '' || username.trim() !== '') && !busy

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  const handleBack = () => {
    if (busy) return
    if (isDirty) {
      setShowUnsavedConfirm(true)
    } else {
      navigate(kind === 'podcast' ? podcastManager : '/sources')
    }
  }

  const updatePlaylistUrl = (value: string) => {
    if (value === url) return
    setUrl(value)
    setErrors(current => ({ ...current, url: undefined }))
  }

  const checkUrl = (candidate?: string, onBlur = false) => {
    const value = typeof candidate === 'string' ? candidate : url
    const playlistKind: SourceKind = kind === 'm3u8' || kind === 'url-list' ? kind : 'm3u'
    const checked = isGuide ? checkGuideUrl(value, store.guides.map((g) => g.url)) : checkPlaylistUrl(value, playlistKind, store.playlists.map((s) => s.url))
    // A valid syntax-only blur must not erase the native download refusal.
    // WebKit can deliver focusout after the submit disabled the input and
    // its immediate native response landed. Only an edit or a new explicit
    // scan clears the previous result.
    if ('error' in checked) setErrors(current => ({ ...current, url: checked.error }))
    else if (!onBlur) setErrors(current => ({ ...current, url: undefined }))
    return 'url' in checked ? checked.url : null
  }
  const checkName = () => {
    const n = name.trim()
    const taken = [...store.playlists, ...store.sources, ...store.guides, ...store.xtreamSources.filter((s) => s.id !== sourceParam)].some((s) => s.name.toLowerCase() === n.toLowerCase())
    const error = !n ? 'Give the source a name you will recognise.' : taken ? 'You already have a source with this name.' : undefined
    setErrors({ name: error })
    return !error
  }

  const load = async (next: { origin: PlaylistSource['origin']; url: string | null; label: string; name: string }, read: () => Promise<PlaylistReport | null>) => {
    // Disabled controls stop clicks, but not every way of submitting a form: refuse a second read outright.
    if (!nativeSourceImportAvailable) return setErrors({ url: nativeImportUnavailable })
    const owns=store.canWriteSourceOwner
    if (!owns() || store.isKidsMode) return setErrors({url:'The active profile changed or source editing is unavailable. Review the source again.'})
    if (reading.current) return
    reading.current = true
    const token = ++attempt.current
    setBusy(true)
    setErrors({})
    const owner=sourceOwner.current
    const result = await readForPreview(read)
    reading.current = false
    if (token !== attempt.current || owner!==sourceOwner.current || !owns() || !sourcePageActive.current) { if(sourcePageActive.current&&token===attempt.current)setBusy(false); return } // a newer attempt started; this result is stale
    setBusy(false)
    if ('error' in result) return setErrors({ url: result.error })
    previewOwner.current=owner
    setPreview({ origin: next.origin, url: next.url, label: next.label, report: result.report })
    setGuidePreview(null)
    if (!name.trim()) setName(next.name)
    setStep(2)
  }
  const loadGuide = async (next: { origin: GuideSource['origin']; url: string | null; label: string; name: string }, read: () => Promise<GuideSummary | null>) => {
    if (!nativeSourceImportAvailable) return setErrors({ url: nativeImportUnavailable })
    const owns=store.canWriteSourceOwner
    if (!owns() || store.isKidsMode) return setErrors({url:'The active profile changed or source editing is unavailable. Review the source again.'})
    if (reading.current) return
    reading.current = true
    const token = ++attempt.current
    setBusy(true)
    setErrors({})
    const owner=sourceOwner.current
    const ids = [...new Set(store.channels.flatMap((c) => (c.sourceId && c.tvgId ? [c.tvgId] : [])))]
    guideImportStarted.current=true
    guideReadPending.current=true
    let publication: string | undefined
    const result = await readGuideForPreview(async()=>{
      const summary=await read()
      publication = summary?.publication
      if (publication) guidePreviewPublication.current = publication
      return summary
    }, async () => {
      if (!owns() || owner!==sourceOwner.current || !sourcePageActive.current || token!==attempt.current) return null
      if (ids.length === 0) return { matched: 0, wanted: 0 }
      if (!validXtreamPublication(publication)) return null
      const t = Date.now()
      const answers = await guideProgrammes([{ guide: guideId, ids }], t, t + 60_000, new Map([[guideId, publication]]))
      const answer = answers?.[0]
      if (!answer?.loaded || answers?.length !== 1 || answer.guide !== guideId) return null
      const remaining = new Set(ids)
      let matched = 0
      for (const match of answer.matches) {
        if (!remaining.delete(match.id)) return null
        if (match.channel) matched++
      }
      return remaining.size ? null : { matched, wanted: ids.length }
    }).finally(()=>{
      guideReadPending.current=false
      if(!sourcePageActive.current && !guideAdded.current && !guideCommitPending.current) void removeGuide(guideId,guidePreviewPublication.current).catch(()=>undefined)
    })
    reading.current = false
    if (token !== attempt.current || owner!==sourceOwner.current || !owns() || !sourcePageActive.current) { if(sourcePageActive.current&&token===attempt.current)setBusy(false); return }
    setBusy(false)
    if ('error' in result) return setErrors({ url: result.error })
    previewOwner.current=owner
    setGuidePreview({ origin: next.origin, url: next.url, label: next.label, ...result })
    setPreview(null)
    if (!name.trim()) setName(next.name)
    setStep(2)
  }
  const scanUrl = async () => {
    if (kind === 'podcast') {
      if (reading.current) return
      const token = ++attempt.current
      const profileId = store.activeProfile.id
      reading.current = true
      setBusy(true)
      setErrors({})
      try {
        const canonical=canonicalPodcastAddress(url)
        if(!canonical)throw new Error('Use an HTTP or HTTPS podcast feed address.')
        const profileCurrent=capturePodcastProfileOwner()
        const ownerCurrent=captureUnsavedPodcastSource(profileId,canonical)
        if(!profileCurrent()||!ownerCurrent())throw new Error('This podcast source is already saved or unavailable.')
        const feed = await fetchPodcastFeed(canonical)
        if (token !== attempt.current || profileId !== activeProfile.current) return
        if(!profileCurrent()||!ownerCurrent()||feed.podcast.feedUrl!==canonical)throw new Error('Podcast source changed during preview. Try again.')
        if (feed.episodes.length === 0) throw new Error('No playable audio episodes were found in this feed.')
        setPodcastPreview({ feed, profileId, ownerCurrent, profileCurrent })
        setStep(2)
      } catch (error) {
        if (token === attempt.current && profileId === activeProfile.current) {
          setErrors({ url: error instanceof Error ? error.message : 'Could not read the podcast feed.' })
        }
      } finally {
        reading.current = false
        if (token === attempt.current) setBusy(false)
      }
      return
    }
    if (isPublisherFeed) {
      if (reading.current) return
      const address = newsUrl(url)
      if (!address) return setErrors({ url: 'Use a public RSS or Atom HTTP(S) address without credentials.' })
      if (store.isKidsMode) return setErrors({ url: isSportsFeed
        ? 'Sports feeds are not available on children’s profiles.' : 'News feeds are not available on children’s profiles.' })
      if (isSportsFeed && !inNativeShell()) return setErrors({ url: 'Connecting sports feeds requires the native Kinora app.' })
      const alreadyConnected = store.mediaLibrary.mySources.some(({ resource }) =>
        isPublisherFeedResource(resource) && newsUrl(resource.url) === address)
      if (alreadyConnected) return setErrors({ url: 'This publisher feed already exists in this profile. Manage or re-enable the same source in My Sources.' })
      const profileId = store.activeProfile.id
      const token = ++attempt.current
      const controller = isSportsFeed ? new AbortController() : null
      sportsValidation.current = controller
      reading.current = true
      setBusy(true)
      setErrors({})
      try {
        const feed = await loadNewsFeed(address, controller?.signal)
        if (token !== attempt.current || profileId !== activeProfile.current) return
        if (!feed.articles.length) {
          setErrors({ url: 'This feed did not contain readable article links.' })
          return
        }
        // A feed can echo private URL parameters in its title. Sports review uses just the host
        // automatically; a display name can still be supplied by the person adding it.
        const previewIdentity = isSportsFeed ? publisherFeedHostname(address) : feed.title
        const label = name.trim() || previewIdentity.slice(0, 48)
        const today = new Date().toISOString().slice(0, 10)
        setName(label)
        customPreviewOwner.current = profileId
        setCustomPreview({
          name: label, description: description.trim() || 'Public publisher headlines and feed summaries',
          category: publisherName, subcategory: isSportsFeed ? 'sports-news' : 'General', resourceType: 'rss',
          url: address, discoveryUrl: address, provider: provider.trim() || previewIdentity,
          dateDiscovered: today, lastVerified: today, verificationStatus: 'verified',
          provides: 'Headlines and summaries. Full articles stay on the publisher site.',
          supportedByKinora: true, tags: [isSportsFeed ? SPORTS_PUBLISHER_FEED : 'news-feed', publisherName, 'personal'],
        })
        setPublisherPreview({ count: feed.articles.length, profileId })
        setStep(2)
      } catch (error) {
        if (token === attempt.current && profileId === activeProfile.current) {
          setErrors({ url: isSportsFeed
            ? 'Could not read a public RSS or Atom sports feed. Check the address and try again.'
            : error instanceof Error ? error.message : 'Could not read this news feed.' })
        }
      } finally {
        if (token === attempt.current) {
          sportsValidation.current = null
          reading.current = false
          setBusy(false)
        }
      }
      return
    }
    if (isEducationLesson) {
      if (reading.current) return
      if (store.isKidsMode) return setErrors({ url: 'A grown-up profile is needed to add a lesson video.' })
      const address = educationLessonUrl(url)
      const label = name.trim()
      if (!address) return setErrors({ url: 'Use an HTTP or HTTPS HLS playlist address without credentials or a fragment.' })
      if (!label) return setErrors({ name: 'Give the lesson a name you will recognise.' })
      if (store.mediaLibrary.mySources.some(({ resource }) => resource.tags.includes(EDUCATION_LESSON_TAG) && educationLessonUrl(resource.playbackUrl ?? '') === address)) {
        return setErrors({ url: 'This lesson address is already saved. Manage or re-enable it in My Sources.' })
      }
      const profileId = store.activeProfile.id
      const token = ++attempt.current
      reading.current = true
      setBusy(true)
      setErrors({})
      try {
        const connection = await testSourceConnection(address)
        if (token !== attempt.current || profileId !== activeProfile.current) return
        if (!connection) throw new Error('Use the Kinora desktop app to check a lesson playlist.')
        if (!connection.ok || connection.detectedFormat !== 'hls') {
          throw new Error('Kinora did not detect a reachable HLS playlist. Check the address or save it as a web bookmark.')
        }
        const today = new Date().toISOString().slice(0, 10)
        setLessonValidatedProfile(profileId)
        customPreviewOwner.current = profileId
        setCustomPreview({
          name: label, description: description.trim(), category: 'education',
          subcategory: subcategory.trim() || 'Other lessons', resourceType: 'stream',
          url: address, playbackUrl: address, playbackType: 'hls', discoveryUrl: address,
          provider: provider.trim(), dateDiscovered: today, lastVerified: today,
          verificationStatus: 'verified', provides: 'User-added HLS lesson video',
          supportedByKinora: true, tags: [EDUCATION_LESSON_TAG, 'education', 'personal'],
        })
        setStep(2)
      } catch (error) {
        if (token === attempt.current && profileId === activeProfile.current) {
          setErrors({ url: error instanceof Error ? error.message : 'Could not check this HLS playlist.' })
        }
      } finally {
        reading.current = false
        if (token === attempt.current) setBusy(false)
      }
      return
    }
    if (isPersonalMedia) {
      const trimmedUrl = url.trim()
      const trimmedName = name.trim()
      if (!trimmedUrl) {
        setErrors({ url: 'Enter a valid web or stream address.' })
        return
      }
      if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
        setErrors({ url: 'Address must begin with http:// or https://' })
        return
      }
      if (!trimmedName) {
        setErrors({ name: 'Give the source a name you will recognise.' })
        return
      }
      setErrors({})
      const targetCat = kind === 'radio' ? 'radio' : kind === 'api' ? 'metadata' : (category || 'other')
      const resType = kind === 'radio' ? 'stream' : kind === 'api' ? 'api' : 'web'
      const isAudio = kind === 'radio'
      const previewRes: Omit<MediaResource, 'id'> = {
        name: trimmedName,
        description: description.trim() || `${trimmedName} (${kind.toUpperCase()}) added to personal sources.`,
        resourceType: resType,
        category: targetCat,
        subcategory: subcategory.trim() || (kind === 'radio' ? 'Live Stream' : 'General'),
        url: trimmedUrl,
        provider: provider.trim() || 'Personal Source',
        discoveryUrl: trimmedUrl,
        dateDiscovered: new Date().toISOString().slice(0, 10),
        lastVerified: '',
        verificationStatus: 'discovered',
        provides: kind === 'radio' ? 'Live audio stream' : kind === 'api' ? 'Metadata endpoint' : 'Web media resource',
        supportedByKinora: true,
        playbackUrl: isAudio ? trimmedUrl : undefined,
        playbackType: isAudio ? 'audio' : 'web',
        tags: [kind, targetCat, 'personal'].filter(Boolean),
      }
      customPreviewOwner.current = activeProfile.current
      setCustomPreview(previewRes)
      setStep(2)
      return
    }
    if (isStalker) {
      if(!nativeSourceImportAvailable||store.isKidsMode)return setErrors({url:'Adding a Stalker portal requires the installed app and a grown-up profile.'})
      if(sourceParam&&!stalkerReconnect)return setErrors({url:'The selected saved Stalker source is not available. Return to Sources.'})
      if (!url.trim() || !isValidMacAddress(stalkerMac)) {
        setErrors({url:!url.trim()?'Enter your Stalker portal server address.':undefined,name:!isValidMacAddress(stalkerMac)?'Enter a valid registered device MAC address.':undefined})
        return
      }
      // No native preview has yet been fetched or saved. The final explicit
      // Add/Connect action checks all pages and commits the source once.
      setErrors({})
      if(!name.trim())setName(stalkerReconnect?.name??'My Stalker portal')
      setStalkerPrepared(true)
      setStep(2)
      return
    }
    if (isXtream) {
      if(currentSourceKind.current!=='xtream'||!xtreamPageActive.current||xtreamTestPending.current)return
      if (!url.trim() || !username.trim() || !password) {
        setErrors({ url: !url.trim() ? 'Enter your provider server address.' : undefined, name: !username.trim() || !password ? 'Enter the provider username and password.' : undefined })
        return
      }
      if (reading.current) return
      reading.current = true
      const token = ++attempt.current
      setBusy(true)
      setErrors({})
      const owner=xtreamDraftOwner.current??captureXtreamSetupOwner()
      if(owner&&!xtreamSetupCurrent(owner)){retireXtreamSetup();return}
      if(!owner||!nativeSourceImportAvailable){
        reading.current=false;setBusy(false);setErrors({url:'The exact provider is unavailable. Return to Sources and try again.'});return
      }
      discardXtreamPreview()
      xtreamDraftOwner.current=owner
      const current=()=>xtreamPageActive.current&&token===attempt.current&&xtreamDraftOwner.current===owner&&xtreamSetupCurrent(owner)&&token===attempt.current
      const server=url.trim()
      if(!current()){retireXtreamSetup();return}
      void prepareXtreamSource(owner.sourceId,Boolean(sourceToReconnect),server,username,password).then(async prepared=>{
        if(!current()){
          if(prepared)await cancelPreparedXtreamSource(prepared.token).catch(()=>false)
          if(xtreamPageActive.current&&token===attempt.current&&xtreamDraftOwner.current===owner)retireXtreamSetup()
          return
        }
        setUsername('')
        setPassword('')
        reading.current=false
        setBusy(false)
        if(!prepared)return setErrors({url:'Kinora could not validate this provider. Check the address and login, then try again.'})
        xtreamPreparedToken.current=prepared.token
        setXtreamPreview({server,prepared,owner})
        if(!name.trim())setName(sourceToReconnect?.name??'My provider')
        setStep(2)
      }).catch(()=>{
        if(!current()){
          if(xtreamPageActive.current&&token===attempt.current&&xtreamDraftOwner.current===owner)retireXtreamSetup()
          return
        }
        setUsername('')
        setPassword('')
        reading.current=false
        setBusy(false)
        setErrors({url:'Kinora could not validate this provider. Check your connection and login, then try again.'})
      })
      return
    }
    if (!nativeSourceImportAvailable) return setErrors({ url: nativeImportUnavailable })
    const href = checkUrl()
    if (!href) return
    if (isGuide) void loadGuide({ origin: 'url', url: href, label: addressLabel(href), name: defaultName('url', href) }, () => fetchGuide(guideId, href))
    else void load({ origin: 'url', url: href, label: addressLabel(href), name: defaultName('url', href) }, () => fetchPlaylist(href))
  }
  const scanFile = (file: File) => isGuide
    ? void loadGuide({ origin: 'file', url: null, label: fileLabel(file.name), name: guideFileName(file.name) }, () => readGuideFile(guideId, file))
    : void load({ origin: 'file', url: null, label: fileLabel(file.name), name: defaultName('file', file.name) }, () => readPlaylistFile(file))

  const addPodcast = async () => {
    if (reading.current || !podcastPreview) return
    const { profileId, feed, ownerCurrent, profileCurrent } = podcastPreview
    const token = ++attempt.current
    if (profileId !== activeProfile.current||!profileCurrent()) {
      setPodcastPreview(null)
      setStep(1)
      setErrors({ url: 'The active profile changed. Review the feed again before adding it.' })
      return
    }
    reading.current = true
    setBusy(true)
    setErrors({})
    try {
      let committed:object|undefined
      const viewCurrent=()=>sourcePageActive.current&&token===attempt.current&&profileId===activeProfile.current&&profileCurrent()
      if (!await savePodcastSubscription(feed.podcast, feed.episodes, profileId,()=>viewCurrent()&&ownerCurrent(),epoch=>{committed=epoch},viewCurrent)) {
        throw new Error('The source could not be saved. Existing subscriptions were not replaced.')
      }
      if (token !== attempt.current || profileId !== activeProfile.current) return
      if(!viewCurrent()||!captureSavedPodcastResult(profileId,feed.podcast,feed.episodes,undefined,committed))throw new Error('The saved podcast source could not be confirmed.')
      const owner = podcastOwner.current
      if (owner.active && owner.profileId === profileId) {
        store.saveSetupStep(nextOnboardingWorkflowStep(owner.path, owner.interests, 'podcasts'), { completed: 'podcasts' })
      }
      toast(`Added ${feed.podcast.title}: ${feed.episodes.length} episodes indexed.`)
      navigate(podcastManager)
    } catch (error) {
      if (token === attempt.current && profileId === activeProfile.current) {
        setErrors({ url: error instanceof Error ? error.message : 'Could not save the podcast source.' })
      }
    } finally {
      reading.current = false
      if (token === attempt.current) setBusy(false)
    }
  }

  const add = () => {
    if (customPreview) {
      if (customPreviewOwner.current !== activeProfile.current) {
        setCustomPreview(null)
        setPublisherPreview(null)
        setLessonValidatedProfile(null)
        setNotes('')
        setErrors({ url: 'The active profile changed. Review this source again before adding it.' })
        setStep(1)
        return
      }
      const isValidatedNews = customPreview.tags.includes('news-feed')
      const isValidatedSports = isSportsPublisherFeed(customPreview)
      const isValidatedLesson = customPreview.tags.includes(EDUCATION_LESSON_TAG)
      if (isValidatedLesson && (lessonValidatedProfile !== activeProfile.current || store.isKidsMode)) {
        setCustomPreview(null)
        setLessonValidatedProfile(null)
        setErrors({ url: 'The active profile changed. Check the lesson playlist again.' })
        setStep(1)
        return
      }
      if ((isValidatedNews || isValidatedSports) && (publisherPreview?.profileId !== activeProfile.current ||
          store.isKidsMode || (isValidatedSports && !isSportsFeed))) {
        setPublisherPreview(null)
        setCustomPreview(null)
        setErrors({ url: `The active profile changed. Validate the ${isValidatedSports ? 'sports' : 'news'} feed again.` })
        setStep(1)
        return
      }
      if (isValidatedNews || isValidatedSports) {
        const result = store.mediaLibrary.savePublisherFeed(customPreview, notes.trim() || undefined)
        if (result !== 'saved') {
          setErrors({ url: result === 'exists' ? 'This publisher feed already exists in this profile.'
            : 'Could not save this publisher feed. Check storage and try again.' })
          return
        }
        toast(`Added ${name.trim()} to your ${isValidatedSports?'sports':'news'} feeds.`)
        navigate(isValidatedSports?'/sports':'/news')
        return
      }
      if (isValidatedLesson && lessonAdding.current) return
      if (isValidatedLesson) lessonAdding.current = true
      const savedId = store.mediaLibrary.addCustomResource(customPreview, notes.trim() || undefined)
      if (savedId === null) {
        if (isValidatedLesson) lessonAdding.current = false
        setErrors({ url: 'Could not save this personal source. Your draft is still here; try again.' })
        return
      }
      toast(`Added ${name.trim()} to your personal sources.`)
      navigate(isValidatedLesson ? '/education' : isValidatedNews ? '/news' : '/sources?tab=my-sources')
      return
    }
    if (isStalker && stalkerPrepared) {
      if(busy||!checkName()||!nativeSourceImportAvailable||store.isKidsMode)return
      if(sourceParam&&!stalkerReconnect){setErrors({url:'The saved source changed. Return to Sources.'});return}
      if(!isValidMacAddress(stalkerMac)){setErrors({url:'Enter the exact registered MAC address.'});setStep(1);return}
      const operationId=`stalker-setup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`
      const token=++attempt.current
      stalkerOperation.current=operationId
      setBusy(true);setErrors({})
      void (stalkerReconnect
        ? store.reconnectStalkerSource(stalkerReconnect.id,stalkerMac,operationId)
        : store.addStalkerSource({portalUrl:url.trim(),mac:stalkerMac,name:name.trim()},operationId)).then(receipt=>{
          if(token!==attempt.current)return
          setStalkerMac('')
          toast(`${stalkerReconnect?'Reconnected':'Added'} ${receipt.source.name}: ${receipt.catalogue.channels.length} channels and ${receipt.catalogue.vod.length} on-demand titles.`)
          navigate('/sources')
        },error=>{if(token===attempt.current)setErrors({url:error instanceof Error?error.message:'Stalker source could not be saved.'})})
        .finally(()=>{if(stalkerOperation.current===operationId)stalkerOperation.current=null;if(token===attempt.current)setBusy(false)})
      return
    }
    if(xtreamPreview){
      if(reading.current)return
      if(xtreamDraftOwner.current!==xtreamPreview.owner||xtreamPreparedToken.current!==xtreamPreview.prepared.token||!xtreamSetupCurrent(xtreamPreview.owner)){
        retireXtreamSetup();return
      }
      if(!checkName())return
      const prepared=xtreamPreview.prepared
      const token=++attempt.current
      const owner=xtreamPreview.owner
      const exact=()=>xtreamPageActive.current&&token===attempt.current&&xtreamDraftOwner.current===owner&&xtreamProfileOwner.current===owner.profile
      const current=(phase:'admit'|'feedback'='feedback')=>exact()&&owner.profileCurrent()&&(phase==='feedback'||owner.sourceCurrent())&&owner.profileCurrent()&&exact()
      reading.current=true;xtreamCommitting.current=true;setBusy(true);setErrors({})
      void store.commitXtreamSource(prepared.sourceId,prepared.token,name.trim(),current).then(receipt=>{
        xtreamPreparedToken.current=null
        if(current()&&receipt.ownerCurrent){
          toast(`${sourceToReconnect?'Reconnected':'Added'} ${receipt.source.name}: ${xtreamLiveRoleCount(receipt.catalogue.liveStreams??[])}, ${receipt.source.movies} movies and ${receipt.source.series} series.`)
          navigate('/sources')
        }
      }).catch(error=>{
        if(current()){
          const refused=Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='cancelled')
          setXtreamPreview(null);setStep(1)
          setErrors({url:refused&&sourceToReconnect
            ? 'No changes were saved by this reconnect. Enter your login again to retry.'
            : 'The provider could not be saved. Review the source and try again.'})
        }
      }).finally(()=>{
        xtreamCommitting.current=false
        reading.current=false
        // If the store refused before native admission, retire the draft.
        // Already-consumed tokens have no operation on the saved account.
        void cancelPreparedXtreamSource(prepared.token).catch(()=>false)
        xtreamPreparedToken.current=null
        if(xtreamPageActive.current&&token===attempt.current){
          setBusy(false)
          if(!current())retireXtreamSetup()
        }
      })
      return
    }
    if ((!guidePreview && !preview) || reading.current || !checkName()) return
    const owns=store.canWriteSourceOwner
    if (previewOwner.current!==sourceOwner.current || !owns() || !nativeSourceImportAvailable || store.isKidsMode) {
      setPreview(null)
      setGuidePreview(null)
      setStep(1)
      setErrors({url:'The active profile changed or source editing is unavailable. Review the source again.'})
      return
    }
    const owner=sourceOwner.current
    const token=++attempt.current
    const current=()=>sourcePageActive.current&&sourceOwner.current===owner&&token===attempt.current&&owns()
    const finishSaving=()=>{
      reading.current=false
      if(sourcePageActive.current&&token===attempt.current){
        setBusy(false)
        if(sourceOwner.current!==owner || !owns()){
          setPreview(null)
          setGuidePreview(null)
          setStep(1)
          setErrors({url:'The active profile changed. Review the source again.'})
        }
      }
    }
    reading.current=true
    setBusy(true)
    setErrors({})
    const fail=(uncertain:boolean)=>{
      if(current())setErrors({url:uncertain?'The save could not be verified. Restart Kinora to reload your saved sources before retrying.':'Your source could not be saved. Your draft is still here; try again.'})
    }
    if(guidePreview){
      guideCommitPending.current=true
      void store.addCheckedGuide(guideId,{name:name.trim(),origin:guidePreview.origin,url:guidePreview.url,label:guidePreview.label,playlists:forPlaylists},guidePreview.summary,current).then(receipt=>{
        // Uncertain means the persisted config may own the cache. Leave
        // it alone until startup can reconcile; never delete on unmount.
        if(receipt.status!=='failed')guideAdded.current=true
        if(receipt.status!=='saved'){
          if(receipt.status==='failed'&&receipt.reason==='guide-preview-stale'&&current()){
            setGuidePreview(null);setStep(1);setErrors({url:'This guide preview is no longer current. Read the guide again.'})
          }else fail(receipt.status==='uncertain')
          return
        }
        if(current()){
          toast(`Added ${name.trim()}: ${guidePreview.summary.programmes} programmes.`)
          navigate('/sources')
        }
      }).finally(()=>{
        guideCommitPending.current=false
        if(guideImportStarted.current&&!sourcePageActive.current&&!guideAdded.current)void removeGuide(guideId,guidePreviewPublication.current).catch(()=>undefined)
        finishSaving()
      })
      return
    }
    if(!preview)return
    const count = playlistEntryCount(preview.report.channels)
    const bundledUrl=importBundledEpg?preview.report.epgUrls?.[0]:undefined
    void (async()=>{
      try{
        const receipt=await store.addCheckedPlaylist({name:name.trim(),origin:preview.origin,url:preview.url,label:preview.label},preview.report,current)
        if(receipt.status!=='saved'){fail(receipt.status==='uncertain');return}
        if(!current())return
        toast(`Added ${name.trim()}: ${count}. Streams have not been playback-tested.`)
        if(bundledUrl){
          const bundledGuideId=`gd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`
          const guideName=`${name.trim()} Guide`
          let preserveCache=false
          let publication:string|undefined
          try{
            const summary=await fetchGuide(bundledGuideId,bundledUrl)
            publication=summary?.publication
            if(!current())return
            if(!summary)throw new Error('Missing bundled guide summary.')
            const result=await store.addCheckedGuide(bundledGuideId,{name:guideName,origin:'url',url:bundledUrl,label:addressLabel(bundledUrl),playlists:[receipt.id]},summary,current)
            preserveCache=result.status!=='failed'
            if(current()){
              if(result.status==='saved')toast(`Imported bundled TV guide "${guideName}" (${summary.programmes} programmes).`)
              else if(result.status==='uncertain')toast('Saved playlist, but Kinora could not verify whether its bundled XMLTV guide was saved. Restart Kinora before retrying.')
              else toast(result.reason==='guide-preview-stale'
                ?'Saved playlist, but its bundled XMLTV guide preview expired. Read the guide again before importing it.'
                :'Saved playlist, but the bundled XMLTV guide could not be saved.')
            }
          }catch{
            if(current())toast('Saved playlist, but the bundled XMLTV guide could not be fetched.')
          }finally{
            if(!preserveCache)void removeGuide(bundledGuideId,publication).catch(()=>undefined)
          }
        }
        if(current())navigate('/sources')
      }finally{
        finishSaving()
      }
    })()
  }

  const report = preview?.report
  const groups = useMemo(() => report ? channelGroups(toChannels('preview', report.channels)) : [], [report])
  const steps = ['Discover', 'Validate', 'Add']
  const savedSourceUnavailable = store.storageNotice === 'unreadable' || store.storageNotice === 'newer-version'
  if (savedSourceUnavailable && !isPersonalMedia) return (
    <>
      <PageHeader title="Saved sources unavailable" tabs={<Link className="text-link" to="/sources"><Icon name="back" size={16} />Back to Sources</Link>} />
      <div className="page add-source"><StateBlock icon="sources" title="Source configuration unavailable" action={<Link to="/sources/add?kind=podcast" className="btn btn-secondary" onClick={()=>changeSourceKind('podcast')}>Add an independent feed</Link>}>
        {store.storageNotice === 'newer-version'
          ? <>{STORAGE_NOTICES['newer-version']} Open this library in the newer Kinora version that wrote it, or another compatible version, before editing.</>
          : <>{STORAGE_NOTICES.unreadable} Restart Kinora to try reading the saved sources again before editing.</>}
      </StateBlock></div>
    </>
  )
  return (
    <>
      <PageHeader title={isSportsFeed ? "Connect Sports Feed" : isNewsFeed ? "Connect News Feed" : "Add Source"} tabs={<button type="button" className="text-link" onClick={handleBack}><Icon name="back" size={16} />Back to Sources</button>} />
      <div className="page add-source">
        <ol className="steps" aria-label="Progress">
          {steps.map((label, i) => (
            <li key={label} aria-current={step === i + 1 ? 'step' : undefined} className={step > i + 1 ? 'done' : ''}>
              <span className="step-no">{step > i + 1 ? <Icon name="check" size={14} /> : i + 1}</span>{label}
            </li>
          ))}
        </ol>

        {step === 1 && !sourceToReconnect && !store.isKidsMode && !isPublisherFeed && (
          <nav className="add-source-alternatives" aria-label="Other ways to add a source">
            <Link to={LOCAL_FOLDER_SOURCES} className="text-link">Connect a local media folder in Sources</Link>
            <Link to="/sources?section=opds" className="text-link">Connect an OPDS book catalogue in Sources</Link>
          </nav>
        )}

        {step === 1 && isXtream && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); scanUrl() }} aria-busy={busy}>
            {!sourceToReconnect && (
              <div className="field" data-tour="source-type">
                <span>Source Type</span>
                <fieldset disabled={busy||testingXtream} className="add-source-fields">
                  <Segmented label="Source type" value={kind} onChange={changeSourceKind} options={typeOptions} className="type-picker" />
                </fieldset>
              </div>
            )}
            <label className="field">
              <span>Provider server address</span>
              <input className="input input-lg" type="url" inputMode="url" autoComplete="url" value={url} onChange={(e) => editXtreamDraft(setUrl,e.target.value)} placeholder="https://provider.example:8080" aria-invalid={errors.url ? true : undefined} disabled={busy} autoFocus />
              {errors.url ? <span className="field-error" role="alert">{errors.url}</span> : <span className="field-hint">Enter the server address from your IPTV provider.</span>}
            </label>
            <label className="field">
              <span>Username</span>
              <input className="input" type="text" autoComplete="username" value={username} onChange={(e) => editXtreamDraft(setUsername,e.target.value)} disabled={busy} />
            </label>
            <label className="field">
              <span>Password</span>
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => editXtreamDraft(setPassword,e.target.value)} disabled={busy} />
              {errors.name && <span className="field-error" role="alert">{errors.name}</span>}
            </label>

            {xtreamTestResult && (
              <div className={`validate-box ${xtreamTestResult.success ? '' : 'is-error'}`} style={{ marginTop: 8, marginBottom: 8 }}>
                <p className={`validate-status ${xtreamTestResult.success ? 'is-ok' : 'is-error'}`}>
                  <Icon name={xtreamTestResult.success ? 'check' : 'warning'} size={18} />
                  {xtreamTestResult.message}
                </p>
                {xtreamTestResult.success && xtreamTestResult.capabilities && (
                  <ul className="check-list">
                    <li><Icon name="check" size={16} />Live services: {xtreamTestResult.capabilities.liveCount} entries across {xtreamTestResult.capabilities.liveCategoriesCount} categories</li>
                    <li><Icon name="check" size={16} />Movies / VOD: {xtreamTestResult.capabilities.vodCount} titles across {xtreamTestResult.capabilities.vodCategoriesCount} categories</li>
                    <li><Icon name="check" size={16} />Series: {xtreamTestResult.capabilities.seriesCount} series across {xtreamTestResult.capabilities.seriesCategoriesCount} categories</li>
                    <li><Icon name={xtreamTestResult.capabilities.hasEpg ? 'check' : 'info'} size={16} />EPG Guide: {xtreamTestResult.capabilities.hasEpg ? 'Available' : 'None detected'}</li>
                    <li><Icon name={xtreamTestResult.capabilities.hasCatchup ? 'check' : 'info'} size={16} />Catch-up TV: {xtreamTestResult.capabilities.hasCatchup ? 'Supported' : 'Not supported'}</li>
                    {xtreamTestResult.userInfo?.status && <li><Icon name="info" size={16} />Account Status: {xtreamTestResult.userInfo.status}{xtreamTestResult.userInfo.expDate ? ` (Expires: ${xtreamTestResult.userInfo.expDate})` : ''}</li>}
                  </ul>
                )}
              </div>
            )}

            <div className="provider-add-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy || testingXtream}
                onClick={handleTestXtream}
              >
                <Icon name="activity" size={16} />
                {testingXtream ? 'Testing connection…' : 'Test Connection'}
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={busy || testingXtream}
              >
                {busy ? 'Connecting and importing…' : sourceToReconnect ? 'Reconnect & Refresh' : 'Connect & Import Provider Services'}
              </button>
            </div>
            <p className="faint add-note">A single provider connection provides access to Live TV channels, categories, VOD movies, series, and EPG guide data as ONE managed source. Testing does not save credentials. Saved credentials are encrypted by the native app; no plaintext credentials are stored in the renderer.</p>
          </form>
        )}

        {step === 1 && isPersonalMedia && (
          <form className="add-form" aria-busy={busy} onSubmit={(e) => { e.preventDefault(); void scanUrl() }}>
            <fieldset disabled={busy} className="add-source-fields">
            <div className="field" data-tour="source-type">
              <span>Source Type</span>
              <Segmented label="Source type" value={kind} onChange={changeSourceKind} options={savedSourceUnavailable ? typeOptions.filter(option=>['radio','podcast','api','custom'].includes(option.value)) : typeOptions} className="type-picker" />
            </div>

            {kind !== 'podcast' && <label className="field">
              <span>{kind === 'radio' ? 'Station Name' : kind === 'api' ? 'API / Service Name' : 'Resource Name'}</span>
              <input
                className="input input-lg"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={kind === 'radio' ? 'e.g. BBC Radio 6 Music' : kind === 'api' ? 'e.g. TMDb API' : 'e.g. NASA Open Media'}
                aria-invalid={errors.name ? true : undefined}
                autoFocus
              />
              {errors.name && <span className="field-error" role="alert">{errors.name}</span>}
            </label>}

            <label className="field">
              <span>{kind === 'radio' ? 'Audio Stream URL' : kind === 'podcast' || isPublisherFeed ? 'RSS Feed URL' : kind === 'api' ? 'API Endpoint URL' : 'Resource URL'}</span>
              <input
                className="input"
                type="text"
                inputMode="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={kind === 'radio' ? 'https://stream.example.com/live.mp3' : kind === 'podcast' ? 'https://feeds.example.com/feed.xml' : 'https://api.example.com'}
                aria-invalid={errors.url ? true : undefined}
              />
              {errors.url ? <span className="field-error" role="alert">{errors.url}</span> : <span className="field-hint">Must begin with http:// or https://. Sources are kept locally.</span>}
            </label>

            {!isPublisherFeed && (kind === 'custom' || kind === 'api') && (
              <label className="field">
                <span>Category</span>
                <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
                  {MEDIA_TAXONOMY.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
            )}

            {kind === 'custom' && category === 'education' && !isPublisherFeed && (
              <label className="field">
                <span>Use this source as</span>
                <select className="input" value={wantsLesson ? 'lesson' : 'bookmark'} onChange={(e) => setWantsLesson(e.target.value === 'lesson')}>
                  <option value="bookmark">Web bookmark</option>
                  <option value="lesson">Playable lesson video (HLS)</option>
                </select>
                <span className="field-hint">Add only a video you have permission to play. Kinora checks the HLS address before adding it.</span>
              </label>
            )}

            {kind !== 'podcast' && <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label className="field">
                <span>Provider / Network</span>
                <input
                  className="input"
                  type="text"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  placeholder="e.g. Public broadcaster, Creator, Archive"
                />
              </label>
              <label className="field">
                <span>Subcategory / Topic</span>
                <input
                  className="input"
                  type="text"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  placeholder={kind === 'radio' ? 'e.g. Indie Rock · 128 kbps' : 'e.g. Documentary, News, Space'}
                />
              </label>
            </div>

            <label className="field">
              <span>Description</span>
              <input
                className="input"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief summary of content and coverage"
              />
            </label>

            </>}
            <button type="submit" className="btn btn-primary btn-block">
              {busy ? (isEducationLesson ? 'Checking HLS playlist…' : 'Reading feed…') : 'Validate & Review'}
            </button>
            <p className="faint add-note">
              {kind === 'podcast'
                ? 'Kinora reads the feed and indexes actual audio episodes. Review the results before saving to this profile.'
                : isSportsFeed ? 'Read and review this public feed before saving it to this profile. It will not play or embed sports media.'
                : kind === 'api' ? 'This saves an API resource link. It does not enable a metadata adapter.'
                : `Personal sources are saved into your device library (${store.mediaLibrary.mySources.length} saved).`}
              {kind === 'api' && <> <Link to="/sources?section=metadata">Manage connected metadata providers</Link></>}
            </p>
            </fieldset>
            {isSportsFeed && busy && <button type="button" className="btn btn-secondary" onClick={cancelSportsValidation}>Cancel feed validation</button>}
          </form>
        )}

        {step === 1 && isStalker && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); scanUrl() }} aria-busy={busy}>
            {!sourceParam&&<div className="field" data-tour="source-type">
              <span>Source Type</span>
              <Segmented label="Source type" value={kind} onChange={changeSourceKind} options={typeOptions} className="type-picker" />
            </div>}
            <label className="field">
              <span>Stalker portal address</span>
              <input
                className="input input-lg"
                type="url"
                inputMode="url"
                autoComplete="url"
                value={url}
                onChange={(e) => { setUrl(e.target.value); setErrors({}) }}
                placeholder="http://portal.example.com/c/ or /server/load.php"
                aria-invalid={errors.url ? true : undefined}
                disabled={busy||Boolean(sourceParam)}
                autoFocus
              />
              {errors.url ? <span className="field-error" role="alert">{errors.url}</span> : <span className="field-hint">Enter the Ministra or Stalker portal URL provided by your service.</span>}
            </label>
            <label className="field">
              <span>Device MAC address</span>
              <input
                className="input"
                type="text"
                value={stalkerMac}
                onChange={(e) => { setStalkerMac(formatMacInput(e.target.value)); setErrors({}) }}
                placeholder="00:1A:79:XX:XX:XX"
                maxLength={17}
                disabled={busy}
              />
              <span className="field-hint">Hardware MAC identifier registered with your portal subscription.</span>
            </label>
            <div className="add-actions">
              <button type="submit" className="btn btn-primary btn-block" disabled={busy || !url.trim() || !isValidMacAddress(stalkerMac)}>
                Continue
              </button>
            </div>
          </form>
        )}

        {step === 1 && !isXtream && !isStalker && !isPersonalMedia && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); scanUrl() }} aria-busy={busy}>
            <label className="field">
              <span>{isGuide ? 'Paste a guide URL' : 'Paste a playlist URL'}</span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input className="input input-lg" style={{ flex: 1 }} type="url" inputMode="url" value={url} onChange={(e) => updatePlaylistUrl(e.target.value)} onBlur={(e) => checkUrl(e.currentTarget.value, true)} placeholder={isGuide ? 'e.g. https://example.com/guide.xml.gz' : 'e.g. https://example.com/playlist.m3u'} aria-invalid={errors.url ? true : undefined} disabled={busy || !nativeSourceImportAvailable} autoFocus />
                <button type="button" className="btn btn-ghost btn-icon-only" onClick={() => setVkOpen(true)} aria-label="Open on-screen keyboard" title="On-screen keyboard" disabled={busy || !nativeSourceImportAvailable}>
                  <Icon name="keyboard" size={18} />
                </button>
              </div>
              {errors.url ? <span className="field-error" role="alert">{errors.url}</span> : <span className="field-hint">Only add sources you have permission to use.</span>}
            </label>
            <VirtualKeyboard open={vkOpen && nativeSourceImportAvailable} value={url} onChange={updatePlaylistUrl} onSubmit={() => { setVkOpen(false); void scanUrl() }} onClose={() => setVkOpen(false)} title={isGuide ? 'Enter Guide URL' : 'Enter Playlist URL'} urlMode />
            <div className="field" data-tour="source-type">
              <span>Source Type</span>
              <Segmented label="Source type" value={kind} onChange={changeSourceKind} options={typeOptions} className="type-picker" />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy || !nativeSourceImportAvailable}>{busy ? (isGuide ? 'Reading guide…' : 'Reading playlist…') : 'Scan & Validate'}</button>
            <button type="button" className="btn btn-secondary btn-block" onClick={() => fileInput.current?.click()} disabled={busy || !nativeSourceImportAvailable}>
              <Icon name="folder" size={18} />{isGuide ? 'Import a guide file' : 'Import a playlist file'}
            </button>
            <input ref={fileInput} type="file" accept={isGuide ? GUIDE_ACCEPT : PLAYLIST_ACCEPT} disabled={!nativeSourceImportAvailable} hidden onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) scanFile(file)
            }} />
            <p className="faint add-note" role="status">
              {!nativeSourceImportAvailable ? nativeImportUnavailable : isGuide
                ? 'Kinora downloads or reads the XMLTV guide (plain or .gz) and matches its channels to your playlists by guide id. Kinora saves guides on this device and can load programme artwork when you view listings.'
                : 'Kinora downloads or reads the playlist and lists its channels. It does not open or test any stream. Sources are saved on this device.'}
            </p>
          </form>
        )}

        {step === 2 && isStalker && stalkerPrepared && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); if(checkName())setStep(3) }}>
            <div className="validate-box">
              <p className="validate-status">Ready to check the portal</p>
              <p>Kinora will authenticate your registered device and read the full supported live and on-demand catalogue when you confirm. Nothing has been saved yet.</p>
            </div>
            <label className="field"><span>Name</span>
              <input className="input" value={name} maxLength={48} onChange={e=>setName(e.target.value)} disabled={Boolean(stalkerReconnect)} aria-invalid={Boolean(errors.name)} />
              {errors.name&&<span className="field-error">{errors.name}</span>}
            </label>
            <div className="add-actions"><button type="button" className="btn btn-secondary" onClick={()=>setStep(1)}>Back</button><button type="submit" className="btn btn-primary">Continue</button></div>
          </form>
        )}

        {step === 3 && isStalker && stalkerPrepared && (
          <div className="add-form" aria-busy={busy}>
            <dl className="detail-facts">
              <div><dt>Name</dt><dd>{name.trim()}</dd></div>
              <div><dt>Type</dt><dd>Stalker / MAG portal</dd></div>
              <div><dt>Device credential</dt><dd>Registered MAC, stored privately by Kinora</dd></div>
              <div><dt>Status</dt><dd>{busy?'Checking and saving complete catalogue…':'Not yet verified or saved'}</dd></div>
            </dl>
            {errors.url&&<p className="field-error" role="alert">{errors.url}</p>}
            <p className="muted">A failed or incomplete catalogue is not saved as a successful source.</p>
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>setStep(2)}>Back</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={add}><Icon name="plus" size={18}/>{busy?'Connecting and saving…':stalkerReconnect?'Reconnect saved source':'Add Source'}</button>
            </div>
          </div>
        )}

        {step === 2 && xtreamPreview?.prepared && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); if(xtreamDraftOwner.current!==xtreamPreview.owner||xtreamPreparedToken.current!==xtreamPreview.prepared.token||!xtreamSetupCurrent(xtreamPreview.owner)){retireXtreamSetup();return} if (checkName()) setStep(3) }}>
            <div className="validate-box">
              <p className="validate-status is-ok"><Icon name="check" size={18} />Provider services discovered</p>
              <ul className="check-list">
                <li><Icon name="check" size={16} />Live services: {xtreamPreview.prepared.liveChannels} across {xtreamPreview.prepared.liveCategories} categories</li>
                <li><Icon name="check" size={16} />Movies / VOD: {xtreamPreview.prepared.movies} titles across {xtreamPreview.prepared.vodCategories} categories</li>
                <li><Icon name="check" size={16} />Series: {xtreamPreview.prepared.series} series across {xtreamPreview.prepared.seriesCategories} categories</li>
                <li><Icon name={xtreamPreview.prepared.hasEpg ? 'check' : 'info'} size={16} />EPG Guide: {xtreamPreview.prepared.hasEpg ? 'Available' : 'None detected'}</li>
                <li><Icon name={xtreamPreview.prepared.hasCatchup ? 'check' : 'info'} size={16} />Catch-up TV: {xtreamPreview.prepared.hasCatchup ? 'Supported' : 'Not supported'}</li>
                {xtreamPreview.prepared.status && (
                  <li><Icon name="info" size={16} />Account Status: {xtreamPreview.prepared.status}{xtreamPreview.prepared.expDate ? ` (Expires: ${xtreamPreview.prepared.expDate})` : ''}</li>
                )}
                <li><Icon name="info" size={16} />Provider credentials stay protected in Rust memory. All services are managed as one unified source.</li>
              </ul>
            </div>
            <label className="field"><span>Source name</span><input className="input" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} aria-invalid={errors.name ? true : undefined} />{errors.name && <span className="field-error" role="alert">{errors.name}</span>}</label>
            <div className="add-actions"><button type="button" className="btn btn-secondary" onClick={() => { setStep(1); discardXtreamPreview() }}>Back</button><button type="submit" className="btn btn-primary">Continue</button></div>
          </form>
        )}

        {step === 3 && xtreamPreview?.prepared && (
          <div className="add-form">
            <dl className="detail-facts">
              <div><dt>Name</dt><dd>{name.trim()}</dd></div>
              <div><dt>Server</dt><dd className="source-url-full">{xtreamPreview.server}</dd></div>
              <div><dt>Live services</dt><dd>{xtreamPreview.prepared.liveChannels} ({xtreamPreview.prepared.liveCategories} categories)</dd></div>
              <div><dt>Movies / VOD</dt><dd>{xtreamPreview.prepared.movies} titles ({xtreamPreview.prepared.vodCategories} categories)</dd></div>
              <div><dt>Series</dt><dd>{xtreamPreview.prepared.series} series ({xtreamPreview.prepared.seriesCategories} categories)</dd></div>
              <div><dt>EPG Guide</dt><dd>{xtreamPreview.prepared.hasEpg ? 'Included' : 'Not detected'}</dd></div>
              <div><dt>Catch-up</dt><dd>{xtreamPreview.prepared.hasCatchup ? 'Supported' : 'Not supported'}</dd></div>
              {xtreamPreview.prepared.status && <div><dt>Account</dt><dd>{xtreamPreview.prepared.status}</dd></div>}
              <div><dt>Managed As</dt><dd>Single unified provider source</dd></div>
            </dl>
            <p className="muted">All provider services (Live TV channels, VOD movies, TV series, and EPG listings) are managed as one unified source. Disabling, refreshing, or removing this source handles all services together.</p>
            {(errors.url||errors.name)&&<p className="field-error" role="alert">{errors.url||errors.name}</p>}
            <div className="add-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setStep(2)}>Back</button><button type="button" className="btn btn-primary" disabled={busy} onClick={add}><Icon name="plus" size={18} />{busy?'Saving…':'Add Provider Source'}</button></div>
          </div>
        )}

        {podcastPreview && (step === 2 || step === 3) && (
          <div className="add-form" aria-busy={busy}>
            <div className="validate-box">
              <p className="validate-status is-ok"><Icon name="check" size={18} />Feed read successfully</p>
              <h2>{podcastPreview.feed.podcast.title}</h2>
              <p>{verifiedPodcastAuthor(podcastPreview.feed.podcast)}</p>
              <p>{podcastPreview.feed.episodes.length} audio episodes found. Playback has not been tested.</p>
              <ul>{podcastPreview.feed.episodes.slice(0, 5).map((episode) => <li key={episode.guid}>{episode.title}</li>)}</ul>
            </div>
            {step === 3 && <p className="muted">Episodes will appear in Podcasts and Search for this profile.</p>}
            {errors.url && <p className="field-error" role="alert">{errors.url}</p>}
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => {
                setErrors({})
                if (step === 3) setStep(2)
                else { setPodcastPreview(null); setStep(1) }
              }}>Back</button>
              {step === 2
                ? <button type="button" className="btn btn-primary" onClick={() => setStep(3)}>Continue</button>
                : <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void addPodcast()}>{busy ? 'Saving…' : 'Add Source'}</button>}
            </div>
          </div>
        )}

        {step === 2 && customPreview && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); if (checkName()) setStep(3) }}>
            <div className="validate-box">
              <p className="validate-status is-ok"><Icon name="check" size={18} />{isPublisherFeed && publisherPreview ? `${isSportsFeed ? 'Feed readable' : 'Feed connected'}: ${publisherPreview.count} ${isSportsFeed ? '' : 'readable '}${publisherPreview.count === 1 ? 'article' : 'articles'}` : customPreview.tags.includes(EDUCATION_LESSON_TAG) ? 'HLS playlist reachable. Playback has not been tested.' : 'Resource configured (not yet connectivity-tested)'}</p>
              <ul className="check-list">
                <li><Icon name="check" size={16} />Type: {customPreview.resourceType.toUpperCase()} ({getCategory(customPreview.category)?.name ?? customPreview.category})</li>
                <li><Icon name="check" size={16} />Provider: {customPreview.provider}</li>
                <li><Icon name="info" size={16} />Will be saved to this profile’s Personal Media Library.</li>
              </ul>
            </div>
            <label className="field">
              <span>Display Name</span>
              <input className="input" value={name} maxLength={48} onChange={(e) => { setName(e.target.value); setCustomPreview({ ...customPreview, name: e.target.value }) }} aria-invalid={errors.name ? true : undefined} />
              {errors.name && <span className="field-error" role="alert">{errors.name}</span>}
            </label>
            <label className="field">
              <span>Personal Notes</span>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Favourite station, morning news" />
            </label>
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" onClick={() => { setStep(1); setCustomPreview(null) }}>Back</button>
              <button type="submit" className="btn btn-primary">Continue</button>
            </div>
          </form>
        )}

        {step === 3 && customPreview && (
          <div className="add-form">
            <dl className="detail-facts">
              <div><dt>Name</dt><dd>{name.trim()}</dd></div>
              <div><dt>{isSportsFeed ? 'Publisher host' : 'Address'}</dt>
                <dd className="source-url-full">{isPublisherFeed ? publisherFeedHostname(customPreview.url) : customPreview.url}</dd></div>
              <div><dt>Category</dt><dd>{getCategory(customPreview.category)?.name ?? customPreview.category}</dd></div>
              <div><dt>Subcategory</dt><dd>{customPreview.subcategory}</dd></div>
              {(!isSportsFeed || customPreview.provider !== publisherFeedHostname(customPreview.url)) &&
                <div><dt>Provider</dt><dd>{customPreview.provider}</dd></div>}
              <div><dt>Playback</dt><dd>{customPreview.playbackType === 'audio' ? 'Live audio stream (AudioPlayerBar)' : customPreview.tags.includes(EDUCATION_LESSON_TAG) ? 'Lesson video (HLS)' : isPublisherFeed ? 'Headlines and publisher summaries' : 'Web resource'}</dd></div>
              {notes.trim() && <div><dt>Notes</dt><dd>{notes.trim()}</dd></div>}
              <div><dt>Storage</dt><dd>On this device in this profile’s Personal Media Library</dd></div>
            </dl>
            <p className="muted">This resource will be available in your personal library and under its category destination.</p>
            {errors.url && <p className="field-error" role="alert">{errors.url}</p>}
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(2)}>Back</button>
              <button type="button" className="btn btn-primary" onClick={add}><Icon name="plus" size={18} />Add Source</button>
            </div>
          </div>
        )}

        {step === 2 && report && preview && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); if (checkName()) setStep(3) }}>
            <div className="validate-box">
              <p className="validate-status is-ok"><Icon name="check" size={18} />Playlist read: {playlistEntryCount(report.channels)}</p>
              <ul className="check-list">
                <li><Icon name="check" size={16} />{groups.length} {groups.length === 1 ? 'group' : 'groups'}{groups.includes(UNCATEGORISED) ? `, including ${UNCATEGORISED}` : ''}</li>
                {report.skipped > 0 && <li><Icon name="warning" size={16} />{report.skipped} malformed {report.skipped === 1 ? 'entry was' : 'entries were'} skipped</li>}
                {report.duplicates > 0 && <li><Icon name="info" size={16} />{report.duplicates} exact {report.duplicates === 1 ? 'repeat was' : 'repeats were'} dropped</li>}
                <li><Icon name="info" size={16} />Streams have not been playback-tested.</li>
              </ul>
            </div>
            <label className="field">
              <span>Name</span>
              <input className="input" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} placeholder="For example: Living room tuner" aria-invalid={errors.name ? true : undefined} />
              {errors.name && <span className="field-error">{errors.name}</span>}
            </label>
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>Back</button>
              <button type="submit" className="btn btn-primary">Continue</button>
            </div>
          </form>
        )}

        {step === 2 && guidePreview && (
          <form className="add-form" onSubmit={(e) => { e.preventDefault(); if (checkName()) setStep(3) }}>
            <div className="validate-box">
              <p className="validate-status is-ok"><Icon name="check" size={18} />Guide read: {guidePreview.summary.channels} channels, {guidePreview.summary.programmes} programmes</p>
              <ul className="check-list">
                {guidePreview.summary.programmes > 0
                  ? <li><Icon name="check" size={16} />Listings {listings(guidePreview.summary, Date.now(), store.prefs.timeFormat)}</li>
                  : <li><Icon name="warning" size={16} />No programmes listed</li>}
                {!guidePreview.matches ? <li role="status"><Icon name="warning" size={16} />Kinora could not verify playlist matches for this guide.</li> : (guidePreview.matches.wanted === 0
                  ? <li><Icon name="info" size={16} />None of your playlist channels has a guide id. You can match channels by hand once the guide is added.</li>
                  : <li><Icon name={guidePreview.matches.matched > 0 ? 'check' : 'warning'} size={16} />{guidePreview.matches.matched} of {guidePreview.matches.wanted} guide ids in your playlists are in this guide</li>)}
                {guidePreview.summary.skipped > 0 && <li><Icon name="warning" size={16} />{guidePreview.summary.skipped} unusable {guidePreview.summary.skipped === 1 ? 'programme was' : 'programmes were'} skipped</li>}
                <li><Icon name="info" size={16} />The scan skips artwork. Kinora can load programme artwork when you view listings.</li>
              </ul>
            </div>
            <label className="field">
              <span>Name</span>
              <input className="input" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} placeholder="For example: UK guide" aria-invalid={errors.name ? true : undefined} />
              {errors.name && <span className="field-error">{errors.name}</span>}
            </label>
            {store.playlists.length > 0 && (
              <div className="field">
                <span>Use for</span>
                <div className="guide-for">
                  {store.playlists.map((p) => (
                    <div key={p.id} className="setting-line">
                      <span><strong>{p.name}</strong><span className="faint"> · {playlistEntryCount(p.channels)}</span></span>
                      <Switch checked={forPlaylists.includes(p.id)} label={`Use this guide for ${p.name}`} onChange={(on) => setForPlaylists((l) => (on ? [...l, p.id] : l.filter((x) => x !== p.id)))} />
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>Back</button>
              <button type="submit" className="btn btn-primary">Continue</button>
            </div>
          </form>
        )}

        {step === 3 && guidePreview && (
          <div className="add-form">
            <dl className="detail-facts">
              <div><dt>Name</dt><dd>{name.trim()}</dd></div>
              <div><dt>{guidePreview.origin === 'url' ? 'Address' : 'File'}</dt><dd className="source-url-full">{guidePreview.label}</dd></div>
              <div><dt>Type</dt><dd>{guidePreview.origin === 'url' ? 'XMLTV guide' : 'XMLTV guide file'}</dd></div>
              <div><dt>Programmes</dt><dd className="tnum">{guidePreview.summary.programmes}</dd></div>
              <div><dt>Used for</dt><dd>{store.playlists.filter((p) => forPlaylists.includes(p.id)).map((p) => p.name).join(', ') || 'No playlists yet'}</dd></div>
              <div><dt>Save location</dt><dd>On this device</dd></div>
            </dl>
            <p className="muted">Live TV shows its programmes for the channels it matches, in your local time.</p>
            {errors.url && <p className="field-error" role="alert">{errors.url}</p>}
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setStep(2)}>Back</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={add}><Icon name="plus" size={18} />{busy ? 'Saving…' : 'Add Source'}</button>
            </div>
          </div>
        )}

        {step === 3 && report && preview && (
          <div className="add-form">
            <dl className="detail-facts">
              <div><dt>Name</dt><dd>{name.trim()}</dd></div>
              <div><dt>{preview.origin === 'url' ? 'Address' : 'File'}</dt><dd className="source-url-full">{preview.label}</dd></div>
              <div><dt>Type</dt><dd>{preview.origin === 'url' && (kind === 'm3u' || kind === 'm3u8' || kind === 'xmltv' || kind === 'url-list') ? kindLabel[kind] : 'M3U playlist file'}</dd></div>
              <div><dt>{report.channels.some(c => c.broadcastRole === 'radio' || c.broadcastRole === 'unknown') ? 'Playlist entries' : 'Channels'}</dt><dd className="tnum">{playlistEntryCount(report.channels)}</dd></div>
              {report.epgUrls && report.epgUrls.length > 0 && (
                <div><dt>TV Guide</dt><dd className="source-url-full">{report.epgUrls.map((u) => addressLabel(u)).join(', ')}</dd></div>
              )}
              <div><dt>Playback</dt><dd>Not tested</dd></div>
              <div><dt>Saved</dt><dd>On this device</dd></div>
            </dl>
            {report.epgUrls && report.epgUrls.length > 0 && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '10px 0 4px', fontSize: '0.875rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={importBundledEpg}
                  disabled={busy}
                  onChange={(e) => setImportBundledEpg(e.target.checked)}
                />
                <span>Also import bundled XMLTV guide from {addressLabel(report.epgUrls[0]!)}</span>
              </label>
            )}
            <p className="muted">Its channels replace the demonstration channels in Live TV while you have imported playlists.</p>
            {errors.url && <p className="field-error" role="alert">{errors.url}</p>}
            <div className="add-actions">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setStep(2)}>Back</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={add}><Icon name="plus" size={18} />{busy ? 'Saving…' : 'Add Source'}</button>
            </div>
          </div>
        )}

        <Dialog open={showUnsavedConfirm} onClose={() => setShowUnsavedConfirm(false)} title="Unsaved changes">
          <div className="unsaved-changes-dialog">
            <p>You have entered source details that have not been saved. If you leave now, these details will be discarded.</p>
            <div className="title-actions" style={{ marginTop: 20 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setShowUnsavedConfirm(false)}>
                Keep editing
              </button>
              <button type="button" className="btn btn-primary" onClick={() => navigate(kind === 'podcast' ? podcastManager : '/sources')}>
                Discard and leave
              </button>
            </div>
          </div>
        </Dialog>
      </div>
    </>
  )
}
