import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { retryDesktopConnection } from './retry-action.mjs';
import {
  applyPromptOutcomeToQueue,
  clearSteerItems,
  removeDeliveredSteer,
  resolvePromptDisposition,
} from './queue-policy.mjs';
import {
  isUserScrollUpWheel,
  resolveScrollFollowState,
} from './scroll-policy.mjs';
import {
  formatExtensionContent,
  formatShortWorkspace,
  isSessionEffectivelyArchived,
  parseSubagentWidgets,
  suggestSessionTitle,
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
import { BranchIcon, CloseIcon, EditIcon, PlusIcon, SettingsIcon, SidebarIcon, SparkleIcon } from './components/Icons.jsx';
import { normalizeLang, t as translate } from './i18n.mjs';
import { I18nProvider } from './i18n-context.jsx';
import './style.css';

const api = window.harbor;

function parseUsage(value) {
  try {
    return typeof value === 'string' ? JSON.parse(value) : value || null;
  } catch {
    return null;
  }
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
  const [queuedBySession, setQueuedBySession] = useState({});
  const [pendingModelBySession, setPendingModelBySession] = useState({});
  const [pendingThinkingBySession, setPendingThinkingBySession] = useState({});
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
  const [atBottom, setAtBottom] = useState(true);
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
  const tr = (key, vars) => translate(lang, key, vars);
  const trRef = useRef(tr);
  trRef.current = tr;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('pi-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });

  const end = useRef();
  const threadRef = useRef();
  const messagesContainerRef = useRef();
  const wasAtBottom = useRef(true);
  const autoFollowRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const bottomPinRafRef = useRef(0);
  const switchingRef = useRef(false);
  const stream = useRef(null);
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
  const pendingBottomPinKey = useRef('');
  const composerRef = useRef();
  const threadSearchRef = useRef();
  const sessionListEpoch = useRef(0);
  const streamFrame = useRef(0);
  const streamTimer = useRef(0);
  const streamLastFlushAt = useRef(0);
  const pendingModelRef = useRef({});
  const pendingThinkingRef = useRef({});
  const applyingPendingRef = useRef(new Set());
  const queuedBySessionRef = useRef({});
  const abortedSessionsRef = useRef(new Set());
  const flushingQueueRef = useRef(new Set());
  const busyRef = useRef(false);
  const quoteHandlerRef = useRef();
  const forkHandlerRef = useRef();
  const toastSeq = useRef(0);
  const toastTimers = useRef(new Map());
  const autoTitledSessions = useRef(new Set());
  const aiTitledSessions = useRef(new Set());
  const manuallyRenamedSessions = useRef(new Set());

  function updateSessionQueue(key, updater) {
    const prev = queuedBySessionRef.current[key] || [];
    const next = updater(prev);
    queuedBySessionRef.current = { ...queuedBySessionRef.current, [key]: next };
    setQueuedBySession((old) => ({ ...old, [key]: next }));
    return next;
  }

  async function applyPendingSwitches(settledKey) {
    if (!settledKey || applyingPendingRef.current.has(settledKey)) return;
    const nextModel = pendingModelRef.current[settledKey];
    const nextThinking = pendingThinkingRef.current[settledKey];
    if (!nextModel && !nextThinking) return;
    applyingPendingRef.current.add(settledKey);
    try {
      let availableLevels = settledKey === activeKeyRef.current ? levels : null;
      let modelApplied = !nextModel;
      if (nextModel) {
        try {
          await cmd('set_model', { sessionKey: settledKey, provider: nextModel.provider, modelId: nextModel.modelId });
          const result = await cmd('get_available_thinking_levels', { sessionKey: settledKey });
          if (Array.isArray(result?.levels)) {
            availableLevels = result.levels;
            if (settledKey === activeKeyRef.current) setLevels(result.levels);
          }
          delete pendingModelRef.current[settledKey];
          setPendingModelBySession((old) => {
            if (!old[settledKey]) return old;
            const copy = { ...old };
            delete copy[settledKey];
            return copy;
          });
          modelApplied = true;
        } catch (err) {
          pushToast(trRef.current('toast.modelSwitchFailed', { error: err?.message || String(err) }), 'error');
        }
      }
      if (nextThinking && modelApplied) {
        if (nextModel && Array.isArray(availableLevels) && availableLevels.length > 0 && !availableLevels.includes(nextThinking)) {
          delete pendingThinkingRef.current[settledKey];
          setPendingThinkingBySession((old) => {
            if (!old[settledKey]) return old;
            const copy = { ...old };
            delete copy[settledKey];
            return copy;
          });
          pushToast(trRef.current('toast.thinkingUnsupported', { label: nextThinking }), 'info');
        } else {
          try {
            await cmd('set_thinking_level', { sessionKey: settledKey, level: nextThinking });
            delete pendingThinkingRef.current[settledKey];
            setPendingThinkingBySession((old) => {
              if (!old[settledKey]) return old;
              const copy = { ...old };
              delete copy[settledKey];
              return copy;
            });
          } catch (err) {
            pushToast(trRef.current('toast.thinkingSwitchFailed', { error: err?.message || String(err) }), 'error');
          }
        }
      }
    } finally {
      applyingPendingRef.current.delete(settledKey);
    }
  }

  async function flushNextQueued(settledKey) {
    if (!settledKey) return;
    // Clear any in-flight steer items that completed with the turn.
    updateSessionQueue(settledKey, clearSteerItems);
    if (abortedSessionsRef.current.has(settledKey)) {
      abortedSessionsRef.current.delete(settledKey);
      return;
    }
    if (flushingQueueRef.current.has(settledKey)) return;
    const pending = queuedBySessionRef.current[settledKey] || [];
    const nextItem = pending.find((item) => item.mode === 'followUp');
    if (!nextItem) return;
    flushingQueueRef.current.add(settledKey);
    updateSessionQueue(settledKey, (list) => list.filter((item) => item.id !== nextItem.id));
    if (settledKey === activeKeyRef.current) {
      setBusy(true);
      busyRef.current = true;
      setTurnStartedAt(Date.now());
    }
    try {
      const result = await cmd('prompt', {
        sessionKey: settledKey,
        message: nextItem.text,
        ...(nextItem.images?.length ? { images: nextItem.images } : {}),
      });
      const outcome = resolvePromptDisposition(result?.disposition, { wasBusy: false });
      updateSessionQueue(settledKey, (list) =>
        applyPromptOutcomeToQueue(list, {
          id: nextItem.id,
          item: nextItem,
          disposition: result?.disposition,
          wasBusy: false,
        }),
      );
      if (settledKey === activeKeyRef.current) {
        if (outcome.busy === false) {
          setBusy(false);
          busyRef.current = false;
          setTurnStartedAt(0);
        } else if (outcome.busy === true) {
          setBusy(true);
          busyRef.current = true;
          setTurnStartedAt((old) => old || Date.now());
        }
      }
    } catch (err) {
      // Restore item to the front of the queue so nothing is silently lost.
      updateSessionQueue(settledKey, (list) => [nextItem, ...list]);
      if (settledKey === activeKeyRef.current) {
        setBusy(false);
        busyRef.current = false;
        setTurnStartedAt(0);
      }
      pushToast(err?.message || String(err), 'error');
    } finally {
      flushingQueueRef.current.delete(settledKey);
    }
  }

  async function steerQueuedItem(id) {
    const key = activeKeyRef.current;
    const item = (queuedBySessionRef.current[key] || []).find((entry) => entry.id === id);
    if (!item || status !== 'connected') return;
    abortedSessionsRef.current.delete(key);
    const isNowBusy = busyRef.current;
    if (isNowBusy) {
      updateSessionQueue(key, (list) => list.map((entry) => (entry.id === id ? { ...entry, mode: 'steer' } : entry)));
    } else {
      updateSessionQueue(key, (list) => list.filter((entry) => entry.id !== id));
      setBusy(true);
      busyRef.current = true;
      setTurnStartedAt(Date.now());
    }
    try {
      const result = await cmd('prompt', {
        sessionKey: key,
        message: item.text,
        ...(item.images?.length ? { images: item.images } : {}),
        ...(isNowBusy ? { streamingBehavior: 'steer' } : {}),
      });
      const outcome = resolvePromptDisposition(result?.disposition, { wasBusy: isNowBusy });
      updateSessionQueue(key, (list) =>
        applyPromptOutcomeToQueue(list, {
          id,
          item,
          disposition: result?.disposition,
          wasBusy: isNowBusy,
        }),
      );
      if (activeKeyRef.current === key) {
        if (outcome.busy === false) {
          setBusy(false);
          busyRef.current = false;
          setTurnStartedAt(0);
          setPendingUserMsg((old) => (old?.sessionKey === key ? null : old));
        } else if (outcome.busy === true) {
          setBusy(true);
          busyRef.current = true;
          setTurnStartedAt((old) => old || Date.now());
        }
      }
    } catch (err) {
      if (isNowBusy) {
        updateSessionQueue(key, (list) => list.map((entry) => (entry.id === id ? { ...entry, mode: 'followUp' } : entry)));
      } else {
        updateSessionQueue(key, (list) => [item, ...list]);
        setBusy(false);
        busyRef.current = false;
        setTurnStartedAt(0);
      }
      pushToast(err?.message || String(err), 'error');
    }
  }

  function removeQueuedItem(id) {
    const key = activeKeyRef.current;
    updateSessionQueue(key, (list) => list.filter((entry) => entry.id !== id));
  }

  function dismissToast(id) {
    const timer = toastTimers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimers.current.delete(id);
    }
    setToasts((old) => old.filter((item) => item.id !== id));
  }

  function pushToast(text, tone = 'info') {
    const id = ++toastSeq.current;
    setToasts((old) => [...old.slice(-2), { id, text, tone }]);
    if (tone !== 'error') {
      const timer = setTimeout(() => dismissToast(id), 2600);
      toastTimers.current.set(id, timer);
    }
  }

  function focusComposer() {
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  function streamThrottleMs(msg) {
    const content = Array.isArray(msg?.content) ? msg.content : [];
    let len = 0;
    for (const part of content) {
      if (part?.type === 'text' && typeof part.text === 'string') len += part.text.length;
      else if (part?.type === 'thinking' && typeof part.thinking === 'string') len += part.thinking.length;
    }
    if (len > 4000) return 140;
    if (len > 1200) return 90;
    return 50;
  }

  function flushStreamRender() {
    if (streamTimer.current) {
      clearTimeout(streamTimer.current);
      streamTimer.current = 0;
    }
    if (streamFrame.current) {
      cancelAnimationFrame(streamFrame.current);
      streamFrame.current = 0;
    }
    streamLastFlushAt.current = performance.now();
    if (stream.current) setPartial(stream.current);
  }

  function queueStreamRender() {
    if (streamTimer.current || streamFrame.current) return;
    const interval = streamThrottleMs(stream.current);
    const elapsed = performance.now() - streamLastFlushAt.current;
    const delay = Math.max(0, interval - elapsed);
    if (delay > 0) {
      streamTimer.current = setTimeout(() => {
        streamTimer.current = 0;
        streamFrame.current = requestAnimationFrame(() => {
          streamFrame.current = 0;
          streamLastFlushAt.current = performance.now();
          if (stream.current) setPartial(stream.current);
        });
      }, delay);
      return;
    }
    streamFrame.current = requestAnimationFrame(() => {
      streamFrame.current = 0;
      streamLastFlushAt.current = performance.now();
      if (stream.current) setPartial(stream.current);
    });
  }

  function clearStream() {
    if (streamTimer.current) clearTimeout(streamTimer.current);
    streamTimer.current = 0;
    if (streamFrame.current) cancelAnimationFrame(streamFrame.current);
    streamFrame.current = 0;
    stream.current = null;
    setPartial(null);
  }

  function updateDraft(key, value) {
    draftRevisions.current.set(key, (draftRevisions.current.get(key) || 0) + 1);
    drafts.current.set(key, value);
    return draftRevisions.current.get(key);
  }

  function apply(s) {
    if (!s) return;
    const key = s.sessionKey || '';
    const previous = latest.current.get(key) || { revision: -1, sequence: -1 };
    if (s.revision < previous.revision || (s.revision === previous.revision && s.sequence < previous.sequence)) return;
    latest.current.set(key, { revision: s.revision, sequence: s.sequence });
    const prevKey = activeKeyRef.current;
    setActiveKey(key);
    if (prevKey !== key) {
      clearStream();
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
  }

  const invoke = async (method, value) => {
    try {
      return await api.invoke(method, value);
    } catch (e) {
      setError(e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
      throw e;
    }
  };

  const run = async (fn) => {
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
  };

  function recordPlugin(event) {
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
  }

  const cmd = (type, value = {}) => invoke('command', { type, sessionKey: activeKeyRef.current, ...value });
  const applyCurrent = (s) => {
    if (s?.sessionKey === activeKeyRef.current) apply(s);
  };

  function openSettings() {
    setSettings(true);
    setSkills(false);
    setPluginsOpen(false);
    setTreeOpen(false);
  }
  function toggleSettings() {
    if (settings) setSettings(false);
    else openSettings();
  }
  function toggleSkills() {
    const opening = !skills;
    setSkills(opening);
    if (opening) {
      setSettings(false);
      setPluginsOpen(false);
      setTreeOpen(false);
    }
  }
  function togglePlugins() {
    const opening = !pluginsOpen;
    setPluginsOpen(opening);
    if (opening) {
      setSettings(false);
      setSkills(false);
      setTreeOpen(false);
    }
  }
  async function loadBranchTree(key = activeKeyRef.current) {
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
  }
  function toggleTree() {
    const opening = !treeOpen;
    setTreeOpen(opening);
    if (opening) {
      setSettings(false);
      setSkills(false);
      setPluginsOpen(false);
      void loadBranchTree();
    }
  }
  async function navigateTreeNode(entryId, summarize = false) {
    if (!entryId || busy || working || status !== 'connected') return;
    await run(async () => {
      const next = await invoke('navigate_tree', { sessionKey: activeKeyRef.current, entryId, summarize });
      if (next) apply(next);
      await loadBranchTree();
      pushToast(tr(summarize ? 'toast.branchSummarized' : 'toast.branchSwitched'), 'ok');
    });
  }
  function cycleTheme() {
    const next = paletteTheme === 'dark' ? 'light' : paletteTheme === 'light' ? 'system' : 'dark';
    setPaletteTheme(next);
  }
  function changeLang(next) {
    const normalized = normalizeLang(next);
    setLang(normalized);
    try {
      localStorage.setItem('pi-lang', normalized);
    } catch {}
  }
  function toggleLang() {
    changeLang(lang === 'en' ? 'zh' : 'en');
  }
  function toggleSidebar() {
    setSidebarCollapsed((value) => {
      const next = !value;
      try {
        localStorage.setItem('pi-sidebar-collapsed', next ? '1' : '0');
      } catch {}
      return next;
    });
  }

  async function loadSessions(key = activeKeyRef.current, { force = false, silent = false, scope = sessionScopeRef.current } = {}) {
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
  }

  function changeSessionScope(nextScope) {
    const normalized = nextScope === 'workspace' ? 'workspace' : 'all';
    if (normalized === sessionScopeRef.current) return;
    sessionScopeRef.current = normalized;
    setSessionScope(normalized);
    try {
      localStorage.setItem('pi-session-scope', normalized);
    } catch {}
    void loadSessions(activeKeyRef.current, { force: true, scope: normalized });
  }

  async function loadLists({ forceSessions = false } = {}) {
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
  }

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

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((value) => {
          if (value) focusComposer();
          return !value;
        });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void newThread();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setProcessOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        toggleSettings();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setThreadSearchOpen(true);
        requestAnimationFrame(() => {
          threadSearchRef.current?.focus();
          threadSearchRef.current?.select?.();
        });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        if (busy || retryAt > 0) {
          e.preventDefault();
          void abortRun();
        }
        return;
      }
      if (e.key === 'End' && !paletteOpen && !renaming && !requests.length) {
        const target = e.target;
        const tag = target?.tagName?.toLowerCase?.() || '';
        const isEditable = target?.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
        if (!isEditable) {
          e.preventDefault();
          scrollToBottom();
          return;
        }
      }
      if (e.key === 'Escape') {
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
          focusComposer();
          return;
        }
        if (threadSearchOpen) {
          e.preventDefault();
          setThreadSearchOpen(false);
          setThreadSearch('');
          focusComposer();
          return;
        }
        if ((busy || retryAt > 0) && !requests.length && !renaming && !document.querySelector('.slash-menu')) {
          e.preventDefault();
          void abortRun();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, paletteOpen, renaming, requests.length, retryAt, settings, threadSearchOpen]);

  useEffect(() => {
    const unsubscribe = api.onEvent((e) => {
      const eventKey = e.sessionKey || '';
      if (e.revision !== undefined) {
        const previous = latest.current.get(eventKey) || { revision: -1, sequence: -1 };
        if (e.revision < previous.revision) return;
        latest.current.set(eventKey, { ...previous, revision: e.revision });
      }
      if (e.type === 'harbor_threads') {
        setWorkerThreads(e.threads || []);
        return;
      }
      if (e.type === 'harbor_sessions_changed') {
        void loadSessions(activeKeyRef.current, { force: true, silent: true });
        return;
      }
      if (e.type === 'harbor_setup_progress') {
        if (e.line) setSetupLogs((old) => [...old.slice(-119), e.line]);
        return;
      }
      if (e.type === 'harbor_state') {
        if (eventKey === activeKeyRef.current) {
          setSnapshot((previous) => (previous?.sessionKey === eventKey ? { ...previous, state: e.state, revision: e.revision } : previous));
        }
        return;
      }
      if (e.type === 'harbor_active') {
        void switchSession(e.sessionFile || e.sessionKey);
        return;
      }
      if (e.type === 'harbor_snapshot') {
        setWorkerThreads((old) => {
          const item = {
            sessionKey: e.sessionKey,
            sessionFile: e.state?.sessionFile,
            cwd: e.cwd,
            busy: Boolean(e.state?.isStreaming),
            connection: e.connection,
            hasPendingInput: (e.requests || []).length > 0,
          };
          return [...old.filter((t) => t.sessionKey !== e.sessionKey), item];
        });
        if (!activeKeyRef.current || e.sessionKey === activeKeyRef.current) {
          apply(e);
          clearStream();
        }
        return;
      }
      if (e.type === 'message_start' && e.message?.role === 'user') {
        const userKey = eventKey || activeKeyRef.current;
        const incoming = textOf(e.message);
        updateSessionQueue(userKey, (list) => removeDeliveredSteer(list, incoming));
        if (!eventKey || eventKey === activeKeyRef.current) {
          setPendingUserMsg((old) => {
            if (old?.sessionKey === userKey && textOf(old.message).trim() === incoming.trim()) {
              return { ...old, message: e.message };
            }
            const baselineUserCount = messagesRef.current.filter((m) => m?.role === 'user').length;
            return { sessionKey: userKey, message: e.message, baselineUserCount };
          });
        }
      }
      if (eventKey && activeKeyRef.current && eventKey !== activeKeyRef.current) {
        if (e.type === 'extension_ui_request' && e.method === 'set_editor_text') updateDraft(eventKey, e.text || '');
        if (
          e.type === 'tool_execution_start' ||
          e.type === 'tool_execution_update' ||
          e.type === 'tool_execution_end' ||
          e.type === 'extension_ui_request' ||
          e.type === 'extension_error'
        ) {
          recordPlugin(e);
        }
        if (e.type === 'message_end' && e.message?.role === 'custom') {
          recordPlugin({ type: 'extension_message', method: e.message.customType, message: textOf(e.message), sessionKey: eventKey });
        }
        if (e.type === 'agent_start' || e.type === 'agent_settled' || e.type === 'harbor_connection' || e.type === 'harbor_retry') {
          setWorkerThreads((old) =>
            old.map((t) =>
              t.sessionKey === eventKey
                ? {
                    ...t,
                    busy: e.type === 'agent_start' ? true : e.type === 'agent_settled' ? false : t.busy,
                    connection: e.state || t.connection,
                    retryAt: e.retryAt || 0,
                  }
                : t,
            ),
          );
          if (e.type === 'agent_settled') {
            void (async () => {
              await applyPendingSwitches(eventKey);
              await flushNextQueued(eventKey);
            })();
          }
        }
        return;
      }

      if (e.type === 'harbor_connection') {
        setStatus(e.state);
        setRetryAt(e.retryAt || 0);
        if (e.error) setError(e.error);
      }
      if (e.type === 'harbor_file_sync') {
        if (Array.isArray(e.messages)) {
          messagesVersionRef.current.delete(activeKeyRef.current);
          messagesRef.current = e.messages;
          setMessages(e.messages);
        }
        if (e.sessionName) {
          setSnapshot((old) => (old ? { ...old, state: { ...old.state, sessionName: e.sessionName } } : old));
        }
        setCliSyncAt(e.updatedAt || Date.now());
        return;
      }
      if (e.type === 'harbor_retry') setRetryAt(e.retryAt || 0);
      if (e.type === 'harbor_pending_resume') {
        setPendingResume(Boolean(e.pendingResume));
        setRetryAt(0);
      }
      if (e.type === 'agent_start') {
        setBusy(true);
        busyRef.current = true;
        setTurnStartedAt((old) => old || Date.now());
        setRetryAt(0);
        setPendingResume(false);
      }
      if (e.type === 'agent_settled') {
        setBusy(false);
        busyRef.current = false;
        setTurnStartedAt(0);
        setPendingResume(false);
        setTools({});
        const settledKey = activeKeyRef.current;
        void (async () => {
          await applyPendingSwitches(settledKey);
          await flushNextQueued(settledKey);
        })();
        void api
          .invoke('snapshot', {
            sessionKey: settledKey,
            ...(settledKey === activeKeyRef.current && messagesVersionRef.current.has(settledKey)
              ? { knownMessagesVersion: messagesVersionRef.current.get(settledKey) }
              : {}),
          })
          .then((next) => {
            applyCurrent(next);
            const userCount = (next?.messages || []).filter((item) => item?.role === 'user').length;
            if (
              next &&
              settledKey === activeKeyRef.current &&
              userCount === 1 &&
              !aiTitledSessions.current.has(settledKey) &&
              !manuallyRenamedSessions.current.has(settledKey)
            ) {
              aiTitledSessions.current.add(settledKey);
              void api
                .invoke('generate_title', { sessionKey: settledKey })
                .then(() => loadSessions(settledKey, { force: true }))
                .catch(() => {
                  aiTitledSessions.current.delete(settledKey);
                });
            }
          })
          .catch(() => {});
      }
      if (e.type === 'compaction_start') setCompacting({ active: true, startedAt: Date.now() });
      if (e.type === 'compaction_end') setCompacting({ active: false, startedAt: 0 });
      if (e.type === 'auto_retry_start') setRetryAt(Date.now() + e.delayMs);
      if (e.type === 'auto_retry_end' && e.success) setRetryAt(0);
      if (e.type === 'message_start' && e.message.role === 'assistant') {
        stream.current = { ...e.message, content: [] };
        setPartial(stream.current);
      }
      if (e.type === 'message_end') {
        if (e.message?.role === 'custom') {
          recordPlugin({ type: 'extension_message', method: e.message.customType, message: textOf(e.message), sessionKey: eventKey });
        }
        clearStream();
        const activeNow = activeKeyRef.current;
        void api
          .invoke('snapshot', {
            sessionKey: activeNow,
            ...(messagesVersionRef.current.has(activeNow)
              ? { knownMessagesVersion: messagesVersionRef.current.get(activeNow) }
              : {}),
          })
          .then(applyCurrent)
          .catch(() => {});
      }
      if (e.type === 'message_update') {
        const u = e.assistantMessageEvent;
        if (!stream.current) stream.current = { role: 'assistant', content: [] };
        const next = { ...stream.current, content: [...stream.current.content] };
        const index = u.contentIndex;
        if (u.type === 'text_delta' || u.type === 'thinking_delta') {
          const kind = u.type === 'text_delta' ? 'text' : 'thinking';
          const before = next.content[index] || { type: kind, [kind]: '' };
          next.content[index] = { ...before, [kind]: (before[kind] || '') + u.delta };
        }
        if (u.type === 'text_end' || u.type === 'thinking_end') {
          const kind = u.type === 'text_end' ? 'text' : 'thinking';
          next.content[index] = { type: kind, [kind]: u.content };
          stream.current = next;
          flushStreamRender();
        } else {
          stream.current = next;
          queueStreamRender();
        }
      }
      if (e.type === 'tool_execution_start' || e.type === 'tool_execution_update' || e.type === 'tool_execution_end') {
        setTools((old) => ({ ...old, [e.toolCallId]: { ...old[e.toolCallId], ...e } }));
        recordPlugin(e);
      }
      if (e.type === 'extension_ui_request') {
        recordPlugin(e);
        if (['confirm', 'select', 'input', 'editor'].includes(e.method)) {
          setRequests((old) => (old.some((r) => r.id === e.id) ? old : [...old, e]));
        }
        if (e.method === 'set_editor_text') {
          updateDraft(eventKey, e.text || '');
          if (eventKey === activeKeyRef.current) setDraft(e.text || '');
        }
        if (e.method === 'notify') setNotices((old) => ({ ...old, [e.id]: e.message }));
        if (e.method === 'setStatus') {
          setNotices((old) => ({ ...old, [e.statusKey]: e.statusText }));
          if (e.statusKey === 'harbor:usage' && eventKey === activeKeyRef.current) setUsage(parseUsage(e.statusText));
        }
        if (e.method === 'setWidget') setWidgets((old) => ({ ...old, [e.widgetKey]: e.widgetLines }));
      }
      if (e.type === 'extension_error') {
        setError('扩展执行失败：' + e.error);
        recordPlugin(e);
      }
    });

    void (async () => {
      try {
        apply(await invoke('boot'));
        setWorkerThreads(await invoke('threads'));
        await loadLists();
      } catch {
        void checkEnvironment({ openIfIssue: true });
      }
    })();

    return () => {
      unsubscribe();
      if (streamTimer.current) clearTimeout(streamTimer.current);
      if (streamFrame.current) cancelAnimationFrame(streamFrame.current);
    };
  }, []);

  function cancelBottomPin() {
    if (bottomPinRafRef.current) {
      cancelAnimationFrame(bottomPinRafRef.current);
      bottomPinRafRef.current = 0;
    }
  }

  function pinToBottom({ frames = 2 } = {}) {
    cancelBottomPin();
    autoFollowRef.current = true;
    wasAtBottom.current = true;
    setAtBottom(true);
    const el = threadRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    let remaining = frames;
    const tick = () => {
      bottomPinRafRef.current = 0;
      const node = threadRef.current;
      if (!node || !autoFollowRef.current) {
        programmaticScrollRef.current = false;
        return;
      }
      programmaticScrollRef.current = true;
      node.scrollTop = node.scrollHeight;
      if (remaining > 1) {
        remaining -= 1;
        bottomPinRafRef.current = requestAnimationFrame(tick);
      } else {
        programmaticScrollRef.current = false;
      }
    };
    if (frames > 0) bottomPinRafRef.current = requestAnimationFrame(tick);
    else programmaticScrollRef.current = false;
  }

  useEffect(() => {
    switchingRef.current = switching;
  }, [switching]);

  useEffect(() => {
    const threadEl = threadRef.current;
    const messagesEl = messagesContainerRef.current;
    if (!threadEl || !messagesEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (switchingRef.current || !autoFollowRef.current) return;
      programmaticScrollRef.current = true;
      threadEl.scrollTop = threadEl.scrollHeight;
      requestAnimationFrame(() => {
        if (!bottomPinRafRef.current) programmaticScrollRef.current = false;
      });
    });
    observer.observe(messagesEl);
    observer.observe(threadEl);
    return () => {
      observer.disconnect();
      cancelBottomPin();
    };
  }, []);

  useEffect(() => {
    if (!autoFollowRef.current || switching) return;
    pinToBottom({ frames: 1 });
  }, [messages, partial, tools, switching]);

  useLayoutEffect(() => {
    const targetKey = pendingBottomPinKey.current;
    if (!targetKey || switching || targetKey !== activeKey || !threadRef.current) return;
    pendingBottomPinKey.current = '';
    pinToBottom({ frames: 3 });
  }, [activeKey, messages, switching]);

  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const height = Math.min(el.scrollHeight, 180);
    el.style.height = `${height}px`;
    el.style.overflowY = el.scrollHeight > 180 ? 'auto' : 'hidden';
  }, [draft]);

  function handleThreadWheel(e) {
    if (isUserScrollUpWheel(e.deltaY)) {
      cancelBottomPin();
      programmaticScrollRef.current = false;
      autoFollowRef.current = false;
      wasAtBottom.current = false;
    }
  }

  function handleThreadPointerDown(e) {
    const el = threadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Clicking or dragging the vertical scrollbar cancels any pending bottom pin.
    if (e.clientX >= rect.left + el.clientWidth - 2) {
      cancelBottomPin();
      programmaticScrollRef.current = false;
    }
  }

  function updateScrollPosition() {
    const el = threadRef.current;
    if (!el) return;
    const next = resolveScrollFollowState(
      { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, clientHeight: el.clientHeight },
      { programmatic: programmaticScrollRef.current },
    );
    autoFollowRef.current = next.autoFollow;
    wasAtBottom.current = next.atBottom;
    setAtBottom((old) => (old === next.atBottom ? old : next.atBottom));
  }

  function scrollToBottom() {
    pinToBottom({ frames: 2 });
  }

  async function switchSession(session) {
    const path = typeof session === 'string' ? session : session.path;
    const epoch = ++selectionEpoch.current;
    switchingRef.current = true;
    setSwitching(true);
    setRetrySession('');
    try {
      const next = await invoke('open_session', { sessionFile: path });
      if (epoch !== selectionEpoch.current) return;
      if (!next) {
        setRetrySession(path);
        setError('会话仍在更新，请稍后重试。');
        return;
      }
      const key = next.sessionKey || '';
      pendingBottomPinKey.current = key;
      autoFollowRef.current = true;
      wasAtBottom.current = true;
      setAtBottom(true);
      apply(next);
      setTools({});
      setAttachments([]);
      clearStream();
      await loadLists();
    } catch {
      if (epoch === selectionEpoch.current) setRetrySession(path);
    } finally {
      if (epoch === selectionEpoch.current) {
        switchingRef.current = false;
        setSwitching(false);
      }
    }
  }

  async function newThread() {
    if (pending.current) return;
    const epoch = ++selectionEpoch.current;
    pending.current = true;
    switchingRef.current = true;
    setSwitching(true);
    try {
      const next = await invoke('new_thread', { cwd: snapshot?.cwd });
      if (epoch !== selectionEpoch.current) return;
      const key = next?.sessionKey || '';
      pendingBottomPinKey.current = key;
      autoFollowRef.current = true;
      wasAtBottom.current = true;
      setAtBottom(true);
      apply(next);
      setTools({});
      setAttachments([]);
      clearStream();
      await loadLists({ forceSessions: true });
    } catch {
    } finally {
      if (epoch === selectionEpoch.current) {
        switchingRef.current = false;
        setSwitching(false);
      }
      pending.current = false;
    }
  }

  async function reconnect() {
    if (
      error.startsWith('会话已交接到 PI CLI。') &&
      !window.confirm('桌面端将重新打开这个 Pi 会话。请先关闭 CLI 中的该会话，避免两个进程同时写入。确定 CLI 已关闭后再继续。')
    ) {
      return;
    }
    const epoch = selectionEpoch.current;
    const retryInvoke = async (method, value) => {
      try {
        return await api.invoke(method, value);
      } catch (e) {
        if (selectionEpoch.current === epoch) setError(e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
        throw e;
      }
    };
    await run(() =>
      retryDesktopConnection({
        snapshot,
        sessionKey: activeKeyRef.current,
        invoke: retryInvoke,
        apply,
        loadLists,
        isCurrent: () => selectionEpoch.current === epoch,
      }),
    );
  }

  async function selectModel(provider, modelId, label = '') {
    const key = activeKeyRef.current;
    if (busyRef.current) {
      const displayName = label || models.find((m) => m.provider === provider && m.id === modelId)?.name || modelId;
      pendingModelRef.current[key] = { provider, modelId, label: displayName };
      setPendingModelBySession((old) => ({ ...old, [key]: { provider, modelId, label: displayName } }));
      pushToast(tr('toast.modelQueued', { name: displayName }), 'ok');
      return;
    }
    await run(async () => {
      await cmd('set_model', { provider, modelId });
      const result = await cmd('get_available_thinking_levels');
      setLevels(result.levels);
    });
  }

  async function selectThinkingLevel(level) {
    const key = activeKeyRef.current;
    if (busyRef.current) {
      pendingThinkingRef.current[key] = level;
      setPendingThinkingBySession((old) => ({ ...old, [key]: level }));
      pushToast(tr('toast.thinkingQueued', { label: level }), 'ok');
      return;
    }
    await run(() => cmd('set_thinking_level', { level }));
  }

  async function compactContext() {
    if (busy || working || compacting.active || status !== 'connected') return;
    setCompacting({ active: true, startedAt: Date.now() });
    try {
      await run(async () => {
        const res = await cmd('compact');
        if (res?.cancelled || res?.skipped) pushToast(tr('toast.compactSkipped'));
        else pushToast(tr('toast.compacted'), 'ok');
      });
    } finally {
      setCompacting({ active: false, startedAt: 0 });
    }
  }

  async function cloneSession() {
    if (busy || working || status !== 'connected') return;
    await run(async () => {
      await cmd('clone');
      const next = await invoke('snapshot', { sessionKey: activeKeyRef.current, refreshMessages: true });
      if (next) apply(next);
      await loadLists({ forceSessions: true });
      pushToast(tr('toast.cloned'), 'ok');
    });
  }

  async function forkMessage(entryId) {
    if (!entryId || busy || working || status !== 'connected') return;
    await run(async () => {
      const res = await cmd('fork', { entryId });
      if (res?.cancelled) return;
      const next = await invoke('snapshot', { sessionKey: activeKeyRef.current, refreshMessages: true });
      if (next) apply(next);
      await loadLists({ forceSessions: true });
      pushToast(tr('toast.forked'), 'ok');
    });
  }

  async function switchWorkspace(nextCwd) {
    if (busy || working || !nextCwd) return;
    await run(async () => {
      const s = await invoke('switch_workspace', { cwd: nextCwd });
      if (s) {
        apply(s);
        await loadLists({ forceSessions: true });
      }
    });
  }

  function quoteText(source) {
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
  }

  async function send(steer = false) {
    if ((!draft.trim() && !attachments.length) || status !== 'connected') return;
    const key = activeKeyRef.current;
    const message = draft.trim() ? draft : '请查看图片';
    const currentAttachments = attachments;
    const images = currentAttachments.length
      ? currentAttachments.map(({ data, mimeType }) => ({ type: 'image', data, mimeType }))
      : undefined;
    const isBusy = busyRef.current;
    abortedSessionsRef.current.delete(key);
    // Queue follow-ups client-side so users can inspect, promote to immediate steer, or withdraw them cleanly.
    if (isBusy && !steer) {
      const queueEntryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      updateDraft(key, '');
      setDraft('');
      setAttachments([]);
      updateSessionQueue(key, (list) => [
        ...list,
        { id: queueEntryId, mode: 'followUp', text: message, images },
      ]);
      requestAnimationFrame(() => composerRef.current?.focus());
      return;
    }
    const shouldAutoTitle =
      !isBusy &&
      !snapshotRef.current?.state?.sessionName &&
      !messages.some((item) => item?.role === 'user') &&
      !autoTitledSessions.current.has(key) &&
      !manuallyRenamedSessions.current.has(key) &&
      Boolean(draft.trim());
    const clearedRevision = updateDraft(key, '');
    setDraft('');
    setAttachments([]);
    setPendingResume(false);
    pinToBottom({ frames: 2 });
    if (!isBusy) {
      setBusy(true);
      busyRef.current = true;
      setTurnStartedAt(Date.now());
      const optimisticContent = images?.length
        ? [{ type: 'text', text: message }, ...images]
        : message;
      const baselineUserCount = messages.filter((m) => m?.role === 'user').length;
      setPendingUserMsg({
        sessionKey: key,
        baselineUserCount,
        message: { role: 'user', content: optimisticContent, timestamp: Date.now() },
      });
    }
    const queueEntryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const queueItem = { id: queueEntryId, mode: 'steer', text: message, images };
    if (isBusy) {
      updateSessionQueue(key, (list) => [...list, queueItem]);
    }
    await run(async () => {
      let result;
      try {
        result = await cmd('prompt', {
          sessionKey: key,
          message,
          ...(images ? { images } : {}),
          ...(isBusy ? { streamingBehavior: 'steer' } : {}),
        });
      } catch (err) {
        if (isBusy && queueEntryId) {
          updateSessionQueue(key, (list) => list.filter((item) => item.id !== queueEntryId));
        }
        if (!isBusy && activeKeyRef.current === key) {
          setBusy(false);
          busyRef.current = false;
          setTurnStartedAt(0);
          setPendingUserMsg((old) => (old?.sessionKey === key ? null : old));
        }
        if (draftRevisions.current.get(key) === clearedRevision) {
          updateDraft(key, draft);
          if (activeKeyRef.current === key) {
            setDraft(draft);
            setAttachments(currentAttachments);
          }
        }
        throw err;
      }

      const outcome = resolvePromptDisposition(result?.disposition, { wasBusy: isBusy });
      updateSessionQueue(key, (list) =>
        applyPromptOutcomeToQueue(list, {
          id: queueEntryId,
          item: queueItem,
          disposition: result?.disposition,
          wasBusy: isBusy,
        }),
      );
      if (activeKeyRef.current === key) {
        if (outcome.busy === false) {
          setBusy(false);
          busyRef.current = false;
          setTurnStartedAt(0);
          setPendingUserMsg((old) => (old?.sessionKey === key ? null : old));
        } else if (outcome.busy === true) {
          setBusy(true);
          busyRef.current = true;
          setTurnStartedAt((old) => old || Date.now());
        }
      }
      if (shouldAutoTitle && !outcome.handledImmediately) {
        const suggested = suggestSessionTitle([{ role: 'user', content: message }]);
        if (suggested && suggested !== '新对话') {
          autoTitledSessions.current.add(key);
          void cmd('set_session_name', { sessionKey: key, name: suggested })
            .then(() => loadSessions(key, { force: true }))
            .catch(() => {});
        }
      }
      // Snapshot refresh is decoupled from prompt acceptance so a transient refresh failure
      // never rolls back the queue preview or restores the draft (avoiding duplicate resend).
      try {
        const next = await api.invoke('snapshot', {
          sessionKey: key,
          ...(activeKeyRef.current === key && messagesVersionRef.current.has(key)
            ? { knownMessagesVersion: messagesVersionRef.current.get(key) }
            : {}),
        });
        if (activeKeyRef.current === key && next) apply(next);
      } catch (snapErr) {
        pushToast(trRef.current('toast.snapshotRefreshFailed', { error: snapErr?.message || String(snapErr) }), 'error');
      }
    });
  }

  async function resumeInterruptedTask() {
    const key = activeKeyRef.current;
    setPendingResume(false);
    await run(async () => {
      const next = await invoke('resume_task', { sessionKey: key });
      if (activeKeyRef.current === key && next) apply(next);
    });
  }

  async function dismissPendingResume() {
    const key = activeKeyRef.current;
    setPendingResume(false);
    try {
      await invoke('dismiss_resume', { sessionKey: key });
    } catch {}
  }

  async function checkEnvironment({ openIfIssue = false, alwaysOpen = false } = {}) {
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
  }

  async function runSetupInstall(action) {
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
          setSetupResultMessage(tr('setup.doneRestart'));
        } else {
          setSetupResultTone('ok');
          setSetupResultMessage(tr('setup.doneOk'));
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
        setSetupResultMessage(tr('setup.failed', { error: res?.error || `exit ${res?.code ?? '?'}` }));
      }
    } catch (err) {
      setSetupResultTone('danger');
      setSetupResultMessage(tr('setup.failed', { error: err?.message || String(err) }));
    } finally {
      setSetupInstalling(false);
    }
  }

  function dismissUntestedNotice() {
    if (untestedNotice?.version) {
      try {
        localStorage.setItem(`pi-seen-untested-${untestedNotice.version}`, '1');
      } catch {}
    }
    setUntestedNotice(null);
  }

  async function abortRun() {
    const key = activeKeyRef.current;
    abortedSessionsRef.current.add(key);
    updateSessionQueue(key, clearSteerItems);
    await run(async () => {
      await cmd('abort');
      setBusy(false);
      busyRef.current = false;
      setRetryAt(0);
      apply(
        await invoke('snapshot', {
          sessionKey: key,
          ...(activeKeyRef.current === key && messagesVersionRef.current.has(key)
            ? { knownMessagesVersion: messagesVersionRef.current.get(key) }
            : {}),
        }),
      );
    });
  }

  async function setSessionFlag(session, flag, enabled) {
    const targetPath = session.path;
    const prevValue = session[flag];
    setSessions((old) =>
      old.map((item) => (item.path === targetPath ? { ...item, [flag]: enabled } : item)),
    );
    try {
      await invoke('set_session_flag', { sessionFile: targetPath, flag, enabled });
    } catch (e) {
      setSessions((old) =>
        old.map((item) => (item.path === targetPath ? { ...item, [flag]: prevValue } : item)),
      );
      setError(e.message || '无法更新会话状态');
    }
  }

  async function closeBackgroundWorker(sessionKey) {
    await run(async () => {
      await invoke('close_worker', { sessionKey });
      setWorkerThreads(await invoke('threads'));
    });
  }

  const current = snapshot?.state;
  const chosen = requests[0];

  const sessionItems = useMemo(() => {
    const now = Date.now();
    const workerByPath = new Map(workerThreads.filter((w) => w.sessionFile).map((w) => [w.sessionFile, w]));
    const combined = [
      ...sessions.map((s) => ({ ...s, ...workerByPath.get(s.path), sessionKey: workerByPath.get(s.path)?.sessionKey || s.path })),
      ...workerThreads
        .filter((w) => w.sessionFile && !sessions.some((s) => s.path === w.sessionFile))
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

  const currentSession = sessionItems.find((s) => s.path === current?.sessionFile || s.sessionKey === activeKey);
  const conversationTitle = current?.sessionName || currentSession?.name || currentSession?.firstMessage || tr('sidebar.newTitle');

  function beginRename(initialTitle = conversationTitle) {
    if (working || busy || !snapshot?.state?.sessionFile) return;
    setRenameDraft(initialTitle);
    setRenaming(true);
  }
  function cancelRename() {
    setRenaming(false);
    setRenameDraft('');
    focusComposer();
  }
  async function saveRename(event) {
    event.preventDefault();
    const name = renameDraft.trim();
    if (!name || !snapshot?.state?.sessionFile) return;
    await run(async () => {
      await cmd('set_session_name', { name });
      manuallyRenamedSessions.current.add(activeKeyRef.current);
      await loadSessions(activeKeyRef.current, { force: true });
      setRenaming(false);
      setRenameDraft('');
      pushToast(tr('toast.renamed'), 'ok');
      focusComposer();
    });
  }
  async function autoRenameSession() {
    if (working || autoRenaming || !snapshot?.state?.sessionFile || !messages.length) return;
    const key = activeKeyRef.current;
    setAutoRenaming(true);
    try {
      const res = await invoke('generate_title', { sessionKey: key });
      if (res?.name) {
        aiTitledSessions.current.add(key);
        manuallyRenamedSessions.current.delete(key);
        await loadSessions(key, { force: true });
        setRenaming(false);
        setRenameDraft('');
        pushToast(tr('toast.aiRenamed', { name: res.name }), 'ok');
      }
    } catch {
      // Fallback error banner already shown by invoke()
    } finally {
      setAutoRenaming(false);
    }
  }
  async function renameSessionFromSidebar(session) {
    if (!session) return;
    const isCurrent = session.sessionKey === activeKeyRef.current || session.path === snapshotRef.current?.state?.sessionFile;
    if (!isCurrent) await switchSession(session);
    const title = session.name || session.firstMessage || conversationTitle;
    setRenameDraft(title);
    setRenaming(true);
  }

  function runPaletteAction(action) {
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
    else if (action.id === 'workspace') {
      void run(async () => {
        const s = await invoke('choose_workspace');
        if (s) {
          apply(s);
          await loadLists({ forceSessions: true });
        }
      });
    } else if (action.id.startsWith('ws:')) void switchWorkspace(action.payload.cwd);
    else if (action.id === 'export') {
      void run(async () => {
        const out = await invoke('export', { sessionKey: activeKeyRef.current });
        if (out) pushToast(tr('toast.exported'), 'ok');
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
  }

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
    let liveMessage = partial || lastTrailingAssistant || { role: 'assistant', content: [] };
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
  }, [activeMatchTranscriptIndex, threadMatchIndex]);

  useEffect(() => {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return undefined;
    const q = threadSearch.trim().toLowerCase();
    const root = threadRef.current;
    if (!threadSearchOpen || !q || !root) {
      CSS.highlights.delete('pi-search');
      CSS.highlights.delete('pi-search-active');
      return undefined;
    }
    const runHighlight = () => {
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
    const timer = partial ? setTimeout(runHighlight, 200) : 0;
    if (!partial) runHighlight();
    return () => {
      if (timer) clearTimeout(timer);
      CSS.highlights.delete('pi-search');
      CSS.highlights.delete('pi-search-active');
    };
  }, [activeMatchTranscriptIndex, messages, partial, threadSearch, threadSearchOpen]);

  useEffect(() => {
    if (treeOpen && status === 'connected') void loadBranchTree(activeKey);
  }, [activeKey, messages.length, treeOpen]);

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
        onOpenPalette={() => setPaletteOpen(true)}
        onNewThread={() => void newThread()}
        onChooseWorkspace={() =>
          run(async () => {
            const s = await invoke('choose_workspace');
            if (s) {
              apply(s);
              await loadLists({ forceSessions: true });
            }
          })
        }
        onRefreshLists={() => run(() => loadLists({ forceSessions: true }))}
        onReloadSessions={() => void loadSessions(activeKeyRef.current, { force: true })}
        onSwitchSession={(s) => void switchSession(s)}
        onRenameSession={(s) => void renameSessionFromSidebar(s)}
        onSetSessionFlag={(s, flag, enabled) => void setSessionFlag(s, flag, enabled)}
        onCloseWorker={(key) => void closeBackgroundWorker(key)}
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
                    if (e.key === 'End' && !paletteOpen && !renaming && !requests.length) {
        const target = e.target;
        const tag = target?.tagName?.toLowerCase?.() || '';
        const isEditable = target?.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
        if (!isEditable) {
          e.preventDefault();
          scrollToBottom();
          return;
        }
      }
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
                    className="auto-rename-btn"
                    aria-label={tr('header.autoRename')}
                    title={tr('header.autoRenameTitle')}
                    disabled={autoRenaming || working || !current?.sessionFile || status !== 'connected'}
                    onClick={() => void autoRenameSession()}
                  >
                    <SparkleIcon size={12} />
                    <span className="auto-rename-label">{autoRenaming ? tr('header.autoRenaming') : tr('header.autoRename')}</span>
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
            <button
              type="button"
              className="icon-btn header-settings-btn"
              aria-label={tr('header.settingsLabel')}
              title={tr('header.settingsTitle')}
              onClick={toggleSettings}
            >
              <SettingsIcon size={15} />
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
                    if (e.key === 'Enter' && threadMatches.length) {
                      e.preventDefault();
                      setThreadMatchIndex((i) => (e.shiftKey ? (i - 1 + threadMatches.length) % threadMatches.length : (i + 1) % threadMatches.length));
                    }
                    if (e.key === 'End' && !paletteOpen && !renaming && !requests.length) {
        const target = e.target;
        const tag = target?.tagName?.toLowerCase?.() || '';
        const isEditable = target?.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
        if (!isEditable) {
          e.preventDefault();
          scrollToBottom();
          return;
        }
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
              onChangeDraft={(value) => {
                updateDraft(activeKeyRef.current, value);
                setDraft(value);
              }}
              attachments={attachments}
              queuedMessages={queuedBySession[activeKey] || []}
              onSteerQueued={(id) => void steerQueuedItem(id)}
              onRemoveQueued={(id) => removeQueuedItem(id)}
              pendingModel={pendingModelBySession[activeKey] || null}
              pendingThinking={pendingThinkingBySession[activeKey] || ''}
              onAddAttachments={(items) => setAttachments((old) => [...old, ...items].slice(0, 5))}
              onRemoveAttachment={(id) => setAttachments((old) => old.filter((item) => item.id !== id))}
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
              onSelectModel={(provider, modelId, label) => void selectModel(provider, modelId, label)}
              onSelectThinkingLevel={(level) => void selectThinkingLevel(level)}
              onSend={(steer) => void send(steer)}
              onAbort={() => void abortRun()}
              onCompact={() => void compactContext()}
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
            await invoke('ui_response', { sessionKey: activeKeyRef.current, id: chosen.id, ...value });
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
