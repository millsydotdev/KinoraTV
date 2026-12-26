/** Kinora fixed-host press extension; pure geometry, no event or DOM authority.
 * The pinned GlassLayer spring supplies pressure. Preserve its bounded maximum
 * while the native hit target and layout remain unchanged. */
export function boundedFixedPressLift(value:number,swell:boolean):number{
  return !swell&&Number.isFinite(value)?Math.max(0,Math.min(.08,value)):0
}
/** Bounded opt-in transmission, using the same actual lens spring, never a new event owner. */
export function fixedPressTransmission(value:number,pressure:number):number{
  const amount=Number.isFinite(value)?Math.max(0,Math.min(.45,value)):0
  const p=Number.isFinite(pressure)?Math.max(0,Math.min(1,pressure)):0
  return 1-amount*p
}
/** Opt-in edge-only response: never change the central blur, tint, light or
 * native owner. The renderer applies these scales to its existing edge
 * refraction, inner shadow band and rim-only blur, not the whole surface. */
export interface PressShoulder {
  refraction?: number
  innerShade?: number
  rimClarity?: number
}
export function fixedPressShoulder(value:PressShoulder|undefined,pressure:number,eligible:boolean){
  const p=eligible&&Number.isFinite(pressure)?Math.max(0,Math.min(1,pressure)):0
  const fraction=(v:number|undefined,cap:number)=>typeof v==='number'&&Number.isFinite(v)?Math.max(0,Math.min(cap,v)):0
  return {
    refraction:1+fraction(value?.refraction,.4)*p,
    innerShade:1+fraction(value?.innerShade,.35)*p,
    rimBlur:1-fraction(value?.rimClarity,.3)*p,
  }
}
export function fixedOpticalPressScale(lift:number,pressure:number,maxScale:number):number{
  const p=Number.isFinite(pressure)?Math.max(0,Math.min(1,pressure)):0
  const cap=Number.isFinite(maxScale)?Math.max(1,maxScale):1
  return Math.min(cap,1+boundedFixedPressLift(lift,false)*p)
}
