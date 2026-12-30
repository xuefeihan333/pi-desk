import { useCallback, useRef, useState } from 'react';
import {
  applyPromptOutcomeToQueue,
  clearSteerItems,
  resolvePromptDisposition,
} from '../queue-policy.mjs';

export function useComposerQueue({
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
}) {
  const [queuedBySession, setQueuedBySession] = useState({});
  const [pendingModelBySession, setPendingModelBySession] = useState({});
  const [pendingThinkingBySession, setPendingThinkingBySession] = useState({});

  const pendingModelRef = useRef({});
  const pendingThinkingRef = useRef({});
  const applyingPendingRef = useRef(new Set());
  const queuedBySessionRef = useRef({});
  const abortedSessionsRef = useRef(new Set());
  const flushingQueueRef = useRef(new Set());

  const updateSessionQueue = useCallback((key, updater) => {
    const prev = queuedBySessionRef.current[key] || [];
    const next = updater(prev);
    queuedBySessionRef.current = { ...queuedBySessionRef.current, [key]: next };
    setQueuedBySession((old) => ({ ...old, [key]: next }));
    return next;
  }, []);

  const queuePendingModel = useCallback((key, entry) => {
    pendingModelRef.current[key] = entry;
    setPendingModelBySession((old) => ({ ...old, [key]: entry }));
  }, []);

  const queuePendingThinking = useCallback((key, level) => {
    pendingThinkingRef.current[key] = level;
    setPendingThinkingBySession((old) => ({ ...old, [key]: level }));
  }, []);

  const applyPendingSwitches = useCallback(async (settledKey) => {
    if (!settledKey || applyingPendingRef.current.has(settledKey)) return;
    const nextModel = pendingModelRef.current[settledKey];
    const nextThinking = pendingThinkingRef.current[settledKey];
    if (!nextModel && !nextThinking) return;
    applyingPendingRef.current.add(settledKey);
    try {
      let availableLevels = settledKey === activeKeyRef.current ? levelsRef.current : null;
      let modelApplied = !nextModel;
      if (nextModel) {
        try {
          await cmdRef.current('set_model', {
            sessionKey: settledKey,
            provider: nextModel.provider,
            modelId: nextModel.modelId,
          });
          const result = await cmdRef.current('get_available_thinking_levels', { sessionKey: settledKey });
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
          pushToastRef.current(trRef.current('toast.modelSwitchFailed', { error: err?.message || String(err) }), 'error');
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
          pushToastRef.current(trRef.current('toast.thinkingUnsupported', { label: nextThinking }), 'info');
        } else {
          try {
            await cmdRef.current('set_thinking_level', { sessionKey: settledKey, level: nextThinking });
            delete pendingThinkingRef.current[settledKey];
            setPendingThinkingBySession((old) => {
              if (!old[settledKey]) return old;
              const copy = { ...old };
              delete copy[settledKey];
              return copy;
            });
          } catch (err) {
            pushToastRef.current(trRef.current('toast.thinkingSwitchFailed', { error: err?.message || String(err) }), 'error');
          }
        }
      }
    } finally {
      applyingPendingRef.current.delete(settledKey);
    }
  }, [activeKeyRef, cmdRef, levelsRef, pushToastRef, setLevels, trRef]);

  const flushNextQueued = useCallback(async (settledKey) => {
    if (!settledKey) return;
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
      const result = await cmdRef.current('prompt', {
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
      updateSessionQueue(settledKey, (list) => [nextItem, ...list]);
      if (settledKey === activeKeyRef.current) {
        setBusy(false);
        busyRef.current = false;
        setTurnStartedAt(0);
      }
      pushToastRef.current(err?.message || String(err), 'error');
    } finally {
      flushingQueueRef.current.delete(settledKey);
    }
  }, [activeKeyRef, busyRef, cmdRef, pushToastRef, setBusy, setTurnStartedAt, updateSessionQueue]);

  const steerQueuedItem = useCallback(async (id) => {
    const key = activeKeyRef.current;
    const item = (queuedBySessionRef.current[key] || []).find((entry) => entry.id === id);
    if (!item || statusRef.current !== 'connected') return;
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
      const result = await cmdRef.current('prompt', {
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
      pushToastRef.current(err?.message || String(err), 'error');
    }
  }, [activeKeyRef, busyRef, cmdRef, pushToastRef, setBusy, setPendingUserMsg, setTurnStartedAt, statusRef, updateSessionQueue]);

  const removeQueuedItem = useCallback((id) => {
    const key = activeKeyRef.current;
    updateSessionQueue(key, (list) => list.filter((entry) => entry.id !== id));
  }, [activeKeyRef, updateSessionQueue]);

  return {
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
  };
}
