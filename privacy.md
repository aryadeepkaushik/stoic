# Privacy notice for Stoic

> **Draft for legal review.** Last updated [DATE].
> Replace the bracketed items before publishing. Keep this file and `public/privacy.html` identical in substance.

Stoic is operated by [PROVIDER NAME]. For privacy questions, contact [EMAIL].

## What Stoic stores

Stoic is a private, invite-only listening room. It does not need an account, a password, or a Google sign-in.

- **Display name.** The name you type, up to 40 characters. A blank name is shown as "Guest".
- **Session.** A random session identifier, stored in a cookie named `stoic_sid`. The cookie is HttpOnly and SameSite=Strict. It lasts up to 7 days. A session ends after 24 hours without activity, and no later than 7 days after it was created.
- **Invite link.** The server stores only a one-way hash (SHA-256) of each invite token, not the token itself. Links expire after 24 hours. The host can replace a link at any time, and the old link then stops working.
- **Room content.** Room settings, the queue (YouTube video IDs and titles), the current playback position, and chat messages. Only the last 50 chat messages are kept per room, and each message is up to 500 characters.
- **Membership.** Who is in a room, and whether they are the host, online, or offline. A member who disconnects is removed after about one to two minutes.
- **Removed members.** When the host removes someone, their session identifier is kept with the room, so they cannot rejoin with the same invite link. This record ends when the room closes.
- **Browser storage.** Your browser keeps the ID of the room you are in, in `sessionStorage`. This is cleared when you close the tab or leave the room.
- **Rate-limit counters.** Counts of recent requests per session and per IP address, kept in memory for short periods.
- **Logs.** Stoic's server logs record only the names of errors (for example, "TypeError"). They do not record request bodies, invite tokens, cookies, chat text, or API keys.

Stoic's server keeps room and session data in memory. Restarting the server deletes all rooms and sessions. Idle rooms (no activity for 24 hours) are closed and removed.

## Where data is kept

Room and session data is held in the memory of the server running Stoic. It is not written to a database in this version. [LEGAL REVIEW: Confirm the hosting provider, the server location, and whether any logs, backups, or infrastructure records outside the application keep IP addresses or other request data, and for how long.]

## YouTube and Google

- Videos play through the **official YouTube embedded player**. Stoic does not download, extract, store, proxy, or re-host any video, audio, or stream.
- When a video loads, your browser contacts YouTube directly. YouTube may set its own cookies and process data under the [Google Privacy Policy](https://policies.google.com/privacy). Stoic does not control that processing. [LEGAL REVIEW: Stoic uses the standard embed address (youtube.com), not the reduced-cookie address (youtube-nocookie.com). Confirm whether this is the intended choice and whether the notice must say more about it.]
- The YouTube player may show YouTube's own branding, controls, and advertisements. Stoic cannot remove or change them.
- If the host has configured a YouTube API key, Stoic's server sends search requests and video checks to Google's YouTube Data API. These requests come from the server, and only to YouTube's own API addresses. Stoic never fetches a link you submit.
- Use of YouTube is subject to the [YouTube Terms of Service](https://www.youtube.com/t/terms).

## What Stoic does not do

- It does not require or store Google or YouTube passwords, and it does not use Google sign-in.
- It does not run advertising or analytics in its own code.
- It does not set tracking cookies. The only cookie Stoic sets is the session cookie described above.
- It does not download, store, or re-host video or audio.
- It does not list rooms publicly. Rooms are private, are not listed, and cannot be searched.

## Who receives data

- **Other people in your room** can see your display name, your chat messages, the queue, and whether you are online, for as long as you are in the room.
- **The host** can see the invite link's expiry time and can remove members.
- **Google and YouTube** receive the requests made when the player loads, and any search or video check made through the server.
- **Service providers.** [LEGAL REVIEW: List the hosting provider and any other processors, and the countries where data is processed.]

Stoic does not sell personal data.

## Your choices

- **Leave a room** at any time with the Leave button. Leaving as the host closes the room for everyone.
- **Log out** to end your session and disconnect from all rooms in the browser.
- **Clear cookies** for the site to end your session immediately.
- **Ask for your data.** Contact [EMAIL]. Because rooms and sessions are held only in server memory, many records end when the room closes, the session expires, or the server restarts. [LEGAL REVIEW: Confirm how access and deletion requests are handled under the law that applies.]

## Children

Stoic is not directed at children under [AGE]. [LEGAL REVIEW: Set the age, and confirm how YouTube's own age rules apply to the videos shared in a room.]

## Changes to this notice

[LEGAL REVIEW: Describe how users will be told about changes, for example a notice on the site and a new "Last updated" date.]