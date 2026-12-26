import { useCallback } from 'react'
import { startDownload } from '../lib/native'
import { downloadAdmissionNotice, downloadArtworkForStorage, DownloadAdmissionBusyError, canonicalDownloadRequestShape, type DownloadAuthority } from '../lib/downloadAdmission'
import { useBackgroundTasks } from './BackgroundTaskCenter'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { useProfiles } from '../state/profiles'

// Native download admission takes URL/kind/extension and presentation metadata,
// not headers or an external account ID. Exact URL bytes and native-normalized
// extension identify equivalent pending media requests, independent of view.
// This renderer-local map is never logged, persisted or replayed.
const pendingAdmissions=new Map<string,symbol>()

/** Only the request belongs to this profile. The device's transfer inventory remains in Downloads. */
export function useTrackedDownloadAdmission() {
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()
  const captureOwner=useProfileFeedbackOwner()
  const profiles=useProfiles()
  const profileId=profiles.activeProfile.id
  const createdAt=profiles.activeProfile.createdAt
  const epoch=profiles.getProfileOwnershipSnapshot()?.epoch??null

  return useCallback(async (authority: DownloadAuthority, ...args: [url:string,title:string,kind:string,extension:string,artworkUrl?:string|null,callerCurrent?:()=>boolean]) => {
    const [url,title,kind,extension,artworkUrl,callerCurrent=()=>true]=args
    const ownerCurrent=captureOwner()
    const profileMatches=()=>{
      if(!ownerCurrent())return false
      const snapshot=profiles.getProfileOwnershipSnapshot()
      return profiles.activeProfile.id===profileId&&profiles.activeProfile.createdAt===createdAt&&
        (epoch===null?snapshot===null:snapshot?.profileId===profileId&&snapshot.epoch===epoch)
    }
    // Profile registry reads and caller-source checks are synchronous but can
    // reenter each other. Recheck both, with the caller's exact live view
    // predicate last (actual caller predicates themselves check profile
    // authority); there is no async gap or claimed cross-renderer atomicity.
    const admittedViewCurrent=()=>callerCurrent()&&profileMatches()&&callerCurrent()&&profileMatches()&&callerCurrent()
    if(!admittedViewCurrent())throw new Error('The originating profile or view changed before this download could be requested.')
    const refused = downloadAdmissionNotice(url, authority)
    if (refused) throw new Error(refused)
    const shape=canonicalDownloadRequestShape(kind,extension)
    const requestKey=JSON.stringify([url,shape.kind,shape.extension])
    if(pendingAdmissions.has(requestKey))throw new DownloadAdmissionBusyError()
    const lease=Symbol('native-download-request')
    pendingAdmissions.set(requestKey,lease)
    try {
      const task = startTask('Start download', 'Waiting for the downloads service…', undefined, 'profile', 'download-start')
      // A checked task receipt read/write is synchronous but can reenter the
      // profile registry. Revalidate the same admitted owner immediately before
      // dispatch; never let a newly visible profile renew an escaped request.
      const admittedArgs:Parameters<typeof startDownload>=[url,title,shape.kind,shape.extension]
      if(artworkUrl!==undefined)admittedArgs.push(downloadArtworkForStorage(artworkUrl))
      if(!admittedViewCurrent()){
        unconfirmTask(task,'The download request was not submitted because its originating view changed.')
        throw new Error('The originating profile or view changed before this download could be requested.')
      }
      let item: Awaited<ReturnType<typeof startDownload>>
      try {
        item = await startDownload(...admittedArgs)
      } catch (error) {
        failTask(task, 'Could not start the download.')
        throw error
      }
      if (!item) {
        unconfirmTask(task, 'The downloads service did not return a confirmed request.')
        return null
      }
      const sameTransfer = Boolean(typeof item.id==='string' && item.id.trim() && item.url === url && item.kind===shape.kind && item.extension===shape.extension)
      if (sameTransfer && item.status === 'failed') {
        failTask(task, 'The downloads service reported a transfer failure.')
        throw new Error('The downloads service reported a transfer failure.')
      }
      if (!sameTransfer || !['queued', 'downloading', 'completed'].includes(item.status)) {
        unconfirmTask(task, 'The downloads service did not confirm this transfer.')
        throw new Error('Could not confirm that this download started.')
      }
      completeTask(task, item.status === 'queued' ? 'Download queued. Follow the transfer in Downloads.'
        : item.status === 'downloading' ? 'Download in progress. Follow the transfer in Downloads.'
          : 'The downloads service reports that the file is complete.')
      return item
    } finally {
      if(pendingAdmissions.get(requestKey)===lease)pendingAdmissions.delete(requestKey)
    }
  }, [completeTask, failTask, startTask, unconfirmTask, captureOwner, profiles, profileId, createdAt, epoch])
}
