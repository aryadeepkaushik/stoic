'use strict';

// A small in-memory fixed-window rate limiter.
// Used for HTTP routes and socket events. It has no dependencies.
// Counters are lost when the server restarts.

const DEFAULT_MAX_KEYS = 100000;
const MAX_KEY_LENGTH = 256;

function createLimiter({ now = Date.now, maxKeys = DEFAULT_MAX_KEYS } = {}) {
  // key -> { start, count, windowMs }
  const buckets = new Map();

  // Removes buckets whose window has already ended.
  function pruneExpired(at) {
    for (const [key, bucket] of buckets) {
      if (at - bucket.start >= bucket.windowMs) buckets.delete(key);
    }
  }

  // Counts one event for `key`. Returns true while the count is within `max`
  // for the current window, and false once the limit is exceeded.
  function take(key, max, windowMs) {
    if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) {
      throw new TypeError('invalid limiter key');
    }
    if (!Number.isInteger(max) || max < 1) {
      throw new TypeError('invalid limit');
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new TypeError('invalid window');
    }

    const at = now();
    let bucket = buckets.get(key);

    if (!bucket || at - bucket.start >= windowMs) {
      if (!bucket && buckets.size >= maxKeys) {
        pruneExpired(at);
        // Still full after pruning: refuse new keys rather than grow without limit.
        if (buckets.size >= maxKeys) return false;
      }
      bucket = { start: at, count: 0, windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    return bucket.count <= max;
  }

  // Removes buckets that started more than `olderThanMs` ago.
  // Called periodically by the server so memory does not grow forever.
  function sweep(olderThanMs) {
    const at = now();
    for (const [key, bucket] of buckets) {
      if (at - bucket.start > olderThanMs) buckets.delete(key);
    }
  }

  return {
    take,
    sweep,
    get size() {
      return buckets.size;
    },
  };
}

module.exports = { createLimiter };