import {test} from 'node:test';
import assert from 'node:assert/strict';
import {run,addressHex} from './index.js';

test('API key required, outbound filter and redaction of JSON-RPC errors',async()=>{
  delete process.env.ALCHEMY_API_KEY;delete process.env.FROM_ADDRESS;
  await assert.rejects(run(),/MISSING_KEY/);
  process.env.ALCHEMY_API_KEY='only-a-test';
  const result=await run('transfers',async(url,opts)=>{
    assert.equal(url,'https://tron-mainnet.g.alchemy.com/v2/only-a-test');
    assert.equal(opts.redirect,'error');
    const body=JSON.parse(opts.body);
    assert.equal(body.method,'alchemy_getAssetTransfers');
    assert.match(body.params[0].fromAddress,/^0x[a-f0-9]{40}$/);
    assert.equal(body.params[0].toAddress,undefined);
    return Response.json({error:{code:-32601,message:'only-a-test'}});
  });
  assert.equal(result.ok,false);assert.equal(result.data.error.message,'[redacted]');
  assert.throws(()=>addressHex('TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMN'),/BAD_ADDRESS/);
});
test('block height and explicitly selected TronGrid requests',async()=>{
  process.env.ALCHEMY_API_KEY='only-a-test';
  const res=await run('block',async (url,init)=>{
    assert.equal(JSON.parse(init.body).method,'eth_blockNumber');
    return Response.json({result:'0x1'});
  });
  assert.equal(res.ok,true);
  const logs=await run('logs',async (url,init)=>{
    const {method,params}=JSON.parse(init.body);
    if(method==='eth_blockNumber')return Response.json({result:'0x20'});
    assert.equal(method,'eth_getLogs');
    assert.equal(params[0].fromBlock,'0x17');assert.equal(params[0].toBlock,'0x20');
    assert.match(params[0].topics[1],/^0x0{24}[a-f0-9]{40}$/);
    return Response.json({result:[]});
  });
  assert.equal(logs.ok,true);
  for(const mode of ['tokens','sent']){
    const r=await run(mode,async(url,options)=>{
      assert.equal(new URL(url).origin,'https://api.trongrid.io');
      assert.equal(new URL(url).searchParams.get('only_from'),'true');
      assert.ok(!JSON.stringify({url,options}).includes('only-a-test'));
      return Response.json({success:true,data:[]});
    });
    assert.equal(r.ok,true);
  }
});
