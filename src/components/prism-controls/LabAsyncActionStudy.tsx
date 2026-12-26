import { useRef, useState } from 'react'
import { PrismAsyncActionButton, PrismButton, PrismButtonGroup } from './PrismControls'

/** Actual promise settlement with an authored local responder. This is not a
 * playback transport or artificial delayed-success simulation. */
export function LabAsyncActionStudy(){
  const target=useRef<HTMLButtonElement>(null)
  const pending=useRef<{resolve:()=>void;reject:(reason:unknown)=>void}|null>(null)
  const [awaiting,setAwaiting]=useState(false),[resetKey,setResetKey]=useState(0)
  const [requests,setRequests]=useState(0)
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
