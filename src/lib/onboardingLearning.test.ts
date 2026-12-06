// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { clearGuidedTourProgress, getGuidedTour, HELP_ARTICLES, loadGuidedTourProgress, saveGuidedTourProgress, searchHelpArticles } from './onboardingLearning'

describe('Help and Learning Centre content', () => {
  it('keeps guided tour progress resumable and isolated by profile', () => {
    saveGuidedTourProgress('profile_a', 'getting-started', { step: 2, status: 'paused' })
    expect(loadGuidedTourProgress('profile_a', 'getting-started')).toEqual({ step: 2, status: 'paused' })
    expect(loadGuidedTourProgress('profile_b', 'getting-started')).toBeNull()
    expect(loadGuidedTourProgress('profile_a', 'unknown')).toBeNull()
    clearGuidedTourProgress('profile_a', 'getting-started')
    expect(loadGuidedTourProgress('profile_a', 'getting-started')).toBeNull()
  })

  it('builds the first-run tour around only the selected media areas', () => {
    const tour = getGuidedTour('first-run', ['tv', 'podcasts'])
    expect(tour?.steps.map(({ id }) => id)).toEqual([
      'home', 'search', 'open-tv', 'explore-tv', 'open-podcasts', 'explore-podcasts', 'help',
    ])
    expect(getGuidedTour('first-run', [])?.steps.map(({ id }) => id)).toEqual(['home', 'search', 'help'])
  })

  it('guides selected media areas to useful controls instead of their page headings', () => {
    const steps = getGuidedTour('first-run', ['tv', 'films', 'music', 'radio', 'podcasts', 'books', 'audiobooks'])?.steps
    const targets = Object.fromEntries(steps?.filter(({ id }) => id?.startsWith('explore-')).map(({ id, targets }) => [id, targets]) ?? [])

    expect(targets).toMatchObject({
      'explore-tv': ['[data-tour="live-filter"]'],
      'explore-films': ['[data-tour="movies-search"]', '[data-tour="global-search"]'],
      'explore-music': ['[data-tour="media-search"]'],
      'explore-radio': ['[data-tour="radio-custom"]'],
      'explore-podcasts': ['[data-tour="podcast-feed"]'],
      'explore-books': ['[data-tour="book-open"]'],
      'explore-audiobooks': ['[data-tour="media-search"]'],
    })
  })

  it('does not resume a dynamic first-run tour after its selected interests change', () => {
    saveGuidedTourProgress('profile_a', 'first-run', { step: 2, status: 'paused', context: 'tv,podcasts' })
    expect(loadGuidedTourProgress('profile_a', 'first-run', 'tv,podcasts')?.step).toBe(2)
    expect(loadGuidedTourProgress('profile_a', 'first-run', 'books')).toBeNull()
  })

  it('covers the onboarding and current media families without claiming unsupported capability', () => {
    expect(HELP_ARTICLES.map(({ id }) => id)).toEqual(expect.arrayContaining([
      'getting-started', 'sources', 'live-tv', 'films-series', 'music', 'radio', 'podcasts', 'books', 'audiobooks',
      'profiles', 'appearance', 'accessibility', 'devices', 'backup', 'privacy', 'whats-new', 'first-run-tour', 'tours',
    ]))
    expect(HELP_ARTICLES.find(({ id }) => id === 'audiobooks')?.summary).toContain('depend on content available')
  })

  it('matches all search terms across article titles and guidance', () => {
    expect(searchHelpArticles('xmltv guide').map(({ id }) => id)).toContain('live-tv')
    expect(searchHelpArticles('encrypted rollback').map(({ id }) => id)).toEqual(['backup'])
    expect(searchHelpArticles('nothing matches')).toEqual([])
  })
})
