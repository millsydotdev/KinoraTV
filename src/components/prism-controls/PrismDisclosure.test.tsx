// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, expect } from 'vitest'
import { PrismAccordion, PrismCounter, PrismProgress } from './PrismDisclosure'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('disclosure is native, counters are quiet by default, and progress exposes only actual values', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (percent?: number) => act(() => root.render(<>
    <PrismAccordion label="Details" groupName="test-details" items={[{key:'example',label:'Audio',panel:'Original audio'}]} />
    <PrismCounter label="Downloads" formattedValue="3 files" />
    <PrismProgress label="Download progress" percent={percent} />
  </>))
  try {
    render(32)
    expect(host.querySelector('details')?.getAttribute('name')).toBe('test-details')
    expect(host.querySelector('summary')?.textContent).toBe('Audio')
    expect(host.querySelector('.kp-counter')?.textContent).toBe('Downloads 3 files')
    expect(host.querySelector('.kp-counter')?.hasAttribute('aria-live')).toBe(false)
    expect(host.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('32')
    render(NaN)
    expect(host.querySelector('[role=progressbar]')?.hasAttribute('aria-valuenow')).toBe(false)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
