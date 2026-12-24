Stoic Privacy Notice

Last updated: December 24, 2026

Stoic is a private, invite-only YouTube listening room app designed around zero accounts, no permanent database, and minimal data collection. This notice explains exactly what data Stoic handles while you use it, why it is needed, how long it lasts, and what stays under your control.

Summary

Topic

How Stoic handles it

Accounts & passwords

None required

Permanent database

None — active room data lives in memory only

Ads, trackers & analytics

None

Audio/video downloads

Never — playback uses YouTube's official embedded player

Session cookies

One essential cookie to keep you connected to your room

Local browser storage

Accent theme preference (stoic-theme) and optional PWA shell cache

1. Data Held Temporarily in Server Memory

When you create or join a room, Stoic stores only the data required to run that room in the server's RAM:

Display name: The name you type before creating or joining a room (maximum 40 characters). It is shown to other listeners in the same room and is not verified or tied to an identity.

Session identifier: A random token linked to your room membership so you can refresh or reconnect without losing your spot.

Room state: The room name, invite token (hashed in memory for lookup), member list, online/offline status, host assignment, lock and control settings, current skip votes, queued YouTube video IDs and titles, playback position/state, and recent in-room chat messages.

Rate-limiting counters: Short-lived IP-based counters used to protect room creation, chat, queueing, and /api/search from abuse and quota exhaustion.

Retention: Stoic does not write rooms, queues, or chat messages to disk. Everything in server memory is deleted automatically when you leave, when a room closes or expires, or when the server restarts.

2. Cookies & Browser Storage

Stoic uses only essential browser storage needed for the app to function:

Essential session cookie (HttpOnly; SameSite=Strict): Issued by the server to keep your session attached to your room and protect against cross-site request forgery. In production over HTTPS, the Secure flag is enabled.

Theme preference (localStorage key stoic-theme): Stores which accent theme (ice, amber, violet, or emerald) you picked on your device. This never leaves your browser.

Service worker cache (PWA): When your browser registers sw.js, it caches only static app-shell assets (/, /style.css, /app.js, /favicon.svg, /manifest.json) so Stoic loads faster and can be installed to a home screen. API endpoints (/api/*) and live Socket.IO connections (/socket.io/*) are never cached.

3. What Stoic Does Not Do

Does not require registration, email addresses, phone numbers, or passwords.

Does not use advertising networks, behavioral tracking pixels, or third-party analytics.

Does not download, record, convert, proxy, or re-host YouTube audio or video.

Does not inspect or log the contents of your private chat messages or invite links. Server error logs record only error names and code locations.

4. YouTube & Third-Party Services

To play and find music, Stoic relies on two official YouTube interfaces:

YouTube IFrame Player API (in your browser): Videos stream directly from YouTube inside the official embedded player. When a video loads or plays, Google and YouTube receive standard browser request data (such as your IP address, device/browser details, and video ID) and may set their own cookies according to their policies.

YouTube Data API v3 (on the server, optional): When YOUTUBE_API_KEY is configured on the server, Stoic sends only your search query or video ID to YouTube's API to fetch video titles, channel names, thumbnails, and view counts. Your display name and session cookie are never sent to YouTube.

Your use of embedded YouTube playback is also governed by:

YouTube Terms of Service

Google Privacy Policy

5. Security Protections

Stoic enforces standard web protections by default:

Strict Content Security Policy (CSP) restricting scripts, styles, frames, workers, and manifests to trusted origins.

Permissions-Policy disabling access to camera, microphone, geolocation, payment, and USB APIs.

Origin verification on WebSocket upgrades and state-changing requests.

Per-session and per-IP rate limits to reduce spam and automated scraping.

Encrypted transport (HTTPS) when deployed behind a production host or reverse proxy.

6. Hosting Provider Logs

The server or cloud platform hosting a Stoic instance (for example, Render or another Node.js host) may keep standard infrastructure logs such as IP addresses, HTTP request paths, timestamps, and user-agent strings for uptime monitoring, debugging, and security. Consult the hosting provider's privacy documentation for their specific retention schedule and data-processing regions.

7. Your Choices & Deleting Your Data

Because Stoic has no accounts or permanent database, you can remove your data at any time:

Leave a room: Click Leave to drop your session from the room immediately.

Remove a member (host): Hosts can remove any listener from the People tab, or pass host control and leave to end their own session.

Clear local browser data: Clear site cookies, localStorage, and site cache in your browser settings to erase your session cookie, saved theme (stoic-theme), and PWA cache.

8. Self-Hosted Instances & Changes

If you are using a self-hosted copy of Stoic run by a friend or organization, that operator is responsible for the server configuration, hosting environment, and any additional notice obligations that apply to their deployment.

When this notice is updated, the Last updated date at the top will change to reflect the revision.