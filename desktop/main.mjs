import { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, screen } from 'electron';
import { writeFileSync, existsSync, mkdirSync, copyFileSync, watch, openSync, readSync, closeSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { resolveRuntime } from './runtime.mjs';
import { CliBridge } from './rpc.mjs';
import { SnapshotClock, RecoveryTimers, hasUnfinishedWork } from './state.mjs';
import { writeState, writeStateSync, readState } from './atomic-state.mjs';
import { acquireSessionLock } from './session-lock.mjs';
import { checkCompatibility, resolveRuntimeCompatibility } from './pi-compat.mjs';
import { createDiagnosticsLogger } from './diagnostics.mjs';
import {
  NODE_DOWNLOAD_URL,
  PI_SITE_URL,
  buildSetupInstallPlan,
  diagnoseEnvironment,
} from './setup.mjs';
import { normalizeActivation, parseActivationArgs } from './activation.mjs';
import { readMessagesIfChanged } from './messages.mjs';
import { sessionScriptPath } from './paths.mjs';
import { createSessionWatcher } from './session-watcher.mjs';
import { flattenBranchTree, readActiveBranchState } from './session-tree.mjs';
import {
  DEFAULT_MAX_IDLE_WORKERS,
  DEFAULT_MAX_RECENT_WORKSPACES,
  createSessionCache,
  dedupeWorkersBySession,
  executeResumeTaskTx,
  isExternalHttpUrl,
  recordRecentWorkspace,
  runBoundedChildProcess,
  sanitizeWindowBounds,
  selectEvictableWorkers,
  switchWorkerSessionTx,
} from './worker-policy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const exec = promisify(execFile);
const defaultProfile = join(app.getPath('appData'), 'Pi');
const legacyProfile = join(app.getPath('appData'), 'Harbor');
mkdirSync(defaultProfile, { recursive: true });
if (!existsSync(join(defaultProfile, 'desktop-state.json')) && existsSync(join(legacyProfile, 'desktop-state.json'))) {
  copyFileSync(join(legacyProfile, 'desktop-state.json'), join(defaultProfile, 'desktop-state.json'));
}
app.setPath('userData', process.env.HARBOR_PROFILE || defaultProfile);
app.setName('PI');
if (process.platform === 'win32') app.setAppUserModelId('com.pi.desktop-client');

const smokeMode = process.env.PI_SMOKE_TEST === '1';
const smokeReportPath = process.env.PI_SMOKE_REPORT || '';
const diagnostics = createDiagnosticsLogger({ logDir: join(app.getPath('userData'), 'logs') });
let fatalExiting = false;
process.on('uncaughtException', (error) => {
  diagnostics.write('error', 'main', `uncaughtException: ${error?.stack || error?.message || error}`);
  if (fatalExiting) return;
  fatalExiting = true;
  // Release owned session locks without persisting potentially inconsistent checkpoint state.
  try {
    for (const w of workers.values()) {
      try { w.lock?.release(); } catch {}
    }
  } catch {}
  try {
    dialog.showErrorBox(
      'PI Desk 遇到未捕获错误',
      `应用需要退出以避免状态异常。\n\n${error?.message || String(error)}\n\n诊断日志：${diagnostics.logPath}`,
    );
  } catch {}
  app.exit(1);
});
process.on('unhandledRejection', (reason) => {
  diagnostics.write('error', 'main', `unhandledRejection: ${reason?.stack || reason?.message || reason}`);
});

let pendingActivation = parseActivationArgs(process.argv.slice(1));
const additionalData = pendingActivation ? { harborActivation: pendingActivation } : {};
const singleInstance = app.requestSingleInstanceLock(additionalData);
if (!singleInstance) app.quit();

app.on('second-instance', (_event, commandLine, _workingDirectory, data) => {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  const activation = normalizeActivation(data?.harborActivation) || parseActivationArgs(commandLine.slice(1));
  if (!activation) return;
  void chooseWorkerSession(activation.sessionFile)
    .then((snapshot) =>
      send({
        type: 'harbor_active',
        sessionKey: snapshot.sessionKey,
        sessionFile: snapshot.state?.sessionFile || activation.sessionFile,
      }),
    )
    .catch((error) => dialog.showErrorBox('无法打开 PI 会话', error.message));
});

let window;
let cwd = process.env.PI_WORKSPACE || process.env.HARBOR_WORKSPACE || app.getPath('documents');
let activeKey;
let checkpoint = {};
let sessionFlags = {};
let stopping = false;
let runtime;
let booting;
let agentDirOverride = process.env.PI_CODING_AGENT_DIR || '';
let recentWorkspaces = [];
let windowBounds = null;
let themePreference = 'system';
let saveTimer = null;
let sessionsRootWatcher = null;
let sessionsRootWatchDir = '';
let sessionsRootDebounce = null;
let activeSetupChild = null;

function isDarkTheme(theme = themePreference) {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return nativeTheme.shouldUseDarkColors;
}

function resolveWindowBg(theme = themePreference) {
  return isDarkTheme(theme) ? '#161614' : '#FAF9F5';
}

function resolveTitleBarOverlay(theme = themePreference) {
  const dark = isDarkTheme(theme);
  return {
    color: '#00000000',
    symbolColor: dark ? '#D4CEC6' : '#3D3A34',
    height: 44,
  };
}

const workers = new Map();
const trustedWorkspaces = new Set();
const openingSessions = new Map();
const sessionCache = createSessionCache();

function buildTitleExcerpt(messages = []) {
  const lines = [];
  let total = 0;
  for (const msg of messages || []) {
    if (msg?.role !== 'user' && msg?.role !== 'assistant') continue;
    const text = displayMessageText(msg).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const snippet = text.length > 420 ? `${text.slice(0, 420)}…` : text;
    const prefix = msg.role === 'user' ? '用户：' : '助手：';
    const entry = `${prefix}${snippet}`;
    if (total + entry.length > 1400 && lines.length > 0) break;
    lines.push(entry);
    total += entry.length;
    if (lines.length >= 6) break;
  }
  return lines.join('\n');
}

function cleanGeneratedTitle(raw) {
  const firstLine = String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) || '';
  const cleaned = firstLine
    .replace(/^(标题|Title)\s*[:：]\s*/i, '')
    .replace(/^[「『“”"'`《【\[]+|[」』“”"'`》】\]]+$/g, '')
    .replace(/[。，、；：！？,.!?:;]+$/g, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > 28 ? `${cleaned.slice(0, 28).trim()}…` : cleaned;
}

async function generateSessionTitleWithPi(activeRuntime, { cwd: workCwd, model, messages }) {
  const excerpt = buildTitleExcerpt(messages);
  if (!excerpt) throw new Error('当前对话还没有可用于命名的内容');
  const systemPrompt =
    '你是一个对话标题生成器。根据下面的对话内容，生成一个准确、简洁的标题（中文6到14个字，英文3到6个词）。只输出标题本身，不要引号、句号、前缀或任何解释。';
  const modelArgs = model?.provider && model?.id ? ['--provider', model.provider, '--model', model.id] : [];
  const runOnce = async (extraArgs) => {
    const child = spawn(
      activeRuntime.nodePath,
      [
        activeRuntime.cliPath,
        '-p',
        '--no-session',
        '--no-tools',
        '--no-extensions',
        '--no-mcp',
        '--no-context-files',
        ...extraArgs,
        '--system-prompt',
        systemPrompt,
        ...modelArgs,
      ],
      {
        cwd: workCwd,
        env: { ...process.env, PI_CODING_AGENT_DIR: activeRuntime.agentDir },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    const { stdout } = await runBoundedChildProcess(child, {
      timeoutMs: 20000,
      stdinText: excerpt,
      timeoutError: '生成标题超时',
      overflowError: '标题子进程输出超出限制',
    });
    return cleanGeneratedTitle(stdout);
  };
  try {
    const name = await runOnce(['--thinking', 'off']);
    if (name) return name;
  } catch (err) {
    diagnostics.write('warn', 'title', `title gen with --thinking off failed: ${err?.message || err}`);
  }
  const fallbackName = await runOnce([]);
  if (!fallbackName) throw new Error('未能生成有效标题');
  return fallbackName;
}

function isPathInside(childPath, parentDir) {
  if (!childPath || !parentDir) return false;
  const rel = relative(resolve(parentDir), resolve(childPath));
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
}

function readSessionHeaderCwd(filePath) {
  let fd;
  try {
    fd = openSync(filePath, 'r');
    const buf = Buffer.alloc(4096);
    const bytes = readSync(fd, buf, 0, buf.length, 0);
    const chunk = buf.toString('utf8', 0, bytes);
    const nl = chunk.indexOf('\n');
    const firstLine = (nl >= 0 ? chunk.slice(0, nl) : chunk).trim();
    if (!firstLine) return '';
    const parsed = JSON.parse(firstLine);
    return typeof parsed?.cwd === 'string' ? parsed.cwd : '';
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function isValidSessionFile(filePath) {
  const file = resolve(filePath);
  if (!file.toLowerCase().endsWith('.jsonl')) return false;
  const activeRuntime = runtime || getRuntime();
  const sessionsRoot = join(activeRuntime.agentDir, 'sessions');
  if (isPathInside(file, sessionsRoot) && existsSync(file)) return true;
  if ([...workers.values()].some((w) => sameSessionPath(w.sessionFile, file))) return true;
  return false;
}

function sameSessionPath(a, b) {
  if (!a || !b) return false;
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function sessionKey(file) {
  const path = resolve(file);
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

function send(record) {
  if (window && !window.isDestroyed()) window.webContents.send('harbor:event', record);
}

function checkpointPath() {
  return join(app.getPath('userData'), 'desktop-state.json');
}

function buildCheckpointPayload() {
  return {
    ...checkpoint,
    sessionFlags,
    recentWorkspaces,
    theme: themePreference,
    ...(windowBounds ? { windowBounds } : {}),
    ...(agentDirOverride || runtime?.agentDir ? { agentDir: agentDirOverride || runtime.agentDir } : {}),
    cwd,
    activeSession: activeKey,
    workers: [...workers.values()].map((w) => ({
      key: w.key,
      sessionFile: w.sessionFile,
      cwd: w.cwd,
      busy: w.busy,
      resumeTask: w.resumeTask || false,
    })),
  };
}

function saveImmediate() {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeStateSync(checkpointPath(), buildCheckpointPayload(), { backup: true });
}

function save() {
  if (stopping) return;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    mkdirSync(app.getPath('userData'), { recursive: true });
    void writeState(checkpointPath(), buildCheckpointPayload(), { backup: true }).catch(() => {});
  }, 300);
}

function getRuntime() {
  if (!runtime) {
    const env = { ...process.env };
    if (agentDirOverride) env.PI_CODING_AGENT_DIR = agentDirOverride;
    runtime = resolveRuntime(env, { localAgentDir: agentDirOverride || undefined });
  }
  return runtime;
}

function stopSessionWatch(worker) {
  worker?.sessionWatcher?.stop?.();
  if (worker) worker.sessionWatcher = null;
}

function startSessionWatch(worker) {
  stopSessionWatch(worker);
  if (!worker?.sessionFile) return;
  worker.sessionWatcher = createSessionWatcher({
    filePath: worker.sessionFile,
    onError: (err) => {
      diagnostics.write('warn', `watcher:${worker.key}`, err?.message || String(err));
    },
    onUpdate: ({ messages, sessionName, messageCount }) => {
      if (workers.get(worker.key) !== worker || worker.connection !== 'closed') return;
      worker.messageCount = messageCount;
      if (sessionName) worker.title = sessionName;
      sessionCache.invalidate();
      send({
        type: 'harbor_file_sync',
        sessionKey: worker.key,
        sessionFile: worker.sessionFile,
        messages,
        sessionName,
        messageCount,
        updatedAt: Date.now(),
      });
      publishThreads();
    },
  });
}

async function stopWorker(worker, options) {
  stopSessionWatch(worker);
  worker.recovery.cancelAll();
  const bridge = worker.bridge;
  worker.bridge = undefined;
  await bridge?.stop(options);
  worker.lock?.release();
  worker.lock = null;
}

function evictIdleWorkers() {
  const evictable = selectEvictableWorkers(workers.values(), {
    activeKey,
    maxIdleWorkers: DEFAULT_MAX_IDLE_WORKERS,
  });
  if (!evictable.length) return;
  for (const worker of evictable) {
    workers.delete(worker.key);
    void stopWorker(worker).catch(() => {});
  }
  save();
  publishThreads();
}

function lockWorker(worker, file) {
  if (!file) {
    worker.lock?.release();
    worker.lock = null;
    worker.sessionFile = undefined;
    return;
  }
  const next = sessionKey(file);
  if (worker.lock && worker.lock.sessionFile && sessionKey(worker.lock.sessionFile) === next) {
    worker.sessionFile = resolve(file);
    return;
  }
  const lock = acquireSessionLock(join(runtime.agentDir, 'desktop-locks'), next, { label: `PI · ${worker.key}` });
  worker.lock?.release();
  worker.lock = lock;
  worker.sessionFile = resolve(file);
}

function getWorker(key = activeKey) {
  const w = workers.get(key);
  if (!w) throw new Error('该对话的本地 CLI 尚未启动');
  return w;
}

function displayMessageText(message) {
  return typeof message?.content === 'string'
    ? message.content
    : Array.isArray(message?.content)
      ? message.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join(' ')
      : '';
}

function serializeThread(w) {
  return {
    sessionKey: w.key,
    sessionFile: w.sessionFile,
    cwd: w.cwd,
    busy: w.busy,
    connection: w.connection,
    retryAt: w.retryAt,
    pendingResume: Boolean(w.pendingResume),
    hasPendingInput: w.requests.size > 0,
    title: w.title || '',
    messageCount: w.messageCount || 0,
  };
}

function serializeThreads() {
  return [...workers.values()].map(serializeThread);
}

function publishThreads() {
  send({
    type: 'harbor_threads',
    activeKey,
    threads: serializeThreads(),
  });
}

function compatibilitySnapshot(worker) {
  if (!runtime?.version) return null;
  return resolveRuntimeCompatibility(runtime.version, worker?.compatibilityState || {});
}

async function workerSnapshot(worker, { refreshMessages = false, knownMessagesVersion } = {}) {
  const owner = worker.bridge;
  const ticket = worker.clock.capture();
  if (!owner) throw new Error('会话已交接至 CLI，请关闭 CLI 后重新连接');
  worker.lastActiveAt = Date.now();
  const state = await owner.request('get_state');
  const messages = await readMessagesIfChanged(owner.request.bind(owner), state, worker.messageCache, {
    force: refreshMessages,
  });
  if (owner !== worker.bridge || !worker.clock.accept(ticket)) return null;
  lockWorker(worker, state.sessionFile || worker.sessionFile);
  worker.busy = Boolean(state.isStreaming || state.isCompacting);
  worker.title =
    state.sessionName || displayMessageText(messages.find((message) => message.role === 'user')).slice(0, 70) || '';
  worker.messageCount = state.messageCount ?? messages.length;
  save();
  const messagesVersion = Number.isInteger(worker.messageCache.version) ? worker.messageCache.version : 0;
  const omitMessages =
    !refreshMessages &&
    Number.isInteger(knownMessagesVersion) &&
    knownMessagesVersion > 0 &&
    knownMessagesVersion === messagesVersion;
  return {
    sessionKey: worker.key,
    state,
    ...(omitMessages ? { messagesOmitted: true } : { messages }),
    messagesVersion,
    cwd: worker.cwd,
    recentWorkspaces,
    cliPath: runtime.cliPath,
    agentDir: runtime.agentDir,
    version: runtime.version,
    compatibility: compatibilitySnapshot(worker),
    connection: worker.connection,
    retryAt: worker.retryAt,
    pendingResume: Boolean(worker.pendingResume),
    error: worker.error || '',
    notices: { ...worker.notices },
    widgets: { ...worker.widgets },
    requests: [...worker.requests.values()],
    revision: ticket.revision,
    sequence: ticket.sequence,
  };
}

async function publishSnapshot(worker, { refreshMessages = false } = {}) {
  const snapshot = await workerSnapshot(worker, { refreshMessages });
  if (snapshot) send({ type: 'harbor_snapshot', ...snapshot });
  publishThreads();
  return snapshot;
}

function connectionState(worker, state, error = '') {
  worker.clock.advance();
  worker.connection = state;
  worker.error = error;
  send({
    type: 'harbor_connection',
    sessionKey: worker.key,
    state,
    error,
    retryAt: worker.retryAt,
    revision: worker.clock.revision,
  });
  publishThreads();
}

function armTaskRetry(worker) {
  if (stopping) return;
  worker.recovery.cancelTask();
  worker.retryAt = 0;
  worker.resumeTask = true;
  worker.pendingResume = true;
  diagnostics.write('warn', 'retry', `task interrupted for ${worker.key}; awaiting user confirmation to resume`);
  save();
  send({ type: 'harbor_pending_resume', sessionKey: worker.key, pendingResume: true, revision: worker.clock.revision });
  publishThreads();
}

function armRestart(worker, error) {
  if (stopping) return;
  worker.recovery.cancelTask();
  const at = worker.recovery.scheduleRestart(async () => {
    try {
      await stopWorker(worker);
      if (workers.get(worker.key) !== worker) return;
      await startWorker({
        sessionFile: worker.sessionFile,
        cwd: worker.cwd,
        key: worker.key,
        recover: true,
        resumeTask: worker.resumeTask,
        replace: worker,
        activate: false,
      });
    } catch (cause) {
      armRestart(worker, cause.message);
    }
  });
  if (at !== null) {
    worker.retryAt = at;
    worker.connection = 'reconnecting';
    worker.error = error;
    send({
      type: 'harbor_connection',
      sessionKey: worker.key,
      state: 'reconnecting',
      error,
      retryAt: at,
      revision: worker.clock.revision,
    });
    publishThreads();
  }
}

async function startWorker({
  sessionFile,
  cwd: workerCwd = cwd,
  key = `thread:${randomUUID()}`,
  recover = false,
  resumeTask = false,
  replace,
  args = [],
  activate = true,
}) {
  if (workers.has(key) && workers.get(key) !== replace) {
    const existing = workers.get(key);
    existing.lastActiveAt = Date.now();
    if (existing.connection === 'connected') {
      if (activate) {
        activeKey = key;
        save();
        evictIdleWorkers();
      }
      return publishSnapshot(existing);
    }
    if (existing.connection === 'connecting' && existing.starting) {
      const snapshot = await existing.starting;
      if (activate) {
        activeKey = key;
        save();
      }
      return snapshot;
    }
    await stopWorker(existing);
  }

  runtime = getRuntime();
  const compatibility = checkCompatibility(runtime.version);
  if (!compatibility.ok) throw new Error(compatibility.message);
  const openingExisting = Boolean(sessionFile && existsSync(sessionFile));
  if (openingExisting && !replace) {
    const existingLive = [...workers.values()].find(
      (w) =>
        w &&
        w.key !== key &&
        sameSessionPath(w.sessionFile, sessionFile) &&
        (w.connection === 'connected' || w.connection === 'connecting'),
    );
    if (existingLive) {
      if (existingLive.connection === 'connecting' && existingLive.starting) await existingLive.starting;
      if (activate) activateWorker(existingLive);
      return publishSnapshot(existingLive);
    }
  }
  const previousActiveKey = activeKey;
  const worker = {
    key,
    sessionFile,
    cwd: workerCwd,
    bridge: new CliBridge(runtime),
    clock: replace?.clock || new SnapshotClock(),
    recovery: replace?.recovery || new RecoveryTimers(),
    lock: null,
    busy: false,
    connection: 'connecting',
    retryAt: 0,
    error: '',
    requests: new Map(),
    resumeTask: Boolean(recover && (resumeTask || replace?.resumeTask || replace?.busy)),
    pendingResume: false,
    compatibilityState: { handshakeOk: false, missingCapabilities: [] },
    notices: {},
    widgets: {},
    messageCache: { messages: undefined, messageCount: undefined },
    started: false,
    resourcePrompt: false,
    suppressUiPrompts: true,
    suppressUiPromptsUntil: 0,
    lastActiveAt: Date.now(),
  };

  let resolveStarting;
  let rejectStarting;
  worker.starting = new Promise((resolvePromise, rejectPromise) => {
    resolveStarting = resolvePromise;
    rejectStarting = rejectPromise;
  });
  worker.starting.catch(() => {});

  workers.set(key, worker);
  if (activate) activeKey = key;
  save();

  const bridge = worker.bridge;
  bridge.on('event', (record) => {
    if (workers.get(worker.key) !== worker || worker.bridge !== bridge) return;
    worker.clock.advance();
    worker.lastActiveAt = Date.now();
    if (record.type === 'extension_ui_request') {
      if (record.method === 'setStatus') {
        if (record.statusKey === 'harbor:navigate') {
          try {
            const nav = JSON.parse(String(record.statusText || '{}'));
            if (worker.navigateWaiter && (!worker.navigateWaiter.targetId || nav.targetId === worker.navigateWaiter.targetId)) {
              const waiter = worker.navigateWaiter;
              worker.navigateWaiter = null;
              waiter.resolve(nav);
            }
          } catch {}
        } else {
          worker.notices[record.statusKey] = record.statusText;
        }
      }
      if (record.method === 'notify') worker.notices[record.id] = record.message;
      if (record.method === 'setWidget') worker.widgets[record.widgetKey] = record.widgetLines;
    }
    if (record.type === 'extension_ui_request' && ['confirm', 'select', 'input', 'editor'].includes(record.method)) {
      if (worker.suppressUiPrompts || Date.now() < (worker.suppressUiPromptsUntil || 0)) {
        void bridge.write({ type: 'extension_ui_response', id: record.id, cancelled: true }).catch(() => {});
        return;
      }
      worker.requests.set(record.id, record);
      publishThreads();
    }
    if (record.type === 'agent_start' || record.type === 'compaction_start') {
      worker.busy = true;
      if (record.type === 'agent_start') {
        worker.pendingResume = false;
        worker.resumeTask = false;
      }
      save();
      publishThreads();
    }
    if (record.type === 'harbor_diagnostic' || record.type === 'harbor_late_response') {
      const level = record.kind === 'oversized' || record.kind === 'malformed' ? 'warn' : 'info';
      const detail =
        record.type === 'harbor_late_response'
          ? `late response id=${record.id} command=${record.command}`
          : `${record.kind || 'diagnostic'}: ${record.detail || ''}`;
      diagnostics.write(level, `rpc:${worker.key}`, detail);
      return;
    }
    if (record.type === 'compaction_end') {
      worker.busy = false;
      sessionCache.invalidate();
      save();
      void publishSnapshot(worker, { refreshMessages: true }).catch(() => {});
    }
    if (record.type === 'agent_settled') {
      worker.requests.clear();
      worker.busy = false;
      worker.resumeTask = false;
      worker.pendingResume = false;
      save();
      void publishSnapshot(worker).catch(() => {});
    }
    if (
      record.type === 'auto_retry_end' &&
      !record.success &&
      record.finalError &&
      !stopping &&
      /network|connection|fetch failed|timed? ?out|ECONN|ENOTFOUND|socket|terminated|50[234]/i.test(record.finalError)
    ) {
      armTaskRetry(worker);
    }
    send({ ...record, sessionKey: worker.key, revision: worker.clock.revision });
  });

  bridge.on('diagnostic', (detail) => {
    if (workers.get(worker.key) !== worker || worker.bridge !== bridge) return;
    const text = String(detail).slice(0, 4000);
    diagnostics.write('warn', `stderr:${worker.key}`, text);
    send({
      type: 'harbor_diagnostic',
      sessionKey: worker.key,
      kind: 'stderr',
      detail: text,
      revision: worker.clock.revision,
    });
  });

  bridge.on('disconnected', (error) => {
    if (worker.navigateWaiter) {
      const waiter = worker.navigateWaiter;
      worker.navigateWaiter = null;
      waiter.resolve({ status: 'disconnected', error: String(error || '') });
    }
    if (workers.get(worker.key) === worker && worker.bridge === bridge && !stopping) {
      diagnostics.write('error', `worker:${worker.key}`, `disconnected: ${error}`);
      if (worker.busy) {
        worker.resumeTask = true;
        save();
      }
      armRestart(worker, error);
    }
  });

  worker.connection = 'connecting';
  send({ type: 'harbor_connection', sessionKey: key, state: 'connecting', revision: worker.clock.revision });

  try {
    if (openingExisting) lockWorker(worker, sessionFile);
    const sessionArgs =
      sessionFile && existsSync(sessionFile) ? ['--session', sessionFile] : ['--session-id', `pi-${randomUUID()}`];
    const extension = app.isPackaged
      ? join(process.resourcesPath, 'app.asar.unpacked', 'extensions', 'pi-bridge.ts')
      : join(here, '..', 'extensions', 'pi-bridge.ts');
    bridge.start(workerCwd, [
      ...(trustedWorkspaces.has(workerCwd) && !args.includes('--approve') ? ['--approve'] : []),
      ...args,
      '--extension',
      extension,
      ...sessionArgs,
    ]);
    worker.started = true;
    const state = await bridge.request('get_state');
    const missingCapabilities = [];
    if (!state || typeof state !== 'object') missingCapabilities.push('get_state');
    worker.compatibilityState = { handshakeOk: true, missingCapabilities };
    lockWorker(worker, state.sessionFile || sessionFile);
    if (missingCapabilities.length > 0) {
      diagnostics.write('warn', 'compat', `missing RPC capabilities: ${missingCapabilities.join(', ')}`);
    }
    if (recover && worker.resumeTask) {
      // Do not auto-send a prompt after reconnect/crash/cold boot — let the user confirm.
      worker.pendingResume = true;
      diagnostics.write('info', `worker:${worker.key}`, 'recovered with interrupted task; awaiting user confirmation');
    }
    worker.suppressUiPrompts = false;
    worker.clock.replace();
    worker.connection = 'connected';
    worker.retryAt = 0;
    worker.lastActiveAt = Date.now();
    if (!openingExisting) sessionCache.invalidate();
    save();
    const snapshot = await publishSnapshot(worker);
    publishThreads();
    evictIdleWorkers();
    resolveStarting(snapshot);
    return snapshot;
  } catch (error) {
    diagnostics.write('error', `worker:${worker.key}`, `start failed: ${error?.message || error}`);
    await stopWorker(worker);
    if (!replace && (error?.name === 'SessionLockError' || !worker.started)) {
      if (workers.get(worker.key) === worker) workers.delete(worker.key);
      if (activeKey === worker.key) activeKey = previousActiveKey;
      save();
    } else {
      worker.connection = 'closed';
      worker.error = error.message;
    }
    publishThreads();
    rejectStarting(error);
    throw error;
  }
}

function stopSessionsRootWatch() {
  if (sessionsRootDebounce) {
    clearTimeout(sessionsRootDebounce);
    sessionsRootDebounce = null;
  }
  try {
    sessionsRootWatcher?.close();
  } catch {}
  sessionsRootWatcher = null;
  sessionsRootWatchDir = '';
}

function startSessionsRootWatch() {
  const activeRuntime = runtime || getRuntime();
  const rootDir = join(activeRuntime.agentDir, 'sessions');
  if (!existsSync(rootDir)) return;
  if (sessionsRootWatcher && sameSessionPath(sessionsRootWatchDir, rootDir)) return;
  stopSessionsRootWatch();
  sessionsRootWatchDir = rootDir;
  try {
    sessionsRootWatcher = watch(rootDir, { recursive: true, persistent: false }, (_eventType, filename) => {
      if (filename && !String(filename).toLowerCase().endsWith('.jsonl')) return;
      if (filename) {
        const changedPath = resolve(rootDir, String(filename));
        if ([...workers.values()].some((w) => w?.sessionFile && w.connection === 'connected' && sameSessionPath(w.sessionFile, changedPath))) {
          return;
        }
      }
      if (sessionsRootDebounce) clearTimeout(sessionsRootDebounce);
      sessionsRootDebounce = setTimeout(() => {
        sessionsRootDebounce = null;
        if (stopping) return;
        sessionCache.invalidate();
        send({ type: 'harbor_sessions_changed' });
      }, 2000);
    });
    sessionsRootWatcher.on('error', () => {
      stopSessionsRootWatch();
    });
  } catch {
    stopSessionsRootWatch();
  }
}

async function sessions({ force = false, scope = 'workspace' } = {}) {
  const normalizedScope = scope === 'all' ? 'all' : 'workspace';
  const activeRuntime = getRuntime();
  const key = `${normalizedScope === 'all' ? '*' : resolve(cwd)}\0${resolve(activeRuntime.agentDir)}\0${normalizedScope}`;
  return sessionCache.get(
    key,
    async () => {
      const { stdout } = await exec(
        activeRuntime.nodePath,
        [
          sessionScriptPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here }),
          activeRuntime.packageDir,
          cwd,
          activeRuntime.agentDir,
          normalizedScope,
        ],
        {
          cwd,
          env: { ...process.env, PI_CODING_AGENT_DIR: activeRuntime.agentDir },
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024,
          timeout: 60000,
        },
      );
      return JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
    },
    { force },
  );
}

async function chooseWorkerSession(input) {
  const file = resolve(input);
  const key = sessionKey(file);
  if (openingSessions.has(key)) return openingSessions.get(key);
  const operation = chooseWorkerSessionOnce(file);
  openingSessions.set(key, operation);
  try {
    return await operation;
  } finally {
    if (openingSessions.get(key) === operation) openingSessions.delete(key);
  }
}

async function tryReuseIdleWorker(worker, rpcMethod, params, afterReset) {
  let timer;
  worker.suppressUiPrompts = true;
  try {
    worker.clock.advance();
    const res = await Promise.race([
      worker.bridge.request(rpcMethod, params),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${rpcMethod}_timeout`)), 10000);
      }),
    ]);
    clearTimeout(timer);
    if (res?.cancelled) {
      return { reused: true, snapshot: await publishSnapshot(worker) };
    }
    worker.messageCache = { messages: undefined, messageCount: undefined };
    worker.requests.clear();
    worker.notices = {};
    worker.widgets = {};
    worker.pendingResume = false;
    worker.resumeTask = false;
    worker.lastActiveAt = Date.now();
    await afterReset(worker);
    save();
    evictIdleWorkers();
    return { reused: true, snapshot: await publishSnapshot(worker, { refreshMessages: true }) };
  } catch {
    clearTimeout(timer);
    return { reused: false };
  } finally {
    worker.suppressUiPrompts = false;
    worker.suppressUiPromptsUntil = Date.now() + 800;
  }
}

function activateWorker(worker) {
  activeKey = worker.key;
  if (worker.cwd && !sameSessionPath(worker.cwd, cwd) && existsSync(worker.cwd)) {
    cwd = resolve(worker.cwd);
    recentWorkspaces = recordRecentWorkspace(recentWorkspaces, cwd, { limit: DEFAULT_MAX_RECENT_WORKSPACES });
    sessionCache.invalidate();
  }
  save();
  evictIdleWorkers();
}

async function chooseWorkerSessionOnce(file) {
  const matches = [...workers.values()].filter((w) => sameSessionPath(w.sessionFile, file));
  let worker =
    matches.find((w) => w.connection === 'connected') ||
    matches.find((w) => w.connection === 'connecting') ||
    matches[0];
  if (worker) {
    for (const stale of matches) {
      if (stale !== worker && stale.connection === 'closed') {
        workers.delete(stale.key);
      }
    }
  }
  if (!worker) {
    if (!isValidSessionFile(file)) {
      throw new Error('找不到该 Pi 会话文件');
    }
    const headerCwd = readSessionHeaderCwd(file);
    const targetCwd = headerCwd ? resolve(headerCwd) : cwd;
    if (!sameSessionPath(targetCwd, cwd)) {
      if (!existsSync(targetCwd)) throw new Error(`该会话的原工作目录不存在：${targetCwd}`);
      // Multi-worker safe: keep running/pending workers alive in their own cwd
      // while opening or reusing a warm worker for targetCwd.
      cwd = targetCwd;
      recentWorkspaces = recordRecentWorkspace(recentWorkspaces, cwd, { limit: DEFAULT_MAX_RECENT_WORKSPACES });
      save();
    }
    // Prefer official Pi RPC `switch_session` on an idle connected worker in the same cwd
    // so normal browsing keeps a single warm CLI process instead of spawning extra processes.
    const currentWorker = workers.get(activeKey);
    const reusable = [
      currentWorker,
      ...[...workers.values()].filter((w) => w !== currentWorker),
    ].find(
      (w) =>
        w &&
        w.connection === 'connected' &&
        !w.busy &&
        !w.resourcePrompt &&
        w.requests.size === 0 &&
        sameSessionPath(w.cwd, cwd),
    );
    if (reusable) {
      let timer;
      reusable.suppressUiPrompts = true;
      try {
        const outcome = await switchWorkerSessionTx({
          worker: reusable,
          targetFile: resolve(file),
          acquireLock: (target) =>
            acquireSessionLock(join(runtime.agentDir, 'desktop-locks'), sessionKey(target), {
              label: `PI · ${reusable.key}`,
            }),
          switchRpc: async () => {
            reusable.clock.advance();
            try {
              return await Promise.race([
                reusable.bridge.request('switch_session', { sessionPath: file }),
                new Promise((_, reject) => {
                  timer = setTimeout(() => reject(new Error('switch_session_timeout')), 10000);
                }),
              ]);
            } finally {
              clearTimeout(timer);
            }
          },
          onCommitted: async (w) => {
            w.messageCache = { messages: undefined, messageCount: undefined };
            w.requests.clear();
            w.notices = {};
            w.widgets = {};
            w.pendingResume = false;
            w.resumeTask = false;
            w.lastActiveAt = Date.now();
            activeKey = w.key;
            save();
            evictIdleWorkers();
          },
          onPublish: (opts) => publishSnapshot(reusable, opts),
        });
        if (outcome.reused) return outcome.snapshot;
        if (outcome.error?.name === 'SessionLockError') {
          diagnostics.write('error', `switch:${reusable.key}`, outcome.error.message);
          throw outcome.error;
        }
      } finally {
        reusable.suppressUiPrompts = false;
        reusable.suppressUiPromptsUntil = Date.now() + 800;
      }
    }
    return startWorker({ sessionFile: file, cwd });
  }
  worker.lastActiveAt = Date.now();
  if (worker.connection === 'connecting' && worker.starting) {
    await worker.starting;
    activateWorker(worker);
    return publishSnapshot(worker);
  }
  if (worker.connection !== 'connected') {
    await stopWorker(worker);
    return startWorker({
      sessionFile: file,
      cwd: worker.cwd,
      key: worker.key,
      recover: true,
      resumeTask: worker.resumeTask || worker.busy,
      replace: worker,
    });
  }
  activateWorker(worker);
  return publishSnapshot(worker);
}

async function closeAllWorkers(options) {
  const active = [...workers.values()];
  workers.clear();
  await Promise.allSettled(active.map((w) => stopWorker(w, options)));
}

async function warnWorkspaceSwitchBlocked() {
  if (!hasUnfinishedWork(workers.values())) return false;
  await dialog.showMessageBox(window, {
    type: 'warning',
    title: '暂时无法切换工作目录',
    message: '当前有运行中或待恢复的任务。请等待恢复完成，或先点击“停止”取消任务，再切换工作目录。',
  });
  return true;
}

const commands = new Set([
  'get_state',
  'get_messages',
  'get_commands',
  'get_available_models',
  'get_available_thinking_levels',
  'get_session_stats',
  'prompt',
  'steer',
  'follow_up',
  'abort',
  'clear_queue',
  'set_model',
  'set_thinking_level',
  'set_session_name',
  'compact',
  'clone',
  'fork',
  'get_fork_messages',
  'get_tree',
]);

ipcMain.handle('harbor:invoke', async (event, method, value = {}) => {
  if (event.sender !== window?.webContents) throw new Error('Unknown caller');

  if (method === 'smoke_ping') {
    return { ok: true, bridge: 'harbor', version: app.getVersion(), smoke: smokeMode };
  }

  if (method === 'boot') {
    if (smokeMode) {
      throw new Error('Smoke mode skips Pi CLI launch');
    }
    if (!booting) {
      booting = (async () => {
        try {
          const state = readState(checkpointPath());
          checkpoint = state.value || {};
          sessionFlags =
            checkpoint.sessionFlags && typeof checkpoint.sessionFlags === 'object' && !Array.isArray(checkpoint.sessionFlags)
              ? checkpoint.sessionFlags
              : {};
          recentWorkspaces = Array.isArray(checkpoint.recentWorkspaces) ? checkpoint.recentWorkspaces.filter((p) => typeof p === 'string' && existsSync(p)) : [];
          if (['system', 'light', 'dark'].includes(checkpoint.theme)) themePreference = checkpoint.theme;
          if (checkpoint.windowBounds) windowBounds = sanitizeWindowBounds(checkpoint.windowBounds);
          cwd = checkpoint.cwd || cwd;
          agentDirOverride = process.env.PI_CODING_AGENT_DIR || checkpoint.agentDir || agentDirOverride;
        } catch {}
        if (!existsSync(cwd)) cwd = app.getPath('documents');
        recentWorkspaces = recordRecentWorkspace(recentWorkspaces, cwd, { limit: DEFAULT_MAX_RECENT_WORKSPACES });
        if (pendingActivation) {
          runtime = getRuntime();
          startSessionsRootWatch();
          const activation = pendingActivation;
          pendingActivation = null;
          const snapshot = await chooseWorkerSession(activation.sessionFile);
          activeKey = snapshot.sessionKey;
          save();
          publishThreads();
          return snapshot;
        }
        const saved = (
          checkpoint.workers?.length
            ? checkpoint.workers
            : checkpoint.sessionFile
              ? [{ sessionFile: checkpoint.sessionFile, cwd: checkpoint.cwd || cwd, busy: checkpoint.busy, resumeTask: checkpoint.resumeTask }]
              : []
        ).map((w) => ({ ...w, key: w.key || `thread:${randomUUID()}` }));
        const selected = checkpoint.activeSession || checkpoint.sessionFile;
        const resumable = dedupeWorkersBySession(
          saved.filter((w) => w.sessionFile && existsSync(w.sessionFile)),
          { normalizePath: sessionKey, preferredKey: selected },
        );
        if (resumable.length) {
          const activeSaved = resumable.find((w) => w.key === selected || w.sessionFile === selected) || resumable[0];
          // Lazy-start: only boot the active session plus any sessions that had unfinished work.
          const toBoot = resumable.filter((w) => w === activeSaved || w.busy || w.resumeTask);
          const results = await Promise.allSettled(
            toBoot.map((w) =>
              startWorker({
                sessionFile: w.sessionFile,
                cwd: w.cwd || cwd,
                key: w.key || `thread:${randomUUID()}`,
                recover: Boolean(w.busy || w.resumeTask),
                resumeTask: Boolean(w.resumeTask || w.busy),
                activate: false,
              }),
            ),
          );
          results.forEach((res, idx) => {
            if (res.status === 'rejected') {
              diagnostics.write('warn', 'boot', `failed to restore worker ${toBoot[idx]?.key}: ${res.reason?.message || res.reason}`);
            }
          });
          const preferredKey = activeSaved.key || activeSaved.sessionFile;
          const liveActive = workers.get(preferredKey) || [...workers.values()].find((w) => w.connection === 'connected');
          if (liveActive) {
            activeKey = liveActive.key;
            save();
            startSessionsRootWatch();
            publishThreads();
            return publishSnapshot(liveActive);
          }
        }
        const initialSnap = await startWorker({ cwd });
        startSessionsRootWatch();
        return initialSnap;
      })().catch((error) => {
        booting = undefined;
        throw error;
      });
    }
    return booting;
  }

  if (method === 'snapshot') {
    return workerSnapshot(getWorker(value.sessionKey), {
      refreshMessages: Boolean(value.refreshMessages),
      knownMessagesVersion: Number.isInteger(value.knownMessagesVersion) ? value.knownMessagesVersion : undefined,
    });
  }
  if (method === 'sessions') {
    const scope = value?.scope === 'all' ? 'all' : 'workspace';
    return (await sessions({ force: Boolean(value.force), scope })).map((session) => ({
      ...session,
      ...(sessionFlags[sessionKey(session.path)] || {}),
    }));
  }

  if (method === 'set_session_flag') {
    const { sessionFile, flag, enabled } = value;
    if (!sessionFile || !['pinned', 'archived'].includes(flag) || typeof enabled !== 'boolean') {
      throw new Error('无效的会话整理操作');
    }
    const file = resolve(sessionFile);
    const key = sessionKey(file);
    if (!isValidSessionFile(file)) throw new Error('找不到对应的 Pi 会话');
    sessionFlags = { ...sessionFlags, [key]: { ...(sessionFlags[key] || {}), [flag]: enabled } };
    save();
    return sessionFlags[key];
  }

  if (method === 'threads') {
    return serializeThreads();
  }

  if (method === 'open_session') return chooseWorkerSession(value.sessionFile);
  if (method === 'new_thread') {
    const targetCwd = value.cwd || cwd;
    if (targetCwd && !sameSessionPath(targetCwd, cwd) && existsSync(targetCwd)) {
      cwd = resolve(targetCwd);
      recentWorkspaces = recordRecentWorkspace(recentWorkspaces, cwd, { limit: DEFAULT_MAX_RECENT_WORKSPACES });
      sessionCache.invalidate();
      save();
    }
    const currentWorker = workers.get(activeKey);
    if (
      currentWorker &&
      currentWorker.connection === 'connected' &&
      !currentWorker.busy &&
      !currentWorker.resourcePrompt &&
      currentWorker.requests.size === 0 &&
      sameSessionPath(currentWorker.cwd, targetCwd)
    ) {
      const outcome = await tryReuseIdleWorker(currentWorker, 'new_session', {}, async (w) => {
        const state = await w.bridge.request('get_state');
        lockWorker(w, state.sessionFile);
        sessionCache.invalidate();
      });
      if (outcome.reused) return outcome.snapshot;
    }
    return startWorker({ cwd: targetCwd });
  }

  if (method === 'close_worker') {
    const targetKey = value.sessionKey;
    if (!targetKey || targetKey === activeKey) throw new Error('无法释放当前正在查看的会话');
    const target = workers.get(targetKey);
    if (!target) return { closed: false };
    if (target.busy || target.requests.size > 0) throw new Error('该后台会话仍在运行或等待输入，请先停止');
    workers.delete(targetKey);
    await stopWorker(target);
    save();
    publishThreads();
    return { closed: true };
  }

  if (method === 'choose_agent_directory') {
    if (await warnWorkspaceSwitchBlocked()) return null;
    if ([...workers.values()].some((w) => w.requests.size)) {
      throw new Error('请先处理待响应的 Pi 扩展请求，再切换配置目录');
    }
    const result = await dialog.showOpenDialog(window, {
      title: '选择 Pi 配置目录',
      defaultPath: runtime?.agentDir || agentDirOverride || checkpoint.agentDir || join(homedir(), '.pi', 'agent'),
      properties: ['openDirectory'],
    });
    if (result.canceled) return null;
    const nextAgentDir = resolve(result.filePaths[0]);
    if (workers.size && runtime && sameSessionPath(nextAgentDir, runtime.agentDir)) return publishSnapshot(getWorker());
    const nextEnv = { ...process.env, PI_CODING_AGENT_DIR: nextAgentDir };
    const nextRuntime = resolveRuntime(nextEnv, { localAgentDir: nextAgentDir });
    const nextCompatibility = checkCompatibility(nextRuntime.version);
    if (!nextCompatibility.ok) throw new Error(nextCompatibility.message);
    const previous = [...workers.values()].map((w) => ({ key: w.key, sessionFile: w.sessionFile, cwd: w.cwd }));
    const selectedKey = activeKey;
    if (previous.length) {
      const decision = await dialog.showMessageBox(window, {
        type: 'question',
        title: '切换 Pi 配置目录',
        message: '桌面端将使用新目录重新连接空闲会话。',
        detail: '旧配置和会话文件不会移动；运行中的任务需要先停止。',
        buttons: ['取消', '切换'],
        defaultId: 0,
        cancelId: 0,
      });
      if (decision.response !== 1) return null;
    }
    await closeAllWorkers();
    agentDirOverride = nextAgentDir;
    checkpoint = { ...checkpoint, agentDir: nextAgentDir };
    runtime = nextRuntime;
    sessionCache.invalidate();
    startSessionsRootWatch();
    save();
    if (!previous.length) return startWorker({ cwd });
    await Promise.all(previous.map((w) => startWorker({ sessionFile: w.sessionFile, cwd: w.cwd, key: w.key, activate: false })));
    activeKey = previous.some((w) => w.key === selectedKey) ? selectedKey : previous[0].key;
    save();
    return publishSnapshot(getWorker(activeKey));
  }

  async function applyWorkspaceSwitch(nextDir) {
    const resolvedDir = resolve(nextDir);
    if (!existsSync(resolvedDir)) throw new Error('所选工作目录不存在或已被移动');
    if (await warnWorkspaceSwitchBlocked()) return null;
    await closeAllWorkers();
    cwd = resolvedDir;
    recentWorkspaces = recordRecentWorkspace(recentWorkspaces, cwd, { limit: DEFAULT_MAX_RECENT_WORKSPACES });
    checkpoint = {
      ...(agentDirOverride ? { agentDir: agentDirOverride } : {}),
      recentWorkspaces,
      theme: themePreference,
      ...(windowBounds ? { windowBounds } : {}),
    };
    sessionCache.invalidate();
    return startWorker({ cwd });
  }

  if (method === 'choose_workspace') {
    if (await warnWorkspaceSwitchBlocked()) return null;
    const result = await dialog.showOpenDialog(window, {
      title: '选择与 PI 共用的工作目录',
      defaultPath: cwd,
      properties: ['openDirectory'],
    });
    if (result.canceled) return null;
    return applyWorkspaceSwitch(result.filePaths[0]);
  }

  if (method === 'switch_workspace') {
    if (!value?.cwd || typeof value.cwd !== 'string') throw new Error('无效的工作目录');
    return applyWorkspaceSwitch(value.cwd);
  }

  if (method === 'set_theme') {
    if (['system', 'light', 'dark'].includes(value?.theme)) {
      themePreference = value.theme;
      nativeTheme.themeSource = themePreference;
      if (window && !window.isDestroyed()) {
        window.setBackgroundColor(resolveWindowBg(themePreference));
        if (process.platform === 'win32') window.setTitleBarOverlay?.(resolveTitleBarOverlay(themePreference));
      }
      save();
    }
    return { theme: themePreference };
  }

  if (method === 'load_project_resources') {
    const w = getWorker(value.sessionKey);
    if (w.busy) throw new Error('请先停止当前任务再加载项目资源');
    if (w.resourcePrompt) throw new Error('当前会话正在确认项目资源加载');
    w.resourcePrompt = true;
    publishThreads();
    try {
      const result = await dialog.showMessageBox(window, {
        type: 'question',
        title: '加载当前项目资源',
        message: `加载 ${w.cwd} 中的项目配置、技能和扩展？`,
        detail: '规则文件始终由 PI 加载。本次选择只影响此进程，不修改 Pi 已保存的信任设置。',
        buttons: ['取消', '本次加载'],
        defaultId: 0,
        cancelId: 0,
      });
      if (result.response !== 1) return null;
      if (w.busy) throw new Error('加载确认期间会话已开始任务，请先完成任务再加载');
      trustedWorkspaces.add(w.cwd);
      const file = w.sessionFile;
      w.recovery.cancelAll();
      workers.delete(w.key);
      await stopWorker(w);
      return await startWorker({ sessionFile: file, cwd: w.cwd, key: w.key, replace: w, args: ['--approve'] });
    } finally {
      w.resourcePrompt = false;
      publishThreads();
    }
  }

  if (method === 'open_cli') {
    const w = getWorker(value.sessionKey);
    if (process.platform !== 'win32') throw new Error('请在该目录打开终端运行 pi');
    const managedLauncher = join(runtime.agentDir, 'bin/pi.cmd');
    const hasManaged = existsSync(managedLauncher);
    const sessionArg = value.resume && w.sessionFile ? ` --session '${w.sessionFile.replaceAll("'", "''")}'` : '';
    const command = hasManaged
      ? `& '${managedLauncher.replaceAll("'", "''")}'${sessionArg}`
      : `& '${runtime.nodePath.replaceAll("'", "''")}' '${runtime.cliPath.replaceAll("'", "''")}'${sessionArg}`;
    if (value.resume) {
      if (w.busy) throw new Error('请先停止任务再交接给 CLI');
      w.recovery.cancelAll();
      await stopWorker(w);
      w.connection = 'closed';
      w.error = '会话已交接到 PI CLI。关闭 CLI 后可重新打开该会话。';
      send({
        type: 'harbor_connection',
        sessionKey: w.key,
        state: 'closed',
        error: w.error,
        revision: w.clock.revision,
      });
      startSessionWatch(w);
      publishThreads();
    }
    const encoded = Buffer.from(
      `[Environment]::SetEnvironmentVariable('PI_CODING_AGENT_DIR','${runtime.agentDir.replaceAll("'", "''")}'); ${command}`,
      'utf16le',
    ).toString('base64');
    try {
      await exec(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Start-Process powershell.exe -WorkingDirectory '${w.cwd.replaceAll("'", "''")}' -ArgumentList '-NoExit', '-EncodedCommand', '${encoded}'`,
        ],
        { windowsHide: true },
      );
    } catch (err) {
      if (value.resume) {
        w.error = `启动 PowerShell 失败：${err?.message || err}`;
        send({ type: 'harbor_connection', sessionKey: w.key, state: 'closed', error: w.error, revision: w.clock.revision });
        publishThreads();
      }
      throw err;
    }
    return;
  }

  if (method === 'open_logs_dir') {
    diagnostics.ensureDir();
    const err = await shell.openPath(diagnostics.logDir);
    if (err) throw new Error(err);
    return { logDir: diagnostics.logDir };
  }

  if (method === 'check_environment') {
    const env = { ...process.env };
    if (agentDirOverride) env.PI_CODING_AGENT_DIR = agentDirOverride;
    return diagnoseEnvironment({ env, localAgentDir: agentDirOverride || undefined });
  }

  if (method === 'open_setup_url') {
    const allowed = value?.target === 'pi' ? PI_SITE_URL : NODE_DOWNLOAD_URL;
    if (isExternalHttpUrl(allowed)) await shell.openExternal(allowed);
    return { opened: allowed };
  }

  if (method === 'run_setup_install') {
    if (activeSetupChild) throw new Error('已有环境安装任务正在执行，请稍候');
    const allowedActions = new Set(['install-pi', 'upgrade-pi', 'install-node', 'upgrade-node']);
    const action = String(value?.action || '');
    if (!allowedActions.has(action)) throw new Error('Unsupported setup action');
    const env = { ...process.env };
    if (agentDirOverride) env.PI_CODING_AGENT_DIR = agentDirOverride;
    const report = diagnoseEnvironment({ env, localAgentDir: agentDirOverride || undefined });
    const plan = buildSetupInstallPlan(action, report);
    if (!plan) {
      throw new Error(
        action.includes('node')
          ? '未检测到 winget，请点击“官网下载”手动安装 Node.js 22.19+。'
          : '未检测到 npm，请先安装 Node.js 22.19+。',
      );
    }
    diagnostics.write('info', 'setup', `running consented setup action=${action}: ${plan.displayCommand}`);
    send({ type: 'harbor_setup_progress', line: `> ${plan.displayCommand}`, done: false });
    return await new Promise((resolvePromise) => {
      const child = spawn(plan.command, plan.args, {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      });
      activeSetupChild = child;
      let settled = false;
      const finish = (payload) => {
        if (settled) return;
        settled = true;
        if (activeSetupChild === child) activeSetupChild = null;
        resolvePromise(payload);
      };
      const emitChunk = (chunk) => {
        const text = String(chunk || '').replace(/\r/g, '\n');
        for (const line of text.split('\n')) {
          const trimmed = line.trim();
          if (trimmed) send({ type: 'harbor_setup_progress', line: trimmed, done: false });
        }
      };
      child.stdout?.on('data', emitChunk);
      child.stderr?.on('data', emitChunk);
      child.once('error', (err) => {
        const msg = err?.message || String(err);
        diagnostics.write('error', 'setup', `setup failed: ${msg}`);
        send({ type: 'harbor_setup_progress', line: msg, done: true, ok: false, error: msg });
        finish({ ok: false, error: msg, needsRestart: plan.needsRestart });
      });
      child.once('close', (code) => {
        const ok = code === 0;
        if (ok && !plan.needsRestart) runtime = undefined;
        diagnostics.write(ok ? 'info' : 'error', 'setup', `setup finished code=${code}`);
        send({
          type: 'harbor_setup_progress',
          line: ok ? 'Done (exit 0).' : `Exited with code ${code}.`,
          done: true,
          ok,
          code,
          needsRestart: plan.needsRestart,
        });
        finish({ ok, code, needsRestart: plan.needsRestart });
      });
    });
  }

  if (method === 'get_diagnostics_summary') {
    return {
      logPath: diagnostics.logPath,
      summary: diagnostics.formatSupportSummary({
        appVersion: app.getVersion(),
        piVersion: runtime?.version || '',
        compatibility: compatibilitySnapshot(workers.get(activeKey)),
        agentDir: runtime?.agentDir || agentDirOverride || '',
        cwd,
        workerCount: workers.size,
      }),
    };
  }

  if (method === 'resume_task') {
    const w = getWorker(value.sessionKey);
    return executeResumeTaskTx({
      worker: w,
      sendPrompt: () => {
        w.clock.advance();
        return w.bridge.request('prompt', {
          message: '继续上一次中断的任务，先检查已经完成的步骤与工具结果，避免重复执行。',
        });
      },
      save,
      publishSnapshot: () => publishSnapshot(w),
    });
  }

  if (method === 'dismiss_resume') {
    const w = getWorker(value.sessionKey);
    w.pendingResume = false;
    w.resumeTask = false;
    save();
    publishThreads();
    return { dismissed: true };
  }

  if (method === 'session_tree') {
    const w = getWorker(value.sessionKey);
    if (w.connection !== 'connected' || !w.bridge) throw new Error('当前会话尚未连接');
    const treeRes = await w.bridge.request('get_tree');
    const { activeIds, currentLeafId } = readActiveBranchState(w.sessionFile);
    return {
      nodes: flattenBranchTree(treeRes?.tree || [], { activeIds, currentLeafId }),
      currentLeafId,
    };
  }

  if (method === 'navigate_tree') {
    const w = getWorker(value.sessionKey);
    if (w.connection !== 'connected' || !w.bridge) throw new Error('当前会话尚未连接');
    if (w.busy) throw new Error('请先停止当前任务再切换分支');
    const entryId = String(value.entryId || '').trim();
    if (!entryId || !/^[A-Za-z0-9_-]+$/.test(entryId)) throw new Error('无效的分支节点');
    const summarize = Boolean(value.summarize);
    let navTimer;
    const navDone = new Promise((resolveNav) => {
      w.navigateWaiter = { targetId: entryId, resolve: (payload) => { clearTimeout(navTimer); resolveNav(payload); } };
      navTimer = setTimeout(() => {
        if (w.navigateWaiter?.targetId === entryId) w.navigateWaiter = null;
        resolveNav({ status: 'timeout' });
      }, 15000);
    });
    w.clock.advance();
    let navOutcome;
    try {
      await w.bridge.request('prompt', {
        message: `/pi-navigate ${entryId}${summarize ? ' summarize' : ''}`,
      });
      navOutcome = await navDone;
    } finally {
      clearTimeout(navTimer);
      if (w.navigateWaiter?.targetId === entryId) w.navigateWaiter = null;
    }
    if (navOutcome?.status === 'timeout') throw new Error('分支切换超时，请重试');
    if (navOutcome?.status === 'disconnected') throw new Error('分支切换期间连接已断开');
    sessionCache.invalidate();
    return publishSnapshot(w, { refreshMessages: true });
  }

  if (method === 'generate_title') {
    const w = getWorker(value.sessionKey);
    if (w.connection !== 'connected' || !w.bridge) throw new Error('当前会话尚未连接');
    if (w.titleGenerating) throw new Error('正在生成标题，请稍候');
    w.titleGenerating = true;
    try {
      const state = await w.bridge.request('get_state');
      const messages = await readMessagesIfChanged(w.bridge.request.bind(w.bridge), state, w.messageCache);
      const name = await generateSessionTitleWithPi(getRuntime(), {
        cwd: w.cwd,
        model: state?.model,
        messages,
      });
      await w.bridge.request('set_session_name', { name });
      const nextState = await w.bridge.request('get_state');
      w.title = nextState?.sessionName || name;
      sessionCache.invalidate();
      save();
      send({ type: 'harbor_state', sessionKey: w.key, state: nextState, revision: w.clock.revision });
      publishThreads();
      return { name: w.title };
    } finally {
      w.titleGenerating = false;
    }
  }

  if (method === 'reconnect') {
    const w = getWorker(value.sessionKey);
    if (w.busy) throw new Error('请先停止当前任务');
    w.recovery.cancelAll();
    workers.delete(w.key);
    await stopWorker(w);
    return startWorker({ sessionFile: w.sessionFile, cwd: w.cwd, key: w.key, recover: true, replace: w });
  }

  if (method === 'ui_response') {
    const w = getWorker(value.sessionKey);
    if (!w.requests.has(value.id)) throw new Error('该请求已结束');
    w.requests.delete(value.id);
    await w.bridge.write({
      type: 'extension_ui_response',
      id: value.id,
      ...(typeof value.confirmed === 'boolean'
        ? { confirmed: value.confirmed }
        : typeof value.value === 'string'
          ? { value: value.value }
          : { cancelled: true }),
    });
    publishThreads();
    return;
  }

  if (method === 'export') {
    const w = getWorker(value.sessionKey);
    const result = await dialog.showSaveDialog(window, {
      title: '导出完整会话',
      defaultPath: 'PI-session.html',
      filters: [{ name: 'HTML', extensions: ['html'] }],
    });
    if (result.canceled) return;
    return w.bridge.request('export_html', { outputPath: result.filePath });
  }

  if (method === 'command') {
    const w = getWorker(value.sessionKey);
    if (w.resourcePrompt) throw new Error('当前会话正在确认项目资源加载');
    if (!commands.has(value.type)) throw new Error('不支持的 PI 命令');
    w.lastActiveAt = Date.now();
    if (value.type === 'abort') {
      w.recovery.cancelAll();
      w.retryAt = 0;
      w.resumeTask = false;
      w.pendingResume = false;
      await w.bridge.request('clear_queue').catch(() => {});
      await w.bridge.request('abort_retry').catch(() => {});
    }
    if (value.type === 'prompt') {
      w.pendingResume = false;
      w.resumeTask = false;
    }
    const { type, sessionKey: _key, ...fields } = value;
    w.clock.advance();
    const timeout = type === 'compact' ? 300000 : 120000;
    const result = await w.bridge.request(type, fields, timeout);
    if (['set_model', 'set_thinking_level', 'set_session_name', 'compact', 'clone'].includes(type)) {
      const state = await w.bridge.request('get_state');
      lockWorker(w, state.sessionFile);
      if (type === 'compact' || type === 'clone') {
        sessionCache.invalidate();
        await publishSnapshot(w, { refreshMessages: true });
      } else {
        if (type === 'set_session_name') sessionCache.invalidate();
        w.busy = Boolean(state.isStreaming || state.isCompacting);
        w.title =
          state.sessionName ||
          displayMessageText(w.messageCache.messages?.find((message) => message.role === 'user')).slice(0, 70) ||
          '';
        w.messageCount = state.messageCount ?? w.messageCount;
        save();
        send({ type: 'harbor_state', sessionKey: w.key, state, revision: w.clock.revision });
        publishThreads();
      }
    }
    return result;
  }

  throw new Error('不支持的操作');
});

app.whenReady().then(() => {
  if (!singleInstance) return;
  try {
    const initial = readState(checkpointPath())?.value || {};
    if (['system', 'light', 'dark'].includes(initial.theme)) themePreference = initial.theme;
    if (initial.windowBounds) windowBounds = sanitizeWindowBounds(initial.windowBounds);
  } catch {}
  const initialBounds = sanitizeWindowBounds(windowBounds);
  let safePosition = {};
  if (initialBounds.x !== undefined && initialBounds.y !== undefined) {
    const displays = screen.getAllDisplays();
    const visible = displays.some(({ workArea: wa }) =>
      initialBounds.x + initialBounds.width > wa.x + 80 &&
      initialBounds.x < wa.x + wa.width - 80 &&
      initialBounds.y + initialBounds.height > wa.y + 80 &&
      initialBounds.y < wa.y + wa.height - 80,
    );
    if (visible) safePosition = { x: initialBounds.x, y: initialBounds.y };
  }
  nativeTheme.themeSource = themePreference;
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'app.asar.unpacked', 'desktop', 'icon.ico')
    : join(here, 'icon.ico');
  window = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    ...safePosition,
    minWidth: 760,
    minHeight: 580,
    show: false,
    title: 'PI',
    icon: iconPath,
    backgroundColor: resolveWindowBg(themePreference),
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32' ? { titleBarOverlay: resolveTitleBarOverlay(themePreference) } : {}),
    roundedCorners: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (initialBounds.maximized) window.maximize();
  const captureBounds = () => {
    if (!window || window.isDestroyed() || window.isMinimized()) return;
    const maximized = window.isMaximized();
    const raw = maximized ? window.getNormalBounds() : window.getBounds();
    windowBounds = sanitizeWindowBounds({ ...raw, maximized });
    save();
  };
  window.on('resize', captureBounds);
  window.on('move', captureBounds);
  window.on('maximize', captureBounds);
  window.on('unmaximize', captureBounds);
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    if (window && !window.isDestroyed()) window.hide();
    app.quit();
  });
  window.once('ready-to-show', () => {
    if (window && !window.isDestroyed()) window.show();
  });
  nativeTheme.on('updated', () => {
    if (themePreference !== 'system' || !window || window.isDestroyed()) return;
    window.setBackgroundColor(resolveWindowBg('system'));
    if (process.platform === 'win32') window.setTitleBarOverlay?.(resolveTitleBarOverlay('system'));
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalHttpUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (isExternalHttpUrl(url)) void shell.openExternal(url);
  });
  window.loadFile(join(here, 'dist/index.html'));
  if (smokeMode) {
    const finishSmoke = (report, exitCode) => {
      try {
        if (smokeReportPath) writeFileSync(smokeReportPath, JSON.stringify(report, null, 2), 'utf8');
      } catch {}
      console.log(`PI_SMOKE_RESULT ${JSON.stringify(report)}`);
      app.exit(exitCode);
    };
    const smokeTimer = setTimeout(() => {
      finishSmoke({ ok: false, error: 'Timed out waiting for renderer/preload handshake' }, 1);
    }, 20000);
    window.webContents.once('did-fail-load', (_e, code, desc) => {
      clearTimeout(smokeTimer);
      finishSmoke({ ok: false, error: `did-fail-load ${code}: ${desc}` }, 1);
    });
    window.webContents.once('did-finish-load', () => {
      void (async () => {
        try {
          const check = await window.webContents.executeJavaScript(`(async () => {
            const hasBridge = typeof window.harbor === 'object' && typeof window.harbor.invoke === 'function' && typeof window.harbor.onEvent === 'function';
            if (!hasBridge) return { ok: false, preloadHandshake: false, error: 'window.harbor bridge missing' };
            const ping = await window.harbor.invoke('smoke_ping');
            const root = document.getElementById('root');
            const waitStart = Date.now();
            while (root && root.childNodes.length === 0 && Date.now() - waitStart < 4000) {
              await new Promise((r) => setTimeout(r, 100));
            }
            const rootMounted = Boolean(root && root.childNodes.length > 0);
            return { ok: Boolean(ping?.ok && rootMounted), preloadHandshake: Boolean(ping?.ok), rootMounted, ping };
          })()`, true);
          clearTimeout(smokeTimer);
          finishSmoke({ ...check, version: app.getVersion() }, check?.ok ? 0 : 1);
        } catch (err) {
          clearTimeout(smokeTimer);
          finishSmoke({ ok: false, error: err?.message || String(err) }, 1);
        }
      })();
    });
  }
});

app.on('window-all-closed', () => app.quit());

let quitting = false;
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  stopping = true;
  stopSessionsRootWatch();
  if (activeSetupChild) {
    try { activeSetupChild.kill('SIGKILL'); } catch {}
    activeSetupChild = null;
  }
  if (window && !window.isDestroyed()) window.hide();
  for (const worker of workers.values()) {
    if (worker.busy) worker.resumeTask = true;
  }
  saveImmediate();
  closeAllWorkers({ immediate: true }).finally(() => {
    if (window && !window.isDestroyed()) window.destroy();
    app.exit(0);
  });
});
