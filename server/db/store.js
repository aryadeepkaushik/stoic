'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };
const MIN_PASSWORD_LEN = 8;
const MAX_PASSWORD_LEN = 128;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_ROOM_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

function validatePasswordInput(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LEN) {
    throw new Error('weak_password');
  }
  if (password.length > MAX_PASSWORD_LEN) {
    throw new Error('password_too_long');
  }
}

function normalizeEmail(email) {
  const norm = String(email || '').trim().toLowerCase();
  if (!norm || norm.length > 254 || !EMAIL_RE.test(norm)) {
    throw new Error('invalid_email');
  }
  return norm;
}

function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, SCRYPT_KEYLEN, SCRYPT_OPTS, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

function hashPassword(password) {
  validatePasswordInput(password);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN, SCRYPT_OPTS).toString('hex');
  return `${salt}:${derived}`;
}

async function hashPasswordAsync(password) {
  validatePasswordInput(password);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt)).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || password.length === 0 || password.length > MAX_PASSWORD_LEN) return false;
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN, SCRYPT_OPTS);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

async function verifyPasswordAsync(password, stored) {
  if (typeof password !== 'string' || password.length === 0 || password.length > MAX_PASSWORD_LEN) return false;
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = await scryptAsync(password, salt);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function makeId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function defaultState() {
  return {
    users: {},         // userId -> user
    emails: {},        // lowercase email -> userId
    preferences: {},   // ownerId -> prefs
    likes: {},         // ownerId -> [{ videoId, title, artist, thumbnailUrl, likedAt }]
    playlists: {},     // playlistId -> { id, ownerId, name, description, tracks: [], createdAt }
    history: {},       // ownerId -> [{ id, videoId, title, artist, thumbnailUrl, roomId, playedAt }]
    rooms: {},         // roomId -> permanent room record
    parties: {},       // partyId -> scheduled listening party
    notifications: {}  // userId -> [{ id, type, title, body, targetUrl, readAt, createdAt }]
  };
}

/**
 * Zero-dependency persistent repository facade for Stoic v0.4.0+.
 * Uses atomic temp-file rename writes so restarts do not corrupt data.
 * Swap this adapter for Postgres/SQLite in production without changing callers.
 */
class StoicStore {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.data = defaultState();
    if (this.filePath) this.load();
  }

  load() {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw);
    this.data = { ...defaultState(), ...parsed };
  }

  persist() {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.renameSync(tmp, this.filePath);
  }

  /* ---- Optional User Accounts ---- */
  registerUser({ email, password, displayName }) {
    const normEmail = normalizeEmail(email);
    validatePasswordInput(password);
    if (this.data.emails[normEmail]) throw new Error('email_exists');

    const id = makeId('usr');
    const user = {
      id,
      email: normEmail,
      passwordHash: hashPassword(password),
      displayName: String(displayName || normEmail.split('@')[0]).trim().slice(0, 40),
      avatarUrl: null,
      createdAt: new Date().toISOString()
    };
    this.data.users[id] = user;
    this.data.emails[normEmail] = id;
    this.persist();
    return this._publicUser(user);
  }

  async registerUserAsync({ email, password, displayName }) {
    const normEmail = normalizeEmail(email);
    validatePasswordInput(password);
    if (this.data.emails[normEmail]) throw new Error('email_exists');

    const passwordHash = await hashPasswordAsync(password);
    if (this.data.emails[normEmail]) throw new Error('email_exists');
    const id = makeId('usr');
    const user = {
      id,
      email: normEmail,
      passwordHash,
      displayName: String(displayName || normEmail.split('@')[0]).trim().slice(0, 40),
      avatarUrl: null,
      createdAt: new Date().toISOString()
    };
    this.data.users[id] = user;
    this.data.emails[normEmail] = id;
    this.persist();
    return this._publicUser(user);
  }

  authenticateUser({ email, password }) {
    const normEmail = String(email || '').trim().toLowerCase();
    const id = this.data.emails[normEmail];
    if (!id) return null;
    const user = this.data.users[id];
    if (!user || !verifyPassword(password, user.passwordHash)) return null;
    return this._publicUser(user);
  }

  async authenticateUserAsync({ email, password }) {
    const normEmail = String(email || '').trim().toLowerCase();
    const id = this.data.emails[normEmail];
    if (!id) return null;
    const user = this.data.users[id];
    if (!user || !(await verifyPasswordAsync(password, user.passwordHash))) return null;
    return this._publicUser(user);
  }

  getUserById(userId) {
    const user = this.data.users[userId];
    return user ? this._publicUser(user) : null;
  }

  deleteUser(userId) {
    const user = this.data.users[userId];
    if (!user) return false;
    delete this.data.emails[user.email];
    delete this.data.users[userId];
    delete this.data.likes[userId];
    delete this.data.history[userId];
    delete this.data.preferences[userId];
    delete this.data.notifications[userId];
    for (const pid of Object.keys(this.data.playlists)) {
      if (this.data.playlists[pid].ownerId === userId) delete this.data.playlists[pid];
    }
    this.persist();
    return true;
  }

  _publicUser(u) {
    return {
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      createdAt: u.createdAt
    };
  }

  /* ---- Guest-to-Account Idempotent Migration ---- */
  migrateGuestData(guestKey, userId) {
    if (!this.data.users[userId]) throw new Error('user_not_found');
    if (!guestKey || guestKey === userId) return { likes: 0, history: 0, playlists: 0 };

    let movedLikes = 0;
    const gLikes = this.data.likes[guestKey] || [];
    const uLikes = this.data.likes[userId] || [];
    const seenLikes = new Set(uLikes.map((s) => s.videoId));
    for (const item of gLikes) {
      if (!seenLikes.has(item.videoId)) {
        uLikes.push(item);
        seenLikes.add(item.videoId);
        movedLikes++;
      }
    }
    this.data.likes[userId] = uLikes;
    delete this.data.likes[guestKey];

    let movedHistory = 0;
    const gHist = this.data.history[guestKey] || [];
    const uHist = this.data.history[userId] || [];
    const seenHist = new Set(uHist.map((h) => h.id));
    for (const item of gHist) {
      if (!seenHist.has(item.id)) {
        uHist.push(item);
        seenHist.add(item.id);
        movedHistory++;
      }
    }
    uHist.sort((a, b) => (a.playedAt < b.playedAt ? 1 : -1));
    this.data.history[userId] = uHist.slice(0, 500);
    delete this.data.history[guestKey];

    let movedPlaylists = 0;
    for (const pl of Object.values(this.data.playlists)) {
      if (pl.ownerId === guestKey) {
        pl.ownerId = userId;
        movedPlaylists++;
      }
    }

    this.persist();
    return { likes: movedLikes, history: movedHistory, playlists: movedPlaylists };
  }

  /* ---- Liked Songs ---- */
  likeSong(ownerId, song) {
    if (!ownerId || !song || !song.videoId) throw new Error('invalid_song');
    const list = this.data.likes[ownerId] || [];
    if (list.some((s) => s.videoId === song.videoId)) return { added: false, list };
    const entry = {
      videoId: String(song.videoId),
      title: String(song.title || '').slice(0, 160),
      artist: String(song.artist || '').slice(0, 120),
      thumbnailUrl: song.thumbnailUrl || null,
      likedAt: new Date().toISOString()
    };
    list.unshift(entry);
    this.data.likes[ownerId] = list;
    this.persist();
    return { added: true, entry, list };
  }

  unlikeSong(ownerId, videoId) {
    const list = this.data.likes[ownerId] || [];
    const next = list.filter((s) => s.videoId !== videoId);
    const removed = next.length !== list.length;
    this.data.likes[ownerId] = next;
    if (removed) this.persist();
    return { removed, list: next };
  }

  getLikes(ownerId, { query = '' } = {}) {
    const list = this.data.likes[ownerId] || [];
    const q = String(query).trim().toLowerCase();
    if (!q) return [...list];
    return list.filter(
      (s) => s.title.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q)
    );
  }

  /* ---- Personal Playlists ---- */
  createPlaylist(ownerId, { name, description = '' }) {
    const cleanName = String(name || '').trim().slice(0, 80);
    if (!cleanName) throw new Error('invalid_name');
    const id = makeId('pl');
    const pl = {
      id,
      ownerId,
      name: cleanName,
      description: String(description).slice(0, 240),
      tracks: [],
      createdAt: new Date().toISOString()
    };
    this.data.playlists[id] = pl;
    this.persist();
    return pl;
  }

  addTrackToPlaylist(ownerId, playlistId, song) {
    const pl = this.data.playlists[playlistId];
    if (!pl || pl.ownerId !== ownerId) throw new Error('forbidden');
    if (pl.tracks.some((t) => t.videoId === song.videoId)) return pl;
    pl.tracks.push({
      videoId: String(song.videoId),
      title: String(song.title || '').slice(0, 160),
      artist: String(song.artist || '').slice(0, 120),
      thumbnailUrl: song.thumbnailUrl || null,
      addedAt: new Date().toISOString()
    });
    this.persist();
    return pl;
  }

  getPlaylists(ownerId) {
    return Object.values(this.data.playlists).filter((p) => p.ownerId === ownerId);
  }

  /* ---- Persistent Listening History ---- */
  recordHistory(ownerId, song, roomId = null) {
    const prefs = this.getPreferences(ownerId);
    if (prefs.historyEnabled === false) return null;
    const entry = {
      id: makeId('hst'),
      videoId: String(song.videoId),
      title: String(song.title || '').slice(0, 160),
      artist: String(song.artist || '').slice(0, 120),
      thumbnailUrl: song.thumbnailUrl || null,
      roomId,
      playedAt: new Date().toISOString()
    };
    const list = this.data.history[ownerId] || [];
    list.unshift(entry);
    this.data.history[ownerId] = list.slice(0, 500);
    this.persist();
    return entry;
  }

  getHistory(ownerId, { limit = 50, query = '' } = {}) {
    const list = this.data.history[ownerId] || [];
    const q = String(query).trim().toLowerCase();
    const filtered = q
      ? list.filter((h) => h.title.toLowerCase().includes(q) || h.artist.toLowerCase().includes(q))
      : list;
    return filtered.slice(0, Math.min(200, Math.max(1, limit)));
  }

  clearHistory(ownerId) {
    this.data.history[ownerId] = [];
    this.persist();
    return true;
  }

  /* ---- Preferences ---- */
  getPreferences(ownerId) {
    return {
      theme: 'dark',
      accent: 'ice',
      autoplay: true,
      historyEnabled: true,
      notifPrefs: { joins: true, hostChanges: true, partyReminders: true },
      ...(this.data.preferences[ownerId] || {})
    };
  }

  updatePreferences(ownerId, patch) {
    const current = this.getPreferences(ownerId);
    const allowedThemes = new Set(['dark', 'amoled', 'light', 'system']);
    const allowedAccents = new Set(['ice', 'amber', 'violet', 'emerald']);
    const next = {
      ...current,
      ...(patch.theme && allowedThemes.has(patch.theme) ? { theme: patch.theme } : {}),
      ...(patch.accent && allowedAccents.has(patch.accent) ? { accent: patch.accent } : {}),
      ...(typeof patch.autoplay === 'boolean' ? { autoplay: patch.autoplay } : {}),
      ...(typeof patch.historyEnabled === 'boolean' ? { historyEnabled: patch.historyEnabled } : {}),
      ...(patch.notifPrefs && typeof patch.notifPrefs === 'object'
        ? { notifPrefs: { ...current.notifPrefs, ...patch.notifPrefs } }
        : {})
    };
    this.data.preferences[ownerId] = next;
    this.persist();
    return next;
  }

  /* ---- Permanent Rooms ---- */
  saveRoom(room, requesterUserId = null) {
    if (!room || !room.id || !SAFE_ROOM_ID_RE.test(String(room.id))) throw new Error('invalid_room');
    const existing = this.data.rooms[room.id];
    if (existing && requesterUserId && existing.ownerUserId !== requesterUserId) {
      throw new Error('forbidden');
    }
    const record = {
      id: String(room.id),
      name: String(room.name || 'Untitled room').slice(0, 60),
      ownerUserId: existing ? existing.ownerUserId : (room.ownerUserId || null),
      isPermanent: Boolean(room.isPermanent),
      isPublic: Boolean(room.isPublic),
      isLocked: Boolean(room.isLocked),
      hostOnly: Boolean(room.hostOnly),
      theme: room.theme && typeof room.theme === 'object'
        ? { accent: String(room.theme.accent || 'ice').slice(0, 20), vibe: String(room.theme.vibe || 'default').slice(0, 20) }
        : { accent: 'ice', vibe: 'default' },
      bannerUrl: typeof room.bannerUrl === 'string' && /^https?:\/\//i.test(room.bannerUrl)
        ? room.bannerUrl.slice(0, 500)
        : null,
      updatedAt: new Date().toISOString()
    };
    this.data.rooms[record.id] = record;
    this.persist();
    return record;
  }

  getRoom(roomId) {
    return this.data.rooms[roomId] || null;
  }

  listRoomsByOwner(ownerUserId) {
    return Object.values(this.data.rooms).filter((r) => r.ownerUserId === ownerUserId);
  }

  deleteRoom(roomId, requesterUserId) {
    const room = this.data.rooms[roomId];
    if (!room) return false;
    if (room.ownerUserId !== requesterUserId) throw new Error('forbidden');
    delete this.data.rooms[roomId];
    this.persist();
    return true;
  }

  /* ---- Scheduled Listening Parties ---- */
  createParty({ roomId, title, description = '', startsAtUtc, timezone = 'UTC', createdBy }) {
    const ts = Date.parse(startsAtUtc);
    if (!title || Number.isNaN(ts)) throw new Error('invalid_party');
    const id = makeId('pty');
    const party = {
      id,
      roomId: roomId || null,
      title: String(title).trim().slice(0, 100),
      description: String(description).slice(0, 500),
      startsAtUtc: new Date(ts).toISOString(),
      timezone: String(timezone || 'UTC'),
      status: 'scheduled',
      createdBy,
      createdAt: new Date().toISOString()
    };
    this.data.parties[id] = party;
    this.persist();
    return party;
  }

  listUpcomingParties(nowMs = Date.now()) {
    return Object.values(this.data.parties)
      .filter((p) => p.status === 'scheduled' && Date.parse(p.startsAtUtc) >= nowMs - 60_000)
      .sort((a, b) => Date.parse(a.startsAtUtc) - Date.parse(b.startsAtUtc));
  }

  cancelParty(partyId, requesterId) {
    const p = this.data.parties[partyId];
    if (!p) return false;
    if (p.createdBy !== requesterId) throw new Error('forbidden');
    p.status = 'cancelled';
    this.persist();
    return true;
  }

  /* ---- In-App Notifications ---- */
  createNotification({ userId, type, title, body = '', targetUrl = null }) {
    if (!userId || !title) throw new Error('invalid_notification');
    const entry = {
      id: makeId('ntf'),
      userId,
      type: String(type || 'room'),
      title: String(title).slice(0, 120),
      body: String(body).slice(0, 280),
      targetUrl,
      readAt: null,
      createdAt: new Date().toISOString()
    };
    const list = this.data.notifications[userId] || [];
    list.unshift(entry);
    this.data.notifications[userId] = list.slice(0, 100);
    this.persist();
    return entry;
  }

  getNotifications(userId) {
    return [...(this.data.notifications[userId] || [])];
  }

  markNotificationRead(userId, notifId) {
    const list = this.data.notifications[userId] || [];
    const target = list.find((n) => n.id === notifId);
    if (!target) return false;
    if (!target.readAt) {
      target.readAt = new Date().toISOString();
      this.persist();
    }
    return true;
  }

  markAllNotificationsRead(userId) {
    const list = this.data.notifications[userId] || [];
    const now = new Date().toISOString();
    let changed = 0;
    for (const n of list) {
      if (!n.readAt) {
        n.readAt = now;
        changed++;
      }
    }
    if (changed > 0) this.persist();
    return changed;
  }
}

module.exports = { StoicStore, hashPassword, verifyPassword, hashPasswordAsync, verifyPasswordAsync, MIN_PASSWORD_LEN, MAX_PASSWORD_LEN };
