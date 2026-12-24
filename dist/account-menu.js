// Menus for signed-in pages (customer dashboard and staff Operations).
// A button with aria-haspopup="menu" and aria-controls opens its menu. Esc closes it and returns focus,
// a click outside closes it, arrow keys, Home and End move between items. Works for menus added later
// (the "More actions" menu on each role row) because every listener is delegated to the document.
// Sign out clears dashboard data kept in this browser, and a page restored from the back/forward cache
// checks the session again so a signed-out visitor never sees the dashboard.
(() => {
  'use strict';
  const openButtons = new Set();
  const menuOf = (button) => document.getElementById(button.getAttribute('aria-controls'));
  const itemsOf = (menu) => [...menu.querySelectorAll('[role="menuitem"]')].filter((item) => !item.closest('[hidden]') && !item.disabled);

  // An open menu lies in the top layer of the page, under the right edge of its button: inside the frosted bar its own glass would have
  // nothing behind it to blur. A browser without a top layer shows it where it stands in the page.
  function place(button) {
    const at = button.getBoundingClientRect();
    const menu = menuOf(button);
    menu.style.setProperty('--x', Math.max(12, document.documentElement.clientWidth - at.right) + 'px');
    menu.style.setProperty('--y', at.bottom + 8 + 'px');
  }
  addEventListener('resize', () => openButtons.forEach(place));

  function close(button, returnFocus) {
    const menu = menuOf(button);
    if (menu) menu.hidden = true;
    if (menu?.matches('[popover]')) menu.hidePopover();
    button.setAttribute('aria-expanded', 'false');
    openButtons.delete(button);
    document.body.classList.toggle('gh-menu-open', openButtons.size > 0);
    if (returnFocus) button.focus();
  }
  function closeAll(except) { for (const button of [...openButtons]) if (button !== except) close(button, false); }
  function open(button, focusItem = 'first') {
    const menu = menuOf(button);
    if (!menu) return;
    closeAll(button);
    // The menu header repeats who is signed in (the chip hides the text on small screens).
    for (const [target, source] of [['[data-menu-name]', '[data-account-name]'], ['[data-menu-email]', '[data-account-email]']]) {
      const slot = menu.querySelector(target);
      if (slot) slot.textContent = (document.querySelector(source)?.textContent || '').trim();
    }
    menu.hidden = false;
    if (menu.showPopover) {
      place(button);
      menu.setAttribute('popover', 'manual');
      menu.showPopover();
    }
    button.setAttribute('aria-expanded', 'true');
    openButtons.add(button);
    document.body.classList.toggle('gh-menu-open', true);
    const items = itemsOf(menu);
    (focusItem === 'last' ? items.at(-1) : items[0])?.focus();
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[aria-haspopup="menu"][aria-controls]');
    if (button) {
      event.preventDefault();
      if (button.getAttribute('aria-expanded') === 'true') close(button, false); else open(button);
      return;
    }
    const item = event.target.closest('[role="menuitem"]');
    if (item) {
      // Theme switching keeps the menu open so the change is visible; everything else closes it.
      if (!item.hasAttribute('data-theme-toggle')) closeAll();
      return;
    }
    for (const button of [...openButtons]) if (!menuOf(button)?.contains(event.target)) close(button, false);
  });

  document.addEventListener('keydown', (event) => {
    const button = event.target.closest?.('[aria-haspopup="menu"][aria-controls]');
    if (button && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      open(button, event.key === 'ArrowUp' ? 'last' : 'first');
      return;
    }
    const owner = [...openButtons].find((candidate) => menuOf(candidate)?.contains(event.target)) || (event.key === 'Escape' ? [...openButtons].at(-1) : null);
    if (!owner) return;
    const items = itemsOf(menuOf(owner));
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); close(owner, true); }
    else if (event.key === 'Tab') close(owner, false);
    else if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length]?.focus(); }
    else if (event.key === 'Home') { event.preventDefault(); items[0]?.focus(); }
    else if (event.key === 'End') { event.preventDefault(); items.at(-1)?.focus(); }
  });

  // Sign out: forget dashboard state on this device (seen markers, filters, tabs, saved views, paused state) and any
  // unfinished fit-check answers. The theme choice stays.
  function clearDashboardData() {
    try { for (const key of Object.keys(localStorage)) if (/^gh-(seen-|cc-|fit-)/.test(key)) localStorage.removeItem(key); } catch {}
    try { for (const key of Object.keys(sessionStorage)) if (/^gh-/.test(key)) sessionStorage.removeItem(key); } catch {}
  }
  document.addEventListener('submit', (event) => {
    if (/\/api\/auth\/sign-out$/.test(event.target.getAttribute('action') || '')) clearDashboardData();
  }, true);

  // A page shown again from the back/forward cache re-checks the session and leaves if it has ended.
  async function recheck() {
    try {
      const response = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      const { user } = await response.json();
      if (!user) { clearDashboardData(); location.replace('/login'); }
    } catch {}
  }
  addEventListener('pageshow', (event) => { if (event.persisted) { closeAll(); recheck(); } });
  if (document.body?.hasAttribute('data-session-guard')) recheck();
  else document.addEventListener('DOMContentLoaded', () => { if (document.body.hasAttribute('data-session-guard')) recheck(); });
})();
