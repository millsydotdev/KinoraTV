import { describe, expect, it } from 'vitest'
import { getOnboardingWorkflowSteps, isSavedOnlyOnboardingStep } from './onboardingWorkflow'

describe('onboarding workflow', () => {
  it('keeps Easy Setup focused on selected media with a short appearance step before review', () => {
    expect(getOnboardingWorkflowSteps({ path: 'easy', interests: ['tv', 'music', 'radio', 'books', 'audiobooks'] }).map(({ id }) => id)).toEqual([
      'channels', 'guide', 'artwork', 'music', 'radio', 'books', 'audiobooks', 'appearance', 'done',
    ])
  })

  it('offers appearance and household configuration in Advanced Setup with no interests', () => {
    expect(getOnboardingWorkflowSteps({ path: 'advanced', interests: [] }).map(({ id }) => id)).toEqual(['appearance', 'household', 'devices', 'done'])
  })

  it('keeps general settings available in Easy Setup when no media interest is selected', () => {
    expect(getOnboardingWorkflowSteps({ path: 'easy', interests: [] }).map(({ id }) => id)).toEqual(['appearance', 'household', 'devices', 'done'])
  })

  it('distinguishes saved configuration from explicit Studio completion', () => {
    const steps = getOnboardingWorkflowSteps({
      path: 'advanced', interests: ['tv', 'books'], configuredSteps: ['books', 'channels'], completedSteps: ['channels'],
    })
    expect(steps.filter((step) => isSavedOnlyOnboardingStep(step, ['channels'])).map(({ id }) => id)).toEqual(['books'])
  })

  it('keeps stable steps visible and records completed setup work', () => {
    const steps = getOnboardingWorkflowSteps({ path: 'easy', interests: ['tv', 'podcasts'], completedSteps: ['podcasts'], configuredSteps: ['channels'] })
    expect(steps.map(({ id }) => id)).toEqual(['channels', 'guide', 'artwork', 'podcasts', 'appearance', 'done'])
    expect(steps.find(({ id }) => id === 'channels')?.completed).toBe(true)
    expect(steps.find(({ id }) => id === 'podcasts')?.completed).toBe(true)
  })
})
