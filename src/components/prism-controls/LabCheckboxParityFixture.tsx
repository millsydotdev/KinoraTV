import { useState } from 'react'
import { PrismReferenceCheckbox } from './PrismReferenceCheckbox'

export type CheckboxParityState = 'checked' | 'unchecked'

/** Exact two-row specimen from the pinned checkbox demo. The ordinary native
 * checkbox remains the input, so browser Tab focus and Space activation are
 * available to the capture operator without programmatic focus. */
export function LabCheckboxParityFixture({ initialState = 'checked' }: { initialState?: CheckboxParityState }) {
  const [remember, setRemember] = useState(initialState === 'checked')
  return <section className="kp-parity-checkbox-fixture" aria-label="Checkbox demo specimen"
    data-parity-state={remember ? 'checked' : 'unchecked'}>
    <PrismReferenceCheckbox referenceStudy label="Remember this device" checked={remember}
      onChange={event => setRemember(event.currentTarget.checked)} />
    <PrismReferenceCheckbox referenceStudy label="Circle" shape="circle" checked={false} />
  </section>
}
