import { useEffect, useRef, useState } from 'react'
import { KPlayMark } from './KPlayMark'
import { Icon } from './Icon'
import './ProfileRegistryUnavailable.css'

/** A pre-profile lock. Never mount profile-dependent screens to present recovery. */
export function ProfileRegistryUnavailable({ onRetry }: { onRetry: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [attempts, setAttempts] = useState(0)

  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])

  return (
    <main id="profile-registry-recovery" className="profile-registry-recovery" aria-labelledby="profile-registry-title">
      <section className="profile-registry-recovery-panel">
        <div className="profile-registry-brand" aria-label="Kinora">
          <KPlayMark size={32} idPrefix="registry-lock-brand" />
          <span>KINORA</span>
        </div>
        <div className="profile-registry-lock-mark" aria-hidden="true"><Icon name="lock" size={28} /></div>
        <h1 id="profile-registry-title" ref={heading} tabIndex={-1}>Household profiles unavailable</h1>
        <p id="profile-registry-description">
          Kinora could not verify your saved profiles or which profile is active. Access is locked to protect your household data and parental controls.
        </p>
        <p className="profile-registry-safety">
          Kinora will not create a replacement profile or reset existing data to bypass this check. Do not clear application data to dismiss this screen.
        </p>
        <button type="button" className="btn btn-secondary profile-registry-retry"
          aria-describedby="profile-registry-description" onClick={() => {
            setAttempts(previous => previous + 1)
            onRetry()
          }}>
          <Icon name="refresh" size={18} />Retry profile access
        </button>
        <p className="profile-registry-status" role="status" aria-live="polite" aria-atomic="true">
          {attempts > 0 ? `Profiles are still unavailable after attempt ${attempts}. Your access remains locked.` : 'If access stays unavailable, retain your existing data and seek help with storage recovery.'}
        </p>
      </section>
    </main>
  )
}

/** A real first-run/native admission in progress is not a refusal. */
export function ProfileRegistryOpening({ nativeMigration = false }: { nativeMigration?: boolean }) {
  return (
    <main className="profile-registry-recovery">
      <section className="profile-registry-recovery-panel" role="status" aria-live="polite">
        <h1>Opening household profiles</h1>
        <p>{nativeMigration ? 'Checking saved profile media before opening Kinora.' : 'Verifying local profile storage before opening Kinora.'}</p>
      </section>
    </main>
  )
}
