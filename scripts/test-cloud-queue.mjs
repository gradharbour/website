// Cloud apply controls in Operations > Apply queue on a phone screen (#63). Run from the repository root with Node 24 and
// Playwright installed. All browser traffic is intercepted. No server, credentials or external requests; nothing is submitted.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const HOLDER = 'holder@example.invalid';
const items = [
  { matchId: 'm-paused', state: 'needs-person', takenBy: HOLDER },
  { matchId: 'm-review', state: 'needs-person', takenBy: HOLDER },
  { matchId: 'm-start', state: 'ready-to-apply', takenBy: HOLDER },
  { matchId: 'm-other', state: 'needs-person', takenBy: 'mate@example.invalid' },
].map((item) => ({ customer: 'Fictional Tester', role: 'Designer', company: 'Example', waitedHours: 2, ...item }));
const sessions = {
  'm-paused': { session: { state: 'paused', pauseReason: 'sign-in' }, liveUrl: 'https://live.example.invalid/m-paused' },
  'm-review': { session: { state: 'review', route: 'portal' }, liveUrl: 'https://live.example.invalid/m-review' },
  'm-start': { session: { state: 'closed' }, liveUrl: null },
  'm-other': { session: { state: 'paused' }, liveUrl: 'https://live.example.invalid/m-other' },
};

async function open(browser, role, email, hash = '') {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const log = { reads: [], posts: [] };
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== 'https://queue.invalid') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div class="s-view is-active"><div id="aq-root"></div></div>' });
    if (/^\/[a-z0-9-]+\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: await readFile('dist' + url.pathname) });
    if (url.pathname === '/api/staff/apply-queue' && request.method() === 'GET') return route.fulfill({ json: { items, counts: {} } });
    const cloud = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/cloud(?:\/([a-z]+))?$/);
    if (cloud && request.method() === 'GET') { log.reads.push(cloud[1]); return route.fulfill({ json: sessions[cloud[1]] }); }
    if (cloud && request.method() === 'POST') {
      log.posts.push(cloud[1] + ' ' + cloud[2]);
      if (cloud[2] === 'start') return route.fulfill({ status: 503, json: { error: 'Cloud applying is switched off.' } });
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found.' } });
  });
  await page.goto('https://queue.invalid/' + hash);
  await page.evaluate(async ({ role, email }) => {
    await import('/staff-apply-queue.js');
    (await import('/staff-crm-kit.js')).staffReady({ role, email, can: ['ops'] });
  }, { role, email });
  await page.locator('.aq-row').first().waitFor();
  return { page, log };
}
const row = (page, id) => page.locator(`.aq-row[data-match="${id}"]`);
const cloudButtons = (page, id) => row(page, id).locator('.aq-cloud button').allTextContents();

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  // The named holder of the take.
  const { page, log } = await open(browser, 'staff', HOLDER);
  assert.deepEqual(log.reads.sort(), ['m-paused', 'm-review', 'm-start'], 'reads only the sessions of roles this person holds');

  // Paused at a sign-in: continue after doing the human step, or close; the live view opens in a new tab.
  assert.deepEqual(await cloudButtons(page, 'm-paused'), ['Done, continue', 'Close session']);
  assert.match(await row(page, 'm-paused').locator('.aq-cloud-state').innerText(), /^Cloud session: Waiting for a person/);
  const live = row(page, 'm-paused').getByRole('link', { name: 'Open live view' });
  assert.equal(await live.getAttribute('href'), 'https://live.example.invalid/m-paused');
  assert.equal(await live.getAttribute('target'), '_blank');
  assert.match(await live.getAttribute('rel'), /noopener/);
  await row(page, 'm-paused').getByRole('button', { name: 'Done, continue' }).click();
  await page.getByText('Continuing in the cloud.', { exact: true }).waitFor();
  assert.deepEqual(log.posts, ['m-paused continue']);

  // Ready to submit: Approve asks first; cancelling sends nothing.
  assert.deepEqual(await cloudButtons(page, 'm-review'), ['Approve and submit', 'Close session']);
  page.once('dialog', (dialog) => dialog.dismiss());
  await row(page, 'm-review').getByRole('button', { name: 'Approve and submit' }).click();
  assert.deepEqual(log.posts, ['m-paused continue'], 'a cancelled approval sends nothing');
  page.once('dialog', (dialog) => dialog.accept());
  await row(page, 'm-review').getByRole('button', { name: 'Approve and submit' }).click();
  await page.getByText('Approved. The application is being submitted.', { exact: true }).waitFor();
  assert.deepEqual(log.posts, ['m-paused continue', 'm-review approve']);

  // Close session (reject) asks first too; it is named apart from the role's own Close.
  page.once('dialog', (dialog) => dialog.accept());
  await row(page, 'm-review').getByRole('button', { name: 'Close session' }).click();
  await page.getByText('Cloud session closed.', { exact: true }).waitFor();
  assert.deepEqual(log.posts.at(-1), 'm-review close');

  // Another person's take: no cloud panel, no session read.
  assert.equal(await row(page, 'm-other').locator('.aq-cloud').count(), 0, 'other staff see no cloud controls');

  // A closed session on a ready role offers Start again; the server's refusal shows in the status line.
  await page.locator('.aq-chips button[data-state="ready-to-apply"]').click();
  assert.equal(await row(page, 'm-start').locator('.aq-cloud').count(), 0, 'no session, no panel: Start is one of the role\'s own choices');
  assert.equal(await row(page, 'm-start').getByRole('link', { name: 'Open live view' }).count(), 0, 'no live view for a closed session');
  await row(page, 'm-start').getByRole('button', { name: 'Start in the cloud' }).click();
  await page.getByText('Cloud applying is switched off.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll at 390 px');
  console.log('PASS cloud queue: holder');
  await page.close();

  // The owner opens the phone link to someone else's take: that role is marked and its live view and controls show.
  const owner = await open(browser, 'owner', 'owner@example.invalid', '#apply-queue?match=m-other');
  assert.deepEqual(owner.log.reads, ['m-other'], 'the owner reads only the linked session');
  assert.equal(await owner.page.locator('.aq-row.is-focus').getAttribute('data-match'), 'm-other');
  assert.deepEqual(await cloudButtons(owner.page, 'm-other'), ['Done, continue', 'Close session']);
  assert.equal(await row(owner.page, 'm-other').getByRole('link', { name: 'Open live view' }).getAttribute('href'), 'https://live.example.invalid/m-other');
  assert.equal(await row(owner.page, 'm-paused').locator('.aq-cloud').count(), 0, 'the owner sees no panel for roles they were not linked to');
  console.log('PASS cloud queue: owner phone link');
  await owner.page.close();

  // Other staff with no take: nothing to press anywhere.
  const mate = await open(browser, 'staff', 'third@example.invalid');
  assert.deepEqual(mate.log.reads, [], 'no session is read for a person who holds nothing');
  assert.equal(await mate.page.locator('.aq-cloud').count(), 0);
  console.log('PASS cloud queue: other staff');
  await mate.page.close();
} finally {
  await browser.close();
}
