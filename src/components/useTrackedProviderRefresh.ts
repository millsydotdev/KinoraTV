import { useStore } from '../state/store'
import { validXtreamPublication } from '../lib/xtreamPlaybackRef'
import { IngestError } from '../lib/native'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { useBackgroundTasks } from './BackgroundTaskCenter'
import { useToast } from './Toast'

const refusedCodes = new Set(['invalid-url', 'blocked', 'too-many-redirects', 'too-large', 'too-many-entries', 'http-status', 'network', 'busy', 'not-catalogue'])

/** A checked provider catalogue result, not a playback or credential-validity claim. */
export function useTrackedProviderRefresh(sourceId: string) {
  const store = useStore()
  const { startTask, completeTask, failTask, unconfirmTask, cancelTask } = useBackgroundTasks()
  const captureFeedbackOwner = useProfileFeedbackOwner()
  const toast = useToast()
  const busy = store.xtreamPendingIds.has(sourceId)

  const run = async () => {
    const feedbackIsCurrent = captureFeedbackOwner()
    if (!feedbackIsCurrent()) return
    let task: string | null = null
    try {
      const receipt = await store.refreshXtreamSource(sourceId, () => {
        task = startTask('Refresh provider catalogue', 'Waiting for the provider catalogue receipt…', undefined, 'profile', 'provider-refresh')
      }, feedbackIsCurrent)
      if (receipt.sourceId !== sourceId || !validXtreamPublication(receipt.publication) || !Number.isSafeInteger(receipt.revision)) {
        throw new IngestError('internal', 'Current provider publication unavailable.')
      }
      const message = 'Provider catalogue and channels refreshed.'
      if (task !== null) completeTask(task, message)
      if (feedbackIsCurrent()) toast(message)
    } catch (error) {
      // A refused admission never creates a running or terminal task for a
      // request that the Store did not accept.
      const code = error instanceof IngestError ? error.code : null
      if (task === null) {
        if (feedbackIsCurrent()) toast(code === 'busy' ? 'That provider is already being updated or Sources is busy.' : 'This provider cannot be refreshed right now. Review it in Sources.')
        return
      }
      if (code === 'busy' && error instanceof IngestError && error.message === 'Provider refresh was not submitted because its originating owner changed.') {
        unconfirmTask(task, error.message)
        if (feedbackIsCurrent()) toast(error.message)
      } else if (code === 'cancelled') {
        cancelTask(task)
        if (feedbackIsCurrent()) toast('Provider refresh cancelled.')
      } else if (code !== null && refusedCodes.has(code)) {
        const message = 'Could not refresh this provider. Check its connection and try again.'
        failTask(task, message)
        if (feedbackIsCurrent()) toast(message)
      } else {
        const message = 'Provider refresh could not be confirmed. Check its current catalogue in Sources before retrying.'
        unconfirmTask(task, message)
        if (feedbackIsCurrent()) toast(message)
      }
    }
  }
  return { busy, run }
}
