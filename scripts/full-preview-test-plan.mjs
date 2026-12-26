// Exact committed-source authority for the components-preview pre-push gate.
// The related planner already verifies complete Vitest JSON receipts.
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {ISOLATED_FILE,GUIDE_FILE,SETUP_FILE,PREVIEW_REGULAR_WORKERS,planRelated,readRelatedAuthority} from './related-test-plan.mjs'

const PREVIEW_REF='refs/heads/components-preview'
export const PREVIEW_ORIGIN='https://github.com/millsydotdev/KinoraTV.git'
export {GUIDE_FILE} from './related-test-plan.mjs'
const oid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
export function previewPushCommit(input){
  const rows=input.trim().split(/\r?\n/).filter(Boolean)
  if(rows.length!==1)throw Error('Preview gate requires exactly one branch push')
  const [localRef,localOid,remoteRef,remoteOid,...extra]=rows[0].split(/\s+/)
  if(extra.length||![PREVIEW_REF,'HEAD'].includes(localRef)||remoteRef!==PREVIEW_REF||
    !oid.test(localOid)||/^0+$/.test(localOid)||!oid.test(remoteOid)||remoteOid.length!==localOid.length)
    throw Error('Preview gate refuses an unqualified push ref')
  return localOid
}
export function qualifyPreviewRemote(root,name,url,env=process.env){
  if(name!=='origin'||url!==PREVIEW_ORIGIN)throw Error('Preview gate requires the authorized Kinora origin')
  const values=(args,allowAbsent=false)=>{
    const result=spawnSync('git',args,{cwd:root,env,encoding:'utf8',maxBuffer:1024*1024})
    if(result.error||result.signal)throw Error('Preview remote authority unavailable')
    if(allowAbsent&&result.status===1&&result.stdout==='')return []
    if(result.status!==0)throw Error('Preview remote authority unavailable')
    return result.stdout.replace(/\r?\n$/,'').split(/\r?\n/)
  }
  const exact=rows=>rows.length===1&&rows[0]===PREVIEW_ORIGIN
  const rawFetch=values(['config','--get-all','remote.origin.url'])
  const rawPush=values(['config','--get-all','remote.origin.pushurl'],true)
  if(!exact(rawFetch)||(rawPush.length&&!exact(rawPush))||
    !exact(values(['remote','get-url','--all','origin']))||
    !exact(values(['remote','get-url','--push','--all','origin'])))
    throw Error('Preview origin fetch/push URL authority differs or is ambiguous')
}
export function selectFullPreviewGate(root,input,name,url,env=process.env){
  const rows=input.trim().split(/\r?\n/).filter(Boolean).map(row=>row.split(/\s+/))
  // Other destination refs keep the original ordinary gate; a preview
  // destination never falls through to an ordinary claim on bad authority.
  if(!rows.some(row=>row[2]===PREVIEW_REF||(row.length!==4&&row.includes(PREVIEW_REF))))return 'ordinary'
  previewPushCommit(input)
  qualifyPreviewRemote(root,name,url,env)
  return 'partitioned'
}
export function readFullPreviewAuthority(root,pushCommit,env=process.env){
  const git=args=>{
    const result=spawnSync('git',['-c','core.fsmonitor=false','-c','core.ignoreStat=false',...args],{cwd:root,env,encoding:'utf8',maxBuffer:16*1024*1024})
    if(result.status!==0||result.error||result.signal)throw Error('Committed preview Git authority unavailable')
    return result.stdout.trim()
  }
  if(path.resolve(fs.realpathSync(git(['rev-parse','--show-toplevel'])))!==path.resolve(fs.realpathSync(root)))
    throw Error('Committed preview checkout root differs from test source root')
  if(git(['symbolic-ref','HEAD'])!==PREVIEW_REF||git(['rev-parse','--verify','HEAD'])!==pushCommit)
    throw Error('Checked out preview HEAD differs from exact pushed commit')
  const authority=readRelatedAuthority(root,env)
  if(authority.indexTree!==git(['rev-parse','--verify',pushCommit+'^{tree}']))
    throw Error('Staged tree differs from exact pushed commit')
  return {...authority,commit:pushCommit}
}
export function fullPreviewPlan(root,files){
  const plan=planRelated(root,files,files)
  if(![ISOLATED_FILE,GUIDE_FILE,SETUP_FILE].every(file=>plan.full.includes(file)))
    throw Error('Expected SettingsHonesty/GuideFlows/Setup specs missing from full inventory')
  const regular=plan.full.filter(file=>file!==ISOLATED_FILE&&file!==GUIDE_FILE&&file!==SETUP_FILE)
  const groups=[{name:'settings-honesty-isolated',workers:1,files:[ISOLATED_FILE]},
    {name:'guide-flows-isolated',workers:1,files:[GUIDE_FILE]},
    {name:'setup-isolated',workers:1,files:[SETUP_FILE]},
    ...(regular.length?[{name:'remaining-full',workers:PREVIEW_REGULAR_WORKERS,files:regular}]:[])]
  const partition=groups.flatMap(group=>group.files).sort()
  if(JSON.stringify(partition)!==JSON.stringify(plan.full))throw Error('Full preview partition incomplete')
  return {...plan,groups}
}

// Lightweight real hook selection: no Vitest discovery or test execution.
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const [mode,name,url,...extra]=process.argv.slice(2)
  if(mode!=='--select'||extra.length)throw Error('Invalid preview gate selection')
  console.log(selectFullPreviewGate(process.cwd(),fs.readFileSync(0,'utf8'),name,url))
}
