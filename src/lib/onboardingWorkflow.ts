import type { OnboardingInterest, OnboardingPath, OnboardingStatus } from './onboarding'

/** A route hint is only a return affordance for this profile's existing paused step. */
export function isPausedOnboardingHandoff(
  params: URLSearchParams,
  expected: OnboardingInterest,
  status: OnboardingStatus,
  step: string,
): boolean {
  const markers = params.getAll('onboarding')
  return status === 'paused' && step === expected && markers.length === 1 && markers[0] === expected
}

type WorkflowPath = Exclude<OnboardingPath, null>

interface OnboardingWorkflowContext {
  path: WorkflowPath
  interests: OnboardingInterest[]
  completedSteps?: string[]
  configuredSteps?: string[]
}

export interface OnboardingWorkflowStep {
  id: string
  title: string
  description: string
  destinations?: Array<{ label: string; to: string }>
  completed?: boolean
}

const televisionSteps: OnboardingWorkflowStep[] = [
  { id: 'channels', title: 'Live TV sources', description: 'Add an M3U playlist or browse a source index you choose.' },
  { id: 'guide', title: 'TV guide', description: 'Optionally connect an XMLTV guide. It is separate from your channel source.' },
  { id: 'artwork', title: 'Artwork and privacy', description: 'Choose whether Kinora may retrieve programme artwork from its host.' },
]

const areaSteps: Partial<Record<OnboardingInterest, OnboardingWorkflowStep>> = {
  films: {
    id: 'films', title: 'Films and series',
    description: 'A local folder is a source on this device. A media server supplies its own catalogue and may ask you to sign into that server. Neither adding a folder nor signing in checks which formats will play here. Return to this step after opening your chosen source.',
    destinations: [{ label: 'Connect a local media folder', to: '/sources?section=local-folders&onboarding=films' }, { label: 'Connect a media server', to: '/sources?onboarding=films' }],
  },
  music: { id: 'music', title: 'Music', description: 'Save a catalogue or archive to My Sources, then return to confirm. Saving adds a profile-scoped reference; it does not confirm that the source is connected or playable.', destinations: [{ label: 'Choose a music catalogue or archive', to: '/music?onboarding=music' }] },
  radio: { id: 'radio', title: 'Radio', description: 'Browse station directories or try a custom stream. A listing or playback attempt does not prove that a station works for you; return to confirm manually.', destinations: [{ label: 'Browse radio stations', to: '/radio?onboarding=radio' }] },
  podcasts: { id: 'podcasts', title: 'Podcasts', description: 'Add an RSS or Atom feed, or import OPML. Kinora validates the feed before saving the subscription to this profile.', destinations: [{ label: 'Open Podcasts', to: '/podcasts?onboarding=podcasts' }] },
  books: { id: 'books', title: 'Books', description: 'Open a local book or connect an OPDS catalogue. Kinora saves your bookshelf and reading progress to this profile.', destinations: [{ label: 'Open Books', to: '/books?onboarding=books' }] },
  audiobooks: { id: 'audiobooks', title: 'Audiobooks', description: 'Review the audiobook area. Audiobook sources and playback depend on supported content already available in Kinora.', destinations: [{ label: 'Open Audiobooks', to: '/audiobooks?onboarding=audiobooks' }] },
}

const appearanceStep: OnboardingWorkflowStep = {
  id: 'appearance',
  title: 'Appearance and accessibility',
  description: 'Preview a look and choose comfort settings before applying them to this profile.',
  destinations: [{ label: 'Open Appearance settings', to: '/settings/appearance' }],
}

const generalSteps: OnboardingWorkflowStep[] = [
  { id: 'household', title: 'Profiles and household', description: 'Review profile and parental-control settings. Existing profile data is kept in place.', destinations: [{ label: 'Open Profile settings', to: '/settings/profiles' }] },
  { id: 'devices', title: 'Devices and controls', description: 'Review supported casting, display, remote, and controller settings. Kinora does not discover devices until you start it from the relevant screen.', destinations: [{ label: 'Open Casting settings', to: '/settings/casting' }, { label: 'Open controller and shortcut settings', to: '/settings/shortcuts' }, { label: 'Open the Remote companion hub', to: '/settings/data?highlight=set-connected-devices-hub' }] },
]

export function hasInterruptedOnboardingStep(stepId: string, operations: readonly string[]): boolean {
  if (stepId === 'channels') return operations.some((id) => /^(playlist|index)-/.test(id))
  if (stepId === 'guide') return operations.some((id) => id.startsWith('guide-'))
  return false
}

/** A saved source is configuration evidence, not a completed Studio task. */
export function isSavedOnlyOnboardingStep(step: OnboardingWorkflowStep, completedSteps: readonly string[]): boolean {
  return step.completed === true && !completedSteps.includes(step.id)
}

export function getOnboardingWorkflowSteps({ path, interests, completedSteps = [], configuredSteps = [] }: OnboardingWorkflowContext): OnboardingWorkflowStep[] {
  const selectedAreas = [...new Set(interests)].flatMap((interest) => areaSteps[interest] ? [areaSteps[interest]!] : [])
  const candidates = [
    ...(interests.includes('tv') ? televisionSteps : []),
    ...selectedAreas,
    appearanceStep,
    ...(path === 'advanced' || interests.length === 0 ? generalSteps : []),
    { id: 'done', title: 'Review and finish', description: 'Review what was configured and what remains optional.' },
  ]
  const completed = new Set([...completedSteps, ...configuredSteps])
  return candidates.map((step) => ({ ...step, completed: completed.has(step.id) }))
}

export function nextOnboardingWorkflowStep(path: OnboardingPath, interests: OnboardingInterest[], currentId: string): string {
  const steps = getOnboardingWorkflowSteps({ path: path ?? 'advanced', interests })
  const currentIndex = steps.findIndex(({ id }) => id === currentId)
  return currentIndex < 0 ? 'done' : steps[currentIndex + 1]?.id ?? 'done'
}
