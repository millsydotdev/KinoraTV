// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaServerModal } from './MediaServerModal'
import { ToastContext } from './Toast'
import { mediaServerManager, type MediaServerConfig } from '../lib/mediaServer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const server: MediaServerConfig = {
  id: 'catalogue-test-server', serverType: 'jellyfin', name: 'Fixture server',
  url: 'https://fixture.test', authToken: '', userId: 'fixture-user',
}

describe('MediaServerModal sync outcomes', () => {
  let host: HTMLDivElement
  let root: Root
  const toast = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    toast.mockClear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  const mount = async (config: MediaServerConfig) => {
    await mediaServerManager.saveServer(config)
    await act(async () => {
      root.render(
        <ToastContext.Provider value={toast}>
          <MediaServerModal open onClose={() => undefined} />
        </ToastContext.Provider>,
      )
    })
  }

  const sync = async () => {
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Sync')!
    await act(async () => button.click())
  }

  it('reports a skipped music-only sync and suppresses a misleading legacy timestamp', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ Items: [{ Id: 'music', Name: 'Fixture Music', CollectionType: 'music' }] }),
    }))
    await mount({
      ...server,
      lastConnected: '2026-01-01T00:00:00.000Z',
      libraries: [{ id: 'music', name: 'Fixture Music', kind: 'music' }],
    })

    await sync()

    expect(host.textContent).toContain('No movie or series libraries found')
    expect(host.textContent).not.toContain('Last successful video sync')
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Sync skipped.'))
    expect(toast).not.toHaveBeenCalledWith(expect.stringMatching(/^Synced/))
  })

  it('treats a video library that returned zero items as a real sync', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ Items: [] }) }))
    await mount({ ...server, libraries: [{ id: 'films', name: 'Fixture Films', kind: 'movies' }] })

    await sync()

    expect(host.textContent).toContain('Last successful video sync')
    expect(host.textContent).toContain('0 cached video items')
    expect(toast).toHaveBeenCalledWith('Video libraries synced. No films or series were found.')
  })
})
