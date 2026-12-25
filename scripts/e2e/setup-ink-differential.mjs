// Compare two actual screenshots of the same pixels, the second with only
// the measured ink hidden. Never infer background from a colour histogram.
const dist=(a,b)=>Math.hypot(...a.map((value,i)=>value-b[i]))
const luminance=rgb=>rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
const contrast=(a,b)=>{const [lo,hi]=[luminance(a),luminance(b)].sort((x,y)=>x-y);return (hi+.05)/(lo+.05)}
export function sampleInkPair({normal,hidden,restored,width,height,inner,ink,circle=false}){
 if(normal.length!==width*height*4||hidden.length!==normal.length||restored.length!==normal.length||ink.length!==3)throw Error('Paired screenshot dimensions differ')
 let total=0,changed=0,guardChanged=0,invalidBlend=0,core=0,minimum=Infinity,nearest=Infinity,worst=null,restoredDrift=0
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const offset=(y*width+x)*4,foreground=normal.slice(offset,offset+3),backing=hidden.slice(offset,offset+3)
  if(normal.slice(offset,offset+4).some((value,i)=>value!==restored[offset+i]))restoredDrift++
  const delta=dist(foreground,backing)
  const interior=x>=inner.x&&x<inner.x+inner.w&&y>=inner.y&&y<inner.y+inner.h
  const inCircle=!circle||((x-inner.x+.5-inner.w/2)/(inner.w*.43))**2+((y-inner.y+.5-inner.h/2)/(inner.h*.43))**2<=1
  if(!interior||!inCircle){
   if(delta>6)guardChanged++
   continue
  }
  total++
  if(delta<=6)continue
  changed++
  // An antialiased glyph pixel must lie along the actual backing-to-ink
  // colour segment; changed unrelated material cannot become a sample.
  const ray=ink.map((v,i)=>v-backing[i]),norm=ray.reduce((sum,v)=>sum+v*v,0)
  const alpha=norm?ray.reduce((sum,v,i)=>sum+v*(foreground[i]-backing[i]),0)/norm:0
  const residual=dist(foreground,backing.map((v,i)=>v+alpha*ray[i]))
  if(alpha<=0||alpha>1.15||residual>25){invalidBlend++;continue}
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
 return{ink,total,changed,guardChanged,invalidBlend,restoredDrift,core,nearestInkDistance:Number.isFinite(nearest)?nearest:null,contrast:Number.isFinite(minimum)?minimum:null,worst,valid:sufficient&&guardChanged===0&&invalidBlend===0&&restoredDrift===0&&nearest<=40}
}
