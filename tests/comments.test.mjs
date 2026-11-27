import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 先指好临时配置和库，再 import 任何 src（feishu.mjs 一 import 就读配置）
const dir = mkdtempSync(path.join(os.tmpdir(), 'maitian-comments-'));
process.env.MAITIAN_CONFIG = path.join(dir, 'config.json');
process.env.MAITIAN_DB = path.join(dir, 'test.db');
const fakeDraft = path.join(dir, 'draft.mjs');
writeFileSync(fakeDraft, `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(/重写/.test(s)?'谢谢你喜欢，下期继续聊':'这是用 Claude 写的 https://example.com'))`);
writeFileSync(process.env.MAITIAN_CONFIG, JSON.stringify({ rootPath: dir, web: { port: 0, key: 'test-comments-key' }, comments: { draftCommand: [process.execPath, fakeDraft] } }));
const { db } = await import('../src/db.mjs');
const C = await import('../src/comments.mjs');
C.initComments(db);
test.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const row = (o) => ({ workId: 'BV1xxxxxxxxx', author: '路人', content: '好看', createdAt: '2026-11-20T10:00:00.000Z', likes: 0, ...o });

test('存评论：我的回复让被回复的那条变成已回复，平台标记也算', () => {
  db.prepare("INSERT INTO episodes (id, episode, name, dir, created_at) VALUES ('002-遗忘曲线', 2, '002 遗忘曲线｜标题', ?, '2026-10-24')").run(dir);
  db.prepare("INSERT INTO tasks (episode_id, platform, state, url, published_at) VALUES ('002-遗忘曲线', 'bilibili', 'published', 'https://www.bilibili.com/video/BV1xxxxxxxxx', '2026-10-24 20:56:55')").run();
  db.prepare("INSERT INTO tasks (episode_id, platform, state, url, published_at) VALUES ('002-遗忘曲线', 'channels', 'published', '', '2026-10-24 20:57:00')").run();
  const rows = [
    row({ id: '1', author: '甲' }),
    row({ id: '2', author: '乙', createdAt: '2026-11-21T10:00:00.000Z' }),
    row({ id: '3', author: '我', mine: true, rootId: '1', createdAt: '2026-11-22T10:00:00.000Z' }),
    row({ id: '4', author: '丙', platformReplied: true }),
  ];
  const n = C.saveComments(db, 'bilibili', { works: [{ id: 'BV1xxxxxxxxx', title: '遗忘曲线', url: 'https://www.bilibili.com/video/BV1xxxxxxxxx/', count: 4 }], comments: new Map([['BV1xxxxxxxxx', rows]]) });
  assert.equal(n, 4);
  const v = C.commentsView(db);
  const by = Object.fromEntries(v.comments.map(c => [c.id, c]));
  assert.equal(by['1'].replied, true);
  assert.equal(by['2'].replied, false);
  assert.equal(by['3'].mine, true);
  assert.equal(by['3'].parentId, '1');
  assert.equal(by['4'].replied, true);
  assert.equal(by['1'].episodeId, '002-遗忘曲线');
  assert.equal(v.sync.find(s => s.platform === 'bilibili').comments, 4);
  assert.equal(C.knownCounts(db, 'bilibili').get('BV1xxxxxxxxx'), 4);
});

test('重看一个作品：没再出现的评论标成不在了，草稿保留；没重看的作品不动', () => {
  C.saveDraft(db, 'bilibili', '2', '草稿一');
  C.saveComments(db, 'bilibili', { works: [{ id: 'BV1xxxxxxxxx', title: '遗忘曲线', count: 2 }], comments: new Map([['BV1xxxxxxxxx', [row({ id: '1', author: '甲' }), row({ id: '4', author: '丙' })]]]) });
  const ids = C.commentsView(db).comments.map(c => c.id).sort();
  assert.deepEqual(ids, ['1', '4']);
  assert.equal(db.prepare("SELECT draft FROM comments WHERE platform='bilibili' AND id='2'").get().draft, '草稿一');
  // 只更新作品列表（评论数没变、没重开）：评论原样
  C.saveComments(db, 'bilibili', { works: [{ id: 'BV1xxxxxxxxx', title: '遗忘曲线', count: 2 }], comments: new Map() });
  assert.equal(C.commentsView(db).comments.length, 2);
});

test('视频号没有链接，按发布时间到分钟对上发布任务；坏数据整批不存', () => {
  C.saveComments(db, 'channels', { works: [{ id: '202610242057', title: '你不是忘不掉 TA', count: 1, publishedAt: '2026-10-24 20:57' }],
    comments: new Map([['202610242057', [{ id: '9', workId: '202610242057', author: '幸运', content: '是今天', createdAt: '2026-10-24T15:09:47.000Z' }]]]) });
  assert.equal(C.commentsView(db).comments.find(c => c.id === '9').episodeId, '002-遗忘曲线');
  assert.throws(() => C.saveComments(db, 'channels', { works: [], comments: new Map([['x', [{ id: '', workId: 'x' }]]]) }), /无效/);
  assert.throws(() => C.saveComments(db, 'youtube', { works: [] }), /不支持/);
});

test('楼中楼「回复 某人」挂到那个人最近一条更早的评论上', () => {
  const rows = C.resolveParents([
    { id: 'a', rootId: null, author: '甲', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'b', rootId: 'a', author: '乙', createdAt: '2026-01-02T00:00:00Z' },
    { id: 'c', rootId: 'a', author: '我', mine: true, replyTo: '乙', createdAt: '2026-01-03T00:00:00Z' },
    { id: 'd', rootId: 'a', author: '丙', replyTo: '不在楼里', createdAt: '2026-01-04T00:00:00Z' },
  ]);
  assert.deepEqual(rows.map(r => r.parentId), [null, 'a', 'b', 'a']);
  C.markReplied(rows);
  assert.deepEqual(rows.map(r => r.replied), [false, true, false, false]);
});

test('国内平台草稿去掉模型厂商名、网址和站外联系方式', () => {
  assert.deepEqual(C.draftProblems('用 ChatGPT 做的，看 www.abc.com', 'douyin'), ['提到了模型或厂商', '有网址']);
  assert.deepEqual(C.draftProblems('加微信 abc12345 聊', 'xhs'), ['有站外联系方式']);
  assert.deepEqual(C.draftProblems('谢谢喜欢，私信我发你', 'bilibili'), []);
  assert.equal(C.cleanDraft('「这是 Gemini 画的 https://a.cn/x」', 'channels'), '这是 画的');
  assert.equal(C.cleanDraft('Claude helped', 'youtube'), 'Claude helped');
});

test('小红书评论 ID 前 8 位是时间', async () => {
  const { xhsIdTime } = await import('../src/comments-collect.mjs');
  assert.equal(xhsIdTime('6b06eb46000000002d00eb93'), '2026-11-25T14:05:58.000Z');
  assert.equal(xhsIdTime('zzzz'), null);
});

test('起草：第一版提到厂商和网址就带着问题重写一次', async () => {
  const { draftComments } = await import('../src/comments-draft.mjs');
  const out = await draftComments({ ids: ['bilibili:1'] });
  assert.deepEqual(out, [{ id: 'bilibili:1', draft: '谢谢你喜欢，下期继续聊' }]);
  const calls = [];
  const bad = await draftComments({ ids: ['bilibili:4'], exec: async (argv, input) => { calls.push(input); return 'https://example.com'; } });
  assert.equal(calls.length, 2);
  assert.match(calls[1], /有网址/);
  assert.match(bad[0].error, /不合要求/);
  assert.match(db.prepare("SELECT draft_error FROM comments WHERE platform='bilibili' AND id='4'").get().draft_error, /网址/);
});

test('评论接口：要口令、只读、不接受别的网站发起的操作', async (t) => {
  const { startWeb } = await import('../src/web.mjs');
  const srv = startWeb();
  t.after(() => srv.close());
  await once(srv, 'listening');
  const base = `http://127.0.0.1:${srv.address().port}`, headers = { cookie: 'mt_key=test-comments-key' };
  assert.equal((await fetch(base + '/api/comments')).status, 401);
  const v = await fetch(base + '/api/comments', { headers }).then(r => r.json());
  assert.ok(v.comments.some(c => c.id === '1'));
  const post = (p, data, extra = {}) => fetch(base + p, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', ...extra }, body: JSON.stringify(data) });
  assert.equal((await post('/api/comments/save', { id: 'bilibili:1', draft: 'x' }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await post('/api/comments/save', { id: 'bilibili:nope', draft: 'x' })).status, 404);
  const saved = await post('/api/comments/save', { id: 'bilibili:1', draft: '看 www.abc.com' }).then(r => r.json());
  assert.deepEqual(saved.problems, ['有网址']);
  const d = await post('/api/comments/draft', { id: 'channels:9' }).then(r => r.json());
  assert.equal(d.draft, '谢谢你喜欢，下期继续聊');
  assert.equal((await fetch(base + '/api/comments/draft', { headers })).status, 405);
});
