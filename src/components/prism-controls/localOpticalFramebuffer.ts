/** Entire bounded local framebuffer receipt, not selected sample pixels.
 * ImageData has straight-alpha sRGB bytes; Canvas2D can store premultiplied
 * 8-bit channels and round again when read back. Compare only mathematically
 * reachable decoded RGB values under floor/ceil quantization; coverage/alpha
 * must remain exact. At alpha 255 this admits only the original RGB byte. */
function pixelMatches(expected:Uint8ClampedArray,actual:Uint8ClampedArray,ei:number,ai:number){
  const alpha=expected[ei+3]
  if(alpha===undefined||actual[ai+3]!==alpha)return false
  for(let c=0;c<3;c++){
    const value=expected[ei+c],got=actual[ai+c]
    if(value===undefined||got===undefined)return false
    if(alpha===0){if(got!==0)return false;continue}
    if(alpha===255){if(got!==value)return false;continue}
    const premult=value*alpha/255
    const lo=Math.floor(Math.floor(premult)*255/alpha)
    const hi=Math.min(255,Math.ceil(Math.ceil(premult)*255/alpha))
    if(got<lo||got>hi)return false
  }
  return true
}
const alignedWords=(pixels:Uint8ClampedArray)=>pixels.byteOffset%4===0&&pixels.byteLength%4===0
  ?new Uint32Array(pixels.buffer,pixels.byteOffset,pixels.byteLength/4):null
/** All four declared bytes must actually have cleared. A word pass is just
 * the same byte check grouped four at a time; no sampled shortcuts. */
export function localOpticalAllClear(pixels:Uint8ClampedArray,expectedLength:number){
  if(pixels.length!==expectedLength||expectedLength<=0)return false
  const words=alignedWords(pixels),values=words??pixels
  for(let i=0;i<values.length;i++)if(values[i]!==0)return false
  return true
}
export function localOpticalPixelsMatch(expected:Uint8ClampedArray,actual:Uint8ClampedArray){
  if(expected.length!==actual.length||expected.length===0||expected.length%4!==0)return false
  // Unchanged opaque pixels and the large transparent exterior can be
  // compared four bytes at a time. Only genuinely quantized edge pixels
  // pay for the premultiplied-channel interval; never skip a mismatch.
  const e=alignedWords(expected),a=alignedWords(actual)
  if(e&&a){
    for(let i=0;i<e.length;i++){
      const index=i*4
      if(e[i]===a[i]&&(e[i]===0||expected[index+3]!==0))continue
      if(!pixelMatches(expected,actual,index,index))return false
    }
  }else for(let i=0;i<expected.length;i+=4)if(!pixelMatches(expected,actual,i,i))return false
  return true
}
/** The caller has already proved a cleared backing and actual fresh source
 * raster. Preserve expected bytes before invoking the native write: a faulty
 * boundary can mutate its ImageData argument as well as drop actual pixels.
 * One full readback checks every declared pixel; the two exact local witnesses
 * additionally recheck the current presented cap and changed sample. */
export function presentLocalOpticalFrame(ctx:CanvasRenderingContext2D,image:ImageData,witness:number,centerX:number,centerY:number,maxPixels:number){
  const W=ctx.canvas.width,H=ctx.canvas.height
  if(!Number.isInteger(W)||!Number.isInteger(H)||W<=0||H<=0||W*H>maxPixels||image.width!==W||image.height!==H||
    !Number.isInteger(witness)||witness%4!==0||witness<0||witness>=W*H*4||!Number.isInteger(centerX)||!Number.isInteger(centerY)||
    centerX<0||centerX>=W||centerY<0||centerY>=H||ctx.isContextLost?.())return false
  const expected=new Uint8ClampedArray(image.data),center=(centerY*W+centerX)*4
  if(expected.length!==W*H*4||!(expected[witness+3]!>64)||!(expected[center+3]!>0))return false
  ctx.putImageData(image,0,0)
  if(ctx.isContextLost?.()||ctx.canvas.width!==W||ctx.canvas.height!==H)return false
  const frame=ctx.getImageData(0,0,W,H),actual=frame.data
  if(frame.width!==W||frame.height!==H||!localOpticalPixelsMatch(expected,actual))return false
  const wi=witness/4,changed=ctx.getImageData(wi%W,Math.floor(wi/W),1,1).data
  const cap=ctx.getImageData(centerX,centerY,1,1).data
  return !ctx.isContextLost?.()&&ctx.canvas.width===W&&ctx.canvas.height===H&&changed.length===4&&cap.length===4&&
    pixelMatches(expected,changed,witness,0)&&pixelMatches(expected,cap,center,0)
}
