import { useState } from 'react'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { DEFAULT_HOME_SECTIONS } from '../state/userPreferences'
import { useStore } from '../state/store'
import { useProfiles } from '../state/profiles'
import { useReorderFocus } from '../lib/useReorderFocus'
import './HomeCustomizeModal.css'
import { SaveIndicator } from './design-system/Feedback'

interface HomeCustomizeModalProps {
  open: boolean
  onClose: () => void
}

export function HomeCustomizeModal({ open, onClose }: HomeCustomizeModalProps) {
  const { activeProfile } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  if (!open) return null
  return <HomeCustomizeEditor key={profileId} onClose={onClose} />
}

function HomeCustomizeEditor({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const userPrefs = store.userPreferences
  const [failed, setFailed] = useState(false)
  const saved = userPrefs?.preferences.homeSectionsConfig ?? DEFAULT_HOME_SECTIONS
  const sections = [
    ...[...saved].sort((a, b) => a.order - b.order),
    ...DEFAULT_HOME_SECTIONS.filter(def => !saved.some(item => item.id === def.id)),
  ].map((section, index) => ({ ...section, order: index + 1 }))
  const currentDensity = userPrefs?.preferences.cardDensity ?? 'comfortable'
  const { list: railList, rememberFocus } = useReorderFocus()

  const handleToggle = (id: string) => {
    const next = sections.map(s => s.id === id ? { ...s, visible: !s.visible } : s)
    setFailed(!userPrefs?.setHomeSectionsConfig(next))
  }

  const handleMove = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (targetIndex < 0 || targetIndex >= sections.length) return

    const next = [...sections]
    const temp = next[index]!
    next[index] = next[targetIndex]!
    next[targetIndex] = temp

    // Update order property
    const reordered = next.map((s, idx) => ({ ...s, order: idx + 1 }))
    const accepted = userPrefs?.setHomeSectionsConfig(reordered) === true
    if (accepted) rememberFocus(targetIndex, direction)
    setFailed(!accepted)
  }

  const handleReset = () => {
    setFailed(!userPrefs?.setCardDensity('comfortable', DEFAULT_HOME_SECTIONS))
  }

  return (
    <Dialog open onClose={onClose} title="Personalise Home Screen">
      <div className="home-customize-content">
        <section className="customize-section">
          <label className="customize-label">Card Display Density</label>
          <div className="density-toggle-group" role="group" aria-label="Card density">
            {(
              [
                { id: 'compact', label: 'Compact', desc: 'Smaller cards, more items visible' },
                { id: 'comfortable', label: 'Comfortable', desc: 'Standard balanced streaming layout' },
                { id: 'spacious', label: 'Spacious', desc: 'Larger artwork focus and larger text' },
              ] as const
            ).map((d) => (
              <button
                key={d.id}
                type="button"
                className={`density-btn ${currentDensity === d.id ? 'is-active' : ''}`}
                aria-pressed={currentDensity === d.id}
                onClick={() => {
                  setFailed(!userPrefs?.setCardDensity(d.id))
                }}
              >
                <strong>{d.label}</strong>
                <span className="density-desc">{d.desc}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="customize-section">
          <div className="customize-section-header">
            <label className="customize-label">Discovery Rails & Ordering</label>
            <button type="button" className="btn btn-ghost btn-small" onClick={handleReset}>
              Reset Default
            </button>
          </div>
          <p className="faint customize-hint">
            Reorder discovery rails or hide ones you do not wish to see on your Home screen.
          </p>

          <ul ref={railList} className="customize-rail-list">
            {sections.map((s, idx) => (
              <li key={s.id} className={`customize-rail-item ${!s.visible ? 'is-hidden' : ''}`}>
                <button
                  type="button"
                  className="customize-visibility-btn"
                  aria-label={s.visible ? `Hide ${s.title}` : `Show ${s.title}`}
                  onClick={() => handleToggle(s.id)}
                  title={s.visible ? 'Visible on Home' : 'Hidden from Home'}
                >
                  <Icon name={s.visible ? 'eye' : 'eyeOff'} size={18} />
                </button>
                <span className="customize-rail-title">{s.title}</span>
                <div className="customize-move-btns">
                  <button
                    type="button"
                    className="icon-btn"
                    data-move-direction="up"
                    disabled={idx === 0}
                    aria-label={`Move ${s.title} up`}
                    onClick={() => handleMove(idx, 'up')}
                  >
                    <Icon name="up" size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    data-move-direction="down"
                    disabled={idx === sections.length - 1}
                    aria-label={`Move ${s.title} down`}
                    onClick={() => handleMove(idx, 'down')}
                  >
                    <Icon name="down" size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="dialog-actions">
        <SaveIndicator status={failed ? 'error' : userPrefs?.saveState ?? 'idle'} />
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  )
}
