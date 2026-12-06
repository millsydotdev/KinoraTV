import { describe, expect, it } from 'vitest'
import { getOnboardingWorkflowSteps } from './onboardingWorkflow'

describe('onboarding workflow', () => {
  it('keeps every selected media family as its own configuration step', () => {
    expect(getOnboardingWorkflowSteps(['tv', 'music', 'radio', 'books', 'audiobooks']).map(({ id }) => id)).toEqual([
      'channels', 'guide', 'artwork', 'music', 'radio', 'books', 'audiobooks', 'appearance', 'household', 'devices', 'done',
    ])
  })

  it('offers appearance configuration even when no media interest is selected', () => {
    expect(getOnboardingWorkflowSteps([]).map(({ id }) => id)).toEqual(['appearance', 'household', 'devices', 'done'])
  })

  it('keeps stable steps visible and records completed setup work', () => {
    const steps = getOnboardingWorkflowSteps(['tv', 'podcasts'], ['channels', 'podcasts'])
    expect(steps.map(({ id }) => id)).toEqual(['channels', 'guide', 'artwork', 'podcasts', 'appearance', 'household', 'devices', 'done'])
    expect(steps.find(({ id }) => id === 'channels')?.completed).toBe(true)
    expect(steps.find(({ id }) => id === 'podcasts')?.completed).toBe(true)
  })
})
