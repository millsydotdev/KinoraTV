import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { getGenreById } from '../data/genreTaxonomy'
import { GenreCard } from './GenreCard'

describe('GenreCard variants', () => {
  it('marks portrait cards so their artwork uses portrait geometry', () => {
    const genre = getGenreById('action')
    expect(genre).toBeDefined()
    const html = renderToStaticMarkup(<MemoryRouter><GenreCard genre={genre!} variant="portrait" /></MemoryRouter>)
    expect(html).toContain('genre-card--portrait')
  })
})
