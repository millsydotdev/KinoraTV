/** Resolve only a live, exact same-document backdrop. A requested scope that
 * disappeared must never expand to document.body; the native surface stays.
 * The omitted legacy selector still means the page, and valid ancestor
 * selectors keep their original semantics. A portal may admit an explicit
 * sibling/ancestor element by identity rather than guessing a selector. */
export function resolveGlassBackdrop(host:HTMLElement,selector?:string,explicit?:HTMLElement|null):Element|null {
  if(!host.isConnected)return null
  const doc=host.ownerDocument
  if(explicit!==undefined){
    return explicit&&explicit.isConnected&&explicit.ownerDocument===doc&&explicit!==host&&!host.contains(explicit)?explicit:null
  }
  if(selector!==undefined){
    if(!selector.trim())return null
    try{
      const owner=host.closest(selector)
      return owner?.isConnected&&owner.ownerDocument===doc?owner:null
    }catch{return null}
  }
  return doc.body?.isConnected?doc.body:null
}

/** A single observer delivery may report removal and reinsertion with the
 * same final DOM identity. That is still a retired capture lifetime. */
export function backdropNodeWasRemoved(records:readonly MutationRecord[],...nodes:(Node|null|undefined)[]):boolean {
  return records.some(record=>record.type==='childList'&&Array.from(record.removedNodes).some(removed=>
    nodes.some(node=>node!=null&&(removed===node||removed.contains(node)))))
}

/** Snapshot the admitted chain by identity, not by inspecting a removed
 * ancestor's later subtree (which may already have been rearranged). */
export function backdropNodeAncestry(...nodes:(Node|null|undefined)[]):Node[] {
  const ancestry=new Set<Node>()
  for(const node of nodes)for(let current:Node|null=node??null;current;current=current.parentNode)ancestry.add(current)
  return [...ancestry]
}
