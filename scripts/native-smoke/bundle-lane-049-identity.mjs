// Pure package-identity helpers; no launch, installation or updater request.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

function checkName(name){
 assert.ok(name==='kinora'||name==='kinora-staging','Unknown desktop binary name')
}
export function physicalPackageBinary(root,name){
 checkName(name)
 assert.ok(path.isAbsolute(root),'Absolute extracted package root required')
 assert.equal(fs.realpathSync(root),root,'Extracted root must be physical')
 const binary=path.join(root,'usr/bin',name)
 const stat=fs.lstatSync(binary)
 assert.ok(stat.isFile()&&!stat.isSymbolicLink(),'Expected regular physical desktop executable')
 assert.equal(fs.realpathSync(binary),binary,'Desktop executable must not resolve through a symlink')
 fs.accessSync(binary,fs.constants.X_OK)
 return binary
}
export function assertLauncherIdentity(exec,icon,name){
 checkName(name)
 assert.equal(typeof exec,'string')
 // freedesktop Exec is not a shell. Recognise only an exact bare or absolute
 // installed executable token, optionally double-quoted, followed by arguments.
 const token=exec.trim().match(/^(?:"([^"\\\r\n]+)"|([^\s"\\]+))(?=\s|$)/)
 assert.ok(token,'Malformed desktop Exec')
 const executable=token[1]??token[2]
 assert.ok(executable===name||executable==='/usr/bin/'+name,'Desktop Exec points outside its exact lane')
 assert.equal(icon,name,'Desktop Icon must match the pinned Tauri executable name')
}

export function readLauncherIdentity(desktop,def){
 // Read only the main freedesktop group. An action's Exec cannot supply
 // a missing main executable, and duplicate keys have no unique authority.
 const fields=new Map()
 let group
 for(const raw of desktop.split(/\r?\n/)){
  const line=raw.trim()
  if(!line||line.startsWith('#'))continue
  if(line.startsWith('[')){
   assert.match(line,/^\[[^\[\]]+\]$/)
   if(!group)assert.equal(line,'[Desktop Entry]')
   else assert.notEqual(line,'[Desktop Entry]','Duplicate Desktop Entry')
   group=line
   continue
  }
  assert.ok(group,'Missing Desktop Entry')
  if(group!=='[Desktop Entry]')continue
  const separator=line.indexOf('=')
  assert.ok(separator>0,'Malformed desktop property')
  const key=line.slice(0,separator).trim()
  assert.ok(!fields.has(key),'Duplicate desktop property: '+key)
  fields.set(key,line.slice(separator+1).trim())
 }
 assert.equal(fields.get('Type'),'Application')
 // Hidden removes the entry. NoDisplay suppresses it in application menus.
 for(const key of ['Hidden','NoDisplay'])
  assert.equal(fields.get(key)??'false','false','Desktop launcher must remain visible: '+key)
 // D-Bus activation can bypass the Exec that we verify here.
 assert.equal(fields.get('DBusActivatable')??'false','false')
 const launcherName=fields.get('Name'),launcherExec=fields.get('Exec'),icon=fields.get('Icon')
 assert.equal(launcherName,def.name)
 assertLauncherIdentity(launcherExec,icon,def.binaryName)
 // A desktop can prefer a localized key even when the smoke runner uses C.
 // Both packaged brand names and icon IDs are fixed across locales.
 for(const [key,value] of fields){
  if(key.startsWith('Name['))assert.equal(value,launcherName,'Localized Name must match the package lane')
  if(key.startsWith('Icon['))assert.equal(value,icon,'Localized Icon must match the package lane')
 }
 return {launcherName,launcherExec,icon}
}
