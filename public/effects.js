'use strict';
// Home page motion & subtle UI polish. Room playback stays fast and uncluttered.
(() => {
  // Interactive flagship landing stage tabs (Player / Queue / Chat / Lyrics).
  document.querySelectorAll('[data-stage-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.stageTab;
      document.querySelectorAll('[data-stage-tab]').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('[data-stage-pane]').forEach((pane) => {
        const match = pane.dataset.stagePane === target;
        pane.classList.toggle('is-active', match);
        pane.hidden = !match;
      });
    });
  });

  // Radix-style Escape-to-close helper for open modal dialogs.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const dialog = document.querySelector('.modal:not([hidden]), [role="dialog"]:not([hidden])');
    if (!dialog) return;
    const closeBtn = dialog.querySelector('[data-close], .modal-close, #settings-close, #invite-close, #shortcuts-close');
    if (closeBtn) closeBtn.click();
  });

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // React Bits-style spotlight cursor tracking for glass cards.
  if (!reduced) {
    const bindSpotlight = () => {
      document.querySelectorAll('.steps li, .bento-tile, .panel-card, .figures li').forEach((card) => {
        if (card.dataset.spotlightBound) return;
        card.dataset.spotlightBound = '1';
        card.addEventListener('pointermove', (e) => {
          const rect = card.getBoundingClientRect();
          card.style.setProperty('--mx', `${e.clientX - rect.left}px`);
          card.style.setProperty('--my', `${e.clientY - rect.top}px`);
        });
      });
    };
    bindSpotlight();
  }

  const hero = document.querySelector('.hero');
  if (!hero || !window.gsap || !window.ScrollTrigger || reduced) return;
  gsap.registerPlugin(ScrollTrigger);

  gsap.from('.hero-text > *', { y: 20, opacity: 0, duration: 0.6, stagger: 0.08, ease: 'power3.out', clearProps: 'all' });
  gsap.from('.figures li', { y: 18, opacity: 0, duration: 0.5, stagger: 0.08, ease: 'power2.out', clearProps: 'all',
    scrollTrigger: { trigger: '.figures', start: 'top 88%', once: true } });
  gsap.from('.steps li', { y: 26, opacity: 0, duration: 0.55, stagger: 0.12, ease: 'power3.out', clearProps: 'all',
    scrollTrigger: { trigger: '.steps', start: 'top 82%', once: true } });
  gsap.from('.band .wrap > *', { y: 20, opacity: 0, duration: 0.55, stagger: 0.1, ease: 'power2.out', clearProps: 'all',
    scrollTrigger: { trigger: '.band', start: 'top 88%', once: true } });

  const bg = document.createElement('div');
  bg.className = 'hero-bg';
  bg.setAttribute('aria-hidden', 'true');
  hero.prepend(bg);

  let lenis = null;
  let waves = null;
  const tick = (time) => lenis && lenis.raf(time * 1000);
  gsap.ticker.add(tick);

  function start() {
    if (!lenis && window.Lenis) {
      lenis = new Lenis({ anchors: true, allowNestedScroll: true });
      lenis.on('scroll', ScrollTrigger.update);
    }
    // Skip the 3D background on small screens to save battery.
    if (!waves && window.VANTA && innerWidth >= 900) {
      try {
        waves = VANTA.WAVES({ el: bg, color: 0x070a1c, waveHeight: 12, waveSpeed: 0.6,
          shininess: 12, zoom: 0.9, mouseControls: true, touchControls: false });
      } catch (_) { /* no WebGL: the CSS background stays */ }
    }
    ScrollTrigger.refresh();
  }
  function stop() {
    if (lenis) lenis.destroy();
    if (waves) waves.destroy();
    lenis = waves = null;
  }
  // The hero has no width while the app shows another view.
  new ResizeObserver(([entry]) => (entry.contentRect.width ? start() : stop())).observe(hero);
})();
