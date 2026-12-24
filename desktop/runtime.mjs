import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';

function packageDirFrom(start) {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, 'package.json'))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function readPackage(packageDir) {
  return JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
}

function packageCliPath(packageDir, packageJson = readPackage(packageDir)) {
  const entry = typeof packageJson.bin === 'string' ? packageJson.bin : packageJson.bin?.pi;
  if (!entry) throw new Error(`Pi 包缺少 bin.pi：${packageDir}`);
  return resolve(packageDir, entry);
}

function packageHasCli(packageDir) {
  try { return existsSync(packageCliPath(packageDir)); } catch { return false; }
}

function findCommand(name) {
  try {
    const path = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0];
    if (path) return path;
  } catch {}
  if (name === 'pi') throw new Error('找不到 Pi CLI。请安装 Pi 并确保 pi 命令可用，或在设置中选择 Pi 配置目录。');
  throw new Error('找不到 Node.js。请安装 Node.js 22.19 或更新版本，并确保 node 命令可用。');
}

export function resolveRuntime(env = process.env, { localAgentDir = env.PI_CODING_AGENT_DIR } = {}) {
  const managedAgentDir = localAgentDir && existsSync(join(localAgentDir, 'install', 'current-version')) ? localAgentDir : undefined;
  const agentDir = resolve(env.PI_CODING_AGENT_DIR || localAgentDir || managedAgentDir || join(homedir(), '.pi/agent'));
  const managedRoot = join(agentDir, 'install');
  let packageDir;
  if (env.HARBOR_PI_CLI) {
    const cliPath = resolve(env.HARBOR_PI_CLI);
    packageDir = packageDirFrom(dirname(cliPath));
  } else if (existsSync(join(managedRoot, 'current-version'))) {
    const version = readFileSync(join(managedRoot, 'current-version'), 'utf8').trim();
    if (!/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(version) || version.includes('..')) throw new Error('Invalid local CLI version');
    packageDir = join(managedRoot, 'releases', version, 'node_modules/@earendil-works/pi-coding-agent');
  } else {
    const command = findCommand('pi');
    const candidates = [join(dirname(command), 'node_modules/@earendil-works/pi-coding-agent'), join(dirname(dirname(command)), 'lib/node_modules/@earendil-works/pi-coding-agent')];
    packageDir = candidates.find(packageHasCli);
  }
  if (!packageDir || !existsSync(join(packageDir, 'package.json'))) throw new Error('找不到 Pi CLI。请先安装 Pi 并确保 pi 命令可用；自定义安装可在设置中选择 Pi 配置目录。');
  const packageJson = readPackage(packageDir);
  const cliPath = env.HARBOR_PI_CLI ? resolve(env.HARBOR_PI_CLI) : packageCliPath(packageDir, packageJson);
  if (!existsSync(cliPath)) throw new Error('找不到 Pi CLI。请先安装 Pi 并确保 pi 命令可用；自定义安装可在设置中选择 Pi 配置目录。');
  const nodePath = env.HARBOR_NODE || findCommand('node');
  return { cliPath, packageDir, agentDir, nodePath, managedRoot, version:packageJson.version };
}
