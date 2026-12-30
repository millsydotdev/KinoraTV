// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import {
  dateReelStockAt, dateReelStockInAnHour, dateReelStockNextMonday, LabDateReelParityFixture,
} from './LabDateReelParityFixture'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('comparison fixture keeps forced-colors system controls and documents exact source geometry', () => {
  const css = readFileSync('src/components/prism-controls/LabDateReelParityFixture.css', 'utf8')
  expect(css).toContain('max-width: 36rem')
  expect(css).toContain('height: 26rem')
  expect(css).toContain('@media (forced-colors: active)')
  expect(css).toContain('background: ButtonFace')
  expect(css).toContain('color: ButtonText')
  expect(css).toContain(':root:lang(tr) .kp-date-reel-stock-say-en')
  expect(css).toContain(':root:lang(tr) .kp-date-reel-stock-say-tr')
})

test('relative stock shortcut dates use local civil dates and pin tomorrow at nine', () => {
  const monday = new Date(2026, 5, 1, 13, 17, 0, 0)
  expect(dateReelStockAt(1, monday)).toBe('2026-06-02T09:00')
  expect(dateReelStockNextMonday(monday)).toBe(7)
  expect(dateReelStockAt(dateReelStockNextMonday(monday), monday)).toBe('2026-06-08T09:00')
  expect(dateReelStockInAnHour(monday)).toBe('2026-06-01T14:00')
  expect(dateReelStockInAnHour(new Date(2026, 5, 1, 23, 17, 0, 0))).toBe('2026-06-02T00:00')
  expect(dateReelStockInAnHour(new Date(2026, 5, 1, 23, 59, 59, 999))).toBe('2026-06-02T00:00')
})

test('stock fixture mounts the real reel with five-minute steps and drives each shortcut', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 5, 1, 13, 17, 0, 0))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    act(() => root.render(<LabDateReelParityFixture />))
    const specimen = host.querySelector<HTMLElement>('[data-sample="date-reel-stock"]')!
    expect(specimen.querySelector('.kr-reel')?.getAttribute('aria-labelledby')).toBeTruthy()
    expect(specimen.querySelector<HTMLInputElement>('input[type="hidden"]')?.value).toBe('2026-06-02T09:00')
    expect(specimen.querySelector('[data-stock-surface]')).toBeNull()
    expect(specimen.querySelector('[data-field="minute"]')?.getAttribute('aria-label')).toMatch(/minute/i)
    expect(specimen.querySelector('[role=spinbutton][data-field=minute]')).toBeTruthy()
    const value = () => specimen.querySelector<HTMLElement>('.kp-date-reel-stock-announcement')?.dataset.currentValue
    const click = (label: string) => {
      const button = [...specimen.querySelectorAll('button')].find(item => item.textContent?.includes(label))
      expect(button).toBeTruthy()
      act(() => button?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    }
    click('In an hour')
    expect(value()).toBe('2026-06-01T14:00')
    click('Tomorrow, 9:00')
    expect(value()).toBe('2026-06-02T09:00')
    click('Monday, 9:00')
    expect(value()).toBe('2026-06-08T09:00')
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
  }
})

test('direct keyboard reel changes update the operator callback with the actual selected value', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 5, 1, 13, 17, 0, 0))
  const onStateChange = vi.fn()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    act(() => root.render(<LabDateReelParityFixture onStateChange={onStateChange} />))
    const minute = host.querySelector<HTMLElement>('[role=spinbutton][data-field=minute]')!
    act(() => minute.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(onStateChange).toHaveBeenCalledWith('2026-06-02T09:05')
    expect(host.querySelector('.kp-date-reel-stock-announcement')?.getAttribute('data-current-value')).toBe('2026-06-02T09:05')
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
  }
})

test('stock shortcut names follow the document English or Turkish language', () => {
  const original = document.documentElement.lang
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    document.documentElement.lang = 'tr'
    act(() => root.render(<LabDateReelParityFixture />))
    const buttons = [...host.querySelectorAll('button')].map(button => button.textContent?.trim())
    expect(host.querySelector('.kr-reel strong')?.textContent).toBe('Gönderim zamanı')
    expect(buttons.some(label => label?.includes('Bir saat sonra'))).toBe(true)
    expect(buttons.some(label => label?.includes('Yarın, 09:00'))).toBe(true)
    expect(buttons.some(label => label?.includes('Pazartesi, 09:00'))).toBe(true)
  } finally {
    act(() => root.unmount())
    host.remove()
    document.documentElement.lang = original
  }
})
