// Fail-closed receipt completeness for the six actual required #204 operators.
// This verifies their recorded evidence, not a substitute for executing them.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { inflateSync } from 'node:zlib'
import { assertNoticeCapturedBoundary } from './overlay-204-notice-gesture.mjs'

const mode=process.argv[2]
assert.ok(['priority','resize','material','gesture','notice-1440','notice-390'].includes(mode))
const head=process.env.KINORA_E2E_EXPECTED_SHA
const exactTree=execFileSync('git',['rev-parse','HEAD^{tree}'],{encoding:'utf8'}).trim()
assert.match(head??'',/^[a-f0-9]{40}$/)
assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),head)
assert.equal(process.env.KINORA_204_EXACT_HOSTED,'1')
assert.equal(execFileSync('git',['status','--porcelain','--untracked-files=all'],{encoding:'utf8'}).trim(),'')
const out=process.env.KINORA_E2E_EVIDENCE_DIR
const manifestPath=process.env.KINORA_E2E_DIST_MANIFEST,digest=process.env.KINORA_E2E_DIST_MANIFEST_SHA256
assert.ok(out&&path.isAbsolute(out)&&manifestPath&&path.isAbsolute(manifestPath))
assert.match(digest??'',/^[a-f0-9]{64}$/)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const manifest=await readFile(manifestPath)
assert.equal(sha(manifest),digest)
const expected=new Map()
for(const line of manifest.toString('utf8').trimEnd().split('\n')){
  const match=/^([a-f0-9]{64})  (dist\/[^\\]+)$/.exec(line)
  assert.ok(match,'Malformed pre-browser dist SHA row')
  assert.ok(match[2].split('/').every(part=>part&&part!=='.'&&part!=='..')&&!expected.has(match[2]))
  expected.set(match[2],match[1])
}
assert.ok(expected.has('dist/index.html'))
const file=mode==='priority'?'096-context-palette-priority.json':
  mode==='resize'||mode==='material'?'096-context-submenu-resize-receipt.json':
  mode==='gesture'?'receipt.json':'notice-204-'+mode.split('-')[1]+'-receipt.json'
const bytes=await readFile(path.join(out,file)),report=JSON.parse(bytes)
assert.equal(report.head,head)
assert.equal(report.index??report.indexHash??report.distIndexSha256,expected.get('dist/index.html'))
function verifyFont(font){
  assert.ok(font&&font.loaded===true&&font.loadedFaces>0&&font.hankenWidth>0&&font.fallbackWidth>0&&
    typeof font.bodyFont==='string'&&font.bodyFont.includes('Hanken Grotesk'))
}
function verifyAssets(assets,foreign){
  assert.ok(Array.isArray(assets)&&assets.length>0)
  assert.ok(Array.isArray(foreign),'Every attempted foreign request must be accounted for')
  const seen=new Set()
  for(const asset of assets){
    assert.ok(asset&&expected.has(asset.file)&&!seen.has(asset.file))
    seen.add(asset.file)
    assert.ok(['script','stylesheet','font'].includes(asset.type))
    assert.equal(asset.sha256??asset.digest,expected.get(asset.file))
    if(asset.bytes!==undefined)assert.ok(Number.isSafeInteger(asset.bytes)&&asset.bytes>0)
  }
  assert.ok(assets.some(a=>a.type==='script')&&assets.some(a=>a.type==='stylesheet')&&
    assets.some(a=>a.type==='font'&&/hanken[-_]?grotesk/i.test(path.basename(a.file))))
  for(const entry of foreign)assert.equal(entry.action,'blocked','Required current green overlay mode must not use foreign authored-enrichment transport')
}
function verifyLedger(ledger){
  assert.ok(ledger)
  assert.equal(ledger.manifestSha256,digest)
  assert.deepEqual(ledger.failures,[])
  verifyAssets(ledger.assets,ledger.foreignAttempts)
}
function verifyAnchors(files){
  assert.equal(report.tree,exactTree)
  assert.deepEqual(Object.keys(report.anchors).sort(),[...files].sort())
  for(const f of files){
    const oid=execFileSync('git',['rev-parse',head+':'+f],{encoding:'utf8'}).trim()
    assert.match(oid,/^[a-f0-9]{40}$/)
    assert.equal(oid,execFileSync('git',['rev-parse',exactTree+':'+f],{encoding:'utf8'}).trim())
    assert.equal(report.anchors[f],oid,f+' receipt anchor mismatch')
  }
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let b=0;b<8;b++)i=(i&1)?(0xedb88320^(i>>>1)):(i>>>1)
  return i>>>0
})
function crc32(bytes){
  let crc=0xffffffff
  for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8)
  return (crc^0xffffffff)>>>0
}
async function verifyPng(filename,width,height,wantSha){
  assert.equal(path.basename(filename),filename)
  const png=await readFile(path.join(out,filename))
  assert.ok(png.length>33&&png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
  let pos=8,ihdr=null,palette=false,idatEnded=false,ended=false
  const data=[]
  while(pos<png.length){
    assert.ok(pos+12<=png.length,filename+' truncated chunk header')
    const n=png.readUInt32BE(pos),end=pos+12+n
    assert.ok(end<=png.length,filename+' truncated chunk')
    const type=png.subarray(pos+4,pos+8).toString('ascii'),body=png.subarray(pos+8,end-4)
    assert.match(type,/^[A-Za-z]{4}$/)
    assert.equal(crc32(png.subarray(pos+4,end-4)),png.readUInt32BE(end-4),filename+' '+type+' CRC')
    if(!ihdr)assert.equal(type,'IHDR')
    if(type==='IHDR'){
      assert.ok(!ihdr&&n===13)
      ihdr=body
      assert.equal(body.readUInt32BE(0),width,filename+' has wrong painted width')
      assert.equal(body.readUInt32BE(4),height,filename+' has wrong painted height')
      assert.equal(body[10],0);assert.equal(body[11],0);assert.ok(body[12]===0||body[12]===1)
      const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]}
      assert.ok(depths[body[9]]?.includes(body[8]),filename+' invalid colour/depth')
    }else if(type==='PLTE'){
      assert.ok(!palette&&data.length===0&&n>0&&n%3===0&&n<=768)
      assert.ok(![0,4].includes(ihdr[9]))
      if(ihdr[9]===3)assert.ok(n/3<=2**ihdr[8])
      palette=true
    }else if(type==='IDAT'){
      assert.ok(!idatEnded&& (ihdr[9]!==3||palette))
      data.push(body)
    }else if(type==='IEND'){
      assert.ok(n===0&&end===png.length&&data.length>0)
      ended=true
    }else{
      assert.ok(type[0]===type[0].toLowerCase(),filename+' unknown critical PNG chunk')
    }
    if(data.length&&type!=='IDAT')idatEnded=true
    pos=end
    if(ended)break
  }
  assert.ok(ended&&data.some(chunk=>chunk.length>0),filename+' missing terminal IEND or image data')
  const passes=ihdr[12]===0?[[0,0,1,1]]:[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]
  const bits=ihdr[8]*({0:1,2:3,3:1,4:2,6:4}[ihdr[9]])
  const rows=passes.map(([x,y,dx,dy])=>{
    const w=Math.max(0,Math.ceil((width-x)/dx)),h=Math.max(0,Math.ceil((height-y)/dy))
    return [w&&h?Math.ceil(w*bits/8)+1:0,h]
  }).filter(([stride])=>stride>0)
  const length=rows.reduce((n,[stride,h])=>n+stride*h,0)
  const compressed=Buffer.concat(data)
  const {buffer:decoded,engine}=inflateSync(compressed,{maxOutputLength:length,info:true})
  assert.equal(engine.bytesWritten,compressed.length,filename+' trailing compressed bytes')
  assert.equal(decoded.length,length,filename+' invalid decoded image size')
  let offset=0
  for(const [stride,h] of rows)for(let row=0;row<h;row++,offset+=stride)
    assert.ok(decoded[offset]<=4,filename+' invalid scanline filter')
  assert.match(wantSha??'',/^[a-f0-9]{64}$/)
  assert.equal(sha(png),wantSha,filename+' does not match operator screenshot digest')
}
const hit=e=>e.hitBackdrop===true
const owner=e=>e.targetBackdrop===true
const ownedHit=e=>owner(e)&&hit(e)
const types=['pointerdown','pointerup','click']
const exactId=e=>Number.isSafeInteger(e.pointerId)&&e.pointerId>=0
const native=(e,type,pointerType,condition)=>e?.type===type&&e.trusted===true&&e.pointerType===pointerType&&exactId(e)&&condition(e)
function requireGesture(events,pointerType,conditions,marker){
  assert.ok(Array.isArray(events)&&events.length>0)
  const began=events.findIndex(e=>native(e,'pointerdown',pointerType,conditions[0]))
  assert.ok(began>=0,'Missing exact trusted pointerdown')
  const id=events[began].pointerId
  const release=events.findIndex((e,i)=>i>began&&native(e,'pointerup',pointerType,conditions[1])&&e.pointerId===id)
  assert.ok(release>began,'Missing same-pointer trusted release')
  const clicked=events.findIndex((e,i)=>i>release&&native(e,'click',pointerType,conditions[2])&&e.pointerId===id)
  assert.ok(clicked>release,'Missing same-pointer trusted click')
  if(marker){
    const inserted=events.findIndex(e=>e?.trusted===false&&marker(e,id))
    assert.ok(inserted>release&&inserted<clicked,'Missing exact untrusted interposed evidence between release and click')
  }
}
function requireExactGesture(events,pointerType,condition){
  assert.ok(Array.isArray(events))
  const admitted=events.filter(e=>e?.trusted===true&&condition(e)&&types.includes(e.type))
  assert.deepEqual(admitted.map(e=>e.type),types)
  requireGesture(admitted,pointerType,[condition,condition,condition])
}
function screenshotInventory(labels){
  assert.deepEqual(Object.keys(report.screenshots).sort(),[...labels].sort(),'Required exact current screenshot inventory')
  for(const label of labels)assert.match(report.screenshots[label]??'',/^[a-f0-9]{64}$/)
}
async function screenshot(label,width,height){
  await verifyPng(label+'.png',width,height,report.screenshots[label])
}
function scene(name,predicate=()=>true){
  const found=report.records.filter(record=>record.scene===name&&predicate(record))
  assert.equal(found.length,1,'Missing or duplicate required '+name+' receipt')
  return found[0]
}
if(mode==='priority'){
  verifyAnchors(['src/App.tsx','src/lib/overlayFocus.ts','src/components/design-system/ContextMenu.tsx','src/components/design-system/ContextMenu.css','src/components/design-system/CommandPalette.tsx','src/components/design-system/CommandPalette.css','src/components/MediaCategoryPage.tsx','src/components/ResourceCard.tsx','src/components/ResourceDetailModal.tsx'])
  assert.deepEqual(report.failures,[])
  assert.equal(report.red,false)
  assert.equal(report.hashDiff,sha(''))
  assert.equal(report.fonts.length,2)
  assert.deepEqual(report.fonts.map(f=>f.route),['movies','archives'])
  report.fonts.forEach(verifyFont)
  verifyLedger(report.assetAuthority)
  const protectedMenu=scene('1440-priority-and-outside')
  assert.ok(protectedMenu.phases.some(p=>p.label==='protected-modal-shortcut-with-working-submenu-navigation'))
  assert.equal(scene('hover-escape').rootRetained,true)
  const nested=scene('native-dialog-over-native-dialog')
  assert.deepEqual(nested.layers.modal,[true,true])
  assert.deepEqual(nested.layers.material,['dialog','dialog'])
  assert.equal(nested.layers.activeDialog,'Open External Resource?')
  assert.deepEqual(nested.nestedMouse.map(e=>e.type),['pointerdown','pointerup','click'])
  requireExactGesture(nested.nestedMouse,'mouse',e=>e.targetOwner===true)
  assert.equal(nested.focusWalk.length,6)
  assert.ok(nested.focusWalk.every(focus=>focus.document===true||focus.dialog==='Open External Resource?'))
  assert.deepEqual(nested.mappedExit.names,['Internet Archive (archive.org)'])
  assert.equal(scene('outer-return').outerReturn.label,'Open details for Internet Archive (archive.org)')
  const labels=['1440-current-submenu-retains-ownership','1440-nested-native-backdrop-retained','1440-two-actual-native-dialogs']
  screenshotInventory(labels)
  for(const name of labels)await screenshot(name,1440,900)
}else if(mode==='resize'||mode==='material'){
  verifyAnchors(['src/App.tsx','src/lib/overlayFocus.ts','src/components/design-system/ContextMenu.tsx','src/components/design-system/ContextMenu.css','src/components/Tiles.tsx','src/screens/Movies.tsx','src/components/ArtworkDiagnosticsModal.tsx','src/screens/Settings.tsx','src/screens/Settings.css'])
  assert.deepEqual(report.failures,[])
  assert.equal(report.red,false)
  assert.equal(report.hashDiff,sha(''))
  assert.equal(report.fonts.length,mode==='material'?4:2)
  report.fonts.forEach(verifyFont)
  const desktop=scene('desktop',r=>Boolean(r.root0&&r.root1))
  assert.equal(desktop.hit,true)
  assert.ok(Number.isInteger(desktop.target)&&desktop.target>=610&&desktop.target<1440)
  const compact=scene('compact',r=>Boolean(r.compact))
  assert.equal(compact.pathRestored,true)
  assert.ok(compact.compact.x>=7&&compact.compact.x+compact.compact.width<=383&&compact.compact.y>=7&&compact.compact.y+compact.compact.height<=837)
  const noSide=scene('actual-wide-measured-no-side-fit-compact-back')
  assert.ok(noSide.compact.viewport.width>=600)
  assert.equal(noSide.compact.inert,true)
  assert.equal(noSide.compact.hidden,'true')
  assert.equal(noSide.compact.backHit,true)
  assert.equal(noSide.enabledChildBackFallback,true)
  assert.equal(noSide.exactParentAndPosterRestored,true)
  assert.equal(noSide.readOnly,true)
  for(const name of ['desktop','compact']){
    verifyLedger(scene(name,r=>Boolean(r.assetAuthority)).assetAuthority)
    if(mode==='material'){
      const proof=scene(name,r=>Boolean(r.isolatedSubmenuAppearance)).isolatedSubmenuAppearance
      assert.equal(proof.role,'submenu')
      assert.equal(proof.visibleOpacity,'100%')
      assert.equal(proof.submenuToken,'100%')
      assert.equal(proof.parentToken,proof.parentOpacity)
      assert.ok(proof.parentOpacity&&proof.parentOpacity!=='100%')
    }
  }
  screenshotInventory(['1440-before-viewport-narrows','narrow-'+desktop.target+'-green','narrow-'+desktop.target+'-real-native-dialog',
    '390-touch-hold-submenu','620-actual-no-side-fit-compact-back','1440-restored-side-pane-after-back-retired'])
  await screenshot('1440-before-viewport-narrows',1440,900)
  await screenshot('narrow-'+desktop.target+'-green',desktop.target,900)
  await screenshot('narrow-'+desktop.target+'-real-native-dialog',desktop.target,900)
  await screenshot('390-touch-hold-submenu',390,844)
  await screenshot('620-actual-no-side-fit-compact-back',620,900)
  await screenshot('1440-restored-side-pane-after-back-retired',1440,900)
}else if(mode==='gesture'){
  assert.equal(report.tree,exactTree)
  assert.equal(report.qualifiedDistManifestSha256,digest)
  assert.deepEqual(report.failures,[])
  assert.deepEqual(report.records.map(r=>[r.width,r.height]),[[1440,900],[390,844],[568,320]])
  const touchLabels=['open','captured-release-retained','retired-owner-retained','true-dismissal','nested-ancestor-retained']
  screenshotInventory(['1440-native-dialog-open',...[390,568].flatMap(w=>touchLabels.map(label=>w+'-'+label))])
  for(const record of report.records){
    assert.equal(record.openerRestored,true)
    verifyAssets(record.assets,record.foreignAttempts)
    assert.equal(record.fonts.length,record.width===1440?1:2)
    record.fonts.forEach(verifyFont)
    if(record.width===1440){
      assert.equal(record.nativeAndCustomMouseDismissal,true)
      requireExactGesture(record.mouse,'mouse',hit)
      requireExactGesture(record.nativeMouse,'mouse',owner)
      await screenshot('1440-native-dialog-open',1440,900)
    }else{
      assert.equal(record.retainedThenDismissed,true)
      assert.equal(record.replaced,true)
      assert.deepEqual(record.interposed.map(e=>e.kind),['synthetic','foreign','same-node-aba'])
      requireGesture(record.trace,'touch',[ownedHit,e=>owner(e)&&e.hitInside===true,e=>owner(e)&&e.detail>0])
      for(const {kind,events} of record.interposed){
        requireGesture(events,'touch',[ownedHit,ownedHit,owner],(e,id)=>kind==='same-node-aba'?
          e.type===kind&&owner(e):
          e.type===(kind==='synthetic'?'click':'pointerdown')&&e.targetBackdrop===(kind==='synthetic')&&e.pointerType==='touch'&&e.pointerId===id)
      }
      // The retired physical owner can cancel the held pointer; do not fabricate a release.
      assert.ok(Array.isArray(record.replacementTrace)&&record.replacementTrace.some(e=>native(e,'pointerdown','touch',ownedHit)))
      requireGesture(record.accepted,'touch',[hit,hit,hit])
      assert.ok(Number.isFinite(record.nestedArtwork.artPoint.x)&&Number.isFinite(record.nestedArtwork.artPoint.y)&&
        record.nestedArtwork.artPoint.ownerClass.split(/\s+/).includes('artwork-library-page'))
      requireGesture(record.nestedArtwork.ancestor,'touch',[ownedHit,ownedHit,owner],e=>e.type==='ancestor-aba'&&owner(e))
      requireGesture(record.nestedArtwork.artworkAccepted,'touch',[hit,hit,hit])
      for(const label of touchLabels)
        await screenshot(record.width+'-'+label,record.width,record.height)
    }
  }
}else{
  verifyAnchors(['src/App.tsx','src/components/Notifications.tsx','src/components/Notifications.css','src/components/Toast.tsx','src/lib/useBackdropDismiss.ts','src/lib/backdropStackOwner.ts','src/lib/overlayFocus.ts','src/screens/Library.tsx','src/screens/Library.css','src/state/uiState.tsx'])
  const width=Number(mode.split('-')[1]),touch=width===390,height=touch?844:900
  assert.equal(report.width,width)
  assert.equal(report.height,height)
  assert.equal(report.touch,touch)
  assert.equal(report.delta,sha(''))
  assert.equal(report.failure,null)
  assert.equal(report.red,false)
  assert.equal(report.backdropRed,false)
  assert.equal(report.ownerAbaRed,null)
  verifyFont(report.fonts)
  verifyLedger(report.assetAuthority)
  assert.deepEqual(report.undoVisibility,[
    {owner:'history',name:'Undo: Kinora: Removed Big Buck Bunny from Watch later together'},
    ...(!touch?[{owner:'transient',name:'Undo'}]:[]),
  ],'Required exact contextual and transient Undo ownership')
  assert.ok(Array.isArray(report.drawerGeometry)&&report.drawerGeometry.length>=2)
  for(const geometry of report.drawerGeometry){
    const v=geometry.viewport,r=geometry.rect
    assert.equal(geometry.material,'drawer')
    assert.equal(geometry.role,'dialog')
    assert.equal(geometry.modal,'true')
    assert.ok(r.width>0&&r.height>0&&r.left>=v.left-1&&r.right<=v.left+v.width+1&&r.top>=v.top-1&&r.bottom<=v.top+v.height+1)
  }
  assert.equal(report.backdrop.freshDismissal,true)
  const expectedPhases=touch?['before-physical-gesture','captured-inside-retained','plain-drawer-touch-retained','owner-aba-child-retained','owner-aba-foreign-retained','fresh-physical-dismissal']:
    ['before-physical-gesture','fresh-physical-dismissal']
  assert.deepEqual(report.notificationAuthority.map(r=>r.phase),expectedPhases)
  const first=report.notificationAuthority[0]
  assert.match(first.receiptSha256,/^[0-9a-f]{64}$/)
  assert.ok(Number.isSafeInteger(first.unread)&&first.unread>=0&&typeof first.bell==='string')
  for(const r of report.notificationAuthority){
    assert.equal(r.unchanged,true)
    assert.equal(r.receiptSha256,first.receiptSha256)
    assert.equal(r.unread,first.unread)
    assert.equal(r.bell,first.bell)
    assert.equal(r.drawerBadge,r.phase==='fresh-physical-dismissal'?null:(first.unread?first.unread+' new':null))
  }
  requireExactGesture(report.backdrop.positive,touch?'touch':'mouse',ownedHit)
  const labels=['204-drawer-open','204-recovered-modal-focus','204-fresh-actual-backdrop-dismissal']
  if(touch){
    assert.equal(report.backdrop.retained,true)
    requireGesture(report.backdrop.captured,'touch',[ownedHit,e=>owner(e)&&e.hitDrawer===true,owner])
    assert.deepEqual(report.backdrop.captureWitness,assertNoticeCapturedBoundary(report.backdrop.captured,report.backdrop.points))
    assert.deepEqual(report.backdrop.aba.map(r=>[r.kind,r.retained]),[['child',true],['foreign',true]])
    for(const {kind,records} of report.backdrop.aba)
      requireGesture(records,'touch',[ownedHit,ownedHit,owner],e=>e.type==='stack-aba-'+kind&&owner(e))
    labels.push('204-captured-touch-drawer-retained','204-owner-aba-child-retained','204-owner-aba-foreign-retained')
  }
  assert.deepEqual(Object.keys(report.screenshots).sort(),labels.sort(),'Required exact current notification screenshot inventory')
  for(const label of labels){
    assert.match(report.screenshots[label]??'',/^[a-f0-9]{64}$/)
    await verifyPng('notice-204-'+width+'-'+label+'.png',width,height,report.screenshots[label])
  }
}
console.log(JSON.stringify({mode,revision:head,distManifestSha256:digest,receipt:file,receiptSha256:sha(bytes),requiredReceiptComplete:true}))
