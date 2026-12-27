import { createRoot } from 'react-dom/client'
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Icon } from './components/Icon'
import './styles/global.css'
import './tab-bar-comparison.css'

type ComparisonMode = 'basic' | 'lens'
type TabMode = 'basic' | 'frosted' | 'liquid'
type TabItem = { value: string; label: string; icon: 'music' | 'library' | 'heart' | 'user' | 'home' | 'search' | 'mail'; disabled?: boolean }

const musicItems: TabItem[] = [
  { value: 'music', label: 'Music', icon: 'music' },
  { value: 'library', label: 'Library', icon: 'library' },
  { value: 'saved', label: 'Saved', icon: 'heart' },
  { value: 'profile', label: 'Profile', icon: 'user' },
]
const lensItems: TabItem[] = [
  { value: 'home', label: 'Home', icon: 'home' },
  { value: 'search', label: 'Search', icon: 'search' },
  { value: 'inbox', label: 'Inbox', icon: 'mail' },
  { value: 'profile', label: 'Profile', icon: 'user' },
]

function TabBar({ items, label, mode, id, showPanels = false }: {
  items: readonly TabItem[]; label: string; mode: TabMode; id: string; showPanels?: boolean
}) {
  const [selected, setSelected] = useState(items[0]?.value ?? '')
  const listRef = useRef<HTMLDivElement>(null)
  const activeIndex = Math.max(0, items.findIndex(item => item.value === selected))
  const enabled = items.flatMap((item, index) => item.disabled ? [] : [{ item, index }])
  const choose = (item: TabItem) => { if (!item.disabled) setSelected(item.value) }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
    const current = enabled.findIndex(entry => entry.item.value === selected)
    const owner = event.currentTarget.closest<HTMLElement>('[dir]') ?? document.documentElement
    const rtl = (owner.getAttribute('dir') || getComputedStyle(event.currentTarget).direction) === 'rtl'
    const move = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0
    const nextIndex = move ? (current + move + enabled.length) % enabled.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 : -1
    if (nextIndex < 0 || !enabled[nextIndex]) return
    event.preventDefault()
    const target = enabled[nextIndex]!
    setSelected(target.item.value)
    listRef.current?.querySelector<HTMLButtonElement>(`[data-tab-value="${target.item.value}"]`)?.focus()
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.buttons & 1) === 0) return
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('[role="tab"]')
    const item = items.find(candidate => candidate.value === target?.dataset.tabValue)
    if (item) choose(item)
  }

  return <div className={`kinora-tabbar-wrap kinora-tabbar-wrap--${mode}`}>
    <div ref={listRef} className="kinora-tabbar" role="tablist" aria-label={label} aria-orientation="horizontal"
      data-kinora-tabbar="" data-lens-mode={mode} data-active-index={activeIndex}
      style={{ '--tabbar-count': items.length, '--tabbar-index': activeIndex } as React.CSSProperties}
      onKeyDown={onKeyDown} onPointerMove={onPointerMove}>
      <span className="kinora-tabbar-lens" aria-hidden="true" />
      {items.map(item => {
        const active = item.value === selected
        return <button key={item.value} id={`${id}-${item.value}`} data-tab-value={item.value} type="button" role="tab"
          aria-selected={active} aria-controls={showPanels ? `${id}-panel-${item.value}` : undefined}
          tabIndex={active ? 0 : -1} disabled={item.disabled} className="kinora-tabbar-item"
          onClick={() => choose(item)} onFocus={() => choose(item)}>
          <span className="kinora-tabbar-icon" aria-hidden="true">{item.icon === 'mail'
            ? <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></svg>
            : <Icon name={item.icon} size={28} />}</span>
          <span className="kinora-tabbar-label">{item.label}</span>
        </button>
      })}
    </div>
    {showPanels && items.map(item => <div key={item.value} id={`${id}-panel-${item.value}`} role="tabpanel"
      aria-labelledby={`${id}-${item.value}`} hidden={item.value !== selected} className="kinora-tabbar-panel">
      {item.label}
    </div>)}
  </div>
}

function GridBackdrop() {
  const cells = Array.from({ length: 13 * 7 }, (_, index) => {
    const col = index % 13, row = Math.floor(index / 13)
    const distance = Math.hypot((col - 6) / 6.5, (row - 3) / 3.5)
    const opacity = Math.min(1, Math.max(0, (1 - distance) / 0.45))
    return <span key={index} className="kinora-tabbar-grid-cell" style={{ opacity }} />
  })
  return <div aria-hidden="true" className="kinora-tabbar-grid">{cells}</div>
}

export function TabBarComparison({ mode = 'basic', palette = 'kinora' }: { mode?: ComparisonMode; palette?: 'kinora' | 'reference' }) {
  const id = useId().replace(/:/g, '')
  if (mode === 'basic') return <main className="tabbar-stage tabbar-stage--basic" data-tabbar-variant="basic" data-tabbar-palette={palette}>
    <section className="tabbar-basic-demo" aria-label="Music library tab bar example">
      <GridBackdrop />
      <TabBar id={`${id}-music`} items={musicItems} label="Music library" mode="basic" showPanels />
    </section>
  </main>
  return <main className="tabbar-stage tabbar-stage--lens" data-tabbar-variant="lens" data-tabbar-palette={palette}>
    <section className="tabbar-lens-demo" aria-label="Frosted and liquid lens tab bars">
      <TabBar id={`${id}-frosted`} items={lensItems} label="Frosted lens" mode="frosted" />
      <TabBar id={`${id}-liquid`} items={lensItems} label="Liquid lens" mode="liquid" />
    </section>
  </main>
}

const params = new URLSearchParams(location.search)
const mode = params.get('variant') === 'lens' ? 'lens' : 'basic'
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dir = params.get('dir') === 'rtl' ? 'rtl' : 'ltr'
const palette = params.get('palette') === 'reference' ? 'reference' : 'kinora'
document.documentElement.dataset.tabbarCapturePalette = palette
const root = document.getElementById('root')
if (root) createRoot(root).render(<TabBarComparison mode={mode} palette={palette} />)
