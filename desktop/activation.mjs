export function parseActivationArgs(args) {
  const values = Array.isArray(args) ? args : [];
  const index = values.indexOf('--session');
  const sessionFile = index >= 0 ? values[index + 1] : undefined;
  if (typeof sessionFile !== 'string' || sessionFile.length === 0 || sessionFile.startsWith('--')) return null;
  return { sessionFile };
}

export function normalizeActivation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const sessionFile = value.sessionFile;
  if (typeof sessionFile !== 'string' || sessionFile.length === 0 || sessionFile.length > 32768) return null;
  return { sessionFile };
}
