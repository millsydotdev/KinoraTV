import { describe, expect, it } from 'vitest'
import { exportPortableMediaServers, planPortableMediaServerRestore } from './portableMediaServerBackup'

describe('portable encrypted media-server configurations', () => {
  const owner = { id: 'owner', serverType: 'jellyfin', name: 'Owned Server', url: 'https://owner.invalid', authToken: 'authored-local-token',
    userId: 'account-a', username: 'author', clientIdentifier: 'client-a', lastConnected: '2026-12-01', libraries: [{ id: 'local-cache' }], transcodeQuality: '1080p' }
  const peer = { id: 'peer', serverType: 'emby', name: 'Peer', url: 'https://peer.invalid', authToken: 'authored-peer-token' }
  it('exports a strict portable shape rather than tokens or protected placeholders', () => {
    const actual = exportPortableMediaServers([{ ...owner, password: 'fake-secret', extra: { token: 'unknown-secret' } }])
    expect(actual).toEqual([{ id: 'owner', serverType: 'jellyfin', name: 'Owned Server', url: 'https://owner.invalid/',
      userId: 'account-a', username: 'author', clientIdentifier: 'client-a', transcodeQuality: '1080p' }])
    expect(exportPortableMediaServers([{ ...owner, url: 'https://user:pass@owner.invalid' }])).toBeNull()
    expect(exportPortableMediaServers([{ ...owner, url: 'https://owner.invalid?api_key=authored' }])).toBeNull()
    expect(exportPortableMediaServers([owner, owner])).toBeNull()
  })
  it('refuses reuse of an existing connection ID with a different endpoint or account', () => {
    const local = [owner, peer]
    for (const changed of [{ url: 'https://other.invalid' }, { userId: 'account-b' }, { clientIdentifier: 'client-b' }]) {
      expect(planPortableMediaServerRestore([{ ...owner, ...changed }], local)).toEqual({ ok: false, reason: 'conflict' })
    }
    expect(planPortableMediaServerRestore([{ ...owner, authToken: '[PROTECTED]' }], local)).toEqual({ ok: true, servers: local, added: 0 })
  })
  it('keeps existing rows and assigns new unconnected configurations fresh IDs without incoming credentials or library cache', () => {
    const incoming = { ...owner, id: 'incoming', url: 'https://new.invalid', authToken: '[PROTECTED]', password: 'fake-secret' }
    const result = planPortableMediaServerRestore([incoming], [owner, peer], () => 'fresh-id')
    expect(result).toEqual({ ok: true, servers: [owner, peer, { id: 'fresh-id', serverType: 'jellyfin', name: 'Owned Server',
      url: 'https://new.invalid/', authToken: '', requiresReauthentication: true, transcodeQuality: '1080p' }], added: 1 })
  })
})
