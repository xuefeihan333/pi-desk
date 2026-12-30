const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const TASK_RE = /^\[( |x|X)\]\s+/;
const INLINE_TOKEN_RE = /(~~([^~\n]+)~~)|(https?:\/\/[^\s<>)"]+)/g;

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += trimmed[i];
  }
  cells.push(current.trim());
  return cells;
}

function parseAlignments(separatorLine) {
  return splitTableRow(separatorLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
}

function parseInlineCellText(text) {
  const nodes = [];
  const tokenRe = /`([^`]+)`|\*\*([^*]+)\*\*|~~([^~]+)~~|\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    if (match[1] !== undefined) {
      nodes.push({ type: 'inlineCode', value: match[1] });
    } else if (match[2] !== undefined) {
      nodes.push({ type: 'strong', children: [{ type: 'text', value: match[2] }] });
    } else if (match[3] !== undefined) {
      nodes.push({ type: 'delete', data: { hName: 'del' }, children: [{ type: 'text', value: match[3] }] });
    } else if (match[4] !== undefined && match[5] !== undefined) {
      nodes.push({ type: 'link', url: match[5], children: [{ type: 'text', value: match[4] }] });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) nodes.push({ type: 'text', value: text.slice(lastIndex) });
  return nodes.length ? nodes : [{ type: 'text', value: '' }];
}

function buildTableNode(headerLine, sepLine, bodyLines) {
  const headers = splitTableRow(headerLine);
  const aligns = parseAlignments(sepLine);
  const colCount = headers.length;
  const makeCell = (tag, text, colIdx) => ({
    type: 'gfmTableCell',
    data: {
      hName: tag,
      hProperties: aligns[colIdx] ? { style: `text-align:${aligns[colIdx]}` } : {},
    },
    children: parseInlineCellText(text ?? ''),
  });

  const headRow = {
    type: 'gfmTableRow',
    data: { hName: 'tr' },
    children: headers.map((cell, idx) => makeCell('th', cell, idx)),
  };

  const bodyRows = bodyLines.map((line) => {
    const cells = splitTableRow(line);
    const padded = Array.from({ length: colCount }, (_, idx) => cells[idx] ?? '');
    return {
      type: 'gfmTableRow',
      data: { hName: 'tr' },
      children: padded.map((cell, idx) => makeCell('td', cell, idx)),
    };
  });

  return {
    type: 'gfmTable',
    data: { hName: 'table' },
    children: [
      { type: 'gfmTableHead', data: { hName: 'thead' }, children: [headRow] },
      ...(bodyRows.length ? [{ type: 'gfmTableBody', data: { hName: 'tbody' }, children: bodyRows }] : []),
    ],
  };
}

function extractRawParagraphText(node) {
  if (!Array.isArray(node.children)) return null;
  let result = '';
  for (const child of node.children) {
    if (child.type === 'text') result += child.value;
    else if (child.type === 'inlineCode') result += `\`${child.value}\``;
    else if (child.type === 'strong' && child.children?.every((c) => c.type === 'text')) {
      result += `**${child.children.map((c) => c.value).join('')}**`;
    } else if (child.type === 'break') result += '\n';
    else return null;
  }
  return result;
}

function tryConvertParagraphWithTables(node) {
  const raw = extractRawParagraphText(node);
  if (!raw || !raw.includes('|') || !raw.includes('\n')) return null;
  const lines = raw.split(/\r?\n/);
  const output = [];
  let buffer = [];

  const flushParagraph = () => {
    if (!buffer.length) return;
    output.push({ type: 'paragraph', children: [{ type: 'text', value: buffer.join('\n') }] });
    buffer = [];
  };

  let i = 0;
  let converted = false;
  while (i < lines.length) {
    if (
      i + 1 < lines.length &&
      lines[i].includes('|') &&
      TABLE_SEP_RE.test(lines[i + 1]) &&
      splitTableRow(lines[i]).length >= 2 &&
      splitTableRow(lines[i]).length === splitTableRow(lines[i + 1]).length
    ) {
      flushParagraph();
      const header = lines[i];
      const sep = lines[i + 1];
      i += 2;
      const body = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        body.push(lines[i]);
        i += 1;
      }
      output.push(buildTableNode(header, sep, body));
      converted = true;
      continue;
    }
    buffer.push(lines[i]);
    i += 1;
  }

  if (!converted) return null;
  flushParagraph();
  return output;
}

function transformInlineText(node) {
  const value = node.value;
  if (!value || (!value.includes('~~') && !value.includes('http://') && !value.includes('https://'))) return null;
  INLINE_TOKEN_RE.lastIndex = 0;
  const parts = [];
  let lastIndex = 0;
  let match;
  while ((match = INLINE_TOKEN_RE.exec(value)) !== null) {
    if (match.index > lastIndex) parts.push({ type: 'text', value: value.slice(lastIndex, match.index) });
    if (match[2] !== undefined) {
      parts.push({ type: 'delete', data: { hName: 'del' }, children: [{ type: 'text', value: match[2] }] });
    } else if (match[3] !== undefined) {
      let url = match[3];
      let trailing = '';
      while (/[.,;:!?)]$/.test(url)) {
        if (url.endsWith(')')) {
          const opens = (url.match(/\(/g) || []).length;
          const closes = (url.match(/\)/g) || []).length;
          if (closes <= opens) break;
        }
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
      parts.push({ type: 'link', url, children: [{ type: 'text', value: url }] });
      if (trailing) parts.push({ type: 'text', value: trailing });
    }
    lastIndex = match.index + match[0].length;
  }
  if (!parts.length) return null;
  if (lastIndex < value.length) parts.push({ type: 'text', value: value.slice(lastIndex) });
  return parts;
}

function transformTaskListItem(item) {
  const first = item.children?.[0];
  if (!first || first.type !== 'paragraph') return;
  const firstText = first.children?.[0];
  if (!firstText || firstText.type !== 'text') return;
  const match = TASK_RE.exec(firstText.value);
  if (!match) return;
  const checked = match[1].toLowerCase() === 'x';
  firstText.value = firstText.value.slice(match[0].length);
  item.data = { ...(item.data || {}), hProperties: { ...(item.data?.hProperties || {}), className: 'task-list-item' } };
  first.children.unshift({
    type: 'gfmCheckbox',
    data: {
      hName: 'input',
      hProperties: { type: 'checkbox', disabled: true, checked },
    },
  });
}

function walk(node, parentType = '') {
  if (!node || !Array.isArray(node.children)) return;
  const nextChildren = [];
  for (const child of node.children) {
    if (child.type === 'paragraph') {
      const tableNodes = tryConvertParagraphWithTables(child);
      if (tableNodes) {
        for (const t of tableNodes) {
          walk(t, node.type);
          nextChildren.push(t);
        }
        continue;
      }
    }
    if (child.type === 'listItem') {
      transformTaskListItem(child);
    }
    if (child.type === 'text' && parentType !== 'link') {
      const inlineNodes = transformInlineText(child);
      if (inlineNodes) {
        nextChildren.push(...inlineNodes);
        continue;
      }
    }
    walk(child, child.type);
    nextChildren.push(child);
  }
  node.children = nextChildren;
}

/**
 * Lightweight zero-dependency GFM remark plugin for react-markdown:
 * supports pipe tables (with column alignment), strikethrough, task lists, and autolinks.
 */
export function remarkGfmLite() {
  return (tree) => {
    walk(tree, 'root');
  };
}
