import { forwardRef } from 'react'
import { Select, type SelectProps } from '../design-system/Select'
import './prism-controls.css'

export const PrismSelect = forwardRef<HTMLSelectElement, SelectProps>(function PrismSelect({ className = '', ...props }, ref) {
  return <Select {...props} ref={ref} className={`kp-select ${className}`} />
})

export { PrismRangeSlider as PrismSlider } from './PrismRangeSlider'

export { PrismSegmentedTabs as PrismTabs } from './PrismSegmentedTabs'
