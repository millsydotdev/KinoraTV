// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { Channel } from '../data/types'
import type { PlaylistSource } from './playlists'
import { StoreProvider, useStore } from './store'

function source(id: string, channels: Channel[]): PlaylistSource {
  return {
    id, name: id, origin: 'file', url: null, label: id, addedAt: 1,
    status: 'parsed', op: 1, lastAttempt: 1, lastSuccess: 1,
    channels, entries: [], skipped: 0, duplicates: 0, warnings: [], error: null,
  }
}

function channel(id: string, sourceId: string, tvgId: string, number: number): Channel {
  return {
    id, sourceId, tvgId, number, name: sourceId, group: 'General', categories: ['General'],
    logoUrl: null, mark: { text: 'F', tone: 'neutral' }, streamUrl: null, hd: false,
  }
}

it('publishes the current source projection and refuses ambiguous channel lookups', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  const a = channel('shared', 'first', 'first.example', 12)
  const b = channel('shared', 'second', 'second.example', 12)
  const c = channel('unique', 'third', 'third.example', 23)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  let store: ReturnType<typeof useStore> | undefined
  function Probe() { store = useStore(); return null }
  function current(): ReturnType<typeof useStore> {
    const value = store as ReturnType<typeof useStore> | undefined
    if (!value) throw new Error('Store not mounted')
    return value
  }
  try {
    await act(async () => root.render(
      <StoreProvider initialPlaylists={[source('first', [a]), source('second', [b]), source('third', [c])]}>
        <Probe />
      </StoreProvider>,
    ))
    expect(store).toBeDefined()
    expect(current().findChannel('shared')).toBeUndefined()
    expect(current().channelTuning.resolveNumber('12')).toEqual({ status: 'ambiguous' })
    expect(current().findChannel('unique')?.sourceId).toBe('third')
    expect(current().channelTuning.resolveNumber('23').status).toBe('matched')
    const retired = current().captureChannelTune({ id: 'unique', sourceId: 'third' })
    expect(retired()?.sourceId).toBe('third')
    expect(current().captureChannelTune({ id: 'unique', sourceId: 'first' })()).toBeUndefined()
    expect(current().captureChannelTune({ number: '12' })()).toBeUndefined()
    const retainedBeforeCommit: boolean[] = []
    await act(async () => {
      const removal = current().removePlaylist('second')
      retainedBeforeCommit.push(retired.retainsStream(c))
      await removal
    })
    expect(retired()).toBeUndefined()
    expect(retainedBeforeCommit).toEqual([true])
    expect(retired.retainsStream(c)).toBe(true)
    expect(current().captureChannelTune({ number: '12' })()?.sourceId).toBe('first')
    expect(current().findChannel('shared')?.sourceId).toBe('first')
    expect(current().channelTuning.resolveNumber('12').status).toBe('matched')
    await act(async () => { await current().removePlaylist('third') })
    expect(retired.retainsStream(c)).toBe(false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
    vi.unstubAllGlobals()
  }
})
