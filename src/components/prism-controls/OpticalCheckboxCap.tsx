import { useLayoutEffect,useRef,useState } from 'react'
import { useGlassCanvas } from '../vendor/liquid-glass-slider/useGlassCanvas'
import { scaleOptics } from '../vendor/liquid-glass-slider/draw'
import { pressedLens,sliderOptics,stepSpring,saturate,type Spring } from '../vendor/liquid-glass-slider/physics'
import { contrast,safeHex } from '../../lib/theme'

const DESIGN_BOX=100, CAP=1.2, REST_BEND=.55, SWELL=1.18
const width=48, height=56, centerX=width/2, centerY=height/2, box=22, unit=box/DESIGN_BOX, radius=box*.3
/** The face stays 22 CSS pixels; the optical press lifts vertically like a
 * curved cap rather than spreading sideways into its associated label. */
export const checkboxCapDimensions={rest:{w:DESIGN_BOX*CAP,h:DESIGN_BOX*CAP},held:{w:DESIGN_BOX*CAP*1.075,h:DESIGN_BOX*CAP*SWELL}}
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
export function checkboxCapFinish(palette:Palette,on:boolean,tint:number){
  if(on)return {frostAtRest:Math.max(.04,Math.min(.13,tint*.11)),frostCenter:palette.fill,frostEdge:palette.fill,frostShoulder:0,
    sampleSurface:palette.fill,top:pigmentTone(palette,palette.ink,.16),bottom:pigmentTone(palette,palette.well,.26),opaqueShoulder:false}
  // The neutral face remains translucent and curved. An independent opaque
  // SDF shoulder carries the off-state silhouette on every axis, including
  // when frost fades during a held press. The old subpixel frost-only band
  // failed all twelve actual opaque radial contrast strips in both themes.
  const bright=saturate((surfaceLuminance(palette.surface)-.35)/.45)
  const neutral=mixTone(palette.surface,palette.well,.30)
  const boundary=checkboxBoundaryInk(palette.edge,palette.surface)
  return {frostAtRest:.39+.09*saturate(tint)+.1*bright,frostCenter:mixTone(neutral,palette.edge,.035),
    frostEdge:boundary,frostShoulder:(2.15+.15*bright)/unit,opaqueShoulder:true,
    top:mixTone(neutral,palette.edge,.23-.08*bright),bottom:mixTone(neutral,palette.edge,.015)}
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

/** Actual existing shared WebGL optical engine, a first-party square cap over
 * the real resolved role fill. Mark is a crisp foreground stroke, not sampled
 * from a hidden CSS fake. Never conceal the native face before a current frame. */
export function OpticalCheckboxCap({checked,mixed,held,tint,blur}:{checked:boolean;mixed:boolean;held:boolean;tint:number;blur:number}){
  const [palette,setPalette]=useState<Palette|null>(null)
  const press=useRef<Spring>({x:held?1:0,v:0})
  const key=JSON.stringify([palette,checked,mixed,held,tint,blur])
  const scale=(DESIGN_BOX*CAP*SWELL)/120
  const scaled=scaleOptics(sliderOptics,scale)
  const radiusInDesignUnits=(radius/box)*DESIGN_BOX
  const on=checked||mixed
  const optics={...scaled,rimIntensity:scaled.rimIntensity*(on ? .81 : .93),dispersion:scaled.dispersion*.67,causticStrength:scaled.causticStrength*(on ? .62 : .74),
    restRefraction:scaled.refraction*REST_BEND,cornerRadius:radiusInDesignUnits*CAP*SWELL,frostBlur:Math.min(blur/unit,8),
    innerShading:scaled.innerShading*(on ? 1.06 : 1.08),topReflection:scaled.topReflection*(on ? 1.12 : 1.03),
    shadowOpacity:scaled.shadowOpacity*(on ? .76 : .72)}
  const glass=useGlassCanvas({width,height,unit,cursorLight:true,
    step(dt,reduced){
      if(reduced){press.current={x:held?1:0,v:0};return false}
      return stepSpring(press.current,held?1:0,18,.9,dt)
    },
    draw(bg,fg,tokens){
      const finish=palette?checkboxCapFinish(palette,on,tint):null
      const lens=pressedLens(press.current.x,checkboxCapDimensions.rest,checkboxCapDimensions.held,finish?.frostAtRest??.08,optics)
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
      if(palette&&on){
        fg.strokeStyle=palette.ink;fg.lineWidth=2.8*markScale;fg.lineCap='round';fg.lineJoin='round';fg.beginPath()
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
    const refresh=()=>{
      const next=paletteFor(owner)
      setPalette(old=>JSON.stringify(old)===JSON.stringify(next)?old:next)
    }
    const observer=new MutationObserver(refresh)
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','data-theme','dir']})
    observer.observe(owner,{attributes:true,attributeFilter:['class','style','dir']})
    refresh();window.addEventListener('resize',refresh)
    return()=>{observer.disconnect();window.removeEventListener('resize',refresh)}
  },[glass.canvasRef])
  useLayoutEffect(()=>{
    const face=glass.canvasRef.current?.closest<HTMLElement>('.ds-checkbox-box')
    face?.toggleAttribute('data-glass-ready',!!palette&&glass.ready&&!glass.failed)
    return()=>face?.removeAttribute('data-glass-ready')
  },[palette,glass.ready,glass.failed,glass.canvasRef])
  return <canvas className="kp-checkbox-optical-cap" ref={glass.canvasRef} aria-hidden="true" data-glass-ready={!!palette&&glass.ready&&!glass.failed?'true':undefined}/>
}
