import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import {
  createSessionCache,
  dedupeWorkersBySession,
  executeResumeTaskTx,
  isExternalHttpUrl,
  recordRecentWorkspace,
  runBoundedChildProcess,
  sanitizeWindowBounds,
  selectEvictableWorkers,
  switchWorkerSessionTx,
} from './worker-policy.mjs';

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

test('switchWorkerSessionTx acquires lock first, rolls back target lock on RPC failure, and swaps cleanly on success', async () => {
  const events = [];
  const oldLock = { id: 'old', release: () => events.push('release:old') };
  const newLock = { id: 'new', release: () => events.push('release:new') };
  const worker = { key: 'w1', sessionFile: 'a.jsonl', lock: oldLock };

  // Lock conflict: RPC must never run and old lock remains intact.
  await assert.rejects(
    () =>
      switchWorkerSessionTx({
        worker,
        targetFile: 'b.jsonl',
        acquireLock: () => {
          events.push('lock:fail');
          throw new Error('LOCK_BUSY');
        },
        switchRpc: async () => {
          events.push('rpc');
          return {};
        },
        onPublish: async () => ({}),
      }),
    /LOCK_BUSY/,
  );
  assert.equal(worker.sessionFile, 'a.jsonl');
  assert.equal(worker.lock, oldLock);
  assert.deepEqual(events, ['lock:fail']);

  // RPC failure: target lock is released, worker keeps old lock and sessionFile.
  events.length = 0;
  const failed = await switchWorkerSessionTx({
    worker,
    targetFile: 'b.jsonl',
    acquireLock: () => {
      events.push('lock:new');
      return newLock;
    },
    switchRpc: async () => {
      events.push('rpc:fail');
      throw new Error('RPC_ERR');
    },
    onPublish: async () => ({}),
  });
  assert.equal(failed.reused, false);
  assert.equal(worker.sessionFile, 'a.jsonl');
  assert.equal(worker.lock, oldLock);
  assert.deepEqual(events, ['lock:new', 'rpc:fail', 'release:new']);

  // Success: acquires target -> RPC -> commits new lock & sessionFile -> releases old lock.
  events.length = 0;
  const ok = await switchWorkerSessionTx({
    worker,
    targetFile: 'b.jsonl',
    acquireLock: () => {
      events.push('lock:new');
      return newLock;
    },
    switchRpc: async () => {
      events.push('rpc:ok');
      return {};
    },
    onCommitted: async () => events.push('commit'),
    onPublish: async () => {
      events.push('publish');
      return { sessionFile: 'b.jsonl' };
    },
  });
  assert.equal(ok.reused, true);
  assert.equal(worker.sessionFile, 'b.jsonl');
  assert.equal(worker.lock, newLock);
  assert.deepEqual(events, ['lock:new', 'rpc:ok', 'release:old', 'commit', 'publish']);

  // Post-RPC publish failure: keeps worker aligned with CLI's switched session.
  const latestLock = { id: 'c', release: () => events.push('release:c') };
  await assert.rejects(
    () =>
      switchWorkerSessionTx({
        worker,
        targetFile: 'c.jsonl',
        acquireLock: () => latestLock,
        switchRpc: async () => ({}),
        onPublish: async () => { throw new Error('PUBLISH_ERR'); },
      }),
    /PUBLISH_ERR/,
  );
  assert.equal(worker.sessionFile, 'c.jsonl');
  assert.equal(worker.lock, latestLock);
});

test('executeResumeTaskTx prevents concurrent double submit and keeps pending state on failure', async () => {
  let saved = 0;
  const worker = { connection: 'connected', busy: false, pendingResume: true, resumeTask: true };
  let rejectFirst;
  const firstPromise = executeResumeTaskTx({
    worker,
    sendPrompt: () => new Promise((_, reject) => { rejectFirst = reject; }),
    save: () => { saved += 1; },
    publishSnapshot: async () => ({ ok: true }),
  });

  await assert.rejects(
    () => executeResumeTaskTx({ worker, sendPrompt: async () => {}, save: () => {}, publishSnapshot: async () => ({}) }),
    /正在恢复/,
  );
  rejectFirst(new Error('DISCONNECTED'));
  await assert.rejects(() => firstPromise, /DISCONNECTED/);
  assert.equal(worker.pendingResume, true);
  assert.equal(worker.resumeTask, true);
  assert.equal(worker.resuming, false);

  const ok = await executeResumeTaskTx({
    worker,
    sendPrompt: async () => {},
    save: () => { saved += 1; },
    publishSnapshot: async () => ({ ok: true }),
  });
  assert.deepEqual(ok, { ok: true });
  assert.equal(worker.pendingResume, false);
  assert.equal(worker.resumeTask, false);
  assert.ok(saved >= 2);

  // If sendPrompt succeeded but publishSnapshot fails, pendingResume must STAY false.
  worker.pendingResume = true;
  worker.resumeTask = true;
  await assert.rejects(
    () =>
      executeResumeTaskTx({
        worker,
        sendPrompt: async () => {},
        save: () => { saved += 1; },
        publishSnapshot: async () => { throw new Error('SNAPSHOT_FAIL'); },
      }),
    /SNAPSHOT_FAIL/,
  );
  assert.equal(worker.pendingResume, false);
  assert.equal(worker.resumeTask, false);
  assert.equal(worker.resuming, false);
});

test('runBoundedChildProcess enforces byte limit, timeout, and single-settle guard', async () => {
  const makeFakeChild = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.killed = false;
    child.kill = () => { child.killed = true; };
    return child;
  };

  // Normal completion
  const normal = makeFakeChild();
  const normalPromise = runBoundedChildProcess(normal, { maxBytes: 64, timeoutMs: 500 });
  normal.stdout.emit('data', Buffer.from('标题'));
  normal.emit('close', 0);
  const res = await normalPromise;
  assert.equal(res.stdout, '标题');

  // Byte overflow kills process and rejects once even if close fires afterwards.
  const huge = makeFakeChild();
  const hugePromise = runBoundedChildProcess(huge, { maxBytes: 10, timeoutMs: 500, overflowError: 'OVERFLOW' });
  huge.stdout.emit('data', Buffer.from('x'.repeat(20)));
  huge.emit('close', 0);
  await assert.rejects(() => hugePromise, /OVERFLOW/);
  assert.equal(huge.killed, true);

  // Timeout kills process.
  const slow = makeFakeChild();
  const slowPromise = runBoundedChildProcess(slow, { maxBytes: 64, timeoutMs: 30, timeoutError: 'TIMED_OUT' });
  await assert.rejects(() => slowPromise, /TIMED_OUT/);
  assert.equal(slow.killed, true);
});

test('dedupeWorkersBySession prefers live workers and prevents duplicate session workers', () => {
  const deduped = dedupeWorkersBySession(
    [
      { key: 'ghost', sessionFile: 'D:\\PI\\a.jsonl', connection: 'closed' },
      { key: 'live', sessionFile: 'd:\\pi\\a.jsonl', connection: 'connected' },
      { key: 'other', sessionFile: 'D:\\PI\\b.jsonl', busy: true },
    ],
    { preferredKey: 'ghost' },
  );
  assert.equal(deduped.length, 2);
  assert.equal(deduped.find((item) => item.sessionFile.toLowerCase().endsWith('a.jsonl')).key, 'live');

  const bootDeduped = dedupeWorkersBySession(
    [
      { key: 'old', sessionFile: 'D:\\PI\\a.jsonl' },
      { key: 'active', sessionFile: 'd:\\pi\\a.jsonl', busy: true },
    ],
    { preferredKey: 'active' },
  );
  assert.equal(bootDeduped.length, 1);
  assert.equal(bootDeduped[0].key, 'active');
});
