/** Private comparison only. Resolve the existing licensed demo's solid
 * shape layers in order, without document capture, text or external images. */
export function paintStudyFace(ctx:CanvasRenderingContext2D,face:HTMLElement){
  if(!face.classList.contains('kp-carousel-art')||face.children.length!==3)return false
  const [table,plate,slice]=Array.from(face.children)
  if(!table?.classList.contains('kp-carousel-table')||!plate?.classList.contains('kp-carousel-plate')||
     !slice?.classList.contains('kp-carousel-slice')||slice.children.length!==12)return false
  const box=face.getBoundingClientRect()
  const shape=(node:Element,kind:'surface'|'rect'|'ellipse'|'slice')=>{
    const style=getComputedStyle(node)
    if(style.backgroundImage!=='none'||style.display==='none'||style.visibility!=='visible'||
       style.backgroundColor==='rgba(0, 0, 0, 0)')return false
    const r=node.getBoundingClientRect()
    const x=r.left-box.left,y=r.top-box.top,w=r.width,h=r.height
    if(!(w>0&&h>0))return false
    ctx.beginPath()
    if(kind==='surface'){
      const radius=parseFloat(style.borderTopLeftRadius)
      if(!Number.isFinite(radius))return false
      ctx.roundRect(0,0,w,h,radius)
      ctx.clip()
    }else if(kind==='ellipse')ctx.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2)
    else if(kind==='slice')ctx.roundRect(x,y,w,h,[0,0,{x:w/2,y:h},{x:w/2,y:h}])
    else ctx.rect(x,y,w,h)
    ctx.fillStyle=style.backgroundColor
    ctx.fill()
    return true
  }
  const layers=['rind','pith','inner-pith','flesh']
  return shape(face,'surface')&&shape(table,'rect')&&shape(plate,'ellipse')&&
    Array.from(slice.children).every((node,i)=>node.classList.contains('kp-carousel-'+(layers[i]??'seed'))&&
      shape(node,i<4?'slice':'ellipse'))
}
