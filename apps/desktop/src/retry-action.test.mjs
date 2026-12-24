import { test } from 'node:test';
import assert from 'node:assert/strict';

const { retryDesktopConnection } = await import('./retry-action.mjs').catch(() => ({}));

test('没有快照时通过 boot 重试并刷新界面', async () => {
  assert.equal(typeof retryDesktopConnection, 'function');
  const calls = [];
  const applied = [];
  let refreshed = false;
  const snapshot = { sessionKey: 'restored' };
  await retryDesktopConnection({
    snapshot: null,
    sessionKey: '',
    invoke: async (...args) => { calls.push(args); return snapshot; },
    apply: value => applied.push(value),
    loadLists: async () => { refreshed = true; },
  });
  assert.deepEqual(calls, [['boot']]);
  assert.deepEqual(applied, [snapshot]);
  assert.equal(refreshed, true);
});

test('已有快照时仍通过 reconnect 恢复所选会话', async () => {
  assert.equal(typeof retryDesktopConnection, 'function');
  const calls = [];
  const snapshot = { sessionKey: 'current' };
  await retryDesktopConnection({
    snapshot: { sessionKey: 'current' },
    sessionKey: 'current',
    invoke: async (...args) => { calls.push(args); return snapshot; },
    apply: () => {},
    loadLists: async () => {},
  });
  assert.deepEqual(calls, [['reconnect', { sessionKey: 'current' }]]);
});


test('过期的重连结果不会覆盖用户后来选中的会话', async () => {
  const applied = [];
  let refreshed = false;
  const snapshot = { sessionKey: 'session-a' };
  await retryDesktopConnection({
    snapshot: { sessionKey: 'session-a' },
    sessionKey: 'session-a',
    invoke: async () => snapshot,
    apply: value => applied.push(value),
    loadLists: async () => { refreshed = true; },
    isCurrent: () => false,
  });
  assert.deepEqual(applied, []);
  assert.equal(refreshed, false);
});
