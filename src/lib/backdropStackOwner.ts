import { overlaySelector } from './overlayFocus'

export type ResolveBackdropStackOwner = (backdrop: HTMLElement) => HTMLElement | null
export const STACK_OWNER_ATTRIBUTES = [
  'role','class','id','data-voice-interaction','open','hidden','inert','aria-hidden','style',
]

function ancestry(node:Node):Node[]{
  const result:Node[]=[]
  for(let current:Node|null=node;current;current=current.parentNode)result.push(current)
  return result
}
function sameAncestry(node:Node,expected:Node[]){
  const actual=ancestry(node)
  return actual.length===expected.length&&actual.every((value,index)=>value===expected[index])
}
function viableOverlay(candidate:Element){
  // Native dialog openness is authoritative even if author-supplied role
  // or class would otherwise match a generic overlay selector.
  return candidate instanceof HTMLDialogElement?candidate.open:candidate.matches(overlaySelector)
}
function foreignOverlay(node:Node,owner:HTMLElement){
  if(!(node instanceof Element))return false
  return (node!==owner&&viableOverlay(node))||
    [...node.querySelectorAll(overlaySelector)].some(candidate=>candidate!==owner&&viableOverlay(candidate))
}
function wasOverlay(target:Element,attribute:string,oldValue:string|null){
  // Native open transitions are evaluated at their ordered mutation
  // boundary below; a closed dialog's former role/class is not admission.
  if(target instanceof HTMLDialogElement)return false
  if(oldValue===null||!['role','class','id','data-voice-interaction','open'].includes(attribute))return false
  // The non-native owner selector's membership attributes are independent
  // (compound classes use one class attribute). Probe the old value even
  // when the foreign owner has already been hidden or retired.
  const probe=target.ownerDocument.createElement('div')
  probe.setAttribute(attribute,oldValue)
  return probe.matches(overlaySelector)
}
function relevantStyleChanged(target:Element,oldValue:string|null,currentValue:string|null){
  const before=target.ownerDocument.createElement('div').style
  const after=target.ownerDocument.createElement('div').style
  before.cssText=oldValue??'';after.cssText=currentValue??''
  const keys=new Set(['display','visibility','z-index','pointer-events','position','transform','isolation','contain','content-visibility','opacity','all'])
  for(const declaration of [before,after]){
    for(let index=0;index<declaration.length;index++){
      const key=declaration.item(index)
      if(key.startsWith('--z-'))keys.add(key)
    }
  }
  return [...keys].some(key=>before.getPropertyValue(key)!==after.getPropertyValue(key)||
    before.getPropertyPriority(key)!==after.getPropertyPriority(key))
}

/**
 * Exact optional child-stack authority for one admitted physical backdrop.
 * Mutation records are not historical computed-style snapshots: retire on
 * a potentially viable foreign overlay's observed admission/retirement or
 * relevant visibility/stack change rather than infer the old z-order from
 * the final DOM. Unrelated content mutations are not an overlay admission.
 */
export function captureBackdropStackOwner(backdrop:HTMLElement,resolve:ResolveBackdropStackOwner){
  const owner=resolve(backdrop)
  if(!owner?.isConnected||owner.parentElement!==backdrop)return null
  const admitted=ancestry(owner)
  let retired=false
  const retires=(record:MutationRecord)=>{
    if(record.type==='childList'){
      if([...record.removedNodes].some(node=>admitted.includes(node)))return true
      return [...record.addedNodes,...record.removedNodes].some(node=>foreignOverlay(node,owner))
    }
    if(record.type!=='attributes'||!(record.target instanceof Element)||!record.attributeName)return false
    const target=record.target,name=record.attributeName,current=target.getAttribute(name)
    if(target instanceof HTMLDialogElement&&name==='open'){
      // An observed native open attribute mutation is admission/retirement
      // evidence before old/final-value equality. A DOM adapter may report
      // null for a removed empty string after real showModal/close ABA.
      // A genuinely never-open role/class change or an absent-open no-op
      // does not emit an open mutation and cannot supply this authority.
      return true
    }
    if(record.oldValue===current)return false
    if(name==='style'&&!relevantStyleChanged(target,record.oldValue,current))return false
    if(admitted.includes(target))return true
    return foreignOverlay(target,owner)||wasOverlay(target,name,record.oldValue)
  }
  return {
    owner,
    current(records:MutationRecord[]){
      if(retired)return false
      if(!backdrop.isConnected||!owner.isConnected||owner.parentElement!==backdrop||
        resolve(backdrop)!==owner||!sameAncestry(owner,admitted)||records.some(retires))retired=true
      return !retired
    },
  }
}
