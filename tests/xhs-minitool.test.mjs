import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'maitian-minitool-'));
process.env.MAITIAN_CONFIG = path.join(dir, 'config.json');
process.env.MAITIAN_DB = path.join(dir, 'test.db');
writeFileSync(process.env.MAITIAN_CONFIG, JSON.stringify({ rootPath: dir }));
const M = await import('../src/xhs-minitool.mjs');
test.after(() => rmSync(dir, { recursive: true, force: true }));

const res = (data) => ({ status: 200, body: JSON.stringify({ code: 0, success: true, data }) });

test('现在 0 人使用：接口 data 为空，汇总全是 null、明细为空，原始返回照存', () => {
  const out = path.join(dir, '_数据', 'a.json');
  const o = M.writeMinitool({ appId: 'app1', out }, { detail: res(null), daily: res({ daily_stats: [] }) }, '2026-11-27T00:00:00.000Z');
  assert.deepEqual(o.summary, { retentionD1: null, totalUses: null, users: null });
  assert.deepEqual(o.daily, []);
  const f = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(f.updatedAt, '2026-11-27T00:00:00.000Z');
  assert.equal(f.appId, 'app1');
  assert.deepEqual(f.raw.daily, { code: 0, success: true, data: { daily_stats: [] } });
  assert.deepEqual(readdirSync(path.dirname(out)), ['a.json']);   // 临时文件换名后不残留
});

test('有数据时按字段名取：留存、累计使用次数、去重人数（带环比），每日明细区分当天和累计人数', () => {
  const detail = res({ next_day_retention_rate: { value: '12.5%', ratio: 0.1 }, total_use_cnt: { value: 340, ratio: -0.2 }, use_uv: { value: 120, ratio: 0.3 } });
  const daily = res({ daily_stats: [{ date: '2026-11-26', next_day_retention_rate: '10%', use_cnt: 40, use_uv: 15, cumulative_uv: 120 }] });
  const { summary, daily: d } = M.parseMinitool({ detail, daily });
  assert.deepEqual(summary, { retentionD1: 12.5, totalUses: 340, users: 120, totalUsesWoW: -0.2, usersWoW: 0.3 });
  assert.deepEqual(d, [{ date: '2026-11-26', retentionD1: 10, uses: 40, users: 15, cumulativeUsers: 120 }]);
});

test('注入脚本只认那两个接口，没配置就不跑', () => {
  assert.match(M.CAPTURE, /get_vibe_app_data_\(detail_metrics\|daily_stats\)/);
  assert.deepEqual(M.targets({}), []);
  assert.deepEqual(M.targets({ xhsMinitool: { name: '长夜', out: '/x.json' } }).map(t => t.name), ['长夜']);
});
