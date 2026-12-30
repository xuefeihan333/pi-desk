import React, { memo, useEffect, useState } from 'react';
import { useI18n } from '../i18n-context.jsx';

/**
 * Isolated countdown badge: only ticks every second while a retry countdown
 * is active, preventing root App re-renders during normal idle/streaming use.
 */
export const CountdownStatus = memo(function CountdownStatus({ status, busy, retryAt }) {
  const { tr } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const activeCountdown = retryAt > now;

  useEffect(() => {
    if (!retryAt || retryAt <= Date.now()) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= retryAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);

  const statusText = activeCountdown
    ? tr(status === 'reconnecting' ? 'status.retryReconnect' : 'status.retryResume', {
        sec: Math.ceil((retryAt - now) / 1000),
      })
    : status === 'connected'
      ? busy
        ? tr('status.busy')
        : tr('status.connected')
      : status === 'connecting'
        ? tr('status.connecting')
        : status === 'reconnecting'
          ? tr('status.reconnecting')
          : tr('status.offline');

  const quietConnected = status === 'connected' && !busy && !activeCountdown;

  if (quietConnected) {
    return null;
  }

  // While actively streaming normally, show a quiet pulsing dot only (text stays in sidebar & live step row).
  if (status === 'connected' && busy && !activeCountdown) {
    return (
      <span
        role="status"
        className="state connected quiet-dot"
        aria-label={tr('status.busy')}
        title={tr('status.busy')}
      >
        <span className="status-dot pulsing" aria-hidden="true" />
      </span>
    );
  }

  return (
    <span role="status" className={status === 'connected' ? 'state connected' : 'state'}>
      <span className={`status-dot ${busy || status === 'connecting' || status === 'reconnecting' ? 'pulsing' : ''}`} aria-hidden="true" />
      <span>{statusText}</span>
    </span>
  );
});
