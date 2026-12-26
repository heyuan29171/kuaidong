const test=require('node:test'), assert=require('node:assert/strict');
const {service}=require('../cloudbase');
const origin='https://example.org';
const entry={songId:'rain',playerId:'KDabcdef12',score:300,rate:90};
test('HTTP ranking filters, ordering and privacy',async t=>{
  let records=[];
  const db=async ({alias_id:playerId,points:score,accuracy:rate})=>{
    if(!playerId) return {scores:records};
    const row={playerId,score,rate};
    records=[...records,row].sort((a,b)=>b.score-a.score).slice(0,10);
    return {accepted:records.includes(row)};
  };
  const srv=service(db,origin,true);
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  t.after(()=>srv.close());
  const base='http://127.0.0.1:'+srv.address().port;
  const headers={origin,'content-type':'application/json'};
  const post=body=>fetch(base,{headers,method:'POST',body:JSON.stringify(body)}).then(r=>r.status);
  assert.equal((await fetch(base)).status,403);
  for(const bad of [{path:'local'},{playerId:'email'},{rate:110},{songId:'custom'}])
    assert.equal(await post({...entry,...bad}),400);
  for(let i=0;i<12;i++) assert.equal(await post({...entry,score:500+i,playerId:'KD'+String(i).padStart(8,'0')}),200);
  assert.equal(await post(entry),409);
  const {scores}=await (await fetch(base+'?song=rain',{headers})).json();
  assert.equal(scores.length,10);
  assert.equal(scores[0].score,511);
  assert.deepEqual(Object.keys(scores[0]).sort(),['playerId','rate','score']);
});
