import { useLayoutEffect, useRef, useState } from 'react'
import { PrismAsyncActionButton, PrismButton, PrismButtonGroup } from './PrismControls'
import { createLabComparisonTimer } from './labComparisonTimer'

const COMPARISON_SCENARIO = 'liquid-glass-action-button-basic-v1'
const COMPARISON_DURATION_MS = 1400

/** Actual promise settlement with an authored local responder. This is not a
 * playback transport or artificial delayed-success simulation. */
export function LabAsyncActionStudy(){
  const target=useRef<HTMLButtonElement>(null)
  const pending=useRef<{resolve:()=>void;reject:(reason:unknown)=>void}|null>(null)
  const [awaiting,setAwaiting]=useState(false),[resetKey,setResetKey]=useState(0)
  const [requests,setRequests]=useState(0)
  const [elapsedMs,setElapsedMs]=useState<number|null>(null)
  const comparisonOnly = new URLSearchParams(window.location.search).get('comparison') === 'action-button'
  const comparisonTimerRef = useRef<ReturnType<typeof createLabComparisonTimer<number>> | null>(null)
  if (!comparisonTimerRef.current) comparisonTimerRef.current = createLabComparisonTimer({
    now: () => performance.now(),
    schedule: (callback, duration) => window.setTimeout(callback, duration),
    cancel: handle => window.clearTimeout(handle),
  }, COMPARISON_DURATION_MS, setElapsedMs)
  const comparisonTimer = comparisonTimerRef.current
  useLayoutEffect(() => {
    comparisonTimer.settleRetired()
    return () => { comparisonTimer.retire(); comparisonTimer.settleRetired() }
  }, [comparisonTimer, resetKey, comparisonOnly])
  const runLocalComparison = () => {
    setRequests(count => count + 1)
    return comparisonTimer.start()
  }
  const request=()=>new Promise<void>((resolve,reject)=>{
    pending.current={resolve,reject};setAwaiting(true);setRequests(count=>count+1)
  })
  const settle=(accepted:boolean,button:HTMLButtonElement)=>{
    const exact=pending.current
    if(!exact)return
    if(document.activeElement===button&&button.matches(':focus-visible'))target.current?.focus({preventScroll:true})
    pending.current=null;setAwaiting(false)
    if(accepted)exact.resolve();else exact.reject(new Error('Authored sample acknowledgement refused'))
  }
  if (comparisonOnly) return <section data-sample="action-button-stock" data-comparison-only="true"
    data-comparison-scenario={COMPARISON_SCENARIO} data-comparison-duration-ms={COMPARISON_DURATION_MS}
    aria-label="Action button comparison fixture">
    <span className="kp-sr-only" id="kp-action-comparison-note">Comparison only. This local timed simulation does not deploy or contact a service.</span>
    <p className="kp-action-comparison-note" aria-hidden="true">Comparison fixture · local simulation only; no service is contacted.</p>
    <PrismAsyncActionButton ref={target} aria-describedby="kp-action-comparison-note" onAction={runLocalComparison}
      resetKey={resetKey} size="large" icon="back" iconSize={18}
      pendingLabel="Deploying" successLabel="Deployed" errorLabel="Deploy to production"
      pendingMessage="Deploying" successMessage="Deployed" errorMessage="">
      Deploy to production
    </PrismAsyncActionButton>
    <PrismButton className="kp-action-comparison-reset" size="small" variant="ghost" icon="refresh" iconSize={14}
      onClick={() => { comparisonTimer.retire(); setElapsedMs(null); setResetKey(key => key + 1) }}>Start over</PrismButton>
    <output hidden aria-label="Actual action request count">{requests}</output>
    <output hidden aria-label="Local comparison action duration">{elapsedMs ?? ''}</output>
  </section>
  return <section data-sample="action-button" aria-label="Async action button">
    <h2>Playback request</h2>
    <PrismAsyncActionButton ref={target} onAction={request} resetKey={resetKey} icon="play"
      pendingLabel="Waiting for TV" successLabel="Request acknowledged" errorLabel="Retry request"
      pendingMessage="Waiting for acknowledgement" successMessage="Playback acknowledged (Lab sample)" errorMessage="Demo acknowledgement refused; retry is available">Request playback</PrismAsyncActionButton>
    <PrismButtonGroup aria-label="Local sample responder">
      {awaiting?<><PrismButton onClick={event=>settle(true,event.currentTarget)}>Acknowledge demo request</PrismButton><PrismButton onClick={event=>settle(false,event.currentTarget)}>Reject demo request</PrismButton></>:<PrismButton onClick={()=>setResetKey(key=>key+1)}>Reset sample request</PrismButton>}
    </PrismButtonGroup>
    <span className="kp-lab-request-count">Requests sent in this sample <output aria-label="Actual action request count">{requests}</output></span>
  </section>
}
