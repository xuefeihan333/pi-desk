import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { attachForkEntryIds, readCompactedFullTranscript, readMessagesIfChanged } from './messages.mjs';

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
