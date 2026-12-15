import dotenv from 'dotenv';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';

const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sha=bytes=>createHash('sha256').update(bytes).digest();
const publicExample='TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM';

export function addressHex(address){
  if(!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address))throw Error('BAD_ADDRESS');
  let n=0n;
  for(const c of address)n=n*58n+BigInt(alphabet.indexOf(c));
  const bytes=Buffer.from(n.toString(16).padStart(50,'0'),'hex');
  const payload=bytes.subarray(0,21);
  if(bytes.length!==25||payload[0]!==0x41||!sha(sha(payload)).subarray(0,4).equals(bytes.subarray(21)))throw Error('BAD_ADDRESS');
  return '0x'+payload.subarray(1).toString('hex');
}

export async function run(mode='transfers',request=fetch){
  const from=process.env.FROM_ADDRESS?.trim()||publicExample;
  const key=process.env.ALCHEMY_API_KEY?.trim();
  const options={redirect:'error',signal:AbortSignal.timeout(20000)};
  let response;
  if(mode==='sent'||mode==='tokens'){
    addressHex(from);
    // This explicit alternative is public. Never forward an Alchemy credential.
    const path='/v1/accounts/'+from+'/transactions'+(mode==='tokens'?'/trc20':'');
    response=await request('https://api.trongrid.io'+path+'?only_from=true&only_confirmed=true&limit=20',options);
  }else{
    if(!['transfers','block','logs'].includes(mode))throw Error('BAD_MODE');
    if(!key||key==='<my-key>')throw Error('MISSING_KEY');
    const body={jsonrpc:'2.0',id:1,method:'eth_blockNumber',params:[]};
    if(mode==='logs'){
      // TRC-20 Transfer events with the sender in the first indexed topic.
      const sender=addressHex(from).slice(2).padStart(64,'0');
      const head=await run('block',request);
      if(!head.ok||!/^0x[0-9a-f]+$/i.test(head.data.result))return {...head,ok:false};
      const last=BigInt(head.data.result);
      body.method='eth_getLogs';
      body.params=[{fromBlock:'0x'+(last>9n?last-9n:0n).toString(16),toBlock:head.data.result,
        topics:['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef','0x'+sender]}];
    }
    if(mode==='transfers'){
      body.method='alchemy_getAssetTransfers';
      body.params=[{fromAddress:addressHex(from),fromBlock:'0x0',toBlock:'latest',order:'desc',
        category:['external','erc20'],maxCount:'0x14',excludeZeroValue:true}];
    }
    response=await request('https://tron-mainnet.g.alchemy.com/v2/'+encodeURIComponent(key),{
      ...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
  }
  let raw=await response.text();
  if(key)raw=raw.replaceAll(key,'[redacted]').replaceAll(encodeURIComponent(key),'[redacted]');
  let data;
  try{data=JSON.parse(raw);}catch{data={message:raw.slice(0,1000)};}
  return {status:response.status,data,ok:response.ok&&!data?.error&&data?.success!==false&&
    (mode==='sent'||mode==='tokens'?Array.isArray(data?.data):data?.result!=null)};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  dotenv.config({path:fileURLToPath(new URL('.env',import.meta.url)),quiet:true});
  const mode=process.argv[2]||'transfers';
  if(mode==='transfers')console.error('TRON does not list alchemy_getAssetTransfers. This sends the requested compatibility check.');
  try{
    const {status,data,ok}=await run(mode);
    console.log(JSON.stringify(data,null,2));
    if(!ok){
      console.error('HTTP '+status+'. '+(mode==='transfers'?'Use npm run block to test Alchemy on TRON, or npm run sent for outgoing history via TronGrid.':'Check the response above.'));
      process.exitCode=1;
    }
  }catch(error){
    const hints={MISSING_KEY:'Set ALCHEMY_API_KEY in examples/alchemy-tron/.env or in the environment.',
      BAD_ADDRESS:'FROM_ADDRESS must be a valid TRON Base58Check public address.',BAD_MODE:'Use transfers, block, logs, sent or tokens.'};
    console.error(Object.hasOwn(hints,error.message)?hints[error.message]:'Request failed. Check your network and retry.');
    process.exitCode=1;
  }
}
