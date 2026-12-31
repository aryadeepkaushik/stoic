'use strict';
// Small feedback animations, sticky Now-Playing dock, sync drift pill, and Media Session metadata.
// Watches the DOM cleanly so app.js stays completely unchanged.
(() => {
  const $ = (s) => document.querySelector(s);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const play = (node, frames, ms = 300) => !reduced && node && node.animate(frames, { duration: ms, easing: 'ease-out' });

  // ---------- 1. Sync Drift Pill ----------
  const syncEl = $('#sync');
  function updateSyncState() {
    if (!syncEl) return;
    const text = (syncEl.textContent || '').toLowerCase();
    if (/drift|behind|ahead|off by|wait|resync/.test(text) && !/nothing to sync/.test(text)) {
      syncEl.dataset.syncState = 'drifted';
    } else if (/in sync|synced|playing|paused|live/.test(text)) {
      syncEl.dataset.syncState = 'synced';
    } else {
      syncEl.dataset.syncState = 'idle';
    }
  }
  if (syncEl) {
    updateSyncState();
    new MutationObserver(updateSyncState).observe(syncEl, { childList: true, characterData: true, subtree: true });
  }

  // ---------- 2. Sticky Now-Playing Dock + Media Session API ----------
  const dock = $('#mini-dock');
  const nowTitle = $('#now-title');
  const nowBy = $('#now-by');
  const nowThumb = $('#now-thumb');
  const elapsedEl = $('#time-elapsed');
  const totalEl = $('#time-total');
  const progressFill = $('#progress-fill');

  const dockTitle = $('#dock-title');
  const dockSub = $('#dock-sub');
  const dockThumb = $('#dock-thumb');
  const dockElapsed = $('#dock-elapsed');
  const dockTotal = $('#dock-total');
  const dockProgress = $('#dock-progress-fill');

  const pairs = [
    ['#dock-play', '#play-btn'],
    ['#dock-pause', '#pause-btn'],
    ['#dock-skip', '#skip-btn'],
    ['#dock-resync', '#resync-btn']
  ];

  for (const [dockSel, origSel] of pairs) {
    const db = $(dockSel);
    const ob = $(origSel);
    if (!db || !ob) continue;
    db.addEventListener('click', () => {
      if (!ob.disabled) ob.click();
    });
    const syncDisabled = () => { db.disabled = ob.disabled; };
    syncDisabled();
    new MutationObserver(syncDisabled).observe(ob, { attributes: true, attributeFilter: ['disabled'] });
  }

  function updateMediaSession(title, artist, thumbSrc) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata !== 'function') return;
    if (!title || /nothing queued/i.test(title)) {
      navigator.mediaSession.metadata = null;
      return;
    }
    try {
      const artwork = thumbSrc && /^https:\/\//.test(thumbSrc)
        ? [{ src: thumbSrc, sizes: '480x360', type: 'image/jpeg' }]
        : [];
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title.slice(0, 120),
        artist: (artist || 'Stoic').slice(0, 100),
        album: 'Stoic · Listening room',
        artwork
      });
    } catch (_) { /* ignore browsers rejecting artwork URLs */ }
  }

  if ('mediaSession' in navigator) {
    const bindAction = (action, sel) => {
      try {
        navigator.mediaSession.setActionHandler(action, () => {
          const btn = $(sel);
          if (btn && !btn.disabled) btn.click();
        });
      } catch (_) { /* unsupported action */ }
    };
    bindAction('play', '#play-btn');
    bindAction('pause', '#pause-btn');
    bindAction('nexttrack', '#skip-btn');
  }

  function syncDock() {
    const roomView = $('#view-room');
    const inRoom = roomView && !roomView.hidden;
    const title = (nowTitle?.textContent || '').trim();
    const by = (nowBy?.textContent || '').trim();
    const hasTrack = Boolean(title) && !/nothing queued/i.test(title);
    const thumbSrc = nowThumb && !nowThumb.hidden && nowThumb.getAttribute('src') ? nowThumb.getAttribute('src') : '';

    if (dock) {
      dock.hidden = !(inRoom && hasTrack);
      if (dockTitle) dockTitle.textContent = title || 'Nothing queued yet';
      if (dockSub) dockSub.textContent = by || 'Stoic · Listening room';
      if (dockThumb) {
        if (thumbSrc) {
          if (dockThumb.getAttribute('src') !== thumbSrc) dockThumb.setAttribute('src', thumbSrc);
          dockThumb.hidden = false;
        } else {
          dockThumb.hidden = true;
        }
      }
      if (dockElapsed && elapsedEl) dockElapsed.textContent = elapsedEl.textContent || '0:00';
      if (dockTotal && totalEl) dockTotal.textContent = totalEl.textContent || '0:00';
      if (dockProgress && progressFill) {
        dockProgress.style.width = progressFill.style.width || '0%';
      }
    }

    updateMediaSession(hasTrack ? title : '', by, thumbSrc);
  }

  syncDock();
  const roomObs = new MutationObserver(syncDock);
  for (const el of [$('#view-room'), nowTitle, nowBy, nowThumb, elapsedEl, totalEl, progressFill]) {
    if (el) roomObs.observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'src', 'style'] });
  }

  if (reduced) return;

  // ---------- 3. List Row Glide Animations ----------
  function watchList(list, keyOf) {
    if (!list) return;
    let seen = new Map();
    new MutationObserver(() => {
      const next = new Map();
      for (const li of list.children) {
        const key = keyOf(li);
        const top = li.offsetTop;
        const old = seen.get(key);
        if (old === undefined) play(li, [{ opacity: 0, transform: 'translateX(-16px)' }, { opacity: 1, transform: 'none' }]);
        else if (old !== top) play(li, [{ transform: `translateY(${old - top}px)` }, { transform: 'none' }]);
        next.set(key, top);
      }
      seen = next;
    }).observe(list, { childList: true });
  }
  watchList($('#queue'), (li) => li.querySelector('.title')?.textContent || li.querySelector('img')?.src || li.textContent);
  watchList($('#members'), (li) => li.querySelector('span:not(.badge)')?.textContent || li.textContent);

  $('#resync-btn')?.addEventListener('click', (e) =>
    play(e.currentTarget.querySelector('svg'), [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], 500));

  const error = $('#lobby-error');
  if (error) new MutationObserver(() => {
    if (error.textContent.trim()) play($('#join-form'), [0, -8, 8, -5, 0].map((x) => ({ transform: `translateX(${x}px)` })));
  }).observe(error, { childList: true, characterData: true, subtree: true });

  if (!window.gsap || !window.ScrollTrigger) return;
  gsap.registerPlugin(ScrollTrigger);

  document.querySelectorAll('.figure-value').forEach((node) => {
    const final = node.textContent;
    const target = parseInt(final, 10);
    if (!target) return;
    const n = { v: 0 };
    gsap.to(n, { v: target, duration: 1.2, ease: 'power2.out',
      scrollTrigger: { trigger: node, start: 'top 90%', once: true },
      onUpdate: () => { node.textContent = Math.round(n.v) + final.replace(/^\d+/, ''); } });
  });

  const steps = $('.steps');
  if (!steps) return;
  const line = document.createElement('div');
  line.className = 'steps-line';
  line.setAttribute('aria-hidden', 'true');
  const demo = document.createElement('div');
  demo.className = 'sync-demo';
  demo.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i++) {
    const track = document.createElement('i');
    track.append(document.createElement('b'));
    demo.append(track);
  }
  steps.before(line);
  steps.after(demo);
  const caption = document.createElement('p');
  caption.textContent = 'Everyone hears the same moment.';
  demo.after(caption);
  gsap.fromTo(line, { scaleX: 0 }, { scaleX: 1, ease: 'none',
    scrollTrigger: { trigger: steps, start: 'top 85%', end: 'top 40%', scrub: true } });
})();
