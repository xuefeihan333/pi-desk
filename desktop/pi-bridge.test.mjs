import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeToolHistory } from '../extensions/pi-bridge.ts';

test('repairs empty toolCall ids/names and pairs empty toolResult ids', () => {
  const input = [
    { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'plan' },
        { type: 'toolCall', id: '', name: '', arguments: { command: 'ls' } },
        { type: 'toolCall', id: '', name: '', arguments: { command: 'pwd' } },
      ],
    },
    { role: 'toolResult', toolCallId: '', toolName: '', content: [{ type: 'text', text: 'Tool  not found' }] },
    { role: 'toolResult', toolCallId: '', toolName: '', content: [{ type: 'text', text: 'Tool  not found' }] },
  ];

  const out = sanitizeToolHistory(input);
  assert.equal(out.length, 4);
  const calls = out[1].content.filter((b) => b.type === 'toolCall');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].id && calls[1].id && calls[0].id !== calls[1].id);
  assert.ok(calls[0].name && calls[1].name);
  assert.equal(out[2].toolCallId, calls[0].id);
  assert.equal(out[3].toolCallId, calls[1].id);
  // Original input must not be mutated
  assert.equal(input[1].content[1].id, '');
});

test('drops orphan and duplicate toolResults and synthesizes missing results', () => {
  const input = [
    {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'call_a', name: 'bash', arguments: {} }],
    },
    { role: 'toolResult', toolCallId: 'call_a', toolName: 'bash', content: [{ type: 'text', text: 'ok' }] },
    { role: 'toolResult', toolCallId: 'call_a', toolName: 'bash', content: [{ type: 'text', text: 'dup' }] },
    { role: 'toolResult', toolCallId: 'call_orphan', toolName: 'bash', content: [{ type: 'text', text: 'x' }] },
    {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'call_b', name: 'bash', arguments: {} }],
    },
    { role: 'user', content: [{ type: 'text', text: 'next' }] },
  ];

  const out = sanitizeToolHistory(input);
  const results = out.filter((m) => m.role === 'toolResult');
  assert.equal(results.length, 2);
  assert.equal(results[0].toolCallId, 'call_a');
  assert.equal(out[1].role, 'toolResult');
  assert.equal(results[1].toolCallId, 'call_b');
  assert.equal(results[1].isError, true);
});

test('reassigns duplicate toolCall ids and remaps following results', () => {
  const input = [
    {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'same', name: 'bash', arguments: { command: '1' } }],
    },
    { role: 'toolResult', toolCallId: 'same', toolName: 'bash', content: [{ type: 'text', text: '1' }] },
    {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'same', name: 'bash', arguments: { command: '2' } }],
    },
    { role: 'toolResult', toolCallId: 'same', toolName: 'bash', content: [{ type: 'text', text: '2' }] },
  ];

  const out = sanitizeToolHistory(input);
  const ids = out.filter((m) => m.role === 'assistant').map((m) => m.content[0].id);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(out[1].toolCallId, ids[0]);
  assert.equal(out[3].toolCallId, ids[1]);
});

test('leaves healthy tool history intact and default export registers context hook', async () => {
  const input = [
    { role: 'user', content: [{ type: 'text', text: 'run' }] },
    {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'ok_1', name: 'bash', arguments: { command: 'true' } }],
    },
    { role: 'toolResult', toolCallId: 'ok_1', toolName: 'bash', content: [{ type: 'text', text: 'done' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'finished' }] },
  ];
  assert.deepEqual(sanitizeToolHistory(input), input);

  const handlers = {};
  const { default: bridge } = await import('../extensions/pi-bridge.ts');
  bridge({ on: (name, fn) => { handlers[name] = fn; } });
  assert.equal(typeof handlers.context, 'function');
  const res = handlers.context({ messages: input });
  assert.deepEqual(res.messages, input);
});

test('context hook never returns an empty transcript that would wipe the conversation', async () => {
  const handlers = {};
  const { default: bridge } = await import('../extensions/pi-bridge.ts');
  bridge({ on: (name, fn) => { handlers[name] = fn; } });

  // A history made only of orphan toolResults would sanitize down to nothing.
  // Returning that empty list would replace the whole transcript, so the hook
  // must decline to modify the messages instead.
  const orphanOnly = [
    { role: 'toolResult', toolCallId: 'x', toolName: 'bash', content: [{ type: 'text', text: 'o' }] },
  ];
  const res = handlers.context({ messages: orphanOnly });
  assert.equal(res, undefined);

  // A genuinely empty history stays empty and is still safe to return.
  const empty = handlers.context({ messages: [] });
  assert.deepEqual(empty, { messages: [] });

  // A malformed event must not throw.
  assert.equal(handlers.context({ messages: null }), undefined);
  assert.equal(handlers.context(undefined), undefined);
});
