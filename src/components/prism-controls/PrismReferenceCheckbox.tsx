import { forwardRef } from 'react'
import { PrismCheckbox, type PrismCheckboxProps } from './PrismCheckbox'
import type { ReferenceCheckboxSize, ReferenceCheckboxShape, ReferenceCheckboxPigment } from './ReferenceCheckboxCap'
import './PrismReferenceCheckbox.css'

export interface PrismReferenceCheckboxProps extends Omit<PrismCheckboxProps, 'optical'|'comparisonStudy'|'referenceAppearance'|'size'> {
  size?: ReferenceCheckboxSize
  shape?: ReferenceCheckboxShape
  /** Lab-only explicit pigment; normal controls inherit the action role. */
  pigment?: ReferenceCheckboxPigment
  referenceStudy?: boolean
  optical?: boolean
}

/** First-party reference finish; the existing Prism native checkbox owns
 * activation, state, keyboard, reset, read-only/mixed and form submission. */
export const PrismReferenceCheckbox = forwardRef<HTMLInputElement, PrismReferenceCheckboxProps>(function PrismReferenceCheckbox({
  size = 'medium', shape = 'rounded', pigment, referenceStudy = false, optical = true, className = '', ...props
}, ref) {
  return <PrismCheckbox {...props} ref={ref} optical={false}
    className={'kp-reference-checkbox ' + className}
    referenceAppearance={{ size, shape, study: referenceStudy, pigment: referenceStudy ? pigment ?? 'blue' : undefined, optical }} />
})
