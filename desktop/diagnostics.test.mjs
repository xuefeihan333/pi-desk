import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDiagnosticsLogger, redactSecrets } from './diagnostics.mjs';

test('redactSecrets masks API keys, bearer tokens, and key=value secrets', () => {
  const raw =
    'error sk-1234567890abcdef1234 sk-ant-api03-abcdef123456 ghp_1234567890abcdef1234 AIzaSy1234567890abcdefghij npm_1234567890abcdefghij Bearer eyJhbGciOiJIUzI1NiJ9 api_key=mysecretvalue https://example.com/?token=querysecret&ok=1';
  const clean = redactSecrets(raw);
  assert.doesNotMatch(clean, /sk-1234567890abcdef1234/);
  assert.doesNotMatch(clean, /sk-ant-api03-abcdef123456/);
  assert.doesNotMatch(clean, /ghp_1234567890abcdef1234/);
  assert.doesNotMatch(clean, /AIzaSy1234567890abcdefghij/);
  assert.doesNotMatch(clean, /npm_1234567890abcdefghij/);
  assert.doesNotMatch(clean, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(clean, /mysecretvalue/);
  assert.doesNotMatch(clean, /querysecret/);
  assert.match(clean, /ok=1/);
  assert.match(clean, /\[redacted-key\]/);
  assert.match(clean, /\[redacted-token\]/);
  assert.match(clean, /\[redacted\]/);
});

test('diagnostics logger writes, rotates, reads tail, and formats summary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-diag-'));
  try {
    const logger = createDiagnosticsLogger({ logDir: dir, maxBytes: 180, maxLines: 5 });
    logger.write('warn', 'stderr', 'first line warning ' + 'x'.repeat(80));
    logger.write('error', 'worker', 'second line error ' + 'y'.repeat(120));
    logger.write('info', 'compat', 'third line info');
    assert.ok(existsSync(logger.logPath));
    assert.ok(existsSync(`${logger.logPath}.old`));
    const tail = logger.readTail(5);
    assert.ok(tail.length >= 1);
    const summary = logger.formatSupportSummary({
      appVersion: '1.0.0',
      piVersion: '1.11.0',
      compatibility: { level: 'untested', message: 'untested version' },
      agentDir: 'D:/PI/pi-agent',
      cwd: 'D:/proj',
      workerCount: 2,
    });
    assert.match(summary, /PI Desktop Diagnostics/);
    assert.match(summary, /Pi CLI Version: 1\.11\.0 \(untested\)/);
    assert.match(summary, /third line info/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
