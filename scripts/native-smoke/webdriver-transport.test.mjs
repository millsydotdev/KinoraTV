import test from 'node:test'
import assert from 'node:assert/strict'
import {createWebDriverTransport,WebDriverTransportError,WebDriverCommandError} from './webdriver-transport.mjs'
const pending = () => new Promise(()=>{})
const response = value => ({ok:true,json:async()=>({value})})
const timeout = error => error instanceof WebDriverTransportError && error.code==='DEADLINE_EXCEEDED'
test('deadline covers response headers, poisons session, never replays a command',async()=>{
  const calls=[]
  const t=createWebDriverTransport('http://127.0.0.1:4444',async(url,init)=>{calls.push({url,signal:init.signal});return pending()})
  await assert.rejects(t.wd('POST','/session/fixture/execute/sync',{}, {timeoutMs:20}),timeout)
  assert.equal(t.isPoisoned(),true)
  assert.equal(calls[0].signal.aborted,true)
  await assert.rejects(t.wd('POST','/session/fixture/execute/sync',{}),e=>e.code==='SESSION_POISONED')
  assert.equal(calls.length,1)
})
test('deadline covers delayed JSON body even after headers arrive',async()=>{
  const t=createWebDriverTransport('http://127.0.0.1:4444',async()=>({ok:true,json:pending}))
  await assert.rejects(t.wd('POST','/session/fixture/execute/sync',{}, {timeoutMs:20}),timeout)
  assert.equal(t.isPoisoned(),true)
})
test('healthy sync, async and one session deletion retain command signatures',async()=>{
  const calls=[]
  const t=createWebDriverTransport('http://127.0.0.1:4444',async(url,init)=>{calls.push({url,method:init.method,body:init.body});return response('ok')})
  assert.equal(await t.wd('POST','/session/fixture/execute/sync',{script:'return true',args:[]}),'ok')
  assert.equal(await t.wd('POST','/session/fixture/execute/async',{script:'callback()',args:[]}),'ok')
  assert.equal(await t.wd('DELETE','/session/fixture'),'ok')
  await assert.rejects(t.wd('DELETE','/session/fixture'),e=>e.code==='DELETE_ALREADY_ATTEMPTED')
  assert.equal(calls.length,3)
  assert.equal(t.isPoisoned(),false)
})
test('ordinary WebDriver command error from known response does not poison session or leak message',async()=>{
  let calls=0
  const t=createWebDriverTransport('http://127.0.0.1:4444',async()=>++calls===1?response({error:'no such element',message:'private-value'}):response(true))
  await assert.rejects(t.wd('POST','/session/fixture/element',{}),error=>error instanceof WebDriverCommandError && error.code==='no such element'&&!error.message.includes('private-value'))
  assert.equal(await t.wd('POST','/session/fixture/execute/sync',{}),true)
  assert.equal(t.isPoisoned(),false)
})
test('one bounded DELETE after poison remains possible, cannot silently retry',async()=>{
  const calls=[]
  const t=createWebDriverTransport('http://127.0.0.1:4444',async(url,init)=>{calls.push(init.method);return pending()})
  await assert.rejects(t.wd('POST','/session/fixture/execute/sync',{}, {timeoutMs:20}),timeout)
  await assert.rejects(t.wd('DELETE','/session/fixture',undefined,{timeoutMs:20}),timeout)
  await assert.rejects(t.wd('DELETE','/session/fixture'),e=>e.code==='DELETE_ALREADY_ATTEMPTED')
  assert.deepEqual(calls,['POST','DELETE'])
})
test('malformed response and rejected transport are fail closed',async()=>{
  for (const impl of [async()=>({ok:true,json:async()=>({unknown:true})}),async()=>{throw Error('private URL')}]) {
    const t=createWebDriverTransport('http://127.0.0.1:4444',impl)
    await assert.rejects(t.wd('POST','/session/fixture/execute/sync',{}),e=>e instanceof WebDriverTransportError&&!e.message.includes('private'))
    assert.equal(t.isPoisoned(),true)
  }
})
