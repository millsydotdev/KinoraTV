// Unit vectors for the receipt validator only. These are not browser
// receipts, trusted events, or evidence of product dismissal behavior.
import assert from 'node:assert/strict'
import test from 'node:test'
import { assertNoticeCapturedBoundary, noticeBoundaryY } from './overlay-204-notice-gesture.mjs'

const points={x:195,y:155,innerY:166,boundarySpan:11,settled:true}
const scrim={backdrop:true,drawer:false,inDrawer:false}
const captured={backdrop:true,drawer:false,target:true,pathOwners:[scrim]}
const event=(type,y,inside=false,capture=captured)=>({
  type,trusted:true,pointerType:'touch',pointerId:10,targetBackdrop:true,button:0,primary:true,observedAt:100,
  hitBackdrop:!inside,hitDrawer:inside,x:195,y,detail:type==='click'?1:0,
  ownerCurrent:true,target:{...scrim},targetPath:[{...scrim}],pathStartsAtTarget:true,
  pathIncludesBackdrop:true,pathIncludesDrawer:false,capture:structuredClone(capture),
})
const releasedCapture={backdrop:false,drawer:false,target:false,pathOwners:[]}
const sample=()=>[
  event('pointerdown',155),event('gotpointercapture',155),event('pointermove',166,true),
  event('pointerup',166,true),event('click',155,false,releasedCapture),
]
test('receipt guard requires ordered exact native owner, capture and within-slop geometry',()=>{
  assert.deepEqual(assertNoticeCapturedBoundary(sample(),points),{pointerId:10,down:0,got:1,move:2,up:3,click:4,releaseToClickMs:0})
})
test('receipt guard allows normal exact implicit capture loss after release',()=>{
  const e=sample()
  e.splice(4,0,event('lostpointercapture',166,true,releasedCapture))
  assert.deepEqual(assertNoticeCapturedBoundary(e,points),{pointerId:10,down:0,got:1,move:2,up:3,click:5,releaseToClickMs:0})
})
for(const [name,mutate] of [
  ['wrong actual native target despite physical hit',e=>{e[0].targetBackdrop=false;e[0].target.backdrop=false}],
  ['missing composed physical owner',e=>{e[0].pathIncludesBackdrop=false}],
  ['replaced actual owner',e=>{e[3].ownerCurrent=false}],
  ['missing implicit capture event',e=>{e.splice(1,1)}],
  ['capture observed on foreign element',e=>{e[1].capture.pathOwners=[{backdrop:false,drawer:true}]}],
  ['multiple alleged capture owners',e=>{e[2].capture.pathOwners.push({backdrop:false,drawer:true})}],
  ['real release not captured by physical scrim',e=>{e[3].capture.backdrop=false}],
  ['foreign release identity',e=>{e[3].pointerId=11}],
  ['foreign click identity',e=>{e[4].pointerId=11}],
  ['wrong event ordering',e=>{[e[2],e[3]]=[e[3],e[2]]}],
  ['capture to wrong hit region',e=>{e[3].hitDrawer=false;e[3].hitBackdrop=true}],
  ['cancelled pointer association',e=>{e.splice(4,0,event('pointercancel',166,true))}],
  ['wrong physical movement',e=>{e[3].y=168}],
  ['trusted click detached from observed touch-down point',e=>{e[4].y=166}],
  ['untrusted native click',e=>{e[4].trusted=false}],
  ['earlier out-of-slop move then returned inside',e=>{e.splice(2,0,event('pointermove',180,true))}],
  ['post-release out-of-slop move',e=>{e.splice(4,0,event('pointermove',180,true,releasedCapture))}],
  ['earlier in-slop move loses capture then returned',e=>{e.splice(2,0,event('pointermove',160,false,releasedCapture))}],
  ['earlier move retargeted to a different native owner',e=>{const moved=event('pointermove',160);moved.targetBackdrop=false;e.splice(2,0,moved)}],
  ['earlier untrusted move',e=>{const moved=event('pointermove',160);moved.trusted=false;e.splice(2,0,moved)}],
  ['foreign interposed move',e=>{const moved=event('pointermove',160);moved.pointerId=11;e.splice(2,0,moved)}],
  ['capture loss followed by reacquisition before release',e=>{e.splice(2,0,event('lostpointercapture',155,false,releasedCapture),event('gotpointercapture',155))}],
  ['capture loss immediately before up without reacquisition witness',e=>{e.splice(3,0,event('lostpointercapture',166,true,releasedCapture))}],
  ['capture reacquisition after valid release',e=>{e.splice(4,0,event('gotpointercapture',166,true))}],
  ['foreign untrusted additional press',e=>{const press=event('pointerdown',160);press.pointerId=11;press.trusted=false;e.splice(2,0,press)}],
  ['foreign synthetic intervening click',e=>{const click=event('click',160,false,releasedCapture);click.pointerId=11;click.trusted=false;e.splice(4,0,click)}],
  ['extra same-pointer release',e=>{e.splice(4,0,event('pointerup',166,true))}],
  ['foreign pointer cancellation',e=>{const cancel=event('pointercancel',160);cancel.pointerId=11;e.splice(2,0,cancel)}],
  ['click exceeds original movement slop',e=>{e[4].y=168}],
  ['native click leaves the captured physical scrim owner',e=>{e[4].targetBackdrop=false;e[4].target.backdrop=false;e[4].targetPath[0].backdrop=false;e[4].pathIncludesBackdrop=false}],
  ['press is not a primary native pointer',e=>{e[0].primary=false}],
  ['release is not a primary native pointer',e=>{e[3].primary=false}],
  ['nonprimary press button',e=>{e[0].button=1}],
  ['nonprimary release button',e=>{e[3].button=1}],
  ['nonprimary click button',e=>{e[4].button=1}],
  ['expired release to click association',e=>{e[4].observedAt=851}],
  ['nonmonotonic event time',e=>{e[2].observedAt=99}],
  ['foreign capture loss after release',e=>{const lost=event('lostpointercapture',166,true,releasedCapture);lost.pointerId=11;e.splice(4,0,lost)}],
  ['duplicate capture loss after release',e=>{e.splice(4,0,event('lostpointercapture',166,true,releasedCapture),event('lostpointercapture',166,true,releasedCapture))}],
])test('receipt guard rejects '+name,()=>{const e=sample();mutate(e);assert.throws(()=>assertNoticeCapturedBoundary(e,points))})
test('receipt guard rejects a boundary outside the product 12px slop',()=>{
  assert.throws(()=>assertNoticeCapturedBoundary(sample(),{...points,innerY:169,boundarySpan:14}))
})

test('touch boundary uses the full unchanged slop with interior clearance',()=>{
  for(const top of [163.609375,164,164.01,70.5]){
    const {y,innerY}=noticeBoundaryY(top,true)
    assert.equal(innerY-y,12)
    assert.ok(y<top&&innerY>top)
  }
  assert.deepEqual(noticeBoundaryY(163.609375,false),{y:161,innerY:167})
  assert.throws(()=>noticeBoundaryY(NaN,true))
})
