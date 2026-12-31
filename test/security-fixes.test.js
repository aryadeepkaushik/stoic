'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { StoicStore, MAX_PASSWORD_LEN } = require('../server/db/store');
const { registerStoicV1Routes } = require('../server/routes/v1');

function makeRes() {
  return {
    statusCode: 200,
    payload: null,
    headers: {},
    set(k, v) { this.headers[k] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(p) { this.payload = p; return this; }
  };
}

function mountV1(store, opts = {}) {
  const routes = new Map();
  const app = {
    get: (p, ...h) => routes.set(`GET ${p}`, h),
    post: (p, ...h) => routes.set(`POST ${p}`, h),
    patch: (p, ...h) => routes.set(`PATCH ${p}`, h),
    delete: (p, ...h) => routes.set(`DELETE ${p}`, h)
  };
  registerStoicV1Routes(app, { store, ...opts });
  return routes;
}

test('store enforces max password length, async scrypt, and 0600 file permissions', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stoic-sec-'));
  const filePath = path.join(dir, 'store.json');
  const store = new StoicStore(filePath);

  assert.throws(
    () => store.registerUser({ email: 'a@example.com', password: 'x'.repeat(MAX_PASSWORD_LEN + 1) }),
    /password_too_long/
  );

  const user = await store.registerUserAsync({ email: 'sec@example.com', password: 'correct-horse-battery' });
  assert.ok(user.id);
  const ok = await store.authenticateUserAsync({ email: 'sec@example.com', password: 'correct-horse-battery' });
  assert.equal(ok.id, user.id);
  const bad = await store.authenticateUserAsync({ email: 'sec@example.com', password: 'wrong-password' });
  assert.equal(bad, null);

  if (process.platform !== 'win32') {
    const mode = fs.statSync(filePath).mode & 0o777;
    assert.equal(mode, 0o600);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('v1 routes block IDOR on guest migration, permanent rooms, and parties', async () => {
  const store = new StoicStore();
  const alice = await store.registerUserAsync({ email: 'alice@example.com', password: 'strongpassword1' });
  const bob = await store.registerUserAsync({ email: 'bob@example.com', password: 'strongpassword2' });

  store.likeSong('guest_victim123', { videoId: 'dQw4w9WgXcQ', title: 'Secret Track', artist: 'Artist' });
  const aliceRoom = store.saveRoom({ id: 'room_alice', name: 'Alice Room', ownerUserId: alice.id, isPermanent: true }, alice.id);

  const routes = mountV1(store);

  // 1. Bob tries to migrate victim's guestKey via req.body — must be ignored / fail with no session
  const r1 = makeRes();
  routes.get('POST /api/auth/migrate-guest')[0](
    { user: bob, body: { guestKey: 'guest_victim123' }, ip: '1.1.1.1' },
    r1
  );
  assert.equal(r1.statusCode, 400);
  assert.equal(store.getLikes('guest_victim123').length, 1);

  // 2. Bob tries to overwrite Alice's permanent room — must return 403
  const r2 = makeRes();
  routes.get('POST /api/rooms/permanent')[0](
    { user: bob, body: { id: aliceRoom.id, name: 'Hijacked' }, ip: '1.1.1.1' },
    r2
  );
  assert.equal(r2.statusCode, 403);
  assert.equal(store.getRoom(aliceRoom.id).name, 'Alice Room');

  // 3. Bob tries to schedule a party for Alice's room — must return 403
  const r3 = makeRes();
  routes.get('POST /api/parties')[0](
    { user: bob, body: { roomId: aliceRoom.id, title: 'Spam', startsAtUtc: new Date(Date.now() + 60000).toISOString() }, ip: '1.1.1.1' },
    r3
  );
  assert.equal(r3.statusCode, 403);

  // 4. Unauthenticated GET /api/parties — must return 401
  const r4 = makeRes();
  routes.get('GET /api/parties')[0]({ ip: '1.1.1.1' }, r4);
  assert.equal(r4.statusCode, 401);
});

test('v1 login rate limiter blocks repeated brute-force attempts', async () => {
  const store = new StoicStore();
  await store.registerUserAsync({ email: 'target@example.com', password: 'strongpassword1' });
  const routes = mountV1(store);
  const login = routes.get('POST /api/auth/login')[0];

  for (let i = 0; i < 5; i++) {
    const res = makeRes();
    await login({ body: { email: 'target@example.com', password: 'wrong' }, ip: '9.9.9.9' }, res);
    assert.equal(res.statusCode, 401);
  }
  const blocked = makeRes();
  await login({ body: { email: 'target@example.com', password: 'wrong' }, ip: '9.9.9.9' }, blocked);
  assert.equal(blocked.statusCode, 429);
});
