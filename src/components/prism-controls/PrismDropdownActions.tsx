import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { ContextMenu, type ContextMenuItem } from '../design-system/ContextMenu'
import { PrismButton } from './PrismControls'
import type { IconName } from '../Icon'
import './PrismDropdownActions.css'

export type PrismDropdownAction=Omit<ContextMenuItem,'children'>| 'separator'
interface Props {
  label:string
  actions:readonly PrismDropdownAction[]
  over?:'center'|'edge'
  open?:boolean
  defaultOpen?:boolean
  onOpenChange?:(open:boolean)=>void
  disabled?:boolean
  children?:ReactNode
  iconRight?:IconName|false
  /** A containing toolbar owns the trigger's single roving tab stop. */
  triggerTabIndex?:number
  triggerOwner?:string
}
/** A flat, anchored action menu; intentionally not a Select/listbox or a
 * nested context menu. Native ContextMenu owns the actual action/focus. */
export function PrismDropdownActions({label,actions,over='center',open,defaultOpen=false,onOpenChange,disabled=false,children,iconRight='down',triggerTabIndex,triggerOwner}:Props){
  const id=useId(),[trigger,setTrigger]=useState<HTMLButtonElement|null>(null)
  const [local,setLocal]=useState(defaultOpen)
  const expanded=!disabled&&(open??local)
  const change=(next:boolean)=>{if(open===undefined)setLocal(next);onOpenChange?.(next)}
  useEffect(()=>{if(disabled)setLocal(false)},[disabled])
  const anchor=useMemo(()=>expanded&&trigger?{element:trigger,over}:undefined,[expanded,over,trigger])
  const actionItems=useMemo<(ContextMenuItem|'separator')[]>(()=>actions.map(item=>item==='separator'?item:{...item}),[actions])
  return <div className="kp-dropdown-actions">
    <PrismButton ref={setTrigger} aria-label={label} aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded?id:undefined} disabled={disabled} tabIndex={triggerTabIndex} data-grouped-dock-owner={triggerOwner}
      onClick={event=>{if(!expanded)event.currentTarget.focus({preventScroll:true});change(!expanded)}} {...(iconRight?{iconRight}:{})}>{children??label}</PrismButton>
    <ContextMenu open={expanded&&!!anchor} x={0} y={0} {...(anchor?{anchorPlacement:anchor}:{})} menuId={id} menuLabel={label} surface="menu" panelClassName="kp-dropdown-action-panel"
      items={actionItems} onClose={()=>change(false)}/>
  </div>
}
