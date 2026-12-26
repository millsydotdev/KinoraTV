import assert from 'node:assert/strict'
import {test} from 'node:test'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {ISOLATED_FILE,GUIDE_FILE,SETUP_FILE,PREVIEW_REGULAR_WORKERS,planRelated,verifyRelatedReport,relatedChildEnv,readRelatedAuthority,assertDiscoveredTracked} from './related-test-plan.mjs'
const root=path.resolve('fixture-root')
const files=['src/A.test.ts',ISOLATED_FILE,'src/B.test.ts',SETUP_FILE,GUIDE_FILE]
test('related inventory isolates only observed expensive files, keeps all selected once and regular preview workers bounded',()=>{
  assert.equal(PREVIEW_REGULAR_WORKERS,2)
  const p=planRelated(root,files,[ISOLATED_FILE,GUIDE_FILE,SETUP_FILE,'src/A.test.ts'])
  assert.deepEqual(p.files,[ISOLATED_FILE,GUIDE_FILE,SETUP_FILE,'src/A.test.ts'].sort())
  assert.deepEqual(p.groups,[{name:'settings-honesty-isolated',workers:1,files:[ISOLATED_FILE]},
    {name:'guide-flows-isolated',workers:1,files:[GUIDE_FILE]},
    {name:'setup-isolated',workers:1,files:[SETUP_FILE]},
    {name:'remaining-related',workers:2,files:['src/A.test.ts']}])
  assert.deepEqual(planRelated(root,files,['src/B.test.ts']).groups,[{name:'remaining-related',workers:2,files:['src/B.test.ts']}])
  assert.deepEqual(planRelated(root,files,[SETUP_FILE]).groups,[{name:'setup-isolated',workers:1,files:[SETUP_FILE]}])
  assert.deepEqual(planRelated(root,files,[GUIDE_FILE]).groups,[{name:'guide-flows-isolated',workers:1,files:[GUIDE_FILE]}])
  assert.deepEqual(planRelated(root,files.filter(file=>file!==GUIDE_FILE),[]).groups.flatMap(group=>group.files).sort(),files.filter(file=>file!==GUIDE_FILE).sort())
  const fullFallback=planRelated(root,files,[])
  assert.deepEqual(fullFallback.files,[...files].sort())
  assert.deepEqual(fullFallback.groups.flatMap(group=>group.files).sort(),[...files].sort())
  assert.deepEqual(fullFallback.groups.find(group=>group.name==='guide-flows-isolated'),{name:'guide-flows-isolated',workers:1,files:[GUIDE_FILE]})
  assert.equal(fullFallback.groups.find(group=>group.name==='setup-isolated')?.workers,1)
  assert.equal(fullFallback.groups.find(group=>group.name==='remaining-related')?.workers,2)
  for(const related of [[files[0],files[0]],['src/unknown.test.ts'],['../outside.test.ts']])assert.throws(()=>planRelated(root,files,related))
})
test('actual report cannot omit, add, duplicate or skip planned file assertions',()=>{
  const row=name=>({name,status:'passed',assertionResults:[{status:'passed'}]})
  const report={success:true,numTotalTests:2,numPassedTests:2,testResults:files.slice(0,2).map(row)}
  const expected=files.slice(0,2)
  assert.equal(verifyRelatedReport(root,expected,report),2)
  for(const bad of [{...report,testResults:[row(files[0])]},
    {...report,testResults:[row(files[0]),row(files[0])]},
    {...report,testResults:[row(files[0]),row(files[2])]},
    {...report,testResults:[row(files[0]),{...row(files[1]),assertionResults:[{status:'skipped'}]}]},
    {...report,numTotalTests:3}])assert.throws(()=>verifyRelatedReport(root,expected,bad))
})

// A Git hook exports repository-local routing variables. Author-created
// temporary repositories must never inherit them, including on Windows.
const fixtureGitEnv=env=>Object.fromEntries(Object.entries(env).filter(([key])=>!/^GIT_/i.test(key)))

test('real Git authority catches late untracked/ignored source, hidden index flags and unindexed discovery',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kinora-related-authority-'))
  const env=fixtureGitEnv(process.env);delete env.KINORA_ALLOW_UNTRACKED
  const git=args=>{const r=spawnSync('git',args,{cwd:root,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim()}

  try{
    git(['init','-q']);assert.equal(fs.realpathSync(git(['rev-parse','--show-toplevel'])),fs.realpathSync(root));fs.mkdirSync(path.join(root,'src'))
    fs.writeFileSync(path.join(root,'.gitignore'),'src/ignored.test.ts\n/test-results/\n/node_modules/\n/vite.config.local.ts\n/tooling/review.config.js\n/.env.local\n')
    fs.writeFileSync(path.join(root,'src/A.test.ts'),'export {}\n')
    git(['add','.'])
    const clean=readRelatedAuthority(root,env)
    assert.doesNotThrow(()=>assertDiscoveredTracked(root,clean,['src/A.test.ts']))
    assert.throws(()=>assertDiscoveredTracked(root,clean,['src/ignored.test.ts']),/not an exact indexed/)
    fs.writeFileSync(path.join(root,'src/late.test.ts'),'export {}\n')
    assert.throws(()=>readRelatedAuthority(root,env),/Untracked files/)
    fs.unlinkSync(path.join(root,'src/late.test.ts'))
    fs.writeFileSync(path.join(root,'src/ignored.test.ts'),'export {}\n')
    assert.throws(()=>readRelatedAuthority(root,env),/Ignored untracked/)
    fs.unlinkSync(path.join(root,'src/ignored.test.ts'))
    fs.mkdirSync(path.join(root,'test-results'));fs.writeFileSync(path.join(root,'test-results','report.json'),'{}')
    assert.equal(readRelatedAuthority(root,env).indexTree,clean.indexTree)
    // Real installed dependency configs match the broad authored config
    // pathspec, but must remain outside exact staged-source authority.
    fs.mkdirSync(path.join(root,'node_modules','fastq'),{recursive:true})
    fs.writeFileSync(path.join(root,'node_modules','fastq','eslint.config.js'),'export default []\n')
    assert.equal(git(['ls-files','--others','--ignored','--exclude-standard','--','*.config.*']), 'node_modules/fastq/eslint.config.js')
    assert.equal(readRelatedAuthority(root,env).indexTree,clean.indexTree)
    fs.mkdirSync(path.join(root,'tooling'))
    for(const relative of ['vite.config.local.ts','tooling/review.config.js','.env.local']){
      const input=path.join(root,relative)
      fs.writeFileSync(input,'fixture only\n')
      assert.throws(()=>readRelatedAuthority(root,env),/Ignored untracked/)
      fs.unlinkSync(input)
      assert.equal(readRelatedAuthority(root,env).indexTree,clean.indexTree)
    }
    git(['update-index','--assume-unchanged','src/A.test.ts'])
    assert.throws(()=>readRelatedAuthority(root,env),/Hidden\/skip-worktree/)
    git(['update-index','--no-assume-unchanged','src/A.test.ts'])
    git(['update-index','--skip-worktree','src/A.test.ts'])
    assert.throws(()=>readRelatedAuthority(root,env),/Hidden\/skip-worktree/)
    git(['update-index','--no-skip-worktree','src/A.test.ts'])
    assert.throws(()=>readRelatedAuthority(root,{...env,KINORA_ALLOW_UNTRACKED:'1'}),/guard opt-out/)
  }finally{fs.rmSync(root,{recursive:true,force:true})}
})
test('related child environment preserves absent, false and true CI without changing benchmark thresholds',()=>{
  assert.deepEqual(relatedChildEnv({PATH:'fixture'}),{PATH:'fixture'})
  assert.deepEqual(relatedChildEnv({CI:'false'}),{CI:'false'})
  assert.deepEqual(relatedChildEnv({CI:'true'}),{CI:'true'})
})

test('temporary fixture Git routing ignores injected authored repository aliases without touching sentinel index',()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'kinora-related-routing-'))
  const sentinel=path.join(parent,'sentinel'), fixture=path.join(parent,'fixture')
  fs.mkdirSync(sentinel);fs.mkdirSync(fixture)
  const clean=fixtureGitEnv(process.env);delete clean.KINORA_ALLOW_UNTRACKED
  const git=(cwd,args,env=clean)=>{
    const r=spawnSync('git',args,{cwd,env,encoding:'utf8'})
    assert.equal(r.status,0,r.stderr);return r.stdout.trim()
  }
  try{
    git(sentinel,['init','-q'])
    assert.equal(fs.realpathSync(git(sentinel,['rev-parse','--show-toplevel'])),fs.realpathSync(sentinel))
    fs.writeFileSync(path.join(sentinel,'sentinel.txt'),'unchanged owner\n')
    git(sentinel,['add','sentinel.txt'])
    const index=path.join(sentinel,'.git','index')
    const before=fs.readFileSync(index)
    const poisoned={...clean,GIT_DIR:path.join(sentinel,'.git'),GIT_WORK_TREE:sentinel,GIT_INDEX_FILE:index,GIT_COMMON_DIR:path.join(sentinel,'.git'),GIT_CONFIG_COUNT:'0'}
    const safe=fixtureGitEnv(poisoned)
    git(fixture,['init','-q'],safe)
    assert.equal(fs.realpathSync(git(fixture,['rev-parse','--show-toplevel'],safe)),fs.realpathSync(fixture))
    fs.writeFileSync(path.join(fixture,'fixture.txt'),'isolated fixture\n')
    git(fixture,['add','fixture.txt'],safe)
    readRelatedAuthority(fixture,safe)
    const fixtureIndex=path.join(fixture,'.git','index'),fixtureBefore=fs.readFileSync(fixtureIndex)
    // Deliberately poison only an owned child. Its readRelatedAuthority must
    // route every Git subprocess via the explicit sanitized fixture env.
    const helper=new URL('./related-test-plan.mjs',import.meta.url).href
    const source=`import assert from 'node:assert/strict';import {readRelatedAuthority} from ${JSON.stringify(helper)};
      const clean=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)));
      const result=readRelatedAuthority(process.cwd(),clean);assert.deepEqual(result.tracked,['fixture.txt']);`
    const own=spawnSync(process.execPath,['--input-type=module','-e',source],{cwd:fixture,env:poisoned,encoding:'utf8'})
    assert.equal(own.status,0,own.stderr)
    assert.deepEqual(fs.readFileSync(index),before)
    assert.deepEqual(fs.readFileSync(fixtureIndex),fixtureBefore)
    assert.deepEqual(git(sentinel,['ls-files'],clean).split('\n'),['sentinel.txt'])
  }finally{fs.rmSync(parent,{recursive:true,force:true})}
})
