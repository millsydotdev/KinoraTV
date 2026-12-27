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
