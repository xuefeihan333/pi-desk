import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  formatExtensionContent,
  formatShortWorkspace,
  isSessionEffectivelyArchived,
  parseSubagentWidgets,
} from './process-display.mjs';
import { Sidebar } from './components/Sidebar.jsx';
import { Message, convertToolsToSteps, groupTranscriptMessages, textOf } from './components/MessageView.jsx';
import { Composer } from './components/Composer.jsx';
import { SubagentTray } from './components/SubagentTray.jsx';
import { InspectorPanels } from './components/InspectorPanels.jsx';
import { CommandPalette } from './components/CommandPalette.jsx';
import { CountdownStatus } from './components/CountdownStatus.jsx';
import { UiDialog } from './components/UiDialog.jsx';
import { SetupModal } from './components/SetupModal.jsx';
import { DiagnosticsModal } from './components/DiagnosticsModal.jsx';
import { BranchIcon, CloseIcon, EditIcon, PlusIcon, SidebarIcon, SparkleIcon } from './components/Icons.jsx';
import { normalizeLang, t as translate } from './i18n.mjs';
import { I18nProvider } from './i18n-context.jsx';
import { useAutoScroll } from './hooks/useAutoScroll.js';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts.js';
import { useComposerQueue } from './hooks/useComposerQueue.js';
import { useRpcEvents } from './hooks/useRpcEvents.js';
import { useSessionController } from './hooks/useSessionController.js';
import './style.css';

const api = window.harbor;
const EMPTY_ARRAY = [];

function parseUsage(value) {
  try {
    return typeof value === 'string' ? JSON.parse(value) : value || null;
  } catch {
    return null;
  }
}

function normPath(p) {
  return typeof p === 'string' ? p.replaceAll('\\', '/').toLowerCase() : '';
}

function App() {
  const [snapshot, setSnapshot] = useState();
  const [messages, setMessages] = useState([]);
  const [partial, setPartial] = useState(null);
  const [pendingUserMsg, setPendingUserMsg] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [workerThreads, setWorkerThreads] = useState([]);
  const [activeKey, setActiveKey] = useState('');
  const [commands, setCommands] = useState([]);
  const [models, setModels] = useState([]);
  const [levels, setLevels] = useState([]);
  const [status, setStatus] = useState('connecting');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [settings, setSettings] = useState(false);
  const [skills, setSkills] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const [branchNodes, setBranchNodes] = useState([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [pluginActivity, setPluginActivity] = useState({});
  const [requests, setRequests] = useState([]);
  const [notices, setNotices] = useState({});
  const [widgets, setWidgets] = useState({});
  const [tools, setTools] = useState({});
  const [usage, setUsage] = useState(null);
  const [retryAt, setRetryAt] = useState(0);
  const [pendingResume, setPendingResume] = useState(false);
  const [turnStartedAt, setTurnStartedAt] = useState(0);
  const [untestedNotice, setUntestedNotice] = useState(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupReport, setSetupReport] = useState(null);
  const [setupChecking, setSetupChecking] = useState(false);
  const [setupInstalling, setSetupInstalling] = useState(false);
  const [setupLogs, setSetupLogs] = useState([]);
  const [setupResultMessage, setSetupResultMessage] = useState('');
  const [setupResultTone, setSetupResultTone] = useState('');
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagSummary, setDiagSummary] = useState('');
  const [filter, setFilter] = useState('');
  const [processOpen, setProcessOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [retrySession, setRetrySession] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [autoRenaming, setAutoRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [sessionView, setSessionView] = useState('active');
  const [sessionScope, setSessionScope] = useState(() => {
    try {
      const saved = localStorage.getItem('pi-session-scope');
      return saved === 'workspace' ? 'workspace' : 'all';
    } catch {
      return 'all';
    }
  });
  const [sessionsState, setSessionsState] = useState('loading');
  const [sessionsError, setSessionsError] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [compacting, setCompacting] = useState({ active: false, startedAt: 0 });
  const [cliSyncAt, setCliSyncAt] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [threadMatchIndex, setThreadMatchIndex] = useState(0);
  const [paletteTheme, setPaletteTheme] = useState(() => {
    try {
      return localStorage.getItem('pi-theme') || 'system';
    } catch {
      return 'system';
    }
  });
  const [lang, setLang] = useState(() => {
    try {
      return normalizeLang(localStorage.getItem('pi-lang'));
    } catch {
      return 'zh';
    }
  });
  const tr = useCallback((key, vars) => translate(lang, key, vars), [lang]);
  const trRef = useRef(tr);
  trRef.current = tr;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('pi-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });

  const switchingRef = useRef(false);
  const snapshotRef = useRef();
  const pending = useRef(false);
  const pendingOps = useRef(0);
  const latest = useRef(new Map());
  const messagesVersionRef = useRef(new Map());
  const messagesRef = useRef([]);
  const activeKeyRef = useRef('');
  const sessionScopeRef = useRef(sessionScope);
  const selectionEpoch = useRef(0);
  const drafts = useRef(new Map());
  const draftRevisions = useRef(new Map());
  const composerRef = useRef();
  const threadSearchRef = useRef();
  const sessionListEpoch = useRef(0);
  const busyRef = useRef(false);
  const statusRef = useRef(status);
  statusRef.current = status;
  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const quoteHandlerRef = useRef();
  const forkHandlerRef = useRef();
  const toastSeq = useRef(0);
  const toastTimers = useRef(new Map());
  const autoTitledSessions = useRef(new Set());
  const aiTitledSessions = useRef(new Set());
  const manuallyRenamedSessions = useRef(new Set());
  const clearStreamRef = useRef(() => {});
  const switchSessionRef = useRef(async () => {});

  const {
    atBottom,
    setAtBottom,
    end,
    threadRef,
    messagesContainerRef,
    wasAtBottom,
    autoFollowRef,
    pendingBottomPinKey,
    pinToBottom,
    handleThreadWheel,
    handleThreadPointerDown,
    updateScrollPosition,
    scrollToBottom,
  } = useAutoScroll({ activeKey, messages, partial, tools, switching, switchingRef });

  useEffect(() => {
    switchingRef.current = switching;
  }, [switching]);

  const dismissToast = useCallback((id) => {
    const timer = toastTimers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimers.current.delete(id);
    }
    setToasts((old) => old.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback((text, tone = 'info') => {
    const id = ++toastSeq.current;
    setToasts((old) => [...old.slice(-2), { id, text, tone }]);
    if (tone !== 'error') {
      const timer = setTimeout(() => dismissToast(id), 2600);
      toastTimers.current.set(id, timer);
    }
  }, [dismissToast]);
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;

  const focusComposer = useCallback(() => {
    requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  const updateDraft = useCallback((key, value) => {
    draftRevisions.current.set(key, (draftRevisions.current.get(key) || 0) + 1);
    drafts.current.set(key, value);
    return draftRevisions.current.get(key);
  }, []);

  const invoke = useCallback(async (method, value) => {
    try {
      return await api.invoke(method, value);
    } catch (e) {
      setError(e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
      throw e;
    }
  }, []);

  const run = useCallback(async (fn) => {
    pendingOps.current += 1;
    setWorking(true);
    setError('');
    try {
      await fn();
    } catch {
      // Error banner already updated by invoke()
    } finally {
      pendingOps.current = Math.max(0, pendingOps.current - 1);
      setWorking(pendingOps.current > 0);
    }
  }, []);

  const cmd = useCallback(
    (type, value = {}) => invoke('command', { type, sessionKey: activeKeyRef.current, ...value }),
    [invoke],
  );
  const cmdRef = useRef(cmd);
  cmdRef.current = cmd;

  const {
    queuedBySession,
    pendingModelBySession,
    pendingThinkingBySession,
    abortedSessionsRef,
    updateSessionQueue,
    queuePendingModel,
    queuePendingThinking,
    applyPendingSwitches,
    flushNextQueued,
    steerQueuedItem,
    removeQueuedItem,
  } = useComposerQueue({
    activeKeyRef,
    busyRef,
    statusRef,
    levelsRef,
    setLevels,
    setBusy,
    setTurnStartedAt,
    setPendingUserMsg,
    cmdRef,
    pushToastRef,
    trRef,
  });

  const apply = useCallback((s) => {
    if (!s) return;
    const key = s.sessionKey || '';
    const previous = latest.current.get(key) || { revision: -1, sequence: -1 };
    if (s.revision < previous.revision || (s.revision === previous.revision && s.sequence < previous.sequence)) return;
    latest.current.set(key, { revision: s.revision, sequence: s.sequence });
    const prevKey = activeKeyRef.current;
    setActiveKey(key);
    if (prevKey !== key) {
      clearStreamRef.current();
      setPendingUserMsg(null);
      setTools({});
      setNotices(s.notices || {});
      setWidgets(s.widgets || {});
      setUsage(parseUsage(s.notices?.['harbor:usage']));
      setDraft(drafts.current.get(key) || '');
      pendingBottomPinKey.current = key;
      autoFollowRef.current = true;
      wasAtBottom.current = true;
      setAtBottom(true);
    } else if (s.notices?.['harbor:usage']) {
      setUsage(parseUsage(s.notices['harbor:usage']));
    }
    activeKeyRef.current = key;
    snapshotRef.current = s;
    setSnapshot(s);
    if (Number.isInteger(s.messagesVersion)) {
      messagesVersionRef.current.set(key, s.messagesVersion);
    }
    if (!s.messagesOmitted && Array.isArray(s.messages)) {
      messagesRef.current = s.messages;
      setMessages(s.messages);
      setPendingUserMsg((old) => {
        if (!old || old.sessionKey !== key) return old && old.sessionKey !== key ? null : old;
        const userCount = s.messages.filter((m) => m?.role === 'user').length;
        if (Number.isInteger(old.baselineUserCount)) {
          return userCount > old.baselineUserCount ? null : old;
        }
        const lastUser = [...s.messages].reverse().find((m) => m?.role === 'user');
        return lastUser && textOf(lastUser).trim() === textOf(old.message).trim() ? null : old;
      });
    }
    switchingRef.current = false;
    setSwitching(false);
    setStatus(s.connection || 'connected');
    setBusy(Boolean(s.state?.isStreaming));
    busyRef.current = Boolean(s.state?.isStreaming);
    setPendingResume(Boolean(s.pendingResume));
    setRequests(s.requests || []);
    setError(s.error || '');
    if (s.compatibility?.level === 'degraded' && s.version) {
      setUntestedNotice({ version: s.version, message: s.compatibility.message });
    } else {
      setUntestedNotice(null);
    }
  }, [autoFollowRef, pendingBottomPinKey, setAtBottom, wasAtBottom]);

  const applyCurrent = useCallback((s) => {
    if (s?.sessionKey === activeKeyRef.current) apply(s);
  }, [apply]);

  const recordPlugin = useCallback((event) => {
    if (event.type === 'extension_ui_request' && event.method === 'setStatus' && event.statusKey === 'harbor:usage') return;
    const key = event.sessionKey || activeKeyRef.current;
    const id = event.toolCallId || event.id || `${event.type}-${Date.now()}`;
    setPluginActivity((old) => {
      const list = old[key] || [];
      const item = {
        id,
        type: event.type,
        method: event.method,
        toolName: event.toolName,
        server: event.toolName?.match(/^mcp__(.+?)__/)?.[1],
        status:
          event.type === 'tool_execution_end'
            ? event.isError
              ? '失败'
              : '完成'
            : event.type === 'tool_execution_start'
              ? '运行中'
              : event.notifyType || '',
        message: event.message || event.error,
        detail: formatExtensionContent(
          event.result?.content?.filter?.((part) => part.type === 'text').map((part) => part.text) ||
            event.statusText ||
            event.widgetLines ||
            [],
        ).join('\n'),
        time: Date.now(),
      };
      const index = list.findIndex((entry) => entry.id === id);
      const next = [...list];
      if (index >= 0) next[index] = { ...next[index], ...item };
      else next.push(item);
      return { ...old, [key]: next.slice(-80) };
    });
  }, []);

  const openSettings = useCallback(() => {
    setSettings(true);
    setSkills(false);
    setPluginsOpen(false);
    setTreeOpen(false);
  }, []);

  const toggleSettings = useCallback(() => {
    setSettings((prev) => {
      const next = !prev;
      if (next) {
        setSkills(false);
        setPluginsOpen(false);
        setTreeOpen(false);
      }
      return next;
    });
  }, []);

  const toggleSkills = useCallback(() => {
    setSkills((prev) => {
      const opening = !prev;
      if (opening) {
        setSettings(false);
        setPluginsOpen(false);
        setTreeOpen(false);
      }
      return opening;
    });
  }, []);

  const togglePlugins = useCallback(() => {
    setPluginsOpen((prev) => {
      const opening = !prev;
      if (opening) {
        setSettings(false);
        setSkills(false);
        setTreeOpen(false);
      }
      return opening;
    });
  }, []);

  const loadBranchTree = useCallback(async (key = activeKeyRef.current) => {
    if (!key) return;
    setTreeLoading(true);
    try {
      const res = await invoke('session_tree', { sessionKey: key });
      if (key === activeKeyRef.current) setBranchNodes(Array.isArray(res?.nodes) ? res.nodes : []);
    } catch {
      if (key === activeKeyRef.current) setBranchNodes([]);
    } finally {
      if (key === activeKeyRef.current) setTreeLoading(false);
    }
  }, [invoke]);

  const toggleTree = useCallback(() => {
    setTreeOpen((prev) => {
      const opening = !prev;
      if (opening) {
        setSettings(false);
        setSkills(false);
        setPluginsOpen(false);
        void loadBranchTree();
      }
      return opening;
    });
  }, [loadBranchTree]);

  const navigateTreeNode = useCallback(async (entryId, summarize = false) => {
    if (!entryId || busyRef.current || working || statusRef.current !== 'connected') return;
    await run(async () => {
      const next = await invoke('navigate_tree', { sessionKey: activeKeyRef.current, entryId, summarize });
      if (next) apply(next);
      await loadBranchTree();
      pushToast(trRef.current(summarize ? 'toast.branchSummarized' : 'toast.branchSwitched'), 'ok');
    });
  }, [apply, invoke, loadBranchTree, pushToast, run, working]);

  const cycleTheme = useCallback(() => {
    setPaletteTheme((prev) => (prev === 'dark' ? 'light' : prev === 'light' ? 'system' : 'dark'));
  }, []);

  const changeLang = useCallback((next) => {
    const normalized = normalizeLang(next);
    setLang(normalized);
    try {
      localStorage.setItem('pi-lang', normalized);
    } catch {}
  }, []);

  const toggleLang = useCallback(() => {
    setLang((prev) => {
      const next = prev === 'en' ? 'zh' : 'en';
      try {
        localStorage.setItem('pi-lang', next);
      } catch {}
      return next;
    });
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((value) => {
      const next = !value;
      try {
        localStorage.setItem('pi-sidebar-collapsed', next ? '1' : '0');
      } catch {}
      return next;
    });
  }, []);

  const loadSessions = useCallback(
    async (key = activeKeyRef.current, { force = false, silent = false, scope = sessionScopeRef.current } = {}) => {
      const request = ++sessionListEpoch.current;
      if (!silent && key === activeKeyRef.current) {
        setSessionsState('loading');
        setSessionsError('');
      }
      try {
        const result = await invoke('sessions', { scope, ...(force ? { force: true } : {}) });
        if (key === activeKeyRef.current && request === sessionListEpoch.current) {
          setSessions(result);
          setSessionsState('loaded');
        }
      } catch (err) {
        if (!silent && key === activeKeyRef.current && request === sessionListEpoch.current) {
          setSessionsState('error');
          setSessionsError(err.message || '会话列表加载失败');
        }
      }
    },
    [invoke],
  );

  const changeSessionScope = useCallback((nextScope) => {
    const normalized = nextScope === 'workspace' ? 'workspace' : 'all';
    if (normalized === sessionScopeRef.current) return;
    sessionScopeRef.current = normalized;
    setSessionScope(normalized);
    try {
      localStorage.setItem('pi-session-scope', normalized);
    } catch {}
    void loadSessions(activeKeyRef.current, { force: true, scope: normalized });
  }, [loadSessions]);

  const loadLists = useCallback(async ({ forceSessions = false } = {}) => {
    const key = activeKeyRef.current;
    void loadSessions(key, { force: forceSessions });
    const result = await Promise.allSettled([
      cmd('get_commands', { sessionKey: key }),
      cmd('get_available_models', { sessionKey: key }),
      cmd('get_available_thinking_levels', { sessionKey: key }),
    ]);
    if (key !== activeKeyRef.current) return;
    if (result[0].status === 'fulfilled') {
      setCommands((result[0].value.commands || []).filter((c) => c?.name !== 'pi-navigate'));
    }
    if (result[1].status === 'fulfilled') setModels(result[1].value.models);
    if (result[2].status === 'fulfilled') setLevels(result[2].value.levels);
  }, [cmd, loadSessions]);

  const checkEnvironment = useCallback(async ({ openIfIssue = false, alwaysOpen = false } = {}) => {
    setSetupChecking(true);
    setSetupResultMessage('');
    setSetupResultTone('');
    try {
      const report = await api.invoke('check_environment');
      setSetupReport(report);
      if (alwaysOpen || (openIfIssue && report && !report.ok)) setSetupOpen(true);
      return report;
    } catch {
      if (alwaysOpen) setSetupOpen(true);
      return null;
    } finally {
      setSetupChecking(false);
    }
  }, []);

  const { clearStream } = useRpcEvents({
    api,
    invoke,
    apply,
    applyCurrent,
    loadLists,
    loadSessions,
    checkEnvironment,
    switchSession: (s) => switchSessionRef.current(s),
    recordPlugin,
    updateDraft,
    setDraft,
    updateSessionQueue,
    applyPendingSwitches,
    flushNextQueued,
    activeKeyRef,
    busyRef,
    messagesRef,
    messagesVersionRef,
    latest,
    toastTimers,
    aiTitledSessions,
    manuallyRenamedSessions,
    setWorkerThreads,
    setSetupLogs,
    setSnapshot,
    setPendingUserMsg,
    setStatus,
    setRetryAt,
    setError,
    setMessages,
    setCliSyncAt,
    setPendingResume,
    setBusy,
    setTurnStartedAt,
    setTools,
    setCompacting,
    setPartial,
    setRequests,
    setNotices,
    setWidgets,
    setUsage,
    parseUsage,
  });
  clearStreamRef.current = clearStream;

  const current = snapshot?.state;
  const chosen = requests[0];

  const sessionItems = useMemo(() => {
    const now = Date.now();
    const workerByPath = new Map(workerThreads.filter((w) => w.sessionFile).map((w) => [normPath(w.sessionFile), w]));
    const sessionPathSet = new Set(sessions.map((s) => normPath(s.path)));
    const combined = [
      ...sessions.map((s) => {
        const matched = workerByPath.get(normPath(s.path));
        return { ...s, ...matched, sessionKey: matched?.sessionKey || s.path };
      }),
      ...workerThreads
        .filter((w) => w.sessionFile && !sessionPathSet.has(normPath(w.sessionFile)))
        .map((w) => ({
          ...w,
          path: w.sessionFile,
          id: w.sessionKey,
          name: undefined,
          firstMessage: w.title || '新对话',
          modified: new Date(),
          messageCount: w.messageCount || 0,
        })),
    ];
    return combined.map((s) => ({
      ...s,
      effectiveArchived: isSessionEffectivelyArchived(s, now),
    }));
  }, [sessions, workerThreads]);

  const filtered = useMemo(() => {
    const query = filter.toLowerCase();
    return sessionItems
      .filter((s) => {
        const match = (s.name || s.firstMessage || s.id).toLowerCase().includes(query);
        if (!match) return false;
        if (sessionView === 'pinned') return s.pinned && !s.effectiveArchived;
        if (sessionView === 'archived') return Boolean(s.effectiveArchived);
        return !s.effectiveArchived;
      })
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        const ta = a.modified ? new Date(a.modified).getTime() : 0;
        const tb = b.modified ? new Date(b.modified).getTime() : 0;
        return tb - ta;
      });
  }, [filter, sessionItems, sessionView]);

  const currentSession = sessionItems.find((s) => normPath(s.path) === normPath(current?.sessionFile) || s.sessionKey === activeKey);
  const conversationTitle = current?.sessionName || currentSession?.name || currentSession?.firstMessage || tr('sidebar.newTitle');

  const {
    switchSession,
    newThread,
    reconnect,
    selectModel,
    selectThinkingLevel,
    compactContext,
    cloneSession,
    forkMessage,
    switchWorkspace,
    send,
    abortRun,
    setSessionFlag,
    closeBackgroundWorker,
    beginRename,
    cancelRename,
    saveRename,
    autoRenameSession,
    renameSessionFromSidebar,
  } = useSessionController({
    api,
    invoke,
    run,
    cmd,
    apply,
    loadLists,
    loadSessions,
    clearStream,
    pinToBottom,
    focusComposer,
    pushToast,
    trRef,
    activeKeyRef,
    snapshotRef,
    busyRef,
    messagesRef,
    messagesVersionRef,
    selectionEpoch,
    pending,
    switchingRef,
    pendingBottomPinKey,
    autoFollowRef,
    wasAtBottom,
    abortedSessionsRef,
    autoTitledSessions,
    aiTitledSessions,
    manuallyRenamedSessions,
    draftRevisions,
    composerRef,
    models,
    busy,
    working,
    compacting,
    status,
    error,
    draft,
    attachments,
    renameDraft,
    autoRenaming,
    conversationTitle,
    setLevels,
    setSwitching,
    setRetrySession,
    setError,
    setAtBottom,
    setTools,
    setAttachments,
    setCompacting,
    setBusy,
    setTurnStartedAt,
    setRetryAt,
    setSessions,
    setWorkerThreads,
    setRenaming,
    setRenameDraft,
    setAutoRenaming,
    setPendingResume,
    queuePendingModel,
    queuePendingThinking,
    updateSessionQueue,
    updateDraft,
    setDraft,
    setPendingUserMsg,
  });
  switchSessionRef.current = switchSession;

  const isFirstThemeRender = useRef(true);
  useEffect(() => {
    const root = document.documentElement;
    if (isFirstThemeRender.current) {
      isFirstThemeRender.current = false;
    } else {
      root.classList.add('theme-switching');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          root.classList.remove('theme-switching');
        });
      });
    }
    root.dataset.theme = paletteTheme;
    try {
      localStorage.setItem('pi-theme', paletteTheme);
    } catch {}
    void api.invoke('set_theme', { theme: paletteTheme }).catch(() => {});
  }, [paletteTheme]);

  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  }, [lang]);

  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const height = Math.min(el.scrollHeight, 180);
    el.style.height = `${height}px`;
    el.style.overflowY = el.scrollHeight > 180 ? 'auto' : 'hidden';
  }, [draft]);

  useKeyboardShortcuts({
    busy,
    paletteOpen,
    renaming,
    hasRequests: requests.length > 0,
    retryAt,
    threadSearchOpen,
    threadSearchRef,
    toggleSidebar,
    setPaletteOpen,
    focusComposer,
    newThread,
    setProcessOpen,
    toggleSettings,
    setThreadSearchOpen,
    setThreadSearch,
    abortRun,
    scrollToBottom,
  });

  const quoteText = useCallback((source) => {
    const cleaned = String(source || '').trim();
    if (!cleaned) return;
    const excerpt = cleaned.length > 600 ? `${cleaned.slice(0, 600)}…` : cleaned;
    const quoted = excerpt
      .split(/\r?\n/)
      .map((line) => `> ${line}`)
      .join('\n');
    const currentDraft = drafts.current.get(activeKeyRef.current) || '';
    const next = currentDraft.trim() ? `${currentDraft.replace(/\s+$/, '')}\n\n${quoted}\n\n` : `${quoted}\n\n`;
    updateDraft(activeKeyRef.current, next);
    setDraft(next);
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [updateDraft]);

  const resumeInterruptedTask = useCallback(async () => {
    const key = activeKeyRef.current;
    setPendingResume(false);
    await run(async () => {
      const next = await invoke('resume_task', { sessionKey: key });
      if (activeKeyRef.current === key && next) apply(next);
    });
  }, [apply, invoke, run]);

  const dismissPendingResume = useCallback(async () => {
    const key = activeKeyRef.current;
    setPendingResume(false);
    try {
      await invoke('dismiss_resume', { sessionKey: key });
    } catch {}
  }, [invoke]);

  const runSetupInstall = useCallback(async (action) => {
    if (setupInstalling) return;
    setSetupInstalling(true);
    setSetupLogs([]);
    setSetupResultMessage('');
    setSetupResultTone('');
    try {
      const res = await api.invoke('run_setup_install', { action });
      if (res?.ok) {
        if (res.needsRestart) {
          setSetupResultTone('ok');
          setSetupResultMessage(trRef.current('setup.doneRestart'));
        } else {
          setSetupResultTone('ok');
          setSetupResultMessage(trRef.current('setup.doneOk'));
          const refreshed = await checkEnvironment();
          if (refreshed?.ok) {
            try {
              apply(await invoke('boot'));
              setWorkerThreads(await invoke('threads'));
              await loadLists();
              setSetupOpen(false);
            } catch {}
          }
        }
      } else {
        setSetupResultTone('danger');
        setSetupResultMessage(trRef.current('setup.failed', { error: res?.error || `exit ${res?.code ?? '?'}` }));
      }
    } catch (err) {
      setSetupResultTone('danger');
      setSetupResultMessage(trRef.current('setup.failed', { error: err?.message || String(err) }));
    } finally {
      setSetupInstalling(false);
    }
  }, [apply, checkEnvironment, invoke, loadLists, setupInstalling]);

  const dismissUntestedNotice = useCallback(() => {
    if (untestedNotice?.version) {
      try {
        localStorage.setItem(`pi-seen-untested-${untestedNotice.version}`, '1');
      } catch {}
    }
    setUntestedNotice(null);
  }, [untestedNotice]);

  // Stable callbacks for React.memo(Sidebar) and React.memo(Composer)
  const handleOpenPalette = useCallback(() => setPaletteOpen(true), []);
  const handleChooseWorkspace = useCallback(() => {
    void run(async () => {
      const s = await invoke('choose_workspace');
      if (s) {
        apply(s);
        await loadLists({ forceSessions: true });
      }
    });
  }, [apply, invoke, loadLists, run]);
  const handleRefreshLists = useCallback(() => {
    void run(() => loadLists({ forceSessions: true }));
  }, [loadLists, run]);
  const handleReloadSessions = useCallback(() => {
    void loadSessions(activeKeyRef.current, { force: true });
  }, [loadSessions]);
  const handleChangeDraft = useCallback((value) => {
    updateDraft(activeKeyRef.current, value);
    setDraft(value);
  }, [updateDraft]);
  const handleAddAttachments = useCallback((items) => {
    setAttachments((old) => [...old, ...items].slice(0, 5));
  }, []);
  const handleRemoveAttachment = useCallback((id) => {
    setAttachments((old) => old.filter((item) => item.id !== id));
  }, []);

  const runPaletteAction = useCallback((action) => {
    setPaletteOpen(false);
    if (action.id === 'new') void newThread();
    else if (action.id === 'toggle-sidebar') {
      toggleSidebar();
      focusComposer();
    } else if (action.id === 'rename') beginRename();
    else if (action.id === 'auto-rename') void autoRenameSession();
    else if (action.id === 'search') {
      setThreadSearchOpen(true);
      requestAnimationFrame(() => threadSearchRef.current?.focus());
    } else if (action.id === 'focus') focusComposer();
    else if (action.id === 'process') setProcessOpen((value) => !value);
    else if (action.id === 'compact') void compactContext();
    else if (action.id === 'clone') void cloneSession();
    else if (action.id === 'tree') toggleTree();
    else if (action.id === 'settings') openSettings();
    else if (action.id === 'commands') toggleSkills();
    else if (action.id === 'theme') cycleTheme();
    else if (action.id === 'lang') toggleLang();
    else if (action.id === 'workspace') handleChooseWorkspace();
    else if (action.id.startsWith('ws:')) void switchWorkspace(action.payload.cwd);
    else if (action.id === 'export') {
      void run(async () => {
        const out = await invoke('export', { sessionKey: activeKeyRef.current });
        if (out) pushToast(trRef.current('toast.exported'), 'ok');
      });
    } else if (action.id === 'handoff') void run(() => invoke('open_cli', { sessionKey: activeKeyRef.current, resume: true }));
    else if (action.id.startsWith('model:')) void selectModel(action.payload.provider, action.payload.modelId);
    else if (action.id.startsWith('thinking:')) void selectThinkingLevel(action.payload.level);
    else if (action.id.startsWith('slash:')) {
      const value = `/${action.payload.name} `;
      updateDraft(activeKeyRef.current, value);
      setDraft(value);
      focusComposer();
    } else if (action.id.startsWith('session:')) {
      void switchSession(action.payload.session);
    }
  }, [
    autoRenameSession,
    beginRename,
    cloneSession,
    compactContext,
    cycleTheme,
    focusComposer,
    handleChooseWorkspace,
    invoke,
    newThread,
    openSettings,
    pushToast,
    run,
    selectModel,
    selectThinkingLevel,
    switchSession,
    switchWorkspace,
    toggleLang,
    toggleSidebar,
    toggleSkills,
    toggleTree,
    updateDraft,
  ]);

  const visibleNotices = useMemo(
    () =>
      Object.entries(notices)
        .filter(([key]) => key !== 'harbor:usage' && key !== 'harbor:compatibility' && key !== 'harbor:version' && key !== 'harbor:navigate')
        .flatMap(([key, value]) => {
          const lines = formatExtensionContent(value);
          return lines.length ? [[key, lines.join('\n')]] : [];
        }),
    [notices],
  );

  const subagentData = useMemo(() => parseSubagentWidgets(widgets), [widgets]);

  const transcript = useMemo(() => {
    const base = groupTranscriptMessages(messages);
    if (!pendingUserMsg || pendingUserMsg.sessionKey !== activeKey) return base;
    const realUserCount = messages.filter((m) => m?.role === 'user').length;
    if (Number.isInteger(pendingUserMsg.baselineUserCount) && realUserCount > pendingUserMsg.baselineUserCount) {
      return base;
    }
    if (!Number.isInteger(pendingUserMsg.baselineUserCount)) {
      const lastUser = [...base].reverse().find((entry) => entry?.message?.role === 'user');
      if (lastUser && textOf(lastUser.message).trim() === textOf(pendingUserMsg.message).trim()) return base;
    }
    return [...base, { message: pendingUserMsg.message, steps: [], toolResults: [], totalDurationMs: 0 }];
  }, [activeKey, messages, pendingUserMsg]);

  const liveSteps = useMemo(() => convertToolsToSteps(tools), [tools]);
  const isTurnLive = busy || Boolean(partial) || liveSteps.length > 0;
  const { settledTranscript, liveTurn } = useMemo(() => {
    if (!isTurnLive) return { settledTranscript: transcript, liveTurn: null };
    let lastUserIdx = -1;
    for (let i = transcript.length - 1; i >= 0; i -= 1) {
      if (transcript[i]?.message?.role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    const trailing = transcript.slice(lastUserIdx + 1);
    const trailingSteps = [];
    for (const entry of trailing) {
      if (Array.isArray(entry.steps)) trailingSteps.push(...entry.steps);
    }
    const lastTrailingAssistant = [...trailing].reverse().find((e) => e.message?.role === 'assistant')?.message;
    const liveMessage = partial || lastTrailingAssistant || { role: 'assistant', content: [] };
    if (partial && trailing.length) {
      for (const entry of trailing) {
        if (entry.message?.role === 'assistant') {
          const t = textOf(entry.message).trim();
          if (t && !trailingSteps.some((s) => s.kind === 'note' && s.text === t)) {
            trailingSteps.push({ kind: 'note', id: `live-note-${trailingSteps.length}`, text: t });
          }
        }
      }
    }
    return {
      settledTranscript: transcript.slice(0, lastUserIdx + 1),
      liveTurn: { message: liveMessage, steps: trailingSteps },
    };
  }, [isTurnLive, partial, transcript]);

  const { threadMatches, processMatchSet } = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!threadSearchOpen || !q) return { threadMatches: [], processMatchSet: new Set() };
    const hits = [];
    const inProcess = new Set();
    transcript.forEach(({ message, steps = [] }, index) => {
      const bodyHit = textOf(message).toLowerCase().includes(q);
      const stepHit = steps.some((step) => {
        const haystack = [
          step.text,
          step.name,
          step.resultText,
          typeof step.args === 'string' ? step.args : step.args ? JSON.stringify(step.args) : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
      if (bodyHit || stepHit) hits.push(index);
      if (stepHit) inProcess.add(index);
    });
    return { threadMatches: hits, processMatchSet: inProcess };
  }, [threadSearch, threadSearchOpen, transcript]);
  const activeMatchTranscriptIndex = threadMatches.length ? threadMatches[threadMatchIndex % threadMatches.length] : -1;

  const stableQuote = useCallback((source) => quoteHandlerRef.current?.(source), []);
  const stableFork = useCallback((id) => forkHandlerRef.current?.(id), []);
  quoteHandlerRef.current = quoteText;
  forkHandlerRef.current = forkMessage;
  const threadMatchSet = useMemo(() => new Set(threadMatches), [threadMatches]);

  useEffect(() => {
    setThreadMatchIndex(0);
  }, [threadSearch, activeKey]);

  useEffect(() => {
    if (activeMatchTranscriptIndex < 0 || !threadRef.current) return;
    const target = threadRef.current.querySelector(`[data-message-index="${activeMatchTranscriptIndex}"]`);
    target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [activeMatchTranscriptIndex, threadMatchIndex, threadRef]);

  // Clear CSS highlights only on unmount or when search closes/empties (not on every streaming chunk).
  const lastHighlightAtRef = useRef(0);
  const highlightTimerRef = useRef(0);
  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (typeof CSS !== 'undefined' && CSS.highlights) {
        CSS.highlights.delete('pi-search');
        CSS.highlights.delete('pi-search-active');
      }
    };
  }, []);

  useEffect(() => {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return undefined;
    const q = threadSearch.trim().toLowerCase();
    const root = threadRef.current;
    if (!threadSearchOpen || !q || !root) {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = 0;
      }
      CSS.highlights.delete('pi-search');
      CSS.highlights.delete('pi-search-active');
      return undefined;
    }
    const runHighlight = () => {
      highlightTimerRef.current = 0;
      lastHighlightAtRef.current = performance.now();
      const otherRanges = [];
      const activeRanges = [];
      const activeEl =
        activeMatchTranscriptIndex >= 0
          ? root.querySelector(`[data-message-index="${activeMatchTranscriptIndex}"]`)
          : null;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (parent && parent.closest('.message-actions, .stream-cursor')) continue;
        const text = node.nodeValue || '';
        const lower = text.toLowerCase();
        let idx = lower.indexOf(q);
        while (idx !== -1) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + q.length);
          if (activeEl && activeEl.contains(node)) activeRanges.push(range);
          else otherRanges.push(range);
          idx = lower.indexOf(q, idx + q.length);
        }
      }
      if (otherRanges.length) CSS.highlights.set('pi-search', new Highlight(...otherRanges));
      else CSS.highlights.delete('pi-search');
      if (activeRanges.length) CSS.highlights.set('pi-search-active', new Highlight(...activeRanges));
      else CSS.highlights.delete('pi-search-active');
    };
    if (!partial) {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = 0;
      }
      runHighlight();
      return undefined;
    }
    const elapsed = performance.now() - lastHighlightAtRef.current;
    if (elapsed >= 250) {
      runHighlight();
    } else if (!highlightTimerRef.current) {
      highlightTimerRef.current = setTimeout(runHighlight, 250 - elapsed);
    }
    return undefined;
  }, [activeMatchTranscriptIndex, messages, partial, threadRef, threadSearch, threadSearchOpen]);

  useEffect(() => {
    if (treeOpen && status === 'connected') void loadBranchTree(activeKey);
  }, [activeKey, loadBranchTree, messages.length, status, treeOpen]);

  const hasBackgroundBusy = useMemo(
    () => workerThreads.some((t) => t.busy || t.pendingResume || t.hasPendingInput),
    [workerThreads],
  );
  const inspectorOpen = settings || pluginsOpen || skills || treeOpen;

  return (
    <I18nProvider lang={lang} setLang={changeLang}>
      <div className={`shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <Sidebar
        snapshot={snapshot}
        activeKey={activeKey}
        current={current}
        working={working}
        busy={busy}
        hasBackgroundBusy={hasBackgroundBusy}
        sessionView={sessionView}
        setSessionView={setSessionView}
        sessionScope={sessionScope}
        onChangeSessionScope={changeSessionScope}
        filter={filter}
        setFilter={setFilter}
        filtered={filtered}
        sessionItems={sessionItems}
        sessionsState={sessionsState}
        sessionsError={sessionsError}
        collapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
        onOpenPalette={handleOpenPalette}
        onNewThread={newThread}
        onChooseWorkspace={handleChooseWorkspace}
        onRefreshLists={handleRefreshLists}
        onReloadSessions={handleReloadSessions}
        onSwitchSession={switchSession}
        onRenameSession={renameSessionFromSidebar}
        onSetSessionFlag={setSessionFlag}
        onCloseWorker={closeBackgroundWorker}
        onToggleSettings={toggleSettings}
      />
      <main>
        <header>
          <div className="conversation-heading">
            {sidebarCollapsed && (
              <div className="collapsed-nav-controls">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={tr('sidebar.expand')}
                  title={`${tr('sidebar.expand')} · Ctrl+B`}
                  onClick={toggleSidebar}
                >
                  <SidebarIcon size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={tr('sidebar.newChat')}
                  title={`${tr('sidebar.newChat')} · Ctrl+N`}
                  onClick={() => void newThread()}
                >
                  <PlusIcon size={15} />
                </button>
              </div>
            )}
            {renaming ? (
              <form className="rename-session-form" onSubmit={saveRename}>
                <input
                  autoFocus
                  maxLength={120}
                  aria-label={tr('header.sessionNameLabel')}
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelRename();
                    }
                  }}
                />
                <button type="submit" aria-label={tr('header.saveName')} title={`${tr('common.save')} · Enter`} disabled={!renameDraft.trim() || working}>
                  ✓
                </button>
                <button type="button" aria-label={tr('header.cancelRename')} title={`${tr('common.cancel')} · Esc`} onClick={cancelRename}>
                  ×
                </button>
              </form>
            ) : (
              <div className="conversation-title">
                <h1 title={tr('header.renameDoubleClick')} onDoubleClick={() => beginRename()}>
                  {conversationTitle}
                </h1>
                <button
                  type="button"
                  className="rename-session"
                  aria-label={tr('header.rename')}
                  title={tr('header.rename')}
                  disabled={busy || working || !current?.sessionFile}
                  onClick={() => beginRename()}
                >
                  <EditIcon size={13} />
                </button>
                {messages.length > 0 && (
                  <button
                    type="button"
                    className={`auto-rename-btn ${autoRenaming ? 'busy' : ''}`}
                    aria-label={tr('header.autoRename')}
                    title={autoRenaming ? tr('header.autoRenaming') : tr('header.autoRenameTitle')}
                    disabled={autoRenaming || working || !current?.sessionFile || status !== 'connected'}
                    onClick={() => void autoRenameSession()}
                  >
                    <SparkleIcon size={13} />
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="header-actions">
            {messages.length > 0 && (
              <button
                type="button"
                className={`icon-btn branch-toggle-btn ${treeOpen ? 'active' : ''}`}
                aria-label={tr('header.branchTree')}
                aria-pressed={treeOpen}
                title={tr('header.branchTreeTitle')}
                onClick={toggleTree}
              >
                <BranchIcon size={14} />
              </button>
            )}
            <button
              className="process-toggle"
              aria-pressed={processOpen}
              title={tr('header.processToggleTitle')}
              onClick={() => setProcessOpen(!processOpen)}
            >
              {processOpen ? tr('header.collapseAll') : tr('header.expandAll')}
            </button>
            <button
              type="button"
              className="lang-toggle-btn"
              aria-label={tr('settings.language')}
              title={lang === 'en' ? '切换为中文' : 'Switch to English'}
              onClick={toggleLang}
            >
              {lang === 'en' ? '中文' : 'EN'}
            </button>
            <CountdownStatus status={status} busy={busy} retryAt={retryAt} />
          </div>
        </header>

        {error && error.startsWith('会话已交接到 PI CLI。') && (
          <div className="cli-follow-banner" role="status">
            <span className="cli-follow-dot" aria-hidden="true" />
            <span>
              {tr('banner.cliFollow')}
              {cliSyncAt ? tr('banner.cliFollowSync', { time: new Date(cliSyncAt).toLocaleTimeString(lang === 'en' ? 'en-US' : 'zh-CN', { hour12: false }) }) : ''}
            </span>
            <button type="button" onClick={() => void reconnect()}>
              {tr('banner.cliReconnect')}
            </button>
          </div>
        )}

        {untestedNotice && (
          <div className="untested-banner" role="status">
            <span>{untestedNotice.message}</span>
            <button type="button" onClick={dismissUntestedNotice} aria-label={tr('banner.gotIt')}>
              {tr('banner.gotIt')}
            </button>
          </div>
        )}

        {pendingResume && !busy && status === 'connected' && (
          <div className="resume-banner" role="status">
            <span>{tr('banner.resumePrompt')}</span>
            <div className="resume-banner-actions">
              <button type="button" className="resume-primary" onClick={() => void resumeInterruptedTask()}>
                {tr('banner.resumeAction')}
              </button>
              <button type="button" onClick={() => void dismissPendingResume()}>
                {tr('common.ignore')}
              </button>
            </div>
          </div>
        )}

        {error && !error.startsWith('会话已交接到 PI CLI。') && (
          <div className="error" role="alert">
            <span>{error}</span>
            <button onClick={() => (retrySession ? void switchSession(retrySession) : void reconnect())}>
              {retrySession ? tr('banner.retryOpen') : snapshot ? tr('banner.reconnect') : tr('banner.retryStart')}
            </button>
            <button
              onClick={() => {
                setRetrySession('');
                setError('');
              }}
              aria-label={tr('banner.closeError')}
            >
              ×
            </button>
          </div>
        )}

        <div className={`main-body ${inspectorOpen ? 'inspector-open' : ''}`}>
          <div className="conversation-pane">
            {threadSearchOpen && (
              <div className="thread-search-bar" role="search" aria-label={tr('thread.searchLabel')}>
                <input
                  ref={threadSearchRef}
                  type="search"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder={tr('thread.searchPlaceholder')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent?.isComposing && e.keyCode !== 229 && threadMatches.length) {
                      e.preventDefault();
                      setThreadMatchIndex((i) => (e.shiftKey ? (i - 1 + threadMatches.length) % threadMatches.length : (i + 1) % threadMatches.length));
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setThreadSearchOpen(false);
                      setThreadSearch('');
                    }
                  }}
                />
                <span className="thread-search-count">
                  {threadSearch.trim() ? (threadMatches.length ? `${(threadMatchIndex % threadMatches.length) + 1} / ${threadMatches.length}` : tr('thread.searchZero')) : ''}
                </span>
                <button
                  type="button"
                  aria-label={tr('thread.searchPrev')}
                  disabled={!threadMatches.length}
                  onClick={() => setThreadMatchIndex((i) => (i - 1 + threadMatches.length) % threadMatches.length)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={tr('thread.searchNext')}
                  disabled={!threadMatches.length}
                  onClick={() => setThreadMatchIndex((i) => (i + 1) % threadMatches.length)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={tr('thread.searchClose')}
                  onClick={() => {
                    setThreadSearchOpen(false);
                    setThreadSearch('');
                  }}
                >
                  <CloseIcon size={12} />
                </button>
              </div>
            )}
            <div className="thread-stage">
            <section
              ref={threadRef}
              onScroll={updateScrollPosition}
              onWheel={handleThreadWheel}
              onPointerDown={handleThreadPointerDown}
              className={
                'thread ' +
                (switching ? 'switching ' : '') +
                (!messages.length && !pendingUserMsg && !partial && !isTurnLive ? 'empty' : '') +
                (settings ? ' settings-open' : '')
              }
              aria-label={tr('sidebar.conversations')}
              aria-busy={switching}
            >
              {!messages.length && !pendingUserMsg && !partial && !isTurnLive && (
                <div className="welcome">
                  <div className="mark">π</div>
                  <h2>{tr('welcome.title')}</h2>
                  <p title={snapshot?.cwd || undefined}>{formatShortWorkspace(snapshot?.cwd, 2, lang)}</p>
                  <div className="starter-chips" aria-label={tr('welcome.startersLabel')}>
                    {[
                      [tr('starter.1.label'), tr('starter.1.prompt')],
                      [tr('starter.2.label'), tr('starter.2.prompt')],
                      [tr('starter.3.label'), tr('starter.3.prompt')],
                    ].map(([label, prompt]) => (
                      <button
                        key={label}
                        type="button"
                        className="starter-chip"
                        onClick={() => {
                          updateDraft(activeKeyRef.current, prompt);
                          setDraft(prompt);
                          requestAnimationFrame(() => composerRef.current?.focus());
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="messages" ref={messagesContainerRef}>
                {switching && (
                  <div className="switch-progress" role="status">
                    {tr('thread.switching')}
                  </div>
                )}
                {settledTranscript.map(({ message, toolResults, steps, totalDurationMs }, index) => (
                  <Message
                    key={`${current?.sessionFile || 'live'}-${message.id || message.timestamp || `${message.role}-${index}`}`}
                    message={message}
                    toolResults={toolResults}
                    steps={steps}
                    totalDurationMs={totalDurationMs}
                    processOpen={processOpen}
                    searchHitInProcess={processMatchSet.has(index)}
                    messageIndex={index}
                    searchMatch={threadMatchSet.has(index)}
                    highlighted={activeMatchTranscriptIndex === index}
                    isLast={index === settledTranscript.length - 1 && !liveTurn}
                    onQuote={stableQuote}
                    onFork={!busy && !working && status === 'connected' ? stableFork : undefined}
                  />
                ))}
                {liveTurn && (
                  <Message
                    key={`${current?.sessionFile || 'live'}-active-turn`}
                    message={liveTurn.message}
                    steps={liveTurn.steps}
                    liveSteps={liveSteps}
                    streaming
                    turnStartedAt={turnStartedAt}
                    activeTools={tools}
                    processOpen={processOpen}
                  />
                )}
                <div ref={end} />
              </div>
            </section>

            {!atBottom && (messages.length > 0 || Boolean(pendingUserMsg) || partial) && (
              <button type="button" className="jump-bottom" onClick={scrollToBottom}>
                {busy || partial ? tr('thread.jumpNew') : tr('thread.jumpBottom')}
              </button>
            )}
            </div>

            {visibleNotices.length > 0 && (
              <div className="notices" role="status">
                {visibleNotices.slice(-3).map(([k, v]) => (
                  <span key={k}>{v}</span>
                ))}
              </div>
            )}

            <SubagentTray {...subagentData} />

            <Composer
              composerRef={composerRef}
              draft={draft}
              onChangeDraft={handleChangeDraft}
              attachments={attachments}
              queuedMessages={queuedBySession[activeKey] || EMPTY_ARRAY}
              onSteerQueued={steerQueuedItem}
              onRemoveQueued={removeQueuedItem}
              pendingModel={pendingModelBySession[activeKey] || null}
              pendingThinking={pendingThinkingBySession[activeKey] || ''}
              onAddAttachments={handleAddAttachments}
              onRemoveAttachment={handleRemoveAttachment}
              onNotify={pushToast}
              commands={commands}
              models={models}
              levels={levels}
              cwd={snapshot?.cwd || ''}
              usage={usage}
              current={current}
              busy={busy}
              working={working}
              compacting={compacting}
              retryAt={retryAt}
              status={status}
              onSelectModel={selectModel}
              onSelectThinkingLevel={selectThinkingLevel}
              onSend={send}
              onAbort={abortRun}
              onCompact={compactContext}
            />
          </div>

          <InspectorPanels
            settings={settings}
            skills={skills}
            pluginsOpen={pluginsOpen}
            treeOpen={treeOpen}
            branchNodes={branchNodes}
            treeLoading={treeLoading}
            snapshot={snapshot}
            current={current}
            models={models}
            levels={levels}
            commands={commands}
            pluginActivity={pluginActivity}
            activeKey={activeKey}
            busy={busy}
            working={working}
            status={status}
            paletteTheme={paletteTheme}
            onCloseSettings={() => setSettings(false)}
            onCloseSkills={() => setSkills(false)}
            onClosePlugins={() => setPluginsOpen(false)}
            onCloseTree={() => setTreeOpen(false)}
            onRefreshTree={() => void loadBranchTree()}
            onNavigateTree={(id, summarize) => void navigateTreeNode(id, summarize)}
            onForkNode={(id) => void forkMessage(id)}
            onSelectModel={(provider, modelId) => void selectModel(provider, modelId)}
            onSelectThinkingLevel={(level) => void selectThinkingLevel(level)}
            onChooseAgentDir={() =>
              run(async () => {
                const s = await invoke('choose_agent_directory');
                if (s) {
                  apply(s);
                  await loadLists({ forceSessions: true });
                }
              })
            }
            onSwitchWorkspace={(dir) => void switchWorkspace(dir)}
            onLoadProjectResources={() =>
              run(async () => {
                const s = await invoke('load_project_resources', { sessionKey: activeKeyRef.current });
                if (s) {
                  apply(s);
                  await loadLists({ forceSessions: true });
                }
              })
            }
            onOpenCli={(resume) => run(() => invoke('open_cli', { sessionKey: activeKeyRef.current, ...(resume ? { resume: true } : {}) }))}
            onOpenLogsDir={() => run(() => invoke('open_logs_dir'))}
            onCopyDiagnostics={() =>
              run(async () => {
                const res = await invoke('get_diagnostics_summary');
                if (res?.summary) {
                  setDiagSummary(res.summary);
                  setDiagOpen(true);
                }
              })
            }
            onCheckSetup={() => void checkEnvironment({ alwaysOpen: true })}
            onExport={() =>
              run(async () => {
                const out = await invoke('export', { sessionKey: activeKeyRef.current });
                if (out) pushToast(tr('toast.exported'), 'ok');
              })
            }
            onCompact={() => void compactContext()}
            onCloneSession={() => void cloneSession()}
            onSelectTheme={(next) => {
              setPaletteTheme(next);
            }}
            onToggleSkills={toggleSkills}
            onTogglePlugins={togglePlugins}
            onPickCommand={(name) => {
              const value = `/${name} `;
              updateDraft(activeKeyRef.current, value);
              setDraft(value);
              setSkills(false);
              focusComposer();
            }}
          />
        </div>
      </main>

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((item) => (
            <div key={item.id} className={`toast-item tone-${item.tone}`}>
              <span>{item.text}</span>
              {item.tone === 'error' && (
                <button type="button" aria-label={tr('common.close')} onClick={() => dismissToast(item.id)}>
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => {
          setPaletteOpen(false);
          focusComposer();
        }}
        processOpen={processOpen}
        sidebarCollapsed={sidebarCollapsed}
        canRename={Boolean(current?.sessionFile)}
        canAutoRename={Boolean(current?.sessionFile && messages.length)}
        commands={commands}
        models={models}
        levels={levels}
        sessions={sessionItems}
        recentWorkspaces={snapshot?.recentWorkspaces || []}
        cwd={snapshot?.cwd || ''}
        current={current}
        paletteTheme={paletteTheme}
        busy={busy}
        working={working}
        status={status}
        onRunAction={runPaletteAction}
      />

      {chosen && (
        <UiDialog
          key={chosen.id}
          request={chosen}
          onRespond={async (value) => {
            try {
              await invoke('ui_response', { sessionKey: activeKeyRef.current, id: chosen.id, ...value });
            } catch (err) {
              if (!String(err?.message || '').includes('该请求已结束')) throw err;
            }
            setRequests((old) => old.filter((r) => r.id !== chosen.id));
          }}
        />
      )}

      <DiagnosticsModal
        open={diagOpen}
        summary={diagSummary}
        onClose={() => setDiagOpen(false)}
        onCopied={() => pushToast(tr('toast.diagnosticsCopied'), 'ok')}
        onOpenLogsDir={() => void run(() => invoke('open_logs_dir'))}
      />

      <SetupModal
        open={setupOpen}
        report={setupReport}
        checking={setupChecking}
        installing={setupInstalling}
        logs={setupLogs}
        resultMessage={setupResultMessage}
        resultTone={setupResultTone}
        onClose={() => setSetupOpen(false)}
        onRecheck={() => void checkEnvironment({ alwaysOpen: true })}
        onInstall={(action) => void runSetupInstall(action)}
        onChooseAgentDir={() =>
          run(async () => {
            const s = await invoke('choose_agent_directory');
            if (s) {
              apply(s);
              await loadLists({ forceSessions: true });
              setSetupOpen(false);
            }
          })
        }
        onOpenExternal={(target) => void api.invoke('open_setup_url', { target }).catch(() => {})}
        onConnect={() => {
          setSetupOpen(false);
          void reconnect();
        }}
      />
    </div>
    </I18nProvider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
