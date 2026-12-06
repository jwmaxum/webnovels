// Two separate official clients exchange encrypted protocol messages in memory.
 // No external relay, credentials, funds or browser are used. Run in a child
 // process because the SDK keeps heartbeat timers alive after disconnection.
const vm=require('node:vm'),fs=require('fs');
const code=fs.readFileSync('public/vendor/walletconnect/sign-client-2.26.1.js','utf8');
class Socket{
 constructor(){this.readyState=0;setTimeout(()=>{this.readyState=1;this.onopen?.({})},5)}
 send(raw){const {id,method}=JSON.parse(raw);if(!method)return;setTimeout(()=>this.onmessage?.({data:JSON.stringify({jsonrpc:'2.0',id,result:method.includes('subscribe')?'a'.repeat(64):method.includes('Fetch')?{messages:[],hasMore:false}:true})}),1)}
 close(){this.readyState=3;this.onclose?.({code:1000})}
 addEventListener(k,f){this['on'+k]=f}
 removeEventListener(){}
}
const ctx={crypto,TextEncoder,TextDecoder,URL,URLSearchParams,WebSocket:Socket,Uint8Array,ArrayBuffer,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,AbortController,fetch:async()=>{throw Error('offline')},navigator:{onLine:true,userAgent:'test'},location:{origin:'https://webnovels.uk',href:'https://webnovels.uk/library',protocol:'https:',host:'webnovels.uk',hostname:'webnovels.uk'},addEventListener(){},removeEventListener(){},document:{title:'WebNovels',getElementsByTagName:()=>[],querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},removeEventListener(){},visibilityState:'visible'},console:{log(){},warn(){},error(){},debug(){},info(){}}};
ctx.window=ctx;ctx.self=ctx;vm.createContext(ctx);
const fail=()=>{console.error('Offline WalletConnect exchange failed');process.exit(1)};
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);

setTimeout(()=>process.exit(2),18000);
const assert=require('node:assert/strict');
const peers=[];
function peer(){
 const c={...ctx,document:{...ctx.document},window:null,self:null};c.window=c;c.self=c;vm.createContext(c);vm.runInContext(code,c);return c;
}
const realm=(c,x)=>vm.runInContext('('+JSON.stringify(x)+')',c);
const init=async c=>{
 const data=new Map(),storage={getKeys:async()=>[...data.keys()],getEntries:async()=>[...data.entries()],getItem:async k=>data.get(k),setItem:async(k,v)=>{data.set(k,v)},removeItem:async k=>data.delete(k)};
 const sdk=await c['@walletconnect/sign-client'].SignClient.init({projectId:'0'.repeat(32),logger:'silent',telemetryEnabled:false,storage,metadata:{name:'WebNovels',description:'verify',url:ctx.location.origin,icons:[]}});
 assert.equal(sdk.core.storage,storage);
 peers.push([c,sdk]);
 return sdk;
};
function deliver(index,topic,message){
 const [c,sdk]=peers[index];
 sdk.core.relayer.events.emit('relayer_message',realm(c,{topic,message,publishedAt:Date.now()}));
}
(async()=>{
 const a=peer(),b=peer(),app=await init(a),wallet=await init(b);
 const {base58Encode,base58Decode,verifyWalletSignature}=await import('../../server/wallet-crypto.mjs');
 const kp=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
 const address=base58Encode(new Uint8Array(await crypto.subtle.exportKey('raw',kp.publicKey)));
 const chain='solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
 let proposal;
 app.core.relayer.publishCustom=async({payload})=>{proposal=payload;};
 wallet.core.relayer.publishCustom=async({payload:p})=>{
  setTimeout(()=>deliver(0,p.pairingTopic,p.sessionProposalResponse),10);
  setTimeout(()=>deliver(0,p.sessionTopic,p.sessionSettlementRequest),150);
 };
 app.core.relayer.publish=async(topic,message)=>{setTimeout(()=>deliver(1,topic,message),10);};
 wallet.core.relayer.publish=async(topic,message)=>{setTimeout(()=>deliver(0,topic,message),10);};
 wallet.on('session_proposal',async({id})=>{
  console.log('proposal received');
  await wallet.approve(realm(b,{id,namespaces:{solana:{accounts:[chain+':'+address],methods:['solana_signMessage'],events:[]}}}));
 });
 wallet.on('session_request',async({id,topic,params})=>{
  console.log('request received');
  const bytes=base58Decode(params.request.params.message);
  const signature=base58Encode(new Uint8Array(await crypto.subtle.sign('Ed25519',kp.privateKey,bytes)));
  await wallet.respond(realm(b,{topic,response:{id,jsonrpc:'2.0',result:{signature}}}));
 });
 // Only the wallet sees the pairing URI, via the same QR encoder used in production.
 let paired=false;
 vm.runInContext(fs.readFileSync('public/vendor/qrcode-generator/qrcode-2.0.4.js','utf8'),a);
 const qr=a.qrcode;
 a.qrcode=(...args)=>{
  const code=qr(...args),add=code.addData;
  code.addData=uri=>{
   assert.match(uri,/^wc:[a-f0-9]{64}@2[?]/);
   add(uri);
   void wallet.pair(realm(b,{uri})).then(()=>{
    paired=true;
    deliver(1,proposal.pairingTopic,proposal.sessionProposal);
   });
  };
  return code;
 };
 const make=tag=>({tag,children:[],append(el){this.children.push(el);},
  setAttribute(){},replaceChildren(){this.children=[];},showModal(){},close(){},remove(){},
  focus(){if(this.textContent==='Request signature'){
   const select=a.document.body.children[0].children[3].children[0];
   select.value=select.children[0].value;this.onclick();
  }}});
 a.document.body=make('body');a.document.createElement=make;
 a.WEBNOVELS_CONFIG={walletAuthEnabled:true,walletConnectProjectId:'0'.repeat(32)};
 a['@walletconnect/sign-client']={SignClient:{init:async()=>app}};
 vm.runInContext(fs.readFileSync('public/js/core/wallet-pairing.js','utf8'),a);
 const message='WebNovels 지갑 소유 확인';
 const result=await a.WebNovelsPairing.sign('SOLANA',async selected=>{
  assert.ok(paired);assert.equal(selected,address);
  return {message,challengeId:'local'};
 });
 assert.ok(await verifyWalletSignature({chain:'SOLANA',address,message,signature:result.signature}));
 assert.equal(await verifyWalletSignature({chain:'SOLANA',address,message:message+'!',signature:result.signature}),false);
 console.log('verified');process.exit(0);
})().catch(fail);
