import React, { useEffect, useRef, useState } from 'react';

export function UiDialog({ request: r, onRespond }) {
  const [value, setValue] = useState(r.prefill || r.options?.[0] || '');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const ref = useRef();
  const returnFocus = useRef(document.activeElement);

  useEffect(() => {
    ref.current?.focus();
    return () => {
      const target = returnFocus.current;
      if (target instanceof HTMLElement && target.isConnected) target.focus();
    };
  }, []);

  async function answer(payload) {
    if (sending) return;
    setSending(true);
    try {
      await onRespond(payload);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="overlay">
      <section
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={r.title || 'CLI 请求'}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            void answer({ cancelled: true });
          }
          if (e.key === 'Tab') {
            const els = e.currentTarget.querySelectorAll('button:not(:disabled), textarea, select');
            const first = els[0];
            const last = els[els.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <h2>{r.title || 'CLI 请求'}</h2>
        {r.message && <p>{r.message}</p>}
        {r.method === 'select' ? (
          <select ref={ref} aria-label="选择" value={value} onChange={(e) => setValue(e.target.value)}>
            {r.options?.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        ) : r.method !== 'confirm' ? (
          <textarea
            ref={ref}
            aria-label="回复"
            value={value}
            placeholder={r.placeholder}
            rows={r.method === 'editor' ? 8 : 3}
            onChange={(e) => setValue(e.target.value)}
          />
        ) : null}
        {error && <p role="alert">{error}</p>}
        <div>
          <button ref={r.method === 'confirm' ? ref : undefined} disabled={sending} onClick={() => void answer({ cancelled: true })}>
            取消
          </button>
          <button
            className="primary"
            disabled={sending}
            onClick={() => void answer(r.method === 'confirm' ? { confirmed: true } : { value })}
          >
            {r.method === 'confirm' ? '确认' : '提交'}
          </button>
        </div>
      </section>
    </div>
  );
}
