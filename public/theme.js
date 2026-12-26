'use strict';
(function () {
  try {
    var saved = localStorage.getItem('stoic-theme');
    if (saved && ['ice', 'amber', 'violet', 'emerald'].indexOf(saved) !== -1) {
      document.documentElement.setAttribute('data-theme', saved);
    }
    var vibe = localStorage.getItem('stoic-vibe');
    if (vibe && ['late', 'focus', 'pregame'].indexOf(vibe) !== -1) {
      document.addEventListener('DOMContentLoaded', function () {
        document.body.setAttribute('data-vibe', vibe);
      });
    }
  } catch (e) { /* ignore */ }
})();