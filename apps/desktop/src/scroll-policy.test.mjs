import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NEAR_BOTTOM_PX,
  distanceFromBottom,
  isNearBottom,
  isUserScrollUpWheel,
  resolveScrollFollowState,
} from './scroll-policy.mjs';

test('distanceFromBottom and isNearBottom handle normal and clamped metrics', () => {
  assert.equal(distanceFromBottom({ scrollHeight: 2000, scrollTop: 1500, clientHeight: 500 }), 0);
  assert.equal(distanceFromBottom({ scrollHeight: 2000, scrollTop: 1600, clientHeight: 500 }), 0);
  assert.equal(distanceFromBottom({ scrollHeight: 2000, scrollTop: 1420, clientHeight: 500 }), 80);
  assert.equal(isNearBottom({ scrollHeight: 2000, scrollTop: 1420, clientHeight: 500 }), true);
  assert.equal(isNearBottom({ scrollHeight: 2000, scrollTop: 1419, clientHeight: 500 }), false);
  assert.equal(NEAR_BOTTOM_PX, 80);
});

test('resolveScrollFollowState preserves follow during programmatic bottom pins', () => {
  assert.deepEqual(
    resolveScrollFollowState({ scrollHeight: 4000, scrollTop: 500, clientHeight: 600 }, { programmatic: true }),
    { atBottom: true, autoFollow: true },
  );
  assert.deepEqual(
    resolveScrollFollowState({ scrollHeight: 4000, scrollTop: 500, clientHeight: 600 }, { programmatic: false }),
    { atBottom: false, autoFollow: false },
  );
  assert.deepEqual(
    resolveScrollFollowState({ scrollHeight: 4000, scrollTop: 3360, clientHeight: 600 }, { programmatic: false }),
    { atBottom: true, autoFollow: true },
  );
});

test('isUserScrollUpWheel detects only upward wheel motion', () => {
  assert.equal(isUserScrollUpWheel(-1), true);
  assert.equal(isUserScrollUpWheel(-120), true);
  assert.equal(isUserScrollUpWheel(0), false);
  assert.equal(isUserScrollUpWheel(120), false);
  assert.equal(isUserScrollUpWheel(NaN), false);
});
