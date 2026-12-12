import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'
import { Icon, type IconName } from '../../components/Icon'
import type { InputAction, InputSourceKind } from '../../lib/inputManager'
import { getTopOverlay } from '../../lib/overlayFocus'
import { focusAndReveal } from '../../lib/remoteNav'
import type { ThemeMode } from '../../lib/theme'

const THEME_MODE_OPTIONS = [
  { value: 'dark', icon: 'moon', title: 'Dark', description: 'Kinora Deep Black' },
  { value: 'midnight', icon: 'star', title: 'Midnight', description: 'Deep Nocturnal Navy' },
  { value: 'dim', icon: 'desktop', title: 'Dim', description: 'Warm Muted Graphite' },
  { value: 'slate', icon: 'film', title: 'Slate', description: 'Mineral Cold Grey' },
  { value: 'oled', icon: 'sparkles', title: 'OLED', description: 'Absolute Pure Black' },
  { value: 'light', icon: 'sun', title: 'Light', description: 'Daylight High Contrast' },
  { value: 'system', icon: 'desktop', title: 'System', description: 'Follow your OS setting' },
] as const satisfies readonly { value: ThemeMode; icon: IconName; title: string; description: string }[]

export function SettingsThemeChoices({ selected, onChoose }: {
  selected: ThemeMode
  onChoose: (value: ThemeMode) => void
}) {
  const group = useRef<HTMLDivElement>(null)
  const move = useCallback((direction: 'first' | 'last' | 'next' | 'previous', source?: 'remote' | 'gamepad') => {
    const controls = [...(group.current?.querySelectorAll<HTMLButtonElement>('button[role="radio"]') ?? [])]
    const index = controls.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return false
    const next = direction === 'first' ? 0 : direction === 'last' ? controls.length - 1
      : (index + controls.length + (direction === 'next' ? 1 : -1)) % controls.length
    const option = THEME_MODE_OPTIONS[next]
    const control = controls[next]
    if (!option || !control) return false
    onChoose(option.value)
    if (source) focusAndReveal(control, true, source)
    else control.focus()
    return true
  }, [onChoose])

  useEffect(() => {
    const onInput = (event: Event) => {
      if (event.defaultPrevented || getTopOverlay()) return
      const detail = (event as CustomEvent<{ action: InputAction; source: InputSourceKind }>).detail
      if ((detail?.source === 'remote' || detail?.source === 'gamepad') &&
          (detail.action === 'left' || detail.action === 'right') &&
          move(detail.action === 'left' ? 'previous' : 'next', detail.source)) event.preventDefault()
    }
    window.addEventListener('kinora:input-action', onInput)
    return () => window.removeEventListener('kinora:input-action', onInput)
  }, [move])

  const handleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const direction = event.key === 'Home' ? 'first' : event.key === 'End' ? 'last'
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? 'previous'
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 'next' : null
    if (direction && move(direction)) event.preventDefault()
  }

  return (
    <div ref={group} className="settings-theme-cards-grid" role="radiogroup" aria-label="Theme mode" data-tour="appearance-theme" onKeyDown={handleKey}>
      {THEME_MODE_OPTIONS.map(({ value, icon, title, description }) => {
        const active = selected === value
        return (
          <button
            key={value}
            type="button"
            className={`settings-theme-option-card ${active ? 'is-active' : ''}`}
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChoose(value)}
          >
            {active && <span className="settings-theme-badge"><Icon name="check" size={11} /></span>}
            <Icon name={icon} size={24} />
            <span className="settings-theme-name">{title}</span>
            <span className="settings-theme-sub">{description}</span>
          </button>
        )
      })}
    </div>
  )
}
