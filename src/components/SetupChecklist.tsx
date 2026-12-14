import { Icon } from './Icon'
import { getOnboardingWorkflowSteps, hasInterruptedOnboardingStep, isSavedOnlyOnboardingStep } from '../lib/onboardingWorkflow'
import { getPodcastSubscriptions } from '../state/podcastSubscriptions'
import { loadBookshelf } from '../state/bookshelf'
import { useStore } from '../state/store'
import './SetupChecklist.css'

interface SetupChecklistProps {
  variant?: 'header' | 'home' | 'studio'
  title?: string
  onSelect?: (stepId: string) => void
}

export function SetupChecklist({ variant = 'header', title = 'Setup checklist', onSelect }: SetupChecklistProps) {
  const store = useStore()
  const steps = getOnboardingWorkflowSteps({
    path: store.setupPath ?? 'advanced',
    interests: store.setupInterests,
    completedSteps: store.setupCompletedSteps,
    configuredSteps: [
      ...(store.playlists.length > 0 ? ['channels'] : []),
      ...(store.guides.length > 0 ? ['guide'] : []),
      ...(getPodcastSubscriptions(store.activeProfile.id).length > 0 ? ['podcasts'] : []),
      ...(loadBookshelf(store.activeProfile.id).length > 0 ? ['books'] : []),
    ],
  })
  const isSavedOnly = (step: typeof steps[number]) => variant === 'studio' && isSavedOnlyOnboardingStep(step, store.setupCompletedSteps)
  const completed = steps.filter((step) => step.completed && !isSavedOnly(step)).length
  const savedOnlyCount = steps.filter(isSavedOnly).length
  const skipped = steps.filter((step) => store.setupUnresolvedRequirements.includes(step.id)).length
  const interruptedChannels = hasInterruptedOnboardingStep('channels', store.setupInterruptedOperations)
  const interruptedGuide = hasInterruptedOnboardingStep('guide', store.setupInterruptedOperations)

  return (
    <section className={`setup-checklist setup-checklist--${variant}`} aria-labelledby={`setup-checklist-title-${variant}`}>
      <div className="setup-checklist-heading">
        <h2 id={`setup-checklist-title-${variant}`}>{title}</h2>
        <p>{completed} of {steps.length} complete{savedOnlyCount > 0 ? ` · ${savedOnlyCount} saved, setup not completed` : ''}{skipped > 0 ? ` · ${skipped} optional` : ''}</p>
      </div>
      {variant === 'home' && (interruptedChannels || interruptedGuide) && <p className="setup-checklist-interrupted" role="status">A source request was interrupted before its result could be confirmed. Review saved sources; re-enter the address if it was not added.</p>}
      <ol className="setup-checklist-items">
        {steps.map((step, index) => {
          const deferred = store.setupUnresolvedRequirements.includes(step.id)
          const current = store.setupStep === step.id
          const interrupted = step.id === 'channels' ? interruptedChannels : step.id === 'guide' && interruptedGuide
          const savedOnly = isSavedOnly(step)
          const status = interrupted ? 'Review needed' : savedOnly ? 'Saved, setup not completed' : step.completed ? current ? 'Done · current' : 'Done' : deferred ? 'Optional' : current ? variant === 'home' && store.setupStatus === 'paused' ? 'Paused' : 'In progress' : 'Next'
          return (
            <li key={step.id}>
              <button
                type="button"
                className="setup-checklist-item"
                data-state={interrupted ? 'attention' : step.completed && !savedOnly ? 'complete' : deferred ? 'deferred' : current ? 'current' : 'pending'}
                aria-current={current ? 'step' : undefined}
                aria-label={`${step.title}: ${status}. Open this step and highlight its next action.`}
                onClick={() => {
                  if (!store.saveSetupStep(step.id)) {
                    if (variant === 'home') onSelect?.(step.id)
                    return
                  }
                  onSelect?.(step.id)
                  window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: `setup-step-${step.id}`, profileId: store.activeProfile.id } }))
                }}
              >
                <span className="setup-checklist-marker" aria-hidden="true">{step.completed && !savedOnly ? <Icon name="check" size={14} /> : variant === 'studio' ? index + 1 : step.id === 'done' ? <Icon name="right" size={14} /> : ''}</span>
                <span className="setup-checklist-label">{step.title}</span>
                <span className="setup-checklist-status">{status}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
