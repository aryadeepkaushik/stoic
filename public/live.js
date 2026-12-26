'use strict';
// Small feedback animations. Watches the page, so app.js stays unchanged.
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const $ = (s) => document.querySelector(s);
  const play = (node, frames, ms = 300) => node && node.animate(frames, { duration: ms, easing: 'ease-out' });

  // New rows slide in; rows that moved glide to their new place.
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
