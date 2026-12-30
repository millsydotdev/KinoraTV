import { useState } from 'react'
import { PrismButton, PrismButtonGroup } from './PrismControls'
import { createPrismDateTimeReelController, DateTimeReel } from './PrismDateTimeReel'
import './LabDateReelParityFixture.css'
import type { PrismSceneOptions } from './PrismSceneDecoration'

const pad = (value: number) => String(value).padStart(2, '0')
const Say = ({ en, tr }: { en: string; tr: string }) => <>
  <span className="kp-date-reel-stock-say-en">{en}</span>
  <span className="kp-date-reel-stock-say-tr">{tr}</span>
</>

/** Local civil time, matching the pinned demo without converting to an instant. */
export function dateReelStockAt(days: number, now = new Date()) {
  const date = new Date(now)
  date.setDate(date.getDate() + days)
  date.setHours(9, 0, 0, 0)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function dateReelStockInAnHour(now = new Date()) {
  const nextHour = new Date(now)
  nextHour.setHours(now.getHours() + 1, 0, 0, 0)
  return `${nextHour.getFullYear()}-${pad(nextHour.getMonth() + 1)}-${pad(nextHour.getDate())}T${pad(nextHour.getHours())}:00`
}

export function dateReelStockNextMonday(now = new Date()) {
  return (8 - now.getDay()) % 7 || 7
}

export function LabDateReelParityFixture({ optical, onStateChange }: { optical?: PrismSceneOptions; onStateChange?: (value: string) => void }) {
  const [defaultValue] = useState(() => dateReelStockAt(1))
  const [controller] = useState(() => createPrismDateTimeReelController(null, 'datetime'))
  const [value, setValue] = useState<string | null>(null)
  const locale = typeof document === 'undefined'
    ? 'en-US'
    : document.documentElement.lang || navigator.language || 'en-US'
  const setControllerValue = (next: string) => {
    if (controller.setValue(next)) { setValue(next); onStateChange?.(next) }
  }
  const buttonOptical = (tint?: [number, number, number]) => optical ? { ...optical, material: 'clear' as const, role: 'content' as const, tint } : undefined
  const turkish = typeof document !== 'undefined' && document.documentElement.lang === 'tr'
  const when = value ? new Date(value) : null
  const spokenValue = when?.toLocaleString(locale, {
    weekday: 'long', month: 'long', day: 'numeric',
    hour: turkish ? '2-digit' : 'numeric', minute: '2-digit',
  }) ?? ''

  return <section className="kp-date-reel-stock" data-sample="date-reel-stock" aria-label={turkish?'Tarih makarası stok karşılaştırma örneği':'Date reel stock comparison fixture'}>
    <DateTimeReel mode="datetime" variant="inline" controller={controller} defaultValue={defaultValue}
      minuteStep={5} locale={locale} label={turkish?'Gönderim zamanı':'Send at'} onChange={next => { setValue(next); onStateChange?.(next ?? '') }} />
    <PrismButtonGroup aria-label={turkish?'Zamanlama kısayolları':'Date reel schedule shortcuts'} className="kp-date-reel-stock-actions">
      <PrismButton size="small" variant="secondary" optical={buttonOptical([249,115,22])} className="kp-date-reel-stock-action" data-stock-tint="orange" data-reference-material="tinted" data-candidate-material="clear-tint-approximation"
        onClick={() => setControllerValue(dateReelStockInAnHour())}><Say en="In an hour" tr="Bir saat sonra" /></PrismButton>
      <PrismButton size="small" variant="secondary" optical={buttonOptical()} className="kp-date-reel-stock-action" data-reference-material="liquid" data-candidate-material="clear-surface-candidate"
        onClick={() => setControllerValue(dateReelStockAt(1))}><Say en="Tomorrow, 9:00" tr="Yarın, 09:00" /></PrismButton>
      <PrismButton size="small" variant="secondary" optical={buttonOptical([147,51,234])} className="kp-date-reel-stock-action" data-stock-tint="purple" data-reference-material="tinted" data-candidate-material="clear-tint-approximation"
        onClick={() => setControllerValue(dateReelStockAt(dateReelStockNextMonday()))}><Say en="Monday, 9:00" tr="Pazartesi, 09:00" /></PrismButton>
    </PrismButtonGroup>
    <p className="kp-date-reel-stock-announcement" aria-live="polite" data-current-value={value ?? ''}>{spokenValue}</p>
  </section>
}
