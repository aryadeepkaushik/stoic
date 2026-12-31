'use strict';

const ALLOWED_BANNER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BANNER_BYTES = 2 * 1024 * 1024; // 2 MB

function isHost(room, memberKey) {
  return Boolean(room && memberKey && room.hostKey === memberKey);
}

function canControlPlayback(room, memberKey) {
  if (!room || !memberKey) return false;
  if (room.hostOnly) return isHost(room, memberKey);
  return true;
}

function canManageRoom(room, memberKey) {
  return isHost(room, memberKey);
}

function canModerateChat(room, memberKey, message) {
  if (!room || !memberKey || !message) return false;
  if (isHost(room, memberKey)) return true;
  return message.authorKey === memberKey;
}

function canTransferHost(room, actorKey, targetMemberKey, connectedMemberKeys) {
  if (!isHost(room, actorKey)) return { ok: false, reason: 'not_host' };
  if (!targetMemberKey || targetMemberKey === actorKey) return { ok: false, reason: 'invalid_target' };
  if (!connectedMemberKeys || !connectedMemberKeys.has(targetMemberKey)) {
    return { ok: false, reason: 'target_offline' };
  }
  return { ok: true };
}

function validateAssetMeta({ mimeType, byteLength }) {
  if (!ALLOWED_BANNER_TYPES.has(String(mimeType || '').toLowerCase())) {
    return { ok: false, reason: 'unsupported_format' };
  }
  if (!Number.isFinite(byteLength) || byteLength <= 0 || byteLength > MAX_BANNER_BYTES) {
    return { ok: false, reason: 'invalid_size' };
  }
  return { ok: true };
}

function sanitizeText(input, maxLen = 500) {
  return String(input || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

module.exports = {
  isHost,
  canControlPlayback,
  canManageRoom,
  canModerateChat,
  canTransferHost,
  validateAssetMeta,
  sanitizeText,
  MAX_BANNER_BYTES
};
