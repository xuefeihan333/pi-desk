import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLineReader, DEFAULT_MAX_LINE } from './safe-lines.mjs';
import { writeStateSync, writeState, readState } from './atomic-state.mjs';
import { checkCompatibility, compatibilityManifest, resolveRuntimeCompatibility, MIN_PI, TESTED_PI } from './pi-compat.mjs';
import { normalizeActivation, parseActivationArgs } from './activation.mjs';
import { acquireSessionLock } from './session-lock.mjs';
import * as desktopState from './state.mjs';

function dir() { const d = mkdtempSync(join(tmpdir(), 'harbor-borrow-')); return d; }

test('超长单行被跳过，后续记录仍能读到', () => {
  const got = [], bad = [], big = [];
  const reader = createLineReader({ maxLineLength: 100, onRecord: r => got.push(r), onMalformed: l => bad.push(l), onOversized: n => big.push(n) });
  reader.push(`{"a":${'1'.repeat(500)}}\n{"ok":true}\n`);
  assert.equal(got.length, 1);
  assert.equal(got[0].ok, true);
  assert.equal(big.length, 1);
  assert.equal(bad.length, 0);
});

test('畸形行保留下来交给上层，不静默丢弃', () => {
  const got = [], bad = [];
  const reader = createLineReader({ onRecord: r => got.push(r), onMalformed: l => bad.push(l) });
  reader.push('not json\n{"ok":1}\n');
  assert.deepEqual(got, [{ ok: 1 }]);
  assert.deepEqual(bad, ['not json']);
});

test('跨 chunk 拆开的多字节字符不会被截断', () => {
  const got = [];
  const reader = createLineReader({ onRecord: r => got.push(r) });
  const line = Buffer.from('{"t":"中文"}\n', 'utf8');
  reader.push(line.subarray(0, 7));
  reader.push(line.subarray(7));
  assert.equal(got[0].t, '中文');
});

test('末尾没有换行的最后一行也会被处理', () => {
  const got = [];
  const reader = createLineReader({ onRecord: r => got.push(r) });
  reader.push('{"ok":1}');
  reader.end();
  assert.deepEqual(got, [{ ok: 1 }]);
});

test('原子写保留 .bak，还原时能回退', () => {
  const d = dir(), f = join(d, 'state.json');
  try {
    writeStateSync(f, { v: 1 });
    writeStateSync(f, { v: 2 });
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).v, 2);
    assert.equal(JSON.parse(readFileSync(`${f}.bak`, 'utf8')).v, 1);
    writeFileSync(f, '{ broken');
    const result = readState(f);
    assert.equal(result.corrupted, true);
    assert.equal(result.recovered, true);
    assert.equal(result.value.v, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('损坏且无备份时隔离为 .corrupt，证据保留且不阻塞新写入', () => {
  const d = dir(), f = join(d, 'state.json');
  try {
    writeFileSync(f, 'not json at all');
    const result = readState(f);
    assert.equal(result.corrupted, true);
    assert.equal(result.recovered, false);
    const quarantined = readdirSync(d).find(n => n.includes('.corrupt.'));
    assert.ok(quarantined);
    assert.equal(readFileSync(join(d, quarantined), 'utf8'), 'not json at all');
    // 坏文件已移走，原路径可重新写入，坏字节仍留在 .corrupt 里。
    writeStateSync(f, { v: 3 });
    assert.equal(readState(f).value.v, 3);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('校验器拒绝破坏性覆盖时，原文件保持不变', () => {
  const d = dir(), f = join(d, 'state.json');
  try {
    writeStateSync(f, { schema: 1, v: 'a' });
    assert.throws(
      () => writeStateSync(f, { schema: 9, v: 'b' }, {
        validate: previous => { if (previous.schema !== 1) return; throw new Error('版本不支持'); },
      }),
      /版本不支持/,
    );
    assert.equal(readState(f).value.v, 'a');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('同路径的异步写按顺序串行，最终是真值', async () => {
  const d = dir(), f = join(d, 'state.json');
  try {
    await Promise.all([writeState(f, { n: 1 }), writeState(f, { n: 2 }), writeState(f, { n: 3 })]);
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).n, 3);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('单实例启动参数解析会话路径，忽略缺失和非法值', () => {
  assert.deepEqual(parseActivationArgs(['app.asar', '--session', 'D:/sessions/a b.jsonl']), { sessionFile: 'D:/sessions/a b.jsonl' });
  assert.equal(parseActivationArgs(['app.asar', '--session']), null);
  assert.equal(parseActivationArgs(['app.asar', '--session', '--another-flag']), null);
});

test('second-instance additionalData 只接受有限长度的会话路径', () => {
  assert.deepEqual(normalizeActivation({ sessionFile: 'D:/sessions/a.jsonl' }), { sessionFile: 'D:/sessions/a.jsonl' });
  assert.equal(normalizeActivation({ sessionFile: 'x'.repeat(32769) }), null);
  assert.equal(normalizeActivation({ sessionFile: 42 }), null);
});

test('版本兼容：过低、跨 major、高于已验证', () => {
  assert.equal(checkCompatibility('1.5.0').level, 'too-old');
  assert.equal(checkCompatibility('2.0.0').level, 'major-mismatch');
  assert.equal(checkCompatibility('1.12.0').level, 'untested');
  assert.equal(checkCompatibility('1.9.0').level, 'supported');
  assert.equal(checkCompatibility('').level, 'unknown');
  assert.equal(compatibilityManifest('1.9.0').min, MIN_PI);
});

test('超长行按 chunk 到达时只上报一次，不刷屏', () => {
  const big = [];
  const reader = createLineReader({ maxLineLength: 100, onRecord: () => {}, onOversized: n => big.push(n) });
  for (let i = 0; i < 50; i++) reader.push('x'.repeat(100));
  reader.push('\n{"ok":1}\n');
  assert.equal(big.length, 1);
});

test('会话锁：第二个持有者被拒绝，释放后可重新获取', () => {
  const d = dir(), f = join(d, 'session.jsonl');
  try {
    writeFileSync(f, '');
    const first = acquireSessionLock(join(d, 'locks'), f, { label: '窗口 A' });
    assert.throws(() => acquireSessionLock(join(d, 'locks'), f, { label: '窗口 B' }), /另一个 Pi 窗口/);
    first.release();
    const second = acquireSessionLock(join(d, 'locks'), f, { label: '窗口 B' });
    second.release();
    // 释放后不留占用记录，不会把会话永久锁死。
    assert.deepEqual(readdirSync(join(d, 'locks')), []);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('会话锁：持有者进程已退出时可接管', () => {
  const d = dir(), f = join(d, 'session.jsonl');
  try {
    writeFileSync(f, '');
    const lock = acquireSessionLock(join(d, 'locks'), f, { owner: 999999, label: '已崩溃的窗口' });
    const taken = acquireSessionLock(join(d, 'locks'), f, { label: '窗口 B' });
    taken.release();
    lock.release();
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('工作目录保护识别运行中与待恢复的 worker', () => {
  assert.equal(typeof desktopState.hasUnfinishedWork, 'function');
  assert.equal(desktopState.hasUnfinishedWork([{ busy: true, resumeTask: false }]), true);
  assert.equal(desktopState.hasUnfinishedWork([{ busy: false, resumeTask: true }]), true);
  assert.equal(desktopState.hasUnfinishedWork([{ busy: false, resumeTask: false }]), false);
});

test('default RPC line limit accepts a long Pi session response', () => {
  const got = [];
  const payload = 'x'.repeat(5 * 1024 * 1024);
  const reader = createLineReader({ onRecord: record => got.push(record) });
  reader.push(`{"payload":"${payload}"}\n`);
  assert.ok(DEFAULT_MAX_LINE > 5 * 1024 * 1024);
  assert.equal(got.length, 1);
  assert.equal(got[0].payload.length, payload.length);
});

test('Pi 1.10.0 is a verified compatibility target', () => {
  assert.equal(TESTED_PI, '1.10.0');
  assert.equal(checkCompatibility('1.10.0').level, 'supported');
  assert.equal(compatibilityManifest('1.10.0').tested, '1.10.0');
  assert.equal(compatibilityManifest('1.10.0').min, MIN_PI);
});

test('capability-based compatibility accepts newer Pi 1.x after handshake and degrades only when interfaces are missing', () => {
  assert.equal(resolveRuntimeCompatibility('1.11.0', { handshakeOk: true }).level, 'compatible');
  assert.equal(resolveRuntimeCompatibility('1.19.2', { handshakeOk: true }).ok, true);
  assert.equal(resolveRuntimeCompatibility('1.11.0', { handshakeOk: false }).level, 'untested');
  const degraded = resolveRuntimeCompatibility('1.11.0', { handshakeOk: true, missingCapabilities: ['get_state'] });
  assert.equal(degraded.level, 'degraded');
  assert.match(degraded.message, /get_state/);
  assert.equal(resolveRuntimeCompatibility('2.0.0', { handshakeOk: true }).ok, false);
});

test('会话锁：死亡 PID 遗留的 guard 目录可安全恢复，无 owner 信息的 guard 会返回明确诊断', () => {
  const d = dir(), locks = join(d, 'locks'), f = join(d, 'session.jsonl');
  try {
    writeFileSync(f, '');
    const initial = acquireSessionLock(locks, f, { owner: 999999, label: 'dead' });
    const guardDir = `${initial.path}.guard`;
    // Simulate a crashed process that left a guard directory with dead PID owner metadata.
    mkdirSync(guardDir, { recursive: true });
    writeFileSync(join(guardDir, 'owner.json'), JSON.stringify({ pid: 999998, token: 'stale-tok', at: Date.now() }), 'utf8');
    const recovered = acquireSessionLock(locks, f, { owner: process.pid, label: 'new' });
    assert.equal(existsSync(guardDir), false);
    recovered.release();

    // Simulate a live process holding the guard.
    mkdirSync(guardDir, { recursive: true });
    writeFileSync(join(guardDir, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'live-tok', at: Date.now() }), 'utf8');
    assert.throws(() => acquireSessionLock(locks, f, { label: 'other' }), /正在被进程/);
    assert.equal(existsSync(guardDir), true);

    // Simulate crash window where mkdir succeeded but owner.json was never written.
    rmSync(join(guardDir, 'owner.json'), { force: true });
    assert.throws(() => acquireSessionLock(locks, f, { label: 'other' }), /手动删除/);
    rmSync(guardDir, { recursive: true, force: true });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('会话锁：返回 lock.sessionFile 且切换会话时必须释放旧锁', () => {
  const d = dir();
  const fileA = join(d, 'session-a.jsonl');
  const fileB = join(d, 'session-b.jsonl');
  const locks = join(d, 'locks');
  try {
    writeFileSync(fileA, '');
    writeFileSync(fileB, '');
    const lockA = acquireSessionLock(locks, fileA, { owner: process.pid, label: 'worker' });
    assert.equal(lockA.sessionFile, fileA);

    // Simulate new_thread bug where worker.sessionFile changed before lockWorker ran.
    const worker = { sessionFile: fileB, lock: lockA };
    const nextLock = acquireSessionLock(locks, fileB, { owner: process.pid, label: 'worker' });
    assert.notEqual(worker.lock.sessionFile, nextLock.sessionFile);
    worker.lock.release();
    worker.lock = nextLock;

    // Session A must now be cleanly unlocked and re-acquirable.
    const reacquiredA = acquireSessionLock(locks, fileA, { owner: process.pid, label: 'worker-reopen' });
    reacquiredA.release();
    worker.lock.release();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
