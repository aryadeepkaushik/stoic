'use strict';

/**
 * Authoritative playback state model with monotonic revision numbers.
 * Prevents stale or competing client updates from overwriting room state.
 */
class AuthoritativeSyncState {
  constructor() {
    this.videoId = null;
    this.isPlaying = false;
    this.positionSec = 0;
    this.serverTimeMs = Date.now();
    this.revision = 0;
  }

  computePosition(nowMs = Date.now()) {
    if (!this.isPlaying) return Math.max(0, this.positionSec);
    const delta = Math.max(0, (nowMs - this.serverTimeMs) / 1000);
    return Math.max(0, this.positionSec + delta);
  }

  needsResync(clientPositionSec, thresholdSec = 1.5, nowMs = Date.now()) {
    if (!this.videoId) return false;
    const expected = this.computePosition(nowMs);
    return Math.abs(expected - Number(clientPositionSec || 0)) > thresholdSec;
  }

  applyControl({ action, positionSec, videoId, expectedRevision }, nowMs = Date.now()) {
    if (expectedRevision !== undefined && Number(expectedRevision) < this.revision) {
      return { applied: false, reason: 'stale_revision', state: this.snapshot() };
    }

    switch (action) {
      case 'load':
        this.videoId = videoId || null;
        this.positionSec = Math.max(0, Number(positionSec || 0));
        this.isPlaying = Boolean(this.videoId);
        break;
      case 'play':
        if (videoId) this.videoId = videoId;
        this.positionSec = Number.isFinite(positionSec) ? Math.max(0, positionSec) : this.computePosition(nowMs);
        this.isPlaying = Boolean(this.videoId);
        break;
      case 'pause':
        this.positionSec = Number.isFinite(positionSec) ? Math.max(0, positionSec) : this.computePosition(nowMs);
        this.isPlaying = false;
        break;
      case 'seek':
        this.positionSec = Math.max(0, Number(positionSec || 0));
        break;
      default:
        return { applied: false, reason: 'unknown_action', state: this.snapshot() };
    }

    this.serverTimeMs = nowMs;
    this.revision += 1;
    return { applied: true, state: this.snapshot() };
  }

  snapshot() {
    return {
      videoId: this.videoId,
      isPlaying: this.isPlaying,
      positionSec: this.positionSec,
      serverTimeMs: this.serverTimeMs,
      revision: this.revision
    };
  }
}

/**
 * Deterministic queue vote ranking.
 * Never reorders the currently playing item (index 0 when currentId matches).
 * Tie-breaker: originalIndex ASC (FIFO fairness).
 */
function rankQueueWithVotes(queueItems, votesByItemId = {}, currentItemId = null) {
  const lockedHead = [];
  const candidates = [];

  queueItems.forEach((item, index) => {
    const votes = votesByItemId[item.id] || {};
    let score = 0;
    for (const v of Object.values(votes)) {
      if (v === 1 || v === -1) score += v;
    }
    const enriched = { ...item, score, _origIdx: index };
    if (currentItemId && item.id === currentItemId) {
      lockedHead.push(enriched);
    } else {
      candidates.push(enriched);
    }
  });

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a._origIdx - b._origIdx;
  });

  return [...lockedHead, ...candidates].map(({ _origIdx, ...rest }) => rest);
}

function setVote(votesByItemId, itemId, voterKey, value) {
  if (!itemId || !voterKey) throw new Error('invalid_vote');
  if (![1, -1, 0].includes(value)) throw new Error('invalid_vote_value');
  if (!votesByItemId[itemId]) votesByItemId[itemId] = {};
  if (value === 0) {
    delete votesByItemId[itemId][voterKey];
  } else {
    votesByItemId[itemId][voterKey] = value;
  }
  return Object.values(votesByItemId[itemId]).reduce((acc, v) => acc + v, 0);
}

module.exports = { AuthoritativeSyncState, rankQueueWithVotes, setVote };
