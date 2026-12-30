import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { NotificationProvider, useNotifications } from '../Notifications'
import { PrismButton } from './PrismControls'
import { ToastNotificationGlyph } from './ToastNotificationGlyph'
import { labCustomDefaults, resolveLabAppearance } from './labAppearance'
import './components-parity-lab.css'

const COLS = 13
const ROWS = 7

/** Match the pinned demo's edge-faded 13 by 7 grid. */
export function toastParityGridFade(col: number, row: number) {
  const distance = Math.hypot((col - (COLS - 1) / 2) / (COLS / 2), (row - (ROWS - 1) / 2) / (ROWS / 2))
  return Math.min(1, Math.max(0, (1 - distance) / 0.45))
}

const stockNews = [
  { title: 'Event created', description: 'Friday, June 12 at 10:00', action: 'Undo' },
  { title: 'Message sent', description: 'To the whole design team', action: 'Undo' },
  { title: 'Hollis joined the board', description: 'They can edit the launch plan', action: 'Open' },
  { title: 'Invoice sent', description: 'Inès Moreau · $240.00', action: 'View' },
] as const

function ToastBasicControls({ initialIndex }: { initialIndex: number }) {
  const { push } = useNotifications()
  const count = useRef(((initialIndex % stockNews.length) + stockNews.length) % stockNews.length)
  const [lastIndex, setLastIndex] = useState<number | null>(null)
  const notify = useCallback(() => {
    const index = count.current % stockNews.length
    count.current += 1
    const notice = stockNews[index]!
    setLastIndex(index)
    // The pinned demo supplies an action label only. The app API requires a
    // callback, so this no-op preserves the stock action's lack of side effect.
    push(notice.title, notice.description, { action: { label: notice.action, run: () => {} }, duration: 5_000, inAppOnly: true })
  }, [push])

  return <main className="kp-toast-basic-route" data-parity-family="toast"
    data-parity-specimen="glass-toast-basic" data-parity-reference="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
    data-parity-state={lastIndex === null ? 'idle' : String(lastIndex)} data-toast-stock-index={lastIndex ?? ''}>
    <section className="kp-toast-basic-stage" aria-label="Toast demo">
      <div aria-hidden="true" className="kp-toast-basic-grid">
        {Array.from({ length: COLS * ROWS }, (_, index) => (
          <span key={index} className="kp-toast-basic-cell" style={{ opacity: toastParityGridFade(index % COLS, Math.floor(index / COLS)) }}>
            <span className="kp-toast-basic-grid-top" />
            <span className="kp-toast-basic-grid-left" />
          </span>
        ))}
      </div>
      <PrismButton size="large" decoration={<ToastNotificationGlyph size={18} />} onClick={notify}>Notify</PrismButton>
    </section>
  </main>
}

/** Exact pinned Toast Basic fixture, isolated from real product notifications. */
export function ToastBasicParityFixture({ initialIndex = 0 }: { initialIndex?: number }) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = new Map(Array.from(root.attributes, attribute => [attribute.name, attribute.value]))
    root.dataset.mode = 'desktop'
    resolveLabAppearance(root, 'kinora-default', 'full', false, labCustomDefaults, true)
    return () => {
      for (const attribute of Array.from(root.attributes)) if (!previous.has(attribute.name)) root.removeAttribute(attribute.name)
      for (const [name, value] of previous) root.setAttribute(name, value)
    }
  }, [])
  if (!import.meta.env.DEV) return null
  return <NotificationProvider toastPlacement="top-end" persistHistory={false}>
    <ToastBasicControls initialIndex={Number.isInteger(initialIndex) ? initialIndex : 0} />
  </NotificationProvider>
}
