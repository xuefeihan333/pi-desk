import {
  accessSync,
  constants,
  mkdirSync,
  realpathSync,
  statSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  unlinkSync,
  rmdirSync,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';

export class SessionLockError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SessionLockError';
  }
}

function lockPath(lockDir, sessionFile) {
  let real = resolve(sessionFile);
  try { real = realpathSync(real); } catch {}
  if (process.platform === 'win32') real = real.toLowerCase();
  return join(lockDir, `${createHash('sha256').update(real).digest('hex').slice(0, 24)}.lock`);
}
function readJsonSafe(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new SessionLockError(`无法读取会话锁：${path}`);
  }
}
function readGuardOwner(ownerFile) {
  try {
    const data = JSON.parse(readFileSync(ownerFile, 'utf8'));
    if (data && Number.isInteger(data.pid) && typeof data.token === 'string') return data;
    return null;
  } catch {
    return null;
  }
}
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

function tryRemoveGuard(guard, ownerFile, expectedToken = null) {
  if (expectedToken !== null) {
    const current = readGuardOwner(ownerFile);
    if (!current || current.token !== expectedToken) return false;
  }
  try { unlinkSync(ownerFile); } catch (err) { if (err.code !== 'ENOENT') return false; }
  try { rmdirSync(guard); return true; } catch (err) { return err.code === 'ENOENT'; }
}

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  if (ms > 0) Atomics.wait(SLEEP_BUF, 0, 0, ms);
}

/**
 * Short-lived exclusive directory mutex with crash-safe dead-PID recovery
 * and brief backoff retries for transient cross-process lock contention.
 * Never deletes a guard solely because of age — only when its recorded owner
 * PID is confirmed dead. If owner metadata is missing/unreadable (crash window
 * between mkdir and owner write), fails with an actionable diagnostic message.
 */
function guarded(path, run, { pid = process.pid, isAlive = pidAlive, retryDelaysMs = [20, 40, 50] } = {}) {
  const guard = `${path}.guard`;
  const ownerFile = join(guard, 'owner.json');
  const guardToken = randomUUID();
  let acquired = false;
  const maxAttempts = retryDelaysMs.length + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      mkdirSync(guard);
      acquired = true;
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existingOwner = readGuardOwner(ownerFile);
      if (existingOwner && !isAlive(existingOwner.pid)) {
        // Owner process is confirmed dead; safely clear stale guard and retry immediately.
        tryRemoveGuard(guard, ownerFile, existingOwner.token);
        continue;
      }
      if (attempt < retryDelaysMs.length) {
        sleepSync(retryDelaysMs[attempt]);
        continue;
      }
      if (existingOwner) {
        throw new SessionLockError(
          `会话锁正在被进程 ${existingOwner.pid} 处理，请稍后重试。若确认已无响应，请检查：${guard}`,
        );
      }
      throw new SessionLockError(
        `检测到未完成的会话锁目录（可能因异常崩溃遗留）。请确认没有其他 PI Desk 正在运行后手动删除：${guard}`,
      );
    }
  }

  if (!acquired) {
    throw new SessionLockError(`会话锁正在处理，请稍后重试。若持续失败，请检查：${guard}`);
  }

  try {
    writeFileSync(ownerFile, JSON.stringify({ pid, token: guardToken, at: Date.now() }), 'utf8');
  } catch (error) {
    try { rmdirSync(guard); } catch {}
    throw error;
  }

  try {
    return run();
  } finally {
    tryRemoveGuard(guard, ownerFile, guardToken);
  }
}

export function acquireSessionLock(lockDir, sessionFile, { owner = process.pid, label = '', isAlive = pidAlive } = {}) {
  if (!sessionFile) throw new SessionLockError('缺少会话文件路径');
  mkdirSync(lockDir, { recursive: true });
  const path = lockPath(lockDir, sessionFile);
  const token = randomUUID();
  guarded(
    path,
    () => {
      const holder = readJsonSafe(path);
      if (holder && !holder.releasedAt && isAlive(holder.pid)) {
        throw new SessionLockError(
          `该会话已被另一个 Pi 窗口占用（进程 ${holder.pid}${holder.label ? ` · ${holder.label}` : ''}）。先关闭那个窗口，或在那边交接。`,
        );
      }
      if (holder) unlinkSync(path);
      const handle = openSync(path, 'wx');
      try {
        writeFileSync(handle, JSON.stringify({ sessionFile, pid: owner, label, token, at: Date.now() }));
      } finally {
        closeSync(handle);
      }
    },
    { pid: owner, isAlive },
  );
  let released = false;
  return {
    path,
    sessionFile: resolve(sessionFile),
    release() {
      if (released) return;
      guarded(
        path,
        () => {
          if (readJsonSafe(path)?.token === token) unlinkSync(path);
        },
        { pid: owner, isAlive },
      );
      released = true;
    },
  };
}

export function isSessionFileReadable(sessionFile) {
  try {
    accessSync(sessionFile, constants.R_OK);
    return statSync(sessionFile).isFile();
  } catch {
    return false;
  }
}
