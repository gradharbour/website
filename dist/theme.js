(() => {
  'use strict';

  // Every page starts light. It turns dark only when the visitor picks dark with the toggle (kept in localStorage);
  // the device's own dark setting is not followed.
  const key = 'hirebridge-theme';
  let chosen;
  try { chosen = localStorage.getItem(key); } catch {}
  if (chosen !== 'light' && chosen !== 'dark') chosen = null;

  const root = document.documentElement;
  const controls = [];

  function applyTheme() {
    const theme = chosen || 'light';
    const next = theme === 'dark' ? 'Light' : 'Dark';
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101b17' : '#fffdf7');
    for (const button of controls) {
      button.querySelector('.theme-label').textContent = next;
      button.setAttribute('aria-label', `Switch to ${next.toLowerCase()} mode`);
    }
  }

  applyTheme();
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
