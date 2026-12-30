import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon, type IconName } from '../Icon'
import { PrismMaterialFace } from './PrismMaterialFace'
import type { PrismSceneOptions } from './PrismSceneDecoration'
import './PrismLayeredSearch.css'

export interface PrismSearchItem { id:string; label:string; description?:string; keywords?:readonly string[]; icon?:IconName; disabled?:boolean }
type StaticLayer={id:string;label:string;icon:IconName;items:readonly PrismSearchItem[];search?:never}
type AsyncLayer={id:string;label:string;icon:IconName;items?:never;search:(query:string,signal:AbortSignal)=>Promise<readonly PrismSearchItem[]>}
export type PrismSearchLayer=StaticLayer|AsyncLayer
type Row={key:string;layer:PrismSearchLayer;item:PrismSearchItem;score:number}
interface Props { completePrefix?:boolean;optical?:PrismSceneOptions;label:string;placeholder?:string;layers:readonly PrismSearchLayer[];onAction:(item:PrismSearchItem,layer:PrismSearchLayer)=>void|Promise<void>;actionErrorLabel?:string;limit?:number }
const fold=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase().trim()
export function prismSearchRank(item:PrismSearchItem,query:string):number{
  const term=fold(query),label=fold(item.label)
  if(!term)return -1
  if(label===term)return 0
  if(label.startsWith(term))return 1
  if(label.split(/\s+/).some(word=>word.startsWith(term)))return 2
  if(label.includes(term))return 3
  return Array.isArray(item.keywords)&&item.keywords.some(word=>typeof word==='string'&&fold(word).includes(term))||typeof item.description==='string'&&fold(item.description).includes(term)?4:-1
}
function uniqueRows(layer:PrismSearchLayer,items:readonly PrismSearchItem[],query:string,asyncResult=false):Row[]{
  const keys=new Set<string>()
  return items.flatMap(item=>{
    if(typeof item.id!=='string'||!item.id||typeof item.label!=='string'||!item.label||keys.has(item.id))return []
    keys.add(item.id)
    const observed=prismSearchRank(item,query)
    const score=observed<0&&asyncResult?5:observed
    return score<0?[]:[{key:JSON.stringify([layer.id,item.id]),layer,item,score}]
  }).sort((a,b)=>a.score-b.score)
}
type AsyncReceipt={layers:readonly PrismSearchLayer[];key:string;pending:readonly string[];errors:readonly string[];rows:Record<string,readonly PrismSearchItem[]>}

/** Standalone grouped search: the native text input owns editing, and actual
 * caller-provided local/async layers own results. No backend or fake controls. */
export function PrismLayeredSearch({completePrefix=false,optical,label,placeholder='Search',layers,onAction,actionErrorLabel="That action couldn't be completed. Try again.",limit=5}:Props){
  const suffix=useId(),stageId='kp-layered-search-'+suffix.replace(/[^a-zA-Z0-9_-]/g,'')
  const root=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),generation=useRef(0),actionAttempt=useRef(0)
  const [query,setQuery]=useState(''),[scope,setScope]=useState<string|null>(null),[open,setOpen]=useState(false),[activeKey,setActiveKey]=useState<string|null>(null)
  const [asyncReceipt,setAsyncReceipt]=useState<AsyncReceipt|null>(null),[actionPending,setActionPending]=useState(false),[actionError,setActionError]=useState('')
  const allLayers=useMemo(()=>{
    const ids=new Set<string>()
    return layers.filter(layer=>{if(!layer.id||ids.has(layer.id))return false;ids.add(layer.id);return true})
  },[layers])
  const visibleLayers=useMemo(()=>allLayers.filter(layer=>scope===null||layer.id===scope),[allLayers,scope])
  const requestKey=JSON.stringify([query,scope]),term=fold(query)
  useEffect(()=>{
    if(scope&&!layers.some(layer=>layer.id===scope))setScope(null)
  },[layers,scope])
  useEffect(()=>{
    const exact=++generation.current,controller=new AbortController()
    if(!fold(query)){setAsyncReceipt(null);return()=>controller.abort()}
    const pending=visibleLayers.filter((layer):layer is AsyncLayer=>typeof layer.search==='function')
    setAsyncReceipt({layers,key:requestKey,pending:pending.map(layer=>layer.id),errors:[],rows:{}})
    const settle=(layer:AsyncLayer,items:readonly PrismSearchItem[]|null)=>{
      if(controller.signal.aborted||generation.current!==exact)return
      setAsyncReceipt(old=>old&&old.key===requestKey&&old.layers===layers?{
        ...old,pending:old.pending.filter(id=>id!==layer.id),errors:items===null?[...old.errors,layer.id]:old.errors,
        rows:items===null?old.rows:{...old.rows,[layer.id]:items},
      }:old)
    }
    for(const layer of pending)void Promise.resolve().then(()=>controller.signal.aborted?[]:layer.search(query,controller.signal)).then(items=>settle(layer,Array.isArray(items)?items:null),()=>settle(layer,null))
    return()=>{controller.abort();generation.current++}
  },[query,requestKey,layers,visibleLayers])
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node)){setOpen(false);setActiveKey(null)}}
    document.addEventListener('pointerdown',outside)
    return()=>document.removeEventListener('pointerdown',outside)
  },[])
  useEffect(()=>()=>{actionAttempt.current++},[])
  const currentAsync=asyncReceipt?.key===requestKey&&asyncReceipt.layers===layers?asyncReceipt:null
  const max=Number.isFinite(limit)?Math.max(1,Math.min(20,Math.floor(limit))):5
  const rows=term?visibleLayers.flatMap(layer=>uniqueRows(layer,layer.items??(currentAsync&&Object.hasOwn(currentAsync.rows,layer.id)?currentAsync.rows[layer.id]:[])??[],query,!!layer.search).slice(0,max)):[]
  const matchingLayers=visibleLayers.filter(layer=>rows.some(row=>row.layer.id===layer.id))
  const multipleResultLayers=matchingLayers.length>1
  const available=rows.filter(row=>!row.item.disabled)
  const active=available.find(row=>row.key===activeKey)??available.reduce<Row|undefined>((best,row)=>!best||row.score<best.score?row:best,undefined)
  const pendingCount=currentAsync?.pending.length??visibleLayers.filter(layer=>!!layer.search).length
  const expanded=open&&!!term
  const [composing,setComposing]=useState(false)
  const suggestion=completePrefix&&expanded&&!composing&&active&&query.length<32&&
    active.item.label.length>query.length&&fold(active.item.label.slice(0,query.length))===term&&query===query.trim()
      ? active.item.label.slice(query.length):''
  const choose=(row:Row)=>{
    if(row.item.disabled||actionPending)return
    setActionError('')
    const attempt=++actionAttempt.current
    const finish=()=>{
      if(actionAttempt.current!==attempt)return
      setActionPending(false);setActionError('');setOpen(false);setQuery('');setScope(null);setActiveKey(null)
      input.current?.focus({preventScroll:true})
    }
    const fail=()=>{
      if(actionAttempt.current!==attempt)return
      setActionPending(false);setActionError(actionErrorLabel);setActiveKey(row.key)
    }
    try{
      const result=onAction(row.item,row.layer)
      if(result&&typeof result.then==='function'){
        setActionPending(true);setActiveKey(row.key)
        void Promise.resolve(result).then(finish,fail)
        return
      }
      finish()
    }catch{fail()}
  }
  const switchScope=(next:string|null)=>{if(actionPending)return;setScope(next);setActiveKey(null);setOpen(true);input.current?.focus({preventScroll:true})}
  const move=(event:KeyboardEvent<HTMLInputElement>)=>{
    if(event.nativeEvent.isComposing)return
    if(actionPending&&event.key!=='Escape'){if(event.key!=='Tab')event.preventDefault();return}
    if(event.key==='Escape'){
      if(open||completePrefix&&query){
        event.preventDefault();event.stopPropagation();setOpen(false);setActiveKey(null)
        if(completePrefix){if(query)setQuery('');else setScope(null)}
      }
      return
    }
    const field=event.currentTarget
    if(suggestion&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&
        field.selectionStart===query.length&&field.selectionEnd===query.length&&
        (event.key==='ArrowRight'||event.key==='Tab')){
      event.preventDefault();setQuery(query+suggestion);setActiveKey(null);return
    }
    if(event.key==='Backspace'&&!query&&scope!==null){event.preventDefault();switchScope(null);return}
    if(event.key==='Enter'&&expanded&&active){event.preventDefault();choose(active);return}
    if(['ArrowDown','ArrowUp'].includes(event.key)&&term&&available.length){
      event.preventDefault();setOpen(true)
      const at=active?available.indexOf(active):-1
      const next=available[(at+(event.key==='ArrowDown'?1:-1)+available.length)%available.length]
      if(next){setActiveKey(next.key);const rowIndex=rows.indexOf(next);requestAnimationFrame(()=>document.getElementById(stageId+'-option-'+rowIndex)?.scrollIntoView({block:'nearest'}))}
    }
  }
  return <div id={stageId} ref={root} className="kp-layered-search-stage" data-expanded={expanded||undefined} role="search" aria-label={label}
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOpen(false)}}>
    <div className="kp-layered-search-shell material-surface" data-material-surface="search">
      <PrismMaterialFace optical={optical} surface="search"/>
      <div className="kp-layered-search-inputrow" data-glass-skip>
        <Icon name="search" size={18}/><label htmlFor={stageId+'-input'} className="sr-only">{label}</label>
        {scope&&<button type="button" className="kp-search-scope" disabled={actionPending} onClick={()=>switchScope(null)} aria-label={'Clear layer '+layers.find(layer=>layer.id===scope)?.label}><span>{layers.find(layer=>layer.id===scope)?.label}</span><Icon name="close" size={14}/></button>}
        <div className="kp-search-edit">
        <input onCompositionStart={()=>{if(!actionPending)setComposing(true)}} onCompositionEnd={()=>{if(!actionPending)setComposing(false)}} ref={input} id={stageId+'-input'} type="search" value={query} placeholder={placeholder} role="combobox" autoComplete="off" spellCheck={false} readOnly={actionPending}
          aria-expanded={expanded} aria-autocomplete="list" aria-controls={expanded?stageId+'-results':undefined}
          aria-activedescendant={expanded&&active?stageId+'-option-'+rows.indexOf(active):undefined}
          onChange={event=>{if(actionPending)return;setQuery(event.currentTarget.value);setActiveKey(null);setOpen(true)}} onFocus={()=>setOpen(true)} onKeyDown={move}/>
        {suggestion&&<span className="kp-search-suggestion" aria-hidden="true"><span>{query}</span><b>{suggestion}</b>{!scope&&active&&<small> - {active.layer.label}</small>}</span>}
        </div>
        {suggestion&&active&&!scope?<button type="button" className="kp-search-clear" aria-label={'Search in '+active.layer.label} disabled={actionPending} onClick={()=>switchScope(active.layer.id)}><Icon name={active.layer.icon} size={18}/></button>:query&&<button className="kp-search-clear" type="button" aria-label="Clear search query" disabled={actionPending} onClick={()=>{setQuery('');setScope(null);setActiveKey(null);input.current?.focus()}}><Icon name="close" size={18}/></button>}
      </div>
      {expanded&&(multipleResultLayers||scope!==null)&&<div className="kp-search-layer-chips" data-glass-skip role="group" aria-label="Search layers">
        {(scope===null?matchingLayers:visibleLayers).map(layer=><button type="button" key={layer.id} disabled={actionPending} aria-pressed={scope===layer.id} onClick={()=>switchScope(scope===layer.id?null:layer.id)}><Icon name={layer.icon} size={16}/><span>{layer.label}</span></button>)}
      </div>}
      {expanded&&<div className="kp-layered-search-response" data-glass-skip aria-busy={actionPending||undefined}>
        <p className="sr-only" role="status">{actionPending?'Running selected action. ':pendingCount?`Searching ${pendingCount} layer(s). `:''}{rows.length?`${rows.length} result(s)`:pendingCount?'Waiting for results':'No results'}{currentAsync?.errors.length?'. A layer could not answer.':''}</p>
        {actionError&&<p role="alert" className="kp-search-action-error">{actionError}</p>}
        <ul id={stageId+'-results'} role="listbox" aria-label={label+' results'}>
          {visibleLayers.map(layer=>{const group=rows.filter(row=>row.layer.id===layer.id);return group.length>0&&<li role="presentation" key={layer.id}>{multipleResultLayers&&<div className="kp-search-group-label">{layer.label}</div>}<ul role="group" aria-label={layer.label}>{group.map(row=><li id={stageId+'-option-'+rows.indexOf(row)} key={row.key} role="option" aria-selected={row.key===active?.key} aria-disabled={row.item.disabled||actionPending||undefined} aria-busy={actionPending&&row.key===activeKey||undefined} onPointerDown={event=>event.preventDefault()} onClick={()=>choose(row)} className="kp-search-option">
            <Icon name={row.item.icon??row.layer.icon} size={18}/><span><strong>{row.item.label}</strong>{row.item.description&&<small>{row.item.description}</small>}</span>{!scope&&<small className="kp-search-option-layer">{row.layer.label}</small>}
          </li>)}</ul></li>})}
        </ul>
      </div>}
    </div>
  </div>
}
