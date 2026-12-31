'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRoomStore } = require('../server/rooms');
const { createFilePersistence } = require('../server/persistence');
const {
  isQueueMode,
  isMediaSource,
  isControlAction,
  isValidPersistedRoom,
} = require('../shared/types');

test('shared/types validators accept valid values and reject malformed inputs', () => {
  assert.equal(isQueueMode('normal'), true);
  assert.equal(isQueueMode('shuffle'), true);
  assert.equal(isQueueMode('upvoted'), true);
  assert.equal(isQueueMode('invalid'), false);

  assert.equal(isMediaSource('youtube'), true);
  assert.equal(isMediaSource('audio'), true);
  assert.equal(isMediaSource('soundcloud'), true);
  assert.equal(isMediaSource('ftp'), false);

  assert.equal(isControlAction('seek'), true);
  assert.equal(isControlAction('drop_db'), false);

  assert.equal(isValidPersistedRoom(null), false);
  assert.equal(isValidPersistedRoom({ id: 'abc' }), false);
});

test('file persistence survives simulated server restart with 0600 permissions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stoic-persist-'));
  const snapFile = path.join(tmpDir, 'rooms.json');

  try {
    const p1 = createFilePersistence(snapFile);
    const store1 = createRoomStore({ persistence: p1 });

    const { room, invite } = store1.create({
      sid: 'host_sid',
      ip: '10.0.0.1',
      name: 'Arya',
      roomName: 'Midnight Study',
    });
    store1.join({ inviteToken: invite.token, sid: 'guest_sid', name: 'Kabir' });
    const dj = store1.snapshot(room, 'guest_sid').members.find((m) => m.isYou);
    store1.setCoHost({ roomId: room.id, sid: 'host_sid', memberId: dj.memberId, enabled: true });
    store1.setQueueMode({ roomId: room.id, sid: 'host_sid', mode: 'upvoted' });
    const q = store1.addToQueue({
      roomId: room.id,
      sid: 'host_sid',
      videoId: 'dQw4w9WgXcQ',
      title: 'Test Track',
    });
    assert.throws(() => store1.voteTrack({ roomId: room.id, sid: 'guest_sid', itemId: q.id }), /bad_input/);
    store1.addToQueue({
      roomId: room.id,
      sid: 'guest_sid',
      videoId: 'AAAAAAAAAAA',
      title: 'Second Track',
    });
    store1.createPoll({
      roomId: room.id,
      sid: 'host_sid',
      question: 'Next vibe?',
      options: ['Chill', 'Hype'],
    });

    // Ensure snapshot file exists with restricted owner-only perms (0600 on POSIX)
    assert.equal(fs.existsSync(snapFile), true);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(snapFile).mode & 0o777;
      assert.equal(mode, 0o600);
    }

    // Simulated restart: fresh store hydrates from the same snapshot file
    const p2 = createFilePersistence(snapFile);
    const store2 = createRoomStore({ persistence: p2 });
    const found = store2.findByInvite(invite.token);
    assert.equal(found.id, room.id);

    const snap = store2.snapshot(found, 'guest_sid');
    assert.equal(snap.roomName, 'Midnight Study');
    assert.equal(snap.isCoHost, true);
    assert.equal(snap.queueMode, 'upvoted');
    assert.equal(snap.queue.length, 2);
    assert.equal(snap.poll.question, 'Next vibe?');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('corrupted snapshot file is handled gracefully without crashing boot', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stoic-corrupt-'));
  const snapFile = path.join(tmpDir, 'rooms.json');
  try {
    fs.writeFileSync(snapFile, '{not valid json', 'utf8');
    const store = createRoomStore({ persistence: createFilePersistence(snapFile) });
    const { room } = store.create({ sid: 's1', ip: '1.1.1.1', name: 'Host' });
    assert.ok(store.get(room.id));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('rotateInvite and addChat persist immediately, and hydration skips malformed entries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stoic-qa-'));
  const snap = path.join(dir, 'rooms.json');
  try {
    const store1 = createRoomStore({ persistence: createFilePersistence(snap) });
    const created = store1.create({ name: 'Room X', hostName: 'Host', sid: 'sid-h1', ip: '1.2.3.4' });
    const { room, invite } = created;
    store1.addChat({ roomId: room.id, sid: 'sid-h1', text: 'persisted hello' });
    const rotated = store1.rotateInvite({ roomId: room.id, sid: 'sid-h1' });
    assert.notEqual(rotated.token, invite.token);

    // Reload from disk and verify chat & rotated invite work
    const store2 = createRoomStore({ persistence: createFilePersistence(snap) });
    const restored = store2.get(room.id);
    assert.ok(restored);
    assert.equal(restored.chat.length, 1);
    assert.equal(restored.chat[0].text, 'persisted hello');
    assert.equal(store2.findByInvite(rotated.token).id, room.id);

    // Inject malformed null queue and poll option entries alongside valid data
    const raw = JSON.parse(fs.readFileSync(snap, 'utf8'));
    raw[0].queue = [null, { id: 'q1', videoId: 'dQw4w9WgXcQ', title: 'Valid Track', addedBy: 'Host' }];
    raw[0].poll = {
      id: 'p1',
      question: 'Next vibe?',
      createdBy: 'Host',
      createdAt: Date.now(),
      options: [null, { id: 'o1', label: 'Chill', votes: [] }],
    };
    fs.writeFileSync(snap, JSON.stringify(raw), 'utf8');

    const store3 = createRoomStore({ persistence: createFilePersistence(snap) });
    const safeRoom = store3.get(room.id);
    assert.ok(safeRoom);
    assert.equal(safeRoom.queue.length, 1);
    assert.equal(safeRoom.queue[0].videoId, 'dQw4w9WgXcQ');
    assert.equal(safeRoom.poll.options.length, 1);
    assert.equal(safeRoom.poll.options[0].label, 'Chill');

    // Directory path must throw cleanly on save without leaving stray .tmp files
    const badAdapter = createFilePersistence(dir);
    assert.throws(() => badAdapter.save([]), /directory/i);
    assert.equal(fs.readdirSync(dir).some((f) => f.endsWith('.tmp')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
