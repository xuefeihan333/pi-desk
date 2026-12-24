import { existsSync, readFileSync, statSync } from 'node:fs';

function extractUserMessageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  return '';
}

function applyContextEdit(messages, editEntry) {
  const targetId = editEntry?.targetId || editEntry?.entryId;
  if (!targetId) return;
  const idx = messages.findIndex((m) => m?.id === targetId);
  if (idx < 0) return;
  const nextContent =
    editEntry.content !== undefined
      ? editEntry.content
      : editEntry.replacement !== undefined
        ? editEntry.replacement
        : editEntry.message?.content;
  if (editEntry.deleted === true) {
    messages.splice(idx, 1);
    return;
  }
  if (nextContent !== undefined) {
    messages[idx] = { ...messages[idx], content: nextContent };
  }
}

/**
 * Shared Pi session active-branch projector supporting:
 * - `message`
 * - `compaction` (rendered as collapsible inline divider/summary)
 * - `custom_message` (visible extension messages when `display !== false`)
 * - `branch_summary`
 * - `context_edit` (updates/removes target messages in projected order)
 */
export function projectSessionBranchEntries(branchEntries) {
  const messages = [];
  for (const entry of branchEntries || []) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.type === 'compaction') {
      messages.push({
        role: 'compaction',
        id: entry.id || `compact-${messages.length}`,
        summary: typeof entry.summary === 'string' ? entry.summary : '',
        tokensBefore: Number.isFinite(entry.tokensBefore) ? entry.tokensBefore : undefined,
        timestamp: entry.timestamp,
      });
    } else if (entry.type === 'message' && entry.message && typeof entry.message === 'object') {
      messages.push(entry.id && !entry.message.id ? { ...entry.message, id: entry.id } : entry.message);
    } else if (entry.type === 'custom_message' && entry.display !== false) {
      messages.push({
        role: 'custom',
        id: entry.id || `custom-${messages.length}`,
        customType: entry.customType || 'custom_message',
        content: entry.content ?? '',
        timestamp: entry.timestamp,
      });
    } else if (entry.type === 'branch_summary' && typeof entry.summary === 'string' && entry.summary.trim()) {
      messages.push({
        role: 'custom',
        id: entry.id || `bsum-${messages.length}`,
        customType: 'branch_summary',
        content: entry.summary,
        timestamp: entry.timestamp,
      });
    } else if (entry.type === 'context_edit') {
      applyContextEdit(messages, entry);
    }
  }
  return messages;
}

const COMPACT_CACHE_LIMIT = 12;
const compactTranscriptCache = new Map();

function readCachedCompactEntry(sessionFile, sig) {
  const hit = compactTranscriptCache.get(sessionFile);
  if (!hit || hit.sig !== sig) return undefined;
  // Touch entry for simple LRU ordering
  compactTranscriptCache.delete(sessionFile);
  compactTranscriptCache.set(sessionFile, hit);
  return hit.value;
}

function writeCachedCompactEntry(sessionFile, sig, value) {
  compactTranscriptCache.delete(sessionFile);
  compactTranscriptCache.set(sessionFile, { sig, value });
  if (compactTranscriptCache.size > COMPACT_CACHE_LIMIT) {
    const oldestKey = compactTranscriptCache.keys().next().value;
    compactTranscriptCache.delete(oldestKey);
  }
}

export function clearCompactedTranscriptCache() {
  compactTranscriptCache.clear();
}

/**
 * Reconstructs the full active-branch transcript from a Pi `.jsonl` session file
 * ONLY when the active branch itself contains at least one `compaction` entry.
 * Cached by `filePath + size:mtimeMs` so unchanged large files avoid repeated
 * synchronous JSONL parsing on the main thread.
 */
export function readCompactedFullTranscript(sessionFile) {
  if (!sessionFile || typeof sessionFile !== 'string') return null;
  let sig = '';
  try {
    if (!existsSync(sessionFile)) return null;
    const st = statSync(sessionFile);
    sig = `${st.size}:${st.mtimeMs}`;
  } catch {
    return null;
  }

  const cached = readCachedCompactEntry(sessionFile, sig);
  if (cached !== undefined) return cached;

  let raw = '';
  try {
    raw = readFileSync(sessionFile, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split(/\r?\n/);
  const byId = new Map();
  let leafId = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.id === 'string' && entry.id) {
      byId.set(entry.id, entry);
      leafId = entry.id;
    }
  }
  if (!leafId || byId.size === 0) {
    writeCachedCompactEntry(sessionFile, sig, null);
    return null;
  }

  const branch = [];
  const seen = new Set();
  let cursor = byId.get(leafId);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    branch.push(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
  }
  if (!branch.length) {
    writeCachedCompactEntry(sessionFile, sig, null);
    return null;
  }
  branch.reverse();

  // Only substitute RPC output when the ACTIVE branch itself was compacted.
  if (!branch.some((entry) => entry.type === 'compaction')) {
    writeCachedCompactEntry(sessionFile, sig, null);
    return null;
  }

  const messages = projectSessionBranchEntries(branch);
  const value = messages.length ? messages : null;
  writeCachedCompactEntry(sessionFile, sig, value);
  return value;
}

/**
 * Attaches Pi session entry IDs returned by `get_fork_messages` onto user messages
 * so the renderer can offer "branch from here" on live RPC sessions, not just file-synced ones.
 */
export function attachForkEntryIds(messages, forkMessages) {
  if (!Array.isArray(messages) || !Array.isArray(forkMessages) || !forkMessages.length) {
    return messages;
  }
  const byText = new Map();
  for (const item of forkMessages) {
    if (!item?.entryId || typeof item.text !== 'string') continue;
    const key = item.text;
    const list = byText.get(key) || [];
    list.push(item.entryId);
    byText.set(key, list);
  }
  const used = new Map();
  return messages.map((message) => {
    if (message?.role !== 'user' || message.id) return message;
    const text = extractUserMessageText(message);
    const list = byText.get(text);
    if (!list?.length) return message;
    const idx = used.get(text) || 0;
    if (idx >= list.length) return message;
    used.set(text, idx + 1);
    return { ...message, id: list[idx] };
  });
}

/**
 * Keep the complete Pi transcript in memory and reload it only when the native
 * state reports a different message count. Model and thinking changes update
 * state without forcing another multi-megabyte get_messages response.
 * When the active branch has been compacted, restores pre-compaction messages
 * from the cached `.jsonl` projection alongside inline compaction dividers.
 */
export async function readMessagesIfChanged(request, state, cache, { force = false } = {}) {
  const messageCount = Number.isSafeInteger(state?.messageCount) ? state.messageCount : undefined;
  if (!force && messageCount !== undefined && Array.isArray(cache.messages) && cache.messageCount === messageCount) {
    return cache.messages;
  }

  const result = await request('get_messages');
  let messages = Array.isArray(result?.messages) ? result.messages : [];
  if (messages.some((message) => message?.role === 'user' && !message?.id)) {
    try {
      const forkResult = await request('get_fork_messages');
      messages = attachForkEntryIds(messages, forkResult?.messages);
    } catch {
      // Ignore if older Pi versions or mocked clients do not support get_fork_messages.
    }
  }
  const compactedFull = state?.sessionFile ? readCompactedFullTranscript(state.sessionFile) : null;
  if (compactedFull && compactedFull.length >= messages.length) {
    messages = compactedFull;
  }
  cache.messages = messages;
  cache.messageCount = messageCount;
  return messages;
}
