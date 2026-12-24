import React, { useEffect, useState } from 'react';

/**
 * Isolated countdown badge: only ticks every second while a retry countdown
 * is active, preventing root App re-renders during normal idle/streaming use.
 */
export function CountdownStatus({ status, busy, retryAt }) {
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
    ? `${Math.ceil((retryAt - now) / 1000)} 秒后${status === 'reconnecting' ? '重连' : '恢复任务'}`
    : status === 'connected'
      ? busy
        ? '正在处理'
        : 'CLI 已连接'
      : status === 'connecting'
        ? '正在启动本地 CLI'
        : status === 'reconnecting'
          ? '正在恢复连接'
          : 'CLI 未连接';

  const quietConnected = status === 'connected' && !busy && !activeCountdown;

  if (quietConnected) {
    return (
      <span
        role="status"
        className="state connected quiet-dot"
        aria-label="CLI 已连接"
        title="CLI 已连接"
      >
        <span className="status-dot" aria-hidden="true" />
      </span>
    );
  }

  return (
    <span role="status" className={status === 'connected' ? 'state connected' : 'state'}>
      <span className={`status-dot ${busy || status === 'connecting' || status === 'reconnecting' ? 'pulsing' : ''}`} aria-hidden="true" />
      <span>{statusText}</span>
    </span>
  );
}
