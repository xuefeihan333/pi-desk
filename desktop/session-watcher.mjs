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

  return {
    messages,
    sessionName,
    messageCount: messages.length,
  };
}

/**
 * Watches a Pi `.jsonl` session file with both fs.watch and a lightweight stat poll
 * fallback (reliable on Windows when another process appends to an open file).
 * Commits `lastSig` only after parsing succeeds; transient read failures are retried
 * up to `maxRetries` times per signature without log spam (#5).
 */
export function createSessionWatcher({
  filePath,
  onUpdate,
  onError = null,
  parse = parseSessionFile,
  debounceMs = 250,
  pollMs = 1500,
  retryDelayMs = 300,
  maxRetries = 3,
}) {
  let closed = false;
  let fsWatcher = null;
  let debounceTimer = null;
  let retryTimer = null;
  let lastCommittedSig = '';
  let failedSig = '';
  let failedCount = 0;
  let reportedErrorSig = '';

  const readSig = () => {
    try {
      const st = statSync(filePath);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return '';
    }
  };

  lastCommittedSig = readSig();

  const reportErrorOnce = (sig, err) => {
    if (!onError || reportedErrorSig === sig) return;
    reportedErrorSig = sig;
    try { onError(err); } catch {}
  };

  const attemptParse = (sig) => {
    if (closed) return;
    let parsed = null;
    try {
      parsed = parse(filePath);
    } catch (err) {
      reportErrorOnce(sig, err);
    }
    if (parsed) {
      lastCommittedSig = sig;
      failedSig = '';
      failedCount = 0;
      reportedErrorSig = '';
      onUpdate(parsed);
      return;
    }
    // Preserve lastCommittedSig so a transient read failure can be retried.
    if (failedSig !== sig) {
      failedSig = sig;
      failedCount = 1;
    } else {
      failedCount += 1;
    }
    if (failedCount <= maxRetries) {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        attemptParse(sig);
      }, retryDelayMs);
    } else {
      reportErrorOnce(sig, new Error(`Failed to parse session file after ${maxRetries} retries`));
    }
  };

  const triggerCheck = () => {
    if (closed) return;
    const sig = readSig();
    if (!sig || sig === lastCommittedSig) return;
    if (sig === failedSig && (retryTimer || failedCount > maxRetries)) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      attemptParse(sig);
    }, debounceMs);
  };

  try {
    fsWatcher = watch(filePath, { persistent: false }, () => triggerCheck());
    fsWatcher.on('error', (err) => reportErrorOnce('watch', err));
  } catch (err) {
    fsWatcher = null;
    reportErrorOnce('watch-init', err);
  }

  const pollTimer = setInterval(triggerCheck, pollMs);
  pollTimer.unref?.();

  return {
    stop() {
      if (closed) return;
      closed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(pollTimer);
      try {
        fsWatcher?.close();
      } catch {}
      fsWatcher = null;
    },
  };
}
