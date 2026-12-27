// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { createBackdropGesture, useBackdropDismiss } from './useBackdropDismiss'

it('rejects synthetic pointer and click input on the actual mounted backdrop', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const close = vi.fn()
  function Fixture({owner,enabled}:{owner:string;enabled:boolean}) {
    const {handlers}=useBackdropDismiss({onDismiss:()=>close(owner),enabled,owner})
    return <div id="overlay" {...handlers}><button id="child">Owned control</button></div>
  }
  const render=(owner:string,enabled=true)=>act(async()=>root.render(<Fixture {...{owner,enabled}}/>))
  const point=(t:Element,type:string,id=1,isPrimary=true,button=0,x=5,y=5)=>t.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,isPrimary,pointerId:id,pointerType:'touch',button,clientX:x,clientY:y}))
  const click=(t:Element,detail=1,x=5,y=5)=>t.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail,button:0,clientX:x,clientY:y}))
  try {
    await render('A')
    const overlay=host.querySelector('#overlay')!,child=host.querySelector('#child')!
    const hit = vi.spyOn(document,'elementFromPoint').mockImplementation((x)=>x===10?child:overlay)
    point(child,'pointerdown'); point(overlay,'pointerup'); click(overlay)
    point(overlay,'pointerdown'); point(child,'pointerup'); click(overlay)
    point(overlay,'pointerdown',1,false); point(overlay,'pointerup',1,false); click(overlay)
    point(overlay,'pointerdown',1,true,2); point(overlay,'pointerup',1,true,2); click(overlay)
    point(overlay,'pointerdown'); point(overlay,'pointercancel'); click(overlay)
    point(overlay,'pointerdown',1); point(overlay,'pointerup',2); click(overlay)
    click(overlay,0)
    expect(close).not.toHaveBeenCalled()
    // Implicit capture retargets both pointerup and click to the starting
    // overlay. The actual release point has crossed into its child.
    point(overlay,'pointerdown',1,true,0,5,5)
    point(overlay,'pointerup',1,true,0,10,5)
    click(overlay,1,10,5)
    expect(close).not.toHaveBeenCalled()
    // A long swipe that returns to the original point is not a tap.
    point(overlay,'pointerdown')
    point(overlay,'pointermove',1,true,0,40,5)
    point(overlay,'pointerup'); click(overlay)
    expect(close).not.toHaveBeenCalled()
    // An unavailable hit (e.g. beyond the viewport) fails closed.
    hit.mockReturnValue(null)
    point(overlay,'pointerdown'); point(overlay,'pointerup'); click(overlay)
    expect(close).not.toHaveBeenCalled()
    hit.mockImplementation((x)=>x===10?child:overlay)
    point(overlay,'pointerdown'); point(overlay,'pointerup')
    await render('B'); await render('A'); click(overlay)
    expect(close).not.toHaveBeenCalled()
    point(overlay,'pointerdown'); point(overlay,'pointerup')
    await render('A',false); click(overlay)
    expect(close).not.toHaveBeenCalled()
    await render('A')
    point(overlay,'pointerdown'); point(overlay,'pointerup'); click(overlay); click(overlay)
    expect(close).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
    await act(async()=>root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('admits only one exact native association, retaining legitimate lostcapture after release',()=>{
  const gesture=createBackdropGesture(),element={},occurrence={},click={}
  const start={element,occurrence,pointerId:7,pointerType:'touch',trusted:true,primary:true,button:0,x:5,y:5,now:100,hit:true}
  const up={...start,now:110}
  const activation={...up,now:111,primary:false}
  const released=()=>{gesture.start(start);gesture.finish(up)}
  released()
  gesture.lostCapture(up)
  expect(gesture.admitClick(activation,click)).toBe(true)
  expect(gesture.consume(activation,click)).toBe(true)
  expect(gesture.consume(activation,click)).toBe(false)
  const negatives=[
    {...activation,element:{}},{...activation,occurrence:{}},{...activation,pointerId:8},
    {...activation,pointerType:'mouse'},{...activation,trusted:false},{...activation,hit:false},
    {...activation,button:2},{...activation,x:25},{...activation,now:861},
  ]
  for(const negative of negatives){
    released()
    expect(gesture.admitClick(negative,click)).toBe(false)
    expect(gesture.admitClick(activation,click)).toBe(false)
  }
  released()
  expect(gesture.admitClick(activation,click)).toBe(true)
  expect(gesture.consume(activation,{})).toBe(false)
  gesture.start(start);gesture.lostCapture(start);gesture.finish(up)
  expect(gesture.admitClick(activation,click)).toBe(false)
  gesture.start(start);gesture.move({...start,x:40});gesture.finish(up)
  expect(gesture.admitClick(activation,click)).toBe(false)
  gesture.start({...start,trusted:false});gesture.finish(up)
  expect(gesture.admitClick(activation,click)).toBe(false)
  gesture.start(start);gesture.finish({...up,element:{}})
  expect(gesture.admitClick(activation,click)).toBe(false)
  released();gesture.reset()
  expect(gesture.admitClick(activation,click)).toBe(false)
})
