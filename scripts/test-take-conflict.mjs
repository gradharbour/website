// Run from the repository root with Node 24 and Playwright installed.
// All browser traffic is intercepted. No server, credentials or external requests.
// Two staff take the same role: the second Take fails with a 409. The row must reload and stop offering Take.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  let taken = false;
  let gets = 0;
  const item = () => ({ state: 'needs-person', matchId: 'demo-1', customer: 'Fictional Tester', role: 'Designer', company: 'Example',
    postingOpen: true, waitedHours: 1, takenBy: taken ? 'other@example.invalid' : null });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== 'https://queue.invalid') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div class="s-view is-active"><div id="aq-root"></div></div>' });
    if (/^\/[a-z0-9-]+\.js$/.test(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: await readFile('dist' + url.pathname) });
    if (url.pathname === '/api/staff/apply-queue' && request.method() === 'GET') {
      gets += 1;
      return route.fulfill({ json: { items: [item()], counts: { 'needs-person': 1 } } });
    }
    if (url.pathname === '/api/staff/apply-queue/demo-1/take' && request.method() === 'POST') {
      taken = true; // the other person got there first
      return route.fulfill({ status: 409, json: { error: 'other@example.invalid is working on this role.' } });
    }
    return route.abort();
  });
  await page.goto('https://queue.invalid/');
  await page.evaluate(async () => {
    await import('/staff-apply-queue.js');
    (await import('/staff-crm-kit.js')).staffReady({ role: 'admin', email: 'me@example.invalid', can: ['ops'] });
  });
  await page.getByRole('button', { name: 'Take', exact: true }).click();
  await page.locator('.aq-status[data-error]').waitFor();
  assert.equal(await page.locator('.aq-status').innerText(), 'other@example.invalid is working on this role.', 'the message stays');
  await page.locator('.aq-row').getByText('Taken by other@example.invalid', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Take', exact: true }).count(), 0, 'no Take after a lost race');
  assert.equal(gets, 2, 'the queue was reloaded once after the failed take');
  console.log('PASS take conflict reloads the row');
  await page.close();
} finally {
  await browser.close();
}
