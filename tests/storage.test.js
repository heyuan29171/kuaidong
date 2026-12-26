const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function library(values = new Map(), fail = () => false) {
  const ctx = {
    window: {}, btoa, atob, localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem(key, v) {
        if (fail(key, v)) throw new Error("quota");
        values.set(key, v);
      },
      removeItem: key => values.delete(key),
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve("../js/song"), "utf8"), ctx);
  return ctx.window.SongLib;
}
const game = {score:100, rate:100, maxCombo:1};
const chart = {id:"c_example", title:"Demo", bpm:120, offset:0,
  notes:[{time:0, lane:1, dur:0}]};
const save = {v:1, best:{rain:game}, custom:[chart], settings:{calMs:30}};

test("restore all sections, rebuild metadata, and preserve empty imports after restart", () => {
  const storage = new Map();
  const lib = library(storage);
  lib.restore(JSON.stringify({...save,custom:[{...chart,source:"synth",practice:{},stars:99}]}));
  const copy = library(storage);
  assert.equal(copy.Settings.calMs, 30);
  assert.equal(copy.BestStore.get("rain").rate, 100);
  const imported = copy.CustomStore.list[0];
  assert.equal(imported.source, "custom");
  assert.equal(imported.stars, 1);
  assert.equal(imported.practice, undefined);
  copy.restore(JSON.stringify({v:1, best:{}, custom:[]}));
  assert.equal(library(storage).BestStore.get("rain"), null);
  assert.equal(library(storage).CustomStore.list.length, 0);
});

test("invalid file must never partially replace an existing save", () => {
  const storage = new Map();
  const lib = library(storage);
  lib.restore(JSON.stringify(save));
  const before = lib.backup();
  for (const entry of [null, {}, [], {v:2, best:{}},
    {best:{}, custom:[{...chart, id:"rain"}]}, {best:{}, custom:[chart, chart]},
    {best:{}, custom:[{...chart,bpm:-4}]}, {custom:[{...chart,notes:[{time:1,lane:3}]}]},
    {best:{rain:{...game,score:"100"}}}, {best:{}, settings:{noteSpeed:-1}}]) {
    assert.throws(()=>lib.restore(JSON.stringify(entry)));
    assert.equal(lib.backup(), before);
    assert.equal(library(storage).backup(), before);
  }
});

test("quota failure restores previous keys before leaving the page", () => {
  const storage = new Map();
  const lib = library(storage,(key,val)=>key==="kd_settings" && val==="{}");
  lib.restore(JSON.stringify(save));
  const before = lib.backup();
  assert.throws(()=>lib.restore(JSON.stringify({best:{},custom:[],settings:{}})));
  assert.equal(lib.backup(), before);
  assert.equal(library(storage).backup(), before);
});

test("folder lookup distinguishes inaccessible data from a new folder", async () => {
  const lib = library();
  const folder = name => ({async getFileHandle() { throw Object.assign(new Error(),{name}); }});
  assert.equal(await lib.loadFromFile(folder("NotFoundError")), null);
  await assert.rejects(lib.loadFromFile(folder("NotAllowedError")));
  let writes = 0;
  assert.equal(await lib.loadFromFile({getFileHandle:async()=>({
    getFile:async()=>({text:async()=>"existing"}),createWritable:async()=>{writes++}
  })}),"existing");
  assert.equal(writes, 0);
});

test("share codes report overflow instead of silently moving notes or damaging titles", () => {
  const lib = library();
  const valid = {...chart, title:"示例", notes:[{time:262.143, lane:0}]};
  assert.equal(lib.shareDecode(lib.shareEncode(valid)).notes[0].time, 262.143);
  assert.throws(()=>lib.shareEncode({...chart,notes:[{time:262.144,lane:0}]}));
  assert.throws(()=>lib.shareEncode({...chart,title:"长".repeat(86)}));
  assert.throws(()=>lib.shareEncode({...chart,offset:40}));
  assert.throws(()=>lib.shareEncode({...chart,bpm:0}));
});
