export const NEAR_BOTTOM_PX = 80;

export function distanceFromBottom({ scrollHeight = 0, scrollTop = 0, clientHeight = 0 } = {}) {
  return Math.max(0, scrollHeight - scrollTop - clientHeight);
}

export function isNearBottom(metrics, threshold = NEAR_BOTTOM_PX) {
  return distanceFromBottom(metrics) <= threshold;
}

/**
 * Computes the next scroll-follow state when a scroll event occurs.
 * - While a programmatic bottom pin is running, preserve auto-follow so
 *   transient intermediate frames never kill streaming follow or hide/flicker UI.
 * - Otherwise, follow bottom strictly when the viewport is within `threshold`.
 */
export function resolveScrollFollowState(metrics, { programmatic = false, threshold = NEAR_BOTTOM_PX } = {}) {
  if (programmatic) {
    return { atBottom: true, autoFollow: true };
  }
  const near = isNearBottom(metrics, threshold);
  return { atBottom: near, autoFollow: near };
}

/**
 * True when an event on the scroll container indicates the user intentionally
 * scrolled upward away from the live edge.
 */
export function isUserScrollUpWheel(deltaY) {
  return Number.isFinite(deltaY) && deltaY < 0;
}
