// Directory labels use a key derived from the master password, not image keys.
// Deployment-specific salt is domain-separated from all existing collection KDFs.
import {derive,seal,open,b64,bytes,encodeJSON,decodeJSON,encoder} from './crypto.js';
const DOMAIN='Obsidian Vault / directory labels / AES-GCM / v1 / ';
export async function directoryKey(password,endpoint){
 const salt=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(DOMAIN+new URL(endpoint).origin)));
 return derive(password,salt);
}
function aad(path,manifest){return DOMAIN+path+'\n'+manifest.salt+'\n'+manifest.data}
function valid(m){return m&&typeof m.name==='string'&&m.name.length>0&&(['group','single'].includes(m.kind)||(m.kind==='unknown'&&m.manual===true))}
// A user-chosen directory name is authoritative for display, even after the image key unlocks the original metadata.
export function resolveDirectoryLabel(existing,unlocked){return existing?.manual===true?{name:existing.name,kind:unlocked.kind,manual:true}:{name:unlocked.name,kind:unlocked.kind}}

export async function directoryRead(key,path,raw){
 const m=decodeJSON(raw);
 if(m.version!==2||!m.directory||m.directory.version!==1||typeof m.directory.data!=='string')return null;
 try{const label=decodeJSON(await open(key,aad(path,m),bytes(m.directory.data)));return valid(label)?label:null}catch{return null}
}
export async function directoryWrite(key,path,raw,meta){
 const m=decodeJSON(raw);
 if(!key||m.version!==2||typeof m.salt!=='string'||typeof m.data!=='string'||!valid(meta))throw Error('Invalid collection directory metadata.');
 const data=await seal(key,aad(path,m),encodeJSON({kind:meta.kind,name:meta.name,...(meta.manual===true?{manual:true}:{})}));
 return encodeJSON({...m,directory:{version:1,data:b64(data)}});
}
