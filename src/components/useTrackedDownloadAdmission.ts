import { useCallback } from 'react'
import { startDownload } from '../lib/native'
import { useBackgroundTasks } from './BackgroundTaskCenter'

/** Only the request belongs to this profile. The device's transfer inventory remains in Downloads. */
export function useTrackedDownloadAdmission() {
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()

  return useCallback(async (...args: Parameters<typeof startDownload>) => {
    const task = startTask('Start download', 'Waiting for the downloads service…', undefined, 'profile')
    let item: Awaited<ReturnType<typeof startDownload>>
    try {
      item = await startDownload(...args)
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
