import {TYPES,CHUNK,uuid,b64,bytes,seal,open,encodeJSON,decodeJSON,makeManifest,readManifest,renameManifest,readLegacy} from './crypto.js';
import {directoryKey,directoryRead,directoryWrite,resolveDirectoryLabel} from './directory.js?v=2.3';
const $=id=>document.getElementById(id), ROOT='obsidian-v2/', ID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OBJECT=new RegExp('^'+ROOT+'(?:index/'+ID+'/vault\\.json|data/'+ID+'/(?:items/'+ID+'\\.enc|parts/'+ID+'/[0-9]+\\.enc))$');
const index=id=>ROOT+'index/'+id+'/vault.json', base=id=>ROOT+'data/'+id+'/', item=(c,i)=>base(c)+'items/'+i+'.enc', part=(c,i,n)=>base(c)+'parts/'+i+'/'+n+'.enc';
const endpoint='https://obsidian-vault.jforfunny15.workers.dev';
let catalogKey=null, labels=new Map(), tiles=new Map();
let token='',expiresAt=0,sessionTimer,epoch=0,controller=new AbortController(),busy=false,cursor=null,ids=[],selected=new Set(),sessions=new Map(),urls=new Set(),timer;
const status=s=>$('status').textContent=s;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const button=(label,fn,cls='secondary')=>{const b=node('button',label,cls);b.type='button';b.onclick=fn;return b};
const input=(type,placeholder='')=>{const x=node('input');x.type=type;x.placeholder=placeholder;x.autocomplete='off';return x};
const size=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':n>=1e6?(n/1e6).toFixed(2)+' MB':n>=1e3?(n/1e3).toFixed(1)+' KB':n+' B';
function activity(){clearTimeout(timer);if(token)timer=setTimeout(lock,120000)}
for(const e of ['pointerdown','keydown'])document.addEventListener(e,activity);
function guard(g){if(g!==epoch||controller.signal.aborted)throw Error('Vault locked.')}
function revoke(){for(const u of urls)URL.revokeObjectURL(u);urls.clear()}
function lock(message='Vault locked. Enter your master password.') {if(typeof message!=='string')message='Vault locked. Enter your master password.';clearTimeout(timer);clearTimeout(sessionTimer);expiresAt=0;$('loginPanel').hidden=false;$('workspace').hidden=true;$('lock').hidden=true;epoch++;controller.abort();controller=new AbortController();token='';catalogKey=null;labels.clear();tiles.clear();$('search').value='';$('searchInfo').textContent='';$('searchAll').hidden=true;sessions.clear();selected.clear();ids=[];cursor=null;revoke();$('gallery').replaceChildren();$('legacyList').replaceChildren();$('legacy').value='';$('restore').value='';$('files').value='';$('keys').replaceChildren();$('token').value='';$('connection').textContent='Disconnected';$('storage').textContent='';$('more').hidden=true;status(message);$('progress').hidden=true}
$('lock').onclick=lock;
function progress(value){$('progress').hidden=false;$('progress').value=value;activity()}
async function task(fn){if(busy)return status('Please wait for the current operation.');busy=true;const g=epoch;try{await fn(g)}catch(e){if(g===epoch)status(e.name==='OperationError'?'Incorrect encryption key or damaged encrypted data.':e.message)}finally{busy=false;$('progress').hidden=true}}
async function api(route,method='GET',query={},body,g=epoch,retry=false){
 guard(g);if(!token)throw Error('Unlock Vault first.');
 if(Date.now()>=expiresAt*1000){lock('Session expired. Unlock Vault again.');throw Error('Session expired.')}
 const url=new URL(endpoint+route);for(const [k,v] of Object.entries(query))if(v!==null&&v!==undefined)url.searchParams.set(k,v);
 for(let attempt=0;;attempt++){
  guard(g);let r;
  try{r=await fetch(url,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/octet-stream'}:{})},body,cache:'no-store',signal:controller.signal,redirect:'error'});}
  catch(e){if(retry&&attempt<2&&g===epoch){await new Promise(r=>setTimeout(r,500*(attempt+1)));continue}throw e}
  guard(g);activity();
  if(r.ok)return r;
  if(r.status===401){lock('Session expired or invalid. Unlock Vault again.');throw Error('Session expired.')}
  if(retry&&attempt<2&&(r.status===429||r.status>=500)){await new Promise(r=>setTimeout(r,600*(attempt+1)));continue}
  let message='Request failed ('+r.status+')';try{message=(await r.json()).error||message}catch{};const e=Error(message);e.http=r.status;throw e;
 }
}
const get=async(name,g)=>new Uint8Array(await (await api('/object','GET',{name},undefined,g,true)).arrayBuffer());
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
  token=v.token;expiresAt=v.expiresAt;activity();clearTimeout(sessionTimer);sessionTimer=setTimeout(()=>lock('Session expired. Unlock Vault again.'),Math.max(0,expiresAt*1000-Date.now()));
  await api('/health','GET',{},undefined,g);const key=await directoryKey(password,endpoint);guard(g);catalogKey=key;await refresh(g);guard(g);
  $('loginPanel').hidden=true;$('workspace').hidden=false;$('lock').hidden=false;$('connection').textContent='Connected to private B2 storage';status('Connected. Unlock collections with their encryption keys.');
 }catch(e){if(g===epoch){token='';catalogKey=null;labels.clear();tiles.clear();$('gallery').replaceChildren();expiresAt=0;clearTimeout(timer);clearTimeout(sessionTimer);$('connection').textContent='Disconnected';$('loginPanel').hidden=false;$('workspace').hidden=true;$('lock').hidden=true;throw e}}
 finally{$('connect').disabled=false}
});
$('token').addEventListener('keydown',e=>{if(e.key==='Enter'){$('connect').click();e.preventDefault()}});
function updateTile(cid){
 const t=tiles.get(cid);if(!t)return;
 const meta=labels.get(cid), unlocked=sessions.has(cid);
 t.title.textContent=meta?.name||'Unnamed collection '+cid.slice(0,8);
 t.state.textContent=(meta?(meta.kind==='group'?'Group':meta.kind==='single'?'Image':'Collection'):'Name not registered')+' · '+(unlocked?'Unlocked':'Locked')+' · '+cid.slice(0,8);
 t.pick.setAttribute('aria-label','Select '+t.title.textContent);
 t.unlock.hidden=unlocked;t.pass.hidden=unlocked;t.relock.hidden=!unlocked;t.rename.textContent=meta?'Rename display name':'Name collection';
}
function setLabel(cid,meta,filter=true){labels.set(cid,{name:meta.name,kind:meta.kind,...(meta.manual===true?{manual:true}:{})});updateTile(cid);if(filter)filterCollections()}
function filterCollections(){
 const query=$('search').value.trim().toLocaleLowerCase();let count=0;
 for(const [cid,t] of tiles){const name=labels.get(cid)?.name||'';const visible=!query||name.toLocaleLowerCase().includes(query)||cid.includes(query);t.tile.hidden=!visible;if(visible)count++;else{selected.delete(cid);t.pick.checked=false}}
 $('searchInfo').textContent=count+' of '+ids.length+' loaded'+(cursor?' · more available':'');
 $('searchAll').hidden=!cursor;
}
$('search').oninput=filterCollections;
$('search').addEventListener('keydown',e=>{if(e.key==='Enter'&&cursor){e.preventDefault();$('searchAll').click()}});
$('searchAll').onclick=()=>task(async g=>{while(cursor){status('Searching collection names…');await nextPage(g)}status('All collection names loaded.');});
async function refresh(g){sessions.clear();labels.clear();tiles.clear();revoke();selected.clear();ids=[];$('gallery').replaceChildren();cursor=null;await nextPage(g)}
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
function fields(){const files=[...$('files').files],group=$('mode').value==='group',w=$('keys');w.replaceChildren();if(!files.length)return;for(const f of group?[null]:files){const wrap=node('div',undefined,'file-field'),name=input('text',group?'Group name':'Image name'),pass=input('password','At least 20 characters');name.className='name';pass.className='pass';name.value=group?'':f.name;wrap.append(node('label',group?'Group name':'Image name'),name,node('label','Encryption key'),pass);w.append(wrap)}}
$('files').onchange=$('mode').onchange=fields;
async function uploadImage(cid,key,file,name,g,onProgress){
 if(!TYPES.has(file.type)||!file.size)throw Error('Unsupported or empty image: '+file.name);
 const iid=uuid(),count=Math.ceil(file.size/CHUNK);
 for(let i=0;i<count;i++){guard(g);const p=part(cid,iid,i),raw=await file.slice(i*CHUNK,(i+1)*CHUNK).arrayBuffer();await put(p,await seal(key,p,raw),g);onProgress(Math.min(file.size,(i+1)*CHUNK))}
 const p=item(cid,iid);await put(p,await seal(key,p,encodeJSON({name,type:file.type,size:file.size,count})),g);
}
async function createCollection(files,name,pass,kind,g,done){
 const cid=uuid(),p=index(cid),m=await makeManifest(p,pass,kind,name);
 guard(g);let n=0;for(const f of files){await uploadImage(cid,m.key,f.file,f.name,g,x=>done(n+x));n+=f.file.size}
 // Publish only after all item metadata and chunks have been uploaded.
 const raw=await directoryWrite(catalogKey,p,m.raw,{kind,name});await put(p,raw,g);return cid;
}
$('save').onclick=()=>task(async g=>{
 if(!token)throw Error('Connect storage first.');
 const files=[...$('files').files],group=$('mode').value==='group',names=[...document.querySelectorAll('#keys .name')].map(x=>x.value.trim()),passes=[...document.querySelectorAll('#keys .pass')].map(x=>x.value);
 if(!files.length||names.some(n=>!n)||passes.some(p=>p.length<20)||passes.length!==(group?1:files.length))throw Error('Choose images, names and keys of at least 20 characters.');
 if(files.some(f=>!TYPES.has(f.type)||!f.size))throw Error('Unsupported or empty image.');
 document.querySelectorAll('#keys .pass').forEach(x=>x.value='');
 const total=files.reduce((a,f)=>a+f.size,0);let n=0;
 if(group){status('Encrypting and uploading group…');await createCollection(files.map(f=>({file:f,name:f.name})),names[0],passes[0],'group',g,x=>progress(x/total))}
 else for(let i=0;i<files.length;i++){status('Uploading '+(i+1)+' / '+files.length+'…');const f=files[i];await createCollection([{file:f,name:names[i]}],names[i],passes[i],'single',g,x=>progress((n+x)/total));n+=f.size}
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
  if(!current||current.name!==label.name||current.kind!==label.kind||Boolean(current.manual)!==Boolean(label.manual)){
   try{const updated=await directoryWrite(catalogKey,path,raw,label);await put(path,updated,g);notice=' Name registered securely.'}
   catch(e){guard(g);notice=' Name could not be saved. Lock this collection and unlock it again to retry.'}
  }
  await renderItems(cid,tile,out,title,s,g);status('Collection unlocked.'+notice);
 }));
 const relock=button('Lock',()=>{if(busy)return status('Wait or lock all to cancel.');sessions.delete(cid);for(const img of out.querySelectorAll('img')){URL.revokeObjectURL(img.src);urls.delete(img.src)}out.replaceChildren();updateTile(cid);pass.value=''});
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
 tile.append(pick,title,state,rename,pass,unlock,relock,button('Delete',()=>task(g=>deleteCollections([cid],g)),'danger'),out);$('gallery').append(tile);
 tiles.set(cid,{tile,pick,title,state,pass,unlock,relock,rename});updateTile(cid);
}
async function renameCollection(cid,s,name,g){
 const path=index(cid),raw=await renameManifest(path,s,name);
 await put(path,await directoryWrite(catalogKey,path,raw,{...s.meta,name}),g);guard(g);
 s.meta.name=name;setLabel(cid,s.meta);
}
async function readItem(cid,iid,key,g){const p=item(cid,iid),m=decodeJSON(await open(key,p,await get(p,g)));if(!TYPES.has(m.type)||typeof m.name!=='string'||!Number.isSafeInteger(m.size)||m.size<=0||m.count!==Math.ceil(m.size/CHUNK))throw Error('Invalid image metadata.');return m}
async function renderItems(cid,tile,out,title,s,g){
 for(const img of out.querySelectorAll('img')){URL.revokeObjectURL(img.src);urls.delete(img.src)}out.replaceChildren();const items=node('div');out.append(node('small',s.meta.kind==='group'?'Group':'Individual image'));
 if(s.meta.kind==='group'){
  out.append(button('Rename group',()=>task(async g=>{const name=prompt('New group name',labels.get(cid)?.name||s.meta.name)?.trim();if(!name)return;await renameCollection(cid,s,name,g);status('Group renamed.')})));
  const add=input('file');add.multiple=true;add.accept=[...TYPES].join(',');out.append(node('p','Add images to this group'),add,button('Add images',()=>task(async g=>{const files=[...add.files];if(!files.length)throw Error('Choose images.');const total=files.reduce((a,f)=>a+f.size,0);let n=0;for(const f of files){await uploadImage(cid,s.key,f,f.name,g,x=>progress((n+x)/total));n+=f.size}await renderItems(cid,tile,out,title,s,g);status('Images added.')})));
 }
 out.append(items);
 // Paginated within the group, with no fixed image count.
 let next=null;const more=button('Load more images',()=>task(page));async function page(gen){const v=await list(base(cid)+'items/',next,gen);for(const f of v.files){const iid=f.name.split('/').pop().slice(0,-4);const row=node('div','Loading encrypted metadata…','item');items.append(row);try{const m=await readItem(cid,iid,s.key,gen);guard(gen);renderImage(cid,iid,s,m,row,title,gen)}catch(e){guard(gen);row.textContent='Unable to read image metadata.'}}next=v.cursor;more.hidden=!next}
 out.append(more);await page(g);
}
function renderImage(cid,iid,s,m,row,title,g){
 row.replaceChildren();const label=node('strong',m.name),preview=node('div');row.append(label,node('small',size(m.size)),button('View / download',()=>task(async gen=>{
  const chunks=[];let n=0;status('Decrypting '+m.name+'…');
  for(let i=0;i<m.count;i++){const p=part(cid,iid,i),raw=await open(s.key,p,await get(p,gen));guard(gen);n+=raw.length;chunks.push(raw);progress(n/m.size)}
  guard(gen);if(n!==m.size)throw Error('Image length mismatch.');const previous=preview.querySelector('img');if(previous){URL.revokeObjectURL(previous.src);urls.delete(previous.src)}
  const blob=new Blob(chunks,{type:m.type}),u=URL.createObjectURL(blob);urls.add(u);const img=node('img');img.src=u;img.alt=m.name;const a=node('a','Download '+m.name);a.href=u;a.download=m.name;preview.replaceChildren(img,a);status('Image decrypted locally.');
 })),button('Rename image',()=>task(async gen=>{
  const name=prompt('New image name',m.name)?.trim();if(!name)return;const p=item(cid,iid);await put(p,await seal(s.key,p,encodeJSON({...m,name})),gen);m.name=name;label.textContent=name;
  if(s.meta.kind==='single'){await renameCollection(cid,s,name,gen)}const a=preview.querySelector('a');if(a){a.textContent='Download '+name;a.download=name}status('Image renamed.');
 })),button('Delete image',()=>task(async gen=>{
  if(s.meta.kind==='single')return deleteCollections([cid],gen);
  if(!confirm('Delete this image from the group? Older B2 versions may remain.'))return;
  await hide(item(cid,iid),gen);for await(const f of all(base(cid)+'parts/'+iid+'/',gen))await hide(f.name,gen);
  const img=preview.querySelector('img');if(img){URL.revokeObjectURL(img.src);urls.delete(img.src)}row.remove();status('Image removed from group.');
 }),'danger'),preview);
}
async function deleteCollections(target,g){
 if(!target.length)throw Error('Select collections first.');if(!confirm('Delete '+target.length+' collection(s) and their images? Older B2 versions may remain.'))return;
 for(const id of target){await hide(index(id),g);for await(const f of all(base(id),g))await hide(f.name,g)}
 await refresh(g);status('Selected collections deleted.');
}
$('selectAll').onclick=()=>{selected.clear();for(const [cid,t] of tiles){t.pick.checked=!t.tile.hidden;if(t.pick.checked)selected.add(cid)}};
$('clearSelection').onclick=()=>{selected.clear();document.querySelectorAll('.entry-select').forEach(x=>x.checked=false)};
$('deleteSelected').onclick=()=>task(g=>deleteCollections([...selected],g));
$('legacy').onchange=()=>task(async g=>{
 const file=$('legacy').files[0];if(!file)return;const legacy=JSON.parse(await file.text());guard(g);if(legacy.version!==1||!Array.isArray(legacy.entries))throw Error('Choose a valid V1 vault.json.');
 const list=$('legacyList');list.replaceChildren();for(const e of legacy.entries){const row=node('div',undefined,'legacy-row'),name=input('text','Enter collection name (optional)'),pass=input('password','Existing encryption key');row.append(node('strong',(e.group?'Group ':'Image ')+String(e.id).slice(0,8)),node('label','Name this collection'),name,node('label','Original encryption key'),pass,button('Migrate entry',()=>task(async gen=>{
 const p=pass.value;pass.value='';const files=await readLegacy(e,p);guard(gen);if(!files.length)throw Error('Empty legacy entry.');
 const label=name.value.trim()||(e.group?'Imported group':files[0].name),total=files.reduce((a,f)=>a+f.size,0);await createCollection(files.map(f=>({file:f,name:f.name})),label,p,e.group?'group':'single',gen,x=>progress(x/total));row.replaceChildren(node('p','Migrated successfully.'));await refresh(gen);status('Legacy entry migrated. Original file unchanged.');
 })));list.append(row)}status('Loaded '+legacy.entries.length+' legacy entries. Enter each existing key to migrate.');
});
$('backup').onclick=()=>task(async g=>{
 if(!token)throw Error('Connect storage first.');
 let writer=null,parts=[];if('showSaveFilePicker'in window){try{const h=await window.showSaveFilePicker({suggestedName:'obsidian-v2-backup.ndjson',types:[{description:'Encrypted backup',accept:{'application/x-ndjson':['.ndjson']}}]});writer=await h.createWritable()}catch(e){if(e.name==='AbortError')return;throw e}}
 const write=async obj=>{const line=JSON.stringify(obj)+'\n';if(writer)await writer.write(line);else parts.push(line)};
 try{await write({format:'obsidian-v2-backup',version:2});let n=0;for await(const f of all(ROOT,g)){await write({name:f.name,data:b64(await get(f.name,g))});status('Backing up '+(++n)+' encrypted objects…')}guard(g);
 if(writer)await writer.close();else{const u=URL.createObjectURL(new Blob(parts,{type:'application/x-ndjson'})),a=node('a');a.href=u;a.download='obsidian-v2-backup.ndjson';a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}status('Encrypted backup exported. Keep your encryption keys.');
 }catch(e){if(writer)await writer.abort().catch(()=>{});throw e}
});
async function* lines(file){const reader=file.stream().pipeThrough(new TextDecoderStream()).getReader();let pending='';try{for(;;){const {value,done}=await reader.read();if(done)break;pending+=value;let i;while((i=pending.indexOf('\n'))>=0){yield pending.slice(0,i);pending=pending.slice(i+1)}}if(pending.trim())yield pending}finally{await reader.cancel().catch(()=>{})}}
$('restore').onchange=()=>task(async g=>{
 const file=$('restore').files[0];if(!file)return;if(!token)throw Error('Connect storage first.');if(!confirm('Restore this encrypted backup? Matching object IDs will be overwritten. Use an empty bucket for safest restoration.'))return;
 let first=true,n=0;for await(const line of lines(file)){if(!line.trim())continue;const v=JSON.parse(line);if(first){first=false;if(v.format!=='obsidian-v2-backup'||v.version!==2)throw Error('Invalid backup format.');continue}if(!OBJECT.test(v.name)||typeof v.data!=='string')throw Error('Invalid backup object.');await put(v.name,bytes(v.data),g);status('Restoring encrypted object '+(++n)+'…')}if(first||!n)throw Error('Empty backup.');$('restore').value='';await refresh(g);status('Backup restored. Unlock with the original encryption keys.');
});
activity();
