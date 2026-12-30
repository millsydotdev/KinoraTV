import { useState } from 'react'
import { PrismSlider } from './PrismSelection'

/** Exact RangeSlider demo values, icons, and w-full/max-w-sm content width. */
export function LabRangeSliderParityFixture({ initialValue = 40 }: { initialValue?: number }) {
  const [value, setValue] = useState(initialValue)
  return <section className="kp-parity-range-slider-fixture" aria-label="Range Slider demo specimen"
    data-parity-state={String(value)}>
    <PrismSlider label="Brightness" value={value} min={0} max={100} step={1} valueText={String(value)}
      startIcon="moon" endIcon="sun" onValueChange={setValue} />
  </section>
}
