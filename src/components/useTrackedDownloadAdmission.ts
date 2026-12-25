import { useCallback } from 'react'
import { startDownload } from '../lib/native'
import { downloadAdmissionNotice, downloadArtworkForStorage, type DownloadAuthority } from '../lib/downloadAdmission'
import { useBackgroundTasks } from './BackgroundTaskCenter'

/** Only the request belongs to this profile. The device's transfer inventory remains in Downloads. */
export function useTrackedDownloadAdmission() {
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()

  return useCallback(async (authority: DownloadAuthority, ...args: Parameters<typeof startDownload>) => {
    const refused = downloadAdmissionNotice(args[0], authority)
    if (refused) throw new Error(refused)
    const task = startTask('Start download', 'Waiting for the downloads service…', undefined, 'profile', 'download-start')
    let item: Awaited<ReturnType<typeof startDownload>>
    try {
      const admittedArgs = [...args] as Parameters<typeof startDownload>
      if (admittedArgs.length > 4) admittedArgs[4] = downloadArtworkForStorage(admittedArgs[4])
      item = await startDownload(...admittedArgs)
    } catch (error) {
      failTask(task, 'Could not start the download.')
      throw error
    }
    if (!item) {
      unconfirmTask(task, 'The downloads service did not return a confirmed request.')
      return null
    }
    const sameTransfer = Boolean(item.id && item.url === args[0])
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
  }, [completeTask, failTask, startTask, unconfirmTask])
}
