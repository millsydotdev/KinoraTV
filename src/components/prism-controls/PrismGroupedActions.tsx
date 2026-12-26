import { lazy, Suspense, useId, useState, type ComponentType } from 'react'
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
  return <div id={id} className="kp-grouped-dock" role="group" aria-label={label}>
    <div className="kp-grouped-dock-row">
      {groups.map(group=><div key={group.id} className="kp-grouped-dock-body material-surface" data-material-surface="playbackControls"
        role="group" aria-label={group.label} data-glass-host={optical&&glass?'':undefined}>
        {optical&&glass&&<Suspense fallback={null}><GlassLayer material="clear" surface="liquid" backdrop={'#'+id} tint={glass.tint} blur={glass.blur} swell={false} pull={false} live={false}/></Suspense>}
        {group.actions.map(action=><button type="button" className="kp-grouped-dock-action" key={action.id} aria-label={action.label} aria-pressed={action.pressed}
          disabled={action.disabled} data-reveal={action.reveal??'adaptive'} data-tone={action.tone??'normal'} data-glass-skip
          onClick={()=>{if(!action.disabled)action.run()}} onFocus={()=>setFocus(action.label)} onBlur={()=>setFocus(null)}
          onPointerEnter={event=>{if(event.pointerType!=='touch')setHover(action.label)}} onPointerLeave={()=>setHover(null)}>
          <Icon name={action.icon} size={20}/><span className="kp-grouped-dock-label" aria-hidden="true">{action.label}</span>
        </button>)}
      </div>)}
      {overflow?.length?<div className="kp-grouped-dock-overflow"><PrismDropdownActions label="More actions" actions={overflow} over="edge" iconRight={false}><Icon name="more" size={20}/></PrismDropdownActions></div>:null}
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
