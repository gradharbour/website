// The colour of the dashboards (dash-colours.css has the colours, dash-colour-pick.js the choice). Every day of the week has its own, from Sunday
// on, unless the person turned that off: then it is the one they chose. It is kept on this device, like dark mode, and nothing is sent to the
// server. This runs in the page head, so a page never shows in another colour first. Blue is the standard and needs no name on the page.
(() => {
  'use strict';
  const COLOUR = 'gh-colour', DAILY = 'gh-colour-daily';
  const WEEK = ['ruby', 'blue', 'green', 'purple', 'rose', 'gold', 'silver'];
  const root = document.documentElement;
  const kept = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
  function paint() {
    const name = kept(DAILY) === 'off' ? kept(COLOUR) : WEEK[new Date().getDay()];
    const look = WEEK.includes(name) && name !== 'blue' ? name : null;
    if ((root.dataset.look || null) !== look) { if (look) root.dataset.look = look; else delete root.dataset.look; }
  }
  paint();
  setInterval(paint, 60000); // a page that stays open past midnight
  document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(); });
  addEventListener('gh:colour', ({ detail }) => { keep(DAILY, detail.daily); if (detail.colour) keep(COLOUR, detail.colour); paint(); });
  addEventListener('storage', (event) => { if (!event.key || event.key === COLOUR || event.key === DAILY) paint(); }); // another tab changed it
})();
