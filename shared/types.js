'use strict';

/**
 * Shared TypeScript-compatible JSDoc contracts and lightweight runtime validators
 * for Stoic v2. Enables `tsc --noEmit` checking via tsconfig.json without adding
 * a build step to the zero-build deployment.
 */

/**
 * @typedef {'youtube' | 'audio' | 'soundcloud'} MediaSource
 * @typedef {'normal' | 'shuffle' | 'upvoted'} QueueMode
 *
 * @typedef {Object} PlaybackState
 * @property {string | null} videoId
 * @property {boolean} playing
 * @property {number} position
 * @property {number} updatedAt
 * @property {number} [serverNow]
 *
 * @typedef {Object} QueueItemView
 * @property {string} id
 * @property {string} videoId
 * @property {string} title
 * @property {string} addedBy
 * @property {MediaSource} source
 * @property {string | null} sourceUrl
 * @property {number} votes
 * @property {boolean} votedByYou
 *
 * @typedef {Object} MemberView
 * @property {string} memberId
 * @property {string} name
 * @property {boolean} isHost
 * @property {boolean} isCoHost
 * @property {boolean} isYou
 * @property {boolean} online
 *
 * @typedef {Object} RoomSnapshot
 * @property {string} roomId
 * @property {string} roomName
 * @property {boolean} isHost
 * @property {boolean} isCoHost
 * @property {boolean} locked
 * @property {boolean} hostOnlyControl
 * @property {QueueMode} queueMode
 * @property {QueueItemView[]} queue
 * @property {MemberView[]} members
 * @property {PlaybackState} state
 */

const VALID_QUEUE_MODES = new Set(['normal', 'shuffle', 'upvoted']);
const VALID_MEDIA_SOURCES = new Set(['youtube', 'audio', 'soundcloud']);
const VALID_CONTROL_ACTIONS = new Set(['play', 'pause', 'seek', 'skip', 'ended']);

/** @param {unknown} v */
function isQueueMode(v) {
  return typeof v === 'string' && VALID_QUEUE_MODES.has(v);
}

/** @param {unknown} v */
function isMediaSource(v) {
  return typeof v === 'string' && VALID_MEDIA_SOURCES.has(v);
}

/** @param {unknown} v */
function isControlAction(v) {
  return typeof v === 'string' && VALID_CONTROL_ACTIONS.has(v);
}

/**
 * Validates a serialized room snapshot before restoring from disk/Redis.
 * @param {any} snap
 * @returns {boolean}
 */
function isValidPersistedRoom(snap) {
  if (!snap || typeof snap !== 'object') return false;
  if (typeof snap.id !== 'string' || !snap.id) return false;
  if (typeof snap.name !== 'string') return false;
  if (!Array.isArray(snap.members) || !Array.isArray(snap.queue)) return false;
  if (!snap.state || typeof snap.state !== 'object') return false;
  if (typeof snap.state.playing !== 'boolean') return false;
  if (typeof snap.state.position !== 'number' || !Number.isFinite(snap.state.position)) return false;
  return true;
}

module.exports = {
  VALID_QUEUE_MODES,
  VALID_MEDIA_SOURCES,
  VALID_CONTROL_ACTIONS,
  isQueueMode,
  isMediaSource,
  isControlAction,
  isValidPersistedRoom,
};
