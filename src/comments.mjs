// 评论收件箱：只读采各平台创作者后台的评论，存进新表，给网页「评论」页看。
// 不发回复、不私信、不点赞：回复一律由人在平台上自己点。这里只存数据和起草的草稿。
// 表：comments（每条评论，含楼中楼和我自己的回复）、comment_works（每个作品上次看到的评论数，没变就不重新打开）、comment_sync（每家上次采集结果）
export const COMMENT_PLATFORMS = ['bilibili', 'douyin', 'xhs', 'channels'];
const DOMESTIC = new Set(COMMENT_PLATFORMS);

export function initComments(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS comments (
    platform TEXT NOT NULL, id TEXT NOT NULL, work_id TEXT NOT NULL,
    parent_id TEXT, root_id TEXT, reply_to TEXT, context TEXT,
    author TEXT, author_id TEXT, mine INTEGER NOT NULL DEFAULT 0,
    content TEXT, created_at TEXT, likes INTEGER, replied INTEGER NOT NULL DEFAULT 0,
    reply_url TEXT, draft TEXT, draft_at TEXT, draft_error TEXT,
    first_seen TEXT, collected_at TEXT, active INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(platform, id));
  CREATE INDEX IF NOT EXISTS comments_time ON comments(created_at DESC);
  CREATE TABLE IF NOT EXISTS comment_works (
    platform TEXT NOT NULL, work_id TEXT NOT NULL, title TEXT, url TEXT, published_at TEXT,
    count INTEGER, seen INTEGER, episode_id TEXT, scanned_at TEXT,
    PRIMARY KEY(platform, work_id));
  CREATE TABLE IF NOT EXISTS comment_sync (platform TEXT PRIMARY KEY, synced_at TEXT, works INTEGER, comments INTEGER, error TEXT);`);
}

const str = (v) => v == null ? '' : String(v);
// 楼中楼里「回复 某人」指向同一楼里那个人最近一条更早的评论；找不到就挂到楼主
export function resolveParents(rows) {
  const byId = new Map(rows.map(r => [r.id, r]));
  for (const r of rows) {
    if (r.parentId && byId.has(r.parentId)) continue;
    if (!r.rootId) { r.parentId = null; continue; }
    if (r.replyTo) {
      const t = Date.parse(r.createdAt || '') || Infinity;
      const hit = rows.filter(x => x !== r && x.rootId === r.rootId && x.author === r.replyTo && (Date.parse(x.createdAt || '') || 0) <= t)
        .sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0))[0];
      if (hit) { r.parentId = hit.id; continue; }
    }
    r.parentId = r.rootId;
  }
  return rows;
}
// 别人的一条评论算「已回复」：平台自己标了，或者我有一条回复直接挂在它下面
export function markReplied(rows) {
  const answered = new Set(rows.filter(r => r.mine && r.parentId).map(r => r.parentId));
  for (const r of rows) r.replied = !r.mine && (r.platformReplied === true || answered.has(r.id));
  return rows;
}

function validRow(r) {
  if (!r || typeof r.id !== 'string' || !r.id || typeof r.workId !== 'string' || !r.workId) return false;
  if (r.createdAt != null && !Number.isFinite(Date.parse(r.createdAt))) return false;
  if (r.likes != null && (!Number.isSafeInteger(r.likes) || r.likes < 0)) return false;
  return true;
}

// 作品对上发布任务：B站 BV、抖音作品 ID、小红书笔记 ID 看任务链接；视频号没有链接，看发布时间（到分钟）
export function matchEpisode(db, platform, work) {
  const tasks = db.prepare("SELECT episode_id, url, published_at FROM tasks WHERE platform=? AND state='published'").all(platform);
  if (platform === 'channels') {
    const m = str(work.publishedAt).replace('T', ' ').slice(0, 16);
    return (m && tasks.find(t => str(t.published_at).slice(0, 16) === m) || {}).episode_id || null;
  }
  return (tasks.find(t => str(t.url).includes(work.id)) || {}).episode_id || null;
}

// 存一家平台的一次采集：works 是这次在列表里看到的全部作品；comments 只含这次重新打开过的作品（Map 作品 ID → 评论数组）
export function saveComments(db, platform, { works = [], comments = new Map() }, now = new Date().toISOString()) {
  if (!COMMENT_PLATFORMS.includes(platform)) throw new Error('不支持的平台：' + platform);
  for (const [workId, rows] of comments) {
    if (!Array.isArray(rows)) throw new Error('评论列表格式不对');
    const ids = new Set();
    for (const r of rows) {
      if (!validRow(r) || r.workId !== workId || ids.has(r.id)) throw new Error(`评论数据无效或重复：${platform} ${workId}`);
      ids.add(r.id);
    }
    resolveParents(rows); markReplied(rows);
  }
  const upWork = db.prepare(`INSERT INTO comment_works (platform, work_id, title, url, published_at, count, seen, episode_id, scanned_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(platform, work_id) DO UPDATE SET title=excluded.title, url=COALESCE(excluded.url, comment_works.url), published_at=COALESCE(excluded.published_at, comment_works.published_at),
    count=excluded.count, seen=COALESCE(excluded.seen, comment_works.seen), episode_id=COALESCE(excluded.episode_id, comment_works.episode_id), scanned_at=COALESCE(excluded.scanned_at, comment_works.scanned_at)`);
  const upRow = db.prepare(`INSERT INTO comments (platform, id, work_id, parent_id, root_id, reply_to, context, author, author_id, mine, content, created_at, likes, replied, reply_url, first_seen, collected_at, active)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
    ON CONFLICT(platform, id) DO UPDATE SET work_id=excluded.work_id, parent_id=excluded.parent_id, root_id=excluded.root_id, reply_to=excluded.reply_to, context=excluded.context, author=excluded.author,
    author_id=excluded.author_id, mine=excluded.mine, content=excluded.content, created_at=COALESCE(excluded.created_at, comments.created_at), likes=excluded.likes,
    replied=excluded.replied, reply_url=excluded.reply_url, collected_at=excluded.collected_at, active=1`);
  let saved = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const w of works) {
      const rows = comments.get(w.id);
      upWork.run(platform, w.id, str(w.title), w.url || null, w.publishedAt || null, w.count ?? null, rows ? rows.length : null, matchEpisode(db, platform, w), rows ? now : null);
    }
    for (const [workId, rows] of comments) {
      // 这次重新看过的作品：没再出现的评论（被删、被折叠）标成不在了，草稿留着
      db.prepare('UPDATE comments SET active=0 WHERE platform=? AND work_id=?').run(platform, workId);
      for (const r of rows) {
        upRow.run(platform, r.id, workId, r.parentId || null, r.rootId || null, r.replyTo || null, r.context ? str(r.context).slice(0, 500) : null, str(r.author), r.authorId ? String(r.authorId) : null, r.mine ? 1 : 0,
          str(r.content), r.createdAt || null, r.likes ?? null, r.replied ? 1 : 0, r.replyUrl || null, now, now);
        saved++;
      }
    }
    db.prepare("INSERT INTO comment_sync VALUES (?,?,?,?, '') ON CONFLICT(platform) DO UPDATE SET synced_at=excluded.synced_at, works=excluded.works, comments=excluded.comments, error=''")
      .run(platform, now, works.length, db.prepare('SELECT COUNT(*) n FROM comments WHERE platform=? AND active=1').get(platform).n);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return saved;
}
export function saveCommentError(db, platform, message, now = new Date().toISOString()) {
  db.prepare('INSERT INTO comment_sync (platform, synced_at, works, comments, error) VALUES (?,NULL,NULL,NULL,?) ON CONFLICT(platform) DO UPDATE SET error=excluded.error').run(platform, String(message).slice(0, 300));
  return now;
}
// 上次看到的评论数：一样的作品这次不用再打开
export const knownCounts = (db, platform) => new Map(db.prepare('SELECT work_id, count, seen FROM comment_works WHERE platform=? AND scanned_at IS NOT NULL').all(platform).map(r => [r.work_id, r.count]));

// 网页用：所有在的评论（含我的回复，页面里挂在被回复的那条下面），按时间倒序
export function commentsView(db) {
  const rows = db.prepare(`SELECT c.platform, c.id, c.work_id AS workId, c.parent_id AS parentId, c.root_id AS rootId, c.reply_to AS replyTo, c.context, c.author, c.mine, c.content,
      c.created_at AS createdAt, c.likes, c.replied, c.reply_url AS replyUrl, c.draft, c.draft_at AS draftAt, c.draft_error AS draftError, c.first_seen AS firstSeen,
      w.title AS workTitle, w.url AS workUrl, w.episode_id AS episodeId, e.name AS episodeName
    FROM comments c LEFT JOIN comment_works w ON w.platform=c.platform AND w.work_id=c.work_id LEFT JOIN episodes e ON e.id=w.episode_id
    WHERE c.active=1 ORDER BY COALESCE(c.created_at, c.first_seen) DESC, c.id`).all();
  const works = db.prepare(`SELECT w.platform, w.work_id AS id, w.title, w.url, w.count, w.seen, w.episode_id AS episodeId, e.name AS episodeName, w.published_at AS publishedAt
    FROM comment_works w LEFT JOIN episodes e ON e.id=w.episode_id WHERE w.count > 0 OR w.seen > 0 ORDER BY COALESCE(w.published_at, '') DESC`).all();
  const sync = db.prepare('SELECT platform, synced_at AS syncedAt, works, comments, error FROM comment_sync').all();
  return { comments: rows.map(r => ({ ...r, mine: !!r.mine, replied: !!r.replied })), works, sync };
}

// ---- 起草回复 ----
// 国内平台的草稿里不能出现模型、厂商名和网址（平台会判广告或导流，也不该暴露工具）
const VENDOR = /(Claude|Anthropic|ChatGPT|GPT[-\s]?\d*o?|OpenAI|Gemini|Google|谷歌|DeepSeek|深度求索|通义千问|通义|千问|Qwen|豆包|文心一言|文心|Kimi|月之暗面|智谱|GLM|ChatGLM|Llama|Meta\s?AI|Mistral|Copilot|Midjourney|Sora|Grok|讯飞星火|星火大模型|混元|元宝|百川|MiniMax|海螺|阶跃星辰|零一万物|大模型|语言模型)/gi;
const URL_RE = /(https?:\/\/\S+|www\.\S+|\b[\w-]+\.(?:com|cn|net|org|io|ai|app|dev|xyz|top|me|cc|co|tv)(?:\/\S*)?)/gi;
const CONTACT = /(微信号?|vx|VX|wx|WX|QQ群?|扣扣|手机号|电话)\s*[:：]?\s*[\w-]{5,}/g;
export function draftProblems(text, platform) {
  const t = str(text), out = [];
  if (!t.trim()) out.push('空');
  if (DOMESTIC.has(platform)) {
    if (t.match(VENDOR)) out.push('提到了模型或厂商');
    if (t.match(URL_RE)) out.push('有网址');
    if (t.match(CONTACT)) out.push('有站外联系方式');
  }
  return out;
}
export function cleanDraft(text, platform) {
  let t = str(text).replace(/^["“「『]+|["”」』]+$/g, '').replace(/\s*\n+\s*/g, ' ').trim();
  if (DOMESTIC.has(platform)) t = t.replace(URL_RE, '').replace(CONTACT, '').replace(VENDOR, '').replace(/\s{2,}/g, ' ').replace(/^[，,。、\s]+/, '').trim();
  return t.slice(0, 200);
}
// 要起草的：别人的、还没回复、还没有草稿（或上次失败）的评论
export const commentsToDraft = (db, { ids = null, limit = 20, days = 30 } = {}) => {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const rows = db.prepare(`SELECT c.*, w.title AS work_title FROM comments c LEFT JOIN comment_works w ON w.platform=c.platform AND w.work_id=c.work_id
    WHERE c.active=1 AND c.mine=0 AND c.replied=0 ${ids ? '' : "AND (c.draft IS NULL OR c.draft='') AND COALESCE(c.created_at, c.first_seen) >= ?"} ORDER BY COALESCE(c.created_at, c.first_seen) DESC`).all(...(ids ? [] : [since]));
  return (ids ? rows.filter(r => ids.includes(`${r.platform}:${r.id}`)) : rows).slice(0, limit);
};
export function saveDraft(db, platform, id, draft, error = '') {
  db.prepare('UPDATE comments SET draft=?, draft_at=?, draft_error=? WHERE platform=? AND id=?').run(draft || null, new Date().toISOString(), error || null, platform, id);
}
export function draftPrompt(c, parent) {
  const name = { bilibili: 'B站', douyin: '抖音', xhs: '小红书', channels: '视频号' }[c.platform] || c.platform;
  return [`平台：${name}`, `我的作品：${str(c.work_title).slice(0, 120)}`,
    parent ? `这条评论是在回复：「${str(parent.content).slice(0, 200)}」（${parent.mine ? '我' : parent.author}）` : '',
    `评论人：${str(c.author).slice(0, 30)}`, `评论内容：「${str(c.content).slice(0, 400)}」`, '', '写一条我（作者）给这位评论人的回复，只输出回复本身。'].filter(x => x !== '').join('\n');
}
export const DRAFT_SYSTEM = `你是自媒体账号「Meo」的作者本人，在回复自己作品下的评论。账号做知识科普短视频、AI 动画教程和独立游戏《长夜》的开发分享。
要求：
- 只输出回复正文一句话，不加引号、不加解释、不加「回复：」，10 到 40 个字，口语、真诚、有一点温度，像真人随手回的。
- 不要复述或照抄对方的评论原文，直接接话。
- 接住对方说的具体内容；对方提问就简短回答。不知道的事实（价格、数字、制作细节、更新时间）不要编，答不准就说「下期细讲」或请对方私信细聊。
- 对方明显感兴趣想要资料、教程或试玩时，可以说「私信我发你」；绝不写网址、微信号、QQ、手机号等站外联系方式。
- 不提任何 AI 模型、AI 公司或工具厂商的名字，不说自己是 AI。
- 对方是玩梗、表情、@朋友时，轻松接一句就行；遇到攻击或引战，礼貌克制，不争辩。`;
