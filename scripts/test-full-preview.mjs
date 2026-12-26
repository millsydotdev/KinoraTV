// Preview pre-push only. CI and npm test stay unchanged. Partition the same
// entire installed Vitest inventory, preserving test and environment settings.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createVitest,parseCLI} from 'vitest/node'
import {normalize,verifyRelatedReport,relatedChildEnv,assertDiscoveredTracked} from './related-test-plan.mjs'
import {fullPreviewPlan,previewPushCommit,readFullPreviewAuthority,qualifyPreviewRemote} from './full-preview-test-plan.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const vitest=path.join(root,'node_modules/vitest/vitest.mjs')
const env=relatedChildEnv(process.env)
process.chdir(root)
const [remoteName,remoteUrl,...args]=process.argv.slice(2)
if(args.length>1||(args.length===1&&args[0]!=='--verify-only'))throw Error('Invalid preview gate command')
const pushCommit=previewPushCommit(fs.readFileSync(0,'utf8'))
qualifyPreviewRemote(root,remoteName,remoteUrl,env)
const initialAuthority=readFullPreviewAuthority(root,pushCommit,env)
const current=(files=[])=>{
  qualifyPreviewRemote(root,remoteName,remoteUrl,env)
  const authority=readFullPreviewAuthority(root,pushCommit,env)
  assertDiscoveredTracked(root,authority,files)
  if(authority.indexTree!==initialAuthority.indexTree||
    JSON.stringify(authority.tracked)!==JSON.stringify(initialAuthority.tracked))
    throw Error('Committed preview input inventory changed')
  return true
}
if(args.length===0){
  const child=(args,options={})=>spawnSync(process.execPath,args,{cwd:root,env,...options})
  const check=child(['--test','scripts/full-preview-test-plan.node-test.mjs'],{stdio:'inherit'})
  if(check.status!==0||check.error||check.signal)throw Error('Full preview test plan regression failed')
  current()
  // Guard against changing the original package test command without updating
  // this equivalent preview-only partition and the separate material-role gate.
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'))
  if(pkg.scripts?.test!=='vitest run --maxWorkers=4 && node --test scripts/material-role-register.node-test.mjs')
    throw Error('Ordinary test command changed; review full preview equivalence')
  const parsed=parseCLI(['vitest','run','--maxWorkers=4'])
  if(parsed.filter.length||parsed.options.related?.length)throw Error('Unexpected full Vitest input filter')
  // Match installed CLI discovery environment, preserve inherited CI exactly.
  process.env.TEST='true'
  process.env.VITEST='true'
  process.env.NODE_ENV??='test'
  const ctx=await createVitest({...parsed.options,watch:false})
  let testPlan
  try{
    if(ctx.config.related?.length||ctx.config.shard||ctx.config.cliOptions.lastFailed)
      throw Error('Full Vitest discovery unexpectedly restricted')
    const specs=await ctx.globTestSpecifications([])
    const files=specs.map(spec=>{
      const file=spec.moduleId
      if(!path.isAbsolute(file)||path.resolve(fs.realpathSync(file))!==path.resolve(file)||!fs.lstatSync(file).isFile())
        throw Error('Unqualified discovered test file')
      return normalize(root,file)
    })
    assertDiscoveredTracked(root,initialAuthority,files)
    testPlan=fullPreviewPlan(root,files)
  }finally{await ctx.close()}
  current(testPlan.full)
  const dir=path.join(root,'test-results')
  fs.mkdirSync(dir,{recursive:true})
  if(!fs.lstatSync(dir).isDirectory()||path.resolve(fs.realpathSync(dir))!==path.resolve(dir))
    throw Error('Unqualified preview test evidence directory')
  const out=fs.mkdtempSync(path.join(dir,'preview-full-'))
  const summary={commit:pushCommit,indexTree:initialAuthority.indexTree,testPlan,results:[],materialRole:null,accepted:false}
  const save=()=>fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n')
  save()
  for(const group of testPlan.groups){
    current(testPlan.full)
    const receipt=path.join(out,group.name+'.json')
    console.log('Full preview tests:',group.name,group.files.length,'file(s),',group.workers,'worker(s)')
    const execution=child([vitest,'run','--maxWorkers='+group.workers,'--reporter=default','--reporter=json',
      '--outputFile.json='+receipt,...group.files.map(f=>path.resolve(root,f))],{stdio:'inherit'})
    const result={name:group.name,exit:execution.status,signal:execution.signal,accepted:false}
    try{
      result.assertions=verifyRelatedReport(root,group.files,JSON.parse(fs.readFileSync(receipt,'utf8')))
      result.accepted=execution.status===0&&!execution.error&&!execution.signal
    }catch(error){result.evidenceError=error.message}
    summary.results.push(result)
    save()
    current(testPlan.full)
  }
  if(summary.results.length===testPlan.groups.length&&summary.results.every(result=>result.accepted)){
    const execution=child(['--test','scripts/material-role-register.node-test.mjs'],{stdio:'inherit'})
    summary.materialRole={exit:execution.status,signal:execution.signal,accepted:execution.status===0&&!execution.error&&!execution.signal}
    save()
    current(testPlan.full)
  }
  summary.accepted=summary.materialRole?.accepted===true&&current(testPlan.full)
  save()
  if(!summary.accepted){console.error('Exact full preview test inventory failed or changed:',out);process.exitCode=1}
  else console.log('Exact full preview test inventory accepted:',out)
}
