# Stoic v1.0 Modular Upgrade Pack — Drop-in Integration Guide

Zero new npm dependencies (pure Node.js `>=18`). Unzip into the root of `aryadeepkaushik/stoic` so every file lands in `server/`, `public/`, and `test/`.

## Included Modules (All Tests Passing)
- `server/db/schema.sql` — Additive PostgreSQL/SQLite schema (`users`, `sessions`, `rooms`, `user_likes`, `playlists`, `listening_history`, `queue_items`, `song_votes`, `chat_messages`, `message_reactions`, `scheduled_parties`, `notifications`).
- `server/db/store.js` — `StoicStore` atomic persistence facade (`crypto.scrypt` auth, idempotent guest migration, likes, playlists, history, preferences, permanent rooms, parties, notifications).
- `server/routes/v1.js` — Express route binder (`registerStoicV1Routes`) adding optional auth, library, history, preferences, permanent rooms, parties, and notifications behind existing `requireStoicHeader` middleware.
- `server/sync/state.js` — `AuthoritativeSyncState` (monotonic revision rejection + drift check) and `rankQueueWithVotes` (deterministic FIFO tie-breaking without interrupting the current track).
- `server/social/chat.js` — `RoomChatController` (replies, edit, soft delete, host pinning, message reactions, cursor pagination, live reaction rate limiting).
- `server/security/permissions.js` — Server-side authorization & asset validation helpers.
- `server/scheduler.js` — Deduplicated server-side `PartyScheduler`.
- `public/js/v1-client.js` — Reconnect backoff with jitter, YouTube IFrame `onError` recovery map, honest playback capability flags (`audioCrossfade: false`), and guest likes `localStorage` fallback.
- `public/patches/settings-modal-fix.css` — Fixes the live Room Settings **Room name** input overflow, adds `amoled` / `light` modes, and enforces `prefers-reduced-motion`.
- `test/phase1.test.js` & `test/v1-modules.test.js` — Full `node:test` verification suite.

## Run Full Test Suite
```bash
node --test test/phase1.test.js test/v1-modules.test.js
```

## Minimal Wiring in `server/index.js` & `public/index.html`
```js
const { StoicStore } = require('./db/store');
const { registerStoicV1Routes } = require('./routes/v1');
const { PartyScheduler } = require('./scheduler');

const store = new StoicStore(process.env.STOIC_STORE_PATH || './data/stoic-store.json');
registerStoicV1Routes(app, { store, middleware: [requireStoicHeader] });

const scheduler = new PartyScheduler({
  store,
  onPartyDue: (party) => io.emit('party:due', party)
});
scheduler.start();
```
Add in `public/index.html` after existing assets:
```html
<link rel="stylesheet" href="/patches/settings-modal-fix.css" />
<script src="/js/v1-client.js"></script>
```
