(function () {
  'use strict';
  // Public HTTPS route only. Never embed credentials.
  const API_BASE = 'https://goagent-d1gfuf0o4ef5570bc-1541799413.ap-shanghai.app.tcloudbase.com/kd-ranking';
  const songs = new Set('twinkle cloud star rain storm blaze shadow'.split(' '));
  const isConfigured = () => /^https:\/\/[^/?#@]+(?:\/[^?#]*)?$/.test(API_BASE);
  const newAlias = () => 'KD'+crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0');
  async function request(query, data) {
    if (!isConfigured()) throw new Error('排行榜未配置');
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),5000);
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
    } finally { clearTimeout(timeout); }
  }
  async function fetchTop(id) {
    if (!songs.has(id)) return [];
    const {scores}=await request('?song='+id);
    if (!Array.isArray(scores) || !scores.every(r => r && typeof r.playerId==='string' &&
        /^KD[a-f0-9]{8}$/.test(r.playerId) && Number.isSafeInteger(r.score) &&
        r.score>0 && Number.isInteger(r.rate) && r.rate>=0 && r.rate<=100)) {
      throw new Error('榜单格式异常');
    }
    return scores.slice(0,10).map(({playerId,score,rate})=>({playerId,score,rate}));
  }
  async function submit({songId,playerId,score,rate}) {
    if (!songs.has(songId) || typeof playerId!=='string' || !/^KD[a-f0-9]{8}$/.test(playerId)
        || !Number.isSafeInteger(score) || !Number.isInteger(rate)) return {ok:false,reason:'无效成绩'};
    await request('',{songId,playerId,score,rate});
    return {ok:true};
  }
  window.Leaderboard={fetchTop,submit,newAlias,isConfigured};
})();
