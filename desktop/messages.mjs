function extractUserMessageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  return '';
}

/**
 * Attaches Pi session entry IDs returned by `get_fork_messages` onto user messages
 * so the renderer can offer "branch from here" on live RPC sessions, not just file-synced ones.
 */
export function attachForkEntryIds(messages, forkMessages) {
  if (!Array.isArray(messages) || !Array.isArray(forkMessages) || !forkMessages.length) {
    return messages;
  }
  const byText = new Map();
  for (const item of forkMessages) {
    if (!item?.entryId || typeof item.text !== 'string') continue;
    const key = item.text;
    const list = byText.get(key) || [];
    list.push(item.entryId);
    byText.set(key, list);
  }
  const used = new Map();
  return messages.map((message) => {
    if (message?.role !== 'user' || message.id) return message;
    const text = extractUserMessageText(message);
    const list = byText.get(text);
    if (!list?.length) return message;
    const idx = used.get(text) || 0;
    if (idx >= list.length) return message;
    used.set(text, idx + 1);
    return { ...message, id: list[idx] };
  });
}

/**
 * Keep the complete Pi transcript in memory and reload it only when the native
 * state reports a different message count. Model and thinking changes update
 * state without forcing another multi-megabyte get_messages response.
 */
export async function readMessagesIfChanged(request, state, cache, { force = false } = {}) {
  const messageCount = Number.isSafeInteger(state?.messageCount) ? state.messageCount : undefined;
  if (!force && messageCount !== undefined && Array.isArray(cache.messages) && cache.messageCount === messageCount) {
    return cache.messages;
  }

  const result = await request('get_messages');
  let messages = Array.isArray(result?.messages) ? result.messages : [];
  if (messages.some((message) => message?.role === 'user' && !message?.id)) {
    try {
      const forkResult = await request('get_fork_messages');
      messages = attachForkEntryIds(messages, forkResult?.messages);
    } catch {
      // Ignore if older Pi versions or mocked clients do not support get_fork_messages.
    }
  }
  cache.messages = messages;
  cache.messageCount = messageCount;
  return messages;
}
