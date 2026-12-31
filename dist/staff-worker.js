// Alerts on a phone, tablet or computer of the team (staff-phone.js, server/push.mjs). An alert comes without any words. This asks the server what it
// is about, with the log-in of the person whose device it is, and shows it. No customer is named: it can stand on a locked screen.
const WORDS = { ask: ['asks something', 'Open it and answer.'], you: ['needs a person', 'Open it and see the form live.'], ready: ['is filled in', 'Read it, then press Submit.'], last: ['is filled in', 'Read it, do the human check, then press Submit.'] };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function tell() {
  let now = null;
  try {
    const answer = await fetch('/api/staff/window/next', { cache: 'no-store' });
    if (answer.ok) now = await answer.json();
  } catch { /* no connection: the plain words */ }
  const kind = now?.state === 'ready' && now.reason === 'captcha' ? 'last' : now?.state;
  const [title, body] = !now ? ['A form waits for a person', 'Log in to GradHarbour to see it.']
    : !now.count ? ['Alerts work on this device', 'No form waits just now.']
      : now.count > 1 ? [now.count + ' forms wait for a person', 'The first one: ' + now.company]
        : [now.company + ' ' + WORDS[kind][0], WORDS[kind][1]];
  await self.registration.showNotification(title, { body, tag: 'forms', renotify: true, icon: '/favicon-192.png', data: { url: '/staff/app#' + (now?.id ? 'form/' + now.id : 'turn') } });
}
self.addEventListener('push', (event) => event.waitUntil(tell()));

// The ApplyJet app opens the form (staff-app.js). Where it is open already it comes to the front; a page of Operations stays as it is, somebody may be writing there.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(event.notification.data.url, self.location.origin).href;
    const open = (await self.clients.matchAll({ type: 'window' })).find((page) => new URL(page.url).pathname === '/staff/app');
    if (!open) return self.clients.openWindow(url);
    await open.focus();
    return open.navigate(url);
  })());
});
