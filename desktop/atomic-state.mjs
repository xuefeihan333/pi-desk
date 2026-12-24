import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * 崩溃安全的 JSON 状态文件。
 *
 * 移植自 pi-gui 的 `electron/persistence/atomic-file-write.ts`：
 *
 * - 同一路径的写入串行执行，两次保存不会交错。
 * - 先写临时文件、fsync、再 rename 就位，最后 fsync 目录。崩溃后只会留下
 *   旧文件或新文件，不会出现写了一半的文件。
 * - 被替换的旧文件降级为 `.bak`，供读取时回退。
 * - 解析失败的字节改名为 `.corrupt.<时间>`，绝不静默覆盖：在未恢复的损坏
 *   之上再次保存会抛错，而不是把证据抹掉。
 */

const queues = new Map();
let counter = 0;

function enqueue(filePath, run) {
  const previous = queues.get(filePath) ?? Promise.resolve();
  const next = previous.then(run, run);
  queues.set(filePath, next.catch(() => {}));
  return next;
}

function fsyncDirectory(filePath) {
  // Windows 无法对目录句柄 fsync；那里的 rename 本身已是持久的。
  let handle;
  try {
    handle = openSync(dirname(filePath), 'r');
    fsyncSync(handle);
  } catch {}
  finally { if (handle !== undefined) { try { closeSync(handle); } catch {} } }
}

function tempPath(filePath) {
  return `${filePath}.${process.pid}.${++counter}.tmp`;
}

function readExisting(filePath) {
  try { return { value: JSON.parse(readFileSync(filePath, 'utf8')) }; }
  catch { return {}; }
}

/** 同步写。Electron 的 save() 在事件回调里调用，用这个最贴合。 */
export function writeStateSync(filePath, value, { validate, backup = true } = {}) {
  const body = JSON.stringify(value, null, 2);
  mkdirSync(dirname(filePath), { recursive: true });
  if (validate) {
    const existing = readState(filePath);
    if (existing.corrupted && !existing.recovered) throw new Error(`拒绝覆盖已损坏的状态文件：${filePath}。请先修复或恢复它。`);
    if (existing.value !== undefined) validate(existing.value);
  }
  const temp = tempPath(filePath);
  let handle;
  try {
    handle = openSync(temp, 'wx');
    writeSync(handle, body, undefined, 'utf8');
    fsyncSync(handle);
    closeSync(handle);
    handle = undefined;
  } catch (error) {
    if (handle !== undefined) { try { closeSync(handle); } catch {} }
    try { unlinkSync(temp); } catch {}
    throw error;
  }
  if (backup && existsSync(filePath)) {
    try { renameSync(filePath, `${filePath}.bak`); }
    catch (error) { try { unlinkSync(temp); } catch {} throw error; }
  }
  try { renameSync(temp, filePath); }
  catch (error) { try { unlinkSync(temp); } catch {} throw error; }
  fsyncDirectory(filePath);
  return filePath;
}

/** 异步写，同路径的调用按到达顺序串行执行。 */
export function writeState(filePath, value, options) {
  return enqueue(filePath, async () => writeStateSync(filePath, value, options));
}

/**
 * 读取状态，必要时回退到 `.bak`。损坏会被报告而不是隐藏：无法读取的文件
 * 改名为 `.corrupt.<时间>`，保证下一次保存不会悄悄把问题掩盖掉。
 */
export function readState(filePath) {
  const live = readExisting(filePath);
  if (live.value !== undefined) return { value: live.value, corrupted: false, recovered: false };
  const backup = readExisting(`${filePath}.bak`);
  if (backup.value !== undefined) return { value: backup.value, corrupted: true, recovered: true };
  if (!existsSync(filePath) && !existsSync(`${filePath}.bak`)) return { value: undefined, corrupted: false, recovered: false };
  const quarantine = `${filePath}.corrupt.${new Date().toISOString().replace(/[:.]/g, '-')}`;
  try { renameSync(filePath, quarantine); } catch {}
  return { value: undefined, corrupted: true, recovered: false, quarantine };
}
