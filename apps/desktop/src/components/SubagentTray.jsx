import React, { memo, useState } from 'react';

function statusTone(state) {
  if (state === 'running' || state === 'queued') return 'running';
  if (state === 'complete') return 'done';
  if (state === 'failed' || state === 'stopped' || state === 'rejected') return 'failed';
  return 'muted';
}

/**
 * DeepSeek Harness–inspired collapsible subagent tray.
 * Collapsed by default to a single calm summary bar; expands into clean one-line rows per subagent.
 */
export const SubagentTray = memo(function SubagentTray({
  subagentRuns = [],
  plainWidgets = [],
  activeCount = 0,
  doneCount = 0,
  failedCount = 0,
}) {
  const [open, setOpen] = useState(false);

  if (!subagentRuns.length && !plainWidgets.length) return null;

  const summaryParts = [];
  if (activeCount > 0) summaryParts.push(`${activeCount} 运行中`);
  if (doneCount > 0) summaryParts.push(`${doneCount} 已完成`);
  if (failedCount > 0) summaryParts.push(`${failedCount} 异常`);
  const summaryText = summaryParts.length ? summaryParts.join(' · ') : `${subagentRuns.length} 项任务`;

  return (
    <div className="subagent-tray-wrap">
      {subagentRuns.length > 0 && (
        <div className={`subagent-tray ${open ? 'open' : ''}`} role="region" aria-label="子代理任务">
          <button
            type="button"
            className="subagent-tray-header"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <span
              className={`subagent-dot ${
                activeCount > 0 ? 'running' : failedCount > 0 ? 'failed' : 'done'
              }`}
              aria-hidden="true"
            />
            <span className="subagent-tray-title">子代理并行任务</span>
            <span className="subagent-tray-summary">{summaryText}</span>
            <svg
              className="subagent-chevron"
              viewBox="0 0 16 16"
              width="12"
              height="12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 4.5 9.5 8 6 11.5" />
            </svg>
          </button>
          {open && (
            <div className="subagent-list">
              {subagentRuns.map((run) => {
                const tone = statusTone(run.state);
                return (
                  <div
                    key={run.id}
                    className={`subagent-row tone-${tone}`}
                    style={run.depth > 0 ? { paddingLeft: `${12 + Math.min(run.depth, 3) * 16}px` } : undefined}
                  >
                    <span className={`subagent-dot ${tone}`} aria-hidden="true" />
                    <span className="subagent-row-label" title={run.label}>
                      {run.label}
                    </span>
                    <span className="subagent-kind">{run.kindLabel}</span>
                    {run.tool && <span className="subagent-tool">{run.tool}</span>}
                    {run.stateLabel && <span className={`subagent-state tone-${tone}`}>{run.stateLabel}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {plainWidgets.length > 0 && (
        <details className="plain-widget-tray">
          <summary>扩展状态 · {plainWidgets.length} 项</summary>
          {plainWidgets.map((item) => (
            <pre className="widget" key={item.key}>
              {item.lines.join('\n')}
            </pre>
          ))}
        </details>
      )}
    </div>
  );
});
