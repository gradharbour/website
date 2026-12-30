(() => {
  'use strict';
  // Where this visit came from, for the website forms (crmSourceOf in server/crm.mjs counts leads by channel): the
  // campaign tags of the link, the name of the website that sent the person here and the first page they saw. It lasts
  // as long as the browser tab; a new campaign link or another website starts a new record, our own pages keep it.
  // Each page also notes when it was first opened in the tab, so a form can say how long the person took to send it
  // (the bot check). The forms add both with window.ghFormExtras(). Nothing here leaves the browser except with a form.
  try {
    const query = new URLSearchParams(location.search);
    let referrer = '';
    try {
      const host = document.referrer ? new URL(document.referrer).hostname : '';
      if (host && host !== location.hostname) referrer = host.slice(0, 253);
    } catch {}
    const saved = JSON.parse(sessionStorage.getItem('gh-tracking') || 'null');
    if (!saved || !saved.landingPage || query.get('utm_source') || referrer) {
      const tag = (name) => (query.get(name) || '').slice(0, 120);
      sessionStorage.setItem('gh-tracking', JSON.stringify({ utmSource: tag('utm_source'), utmMedium: tag('utm_medium'),
        utmCampaign: tag('utm_campaign'), referrer, landingPage: (location.pathname + location.search).slice(0, 300) }));
    }
    const opened = 'gh-opened:' + location.pathname;
    if (!sessionStorage.getItem(opened)) sessionStorage.setItem(opened, String(Date.now()));
  } catch {}
  window.ghFormExtras = () => {
    let tracking = {};
    let opened = NaN;
    try {
      tracking = JSON.parse(sessionStorage.getItem('gh-tracking') || '{}') || {};
      opened = Number(sessionStorage.getItem('gh-opened:' + location.pathname));
    } catch {}
    const pick = (name, max) => (typeof tracking[name] === 'string' ? tracking[name].slice(0, max) : '');
    const elapsed = Number.isFinite(opened) && opened > 0 ? Date.now() - opened : Math.round(performance.now());
    return { utmSource: pick('utmSource', 120), utmMedium: pick('utmMedium', 120), utmCampaign: pick('utmCampaign', 120),
      referrer: pick('referrer', 253), landingPage: pick('landingPage', 300) || (location.pathname + location.search).slice(0, 300),
      elapsedMs: Math.max(0, Math.min(elapsed, 6 * 86400000)) };
  };

  // Public pages only. Fills the footer company block, and the company line under "Who we are" on Terms and Privacy
  // ([data-company-line]). The owner saves the details in Operations > Settings; they arrive through /api/site-info
  // (window.GH_SITE_INFO, from public-settings.js). A field left empty there falls back to window.GH_FUNNEL.company.
  // Empty fields stay hidden on the live site; on a local preview they show as TODO so they get filled before launch.
  const run = () => {
    const fallback = (window.GH_FUNNEL && window.GH_FUNNEL.company) || {};
    paint(fallback);
    Promise.resolve(window.GH_SITE_INFO).then((info) => {
      const saved = info && info.company && typeof info.company === 'object' ? info.company : {};
      const merged = { ...fallback };
      for (const [key, value] of Object.entries(saved)) if (typeof value === 'string' && value.trim()) merged[key] = value;
      paint(merged);
    }).catch(() => {});
  };
  const paint = (company) => {
    const box = document.querySelector('[data-company]');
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
      detail.textContent = filled ? value.trim() : 'TODO: add in Operations > Settings';
      if (!filled) detail.className = 'v3-todo';
      shown.push(term, detail);
    }
    // Local preview with nothing filled in: one short reminder instead of four TODO rows.
    if (local && rows.every(([, value]) => !(typeof value === 'string' && value.trim()))) {
      const term = document.createElement('dt');
      term.textContent = 'Company details';
      const detail = document.createElement('dd');
      detail.className = 'v3-todo';
      detail.textContent = 'TODO: add in Operations > Settings';
      shown.splice(0, shown.length, term, detail);
    }
    if (shown.length) { box.replaceChildren(...shown); box.hidden = false; }
    // Terms and Privacy, "Who we are": the same details as one line, e.g. "Company: ... CRO number: ...".
    const filledRows = rows.filter(([, value]) => typeof value === 'string' && value.trim() !== '');
    const line = filledRows.map(([label, value]) => label + ': ' + value.trim() + '.').join(' ');
    for (const slot of document.querySelectorAll('[data-company-line]')) {
      if (!line && !local) continue;
      slot.textContent = line || 'Company details: TODO: add in Operations > Settings';
      slot.classList.toggle('v3-todo', !line);
      slot.hidden = false;
    }
  };

  // Header: "Log in" for visitors; "My dashboard" once a valid session exists. Fails quietly.
  const account = () => {
    const links = document.querySelectorAll('[data-account-link]');
    if (!links.length || !window.fetch) return;
    fetch('/api/session', { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data || !data.user) return;
        for (const link of links) { link.href = '/dashboard'; link.textContent = 'My dashboard'; }
        // Already signed in: the "Create account" prompts have nothing to offer.
        for (const item of document.querySelectorAll('[data-signup-link]')) item.remove();
      })
      .catch(() => {});
  };
  // After sign-out the server sends people to /?signed_out=1: show a short notice, then tidy the address.
  const signedOut = () => {
    const params = new URLSearchParams(location.search);
    if (params.get('signed_out') !== '1') return;
    params.delete('signed_out');
    const rest = params.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    let left = false; // "Leave for now" in the dashboard logs them out too (customer-details.js)
    try { left = sessionStorage.getItem('left-for-now') === '1'; sessionStorage.removeItem('left-for-now'); } catch {}
    const note = document.createElement('div');
    note.className = 'v3-notice';
    note.setAttribute('role', 'status');
    const text = document.createElement('p');
    text.textContent = left ? 'You left for now. Your account waits for you.' : 'You’re logged out.';
    const again = document.createElement('a');
    again.href = '/login';
    again.className = 'gh-text-link';
    again.textContent = 'Log in again';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'v3-notice-close';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    close.addEventListener('click', () => note.remove());
    note.append(text, again, close);
    (document.querySelector('main') || document.body).prepend(note);
    setTimeout(() => note.remove(), 12000);
  };
  const start = () => { run(); signedOut(); account(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
// Mobile menu: a sheet under the header with a dim backdrop. Closes on backdrop tap, Esc or a link tap;
// the page behind does not scroll and Tab stays inside the open menu.
(() => {
  'use strict';
  const ready = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : fn());
  ready(() => {
    for (const menu of document.querySelectorAll('.gh-mobile-nav')) {
      const summary = menu.querySelector('summary');
      const close = (focus) => { if (!menu.open) return; menu.open = false; if (focus) summary.focus(); };
      menu.addEventListener('toggle', () => {
        document.documentElement.classList.toggle('gh-menu-open', menu.open);
        summary.setAttribute('aria-label', menu.open ? 'Close menu' : 'Menu');
        summary.setAttribute('aria-expanded', String(menu.open));
      });
      summary.setAttribute('aria-expanded', 'false');
      document.addEventListener('keydown', (event) => { if (menu.open && event.key === 'Escape') { event.preventDefault(); close(true); } });
      menu.addEventListener('keydown', (event) => {
        if (!menu.open) return;
        if (event.key !== 'Tab') return;
        const items = [summary, ...menu.querySelectorAll('nav a:not([hidden])')];
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      });
      menu.querySelectorAll('nav a').forEach((link) => link.addEventListener('click', () => close(false)));
      document.addEventListener('click', (event) => { if (menu.open && !menu.contains(event.target)) close(false); });
      matchMedia('(min-width: 981px)').addEventListener('change', (event) => { if (event.matches) close(false); });
    }
  });
})();
