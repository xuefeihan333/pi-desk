import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { createLineReader, assertPendingRoom, DEFAULT_MAX_PENDING } from './safe-lines.mjs';

/**
 * Harbor 的 CLI 桥。相比原版补了两处 pi-gpui 的做法：
 *
 * 1. 单行有长度上限，超限按“畸形”处理并告知界面，宿主 buffer 不会无限增长。
 * 2. 解析失败的行和超时后才到的响应都作为事件上报，不再只留一行日志。
 */
export class CliBridge extends EventEmitter {
  constructor(runtime, { maxPending = DEFAULT_MAX_PENDING, maxLineLength } = {}) {
    super();
    this.runtime = runtime;
    this.pending = new Map();
    this.counter = 0;
    this.child = null;
    this.maxPending = maxPending;
    this.maxLineLength = maxLineLength;
  }

  start(cwd, args = []) {
    if (this.child) throw new Error('CLI already running');
    const child = spawn(this.runtime.nodePath, [this.runtime.cliPath, '--mode', 'rpc', ...args], {
      cwd,
      env: { ...process.env, PI_CODING_AGENT_DIR: this.runtime.agentDir, PI_MANAGED_INSTALL_ROOT: this.runtime.managedRoot },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;

    const reader = createLineReader({
      maxLineLength: this.maxLineLength,
      onRecord: record => this.receive(record),
      onMalformed: line => this.diagnose('malformed', line),
      onOversized: length => this.diagnose('oversized', `单行消息 ${length} 字节，超过上限已跳过`),
    });

    const stderrDecoder = new StringDecoder('utf8');
    child.stdout.on('data', chunk => reader.push(chunk));
    child.stdout.on('end', () => reader.end());
    child.stderr.on('data', chunk => this.emit('diagnostic', stderrDecoder.write(chunk).slice(-3000)));
    child.stderr.on('end', () => {
      const tail = stderrDecoder.end();
      if (tail) this.emit('diagnostic', tail.slice(-3000));
    });
    child.stdin.on('error', () => {});

    const fail = error => {
      if (this.child !== child) return;
      this.child = null;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); }
      this.pending.clear();
      this.emit('disconnected', error.message);
    };
    child.once('error', fail);
    child.once('exit', (code, signal) => fail(new Error(`本地 CLI 已退出 (${code ?? signal})`)));
  }

  /** 畸形或超长消息作为事件上报，界面可显示“有 N 条无法读取的输出”。 */
  diagnose(kind, detail) {
    this.emit('event', { type: 'harbor_diagnostic', kind, detail: String(detail).slice(0, 4000) });
  }

  receive(record) {
    if (record.type === 'response') {
      const p = this.pending.get(record.id);
      if (!p) {
        // 超时之后才到的响应：记下来，不静默丢弃。
        this.emit('event', { type: 'harbor_late_response', id: record.id, command: record.command });
        return;
      }
      clearTimeout(p.timer);
      this.pending.delete(record.id);
      record.success ? p.resolve(record.data) : p.reject(new Error(record.error || 'CLI command failed'));
      return;
    }
    this.emit('event', record);
  }

  write(record) {
    if (!this.child || this.child.stdin.destroyed) return Promise.reject(new Error('CLI 尚未连接'));
    return new Promise((resolve, reject) =>
      this.child.stdin.write(JSON.stringify(record) + '\n', e => (e ? reject(e) : resolve()))
    );
  }

  request(type, value = {}, timeout = 120000) {
    const id = `harbor-${++this.counter}`;
    return new Promise((resolve, reject) => {
      try { assertPendingRoom(this.pending, this.maxPending); }
      catch (error) { return reject(error); }
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CLI 响应超时：${type}`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ ...value, type, id }).catch(error => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  forceKillTree(child) {
    if (process.platform === 'win32' && child.pid) {
      try {
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.unref?.();
      } catch {}
    }
    try { child.kill('SIGKILL'); } catch {}
  }

  async stop({ immediate = false } = {}) {
    const child = this.child;
    if (!child) return;
    if (child.exitCode !== null || child.killed) {
      this.child = null;
      return;
    }
    const done = new Promise(resolve => child.once('exit', resolve));
    if (immediate) {
      try { child.stdin.destroy(); } catch {}
      this.forceKillTree(child);
      await Promise.race([done, new Promise(resolve => setTimeout(resolve, 300))]);
    } else {
      try { child.stdin.end(); } catch {}
      const timer = setTimeout(() => {
        this.forceKillTree(child);
      }, 1500);
      await Promise.race([done, new Promise(resolve => setTimeout(resolve, 2200))]);
      clearTimeout(timer);
    }
    if (this.child === child) this.child = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('CLI 已停止'));
    }
    this.pending.clear();
  }
}
