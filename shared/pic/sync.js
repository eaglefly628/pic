import {b64,un64,keyFor,seal,open,digest,uploadSnapshot,downloadSnapshot,PicMemory} from './core.js';
import {DOMAINS,domainBundle,combineDomains,stableJSON,compareVersions,BACKUP_PROTOCOL} from './versions.js';
const encode=new TextEncoder();
export class CloudSync{
 constructor(api){this.api=api;this.keys={};this.salts={};this.states={};this.manifests={};this.hashes={};this.legacyVersion=0;this.deferred={};this.partialParts={};this.session={};}
 async get(domain){return (await this.api(domain+'-state')).json();}
 async metadata(){const [legacy,entries]=await Promise.all([(async()=>await(await this.api('state')).json())(),Promise.all(DOMAINS.map(async d=>[d,await this.get(d)]))]);const states=Object.fromEntries(entries);return {legacy,states,envelope:states.shared.envelope||states.health.envelope||states.finance.envelope||legacy.envelope};}
 async decrypt(e,key){const iv=un64(e.iv),ct=un64(e.ciphertext),bytes=new Uint8Array(iv.length+ct.length);bytes.set(iv);bytes.set(ct,12);return open(key,bytes);}
 async encrypt(value,domain){const bytes=await seal(this.keys[domain],value);return {format:'feiniao-v1',iterations:600000,salt:this.salts[domain],iv:b64(bytes.slice(0,12)),ciphertext:b64(bytes.slice(12))};}
 async open(password,{lazy=false,metadata,onProgress=()=>{}}={}){
  const meta=metadata||await this.metadata();this.deferred={};this.partialParts={};this.session={};
  // A legacy first migration must still inspect the full snapshot before publishing partitions.
  lazy=lazy&&(!meta.legacy.envelope||meta.states.shared.envelope&&meta.states.health.envelope);
  onProgress('正在验证家庭云密码…');this.states=meta.states;this.legacyVersion=meta.legacy.revision||0;let legacyBundle={__home_backup:1,v:1,localStorage:{},indexedDB:[]};
  const cache=new Map();const derive=async salt=>{if(!cache.has(salt))cache.set(salt,keyFor(password,salt));return cache.get(salt);};
  if(meta.legacy.envelope&&DOMAINS.some(d=>!this.states[d].envelope)){
   const e=meta.legacy.envelope,k=await derive(e.salt),manifest=await this.decrypt(e,k);
   if(!this.states.shared.envelope||!this.states.health.envelope)legacyBundle=await downloadSnapshot(manifest,k,async id=>new Uint8Array(await(await this.api('objects/'+id)).arrayBuffer()));
   else legacyBundle.localStorage=manifest.localStorage;
  }
  const parts={};
  for(const domain of DOMAINS){const state=this.states[domain],salt=state.envelope?.salt||meta.legacy.envelope?.salt||b64(crypto.getRandomValues(new Uint8Array(16)));this.salts[domain]=salt;this.keys[domain]=await derive(salt);
   if(state.envelope){const manifest=await this.decrypt(state.envelope,this.keys[domain]);if(manifest.__pic_manifest!==1)throw Error('云端索引格式不受支持');this.manifests[domain]=manifest;
    if(lazy){this.deferred[domain]=new Set(manifest.databases.map(db=>db.name));parts[domain]=domainBundle({localStorage:manifest.localStorage,indexedDB:[]},domain);}
    else{onProgress('正在加载'+({shared:'共享资料',health:'健康档案',finance:'理财资料'}[domain])+'…');parts[domain]=domainBundle(await downloadSnapshot(manifest,this.keys[domain],async id=>new Uint8Array(await(await this.api('objects/'+id)).arrayBuffer())),domain);}
   }
   else{this.manifests[domain]=null;parts[domain]=domainBundle(legacyBundle,domain);}
   this.partialParts[domain]=parts[domain];this.hashes[domain]=await this.hash(parts[domain]);
  }
  return combineDomains(parts);
 }
 pendingDatabases(){return [...new Set(Object.values(this.deferred).flatMap(names=>[...names]))];}
 needsMigration(){return ['shared','health'].some(d=>!this.states[d]?.envelope);}
 async loadDatabases(names){
  const session=this.session,loaded={__home_backup:1,v:1,localStorage:{},indexedDB:[]};
  // Publish the in-memory baseline only after every requested download succeeds.
  const updates=[];
  for(const domain of DOMAINS){const selected=new Set(names.filter(name=>this.deferred[domain]?.has(name)));if(!selected.size)continue;
   const original=this.manifests[domain],manifest={...original,localStorage:{},databases:original.databases.filter(db=>selected.has(db.name)),objects:original.objects.filter(ref=>selected.has(JSON.parse(ref.loc)[0]))};
   const bundle=domainBundle(await downloadSnapshot(manifest,this.keys[domain],async id=>new Uint8Array(await(await this.api('objects/'+id)).arrayBuffer())),domain);
   // Normalize IndexedDB schema flags and key order before establishing the saved baseline.
   const staging=new PicMemory();await staging.restore(bundle);const normalized=domainBundle(await staging.dump(),domain);
   const baseline={...this.partialParts[domain],indexedDB:[...this.partialParts[domain].indexedDB,...normalized.indexedDB]};
   updates.push({domain,selected,baseline,hash:await this.hash(baseline)});loaded.indexedDB.push(...normalized.indexedDB);
  }
  if(this.session!==session)throw Error('家庭云空间已锁定，请重新解锁');
  for(const {domain,selected,baseline,hash} of updates){this.partialParts[domain]=baseline;this.hashes[domain]=hash;for(const name of selected)this.deferred[domain].delete(name);}
  return loaded;
 }
 versions(){return Object.fromEntries(DOMAINS.map(d=>[d,this.states[d]?.revision||(d==='finance'?this.legacyVersion:0)]));}
 async hash(b){return digest(encode.encode(stableJSON(b)));}
 async verifyImport(bundle,versions){if(this.pendingDatabases().length)throw Error('请先加载完整资料，再检查备份版本');for(const domain of ['shared','health']){const hash=await this.hash(domainBundle(bundle,domain)),result=compareVersions({version:versions[domain],hash},{version:this.states[domain].revision,hash:this.hashes[domain]});if(result==='older'||result==='conflict')throw Error(domain+' 分区备份版本过期或同版本内容冲突，当前数据未替换');}}
 async commit(bundle,requestedVersions){
  for(const domain of ['shared','health']){
   const part=domainBundle(bundle,domain),hash=await this.hash(part),state=this.states[domain],deferred=this.deferred[domain]||new Set();
   if(part.indexedDB.some(db=>deferred.has(db.name)))throw Error('请先完整加载要修改的栏目，当前云端资料未替换');
   if(state.envelope&&hash===this.hashes[domain]&&(!requestedVersions||requestedVersions[domain]===state.revision))continue;
   const version=requestedVersions?.[domain]??(!state.envelope&&this.legacyVersion?Math.max(1,this.legacyVersion):state.revision+1);
   if(version<=state.revision)throw Error('备份版本不能覆盖同版本或更高版本');
   const manifest=await uploadSnapshot(part,this.keys[domain],this.manifests[domain],async(id,bytes)=>this.api('objects/'+id,{method:'PUT',headers:{'content-type':'application/octet-stream'},body:bytes}));
   // Keep unopened databases and their immutable encrypted objects byte-for-byte referenced.
   if(deferred.size){const previous=this.manifests[domain];manifest.databases.push(...previous.databases.filter(db=>deferred.has(db.name)));manifest.objects.push(...previous.objects.filter(ref=>deferred.has(JSON.parse(ref.loc)[0])));}
   const envelope=await this.encrypt(manifest,domain);
   let result;try{result=await(await this.api(domain+'-state',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({baseVersion:state.revision,version,envelope})})).json();}
   catch(error){let found;try{found=await this.get(domain);}catch{}if(found?.envelope?.ciphertext===envelope.ciphertext&&found?.envelope?.iv===envelope.iv)result=found;else throw error;}
   this.states[domain]={...result,envelope};this.manifests[domain]=manifest;this.hashes[domain]=hash;this.partialParts[domain]=part;
  }
  return this.versions();
 }
 async backup(bundle){if(this.pendingDatabases().length)throw Error('请先加载完整资料，再导出完整备份');const versions=this.versions();for(const d of ['shared','health'])if(await this.hash(domainBundle(bundle,d))!==this.hashes[d])versions[d]++;
  return {protocol:BACKUP_PROTOCOL,...bundle,backup_versions:versions};
 }
 async changedRemotely(){return (await Promise.all(DOMAINS.map(async d=>(await this.get(d)).revision!==this.states[d].revision))).some(Boolean);}
 clear(){this.session={};this.deferred={};this.partialParts={};this.keys={};this.salts={};this.hashes={};this.manifests={};}
}
