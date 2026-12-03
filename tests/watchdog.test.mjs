import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, FAILS_TO_RESTART } from '../src/watchdog.mjs';

test('看门狗：守护进程没在跑就不管', () => {
  assert.deepEqual(decide({ running: false, responded: false, fails: 5, busyChild: false }), { action: 'idle', fails: 0 });
});
test('看门狗：有响应就清零', () => {
  assert.deepEqual(decide({ running: true, responded: true, fails: 1, busyChild: false }), { action: 'ok', fails: 0 });
});
test('看门狗：第一次没响应只记数', () => {
  assert.equal(FAILS_TO_RESTART, 2);
  assert.deepEqual(decide({ running: true, responded: false, fails: 0, busyChild: false }), { action: 'wait', fails: 1 });
});
test('看门狗：连续没响应才重启，hub run 在跑时不重启', () => {
  assert.deepEqual(decide({ running: true, responded: false, fails: 1, busyChild: false }), { action: 'restart', fails: 0 });
  assert.deepEqual(decide({ running: true, responded: false, fails: 1, busyChild: true }), { action: 'busy', fails: 2 });
});
