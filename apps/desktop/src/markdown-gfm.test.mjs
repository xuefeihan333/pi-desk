import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remarkGfmLite } from './markdown-gfm.mjs';

function run(tree) {
  remarkGfmLite()(tree);
  return tree;
}

test('autolinks preserve balanced parentheses and strip unmatched trailing punctuation', () => {
  const tree = {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [
          {
            type: 'text',
            value: 'See https://en.wikipedia.org/wiki/Foo_(bar), (and https://example.com/a_(b)).',
          },
        ],
      },
    ],
  };
  run(tree);
  const links = tree.children[0].children.filter((n) => n.type === 'link');
  assert.deepEqual(
    links.map((l) => l.url),
    ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://example.com/a_(b)'],
  );
  const last = tree.children[0].children.at(-1);
  assert.deepEqual(last, { type: 'text', value: ').' });
});

test('autolinks do not double-wrap text inside existing link nodes', () => {
  const tree = {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [
          {
            type: 'link',
            url: 'https://example.com',
            children: [{ type: 'text', value: 'https://example.com' }],
          },
        ],
      },
    ],
  };
  run(tree);
  assert.equal(tree.children[0].children[0].children[0].type, 'text');
});

test('strikethrough converts ~~text~~ into del nodes', () => {
  const tree = {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [{ type: 'text', value: 'old ~~removed~~ new' }],
      },
    ],
  };
  run(tree);
  assert.deepEqual(tree.children[0].children, [
    { type: 'text', value: 'old ' },
    { type: 'delete', data: { hName: 'del' }, children: [{ type: 'text', value: 'removed' }] },
    { type: 'text', value: ' new' },
  ]);
});

test('pipe tables support alignment, escaped pipes, and padded cells', () => {
  const tree = {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [
          {
            type: 'text',
            value: '| Key | Value |\n| :--- | ---: |\n| a\\|b | `1` |\n| only-key |',
          },
        ],
      },
    ],
  };
  run(tree);
  const table = tree.children[0];
  assert.equal(table.type, 'gfmTable');
  const [thead, tbody] = table.children;
  assert.equal(thead.children[0].children[0].data.hProperties.style, 'text-align:left');
  assert.equal(thead.children[0].children[1].data.hProperties.style, 'text-align:right');
  assert.equal(tbody.children[0].children[0].children[0].value, 'a|b');
  assert.equal(tbody.children[0].children[1].children[0].type, 'inlineCode');
  assert.equal(tbody.children[1].children[1].children[0].value, '');
});

test('task list items convert [ ] and [x] into disabled checkboxes', () => {
  const tree = {
    type: 'root',
    children: [
      {
        type: 'list',
        children: [
          { type: 'listItem', children: [{ type: 'paragraph', children: [{ type: 'text', value: '[ ] todo' }] }] },
          { type: 'listItem', children: [{ type: 'paragraph', children: [{ type: 'text', value: '[x] done' }] }] },
        ],
      },
    ],
  };
  run(tree);
  const [first, second] = tree.children[0].children;
  assert.equal(first.data.hProperties.className, 'task-list-item');
  assert.equal(first.children[0].children[0].type, 'gfmCheckbox');
  assert.equal(first.children[0].children[0].data.hProperties.checked, false);
  assert.equal(second.children[0].children[0].data.hProperties.checked, true);
});
