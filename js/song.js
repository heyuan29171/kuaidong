/* =========================================================
 * 曲库与谱面数据（song.js）
 * 内置曲使用 Web Audio 实时合成，无需任何音频文件。
 * 自定义曲（本地导入音频 + 编辑器编排）持久化在 localStorage。
 *
 * 音符字段：
 *   time  秒
 *   lane  0 左轨 / 1 右轨
 *   midi  旋律音高（可选，无则按轨道音色默认音高）
 *   dur   长按时长（秒），>0 表示长按音符
 * ========================================================= */
(function () {
  "use strict";

  const CUSTOM_KEY = "kuaidong_custom_songs";
  const BEST_KEY = "kuaidong_best";

  function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  /* ---------- 完整版和弦进行（BGM 与谱面共用，8 小节完整编曲） ---------- */
  const PROG_TWINKLE = [{ r: 60, t: 4 }, { r: 55, t: 4 }, { r: 57, t: 3 }, { r: 53, t: 4 },
                        { r: 55, t: 4 }, { r: 57, t: 3 }, { r: 60, t: 4 }, { r: 55, t: 4 }]; // C G Am F G Am C G
  const PROG_CLOUD   = [{ r: 57, t: 3 }, { r: 50, t: 3 }, { r: 55, t: 4 }, { r: 60, t: 4 },
                        { r: 57, t: 3 }, { r: 50, t: 3 }, { r: 52, t: 4 }, { r: 57, t: 4 }]; // Am Dm G C Am Dm E Am
  const PROG_STAR    = [{ r: 60, t: 4 }, { r: 57, t: 3 }, { r: 53, t: 4 }, { r: 55, t: 4 },
                        { r: 60, t: 4 }, { r: 53, t: 4 }, { r: 55, t: 4 }, { r: 60, t: 4 }]; // C Am F G C F G C
  const PROG_RAIN    = [{ r: 57, t: 3 }, { r: 52, t: 3 }, { r: 53, t: 4 }, { r: 55, t: 4 },
                        { r: 57, t: 3 }, { r: 53, t: 4 }, { r: 55, t: 4 }, { r: 57, t: 4 }]; // Am Em F G Am F G Am
  const PROG_STORM   = [{ r: 50, t: 3 }, { r: 46, t: 4 }, { r: 53, t: 4 }, { r: 48, t: 4 },
                        { r: 50, t: 3 }, { r: 46, t: 4 }, { r: 48, t: 4 }, { r: 50, t: 4 }]; // Dm Bb F C Dm Bb C Dm
  const PROG_BLAZE   = [{ r: 50, t: 3 }, { r: 46, t: 4 }, { r: 45, t: 4 }, { r: 48, t: 4 },
                        { r: 50, t: 3 }, { r: 46, t: 4 }, { r: 43, t: 3 }, { r: 45, t: 4 }]; // Dm Bb F C Dm Bb Gm A
  const PROG_SHADOW  = [{ r: 52, t: 3 }, { r: 50, t: 3 }, { r: 48, t: 4 }, { r: 45, t: 4 },
                        { r: 52, t: 3 }, { r: 48, t: 4 }, { r: 45, t: 4 }, { r: 50, t: 3 }]; // Em Dm C A Em C A Dm

  /* ---------- 内置曲 1：小星星（童谣，C 大调） ---------- */
  /* beats >= 2 的音自动变成长按音符 */
  const TWINKLE = [
    [60,1],[60,1],[67,1],[67,1],[69,1],[69,1],[67,2],
    [65,1],[65,1],[64,1],[64,1],[62,1],[62,1],[60,2],
    [67,1],[67,1],[65,1],[65,1],[64,1],[64,1],[62,2],
    [67,1],[67,1],[65,1],[65,1],[64,1],[64,1],[62,2],
    [60,1],[60,1],[67,1],[67,1],[69,1],[69,1],[67,2],
    [65,1],[65,1],[64,1],[64,1],[62,1],[62,1],[60,2],
  ];

  /* ---------- 内置曲 2：云端漫步（原创，小调琶音，含双押与长按） ---------- */
  /* 数组元素 [midi, beats] 普通音；对象 {notes:[[midi,lane],...], beats} 表示双押/同按 */
  const CLOUD = [
    /* 第 1 小节 */
    [48,1], [72,0.5],[76,0.5], [48,1],[79,0.5],[76,0.5],
    {notes:[[48,0],[72,1]], beats:1}, {notes:[[79,1],[84,1]], beats:1},
    [48,1], [76,0.5],[72,0.5], [48,1],[67,0.5],[64,0.5],
    /* 第 2 小节 */
    [55,1], [72,0.5],[76,0.5], [55,1],[79,0.5],[76,0.5],
    {notes:[[55,0],[76,1]], beats:1}, [84,0.5],[79,0.5],
    [55,1], [76,0.5],[72,0.5], [55,1],[67,0.5],[64,0.5],
    /* 第 3 小节（含双轨长按） */
    [53,1], [72,0.5],[76,0.5], [53,1],[79,0.5],[76,0.5],
    {notes:[[53,0],[84,1]], beats:2},
    [53,1], [76,0.5],[72,0.5], [53,1],[67,0.5],[64,0.5],
    /* 第 4 小节 */
    [50,1], [72,0.5],[76,0.5], [50,1],[79,0.5],[76,0.5],
    {notes:[[50,0],[72,1]], beats:1}, [79,0.5],[76,0.5],
    [50,1], [76,0.5],[72,0.5], [50,1],[67,0.5],[64,0.5],
  ];

  function buildNotes(seq, bpm) {
    const spb = 60 / bpm;
    let t = 0;
    const notes = [];
    for (const item of seq) {
      if (Array.isArray(item)) {
        const [midi, beats, lane0] = item;
        notes.push({
          time: +t.toFixed(3),
          lane: lane0 != null ? lane0 : (midi >= 69 ? 1 : 0),
          midi: midi,
          dur: beats >= 2 ? +(beats * spb).toFixed(3) : 0,
        });
        t += beats * spb;
      } else {
        for (const [midi, lane] of item.notes) {
          notes.push({
            time: +t.toFixed(3),
            lane: lane,
            midi: midi,
            dur: item.beats >= 2 ? +(item.beats * spb).toFixed(3) : 0,
          });
        }
        t += item.beats * spb;
      }
    }
    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
    return notes;
  }

  /* ---------- 内置曲 3：星海航行（大调琶音，4/4） ---------- */
  function buildStarSeq() {
    const prog = PROG_STAR;
    const seq = [];
    for (let i = 0; i < 24; i++) {
      const ch = prog[i % prog.length];
      const r = ch.r, t3 = ch.t;
      const pats = [
        [r, r + 7, r + 12, t3 + 12],
        [r + 12, t3 + 12, r + 12, r + 7],
        [r, r + 7, r + 12, t3 + 12],
        [r + 12, r + 7, r + 12, r],
      ];
      const pat = pats[i % 4];
      /* 每 8 小节小节头加双押（低音 + 高音） */
      if (i > 0 && i % 8 === 0) {
        seq.push({ notes: [[r - 12, 0], [r + 12, 1]], beats: 1 });
      }
      for (let k = 0; k < 4; k++) {
        const m = pat[k];
        const lane = k % 2 === 0 ? 1 : 0;
        /* 每 4 小节的最后一个音变长按 */
        if (k === 3 && i % 4 === 3) {
          seq.push({ notes: [[m, lane]], beats: 2 });
        } else {
          seq.push([m, 1, lane]);
        }
      }
    }
    return seq;
  }

  /* ---------- 内置曲 4：雨夜霓虹（小调琶音，舒缓 4/4） ---------- */
  function buildRainSeq() {
    const prog = PROG_RAIN;
    const seq = [];
    for (let i = 0; i < 32; i++) {
      const ch = prog[i % prog.length];
      const r = ch.r, t3 = ch.t;
      const pats = [
        [r, r + 7, r + t3, r + 7],
        [r + 12, r + t3 + 12, r + 12, r + 7],
        [r, r + 7, r + t3, r + 12],
        [r + 12, r + 7, r + t3 + 12, r + 7],
      ];
      const pat = pats[i % 4];
      if (i > 0 && i % 8 === 0) {
        seq.push({ notes: [[r - 12, 0], [r + 12, 1]], beats: 1 });
      }
      for (let k = 0; k < 4; k++) {
        const m = pat[k];
        const lane = k % 2 === 0 ? 1 : 0;
        if (k === 3 && i % 4 === 2) {
          seq.push({ notes: [[m, lane]], beats: 2 });
        } else {
          seq.push([m, 1, lane]);
        }
      }
    }
    return seq;
  }

  /* ---------- 内置曲 5：疾速风暴（D 小调，150BPM 快节奏，16 分跑动） ---------- */
  function buildStormSeq() {
    const prog = PROG_STORM;
    const seq = [];
    for (let i = 0; i < 32; i++) {
      const ch = prog[i % prog.length];
      const r = ch.r, t3 = ch.t;
      /* 每 4 小节小节头加双押（低音 + 高音） */
      if (i > 0 && i % 4 === 0) {
        seq.push({ notes: [[r - 12, 0], [r + 12, 1]], beats: 1 });
      }
      if (i % 2 === 1) {
        /* 16 分音符小调音阶跑动（前 2 拍） + 琶音（后 2 拍） */
        const run = [r, r + 2, r + 3, r + 5, r + 7, r + 8, r + 10, r + 12];
        for (let k = 0; k < 8; k++) {
          seq.push([run[k], 0.25, k % 2 === 0 ? 1 : 0]);
        }
        const pat = [r + 12, r + 7, r + t3 + 12, r + 12];
        for (let k = 0; k < 4; k++) {
          seq.push([pat[k], 0.5, k % 2 === 0 ? 1 : 0]);
        }
      } else {
        /* 8 分音符琶音（快速交替） */
        const pat = [r, r + 7, r + t3, r + 12, r + 7, r + t3 + 12, r + 12, r + 7];
        for (let k = 0; k < 8; k++) {
          seq.push([pat[k], 0.5, k % 2 === 0 ? 1 : 0]);
        }
      }
    }
    return seq;
  }

  /* ---------- 内置曲 6：烈焰霓虹（D 小调，155BPM 高速电子，16 分跑动+双押+长按） ---------- */
  function buildBlazeSeq() {
    const prog = PROG_BLAZE;
    const seq = [];
    for (let i = 0; i < 40; i++) {
      const ch = prog[i % prog.length];
      const r = ch.r, t3 = ch.t;
      if (i % 2 === 1) {
        /* 16 分小调音阶急速跑动（2 拍）+ 双轨长按（2 拍） */
        const run = [r, r + 2, r + 3, r + 5, r + 7, r + 8, r + 10, r + 12];
        for (let k = 0; k < 8; k++) seq.push([run[k], 0.25, k % 2 === 0 ? 1 : 0]);
        seq.push({ notes: [[r + 12, 0], [r + 12, 1]], beats: 2 });
      } else {
        /* 8 分快速琶音（4 拍），第 3 拍换成双押 */
        const pat = [r + 12, r + 7, r + t3 + 12, r + 12, r + 7, r + t3 + 12, r + 12, r + 7];
        for (let k = 0; k < 8; k++) {
          if (k === 4) seq.push({ notes: [[pat[k], 0], [pat[k], 1]], beats: 0.5 });
          else seq.push([pat[k], 0.5, k % 2 === 0 ? 0 : 1]);
        }
      }
    }
    return seq;
  }

  /* ---------- 内置曲 7：暗影冲击（E 小调，160BPM 重击电子，切分+双押+长按） ---------- */
  function buildShadowSeq() {
    const prog = PROG_SHADOW;
    const seq = [];
    for (let i = 0; i < 36; i++) {
      const ch = prog[i % prog.length];
      const r = ch.r, t3 = ch.t;
      if (i % 3 === 2) {
        /* 16 分低音重击（2 拍）+ 双轨长按（2 拍） */
        const run = [r, r + 12, r + 7, r + 12, r, r + 12, r + 7, r + 12];
        for (let k = 0; k < 8; k++) seq.push([run[k], 0.25, k % 2 === 0 ? 0 : 1]);
        seq.push({ notes: [[r + 12, 0], [r + 12, 1]], beats: 2 });
      } else if (i % 3 === 1) {
        /* 16 分音阶上行爆发（2 拍）+ 单轨长按（2 拍） */
        const run = [r, r + 2, r + 3, r + 5, r + 7, r + 8, r + 10, r + 12];
        for (let k = 0; k < 8; k++) seq.push([run[k], 0.25, k % 2 === 0 ? 1 : 0]);
        seq.push({ notes: [[r + 12, 1]], beats: 2 });
      } else {
        /* 8 分切分琶音（4 拍），第 3 拍换成双押 */
        const pat = [r + 7, r + 12, r + t3 + 12, r + 12, r + 7, r + t3 + 12, r + 12, r + 7];
        for (let k = 0; k < 8; k++) {
          if (k === 4) seq.push({ notes: [[pat[k], 0], [pat[k], 1]], beats: 0.5 });
          else seq.push([pat[k], 0.5, k % 2 === 0 ? 0 : 1]);
        }
      }
    }
    return seq;
  }

  /* ---------- 难度分级：按音符密度 NPS（含长按时长加成） ---------- */
  function calcDifficulty(song) {
    const notes = song.notes || [];
    if (!notes.length) return { level: "简单", stars: 1 };
    const holdBonus = notes.reduce((s, n) => s + (n.dur || 0), 0);
    const playLen = Math.max(1, (notes[notes.length - 1].time || 1) + 1 + holdBonus * 0.4);
    const nps = notes.length / playLen;
    if (nps >= 4.0) return { level: "极难", stars: 4 };
    if (nps >= 2.3) return { level: "困难", stars: 3 };
    if (nps >= 1.7) return { level: "普通", stars: 2 };
    return { level: "简单", stars: 1 };
  }

  /* ---------- RKS 实力评分（参考 Phigros：定数 × 达成率系数） ---------- */
  const LEVEL_CONST = { "简单": 5, "普通": 8, "困难": 11, "极难": 14 };
  function levelConstant(level) { return LEVEL_CONST[level] || 7; }
  function rksOf(level, rate) {
    const c = levelConstant(level);
    const acc = Math.max(0, Math.min(100, Number(rate) || 0)) / 100;
    return Math.round(c * acc * acc * 100) / 100;
  }
  /* 总 RKS = 打出的最高 5 首 RKS 的平均，不足 5 首按 0 补位（含自制曲；删除自制曲后其记录一并移除） */
  function totalRks(count) {
    const N = count || 5;
    const list = [];
    const catalog = new Map(getAllSongs().map(song => [song.id, song]));
    for (const id in BestStore.data) {
      const s = catalog.get(id);
      const b = BestStore.data[id];
      if (!s || !b || !(b.rate > 0)) continue;
      list.push(rksOf(s.level, b.rate));
    }
    list.sort((a, b) => b - a);
    const top = list.slice(0, N);
    while (top.length < N) top.push(0);
    return Math.round((top.reduce((s, x) => s + x, 0) / top.length) * 100) / 100;
  }

  function builtinTwinkle(bpm) {
    const song = {
      id: "twinkle",
      title: "小星星",
      artist: "内置合成",
      genre: "童谣",
      bpm: 120,
      offset: 0.6,
      volume: 0.3,
      source: "synth",
      prog: PROG_TWINKLE,
      notes: buildNotes(TWINKLE, bpm),
    };
    Object.assign(song, calcDifficulty(song));
    return song;
  }

  function builtinCloud(bpm) {
    const song = {
      id: "cloud",
      title: "云端漫步",
      artist: "内置合成",
      genre: "原创",
      bpm: 96,
      offset: 0.8,
      volume: 0.3,
      source: "synth",
      prog: PROG_CLOUD,
      notes: buildNotes(CLOUD, bpm),
    };
    Object.assign(song, calcDifficulty(song));
    return song;
  }

  function builtinStar(bpm) {
    const song = {
      id: "star",
      title: "星海航行",
      artist: "内置合成",
      genre: "原创新曲",
      bpm: 120,
      offset: 0.8,
      volume: 0.3,
      source: "synth",
      prog: PROG_STAR,
      notes: buildNotes(buildStarSeq(), bpm),
    };
    Object.assign(song, calcDifficulty(song));
    return song;
  }

  function builtinRain(bpm) {
    const song = {
      id: "rain",
      title: "雨夜霓虹",
      artist: "内置合成",
      genre: "原创新曲",
      bpm: 100,
      offset: 0.8,
      volume: 0.3,
      source: "synth",
      prog: PROG_RAIN,
      notes: buildNotes(buildRainSeq(), bpm),
    };
    Object.assign(song, calcDifficulty(song));
    return song;
  }

  function builtinStorm(bpm) {
    const song = {
      id: "storm",
      title: "疾速风暴",
      artist: "内置合成",
      genre: "原创新曲",
      bpm: 150,
      offset: 0.8,
      volume: 0.3,
      source: "synth",
      prog: PROG_STORM,
      notes: buildNotes(buildStormSeq(), bpm),
    };
    Object.assign(song, calcDifficulty(song));
    return song;
  }

  function builtinBlaze(bpm) {
    const song = {
      id: "blaze",
      title: "烈焰霓虹",
      artist: "内置合成",
      genre: "高速电子",
      bpm: 155,
      offset: 0.6,
      volume: 0.3,
      source: "synth",
      prog: PROG_BLAZE,
      notes: buildNotes(buildBlazeSeq(), bpm),
    };
    Object.assign(song, calcDifficulty(song));
    return song;
  }

  function builtinShadow(bpm) {
    const song = {
      id: "shadow",
      title: "暗影冲击",
      artist: "内置合成",
      genre: "重击电子",
      bpm: 160,
      offset: 0.6,
      volume: 0.3,
      source: "synth",
      prog: PROG_SHADOW,
      notes: buildNotes(buildShadowSeq(), bpm),
    };
    Object.assign(song, calcDifficulty(song));
    return song;
  }

  const BUILTIN = [builtinTwinkle(120), builtinCloud(96), builtinStar(120), builtinRain(100), builtinStorm(150), builtinBlaze(155), builtinShadow(160)];

  /* ---------- 自定义曲持久化 ---------- */
  function loadJSON(key, fallback) {
    try {
      const s = localStorage.getItem(key);
      if (s == null || s === "") return fallback;
      const v = JSON.parse(s);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  const pendingWrites = new Set();
  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      pendingWrites.delete(key);
      return true;
    } catch {
      pendingWrites.add(key);
      return false;
    }
  }

  let revision = 0;
  const isRecord = value => value && typeof value === "object" && !Array.isArray(value);
  const inRange = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

  function parseBest(best) {
    if (!isRecord(best)) throw new Error("成绩格式有误");
    for (const [id, row] of Object.entries(best)) {
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id) || !isRecord(row) ||
          !Number.isSafeInteger(row.score) || row.score < 0 ||
          !Number.isSafeInteger(row.maxCombo) || row.maxCombo < 0 ||
          !inRange(row.rate, 0, 100) || (row.date != null && typeof row.date !== "string")) {
        throw new Error("存档里的成绩有误");
      }
    }
    return best;
  }
  function parseCustom(custom) {
    if (!Array.isArray(custom)) throw new Error("谱面列表格式有误");
    const ids = new Set(BUILTIN.map(s => s.id));
    for (const song of custom) {
      if (!isRecord(song) || (song.artist != null && typeof song.artist !== "string") ||
          (song.audioId != null && typeof song.audioId !== "string") || !inRange(song.volume ?? 0.3, 0, 1) ||
          typeof song.id !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(song.id) ||
          ids.has(song.id) || typeof song.title !== "string" || !inRange(song.bpm, 1, 1000) ||
          !inRange(song.offset ?? 0, -3600, 3600) || !Array.isArray(song.notes) ||
          song.notes.some(n => !isRecord(n) || ![0, 1].includes(n.lane) || !inRange(n.time, 0, 86400) ||
            !inRange(n.dur ?? 0, 0, 86400) || !inRange(n.midi ?? 72, 0, 127))) {
        throw new Error("存档里的谱面有误");
      }
      ids.add(song.id);
      song.notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
      // A restored user chart must never be treated as a built-in or a practice session.
      song.source = "custom";
      delete song.practice;
      delete song.audioBuf;
      delete song.prog;
      Object.assign(song, calcDifficulty(song));
    }
    return custom;
  }
  function parseSettings(settings) {
    if (!isRecord(settings) || !inRange(settings.calMs ?? 0, -200, 200) ||
        !inRange(settings.noteSpeed ?? 1.3, 0.5, 2.5)) throw new Error("校准或流速设置有误");
    if (Array.isArray(settings.runs)) {
      settings.runs = settings.runs.filter(r => isRecord(r) && typeof r.id === "string" &&
        Number.isSafeInteger(r.day) && inRange(r.rate, 0, 100)).slice(-200);
    }
    if (Array.isArray(settings.favorites)) {
      settings.favorites = [...new Set(settings.favorites.filter(id => typeof id === "string" && /^[a-z0-9][a-z0-9_-]*$/i.test(id)))];
    } else delete settings.favorites;
    return settings;
  }
  function localRecord(key, parse, fallback) {
    try { return parse(loadJSON(key, fallback)); } catch { return fallback; }
  }

  const CustomStore = {
    list: localRecord(CUSTOM_KEY, parseCustom, []),
    add(song) {
      const ids = new Set(this.list.map(s => s.id));
      let id = "c_" + Date.now().toString(36);
      while (ids.has(id)) id += "_";
      const copy = { ...song, id, source: "custom", volume: song.volume ?? 0.3,
        notes: Array.isArray(song.notes) ? song.notes.slice() : song.notes };
      parseCustom([copy]);
      const next = this.list.concat(copy);
      if (!saveJSON(CUSTOM_KEY, next)) {
        throw new Error("浏览器没有存下谱面。请先导出 JSON，再检查可用空间或存储权限。");
      }
      revision++;
      this.list = next;
      dbPut("custom", next);
      syncToFile();
      return copy;
    },
    remove(id) {
      if (!this.list.some(s => s.id === id)) return false;
      const next = this.list.filter(s => s.id !== id);
      const best = { ...BestStore.data };
      delete best[id];
      const settings = { ...Settings.data };
      if (Array.isArray(settings.runs)) settings.runs = settings.runs.filter(r => r.id !== id);
      if (Array.isArray(settings.favorites)) settings.favorites = settings.favorites.filter(k => k !== id);
      restore(JSON.stringify({ best, settings, custom: next }));
      syncToFile();
      return true;
    },
  };

  /* ---------- 最佳成绩 ---------- */
  const BestStore = {
    data: localRecord(BEST_KEY, parseBest, {}),
    get(id) { return Object.prototype.hasOwnProperty.call(this.data,id) ? this.data[id] : null; },
    update(id, stats) {
      const prev = this.get(id) || { score: 0, maxCombo: 0, rate: 0 };
      const isNew = stats.score > prev.score;
      if (isNew || (stats.score === prev.score && stats.maxCombo >= prev.maxCombo)) {
        revision++;
        this.data[id] = {
          score: stats.score,
          maxCombo: stats.maxCombo,
          rate: stats.rate,
          date: stats.date || new Date().toISOString(),
        };
        saveJSON(BEST_KEY, this.data);
        dbPut("best", this.data);
      }
      return { prev, isNew };
    },
  };

  /* ---------- 全局设置（判定校准偏移，毫秒） ---------- */
  const Settings = {
    key: "kd_settings",
    data: localRecord("kd_settings", parseSettings, {}),
    get calMs() { return typeof this.data.calMs === "number" ? this.data.calMs : 0; },
    update(values, sync = true) {
      this.data = { ...this.data, ...values };
      const saved = saveJSON(this.key, this.data);
      if (saved && sync) syncToFile();
      return saved;
    },
    setCal(ms) {
      this.update({calMs: Math.max(-200, Math.min(200, Math.round(ms)))});
      return this.data.calMs;
    },
    get noteSpeed() { return typeof this.data.noteSpeed === "number" ? this.data.noteSpeed : 1.3; },
    setSpeed(v) {
      this.update({noteSpeed: Math.min(2.5, Math.max(0.5, Math.round(v * 10) / 10))});
      return this.data.noteSpeed;
    },
  };

  /* ---------- 存储可用性检测 ---------- */
  function storageOK() {
    if (pendingWrites.size) return false;
    try {
      const k = "kd_probe";
      localStorage.setItem(k, "1");
      const v = localStorage.getItem(k);
      localStorage.removeItem(k);
      return v === "1";
    } catch (e) { return false; }
  }

  function getAllSongs() {
    return BUILTIN.concat(CustomStore.list);
  }

  function getSong(id) {
    return getAllSongs().find((s) => s.id === id) || null;
  }

  /* ---------- 存档备份 / 恢复（成绩 + 自定义曲 + 设置） ---------- */
  function backup() {
    return JSON.stringify({
      v: 1,
      best: BestStore.data,
      custom: CustomStore.list,
      settings: Settings.data,
    }, null, 2);
  }
  function validateBackup(jsonStr) {
    const d = JSON.parse(jsonStr);
    if (!isRecord(d) || (d.v != null && d.v !== 1) || !["best", "custom", "settings"].some(k => k in d)) {
      throw new Error("无法识别这个存档或版本");
    }
    // Validate every section before touching the player's existing records.
    const changes = [];
    if ("best" in d) changes.push([BEST_KEY, parseBest(d.best), "best"]);
    if ("custom" in d) changes.push([CUSTOM_KEY, parseCustom(d.custom), "custom"]);
    if ("settings" in d) changes.push([Settings.key, parseSettings(d.settings), "settings"]);
    return changes;
  }
  function restore(jsonStr) {
    const changes = validateBackup(jsonStr);
    const original = [];
    try {
      for (const [key, value] of changes) {
        const previous = localStorage.getItem(key);
        localStorage.setItem(key, JSON.stringify(value));
        original.push([key, previous]);
      }
    } catch {
      for (const [key, previous] of original.reverse()) {
        if (previous === null) localStorage.removeItem(key);
        else localStorage.setItem(key, previous);
      }
      throw new Error("浏览器未能保存，请检查本地存储权限和空间");
    }
    revision++;
    for (const [key, value, type] of changes) {
      pendingWrites.delete(key);
      if (type === "settings") Settings.data = value;
      else {
        if (type === "best") BestStore.data = value;
        else CustomStore.list = value;
        dbPut(type, value);
      }
    }
    return true;
  }

  /* 清空玩家记录：删除成绩、自编曲、设置、自制曲音频与文件夹授权（best、custom、audio 前缀、dirHandle）；
     游戏资源（内置曲音频缓存 builtin_audio 前缀）一律不动，避免清数据导致游戏无声 */
  async function clearAll() {
    revision++;
    dirHandle = null;
    const keys = [BEST_KEY, CUSTOM_KEY, Settings.key, "kd_sort"];
    let localOK = true;
    for (const key of keys) {
      try { localStorage.removeItem(key); }
      catch { localOK = false; }
    }
    BestStore.data = {};
    CustomStore.list = [];
    Settings.data = {};
    pendingWrites.clear();
    // Wait for the transaction commit. An aborted delete must not report success.
    const db = await openDB();
    if (!db) return false;
    const dbOK = await new Promise(resolve => {
      try {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.oncomplete = () => resolve(true);
        tx.onerror = tx.onabort = () => resolve(false);
        const st = tx.objectStore(DB_STORE);
        const query = st.getAllKeys();
        query.onsuccess = () => {
          try {
            for (const k of query.result) {
              if (typeof k === "string" && (["best","custom","dirHandle"].includes(k) || k.startsWith("audio_"))) st.delete(k);
            }
          } catch { tx.abort(); }
        };
      } catch { resolve(false); }
    });
    return dbOK && localOK;
  }

  // A warmup request never queues all tracks or touches player media.
  async function preRenderBuiltin(song = BUILTIN[0]) {
    await nextIdle();
    if (!window.Game?.isPlaying?.()) return ensureBuiltinAudio(song);
    return null;
  }

  /* ---------- 文件夹持久化（File System Access API + IndexedDB 句柄） ---------- */
  let dirHandle = null;
  const DB_NAME = "kuaidong_db";
  const DB_STORE = "kv";
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((res) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(null);
      } catch (e) { res(null); }
    });
    return dbPromise;
  }
  async function dbPut(key, val) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((res) => {
      try {
        const tx = db.transaction(DB_STORE, "readwrite");
        const st = tx.objectStore(DB_STORE);
        st.put(val, key);
        tx.oncomplete = () => res(true);
        tx.onerror = () => res(false);
        tx.onabort = () => res(false);
      } catch (e) { res(false); }
    });
  }
  async function dbGet(key) {
    const db = await openDB();
    if (!db) return null;
    return new Promise((res) => {
      try {
        const rq = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(key);
        rq.onsuccess = () => res(rq.result || null);
        rq.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  }
  function setDirHandle(h) {
    revision++;
    dirHandle = h;
    return h ? dbPut("dirHandle", h) : Promise.resolve(false);
  }
  async function saveToFile(handle = dirHandle) {
    if (!handle) return false;
    const associated = handle === dirHandle;
    const detached = () => associated && handle !== dirHandle;
    let writer;
    try {
      const snapshot = backup();
      const fh = await handle.getFileHandle("kuaidong-save.json", { create: true });
      if (detached()) return false;
      writer = await fh.createWritable();
      if (detached()) throw new Error("Folder disconnected");
      await writer.write(snapshot);
      if (detached()) throw new Error("Folder disconnected");
      await writer.close();
      return true;
    } catch {
      try { await writer?.abort?.(); } catch {}
      return false;
    }
  }
  async function loadFromFile(handle = dirHandle) {
    if (!handle) return null;
    try {
      const fh = await handle.getFileHandle("kuaidong-save.json");
      const f = await fh.getFile();
      return await f.text();
    } catch (err) {
      if (err?.name === "NotFoundError") return null;
      throw new Error("无法读取原存档，未写入文件。请检查文件夹权限。");
    }
  }
  let fileQueue = Promise.resolve();
  function syncToFile() {
    const target = dirHandle;
    if (!target) return Promise.resolve(false);
    fileQueue = fileQueue.then(async () => {
      if (target !== dirHandle) return false;
      const ok = await saveToFile(target);
      if (target === dirHandle && window.dispatchEvent && typeof CustomEvent !== "undefined") {
        window.dispatchEvent(new CustomEvent("kd-folder-save", { detail: {ok} }));
      }
      return ok;
    }).catch(() => false);
    return fileQueue;
  }

  /* ---------- BGM 音频持久化（存 IndexedDB，key 为 audio_<id>） ---------- */
  function saveAudio(id, arrayBuffer) { return dbPut("audio_" + id, arrayBuffer); }
  async function getAudio(id) { return dbGet("audio_" + id); }
  async function discardUnlinkedAudio(id) {
    // Called only for this editor's canceled write, never for an imported reference.
    if (typeof id !== "string" || !id.startsWith("a_")) return false;
    const db = await openDB();
    if (!db || CustomStore.list.some(s => s.audioId === id)) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(DB_STORE,"readwrite");
        tx.oncomplete = () => resolve(true);
        tx.onabort = tx.onerror = () => resolve(false);
        tx.objectStore(DB_STORE).delete("audio_" + id);
      } catch { resolve(false); }
    });
  }

  // AudioBuffer is not structured-cloneable in several browsers. Keep one hot
  // buffer and one replaceable PCM record. A failed cache write never blocks play.
  const PCM_KEY = "builtin_audio_recent_v4";
  const PCM_LIMIT = 32 * 1024 * 1024;
  const builtinRenders = new Map();
  let recentAudio = null;
  let requestedSong = null;

  function restoreAudio(entry, id) {
    if (!entry || entry.id !== id || !Number.isInteger(entry.length) || entry.length < 1 ||
        !inRange(entry.sampleRate, 8000, 192000) || !Array.isArray(entry.channels) ||
        entry.channels.length < 1 || entry.channels.length > 2 ||
        entry.channels.length * entry.length * 4 > PCM_LIMIT ||
        !entry.channels.every(c => c instanceof Float32Array && c.length === entry.length)) return null;
    try {
      const audio = window.AudioEngine.ensureCtx().createBuffer(entry.channels.length, entry.length, entry.sampleRate);
      entry.channels.forEach((c,i) => audio.copyToChannel(c,i));
      return audio;
    } catch { return null; }
  }

  async function cacheBuiltin(id, buffer) {
    const size = buffer.length * buffer.numberOfChannels * 4;
    if (!Number.isSafeInteger(size) || size <= 0 || size > PCM_LIMIT || buffer.numberOfChannels > 2) return;
    try {
      if (window.navigator?.storage?.estimate) {
        const {quota, usage} = await window.navigator.storage.estimate();
        // Keep space available for the player's own charts and audio.
        if (Number.isFinite(quota-usage) && quota-usage < size + 64*1024*1024) return;
      }
      if (requestedSong !== id) return;
      const channels = Array.from({length:buffer.numberOfChannels}, (_,i) => buffer.getChannelData(i));
      await dbPut(PCM_KEY, {id, length:buffer.length, sampleRate:buffer.sampleRate, channels});
    } catch { /* Quota and audio implementations vary across mobile browsers. */ }
  }

  async function ensureBuiltinAudio(song) {
    const source = BUILTIN.find(s => s.id === song?.id);
    if (!source || song !== source) return null;
    const id = source.id;
    requestedSong = id;
    if (recentAudio?.id === id) return recentAudio.buffer;
    if (builtinRenders.has(id)) return builtinRenders.get(id);
    const task = (async () => {
      const cached = restoreAudio(await dbGet(PCM_KEY), id);
      let buffer = cached;
      if (!buffer) {
        try {
          buffer = await window.AudioEngine.renderSong(source.notes, source.bpm, source.prog);
        } catch { return null; }
      }
      if (!buffer) return null;
      if (requestedSong === id) {
        recentAudio = {id, buffer};
        if (!cached) await cacheBuiltin(id, buffer);
      }
      return buffer;
    })();
    builtinRenders.set(id,task);
    try { return await task; }
    finally { builtinRenders.delete(id); }
  }

  function nextIdle() {
    return new Promise((r) => {
      if (window.requestIdleCallback) window.requestIdleCallback(r, { timeout: 2000 });
      else setTimeout(r, 60);
    });
  }

  // localStorage may contain a newer import, including a deliberately empty save.
  // Slow reads must never undo a restore, a new score, or a clear during startup.
  (async function recover() {
    const initial = revision;
    const [best, custom, folder] = await Promise.all([dbGet("best"), dbGet("custom"), dbGet("dirHandle")]);
    if (revision !== initial) return;
    const missing = key => {
      try { return localStorage.getItem(key) === null; } catch { return true; }
    };
    let changed = false;
    if (missing(BEST_KEY) && best) {
      try {
        BestStore.data = parseBest(best);
        saveJSON(BEST_KEY, best);
        changed = true;
      } catch {}
    }
    if (missing(CUSTOM_KEY) && custom) {
      try {
        CustomStore.list = parseCustom(custom);
        saveJSON(CUSTOM_KEY, custom);
        changed = true;
      } catch {}
    }
    if (folder) {
      // Do not associate an unreadable file, even if browser storage is populated.
      try {
        const txt = await loadFromFile(folder);
        if (revision !== initial) return;
        if (txt !== null) {
          if (!changed && [BEST_KEY, CUSTOM_KEY, Settings.key].every(missing)) {
            restore(txt);
            changed = true;
          } else validateBackup(txt);
        }
        dirHandle = folder;
      } catch {
        if (revision === initial) dirHandle = null;
      }
    }
    if (changed) window.dispatchEvent(new Event("kd-restored"));
  })();

  function exportJSON(song) {
    const data = {
      title: song.title,
      artist: song.artist || "",
      bpm: song.bpm,
      offset: song.offset,
      volume: song.volume,
      notes: song.notes.map((n) => ({
        t: n.time, lane: n.lane,
        m: n.midi != null ? n.midi : 72,
        d: n.dur ? +n.dur.toFixed(3) : 0,
      })),
    };
    return JSON.stringify(data, null, 2);
  }

  // Reopen exported charts without trusting IDs, file handles or scores.
  function importJSON(raw) {
    const data = JSON.parse(raw);
    if (!isRecord(data) || typeof data.title !== "string" || !data.title.trim() ||
        !Array.isArray(data.notes) || !data.notes.length || data.notes.length > 100000 ||
        !inRange(data.bpm, 40, 300)) {
      throw new Error("请选择编辑器导出的谱面 JSON。曲名不能为空，BPM 须在 40 至 300 之间，音符须在 1 至 100000 个之间。");
    }
    const notes = data.notes.map(n => {
      if (!isRecord(n) || !inRange(n.t, 0, 86400) || ![0,1].includes(n.lane) ||
          (n.m != null && !Number.isInteger(n.m)) || !inRange(n.m ?? 72, 0, 127) ||
          !inRange(n.d ?? 0, 0, 86400)) throw new Error("谱面中有无效音符。");
      return { time:n.t, lane:n.lane, midi:n.m ?? 72, dur:n.d ?? 0 };
    });
    const chart = { title:data.title.trim(), artist:data.artist ?? "", bpm:data.bpm,
      offset:data.offset ?? 0, volume:data.volume ?? 0.3, notes };
    parseCustom([{ ...chart, id:"c_import" }]);
    return chart;
  }

  /* ---------- 谱面分享口令（KD1 紧凑编码：标题/艺术家/定数 + 音符位流 + 校验和） ---------- */
  function shareEncode(song) {
    const bytes = [];
    const put8 = (v) => bytes.push(v & 0xff);
    const put16 = (v) => { put8(v >> 8); put8(v); };
    const utf8 = (s) => unescape(encodeURIComponent(String(s == null ? "" : s)));
    const t = utf8(song.title || "未命名曲目");
    const a = utf8(song.artist || "");
    if (t.length > 255 || a.length > 255) throw new Error("曲名或作者超过 255 字节，请缩短后再分享。");
    if (!inRange(song.bpm, 1, 655.35) || !inRange(song.offset ?? 0, -32.768, 32.767)) {
      throw new Error("BPM 或偏移超出口令范围，请改用导出谱面。");
    }
    if (!song.notes?.length || song.notes.length > 20000 ||
        song.notes.some(n => !inRange(n.time, 0, 262.143) || !inRange(n.dur ?? 0, 0, 327.67))) {
      throw new Error("口令最多容纳 20000 个音符，最晚起点为 262.143 秒。请检查谱面或改用导出。");
    }
    put8(0x4b); put8(0x44); put8(0x31);                       /* "KD1" */
    put8(Math.min(255, t.length));
    for (let i = 0; i < t.length; i++) put8(t.charCodeAt(i));
    put8(Math.min(255, a.length));
    for (let i = 0; i < a.length; i++) put8(a.charCodeAt(i));
    put16(Math.max(0, Math.min(65535, Math.round(song.bpm * 100))));
    put16((Math.round((song.offset || 0) * 1000) + 32768) & 0xffff);
    put8(Math.max(0, Math.min(100, Math.round((song.volume ?? 0.3) * 100))));
    const notes = song.notes || [];
    put16(notes.length);
    let acc = 0, nbits = 0;
    const put = (val, len) => {
      for (let i = len - 1; i >= 0; i--) {
        acc = (acc << 1) | ((val >> i) & 1);
        if (++nbits === 8) { bytes.push(acc); acc = 0; nbits = 0; }
      }
    };
    for (const nt of notes) {
      put(Math.max(0, Math.min(262143, Math.round(nt.time * 1000))), 18);   /* 时间 1ms 精度 */
      put(nt.lane === 1 ? 1 : 0, 1);
      put((nt.midi != null ? nt.midi : 72) & 127, 7);
      const dur = nt.dur ? Math.min(32767, Math.round(nt.dur * 100)) : 0;
      put(dur > 0 ? 1 : 0, 1);
      if (dur > 0) put(dur, 15);
    }
    if (nbits > 0) bytes.push((acc << (8 - nbits)) & 0xff);
    let sum = 0;
    for (const b of bytes) sum = (sum ^ b) & 0xff;
    bytes.push(sum);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.slice(i, i + 0x8000));
    return "KD1-" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function shareDecode(code) {
    let s = String(code || "").trim();
    if (s.indexOf("KD1-") === 0) s = s.slice(4);
    if (s.length > 141000) throw new Error("口令过长，请改用谱面 JSON。");
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    const bytes = [];
    for (let i = 0; i < bin.length; i++) bytes.push(bin.charCodeAt(i) & 0xff);
    if (bytes.length < 14) throw new Error("内容太短，不是有效的谱面口令");
    let sum = 0;
    for (let i = 0; i < bytes.length - 1; i++) sum = (sum ^ bytes[i]) & 0xff;
    if (sum !== bytes[bytes.length - 1]) throw new Error("校验失败：口令可能复制不完整或有误");
    let p = 0;
    const read = (len) => {
      if (p + len > bytes.length - 1) throw new Error("内容不完整");
      let v = 0;
      for (let i = 0; i < len; i++) v = (v << 8) | (bytes[p++] & 0xff);
      return v;
    };
    const take = (len) => {
      if (p + len > bytes.length - 1) throw new Error("内容不完整");
      const b = bytes.slice(p, p + len); p += len; return b;
    };
    const u8 = (b) => decodeURIComponent(escape(String.fromCharCode.apply(null, b)));
    if (read(3) !== 0x4b4431) throw new Error("不是有效的谱面口令");
    const title = u8(take(read(1)));
    const artist = u8(take(read(1)));
    const bpm = read(2) / 100;
    const offset = (read(2) - 32768) / 1000;
    const volume = read(1) / 100;
    const n = read(2);
    if (!n || n > 20000 || bpm < 1 || volume > 1) throw new Error("口令中的节拍、音量或音符数量异常");
    let acc = 0, nbits = 0;
    const get = (len) => {
      let v = 0;
      for (let i = 0; i < len; i++) {
        if (nbits === 0) {
          if (p >= bytes.length - 1) throw new Error("内容不完整");
          acc = bytes[p++]; nbits = 8;
        }
        v = (v << 1) | ((acc >> 7) & 1);
        acc = (acc << 1) & 0xff;
        nbits--;
      }
      return v;
    };
    const notes = [];
    for (let i = 0; i < n; i++) {
      const time = get(18) / 1000;
      const lane = get(1);
      const midi = get(7);
      const hasDur = get(1);
      const dur = hasDur ? get(15) / 100 : 0;
      notes.push({ time: +time.toFixed(3), lane: lane, midi: midi, dur: dur ? +dur.toFixed(2) : 0 });
    }
    if (p !== bytes.length - 1 || acc !== 0) throw new Error("口令包含多余内容。");
    return { title: title, artist: artist, bpm: bpm, offset: offset, volume: volume, notes: notes };
  }

  window.SongLib = {
    midiToFreq,
    getAllSongs,
    getSong,
    BUILTIN,
    CustomStore,
    BestStore,
    Settings,
    calcDifficulty,
    levelConstant,
    rksOf,
    totalRks,
    exportJSON,
    importJSON,
    shareEncode,
    shareDecode,
    backup,
    restore,
    clearAll,
    storageOK,
    setDirHandle,
    saveToFile,
    loadFromFile,
    syncToFile,
    saveAudio,
    getAudio,
    discardUnlinkedAudio,
    ensureBuiltinAudio,
    preRenderBuiltin,
  };
})();