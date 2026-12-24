import React, { memo, useState } from 'react';
import { useI18n } from '../i18n-context.jsx';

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
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);

  if (!subagentRuns.length && !plainWidgets.length) return null;

  const summaryParts = [];
  if (activeCount > 0) summaryParts.push(tr('subagent.running', { count: activeCount }));
  if (doneCount > 0) summaryParts.push(tr('subagent.done', { count: doneCount }));
  if (failedCount > 0) summaryParts.push(tr('subagent.failed', { count: failedCount }));
  const summaryText = summaryParts.length ? summaryParts.join(' · ') : tr('subagent.tasks', { count: subagentRuns.length });

  return (
    <div className="subagent-tray-wrap">
      {subagentRuns.length > 0 && (
        <div className={`subagent-tray ${open ? 'open' : ''}`} role="region" aria-label={tr('subagent.region')}>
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
            <span className="subagent-tray-title">{tr('subagent.title')}</span>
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
          <summary>{tr('subagent.plainWidgets', { count: plainWidgets.length })}</summary>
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
