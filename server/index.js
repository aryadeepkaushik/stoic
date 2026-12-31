'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const express = require('express');
const helmet = require('helmet');
const { Server } = require('socket.io');

const { createLimiter } = require('./limits');
const { createSessionStore, COOKIE } = require('./sessions');
const { createRoomStore, RoomError, DEFAULT_LIMITS } = require('./rooms');
const { createYouTubeService, YouTubeError } = require('./youtube');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const SWEEP_MS = MINUTE;
const WEEK_SECONDS = 604800;
const MAX_SOCKETS_PER_IP = 50;
const MAX_SOCKET_PAYLOAD = 10000;
const MAX_QUERY_LENGTH = 200;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DEFAULT_ORIGIN = 'http://localhost:3000';
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

const CSP_DIRECTIVES = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", 'https://www.youtube.com'],
  styleSrc: ["'self'"],
  imgSrc: ["'self'", 'data:', 'https://i.ytimg.com'],
  connectSrc: ["'self'"],
  frameSrc: ['https://www.youtube.com'],
  mediaSrc: ["'self'", 'https:'],
  workerSrc: ["'self'"],
  manifestSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
};

// Maps YouTube service error codes to the codes the browser understands.
const YT_CODES = {
  invalid_id: 'invalid_link',
  not_found: 'video_not_found',
  not_embeddable: 'not_embeddable',
  upstream: 'lookup_failed',
  disabled: 'search_disabled',
  query: 'bad_input',
};

// Errors raised by this file itself (rate limits, bad input, session problems).
class ClientError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ClientError';
    this.code = code;
  }
}

// Logs the error name and location only. Never logs messages, links, or tokens.
function logError(where, err) {
  const name = err && typeof err.name === 'string' ? err.name : 'UnknownError';
  console.error(`[stoic] ${where}: ${name}`);
}

function errorCode(err) {
  if (err instanceof ClientError || err instanceof RoomError) return err.code;
  if (err instanceof YouTubeError && YT_CODES[err.code]) return YT_CODES[err.code];
  return 'server_error';
}

function isCode(err, code) {
  return Boolean(err) && err.code === code;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function parseOrigins(value) {
  return String(value || DEFAULT_ORIGIN)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function clientIp(socket, trustHops) {
  const address = socket.handshake.address || 'unknown';
  if (!trustHops || trustHops <= 0) return address;
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (typeof forwarded !== 'string') return address;
  const hops = forwarded.split(',').map((item) => item.trim()).filter(Boolean);
  if (hops.length === 0) return address;
  return hops[Math.max(0, hops.length - trustHops)];
}

const roomChannel = (roomId) => `room:${roomId}`;
const memberChannel = (memberId) => `member:${memberId}`;

function memberOf(room, sid) {
  for (const member of room.members.values()) {
    if (member.sid === sid) return member;
  }
  return null;
}

// Tells a socket why it lost access. Disconnects it only when asked to.
function notify(socket, reason, { disconnect }) {
  socket.emit('kicked', { reason });
  if (disconnect) socket.disconnect(true);
}

function clearRoomChannels(socket) {
  const { roomId, memberId } = socket.data;
  if (roomId) socket.leave(roomChannel(roomId));
  if (memberId) socket.leave(memberChannel(memberId));
  socket.data.roomId = null;
  socket.data.memberId = null;
}

function currentRoomId(socket) {
  if (!socket.data.roomId) throw new ClientError('not_member');
  return socket.data.roomId;
}

function need(allowed) {
  if (!allowed) throw new ClientError('rate_limited');
}

function createStoicServer({ env = process.env, youtube, roomStore, sessionStore } = {}) {
  const trustHops = Number.parseInt(env.TRUST_PROXY || '0', 10) || 0;
  const trustProxy = trustHops > 0;
  const isProduction = env.NODE_ENV === 'production';
  const allowedOrigins = parseOrigins(env.ALLOWED_ORIGINS);
  if (!isProduction && allowedOrigins.some((o) => o.startsWith('https://'))) {
    console.warn('[stoic] WARNING: HTTPS origin configured without NODE_ENV=production; Secure cookies and HSTS are disabled.');
  }

  const yt = youtube || createYouTubeService({ apiKey: env.YOUTUBE_API_KEY || '', oembedFallback: true });
  const store = roomStore || createRoomStore({ limits: DEFAULT_LIMITS });
  const sessions = sessionStore || createSessionStore({});
  const limiter = createLimiter({});
  const ipCounts = new Map();

  const perSession = (socket, bucket, max, windowMs) =>
    limiter.take(`${bucket}:s:${socket.data.sid}`, max, windowMs);
  const perIp = (socket, bucket, max, windowMs) =>
    limiter.take(`${bucket}:i:${socket.data.ip}`, max, windowMs);

  function limitHttp(name, max, windowMs) {
    return (req, res, next) => {
      if (limiter.take(`${name}:${req.ip}`, max, windowMs)) return next();
      return res.status(429).json({ error: 'rate_limited' });
    };
  }

  function requireStoicHeader(req, res, next) {
    if (req.get('X-Stoic') === '1') return next();
    return res.status(403).json({ error: 'forbidden' });
  }

  function setCookie(res, value, maxAge) {
    const parts = [
      `${COOKIE}=${value}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAge}`,
    ];
    if (isProduction) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  // ---------- Express ----------

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy ? trustHops : false);

  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: CSP_DIRECTIVES },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      hsts: isProduction ? { maxAge: 15552000, includeSubDomains: true } : false,
    }),
  );

  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    next();
  });

  app.use(express.json({ limit: '4kb' }));
  // Lightweight built-in gzip compression for static text assets (zero extra dependencies)
  const gzipCache = new Map();
  const COMPRESSIBLE_EXT = new Set(['.html', '.css', '.js', '.svg', '.json', '.xml', '.txt']);
  const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
  };

  function cacheControlFor(filePath) {
    const rel = path.relative(PUBLIC_DIR, filePath).replace(/\\/g, '/');
    if (rel.startsWith('fonts/')) return 'public, max-age=31536000, immutable';
    if (rel === 'sw.js' || rel.endsWith('.html')) return 'no-cache';
    if (rel.endsWith('.css') || rel.endsWith('.js')) {
      return 'public, max-age=0, must-revalidate';
    }
    if (rel.endsWith('.svg') || rel.endsWith('.png')) {
      return 'public, max-age=3600';
    }
    return 'public, max-age=300';
  }

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const accept = String(req.headers['accept-encoding'] || '');
    if (!accept.includes('gzip')) return next();
    let reqPath = req.path === '/' ? '/index.html' : req.path;
    const ext = path.extname(reqPath).toLowerCase();
    if (!COMPRESSIBLE_EXT.has(ext)) return next();

    const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(PUBLIC_DIR, safeRel);
    if (!fullPath.startsWith(PUBLIC_DIR + path.sep)) return next();

    fs.stat(fullPath, (statErr, stat) => {
      if (statErr || !stat.isFile()) return next();
      const cacheKey = `${fullPath}:${stat.mtimeMs}:${stat.size}`;
      const cc = cacheControlFor(fullPath);

      const sendBuf = (buf) => {
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', cc);
        res.setHeader('Content-Length', buf.length);
        if (req.method === 'HEAD') return res.status(200).end();
        return res.status(200).end(buf);
      };

      if (gzipCache.has(cacheKey)) return sendBuf(gzipCache.get(cacheKey));
      fs.readFile(fullPath, (readErr, raw) => {
        if (readErr) return next();
        zlib.gzip(raw, { level: 6 }, (gzErr, gz) => {
          if (gzErr) return next();
          if (gzipCache.size > 64) gzipCache.clear();
          gzipCache.set(cacheKey, gz);
          return sendBuf(gz);
        });
      });
    });
  });

  app.use(express.static(PUBLIC_DIR, {
    dotfiles: 'ignore',
    setHeaders(res, filePath) {
      res.setHeader('Cache-Control', cacheControlFor(filePath));
    },
  }));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      ok: true,
      serverNow: Date.now(),
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  app.get('/api/time', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(200).json({ serverNow: Date.now() });
  });

  app.post(
    '/api/session',
    limitHttp('session', 60, MINUTE),
    requireStoicHeader,
    (req, res) => {
      let sid = sessions.fromCookieHeader(req.headers.cookie);
      if (!sid || !sessions.isValid(sid)) {
        // Stops one address from filling the session store.
        if (!limiter.take(`newsid:${req.ip}`, 200, HOUR)) {
          res.status(429).json({ error: 'rate_limited' });
          return;
        }
        sid = sessions.create();
        if (!sid) {
          res.status(503).json({ error: 'busy' });
          return;
        }
      }
      res.set('Cache-Control', 'no-store');
      setCookie(res, sid, WEEK_SECONDS);
      res.json({ ok: true, searchEnabled: yt.enabled });
    },
  );

  app.post(
    '/api/logout',
    limitHttp('logout', 30, MINUTE),
    requireStoicHeader,
    (req, res) => {
      const sid = sessions.fromCookieHeader(req.headers.cookie);
      if (sid) {
        disconnectSession(sid, 'session_ended');
        sessions.destroy(sid);
      }
      res.set('Cache-Control', 'no-store');
      setCookie(res, '', 0);
      res.json({ ok: true });
    },
  );

  async function fetchJsonWithTimeout(url, timeoutMs = 5500) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        redirect: 'error',
        headers: { 'User-Agent': 'Stoic/0.4 (listening room)', Accept: 'application/json' },
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const text = await res.text();
      if (text.length > 250000) return null;
      return JSON.parse(text);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  app.get('/api/lyrics', limitHttp('lyrics', 30, MINUTE), requireStoicHeader, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const sid = sessions.fromCookieHeader(req.headers.cookie);
    if (!sid || !sessions.isValid(sid)) {
      res.status(401).json({ error: 'no_session' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    const artist = typeof req.query.artist === 'string' ? req.query.artist.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (q.length < 2) {
      res.status(400).json({ error: 'bad_input' });
      return;
    }

    const normTokens = (s) => String(s || '')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2);

    const trackMatches = (candidateTitle, wantTitle) => {
      const wantTokens = normTokens(wantTitle);
      if (!wantTokens.length) return false;
      const candLow = String(candidateTitle || '').toLowerCase();
      const candTokens = new Set(normTokens(candidateTitle));
      if (candLow.includes(String(wantTitle || '').toLowerCase())) return true;
      const hits = wantTokens.filter((w) => candTokens.has(w)).length;
      return hits >= Math.ceil(wantTokens.length * 0.6);
    };

    const pickBest = (list, wantTitle) => {
      if (!Array.isArray(list) || !list.length) return null;
      const matched = list.filter((item) => item && (item.syncedLyrics || item.plainLyrics) && trackMatches(item.trackName, wantTitle));
      if (!matched.length) return null;
      return matched.find((item) => item.syncedLyrics) || matched[0];
    };

    // Strip artist name from q to isolate bare track title for better matching
    let bareTitle = q;
    if (artist) {
      const escaped = artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      bareTitle = q.replace(new RegExp(escaped, 'gi'), ' ').replace(/\s+/g, ' ').trim();
    }
    if (bareTitle.length < 2) bareTitle = q;

    const attempts = [];
    if (artist && bareTitle !== artist) {
      attempts.push(`https://lrclib.net/api/search?track_name=${encodeURIComponent(bareTitle)}&artist_name=${encodeURIComponent(artist)}`);
      attempts.push(`https://lrclib.net/api/search?q=${encodeURIComponent(`${bareTitle} ${artist}`)}`);
    }
    attempts.push(`https://lrclib.net/api/search?q=${encodeURIComponent(bareTitle)}`);

    for (const url of attempts) {
      const list = await fetchJsonWithTimeout(url);
      const best = pickBest(list, bareTitle);
      if (best) {
        res.json({
          found: true,
          source: 'lrclib',
          trackName: best.trackName ? String(best.trackName).slice(0, 120) : bareTitle,
          artistName: best.artistName ? String(best.artistName).slice(0, 100) : artist,
          syncedLyrics: best.syncedLyrics ? String(best.syncedLyrics).slice(0, 40000) : '',
          plainLyrics: best.plainLyrics ? String(best.plainLyrics).slice(0, 40000) : '',
        });
        return;
      }
    }

    // Fallback: free api.lyrics.ovh (plain lyrics) when we have artist + title
    if (artist && bareTitle.length >= 2) {
      const ovh = await fetchJsonWithTimeout(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(bareTitle)}`,
        5000,
      );
      if (ovh && typeof ovh.lyrics === 'string' && ovh.lyrics.trim()) {
        res.json({
          found: true,
          source: 'lyrics.ovh',
          trackName: bareTitle,
          artistName: artist,
          syncedLyrics: '',
          plainLyrics: ovh.lyrics.trim().slice(0, 40000),
        });
        return;
      }
    }

    res.json({ found: false });
  });

  app.get('/api/search', limitHttp('search', 30, MINUTE), requireStoicHeader, async (req, res) => {
    res.set('Cache-Control', 'no-store');

    const sid = sessions.fromCookieHeader(req.headers.cookie);
    if (!sid || !sessions.isValid(sid)) {
      res.status(401).json({ error: 'no_session' });
      return;
    }
    if (!yt.enabled) {
      res.status(503).json({ error: 'search_disabled' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (q.length > MAX_QUERY_LENGTH) {
      res.status(400).json({ error: 'bad_query' });
      return;
    }

    try {
      const results = await yt.search(q, { musicOnly: req.query.music === '1' });
      res.json(results);
    } catch (err) {
      if (isCode(err, 'disabled')) {
        res.status(503).json({ error: 'search_disabled' });
      } else if (isCode(err, 'query')) {
        res.status(400).json({ error: 'bad_query' });
      } else {
        const status = err && Number.isInteger(err.status) ? err.status : 0;
        const reason = err && typeof err.reason === 'string' ? err.reason : 'unknown';
        const detail = err && typeof err.detail === 'string' && err.detail ? ` msg=${JSON.stringify(err.detail)}` : '';
        console.error(`[stoic] search: upstream status=${status} reason=${reason}${detail}`);
        if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
          res.status(429).json({ error: 'search_quota' });
        } else {
          res.status(502).json({ error: 'search_failed', reason });
        }
      }
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  app.use((req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  // Error handler: never returns stack traces or raw error messages.
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'bad_input' });
    }
    const status =
      Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) {
      logError('http', err);
      return res.status(500).json({ error: 'server_error' });
    }
    return res.status(status).json({ error: 'bad_request' });
  });

  // ---------- Socket.IO ----------

  const server = http.createServer(app);

  const io = new Server(server, {
    maxHttpBufferSize: MAX_SOCKET_PAYLOAD,
    allowRequest: (req, callback) => {
      // Browsers send Origin on WebSocket handshakes and on cross-site requests.
      // A same-origin polling request may omit it, so a missing Origin is allowed.
      // The session cookie is still required on every connection.
      const origin = req.headers.origin;
      const isWsUpgrade =
        typeof req.headers.upgrade === 'string' &&
        req.headers.upgrade.toLowerCase() === 'websocket';
      if (origin === undefined) {
        callback(null, !isWsUpgrade);
        return;
      }
      callback(null, allowedOrigins.includes(origin));
    },
  });

  function emitActivity(roomId, text) {
    if (!roomId || typeof text !== 'string' || !text.trim()) return;
    io.to(roomChannel(roomId)).emit('activity', { text: text.trim().slice(0, 160), at: Date.now() });
  }

  function disconnectSession(sid, reason) {
    for (const socket of Array.from(io.sockets.sockets.values())) {
      if (socket.data.sid === sid) notify(socket, reason, { disconnect: true });
    }
  }

  // Marks a member offline only when no other open socket of that session is in the room.
  function goOfflineIfLast(roomId, sid, exceptSocketId) {
    for (const other of io.sockets.sockets.values()) {
      if (other.id !== exceptSocketId && other.data.sid === sid && other.data.roomId === roomId) {
        return;
      }
    }
    try {
      store.markOffline(roomId, sid);
    } catch {
      // The room may already be closed. Nothing else to update.
    }
  }

  function attachSocket(socket, room, member) {
    const previousRoomId = socket.data.roomId;
    clearRoomChannels(socket);
    if (previousRoomId && previousRoomId !== room.id) {
      goOfflineIfLast(previousRoomId, socket.data.sid, socket.id);
    }
    socket.join(roomChannel(room.id));
    socket.join(memberChannel(member.memberId));
    socket.data.roomId = room.id;
    socket.data.memberId = member.memberId;
  }

  // Every event: checks the session, runs the handler, and always acknowledges.
  function handle(socket, event, fn) {
    socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (!sessions.isValid(socket.data.sid)) {
          notify(socket, 'session_expired', { disconnect: true });
          throw new ClientError('session_expired');
        }
        const result = await fn(payload);
        reply({ ok: true, ...(result || {}) });
      } catch (err) {
        const code = errorCode(err);
        if (code === 'server_error') logError(event, err);
        reply({ ok: false, error: code });
      }
    });
  }

  io.use((socket, next) => {
    const sid = sessions.fromCookieHeader(socket.handshake.headers.cookie);
    if (!sid || !sessions.isValid(sid)) return next(new Error('unauthorized'));

    const ip = clientIp(socket, trustHops);
    const open = ipCounts.get(ip) || 0;
    if (open >= MAX_SOCKETS_PER_IP) return next(new Error('too_many_connections'));
    ipCounts.set(ip, open + 1);

    socket.data.sid = sid;
    socket.data.ip = ip;
    socket.data.roomId = null;
    socket.data.memberId = null;
    return next();
  });

  // ---------- Store events ----------

  store.events.on('change', (roomId) => {
    const room = store.get(roomId);
    if (!room) return;
    io.to(roomChannel(roomId)).emit('state', store.publicState(room));
    for (const member of room.members.values()) {
      io.to(memberChannel(member.memberId)).emit(
        'room:update',
        store.roomUpdate(room, member.sid),
      );
    }
  });

  store.events.on('host_transferred', ({ roomId, previousHostName, newHostName, auto }) => {
    const note = auto
      ? `${newHostName} is now host (${previousHostName} disconnected)`
      : `${previousHostName} passed host to ${newHostName}`;
    emitActivity(roomId, note);
  });

  store.events.on('closed', ({ roomId, reason }) => {
    for (const socket of Array.from(io.sockets.sockets.values())) {
      if (socket.data.roomId === roomId) {
        clearRoomChannels(socket);
        notify(socket, reason, { disconnect: false });
      }
    }
  });

  // ---------- Socket events ----------

  io.on('connection', (socket) => {
    socket.on('disconnect', () => {
      const ip = socket.data.ip;
      const open = (ipCounts.get(ip) || 1) - 1;
      if (open > 0) ipCounts.set(ip, open);
      else ipCounts.delete(ip);

      if (socket.data.roomId) {
        goOfflineIfLast(socket.data.roomId, socket.data.sid, socket.id);
      }
      socket.data.roomId = null;
      socket.data.memberId = null;
    });

    handle(socket, 'room:create', (payload) => {
      need(perIp(socket, 'create', 10, HOUR));
      const body = asObject(payload);
      const sid = socket.data.sid;
      const name = typeof body.name === 'string' ? body.name : '';
      const roomName = typeof body.roomName === 'string' ? body.roomName : '';

      const { room, invite } = store.create({ sid, ip: socket.data.ip, name, roomName });
      const member = memberOf(room, sid);
      if (!member) throw new Error('member missing after create');
      attachSocket(socket, room, member);

      return { ...store.snapshot(room, sid), invite };
    });

    handle(socket, 'room:join', (payload) => {
      need(perIp(socket, 'join', 30, MINUTE));
      const body = asObject(payload);
      const sid = socket.data.sid;
      const inviteToken = typeof body.inviteToken === 'string' ? body.inviteToken : '';
      const name = typeof body.name === 'string' ? body.name : '';

      const room = store.join({ inviteToken, sid, name });
      const member = memberOf(room, sid);
      if (!member) throw new Error('member missing after join');
      attachSocket(socket, room, member);

      return store.snapshot(room, sid);
    });

    handle(socket, 'room:resume', (payload) => {
      need(perSession(socket, 'resume', 30, MINUTE));
      const body = asObject(payload);
      const sid = socket.data.sid;
      const roomId = typeof body.roomId === 'string' ? body.roomId : '';

      if (!store.get(roomId)) throw new ClientError('not_found');
      store.resume({ roomId, sid });
      const { room, member } = store.requireMember(roomId, sid);
      attachSocket(socket, room, member);

      return store.snapshot(room, sid);
    });

    handle(socket, 'room:leave', () => {
      need(perSession(socket, 'leave', 30, MINUTE));
      const { roomId, sid } = socket.data;
      if (!roomId) return {};

      clearRoomChannels(socket);
      try {
        store.leave({ roomId, sid });
      } catch (err) {
        if (!isCode(err, 'not_member')) throw err;
      }
      return {};
    });

    handle(socket, 'room:settings', (payload) => {
      need(perSession(socket, 'settings', 30, MINUTE));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      const { room } = store.requireHost(roomId, sid);

      for (const key of ['locked', 'hostOnlyControl']) {
        if (body[key] !== undefined && typeof body[key] !== 'boolean') {
          throw new ClientError('bad_input');
        }
      }

      store.setSettings({
        roomId,
        sid,
        locked: typeof body.locked === 'boolean' ? body.locked : room.locked,
        hostOnlyControl:
          typeof body.hostOnlyControl === 'boolean' ? body.hostOnlyControl : room.hostOnlyControl,
        roomName: typeof body.roomName === 'string' ? body.roomName : undefined,
      });
      return {};
    });

    handle(socket, 'room:kick', (payload) => {
      need(perSession(socket, 'kick', 30, MINUTE));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      store.requireHost(roomId, sid);

      const memberId = typeof body.memberId === 'string' ? body.memberId : '';
      const { removedSid } = store.kick({ roomId, sid, memberId });

      for (const other of Array.from(io.sockets.sockets.values())) {
        if (other.data.sid === removedSid && other.data.roomId === roomId) {
          clearRoomChannels(other);
          notify(other, 'removed', { disconnect: false });
        }
      }
      // A removed person could return with a new session, so the old link stops working.
      return { invite: store.rotateInvite({ roomId, sid }) };
    });

    handle(socket, 'host:transfer', (payload) => {
      need(perSession(socket, 'settings', 30, MINUTE));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      const memberId = typeof body.memberId === 'string' ? body.memberId : '';
      const { previousHostName, newHostName } = store.transferHost({ roomId, sid, memberId });
      emitActivity(roomId, `${previousHostName} passed host to ${newHostName}`);
      return {};
    });

    handle(socket, 'queue:reorder', (payload) => {
      need(perSession(socket, 'queue', 30, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      const itemId = typeof body.itemId === 'string' ? body.itemId : '';
      const toIndex = Number(body.toIndex);
      if (!itemId || !Number.isFinite(toIndex)) throw new ClientError('bad_input');
      store.reorderQueue({ roomId, sid, itemId, toIndex });
      return {};
    });

    handle(socket, 'room:invite:rotate', () => {
      need(perSession(socket, 'rotate', 10, HOUR));
      const roomId = currentRoomId(socket);
      const invite = store.rotateInvite({ roomId, sid: socket.data.sid });
      return { invite };
    });

    handle(socket, 'queue:add', async (payload) => {
      need(perSession(socket, 'queue', 10, 10 * SECOND));
      need(perIp(socket, 'queue', 30, MINUTE));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      store.requireMember(roomId, sid);

      const input = typeof body.input === 'string' ? body.input : '';
      const videoId = yt.parseVideoLink(input);
      if (videoId) {
        const info = await yt.lookup(videoId);
        store.requireMember(roomId, sid);
        const item = store.addToQueue({
          roomId,
          sid,
          videoId: info.videoId,
          title: info.title,
          playNext: body.playNext === true,
          playNow: body.playNow === true,
        });
        return { item };
      }
      const direct = yt.parseDirectMediaLink ? yt.parseDirectMediaLink(input) : null;
      if (!direct) throw new ClientError('invalid_link');
      const item = store.addToQueue({
        roomId,
        sid,
        videoId: direct.mediaId,
        title: direct.title,
        source: direct.source,
        sourceUrl: direct.url,
        playNext: body.playNext === true,
        playNow: body.playNow === true,
      });
      return { item };
    });

    handle(socket, 'queue:remove', (payload) => {
      need(perSession(socket, 'queue_mod', 30, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      const itemId = typeof body.itemId === 'string' ? body.itemId : '';
      return store.removeFromQueue({ roomId, sid, itemId });
    });

    handle(socket, 'queue:move', (payload) => {
      need(perSession(socket, 'queue_mod', 30, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      const itemId = typeof body.itemId === 'string' ? body.itemId : '';
      const direction = body.direction === 'up' ? 'up' : body.direction === 'down' ? 'down' : '';
      return store.moveInQueue({ roomId, sid, itemId, direction });
    });

    handle(socket, 'host:cohost', (payload) => {
      need(perSession(socket, 'settings', 30, MINUTE));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const res = store.setCoHost({
        roomId,
        sid: socket.data.sid,
        memberId: typeof body.memberId === 'string' ? body.memberId : '',
        enabled: Boolean(body.enabled),
      });
      emitActivity(roomId, res.isCoHost ? `${res.name} is now a co-host` : `${res.name} is no longer a co-host`);
      return res;
    });

    handle(socket, 'queue:mode', (payload) => {
      need(perSession(socket, 'queue_mod', 30, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      return store.setQueueMode({ roomId, sid: socket.data.sid, mode: body.mode });
    });

    handle(socket, 'queue:vote', (payload) => {
      need(perSession(socket, 'queue_mod', 30, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      return store.voteTrack({ roomId, sid: socket.data.sid, itemId: typeof body.itemId === 'string' ? body.itemId : '' });
    });

    handle(socket, 'suggest:add', async (payload) => {
      need(perSession(socket, 'queue', 10, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      store.requireMember(roomId, sid);
      const input = typeof body.input === 'string' ? body.input : '';
      const videoId = yt.parseVideoLink(input);
      if (videoId) {
        const info = await yt.lookup(videoId);
        store.requireMember(roomId, sid);
        const suggestion = store.suggestTrack({ roomId, sid, videoId: info.videoId, title: info.title });
        emitActivity(roomId, `${suggestion.byName} suggested: ${suggestion.title}`);
        return { suggestion };
      }
      const direct = yt.parseDirectMediaLink ? yt.parseDirectMediaLink(input) : null;
      if (!direct) throw new ClientError('invalid_link');
      const suggestion = store.suggestTrack({ roomId, sid, videoId: direct.mediaId, title: direct.title, source: direct.source, sourceUrl: direct.url });
      emitActivity(roomId, `${suggestion.byName} suggested: ${suggestion.title}`);
      return { suggestion };
    });

    handle(socket, 'suggest:approve', (payload) => {
      need(perSession(socket, 'queue_mod', 30, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      return store.approveSuggestion({ roomId, sid: socket.data.sid, suggestionId: typeof body.suggestionId === 'string' ? body.suggestionId : '' });
    });

    handle(socket, 'suggest:dismiss', (payload) => {
      need(perSession(socket, 'queue_mod', 30, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      return store.dismissSuggestion({ roomId, sid: socket.data.sid, suggestionId: typeof body.suggestionId === 'string' ? body.suggestionId : '' });
    });

    handle(socket, 'queue:import_playlist', async (payload) => {
      need(perSession(socket, 'queue', 3, MINUTE));
      need(perIp(socket, 'playlist', 10, HOUR));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      store.requireMember(roomId, sid);
      const playlistId = yt.parsePlaylistLink ? yt.parsePlaylistLink(typeof body.input === 'string' ? body.input : '') : null;
      if (!playlistId) throw new ClientError('invalid_link');
      const items = await yt.fetchPlaylist(playlistId, 25);
      store.requireMember(roomId, sid);
      let added = 0;
      for (const it of items) {
        try {
          store.addToQueue({ roomId, sid, videoId: it.videoId, title: it.title });
          added += 1;
        } catch (err) {
          if (isCode(err, 'queue_full')) break;
          throw err;
        }
      }
      emitActivity(roomId, `Imported ${added} tracks from playlist`);
      return { added };
    });

    handle(socket, 'poll:create', (payload) => {
      need(perSession(socket, 'chat', 5, MINUTE));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      return { poll: store.createPoll({ roomId, sid: socket.data.sid, question: body.question, options: body.options }) };
    });

    handle(socket, 'poll:vote', (payload) => {
      need(perSession(socket, 'chat', 20, 10 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      return { poll: store.votePoll({ roomId, sid: socket.data.sid, pollId: body.pollId, optionId: body.optionId }) };
    });

    handle(socket, 'poll:close', () => {
      need(perSession(socket, 'chat', 10, MINUTE));
      const roomId = currentRoomId(socket);
      return store.closePoll({ roomId, sid: socket.data.sid });
    });

    handle(socket, 'skip:vote', () => {
      need(perSession(socket, 'skip_vote', 10, 10 * SECOND));
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      return store.voteSkip({ roomId, sid });
    });

    handle(socket, 'control', (payload) => {
      need(perSession(socket, 'control', 20, 5 * SECOND));
      const body = asObject(payload);
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;

      if (body.action === 'ended') {
        need(perSession(socket, 'ended', 10, 10 * SECOND));
      }

      const { member: ctrlMember } = store.requireMember(roomId, sid);
      store.control({
        roomId,
        sid,
        action: body.action,
        position: body.position,
        videoId: body.videoId,
      });
      if (body.action === 'skip') emitActivity(roomId, `${ctrlMember.name} skipped`);
      return {};
    });

    handle(socket, 'chat', (payload) => {
      need(perSession(socket, 'chat', 5, 5 * SECOND));
      const roomId = currentRoomId(socket);
      const sid = socket.data.sid;
      const text =
        typeof payload === 'string'
          ? payload
          : typeof asObject(payload).text === 'string'
            ? payload.text
            : '';

      const message = store.addChat({ roomId, sid, text });
      io.to(roomChannel(roomId)).emit('chat', message);
      return {};
    });

    handle(socket, 'chat:typing', () => {
      need(perSession(socket, 'typing', 10, 5 * SECOND));
      const roomId = currentRoomId(socket);
      const { member } = store.requireMember(roomId, socket.data.sid);
      socket.to(roomChannel(roomId)).emit('typing', { name: member.name });
      return {};
    });
  });

  // ---------- Housekeeping ----------

  const sweepTimer = setInterval(() => {
    sessions.sweep((sid) => disconnectSession(sid, 'session_expired'));
    store.sweep();
    limiter.sweep(HOUR);
  }, SWEEP_MS);
  sweepTimer.unref();

  function close() {
    clearInterval(sweepTimer);
    return new Promise((resolve) => {
      io.close(() => resolve());
    });
  }

  return { server, io, store, sessions, close };
}

module.exports = { createStoicServer };

// Start the server only when this file is run directly (npm start).
if (require.main === module) {
  const port = Number.parseInt(process.env.PORT || '3000', 10);
  const { server } = createStoicServer();
  server.listen(port, () => {
    console.log(`[stoic] listening on http://localhost:${port}`);
  });
}