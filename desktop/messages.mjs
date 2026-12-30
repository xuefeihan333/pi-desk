import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';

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

const INDEX_CACHE_LIMIT = 12;
const HEAD_FINGERPRINT_BYTES = 256;
const sessionIndexCache = new Map();
const compactTranscriptCache = new Map();

function readFileRange(fd, start, length) {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(length);
  let total = 0;
  while (total < length) {
    const read = readSync(fd, buf, total, length - total, start + total);
    if (read <= 0) break;
    total += read;
  }
  return total === length ? buf : buf.subarray(0, total);
}

function readHeadFingerprint(fd, size) {
  const len = Math.min(size, HEAD_FINGERPRINT_BYTES);
  if (len <= 0) return '';
  return readFileRange(fd, 0, len).toString('base64');
}

function touchCache(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > INDEX_CACHE_LIMIT) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function ingestLines(index, chunkText, { endsWithNewline }) {
  const combined = index.remainder + chunkText;
  if (!combined) return;
  const parts = combined.split(/\r?\n/);
  // If the file does not end with a newline, keep the final fragment in `remainder`
  // so a line mid-write by an external CLI is completed cleanly on the next append.
  // We still parse it speculatively if it is already valid JSON without losing offset accuracy.
  const trailingFragment = endsWithNewline ? '' : parts.pop() ?? '';

  for (const line of parts) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    if (entry.type === 'session_info' && typeof entry.name === 'string' && entry.name.trim()) {
      index.sessionName = entry.name.trim();
    }
    index.entries.push(entry);
    if (typeof entry.id === 'string' && entry.id) {
      index.byId.set(entry.id, entry);
      index.leafId = entry.id;
    }
  }

  index.remainder = trailingFragment;
  index.tailEntry = null;
  if (trailingFragment.trim()) {
    try {
      const candidate = JSON.parse(trailingFragment.trim());
      if (candidate && typeof candidate === 'object') {
        index.tailEntry = candidate;
      }
    } catch {
      // Partial JSON line; wait for the rest of the write.
    }
  }
}

function buildBranchEntries(index) {
  const hasTail = Boolean(index.tailEntry);
  const byId = hasTail ? new Map(index.byId) : index.byId;
  let leafId = index.leafId;
  let sessionName = index.sessionName;

  if (hasTail) {
    const tail = index.tailEntry;
    if (tail.type === 'session_info' && typeof tail.name === 'string' && tail.name.trim()) {
      sessionName = tail.name.trim();
    }
    if (typeof tail.id === 'string' && tail.id) {
      byId.set(tail.id, tail);
      leafId = tail.id;
    }
  }

  const branch = [];
  if (leafId && byId.size > 0) {
    const seen = new Set();
    let cursor = byId.get(leafId);
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      branch.push(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    branch.reverse();
  }

  return {
    branch,
    allEntries: hasTail ? [...index.entries, index.tailEntry] : index.entries,
    leafId: leafId || '',
    sessionName,
    byId,
  };
}

/**
 * Incrementally reads and indexes a Pi `.jsonl` session file by byte offset.
 * - Unchanged file (`size + mtimeMs`): instant cache hit.
 * - Appended file (`size > prev.offset` and matching head fingerprint): reads ONLY new bytes.
 * - Truncated/rewritten file: automatically resets and parses from byte 0.
 */
export function readSessionIndexIncremental(sessionFile) {
  if (!sessionFile || typeof sessionFile !== 'string') return null;
  const cacheKey = process.platform === 'win32' ? sessionFile.replaceAll('\\', '/').toLowerCase() : sessionFile;
  let st;
  try {
    if (!existsSync(sessionFile)) return null;
    st = statSync(sessionFile);
  } catch {
    return null;
  }

  const prev = sessionIndexCache.get(cacheKey);
  if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) {
    touchCache(sessionIndexCache, cacheKey, prev);
    return prev;
  }

  let fd;
  try {
    fd = openSync(sessionFile, 'r');
    const headSig = readHeadFingerprint(fd, st.size);
    const canAppend = Boolean(prev && st.size >= prev.offset && headSig === prev.headSig);

    const index = canAppend
      ? prev
      : {
          size: 0,
          mtimeMs: 0,
          headSig,
          offset: 0,
          remainder: '',
          tailEntry: null,
          entries: [],
          byId: new Map(),
          leafId: null,
          sessionName: '',
          version: (prev?.version || 0),
        };

    const readLen = st.size - index.offset;
    if (readLen > 0) {
      const buf = readFileRange(fd, index.offset, readLen);
      // Advance byte offset strictly past the last complete newline so a multi-byte
      // UTF-8 character or JSON line mid-write is never split across incremental reads.
      const lastNewline = buf.lastIndexOf(0x0a);
      if (lastNewline >= 0) {
        const completeText = buf.subarray(0, lastNewline + 1).toString('utf8');
        ingestLines(index, completeText, { endsWithNewline: true });
        index.offset += lastNewline + 1;
      }
      const trailingBuf = lastNewline >= 0 ? buf.subarray(lastNewline + 1) : buf;
      index.remainder = '';
      index.tailEntry = null;
      if (trailingBuf.length > 0) {
        const trailingText = trailingBuf.toString('utf8').trim();
        if (trailingText) {
          try {
            const candidate = JSON.parse(trailingText);
            if (candidate && typeof candidate === 'object') {
              index.tailEntry = candidate;
            }
          } catch {
            // Partial JSON line; offset stays before this fragment so the next append re-reads it cleanly.
          }
        }
      }
    }

    index.size = st.size;
    index.mtimeMs = st.mtimeMs;
    index.headSig = headSig;
    index.version += 1;
    touchCache(sessionIndexCache, cacheKey, index);
    return index;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

export function readSessionSnapshot(sessionFile) {
  const index = readSessionIndexIncremental(sessionFile);
  if (!index) return null;
  const view = buildBranchEntries(index);
  return {
    ...view,
    version: index.version,
  };
}

export function clearCompactedTranscriptCache() {
  sessionIndexCache.clear();
  compactTranscriptCache.clear();
}

/**
 * Reconstructs the full active-branch transcript from a Pi `.jsonl` session file
 * ONLY when the active branch itself contains at least one `compaction` entry.
 * Uses the shared incremental byte-offset index so appends on large files only parse
 * newly written bytes rather than re-reading the entire transcript.
 */
export function readCompactedFullTranscript(sessionFile) {
  const index = readSessionIndexIncremental(sessionFile);
  if (!index) return null;
  const cacheKey = process.platform === 'win32' ? sessionFile.replaceAll('\\', '/').toLowerCase() : sessionFile;

  const hit = compactTranscriptCache.get(cacheKey);
  if (hit && hit.version === index.version) {
    touchCache(compactTranscriptCache, cacheKey, hit);
    return hit.value;
  }

  const { branch } = buildBranchEntries(index);
  if (!branch.length || !branch.some((entry) => entry.type === 'compaction')) {
    touchCache(compactTranscriptCache, cacheKey, { version: index.version, value: null });
    return null;
  }

  const messages = projectSessionBranchEntries(branch);
  const value = messages.length ? messages : null;
  touchCache(compactTranscriptCache, cacheKey, { version: index.version, value });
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
 * state reports a different message count. Tracks `cache.version` so callers can
 * skip redundant multi-megabyte IPC clones when messages have not changed.
 * When the active branch has been compacted, restores pre-compaction messages
 * from the incremental `.jsonl` projection alongside inline compaction dividers.
 */
export async function readMessagesIfChanged(request, state, cache, { force = false } = {}) {
  const messageCount = Number.isSafeInteger(state?.messageCount) ? state.messageCount : undefined;
  if (!force && messageCount !== undefined && Array.isArray(cache.messages) && cache.messageCount === messageCount) {
    if (!Number.isInteger(cache.version)) cache.version = 1;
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
  cache.version = (Number.isInteger(cache.version) ? cache.version : 0) + 1;
  return messages;
}
