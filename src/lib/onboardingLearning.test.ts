// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { clearGuidedTourProgress, HELP_ARTICLES, loadGuidedTourProgress, saveGuidedTourProgress, searchHelpArticles } from './onboardingLearning'

describe('Help and Learning Centre content', () => {
  it('keeps guided tour progress resumable and isolated by profile', () => {
    saveGuidedTourProgress('profile_a', 'getting-started', { step: 2, status: 'paused' })
    expect(loadGuidedTourProgress('profile_a', 'getting-started')).toEqual({ step: 2, status: 'paused' })
    expect(loadGuidedTourProgress('profile_b', 'getting-started')).toBeNull()
    expect(loadGuidedTourProgress('profile_a', 'unknown')).toBeNull()
    clearGuidedTourProgress('profile_a', 'getting-started')
    expect(loadGuidedTourProgress('profile_a', 'getting-started')).toBeNull()
  })

  it('covers the onboarding and current media families without claiming unsupported capability', () => {
    expect(HELP_ARTICLES.map(({ id }) => id)).toEqual(expect.arrayContaining([
      'getting-started', 'sources', 'live-tv', 'films-series', 'music', 'radio', 'podcasts', 'books', 'audiobooks',
      'profiles', 'appearance', 'accessibility', 'devices', 'backup', 'privacy', 'whats-new', 'tours',
    ]))
    expect(HELP_ARTICLES.find(({ id }) => id === 'audiobooks')?.summary).toContain('depend on content available')
  })

  it('matches all search terms across article titles and guidance', () => {
    expect(searchHelpArticles('xmltv guide').map(({ id }) => id)).toContain('live-tv')
    expect(searchHelpArticles('encrypted rollback').map(({ id }) => id)).toEqual(['backup'])
    expect(searchHelpArticles('nothing matches')).toEqual([])
  })
})
