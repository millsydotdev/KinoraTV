// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DownloadsModal } from './DownloadsModal'
import { BackgroundTaskProvider, BackgroundTaskTrigger } from './BackgroundTaskCenter'
import { ProfileProvider } from '../state/profiles'
import type { DownloadItem } from '../lib/native'

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  isTauri: () => true,
  invoke: invokeMock,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const base = {
  id: 'integration-download-1', url: 'https://fixture.invalid/movie.mp4', title: 'Fixture Movie',
  kind: 'movie', extension: 'mp4', artworkUrl: null, downloadedBytes: 20, totalBytes: 100,
  speedBps: 5, etaSeconds: 16, errorMessage: 'Previous transfer failed',
  filePath: null, createdAt: 1, completedAt: null,
}

describe('Downloads to Task Center through the production native adapter', () => {
  let root: Root
  let host: HTMLDivElement
  let oldIsTauri: unknown
  let oldFetch: typeof fetch
  let oldStorage: Array<[string, string]>

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    oldIsTauri = (globalThis as { isTauri?: unknown }).isTauri
    oldFetch = globalThis.fetch
    oldStorage = Array.from({ length: localStorage.length }, (_, index) => {
      const key = localStorage.key(index)!
      return [key, localStorage.getItem(key)!]
    })
    ;(globalThis as { isTauri?: boolean }).isTauri = true
    globalThis.fetch = vi.fn() as unknown as typeof fetch
    invokeMock.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    if (oldIsTauri === undefined) delete (globalThis as { isTauri?: unknown }).isTauri
    else (globalThis as { isTauri?: unknown }).isTauri = oldIsTauri
    globalThis.fetch = oldFetch
    for (const key of Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)) localStorage.removeItem(key)
    for (const [key, value] of oldStorage) localStorage.setItem(key, value)
  })

  it('carries a correlated native retry receipt and readback into the real profile Task Center', async () => {
    const failed: DownloadItem = { ...base, status: 'failed', errorMessage: 'Previous transfer failed' }
    const downloading: DownloadItem = { ...base, status: 'downloading', errorMessage: null }
    let current: DownloadItem = failed
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'load_podcast_profile') return null
      if (command === 'save_podcast_profile') return true
      if (command === 'get_download_storage_capacity') return { status: 'unsupported' }
      if (command === 'get_downloads') return [current]
      if (command === 'resume_download') { current = downloading; return downloading }
      throw new Error(`Unexpected synthetic IPC command: ${command}`)
    })

    await act(async () => root.render(
      <ProfileProvider>
        <BackgroundTaskProvider>
          <DownloadsModal open onClose={() => {}} />
          <BackgroundTaskTrigger />
        </BackgroundTaskProvider>
      </ProfileProvider>,
    ))
    expect(host.querySelector('.download-status-badge')?.textContent).toBe('Failed')

    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Retry download Fixture Movie"]')!.click())
    expect(invokeMock.mock.calls
      .filter(([command]) => command === 'get_downloads' || command === 'get_download_storage_capacity' || command === 'resume_download')
      .map(([command, args]) => [command, args])).toEqual([
      ['get_downloads', undefined],
      ['get_download_storage_capacity', undefined],
      ['resume_download', { id: 'integration-download-1' }],
      ['get_downloads', undefined],
    ])
    expect(host.querySelector('.download-status-badge')?.textContent).toBe('Downloading')
    expect(host.querySelector('[aria-label="Download progress for Fixture Movie"]')?.getAttribute('aria-valuenow')).toBe('20')

    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    const task = host.querySelector('.ds-task-item')!
    expect(task.textContent).toContain('Retry download')
    expect(task.textContent).toContain('Done')
    expect(task.textContent).toContain('Download in progress.')
    expect(task.textContent).not.toContain('Failed')
    expect(task.textContent).not.toContain('Not confirmed')
    const receiptKey = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
      .find((key) => key.startsWith('kinora.task_receipt.v1.'))
    expect(receiptKey).toBeTruthy()
    const receipt = JSON.parse(localStorage.getItem(receiptKey!)!)
    expect(receipt).toMatchObject({ kind: 'download-retry', status: 'completed', profileId: 'default' })
    expect(JSON.stringify(receipt)).not.toContain('fixture.invalid')
    expect(JSON.stringify(receipt)).not.toContain('Fixture Movie')
  })
})
