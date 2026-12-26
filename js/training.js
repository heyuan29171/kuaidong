/* Practice and review stay local. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const defaults = ["asdf", "jkl;"];
  const valid = keys => Array.isArray(keys) && keys.length === 2 &&
    keys.every(k => typeof k === "string" && /^[a-oq-z0-9;,./]{1,4}$/.test(k)) &&
    new Set(keys.join("")).size === keys.join("").length;
  function keys() {
    const stored = SongLib.Settings.data.bindings;
    return valid(stored) ? stored : defaults;
  }
  function lane(key) {
    return key.length === 1 ? keys().findIndex(k => k.includes(key.toLowerCase())) : -1;
  }
  function persist(changes) {
    const settings = SongLib.Settings;
    Object.assign(settings.data, changes);
    try { localStorage.setItem(settings.key, JSON.stringify(settings.data)); }
    catch { return false; }
    return true;
  }
  function day(d = new Date()) {
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }
  function daily() { return SongLib.BUILTIN[day() % SongLib.BUILTIN.length]; }
  function history() {
    const entries = SongLib.Settings.data.runs;
    return Array.isArray(entries) ? entries.filter(e => e && Number.isFinite(e.rate)) : [];
  }
  function record(song, rate) {
    const runs = history();
    runs.push({ id: song.id, day: day(), rate });
    persist({ runs: runs.slice(-200) });
  }
  function trend(song) {
    const runs = history().filter(r => r.id === song.id).slice(-8);
    return runs.length ? "最近达成率 · " + runs.map(r => r.rate + "%").join(" → ") : "";
  }
  function refresh() {
    const song = daily();
    const scores = history().filter(r => r.id === song.id && r.day === day());
    const best = Math.max(0, ...scores.map(r => r.rate));
    $("daily").textContent = "今日挑战 · " + song.title + (best >= 90 ? " ✓ " + best + "%" : " · 目标 90%");
    for (const selector of [".key-hint b", ".lane-label", ".calib-key"]) {
      document.querySelectorAll(selector).forEach((node, i) => {
        node.textContent = keys()[i].toUpperCase().split("").join(" ");
      });
    }
  }
  function review(notes) {
    const hits = notes.filter(n => n.result && n.result !== "miss" && Number.isFinite(n.delta));
    const early = hits.filter(n => n.delta < 0).length;
    const late = hits.filter(n => n.delta > 0).length;
    const error = hits.reduce((sum, n) => sum + Math.abs(n.delta), 0);
    function accuracy(lane) {
      const group = notes.filter(n => n.lane === lane);
      const points = group.reduce((v, n) => v + (n.result === "perfect" ? 100 : n.result === "good" ? 80 : 0), 0);
      return group.length ? accuracyRate(points, group.length) + "%" : "—";
    }
    return "偏早 " + early + " · 偏晚 " + late + " · 平均绝对误差 " +
      (hits.length ? Math.round(error * 1000 / hits.length) + " ms" : "—") +
      "\n左轨达成率 " + accuracy(0) + " · 右轨达成率 " + accuracy(1);
  }
  // Near-perfect runs must never round up to a full clear.
  function accuracyRate(points, count) {
    if (!count) return 0;
    return points === count * 100 ? 100 : Math.min(99, Math.round(points / count));
  }
  function barCount(song) {
    const last = song.notes.reduce((t, n) => Math.max(t, n.time), 0);
    return Math.floor((last + 0.0005) * song.bpm / 240) + 1;
  }
  function segment(song, first, last, speed, loops) {
    if (![first, last].every(Number.isInteger) || first < 1 || first > last || last > barCount(song) ||
        ![0.5, 0.75, 1].includes(speed) || ![1, 3, 5].includes(loops)) return null;
    const bar = 240 / song.bpm, start = (first - 1) * bar, end = last * bar;
    const notes = song.notes.filter(n => n.time >= +start.toFixed(3) && n.time < +end.toFixed(3))
      .map(n => ({ ...n, time: Math.max(0, n.time - start) / speed,
        dur: Math.min(n.dur || 0, Math.max(0, end - n.time)) / speed }));
    if (!notes.length) return null;
    return { ...song, notes, offset: 1.3, bpm: song.bpm * speed,
      practice: { start, speed, loops, length: (end - start) / speed, first, last } };
  }
  let target;
  function open(song) {
    target = song;
    $("practice-title").textContent = song.title + " · 共 " + barCount(song) + " 小节";
    $("bar-from").max = $("bar-to").max = barCount(song);
    $("bar-from").value = 1;
    $("bar-to").value = Math.min(4, barCount(song));
    $("practice-error").textContent = "";
    $("practice").showModal();
  }
  function bind(play) {
    $("daily").onclick = () => play(daily());
    $("start-practice").onclick = () => {
      const part = segment(target, +$("bar-from").value, +$("bar-to").value,
        +$("practice-speed").value, +$("practice-loops").value);
      if (!part) {
        $("practice-error").textContent = "请检查起止小节，范围内至少要有一个音符。";
        return;
      }
      $("practice").close();
      play(part);
    };
    $("btn-keys").onclick = () => {
      [$("keys-left").value, $("keys-right").value] = keys();
      $("keys-error").textContent = "";
      $("key-settings").showModal();
    };
    $("keys-default").onclick = () => {
      [$("keys-left").value, $("keys-right").value] = defaults;
    };
    $("keys-save").onclick = () => {
      const bindings = ["keys-left", "keys-right"].map(id => $(id).value.trim().toLowerCase());
      if (!valid(bindings)) {
        $("keys-error").textContent = "每轨填 1 至 4 个键，不能重复。P 用于暂停。";
        return;
      }
      const saved = persist({ bindings });
      refresh();
      $("key-settings").close();
      if (!saved) alert("浏览器未保存设置，键位仅本次有效。");
    };
    window.addEventListener("focus", refresh);
  }
  window.Training = { lane, record, review, refresh, open, bind, trend, segment, accuracyRate };
})();
