import assert from 'node:assert/strict'
export async function check126SavedOnly(page,origin,{hit,red=false,snapshot}){
  // Caller begins with the existing fresh setup fixture and genuinely defers once, with no Books setup handoff.
  await page.goto(new URL('/books',origin).href)
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),hit(page.getByRole('button',{name:'Open a local book',exact:true}))])
  await chooser.setFiles({name:'Studio saved only.txt',mimeType:'text/plain',buffer:Buffer.from('Saved directly from Books, not completed through Setup.')})
  const reader=page.getByRole('dialog',{name:'Reading: Studio saved only',exact:true})
  await reader.getByText('Saved directly from Books, not completed through Setup.',{exact:true}).waitFor()
  await hit(reader.getByRole('button',{name:'Close reader',exact:true}))
  await reader.waitFor({state:'hidden'})
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default')??'[]').some(x=>x.title==='Studio saved only'))
  await page.goto(new URL('/setup',origin).href)
  await hit(page.getByRole('button',{name:/^Advanced Setup/}).filter({visible:true}).first())
  const studio=page.locator('.setup-studio')
  await studio.waitFor()
  const books=studio.locator('button[data-interest="Books"]')
  if(await books.getAttribute('aria-pressed')!=='true')await hit(books)
  const checklist=studio.locator('.setup-checklist--studio')
  const row=checklist.getByRole('button',{name:/^Books:/})
  const preview=studio.locator('.setup-preview-plan:visible').filter({has:page.getByText('Books',{exact:true})})
  if(await preview.count()===0){
    const summary=studio.locator('details.setup-studio-compact-preview summary:visible')
    await hit(summary)
  }
  const bookPreview=preview.locator('li').filter({has:page.getByText('Books',{exact:true})}).locator('small')
  await bookPreview.waitFor()
  const state=await row.getAttribute('data-state')
  const record=await page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.onboarding.v2')??'null'))
  assert.ok(record&&!record.completedSteps.includes('books'))
  if(red){
    assert.equal(state,'complete')
    assert.equal(await bookPreview.textContent(),'Complete')
  }else{
    assert.notEqual(state,'complete')
    assert.match(await row.getAttribute('aria-label'),/^Books: Saved, setup not completed/)
    assert.equal(await bookPreview.textContent(),'Saved, setup not completed')
  }
  await snapshot('126-real-existing-book-readiness')
}


import {createRequire} from 'node:module';
const req=createRequire(process.env.PW_REQUIRE);
const chromiumPackage=req('@sparticuz/chromium');
const bin=chromiumPackage.default??chromiumPackage;
const {chromium}=req('playwright-core');
const w=Number(process.argv[2]), red=process.argv.includes('red');
const origin=new URL(process.env.KINORA_E2E_ORIGIN??'http://127.0.0.1:4187');
assert.equal(origin.protocol,'http:');
assert.equal(origin.hostname,'127.0.0.1');
assert.ok(w===390||w===1440);
const b=await chromium.launch({args:bin.args,executablePath:await bin.executablePath(),headless:true});
try{
const page=await b.newPage({viewport:{width:w,height:w===390?844:900},hasTouch:w===390,isMobile:w===390,reducedMotion:'reduce',serviceWorkers:'block'});
page.setDefaultTimeout(7000);
await page.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
const hit=l=>w===390?l.tap():l.press('Enter');
await page.goto(new URL('/setup',origin).href);
await hit(page.getByRole('button',{name:'Set up later',exact:true}));
await page.waitForURL(u=>u.pathname!=='/setup');
await check126SavedOnly(page,origin.origin,{hit,red,snapshot:async name=>{ console.log(name,w,red?'before':'after'); }});
} finally{await b.close();}

