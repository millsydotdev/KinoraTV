// First-party switch face policy. The neutral resting knob is a real
// optical frost uniform, never a CSS overlay on the renderer.
import { roundRect } from '../vendor/liquid-glass-slider/draw'
import { pressedLens, sliderOptics, type GlassOptics } from '../vendor/liquid-glass-slider/physics'

type Rgb = [number, number, number]
const LIGHT:Rgb=[247,249,252]
const DARK:Rgb=[24,31,42]
const clamp=(value:number)=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):0
function rgb(value:string):Rgb|null {
  const match=/^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(value.trim())
  if(!match?.[1])return null
  const hex=match[1].length===3?[...match[1]].map(char=>char+char).join(''):match[1]
  return [Number.parseInt(hex.slice(0,2),16),Number.parseInt(hex.slice(2,4),16),Number.parseInt(hex.slice(4,6),16)]
}
const hex=([r,g,b]:Rgb)=>'#'+[r,g,b].map(value=>Math.round(value).toString(16).padStart(2,'0')).join('')
const mix=(a:Rgb,b:Rgb,amount:number):Rgb=>[a[0]+(b[0]-a[0])*amount,a[1]+(b[1]-a[1])*amount,a[2]+(b[2]-a[2])*amount]
function luminance([r,g,b]:Rgb):number {
  const linear=(value:number)=>{const channel=value/255;return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4}
  return .2126*linear(r)+.7152*linear(g)+.0722*linear(b)
}
const contrast=(a:Rgb,b:Rgb)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
export function resolveSettingSwitchFace({track,accent,text,surface,position,tint}: {
  track:string;accent:string;text:string;surface:string;position:number;tint:number
}) {
  const inactive=rgb(track),active=rgb(accent)
  const palette=[rgb(text),rgb(surface)].filter((value):value is Rgb=>value!==null)
  const ordered=[...palette].sort((a,b)=>luminance(b)-luminance(a))
  const light=ordered[0]
  const dark=ordered.at(-1)
  // Use the look's own pale neutral where suitable, gently blend if the
  // requested typography/surface tones do not supply a bright frost.
  const center=light&&luminance(light)>=.82?mix(LIGHT,light,.72):LIGHT
  const darkRim=dark&&luminance(dark)<=.045?mix(DARK,dark,.72):DARK
  const base=inactive&&active?mix(inactive,active,clamp(position)):null
  // A bright accent can have insufficient contrast with even a white knob.
  // Keep the readable pale face and use a contrasting bevel shoulder in the
  // actual optical shader. On dark tracks keep the pearl shoulder light.
  const softEdge=mix(center,darkRim,.20)
  // Blend the shoulder as the actual fill moves; no hard polarity jump
  // during a keyboard selection or drag. The face itself still contrasts
  // strongly through the intermediate range.
  const darkAmount=base?clamp((4.5-contrast(center,base))/(4.5-3.2)):1
  const shoulder=darkAmount*darkAmount*(3-2*darkAmount)
  const edge=mix(softEdge,darkRim,shoulder)
  // The original depth falloff puts almost all the contrasting colour into
  // a subpixel bevel on a 28px rail. Give a bright actual track an explicitly
  // bounded 3.6 CSS-pixel frosted shoulder with a soft 1.2px inner taper.
  // No added rim when the pale face already has ample track contrast.
  return {
    center:hex(center),edge:hex(edge), shoulderPx:3.6*shoulder,
    // A material tint is not permission to make the switch thumb disappear.
    // Preserve a bounded tint response at rest; the existing press morph still
    // transitions this frost continuously toward a genuinely refracting lens.
    frostAtRest:.97+.025*clamp(tint),
    // A full hold must retain enough current-role pigment to remain legible
    // against the refracted rail. Its center and edge still sample the actual
    // shared optics, not a second painted cap.
    frostAtHold:.18+.10*shoulder+.04*clamp(tint),
  }
}

// Preserve the shared analytic refraction and genuine cursor light. Add a
// narrow continuous SDF shading gradient at rest (the legacy near-opaque
// frost otherwise flattens the convex top), taper it into the existing
// refracting geometry on press and retain the current-role pigment.
export function resolveSettingSwitchLens(press:number,rest:{w:number;h:number},held:{w:number;h:number},
  face:ReturnType<typeof resolveSettingSwitchFace>,optics:GlassOptics) {
  const lens=pressedLens(press,rest,held,face.frostAtRest,optics)
  const p=clamp(press)
  const transition=p*p*(3-2*p)
  const atRest=1-transition
  return {...lens,frost:lens.frost+face.frostAtHold*transition,
    inner:lens.inner+.022*atRest+.035*transition,
    topRefl:lens.topRefl+.08*atRest+.06*transition,
    // Keep the actual refracting face open while giving its curved boundary
    // more directional Fresnel/caustic definition and a soft lower contact
    // shadow. These are the existing physical shader uniforms, not a CSS
    // duplicate face or a second outline; rest and native geometry are intact.
    rim:lens.rim+.13*transition,
    caustic:lens.caustic+.045*transition,
    shadowOpacity:lens.shadowOpacity+.018*atRest+.020*transition,
    shadowSoftness:lens.shadowSoftness+5*transition,
    shadowOffset:lens.shadowOffset+3*transition,
  }
}

// The hero slider's large, low shadow and coloured rim are oversized for a
// 28px switch. Tune the same physical lens in switch units, without touching
// shared rendering or the user's requested blur.
export function resolveSettingSwitchOptics(blur:number,unit:number):GlassOptics {
  return {
    ...sliderOptics, frostBlur:blur/Math.max(unit,.001),
    refraction:30, bevelWidth:48, dispersion:.045, magnification:.045,
    rimIntensity:.38, topReflection:.44, innerShading:.13,
    shadowOpacity:.068, shadowSoftness:24, shadowOffset:10,
  }
}

// This light travels across the full rail thickness rather than painting
// another hairline at the edge. Keep it on the sampled background so the
// actual pressed lens refracts it, and attenuate it under a clear lens.
export function drawSettingSwitchRailSheen(ctx:CanvasRenderingContext2D,{x,y,width,height,text,surface,press}: {
  x:number;y:number;width:number;height:number;text:string;surface:string;press:number
}) {
  const palette=[rgb(text),rgb(surface)].filter((value):value is Rgb=>value!==null).sort((a,b)=>luminance(b)-luminance(a))
  const light=palette[0]??LIGHT
  const shade=palette.at(-1)??DARK
  const strength=1-.45*clamp(press)
  const color=(channels:Rgb,alpha:number)=>`rgba(${channels.join(', ')}, ${alpha*strength})`
  const sheen=ctx.createLinearGradient(x,y,x,y+height)
  sheen.addColorStop(0,color(light,.15))
  // Leave a genuine zero-alpha band across the middle of the actual
  // role fill. Its resolved theme colour remains an exact witness.
  sheen.addColorStop(.42,color(light,0))
  sheen.addColorStop(.62,color(shade,0))
  sheen.addColorStop(1,color(shade,.12))
  ctx.save()
  roundRect(ctx,x,y,width,height,height/2)
  ctx.fillStyle=sheen
  ctx.fill()
  ctx.restore()
}
