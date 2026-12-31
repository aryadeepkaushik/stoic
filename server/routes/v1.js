'use strict';

const crypto = require('node:crypto');
const { createLimiter } = require('../limits');
const { sanitizeText } = require('../security/permissions');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/**
 * Hardened, zero-dependency route binder for Stoic v1.0 additive endpoints.
 * Mounts onto an existing Express app without altering any existing /api/* routes.
 *
 * Security controls included:
 * - Per-IP and per-email rate limiting on auth and mutation routes
 * - Non-blocking async scrypt auth handlers
 * - Session-rotation hook (`onAuthSessionCreated`) to prevent session fixation
 * - Ownership enforcement on guest migration, permanent rooms, and scheduled parties
 * - Field whitelisting to prevent mass assignment
 */
function registerStoicV1Routes(
  app,
  { store, middleware = [], resolveOwner, limiter, onAuthSessionCreated } = {}
) {
  const rateLimiter = limiter || createLimiter({});

  const getOwner =
    resolveOwner ||
    ((req) => {
      if (req && req.user && req.user.id) return { id: req.user.id, isAuth: true };
      if (req && req.session && req.session.sid) return { id: `guest_${req.session.sid}`, isAuth: false };
      return null;
    });

  const guard = [...middleware];

  function clientKey(req) {
    return (req && (req.ip || (req.socket && req.socket.remoteAddress))) || 'unknown';
  }

  function allow(req, res, bucket, max, windowMs, customKey) {
    const key = `${bucket}:${customKey || clientKey(req)}`.slice(0, 256);
    if (rateLimiter.take(key, max, windowMs)) return true;
    res.status(429).json({ error: 'rate_limited' });
    return false;
  }

  function requireOwner(req, res) {
    const owner = getOwner(req);
    if (!owner) {
      res.status(401).json({ error: 'session_required' });
      return null;
    }
    return owner;
  }

  function requireAuth(req, res) {
    const owner = requireOwner(req, res);
    if (!owner) return null;
    if (!owner.isAuth) {
      res.status(401).json({ error: 'auth_required' });
      return null;
    }
    return owner;
  }

  /* ---- Optional Auth & Guest Migration ---- */
  app.post('/api/auth/register', ...guard, async (req, res) => {
    if (!allow(req, res, 'v1_reg', 10, HOUR)) return;
    try {
      const user = await store.registerUserAsync({
        email: req.body?.email,
        password: req.body?.password,
        displayName: sanitizeText(req.body?.displayName, 40)
      });
      if (typeof onAuthSessionCreated === 'function') {
        await onAuthSessionCreated(req, res, user);
      }
      if (res.set) res.set('Cache-Control', 'no-store');
      res.status(201).json({ user });
    } catch (err) {
      const code = err && err.message;
      const status = code === 'email_exists' ? 409 : 400;
      const safeError =
        code === 'email_exists' ||
        code === 'invalid_email' ||
        code === 'weak_password' ||
        code === 'password_too_long'
          ? code
          : 'registration_failed';
      res.status(status).json({ error: safeError });
    }
  });

  app.post('/api/auth/login', ...guard, async (req, res) => {
    if (!allow(req, res, 'v1_login_ip', 15, 15 * MINUTE)) return;
    const normEmail = String(req.body?.email || '').trim().toLowerCase().slice(0, 200);
    if (normEmail && !allow(req, res, 'v1_login_acct', 5, 15 * MINUTE, normEmail)) return;
    try {
      const user = await store.authenticateUserAsync({
        email: normEmail,
        password: req.body?.password
      });
      if (!user) return res.status(401).json({ error: 'invalid_credentials' });
      if (typeof onAuthSessionCreated === 'function') {
        await onAuthSessionCreated(req, res, user);
      }
      if (res.set) res.set('Cache-Control', 'no-store');
      res.json({ user });
    } catch {
      res.status(500).json({ error: 'server_error' });
    }
  });

  app.get('/api/auth/me', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = getOwner(req);
    if (res.set) res.set('Cache-Control', 'no-store');
    if (!owner || !owner.isAuth) return res.json({ user: null });
    res.json({ user: store.getUserById(owner.id) });
  });

  app.post('/api/auth/migrate-guest', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_migrate', 10, HOUR)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    // Security: derive guest identity ONLY from the verified server session cookie, never req.body.
    const verifiedGuestKey =
      req && req.session && typeof req.session.sid === 'string'
        ? `guest_${req.session.sid}`
        : null;
    if (!verifiedGuestKey) {
      return res.status(400).json({ error: 'missing_guest_session' });
    }
    try {
      const migrated = store.migrateGuestData(verifiedGuestKey, owner.id);
      res.json({ ok: true, migrated });
    } catch (err) {
      res.status(400).json({ error: 'migration_failed' });
    }
  });

  /* ---- Liked Songs ---- */
  app.get('/api/library/likes', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({ items: store.getLikes(owner.id, { query: req.query?.q || '' }) });
  });

  app.post('/api/library/likes', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    try {
      const result = store.likeSong(owner.id, {
        videoId: sanitizeText(req.body?.videoId, 32),
        title: sanitizeText(req.body?.title, 160),
        artist: sanitizeText(req.body?.artist, 120),
        thumbnailUrl: req.body?.thumbnailUrl
      });
      res.status(result.added ? 201 : 200).json(result);
    } catch {
      res.status(400).json({ error: 'invalid_song' });
    }
  });

  app.delete('/api/library/likes/:videoId', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json(store.unlikeSong(owner.id, sanitizeText(req.params.videoId, 32)));
  });

  /* ---- Personal Playlists ---- */
  app.get('/api/library/playlists', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({ items: store.getPlaylists(owner.id) });
  });

  app.post('/api/library/playlists', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 30, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    try {
      const playlist = store.createPlaylist(owner.id, {
        name: sanitizeText(req.body?.name, 80),
        description: sanitizeText(req.body?.description, 240)
      });
      res.status(201).json({ playlist });
    } catch {
      res.status(400).json({ error: 'invalid_name' });
    }
  });

  app.post('/api/library/playlists/:id/tracks', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    try {
      const playlist = store.addTrackToPlaylist(owner.id, sanitizeText(req.params.id, 64), {
        videoId: sanitizeText(req.body?.videoId, 32),
        title: sanitizeText(req.body?.title, 160),
        artist: sanitizeText(req.body?.artist, 120),
        thumbnailUrl: req.body?.thumbnailUrl
      });
      res.json({ playlist });
    } catch (err) {
      res.status(err.message === 'forbidden' ? 403 : 400).json({
        error: err.message === 'forbidden' ? 'forbidden' : 'bad_input'
      });
    }
  });

  /* ---- Persistent Listening History ---- */
  app.get('/api/history', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    const limit = Number(req.query?.limit || 50);
    res.json({ items: store.getHistory(owner.id, { limit, query: req.query?.q || '' }) });
  });

  app.post('/api/history', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    const entry = store.recordHistory(
      owner.id,
      {
        videoId: sanitizeText(req.body?.videoId, 32),
        title: sanitizeText(req.body?.title, 160),
        artist: sanitizeText(req.body?.artist, 120),
        thumbnailUrl: req.body?.thumbnailUrl
      },
      req.body?.roomId ? sanitizeText(req.body.roomId, 64) : null
    );
    res.status(entry ? 201 : 200).json({ entry });
  });

  app.delete('/api/history', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 20, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    store.clearHistory(owner.id);
    res.json({ ok: true });
  });

  /* ---- User Preferences ---- */
  app.get('/api/preferences', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({ preferences: store.getPreferences(owner.id) });
  });

  app.patch('/api/preferences', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 30, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({ preferences: store.updatePreferences(owner.id, req.body || {}) });
  });

  /* ---- Permanent Rooms ---- */
  app.get('/api/rooms/mine', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    res.json({ items: store.listRoomsByOwner(owner.id) });
  });

  app.post('/api/rooms/permanent', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 20, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    try {
      const requestedId = req.body?.id
        ? sanitizeText(req.body.id, 64)
        : `rm_${crypto.randomBytes(8).toString('hex')}`;
      const room = store.saveRoom(
        {
          id: requestedId,
          name: sanitizeText(req.body?.name, 60),
          ownerUserId: owner.id,
          isPermanent: true,
          isPublic: Boolean(req.body?.isPublic),
          isLocked: Boolean(req.body?.isLocked),
          hostOnly: Boolean(req.body?.hostOnly),
          theme: req.body?.theme,
          bannerUrl: req.body?.bannerUrl
        },
        owner.id
      );
      res.status(201).json({ room });
    } catch (err) {
      res.status(err.message === 'forbidden' ? 403 : 400).json({
        error: err.message === 'forbidden' ? 'forbidden' : 'invalid_room'
      });
    }
  });

  app.delete('/api/rooms/:id', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 20, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    try {
      const removed = store.deleteRoom(sanitizeText(req.params.id, 64), owner.id);
      if (!removed) return res.status(404).json({ error: 'not_found' });
      res.json({ ok: true });
    } catch {
      res.status(403).json({ error: 'forbidden' });
    }
  });

  /* ---- Scheduled Listening Parties ---- */
  app.get('/api/parties', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = requireOwner(req, res);
    if (!owner) return;
    res.json({ items: store.listUpcomingParties() });
  });

  app.post('/api/parties', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 20, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    const roomId = req.body?.roomId ? sanitizeText(req.body.roomId, 64) : null;
    if (roomId) {
      const room = store.getRoom(roomId);
      if (!room || room.ownerUserId !== owner.id) {
        return res.status(403).json({ error: 'forbidden' });
      }
    }
    try {
      const party = store.createParty({
        roomId,
        title: sanitizeText(req.body?.title, 100),
        description: sanitizeText(req.body?.description, 500),
        startsAtUtc: req.body?.startsAtUtc,
        timezone: sanitizeText(req.body?.timezone || 'UTC', 60),
        createdBy: owner.id
      });
      res.status(201).json({ party });
    } catch {
      res.status(400).json({ error: 'invalid_party' });
    }
  });

  app.delete('/api/parties/:id', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 20, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    try {
      const ok = store.cancelParty(sanitizeText(req.params.id, 64), owner.id);
      if (!ok) return res.status(404).json({ error: 'not_found' });
      res.json({ ok: true });
    } catch {
      res.status(403).json({ error: 'forbidden' });
    }
  });

  /* ---- In-App Notifications ---- */
  app.get('/api/notifications', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_read', 60, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    res.json({ items: store.getNotifications(owner.id) });
  });

  app.post('/api/notifications/:id/read', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 60, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    const ok = store.markNotificationRead(owner.id, sanitizeText(req.params.id, 64));
    if (!ok) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', ...guard, (req, res) => {
    if (!allow(req, res, 'v1_write', 20, MINUTE)) return;
    const owner = requireAuth(req, res);
    if (!owner) return;
    res.json({ ok: true, count: store.markAllNotificationsRead(owner.id) });
  });
}

module.exports = { registerStoicV1Routes };
