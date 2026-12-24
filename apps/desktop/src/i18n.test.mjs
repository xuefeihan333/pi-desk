import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeLang, t } from './i18n.mjs';
import {
  classifyTool,
  commandSourceLabel,
  describeActivityRow,
  formatShortWorkspace,
  formatUsageTitle,
  groupSessionsByDate,
  summarizeToolCall,
  thinkingLabel,
} from './process-display.mjs';

const srcDir = fileURLToPath(new URL('.', import.meta.url));

test('i18n translates Chinese and English keys with interpolation and safe fallback', () => {
  assert.equal(normalizeLang('en'), 'en');
  assert.equal(normalizeLang('fr'), 'zh');
  assert.equal(t('zh', 'sidebar.newChat'), '新建对话');
  assert.equal(t('en', 'sidebar.newChat'), 'New chat');
  assert.equal(t('zh', 'sidebar.foldExpand', { count: 4 }), '展开其余 4 个对话');
  assert.equal(t('en', 'sidebar.foldExpand', { count: 4 }), 'Show 4 more chats');
  assert.equal(t('en', 'nonexistent.key'), 'nonexistent.key');
});

test('process-display helpers localize cleanly when lang is en', () => {
  assert.equal(thinkingLabel('high', 'en'), 'High');
  assert.equal(thinkingLabel('off', 'en'), 'Off');
  assert.equal(commandSourceLabel('extension', 'en'), 'Extension');
  assert.equal(classifyTool('read', 'en').label, 'PI built-in');
  assert.equal(summarizeToolCall('read', { path: 'src/app.js' }, 'en'), 'Read src/app.js');
  assert.equal(describeActivityRow('edit', { path: 'src/app.js' }, 'en').verb, 'Edited');
  assert.equal(formatShortWorkspace('', 2, 'en'), 'Local Pi session');
  assert.equal(
    formatUsageTitle({ contextPercent: 25, contextTokens: 25000, contextWindow: 100000 }, 'en'),
    'Context 25% · 25k / 100k tokens',
  );
  const groups = groupSessionsByDate([{ id: '1', modified: new Date(2026, 11, 24, 9, 0, 0) }], new Date(2026, 11, 24, 15, 0, 0), 'en');
  assert.equal(groups[0].label, 'Today');
});

test('JSX components do not contain hardcoded Chinese aria-label, title, or placeholder attributes', () => {
  const compDir = join(srcDir, 'components');
  const files = [
    join(srcDir, 'main.jsx'),
    ...readdirSync(compDir)
      .filter((name) => name.endsWith('.jsx'))
      .map((name) => join(compDir, name)),
  ];
  const hardcodedAttr = /(?:aria-label|title|placeholder)="[^"]*[\u4e00-\u9fff][^"]*"/g;
  const offenders = [];
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    const hits = content.match(hardcodedAttr);
    if (hits) offenders.push(`${file}: ${hits.join(', ')}`);
  }
  assert.deepEqual(offenders, []);
});
