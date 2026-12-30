import { describe,expect,it } from 'vitest'
import { tabBarLogicalX,tabBarPointerFrame } from './prismTabBarPointerMotion'

describe('first-party tab bar pointer lens motion',()=>{
  it('measures physical pointer coordinates from logical inline start in LTR and RTL',()=>{
    expect(tabBarLogicalX(80,20,320,false)).toBe(60)
    expect(tabBarLogicalX(80,20,320,true)).toBe(240)
  })

  it('tracks the nearest enabled tab, lifts the capsule, and swells the bar on press',()=>{
    const frame=tabBarPointerFrame({width:360,height:62,slots:[
      {center:51,width:86},{center:137,width:86},{center:223,width:86},{center:309,width:86,disabled:true},
    ],startX:137,startY:31,startCenter:137,x:137,y:31})!
    expect(frame.index).toBe(1)
    expect(frame.lensWidth).toBe(110)
    expect(frame.lensHeight).toBe(70)
    expect(frame.lensInlineStart).toBe(82)
    expect(frame.scaleX).toBeGreaterThan(1)
    expect(frame.scaleY).toBeGreaterThan(1)
  })

  it('stretches after the pointer leaves either end and mirrors physical pull in RTL',()=>{
    const slots=[{center:50,width:84},{center:140,width:84},{center:230,width:84}]
    const ltr=tabBarPointerFrame({width:280,height:62,slots,startX:140,startY:31,startCenter:140,x:360,y:31})!
    const rtl=tabBarPointerFrame({width:280,height:62,slots,startX:140,startY:31,startCenter:140,x:360,y:31,rtl:true})!
    expect(ltr.index).toBe(2)
    expect(ltr.barX).toBe(32)
    expect(rtl.barX).toBe(-32)
    expect(ltr.scaleX).toBeGreaterThan(ltr.scaleY)
    expect(rtl.lensInlineStart).toBe(ltr.lensInlineStart)
  })

  it('skips disabled items while choosing a tab from a dragged pointer',()=>{
    const frame=tabBarPointerFrame({width:360,height:62,slots:[
      {center:45,width:80},{center:135,width:80,disabled:true},{center:225,width:80},{center:315,width:80},
    ],startX:45,startY:31,startCenter:45,x:135,y:31})!
    expect(frame.index).toBe(0)
  })
})
