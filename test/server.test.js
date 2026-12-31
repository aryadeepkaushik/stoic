'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');

const { createStoicServer } = require('../server/index');
const { createSessionStore } = require('../server/sessions');
const { createYouTubeService, SEARCH_ENDPOINT, VIDEOS_ENDPOINT } = require('../server/youtube');

const ORIGIN = 'http://localhost:3000';
const ID = 'dQw4w9WgXcQ';
const LINK = `https://youtu.be/${ID}`;
const SEARCH_TITLE = '<img src=x onerror=alert(1)>';
const FORGED_SID = 'a'.repeat(43); // well-formed, but never issued by the server

function jsonResponse(body) {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

// Stands in for Google. Records every request so tests can check what the server asked for.
function mockYouTube(calls, titles = {}) {
  return async (url, options) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(String(url));
    const endpoint = parsed.origin + parsed.pathname;

    if (endpoint === SEARCH_ENDPOINT) {
      return jsonResponse({
        items: [{ id: { videoId: ID }, snippet: { title: SEARCH_TITLE, channelTitle: 'Channel' } }],
      });
    }
    if (endpoint === VIDEOS_ENDPOINT) {
      const id = parsed.searchParams.get('id');
      return jsonResponse({
        items: [{ snippet: { title: titles[id] || 'Test video' }, status: { embeddable: true } }],
      });
    }
    throw new Error('unexpected request');
  };
}

async function startServer({ titles = {} } = {}) {
  const calls = [];
  const sessions = createSessionStore({});
  const youtube = createYouTubeService({
    apiKey: 'test-key',
    fetchImpl: mockYouTube(calls, titles),
  });
  const stoic = createStoicServer({
    env: { ALLOWED_ORIGINS: ORIGIN },
    youtube,
    sessionStore: sessions,
  });
  await new Promise((resolve) => stoic.server.listen(0, '127.0.0.1', resolve));
  const { port } = stoic.server.address();

  const sockets = [];
  return {
    base: `http://127.0.0.1:${port}`,
    sessions,
    store: stoic.store,
    calls,
    sockets,
    async close() {
      for (const socket of sockets) socket.disconnect();
      if (typeof stoic.server.closeAllConnections === 'function') {
        stoic.server.closeAllConnections();
      }
      await stoic.close();
    },
  };
}

async function withServer(options, fn) {
  const app = await startServer(options);
  try {
    await fn(app);
  } finally {
    await app.close();
  }
}

// Opens a socket with the given headers. Rejects if the server refuses the handshake.
function connectRaw(app, { cookie, origin = ORIGIN } = {}) {
  const headers = { Origin: origin };
  if (cookie) headers.Cookie = cookie;
  return new Promise((resolve, reject) => {
    const socket = ioClient(app.base, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      timeout: 3000,
      extraHeaders: headers,
    });
    app.sockets.push(socket);
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.disconnect();
      reject(err);
    });
  });
}

function connectAs(app, sid) {
  return connectRaw(app, { cookie: `stoic_sid=${sid}` });
}

// Sends an event and resolves with the server's acknowledgement.
function call(socket, event, payload = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no reply to ${event}`)), 3000);
    socket.emit(event, payload, (reply) => {
      clearTimeout(timer);
      resolve(reply);
    });
  });
}

// Resolves with the next matching event from the server.
function waitFor(socket, event, predicate = () => true, ms = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`timed out waiting for ${event}`));
    }, ms);
    function onEvent(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, onEvent);
      resolve(payload);
    }
    socket.on(event, onEvent);
  });
}

async function openRoom(app, name = 'Host') {
  const sid = app.sessions.create();
  const host = await connectAs(app, sid);
  const reply = await call(host, 'room:create', { name });
  assert.equal(reply.ok, true, reply.error);
  return {
    host,
    sid,
    roomId: reply.roomId,
    token: reply.invite.token,
    hostMemberId: reply.members.find((m) => m.isYou).memberId,
  };
}

async function joinRoom(app, token, name = 'Guest') {
  const sid = app.sessions.create();
  const socket = await connectAs(app, sid);
  const reply = await call(socket, 'room:join', { inviteToken: token, name });
  assert.equal(reply.ok, true, reply.error);
  return {
    socket,
    sid,
    roomId: reply.roomId,
    memberId: reply.members.find((m) => m.isYou).memberId,
  };
}

test('socket connections require a valid session cookie', async () => {
  await withServer({}, async (app) => {
    await assert.rejects(connectRaw(app), (err) => err.message === 'unauthorized');
    await assert.rejects(
      connectRaw(app, { cookie: `stoic_sid=${FORGED_SID}` }),
      (err) => err.message === 'unauthorized',
    );
    await assert.rejects(
      connectRaw(app, { cookie: 'stoic_sid=short' }),
      (err) => err.message === 'unauthorized',
    );

    const socket = await connectAs(app, app.sessions.create());
    assert.equal(socket.connected, true);
  });
});

test('socket connections from other origins are refused', async () => {
  await withServer({}, async (app) => {
    const sid = app.sessions.create();
    await assert.rejects(connectRaw(app, { cookie: `stoic_sid=${sid}`, origin: 'https://evil.example' }));

    const socket = await connectRaw(app, { cookie: `stoic_sid=${sid}`, origin: ORIGIN });
    assert.equal(socket.connected, true);
  });
});

test('a host creates a room, a member joins by invite, and playback syncs', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);
    const guest = await joinRoom(app, room.token);

    const added = await call(room.host, 'queue:add', { input: LINK });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.item.videoId, ID);

    const playing = waitFor(guest.socket, 'state', (state) => state.playing === true);
    const played = await call(room.host, 'control', { action: 'play', position: 0, videoId: ID });
    assert.equal(played.ok, true, played.error);

    const state = await playing;
    assert.equal(state.videoId, ID);
    assert.equal(state.position, 0);
    assert.equal(typeof state.serverNow, 'number');
  });
});

test('members never receive the invite token', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);
    const sid = app.sessions.create();
    const socket = await connectAs(app, sid);

    const reply = await call(socket, 'room:join', { inviteToken: room.token, name: 'Guest' });
    assert.equal(reply.ok, true, reply.error);
    assert.equal(reply.invite, null);
    assert.equal(JSON.stringify(reply).includes(room.token), false);
  });
});

test('kicked members lose access on their open socket and cannot rejoin', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);
    const guest = await joinRoom(app, room.token);

    const kicked = waitFor(guest.socket, 'kicked');
    const removed = await call(room.host, 'room:kick', { memberId: guest.memberId });
    assert.equal(removed.ok, true, removed.error);
    assert.equal((await kicked).reason, 'removed');

    const add = await call(guest.socket, 'queue:add', { input: LINK });
    assert.equal(add.error, 'not_member');

    const rejoin = await call(guest.socket, 'room:join', { inviteToken: room.token, name: 'Guest' });
    assert.equal(rejoin.error, 'invite_invalid');

    const again = await call(guest.socket, 'room:join', { inviteToken: removed.invite.token, name: 'Guest' });
    assert.equal(again.error, 'banned');
  });
});

test('sockets cannot reach rooms they are not members of', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);
    const stranger = await connectAs(app, app.sessions.create());

    const resume = await call(stranger, 'room:resume', { roomId: room.roomId });
    assert.equal(resume.error, 'not_member');

    const chat = await call(stranger, 'chat', { text: 'hello' });
    assert.equal(chat.error, 'not_member');

    const add = await call(stranger, 'queue:add', { input: LINK });
    assert.equal(add.error, 'not_member');

    const bogus = await call(stranger, 'room:join', { inviteToken: 'x'.repeat(30), name: 'Stranger' });
    assert.equal(bogus.error, 'invite_invalid');

    assert.equal(app.store.get(room.roomId).members.size, 1);
  });
});

test('members cannot act as host, and host-only control blocks members', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);
    const guest = await joinRoom(app, room.token);

    const settings = await call(guest.socket, 'room:settings', { locked: true });
    assert.equal(settings.error, 'not_host');

    const kick = await call(guest.socket, 'room:kick', { memberId: room.hostMemberId });
    assert.equal(kick.error, 'not_host');

    const rotate = await call(guest.socket, 'room:invite:rotate', {});
    assert.equal(rotate.error, 'not_host');

    const added = await call(room.host, 'queue:add', { input: LINK });
    assert.equal(added.ok, true, added.error);

    const hostOnly = await call(room.host, 'room:settings', { hostOnlyControl: true });
    assert.equal(hostOnly.ok, true, hostOnly.error);

    const forged = await call(guest.socket, 'control', { action: 'pause', position: 0, videoId: ID });
    assert.equal(forged.error, 'not_host');
  });
});

test('when the host leaves, members are removed with reason closed', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);
    const guest = await joinRoom(app, room.token);

    const kicked = waitFor(guest.socket, 'kicked');
    const left = await call(room.host, 'room:leave', {});
    assert.equal(left.ok, true, left.error);
    assert.equal((await kicked).reason, 'closed');

    const resume = await call(guest.socket, 'room:resume', { roomId: room.roomId });
    assert.equal(resume.error, 'not_found');
  });
});

test('locked rooms refuse new joins but still let members resume', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);
    const guest = await joinRoom(app, room.token);

    const settings = await call(room.host, 'room:settings', { locked: true });
    assert.equal(settings.ok, true, settings.error);

    const latecomer = await connectAs(app, app.sessions.create());
    const refused = await call(latecomer, 'room:join', { inviteToken: room.token, name: 'Late' });
    assert.equal(refused.error, 'locked');

    const resumed = await call(guest.socket, 'room:resume', { roomId: room.roomId });
    assert.equal(resumed.ok, true, resumed.error);
  });
});

test('oversized payloads disconnect the socket', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);

    const dropped = waitFor(room.host, 'disconnect');
    room.host.emit('chat', { text: 'a'.repeat(20000) });
    await dropped;
    assert.equal(room.host.connected, false);
  });
});

test('bursts of chat are rate limited', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);

    const replies = [];
    for (let i = 1; i <= 6; i++) {
      replies.push(await call(room.host, 'chat', { text: `message ${i}` }));
    }

    assert.deepEqual(replies.slice(0, 5).map((reply) => reply.ok), [true, true, true, true, true]);
    assert.equal(replies[5].ok, false);
    assert.equal(replies[5].error, 'rate_limited');
  });
});

test('search requires a session, rejects forged cookies, and returns plain data', async () => {
  await withServer({}, async (app) => {
    const noSession = await fetch(`${app.base}/api/search?q=lofi`, { headers: { 'X-Stoic': '1' } });
    assert.equal(noSession.status, 401);
    assert.deepEqual(await noSession.json(), { error: 'no_session' });

    const forged = await fetch(`${app.base}/api/search?q=lofi`, {
      headers: { 'X-Stoic': '1', Cookie: `stoic_sid=${FORGED_SID}` },
    });
    assert.equal(forged.status, 401);
    await forged.text();

    const sid = app.sessions.create();
    const ok = await fetch(`${app.base}/api/search?q=lofi`, {
      headers: { 'X-Stoic': '1', Cookie: `stoic_sid=${sid}` },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await ok.json(), [{ videoId: ID, title: SEARCH_TITLE, channel: 'Channel', durationSec: 0, viewCount: 0 }]);

    const tooShort = await fetch(`${app.base}/api/search?q=a`, {
      headers: { 'X-Stoic': '1', Cookie: `stoic_sid=${sid}` },
    });
    assert.equal(tooShort.status, 400);
    await tooShort.text();

    const tooLong = await fetch(`${app.base}/api/search?q=${'a'.repeat(201)}`, {
      headers: { 'X-Stoic': '1', Cookie: `stoic_sid=${sid}` },
    });
    assert.equal(tooLong.status, 400);
    await tooLong.text();
  });
});

test('search is rate limited per IP', async () => {
  await withServer({}, async (app) => {
    const sid = app.sessions.create();
    const statuses = [];
    for (let i = 0; i < 31; i++) {
      const res = await fetch(`${app.base}/api/search?q=lofi`, {
        headers: { 'X-Stoic': '1', Cookie: `stoic_sid=${sid}` },
      });
      statuses.push(res.status);
      await res.text();
    }
    assert.equal(statuses[0], 200);
    assert.equal(statuses[29], 200);
    assert.equal(statuses[30], 429);
  });
});

test('the server fetches only the YouTube API, never a submitted link', async () => {
  await withServer({}, async (app) => {
    const room = await openRoom(app);

    const added = await call(room.host, 'queue:add', { input: LINK });
    assert.equal(added.ok, true, added.error);

    const rejected = await call(room.host, 'queue:add', { input: 'https://evil.example/clip.mp4' });
    assert.equal(rejected.error, 'invalid_link');

    // Exactly one outbound request: the lookup for the accepted video.
    assert.equal(app.calls.length, 1);
    const url = new URL(app.calls[0].url);
    assert.equal(url.origin + url.pathname, VIDEOS_ENDPOINT);
    assert.equal(app.calls[0].url.includes('evil.example'), false);
  });
});

test('markup in video titles and chat is passed through as plain text', async () => {
  const markup = '<img src=x onerror=alert(1)>';
  await withServer({ titles: { [ID]: markup } }, async (app) => {
    const room = await openRoom(app);
    const guest = await joinRoom(app, room.token);

    const added = await call(room.host, 'queue:add', { input: LINK });
    assert.equal(added.item.title, markup);

    const heard = waitFor(guest.socket, 'chat');
    const sent = await call(room.host, 'chat', { text: '<script>alert(1)</script>' });
    assert.equal(sent.ok, true, sent.error);

    const message = await heard;
    assert.equal(message.text, '<script>alert(1)</script>');
    assert.equal(message.name, 'Host');
  });
});

test('HTTP responses carry a strict CSP and Permissions-Policy, and no X-Powered-By', async () => {
  await withServer({}, async (app) => {
    const res = await fetch(`${app.base}/`);
    assert.equal(res.status, 200);
    await res.text();

    const csp = res.headers.get('content-security-policy');
    assert.ok(csp.includes("script-src 'self' https://www.youtube.com"), csp);
    assert.ok(csp.includes('frame-src https://www.youtube.com'), csp);
    assert.ok(csp.includes("frame-ancestors 'none'"), csp);
    assert.ok(csp.includes("object-src 'none'"), csp);
    assert.equal(csp.includes("'unsafe-inline'"), false, csp);
    assert.equal(csp.includes("'unsafe-eval'"), false, csp);

    assert.ok(res.headers.get('permissions-policy').includes('camera=()'));
    assert.equal(res.headers.get('x-powered-by'), null);
  });
});

test('the session endpoint requires the X-Stoic header and sets a hardened cookie', async () => {
  await withServer({}, async (app) => {
    const refused = await fetch(`${app.base}/api/session`, { method: 'POST' });
    assert.equal(refused.status, 403);
    assert.deepEqual(await refused.json(), { error: 'forbidden' });

    const res = await fetch(`${app.base}/api/session`, {
      method: 'POST',
      headers: { 'X-Stoic': '1' },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, searchEnabled: true });

    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /^stoic_sid=[A-Za-z0-9_-]{43};/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Path=\/;/);
    assert.match(cookie, /Max-Age=604800/);
    assert.doesNotMatch(cookie, /Secure/);
  });
});

test('logout disconnects the active socket and ends the session', async () => {
  await withServer({}, async (app) => {
    const session = await fetch(`${app.base}/api/session`, {
      method: 'POST',
      headers: { 'X-Stoic': '1' },
    });
    const sid = /stoic_sid=([^;]+)/.exec(session.headers.get('set-cookie'))[1];
    await session.text();

    const socket = await connectAs(app, sid);
    const dropped = waitFor(socket, 'disconnect');

    const out = await fetch(`${app.base}/api/logout`, {
      method: 'POST',
      headers: { 'X-Stoic': '1', Cookie: `stoic_sid=${sid}` },
    });
    assert.equal(out.status, 200);
    await out.text();

    await dropped;
    assert.equal(socket.connected, false);
    await assert.rejects(connectRaw(app, { cookie: `stoic_sid=${sid}` }));
  });
});
test('one address cannot create unlimited sessions', async (t) => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  await withServer({}, async (app) => {
    const statuses = [];
    for (let i = 0; i < 201; i++) {
      time += 2000; // stays under the per-minute limit
      const res = await fetch(`${app.base}/api/session`, { method: 'POST', headers: { 'X-Stoic': '1' } });
      statuses.push(res.status);
      await res.text();
    }
    assert.equal(statuses[199], 200);
    assert.equal(statuses[200], 429);
  });
});
