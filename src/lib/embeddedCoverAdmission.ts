// Exact currently admitted cover leases. Reserve one active operation and
// one map slot for focused/playback owners; offscreen work never enters IPC.
export type CoverPriority='browse'|'focus'|'playback'
const priorityRank:Record<CoverPriority,number>={browse:0,focus:1,playback:2}
type Loader=()=>Promise<string|null>
type Entry={key:string;load:Loader;refs:number;running:boolean;done:boolean;priority:CoverPriority;counts:Record<CoverPriority,number>;evictionListeners:Set<()=>void>;evicted:boolean;charsNeeded:number;promise:Promise<string|null>;resolve:(src:string|null)=>void}
export function createEmbeddedCoverAdmission(maxActive=2,maxEntries=24,maxRetainedChars=64*1024*1024,playbackReserveChars=Math.ceil((5*1024*1024)/3)*4+64){
  const entries=new Map<string,Entry>(),queue:Entry[]=[],retained=new Map<Entry,number>()
  const listeners=new Set<()=>void>()
  let active=0
  const used=()=>[...retained.values()].reduce((sum,n)=>sum+n,0)
  const hasSlot=(priority:CoverPriority)=>entries.size<(priority==='playback'?maxEntries:Math.max(1,maxEntries-1))
  const browseUsed=()=>[...retained].reduce((sum,[entry,n])=>sum+(entry.priority==='playback'?0:n),0)
  const fits=(priority:CoverPriority,chars:number)=>used()+chars<=maxRetainedChars && (priority==='playback'||browseUsed()+chars<=Math.max(0,maxRetainedChars-playbackReserveChars))
  const notify=()=>{for(const fn of [...listeners])fn()}
  const recompute=(entry:Entry)=>{
    entry.priority=entry.counts.playback?'playback':entry.counts.focus?'focus':'browse'
  }
  function evictExcessBrowse(){
    // Entries are insertion ordered: evict the least urgent oldest live
    // browse cover first. No retired playback lease keeps reserved memory.
    const limit=Math.max(0,maxRetainedChars-playbackReserveChars)
    const browseCount=()=>[...entries.values()].filter(entry=>entry.priority!=='playback').length
    while(browseUsed()>limit||browseCount()>Math.max(1,maxEntries-1)){
      const overMemory=browseUsed()>limit
      const victims=[...entries.values()].filter(entry=>entry.priority!=='playback'&&!entry.running&&(!overMemory||retained.has(entry)))
        .sort((a,b)=>priorityRank[a.priority]-priorityRank[b.priority])
      const victim=victims[0];if(!victim)return
      victim.charsNeeded=retained.get(victim)??0
      retained.delete(victim);victim.evicted=true
      if(entries.get(victim.key)===victim)entries.delete(victim.key)
      const queued=queue.indexOf(victim);if(queued>=0)queue.splice(queued,1)
      if(!victim.done){victim.done=true;victim.resolve(null)}
      for(const callback of [...victim.evictionListeners])queueMicrotask(callback)
    }
  }
  const settle=(entry:Entry,value:string|null)=>{
    entry.done=true
    if(entry.refs&&value){
      if(fits(entry.priority,value.length))retained.set(entry,value.length)
      else{entry.charsNeeded=value.length;value=null}
    }else value=null
    entry.resolve(value)
  }
  function drain(){
    while(active<maxActive&&queue.length){
      let i=queue.findIndex(entry=>entry.priority==='playback')
      if(i<0&&[...entries.values()].filter(e=>e.running&&e.priority!=='playback').length<Math.max(1,maxActive-1)){
        i=queue.findIndex(entry=>entry.priority==='focus')
        if(i<0)i=0
      }
      if(i<0)return
      const entry=queue.splice(i,1)[0]
      if(!entry||!entry.refs||entry.done)continue
      entry.running=true;active++
      void Promise.resolve().then(()=>entry.refs?entry.load():null).catch(()=>null).then(value=>settle(entry,value)).finally(()=>{
        active--;entry.running=false
        if(!entry.refs&&entries.get(entry.key)===entry)entries.delete(entry.key)
        evictExcessBrowse();drain();notify()
      })
    }
  }
  function waitForCapacity(priority:CoverPriority,charsNeeded:number,callback:()=>void){
    const check=()=>{
      if(!hasSlot(priority)||!fits(priority,charsNeeded))return
      listeners.delete(check);callback()
    }
    listeners.add(check)
    // Call on a microtask so the current lease can be released first.
    queueMicrotask(()=>{if(listeners.has(check))check()})
    return()=>listeners.delete(check)
  }
  function acquire(key:string,load:Loader,priority:CoverPriority='playback'){
    let entry=entries.get(key)
    if(!entry){
      if(!hasSlot(priority))return {promise:Promise.resolve(null),release:()=>{},capacityNeeded:()=>0,onEviction:(_callback:()=>void)=>()=>{}}
      let resolve!:(src:string|null)=>void
      const promise=new Promise<string|null>(done=>{resolve=done})
      entry={key,load,refs:0,running:false,done:false,priority,counts:{browse:0,focus:0,playback:0},evictionListeners:new Set(),evicted:false,charsNeeded:-1,promise,resolve}
      entries.set(key,entry);queue.push(entry)
    }
    const exact=entry;exact.refs++;exact.counts[priority]++;recompute(exact);drain()
    let released=false
    return {promise:exact.promise,capacityNeeded:()=>exact.charsNeeded,onEviction:(callback:()=>void)=>{
      exact.evictionListeners.add(callback);if(exact.evicted)queueMicrotask(callback)
      return()=>exact.evictionListeners.delete(callback)
    },release:()=>{
      if(released)return
      released=true;exact.refs--;exact.counts[priority]--;recompute(exact)
      if(exact.refs){evictExcessBrowse();drain();notify();return}
      retained.delete(exact)
      if(exact.running)return
      if(entries.get(key)===exact)entries.delete(key)
      if(!exact.done){const i=queue.indexOf(exact);if(i>=0)queue.splice(i,1);settle(exact,null)}
      drain();notify()
    }}
  }
  return {acquire,waitForCapacity}
}
export const embeddedCoverAdmission=createEmbeddedCoverAdmission()
