(function () {
  'use strict';

  // ---------- Constants ----------

  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;
  const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
  const ROOM_KEY = 'stoic-room';
  const DRIFT_OK = 1.5;
  const SEEK_OK = 0.75;
  const GATE_DELAY_MS = 2500;
  const YT_TIMEOUT_MS = 10000;
  const EMIT_TIMEOUT_MS = 8000;
  const SYNC_NOTE_MS = 3000;
  const CHAT_KEEP = 50;
  const CHAT_DOM_LIMIT = 200;
  const SEARCH_MAX = 200;
  const LIVE_SEARCH_MIN = 4;
  const LIVE_SEARCH_DEBOUNCE_MS = 550;
  const SEARCH_LINK_RE = /^(https?:|www\.|(m\.)?youtube\.com|youtu\.be)/i;
  const PLAYER_STATE = { ENDED: 0, PLAYING: 1, BUFFERING: 3 };

  // Resume errors that mean the stored room can no longer be used.
  const RESUME_CLEARS = [
    'not_member', 'not_found', 'session_expired', 'no_session', 'unauthorized', 'bad_input',
  ];

  const MESSAGES = {
    offline: 'Still connecting, or you are offline. Wait a moment and try again.',
    timeout: 'The server did not answer. Check your connection and try again.',
    not_member: 'You are no longer in this room.',
    not_host: 'Only the host can do that.',
    banned: 'You were removed from this room, so this link cannot be used to rejoin.',
    locked: 'This room is locked. Ask the host to unlock it.',
    full: 'This room is full.',
    invite_invalid: 'This invite link is not valid. Ask the host for a new one.',
    invite_expired: 'This invite link has expired. Ask the host for a new one.',
    bad_input: 'That request was not valid. Check it and try again.',
    bad_target: 'That person cannot be removed.',
    empty: 'Add a video to the queue first.',
    queue_full: 'The queue is full. Wait for a video to finish.',
    limit_rooms: 'You have reached the room limit for now. Try again later.',
    capacity: 'Stoic is at capacity right now. Try again later.',
    not_found: 'That room no longer exists.',
    rate_limited: 'Too many requests. Wait a moment and try again.',
    session_expired: 'Your session ended. Reload the page to continue.',
    invalid_link: 'That is not a YouTube video link or video ID.',
    video_not_found: 'That video does not exist or has been removed.',
    not_embeddable: 'That video cannot be played in an embedded player.',
    lookup_failed: 'Stoic could not check that video right now. Try again later.',
    server_error: 'Something went wrong on the server. Try again.',
    search_disabled: 'Search is not available on this server. Paste a link or video ID instead.',
    bad_query: 'That search is not valid. Try different words.',
    search_failed: 'Search failed on the server. Paste a YouTube link or check Render logs.',
    search_quota: 'Daily YouTube search quota reached. Paste a YouTube link or video ID directly.',
    no_session: 'Your session is not active. Reload the page.',
    busy: 'Stoic is busy right now. Try again shortly.',
    unauthorized: 'Your session is not active. Reload the page to continue.',
    too_many_connections: 'Too many open connections from this network. Close other Stoic tabs and reload.',
    forbidden: 'The request was blocked. Reload the page and try again.',
    bad_request: 'That request could not be understood.',
    name_required: 'Enter your display name first.',
  };

  const ENDED_MESSAGES = {
    removed: 'The host removed you from this room.',
    closed: 'The host left, so this room is closed.',
    idle: 'This room closed after a day without activity.',
    session_ended: 'You logged out, so you left the room.',
    session_expired: 'Your session ended. Start or join a room again.',
  };

  const PLAYER_ERRORS = {
    2: 'This video link is not valid.',
    5: 'This video cannot play in this browser.',
    100: 'This video was removed or is private.',
    101: 'The video owner does not allow embedded playback.',
    150: 'The video owner does not allow embedded playback.',
    153: 'This video could not verify the page referrer for embedded playback.',
  };

  const CONNECTION_TEXT = {
    connecting: 'Connecting…',
    connected: 'Connected',
    reconnecting: 'Reconnecting…',
    disconnected: 'Disconnected. Reload the page to continue.',
  };

  const KICK_CONFIRM =
    'Removing someone ends their place in the room. If they still have the invite link, they can try to rejoin, so replace the link too.';
  const LEAVE_HOST_CONFIRM = 'Leaving as host closes the room for everyone. Continue?';
  const NO_TOKEN_NOTICE =
    'This link isn’t kept after a page reload. Create a new link to share. The old link stops working.';

  const TABS = [
    { key: 'queue', tab: 'tab-queue', panel: 'panel-queue' },
    { key: 'chat', tab: 'tab-chat', panel: 'panel-chat' },
    { key: 'people', tab: 'tab-people', panel: 'panel-people' },
    { key: 'history', tab: 'tab-history', panel: 'panel-history' },
    { key: 'lyrics', tab: 'tab-lyrics', panel: 'panel-lyrics' },
  ];

  // ---------- State ----------

  const S = {
    socket: null,
    searchEnabled: false,
    roomId: null,
    isHost: false,
    locked: false,
    hostOnlyControl: false,
    queue: [],
    members: [],
    chat: [],
    state: null,
    serverOffset: 0,
    inviteToken: null,
    inviteExpiresAt: null,
    listening: false,
    apiReady: false,
    player: null,
    playerReady: false,
    playerFailed: false,
    playerError: null,
    currentVideoId: null,
    endedFor: null,
    syncNote: '',
    syncNoteTimer: null,
    gateTimer: null,
    liveSearchTimer: null,
    searchSeq: 0,
    searchCache: new Map(),
    channelById: new Map(),
    radioPool: [],
    radioSeed: '',
    freshStartUntil: 0,
    recentIds: [],
    autoQueuedFor: null,
    autoplayEnabled: true,
    skipVotes: { count: 0, needed: 1 },
    roomName: 'Listening room',
    myName: '',
    sessionTracks: [],
    toastTimer: null,
    copyTimer: null,
    typingTimer: null,
    lastTypingSent: 0,
    loopMode: 'off',
    volume: 100,
    muted: false,
    vibe: 'default',
    lyricsLines: [],
    lyricsForVideo: null,
    lyricsActiveIdx: -1,
    lyricsCache: new Map(),
    lastNowVideoId: null,
    lastElapsedSec: -1,
    sleepMode: 'off',
    sleepEndsAt: 0,
    sleepTimerId: null,
  };

  // ---------- Small helpers ----------

  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showToast(text) {
    const node = $('toast');
    if (!node || !text) return;
    node.textContent = text;
    node.hidden = false;
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => {
      node.hidden = true;
    }, 2600);
  }

  function setStatus(id, text) {
    $(id).textContent = text || '';
    if (text && (id === 'add-status' || id === 'invite-status' || id === 'people-status')) {
      showToast(text);
    }
  }

  function setBusy(button, busy) {
    button.disabled = busy;
    button.setAttribute('aria-busy', String(busy));
  }

  function openDialog(id) {
    const dialog = $(id);
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function closeDialog(id) {
    const dialog = $(id);
    if (typeof dialog.close === 'function') {
      if (dialog.open) dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  function validTime(ms) {
    if (ms === null || ms === undefined) return null;
    const n = Number(ms);
    if (!Number.isFinite(n)) return null;
    const date = new Date(n);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatClock(ms) {
    const date = validTime(ms);
    return date ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  }

  function formatTime(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function formatViews(n) {
    const num = Number(n) || 0;
    if (num <= 0) return '';
    if (num >= 1e9) return `${(num / 1e9).toFixed(1).replace(/\.0$/, '')}B views`;
    if (num >= 1e6) return `${(num / 1e6).toFixed(1).replace(/\.0$/, '')}M views`;
    if (num >= 1e3) return `${(num / 1e3).toFixed(1).replace(/\.0$/, '')}K views`;
    return `${num} views`;
  }

  function makeThumb(videoId, title) {
    const img = document.createElement('img');
    img.className = 'thumb';
    img.src = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      const parent = img.parentElement;
      if (parent) parent.classList.add('no-thumb');
      img.remove();
    });
    return img;
  }

  function getName() {
    return $('name').value.trim();
  }

  class AppError extends Error {
    constructor(code) {
      super(code);
      this.name = 'AppError';
      this.code = code;
    }
  }

  function errorText(err) {
    const code = err && err.code;
    return (code && MESSAGES[code]) || MESSAGES.server_error;
  }

  // ---------- Storage (room ID only, tab-scoped) ----------

  function storedRoomId() {
    try {
      const value = sessionStorage.getItem(ROOM_KEY);
      return value && ROOM_ID_RE.test(value) ? value : null;
    } catch (err) {
      return null;
    }
  }

  function storeRoom(id) {
    try {
      sessionStorage.setItem(ROOM_KEY, id);
    } catch (err) {
      /* storage unavailable: resume will not work after a reload */
    }
  }

  function clearStoredRoom() {
    try {
      sessionStorage.removeItem(ROOM_KEY);
    } catch (err) {
      /* ignore */
    }
  }

  // ---------- Network ----------

  // Plain HTTP call to our own server. Sends the CSRF header on every request.
  async function api(path, method, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const timeoutMs = Number(options.timeoutMs) || 8500;
    const ctrl = new AbortController();
    const externalSignal = options.signal;
    const onExternalAbort = () => ctrl.abort();
    if (externalSignal) {
      if (externalSignal.aborted) throw new AppError('aborted');
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(path, {
        method: method || 'GET',
        credentials: 'same-origin',
        headers: { 'X-Stoic': '1' },
        signal: ctrl.signal,
      });
    } catch (err) {
      if (externalSignal && externalSignal.aborted) throw new AppError('aborted');
      if (err && err.name === 'AbortError') throw new AppError('timeout');
      throw new AppError('offline');
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
    let data = null;
    try {
      data = await response.json();
    } catch (err) {
      data = null;
    }
    if (!response.ok) {
      const code = (data && data.error) || (response.status === 429 ? 'rate_limited' : 'server_error');
      throw new AppError(code);
    }
    return data;
  }

  // Socket call with an acknowledgement. Resolves with the ack, or rejects with AppError.
  function emit(event, payload) {
    return new Promise((resolve, reject) => {
      if (!S.socket || !S.socket.connected) {
        reject(new AppError('offline'));
        return;
      }
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new AppError('timeout'));
      }, EMIT_TIMEOUT_MS);
      S.socket.emit(event, payload || {}, (ack) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (ack && ack.ok) {
          resolve(ack);
        } else {
          reject(new AppError((ack && ack.error) || 'server_error'));
        }
      });
    });
  }

  function setConnection(state) {
    const node = $('connection');
    node.dataset.state = state;
    node.textContent = CONNECTION_TEXT[state] || CONNECTION_TEXT.disconnected;
  }

  // ---------- Views and lobby ----------

  const VIEWS = ['landing', 'lobby', 'room'];

  function showView(name) {
    for (const view of VIEWS) {
      $(`view-${view}`).hidden = view !== name;
    }
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } catch (_) {
      window.scrollTo(0, 0);
    }
  }

  function showLobbyError(message) {
    $('lobby-error').textContent = message || '';
    $('lobby-error').hidden = !message;
  }

  function renderResumeBox() {
    $('resume-box').hidden = !(storedRoomId() && !S.roomId);
  }

  function openLobby(focus) {
    showView('lobby');
    renderResumeBox();
    (focus === 'join' ? $('invite') : $('name')).focus();
  }

  // Accepts a bare token, or a same-origin link containing ?join=.
  function parseInvite(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    if (TOKEN_RE.test(text)) return text;
    try {
      const url = new URL(text, window.location.origin);
      if (url.origin !== window.location.origin) return null;
      const token = url.searchParams.get('join');
      return token && TOKEN_RE.test(token) ? token : null;
    } catch (err) {
      return null;
    }
  }

  // Reads ?join= from the address bar, removes it, and prefills the join field.
  // The user still presses Join, so a link never joins a room by itself.
  function readJoinLink() {
    const raw = new URLSearchParams(window.location.search).get('join');
    if (raw === null) return false;
    window.history.replaceState(null, '', window.location.pathname);
    const token = parseInvite(raw);
    $('invite').value = token || '';
    if (!token) showLobbyError(MESSAGES.invite_invalid);
    return true;
  }

  // ---------- Session and socket ----------

  async function ensureSession() {
    const data = await api('/api/session', 'POST');
    S.searchEnabled = Boolean(data && data.searchEnabled);
    renderSearchAvailability();
    connectSocket();
  }

  function connectSocket() {
    if (S.socket) return;
    if (typeof window.io !== 'function') {
      setConnection('disconnected');
      showView('lobby');
      showLobbyError('The connection library did not load. Reload the page to try again.');
      return;
    }
    const socket = window.io({ autoConnect: false });
    S.socket = socket;
    socket.on('connect', onSocketConnect);
    socket.on('disconnect', onSocketDisconnect);
    socket.on('connect_error', onSocketConnectError);
    socket.on('room:update', onRoomUpdate);
    socket.on('state', onStateEvent);
    socket.on('chat', onChatEvent);
    socket.on('kicked', onKicked);
    socket.on('typing', onTypingEvent);
    socket.on('activity', onActivityEvent);
    window.stoicBridge = {
      emit: function (event, payload, cb) {
        if (!S.socket || !S.socket.connected) { if (cb) cb({ ok: false, error: 'not_connected' }); return; }
        S.socket.emit(event, payload, function (res) { if (cb) cb(res); });
      }
    };
    setConnection('connecting');
    socket.connect();
  }

  async function onSocketConnect() {
    setConnection('connected');
    const rp = $('reconnect-pill');
    if (rp) rp.hidden = true;
    const id = S.roomId || storedRoomId();
    if (!id) return;
    try {
      const snap = await emit('room:resume', { roomId: id });
      enterRoom(snap, null, { focus: false });
    } catch (err) {
      if (RESUME_CLEARS.includes(err.code)) {
        leaveRoom(errorText(err));
      } else if (!S.roomId) {
        showView('lobby');
        showLobbyError(errorText(err));
        renderResumeBox();
      }
    }
  }

  function onSocketDisconnect(reason) {
    if (reason === 'io client disconnect') return;
    setConnection('reconnecting');
    const rp = $('reconnect-pill');
    if (rp) rp.hidden = false;
    if (reason === 'io server disconnect' && S.socket) {
      setTimeout(() => {
        if (S.socket && !S.socket.connected) S.socket.connect();
      }, 1000);
    }
  }

  function onSocketConnectError(err) {
    const message = err && err.message;
    if (message === 'unauthorized' || message === 'too_many_connections') {
      if (S.socket) S.socket.disconnect();
      setConnection('disconnected');
      leaveRoom(MESSAGES[message]);
      return;
    }
    setConnection('reconnecting');
  }

  function onRoomUpdate(data) {
    if (!S.roomId || !data) return;
    const previous = S.members;
    applyRoomFields(data);
    announceChanges(previous, S.members);
    renderAll();
    if (typeof window.stoicFeaturesUpdate === 'function') window.stoicFeaturesUpdate(data);
  }

  function onStateEvent(st) {
    if (!S.roomId) return;
    applyServerState(st);
    syncPlayer(S.listening);
    renderQueue();
    renderNow();
    renderControls();
  }

  function onChatEvent(msg) {
    if (!S.roomId || !msg) return;
    S.chat.push(msg);
    if (S.chat.length > CHAT_KEEP) S.chat.splice(0, S.chat.length - CHAT_KEEP);
    appendChat(msg);
    if (['🔥', '❤️', '👏', '💯'].includes(String(msg.text || '').trim())) {
      spawnReaction(msg.text.trim());
    }
  }

  function onTypingEvent(data) {
    const note = $('typing-note');
    if (!note || !data || !data.name) return;
    note.textContent = `${data.name} is typing…`;
    clearTimeout(S.typingTimer);
    S.typingTimer = setTimeout(() => {
      note.textContent = '';
    }, 2600);
  }

  function onKicked(data) {
    const reason = data && data.reason;
    leaveRoom(ENDED_MESSAGES[reason] || MESSAGES.session_expired);
  }

  // ---------- Room state ----------

  function applyRoomFields(data) {
    if (typeof data.roomName === 'string' && data.roomName.trim()) {
      S.roomName = data.roomName.trim();
    }
    S.isHost = data.isHost === true;
    const me = Array.isArray(data.members) ? data.members.find((m) => m.isYou) : null;
    if (me && me.name) S.myName = me.name;
    S.locked = data.locked === true;
    S.hostOnlyControl = data.hostOnlyControl === true;
    S.queue = Array.isArray(data.queue) ? data.queue : [];
    S.members = Array.isArray(data.members) ? data.members : [];
    if (data.skipVotes && typeof data.skipVotes === 'object') {
      S.skipVotes = {
        count: Number(data.skipVotes.count) || 0,
        needed: Math.max(1, Number(data.skipVotes.needed) || 1),
      };
    }
  }

  function applyServerState(st) {
    if (!st || typeof st !== 'object') {
      S.state = null;
      return;
    }
    const serverNow = Number(st.serverNow);
    if (Number.isFinite(serverNow)) S.serverOffset = serverNow - Date.now();
    const updatedAt = Number(st.updatedAt);
    const position = Number(st.position);
    S.state = {
      videoId: typeof st.videoId === 'string' && VIDEO_ID_RE.test(st.videoId) ? st.videoId : null,
      playing: st.playing === true,
      position: Number.isFinite(position) ? position : 0,
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    };
  }

  function enterRoom(snap, invite, opts) {
    const options = opts || {};
    if (!snap || !ROOM_ID_RE.test(snap.roomId || '')) {
      throw new AppError('server_error');
    }
    if (S.roomId !== snap.roomId) {
      resetPlayer();
      S.listening = false;
      S.inviteToken = null;
      S.inviteExpiresAt = null;
    }
    S.roomId = snap.roomId;
    storeRoom(snap.roomId);
    applyRoomFields(snap);
    applyServerState(snap.state);
    S.chat = Array.isArray(snap.chat) ? snap.chat.slice(-CHAT_KEEP) : [];
    if (invite && invite.token) {
      S.inviteToken = invite.token;
      S.inviteExpiresAt = invite.expiresAt;
    } else if (snap.invite && snap.invite.expiresAt) {
      S.inviteExpiresAt = snap.invite.expiresAt;
    }
    showView('room');
    ensurePlayer();
    renderAll();
    renderChat();
    syncPlayer(S.listening);
    if (options.focus) {
      const title = $('room-title');
      title.tabIndex = -1;
      title.focus();
    }
  }

  function leaveRoom(message) {
    resetPlayer();
    clearStoredRoom();
    clearTimeout(S.gateTimer);
    clearTimeout(S.syncNoteTimer);
    S.roomId = null;
    S.roomName = 'Listening room';
    S.sessionTracks = [];
    document.title = 'Stoic · Listen together';
    S.isHost = false;
    S.locked = false;
    S.hostOnlyControl = false;
    S.queue = [];
    S.members = [];
    S.chat = [];
    S.state = null;
    S.inviteToken = null;
    S.inviteExpiresAt = null;
    S.listening = false;
    S.syncNote = '';
    closeDialog('invite-dialog');
    closeDialog('settings-dialog');
    $('chat-log').replaceChildren();
    $('queue').replaceChildren();
    $('members').replaceChildren();
    $('results').hidden = true;
    setStatus('add-status', '');
    setStatus('add-error', '');
    setStatus('people-status', '');
    setStatus('chat-error', '');
    hideGate();
    showView('lobby');
    showLobbyError(message || '');
    renderResumeBox();
    updateSync();
  }

  function canControl() {
    return S.isHost || !S.hostOnlyControl;
  }

  function memberName(memberId) {
    const member = S.members.find((m) => m.memberId === memberId);
    return member ? member.name : 'Someone who left';
  }

  function announceChanges(previous, next) {
    if (!previous.length) return;
    const previousIds = new Set(previous.map((m) => m.memberId));
    const nextIds = new Set(next.map((m) => m.memberId));
    const joined = next.filter((m) => !previousIds.has(m.memberId) && !m.isYou);
    const left = previous.filter((m) => !nextIds.has(m.memberId) && !m.isYou);
    const parts = [
      ...joined.map((m) => `${m.name} joined.`),
      ...left.map((m) => `${m.name} left.`),
    ];
    if (parts.length) setStatus('people-status', parts.join(' '));
  }

  // ---------- Rendering ----------

  function renderAll() {
    renderHeader();
    renderQueue();
    renderNow();
    renderMembers();
    renderControls();
    syncSettingsInputs();
  }

  function renderHeader() {
    const host = S.members.find((m) => m.isHost);
    $('room-title').textContent = S.roomName || 'Listening room';
    $('room-sub').textContent = `Hosted by ${host ? host.name : 'the host'} · Private and invite-only`;
    renderInviteButtons();
  }

  function renderInviteButtons() {
    $('invite-btn').hidden = !S.isHost;
    $('settings-btn').hidden = !S.isHost;
  }

  function renderQueue() {
    const list = $('queue');
    list.replaceChildren();
    const loaded = Boolean(S.state && S.state.videoId);
    S.queue.forEach((item, index) => {
      const current = index === 0 && loaded && S.state.videoId === item.videoId;
      const li = el('li', current ? 'current' : '');
      if (current) li.setAttribute('aria-current', 'true');
      else if (canControl()) {
        li.draggable = true;
        li.dataset.dragItemId = item.id;
        li.dataset.dragIndex = String(index);
      }
      if (item.videoId && VIDEO_ID_RE.test(item.videoId)) {
        li.append(makeThumb(item.videoId, item.title));
      } else {
        li.classList.add('no-thumb');
      }
      const main = el('div', 'item-main');
      main.append(el('span', 'title', item.title || 'Untitled video'));
      const meta = el('span', 'meta');
      meta.append('Added by ', el('span', 'added', memberName(item.addedBy)));
      main.append(meta);
      li.append(main);
      const ctrls = el('div', 'queue-item-actions');
      if (item.videoId && VIDEO_ID_RE.test(item.videoId)) {
        const cp = el('button', 'q-btn', '⧉');
        cp.type = 'button';
        cp.dataset.qcopy = item.videoId;
        cp.title = 'Copy YouTube link';
        cp.setAttribute('aria-label', `Copy link for “${item.title}”`);
        ctrls.append(cp);
      }
      if (current) {
        const isPlaying = Boolean(S.state && S.state.playing);
        const badge = el('span', isPlaying ? 'badge eq-badge is-playing' : 'badge eq-badge');
        const bars = el('span', 'eq-bars');
        bars.setAttribute('aria-hidden', 'true');
        bars.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
        badge.append(bars, isPlaying ? 'Playing' : 'Paused');
        li.append(badge);
      } else if (canControl()) {
        if (index > 1) {
          const up = el('button', 'q-btn', '↑');
          up.type = 'button';
          up.dataset.qmove = item.id;
          up.dataset.dir = 'up';
          up.setAttribute('aria-label', `Move “${item.title}” up`);
          ctrls.append(up);
        }
        if (index < S.queue.length - 1) {
          const dn = el('button', 'q-btn', '↓');
          dn.type = 'button';
          dn.dataset.qmove = item.id;
          dn.dataset.dir = 'down';
          dn.setAttribute('aria-label', `Move “${item.title}” down`);
          ctrls.append(dn);
        }
        const rm = el('button', 'q-btn q-rm', '×');
        rm.type = 'button';
        rm.dataset.qrm = item.id;
        rm.setAttribute('aria-label', `Remove “${item.title}” from queue`);
        ctrls.append(rm);
      }
      if (ctrls.children.length > 0) li.append(ctrls);
      list.append(li);
    });
    $('queue-count').textContent = String(S.queue.length);
    $('queue-empty').hidden = S.queue.length > 0;
    renderUpNext();
    if (S.queue.length === 0) {
      const msg = $('add-status').textContent;
      if (msg.startsWith('Playing ') || msg.startsWith('Added ')) setStatus('add-status', '');
    }
  }

  function trackSessionHistory(item) {
    if (!item || !item.videoId) return;
    if (!S.sessionTracks.some((t) => t.videoId === item.videoId)) {
      S.sessionTracks.push({ videoId: item.videoId, title: item.title || 'Untitled video' });
      renderHistory();
    }
  }

  function renderNow() {
    const head = S.queue[0];
    const playing = Boolean(head && S.state && S.state.playing);
    $('now-label').textContent = head ? (playing ? 'Playing' : 'Paused') : 'Nothing queued';
    $('now-title').textContent = head ? (head.title || 'Untitled video') : 'Add a video to the queue to start.';
    $('now-by').textContent = head ? `Added by ${memberName(head.addedBy)}` : '';
    const thumb = $('now-thumb');
    if (thumb) {
      if (head && VIDEO_ID_RE.test(head.videoId)) {
        const src = `https://i.ytimg.com/vi/${encodeURIComponent(head.videoId)}/mqdefault.jpg`;
        if (thumb.getAttribute('src') !== src) thumb.src = src;
        thumb.hidden = false;
        thumb.classList.toggle('is-playing', playing);
      } else {
        thumb.hidden = true;
        thumb.removeAttribute('src');
        thumb.classList.remove('is-playing');
      }
    }
    if (head && S.roomId) {
      trackSessionHistory(head);
      const prefix = playing ? '▶ ' : '❚❚ ';
      document.title = `${prefix}${head.title || 'Listening'} · Stoic`;
    } else {
      document.title = 'Stoic · Listen together';
    }
    renderMobileMini();
    triggerNowSwapTransition(head);
    applyDynamicAccent(head && head.videoId);
    updateMediaSession(head, playing);
    loadLyricsForTrack(head);
    const cardBtn = $('share-card-btn');
    if (cardBtn) cardBtn.disabled = !head;
  }

  function renderMembers() {
    const list = $('members');
    list.replaceChildren();
    for (const m of S.members) {
      const li = el('li');
      li.append(el('span', '', m.name));
      if (m.isHost) li.append(el('span', 'badge', 'Host'));
      if (m.isYou) li.append(el('span', 'badge', 'You'));
      if (!m.online) li.append(el('span', 'badge', 'Offline'));
      if (S.isHost && !m.isHost && !m.isYou) {
        const actions = el('span', 'member-actions');
        const passBtn = el('button', 'btn btn-quiet btn-sm', 'Pass host');
        passBtn.type = 'button';
        passBtn.dataset.passHost = m.memberId;
        passBtn.dataset.passName = m.name;
        passBtn.setAttribute('aria-label', `Pass host to ${m.name}`);
        const button = el('button', 'btn btn-quiet btn-sm', 'Remove');
        button.type = 'button';
        button.dataset.kick = m.memberId;
        button.setAttribute('aria-label', `Remove ${m.name}`);
        actions.append(passBtn, button);
        li.append(actions);
      }
      list.append(li);
    }
    const avatarWrap = $('listener-avatars');
    if (avatarWrap) {
      avatarWrap.replaceChildren();
      const maxShown = 5;
      S.members.slice(0, maxShown).forEach((m) => {
        const ch = (String(m.name || '?').trim()[0] || '?').toUpperCase();
        const cls = ['avatar-pill'];
        if (m.isHost) cls.push('is-host');
        if (!m.online) cls.push('is-offline');
        const pill = el('span', cls.join(' '), ch);
        pill.title = m.isHost ? `${m.name} (Host)` : m.name;
        avatarWrap.append(pill);
      });
      if (S.members.length > maxShown) {
        const more = el('span', 'avatar-pill is-more', `+${S.members.length - maxShown}`);
        more.title = `${S.members.length - maxShown} more`;
        avatarWrap.append(more);
      }
    }
    $('people-count').textContent = String(S.members.length);
    const onlineCount = S.members.filter((m) => m.online).length;
    const tog = $('together-pill');
    const togTxt = $('together-text');
    if (tog && togTxt) {
      tog.hidden = onlineCount < 2;
      togTxt.textContent = `${onlineCount} listening together`;
    }
    $('people-note').textContent = S.isHost
      ? 'You are the host. You can remove people and change room settings.'
      : 'The host can remove people and change room settings.';
  }

  function renderControls() {
    const can = canControl();
    const hasQueue = S.queue.length > 0;
    const playing = Boolean(S.state && S.state.playing);
    const loaded = Boolean(S.state && S.state.videoId);
    const live = can && hasQueue;
    $('play-btn').disabled = !live || playing;
    $('pause-btn').disabled = !live || !playing;
    $('skip-btn').disabled = !live;
    $('resync-btn').disabled = !loaded;
    const voteBtn = $('vote-skip-btn');
    if (voteBtn) {
      const showVote = !can && hasQueue;
      voteBtn.hidden = !showVote;
      if (showVote) {
        $('vote-skip-label').textContent = `Vote skip (${S.skipVotes.count}/${S.skipVotes.needed})`;
      }
    }
    let note = '';
    if (!hasQueue) {
      note = 'Add a video to the queue to start listening.';
    } else if (!can) {
      note = 'Host-only playback is on. Vote to skip or press Resync anytime.';
    }
    $('control-note').textContent = note;
  }

  function renderChat() {
    const log = $('chat-log');
    log.replaceChildren();
    if (!S.chat.length) {
      log.append(el('p', 'chat-empty', 'No messages yet. Say hello.'));
      return;
    }
    for (const msg of S.chat) log.append(chatLine(msg));
    log.scrollTop = log.scrollHeight;
  }

  function appendChat(msg) {
    const log = $('chat-log');
    const empty = log.querySelector('.chat-empty');
    if (empty) empty.remove();
    log.append(chatLine(msg));
    while (log.children.length > CHAT_DOM_LIMIT) log.firstElementChild.remove();
    log.scrollTop = log.scrollHeight;
  }

  function chatLine(msg) {
    const mine = Boolean(S.myName && msg.name === S.myName);
    const row = el('div', mine ? 'msg is-mine' : 'msg');
    row.append(el('span', 'msg-name', msg.name || 'Guest'));
    const date = validTime(msg.at);
    if (date) {
      const time = el('time', '', formatClock(msg.at));
      time.dateTime = date.toISOString();
      row.append(time);
    }
    row.append(el('span', 'msg-text', msg.text || ''));
    return row;
  }

  function renderSearchAvailability() {
    $('search-btn').disabled = !S.searchEnabled;
    $('search-hint').textContent = S.searchEnabled
      ? ''
      : 'Search is off on this server. Paste a link or video ID instead.';
  }

  function syncSettingsInputs() {
    $('set-host-only').checked = S.hostOnlyControl;
    $('set-locked').checked = S.locked;
    const rn = $('set-room-name');
    if (rn && document.activeElement !== rn) rn.value = S.roomName || '';
  }


  // ---------- Power features ----------

  let crossfadeTimer = null;
  function fadeAndLoadVideo(videoId, startSeconds) {
    if (!S.playerReady || !S.player) return;
    clearInterval(crossfadeTimer);
    const loadNow = () => {
      try {
        S.player.loadVideoById({ videoId, startSeconds: startSeconds || 0 });
      } catch (e) { /* ignore */ }
    };
    if (typeof S.player.setVolume !== 'function' || typeof S.player.getVolume !== 'function') {
      loadNow();
      return;
    }
    let vol = 100;
    try { vol = Math.max(0, Math.min(100, S.player.getVolume() || 100)); } catch (e) { vol = 100; }
    const target = Math.max(20, vol);
    let step = 0;
    crossfadeTimer = setInterval(() => {
      step += 1;
      const cur = Math.round(target * Math.max(0, 1 - step / 4));
      try { S.player.setVolume(cur); } catch (e) { /* ignore */ }
      if (step >= 4) {
        clearInterval(crossfadeTimer);
        loadNow();
        let up = 0;
        crossfadeTimer = setInterval(() => {
          up += 1;
          const nextVol = Math.round(target * Math.min(1, up / 6));
          try { S.player.setVolume(nextVol); } catch (e) { /* ignore */ }
          if (up >= 6) clearInterval(crossfadeTimer);
        }, 45);
      }
    }, 35);
  }

  function renderUpNext() {
    const strip = $('up-next');
    if (!strip) return;
    const next = S.queue[1];
    if (!next) {
      strip.hidden = true;
      return;
    }
    const thumb = $('up-next-thumb');
    if (thumb && next.videoId && VIDEO_ID_RE.test(next.videoId)) {
      const nextSrc = `https://i.ytimg.com/vi/${next.videoId}/mqdefault.jpg`;
      thumb.src = nextSrc;
      thumb.hidden = false;
      // Preload full HQ thumbnail so track transition & ambient backdrop are instant
      const pre = new Image();
      pre.src = `https://i.ytimg.com/vi/${next.videoId}/hqdefault.jpg`;
    } else if (thumb) {
      thumb.hidden = true;
    }
    $('up-next-title').textContent = next.title || 'Untitled video';
    $('up-next-skip').disabled = !canControl();
    strip.hidden = false;
  }

  function renderMobileMini() {
    const mini = $('mobile-mini');
    if (!mini) return;
    const head = S.queue[0];
    if (!S.roomId || !head) {
      mini.hidden = true;
      return;
    }
    const thumb = $('mini-thumb');
    if (thumb && head.videoId && VIDEO_ID_RE.test(head.videoId)) {
      thumb.src = `https://i.ytimg.com/vi/${head.videoId}/mqdefault.jpg`;
      thumb.hidden = false;
    }
    $('mini-title').textContent = head.title || 'Untitled video';
    const playing = Boolean(S.state && S.state.playing);
    $('mini-play').textContent = playing ? 'Pause' : 'Play';
    $('mini-play').disabled = !canControl();
    $('mini-skip').disabled = !canControl();
    mini.hidden = false;
  }

  function renderHistory() {
    const list = $('history-list');
    const count = $('history-count');
    const empty = $('history-empty');
    if (!list) return;
    list.replaceChildren();
    const items = S.sessionTracks.slice().reverse();
    items.forEach((t) => {
      const li = el('li', 'history-item');
      li.append(el('span', 'history-item-text', t.title || 'Untitled video'));
      const replay = el('button', 'btn btn-quiet btn-sm', 'Queue');
      replay.type = 'button';
      replay.dataset.historyId = t.videoId;
      replay.dataset.historyTitle = t.title || '';
      replay.setAttribute('aria-label', `Re-queue “${t.title}”`);
      li.append(replay);
      list.append(li);
    });
    if (count) count.textContent = String(items.length);
    if (empty) empty.hidden = items.length > 0;
  }

  function onActivityEvent(payload) {
    if (!payload || typeof payload.text !== 'string' || !payload.text.trim()) return;
    const log = $('chat-log');
    if (!log) return;
    const line = el('p', 'chat-activity', payload.text.trim());
    log.append(line);
    log.scrollTop = log.scrollHeight;
  }

  function updateTabIndicator() {
    const tabsEl = document.querySelector('.tabs');
    if (!tabsEl) return;
    const indicator = tabsEl.querySelector('.tabs-indicator');
    const active = tabsEl.querySelector('.tab[aria-selected="true"]');
    if (!indicator || !active) return;
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.transform = `translateX(${active.offsetLeft}px)`;
  }

  // Minimal self-contained SVG QR encoder (Byte mode, Versions 1-6, ECC-L)
  // Generates crisp monochrome SVG with zero external requests (strict CSP safe).
  const QR_GF_EXP = new Uint8Array(512);
  const QR_GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      QR_GF_EXP[i] = x;
      QR_GF_LOG[x] = i;
      x <<= 1;
      if (x & 256) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
  })();
  function qrGfMul(a, b) {
    return a && b ? QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]] : 0;
  }
  function qrRsEc(data, ecCount) {
    let gen = [1];
    for (let i = 0; i < ecCount; i += 1) {
      const next = new Array(gen.length + 1).fill(0);
      for (let j = 0; j < gen.length; j += 1) {
        next[j] ^= gen[j];
        next[j + 1] ^= qrGfMul(gen[j], QR_GF_EXP[i]);
      }
      gen = next;
    }
    const rem = new Uint8Array(data.length + ecCount);
    rem.set(data);
    for (let i = 0; i < data.length; i += 1) {
      const f = rem[i];
      if (!f) continue;
      for (let j = 1; j < gen.length; j += 1) rem[i + j] ^= qrGfMul(gen[j], f);
    }
    return rem.slice(data.length);
  }
  // Single-block ECC-L specs: [version, dataCapBytes, ecBytes, alignCenters]
  const QR_VERSIONS = [
    [1, 19, 7, []],
    [2, 34, 10, [6, 18]],
    [3, 55, 15, [6, 22]],
    [4, 80, 20, [6, 26]],
    [5, 108, 26, [6, 30]],
    [6, 136, 18 * 2, [6, 34]],
  ];
  function buildQrSvg(text) {
    const bytes = new TextEncoder().encode(text);
    let spec = null;
    for (const v of QR_VERSIONS) {
      if (v[0] <= 5 && bytes.length + 2 <= v[1]) { spec = v; break; }
    }
    if (!spec) return null;
    const [ver, dataCap, ecLen, align] = spec;
    const size = 17 + 4 * ver;
    const bits = [];
    const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1); };
    pushBits(4, 4); // byte mode
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);
    const maxBits = dataCap * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i += 1) bits.push(0);
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
      data.push(byte);
    }
    const pads = [0xec, 0x11];
    let pi = 0;
    while (data.length < dataCap) { data.push(pads[pi % 2]); pi += 1; }
    const ec = qrRsEc(data, ecLen);
    const all = data.concat(Array.from(ec));
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const used = Array.from({ length: size }, () => new Uint8Array(size));
    const setMod = (r, c, v) => {
      if (r >= 0 && r < size && c >= 0 && c < size) { grid[r][c] = v ? 1 : 0; used[r][c] = 1; }
    };
    const drawFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r += 1) {
        for (let c = -1; c <= 7; c += 1) {
          const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const dark = inBox && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
          setMod(r0 + r, c0 + c, dark);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);
    for (let i = 8; i < size - 8; i += 1) {
      setMod(6, i, i % 2 === 0);
      setMod(i, 6, i % 2 === 0);
    }
    setMod(size - 8, 8, 1);
    for (const ar of align) {
      for (const ac of align) {
        if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
        for (let r = -2; r <= 2; r += 1) {
          for (let c = -2; c <= 2; c += 1) {
            setMod(ar + r, ac + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
          }
        }
      }
    }
    // Reserve format info cells
    for (let i = 0; i < 9; i += 1) { used[8][i] = 1; used[i][8] = 1; }
    for (let i = 0; i < 8; i += 1) { used[8][size - 1 - i] = 1; used[size - 1 - i][8] = 1; }
    // Place data bits (zigzag)
    let bitIdx = 0;
    const totalBits = all.length * 8;
    let up = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col -= 1;
      for (let i = 0; i < size; i += 1) {
        const r = up ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc += 1) {
          const c = col - dc;
          if (used[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (all[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx += 1;
          }
          // Mask 0: (r + c) % 2 === 0
          grid[r][c] = bit ^ (((r + c) % 2 === 0) ? 1 : 0);
        }
      }
      up = !up;
    }
    // Format info for ECC-L (01) + Mask 0 (000) -> 0x77c4
    const fmt = 0x77c4;
    const fmtCoordsA = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
    const fmtCoordsB = [[size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],[8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]];
    for (let i = 0; i < 15; i += 1) {
      const b = (fmt >> (14 - i)) & 1;
      grid[fmtCoordsA[i][0]][fmtCoordsA[i][1]] = b;
      grid[fmtCoordsB[i][0]][fmtCoordsB[i][1]] = b;
    }
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    const pad = 2;
    svg.setAttribute('viewBox', `0 0 ${size + pad * 2} ${size + pad * 2}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Invite QR code');
    let d = '';
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (grid[r][c] === 1) d += `M${c + pad},${r + pad}h1v1h-1z`;
      }
    }
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#0b0d14');
    svg.append(path);
    return svg;
  }

  function renderInviteQr(link) {
    const wrap = $('invite-qr-wrap');
    const box = $('invite-qr');
    if (!wrap || !box) return;
    box.replaceChildren();
    if (!link) { wrap.hidden = true; return; }
    const svg = buildQrSvg(link);
    if (!svg) { wrap.hidden = true; return; }
    box.append(svg);
    wrap.hidden = false;
  }

  // Command palette (Cmd/Ctrl+K)
  let cmdActiveIndex = 0;
  function applyTheme(name) {
    const valid = ['ice', 'amber', 'violet', 'emerald'].includes(name) ? name : 'ice';
    if (valid === 'ice') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = valid;
    for (const sw of document.querySelectorAll('.swatch')) {
      sw.classList.toggle('is-active', sw.dataset.theme === valid);
    }
    try { localStorage.setItem('stoic-theme', valid); } catch {}
  }

  if (!/Mac|iPhone|iPad/.test(navigator.userAgent)) {
    for (const key of document.querySelectorAll('.shortcuts-hint kbd')) {
      if (key.textContent === '⌘K') key.textContent = 'Ctrl K';
    }
  }

  function getCommands(query) {
    const q = String(query || '').trim();
    const ql = q.toLowerCase();
    const base = [
      { label: 'Play / Pause', meta: 'Space', run: () => { if (S.state && S.state.playing) onPause(); else onPlay(); } },
      { label: 'Skip track', meta: 'N', run: () => onSkip() },
      { label: 'Copy invite link', meta: 'Room', run: () => { if ($('invite-btn') && !$('invite-btn').hidden) $('invite-btn').click(); } },
      { label: 'Toggle autoplay radio', meta: S.autoplayEnabled ? 'On' : 'Off', run: () => { S.autoplayEnabled = !S.autoplayEnabled; try { localStorage.setItem('stoic-autoplay', S.autoplayEnabled ? '1' : '0'); } catch (e) { /* ignore */ } if ($('autoplay-toggle')) $('autoplay-toggle').checked = S.autoplayEnabled; showToast(S.autoplayEnabled ? 'Autoplay on' : 'Autoplay off'); } },
      { label: 'Export playlist (.txt)', meta: 'Download', run: () => { const btn = $('export-btn'); if (btn) btn.click(); } },
      { label: 'Open Queue tab', meta: 'View', run: () => selectTab('queue', false) },
      { label: 'Open Chat tab', meta: 'View', run: () => selectTab('chat', false) },
      { label: 'Open People tab', meta: 'View', run: () => selectTab('people', false) },
      { label: 'Open History tab', meta: 'View', run: () => selectTab('history', false) },
      { label: 'Sleep timer: 15m', meta: 'Sleep', run: () => setSleepTimer('15') },
      { label: 'Sleep timer: 30m', meta: 'Sleep', run: () => setSleepTimer('30') },
      { label: 'Sleep timer: End of song', meta: 'Sleep', run: () => setSleepTimer('track') },
      { label: 'Sleep timer: Off', meta: 'Sleep', run: () => setSleepTimer('off') },
      { label: 'Theme: Ice', meta: 'Accent', run: () => { if (typeof applyTheme === 'function') applyTheme('ice'); } },
      { label: 'Theme: Amber', meta: 'Accent', run: () => { if (typeof applyTheme === 'function') applyTheme('amber'); } },
      { label: 'Theme: Violet', meta: 'Accent', run: () => { if (typeof applyTheme === 'function') applyTheme('violet'); } },
      { label: 'Theme: Emerald', meta: 'Accent', run: () => { if (typeof applyTheme === 'function') applyTheme('emerald'); } },
    ];
    const filtered = ql ? base.filter((c) => c.label.toLowerCase().includes(ql) || c.meta.toLowerCase().includes(ql)) : base;
    if (q.length >= 2 && S.searchEnabled) {
      filtered.unshift({
        label: `Search YouTube for “${q}”`,
        meta: 'Search',
        run: () => {
          selectTab('queue', false);
          $('add-input').value = q;
          runSearch(q, false);
        },
      });
    }
    return filtered;
  }

  function renderCmdList() {
    const list = $('cmd-list');
    const input = $('cmd-input');
    if (!list || !input) return;
    const items = getCommands(input.value);
    if (cmdActiveIndex >= items.length) cmdActiveIndex = 0;
    list.replaceChildren();
    items.forEach((cmd, idx) => {
      const li = el('li');
      const btn = el('button', idx === cmdActiveIndex ? 'cmd-item is-active' : 'cmd-item');
      btn.type = 'button';
      btn.append(el('span', '', cmd.label), el('span', 'cmd-meta', cmd.meta));
      btn.addEventListener('click', () => {
        $('cmd-dialog').close();
        cmd.run();
      });
      li.append(btn);
      list.append(li);
    });
  }

  function openCmdPalette() {
    const dlg = $('cmd-dialog');
    const input = $('cmd-input');
    if (!dlg || !input) return;
    input.value = '';
    cmdActiveIndex = 0;
    renderCmdList();
    if (!dlg.open) dlg.showModal();
    input.focus();
  }


  // ---------- Premium Suite Helpers ----------

  function applyVolume(vol, muted) {
    S.volume = Math.max(0, Math.min(100, Number(vol) || 0));
    S.muted = Boolean(muted);
    try { localStorage.setItem('stoic-volume', JSON.stringify({ vol: S.volume, muted: S.muted })); } catch (e) { /* ignore */ }
    const slider = $('vol-slider');
    const muteBtn = $('mute-btn');
    if (slider) slider.value = String(S.muted ? 0 : S.volume);
    if (muteBtn) muteBtn.textContent = S.muted || S.volume === 0 ? 'Muted' : 'Vol';
    if (S.playerReady && S.player) {
      try {
        if (S.muted || S.volume === 0) {
          if (typeof S.player.mute === 'function') S.player.mute();
        } else {
          if (typeof S.player.unMute === 'function') S.player.unMute();
          if (typeof S.player.setVolume === 'function') S.player.setVolume(S.volume);
        }
      } catch (e) { /* ignore */ }
    }
  }

  function applyVibe(vibe) {
    const allowed = ['default', 'late', 'focus', 'pregame'];
    const v = allowed.includes(vibe) ? vibe : 'default';
    S.vibe = v;
    if (v === 'default') document.body.removeAttribute('data-vibe');
    else document.body.setAttribute('data-vibe', v);
    try { localStorage.setItem('stoic-vibe', v); } catch (e) { /* ignore */ }
    document.querySelectorAll('.vibe-pill').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.vibe === v);
    });
  }

  function cycleLoopMode() {
    const order = ['off', 'track', 'queue'];
    const labels = { off: 'Loop: Off', track: 'Loop: Song', queue: 'Loop: Queue' };
    S.loopMode = order[(order.indexOf(S.loopMode) + 1) % order.length];
    const btn = $('loop-btn');
    const lbl = $('loop-label');
    if (btn) {
      btn.dataset.loop = S.loopMode;
      btn.title = labels[S.loopMode];
      btn.setAttribute('aria-label', labels[S.loopMode]);
    }
    if (lbl) lbl.textContent = labels[S.loopMode];
    try { localStorage.setItem('stoic-loop', S.loopMode); } catch (e) { /* ignore */ }
    showToast(labels[S.loopMode]);
  }

  function parseLrc(lrcText) {
    const lines = [];
    const re = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)/;
    for (const raw of String(lrcText || '').split(/\r?\n/)) {
      const m = re.exec(raw);
      if (!m) continue;
      const min = Number(m[1]) || 0;
      const sec = Number(m[2]) || 0;
      const ms = m[3] ? Number(m[3].padEnd(3, '0')) : 0;
      const text = (m[4] || '').trim();
      if (!text) continue;
      lines.push({ time: min * 60 + sec + ms / 1000, text });
    }
    return lines.sort((a, b) => a.time - b.time);
  }

  async function loadLyricsForTrack(head, force = false) {
    const body = $('lyrics-body');
    const status = $('lyrics-status');
    if (!body || !status) return;
    if (!head || !head.videoId) {
      S.lyricsLines = [];
      S.lyricsForVideo = null;
      body.replaceChildren();
      status.textContent = 'Play a track to load synced lyrics.';
      return;
    }
    if (!force && S.lyricsForVideo === head.videoId) return;
    S.lyricsForVideo = head.videoId;
    S.lyricsLines = [];
    S.lyricsActiveIdx = -1;
    body.replaceChildren();
    const artistHint = getArtistHint(head);
    const rawClean = String(head.title || '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(TITLE_NOISE_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const parts = rawClean.split(/\s*[|\-–—]\s*/).map((s) => s.trim()).filter((s) => s.length >= 2);
    let artist = artistHint;
    let track = parts[0] || rawClean;
    if (parts.length >= 2) {
      const p0Low = parts[0].toLowerCase();
      const p1Low = parts[1].toLowerCase();
      const hintLow = artistHint.toLowerCase();
      // Only swap to right side when left side IS basically just the artist name (e.g. "Taylor Swift - Paper Rings")
      if (hintLow && (p0Low === hintLow || hintLow.includes(p0Low))) {
        artist = parts[0];
        track = parts[1];
      } else if (hintLow && (p1Low === hintLow || hintLow.includes(p1Low))) {
        artist = parts[1];
        track = parts[0];
      } else if (String(head.title || '').includes(' - ') && !(hintLow && p0Low.includes(hintLow))) {
        // Default YouTube format "Artist - Title"
        artist = parts[0];
        track = parts[1];
      }
    }
    // Also strip trailing artist name when title format is "Ashke Karan Aujla"
    if (artist && track.toLowerCase().includes(artist.toLowerCase()) && track.length > artist.length + 2) {
      const esc = artist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stripped = track.replace(new RegExp(esc, 'gi'), ' ').replace(/\s+/g, ' ').trim();
      if (stripped.length >= 2) track = stripped;
    }
    if (track.length < 2) {
      status.textContent = 'No lyrics found for this track.';
      return;
    }
    status.textContent = 'Finding synced lyrics…';
    const cacheKey = `${head.videoId}`;
    const renderLyricsData = (data) => {
      if (!data || !data.found) {
        status.textContent = 'No lyrics found for this track.';
        return;
      }
      if (data.syncedLyrics) {
        S.lyricsLines = parseLrc(data.syncedLyrics);
        status.textContent = data.artistName ? `${data.trackName} · ${data.artistName}` : 'Synced lyrics';
        S.lyricsLines.forEach((line, idx) => {
          const p = el('p', 'lyric-line', line.text);
          p.dataset.lyricIdx = String(idx);
          p.dataset.lyricTime = String(line.time);
          p.title = `Jump to ${formatTime(line.time)}`;
          body.append(p);
        });
      } else if (data.plainLyrics) {
        status.textContent = data.artistName ? `${data.trackName} · ${data.artistName}` : 'Lyrics';
        String(data.plainLyrics).split(/\r?\n/).forEach((txt) => {
          if (txt.trim()) body.append(el('p', 'lyric-line', txt.trim()));
        });
      }
    };
    if (!force && S.lyricsCache.has(cacheKey)) {
      renderLyricsData(S.lyricsCache.get(cacheKey));
      return;
    }
    try {
      const url = `/api/lyrics?q=${encodeURIComponent(track)}${artist ? `&artist=${encodeURIComponent(artist)}` : ''}`;
      const data = await api(url);
      if (S.lyricsForVideo !== head.videoId) return;
      if (S.lyricsCache.size >= 30) S.lyricsCache.delete(S.lyricsCache.keys().next().value);
      S.lyricsCache.set(cacheKey, data);
      renderLyricsData(data);
      return;
    } catch (err) {
      status.textContent = err && err.code === 'not_found'
        ? 'Lyrics endpoint missing — restart your server.'
        : 'Lyrics unavailable right now.';
    }
  }

  function syncActiveLyric(currentSec) {
    if (!S.lyricsLines.length) return;
    let idx = -1;
    for (let i = 0; i < S.lyricsLines.length; i += 1) {
      if (S.lyricsLines[i].time <= currentSec + 0.25) idx = i;
      else break;
    }
    if (idx === S.lyricsActiveIdx) return;
    S.lyricsActiveIdx = idx;
    const body = $('lyrics-body');
    if (!body) return;
    body.querySelectorAll('.lyric-line.is-active').forEach((n) => n.classList.remove('is-active'));
    if (idx >= 0) {
      const activeEl = body.querySelector(`[data-lyric-idx="${idx}"]`);
      if (activeEl) {
        activeEl.classList.add('is-active');
        activeEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }

  function updateMediaSession(head, playing) {
    if (!('mediaSession' in navigator)) return;
    if (!head || !head.videoId) return;
    try {
      const artist = getArtistHint(head) || 'Stoic';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: head.title || 'Stoic track',
        artist,
        album: S.roomName || 'Stoic',
        artwork: [
          { src: `https://i.ytimg.com/vi/${head.videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' },
        ],
      });
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => onPlay());
      navigator.mediaSession.setActionHandler('pause', () => onPause());
      navigator.mediaSession.setActionHandler('nexttrack', () => onSkip());
    } catch (e) { /* ignore */ }
  }

  function triggerNowSwapTransition(head) {
    const vid = head && head.videoId ? head.videoId : null;
    if (vid === S.lastNowVideoId) return;
    S.lastNowVideoId = vid;
    const pins = $('reaction-pins');
    if (pins) pins.replaceChildren();
    const targets = [$('now-thumb'), $('now-title'), $('now-by')].filter(Boolean);
    targets.forEach((n) => n.classList.add('is-swapping'));
    setTimeout(() => targets.forEach((n) => n.classList.remove('is-swapping')), 220);
  }

  function exportNowPlayingCard() {
    const head = S.queue[0];
    if (!head || !head.videoId) return;
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const finishDraw = (img) => {
      ctx.fillStyle = '#0b0d14';
      ctx.fillRect(0, 0, 1080, 1080);
      if (img) {
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.filter = 'blur(42px)';
        ctx.drawImage(img, -80, -80, 1240, 1240);
        ctx.restore();
        ctx.fillStyle = 'rgba(11,13,20,0.45)';
        ctx.fillRect(0, 0, 1080, 1080);
        // Crisp centered cover art
        const x = 140, y = 140, w = 800, h = 450;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 24);
        ctx.clip();
        ctx.drawImage(img, x, y, w, h);
        ctx.restore();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = '600 28px system-ui, -apple-system, sans-serif';
      ctx.fillText('NOW PLAYING ON STOIC', 140, 685);
      ctx.fillStyle = '#f2f5fa';
      ctx.font = '700 52px system-ui, -apple-system, sans-serif';
      const title = String(head.title || 'Untitled').slice(0, 44);
      ctx.fillText(title, 140, 760, 800);
      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.font = '400 32px system-ui, -apple-system, sans-serif';
      const sub = `${getArtistHint(head) || 'YouTube'} · ${S.roomName || 'Listening room'}`;
      ctx.fillText(sub, 140, 820, 800);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.font = '500 24px system-ui, -apple-system, sans-serif';
      ctx.fillText('Same track. Same second. Zero noise.', 140, 940);

      try {
        const a = document.createElement('a');
        a.download = 'stoic-now-playing.png';
        a.href = canvas.toDataURL('image/png');
        a.click();
        showToast('Saved story card');
      } catch {
        showToast('Could not export image (browser blocked canvas)');
      }
    };

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => finishDraw(img);
    img.onerror = () => finishDraw(null);
    img.src = `https://i.ytimg.com/vi/${head.videoId}/hqdefault.jpg`;
  }


  // ---------- Dynamic Artwork Tint & Sleep Timer ----------

  function applyDynamicAccent(videoId) {
    if (!videoId || !VIDEO_ID_RE.test(videoId)) {
      document.documentElement.style.removeProperty('--dyn-accent');
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 16;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let r = 0, g = 0, b = 0, count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          if (lum < 35 || lum > 235) continue;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          count += 1;
        }
        if (!count) return;
        r = Math.round(r / count);
        g = Math.round(g / count);
        b = Math.round(b / count);
        // Lift gently so the hairline scrubber & tab bar always stay crisp on obsidian
        r = Math.min(240, Math.round(r * 0.7 + 72));
        g = Math.min(240, Math.round(g * 0.7 + 72));
        b = Math.min(240, Math.round(b * 0.7 + 72));
        document.documentElement.style.setProperty('--dyn-accent', `rgb(${r}, ${g}, ${b})`);
      } catch {
        document.documentElement.style.removeProperty('--dyn-accent');
      }
    };
    img.onerror = () => document.documentElement.style.removeProperty('--dyn-accent');
    img.src = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
  }

  function clearSleepTimer() {
    clearInterval(S.sleepTimerId);
    S.sleepTimerId = null;
    S.sleepMode = 'off';
    S.sleepEndsAt = 0;
    const st = $('sleep-status');
    if (st) st.textContent = '';
    document.querySelectorAll('.sleep-pill').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.sleep === 'off');
    });
  }

  function triggerSleepPause() {
    clearSleepTimer();
    showToast('Sleep timer ended — paused');
    if (S.playerReady && S.player && typeof S.player.setVolume === 'function') {
      let step = 0;
      const startVol = S.muted ? 0 : S.volume;
      const f = setInterval(() => {
        step += 1;
        try { S.player.setVolume(Math.max(0, Math.round(startVol * (1 - step / 8)))); } catch (e) { /* ignore */ }
        if (step >= 8) {
          clearInterval(f);
          onPause();
          applyVolume(S.volume, S.muted);
        }
      }, 150);
    } else {
      onPause();
    }
  }

  function setSleepTimer(mode) {
    clearSleepTimer();
    S.sleepMode = mode || 'off';
    document.querySelectorAll('.sleep-pill').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.sleep === S.sleepMode);
    });
    const st = $('sleep-status');
    if (S.sleepMode === 'off') {
      showToast('Sleep timer off');
      return;
    }
    if (S.sleepMode === 'track') {
      if (st) st.textContent = '· Stops after this song';
      showToast('Sleeping at end of song');
      return;
    }
    const mins = Number(S.sleepMode);
    if (!Number.isFinite(mins) || mins <= 0) return;
    S.sleepEndsAt = Date.now() + mins * 60000;
    const tick = () => {
      const leftMs = S.sleepEndsAt - Date.now();
      if (leftMs <= 0) {
        triggerSleepPause();
        return;
      }
      const leftMin = Math.ceil(leftMs / 60000);
      if (st) st.textContent = `· ${leftMin}m left`;
    };
    tick();
    S.sleepTimerId = setInterval(tick, 15000);
    showToast(`Sleep timer: ${mins}m`);
  }

  function renderInvite() {
    const link = S.inviteToken
      ? `${window.location.origin}/?join=${encodeURIComponent(S.inviteToken)}`
      : '';
    $('invite-link').value = link;
    $('copy-btn').disabled = !link;
    const expires = validTime(S.inviteExpiresAt);
    $('invite-expiry').textContent = link && expires
      ? `This link expires ${expires.toLocaleString()}.`
      : '';
    renderInviteQr(link);
    if (!S.inviteToken) setStatus('invite-status', NO_TOKEN_NOTICE);
  }

  // ---------- Player ----------

  function onYouTubeReady() {
    S.apiReady = true;
    ensurePlayer();
  }

  function ensurePlayer() {
    if (S.player || !S.apiReady || !S.roomId) return;
    if (!window.YT || !window.YT.Player) return;
    S.player = new window.YT.Player('player', {
      width: '100%',
      height: '100%',
      playerVars: {
        origin: window.location.origin,
        playsinline: 1,
        rel: 0,
      },
      events: {
        onReady: onPlayerReady,
        onStateChange: onPlayerStateChange,
        onError: onPlayerError,
      },
    });
  }

  function playerState() {
    if (!S.player || !S.playerReady || typeof S.player.getPlayerState !== 'function') return -1;
    return S.player.getPlayerState();
  }

  function playerTime() {
    if (!S.player || !S.playerReady || typeof S.player.getCurrentTime !== 'function') return 0;
    const t = S.player.getCurrentTime();
    return Number.isFinite(t) ? t : 0;
  }

  // Where the room is right now, in seconds. Adds elapsed time only while playing.
  function expectedPosition() {
    const st = S.state;
    if (!st) return 0;
    if (!st.playing) return st.position;
    const elapsed = (Date.now() + S.serverOffset - st.updatedAt) / 1000;
    return Math.max(0, st.position + (Number.isFinite(elapsed) ? elapsed : 0));
  }

  function onPlayerReady() {
    S.playerReady = true;
    syncPlayer(S.listening);
  }

  function onPlayerStateChange(event) {
    const state = event.data;
    if (state === PLAYER_STATE.PLAYING) hideGate();
    if (state === PLAYER_STATE.ENDED) maybeReportEnded();
    updateSync();
    if (state !== PLAYER_STATE.PLAYING) scheduleGateCheck();
  }

  function onPlayerError(event) {
    const code = event && event.data !== undefined ? event.data : -1;
    S.playerError = code;
    const msgEl = $('player-msg');
    msgEl.textContent = playerErrorText(code);
    if ((code === 100 || code === 101 || code === 150 || code === 153) && S.currentVideoId) {
      const actions = document.createElement('span');
      actions.className = 'player-error-actions';
      if (VIDEO_ID_RE.test(S.currentVideoId)) {
        const openLink = document.createElement('a');
        openLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(S.currentVideoId)}`;
        openLink.target = '_blank';
        openLink.rel = 'noopener noreferrer';
        openLink.textContent = 'Open on YouTube';
        actions.appendChild(openLink);
      }
      if (canControl()) {
        const skipBtn = document.createElement('button');
        skipBtn.type = 'button';
        skipBtn.className = 'btn btn-secondary btn-sm';
        skipBtn.textContent = 'Skip blocked video';
        skipBtn.addEventListener('click', () => {
          const mainSkip = $('skip-btn');
          if (mainSkip && !mainSkip.disabled) mainSkip.click();
        });
        actions.appendChild(skipBtn);
      }
      if (actions.childNodes.length) msgEl.appendChild(actions);
    }
    updateSync();
  }

  function playerErrorText(code) {
    const base = PLAYER_ERRORS[code] || 'This video could not play.';
    const next = canControl() ? 'Skip it or add another video.' : 'Ask the host to skip it.';
    return `${base} ${next}`;
  }

  function resetPlayer() {
    if (S.player && S.playerReady && typeof S.player.stopVideo === 'function') {
      try {
        S.player.stopVideo();
      } catch (err) {
        /* player may already be gone */
      }
    }
    S.currentVideoId = null;
    S.playerError = null;
    S.endedFor = null;
    $('player-msg').textContent = '';
    updateEmptyState();
  }

  function updateAmbient(videoId) {
    const bg = $('ambient-bg');
    const img = $('ambient-img');
    if (!bg || !img) return;
    if (!S.roomId || !videoId || !VIDEO_ID_RE.test(videoId)) {
      bg.classList.remove('is-active');
      img.removeAttribute('src');
      return;
    }
    const targetSrc = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
    if (img.getAttribute('src') !== targetSrc) {
      img.src = targetSrc;
    }
    bg.classList.add('is-active');
  }

  function updateEmptyState() {
    $('player-empty').hidden = Boolean(S.currentVideoId);
    updateAmbient(S.currentVideoId);
  }

  // Loads or corrects the local player to match the room.
  // allowPlay is false until the user has pressed a button, so browsers do not block playback.
  function syncPlayer(allowPlay) {
    updateEmptyState();
    if (!S.playerReady) {
      updateSync();
      return;
    }
    const st = S.state;
    if (!st || !st.videoId) {
      if (S.currentVideoId) {
        S.player.stopVideo();
        S.currentVideoId = null;
      }
      hideGate();
      updateEmptyState();
      updateSync();
      return;
    }
    const freshStart = Date.now() < S.freshStartUntil;
    if (S.currentVideoId !== st.videoId) {
      S.currentVideoId = st.videoId;
      S.playerError = null;
      $('player-msg').textContent = '';
      const start = freshStart || st.position < 2 ? 0 : expectedPosition();
      if (st.playing && allowPlay) {
        S.player.loadVideoById({ videoId: st.videoId, startSeconds: start });
      } else {
        S.player.cueVideoById({ videoId: st.videoId, startSeconds: start });
      }
    } else {
      const want = freshStart ? 0 : expectedPosition();
      const ps = playerState();
      if (st.playing && allowPlay && ps !== PLAYER_STATE.PLAYING && ps !== PLAYER_STATE.BUFFERING) {
        S.player.playVideo();
      }
      if (!st.playing && ps === PLAYER_STATE.PLAYING && !freshStart) {
        S.player.pauseVideo();
      }
      if (!freshStart && Math.abs(playerTime() - want) > SEEK_OK) {
        S.player.seekTo(want, true);
      }
    }
    updateEmptyState();
    updateSync();
    scheduleGateCheck();
  }

  function hideGate() {
    $('gate').hidden = true;
  }

  // If the room is playing but this player is not, show the Start button.
  function scheduleGateCheck() {
    clearTimeout(S.gateTimer);
    S.gateTimer = setTimeout(() => {
      const ps = playerState();
      const show = Boolean(
        S.state && S.state.playing && S.currentVideoId && !S.playerError &&
        ps !== PLAYER_STATE.PLAYING && ps !== PLAYER_STATE.BUFFERING
      );
      $('gate').hidden = !show;
    }, GATE_DELAY_MS);
  }

  const RADIO_JUNK_RE = /\b(reaction|review|interview|podcast|tutorial|karaoke|ringtone|whatsapp\s*status|teaser|trailer|making\s*of|behind\s*the\s*scenes|instrumental|slowed|reverb|8d\s*audio|lofi|shorts|#shorts|status\s*video|lyrics?|jukebox|nonstop|non-stop|mashup|megamix|playlist|top\s*\d+|best\s*of|all\s*songs|back\s*to\s*back|1\s*hour|full\s*album|episode|cover|unplugged)\b/i;
  const TITLE_NOISE_RE = /\b(official|music|video|audio|lyric|lyrics|hd|4k|full|song|mv|ft|feat|prod|by|new|latest|punjabi|hindi|english|track|visualizer|vevo)\b/gi;
  const CHANNEL_SUFFIX_RE = /\s*(-\s*topic|vevo|official|music|records|entertainment|tv|studio|studios|channel|productions?|worldwide)\s*$/gi;

  function rememberVideo(videoId) {
    if (!videoId) return;
    if (!S.recentIds.includes(videoId)) S.recentIds.push(videoId);
    if (S.recentIds.length > 40) S.recentIds.shift();
  }

  function rememberChannel(videoId, channel) {
    if (!videoId || typeof channel !== 'string') return;
    const clean = channel.trim();
    if (clean) S.channelById.set(videoId, clean);
  }

  function cleanArtistName(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    let prev;
    do {
      prev = s;
      s = s.replace(CHANNEL_SUFFIX_RE, '').trim();
    } while (s !== prev && s.length > 2);
    return s.slice(0, 48);
  }

  function titleTokens(title) {
    return String(title || '')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(TITLE_NOISE_RE, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);
  }

  function isSameSongVariant(candidateTitle, currentTitle) {
    const curLead = String(currentTitle || '')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .split(/[|\-–—:]/)[0]
      .replace(TITLE_NOISE_RE, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim();
    const curWords = curLead.split(/\s+/).filter((w) => w.length >= 3);
    if (!curWords.length) return false;
    const candLow = String(candidateTitle || '').toLowerCase();
    // If candidate contains the exact core song name (e.g. "ashke"), skip lyric/live/remix duplicates
    if (curLead.length >= 4 && candLow.includes(curLead)) return true;
    const candSet = new Set(titleTokens(candidateTitle));
    const overlap = curWords.filter((w) => candSet.has(w)).length;
    return overlap >= curWords.length && curWords.length >= 2;
  }

  function shuffleArray(arr) {
    const out = arr.slice();
    for (let k = out.length - 1; k > 0; k -= 1) {
      const r = Math.floor(Math.random() * (k + 1));
      const tmp = out[k];
      out[k] = out[r];
      out[r] = tmp;
    }
    return out;
  }

  function getArtistHint(head) {
    const cached = head && head.videoId ? S.channelById.get(head.videoId) : '';
    let playerAuthor = '';
    if (S.player && typeof S.player.getVideoData === 'function') {
      try {
        const vd = S.player.getVideoData();
        if (vd && vd.video_id === head.videoId && vd.author) playerAuthor = vd.author;
      } catch (e) { /* ignore */ }
    }
    const channelArtist = cleanArtistName(cached || playerAuthor);
    const segments = String((head && head.title) || '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .split(/[|\-–—]/)
      .map((part) => part.replace(TITLE_NOISE_RE, ' ').replace(/\s+/g, ' ').trim())
      .filter((part) => part.length >= 2);
    // Avoid generic label/channel names when a better segment exists in the title
    const isGenericLabel = /records|music|entertainment|label|series|studio|network|media/i.test(cached || playerAuthor);
    if (channelArtist && !isGenericLabel) return channelArtist;
    if (segments.length >= 2) return segments[1].slice(0, 48);
    if (channelArtist) return channelArtist;
    return (segments[0] || '').slice(0, 48);
  }

  function extractCollaborators(head) {
    const raw = String((head && head.title) || '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
    const parts = raw
      .split(/[|\-–—,]/)
      .map((s) => s.replace(TITLE_NOISE_RE, ' ').replace(/\s+/g, ' ').trim())
      .filter((s) => s.length >= 3 && s.length <= 36);
    const seen = new Set();
    const out = [];
    for (const part of parts) {
      const k = part.toLowerCase();
      if (seen.has(k)) continue;
      if (/\b(szn|vol|ep|album|track|part|chapter)\b/i.test(part)) continue;
      seen.add(k);
      out.push(part);
    }
    return out;
  }

  function buildRelatedQueries(head) {
    const artist = getArtistHint(head);
    const collabs = extractCollaborators(head);
    const queries = [];
    // Real music queries only — never "songs like" or "similar artists mix" (those return spam compilations)
    if (artist.length >= 2) {
      queries.push(artist);
      queries.push(`${artist} official`);
    }
    // Producer/featured artists from the title share the exact same scene/vibe (e.g. "Mxrci")
    for (const seg of collabs.slice(1, 3)) {
      if (seg.toLowerCase() !== artist.toLowerCase()) {
        queries.push(seg);
      }
    }
    return Array.from(new Set(queries.filter((q) => q.length >= 2)));
  }

  async function fetchSearchCached(query, musicOnly = false) {
    const key = `${musicOnly ? 'm:' : ''}${query.toLowerCase()}`;
    if (S.searchCache.has(key)) return S.searchCache.get(key);
    const url = `/api/search?q=${encodeURIComponent(query)}${musicOnly ? '&music=1' : ''}`;
    const res = await api(url);
    const list = Array.isArray(res) ? res : [];
    for (const r of list) {
      if (r && r.videoId && r.channel) rememberChannel(r.videoId, r.channel);
    }
    if (S.searchCache.size >= 50) S.searchCache.delete(S.searchCache.keys().next().value);
    S.searchCache.set(key, list);
    return list;
  }

  function filterRadioCandidates(list, currentTitle) {
    return list.filter((r) => {
      if (!r || !VIDEO_ID_RE.test(r.videoId)) return false;
      if (S.recentIds.includes(r.videoId)) return false;
      // Reject shorts/teasers (<90s) and jukeboxes/podcasts/albums (>8m) when duration is known
      const dur = Number(r.durationSec) || 0;
      if (dur > 0 && (dur < 90 || dur > 480)) return false;
      const t = String(r.title || '');
      if (RADIO_JUNK_RE.test(t)) return false;
      if (isSameSongVariant(t, currentTitle)) return false;
      return true;
    });
  }

  function pickWeightedByPopularity(candidates) {
    const sorted = candidates
      .slice()
      .sort((a, b) => (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0));
    const top = sorted.slice(0, Math.min(8, sorted.length));
    // Higher-view real songs get proportionally better odds so skips feel like YouTube Music radio
    const weights = top.map((_, idx) => Math.max(1, top.length - idx));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let k = 0; k < top.length; k += 1) {
      r -= weights[k];
      if (r <= 0) return top[k];
    }
    return top[0];
  }

  async function queueRelatedTrack(head) {
    if (!head || !canControl() || !S.searchEnabled || !S.autoplayEnabled || S.autoQueuedFor === head.id) return;
    S.autoQueuedFor = head.id;
    rememberVideo(head.videoId);
    const seed = getArtistHint(head).toLowerCase() || String(head.title || '').toLowerCase();
    setStatus('add-status', 'Picking a matching track…');
    try {
      let pick = null;
      if (S.radioSeed === seed && S.radioPool.length) {
        const remaining = filterRadioCandidates(S.radioPool, head.title);
        if (remaining.length) {
          pick = pickWeightedByPopularity(remaining);
          S.radioPool = remaining.filter((item) => item.videoId !== pick.videoId);
        }
      }
      if (!pick) {
        const queries = buildRelatedQueries(head);
        const collectedMap = new Map();
        // Pull music-only results from artist + collaborator queries to build a true scene radio pool
        for (const q of queries.slice(0, 2)) {
          const list = await fetchSearchCached(q, true);
          for (const item of filterRadioCandidates(list, head.title)) {
            if (!collectedMap.has(item.videoId)) collectedMap.set(item.videoId, item);
          }
          if (collectedMap.size >= 8) break;
        }
        const collected = Array.from(collectedMap.values());
        if (!collected.length) {
          setStatus('add-status', 'No matching tracks found. Search to play next.');
          return;
        }
        pick = pickWeightedByPopularity(collected);
        S.radioPool = collected.filter((item) => item.videoId !== pick.videoId);
        S.radioSeed = seed;
      }
      rememberVideo(pick.videoId);
      if (pick.channel) rememberChannel(pick.videoId, pick.channel);
      S.listening = true;
      S.freshStartUntil = Date.now() + 3000;
      if (S.playerReady) {
        S.currentVideoId = pick.videoId;
        S.playerError = null;
        $('player-msg').textContent = '';
        fadeAndLoadVideo(pick.videoId, 0);
        updateEmptyState();
      }
      await emit('queue:add', { input: pick.videoId });
      await sendControl('play', { position: 0 });
      setStatus('add-status', `Radio: “${pick.title || 'Next track'}”.`);
    } catch (err) {
      setStatus('add-status', '');
    }
  }

  function maybeReportEnded() {
    const head = S.queue[0];
    if (!head || !canControl() || S.endedFor === head.id) return;
    S.endedFor = head.id;
    if (S.sleepMode === 'track') {
      triggerSleepPause();
      return;
    }
    if (S.loopMode === 'track') {
      S.freshStartUntil = Date.now() + 2500;
      if (S.playerReady && S.player) {
        try { S.player.seekTo(0, true); S.player.playVideo(); } catch (e) { /* ignore */ }
      }
      sendControl('play', { position: 0 });
      setTimeout(() => { S.endedFor = null; }, 1200);
      return;
    }
    rememberVideo(head.videoId);
    const isLast = S.queue.length <= 1;
    sendControl('ended', { videoId: head.videoId, position: 0 });
    if (S.loopMode === 'queue' && head.videoId) {
      emit('queue:add', { input: head.videoId }).catch(() => {});
      return;
    }
    if (isLast) queueRelatedTrack(head);
  }

  async function sendControl(action, extra) {
    const payload = Object.assign({ action, position: expectedPosition() }, extra || {});
    try {
      await emit('control', payload);
    } catch (err) {
      $('player-msg').textContent = errorText(err);
    }
  }

  function onGate() {
    S.listening = true;
    hideGate();
    syncPlayer(true);
  }

  function onPlay(event) {
    if (event) event.preventDefault();
    S.listening = true;
    hideGate();
    if (canControl()) sendControl('play');
  }

  function onPause(event) {
    if (event) event.preventDefault();
    if (canControl()) sendControl('pause');
  }

  function onSkip(event) {
    if (event) event.preventDefault();
    if (!canControl()) return;
    const head = S.queue[0];
    const isLast = S.queue.length <= 1;
    sendControl('skip', { position: 0 });
    if (isLast && head) queueRelatedTrack(head);
  }

  function onResync() {
    S.listening = true;
    if (!S.state || !S.state.videoId) return;
    hideGate();
    syncPlayer(true);
    if (S.playerReady) showSyncNote('Matched to the room’s position.');
  }

  function showSyncNote(text) {
    S.syncNote = text;
    clearTimeout(S.syncNoteTimer);
    S.syncNoteTimer = setTimeout(() => {
      S.syncNote = '';
      updateSync();
    }, SYNC_NOTE_MS);
    updateSync();
  }

  function syncLabel() {
    if (S.syncNote) return S.syncNote;
    if (S.playerFailed) return 'The player couldn’t load. Reload the page to try again.';
    if (!S.state || !S.state.videoId) return 'Nothing to sync yet.';
    if (!S.playerReady) return 'Loading the player…';
    if (S.playerError !== null) return 'This video can’t play in your player.';
    const ps = playerState();
    if (ps === PLAYER_STATE.BUFFERING) return 'Buffering. Your player will catch up.';
    if (S.state.playing) {
      if (ps !== PLAYER_STATE.PLAYING) {
        return 'Waiting for your player to start. If it stays here, press Start.';
      }
      const diff = playerTime() - expectedPosition();
      if (Math.abs(diff) <= DRIFT_OK) return 'In sync with the room.';
      return diff > 0
        ? 'Ahead of the room. Press Resync to match it.'
        : 'Behind the room. Press Resync to match it.';
    }
    if (ps === PLAYER_STATE.PLAYING) {
      return 'Playing here, but the room is paused. Press Resync to match it.';
    }
    return 'Ready at the room’s position. Press Resync if it doesn’t match.';
  }

  function updateProgress() {
    const elapsedEl = $('time-elapsed');
    const totalEl = $('time-total');
    const fillEl = $('progress-fill');
    const trackEl = $('progress-track');
    if (!elapsedEl || !totalEl || !fillEl || !trackEl) return;
    if (!S.roomId || !S.currentVideoId || !S.playerReady) {
      elapsedEl.textContent = '0:00';
      totalEl.textContent = '0:00';
      fillEl.style.width = '0%';
      trackEl.setAttribute('aria-valuenow', '0');
      return;
    }
    const cur = playerTime();
    const dur = typeof S.player.getDuration === 'function' ? S.player.getDuration() : 0;
    const safeDur = Number.isFinite(dur) && dur > 0 ? dur : 0;
    const pct = safeDur > 0 ? Math.min(100, Math.max(0, (cur / safeDur) * 100)) : 0;
    const curSec = Math.floor(cur);
    if (curSec !== S.lastElapsedSec) {
      S.lastElapsedSec = curSec;
      elapsedEl.textContent = formatTime(cur);
    }
    const nextTotal = safeDur > 0 ? formatTime(safeDur) : '--:--';
    if (totalEl.textContent !== nextTotal) totalEl.textContent = nextTotal;
    fillEl.style.width = `${pct.toFixed(2)}%`;
    const knobEl = $('progress-knob');
    if (knobEl) knobEl.style.left = `${pct.toFixed(2)}%`;
    trackEl.setAttribute('aria-valuenow', String(Math.round(pct)));
    const frame = $('player-frame');
    if (frame) frame.classList.toggle('is-playing', Boolean(S.state && S.state.playing && S.currentVideoId));
    syncActiveLyric(cur);
  }

  function spawnReaction(emoji) {
    const burst = $('reaction-burst');
    if (!burst) return;
    const span = el('span', 'float-emoji', emoji);
    burst.append(span);
    setTimeout(() => span.remove(), 1400);
    // SoundCloud-style timestamp pin on the progress bar
    const pins = $('reaction-pins');
    if (pins && S.player && typeof S.player.getDuration === 'function') {
      try {
        const dur = Number(S.player.getDuration()) || 0;
        const cur = Number(S.player.getCurrentTime()) || 0;
        if (dur > 0) {
          const pct = Math.min(100, Math.max(0, (cur / dur) * 100));
          const dot = el('span', 'reaction-pin');
          dot.style.left = `${pct.toFixed(2)}%`;
          dot.title = `${emoji} at ${formatTime(cur)}`;
          pins.append(dot);
          while (pins.children.length > 24) pins.firstChild.remove();
        }
      } catch (e) { /* ignore */ }
    }
  }

  function updateSync() {
    $('sync').textContent = S.roomId ? syncLabel() : '';
    updateProgress();
  }

  // ---------- Queue and search ----------

  async function addToQueue(input, button) {
    setStatus('add-error', '');
    setStatus('add-status', '');
    if (!input) {
      setStatus('add-error', 'Paste a YouTube link or video ID first.');
      return;
    }
    setBusy(button, true);
    const wasEmpty = S.queue.length === 0;
    if (wasEmpty) {
      S.listening = true;
      S.freshStartUntil = Date.now() + 3000;
      hideGate();
    }
    try {
      const ack = await emit('queue:add', { input });
      $('add-input').value = '';
      if (wasEmpty && canControl()) {
        if (S.playerReady && ack.item && ack.item.videoId) {
          S.currentVideoId = ack.item.videoId;
          S.playerError = null;
          $('player-msg').textContent = '';
          S.player.loadVideoById({ videoId: ack.item.videoId, startSeconds: 0 });
        }
        await sendControl('play', { position: 0 });
        setStatus('add-status', `Playing “${ack.item.title}”.`);
      } else {
        setStatus('add-status', `Added “${ack.item.title}” to the queue.`);
      }
    } catch (err) {
      setStatus('add-error', errorText(err));
    } finally {
      setBusy(button, false);
    }
  }

  async function onAddSubmit(event) {
    event.preventDefault();
    const val = $('add-input').value.trim();
    if (!val) {
      setStatus('add-error', 'Paste a YouTube link or type a search query first.');
      return;
    }
    const looksLikeLinkOrId = SEARCH_LINK_RE.test(val) || VIDEO_ID_RE.test(val);
    if (looksLikeLinkOrId || !S.searchEnabled) {
      await addToQueue(val, $('add-btn'));
    } else {
      await onSearch(event);
    }
  }

  async function runSearch(q, isLive) {
    const button = $('search-btn');
    const key = q.toLowerCase();
    if (S.searchAbort) {
      try { S.searchAbort.abort(); } catch {}
      S.searchAbort = null;
    }
    if (S.searchCache.has(key)) {
      setStatus('add-error', '');
      renderResults(S.searchCache.get(key));
      return;
    }
    const seq = ++S.searchSeq;
    const ctrl = new AbortController();
    S.searchAbort = ctrl;
    if (!isLive) setBusy(button, true);
    const listEl = $('results-list');
    listEl.replaceChildren();
    for (let i = 0; i < 3; i++) {
      const sk = el('li', 'skeleton-row');
      const lines = el('div', 'skeleton-lines');
      lines.append(el('div', 'skeleton-line'), el('div', 'skeleton-line short'));
      sk.append(el('div', 'skeleton-box'), lines);
      listEl.append(sk);
    }
    $('results-state').textContent = 'Searching…';
    $('results').hidden = false;
    try {
      const results = await api(`/api/search?q=${encodeURIComponent(q)}`, 'GET', {
        signal: ctrl.signal,
        timeoutMs: 7000,
      });
      if (seq !== S.searchSeq) return;
      const list = Array.isArray(results) ? results : [];
      S.searchCache.set(key, list);
      if (S.searchCache.size > 50) {
        const firstKey = S.searchCache.keys().next().value;
        S.searchCache.delete(firstKey);
      }
      renderResults(list);
    } catch (err) {
      if (seq !== S.searchSeq || (err && err.code === 'aborted')) return;
      listEl.replaceChildren();
      const msg = (err && err.code === 'timeout')
        ? 'Search timed out. Press “Search YouTube” to retry.'
        : (err && err.code === 'rate_limited')
          ? 'Too many searches right now. Wait a few seconds and try again.'
          : errorText(err);
      $('results-state').textContent = msg;
      setStatus('add-error', msg);
    } finally {
      if (S.searchAbort === ctrl) S.searchAbort = null;
      if (!isLive) setBusy(button, false);
    }
  }

  async function onSearch(event) {
    if (event) event.preventDefault();
    clearTimeout(S.liveSearchTimer);
    const q = $('add-input').value.trim();
    setStatus('add-error', '');
    setStatus('add-status', '');
    if (q.length < 2) {
      setStatus('add-error', 'Type at least two characters to search.');
      return;
    }
    if (q.length > SEARCH_MAX) {
      setStatus('add-error', 'That search is too long.');
      return;
    }
    if (SEARCH_LINK_RE.test(q)) {
      setStatus('add-error', 'That looks like a link. Use “Add to queue” instead.');
      return;
    }
    await runSearch(q, false);
  }

  function onAddInput() {
    clearTimeout(S.liveSearchTimer);
    if (!S.searchEnabled) return;
    const q = $('add-input').value.trim();
    if (q.length < LIVE_SEARCH_MIN || q.length > SEARCH_MAX || SEARCH_LINK_RE.test(q) || VIDEO_ID_RE.test(q)) {
      if (!q) $('results').hidden = true;
      return;
    }
    setStatus('add-error', '');
    S.liveSearchTimer = setTimeout(() => {
      const current = $('add-input').value.trim();
      if (current === q) runSearch(current, true);
    }, LIVE_SEARCH_DEBOUNCE_MS);
  }

  function renderResults(results) {
    const list = $('results-list');
    list.replaceChildren();
    const items = results
      .filter((r) => r && typeof r.videoId === 'string' && VIDEO_ID_RE.test(r.videoId))
      .slice()
      .sort((a, b) => (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0));
    for (const r of items) {
      if (r && r.videoId && r.channel) rememberChannel(r.videoId, r.channel);
      const title = typeof r.title === 'string' && r.title ? r.title : 'Untitled video';
      const li = el('li', 'result');
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.dataset.videoId = r.videoId;
      li.dataset.title = title;
      li.dataset.action = 'play';
      li.setAttribute('aria-label', `Play “${title}” now`);
      li.append(makeThumb(r.videoId, title));
      const text = el('div', 'result-text');
      const views = formatViews(r.viewCount);
      const sub = [r.channel || '', views].filter(Boolean).join(' · ');
      text.append(el('span', 'title', title), el('span', 'channel', sub));
      const actions = el('div', 'result-actions');
      const nextBtn = el('button', 'btn btn-secondary btn-sm', 'Play next');
      nextBtn.type = 'button';
      nextBtn.dataset.videoId = r.videoId;
      nextBtn.dataset.title = title;
      nextBtn.dataset.action = 'next';
      nextBtn.setAttribute('aria-label', `Play “${title}” next`);
      const queueBtn = el('button', 'btn btn-secondary btn-sm', '+ Queue');
      queueBtn.type = 'button';
      queueBtn.dataset.videoId = r.videoId;
      queueBtn.dataset.title = title;
      queueBtn.dataset.action = 'queue';
      queueBtn.setAttribute('aria-label', `Add “${title}” to queue`);
      actions.append(nextBtn, queueBtn);
      li.append(text, actions);
      list.append(li);
    }
    $('results-state').textContent = items.length
      ? `${items.length} result${items.length === 1 ? '' : 's'}.`
      : 'No results. Try different words.';
    $('results').hidden = false;
  }

  async function onResultClick(event) {
    const button = event.target.closest('[data-video-id]');
    if (!button) return;
    event.preventDefault();
    setStatus('add-error', '');
    setStatus('add-status', '');
    const isRealBtn = button.tagName === 'BUTTON';
    if (isRealBtn) setBusy(button, true);
    else button.classList.add('is-loading');
    const videoId = button.dataset.videoId;
    const title = button.dataset.title;
    const mode = button.dataset.action || 'play';
    const wasEmpty = S.queue.length === 0;
    const queueLenBefore = S.queue.length;
    const playNow = canControl() && mode === 'play';
    const shouldPlayNow = canControl() && (wasEmpty || mode === 'play');
    if (shouldPlayNow) {
      S.listening = true;
      S.freshStartUntil = Date.now() + 3000;
      hideGate();
      if (S.playerReady) {
        S.currentVideoId = videoId;
        S.playerError = null;
        $('player-msg').textContent = '';
        S.player.loadVideoById({ videoId, startSeconds: 0 });
        updateEmptyState();
      }
    }
    try {
      await emit('queue:add', { input: videoId, playNext: mode === 'next', playNow });
      $('results').hidden = true;
      $('add-input').value = '';
      if (shouldPlayNow) {
        await sendControl('play', { position: 0 });
        setStatus('add-status', `Playing “${title}”.`);
      } else if (mode === 'next' && queueLenBefore > 0) {
        setStatus('add-status', `Up next: “${title}”.`);
      } else {
        setStatus('add-status', `Added “${title}” to the queue.`);
      }
    } catch (err) {
      setStatus('add-error', errorText(err));
    } finally {
      if (isRealBtn) setBusy(button, false);
      else button.classList.remove('is-loading');
    }
  }

  // ---------- Chat ----------

  async function onChat(event) {
    event.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    setStatus('chat-error', '');
    if (!text) {
      setStatus('chat-error', 'Type a message first.');
      return;
    }
    setBusy($('chat-btn'), true);
    try {
      await emit('chat', { text });
      input.value = '';
    } catch (err) {
      setStatus('chat-error', errorText(err));
    } finally {
      setBusy($('chat-btn'), false);
    }
  }

  // ---------- Tabs ----------

  function selectTab(key, focus) {
    for (const t of TABS) {
      const on = t.key === key;
      const tab = $(t.tab);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      tab.classList.toggle('is-active', on);
      $(t.panel).hidden = !on;
      if (on && focus) tab.focus();
    }
    updateTabIndicator();
    if (key === 'lyrics' && S.queue[0] && (S.lyricsForVideo !== S.queue[0].videoId || !$('lyrics-body').children.length)) {
      loadLyricsForTrack(S.queue[0], true);
    }
  }

  function wireTabs() {
    TABS.forEach((t, index) => {
      const tab = $(t.tab);
      tab.addEventListener('click', () => selectTab(t.key, false));
      tab.addEventListener('keydown', (event) => {
        let next = null;
        if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
        else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = TABS.length - 1;
        if (next === null) return;
        event.preventDefault();
        selectTab(TABS[next].key, true);
      });
    });
  }

  // ---------- Room actions ----------

  async function onCreate(event) {
    event.preventDefault();
    showLobbyError('');
    const name = getName();
    if (!name) {
      showLobbyError(MESSAGES.name_required);
      $('name').focus();
      return;
    }
    setBusy($('create-btn'), true);
    try {
      const rnEl = $('room-name-input');
      const roomName = rnEl ? rnEl.value.trim() : '';
      const ack = await emit('room:create', { name, roomName });
      enterRoom(ack, ack.invite, { focus: true });
      openInvite();
    } catch (err) {
      showLobbyError(errorText(err));
    } finally {
      setBusy($('create-btn'), false);
    }
  }

  async function onJoin(event) {
    event.preventDefault();
    showLobbyError('');
    const name = getName();
    if (!name) {
      showLobbyError(MESSAGES.name_required);
      $('name').focus();
      return;
    }
    const token = parseInvite($('invite').value);
    if (!token) {
      showLobbyError(MESSAGES.invite_invalid);
      return;
    }
    setBusy($('join-btn'), true);
    try {
      const snap = await emit('room:join', { inviteToken: token, name });
      enterRoom(snap, null, { focus: true });
    } catch (err) {
      showLobbyError(errorText(err));
    } finally {
      setBusy($('join-btn'), false);
    }
  }

  async function onResume() {
    const id = storedRoomId();
    if (!id) {
      renderResumeBox();
      return;
    }
    showLobbyError('');
    setBusy($('resume-btn'), true);
    try {
      const snap = await emit('room:resume', { roomId: id });
      enterRoom(snap, null, { focus: true });
    } catch (err) {
      if (RESUME_CLEARS.includes(err.code)) clearStoredRoom();
      showLobbyError(errorText(err));
      renderResumeBox();
    } finally {
      setBusy($('resume-btn'), false);
    }
  }

  async function onLeave() {
    if (S.isHost && !window.confirm(LEAVE_HOST_CONFIRM)) return;
    try {
      await emit('room:leave');
    } catch (err) {
      /* leave on this device even if the server did not answer */
    }
    leaveRoom('');
  }

  function openInvite() {
    if (!S.isHost) return;
    renderInvite();
    openDialog('invite-dialog');
  }

  async function onCopy(event) {
    event.preventDefault();
    const input = $('invite-link');
    if (!input.value) return;
    try {
      await navigator.clipboard.writeText(input.value);
      setStatus('invite-status', 'Link copied.');
      const copyBtn = $('copy-btn');
      const span = copyBtn ? copyBtn.querySelector('span') : null;
      if (copyBtn && span) {
        copyBtn.classList.add('is-copied');
        span.textContent = 'Copied ✓';
        clearTimeout(S.copyTimer);
        S.copyTimer = setTimeout(() => {
          copyBtn.classList.remove('is-copied');
          span.textContent = 'Copy link';
        }, 2000);
      }
    } catch (err) {
      input.focus();
      input.select();
      setStatus('invite-status', 'Copying did not work. The link is selected, so copy it manually.');
    }
  }

  async function onRotate(event) {
    event.preventDefault();
    const button = $('rotate-btn');
    setBusy(button, true);
    try {
      const ack = await emit('room:invite:rotate');
      S.inviteToken = ack.invite.token;
      S.inviteExpiresAt = ack.invite.expiresAt;
      renderInvite();
      setStatus('invite-status', 'New link created. The old link no longer works.');
    } catch (err) {
      setStatus('invite-status', errorText(err));
    } finally {
      setBusy(button, false);
    }
  }

  function openSettings() {
    if (!S.isHost) return;
    syncSettingsInputs();
    setStatus('settings-status', '');
    openDialog('settings-dialog');
  }

  async function onSetting(key, input) {
    input.disabled = true;
    setStatus('settings-status', 'Saving…');
    try {
      await emit('room:settings', { [key]: input.checked });
      setStatus('settings-status', 'Saved.');
    } catch (err) {
      input.checked = !input.checked;
      setStatus('settings-status', errorText(err));
    } finally {
      input.disabled = false;
    }
  }

  async function onKick(memberId) {
    const member = S.members.find((m) => m.memberId === memberId);
    if (!member || !window.confirm(KICK_CONFIRM)) return;
    try {
      const ack = await emit('room:kick', { memberId });
      S.inviteToken = ack.invite.token;
      S.inviteExpiresAt = ack.invite.expiresAt;
      renderInvite();
      setStatus('people-status', `${member.name} was removed. The old invite link no longer works.`);
    } catch (err) {
      setStatus('people-status', errorText(err));
    }
  }

  // ---------- Startup ----------

  function wireEvents() {
    for (const button of document.querySelectorAll('[data-start]')) {
      button.addEventListener('click', () => {
        showLobbyError('');
        openLobby(button.dataset.start);
      });
    }
    $('back-btn').addEventListener('click', () => {
      showLobbyError('');
      showView('landing');
    });
    $('resume-btn').addEventListener('click', onResume);
    $('forget-btn').addEventListener('click', () => {
      clearStoredRoom();
      renderResumeBox();
    });
    $('create-form').addEventListener('submit', onCreate);
    $('join-form').addEventListener('submit', onJoin);
    $('leave-btn').addEventListener('click', onLeave);
    $('invite-btn').addEventListener('click', openInvite);
    $('settings-btn').addEventListener('click', openSettings);
    $('copy-btn').addEventListener('click', onCopy);
    $('rotate-btn').addEventListener('click', onRotate);
    $('set-host-only').addEventListener('change', (event) => onSetting('hostOnlyControl', event.target));
    $('set-locked').addEventListener('change', (event) => onSetting('locked', event.target));
    $('gate-btn').addEventListener('click', onGate);
    $('play-btn').addEventListener('click', onPlay);
    $('pause-btn').addEventListener('click', onPause);
    $('skip-btn').addEventListener('click', onSkip);
    $('resync-btn').addEventListener('click', onResync);
    const ambientImg = $('ambient-img');
    if (ambientImg) {
      ambientImg.addEventListener('error', () => {
        const bg = $('ambient-bg');
        if (bg) bg.classList.remove('is-active');
      });
    }
    const voteSkipBtn = $('vote-skip-btn');
    if (voteSkipBtn) {
      voteSkipBtn.addEventListener('click', async () => {
        setBusy(voteSkipBtn, true);
        try {
          const ack = await emit('skip:vote');
          if (ack.skipped) {
            setStatus('add-status', 'Skip vote passed.');
          } else {
            setStatus('add-status', `Voted to skip (${ack.count}/${ack.needed}).`);
          }
        } catch (err) {
          setStatus('add-error', errorText(err));
        } finally {
          setBusy(voteSkipBtn, false);
        }
      });
    }
    wireTabs();
    $('add-form').addEventListener('submit', onAddSubmit);
    $('add-input').addEventListener('input', onAddInput);
    $('search-btn').addEventListener('click', onSearch);
    $('results-close').addEventListener('click', (event) => {
      event.preventDefault();
      $('results').hidden = true;
    });
    $('results-list').addEventListener('click', onResultClick);
    $('results-list').addEventListener('keydown', (event) => {
      if (event.target.closest('button')) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onResultClick(event);
      }
    });
    $('queue').addEventListener('click', async (event) => {
      const copyBtn = event.target.closest('[data-qcopy]');
      if (copyBtn) {
        const url = `https://youtu.be/${copyBtn.dataset.qcopy}`;
        try {
          await navigator.clipboard.writeText(url);
          showToast('Track link copied.');
        } catch {
          showToast(url);
        }
        return;
      }
      const moveBtn = event.target.closest('[data-qmove]');
      if (moveBtn) {
        try {
          await emit('queue:move', { itemId: moveBtn.dataset.qmove, direction: moveBtn.dataset.dir });
        } catch (err) {
          setStatus('add-error', errorText(err));
        }
        return;
      }
      const rmBtn = event.target.closest('[data-qrm]');
      if (rmBtn) {
        try {
          await emit('queue:remove', { itemId: rmBtn.dataset.qrm });
        } catch (err) {
          setStatus('add-error', errorText(err));
        }
      }
    });
    $('chat-form').addEventListener('submit', onChat);
    // 4-color accent theme switcher
    try { applyTheme(localStorage.getItem('stoic-theme') || 'ice'); } catch { applyTheme('ice'); }
    for (const sw of document.querySelectorAll('.swatch')) {
      sw.addEventListener('click', () => applyTheme(sw.dataset.theme));
    }

    // Export playlist button
    const exportBtn = $('export-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        const all = S.sessionTracks.slice();
        for (const q of S.queue) {
          if (q && q.videoId && !all.some((t) => t.videoId === q.videoId)) {
            all.push({ videoId: q.videoId, title: q.title || 'Untitled video' });
          }
        }
        if (!all.length) {
          showToast('Nothing to export yet.');
          return;
        }
        const lines = all.map((t, i) => `${i + 1}. ${t.title} — https://youtu.be/${t.videoId}`);
        const blob = new Blob([`${S.roomName || 'Stoic'} Playlist\n\n${lines.join('\n')}\n`], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'stoic-playlist.txt';
        a.click();
        URL.revokeObjectURL(a.href);
        showToast(`Exported ${all.length} track${all.length === 1 ? '' : 's'}.`);
      });
    }

    // Custom room name rename in Settings
    const setRn = $('set-room-name');
    if (setRn) {
      setRn.addEventListener('change', async () => {
        try {
          await emit('room:settings', { roomName: setRn.value.trim() });
          setStatus('settings-status', 'Room name saved.');
        } catch (err) {
          setStatus('settings-status', errorText(err));
        }
      });
    }

    // Hide now-thumb on error
    const nowThumb = $('now-thumb');
    if (nowThumb) {
      nowThumb.addEventListener('error', () => { nowThumb.hidden = true; });
    }

    // Emit throttled typing indicator in Chat
    const chatInput = $('chat-input');
    if (chatInput) {
      chatInput.addEventListener('input', () => {
        if (!S.roomId || !chatInput.value.trim()) return;
        const t = Date.now();
        if (t - S.lastTypingSent < 2000) return;
        S.lastTypingSent = t;
        emit('chat:typing').catch(() => {});
      });
    }

    const apToggle = $('autoplay-toggle');
    if (apToggle) {
      apToggle.checked = S.autoplayEnabled;
      apToggle.addEventListener('change', () => {
        S.autoplayEnabled = apToggle.checked;
        setStatus('add-status', S.autoplayEnabled ? 'Autoplay radio turned on.' : 'Autoplay radio turned off.');
      });
    }
    const progressTrack = $('progress-track');
    if (progressTrack) {
      progressTrack.addEventListener('mousemove', (event) => {
        const tip = $('progress-tip');
        if (!tip || !S.playerReady || !S.currentVideoId) return;
        const dur = typeof S.player.getDuration === 'function' ? S.player.getDuration() : 0;
        if (!Number.isFinite(dur) || dur <= 0) return;
        const rect = progressTrack.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        tip.style.left = `${(ratio * 100).toFixed(1)}%`;
        tip.textContent = formatTime(ratio * dur);
      });
      progressTrack.addEventListener('click', (event) => {
        if (!canControl() || !S.playerReady || !S.currentVideoId) return;
        const dur = typeof S.player.getDuration === 'function' ? S.player.getDuration() : 0;
        if (!Number.isFinite(dur) || dur <= 0) return;
        const rect = progressTrack.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        const target = ratio * dur;
        S.player.seekTo(target, true);
        sendControl(S.state && S.state.playing ? 'play' : 'pause', { position: target });
        updateProgress();
      });
    }
    for (const btn of document.querySelectorAll('[data-react]')) {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.react;
        if (!S.roomId || !emoji) return;
        spawnReaction(emoji);
        emit('chat', { text: emoji }).catch(() => {});
      });
    }
    document.addEventListener('keydown', (event) => {
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === 'k') {
        event.preventDefault();
        openCmdPalette();
        return;
      }
      if (!S.roomId) return;
      const tag = (event.target && event.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target.isContentEditable) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === '/') {
        event.preventDefault();
        selectTab('queue', false);
        $('add-input').focus();
      } else if (event.key === ' ') {
        if (!canControl() || !S.queue.length) return;
        event.preventDefault();
        if (S.state && S.state.playing) onPause();
        else onPlay();
      } else if (key === 'n') {
        if (!canControl() || !S.queue.length) return;
        event.preventDefault();
        onSkip();
      } else if (key === 'm') {
        event.preventDefault();
        applyVolume(S.volume, !S.muted);
      }
    });
    $('members').addEventListener('click', (event) => {
      const button = event.target.closest('[data-kick]');
      if (button) onKick(button.dataset.kick);
    });
  }

  function start() {
    wireEvents();
    selectTab('queue', false);
    setConnection('connecting');
    renderSearchAvailability();
    const joining = readJoinLink();

    window.onYouTubeIframeAPIReady = onYouTubeReady;
    setTimeout(() => {
      if (!S.apiReady) {
        S.playerFailed = true;
        updateSync();
      }
    }, YT_TIMEOUT_MS);
    setInterval(updateSync, 1000);
    setInterval(updateProgress, 500);


    // Pass host button
    $('members').addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-pass-host]');
      if (!btn) return;
      const memberId = btn.dataset.passHost;
      const name = btn.dataset.passName || 'member';
      try {
        await emit('host:transfer', { memberId });
        showToast(`Passed host to ${name}`);
      } catch (err) {
        setStatus('people-status', errorText(err));
      }
    });

    // Drag-and-drop queue reordering
    let dragItemId = null;
    $('queue').addEventListener('dragstart', (event) => {
      const li = event.target.closest('li[data-drag-item-id]');
      if (!li) return;
      dragItemId = li.dataset.dragItemId;
      li.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragItemId);
      }
    });
    $('queue').addEventListener('dragover', (event) => {
      const li = event.target.closest('li[data-drag-item-id]');
      if (!li || !dragItemId) return;
      event.preventDefault();
      $('queue').querySelectorAll('.is-drop-target').forEach((n) => n.classList.remove('is-drop-target'));
      if (li.dataset.dragItemId !== dragItemId) li.classList.add('is-drop-target');
    });
    $('queue').addEventListener('dragleave', (event) => {
      const li = event.target.closest('li[data-drag-item-id]');
      if (li) li.classList.remove('is-drop-target');
    });
    $('queue').addEventListener('drop', async (event) => {
      const li = event.target.closest('li[data-drag-item-id]');
      if (!li || !dragItemId) return;
      event.preventDefault();
      li.classList.remove('is-drop-target');
      const toIndex = Number(li.dataset.dragIndex);
      const id = dragItemId;
      dragItemId = null;
      if (Number.isFinite(toIndex) && toIndex >= 1) {
        try { await emit('queue:reorder', { itemId: id, toIndex }); } catch (e) { /* ignore */ }
      }
    });
    $('queue').addEventListener('dragend', () => {
      dragItemId = null;
      $('queue').querySelectorAll('.is-dragging, .is-drop-target').forEach((n) => {
        n.classList.remove('is-dragging', 'is-drop-target');
      });
    });

    // Up Next quick play
    const upNextSkip = $('up-next-skip');
    if (upNextSkip) upNextSkip.addEventListener('click', onSkip);

    // History replay & export
    const histList = $('history-list');
    if (histList) {
      histList.addEventListener('click', async (event) => {
        const btn = event.target.closest('[data-history-id]');
        if (!btn) return;
        const vid = btn.dataset.historyId;
        try {
          await emit('queue:add', { input: vid });
          showToast('Added back to queue');
        } catch (err) {
          showToast(errorText(err));
        }
      });
    }
    const histExp = $('history-export-btn');
    if (histExp) histExp.addEventListener('click', () => { const b = $('export-btn'); if (b) b.click(); });

    // Mobile mini-player buttons
    const miniPlay = $('mini-play');
    if (miniPlay) miniPlay.addEventListener('click', () => { if (S.state && S.state.playing) onPause(); else onPlay(); });
    const miniSkip = $('mini-skip');
    if (miniSkip) miniSkip.addEventListener('click', onSkip);

    // Command palette wiring
    const cmdInput = $('cmd-input');
    if (cmdInput) {
      cmdInput.addEventListener('input', () => { cmdActiveIndex = 0; renderCmdList(); });
      cmdInput.addEventListener('keydown', (event) => {
        const items = getCommands(cmdInput.value);
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          cmdActiveIndex = (cmdActiveIndex + 1) % Math.max(1, items.length);
          renderCmdList();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          cmdActiveIndex = (cmdActiveIndex - 1 + Math.max(1, items.length)) % Math.max(1, items.length);
          renderCmdList();
        } else if (event.key === 'Enter' && items[cmdActiveIndex]) {
          event.preventDefault();
          $('cmd-dialog').close();
          items[cmdActiveIndex].run();
        }
      });
    }

    window.addEventListener('resize', updateTabIndicator);
    setTimeout(updateTabIndicator, 120);


    // Premium suite controls
    const loopBtn = $('loop-btn');
    if (loopBtn) loopBtn.addEventListener('click', cycleLoopMode);
    const shareCardBtn = $('share-card-btn');
    if (shareCardBtn) shareCardBtn.addEventListener('click', exportNowPlayingCard);
    const volSlider = $('vol-slider');
    if (volSlider) volSlider.addEventListener('input', (e) => applyVolume(e.target.value, false));
    const muteBtn = $('mute-btn');
    if (muteBtn) muteBtn.addEventListener('click', () => applyVolume(S.volume, !S.muted));
    document.querySelectorAll('.vibe-pill').forEach((btn) => {
      btn.addEventListener('click', () => applyVibe(btn.dataset.vibe));
    });

    try {
      const savedVol = JSON.parse(localStorage.getItem('stoic-volume') || 'null');
      if (savedVol && typeof savedVol.vol === 'number') applyVolume(savedVol.vol, Boolean(savedVol.muted));
    } catch (e) { /* ignore */ }
    try {
      const savedVibe = localStorage.getItem('stoic-vibe');
      if (savedVibe) applyVibe(savedVibe);
    } catch (e) { /* ignore */ }
    try {
      const savedAuto = localStorage.getItem('stoic-autoplay');
      if (savedAuto === '0' || savedAuto === '1') {
        S.autoplayEnabled = savedAuto === '1';
        if ($('autoplay-toggle')) $('autoplay-toggle').checked = S.autoplayEnabled;
      }
      const savedLoop = localStorage.getItem('stoic-loop');
      if (savedLoop === 'off' || savedLoop === 'track' || savedLoop === 'queue') {
        S.loopMode = savedLoop;
        const labels = { off: 'Loop: Off', track: 'Loop: Song', queue: 'Loop: Queue' };
        if ($('loop-btn')) {
          $('loop-btn').dataset.loop = savedLoop;
          $('loop-btn').title = labels[savedLoop];
          $('loop-btn').setAttribute('aria-label', labels[savedLoop]);
        }
        if ($('loop-label')) $('loop-label').textContent = labels[savedLoop];
      }
    } catch (e) { /* ignore */ }


    // Sleep timer pills
    document.querySelectorAll('.sleep-pill').forEach((btn) => {
      btn.addEventListener('click', () => setSleepTimer(btn.dataset.sleep));
    });

    // Clickable synced lyrics seeking
    const lyricsBody = $('lyrics-body');
    if (lyricsBody) {
      lyricsBody.addEventListener('click', (event) => {
        const line = event.target.closest('[data-lyric-time]');
        if (!line || !canControl() || !S.playerReady || !S.player) return;
        const targetSec = Number(line.dataset.lyricTime);
        if (!Number.isFinite(targetSec) || targetSec < 0) return;
        try { S.player.seekTo(targetSec, true); } catch (e) { /* ignore */ }
        sendControl(S.state && S.state.playing ? 'play' : 'pause', { position: targetSec });
        syncActiveLyric(targetSec);
      });
    }

    // Register service worker for PWA installability
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    renderResumeBox();
    showView(joining ? 'lobby' : 'landing');
    if (joining) $('invite').focus();

    ensureSession().catch((err) => {
      setConnection('disconnected');
      showView('lobby');
      showLobbyError(errorText(err));
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();