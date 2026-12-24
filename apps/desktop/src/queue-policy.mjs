/**
 * Pure queue-state transition helpers for PI Desk's client-side follow-up queue
 * and in-flight Pi steer messages.
 */

export function clearSteerItems(list) {
  if (!Array.isArray(list) || list.length === 0) return list || [];
  const next = list.filter((item) => item.mode !== 'steer');
  return next.length === list.length ? list : next;
}

export function removeDeliveredSteer(list, incomingText) {
  if (!Array.isArray(list) || list.length === 0) return list || [];
  const incoming = String(incomingText ?? '').trim();
  if (!incoming) return list;
  const idx = list.findIndex((item) => item.mode === 'steer' && String(item.text ?? '').trim() === incoming);
  if (idx < 0) return list;
  return list.filter((_, i) => i !== idx);
}

/**
 * Interpret Pi RPC `prompt` disposition (`"queued" | "started" | "handled"`).
 *
 * Returns:
 * - `keepQueued`: whether the message should stay in the visible steer queue
 * - `busy`: explicit new busy state (`true` / `false`), or `null` to keep current state
 * - `handledImmediately`: true when Pi consumed the input inline (e.g. slash command)
 */
export function resolvePromptDisposition(disposition, { wasBusy = false } = {}) {
  if (disposition === 'handled') {
    return {
      keepQueued: false,
      busy: wasBusy ? null : false,
      handledImmediately: true,
    };
  }
  if (disposition === 'started') {
    return {
      keepQueued: false,
      busy: true,
      handledImmediately: false,
    };
  }
  if (disposition === 'queued') {
    return {
      keepQueued: true,
      busy: true,
      handledImmediately: false,
    };
  }
  // Fallback when running against older Pi versions without disposition field.
  return {
    keepQueued: Boolean(wasBusy),
    busy: true,
    handledImmediately: false,
  };
}

/**
 * Reconcile the session queue preview after Pi confirms a `prompt` RPC call.
 */
export function applyPromptOutcomeToQueue(list, { id, item, disposition, wasBusy = false } = {}) {
  const current = Array.isArray(list) ? list : [];
  const outcome = resolvePromptDisposition(disposition, { wasBusy });
  if (outcome.keepQueued) {
    if (!id) return current;
    const existingIdx = current.findIndex((entry) => entry.id === id);
    if (existingIdx >= 0) {
      if (current[existingIdx].mode === 'steer') return current;
      return current.map((entry, idx) => (idx === existingIdx ? { ...entry, mode: 'steer' } : entry));
    }
    if (item) {
      return [{ ...item, id, mode: 'steer' }, ...current];
    }
    return current;
  }
  if (!id) return current;
  const next = current.filter((entry) => entry.id !== id);
  return next.length === current.length ? current : next;
}
