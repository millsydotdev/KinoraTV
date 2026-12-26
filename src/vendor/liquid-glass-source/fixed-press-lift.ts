/** Kinora fixed-host press extension; pure geometry, no event or DOM authority.
 * The pinned GlassLayer spring supplies pressure. Preserve its bounded maximum
 * while the native hit target, layout and flash share remain unchanged. */
export function boundedFixedPressLift(value:number,swell:boolean):number{
  return !swell&&Number.isFinite(value)?Math.max(0,Math.min(.06,value)):0
}
/** Bounded opt-in transmission, using the same actual lens spring, never a new event owner. */
export function fixedPressTransmission(value:number,pressure:number):number{
  const amount=Number.isFinite(value)?Math.max(0,Math.min(.45,value)):0
  const p=Number.isFinite(pressure)?Math.max(0,Math.min(1,pressure)):0
  return 1-amount*p
}
export function fixedOpticalPressScale(lift:number,pressure:number,maxScale:number):number{
  const p=Number.isFinite(pressure)?Math.max(0,Math.min(1,pressure)):0
  const cap=Number.isFinite(maxScale)?Math.max(1,maxScale):1
  return Math.min(cap,1+boundedFixedPressLift(lift,false)*p)
}
