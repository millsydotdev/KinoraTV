import { useState } from 'react'
import { PrismReferenceDialog } from './PrismReferenceDialog'
import { PrismDialogTrigger } from './PrismDialogTrigger'
import type { PrismOpticalScene } from './PrismOpticalSurface'

/** Dedicated Dialog-only adapter for the component parity fixture.
 * An actual owner may pass its current scene; without one the dialog remains
 * on its explicit CSS fallback. Ordinary Lab/production routes are unchanged. */
export function LabReferenceDialogStudy({ scene }: { scene?: PrismOpticalScene | null }) {
  const [name, setName] = useState('Spring launch')
  const [draft, setDraft] = useState(name)
  const [open, setOpen] = useState(false)
  const [applied, setApplied] = useState(0)
  const [failure, setFailure] = useState(false)
  return <section className="kp-reference-dialog-study" data-sample="reference-dialog" data-reference-actions={applied}>
    <PrismDialogTrigger scene={scene} className="kp-reference-dialog-trigger"
      onClick={() => { setDraft(name); setFailure(false); setOpen(true) }}>{name}</PrismDialogTrigger>
    <PrismReferenceDialog open={open} referenceStudy title="Rename Board"
      description="Everyone on the team will see the new name." scene={scene} applyLabel="Save"
      onDismiss={() => setOpen(false)} onApply={() => { setName(draft.trim()); setApplied(value => value + 1); setOpen(false) }}
      onUnavailable={() => { setFailure(true); setOpen(false) }}>
      <input aria-label="Board name" name="name" type="text" value={draft} data-dialog-initial-focus required autoComplete="off"
        onChange={event => setDraft(event.currentTarget.value)} onFocus={event => event.currentTarget.select()} />
    </PrismReferenceDialog>
    {failure && <p role="alert">A native dialog could not be opened.</p>}
  </section>
}
