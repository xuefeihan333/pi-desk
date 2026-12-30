import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_MAX_LINES = 60;
const MAX_DETAIL_LENGTH = 2000;

export function redactSecrets(input) {
  return String(input ?? '')
    .replace(/\b(sk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{12,})\b/g, '[redacted-key]')
    .replace(/\b(sk_live_[A-Za-z0-9]{12,})\b/g, '[redacted-key]')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[redacted-key]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[redacted-key]')
    .replace(/\b(npm_[A-Za-z0-9]{20,})\b/g, '[redacted-token]')
    .replace(/\b(hf_[A-Za-z0-9]{20,})\b/g, '[redacted-token]')
    .replace(/\b(AKIA[0-9A-Z]{16})\b/g, '[redacted-key]')
    .replace(/\b(xox[abprs]-[A-Za-z0-9-]{10,})\b/g, '[redacted-token]')
    .replace(/\b(ya29\.[A-Za-z0-9._-]{10,})\b/g, '[redacted-token]')
    .replace(/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,})\b/g, '[redacted-token]')
    .replace(/\b(Basic\s+)[A-Za-z0-9+/]{16,}={0,2}/gi, '$1[redacted-token]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[redacted-token]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password)\s*[:=]\s*["']?)[^\s"',&}]+/gi, '$1[redacted]')
    .replace(/((?:AccountKey|SharedAccessKey|SAS|PrimaryKey|SecondaryKey)\s*[:=]\s*["']?)[^\s"',&}]+/gi, '$1[redacted]')
    .replace(/([?&](?:api[_-]?key|token|key|sig|signature|access_token)=)[^&\s"'#]+/gi, '$1[redacted]');
}

function sanitizeLine(detail) {
  const flat = redactSecrets(detail).replace(/\r?\n/g, ' \\n ').trim();
  return flat.length > MAX_DETAIL_LENGTH ? `${flat.slice(0, MAX_DETAIL_LENGTH)}…` : flat;
}

export function createDiagnosticsLogger({ logDir, maxBytes = DEFAULT_MAX_BYTES, maxLines = DEFAULT_MAX_LINES }) {
  const logPath = join(logDir, 'pi-desktop.log');
  const backupPath = `${logPath}.old`;

  function ensureDir() {
    mkdirSync(logDir, { recursive: true });
  }

  function rotateIfNeeded() {
    try {
      if (!existsSync(logPath)) return;
      if (statSync(logPath).size < maxBytes) return;
      if (existsSync(backupPath)) unlinkSync(backupPath);
      renameSync(logPath, backupPath);
    } catch {
      // Never block app flow on log rotation errors.
    }
  }

  function write(level, category, detail) {
    try {
      ensureDir();
      rotateIfNeeded();
      const stamp = new Date().toISOString();
      const line = `${stamp} [${String(level || 'info').toUpperCase()}] [${category || 'app'}] ${sanitizeLine(detail)}\n`;
      appendFileSync(logPath, line, 'utf8');
    } catch {
      // Logging must never throw.
    }
  }

  function readTail(limit = maxLines) {
    try {
      if (!existsSync(logPath)) return [];
      const content = readFileSync(logPath, 'utf8');
      const lines = content.split(/\r?\n/).filter(Boolean);
      return lines.slice(-Math.max(1, limit));
    } catch {
      return [];
    }
  }

  function formatSupportSummary({
    appVersion = '',
    platform = process.platform,
    arch = process.arch,
    electronVersion = process.versions?.electron || '',
    nodeVersion = process.versions?.node || '',
    piVersion = '',
    compatibility = null,
    agentDir = '',
    cwd = '',
    workerCount = 0,
  } = {}) {
    const tail = readTail(maxLines);
    const lines = [
      'PI Desktop Diagnostics',
      `Time: ${new Date().toISOString()}`,
      `App Version: ${appVersion || 'unknown'}`,
      `Platform: ${platform} (${arch})`,
      `Electron: ${electronVersion || 'unknown'} | Node: ${nodeVersion || 'unknown'}`,
      `Pi CLI Version: ${piVersion || 'unknown'} (${compatibility?.level || 'unknown'})`,
      compatibility?.message ? `Compatibility Note: ${compatibility.message}` : '',
      `Active Workers: ${workerCount}`,
      `Agent Dir: ${agentDir || 'unknown'}`,
      `Workspace: ${cwd || 'unknown'}`,
      `Log File: ${logPath}`,
      '',
      `--- Recent Log Lines (${tail.length}) ---`,
      ...(tail.length ? tail : ['(empty)']),
    ];
    return lines.filter((item, idx) => item !== '' || idx === 11).join('\n');
  }

  return {
    logDir,
    logPath,
    ensureDir,
    write,
    readTail,
    formatSupportSummary,
  };
}
