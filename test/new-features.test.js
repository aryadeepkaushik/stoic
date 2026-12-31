'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRoomStore } = require('../server/rooms');
const { parsePlaylistLink, parseDirectMediaLink } = require('../server/youtube');

test('host auto-handoff promotes earliest online member after hostGraceMs', () => {
  let t = 1_000_000;
  const store = createRoomStore({ now: () => t, limits: { hostGraceMs: 90_000, graceMs: 60_000 } });
  const { room, invite } = store.create({ sid: 'host_sid', ip: '1.1.1.1', name: 'Host' });
  store.join({ inviteToken: invite.token, sid: 'guest_sid', name: 'Guest' });

  let handoff = null;
  store.events.on('host_transferred', (ev) => { handoff = ev; });

  store.markOffline(room.id, 'host_sid');
  t += 50_000;
  store.sweep();
  assert.equal(handoff, null); // still within grace window

  t += 50_000;
  store.sweep();
  assert.ok(handoff && handoff.auto === true);
  assert.equal(handoff.newHostName, 'Guest');
  const snap = store.snapshot(room, 'guest_sid');
  assert.equal(snap.isHost, true);
});

test('co-host role and suggest-track approval flow enforce permissions', () => {
  const store = createRoomStore();
  const { room, invite } = store.create({ sid: 'h', ip: '1.1.1.1', name: 'Host' });
  store.join({ inviteToken: invite.token, sid: 'dj', name: 'DJ' });
  store.join({ inviteToken: invite.token, sid: 'g', name: 'Guest' });

  store.setSettings({ roomId: room.id, sid: 'h', locked: false, hostOnlyControl: true });
  const djMember = store.snapshot(room, 'dj').members.find((m) => m.isYou);
  store.setCoHost({ roomId: room.id, sid: 'h', memberId: djMember.memberId, enabled: true });

  const s = store.suggestTrack({ roomId: room.id, sid: 'g', videoId: 'dQw4w9WgXcQ', title: 'Track A' });
  assert.equal(store.snapshot(room, 'h').suggestions.length, 1);

  assert.throws(() => store.approveSuggestion({ roomId: room.id, sid: 'g', suggestionId: s.id }), /not_host/);
  store.approveSuggestion({ roomId: room.id, sid: 'dj', suggestionId: s.id });
  assert.equal(store.snapshot(room, 'h').suggestions.length, 0);
  assert.equal(store.snapshot(room, 'h').queue.length, 1);
});

test('upvoted queue mode promotes highest-voted upcoming track', () => {
  const store = createRoomStore();
  const { room, invite } = store.create({ sid: 'h', ip: '1.1.1.1', name: 'Host' });
  store.join({ inviteToken: invite.token, sid: 'g1', name: 'G1' });

  store.addToQueue({ roomId: room.id, sid: 'h', videoId: 'AAAAAAAAAAA', title: 'Now' });
  const low = store.addToQueue({ roomId: room.id, sid: 'h', videoId: 'BBBBBBBBBBB', title: 'Low' });
  const high = store.addToQueue({ roomId: room.id, sid: 'h', videoId: 'CCCCCCCCCCC', title: 'High' });

  store.setQueueMode({ roomId: room.id, sid: 'h', mode: 'upvoted' });
  store.voteTrack({ roomId: room.id, sid: 'h', itemId: high.id });
  store.voteTrack({ roomId: room.id, sid: 'g1', itemId: high.id });
  assert.equal(store.snapshot(room, 'h').queue[2].votes, 2);
  assert.equal(store.snapshot(room, 'h').queue[1].id, low.id);

  store.control({ roomId: room.id, sid: 'h', action: 'skip' });
  assert.equal(store.snapshot(room, 'h').queue[0].videoId, 'CCCCCCCCCCC');
});

test('live vibe polls support create, single-choice vote switching, and close', () => {
  const store = createRoomStore();
  const { room, invite } = store.create({ sid: 'h', ip: '1.1.1.1', name: 'Host' });
  store.join({ inviteToken: invite.token, sid: 'g', name: 'Guest' });

  const poll = store.createPoll({
    roomId: room.id,
    sid: 'h',
    question: 'Next mood?',
    options: ['Lo-fi', 'Indie', 'Synth'],
  });
  assert.equal(poll.options.length, 3);

  store.votePoll({ roomId: room.id, sid: 'g', pollId: poll.id, optionId: 'opt_0' });
  let view = store.votePoll({ roomId: room.id, sid: 'g', pollId: poll.id, optionId: 'opt_1' });
  assert.equal(view.options[0].votes, 0);
  assert.equal(view.options[1].votes, 1);

  store.closePoll({ roomId: room.id, sid: 'h' });
  assert.equal(store.snapshot(room, 'h').poll, null);
});

test('playlist link and direct media parsers validate safely', () => {
  assert.equal(parsePlaylistLink('https://www.youtube.com/playlist?list=PL1234567890abcdef'), 'PL1234567890abcdef');
  assert.equal(parsePlaylistLink('https://evil.com/playlist?list=PL1234567890abcdef'), null);

  const mp3 = parseDirectMediaLink('https://cdn.example.com/music/late-night.mp3');
  assert.ok(mp3 && mp3.source === 'audio' && mp3.mediaId.startsWith('audio:'));

  const sc = parseDirectMediaLink('https://soundcloud.com/artist-name/song-title');
  assert.ok(sc && sc.source === 'soundcloud' && sc.mediaId.startsWith('sc:'));

  // Reject unsafe / SSRF / credential URLs
  assert.equal(parseDirectMediaLink('http://cdn.example.com/song.mp3'), null);
  assert.equal(parseDirectMediaLink('https://localhost/song.mp3'), null);
  assert.equal(parseDirectMediaLink('https://127.0.0.1/song.mp3'), null);
  assert.equal(parseDirectMediaLink('https://user:pass@cdn.example.com/song.mp3'), null);
});
