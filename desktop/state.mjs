// Every state-changing event invalidates snapshots begun before that event.
export class SnapshotClock {
  generation = 0;
  revision = 0;
  sequence = 0;
  latest = 0;
  replace() { this.generation++; this.revision++; }
  advance() { this.revision++; }
  capture() { return { generation: this.generation, revision: this.revision, sequence: ++this.sequence }; }
  accept(ticket) {
    if (ticket.generation !== this.generation || ticket.revision !== this.revision || ticket.sequence < this.latest) return false;
    this.latest = ticket.sequence;
    return true;
  }
}

export class RecoveryTimers {
  constructor({ set = setTimeout, clear = clearTimeout, now = Date.now } = {}) { this.set = set; this.clear = clear; this.now = now; }
  task = null;
  restart = null;
  cancelTask() { if (this.task !== null) this.clear(this.task); this.task = null; }
  cancelAll() { this.cancelTask(); if (this.restart !== null) this.clear(this.restart); this.restart = null; }
  scheduleTask(callback) {
    if (this.task !== null || this.restart !== null) return null;
    this.task = this.set(() => { this.task = null; callback(); }, 60000);
    return this.now() + 60000;
  }
  scheduleRestart(callback) {
    this.cancelTask();
    if (this.restart !== null) return null;
    this.restart = this.set(() => { this.restart = null; callback(); }, 60000);
    return this.now() + 60000;
  }
}

export function hasUnfinishedWork(workers) {
  for (const worker of workers) {
    if (worker.busy || worker.resumeTask) return true;
  }
  return false;
}
