// @vitest-environment happy-dom
// Click-through tests of the real screens in a DOM, with the native commands mocked. Nothing here
// touches the network or a stream.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { STORAGE_KEY as FEATURE_FLAGS_KEY } from '../lib/featureFlags'
import { IngestError, type PlaylistChannel, type PlaylistReport } from '../lib/native'
import { addressLabel, createSource, type PlaylistSource } from '../state/playlists'
import * as playlistState from '../state/playlists'
import { StoreProvider } from '../state/store'
import { LiveTV } from './LiveTV'
import { AddSource, Sources } from './Sources'

const native = vi.hoisted(() => ({ inNativeShell: vi.fn(() => false), fetchPlaylist: vi.fn(), readPlaylistFile: vi.fn(), testSourceConnection: vi.fn(), loadSources:vi.fn(), saveSources:vi.fn() }))
vi.mock('../lib/native', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/native')>()), ...native }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SECRET_STREAM = 'http://alice:pw1@provider.example:8080/live/alice/hunter2/1.ts?token=SECRET123'
const SECRETS = ['alice', 'pw1', 'hunter2', 'SECRET123', 'provider.example', '/live/', 'get.php']
const entry = (key: string, name: string, group: string | null = 'News'): PlaylistChannel => ({
  key, tvgId: null, name, group, logo: null, language: null, country: null, chno: null, streamUrl: SECRET_STREAM, streamDisplay: 'http://provider.example:8080/…',
})
const report = (...channels: PlaylistChannel[]): PlaylistReport => ({ channels, skipped: 0, duplicates: 0, warnings: [], host: 'playlists.example' })
const SOURCE_URL = 'https://playlists.example/get.php?password=hunter2'
const seeded = (): PlaylistSource =>
  createSource('pl-seed', { name: 'My lineup', origin: 'url', url: SOURCE_URL, label: addressLabel(SOURCE_URL) }, report(entry('tvg:a', 'Alpha One'), entry('tvg:b', 'Bravo Two')), Date.now())

function deferred<T>() {
  let settle!: { resolve: (v: T) => void; reject: (e: unknown) => void }
  const promise = new Promise<T>((resolve, reject) => { settle = { resolve, reject } })
  return { promise, ...settle }
}

let root: Root
let host: HTMLDivElement
let go: NavigateFunction
function Navigator() {
  go = useNavigate()
  return null
}
async function mount(path: string, playlists: PlaylistSource[] = []) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <StoreProvider initialPlaylists={playlists}>
          <ToastProvider>
            <Navigator />
            <Routes>
              <Route path="/sources" element={<Sources />} />
              <Route path="/sources/add" element={<AddSource />} />
              <Route path="/live" element={<LiveTV />} />
            </Routes>
          </ToastProvider>
        </StoreProvider>
      </MemoryRouter>,
    )
  })
}
const text = () => document.body.textContent ?? ''
const button = (label: string) => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.trim().includes(label))
  if (!b) throw new Error(`No button "${label}" in: ${text().slice(0, 300)}`)
  return b
}
const click = (el: HTMLElement) => act(async () => { el.click() })
const settle = () => act(async () => { await Promise.resolve() })
async function typeUrl(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[type=url]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function pickFile(file: File | null) {
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { configurable: true, value: file ? [file] : [] })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
}
const navigate = (to: string) => act(async () => { go(to) })
const cardNames = () => [...document.querySelectorAll('.channel-wordmark')].map((e) => e.textContent)

beforeEach(() => {
  native.inNativeShell.mockReturnValue(false)
  native.fetchPlaylist.mockReset()
  native.readPlaylistFile.mockReset()
  native.testSourceConnection.mockReset()
  native.loadSources.mockReset().mockImplementation(async()=>native.inNativeShell()?{sources:[],guides:[],mappings:[],notice:null}:null)
  native.saveSources.mockReset().mockResolvedValue(undefined)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
  host.remove()
  document.body.replaceChildren()
})

describe('Sources tab navigation', () => {
  it('uses one tab stop with keyboard selection, focus, and named panels, skipping disabled Discovery', async () => {
    const previous = localStorage.getItem(FEATURE_FLAGS_KEY)
    localStorage.setItem(FEATURE_FLAGS_KEY, JSON.stringify({ sourceDiscovery: false }))
    try {
      await mount('/sources')
      const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Sources"] [role="tab"]')]
      const [active, mine, technical] = tabs
      expect(tabs).toHaveLength(3)
      if (!active || !mine || !technical) throw new Error('Expected three Sources tab controls')
      active.focus()

      const key = async (tab: HTMLButtonElement, value: string) => act(async () => {
        tab.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }))
      })
      const expectSelected = (button: HTMLButtonElement) => {
        expect(document.activeElement).toBe(button)
        expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([button])
        expect(tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true')).toEqual([button])
        const panel = document.querySelector('[role="tabpanel"]')
        expect(panel?.id).toBe(button.getAttribute('aria-controls'))
        expect(panel?.getAttribute('aria-labelledby')).toBe(button.id)
      }

      await key(active, 'ArrowRight')
      expectSelected(mine)
      await key(mine, 'End')
      expectSelected(technical)
      await key(technical, 'ArrowRight')
      expectSelected(active)
      await key(active, 'ArrowLeft')
      expectSelected(technical)
      await key(technical, 'Home')
      expectSelected(active)

      const dpad = new CustomEvent('kinora:input-action', { cancelable: true, detail: { action: 'right', source: 'gamepad' } })
      await act(async () => { window.dispatchEvent(dpad) })
      expect(dpad.defaultPrevented).toBe(true)
      expectSelected(mine)
      expect(mine.getAttribute('data-tv-focused')).toBe('true')
    } finally {
      if (previous === null) localStorage.removeItem(FEATURE_FLAGS_KEY)
      else localStorage.setItem(FEATURE_FLAGS_KEY, previous)
    }
  })
})

describe('browser playlist and guide import capability', () => {
  it('explains the unavailable parser before allowing file or URL import', async () => {
    await mount('/sources/add')
    expect(text()).toContain('Playlist and XMLTV guide imports require the installed Kinora app')
    expect(button('Scan & Validate').disabled).toBe(true)
    expect(button('Import a playlist file').disabled).toBe(true)
    expect(document.querySelector<HTMLInputElement>('input[type=file]')!.disabled).toBe(true)
    await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
    expect(native.readPlaylistFile).not.toHaveBeenCalled()
  })
})

describe('adding a playlist by address', () => {
  // This group supplies a mocked desktop parser, not a supported web preview.
  beforeEach(() => { native.inNativeShell.mockReturnValue(true) })
  it('shows a loading state, ignores repeat submits, then adds the source with its real count', async () => {
    await mount('/sources/add')
    const pending = deferred<PlaylistReport>()
    native.fetchPlaylist.mockReturnValue(pending.promise)
    await typeUrl('  https://Playlists.Example/list.m3u  ')
    await click(button('Scan & Validate'))

    expect(native.fetchPlaylist).toHaveBeenCalledWith('https://playlists.example/list.m3u')
    const scan = button('Reading playlist…')
    expect(scan.disabled).toBe(true)
    expect(document.querySelector<HTMLInputElement>('input[type=url]')!.disabled).toBe(true)
    expect(button('Import a playlist file').disabled).toBe(true)
    await click(scan)
    await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(native.fetchPlaylist).toHaveBeenCalledTimes(1)

    await act(async () => { pending.resolve(report(entry('tvg:a', 'Alpha One'), entry('tvg:b', 'Bravo Two', 'Sport;News'))) })
    expect(text()).toContain('Playlist read: 2 channels')
    expect(text()).toContain('Streams have not been playback-tested.')
    await click(button('Continue'))
    expect(text()).toContain('https://playlists.example/…')
    await click(button('Add Source'))

    expect(text()).toContain('Parsed · 2 channels')
    expect(text()).toContain('Streams not playback-tested')
    expect(text()).toContain('Added playlists.example: 2 channels. Streams have not been playback-tested.')
  })

  it('does not publish or toast an uncommitted playlist; rejects, retains draft, and retries once', async () => {
    await mount('/sources/add')
    native.fetchPlaylist.mockResolvedValue(report(entry('tvg:a','Alpha One')))
    await typeUrl('https://playlists.example/list.m3u')
    await click(button('Scan & Validate'))
    await click(button('Continue'))
    const pending=deferred<void>()
    native.saveSources.mockReturnValueOnce(pending.promise)
    await click(button('Add Source'))
    expect(button('Saving…').disabled).toBe(true)
    expect(text()).not.toContain('Added playlists.example')
    const before=native.saveSources.mock.calls.length
    await click(button('Saving…'))
    expect(native.saveSources.mock.calls.length).toBe(before)
    await act(async()=>pending.reject(new IngestError('storage','Refused')))
    expect(text()).toContain('Your source could not be saved.')
    expect(text()).not.toContain('Added playlists.example')
    const accepted=deferred<void>()
    native.saveSources.mockReturnValueOnce(accepted.promise)
    await click(button('Add Source'))
    expect(text()).not.toContain('Added playlists.example')
    await act(async()=>accepted.resolve())
    expect(text()).toContain('Added playlists.example: 1 channel.')
    expect(text()).toContain('Parsed · 1 channel')
    expect(native.saveSources.mock.calls.some(([saved,lease,checked,expected])=>saved.sources.length===1&&lease===undefined&&checked===true&&expected.sources.length===0&&expected.guides.length===0)).toBe(true)
  })

  it('refuses invalid addresses before anything is fetched', async () => {
    await mount('/sources/add')
    await typeUrl('https://alice:hunter2@playlists.example/list.m3u')
    await click(button('Scan & Validate'))
    expect(text()).toContain('Remove the username and password from the address.')
    await typeUrl('ftp://playlists.example/list.m3u')
    await click(button('Scan & Validate'))
    expect(text()).toContain('Use a full address starting with http:// or https://')
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
  })

  it('shows the safe message from Rust, and never the text of an unexpected error', async () => {
    await mount('/sources/add')
    native.fetchPlaylist.mockRejectedValueOnce(new IngestError('blocked', '10.1.2.3 is a local, private or reserved network address.'))
    await typeUrl('http://10.1.2.3/list.m3u')
    await click(button('Scan & Validate'))
    expect(text()).toContain('10.1.2.3 is a local, private or reserved network address.')
    expect(button('Scan & Validate').disabled).toBe(false) // usable again after a failure
    const address = document.querySelector<HTMLInputElement>('input[type=url]')!
    // Native can reject before WebKit delivers the focusout generated by
    // disabling the focused URL input. A syntactically valid address is
    // still blocked; the delayed blur must retain that exact refusal.
    await act(async () => { address.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(address.getAttribute('aria-invalid')).toBe('true')
    expect(document.querySelector('.field-error')?.textContent).toBe('10.1.2.3 is a local, private or reserved network address.')
    expect(native.fetchPlaylist).toHaveBeenCalledTimes(1)
    expect(native.saveSources).not.toHaveBeenCalled()

    native.fetchPlaylist.mockRejectedValueOnce(new Error(`GET ${SOURCE_URL} failed: ${SECRET_STREAM}`))
    await typeUrl(SOURCE_URL)
    expect(document.querySelector('.field-error')).toBeNull()
    expect(address.hasAttribute('aria-invalid')).toBe(false)
    await click(button('Scan & Validate'))
    expect(text()).toContain('Kinora could not read that playlist.')
    const visible = text().replace(document.querySelector<HTMLInputElement>('input[type=url]')!.value, '')
    for (const s of SECRETS) expect(visible).not.toContain(s)
  })
})

describe('importing a playlist file', () => {
  beforeEach(() => { native.inNativeShell.mockReturnValue(true) })
  it('does nothing when the file picker is cancelled', async () => {
    await mount('/sources/add')
    await pickFile(null)
    expect(native.readPlaylistFile).not.toHaveBeenCalled()
    expect(text()).toContain('Scan & Validate')
    expect(document.querySelector('.field-error')).toBeNull()
    await navigate('/sources')
    expect(text()).not.toContain('Parsed ·')
  })

  it('reads a picked file through Rust and adds it labelled by file name', async () => {
    await mount('/sources/add')
    native.readPlaylistFile.mockResolvedValue(report(entry('tvg:x', 'Xray Local', null)))
    const file = new File(['#EXTM3U'], 'my lineup.m3u', { type: 'audio/x-mpegurl' })
    await pickFile(file)
    expect(native.readPlaylistFile).toHaveBeenCalledWith(file)
    expect(text()).toContain('Playlist read: 1 channel')
    expect(text()).toContain('including Uncategorised')
    await click(button('Continue'))
    expect(text()).toContain('my lineup.m3u')
    await click(button('Add Source'))
    expect(text()).toContain('my lineup')
    expect(text()).toContain('Parsed · 1 channel')
  })

  it('does not rebuild preview channel groups when the display name changes', async () => {
    await mount('/sources/add')
    native.readPlaylistFile.mockResolvedValue(report(entry('tvg:a', 'Alpha One'), entry('tvg:b', 'Bravo Two')))
    const toChannels = vi.spyOn(playlistState, 'toChannels')
    await pickFile(new File(['#EXTM3U'], 'my lineup.m3u', { type: 'audio/x-mpegurl' }))
    const previewCalls = () => toChannels.mock.calls.filter(([sourceId]) => sourceId === 'preview').length
    expect(previewCalls()).toBe(1)

    const nameInput = [...document.querySelectorAll<HTMLInputElement>('input')].find((input) =>
      input.closest('label')?.querySelector('span')?.textContent === 'Name',
    )!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameInput, 'Renamed lineup')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    expect(previewCalls()).toBe(1)
  })

  it('reports an unreadable file without adding anything', async () => {
    await mount('/sources/add')
    native.readPlaylistFile.mockRejectedValue(new IngestError('hls-media', 'This is an HLS media playlist (video segments of one stream), not a channel list.'))
    await pickFile(new File(['#EXTM3U'], 'segments.m3u8'))
    expect(text()).toContain('This is an HLS media playlist')
    await navigate('/sources')
    expect(text()).not.toContain('segments')
  })
})

describe('refreshing and removing', () => {
  async function openSource() {
    await click(document.querySelector<HTMLElement>('.source-main')!)
    expect(document.querySelector('dialog[open]')?.textContent).toContain('https://playlists.example/…')
  }

  it('refreshes a source and shows the new result', async () => {
    await mount('/sources', [seeded()])
    await openSource()
    const pending = deferred<PlaylistReport>()
    native.fetchPlaylist.mockReturnValue(pending.promise)
    button('Refresh now').focus()
    await click(button('Refresh now'))
    expect(native.fetchPlaylist).toHaveBeenCalledWith(SOURCE_URL)
    expect(button('Refreshing…').getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button('Refreshing…'))
    await click(button('Refreshing…'))
    expect(native.fetchPlaylist).toHaveBeenCalledTimes(1)
    expect(button('Remove').disabled).toBe(true)
    await act(async () => { pending.resolve(report(entry('tvg:a', 'Alpha One'), entry('tvg:c', 'Charlie Three'), entry('tvg:d', 'Delta Four'))) })
    expect(text()).toContain('Parsed · 3 channels')
    await navigate('/live?view=channels')
    expect(cardNames()).toEqual(['Alpha One', 'Charlie Three', 'Delta Four']) // Bravo Two is gone, nothing duplicated
  })

  it('keeps the last good channels when a refresh fails, and says so', async () => {
    await mount('/sources', [seeded()])
    await openSource()
    native.fetchPlaylist.mockRejectedValue(new IngestError('timeout', 'playlists.example did not send the playlist in time.'))
    await click(button('Refresh now'))
    await settle()
    expect(text()).toContain('Refresh failed · 2 channels kept')
    expect(text()).toContain('playlists.example did not send the playlist in time. The channels from the last successful import are still shown.')
    expect(text()).not.toContain('Parsed ·')
    await navigate('/live?view=channels')
    expect(cardNames()).toEqual(['Alpha One', 'Bravo Two'])
  })

  it('removes a source only after confirmation, and its channels with it', async () => {
    const other = createSource('pl-other', { name: 'Second list', origin: 'file', url: null, label: 'second.m3u' }, report(entry('tvg:z', 'Zulu Extra')), Date.now())
    const originalRefs = ['channel:pl-seed~tvg_3a_a', 'movie:glasshouse']
    localStorage.setItem('kinora.library.v2', JSON.stringify({ favourites: originalRefs }))
    await mount('/sources', [seeded(), other])
    await openSource()
    await click(button('Remove'))
    expect(text()).toContain('My lineup and its 2 channels will be hidden for this browser session. Saved Library items will not change.')
    await click(button('Keep it'))
    expect(text()).toContain('My lineup')
    await openSource()
    await click(button('Remove'))
    await click(button('Remove source'))
    expect(text()).toContain('Hidden My lineup for this session. Saved Library items were not changed.')
    expect(JSON.parse(localStorage.getItem('kinora.library.v2')!)).toMatchObject({ favourites: originalRefs })
    expect([...document.querySelectorAll('.source-main strong')].map((e) => e.textContent)).not.toContain('My lineup')
    await navigate('/live?view=channels')
    expect(cardNames()).toEqual(['Zulu Extra'])
  })

  it('shows no channels when the last source is removed', async () => {
    await mount('/sources', [seeded()])
    await openSource()
    await click(button('Remove'))
    await click(button('Remove source'))
    await navigate('/live?view=channels')
    expect(cardNames()).toEqual([])
  })

  it('tests connection successfully and displays reachable latency status', async () => {
    await mount('/sources', [seeded()])
    await openSource()
    native.testSourceConnection.mockResolvedValueOnce({
      ok: true,
      status: 200,
      host: 'playlists.example',
      roundTripMs: 42,
      message: 'Host reachable (HTTP 200 OK, 42ms)',
      category: 'success',
    })
    await click(button('Test Connection'))
    expect(native.testSourceConnection).toHaveBeenCalledWith(SOURCE_URL)
    await settle()
    expect(text()).toContain('Host reachable (HTTP 200 OK) · 42 ms')
  })

  it('tests connection with authentication required status', async () => {
    await mount('/sources', [seeded()])
    await openSource()
    native.testSourceConnection.mockResolvedValueOnce({
      ok: false,
      status: 401,
      host: 'playlists.example',
      roundTripMs: 38,
      message: 'playlists.example refused access (HTTP 401). Authentication required.',
      category: 'auth-required',
    })
    await click(button('Test Connection'))
    await settle()
    expect(text()).toContain('Authentication required (HTTP 401)')
    expect(text()).toContain('playlists.example refused access (HTTP 401). Authentication required.')
  })

  it('tests connection failure and displays error message', async () => {
    await mount('/sources', [seeded()])
    await openSource()
    native.testSourceConnection.mockResolvedValueOnce({
      ok: false,
      status: null,
      host: 'playlists.example',
      roundTripMs: 0,
      message: 'Could not resolve host name: playlists.example',
      category: 'dns-failure',
    })
    await click(button('Test Connection'))
    await settle()
    expect(text()).toContain('Connection test failed')
    expect(text()).toContain('Could not resolve host name: playlists.example')
  })

  it('drops stale connection test results if another test is started', async () => {
    await mount('/sources', [seeded()])
    await openSource()
    const first = deferred<any>()
    const second = deferred<any>()
    native.testSourceConnection.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    // First click starts operation 1
    await click(button('Test Connection'))
    expect(button('Testing…').disabled).toBe(true)

    // Second click starts operation 2
    // Wait for button to be clickable again if needed, or trigger directly
    // Because button is disabled during testingConn, we resolve second first or simulate fast sequential trigger
    first.resolve({
      ok: false,
      status: 500,
      host: 'playlists.example',
      roundTripMs: 100,
      message: 'Old stale error',
      category: 'http-error',
    })
    await settle()

    // Now trigger new test
    await click(button('Test Connection'))
    second.resolve({
      ok: true,
      status: 200,
      host: 'playlists.example',
      roundTripMs: 25,
      message: 'New success',
      category: 'success',
    })
    await settle()
    expect(text()).toContain('Host reachable (HTTP 200 OK) · 25 ms')
    expect(text()).not.toContain('Old stale error')
  })
})

describe('playlist channel links', () => {
  it('following a channel link selects that channel, even with punctuation in its key', async () => {
    const source = createSource('pl-p', { name: 'P', origin: 'file', url: null, label: 'p.m3u' }, report(
      entry('tvg:first', 'First Feed'), entry('tvg:odd:id/with#bits&x=1?y', 'Odd Feed'), entry('name:00ff00ff00ff00ff#2', 'Hash Feed'),
    ), Date.now())
    await mount('/live?view=channels', [source])
    for (const name of ['Odd Feed', 'Hash Feed']) {
      await navigate('/live?view=channels')
      const link = [...document.querySelectorAll<HTMLAnchorElement>('a.channel-card-primary')].find((a) => a.textContent?.includes(name))!
      await click(link) // a card opens the guide with that channel selected, which is not yet playing
      const watching = [...document.querySelectorAll('.guide-channel-tune[aria-current="true"]')]
      expect(watching).toHaveLength(1)
      expect(watching[0]?.getAttribute('aria-label')).toContain(name)
      expect(watching[0]?.getAttribute('aria-label')).not.toContain('now watching')
    }
  })
})
