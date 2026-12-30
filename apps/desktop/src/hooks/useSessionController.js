import { useCallback, useRef } from 'react';
import { retryDesktopConnection } from '../retry-action.mjs';
import {
  applyPromptOutcomeToQueue,
  clearSteerItems,
  resolvePromptDisposition,
} from '../queue-policy.mjs';
import { suggestSessionTitle } from '../process-display.mjs';

export function useSessionController(ctx) {
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const switchSession = useCallback(async (session) => {
    const c = ctxRef.current;
    const path = typeof session === 'string' ? session : session.path;
    const epoch = ++c.selectionEpoch.current;
    c.switchingRef.current = true;
    c.setSwitching(true);
    c.setRetrySession('');
    try {
      const next = await c.invoke('open_session', { sessionFile: path });
      if (epoch !== c.selectionEpoch.current) return;
      if (!next) {
        c.setRetrySession(path);
        c.setError('会话仍在更新，请稍后重试。');
        return;
      }
      const key = next.sessionKey || '';
      c.pendingBottomPinKey.current = key;
      c.autoFollowRef.current = true;
      c.wasAtBottom.current = true;
      c.setAtBottom(true);
      c.apply(next);
      c.setTools({});
      c.setAttachments([]);
      c.clearStream();
      await c.loadLists();
    } catch {
      if (epoch === c.selectionEpoch.current) c.setRetrySession(path);
    } finally {
      if (epoch === c.selectionEpoch.current) {
        c.switchingRef.current = false;
        c.setSwitching(false);
      }
    }
  }, []);

  const newThread = useCallback(async () => {
    const c = ctxRef.current;
    if (c.pending.current) return;
    const epoch = ++c.selectionEpoch.current;
    c.pending.current = true;
    c.switchingRef.current = true;
    c.setSwitching(true);
    try {
      const next = await c.invoke('new_thread', { cwd: c.snapshotRef.current?.cwd });
      if (epoch !== c.selectionEpoch.current) return;
      const key = next?.sessionKey || '';
      c.pendingBottomPinKey.current = key;
      c.autoFollowRef.current = true;
      c.wasAtBottom.current = true;
      c.setAtBottom(true);
      c.apply(next);
      c.setTools({});
      c.setAttachments([]);
      c.clearStream();
      await c.loadLists({ forceSessions: true });
    } catch {
    } finally {
      if (epoch === c.selectionEpoch.current) {
        c.switchingRef.current = false;
        c.setSwitching(false);
      }
      c.pending.current = false;
    }
  }, []);

  const reconnect = useCallback(async () => {
    const c = ctxRef.current;
    if (
      c.error.startsWith('会话已交接到 PI CLI。') &&
      !window.confirm('桌面端将重新打开这个 Pi 会话。请先关闭 CLI 中的该会话，避免两个进程同时写入。确定 CLI 已关闭后再继续。')
    ) {
      return;
    }
    const epoch = c.selectionEpoch.current;
    const retryInvoke = async (method, value) => {
      try {
        return await c.api.invoke(method, value);
      } catch (e) {
        if (c.selectionEpoch.current === epoch) {
          c.setError(e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
        }
        throw e;
      }
    };
    await c.run(() =>
      retryDesktopConnection({
        snapshot: c.snapshotRef.current,
        sessionKey: c.activeKeyRef.current,
        invoke: retryInvoke,
        apply: c.apply,
        loadLists: c.loadLists,
        isCurrent: () => c.selectionEpoch.current === epoch,
      }),
    );
  }, []);

  const selectModel = useCallback(async (provider, modelId, label = '') => {
    const c = ctxRef.current;
    const key = c.activeKeyRef.current;
    if (c.busyRef.current) {
      const displayName = label || c.models.find((m) => m.provider === provider && m.id === modelId)?.name || modelId;
      c.queuePendingModel(key, { provider, modelId, label: displayName });
      c.pushToast(c.trRef.current('toast.modelQueued', { name: displayName }), 'ok');
      return;
    }
    await c.run(async () => {
      await c.cmd('set_model', { provider, modelId });
      const result = await c.cmd('get_available_thinking_levels');
      c.setLevels(result.levels);
    });
  }, []);

  const selectThinkingLevel = useCallback(async (level) => {
    const c = ctxRef.current;
    const key = c.activeKeyRef.current;
    if (c.busyRef.current) {
      c.queuePendingThinking(key, level);
      c.pushToast(c.trRef.current('toast.thinkingQueued', { label: level }), 'ok');
      return;
    }
    await c.run(() => c.cmd('set_thinking_level', { level }));
  }, []);

  const compactContext = useCallback(async () => {
    const c = ctxRef.current;
    if (c.busy || c.working || c.compacting.active || c.status !== 'connected') return;
    c.setCompacting({ active: true, startedAt: Date.now() });
    try {
      await c.run(async () => {
        const res = await c.cmd('compact');
        if (res?.cancelled || res?.skipped) c.pushToast(c.trRef.current('toast.compactSkipped'));
        else c.pushToast(c.trRef.current('toast.compacted'), 'ok');
      });
    } finally {
      c.setCompacting({ active: false, startedAt: 0 });
    }
  }, []);

  const cloneSession = useCallback(async () => {
    const c = ctxRef.current;
    if (c.busy || c.working || c.status !== 'connected') return;
    await c.run(async () => {
      await c.cmd('clone');
      const next = await c.invoke('snapshot', { sessionKey: c.activeKeyRef.current, refreshMessages: true });
      if (next) c.apply(next);
      await c.loadLists({ forceSessions: true });
      c.pushToast(c.trRef.current('toast.cloned'), 'ok');
    });
  }, []);

  const forkMessage = useCallback(async (entryId) => {
    const c = ctxRef.current;
    if (!entryId || c.busy || c.working || c.status !== 'connected') return;
    await c.run(async () => {
      const res = await c.cmd('fork', { entryId });
      if (res?.cancelled) return;
      const next = await c.invoke('snapshot', { sessionKey: c.activeKeyRef.current, refreshMessages: true });
      if (next) c.apply(next);
      await c.loadLists({ forceSessions: true });
      c.pushToast(c.trRef.current('toast.forked'), 'ok');
    });
  }, []);

  const switchWorkspace = useCallback(async (nextCwd) => {
    const c = ctxRef.current;
    if (c.busy || c.working || !nextCwd) return;
    await c.run(async () => {
      const s = await c.invoke('switch_workspace', { cwd: nextCwd });
      if (s) {
        c.apply(s);
        await c.loadLists({ forceSessions: true });
      }
    });
  }, []);

  const send = useCallback(async (steer = false) => {
    const c = ctxRef.current;
    const draft = c.draft;
    const attachments = c.attachments;
    if ((!draft.trim() && !attachments.length) || c.status !== 'connected') return;
    const key = c.activeKeyRef.current;
    const message = draft.trim() ? draft : '请查看图片';
    const currentAttachments = attachments;
    const images = currentAttachments.length
      ? currentAttachments.map(({ data, mimeType }) => ({ type: 'image', data, mimeType }))
      : undefined;
    const isBusy = c.busyRef.current;
    c.abortedSessionsRef.current.delete(key);
    if (isBusy && !steer) {
      const queueEntryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      c.updateDraft(key, '');
      c.setDraft('');
      c.setAttachments([]);
      c.updateSessionQueue(key, (list) => [
        ...list,
        { id: queueEntryId, mode: 'followUp', text: message, images },
      ]);
      requestAnimationFrame(() => c.composerRef.current?.focus());
      return;
    }
    const shouldAutoTitle =
      !isBusy &&
      !c.snapshotRef.current?.state?.sessionName &&
      !c.messagesRef.current.some((item) => item?.role === 'user') &&
      !c.autoTitledSessions.current.has(key) &&
      !c.manuallyRenamedSessions.current.has(key) &&
      Boolean(draft.trim());
    const clearedRevision = c.updateDraft(key, '');
    c.setDraft('');
    c.setAttachments([]);
    c.setPendingResume(false);
    c.pinToBottom({ frames: 2 });
    if (!isBusy) {
      c.setBusy(true);
      c.busyRef.current = true;
      c.setTurnStartedAt(Date.now());
      const optimisticContent = images?.length
        ? [{ type: 'text', text: message }, ...images]
        : message;
      const baselineUserCount = c.messagesRef.current.filter((m) => m?.role === 'user').length;
      c.setPendingUserMsg({
        sessionKey: key,
        baselineUserCount,
        message: { role: 'user', content: optimisticContent, timestamp: Date.now() },
      });
    }
    const queueEntryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const queueItem = { id: queueEntryId, mode: 'steer', text: message, images };
    if (isBusy) {
      c.updateSessionQueue(key, (list) => [...list, queueItem]);
    }
    await c.run(async () => {
      let result;
      try {
        result = await c.cmd('prompt', {
          sessionKey: key,
          message,
          ...(images ? { images } : {}),
          ...(isBusy ? { streamingBehavior: 'steer' } : {}),
        });
      } catch (err) {
        if (isBusy && queueEntryId) {
          c.updateSessionQueue(key, (list) => list.filter((item) => item.id !== queueEntryId));
        }
        if (!isBusy && c.activeKeyRef.current === key) {
          c.setBusy(false);
          c.busyRef.current = false;
          c.setTurnStartedAt(0);
          c.setPendingUserMsg((old) => (old?.sessionKey === key ? null : old));
        }
        if (c.draftRevisions.current.get(key) === clearedRevision) {
          c.updateDraft(key, draft);
          if (c.activeKeyRef.current === key) {
            c.setDraft(draft);
            c.setAttachments(currentAttachments);
          }
        }
        throw err;
      }

      const outcome = resolvePromptDisposition(result?.disposition, { wasBusy: isBusy });
      c.updateSessionQueue(key, (list) =>
        applyPromptOutcomeToQueue(list, {
          id: queueEntryId,
          item: queueItem,
          disposition: result?.disposition,
          wasBusy: isBusy,
        }),
      );
      if (c.activeKeyRef.current === key) {
        if (outcome.busy === false) {
          c.setBusy(false);
          c.busyRef.current = false;
          c.setTurnStartedAt(0);
          c.setPendingUserMsg((old) => (old?.sessionKey === key ? null : old));
        } else if (outcome.busy === true) {
          c.setBusy(true);
          c.busyRef.current = true;
          c.setTurnStartedAt((old) => old || Date.now());
        }
      }
      if (shouldAutoTitle && !outcome.handledImmediately) {
        const suggested = suggestSessionTitle([{ role: 'user', content: message }]);
        if (suggested && suggested !== '新对话') {
          c.autoTitledSessions.current.add(key);
          void c.cmd('set_session_name', { sessionKey: key, name: suggested })
            .then(() => c.loadSessions(key, { force: true }))
            .catch(() => {});
        }
      }
      try {
        const next = await c.api.invoke('snapshot', {
          sessionKey: key,
          ...(c.activeKeyRef.current === key && c.messagesVersionRef.current.has(key)
            ? { knownMessagesVersion: c.messagesVersionRef.current.get(key) }
            : {}),
        });
        if (c.activeKeyRef.current === key && next) c.apply(next);
      } catch (snapErr) {
        c.pushToast(c.trRef.current('toast.snapshotRefreshFailed', { error: snapErr?.message || String(snapErr) }), 'error');
      }
    });
  }, []);

  const abortRun = useCallback(async () => {
    const c = ctxRef.current;
    const key = c.activeKeyRef.current;
    c.abortedSessionsRef.current.add(key);
    c.updateSessionQueue(key, clearSteerItems);
    await c.run(async () => {
      await c.cmd('abort', { sessionKey: key });
      if (c.activeKeyRef.current === key) {
        c.setBusy(false);
        c.busyRef.current = false;
        c.setRetryAt(0);
      }
      const next = await c.invoke('snapshot', {
        sessionKey: key,
        ...(c.activeKeyRef.current === key && c.messagesVersionRef.current.has(key)
          ? { knownMessagesVersion: c.messagesVersionRef.current.get(key) }
          : {}),
      });
      if (c.activeKeyRef.current === key && next) c.apply(next);
    });
  }, []);

  const setSessionFlag = useCallback(async (session, flag, enabled) => {
    const c = ctxRef.current;
    const targetPath = session.path;
    const prevValue = session[flag];
    c.setSessions((old) =>
      old.map((item) => (item.path === targetPath ? { ...item, [flag]: enabled } : item)),
    );
    try {
      await c.invoke('set_session_flag', { sessionFile: targetPath, flag, enabled });
    } catch (e) {
      c.setSessions((old) =>
        old.map((item) => (item.path === targetPath ? { ...item, [flag]: prevValue } : item)),
      );
      c.setError(e.message || '无法更新会话状态');
    }
  }, []);

  const closeBackgroundWorker = useCallback(async (sessionKey) => {
    const c = ctxRef.current;
    await c.run(async () => {
      await c.invoke('close_worker', { sessionKey });
      c.setWorkerThreads(await c.invoke('threads'));
    });
  }, []);

  const beginRename = useCallback((initialTitle) => {
    const c = ctxRef.current;
    if (c.working || c.busy || !c.snapshotRef.current?.state?.sessionFile) return;
    c.setRenameDraft(initialTitle ?? c.conversationTitle);
    c.setRenaming(true);
  }, []);

  const cancelRename = useCallback(() => {
    const c = ctxRef.current;
    c.setRenaming(false);
    c.setRenameDraft('');
    c.focusComposer();
  }, []);

  const saveRename = useCallback(async (event) => {
    event.preventDefault();
    const c = ctxRef.current;
    const name = c.renameDraft.trim();
    if (!name || !c.snapshotRef.current?.state?.sessionFile) return;
    await c.run(async () => {
      await c.cmd('set_session_name', { name });
      c.manuallyRenamedSessions.current.add(c.activeKeyRef.current);
      await c.loadSessions(c.activeKeyRef.current, { force: true });
      c.setRenaming(false);
      c.setRenameDraft('');
      c.pushToast(c.trRef.current('toast.renamed'), 'ok');
      c.focusComposer();
    });
  }, []);

  const autoRenameSession = useCallback(async () => {
    const c = ctxRef.current;
    if (c.working || c.autoRenaming || !c.snapshotRef.current?.state?.sessionFile || !c.messagesRef.current.length) return;
    const key = c.activeKeyRef.current;
    c.setAutoRenaming(true);
    try {
      const res = await c.invoke('generate_title', { sessionKey: key });
      if (res?.name) {
        c.aiTitledSessions.current.add(key);
        c.manuallyRenamedSessions.current.delete(key);
        await c.loadSessions(key, { force: true });
        c.setRenaming(false);
        c.setRenameDraft('');
        c.pushToast(c.trRef.current('toast.aiRenamed', { name: res.name }), 'ok');
      }
    } catch {
    } finally {
      c.setAutoRenaming(false);
    }
  }, []);

  const renameSessionFromSidebar = useCallback(async (session) => {
    const c = ctxRef.current;
    if (!session) return;
    const isCurrent =
      session.sessionKey === c.activeKeyRef.current ||
      (session.path && session.path.replaceAll('\\', '/').toLowerCase() === (c.snapshotRef.current?.state?.sessionFile || '').replaceAll('\\', '/').toLowerCase());
    if (!isCurrent) await switchSession(session);
    const title = session.name || session.firstMessage || c.conversationTitle;
    c.setRenameDraft(title);
    c.setRenaming(true);
  }, [switchSession]);

  return {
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
  };
}
