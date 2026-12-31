'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { StoicStore } = require('../server/db/store');
const { AuthoritativeSyncState, rankQueueWithVotes, setVote } = require('../server/sync/state');
const {
  canControlPlayback,
  canModerateChat,
  canTransferHost,
  validateAssetMeta,
  sanitizeText
} = require('../server/security/permissions');

test('accounts register, authenticate, reject weak passwords, and persist across restart', () => {
  const tmpFile = path.join(os.tmpdir(), `stoic-test-${Date.now()}.json`);
  try {
    const store1 = new StoicStore(tmpFile);
    assert.throws(() => store1.registerUser({ email: 'a@b.com', password: '123', displayName: 'A' }), /weak_password/);
    const user = store1.registerUser({ email: 'Alex@Example.com', password: 'strongpassword', displayName: 'Alex' });
    assert.equal(user.email, 'alex@example.com');
    assert.equal(user.passwordHash, undefined);

    const store2 = new StoicStore(tmpFile);
    const authOk = store2.authenticateUser({ email: 'alex@example.com', password: 'strongpassword' });
    assert.equal(authOk.id, user.id);
    assert.equal(store2.authenticateUser({ email: 'alex@example.com', password: 'wrong' }), null);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('liked songs prevent duplicates and guest migration is idempotent', () => {
  const store = new StoicStore();
  const user = store.registerUser({ email: 'm@example.com', password: 'password123', displayName: 'Maya' });

  const song = { videoId: 'dQw4w9WgXcQ', title: 'Track One', artist: 'Artist' };
  assert.equal(store.likeSong('guest_1', song).added, true);
  assert.equal(store.likeSong('guest_1', song).added, false);
  store.recordHistory('guest_1', song, 'room_a');
  const pl = store.createPlaylist('guest_1', { name: 'Night Mix' });
  store.addTrackToPlaylist('guest_1', pl.id, song);

  const migrated = store.migrateGuestData('guest_1', user.id);
  assert.equal(migrated.likes, 1);
  assert.equal(migrated.history, 1);
  assert.equal(migrated.playlists, 1);

  assert.equal(store.getLikes(user.id).length, 1);
  assert.equal(store.getPlaylists(user.id).length, 1);
  assert.equal(store.migrateGuestData('guest_1', user.id).likes, 0);
});

test('permanent rooms, scheduled parties, and notifications enforce ownership and read state', () => {
  const store = new StoicStore();
  const owner = store.registerUser({ email: 'host@example.com', password: 'password123', displayName: 'Host' });
  const other = store.registerUser({ email: 'other@example.com', password: 'password123', displayName: 'Other' });

  store.saveRoom({ id: 'rm_1', name: 'Permanent Lounge', ownerUserId: owner.id, isPermanent: true });
  assert.throws(() => store.deleteRoom('rm_1', other.id), /forbidden/);
  assert.equal(store.deleteRoom('rm_1', owner.id), true);

  const future = new Date(Date.now() + 3_600_000).toISOString();
  const party = store.createParty({ roomId: 'rm_1', title: 'Friday Sync', startsAtUtc: future, createdBy: owner.id });
  assert.equal(store.listUpcomingParties().length, 1);
  assert.throws(() => store.cancelParty(party.id, other.id), /forbidden/);
  assert.equal(store.cancelParty(party.id, owner.id), true);
  assert.equal(store.listUpcomingParties().length, 0);

  const n1 = store.createNotification({ userId: owner.id, type: 'host', title: 'Host updated' });
  assert.equal(store.getNotifications(owner.id)[0].readAt, null);
  store.markNotificationRead(owner.id, n1.id);
  assert.ok(store.getNotifications(owner.id)[0].readAt);
});

test('authoritative sync rejects stale revisions and detects drift', () => {
  const sync = new AuthoritativeSyncState();
  const r1 = sync.applyControl({ action: 'load', videoId: 'vid1', positionSec: 10 }, 1000);
  assert.equal(r1.applied, true);
  assert.equal(r1.state.revision, 1);

  const stale = sync.applyControl({ action: 'pause', expectedRevision: 0 }, 2000);
  assert.equal(stale.applied, false);
  assert.equal(stale.reason, 'stale_revision');

  assert.equal(Math.round(sync.computePosition(4000)), 13);
  assert.equal(sync.needsResync(10, 1.5, 4000), true);
  assert.equal(sync.needsResync(12.5, 1.5, 4000), false);
});

test('queue vote ranking sorts deterministically and never interrupts current track', () => {
  const queue = [
    { id: 'q1', title: 'Now Playing' },
    { id: 'q2', title: 'Second' },
    { id: 'q3', title: 'Third' },
    { id: 'q4', title: 'Fourth' }
  ];
  const votes = {};
  setVote(votes, 'q3', 'u1', 1);
  setVote(votes, 'q3', 'u2', 1);
  setVote(votes, 'q4', 'u1', 1);
  setVote(votes, 'q2', 'u1', -1);

  const ranked = rankQueueWithVotes(queue, votes, 'q1');
  assert.deepEqual(ranked.map((t) => t.id), ['q1', 'q3', 'q4', 'q2']);
});

test('server-side permissions validate host transfer, playback, chat, and banner assets', () => {
  const room = { hostKey: 'h1', hostOnly: true };
  assert.equal(canControlPlayback(room, 'm1'), false);
  assert.equal(canControlPlayback(room, 'h1'), true);
  assert.equal(canModerateChat(room, 'm1', { authorKey: 'm2' }), false);
  assert.equal(canModerateChat(room, 'm2', { authorKey: 'm2' }), true);
  assert.equal(canModerateChat(room, 'h1', { authorKey: 'm2' }), true);

  const online = new Set(['h1', 'm1']);
  assert.equal(canTransferHost(room, 'h1', 'm1', online).ok, true);
  assert.equal(canTransferHost(room, 'h1', 'offline', online).reason, 'target_offline');
  assert.equal(validateAssetMeta({ mimeType: 'image/svg+xml', byteLength: 500 }).ok, false);
  assert.equal(validateAssetMeta({ mimeType: 'image/webp', byteLength: 1024 }).ok, true);
  assert.equal(sanitizeText('  hi\u0000there  '), 'hithere');
});
