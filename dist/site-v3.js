(() => {
  'use strict';
  // Public pages only. Fills the footer company block from window.GH_FUNNEL.company.
  // Empty fields stay hidden on the live site; on a local preview they show as TODO so they get filled before launch.
  const run = () => {
    const box = document.querySelector('[data-company]');
    const company = (window.GH_FUNNEL && window.GH_FUNNEL.company) || {};
    if (!box) return;
    const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
    const rows = [
      ['Company', company.legalName],
      ['CRO number', company.croNumber],
      ['Registered address', company.registeredAddress],
      ['Based in', company.location],
    ];
    const shown = [];
    for (const [label, value] of rows) {
      const filled = typeof value === 'string' && value.trim() !== '';
      if (!filled && !local) continue;
      const term = document.createElement('dt');
      term.textContent = label;
      const detail = document.createElement('dd');
      detail.textContent = filled ? value.trim() : 'TODO: add in funnel-config.js';
      if (!filled) detail.className = 'v3-todo';
      shown.push(term, detail);
    }
    if (shown.length) { box.replaceChildren(...shown); box.hidden = false; }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
