import { readFileSync, statSync, watch } from 'node:fs';

/**
 * Safely parses a Pi `.jsonl` session file on disk, tolerating a partially written
 * trailing line while an external Pi CLI process is actively appending to it.
 */
export function parseSessionFile(filePath) {
  let raw = '';
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split(/\r?\n/);
  const entries = [];
  const byId = new Map();
  let leafId = null;
  let sessionName = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      // Tolerate truncated line mid-write by external CLI
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    if (entry.type === 'session_info' && typeof entry.name === 'string' && entry.name.trim()) {
      sessionName = entry.name.trim();
    }
    entries.push(entry);
    if (typeof entry.id === 'string' && entry.id) {
      byId.set(entry.id, entry);
      leafId = entry.id;
    }
  }

  let orderedEntries = entries;
  if (leafId && byId.size > 0) {
    const branch = [];
    const seen = new Set();
    let cursor = byId.get(leafId);
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      branch.push(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    if (branch.length > 0) {
      branch.reverse();
      orderedEntries = branch;
    }
  }

  const messages = [];
  for (const entry of orderedEntries) {
    if (entry.type === 'message' && entry.message && typeof entry.message === 'object') {
      messages.push(entry.id && !entry.message.id ? { ...entry.message, id: entry.id } : entry.message);
    }
  }

  return {
    messages,
    sessionName,
    messageCount: messages.length,
  };
}

/**
 * Watches a Pi `.jsonl` session file with both fs.watch and a lightweight stat poll
 * fallback (reliable on Windows when another process appends to an open file).
 */
export function createSessionWatcher({ filePath, onUpdate, debounceMs = 250, pollMs = 1500 }) {
  let closed = false;
  let fsWatcher = null;
  let debounceTimer = null;
  let lastSig = '';

  const readSig = () => {
    try {
      const st = statSync(filePath);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return '';
    }
  };

  lastSig = readSig();

  const triggerCheck = () => {
    if (closed) return;
    const sig = readSig();
    if (!sig || sig === lastSig) return;
    lastSig = sig;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (closed) return;
      const parsed = parseSessionFile(filePath);
      if (parsed) onUpdate(parsed);
    }, debounceMs);
  };

  try {
    fsWatcher = watch(filePath, { persistent: false }, () => triggerCheck());
    fsWatcher.on('error', () => {});
  } catch {
    fsWatcher = null;
  }

  const pollTimer = setInterval(triggerCheck, pollMs);
  pollTimer.unref?.();

  return {
    stop() {
      if (closed) return;
      closed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      clearInterval(pollTimer);
      try {
        fsWatcher?.close();
      } catch {}
      fsWatcher = null;
    },
  };
}
