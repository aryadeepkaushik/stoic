'use strict';

// In-memory room state for Stoic: rooms, members, invites, queue, playback
// position, and chat. Nothing is stored on disk. A server restart removes all
// rooms. Every change is checked here, not trusted from the client.

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { createPersistence } = require('./persistence');

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const MAX_POSITION = 21600; // seconds (6 hours)
const ACTIONS = new Set(['play', 'pause', 'seek', 'skip', 'ended']);
const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const MEDIA_ID_RE = /^(?:[A-Za-z0-9_-]{11}|(audio|sc):[A-Za-z0-9_-]{8,32})$/;
const QUEUE_MODES = new Set(['normal', 'shuffle', 'upvoted']);
const MAX_SUGGESTIONS = 20;
const POLL_Q_MAX = 140;
const POLL_OPT_MAX = 60;
const POLL_MAX_OPTS = 4;
const NAME_MAX = 40;
const ROOM_NAME_MAX = 50;
const TITLE_MAX = 200;
const CHAT_MAX = 500;
const INVITE_BYTES = 32;

// Control characters and bidirectional override/isolate characters.
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

const DEFAULT_LIMITS = Object.freeze({
  maxMembers: 10,
  maxRoomsPerIp: 5,
  maxRooms: 5000,
  maxQueue: 50,
  chatHistory: 50,
  idleMs: DAY,
  inviteMs: DAY,
  graceMs: MINUTE,
  hostGraceMs: 90 * 1000,
});

class RoomError extends Error {
  constructor(code) {
    super(code);
    this.name = 'RoomError';
    this.code = code;
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// Removes control and bidi characters, collapses whitespace, and limits length
// in characters (not UTF-16 units). Returns '' for anything that is not text.
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  const squished = value.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(squished).slice(0, max).join('').trim();
}

function clampPosition(value) {
  return Math.min(Math.max(value, 0), MAX_POSITION);
}

function createRoomStore({ now = Date.now, limits = {}, persistence = null } = {}) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const storeAdapter = persistence || createPersistence();
  const rooms = new Map(); // roomId -> room
  const inviteIndex = new Map(); // sha256(token) -> roomId
  const ipCounts = new Map(); // ip -> rooms currently hosted
  const events = new EventEmitter();

  // Restore persisted rooms (if snapshot file/adapter is enabled).
  if (storeAdapter && typeof storeAdapter.load === 'function') {
    for (const restored of storeAdapter.load()) {
      if (now() - restored.lastActive >= L.idleMs) continue;
      rooms.set(restored.id, restored);
      if (restored.invite && restored.invite.hash) {
        inviteIndex.set(restored.invite.hash, restored.id);
      }
      if (restored.ip) ipCounts.set(restored.ip, (ipCounts.get(restored.ip) || 0) + 1);
    }
  }

  function persistNow() {
    if (storeAdapter && typeof storeAdapter.save === 'function') {
      try {
        storeAdapter.save(rooms.values());
      } catch {
        // Keep real-time room broadcasts alive if disk persistence hits a transient error.
      }
    }
  }

  function touch(room) {
    room.lastActive = now();
  }

  function emitChange(room) {
    persistNow();
    events.emit('change', room.id);
  }

  function clearInvite(room) {
    if (room.invite) inviteIndex.delete(room.invite.hash);
    room.invite = null;
  }

  function newInvite(room) {
    clearInvite(room);
    const token = randomToken(INVITE_BYTES);
    const hash = sha256(token);
    const expiresAt = now() + L.inviteMs;
    room.invite = { hash, expiresAt };
    inviteIndex.set(hash, room.id);
    return { token, expiresAt };
  }

  function getRoom(roomId) {
    if (typeof roomId !== 'string') return null;
    return rooms.get(roomId) || null;
  }

  function memberFor(room, sid) {
    const memberId = room.bySid.get(sid);
    return memberId ? room.members.get(memberId) || null : null;
  }

  function isHost(room, member) {
    return member.memberId === room.hostId;
  }

  function isCoHost(room, member) {
    return Boolean(room.coHosts && room.coHosts.has(member.memberId));
  }

  function canModerate(room, member) {
    return isHost(room, member) || isCoHost(room, member);
  }

  function addMember(room, sid, name) {
    const member = {
      memberId: randomToken(9),
      sid,
      name,
      online: true,
      offlineSince: null,
    };
    room.members.set(member.memberId, member);
    room.bySid.set(sid, member.memberId);
    return member;
  }

  function removeMember(room, member) {
    room.members.delete(member.memberId);
    room.bySid.delete(member.sid);
    room.skipVotes.delete(member.sid);
    if (room.coHosts) room.coHosts.delete(member.memberId);
    for (const q of room.queue) {
      if (q.votes) q.votes.delete(member.sid);
    }
    if (room.poll) {
      for (const opt of room.poll.options) opt.votes.delete(member.sid);
    }
  }

  function closeRoom(room, reason) {
    clearInvite(room);
    rooms.delete(room.id);
    const hosted = (ipCounts.get(room.ip) || 1) - 1;
    if (hosted > 0) ipCounts.set(room.ip, hosted);
    else ipCounts.delete(room.ip);
    persistNow();
    events.emit('closed', { roomId: room.id, reason });
  }

  function requireMember(roomId, sid) {
    const room = getRoom(roomId);
    const member = room ? memberFor(room, sid) : null;
    if (!room || !member) throw new RoomError('not_member');
    return { room, member };
  }

  function requireHost(roomId, sid) {
    const { room, member } = requireMember(roomId, sid);
    if (!isHost(room, member)) throw new RoomError('not_host');
    return { room, member };
  }

  function create({ sid, ip, name, roomName = '' }) {
    if (rooms.size >= L.maxRooms) throw new RoomError('capacity');
    const hosted = ipCounts.get(ip) || 0;
    if (hosted >= L.maxRoomsPerIp) throw new RoomError('limit_rooms');

    let id;
    do {
      id = randomToken(12);
    } while (rooms.has(id));

    const t = now();
    const room = {
      id,
      name: cleanText(roomName, ROOM_NAME_MAX) || 'Listening room',
      ip,
      hostId: null,
      members: new Map(),
      bySid: new Map(),
      banned: new Set(),
      invite: null,
      locked: false,
      hostOnlyControl: false,
      coHosts: new Set(),
      queueMode: 'normal',
      queue: [],
      suggestions: [],
      poll: null,
      skipVotes: new Set(),
      state: { videoId: null, playing: false, position: 0, updatedAt: t },
      chat: [],
      createdAt: t,
      lastActive: t,
    };

    const cleanName = cleanText(name, NAME_MAX);
    if (!cleanName) throw new RoomError('name_required');
    const host = addMember(room, sid, cleanName);
    room.hostId = host.memberId;
    rooms.set(id, room);
    ipCounts.set(ip, hosted + 1);

    const invite = newInvite(room);
    emitChange(room);
    return { room, invite };
  }

  // Returns the room for a valid, unexpired invite token. Throws otherwise.
  function findByInvite(token) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) {
      throw new RoomError('invite_invalid');
    }
    const hash = sha256(token);
    const roomId = inviteIndex.get(hash);
    const room = roomId ? rooms.get(roomId) : undefined;
    if (!room || !room.invite || room.invite.hash !== hash) {
      throw new RoomError('invite_invalid');
    }
    if (room.invite.expiresAt <= now()) throw new RoomError('invite_expired');
    return room;
  }

  function join({ inviteToken, sid, name }) {
    const room = findByInvite(inviteToken);
    if (room.banned.has(sid)) throw new RoomError('banned');

    const existing = memberFor(room, sid);
    if (existing) {
      // A member coming back (for example after a reload) is never refused by the lock.
      existing.online = true;
      existing.offlineSince = null;
      touch(room);
      emitChange(room);
      return room;
    }

    if (room.locked) throw new RoomError('locked');
    if (room.members.size >= L.maxMembers) throw new RoomError('full');

    const cleanName = cleanText(name, NAME_MAX);
    if (!cleanName) throw new RoomError('name_required');
    addMember(room, sid, cleanName);
    touch(room);
    emitChange(room);
    return room;
  }

  function resume({ roomId, sid }) {
    const { room, member } = requireMember(roomId, sid);
    member.online = true;
    member.offlineSince = null;
    touch(room);
    emitChange(room);
    return room;
  }

  function markOffline(roomId, sid) {
    const { room, member } = requireMember(roomId, sid);
    if (!member.online) return;
    member.online = false;
    member.offlineSince = now();
    emitChange(room);
  }

  // A host who leaves closes the room for everyone.
  function leave({ roomId, sid }) {
    const { room, member } = requireMember(roomId, sid);
    if (isHost(room, member)) {
      closeRoom(room, 'closed');
      return { closed: true };
    }
    removeMember(room, member);
    touch(room);
    emitChange(room);
    return { closed: false };
  }

  function kick({ roomId, sid, memberId }) {
    const { room } = requireHost(roomId, sid);
    const target = typeof memberId === 'string' ? room.members.get(memberId) : undefined;
    if (!target || isHost(room, target)) throw new RoomError('bad_target');

    room.banned.add(target.sid);
    removeMember(room, target);
    touch(room);
    emitChange(room);
    return { removedSid: target.sid };
  }

  function setSettings({ roomId, sid, locked, hostOnlyControl, roomName }) {
    const { room } = requireHost(roomId, sid);
    if (typeof locked !== 'boolean' || typeof hostOnlyControl !== 'boolean') {
      throw new RoomError('bad_input');
    }
    room.locked = locked;
    room.hostOnlyControl = hostOnlyControl;
    if (typeof roomName === 'string') {
      const cleaned = cleanText(roomName, ROOM_NAME_MAX);
      room.name = cleaned || 'Listening room';
    }
    touch(room);
    emitChange(room);
  }

  function transferHost({ roomId, sid, memberId }) {
    const { room, member } = requireHost(roomId, sid);
    const target = Array.from(room.members.values()).find((m) => m.memberId === memberId);
    if (!target) throw new RoomError('not_found');
    if (target.memberId === member.memberId) throw new RoomError('bad_input');
    const previousHostName = member.name;
    room.hostId = target.memberId;
    room.coHosts.delete(target.memberId);
    room.skipVotes.delete(target.sid);
    touch(room);
    emitChange(room);
    return { previousHostName, newHostName: target.name };
  }

  function setCoHost({ roomId, sid, memberId, enabled }) {
    const { room } = requireHost(roomId, sid);
    const target = typeof memberId === 'string' ? room.members.get(memberId) : undefined;
    if (!target || isHost(room, target)) throw new RoomError('bad_target');
    if (enabled) room.coHosts.add(target.memberId);
    else room.coHosts.delete(target.memberId);
    touch(room);
    emitChange(room);
    return { memberId: target.memberId, name: target.name, isCoHost: Boolean(enabled) };
  }

  function setQueueMode({ roomId, sid, mode }) {
    const { room, member } = requireMember(roomId, sid);
    if (room.hostOnlyControl && !canModerate(room, member)) throw new RoomError('not_host');
    if (typeof mode !== 'string' || !QUEUE_MODES.has(mode)) throw new RoomError('bad_input');
    room.queueMode = mode;
    touch(room);
    emitChange(room);
    return { queueMode: room.queueMode };
  }

  function voteTrack({ roomId, sid, itemId }) {
    const { room } = requireMember(roomId, sid);
    const idx = room.queue.findIndex((q) => q.id === itemId);
    if (idx < 1) throw new RoomError('bad_input');
    const item = room.queue[idx];
    if (!item.votes) item.votes = new Set();
    if (item.votes.has(sid)) item.votes.delete(sid);
    else item.votes.add(sid);
    touch(room);
    emitChange(room);
    return { itemId: item.id, votes: item.votes.size, votedByYou: item.votes.has(sid) };
  }

  function suggestTrack({ roomId, sid, videoId, title, source = 'youtube', sourceUrl = null }) {
    const { room, member } = requireMember(roomId, sid);
    if (typeof videoId !== 'string' || !MEDIA_ID_RE.test(videoId)) {
      throw new RoomError('bad_input');
    }
    if (room.suggestions.length >= MAX_SUGGESTIONS) throw new RoomError('queue_full');
    const sItem = {
      id: randomToken(8),
      videoId,
      title: cleanText(title, TITLE_MAX) || 'Untitled track',
      source: source === 'audio' || source === 'soundcloud' ? source : 'youtube',
      sourceUrl: typeof sourceUrl === 'string' && sourceUrl.startsWith('https://') ? sourceUrl.slice(0, 400) : null,
      byId: member.memberId,
      byName: member.name,
      at: now(),
    };
    room.suggestions.push(sItem);
    touch(room);
    emitChange(room);
    return sItem;
  }

  function approveSuggestion({ roomId, sid, suggestionId }) {
    const { room, member } = requireMember(roomId, sid);
    if (!canModerate(room, member)) throw new RoomError('not_host');
    const idx = room.suggestions.findIndex((s) => s.id === suggestionId);
    if (idx === -1) throw new RoomError('not_found');
    const [sItem] = room.suggestions.splice(idx, 1);
    const added = addToQueue({
      roomId,
      sid,
      videoId: sItem.videoId,
      title: sItem.title,
      source: sItem.source,
      sourceUrl: sItem.sourceUrl,
    });
    return { item: added, suggestionId };
  }

  function dismissSuggestion({ roomId, sid, suggestionId }) {
    const { room, member } = requireMember(roomId, sid);
    if (!canModerate(room, member)) throw new RoomError('not_host');
    const idx = room.suggestions.findIndex((s) => s.id === suggestionId);
    if (idx === -1) throw new RoomError('not_found');
    room.suggestions.splice(idx, 1);
    touch(room);
    emitChange(room);
    return { dismissed: true, suggestionId };
  }

  function createPoll({ roomId, sid, question, options }) {
    const { room, member } = requireMember(roomId, sid);
    const q = cleanText(question, POLL_Q_MAX);
    if (!q || !Array.isArray(options)) throw new RoomError('bad_input');
    const cleanedOpts = options
      .map((o) => cleanText(typeof o === 'string' ? o : '', POLL_OPT_MAX))
      .filter(Boolean)
      .slice(0, POLL_MAX_OPTS);
    if (cleanedOpts.length < 2) throw new RoomError('bad_input');
    room.poll = {
      id: randomToken(6),
      question: q,
      options: cleanedOpts.map((label, i) => ({ id: `opt_${i}`, label, votes: new Set() })),
      createdBy: member.name,
      createdAt: now(),
    };
    touch(room);
    emitChange(room);
    return pollView(room, sid);
  }

  function votePoll({ roomId, sid, pollId, optionId }) {
    const { room } = requireMember(roomId, sid);
    if (!room.poll || room.poll.id !== pollId) throw new RoomError('not_found');
    const target = room.poll.options.find((o) => o.id === optionId);
    if (!target) throw new RoomError('bad_input');
    for (const opt of room.poll.options) opt.votes.delete(sid);
    target.votes.add(sid);
    touch(room);
    emitChange(room);
    return pollView(room, sid);
  }

  function closePoll({ roomId, sid }) {
    const { room, member } = requireMember(roomId, sid);
    if (room.hostOnlyControl && !canModerate(room, member)) throw new RoomError('not_host');
    room.poll = null;
    touch(room);
    emitChange(room);
    return { closed: true };
  }

  function reorderQueue({ roomId, sid, itemId, toIndex }) {
    const { room, member } = requireMember(roomId, sid);
    if (room.hostOnlyControl && !canModerate(room, member)) throw new RoomError('not_host');
    const fromIndex = room.queue.findIndex((q) => q.id === itemId);
    if (fromIndex < 1) throw new RoomError('bad_input');
    const clampedTo = Math.max(1, Math.min(room.queue.length - 1, Math.trunc(Number(toIndex))));
    if (!Number.isFinite(clampedTo) || clampedTo === fromIndex) return room.queue;
    const [moved] = room.queue.splice(fromIndex, 1);
    room.queue.splice(clampedTo, 0, moved);
    touch(room);
    emitChange(room);
    return room.queue;
  }

  function rotateInvite({ roomId, sid }) {
    const { room } = requireHost(roomId, sid);
    touch(room);
    const inv = newInvite(room);
    persistNow();
    return inv;
  }

  function addToQueue({ roomId, sid, videoId, title, playNext = false, playNow = false, source = 'youtube', sourceUrl = null }) {
    const { room, member } = requireMember(roomId, sid);
    if (typeof videoId !== 'string' || !MEDIA_ID_RE.test(videoId)) {
      throw new RoomError('bad_input');
    }
    if (room.queue.length >= L.maxQueue) throw new RoomError('queue_full');

    const safeSource = source === 'audio' || source === 'soundcloud' ? source : 'youtube';
    const safeUrl = safeSource !== 'youtube' && typeof sourceUrl === 'string' && sourceUrl.startsWith('https://')
      ? sourceUrl.slice(0, 400)
      : null;

    const item = {
      id: randomToken(8),
      videoId,
      title: cleanText(title, TITLE_MAX) || 'Untitled video',
      addedBy: member.memberId,
      source: safeSource,
      sourceUrl: safeUrl,
      votes: new Set(),
    };

    // The first item is cued, never started. Someone must press Play.
    if (room.queue.length === 0) {
      room.state = { videoId, playing: false, position: 0, updatedAt: now() };
      room.queue.push(item);
    } else if (playNow && (!room.hostOnlyControl || canModerate(room, member))) {
      // Jump to this song and keep the rest of the queue.
      room.queue.splice(1, 0, item);
      advance(room, { preserveOrder: true });
    } else if (playNext && (!room.hostOnlyControl || canModerate(room, member))) {
      room.queue.splice(1, 0, item);
    } else {
      room.queue.push(item);
    }

    touch(room);
    emitChange(room);
    return item;
  }

  function removeFromQueue({ roomId, sid, itemId }) {
    const { room, member } = requireMember(roomId, sid);
    if (room.hostOnlyControl && !canModerate(room, member)) throw new RoomError('not_host');
    const idx = room.queue.findIndex((q) => q.id === itemId);
    if (idx === -1) throw new RoomError('bad_input');
    if (idx === 0) {
      advance(room);
    } else {
      room.queue.splice(idx, 1);
    }
    touch(room);
    emitChange(room);
    return { removed: true };
  }

  function moveInQueue({ roomId, sid, itemId, direction }) {
    const { room, member } = requireMember(roomId, sid);
    if (room.hostOnlyControl && !canModerate(room, member)) throw new RoomError('not_host');
    if (direction !== 'up' && direction !== 'down') throw new RoomError('bad_input');
    const idx = room.queue.findIndex((q) => q.id === itemId);
    // Never reorder index 0 (the currently playing track).
    if (idx <= 0) throw new RoomError('bad_input');
    const target = direction === 'up' ? idx - 1 : idx + 1;
    if (target <= 0 || target >= room.queue.length) return { moved: false };
    const [item] = room.queue.splice(idx, 1);
    room.queue.splice(target, 0, item);
    touch(room);
    emitChange(room);
    return { moved: true };
  }

  function skipVoteStatus(room) {
    const online = Array.from(room.members.values()).filter((m) => m.online).length || 1;
    const needed = Math.max(1, Math.floor(online / 2) + 1);
    return { count: room.skipVotes.size, needed };
  }

  function voteSkip({ roomId, sid }) {
    const { room } = requireMember(roomId, sid);
    if (room.queue.length === 0) throw new RoomError('empty');
    room.skipVotes.add(sid);
    const { count, needed } = skipVoteStatus(room);
    if (count >= needed) {
      advance(room);
      touch(room);
      emitChange(room);
      return { skipped: true, count: 0, needed };
    }
    touch(room);
    emitChange(room);
    return { skipped: false, count, needed };
  }

  // Moves to the next queued item, which starts from the beginning.
  function advance(room, { preserveOrder = false } = {}) {
    if (!preserveOrder && room.queue.length > 2) {
      if (room.queueMode === 'shuffle') {
        const pick = 1 + Math.floor(Math.random() * (room.queue.length - 1));
        const [chosen] = room.queue.splice(pick, 1);
        room.queue.splice(1, 0, chosen);
      } else if (room.queueMode === 'upvoted') {
        let bestIdx = 1;
        let bestVotes = (room.queue[1].votes ? room.queue[1].votes.size : 0);
        for (let i = 2; i < room.queue.length; i += 1) {
          const v = room.queue[i].votes ? room.queue[i].votes.size : 0;
          if (v > bestVotes) {
            bestVotes = v;
            bestIdx = i;
          }
        }
        if (bestIdx > 1) {
          const [chosen] = room.queue.splice(bestIdx, 1);
          room.queue.splice(1, 0, chosen);
        }
      }
    }
    room.queue.shift();
    room.skipVotes.clear();
    const next = room.queue[0];
    room.state = {
      videoId: next ? next.videoId : null,
      playing: Boolean(next),
      position: 0,
      updatedAt: now(),
    };
  }

  function control({ roomId, sid, action, position, videoId }) {
    const { room, member } = requireMember(roomId, sid);
    if (!ACTIONS.has(action)) throw new RoomError('bad_input');
    if (room.hostOnlyControl && !canModerate(room, member)) throw new RoomError('not_host');

    if (action === 'ended') {
      // A late or duplicate "ended" report for a video that is no longer current is ignored.
      const current = room.queue[0];
      if (!current || current.videoId !== videoId) return { changed: false };
      advance(room);
      touch(room);
      emitChange(room);
      return { changed: true };
    }

    if (room.queue.length === 0) throw new RoomError('empty');

    if (action === 'skip') {
      advance(room);
    } else {
      if (typeof position !== 'number' || !Number.isFinite(position)) {
        throw new RoomError('bad_input');
      }
      const at = now();
      const clamped = clampPosition(position);
      const current = room.state;

      if (action === 'play') {
        room.state = { videoId: current.videoId, playing: true, position: clamped, updatedAt: at };
      } else if (action === 'pause') {
        room.state = { videoId: current.videoId, playing: false, position: clamped, updatedAt: at };
      } else {
        // seek keeps the current playing state
        room.state = {
          videoId: current.videoId,
          playing: current.playing,
          position: clamped,
          updatedAt: at,
        };
      }
    }

    touch(room);
    emitChange(room);
    return { changed: true };
  }

  function addChat({ roomId, sid, text }) {
    const { room, member } = requireMember(roomId, sid);
    const body = cleanText(text, CHAT_MAX);
    if (!body) throw new RoomError('empty');

    const message = { name: member.name, text: body, at: now() };
    room.chat.push(message);
    while (room.chat.length > L.chatHistory) room.chat.shift();
    touch(room);
    persistNow();
    return message;
  }

  function get(roomId) {
    return getRoom(roomId);
  }

  function publicState(room) {
    const s = room.state;
    return {
      videoId: s.videoId,
      playing: s.playing,
      position: s.position,
      updatedAt: s.updatedAt,
      serverNow: now(),
    };
  }

  function queueView(room, sid) {
    return room.queue.map(({ id, videoId, title, addedBy, source, sourceUrl, votes }) => ({
      id,
      videoId,
      title,
      addedBy,
      source: source || 'youtube',
      sourceUrl: sourceUrl || null,
      votes: votes ? votes.size : 0,
      votedByYou: Boolean(votes && sid && votes.has(sid)),
    }));
  }

  function pollView(room, sid) {
    if (!room.poll) return null;
    return {
      id: room.poll.id,
      question: room.poll.question,
      createdBy: room.poll.createdBy,
      createdAt: room.poll.createdAt,
      options: room.poll.options.map((o) => ({
        id: o.id,
        label: o.label,
        votes: o.votes.size,
        votedByYou: Boolean(sid && o.votes.has(sid)),
      })),
    };
  }

  function membersView(room, sid) {
    return Array.from(room.members.values()).map((m) => ({
      memberId: m.memberId,
      name: m.name,
      isHost: isHost(room, m),
      isCoHost: isCoHost(room, m),
      isYou: m.sid === sid,
      online: m.online,
    }));
  }

  // The invite token is never included. Only the host sees the expiry time.
  function snapshot(room, sid) {
    const me = memberFor(room, sid);
    const youAreHost = Boolean(me) && isHost(room, me);
    return {
      roomId: room.id,
      roomName: room.name,
      isHost: youAreHost,
      isCoHost: Boolean(me) && isCoHost(room, me),
      locked: room.locked,
      hostOnlyControl: room.hostOnlyControl,
      queueMode: room.queueMode,
      queue: queueView(room, sid),
      suggestions: room.suggestions.slice(),
      poll: pollView(room, sid),
      members: membersView(room, sid),
      skipVotes: skipVoteStatus(room),
      state: publicState(room),
      chat: room.chat.slice(),
      invite: youAreHost && room.invite ? { expiresAt: room.invite.expiresAt } : null,
    };
  }

  function roomUpdate(room, sid) {
    const me = memberFor(room, sid);
    return {
      roomName: room.name,
      locked: room.locked,
      hostOnlyControl: room.hostOnlyControl,
      queueMode: room.queueMode,
      queue: queueView(room, sid),
      suggestions: room.suggestions.slice(),
      poll: pollView(room, sid),
      members: membersView(room, sid),
      skipVotes: skipVoteStatus(room),
      isHost: Boolean(me) && isHost(room, me),
      isCoHost: Boolean(me) && isCoHost(room, me),
    };
  }

  function sessionsOf(roomId) {
    const room = getRoom(roomId);
    return room ? Array.from(room.members.values(), (m) => m.sid) : [];
  }

  // Closes idle rooms and removes members who stayed offline past the grace period.
  // The host is never removed for being offline.
  function sweep() {
    const at = now();
    for (const room of Array.from(rooms.values())) {
      if (at - room.lastActive >= L.idleMs) {
        closeRoom(room, 'idle');
        continue;
      }
      let changed = false;
      const hostMember = room.members.get(room.hostId);
      if (hostMember && !hostMember.online && hostMember.offlineSince !== null && at - hostMember.offlineSince >= L.hostGraceMs) {
        const successor = Array.from(room.members.values()).find((m) => m.online && m.memberId !== room.hostId);
        if (successor) {
          const previousHostName = hostMember.name;
          room.hostId = successor.memberId;
          room.coHosts.delete(successor.memberId);
          room.skipVotes.delete(successor.sid);
          changed = true;
          events.emit('host_transferred', { roomId: room.id, previousHostName, newHostName: successor.name, auto: true });
        }
      }
      for (const member of Array.from(room.members.values())) {
        if (isHost(room, member) || member.online || member.offlineSince === null) continue;
        if (at - member.offlineSince >= L.graceMs) {
          removeMember(room, member);
          changed = true;
        }
      }
      if (changed) emitChange(room);
    }
  }

  return {
    limits: L,
    events,
    get,
    create,
    findByInvite,
    join,
    resume,
    markOffline,
    leave,
    kick,
    transferHost,
    setCoHost,
    setQueueMode,
    voteTrack,
    suggestTrack,
    approveSuggestion,
    dismissSuggestion,
    createPoll,
    votePoll,
    closePoll,
    setSettings,
    rotateInvite,
    addToQueue,
    removeFromQueue,
    moveInQueue,
    reorderQueue,
    voteSkip,
    control,
    addChat,
    requireMember,
    requireHost,
    snapshot,
    roomUpdate,
    publicState,
    sessionsOf,
    persistNow,
    sweep,
  };
}

module.exports = { createRoomStore, RoomError, DEFAULT_LIMITS, randomToken };