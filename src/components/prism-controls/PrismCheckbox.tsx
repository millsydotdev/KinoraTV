import { forwardRef,useCallback,useEffect,useId,useLayoutEffect,useRef,useState, type ChangeEvent,type PointerEvent as ReactPointerEvent } from 'react'
import type { CheckboxProps } from '../design-system/Checkbox'
import { Icon } from '../Icon'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import { OpticalCheckboxCap } from './OpticalCheckboxCap'
import { ReferenceCheckboxCap, type ReferenceCheckboxAppearance } from './ReferenceCheckboxCap'
import './PrismCheckbox.css'

export interface PrismCheckboxProps extends CheckboxProps {
  /** Requested optical presentation; effective content Appearance and hardware decide admission. */
  optical?:boolean
  /** Isolated reference comparison, never a product appearance preset. */
  comparisonStudy?:boolean
  /** Isolated first-party reference presentation; does not change native ownership. */
  referenceAppearance?:ReferenceCheckboxAppearance
}

/** One native form control and label. The optional cap is purely visual; the
 * input remains the source of truth for keyboard, forms and accessibility. */
export const PrismCheckbox=forwardRef<HTMLInputElement,PrismCheckboxProps>(function PrismCheckbox({
  label,description,error,checked,defaultChecked=false,indeterminate=false,disabled=false,readOnly=false,
  optical=false,comparisonStudy=false,referenceAppearance,id:externalId,className='',onChange,onClick,onKeyDown,onKeyUp,onBlur,...rest
},ref){
  const generated=useId(),id=externalId??'kp-chk-'+generated
  const native=useRef<HTMLInputElement|null>(null)
  const [uncontrolled,setUncontrolled]=useState(defaultChecked)
  const [pointerHeld,setPointerHeld]=useState(false)
  const [keyboardHeld,setKeyboardHeld]=useState(false)
  const pointerOwner=useRef<{id:number;controller:AbortController}|null>(null)
  const held=pointerHeld||keyboardHeld
  // Native mouse down on the visible label can blur the input
  // before click activation returns focus to it. That ends a keyboard press,
  // not the independently held pointer. Never capture or cancel native clicks.
  const releasePointer=useCallback((id?:number)=>{
    const current=pointerOwner.current
    if(!current||(id!==undefined&&current.id!==id))return
    pointerOwner.current=null
    current.controller.abort()
    setPointerHeld(false)
  },[])
  const beginPointer=(event:ReactPointerEvent<HTMLLabelElement>)=>{
    if(disabled||readOnly||!event.isPrimary||event.button!==0||pointerOwner.current)return
    const controller=new AbortController()
    const finish=(nativeEvent:PointerEvent)=>releasePointer(nativeEvent.pointerId)
    const loseWindow=()=>releasePointer()
    const visibility=()=>{if(document.hidden)releasePointer()}
    pointerOwner.current={id:event.pointerId,controller}
    window.addEventListener('pointerup',finish,{capture:true,signal:controller.signal})
    window.addEventListener('pointercancel',finish,{capture:true,signal:controller.signal})
    window.addEventListener('blur',loseWindow,{signal:controller.signal})
    document.addEventListener('visibilitychange',visibility,{signal:controller.signal})
    setPointerHeld(true)
  }
  useLayoutEffect(()=>{
    if(disabled||readOnly){releasePointer();setKeyboardHeld(false)}
  },[disabled,readOnly,releasePointer])
  useEffect(()=>()=>{pointerOwner.current?.controller.abort();pointerOwner.current=null},[])
  const active=checked??uncontrolled
  const glass=useOpticalLayerSettings('content')
  const enabled=optical&&!referenceAppearance&&glass!==null&&!disabled&&!readOnly
  useLayoutEffect(()=>{if(native.current)native.current.indeterminate=indeterminate},[indeterminate,active])
  useEffect(()=>{
    const input=native.current,form=input?.form
    if(!input||!form||checked!==undefined)return
    let disposed=false
    const reset=(event:Event)=>queueMicrotask(()=>{if(!disposed&&!event.defaultPrevented)setUncontrolled(input.checked)})
    form.addEventListener('reset',reset)
    return()=>{disposed=true;form.removeEventListener('reset',reset)}
  },[checked,rest.form])
  const change=(event:ChangeEvent<HTMLInputElement>)=>{
    if(readOnly||disabled)return
    if(checked===undefined)setUncontrolled(event.currentTarget.checked)
    // Native activation clears mixed state. Preserve the current explicit mixed
    // contract before notifying the caller; any newly committed prop can retire it.
    event.currentTarget.indeterminate=indeterminate
    onChange?.(event)
  }
  return <div className={`ds-checkbox-wrapper kp-checkbox ${disabled?'is-disabled':''} ${error?'has-error':''} ${className}`} aria-disabled={disabled||undefined} data-kp-optical={optical?"true":undefined} data-checkbox-comparison={comparisonStudy?"true":undefined}
    data-reference-size={referenceAppearance?.size} data-reference-shape={referenceAppearance?.shape}
    data-reference-study={referenceAppearance?.study||undefined} data-reference-pigment={referenceAppearance?.pigment}>
    <label className="ds-checkbox-label" data-glass-host={enabled?'':undefined}
      data-disabled={disabled||readOnly?'':undefined}
      data-kp-press-source={pointerHeld?'pointer':keyboardHeld?'keyboard':undefined}
      onPointerDown={beginPointer}
      onPointerUp={event=>releasePointer(event.pointerId)}
      onPointerLeave={event=>releasePointer(event.pointerId)}
      onPointerCancel={event=>releasePointer(event.pointerId)}>
      <span className="ds-checkbox-input-container">
        <input {...rest} ref={node=>{native.current=node;if(typeof ref==='function')ref(node);else if(ref)ref.current=node}}
          id={id} type="checkbox" className="ds-checkbox-input" {...(checked===undefined?{defaultChecked}:{checked})}
          disabled={disabled} readOnly={readOnly} aria-readonly={readOnly||undefined} aria-invalid={Boolean(error)||rest['aria-invalid']}
          aria-describedby={[rest['aria-describedby'],description?id+'-description':null,error?id+'-error':null].filter(Boolean).join(' ')||undefined}
          onClick={event=>{if(readOnly)event.preventDefault();onClick?.(event)}}
          onChange={change}
          onKeyDown={event=>{if(event.key===' '&&!disabled&&!readOnly)setKeyboardHeld(true);if(readOnly&&event.key===' ')event.preventDefault();onKeyDown?.(event)}}
          onKeyUp={event=>{if(event.key===' ')setKeyboardHeld(false);onKeyUp?.(event)}}
          onBlur={event=>{setKeyboardHeld(false);onBlur?.(event)}}/>
        <span className={`ds-checkbox-box ${active?'is-checked':''} ${indeterminate?'is-indeterminate':''}`} aria-hidden="true">
          <span className="kp-checkbox-native-mark">
            {active&&!indeterminate&&(referenceAppearance
              ? <svg className="kp-reference-check-glyph" viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path pathLength="1" d="M23 51 L42 70 L79 30" /></svg>
              : <Icon name="check" size={optical?18:20} stroke={3.2} className="ds-checkbox-icon"/>)}
            {indeterminate&&<span className="ds-checkbox-dash"/>}
          </span>
          {enabled&&glass&&<OpticalCheckboxCap checked={active} mixed={indeterminate} held={held} tint={glass.tint} blur={glass.blur} comparisonStudy={comparisonStudy}/>}
          {/* The optical cap follows contact. A key press keeps the native
              focus indicator clear and still activates the real checkbox. */}
          {/* The reference cap is a passive paint layer, independent of whether
              this native control may be activated. Keep it eligible for the
              visible disabled/read-only face; only live input state can hold it. */}
          {referenceAppearance&&<ReferenceCheckboxCap appearance={referenceAppearance} held={pointerHeld&&!disabled&&!readOnly} checked={active} mixed={indeterminate}/>}
        </span>
      </span>
      {(label||description)&&<span className="ds-checkbox-content">
        {label&&<span className="ds-checkbox-title">{label}</span>}
        {description&&<span id={id+'-description'} className="ds-checkbox-desc">{description}</span>}
      </span>}
    </label>
    {error&&<p id={id+'-error'} className="ds-field-message ds-field-error" role="alert">{error}</p>}
  </div>
})
