// Operations side menu (staff.html, staff-premium.css): the tabs on the left, open with their names or minimized to
// icons, as in HubSpot, Pipedrive and Linear. The choice is remembered on this device; until someone chooses, tablet
// widths start minimized. This runs in the page head, so a minimized menu never flashes open. It also keeps the menu
// just under the top bar, whose height changes as the page scrolls. Presentation only.
(() => {
  'use strict';

  const key = 'gh-staff-side';
  const root = document.documentElement;
  const narrow = matchMedia('(max-width: 1023px)');
  const choice = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const apply = (saved = choice()) => root.classList.toggle('s-side-min', saved === 'min' || (saved !== 'open' && narrow.matches));
  apply();

  document.addEventListener('DOMContentLoaded', () => {
    const top = document.querySelector('.c-top');
    if (top && 'ResizeObserver' in window) {
      new ResizeObserver(() => root.style.setProperty('--s-top-h', top.offsetHeight + 'px')).observe(top);
    }
    // Phones and short screens: the tabs are one row that scrolls sideways. Keep the open tab in view.
    const nav = document.getElementById('staff-tabs');
    let jumped = false;
    const reveal = () => {
      const open = nav.querySelector('a[aria-current]');
      if (!open || nav.scrollWidth <= nav.clientWidth) return;
      const left = Math.max(0, open.offsetLeft - (nav.clientWidth - open.offsetWidth) / 2);
      const calm = !jumped || matchMedia('(prefers-reduced-motion: reduce)').matches;
      nav.scrollTo({ left, behavior: calm ? 'auto' : 'smooth' });
      jumped = true;
    };
    if (nav) new MutationObserver(reveal).observe(nav, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'hidden'] });
    const toggle = document.getElementById('staff-side-toggle');
    if (!toggle) return;
    const name = toggle.querySelector('.s-tab-name');
    const show = () => {
      const small = root.classList.contains('s-side-min');
      name.textContent = small ? 'Expand menu' : 'Collapse menu';
    };
    show();
    narrow.addEventListener('change', () => { apply(); show(); });
    toggle.addEventListener('click', () => {
      const small = !root.classList.contains('s-side-min');
      root.classList.toggle('s-side-min', small);
      try { localStorage.setItem(key, small ? 'min' : 'open'); } catch { /* private mode */ }
      show();
      // The sliding highlight under the open tab (dash-premium.js) measures the tabs again at the new width.
      setTimeout(() => dispatchEvent(new Event('resize')), 260);
    });
    // Another tab of this site changed the choice.
    addEventListener('storage', (event) => {
      if (event.key !== key) return;
      apply(event.newValue);
      show();
    });
  });
})();
