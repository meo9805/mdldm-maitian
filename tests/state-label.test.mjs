import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// db.mjs 在 import 时就建库：先把 MAITIAN_DB 指到临时文件
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maitian-state-'));
process.env.MAITIAN_DB = path.join(dir, 'hub.db');
const { stateLabel, STATE_CN } = await import('../src/db.mjs');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('平台审核中、转码中的作品不显示成「已定时」', () => {
  assert.equal(stateLabel({ state: 'scheduled', detail: '审核中' }), '审核中');
  assert.equal(stateLabel({ state: 'scheduled', detail: '已发布，审核中' }), '审核中');
  assert.equal(stateLabel({ state: 'scheduled', detail: '转码中' }), '处理中');
  assert.equal(stateLabel({ state: 'scheduled', detail: '定时' }), '已定时');
  assert.equal(stateLabel({ state: 'scheduled', detail: '' }), '已定时');
  assert.equal(stateLabel({ state: 'scheduled' }), '已定时');
});

test('其余状态照旧', () => {
  for (const s of Object.keys(STATE_CN)) if (s !== 'scheduled') assert.equal(stateLabel({ state: s, detail: '审核中' }), STATE_CN[s]);
  assert.equal(stateLabel({ state: 'unknown_x' }), 'unknown_x');
});
