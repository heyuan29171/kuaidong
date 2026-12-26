const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = name => fs.readFileSync(require.resolve("../js/" + name), "utf8");

function fixture() {
  const calls = [], elements = new Map();
  function element(name) {
    if (!elements.has(name)) {
      const classes = new Set();
      const el = {
        listeners: {}, classList: {
          add(c) { classes.add(c) }, remove(c) { classes.delete(c) },
          toggle(c, on) { on ? classes.add(c) : classes.delete(c) },
          contains(c) { return classes.has(c) },
        },
        style: {}, clientHeight: 480, appendChild() {}, replaceChildren() {}, remove() {},
        addEventListener(event, fn) { this.listeners[event] = fn },
        querySelector: element, querySelectorAll:()=>[],
        click() { if (!this.disabled) return (this.onclick || this.listeners.click)?.() },
      };
      elements.set(name, el);
    }
    return elements.get(name);
  }
  const song = { id:"rain", title:"Mock", source:"synth", bpm:120, notes:[{lane:0,time:0.5}] };
  const ctx = {
    crypto: require("node:crypto").webcrypto, AbortController, navigator:{}, addEventListener() {},
    document: { getElementById:element, querySelectorAll:()=>[], querySelector:element,
      createElement:()=>element(Symbol()), addEventListener() {} },
    SongLib: {
      BUILTIN:[song], getAllSongs:()=>[song], storageOK:()=>true, totalRks:()=>0,
      rksOf:()=>1, syncToFile:async()=>true, Settings:{calMs:0},
      BestStore:{data:{},get(){},update:()=>({isNew:false})},
    },
    Training: {bind(){},record(){},refresh(){},trend:()=>"",review:()=>"",lane:()=>0,accuracyRate:(v,n)=>v/n},
    AudioEngine: {ensureCtx:()=>({currentTime:0}), currentTime:()=>0.7, sfxHit(){}, sfxMiss(){}, playNote(){}, stopBGM(){},silence(){}},
    Editor: {redraw(){},stopPlay(){}}, performance, requestAnimationFrame(){}, cancelAnimationFrame(){},
    setInterval(){},clearInterval(){},setTimeout(){},clearTimeout(){},
    fetch:async(url,options)=>{
      calls.push({url,options});
      return {ok:true,json:async()=>({code:0,scores:[]})};
    },
  };
  ctx.window=ctx;
  vm.createContext(ctx);
  vm.runInContext(source("leaderboard").replace(/const API_BASE\s*=\s*[^;]+;/, "const API_BASE='https://example.invalid/rank';"),ctx);
  vm.runInContext(source("game"),ctx);
  vm.runInContext(source("main"),ctx);
  function finish(chart=song) {
    ctx.Main.showView("game");
    ctx.Game.loadSong(chart);
    ctx.Game.start();
    ctx.Game.handleKey({key:"a",code:"KeyA",preventDefault(){}});
    ctx.Game.finish();
    assert.equal(element("res-score").textContent,100);
  }
  return {ctx, calls, element, song, finish};
}
test("menu, recalculation, finish and cancel never contact the ranking API",async()=>{
  const {ctx,calls,element,finish}=fixture();
  ctx.Main.refresh();
  element('[data-act="rank"]').click();
  element("btn-rank-close").click();
  finish();
  assert.equal(element("btn-offer-rank").hidden,false);
  element("btn-offer-rank").click();
  element("btn-rank-submit-cancel").click();
  assert.equal(calls.length,0);
});
test("lookup and score publication require distinct confirmations",async()=>{
  const {calls,element,finish}=fixture();
  element('[data-act="rank"]').click();
  assert.equal(calls.length,0);
  await element("btn-rank-fetch").click();
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,"https://example.invalid/rank?song=rain");
  assert.equal(calls[0].options.body,undefined);
  element("btn-rank-close").click();
  finish();
  element("btn-offer-rank").click();
  assert.equal(calls.length,1);
  await element("btn-rank-submit").click();
  assert.equal(calls.length,2);
  assert.equal(calls[1].options.method,"POST");
  const row = JSON.parse(calls[1].options.body);
  assert.deepEqual(Object.keys(row).sort(),["playerId","rate","score","songId"]);
  assert.match(row.playerId,/^KD[a-f0-9]{8}$/);
  assert.equal(row.songId,"rain");
  for(const {options} of calls) {
    assert.equal(options.credentials,"omit");
    assert.equal(options.referrerPolicy,"no-referrer");
    assert.equal(options.redirect,"error");
  }
});
test("practice and custom scores stay local, even with a matching chart id",()=>{
  for (const extras of [{practice:{loops:1, speed:1, length:2}}, {source:"custom"}]) {
    const {calls,element,finish,song}=fixture();
    finish({...song,...extras});
    assert.equal(element("btn-offer-rank").hidden,true);
    assert.equal(calls.length,0);
  }
});

test("touch calibration applies a late tap as a positive offset and caps it at 200ms", () => {
  for (const delay of [0.08, 0.24, -0.1]) {
    const {ctx,element,calls}=fixture();
    let now=0, tick;
    Object.assign(ctx.AudioEngine,{currentTime:()=>now,kick(){},hat(){},playPad(){},pluck(){}});
    ctx.setInterval=fn=>{tick=fn};
    ctx.SongLib.Settings.setCal=ms=>ctx.SongLib.Settings.calMs=Math.max(-200,Math.min(200,ms));
    element("calib-start").click();
    const zone=element("calib-play");
    zone.getBoundingClientRect=()=>({left:24,width:320});
    for (let beat=0;beat<8;beat++) {
      now=0.8+beat*1.6+delay;
      tick();
      zone.listeners.pointerdown({button:0,clientX:beat%2?300:50,currentTarget:zone,preventDefault(){}});
    }
    assert.equal(element("calib-apply").hidden,false);
    element("calib-apply").click();
    assert.equal(ctx.SongLib.Settings.calMs,Math.min(200,delay*1000));
    assert.equal(calls.length,0);
  }
});

test("interrupted hold is not counted toward the best combo", () => {
  const {ctx,element,song} = fixture();
  ctx.Game.loadSong({...song,notes:[{lane:0,time:0.5,dur:1}]});
  ctx.Game.start();
  ctx.Game.handleKey({key:";",code:"Semicolon",preventDefault(){}});
  ctx.Training.lane = () => -1;
  ctx.Game.handleKeyUp({key:":",code:"Semicolon"});
  ctx.Game.finish();
  assert.equal(element("res-maxcombo").textContent,0);
  assert.equal(element("res-miss").textContent,1);
  assert.equal(element("res-score").textContent,0);
});
test("backgrounded loading pauses immediately at start", () => {
  const {ctx,song} = fixture();
  ctx.document.hidden = true;
  ctx.Game.loadSong(song);
  ctx.Game.start();
  assert.equal(ctx.Game.isPaused(),true);
});
test("invalid results are rejected before crossing the network", async () => {
  const {ctx,calls}=fixture();
  const valid={songId:"rain",playerId:"KDabcdef12",score:100,rate:80};
  for (const invalid of [{score:0},{score:10000001},{rate:-1},{rate:101},{rate:50.5},{songId:"custom"}]) {
    assert.equal((await ctx.Leaderboard.submit({...valid,...invalid})).ok,false);
  }
  assert.equal(calls.length,0);
});

test("submission strips extraneous player and file data", async()=>{
  const {ctx,calls}=fixture();
  const row={songId:"rain",playerId:"KDabcdef12",score:300,rate:90};
  await ctx.Leaderboard.submit({...row,file:"local",username:"private"});
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(calls[0].options.body),row);
});
