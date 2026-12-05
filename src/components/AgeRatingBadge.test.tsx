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

  const bbfcCases: [string, string][] = [
    ['U', '/assets/ratings/bbfc/u.svg'],
    ['PG', '/assets/ratings/bbfc/pg.svg'],
    ['12A', '/assets/ratings/bbfc/12a.svg'],
    ['12', '/assets/ratings/bbfc/12.svg'],
    ['15', '/assets/ratings/bbfc/15.svg'],
    ['18', '/assets/ratings/bbfc/18.svg'],
  ]

  for (const [rating, expectedSrc] of bbfcCases) {
    it(`renders official BBFC asset for ${rating}`, async () => {
      await act(async () => {
        root.render(<AgeRatingBadge rating={rating} system="bbfc" />)
      })
      const img = host.querySelector('img')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).toBe(expectedSrc)
      expect(img?.className).toContain('age-rating-bbfc')
    })
  }

  const mpaCases: [string, string][] = [
    ['G', '/assets/ratings/mpa/g.svg'],
    ['PG', '/assets/ratings/mpa/pg.svg'],
    ['PG-13', '/assets/ratings/mpa/pg-13.svg'],
    ['R', '/assets/ratings/mpa/r.svg'],
    ['NC-17', '/assets/ratings/mpa/nc-17.svg'],
  ]

  for (const [rating, expectedSrc] of mpaCases) {
    it(`renders official MPA asset for ${rating}`, async () => {
      await act(async () => {
        root.render(<AgeRatingBadge rating={rating} system="mpa" />)
      })
      const img = host.querySelector('img')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).toBe(expectedSrc)
      expect(img?.className).toContain('age-rating-mpa')
    })
  }

  it('renders TV parental guidelines as accessible badge text', async () => {
    await act(async () => {
      root.render(<AgeRatingBadge rating="TV-14" />)
    })
    const span = host.querySelector('.age-rating-tv')
    expect(span).not.toBeNull()
    expect(span?.textContent).toBe('TV-14')
  })

  it('omits ambiguous PG when the classification system is not supplied', async () => {
    await act(async () => {
      root.render(<AgeRatingBadge rating="PG" />)
    })
    expect(host.innerHTML).toBe('')
  })

  it('does not infer an official BBFC mark from an unsourced classification value', async () => {
    await act(async () => {
      root.render(<AgeRatingBadge rating="12A" />)
    })
    expect(host.innerHTML).toBe('')
  })

  it('omits TV-prefixed strings that are not official TV Parental Guidelines ratings', async () => {
    await act(async () => {
      root.render(<AgeRatingBadge rating="TV-999" />)
    })
    expect(host.innerHTML).toBe('')
  })

  it('omits unverified or unknown classifications instead of fabricating badges', async () => {
    await act(async () => {
      root.render(<AgeRatingBadge rating="UNRATED-CUSTOM" />)
    })
    expect(host.innerHTML).toBe('')
  })
})
