import { useState } from 'react'
import { PrismReferenceCheckbox } from './PrismReferenceCheckbox'
import type { ReferenceCheckboxPigment } from './ReferenceCheckboxCap'

/** Dedicated source comparison route can mount this real native component
 * matrix without changing the shared Lab tree or production call sites. */
export function LabReferenceCheckboxStudy() {
  const [remember, setRemember] = useState(true)
  const pigments: ReferenceCheckboxPigment[] = ['blue','green','orange','pink']
  return <section data-sample="reference-checkbox-study" aria-label="Reference checkbox variants" style={{ display: 'grid', gap: 16 }}>
    <PrismReferenceCheckbox referenceStudy label="Remember this device" checked={remember} onChange={event => setRemember(event.currentTarget.checked)} />
    <PrismReferenceCheckbox referenceStudy label="Circle" shape="circle" defaultChecked={false} />
    {pigments.map(pigment => <PrismReferenceCheckbox key={pigment} referenceStudy pigment={pigment} label={pigment[0]!.toUpperCase()+pigment.slice(1)} defaultChecked />)}
    <PrismReferenceCheckbox referenceStudy size="small" label="Small" defaultChecked />
    <PrismReferenceCheckbox referenceStudy size="large" label="Large" description="Optional description" defaultChecked />
    <PrismReferenceCheckbox referenceStudy label="Disabled" defaultChecked disabled />
    <PrismReferenceCheckbox label="Mixed" indeterminate />
  </section>
}
