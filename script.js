import {TYPES,CHUNK,uuid,b64,bytes,seal,open,openJSON,encodeJSON,decodeJSON,makeManifest,readManifest,renameManifest,readLegacy,derive,random} from './crypto.js';
import {directoryKey,directoryRead,directoryWrite,resolveDirectoryLabel} from './directory.js?v=3.0';
const $=id=>document.getElementById(id), ROOT='obsidian-v2/', ID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OBJECT=new RegExp('^'+ROOT+'(?:index/'+ID+'/vault\\.json|data/'+ID+'/(?:items/'+ID+'\\.enc|parts/'+ID+'/[0-9]+\\.enc))$');
const index=id=>ROOT+'index/'+id+'/vault.json', base=id=>ROOT+'data/'+id+'/', item=(c,i)=>base(c)+'items/'+i+'.enc', part=(c,i,n)=>base(c)+'parts/'+i+'/'+n+'.enc';
const endpoint='https://obsidian-vault.jforfunny15.workers.dev';
let catalogKey=null, labels=new Map(), tiles=new Map(), role='lobby', lobbyToken='', lobbyExpiry=0, imageSelected=new Map();
const owner=()=>role==='owner';
const requireOwner=()=>{if(!owner())throw Error('Owner access required.')};
let token='',expiresAt=0,sessionTimer,epoch=0,controller=new AbortController(),busy=false,cursor=null,ids=[],selected=new Set(),sessions=new Map(),urls=new Set(),timer;
const status=s=>$('status').textContent=s;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const button=(label,fn,cls='secondary')=>{const b=node('button',label,cls);b.type='button';b.onclick=fn;return b};
const input=(type,placeholder='')=>{const x=node('input');x.type=type;x.placeholder=placeholder;x.autocomplete='off';return x};
const size=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':n>=1e6?(n/1e6).toFixed(2)+' MB':n>=1e3?(n/1e3).toFixed(1)+' KB':n+' B';
function activity(){clearTimeout(timer);if(token)timer=setTimeout(lock,1000*Number($('idle').value||120))}
for(const e of ['pointerdown','keydown','wheel','touchstart'])document.addEventListener(e,activity);
function guard(g){if(g!==epoch||controller.signal.aborted)throw Error('Vault locked.')}
const previewTimers=new Map(), pendingBuffers=new Set();
function clearPreview(el){if(!el)return;clearTimeout(previewTimers.get(el));previewTimers.delete(el);for(const img of el.querySelectorAll('img')){const u=img.src;img.removeAttribute('src');URL.revokeObjectURL(u);urls.delete(u)}for(const a of el.querySelectorAll('a'))a.removeAttribute('href');el.replaceChildren()}
function revoke(){document.querySelectorAll('#gallery input[type=password]').forEach(el=>el.value='');disconnectObservers();closeViewer();for(const el of [...previewTimers.keys()])clearPreview(el);for(const img of document.querySelectorAll('#gallery img')){img.removeAttribute('src')};for(const u of urls)URL.revokeObjectURL(u);urls.clear();for(const b of pendingBuffers)b.fill(0);pendingBuffers.clear()}
function clearDirectory(){document.querySelectorAll('#workspace input[type=password],#directoryPanel input[type=password]').forEach(el=>el.value='');epoch++;controller.abort();controller=new AbortController();revoke();sessions.clear();selected.clear();imageSelected.clear();labels.clear();tiles.clear();ids=[];cursor=null;$('gallery').replaceChildren();$('search').value='';$('searchInfo').textContent='';$('more').hidden=true;$('searchAll').hidden=true;$('storage').textContent='';$('legacyList').replaceChildren();$('legacy').value='';$('restore').value='';$('files').value='';$('keys').replaceChildren();$('grantLabel').value='';$('grantResult').replaceChildren();$('grantList').replaceChildren();$('accessKey').value='';$('workspace').hidden=true;$('closeDirectory').hidden=true;$('directoryState').textContent='No collections available in this session.'}
function scheduleExpiry(){clearTimeout(sessionTimer);sessionTimer=setTimeout(()=>lock('Session expired. Unlock Vault again.'),Math.max(0,Math.min(expiresAt,lobbyExpiry||expiresAt)*1000-Date.now()));activity()}

function lock(message='Vault locked. Enter your master password.') {if(typeof message!=='string')message='Vault locked. Enter your master password.';clearTimeout(timer);clearTimeout(sessionTimer);clearDirectory();expiresAt=0;lobbyExpiry=0;lobbyToken='';token='';catalogKey=null;role='lobby';$('loginPanel').hidden=false;$('directoryPanel').hidden=true;$('privacyPanel').hidden=true;$('lock').hidden=true;$('token').value='';$('connection').textContent='Disconnected';status(message);$('progress').hidden=true}
$('lock').onclick=lock;
document.addEventListener('keydown',e=>{if(e.key==='Escape'||(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='l')){if(token){e.preventDefault();lock()}}});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&token&&$('tabLock').checked)lock()});
window.addEventListener('blur',()=>{if(token&&$('focusLock').checked)lock()});
window.addEventListener('pagehide',()=>{if(token)lock()});
$('idle').onchange=activity;
$('closeDirectory').onclick=()=>{if(!lobbyToken||Date.now()>=lobbyExpiry*1000)return lock();clearDirectory();token=lobbyToken;expiresAt=lobbyExpiry;role='lobby';scheduleExpiry();status('Directory closed.')};
function progress(value){$('progress').hidden=false;$('progress').value=value}
async function task(fn){if(busy)return status('Please wait for the current operation.');busy=true;const g=epoch;try{await fn(g)}catch(e){if(g===epoch)status(e.name==='OperationError'?'Incorrect encryption key or damaged encrypted data.':e.message)}finally{busy=false;$('progress').hidden=true}}
async function api(route,method='GET',query={},body,g=epoch,retry=false){
 guard(g);if(!token)throw Error('Unlock Vault first.');
 if(Date.now()>=expiresAt*1000){lock('Session expired. Unlock Vault again.');throw Error('Session expired.')}
 const url=new URL(endpoint+route);for(const [k,v] of Object.entries(query))if(v!==null&&v!==undefined)url.searchParams.set(k,v);
 for(let attempt=0;;attempt++){
  guard(g);let r;
  try{r=await fetch(url,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':typeof body==='string'?'application/json':'application/octet-stream'}:{})},body,cache:'no-store',signal:controller.signal,redirect:'error'});}
  catch(e){if(retry&&attempt<2&&g===epoch){await new Promise(r=>setTimeout(r,500*(attempt+1)));continue}throw e}
  guard(g);
  if(r.ok)return r;
  if(r.status===401){lock('Session expired or invalid. Unlock Vault again.');throw Error('Session expired.')}
  if(retry&&attempt<2&&(r.status===429||r.status>=500)){await new Promise(r=>setTimeout(r,600*(attempt+1)));continue}
  let message='Request failed ('+r.status+')';try{message=(await r.json()).error||message}catch{};const e=Error(message);e.http=r.status;throw e;
 }
}
const get=async(name,g)=>{const raw=new Uint8Array(await (await api('/object','GET',{name},undefined,g,true)).arrayBuffer());guard(g);return raw};
const put=(name,raw,g)=>api('/object','PUT',{name},raw,g,true);
const hide=(name,g)=>api('/object','DELETE',{name},undefined,g);
const list=async(prefix,cursor,g)=>await (await api('/list','GET',{prefix,cursor},undefined,g,true)).json();
async function* all(prefix,g){let c=null;do{const page=await list(prefix,c,g);for(const f of page.files){guard(g);yield f}c=page.cursor}while(c)}
$('connect').onclick=()=>task(async g=>{
 const password=$('token').value;$('token').value='';
 if(!password)throw Error('Enter your master password.');
 $('connect').disabled=true;status('Unlocking…');
 try{
  const r=await fetch(endpoint+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password}),cache:'no-store',signal:controller.signal,redirect:'error'});
  guard(g);const v=await r.json();if(!r.ok)throw Error(v.error||'Login failed ('+r.status+').');
  if(typeof v.token!=='string'||!Number.isSafeInteger(v.expiresAt)||v.expiresAt*1000<=Date.now())throw Error('Invalid session response.');
  if(v.role!=='lobby')throw Error('Deploy the V3 Worker before using this website.');
  lobbyToken=token=v.token;lobbyExpiry=expiresAt=v.expiresAt;role='lobby';scheduleExpiry();
  const key=await directoryKey(password,endpoint);guard(g);catalogKey=key;
  $('loginPanel').hidden=true;$('directoryPanel').hidden=false;$('privacyPanel').hidden=false;$('lock').hidden=false;status('Signed in. No directory is open.');
 }catch(e){if(g===epoch){$('directoryPanel').hidden=true;$('privacyPanel').hidden=true;token='';lobbyToken='';lobbyExpiry=0;catalogKey=null;labels.clear();tiles.clear();$('gallery').replaceChildren();expiresAt=0;clearTimeout(timer);clearTimeout(sessionTimer);$('connection').textContent='Disconnected';$('loginPanel').hidden=false;$('workspace').hidden=true;$('lock').hidden=true;throw e}}
 finally{$('connect').disabled=false}
});
$('token').addEventListener('keydown',e=>{if(e.key==='Enter'){$('connect').click();e.preventDefault()}});
$('access').onclick=()=>task(async g=>{
 const key=$('accessKey').value;$('accessKey').value='';if(!key)throw Error('Enter a directory access key.');
 const r=await fetch(endpoint+'/access',{method:'POST',headers:{Authorization:'Bearer '+lobbyToken,'Content-Type':'application/json'},body:JSON.stringify({key}),cache:'no-store',signal:controller.signal,redirect:'error'});
 const v=await r.json();guard(g);if(!r.ok)throw Error(v.error||'Access denied.');
 if(!['owner','reader'].includes(v.role)||typeof v.token!=='string'||!Number.isSafeInteger(v.expiresAt))throw Error('Invalid directory session.');
 // Do not retain content from a previously authorized directory.
 clearDirectory();g=epoch;token=v.token;role=v.role;expiresAt=v.expiresAt;scheduleExpiry();
 document.querySelectorAll('.owner-only').forEach(el=>el.hidden=!owner());
 $('workspace').hidden=false;$('closeDirectory').hidden=false;$('directoryState').textContent=owner()?'Owner directory open.':'Read-only directory open.';$('connection').textContent='Connected to private B2 storage';
 try{await refresh(g);guard(g);status('Directory opened. Collection keys are still required.')}catch(e){if(g===epoch)status(e.message)}
});
$('accessKey').addEventListener('keydown',e=>{if(e.key==='Enter')$('access').click()});
function updateTile(cid){
 const t=tiles.get(cid);if(!t)return;
 const meta=labels.get(cid), unlocked=sessions.has(cid);
 t.title.textContent=meta?.name||'Unnamed collection '+cid.slice(0,8);
 t.state.textContent=(meta?(meta.kind==='group'?'Group':meta.kind==='single'?'Image':'Collection'):'Name not registered')+' · '+(unlocked?'Unlocked':'Locked')+' · '+cid.slice(0,8);
 t.pick.setAttribute('aria-label','Select '+t.title.textContent);
 t.unlock.hidden=unlocked;t.pass.hidden=unlocked;t.relock.hidden=!unlocked;t.rename.hidden=!owner();t.rename.textContent=meta?'Rename display name':'Name collection';
}
function setLabel(cid,meta,filter=true){labels.set(cid,{name:meta.name,kind:meta.kind,...(meta.manual===true?{manual:true}:{})});updateTile(cid);if(filter)filterCollections()}
function filterCollections(){
 const query=$('search').value.trim().toLocaleLowerCase();let count=0;
 for(const [cid,t] of tiles){const name=labels.get(cid)?.name||'';const visible=!query||name.toLocaleLowerCase().includes(query)||cid.includes(query);t.tile.hidden=!visible;if(visible)count++;else{selected.delete(cid);t.pick.checked=false;for(const [k,v] of imageSelected)if(v.cid===cid)imageSelected.delete(k);t.tile.querySelectorAll('.image-select').forEach(x=>x.checked=false);for(const el of t.tile.querySelectorAll('.preview'))clearPreview(el)}}
 $('searchInfo').textContent=count+' of '+ids.length+' loaded'+(cursor?' · more available':'');
 $('searchAll').hidden=!cursor;
}
$('search').oninput=filterCollections;
$('search').addEventListener('keydown',e=>{if(e.key==='Enter'&&cursor){e.preventDefault();$('searchAll').click()}});
$('searchAll').onclick=()=>task(async g=>{while(cursor){status('Searching collection names…');await nextPage(g)}status('All collection names loaded.');});
async function refresh(g){imageSelected.clear();sessions.clear();labels.clear();tiles.clear();revoke();selected.clear();ids=[];$('gallery').replaceChildren();cursor=null;await nextPage(g)}
async function nextPage(g){
 const page=await list(ROOT+'index/',cursor,g);guard(g);const pending=[];
 for(const f of page.files){const id=f.name.split('/')[2];if(!ids.includes(id)){ids.push(id);renderTile(id);pending.push(id)}}cursor=page.cursor;$('more').hidden=!cursor;if(!ids.length)$('gallery').append(node('p','No encrypted collections yet.','muted'));
 // Read a small number of encrypted manifests concurrently; leave the ID fallback if a name cannot be read.
 for(let i=0;i<pending.length;i+=5){
  await Promise.all(pending.slice(i,i+5).map(async cid=>{try{const key=catalogKey,raw=await get(index(cid),g),meta=await directoryRead(key,index(cid),raw);guard(g);if(meta)setLabel(cid,meta,false)}catch(e){guard(g)}}));guard(g);
 }
 filterCollections();
}
$('more').onclick=()=>task(nextPage);$('refresh').onclick=()=>task(async g=>{await refresh(g);status('Gallery refreshed. Collection names visible; images locked.')});
$('usage').onclick=()=>task(async g=>{let total=0,count=0;for await(const f of all(ROOT,g)){total+=f.size;count++} $('storage').textContent=size(total)+' current encrypted data · '+count+' objects. Older versions and other bucket data are not included.'});
function fields(){const files=[...$('files').files],group=$('mode').value==='group',w=$('keys');w.replaceChildren();if(!files.length)return;for(const f of group?[null]:files){const wrap=node('div',undefined,'file-field'),name=input('text',group?'Group name':'Image name'),pass=input('password','At least 20 characters');name.className='name';pass.className='pass';name.value=group?'':f.name;wrap.append(node('label',group?'Group name':'Image name'),name,node('label','Encryption key'),pass);w.append(wrap)}if(group){for(const f of files){const wrap=node('div',undefined,'file-field'),extra=input('password','Optional separate image key (20+ characters)');extra.className='extra';wrap.append(node('label',f.name+' — optional extra image key'),extra);w.append(wrap)}}}
$('files').onchange=$('mode').onchange=fields;
async function uploadImage(cid,key,file,name,g,onProgress,extraPass='',padding=false){
 if(!TYPES.has(file.type)||!file.size)throw Error('Unsupported or empty image: '+file.name);
 const iid=uuid(),count=Math.ceil(file.size/CHUNK),salt=extraPass?random(16):null,imageKey=salt?await derive(extraPass,salt):key;
 for(let i=0;i<count;i++){guard(g);const p=part(cid,iid,i),raw=new Uint8Array(await file.slice(i*CHUNK,(i+1)*CHUNK).arrayBuffer());let block=raw;pendingBuffers.add(raw);try{guard(g);if(padding&&raw.length<CHUNK){block=new Uint8Array(CHUNK);block.set(raw);pendingBuffers.add(block)}await put(p,await seal(imageKey,p,block),g)}finally{raw.fill(0);pendingBuffers.delete(raw);if(block!==raw){block.fill(0);pendingBuffers.delete(block)}}onProgress(Math.min(file.size,(i+1)*CHUNK))}
 const p=item(cid,iid);await put(p,await seal(key,p,encodeJSON({name,type:file.type,size:file.size,count,created:Date.now(),...(salt?{extraSalt:b64(salt)}:{}),...(padding?{padded:true}:{})})),g);
}
async function createCollection(files,name,pass,kind,g,done){
 const cid=uuid(),p=index(cid),m=await makeManifest(p,pass,kind,name);
 guard(g);let n=0;for(const f of files){await uploadImage(cid,m.key,f.file,f.name,g,x=>done(n+x),f.extraPass||'',f.padding||false);n+=f.file.size}
 // Publish only after all item metadata and chunks have been uploaded.
 const raw=await directoryWrite(catalogKey,p,m.raw,{kind,name});await put(p,raw,g);return cid;
}
$('save').onclick=()=>task(async g=>{
 requireOwner();if(!token)throw Error('Connect storage first.');
 const files=[...$('files').files],group=$('mode').value==='group',names=[...document.querySelectorAll('#keys .name')].map(x=>x.value.trim()),passes=[...document.querySelectorAll('#keys .pass')].map(x=>x.value);
 if(!files.length||names.some(n=>!n)||passes.some(p=>p.length<20)||passes.length!==(group?1:files.length))throw Error('Choose images, names and keys of at least 20 characters.');
 if(files.some(f=>!TYPES.has(f.type)||!f.size))throw Error('Unsupported or empty image.');
 document.querySelectorAll('#keys .pass').forEach(x=>x.value='');
 const extras=[...document.querySelectorAll('#keys .extra')].map(x=>x.value);if(extras.some(x=>x&&x.length<20))throw Error('Extra image keys must contain at least 20 characters.');document.querySelectorAll('#keys .extra').forEach(x=>x.value='');const padding=$('padding').checked;const total=files.reduce((a,f)=>a+f.size,0);let n=0;
 if(group){status('Encrypting and uploading group…');await createCollection(files.map((f,i)=>({file:f,name:f.name,extraPass:extras[i],padding})),names[0],passes[0],'group',g,x=>progress(x/total))}
 else for(let i=0;i<files.length;i++){status('Uploading '+(i+1)+' / '+files.length+'…');const f=files[i];await createCollection([{file:f,name:names[i],padding}],names[i],passes[i],'single',g,x=>progress((n+x)/total));n+=f.size}
 guard(g);$('files').value='';fields();await refresh(g);status('Encrypted upload saved to Backblaze.');
});
function renderTile(cid){
 const tile=node('article',undefined,'tile'),pick=input('checkbox'),title=node('h3'),state=node('p',undefined,'muted'),pass=input('password','Encryption key'),out=node('div');
 pick.className='entry-select';pick.onchange=()=>pick.checked?selected.add(cid):selected.delete(cid);
 const unlock=button('Unlock',()=>task(async g=>{
  const p=pass.value;pass.value='';const path=index(cid),raw=await get(path,g),s=await readManifest(path,p,raw);guard(g);
  const current=await directoryRead(catalogKey,path,raw);guard(g);
  const label=resolveDirectoryLabel(current,s.meta);sessions.set(cid,s);setLabel(cid,label);let notice='';
  // Keep a master-selected display name, registering the true collection type after unlock.
  if(owner()&&(!current||current.name!==label.name||current.kind!==label.kind||Boolean(current.manual)!==Boolean(label.manual))){
   try{const updated=await directoryWrite(catalogKey,path,raw,label);await put(path,updated,g);notice=' Name registered securely.'}
   catch(e){guard(g);notice=' Name could not be saved. Lock this collection and unlock it again to retry.'}
  }
  await renderItems(cid,tile,out,title,s,g);guard(g);status('Collection unlocked.'+notice);
 }));
 const relock=button('Lock',()=>{if(busy)return status('Wait or lock all to cancel.');sessions.delete(cid);if(out._observer){out._observer.disconnect();observers.delete(out._observer)}closeViewer();for(const el of out.querySelectorAll('.preview'))clearPreview(el);out.querySelectorAll('input[type=password]').forEach(el=>el.value='');out.replaceChildren();for(const [k,v] of imageSelected)if(v.cid===cid)imageSelected.delete(k);updateTile(cid);pass.value=''});
 const rename=button('Name collection',()=>task(async g=>{
  const path=index(cid),raw=await get(path,g),current=await directoryRead(catalogKey,path,raw);guard(g);
  const name=prompt(current?'Rename collection display name':'Name this collection',current?.name||labels.get(cid)?.name||'')?.trim();
  if(!name)return;
  if(name.length>512)throw Error('Use a collection display name of 512 characters or fewer.');
  const meta={name,kind:sessions.get(cid)?.meta.kind||current?.kind||'unknown',manual:true};
  await put(path,await directoryWrite(catalogKey,path,raw,meta),g);guard(g);
  setLabel(cid,meta);status('Collection display name saved. Image encryption and filenames are unchanged.');
 }));
 pass.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();unlock.click()}});
 tile.append(pick,title,state,rename,pass,unlock,relock);if(owner())tile.append(button('Delete',()=>task(g=>deleteCollections([cid],g)),'danger'));else{pick.hidden=true;rename.hidden=true}tile.append(out);$('gallery').append(tile);
 tiles.set(cid,{tile,pick,title,state,pass,unlock,relock,rename});updateTile(cid);
}
async function renameCollection(cid,s,name,g){
 const path=index(cid),raw=await renameManifest(path,s,name);
 await put(path,await directoryWrite(catalogKey,path,raw,{...s.meta,name}),g);guard(g);
 s.meta.name=name;setLabel(cid,s.meta);
}
async function readItem(cid,iid,key,g){const p=item(cid,iid),m=await openJSON(key,p,await get(p,g));if(!TYPES.has(m.type)||typeof m.name!=='string'||!Number.isSafeInteger(m.size)||m.size<=0||m.count!==Math.ceil(m.size/CHUNK)||(m.extraSalt&&typeof m.extraSalt!=='string'))throw Error('Invalid image metadata.');return m}
let activeViewer=null, slideTimer=null,viewerSeq=0;
const observers=new Set();
function disconnectObservers(){for(const o of observers)o.disconnect();observers.clear()}
function closeViewer(){viewerSeq++;clearInterval(slideTimer);slideTimer=null;activeViewer=null;$('slidePhoto').textContent='Slideshow';clearPreview($('viewerImage'));$('viewerCaption').textContent='';$('viewerImage').classList.remove('zoomed');if($('viewer').open)$('viewer').close();if(document.fullscreenElement=== $('viewer'))document.exitFullscreen?.().catch(()=>{})}
$('viewerClose').onclick=closeViewer;
$('viewer').addEventListener('cancel',e=>{e.preventDefault();closeViewer()});
function downloadFrom(el){const a=el.querySelector('a');if(a)a.click()}
$('downloadPhoto').onclick=()=>downloadFrom($('viewerImage'));
$('zoomPhoto').onclick=()=>$('viewerImage').classList.toggle('zoomed');
$('fullPhoto').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});else $('viewer').requestFullscreen?.().catch(()=>status('Fullscreen is unavailable.'))};
function navPhoto(delta){if(!activeViewer)return;const {entries,i}=activeViewer,n=(i+delta+entries.length)%entries.length;task(g=>showViewer(entries,n,g))}
$('prevPhoto').onclick=()=>navPhoto(-1);$('nextPhoto').onclick=()=>navPhoto(1);
$('slidePhoto').onclick=()=>{if(slideTimer){clearInterval(slideTimer);slideTimer=null;$('slidePhoto').textContent='Slideshow'}else{slideTimer=setInterval(()=>{if(!busy)navPhoto(1)},5000);$('slidePhoto').textContent='Stop slideshow'}};
$('viewer').addEventListener('keydown',e=>{if(e.key==='ArrowLeft')navPhoto(-1);if(e.key==='ArrowRight')navPhoto(1)});
let touchStart=0;$('viewerImage').addEventListener('touchstart',e=>{touchStart=e.changedTouches[0].clientX},{passive:true});$('viewerImage').addEventListener('touchend',e=>{const d=e.changedTouches[0].clientX-touchStart;if(Math.abs(d)>55)navPhoto(d<0?1:-1)},{passive:true});
async function decryptImage(e,g){
 const {cid,iid,s,m}=e;let key=s.key;
 if(m.extraSalt){const pass=e.extra.value;e.extra.value='';if(!pass)throw Error('Enter the separate image key before viewing.');key=await derive(pass,bytes(m.extraSalt))}
 const chunks=[];let n=0;
 try{
 for(let i=0;i<m.count;i++){const p=part(cid,iid,i),raw=await open(key,p,await get(p,g));chunks.push(raw);pendingBuffers.add(raw);guard(g);const expected=Math.min(CHUNK,m.size-n);if(raw.length!==(m.padded?CHUNK:expected))throw Error('Image block length mismatch.');n+=expected;progress(n/m.size)}
 guard(g);if(n!==m.size)throw Error('Image length mismatch.');
 // Blob snapshots bytes; zero mutable buffers immediately after creating it.
 return new Blob(chunks.map((c,i)=>c.subarray(0,Math.min(CHUNK,m.size-i*CHUNK))),{type:m.type});
 }finally{for(const c of chunks){c.fill(0);pendingBuffers.delete(c)}}
}
function renderBlob(el,blob,name,blur=false){
 clearPreview(el);const u=URL.createObjectURL(blob);urls.add(u);const img=node('img');img.src=u;img.alt=name;img.draggable=false;if(blur){img.className='blurred';img.onclick=()=>img.classList.toggle('blurred')}
 const a=node('a','Download');a.href=u;a.download=name;el.replaceChildren(img,a)
}
async function showViewer(entries,i,g){
 const e=entries[i],seq=++viewerSeq;clearPreview($('viewerImage'));activeViewer={entries,i};if(!$('viewer').open)$('viewer').showModal();$('viewerCaption').textContent='Loading…';
 try{const blob=await decryptImage(e,g);guard(g);if(seq!==viewerSeq||!$('viewer').open)return;renderBlob($('viewerImage'),blob,e.m.name);$('viewerCaption').textContent=e.m.name+' · '+(i+1)+' / '+entries.length}catch(err){if(seq===viewerSeq)$('viewerCaption').textContent=err.name==='OperationError'?'Incorrect image key or damaged data.':err.message;throw err}
}
async function renderItems(cid,tile,out,title,s,g){
 closeViewer();for(const p of out.querySelectorAll('.preview'))clearPreview(p);if(out._observer){out._observer.disconnect();observers.delete(out._observer)}
 out.replaceChildren();out.append(node('small',s.meta.kind==='group'?'Group':'Individual image'));
 if(s.meta.kind==='group'&&owner()){
  out.append(button('Rename group',()=>task(async gen=>{const name=prompt('New group name',labels.get(cid)?.name||s.meta.name)?.trim();if(!name)return;await renameCollection(cid,s,name,gen);status('Group renamed.')})));
  const add=input('file'),extraBox=node('div'),pad=input('checkbox');add.multiple=true;add.accept=[...TYPES].join(',');pad.className='inline-check';add.onchange=()=>{extraBox.replaceChildren();for(const f of add.files){const p=input('password','Optional extra key (20+ characters)');p.className='add-extra';extraBox.append(node('label',f.name),p)}};
  const padLabel=node('label','Pad final encrypted block');padLabel.prepend(pad);
  out.append(node('p','Add images to this group'),add,extraBox,padLabel,button('Add images',()=>task(async gen=>{const files=[...add.files],extras=[...extraBox.querySelectorAll('input')].map(x=>x.value);if(!files.length)throw Error('Choose images.');if(extras.some(x=>x&&x.length<20))throw Error('Extra image keys require 20 characters.');extraBox.querySelectorAll('input').forEach(x=>x.value='');const total=files.reduce((a,f)=>a+f.size,0);let n=0;for(let i=0;i<files.length;i++){const f=files[i];await uploadImage(cid,s.key,f,f.name,gen,x=>progress((n+x)/total),extras[i]||'',pad.checked);n+=f.size}await renderItems(cid,tile,out,title,s,gen);status('Images added.')})));
 }
 const controls=node('div',undefined,'photo-controls'),items=node('div',undefined,'photo-layout grid density-2'),entries=[];
 function select(values,selected){const el=node('select');for(const [v,l] of values){const o=node('option',l);o.value=v;el.append(o)}el.value=selected;return el}
 const layout=select([['grid','Grid'],['horizontal','Horizontal'],['vertical','Vertical'],['masonry','Masonry']],'grid'),mode=select([['private','Private — click to view'],['normal','Normal — visible photos'],['blur','Blurred previews'],['temporary','Temporary — auto hide'],['hold','Hold to view'],['maximum','Maximum — one preview']],'private'),duration=select([['5','5 seconds'],['15','15 seconds'],['30','30 seconds']],'15'),density=select([['1','Small'],['2','Medium'],['3','Large']],'2'),sort=select([['custom','Custom order'],['name','Name'],['date','Date added'],['size','Size']],'custom');
 function labelled(label,el){const l=node('label',label);l.append(el);return l}
 controls.append(labelled('Layout',layout),labelled('Preview privacy',mode),labelled('Temporary duration',duration),labelled('Photo size',density),labelled('Sort loaded photos',sort));
 const groupSearch=input('search','Search loaded image names');groupSearch.oninput=()=>{const q=groupSearch.value.toLowerCase();for(const e of entries)e.row.hidden=!e.m.name.toLowerCase().includes(q)};
 out.append(controls,groupSearch,button('Hide all previews',()=>{for(const e of entries)hidePreview(e);closeViewer()}),button('Open photo viewer',()=>task(async gen=>{if(['hold','temporary','maximum'].includes(mode.value))throw Error('Switch to Private or Normal mode to open the viewer.');const shown=entries.filter(e=>!e.row.hidden);if(!shown.length)throw Error('No photos loaded.');await showViewer(shown,0,gen)})),items);
 function hidePreview(e){e.seq++;clearPreview(e.preview)}
 function reorder(){const cmp=sort.value==='name'?(a,b)=>a.m.name.localeCompare(b.m.name):sort.value==='size'?(a,b)=>a.m.size-b.m.size:sort.value==='date'?(a,b)=>(b.m.created||0)-(a.m.created||0):(a,b)=>(a.m.order??Number.MAX_SAFE_INTEGER)-(b.m.order??Number.MAX_SAFE_INTEGER);entries.sort(cmp);for(const e of entries)items.append(e.row)}
 sort.onchange=reorder;
 layout.onchange=density.onchange=()=>{items.className='photo-layout '+layout.value+' density-'+density.value};
 async function reveal(e,gen,auto=false){if(mode.value==='maximum')for(const other of entries)if(other!==e)hidePreview(other);const seq=++e.seq;const blob=await decryptImage(e,gen);guard(gen);if(e.seq!==seq||!e.row.isConnected)return;renderBlob(e.preview,blob,e.m.name,mode.value==='blur');if(mode.value==='temporary')previewTimers.set(e.preview,setTimeout(()=>hidePreview(e),Number(duration.value)*1000));if(auto&&!e.visible)hidePreview(e)}
 // Normal/blur mode only: fetch when an item enters the viewport; release when it leaves.
 const queue=new Set();let draining=false;
 async function drain(){if(draining)return;draining=true;try{while(queue.size&&out.isConnected&&sessions.get(cid)===s){const e=queue.values().next().value;queue.delete(e);if(!e.visible||e.m.extraSalt||!['normal','blur'].includes(mode.value)||e.preview.querySelector('img'))continue;while(busy&&out.isConnected&&sessions.get(cid)===s)await new Promise(r=>setTimeout(r,200));if(!out.isConnected||sessions.get(cid)!==s||!e.visible||!['normal','blur'].includes(mode.value))continue;await task(gen=>reveal(e,gen,true))}}finally{draining=false}}
 const observer=new IntersectionObserver(changes=>{for(const ch of changes){const e=entries.find(x=>x.row===ch.target);if(!e)continue;e.visible=ch.isIntersecting;if(!e.visible&&!['private','hold','temporary','maximum'].includes(mode.value)){queue.delete(e);hidePreview(e)}else if(e.visible&&['normal','blur'].includes(mode.value)){queue.add(e)}}void drain()},{rootMargin:'0px'});
 out._observer=observer;observers.add(observer);
 mode.onchange=()=>{closeViewer();for(const e of entries){hidePreview(e);if(e.visible&&['normal','blur'].includes(mode.value))queue.add(e)}void drain()};
 async function saveOrder(gen){requireOwner();for(let i=0;i<entries.length;i++){const e=entries[i];e.m.order=i;const p=item(cid,e.iid);await put(p,await seal(s.key,p,encodeJSON(e.m)),gen)}sort.value='custom';reorder();status('Loaded photo order saved.')}
 function render(e,gen){const {m,iid,row,extra,preview}=e;const label=node('strong',m.name);const pick=input('checkbox');pick.className='image-select';pick.checked=imageSelected.has(cid+'/'+iid);pick.hidden=!owner();pick.setAttribute('aria-label','Select image '+m.name);pick.onchange=()=>{if(pick.checked)imageSelected.set(cid+'/'+iid,{cid,iid});else imageSelected.delete(cid+'/'+iid)};
 row.append(pick,label,node('small',size(m.size)+(m.extraSalt?' · Separate image key':'')),preview);
 if(m.extraSalt)row.append(extra);
 const show=button('View / hide',()=>{if(mode.value==='hold')return;if(preview.querySelector('img')){hidePreview(e);return}task(gen=>reveal(e,gen))});
 show.addEventListener('pointerdown',ev=>{if(mode.value==='hold'){ev.preventDefault();show.setPointerCapture?.(ev.pointerId);task(gen=>reveal(e,gen))}});for(const evt of ['pointerup','pointercancel','lostpointercapture'])show.addEventListener(evt,()=>{if(mode.value==='hold')hidePreview(e)});
 show.addEventListener('keydown',ev=>{if(mode.value==='hold'&&[' ','Enter'].includes(ev.key)&&!ev.repeat){ev.preventDefault();task(gen=>reveal(e,gen))}});show.addEventListener('keyup',ev=>{if(mode.value==='hold'&&[' ','Enter'].includes(ev.key)){ev.preventDefault();hidePreview(e)}});
 row.append(show,button('Fullscreen viewer',()=>task(gen=>{if(['hold','temporary','maximum'].includes(mode.value))throw Error('Switch to Private or Normal mode to open the viewer.');const shown=entries.filter(x=>!x.row.hidden);return showViewer(shown,shown.indexOf(e),gen)})));
 if(owner()){
 row.append(button('Rename',()=>task(async gen=>{const name=prompt('New image name',m.name)?.trim();if(!name)return;const p=item(cid,iid);await put(p,await seal(s.key,p,encodeJSON({...m,name})),gen);m.name=name;label.textContent=name;if(s.meta.kind==='single')await renameCollection(cid,s,name,gen);const a=preview.querySelector('a');if(a)a.download=name;status('Image renamed.')})),
 button('Delete',()=>task(async gen=>{if(s.meta.kind==='single')return deleteCollections([cid],gen);if(!confirm('Delete this image from the group? Old B2 versions may remain.'))return;await hide(item(cid,iid),gen);for await(const f of all(base(cid)+'parts/'+iid+'/',gen))await hide(f.name,gen);hidePreview(e);observer.unobserve(row);entries.splice(entries.indexOf(e),1);imageSelected.delete(cid+'/'+iid);row.remove();status('Image removed.')}),'danger'));
 const up=button('↑',()=>task(async gen=>{const j=entries.indexOf(e);if(j>0){[entries[j-1],entries[j]]=[entries[j],entries[j-1]];await saveOrder(gen)}})),down=button('↓',()=>task(async gen=>{const j=entries.indexOf(e);if(j<entries.length-1){[entries[j],entries[j+1]]=[entries[j+1],entries[j]];await saveOrder(gen)}}));row.append(up,down);
 row.draggable=true;row.addEventListener('dragstart',ev=>ev.dataTransfer.setData('text/plain',iid));row.addEventListener('dragover',ev=>ev.preventDefault());row.addEventListener('drop',ev=>{ev.preventDefault();const from=entries.find(x=>x.iid===ev.dataTransfer.getData('text/plain'));if(!from||from===e)return;task(async gen=>{entries.splice(entries.indexOf(from),1);entries.splice(entries.indexOf(e),0,from);await saveOrder(gen)})});
 }
 observer.observe(row)
 }
 let next=null;const more=button('Load more photos',()=>task(page));async function page(gen){ const v=await list(base(cid)+'items/',next,gen);for(const f of v.files){const iid=f.name.split('/').pop().slice(0,-4);if(entries.some(e=>e.iid===iid))continue;const row=node('div','Loading encrypted metadata…','item photo-item');items.append(row);try{const m=await readItem(cid,iid,s.key,gen);guard(gen);if(m.extraSalt&&bytes(m.extraSalt).length!==16)throw Error('Invalid extra key salt.');row.replaceChildren();const e={cid,iid,s,m,row,extra:input('password','Separate image key'),preview:node('div',undefined,'preview'),seq:0,visible:false};entries.push(e);render(e,gen)}catch(err){guard(gen);row.textContent='Unable to read image metadata.'}}next=v.cursor;more.hidden=!next;reorder()}
 out.append(more);await page(g)
}
async function deleteCollections(target,g){
 if(!target.length)throw Error('Select collections first.');if(!confirm('Delete '+target.length+' collection(s) and their images? Older B2 versions may remain.'))return;
 for(const id of target){await hide(index(id),g);for await(const f of all(base(id),g))await hide(f.name,g)}
 await refresh(g);status('Selected collections deleted.');
}
$('selectAll').onclick=()=>{selected.clear();for(const [cid,t] of tiles){t.pick.checked=!t.tile.hidden;if(t.pick.checked)selected.add(cid)}};
$('clearSelection').onclick=()=>{selected.clear();imageSelected.clear();document.querySelectorAll('.image-select').forEach(x=>x.checked=false);document.querySelectorAll('.entry-select').forEach(x=>x.checked=false)};
$('deleteSelected').onclick=()=>task(g=>deleteCollections([...selected],g));
$('legacy').onchange=()=>task(async g=>{
 const file=$('legacy').files[0];if(!file)return;const legacy=JSON.parse(await file.text());guard(g);if(legacy.version!==1||!Array.isArray(legacy.entries))throw Error('Choose a valid V1 vault.json.');
 const list=$('legacyList');list.replaceChildren();for(const e of legacy.entries){const row=node('div',undefined,'legacy-row'),name=input('text','Enter collection name (optional)'),pass=input('password','Existing encryption key');row.append(node('strong',(e.group?'Group ':'Image ')+String(e.id).slice(0,8)),node('label','Name this collection'),name,node('label','Original encryption key'),pass,button('Migrate entry',()=>task(async gen=>{
 const p=pass.value;pass.value='';const files=await readLegacy(e,p);guard(gen);if(!files.length)throw Error('Empty legacy entry.');
 const label=name.value.trim()||(e.group?'Imported group':files[0].name),total=files.reduce((a,f)=>a+f.size,0);await createCollection(files.map(f=>({file:f,name:f.name})),label,p,e.group?'group':'single',gen,x=>progress(x/total));row.replaceChildren(node('p','Migrated successfully.'));await refresh(gen);status('Legacy entry migrated. Original file unchanged.');
 })));list.append(row)}status('Loaded '+legacy.entries.length+' legacy entries. Enter each existing key to migrate.');
});
$('backup').onclick=()=>task(async g=>{
 requireOwner();if(!token)throw Error('Connect storage first.');
 let writer=null,parts=[];if('showSaveFilePicker'in window){try{const h=await window.showSaveFilePicker({suggestedName:'obsidian-v2-backup.ndjson',types:[{description:'Encrypted backup',accept:{'application/x-ndjson':['.ndjson']}}]});writer=await h.createWritable()}catch(e){if(e.name==='AbortError')return;throw e}}
 const write=async obj=>{const line=JSON.stringify(obj)+'\n';if(writer)await writer.write(line);else parts.push(line)};
 try{await write({format:'obsidian-v2-backup',version:2});let n=0;for await(const f of all(ROOT,g)){await write({name:f.name,data:b64(await get(f.name,g))});status('Backing up '+(++n)+' encrypted objects…')}guard(g);
 if(writer)await writer.close();else{const u=URL.createObjectURL(new Blob(parts,{type:'application/x-ndjson'})),a=node('a');a.href=u;a.download='obsidian-v2-backup.ndjson';a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}status('Encrypted backup exported. Keep your encryption keys.');
 }catch(e){if(writer)await writer.abort().catch(()=>{});throw e}
});
async function* lines(file){const reader=file.stream().pipeThrough(new TextDecoderStream()).getReader();let pending='';try{for(;;){const {value,done}=await reader.read();if(done)break;pending+=value;let i;while((i=pending.indexOf('\n'))>=0){yield pending.slice(0,i);pending=pending.slice(i+1)}}if(pending.trim())yield pending}finally{await reader.cancel().catch(()=>{})}}
$('restore').onchange=()=>task(async g=>{
 const file=$('restore').files[0];if(!file)return;requireOwner();if(!token)throw Error('Connect storage first.');if(!confirm('Restore this encrypted backup? Matching object IDs will be overwritten. Use an empty bucket for safest restoration.'))return;
 let first=true,n=0;for await(const line of lines(file)){if(!line.trim())continue;const v=JSON.parse(line);if(first){first=false;if(v.format!=='obsidian-v2-backup'||v.version!==2)throw Error('Invalid backup format.');continue}if(!OBJECT.test(v.name)||typeof v.data!=='string')throw Error('Invalid backup object.');await put(v.name,bytes(v.data),g);status('Restoring encrypted object '+(++n)+'…')}if(first||!n)throw Error('Empty backup.');$('restore').value='';await refresh(g);status('Backup restored. Unlock with the original encryption keys.');
});
activity();
$('createGrant').onclick=()=>task(async g=>{
 requireOwner();const scopes=[...selected].map(cid=>({cid,iid:null})).concat([...imageSelected.values()]);if(!scopes.length)throw Error('Select collections or individual image checkboxes first.');
 const result=await (await api('/grants','POST',{},JSON.stringify({label:$('grantLabel').value,scopes}),g)).json();guard(g);
 const secret=input('password');secret.value=result.key;secret.readOnly=true;const box=$('grantResult');box.replaceChildren(node('p','Save this generated access key now. It is not recoverable later.'),secret,button('Show / hide',()=>{secret.type=secret.type==='password'?'text':'password'}),button('Copy key',async()=>{try{await navigator.clipboard.writeText(secret.value);status('Key copied. Clear your system clipboard after storing it securely.')}catch{status('Clipboard unavailable. Select and copy the key manually.')}}),button('Dismiss',()=>{secret.value='';box.replaceChildren()}));status('Read-only access key created.');
});
$('listGrants').onclick=()=>task(async g=>{
 requireOwner();const box=$('grantList');box.replaceChildren();let cursor=null;
 do{const v=await (await api('/grants','GET',{cursor},undefined,g)).json();guard(g);for(const grant of v.grants){const row=node('div',undefined,'file-field');row.append(node('strong',grant.label),node('p',grant.scopes.length+' assigned collection/image permissions'),button('Revoke key',()=>task(async gen=>{if(!confirm('Revoke this access key? Existing reader sessions will lose access on their next request.'))return;await api('/grants','DELETE',{id:grant.id},undefined,gen);row.remove();status('Access key revoked.')}),'danger'));box.append(row)}cursor=v.cursor}while(cursor);
 if(!box.children.length)box.append(node('p','No access keys created.'));
});
