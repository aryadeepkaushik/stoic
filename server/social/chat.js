'use strict';

const crypto = require('node:crypto');
const { isHost, canModerateChat, sanitizeText } = require('../security/permissions');

const ALLOWED_EMOJIS = new Set(['🔥', '❤️', '👏', '💯', '😂', '✨']);

/**
 * Advanced Room Chat & Ephemeral Reaction Controller.
 * Supports replies, editing, soft deletion, pinning, reactions, cursor pagination,
 * and per-user reaction rate limiting.
 */
class RoomChatController {
  constructor({ maxMessages = 500, reactionWindowMs = 3000, reactionMax = 6 } = {}) {
    this.maxMessages = maxMessages;
    this.reactionWindowMs = reactionWindowMs;
    this.reactionMax = reactionMax;
    this.messagesByRoom = new Map(); // roomId -> message[]
    this.reactionHits = new Map();   // `${roomId}:${userKey}` -> timestamp[]
  }

  _bucket(roomId) {
    if (!this.messagesByRoom.has(roomId)) this.messagesByRoom.set(roomId, []);
    return this.messagesByRoom.get(roomId);
  }

  postMessage(roomId, { authorKey, authorName, body, replyToId = null }) {
    const clean = sanitizeText(body, 500);
    if (!clean) throw new Error('empty_message');
    const msg = {
      id: `msg_${crypto.randomBytes(6).toString('hex')}`,
      roomId,
      authorKey,
      authorName: sanitizeText(authorName || 'Listener', 40),
      replyToId: replyToId || null,
      body: clean,
      isPinned: false,
      reactions: {}, // emoji -> string[] (reactorKeys)
      editedAt: null,
      deletedAt: null,
      createdAt: new Date().toISOString()
    };
    const list = this._bucket(roomId);
    list.push(msg);
    if (list.length > this.maxMessages) list.splice(0, list.length - this.maxMessages);
    return msg;
  }

  editMessage(room, roomId, actorKey, messageId, newBody) {
    const msg = this._bucket(roomId).find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) return { ok: false, reason: 'not_found' };
    if (msg.authorKey !== actorKey) return { ok: false, reason: 'forbidden' };
    const clean = sanitizeText(newBody, 500);
    if (!clean) return { ok: false, reason: 'empty_message' };
    msg.body = clean;
    msg.editedAt = new Date().toISOString();
    return { ok: true, message: msg };
  }

  deleteMessage(room, roomId, actorKey, messageId) {
    const msg = this._bucket(roomId).find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) return { ok: false, reason: 'not_found' };
    if (!canModerateChat(room, actorKey, msg)) return { ok: false, reason: 'forbidden' };
    msg.body = '';
    msg.isPinned = false;
    msg.deletedAt = new Date().toISOString();
    return { ok: true, message: msg };
  }

  pinMessage(room, roomId, actorKey, messageId, pinned = true) {
    if (!isHost(room, actorKey)) return { ok: false, reason: 'not_host' };
    const list = this._bucket(roomId);
    const msg = list.find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) return { ok: false, reason: 'not_found' };
    msg.isPinned = Boolean(pinned);
    return { ok: true, message: msg };
  }

  toggleReaction(roomId, reactorKey, messageId, emoji) {
    if (!ALLOWED_EMOJIS.has(emoji)) return { ok: false, reason: 'invalid_emoji' };
    const msg = this._bucket(roomId).find((m) => m.id === messageId && !m.deletedAt);
    if (!msg) return { ok: false, reason: 'not_found' };
    const current = msg.reactions[emoji] || [];
    const idx = current.indexOf(reactorKey);
    if (idx === -1) current.push(reactorKey);
    else current.splice(idx, 1);
    if (current.length) msg.reactions[emoji] = current;
    else delete msg.reactions[emoji];
    return { ok: true, message: msg };
  }

  canSendLiveReaction(roomId, userKey, emoji, nowMs = Date.now()) {
    if (!ALLOWED_EMOJIS.has(emoji)) return { ok: false, reason: 'invalid_emoji' };
    const key = `${roomId}:${userKey}`;
    const hits = (this.reactionHits.get(key) || []).filter((t) => nowMs - t < this.reactionWindowMs);
    if (hits.length >= this.reactionMax) return { ok: false, reason: 'rate_limited' };
    hits.push(nowMs);
    this.reactionHits.set(key, hits);
    return { ok: true };
  }

  getPage(roomId, { beforeId = null, limit = 50 } = {}) {
    const list = this._bucket(roomId);
    const capped = Math.min(100, Math.max(1, limit));
    let endIdx = list.length;
    if (beforeId) {
      const found = list.findIndex((m) => m.id === beforeId);
      if (found !== -1) endIdx = found;
    }
    const startIdx = Math.max(0, endIdx - capped);
    const items = list.slice(startIdx, endIdx);
    return {
      items,
      hasMore: startIdx > 0,
      nextCursor: items.length ? items[0].id : null
    };
  }
}

module.exports = { RoomChatController, ALLOWED_EMOJIS };
