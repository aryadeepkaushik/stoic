'use strict';
// Home page motion only. The room view gets none of it, so the player stays fast.
(() => {
  const hero = document.querySelector('.hero');
  if (!hero || !window.gsap || !window.ScrollTrigger || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  gsap.registerPlugin(ScrollTrigger);

  gsap.from('.hero-text > *', { y: 24, opacity: 0, duration: 0.7, stagger: 0.1, ease: 'power3.out', clearProps: 'all' });
  gsap.from('.steps li', { y: 32, opacity: 0, stagger: 0.18, clearProps: 'all',
    scrollTrigger: { trigger: '.steps', start: 'top 80%', once: true } });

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
