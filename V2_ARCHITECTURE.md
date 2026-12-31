# Stoic v2 Architecture (Zero UI Change)

This upgrade adds production architecture improvements **without altering `public/` HTML, CSS, or interface design**.

## What Was Added
1. **`shared/types.js` + `tsconfig.json`**:
   - TypeScript-compatible JSDoc `@typedef` contracts (`RoomSnapshot`, `QueueItemView`, `PlaybackState`, `MemberView`) shared across server and future TS migration.
   - Lightweight runtime validators (`isQueueMode`, `isMediaSource`, `isControlAction`, `isValidPersistedRoom`).
   - Zero-build compatible (`npm start` stays instant). Enable strict checking anytime with `npx tsc --noEmit`.
2. **`server/persistence.js` (Restart-Proof Rooms)**:
   - Default mode: pure in-memory (zero config, instant tests).
   - File snapshot mode: set `STOIC_SNAPSHOT_PATH=./data/rooms.json` in `.env` to atomically save/restore active rooms, invite hashes, queues, co-hosts, queue modes, suggestions, and live polls across Render/Fly restarts (`0600` owner-only permissions).
   - Gracefully ignores corrupted/stale snapshots on boot.
3. **Clock-Sync Endpoint (`/api/time`) & Enriched `/health`**:
   - `GET /health` now returns `{ ok: true, serverNow, uptimeSec }`.
   - `GET /api/time` returns `{ serverNow }` with `Cache-Control: no-store` for accurate client RTT/2 drift estimation.

## Enabling Restart-Proof Rooms on Render / Fly
Add to your environment variables:
```env
STOIC_SNAPSHOT_PATH=/tmp/stoic-rooms.json
```
*(For multi-instance horizontal scaling later, implement the same `{ load, save, close }` interface backed by Redis.)*
