import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  commandSourceLabel,
  formatDroppedPath,
  formatTokens,
  formatUsageTitle,
  formatWindowDuration,
  thinkingLabel,
  usageTone,
} from '../process-display.mjs';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type?.startsWith('image/')) {
      reject(new Error('仅支持图片格式'));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error('单张图片不能超过 10MB'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      if (comma < 0) {
        reject(new Error('无法读取图片内容'));
        return;
      }
      resolve({
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || '剪贴板图片.png',
        mimeType: file.type || 'image/png',
        data: result.slice(comma + 1),
        previewUrl: result,
      });
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function ContextUsage({ usage, canCompact, onCompact }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!Number.isFinite(usage?.contextPercent)) return null;
  const percent = Math.max(0, Math.min(100, usage.contextPercent));
  const label = `${percent.toFixed(1).replace(/\.0$/, '')}%`;
  const tone = usageTone(percent);
  const title = formatUsageTitle(usage);

  return (
    <span className="usage-anchor" ref={wrapRef}>
      <span
        className={`context-usage tone-${tone}`}
        role="meter"
        tabIndex={0}
        aria-label="上下文用量"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-expanded={open}
        title={title}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((value) => !value);
          }
        }}
      >
        {label}
      </span>
      {open && (
        <div className="usage-popover" role="dialog" aria-label="上下文与配额详情">
          <div className="usage-popover-head">
            <strong>上下文与配额</strong>
            <span className={`tone-${tone}`}>{label}</span>
          </div>
          <div className="usage-detail-row">
            <span>当前上下文</span>
            <b>
              {formatTokens(usage.contextTokens)} / {formatTokens(usage.contextWindow)}
            </b>
          </div>
          {usage.lastTurn && typeof usage.lastTurn.input === 'number' && (
            <>
              <div className="usage-detail-row">
                <span>上轮消耗</span>
                <b>
                  入 {formatTokens(usage.lastTurn.input)} · 出 {formatTokens(usage.lastTurn.output)}
                </b>
              </div>
              {usage.lastTurn.cacheRead > 0 && (
                <div className="usage-detail-row">
                  <span>缓存命中</span>
                  <b>{formatTokens(usage.lastTurn.cacheRead)}</b>
                </div>
              )}
            </>
          )}
          {Array.isArray(usage.limits) && usage.limits.length > 0 && (
            <div className="usage-limits">
              {usage.limits.map((item) => {
                const limitTone = usageTone(item.usedPercent);
                return (
                  <div className="usage-limit-item" key={item.windowMinutes}>
                    <div className="usage-detail-row">
                      <span>{formatWindowDuration(item.windowMinutes)}配额</span>
                      <b className={`tone-${limitTone}`}>{item.usedPercent}%</b>
                    </div>
                    <div className="usage-limit-bar">
                      <span className={`tone-${limitTone}`} style={{ width: `${Math.min(100, Math.max(0, item.usedPercent))}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <button
            type="button"
            className="usage-compact-btn"
            disabled={!canCompact}
            onClick={() => {
              setOpen(false);
              onCompact();
            }}
          >
            压缩上下文 (Compact)
          </button>
        </div>
      )}
    </span>
  );
}

function ComposerPicker({ label, title, currentLabel, options, activeKey, disabled, className = '', onPick }) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const wrapRef = useRef();

  useEffect(() => {
    if (!open) return undefined;
    const currentIdx = Math.max(
      0,
      options.findIndex((o) => o.key === activeKey),
    );
    setHighlight(currentIdx);
    const onDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setHighlight((i) => (i + 1) % Math.max(1, options.length));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setHighlight((i) => (i - 1 + Math.max(1, options.length)) % Math.max(1, options.length));
      } else if (event.key === 'Enter' && options[highlight]) {
        event.preventDefault();
        onPick(options[highlight]);
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [activeKey, highlight, onPick, open, options]);

  return (
    <div className={`composer-picker ${className}`} ref={wrapRef}>
      <button
        type="button"
        className={`composer-picker-trigger ${open ? 'open' : ''}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="composer-picker-text">{currentLabel}</span>
        <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4.5 6.5 8 10l3.5-3.5" />
        </svg>
      </button>
      {open && (
        <div className="composer-popover" role="listbox" aria-label={label}>
          {options.map((opt, index) => {
            const isActive = opt.key === activeKey;
            return (
              <button
                key={opt.key}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`composer-popover-item ${isActive ? 'active' : ''} ${index === highlight ? 'highlighted' : ''}`}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => {
                  onPick(opt);
                  setOpen(false);
                }}
              >
                <span className="composer-popover-main">
                  <span>{opt.label}</span>
                  {opt.sub && <small>{opt.sub}</small>}
                </span>
                {isActive && <span className="composer-popover-check" aria-hidden="true">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CompactingBar({ compacting }) {
  const [now, setNow] = useState(() => Date.now());
  const active = Boolean(compacting?.active);
  const startedAt = compacting?.startedAt || 0;

  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  if (!active) return null;
  const elapsedSec = Math.max(0, Math.floor((now - startedAt) / 1000));
  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className="compacting-bar" role="status" aria-live="polite" data-status="compacting">
      <span className="compacting-dot" aria-hidden="true" />
      <span>正在压缩上下文以释放空间…</span>
      <span className="compacting-timer">
        {mins}:{secs}
      </span>
    </div>
  );
}

export function Composer({
  composerRef,
  draft,
  onChangeDraft,
  attachments = [],
  onAddAttachments,
  onRemoveAttachment,
  onNotify,
  commands = [],
  models = [],
  levels = [],
  cwd = '',
  usage,
  current,
  busy,
  working,
  compacting,
  retryAt,
  status,
  onSelectModel,
  onSelectThinkingLevel,
  onSend,
  onAbort,
  onCompact,
}) {
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef();

  const slashMatch = useMemo(() => {
    if (slashDismissed) return null;
    if (!draft.startsWith('/') || draft.includes('\n') || draft.includes(' ')) return null;
    const query = draft.slice(1).toLowerCase();
    const filtered = commands.filter(
      (cmd) => !query || cmd.name.toLowerCase().includes(query) || (cmd.description || '').toLowerCase().includes(query),
    );
    if (!filtered.length) return null;
    const groupOrder = ['内置', '扩展', '提示词', '技能', '其他'];
    const byGroup = new Map();
    for (const cmd of filtered) {
      const label = commandSourceLabel(cmd.source);
      const list = byGroup.get(label) || [];
      list.push(cmd);
      byGroup.set(label, list);
    }
    const groups = [...byGroup.entries()]
      .sort(([a], [b]) => {
        const ia = groupOrder.indexOf(a);
        const ib = groupOrder.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      })
      .map(([label, items]) => ({ label, items }));
    const flat = groups.flatMap((g) => g.items);
    return { groups, flat, total: flat.length };
  }, [commands, draft, slashDismissed]);

  const modelOptions = useMemo(
    () =>
      (models || []).map((m) => ({
        key: `${m.provider}/${m.id}`,
        label: m.name || m.id,
        sub: m.provider,
        provider: m.provider,
        modelId: m.id,
      })),
    [models],
  );

  const thinkingOptions = useMemo(
    () =>
      (levels || []).map((level) => ({
        key: level,
        label: `思考 · ${thinkingLabel(level)}`,
        sub: level,
        level,
      })),
    [levels],
  );

  useEffect(() => {
    setSlashIndex(0);
    setSlashDismissed(false);
  }, [draft]);

  function pickSlashCommand(command) {
    onChangeDraft(`/${command.name} `);
    composerRef.current?.focus();
  }

  function triggerSlashMenu() {
    if (!draft.startsWith('/')) {
      onChangeDraft('/');
    } else {
      setSlashDismissed(false);
    }
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  async function ingestImageFiles(files) {
    if (!onAddAttachments || !files?.length) return;
    const room = Math.max(0, MAX_ATTACHMENTS - attachments.length);
    if (room === 0) {
      onNotify?.(`单条消息最多附加 ${MAX_ATTACHMENTS} 张图片`, 'error');
      return;
    }
    const accepted = [];
    for (const file of [...files].slice(0, room)) {
      try {
        accepted.push(await readImageFile(file));
      } catch (err) {
        onNotify?.(err.message || '图片读取失败', 'error');
      }
    }
    if (accepted.length) onAddAttachments(accepted);
  }

  function handlePaste(e) {
    const items = [...(e.clipboardData?.items || [])];
    const imageFiles = items
      .filter((item) => item.kind === 'file' && item.type?.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!imageFiles.length) return;
    e.preventDefault();
    void ingestImageFiles(imageFiles);
  }

  function handleKeyDown(e) {
    if (slashMatch && !e.nativeEvent.isComposing) {
      const items = slashMatch.flat;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((index) => (index + 1) % items.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex((index) => (index - 1 + items.length) % items.length);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        const chosen = items[slashIndex];
        if (chosen && draft !== `/${chosen.name}`) {
          e.preventDefault();
          pickSlashCommand(chosen);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSend(e.ctrlKey);
    }
  }

  function handleDragEnter(e) {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }

  function handleDragLeave(e) {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function handleDragOver(e) {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleDrop(e) {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = [...e.dataTransfer.files];
    const imageFiles = files.filter((file) => file.type?.startsWith('image/'));
    if (imageFiles.length && imageFiles.length === files.length && onAddAttachments) {
      void ingestImageFiles(imageFiles);
      return;
    }
    const paths = files
      .map((file) => window.harbor?.getPathForFile?.(file) || file.path || '')
      .map((p) => formatDroppedPath(p, cwd))
      .filter(Boolean);
    if (!paths.length) return;
    const snippet = paths.join(' ');
    const el = composerRef.current;
    const start = typeof el?.selectionStart === 'number' ? el.selectionStart : draft.length;
    const end = typeof el?.selectionEnd === 'number' ? el.selectionEnd : draft.length;
    const prefix = draft.slice(0, start);
    const suffix = draft.slice(end);
    const padBefore = prefix && !/[\s\n]$/.test(prefix) ? ' ' : '';
    const padAfter = suffix && !/^[\s\n]/.test(suffix) ? ' ' : ' ';
    const next = `${prefix}${padBefore}${snippet}${padAfter}${suffix}`;
    onChangeDraft(next);
    requestAnimationFrame(() => {
      const pos = prefix.length + padBefore.length + snippet.length + padAfter.length;
      composerRef.current?.focus();
      composerRef.current?.setSelectionRange?.(pos, pos);
    });
  }

  const activeModelKey = current?.model ? `${current.model.provider}/${current.model.id}` : '';
  const activeModelLabel = current?.model?.name || current?.model?.id || '选择模型';
  const activeThinkKey = current?.thinkingLevel || 'off';
  const activeThinkLabel = `思考 · ${thinkingLabel(activeThinkKey)}`;
  const canSend = Boolean(draft.trim() || attachments.length > 0);

  return (
    <div className="composer-area">
      <CompactingBar compacting={compacting} />
      {slashMatch && (
        <div className="slash-menu" role="listbox" aria-label="斜杠命令补全">
          <div className="slash-menu-list">
            {(() => {
              let runningIndex = 0;
              return slashMatch.groups.map((group) => (
                <div key={group.label} className="slash-group">
                  {slashMatch.groups.length > 1 && (
                    <div className="slash-group-label" role="presentation">
                      <span>{group.label}</span>
                      <span>{group.items.length}</span>
                    </div>
                  )}
                  {group.items.map((command) => {
                    const index = runningIndex++;
                    return (
                      <button
                        key={`${command.source || 'pi'}:${command.name}`}
                        type="button"
                        role="option"
                        aria-selected={index === slashIndex}
                        className={index === slashIndex ? 'selected' : ''}
                        onMouseEnter={() => setSlashIndex(index)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pickSlashCommand(command);
                        }}
                      >
                        <b>/{command.name}</b>
                        <span>{command.description || command.source || 'PI 命令'}</span>
                      </button>
                    );
                  })}
                </div>
              ));
            })()}
          </div>
          <div className="slash-menu-footer" role="presentation">
            <span>共 {slashMatch.total} 条命令{slashMatch.total > 6 ? ' · 可滚动' : ''}</span>
            <span>↑↓ 选择 · Tab 补全</span>
          </div>
        </div>
      )}
      <form
        className={dragging ? 'dragging' : ''}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onSubmit={(e) => {
          e.preventDefault();
          onSend(false);
        }}
      >
        {attachments.length > 0 && (
          <div className="attachment-strip" aria-label="已附加图片">
            {attachments.map((img) => (
              <div key={img.id} className="attachment-thumb">
                <img src={img.previewUrl} alt={img.name} />
                <button
                  type="button"
                  className="attachment-remove"
                  aria-label={`移除图片 ${img.name}`}
                  title="移除图片"
                  onClick={() => onRemoveAttachment?.(img.id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={composerRef}
          aria-label="消息"
          value={draft}
          onChange={(e) => onChangeDraft(e.target.value)}
          onPaste={handlePaste}
          placeholder={dragging ? '松开即可插入图片或文件路径…' : '发消息给 PI… 支持 Ctrl+V 粘贴截图、输入 / 触发命令或拖入文件'}
          onKeyDown={handleKeyDown}
          rows={2}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const picked = [...(e.target.files || [])];
            e.target.value = '';
            void ingestImageFiles(picked);
          }}
        />
        {busy && !current?.pendingMessageCount && (
          <div className="composer-busy-hint-bar">Enter 排队 · Ctrl+Enter 插话 · Esc 停止</div>
        )}
        <div className="composer-actions">
          <div className="composer-controls">
            {onAddAttachments && (
              <button
                type="button"
                className="composer-slash-btn composer-attach-btn"
                aria-label="添加图片附件"
                title="添加图片或按 Ctrl+V 直接粘贴截图"
                disabled={busy || working}
                onClick={() => fileInputRef.current?.click()}
              >
                ＋
              </button>
            )}
            {commands.length > 0 && (
              <button
                type="button"
                className="composer-slash-btn"
                aria-label="快捷命令"
                title="插入斜杠命令 /"
                onClick={triggerSlashMenu}
              >
                /
              </button>
            )}
            {modelOptions.length > 0 && onSelectModel ? (
              <ComposerPicker
                className="composer-model-picker"
                label="快捷切换模型"
                title="切换模型"
                currentLabel={activeModelLabel}
                options={modelOptions}
                activeKey={activeModelKey}
                disabled={busy || working}
                onPick={(opt) => onSelectModel(opt.provider, opt.modelId)}
              />
            ) : current?.model ? (
              <span className="composer-chip">{activeModelLabel}</span>
            ) : null}
            {thinkingOptions.length > 0 && onSelectThinkingLevel ? (
              <ComposerPicker
                className="composer-think-picker"
                label="快捷切换思考深度"
                title="切换思考深度"
                currentLabel={activeThinkLabel}
                options={thinkingOptions}
                activeKey={activeThinkKey}
                disabled={busy || working}
                onPick={(opt) => onSelectThinkingLevel(opt.level)}
              />
            ) : null}
            <ContextUsage
              usage={usage}
              canCompact={!busy && !working && !compacting?.active && status === 'connected'}
              onCompact={onCompact}
            />
          </div>
          {current?.pendingMessageCount ? <span className="queue">{`${current.pendingMessageCount} 条待处理`}</span> : null}
          {busy || retryAt > 0 ? (
            <button type="button" className="stop" onClick={onAbort}>
              停止
            </button>
          ) : null}
          {busy && (
            <button type="button" disabled={!canSend} onClick={() => onSend(true)}>
              调整方向
            </button>
          )}
          <button className="primary send-btn" disabled={!canSend || status !== 'connected'} type="submit" title="发送 · Enter">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 12.5V3.5M4 7.5 8 3.5l4 4" />
            </svg>
            <span>{busy ? '排队追加' : '发送'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
