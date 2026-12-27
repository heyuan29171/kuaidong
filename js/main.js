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
      $("game-loading").hidden = true;
      $("btn-pause").disabled = false;
    }
    if (name !== "editor") Editor.stopPlay();
    views.forEach((v) => {
      $("view-" + v).classList.toggle("active", v === name);
    });
    document.querySelectorAll(".nav button").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === name);
    });
    if (name === "menu") {
      $("rank-submit-modal").classList.add("hidden");
      pendingRank = null;
      refresh();
    }
    if (name === "editor") Editor.redraw();
  }

  /* ---------- 曲库 ---------- */
  function updateStorageStatus() {
    const el = $("storage-status");
    if (!el) return;
    if (!SongLib.storageOK()) {
      el.className = "storage-status warn";
      el.textContent = "有内容未能保存，请导出存档并检查浏览器权限和可用空间。";
      return;
    }
    el.className = "storage-status ok";
    el.textContent = "存档保存在本机";
  }

  /* 曲库顶部的实力评分（总 RKS） */
  function updateRks() {
    const el = $("rks-total");
    if (!el) return;
    el.textContent = "RKS " + SongLib.totalRks().toFixed(2);
  }

  function updateRankStatus() {
    const el=$("rank-status");
    el.textContent = Leaderboard.isLocalOnly() ? "仅本机记分 · 隐私设置" :
      Leaderboard.isConfigured() ? "按需查榜 · 隐私设置" : "榜单未配置 · 隐私设置";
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
    const order = new Map();
    if (key==="recent") (Training.history?.() || []).forEach((r, i) => order.set(r.id, i+1));
    const dateOf = s => SongLib.BestStore.get(s.id)?.date || "";
    const copy = songs.slice();
    switch (key) {
      case "title": return copy.sort((a, b) => (a.title || "").localeCompare(b.title || "", "zh"));
      case "bpm": return copy.sort((a, b) => (b.bpm || 0) - (a.bpm || 0));
      case "stars": return copy.sort((a, b) => (b.stars || 1) - (a.stars || 1));
      case "notes": return copy.sort((a, b) => (b.notes ? b.notes.length : 0) - (a.notes ? a.notes.length : 0));
      case "best": return copy.sort((a, b) => scoreOf(b) - scoreOf(a));
      case "recent": return copy.sort((a, b) => (order.get(b.id)||0)-(order.get(a.id)||0) || dateOf(b).localeCompare(dateOf(a)));
      default: return copy;
    }
  }

  const artThemes = {
    twinkle: ["#182352", "#7451bb", "#ffc574", "#fff4be"],
    cloud:   ["#185579", "#4cacc1", "#f8c58e", "#fff3da"],
    star:    ["#180c50", "#3260db", "#7dbdf4", "#8ffff0"],
    rain:    ["#160f46", "#923080", "#ff9678", "#f8b4df"],
    storm:   ["#0d1a47", "#2b57a8", "#48cdba", "#b0f9ec"],
    blaze:   ["#3c1156", "#da3653", "#ffb64c", "#ffe2a3"],
    shadow:  ["#130c32", "#422676", "#ae77ef", "#eeabff"],
    custom:  ["#17305b", "#396984", "#58d1b0", "#e4fff4"]
  };
  const artCache = new Map();
  function skyline(id, wide = false) {
    const theme = Object.hasOwn(artThemes, id) ? id : "custom";
    const key = theme + (wide ? "-wide" : "-cover");
    if (artCache.has(key)) return artCache.get(key);
    const [night, dusk, horizon, light] = artThemes[theme];
    const index = Object.keys(artThemes).indexOf(theme);
    const w = wide ? 560 : 128, h = wide ? 210 : 128;
    const cx = wide ? 377 : 75 + (index % 3) * 5, cy = h * .47;
    const radius = wide ? 53 : 24;
    let seed = 2317 + index * 131;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    // Shared gradients would produce duplicate DOM IDs on repeated covers. Paint the sky in CSS.
    let sky = "", scene = "";
    for (let i = 0; i < (wide ? 72 : 23); i++) {
      const x = Math.floor(random()*w), y = Math.floor(random()*h*.56);
      const r = random() * (wide ? 1.2 : .75) + .28;
      sky += '<circle cx="'+x+'" cy="'+y+'" r="'+r.toFixed(1)+'" opacity="'+(.3+random()*.65).toFixed(1)+'"/>';
    }
    sky += '<circle fill="'+light+'" opacity=".11" cx="'+cx+'" cy="'+cy+'" r="'+radius*1.35+'"/>' +
      '<circle fill="'+light+'" cx="'+cx+'" cy="'+cy+'" r="'+radius+'"/>';
    if (theme === "star" || theme === "twinkle") {
      sky += '<ellipse fill="none" stroke="'+light+'" stroke-width="1.4" cx="'+cx+'" cy="'+cy+'" rx="'+radius*1.65+'" ry="'+radius*.25+'" transform="rotate(-22 '+cx+' '+cy+')"/>';
    }
    if (theme === "shadow") sky += '<circle fill="'+night+'" cx="'+(cx+radius*.3)+'" cy="'+(cy-radius*.25)+'" r="'+radius*.92+'"/>';
    const city = theme === "rain" || theme === "blaze" || theme === "custom";
    for (let layer=0; layer<3; layer++) {
      let ridge = "M0 "+h;
      let windows = "";
      const step = city ? (wide ? 18 : 9) : (wide ? 38 : 15);
      for (let x=0; x<=w+step; x+=step) {
        const valley = 1-Math.min(1, Math.abs(cx-x)/(w*.35));
        const y = Math.round(h*(.46 + .13*layer + .18*valley + .16*random()));
        ridge += " L"+x+" "+y;
        if (city) {
          ridge += " h"+(step-1)+" v5 h1";
          for (let k=0; k<4; k++) if (random()>.5)
            windows += '<path stroke="'+light+'" stroke-width="1.5" d="M'+(x+2)+' '+(y+4+6*k)+'h'+(step*.4)+'"/>';
        }
      }
      scene += '<g opacity="'+[.42,.65,1][layer]+'"><path fill="'+night+'" d="'+ridge+' L'+w+' '+h+'Z"/>'+windows+'</g>';
    }
    if (theme === "storm" || theme === "blaze") {
      sky += '<path d="M'+cx+' 0l-15 36 11-2 -21 47 38-58 -13 2 12-25Z" fill="white"/>';
    }
    const stripes = wide ? 7 : 4;
    for (let i=0; i<stripes; i++) {
      const y = Math.round(h*(.77 + .2*i/stripes));
      scene += '<path stroke="'+light+'" opacity="'+(.65-.05*i).toFixed(2)+'" d="M'+Math.round(cx-radius*(.3+random()*.6))+' '+y+'h'+Math.round(radius*(.5+random()))+'"/>';
    }
    const svg = '<svg aria-hidden="true" focusable="false" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="xMidYMid slice" style="background:linear-gradient(175deg,'+night+','+dusk+' 49%,'+horizon+' 72%)"><g fill="white">'+sky+'</g>'+scene+'</svg>';
    artCache.set(key,svg);
    return svg;
  }
  function updateDaily(song) {
    $("daily-art").innerHTML = skyline(song.id,true);
  }

  let libraryFilter = "all";
  function favoriteIds() {
    return new Set(SongLib.Settings.data?.favorites || []);
  }
  function selectFilter(key) {
    libraryFilter = key;
    visibleCount = libraryPage;
    for (const el of document.querySelectorAll("[data-filter]")) {
      el.setAttribute("aria-pressed", String(key===el.dataset.filter));
    }
    refresh();
  }
  function estimatedLength(song) {
    const t = Math.ceil(song.notes.reduce((end, n) => Math.max(end,n.time+(n.dur||0)),0));
    return Math.floor(t/60) + ":" + String(t%60).padStart(2,"0");
  }
  function changeFavorite(song) {
    const ids = favoriteIds();
    if (ids.has(song.id)) ids.delete(song.id);
    else ids.add(song.id);
    const saved = SongLib.Settings.update({favorites:[...ids]});
    refresh();
    if (!saved) alert("本次收藏只在当前页面有效。请导出存档，避免丢失。");
    const buttons = Array.from(document.querySelectorAll('[data-act="favorite"]'));
    const favorite = buttons.find(b => b.dataset.song === song.id);
    (favorite || document.querySelector('[data-filter="favorite"]'))?.focus?.({preventScroll:true});
  }
  function filterAndSort(all) {
    const q = ($("song-query").value || "").trim().toLocaleLowerCase();
    const fav = favoriteIds();
    const items = all.filter(song => {
      if (libraryFilter==="favorite" && !fav.has(song.id)) return false;
      if (libraryFilter==="custom" && song.source!=="custom") return false;
      return !q || [song.title, song.artist].some(x => String(x||"").toLocaleLowerCase().includes(q));
    });
    if (libraryFilter==="custom" && getSort()==="default") items.reverse();
    return sortSongs(items);
  }

  const libraryPage = 24;
  let visibleCount = libraryPage;
  function refresh() {
    const list = $("song-list");
    const all = SongLib.getAllSongs();
    const songs = filterAndSort(all);
    const favorites = favoriteIds();
    const played = all.filter(s => SongLib.BestStore.get(s.id)).length;
    $("played-count").textContent = played + " / " + all.length;
    $("played-progress").style.width = (100 * played / Math.max(1,all.length)) + "%";
    $("song-count").textContent = songs.length === all.length ? all.length + " 首" : songs.length + " / " + all.length + " 首";
    list.innerHTML = "";
    Training.refresh();
    updateStorageStatus();
    updateRks();
    updateRankStatus();
    if (!songs.length) {
      const hint = $("song-query").value ? "没有匹配的曲目" :
        libraryFilter==="favorite" ? "点曲目右上角的心形图标，收藏喜欢的歌。" :
        libraryFilter==="custom" ? "还没有自制谱。可在下方导入谱面或音频。" : "曲库为空";
      list.innerHTML = '<div class="empty-results"><p>' + hint + '</p><button class="btn" id="reset-filter">查看全部曲目</button></div>';
      return;
    }
    for (const s of songs.slice(0,visibleCount)) {
      const card = document.createElement("div");
      card.className = "song-card";
      const isCustom = s.source === "custom";
      const best = SongLib.BestStore.get(s.id);
      const marked = favorites.has(s.id);
      const picked = esc(s.title);
      const trend = Training.trend(s);
      const meta = isCustom ? (s.audioId ? "自制 · 已关联音频" : "自制 · 无音频") : "内置";
      const progress = best ? best.rate + "% · " + best.score + " 分" : "未游玩";
      const favIcon = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20.8 5.9C18.5 3.2 14.5 3.5 12 6.4 9.5 3.5 5.5 3.2 3.2 5.9.4 9.3 2 13.5 12 21c10-7.5 11.6-11.7 8.8-15.1Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>';
      card.innerHTML =
        '<div class="track-head"><div class="track-cover">' + skyline(s.id) + '</div>' +
        '<div class="track-meta"><div class="track-line"><span class="difficulty d' + s.stars + '">' + esc(s.level || "简单") + '</span><span>' + meta + '</span></div>' +
        '<h3 class="name" title="' + picked + '">' + picked + '</h3>' +
        '<div class="artist" title="' + esc(s.artist) + '">' + (isCustom && s.artist ? esc(s.artist) + ' · ' : "") + s.bpm + " BPM · " + s.notes.length + " 音符 · " + estimatedLength(s) + '</div></div>' +
        '<button type="button" class="fav" data-act="favorite" data-song="' + esc(s.id) + '" aria-pressed="' + marked + '" aria-label="' + (marked?"取消收藏":"收藏") + picked + '" title="' + (marked?"取消收藏":"收藏") + '">' + favIcon + "</button></div>" +
        '<div class="track-record"><span class="best' + (best ? "" : " none") + '">' + progress + "</span>" +
        (best ? '<span class="track-rks">RKS ' + SongLib.rksOf(s.level,best.rate).toFixed(2) + '</span>' : "") +
        (isCustom ? '<button class="del" data-act="del" title="从本机移除">删除</button>' : "") +
        "</div>" +
        (trend ? '<div class="trend">' + esc(trend) + '</div>' : "") +
        '<div class="ops"><button class="btn primary" data-act="play"><span aria-hidden="true" class="play-mark"></span>游玩</button>' +
        '<button class="btn" data-act="practice">练习</button>' +
        (isCustom ? '<button class="btn" data-act="edit">编辑谱面</button><button class="btn" data-act="share">分享</button>' :
          (Leaderboard.isLocalOnly() ? '<button class="btn board-off" data-act="rank" disabled>仅本机</button>' : '<button class="btn" data-act="rank">排行榜</button>')) +
        "</div>";
      card.querySelector('[data-act="favorite"]').onclick = () => changeFavorite(s);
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
            try {
              SongLib.CustomStore.remove(s.id);
              refresh();
            } catch (e) { alert("未能删除，原谱面仍保留。" + e.message); }
          }
        });
      }
      list.appendChild(card);
    }
    if (songs.length > visibleCount) {
      const more = document.createElement("button");
      more.className = "btn more-tracks";
      more.id = "show-more";
      more.textContent = "显示更多 · 还有 " + (songs.length-visibleCount) + " 首";
      list.appendChild(more);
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
    if ($("view-game").classList.contains("active")) Game.exit();
    AudioEngine.ensureCtx();
    Game.loadSong(song);
    showView("game");
    /* 预热音频 + 预加载角色图，避免进谱面卡顿 */
    Game.warmup();
    const st = document.getElementById("bgm-status");
    if (st) st.textContent = "";
    $("game-loading").hidden = false;
    $("btn-pause").disabled = true;
    $("loading-text").textContent = song.source === "synth" ? "正在本机准备内置音频…" : "正在读取本地谱面…";
    let ok = false;
    try { ok = await Game.loadAudio(); } catch { /* A decode failure must exit loading. */ }
    if (token !== launch) return;
    if (!ok) {
      if (st) st.textContent = "BGM 加载失败（音频缺失或渲染失败）";
      alert(song.audioId ? "找不到谱面关联的音频。请在编辑器里重新选择本地 BGM，再另存到曲库。" : "未能加载内置音频。请重试，或检查浏览器的音频权限。");
      showView("menu");
      return;
    }
    if (st) st.textContent = song.audioId || song.source === "synth" ? "BGM 就绪" : "";
    $("loading-text").textContent = "准备开始";
    setTimeout(() => {
      if (launch !== token) return;
      $("game-loading").hidden = true;
      $("btn-pause").disabled = false;
      Game.start();
    }, 260);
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
    if (e.repeat || e.target.matches?.("input, select, textarea") || e.isComposing) return;
    if (document.querySelector(".modal:not(.hidden), dialog[open]")?.getClientRects?.().length) return;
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
  $("btn-focus").addEventListener("click", () => {
    const saved = SongLib.Settings.update({focusPlay: SongLib.Settings.data.focusPlay !== true});
    Game.syncFocus();
    if (!saved) $("game-state-tip").textContent = "本次设置只在当前页面有效。";
  });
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
  let lookup = 0, lookupController = null, rankOpener = null;
  function openRank(song) {
    if (!SongLib.BUILTIN.includes(song) || Leaderboard.isLocalOnly()) return;
    rankOpener = document.activeElement;
    lookupController?.abort();
    const token = ++lookup;
    $("rank-title").textContent = "排行榜 · " + song.title + " (" + song.id + ")";
    const box = $("rank-list");
    const button = $("btn-rank-fetch");
    button.disabled = !Leaderboard.isConfigured();
    box.textContent = button.disabled ? "排行榜未配置" : "";
    $("rank-modal").classList.remove("hidden");
    $("btn-rank-close").focus?.();
    button.onclick = async () => {
      if (button.disabled || lookup !== token) return;
      button.disabled = true;
      box.textContent = "加载中…";
      try {
        lookupController = new AbortController();
        const top = await Leaderboard.fetchTop(song.id, lookupController.signal);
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
  function closeRank() {
    lookup++;
    lookupController?.abort();
    lookupController = null;
    $("rank-modal").classList.add("hidden");
    rankOpener?.focus?.({preventScroll:true});
    rankOpener = null;
  }
  $("btn-rank-close").onclick = closeRank;

  let pendingRank = null;
  function showRankSubmit(song, result) {
    if (Leaderboard.isLocalOnly() || !SongLib.BUILTIN.includes(song) || Game.currentSong() !== song ||
        $("result-panel").classList.contains("hidden") || !$("view-game").classList.contains("active")) return;
    pendingRank = { song, result, playerId: result.alias };
    $("btn-rank-submit-cancel").disabled = false;
    $("btn-rank-submit-cancel").textContent = "取消";
    $("btn-rank-submit").disabled = false;
    $("rank-submit-status").textContent = result.alias + " · " + result.score + " 分 · " +
      result.rate + "% · " + song.title + " (" + song.id + ")";
    $("rank-submit-modal").classList.remove("hidden");
    $("btn-rank-submit-cancel").focus?.();
  }
  $("btn-rank-submit").onclick = async () => {
    const entry = pendingRank;
    if (Leaderboard.isLocalOnly() || !entry || $("btn-rank-submit").disabled || Game.currentSong() !== entry.song ||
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
      setTimeout(() => { if (entry === pendingRank) {
        pendingRank = null;
        $("rank-submit-modal").classList.add("hidden");
      } }, 1800);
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
        SongLib.syncToFile();
        $("song-query").value = "";
        selectFilter("all");
        alert("存档已导入");
      } catch (err) { alert("导入失败：" + err.message); }
    };
    reader.readAsText(f);
    e.target.value = "";
  });

  /* ---------- 清空本地记录 ---------- */
  $("btn-clear-all").addEventListener("click", async () => {
    if (!confirm("清空本浏览器的成绩、收藏、谱面、自选音频和游戏设置，并断开存档文件夹？已导出的文件和榜单记录不受影响。")) return;
    Editor.newSong();
    const cleared = await SongLib.clearAll();
    $("sort-select").value = "default";
    $("song-query").value = "";
    $("folder-status").textContent = "存档文件夹已断开，原文件保留。";
    selectFilter("all");
    alert(cleared ? "浏览器中的游戏记录已清空。" : "未能确认全部清空。请检查浏览器存储权限后重试。");
  });

  /* ---------- 谱面分享口令导入 ---------- */
  $("btn-share-import").addEventListener("click", () => {
    const code = prompt("粘贴朋友发来的谱面口令（含 KD1- 开头）：");
    if (!code) return;
    try {
      const song = SongLib.shareDecode(code);
      SongLib.CustomStore.add(song);
      revealNewChart();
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
      const savedHandle = await SongLib.setDirHandle(h);
      $("folder-status").textContent = savedHandle ? "已关联本机文件夹，音频仍由浏览器单独保管。" : "仅本次关联成功，下次打开请重新选择文件夹。";
      refresh();
      alert((txt !== null ? "已从文件夹恢复存档。" : "已关联文件夹。") + (savedHandle ? "" : "下次打开请重新选择文件夹。"));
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

  const filterButtons = document.querySelectorAll("[data-filter]");
  filterButtons.forEach(b => b.addEventListener("click", () => selectFilter(b.dataset.filter)));
  $("song-query").addEventListener("input", () => { visibleCount = libraryPage; refresh(); });
  $("daily-practice").onclick = () => Training.open(Training.daily());
  function revealNewChart() {
    $("song-query").value = "";
    selectFilter("custom");
  }

  function showPrivacyState(persisted = true) {
    const privateMode = Leaderboard.isLocalOnly();
    $("local-only").checked = privateMode;
    $("local-only").disabled = Leaderboard.isOfflineFile();
    $("privacy-state").textContent = Leaderboard.isOfflineFile() ? "本地文件版始终关闭联网榜单。需要上榜时请用在线版。" : !persisted ? "无法保存开关，下次打开请重新检查。" :
      privateMode ? "本浏览器已停用快动榜单，之前的上榜记录不受影响。" : "默认不查榜，提交每局成绩前都会单独确认。";
    updateRankStatus();
  }
  $("rank-status").onclick = () => {
    showPrivacyState();
    $("privacy-settings").showModal();
  };
  $("local-only").addEventListener("change", e => {
    const saved = Leaderboard.setLocalOnly(e.target.checked);
    showPrivacyState(saved);
    refresh();
  });
  window.addEventListener("kd-board-mode", () => {
    if (Leaderboard.isLocalOnly()) {
      closeRank();
      pendingRank = null;
      $("rank-submit-modal").classList.add("hidden");
      $("btn-offer-rank").hidden = true;
    }
    showPrivacyState();
    refresh();
  });

  $("btn-import-chart").onclick = () => $("chart-file").click();
  $("chart-file").addEventListener("change", async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = "";
    if (f.size > 20*1024*1024) {
      alert("文件超过 20 MB，请检查是否选对了谱面 JSON。");
      return;
    }
    const token = launch;
    try {
      const chart = SongLib.importJSON(await f.text());
      if (token !== launch || !$("view-menu").classList.contains("active")) return;
      if (!confirm("在编辑器打开《" + chart.title + "》的 " + chart.notes.length + " 个音符？未保存的编辑内容会被替换。")) return;
      showView("editor");
      Editor.openImported(chart);
    } catch (e) {
      alert(e instanceof SyntaxError ? "这不是有效的谱面 JSON 文件。" : "无法打开谱面：" + e.message);
    }
  });
  $("song-list").addEventListener("click", event => {
    if (event.target.closest("#reset-filter")) {
      $("song-query").value = "";
      selectFilter("all");
    }
    if (event.target.closest("#show-more")) {
      const prev = visibleCount;
      visibleCount += libraryPage;
      refresh();
      $("song-list").children[prev]?.querySelector('[data-act="play"]')?.focus({preventScroll:true});
    }
  });

  // Preserve focus when a dialog closes. A canceled confirmation never opts the player in.
  const closeIds = {
    "rank-submit-modal":"btn-rank-submit-cancel", "rank-modal":"btn-rank-close",
    "scores-modal":"btn-scores-close", "calib-modal":"calib-close",
  };
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape" && e.key !== "Tab") return;
    for (const [id, closeId] of Object.entries(closeIds)) {
      const panel = $(id);
      if (panel.classList.contains("hidden")) continue;
      if (e.key === "Escape") {
        e.preventDefault();
        if (!$(closeId).disabled) $(closeId).click();
        return;
      }
      const tabs = Array.from(panel.querySelectorAll("button:not(:disabled),input:not(:disabled),select:not(:disabled)")).filter(n => n.getClientRects().length);
      const first=tabs[0], last=tabs[tabs.length-1];
      if (!first) { e.preventDefault(); return; }
      if (!panel.contains(document.activeElement) ||
          (e.shiftKey ? document.activeElement===first : document.activeElement===last)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus();
      }
      return;
    }
  });

  // Only synthesize the song the player selected. Library and privacy controls need no audio.
  Training.bind(playSong);
  if ("serviceWorker" in navigator && ["https:", "http:"].includes(location.protocol)) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.warn("离线缓存不可用", error));
  }
  window.Main = { refresh, showView, showRankSubmit, updateDaily, revealNewChart };

  /* 曲库排序下拉 */
  $("sort-select").value = getSort();
  $("sort-select").addEventListener("change", (e) => { setSort(e.target.value); visibleCount=libraryPage; refresh(); });

  /* 存档从文件夹自动恢复后，刷新界面显示成绩 */
  window.addEventListener("kd-restored", refresh);
  window.addEventListener("kd-folder-save", e => {
    $("folder-status").textContent = e.detail.ok ? "已同步到本机文件夹。" : "文件夹同步失败，请重新关联或导出存档。";
    $("folder-status").classList.toggle("sync-error", !e.detail.ok);
  });

  refresh();
  Editor.redraw();
})();