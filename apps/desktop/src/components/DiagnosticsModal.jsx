import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n-context.jsx';

export function DiagnosticsModal({ open, summary = '', onClose, onCopied, onOpenLogsDir }) {
  const { tr } = useI18n();
  const [copied, setCopied] = useState(false);
  const closeRef = useRef(null);
  const returnFocusRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    returnFocusRef.current = document.activeElement;
    setCopied(false);
    closeRef.current?.focus();
    return () => {
      const target = returnFocusRef.current;
      if (target instanceof HTMLElement && target.isConnected) target.focus();
    };
  }, [open]);

  if (!open) return null;

  function handleCopy() {
    void navigator.clipboard
      ?.writeText(summary)
      .then(() => {
        setCopied(true);
        onCopied?.();
      })
      .catch(() => {});
  }

  return (
    <div
      className="overlay setup-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <section
        className="dialog setup-dialog diag-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={tr('diag.title')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose?.();
          }
        }}
      >
        <div className="setup-head">
          <div>
            <h2>{tr('diag.title')}</h2>
            <p className="setup-subtitle">{tr('diag.notice')}</p>
          </div>
          <button ref={closeRef} type="button" className="setup-close-btn" aria-label={tr('common.close')} onClick={onClose}>
            ×
          </button>
        </div>
        <pre className="setup-logs diag-preview">{summary}</pre>
        <div className="setup-actions">
          {onOpenLogsDir && (
            <button type="button" onClick={onOpenLogsDir}>
              {tr('settings.openLogs')}
            </button>
          )}
          <button type="button" className="primary" onClick={handleCopy}>
            {copied ? tr('common.copied') : tr('diag.copyConfirm')}
          </button>
          <button type="button" onClick={onClose}>
            {tr('common.close')}
          </button>
        </div>
      </section>
    </div>
  );
}
