Stoic

Private, invite-only listening rooms powered by YouTube's official embedded player. No accounts required.

Features

Private invite-only rooms (up to 10 people, 24h invite links)

Synchronized playback via YouTube's official IFrame Player API

Live search-as-you-type with view-count sorting & caching

Play, Play next, and + Queue controls, plus queue reorder/remove

Autoplay related songs radio toggle

Ambient blurred thumbnail backdrop & floating emoji reactions

Live room chat & host controls (lock room, host-only playback, majority Vote skip)

Keyboard shortcuts: Space play/pause, N skip, / search

Local Setup

Install dependencies:

npm install


Copy .env.example to .env and add your YouTube Data API v3 key:

YOUTUBE_API_KEY=your_api_key_here
PORT=3000
ALLOWED_ORIGINS=http://localhost:3000


Start the server:

node --env-file=.env server/index.js


Open http://localhost:3000.

Deploying on Render

Build Command: npm install

Start Command: node server/index.js

Environment Variables:

YOUTUBE_API_KEY — YouTube Data API v3 key

NODE_ENV — production

TRUST_PROXY — 1

ALLOWED_ORIGINS — Your live Render URL (no trailing slash)