# Stoic Privacy Notice
 
_Last updated: 24 December 2026_
 
This notice explains what Stoic handles when you use it.
 
Stoic is built and run by **Aryadeep Kaushik**. For privacy questions or complaints, email [aryadeepkaushik2007@gmail.com](mailto:aryadeepkaushik2007@gmail.com).
 
## At a glance
 
| Topic | How Stoic handles it |
| --- | --- |
| Accounts and passwords | None, and no Google sign-in |
| Database | None. Room data is held in server memory |
| Ads and analytics | None in Stoic's own code. YouTube's player may show ads |
| Rooms | Private and invite-only, not listed or searchable |
| Video and audio | Played through YouTube's official player, never downloaded or re-hosted |
 
## What Stoic stores
 
### In your room
 
| Data | Details |
| --- | --- |
| Display name | Up to 40 characters, visible to others in the room |
| Chat messages | Only the last 50 in each room |
| Queue | Video ID, title and who added it |
| Room details | Room identifier, members, host, settings and playback position |
| Invite links | Stored only as a one-way hash. They expire after 24 hours, and the host can replace them at any time |
| Removed people | Their session identifier, so they cannot rejoin with it, until the room closes |
 
### On the server
 
- **Rate-limit counters:** short-term request counts per IP address and session, to stop abuse. They reset on a timer.
- **Error logs:** only the error name and where it happened. No names, messages or links.
 
### In your browser
 
- **Session cookie (`stoic_sid`):** a random identifier that recognises your browser. It is HttpOnly and SameSite=Strict, and lasts up to 7 days.
- **Current room:** remembered until you close the tab or leave.
- **Preferences:** colour theme, volume, room vibe, autoplay and loop, until you clear site data.
- **App files:** a cached copy may be kept so the app can load.
 
## How long data is kept
 
- **Sessions** end after 24 hours without activity, and no later than 7 days after creation.
- **Rooms** close after 24 hours without activity, or when the host leaves.
- **Disconnected members** are removed after about one to two minutes unless they reconnect. The host is not removed this way.
- **Your messages and queued videos** can stay in an open room after you leave.
- **A server restart** removes all rooms, sessions, chat messages and invites.
 
## YouTube and other services
 
Stoic uses **YouTube API Services**.
 
- **In your browser:** the video player and thumbnails load directly from YouTube. YouTube and Google may set cookies and process data, such as your IP address and how you use the player.
- **From the server:** when a YouTube Data API key is configured, search requests and video checks are sent to Google.
- **Lyrics:** when a track plays, the server sends the song title and, where known, the artist to [LRCLIB](https://lrclib.net), and sometimes to lyrics.ovh. Your display name, session identifier and chat messages are not sent.
- **Hosting:** the hosting provider may keep standard logs, including IP addresses, request paths (which can contain song searches), times and browser details, under its own retention rules.
 
See the [Google Privacy Policy](https://policies.google.com/privacy) and [YouTube Terms of Service](https://www.youtube.com/t/terms).
 
## Your choices
 
- Leave a room at any time.
- Clear your cookies to end your session. There is no account to delete.
- Use a private browsing window to start a new session each time.
- Email [aryadeepkaushik2007@gmail.com](mailto:aryadeepkaushik2007@gmail.com) to ask about your data.
 
## Children
 
Stoic is not intended for anyone under 18. YouTube's own age rules also apply.
 
## Changes
 
If this notice changes, the date at the top will change too.
 