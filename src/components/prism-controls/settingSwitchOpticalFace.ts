// First-party switch face policy. The neutral resting knob is a real
// optical frost uniform, never a CSS overlay on the renderer.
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
  const softEdge=mix(center,darkRim,.14)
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
    // transitions this frost continuously to zero at a fully clear lens.
    frostAtRest:.94+.05*clamp(tint),
  }
}
