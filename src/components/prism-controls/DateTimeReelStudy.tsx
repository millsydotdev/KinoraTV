import { useState } from 'react'
import { DateTimeReel } from './PrismDateTimeReel'

const initial = '2026-12-25T09:00'

/** Lab-only controlled fixture for the first-party date/time wheel family. */
export function DateTimeReelStudy() {
  const [value, setValue] = useState<string | null>(initial)
  const [disabled, setDisabled] = useState(false)
  const [locale, setLocale] = useState<'en-US' | 'de-DE' | 'ar-EG'>('en-US')
  return (
    <section className="kp-date-time-study" aria-label="Date and time reel study">
      <div className="kp-date-time-study-heading">
        <h2>Date and time reel</h2>
        <p>Separate scheduling control. Existing date fields are unchanged.</p>
      </div>
      <div className="kp-date-time-study-controls">
        <label>Locale
          <select value={locale} onChange={event => setLocale(event.currentTarget.value as typeof locale)}>
            <option value="en-US">English (US)</option>
            <option value="de-DE">Deutsch</option>
            <option value="ar-EG">العربية</option>
          </select>
        </label>
        <label><input type="checkbox" checked={disabled} onChange={event => setDisabled(event.currentTarget.checked)} /> Disabled</label>
        <button type="button" disabled={disabled} onClick={() => setValue(initial)}>Reset</button>
      </div>
      <DateTimeReel value={value} onChange={setValue} initial={initial} locale={locale}
        label={locale === 'de-DE' ? 'Sendezeit' : locale === 'ar-EG' ? 'وقت الإرسال' : 'Schedule time'}
        disabled={disabled} name="lab-schedule-time" />
    </section>
  )
}
