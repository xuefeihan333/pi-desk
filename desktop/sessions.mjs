import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const { SessionManager, SettingsManager } = await import(pathToFileURL(join(process.argv[2], 'dist/index.js')).href);
const cwd = process.argv[3];
const agentDir = process.argv[4];
const scope = process.argv[5] === 'all' ? 'all' : 'workspace';

let sessions;
if (scope === 'all' && typeof SessionManager.listAll === 'function') {
  sessions = await SessionManager.listAll();
} else {
  const settings = SettingsManager.create(cwd, agentDir);
  const sessionDir = process.env.PI_CODING_AGENT_SESSION_DIR || settings.getSessionDir?.();
  sessions = await SessionManager.list(cwd, sessionDir);
}

console.log(
  JSON.stringify(
    sessions.map(({ path, id, cwd: sessionCwd, name, modified, firstMessage, messageCount }) => ({
      path,
      id,
      cwd: sessionCwd,
      name,
      modified,
      firstMessage: String(firstMessage || '').slice(0, 100),
      messageCount,
    })),
  ),
);
