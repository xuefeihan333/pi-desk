import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseSessionFile, createSessionWatcher } from './session-watcher.mjs';

test('parseSessionFile reconstructs active branch and ignores truncated trailing line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-watch-'));
  const file = join(dir, 's1.jsonl');
  try {
    const lines = [
      JSON.stringify({ type: 'session', id: 'root', cwd: 'D:\\demo' }),
      JSON.stringify({ type: 'session_info', name: 'CLI 同步会话' }),
      JSON.stringify({ type: 'message', id: 'e1', parentId: 'root', message: { role: 'user', content: '你好' } }),
      JSON.stringify({ type: 'message', id: 'e2', parentId: 'e1', message: { role: 'assistant', content: '旧分支回复' } }),
      JSON.stringify({ type: 'message', id: 'e3', parentId: 'e1', message: { role: 'assistant', content: '最新分支回复' } }),
      '{"type":"message","id":"e4","message":',
    ];
    writeFileSync(file, lines.join('\n'), 'utf8');
    const parsed = parseSessionFile(file);
    assert.equal(parsed.sessionName, 'CLI 同步会话');
    assert.equal(parsed.messageCount, 2);
    assert.equal(parsed.messages[0].content, '你好');
    assert.equal(parsed.messages[1].content, '最新分支回复');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSessionWatcher notifies when external process appends to jsonl file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-watch-live-'));
  const file = join(dir, 'live.jsonl');
  writeFileSync(
    file,
    JSON.stringify({ type: 'message', id: 'm1', message: { role: 'user', content: '第一句' } }) + '\n',
    'utf8',
  );
  let received = null;
  const watcher = createSessionWatcher({
    filePath: file,
    debounceMs: 40,
    pollMs: 80,
    onUpdate: (data) => {
      received = data;
    },
  });
  try {
    await new Promise((r) => setTimeout(r, 60));
    appendFileSync(
      file,
      JSON.stringify({ type: 'message', id: 'm2', parentId: 'm1', message: { role: 'assistant', content: 'CLI 刚回复的内容' } }) + '\n',
      'utf8',
    );
    await new Promise((r) => setTimeout(r, 260));
    assert.ok(received, 'should receive update on append');
    assert.equal(received.messageCount, 2);
    assert.equal(received.messages[1].content, 'CLI 刚回复的内容');
  } finally {
    watcher.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
