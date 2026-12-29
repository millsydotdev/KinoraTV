// Receipt-only assertions for the actual Notification Center captured touch.
// No DOM event construction or product mutation belongs here.
import assert from 'node:assert/strict'

export function assertNoticeCapturedBoundary(events,points){
  assert.ok(Array.isArray(events)&&events.length>0)
  assert.equal(points.settled,true,'Actual drawer and physical scrim geometry must settle before input')
  assert.ok(Number.isFinite(points.x)&&Number.isFinite(points.y)&&Number.isFinite(points.innerY))
  assert.ok(points.boundarySpan===points.innerY-points.y&&points.boundarySpan>0&&points.boundarySpan<=12,
    'Boundary crossing must remain inside the existing product tap slop')
  const exact=e=>e?.trusted===true&&e.pointerType==='touch'&&Number.isSafeInteger(e.pointerId)&&e.pointerId>=0&&Number.isFinite(e.observedAt)&&
    e.targetBackdrop===true&&e.ownerCurrent===true&&e.target?.backdrop===true&&e.target?.drawer===false&&
    e.target?.inDrawer===false&&e.pathStartsAtTarget===true&&e.pathIncludesBackdrop===true&&e.pathIncludesDrawer===false&&
    e.targetPath?.[0]?.backdrop===true
  const captured=e=>exact(e)&&e.capture?.backdrop===true&&e.capture?.drawer===false&&e.capture?.target===true&&
    Array.isArray(e.capture.pathOwners)&&e.capture.pathOwners.length===1&&e.capture.pathOwners[0]?.backdrop===true
  const down=events.findIndex(e=>e.type==='pointerdown'&&exact(e)&&e.primary===true&&e.button===0&&e.hitBackdrop===true&&e.hitDrawer===false)
  assert.ok(down>=0,'Missing actual trusted native pointerdown on the exact physical scrim')
  const id=events[down].pointerId
  const find=(type,after,predicate)=>events.findIndex((e,i)=>i>after&&e.type===type&&e.pointerId===id&&predicate(e))
  const got=find('gotpointercapture',down,captured)
  assert.ok(got>down,'Missing actual implicit capture owned by the physical scrim')
  const move=find('pointermove',got,e=>captured(e)&&e.hitBackdrop===false&&e.hitDrawer===true)
  assert.ok(move>got,'Missing actual captured move into the real drawer')
  const up=find('pointerup',move,e=>captured(e)&&e.primary===true&&e.button===0&&e.hitBackdrop===false&&e.hitDrawer===true)
  assert.ok(up>move,'Missing same captured native release inside the real drawer')
  const click=find('click',up,e=>exact(e)&&e.button===0&&e.detail>0)
  assert.ok(click>up,'Missing subsequent same trusted native click targeted at the captured physical scrim')
  assert.equal(events.filter(e=>e.type==='pointerdown').length,1,'Exactly one press, including untrusted or foreign presses, in boundary witness')
  const start=events[down],release=events[up]
  const within=e=>[start.x,start.y,e.x,e.y].every(Number.isFinite)&&Math.hypot(e.x-start.x,e.y-start.y)<=12
  assert.ok(Math.abs(start.x-points.x)<=1&&Math.abs(start.y-points.y)<=1&&
    Math.abs(release.x-points.x)<=1&&Math.abs(release.y-points.innerY)<=1,
    'Actual input coordinates must correspond to the measured physical boundary')
  // An earlier out-of-slop move or intervening event cannot be hidden by
  // a later valid-looking release and click. The production gesture retires
  // on foreign events, another press, or capture loss before pointerup.
  let lostAfterUp=false,previousAt=start.observedAt
  for(let i=down+1;i<=click;i++){
    const e=events[i]
    assert.ok(e?.pointerId===id&&exact(e),'Every interposed native event must belong to the exact same trusted pointer and scrim owner')
    assert.ok(e.observedAt>=previousAt,'Native event observation clock moved backwards')
    previousAt=e.observedAt
    if(e.type==='gotpointercapture'){
      assert.ok(i===got&&i<up&&captured(e),'Unexpected or reacquired capture invalidates the original press')
    }else if(e.type==='pointermove'){
      assert.ok(i>got&&within(e),'Actual movement must remain inside 12px from the original press')
      if(i<up)assert.ok(captured(e),'Every move through release must retain exact physical scrim capture')
    }else if(e.type==='pointerup'){
      assert.ok(i===up&&captured(e)&&within(e),'Exactly one same-owner captured release inside the original slop')
    }else if(e.type==='lostpointercapture'){
      // Implicit release after pointerup is normal; any earlier loss or
      // subsequent reacquisition means a different gesture occurrence.
      assert.ok(i>up&&!lostAfterUp&&e.capture?.backdrop===false&&e.capture?.target===false&&
        Array.isArray(e.capture?.pathOwners)&&e.capture.pathOwners.length===0,
      'Capture loss before release, repeated loss, or a still-captured owner invalidates the witness')
      lostAfterUp=true
    }else if(e.type==='click'){
      // This hosted Chromium witness records its native captured click at the
      // original touch-down point. Physical release location is proven only
      // by the separately captured pointerup hit-test above.
      assert.ok(i===click&&within(e)&&Math.abs(e.x-start.x)<=1&&Math.abs(e.y-start.y)<=1,
        'Trusted native click must remain associated with the observed touch-down point inside tap slop')
      assert.ok(e.hitBackdrop===true&&e.hitDrawer===false,
        'Captured click must physically hit the original backdrop point')
    }else{
      assert.fail('Intervening press, cancel, or unknown native event invalidates the witness')
    }
  }
  const releaseToClickMs=events[click].observedAt-release.observedAt
  // Match the existing production release limit; a delayed click would be
  // rejected for age alone and would not isolate physical inside-hit refusal.
  assert.ok(releaseToClickMs>=0&&releaseToClickMs<=750,'Native click must remain inside the existing 750ms release lifetime')
  return {pointerId:id,down,got,move,up,click,releaseToClickMs}
}

// The browser must still report the actual target, capture and hit regions.
export function noticeBoundaryY(top,touch){
  assert.ok(Number.isFinite(top),'Drawer top must be measurable')
  if(!touch)return {y:Math.floor(top)-2,innerY:Math.ceil(top)+3}
  const innerY=Math.ceil(top)+1
  return {y:innerY-12,innerY}
}
