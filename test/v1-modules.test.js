'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { StoicStore } = require('../server/db/store');
const { RoomChatController } = require('../server/social/chat');
const { PartyScheduler } = require('../server/scheduler');
const { registerStoicV1Routes } = require('../server/routes/v1');
const {
  PLAYBACK_CAPABILITIES,
  computeBackoffMs,
  describeYouTubeError
} = require('../public/js/v1-client');

test('advanced chat supports replies, editing, deletion, pinning, reactions, pagination, and rate limiting', () => {
  const chat = new RoomChatController({ reactionWindowMs: 5000, reactionMax: 2 });
  const room = { hostKey: 'host1' };

  const m1 = chat.postMessage('r1', { authorKey: 'u1', authorName: 'Sam', body: 'First track hits' });
  const m2 = chat.postMessage('r1', { authorKey: 'u2', authorName: 'Riya', body: 'Agreed', replyToId: m1.id });
  assert.equal(m2.replyToId, m1.id);

  assert.equal(chat.editMessage(room, 'r1', 'u2', m1.id, 'Hack').reason, 'forbidden');
  assert.equal(chat.editMessage(room, 'r1', 'u1', m1.id, 'First track really hits').ok, true);

  assert.equal(chat.pinMessage(room, 'r1', 'u1', m1.id, true).reason, 'not_host');
  assert.equal(chat.pinMessage(room, 'r1', 'host1', m1.id, true).ok, true);

  const rx1 = chat.toggleReaction('r1', 'u2', m1.id, '🔥');
  assert.deepEqual(rx1.message.reactions['🔥'], ['u2']);
  const rx2 = chat.toggleReaction('r1', 'u2', m1.id, '🔥');
  assert.equal(rx2.message.reactions['🔥'], undefined);

  assert.equal(chat.deleteMessage(room, 'r1', 'u2', m1.id).reason, 'forbidden');
  assert.equal(chat.deleteMessage(room, 'r1', 'host1', m1.id).ok, true);

  const page = chat.getPage('r1', { limit: 1 });
  assert.equal(page.items.length, 1);
  assert.equal(page.hasMore, true);

  assert.equal(chat.canSendLiveReaction('r1', 'u1', '🔥', 1000).ok, true);
  assert.equal(chat.canSendLiveReaction('r1', 'u1', '🔥', 1500).ok, true);
  assert.equal(chat.canSendLiveReaction('r1', 'u1', '🔥', 2000).reason, 'rate_limited');
});

test('party scheduler triggers due listening parties exactly once', () => {
  const store = new StoicStore();
  const dueAt = new Date(Date.now() + 1000).toISOString();
  store.createParty({ roomId: 'r1', title: 'Midnight Release', startsAtUtc: dueAt, createdBy: 'u1' });

  const fired = [];
  const scheduler = new PartyScheduler({ store, onPartyDue: (p) => fired.push(p.title) });
  assert.equal(scheduler.tick(Date.now() - 500).length, 0);
  assert.equal(scheduler.tick(Date.now() + 2000).length, 1);
  assert.equal(scheduler.tick(Date.now() + 5000).length, 0);
  assert.deepEqual(fired, ['Midnight Release']);
});

test('v1 route binder registers endpoints and enforces auth and guest guards', () => {
  const routes = new Map();
  const mockApp = {
    get: (p, ...handlers) => routes.set(`GET ${p}`, handlers),
    post: (p, ...handlers) => routes.set(`POST ${p}`, handlers),
    patch: (p, ...handlers) => routes.set(`PATCH ${p}`, handlers),
    delete: (p, ...handlers) => routes.set(`DELETE ${p}`, handlers)
  };
  const store = new StoicStore();
  registerStoicV1Routes(mockApp, { store });

  assert.ok(routes.has('POST /api/auth/register'));
  assert.ok(routes.has('POST /api/library/likes'));
  assert.ok(routes.has('GET /api/parties'));
  assert.ok(routes.has('GET /api/notifications'));

  const makeRes = () => ({
    statusCode: 200,
    payload: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.payload = p; return this; }
  });

  // Unauthenticated access to permanent rooms must return 401
  const res = makeRes();
  routes.get('GET /api/rooms/mine')[0]({}, res);
  assert.equal(res.statusCode, 401);
});

test('client helper maps YouTube errors, bounds backoff, and reports honest crossfade capability', () => {
  assert.equal(PLAYBACK_CAPABILITIES.audioCrossfade, false);
  assert.equal(describeYouTubeError(150).canSkip, true);
  assert.equal(describeYouTubeError(100).title, 'Video unavailable');
  assert.equal(computeBackoffMs(0, { baseMs: 500, jitter: 0 }), 500);
  assert.equal(computeBackoffMs(10, { maxMs: 12000, jitter: 0 }), 12000);
});
