import {forwardRef, type ButtonHTMLAttributes, type ReactNode} from 'react'
import {PrismButton} from './PrismControls'
import type {PrismOpticalScene} from './PrismOpticalSurface'
import './PrismDialogTrigger.css'

type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  scene?: PrismOpticalScene | null
  leading?: ReactNode
}

/** The trigger is owned by the opener, not the modal. The registered scene
 * must therefore remain current while the dialog itself is unmounted. */
export const PrismDialogTrigger = forwardRef<HTMLButtonElement, TriggerProps>(
  function PrismDialogTrigger({scene, leading, children, className = '', ...props}, ref) {
    // Low-DPR coarse rendering is opt-in only for the exact local Dialog
    // comparison route. The scene-role hook still requires its connected
    // owner marker, the `coarse-optics=1` query, full Appearance admission,
    // and the renderer's ordinary pixel budget before publishing a frame.
    const route = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
    const dialogFixture = import.meta.env.DEV && typeof window !== 'undefined' &&
      window.location.pathname === '/prism-controls-lab.html' &&
      route?.get('study') === 'component-parity' && route.get('family') === 'dialog' &&
      route.get('coarse-optics') === '1'
    return <PrismButton {...props} ref={ref} type="button" aria-haspopup="dialog"
      className={'kp-dialog-opener ' + className} size="large" variant="secondary"
      optical={scene ? {scene, role:'content', material:'hybrid', edgeFamily:'button',
        benchmarkCoarse: dialogFixture, benchmarkFamily: dialogFixture ? 'dialog' : undefined} : undefined}>
      {leading && <span className="kp-dialog-opener-mark" aria-hidden="true">{leading}</span>}
      {children}
    </PrismButton>
  },
)
