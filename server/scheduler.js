'use strict';

/**
 * Server-side listening party scheduler.
 * Fires reminders/due callbacks reliably without duplicate triggers.
 */
class PartyScheduler {
  constructor({ store, onPartyDue, intervalMs = 30_000 }) {
    this.store = store;
    this.onPartyDue = onPartyDue;
    this.intervalMs = intervalMs;
    this.firedIds = new Set();
    this.timer = null;
  }

  tick(nowMs = Date.now()) {
    const upcoming = this.store.listUpcomingParties(nowMs);
    const triggered = [];
    for (const party of upcoming) {
      const startMs = Date.parse(party.startsAtUtc);
      if (startMs <= nowMs && !this.firedIds.has(party.id)) {
        this.firedIds.add(party.id);
        triggered.push(party);
        if (typeof this.onPartyDue === 'function') this.onPartyDue(party);
      }
    }
    return triggered;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = { PartyScheduler };
