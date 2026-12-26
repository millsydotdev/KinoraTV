"""Pure guarded-fountain admission tests + actual pinned checkout verification.
No browser or font rendering here; real glyph proof belongs to hosted operator.
"""
import subprocess
import copy
import unittest
from pathlib import Path
from types import SimpleNamespace
from popover_typography import FontFixture,MANIFEST,CSS_URL,FONT_PREFIX,sha,verify_capture_typography

class ExactRoute:
    def __init__(self,url,kind,method='GET'):
        self.request=SimpleNamespace(url=url,resource_type=kind,method=method)
        self.responses=[]
    def fulfill(self,**kwargs):self.responses.append(kwargs)

class FixtureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture=FontFixture(Path('.comparison-fonts'))
    def test_exact_bytes_and_notices(self):
        self.fixture.check()
        self.assertEqual(set(self.fixture.qualified),set(MANIFEST['fonts']))
        for family,row in MANIFEST['fonts'].items():
            kind,mime,data=self.fixture.responses[FONT_PREFIX+family+'.ttf']
            self.assertEqual((kind,mime,len(data),sha(data)),('font','font/ttf',row['bytes'],row['sha256']))
    def test_only_exact_get_resources(self):
        routes=[]
        for url,kind in [(CSS_URL,'stylesheet'),(FONT_PREFIX+'geist.ttf','font')]:
            route=ExactRoute(url,kind)
            self.assertTrue(self.fixture.fulfill(route,routes))
            self.assertEqual(route.responses[0]['status'],200)
            self.assertEqual(sha(route.responses[0]['body']),routes[-1]['sha256'])
        for url in [CSS_URL+'&extra=true',FONT_PREFIX+'unknown.ttf','https://example.com/font.ttf']:
            route=ExactRoute(url,'font')
            self.assertFalse(self.fixture.fulfill(route,routes))
            self.assertFalse(route.responses)
        for kind,method in [('image','GET'),('font','POST')]:
            route=ExactRoute(FONT_PREFIX+'geist.ttf',kind,method)
            with self.assertRaises(AssertionError):self.fixture.fulfill(route,routes)
            self.assertFalse(route.responses)
class CaptureMembershipTests(unittest.TestCase):
    def test_official_anchor_needs_each_painted_letter_and_the_accessible_copy(self):
        rect={'left':1,'top':2,'right':110,'bottom':50}
        owner={'selector':'button','backendNodeId':1,'tag':'BUTTON','text':'Remind meRemind me','ariaLabel':None,'bounds':list(rect.values())}
        def actor(text,i):
            return {'selector':'node'+str(i),'backendNodeId':i+2,'text':text,'family':'Geist, sans-serif',
                    'bounds':[10+i*8,10,18+i*8,32] if i else [5,10,6,11],'owner':owner,
                    'fonts':[{'familyName':'Geist','postScriptName':'Geist-Regular','isCustomFont':True,'glyphCount':1}]}
        cap={'panel':None,'trigger':rect,'contextualCrop':[0,0,120,60],
             'typography':[actor('Remind me',0)]+[actor(c,i) for i,c in enumerate('Remind me',1) if c.strip()],
             'viewportSha256':'a','sceneSha256':'b','typographyRaster':{'viewportSha256':'a','sceneSha256':'b'}}
        verify_capture_typography(cap,'official','closed')
        for change in ('hidden-only','wrong-letter','clipped','missing','duplicate-owner'):
            wrong=copy.deepcopy(cap);actors=wrong['typography']
            if change=='hidden-only':del actors[1:]
            if change=='wrong-letter':actors[2]['text']='z'
            if change=='clipped':actors[1]['bounds']=[0,0,1,1]
            if change=='missing':actors.pop()
            if change=='duplicate-owner':actors[0]['owner']['text']='Remind me'
            with self.assertRaises(AssertionError):verify_capture_typography(wrong,'official','closed')

    def test_every_current_label_glyph_and_exact_raster(self):
        rect={'left':1,'top':2,'right':10,'bottom':12}
        def actor(tag,text,n):
            bounds=list(rect.values())
            return {'selector':'node'+str(n),'backendNodeId':n,'text':text,'family':'Geist, sans-serif',
                    'bounds':bounds,'owner':{'selector':'owner'+str(n),'backendNodeId':n+10,'tag':tag,'text':text,'ariaLabel':None,'bounds':bounds},
                    'fonts':[{'familyName':'Geist','postScriptName':'Geist-Regular','isCustomFont':True,'glyphCount':3}]}
        cap={'panel':rect,'labels':[{'tag':'H2','text':'Remind me','ariaLabel':None,'rect':rect},
                                    {'tag':'P','text':'Description','ariaLabel':None,'rect':rect}],
             'typography':[actor('H2','Remind me',1),actor('P','Description',2)],'contextualCrop':[0,0,20,20],
             'viewportSha256':'a','sceneSha256':'b','typographyRaster':{'viewportSha256':'a','sceneSha256':'b'}}
        verify_capture_typography(cap,'official','open')
        wrong=copy.deepcopy(cap);wrong['typography'][0]['fonts'].append({'familyName':'Arial','isCustomFont':False,'glyphCount':1})
        with self.assertRaises(AssertionError):verify_capture_typography(wrong,'official','open')
        wrong=copy.deepcopy(cap);wrong['typography'].pop()
        with self.assertRaises(AssertionError):verify_capture_typography(wrong,'official','open')
        wrong=copy.deepcopy(cap);wrong['typography'][0]['owner']['text']='Foreign'
        with self.assertRaises(AssertionError):verify_capture_typography(wrong,'official','open')
        wrong=copy.deepcopy(cap);wrong['typographyRaster']['sceneSha256']='wrong'
        with self.assertRaises(AssertionError):verify_capture_typography(wrong,'official','open')

class PrivilegeParserTests(unittest.TestCase):
    def test_exact_proc_status_parser_rejects_privilege(self):
        source=(Path(__file__).resolve().parent/'run-popover-typography-isolated.sh').read_text()
        lines=source.splitlines()
        start=next(i for i,line in enumerate(lines) if line.startswith('/usr/bin/awk -v uid='))
        stop=next(i for i,line in enumerate(lines[start+1:],start+1) if line.startswith("' "))
        parser="\n".join(lines[start+1:stop])
        base="Uid:\t1001\t1001\t1001\t1001\nGid:\t1002\t1002\t1002\t1002\nGroups:\t\nNoNewPrivs:\t1\n"+"".join(f"Cap{k}:\t0000000000000000\n" for k in ('Inh','Prm','Eff','Bnd','Amb'))
        cases=[(base,True),
            (base.replace('Groups:\t','Groups:\t27'),False),
            (base.replace('Uid:\t1001\t1001\t1001\t1001','Uid:\t1001\t1001\t0\t1001'),False),
            (base.replace('NoNewPrivs:\t1\n',''),False),
            (base.replace('NoNewPrivs:\t1','NoNewPrivs:\t0'),False),
            (base.replace('CapBnd:\t0000000000000000\n',''),False),
            (base.replace('CapAmb:\t0000000000000000','CapAmb:\t0000000000000001'),False),
            (base+'CapEff:\t0000000000000000\n',False)]
        for value,expected in cases:
            run=subprocess.run(['/usr/bin/awk','-v','uid=1001','-v','gid=1002',parser],input=value,text=True)
            self.assertEqual(run.returncode==0,expected)

if __name__=='__main__':unittest.main()
