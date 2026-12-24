import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachForkEntryIds, readMessagesIfChanged } from './messages.mjs';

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
