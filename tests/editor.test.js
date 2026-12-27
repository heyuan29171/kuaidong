const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../js/editor"), "utf8");

function fixture(width = 660, overrides = {}) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      listeners: {}, value: "", classList: { contains: () => true }, checkValidity: () => true,
      addEventListener(name, fn) { this.listeners[name] = fn; },
      click() { if (!this.disabled) this.onclick(); },
    });
    return elements.get(id);
  }
  const stats = { frames: 0, arcs: [], resizes: 0 };
  const ctx = new Proxy({
    createLinearGradient: () => ({ addColorStop() {} }),
    clearRect() { stats.frames++; stats.arcs = []; },
    arc(x, y, r) { stats.arcs.push({ x, y, r }); },
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const canvas = Object.assign(element("editor-canvas"), {
    clientWidth: width, clientHeight: 340, getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  });
  for (const key of ["width", "height"]) Object.defineProperty(canvas, key, {
    get() { return this["_" + key]; },
    set(n) { this["_" + key] = Math.floor(n); stats.resizes++; },
  });
  element("ed-snap").value = "4";
  const window = element("window");
  window.devicePixelRatio = 1.25;
  let now = 0, tick;
  const events = [];
  vm.runInNewContext(source, {
    window, document: { getElementById: element },
    setInterval(fn) { tick = fn; return 1; }, clearInterval() {},
    requestAnimationFrame() {}, cancelAnimationFrame() {},
    AudioEngine: {
      ensureCtx: () => ({ currentTime: now }), currentTime: () => now,
      playNote(n) { events.push([n.time, n.lane]); }, silence() {},
    },
    ...overrides,
  });
  function dispatch(target, name, props) {
    target.listeners[name]({ target, preventDefault() {}, ...props });
  }
  function mouse(name, x, y, extra) {
    const target = ["mousemove", "mouseup"].includes(name) ? window : canvas;
    dispatch(target, name, { target: canvas, button: 0, clientX: x, clientY: y, ...extra });
  }
  function touch(name, points, timeStamp = 0, changed = []) {
    dispatch(canvas, "touch" + name, { touches: points, changedTouches: changed, timeStamp });
  }
  const editor = window.Editor;
  const notes = () => Array.from(editor.getNotes(), n => [n.time, n.lane, n.dur]);
  return { window, element, canvas, stats, editor, notes, touch, mouse, dispatch, events,
    advance(t) { now = t; tick(); } };
}

const point = (clientX, clientY, identifier = 1) => ({ clientX, clientY, identifier });

test("off-canvas mouse moves do not redraw, fractional DPR does not resize each frame", () => {
  const { editor, mouse, stats, window } = fixture(661);
  const { frames, resizes } = stats;
  mouse("mousemove", 80, 85, { target: window });
  assert.equal(stats.frames, frames);
  editor.redraw();
  assert.equal(stats.resizes, resizes);
});

test("a hidden editor fits the chart when it first becomes visible", () => {
  const { editor, canvas, stats, mouse, notes } = fixture(0);
  assert.equal(stats.frames, 0);
  canvas.clientWidth = 660;
  editor.redraw();
  mouse("mousedown", 104, 85, { shiftKey: true });
  assert.deepEqual(notes(), [[1, 0, 0.5]]);
});

test("long unsorted imports only draw the visible notes and remain editable after panning", () => {
  const { editor, stats, mouse, notes } = fixture();
  editor.open({ notes: Array.from({ length: 20000 }, (_, i) => ({ time: 19999 - i, lane: 0 })) });
  assert.ok(stats.arcs.length > 70 && stats.arcs.length < 100, String(stats.arcs.length));
  mouse("wheel", 44, 85, { deltaY: 80000 });
  assert.ok(stats.arcs.some(a => a.x === 44));
  mouse("mousedown", 44, 85, { button: 2 });
  assert.equal(notes().length, 19999);
  assert.equal(notes().some(([t]) => t === 10000), false);
});

test("small pointer jitter leaves off-grid notes intact, one drag is one sorted undo step", () => {
  const { editor, notes, element, mouse } = fixture();
  editor.open({ notes: [{ time: 1.01, lane: 0 }, { time: 2, lane: 0 }] });
  mouse("mousedown", 105, 85);
  mouse("mousemove", 107, 86);
  mouse("mouseup", 107, 86);
  assert.equal(element("undo").disabled, true);
  assert.equal(element("remove-selected").disabled, false);
  mouse("mousedown", 105, 85);
  mouse("mousemove", 128, 85);
  mouse("mousemove", 224, 255);
  mouse("mouseup", 224, 255);
  assert.deepEqual(notes(), [[2, 0, 0], [3, 1, 0]]);
  element("undo").click();
  assert.deepEqual(notes(), [[1.01, 0, 0], [2, 0, 0]]);
  assert.equal(element("undo").disabled, true);
  element("redo").click();
  assert.deepEqual(notes(), [[2, 0, 0], [3, 1, 0]]);
});

test("touch adds on release, a stationary long press adds a hold, and selection can delete it", () => {
  const { notes, element, touch } = fixture();
  const first = point(104, 85), second = point(164, 255);
  touch("start", [first], 100);
  assert.deepEqual(notes(), []);
  touch("end", [], 190, [first]);
  touch("start", [second], 200);
  touch("end", [], 700, [second]);
  assert.deepEqual(notes(), [[1, 0, 0], [2, 1, 0.5]]);
  touch("start", [second], 800);
  touch("end", [], 810, [second]);
  element("remove-selected").click();
  assert.deepEqual(notes(), [[1, 0, 0]]);
  element("undo").click();
  assert.equal(notes().length, 2);
});

test("touch cancellation and window blur discard previews, including a resized hold", () => {
  const { editor, notes, element, touch, window, mouse, dispatch } = fixture();
  editor.open({ notes: [{ time: 1, lane: 0, dur: 0.5 }] });
  touch("start", [point(104, 102)]);
  touch("move", [point(104, 119)]);
  touch("cancel", []);
  mouse("mousedown", 104, 85);
  mouse("mousemove", 200, 255);
  dispatch(window, "blur");
  mouse("mouseup", 200, 255);
  assert.deepEqual(notes(), [[1, 0, 0.5]]);
  assert.equal(element("undo").disabled, true);
  touch("start", [point(104, 102)]);
  touch("move", [point(104, 119)]);
  touch("end", [], 100, [point(104, 119)]);
  assert.deepEqual(notes(), [[1, 0, 1]]);
});

test("pinching over a note and panning on empty space never edit the chart", () => {
  const { editor, element, touch, notes, stats } = fixture();
  editor.open({ notes: [{ time: 2, lane: 0 }, { time: 4, lane: 1 }] });
  const a = point(164, 85), b = point(284, 85, 2);
  touch("start", [a]);
  touch("move", [point(174, 85)]);
  touch("start", [a, b]);
  touch("move", [point(104, 85), point(344, 85, 2)]);
  touch("end", [a], 90, [b]);
  touch("end", [], 120, [a]);
  assert.ok(stats.arcs.some(n => n.x === 104));
  touch("start", [point(320, 150)]);
  touch("move", [point(260, 150)]);
  touch("end", [], 650, [point(260, 150)]);
  assert.ok(stats.arcs.some(n => n.x === 44));
  assert.deepEqual(notes(), [[2, 0, 0], [4, 1, 0]]);
  assert.equal(element("undo").disabled, true);
});

test("a drag cannot hide a note under another on its lane, but simultaneous lanes are allowed", () => {
  const { editor, notes, element, mouse } = fixture();
  editor.open({ notes: [{ time: 1, lane: 0 }, { time: 2, lane: 0 }] });
  mouse("mousedown", 104, 85);
  mouse("mouseup", 164, 85);
  assert.deepEqual(notes(), [[1, 0, 0], [2, 0, 0]]);
  assert.equal(element("undo").disabled, true);
  mouse("mousedown", 104, 85);
  mouse("mouseup", 164, 255);
  assert.deepEqual(notes(), [[2, 0, 0], [2, 1, 0]]);
});

test("keyboard traversal keeps the selection visible and deletion clamps the viewport", () => {
  const { editor, stats, mouse, dispatch, window, notes } = fixture();
  editor.open({ notes: [{ time: 0, lane: 0 }, { time: 120, lane: 1 }] });
  mouse("mousedown", 44, 85);
  mouse("mouseup", 44, 85);
  dispatch(window, "keydown", { key: "ArrowRight" });
  assert.ok(stats.arcs.some(a => a.r === 16 && a.y === 255 && a.x < 660));
  dispatch(window, "keydown", { key: "Delete" });
  assert.deepEqual(notes(), [[0, 0, 0]]);
  assert.ok(stats.arcs.some(a => a.x === 44));
  dispatch(window, "keydown", { key: "z", ctrlKey: true });
  dispatch(window, "keydown", { key: "a", metaKey: true });
  dispatch(window, "keydown", { key: "Backspace" });
  assert.deepEqual(notes(), []);
});

test("preview dispatch preserves the existing 60 ms window, simultaneous notes and deduplication", () => {
  const { editor, advance, events } = fixture();
  editor.open({ offset: 0, notes: [
    { time: 1.3, lane: 0 }, { time: 1, lane: 1 }, { time: 0.91, lane: 0 }, { time: 1, lane: 0 },
  ] });
  editor.playToggle();
  advance(1.16);
  advance(1.17);
  assert.deepEqual(events, [[1, 0], [1, 1]]);
  advance(1.46);
  assert.deepEqual(events, [[1, 0], [1, 1], [1.3, 0]]);
});

test("cancel, a second finger, and changing charts cannot turn pending touches into notes", () => {
  const { editor, element, touch, notes } = fixture();
  const a = point(104, 85), b = point(164, 255, 2);
  touch("start", [a]);
  touch("cancel", []);
  touch("start", [a]);
  touch("start", [a, b]);
  touch("end", [b], 300, [a]);
  touch("end", [], 320, [b]);
  assert.deepEqual(notes(), []);
  touch("start", [a]);
  editor.open({ notes: [{ time: 2, lane: 1 }] });
  touch("end", [], 650, [a]);
  assert.deepEqual(notes(), [[2, 1, 0]]);
  assert.equal(element("undo").disabled, true);
});

test("undo keeps 60 changes, discards a branched redo, and resets with a new chart", () => {
  const { editor, element, mouse, notes } = fixture();
  for (let i = 0; i < 61; i++) mouse("mousedown", 44 + 15 * (i % 31), i < 31 ? 85 : 255);
  assert.equal(notes().length, 61);
  for (let i = 0; i < 60; i++) element("undo").click();
  assert.deepEqual(notes(), [[0, 0, 0]]);
  assert.equal(element("undo").disabled, true);
  assert.equal(element("redo").disabled, false);
  mouse("mousedown", 104, 85);
  assert.equal(element("redo").disabled, true);
  editor.newSong();
  assert.equal(element("undo").disabled, true);
  assert.deepEqual(notes(), []);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const file = (n) => ({ name: n + ".test", bytes: Uint8Array.of(n).buffer });

function audioFixture() {
  const alerts = [], reads = [], writes = [], charts = [];
  const lib = {
    async getAudio(id) { reads.push(id); return file(1).bytes; },
    async saveAudio(id, bytes) { writes.push({ id, bytes }); return true; },
    CustomStore: { add(song) { charts.push(song); } },
  };
  const audio = { silence() {}, decodeFile: async () => ({ duration: 10 }) };
  class Reader {
    readAsArrayBuffer(input) {
      this.result = input.bytes;
      if (!this.result) this.onerror();
      else this.onload();
    }
  }
  const ui = fixture(660, { FileReader: Reader, SongLib: lib, AudioEngine: audio, alert: s => alerts.push(s) });
  return { ...ui, alerts, reads, writes, charts, lib, audio, button: ui.element("btn-save") };
}

test("a delayed library decode cannot attach to a different chart", async () => {
  const { editor, audio, element, alerts } = audioFixture();
  const original = deferred();
  audio.decodeFile = () => original.promise;
  editor.open({ title: "old", audioId: "old", notes: [] });
  await flush();
  editor.open({ title: "new", notes: [] });
  original.resolve({ duration: 10 });
  await flush();
  assert.equal(editor.hasAudio(), false);
  assert.equal(element("ed-title").value, "new");
  assert.equal(element("ed-audio-name").textContent, "");
  assert.deepEqual(alerts, []);
});

test("JSON imports cannot bind to a local audio id, inherit a BGM or write until saved", async () => {
  const { editor, reads, charts, writes, element } = audioFixture();
  await editor.loadAudio(file(1));
  editor.openImported({
    title: "chart", artist: "author", bpm: 145, offset: 0, volume: 0,
    notes: [{ time: 2, lane: 0 }], audioId: "foreign", audioBuf: {}, audioName: "foreign", source: "synth",
  });
  assert.equal(editor.hasAudio(), false);
  assert.equal(element("ed-audio-name").textContent, "");
  assert.equal(charts.length, 0);
  await editor.save();
  assert.deepEqual(reads, []);
  assert.deepEqual(writes, []);
  assert.equal(charts[0].audioId, null);
  assert.equal(charts[0].volume, 0);
  assert.equal(charts[0].artist, "author");
  assert.equal(charts[0].notes[0].time, 2);
});

test("while changing files, only the latest decode can unlock save and supply its bytes", async () => {
  const { editor, audio, button, alerts, charts, writes, element } = audioFixture();
  const first = deferred(), second = deferred();
  audio.decodeFile = bytes => {
    const data = new Uint8Array(bytes), index = data[0];
    data[0] = 0;
    return index === 1 ? first.promise : second.promise;
  };
  editor.loadAudio(file(1), true);
  await flush();
  editor.loadAudio(file(2), true);
  await flush();
  assert.equal(button.disabled, true);
  await editor.save();
  assert.equal(charts.length, 0);
  first.reject(new Error("stale"));
  await flush();
  assert.equal(button.disabled, true);
  assert.deepEqual(alerts, []);
  second.resolve({ duration: 10 });
  await flush();
  assert.equal(button.disabled, false);
  assert.equal(element("ed-title").value, "2");
  await editor.save();
  assert.equal(charts.length, 1);
  assert.equal(new Uint8Array(writes[0].bytes)[0], 2);
});

test("failed BGM writes preserve the source and allow retry of the same unsaved file", async () => {
  const { editor, button, lib, alerts, charts } = audioFixture();
  const source = { title: "source", source: "custom", audioId: "original", audioBuf: {}, notes: [] };
  editor.open(source);
  const replacement = file(2);
  await editor.loadAudio(replacement);
  const pending = deferred(), attempts = [];
  lib.saveAudio = (id, bytes) => {
    attempts.push({ id, bytes });
    if (attempts.length === 1) return pending.promise;
    if (attempts.length === 2) throw new Error("write failed");
    return true;
  };
  const save = editor.save();
  await editor.save();
  assert.equal(attempts.length, 1);
  pending.resolve(false);
  await save;
  assert.equal(button.disabled, false);
  await editor.save();
  assert.equal(button.disabled, false);
  assert.equal(charts.length, 0);
  assert.equal(alerts.length, 2);
  assert.equal(editor.hasAudio(), true);
  await editor.save();
  assert.equal(charts.length, 1);
  assert.equal(charts[0].audioId, attempts[2].id);
  assert.ok(attempts.every(a => a.id !== source.audioId && a.bytes === replacement.bytes));
  assert.equal(source.audioId, "original");
});

test("an old completion must not unlock or commit a different chart's in-flight save", async () => {
  const { editor, button, lib, charts, alerts } = audioFixture();
  const a = deferred(), b = deferred(), ids = [];
  lib.saveAudio = id => { ids.push(id); return ids.length === 1 ? a.promise : b.promise; };
  await editor.loadAudio(file(1), true);
  const old = editor.save();
  editor.open({ title: "other" });
  assert.equal(button.disabled, false);
  await editor.loadAudio(file(2), true);
  const current = editor.save();
  a.resolve(true);
  await old;
  assert.equal(button.disabled, true);
  assert.equal(charts.length, 0);
  assert.deepEqual(alerts, []);
  b.resolve(true);
  await current;
  assert.notEqual(ids[0], ids[1]);
  assert.equal(charts.length, 1);
  assert.equal(charts[0].audioId, ids[1]);
});

test("a failed chart insertion never reports success and retry reuses the written BGM", async () => {
  const { editor, button, lib, charts, alerts, writes } = audioFixture();
  await editor.loadAudio(file(1));
  lib.CustomStore.add = () => { throw new Error("quota"); };
  await editor.save();
  assert.equal(alerts.length, 1);
  assert.doesNotMatch(alerts[0], /已保存/);
  assert.equal(button.disabled, false);
  lib.CustomStore.add = song => charts.push(song);
  await editor.save();
  assert.equal(writes.length, 1);
  assert.equal(charts[0].audioId, writes[0].id);
});

test("two concurrent saves without a BGM create one copy", async () => {
  const { editor, charts } = audioFixture();
  await Promise.all([editor.save(), editor.save()]);
  assert.equal(charts.length, 1);
});

test("failed replacement does not cancel the original library decode", async () => {
  const { editor, audio, button, alerts, charts, writes } = audioFixture();
  const original = deferred();
  audio.decodeFile = bytes => new Uint8Array(bytes)[0] === 1 ? original.promise : Promise.reject(new Error("bad file"));
  editor.open({ title: "source", audioId: "existing", notes: [] });
  await flush();
  await editor.loadAudio(file(2));
  assert.equal(button.disabled, false);
  assert.equal(alerts.length, 1);
  original.resolve({ duration: 10 });
  await flush();
  assert.equal(editor.hasAudio(), true);
  await editor.save();
  assert.equal(charts[0].audioId, "existing");
  assert.equal(writes.length, 0);
});

test("a read error keeps an unsaved attachment, and a pending file cannot replace a JSON import", async () => {
  const { editor, audio, element, button, alerts, writes } = audioFixture();
  const first = file(1);
  await editor.loadAudio(first);
  await editor.loadAudio({ name: "unreadable" }, true);
  assert.equal(button.disabled, false);
  assert.equal(alerts.length, 1);
  await editor.save();
  assert.equal(writes[0].bytes, first.bytes);
  const delayed = deferred();
  audio.decodeFile = () => delayed.promise;
  const load = editor.loadAudio(file(2), true);
  await flush();
  editor.openImported({ title: "import", notes: [] });
  delayed.resolve({ duration: 10 });
  await load;
  assert.equal(editor.hasAudio(), false);
  assert.equal(element("ed-title").value, "import");
  assert.equal(button.disabled, false);
});
