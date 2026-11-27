// 小红书小工具数据：每天读一次小工具后台「小工具数据详情」（留存、使用次数、使用人数），写成 JSON 给别的程序读。
// 只读：在专用 Chrome 的后台标签里打开 creator.xiaohongshu.com/new/red-app，点「查看 xx 的详细数据」，
// 记下页面自己发出的两个接口的返回（接口要签名，不自己调）。不改小工具、不发笔记。
// 配置：config.xhsMinitool = { name: '长夜', appId: '…', out: '/…/xhs-minitool-changye.json' }，可以是数组；没配就不跑。
import fs from 'node:fs';
import path from 'node:path';
import * as drv from './driver.mjs';

const J = JSON.stringify;
// 页面加载前注入：只记录这两个接口的返回，不改请求
export const CAPTURE = `(()=>{if(window.__mtCap)return;window.__mtCap={};const M=/get_vibe_app_data_(detail_metrics|daily_stats)/;
  const keep=(u,status,body)=>{const m=String(u).match(M);if(m)window.__mtCap[m[1]]={url:String(u),status,body,at:Date.now()}};
  const oo=XMLHttpRequest.prototype.open,os=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open=function(m,u){this.__mtU=u;return oo.apply(this,arguments)};
  XMLHttpRequest.prototype.send=function(){const x=this;if(M.test(String(x.__mtU||'')))x.addEventListener('load',()=>{try{keep(x.__mtU,x.status,x.responseText)}catch(e){}});return os.apply(this,arguments)};
  const of=window.fetch;window.fetch=function(i,o){const p=of.apply(this,arguments);try{const u=String((i&&i.url)||i);if(M.test(u))p.then(r=>r.clone().text().then(t=>keep(u,r.status,t))).catch(()=>{})}catch(e){}return p}})()`;

export const targets = (config) => [].concat(config.xhsMinitool || []).filter(t => t && t.name && t.out);

// 打开页面、点详细数据，拿两个接口的原始返回
export async function captureMinitool({ name, appId }) {
  return drv.withTab('about:blank', async (t) => {
    await drv.send(t, 'Page.enable');
    await drv.send(t, 'Page.addScriptToEvaluateOnNewDocument', { source: CAPTURE });
    await drv.evaluate(t, `location.href='https://creator.xiaohongshu.com/new/red-app'`);
    const BTN = `[...document.querySelectorAll('button[aria-label^="查看"][aria-label$="的详细数据"]')].find(b=>b.getAttribute('aria-label')===${J(`查看${name}的详细数据`)}||(${J(appId || '')}&&(b.closest('[class*=card]')||{}).innerText?.includes(${J(appId || '')})))`;
    let ok = false;
    for (let i = 0; i < 25 && !ok; i++) { await drv.sleep(1000); ok = await drv.evaluate(t, `!!(${BTN})`).catch(() => false); }
    if (!ok) {
      const txt = await drv.evaluate(t, `(document.body||{}).innerText||''`).catch(() => '');
      throw new Error(/登录/.test(txt) && !/小工具/.test(txt) ? '小红书创作中心没有登录' : `小工具列表里没找到「${name}」`);
    }
    await drv.evaluate(t, `(()=>{const b=${BTN};for(const k of ['pointerdown','mousedown','pointerup','mouseup','click'])b.dispatchEvent(new MouseEvent(k,{bubbles:true,cancelable:true,view:window}));return 1})()`);
    let cap = null;
    for (let i = 0; i < 20; i++) {
      await drv.sleep(1000);
      cap = await drv.evaluate(t, 'window.__mtCap||null').catch(() => null);
      if (cap?.detail_metrics && cap?.daily_stats) break;
    }
    if (!cap?.detail_metrics || !cap?.daily_stats) throw new Error('详细数据的接口返回没截到');
    return { detail: cap.detail_metrics, daily: cap.daily_stats };
  }, { wait: 1000 });
}

// ---- 解析：现在 0 人使用，接口还没返回过实际字段，按字段名宽松地找；原始返回原样存进 raw，等有数据再对字段 ----
const body = (r) => { try { return JSON.parse(r?.body || 'null'); } catch { return null; } };
const numOf = (v) => {
  if (v == null || v === '' || v === '-') return null;
  if (typeof v === 'object') return numOf(v.value ?? v.val ?? v.num ?? v.count ?? v.current);
  const n = Number(String(v).replace(/[,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const ratioOf = (v) => {
  if (v == null || typeof v !== 'object') return null;
  for (const k of Object.keys(v)) if (/ratio|rate|wow|chain|compare|change|growth|环比/i.test(k)) { const n = numOf(v[k]); if (n != null) return n; }
  return null;
};
// 按键名找第一个匹配的字段（exclude 排除，如「累计」）
const pick = (o, re, exclude) => {
  if (!o || typeof o !== 'object') return undefined;
  const k = Object.keys(o).find(k => re.test(k) && !(exclude && exclude.test(k)));
  return k === undefined ? undefined : o[k];
};
const RET = /retention|retain|留存/i, USES = /use_?(cnt|count|times|num|pv)|pv|play|open|使用次数|times/i, USERS = /uv|user|people|人数/i, CUM = /cum|accum|total_?(uv|user)|累计/i, DATE = /^(date|day|dt|stat_?date|ds|time)$/i;
export function parseMinitool(raw) {
  const d = body(raw.detail)?.data ?? null, list = body(raw.daily)?.data;
  const arr = Array.isArray(list) ? list : (list && Object.values(list).find(Array.isArray)) || [];
  const uses = pick(d, USES, USERS) ?? pick(d, /total|cum|累计/i, /uv|user|人数|retention|留存/i);   // 累计使用次数
  const users = pick(d, USERS);
  const summary = { retentionD1: numOf(pick(d, RET)), totalUses: numOf(uses), users: numOf(users) };
  const wowUses = ratioOf(uses), wowUsers = ratioOf(users);
  if (wowUses != null) summary.totalUsesWoW = wowUses;
  if (wowUsers != null) summary.usersWoW = wowUsers;
  const daily = arr.map(x => ({ date: String(pick(x, DATE) ?? ''), retentionD1: numOf(pick(x, RET)), uses: numOf(pick(x, USES, CUM)), users: numOf(pick(x, USERS, CUM)), cumulativeUsers: numOf(pick(x, CUM)) }));
  return { summary, daily };
}

export function writeMinitool(t, raw, now = new Date().toISOString()) {
  const { summary, daily } = parseMinitool(raw);
  const out = { updatedAt: now, appId: t.appId || null, summary, daily, raw: { detail: body(raw.detail) ?? raw.detail?.body ?? null, daily: body(raw.daily) ?? raw.daily?.body ?? null } };
  fs.mkdirSync(path.dirname(t.out), { recursive: true });
  const tmp = `${t.out}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n');
  fs.renameSync(tmp, t.out);   // 整个文件一次换掉，读的一方不会读到半截
  return out;
}

// 采一遍所有配置的小工具；失败的不覆盖旧文件
export async function collectMinitools(config) {
  const res = [];
  if ((config.disabled || []).includes('xhs')) return res;
  for (const t of targets(config)) {
    try { const o = writeMinitool(t, await captureMinitool(t)); res.push({ name: t.name, out: t.out, summary: o.summary, days: o.daily.length }); }
    catch (e) { res.push({ name: t.name, error: e.message }); }
  }
  return res;
}
