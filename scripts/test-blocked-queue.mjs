// Run from the repository root with Node 24 and Playwright installed.
// All browser traffic is intercepted. No server, credentials or external requests.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  for (const role of ['staff', 'owner']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const moves = [];
    const states = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'];
    const items = states.map((state, i) => ({ state, matchId: 'demo-' + i, customer: 'Fictional Tester',
      role: 'Designer', company: 'Example', blocked: 'Service paused', waitedHours: 1 }));
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://queue.invalid') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div class="s-view is-active"><div id="aq-root"></div></div>' });
      if (/^\/[a-z0-9-]+\.js$/.test(url.pathname)) {
        return route.fulfill({ contentType: 'text/javascript', body: await readFile('dist' + url.pathname) });
      }
      if (url.pathname === '/api/staff/apply-queue' && request.method() === 'GET') {
        return route.fulfill({ json: { items, counts: {} } });
      }
      if (request.method() === 'POST') {
        moves.push([url.pathname, request.postDataJSON()]);
        return route.fulfill({ json: { ok: true } });
      }
      return route.abort();
    });
    await page.goto('https://queue.invalid/');
    await page.evaluate(async role => {
      await import('/staff-apply-queue.js');
      (await import('/staff-crm-kit.js')).staffReady({ role, email: role + '@example.invalid', can: ['ops'] });
    }, role);
    await page.locator('.aq-blocked').waitFor();
    for (const [i, state] of states.entries()) {
      await page.locator('.aq-chips button[aria-pressed]').nth(i).click();
      assert.equal(await page.locator('.aq-row').getAttribute('data-match'), 'demo-' + i);
      // Nobody works on a closed role, so what stops the team is not on it. An owner closes every other one, also a role nobody can approve.
      assert.deepEqual(await page.locator('.aq-blocked').allInnerTexts(), state === 'closed' ? [] : ['Service paused'], state);
      assert.deepEqual(await page.locator('.aq-actions button').allTextContents(), role === 'owner' && state !== 'closed' ? ['Close'] : [], role + ' ' + state);
    }
    if (role === 'owner') {
      await page.locator('.aq-chips button[aria-pressed]').nth(2).click();
      page.once('dialog', dialog => dialog.dismiss());
      await page.locator('.aq-actions button').click();
      assert.deepEqual(moves, []);
      page.once('dialog', dialog => dialog.accept());
      await page.locator('.aq-actions button').click();
      await page.getByText('Role closed.', { exact: true }).waitFor();
      assert.deepEqual(moves, [['/api/staff/apply-queue/demo-2/move', { to: 'closed' }]]);
    } else assert.deepEqual(moves, []);
    console.log('PASS blocked queue:', role);
    await page.close();
  }
} finally {
  await browser.close();
}
