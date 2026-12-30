import { useLayoutEffect, useState } from 'react'
import { type DropdownSelectOption } from '../design-system/DropdownSelect'
import { PrismReferenceSelect } from './PrismReferenceSelect'
import { SELECT_OWNED_SCENE, useOwnedPopoverScene } from './PrismPopoverOwnedScene'
import { resolveLabAppearance, labCustomDefaults } from './labAppearance'
import './components-parity-lab.css'

const options: DropdownSelectOption[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'express', label: 'Express' },
  { value: 'same-day', label: 'Same day' },
  { value: 'pickup', label: 'Pickup (closed today)', disabled: true },
]

/** Source-aligned Delivery Select specimen, isolated from the audio Select study. */
export function LabSelectDeliveryFixture({ initialValue = '' }: { initialValue?: string }) {
  const [value, setValue] = useState(initialValue)
  const { owner, canvas, scene } = useOwnedPopoverScene(false, SELECT_OWNED_SCENE)
  return <section className="kp-parity-select-delivery" aria-label="Delivery Select specimen"
    data-parity-selected-value={value || 'empty'}>
    <div ref={node => { owner.current = node }} className="kp-parity-select-stage" data-select-parity-study="">
      <canvas ref={canvas} className="kp-parity-select-backdrop" aria-hidden="true" />
      <PrismReferenceSelect
        label="Delivery"
        scene={scene}
        triggerRole="content"
        value={value}
        onChange={setValue}
        placeholder="Choose a speed"
        options={options}
      />
    </div>
  </section>
}

/** Dedicated DEV capture route: exact stock palette, no saved-preference I/O. */
export function LabSelectParityRoute({ initialValue = '', light = false }: { initialValue?: string; light?: boolean }) {
  useLayoutEffect(() => {
    if (!import.meta.env.DEV) return
    const root = document.documentElement
    const previous = new Map(Array.from(root.attributes, attribute => [attribute.name, attribute.value]))
    root.dataset.mode = 'desktop'
    resolveLabAppearance(root, light ? 'light' : 'kinora-default', 'full', false, labCustomDefaults, true)
    return () => {
      for (const attribute of Array.from(root.attributes)) if (!previous.has(attribute.name)) root.removeAttribute(attribute.name)
      for (const [name, value] of previous) root.setAttribute(name, value)
    }
  }, [light])
  if (!import.meta.env.DEV) return null
  return <main className="kp-select-parity-route" data-parity-family="select" data-parity-specimen="glass-select-basic"
    data-parity-reference="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
    data-parity-state={initialValue || 'empty'}><LabSelectDeliveryFixture initialValue={initialValue} /></main>
}
