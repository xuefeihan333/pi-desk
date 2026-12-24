import { existsSync, readFileSync } from 'node:fs';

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

/**
 * Reconstructs the full active-branch transcript from a Pi `.jsonl` session file
 * when the branch contains at least one `compaction` entry.
 * Pi's `get_messages` RPC only returns post-compaction LLM context, which hides
 * earlier messages from users scrolling back to the start of a chat.
 * Returns `null` when the file has no compaction entry so uncompacted chats keep
 * using the live RPC output directly.
 */
export function readCompactedFullTranscript(sessionFile) {
  if (!sessionFile || typeof sessionFile !== 'string') return null;
  let raw = '';
  try {
    if (!existsSync(sessionFile)) return null;
    raw = readFileSync(sessionFile, 'utf8');
  } catch {
    return null;
  }
  if (!raw.includes('"compaction"')) return null;

  const lines = raw.split(/\r?\n/);
  const byId = new Map();
  let leafId = null;
  let hasCompaction = false;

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
    if (entry.type === 'compaction') hasCompaction = true;
    if (typeof entry.id === 'string' && entry.id) {
      byId.set(entry.id, entry);
      leafId = entry.id;
    }
  }
  if (!hasCompaction || !leafId || byId.size === 0) return null;

  const branch = [];
  const seen = new Set();
  let cursor = byId.get(leafId);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    branch.push(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
  }
  if (!branch.length) return null;
  branch.reverse();

  const messages = [];
  for (const entry of branch) {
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
    }
  }
  return messages.length ? messages : null;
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
 * When a session has been compacted, restores pre-compaction messages from the
 * `.jsonl` file alongside an inline compaction summary marker.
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
