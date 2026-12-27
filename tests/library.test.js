const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const {readFileSync} = require("node:fs");
const source = name => readFileSync(require.resolve("../js/" + name + ".js"), "utf8");
function setup(data=new Map(), fail=()=>false) {
  const calls = [], handlers = {};
  const ctx = {
    crypto:require("node:crypto").webcrypto, atob, btoa, AbortController, setTimeout, clearTimeout,
    localStorage: {
      getItem:key=>data.get(key)??null,
      setItem(key,value){ if(fail(key)) throw Error("quota"); data.set(key,value); },
      removeItem:key=>data.delete(key),
    },
    addEventListener:(event,fn)=>handlers[event]=fn,
    Event:class {},dispatchEvent(){},
    fetch:async(url,options)=>{
      calls.push({url,options});
      return {ok:true,json:async()=>({code:0,scores:[]})};
    },
  };
  ctx.window=ctx;
  vm.createContext(ctx);
  for(const name of ["song","training","leaderboard"])vm.runInContext(source(name),ctx);
  return {...ctx,handlers,calls,data};
}
const chart = () => ({title:"Fixture",artist:"Test",bpm:120,offset:0,volume:0,
  notes:[{time:1,lane:0,midi:65,dur:2},{time:0,lane:1,midi:0,dur:0}]});
const published={songId:"rain",playerId:"KDabcdef00",score:200,rate:100};

test("local-only setting survives reload and restore and blocks direct requests",async()=>{
  const env=setup();
  const {Leaderboard:L,SongLib:lib}=env;
  assert.ok(L.isConfigured());
  assert.equal(L.setLocalOnly(true),true);
  assert.equal(L.isConfigured(),false);
  assert.equal(L.isLocalOnly(),true);
  lib.restore(JSON.stringify({v:1,settings:{favorites:["rain"]}}));
  const result=setup(env.data);
  assert.equal(result.Leaderboard.isLocalOnly(),true);
  await assert.rejects(result.Leaderboard.fetchTop("rain"));
  await assert.rejects(result.Leaderboard.submit(published));
  assert.equal(result.calls.length,0);
  assert.ok(!lib.backup().includes("kd_board_local"));
  result.Leaderboard.setLocalOnly(false);
  await result.Leaderboard.fetchTop("rain");
  assert.equal(result.calls.length,1);
  assert.equal(result.calls[0].options.credentials,"omit");
});
test("private mode still blocks requests if preferences cannot persist",async()=>{
  const e=setup(new Map(),()=>true);
  assert.equal(e.Leaderboard.setLocalOnly(true),false);
  await assert.rejects(e.Leaderboard.submit(published));
  assert.equal(e.calls.length,0);
});
test("canceled ranking request and private-mode change cannot send a new request",async()=>{
  const env=setup();
  const ac=new AbortController();
  ac.abort();
  await assert.rejects(env.Leaderboard.fetchTop("storm",ac.signal));
  env.handlers.storage({key:"kd_board_local",newValue:"1"});
  await assert.rejects(env.Leaderboard.fetchTop("storm"));
  assert.equal(env.calls.length,0);
});

test("chart JSON round trip keeps long charts, muted level, lanes, pitch and duration",()=>{
  const {SongLib:lib}=setup(),song=chart();
  song.notes[0].time=320;
  const raw=lib.exportJSON(song);
  const packet=JSON.parse(raw);
  Object.assign(packet,{id:"rain",audioId:"untrusted",source:"synth",audioBuf:{},best:{},practice:{},playerId:"never"});
  packet.notes[1].secret="ignore";
  const parsed=lib.importJSON(JSON.stringify(packet));
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)),{...song,notes:song.notes.slice().reverse()});
  assert.equal(lib.CustomStore.add(parsed).volume,0);
  assert.throws(()=>lib.shareEncode(parsed));
  assert.equal(lib.shareDecode(lib.shareEncode(chart())).volume,0);
});
test("invalid import leaves the old library intact",()=>{
  const {SongLib:lib}=setup();
  lib.CustomStore.add(chart());
  const prior=lib.backup();
  for(const params of [{notes:[]},{notes:[null]},{bpm:0},{title:[]},{volume:2},{notes:[{t:-1,lane:0}]},
      {notes:[{t:1,lane:1,d:-.5}]},{notes:[{t:1,lane:12}]},{notes:[{t:0,lane:1,m:128}]}]){
    const raw={...JSON.parse(lib.exportJSON(chart())),...params};
    assert.throws(()=>lib.importJSON(JSON.stringify(raw)));
  }
  assert.throws(()=>lib.importJSON(prior));
  assert.equal(lib.backup(),prior);
});
test("full storage cannot create a ghost chart or silently remove one",()=>{
  let frozen=false;
  const e=setup(new Map(),key=>frozen&&key==="kuaidong_custom_songs");
  const {SongLib:lib}=e;
  const original=lib.CustomStore.add(chart());
  lib.BestStore.update(original.id,{score:200,maxCombo:2,rate:100});
  frozen=true;
  assert.throws(()=>lib.CustomStore.add(chart()));
  const old=lib.backup();
  assert.throws(()=>lib.CustomStore.remove(original.id));
  assert.equal(lib.backup(),old);
  assert.equal(setup(e.data).SongLib.backup(),old);
  assert.equal(lib.storageOK(),false);
  frozen=false;
  assert.equal(lib.CustomStore.remove(original.id),true);
  assert.equal(lib.storageOK(),true);
});
test("remove chart clears only its favorites, recent results and best score",()=>{
  const {SongLib:lib,Training:T,data}=setup();
  const s=lib.CustomStore.add(chart());
  T.record(s,77); T.record({id:"rain"},90);
  lib.Settings.update({favorites:["rain",s.id]});
  lib.BestStore.update(s.id,{score:200,maxCombo:2,rate:100});
  assert.ok(lib.CustomStore.remove(s.id));
  const copy=setup(data).SongLib;
  assert.deepEqual(Array.from(copy.Settings.data.favorites),["rain"]);
  assert.deepEqual(Array.from(copy.Settings.data.runs,r=>r.id),["rain"]);
  assert.equal(copy.BestStore.get(s.id),null);
});
test("disconnected folder aborts an in-flight backup before overwriting a user's file",async()=>{
  const {SongLib:lib}=setup();let writes=0,closed=0,aborted=0;
  const writer={write:async()=>{writes++;lib.setDirHandle(null)},close:async()=>{closed++},abort:async()=>{aborted++}};
  const folder={getFileHandle:async()=>({createWritable:async()=>writer})};
  await lib.setDirHandle(folder);
  assert.equal(await lib.syncToFile(),false);
  assert.equal(writes,1);assert.equal(aborted,1);assert.equal(closed,0);
});
test("failed local write cannot poison the next queued save",async()=>{
  const {SongLib:lib}=setup();let closed=0,aborted=0,ok=false;
  const folder={getFileHandle:async()=>({createWritable:async()=>({
    write:async()=>{if(!ok)throw Error("no storage");},close:async()=>{closed++},abort:async()=>{aborted++}
  })})};
  await lib.setDirHandle(folder);
  assert.equal(await lib.syncToFile(),false);
  ok=true;
  assert.equal(await lib.syncToFile(),true);
  assert.equal(closed,1);assert.equal(aborted,1);
});
test("review targets the worst bar by lost points and ignores perfect or practice runs",()=>{
  const {Training:T}=setup();
  const notes=[{time:0,result:"good"},{time:2,result:"good"},{time:4,result:"miss"},
    {time:4.5,result:"good"},{time:6,result:"miss"},{time:8,result:"perfect"}];
  const song={bpm:120,notes};
  const spot=T.weakSpot(song,notes);
  assert.deepEqual([spot.first,spot.center,spot.last],[2,3,4]);
  assert.equal(T.weakSpot({...song,practice:{}},notes),null);
  assert.equal(T.weakSpot(song,[notes[4],notes[2]]).center,3);
  assert.equal(T.weakSpot(song,[notes[5]]),null);
});
test("practice includes a sustained note crossing the first and last bar",()=>{
  const {Training:T}=setup();
  const song={bpm:120,notes:[{time:1,lane:0,dur:5}]};
  assert.equal(T.barCount(song),3);
  const part=T.segment(song,2,2,.5,3);
  assert.equal(part.notes.length,1);
  assert.equal(part.notes[0].time,0);
  assert.equal(part.notes[0].dur,4);
  assert.equal(song.notes[0].dur,5);
});
