import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {base58Decode} from '../server/wallet-crypto.mjs';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const bridge=read('public/js/core/wallet-pairing.js'),wallet=read('public/js/core/wallet-connect.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const uri='wc:'+'a'.repeat(64)+'@2?relay-protocol=irn&symKey='+'b'.repeat(64);
const project='1'.repeat(32),evm='0x'+'1'.repeat(40);
const networks=[
 ['ETH','eip155:1',evm,'personal_sign'],['AVAX_C','eip155:43114',evm,'personal_sign'],['BSC','eip155:56',evm,'personal_sign'],
 ['TRON','tron:0x2b6653dc','TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM','tron_signMessage'],
 ['SOLANA','solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp','2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ','solana_signMessage']
];
class Element {
  constructor(tag){this.tag=tag;this.children=[];}
  append(el){this.children.push(el);if(this.tag==='select'&&!this.value)this.value=el.value;}
  setAttribute(k,v){this[k]=v;}
  replaceChildren(){this.children=[];}
  showModal(){}
  focus(){}
  close(){this.onclose?.();}
  remove(){this.removed=true;}
}
function setup([key,network,address,method]=networks[0],options={}){
  const events={},calls=[],body=new Element('body'),ns=network.split(':')[0];
  const session={topic:'session',namespaces:{[ns]:{accounts:[(options.wrong?'eip155:999':network)+':'+address],methods:[method]}}};
  const sdk={
    on:(name,fn)=>events[name]=fn,off:name=>delete events[name],
    connect:async input=>{calls.push(['connect',input]);return {uri,approval:async()=>session};},
    request:async input=>{calls.push(['request',input]);return {signature:'proof'};},
    disconnect:async()=>calls.push(['disconnect']),core:{pairing:{disconnect:async()=>calls.push(['drop'])}}
  };
  const ctx={TextEncoder,setTimeout,clearTimeout,location:{origin:'https://webnovels.uk'},
    document:{body,createElement:t=>new Element(t),getElementById:()=>null},
    WEBNOVELS_CONFIG:{walletAuthEnabled:true,walletConnectProjectId:project},
    '@walletconnect/sign-client':{SignClient:{init:async config=>{assert.equal(config.projectId,project);assert.equal(config.telemetryEnabled,false);return sdk;}}},
    WebNovelsAuth:{getActor:()=>({userId:'me'}),api:async(path,options)=>{
      calls.push([path,options?.body&&JSON.parse(options.body)]);
      if(path.endsWith('challenge'))return {challengeId:'id',message:'주소 확인'};
      if(path.endsWith('verify'))return {wallet:{id:'verified',addressDisplay:address}};
      return {wallets:[]};
    },loginWithWallet:async data=>{calls.push(['login',data]);return {userId:'me'};}},
    fetch:async path=>{calls.push([path]);return {ok:true,json:async()=>({challengeId:'login-id',message:'login'})};}
  };
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(read('public/vendor/qrcode-generator/qrcode-2.0.4.js'),ctx);
  const make=ctx.qrcode;
  ctx.qrcode=(...args)=>{const code=make(...args),add=code.addData;code.addData=v=>{calls.push(['qr',v]);add(v);};return code;};
  vm.runInContext(bridge,ctx);vm.runInContext(wallet,ctx);
  function confirm(){
    const panel=body.children.at(-1).children[3];
    panel.children[0].value=address;
    panel.children.at(-1).onclick();
  }
  return {ctx,calls,events,body,confirm,link:()=>ctx.WebNovelsWallet.linkWallet(ctx.WebNovelsPairing.chain(key),'',{network:key,reportErrors:true})};
}
for(const net of networks)test('direct QR and message only · '+net[0],async()=>{
  const {calls,link,confirm,body}=setup(net),pending=link();
  await tick();assert.equal(calls.find(c=>c[0]==='qr')[1],uri);
  assert.ok(!calls.some(c=>c[0].includes('challenge')));
  confirm();assert.equal((await pending).wallet.id,'verified');
  const [,network,address,method]=net;
  const ns=Object.values(calls[0][1].requiredNamespaces)[0];
  assert.equal(ns.methods.join(),method);assert.equal(ns.chains.join(),network);
  const req=calls.find(c=>c[0]==='request')[1];assert.equal(req.chainId,network);assert.equal(req.request.method,method);
  const p=req.request.params;
  if(method==='personal_sign'){assert.equal(p[1],address);assert.equal(Buffer.from(p[0].slice(2),'hex').toString(),'주소 확인');}
  if(method==='tron_signMessage'){assert.equal(p.address,address);assert.equal(p.message,'주소 확인');}
  if(method==='solana_signMessage'){assert.equal(p.pubkey,address);assert.equal(Buffer.from(base58Decode(p.message)).toString(),'주소 확인');}
  const proof=calls.find(c=>c[0].endsWith('/verify'))[1];
  assert.equal(proof.provider,'walletconnect');assert.equal(proof.signature,'proof');
  assert.ok(!JSON.stringify(proof).includes('symKey'));assert.ok(body.children[0].removed);
  assert.ok(calls.some(c=>c[0]==='disconnect'));assert.ok(calls.some(c=>c[0]==='drop'));
});
test('login uses the login challenge, never the link endpoint',async()=>{
  const {ctx,calls,confirm}=setup();
  const result=ctx.WebNovelsWallet.loginWithWallet('EVM','ETH');
  await tick();confirm();await result;
  assert.equal(calls.find(c=>c[0]==='login')[1].challengeId,'login-id');
  assert.ok(!calls.some(c=>c[0].startsWith('/api/v2/wallets')));
});
test('wrong chain, cancellation and account switch stop before verification',async()=>{
  await assert.rejects(setup(networks[0],{wrong:true}).link(),/WC_NETWORK/);
  for(const reset of [true,false]){
    const {ctx,events,link,calls}=setup(),pending=link();await tick();
    if(reset)ctx.WebNovelsWallet.reset();else events.session_event({topic:'session'});
    await assert.rejects(pending);
    assert.ok(!calls.some(c=>c[0].endsWith('/verify')));
  }
});
test('missing project disables pairing and keeps browser linking available',()=>{
  const {ctx}=setup();delete ctx.WEBNOVELS_CONFIG.walletConnectProjectId;
  assert.equal(ctx.WebNovelsPairing.ready(),false);assert.equal(typeof ctx.WebNovelsWallet.linkWallet,'function');
});
test('pinned browser SDK is lazy and integrity protected',()=>{
  const html=read('public/index.html'),bytes=readFileSync(new URL('../public/vendor/walletconnect/sign-client-2.26.1.js',import.meta.url));
  assert.ok(html.includes('data-integrity="sha384-'+createHash('sha384').update(bytes).digest('base64')+'"'));
  assert.ok(!html.includes('src="/vendor/walletconnect/'));
});

test('two official SDK peers pair, sign and pass server verification over an in-memory relay',()=>{
  const result=spawnSync(process.execPath,['scripts/fixtures/wallet-pairing-offline.cjs'],{
    cwd:new URL('../',import.meta.url),encoding:'utf8',timeout:30000
  });
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/verified/);
});

test('browser wallets precede optional direct pairing for linking and login',()=>{
  const html=read('public/index.html');
  for(const [browser,qr] of [['btnLinkSolanaWallet','walletPairLink'],['btnWalletLoginSolana','walletPairLogin']]){
    assert.ok(html.indexOf(browser)>0&&html.indexOf(browser)<html.indexOf(qr));
  }
  const {ctx}=setup(),target=ctx.document.createElement('div');
  const button=ctx.WebNovelsPairing.mount(target,()=>{});
  assert.equal(target.children[0].tag,'details');
  assert.ok(!target.children[0].open);
  assert.match(button.className,/btn-outline/);
});

test('missing browser wallet offers the same family without connecting or signing',()=>{
  const {ctx,calls}=setup();
  const select={value:'ETH'},summary={focus(){this.focused=true;}};
  const panel={querySelector:k=>k==='select'?select:summary};
  const parent={querySelector:()=>panel};
  assert.equal(ctx.WebNovelsPairing.offer(parent,'TRON'),true);
  assert.equal(panel.open,true);assert.equal(select.value,'TRON');assert.equal(summary.focused,true);
  select.value='AVAX_C';ctx.WebNovelsPairing.offer(parent,'EVM');
  assert.equal(select.value,'AVAX_C');assert.deepEqual(calls,[]);
  delete ctx.WEBNOVELS_CONFIG.walletConnectProjectId;
  assert.equal(ctx.WebNovelsPairing.offer(parent,'EVM'),false);
});
