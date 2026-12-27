// Pure tests of launcher/path contracts, not actual package or app evidence.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {assertLauncherIdentity,physicalPackageBinary} from './bundle-lane-049-identity.mjs'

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
