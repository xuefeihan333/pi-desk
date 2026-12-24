export async function retryDesktopConnection({ snapshot, sessionKey, invoke, apply, loadLists, isCurrent = () => true }) {
  const next = snapshot
    ? await invoke('reconnect', { sessionKey })
    : await invoke('boot');
  if (!isCurrent()) return next;
  apply(next);
  await loadLists();
  return next;
}
