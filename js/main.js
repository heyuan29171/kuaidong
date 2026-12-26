/* =========================================================
 * 主控（main.js）
 * 视图切换、曲库渲染、键盘绑定、全局事件。
 * ========================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  /* ---------- 视图切换 ---------- */
  const views = ["menu", "game", "editor", "tutorial"];

  let launch = 0;
  function showView(name) {
    if (name !== "game") launch++;
    /* 进入打歌视图时先把页面滚回顶部，确保打歌区对准视口（不强制全屏，不锁手势） */
    if (name === "game") {
      try { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; } catch (e) {}
    } else {
      Game.exit();
    }
    if (name !== "editor") Editor.stopPlay();
    views.forEach((v) => {
      $("view-" + v).classList.toggle("active", v === name);
    });
    document.querySelectorAll(".nav button").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === name);
    });
    if (name === "menu") refresh();
    if (name === "editor") Editor.redraw();
  }

  /* ---------- 曲库 ---------- */
  function updateStorageStatus() {
    const el = $("storage-status");
    if (!el) return;
    if (!SongLib.storageOK()) {
      el.className = "storage-status warn";
      el.textContent = "⚠ 当前浏览器禁用了本地存储，成绩无法自动保存，请使用「导出存档」手动备份";
      return;
    }
    const cnt = Object.keys(SongLib.BestStore.data).length;
    el.className = "storage-status ok";
    el.textContent = cnt ? "✓ 成绩已自动保存在本地（" + cnt + " 首）" : "✓ 成绩将自动保存在本地";
  }

  /* 曲库顶部的实力评分（总 RKS） */
  function updateRks() {
    const el = $("rks-total");
    if (!el) return;
    el.textContent = "RKS " + SongLib.totalRks().toFixed(2);
  }

  function updateRankStatus() {
    $("rank-status").textContent = Leaderboard.isConfigured() ? "排行榜：按需联网" : "排行榜：未配置";
  }

  /* 曲库排序 */
  const SORT_KEY = "kd_sort";
  function getSort() {
    try { return localStorage.getItem(SORT_KEY) || "default"; } catch (e) { return "default"; }
  }
  function setSort(v) {
    try { localStorage.setItem(SORT_KEY, v); } catch (e) {}
  }
  function sortSongs(songs) {
    const key = getSort();
    const scoreOf = (s) => { const b = SongLib.BestStore.get(s.id); return b ? b.score : 0; };
    const dateOf = (s) => { const b = SongLib.BestStore.get(s.id); return b && b.date ? b.date : ""; };
    const copy = songs.slice();
    switch (key) {
      case "title": return copy.sort((a, b) => (a.title || "").localeCompare(b.title || "", "zh"));
      case "bpm": return copy.sort((a, b) => (b.bpm || 0) - (a.bpm || 0));
      case "stars": return copy.sort((a, b) => (b.stars || 1) - (a.stars || 1));
      case "notes": return copy.sort((a, b) => (b.notes ? b.notes.length : 0) - (a.notes ? a.notes.length : 0));
      case "best": return copy.sort((a, b) => scoreOf(b) - scoreOf(a));
      case "recent": return copy.sort((a, b) => (dateOf(b) > dateOf(a) ? 1 : dateOf(b) < dateOf(a) ? -1 : 0));
      default: return copy;
    }
  }

  function refresh() {
    const list = $("song-list");
    const songs = sortSongs(SongLib.getAllSongs());
    list.innerHTML = "";
    Training.refresh();
    updateStorageStatus();
    updateRks();
    updateRankStatus();
    if (!songs.length) {
      list.innerHTML = '<p class="sub">曲库为空</p>';
      return;
    }
    for (const s of songs) {
      const card = document.createElement("div");
      card.className = "song-card";
      const isCustom = s.source === "custom";
      const noteCount = s.notes ? s.notes.length : 0;
      const stars = "★".repeat(Math.max(1, s.stars || 1)) + "☆".repeat(4 - Math.max(1, s.stars || 1));
      const best = SongLib.BestStore.get(s.id);
      const bestTxt = best
        ? '<div class="best">最佳 ' + best.score + " 分 · 达成 " + best.rate + "% · RKS " + SongLib.rksOf(s.level, best.rate).toFixed(2) + "</div>"
        : '<div class="best none">暂无成绩</div>';
      card.innerHTML =
        '<div class="tag ' + (isCustom ? "custom" : "synth") + '">' +
        (isCustom ? "自定义" : "内置合成") + "</div>" +
        '<div class="name">' + esc(s.title) + "</div>" +
        '<div class="meta">' + esc(s.artist || "") + " · " + s.bpm + " BPM · " + noteCount + " 音符 · " +
        '<span class="stars" title="' + esc(s.level || "简单") + '">' + stars + "</span>" +
        " · " + esc(s.level || "简单") +
        (s.audioId ? " · <span class='bgm-yes'>有 BGM</span>" : (s.source === "synth" ? " · 内置 BGM" : " · <span class='bgm-no'>无 BGM</span>")) +
        "</div>" +
        bestTxt + '<div class="trend">' + esc(Training.trend(s)) + '</div>' +
        '<div class="ops">' +
        '<button class="btn primary" data-act="play">游玩</button>' +
        '<button class="btn" data-act="practice">练习</button>' +
        (isCustom ? "" : '<button class="btn" data-act="rank">排行榜</button>') +
        (isCustom ? '<button class="btn" data-act="edit">编辑谱面</button>' +
          '<button class="btn" data-act="share">分享</button>' : "") +
        "</div>" +
        (isCustom ? '<button class="del" data-act="del" title="删除">×</button>' : "");
      card.querySelector('[data-act="play"]').addEventListener("click", () => playSong(s));
      card.querySelector('[data-act="practice"]').onclick = () => Training.open(s);
      const rankBtn = card.querySelector('[data-act="rank"]');
      if (rankBtn) rankBtn.addEventListener("click", () => openRank(s));
      const editBtn = card.querySelector('[data-act="edit"]');
      if (editBtn) editBtn.addEventListener("click", () => editSong(s));
      const shareBtn = card.querySelector('[data-act="share"]');
      if (shareBtn) shareBtn.addEventListener("click", async () => {
        try {
          const code = SongLib.shareEncode(s);
          await copyText(code);
          alert("《" + s.title + "》的分享口令已复制。把口令和 BGM 文件一起发给朋友，对方在曲库点「粘贴谱面口令」即可导入。");
        } catch (e) {
          alert("生成口令失败：" + (e && e.message ? e.message : e));
        }
      });
      if (isCustom) {
        card.querySelector('[data-act="del"]').addEventListener("click", () => {
          if (confirm("删除《" + s.title + "》？")) {
            SongLib.CustomStore.remove(s.id);
            refresh();
          }
        });
      }
      list.appendChild(card);
    }
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  /* 复制文本到剪贴板（Clipboard API 失败时降级为临时 textarea 复制） */
  async function copyText(txt) {
    try {
      await navigator.clipboard.writeText(txt);
      return;
    } catch (e) {}
    const ta = document.createElement("textarea");
    ta.value = txt;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      if (!document.execCommand("copy")) throw new Error("浏览器未允许复制，请检查剪贴板权限。");
    } finally { ta.remove(); }
  }

  async function playSong(song) {
    if (!song.notes?.length || !(song.bpm > 0 && Number.isFinite(+song.bpm))) {
      alert("请先在编辑器中添加音符并设置有效的 BPM。");
      return;
    }
    const token = ++launch;
    Game.loadSong(song);
    showView("game");
    /* 预热音频 + 预加载角色图，避免进谱面卡顿 */
    Game.warmup();
    const st = document.getElementById("bgm-status");
    if (st) st.textContent = "BGM 加载中…";
    const ok = await Game.loadAudio();
    if (token !== launch) return;
    if (!ok) {
      if (st) st.textContent = "BGM 加载失败（音频缺失或渲染失败）";
      alert("BGM 音频加载失败：谱面绑定的音频不存在或已损坏。请删除后重新导入音频再保存。");
      showView("menu");
      return;
    }
    if (st) st.textContent = song.audioId || song.source === "synth" ? "BGM 就绪" : "";
    setTimeout(() => { if (launch === token) Game.start(); }, 400);
  }

  function editSong(song) {
    if (song.source === "synth") {
      alert("内置曲目谱面为固定内容，不可编辑。只能编辑自定义曲目。");
      return;
    }
    showView("editor");
    Editor.open(song);
  }

  /* ---------- 键盘 ---------- */
  window.addEventListener("keydown", (e) => {
    if (e.repeat || e.target.matches?.("input, select, textarea")) return;
    const active = document.querySelector(".view.active");
    if (!active) return;
    if (active.id === "view-game") {
      if (e.code === "KeyP" || e.code === "Space") {
        if (Game.isPlaying()) { Game.pause(); e.preventDefault(); }
        else if (Game.isPaused()) { Game.resume(); e.preventDefault(); }
        return;
      }
      if (Game.isPlaying()) Game.handleKey(e);
    } else if (active.id === "view-editor") {
      if (e.code === "Space") { Editor.playToggle(); e.preventDefault(); }
    }
  });
  window.addEventListener("keyup", (e) => {
    const active = document.querySelector(".view.active");
    if (active && active.id === "view-game") Game.handleKeyUp(e);
  });

  /* ---------- 顶栏导航 ---------- */
  document.querySelectorAll(".nav button").forEach((b) => {
    b.addEventListener("click", () => {
      if (b.dataset.view !== "game") return showView(b.dataset.view);
      if (!$("view-game").classList.contains("active")) playSong(SongLib.BUILTIN[0]);
    });
  });

  /* ---------- 游戏区按钮 ---------- */
  $("btn-back-menu").addEventListener("click", () => showView("menu"));
  $("btn-pause").addEventListener("click", () => {
    if (Game.isPlaying()) Game.pause();
    else if (Game.isPaused()) Game.resume();
  });
  const pauseOverlay = $("pause-overlay");
  if (pauseOverlay) pauseOverlay.addEventListener("pointerdown", () => { if (Game.isPaused()) Game.resume(); });
  $("btn-pause-resume").addEventListener("click", () => Game.resume());
  const btnPauseRestart = $("btn-pause-restart");
  if (btnPauseRestart) {
    btnPauseRestart.addEventListener("pointerdown", (e) => e.stopPropagation());
    btnPauseRestart.addEventListener("click", () => Game.restart());
  }
  $("btn-game-back").addEventListener("click", () => showView("menu"));
  $("btn-retry").addEventListener("click", () => Game.start());
  $("btn-to-menu").addEventListener("click", () => showView("menu"));

  /* ---------- 判定校准 ---------- */
  const CALIB_T = 1.6;      /* 校准音符节拍间隔（秒） */
  const CALIB_TARGET = 8;   /* 采样次数 */
  const calib = { running: false, timer: null, base: 0, k: 0, runs: [], notes: [], tos: [] };

  function calibStatus(txt) {
    $("calib-status").innerHTML = txt;
  }
  function calibJudgeY() {
    return $("calib-play").querySelector(".calib-judge").offsetTop;
  }
  function calibAvg() {
    return calib.runs.length ? Math.round(calib.runs.reduce((a, b) => a + b, 0) / calib.runs.length) : 0;
  }
  function calibSign(ms) {
    return ms > 0 ? "晚了" : ms < 0 ? "早了" : "正好";
  }
  function calibFlash() {
    const f = document.createElement("div");
    f.className = "calib-flash";
    $("calib-play").appendChild(f);
    setTimeout(() => f.remove(), 600);
  }
  function startCalib() {
    if (!AudioEngine.ensureCtx()) return;
    stopCalib();
    calib.running = true;
    calib.base = AudioEngine.currentTime() + 0.8;
    calib.k = 0;
    calib.runs = [];
    $("calib-start").hidden = true;
    $("calib-reset").hidden = false;
    $("calib-apply").hidden = true;
    calibStatus("跟着节拍点左右轨道，或按对应键（0/" + CALIB_TARGET + "）");
    $("calib-play").classList.add("measuring");
    $("calib-play").scrollIntoView?.({ block: "nearest" });
    calib.timer = setInterval(() => {
      const now = AudioEngine.currentTime();
      /* 提前一整拍创建音符，让音符从顶部清晰地下落到判定线 */
      while (calib.base + calib.k * CALIB_T < now + CALIB_T) spawnCalibNote(calib.k++);
    }, 25);
  }
  function spawnCalibNote(k) {
    const playEl = $("calib-play");
    const lane = k % 2;
    const hitAt = calib.base + k * CALIB_T;
    const now = AudioEngine.currentTime();
    /* 卡点 BGM（参考 Cytus 式“嗒嗒嗒咚”四拍循环）：
     * 每拍镲 + 鼓；每 4 拍小节的起始拍加重低频“咚”并配和弦 */
    const downbeat = k % 4 === 0;
    AudioEngine.hat(hitAt - CALIB_T / 2, 0.18);
    AudioEngine.kick(hitAt, downbeat ? 0.6 : 0.35);
    if (downbeat) {
      AudioEngine.pluck(55, hitAt, 0.5, 0.45, "sine");
      const prog = [{ r: 60, t: 4 }, { r: 55, t: 4 }, { r: 57, t: 3 }, { r: 53, t: 4 }];
      const ch = prog[(k / 4) % prog.length];
      AudioEngine.playPad(ch.r, hitAt, ch.t, CALIB_T * 4 * 1.05, 0.35);
    }
    const n = document.createElement("div");
    n.className = "calib-note";
    playEl.querySelector(".calib-lane-" + lane).appendChild(n);
    const obj = { lane: lane, hitAt: hitAt, el: n, judged: false };
    calib.notes.push(obj);
    const dur = Math.max(0.05, hitAt - now);
    requestAnimationFrame(() => {
      n.style.transitionDuration = dur + "s";
      n.style.top = calibJudgeY() + "px";
    });
    const cleanup = setTimeout(() => {
      calib.tos = calib.tos.filter(t => t !== cleanup);
      calib.notes = calib.notes.filter(note => note !== obj);
      n.remove();
      if (!obj.judged) {
        obj.judged = true;
        n.classList.add("missed");
        calibStatus("漏了第 " + (k + 1) + " 个，继续跟着节拍敲击");
      }
    }, dur * 1000 + 320);
    calib.tos.push(cleanup);
  }
  function measureCalib(lane) {
    if (!calib.running) return;
    const now = AudioEngine.currentTime();
    let best = null;
    for (const n of calib.notes) {
      if (!n.judged && n.lane === lane && now - n.hitAt < 0.35) {
        if (!best || n.hitAt < best.hitAt) best = n;
      }
    }
    if (!best) return;
    const ms = Math.round((now - best.hitAt) * 1000);
    if (Math.abs(ms) > 300) {
      calibStatus("这次偏差太大（" + ms + " ms），请跟着节拍敲击");
      return;
    }
    best.judged = true;
    best.el.remove();
    calibFlash();
    calib.runs.push(ms);
    if (calib.runs.length >= CALIB_TARGET) finishCalib();
    else calibStatus("第 " + calib.runs.length + " 次：<b>" + ms + " ms</b>（" + calibSign(ms) + "）· 平均 <b>" + calibAvg() + " ms</b>");
  }
  function finishCalib() {
    stopCalib();
    const avg = calibAvg();
    // Game.elapsed subtracts the calibration value. Late taps need a later target.
    const sug = Math.max(-200, Math.min(200, avg));
    calibStatus("完成！平均偏差 <b>" + avg + " ms</b>（" + calibSign(avg) + "）→ 建议校准值 <b>" + sug + " ms</b>");
    $("calib-reset").hidden = false;
    $("calib-apply").hidden = false;
    $("calib-apply").textContent = "应用建议值（" + sug + " ms）";
  }
  function stopCalib() {
    calib.running = false;
    $("calib-play").classList.remove("measuring");
    clearInterval(calib.timer);
    calib.timer = null;
    calib.tos.forEach((t) => clearTimeout(t));
    calib.tos = [];
    calib.notes = [];
    $("calib-play").querySelectorAll(".calib-note, .calib-flash").forEach((x) => x.remove());
  }

  function openCalib() {
    stopCalib();
    $("calib-start").hidden = false;
    $("calib-reset").hidden = true;
    $("calib-apply").hidden = true;
    calibStatus("点「开始敲击校准」，跟着节拍点左右轨道，或按对应键。");
    $("calib-modal").classList.remove("hidden");
    updateCalibVal();
    updateSpeedVal();
  }
  function updateCalibVal() {
    $("calib-val").textContent = SongLib.Settings.calMs;
  }
  function updateSpeedVal() {
    $("speed-val").textContent = SongLib.Settings.noteSpeed.toFixed(1);
  }
  $("btn-calib").addEventListener("click", openCalib);

  /* ---------- 我的成绩 ---------- */
  function openScores() {
    const box = $("scores-list");
    const songs = SongLib.getAllSongs();
    const rows = [];
    for (const s of songs) {
      const b = SongLib.BestStore.get(s.id);
      rows.push({ title: s.title, artist: s.artist || "", level: s.level, b: b || null });
    }
    rows.sort((a, b2) => ((b2.b ? b2.b.score : -1) - (a.b ? a.b.score : -1)));
    box.innerHTML = "";
    if (!rows.some((r) => r.b)) {
      box.innerHTML = '<p class="sub">还没有成绩，快去玩一局吧</p>';
    } else {
      const played = rows.filter((r) => r.b);
      const head = document.createElement("div");
      head.className = "score-row";
      head.innerHTML = '<div class="score-name">共 ' + played.length + " / " + rows.length + " 首完成</div>" +
        '<div class="score-date">总 RKS ' + SongLib.totalRks().toFixed(2) + " · 最佳成绩按分数排序</div>";
      box.appendChild(head);
      for (const r of rows) {
        const d = document.createElement("div");
        d.className = "score-row" + (r.b ? "" : " none");
        d.innerHTML = r.b
          ? '<div class="score-name">' + esc(r.title) + "</div>" +
            '<div class="score-val">' + r.b.score + " 分 · " + r.b.rate + "% · RKS " + SongLib.rksOf(r.level, r.b.rate).toFixed(2) + "</div>" +
            '<div class="score-date">连击 ' + r.b.maxCombo + "</div>"
          : '<div class="score-name">' + esc(r.title) + "</div>" +
            '<div class="score-val">未游玩</div>';
        box.appendChild(d);
      }
    }
    $("scores-modal").classList.remove("hidden");
  }
  $("btn-scores").addEventListener("click", openScores);
  $("btn-scores-close").addEventListener("click", () => $("scores-modal").classList.add("hidden"));

  /* ---------- 全局排行榜 ---------- */
  let lookup = 0;
  function openRank(song) {
    if (!SongLib.BUILTIN.includes(song)) return;
    const token = ++lookup;
    $("rank-title").textContent = "排行榜 · " + song.title + " (" + song.id + ")";
    const box = $("rank-list");
    const button = $("btn-rank-fetch");
    button.disabled = !Leaderboard.isConfigured();
    box.textContent = button.disabled ? "排行榜未配置" : "";
    $("rank-modal").classList.remove("hidden");
    button.onclick = async () => {
      if (button.disabled || lookup !== token) return;
      button.disabled = true;
      box.textContent = "加载中…";
      try {
        const top = await Leaderboard.fetchTop(song.id);
        if (lookup !== token) return;
        box.replaceChildren();
        if (!top.length) box.textContent = "暂时还没有上榜成绩。";
        top.forEach((row, i) => {
          const item = document.createElement("div");
          item.className = "score-row";
          item.textContent = (i+1) + " · " + row.playerId + " · " + row.score + " 分 · " + row.rate + "%";
          box.appendChild(item);
        });
      } catch (e) {
        if (lookup === token) box.textContent = e?.reason === "paused" ? "排行榜已暂停" : "榜单读取失败，请稍后重试。";
      } finally {
        if (lookup === token) button.disabled = false;
      }
    };
  }
  $("btn-rank-close").onclick = () => {
    lookup++;
    $("rank-modal").classList.add("hidden");
  };

  let pendingRank = null;
  function showRankSubmit(song, result) {
    if (!SongLib.BUILTIN.includes(song) || Game.currentSong() !== song ||
        $("result-panel").classList.contains("hidden") || !$("view-game").classList.contains("active")) return;
    pendingRank = { song, result, playerId: result.alias };
    $("btn-rank-submit-cancel").disabled = false;
    $("btn-rank-submit-cancel").textContent = "取消";
    $("btn-rank-submit").disabled = false;
    $("rank-submit-status").textContent = result.alias + " · " + result.score + " 分 · " +
      result.rate + "% · " + song.title + " (" + song.id + ")";
    $("rank-submit-modal").classList.remove("hidden");
  }
  $("btn-rank-submit").onclick = async () => {
    const entry = pendingRank;
    if (!entry || $("btn-rank-submit").disabled || Game.currentSong() !== entry.song ||
        $("result-panel").classList.contains("hidden") || !$("view-game").classList.contains("active")) return;
    $("btn-rank-submit").disabled = true;
    $("btn-rank-submit-cancel").disabled = true;
    const st = $("rank-submit-status");
    st.textContent = "正在提交…";
    try {
      const res = await Leaderboard.submit({
        songId: entry.song.id, playerId: entry.playerId,
        score: entry.result.score, rate: entry.result.rate,
      });
      if (entry !== pendingRank) return;
      if (!res?.ok) throw new Error("未能提交");
      $("btn-offer-rank").hidden = true;
      st.textContent = "已上榜 · " + entry.playerId;
      $("review").textContent += "\n上榜代号 " + entry.playerId;
      setTimeout(() => { if (entry === pendingRank) $("rank-submit-modal").classList.add("hidden"); }, 1200);
    } catch (error) {
      if (entry !== pendingRank) return;
      if (error?.reason === "outside_top") {
        $("btn-offer-rank").hidden = true;
        st.textContent = "本次成绩未进入前十。";
      } else {
        st.textContent = error?.reason === "paused" ? "排行榜已暂停" : "提交结果未知，请先查榜核对代号 " + entry.playerId;
        $("btn-rank-submit").disabled = false;
      }
    } finally {
      if (entry === pendingRank) {
        $("btn-rank-submit-cancel").disabled = false;
        $("btn-rank-submit-cancel").textContent = "关闭";
      }
    }
  };
  $("btn-rank-submit-cancel").onclick = () => {
    pendingRank = null;
    $("rank-submit-modal").classList.add("hidden");
  };

  $("calib-close").addEventListener("click", () => { stopCalib(); $("calib-modal").classList.add("hidden"); });
  $("calib-plus").addEventListener("click", () => {
    SongLib.Settings.setCal(SongLib.Settings.calMs + 5);
    updateCalibVal();
  });
  $("calib-minus").addEventListener("click", () => {
    SongLib.Settings.setCal(SongLib.Settings.calMs - 5);
    updateCalibVal();
  });
  $("speed-plus").addEventListener("click", () => {
    SongLib.Settings.setSpeed(SongLib.Settings.noteSpeed + 0.1);
    updateSpeedVal();
  });
  $("speed-minus").addEventListener("click", () => {
    SongLib.Settings.setSpeed(SongLib.Settings.noteSpeed - 0.1);
    updateSpeedVal();
  });
  $("calib-start").addEventListener("click", startCalib);
  $("calib-reset").addEventListener("click", startCalib);
  $("calib-apply").addEventListener("click", () => {
    SongLib.Settings.setCal(calibAvg());
    updateCalibVal();
    calibStatus("已应用建议值，下一次游玩生效（当前 " + SongLib.Settings.calMs + " ms）");
    $("calib-apply").hidden = true;
  });
  window.addEventListener("keydown", (e) => {
    if (!calib.running || e.repeat) return;
    const lane = Training.lane(e.key);
    if (lane >= 0) measureCalib(lane);
  });

  $("calib-play").addEventListener("pointerdown", e => {
    if (!calib.running || e.button !== 0) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    measureCalib(e.clientX < box.left + box.width / 2 ? 0 : 1);
  });
  document.addEventListener("visibilitychange", () => {
    if (calib.running && document.hidden) {
      stopCalib();
      calibStatus("校准已暂停，回到页面后请点「重测」。");
    }
  });

  /* ---------- 曲库导入音频 ---------- */
  $("btn-import-audio").addEventListener("click", () => $("audio-file").click());
  $("audio-file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    Editor.loadAudio(f, true);
    showView("editor");
    e.target.value = "";
  });

  /* ---------- 存档导出 / 导入 ---------- */
  $("btn-backup").addEventListener("click", () => {
    try {
      const blob = new Blob([SongLib.backup()], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "kuaidong-save.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) { alert("导出失败：" + err.message); }
  });
  $("btn-restore").addEventListener("click", () => $("backup-file").click());
  $("backup-file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (!confirm("导入会替换存档中对应的成绩、谱面和设置。确认继续？")) return;
        SongLib.restore(reader.result);
        refresh();
        alert("存档已导入");
      } catch (err) { alert("导入失败：" + err.message); }
    };
    reader.readAsText(f);
    e.target.value = "";
  });

  /* ---------- 清空本地记录 ---------- */
  $("btn-clear-all").addEventListener("click", async () => {
    if (!confirm("将清空本机的全部成绩、RKS、自定义曲与设置，且不可恢复。确定清空？")) return;
    await SongLib.clearAll();
    refresh();
    alert("本地记录已清空");
  });

  /* ---------- 谱面分享口令导入 ---------- */
  $("btn-share-import").addEventListener("click", () => {
    const code = prompt("粘贴朋友发来的谱面口令（含 KD1- 开头）：");
    if (!code) return;
    try {
      const song = SongLib.shareDecode(code);
      SongLib.CustomStore.add(song);
      refresh();
      alert("已导入谱面《" + song.title + "》。在曲库卡片点「编辑谱面」，给谱面配上 BGM（朋友发来的音频文件），即可游玩。");
    } catch (e) {
      alert("口令无效：" + (e && e.message ? e.message : e));
    }
  });

  /* ---------- 保存到本地文件夹（File System Access API） ---------- */
  $("btn-dir").addEventListener("click", async () => {
    if (!window.showDirectoryPicker) {
      alert("当前浏览器不支持文件夹保存，请改用「导出存档 / 导入存档」");
      return;
    }
    try {
      const h = await window.showDirectoryPicker({ mode: "readwrite" });
      // Keep the old folder linked until the proposed save is readable and accepted.
      const txt = await SongLib.loadFromFile(h);
      if (txt !== null) {
        if (!confirm("文件夹里已有存档。要用它恢复本机记录并关联这个文件夹吗？")) return;
        SongLib.restore(txt);
      } else if (!(await SongLib.saveToFile(h))) {
        throw new Error("未能在文件夹中写入新存档");
      }
      SongLib.setDirHandle(h);
      refresh();
      alert(txt !== null ? "已从文件夹恢复存档" : "已关联文件夹，之后成绩会自动保存到其中");
    } catch (e) {
      if (e && e.name === "AbortError") return; /* 用户取消 */
      alert("授权或保存失败：" + (e && e.message ? e.message : e));
    }
  });

  /* ---------- 编辑器按钮 ---------- */
  $("btn-editor-back").addEventListener("click", () => showView("menu"));
  $("btn-play").addEventListener("click", () => Editor.playToggle());
  $("btn-clear").addEventListener("click", () => Editor.clear());
  $("btn-save").addEventListener("click", () => Editor.save());
  $("btn-export").addEventListener("click", () => Editor.exportJSON());
  $("btn-share").addEventListener("click", async () => {
    try {
      const code = Editor.share();
      await copyText(code);
      alert("分享口令已复制。把口令和 BGM 文件一起发给朋友，对方在曲库点「粘贴谱面口令」即可导入。");
    } catch (e) {
      alert("生成口令失败：" + (e && e.message ? e.message : e));
    }
  });
  $("btn-ed-audio").addEventListener("click", () => $("ed-audio-file").click());
  $("btn-autogen").addEventListener("click", () => Editor.autoGen());
  $("ed-audio-file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    Editor.loadAudio(f);
    e.target.value = "";
  });

  ["ed-bpm", "ed-offset", "ed-snap"].forEach((id) => {
    $(id).addEventListener("input", () => Editor.redraw());
  });

  /* 窗口变化时重绘编辑器 */
  window.addEventListener("resize", () => Editor.redraw());

  /* 首次启动：确保音频上下文可被用户手势解锁 */
  document.addEventListener("pointerdown", () => {
    if (!AudioEngine.ensureCtx()) return;
    if (window.SongLib && SongLib.preRenderBuiltin) SongLib.preRenderBuiltin();
  }, { once: true });

  Training.bind(playSong);
  if ("serviceWorker" in navigator && ["https:", "http:"].includes(location.protocol)) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.warn("离线缓存不可用", error));
  }
  window.Main = { refresh, showView, showRankSubmit };

  /* 曲库排序下拉 */
  $("sort-select").value = getSort();
  $("sort-select").addEventListener("change", (e) => { setSort(e.target.value); refresh(); });

  /* 存档从文件夹自动恢复后，刷新界面显示成绩 */
  window.addEventListener("kd-restored", refresh);

  refresh();
  Editor.redraw();
})();