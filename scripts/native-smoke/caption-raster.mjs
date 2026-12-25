// Exact authored 091 rolling test-card raster witness. This checks visible
// default-white glyphs/edges and safe inset, not arbitrary user colors, OCR,
// device output, or a DOM/CSS declaration. Pair with the same active native cue
// identity/time receipt and manual visual inspection. No screenshot replacement.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const linear=byte=>{const c=byte/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4}
const luminance=(r,g,b)=>.2126*linear(r)+.7152*linear(g)+.0722*linear(b)
export function measureCaptionRaster(rgb,width,height){
  if(rgb.length!==width*height*3||width<320||height<180)throw Error('Invalid screenshot dimensions')
  // Only for the authored test card: its central lower band contains saturated
  // colors, whereas its bright counter and white outer stripe are outside this ROI.
  const x0=Math.floor(width*.24),x1=Math.ceil(width*.76),y0=Math.floor(height*.68),y1=Math.ceil(height*.985)
  const white=(x,y)=>{const i=(y*width+x)*3;return Math.min(rgb[i],rgb[i+1],rgb[i+2])>=225}
  let count=0,left=width,right=0,top=height,bottom=0,boundary=0,contrastEdges=0
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    if(!white(x,y))continue
    count++;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)
    if(white(x-1,y)&&white(x+1,y)&&white(x,y-1)&&white(x,y+1))continue
    boundary++
    const i=(y*width+x)*3,foreground=luminance(rgb[i],rgb[i+1],rgb[i+2])
    let contrasting=false
    for(let dy=-3;dy<=3&&!contrasting;dy++)for(let dx=-3;dx<=3&&!contrasting;dx++){
      if(!dx&&!dy)continue
      const j=((y+dy)*width+x+dx)*3,back=luminance(rgb[j],rgb[j+1],rgb[j+2])
      // A clearly contrasting dark glyph edge is evidence, not a sampled
      // average from unrelated saturated background patches.
      if(back<=.12&&(foreground+.05)/(back+.05)>=4.5)contrasting=true
    }
    if(contrasting)contrastEdges++
  }
  const extent=count?{left,right,top,bottom,width:right-left+1,height:bottom-top+1,bottomInset:height-bottom-1}:null
  const edgeFraction=boundary?contrastEdges/boundary:0
  const pass=Boolean(extent&&count>=Math.max(80,width*height*.00008)&&extent.width>=width*.12&&extent.width<width*.53&&extent.height>=height*.008&&extent.height<=height*.12&&extent.bottomInset>=height*.035&&edgeFraction>=.55)
  return {pass,width,height,whitePixels:count,boundaryPixels:boundary,contrastingEdgePixels:contrastEdges,edgeFraction,extent}
}
export function readCaptionRaster(path){
  const metadata=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','json',path],{encoding:'utf8'}))
  const {width,height}=metadata.streams[0]
  const rgb=execFileSync('ffmpeg',['-v','error','-i',path,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],{maxBuffer:32*1024*1024})
  return measureCaptionRaster(rgb,width,height)
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const result=readCaptionRaster(process.argv[2])
  console.log(JSON.stringify(result))
  if(!result.pass)process.exitCode=1
}
