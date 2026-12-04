// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { channels as demoChannels } from '../data/channels'
import { PlayerRecoveryStage } from './PlayerRecoveryStage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PlayerRecoveryStage (dedicated central playback recovery surface)', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('renders automatic reconnection countdown, attempt count, and actionable recovery buttons', async () => {
    const onRetry = vi.fn()
    const onCancel = vi.fn()
    const onSources = vi.fn()
    const onChannels = vi.fn()
    const onDiag = vi.fn()

    await act(async () => {
      root.render(
        <PlayerRecoveryStage
          phase="reconnecting"
          title="Northlight One"
          channel={demoChannels[0]}
          diagnosis="Stream connection was interrupted."
          retryAttempt={2}
          maxRetryAttempts={5}
          retryTimerRemaining={4}
          canRetry={true}
          alternativeSourceCount={3}
          onRetryNow={onRetry}
          onCancelRetry={onCancel}
          onOpenSources={onSources}
          onOpenChannels={onChannels}
          onOpenDiagnostics={onDiag}
          onBack={vi.fn()}
        />,
      )
    })

    expect(host.querySelector('[data-testid="player-recovery-stage"]')?.getAttribute('data-recovery-phase')).toBe('reconnecting')
    expect(host.querySelector('[data-testid="recovery-countdown"]')?.textContent).toContain('Attempt 3 of 5')
    expect(host.querySelector('[data-testid="recovery-countdown"]')?.textContent).toContain('Retrying in 4s')
    expect(host.querySelector('[data-testid="recovery-sources-btn"]')?.textContent).toContain('Alternative Sources (3)')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="recovery-retry-btn"]')?.click()
      host.querySelector<HTMLButtonElement>('[data-testid="recovery-cancel-btn"]')?.click()
      host.querySelector<HTMLButtonElement>('[data-testid="recovery-sources-btn"]')?.click()
      host.querySelector<HTMLButtonElement>('[data-testid="recovery-channels-btn"]')?.click()
      host.querySelector<HTMLButtonElement>('[data-testid="recovery-diagnostics-btn"]')?.click()
    })

    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSources).toHaveBeenCalledTimes(1)
    expect(onChannels).toHaveBeenCalledTimes(1)
    expect(onDiag).toHaveBeenCalledTimes(1)
  })

  it('omits retry button for unsupported non-recoverable streams while preserving channel/source escape paths', async () => {
    await act(async () => {
      root.render(
        <PlayerRecoveryStage
          phase="unsupported"
          title="Encrypted Feed"
          channel={demoChannels[1]}
          diagnosis="This stream uses features Kinora does not support, such as DRM."
          retryAttempt={0}
          retryTimerRemaining={null}
          canRetry={false}
          alternativeSourceCount={0}
          onRetryNow={vi.fn()}
          onOpenChannels={vi.fn()}
          onOpenDiagnostics={vi.fn()}
          onBack={vi.fn()}
        />,
      )
    })

    expect(host.querySelector('[data-testid="recovery-retry-btn"]')).toBeNull()
    expect(host.querySelector('.player-status button')).toBeNull()
    expect(host.querySelector('[data-testid="recovery-channels-btn"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="recovery-diagnostics-btn"]')).not.toBeNull()
  })
})
