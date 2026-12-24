import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionCache, isExternalHttpUrl, recordRecentWorkspace, sanitizeWindowBounds, selectEvictableWorkers } from './worker-policy.mjs';

test('selectEvictableWorkers keeps active, busy, pending-input, and newest idle workers', () => {
  const workers = [
    { key: 'active', busy: false, lastActiveAt: 1, connection: 'connected', requests: new Map() },
    { key: 'busy', busy: true, lastActiveAt: 2, connection: 'connected', requests: new Map() },
    { key: 'waiting', busy: false, lastActiveAt: 3, connection: 'connected', requests: new Map([['req-1', {}]]) },
    { key: 'idle-old-1', busy: false, lastActiveAt: 10, connection: 'connected', requests: new Map() },
    { key: 'idle-old-2', busy: false, lastActiveAt: 20, connection: 'connected', requests: new Map() },
    { key: 'idle-new-1', busy: false, lastActiveAt: 30, connection: 'connected', requests: new Map() },
    { key: 'idle-new-2', busy: false, lastActiveAt: 40, connection: 'connected', requests: new Map() },
  ];

  const evicted = selectEvictableWorkers(workers, { activeKey: 'active', maxIdleWorkers: 2 });
  assert.deepEqual(
    evicted.map((w) => w.key),
    ['idle-old-1', 'idle-old-2'],
  );
});

test('createSessionCache deduplicates in-flight loads, reuses TTL hits, and honors invalidate', async () => {
  let clock = 1000;
  let calls = 0;
  const cache = createSessionCache({ ttlMs: 3000, now: () => clock });
  const loader = async () => {
    calls += 1;
    return [{ path: `session-${calls}.jsonl` }];
  };

  const [a, b] = await Promise.all([cache.get('k', loader), cache.get('k', loader)]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);

  clock += 1500;
  const c = await cache.get('k', loader);
  assert.equal(calls, 1);
  assert.deepEqual(c, a);

  cache.invalidate();
  const d = await cache.get('k', loader);
  assert.equal(calls, 2);
  assert.deepEqual(d, [{ path: 'session-2.jsonl' }]);
});

test('isExternalHttpUrl only permits http and https URLs', () => {
  assert.equal(isExternalHttpUrl('https://github.com/pi-dev'), true);
  assert.equal(isExternalHttpUrl('http://localhost:3000'), true);
  assert.equal(isExternalHttpUrl('file:///C:/Windows/win.ini'), false);
  assert.equal(isExternalHttpUrl('javascript:alert(1)'), false);
  assert.equal(isExternalHttpUrl('not a url'), false);
});

test('recordRecentWorkspace deduplicates case-insensitively on win32 and caps length', () => {
  const list = recordRecentWorkspace(['D:\\a', 'D:\\b', 'D:\\c'], 'd:\\B', { limit: 3, platform: 'win32' });
  assert.deepEqual(list, ['d:\\B', 'D:\\a', 'D:\\c']);
  const capped = recordRecentWorkspace(list, 'D:\\d', { limit: 3, platform: 'win32' });
  assert.deepEqual(capped, ['D:\\d', 'd:\\B', 'D:\\a']);
});

test('sanitizeWindowBounds enforces minimum dimensions and preserves valid coordinates', () => {
  assert.deepEqual(sanitizeWindowBounds({ width: 500, height: 300, x: 100, y: 80, maximized: true }), {
    width: 760,
    height: 580,
    x: 100,
    y: 80,
    maximized: true,
  });
  assert.deepEqual(sanitizeWindowBounds(null), { width: 1320, height: 900, maximized: false });
});
