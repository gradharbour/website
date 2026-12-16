(() => {
  'use strict';

  // The visitor's pick with the toggle wins (kept in localStorage). With nothing picked, the page follows the phone or
  // computer setting, and follows it when it changes. The browser bar colour (theme-color) matches: Apple grey or black.
  const key = 'hirebridge-theme';
  const barColour = { light: '#f2f2f7', dark: '#000000' };
  const device = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  let chosen;
  try { chosen = localStorage.getItem(key); } catch {}
  if (chosen !== 'light' && chosen !== 'dark') chosen = null;

  const root = document.documentElement;
  const controls = [];

  function applyTheme() {
    const theme = chosen || (device?.matches ? 'dark' : 'light');
    const next = theme === 'dark' ? 'Light' : 'Dark';
    root.dataset.theme = theme;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('content', barColour[theme]);
    for (const button of controls) {
      button.querySelector('.theme-label').textContent = next;
      button.setAttribute('aria-label', `Switch to ${next.toLowerCase()} mode`);
    }
  }

  applyTheme();
  device?.addEventListener?.('change', () => { if (!chosen) applyTheme(); });
  window.addEventListener('storage', (event) => {
    if (event.key !== key) return;
    chosen = event.newValue === 'dark' || event.newValue === 'light' ? event.newValue : null;
    applyTheme();
  });
  document.addEventListener('DOMContentLoaded', () => {
    controls.push(...document.querySelectorAll('[data-theme-toggle]'));
    applyTheme();
    for (const button of controls) {
      button.hidden = false;
      button.addEventListener('click', () => {
        const flip = () => {
          chosen = root.dataset.theme === 'dark' ? 'light' : 'dark';
          try { localStorage.setItem(key, chosen); } catch {}
          applyTheme();
        };
        // Light and dark cross-fade instead of flashing; instant where unsupported or with reduced motion.
        if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(flip);
        else flip();
      });
    }
  });
})();
