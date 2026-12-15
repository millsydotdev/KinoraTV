// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { clearGuidedTourProgress, getGuidedTour, GUIDED_TOURS, HELP_ARTICLES, loadGuidedTourProgress, saveGuidedTourProgress, searchHelpArticles } from './onboardingLearning'

describe('Help and Learning Centre content', () => {
  beforeEach(() => localStorage.clear())

  it('offers deliberate restore guidance without borrowing first-run progress', () => {
    const article = searchHelpArticles('restore guidance').find(({ id }) => id === 'restore-guidance-tour')
    expect(article).toMatchObject({ action: 'tour', tourId: 'restore-guidance' })
    const tour = getGuidedTour('restore-guidance', ['films'])!
    expect(tour.steps.map(({ id, interaction, route, targets, nextRoute }) => [id, interaction, route, targets, nextRoute])).toEqual([
      ['prepare-restore', 'information', '/settings/data', ['#set-restore-from-backup'], undefined],
      ['review-restore', 'information', '/settings/data', ['#set-restore-encrypted-vault'], undefined],
    ])
    const earlier = { step: 0, stepId: 'quick-home', status: 'paused' } as const
    saveGuidedTourProgress('owner', 'first-run-quick', earlier)
    saveGuidedTourProgress('owner', tour.id, { step: 1, stepId: 'review-restore', status: 'paused' })
    expect(loadGuidedTourProgress('owner', 'first-run-quick', undefined, ['quick-home', 'quick-help'])).toEqual(earlier)
    expect(loadGuidedTourProgress('owner', tour.id, undefined, ['prepare-restore', 'review-restore'])?.stepId).toBe('review-restore')
    expect(loadGuidedTourProgress('guest', tour.id)).toBeNull()
  })

  it('keeps guided tour progress resumable and isolated by profile', () => {
    const stepIds = ['open-sources', 'add-source', 'choose-source-type', 'choose-look']
    saveGuidedTourProgress('profile_a', 'getting-started', { step: 2, stepId: stepIds[2], status: 'paused' })
    expect(loadGuidedTourProgress('profile_a', 'getting-started', undefined, stepIds)).toEqual({ step: 2, stepId: stepIds[2], status: 'paused' })
    expect(loadGuidedTourProgress('profile_b', 'getting-started')).toBeNull()
    expect(loadGuidedTourProgress('profile_a', 'unknown')).toBeNull()
    clearGuidedTourProgress('profile_a', 'getting-started')
    expect(loadGuidedTourProgress('profile_a', 'getting-started')).toBeNull()
  })

  it('preserves skipped, deferred, and paused tour states independently per profile', () => {
    const stepIds = getGuidedTour('getting-started')!.steps.map(({ id }) => id!)
    const progress = [
      ['profile_skip', 1, 'skipped'],
      ['profile_defer', 2, 'deferred'],
      ['profile_pause', 3, 'paused'],
    ] as const

    for (const [profileId, step, status] of progress) {
      saveGuidedTourProgress(profileId, 'getting-started', { step, stepId: stepIds[step], status })
    }

    for (const [profileId, step, status] of progress) {
      expect(loadGuidedTourProgress(profileId, 'getting-started', undefined, stepIds)).toMatchObject({ step, stepId: stepIds[step], status })
    }
    expect(loadGuidedTourProgress('profile_other', 'getting-started', undefined, stepIds)).toBeNull()
  })

  it('preserves a valid replay origin without replacing a resumable state', () => {
    const steps = getGuidedTour('live-tv')!.steps.map((step) => step.id!)
    saveGuidedTourProgress('profile_a', 'live-tv', { step: 1, stepId: steps[1], status: 'paused', replayOf: 'skipped' })
    expect(loadGuidedTourProgress('profile_a', 'live-tv', undefined, steps)).toEqual({
      step: 1, stepId: steps[1], status: 'paused', replayOf: 'skipped',
    })
    localStorage.setItem('kinora.guided_tour.v2.profile_a.live-tv', JSON.stringify({
      step: 1, stepId: steps[1], status: 'deferred', replayOf: 'in_progress',
    }))
    expect(loadGuidedTourProgress('profile_a', 'live-tv', undefined, steps)).toEqual({
      step: 1, stepId: steps[1], status: 'deferred',
    })
    expect(loadGuidedTourProgress('profile_b', 'live-tv', undefined, steps)).toBeNull()
  })

  it('builds the first-run tour around only the selected media areas', () => {
    const tour = getGuidedTour('first-run', ['tv', 'podcasts'])
    expect(tour?.steps.map(({ id }) => id)).toEqual([
      'home', 'search', 'open-tv', 'explore-tv', 'open-podcasts', 'explore-podcasts', 'help',
    ])
    expect(getGuidedTour('first-run', [])?.steps.map(({ id }) => id)).toEqual(['home', 'search', 'help'])
  })

  it('declares navigation and deliberate-action boundaries for the complete tour registry', () => {
    const interests = ['tv', 'films', 'music', 'radio', 'podcasts', 'books', 'audiobooks'] as const
    const subsets = Array.from({ length: 2 ** interests.length }, (_, mask) => interests.filter((_, index) => (mask & (1 << index)) !== 0))
    const routes = new Set(['/', '/sources', '/sources/add', '/settings/appearance', '/settings/data', '/live', '/library', '/books', '/setup', '/movies', '/music', '/radio', '/podcasts', '/audiobooks', '/help'])
    for (const selection of subsets) {
      for (const { id } of GUIDED_TOURS) {
        const tour = getGuidedTour(id, selection)!
        expect(new Set(tour.steps.map((step) => step.id)).size).toBe(tour.steps.length)
        for (const step of tour.steps) {
          expect(step.id).toBeTruthy()
          expect(routes.has(step.route)).toBe(true)
          expect(['information', 'explore', 'navigate', 'activate']).toContain(step.interaction)
          if (step.interaction === 'navigate') {
            expect(routes.has(step.nextRoute!)).toBe(true)
          } else {
            expect(step.nextRoute).toBeUndefined()
          }
          if (step.interaction === 'activate') {
            if (id === 'live-tv') {
              expect([step.id, step.route, step.targets]).toEqual(['try-channel', '/live', ['[data-tour="live-channel"]']])
            } else {
              expect(id).toMatch(/^setup-step-/)
              expect([step.route, step.targets]).toEqual(['/setup', ['[data-tour="setup-current-action"]']])
            }
          }
        }
      }
    }
  })

  it('registers a Library tour for the existing Watchlist and Favourites tabs', () => {
    const tour = getGuidedTour('library-basics')!
    expect(tour.steps.map(({ id, interaction, route }) => [id, interaction, route])).toEqual([
      ['library-watchlist', 'explore', '/library'],
      ['library-favourites', 'explore', '/library'],
    ])
    expect(HELP_ARTICLES.some(({ id, tourId }) => id === 'tour-library' && tourId === tour.id)).toBe(true)
  })

  it('guides Books through the real local chooser and saved shelf without performing either action', () => {
    const tour = getGuidedTour('books-basics')!
    expect(tour.steps.map(({ id, interaction, route }) => [id, interaction, route])).toEqual([
      ['open-local-book', 'explore', '/books'],
      ['find-saved-book', 'explore', '/books'],
    ])
    expect(tour.steps[1]?.fallbackDescription).toContain('after this profile saves a book')
    expect(HELP_ARTICLES.some(({ id, tourId }) => id === 'tour-books-basics' && tourId === tour.id)).toBe(true)
  })

  it('uses the visible appearance preset for the first-run look step', () => {
    expect(getGuidedTour('getting-started')?.steps.find(({ id }) => id === 'choose-look')?.targets).toEqual(['[data-tour="appearance-product-preset"]'])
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
    const stepIds = getGuidedTour('first-run', ['tv', 'podcasts'])!.steps.map(({ id }) => id!)
    saveGuidedTourProgress('profile_a', 'first-run', { step: 2, stepId: stepIds[2], status: 'paused', context: 'tv,podcasts' })
    expect(loadGuidedTourProgress('profile_a', 'first-run', 'tv,podcasts', stepIds)?.step).toBe(2)
    expect(loadGuidedTourProgress('profile_a', 'first-run', 'books')).toBeNull()
  })

  it('migrates index-only progress and retains completed status', () => {
    localStorage.setItem('kinora.guided_tour.v1.profile_a.getting-started', JSON.stringify({ step: 2, status: 'paused' }))
    const stepIds = getGuidedTour('getting-started')!.steps.map(({ id }) => id!)
    expect(loadGuidedTourProgress('profile_a', 'getting-started', undefined, stepIds)).toEqual({ step: 2, stepId: 'choose-source-type', status: 'paused' })

    saveGuidedTourProgress('profile_a', 'getting-started', { step: 3, stepId: 'choose-look', status: 'completed' })
    expect(loadGuidedTourProgress('profile_a', 'getting-started', undefined, stepIds)?.status).toBe('completed')
    saveGuidedTourProgress('profile_b', 'getting-started', { step: 2, stepId: 'removed-step', status: 'paused' })
    expect(loadGuidedTourProgress('profile_b', 'getting-started', undefined, stepIds)).toBeNull()
  })

  it('covers the onboarding and current media families without claiming unsupported capability', () => {
    expect(HELP_ARTICLES.map(({ id }) => id)).toEqual(expect.arrayContaining([
      'getting-started', 'sources', 'live-tv', 'films-series', 'music', 'radio', 'podcasts', 'books', 'audiobooks',
      'profiles', 'appearance', 'accessibility', 'devices', 'backup', 'privacy', 'whats-new', 'first-run-tour', 'tours',
      'tour-appearance',
    ]))
    expect(HELP_ARTICLES.find(({ id }) => id === 'audiobooks')?.summary).toContain('depend on content available')
  })

  it('matches all search terms across article titles and guidance', () => {
    expect(searchHelpArticles('xmltv guide').map(({ id }) => id)).toContain('live-tv')
    expect(searchHelpArticles('encrypted rollback').map(({ id }) => id)).toEqual(['backup'])
    expect(searchHelpArticles('remote')[0]?.summary).toContain('Enter or Select')
    expect(searchHelpArticles('keyboard')[0]?.summary).toContain('Ctrl+B or Cmd+B')
    for (const spelling of ['whats new', "what's new", 'what’s new', 'version history']) {
      expect(searchHelpArticles(spelling).map(({ id }) => id)).toEqual(['whats-new'])
    }
    expect(searchHelpArticles('nothing matches')).toEqual([])
  })
})
