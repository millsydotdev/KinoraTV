// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider } from '../state/profiles'
import { StoreProvider, useStore } from '../state/store'
import { BackgroundTaskProvider, BackgroundTaskTrigger, useBackgroundTasks } from './BackgroundTaskCenter'
import { ToastProvider } from './Toast'
import { useTrackedProviderRefresh } from './useTrackedProviderRefresh'

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  isTauri: () => true,
  invoke: invokeMock,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const source = { id: 'xt-fixture', name: 'Fixture provider', addedAt: 1, lastSuccess: 1, movies: 0, series: 0, connected: true, server: null, enabled: true }
const catalogue = {
  playbackPublication: 'b'.repeat(32),
  movies: [{ id: 'movie-1', name: 'Refreshed Fixture', categoryId: null, categoryName: null, year: 2024, rating: null,
    plot: null, extension: 'mp4', artworkKey: '', playbackPublication: 'b'.repeat(32) }],
  series: [], liveStreams: [], liveCategories: [], vodCategories: [], seriesCategories: [],
}

describe('Provider refresh to Task Center through the production native adapter', () => {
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

  it('keeps an admitted refresh indeterminate until production adapter receipt publishes the catalogue', async () => {
    let resolveRefresh!: (value: typeof catalogue) => void
    invokeMock.mockImplementation(async (command: string, args?: { sourceId?: string }) => {
      if (command === 'load_podcast_profile') return null
      if (command === 'save_podcast_profile') return true
      if (command === 'load_sources' || command === 'read_saved_sources_receipt') return {
        sources: [], guides: [], mappings: [], xtreamSources: [source], notice: null,
      }
      if (command === 'refresh_xtream' && args?.sourceId === source.id) {
        return new Promise<typeof catalogue>((resolve) => { resolveRefresh = resolve })
      }
      throw new Error(`Unexpected synthetic IPC command: ${command}`)
    })

    let tasks!: ReturnType<typeof useBackgroundTasks>
    let store!: ReturnType<typeof useStore>
    function Probe() { tasks = useBackgroundTasks(); store = useStore(); return null }
    function RefreshAction() {
      const { busy, run } = useTrackedProviderRefresh(source.id)
      return <button type="button" disabled={busy} onClick={() => void run()}>{busy ? 'Refreshing…' : 'Refresh provider'}</button>
    }
    await act(async () => root.render(
      <MemoryRouter>
        <ProfileProvider>
          <ToastProvider>
            <StoreProvider initialDemo={false} initialXtreamSources={[source]} initialXtreamCatalogue={{ movies: [], series: [], liveStreams: [] }}>
              <BackgroundTaskProvider><Probe /><RefreshAction /><BackgroundTaskTrigger /></BackgroundTaskProvider>
            </StoreProvider>
          </ToastProvider>
        </ProfileProvider>
      </MemoryRouter>,
    ))
    await act(async () => host.querySelector<HTMLButtonElement>('button:not(.ds-task-btn)')!.click())
    expect(invokeMock).toHaveBeenCalledWith('refresh_xtream', { sourceId: source.id })
    expect(tasks.activeTasks).toHaveLength(1)
    expect(tasks.activeTasks[0]).toMatchObject({ name: 'Refresh provider catalogue', status: 'running' })
    expect(tasks.activeTasks[0]?.progress).toBeUndefined()
    expect(host.querySelector<HTMLButtonElement>('button:not(.ds-task-btn)')?.disabled).toBe(true)

    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    const task = host.querySelector('.ds-task-item')!
    expect(task.textContent).toContain('Active')
    expect(task.querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false)
    expect(task.textContent).not.toContain('Done')

    await act(async () => resolveRefresh(catalogue))
    expect(tasks.activeTasks).toHaveLength(0)
    expect(tasks.tasks[0]).toMatchObject({ status: 'completed', result: 'Provider catalogue and channels refreshed.' })
    expect(store.xtreamCatalogue.movies).toEqual([expect.objectContaining({ id: 'movie-1', sourceId: source.id, playbackPublication: catalogue.playbackPublication })])
    expect(task.textContent).toContain('Done')
    expect(task.textContent).toContain('Provider catalogue and channels refreshed.')
  })

  it('does not publish a late refresh from a retired source owner', async () => {
    let resolveRefresh!: (value: typeof catalogue) => void
    invokeMock.mockImplementation(async (command: string, args?: { sourceId?: string }) => {
      if (command === 'load_podcast_profile') return null
      if (command === 'save_podcast_profile') return true
      if (command === 'load_sources' || command === 'read_saved_sources_receipt') return {
        sources: [], guides: [], mappings: [], xtreamSources: [source], notice: null,
      }
      if (command === 'refresh_xtream' && args?.sourceId === source.id) {
        return new Promise<typeof catalogue>((resolve) => { resolveRefresh = resolve })
      }
      throw new Error(`Unexpected synthetic IPC command: ${command}`)
    })

    let tasks!: ReturnType<typeof useBackgroundTasks>
    let store!: ReturnType<typeof useStore>
    function Probe() { tasks = useBackgroundTasks(); store = useStore(); return null }
    function RefreshAction() {
      const { busy, run } = useTrackedProviderRefresh(source.id)
      return <button type="button" disabled={busy} onClick={() => void run()}>{busy ? 'Refreshing…' : 'Refresh provider'}</button>
    }
    await act(async () => root.render(
      <MemoryRouter><ProfileProvider><ToastProvider>
        <StoreProvider initialDemo={false} initialXtreamSources={[source]} initialXtreamCatalogue={{ movies: [], series: [], liveStreams: [] }}>
          <BackgroundTaskProvider><Probe /><RefreshAction /><BackgroundTaskTrigger /></BackgroundTaskProvider>
        </StoreProvider>
      </ToastProvider></ProfileProvider></MemoryRouter>,
    ))
    await act(async () => host.querySelector<HTMLButtonElement>('button:not(.ds-task-btn)')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    const originalOwnerRevision = store.xtreamSourceRevisions[source.id] ?? 0
    await act(async () => store.toggleXtreamSource(source.id, false))
    expect(store.xtreamSources.find((row) => row.id === source.id)?.enabled).toBe(false)
    expect(store.xtreamSourceRevisions[source.id]).toBeGreaterThan(originalOwnerRevision)

    await act(async () => resolveRefresh(catalogue))
    expect(store.xtreamCatalogue.movies.some((row) => row.id === 'movie-1')).toBe(false)
    expect(tasks.activeTasks).toHaveLength(0)
    expect(tasks.tasks[0]?.status).toBe('unconfirmed')
    expect(host.querySelector('.ds-task-item')?.textContent).toContain('Not confirmed')
    expect(host.querySelector('.ds-task-item')?.textContent).not.toContain('Done')
  })

  it.each([
    { code: 'network', status: 'failed', label: 'Failed', message: 'Could not refresh this provider. Check its connection and try again.' },
    { code: 'cancelled', status: 'cancelled', label: 'Cancelled', message: 'Provider refresh cancelled.' },
  ] as const)('reports a native $code refresh outcome without false completion', async ({ code, status, label, message }) => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'load_podcast_profile') return null
      if (command === 'save_podcast_profile') return true
      if (command === 'load_sources' || command === 'read_saved_sources_receipt') return {
        sources: [], guides: [], mappings: [], xtreamSources: [source], notice: null,
      }
      if (command === 'refresh_xtream') throw { code, message: 'private fixture transport detail' }
      throw new Error(`Unexpected synthetic IPC command: ${command}`)
    })

    let tasks!: ReturnType<typeof useBackgroundTasks>
    function Probe() { tasks = useBackgroundTasks(); return null }
    function RefreshAction() {
      const { busy, run } = useTrackedProviderRefresh(source.id)
      return <button type="button" disabled={busy} onClick={() => void run()}>{busy ? 'Refreshing…' : 'Refresh provider'}</button>
    }
    await act(async () => root.render(
      <MemoryRouter><ProfileProvider><ToastProvider>
        <StoreProvider initialDemo={false} initialXtreamSources={[source]} initialXtreamCatalogue={{ movies: [], series: [], liveStreams: [] }}>
          <BackgroundTaskProvider><Probe /><RefreshAction /><BackgroundTaskTrigger /></BackgroundTaskProvider>
        </StoreProvider>
      </ToastProvider></ProfileProvider></MemoryRouter>,
    ))
    await act(async () => host.querySelector<HTMLButtonElement>('button:not(.ds-task-btn)')!.click())
    expect(tasks.tasks[0]?.status).toBe(status)
    await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
    const task = host.querySelector('.ds-task-item')!
    expect(task.textContent).toContain(label)
    expect(task.textContent).not.toContain('Done')
    expect(task.textContent).not.toContain('private fixture transport detail')
    expect(document.body.textContent).toContain(message)
    // Provider refresh has no user cancel command; cancellation is shown only
    // when the service itself returns a typed cancelled receipt.
    expect(invokeMock.mock.calls.some(([name]) => String(name).startsWith('cancel_'))).toBe(false)
  })
})
