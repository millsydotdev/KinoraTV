/* Diagnostic-only immutable native pin. Evaluated once in the actual page
 * main world with exact transferred ElementHandles. No DOM mutation. */
({key,node,section,wrapper,track,which})=>{
  const doc=node.ownerDocument,view=doc.defaultView;
  if(!view||!['official','kinora'].includes(which)||Object.hasOwn(view,key)||!(node instanceof view.HTMLInputElement))return false;
  const selector=which==='official'?'section':'.kp-card';
  const title=which==='official'?'Brightness':'Selection controls';
  const nativeSelector='input[type=range],[role=slider]';
  const titleSelector=which==='official'?'*':'h1,h2,h3,h4,h5,h6,[role=heading]';
  const normal=text=>(text??'').trim().replace(/\s+/gu,' ');
  const titleNodes=root=>{
    if(!root?.matches?.(selector)||which==='official'&&!root.textContent.includes(title))return [];
    const name=e=>{
      if(which==='official')return normal(e.textContent);
      if(e.hasAttribute('role')&&e.getAttribute('role')!=='heading')return '';
      const ids=(e.getAttribute('aria-labelledby')??'').trim().split(/\s+/u).filter(Boolean);
      return ids.length?normal(ids.map(id=>doc.getElementById(id)?.textContent??'').join(' ')):normal(e.getAttribute('aria-label')??e.textContent);
    };
    const candidates=[...root.querySelectorAll(titleSelector)].filter(e=>name(e)===title);
    return candidates.filter(e=>!candidates.some(child=>child!==e&&e.contains(child)));
  };
  const matchesScope=root=>titleNodes(root).length>0;
  const matchingScopes=()=>[...doc.querySelectorAll(selector)].filter(matchesScope);
  const nativeLabelElements=()=>{
    const labelledBy=(node.getAttribute('aria-labelledby')??'').trim().split(/\s+/u).filter(Boolean);
    return labelledBy.length?labelledBy.map(id=>doc.getElementById(id)).filter(Boolean):[...node.labels??[]];
  };
  const nativeName=()=>{
    const elements=nativeLabelElements();
    if(node.getAttribute('aria-labelledby')?.trim())return normal(elements.map(e=>e.textContent).join(' '));
    return node.hasAttribute('aria-label')?normal(node.getAttribute('aria-label')):normal(elements.map(e=>e.textContent).join(' '));
  };
  const initialName=nativeName(),initialLabels=nativeLabelElements(),titles=titleNodes(section);
  const fixedAttrs=Object.fromEntries(['id','type','role','aria-label','aria-labelledby'].map(name=>[name,node.getAttribute(name)]));
  const namedOwnerAttrs=new Map([...new Set([...titles,...initialLabels])].map(e=>[e,Object.fromEntries(['id','for','role','aria-label','aria-labelledby'].map(name=>[name,e.getAttribute(name)]))]));
  // The comparison-only slider-evidence route has a real source-owned
  // Brightness label, matching the pinned upstream RangeSlider demo. Do not
  // relabel the accessible input after pinning it.
  if(which==='kinora'&&initialName!=='Brightness')return false;
  const namesEqual=()=>{const now=nativeLabelElements();return now.length===initialLabels.length&&now.every((e,i)=>e===initialLabels[i])};
  const validate=()=>{
    const scopes=matchingScopes(),candidates=[...section.querySelectorAll(nativeSelector)];
    return view.document===doc&&node.isConnected&&node.ownerDocument===doc&&node.type==='range'&&section.isConnected&&wrapper.isConnected&&track.isConnected&&
      section.contains(wrapper)&&wrapper.contains(track)&&track.contains(node)&&scopes.length===1&&scopes[0]===section&&
      candidates.length===1&&candidates[0]===node&&nativeName()===initialName&&namesEqual()&&
      Object.entries(fixedAttrs).every(([name,value])=>node.getAttribute(name)===value)&&
      [...namedOwnerAttrs].every(([owner,attrs])=>owner.isConnected&&Object.entries(attrs).every(([name,value])=>owner.getAttribute(name)===value))&&
      (which!=='kinora'||wrapper.classList.contains('kp-slider')&&track.classList.contains('kp-slider-control'));
  };
  if(!validate())return false;
  const protectedAncestors=new Set();
  for(const owner of [node,section,wrapper,track,...titles,...initialLabels])for(let e=owner;e;e=e.parentNode)protectedAncestors.add(e);
  const protectedText=[...new Set([...titles,...initialLabels])];
  const isProtectedText=e=>protectedText.some(owner=>owner===e||owner.contains(e));
  const nodeOrDescendant=(root,query)=>root?.nodeType===1?[...(root.matches(query)?[root]:[]),...root.querySelectorAll(query)]:[];
  let retired=null,observer;
  const retire=reason=>{if(!retired){retired=reason;observer?.disconnect()}};
  const inspect=records=>{
    if(retired)return;
    // Mutation records retain the old parent even when a transient duplicate
    // has since been removed and its title/native child dismantled. Follow
    // both present and recorded ancestry; never adopt the candidate itself.
    const pastParents=new Map(),pastScopeClasses=new Set(),pastNatives=new Set();
    for(const record of records){
      if(record.type==='childList')for(const changed of [...record.addedNodes,...record.removedNodes]){
        if(!pastParents.has(changed))pastParents.set(changed,new Set());pastParents.get(changed).add(record.target);
      }
      if(record.type==='attributes'){
        if(which==='kinora'&&record.attributeName==='class'&&(record.oldValue??'').split(/\s+/u).includes('kp-card'))pastScopeClasses.add(record.target);
        if(record.attributeName==='type'&&record.oldValue==='range'||record.attributeName==='role'&&record.oldValue==='slider')pastNatives.add(record.target);
      }
    }
    const ancestrySome=(start,predicate)=>{
      const queue=[start],seen=new Set();while(queue.length){const n=queue.pop();if(!n||seen.has(n))continue;seen.add(n);if(predicate(n))return true;queue.push(n.parentNode,...(pastParents.get(n)??[]))}return false;
    };
    const formerOtherScope=n=>ancestrySome(n,e=>e!==section&&(e.matches?.(selector)||pastScopeClasses.has(e)));
    const wasInScope=n=>ancestrySome(n,e=>e===section);
    for(const record of records){
      if(record.type==='childList'){
        for(const removed of record.removedNodes){
          if(protectedAncestors.has(removed)||[...protectedAncestors].some(owner=>removed.contains?.(owner))){retire('pinned-owner-or-ancestor-removed');return}
        }
        if(isProtectedText(record.target)&&record.removedNodes.length){retire('pinned-title-or-label-removed');return}
        for(const changed of [...record.addedNodes,...record.removedNodes]){
          if(nodeOrDescendant(changed,selector).some(candidate=>candidate!==section&&matchesScope(candidate))){retire('matching-scope-duplicate-mutated');return}
          if(wasInScope(record.target)){
            if(nodeOrDescendant(changed,nativeSelector).some(candidate=>candidate!==node)||[...pastNatives].some(candidate=>candidate!==node&&ancestrySome(candidate,e=>e===changed))){retire('matching-native-duplicate-mutated');return}
          }
          if(formerOtherScope(record.target)&&normal(changed.textContent)===title){retire('matching-scope-title-mutated');return}
        }
      }else if(record.type==='characterData'){
        if(isProtectedText(record.target)&&record.oldValue!==record.target.data){retire('pinned-title-or-label-text-mutated');return}
        if(formerOtherScope(record.target)&&(normal(record.oldValue)===title||normal(record.target.data)===title)){retire('matching-scope-title-mutated');return}
      }else if(record.type==='attributes'){
        const name=record.attributeName;
        if(record.target!==node&&pastNatives.has(record.target)&&wasInScope(record.target)){retire('matching-native-duplicate-mutated');return}
        if(record.target===node&&Object.hasOwn(fixedAttrs,name)&&record.oldValue!==fixedAttrs[name]){retire('pinned-native-owner-attribute-changed');return}
        if(name==='class'&&which==='kinora'){
          const required=record.target===section?'kp-card':record.target===wrapper?'kp-slider':record.target===track?'kp-slider-control':null;
          if(required&&!(record.oldValue??'').split(/\s+/u).includes(required)){retire('pinned-owner-class-retired');return}
          if(record.target!==section&&(record.oldValue??'').split(/\s+/u).includes('kp-card')&&[...record.target.querySelectorAll(titleSelector)].some(e=>normal(e.textContent)===title)){retire('matching-scope-class-mutated');return}
        }
        const named=namedOwnerAttrs.get(record.target);
        if(named&&Object.hasOwn(named,name)&&record.oldValue!==named[name]){retire('pinned-title-or-label-owner-mutated');return}
        if(which==='kinora'&&name==='aria-label'&&normal(record.oldValue)===title&&formerOtherScope(record.target)){retire('matching-scope-accessible-title-mutated');return}
      }
    }
    if(!validate())retire('pinned-scope-ownership-lost');
  };
  observer=new view.MutationObserver(inspect);
  observer.observe(doc,{subtree:true,childList:true,characterData:true,characterDataOldValue:true,attributes:true,attributeOldValue:true,attributeFilter:['class','id','type','role','aria-label','aria-labelledby','for']});
  Object.defineProperty(view,key,{value:Object.freeze({node,section,wrapper,track,document:doc,
    current:()=>{inspect(observer.takeRecords());return retired===null},reason:()=>retired}),writable:false,configurable:false});
  return true;
}
