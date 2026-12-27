export const encoder=new TextEncoder(), decoder=new TextDecoder();
export const TYPES=new Set(['image/png','image/jpeg','image/webp','image/gif','image/avif']);
export const CHUNK=4*1024*1024;
export const uuid=()=>crypto.randomUUID();
export const b64=a=>{let s='';a=new Uint8Array(a);for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(s)};
export const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export const random=n=>crypto.getRandomValues(new Uint8Array(n));
export async function derive(pass,salt){
 const encoded=encoder.encode(pass);let base;try{base=await crypto.subtle.importKey('raw',encoded,'PBKDF2',false,['deriveKey'])}finally{encoded.fill(0)}
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(key,path,data){
 const iv=random(12), ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(path)},key,data));
 const out=new Uint8Array(12+ciphertext.length);out.set(iv);out.set(ciphertext,12);return out;
}
export async function open(key,path,data){
 const a=new Uint8Array(data);if(a.length<28)throw Error('Damaged encrypted block.');
 return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:a.subarray(0,12),additionalData:encoder.encode(path)},key,a.subarray(12)));
}
export const encodeJSON=x=>encoder.encode(JSON.stringify(x));
export const decodeJSON=x=>JSON.parse(decoder.decode(x));
export async function openJSON(key,path,data){const raw=await open(key,path,data);try{return decodeJSON(raw)}finally{raw.fill(0)}}
export async function makeManifest(path,pass,kind,name){
 const salt=random(16),key=await derive(pass,salt);
 return {key,raw:encodeJSON({version:2,salt:b64(salt),data:b64(await seal(key,path,encodeJSON({kind,name})))})};
}
export async function readManifest(path,pass,raw){
 const m=decodeJSON(raw);if(m.version!==2||bytes(m.salt).length!==16)throw Error('Unsupported collection format.');
 const key=await derive(pass,bytes(m.salt)),meta=await openJSON(key,path,bytes(m.data));
 if(!['group','single'].includes(meta.kind)||typeof meta.name!=='string')throw Error('Invalid collection metadata.');
 return {key,meta,salt:m.salt};
}
export async function renameManifest(path,session,name){return encodeJSON({version:2,salt:session.salt,data:b64(await seal(session.key,path,encodeJSON({...session.meta,name})))})}
export async function readLegacy(e,pass){
 const key=await derive(pass,bytes(e.salt));
 const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(e.iv),additionalData:encoder.encode(e.id)},key,bytes(e.data));
 let files;try{files=decodeJSON(raw)}finally{new Uint8Array(raw).fill(0)}if(!Array.isArray(files)||files.some(f=>!TYPES.has(f.type)||typeof f.name!=='string'||typeof f.data!=='string'))throw Error('Invalid legacy image data.');
 return files.map(f=>{const data=bytes(f.data);try{return new File([data],f.name,{type:f.type})}finally{data.fill(0);f.data=''}});
}
