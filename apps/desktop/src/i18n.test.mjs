import test from 'node:test';
import assert from 'node:assert/strict';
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
