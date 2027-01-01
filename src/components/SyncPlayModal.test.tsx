// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SyncPlayModal } from './SyncPlayModal'
import { syncPlayManager } from '../lib/syncPlay'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('SyncPlayModal component', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    syncPlayManager.leaveRoom()
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    syncPlayManager.leaveRoom()
    host.remove()
  })

  it('renders nothing when open is false', async () => {
    await act(async () => {
      root.render(
        <SyncPlayModal
          open={false}
          onClose={() => {}}
          mediaTitle="Test Movie"
        />
      )
    })

    expect(host.innerHTML).toBe('')
  })

  it('renders create room tab and form inputs when opened', async () => {
    await act(async () => {
      root.render(
        <SyncPlayModal
          open={true}
          onClose={() => {}}
          mediaTitle="Test Movie"
        />
      )
    })

    const title = host.querySelector('.syncplay-title')
    expect(title?.textContent).toContain('SyncPlay Co-Watching')

    const roomNameInput = host.querySelector('#syncplay-room-name') as HTMLInputElement
    expect(roomNameInput).toBeTruthy()
  })

  it('switches between Create and Join tabs', async () => {
    await act(async () => {
      root.render(
        <SyncPlayModal
          open={true}
          onClose={() => {}}
          mediaTitle="Test Movie"
        />
      )
    })

    const joinTabBtn = Array.from(host.querySelectorAll('.syncplay-tab-btn')).find(
      (b) => b.textContent?.includes('Join Room')
    ) as HTMLButtonElement
    expect(joinTabBtn).toBeTruthy()

    await act(async () => {
      joinTabBtn.click()
    })

    const roomCodeInput = host.querySelector('#syncplay-room-code')
    expect(roomCodeInput).toBeTruthy()
  })

  it('shows an unacknowledged join as waiting for a local host without inventing a connected viewer', async () => {
    await act(async () => root.render(<SyncPlayModal open onClose={() => {}} mediaRef="movie:fixture" mediaTitle="Fixture" />))
    await act(async () => { syncPlayManager.joinRoom('KIN-ABC-DEF', { ref: 'movie:fixture', title: 'Fixture' }) })
    expect(host.textContent).toContain('on this device')
    expect(host.querySelector('[role=status]')?.textContent).toContain('Waiting for a host')
    expect(host.textContent).not.toContain('Connected Viewers')
    expect(host.textContent).not.toContain('Broadcast Sync')
    expect(host.querySelector('.syncplay-peer-badge')).toBeNull()
    const leave = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('Leave Room'))
    await act(async () => { leave!.click() })
    expect(syncPlayManager.getRoom()).toBeNull()
  })

  it('creates a room and displays room code and active viewers', async () => {
    await act(async () => {
      root.render(
        <SyncPlayModal
          open={true}
          onClose={() => {}}
          mediaTitle="Interstellar 4K"
        />
      )
    })

    const submitBtn = host.querySelector('button[type="submit"]') as HTMLButtonElement
    expect(submitBtn).toBeTruthy()

    await act(async () => {
      submitBtn.click()
    })

    const codeBadge = host.querySelector('.syncplay-room-code-badge')
    expect(codeBadge).toBeTruthy()
    expect(codeBadge?.textContent).toMatch(/^KIN-/)

    const roster = host.querySelector('.syncplay-roster')
    expect(roster).toBeTruthy()

    const leaveBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Leave Room')
    )
    expect(leaveBtn).toBeTruthy()

    await act(async () => {
      leaveBtn?.click()
    })

    expect(syncPlayManager.getRoom()).toBeNull()
  })
  it('rechecks playback ownership on the held host broadcast button, including its local seek', async () => {
    const channel = vi.spyOn(syncPlayManager, 'hasLocalChannel').mockReturnValue(true)
    const send = vi.spyOn(syncPlayManager, 'sendAction').mockImplementation(() => {})
    const seek = vi.fn()
    let current = true
    try {
      const room = syncPlayManager.createRoom('Fixture', { ref: 'movie:fixture', title: 'Fixture' })
      room.peers.push({ ...room.peers[0]!, id: 'peer', name: 'Viewer', isHost: false })
      await act(async () => root.render(
        <SyncPlayModal open onClose={() => {}} mediaRef="movie:fixture" currentPositionSec={17}
          isPlaying isMediaCurrent={() => current} onSeek={seek} />,
      ))
      const button = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('Broadcast Sync'))!
      await act(async () => { button.click() })
      expect(send).toHaveBeenCalledExactlyOnceWith('PLAY', 17, 'playing')
      expect(seek).toHaveBeenCalledExactlyOnceWith(17)
      current = false
      await act(async () => { button.click() })
      expect(send).toHaveBeenCalledTimes(1)
      expect(seek).toHaveBeenCalledTimes(1)
    } finally {
      send.mockRestore()
      channel.mockRestore()
    }
  })

  it('never labels a newly created room copied after the retired room clipboard request resolves', async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    let finish: (() => void) | undefined
    const write = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve })).mockRejectedValueOnce(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    try {
      await act(async () => root.render(<SyncPlayModal open onClose={() => {}} mediaTitle="Fixture" />))
      await act(async () => { host.querySelector<HTMLButtonElement>('button[type=submit]')!.click() })
      const old = syncPlayManager.getRoom()!.id
      const copy = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Copy'))
      await act(async () => { copy()!.click() })
      expect(copy()?.textContent).toContain('Copying')
      expect(copy()?.disabled).toBe(true)
      await act(async () => {
        syncPlayManager.leaveRoom()
        syncPlayManager.createRoom('New room', { ref: 'new', title: 'New title' })
      })
      expect(syncPlayManager.getRoom()!.id).not.toBe(old)
      await act(async () => finish?.())
      expect(host.textContent).not.toContain('Copied')
      expect(write).toHaveBeenCalledTimes(1)
      await act(async () => { copy()!.click() })
      expect(host.textContent).toContain('Clipboard access unavailable')
      expect(host.textContent).not.toContain('Copied')
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

})
