import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker,{STORES,today} from '../worker/index.js';
import {lidlHTML} from './test-providers.mjs';
const f=JSON.parse(readFileSync(new URL('./fixtures/providers.json',import.meta.url),'utf8'));
const objects=new Map();let serial=0,sourceFetches=0;const env={BUCKET:{get:async key=>objects.has(key)?{etag:objects.get(key).etag,body:objects.get(key).value,json:async()=>JSON.parse(objects.get(key).value)}:null,put:async(key,value,options={})=>{const old=objects.get(key);if(options.onlyIf instanceof Headers&&options.onlyIf.get('If-None-Match')==='*'&&old)return null;if(options.onlyIf?.etagMatches&&old?.etag!==options.onlyIf.etagMatches)return null;const next={value,etag:String(++serial)};objects.set(key,next);return next;},delete:async key=>objects.delete(key)}};
const realFetch=globalThis.fetch;let breakRyd=false,breakCity=false,translationFetches=0;
globalThis.fetch=async(url,options)=>{
 if(new URL(url).pathname==='/translate_a/t'){translationFetches++;const lang=new URL(url).searchParams.get('tl');return Response.json(new URLSearchParams(options.body).getAll('q').map(t=>(lang==='en'?'Translated ':'翻译 ')+t));}
 sourceFetches++;assert.ok(options.headers['User-Agent']);const u=new URL(url);
 if(u.hostname==='www.lidl.se'){
  if(u.pathname==='/'){const [year,month,day]=today().split('-');return new Response(`<a href="/c/current/a123">${Number(day)}/${Number(month)}-${Number(day)}/${Number(month)}</a>`);}
  if(u.pathname.includes('/butiker/'))return new Response('Lidl Linköping Järdalavägen 1');
  return new Response(lidlHTML(f.lidl));
 }
 if(u.hostname==='www.citygross.se'){
  if(u.pathname.endsWith('/stores'))return Response.json([{data:{id:9097,siteId:168,storeName:'Linköping Tornby'}}]);
  if(u.pathname.endsWith('/storeNumber'))return Response.json({storeNumber:3231});
  const [y,m,d]=today().split('-');return Response.json([{...f.citygross[0],link:breakCity?'https://online.flippingbook.com/view/123456/':f.citygross[0].link,availableFrom:today(),subTitle:`Priser ${Number(d)}/${Number(m)} till ${Number(d)}/${Number(m)}`}]);
 }
 if(u.hostname==='online.flippingbook.com'&&breakCity)return new Response('unavailable',{status:403});
 if(u.hostname==='online.flippingbook.com')return new Response("ContentRoot: 'https://d123.cloudfront.net/test/'\nPrivateContentRoot: 'https://d123.cloudfront.net/test-private/'\nvar initialPolicies = "+JSON.stringify([{PathPrefix:'://d123.cloudfront.net/',Policy:'public-test',Signature:'public-test',KeyId:'public-test'}])+';');
 if(u.hostname==='d123.cloudfront.net'){
  if(u.pathname.endsWith('.webp'))return new Response(new TextEncoder().encode('RIFF0000WEBPtest'));
  if(u.pathname.endsWith('.svg'))return new Response('<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="822" height="1133"><svg:rect width="10" height="10" fill="red"/></svg:svg>');
  return new Response(readFileSync(new URL('./fixtures/city-test.pdf',import.meta.url)),{headers:{'Content-Type':'application/pdf'}});
 }
 if(u.pathname.includes('/axfood/rest/store/')){const s=STORES.find(x=>x.id===u.pathname.split('/').at(-1));return Response.json({name:s.officialName,storeId:s.id});}
 const id=u.searchParams.get('q');if(breakRyd&&id==='4193')return new Response('unavailable',{status:503});assert.ok(STORES.some(s=>s.id===id));return Response.json({pagination:{numberOfPages:1},results:[{name:'Jasminris',potentialPromotions:[{code:'cloud-test',name:'Jasminris',price:37.9,qualifyingCount:1,comparePrice:'18:95 kr/kg',startDate:'05/10-2026',endDate:'11/10-2026'}]}]});
};
try{
 const req=()=>new Request('https://example.test/api/update',{method:'POST',headers:{Origin:'https://example.test'},body:'{}'});
 const started=new Date().toISOString();objects.set('updates/current.json',{value:JSON.stringify({state:'failed',requestedAt:started}),etag:String(++serial)});
 const background=[];const first=await(await worker.fetch(req(),env,{waitUntil:p=>background.push(p)})).json();assert.equal(background.length,1);await Promise.all(background);assert.ok(!first.data.stores.some(s=>s.store.key==='ica'));assert.equal(first.job.state,'succeeded');assert.equal(first.data.storage,'persistent');assert.equal(first.data.stores.length,5);assert.ok(first.data.stores.every(s=>s.items.length>0&&s.status==='live'));assert.equal(first.data.stores.find(s=>s.store.key==='citygross').items.length,12);const initialFetches=sourceFetches;assert.ok(initialFetches>=14);
 const again=await (await worker.fetch(req(),env)).json();assert.ok(again.reused);assert.ok(again.cooldownSeconds>0);assert.equal(sourceFetches,initialFetches);
 const city=first.data.stores.find(s=>s.store.key==='citygross');assert.ok(city.items.every(x=>x.image.startsWith('/api/citygross-image?')&&x.leafletImageRect));
 const imageRequest=new Request('https://example.test'+city.items[0].image);
 const image=await worker.fetch(imageRequest,env);assert.equal(image.status,200);assert.ok(image.headers.get('Content-Type').startsWith('image/svg+xml'));const svg=await image.text();assert.ok(svg.includes('data:image/webp;base64,'));assert.ok(!svg.includes('public-test'));const afterImage=sourceFetches;
 assert.equal((await worker.fetch(imageRequest,env)).status,200);assert.equal(sourceFetches,afterImage);
 assert.equal((await worker.fetch(new Request('https://example.test/api/citygross-image?book=999999&page=1&v=test'),env)).status,404);
 assert.equal((await worker.fetch(new Request(imageRequest.url,{method:'POST'}),env)).status,405);
 assert.equal((await worker.fetch(new Request('https://example.test/api/update',{method:'POST',headers:{Origin:'https://evil.example'}}),env)).status,403);
 assert.equal((await worker.fetch(new Request('https://example.test/api/import',{method:'POST',body:'{}'}),env)).status,401);
 const status=await (await worker.fetch(new Request('https://example.test/api/update'),env)).json();assert.equal(status.job.state,'succeeded');assert.equal(status.mode,'cloud');
 const repairKey='stores/'+STORES[0].id+'.json',record=JSON.parse(objects.get(repairKey).value),stamp=record.fetchedAt;record.items[0]={...record.items[0],name:'Never seen this week',zh:null,en:null,description:'New conditions',descriptionZh:null,descriptionEn:null};objects.set(repairKey,{value:JSON.stringify(record),etag:String(++serial)});
 const beforeRepair=sourceFetches,repaired=await(await worker.fetch(req(),env)).json();assert.equal(repaired.translationRepair.filled,4);assert.equal(repaired.translationRepair.remaining,0);assert.equal(sourceFetches,beforeRepair);assert.equal(translationFetches,2);assert.equal(repaired.data.stores[0].fetchedAt,stamp);assert.equal(repaired.data.stores[0].translationMissing,0);
 assert.ok((await(await worker.fetch(req(),env)).json()).reused);assert.equal(translationFetches,2);
 const interrupted=JSON.parse(objects.get('updates/current.json').value);const originalJob=structuredClone(interrupted);interrupted.state='processing';interrupted.startedAt=new Date(Date.now()-6*60000).toISOString();interrupted.requestedAt=interrupted.startedAt;objects.set('updates/current.json',{value:JSON.stringify(interrupted),etag:String(++serial)});
 const expired=await(await worker.fetch(new Request('https://example.test/api/update'),env)).json();assert.equal(expired.job.state,'timed_out');assert.ok(expired.cooldownSeconds>0);assert.equal(JSON.parse(objects.get('updates/current.json').value).state,'processing');
 objects.set('updates/current.json',{value:JSON.stringify(originalJob),etag:String(++serial)});
 // Expire the previous check and exercise failed-source retention rather than empty replacement.
 const job=JSON.parse(objects.get('updates/current.json').value);job.requestedAt=new Date(Date.now()-11*60*1000).toISOString();objects.set('updates/current.json',{value:JSON.stringify(job),etag:String(++serial)});breakRyd=true;
 const failed=await (await worker.fetch(req(),env)).json();assert.equal(failed.job.state,'failed');const ryd=failed.data.stores.find(s=>s.store.key==='ryd');assert.equal(ryd.status,'failed');assert.equal(ryd.items[0].name,'Never seen this week');assert.ok(failed.data.stores.filter(s=>s.store.key!=='ryd').every(s=>s.status==='live'));
 const retryJob=JSON.parse(objects.get('updates/current.json').value);retryJob.requestedAt=new Date(Date.now()-11*60000).toISOString();objects.set('updates/current.json',{value:JSON.stringify(retryJob),etag:String(++serial)});breakRyd=false;breakCity=true;
 const partial=await(await worker.fetch(req(),env)).json();const savedCity=partial.data.stores.find(s=>s.store.key==='citygross');assert.equal(savedCity.status,'failed');assert.equal(savedCity.fetchedAt,failed.data.stores.find(s=>s.store.key==='citygross').fetchedAt);assert.equal(savedCity.items.length,12);assert.equal(savedCity.leaflets[0].start,today());assert.equal(savedCity.leaflets[0].parsedProducts,undefined);
 console.log('Five-source cloud sync, persistence, cooldown, cross-origin rejection, signed imports and failed-source retention passed.');
}finally{globalThis.fetch=realFetch;}
