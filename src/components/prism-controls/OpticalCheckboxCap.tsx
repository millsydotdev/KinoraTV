import { useLayoutEffect,useRef,useState } from 'react'
import { useGlassCanvas } from '../vendor/liquid-glass-slider/useGlassCanvas'
import { roundRect,scaleOptics } from '../vendor/liquid-glass-slider/draw'
import { pressedLens,sliderOptics,stepSpring,saturate,type Spring } from '../vendor/liquid-glass-slider/physics'
import { contrast,safeHex } from '../../lib/theme'

const DESIGN_BOX=100, CAP=1.2, REST_BEND=.55, SWELL=1.18
const size=48, center=size/2, box=22, unit=box/DESIGN_BOX, radius=box*.3
const markScale=box/26
type Palette={well:string;fill:string;ink:string;edge:string}
function mixTone(from:string,to:string,amount:number){
  return '#'+[1,3,5].map(i=>Math.round(parseInt(from.slice(i,i+2),16)*(1-amount)+parseInt(to.slice(i,i+2),16)*amount).toString(16).padStart(2,'0')).join('')
}
/** All finish colours are derived from the actual owner's role tokens. The
 * smooth shoulder is part of the lens SDF, never a separate fixed-size ring. */
export function checkboxCapFinish(palette:Palette,on:boolean,tint:number){
  if(on)return {frostAtRest:Math.max(.05,Math.min(.18,tint*.16)),frostCenter:palette.fill,frostEdge:palette.fill,frostShoulder:0,
    top:palette.fill,bottom:palette.fill}
  return {frostAtRest:.36+.12*saturate(tint),frostCenter:mixTone(palette.well,palette.edge,.07),frostEdge:palette.edge,frostShoulder:1.15/unit,
    top:mixTone(palette.well,palette.edge,.16),bottom:mixTone(palette.well,palette.edge,.035)}
}
function paletteFor(owner:HTMLElement):Palette|null{
  const css=getComputedStyle(owner)
  const read=(name:string)=>safeHex(css.getPropertyValue(name).trim())
  const well=read('--surface-input'),fill=read('--role-primary-action'),ink=read('--role-primary-action-ink')
  const surface=read('--glass-surface')??read('--surface')
  const secondary=read('--text-secondary'),primary=read('--text-primary')
  const edge=surface&&secondary&&primary&&contrast(secondary,surface)<3&&contrast(primary,surface)>contrast(secondary,surface)?primary:secondary??primary
  return well&&fill&&ink&&edge?{well,fill,ink,edge}:null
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
  const optics={...scaled,rimIntensity:scaled.rimIntensity*(on ? .56 : .84),dispersion:scaled.dispersion*.67,causticStrength:scaled.causticStrength*.56,
    restRefraction:scaled.refraction*REST_BEND,cornerRadius:radiusInDesignUnits*CAP*SWELL,frostBlur:Math.min(blur/unit,8),
    shadowOpacity:scaled.shadowOpacity*(on?1:1.25)}
  const glass=useGlassCanvas({width:size,height:size,unit,cursorLight:true,
    step(dt,reduced){
      if(reduced){press.current={x:held?1:0,v:0};return false}
      return stepSpring(press.current,held?1:0,18,.9,dt)
    },
    draw(bg,fg,tokens){
      const finish=palette?checkboxCapFinish(palette,on,tint):null
      const lens=pressedLens(press.current.x,{w:DESIGN_BOX*CAP,h:DESIGN_BOX*CAP},{w:DESIGN_BOX*CAP*SWELL,h:DESIGN_BOX*CAP*SWELL},finish?.frostAtRest??.08,optics)
      // Give the material a single contour: the pigment layer follows the
      // actual spring-driven lens just inside its SDF boundary. The renderer
      // still refracts the backdrop and applies its genuine rim and shadow.
      const substrate=2*lens.hy*unit*.96
      roundRect(bg,center-substrate/2,center-substrate/2,substrate,substrate,substrate*.3)
      if(finish&&!on){
        const satin=bg.createLinearGradient(0,center-substrate/2,0,center+substrate/2)
        satin.addColorStop(0,finish.top)
        satin.addColorStop(.55,finish.frostCenter)
        satin.addColorStop(1,finish.bottom)
        bg.fillStyle=satin
      }else bg.fillStyle=finish?.top??tokens.track
      bg.fill()
      if(palette&&on){
        fg.strokeStyle=palette.ink;fg.lineWidth=2.8*markScale;fg.lineCap='round';fg.lineJoin='round';fg.beginPath()
        if(mixed){fg.moveTo(center-6*markScale,center);fg.lineTo(center+6*markScale,center)}
        else{fg.moveTo(center-7*markScale,center);fg.lineTo(center-2*markScale,center+5*markScale);fg.lineTo(center+7*markScale,center-5*markScale)}
        fg.stroke()
      }
      return {...lens,x:center/unit,y:center/unit,radius:radiusInDesignUnits*(lens.hy/(DESIGN_BOX/2)),stretchX:1,stretchY:1,shiftX:0,
        ...(finish?{frostCenter:finish.frostCenter,frostEdge:finish.frostEdge,frostShoulder:finish.frostShoulder}:{}),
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
