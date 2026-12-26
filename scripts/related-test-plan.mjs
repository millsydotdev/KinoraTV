// Preview-branch precommit scheduling only. Never changes Vitest timeouts,
// retries, assertions, test filters, or hosted/full test commands.
import path from 'node:path'
import {spawnSync} from 'node:child_process'
export const ISOLATED_FILE = 'src/screens/SettingsHonesty.test.tsx'
export const GUIDE_FILE = 'src/screens/GuideFlows.test.tsx'
export const SETUP_FILE = 'src/screens/Setup.test.tsx'
// The local four-worker preview has timed out on two different unchanged
// full-application journeys (Setup and Home). Bound only this preview gate's
// scheduling, keeping every file, assertion and original timeout intact.
export const PREVIEW_REGULAR_WORKERS = 2
export function normalize(root,file){
  if(typeof file!=='string'||!file)throw Error('Missing test file')
  const relative=path.relative(root,path.resolve(root,file)).split(path.sep).join('/')
  if(!relative||relative==='..'||relative.startsWith('../')||path.isAbsolute(relative))throw Error('Test file escapes root')
  return relative
}
function unique(values,label){
  if(!Array.isArray(values)||new Set(values).size!==values.length)throw Error(label+' duplicate or malformed inventory')
  return [...values].sort()
}
export function planRelated(root,full,related){
  const all=unique(full.map(file=>normalize(root,file)),'Full Vitest discovery')
  if(!all.length)throw Error('Full Vitest discovery empty')
  const selected=unique(related.map(file=>normalize(root,file)),'Related Vitest discovery')
  if(selected.some(file=>!all.includes(file)))throw Error('Related discovery outside full inventory')
  // A zero related list can be legitimate; run all known files instead of
  // converting an uncertain empty discovery into a green hook.
  const files=selected.length?selected:all
  const isolated=files.filter(file=>file===ISOLATED_FILE)
  const guide=files.filter(file=>file===GUIDE_FILE)
  const setup=files.filter(file=>file===SETUP_FILE)
  const regular=files.filter(file=>file!==ISOLATED_FILE&&file!==GUIDE_FILE&&file!==SETUP_FILE)
  // Setup's genuine full application mount/appearance preview has hit its
  // unchanged 20s test deadline under parallel contention; run that whole
  // discovered file in its own process, without changing its assertions.
  // GuideFlows' actual unchanged XMLTV reminder and deep pagination tests
  // also hit their existing 5s deadline under the two-worker related gate.
  // Isolate the entire discovered file, exactly as the full preview gate.
  const groups=[...(isolated.length?[{name:'settings-honesty-isolated',workers:1,files:isolated}]:[]),
    ...(guide.length?[{name:'guide-flows-isolated',workers:1,files:guide}]:[]),
    ...(setup.length?[{name:'setup-isolated',workers:1,files:setup}]:[]),
    ...(regular.length?[{name:'remaining-related',workers:PREVIEW_REGULAR_WORKERS,files:regular}]:[])]
  if(JSON.stringify(unique(groups.flatMap(g=>g.files),'Related partition'))!==JSON.stringify(files))throw Error('Related partition incomplete')
  return {full:all,related:selected,files,groups,emptyRelatedFullFallback:!selected.length}
}
export function verifyRelatedReport(root,expected,report){
  if(!Array.isArray(report?.testResults)||!report.testResults.length)throw Error('Missing actual Vitest file receipts')
  const files=unique(report.testResults.map(row=>normalize(root,row.name)),'Vitest report')
  if(JSON.stringify(files)!==JSON.stringify([...expected].sort()))throw Error('Actual test files differ from exact plan')
  let assertions=0
  for(const row of report.testResults){
    if(row.status!=='passed'||!Array.isArray(row.assertionResults)||!row.assertionResults.length)throw Error('Test file not accepted')
    for(const result of row.assertionResults){
      if(result.status!=='passed')throw Error('Failed, skipped, todo or unexecuted test')
      assertions++
    }
  }
  if(report.success!==true||report.numTotalTests!==assertions||report.numPassedTests!==assertions)throw Error('Actual assertion receipt totals incomplete')
  return assertions
}

export function relatedChildEnv(env){return {...env}}

const split0=text=>text.split('\0').filter(Boolean)
export function readRelatedAuthority(root,env=process.env){
  if(env.KINORA_ALLOW_UNTRACKED==='1')throw Error('Related test authority refuses untracked guard opt-out')
  const git=args=>{
    const result=spawnSync('git',['-c','core.fsmonitor=false','-c','core.ignoreStat=false',...args],{cwd:root,env,encoding:'utf8',maxBuffer:16*1024*1024})
    if(result.status!==0||result.error||result.signal)throw Error('Related test Git authority unavailable')
    return result.stdout
  }
  if(git(['diff','--name-only','-z']))throw Error('Unstaged tracked changes invalidate related test authority')
  if(git(['ls-files','--others','--exclude-standard','-z']))throw Error('Untracked files invalidate related test authority')
  // Ignored dependency/build evidence stays outside the source proof. Refuse
  // ignored frontend inputs/configuration, including local Vite .env files.
  if(git(['ls-files','--others','--ignored','--exclude-standard','-z','--',
    'src','public','scripts','.githooks','.github','*.config.*','package*.json','tsconfig*.json','.env*',
    ':(exclude)scripts/native-smoke/tmp',':(exclude)**/node_modules',':(exclude,glob)node_modules/**']))
    throw Error('Ignored untracked source/config inputs invalidate related test authority')
  const flags=split0(git(['ls-files','-v','-z']))
  if(flags.some(row=>!row.startsWith('H ')))throw Error('Hidden/skip-worktree index flags refused')
  const entries=split0(git(['ls-files','--stage','-z']))
  const tracked=entries.map(row=>{
    const match=/^100(?:644|755) [a-f0-9]{40,64} 0\t(.+)$/.exec(row)
    if(!match)throw Error('Nonordinary or unresolved indexed input refused')
    return match[1]
  })
  if(new Set(tracked).size!==tracked.length||flags.length!==tracked.length)throw Error('Indexed input inventory incomplete')
  const indexTree=git(['write-tree']).trim()
  if(!/^[a-f0-9]{40,64}$/.test(indexTree))throw Error('Invalid staged tree identity')
  return {indexTree,tracked:tracked.sort()}
}

export function assertDiscoveredTracked(root,authority,files){
  const tracked=new Set(authority.tracked)
  for(const file of files)if(!tracked.has(normalize(root,file)))throw Error('Discovered test is not an exact indexed staged file')
}
