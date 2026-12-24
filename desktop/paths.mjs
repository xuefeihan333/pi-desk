import { join } from 'node:path';

export function sessionScriptPath({ packaged, resourcesPath, here }) {
  return packaged
    ? join(resourcesPath, 'app.asar.unpacked', 'desktop', 'sessions.mjs')
    : join(here, 'sessions.mjs');
}
