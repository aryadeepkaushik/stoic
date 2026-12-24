<div align="center">
  <img src="./public/stoic-wordmark.png" alt="Stoic" width="220" />
  <p><strong>Same track. Same second. Zero noise.</strong></p>
  <p>Private, invite-only YouTube listening rooms with zero accounts and nothing left behind.</p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D18-0b0d14?style=flat-square&logo=nodedotjs&logoColor=e7f0f9" alt="Node.js >= 18" />
    <img src="https://img.shields.io/badge/Socket.IO-4.8-0b0d14?style=flat-square&logo=socketdotio&logoColor=e7f0f9" alt="Socket.IO" />
    <img src="https://img.shields.io/badge/Express-4.21-0b0d14?style=flat-square&logo=express&logoColor=e7f0f9" alt="Express" />
    <img src="https://img.shields.io/badge/PWA-Installable-0b0d14?style=flat-square" alt="PWA Installable" />
  </p>
</div>

## Features

| Category | What's included |
| --- | --- |
| **Synced Listening** | Official YouTube IFrame player synced in real time, crossfade-style track switches, loop mode (`Off / Song / Queue`), volume/mute slider, and lock-screen / headset `MediaSession` controls. |
| **Smart Radio & Queue** | Music-only (`videoCategoryId=10`) popularity-weighted artist & scene radio shuffle, clickable search cards with `Play next` and `+ Queue`, drag-and-drop queue reordering, live **Up Next** preview strip, and session **History** tab. |
| **Synced Lyrics** | Real-time LRC lyrics via a CSP-safe `/api/lyrics` proxy (`lrclib.net` with `lyrics.ovh` fallback), Apple Music-style active line highlight, and click-to-seek on any lyric line. |
| **Social & Room Controls** | Invite-only links with built-in monochrome **SVG QR code**, **Pass host** control, vote-skip counter, live listener avatars & "listening together" indicator, typing indicator, room activity micro-feed, emoji reactions with progress pins, and `1080×1080` PNG story card export. |
| **Design & UX** | Editorial dark UI with blurred ambient backdrop, subtle film grain, dynamic artwork accent tint, room vibe presets (`Default / Late Night / Focus / Pre-game`), 4 accent themes, `⌘K` / `Ctrl+K` command palette, sleep timer (`15m / 30m / 1h / End of song`), mobile bottom-sheet & sticky mini-player, and offline-ready PWA shell. |
| **Security & Privacy** | Zero accounts, zero database (rooms live in RAM only), strict CSP (`default-src 'self'`), `HttpOnly; SameSite=Strict` cookies (`Secure` in production), HSTS, WebSocket `Origin` validation, `X-Stoic` API header checks, per-IP/session rate limiting, and zero media downloads. |

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / Pause |
| `N` | Skip track |
| `/` | Focus search |
| `M` | Mute / Unmute |
| `⌘K` / `Ctrl+K` | Open command palette |

## Run Locally

```bash
npm install
cp .env.example .env
```

Add your YouTube Data API v3 key to `.env`:

```env
YOUTUBE_API_KEY=your_youtube_api_key_here
```

Start the dev server (automatically loads `.env`):

```bash
npm run dev
```

*(On Windows PowerShell if scripts are restricted, run `npm.cmd run dev`.)*

Open `http://localhost:3000`.

## Deploy to Render

| Setting | Value |
| --- | --- |
| **Runtime** | `Node` |
| **Build Command** | `npm install` |
| **Start Command** | `node server/index.js` |
| **Health Check Path** | `/health` |

| Env Var | Value |
| --- | --- |
| `YOUTUBE_API_KEY` | Your YouTube Data API v3 key *(restrict to YouTube Data API v3 only in Google Cloud Console)* |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` |
| `ALLOWED_ORIGINS` | Your live Render URL with **no trailing `/`** (e.g. `https://your-service.onrender.com`) |

> Never commit `.env` or `node_modules/`. After deploying, update `og:image` and `twitter:image` in `public/index.html` to your full live URL for WhatsApp/Discord link previews.

## Project Structure

```text
stoic/
├── server/
│   ├── index.js        # Express, Helmet CSP, Socket.IO, /health, /api/search, /api/lyrics
│   ├── rooms.js        # In-memory rooms, queue, host transfer, skip votes, chat
│   ├── youtube.js      # YouTube Data API v3 search, duration/view parsing, lookup
│   ├── sessions.js     # Ephemeral cookie sessions
│   └── limits.js       # Rate limiting
├── public/
│   ├── index.html      # App shell, OG metadata, PWA manifest link
│   ├── style.css       # Editorial dark theme, GPU layers, responsive mobile sheet
│   ├── app.js          # Sync engine, radio shuffle, lyrics, QR code, Cmd+K, MediaSession
│   ├── theme.js        # Cross-page theme & vibe sync (CSP-safe)
│   ├── privacy.html    # In-app privacy notice
│   ├── manifest.json   # PWA manifest
│   ├── sw.js           # Static app-shell service worker
│   ├── favicon.svg
│   ├── stoic-logo.svg
│   └── stoic-wordmark.png
├── privacy.md
├── package.json
└── README.md
```

## Privacy & Terms

Stoic does not download, proxy, or store audio or video. Playback runs through YouTube's official embedded player. See [privacy.md](./privacy.md) for full details.