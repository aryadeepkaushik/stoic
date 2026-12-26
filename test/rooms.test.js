'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRoomStore, DEFAULT_LIMITS, randomToken } = require('../server/rooms');

const DAY = 24 * 60 * 60 * 1000;
const VID_A = 'aaaaaaaaaaa';
const VID_B = 'bbbbbbbbbbb';

function makeStore(limits = {}) {
  let t = 1000000;
  const clock = {
    advance(ms) {
      t += ms;
    },
  };
  const store = createRoomStore({ now: () => t, limits });
  return { store, clock };
}

function hostRoom(store, sid = 'host-sid', ip = '10.0.0.1', name = 'Host') {
  const { room, invite } = store.create({ sid, ip, name });
  return { roomId: room.id, hostId: room.hostId, token: invite.token };
}

function joinAs(store, token, sid, name = 'Guest') {
  const room = store.join({ inviteToken: token, sid, name });
  const me = store.snapshot(room, sid).members.find((m) => m.isYou);
  return { roomId: room.id, memberId: me.memberId };
}

test('invite tokens must be well-formed, current, and unexpired', () => {
  const { store, clock } = makeStore();
  const { roomId, token } = hostRoom(store);

  assert.throws(() => store.findByInvite('short'), { code: 'invite_invalid' });
  assert.throws(() => store.findByInvite('not a valid token!!!!!!'), { code: 'invite_invalid' });
  assert.throws(() => store.findByInvite(undefined), { code: 'invite_invalid' });
  assert.throws(() => store.findByInvite(randomToken(32)), { code: 'invite_invalid' });
  assert.equal(store.findByInvite(token).id, roomId);

  clock.advance(DAY);
  assert.throws(() => store.findByInvite(token), { code: 'invite_expired' });
});

test('only the host can rotate invites, change settings, or remove people', () => {
  const { store } = makeStore();
  const { roomId, token, hostId } = hostRoom(store);
  joinAs(store, token, 'guest-sid');

  assert.throws(() => store.rotateInvite({ roomId, sid: 'guest-sid' }), { code: 'not_host' });
  assert.throws(
    () => store.setSettings({ roomId, sid: 'guest-sid', locked: true, hostOnlyControl: false }),
    { code: 'not_host' },
  );
  assert.throws(() => store.kick({ roomId, sid: 'guest-sid', memberId: hostId }), {
    code: 'not_host',
  });

  const fresh = store.rotateInvite({ roomId, sid: 'host-sid' });
  assert.notEqual(fresh.token, token);
  assert.throws(() => store.findByInvite(token), { code: 'invite_invalid' });
  assert.equal(store.findByInvite(fresh.token).id, roomId);
});

test('a kicked member cannot rejoin with a valid invite', () => {
  const { store } = makeStore();
  const { roomId, token } = hostRoom(store);
  const { memberId } = joinAs(store, token, 'guest-sid');

  const result = store.kick({ roomId, sid: 'host-sid', memberId });
  assert.equal(result.removedSid, 'guest-sid');

  assert.throws(
    () => store.join({ inviteToken: token, sid: 'guest-sid', name: 'Guest' }),
    { code: 'banned' },
  );
  assert.throws(() => store.requireMember(roomId, 'guest-sid'), { code: 'not_member' });
});

test('host-only control blocks members from play, pause, seek, and skip', () => {
  const { store } = makeStore();
  const { roomId, token } = hostRoom(store);
  joinAs(store, token, 'guest-sid');
  store.addToQueue({ roomId, sid: 'host-sid', videoId: VID_A, title: 'A' });

  store.setSettings({ roomId, sid: 'host-sid', locked: false, hostOnlyControl: true });
  for (const action of ['play', 'pause', 'seek', 'skip']) {
    assert.throws(
      () => store.control({ roomId, sid: 'guest-sid', action, position: 5 }),
      { code: 'not_host' },
      action,
    );
  }

  store.setSettings({ roomId, sid: 'host-sid', locked: false, hostOnlyControl: false });
  const allowed = store.control({ roomId, sid: 'guest-sid', action: 'play', position: 5 });
  assert.equal(allowed.changed, true);
});

test('stale ended reports are ignored, and a matching report advances the queue', () => {
  const { store } = makeStore();
  const { roomId } = hostRoom(store);
  store.addToQueue({ roomId, sid: 'host-sid', videoId: VID_A, title: 'A' });
  store.addToQueue({ roomId, sid: 'host-sid', videoId: VID_B, title: 'B' });

  const stale = store.control({ roomId, sid: 'host-sid', action: 'ended', videoId: VID_B });
  assert.deepEqual(stale, { changed: false });
  assert.equal(store.get(roomId).queue.length, 2);

  const done = store.control({ roomId, sid: 'host-sid', action: 'ended', videoId: VID_A });
  assert.deepEqual(done, { changed: true });

  const room = store.get(roomId);
  assert.equal(room.queue.length, 1);
  assert.equal(room.state.videoId, VID_B);
  assert.equal(room.state.playing, true);
  assert.equal(room.state.position, 0);
});

test('positions are clamped, and non-numeric positions are rejected', () => {
  const { store } = makeStore();
  const { roomId } = hostRoom(store);
  store.addToQueue({ roomId, sid: 'host-sid', videoId: VID_A, title: 'A' });

  store.control({ roomId, sid: 'host-sid', action: 'play', position: 999999 });
  assert.equal(store.get(roomId).state.position, 21600);

  store.control({ roomId, sid: 'host-sid', action: 'pause', position: -5 });
  assert.equal(store.get(roomId).state.position, 0);
  assert.equal(store.get(roomId).state.playing, false);

  for (const position of [NaN, Infinity, '10']) {
    assert.throws(
      () => store.control({ roomId, sid: 'host-sid', action: 'seek', position }),
      { code: 'bad_input' },
      String(position),
    );
  }
  assert.throws(
    () => store.control({ roomId, sid: 'host-sid', action: 'explode', position: 1 }),
    { code: 'bad_input' },
  );
});

test('the first queued track is cued, not played', () => {
  const { store } = makeStore();
  const { roomId } = hostRoom(store);
  store.addToQueue({ roomId, sid: 'host-sid', videoId: VID_A, title: 'A' });

  const room = store.get(roomId);
  assert.equal(room.state.videoId, VID_A);
  assert.equal(room.state.playing, false);
  assert.equal(room.state.position, 0);
});

test('locked rooms refuse new joins but still let members resume', () => {
  const { store } = makeStore();
  const { roomId, token } = hostRoom(store);
  joinAs(store, token, 'guest-sid');
  store.setSettings({ roomId, sid: 'host-sid', locked: true, hostOnlyControl: false });

  assert.throws(
    () => store.join({ inviteToken: token, sid: 'late-sid', name: 'Late' }),
    { code: 'locked' },
  );
  assert.equal(store.join({ inviteToken: token, sid: 'guest-sid', name: 'Guest' }).id, roomId);
  assert.equal(store.resume({ roomId, sid: 'guest-sid' }).id, roomId);
});

test('names are cleaned, and chat is capped at 50 messages of up to 500 characters', () => {
  const { store } = makeStore();
  const { roomId } = hostRoom(store, 'host-sid', '10.0.0.1', '  Ann\u202E\u0007  Bob  ');
  const snap = store.snapshot(store.get(roomId), 'host-sid');
  assert.equal(snap.members[0].name, 'Ann Bob');

  const long = hostRoom(store, 'host-2', '10.0.0.2', 'x'.repeat(60));
  const longName = store.snapshot(store.get(long.roomId), 'host-2').members[0].name;
  assert.equal(longName.length, 40);

  assert.throws(() => hostRoom(store, 'host-3', '10.0.0.3', '   '), /name_required/);

  for (let i = 0; i < 60; i++) {
    store.addChat({ roomId, sid: 'host-sid', text: `m${i}` });
  }
  const chat = store.snapshot(store.get(roomId), 'host-sid').chat;
  assert.equal(chat.length, 50);
  assert.equal(chat[0].text, 'm10');
  assert.equal(chat[49].text, 'm59');

  const capped = store.addChat({ roomId, sid: 'host-sid', text: 'y'.repeat(600) });
  assert.equal(capped.text.length, 500);

  assert.throws(
    () => store.addChat({ roomId, sid: 'host-sid', text: '   ' }),
    { code: 'empty' },
  );
});

test('the queue refuses malformed video IDs and is capped', () => {
  const { store } = makeStore();
  const { roomId } = hostRoom(store);

  assert.throws(
    () => store.addToQueue({ roomId, sid: 'host-sid', videoId: '../../etc', title: 'x' }),
    { code: 'bad_input' },
  );

  for (let i = 0; i < DEFAULT_LIMITS.maxQueue; i++) {
    store.addToQueue({ roomId, sid: 'host-sid', videoId: VID_A, title: `t${i}` });
  }
  assert.throws(
    () => store.addToQueue({ roomId, sid: 'host-sid', videoId: VID_A, title: 'extra' }),
    { code: 'queue_full' },
  );
});

test('room creation is capped per IP, and other IPs are unaffected', () => {
  const { store } = makeStore();
  for (let i = 0; i < DEFAULT_LIMITS.maxRoomsPerIp; i++) {
    store.create({ sid: `host-${i}`, ip: '1.1.1.1', name: 'H' });
  }
  assert.throws(
    () => store.create({ sid: 'host-extra', ip: '1.1.1.1', name: 'H' }),
    { code: 'limit_rooms' },
  );
  assert.doesNotThrow(() => store.create({ sid: 'other', ip: '2.2.2.2', name: 'H' }));
});

test('offline members are dropped after the grace period, but the host stays', () => {
  const { store, clock } = makeStore();
  const { roomId, token } = hostRoom(store);
  joinAs(store, token, 'guest-sid');
  store.markOffline(roomId, 'guest-sid');
  store.markOffline(roomId, 'host-sid');

  clock.advance(DEFAULT_LIMITS.graceMs - 1000);
  store.sweep();
  assert.equal(store.get(roomId).members.size, 2);

  clock.advance(2000);
  store.sweep();
  assert.equal(store.get(roomId).members.size, 1);
  assert.equal(store.requireMember(roomId, 'host-sid').member.sid, 'host-sid');
});

test('idle rooms close after a day and report the reason', () => {
  const { store, clock } = makeStore();
  const { roomId } = hostRoom(store);
  const closed = [];
  store.events.on('closed', (event) => closed.push(event));

  clock.advance(DAY - 1000);
  store.sweep();
  assert.notEqual(store.get(roomId), null);

  clock.advance(1000);
  store.sweep();
  assert.equal(store.get(roomId), null);
  assert.deepEqual(closed, [{ roomId, reason: 'idle' }]);
});

test('a host who leaves closes the room for everyone', () => {
  const { store } = makeStore();
  const { roomId, token } = hostRoom(store);
  joinAs(store, token, 'guest-sid');
  const closed = [];
  store.events.on('closed', (event) => closed.push(event));

  assert.deepEqual(store.leave({ roomId, sid: 'host-sid' }), { closed: true });
  assert.equal(store.get(roomId), null);
  assert.deepEqual(closed, [{ roomId, reason: 'closed' }]);
  assert.throws(() => store.findByInvite(token), { code: 'invite_invalid' });
});

test('random tokens are base64url strings of the expected length', () => {
  const token = randomToken(32);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(randomToken(32), token);
});
test('playNow jumps to the song and keeps the rest of the queue', () => {
  const { store } = makeStore();
  const { roomId } = hostRoom(store, 'host-sid', '10.0.0.1', 'Ann');
  const add = (videoId, extra) => store.addToQueue({ roomId, sid: 'host-sid', videoId, title: videoId, ...extra });
  add('aaaaaaaaaaa');
  add('bbbbbbbbbbb');
  add('ccccccccccc', { playNow: true });
  assert.deepEqual(store.get(roomId).queue.map((i) => i.videoId), ['ccccccccccc', 'bbbbbbbbbbb']);
});
