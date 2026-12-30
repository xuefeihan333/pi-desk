const ASYNC_SNAPSHOT_PREFIX = "PI_SUBAGENT_ASYNC_JSON:";
const ASYNC_SNAPSHOT_KIND = "pi-subagents.async-status-snapshot";
const STATE_LABELS = {
  queued: "排队中",
  running: "运行中",
  complete: "已完成",
  failed: "失败",
  partial: "部分完成",
  paused: "已暂停",
  stopped: "已停止",
  rejected: "未获批准",
};
const KIND_LABELS = { workflow: "工作流", subagent: "子代理", step: "步骤", "host-step": "检查" };

function summarizeAsyncSnapshot(snapshot) {
  if (!snapshot || snapshot.kind !== ASYNC_SNAPSHOT_KIND || !Array.isArray(snapshot.runs)) return [];
  const runs = snapshot.runs.filter((run) => run && typeof run === "object");
  if (!runs.length) return ["并行任务 · 当前无后台任务"];

  const counts = new Map();
  for (const run of runs) counts.set(run.state, (counts.get(run.state) || 0) + 1);
  const headline = [...counts]
    .filter(([state]) => STATE_LABELS[state])
    .map(([state, count]) => `${count} 项${STATE_LABELS[state]}`)
    .join(" · ");
  const lines = [`并行任务 · ${headline || `${runs.length} 项`}`];
  const queue = runs.map((node) => ({ node, depth: 0 }));
  let shown = 0;
  while (queue.length && shown < 8) {
    const { node, depth } = queue.shift();
    if (typeof node.label === "string" || STATE_LABELS[node.state]) {
      const label = typeof node.label === "string" && node.label.trim() ? node.label : KIND_LABELS[node.kind] || "后台任务";
      const kind = depth === 0 && KIND_LABELS[node.kind] ? ` · ${KIND_LABELS[node.kind]}` : "";
      const state = STATE_LABELS[node.state] ? ` · ${STATE_LABELS[node.state]}` : "";
      const activity = typeof node.activity?.currentTool === "string" ? ` · ${node.activity.currentTool}` : "";
      lines.push(`${"  ".repeat(depth)}${label}${kind}${state}${activity}`);
      shown += 1;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) if (child && typeof child === "object") queue.push({ node: child, depth: depth + 1 });
    }
  }
  if (queue.length) lines.push(`还有 ${queue.length} 项后台任务…`);
  return lines;
}

/** Turn pi-subagents' machine-readable widget into compact text while preserving ordinary extension output. */
export function formatExtensionContent(value) {
  const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\r?\n/) : [];
  return source.flatMap((line) => {
    if (typeof line !== "string") return [];
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(ASYNC_SNAPSHOT_PREFIX)) return [line];
    try {
      return summarizeAsyncSnapshot(JSON.parse(trimmed.slice(ASYNC_SNAPSHOT_PREFIX.length)));
    } catch {
      return [];
    }
  });
}

function flattenSubagentRuns(runs, depth = 0, out = []) {
  for (const node of runs || []) {
    if (!node || typeof node !== "object") continue;
    const label =
      typeof node.label === "string" && node.label.trim()
        ? node.label.trim()
        : KIND_LABELS[node.kind] || "子代理任务";
    out.push({
      id: node.id || `${depth}-${out.length}-${label}`,
      label,
      kind: node.kind || "subagent",
      kindLabel: KIND_LABELS[node.kind] || "子代理",
      state: node.state || "running",
      stateLabel: STATE_LABELS[node.state] || node.state || "",
      tool: typeof node.activity?.currentTool === "string" ? node.activity.currentTool : "",
      depth,
    });
    if (Array.isArray(node.children) && node.children.length) {
      flattenSubagentRuns(node.children, depth + 1, out);
    }
  }
  return out;
}

/**
 * Splits extension widgets into structured subagent runs (for dedicated collapsible tray UI)
 * and ordinary plain-text widgets.
 */
export function parseSubagentWidgets(widgets = {}) {
  const subagentRuns = [];
  const plainWidgets = [];
  for (const [key, value] of Object.entries(widgets || {})) {
    const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\r?\n/) : [];
    const plainLines = [];
    for (const line of source) {
      if (typeof line !== "string") continue;
      const trimmed = line.trimStart();
      if (trimmed.startsWith(ASYNC_SNAPSHOT_PREFIX)) {
        try {
          const parsed = JSON.parse(trimmed.slice(ASYNC_SNAPSHOT_PREFIX.length));
          if (parsed?.kind === ASYNC_SNAPSHOT_KIND && Array.isArray(parsed.runs)) {
            flattenSubagentRuns(parsed.runs, 0, subagentRuns);
            continue;
          }
        } catch {
          continue;
        }
      }
      if (line.trim()) plainLines.push(line);
    }
    if (plainLines.length) plainWidgets.push({ key, lines: plainLines });
  }
  const counts = {};
  let nestedFailedCount = 0;
  for (const item of subagentRuns) {
    if (item.depth === 0) {
      counts[item.state] = (counts[item.state] || 0) + 1;
    } else if (item.state === "failed" || item.state === "stopped" || item.state === "rejected") {
      nestedFailedCount += 1;
    }
  }
  const activeCount = (counts.running || 0) + (counts.queued || 0);
  const doneCount = counts.complete || 0;
  const failedCount = (counts.failed || 0) + (counts.stopped || 0) + (counts.rejected || 0) + nestedFailedCount;
  return { subagentRuns, plainWidgets, activeCount, doneCount, failedCount };
}

export function classifyTool(name, lang = "zh") {
  const isEn = lang === "en";
  const server = name?.match(/^mcp__(.+?)__/);
  if (server) return { label: isEn ? `MCP · ${server[1]}` : `MCP 插件 · ${server[1]}`, kind: "mcp", server: server[1] };
  if (["read", "bash", "write", "edit", "grep", "find", "ls", "powershell"].includes(name)) {
    return { label: isEn ? "PI built-in" : "PI 内置工具", kind: "builtin" };
  }
  return { label: isEn ? "Extension" : "扩展工具", kind: "extension" };
}

function compactText(value, limit = 64) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Zed-style quiet single-line summary for a tool call. */
export function summarizeToolCall(name, args, lang = "zh") {
  const isEn = lang === "en";
  const toolName = String(name || (isEn ? "tool" : "工具"));
  const obj = args && typeof args === "object" ? args : {};
  const target = obj.path || obj.file_path || obj.filePath || obj.file || obj.directory || obj.dir;
  const command = obj.command || obj.cmd;
  const query = obj.pattern || obj.query || obj.regex || obj.search;

  if (toolName === "read") return target ? `${isEn ? "Read" : "读取"} ${compactText(target)}` : isEn ? "Read file" : "读取文件";
  if (toolName === "write") return target ? `${isEn ? "Write" : "写入"} ${compactText(target)}` : isEn ? "Write file" : "写入文件";
  if (toolName === "edit") return target ? `${isEn ? "Edit" : "编辑"} ${compactText(target)}` : isEn ? "Edit file" : "编辑文件";
  if (toolName === "ls") return target ? `${isEn ? "List" : "列出"} ${compactText(target)}` : isEn ? "List dir" : "列出目录";
  if (toolName === "find") return query || target ? `${isEn ? "Find" : "查找"} ${compactText(query || target)}` : isEn ? "Find files" : "查找文件";
  if (toolName === "grep") return query ? `${isEn ? "Search" : "搜索"} ${compactText(query)}${target ? ` · ${compactText(target, 32)}` : ""}` : isEn ? "Search code" : "搜索代码";
  if (toolName === "bash" || toolName === "powershell") return command ? `${isEn ? "Run" : "执行"} ${compactText(command)}` : `${isEn ? "Run" : "执行"} ${toolName}`;

  const mcp = toolName.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) {
    const hint = compactText(query || target || command || obj.url || "");
    return `${mcp[1]} · ${mcp[2]}${hint ? ` · ${hint}` : ""}`;
  }
  const fallback = compactText(target || command || query || obj.url || "");
  return fallback ? `${toolName} · ${fallback}` : toolName;
}

export function formatTokens(value, lang = "zh") {
  if (typeof value !== "number" || !Number.isFinite(value)) return lang === "en" ? "unknown" : "未知";
  if (value < 1000) return `${value}`;
  return `${(value / 1000).toFixed(value < 10000 ? 1 : 0)}k`;
}

export function formatWindowDuration(minutes, lang = "zh") {
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  if (lang === "en") {
    if (minutes >= 1440 && minutes % 1440 === 0) return `${minutes / 1440}d`;
    if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}h`;
    return `${minutes}m`;
  }
  if (minutes >= 1440 && minutes % 1440 === 0) return `${minutes / 1440}天`;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}小时`;
  return `${minutes}分钟`;
}

export function usageTone(percent) {
  if (!Number.isFinite(percent)) return "normal";
  if (percent >= 95) return "critical";
  if (percent >= 80) return "warn";
  return "normal";
}

/**
 * Formats the accessible tooltip for ContextUsage.
 * Preserves the baseline format when only contextPercent/tokens/window are present,
 * and appends cache/lastTurn/plan-limit details when provided by pi-bridge.ts.
 */
export function formatUsageTitle(usage, lang = "zh") {
  if (!Number.isFinite(usage?.contextPercent)) return "";
  const isEn = lang === "en";
  const percent = Math.max(0, Math.min(100, usage.contextPercent));
  const label = `${percent.toFixed(1).replace(/\.0$/, "")}%`;
  const parts = [
    isEn
      ? `Context ${label} · ${formatTokens(usage.contextTokens, lang)} / ${formatTokens(usage.contextWindow, lang)} tokens`
      : `上下文用量 ${label} · ${formatTokens(usage.contextTokens, lang)} / ${formatTokens(usage.contextWindow, lang)} tokens`,
  ];
  if (usage.lastTurn && typeof usage.lastTurn.input === "number") {
    const cache = usage.lastTurn.cacheRead
      ? isEn
        ? ` · cache ${formatTokens(usage.lastTurn.cacheRead, lang)}`
        : ` · 缓存命中 ${formatTokens(usage.lastTurn.cacheRead, lang)}`
      : "";
    parts.push(
      isEn
        ? `Last turn in ${formatTokens(usage.lastTurn.input, lang)} / out ${formatTokens(usage.lastTurn.output, lang)}${cache}`
        : `上轮 输入 ${formatTokens(usage.lastTurn.input, lang)} / 输出 ${formatTokens(usage.lastTurn.output, lang)}${cache}`,
    );
  }
  if (Array.isArray(usage.limits) && usage.limits.length) {
    const limitsText = usage.limits
      .map((item) =>
        isEn
          ? `${formatWindowDuration(item.windowMinutes, lang)} quota ${item.usedPercent}%`
          : `${formatWindowDuration(item.windowMinutes, lang)}配额 ${item.usedPercent}%`,
      )
      .join(isEn ? ", " : "，");
    parts.push(limitsText);
  }
  return parts.join(" | ");
}

/**
 * Formats a dropped local file/folder path for prompt insertion:
 * converts paths inside `cwd` into clean relative paths and quotes paths with spaces.
 */
export function formatDroppedPath(filePath, cwd = "") {
  const raw = String(filePath || "").trim();
  if (!raw) return "";
  let display = raw;
  const base = String(cwd || "").trim().replace(/[\\/]+$/, "");
  if (base) {
    const normRaw = raw.replaceAll("\\", "/");
    const normBase = base.replaceAll("\\", "/");
    if (normRaw.toLowerCase().startsWith(`${normBase.toLowerCase()}/`)) {
      display = normRaw.slice(normBase.length + 1);
    }
  }
  return /\s/.test(display) ? `"${display}"` : display;
}

const GREETING_RE = /^(你好|您好|哈喽|嗨|在吗|在不在|hello|hi|hey|nihao|test|测试|1|123)[！!？?。.,，\s]*$/i;

/**
 * Generates a concise, clean title for one-click session renaming from conversation messages.
 */
export function suggestSessionTitle(messages = [], fallback = "") {
  const extractText = (msg) => {
    if (!msg) return "";
    if (typeof msg.content === "string") return msg.content;
    if (Array.isArray(msg.content)) {
      return msg.content
        .filter((part) => part?.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join(" ");
    }
    return "";
  };

  const userTexts = (Array.isArray(messages) ? messages : [])
    .filter((m) => m?.role === "user")
    .map((m) => extractText(m).trim())
    .filter(Boolean);

  const chosen =
    userTexts.find((t) => !GREETING_RE.test(t)) ||
    userTexts[0] ||
    String(fallback || "").trim();

  if (!chosen) return "新对话";

  let title = chosen
    .split(/\r?\n/)
    .map((line) => line.replace(/^>\s*/, "").trim())
    .find(Boolean) || chosen;

  title = title
    .replace(/https?:\/\/\S+/gi, (url) => {
      try {
        return new URL(url).hostname.replace(/^www\./, "");
      } catch {
        return "";
      }
    })
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, (p) => p.split(/[\\/]/).filter(Boolean).pop() || "")
    .replace(/[`*_#\[\]]/g, " ")
    .replace(/^(请|麻烦|可以|能不能|帮我|帮忙|请帮我|我想|我要|能否|请问)\s*/g, "")
    .replace(/\s+/g, " ")
    .replace(/[。，、；：！？,.!?:;]+$/g, "")
    .trim();

  if (!title) title = chosen.replace(/\s+/g, " ").trim();
  if (title.length > 20) title = `${title.slice(0, 20).trim()}…`;
  return title || "新对话";
}

export const THINKING_LABELS = {
  off: "关闭",
  none: "关闭",
  minimal: "极简",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "最高",
};

const THINKING_LABELS_EN = {
  off: "Off",
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Max",
};

export function thinkingLabel(level, lang = "zh") {
  const table = lang === "en" ? THINKING_LABELS_EN : THINKING_LABELS;
  return table[level] || level || (lang === "en" ? "Default" : "默认");
}

export function formatShortWorkspace(cwd, segments = 2, lang = "zh") {
  const raw = String(cwd || "").trim();
  if (!raw) return lang === "en" ? "Local Pi session" : "PI 本地会话";
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= segments) return raw;
  return parts.slice(-segments).join(" / ");
}

export function commandSourceLabel(source, lang = "zh") {
  const key = String(source || "").toLowerCase();
  const isEn = lang === "en";
  if (key === "builtin" || key === "pi") return isEn ? "Built-in" : "内置";
  if (key === "extension") return isEn ? "Extension" : "扩展";
  if (key === "prompt") return isEn ? "Prompt" : "提示词";
  if (key === "skill") return isEn ? "Skill" : "技能";
  return source ? String(source) : isEn ? "Other" : "其他";
}

export const AUTO_ARCHIVE_DAYS = 7;

/**
 * Treats sessions with no activity for more than 7 days as archived automatically
 * unless the user pinned them or explicitly restored them (`archived === false`).
 */
export function isSessionEffectivelyArchived(session, now = Date.now()) {
  if (!session) return false;
  if (session.archived === true) return true;
  if (session.archived === false) return false;
  if (session.pinned) return false;
  if (session.busy || session.hasPendingInput || session.pendingResume) return false;
  const ts = session.modified ? new Date(session.modified).getTime() : NaN;
  if (!Number.isFinite(ts)) return false;
  return now - ts > AUTO_ARCHIVE_DAYS * 86400000;
}

export function groupSessionsByDate(sessions = [], now = new Date(), lang = "zh") {
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const todayStart = startOfDay(now);
  const yesterdayStart = todayStart - 86400000;
  const weekStart = todayStart - 6 * 86400000;

  const pinned = [];
  const today = [];
  const yesterday = [];
  const lastWeek = [];
  const earlier = [];

  for (const s of sessions) {
    if (s.pinned) {
      pinned.push(s);
      continue;
    }
    const ts = s.modified ? new Date(s.modified).getTime() : NaN;
    if (!Number.isFinite(ts) || ts < weekStart) {
      earlier.push(s);
    } else if (ts >= todayStart) {
      today.push(s);
    } else if (ts >= yesterdayStart) {
      yesterday.push(s);
    } else {
      lastWeek.push(s);
    }
  }

  const isEn = lang === "en";
  return [
    { key: "pinned", label: isEn ? "Pinned" : "置顶", items: pinned },
    { key: "today", label: isEn ? "Today" : "今天", items: today },
    { key: "yesterday", label: isEn ? "Yesterday" : "昨天", items: yesterday },
    { key: "week", label: isEn ? "Last 7 days" : "近 7 天", items: lastWeek },
    { key: "earlier", label: isEn ? "Earlier" : "更早", items: earlier },
  ].filter((group) => group.items.length > 0);
}

export function formatDurationShort(ms) {
  const totalSec = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
  if (totalSec <= 0) return "";
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function countLines(text) {
  if (typeof text !== "string" || !text.length) return 0;
  return text.split(/\r?\n/).length;
}

export function computeDiffStats(toolName, args) {
  const name = String(nameOrEmpty(toolName)).toLowerCase();
  const obj = args && typeof args === "object" ? args : null;
  if (!obj) return null;

  if (name === "write" || name === "write_file") {
    if (typeof obj.content !== "string") return null;
    return { added: countLines(obj.content), removed: 0 };
  }

  if (name === "edit" || name === "patch") {
    const edits = Array.isArray(obj.edits)
      ? obj.edits
      : obj.oldText !== undefined || obj.newText !== undefined || obj.Target !== undefined || obj.Replacement !== undefined
        ? [obj]
        : [];
    if (!edits.length) return null;
    let added = 0;
    let removed = 0;
    let found = false;
    for (const item of edits) {
      const oldStr = item?.oldText ?? item?.old_text ?? item?.Target;
      const newStr = item?.newText ?? item?.new_text ?? item?.Replacement;
      if (typeof oldStr === "string" || typeof newStr === "string") {
        found = true;
        removed += countLines(oldStr || "");
        added += countLines(newStr || "");
      }
    }
    return found ? { added, removed } : null;
  }

  return null;
}

function nameOrEmpty(value) {
  return value ? String(value) : "";
}

function fileBaseName(filePath) {
  const parts = String(filePath || "").split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(filePath || "");
}

function fileExtBadge(filePath) {
  const base = fileBaseName(filePath).toLowerCase();
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "";
  const ext = base.slice(dot + 1);
  if (ext === "js" || ext === "mjs" || ext === "cjs") return "JS";
  if (ext === "jsx") return "JSX";
  if (ext === "ts" || ext === "mts" || ext === "cts") return "TS";
  if (ext === "tsx") return "TSX";
  if (ext === "css" || ext === "scss") return "{}";
  if (ext === "json" || ext === "jsonl") return "{}";
  if (ext === "md" || ext === "mdx") return "MD";
  if (ext === "py") return "PY";
  if (ext === "html") return "<>";
  if (ext === "sh" || ext === "ps1" || ext === "cmd") return ">_";
  return ext.slice(0, 3).toUpperCase();
}

export function describeActivityRow(name, args, lang = "zh") {
  const isEn = lang === "en";
  const toolName = String(name || "tool");
  const lower = toolName.toLowerCase();
  const obj = args && typeof args === "object" ? args : {};
  const targetPath = obj.path || obj.file_path || obj.filePath || obj.file || obj.directory || obj.dir || "";
  const command = obj.command || obj.cmd || "";
  const query = obj.pattern || obj.query || obj.regex || obj.search || "";
  const diff = computeDiffStats(lower, obj);

  let lineHint = "";
  if (Number.isFinite(Number(obj.offset)) && Number(obj.offset) > 0) {
    const start = Math.floor(Number(obj.offset));
    const end = Number.isFinite(Number(obj.limit)) && Number(obj.limit) > 0 ? start + Math.floor(Number(obj.limit)) - 1 : "";
    lineHint = end ? `#L${start}-${end}` : `#L${start}`;
  } else if (Number.isFinite(Number(obj.StartLine)) && Number(obj.StartLine) > 0) {
    const start = Math.floor(Number(obj.StartLine));
    const end = Number.isFinite(Number(obj.EndLine)) && Number(obj.EndLine) > 0 ? Math.floor(Number(obj.EndLine)) : "";
    lineHint = end ? `#L${start}-${end}` : `#L${start}`;
  }

  if (lower === "read" || lower === "read_file") {
    return { verb: isEn ? "Read" : "读取", target: fileBaseName(targetPath) || (isEn ? "file" : "文件"), fullPath: targetPath, lineHint, extBadge: fileExtBadge(targetPath), diff: null };
  }
  if (lower === "write" || lower === "write_file") {
    return { verb: isEn ? "Created" : "创建", target: fileBaseName(targetPath) || (isEn ? "file" : "文件"), fullPath: targetPath, lineHint: "", extBadge: fileExtBadge(targetPath), diff };
  }
  if (lower === "edit" || lower === "patch") {
    return { verb: isEn ? "Edited" : "编辑", target: fileBaseName(targetPath) || (isEn ? "file" : "文件"), fullPath: targetPath, lineHint: "", extBadge: fileExtBadge(targetPath), diff };
  }
  if (lower === "ls" || lower === "list_dir") {
    return { verb: isEn ? "Listed" : "浏览", target: fileBaseName(targetPath) || targetPath || (isEn ? "dir" : "目录"), fullPath: targetPath, lineHint: "", extBadge: "", diff: null };
  }
  if (lower === "grep" || lower === "find" || lower === "grep_search" || lower === "search") {
    const t = query ? compactText(query, 44) : fileBaseName(targetPath) || (isEn ? "content" : "内容");
    return { verb: isEn ? "Searched" : "搜索", target: t, fullPath: targetPath, lineHint: "", extBadge: "", diff: null };
  }
  if (lower === "bash" || lower === "powershell" || lower === "shell" || lower === "exec") {
    const cleaned = String(command || "")
      .replace(/^(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-(?:NoProfile|NonInteractive|ExecutionPolicy\s+\S+)\s+)*-(?:Command|c)\s+/i, "PowerShell · ")
      .replace(/^(?:cmd(?:\.exe)?)\s+\/c\s+/i, "cmd · ");
    return { verb: isEn ? "Ran" : "执行", target: compactText(cleaned, 52) || toolName, fullPath: command, lineHint: "", extBadge: ">_", diff: null };
  }

  const mcp = toolName.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) {
    const hint = compactText(query || fileBaseName(targetPath) || command || obj.url || "", 40);
    return { verb: mcp[1], target: hint ? `${mcp[2]} · ${hint}` : mcp[2], fullPath: targetPath || command, lineHint: "", extBadge: "", diff: null };
  }
  const fallback = compactText(fileBaseName(targetPath) || command || query || obj.url || "", 48);
  return { verb: isEn ? "Called" : "调用", target: fallback ? `${toolName} · ${fallback}` : toolName, fullPath: targetPath || command, lineHint: "", extBadge: "", diff: null };
}

const VALID_STEP_STATUSES = new Set(["pending", "in_progress", "done", "skipped", "failed"]);

/**
 * Extracts the latest `plan_steps` checklist from a turn's steps and removes
 * `plan_steps` calls from the flat activity list so they don't duplicate.
 */
export function extractPlanSteps(steps = [], { settled = false, hasText = false, failed = false } = {}) {
  let planSteps = [];
  const activitySteps = [];

  for (const step of steps || []) {
    if (step?.kind === "tool" && String(step.name || "").toLowerCase() === "plan_steps") {
      const rawSteps = step.args?.steps;
      if (Array.isArray(rawSteps) && rawSteps.length > 0) {
        const normalized = rawSteps
          .map((item) => ({
            title: String(item?.title ?? "").trim(),
            status: VALID_STEP_STATUSES.has(String(item?.status)) ? String(item.status) : "pending",
          }))
          .filter((item) => item.title);
        if (normalized.length > 0) planSteps = normalized;
      }
      continue;
    }
    activitySteps.push(step);
  }

  if (settled && planSteps.length > 0) {
    planSteps = planSteps.map((item) => {
      if (item.status === "in_progress") {
        return { ...item, status: hasText && !failed ? "done" : "failed" };
      }
      return item;
    });
  }

  return { planSteps, activitySteps };
}
