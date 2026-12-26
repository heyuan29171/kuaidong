/* =========================================================
 * 双轨下落游戏核心（game.js）
 * 玩法：音符从轨道顶部下落，落入判定线中央的靶心圆圈即最佳时机。
 * 左轨：F / ←；右轨：J / →。普通音符敲击；长按音符按住不放；
 * 双押音符需两轨同时按下（有提示）。玩家敲击即演奏旋律。
 * ========================================================= */
(function () {
  "use strict";

  const APPROACH = 1.3;          // 音符提前多少秒开始下落（默认流速）
  let approach = APPROACH;     // 实际流速（可被设置覆盖）
  const JUDGE_LINE_RATIO = 0.78; // 判定线在轨道中的纵向比例
  const WINDOW = { perfect: 0.055, good: 0.13, miss: 0.16 };

  const $ = (id) => document.getElementById(id);
  const el = {
    notes: [$("notes-0"), $("notes-1")],
    pop: $("judge-pop"),
    hudScore: $("hud-score"),
    hudCombo: $("hud-combo"),
    avatarCombo: $("avatar-combo"),
    hudProgress: $("hud-progress"),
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
    if (!img) return;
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
  let notes = [];          // [{time,lane,midi,dur,el,judged,result,holding,holdEl}]
  let baseTime = 0;
  let offset = 0;
  let songOffset = 0;
  let timer = null;
  let raf = null;
  let bgmSrc = null;
  let beatIndex = 0;
  let nextBeatTime = 0;
  let currentRoot = 60;       // 当前 BGM 和弦根音（判定音效/无固定音高音符跟随）
  let lastNoteTime = 0;
  let pxPerSec = 100;
  const inputs = [new Set(), new Set()];
  let round = 1;
  let loadToken = 0;
  let session = 0;
  let held = [false, false];      // 当前按键按住状态
  let doubleTimes = {};           // time -> true（双押时刻）
  let barLines = [];              // 每小节辅助下落线
  let avatarTimer = null;
  let pausedAt = 0;            // 暂停时刻的歌曲时间
  let preNoteIdx = 0;          // 预创建音符进度（分批，避免一次性卡顿）
  let preLineIdx = 0;
  let stats = { score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, miss: 0 };

  let judgeYCache = 300;
  function recalcJudgeY() {
    const area = document.querySelector(".play-area");
    judgeYCache = area ? area.clientHeight * JUDGE_LINE_RATIO : 300;
    pxPerSec = judgeYCache / approach;
    for (const n of notes) {
      if (n.dur > 0 && n.el && !n.judged) n.el.style.height = pxPerSec * n.dur + "px";
    }
  }
  function judgeYpx() { return judgeYCache; }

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
    const from = (p?.start || 0) + Math.max(0, seconds) * speed;
    if (from >= audioBuf.duration) return;
    const at = when + Math.max(0, -seconds);
    bgmSrc = AudioEngine.playBuffer(audioBuf, at, false, from, true, speed);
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
    songOffset = song.offset || 0;
    const calMs = (window.SongLib && window.SongLib.Settings) ? window.SongLib.Settings.calMs : 0;
    offset = songOffset + calMs / 1000;   /* 判定时间轴 = 歌曲偏移 + 玩家校准偏移 */
    approach = (window.SongLib && window.SongLib.Settings) ? (window.SongLib.Settings.noteSpeed || APPROACH) : APPROACH;
    recalcJudgeY();
    notes = song.notes.slice().sort((a, b) => a.time - b.time || a.lane - b.lane).map((n) => ({
      time: n.time, lane: n.lane, midi: n.midi, dur: n.dur || 0,
      el: null, judged: false, result: null, holding: false,
    }));
    lastNoteTime = notes.reduce((end, n) => Math.max(end, n.time + n.dur), p?.length || 0.001);
    baseTime = ctx.currentTime + 0.2;
    beatIndex = 0;
    nextBeatTime = baseTime + songOffset; /* BGM 与鼓点只随歌曲偏移，不被校准影响 */
    inputs.forEach(keys => keys.clear());
    held = [false, false];
    doubleTimes = {};

    /* 每小节辅助下落线（4 拍一条，节拍起点落在判定线） */
    document.querySelectorAll(".beat-line").forEach((x) => x.remove());
    const barDur0 = 4 * (60 / song.bpm);
    barLines = [];
    for (let t = 0; t <= lastNoteTime + barDur0; t += barDur0) {
      barLines.push({ time: +t.toFixed(3), el: null });
    }
    /* 双押检测：按时间分组（O(n)） */
    const byTime = {};
    for (let i = 0; i < notes.length; i++) {
      const t = notes[i].time;
      (byTime[+t.toFixed(3)] = byTime[+t.toFixed(3)] || []).push(notes[i].lane);
    }
    doubleTimes = {};
    for (const t in byTime) {
      const lanes = byTime[t];
      if (lanes.includes(0) && lanes.includes(1)) doubleTimes[+t] = true;
    }
    stats = { score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, miss: 0 };
    updateHud();
    el.res.record.textContent = "";
    $("result-panel").classList.add("hidden");
    el.pop.innerHTML = "";
    el.notes[0].innerHTML = "";
    el.notes[1].innerHTML = "";

    playFrom(baseTime + songOffset, 0);

    const spb = 60 / song.bpm;
    const prog = (song.prog && song.prog.length) ? song.prog : [{ r: 60, t: 4 }, { r: 55, t: 4 }, { r: 57, t: 3 }, { r: 53, t: 4 }];
    timer = setInterval(() => {
      const now = AudioEngine.currentTime();
      while (nextBeatTime < now + 0.12) {
        /* 每小节更新和弦根音（供判定音效/无固定音高音符跟随），不产生任何 BGM 声音 */
        if (beatIndex % 4 === 0) {
          const bar = Math.floor(beatIndex / 4);
          const ch = prog[bar % prog.length];
          currentRoot = ch.r;
        }
        beatIndex++;
        nextBeatTime += spb;
      }
    }, 25);

    /* 预创建全部音符与辅助线（分批、初始隐藏），避免游戏中途创建 DOM 卡顿 */
    precreateAll();

    raf = requestAnimationFrame(tick);
    if (document.hidden) pause();
  }

  /* 分批预创建音符与辅助线：每帧最多跑 8ms，首个音符落下前（约 1.3s）完成 */
  function precreateAll() {
    preNoteIdx = 0;
    preLineIdx = 0;
    const token = session;
    const step = () => {
      if (session !== token || (state !== "playing" && state !== "paused")) return;
      const t0 = performance.now();
      while (preNoteIdx < notes.length && performance.now() - t0 < 8) {
        const n = notes[preNoteIdx++];
        if (!n.el && !n.judged) precreateNoteEl(n);
      }
      const area = document.querySelector(".play-area");
      while (preLineIdx < barLines.length && performance.now() - t0 < 8) {
        const b = barLines[preLineIdx++];
        if (b.el) continue;
        const d = document.createElement("div");
        d.className = "beat-line pre";
        area.appendChild(d);
        b.el = d;
      }
      if (preNoteIdx < notes.length || preLineIdx < barLines.length) requestAnimationFrame(step);
    };
    step();
  }

  function elapsed() {
    return AudioEngine.currentTime() - baseTime - offset;
  }

  function tick() {
    if (state !== "playing") return;
    const now = elapsed();
    const jy = judgeYpx();

    /* 每小节辅助线下落 */
    for (const b of barLines) {
      if (b.time > now + approach) break;
      if (!b.el) continue;
      if (b.el.classList.contains("pre") && now >= b.time - approach) b.el.classList.remove("pre");
      const p = Math.max(0, Math.min(1.05, (now - (b.time - approach)) / approach));
      b.el.style.transform = "translateY(" + (p * jy) + "px)";
      if (p > 1) { b.el.remove(); b.el = null; }
    }

    for (const n of notes) {
      if (n.time > now + approach) break;
      /* 兜底：分批预创建未赶上时同步创建（首个音符前必然已完成，一般不会走到） */
      if (!n.el && !n.judged && now >= n.time - approach) precreateNoteEl(n);
      if (!n.el) continue;
      if (n.el.classList.contains("pre") && now >= n.time - approach) n.el.classList.remove("pre");

      if (n.holding) {
        /* 长按：底部亮头钉在判定线上，条向上缩短 */
        const end = n.time + n.dur;
        if (now >= end) {
          completeHold(n);
        } else {
          const remain = Math.max(0, 1 - (now - n.time) / n.dur);
          const h = Math.max(10, pxPerSec * n.dur * remain);
          n.el.style.transform = "translateX(-50%) translateY(" + (jy - h) + "px)";
          n.el.style.height = h + "px";
        }
      } else {
        const p = Math.max(0, Math.min(1.05, (now - (n.time - approach)) / approach));
        /* 底部亮头在下：元素顶端 = 头位置 - 条长 */
        const y = p * jy - pxPerSec * n.dur;
        n.el.style.transform = (n.dur > 0 ? "translateX(-50%)" : "translate(-50%, -50%)") + " translateY(" + y + "px)";
      }

      /* 自动漏判 */
      if (!n.judged && now - n.time > WINDOW.miss) {
        judgeNote(n, "miss");
      }
    }

    for (const n of notes) {
      if (n.el && n.judged && !n.holding && (now - n.time > 0.5)) {
        n.el.remove();
        n.el = null;
      }
    }

    if (lastNoteTime > 0) {
      const pct = Math.max(0, Math.min(100, Math.round((now / lastNoteTime) * 100)));
      el.hudProgress.textContent = pct + "%";
    }

    if (lastNoteTime > 0 && now > lastNoteTime + (song.practice ? 0.22 : 1.2)) {
      finish();
      return;
    }
    raf = requestAnimationFrame(tick);
  }

  function precreateNoteEl(n) {
    const d = document.createElement("div");
    d.className = "note" + (n.dur > 0 ? " hold" : "") + " pre";
    if (n.dur > 0) {
      /* 条从底部亮头向上延伸，头初始在轨道顶部 */
      d.style.height = pxPerSec * n.dur + "px";
      d.style.transform = "translateX(-50%) translateY(-" + (pxPerSec * n.dur) + "px)";
    } else {
      d.textContent = "·";
      d.style.transform = "translate(-50%, -50%)";
    }
    /* 双押音符套金边 */
    if (doubleTimes[n.time]) d.classList.add("double");
    el.notes[n.lane].appendChild(d);
    n.el = d;
  }

  function judge(lane) {
    if (state !== "playing") return;
    held[lane] = true;
    const now = elapsed();
    let best = null;
    for (const n of notes) {
      if (n.lane !== lane || n.judged) continue;
      const dt = now - n.time;
      if (Math.abs(dt) > WINDOW.miss) continue;
      if (!best || Math.abs(dt) < Math.abs(best.dt)) best = { n, dt };
    }
    if (!best) return;
    const dt = best.dt;
    const result = Math.abs(dt) <= WINDOW.perfect ? "perfect" : "good";
    best.n.delta = dt;
    judgeNote(best.n, result);
    AudioEngine.playNote(best.n, AudioEngine.currentTime(), song.volume, currentRoot);
  }

  /* 松开按键：长按提前松手记漏接，但结尾附近（0.2s 内）松手视为完成 */
  function release(lane) {
    if (state !== "playing") return;
    held[lane] = false;
    const now = elapsed();
    for (const n of notes) {
      if (n.lane === lane && n.judged && n.holding) {
        const remain = (n.time + n.dur) - now;
        if (remain > 0.2) judgeNote(n, "miss");
        else completeHold(n);
      }
    }
  }

  function judgeNote(n, result) {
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
      AudioEngine.sfxHit("perfect", currentRoot);
    } else if (result === "good") {
      stats.good++;
      stats.score += 80;
      stats.combo++;
      AudioEngine.sfxHit("good", currentRoot);
    } else {
      stats.miss++;
      stats.combo = 0;
      AudioEngine.sfxMiss(currentRoot);
    }
    stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
    if (n.dur > 0 && result !== "miss") {
      n.holding = true; /* 长按开始保持 */
    }
    if (n.el) {
      n.el.classList.add(result === "miss" ? "missed" : "hit");
    }
    setAvatar(result);
    showPop(result);
    updateHud();
  }

  function completeHold(n) {
    n.holding = false;
    if (n.el) {
      n.el.classList.add("hold-done");
      setTimeout(() => {
        if (n.el) { n.el.remove(); n.el = null; }
      }, 120);
    }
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
    if (el.avatarCombo) {
      el.avatarCombo.textContent = stats.combo;
      el.avatarCombo.classList.remove("pop");
      void el.avatarCombo.offsetWidth;
      if (stats.combo > 0) el.avatarCombo.classList.add("pop");
    }
  }

  function finish() {
    if (state !== "playing") return;
    try {
      state = "finished";
      clearInterval(timer);
      timer = null;
      cancelAnimationFrame(raf);
      raf = null;
      document.querySelectorAll(".beat-line").forEach((x) => x.remove());
      barLines = [];
      AudioEngine.stopBGM(); bgmSrc = null;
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
        }).catch(() => {});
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
    state = "paused";
    pausedAt = elapsed();
    cancelAnimationFrame(raf); raf = null;
    clearInterval(timer); timer = null;
    AudioEngine.stopBGM(); bgmSrc = null;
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
    /* 重建节拍/和弦更新计时器 */
    const spb = 60 / song.bpm;
    beatIndex = Math.max(0, Math.floor(resumeTime / spb));
    nextBeatTime = baseTime + songOffset + beatIndex * spb;
    timer = setInterval(() => {
      const now = AudioEngine.currentTime();
      const prog = (song.prog && song.prog.length) ? song.prog : [{ r: 60, t: 4 }, { r: 55, t: 4 }, { r: 57, t: 3 }, { r: 53, t: 4 }];
      while (nextBeatTime < now + 0.12) {
        if (beatIndex % 4 === 0) {
          const bar = Math.floor(beatIndex / 4);
          const ch = prog[bar % prog.length];
          currentRoot = ch.r;
        }
        beatIndex++;
        nextBeatTime += spb;
      }
    }, 25);
    /* 已打过的音符直接从轨道移除（不用重打），未打过的正常重放 */
    for (const n of notes) {
      if (n.judged) {
        if (n.el) { try { n.el.remove(); } catch (e) {} n.el = null; }
        if (n.holdEl) { try { n.holdEl.remove(); } catch (e) {} n.holdEl = null; }
        n.holding = false;
      }
    }
    /* 重建回退点之后的辅助线（已过的移除） */
    document.querySelectorAll(".beat-line").forEach((x) => x.remove());
    const area = document.querySelector(".play-area");
    barLines.forEach((b) => {
      if (b.time >= resumeTime - approach - 0.01) {
        const d = document.createElement("div");
        d.className = "beat-line pre";
        area.appendChild(d);
        b.el = d;
      } else {
        b.el = null;
      }
    });
    inputs.forEach(keys => keys.clear());
    held = [false, false];
    raf = requestAnimationFrame(tick);
    const ov = document.getElementById("pause-overlay");
    if (ov) ov.classList.add("hidden");
    const bp = document.getElementById("btn-pause");
    if (bp) bp.textContent = "暂停";
  }

  function restart() {
    if (state !== "paused") return;
    clearInterval(timer); timer = null;
    cancelAnimationFrame(raf); raf = null;
    AudioEngine.stopBGM(); bgmSrc = null;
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
    if (state === "playing" || state === "paused" || state === "finished") {
      clearInterval(timer);
      timer = null;
      cancelAnimationFrame(raf);
      raf = null;
      document.querySelectorAll(".beat-line").forEach((x) => x.remove());
      barLines = [];
      AudioEngine.stopBGM(); bgmSrc = null;
      AudioEngine.silence();
      const ov = document.getElementById("pause-overlay");
      if (ov) ov.classList.add("hidden");
      const bp = document.getElementById("btn-pause");
      if (bp) bp.textContent = "暂停";
      state = "idle";
      el.notes[0].innerHTML = "";
      el.notes[1].innerHTML = "";
      el.pop.innerHTML = "";
      $("result-panel").classList.add("hidden");
    }
  }

  function press(lane, id) {
    if (state !== "playing" || inputs[lane].has(id)) return;
    inputs[lane].add(id);
    judge(lane);
  }
  function lift(lane, id) {
    if (inputs[lane].delete(id) && !inputs[lane].size) release(lane);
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
      if (el.hasPointerCapture && !el.hasPointerCapture(e.pointerId) && e.isTrusted) el.setPointerCapture(e.pointerId);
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

  window.Game = {
    loadSong,
    loadAudio,
    start,
    exit,
    warmup,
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