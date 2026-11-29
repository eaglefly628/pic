import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {CloudSync} from '../../../shared/pic/sync.js';
import {PicMemory,b64,un64,keyFor,seal,open,uploadSnapshot,downloadSnapshot} from '../../../shared/pic/core.js';
import {domainBundle,DOMAINS} from '../../../shared/pic/versions.js';
const empty=()=>({__home_backup:1,v:1,localStorage:{},indexedDB:[]});
const db=(name,stores)=>({name,version:1,stores});
const store=(name,records)=>({name,keyPath:null,recs:records.map(r=>r[1]),keys:records.map(r=>r[0])});
const bundle={...empty(),localStorage:{'home.user':'sample-user','familyvault.vault.v1':'finance-ciphertext'},indexedDB:[
 db('familygallery',[store('meta',[['photo',{id:'photo',title:'sample photo'}]]),store('orig',Array.from({length:8},(_,i)=>['photo-'+i,{__t:'blob',type:'image/jpeg',b64:b64(new TextEncoder().encode('original-'+i))}]))]),
 db('familyvault',[store('vault',[['main',{ct:'private-vault'}]])]),db('devworld',[store('vault',[['main',{ct:'private-notes'}]])]),db('healtharchive',[store('archive',[['main',{reports:[],observations:[]}]]),store('sources',[])])
]};
async function fixture(){
 const salt=b64(new Uint8Array(16)),key=await keyFor('test-cloud-password',salt),objects=new Map(),states={},manifests={},calls=[];
 for(const domain of DOMAINS){const manifest=await uploadSnapshot(domainBundle(bundle,domain),key,null,async(id,bytes)=>objects.set(id,bytes));manifests[domain]=manifest;const bytes=await seal(key,manifest);states[domain]={revision:3,envelope:{format:'feiniao-v1',iterations:600000,salt,iv:b64(bytes.slice(0,12)),ciphertext:b64(bytes.slice(12))}};}
 let failId=null,active=0,maxActive=0;
 const api=async(path,options={})=>{calls.push({path,method:options.method||'GET'});
  if(path==='state')return Response.json({revision:0,envelope:null});
  if(path.endsWith('-state')){const domain=path.replace('-state','');if(options.method==='PUT'){const incoming=JSON.parse(options.body);if(incoming.baseVersion!==states[domain].revision){const error=Error('version conflict');error.status=409;throw error;}states[domain]={revision:incoming.version,envelope:incoming.envelope};}return Response.json(states[domain]);}
  const id=path.slice('objects/'.length);if(options.method==='PUT'){objects.set(id,new Uint8Array(options.body));return Response.json({ok:true});}
  if(id===failId)throw Error('simulated unavailable object');active++;maxActive=Math.max(maxActive,active);await new Promise(r=>setTimeout(r,2));active--;return new Response(objects.get(id));
 };
 return {api,key,states,objects,manifests,calls,fail:id=>{failId=id;},maxActive:()=>maxActive};
}
const gets=f=>f.calls.filter(x=>x.path.startsWith('objects/')&&x.method==='GET');
const writes=f=>f.calls.filter(x=>x.method==='PUT');
test('lazy unlock fetches no objects; password edits retain unopened photos and health records',async()=>{
 const f=await fixture(),engine=new CloudSync(f.api),memory=new PicMemory();await memory.restore(await engine.open('test-cloud-password',{lazy:true}));
 assert.equal(gets(f).length,0);await engine.commit(await memory.dump());assert.equal(writes(f).length,0);
 assert.ok(engine.pendingDatabases().includes('familygallery'));await assert.rejects(()=>engine.backup(memory.dump()),/完整/);
 await memory.restore(await engine.loadDatabases(['familyvault']));assert.equal(gets(f).length,1);
 memory.local.setItem('home.user','edited-user');await engine.commit(await memory.dump());
 const updated=await engine.decrypt(f.states.shared.envelope,engine.keys.shared);assert.deepEqual(updated.objects.filter(r=>JSON.parse(r.loc)[0]==='familygallery'),f.manifests.shared.objects.filter(r=>JSON.parse(r.loc)[0]==='familygallery'));
 assert.equal(gets(f).length,1);assert.equal(f.states.health.revision,3);
 const other=new CloudSync(f.api),full=await other.open('test-cloud-password');assert.equal(full.localStorage['home.user'],'edited-user');assert.equal(full.indexedDB.find(d=>d.name==='familygallery').stores.find(s=>s.name==='orig').recs.length,8);
 await memory.restore(await engine.loadDatabases(engine.pendingDatabases()));const before=writes(f).length;await engine.commit(await memory.dump());assert.equal(writes(f).length,before);assert.equal((await engine.backup(await memory.dump())).indexedDB.length,4);
});
test('a failed lazy download remains deferred and retryable; partial writes and stale writes are refused',async()=>{
 const f=await fixture(),engine=new CloudSync(f.api);const partial=await engine.open('test-cloud-password',{lazy:true});f.fail(f.manifests.shared.objects.find(r=>JSON.parse(r.loc)[0]==='familygallery').id);
 await assert.rejects(()=>engine.loadDatabases(['familygallery']),/unavailable/);assert.ok(engine.pendingDatabases().includes('familygallery'));assert.equal(writes(f).length,0);
 await assert.rejects(()=>engine.commit({...partial,indexedDB:[db('familygallery',[])]}),/完整加载/);
 f.fail(null);const extra=await engine.loadDatabases(['familygallery']);assert.equal(extra.indexedDB[0].stores.find(s=>s.name==='orig').recs.length,8);
 f.states.shared.revision++;partial.localStorage['home.user']='stale-edit';await assert.rejects(()=>engine.commit({...partial,indexedDB:extra.indexedDB}),/conflict/);
});
test('encrypted object downloads use at most four concurrent requests and preserve record order',async()=>{
 const f=await fixture(),result=await downloadSnapshot(f.manifests.shared,f.key,async id=>new Uint8Array(await(await f.api('objects/'+id)).arrayBuffer()));assert.equal(f.maxActive(),4);
 assert.deepEqual(result.indexedDB.find(d=>d.name==='familygallery').stores.find(s=>s.name==='orig').keys,Array.from({length:8},(_,i)=>'photo-'+i));
});
const compiled=await build({entryPoints:['src/pic/cloud.js'],bundle:true,write:false,format:'iife',platform:'browser',target:'es2022'});
async function mount(){
 const f=await fixture(),dom=new JSDOM(await readFile('public/pic/index.html','utf8'),{url:'https://pic.test/pic/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;Object.defineProperty(w,'crypto',{value:webcrypto});Object.assign(w,{TextEncoder,TextDecoder,Blob,Response,Request,structuredClone});w.fetch=async(path,options)=>f.api(path.slice('/api/pic/'.length),options);w.eval(compiled.outputFiles[0].text);
 const $=id=>w.document.getElementById(id);await until(()=>!$('unlock').hidden);return {f,w,$,close:()=>w.close()};
}
async function until(predicate){for(let i=0;i<300;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI did not become ready');}
test('PIC unlock reuses metadata, opens immediately without objects or writes, and loads only the selected app',async()=>{
 const ui=await mount();try{ui.$('password').value='test-cloud-password';ui.$('unlock').dispatchEvent(new ui.w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>!ui.$('workspace').hidden);
 assert.equal(gets(ui.f).length,0);assert.equal(writes(ui.f).length,0);assert.equal(ui.f.calls.filter(c=>c.path.endsWith('state')).length,4);assert.equal(ui.$('frame').hasAttribute('src'),false);
 ui.w.document.querySelector('[data-app="vault"]').click();await until(()=>ui.$('frame').getAttribute('src')==='/pic/vault/');assert.equal(gets(ui.f).length,1);assert.match(ui.$('state').textContent,/栏目已就绪/);
 ui.$('lock').click();await until(()=>!ui.$('gate').hidden);assert.equal(writes(ui.f).length,0);
 }finally{ui.close();}
});

test('a cloud conflict still permits a complete backup containing deferred photos and unsaved edits',async()=>{
 const ui=await mount();try{
  let exported;ui.w.URL.createObjectURL=blob=>{exported=blob;return 'blob:preview';};ui.w.URL.revokeObjectURL=()=>{};ui.w.HTMLAnchorElement.prototype.click=()=>{};
  ui.$('password').value='test-cloud-password';ui.$('unlock').dispatchEvent(new ui.w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>!ui.$('workspace').hidden);
  const child={document:ui.w.document};ui.w.PicRuntime.install(child);ui.f.states.shared.revision++;child.localStorage.setItem('home.user','unsaved-edit');ui.$('sync').click();await until(()=>ui.$('state').textContent.includes('conflict'));
  ui.$('backup').click();await until(()=>!!exported);const envelope=JSON.parse(await exported.text()).envelope,iv=un64(envelope.iv),ct=un64(envelope.ciphertext),bytes=new Uint8Array(iv.length+ct.length);bytes.set(iv);bytes.set(ct,iv.length);const restored=await open(ui.f.key,bytes);
  assert.equal(restored.localStorage['home.user'],'unsaved-edit');assert.equal(restored.indexedDB.find(d=>d.name==='familygallery').stores.find(s=>s.name==='orig').recs.length,8);assert.equal(ui.f.states.shared.revision,4);
 }finally{ui.close();}
});
