// Pure tests of launcher/path contracts, not actual package or app evidence.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {assertLauncherIdentity,physicalPackageBinary,readLauncherIdentity} from './bundle-lane-049-identity.mjs'

test('only exact lane launcher executable and icon names are admitted',()=>{
 for(const name of ['kinora','kinora-staging']){
  for(const exec of [name,name+' %U','/usr/bin/'+name,'"/usr/bin/'+name+'" %U','"'+name+'"'])
   assert.doesNotThrow(()=>assertLauncherIdentity(exec,name,name))
  for(const exec of ['/tmp/'+name,'/usr/local/bin/'+name,'../'+name,'/usr/bin/../bin/'+name,'/usr/bin/'+name+'-other','"'+name,'""'+name,"'"+name+"'",'env '+name])
   assert.throws(()=>assertLauncherIdentity(exec,name,name))
  const other=name==='kinora'?'kinora-staging':'kinora'
  assert.throws(()=>assertLauncherIdentity(other,name,name))
  for(const icon of [other,'/usr/share/icons/'+name,name+'.png',''])assert.throws(()=>assertLauncherIdentity(name,icon,name))
 }
})
test('physical main binary path rejects final and intermediate symlink aliases',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'kinora-049-identity-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 const bin=path.join(root,'usr','bin')
 fs.mkdirSync(bin,{recursive:true})
 const prod=path.join(bin,'kinora'),stage=path.join(bin,'kinora-staging')
 fs.writeFileSync(prod,'synthetic',{mode:0o700})
 fs.writeFileSync(stage,'synthetic staging',{mode:0o700})
 assert.equal(physicalPackageBinary(root,'kinora'),prod)
 assert.equal(physicalPackageBinary(root,'kinora-staging'),stage)
 fs.unlinkSync(stage);fs.symlinkSync(prod,stage)
 assert.throws(()=>physicalPackageBinary(root,'kinora-staging'))
 fs.unlinkSync(stage)
 fs.renameSync(bin,path.join(root,'other-bin'))
 fs.symlinkSync(path.join(root,'other-bin'),bin)
 assert.throws(()=>physicalPackageBinary(root,'kinora'))
})

const staging={name:'Kinora Staging',binaryName:'kinora-staging'}
const main='[Desktop Entry]\nType=Application\nName=Kinora Staging\nIcon=kinora-staging\n'
const command='Exec=kinora-staging %U\n'
const action='[Desktop Action Other]\nName=Other\n'
test('launcher identity comes only from the main Desktop Entry, never a secondary action',()=>{
 const doc='# fixture\n'+main+'Name[en]=Kinora Staging\n'+command+action+'Exec=another-command\n'
 assert.deepEqual(readLauncherIdentity(doc.replaceAll('\n','\r\n'),staging),
  {launcherName:staging.name,launcherExec:'kinora-staging %U',icon:staging.binaryName})
 assert.throws(()=>readLauncherIdentity(main+action+command,staging))
 assert.throws(()=>readLauncherIdentity(action+command+main+'Exec=kinora\n',staging))
})
test('reject ambiguous and non-executable desktop identities',()=>{
 for(const doc of [main+command+'Exec = kinora\n', main+command+'Name=Kinora\n',
   main+command+'Icon=kinora\n', main+command+main+command,
   main.replace('Application','Link')+command,main+command+'DBusActivatable=true\n'])
  assert.throws(()=>readLauncherIdentity(doc,staging),doc)
})

test('localized launcher names and icons cannot identify the opposite lane',()=>{
 const production={name:'Kinora',binaryName:'kinora'}
 for(const [lane,other] of [[staging,production],[production,staging]]){
  const entry='[Desktop Entry]\nType=Application\nName='+lane.name+'\nIcon='+lane.binaryName+'\nExec='+lane.binaryName+'\n'
  const localized='Name[en_GB]='+lane.name+'\nIcon[fr]='+lane.binaryName+'\n'
  const secondary=action+'Name[en_GB]=Other\nIcon[fr]=other\nExec=other\n'
  assert.doesNotThrow(()=>readLauncherIdentity(entry+localized+secondary,lane))
  assert.throws(()=>readLauncherIdentity(entry+localized+'Name[sr_RS@latin] = '+other.name,lane),/Localized Name/)
  assert.throws(()=>readLauncherIdentity(entry+localized+'Icon[de]='+other.binaryName,lane),/Localized Icon/)
 }
})

test('a removed or suppressed main entry cannot count as the desktop launcher',()=>{
 for(const key of ['Hidden','NoDisplay']){
  const suppressed=key+' = true\n'
  assert.throws(()=>readLauncherIdentity(main+command+suppressed,staging),/Desktop launcher must remain visible/)
  assert.doesNotThrow(()=>readLauncherIdentity(main+command+key+'=false\n'+action+suppressed,staging))
 }
})

test('real Tauri wrapper selects only the intended lane and frontend for each command',t=>{
 // Capture only argv. Neither Tauri nor the real speech preparer is invoked.
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'kinora-049-argv-'))
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
 const cli=path.join(cwd,'node_modules/@tauri-apps/cli')
 fs.mkdirSync(cli,{recursive:true})
 fs.writeFileSync(path.join(cli,'tauri.js'),'console.log(JSON.stringify(process.argv.slice(2)))')
 fs.mkdirSync(path.join(cwd,'scripts'))
 fs.writeFileSync(path.join(cwd,'scripts/prepare-linux-speech.sh'),'exit 0\n')
 const root=fileURLToPath(new URL('../../',import.meta.url))
 const json=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'))
 const {scripts}=json('package.json')
 const speech='src-tauri/tauri.linux-speech.conf.json',stage='src-tauri/tauri.staging.conf.json'
 const {$schema,...overlay}=json(speech)
 // This overlay is applied last. It cannot change the bundle or app identity.
 assert.deepEqual(Object.keys(overlay),['bundle'])
 assert.deepEqual(Object.keys(overlay.bundle),['resources'])
 const prod=json('src-tauri/tauri.conf.json')
 assert.equal(prod.version,'../package.json')
 assert.equal(scripts.dev,'vite')
 assert.equal(scripts.build,'tsc -b && vite build')
 assert.equal(scripts['build:staging'],'tsc -b && vite build --mode staging')
 for(const stagingMode of [false,true]){
  const config=stagingMode?json(stage):prod
  assert.equal(config.version??prod.version,prod.version)
  assert.equal(config.build.beforeDevCommand,stagingMode?'npm run dev -- --mode staging':'npm run dev')
  assert.equal(config.build.beforeBuildCommand,stagingMode?'npm run build:staging':'npm run build')
  for(const command of ['dev','build']){
   const mode=stagingMode?command+':staging':command
   assert.equal(scripts['tauri:'+mode],'node scripts/tauri-command.mjs '+mode)
   const args=[command]
   if(stagingMode)args.push('--config',stage)
   if(process.platform==='linux'&&process.arch==='x64')args.push('--config',speech)
   const actual=execFileSync(process.execPath,[path.join(root,'scripts/tauri-command.mjs'),mode],{cwd,encoding:'utf8'})
   assert.deepEqual(JSON.parse(actual),args)
  }
 }
})
