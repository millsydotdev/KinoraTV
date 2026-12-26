"""Offline controlled same-family repository TTF supplement, never CDN equivalence."""
import hashlib
import json
import subprocess
from pathlib import Path

ROOT=Path(__file__).resolve().parent
MANIFEST=json.loads((ROOT/'popover-typography-fonts.json').read_text())
CSS_URL='https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap'
FONT_PREFIX='https://fonts.gstatic.com/kinora-review-repository-ttf/'
FAMILIES={'calsans':'Cal Sans','geist':'Geist','geistmono':'Geist Mono'}
CLASSIFICATION=MANIFEST['classification']

def sha(data):return hashlib.sha256(data).hexdigest()
def git_blob(data):return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
def git(root,*args):return subprocess.check_output(['git','-C',str(root),*args],text=True).strip()

class FontFixture:
    def __init__(self,root,out=None):
        self.root=Path(root).resolve(strict=True)
        self.out=out
        self.responses={}
        self.qualified={}
        self.check()
    def check(self):
        assert git(self.root,'rev-parse','HEAD')==MANIFEST['commit']
        assert git(self.root,'rev-parse','HEAD^{tree}')==MANIFEST['tree']
        assert not git(self.root,'status','--porcelain','--untracked-files=no'),'pinned font tracked bytes changed'
        assert git('.comparison-reference','rev-parse','HEAD:src/styles.css')==MANIFEST['officialCssBlob']
        css=(ROOT/'popover-typography-repository.css').read_bytes()
        assert len(css)==MANIFEST['cssBytes'] and sha(css)==MANIFEST['cssSha256']
        responses={CSS_URL:('stylesheet','text/css; charset=utf-8',css)}
        qualified={}
        for key,row in MANIFEST['fonts'].items():
            font=self.checked_file(row['font'],row['blob'],row['bytes'],row['sha256'])
            notice=self.checked_file(row['notice'],row['noticeBlob'],row['noticeBytes'],row['noticeSha256'])
            assert b'SIL OPEN FONT LICENSE Version 1.1' in notice
            responses[FONT_PREFIX+key+'.ttf']=('font','font/ttf',font)
            qualified[key]={'fontSha256':sha(font),'fontBytes':len(font),'noticeSha256':sha(notice),'noticeBytes':len(notice)}
            if self.out:
                directory=self.out/'font-notices'
                directory.mkdir(exist_ok=True)
                file=directory/(key+'-OFL.txt')
                if file.exists():assert file.read_bytes()==notice
                else:file.write_bytes(notice)
        if self.responses:assert responses==self.responses and qualified==self.qualified
        self.responses=responses;self.qualified=qualified
    def checked_file(self,path,blob,count,digest):
        file=self.root/path
        assert file.resolve(strict=True)==file and file.is_file() and not file.is_symlink()
        assert git(self.root,'rev-parse','HEAD:'+path)==blob and file.stat().st_size==count
        data=file.read_bytes()
        assert len(data)==count and git_blob(data)==blob and sha(data)==digest
        return data
    def fulfill(self,rt,receipt):
        item=self.responses.get(rt.request.url)
        if item is None:return False
        kind,content_type,body=item
        assert rt.request.method=='GET' and rt.request.resource_type==kind,'unexpected controlled font request'
        receipt.append({'url':rt.request.url,'type':kind,'sha256':sha(body),'bytes':len(body)})
        rt.fulfill(status=200,content_type=content_type,headers={'Access-Control-Allow-Origin':'http://127.0.0.1:4202','Cache-Control':'no-store'},body=body)
        return True

# Derive precise CSS paths of actual visible text parents, not guessed labels
# or computed CSS family alone. No DOM attributes/classes are added or changed.
TEXT_NODES=r"""(owner,glassAnchor)=>{
 // The pinned GlassPopupText renders one sr-only copy followed by
 // aria-hidden animated letters. Preserve the accessible copy as evidence,
 // and require the separate painted run before attributing a visible font.
 let run=null;
 if(glassAnchor){
   const copies=owner.querySelectorAll('.sr-only'),copy=copies[0];
   run=copy?.nextElementSibling;
   const chars=run?[...run.children]:[];
   if(copies.length!==1||run?.getAttribute('aria-hidden')!=='true'||!chars.length||
      copy.textContent!==run.textContent||owner.textContent.trim()!==copy.textContent.repeat(2)||
      chars.length!==Array.from(copy.textContent).length||
      chars.some(c=>!c.matches('span[data-glass-char]')||c.children.length||
        Array.from(c.textContent).length!==1||!c.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})))
     throw Error('original visible trigger run and accessible label differ');
 }
 const out=[],walk=document.createTreeWalker(owner,NodeFilter.SHOW_TEXT);
 const visible=n=>{for(let p=n;p;p=p.parentElement){const s=getComputedStyle(p);if(p.hidden||p.inert||(p!==run&&p.getAttribute('aria-hidden')==='true')||s.display==='none'||s.visibility!=='visible'||Number(s.opacity)<=0||s.contentVisibility==='hidden')return false}return true};
 const path=n=>{const a=[];for(let p=n;p;p=p.parentElement){const parent=p.parentElement;a.unshift(parent?p.localName+':nth-child('+([...parent.children].indexOf(p)+1)+')':p.localName)}return a.join(' > ')};
 const box=n=>{const r=n.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]};
 const ownerReceipt={selector:path(owner),tag:owner.tagName,text:owner.textContent.trim(),ariaLabel:owner.getAttribute('aria-label'),bounds:box(owner)};
 if(document.querySelectorAll(ownerReceipt.selector).length!==1||document.querySelector(ownerReceipt.selector)!==owner)throw Error('font label owner not unique');
 const seen=new Set();
 while(walk.nextNode()){
   const text=walk.currentNode,n=text.parentElement;if(!text.textContent.trim()||!visible(n))continue;
   const range=document.createRange();range.selectNodeContents(text);
   if(![...range.getClientRects()].some(r=>r.width>0&&r.height>0))continue;
   if(seen.has(n))continue;seen.add(n);
   const selector=path(n);if(document.querySelectorAll(selector).length!==1||document.querySelector(selector)!==n)throw Error('font text actor not unique');
   const s=getComputedStyle(n),r=n.getBoundingClientRect();
   out.push({selector,text:n.textContent.trim(),family:s.fontFamily,weight:s.fontWeight,style:s.fontStyle,
     bounds:[r.left,r.top,r.right,r.bottom],owner:ownerReceipt});
 }
 if(!owner.isConnected||!out.length)throw Error('no visible current text actor');
 return out;
}"""
CDP_OWNER=r"""function(){
 const r=this.getBoundingClientRect();
 return {tag:this.tagName,text:this.textContent.trim(),ariaLabel:this.getAttribute('aria-label'),bounds:[r.left,r.top,r.right,r.bottom],connected:this.isConnected};
}"""
CDP_ACTOR=r"""function(){
 const s=getComputedStyle(this),r=this.getBoundingClientRect();
 return {text:this.textContent.trim(),family:s.fontFamily,weight:s.fontWeight,style:s.fontStyle,bounds:[r.left,r.top,r.right,r.bottom],connected:this.isConnected};
}"""

class TypographySession:
    def __init__(self,context,page,official):
        self.page=page;self.official=official
        self.cdp=context.new_cdp_session(page)
        self.cdp.send('DOM.enable');self.cdp.send('CSS.enable')
    def ready(self):
        self.page.wait_for_function('()=>document.fonts.status==="loaded"',timeout=10000)
    def pin(self,trigger,panel):
        # Sticky lifetime witness across CDP reads and the admitted screenshot.
        # Observe the exact current actual text-bearing owner and its path.
        return self.page.evaluate_handle(r"""({trigger,panel})=>{
          const owners=panel?[trigger,panel]:[trigger],path=new Set();
          for(const actor of owners)for(let n=actor;n;n=n.parentNode)path.add(n);
          const panelId=panel?.id??null;
          const alias=n=>!!panelId&&n?.nodeType===1&&(n.id===panelId||n.getAttribute('aria-controls')===panelId||
            [...n.querySelectorAll('[id],[aria-controls]')].some(e=>e.id===panelId||e.getAttribute('aria-controls')===panelId));
          const exact=()=>trigger.isConnected&&trigger.getAttribute('aria-expanded')===(panel?'true':'false')&&
            (!panel||panel.isConnected&&panelId&&panel.id===panelId&&panel.getAttribute('role')==='dialog'&&
              trigger.getAttribute('aria-controls')===panelId&&document.getElementById(panelId)===panel&&
              document.querySelectorAll('#'+CSS.escape(panelId)).length===1&&
              [...document.querySelectorAll('[aria-controls]')].filter(e=>e.getAttribute('aria-controls')===panelId).length===1);
          let stale=!exact();
          const owns=n=>owners.some(owner=>n===owner||owner.contains(n));
          const examine=records=>{
            if(!exact())stale=true;
            for(const r of records){
              if(r.type==='childList'&&([...r.removedNodes,...r.addedNodes].some(n=>path.has(n)||alias(n))||owns(r.target)))stale=true;
              if((r.type==='attributes'||r.type==='characterData')&&(path.has(r.target)||owns(r.target)))stale=true;
              if(panelId&&r.type==='attributes'&&['id','aria-controls'].includes(r.attributeName)&&
                (r.oldValue===panelId||r.target.getAttribute(r.attributeName)===panelId))stale=true;
            }
          };
          const observer=new MutationObserver(examine);
          observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeOldValue:true});
          return {finish(){examine(observer.takeRecords());observer.disconnect();return !stale&&exact()},cancel(){observer.disconnect()}};
        }""",{'trigger':trigger,'panel':panel})
    def labels(self,trigger,panel):
        self.ready()
        # The official open morph hides the trigger label. Only current
        # visible panel title/description/action text is then a witness.
        parents=[trigger] if panel is None else panel.query_selector_all('h2,p,button')
        result=[]
        document=self.cdp.send('DOM.getDocument',{'depth':0})['root']['nodeId']
        group='kinora-popover-typography'
        try:
            for parent in parents:
                for item in parent.evaluate(TEXT_NODES,self.official and panel is None):
                    node=self.cdp.send('DOM.querySelector',{'nodeId':document,'selector':item['selector']})['nodeId']
                    assert node,'CDP text actor missing'
                    descriptor=self.cdp.send('DOM.describeNode',{'nodeId':node})['node']
                    obj=self.cdp.send('DOM.resolveNode',{'nodeId':node,'objectGroup':group})['object']['objectId']
                    actual=self.cdp.send('Runtime.callFunctionOn',{'objectId':obj,'functionDeclaration':CDP_ACTOR,'returnByValue':True})['result']['value']
                    assert actual.pop('connected') and actual=={k:v for k,v in item.items() if k not in ('selector','owner')},'CDP actor differs from current visible text'
                    owner=item['owner']
                    owner_id=self.cdp.send('DOM.querySelector',{'nodeId':document,'selector':owner['selector']})['nodeId']
                    assert owner_id,'CDP current label owner missing'
                    owner_desc=self.cdp.send('DOM.describeNode',{'nodeId':owner_id})['node']
                    owner_obj=self.cdp.send('DOM.resolveNode',{'nodeId':owner_id,'objectGroup':group})['object']['objectId']
                    owner_actual=self.cdp.send('Runtime.callFunctionOn',{'objectId':owner_obj,'functionDeclaration':CDP_OWNER,'returnByValue':True})['result']['value']
                    assert owner_actual.pop('connected') and owner_actual=={k:v for k,v in owner.items() if k!='selector'},'CDP label owner differs from current exact parent'
                    item['owner']={**owner,'backendNodeId':owner_desc['backendNodeId']}
                    fonts=self.cdp.send('CSS.getPlatformFontsForNode',{'nodeId':node})['fonts']
                    assert fonts and all(isinstance(f['glyphCount'],int) and f['glyphCount']>0 for f in fonts),'actual text glyph font unavailable'
                    fonts=sorted(fonts,key=lambda f:(f['familyName'],f['postScriptName'],f['isCustomFont'],f['glyphCount']))
                    primary=item['family'].split(',')[0].strip().strip("'").strip('"')
                    if self.official:
                        assert primary in FAMILIES.values(),'unexpected official label family'
                        assert all(f['isCustomFont'] and f['familyName']==primary for f in fonts),'official label did not render with qualified custom family'
                    result.append({**item,'backendNodeId':descriptor['backendNodeId'],'fonts':fonts})
        finally:self.cdp.send('Runtime.releaseObjectGroup',{'objectGroup':group})
        assert result and len({row['selector'] for row in result})==len(result)
        return result

def verify_typography(root,report):
    assert report['typographyVariant']==CLASSIFICATION and report['fontSource']==MANIFEST
    assert report['group']=='desktop-light'
    for key,row in MANIFEST['fonts'].items():
        notice=(root/'font-notices'/(key+'-OFL.txt')).read_bytes()
        assert len(notice)==row['noticeBytes'] and git_blob(notice)==row['noticeBlob'] and sha(notice)==row['noticeSha256']
    for case,receipt in report['cases'].items():
        fulfilled=receipt['fontResponses']
        if case=='official':
            urls={item['url'] for item in fulfilled}
            assert CSS_URL in urls and FONT_PREFIX+'geist.ttf' in urls
            for item in fulfilled:
                if item['url']==CSS_URL:assert item['type']=='stylesheet' and item['bytes']==MANIFEST['cssBytes'] and item['sha256']==MANIFEST['cssSha256']
                else:
                    assert item['url'] in {FONT_PREFIX+key+'.ttf' for key in MANIFEST['fonts']}
                    row=MANIFEST['fonts'][item['url'].removeprefix(FONT_PREFIX).removesuffix('.ttf')]
                    assert item['type']=='font' and item['bytes']==row['bytes'] and item['sha256']==row['sha256']
        else:assert not fulfilled,'first-party font source was modified'
        for state,cap in receipt['captures'].items():
            verify_capture_typography(cap,case,state)
            if case=='official':
                for actor in cap['typography']:
                    primary=actor['family'].split(',')[0].strip().strip("'").strip('"')
                    key=next(key for key,family in FAMILIES.items() if family==primary)
                    assert FONT_PREFIX+key+'.ttf' in urls,'actual custom glyph family lacks exact fulfilled bytes'

def verify_capture_typography(cap,case,state):
    labels=cap['typography']
    assert labels and len({x['selector'] for x in labels})==len(labels)
    owners={}
    for item in labels:
        owner=item['owner'];assert owner['backendNodeId']>0
        if owner['selector'] in owners:assert owners[owner['selector']]==owner
        else:owners[owner['selector']]=owner
        assert item['backendNodeId']>0 and item['text'] and item['fonts']
        assert all(f['glyphCount']>0 for f in item['fonts'])
        if case=='official':
            primary=item['family'].split(',')[0].strip().strip("'").strip('"')
            assert primary in FAMILIES.values() and all(f['isCustomFont'] is True and f['familyName']==primary for f in item['fonts'])
        left,top,right,bottom=item['bounds'];crop=cap['contextualCrop']
        assert crop[0]<=left<right<=crop[2] and crop[1]<=top<bottom<=crop[3],'font actor outside exact scene raster'
    if cap['panel'] is not None:
        expected=[{'tag':n['tag'],'text':n['text'],'ariaLabel':n['ariaLabel'],
                   'bounds':[n['rect'][k] for k in ('left','top','right','bottom')]} for n in cap['labels']]
        actual=[{k:v for k,v in n.items() if k not in ('selector','backendNodeId')} for n in owners.values()]
        assert actual==expected,'glyph receipt does not cover every exact current panel label'
    else:
        assert len(owners)==1
        owner=next(iter(owners.values()))
        assert owner['tag']=='BUTTON' and owner['bounds']==[cap['trigger'][k] for k in ('left','top','right','bottom')]
        expected='Show sample options' if case=='kinora-original' else 'Remind me' if state=='closed' else 'In an hour'
        if case=='official':
            # Exact pinned structure, in DOM order. A clipped accessibility
            # copy cannot stand in for the individually painted glyphs.
            assert owner['text']==expected*2 and owner['ariaLabel'] in (None,expected)
            assert labels[0]['text']==expected
            assert [item['text'] for item in labels[1:]]==[c for c in expected if c.strip()]
            assert len({item['backendNodeId'] for item in labels})==len(labels)
            l,t,r,b=owner['bounds']
            for item in labels[1:]:
                x,y,right,bottom=item['bounds']
                assert l<=x<right<=r and t<=y<bottom<=b and bottom-y>1,'visible letter outside current trigger'
        else:
            assert owner['text']==expected or owner['ariaLabel']==expected,'current closed trigger label differs'
    assert cap['typographyRaster']=={'viewportSha256':cap['viewportSha256'],'sceneSha256':cap['sceneSha256']}
