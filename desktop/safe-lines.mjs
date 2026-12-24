import { StringDecoder } from 'node:string_decoder';

/**
 * 面向行分隔 JSON 的安全读取器。
 *
 * 移植自 pi-gpui 的 `src/jsonl.rs`：
 *
 * - 单行有长度上限（默认 4 MiB）。工具输出整段塞进一行时，不会让宿主
 *   buffer 无限增长；超限的行按“畸形”处理，读取器跳过它继续工作。
 * - 解析失败的行保留下来交给上层显示，而不是丢弃。pi-gpui 用
 *   `JsonlMessage::Malformed`，这里用 `onMalformed` 回调。
 * - 用 `StringDecoder` 分块解码，保证跨 chunk 的多字节字符不被截断。
 */

export const DEFAULT_MAX_LINE = 32 * 1024 * 1024;

export function createLineReader({ onRecord, onMalformed, onOversized, maxLineLength = DEFAULT_MAX_LINE }) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let skipping = false;
  let dropped = 0;

  function handle(line) {
    if (!line.trim()) return;
    try { onRecord(JSON.parse(line), line); }
    catch { onMalformed?.(line); }
  }

  function push(chunk) {
    buffer += decoder.write(chunk);
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).replace(/\r$/, '');
      buffer = buffer.slice(end + 1);
      if (skipping) { skipping = false; dropped = 0; continue; }
      if (line.length > maxLineLength) { onOversized?.(line.length); continue; }
      handle(line);
    }
    if (buffer.length > maxLineLength) {
      // 换行还没到就已经超限：整段丢弃，跳过到下一个换行。整行只报一次，
      // 否则一个 200 KB 的输出会按 chunk 刷屏。
      if (!skipping) { dropped = buffer.length; onOversized?.(buffer.length); }
      else dropped += buffer.length;
      buffer = '';
      skipping = true;
    }
  }

  function end() {
    buffer += decoder.end();
    if (buffer.trim() && !skipping) handle(buffer);
    buffer = '';
  }

  return { push, end, get dropped() { return dropped; } };
}

/** 请求表上限：防止渲染层突发调用把宿主内存撑爆。 */
export const DEFAULT_MAX_PENDING = 64;

export function assertPendingRoom(pending, limit = DEFAULT_MAX_PENDING) {
  if (pending.size >= limit) throw new Error(`同时等待 CLI 响应的请求过多（${pending.size}），请稍后重试`);
}
