import { lazy, Suspense, useId, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent } from 'react'
import { Icon, type IconName } from '../Icon'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import type { GlassLayerProps } from '../../vendor/liquid-glass-source/glass-layer'
import { PrismDropdownActions, type PrismDropdownAction } from './PrismDropdownActions'
import './PrismGroupedActions.css'

const GlassLayer=lazy<ComponentType<GlassLayerProps>>(()=>import('../../vendor/liquid-glass-source/glass-layer').then(module=>({default:module.GlassLayer}),()=>({default:()=>null})))
export interface PrismGroupedAction {
  id:string;label:string;icon:IconName;run:()=>void
  disabled?:boolean;pressed?:boolean;reveal?:'always'|'adaptive'|'never';tone?:'normal'|'primary'|'danger'
}
export interface PrismActionCluster {id:string;label:string;actions:readonly PrismGroupedAction[]}
interface Props {label:string;groups:readonly PrismActionCluster[];overflow?:readonly PrismDropdownAction[];optical?:boolean}

/** First-party grouped action bodies. Actual single native button per action,
 * label reveal has no duplicate hit target; optional real optical decoration
 * follows the existing resolved playback surface, never force-ready. */
export function PrismGroupedActions({label,groups,overflow,optical=false}:Props){
  const suffix=useId(),id='kp-grouped-dock-'+suffix.replace(/[^a-zA-Z0-9_-]/g,'')
  const glass=useOpticalLayerSettings('playbackControls')
  const [focus,setFocus]=useState<string|null>(null),[hover,setHover]=useState<string|null>(null)
  const revealed=focus??hover
  // Group and action identity are a tuple, not a label or array position.
  const keyFor=(groupId:string,actionId:string)=>JSON.stringify([groupId,actionId])
  const overflowKey='overflow'
  const eligible=groups.flatMap(group=>group.actions.filter(action=>!action.disabled).map(action=>keyFor(group.id,action.id)))
  if(overflow?.length)eligible.push(overflowKey)
  const dock=useRef<HTMLDivElement|null>(null)
  const focusedOwner=useRef<string|null>(null)
  const previousEligible=useRef<string[]>([])
  const [activeKey,setActiveKey]=useState<string|null>(null)
  const oldIndex=activeKey===null?0:Math.max(0,previousEligible.current.indexOf(activeKey))
  const tabKey=activeKey!==null&&eligible.includes(activeKey)?activeKey:eligible[Math.min(oldIndex,eligible.length-1)]??null
  const buttonFor=(key:string|null)=>Array.from(dock.current?.querySelectorAll<HTMLButtonElement>('button[data-grouped-dock-owner]')??[])
    .find(button=>button.dataset.groupedDockOwner===key&&!button.disabled)
  const ownerOf=(target:EventTarget|null):string|null=>{
    if(!(target instanceof HTMLElement))return null
    const key=target.dataset.groupedDockOwner
    if(key&&buttonFor(key)===target)return key
    // The flat menu is portaled; it owns its own keyboard navigation. Only
    // its exact current trigger may retain the toolbar's focus occurrence.
    const menuId=buttonFor(overflowKey)?.getAttribute('aria-controls')
    return menuId&&document.getElementById(menuId)?.contains(target)?overflowKey:null
  }
  useLayoutEffect(()=>{
    previousEligible.current=eligible
    if(activeKey!==tabKey)setActiveKey(tabKey)
    const old=focusedOwner.current
    if(old===null||eligible.includes(old))return
    focusedOwner.current=null
    const current=document.activeElement
    // Removing or disabling our focused owner should restore the nearest
    // surviving action, but never pull focus back from an outside control.
    if(current===document.body||current===null||!current.isConnected||dock.current?.contains(current)){
      const replacement=buttonFor(tabKey)
      if(replacement){replacement.focus({preventScroll:true});focusedOwner.current=tabKey}
    }
  })
  const onToolbarKey=(event:KeyboardEvent<HTMLDivElement>)=>{
    if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
    const target=event.target
    if(!(target instanceof HTMLButtonElement)||!dock.current?.contains(target)||target.getAttribute('aria-expanded')==='true')return
    const key=ownerOf(target),index=key===null?-1:eligible.indexOf(key)
    if(index<0)return
    const direction=getComputedStyle(event.currentTarget).direction||event.currentTarget.closest('[dir]')?.getAttribute('dir')
    const rtl=direction==='rtl'
    let next:number
    switch(event.key){
      case 'Home':next=0;break
      case 'End':next=eligible.length-1;break
      case 'ArrowRight':next=(index+(rtl?-1:1)+eligible.length)%eligible.length;break
      case 'ArrowLeft':next=(index+(rtl?1:-1)+eligible.length)%eligible.length;break
      default:return
    }
    const button=buttonFor(eligible[next]??null)
    if(!button)return
    event.preventDefault();event.stopPropagation();button.focus()
  }
  return <div ref={dock} id={id} className="kp-grouped-dock" role="toolbar" aria-orientation="horizontal" aria-label={label}
    onKeyDown={onToolbarKey} onFocusCapture={event=>{
      const key=ownerOf(event.target)
      if(key!==null){focusedOwner.current=key;setActiveKey(key)}
    }} onBlurCapture={event=>{
      if(ownerOf(event.relatedTarget)!==null)return
      if(event.relatedTarget!==null){focusedOwner.current=null;return}
      const previous=focusedOwner.current
      // Native removal may blur with no related target before layout recovery.
      // Ordinary focus loss must not remain a later authorization to steal it.
      queueMicrotask(()=>{if(focusedOwner.current===previous&&ownerOf(document.activeElement)===null)focusedOwner.current=null})
    }}>
    <div className="kp-grouped-dock-row">
      {groups.map(group=><div key={group.id} className="kp-grouped-dock-body material-surface" data-material-surface="playbackControls"
        role="group" aria-label={group.label} data-glass-host={optical&&glass?'':undefined}>
        {optical&&glass&&<Suspense fallback={null}><GlassLayer material="clear" surface="liquid" backdrop={'#'+id} tint={glass.tint} blur={glass.blur} swell={false} pull={false} live={false}/></Suspense>}
        {group.actions.map(action=><button type="button" className="kp-grouped-dock-action" key={action.id} aria-label={action.label} aria-pressed={action.pressed}
          disabled={action.disabled} tabIndex={!action.disabled&&tabKey===keyFor(group.id,action.id)?0:-1} data-grouped-dock-owner={keyFor(group.id,action.id)} data-reveal={action.reveal??'adaptive'} data-tone={action.tone??'normal'} data-glass-skip
          onClick={()=>{if(!action.disabled)action.run()}} onFocus={()=>setFocus(action.label)} onBlur={()=>setFocus(null)}
          onPointerEnter={event=>{if(event.pointerType!=='touch')setHover(action.label)}} onPointerLeave={()=>setHover(null)}>
          <Icon name={action.icon} size={20}/><span className="kp-grouped-dock-label" aria-hidden="true">{action.label}</span>
        </button>)}
      </div>)}
      {overflow?.length?<div className="kp-grouped-dock-overflow"><PrismDropdownActions label="More actions" actions={overflow} over="edge" iconRight={false} triggerOwner={overflowKey} triggerTabIndex={tabKey===overflowKey?0:-1}><Icon name="more" size={20}/></PrismDropdownActions></div>:null}
    </div>
    <div className="kp-grouped-dock-reveal" aria-hidden="true">{revealed??'\u00a0'}</div>
  </div>
}

export function GroupedActionsStudy(){
  const [saved,setSaved]=useState(false),[outcome,setOutcome]=useState('No action'),[optical,setOptical]=useState(false)
  return <section className="kp-card" data-sample="grouped-action-dock"><h2>Grouped action dock</h2>
    <label><input type="checkbox" checked={optical} onChange={event=>setOptical(event.currentTarget.checked)}/> Use qualified real optics</label>
    <PrismGroupedActions label="Media title actions" optical={optical} groups={[
      {id:'navigation',label:'Navigation actions',actions:[{id:'back',label:'Back',icon:'left',reveal:'adaptive',run:()=>setOutcome('Back selected')}]},
      {id:'library',label:'Library actions',actions:[{id:'save',label:'Save',icon:'bookmark',pressed:saved,run:()=>{setSaved(value=>!value);setOutcome('Save toggled')}},{id:'archive',label:'Archive',icon:'archive',run:()=>setOutcome('Archive selected')}]},
      {id:'later',label:'Later actions',actions:[{id:'snooze',label:'Snooze',icon:'clock',run:()=>setOutcome('Snooze selected')}]},
    ]} overflow={[{id:'watched',label:'Mark watched',icon:'check',run:()=>setOutcome('Marked watched')},{id:'share',label:'Share',icon:'share',run:()=>setOutcome('Share selected')},'separator',{id:'remove',label:'Remove',icon:'trash',destructive:true,run:()=>setOutcome('Remove selected')}]} />
    <output role="status">{outcome}</output>
  </section>
}
