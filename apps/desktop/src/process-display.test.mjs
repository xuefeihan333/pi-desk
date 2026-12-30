import assert from "node:assert/strict";
import test from "node:test";
import {
  commandSourceLabel,
  computeDiffStats,
  describeActivityRow,
  extractPlanSteps,
  formatDroppedPath,
  formatDurationShort,
  formatExtensionContent,
  formatShortWorkspace,
  formatUsageTitle,
  groupSessionsByDate,
  isSessionEffectivelyArchived,
  summarizeToolCall,
  thinkingLabel,
  usageTone,
} from "./process-display.mjs";
import { tokenizeCode } from "./code-highlight.mjs";
import { remarkGfmLite } from "./markdown-gfm.mjs";

test("formats Pi subagent snapshots while preserving ordinary extension output", () => {
  const snapshot = {
    kind: "pi-subagents.async-status-snapshot",
    version: 1,
    runs: [{ id: "run-1", kind: "workflow", label: "代码审查", state: "running", children: [{ id: "step-1", kind: "step", label: "检查客户端", state: "running", activity: { currentTool: "read" } }] }],
  };

  assert.deepEqual(formatExtensionContent([
    "插件正在搜索 · 3 项",
    "PI_SUBAGENT_ASYNC_JSON:" + JSON.stringify(snapshot),
  ]), [
    "插件正在搜索 · 3 项",
    "并行任务 · 1 项运行中",
    "代码审查 · 工作流 · 运行中",
    "  检查客户端 · 运行中 · read",
  ]);
});

test("drops malformed internal snapshots without hiding ordinary extension output", () => {
  assert.deepEqual(formatExtensionContent([
    "正常插件状态",
    "PI_SUBAGENT_ASYNC_JSON:{not-json",
  ]), ["正常插件状态"]);
});

test("summarizeToolCall renders concise Zed-style single-line summaries", () => {
  assert.equal(summarizeToolCall("read", { path: "src/main.jsx" }), "读取 src/main.jsx");
  assert.equal(summarizeToolCall("bash", { command: "pnpm desktop:test" }), "执行 pnpm desktop:test");
  assert.equal(summarizeToolCall("grep", { pattern: "writeState", path: "desktop" }), "搜索 writeState · desktop");
  assert.equal(summarizeToolCall("mcp__pi-web-access__search", { query: "Pi RPC" }), "pi-web-access · search · Pi RPC");
});

test("formatUsageTitle preserves baseline text and appends turn/limit details when present", () => {
  assert.equal(
    formatUsageTitle({ contextPercent: 12, contextTokens: 12000, contextWindow: 100000 }),
    "上下文用量 12% · 12k / 100k tokens",
  );
  const rich = formatUsageTitle({
    contextPercent: 84,
    contextTokens: 84000,
    contextWindow: 100000,
    lastTurn: { input: 4200, output: 1100, cacheRead: 3600 },
    limits: [{ windowMinutes: 300, usedPercent: 65 }],
  });
  assert.match(rich, /缓存命中 3\.6k/);
  assert.match(rich, /5小时配额 65%/);
  assert.equal(usageTone(79), "normal");
  assert.equal(usageTone(80), "warn");
  assert.equal(usageTone(95), "critical");
});

test("tokenizeCode highlights keywords, strings, comments, and numbers", () => {
  const tokens = tokenizeCode('const n = 42; // answer\nreturn "ok";', "js");
  assert.equal(tokens.some((t) => t.type === "keyword" && t.value === "const"), true);
  assert.equal(tokens.some((t) => t.type === "number" && t.value === "42"), true);
  assert.equal(tokens.some((t) => t.type === "comment" && t.value.includes("answer")), true);
  assert.equal(tokens.some((t) => t.type === "string" && t.value === '"ok"'), true);
});

test("remarkGfmLite converts pipe tables, strikethrough, and task items", () => {
  const tree = {
    type: "root",
    children: [
      {
        type: "paragraph",
        children: [{ type: "text", value: "| 名称 | 状态 |\n| :--- | ---: |\n| PI | ~~旧~~ 完成 |" }],
      },
      {
        type: "list",
        children: [
          { type: "listItem", children: [{ type: "paragraph", children: [{ type: "text", value: "[x] 完成表格" }] }] },
        ],
      },
    ],
  };
  remarkGfmLite()(tree);
  assert.equal(tree.children[0].data.hName, "table");
  assert.equal(tree.children[0].children[0].data.hName, "thead");
  assert.equal(tree.children[0].children[1].data.hName, "tbody");
  const checkbox = tree.children[1].children[0].children[0].children[0];
  assert.equal(checkbox.data.hName, "input");
  assert.equal(checkbox.data.hProperties.checked, true);
});

test("formatDroppedPath converts workspace-relative paths and quotes spaces", () => {
  assert.equal(formatDroppedPath("D:\\PI\\harbor-client\\desktop\\main.mjs", "D:\\PI\\harbor-client"), "desktop/main.mjs");
  assert.equal(formatDroppedPath("D:\\PI\\harbor-client\\my notes\\a.md", "D:\\PI\\harbor-client"), '"my notes/a.md"');
  assert.equal(formatDroppedPath("C:\\Users\\Me\\My File.txt", "D:\\PI\\harbor-client"), '"C:\\Users\\Me\\My File.txt"');
});

test("thinkingLabel, formatShortWorkspace, commandSourceLabel, and groupSessionsByDate work consistently", () => {
  assert.equal(thinkingLabel("medium"), "中");
  assert.equal(thinkingLabel("high"), "高");
  assert.equal(thinkingLabel("custom"), "custom");

  assert.equal(formatShortWorkspace("D:\\PI\\harbor-client"), "PI / harbor-client");
  assert.equal(formatShortWorkspace("C:\\only"), "C:\\only");

  assert.equal(commandSourceLabel("extension"), "扩展");
  assert.equal(commandSourceLabel("prompt"), "提示词");
  assert.equal(commandSourceLabel("skill"), "技能");
  assert.equal(commandSourceLabel("builtin"), "内置");

  const now = new Date(2026, 11, 24, 15, 0, 0);
  const groups = groupSessionsByDate(
    [
      { id: "p", pinned: true, modified: new Date(2026, 10, 1) },
      { id: "t", modified: new Date(2026, 11, 24, 9, 0, 0) },
      { id: "y", modified: new Date(2026, 11, 23, 20, 0, 0) },
      { id: "w", modified: new Date(2026, 11, 20, 12, 0, 0) },
      { id: "e", modified: new Date(2026, 11, 10, 12, 0, 0) },
    ],
    now,
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => i.id)]),
    [
      ["置顶", ["p"]],
      ["今天", ["t"]],
      ["昨天", ["y"]],
      ["近 7 天", ["w"]],
      ["更早", ["e"]],
    ],
  );
});

test("formatDurationShort, computeDiffStats, describeActivityRow, and extractPlanSteps power the step card and activity feed", () => {
  assert.equal(formatDurationShort(400), "");
  assert.equal(formatDurationShort(12000), "12s");
  assert.equal(formatDurationShort(273000), "4m 33s");
  assert.equal(formatDurationShort(120000), "2m");

  assert.deepEqual(computeDiffStats("write", { path: "a.js", content: "one\ntwo\nthree" }), { added: 3, removed: 0 });
  assert.deepEqual(
    computeDiffStats("edit", { edits: [{ oldText: "a\nb", newText: "x\ny\nz" }] }),
    { added: 3, removed: 2 },
  );
  assert.equal(computeDiffStats("read", { path: "a.js" }), null);

  const readDesc = describeActivityRow("read", { path: "D:/PI/style.css", offset: 10, limit: 20 });
  assert.equal(readDesc.verb, "读取");
  assert.equal(readDesc.target, "style.css");
  assert.equal(readDesc.lineHint, "#L10-29");
  assert.equal(readDesc.extBadge, "{}");

  const editDesc = describeActivityRow("edit", { path: "src/App.jsx", oldText: "a", newText: "a\nb" });
  assert.equal(editDesc.verb, "编辑");
  assert.equal(editDesc.extBadge, "JSX");
  assert.deepEqual(editDesc.diff, { added: 2, removed: 1 });

  const { planSteps, activitySteps } = extractPlanSteps([
    { kind: "tool", name: "plan_steps", args: { steps: [{ title: "Step A", status: "in_progress" }, { title: "Step B", status: "pending" }] } },
    { kind: "tool", name: "read", args: { path: "hello.txt" } },
    { kind: "tool", name: "plan_steps", args: { steps: [{ title: "Step A", status: "done" }, { title: "Step B", status: "in_progress" }] } },
  ]);
  assert.deepEqual(planSteps, [
    { title: "Step A", status: "done" },
    { title: "Step B", status: "in_progress" },
  ]);
  assert.equal(activitySteps.length, 1);
  assert.equal(activitySteps[0].name, "read");

  const settledOk = extractPlanSteps(
    [{ kind: "tool", name: "plan_steps", args: { steps: [{ title: "Step A", status: "in_progress" }, { title: "Step B", status: "pending" }] } }],
    { settled: true, hasText: true },
  );
  assert.deepEqual(settledOk.planSteps, [
    { title: "Step A", status: "done" },
    { title: "Step B", status: "pending" },
  ]);

  const settledFailed = extractPlanSteps(
    [{ kind: "tool", name: "plan_steps", args: { steps: [{ title: "Step A", status: "in_progress" }, { title: "Step B", status: "pending" }] } }],
    { settled: true, hasText: true, failed: true },
  );
  assert.deepEqual(settledFailed.planSteps, [
    { title: "Step A", status: "failed" },
    { title: "Step B", status: "pending" },
  ]);

  const settledInterrupted = extractPlanSteps(
    [{ kind: "tool", name: "plan_steps", args: { steps: [{ title: "Step A", status: "in_progress" }, { title: "Step B", status: "pending" }] } }],
    { settled: true, hasText: false },
  );
  assert.deepEqual(settledInterrupted.planSteps, [
    { title: "Step A", status: "failed" },
    { title: "Step B", status: "pending" },
  ]);
});

test("isSessionEffectivelyArchived auto-archives inactive sessions older than 7 days while preserving pinned and restored ones", () => {
  const now = new Date(2026, 11, 24, 16, 0, 0).getTime();
  const day = 86400000;
  assert.equal(isSessionEffectivelyArchived({ modified: now - 8 * day }, now), true);
  assert.equal(isSessionEffectivelyArchived({ modified: now - 6 * day }, now), false);
  assert.equal(isSessionEffectivelyArchived({ modified: now - 10 * day, pinned: true }, now), false);
  assert.equal(isSessionEffectivelyArchived({ modified: now - 10 * day, archived: false }, now), false);
  assert.equal(isSessionEffectivelyArchived({ modified: now - 1 * day, archived: true }, now), true);
  assert.equal(isSessionEffectivelyArchived({ modified: now - 10 * day, busy: true }, now), false);
});
