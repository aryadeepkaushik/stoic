'use strict';

/*
 * Stoic modular feature layer (strict CSP, zero innerHTML, zero inline styles).
 * Implements:
 *   #1  Transfer Host & disconnect auto-handoff notices
 *   #4  Suggest-track approval queue + Co-host role toggles
 *   #5  YouTube playlist batch-import (list= URL detection & import)
 *   #6  Queue voting modes (Normal / Shuffle / Upvoted Next) + track upvoting
 *   #7  Browser-local saved playlists (localStorage + JSON import/export)
 *   #8  Compact / Focus mode (minimizes video cleanly >= 200x200px)
 *   #10 Chat /slash commands (/skip, /pause, /play, /vol, /seek, /poll, /kick, /focus, /help)
 *   #11 Live vibe polls inside chat
 *   #12 Solo Demo / Preview room (zero server call needed)
 *   #14 Direct audio (.mp3/.m4a/etc.) & SoundCloud link playback / card
 */

(function () {
  var $ = function (id) { return document.getElementById(id); };
  var LS_PLAYLISTS = 'stoic-saved-playlists';
  var LS_FOCUS = 'stoic-focus-mode';
  var demoActive = false;
  var demoTimer = null;
  var demoPos = 0;
  var demoPlaying = false;
  var lastData = null;

  function emit(event, payload) {
    return new Promise(function (resolve) {
      if (window.stoicBridge && typeof window.stoicBridge.emit === 'function') {
        window.stoicBridge.emit(event, payload || {}, resolve);
      } else {
        resolve({ ok: false, error: 'not_connected' });
      }
    });
  }

  function showToast(msg) {
    var t = $('toast');
    if (!t || !msg) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._featTimer);
    t._featTimer = setTimeout(function () { t.hidden = true; }, 2800);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  /* ------------------------------------------------------------------
   * #8 Compact / Focus mode (keeps YT embed >= 200x200px per ToS)
   * ------------------------------------------------------------------ */
  var focusBtn = $('focus-mode-btn');
  function applyFocusMode(on) {
    document.body.classList.toggle('is-focus-mode', Boolean(on));
    if (focusBtn) {
      focusBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      focusBtn.textContent = on ? 'Expand' : 'Focus';
    }
    try { localStorage.setItem(LS_FOCUS, on ? '1' : '0'); } catch (_) {}
  }
  if (focusBtn) {
    try { if (localStorage.getItem(LS_FOCUS) === '1') applyFocusMode(true); } catch (_) {}
    focusBtn.addEventListener('click', function () {
      applyFocusMode(!document.body.classList.contains('is-focus-mode'));
    });
  }

  /* ------------------------------------------------------------------
   * #6 Queue voting mode (Normal / Shuffle / Upvoted Next)
   * ------------------------------------------------------------------ */
  var modeButtons = Array.prototype.slice.call(document.querySelectorAll('[data-queue-mode]'));
  function renderQueueMode(mode) {
    modeButtons.forEach(function (btn) {
      var active = btn.getAttribute('data-queue-mode') === (mode || 'normal');
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  modeButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var mode = btn.getAttribute('data-queue-mode');
      if (demoActive) {
        renderQueueMode(mode);
        showToast('Demo queue mode: ' + mode);
        return;
      }
      emit('queue:mode', { mode: mode }).then(function (res) {
        if (!res || !res.ok) showToast('Only host/co-host can change queue mode.');
        else renderQueueMode(res.queueMode || mode);
      });
    });
  });

  function renderQueueVotes(queue) {
    var list = $('queue');
    if (!list || !Array.isArray(queue)) return;
    var items = list.querySelectorAll('li');
    items.forEach(function (li, idx) {
      var old = li.querySelector('.q-vote-btn');
      if (old) old.remove();
      if (idx === 0) return; // Don't vote on currently playing track
      var q = queue[idx];
      if (!q) return;
      var btn = el('button', 'btn btn-quiet btn-sm q-vote-btn', '▲ ' + (q.votes || 0));
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Upvote ' + (q.title || 'track'));
      if (q.votedByYou) btn.classList.add('is-voted');
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (demoActive) {
          q.votedByYou = !q.votedByYou;
          q.votes = Math.max(0, (q.votes || 0) + (q.votedByYou ? 1 : -1));
          renderQueueVotes(queue);
          return;
        }
        emit('queue:vote', { itemId: q.id }).then(function (res) {
          if (!res || !res.ok) showToast('Could not record vote.');
        });
      });
      var actions = li.querySelector('.queue-actions') || li;
      actions.appendChild(btn);
    });
  }

  /* ------------------------------------------------------------------
   * #4 Suggest-track approval flow + #1 Co-host/Transfer Host UI
   * ------------------------------------------------------------------ */
  function renderSuggestions(data) {
    var box = $('suggestions-box');
    var list = $('suggestions-list');
    if (!box || !list) return;
    var items = Array.isArray(data && data.suggestions) ? data.suggestions : [];
    box.hidden = items.length === 0;
    list.textContent = '';
    var canMod = Boolean(data && (data.isHost || data.isCoHost));
    items.forEach(function (s) {
      var li = el('li', 'suggestion-row');
      var meta = el('span', 'suggestion-meta', s.title + ' · ' + s.byName);
      li.appendChild(meta);
      if (canMod) {
        var btns = el('span', 'suggestion-actions');
        var approve = el('button', 'btn btn-secondary btn-sm', 'Approve');
        approve.type = 'button';
        approve.addEventListener('click', function () {
          emit('suggest:approve', { suggestionId: s.id });
        });
        var dismiss = el('button', 'btn btn-quiet btn-sm', 'Dismiss');
        dismiss.type = 'button';
        dismiss.addEventListener('click', function () {
          emit('suggest:dismiss', { suggestionId: s.id });
        });
        btns.appendChild(approve);
        btns.appendChild(dismiss);
        li.appendChild(btns);
      }
      list.appendChild(li);
    });
  }

  function renderMemberModeration(data) {
    var list = $('members');
    if (!list || !data || !Array.isArray(data.members)) return;
    var rows = list.querySelectorAll('li');
    rows.forEach(function (li, idx) {
      var prev = li.querySelector('.member-mod-controls');
      if (prev) prev.remove();
      var m = data.members[idx];
      if (!m || m.isYou || !data.isHost) return;
      var wrap = el('span', 'member-mod-controls');
      var coBtn = el('button', 'btn btn-quiet btn-sm', m.isCoHost ? 'Remove DJ' : 'Make DJ');
      coBtn.type = 'button';
      coBtn.addEventListener('click', function () {
        emit('host:cohost', { memberId: m.memberId, enabled: !m.isCoHost });
      });
      var passBtn = el('button', 'btn btn-quiet btn-sm', 'Pass host');
      passBtn.type = 'button';
      passBtn.addEventListener('click', function () {
        emit('host:transfer', { memberId: m.memberId });
      });
      wrap.appendChild(coBtn);
      wrap.appendChild(passBtn);
      li.appendChild(wrap);
    });
  }

  /* ------------------------------------------------------------------
   * #5 YouTube playlist batch-import
   * ------------------------------------------------------------------ */
  var addInput = $('add-input');
  var addForm = $('add-form');
  var importPlBtn = $('import-playlist-btn');
  function looksLikePlaylist(str) {
    return typeof str === 'string' && /[?&]list=[A-Za-z0-9_-]{10,80}/.test(str.trim());
  }
  function triggerPlaylistImport(raw) {
    var status = $('add-status');
    var errEl = $('add-error');
    if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
    if (status) status.textContent = 'Importing playlist…';
    emit('queue:import_playlist', { input: raw }).then(function (res) {
      if (res && res.ok) {
        if (status) status.textContent = 'Imported ' + (res.added || 0) + ' tracks.';
        if (addInput) addInput.value = '';
      } else {
        var code = (res && res.error) || 'error';
        var msg = code === 'disabled'
          ? 'Playlist import requires a YouTube API key on the server.'
          : 'Could not import playlist. Check the link and try again.';
        if (status) status.textContent = '';
        if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
      }
    });
  }
  if (importPlBtn) {
    importPlBtn.addEventListener('click', function () {
      var val = addInput ? addInput.value.trim() : '';
      if (!looksLikePlaylist(val)) {
        showToast('Paste a YouTube playlist URL (with list=…) first.');
        if (addInput) addInput.focus();
        return;
      }
      triggerPlaylistImport(val);
    });
  }
  if (addForm) {
    addForm.addEventListener('submit', function (e) {
      var val = addInput ? addInput.value.trim() : '';
      if (!demoActive && looksLikePlaylist(val) && !/[?&]v=[A-Za-z0-9_-]{11}/.test(val)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        triggerPlaylistImport(val);
        return;
      }
      if (!demoActive && lastData && lastData.hostOnlyControl && !lastData.isHost && !lastData.isCoHost && val && /^https:\/\//.test(val)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        emit('suggest:add', { input: val }).then(function (res) {
          if (res && res.ok) {
            showToast('Suggested to host for approval.');
            if (addInput) addInput.value = '';
          } else {
            showToast('Could not suggest that link.');
          }
        });
      }
    }, true);
  }

  /* ------------------------------------------------------------------
   * #7 Browser-local saved playlists (localStorage + JSON import/export)
   * ------------------------------------------------------------------ */
  function readSavedPlaylists() {
    try {
      var raw = JSON.parse(localStorage.getItem(LS_PLAYLISTS) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch (_) {
      return [];
    }
  }
  function writeSavedPlaylists(list) {
    try { localStorage.setItem(LS_PLAYLISTS, JSON.stringify(list.slice(0, 20))); } catch (_) {}
  }

  var savePlBtn = $('save-local-pl-btn');
  var loadPlBtn = $('load-local-pl-btn');
  var importJsonInput = $('import-json-pl');
  var importJsonBtn = $('import-json-pl-btn');

  if (savePlBtn) {
    savePlBtn.addEventListener('click', function () {
      var q = lastData && Array.isArray(lastData.queue) ? lastData.queue : [];
      if (!q.length) { showToast('Queue is empty — nothing to save.'); return; }
      var name = 'Stoic ' + new Date().toLocaleDateString();
      var saved = readSavedPlaylists();
      saved.unshift({
        name: name,
        savedAt: new Date().toISOString(),
        tracks: q.map(function (t) {
          return { videoId: t.videoId, title: t.title, source: t.source || 'youtube', sourceUrl: t.sourceUrl || null };
        })
      });
      writeSavedPlaylists(saved);
      showToast('Saved ' + q.length + ' tracks locally.');
    });
  }
  if (loadPlBtn) {
    loadPlBtn.addEventListener('click', function () {
      var saved = readSavedPlaylists();
      if (!saved.length || !Array.isArray(saved[0].tracks) || !saved[0].tracks.length) {
        showToast('No locally saved playlist found.');
        return;
      }
      var tracks = saved[0].tracks.slice(0, 20);
      showToast('Loading ' + tracks.length + ' saved tracks…');
      tracks.forEach(function (t) {
        var inp = t.source === 'youtube' ? t.videoId : t.sourceUrl;
        if (inp) emit('queue:add', { input: inp });
      });
    });
  }
  if (importJsonBtn && importJsonInput) {
    importJsonBtn.addEventListener('click', function () { importJsonInput.click(); });
    importJsonInput.addEventListener('change', function () {
      var file = importJsonInput.files && importJsonInput.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(String(reader.result || ''));
          var tracks = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.tracks) ? parsed.tracks : []);
          if (!tracks.length) { showToast('No tracks found in JSON file.'); return; }
          var saved = readSavedPlaylists();
          saved.unshift({
            name: file.name.replace(/\.json$/i, ''),
            savedAt: new Date().toISOString(),
            tracks: tracks.slice(0, 50)
          });
          writeSavedPlaylists(saved);
          showToast('Imported "' + file.name + '" (' + tracks.length + ' tracks).');
        } catch (_) {
          showToast('Invalid JSON playlist file.');
        } finally {
          importJsonInput.value = '';
        }
      };
      reader.readAsText(file);
    });
  }

  /* ------------------------------------------------------------------
   * #11 Live vibe polls inside chat
   * ------------------------------------------------------------------ */
  function renderPoll(poll) {
    var box = $('chat-poll-box');
    if (!box) return;
    box.textContent = '';
    if (!poll || !Array.isArray(poll.options) || !poll.options.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    var head = el('div', 'poll-head');
    head.appendChild(el('strong', 'poll-q', poll.question));
    var closeBtn = el('button', 'btn btn-quiet btn-sm', 'Close');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', function () { emit('poll:close', {}); });
    head.appendChild(closeBtn);
    box.appendChild(head);

    var totalVotes = poll.options.reduce(function (sum, o) { return sum + (o.votes || 0); }, 0);
    var optsWrap = el('div', 'poll-options');
    poll.options.forEach(function (opt) {
      var pct = totalVotes > 0 ? Math.round(((opt.votes || 0) / totalVotes) * 100) : 0;
      var btn = el('button', 'btn btn-secondary btn-sm poll-opt' + (opt.votedByYou ? ' is-voted' : ''));
      btn.type = 'button';
      btn.appendChild(el('span', '', opt.label));
      btn.appendChild(el('span', 'poll-count', (opt.votes || 0) + ' (' + pct + '%)'));
      btn.addEventListener('click', function () {
        emit('poll:vote', { pollId: poll.id, optionId: opt.id });
      });
      optsWrap.appendChild(btn);
    });
    box.appendChild(optsWrap);
    box.appendChild(el('p', 'hint poll-meta', 'Poll by ' + poll.createdBy + ' · ' + totalVotes + ' votes'));
  }

  /* ------------------------------------------------------------------
   * #10 Chat /slash commands
   * ------------------------------------------------------------------ */
  var chatForm = $('chat-form');
  var chatInput = $('chat-input');
  function parseSeconds(str) {
    var m = /^(\d+):(\d{1,2})$/.exec(str.trim());
    if (m) return Number(m[1]) * 60 + Number(m[2]);
    var n = Number(str.trim());
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  function handleSlashCommand(raw) {
    var parts = raw.slice(1).trim().split(/\s+/);
    var cmd = (parts[0] || '').toLowerCase();
    var arg = raw.slice(cmd.length + 1).trim();

    if (cmd === 'skip' || cmd === 'next') {
      var skipBtn = $('skip-btn');
      if (skipBtn && !skipBtn.disabled) skipBtn.click();
      else emit('skip:vote', {});
      showToast('Skip sent.');
      return true;
    }
    if (cmd === 'pause') {
      var pauseBtn = $('pause-btn');
      if (pauseBtn && !pauseBtn.disabled) pauseBtn.click();
      return true;
    }
    if (cmd === 'play') {
      var playBtn = $('play-btn');
      if (playBtn && !playBtn.disabled) playBtn.click();
      return true;
    }
    if (cmd === 'vol' || cmd === 'volume') {
      var v = Math.max(0, Math.min(100, Number(arg)));
      var slider = $('vol-slider');
      if (slider && Number.isFinite(v)) {
        slider.value = String(v);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        showToast('Volume: ' + Math.round(v) + '%');
      } else {
        showToast('Usage: /vol 50');
      }
      return true;
    }
    if (cmd === 'seek') {
      var secs = parseSeconds(arg);
      if (secs === null) { showToast('Usage: /seek 1:30'); return true; }
      emit('control', { action: 'seek', position: secs });
      showToast('Seeked to ' + arg);
      return true;
    }
    if (cmd === 'focus') {
      applyFocusMode(!document.body.classList.contains('is-focus-mode'));
      return true;
    }
    if (cmd === 'poll') {
      var pieces = arg.split('|').map(function (s) { return s.trim(); }).filter(Boolean);
      if (pieces.length < 3) {
        showToast('Usage: /poll Next mood? | Lo-fi | Indie');
        return true;
      }
      emit('poll:create', { question: pieces[0], options: pieces.slice(1, 5) }).then(function (res) {
        if (!res || !res.ok) showToast('Could not create poll.');
      });
      return true;
    }
    if (cmd === 'kick') {
      if (!lastData || !lastData.isHost || !Array.isArray(lastData.members)) {
        showToast('Only the host can kick members.');
        return true;
      }
      var target = lastData.members.find(function (m) {
        return !m.isYou && m.name.toLowerCase() === arg.toLowerCase();
      });
      if (!target) { showToast('Member not found: ' + arg); return true; }
      emit('room:kick', { memberId: target.memberId });
      showToast('Removed ' + target.name);
      return true;
    }
    if (cmd === 'help') {
      showToast('Commands: /skip, /pause, /play, /vol 50, /seek 1:30, /poll Q | A | B, /focus, /kick Name');
      return true;
    }
    return false;
  }

  if (chatForm && chatInput) {
    chatForm.addEventListener('submit', function (e) {
      var val = chatInput.value.trim();
      if (val.startsWith('/') && handleSlashCommand(val)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        chatInput.value = '';
      }
    }, true);
  }

  /* ------------------------------------------------------------------
   * #14 Direct audio (.mp3/.m4a/etc.) & SoundCloud link card
   * ------------------------------------------------------------------ */
  var audioEl = $('direct-audio-player');
  var scCard = $('soundcloud-card');
  var scLink = $('soundcloud-link');
  var scTitle = $('soundcloud-title');
  function syncDirectMedia(data) {
    var current = data && Array.isArray(data.queue) && data.queue[0];
    var isAudio = Boolean(current && current.source === 'audio' && current.sourceUrl);
    var isSc = Boolean(current && current.source === 'soundcloud' && current.sourceUrl);
    var ytDiv = $('player');

    if (ytDiv) ytDiv.hidden = isAudio || isSc;
    if (audioEl) {
      if (isAudio) {
        if (audioEl.getAttribute('src') !== current.sourceUrl) {
          audioEl.setAttribute('src', current.sourceUrl);
        }
        audioEl.hidden = false;
      } else {
        if (!audioEl.paused) audioEl.pause();
        audioEl.hidden = true;
      }
    }
    if (scCard && scLink && scTitle) {
      if (isSc) {
        scTitle.textContent = current.title || 'SoundCloud track';
        scLink.setAttribute('href', current.sourceUrl);
        scCard.hidden = false;
      } else {
        scCard.hidden = true;
      }
    }
  }

  /* ------------------------------------------------------------------
   * #12 Solo Demo / Preview mode (test room without server)
   * ------------------------------------------------------------------ */
  var demoBtn = $('demo-room-btn');
  function startDemoRoom() {
    demoActive = true;
    demoPos = 42;
    demoPlaying = true;
    ['landing', 'lobby'].forEach(function (v) { var node = $('view-' + v); if (node) node.hidden = true; });
    var room = $('view-room');
    if (room) room.hidden = false;
    try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); } catch (_) { window.scrollTo(0, 0); }

    if ($('room-title')) $('room-title').textContent = 'Demo room (preview)';
    if ($('room-sub')) $('room-sub').textContent = 'Solo local preview · no server state';
    if ($('connection')) { $('connection').textContent = 'Demo mode'; $('connection').dataset.state = 'connected'; }
    if ($('now-title')) $('now-title').textContent = 'Midnight City (Demo)';
    if ($('now-by')) $('now-by').textContent = 'Test pull-cord, vibes, Focus mode & lyrics';
    if ($('player-empty')) $('player-empty').hidden = true;
    if ($('sync')) $('sync').textContent = 'In sync (demo)';
    if ($('time-total')) $('time-total').textContent = '3:40';
    if ($('lyrics-status')) $('lyrics-status').textContent = 'Demo synced lyrics preview.';
    var lBody = $('lyrics-body');
    if (lBody) {
      lBody.textContent = '';
      ['Waiting in a car', 'Waiting for a ride in the dark', 'The night city grows', 'Look and see her eyes, they glow'].forEach(function (line, i) {
        lBody.appendChild(el('p', 'lyric-line' + (i === 1 ? ' is-active' : ''), line));
      });
    }
    var demoPoll = {
      id: 'demo_poll',
      question: 'Next mood in demo?',
      createdBy: 'Stoic Demo',
      options: [
        { id: 'd1', label: 'Lo-fi chill', votes: 2, votedByYou: true },
        { id: 'd2', label: 'Late-night synth', votes: 1, votedByYou: false }
      ]
    };
    renderPoll(demoPoll);
    clearInterval(demoTimer);
    demoTimer = setInterval(function () {
      if (!demoActive || !demoPlaying) return;
      demoPos = (demoPos + 1) % 220;
      var m = Math.floor(demoPos / 60);
      var s = String(demoPos % 60).padStart(2, '0');
      if ($('time-elapsed')) $('time-elapsed').textContent = m + ':' + s;
      if ($('progress-fill')) $('progress-fill').style.width = ((demoPos / 220) * 100).toFixed(1) + '%';
    }, 1000);
    showToast('Entered Solo Demo room. Click Leave room to exit.');
  }
  if (demoBtn) demoBtn.addEventListener('click', startDemoRoom);
  var leaveBtn = $('leave-btn');
  if (leaveBtn) {
    leaveBtn.addEventListener('click', function () {
      if (!demoActive) return;
      demoActive = false;
      clearInterval(demoTimer);
      var room = $('view-room');
      var landing = $('view-landing');
      if (room) room.hidden = true;
      if (landing) landing.hidden = false;
      try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); } catch (_) { window.scrollTo(0, 0); }
    });
  }

  /* ------------------------------------------------------------------
   * Bridge callback fired from app.js onRoomUpdate()
   * ------------------------------------------------------------------ */
  window.stoicFeaturesUpdate = function (data) {
    lastData = data;
    renderQueueMode(data && data.queueMode);
    renderQueueVotes(data && data.queue);
    renderSuggestions(data);
    renderMemberModeration(data);
    renderPoll(data && data.poll);
    syncDirectMedia(data);
  };
})();
