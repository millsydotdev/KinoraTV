import { contrast, safeHex } from '../lib/theme'
import { pressedLens, saturate, sliderOptics } from './vendor/liquid-glass-slider/physics'
import { scaleOptics } from './vendor/liquid-glass-slider/draw'

const UNIT = 12/32
const INPUT_BLOCK = 44
const REST = {w:132,h:68}
const LENS = {w:245,h:120}
const MARGIN = 10
const SHADOW_GUTTER = 5
const EDGE_GUTTER = 2

type RolePalette = {surface:string;track:string;accent:string;text:string;thumb:string}
export type SliderOpticalPalette = {track:string;accent:string;frostCenter:string;frostEdge:string;shoulderPx:number}

function mix(a:string,b:string,amount:number):string {
  const t=saturate(amount)
  return '#'+[1,3,5].map(i=>{
    const from=Number.parseInt(a.slice(i,i+2),16)
    const to=Number.parseInt(b.slice(i,i+2),16)
    return Math.round(from+(to-from)*t).toString(16).padStart(2,'0')
  }).join('')
}

/** Resolve the actual Appearance roles, never an upstream fixed palette.
 * Keep progress as the chosen accent; use the brighter neutral role for the
 * satin face, with a bounded contribution from the slider-specific role. */
export function resolveSliderOpticalPalette(input:RolePalette):SliderOpticalPalette|null {
  const surface=safeHex(input.surface),track=safeHex(input.track),accent=safeHex(input.accent)
  const text=safeHex(input.text),thumb=safeHex(input.thumb)
  if(!surface||!track||!accent||!text||!thumb)return null
  const [light,dark]=[surface,text].sort((a,b)=>contrast(b,'#000000')-contrast(a,'#000000')) as [string,string]
  // The inactive rail must remain distinguishable on the declared material.
  // Find the smallest blend toward the actual foreground role that reaches 3:1.
  let rail=track
  for(let step=1;contrast(rail,surface)<3&&step<=64;step++)rail=mix(track,text,step/64)
  if(contrast(rail,surface)<3)return null
  const frostCenter=mix(light,thumb,.06)
  const needsBoundary=[rail,accent,surface].some(role=>contrast(frostCenter,role)<3.4)
  // A thin SDF edge, not a second unchanging outline. On dark rails the
  // pale face itself is the silhouette; there is no unnecessary dark ring.
  const frostEdge=needsBoundary?mix(dark,frostCenter,.10):mix(frostCenter,dark,.12)
  return {track:rail,accent,frostCenter,frostEdge,shoulderPx:needsBoundary ? .65 : 0}
}

/** Only the decorative lens is changed; the 44px native range is untouched.
 * Reserve room for a real shadow instead of letting the held lens touch the
 * canvas boundary. Keep endpoint ownership and RTL positions native-aligned. */
export function resolveSliderOpticalLens({width,fraction,rtl,press,frostAmount,frostBlur,shoulderPx}:{
  width:number;fraction:number;rtl:boolean;press:number;frostAmount:number;frostBlur:number;shoulderPx:number
}) {
  const lengthPx=Math.max(width,1),length=lengthPx/UNIT
  const physicalFraction=rtl?1-saturate(fraction):saturate(fraction)
  const margin=Math.min(MARGIN,lengthPx/2)
  const centerPx=margin+physicalFraction*Math.max(0,lengthPx-margin*2)
  const edgeRoom=Math.max(0,Math.min(centerPx,lengthPx-centerPx)-Math.min(EDGE_GUTTER,lengthPx/4))
  const optics={...sliderOptics,frostBlur,shadowOpacity:.29,shadowSoftness:15,shadowOffset:8,
    innerShading:.12,topReflection:.26,rimIntensity:.62,dispersion:.09}
  const unbounded=pressedLens(press,REST,LENS,frostAmount,optics)
  const scale=Math.max(.001,Math.min(1,edgeRoom/Math.max(unbounded.hx*UNIT,.001),
    (INPUT_BLOCK/2-SHADOW_GUTTER)/Math.max(unbounded.hy*UNIT,.001)))
  const lens=pressedLens(press,{w:REST.w*scale,h:REST.h*scale},{w:LENS.w*scale,h:LENS.h*scale},
    frostAmount,scaleOptics(optics,scale))
  const p=saturate(press)
  const lead=(rtl?1:-1)*12*p
  const inset=Math.min(EDGE_GUTTER,lengthPx/4)/UNIT
  const x=Math.max(lens.hx+inset,Math.min(length-lens.hx-inset,centerPx/UNIT+lead))
  return {...lens,x,y:22/UNIT,stretchX:1,stretchY:1,shiftX:0,
    // Real shadow remains gently visible at rest; clear press deepens it.
    shadowOpacity:.11+.17*p,
    frostShoulder:Math.min(shoulderPx/UNIT,lens.hy*.13)}
}
