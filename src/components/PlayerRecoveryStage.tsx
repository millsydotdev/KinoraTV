import type { Channel } from '../data/types'
import { cleanChannelTitle } from '../lib/cleanTitle'
import { Icon, type IconName } from './Icon'
import { ChannelMark } from './ui'
import './PlayerRecoveryStage.css'

export type RecoveryPhase =
  | 'connecting'
  | 'buffering'
  | 'reconnecting'
  | 'failed'
  | 'unsupported'
  | 'unavailable'

export interface PlayerRecoveryStageProps {
  phase: RecoveryPhase
  title: string
  subtitle?: string
  channel?: Channel | null
  diagnosis: string
  retryAttempt: number
  maxRetryAttempts?: number
  retryTimerRemaining: number | null
  canRetry: boolean
  alternativeSourceCount: number
  onRetryNow: () => void
  onCancelRetry?: () => void
  onOpenSources?: () => void
  onOpenChannels?: () => void
  onOpenDiagnostics?: () => void
  onBack: () => void
}

function phaseMeta(phase: RecoveryPhase): { badge: string; icon: IconName; tone: 'info' | 'warn' | 'bad' } {
  switch (phase) {
    case 'connecting':
      return { badge: 'Connecting', icon: 'sources', tone: 'info' }
    case 'buffering':
      return { badge: 'Buffering', icon: 'activity', tone: 'info' }
    case 'reconnecting':
      return { badge: 'Automatic Recovery', icon: 'refresh', tone: 'warn' }
    case 'unsupported':
      return { badge: 'Unsupported Format', icon: 'warning', tone: 'bad' }
    case 'unavailable':
      return { badge: 'Source Unavailable', icon: 'sources', tone: 'bad' }
    case 'failed':
    default:
      return { badge: 'Playback Interrupted', icon: 'warning', tone: 'bad' }
  }
}

export function PlayerRecoveryStage({
  phase,
  title,
  subtitle,
  channel,
  diagnosis,
  retryAttempt,
  maxRetryAttempts = 5,
  retryTimerRemaining,
  canRetry,
  alternativeSourceCount,
  onRetryNow,
  onCancelRetry,
  onOpenSources,
  onOpenChannels,
  onOpenDiagnostics,
  onBack,
}: PlayerRecoveryStageProps) {
  const meta = phaseMeta(phase)
  const displayName = channel ? (channel.cleanName || cleanChannelTitle(channel.name)) : title
  const isBusy = phase === 'connecting' || phase === 'buffering' || phase === 'reconnecting'

  return (
    <div
      className={`recovery-stage is-tone-${meta.tone}`}
      role="status"
      aria-live="polite"
      data-testid="player-recovery-stage"
      data-recovery-phase={phase}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="recovery-card material-surface" data-material-surface="recovery">
        <div className="recovery-head">
          <div className="recovery-identity">
            {channel ? (
              <ChannelMark channel={channel} size={48} />
            ) : (
              <div className="recovery-emblem" aria-hidden="true">
                <Icon name={meta.icon} size={22} />
              </div>
            )}
            <div className="recovery-id-copy">
              <div className="recovery-id-row">
                {channel && channel.number > 0 && (
                  <span className="recovery-chno tnum">{String(channel.number).padStart(3, '0')}</span>
                )}
                <h2 className="recovery-title">{displayName}</h2>
              </div>
              {subtitle && <p className="recovery-subtitle">{subtitle}</p>}
            </div>
          </div>

          <span className={`recovery-status-pill is-${meta.tone}`}>
            <Icon name={meta.icon} size={13} />
            <span>{meta.badge}</span>
          </span>
        </div>

        <div className="recovery-diagnosis-box player-status">
          <p className="recovery-diagnosis">{diagnosis}</p>
          {retryTimerRemaining !== null && (
            <div className="recovery-attempt-row" data-testid="recovery-countdown">
              <span className="recovery-attempt-label tnum">
                Attempt {Math.min(retryAttempt + 1, maxRetryAttempts)} of {maxRetryAttempts}
              </span>
              <span className="recovery-attempt-timer tnum">
                Retrying in {retryTimerRemaining}s
              </span>
            </div>
          )}
          {isBusy && (
            <div className="recovery-pulse-bar" aria-hidden="true">
              <span className="recovery-pulse-runner" />
            </div>
          )}
        </div>

        <div className="recovery-actions">
          <div className="recovery-actions-primary">
            {canRetry && (
              <button
                type="button"
                className="recovery-btn is-primary"
                onClick={onRetryNow}
                data-testid="recovery-retry-btn"
              >
                <Icon name="refresh" size={15} />
                <span>Retry</span>
              </button>
            )}
            {retryTimerRemaining !== null && onCancelRetry && (
              <button
                type="button"
                className="recovery-btn"
                onClick={onCancelRetry}
                data-testid="recovery-cancel-btn"
              >
                <Icon name="close" size={14} />
                <span>Cancel Recovery</span>
              </button>
            )}
            {alternativeSourceCount > 0 && onOpenSources && (
              <button
                type="button"
                className="recovery-btn"
                onClick={onOpenSources}
                data-testid="recovery-sources-btn"
              >
                <Icon name="sources" size={15} />
                <span>
                  {alternativeSourceCount > 1
                    ? `Alternative Sources (${alternativeSourceCount})`
                    : 'Stream Source'}
                </span>
              </button>
            )}
          </div>

          <div className="recovery-actions-secondary">
            {channel && onOpenChannels && (
              <button
                type="button"
                className="recovery-btn is-ghost"
                onClick={onOpenChannels}
                data-testid="recovery-channels-btn"
              >
                <Icon name="tv" size={14} />
                <span>Choose Channel</span>
              </button>
            )}
            {onOpenDiagnostics && (
              <button
                type="button"
                className="recovery-btn is-ghost"
                onClick={onOpenDiagnostics}
                data-testid="recovery-diagnostics-btn"
              >
                <Icon name="activity" size={14} />
                <span>Diagnostics</span>
              </button>
            )}
            <button
              type="button"
              className="recovery-btn is-ghost"
              onClick={onBack}
            >
              <Icon name="left" size={14} />
              <span>Back</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
