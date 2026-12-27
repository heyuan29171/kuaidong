(function () {
  'use strict';
  // Public HTTPS route only. Never embed credentials.
  const API_BASE = 'https://goagent-d1gfuf0o4ef5570bc-1541799413.ap-shanghai.app.tcloudbase.com/kd-ranking';
  const songs = new Set('twinkle cloud star rain storm blaze shadow'.split(' '));
  // This choice belongs to this browser, never to an imported save.
  const privacyKey = "kd_board_local";
  const offlineFile = window.location?.protocol === "file:";
  let localOnly = offlineFile;
  try { localOnly = offlineFile || localStorage.getItem(privacyKey) === "1"; } catch {}
  const active = new Set();
  function setLocalOnly(value) {
    if (offlineFile) return false;
    localOnly = !!value;
    if (localOnly) for (const pending of active) pending.abort();
    try {
      localStorage.setItem(privacyKey, localOnly ? "1" : "0");
      return true;
    } catch { return false; }
  }
  window.addEventListener?.("storage", e => {
    if (!offlineFile && e.key === privacyKey && e.newValue !== null) {
      localOnly = e.newValue === "1";
      if (localOnly) for (const pending of active) pending.abort();
      window.dispatchEvent(new Event("kd-board-mode"));
    }
  });
  const isConfigured = () => !localOnly && /^https:\/\/[^/?#@]+(?:\/[^?#]*)?$/.test(API_BASE);
  const newAlias = () => 'KD'+crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0');
  const valid = r => r && typeof r.playerId === 'string' && /^KD[a-f0-9]{8}$/.test(r.playerId)
    && Number.isSafeInteger(r.score) && r.score > 0 && r.score <= 10000000
    && Number.isInteger(r.rate) && r.rate >= 0 && r.rate <= 100;
  async function request(query, data, signal) {
    if (!isConfigured()) throw new Error('排行榜未配置');
    const controller=new AbortController();
    if (signal?.aborted) throw new Error("查榜已取消");
    const cancel=()=>controller.abort();
    signal?.addEventListener("abort",cancel,{once:true});
    active.add(controller);
    const timeout=setTimeout(cancel,5000);
    try {
      const res=await fetch(API_BASE+query, {
        cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
        signal:controller.signal,
        ...(data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {})
      });
      const body=await res.json();
      if (!res.ok || body.code!==0) {
        const message = body.reason==='outside_top' ? '未进入前十' :
          body.reason==='paused' ? '排行榜已暂停' : '排行榜暂不可用';
        throw Object.assign(new Error(message), {reason:body.reason});
      }
      return body;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort",cancel);
      active.delete(controller);
    }
  }
  async function fetchTop(id, signal) {
    if (!songs.has(id)) return [];
    const {scores}=await request('?song='+id,null,signal);
    if (!Array.isArray(scores) || scores.length>10 || !scores.every(valid)) {
      throw new Error('榜单格式异常');
    }
    return scores.slice(0,10).map(({playerId,score,rate})=>({playerId,score,rate}));
  }
  async function submit({songId,playerId,score,rate}) {
    if (!songs.has(songId) || !valid({playerId,score,rate})) return {ok:false,reason:'无效成绩'};
    await request('',{songId,playerId,score,rate});
    return {ok:true};
  }
  window.Leaderboard={fetchTop,submit,newAlias,isConfigured,isLocalOnly:()=>localOnly,isOfflineFile:()=>offlineFile,setLocalOnly};
})();
