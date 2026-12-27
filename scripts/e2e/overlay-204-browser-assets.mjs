import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

/** Route actual compiled script/CSS/font responses through the exact pre-browser build manifest. */
export async function createOverlayAssetLedger(origin,indexHash){
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  const manifestPath=process.env.KINORA_E2E_DIST_MANIFEST,digest=process.env.KINORA_E2E_DIST_MANIFEST_SHA256
  assert.ok(manifestPath&&path.isAbsolute(manifestPath)&&/^[a-f0-9]{64}$/.test(digest??''),
    'Use the independently generated qualified build manifest and exact digest')
  const manifest=await readFile(manifestPath)
  assert.equal(sha(manifest),digest)
  const expected=new Map()
  for(const line of manifest.toString('utf8').trimEnd().split('\n')){
    const match=/^([a-f0-9]{64})  (dist\/[^\\]+)$/.exec(line)
    assert.ok(match,'Malformed qualified build manifest row')
    const file=match[2]
    assert.ok(file.split('/').every(part=>part&&part!=='.'&&part!=='..')&&!expected.has(file),'Invalid or duplicate build path')
    expected.set(file,match[1])
  }
  assert.equal(expected.get('dist/index.html'),indexHash,'Actual served compiled index must match qualified manifest')
  const assets=new Map(),failures=[],foreignAttempts=[]
  const diagnostics=()=>({manifestSha256:digest,assets:[...assets.values()],foreignAttempts:[...foreignAttempts],failures:[...failures]})
  return {
    async handleLocal(route){
      const request=route.request(),url=new URL(request.url())
      if(url.origin!==origin)return false
      const kind=request.resourceType()
      if(!['script','stylesheet','font'].includes(kind)){await route.continue();return true}
      try{
        const file='dist'+decodeURIComponent(url.pathname)
        assert.ok(request.method()==='GET'&&expected.has(file),'Unexpected same-origin executable/style/font request')
        const response=await route.fetch({maxRedirects:0})
        assert.equal(response.status(),200)
        const body=await response.body(),actual=sha(body)
        assert.equal(actual,expected.get(file),'Actual served executable/style/font bytes differ from qualified manifest')
        assets.set(file,{file,sha256:actual,bytes:body.length,type:kind})
        await route.fulfill({response,body})
      }catch(error){
        failures.push(String(error))
        await route.abort().catch(()=>{})
      }
      return true
    },
    noteForeign(route,action){
      const request=route.request(),url=new URL(request.url())
      assert.notEqual(url.origin,origin)
      assert.ok(['blocked','authored-fixture'].includes(action))
      assert.ok(foreignAttempts.length<1000,'Foreign request accounting bound exceeded')
      foreignAttempts.push({origin:url.origin,pathname:url.pathname,type:request.resourceType(),action})
    },
    diagnostics,
    async receipt(){
      assert.equal(sha(await readFile(manifestPath)),digest,'Qualified manifest changed during browser work')
      assert.deepEqual(failures,[],'Every requested script/CSS/font response must be verified')
      const used=[...assets.values()]
      assert.ok(used.some(x=>x.type==='script')&&used.some(x=>x.type==='stylesheet')&&
        used.some(x=>x.type==='font'&&/hanken[-_]?grotesk/i.test(path.basename(x.file))),
        'Actual browser script, CSS and Hanken font bytes must be evidenced')
      return diagnostics()
    },
  }
}
