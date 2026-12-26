const test = require("node:test");
const assert = require("node:assert/strict");
global.window = {};
global.SongLib = { Settings: { data: {} } };
require("../js/training.js");
const { segment, review, lane, record, trend, accuracyRate } = window.Training;
test("hundred percent requires every note to be perfect, including lane review", () => {
  assert.equal(accuracyRate(0, 0), 0);
  assert.equal(accuracyRate(30000, 300), 100);
  assert.equal(accuracyRate(29980, 300), 99);
  assert.equal(accuracyRate(29900, 300), 99);
  const hits = Array.from({length:299},()=>({lane:0,result:"perfect",delta:0}));
  assert.match(review(hits.concat([{lane:0,result:"good",delta:0.09}])), /左轨达成率 99%/);
});

test("slice on rounded bar boundaries and truncate sustained notes", () => {
  const chart = { bpm: 120, notes: [{ time: 0 }, { time: 2, dur: 3 }, { time: 4 }] };
  const part = segment(chart, 2, 2, 0.5, 3);
  assert.equal(part.bpm, 60);
  assert.deepEqual(part.notes, [{ time: 0, dur: 4 }]);
  assert.equal(part.practice.start, 2);
  assert.equal(part.practice.length, 4);
  assert.equal(chart.notes[1].dur, 3);
  assert.equal(segment(chart, 2, 1, 1, 1), null);
  assert.equal(segment(chart, 0, 2, 1, 1), null);
  assert.equal(segment(chart, 1, 2, 0, 1), null);
  assert.equal(segment(chart, 1, 2, 1, Infinity), null);
  assert.equal(segment({ bpm: 155, notes: [{ time: 1.548 }] }, 2, 2, 1, 1).notes.length, 1);
});
test("review excludes misses from timing and weights lane accuracy", () => {
  const result = review([{lane:0,result:"perfect",delta:-0.02}, {lane:1,result:"good",delta:0.08},
    {lane:1,result:"miss",delta:-0.1}]);
  assert.match(result, /偏早 1 · 偏晚 1/);
  assert.match(result, /50 ms/);
  assert.match(result, /左轨达成率 100% · 右轨达成率 40%/);
  assert.doesNotMatch(review([]), /NaN|Infinity/);
});
test("reject duplicate or reserved key bindings from imported saves", () => {
  SongLib.Settings.data.bindings = ["p","p"];
  assert.equal(lane("p"), -1);
  assert.equal(lane("A"), 0);
  SongLib.Settings.data.bindings = ["z","x"];
  assert.equal(lane("x"), 1);
  assert.equal(lane("a"), -1);
});
test("keep the last 200 local runs and show up to eight per chart", () => {
  for (let i=0; i<210; i++) record({id:"a"}, i%100);
  assert.equal(SongLib.Settings.data.runs.length, 200);
  assert.equal(trend({id:"a"}).split("→").length, 8);
  assert.equal(trend({id:"b"}), "");
});
