import { useState } from 'react'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import {
  DEFAULT_HOME_SECTIONS, homeHubScheduleSize, homeHubScheduleVisible,
  withHomeHubScheduleSize, withHomeHubScheduleVisibility, withHomeWidgetVisibility,
} from '../state/userPreferences'
import { findContentWidgetPlacement, listHomeContentWidgets, HOME_SIDE_HUB_CURRENT_ACTIVITY_WIDGET, normalizeHomeHubActivityVisibility } from '../lib/contentWidgetRegistry'
import { Button } from './design-system/Button'
import { Select } from './design-system/Select'
import { useStore } from '../state/store'
import { useProfiles } from '../state/profiles'
import { useReorderFocus } from '../lib/useReorderFocus'
import './HomeCustomizeModal.css'
import { SaveIndicator } from './design-system/Feedback'

const widgetGallery = listHomeContentWidgets()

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
  const uncertain = userPrefs?.saveState === 'unconfirmed'
  const writerStatus = userPrefs?.writerStatus ?? 'unavailable'
  const writeBlocked = uncertain || writerStatus !== 'ready'
  const saved = userPrefs?.preferences.homeSectionsConfig ?? DEFAULT_HOME_SECTIONS
  const orderedSaved = [...saved].sort((a, b) => a.order - b.order)
  const sections = [
    ...orderedSaved,
    ...DEFAULT_HOME_SECTIONS.filter(def => !saved.some(item => item.id === def.id)),
  ].map((section, index) => ({ ...section, order: index + 1 }))
  const currentDensity = userPrefs?.preferences.cardDensity ?? 'comfortable'
  const showHubSchedule = homeHubScheduleVisible(saved)
  const activityVisibility = normalizeHomeHubActivityVisibility(userPrefs?.preferences.homeHubActivityVisibility)
  const activityWidget = HOME_SIDE_HUB_CURRENT_ACTIVITY_WIDGET
  const { list: railList, rememberFocus } = useReorderFocus()

  const handleToggle = (id: string) => {
    const next = sections.map(s => s.id === id ? { ...s, visible: !s.visible } : s)
    setFailed(!userPrefs?.setHomeSectionsConfig(next))
  }

  const handleMove = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (index < 0 || index >= orderedSaved.length || targetIndex < 0 || targetIndex >= orderedSaved.length) return

    const next = [...orderedSaved]
    const temp = next[index]!
    next[index] = next[targetIndex]!
    next[targetIndex] = temp

    // Move only persisted members and retain their existing order slots.
    // The appended picker rows and Home's fallback placements are not edits.
    const reordered = next.map((section, idx) => ({ ...section, order: orderedSaved[idx]!.order }))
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
        {writerStatus !== "ready" && <div role="status" className="customize-hint">
          {writerStatus === "pending" ? "Checking preference write access…" : <>Preference write access is unavailable. Close other Kinora windows if open, then <button className="btn btn-ghost btn-small" type="button" onClick={userPrefs?.retryWriter}>Retry access</button>.</>}
        </div>}
        <section className="customize-section" aria-label="Widget gallery">
          <h3 className="customize-label widget-gallery-heading">Widget gallery</h3>
          <ul className="widget-gallery-list">
            {widgetGallery.map(({ home, sideHub }) => {
              const homeVisible = saved.some(section => section.id === home.id && section.visible)
              const homeAction = homeVisible ? 'Remove from Home' : 'Add to Home'
              const hubAction = showHubSchedule ? 'Remove from Live & Library' : 'Add to Live & Library'
              return (
                <li key={home.id} className="widget-gallery-item">
                  <div role="group" aria-label={home.pickerTitle} className="widget-gallery-controls">
                    <strong>{home.pickerTitle}</strong>
                    <p className="faint customize-hint">{home.subtitle}</p>
                    <Button disabled={writeBlocked} size="small"
                      aria-label={homeAction + ': ' + home.pickerTitle}
                      onClick={() => setFailed(!userPrefs?.setHomeSectionsConfig(withHomeWidgetVisibility(saved, home.id, !homeVisible)))}
                    >
                      {homeAction}
                    </Button>
                    {sideHub && <>
                      <Button disabled={writeBlocked} size="small"
                        aria-label={hubAction + ': ' + sideHub.title}
                        onClick={() => setFailed(!userPrefs?.setHomeSectionsConfig(withHomeHubScheduleVisibility(saved, !showHubSchedule)))}
                      >
                        {hubAction}
                      </Button>
                      <Select label="Schedule size" disabled={writeBlocked || !showHubSchedule} value={homeHubScheduleSize(saved)}
                        options={Object.entries(sideHub.sizes).map(([value, { label }]) => ({ value, label }))}
                        onChange={event => setFailed(!userPrefs?.setHomeSectionsConfig(withHomeHubScheduleSize(saved, event.currentTarget.value)))}
                      />
                    </>}
                  </div>
                </li>
              )
            })}
            <li className="widget-gallery-item">
              <div role="group" aria-label={activityWidget.title} className="widget-gallery-controls">
                <strong>{activityWidget.title}</strong>
                <p className="faint customize-hint">{activityWidget.subtitle}</p>
                {([['playback', activityWidget.playbackLabel], ['tasks', activityWidget.tasksLabel]] as const).map(([part, label]) => (
                  <Button key={part} disabled={writeBlocked} size="small"
                    aria-label={`Show ${label} summary`}
                    aria-pressed={activityVisibility[part]}
                    onClick={() => setFailed(!userPrefs?.setHomeHubActivityVisible(part, !activityVisibility[part]))}
                  >
                    {label}: {activityVisibility[part] ? 'Shown' : 'Hidden'}
                  </Button>
                ))}
              </div>
            </li>
          </ul>
        </section>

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
                disabled={writeBlocked}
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
            <button type="button" className="btn btn-ghost btn-small" disabled={writeBlocked} onClick={handleReset}>
              Reset Default
            </button>
          </div>
          <p className="faint customize-hint">
            Reorder rails already saved in this layout. Change widget placements in the gallery above.
          </p>

          <ul ref={railList} className="customize-rail-list">
            {sections.map((s, idx) => (
              <li key={s.id} className={`customize-rail-item ${!s.visible ? 'is-hidden' : ''}`}>
                {!findContentWidgetPlacement(s.id, 'home') && (
                  <button
                    type="button"
                    className="customize-visibility-btn" disabled={writeBlocked}
                    aria-label={s.visible ? `Hide ${s.title}` : `Show ${s.title}`}
                    onClick={() => handleToggle(s.id)}
                    title={s.visible ? 'Visible on Home' : 'Hidden from Home'}
                  >
                    <Icon name={s.visible ? 'eye' : 'eyeOff'} size={18} />
                  </button>
                )}
                <span className="customize-rail-title">{s.title}</span>
                <div className="customize-move-btns">
                  <button
                    type="button"
                    className="icon-btn"
                    data-move-direction="up"
                    disabled={writeBlocked || idx === 0 || idx >= orderedSaved.length}
                    aria-label={`Move ${s.title} up`}
                    onClick={() => handleMove(idx, 'up')}
                  >
                    <Icon name="up" size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    data-move-direction="down"
                    disabled={writeBlocked || idx >= orderedSaved.length - 1}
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
         {uncertain
          ? <div role="status" className="ds-save-indicator ds-save-error">Save not confirmed. Reload Kinora or switch profiles before editing again.</div>
          : <SaveIndicator status={failed ? 'error' : userPrefs?.saveState === 'unconfirmed' ? 'idle' : userPrefs?.saveState ?? 'idle'} />}
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  )
}
