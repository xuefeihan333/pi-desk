import { useCallback, useEffect, useRef } from 'react';
import { removeDeliveredSteer } from '../queue-policy.mjs';
import { textOf } from '../components/MessageView.jsx';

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

export function useRpcEvents(ctx) {
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const stream = useRef(null);
  const streamFrame = useRef(0);
  const streamTimer = useRef(0);
  const streamLastFlushAt = useRef(0);
  const pendingAutoTitleCheckRef = useRef(new Set());

  const flushStreamRender = useCallback(() => {
    if (streamTimer.current) {
      clearTimeout(streamTimer.current);
      streamTimer.current = 0;
    }
    if (streamFrame.current) {
      cancelAnimationFrame(streamFrame.current);
      streamFrame.current = 0;
    }
    streamLastFlushAt.current = performance.now();
    if (stream.current) ctxRef.current.setPartial(stream.current);
  }, []);

  const queueStreamRender = useCallback(() => {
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
          if (stream.current) ctxRef.current.setPartial(stream.current);
        });
      }, delay);
      return;
    }
    streamFrame.current = requestAnimationFrame(() => {
      streamFrame.current = 0;
      streamLastFlushAt.current = performance.now();
      if (stream.current) ctxRef.current.setPartial(stream.current);
    });
  }, []);

  const clearStream = useCallback(() => {
    if (streamTimer.current) clearTimeout(streamTimer.current);
    streamTimer.current = 0;
    if (streamFrame.current) cancelAnimationFrame(streamFrame.current);
    streamFrame.current = 0;
    stream.current = null;
    ctxRef.current.setPartial(null);
  }, []);

  useEffect(() => {
    const { api } = ctxRef.current;

    const maybeRunAiAutoTitle = (settledKey, snap) => {
      const c = ctxRef.current;
      const effectiveMessages = Array.isArray(snap?.messages) ? snap.messages : c.messagesRef.current;
      const userCount = (effectiveMessages || []).filter((item) => item?.role === 'user').length;
      if (
        settledKey &&
        settledKey === c.activeKeyRef.current &&
        userCount === 1 &&
        !c.aiTitledSessions.current.has(settledKey) &&
        !c.manuallyRenamedSessions.current.has(settledKey)
      ) {
        c.aiTitledSessions.current.add(settledKey);
        void api
          .invoke('generate_title', { sessionKey: settledKey })
          .then(() => c.loadSessions(settledKey, { force: true }))
          .catch(() => {
            c.aiTitledSessions.current.delete(settledKey);
          });
      }
    };

    const unsubscribe = api.onEvent((e) => {
      const c = ctxRef.current;
      const eventKey = e.sessionKey || '';
      if (e.revision !== undefined) {
        const previous = c.latest.current.get(eventKey) || { revision: -1, sequence: -1 };
        if (e.revision < previous.revision) return;
        c.latest.current.set(eventKey, { ...previous, revision: e.revision });
      }
      if (e.type === 'harbor_threads') {
        c.setWorkerThreads(e.threads || []);
        return;
      }
      if (e.type === 'harbor_sessions_changed') {
        void c.loadSessions(c.activeKeyRef.current, { force: true, silent: true });
        return;
      }
      if (e.type === 'harbor_setup_progress') {
        if (e.line) c.setSetupLogs((old) => [...old.slice(-119), e.line]);
        return;
      }
      if (e.type === 'harbor_state') {
        if (eventKey === c.activeKeyRef.current) {
          c.setSnapshot((previous) =>
            previous?.sessionKey === eventKey ? { ...previous, state: e.state, revision: e.revision } : previous,
          );
        }
        return;
      }
      if (e.type === 'harbor_active') {
        void c.switchSession(e.sessionFile || e.sessionKey);
        return;
      }
      if (e.type === 'harbor_snapshot') {
        c.setWorkerThreads((old) => {
          const prev = old.find((t) => t.sessionKey === e.sessionKey) || {};
          const item = {
            ...prev,
            sessionKey: e.sessionKey,
            sessionFile: e.state?.sessionFile || prev.sessionFile,
            cwd: e.cwd || prev.cwd,
            busy: Boolean(e.state?.isStreaming),
            connection: e.connection,
            retryAt: e.retryAt ?? prev.retryAt ?? 0,
            pendingResume: Boolean(e.pendingResume),
            hasPendingInput: (e.requests || []).length > 0,
            title: e.state?.sessionName || prev.title || '',
            messageCount: e.state?.messageCount ?? e.messages?.length ?? prev.messageCount ?? 0,
          };
          return [...old.filter((t) => t.sessionKey !== e.sessionKey), item];
        });
        if (!c.activeKeyRef.current || e.sessionKey === c.activeKeyRef.current) {
          c.apply(e);
          clearStream();
          if (pendingAutoTitleCheckRef.current.delete(e.sessionKey)) {
            maybeRunAiAutoTitle(e.sessionKey, e);
          }
        }
        return;
      }
      if (e.type === 'message_start' && e.message?.role === 'user') {
        const userKey = eventKey || c.activeKeyRef.current;
        const incoming = textOf(e.message);
        c.updateSessionQueue(userKey, (list) => removeDeliveredSteer(list, incoming));
        if (!eventKey || eventKey === c.activeKeyRef.current) {
          c.setPendingUserMsg((old) => {
            if (old?.sessionKey === userKey && textOf(old.message).trim() === incoming.trim()) {
              return { ...old, message: e.message };
            }
            const baselineUserCount = c.messagesRef.current.filter((m) => m?.role === 'user').length;
            return { sessionKey: userKey, message: e.message, baselineUserCount };
          });
        }
      }
      if (eventKey && c.activeKeyRef.current && eventKey !== c.activeKeyRef.current) {
        if (e.type === 'extension_ui_request' && e.method === 'set_editor_text') c.updateDraft(eventKey, e.text || '');
        if (
          e.type === 'tool_execution_start' ||
          e.type === 'tool_execution_update' ||
          e.type === 'tool_execution_end' ||
          e.type === 'extension_ui_request' ||
          e.type === 'extension_error'
        ) {
          c.recordPlugin(e);
        }
        if (e.type === 'message_end' && e.message?.role === 'custom') {
          c.recordPlugin({ type: 'extension_message', method: e.message.customType, message: textOf(e.message), sessionKey: eventKey });
        }
        if (e.type === 'agent_start' || e.type === 'agent_settled' || e.type === 'harbor_connection' || e.type === 'harbor_retry') {
          c.setWorkerThreads((old) =>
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
              await c.applyPendingSwitches(eventKey);
              await c.flushNextQueued(eventKey);
            })();
          }
        }
        return;
      }

      if (e.type === 'harbor_connection') {
        c.setStatus(e.state);
        c.setRetryAt(e.retryAt || 0);
        if (e.error) c.setError(e.error);
      }
      if (e.type === 'harbor_file_sync') {
        if (Array.isArray(e.messages)) {
          c.messagesVersionRef.current.delete(c.activeKeyRef.current);
          c.messagesRef.current = e.messages;
          c.setMessages(e.messages);
        }
        if (e.sessionName) {
          c.setSnapshot((old) => (old ? { ...old, state: { ...old.state, sessionName: e.sessionName } } : old));
        }
        c.setCliSyncAt(e.updatedAt || Date.now());
        return;
      }
      if (e.type === 'harbor_retry') c.setRetryAt(e.retryAt || 0);
      if (e.type === 'harbor_pending_resume') {
        c.setPendingResume(Boolean(e.pendingResume));
        c.setRetryAt(0);
      }
      if (e.type === 'agent_start') {
        c.setBusy(true);
        c.busyRef.current = true;
        c.setTurnStartedAt((old) => old || Date.now());
        c.setRetryAt(0);
        c.setPendingResume(false);
      }
      if (e.type === 'agent_settled') {
        c.setBusy(false);
        c.busyRef.current = false;
        c.setTurnStartedAt(0);
        c.setPendingResume(false);
        c.setTools({});
        const settledKey = c.activeKeyRef.current;
        // Main process already pushes harbor_snapshot via publishSnapshot(worker) on agent_settled;
        // defer AI auto-title check to that incoming snapshot instead of issuing a duplicate snapshot RPC.
        if (settledKey) pendingAutoTitleCheckRef.current.add(settledKey);
        void (async () => {
          await c.applyPendingSwitches(settledKey);
          await c.flushNextQueued(settledKey);
        })();
      }
      if (e.type === 'compaction_start') c.setCompacting({ active: true, startedAt: Date.now() });
      if (e.type === 'compaction_end') c.setCompacting({ active: false, startedAt: 0 });
      if (e.type === 'auto_retry_start') c.setRetryAt(Date.now() + e.delayMs);
      if (e.type === 'auto_retry_end' && e.success) c.setRetryAt(0);
      if (e.type === 'message_start' && e.message.role === 'assistant') {
        stream.current = { ...e.message, content: [] };
        c.setPartial(stream.current);
      }
      if (e.type === 'message_end') {
        if (e.message?.role === 'custom') {
          c.recordPlugin({ type: 'extension_message', method: e.message.customType, message: textOf(e.message), sessionKey: eventKey });
        }
        clearStream();
        const activeNow = c.activeKeyRef.current;
        void api
          .invoke('snapshot', {
            sessionKey: activeNow,
            ...(c.messagesVersionRef.current.has(activeNow)
              ? { knownMessagesVersion: c.messagesVersionRef.current.get(activeNow) }
              : {}),
          })
          .then(c.applyCurrent)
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
        c.setTools((old) => ({ ...old, [e.toolCallId]: { ...old[e.toolCallId], ...e } }));
        c.recordPlugin(e);
      }
      if (e.type === 'extension_ui_request') {
        c.recordPlugin(e);
        if (['confirm', 'select', 'input', 'editor'].includes(e.method)) {
          c.setRequests((old) => (old.some((r) => r.id === e.id) ? old : [...old, e]));
        }
        if (e.method === 'set_editor_text') {
          c.updateDraft(eventKey, e.text || '');
          if (eventKey === c.activeKeyRef.current) c.setDraft(e.text || '');
        }
        if (e.method === 'notify') c.setNotices((old) => ({ ...old, [e.id]: e.message }));
        if (e.method === 'setStatus') {
          c.setNotices((old) => ({ ...old, [e.statusKey]: e.statusText }));
          if (e.statusKey === 'harbor:usage' && eventKey === c.activeKeyRef.current) c.setUsage(c.parseUsage(e.statusText));
        }
        if (e.method === 'setWidget') c.setWidgets((old) => ({ ...old, [e.widgetKey]: e.widgetLines }));
      }
      if (e.type === 'extension_error') {
        c.setError('扩展执行失败：' + e.error);
        c.recordPlugin(e);
      }
    });

    void (async () => {
      try {
        const c = ctxRef.current;
        c.apply(await c.invoke('boot'));
        c.setWorkerThreads(await c.invoke('threads'));
        await c.loadLists();
      } catch {
        void ctxRef.current.checkEnvironment({ openIfIssue: true });
      }
    })();

    return () => {
      unsubscribe();
      if (streamTimer.current) clearTimeout(streamTimer.current);
      if (streamFrame.current) cancelAnimationFrame(streamFrame.current);
      for (const timer of ctxRef.current.toastTimers.current.values()) clearTimeout(timer);
      ctxRef.current.toastTimers.current.clear();
    };
  }, [clearStream, flushStreamRender, queueStreamRender]);

  return { clearStream, flushStreamRender, queueStreamRender };
}
