# Stoic Privacy Notice

_Last updated: 31 December 2026_

This notice explains what Stoic handles when you use the live app at [stoic-gvok.onrender.com](https://stoic-gvok.onrender.com/).

Stoic is built and run by **Aryadeep Kaushik**. For privacy questions or requests, email [aryadeepkaushik2007@gmail.com](mailto:aryadeepkaushik2007@gmail.com).

## At a glance

| Topic | How Stoic handles it |
| --- | --- |
| Accounts and passwords | Not enabled in the default live server (no Google sign-in) |
| Database | None in the default live server — room data stays in server memory |
| Ads and analytics | None in Stoic's own code (YouTube's embedded player may show ads) |
| Fonts | Self-hosted locally (`Mona Sans`); no requests to external font CDNs |
| Rooms | Private and invite-only — not listed or searchable |
| Video and audio | Played through YouTube's official embedded player; never downloaded or re-hosted |

> **Note for developers inspecting this repo:** The repository includes optional, unmounted modules under `server/db/` and `server/routes/v1.js` for accounts, playlists, and permanent rooms. They are **not** mounted or active in the default `server/index.js` server. If a self-hosted deployment enables those modules later, its operator must update this notice to reflect persistent storage and accounts.

## What Stoic stores

### In your room (server memory only)

| Data | Details |
| --- | --- |
| Display name | Up to 40 characters, visible to others in the room |
| Chat messages | Only the last 50 messages in each room |
| Queue | Video ID, title, and who added it |
| Room details | Room identifier, members, host, settings, vibe, and playback position |
| Invite links | Stored only as a SHA-256 one-way hash; expire after 24 hours and can be rotated by the host at any time |
| Removed people | Their session identifier, so they cannot rejoin with it until the room closes |

### On the server

- **Rate-limit counters:** short-term request counts per IP address and session to prevent abuse; reset on a timer.
- **Short-term search cache & deduplication:** identical YouTube search queries are briefly cached and coalesced in memory so repeat searches don't trigger redundant API calls. Search queries are not tied to your display name or session ID.
- **Error logs:** only the error name and where it occurred — no display names, chat messages, or invite links.

### In your browser

- **Session cookie (`stoic_sid`):** a random identifier that recognises your browser. It is `HttpOnly` and `SameSite=Strict`, and lasts up to 7 days.
- **Current room:** remembered until you close the tab or leave.
- **Preferences:** colour theme (light/dark gallery mode), volume, room vibe, autoplay, and loop settings, stored locally until you clear site data.
- **App shell cache (service worker `stoic-shell-v17`):** caches static app files (HTML, CSS, JS, fonts) using a network-first strategy so the app loads quickly and updates cleanly. It does **not** cache chat messages, personal data, or YouTube video/audio.

## How long data is kept

- **Sessions** end after 24 hours without activity, and no later than 7 days after creation.
- **Rooms** close after 24 hours without activity, or when the host leaves.
- **Disconnected members** are removed after about 1 to 2 minutes unless they reconnect. The host is not removed this way.
- **Your messages and queued videos** remain in an open room until it closes or they roll out of the 50-message limit.
- **A server restart** clears all rooms, sessions, chat messages, search caches, and invites.

## YouTube and other third-party services

Stoic uses **YouTube API Services**.

- **In your browser:** the embedded video player and video thumbnails load directly from YouTube. YouTube and Google may set cookies and process data (such as your IP address and player interactions).
- **From the server:** when `YOUTUBE_API_KEY` is configured, search queries and video ID checks are sent to Google's YouTube Data API v3. Your display name, session cookie, and chat messages are never sent.
- **Lyrics:** when a track plays, the server sends the song title and (when known) the artist name to [LRCLIB](https://www.google.com/search?q=https%3A%2F%2Flrclib.net), and falls back to [lyrics.ovh](https://www.google.com/search?q=https%3A%2F%2Flyrics.ovh) when needed. Your display name, session identifier, IP address, and chat messages are not sent by Stoic to those services.
- **Hosting:** the hosting provider (such as Render) may keep standard access logs — including IP addresses, request paths (which may include search terms), timestamps, and browser user-agent strings — under its own retention policy.

See the [Google Privacy Policy](https://www.google.com/search?q=https%3A%2F%2Fpolicies.google.com%2Fprivacy) and [YouTube Terms of Service](https://www.google.com/search?q=https%3A%2F%2Fwww.youtube.com%2Ft%2Fterms).

## Your choices

- Leave a room at any time.
- Clear your browser cookies and site data to end your session and remove cached app files — there is no account to delete in the default server.
- Use a private/incognito browsing window to start with a fresh session each visit.
- Email [aryadeepkaushik2007@gmail.com](mailto:aryadeepkaushik2007@gmail.com) with any privacy question or request.

## Children

Stoic is not intended for anyone under 18. YouTube's own age requirements also apply.

## Changes

If this notice changes, the date at the top will be updated.
