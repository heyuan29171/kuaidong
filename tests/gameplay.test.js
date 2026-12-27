const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Drive the actual game and key bindings with a controllable audio clock.
function fixture(notes, options = {}) {
  const nodes = new Map(), frames = new Map(), starts = [], events = {};
  let now = 0, frameId = 0, misses = 0;
  function create() {
    const classes = new Set();
    return {
      children: [], listeners: {}, style: {}, clientHeight: 500,
      set className(value) { classes.clear(); for (const c of value.split(" ")) classes.add(c); },
      classList: {
        add(...names) { names.forEach(c => classes.add(c)); },
        remove(...names) { names.forEach(c => classes.delete(c)); },
        contains(c) { return classes.has(c); },
      },
      set innerHTML(value) { assert.equal(value, ""); this.children.length = 0; },
      appendChild(child) { this.children.push(child); child.parent = this; },
      remove() {
        if (this.parent) this.parent.children = this.parent.children.filter(el => el !== this);
        this.parent = null;
      },
      addEventListener(event, fn) { this.listeners[event] = fn; },
    };
  }
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, create());
    return nodes.get(id);
  }
  const ctx = {
    document: {
      getElementById: el, createElement: create, querySelector: el,
      querySelectorAll: selector => selector === ".beat-line" ? el(".play-area").children : [],
      addEventListener(event, fn) { events[event] = fn; },
    },
    addEventListener(event, fn) { events[event] = fn; },
    SongLib: {
      Settings: { data: {}, calMs: 0 }, BUILTIN: [], rksOf: () => 0,
      BestStore: { update: () => ({ isNew: false }) }, syncToFile: async () => true, storageOK: () => true,
    },
    localStorage: { setItem() {} },
    AudioEngine: {
      ensureCtx: () => ({ currentTime: now }), currentTime: () => now,
      playBuffer(buf, when, loop, from, track, speed) {
        const src = { when, from, speed, stop(t) { this.end = t; } };
        starts.push(src);
        return src;
      },
      playNote() {}, sfxHit() {}, sfxMiss() { misses++; }, stopBGM() {}, silence() {},
    },
    requestAnimationFrame(fn) { frames.set(++frameId, fn); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    performance, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ["training", "game"]) {
    vm.runInContext(fs.readFileSync(require.resolve("../js/" + file), "utf8"), ctx);
  }
  const game = ctx.Game;
  game.loadSong({ id: "test", title: "Test", bpm: 120, notes, ...options });
  game.start();
  function at(t) { now = t + 0.2; } // Game.start schedules a 200 ms lead-in.
  function frame(t) {
    at(t);
    const callbacks = [...frames.values()];
    frames.clear();
    for (const fn of callbacks) fn();
  }
  const key = k => ({ key: k, code: "Key" + k.toUpperCase(), preventDefault() {} });
  return {
    game, el, at, frame, events, starts, frames, misses: () => misses,
    down: k => game.handleKey(key(k)), up: k => game.handleKeyUp(key(k)),
    touch(lane, event, id) {
      el(lane ? "touch-right" : "touch-left").listeners[event]({ pointerId: id, preventDefault() {} });
    },
    score: () => +el("hud-score").textContent,
    count: () => el("notes-0").children.length + el("notes-1").children.length,
  };
}

test("fractional practice times still mark both lanes and allow independent hits", () => {
  const t = 0.500333;
  const h = fixture([{ time: t, lane: 0 }, { time: t, lane: 1 }]);
  h.frame(0);
  for (const lane of [0, 1]) assert.ok(h.el("notes-" + lane).children[0].classList.contains("double"));
  h.at(t);
  h.down("a");
  h.touch(1, "pointerdown", 1);
  assert.equal(h.score(), 200);
  h.frame(2);
  assert.equal(h.el("res-rate").textContent, "100%");
});

test("only the last input on a lane breaks its hold, even across keyboard and touch", () => {
  const h = fixture([{ time: 1, lane: 0, dur: 2 }, { time: 1, lane: 1, dur: 2 }]);
  h.frame(1);
  h.touch(0, "pointerdown", 1);
  h.touch(1, "pointerdown", 2);
  h.touch(0, "pointerdown", 3);
  h.down("a");
  h.touch(0, "pointercancel", 1);
  h.touch(0, "lostpointercapture", 1);
  h.touch(0, "pointerup", 3);
  assert.equal(h.score(), 200);
  h.touch(1, "lostpointercapture", 2);
  assert.equal(h.score(), 100);
  h.at(2.81);
  h.up("a");
  h.frame(5);
  assert.equal(h.el("res-perfect").textContent, 1);
  assert.equal(h.el("res-miss").textContent, 1);
});

function pausedHold() {
  const h = fixture([{ time: 1, lane: 0, dur: 5 }, { time: 4, lane: 1 }]);
  h.frame(1.1);
  h.down("a"); // GOOD
  h.at(4);
  h.down("j");
  h.up("j");
  h.frame(4.5);
  h.events.blur();
  h.up("a");
  assert.equal(h.game.isPaused(), true);
  h.game.resume();
  return h; // The paused note must be held again at 4.5 + 0.2 + 3 = 7.7.
}

test("pausing cannot turn a partial hold into a success after rewind", () => {
  const h = pausedHold();
  h.frame(7.5);
  assert.equal(h.count(), 1);
  h.frame(7.861);
  assert.equal(h.score(), 100);
  h.frame(11);
  assert.equal(h.el("res-miss").textContent, 1);
  assert.equal(h.el("res-good").textContent, 0);
  assert.equal(h.el("res-maxcombo").textContent, 1);
});

test("rejoining early or at the late boundary preserves the original grade exactly once", () => {
  for (const time of [7.2, 7.86]) {
    const h = pausedHold();
    h.at(time);
    h.touch(0, "pointerdown", 4);
    h.frame(8.2);
    h.at(9.01);
    h.touch(0, "pointerup", 4);
    h.frame(11);
    assert.equal(h.el("res-score").textContent, 180);
    assert.equal(h.el("res-good").textContent, 1);
    assert.equal(h.el("res-perfect").textContent, 1);
    assert.equal(h.el("res-maxcombo").textContent, 2);
  }
});

test("a stalled frame cannot accept an input after the rejoin window", () => {
  const h = pausedHold();
  h.at(8.2);
  h.down("a");
  h.frame(11);
  assert.equal(h.el("res-miss").textContent, 1);
  assert.equal(h.score(), 100);
});

test("pause inside the normal 200 ms release allowance completes the hold", () => {
  const h = fixture([{ time: 1, lane: 0, dur: 1 }]);
  h.at(1);
  h.down("a");
  h.at(1.8);
  h.game.pause();
  h.game.resume();
  h.frame(6);
  assert.equal(h.el("res-perfect").textContent, 1);
});

test("long charts only mount nearby notes and bars and batch feedback after a stall", () => {
  const h = fixture(Array.from({ length: 20000 }, (_, i) => ({ time: i / 4, lane: i % 2 })));
  h.frame(0);
  assert.ok(h.count() > 0 && h.count() < 12);
  assert.ok(h.el(".play-area").children.length < 3);
  h.frame(1000);
  assert.ok(h.count() < 12);
  assert.ok(h.misses() <= 1);
  h.down("a");
  h.game.finish();
  assert.equal(h.el("res-miss").textContent, 4000);
  assert.equal(h.el("res-score").textContent, 100);
  h.game.exit();
  assert.equal(h.frames.size, 0);
  assert.equal(h.count(), 0);
});

test("negative offsets seek into the buffer without scheduling a negative Web Audio time", () => {
  const h = fixture([{ time: 1, lane: 0 }], { offset: -0.5, audioBuf: { duration: 4 } });
  assert.equal(h.starts[0].when, 0);
  assert.ok(Math.abs(h.starts[0].from - 0.3) < 1e-9);
});

test("repeated pause during rewind keeps the same unfinished tail and its release rule", () => {
  const h = pausedHold();
  h.frame(5.2); // Chart time 2.0, before the pending rejoin at 4.5.
  h.game.pause();
  h.game.resume();
  h.frame(8.5); // Chart time 3.1. The rejoin is not due yet.
  assert.equal(h.score(), 180);
  h.frame(9.5);
  assert.equal(h.count(), 1);
  h.down("a");
  h.frame(10);
  h.up("a");
  assert.equal(h.score(), 100);
  h.frame(13);
  assert.equal(h.el("res-miss").textContent, 1);
  assert.equal(h.el("res-maxcombo").textContent, 1);
});

test("a failed pointer capture still receives a release outside the lane", () => {
  const h = fixture([{ time: 1, lane: 0, dur: 1 }]);
  h.frame(1);
  const left = h.el("touch-left");
  left.hasPointerCapture = () => false;
  left.setPointerCapture = () => { throw Error("inactive pointer"); };
  left.listeners.pointerdown({ pointerId: 9, isTrusted: true, preventDefault() {} });
  assert.equal(h.score(), 100);
  h.events.pointerup({ pointerId: 9 });
  assert.equal(h.score(), 0);
  h.frame(4);
  assert.equal(h.el("res-miss").textContent, 1);
});

test("an input before the next frame resolves earlier misses before counting the new combo", () => {
  const h = fixture([{ time: 0, lane: 0 }, { time: 1, lane: 1 }, { time: 1.25, lane: 0 }]);
  h.frame(0);
  h.at(1);
  h.down("j");
  h.frame(1.1);
  assert.equal(h.el("hud-combo").textContent, 1);
  h.at(1.25);
  h.down("a");
  h.frame(3);
  assert.equal(h.el("res-maxcombo").textContent, 2);
  assert.equal(h.el("res-miss").textContent, 1);
});

test("tap windows stay inclusive at 55 and 160 ms on both sides", () => {
  const deltas = [-0.161, -0.16, -0.055, 0.055, 0.16, 0.161];
  const h = fixture(deltas.map((_, i) => ({ time: i + 1, lane: 0 })));
  deltas.forEach((dt, i) => {
    h.at(i + 1 + dt);
    h.down("a");
    h.up("a");
  });
  h.frame(8);
  assert.equal(h.el("res-perfect").textContent, 2);
  assert.equal(h.el("res-good").textContent, 2);
  assert.equal(h.el("res-miss").textContent, 2);
});

test("half-speed practice seeks correctly on resume and resets the track between rounds", () => {
  const h = fixture([{ time: 1, lane: 0 }, { time: 5, lane: 1 }], {
    bpm: 60, offset: 1.3, audioBuf: { duration: 30 },
    practice: { start: 10, speed: 0.5, loops: 3, length: 8, first: 6, last: 7 },
  });
  assert.equal(h.starts[0].when, 1.5);
  assert.equal(h.starts[0].end, 9.5);
  h.at(2.3);
  h.down("a");
  h.at(5.3); // Chart time 4.0. Rewind to 1.0.
  h.game.pause();
  h.game.resume();
  assert.equal(h.starts[1].from, 10.5);
  assert.equal(h.starts[1].speed, 0.5);
  assert.ok(Math.abs(h.starts[1].end - h.starts[1].when - 7) < 1e-9);
  h.frame(9.5);
  h.down("j");
  assert.equal(h.score(), 200);
  h.frame(13);
  assert.equal(h.score(), 0);
  assert.equal(h.count(), 0);
  assert.equal(h.starts[2].from, 10);
  h.frame(23);
  h.at(25.5);
  h.down("a");
  h.frame(33);
  assert.equal(h.game.isPlaying(), false);
  assert.equal(h.el("res-score").textContent, 100);
  assert.equal(h.el("res-miss").textContent, 1);
  assert.equal(h.frames.size, 0);
});
