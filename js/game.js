/* =========================================================
 * 双轨下落游戏核心（game.js）
 * 玩法：音符从轨道顶部下落，落入判定线中央的靶心圆圈即最佳时机。
 * 左右轨道使用当前键位设置。普通音符敲击，长按音符按住不放。
 * 双押音符需两轨同时按下（有提示）。玩家敲击即演奏旋律。
 * ========================================================= */
(function () {
  "use strict";

  const APPROACH = 1.3;          // 音符提前多少秒开始下落（默认流速）
  let approach = APPROACH;     // 实际流速（可被设置覆盖）
  const JUDGE_LINE_RATIO = 0.78; // 判定线在轨道中的纵向比例
  const WINDOW = { perfect: 0.055, miss: 0.16, release: 0.2 };
  const EPS = 1e-9; // Keep inclusive timing boundaries stable after clock subtraction.
  const DEFAULT_ROOTS = [60, 55, 57, 53];

  const $ = (id) => document.getElementById(id);
  const el = {
    notes: [$("notes-0"), $("notes-1")],
    area: document.querySelector(".play-area"),
    pop: $("judge-pop"),
    hudScore: $("hud-score"),
    hudCombo: $("hud-combo"),
    avatarCombo: $("avatar-combo"),
    hudProgress: $("hud-progress"),
    timer: $("progress-fill"),
    songTitle: $("game-song-title"),
    songMeta: $("game-song-meta"),
    stateTip: $("game-state-tip"),
    result: $("result-panel"),
    res: {
      title: $("result-title"), score: $("res-score"), maxcombo: $("res-maxcombo"),
      perfect: $("res-perfect"), good: $("res-good"), miss: $("res-miss"),
      rate: $("res-rate"), record: $("res-record"), save: $("res-save"), rks: $("res-rks"),
    },
  };

  /* ---------- 打歌助手角色 ---------- */
  function setAvatar(state) {
    const img = document.getElementById("avatar-img");
    const msg = document.getElementById("avatar-msg");
    if (!img || window.SongLib?.Settings?.data?.focusPlay === true) return;
    /* 切换图片 */
    const src = state === "perfect" ? "img/lycaon-happy.svg"
              : state === "good"    ? "img/lycaon-excite.svg"
              : state === "miss"    ? "img/lycaon-sad.svg"
              : "img/lycaon-idle.svg";
    img.src = src;
    /* 触发动画类 */
    img.classList.remove("jump", "nod", "dodge");
    if (state === "perfect") img.classList.add("jump");
    else if (state === "good") img.classList.add("nod");
    else if (state === "miss") img.classList.add("dodge");
    /* 气泡 */
    const txt = state === "perfect" ? "PERFECT" : state === "good" ? "GOOD" : "MISS";
    msg.textContent = txt;
    msg.className = "avatar-msg show " + state;
    clearTimeout(avatarTimer);
    avatarTimer = setTimeout(() => {
      img.src = "img/lycaon-idle.svg";
      img.classList.remove("jump", "nod", "dodge");
      msg.classList.remove("show");
    }, 700);
  }

  let state = "idle"; // idle | playing | paused | finished
  let song = null;
  let audioBuf = null;
  let notes = [];
  let nextNote = 0;
  const active = new Set(); // Visible notes, unfinished holds and fading hits.
  const barLines = new Map();
  let barDuration = 2;
  let progress = -1;
  let baseTime = 0;
  let offset = 0;
  let songOffset = 0;
  let raf = null;
  let lastNoteTime = 0;
  let pxPerSec = 100;
  const inputs = [new Set(), new Set()];
  let round = 1;
  let loadToken = 0;
  let session = 0;
  let avatarTimer = null;
  let comboTimer = null;
  let pausedAt = 0;            // 暂停时刻的歌曲时间
  let stats = { score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, miss: 0 };

  let judgeYCache = 300;
  function recalcJudgeY() {
    judgeYCache = el.area ? el.area.clientHeight * JUDGE_LINE_RATIO : 300;
    pxPerSec = judgeYCache / approach;
  }

  function rootAt(now) {
    // Match the existing 120 ms lookahead, independent of the player's calibration.
    const bar = Math.max(0, Math.floor((now + offset - songOffset + 0.12) / barDuration));
    return song.prog?.length ? song.prog[bar % song.prog.length].r : DEFAULT_ROOTS[bar % 4];
  }

  function syncFocus() {
    const enabled = window.SongLib?.Settings?.data?.focusPlay === true;
    el.area?.classList?.toggle?.("focus-play", enabled);
    const button = $("btn-focus");
    button?.setAttribute?.("aria-pressed",String(enabled));
    if (el.avatarCombo) el.avatarCombo.textContent = stats?.combo || 0;
  }

  function loadSong(songObj) {
    loadToken++;
    song = songObj;
    audioBuf = song.audioBuf || null;
    el.songTitle.textContent = song.title;
    el.songMeta.textContent =
      (song.artist || "") + " · " + song.bpm + " BPM · " + (song.level || "简单");
    el.stateTip.textContent = "按轨道上的键或轻触左右半屏，长条请按住。";
  }

  /* 加载 BGM 音频（上传曲=原曲音频；内置曲=本地渲染的固定旋律音频）；返回是否成功 */
  async function loadAudio() {
    const current = song;
    const token = loadToken;
    try {
      let buffer = current.audioBuf || null;
      if (current.audioId) {
        const ab = await SongLib.getAudio(current.audioId);
        if (!ab) return false;
        buffer = await AudioEngine.decodeFile(ab);
      } else if (current.source === "synth") {
        // Always render the complete source. Never cache a practice clip as the full song.
        const source = SongLib.BUILTIN.find(s => s.id === current.id);
        if (!source) return false;
        buffer = await SongLib.ensureBuiltinAudio(source);
      }
      if (token !== loadToken) return false;
      audioBuf = buffer;
      return !!buffer || (!current.audioId && current.source !== "synth");
    } catch (e) { console.warn("BGM 加载失败", e); return false; }
  }

  function playFrom(when, seconds) {
    if (!audioBuf) return;
    const p = song.practice;
    const speed = p?.speed || 1;
    // A negative chart offset can put the intended start before the audio clock.
    const late = Math.max(0, AudioEngine.currentTime() - when);
    when += late;
    seconds += late;
    const from = (p?.start || 0) + Math.max(0, seconds) * speed;
    if (from >= audioBuf.duration) return;
    const at = when + Math.max(0, -seconds);
    const bgmSrc = AudioEngine.playBuffer(audioBuf, at, false, from, true, speed);
    if (p && bgmSrc) bgmSrc.stop(at + Math.max(0, p.length - Math.max(0, seconds)));
  }

  function start(nextRound = 1) {
    if (!song || state === "playing") return;
    const ctx = AudioEngine.ensureCtx();
    if (!ctx) return;
    session++;
    round = nextRound;
    const p = song.practice;
    if (p) el.stateTip.textContent = "练习 · 第 " + p.first + "–" + p.last + " 小节 · " +
      p.speed + "× · 第 " + round + "/" + p.loops + " 轮";
    else el.stateTip.textContent = "按轨道上的键或轻触左右半屏，长条请按住。";
    state = "playing";
    syncFocus();
    songOffset = song.offset || 0;
    const calMs = (window.SongLib && window.SongLib.Settings) ? window.SongLib.Settings.calMs : 0;
    offset = songOffset + calMs / 1000;   /* 判定时间轴 = 歌曲偏移 + 玩家校准偏移 */
    approach = (window.SongLib && window.SongLib.Settings) ? (window.SongLib.Settings.noteSpeed || APPROACH) : APPROACH;
    clearTrack();
    recalcJudgeY();
    notes = song.notes.slice().sort((a, b) => a.time - b.time || a.lane - b.lane).map((n) => ({
      time: n.time, lane: n.lane, midi: n.midi, dur: n.dur || 0,
      el: null, judged: false, result: null, holding: false,
    }));
    lastNoteTime = notes.reduce((end, n) => Math.max(end, n.time + n.dur), p?.length || 0.001);
    nextNote = 0;
    barDuration = 240 / song.bpm;
    inputs.forEach(keys => keys.clear());
    // Practice speeds can produce fractional milliseconds. Compare the same
    // rounded timestamp on both sides of a chord.
    for (let first = 0; first < notes.length;) {
      const ms = Math.round(notes[first].time * 1000);
      let end = first + 1, lanes = 1 << notes[first].lane;
      while (end < notes.length && Math.round(notes[end].time * 1000) === ms) {
        lanes |= 1 << notes[end++].lane;
      }
      if (lanes === 3) for (let i = first; i < end; i++) notes[i].double = true;
      first = end;
    }
    stats = { score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, miss: 0 };
    updateHud();
    el.res.record.textContent = "";
    $("result-panel").classList.add("hidden");
    progress = 0;
    el.hudProgress.textContent = "0%";
    if (el.timer?.style) el.timer.style.transform = "scaleX(0)";
    baseTime = ctx.currentTime + 0.2;
    playFrom(baseTime + songOffset, 0);

    raf = requestAnimationFrame(tick);
    if (document.hidden) pause();
  }

  function clearTrack(rewind = false) {
    for (const n of active) {
      n.el = null;
      if (!rewind || (n.judged && !n.holding)) active.delete(n);
    }
    for (const lane of el.notes) lane.innerHTML = "";
    el.pop.innerHTML = "";
    for (const line of barLines.values()) line.remove();
    barLines.clear();
  }

  function elapsed() {
    return AudioEngine.currentTime() - baseTime - offset;
  }

  // Use the audio clock for both animation frames and input. A slow frame must
  // not let a late press save a missed hold, or erase a newer hit's combo.
  function advance(now) {
    let missed = false;
    while (nextNote < notes.length && notes[nextNote].time <= now + approach) {
      const n = notes[nextNote++];
      if (now - n.time > WINDOW.miss + EPS) {
        judgeNote(n, "miss", now);
        missed = true;
      } else active.add(n);
    }
    for (const n of active) {
      if (!n.judged && now - n.time > WINDOW.miss + EPS) {
        judgeNote(n, "miss", n.time + WINDOW.miss);
        missed = true;
      }
      if (n.holding && n.resumeAt != null && now + EPS >= n.resumeAt) {
        if (inputs[n.lane].size) {
          n.resumeAt = null;
          n.el?.classList.add("hit");
        } else if (now - n.resumeAt > WINDOW.miss + EPS) {
          judgeNote(n, "miss", now);
          missed = true;
        }
      }
      if (n.holding && n.resumeAt == null && now >= n.time + n.dur) completeHold(n, now);
      if (n.judged && !n.holding && (!n.el || now >= n.removeAt)) {
        n.el?.remove();
        n.el = null;
        active.delete(n);
      }
    }
    // Count every missed note, but avoid a burst of simultaneous sounds and
    // animations when a frame catches up after a stall.
    if (missed) feedback("miss", now);
  }

  function drawBars(now) {
    const first = Math.max(0, Math.ceil(now / barDuration));
    const last = Math.floor(Math.min(now + approach, lastNoteTime + barDuration) / barDuration);
    for (const [i, line] of barLines) {
      if (i < first || i > last) { line.remove(); barLines.delete(i); }
    }
    for (let i = first; i <= last; i++) {
      let line = barLines.get(i);
      if (!line) {
        line = document.createElement("div");
        line.className = "beat-line";
        el.area.appendChild(line);
        barLines.set(i, line);
      }
      line.style.transform = "translateY(" + (judgeYCache + (now - i * barDuration) * pxPerSec) + "px)";
    }
  }

  function drawNote(n, now) {
    const head = n.resumeAt ?? n.time;
    if (head > now + approach) return;
    const holding = n.holding && n.resumeAt == null;
    if (!n.el) {
      const d = document.createElement("div");
      d.className = "note" + (n.dur > 0 ? " hold" : "");
      if (n.double) d.classList.add("double");
      if (holding) d.classList.add("hit");
      if (!n.dur) d.textContent = "·";
      el.notes[n.lane].appendChild(d);
      n.el = d;
    }
    if (n.judged && !n.holding) return;
    const y = holding ? judgeYCache : Math.min(judgeYCache * 1.05, judgeYCache + (now - head) * pxPerSec);
    if (n.dur > 0) {
      const h = Math.max(10, pxPerSec * (n.time + n.dur - (holding ? now : head)));
      n.el.style.transform = "translateX(-50%) translateY(" + (y - h) + "px)";
      n.el.style.height = h + "px";
    } else {
      n.el.style.transform = "translate(-50%, -50%) translateY(" + y + "px)";
    }
  }

  function tick() {
    if (state !== "playing") return;
    const now = elapsed();
    advance(now);
    drawBars(now);
    for (const n of active) drawNote(n, now);
    const pct = Math.min(100, Math.max(0, Math.round(now / lastNoteTime * 100)));
    if (pct !== progress) {
      progress = pct;
      el.hudProgress.textContent = pct + "%";
      if (el.timer?.style) el.timer.style.transform = "scaleX(" + pct / 100 + ")";
    }
    if (now > lastNoteTime + (song.practice ? 0.22 : 1.2)) {
      finish();
      return;
    }
    raf = requestAnimationFrame(tick);
  }

  function judge(lane, now) {
    let best = null, distance = Infinity;
    for (const n of active) {
      if (n.lane !== lane || n.judged) continue;
      const dt = Math.abs(now - n.time);
      if (dt <= WINDOW.miss + EPS && dt < distance) { best = n; distance = dt; }
    }
    if (!best) return;
    const result = distance <= WINDOW.perfect + EPS ? "perfect" : "good";
    best.delta = now - best.time;
    judgeNote(best, result, now);
    feedback(result, now);
    AudioEngine.playNote(best, AudioEngine.currentTime(), song.volume, rootAt(now));
  }

  function release(lane, now) {
    let missed = false;
    for (const n of active) {
      if (n.lane !== lane || !n.holding || n.resumeAt != null) continue;
      if (n.time + n.dur - now > WINDOW.release + EPS) {
        judgeNote(n, "miss", now);
        missed = true;
      } else completeHold(n, now);
    }
    if (missed) feedback("miss", now);
  }

  function judgeNote(n, result, now) {
    if (n.holding && result === "miss") {
      stats[n.result]--;
      stats.score -= n.result === "perfect" ? 100 : 80;
      n.holding = false;
      if (n.el) n.el.classList.remove("hit");
    }
    n.judged = true;
    n.result = result;
    if (result === "perfect") {
      stats.perfect++;
      stats.score += 100;
      stats.combo++;
    } else if (result === "good") {
      stats.good++;
      stats.score += 80;
      stats.combo++;
    } else {
      stats.miss++;
      stats.combo = 0;
    }
    stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
    if (n.dur > 0 && result !== "miss") {
      n.holding = true; /* 长按开始保持 */
    }
    if (n.el) {
      n.el.classList.add(result === "miss" ? "missed" : "hit");
    }
    n.removeAt = now + (result === "miss" ? 0.34 : 0.25);
  }

  function feedback(result, now) {
    if (result === "miss") AudioEngine.sfxMiss(rootAt(now));
    else AudioEngine.sfxHit(result, rootAt(now));
    setAvatar(result);
    showPop(result);
    updateHud();
  }

  function completeHold(n, now) {
    n.holding = false;
    n.removeAt = now + 0.15;
    n.el?.classList.add("hold-done");
  }

  function showPop(result) {
    const t = result === "perfect" ? "PERFECT" : result === "good" ? "GOOD" : "MISS";
    const d = document.createElement("div");
    d.className = "pop " + result;
    d.textContent = t;
    el.pop.appendChild(d);
    setTimeout(() => d.remove(), 400);
  }

  function updateHud() {
    el.hudScore.textContent = stats.score;
    el.hudCombo.textContent = stats.combo;
    if (el.avatarCombo && window.SongLib?.Settings?.data?.focusPlay !== true) {
      el.avatarCombo.textContent = stats.combo;
      clearTimeout(comboTimer);
      if (stats.combo > 0) {
        el.avatarCombo.classList.add("pop");
        comboTimer = setTimeout(() => el.avatarCombo.classList.remove("pop"), 150);
      } else el.avatarCombo.classList.remove("pop");
    }
  }

  function finish() {
    if (state !== "playing") return;
    try {
      state = "finished";
      cancelAnimationFrame(raf);
      raf = null;
      clearTrack();
      AudioEngine.stopBGM();
      AudioEngine.silence();
      if (song.practice && round < song.practice.loops) {
        start(round + 1);
        return;
      }
      const rate = Training.accuracyRate(stats.score, notes.length);
      // An early release turns a previously counted hold into a miss.
      let streak = 0;
      stats.maxCombo = 0;
      for (const n of notes) {
        streak = n.result === "perfect" || n.result === "good" ? streak + 1 : 0;
        stats.maxCombo = Math.max(stats.maxCombo, streak);
      }
      el.res.title.textContent = song.title;
      el.res.score.textContent = stats.score;
      el.res.maxcombo.textContent = stats.maxCombo;
      el.res.perfect.textContent = stats.perfect;
      el.res.good.textContent = stats.good;
      el.res.miss.textContent = stats.miss;
      el.res.rate.textContent = rate + "%";
      el.res.record.textContent = "";
      if (el.res.rks) el.res.rks.textContent = SongLib.rksOf(song.level, rate).toFixed(2);
      const offer = $("btn-offer-rank");
      offer.hidden = true;
      offer.onclick = null;
      el.result.classList.remove("hidden");
      el.stateTip.textContent = "完成！";

      $("review").textContent = Training.review(notes);
      const retryBars = $("btn-retry-bars");
      const spot = Training.weakSpot?.(song, notes);
      if (retryBars) {
        retryBars.hidden = !spot;
        retryBars.onclick = null;
        if (spot) {
          const completedSong = song;
          retryBars.textContent = "练习第 " + spot.first + (spot.first === spot.last ? "" : "–" + spot.last) + " 小节";
          retryBars.onclick = () => Training.open(completedSong, spot);
        }
      }
      document.querySelector(".res-rks-line").hidden = !!song.practice;
      if (song.practice) {
        el.res.record.textContent = "练习 · 第 " + round + " 轮";
        el.res.save.textContent = "本次练习不记成绩，不上榜";
        return;
      }
      Training.record(song, rate);
      $("review").textContent += "\n" + Training.trend(song);

      /* 记录最佳成绩（不阻塞结算显示） */
      const r = SongLib.BestStore.update(song.id, {
        score: stats.score, maxCombo: stats.maxCombo, rate, date: new Date().toISOString(),
      });
      if (el.res.record) el.res.record.textContent = r.isNew ? "★ 新纪录！" : "";
      if (el.res.save) {
        el.res.save.textContent = "正在保存成绩…";
        const token = session;
        SongLib.syncToFile().then((ok) => {
          if (token !== session || state !== "finished") return;
          const sv = document.getElementById("res-save");
          if (sv) sv.textContent = ok ? "✓ 成绩已保存到本地文件夹" :
            SongLib.storageOK() ? "已存入浏览器。可在曲库导出存档。" : "浏览器存储不可用，请在曲库导出存档。";
        }).catch(() => {
          if (token === session && state === "finished") el.res.save.textContent = "未能确认保存，请在曲库导出存档。";
        });
      }
      // No status or score request during settlement. The player chooses whether to connect.
      if (window.Leaderboard?.isConfigured() && SongLib.BUILTIN.includes(song) && stats.score > 0) {
        const result = {score: stats.score, rate, alias: Leaderboard.newAlias()};
        const completed = song;
        offer.hidden = false;
        offer.onclick = () => window.Main.showRankSubmit(completed, result);
      }
    } catch (e) { /* 任何异常都不影响结算界面显示 */ }
  }

  function pause() {
    if (state !== "playing") return;
    pausedAt = elapsed();
    advance(pausedAt);
    for (const n of active) {
      if (!n.holding || n.resumeAt != null) continue;
      // The head was already scored. Rejoin the remaining tail at the pause
      // point without awarding another hit or changing its original grade.
      if (n.time + n.dur - pausedAt <= WINDOW.release + EPS) completeHold(n, pausedAt);
      else n.resumeAt = Math.max(n.time, pausedAt);
    }
    state = "paused";
    cancelAnimationFrame(raf); raf = null;
    AudioEngine.stopBGM();
    AudioEngine.silence();
    const ov = document.getElementById("pause-overlay");
    if (ov) ov.classList.remove("hidden");
    const bp = document.getElementById("btn-pause");
    if (bp) bp.textContent = "继续";
  }

  function resume() {
    if (state !== "paused") return;
    const ctx = AudioEngine.ensureCtx();
    if (!ctx) return;
    /* 从暂停处往前回退 3 秒（最多回到开头）继续 */
    const resumeTime = Math.max(-Math.max(songOffset, 0), pausedAt - 3);
    const t0 = AudioEngine.currentTime() + 0.2;
    state = "playing";
    /* 重新对齐时间轴：让 elapsed() 从 resumeTime 继续 */
    baseTime = t0 - resumeTime - offset;
    /* 重新播放 BGM，从 resumeTime 对应的音频位置继续 */
    /* 播放前先停掉所有残留 BGM，确保不会与旧音乐叠加 */
    AudioEngine.stopBGM();
    playFrom(t0, resumeTime + offset - songOffset);
    clearTrack(true);
    inputs.forEach(keys => keys.clear());
    raf = requestAnimationFrame(tick);
    const ov = document.getElementById("pause-overlay");
    if (ov) ov.classList.add("hidden");
    const bp = document.getElementById("btn-pause");
    if (bp) bp.textContent = "暂停";
  }

  function restart() {
    if (state !== "paused") return;
    cancelAnimationFrame(raf); raf = null;
    AudioEngine.stopBGM();
    AudioEngine.silence();
    const ov = document.getElementById("pause-overlay");
    if (ov) ov.classList.add("hidden");
    const bp = document.getElementById("btn-pause");
    if (bp) bp.textContent = "暂停";
    start();
  }

  function exit() {
    session++;
    loadToken++;
    song = null;
    audioBuf = null;
    const post = $("btn-offer-rank");
    if (post) { post.hidden = true; post.onclick = null; }
    const retry = $("btn-retry-bars");
    if (retry) { retry.hidden = true; retry.onclick = null; }
    if (state === "playing" || state === "paused" || state === "finished") {
      cancelAnimationFrame(raf);
      raf = null;
      clearTrack();
      notes = [];
      AudioEngine.stopBGM();
      AudioEngine.silence();
      const ov = document.getElementById("pause-overlay");
      if (ov) ov.classList.add("hidden");
      const bp = document.getElementById("btn-pause");
      if (bp) bp.textContent = "暂停";
      state = "idle";
      $("result-panel").classList.add("hidden");
    }
  }

  function press(lane, id) {
    if (state !== "playing" || inputs[lane].has(id)) return;
    const now = elapsed();
    advance(now);
    inputs[lane].add(id);
    judge(lane, now);
  }
  function lift(lane, id) {
    if (!inputs[lane].has(id)) return;
    const now = state === "playing" ? elapsed() : null;
    if (now != null) advance(now);
    inputs[lane].delete(id);
    if (now != null && !inputs[lane].size) release(lane, now);
  }
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

  /* 窗口/地址栏变化时重算判定线位置 */
  window.addEventListener("resize", recalcJudgeY);

  /* 预热：预加载角色图 + 音频上下文，减少进谱面首帧卡顿 */
  function warmup() {
    ["lycaon-idle", "lycaon-happy", "lycaon-excite", "lycaon-sad"].forEach((n) => {
      const im = new Image();
      im.src = "img/" + n + ".svg";
    });
    AudioEngine.ensureCtx();
  }

  /* 移动端触摸打歌：左右半屏触摸区（也支持鼠标点击试玩） */
  function bindTouchZone(el, lane) {
    if (!el) return;
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (state !== "playing") return;
      if (e.isTrusted && el.setPointerCapture && !el.hasPointerCapture?.(e.pointerId)) {
        try { el.setPointerCapture(e.pointerId); } catch { /* Fall back to window release. */ }
      }
      press(lane, e.pointerId);
    });
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
      el.addEventListener(event, e => lift(lane, e.pointerId));
    }
    /* 打歌区内拦截浏览器手势（滚动/双击与捏合缩放），touch-action:none 的兜底；
       只作用于触摸打歌区，打歌区以外的手势（缩放/滚动）不受影响 */
    el.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
    el.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
  }
  bindTouchZone(document.getElementById("touch-left"), 0);
  bindTouchZone(document.getElementById("touch-right"), 1);
  for (const event of ["pointerup", "pointercancel"]) {
    window.addEventListener(event, e => {
      for (const lane of [0, 1]) lift(lane, e.pointerId);
    });
  }

  window.Game = {
    loadSong,
    loadAudio,
    start,
    exit,
    warmup,
    syncFocus,
    isPlaying() { return state === "playing"; },
    isPaused() { return state === "paused"; },
    pause,
    resume,
    restart,
    currentSong() { return song; },
    handleKey(e) {
      const lane = Training.lane(e.key);
      if (lane >= 0 && state === "playing") { press(lane, e.code || e.key); e.preventDefault(); }
    },
    handleKeyUp(e) {
      // The key label may change while holding Shift or changing layouts.
      for (const lane of [0, 1]) lift(lane, e.code || e.key);
    },
    finish,
  };
})();
