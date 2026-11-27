// 评论采集：在专用 Chrome 里打开各家创作者后台（或自己的作品页），只读评论。不回复、不点赞、不私信。
// 作品评论数没变的不重新打开（--force 全部重看）。小红书只读页面渲染出来的内容，不调它的接口。
import { db } from './db.mjs';
import { config } from './feishu.mjs';
import * as drv from './driver.mjs';
import { initComments, saveComments, saveCommentError, knownCounts, COMMENT_PLATFORMS } from './comments.mjs';
import { collectXhsVideos } from './account-xhs.mjs';

initComments(db);
const J = JSON.stringify;
const { withTab, evaluate, sleep } = drv;
// 北京时间「YYYY-MM-DD HH:MM」
export const bjMinute = (ms) => Number.isFinite(ms) ? new Date(ms + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : null;
const iso = (ms) => Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
const changed = (known, id, count, force) => force || !known.has(id) || known.get(id) !== count;

// ---------- B站：创作中心「评论管理」的全量列表（所有视频的评论都在这一个列表里，翻页读完） ----------
async function bilibili(known, { force }) {
  const data = await withTab('https://member.bilibili.com/platform/comment/article', (t) => evaluate(t, `(async()=>{
    const get=async u=>{const r=await fetch(u,{credentials:'include'});if(!r.ok)throw new Error('HTTP '+r.status);return r.json()};
    const nav=await get('https://api.bilibili.com/x/web-interface/nav');
    if(nav.code!==0||!nav.data||!nav.data.isLogin)return {error:'B站没有登录'};
    const out=[];let total=null;
    for(let pn=1;pn<=40;pn++){
      const x=await get('https://api.bilibili.com/x/v2/reply/up/fulllist?order=1&filter=-1&type=1&bvid=&pn='+pn+'&ps=50&charge_plus_filter=false');
      if(x.code!==0)return {error:'评论列表返回错误 '+x.code};
      const d=x.data||{};total=d.page&&d.page.total;const l=d.list||[];
      for(const c of l)out.push({rpid:String(c.rpid),bvid:c.bvid,title:c.title,mid:String(c.mid),uname:c.member&&c.member.uname,msg:c.content&&c.content.message,ctime:c.ctime,like:c.like,root:String(c.root||0),parent:String(c.parent||0),
        upReply:!!(c.up_action&&c.up_action.reply),pmsg:c.parent_info&&c.parent_info.content&&c.parent_info.content.message,pname:c.parent_info&&c.parent_info.member&&c.parent_info.member.uname,pmid:c.parent_info&&String(c.parent_info.mid)});
      if(!l.length||out.length>=total)break;
      await new Promise(r=>setTimeout(r,800));
    }
    return {mid:String(nav.data.mid),total,list:out};
  })()`), { wait: 5000 });
  if (!data || data.error) throw new Error(data?.error || '评论列表没有响应');
  if (!Array.isArray(data.list) || (data.total != null && data.list.length < data.total)) throw new Error(`评论没读全（${data.list?.length ?? 0}/${data.total}）`);
  const works = new Map(), comments = new Map();
  for (const c of data.list) {
    if (!/^BV\w{10}$/.test(c.bvid || '')) continue;
    if (!works.has(c.bvid)) works.set(c.bvid, { id: c.bvid, title: c.title || c.bvid, url: `https://www.bilibili.com/video/${c.bvid}/`, count: 0 });
    works.get(c.bvid).count++;
    const root = c.root !== '0' ? c.root : null;
    (comments.get(c.bvid) || comments.set(c.bvid, []).get(c.bvid)).push({
      id: c.rpid, workId: c.bvid, rootId: root, parentId: c.parent !== '0' ? c.parent : null, replyTo: c.pname || null,
      context: c.parent !== '0' ? (c.pmid === data.mid ? '我：' : '') + (c.pmsg || '') : null,
      author: c.uname || '', authorId: c.mid, mine: c.mid === data.mid, content: String(c.msg || '').replace(/^回复\s*@[^:：]+?\s*[:：]\s*/, ''), createdAt: iso(c.ctime * 1000),
      likes: Number.isSafeInteger(c.like) ? c.like : null, platformReplied: c.upReply, replyUrl: `https://www.bilibili.com/video/${c.bvid}/#reply${c.rpid}` });
  }
  // 列表本身一次读全，所以每次都整份存（没变也存，顺手更新点赞和「已回复」）
  return { works: [...works.values()], comments };
}

// ---------- 抖音：评论管理页用的作品列表和评论列表（在页面里请求，带页面自己的签名） ----------
async function douyin(known, { force }) {
  return withTab('https://creator.douyin.com/creator-micro/interactive/comment', async (t) => {
    const items = await evaluate(t, `(async()=>{const out=[];let cursor='';
      for(let i=0;i<50;i++){const r=await fetch('/aweme/v1/creator/item/list?cursor='+cursor+'&aid=2906',{credentials:'include'});
        if(!r.ok)return {error:'HTTP '+r.status};const x=await r.json();if(x.status_code!==0)return {error:x.status_code===8?'抖音没有登录':'作品列表返回错误 '+x.status_code};
        for(const it of x.item_info_list||[])out.push({id:it.item_id_plain,key:it.item_id,title:it.title,count:it.comment_count,time:it.create_time});
        if(!x.has_more)return {items:out};cursor=x.cursor;await new Promise(r=>setTimeout(r,600))}
      return {error:'作品超过 50 页'}})()`);
    if (!items || items.error) throw new Error(items?.error || '作品列表没有响应');
    const works = [], comments = new Map();
    for (const it of items.items) {
      if (!/^\d+$/.test(it.id || '')) throw new Error('抖音作品 ID 格式变了');
      works.push({ id: it.id, title: String(it.title || '').split('\n')[0].slice(0, 120), url: `https://www.douyin.com/video/${it.id}`, count: it.count ?? null });
      if (!(it.count > 0) || !changed(known, it.id, it.count, force)) continue;
      const r = await evaluate(t, `(async()=>{const key=${J(it.key)},Q='&aid=2906';const get=async u=>{const r=await fetch(u,{credentials:'include'});const x=await r.json();if(x.status_code!==0)throw new Error('评论列表返回错误 '+x.status_code);return x};
        const all=[];let cursor=0;
        for(let i=0;i<40;i++){const x=await get('/aweme/v1/creator/comment/list?cursor='+cursor+'&count=20&item_id='+encodeURIComponent(key)+'&sort=TIME'+Q);
          for(const c of x.comment_info_list||[])all.push({c,root:null});if(!x.has_more)break;cursor=x.cursor;await new Promise(r=>setTimeout(r,500))}
        for(const top of all.filter(a=>!a.root&&+a.c.reply_count>0)){let rc=0;
          for(let i=0;i<20;i++){const x=await get('/aweme/v1/creator/comment/reply/list?cursor='+rc+'&count=20&comment_id='+encodeURIComponent(top.c.comment_id)+'&item_id='+encodeURIComponent(key)+Q);
            for(const c of x.comment_info_list||[])all.push({c,root:top.c.comment_id});if(!x.has_more)break;rc=x.cursor;await new Promise(r=>setTimeout(r,400))}}
        return all.map(({c,root})=>({id:c.comment_id,root,text:c.text,time:+c.create_time,like:+c.digg_count,mine:!!c.is_author,name:c.user_info&&c.user_info.screen_name,uid:c.user_info&&c.user_info.user_id,to:c.reply_to_user_info&&c.reply_to_user_info.screen_name}))})()`);
      comments.set(it.id, r.map(c => ({ id: c.id, workId: it.id, rootId: c.root, replyTo: c.root && c.to ? c.to : null, author: c.name || '', authorId: c.uid, mine: c.mine,
        content: c.text || '', createdAt: iso(c.time * 1000), likes: Number.isSafeInteger(c.like) ? c.like : null, replyUrl: `https://www.douyin.com/video/${it.id}` })));
      await sleep(800);
    }
    return { works, comments };
  }, { wait: 8000 });
}

// ---------- 小红书：笔记管理页拿评论数；自己主页拿带令牌的笔记链接；打开笔记页读渲染出来的评论 ----------
// 评论 ID 前 8 位是十六进制的秒级时间戳（页面上只显示「1天前」「11-08」）
export const xhsIdTime = (id) => { const s = parseInt(String(id).slice(0, 8), 16) * 1000; return s > Date.UTC(2014, 0) && s < Date.now() + 864e5 ? new Date(s).toISOString() : null; };
const XHS_READ = `(()=>{const c=document.querySelector('.comments-container');if(!c)return {error:/404|无法浏览/.test(location.href+((document.body||{}).innerText||''))?'笔记打不开':null};
  const total=+(((c.querySelector('.total')||{}).innerText||'').match(/\\d+/)||[])[0];
  const one=(el,root)=>{const a=el.querySelector('.author .name'),content=el.querySelector('.content'),txt=((content&&content.innerText)||'').trim(),like=((el.querySelector('.like .count')||{}).innerText||'').trim();
    return {id:el.id.replace(/^comment-/,''),root,name:a?a.innerText.trim():'',uid:a&&a.getAttribute('data-user-id'),mine:!!el.querySelector('.author .xhs-tag-author'),text:txt||(content&&content.querySelector('img')?'[表情]':''),like:/^\\d+$/.test(like)?+like:0}};
  const rows=[];for(const pc of c.querySelectorAll('.parent-comment')){const top=pc.querySelector('.comment-item:not(.comment-item-sub)');if(!top)continue;const t=one(top,null);rows.push(t);for(const s of pc.querySelectorAll('.comment-item-sub'))rows.push(one(s,t.id))}
  return {total,rows,end:!!c.querySelector('.end-container')||/THE END/.test(c.innerText),more:[...c.querySelectorAll('.show-more')].filter(e=>/展开/.test(e.innerText)).length}})()`;
async function xhs(known, { force }) {
  const notes = await collectXhsVideos();   // 已发布笔记和评论数（读笔记管理页）
  const works = notes.map(n => ({ id: n.id, title: n.title, url: n.url, count: n.comments }));
  const want = works.filter(w => w.count > 0 && changed(known, w.id, w.count, force));
  const comments = new Map();
  if (!want.length) return { works, comments };
  const missing = [];
  await withTab('https://www.xiaohongshu.com/explore', async (t) => {
    // 主页上的笔记卡片带 xsec_token，直接用笔记 ID 打不开
    const me = await evaluate(t, `(()=>{const a=[...document.querySelectorAll('a[href*="/user/profile/"]')].map(a=>a.getAttribute('href')).find(h=>/^\\/user\\/profile\\/\\w{24}$/.test(h));return a||null})()`);
    if (!me) throw new Error('小红书网页版没有登录');
    if (!/\/user\/profile\/\w{24}$/.test(await evaluate(t, 'location.pathname'))) { await evaluate(t, `location.href=${J(me)}`); await sleep(7000); }
    const links = new Map();
    for (let i = 0, last = -1; i < 25 && want.some(w => !links.has(w.id)); i++) {
      const m = await evaluate(t, `(()=>{const o={};for(const s of document.querySelectorAll('section.note-item'))for(const a of s.querySelectorAll('a')){const h=a.getAttribute('href')||'';const m=h.match(/\\/user\\/profile\\/\\w+\\/(\\w{24})\\?.*xsec_token=/);if(m)o[m[1]]=h}return o})()`);
      for (const [k, v] of Object.entries(m || {})) links.set(k, v);
      if (links.size === last) { if (i > 3) break; } last = links.size;
      await evaluate(t, 'window.scrollTo(0, document.documentElement.scrollHeight)'); await sleep(1500);
    }
    for (const w of want) {
      const href = links.get(w.id);
      if (!href) { missing.push(w.title || w.id); continue; }
      await evaluate(t, `location.href=${J(href)}`); await sleep(6000);
      let s = null;
      for (let i = 0; i < 40; i++) {
        s = await evaluate(t, XHS_READ).catch(() => null);
        if (s?.error) break;
        if (!s) { await sleep(1000); continue; }
        if (s.more) { await evaluate(t, `(()=>{for(const e of document.querySelectorAll('.comments-container .show-more'))if(/展开/.test(e.innerText)){e.click();return 1}return 0})()`); await sleep(1500); continue; }
        if (s.end || s.rows.length >= s.total) break;
        await evaluate(t, `(()=>{const sc=document.querySelector('.note-scroller')||document.scrollingElement;sc.scrollTop=sc.scrollHeight})()`); await sleep(1500);
      }
      if (!s || s.error) { missing.push(`${w.title || w.id}（${s?.error || '评论区没加载'}）`); continue; }
      const url = 'https://www.xiaohongshu.com' + href.replace(/^\/user\/profile\/\w+\//, '/explore/');
      comments.set(w.id, s.rows.map(r => {
        const m = r.text.match(/^回复\s*(.+?)\s*[:：]\s*/);
        return { id: r.id, workId: w.id, rootId: r.root, replyTo: r.root && m ? m[1] : null, author: r.name, authorId: r.uid, mine: r.mine,
          content: m && r.root ? r.text.slice(m[0].length) : r.text, createdAt: xhsIdTime(r.id), likes: r.like, replyUrl: url };
      }));
      // 没读全（比「共 N 条评论」少）：先存读到的，评论数记空，下次再看
      if (s.rows.length < s.total) w.count = null;
      await sleep(2000);
    }
  }, { wait: 7000 });
  if (missing.length && !comments.size) throw new Error('小红书笔记没打开：' + missing.slice(0, 3).join('、'));
  return { works, comments, missing };
}

// ---------- 视频号：助手「互动管理 → 评论」，逐个点有评论的视频，读评论组件里的数据 ----------
const CH_ROOT = `document.querySelector('wujie-app')&&document.querySelector('wujie-app').shadowRoot`;
async function channels(known, { force }) {
  return withTab('https://channels.weixin.qq.com/platform', async (t) => {
    const nick = await evaluate(t, `(()=>{const m=(document.body.innerText||'').match(/\\n([^\\n]+)\\n(?:申请认证\\n)?视频号ID/);return m?m[1].trim():''})()`);
    if (!nick) throw new Error('视频号没有登录（助手首页没读到账号名）');
    await evaluate(t, `location.href='https://channels.weixin.qq.com/platform/interaction/comment'`); await sleep(12000);
    // 视频列表是滚动加载的：滚到「共 N 个」都出来
    let feeds = null;
    for (let i = 0, last = -1, still = 0; i < 30; i++) {
      feeds = await evaluate(t, `(()=>{const R=${CH_ROOT};if(!R)return null;const total=+(((R.textContent||'').match(/共(\\d+)个/)||[])[1]);
        return {total,list:[...R.querySelectorAll('.comment-feed-wrap')].map(f=>{const ls=f.innerText.split('\\n').map(s=>s.trim()).filter(Boolean);const ti=ls.findIndex(s=>/^\\d{4}\\/\\d{2}\\/\\d{2} \\d{2}:\\d{2}$/.test(s));
          return {title:((f.querySelector('.feed-title')||{}).innerText||ls[0]||'').trim(),time:ti>=0?ls[ti]:'',count:/^\\d+$/.test(ls[ls.length-1]||'')?+ls[ls.length-1]:null}})}})()`);
      if (!feeds) { await sleep(1500); continue; }
      if (feeds.total && feeds.list.length >= feeds.total) break;
      still = feeds.list.length === last ? still + 1 : 0; last = feeds.list.length;
      if (still >= 3) break;
      await evaluate(t, `(()=>{const R=${CH_ROOT};const s=R.querySelector('.feeds-container');if(s)s.scrollTop=s.scrollHeight})()`); await sleep(1500);
    }
    if (!feeds || !feeds.list.length) throw new Error('视频号评论页没读到视频列表');
    const works = [], comments = new Map();
    feeds.list.forEach((f, i) => {
      const m = f.time.match(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})$/);
      const id = m ? m.slice(1).join('') : '';
      if (!id || works.some(w => w.id === id)) return;
      works.push({ id, title: f.title.slice(0, 120), url: null, count: f.count, publishedAt: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`, index: i });
    });
    let prevIds = new Set();
    for (const w of works) {
      if (!(w.count > 0) || !changed(known, w.id, w.count, force)) continue;
      await evaluate(t, `(()=>{const R=${CH_ROOT};const f=R.querySelectorAll('.comment-feed-wrap')[${w.index}];(f.querySelector('.feed-title')||f).click();return 1})()`);
      let rows = null;
      for (let i = 0, last = -1, still = 0; i < 30; i++) {
        await sleep(1500);
        const r = await evaluate(t, `(()=>{const R=${CH_ROOT};const act=R.querySelectorAll('.comment-feed-wrap')[${w.index}];if(!act||/inactive/.test(act.className))return {wait:1};
          for(const e of R.querySelectorAll('.comment-reply-list *'))if(e.childNodes.length===1&&/^(展开|查看)(更多)?\\d*条?回复/.test(e.textContent.trim())){e.click();return {wait:1}}
          const out=[];for(const el of R.querySelectorAll('.comment-item')){const v=el.__vue__;const d=v&&v.$props&&v.$props.dataSource;if(!d||!d.commentId)continue;
            const pick=(x,root)=>({id:String(x.commentId),root,name:x.commentNickname||'',text:x.commentContent||'',time:+x.commentCreatetime,like:+x.commentLikeCount||0,to:x.replyNickname||x.replyCommentNickname||'',toId:x.replyCommentId?String(x.replyCommentId):''});
            if(v.$props.isThirdReply||el.closest('.comment-reply-list'))continue;
            out.push(pick(d,null));for(const s of d.levelTwoComment||[])out.push(pick(s,String(d.commentId)))}
          const sl=[...R.querySelectorAll('.scroll-list')].find(s=>s.querySelector('.comment-item'));if(sl)sl.scrollTop=sl.scrollHeight;
          return {rows:out,empty:/暂无评论/.test(R.textContent)&&!out.length}})()`);
        if (r?.wait) continue;
        if (r?.empty) { rows = []; break; }
        if (!r?.rows || (r.rows.length && r.rows.every(x => prevIds.has(x.id)))) continue;   // 还是上一个视频的评论
        rows = r.rows;
        if (rows.length >= w.count) break;
        still = rows.length === last ? still + 1 : 0; last = rows.length;
        if (still >= 3) break;
      }
      if (!rows) continue;
      prevIds = new Set(rows.map(r => r.id));
      const seen = new Set();
      comments.set(w.id, rows.filter(r => !seen.has(r.id) && seen.add(r.id)).map(r => ({ id: r.id, workId: w.id, rootId: r.root, parentId: r.toId || null, replyTo: r.root && r.to ? r.to : null,
        author: r.name, mine: r.name === nick, content: r.text, createdAt: iso(r.time * 1000), likes: Number.isSafeInteger(r.like) ? r.like : null,
        replyUrl: 'https://channels.weixin.qq.com/platform/interaction/comment' })));
      await sleep(1000);
    }
    return { works: works.map(({ index, ...w }) => w), comments };
  }, { wait: 9000 });
}

export const commentCollectors = { bilibili, douyin, xhs, channels };

// 采一遍；only 指定平台，force 不管评论数变没变都重看
export async function collectComments({ only = null, force = false } = {}) {
  const ids = COMMENT_PLATFORMS.filter(p => !(config.disabled || []).includes(p) && (!only || only.includes(p)));
  if (!ids.length) return [];
  await drv.ensure();
  const out = [];
  for (const p of ids) {
    try {
      const r = await commentCollectors[p](knownCounts(db, p), { force });
      const n = saveComments(db, p, r);
      out.push({ platform: p, works: r.works.length, opened: r.comments.size, saved: n, missing: r.missing || [] });
    } catch (e) {
      saveCommentError(db, p, e.message);
      out.push({ platform: p, error: e.message });
    }
    await sleep(2000);
  }
  return out;
}
