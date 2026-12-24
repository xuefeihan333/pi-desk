import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  attachForkEntryIds,
  clearCompactedTranscriptCache,
  projectSessionBranchEntries,
  readCompactedFullTranscript,
  readMessagesIfChanged,
  readSessionSnapshot,
} from './messages.mjs';

test('message snapshots reuse cached history until Pi messageCount changes', async () => {
  const calls = [];
  const cache = { messages: undefined, messageCount: undefined };
  const request = async type => {
    calls.push(type);
    if (type === 'get_fork_messages') return { messages: [{ entryId: 'entry-1', text: 'hello' }] };
    return { messages: [{ role: 'user', content: 'hello' }] };
  };

  const first = await readMessagesIfChanged(request, { messageCount: 1 }, cache);
  const second = await readMessagesIfChanged(request, { messageCount: 1 }, cache);
  const third = await readMessagesIfChanged(request, { messageCount: 2 }, cache);
  const refreshed = await readMessagesIfChanged(request, { messageCount: 2 }, cache, { force: true });

  assert.equal(first.length, 1);
  assert.equal(first[0].id, 'entry-1');
  assert.equal(second, first);
  assert.equal(third.length, 1);
  assert.equal(refreshed.length, 1);
  assert.deepEqual(calls, [
    'get_messages',
    'get_fork_messages',
    'get_messages',
    'get_fork_messages',
    'get_messages',
    'get_fork_messages',
  ]);
});

test('attachForkEntryIds maps duplicate user messages in chronological order', () => {
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'repeat' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'reply' }] },
    { role: 'user', content: 'repeat' },
  ];
  const result = attachForkEntryIds(messages, [
    { entryId: 'u1', text: 'repeat' },
    { entryId: 'u2', text: 'repeat' },
  ]);
  assert.equal(result[0].id, 'u1');
  assert.equal(result[1].id, undefined);
  assert.equal(result[2].id, 'u2');
});

test('readCompactedFullTranscript preserves pre-compaction messages and inserts compaction summary divider', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-compact-'));
  const file = join(dir, 's.jsonl');
  try {
    const entries = [
      { type: 'session', id: 'root' },
      { type: 'message', id: 'u1', parentId: 'root', message: { role: 'user', content: '开头的问题' } },
      { type: 'message', id: 'a1', parentId: 'u1', message: { role: 'assistant', content: '开头的回答' } },
      { type: 'compaction', id: 'c1', parentId: 'a1', summary: '总结了前面的讨论', tokensBefore: 42000 },
      { type: 'message', id: 'u2', parentId: 'c1', message: { role: 'user', content: '压缩后的问题' } },
    ];
    writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
    const full = readCompactedFullTranscript(file);
    assert.equal(full.length, 4);
    assert.equal(full[0].content, '开头的问题');
    assert.equal(full[1].content, '开头的回答');
    assert.equal(full[2].role, 'compaction');
    assert.equal(full[2].summary, '总结了前面的讨论');
    assert.equal(full[2].tokensBefore, 42000);
    assert.equal(full[3].content, '压缩后的问题');

    // readMessagesIfChanged prefers full compacted transcript over truncated RPC output.
    const cache = { messages: undefined, messageCount: undefined };
    const loaded = await readMessagesIfChanged(
      async (type) => (type === 'get_messages' ? { messages: [{ role: 'user', content: '压缩后的问题' }] } : { messages: [] }),
      { sessionFile: file, messageCount: 1 },
      cache,
    );
    assert.equal(loaded.length, 4);
    assert.equal(loaded[0].content, '开头的问题');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('projectSessionBranchEntries preserves custom_message, branch_summary, and applies context_edit', () => {
  const projected = projectSessionBranchEntries([
    { type: 'message', id: 'm1', message: { role: 'user', content: 'original' } },
    { type: 'context_edit', id: 'ce1', targetId: 'm1', content: 'edited' },
    { type: 'custom_message', id: 'cm1', customType: 'ext', content: 'visible note', display: true },
    { type: 'custom_message', id: 'cm2', customType: 'ext', content: 'hidden note', display: false },
    { type: 'branch_summary', id: 'bs1', summary: 'branch recap' },
    { type: 'message', id: 'm2', message: { role: 'assistant', content: 'to delete' } },
    { type: 'context_edit', id: 'ce2', targetId: 'm2', deleted: true },
  ]);
  assert.equal(projected.length, 3);
  assert.equal(projected[0].content, 'edited');
  assert.equal(projected[1].role, 'custom');
  assert.equal(projected[1].content, 'visible note');
  assert.equal(projected[2].customType, 'branch_summary');
  assert.equal(projected[2].content, 'branch recap');
});

test('readCompactedFullTranscript checks active branch only and caches by file signature', () => {
  clearCompactedTranscriptCache();
  const dir = mkdtempSync(join(tmpdir(), 'pi-compact-branch-'));
  const sideOnly = join(dir, 'side.jsonl');
  const activeCompact = join(dir, 'active.jsonl');
  try {
    // Compaction exists only on an abandoned side branch; active leaf follows root -> u2.
    writeFileSync(
      sideOnly,
      [
        { type: 'session', id: 'root' },
        { type: 'compaction', id: 'c-old', parentId: 'root', summary: 'old side' },
        { type: 'message', id: 'u2', parentId: 'root', message: { role: 'user', content: 'active leaf' } },
      ].map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8',
    );
    assert.equal(readCompactedFullTranscript(sideOnly), null);

    // Cache returns exact same array reference when file signature is unchanged.
    writeFileSync(
      activeCompact,
      [
        { type: 'session', id: 'root' },
        { type: 'compaction', id: 'c1', parentId: 'root', summary: 'sum' },
        { type: 'message', id: 'u1', parentId: 'c1', message: { role: 'user', content: 'hi' } },
        '{"broken":',
      ].map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n') + '\n',
      'utf8',
    );
    const first = readCompactedFullTranscript(activeCompact);
    const second = readCompactedFullTranscript(activeCompact);
    assert.equal(first, second);
    assert.equal(first.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readCompactedFullTranscript handles multiple consecutive compactions and custom messages after last compaction', () => {
  clearCompactedTranscriptCache();
  const dir = mkdtempSync(join(tmpdir(), 'pi-compact-multi-'));
  const file = join(dir, 'multi.jsonl');
  try {
    writeFileSync(
      file,
      [
        { type: 'session', id: 'root' },
        { type: 'message', id: 'u1', parentId: 'root', message: { role: 'user', content: 'turn 1' } },
        { type: 'compaction', id: 'c1', parentId: 'u1', summary: 'summary 1', tokensBefore: 10000 },
        { type: 'message', id: 'u2', parentId: 'c1', message: { role: 'user', content: 'turn 2' } },
        { type: 'compaction', id: 'c2', parentId: 'u2', summary: 'summary 2', tokensBefore: 'bad' },
        { type: 'custom_message', id: 'cm-after', parentId: 'c2', customType: 'notice', content: 'after compact', display: true },
      ].map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8',
    );
    const full = readCompactedFullTranscript(file);
    assert.equal(full.length, 5);
    assert.equal(full[1].role, 'compaction');
    assert.equal(full[1].summary, 'summary 1');
    assert.equal(full[1].tokensBefore, 10000);
    assert.equal(full[3].role, 'compaction');
    assert.equal(full[3].tokensBefore, undefined);
    assert.equal(full[4].role, 'custom');
    assert.equal(full[4].content, 'after compact');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readSessionSnapshot appends incrementally across split UTF-8 lines and resets on rewrite', () => {
  clearCompactedTranscriptCache();
  const dir = mkdtempSync(join(tmpdir(), 'pi-inc-'));
  const file = join(dir, 'inc.jsonl');
  try {
    const initial = [
      { type: 'session', id: 'root' },
      { type: 'message', id: 'u1', parentId: 'root', message: { role: 'user', content: '第一句' } },
    ].map((e) => JSON.stringify(e)).join('\n') + '\n';
    writeFileSync(file, initial, 'utf8');

    const s1 = readSessionSnapshot(file);
    assert.equal(s1.branch.length, 2);
    assert.equal(s1.leafId, 'u1');

    // Write a partial multi-byte UTF-8 JSON line mid-write.
    const nextEntry = Buffer.from(
      JSON.stringify({ type: 'message', id: 'a1', parentId: 'u1', message: { role: 'assistant', content: '中文回复测试' } }) + '\n',
      'utf8',
    );
    const splitAt = nextEntry.indexOf(Buffer.from('中', 'utf8')) + 1; // split inside a 3-byte UTF-8 char
    appendFileSync(file, nextEntry.subarray(0, splitAt));
    const sMid = readSessionSnapshot(file);
    assert.equal(sMid.branch.length, 2);
    assert.equal(sMid.leafId, 'u1');

    // Finish writing the line; incremental reader must decode intact Chinese text.
    appendFileSync(file, nextEntry.subarray(splitAt));
    const s2 = readSessionSnapshot(file);
    assert.equal(s2.branch.length, 3);
    assert.equal(s2.leafId, 'a1');
    assert.equal(s2.branch[2].message.content, '中文回复测试');

    // Rewrite file with shorter content -> head fingerprint / size reset cleanly.
    writeFileSync(
      file,
      [
        { type: 'session', id: 'new-root' },
        { type: 'message', id: 'n1', parentId: 'new-root', message: { role: 'user', content: '重写' } },
      ].map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8',
    );
    const sReset = readSessionSnapshot(file);
    assert.equal(sReset.branch.length, 2);
    assert.equal(sReset.leafId, 'n1');
    assert.equal(sReset.branch[1].message.content, '重写');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readMessagesIfChanged increments cache.version only when messages reload', async () => {
  const cache = { messages: undefined, messageCount: undefined, version: 0 };
  const request = async (type) => {
    if (type === 'get_fork_messages') return { messages: [] };
    return { messages: [{ role: 'user', content: 'hi' }] };
  };
  await readMessagesIfChanged(request, { messageCount: 1 }, cache);
  assert.equal(cache.version, 1);
  await readMessagesIfChanged(request, { messageCount: 1 }, cache);
  assert.equal(cache.version, 1);
  await readMessagesIfChanged(request, { messageCount: 2 }, cache);
  assert.equal(cache.version, 2);
  await readMessagesIfChanged(request, { messageCount: 2 }, cache, { force: true });
  assert.equal(cache.version, 3);
});
