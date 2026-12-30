export type TabPointerSlot = { center:number; width:number; disabled?:boolean }
export type TabPointerFrame = {
  index:number
  lensInlineStart:number
  lensWidth:number
  lensHeight:number
  barX:number
  barY:number
  scaleX:number
  scaleY:number
}

const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value))

/** Convert viewport X to the tab strip's logical inline coordinate, including RTL. */
export function tabBarLogicalX(clientX:number,left:number,right:number,rtl:boolean){
  return rtl?right-clientX:clientX-left
}

function pull(start:number,now:number,length:number){
  const way=now-start
  const inside=Math.abs(clamp(now,0,length)-clamp(start,0,length))
  const outside=Math.max(0,Math.abs(way)-inside)
  return Math.sign(way)*Math.min(32,inside*.25+outside)
}

function chooseSlot(x:number,slots:readonly TabPointerSlot[]){
  const enabled=slots.map((slot,index)=>({slot,index})).filter(entry=>!entry.slot.disabled)
  if(!enabled.length)return -1
  const hit=enabled.find(({slot})=>x>=slot.center-slot.width/2&&x<slot.center+slot.width/2)
  return hit?.index??enabled.reduce((best,entry)=>Math.abs(entry.slot.center-x)<Math.abs(slots[best]!.center-x)?entry.index:best,enabled[0]!.index)
}

/** First-party pointer lens geometry: 16px lifted capsule, 32px bounded pull, quarter-weight travel inside the track. */
export function tabBarPointerFrame({width,height,slots,startX,startY,startCenter,x,y,rtl=false}: {
  width:number;height:number;slots:readonly TabPointerSlot[];startX:number;startY:number;startCenter:number;x:number;y:number;rtl?:boolean
}):TabPointerFrame|null{
  const index=chooseSlot(x,slots)
  if(index<0)return null
  const slot=slots[index]!
  const lensWidth=slot.width+8+16
  const barPullX=pull(startX,x,width),barPullY=pull(startY,y,height)
  const lensCenter=clamp(startCenter+(x-startX)-barPullX,lensWidth/2,Math.max(lensWidth/2,width-lensWidth/2))
  const long=Math.max(width,height),short=Math.min(width,height)
  const sizeWeight=clamp((short-44)/116,0,1)
  const pressScale=1+(16-12*sizeWeight)/Math.max(1,long)
  const horizontalStrain=Math.min(.08,Math.abs(barPullX)/Math.max(1,width)*.25)
  const verticalStrain=Math.min(.08,Math.abs(barPullY)/Math.max(1,height)*.25)
  return {
    index,
    lensInlineStart:lensCenter-lensWidth/2,
    lensWidth,
    lensHeight:height+8,
    barX:rtl?-barPullX:barPullX,
    barY:barPullY,
    scaleX:pressScale+horizontalStrain-verticalStrain*.35,
    scaleY:pressScale+verticalStrain-horizontalStrain*.35,
  }
}
