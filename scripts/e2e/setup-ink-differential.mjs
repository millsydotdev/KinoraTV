// Compare two actual screenshots of the same pixels, the second with only
// the measured ink hidden. Never infer background from a colour histogram.
const dist=(a,b)=>Math.hypot(...a.map((value,i)=>value-b[i]))
const luminance=rgb=>rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
const contrast=(a,b)=>{const [lo,hi]=[luminance(a),luminance(b)].sort((x,y)=>x-y);return (hi+.05)/(lo+.05)}
// Integer screenshot pixels are unit cells, not point samples. Text ink
// can occupy a cell that intersects a fractional DOM box. Include precisely
// those cells, not cells wholly outside the target; preserve the full guard.
// SVG/circular markers keep their existing contained-pixel mask.
export function pairedInkCrop(rect,width,height,includePartialTextCells=false){
 if(![rect.x,rect.y,rect.w,rect.h,width,height].every(Number.isFinite)||!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0||rect.w<=0||rect.h<=0)throw Error('Invalid paired ink geometry')
 const left=Math.max(0,(includePartialTextCells?Math.floor:Math.ceil)(rect.x)),top=Math.max(0,(includePartialTextCells?Math.floor:Math.ceil)(rect.y))
 const right=Math.min(width,(includePartialTextCells?Math.ceil:Math.floor)(rect.x+rect.w)),bottom=Math.min(height,(includePartialTextCells?Math.ceil:Math.floor)(rect.y+rect.h))
 const x=Math.max(0,left-2),y=Math.max(0,top-2),w=Math.min(width,right+2)-x,h=Math.min(height,bottom+2)-y
 if(right<=left||bottom<=top||w<=0||h<=0)throw Error('Empty ink sample')
 return{x,y,w,h,inner:{x:left-x,y:top-y,w:right-left,h:bottom-top}}
}
// A screenshot can be produced while the compositor is still repainting.
// Require two consecutive exact frames, never widen the pixel tolerances.
// Keep every attempted frame so a failed stability check remains auditable.
export async function settleInkFrames(capture, samePixels) {
 const frames=[]
 for(let attempt=0;attempt<5;attempt++){
  const frame=await capture()
  const previous=frames.at(-1)
  frames.push(frame)
  if(previous!==undefined&&await samePixels(previous,frame))return {stable:true,frames}
 }
 return {stable:false,frames}
}
export function sampleInkPair({normal,hidden,restored,width,height,inner,ink,circle=false,subpixelText=false}){
 if(normal.length!==width*height*4||hidden.length!==normal.length||restored.length!==normal.length||ink.length!==3)throw Error('Paired screenshot dimensions differ')
 let total=0,changed=0,guardChanged=0,invalidBlend=0,subpixelFringe=0,core=0,minimum=Infinity,nearest=Infinity,worst=null,restoredDrift=0
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const offset=(y*width+x)*4,foreground=normal.slice(offset,offset+3),backing=hidden.slice(offset,offset+3)
  if(normal.slice(offset,offset+4).some((value,i)=>value!==restored[offset+i]))restoredDrift++
  const delta=dist(foreground,backing)
  const interior=x>=inner.x&&x<inner.x+inner.w&&y>=inner.y&&y<inner.y+inner.h
  const inCircle=!circle||((x-inner.x+.5-inner.w/2)/(inner.w*.43))**2+((y-inner.y+.5-inner.h/2)/(inner.h*.43))**2<=1
  if(!interior||!inCircle){
   if(delta>6){
    // This captured Chromium case has a one-device-pixel left text fringe.
    // Admit only that observed edge, and only when every RGB channel is a
    // bounded coverage sample toward this exact text ink. The right, vertical,
    // diagonal and outer guard remain fully checked.
    const horizontalTextFringe=subpixelText&&inCircle&&y>=inner.y&&y<inner.y+inner.h&&
     x===inner.x-1
    if(horizontalTextFringe&&channelCoverage(foreground,backing,ink))subpixelFringe++
    else guardChanged++
   }
   continue
  }
  total++
  if(delta<=6)continue
  changed++
  // Opaque compositing uses one alpha. LCD text antialiasing uses one
  // coverage value per subpixel channel; each must remain in the exact
  // captured backing-to-ink interval, with no slack or hue tolerance.
  let alpha
  if(subpixelText){
   const channels=channelCoverage(foreground,backing,ink)
   if(!channels){invalidBlend++;continue}
   alpha=Math.min(...channels)
  }else{
   const ray=ink.map((v,i)=>v-backing[i]),norm=ray.reduce((sum,v)=>sum+v*v,0)
   alpha=norm?ray.reduce((sum,v,i)=>sum+v*(foreground[i]-backing[i]),0)/norm:0
   const residual=dist(foreground,backing.map((v,i)=>v+alpha*ray[i]))
   if(alpha<=0||alpha>1.15||residual>25){invalidBlend++;continue}
  }
  const inkDistance=dist(foreground,ink)
  nearest=Math.min(nearest,inkDistance)
  // Near-full, visible original ink, not the antialiasing fringe. Contrast
  // uses the intended opaque foreground and exact paired backing.
  if(alpha<.65||inkDistance>40)continue
  const ratio=contrast(ink,backing)
  core++
  if(ratio<minimum){minimum=ratio;worst={x,y,backing,foreground,alpha}}
 }
 const sufficient=core>=Math.max(3,Math.ceil(total*.002))
 return{ink,total,changed,guardChanged,invalidBlend,subpixelFringe,restoredDrift,core,nearestInkDistance:Number.isFinite(nearest)?nearest:null,contrast:Number.isFinite(minimum)?minimum:null,worst,valid:sufficient&&guardChanged===0&&invalidBlend===0&&restoredDrift===0&&nearest<=40}
}

// Per-channel RGB coverage is exact: a channel whose ink equals its backing
// must remain unchanged, and every other channel must stay between those
// two captured endpoint values. This models LCD/subpixel rasterization while
// rejecting overshoot, unrelated hues, and arbitrary outside-target changes.
function channelCoverage(foreground,backing,ink){
 const coverage=[]
 for(let i=0;i<3;i++){
  const span=ink[i]-backing[i],delta=foreground[i]-backing[i]
  if(span===0){if(delta!==0)return null;coverage.push(1);continue}
  const alpha=delta/span
  if(alpha<0||alpha>1)return null
  coverage.push(alpha)
 }
 return coverage
}
