// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgeRatingBadge } from './AgeRatingBadge'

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
      expect(badge?.getAttribute('aria-label')).toBe(`Source rating: ${display}`)
      expect(badge?.getAttribute('title')).toBe(`Source rating: ${display}`)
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
})
