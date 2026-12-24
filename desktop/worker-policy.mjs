export const DEFAULT_MAX_IDLE_WORKERS = 3;
export const DEFAULT_SESSION_CACHE_TTL_MS = 30000;
export const DEFAULT_MAX_RECENT_WORKSPACES = 6;

/**
 * Selects idle background workers that can be safely stopped when total idle
 * workers exceed `maxIdleWorkers`. Active, busy, recovering, or prompt-waiting
 * workers are never evicted.
 */
export function selectEvictableWorkers(workers, { activeKey, maxIdleWorkers = DEFAULT_MAX_IDLE_WORKERS } = {}) {
  const candidates = [];
  for (const worker of workers) {
    if (!worker || worker.key === activeKey) continue;
    if (worker.busy || worker.resumeTask) continue;
    if (worker.requests && worker.requests.size > 0) continue;
    if (worker.connection === 'connecting' || worker.connection === 'reconnecting') continue;
    if (worker.resourcePrompt) continue;
    candidates.push(worker);
  }
  if (candidates.length <= maxIdleWorkers) return [];
  candidates.sort((a, b) => (a.lastActiveAt || 0) - (b.lastActiveAt || 0));
  return candidates.slice(0, candidates.length - maxIdleWorkers);
}

/**
 * In-memory TTL + in-flight deduplication cache for Pi CLI session listing,
 * avoiding repeated cold Node subprocess spawns during rapid UI events.
 */
export function createSessionCache({ ttlMs = DEFAULT_SESSION_CACHE_TTL_MS, now = Date.now } = {}) {
  let cachedKey = '';
  let cachedAt = 0;
  let cachedValue = null;
  let inflightKey = '';
  let inflightPromise = null;

  return {
    async get(cacheKey, loader, { force = false } = {}) {
      const currentTime = now();
      if (!force && cachedValue !== null && cachedKey === cacheKey && currentTime - cachedAt < ttlMs) {
        return cachedValue;
      }
      if (!force && inflightPromise && inflightKey === cacheKey) {
        return inflightPromise;
      }
      inflightKey = cacheKey;
      const promise = Promise.resolve()
        .then(() => loader())
        .then((value) => {
          cachedKey = cacheKey;
          cachedAt = now();
          cachedValue = value;
          if (inflightPromise === promise) {
            inflightPromise = null;
            inflightKey = '';
          }
          return value;
        })
        .catch((error) => {
          if (inflightPromise === promise) {
            inflightPromise = null;
            inflightKey = '';
          }
          throw error;
        });
      inflightPromise = promise;
      return promise;
    },
    invalidate() {
      cachedKey = '';
      cachedAt = 0;
      cachedValue = null;
    },
  };
}

export function isExternalHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function recordRecentWorkspace(
  existing,
  nextPath,
  { limit, max = DEFAULT_MAX_RECENT_WORKSPACES, platform = process.platform, caseInsensitive = platform === 'win32' } = {},
) {
  const cap = Number.isFinite(limit) ? limit : max;
  const clean = String(nextPath || '').trim();
  if (!clean) return Array.isArray(existing) ? existing.slice(0, cap) : [];
  const norm = (value) => (caseInsensitive ? value.toLowerCase() : value);
  const target = norm(clean);
  const filtered = (Array.isArray(existing) ? existing : []).filter(
    (item) => typeof item === 'string' && item.trim() && norm(item.trim()) !== target,
  );
  return [clean, ...filtered].slice(0, cap);
}

export function sanitizeWindowBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return { width: 1320, height: 900, maximized: false };
  const width = Number(bounds.width);
  const height = Number(bounds.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return { width: 1320, height: 900, maximized: false };
  const clampedWidth = Math.max(760, Math.min(3840, Math.round(width)));
  const clampedHeight = Math.max(580, Math.min(2160, Math.round(height)));
  const x = Number.isFinite(Number(bounds.x)) ? Math.round(Number(bounds.x)) : undefined;
  const y = Number.isFinite(Number(bounds.y)) ? Math.round(Number(bounds.y)) : undefined;
  return {
    width: clampedWidth,
    height: clampedHeight,
    ...(x !== undefined && y !== undefined ? { x, y } : {}),
    maximized: Boolean(bounds.maximized),
  };
}

/**
 * Lock-first transactional session switch for an idle worker (#1).
 * Acquires the target session lock BEFORE sending switch_session RPC so lock
 * conflicts never mutate the idle worker or its CLI session. Releases the old
 * lock only after the RPC succeeds and local state commits.
 */
export async function switchWorkerSessionTx({
  worker,
  targetFile,
  acquireLock,
  switchRpc,
  onCommitted,
  onPublish,
}) {
  let targetLock = null;
  targetLock = acquireLock(targetFile);
  let switched = false;
  try {
    const res = await switchRpc();
    if (res?.cancelled) {
      targetLock?.release();
      return { reused: true, cancelled: true, snapshot: await onPublish() };
    }
    switched = true;
    const previousLock = worker.lock;
    worker.lock = targetLock;
    worker.sessionFile = targetFile;
    targetLock = null;
    previousLock?.release();
    await onCommitted?.(worker);
    return { reused: true, cancelled: false, snapshot: await onPublish({ refreshMessages: true }) };
  } catch (error) {
    if (!switched) {
      targetLock?.release();
      return { reused: false, error };
    }
    // RPC already switched the CLI session; keep local lock/sessionFile aligned with CLI.
    throw error;
  }
}

/**
 * Deduplicates worker descriptors pointing to the same session file so a single
 * PI Desk process never spawns two competing workers against its own session lock.
 * Prefers entries matching `preferredKey` or having unfinished work (`busy`/`resumeTask`).
 */
export function dedupeWorkersBySession(entries = [], { normalizePath = (p) => String(p || '').toLowerCase(), preferredKey = '' } = {}) {
  const chosen = new Map();
  const score = (item) =>
    (item.connection === 'connected' ? 10 : item.connection === 'connecting' ? 6 : 0) +
    (preferredKey && (item.key === preferredKey || item.sessionFile === preferredKey) ? 4 : 0) +
    (item.busy || item.resumeTask ? 1 : 0);
  for (const item of entries || []) {
    if (!item?.sessionFile) continue;
    const norm = normalizePath(item.sessionFile);
    const prev = chosen.get(norm);
    if (!prev || score(item) > score(prev)) {
      chosen.set(norm, item);
    }
  }
  return [...chosen.values()];
}

/**
 * Mutex-protected resume submission (#3).
 * Prevents concurrent duplicate prompts and only clears pendingResume/resumeTask
 * AFTER the CLI accepts the prompt; restores pending state on failure/disconnect.
 */
export async function executeResumeTaskTx({ worker, sendPrompt, save, publishSnapshot }) {
  if (worker.connection !== 'connected') throw new Error('当前会话尚未连接');
  if (worker.busy) throw new Error('当前会话正在运行');
  if (worker.resuming) throw new Error('正在恢复任务，请稍候');
  worker.resuming = true;
  const prevPending = Boolean(worker.pendingResume);
  const prevResumeTask = Boolean(worker.resumeTask);
  let accepted = false;
  try {
    await sendPrompt();
    accepted = true;
    worker.pendingResume = false;
    worker.resumeTask = false;
    save?.();
  } catch (error) {
    if (!accepted) {
      worker.pendingResume = prevPending || true;
      worker.resumeTask = prevResumeTask || true;
      save?.();
      worker.resuming = false;
      throw error;
    }
    // Prompt was already accepted by Pi; do not re-arm pendingResume if save() fails.
    worker.resuming = false;
    throw error;
  }
  try {
    return await publishSnapshot();
  } finally {
    worker.resuming = false;
  }
}

export const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;

/**
 * Runs a spawned child process with a strict stdout+stderr byte cap, timeout,
 * and single-settle guard so error/close/timeout never double-resolve (#6).
 */
export function runBoundedChildProcess(
  child,
  { timeoutMs = 20000, maxBytes = DEFAULT_MAX_OUTPUT_BYTES, stdinText = null, timeoutError = '操作超时', overflowError = '子进程输出超出限制' } = {},
) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let totalBytes = 0;
    const stdoutChunks = [];
    const stderrChunks = [];

    const cleanup = () => {
      clearTimeout(timer);
      child.stdout?.removeListener('data', onStdout);
      child.stderr?.removeListener('data', onStderr);
      child.removeListener('error', onError);
      child.removeListener('close', onClose);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(err);
    };

    const succeed = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise(value);
    };

    const onStdout = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        try { child.kill('SIGKILL'); } catch {}
        fail(new Error(overflowError));
        return;
      }
      stdoutChunks.push(buf);
    };

    const onStderr = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        try { child.kill('SIGKILL'); } catch {}
        fail(new Error(overflowError));
        return;
      }
      stderrChunks.push(buf);
    };

    const onError = (err) => fail(err);

    const onClose = (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code !== 0) {
        fail(new Error(stderr.trim() || `Pi 退出 (${code})`));
        return;
      }
      succeed({ stdout, stderr, code });
    };

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      fail(new Error(timeoutError));
    }, timeoutMs);

    child.stdout?.on('data', onStdout);
    child.stderr?.on('data', onStderr);
    child.once('error', onError);
    child.once('close', onClose);

    if (stdinText !== null && child.stdin) {
      child.stdin.end(stdinText, 'utf8');
    }
  });
}
