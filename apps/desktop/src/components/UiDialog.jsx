import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n-context.jsx';

export function UiDialog({ request: r, onRespond }) {
  const { tr } = useI18n();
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
        aria-label={r.title || tr('dialog.defaultTitle')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            void answer({ cancelled: true });
          }
          if (e.key === 'Tab') {
            const els = e.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea, select');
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
        <h2>{r.title || tr('dialog.defaultTitle')}</h2>
        {r.message && <p>{r.message}</p>}
        {r.method === 'select' ? (
          <select ref={ref} aria-label={tr('dialog.select')} value={value} onChange={(e) => setValue(e.target.value)}>
            {r.options?.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        ) : r.method !== 'confirm' ? (
          <textarea
            ref={ref}
            aria-label={tr('dialog.reply')}
            value={value}
            placeholder={r.placeholder}
            rows={r.method === 'editor' ? 8 : 3}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent?.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                void answer({ value });
              }
            }}
          />
        ) : null}
        {error && <p role="alert">{error}</p>}
        <div>
          <button ref={r.method === 'confirm' ? ref : undefined} disabled={sending} onClick={() => void answer({ cancelled: true })}>
            {tr('common.cancel')}
          </button>
          <button
            className="primary"
            disabled={sending}
            onClick={() => void answer(r.method === 'confirm' ? { confirmed: true } : { value })}
          >
            {r.method === 'confirm' ? tr('common.confirm') : tr('common.submit')}
          </button>
        </div>
      </section>
    </div>
  );
}
