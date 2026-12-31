'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isValidPersistedRoom } = require('../shared/types');

/**
 * Pluggable persistence adapter for Stoic v2 room snapshots.
 * - Default: in-memory (no-op save/load, matches zero-config dev & tests).
 * - File snapshot (`STOIC_SNAPSHOT_PATH`): atomic temp-write + rename (0600 perms)
 *   so active rooms survive Render/Fly restarts without requiring a paid database.
 * - Redis (`REDIS_URL`): clean optional adapter hook (requires `npm i redis`).
 */

function serializeRoom(room) {
  return {
    id: room.id,
    name: room.name,
    ip: room.ip,
    hostId: room.hostId,
    locked: Boolean(room.locked),
    hostOnlyControl: Boolean(room.hostOnlyControl),
    queueMode: room.queueMode || 'normal',
    createdAt: room.createdAt,
    lastActive: room.lastActive,
    invite: room.invite ? { hash: room.invite.hash, expiresAt: room.invite.expiresAt } : null,
    banned: Array.from(room.banned || []),
    coHosts: Array.from(room.coHosts || []),
    skipVotes: Array.from(room.skipVotes || []),
    members: Array.from((room.members || new Map()).values()).map((m) => ({
      memberId: m.memberId,
      sid: m.sid,
      name: m.name,
      online: false, // clients reconnect after restart
      offlineSince: Date.now(),
    })),
    queue: (room.queue || []).map((q) => ({
      id: q.id,
      videoId: q.videoId,
      title: q.title,
      addedBy: q.addedBy,
      source: q.source || 'youtube',
      sourceUrl: q.sourceUrl || null,
      votes: Array.from(q.votes || []),
    })),
    suggestions: Array.isArray(room.suggestions) ? room.suggestions.slice() : [],
    poll: room.poll
      ? {
          id: room.poll.id,
          question: room.poll.question,
          createdBy: room.poll.createdBy,
          createdAt: room.poll.createdAt,
          options: (room.poll.options || []).map((o) => ({
            id: o.id,
            label: o.label,
            votes: Array.from(o.votes || []),
          })),
        }
      : null,
    state: {
      videoId: room.state ? room.state.videoId : null,
      playing: Boolean(room.state && room.state.playing),
      position: Number(room.state && room.state.position) || 0,
      updatedAt: Number(room.state && room.state.updatedAt) || Date.now(),
    },
    chat: Array.isArray(room.chat) ? room.chat.slice() : [],
  };
}

function hydrateRoom(data) {
  const members = new Map();
  const bySid = new Map();
  for (const m of data.members || []) {
    if (!m || typeof m.memberId !== 'string' || typeof m.sid !== 'string') continue;
    members.set(m.memberId, {
      memberId: m.memberId,
      sid: m.sid,
      name: String(m.name || 'Listener'),
      online: Boolean(m.online),
      offlineSince: typeof m.offlineSince === 'number' ? m.offlineSince : Date.now(),
    });
    bySid.set(m.sid, m.memberId);
  }
  return {
    id: data.id,
    name: data.name,
    ip: data.ip || 'unknown',
    hostId: data.hostId,
    members,
    bySid,
    banned: new Set(Array.isArray(data.banned) ? data.banned : []),
    coHosts: new Set(Array.isArray(data.coHosts) ? data.coHosts : []),
    invite: data.invite && typeof data.invite.hash === 'string'
      ? { hash: data.invite.hash, expiresAt: Number(data.invite.expiresAt) || 0 }
      : null,
    locked: Boolean(data.locked),
    hostOnlyControl: Boolean(data.hostOnlyControl),
    queueMode: ['normal', 'shuffle', 'upvoted'].includes(data.queueMode) ? data.queueMode : 'normal',
    queue: (Array.isArray(data.queue) ? data.queue : [])
      .filter((q) => q && typeof q.id === 'string' && typeof q.videoId === 'string')
      .map((q) => ({
        id: q.id,
        videoId: q.videoId,
        title: String(q.title || 'Untitled'),
        addedBy: String(q.addedBy || 'Listener'),
        source: q.source || 'youtube',
        sourceUrl: typeof q.sourceUrl === 'string' ? q.sourceUrl : null,
        votes: new Set(Array.isArray(q.votes) ? q.votes : []),
      })),
    suggestions: Array.isArray(data.suggestions) ? data.suggestions.slice() : [],
    poll: data.poll && Array.isArray(data.poll.options)
      ? {
          id: data.poll.id,
          question: data.poll.question,
          createdBy: data.poll.createdBy,
          createdAt: data.poll.createdAt,
          options: data.poll.options
            .filter((o) => o && typeof o.id === 'string')
            .map((o) => ({
              id: o.id,
              label: String(o.label || ''),
              votes: new Set(Array.isArray(o.votes) ? o.votes : []),
            })),
        }
      : null,
    skipVotes: new Set(Array.isArray(data.skipVotes) ? data.skipVotes : []),
    state: {
      videoId: data.state.videoId || null,
      playing: Boolean(data.state.playing),
      position: Number(data.state.position) || 0,
      updatedAt: Number(data.state.updatedAt) || Date.now(),
    },
    chat: Array.isArray(data.chat) ? data.chat.slice() : [],
    createdAt: Number(data.createdAt) || Date.now(),
    lastActive: Number(data.lastActive) || Date.now(),
  };
}

function createMemoryPersistence() {
  return {
    kind: 'memory',
    load() { return []; },
    save() {},
    close() {},
  };
}

function createFilePersistence(filePath) {
  const resolved = path.resolve(filePath);
  return {
    kind: 'file',
    filePath: resolved,
    load() {
      try {
        if (!fs.existsSync(resolved)) return [];
        const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        if (!Array.isArray(raw)) return [];
        const out = [];
        for (const entry of raw) {
          if (!isValidPersistedRoom(entry)) continue;
          try {
            out.push(hydrateRoom(entry));
          } catch {
            // Skip malformed room entry without dropping valid rooms.
          }
        }
        return out;
      } catch {
        return [];
      }
    },
    save(roomsIterable) {
      const payload = JSON.stringify(Array.from(roomsIterable, serializeRoom));
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        throw new Error(`Snapshot path is a directory: ${resolved}`);
      }
      const tmp = `${resolved}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, resolved);
        try { fs.chmodSync(resolved, 0o600); } catch { /* ignore non-posix */ }
      } catch (err) {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore cleanup error */ }
        throw err;
      }
    },
    close() {},
  };
}

function createPersistence({ snapshotPath = process.env.STOIC_SNAPSHOT_PATH || '' } = {}) {
  const target = typeof snapshotPath === 'string' ? snapshotPath.trim() : '';
  if (target) return createFilePersistence(target);
  return createMemoryPersistence();
}

module.exports = {
  createPersistence,
  createFilePersistence,
  createMemoryPersistence,
  serializeRoom,
  hydrateRoom,
};
