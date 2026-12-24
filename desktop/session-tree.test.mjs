import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flattenBranchTree, readActiveBranchState } from './session-tree.mjs';

test('flattenBranchTree collapses hidden entries and indents only at real fork points', () => {
  const tree = [
    {
      entry: { id: 'm1', type: 'model_change' },
      children: [
        {
          entry: { id: 'u1', type: 'message', timestamp: '2026-12-24T08:00:00Z', message: { role: 'user', content: 'start question' } },
          children: [
            {
              entry: { id: 'tr1', type: 'message', message: { role: 'toolResult', content: 'hidden' } },
              children: [
                {
                  entry: { id: 'a1', type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'branch A' }] } },
                  children: [],
                },
              ],
            },
            {
              entry: { id: 'a2', type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'branch B' }] } },
              label: 'chosen',
              children: [],
            },
          ],
        },
      ],
    },
  ];
  const nodes = flattenBranchTree(tree, { activeIds: new Set(['m1', 'u1', 'a2']), currentLeafId: 'a2' });
  assert.equal(nodes.length, 3);
  assert.equal(nodes[0].id, 'u1');
  assert.equal(nodes[0].depth, 0);
  assert.equal(nodes[0].isForkPoint, true);
  assert.equal(nodes[0].isActive, true);
  assert.equal(nodes[1].id, 'a1');
  assert.equal(nodes[1].depth, 1);
  assert.equal(nodes[1].isActive, false);
  assert.equal(nodes[2].id, 'a2');
  assert.equal(nodes[2].depth, 1);
  assert.equal(nodes[2].isCurrent, true);
  assert.equal(nodes[2].label, 'chosen');
});

test('readActiveBranchState walks parent chain from last valid entry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-tree-'));
  try {
    const file = join(dir, 'session.jsonl');
    writeFileSync(
      file,
      [
        JSON.stringify({ id: 'u1', parentId: null, type: 'message' }),
        JSON.stringify({ id: 'a1', parentId: 'u1', type: 'message' }),
        JSON.stringify({ id: 'a2', parentId: 'u1', type: 'message' }),
      ].join('\n'),
    );
    const { activeIds, currentLeafId } = readActiveBranchState(file);
    assert.equal(currentLeafId, 'a2');
    assert.deepEqual([...activeIds].sort(), ['a2', 'u1']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
