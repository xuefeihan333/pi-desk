import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n-context.jsx';

function statusText(status, tr) {
  if (status === 'ok') return tr('setup.statusOk');
  if (status === 'missing') return tr('setup.statusMissing');
  if (status === 'too-old') return tr('setup.statusTooOld');
  if (status === 'major-mismatch') return tr('setup.statusIncompatible');
  return tr('setup.statusUnknown');
}

function statusTone(status) {
  if (status === 'ok') return 'ok';
  if (status === 'too-old' || status === 'major-mismatch') return 'warn';
  return 'danger';
}

export function SetupModal({
  open,
  report,
  checking = false,
  installing = false,
  logs = [],
  resultMessage = '',
  resultTone = '',
  onClose,
  onRecheck,
  onInstall,
  onChooseAgentDir,
  onOpenExternal,
  onConnect,
}) {
  const { tr } = useI18n();
  const [copied, setCopied] = useState(false);
  const logRef = useRef(null);
  const copyTimerRef = useRef(0);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (!open) return null;

  const action = report?.recommendedAction || 'none';
  const isNodeAction = action === 'install-node' || action === 'upgrade-node';
  const isPiAction = action === 'install-pi' || action === 'upgrade-pi';
  const commandText = isNodeAction
    ? report?.commands?.installNode || ''
    : isPiAction
      ? report?.commands?.installPi || ''
      : '';
  const canAutoInstall = isNodeAction ? Boolean(report?.wingetAvailable) : isPiAction ? Boolean(report?.npmAvailable) : false;

  const actionLabel =
    action === 'install-node'
      ? tr('setup.installNode')
      : action === 'upgrade-node'
        ? tr('setup.upgradeNode')
        : action === 'install-pi'
          ? tr('setup.installPi')
          : action === 'upgrade-pi'
            ? tr('setup.upgradePi')
            : '';

  function copyCommand() {
    if (!commandText) return;
    void navigator.clipboard
      ?.writeText(commandText)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {});
  }

  return (
    <div
      className="overlay setup-overlay"
      onMouseDown={(e) => {
        if (!installing && e.target === e.currentTarget) onClose?.();
      }}
    >
      <section
        className="dialog setup-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={tr('setup.title')}
        onKeyDown={(e) => {
          if (!installing && e.key === 'Escape') {
            e.preventDefault();
            onClose?.();
          }
        }}
      >
        <div className="setup-head">
          <div>
            <h2>{tr('setup.title')}</h2>
            <p className="setup-subtitle">{tr('setup.subtitle')}</p>
          </div>
          {!installing && (
            <button type="button" className="setup-close-btn" aria-label={tr('common.close')} onClick={onClose}>
              ×
            </button>
          )}
        </div>

        {checking && !report ? (
          <p className="setup-checking">{tr('setup.checking')}</p>
        ) : report ? (
          <div className="setup-list">
            <div className="setup-row">
              <div className="setup-row-info">
                <strong>Node.js</strong>
                <small>
                  {tr('setup.requireMin', { min: report.node.minVersion })}
                  {report.node.version ? ` · ${tr('setup.currentVer', { version: report.node.version })}` : ''}
                </small>
              </div>
              <span className={`setup-pill tone-${statusTone(report.node.status)}`}>{statusText(report.node.status, tr)}</span>
            </div>
            <div className="setup-row">
              <div className="setup-row-info">
                <strong>Pi CLI</strong>
                <small>
                  {tr('setup.requireMin', { min: report.pi.minVersion })}
                  {report.pi.version ? ` · ${tr('setup.currentVer', { version: report.pi.version })}` : ''}
                </small>
              </div>
              <span className={`setup-pill tone-${statusTone(report.pi.status)}`}>{statusText(report.pi.status, tr)}</span>
            </div>
          </div>
        ) : null}

        {report && !report.ok && commandText && (
          <div className="setup-command-box">
            <div className="setup-consent-label">{tr('setup.consentHint')}</div>
            <div className="setup-cmd-line">
              <code>{commandText}</code>
              <button type="button" onClick={copyCommand}>
                {copied ? tr('common.copied') : tr('setup.copyCmd')}
              </button>
            </div>
          </div>
        )}

        {report?.ok && !resultMessage && <p className="setup-ready-note">{tr('setup.allReady')}</p>}

        {resultMessage && (
          <p className={`setup-result tone-${resultTone || 'ok'}`} role="status">
            {resultMessage}
          </p>
        )}

        {logs.length > 0 && (
          <pre ref={logRef} className="setup-logs" aria-live="polite">
            {logs.slice(-80).join('\n')}
          </pre>
        )}

        <div className="setup-actions">
          {report && !report.ok && canAutoInstall && (
            <button type="button" className="primary" disabled={installing} onClick={() => onInstall?.(action)}>
              {installing ? tr('setup.installing') : actionLabel}
            </button>
          )}
          {report && !report.ok && isNodeAction && !report.wingetAvailable && (
            <button type="button" className="primary" disabled={installing} onClick={() => onOpenExternal?.('node')}>
              {tr('setup.openNodeSite')}
            </button>
          )}
          {report && !report.ok && isNodeAction && report.wingetAvailable && (
            <button type="button" disabled={installing} onClick={() => onOpenExternal?.('node')}>
              {tr('setup.openNodeSite')}
            </button>
          )}
          {report && !report.ok && isPiAction && (
            <button type="button" disabled={installing} onClick={() => onChooseAgentDir?.()}>
              {tr('setup.chooseDir')}
            </button>
          )}
          {report && report.ok && (
            <button type="button" className="primary" disabled={installing} onClick={() => onConnect?.()}>
              {tr('setup.connectNow')}
            </button>
          )}
          <button type="button" disabled={installing || checking} onClick={() => onRecheck?.()}>
            {tr('setup.recheck')}
          </button>
          {!installing && (
            <button type="button" onClick={onClose}>
              {tr('common.close')}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
