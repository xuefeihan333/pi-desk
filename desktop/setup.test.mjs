import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_NODE,
  PI_PACKAGE,
  buildSetupInstallPlan,
  checkNodeStatus,
  compareVersions,
  diagnoseEnvironment,
} from './setup.mjs';

test('compareVersions and checkNodeStatus handle missing, old, and supported Node versions', () => {
  assert.ok(compareVersions('22.19.0', '22.18.9') > 0);
  assert.ok(compareVersions('22.19.0', '22.19.0') === 0);
  assert.ok(compareVersions('20.11.0', '22.19.0') < 0);

  assert.equal(checkNodeStatus({ path: '', version: '' }).status, 'missing');
  assert.equal(checkNodeStatus({ path: 'C:/node.exe', version: '20.15.0' }).status, 'too-old');
  assert.equal(checkNodeStatus({ path: 'C:/node.exe', version: MIN_NODE }).status, 'ok');
  assert.equal(checkNodeStatus({ path: 'C:/node.exe', version: '26.13.0' }).ok, true);
});

test('diagnoseEnvironment recommends installing or upgrading Node first, then Pi', () => {
  const missingNode = diagnoseEnvironment({
    nodeInfo: { path: '', version: '' },
    piError: '找不到 Pi CLI',
    npmPath: ' ',
    wingetPath: 'C:/winget.exe',
    platform: 'win32',
  });
  assert.equal(missingNode.ok, false);
  assert.equal(missingNode.recommendedAction, 'install-node');

  const oldNode = diagnoseEnvironment({
    nodeInfo: { path: 'C:/node.exe', version: '20.11.0' },
    piRuntime: { version: '1.11.0', cliPath: 'C:/pi.js', agentDir: 'C:/pi' },
    npmPath: 'C:/npm.cmd',
    wingetPath: 'C:/winget.exe',
    platform: 'win32',
  });
  assert.equal(oldNode.recommendedAction, 'upgrade-node');

  const missingPi = diagnoseEnvironment({
    nodeInfo: { path: 'C:/node.exe', version: '22.19.0' },
    piError: '找不到 Pi CLI',
    npmPath: 'C:/npm.cmd',
    npmCliJs: 'C:/node_modules/npm/bin/npm-cli.js',
    wingetPath: 'C:/winget.exe',
    platform: 'win32',
  });
  assert.equal(missingPi.recommendedAction, 'install-pi');

  const oldPi = diagnoseEnvironment({
    nodeInfo: { path: 'C:/node.exe', version: '22.19.0' },
    piRuntime: { version: '1.5.0', cliPath: 'C:/pi.js', agentDir: 'C:/pi' },
    npmPath: 'C:/npm.cmd',
    npmCliJs: 'C:/node_modules/npm/bin/npm-cli.js',
    wingetPath: 'C:/winget.exe',
    platform: 'win32',
  });
  assert.equal(oldPi.recommendedAction, 'upgrade-pi');
  assert.equal(oldPi.pi.status, 'too-old');

  const allGood = diagnoseEnvironment({
    nodeInfo: { path: 'C:/node.exe', version: '22.19.0' },
    piRuntime: { version: '1.11.0', cliPath: 'C:/pi.js', agentDir: 'C:/pi' },
    npmPath: 'C:/npm.cmd',
    npmCliJs: 'C:/node_modules/npm/bin/npm-cli.js',
    wingetPath: 'C:/winget.exe',
    platform: 'win32',
  });
  assert.equal(allGood.ok, true);
  assert.equal(allGood.recommendedAction, 'none');
});

test('buildSetupInstallPlan strictly allowlists actions and prefers node + npm-cli.js', () => {
  const report = {
    node: { path: 'D:/node.exe', ok: true },
    npmCliJs: 'D:/node_modules/npm/bin/npm-cli.js',
    npmPath: 'D:/npm.cmd',
    wingetAvailable: true,
    wingetPath: 'C:/winget.exe',
  };
  const piPlan = buildSetupInstallPlan('install-pi', report);
  assert.equal(piPlan.command, 'D:/node.exe');
  assert.deepEqual(piPlan.args, ['D:/node_modules/npm/bin/npm-cli.js', 'install', '-g', `${PI_PACKAGE}@latest`]);
  assert.equal(piPlan.needsRestart, false);

  const nodePlan = buildSetupInstallPlan('install-node', report);
  assert.equal(nodePlan.command, 'C:/winget.exe');
  assert.equal(nodePlan.needsRestart, true);

  assert.equal(buildSetupInstallPlan('rm -rf /', report), null);
});
