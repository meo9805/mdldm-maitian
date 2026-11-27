// 给还没回复的评论起草回复：只存成草稿给人看、改、复制，麦田不往平台发任何东西。
// 默认用本机的 claude 命令行（不读用户设置和钩子、不给工具）；config.comments.draftCommand 可换成别的命令（从标准输入读提示、标准输出给一句回复）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { db } from './db.mjs';
import { config } from './feishu.mjs';
import { initComments, commentsToDraft, saveDraft, draftPrompt, draftProblems, cleanDraft, DRAFT_SYSTEM } from './comments.mjs';

initComments(db);
const claudeBin = () => {
  const c = config.comments?.claudeBin;
  if (c) return c;
  return [path.join(os.homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'].find(f => fs.existsSync(f)) || 'claude';
};
export function draftArgv() {
  const cmd = config.comments?.draftCommand;
  if (Array.isArray(cmd) && cmd.length) return cmd;
  return [claudeBin(), '-p', '--model', config.comments?.draftModel || 'sonnet', '--setting-sources', 'project', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', DRAFT_SYSTEM];
}
function run(argv, input, timeout = 90000) {
  return new Promise((resolve, reject) => {
    const ch = spawn(argv[0], argv.slice(1), { cwd: os.tmpdir(), env: { ...process.env, NO_COLOR: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { ch.kill('SIGTERM'); reject(new Error('起草超时')); }, timeout);
    ch.stdout.on('data', d => out += d); ch.stderr.on('data', d => err += d);
    ch.on('error', e => { clearTimeout(timer); reject(e); });
    ch.on('close', code => { clearTimeout(timer); code === 0 ? resolve(out.trim()) : reject(new Error((err || out).trim().split('\n').pop() || `退出码 ${code}`)); });
    ch.stdin.end(input);
  });
}
// 起草一条：有问题（提到模型厂商、网址、联系方式）就带着提醒重写一次，还不行就清洗后存，清洗后空了记失败
export async function draftOne(c, { exec = run } = {}) {
  const parent = c.parent_id ? db.prepare('SELECT author, content, mine FROM comments WHERE platform=? AND id=?').get(c.platform, c.parent_id) : null;
  const prompt = draftPrompt(c, parent || (c.context ? { content: c.context.replace(/^我：/, ''), mine: /^我：/.test(c.context), author: c.reply_to || '对方' } : null));
  let text = await exec(draftArgv(), prompt);
  const echo = (t) => c.content && c.content.length >= 4 && String(t).replace(/\s/g, '').includes(String(c.content).replace(/\s/g, '').slice(0, 12)) ? ['照抄了评论原文'] : [];
  let bad = [...draftProblems(text, c.platform), ...echo(text)];
  if (bad.length) { text = await exec(draftArgv(), `${prompt}\n\n上一版的问题：${bad.join('、')}。重写，避开这些。`); bad = [...draftProblems(text, c.platform), ...echo(text)]; }
  const clean = cleanDraft(text, c.platform);
  if (!clean || draftProblems(clean, c.platform).length || echo(clean).length) throw new Error('草稿不合要求：' + (bad.join('、') || '空'));
  return clean;
}
export async function draftComments({ ids = null, limit = 20, days = 30, exec } = {}) {
  const list = commentsToDraft(db, { ids, limit, days });
  const out = [];
  for (const c of list) {
    try { const d = await draftOne(c, { exec }); saveDraft(db, c.platform, c.id, d); out.push({ id: `${c.platform}:${c.id}`, draft: d }); }
    catch (e) { saveDraft(db, c.platform, c.id, c.draft || '', e.message); out.push({ id: `${c.platform}:${c.id}`, error: e.message }); }
  }
  return out;
}
