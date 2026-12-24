/**
 * Pi 版本兼容声明。
 *
 * 移植自 pi-gpui 的 `src/pi.rs`（`MIN_PI` / `TESTED_PI` / `compatibility_json`）。
 * Harbor 原本只读到 `runtime.version` 就当作可用；用户用旧版 Pi 时界面能连上，
 * 但某个 RPC 命令不存在，表现成“点了没反应”。这里把兼容性做成显式判断。
 */

export const MIN_PI = '1.7.0';
export const TESTED_PI = '1.10.0';

export function parseVersion(text) {
  const match = /^[0-9]+\.[0-9]+\.[0-9]+/.exec(String(text ?? '').trim());
  if (!match) return null;
  const [major, minor, patch] = match[0].split('.').map(Number);
  return { major, minor, patch };
}

function compare(a, b) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/**
 * `supported` 同 major 且不低于 MIN_PI；`untested` 是该 major 下比 TESTED_PI
 * 新的 minor；`too-old` 与 `major-mismatch` 需要拦下来。
 */
export function checkCompatibility(version) {
  const pi = parseVersion(version);
  const min = parseVersion(MIN_PI);
  const tested = parseVersion(TESTED_PI);
  if (!pi) return { level: 'unknown', ok: false, message: `无法识别 Pi 版本“${version}”，请确认安装完整。` };
  if (pi.major !== min.major) {
    return { level: 'major-mismatch', ok: false, message: `当前 Pi ${version} 与本工作台支持的 ${min.major}.x 不兼容。请安装 Pi ${MIN_PI} 以上。` };
  }
  if (compare(pi, min) < 0) {
    return { level: 'too-old', ok: false, message: `当前 Pi ${version} 过旧。请先运行 pi update，升级到 ${MIN_PI} 或更新版本。` };
  }
  if (compare(pi, tested) > 0) {
    return { level: 'untested', ok: true, message: `当前 Pi ${version} 高于已验证的 ${TESTED_PI}，多数功能可用，遇到异常请先回退版本。` };
  }
  return { level: 'supported', ok: true, message: `已连接本地 Pi ${version}` };
}

/**
 * Capability-aware runtime compatibility check.
 * Any Pi version in the supported major line (>= MIN_PI) is accepted as `compatible`
 * once the live RPC handshake succeeds, instead of nagging users about newer minor releases.
 * A warning (`degraded`) is only surfaced when required RPC capabilities actually fail.
 */
export function resolveRuntimeCompatibility(version, { handshakeOk = false, missingCapabilities = [] } = {}) {
  const base = checkCompatibility(version);
  if (!base.ok) return { ...base, tested: TESTED_PI };
  const missing = Array.isArray(missingCapabilities) ? missingCapabilities.filter(Boolean) : [];
  if (missing.length > 0) {
    return {
      level: 'degraded',
      ok: true,
      tested: TESTED_PI,
      missingCapabilities: missing,
      message: `当前 Pi ${version} 缺少部分核心接口（${missing.join('、')}），部分功能可能受限。`,
    };
  }
  if (base.level === 'untested' && handshakeOk) {
    return {
      level: 'compatible',
      ok: true,
      tested: TESTED_PI,
      message: `已兼容 Pi ${version}（RPC 协议检测通过）`,
    };
  }
  return { ...base, tested: TESTED_PI };
}

/** 与 pi-gpui 的 `pi-compat.json` 同构，便于发布时声明支持区间。 */
export function compatibilityManifest(version) {
  const pi = parseVersion(version);
  return {
    app: 'harbor',
    min: MIN_PI,
    major: parseVersion(MIN_PI).major,
    tested: TESTED_PI,
    running: pi ? `${pi.major}.${pi.minor}.${pi.patch}` : null,
    status: checkCompatibility(version).level,
  };
}
