'use strict';

(function () {
  var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var landing = document.getElementById('view-landing');

  function isLandingVisible() {
    return !document.hidden && (!landing || !landing.hidden);
  }

  /* 1. Restore saved gallery lighting (light/dark) without clashing with theme.js accent */
  try {
    var savedGal = localStorage.getItem('stoic-gallery');
    document.body.setAttribute('data-gallery', savedGal === 'dark' ? 'dark' : 'light');
  } catch (e) {
    document.body.setAttribute('data-gallery', 'light');
  }

  /* 2. Native smooth scrolling (no perpetual Lenis rAF loop or wheel hijacking) */

  /* 3. Live local time pill & footer clock (pauses when tab hidden) */
  var navClock = document.getElementById('gal-live-clock');
  var footClock = document.getElementById('gal-footer-clock');
  var lastMinuteKey = '';
  function updateClock() {
    if (document.hidden) return;
    var now = new Date();
    var minuteKey = now.getHours() + ':' + now.getMinutes() + ':' + now.getDate();
    if (minuteKey === lastMinuteKey) return;
    lastMinuteKey = minuteKey;
    var timeStr = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    var dateStr = now.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
    if (navClock) navClock.textContent = 'Local time ' + timeStr + ' · ' + dateStr;
    if (footClock) footClock.textContent = 'Local time ' + timeStr;
  }
  updateClock();
  setInterval(updateClock, 15000);

  /* 4. Hanging braided pull cord (swing + light/dark gallery toggle) */
  var pullCord = document.getElementById('gal-pull-cord');
  var pullTip = document.getElementById('gal-pull-tip');
  function toggleGalleryMode() {
    var isDark = document.body.getAttribute('data-gallery') === 'dark';
    var next = isDark ? 'light' : 'dark';
    document.body.setAttribute('data-gallery', next);
    try { localStorage.setItem('stoic-gallery', next); } catch (e) { /* ignore */ }
    if (pullTip) {
      pullTip.setAttribute('data-tip', next === 'dark' ? 'Pull for gallery light' : 'Pull for night mode');
    }
    if (pullCord && !prefersReduced) {
      pullCord.classList.remove('is-swinging');
      requestAnimationFrame(function () {
        pullCord.classList.add('is-swinging');
      });
    }
  }
  if (pullCord) {
    pullCord.addEventListener('click', toggleGalleryMode);
    if (pullTip && document.body.getAttribute('data-gallery') === 'dark') {
      pullTip.setAttribute('data-tip', 'Pull for gallery light');
    }
  }

  /* 5. Spiral-bound flip notepad (pauses when off landing or tab hidden) */
  var modes = ['Late-night lo-fi', 'Watch parties', 'Study sessions', 'Album drops'];
  var modeIdx = 0;
  var flipCard = document.getElementById('gal-flip-card');
  var flipText = document.getElementById('gal-flip-text');
  var flipCount = document.getElementById('gal-flip-count');
  var flipInView = true;
  function cycleMode(force) {
    if (!flipCard || !flipText || !flipCount) return;
    if (!force && (!isLandingVisible() || !flipInView)) return;
    flipCard.classList.add('is-flipping');
    setTimeout(function () {
      modeIdx = (modeIdx + 1) % modes.length;
      flipText.textContent = modes[modeIdx];
      flipCount.textContent = '0' + (modeIdx + 1) + ' / 0' + modes.length;
      flipCard.classList.remove('is-flipping');
    }, 180);
  }
  if (flipCard) {
    flipCard.addEventListener('click', function () { cycleMode(true); });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        flipInView = entries[0] ? entries[0].isIntersecting : true;
      }, { threshold: 0.05 }).observe(flipCard);
    }
    if (!prefersReduced) setInterval(function () { cycleMode(false); }, 3800);
  }

  /* 6. Interactive fanned album sleeves stack (click any sleeve to bring forward) */
  var carouselItems = Array.prototype.slice.call(document.querySelectorAll('.gal-carousel-item'));
  if (carouselItems.length === 3) {
    var titleEl = document.querySelector('[data-carousel-title]');
    var artistEl = document.querySelector('[data-carousel-artist]');
    var vibeEl = document.querySelector('[data-carousel-vibe]');
    var activePos = 1; // index inside carouselItems that is currently centered

    function applyCarousel(centerIdx) {
      activePos = centerIdx;
      var leftIdx = (centerIdx + 2) % 3;
      var rightIdx = (centerIdx + 1) % 3;
      carouselItems.forEach(function (item, idx) {
        item.classList.remove('pos-left', 'pos-center', 'pos-right');
        var isCenter = idx === centerIdx;
        if (isCenter) item.classList.add('pos-center');
        else if (idx === leftIdx) item.classList.add('pos-left');
        else if (idx === rightIdx) item.classList.add('pos-right');
        item.setAttribute('aria-pressed', isCenter ? 'true' : 'false');
      });
      var active = carouselItems[centerIdx];
      var t = active.getAttribute('data-title') || '';
      var a = active.getAttribute('data-artist') || '';
      var v = active.getAttribute('data-vibe') || '';
      if (titleEl) titleEl.textContent = t;
      if (artistEl) artistEl.textContent = a + ' \u00b7 synced live';
      if (vibeEl) vibeEl.textContent = v;
    }

    carouselItems.forEach(function (item, idx) {
      item.addEventListener('click', function () {
        if (idx === activePos) {
          applyCarousel((activePos + 1) % 3);
        } else {
          applyCarousel(idx);
        }
      });
    });
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) updateClock();
  });

  /* 7. Sticky header state, GPU scroll progress bar & IntersectionObserver footer check */
  var head = document.querySelector('.site-head');
  var scrollBar = document.getElementById('scroll-progress');
  var toTop = document.getElementById('gal-to-top');
  var footSheet = document.querySelector('.gal-footer-sheet');
  var scrollTicking = false;
  var cachedMaxScroll = 0;

  function measureScrollMax() {
    cachedMaxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  }
  measureScrollMax();
  window.addEventListener('resize', measureScrollMax, { passive: true });

  if (toTop && footSheet && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      var onDark = entries[0] ? entries[0].isIntersecting : false;
      toTop.classList.toggle('is-on-dark', onDark);
    }, { rootMargin: '0px 0px -60px 0px', threshold: 0 }).observe(footSheet);
  }

  function updateScrollUI() {
    scrollTicking = false;
    var y = window.scrollY || 0;
    if (head) head.classList.toggle('is-scrolled', y > 24);
    if (scrollBar) {
      var max = cachedMaxScroll || Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      var ratio = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
      scrollBar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    }
    if (toTop) {
      toTop.classList.toggle('is-show', y > 480);
    }
  }
  function onScroll() {
    if (scrollTicking) return;
    scrollTicking = true;
    requestAnimationFrame(updateScrollUI);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  updateScrollUI();
  if (toTop) {
    toTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
    });
  }

  /* 8. Scroll-linked sticky timeline (GPU scaleX/scaleY transforms) */
  var tItems = Array.prototype.slice.call(document.querySelectorAll('.gal-t-item'));
  var storyNum = document.getElementById('gal-story-num');
  var storyPhase = document.getElementById('gal-story-phase');
  var storyCounter = document.getElementById('gal-story-counter');
  var storyBar = document.getElementById('gal-story-bar');
  var railFill = document.getElementById('gal-rail-fill');

  if (tItems.length && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        var idx = Number(el.getAttribute('data-step') || '0');
        tItems.forEach(function (item, i) {
          item.classList.toggle('is-active', i === idx);
        });
        if (storyNum) storyNum.textContent = el.getAttribute('data-num') || '01';
        if (storyPhase) storyPhase.textContent = el.getAttribute('data-phase') || '';
        if (storyCounter) storyCounter.textContent = '0' + (idx + 1) + ' / 0' + tItems.length;
        var ratio = ((idx + 1) / tItems.length).toFixed(4);
        if (storyBar) storyBar.style.transform = 'scaleX(' + ratio + ')';
        if (railFill) railFill.style.transform = 'scaleY(' + ratio + ')';
      });
    }, { rootMargin: '-38% 0px -42% 0px', threshold: 0.1 });
    tItems.forEach(function (el) { io.observe(el); });
  }

  /* 9. Gallery door & specs modal (strict safe DOM creation, zero innerHTML) */
  var modal = document.getElementById('gal-modal');
  var modalKicker = document.getElementById('gal-modal-kicker');
  var modalTitle = document.getElementById('gal-modal-title');
  var modalBody = document.getElementById('gal-modal-body');
  var modalClose = document.getElementById('gal-modal-close');

  var doorData = {
    player: {
      kicker: 'Door 01 · Navy',
      title: 'Synchronized Player',
      desc: 'Powered by the official YouTube embedded player with a sticky now-playing dock, live sync drift pill, and Media Session controls on your lock screen.',
      rows: [
        ['Drift indicator', 'Live green / amber status pill'],
        ['Device controls', 'Play, pause & skip via Media Session'],
        ['Player source', 'Official YouTube embed']
      ]
    },
    queue: {
      kicker: 'Door 02 · Plum',
      title: 'Shared Live Queue',
      desc: 'Everyone in the room can drop YouTube links into the same queue without interrupting the current track. Vote-skip keeps the vibe moving democratically.',
      rows: [
        ['Add tracks', 'Paste any YouTube URL'],
        ['Fair skipping', 'Host skip or room vote-skip'],
        ['Loop mode', 'Single-click toggle']
      ]
    },
    chat: {
      kicker: 'Door 03 · Sage',
      title: 'Zero-Latency Chat',
      desc: 'Keep quiet notes, timestamp shoutouts, and reactions tucked neatly beside the player inside a calm, translucent panel.',
      rows: [
        ['Delivery', 'Instant Socket.IO updates'],
        ['Privacy', 'Room-scoped, invite-only'],
        ['Distractions', 'Zero global feeds or DMs']
      ]
    },
    lyrics: {
      kicker: 'Door 04 · Terracotta',
      title: 'Synced Lyrics & Reading',
      desc: 'A clean reading view that sits beside Queue and Chat so everyone can follow along without leaving the room.',
      rows: [
        ['Layout', 'Tabbed Queue / Chat / Lyrics panels'],
        ['Typography', 'High-contrast editorial spacing'],
        ['Theme aware', 'Follows gallery light & night modes']
      ]
    },
    specs: {
      kicker: 'Room Card',
      title: 'Stoic Architecture',
      desc: 'Designed to stay fast, private, and free of bloated build steps while matching strict browser security headers.',
      rows: [
        ['Content Security Policy', 'Strict — zero inline styles/scripts'],
        ['Backend', 'Node.js + Express + Socket.IO'],
        ['Frontend', 'Vanilla HTML/CSS/JS (zero build step)'],
        ['Access', 'Zero sign-ups, invite-only']
      ]
    }
  };

  var lastGalFocus = null;
  function openGalModal(key) {
    var d = doorData[key];
    if (!d || !modal || !modalKicker || !modalTitle || !modalBody) return;
    lastGalFocus = document.activeElement;
    modalKicker.textContent = d.kicker;
    modalTitle.textContent = d.title;
    modalBody.textContent = '';

    var p = document.createElement('p');
    p.className = 'gal-modal-desc';
    p.textContent = d.desc;
    modalBody.appendChild(p);

    var list = document.createElement('div');
    list.className = 'gal-spec-list';
    d.rows.forEach(function (pair) {
      var row = document.createElement('div');
      row.className = 'gal-spec-row';
      var k = document.createElement('span');
      k.textContent = pair[0];
      var v = document.createElement('span');
      v.textContent = pair[1];
      row.appendChild(k);
      row.appendChild(v);
      list.appendChild(row);
    });
    modalBody.appendChild(list);
    modal.hidden = false;
    if (modalClose) modalClose.focus();
  }

  function closeGalModal() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    if (lastGalFocus && typeof lastGalFocus.focus === 'function') {
      lastGalFocus.focus();
      lastGalFocus = null;
    }
  }

  document.querySelectorAll('[data-gal-door]').forEach(function (el) {
    el.addEventListener('click', function (e) {
      if (el.tagName === 'A') e.preventDefault();
      openGalModal(el.getAttribute('data-gal-door'));
    });
  });
  document.querySelectorAll('[data-gal-open]').forEach(function (el) {
    el.addEventListener('click', function () { openGalModal(el.getAttribute('data-gal-open')); });
  });
  if (modalClose) modalClose.addEventListener('click', closeGalModal);
  if (modal) {
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeGalModal();
    });
  }

  /* 10. Escape handling & landing command palette actions (no Cmd+K collision with app.js) */
  var palette = document.getElementById('cmd-palette');
  function closePalette() {
    if (palette) palette.hidden = true;
  }
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closePalette();
      closeGalModal();
      return;
    }
    if (e.key === 'Tab' && modal && !modal.hidden) {
      var focusables = modal.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (focusables.length) {
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (!modal.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
  });
  if (palette) {
    palette.addEventListener('click', function (e) {
      if (e.target === palette) closePalette();
    });
    palette.querySelectorAll('[data-cmd]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cmd = btn.getAttribute('data-cmd');
        closePalette();
        if (cmd === 'create') {
          var c = document.querySelector('[data-start="create"]');
          if (c) c.click();
        } else if (cmd === 'join') {
          var j = document.querySelector('[data-start="join"]');
          if (j) j.click();
        } else if (cmd === 'resync') {
          var r = document.getElementById('resync-btn');
          if (r && !r.disabled) r.click();
        } else if (cmd === 'search') {
          var inp = document.getElementById('add-input');
          if (inp) inp.focus();
        } else if (cmd === 'mode') {
          toggleGalleryMode();
        } else if (cmd && cmd.indexOf('theme-') === 0) {
          var theme = cmd.slice(6);
          var sw = document.querySelector('.swatch[data-theme="' + theme + '"]');
          if (sw) sw.click();
        }
      });
    });
  }
})();
