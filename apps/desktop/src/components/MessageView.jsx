import React, { memo, useEffect, useRef, useState } from 'react';
import { MarkdownContent } from './MarkdownContent.jsx';
import { useI18n } from '../i18n-context.jsx';
import {
  classifyTool,
  describeActivityRow,
  extractPlanSteps,
  formatDurationShort,
  summarizeToolCall,
} from '../process-display.mjs';

export const textOf = (message) =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content || [])
        .filter((part) => part?.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n');

export const imagesOf = (message) =>
  Array.isArray(message?.content)
    ? message.content.filter((part) => part?.type === 'image' && (part.data || part.url))
    : [];

function summarizeStepsHeadline(steps, { streaming = false, activeTools = null, hasText = false, hasThought = false, lang = 'zh', tr } = {}) {
  const thoughtCount = steps.filter((s) => s.kind === 'thought').length;
  const toolSteps = steps.filter((s) => s.kind === 'tool');
  const errorCount = toolSteps.filter((s) => s.isError).length;

  if (streaming) {
    const runningTool = activeTools
      ? Object.values(activeTools).find((item) => item.type !== 'tool_execution_end' && String(item.toolName || '').toLowerCase() !== 'plan_steps')
      : null;
    if (runningTool) {
      const desc = describeActivityRow(runningTool.toolName, runningTool.args, lang);
      return {
        headline: tr('msg.verbLive', { verb: desc.verb, target: desc.target }).trim(),
        toolCount: toolSteps.length,
        errorCount,
      };
    }
    if (!hasText && hasThought) {
      return { headline: tr('msg.thinkingNow'), toolCount: toolSteps.length, errorCount };
    }
    if (!hasText) {
      return { headline: tr('msg.generatingNow'), toolCount: toolSteps.length, errorCount };
    }
  }

  const buckets = { read: 0, edit: 0, search: 0, run: 0, other: 0 };
  for (const step of toolSteps) {
    const n = String(step.name || '').toLowerCase();
    if (n === 'read' || n === 'read_file' || n === 'ls' || n === 'list_dir') buckets.read += 1;
    else if (n === 'edit' || n === 'write' || n === 'write_file' || n === 'patch') buckets.edit += 1;
    else if (n === 'grep' || n === 'find' || n === 'grep_search' || n === 'search') buckets.search += 1;
    else if (n === 'bash' || n === 'powershell' || n === 'shell' || n === 'exec') buckets.run += 1;
    else buckets.other += 1;
  }

  const parts = [];
  if (thoughtCount > 0) parts.push(tr('msg.thoughtDone'));
  const toolPhrases = [];
  if (buckets.read) toolPhrases.push(tr('msg.actionRead', { count: buckets.read }));
  if (buckets.search) toolPhrases.push(tr('msg.actionSearch', { count: buckets.search }));
  if (buckets.edit) toolPhrases.push(tr('msg.actionEdit', { count: buckets.edit }));
  if (buckets.run) toolPhrases.push(tr('msg.actionRun', { count: buckets.run }));
  if (buckets.other) toolPhrases.push(tr('msg.actionOther', { count: buckets.other }));

  if (toolPhrases.length) parts.push(toolPhrases.join(lang === 'en' ? ', ' : '、'));
  else if (toolSteps.length) parts.push(tr('msg.actionOther', { count: toolSteps.length }));

  return {
    headline: parts.join(' · ') || tr('msg.process'),
    toolCount: toolSteps.length,
    errorCount,
  };
}

/**
 * Merges consecutive intermediate assistant tool-calling turns + toolResults into ONE
 * unified turn so users see a clean step card + quiet collapsible activity feed.
 */
export function groupTranscriptMessages(messages) {
  const entries = [];
  const toolStepById = new Map();

  for (const message of messages || []) {
    if (!message) continue;

    if (message.role === 'toolResult') {
      const targetStep = message.toolCallId ? toolStepById.get(message.toolCallId) : null;
      if (targetStep) {
        targetStep.resultText = textOf(message);
        targetStep.isError = Boolean(message.isError);
        targetStep.done = true;
        if (Number.isFinite(message.durationMs)) targetStep.durationMs = message.durationMs;
        continue;
      }
      const prev = entries[entries.length - 1];
      if (prev && prev.message.role === 'assistant') {
        prev.steps.push({
          kind: 'tool',
          id: message.toolCallId || `tr-${prev.steps.length}`,
          name: message.toolName || 'tool',
          args: undefined,
          resultText: textOf(message),
          isError: Boolean(message.isError),
          done: true,
          durationMs: Number.isFinite(message.durationMs) ? message.durationMs : 0,
        });
        continue;
      }
      entries.push({ message, steps: [], toolResults: [], totalDurationMs: Number(message.durationMs) || 0 });
      continue;
    }

    if (message.role === 'assistant') {
      const parts = Array.isArray(message.content) ? message.content : [];
      const thoughts = parts
        .filter((part) => part?.type === 'thinking' && part.thinking)
        .map((part) => String(part.thinking).trim())
        .filter(Boolean);
      const calls = parts.filter((part) => part?.type === 'toolCall');
      const text = textOf(message).trim();
      const msgDuration = Number.isFinite(message.durationMs) ? message.durationMs : 0;

      const currentSteps = [];
      for (const t of thoughts) {
        currentSteps.push({ kind: 'thought', id: `th-${entries.length}-${currentSteps.length}`, text: t });
      }
      for (const call of calls) {
        const step = {
          kind: 'tool',
          id: call.id || `tc-${entries.length}-${currentSteps.length}`,
          name: call.name,
          args: call.arguments,
          resultText: '',
          isError: false,
          done: false,
        };
        currentSteps.push(step);
        if (call.id) toolStepById.set(call.id, step);
      }

      const prev = entries[entries.length - 1];
      if (prev && prev.message.role === 'assistant' && prev.isIntermediate) {
        const prevText = textOf(prev.message).trim();
        if (prevText) {
          prev.steps.push({ kind: 'note', id: `note-${prev.steps.length}`, text: prevText });
        }
        prev.steps.push(...currentSteps);
        prev.message = message;
        prev.isIntermediate = calls.length > 0 || !text;
        prev.totalDurationMs = (prev.totalDurationMs || 0) + msgDuration;
        continue;
      }

      entries.push({
        message,
        steps: currentSteps,
        toolResults: [],
        isIntermediate: calls.length > 0 || !text,
        totalDurationMs: msgDuration,
      });
      continue;
    }

    entries.push({ message, steps: [], toolResults: [], isIntermediate: false, totalDurationMs: 0 });
  }

  return entries;
}

function StepStatusIcon({ status }) {
  if (status === 'done') {
    return (
      <span className="step-icon done" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="8" r="6" />
          <path d="m5.5 8.1 1.7 1.7 3.4-3.6" />
        </svg>
      </span>
    );
  }
  if (status === 'in_progress') {
    return (
      <span className="step-icon active" aria-hidden="true">
        <span className="step-dot-grid">
          <i />
          <i />
          <i />
          <i />
        </span>
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="step-icon failed" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="8" r="6" />
          <path d="M5.8 5.8 10.2 10.2M10.2 5.8 5.8 10.2" />
        </svg>
      </span>
    );
  }
  return (
    <span className={`step-icon ${status === 'skipped' ? 'skipped' : 'pending'}`} aria-hidden="true">
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4">
        <circle cx="8" cy="8" r="6" />
      </svg>
    </span>
  );
}

function StepChecklistCard({ steps }) {
  const { tr } = useI18n();
  if (!steps?.length) return null;
  return (
    <div className="step-checklist-card" role="list" aria-label={tr('msg.stepListLabel')}>
      {steps.map((step, index) => (
        <div key={`${index}-${step.title}`} className={`step-checklist-item status-${step.status}`} role="listitem">
          <StepStatusIcon status={step.status} />
          <span className="step-checklist-title">{step.title}</span>
        </div>
      ))}
    </div>
  );
}

function StepRow({ step, defaultOpen }) {
  const { lang, tr } = useI18n();
  const [open, setOpen] = useState(Boolean(defaultOpen));

  useEffect(() => {
    setOpen(Boolean(defaultOpen));
  }, [defaultOpen]);

  if (step.kind === 'thought') {
    const charCount = step.text.length;
    const preview = step.text.replace(/\s+/g, ' ').slice(0, 64);
    return (
      <details className="tool-row thought-row" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="activity-verb">{tr('msg.thought')}</span>
          <span className="activity-target thought-preview">
            {preview}
            {step.text.length > 64 ? '…' : ''}
          </span>
          <span className="tool-meta">{tr('msg.chars', { count: charCount })}</span>
        </summary>
        <div className="tool-detail">
          <pre>{step.text}</pre>
        </div>
      </details>
    );
  }

  if (step.kind === 'note') {
    const preview = step.text.replace(/\s+/g, ' ').slice(0, 64);
    return (
      <details className="tool-row note-row" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="activity-verb">{tr('msg.note')}</span>
          <span className="activity-target">
            {preview}
            {step.text.length > 64 ? '…' : ''}
          </span>
        </summary>
        <div className="tool-detail">
          <pre>{step.text}</pre>
        </div>
      </details>
    );
  }

  const desc = describeActivityRow(step.name, step.args, lang);
  const meta = classifyTool(step.name, lang);
  const tone = step.isError ? 'failed' : step.running ? 'running' : 'done';
  const badgeClass = desc.extBadge ? `ext-badge ext-${desc.extBadge.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}` : '';

  return (
    <details
      className={`tool-row activity-row ${tone}`}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary title={desc.fullPath || summarizeToolCall(step.name, step.args, lang)}>
        <span className="activity-verb">{desc.verb}</span>
        {desc.extBadge && <span className={badgeClass}>{desc.extBadge}</span>}
        <span className="activity-target">{desc.target}</span>
        {desc.lineHint && <span className="activity-lines">{desc.lineHint}</span>}
        {desc.diff && (
          <span className="activity-diff">
            <span className="diff-add">+{desc.diff.added}</span>
            <span className="diff-del">-{desc.diff.removed}</span>
          </span>
        )}
        {step.running && <span className="tool-status running">{tr('msg.running')}</span>}
        {step.isError && <span className="tool-status failed">{tr('msg.failed')}</span>}
      </summary>
      <div className="tool-detail">
        {step.args !== undefined && (
          <div className="tool-detail-block">
            <h4>
              {tr('msg.params')} · {step.name}
              <span className="detail-source">{meta.label}</span>
            </h4>
            <pre>{typeof step.args === 'string' ? step.args : JSON.stringify(step.args, null, 2)}</pre>
          </div>
        )}
        {step.resultText && (
          <div className={`tool-detail-block ${step.isError ? 'failed' : ''}`}>
            <h4>{step.isError ? tr('msg.execFailed') : tr('msg.execResult')}</h4>
            <pre>{step.resultText}</pre>
          </div>
        )}
      </div>
    </details>
  );
}

export const LiveToolsGroup = memo(function LiveToolsGroup({ tools, processOpen }) {
  const { lang, tr } = useI18n();
  const entries = Object.entries(tools || {});
  if (!entries.length) return null;

  const running = entries.find(([, tool]) => tool.type !== 'tool_execution_end');
  const failedCount = entries.filter(([, tool]) => tool.isError).length;
  const activeSummary = running ? summarizeToolCall(running[1].toolName, running[1].args, lang) : '';
  const headline = running ? `${activeSummary} · ${entries.length}` : tr('msg.actionOther', { count: entries.length });

  return (
    <details className="process-group live-process" open={processOpen}>
      <summary>
        <span className="process-headline">{headline}</span>
        {failedCount > 0 && <span className="process-error-badge">{tr('msg.failedCount', { count: failedCount })}</span>}
        <svg className="process-chevron" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 4.5 9.5 8 6 11.5" />
        </svg>
      </summary>
      <div className="tool-timeline">
        {entries.map(([id, tool]) => {
          const done = tool.type === 'tool_execution_end';
          const payload = tool.result || tool.partialResult;
          const resultText = payload ? (typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2)) : '';
          return (
            <StepRow
              key={id}
              step={{
                kind: 'tool',
                id,
                name: tool.toolName,
                args: tool.args,
                resultText,
                isError: Boolean(tool.isError),
                done,
                running: !done,
              }}
              defaultOpen={processOpen}
            />
          );
        })}
      </div>
    </details>
  );
});

export function convertToolsToSteps(tools = {}) {
  return Object.entries(tools || {}).map(([id, tool]) => {
    const done = tool.type === 'tool_execution_end';
    const payload = tool.result || tool.partialResult;
    let resultText = '';
    if (payload) {
      if (typeof payload === 'string') resultText = payload;
      else if (Array.isArray(payload?.content)) {
        resultText = payload.content
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n');
      } else {
        resultText = JSON.stringify(payload, null, 2);
      }
    }
    return {
      kind: 'tool',
      id,
      name: tool.toolName,
      args: tool.args,
      resultText,
      isError: Boolean(tool.isError),
      done,
      running: !done,
    };
  });
}

function mergeProcessSteps(baseSteps = [], liveSteps = []) {
  if (!liveSteps.length) return baseSteps;
  const merged = [...baseSteps];
  for (const live of liveSteps) {
    const idx = merged.findIndex((s) => s.kind === 'tool' && s.id && s.id === live.id);
    if (idx >= 0) {
      if (live.running || !merged[idx].done || !merged[idx].resultText) {
        merged[idx] = { ...merged[idx], ...live };
      }
    } else {
      merged.push(live);
    }
  }
  return merged;
}

function ElapsedTimer({ startedAt, active }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || !startedAt) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active, startedAt]);
  if (!active || !startedAt) return null;
  const label = formatDurationShort(now - startedAt);
  return label ? <span className="process-elapsed">{label}</span> : null;
}

export const Message = memo(function Message({
  message: m,
  steps = [],
  liveSteps = [],
  totalDurationMs = 0,
  streaming,
  turnStartedAt = 0,
  activeTools = null,
  processOpen = false,
  searchHitInProcess = false,
  messageIndex,
  searchMatch = false,
  highlighted = false,
  isLast = false,
  onQuote,
  onFork,
}) {
  const { lang, tr } = useI18n();
  const [copied, setCopied] = useState(false);
  const [groupOpen, setGroupOpen] = useState(processOpen);
  const [lightboxSrc, setLightboxSrc] = useState('');
  const processRef = useRef(null);

  useEffect(() => {
    setGroupOpen(processOpen);
  }, [processOpen]);

  useEffect(() => {
    if (searchHitInProcess) setGroupOpen(true);
  }, [searchHitInProcess]);

  useEffect(() => {
    if (!lightboxSrc) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setLightboxSrc('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxSrc]);

  const text = textOf(m);
  const images = imagesOf(m);
  const content = Array.isArray(m.content) ? m.content : [];
  const streamingThought = streaming
    ? content
        .filter((part) => part?.type === 'thinking' && part.thinking)
        .map((part) => part.thinking)
        .join('\n')
    : '';

  if (m.role === 'toolResult') {
    return (
      <details className="process-group process-result" open={processOpen}>
        <summary>
          <span className="process-headline">{m.toolName ? `${classifyTool(m.toolName, lang).label} · ${m.toolName}` : tr('msg.execResult')}</span>
          <span className="process-state">{m.isError ? tr('msg.execFailed') : tr('msg.execResult')}</span>
        </summary>
        <pre>{text}</pre>
      </details>
    );
  }
  if (m.role === 'compaction' || m.role === 'compactionSummary') {
    const summaryText = typeof m.summary === 'string' ? m.summary : text;
    return (
      <details className="compaction-divider" data-message-index={messageIndex}>
        <summary>
          <span className="compaction-pill">
            {tr('compaction.label')}
            {m.tokensBefore ? ` · ${tr('compaction.tokensBefore', { count: Math.round(m.tokensBefore / 1000) + 'k' })}` : ''}
          </span>
        </summary>
        {summaryText && (
          <div className="compaction-summary-body">
            <MarkdownContent text={summaryText} />
          </div>
        )}
      </details>
    );
  }
  if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'custom') return null;

  function handleCopy() {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  }

  function handleQuote() {
    if (!onQuote) return;
    const selected = window.getSelection?.()?.toString?.().trim() || '';
    const source = selected && text.includes(selected) ? selected : text;
    onQuote(source);
  }

  const isUser = m.role === 'user';
  const mergedSteps = !isUser ? mergeProcessSteps(steps, liveSteps) : [];
  const effectiveSteps =
    streaming && streamingThought
      ? [...mergedSteps, { kind: 'thought', id: 'stream-thought', text: streamingThought }]
      : mergedSteps;

  const { planSteps, activitySteps } = !isUser
    ? extractPlanSteps(effectiveSteps)
    : { planSteps: [], activitySteps: [] };

  const hasProcess = !isUser && activitySteps.length > 0;
  const { headline, errorCount } = hasProcess || (streaming && !isUser)
    ? summarizeStepsHeadline(activitySteps, {
        streaming,
        activeTools,
        hasText: Boolean(text),
        hasThought: Boolean(streamingThought),
        lang,
        tr,
      })
    : { headline: '', errorCount: 0 };

  const computedDurationMs =
    totalDurationMs ||
    (Number.isFinite(m.durationMs) ? m.durationMs : 0) +
      activitySteps.reduce((sum, s) => sum + (Number.isFinite(s.durationMs) ? s.durationMs : 0), 0);
  const settledDurationLabel = !streaming ? formatDurationShort(computedDurationMs) : '';

  return (
    <article
      className={
        'message ' +
        (isUser ? 'user' : 'assistant') +
        (searchMatch ? ' search-hit' : '') +
        (highlighted ? ' search-active' : '') +
        (isLast ? ' is-last' : '')
      }
      data-role={m.role}
      data-message-index={messageIndex}
    >
      <div className="message-body">
        {!isUser && planSteps.length > 0 && <StepChecklistCard steps={planSteps} />}

        {hasProcess ? (
          <details
            ref={processRef}
            className="process-group quiet-process"
            open={groupOpen}
            onToggle={(e) => setGroupOpen(e.currentTarget.open)}
          >
            <summary>
              <span className={`process-headline ${streaming ? 'is-live' : ''}`}>{headline}</span>
              {streaming ? (
                <ElapsedTimer startedAt={turnStartedAt} active />
              ) : (
                settledDurationLabel && <span className="process-elapsed">{settledDurationLabel}</span>
              )}
              {errorCount > 0 && (
                <button
                  type="button"
                  className="process-error-badge"
                  title={tr('msg.failedBadgeTitle')}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setGroupOpen(true);
                    requestAnimationFrame(() => {
                      const failedEl = processRef.current?.querySelector('.tool-row.failed');
                      if (failedEl) {
                        failedEl.open = true;
                        failedEl.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
                      }
                    });
                  }}
                >
                  {tr('msg.failedCount', { count: errorCount })}
                </button>
              )}
              <svg
                className="process-chevron"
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
            </summary>
            <div className="tool-timeline flat-timeline">
              {activitySteps.map((step) => (
                <StepRow key={step.id} step={step} defaultOpen={searchHitInProcess} />
              ))}
            </div>
          </details>
        ) : (
          streaming &&
          !isUser &&
          !text && (
            <div className="process-live-line" role="status">
              <span className="process-headline is-live">{headline || tr('msg.generatingNow')}</span>
              <ElapsedTimer startedAt={turnStartedAt} active />
            </div>
          )
        )}

        {images.length > 0 && (
          <div className="message-images">
            {images.map((img, idx) => {
              const src = img.url || `data:${img.mimeType || 'image/png'};base64,${img.data}`;
              return (
                <img
                  key={idx}
                  className="message-image"
                  src={src}
                  alt={`附件图片 ${idx + 1}`}
                  title="点击查看大图"
                  onClick={() => setLightboxSrc(src)}
                />
              );
            })}
          </div>
        )}

        {lightboxSrc && (
          <div className="image-lightbox" role="dialog" aria-label="图片预览" onClick={() => setLightboxSrc('')}>
            <button type="button" className="image-lightbox-close" aria-label="关闭图片预览" onClick={() => setLightboxSrc('')}>
              ×
            </button>
            <img src={lightboxSrc} alt="放大预览" onClick={(e) => e.stopPropagation()} />
          </div>
        )}

        {text && (
          <div className={streaming ? 'streaming-prose-wrap' : undefined}>
            <MarkdownContent text={text} streaming={Boolean(streaming)} />
            {streaming && <span className="stream-cursor" aria-hidden="true" />}
          </div>
        )}

        {m.errorMessage && <p className="message-error">{m.errorMessage}</p>}

        {text && !streaming && (
          <div className="message-actions">
            <button type="button" className={`copy ${copied ? 'copied' : ''}`} onClick={handleCopy}>
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {copied ? (
                  <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                ) : (
                  <>
                    <rect x="5.5" y="5.5" width="7" height="8" rx="1.5" />
                    <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v6A1.5 1.5 0 0 0 4 11.5h1.5" />
                  </>
                )}
              </svg>
              {copied ? tr('common.copied') : tr('common.copy')}
            </button>
            {onQuote && (
              <button type="button" className="copy" onClick={handleQuote}>
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6.5 6H4a1.5 1.5 0 0 0-1.5 1.5v2A1.5 1.5 0 0 0 4 11h1.5v1.5M12.5 6H10a1.5 1.5 0 0 0-1.5 1.5v2A1.5 1.5 0 0 0 10 11h1.5v1.5" />
                </svg>
                {tr('msg.quote')}
              </button>
            )}
            {onFork && isUser && m.id && (
              <button type="button" className="copy" onClick={() => onFork(m.id)} title={tr('msg.forkTitle')}>
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="4.5" cy="3.5" r="1.5" />
                  <circle cx="11.5" cy="3.5" r="1.5" />
                  <circle cx="8" cy="12.5" r="1.5" />
                  <path d="M4.5 5v1.5A2 2 0 0 0 6.5 8.5h3a2 2 0 0 0 2-2V5M8 8.5V11" />
                </svg>
                {tr('msg.fork')}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
});
