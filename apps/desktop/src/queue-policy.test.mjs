import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPromptOutcomeToQueue,
  clearSteerItems,
  removeDeliveredSteer,
  resolvePromptDisposition,
} from './queue-policy.mjs';

test('removeDeliveredSteer removes only the first matching steer item', () => {
  const list = [
    { id: 'f1', mode: 'followUp', text: 'check tests' },
    { id: 's1', mode: 'steer', text: 'check tests' },
    { id: 's2', mode: 'steer', text: 'check tests' },
  ];
  const next = removeDeliveredSteer(list, '  check tests  ');
  assert.deepEqual(
    next.map((item) => item.id),
    ['f1', 's2'],
  );
  assert.equal(removeDeliveredSteer(list, 'other'), list);
  assert.equal(removeDeliveredSteer(list, '   '), list);
});

test('clearSteerItems clears in-flight steer items while preserving follow-ups', () => {
  const list = [
    { id: 's1', mode: 'steer', text: 'stop and pivot' },
    { id: 'f1', mode: 'followUp', text: 'then summarize' },
  ];
  assert.deepEqual(clearSteerItems(list), [{ id: 'f1', mode: 'followUp', text: 'then summarize' }]);
  const followOnly = [{ id: 'f1', mode: 'followUp', text: 'then summarize' }];
  assert.equal(clearSteerItems(followOnly), followOnly);
});

test('resolvePromptDisposition handles queued, started, handled, and legacy responses', () => {
  assert.deepEqual(resolvePromptDisposition('queued', { wasBusy: true }), {
    keepQueued: true,
    busy: true,
    handledImmediately: false,
  });
  assert.deepEqual(resolvePromptDisposition('queued', { wasBusy: false }), {
    keepQueued: true,
    busy: true,
    handledImmediately: false,
  });
  assert.deepEqual(resolvePromptDisposition('started', { wasBusy: true }), {
    keepQueued: false,
    busy: true,
    handledImmediately: false,
  });
  assert.deepEqual(resolvePromptDisposition('handled', { wasBusy: false }), {
    keepQueued: false,
    busy: false,
    handledImmediately: true,
  });
  assert.deepEqual(resolvePromptDisposition('handled', { wasBusy: true }), {
    keepQueued: false,
    busy: null,
    handledImmediately: true,
  });
  assert.deepEqual(resolvePromptDisposition(undefined, { wasBusy: true }), {
    keepQueued: true,
    busy: true,
    handledImmediately: false,
  });
  assert.deepEqual(resolvePromptDisposition(undefined, { wasBusy: false }), {
    keepQueued: false,
    busy: true,
    handledImmediately: false,
  });
});

test('applyPromptOutcomeToQueue reconciles steer preview for races at turn end', () => {
  const queued = [{ id: 'q1', mode: 'steer', text: 'pivot now' }];
  // Previous turn finished right before prompt arrived -> started immediately, do not leave queued badge.
  assert.deepEqual(applyPromptOutcomeToQueue(queued, { id: 'q1', disposition: 'started', wasBusy: true }), []);
  // Slash command or handler consumed it inline.
  assert.deepEqual(applyPromptOutcomeToQueue(queued, { id: 'q1', disposition: 'handled', wasBusy: true }), []);
  // Truly queued into the active turn -> stays visible as steer.
  assert.deepEqual(applyPromptOutcomeToQueue(queued, { id: 'q1', disposition: 'queued', wasBusy: true }), queued);
  // Idle send raced with a turn starting -> Pi returned queued, so restore visible steer entry.
  const racedItem = { id: 'q2', mode: 'steer', text: 'follow-up raced' };
  assert.deepEqual(
    applyPromptOutcomeToQueue([], { id: 'q2', item: racedItem, disposition: 'queued', wasBusy: false }),
    [racedItem],
  );
  // Follow-up promoted to steer and confirmed queued.
  const promoted = [{ id: 'q3', mode: 'followUp', text: 'do X' }];
  assert.deepEqual(applyPromptOutcomeToQueue(promoted, { id: 'q3', disposition: 'queued', wasBusy: true }), [
    { id: 'q3', mode: 'steer', text: 'do X' },
  ]);
});
