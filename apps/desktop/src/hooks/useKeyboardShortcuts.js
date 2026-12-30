import { useEffect, useRef } from 'react';

export function useKeyboardShortcuts(config) {
  const latestRef = useRef(config);
  latestRef.current = config;

  useEffect(() => {
    const onKeyDown = (e) => {
      const {
        busy,
        paletteOpen,
        renaming,
        hasRequests,
        retryAt,
        threadSearchOpen,
        threadSearchRef,
        toggleSidebar,
        setPaletteOpen,
        focusComposer,
        newThread,
        setProcessOpen,
        toggleSettings,
        setThreadSearchOpen,
        setThreadSearch,
        abortRun,
        scrollToBottom,
      } = latestRef.current;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((value) => {
          if (value) focusComposer();
          return !value;
        });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void newThread();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setProcessOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        toggleSettings();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setThreadSearchOpen(true);
        requestAnimationFrame(() => {
          threadSearchRef.current?.focus();
          threadSearchRef.current?.select?.();
        });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        if (busy || retryAt > 0) {
          e.preventDefault();
          void abortRun();
        }
        return;
      }
      if (e.key === 'End' && !paletteOpen && !renaming && !hasRequests) {
        const target = e.target;
        const tag = target?.tagName?.toLowerCase?.() || '';
        const isEditable = target?.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
        if (!isEditable) {
          e.preventDefault();
          scrollToBottom();
          return;
        }
      }
      if (e.key === 'Escape') {
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
          focusComposer();
          return;
        }
        if (threadSearchOpen) {
          e.preventDefault();
          setThreadSearchOpen(false);
          setThreadSearch('');
          focusComposer();
          return;
        }
        if ((busy || retryAt > 0) && !hasRequests && !renaming && !document.querySelector('.slash-menu')) {
          e.preventDefault();
          void abortRun();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
