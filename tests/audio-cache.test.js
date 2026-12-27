const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = name => fs.readFileSync(require.resolve("../js/"+name+".js"),"utf8");

function buffer(length=64) {
  const channels=[new Float32Array(length),new Float32Array(length)];
  return {length,numberOfChannels:2,sampleRate:44100,
    getChannelData:i=>channels[i],
    copyToChannel:(values,index)=>channels[index].set(values)};
}

function fixture(entries, config={}) {
  let renders=0;
  const db={transaction(){
    const tx={objectStore(){return {
      get(key) {
        const request={};
        queueMicrotask(()=>{request.result=structuredClone(entries.get(key));request.onsuccess();});
        return request;
      },
      put(value,key) {
        if(config.full)throw Error("Quota");
        entries.set(key,structuredClone(value));queueMicrotask(()=>tx.oncomplete());
      },
    }}};
    return tx;
  }};
  const env={
    Float32Array,Event,dispatchEvent(){},
    localStorage:{getItem(){return null},setItem(){},removeItem(){}},
    indexedDB:{open(){const r={};queueMicrotask(()=>{r.result=db;r.onsuccess()});return r}},
    navigator:{storage:{estimate:async()=>({quota:config.quota??1e9,usage:0})}},
    AudioEngine:{
      ensureCtx:()=>({createBuffer:(_,length)=>buffer(length)}),
      renderSong:async()=>{renders++;return config.render?config.render(renders):buffer()}
    }
  };
  env.window=env;
  vm.runInNewContext(read("song"),env);
  const lib=env.SongLib;
  return {load:n=>lib.ensureBuiltinAudio(lib.BUILTIN[n]),renders:()=>renders,lib};
}

test("simultaneous requests coalesce, replay is hot and a new page can read one PCM entry",async()=>{
  const cache=new Map();
  const a=fixture(cache);
  const [one,two]=await Promise.all([a.load(0),a.load(0)]);
  assert.equal(one,two);
  assert.equal(one,await a.load(0));
  assert.equal(a.renders(),1);
  assert.equal(cache.size,1);
  const saved=Array.from(cache.values())[0];
  assert.deepEqual(Object.keys(saved).sort(),["channels","id","length","sampleRate"]);
  const b=fixture(cache);
  const fromDisk=await b.load(0);
  assert.equal(fromDisk.length,one.length);
  assert.equal(b.renders(),0);
  await b.load(1);
  assert.equal(b.renders(),1);
  assert.equal(cache.size,1);
  assert.equal(Array.from(cache.values())[0].id,b.lib.BUILTIN[1].id);
});

test("player charts cannot enter the builtin cache, even with a matching id",async()=>{
  const a=fixture(new Map());
  assert.equal(await a.lib.ensureBuiltinAudio({...a.lib.BUILTIN[0],source:"custom"}),null);
  assert.equal(a.renders(),0);
});
test("bad cache, scarce storage or a failed write do not disable play",async()=>{
  for(const cfg of [{full:true},{quota:100}]){
    const cache=new Map();
    const a=fixture(cache,cfg);
    assert.ok(await a.load(0));assert.ok(await a.load(0));
    assert.equal(cache.size,0);assert.equal(a.renders(),1);
  }
  const cache=new Map([["builtin_audio_recent_v4",{id:"twinkle",length:100,sampleRate:44100,channels:[new Float32Array(10)]}]]);
  const a=fixture(cache);
  assert.ok(await a.load(0));assert.equal(a.renders(),1);
});
test("a failed render can be retried and a late render cannot replace a newer selection",async()=>{
  const cache=new Map();
  let finish;
  const a=fixture(cache,{render:async n=>{
    if(n===1)throw Error("failure");
    if(n===2)return new Promise(r=>{finish=r});
    return buffer();
  }});
  assert.equal(await a.load(0),null);
  const delayed=a.load(0);
  await new Promise(r=>setImmediate(r));
  const next=await a.load(1);
  finish(buffer());await delayed;
  assert.equal(next,await a.load(1));
  assert.equal(a.renders(),3);
  assert.equal(Array.from(cache.values())[0].id,a.lib.BUILTIN[1].id);
});
test("a double-clicked offline copy never issues a leaderboard request",async()=>{
  const env={location:{protocol:'file:'},fetch(){throw Error("unexpected network")},localStorage:{getItem(){return "0"}}};
  env.window=env;
  vm.runInNewContext(read("leaderboard"),env);
  const api=env.Leaderboard;
  assert.equal(api.isOfflineFile(),true);assert.equal(api.isLocalOnly(),true);
  assert.equal(api.setLocalOnly(false),false);
  assert.equal(api.isConfigured(),false);
  await assert.rejects(api.fetchTop("rain"));
});
