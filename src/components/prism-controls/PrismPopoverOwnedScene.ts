import { useLayoutEffect, useRef, useState } from 'react'
import type { PrismOpticalScene, PrismOwnedFrameSample } from './PrismOpticalSurface'
import type { OpticalBounds } from './prismOpticalSurfaceMath'

const MAX_SCENE_AXIS=2048
const MAX_SCENE_PIXELS=2_097_152
const MAX_CSS_AXIS=8192
const MAX_SAMPLE_PIXELS=393_216
const boundsOf=(element:HTMLElement):OpticalBounds=>{
  const {left,top,width,height}=element.getBoundingClientRect()
  return {left,top,width,height}
}
const sameBounds=(a:OpticalBounds,b:OpticalBounds)=>a.left===b.left&&a.top===b.top&&a.width===b.width&&a.height===b.height
const validBounds=(b:OpticalBounds)=>[b.left,b.top,b.width,b.height,b.left+b.width,b.top+b.height].every(Number.isFinite)&&
  b.width>=4&&b.height>=4&&b.width<=MAX_CSS_AXIS&&b.height<=MAX_CSS_AXIS
const ancestry=(source:HTMLElement)=>{const nodes:Node[]=[];for(let n:Node|null=source;n;n=n.parentNode)nodes.push(n);return nodes}
const sameChain=(a:readonly Node[],b:readonly Node[])=>a.length===b.length&&a.every((node,index)=>node===b[index])
const contextOkay=(context:CanvasRenderingContext2D)=>{
  try{return typeof context.isContextLost!=='function'||!context.isContextLost()}catch{return false}
}

type PixelWitness={x:number;y:number;rgba:readonly number[]}
type FrameWitness={base:PixelWitness;grid:PixelWitness;width:number;height:number;bytes:Uint8ClampedArray}
export type OwnedComparisonSceneConfig={
  ownerAttribute:string
  darkBackground:string;lightBackground:string
  darkGrid:string;lightGrid:string
  gridStep:number
  pattern?:'uniform'|'select-cells'
  columns?:number;rows?:number;verticalOffset?:number
}
const POPOVER_OWNED_SCENE:OwnedComparisonSceneConfig={ownerAttribute:'data-popover-parity-study',
  darkBackground:'#25282e',lightBackground:'#e7e9ed',darkGrid:'#343941',lightGrid:'#c5c9d0',gridStep:36}
/** Pinned glass-select-basic stage: bg-stage with its 13×7, 40px faded grid. */
export const SELECT_OWNED_SCENE:OwnedComparisonSceneConfig={ownerAttribute:'data-select-parity-study',
  darkBackground:'#121315',lightBackground:'#ececee',darkGrid:'#2a2b2c',lightGrid:'#d4d4d6',gridStep:40,
  // Keep the reference grid at the h-96 demo's original 14px-below-center
  // position while the owned source canvas extends far enough to include the
  // open menu's full reflection/filter support. The +4px stage extension adds
  // 2px on each side; offset -24 keeps every grid stroke at its prior position.
  pattern:'select-cells',columns:13,rows:7,verticalOffset:-24}
const hexRgb=(hex:string):[number,number,number]=>[1,3,5].map(index=>parseInt(hex.slice(index,index+2),16)) as [number,number,number]

/** Only the actual owned comparison canvas is painted; no arbitrary DOM,
 * screenshots, network assets or synthetic substitute for missing pixels. */
function paintBackdrop(context:CanvasRenderingContext2D,bounds:OpticalBounds,width:number,height:number,light:boolean,config:OwnedComparisonSceneConfig):FrameWitness|null{
  if(!contextOkay(context))return null
  context.setTransform(1,0,0,1,0,0)
  context.clearRect(0,0,width,height)
  const cleared=context.getImageData(0,0,width,height)
  if(cleared.width!==width||cleared.height!==height||cleared.data.length!==width*height*4||!contextOkay(context))return null
  for(let at=3;at<cleared.data.length;at+=4)if(cleared.data[at]!==0)return null

  const background=light?config.lightBackground:config.darkBackground
  const gridColor=light?config.lightGrid:config.darkGrid
  const base=hexRgb(background),grid=hexRgb(gridColor)
  context.setTransform(width/bounds.width,0,0,height/bounds.height,0,0)
  context.globalAlpha=1;context.globalCompositeOperation='source-over'
  context.fillStyle=background;context.fillRect(0,0,bounds.width,bounds.height)
  context.strokeStyle=gridColor;context.lineWidth=1
  if(config.pattern==='select-cells'){
    const columns=config.columns??13,rows=config.rows??7,step=config.gridStep
    const startX=(bounds.width-columns*step)/2,startY=(bounds.height-rows*step)/2+(config.verticalOffset??0)
    for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
      const distance=Math.hypot((column-(columns-1)/2)/(columns/2),(row-(rows-1)/2)/(rows/2))
      const fade=Math.min(1,Math.max(0,(1-distance)/.45))
      if(fade<=0)continue
      const x=startX+column*step,y=startY+row*step
      context.globalAlpha=fade;context.beginPath();context.moveTo(x+.5,y+.5);context.lineTo(x+step,y+.5)
      context.moveTo(x+.5,y+.5);context.lineTo(x+.5,y+step);context.stroke()
    }
    context.globalAlpha=1
  }else{
    context.beginPath()
    for(let x=.5;x<bounds.width;x+=config.gridStep){context.moveTo(x,0);context.lineTo(x,bounds.height)}
    for(let y=.5;y<bounds.height;y+=config.gridStep){context.moveTo(0,y);context.lineTo(bounds.width,y)}
    context.stroke()
  }
  if(!contextOkay(context))return null
  const frame=context.getImageData(0,0,width,height)
  if(frame.width!==width||frame.height!==height||frame.data.length!==width*height*4||!contextOkay(context))return null
  let basePoint:PixelWitness|undefined,gridPoint:PixelWitness|undefined
  const sx=width/bounds.width,sy=height/bounds.height
  const nearGrid=(x:number,y:number)=>{
    const dx=(x+.5)/sx-.5,dy=(y+.5)/sy-.5
    if(config.pattern==='select-cells'){
      const columns=config.columns??13,rows=config.rows??7,step=config.gridStep
      const startX=(bounds.width-columns*step)/2,startY=(bounds.height-rows*step)/2+(config.verticalOffset??0)
      const onX=Math.abs((dx-startX)-step*Math.round((dx-startX)/step))<=.5+.5/sx+.01
      const onY=Math.abs((dy-startY)-step*Math.round((dy-startY)/step))<=.5+.5/sy+.01
      return onX||onY
    }
    return Math.abs(dx-config.gridStep*Math.round(dx/config.gridStep))<=.5+.5/sx+.01||
      Math.abs(dy-config.gridStep*Math.round(dy/config.gridStep))<=.5+.5/sy+.01
  }
  for(let at=0;at<frame.data.length;at+=4){
    if(frame.data[at+3]!==255)return null
    let difference=0
    // The authored source consists exclusively of the opaque base and
    // anti-aliased strokes of the second color. Allow one rounding unit.
    for(let channel=0;channel<3;channel++){
      const actual=frame.data[at+channel]!,low=Math.min(base[channel]!,grid[channel]!),high=Math.max(base[channel]!,grid[channel]!)
      if(actual<low-1||actual>high+1)return null
      difference=Math.max(difference,Math.abs(actual-base[channel]!))
    }
    if((!basePoint&&difference===0)||(!gridPoint&&difference>=2)){
      const index=at/4
      const x=index%width,y=Math.floor(index/width)
      const onGrid=nearGrid(x,y)
      const point={x,y,rgba:Array.from(frame.data.subarray(at,at+4))}
      if(difference===0&&!onGrid)basePoint=point
      else if(difference>=2&&onGrid)gridPoint=point
    }
  }
  // Private copy: the browser's actual complete readback is the exact
  // publication. It is never exposed through the scene object.
  return basePoint&&gridPoint?{base:basePoint,grid:gridPoint,width,height,bytes:new Uint8ClampedArray(frame.data)}:null
}
function witnessed(context:CanvasRenderingContext2D,frame:FrameWitness){
  if(!contextOkay(context))return false
  for(const point of [frame.base,frame.grid]){
    const pixels=context.getImageData(point.x,point.y,1,1)
    if(pixels.width!==1||pixels.height!==1||pixels.data.length!==4||!point.rgba.every((value,index)=>pixels.data[index]===value))return false
  }
  return contextOkay(context)
}
function exactFrame(context:CanvasRenderingContext2D,frame:FrameWitness,checkContext=true){
  if(checkContext&&!contextOkay(context))return false
  const actual=context.getImageData(0,0,frame.width,frame.height)
  if(actual.width!==frame.width||actual.height!==frame.height||actual.data.length!==frame.bytes.length)return false
  for(let i=0;i<frame.bytes.length;i++)if(actual.data[i]!==frame.bytes[i])return false
  // The full native readback and byte equality must be the final witness.
  // Do not call a potentially reentrant context method after it.
  return true
}
function validSample(frame:FrameWitness,request:PrismOwnedFrameSample){
  const {sourceRect:r,rasterWidth:w,rasterHeight:h}=request
  return [r.left,r.top,r.width,r.height,r.left+r.width,r.top+r.height].every(Number.isFinite)&&
    r.left>=0&&r.top>=0&&r.width>0&&r.height>0&&r.left+r.width<=frame.width&&r.top+r.height<=frame.height&&
    Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&w<=MAX_SCENE_AXIS&&h<=MAX_SCENE_AXIS&&w*h<=MAX_SAMPLE_PIXELS
}
/** Private snapshot canvas is never returned or registered as a DOM source.
 * The owner is its sole writer: copy the complete witnessed frame exactly
 * once, verify actual snapshot bytes, then sample only from that publication. */
function privateFrameReader(doc:Document,frame:FrameWitness,failed:()=>void){
  let snapshot:HTMLCanvasElement|null=null,target:HTMLCanvasElement|null=null
  let snapshotContext:CanvasRenderingContext2D|null=null,targetContext:CanvasRenderingContext2D|null=null
  let disposed=false
  const lost=()=>failed()
  const dispose=()=>{
    disposed=true
    for(const canvas of [snapshot,target])canvas?.removeEventListener('contextlost',lost)
    snapshot=null;target=null;snapshotContext=null;targetContext=null
    frame.bytes=new Uint8ClampedArray(0)
  }
  const readSample=(request:PrismOwnedFrameSample):ImageData|null=>{
    if(disposed||!validSample(frame,request))return null
    try{
      if(!snapshot){
        snapshot=doc.createElement('canvas');snapshot.width=frame.width;snapshot.height=frame.height
        snapshot.addEventListener('contextlost',lost)
        snapshotContext=snapshot.getContext('2d',{willReadFrequently:true})
        if(!snapshotContext||!contextOkay(snapshotContext)){failed();return null}
        const copy=snapshotContext.createImageData(frame.width,frame.height)
        if(copy.data.length!==frame.bytes.length){failed();return null}
        copy.data.set(frame.bytes);snapshotContext.putImageData(copy,0,0)
        if(!exactFrame(snapshotContext,frame)){failed();return null}
        target=doc.createElement('canvas')
        target.addEventListener('contextlost',lost)
        targetContext=target.getContext('2d',{willReadFrequently:true})
      }
      if(!snapshot||!snapshotContext||!target||!targetContext||disposed||!contextOkay(snapshotContext)||!contextOkay(targetContext)){
        failed();return null
      }
      const {sourceRect:r,rasterWidth:w,rasterHeight:h}=request
      if(target.width!==w)target.width=w
      if(target.height!==h)target.height=h
      if(!contextOkay(targetContext)){failed();return null}
      targetContext.clearRect(0,0,w,h)
      const cleared=targetContext.getImageData(0,0,w,h)
      if(cleared.width!==w||cleared.height!==h||cleared.data.length!==w*h*4||!contextOkay(targetContext)){failed();return null}
      for(let i=3;i<cleared.data.length;i+=4)if(cleared.data[i]!==0){failed();return null}
      targetContext.drawImage(snapshot,r.left,r.top,r.width,r.height,0,0,w,h)
      const result=targetContext.getImageData(0,0,w,h)
      if(result.width!==w||result.height!==h||result.data.length!==w*h*4||!contextOkay(targetContext)||!contextOkay(snapshotContext)){
        failed();return null
      }
      for(let i=3;i<result.data.length;i+=4)if(result.data[i]!==255){failed();return null}
      return disposed?null:result
    }catch{failed();return null}
  }
  return {readSample,dispose}
}
function relevant(records:MutationRecord[],before:readonly Node[],after:readonly Node[]){
  if(!sameChain(before,after))return true
  const owned=new Set([...before,...after])
  return records.some(record=>record.type==='attributes'?owned.has(record.target):
    [...Array.from(record.removedNodes),...Array.from(record.addedNodes)].some(node=>owned.has(node)))
}
function visibleAncestry(source:HTMLCanvasElement){
  for(let element:HTMLElement|null=source;element;element=element.parentElement){
    const css=getComputedStyle(element)
    if(element.hidden||element.inert||css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse'||
      css.contentVisibility==='hidden'||(css.opacity!==''&&Number(css.opacity)!==1)||(css.filter&&css.filter!=='none'))return false
  }
  return true
}

/** Explicit, revocable local painter for the actual development specimen.
 * The source canvas is a direct child of its exact mounted comparison owner.
 * It publishes only a verified frame and retires even a same-snapshot ABA
 * before a renderer may sample it. */
export function useOwnedPopoverScene(light:boolean,config:OwnedComparisonSceneConfig=POPOVER_OWNED_SCENE){
  const owner=useRef<HTMLElement>(null),canvas=useRef<HTMLCanvasElement>(null)
  const lostSource=useRef<HTMLCanvasElement|null>(null),revision=useRef(0)
  const [scene,setScene]=useState<PrismOpticalScene|null>(null)
  useLayoutEffect(()=>{
    const source=canvas.current,host=owner.current
    if(!source||!host||typeof MutationObserver!=='function'||typeof ResizeObserver!=='function'){setScene(null);return}
    const doc=host.ownerDocument,view=doc.defaultView
    if(!view){setScene(null);return}
    let live=true,pending=0,active:AbortController|null=null,chain=ancestry(source),disposeFrame=()=>{}
    const getBounds=()=>boundsOf(source)
    const registered=()=>live&&canvas.current===source&&owner.current===host&&source.ownerDocument===doc&&
      source.isConnected&&host.isConnected&&source.parentElement===host&&doc.documentElement.contains(host)&&
      host.hasAttribute(config.ownerAttribute)&&doc.visibilityState!=='hidden'&&visibleAncestry(source)
    const retire=()=>{active?.abort();active=null;disposeFrame();disposeFrame=()=>{};if(live)setScene(null)}
    const healthy=(context:CanvasRenderingContext2D)=>{
      if(contextOkay(context))return true
      // A real isContextLost() observation is sticky even if its event has
      // not yet been delivered. Only restoration can renew this source.
      lostSource.current=source
      return false
    }
    const schedule=()=>{
      retire()
      if(live&&!pending&&lostSource.current!==source&&doc.visibilityState!=='hidden')pending=view.requestAnimationFrame(draw)
    }
    const draw=()=>{
      pending=0
      if(!live||lostSource.current===source)return
      retire()
      observer.takeRecords()
      chain=ancestry(source)
      if(!registered())return
      const bounds=getBounds()
      if(!validBounds(bounds)||!sameBounds(bounds,boundsOf(host)))return
      const scale=Math.min(2,view.devicePixelRatio||1,MAX_SCENE_AXIS/Math.max(bounds.width,bounds.height),Math.sqrt(MAX_SCENE_PIXELS/bounds.width/bounds.height))
      const width=Math.floor(bounds.width*scale),height=Math.floor(bounds.height*scale)
      if(!Number.isFinite(scale)||scale<=0||width<4||height<4||width>MAX_SCENE_AXIS||height>MAX_SCENE_AXIS||width*height>MAX_SCENE_PIXELS)return
      try{
        const context=source.getContext('2d',{willReadFrequently:true})
        if(!context||!healthy(context))return
        source.width=width;source.height=height
        // These are the only authorized backing writes by this synchronous
        // owner. Do not accidentally consume an unrelated source/owner
        // removal or style mutation before the publication.
        const ownWrites=observer.takeRecords()
        const other=ownWrites.filter(record=>!(record.type==='attributes'&&record.target===source&&
          (record.attributeName==='width'||record.attributeName==='height')))
        if(relevant(other,chain,ancestry(source)))return
        const frame=paintBackdrop(context,bounds,width,height,light,config)
        if(!healthy(context)||!frame||lostSource.current===source||!registered()||source.width!==width||source.height!==height||
          !sameBounds(getBounds(),bounds)||!sameBounds(boundsOf(host),bounds)||relevant(observer.takeRecords(),chain,ancestry(source)))return
        const controller=new AbortController(),exactChain=chain
        const isCurrentFast=()=>{
          if(!live||active!==controller||controller.signal.aborted)return false
          try{
            if(relevant(observer.takeRecords(),exactChain,ancestry(source))||lostSource.current===source||
              !registered()||source.width!==width||source.height!==height||
              !sameBounds(getBounds(),bounds)||!sameBounds(boundsOf(host),bounds)||!healthy(context)||!witnessed(context,frame)){
              healthy(context);schedule();return false
            }
            if(active!==controller||controller.signal.aborted||!healthy(context)||!registered()||
              source.width!==width||source.height!==height||!sameBounds(getBounds(),bounds)||!sameBounds(boundsOf(host),bounds)||
              relevant(observer.takeRecords(),exactChain,ancestry(source))){
              schedule();return false
            }
            return true
          }catch{healthy(context);schedule();return false}
        }
        // The public permission is full exact source-byte equality, not a
        // pair of witness samples. Renderer uses it once at presentation,
        // with only fast owner/geometry checks in the synchronous interior.
        const isCurrent=()=>{
          if(!isCurrentFast())return false
          try{
            if(!exactFrame(context,frame,false)){healthy(context);schedule();return false}
            // No fast/readback/geometry callbacks after the complete strict
            // equality; only already-observed local lease state is relevant.
            return live&&active===controller&&!controller.signal.aborted&&lostSource.current!==source
          }catch{healthy(context);schedule();return false}
        }
        const privateReader=privateFrameReader(doc,frame,()=>{if(active===controller)retire()})
        disposeFrame=privateReader.dispose
        active=controller
        setScene({source,bounds,getBounds,revision:++revision.current,signal:controller.signal,isCurrent,
          ownedFrame:{isCurrent:isCurrentFast,readSample:request=>{
            if(!isCurrentFast())return null
            const sample=privateReader.readSample(request)
            return sample&&isCurrentFast()?sample:null
          }}})

      }catch{
        // Lost/tainted/incomplete readback never publishes a scene.
        retire()
      }
    }
    const observer=new MutationObserver(records=>{if(relevant(records,chain,ancestry(source)))schedule()})
    observer.observe(doc,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','width','height','hidden','inert','aria-hidden','data-theme','data-parity-theme','data-popover-parity-study']})
    const sizeObserver=new ResizeObserver(schedule)
    sizeObserver.observe(source);sizeObserver.observe(host)
    const onLost=()=>{lostSource.current=source;retire();if(pending)view.cancelAnimationFrame(pending);pending=0}
    const onRestored=()=>{if(lostSource.current===source)lostSource.current=null;schedule()}
    // Canvas2D contextlost is not WebGL: do not preventDefault and suppress
    // browser restoration. The same context cannot publish until restored.
    source.addEventListener('contextlost',onLost);source.addEventListener('contextrestored',onRestored)
    view.addEventListener('resize',schedule);view.addEventListener('scroll',schedule,true)
    const vv=view.visualViewport
    vv?.addEventListener('resize',schedule);vv?.addEventListener('scroll',schedule)
    doc.addEventListener('visibilitychange',schedule)
    schedule()
    return()=>{
      live=false;active?.abort();active=null;disposeFrame();disposeFrame=()=>{}
      if(pending)view.cancelAnimationFrame(pending)
      observer.disconnect();sizeObserver.disconnect()
      source.removeEventListener('contextlost',onLost);source.removeEventListener('contextrestored',onRestored)
      view.removeEventListener('resize',schedule);view.removeEventListener('scroll',schedule,true)
      vv?.removeEventListener('resize',schedule);vv?.removeEventListener('scroll',schedule)
      doc.removeEventListener('visibilitychange',schedule)
    }
  },[light,config])
  return {owner,canvas,scene}
}
