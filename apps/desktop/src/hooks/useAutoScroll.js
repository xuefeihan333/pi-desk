import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isUserScrollUpWheel, resolveScrollFollowState } from '../scroll-policy.mjs';

export function useAutoScroll({ activeKey, messages, partial, tools, switching, switchingRef }) {
  const [atBottom, setAtBottom] = useState(true);
  const end = useRef();
  const threadRef = useRef();
  const messagesContainerRef = useRef();
  const wasAtBottom = useRef(true);
  const autoFollowRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const bottomPinRafRef = useRef(0);
  const pendingBottomPinKey = useRef('');

  const cancelBottomPin = useCallback(() => {
    if (bottomPinRafRef.current) {
      cancelAnimationFrame(bottomPinRafRef.current);
      bottomPinRafRef.current = 0;
    }
  }, []);

  const pinToBottom = useCallback(({ frames = 2 } = {}) => {
    cancelBottomPin();
    autoFollowRef.current = true;
    wasAtBottom.current = true;
    setAtBottom(true);
    const el = threadRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    let remaining = frames;
    const tick = () => {
      bottomPinRafRef.current = 0;
      const node = threadRef.current;
      if (!node || !autoFollowRef.current) {
        programmaticScrollRef.current = false;
        return;
      }
      programmaticScrollRef.current = true;
      node.scrollTop = node.scrollHeight;
      if (remaining > 1) {
        remaining -= 1;
        bottomPinRafRef.current = requestAnimationFrame(tick);
      } else {
        programmaticScrollRef.current = false;
      }
    };
    if (frames > 0) bottomPinRafRef.current = requestAnimationFrame(tick);
    else programmaticScrollRef.current = false;
  }, [cancelBottomPin]);

  useEffect(() => {
    const threadEl = threadRef.current;
    const messagesEl = messagesContainerRef.current;
    if (!threadEl || !messagesEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (switchingRef.current || !autoFollowRef.current) return;
      programmaticScrollRef.current = true;
      threadEl.scrollTop = threadEl.scrollHeight;
      requestAnimationFrame(() => {
        if (!bottomPinRafRef.current) programmaticScrollRef.current = false;
      });
    });
    observer.observe(messagesEl);
    observer.observe(threadEl);
    return () => {
      observer.disconnect();
      cancelBottomPin();
    };
  }, [cancelBottomPin, switchingRef]);

  useEffect(() => {
    if (!autoFollowRef.current || switching) return;
    pinToBottom({ frames: 1 });
  }, [messages, partial, tools, switching, pinToBottom]);

  useLayoutEffect(() => {
    const targetKey = pendingBottomPinKey.current;
    if (!targetKey || switching || targetKey !== activeKey || !threadRef.current) return;
    pendingBottomPinKey.current = '';
    pinToBottom({ frames: 3 });
  }, [activeKey, messages, switching, pinToBottom]);

  const handleThreadWheel = useCallback((e) => {
    if (isUserScrollUpWheel(e.deltaY)) {
      cancelBottomPin();
      programmaticScrollRef.current = false;
      autoFollowRef.current = false;
      wasAtBottom.current = false;
    }
  }, [cancelBottomPin]);

  const handleThreadPointerDown = useCallback((e) => {
    const el = threadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (e.clientX >= rect.left + el.clientWidth - 2) {
      cancelBottomPin();
      programmaticScrollRef.current = false;
    }
  }, [cancelBottomPin]);

  const updateScrollPosition = useCallback(() => {
    const el = threadRef.current;
    if (!el) return;
    const next = resolveScrollFollowState(
      { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, clientHeight: el.clientHeight },
      { programmatic: programmaticScrollRef.current },
    );
    autoFollowRef.current = next.autoFollow;
    wasAtBottom.current = next.atBottom;
    setAtBottom((old) => (old === next.atBottom ? old : next.atBottom));
  }, []);

  const scrollToBottom = useCallback(() => {
    pinToBottom({ frames: 2 });
  }, [pinToBottom]);

  return {
    atBottom,
    setAtBottom,
    end,
    threadRef,
    messagesContainerRef,
    wasAtBottom,
    autoFollowRef,
    pendingBottomPinKey,
    pinToBottom,
    handleThreadWheel,
    handleThreadPointerDown,
    updateScrollPosition,
    scrollToBottom,
  };
}
