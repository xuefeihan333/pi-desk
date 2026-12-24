import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { sessionScriptPath } from './paths.mjs';

test('packaged desktop resolves helper scripts from the unpacked app tree', () => {
  assert.equal(
    sessionScriptPath({
      packaged: true,
      resourcesPath: 'C:/Program Files/PI/resources',
      here: 'C:/Program Files/PI/resources/app.asar/desktop',
    }),
    join('C:/Program Files/PI/resources', 'app.asar.unpacked', 'desktop', 'sessions.mjs'),
  );
});

test('development desktop resolves helper scripts beside the main process', () => {
  assert.equal(
    sessionScriptPath({
      packaged: false,
      resourcesPath: 'C:/unused',
      here: 'D:/PI/harbor-client/desktop',
    }),
    join('D:/PI/harbor-client/desktop', 'sessions.mjs'),
  );
});
