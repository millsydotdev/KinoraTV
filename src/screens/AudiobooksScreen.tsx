import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { AudiobookFeedShelf } from './AudiobookFeedShelf'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { audioCatalogue, audioSearchCurrent } from '../lib/audioCatalogue'
import { isPausedOnboardingHandoff } from '../lib/onboardingWorkflow'
import { useStore } from '../state/store'
import { useProfiles } from '../state/profiles'

export function AudiobooksScreen() {
  const store = useStore()
  const profiles=useProfiles()
  const [searchParams, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  const profileSnapshot=profiles.getProfileOwnershipSnapshot()
  const requestedOwner=searchParams.get('bookProfile')
  const requestedEpoch=searchParams.get('bookEpoch')
  const hasBoundBookIntent=requestedOwner!==null||requestedEpoch!==null
  const boundBookIntentCurrent=!hasBoundBookIntent||(
    requestedOwner!==null&&requestedEpoch!==null&&profileSnapshot?.profileId===requestedOwner&&
    String(profileSnapshot.epoch)===requestedEpoch&&profiles.isProfileOwnershipCurrent()
  )
  const requestedBookId=boundBookIntentCurrent?searchParams.get('book'):null
  useEffect(()=>{
    if(!hasBoundBookIntent||boundBookIntentCurrent)return
    const next=new URLSearchParams(searchParams)
    next.delete('book');next.delete('bookProfile');next.delete('bookEpoch');next.delete('play');next.delete('searchAudio')
    setSearchParams(next,{replace:true})
  },[boundBookIntentCurrent,hasBoundBookIntent,searchParams,setSearchParams])
  const fromOnboarding = isPausedOnboardingHandoff(searchParams, 'audiobooks', store.setupStatus, store.setupStep)
  const openedTrackId = useRef<string | null>(null)
  const requestedTrackId = searchParams.get('play')
  const noticeOwner = JSON.stringify([profiles.activeProfile.id, profileSnapshot?.epoch, store.isKidsMode])
  const [missingTrackOwner, setMissingTrackOwner] = useState<string | null>(null)
  useEffect(() => {
    if (!requestedTrackId || !boundBookIntentCurrent) {
      openedTrackId.current = null
      return
    }
    if (openedTrackId.current === requestedTrackId) return
    const current = audioSearchCurrent(searchParams, state, profiles.getProfileOwnershipSnapshot(), profiles.activeProfile.id)
    const track = current ? audioCatalogue(store.mediaLibrary.audioQueue, store.mediaLibrary.mySources, 'audiobook', store.isKidsMode)
      .find((entry) => entry.routeId === requestedTrackId)?.track : undefined
    // A missing queue entry must not turn a later Add to queue into Play.
    openedTrackId.current = requestedTrackId
    setMissingTrackOwner(track ? null : noticeOwner)
    if (track) store.mediaLibrary.playAudio(track)
    const next = new URLSearchParams(searchParams)
    next.delete('play')
    next.delete('searchAudio')
    setSearchParams(next, { replace: true })
  }, [requestedTrackId, boundBookIntentCurrent, noticeOwner, searchParams, setSearchParams, store.mediaLibrary, store.isKidsMode, profiles, state])

  const customHero = (
    <div className="media-hero-banner audiobooks-hero">
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary" to="/setup">Return to setup</Link>}
        <span className="media-hero-kicker">SPOKEN LITERATURE & NARRATION</span>
        <h2 className="media-hero-title">Audiobooks & Spoken Word</h2>
        <p className="media-hero-subtitle">
          Explore spoken-word catalogues. Titles, access terms and playback options vary by source.
        </p>
        {missingTrackOwner === noticeOwner && (
          <p role="status" data-testid="audio-play-unavailable">That audiobook was unavailable. Select it again from Search to retry.</p>
        )}
      </div>
    </div>
  )

  return <MediaCategoryPage categoryId="audiobooks" customBannerHero={<>{customHero}<AudiobookFeedShelf requestedBookId={requestedBookId} /></>} cardVariant="compact" />
}
