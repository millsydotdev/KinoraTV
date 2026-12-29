import {useLayoutEffect,useRef,useState} from 'react'
import type {PrismOpticalScene} from './PrismOpticalSurface'

const boundsOf=(canvas:HTMLCanvasElement)=>{
  const {left,top,width,height}=canvas.getBoundingClientRect()
  return {left,top,width,height}
}

/** The grid canvas is the actual full, visible authored Input specimen
 * backdrop. It is never a capture or reconstruction of arbitrary DOM.
 * Each exact painted occurrence has its own abortable publication. */
export function useLabInputScene(){
  const canvas=useRef<HTMLCanvasElement>(null),stage=useRef<HTMLDivElement>(null),form=useRef<HTMLFormElement>(null)
  const [scene,setScene]=useState<PrismOpticalScene|null>(null)
  useLayoutEffect(()=>{
    const source=canvas.current,host=stage.current,hero=form.current
    if(!source||!host||!hero||source.parentElement!==host||typeof ResizeObserver!=='function'||typeof MutationObserver!=='function')return
    const ctx=source.getContext('2d',{willReadFrequently:true}),grid=document.createElement('canvas'),g=grid.getContext('2d')
    if(!ctx||!g)return
    const root=host.ownerDocument.documentElement,ancestry:Node[]=[]
    for(let n:Node|null=host;n;n=n.parentNode)ancestry.push(n)
    let live=true,revision=0,lost=false,queued=0,active:AbortController|null=null
    const relevant=(records:MutationRecord[])=>records.some(r=>r.type==='attributes'?ancestry.includes(r.target)||r.target===hero:
      Array.from(r.removedNodes).some(n=>ancestry.includes(n)||n===source||n===hero))
    const currentOwner=()=>live&&source.isConnected&&host.isConnected&&hero.isConnected&&
      canvas.current===source&&stage.current===host&&form.current===hero&&source.parentElement===host&&hero.parentElement===host&&
      ancestry.every((node,i)=>i===0||ancestry[i-1]?.parentNode===node)
    const retire=()=>{
      active?.abort();active=null
      // Old publication is already retired. Drain external source writes,
      // then consume exactly our own synchronous visibility mutation.
      sourceObserver.takeRecords();source.style.visibility='hidden';sourceObserver.takeRecords()
    }
    const draw=()=>{
      queued=0;retire();observer.takeRecords()
      if(!currentOwner()||lost||document.hidden){setScene(null);return}
      const bounds=boundsOf(source),heroBounds=hero.getBoundingClientRect()
      if(![bounds.left,bounds.top,bounds.width,bounds.height,heroBounds.left,heroBounds.top,heroBounds.width].every(Number.isFinite)||
        bounds.width<1||bounds.height<1||heroBounds.width<1){setScene(null);return}
      const scale=Math.min(2,window.devicePixelRatio||1,2048/Math.max(bounds.width,bounds.height))
      const w=Math.max(1,Math.round(bounds.width*scale)),h=Math.max(1,Math.round(bounds.height*scale))
      if(w*h>2_000_000){setScene(null);return}
      try{
        if(ctx.isContextLost?.()||g.isContextLost?.()){lost=true;setScene(null);return}
        if(source.width!==w)source.width=w;if(source.height!==h)source.height=h
        const ownedSize=sourceObserver.takeRecords()
        if(ownedSize.some(r=>r.attributeName!=='width'&&r.attributeName!=='height')){refresh();return}
        if(grid.width!==w)grid.width=w;if(grid.height!==h)grid.height=h
        const sx=w/bounds.width,sy=h/bounds.height,css=getComputedStyle(host)
        ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,w,h)
        const witness=ctx.getImageData(Math.floor(w/2),Math.floor(h/2),1,1)
        if(witness.data[3]!==0){setScene(null);return}
        ctx.setTransform(sx,0,0,sy,0,0)
        ctx.fillStyle='rgba(0,0,0,0)';ctx.fillStyle=css.getPropertyValue('--surface-card').trim()
        ctx.fillRect(0,0,bounds.width,bounds.height)
        if(ctx.getImageData(Math.floor(w/2),Math.floor(h/2),1,1).data[3]!==255){setScene(null);return}
        // Preserve the original authored 40px reference grid and its quiet
        // elliptical fade, using real source pixels instead of a CSS replica.
        const width=Math.min(520,heroBounds.width+72),height=280
        const x=heroBounds.left-bounds.left+(heroBounds.width-width)/2,y=heroBounds.top-bounds.top+52-height/2
        g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='source-over';g.clearRect(0,0,w,h)
        g.setTransform(sx,0,0,sy,0,0);g.save();g.beginPath();g.rect(x,y,width,height);g.clip()
        g.strokeStyle=css.getPropertyValue('--line').trim()||'transparent';g.globalAlpha=.45;g.lineWidth=1
        g.beginPath()
        for(let px=x+.5;px<x+width;px+=40){g.moveTo(px,y);g.lineTo(px,y+height)}
        for(let py=y+.5;py<y+height;py+=40){g.moveTo(x,py);g.lineTo(x+width,py)}
        g.stroke();g.globalAlpha=1;g.globalCompositeOperation='destination-in'
        g.translate(x+width/2,y+height/2);g.scale(width/2,height/2)
        const fade=g.createRadialGradient(0,0,0,0,0,1);fade.addColorStop(0,'#000');fade.addColorStop(.74,'transparent');fade.addColorStop(1,'transparent')
        g.fillStyle=fade;g.fillRect(-1,-1,2,2);g.restore()
        ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(grid,0,0)
        if(!currentOwner()||relevant(observer.takeRecords())||sourceObserver.takeRecords().length||ctx.isContextLost?.()||ctx.getImageData(Math.floor(w/2),Math.floor(h/2),1,1).data[3]!==255){setScene(null);return}
        source.style.visibility='visible'
        const ownedVisibility=sourceObserver.takeRecords()
        if(ownedVisibility.some(r=>r.attributeName!=='style')){refresh();return}
        const painted=getComputedStyle(source)
        if(painted.display==='none'||painted.visibility!=='visible'){retire();setScene(null);return}
        const lease=new AbortController();active=lease
        setScene({source,bounds,revision:++revision,signal:lease.signal,getBounds:()=>boundsOf(source),
          isCurrent:()=>{
            if(active!==lease||lease.signal.aborted)return false
            const now=boundsOf(source),currentHero=hero.getBoundingClientRect()
            // A same-tick A→B→A topology/style mutation is an actual
            // retirement even when final geometry and tokens are identical.
            if(relevant(observer.takeRecords())||sourceObserver.takeRecords().length||
              !currentOwner()||lost||document.hidden||now.width!==bounds.width||now.height!==bounds.height||
              currentHero.width!==heroBounds.width||currentHero.left-now.left!==heroBounds.left-bounds.left||
              currentHero.top-now.top!==heroBounds.top-bounds.top){refresh();return false}
            return true
          }})
      }catch{retire();setScene(null)}
    }
    const refresh=()=>{retire();if(!queued)queued=requestAnimationFrame(draw)}
    const observer=new MutationObserver(records=>{if(relevant(records))refresh()})
    observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','dir','data-theme','data-prism-appearance-choice','hidden','inert']})
    const sourceObserver=new MutationObserver(records=>{if(records.length)refresh()})
    sourceObserver.observe(source,{attributes:true,attributeFilter:['style','class','hidden','inert','width','height']})
    const resize=new ResizeObserver(refresh);resize.observe(source);resize.observe(hero)
    const contextLost=()=>{lost=true;retire();setScene(null)}
    const contextRestored=()=>{lost=false;refresh()}
    source.addEventListener('contextlost',contextLost);source.addEventListener('contextrestored',contextRestored)
    document.addEventListener('visibilitychange',refresh);window.addEventListener('resize',refresh);refresh()
    return()=>{live=false;retire();if(queued)cancelAnimationFrame(queued);resize.disconnect();observer.disconnect();sourceObserver.disconnect()
      source.removeEventListener('contextlost',contextLost);source.removeEventListener('contextrestored',contextRestored)
      document.removeEventListener('visibilitychange',refresh);window.removeEventListener('resize',refresh)}
  },[])
  return {canvas,stage,form,scene}
}
