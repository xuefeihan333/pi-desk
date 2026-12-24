import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveRuntime } from './runtime.mjs';

function makePiPackage(root) {
  const packageDir = join(root, 'node_modules', '@earendil-works', 'pi-coding-agent');
  mkdirSync(join(packageDir, 'dist', 'bundle'), { recursive: true });
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ version: '1.10.0', bin: { pi: 'dist/bundle/cli.js' } }));
  writeFileSync(join(packageDir, 'dist', 'bundle', 'cli.js'), '');
  return packageDir;
}

test('runtime resolves the Pi 1.10.0 package bin entry instead of assuming dist/cli.js', () => {
  const root = mkdtempSync(join(tmpdir(), 'pi-runtime-'));
  try {
    const agentDir = join(root, 'agent');
    const packageDir = makePiPackage(join(agentDir, 'install', 'releases', '1.10.0'));
    mkdirSync(join(agentDir, 'install'), { recursive: true });
    writeFileSync(join(agentDir, 'install', 'current-version'), '1.10.0\n');
    const runtime = resolveRuntime({ PI_CODING_AGENT_DIR: agentDir, HARBOR_NODE: 'node' });
    assert.equal(runtime.packageDir, packageDir);
    assert.equal(runtime.cliPath, join(packageDir, 'dist', 'bundle', 'cli.js'));
    assert.equal(runtime.version, '1.10.0');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test('desktop finds the local managed Pi installation without the removed launcher environment', () => {
  const root = mkdtempSync(join(tmpdir(), 'pi-desktop-runtime-'));
  try {
    const localAgentDir = join(root, 'local-agent');
    const packageDir = makePiPackage(join(localAgentDir, 'install', 'releases', '1.10.0'));
    writeFileSync(join(localAgentDir, 'install', 'current-version'), '1.10.0');
    const runtime = resolveRuntime({ HARBOR_NODE: 'node' }, { localAgentDir });
    assert.equal(runtime.agentDir, localAgentDir);
    assert.equal(runtime.packageDir, packageDir);
    assert.equal(runtime.version, '1.10.0');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
