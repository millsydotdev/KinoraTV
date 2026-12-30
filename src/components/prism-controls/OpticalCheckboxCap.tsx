import { useLayoutEffect,useRef,useState } from 'react'
import { useGlassCanvas } from '../vendor/liquid-glass-slider/useGlassCanvas'
import { scaleOptics } from '../vendor/liquid-glass-slider/draw'
import { pressedLens,sliderOptics,stepSpring,saturate,type Spring } from '../vendor/liquid-glass-slider/physics'
import { contrast,safeHex } from '../../lib/theme'

const DESIGN_BOX=100, CAP=1.2, REST_BEND=.64, SWELL=1.24
const width=48, height=56, centerX=width/2, centerY=height/2, box=22, unit=box/DESIGN_BOX, radius=box*.3
/** The face stays 22 CSS pixels; the optical press lifts vertically like a
 * curved cap rather than spreading sideways into its associated label. */
export const checkboxCapDimensions={rest:{w:DESIGN_BOX*CAP,h:DESIGN_BOX*CAP},held:{w:DESIGN_BOX*CAP*1.14,h:DESIGN_BOX*CAP*SWELL}}
// The isolated comparison's measured painted width exceeded the reference
// (36 vs 33.65 CSS px). Reduce the cap extent, not the 22px native face or
// accessible hit target. Preserve the ordinary first-party finish unchanged.
export const checkboxComparisonCapDimensions={
  rest:{w:DESIGN_BOX*1.13,h:DESIGN_BOX*1.13},
  held:{w:DESIGN_BOX*1.13*1.14,h:DESIGN_BOX*1.13*SWELL},
}
const markScale=box/26
type Palette={well:string;fill:string;ink:string;edge:string;surface:string}
function mixTone(from:string,to:string,amount:number){
  return '#'+[1,3,5].map(i=>Math.round(parseInt(from.slice(i,i+2),16)*(1-amount)+parseInt(to.slice(i,i+2),16)*amount).toString(16).padStart(2,'0')).join('')
}
/** Constrain small pigment variations to the existing role-pair contrast.
 * A user tone that already just meets the threshold is left exactly as-is. */
function pigmentTone(palette:Palette,toward:string,amount:number){
  const candidate=mixTone(palette.fill,toward,amount)
  return contrast(candidate,palette.ink)>=Math.min(4.5,contrast(palette.fill,palette.ink))?candidate:palette.fill
}
function surfaceLuminance(hex:string){
  const [r=0,g=0,b=0]=[1,3,5].map(i=>{
    const c=parseInt(hex.slice(i,i+2),16)/255
    return c<=.04045?c/12.92:((c+.055)/1.055)**2.4
  })
  return .2126*r+.7152*g+.0722*b
}
/** The visible cap has two independently resolved material poles. A dark
 * action ink in a bright Look must not become a specular highlight. Pick
 * actual role tones by luminance; never insert a fixed brand colour, pure
 * white flash, or a second outline around the refractive SDF. */
function materialPoles(palette:Palette,on:boolean){
  // Unchecked controls use neutral surface/text roles, never the selected
  // action's pigment or its ink. A neutral cap must not masquerade as on.
  const tones=on?[palette.fill,palette.well,palette.surface,palette.edge,palette.ink]:[palette.well,palette.surface,palette.edge]
  return {
    bright:tones.reduce((a,b)=>surfaceLuminance(a)>=surfaceLuminance(b)?a:b),
    dark:tones.reduce((a,b)=>surfaceLuminance(a)<=surfaceLuminance(b)?a:b),
  }
}
/** Smooth off-axis pigment lobes on the refracted sampling field. Their
 * support ends before the exact centre, leaving the existing contrast
 * controlled vertical face unchanged there; the glyph stays a separate
 * foreground ink. No square or cap-shaped seam. */
export function checkboxCapFieldGeometry(hx:number,hy:number){
  const radius=Math.min(hx,hy)*.77
  return [
    {x:-.82*hx,y:-.44*hy,radius},
    {x:.82*hx,y:.44*hy,radius},
  ] as const
}
/** All finish colours are derived from the actual owner's role tokens. The
 * smooth shoulder is part of the lens SDF, never a separate fixed-size ring. */
/** Keep the user's exact role when it has sufficient raster headroom. When
 * the role lies near the surface, move only its luminance toward the neutral
 * endpoint with the greater contrast. The surface can be an arbitrary theme. */
export function checkboxBoundaryInk(role:string,surface:string){
  const endpoint=contrast('#000000',surface)>=contrast('#ffffff',surface)?'#000000':'#ffffff'
  const target=Math.min(5.5,contrast(endpoint,surface))
  if(contrast(role,surface)>=target)return role
  for(let step=1;step<40;step++){
    const candidate=mixTone(role,endpoint,step/40)
    if(contrast(candidate,surface)>=target)return candidate
  }
  return endpoint
}
/** The actual captured neutral rim retained excess contrast (6.49 light,
 * 8.82 dark). Bring its valid role pigment towards the current surface,
 * never below the existing 5.5 design headroom (or the best achievable
 * neutral endpoint). This is not a replacement theme or a fixed white rim. */
export function checkboxSatinBoundaryInk(role:string,surface:string){
  const boundary=checkboxBoundaryInk(role,surface)
  const target=Math.min(5.5,contrast(boundary,surface))
  let best=boundary
  for(let step=1;step<=128;step++){
    const candidate=mixTone(boundary,surface,step/128)
    if(contrast(candidate,surface)<target)break
    best=candidate
  }
  return best
}
export function checkboxCapFinish(palette:Palette,on:boolean,tint:number){
  const poles=materialPoles(palette,on)
  if(on)return {frostAtRest:Math.max(.04,Math.min(.13,tint*.11)),frostCenter:palette.fill,frostEdge:palette.fill,frostShoulder:0,
    sampleSurface:palette.fill,top:pigmentTone(palette,poles.bright,.16),bottom:pigmentTone(palette,poles.dark,.26),
    glow:pigmentTone(palette,poles.bright,.30),shade:pigmentTone(palette,poles.dark,.34),opaqueShoulder:false}
  // The neutral face remains translucent and curved. An independent opaque
  // SDF shoulder carries the off-state silhouette on every axis, including
  // when frost fades during a held press. The old subpixel frost-only band
  // failed all twelve actual opaque radial contrast strips in both themes.
  const bright=saturate((surfaceLuminance(palette.surface)-.35)/.45)
  const neutral=mixTone(palette.surface,palette.well,.30)
  const boundary=checkboxSatinBoundaryInk(palette.edge,palette.surface)
  return {frostAtRest:.31+.09*saturate(tint)+.1*bright,frostCenter:mixTone(neutral,palette.edge,.035),
    frostEdge:boundary,frostShoulder:(2.15+.15*bright)/unit,opaqueShoulder:true,
    top:mixTone(neutral,poles.bright,.31-.07*bright),bottom:mixTone(neutral,poles.dark,.20),
    glow:mixTone(neutral,poles.bright,.54),shade:mixTone(neutral,poles.dark,.38)}
}
function paletteFor(owner:HTMLElement):Palette|null{
  const css=getComputedStyle(owner)
  const read=(name:string)=>safeHex(css.getPropertyValue(name).trim())
  const well=read('--surface-input'),fill=read('--role-primary-action'),ink=read('--role-primary-action-ink')
  const surface=read('--glass-surface')??read('--surface')
  const secondary=read('--text-secondary'),primary=read('--text-primary')
  const edge=surface&&secondary&&primary&&contrast(secondary,surface)<5.5&&contrast(primary,surface)>contrast(secondary,surface)?primary:secondary??primary
  return well&&fill&&ink&&edge&&surface?{well,fill,ink,edge,surface}:null
}

/** Keep the isolated stock comparison on the pinned GlassCheckbox optical
 * baseline. The ordinary Kinora finish still uses its role-derived tuning. */
export function checkboxCapOptics(comparisonStudy:boolean,on:boolean,blur:number){
  const cap=comparisonStudy?1.13:CAP
  const scaled=scaleOptics(sliderOptics,(DESIGN_BOX*cap*SWELL)/120)
  const radiusInDesignUnits=(radius/box)*DESIGN_BOX
  if(comparisonStudy)return {...scaled,restRefraction:scaled.refraction*.55,cornerRadius:radiusInDesignUnits*cap*SWELL}
  return {...scaled,rimIntensity:scaled.rimIntensity*(on ? .81 : .93),dispersion:scaled.dispersion*.67,
    causticStrength:scaled.causticStrength*(on ? .62 : .74),restRefraction:scaled.refraction*REST_BEND,
    cornerRadius:radiusInDesignUnits*cap*SWELL,frostBlur:Math.min(blur/unit,8),
    innerShading:scaled.innerShading*(on?1.06:1.08),topReflection:scaled.topReflection*(on?1.12:1.03),
    shadowOpacity:scaled.shadowOpacity*(on ? .76 : .72)}
}

/** Resolve from the connected owner, including a same-mounted comparison
 * opt-in change. Observer is also used by the focused computed-style test. */
export function observeCheckboxPalette(owner:HTMLElement,onPalette:(next:Palette|null)=>void){
  const refresh=()=>onPalette(paletteFor(owner))
  const observer=new MutationObserver(refresh)
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','data-theme','dir']})
  observer.observe(owner,{attributes:true,attributeFilter:['class','style','dir','data-checkbox-comparison']})
  refresh();window.addEventListener('resize',refresh)
  return()=>{observer.disconnect();window.removeEventListener('resize',refresh)}
}

/** Actual existing shared WebGL optical engine, a first-party square cap over
 * the real resolved role fill. Mark is a crisp foreground stroke, not sampled
 * from a hidden CSS fake. Never conceal the native face before a current frame. */
export function OpticalCheckboxCap({checked,mixed,held,tint,blur,comparisonStudy=false}:{checked:boolean;mixed:boolean;held:boolean;tint:number;blur:number;comparisonStudy?:boolean}){
  const [palette,setPalette]=useState<Palette|null>(null)
  const press=useRef<Spring>({x:held?1:0,v:0})
  const key=JSON.stringify([palette,checked,mixed,held,tint,blur,comparisonStudy])
  const dimensions=comparisonStudy?checkboxComparisonCapDimensions:checkboxCapDimensions
  const on=checked||mixed
  const optics=checkboxCapOptics(comparisonStudy,on,blur)
  const radiusInDesignUnits=(radius/box)*DESIGN_BOX
  const glass=useGlassCanvas({width,height,unit,cursorLight:true,
    step(dt,reduced){
      if(reduced){press.current={x:held?1:0,v:0};return false}
      return stepSpring(press.current,held?1:0,18,.9,dt)
    },
    draw(bg,fg,tokens){
      const finish=palette?checkboxCapFinish(palette,on,tint):null
      const lens=pressedLens(press.current.x,dimensions.rest,dimensions.held,finish?.frostAtRest??.08,optics)
      // A continuous pigment field feeds real refracted samples. Unlike a
      // second rounded rectangle inside the SDF, it cannot draw a double
      // contour. The shared renderer masks only this cap's backdrop to its
      // spring-driven lens, keeping the actual convex rim and outer shadow.
      const half=lens.hy*unit
      if(finish){
        const satin=bg.createLinearGradient(0,centerY-half,0,centerY+half)
        satin.addColorStop(0,finish.top)
        satin.addColorStop(.52,finish.frostCenter)
        satin.addColorStop(1,finish.bottom)
        bg.fillStyle=satin
      }else bg.fillStyle=tokens.track
      bg.fillRect(0,0,width,height)
      if(finish){
        // The old all-width vertical gradient provided the same pigment at
        // both sides of the box. A natural convex cap refracts a spatial
        // field (the genuine reference samples a two-dimensional recess).
        // These soft lobes give the cap side-to-side volume without bringing
        // back the second hard rectangle that failed the paired comparison.
        const lobes=checkboxCapFieldGeometry(lens.hx*unit,lens.hy*unit)
        const tones=[finish.glow,finish.shade] as const
        bg.save()
        bg.globalAlpha=on ? .72 : .82
        for(const [index,lobe] of lobes.entries()){
          const x=centerX+lobe.x,y=centerY+lobe.y,tone=tones[index]!
          const spot=bg.createRadialGradient(x,y,0,x,y,lobe.radius)
          spot.addColorStop(0,tone)
          spot.addColorStop(.48,tone+'55')
          spot.addColorStop(1,tone+'00')
          bg.fillStyle=spot
          bg.fillRect(0,0,width,height)
        }
        bg.restore()
      }
      if(palette&&on){
        fg.strokeStyle=palette.ink;fg.lineWidth=3*markScale;fg.lineCap='round';fg.lineJoin='round';fg.beginPath()
        if(mixed){fg.moveTo(centerX-6*markScale,centerY);fg.lineTo(centerX+6*markScale,centerY)}
        else{fg.moveTo(centerX-7*markScale,centerY);fg.lineTo(centerX-2*markScale,centerY+5*markScale);fg.lineTo(centerX+7*markScale,centerY-5*markScale)}
        fg.stroke()
      }
      return {...lens,enclosedBackdrop:true,x:centerX/unit,y:centerY/unit,radius:radiusInDesignUnits*(lens.hy/(DESIGN_BOX/2)),stretchX:1,stretchY:1,shiftX:0,
        ...(finish?{frostCenter:finish.frostCenter,frostEdge:finish.frostEdge,frostShoulder:finish.frostShoulder*(1-.12*saturate(press.current.x)),opaqueFrostShoulder:finish.opaqueShoulder}:{}),
        // The checked pigment is an enclosed glass cap, not a hole exposing
        // page colour. Use that exact base only for transparent refracted
        // samples inside the lens, never the surrounding output/shadow.
        ...(finish?.sampleSurface?{sampleSurface:finish.sampleSurface}:{}),
      }
    },
  },key)
  useLayoutEffect(()=>{
    const owner=glass.canvasRef.current?.closest<HTMLElement>('.kp-checkbox')
    if(!owner)return
    return observeCheckboxPalette(owner,next=>
      setPalette(old=>JSON.stringify(old)===JSON.stringify(next)?old:next))
    // Resolve immediately before paint on comparison owner changes; the
    // observer also handles subsequent actual attribute/theme changes.
  },[glass.canvasRef,comparisonStudy])
  useLayoutEffect(()=>{
    const face=glass.canvasRef.current?.closest<HTMLElement>('.ds-checkbox-box')
    face?.toggleAttribute('data-glass-ready',!!palette&&glass.ready&&!glass.failed)
    return()=>face?.removeAttribute('data-glass-ready')
  },[palette,glass.ready,glass.failed,glass.canvasRef])
  return <canvas className="kp-checkbox-optical-cap" ref={glass.canvasRef} aria-hidden="true" data-glass-ready={!!palette&&glass.ready&&!glass.failed?'true':undefined}/>
}
