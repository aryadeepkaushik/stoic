'use strict';

// Server-side sessions for Stoic. A session is a random ID that the browser
// keeps in an HttpOnly cookie. Only the ID and two timestamps are kept, in
// memory. A server restart ends every session.

const crypto = require('node:crypto');

const COOKIE = 'stoic_sid';
const DAY = 24 * 60 * 60 * 1000;
const SID_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url
const MAX_COOKIE_HEADER = 4096;

function createSessionStore({
  now = Date.now,
  idleMs = DAY,
  absoluteMs = 7 * DAY,
  maxSessions = 50000,
} = {}) {
  // sid -> { createdAt, lastSeen }
  const sessions = new Map();

  function isExpired(entry, at) {
    return at - entry.createdAt >= absoluteMs || at - entry.lastSeen >= idleMs;
  }

  // Returns a new session ID, or null when the store is full.
  function create() {
    if (sessions.size >= maxSessions) return null;
    const sid = crypto.randomBytes(32).toString('base64url');
    const at = now();
    sessions.set(sid, { createdAt: at, lastSeen: at });
    return sid;
  }

  // True only for a well-formed, known, unexpired session. Refreshes lastSeen.
  function isValid(sid) {
    if (typeof sid !== 'string' || !SID_RE.test(sid)) return false;
    const entry = sessions.get(sid);
    if (!entry) return false;
    const at = now();
    if (isExpired(entry, at)) {
      sessions.delete(sid);
      return false;
    }
    entry.lastSeen = at;
    return true;
  }

  function destroy(sid) {
    if (typeof sid === 'string') sessions.delete(sid);
  }

  // Removes expired sessions and reports each removed ID to onExpired.
  // Collects the IDs first, so the callback never runs during map iteration.
  function sweep(onExpired) {
    const at = now();
    const expired = [];
    for (const [sid, entry] of sessions) {
      if (isExpired(entry, at)) expired.push(sid);
    }
    for (const sid of expired) {
      sessions.delete(sid);
      if (typeof onExpired === 'function') onExpired(sid);
    }
    return expired.length;
  }

  // Reads the session ID from a Cookie header. Returns null if it is missing or malformed.
  function fromCookieHeader(header) {
    if (typeof header !== 'string' || header.length > MAX_COOKIE_HEADER) return null;
    for (const part of header.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      if (part.slice(0, eq).trim() !== COOKIE) continue;
      const value = part.slice(eq + 1).trim();
      return SID_RE.test(value) ? value : null;
    }
    return null;
  }

  return {
    create,
    isValid,
    destroy,
    sweep,
    fromCookieHeader,
    get size() {
      return sessions.size;
    },
  };
}

module.exports = { createSessionStore, COOKIE };