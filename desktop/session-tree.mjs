import { readFileSync } from 'node:fs';

function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join(' ');
  }
  return '';
}

function shorten(text, limit = 72) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > limit ? `${clean.slice(0, limit - 1).trim()}…` : clean;
}

/**
 * Reads the active branch entry IDs and current leaf ID from a Pi `.jsonl` session file.
 */
export function readActiveBranchState(filePath) {
  const activeIds = new Set();
  let currentLeafId = '';
  if (!filePath) return { activeIds, currentLeafId };
  let raw = '';
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return { activeIds, currentLeafId };
  }
  const byId = new Map();
  let lastId = '';
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (entry && typeof entry.id === 'string' && entry.id) {
      byId.set(entry.id, entry);
      lastId = entry.id;
    }
  }
  currentLeafId = lastId;
  let cursor = byId.get(lastId);
  while (cursor && !activeIds.has(cursor.id)) {
    activeIds.add(cursor.id);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
  }
  return { activeIds, currentLeafId };
}

function isDisplayableEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.type === 'compaction') {
    return {
      role: 'compaction',
      text: shorten(entry.summary || '上下文压缩节点', 64),
    };
  }
  if (entry.type === 'message' && entry.message) {
    const role = entry.message.role;
    if (role === 'user') {
      const text = shorten(extractText(entry.message.content));
      if (!text) return null;
      return { role: 'user', text };
    }
    if (role === 'assistant') {
      const text = shorten(extractText(entry.message.content));
      if (!text) return null;
      return { role: 'assistant', text };
    }
  }
  return null;
}

/**
 * Collapses non-display metadata entries (`model_change`, `toolResult`, etc.) from Pi's
 * `get_tree` result and produces a clean flat list where depth increments only at real fork points.
 */
export function flattenBranchTree(roots = [], { activeIds = new Set(), currentLeafId = '' } = {}) {
  const nodes = [];
  const activeSet = activeIds instanceof Set ? activeIds : new Set(activeIds || []);

  // Collect the nearest displayable child nodes beneath a hidden entry.
  function collectVisibleChildren(rawChildren) {
    const out = [];
    for (const child of rawChildren || []) {
      const info = isDisplayableEntry(child?.entry);
      if (info) {
        out.push({ raw: child, info });
      } else {
        out.push(...collectVisibleChildren(child?.children));
      }
    }
    return out;
  }

  function hasActiveDescendant(rawNode) {
    if (!rawNode?.entry?.id) return false;
    if (activeSet.has(rawNode.entry.id)) return true;
    return (rawNode.children || []).some(hasActiveDescendant);
  }

  let latestActiveVisibleId = '';

  function visit(rawNode, info, depth) {
    const id = rawNode.entry.id;
    const isActive = activeSet.has(id) || (rawNode.children || []).some((c) => !isDisplayableEntry(c?.entry) && hasActiveDescendant(c));
    const visibleChildren = collectVisibleChildren(rawNode.children);
    const isForkPoint = visibleChildren.length > 1;
    const node = {
      id,
      role: info.role,
      text: info.text,
      timestamp: rawNode.entry.timestamp || '',
      depth,
      isForkPoint,
      isActive,
      isCurrent: id === currentLeafId,
      label: typeof rawNode.label === 'string' ? rawNode.label : '',
    };
    if (isActive) latestActiveVisibleId = id;
    nodes.push(node);
    const nextDepth = isForkPoint ? Math.min(depth + 1, 6) : depth;
    for (const child of visibleChildren) {
      visit(child.raw, child.info, nextDepth);
    }
  }

  const topLevel = collectVisibleChildren(roots);
  for (const item of topLevel) {
    visit(item.raw, item.info, 0);
  }

  if (latestActiveVisibleId && !nodes.some((n) => n.isCurrent)) {
    const target = nodes.find((n) => n.id === latestActiveVisibleId);
    if (target) target.isCurrent = true;
  }

  return nodes;
}
