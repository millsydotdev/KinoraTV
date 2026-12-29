/** Timing is in monotonic milliseconds. A click between two frames still
 * transfers light. A long press has already spent the minimum dwell. */
export function discResponse(elapsed: number, heldFor: number) {
  const decay = Math.max(0, elapsed - Math.max(0, 200 - heldFor)) / 1000
  const energy = (1 + 5.5 * decay) * Math.exp(-5.5 * decay)
  return { energy, radius: 1.65 + 3 * (1 - (1 + 5 * decay) * Math.exp(-5 * decay)) }
}
type Point = { x: number; y: number }
export type DiscSample = Point & { radius: number; energy: number; growth: number; moving: boolean; rise?: number }

/** Composed before the verified framebuffer write. Only the light path
 * changes; all chroma, transparency and specular detail come from the lens. */
export function exposeDisc(data: Uint8ClampedArray, w: number, h: number, point: DiscSample) {
  if (!point.energy) return
  // Expose the incident radiance in log luminance space. An additive
  // white boost otherwise desaturates the face well before the lip fades.
  const drive = point.energy * (point.rise ?? 1)
  if (!drive) return
  const reach = point.radius * point.radius
  for (let y=0; y<h; ++y) {
    const dy = (y+.5)/h-point.y
    for (let x=0; x<w; ++x) {
      const i = 4*(y*w+x)
      if (!data[i+3]) continue
      const dx = (x+.5)/w-point.x
      const irradiance = drive * Math.exp(-(dx*dx+dy*dy)/reach)
      // Account for the longer optical path to the contact edge. The
      // reflected tail should not brighten a fully expanded aperture.
      const spread=Math.min(1,point.growth*6)
      const loss=spread*(.22+.52*(dx*dx+dy*dy))
      const light = (3.55 - loss - .45*irradiance) * irradiance
      const luma = .2126*data[i]! + .7152*data[i+1]! + .0722*data[i+2]!
      const gain = Math.pow(255/Math.max(50,luma), light/(1+light))
      // The soft reflected tail is less diffuse after the contact patch
      // contracts. Preserve the fully held exposure and idle face.
      const returning = 4*drive*(1-drive)
      const scatter = (26-3*spread-6*returning*(1-spread))*irradiance*Math.min(1,luma/48)
      for (let c=i;c<i+3;c++) {
        // Saturated wavelengths have less headroom for the diffuse return.
        const pigment = data[c]!
        data[c] = pigment * gain + scatter * Math.max(.5,1.37-pigment/90)
      }
    }
  }
}

/** Owns no RAF, activation, hit area or pointer capture. All repaint requests
 * use the surface's single frame slot and its current publication checks. */
export function observeDisc(canvas: HTMLCanvasElement, repaint: ()=>void, eligible: ()=>boolean) {
  const host = canvas.closest<HTMLElement>('.kp-carousel-compact-play[data-disc-light]')
  const button = host?.querySelector<HTMLButtonElement>('button.kp-carousel-rotation-toggle')
  if (!host || !button) return
  let hover=false, start:number|null=null, pointer:number|null=null, key=''
  let returned:number|null=null, dwell=0, point:Point={x:.5,y:.5}
  let growth=0, target=0, from=0, changed=0
  const reset=()=>{
    start=pointer=returned=null
    hover=false
    key=''
    growth=target=from=dwell=0
  }
  // Keep the original canvas ancestry. A removed ancestor may no longer
  // contain the host by MutationObserver delivery if the host was moved out
  // in the same turn, so containment alone cannot identify that ABA.
  const ancestry=new Set<Node>()
  const moved=()=>{
    let current:Node|null=canvas
    for(const captured of ancestry) {
      if(captured!==current)return true
      current=captured.parentNode
    }
    return current!==null
  }
  // The button is a sibling of the optical wrapper. A disabled or
  // detached occurrence cannot hand its pulse to a restored button.
  const interrupted = (records: MutationRecord[]) => records.some(record =>
    record.type === 'attributes' || Array.from(record.removedNodes).some(node =>
      ancestry.has(node) || node === button || node === canvas || node.contains(canvas)))
  const observer = new MutationObserver(records=>{
    if (drain(records) && canvas.hasAttribute('data-optical-ready')) repaint()
  })
  const bindChain=()=>{
    observer.disconnect()
    ancestry.clear()
    for(let node:Node|null=canvas;node;node=node.parentNode)ancestry.add(node)
    observer.observe(canvas,{attributeFilter:['data-optical-ready'],attributes:true})
    observer.observe(button,{attributeFilter:['disabled','class'],attributes:true})
    observer.observe(host,{childList:true,attributeFilter:['data-disc-light','class'],attributes:true})
    for(const node of ancestry)if(node!==canvas && node!==host)observer.observe(node,{childList:true})
  }
  const drain=(records:MutationRecord[])=>{
    // Retire the old occurrence before binding the exact replacement path.
    // A disconnected interval may end before the next physical event.
    const reparented=moved()
    if (!reparented && !interrupted(records)) return false
    reset()
    if(reparented)bindChain()
    return true
  }
  bindChain()
  const valid=()=>{
    // A sample or an input can precede observer delivery in this turn.
    drain(observer.takeRecords())
    return host.isConnected && host.contains(canvas) && button.parentElement===host &&
      host.matches('.kp-carousel-compact-play[data-disc-light]') &&
      button.classList.contains('kp-carousel-rotation-toggle') && !button.disabled && !button.matches(':disabled') &&
      canvas.hasAttribute('data-optical-ready') && eligible()
  }
  const aim=(next:number)=>{
    if (target!==next) {
      from=growth
      target=next
      changed=performance.now()
    }
    repaint()
  }
  const enter=(event:PointerEvent)=>{
    if(event.pointerType==='touch'||!valid()) return
    hover=true
    if(start===null) aim(1/6)
  }
  const leave=()=>{hover=false;if(start===null)aim(0)}
  const begin=(p:Point)=>{point=p;start=performance.now();returned=null;aim(.25)}
  const down=(event:PointerEvent)=>{
    if(!valid()||!event.isPrimary||event.button!==0||start!==null)return
    const r=host.getBoundingClientRect()
    if(!r.width||!r.height)return
    pointer=event.pointerId
    const unit=(x:number)=>Math.min(1,Math.max(0,x))
    begin({x:unit((event.clientX-r.left)/r.width),y:unit((event.clientY-r.top)/r.height)})
  }
  const end=()=>{
    if(start===null)return
    if(!valid()||start===null){reset();return}
    returned=performance.now()
    dwell=returned-start
    start=pointer=null
    key=''
    aim(hover ? 1/6 : 0)
  }
  const up=(e:PointerEvent)=>{if(e.pointerId===pointer)end()}
  const interrupt=()=>{reset();repaint()}
  const cancel=(e:PointerEvent)=>{if(e.pointerId===pointer)interrupt()}
  const press=(event:KeyboardEvent)=>{
    if(event.repeat||!valid()||start!==null||![' ','Enter'].includes(event.key))return
    key=event.key
    begin({x:.5,y:.5})
  }
  const lift=(e:KeyboardEvent)=>{if(e.key===key)end()}
  const controller=new AbortController()
  const options={signal:controller.signal}
  button.addEventListener('pointerenter',enter,options)
  button.addEventListener('pointerleave',leave,options)
  button.addEventListener('pointerdown',down,options)
  button.addEventListener('keydown',press,options)
  button.addEventListener('blur',interrupt,options)
  window.addEventListener('keyup',lift,options)
  window.addEventListener('blur',interrupt,options)
  window.addEventListener('pointercancel',cancel,options)
  window.addEventListener('pointerup',up,options)
  return {
    host,
    reset,
    dispose:()=>{reset();observer.disconnect();controller.abort()},
    sample(now:number):DiscSample {
      if(!valid())reset()
      const t=Math.max(0,now-changed)/1000
      const w=target>from?28:17
      growth=target+(from-target)*(1+w*t)*Math.exp(-w*t)
      if(Math.abs(growth-target)<.0005)growth=target
      const pulse = returned===null ? null : discResponse(now-returned,dwell)
      const rise=start===null ? 0 : Math.max(0,now-start)*.060
      const energy=pulse?.energy??(1-(1+rise)*Math.exp(-rise))
      if(pulse&&energy<.001) returned=null
      // A short activation can end before the light has fully risen.
      // Complete the rise continuously, without shortening its dwell.
      const age = returned===null ? Infinity : Math.max(0,now-returned+dwell)
      const onset = .025*age
      const attack = age >= 200 ? 1 : 1-(1+onset)*Math.exp(-onset)
      // The available return depends on the energy stored while held.
      const tap = Math.exp(-dwell/50)
      // A short press has a softer onset but a longer reflected tail.
      // Preserve both endpoints and keep the exposure below the held peak.
      const ramp = returned===null ? 1 : attack*(1-.48*tap+.54*tap*(1-energy)+.08*tap*Math.exp(-age/90))
      return {...point,growth,rise:ramp,energy:energy<.001?0:energy,radius:pulse?.radius??1.65,
        moving:returned!==null||growth!==target||(start!==null&&energy<.999)}
    }
  }
}
