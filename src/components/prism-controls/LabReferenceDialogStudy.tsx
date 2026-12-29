import { useState } from 'react'
import { PrismReferenceDialog } from './PrismReferenceDialog'
import type { PrismOpticalScene } from './PrismOpticalSurface'

/** Dedicated Dialog-only adapter for the actual component parity fixture.
 * The fixture owner publishes a static genuine canvas scene and actual
 * Appearance defaults. Ordinary Lab/production routes remain unchanged. */
export function LabReferenceDialogStudy({ scene }: { scene?: PrismOpticalScene | null }) {
  const [open, setOpen] = useState(false)
  const [applied, setApplied] = useState(0)
  const [failure, setFailure] = useState(false)
  return <section className="kp-reference-dialog-study" data-sample="reference-dialog" data-reference-actions={applied}>
    <button type="button" className="kp-reference-dialog-trigger" aria-haspopup="dialog"
      onClick={() => { setFailure(false); setOpen(true) }}>Playback options</button>
    <PrismReferenceDialog open={open} referenceStudy title="Playback preferences"
      description="Adjust audio and subtitles." scene={scene}
      onDismiss={() => setOpen(false)} onApply={() => { setApplied(value => value + 1); setOpen(false) }}
      onUnavailable={() => { setFailure(true); setOpen(false) }}>
      Playback settings
    </PrismReferenceDialog>
    {failure && <p role="alert">A native dialog could not be opened.</p>}
  </section>
}
