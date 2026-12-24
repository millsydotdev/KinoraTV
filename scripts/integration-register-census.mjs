import { DISCOVERED_RESOURCES } from '../src/data/discoveredResources.ts';
import fs from 'node:fs';
import crypto from 'node:crypto';
const path='src/data/discoveredResources.ts', source=fs.readFileSync(path,'utf8');
const rows=DISCOVERED_RESOURCES.map(r=>{
 const anchor="id: '"+r.id+"'", at=source.indexOf(anchor);
 if(at<0||source.indexOf(anchor,at+1)>=0) throw Error('Missing/duplicate source anchor '+r.id);
 const row={id:r.id,name:r.name,provider:r.provider,category:r.category,kind:r.resourceType,declaredLicence:r.licence??null,sourceLine:source.slice(0,at).split('\n').length,reference:r.discoveryUrl,declaredStatus:r.verificationStatus,declaredLastVerified:r.lastVerified,declaredSupported:r.supportedByKinora,declaredPlaybackType:r.playbackType??null,hasPlaybackAddress:!!r.playbackUrl,policyEvidence:'not-revalidated-per-entry',liveAvailability:'not-tested',read:'static directory declaration only (specific runtime evidence recorded separately)',consume:'not-proven by this declaration',authQuotaCost:'not-established by static record',privacy:'destination may receive address/request metadata on explicit action; provider policy not established by declaration',rights:'declared licence is unverified; per-item rights/territory needed',admission:'directory reference; actual runtime capability requires explicit compatible action and evidence'};
 if(!row.id||!row.name||!row.category||!row.kind||!row.reference) throw Error(JSON.stringify(row));
 return row;
});
if(new Set(rows.map(x=>x.id)).size!==rows.length) throw Error('duplicate ID');
const group=k=>Object.fromEntries([...new Set(rows.map(x=>x[k]))].sort().map(v=>[v,rows.filter(x=>x[k]===v).length]));
const output={source:path,sourceSHA256:crypto.createHash('sha256').update(source).digest('hex'),note:'Declaration inventory, not provider verification. No endpoint probed or auth accessed. Historical labels are source data, not independently verified factual claims.',count:rows.length,groupedByKind:group('kind'),groupedByCategory:group('category'),groupedByDeclaredStatus:group('declaredStatus'),declaredSupported:rows.filter(x=>x.declaredSupported).length,hasPlaybackAddress:rows.filter(x=>x.hasPlaybackAddress).length,rows};
const target = new URL('../docs/release/integration-register/', import.meta.url);
const receipts = JSON.parse(fs.readFileSync(new URL('receipt-crosswalk.json', target), 'utf8'));
for(const id of Object.keys(receipts)) if(!rows.some(row=>row.id===id)) throw Error('Receipt identity absent: '+id);
for(const row of rows) if(receipts[row.id]) { row.observedReceipt=receipts[row.id]; row.read=receipts[row.id].observed; row.consume='limited to receipt; no further availability or playback inferred'; }
output.observedReceiptCount=Object.keys(receipts).length;
const file = new URL('directory-census.json', target);
const rendered = JSON.stringify(output,null,2)+'\n';
if (process.argv.includes('--check')) { if (fs.readFileSync(file, 'utf8') !== rendered) throw Error('Integration register census is stale; review declarations and receipts before regenerating.'); } else fs.writeFileSync(file,rendered);
console.log(JSON.stringify({...output,rows:undefined},null,2));
