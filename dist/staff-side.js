// The menu of Operations (staff.html, staff-premium.css): the pages at the left, open with their names or minimized to icons, as in HubSpot,
// Pipedrive and Linear, or behind a round button that stands where the person put it (staff-menu.js). Phones and very low screens have no room at
// the side, so there it is always the button. Both choices are remembered on this device; until someone chooses, tablet widths start minimized.
// This runs in the page head, so a menu never shows in the wrong place first. It also keeps the menu just under the top bar, whose height
// changes as the page scrolls. Presentation only.
(() => {
  'use strict';

  const CHOICE = 'gh-staff-side', PLACE = 'gh-menu-button', LOOK = 'gh-staff-colour', DAILY = 'gh-staff-daily'; // "open", "min" or "float"; "right 0.97": the side, and how far down
  const root = document.documentElement;
  const narrow = matchMedia('(max-width: 1023px)');
  const small = matchMedia('(max-width: 720px), (max-height: 560px)');
  const kept = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
  let choice = kept(CHOICE), place = kept(PLACE);

  function apply() {
    const away = small.matches || choice === 'float';
    root.classList.toggle('s-side-off', away);
    root.classList.toggle('s-side-min', !away && (choice === 'min' || (choice !== 'open' && narrow.matches)));
    const [side, down] = (place || 'right 0.97').split(' ');
    root.classList.toggle('s-menu-left', side === 'left');
    root.style.setProperty('--menu-at', String(Math.min(1, Math.max(0, Number(down) || 0))));
    show();
  }
  // Away from the side, the menu is a panel that the round button opens (popover), with the same links.
  function show() {
    const menu = document.getElementById('staff-side');
    if (!menu) return;
    const away = root.classList.contains('s-side-off');
    if (away !== menu.hasAttribute('popover')) {
      if (away) menu.setAttribute('popover', ''); else menu.removeAttribute('popover');
      menu.classList.toggle('g-float', away);
      setTimeout(() => dispatchEvent(new Event('resize')), 260); // the mark under the open page measures again (dash-premium.js)
    }
    const min = root.classList.contains('s-side-min');
    document.querySelector('#staff-side-toggle .s-tab-name').textContent = min ? 'Expand menu' : 'Collapse menu';
    // Icons alone say their name beside them (dash-detail.js). It stands outside the menu, which cuts off what is wider than it is.
    document.getElementById('staff-side-arrange').toggleAttribute('data-tip-side', min);
    for (const entry of menu.querySelectorAll('.s-tabs > a, .s-side-toggle')) {
      if (min) entry.setAttribute('data-tip', entry.querySelector('.s-tab-name').textContent.trim()); else entry.removeAttribute('data-tip');
      entry.toggleAttribute('data-tip-side', min);
    }
  }
  // The colour of Operations (Settings > Colour, staff-colours.js; the colours themselves are in staff-look.css). Every day of the week has its own,
  // from Sunday on, unless the person turned that off: then it is the one they chose. Blue is the standard, so it needs no name on the page.
  const WEEK = ['ruby', 'blue', 'green', 'purple', 'rose', 'gold', 'silver'];
  function colour() {
    const name = kept(DAILY) === 'off' ? kept(LOOK) : WEEK[new Date().getDay()];
    const look = WEEK.includes(name) && name !== 'blue' ? name : null;
    if ((root.dataset.look || null) !== look) { if (look) root.dataset.look = look; else delete root.dataset.look; }
  }
  colour();
  setInterval(colour, 60000); // a page that stays open past midnight
  document.addEventListener('visibilitychange', () => { if (!document.hidden) colour(); });
  apply();
  narrow.addEventListener('change', apply);
  small.addEventListener('change', apply);
  // staff-menu.js: { choice } or { place }; staff-colours.js: { colour } or { daily }.
  addEventListener('gh:menu', ({ detail }) => {
    if (detail.daily) keep(DAILY, detail.daily);
    if (detail.colour) keep(LOOK, detail.colour);
    if (detail.daily || detail.colour) return colour();
    if (detail.choice) keep(CHOICE, choice = detail.choice);
    if (detail.place) keep(PLACE, place = detail.place);
    apply();
  });
  // Another tab of this site changed it.
  addEventListener('storage', (event) => {
    if (event.key === CHOICE) choice = event.newValue;
    else if (event.key === PLACE) place = event.newValue;
    else if (event.key === LOOK || event.key === DAILY) return colour();
    else return;
    apply();
  });

  document.addEventListener('DOMContentLoaded', () => {
    show();
    const top = document.querySelector('.c-top');
    if (top && 'ResizeObserver' in window) {
      new ResizeObserver(() => root.style.setProperty('--s-top-h', top.offsetHeight + 'px')).observe(top);
    }
    // On a low screen the pages scroll. Keep the open one in sight.
    const nav = document.getElementById('staff-tabs');
    const reveal = () => {
      const open = nav.querySelector('a[aria-current]');
      if (!open || nav.scrollHeight <= nav.clientHeight) return;
      nav.scrollTop = Math.min(Math.max(nav.scrollTop, open.offsetTop + open.offsetHeight + 6 - nav.clientHeight), open.offsetTop - 6);
    };
    new MutationObserver(reveal).observe(nav, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'hidden'] });
    document.getElementById('staff-side-toggle').addEventListener('click', () => {
      keep(CHOICE, choice = root.classList.contains('s-side-min') ? 'open' : 'min');
      apply();
      setTimeout(() => dispatchEvent(new Event('resize')), 260);
    });
  });
})();
