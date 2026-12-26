import { useLayoutEffect,useRef,useState } from 'react'
import { useGlassCanvas } from '../vendor/liquid-glass-slider/useGlassCanvas'
import { roundRect,scaleOptics } from '../vendor/liquid-glass-slider/draw'
import { pressedLens,sliderOptics,stepSpring,type Spring } from '../vendor/liquid-glass-slider/physics'
import { safeHex } from '../../lib/theme'

const DESIGN_BOX=100, CAP=1.2, REST_BEND=.55, SWELL=1.18
const size=48, center=size/2, box=22, unit=box/DESIGN_BOX, radius=box*.3
const markScale=box/26
type Palette={well:string;fill:string;ink:string;edge:string|null}
function paletteFor(owner:HTMLElement):Palette|null{
  const css=getComputedStyle(owner)
  const read=(name:string)=>safeHex(css.getPropertyValue(name).trim())
  const well=read('--surface-input'),fill=read('--role-primary-action'),ink=read('--role-primary-action-ink')
  return well&&fill&&ink?{well,fill,ink,edge:read('--text-secondary')}:null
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
  const optics={...scaled,rimIntensity:scaled.rimIntensity*.62,dispersion:scaled.dispersion*.67,causticStrength:scaled.causticStrength*.56,restRefraction:scaled.refraction*REST_BEND,cornerRadius:radiusInDesignUnits*CAP*SWELL,frostBlur:Math.min(blur/unit,8)}
  const glass=useGlassCanvas({width:size,height:size,unit,cursorLight:true,
    step(dt,reduced){
      if(reduced){press.current={x:held?1:0,v:0};return false}
      return stepSpring(press.current,held?1:0,18,.9,dt)
    },
    draw(bg,fg,tokens){
      const on=checked||mixed
      const fill=palette?(on?palette.fill:palette.well):tokens.track
      roundRect(bg,center-box/2,center-box/2,box,box,radius)
      bg.fillStyle=fill;bg.fill()
      // A token-controlled fill stays identifiable; only the cap edge bends it.
      // Real contrast is independently sampled after the shader has rendered.
      if(palette&&!on&&palette.edge){
        fg.save();fg.globalAlpha=.72;fg.strokeStyle=palette.edge;fg.lineWidth=1
        roundRect(fg,center-box/2+.5,center-box/2+.5,box-1,box-1,Math.max(0,radius-.5))
        fg.stroke();fg.restore()
      }
      if(palette&&on){
        fg.strokeStyle=palette.ink;fg.lineWidth=2.8*markScale;fg.lineCap='round';fg.lineJoin='round';fg.beginPath()
        if(mixed){fg.moveTo(center-6*markScale,center);fg.lineTo(center+6*markScale,center)}
        else{fg.moveTo(center-7*markScale,center);fg.lineTo(center-2*markScale,center+5*markScale);fg.lineTo(center+7*markScale,center-5*markScale)}
        fg.stroke()
      }
      const lens=pressedLens(press.current.x,{w:DESIGN_BOX*CAP,h:DESIGN_BOX*CAP},{w:DESIGN_BOX*CAP*SWELL,h:DESIGN_BOX*CAP*SWELL},Math.max(.05,Math.min(.18,tint*.16)),optics)
      return {...lens,x:center/unit,y:center/unit,radius:radiusInDesignUnits*(lens.hy/(DESIGN_BOX/2)),stretchX:1,stretchY:1,shiftX:0}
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
