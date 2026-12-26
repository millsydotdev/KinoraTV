// No element-reference IDs are carried across an asynchronous route remount.
// Only pre-press admission may retry; an actual down/up is never replayed.
export async function actuateCurrentSettingsSearch({ stable, hover, arm, press, proof, cleanup, now = () => performance.now(), timeout = 10000 }) {
  const deadline = now() + timeout
  let failed = false
  try {
    while (now() < deadline) {
      const point = await stable(Math.min(1000, Math.max(1, deadline - now())))
      if (!point || now() >= deadline) continue
      await hover(point)
      if (now() >= deadline) break
      if (!await arm(point)) continue
      if (now() >= deadline) break
      await press()
      const events = await proof()
      if (!Array.isArray(events) || events.length !== 3 ||
          events.map(event => event.type).join(',') !== 'pointerdown,pointerup,click' ||
          events.some(event => !event.trusted || !event.owned ||
            !Number.isFinite(event.x) || !Number.isFinite(event.y) ||
            Math.abs(event.x - point.x) > 1 || Math.abs(event.y - point.y) > 1) ||
          events[0].button !== 0 || events[1].button !== 0 || events[2].button !== 0 ||
          !events[0].primary || !events[1].primary || !Number.isInteger(events[0].pointerId) || events[0].pointerId !== events[1].pointerId) {
        throw new Error('Exact native Settings search did not receive one owned trusted primary down/up/click')
      }
      return events
    }
    throw new Error('Current native Settings search did not settle before the input admission deadline')
  } catch (error) {
    failed = true
    throw error
  } finally {
    try {
      if (await cleanup() !== true) throw new Error('Native Settings search pointer cleanup was not acknowledged')
    } catch (error) {
      if (!failed) throw error
    }
  }
}

// Read real geometry and the exact current DOM owner. No focus/click,
// mutations to app state or replacement node are used for admission.
const sample = `(selector,route,empty)=>{
  const matches=[...document.querySelectorAll(selector)],e=matches.length===1?matches[0]:null;
  if(!(e instanceof HTMLInputElement)||!e.isConnected||e.disabled||e.readOnly||
    e.getAttribute('aria-disabled')==='true'||e.closest('[inert],[hidden],[aria-hidden="true"]')||
    location.pathname+location.search!==route||(empty&&e.value!==''))return null;
  const r=e.getBoundingClientRect();
  if(r.width<=0||r.height<=0||r.left<0||r.top<0||r.right>innerWidth+1||r.bottom>innerHeight+1)return null;
  for(let node=e;node instanceof HTMLElement;node=node.parentElement){
    const style=getComputedStyle(node);
    if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)<=.01)return null;
  }
  const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2),hit=document.elementFromPoint(x,y);
  if(!hit||!(hit===e||e.contains(hit)))return null;
  return {element:e,x,y,rect:[r.left,r.top,r.width,r.height]};
}`
const equivalent = `(a,b)=>!!a&&!!b&&a.element===b.element&&a.x===b.x&&a.y===b.y&&
  a.rect.every((value,index)=>Math.abs(value-b.rect[index])<=.25)`
const key = '__KinoraSettingsSearchNativeAdmission'

export function nativeSearchPointerBrowserScripts() {
  return {
    stable: `const selector=arguments[0],route=arguments[1],empty=arguments[2],duration=arguments[3],done=arguments[arguments.length-1];
      const sample=${sample},same=${equivalent},key=${JSON.stringify(key)};
      window[key]?.controller?.abort();delete window[key];
      let previous=null,count=0,finished=false,frame=0;
      const stop=value=>{if(finished)return;finished=true;clearTimeout(timer);cancelAnimationFrame(frame);done(value)};
      const timer=setTimeout(()=>stop(null),duration);
      const read=()=>{const current=sample(selector,route,empty);
        count=current?(same(previous,current)?count+1:1):0;previous=current;
        if(count>=3){window[key]={...current,events:[]};stop({x:current.x,y:current.y});return}
        frame=requestAnimationFrame(read);
      };frame=requestAnimationFrame(read)`,
    arm: `const selector=arguments[0],route=arguments[1],empty=arguments[2],point=arguments[3],key=${JSON.stringify(key)},sample=${sample},same=${equivalent};
      const admitted=window[key],current=sample(selector,route,empty);
      if(!same(admitted,current)||current.x!==point.x||current.y!==point.y)return false;
      const element=current.element,controller=new AbortController();admitted.controller=controller;
      for(const type of ['pointerdown','pointerup','click'])element.addEventListener(type,event=>{
        if(admitted.events.length>=4)return;
        const current=sample(selector,route,empty),x=event.clientX,y=event.clientY;
        const hit=Number.isFinite(x)&&Number.isFinite(y)?document.elementFromPoint(x,y):null;
        const owned=current?.element===element&&
          (event.target===element||element.contains(event.target))&&
          !!hit&&(hit===element||element.contains(hit));
        admitted.events.push({type:event.type,trusted:event.isTrusted,owned,button:event.button,primary:event.isPrimary??null,pointerId:event.pointerId??null,x,y});
      },{capture:true,passive:true,signal:controller.signal});
      return true`,
    proof: `return window[${JSON.stringify(key)}]?.events??null`,
    cleanup: `window[${JSON.stringify(key)}]?.controller?.abort();delete window[${JSON.stringify(key)}];return true`,
  }
}
