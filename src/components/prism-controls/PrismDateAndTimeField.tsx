import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import './PrismDateAndTimeField.css'

export type PrismDateAndTimeStep = 1 | 5 | 10 | 15 | 30
export const PRISM_CIVIL_MIN = '1900-01-01T00:00'
export const PRISM_CIVIL_MAX = '2100-12-31T23:59'

/** A civil-minute index, for validation only. Never converts a wall clock into an instant or timezone. */
export function prismCivilMinute(value: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return undefined
  const [, yr, mo, da, hr, mi] = match
  const [y, m, d, h, min] = [yr, mo, da, hr, mi].map(Number) as [number, number, number, number, number]
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || h > 23 || min > 59) return undefined
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  const months = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (d < 1 || d > months[m - 1]!) return undefined
  const years = y - 1
  const elapsedDays = 365 * years + Math.floor(years / 4) - Math.floor(years / 100) + Math.floor(years / 400)
    + months.slice(0, m - 1).reduce((a, b) => a + b, 0) + d - 1
  return elapsedDays * 1440 + h * 60 + min
}

export function prismCivilMinuteError(value: string, min: string, max: string, step: PrismDateAndTimeStep, required = false): string | undefined {
  const lower = prismCivilMinute(min), upper = prismCivilMinute(max)
  if (lower === undefined || upper === undefined || lower > upper || ![1, 5, 10, 15, 30].includes(step)) return 'Date and time limits are unavailable.'
  if (!value) return required ? 'Choose a date and time.' : undefined
  const actual = prismCivilMinute(value)
  if (actual === undefined) return 'Enter a complete valid date and time.'
  if (actual < lower || actual > upper) return 'Choose a date and time within the allowed range.'
  if ((actual - lower) % step !== 0) return `Choose a time on the ${step}-minute interval.`
  return undefined
}

interface PrismDateAndTimeFieldProps {
  label: string
  /** A local civil minute (YYYY-MM-DDTHH:mm), not a UTC timestamp. Empty means unset. */
  value: string
  onValueChange: (value: string) => void
  name?: string
  description?: string
  min?: string
  max?: string
  /** Minute increment. The underlying native field receives seconds. */
  step?: PrismDateAndTimeStep
  required?: boolean
  disabled?: boolean
  allowClear?: boolean
}

/** The browser owns segmented editing, picker activation, keyboard, locale and form validation. */
export function PrismDateAndTimeField({ label, value, onValueChange, name, description, min = PRISM_CIVIL_MIN,
  max = PRISM_CIVIL_MAX, step = 1, required = false, disabled = false, allowClear = true }: PrismDateAndTimeFieldProps) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [attempt, setAttempt] = useState<{ owner: string; raw: string } | null>(null)
  useEffect(() => setAttempt(null), [value])
  const draft = attempt?.owner === value ? attempt.raw : value
  const badLimits = prismCivilMinuteError('', min, max, step)
  const inactive = disabled || Boolean(badLimits)
  const error = prismCivilMinuteError(draft, min, max, step, required)
  useLayoutEffect(() => input.current?.setCustomValidity(error ?? ''), [error])
  // Retain a visible invalid draft for correction, without passing it to the caller.
  const change = (raw: string) => {
    if (inactive) return
    if (prismCivilMinuteError(raw, min, max, step, required)) { setAttempt({ owner: value, raw }); return }
    setAttempt(null)
    if (raw !== value) onValueChange(raw)
  }
  return <div className="kp-date-time-field" data-invalid={Boolean(error) || undefined}>
    <label htmlFor={id}>{label}{required && <span aria-hidden="true"> *</span>}</label>
    <div className="kp-date-time-control">
      <input ref={input} id={id} type="datetime-local" name={name} value={draft} min={min} max={max} step={step * 60}
        required={required} disabled={inactive} aria-invalid={Boolean(error) || undefined}
        aria-describedby={[`${id}-local`, description ? `${id}-description` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ')}
        data-native-date-time-keys="true" onChange={event => change(event.currentTarget.value)} />
      {allowClear && <button className="kp-date-time-clear" type="button" aria-label={`Clear ${label}`} disabled={inactive || !draft}
        onClick={() => { input.current?.focus(); change('') }}>Clear</button>}
    </div>
    {description && <span className="kp-date-time-hint" id={`${id}-description`}>{description}</span>}
    <span className="kp-date-time-hint" id={`${id}-local`}>Local date and time</span>
    {error && <span className="kp-date-time-error" id={`${id}-error`} role="status">{error}</span>}
  </div>
}
