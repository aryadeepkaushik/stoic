<div align="center">

<img src="./public/stoic-wordmark.png" alt="Stoic logo" width="180" />

<h1>Stoic</h1>

<p><strong>Same track. Same second. Zero noise.</strong></p>
<p>Private, invite-only listening rooms synced with YouTube's official embedded player. No accounts. No tracking. Nothing stored.</p>

<p>
  <img src="https://img.shields.io/badge/Node.js-18%2B-02071d?style=flat-square&logo=node.js&logoColor=6bcbf7" alt="Node.js 18+" />
  <img src="https://img.shields.io/badge/Express-4.21-02071d?style=flat-square&logo=express&logoColor=6bcbf7" alt="Express" />
  <img src="https://img.shields.io/badge/Socket.IO-4.8-02071d?style=flat-square&logo=socket.io&logoColor=6bcbf7" alt="Socket.IO" />
  <img src="https://img.shields.io/badge/YouTube-Official_Embed-02071d?style=flat-square&logo=youtube&logoColor=6bcbf7" alt="YouTube Official Embed" />
  <img src="https://img.shields.io/badge/Accounts-0-02071d?style=flat-square&color=02071d&labelColor=02071d" alt="Zero Accounts" />
</p>

<p>
  <a href="#features">Features</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#local-setup">Local Setup</a> ·
  <a href="#deploy-on-render">Deploy</a>
</p>

</div>

---

## What is Stoic?

**Stoic** is a minimal, midnight-themed listening room built for small private groups (up to 10 people). Create a room, send a 24-hour invite link, and listen to the same YouTube video in lockstep with live chat, autoplay radio, and zero bloat.

> No database. No sign-ups. No analytics. Rooms live strictly in server memory and disappear when the night ends.

---

## Features

| Feature | What it does |
| --- | --- |
| **Private rooms** | Invite-only rooms with SHA-256 hashed 24-hour invite links and host lock controls |
| **Synced playback** | Play, pause, seek, skip, and drift-check via YouTube's official IFrame Player API |
| **Smart live search** | Debounced search-as-you-type with server-side caching and popularity (`viewCount`) sorting |
| **Full queue controls** | **Play** now, **Play next**, **+ Queue**, reorder (`↑` / `↓`), and remove tracks |
| **Autoplay radio** | Optional toggle to automatically shuffle related songs when the queue runs dry |
| **Ambient stage** | Heavily blurred thumbnail backdrop shifts the room's mood with every track |
| **Live reactions & chat** | Built-in room chat (last 50 messages) plus floating emoji reactions (`🔥` `❤️` `👏` `💯`) |
| **Host & guest fairness** | Optional host-only playback with live **Vote skip (`count/needed`)** for guests |

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `N` | Skip to next track |
| `/` | Focus search & queue box |

*(Shortcuts automatically pause while typing in search or chat.)*

---

## Local Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure `.env`
Copy `.env.example` to `.env` and add your YouTube Data API v3 key:
```env
YOUTUBE_API_KEY=your_api_key_here
PORT=3000
ALLOWED_ORIGINS=http://localhost:3000
```

### 3. Start the server
```bash
npm run dev
```
Open **`http://localhost:3000`**.

---

## Deploy on Render

1. Push this repository to GitHub (never commit `.env` or `node_modules`).
2. Create a new **Web Service** on [Render](https://render.com) connected to your repo.
3. Use:
   - **Build Command:** `npm install`
   - **Start Command:** `node server/index.js`
4. Add these environment variables:

| Key | Value |
| --- | --- |
| `YOUTUBE_API_KEY` | Your YouTube Data API v3 key |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `1` |
| `ALLOWED_ORIGINS` | `https://your-app.onrender.com` *(no trailing `/`)* |

---

## Project Structure

```text
stoic/
├── public/
│   ├── index.html          # Landing, lobby & listening room UI
│   ├── privacy.html        # Privacy notice
│   ├── style.css           # Midnight design system & animations
│   ├── app.js              # Socket sync, YouTube API & live search
│   ├── favicon.svg         # Three-bar Stoic favicon
│   └── stoic-wordmark.svg  # Logo lockup
├── server/
│   ├── index.js            # Express, Helmet CSP & Socket.IO server
│   ├── rooms.js            # In-memory rooms, queue & skip votes
│   ├── youtube.js          # YouTube Data API v3 search & stats sort
│   ├── sessions.js         # HttpOnly session store
│   └── limits.js           # Rate limiter
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

---

## Privacy & Terms

Stoic only embeds YouTube's official player — it does **not** download, cache, or re-host audio or video. See [privacy.md](./privacy.md) for full details.