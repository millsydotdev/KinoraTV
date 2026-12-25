import type { ReactNode } from 'react'
import { Icon, type IconName } from '../Icon'
import './design-system.css'

export function normalizeProgressPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
}

export function ProgressBar({
  progress,
  className = '',
  label,
}: {
  progress?: number // 0-100; undefined = indeterminate
  className?: string
  label?: string
}) {
  const isIndeterminate = progress === undefined
  const valueNow = isIndeterminate ? undefined : normalizeProgressPercent(progress)
  return (
    <div
      className={`ds-progress-bar ${isIndeterminate ? 'is-indeterminate' : ''} ${className}`}
      role="progressbar"
      aria-valuenow={valueNow === undefined ? undefined : Math.round(valueNow)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? 'Progress'}
    >
      <div
        className="ds-progress-fill"
        style={valueNow === undefined ? undefined : { width: `${valueNow}%` }}
      />
    </div>
  )
}

export function SkeletonCard({
  layout = 'wide',
  className = '',
}: {
  layout?: 'wide' | 'poster' | 'square'
  className?: string
}) {
  return (
    <div className={`ds-skeleton-card ds-skeleton-${layout} ${className}`} aria-hidden="true">
      <div className="ds-skeleton-thumb" />
      <div className="ds-skeleton-lines">
        <div className="ds-skeleton-line ds-skeleton-line-title" />
        <div className="ds-skeleton-line ds-skeleton-line-sub" />
      </div>
    </div>
  )
}

export function SkeletonRail({
  layout = 'wide',
  count = 6,
  className = '',
}: {
  layout?: 'wide' | 'poster' | 'square'
  count?: number
  className?: string
}) {
  return (
    <div className={`ds-skeleton-rail ${className}`} aria-hidden="true">
      <div className="ds-skeleton-header">
        <div className="ds-skeleton-line ds-skeleton-rail-title" />
      </div>
      <div className="ds-skeleton-track">
        {Array.from({ length: count }, (_, i) => (
          <SkeletonCard key={i} layout={layout} />
        ))}
      </div>
    </div>
  )
}

export type SaveStatusState = 'idle' | 'saving' | 'saved' | 'error' | 'unconfirmed'

export function SaveIndicator({
  status,
  onRetry,
  className = '',
}: {
  status: SaveStatusState
  onRetry?: () => void
  className?: string
}) {
  if (status === 'idle') return null
  return (
    <div className={`ds-save-indicator ds-save-${status} ${className}`} role="status">
      {status === 'saving' && (
        <>
          <span className="ds-btn-spinner" aria-hidden="true" />
          <span>Saving...</span>
        </>
      )}
      {status === 'saved' && (
        <>
          <Icon name="check" size={14} />
          <span>Saved</span>
        </>
      )}
      {status === 'unconfirmed' && (
        <>
          <Icon name="warning" size={14} />
          <span>Save not confirmed. Reopen this profile to check.</span>
        </>
      )}
      {status === 'error' && (
        <>
          <Icon name="warning" size={14} />
          <span>Save failed</span>
          {onRetry && (
            <button type="button" className="ds-save-retry-btn" onClick={onRetry}>
              Retry
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function RefreshStatusPill({
  label = 'Refreshing',
  detail,
  className = '',
}: {
  label?: string
  detail?: string
  className?: string
}) {
  return (
    <div className={`ds-refresh-pill material-surface ${className}`.trim()} data-material-surface="popover" role="status" aria-live="polite">
      <span className="ds-btn-spinner" aria-hidden="true" />
      <span>{label}</span>
      {detail && <span className="ds-refresh-detail">{detail}</span>}
    </div>
  )
}

export function EmptyState({
  icon = 'info',
  title,
  description,
  action,
  className = '',
}: {
  icon?: IconName
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={`ds-empty-state material-surface ${className}`.trim()} data-material-surface="content">
      <div className="ds-empty-icon" aria-hidden="true">
        <Icon name={icon} size={32} />
      </div>
      <h3 className="ds-empty-title">{title}</h3>
      {description && <p className="ds-empty-desc">{description}</p>}
      {action && <div className="ds-empty-action">{action}</div>}
    </div>
  )
}

export function ErrorState({
  title = 'Could not load content',
  description,
  retryLabel = 'Try again',
  onRetry,
  secondaryAction,
  className = '',
}: {
  title?: string
  description?: string
  retryLabel?: string
  onRetry?: () => void
  secondaryAction?: ReactNode
  className?: string
}) {
  return (
    <div className={`ds-empty-state ds-error-state material-surface ${className}`.trim()} data-material-surface="content" role="alert">
      <div className="ds-empty-icon is-error" aria-hidden="true">
        <Icon name="warning" size={32} />
      </div>
      <h3 className="ds-empty-title">{title}</h3>
      {description && <p className="ds-empty-desc">{description}</p>}
      {(onRetry || secondaryAction) && (
        <div className="ds-empty-action ds-error-actions">
          {onRetry && (
            <button type="button" className="ds-btn ds-btn-primary ds-btn-medium" onClick={onRetry}>
              <Icon name="rotateCw" size={15} />
              <span>{retryLabel}</span>
            </button>
          )}
          {secondaryAction}
        </div>
      )}
    </div>
  )
}

export function RouteSkeleton({ pathname }: { pathname: string }) {
  const [, family = '', detail] = pathname.split('/')
  const isDetails = Boolean(detail) && ['movies', 'series', 'tv-shows', 'genres'].includes(family)
  const isGrid = ['movies', 'series', 'tv-shows', 'books', 'discover', 'genres'].includes(family)
  const isAudio = ['radio', 'music', 'podcasts', 'audiobooks'].includes(family)
  const isGuide = family === 'live' || family === 'guide'
  const isSettings = family === 'settings'
  const isRows = ['library', 'recordings', 'sources', 'artwork', 'manage'].includes(family)
  const isHero = !family || isDetails || family === 'watch'
  const layout = isAudio ? 'square' : isGrid ? 'poster' : 'wide'

  return (
    <div className={`route-skeleton route-skeleton-${family || 'home'}`} role="status">
      <span className="sr-only">Loading page</span>
      <div className="route-skeleton-heading ds-skeleton-line" aria-hidden="true" />
      {isHero && <div className="route-skeleton-hero" aria-hidden="true" />}
      {isGuide ? (
        <div className="route-skeleton-guide" aria-hidden="true">
          {Array.from({ length: 7 }, (_, row) => (
            <div key={row}><span /><span /><span /><span /></div>
          ))}
        </div>
      ) : isSettings ? (
        <div className="route-skeleton-settings" aria-hidden="true">
          <div className="route-skeleton-settings-nav">
            {Array.from({ length: 8 }, (_, i) => <span key={i} />)}
          </div>
          <div className="route-skeleton-settings-panel">
            {Array.from({ length: 4 }, (_, i) => <span key={i} />)}
          </div>
        </div>
      ) : isRows ? (
        <div className="route-skeleton-list" aria-hidden="true">
          {Array.from({ length: 5 }, (_, row) => <span key={row} />)}
        </div>
      ) : isGrid || isAudio || !family || isDetails ? (
        <>
          <SkeletonRail layout={layout} count={6} />
          {(isGrid || isAudio) && !isDetails && <SkeletonRail layout={layout} count={6} />}
        </>
      ) : (
        <div className="route-skeleton-list" aria-hidden="true">
          {Array.from({ length: 5 }, (_, row) => <span key={row} />)}
        </div>
      )}
    </div>
  )
}
