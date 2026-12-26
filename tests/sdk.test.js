const {test}=require('node:test');
const assert=require('node:assert/strict');
const {service,remote}=require('../cloudbase');
test('PostgreSQL REST RPC forwards only the expected data',async t=>{
  const calls=[];
  const db=remote('unit-env','mock',async(url,opt)=>{
    assert.equal(url,'https://unit-env.api.tcloudbasegateway.com/v1/rdb/rest/rpc/kd_board');
    assert.equal(opt.headers.Authorization,'Bearer mock');
    const row=JSON.parse(opt.body);
    calls.push(row);
    return Response.json(row.alias_id?{accepted:true}:{scores:[]});
  });
  const origin='https://example.org', server=service(db,origin,true);
  t.after(()=>server.close());
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  const headers={origin,'Content-Type':'application/json'};
  const row={playerId:'KD1234abcd',score:500,rate:90};
  const res=await fetch(url,{method:'POST',headers,body:JSON.stringify({...row,songId:'rain'})});
  assert.equal(res.status,200);
  assert.deepEqual(await (await fetch(url+'?song=rain',{headers})).json(),{code:0,scores:[]});
  assert.deepEqual(calls,[{song_id:'rain',alias_id:row.playerId,points:500,accuracy:90},{song_id:'rain'}]);
  await assert.rejects(remote('unit-env','mock',async()=>new Response('',{status:403}))({song_id:'rain'}));
});
