(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.StoicV1Client = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Honest playback capability flags for the official YouTube embedded player.
   * Do not claim DSP crossfade or audio filtering when unsupported by IFrame API.
   */
  const PLAYBACK_CAPABILITIES = Object.freeze({
    synchronizedPlayPause: true,
    synchronizedSeek: true,
    volumeControl: true,
    audioCrossfade: false,
    equalizer: false,
    reasonNoCrossfade: 'YouTube’s official embedded player does not expose raw audio streams for DSP crossfading.'
  });

  /**
   * Bounded exponential backoff with jitter for Socket.IO reconnection recovery.
   */
  function computeBackoffMs(attempt, { baseMs = 600, maxMs = 15_000, jitter = 0.2, rand = Math.random } = {}) {
    const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
    const spread = exp * jitter;
    return Math.round(Math.max(baseMs, Math.min(maxMs, exp + (rand() * 2 - 1) * spread)));
  }

  /**
   * Maps YouTube IFrame API onError codes to actionable recovery guidance.
   */
  function describeYouTubeError(code) {
    const map = {
      2: { title: 'Invalid video link', detail: 'The YouTube video ID is malformed or incomplete.', canSkip: true, canRetry: false },
      5: { title: 'Player error', detail: 'The embedded HTML5 player hit a playback issue in this browser.', canSkip: true, canRetry: true },
      100: { title: 'Video unavailable', detail: 'This video was removed or marked private on YouTube.', canSkip: true, canRetry: false },
      101: { title: 'Embedding disabled', detail: 'The uploader disabled embedded playback outside YouTube.', canSkip: true, canRetry: false },
      150: { title: 'Embedding disabled', detail: 'The uploader restricted playback inside embedded players.', canSkip: true, canRetry: false }
    };
    return map[Number(code)] || {
      title: 'Playback failed',
      detail: 'Could not play this video right now. Try resyncing or skipping to the next track.',
      canSkip: true,
      canRetry: true
    };
  }

  /**
   * Local guest persistence helper for Liked Songs before optional account sign-up.
   */
  function createGuestLikesStorage(storageKey = 'stoic_guest_likes_v1') {
    const safeGet = () => {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey) : null;
        return raw ? JSON.parse(raw) : [];
      } catch (_) {
        return [];
      }
    };
    const safeSet = (items) => {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(storageKey, JSON.stringify(items));
      } catch (_) {}
    };
    return {
      list: safeGet,
      toggle(song) {
        if (!song || !song.videoId) return safeGet();
        const current = safeGet();
        const exists = current.some((s) => s.videoId === song.videoId);
        const next = exists
          ? current.filter((s) => s.videoId !== song.videoId)
          : [{ ...song, likedAt: new Date().toISOString() }, ...current];
        safeSet(next);
        return next;
      },
      clear() {
        safeSet([]);
      }
    };
  }

  return {
    PLAYBACK_CAPABILITIES,
    computeBackoffMs,
    describeYouTubeError,
    createGuestLikesStorage
  };
});
