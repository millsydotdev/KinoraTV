import { useState } from 'react'
import { PrismButton, PrismCard, PrismInput } from './PrismControls'

/** Actual first-party Input in a native local-only form. This mirrors the
 * official documentation hero's semantic scenario, not its markup or optics. */
export function LabInputStudy() {
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState('')
  return <PrismCard data-sample="input-native-form">
    <h2>Native input and validation</h2>
    <form aria-label="Local email sample" style={{ display: 'grid', gap: '.75rem' }} onSubmit={event => {
      event.preventDefault()
      setSubmitted(String(new FormData(event.currentTarget).get('email') ?? ''))
      setError('')
    }}>
      <PrismInput label="Email" size="large" type="email" name="email" required autoComplete="email"
        placeholder="you@example.com" error={error || undefined}
        onInvalid={event => setError(event.currentTarget.validity.valueMissing
          ? 'Enter your email address.' : 'Enter a valid email address.')}
        onInput={() => { setError(''); setSubmitted('') }} />
      <PrismButton type="submit" size="large" variant="primary">{submitted ? 'Subscribed' : 'Subscribe'}</PrismButton>
      <output aria-label="Local confirmed submission">{submitted}</output>
    </form>
    <div data-sample="input-native-clear" style={{ marginBlockStart: '1rem' }}>
      <PrismInput label="Collection name" size="large" clearable placeholder="Collection name" />
    </div>
  </PrismCard>
}
