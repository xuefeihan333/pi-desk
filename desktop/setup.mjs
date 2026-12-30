import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { MIN_PI, checkCompatibility, parseVersion } from './pi-compat.mjs';
import { resolveRuntime } from './runtime.mjs';

export const MIN_NODE = '22.19.0';
export const PI_PACKAGE = '@earendil-works/pi-coding-agent';
export const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';
export const PI_SITE_URL = 'https://pi.dev';

export const SETUP_COMMANDS = {
  installNode: 'winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements',
  installPi: `npm install -g ${PI_PACKAGE}@latest`,
};

export function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return 0;
  return va.major - vb.major || va.minor - vb.minor || va.patch - vb.patch;
}

export function locateCommand(name, { platform = process.platform, exec = execFileSync } = {}) {
  try {
    const out = exec(platform === 'win32' ? 'where.exe' : 'which', [name], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000,
    });
    const first = String(out || '').trim().split(/\r?\n/)[0]?.trim();
    return first || '';
  } catch {
    return '';
  }
}

export function probeNodeBinary({ exec = execFileSync, platform = process.platform } = {}) {
  const nodePath = locateCommand('node', { platform, exec });
  if (!nodePath) return { path: '', version: '' };
  try {
    const out = exec(nodePath, ['-v'], { encoding: 'utf8', windowsHide: true, timeout: 4000 });
    return { path: nodePath, version: String(out || '').trim().replace(/^v/i, '') };
  } catch {
    return { path: nodePath, version: '' };
  }
}

export function locateNpmCliJs(nodePath) {
  if (!nodePath) return '';
  const dir = dirname(nodePath);
  const candidates = [
    join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(dir), 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return candidates.find((p) => existsSync(p)) || '';
}

export function checkNodeStatus({ version = '', path = '' } = {}, minVersion = MIN_NODE) {
  const parsed = parseVersion(version);
  if (!path || !parsed) {
    return { status: 'missing', ok: false, version: version || '', path: path || '', minVersion };
  }
  if (compareVersions(version, minVersion) < 0) {
    return { status: 'too-old', ok: false, version, path, minVersion };
  }
  return { status: 'ok', ok: true, version, path, minVersion };
}

export function diagnoseEnvironment({
  env = process.env,
  localAgentDir = env.PI_CODING_AGENT_DIR || undefined,
  nodeInfo = null,
  piRuntime = null,
  piError = '',
  npmPath = '',
  npmCliJs = '',
  wingetPath = '',
  platform = process.platform,
} = {}) {
  const detectedNode = nodeInfo || probeNodeBinary({ platform });
  const node = checkNodeStatus(detectedNode, MIN_NODE);

  let resolvedPi = piRuntime;
  let resolveErr = piError;
  if (!resolvedPi && !resolveErr) {
    try {
      resolvedPi = resolveRuntime(env, { localAgentDir });
    } catch (err) {
      resolveErr = err?.message || String(err);
    }
  }

  let pi;
  if (resolvedPi?.version) {
    const compat = checkCompatibility(resolvedPi.version);
    pi = {
      status: compat.ok ? 'ok' : compat.level,
      ok: Boolean(compat.ok),
      version: resolvedPi.version,
      path: resolvedPi.cliPath || '',
      agentDir: resolvedPi.agentDir || '',
      minVersion: MIN_PI,
      message: compat.message,
    };
  } else {
    pi = {
      status: 'missing',
      ok: false,
      version: '',
      path: '',
      agentDir: localAgentDir || '',
      minVersion: MIN_PI,
      message: resolveErr || `未检测到 Pi CLI（需要 >= ${MIN_PI}）。`,
    };
  }

  const detectedNpmPath = npmPath || locateCommand(platform === 'win32' ? 'npm.cmd' : 'npm', { platform });
  const detectedNpmCliJs = npmCliJs || locateNpmCliJs(node.path);
  const detectedWinget = platform === 'win32' ? (wingetPath || locateCommand('winget.exe', { platform })) : '';

  let recommendedAction = 'none';
  if (node.status === 'missing') recommendedAction = 'install-node';
  else if (node.status === 'too-old') recommendedAction = 'upgrade-node';
  else if (pi.status === 'missing') recommendedAction = 'install-pi';
  else if (!pi.ok) recommendedAction = 'upgrade-pi';

  return {
    ok: node.ok && pi.ok,
    node,
    pi,
    npmAvailable: Boolean(detectedNpmCliJs || detectedNpmPath),
    npmPath: detectedNpmPath,
    npmCliJs: detectedNpmCliJs,
    wingetAvailable: Boolean(detectedWinget),
    wingetPath: detectedWinget,
    recommendedAction,
    commands: SETUP_COMMANDS,
  };
}

/**
 * Returns a strictly allowlisted executable + argument list for user-consented setup actions.
 * Never accepts arbitrary command strings from the renderer.
 */
export function buildSetupInstallPlan(action, envReport) {
  if (action === 'install-node' || action === 'upgrade-node') {
    if (!envReport?.wingetAvailable || !envReport?.wingetPath) return null;
    return {
      command: envReport.wingetPath,
      args: [
        'install',
        '--id',
        'OpenJS.NodeJS.LTS',
        '-e',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
      displayCommand: SETUP_COMMANDS.installNode,
      needsRestart: true,
    };
  }

  if (action === 'install-pi' || action === 'upgrade-pi') {
    if (envReport?.node?.path && envReport?.npmCliJs) {
      return {
        command: envReport.node.path,
        args: [envReport.npmCliJs, 'install', '-g', `${PI_PACKAGE}@latest`],
        displayCommand: SETUP_COMMANDS.installPi,
        needsRestart: false,
      };
    }
    if (envReport?.npmPath) {
      if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(envReport.npmPath)) {
        return {
          command: process.env.ComSpec || 'cmd.exe',
          args: ['/d', '/s', '/c', `"${envReport.npmPath}" install -g ${PI_PACKAGE}@latest`],
          displayCommand: SETUP_COMMANDS.installPi,
          needsRestart: false,
        };
      }
      return {
        command: envReport.npmPath,
        args: ['install', '-g', `${PI_PACKAGE}@latest`],
        displayCommand: SETUP_COMMANDS.installPi,
        needsRestart: false,
      };
    }
    return null;
  }

  return null;
}
