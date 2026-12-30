import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AudiobookFeedShelf } from './AudiobookFeedShelf'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { audioCatalogue } from '../lib/audioCatalogue'
import { isPausedOnboardingHandoff } from '../lib/onboardingWorkflow'
import { useStore } from '../state/store'
import { useProfiles } from '../state/profiles'

export function AudiobooksScreen() {
  const store = useStore()
  const profiles=useProfiles()
  const [searchParams, setSearchParams] = useSearchParams()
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
    next.delete('book');next.delete('bookProfile');next.delete('bookEpoch')
    setSearchParams(next,{replace:true})
  },[boundBookIntentCurrent,hasBoundBookIntent,searchParams,setSearchParams])
  const fromOnboarding = isPausedOnboardingHandoff(searchParams, 'audiobooks', store.setupStatus, store.setupStep)
  const openedTrackId = useRef<string | null>(null)
  const requestedTrackId = searchParams.get('play')
  useEffect(() => {
    if (!requestedTrackId) {
      openedTrackId.current = null
      return
    }
    if (openedTrackId.current === requestedTrackId) return
    const track = audioCatalogue(store.mediaLibrary.audioQueue, store.mediaLibrary.mySources, 'audiobook', store.isKidsMode)
      .find((entry) => entry.routeId === requestedTrackId)?.track
    if (!track) return
    openedTrackId.current = requestedTrackId
    store.mediaLibrary.playAudio(track)
    const next = new URLSearchParams(searchParams)
    next.delete('play')
    setSearchParams(next, { replace: true })
  }, [requestedTrackId, searchParams, setSearchParams, store.mediaLibrary])

  const customHero = (
    <div className="media-hero-banner audiobooks-hero">
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary" to="/setup">Return to setup</Link>}
        <span className="media-hero-kicker">SPOKEN LITERATURE & NARRATION</span>
        <h2 className="media-hero-title">Audiobooks & Spoken Word</h2>
        <p className="media-hero-subtitle">
          Explore spoken-word catalogues. Titles, access terms and playback options vary by source.
        </p>
      </div>
    </div>
  )

  return <MediaCategoryPage categoryId="audiobooks" customBannerHero={<>{customHero}<AudiobookFeedShelf requestedBookId={requestedBookId} /></>} cardVariant="compact" />
}
