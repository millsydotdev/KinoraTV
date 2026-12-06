import { Icon } from './Icon'
import { getOnboardingWorkflowSteps } from '../lib/onboardingWorkflow'
import { getPodcastSubscriptions } from '../state/podcastSubscriptions'
import { getOpdsCatalogs } from '../state/opdsCatalogs'
import { loadBookshelf } from '../state/bookshelf'
import { useStore } from '../state/store'
import './SetupChecklist.css'

interface SetupChecklistProps {
  variant?: 'header' | 'home' | 'studio'
  onSelect?: (stepId: string) => void
}

export function SetupChecklist({ variant = 'header', onSelect }: SetupChecklistProps) {
  const store = useStore()
  const steps = getOnboardingWorkflowSteps({
    path: store.setupPath ?? 'advanced',
    interests: store.setupInterests,
    completedSteps: store.setupCompletedSteps,
    configuredSteps: [
      ...(store.playlists.length > 0 ? ['channels'] : []),
      ...(store.guides.length > 0 ? ['guide'] : []),
      ...(getPodcastSubscriptions(store.activeProfile.id).length > 0 ? ['podcasts'] : []),
      ...(loadBookshelf(store.activeProfile.id).length > 0 || getOpdsCatalogs().some((catalog) => Boolean(catalog.lastValidatedAt)) ? ['books'] : []),
    ],
  })
  const completed = steps.filter((step) => step.completed).length
  const skipped = steps.filter((step) => store.setupUnresolvedRequirements.includes(step.id)).length

  return (
    <section className={`setup-checklist setup-checklist--${variant}`} aria-labelledby={`setup-checklist-title-${variant}`}>
      <div className="setup-checklist-heading">
        <h2 id={`setup-checklist-title-${variant}`}>Setup checklist</h2>
        <p>{completed} of {steps.length} complete{skipped > 0 ? ` · ${skipped} optional` : ''}</p>
      </div>
      <ol className="setup-checklist-items">
        {steps.map((step) => {
          const deferred = store.setupUnresolvedRequirements.includes(step.id)
          const current = store.setupStep === step.id
          const status = step.completed ? current ? 'Done · current' : 'Done' : deferred ? 'Optional' : current ? 'In progress' : 'Next'
          return (
            <li key={step.id}>
              <button
                type="button"
                className="setup-checklist-item"
                data-state={step.completed ? 'complete' : deferred ? 'deferred' : current ? 'current' : 'pending'}
                aria-current={current ? 'step' : undefined}
                aria-label={`${step.title}: ${status}. Open this step and highlight its next action.`}
                onClick={() => {
                  store.saveSetupStep(step.id)
                  onSelect?.(step.id)
                  window.dispatchEvent(new CustomEvent('kinora:start-tour', { detail: { tourId: `setup-step-${step.id}`, profileId: store.activeProfile.id } }))
                }}
              >
                <span className="setup-checklist-marker" aria-hidden="true">{step.completed ? <Icon name="check" size={14} /> : step.id === 'done' ? <Icon name="right" size={14} /> : ''}</span>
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
