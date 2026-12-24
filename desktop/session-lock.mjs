import { accessSync, constants, mkdirSync, realpathSync, statSync, readFileSync, writeFileSync, openSync, closeSync, unlinkSync, rmdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';

export class SessionLockError extends Error {}

function lockPath(lockDir, sessionFile) {
  let real = resolve(sessionFile);
  try { real = realpathSync(real); } catch {}
  if (process.platform === 'win32') real = real.toLowerCase();
  return join(lockDir, `${createHash('sha256').update(real).digest('hex').slice(0, 24)}.lock`);
}
function readOwner(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw new SessionLockError(`无法读取会话锁：${path}`); }
}
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

// A short-lived exclusive directory serializes inspection, stale-owner takeover,
// and release. Never guess that an interrupted guard is safe to delete.
function guarded(path, run) {
  const guard = `${path}.guard`;
  try { mkdirSync(guard); }
  catch (error) {
    if (error.code === 'EEXIST') throw new SessionLockError(`会话锁正在处理，请稍后重试：${guard}`);
    throw error;
  }
  try { return run(); } finally { rmdirSync(guard); }
}

export function acquireSessionLock(lockDir, sessionFile, { owner = process.pid, label = '' } = {}) {
  if (!sessionFile) throw new SessionLockError('缺少会话文件路径');
  mkdirSync(lockDir, { recursive: true });
  const path = lockPath(lockDir, sessionFile);
  const token = randomUUID();
  guarded(path, () => {
    const holder = readOwner(path);
    if (holder && !holder.releasedAt && pidAlive(holder.pid)) {
      throw new SessionLockError(`该会话已被另一个 Pi 窗口占用（进程 ${holder.pid}${holder.label ? ` · ${holder.label}` : ''}）。先关闭那个窗口，或在那边交接。`);
    }
    if (holder) unlinkSync(path);
    const handle = openSync(path, 'wx');
    try { writeFileSync(handle, JSON.stringify({ sessionFile, pid: owner, label, token, at: Date.now() })); }
    finally { closeSync(handle); }
  });
  let released = false;
  return { path, release() {
    if (released) return;
    guarded(path, () => { if (readOwner(path)?.token === token) unlinkSync(path); });
    released = true;
  } };
}

export function isSessionFileReadable(sessionFile) {
  try { accessSync(sessionFile, constants.R_OK); return statSync(sessionFile).isFile(); }
  catch { return false; }
}
