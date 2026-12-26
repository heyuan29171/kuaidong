'use strict';
const http = require('node:http');
const songs = new Set('twinkle cloud star rain storm blaze shadow'.split(' '));
function valid(row) {
  return row && typeof row.playerId === 'string' && /^KD[a-f0-9]{8}$/.test(row.playerId)
    && Number.isSafeInteger(row.score) && row.score > 0 && row.score <= 10000000
    && Number.isInteger(row.rate) && row.rate >= 0 && row.rate <= 100;
}
function remote(env,key,send=fetch){
  if (!env || !/^[A-Za-z0-9-]+$/.test(env) || !key) throw new Error('Ranking configuration missing');
  const endpoint='https://'+env+'.api.tcloudbasegateway.com/v1/rdb/rest/rpc/kd_board';
  return async input=>{
    const response=await send(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(3500),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify(input)});
    if (!response.ok) throw new Error('Ranking storage unavailable');
    return response.json();
  };
}
async function readScores(db,id){
  const result=await db({song_id:id});
  if (!Array.isArray(result?.scores) || !result.scores.every(valid)) throw new Error('invalid board');
  return result.scores.slice(0,10).map(({playerId,score,rate})=>({playerId,score,rate}));
}
function service(db, origin, enabled) {
  return http.createServer(async (req,res) => {
    const reply = (status, data={}) => {
      res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store',
        'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type',
        'Access-Control-Allow-Methods':'POST, GET, OPTIONS','Vary':'Origin'});
      res.end(JSON.stringify({code:status===200?0:status,...data}));
    };
    try {
      if (!origin || req.headers.origin !== origin) return reply(403);
      if (req.method==='OPTIONS') return reply(204);
      const url = new URL(req.url,'https://local.invalid');
      if (req.method==='GET' && !url.search) {
        // The public client reads a specific board directly. This endpoint is for deployment checks.
        if (enabled) await readScores(db, 'twinkle');
        return reply(200,{enabled});
      }
      if (!enabled) return reply(403,{reason:'paused'});
      if (req.method==='GET') {
        const id=url.searchParams.get('song');
        if (!songs.has(id)) return reply(400);
        return reply(200,{scores:await readScores(db,id)});
      }
      if (req.method!=='POST' || req.headers['content-type']!=='application/json') return reply(400);
      let raw='';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length>256) return reply(413);
      }
      let input;
      try { input=JSON.parse(raw); } catch { return reply(400); }
      if (!valid(input) || !songs.has(input.songId) ||
          Object.keys(input).sort().join()!=='playerId,rate,score,songId') return reply(400);
      const {songId,playerId,score,rate}=input;
      const {accepted} = await db({song_id:songId,alias_id:playerId,points:score,accuracy:rate});
      if (typeof accepted !== 'boolean') throw new Error('transaction failed');
      return accepted ? reply(200) : reply(409,{reason:'outside_top'});
    } catch { return reply(503,{reason:'unavailable'}); }
  });
}
module.exports={service,remote};
if (require.main===module) {
  const db=remote(process.env.TCB_ENV || process.env.KD_ENV,process.env.KD_PUBLISH_KEY);
  service(db,process.env.KD_ORIGIN || 'https://heyuan29171.github.io',
    process.env.KD_ENABLED==='true').listen(9000,'0.0.0.0');
}
