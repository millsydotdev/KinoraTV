// Preview precommit entrypoint. Related discovery uses the installed Vitest
// CLI parser and the same getRelevantTestSpecifications source filter used by
// "vitest related", then closes discovery before either runner starts.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createVitest,parseCLI} from 'vitest/node'
import {normalize,planRelated,verifyRelatedReport,relatedChildEnv,readRelatedAuthority,assertDiscoveredTracked} from './related-test-plan.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const vitest=path.join(root,'node_modules/vitest/vitest.mjs')
const env=relatedChildEnv(process.env)
process.chdir(root)
const staged=process.argv.slice(2)
if(!staged.length||new Set(staged).size!==staged.length||staged.some(f=>!/^src\/.*\.(ts|tsx)$/.test(f)||normalize(root,f)!==f))
  throw Error('Expected distinct staged frontend TypeScript paths')
const git=(args)=>{
  const result=spawnSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024})
  if(result.status!==0||result.error)throw Error('Cannot verify staged test authority')
  return result.stdout
}
const initialAuthority=readRelatedAuthority(root,env)
const stagedIndex=git(['diff','--cached','--name-only','--diff-filter=ACMR'])
const expectedStaged=stagedIndex.split('\n').filter(f=>/^src\/.*\.(ts|tsx)$/.test(f)).sort()
if(JSON.stringify([...staged].sort())!==JSON.stringify(expectedStaged))throw Error('Staged related input inventory changed')
const indexTree=initialAuthority.indexTree
const current=(files=[])=>{
  const authority=readRelatedAuthority(root,env)
  assertDiscoveredTracked(root,authority,files)
  if(authority.indexTree!==indexTree||JSON.stringify(authority.tracked)!==JSON.stringify(initialAuthority.tracked))
    throw Error('Exact staged input inventory changed')
  return true
}
const child=(args,options={})=>spawnSync(process.execPath,args,{cwd:root,env,...options})
const check=child(['--test','scripts/related-test-plan.node-test.mjs'],{stdio:'inherit'})
if(check.status!==0||check.error||check.signal)throw Error('Related test plan regression failed')
const parsed=parseCLI(['vitest','related','--run',...staged,'--maxWorkers=4','--passWithNoTests','--reporter=dot'])
if(parsed.filter.length||JSON.stringify(parsed.options.related)!==JSON.stringify(staged))throw Error('Installed Vitest related discovery contract changed')
// Match the installed CLI's prepareVitest environment for its module graph.
process.env.TEST='true'
process.env.VITEST='true'
process.env.NODE_ENV??='test'
const ctx=await createVitest({...parsed.options,watch:false})
let testPlan
try{
  const admitted=[...staged].sort()
  if(!Array.isArray(ctx.config.related)||JSON.stringify(ctx.config.related.map(file=>normalize(root,file)).sort())!==JSON.stringify(admitted)||ctx.config.shard||ctx.config.cliOptions.lastFailed)
    throw Error('Vitest related source-filter authority changed')
  const ids=specs=>specs.map(spec=>{
    const file=spec.moduleId
    if(!path.isAbsolute(file)||path.resolve(fs.realpathSync(file))!==path.resolve(file)||!fs.lstatSync(file).isFile())throw Error('Unqualified discovered test file')
    assertDiscoveredTracked(root,initialAuthority,[file])
    return file
  })
  testPlan=planRelated(root,ids(await ctx.globTestSpecifications([])),ids(await ctx.getRelevantTestSpecifications([])))
}finally{await ctx.close()}
current(testPlan.full)
const dir=path.join(root,'test-results')
fs.mkdirSync(dir,{recursive:true})
const out=fs.mkdtempSync(path.join(dir,'preview-related-'))
const summary={indexTree,staged,testPlan,results:[],accepted:false}
const save=()=>fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n')
save()
let accepted=true
for(const group of testPlan.groups){
  current(testPlan.full)
  const receipt=path.join(out,group.name+'.json')
  console.log('Related tests:',group.name,group.files.length,'file(s),',group.workers,'worker(s)')
  const execution=child([vitest,'run','--maxWorkers='+group.workers,'--reporter=dot','--reporter=json',
    '--outputFile.json='+receipt,...group.files.map(f=>path.resolve(root,f))],{stdio:'inherit'})
  const result={name:group.name,exit:execution.status,signal:execution.signal,accepted:false}
  try{
    result.assertions=verifyRelatedReport(root,group.files,JSON.parse(fs.readFileSync(receipt,'utf8')))
    result.accepted=execution.status===0&&!execution.error&&!execution.signal
  }catch(error){result.evidenceError=error.message}
  current(testPlan.full)
  summary.results.push(result)
  accepted&&=result.accepted
  save()
}
summary.accepted=accepted&&current(testPlan.full)&&summary.results.length===testPlan.groups.length
save()
if(!summary.accepted){console.error('Related test inventory failed or changed:',out);process.exitCode=1}
else console.log('Exact related test inventory accepted:',out)
