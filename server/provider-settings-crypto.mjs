// Worker-native authenticated encryption. The wrapping key belongs in Cloudflare Secrets,
// never in the database, public configuration, browser storage, or an API response.
const encoder=new TextEncoder();
const b64=bytes=>btoa(String.fromCharCode(...bytes));
const bytes=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const validVersion=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,32}$/.test(v);
function configuration(env={}){
 const primary=env.PROVIDER_SETTINGS_MASTER_KEY,active=env.PROVIDER_SETTINGS_KEY_VERSION;
 if(!/^[a-f0-9]{64}$/i.test(primary||'')||!validVersion(active))throw Error('PROVIDER_KEY_REQUIRED');
 let keys={[active]:primary};
 if(env.PROVIDER_SETTINGS_MASTER_KEYS_JSON!==undefined){
  if(typeof env.PROVIDER_SETTINGS_MASTER_KEYS_JSON!=='string'||env.PROVIDER_SETTINGS_MASTER_KEYS_JSON.length>4096)throw Error('PROVIDER_KEY_REQUIRED');
  keys=JSON.parse(env.PROVIDER_SETTINGS_MASTER_KEYS_JSON);
  if(!keys||Array.isArray(keys)||typeof keys!=='object'||Object.keys(keys).length>16||Object.keys(keys).length<1||Object.entries(keys).some(([v,k])=>!/^v[1-9][0-9]{0,2}$/.test(v)||typeof k!=='string'||!/^[a-f0-9]{64}$/i.test(k))||keys.v1?.toLowerCase()!==primary.toLowerCase())throw Error('PROVIDER_KEY_REQUIRED');
  if(!Object.hasOwn(keys,active))throw Error('PROVIDER_KEY_REQUIRED');
 }
 return {active,keys};
}
export function providerKeyReady(env={}){try{configuration(env);return true;}catch{return false;}}
export function providerKeyStatus(env={}){try{const {active,keys}=configuration(env);return {configured:true,activeVersion:active,readVersions:Object.keys(keys).sort()};}catch{return {configured:false,activeVersion:null,readVersions:[]};}}
async function key(env,version){
 const {active,keys}=configuration(env),raw=Object.hasOwn(keys,version||active)?keys[version||active]:null;
 if(!raw)throw Error('PROVIDER_KEY_REQUIRED');
 return crypto.subtle.importKey('raw',Uint8Array.from(raw.match(/../g),x=>parseInt(x,16)),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
const aad=(provider,mode,version)=>encoder.encode(JSON.stringify(['webnovels-provider-v1',provider,mode,version]));
export async function encryptProviderSettings(value,{provider,mode,env}){
 const {active}=configuration(env);
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(provider,mode,active),tagLength:128},await key(env,active),encoder.encode(JSON.stringify(value)));
 return {version:1,keyVersion:active,iv:b64(iv),ciphertext:b64(new Uint8Array(ciphertext))};
}
export async function decryptProviderSettings(envelope,{provider,mode,env}){
 try{
  const {keys}=configuration(env);
  if(envelope?.version!==1||!validVersion(envelope.keyVersion)||!Object.hasOwn(keys,envelope.keyVersion))throw Error();
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(envelope.iv),additionalData:aad(provider,mode,envelope.keyVersion),tagLength:128},await key(env,envelope.keyVersion),bytes(envelope.ciphertext));
  const value=JSON.parse(new TextDecoder().decode(plain));
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;
 }catch{throw Error('PROVIDER_KEY_UNAVAILABLE');}
}
export async function reencryptProviderSettings(envelope,{provider,mode,env}){
 const plain=await decryptProviderSettings(envelope,{provider,mode,env});
 return encryptProviderSettings(plain,{provider,mode,env});
}
