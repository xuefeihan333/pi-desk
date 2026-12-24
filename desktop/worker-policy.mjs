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
