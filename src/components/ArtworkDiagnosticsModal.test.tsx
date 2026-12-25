import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ArtworkDiagnosticsModal } from './ArtworkDiagnosticsModal'

vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./Toast', () => ({ useToast: () => vi.fn() }))
vi.mock('../state/profiles', () => ({useProfiles:()=>({getProfileOwnershipSnapshot:()=>null,isKidsMode:false}),isProfileStoreMutationAllowed:()=>false}))
vi.mock('../state/customArtwork', () => ({ getCustomArtwork: () => null, saveCustomArtwork: vi.fn(), deleteCustomArtwork: vi.fn(), readCustomArtworkStorage: () => ({status:'ready',records:{},legacyCount:0}), recheckCustomArtworkStorage:vi.fn() }))
vi.mock('../data/artworkEngine', async (importOriginal) => ({ ...(await importOriginal<typeof import('../data/artworkEngine')>()), artworkEngine: { getArtwork: () => null, findArtwork: () => null, subscribeArtwork: () => () => {} } }))
vi.mock('../lib/artworkResolver', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/artworkResolver')>()), resolveArtwork: () => ({ src: null, provider: 'none', aspectRatio: '2:3', attribution: null, diagnostics: null }) }))
vi.mock('../data/mediaAssetModel', () => ({ classifyMediaKind: () => 'movie' }))
vi.mock('../lib/native', () => ({
  getArtworkFailure: () => ({ reason: 'authentication-required', retryAfterMs: 8_000 }),
  getArtworkFailureForItem: () => null,
  inNativeShell: () => true,
  loadCachedArtwork: vi.fn(),
  retryArtworkForItem: vi.fn(),
}))

describe('ArtworkDiagnosticsModal', () => {
  it('shows the safe failure reason, retry timing and recovery action', () => {
    const html = renderToStaticMarkup(
      <ArtworkDiagnosticsModal open onClose={vi.fn()} itemRef="movie:test" title="Test film" currentUrl="https://art.example/poster.jpg?token=secret" />,
    )

    expect(html).toContain('The image host requires authentication.')
    expect(html).toContain('retry in 8s')
    expect(html).toContain('Retry now')
    expect(html).not.toContain('token=secret')
  })

  it('keeps the closed modal renderable', () => {
    expect(() => renderToStaticMarkup(<ArtworkDiagnosticsModal open={false} onClose={vi.fn()} title="Test film" />)).not.toThrow()
  })
})
