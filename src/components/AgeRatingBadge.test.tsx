// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgeRatingBadge, TitleClassificationBadge, MediaServerCommunityScore, ratingSystemFromSource } from './AgeRatingBadge'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('AgeRatingBadge', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('keeps authored sample labels visible and never claims an authority', () => {
    act(() => root.render(<TitleClassificationBadge display={{ rating: '15', system: 'auto', origin: 'authored-sample' }} />))
    const badge = host.querySelector('.age-rating-badge')
    expect(badge?.textContent).toBe('Sample content rating: 15')
    expect(badge?.getAttribute('aria-label')).toBe('Sample content rating: 15')
    expect(host.querySelector('img, svg')).toBeNull()
  })

  it('renders no title badge without a display descriptor', () => {
    act(() => root.render(<TitleClassificationBadge display={null} />))
    expect(host.innerHTML).toBe('')
  })

  it.each(['U', 'PG', '12A', '12', '15', '18'])('does not render explicitly identified BBFC %s without a licence', (rating) => {
    act(() => root.render(<AgeRatingBadge rating={rating} system="bbfc" />))
    expect(host.innerHTML).toBe('')
  })

  it.each([[' pg ', 'PG'], ['15', '15'], ['nc-17', 'NC-17'], ['TV-14', 'TV-14'], ['TV-Y7-FV', 'TV-Y7-FV']])(
    'renders source rating %s as neutral and accessible text',
    (rating, display) => {
      act(() => root.render(<AgeRatingBadge rating={rating} />))
      const badge = host.querySelector('.age-rating-badge')
      expect(badge?.textContent).toBe(display)
      expect(badge?.getAttribute('aria-label')).toBe(`Source rating (territory/authority not reported): ${display}`)
      expect(badge?.getAttribute('title')).toBe(`Source rating (territory/authority not reported): ${display}`)
      expect(host.querySelector('img, svg')).toBeNull()
      expect(host.textContent).not.toMatch(/BBFC|MPA|certified/i)
    },
  )

  it.each(['12A', 'TV-999', 'UNRATED-CUSTOM', '', '8.9', '15+', 'TV MA?'])('does not invent a rating for %s', (rating) => {
    act(() => root.render(<AgeRatingBadge rating={rating} />))
    expect(host.innerHTML).toBe('')
  })

  it('does not treat a TV code as an MPA movie rating', () => {
    act(() => root.render(<AgeRatingBadge rating="TV-14" system="mpa" />))
    expect(host.innerHTML).toBe('')
  })
  it.each(['BBFC','British Board of Film Classification','Unknown provider system'])('does not disclose restricted/unrecognized explicit source authority %s', system => {
    act(()=>root.render(<AgeRatingBadge rating="15" system={ratingSystemFromSource(system)} showSourceLabel />))
    expect(host.querySelector('.age-rating-badge')).toBeNull()
  })
  it('keeps unattributed legacy age data visibly neutral and recognized explicit source authority distinct',()=>{
    act(()=>root.render(<><AgeRatingBadge rating="15" system={ratingSystemFromSource(null)} showSourceLabel/><AgeRatingBadge rating="PG" system={ratingSystemFromSource('MPAA')} showSourceLabel/><AgeRatingBadge rating="TV-14" system={ratingSystemFromSource('US TV Parental Guidelines')} showSourceLabel/></>))
    expect([...host.querySelectorAll('.age-rating-badge')].map(x=>x.textContent)).toEqual(['Source rating (territory/authority not reported): 15','Source US MPA rating: PG','Source US TV rating: TV-14'])
    expect(host.querySelector('img,svg')).toBeNull()
  })
  it('does not imply a series-wide declaration is the selected episode rating',()=> {
    act(()=>root.render(<AgeRatingBadge rating="15" scope="series" />))
    expect(host.textContent).toBe('Series source rating (territory/authority not reported): 15')
  })
  it('displays a community score separately, never as an age badge',()=>{
    act(()=>root.render(<MediaServerCommunityScore score="7" />))
    expect(host.textContent).toBe('Community score: 7')
    expect(host.querySelector('.age-rating-badge')).toBeNull()
    act(()=>root.render(<MediaServerCommunityScore score="7" source="plex" />))
    expect(host.textContent).toBe('Source score: 7')
    act(()=>root.render(<MediaServerCommunityScore score="15" />))
    expect(host.textContent).toBe('')
  })

})
