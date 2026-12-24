// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { DiscoverScreen } from './DiscoverScreen'
import { GenreBrowseScreen } from './GenreBrowseScreen'
import { GenreArtworkSettings } from '../components/GenreArtworkSettings'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  localStorage.clear()
})

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount()
    })
  }
  root = null
  if (host) {
    host.remove()
    host = null
  }
})

describe('Genre System Screens & UI Acceptance Suite', () => {
  it('renders DiscoverScreen with parent genre grid, hero banner and format selector', async () => {
    await act(async () => {
      root!.render(
        <StoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={['/discover']}>
              <Routes>
                <Route path="/discover" element={<DiscoverScreen />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </StoreProvider>,
      )
    })

    const title = host?.querySelector('.page-header h1')
    expect(title?.textContent).toBe('Discover')

    // Keyboard navigable format selector
    const pills = host?.querySelectorAll('[role="tablist"][aria-label="Discovery categories"] [role="tab"]')
    expect(pills?.length).toBeGreaterThanOrEqual(5)

    // Genre cards in the grid
    const cards = host?.querySelectorAll('.genre-card')
    expect(cards?.length).toBeGreaterThanOrEqual(10)

    // Featured Hero Banner
    const banner = host?.querySelector('.genre-hero-banner')
    expect(banner).not.toBeNull()
  })

  it('carries a selected Discover format through genre, subgenre and return links', async () => {
    await act(async () => {
      root!.render(
        <StoreProvider initialDemo={true}>
          <ToastProvider>
            <MemoryRouter initialEntries={['/discover?type=movies']}>
              <Routes>
                <Route path="/discover" element={<DiscoverScreen />} />
                <Route path="/genres/:genreId" element={<GenreBrowseScreen />} />
                <Route path="/genres/:genreId/:subgenreId" element={<GenreBrowseScreen />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </StoreProvider>,
      )
    })
    const scienceFiction = host!.querySelector<HTMLAnchorElement>('a[aria-label="Browse Science Fiction genre"]')!
    expect(scienceFiction.getAttribute('href')).toBe('/genres/science-fiction?type=movies')
    await act(async () => scienceFiction.click())
    expect(host!.querySelector('button[aria-pressed="true"]')?.textContent).toContain('Movies')
    const subgenre = host!.querySelector<HTMLAnchorElement>('nav[aria-label="Subgenres navigation"] a[href*="cyberpunk"]')!
    expect(subgenre.getAttribute('href')).toBe('/genres/science-fiction/scifi-cyberpunk?type=movies')
    await act(async () => subgenre.click())
    expect(host!.querySelector('.genre-hero-title')?.textContent).toBe('Cyberpunk')
    expect(host!.querySelector('button[aria-pressed="true"]')?.textContent).toContain('Movies')
    const back = host!.querySelector<HTMLAnchorElement>('a[href="/discover?type=movies"]')!
    await act(async () => back.click())
    expect(host!.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Movies')
  })

  it('discloses inherited Martial Arts art on the actual browse screen and settings card', async () => {
    await act(async () => root!.render(
      <StoreProvider><ToastProvider>
        <MemoryRouter initialEntries={['/genres/action/action-martial-arts']}>
          <Routes><Route path="/genres/:genreId/:subgenreId" element={<GenreBrowseScreen />} /></Routes>
          <GenreArtworkSettings />
        </MemoryRouter>
      </ToastProvider></StoreProvider>
    ))
    expect(host!.querySelector('.genre-hero-title')?.textContent).toBe('Martial Arts')
    expect(host!.querySelector('[data-testid="genre-artwork-provenance"]')?.textContent).toBe('Inherited from Action')
    expect(host!.querySelector('.genre-hero-banner-bg')?.getAttribute('src')).toBe('/art/genres/action.jpg')
    const card = Array.from(host!.querySelectorAll('.genre-settings-card')).find(el =>
      el.querySelector('.genre-settings-card-title')?.textContent === 'Martial Arts')
    expect(card?.querySelector('.genre-settings-provenance')?.textContent).toBe('Inherited from Action')
  })

  it.each([
    { route: '/genres/action/action-martial-arts?type=movies', custom: false },
    { route: '/genres/action-martial-arts?type=movies', custom: false },
    { route: '/genres/action/action-martial-arts?type=movies', custom: true },
    { route: '/genres/action-martial-arts?type=movies', custom: true },
  ])('uses the inherited artwork owner current name on $route (custom=$custom)', async ({ route, custom }) => {
    const renamedParent = 'Action Adventure Cinema'
    const parentArt = custom ? '/art/genres/cyberpunk.jpg' : '/art/genres/action.jpg'
    const expectedLabel = `${custom ? 'Inherited custom art from' : 'Inherited from'} ${renamedParent}`
    localStorage.setItem('kinora.genreCustomizations.v1', JSON.stringify({
      version: 1,
      customNames: { action: renamedParent },
      customArtwork: custom ? { action: { landscape: parentArt } } : {},
    }))
    await act(async () => root!.render(
      <StoreProvider><ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/genres/:genreId" element={<GenreBrowseScreen />} />
            <Route path="/genres/:genreId/:subgenreId" element={<GenreBrowseScreen />} />
          </Routes>
          <GenreArtworkSettings />
        </MemoryRouter>
      </ToastProvider></StoreProvider>
    ))
    expect(host!.querySelector('.genre-hero-title')?.textContent).toBe('Martial Arts')
    expect(host!.querySelector('.genre-hero-kicker')?.textContent).toBe(`Subgenre of ${renamedParent}`)
    expect(host!.querySelector('.genre-hero-banner-overlay a[href="/genres/action?type=movies"]')?.textContent).toBe(renamedParent)
    expect(host!.querySelector('[data-testid="genre-artwork-provenance"]')?.textContent).toBe(expectedLabel)
    expect(host!.querySelector('.genre-hero-banner-bg')?.getAttribute('src')).toBe(parentArt)
    const card = Array.from(host!.querySelectorAll('.genre-settings-card')).find(el =>
      el.querySelector('.genre-settings-card-title')?.textContent === 'Martial Arts')
    expect(card?.querySelector('.genre-settings-provenance')?.textContent).toBe(expectedLabel)
  })

  it.each([
    '/genres/action/scifi-cyberpunk',
    '/genres/action/unknown-child',
  ])('refuses an unknown or mismatched nested genre owner on %s', async (route) => {
    await act(async () => root!.render(
      <StoreProvider><ToastProvider>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/genres/:genreId/:subgenreId" element={<GenreBrowseScreen />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider></StoreProvider>
    ))
    expect(host!.querySelector('.page-header h1')?.textContent).toBe('Genre Not Found')
    expect(host!.querySelector('.genre-hero-banner-bg')).toBeNull()
    expect(host!.querySelector('[data-testid="genre-artwork-provenance"]')).toBeNull()
  })

  it('renders GenreBrowseScreen for a canonical parent genre with subgenre chips and sorting', async () => {
    await act(async () => {
      root!.render(
        <StoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={['/genres/science-fiction']}>
              <Routes>
                <Route path="/genres/:genreId" element={<GenreBrowseScreen />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </StoreProvider>,
      )
    })

    const heading = host?.querySelector('.genre-hero-title')
    expect(heading?.textContent).toBe('Science Fiction')

    // Subgenres navigation row pills
    const subChips = host?.querySelectorAll('.streaming-nav-pill')
    expect(subChips?.length).toBeGreaterThan(0)

    // Description
    const desc = host?.querySelector('.genre-hero-desc')
    expect(desc?.textContent).toContain('futuristic science')

    // Controls
    const sortSelect = host?.querySelector('select[aria-label="Sort media within genre"]')
    expect(sortSelect).not.toBeNull()
  })

  it('renders GenreBrowseScreen with breadcrumbs when browsing a specific subgenre', async () => {
    await act(async () => {
      root!.render(
        <StoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={['/genres/science-fiction/scifi-cyberpunk']}>
              <Routes>
                <Route path="/genres/:genreId/:subgenreId" element={<GenreBrowseScreen />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </StoreProvider>,
      )
    })

    const heading = host?.querySelector('.genre-hero-title')
    expect(heading?.textContent).toBe('Cyberpunk')

    // Breadcrumb navigation back to parent genre
    const parentBreadcrumb = host?.querySelector('a[href="/genres/science-fiction"]')
    expect(parentBreadcrumb?.textContent).toContain('Science Fiction')
  })

  it('renders GenreArtworkSettings management panel with live classifier and mappings', async () => {
    await act(async () => {
      root!.render(
        <StoreProvider>
          <ToastProvider>
            <MemoryRouter>
              <GenreArtworkSettings />
            </MemoryRouter>
          </ToastProvider>
        </StoreProvider>,
      )
    })

    // Header content
    expect(host?.textContent).toContain('Live Normalisation Classifier Test')
    expect(host?.textContent).toContain('Provider Category Normalisation & Mappings')

    // Live classifier sandbox
    const testInput = host?.querySelector('#genre-mapping-test-input') as HTMLInputElement
    expect(testInput).not.toBeNull()

    // Test typing a classification
    await act(async () => {
      testInput.value = 'Police Drama'
      testInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // Classification result pill
    expect(host?.textContent).toContain('Crime')

    // Genre items in the cards
    const cards = host?.querySelectorAll('.genre-settings-card')
    expect(cards?.length).toBeGreaterThan(0)
  })
})
