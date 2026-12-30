import { statSync, watch } from 'node:fs';
import { projectSessionBranchEntries, readSessionSnapshot } from './messages.mjs';

/**
 * Safely parses a Pi `.jsonl` session file on disk via the shared incremental byte-offset
 * reader, tolerating a partially written trailing line while an external Pi CLI appends.
 */
export function parseSessionFile(filePath) {
  const snapshot = readSessionSnapshot(filePath);
  if (!snapshot) return null;
  const orderedEntries = snapshot.branch.length > 0 ? snapshot.branch : snapshot.allEntries;
  const messages = projectSessionBranchEntries(orderedEntries);
  return {
    messages,
    sessionName: snapshot.sessionName,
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
      debounceTimer = null;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      clearInterval(pollTimer);
      try {
        fsWatcher?.close();
      } catch {}
      fsWatcher = null;
    },
  };
}
