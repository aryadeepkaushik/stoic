&lt;div align=&quot;center&quot;&gt;

&lt;img src=&quot;./public/stoic-wordmark.png&quot; alt=&quot;Stoic logo&quot; width=&quot;180&quot; /&gt;

&lt;h3&gt;Same track. Same second. Zero noise.&lt;/h3&gt;

&lt;p&gt;Private, invite-only rooms where friends listen to YouTube together, in sync.&lt;br /&gt;No accounts required. No database in the default server.&lt;/p&gt;

&lt;p&gt;
  &lt;img src=&quot;https://img.shields.io/badge/Node.js-18%2B-151412?style=flat-square&amp;logo=node.js&amp;logoColor=d8b56c&quot; alt=&quot;Node.js 18+&quot; /&gt;
  &lt;img src=&quot;https://img.shields.io/badge/Express-4.21-151412?style=flat-square&amp;logo=express&amp;logoColor=d8b56c&quot; alt=&quot;Express 4.21&quot; /&gt;
  &lt;img src=&quot;https://img.shields.io/badge/Socket.IO-4.8-151412?style=flat-square&amp;logo=socket.io&amp;logoColor=d8b56c&quot; alt=&quot;Socket.IO 4.8&quot; /&gt;
  &lt;img src=&quot;https://img.shields.io/badge/YouTube-Official_Embed-151412?style=flat-square&amp;logo=youtube&amp;logoColor=d8b56c&quot; alt=&quot;YouTube official embed&quot; /&gt;
&lt;/p&gt;

&lt;p&gt;&lt;a href=&quot;https://stoic-gvok.onrender.com/&quot;&gt;&lt;strong&gt;▶ Try the live app&lt;/strong&gt;&lt;/a&gt;&lt;/p&gt;

&lt;p&gt;
  &lt;a href=&quot;#how-it-works&quot;&gt;How it works&lt;/a&gt; ·
  &lt;a href=&quot;#features&quot;&gt;Features&lt;/a&gt; ·
  &lt;a href=&quot;#quick-start&quot;&gt;Quick start&lt;/a&gt; ·
  &lt;a href=&quot;#deploy-on-render&quot;&gt;Deploy&lt;/a&gt; ·
  &lt;a href=&quot;#privacy&quot;&gt;Privacy&lt;/a&gt;
&lt;/p&gt;

&lt;/div&gt;

&lt;!-- Add a screenshot or GIF of a listening room here, for example:

--&gt;

## How it works

1. **Create** a room.
2. **Share** the invite link. It lasts 24 hours.
3. **Listen** together. Everyone plays the same video in their own official YouTube player. Sync is approximate, so press **Resync** if timing drifts.

Each room holds up to **10 people**. In the default server configuration, rooms exist only in memory and clear on restart.

## Features

**Listening**
- Play, pause, seek, and skip stay in sync for everyone, with drift checks
- Fast live search (`220ms` debounce, `5s` upstream timeout, in-flight request deduplication, cached repeat queries) with results sorted by view count and automatic fallback to relevance order if stats time out
- Queue controls: play now, play next, add to queue, reorder, and remove
- Optional autoplay radio that shuffles related songs when the queue is empty
- Sleep timer (15 min, 30 min, 1 hour, or end of song)
- Synced or plain lyrics lookup via LRCLIB (with lyrics.ovh fallback)
- Export the playlist

**Together**
- Live chat (last 50 messages)
- Floating emoji reactions: 🔥 ❤️ 👏 💯
- Optional host-only playback, where guests can vote to skip
- Join from a phone by scanning a QR code
- Name your room and pick a vibe: Default, Late Night, Focus, or Pre-game

**Performance & Design**
- Warm gallery light/dark theme (`public/patches/stoic-ui-upgrade.css`) with self-hosted **Mona Sans** font (`public/fonts/`) — zero external font CDNs
- Zero heavy vendor bundles (no Three.js, Vanta, GSAP, or Lenis)
- Built-in `node:zlib` gzip compression with cached static responses
- Network-first service worker (`stoic-shell-v17`) with versioned assets (`?v=17`) so updates appear without stale CSS
- Strict Content Security Policy (zero inline scripts or styles)

**Privacy & Safety**
- Invite-only rooms that the host can lock at any time
- Invite links expire after 24 hours, are stored as SHA-256 hashes, and can be rotated by the host
- HttpOnly, `SameSite=Strict` session cookie (`stoic_sid`) and server-side rate limits

## Quick start

**You need:** [Node.js](https://www.google.com/search?q=https%3A%2F%2Fnodejs.org) 18 or newer, and an optional YouTube Data API v3 key (needed for search and video checks).

&lt;details&gt;
&lt;summary&gt;&lt;strong&gt;How to get a YouTube API key&lt;/strong&gt;&lt;/summary&gt;

1. Open the [Google Cloud Console](https://www.google.com/search?q=https%3A%2F%2Fconsole.cloud.google.com%2F) and create a project.
2. Enable **YouTube Data API v3**.
3. Go to **Credentials**, choose **Create credentials**, then **API key**.

&lt;/details&gt;

```bash
# 1. Get the code
git clone https://github.com/aryadeepkaushik/stoic.git
cd stoic

# 2. Install dependencies
npm install

# 3. Set your API key (macOS / Linux)
export YOUTUBE_API_KEY="your_api_key_here"

# 4. Start the server
npm start
```

On Windows PowerShell:

```powershell
$env:YOUTUBE_API_KEY = "your_api_key_here"
npm.cmd start
```

Then open **http://localhost:3000**.

### Environment variables

Set these in your shell or hosting dashboard. The default `npm start` script does **not** load `.env` automatically (use `npm run dev` on Node 20.6+ or copy values from `.env.example`).

| Variable | Description | Default / Example |
| --- | --- | --- |
| `YOUTUBE_API_KEY` | Server-side YouTube Data API v3 key | _(optional)_ |
| `PORT` | Port the server listens on | `3000` |
| `ALLOWED_ORIGINS` | Origin(s) allowed to connect | `http://localhost:3000` |
| `TRUST_PROXY` | Set to `1` only behind one trusted reverse proxy (e.g. Render) | `0` |
| `NODE_ENV` | Set to `production` in deployed environments | `production` |

## Tests

```bash
npm test
```

Runs the automated Node test suite covering rooms, server integration, YouTube link handling, security checks, and optional v1 modules.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `N` | Next track |
| `/` | Jump to search |
| `Ctrl+K` / `Cmd+K` | Open command palette |

Shortcuts are disabled while typing in search or chat inputs.

## Deploy on Render

1. Push the code to GitHub. Never commit `.env` or `node_modules`.
2. On [Render](https://www.google.com/search?q=https%3A%2F%2Frender.com), create a new **Web Service** and connect your repo.
3. Set the commands:
   - **Build command:** `npm install`
   - **Start command:** `node server/index.js`
4. Add the environment variables:

| Variable | Value |
| --- | --- |
| `YOUTUBE_API_KEY` | Your API key |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` |
| `ALLOWED_ORIGINS` | `https://your-app.onrender.com` (no trailing `/`) |

## Project structure

```text
stoic/
├── public/                        # Frontend
│   ├── index.html                 # Landing, lobby, and listening room
│   ├── privacy.html               # Privacy notice page
│   ├── style.css                  # Base styles and layout
│   ├── patches/
│   │   ├── stoic-ui-upgrade.css   # Warm gallery theme, doors, vinyl crate, room UI
│   │   └── settings-modal-fix.css # Settings modal refinements
│   ├── fonts/                     # Self-hosted Mona Sans font files (OFL)
│   ├── js/
│   │   └── v1-client.js           # Client helper for optional v1 modules
│   ├── app.js                     # Sync, YouTube player, search, and commands
│   ├── effects.js                 # Lightweight scroll/parallax and crate interactions
│   ├── live.js                    # Mini-dock and Media Session integration
│   ├── theme.js                   # Light/dark theme handling
│   ├── sw.js                      # Service worker (stoic-shell-v17, network-first)
│   ├── manifest.json              # Web app manifest
│   ├── robots.txt                 # Crawler rules
│   ├── sitemap.xml                # Sitemap
│   ├── favicon.svg                # Favicon
│   └── stoic-wordmark.png         # Logo
├── server/                        # Backend
│   ├── index.js                   # Express, Helmet CSP, gzip, lyrics proxy, Socket.IO
│   ├── rooms.js                   # Rooms, queue, and skip votes
│   ├── youtube.js                 # YouTube API search, caching, and deduplication
│   ├── sessions.js                # HttpOnly session store
│   ├── limits.js                  # Rate limiter
│   ├── scheduler.js               # Optional listening-party scheduler module
│   ├── db/                        # Optional persistence layer (not mounted by default)
│   ├── routes/v1.js               # Optional v1 API routes (not mounted by default)
│   ├── security/permissions.js    # Permission helpers
│   ├── social/chat.js             # Extended chat helpers
│   └── sync/state.js              # Authoritative sync state helpers
├── test/                          # Automated tests
├── .env.example
├── INTEGRATION.md
├── package.json
├── privacy.md
└── README.md
```

> **Note:** `server/routes/v1.js` and `server/db/` contain optional account, playlist, and permanent-room modules that are **not mounted** in the default `server/index.js` runtime.

## Privacy

Stoic plays everything through YouTube's official embedded player. It does **not** download, cache, or re-host audio or video. Stoic has no analytics or ads of its own, though YouTube's embedded player is covered by [Google's Privacy Policy](https://www.google.com/search?q=https%3A%2F%2Fpolicies.google.com%2Fprivacy).

See [privacy.md](https://www.google.com/search?q=.%2Fprivacy.md) for full details.
