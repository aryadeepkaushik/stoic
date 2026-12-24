<div align="center">
 
<img src="./public/stoic-wordmark.png" alt="Stoic logo" width="180" />
 
<h3>Same track. Same second. Zero noise.</h3>
 
<p>Private, invite-only rooms where friends listen to YouTube together, in sync.<br />No accounts. No database.</p>
 
<p>
  <img src="https://img.shields.io/badge/Node.js-18%2B-02071d?style=flat-square&logo=node.js&logoColor=6bcbf7" alt="Node.js 18+" />
  <img src="https://img.shields.io/badge/Express-4.21-02071d?style=flat-square&logo=express&logoColor=6bcbf7" alt="Express 4.21" />
  <img src="https://img.shields.io/badge/Socket.IO-4.8-02071d?style=flat-square&logo=socket.io&logoColor=6bcbf7" alt="Socket.IO 4.8" />
  <img src="https://img.shields.io/badge/YouTube-Official_Embed-02071d?style=flat-square&logo=youtube&logoColor=6bcbf7" alt="YouTube official embed" />
</p>
 
<p>
  <a href="#how-it-works">How it works</a> ·
  <a href="#features">Features</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#deploy-on-render">Deploy</a>
</p>
 
</div>
 
<!-- Add a screenshot or GIF of a listening room here, for example:
![A Stoic listening room](./docs/screenshot.png)
-->
 
---
 
## How it works
 
1. **Create** a room.
2. **Share** the invite link. It lasts 24 hours.
3. **Listen** together. Everyone hears the same moment of the same video.
 
Each room holds up to **10 people**. Rooms exist only in server memory, so they are gone once the server restarts.
 
## Features
 
**Listening**
- Play, pause, seek and skip stay in sync for everyone, with drift checks
- Search as you type, with results sorted by view count
- Queue controls: play now, play next, add to queue, reorder and remove
- Optional autoplay radio that shuffles related songs when the queue is empty
 
**Together**
- Live chat (last 50 messages)
- Floating emoji reactions: 🔥 ❤️ 👏 💯
- Optional host-only playback, where guests can vote to skip
 
**Privacy and safety**
- Invite-only rooms that the host can lock
- Invite links expire after 24 hours and are stored as SHA-256 hashes
- A blurred thumbnail backdrop changes with each track (just for the mood)
 
## Quick start
 
**You need:** [Node.js](https://nodejs.org) 18 or newer, and a YouTube Data API v3 key.
 
<details>
<summary><strong>How to get a YouTube API key</strong></summary>
 
1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable **YouTube Data API v3**.
3. Go to **Credentials**, choose **Create credentials**, then **API key**.
 
</details>
 
```bash
# 1. Get the code (replace <your-username>)
git clone https://github.com/<your-username>/stoic.git
cd stoic
 
# 2. Install dependencies
npm install
 
# 3. Create your settings file, then add your API key to it
cp .env.example .env
 
# 4. Start the server
npm run dev
```
 
Then open **http://localhost:3000**.
 
### Settings (`.env`)
 
| Variable | Description | Example |
| --- | --- | --- |
| `YOUTUBE_API_KEY` | Your YouTube Data API v3 key | `your_api_key_here` |
| `PORT` | Port the server runs on | `3000` |
| `ALLOWED_ORIGINS` | Web address allowed to connect | `http://localhost:3000` |
 
## Keyboard shortcuts
 
| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `N` | Next track |
| `/` | Jump to search |
 
Shortcuts are off while you type in search or chat.
 
## Deploy on Render
 
1. Push the code to GitHub. Never commit `.env` or `node_modules`.
2. On [Render](https://render.com), create a new **Web Service** and connect your repo.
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
├── public/                 # Frontend
│   ├── index.html          # Landing, lobby and listening room
│   ├── privacy.html        # Privacy notice
│   ├── style.css           # Design and animations
│   ├── app.js              # Sync, YouTube player and search
│   ├── favicon.svg         # Favicon
│   └── stoic-wordmark.svg  # Logo
├── server/                 # Backend
│   ├── index.js            # Express, security headers and Socket.IO
│   ├── rooms.js            # Rooms, queue and skip votes
│   ├── youtube.js          # YouTube search
│   ├── sessions.js         # HttpOnly session store
│   └── limits.js           # Rate limiter
├── .env.example
├── package.json
└── README.md
```
 
## Privacy
 
Stoic plays everything through YouTube's official embedded player. It does **not** download, cache or re-host audio or video. Stoic has no analytics of its own, but YouTube's player is covered by [Google's privacy policy](https://policies.google.com/privacy).
 
See [privacy.md](./privacy.md) for details.
 