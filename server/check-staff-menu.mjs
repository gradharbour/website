import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The menu of Operations in a real Chrome (dist/staff-menu.js, PUT /api/staff/work/menu): each person puts its pages in their own order, by
// dragging them or with buttons, and the order comes with them to every device. On a phone the menu is a round button that is dragged to where
// the thumb is; a computer can have it too. Fictional example.com people.
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { return this.read().results[0] || null; }
  all() { return this.read(); }
  run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32),
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin };
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [olga, anna, bea, cara] = ['olga', 'anna', 'bea', 'cara'].map(person);
const at = new Date().toISOString();
for (const [email, role] of [['anna@example.com', 'admin'], ['bea@example.com', 'bookings']]) sql.prepare('INSERT INTO booking_access (email, enabled, role, updated_at) VALUES (?, 1, ?, ?)').run(email, role, at);
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('cara', 'cara@example.com', ?)").run(at);
for (const id of ['one', 'two']) sql.prepare("INSERT INTO staff_tasks (id, title, status, priority, created_by, assignee_email, created_at, updated_at) VALUES (?, ?, 'todo', 'normal', 'olga@example.com', 'olga@example.com', ?, ?)").run(id, 'Task ' + id, at, at);

const MENU = '/api/staff/work/menu';
async function call(who, path, { method = 'GET', data, status = 200 } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...who, 'CF-Connecting-IP': '192.0.2.9', ...(data === undefined ? {} : { 'content-type': 'application/json' }) }, body: data === undefined ? undefined : JSON.stringify(data) }), env);
  const answer = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(data) + ' ' + JSON.stringify(answer).slice(0, 200));
  return answer;
}
const save = (who, pages, status = 200) => call(who, MENU, { method: 'PUT', data: { pages }, status });
const menuOf = async (who) => (await call(who, '/api/session')).user.menu;
const stored = (who) => sql.prepare('SELECT menu FROM staff_people WHERE email = ?').get(who + '@example.com')?.menu ?? null;

// ---------- The server: each person their own order, and only that ----------
{
  assert.equal(await menuOf(anna), null, 'the standard order');
  assert.deepEqual(await save(anna, ['tasks', 'my-work']), { menu: ['tasks', 'my-work'] });
  assert.deepEqual(await menuOf(anna), ['tasks', 'my-work']);
  assert.equal(await menuOf(olga), null, 'nobody else gets it');
  assert.deepEqual(await save(bea, ['messages']), { menu: ['messages'] }, 'every role has a menu');
  assert.equal('menu' in (await call(cara, '/api/session')).user, false, 'a customer hears nothing of it');
  await save(cara, ['tasks'], 403);
  await save({}, ['tasks'], 401);
  for (const pages of [[], 'tasks', {}, undefined, 7, [7], [''], ['tasks', 'tasks'], ['Tasks'], ['<b>'], ['a,b'], ['-a'], ['a'.repeat(31)], Array.from({ length: 41 }, (item, index) => 'p' + 'abcdefghij'[index % 10].repeat(index % 7 + 1) + 'x'.repeat(index % 3)),
    Array.from({ length: 20 }, (item, index) => 'abcdefghijklmnopqrstuvw' + 'abcdefghijklmnopqrst'[index])]) await save(anna, pages, 422);
  await call(anna, MENU, { method: 'PUT', data: { pages: ['tasks'], email: 'olga@example.com' }, status: 422 });
  for (const method of ['GET', 'POST', 'DELETE']) await call(anna, MENU, { method, ...(method === 'POST' ? { data: { pages: ['tasks'] } } : {}), status: 405 });
  assert.equal(stored('anna'), 'tasks,my-work', 'what was refused changed nothing');
  // The settings of a teammate stand in the same row. An open form of them is not out of date because of a menu, and saving it keeps the menu.
  const form = await call(olga, '/api/staff/work/people/anna@example.com');
  await save(anna, ['my-work', 'tasks']);
  await call(olga, '/api/staff/work/people/anna@example.com', { method: 'PATCH', data: { version: form.version, limit: 10 } });
  assert.deepEqual(await menuOf(anna), ['my-work', 'tasks']);
  assert.deepEqual(await save(anna, null), { menu: null });
  assert.equal(await menuOf(anna), null, 'back to the standard order');
  assert.equal((await call(olga, '/api/staff/work/people/anna@example.com')).limit, 10, 'and the settings stay');
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE '%menu%' OR subject_id LIKE '%/menu%'").get().n, 0, 'the order of a menu is no entry in the activity log');
  sql.exec('DELETE FROM staff_people');
}
console.log('Passed the order of the menu on the server: each person their own, nothing else.');

const browser = await openBrowser('menu of Operations', { worker, env, people: { olga, anna, bea } });
if (!browser) { console.log('menu of Operations: no local Chrome, skipped.'); process.exit(0); }
const LINK = '#staff-tabs a', BUTTON = '#staff-menu-button', ROW = '.d-sheet .s-order li', SAVES = 'PUT ' + MENU;
const GROUPS = { Today: ['my-work', 'today', 'messages', 'tasks', 'whatsapp'], Customers: ['customers', 'pipeline', 'contacts'], Jobs: ['jobs-found', 'apply-queue', 'hiring-contacts'], Company: ['growth', 'workflow', 'team', 'database', 'settings', 'control'] };
const STANDARD = Object.values(GROUPS).flat(), LAST = STANDARD.length - 1;
const heads = (page) => page.run(`Object.fromEntries([...document.querySelectorAll('${LINK}[data-head]:not([hidden])')].map((link) => [link.dataset.head, link.hash.slice(1)]))`);
const BAR = '.s-bar', MORE = '#staff-bar-more';
const inBar = (page) => page.run(`[...document.querySelectorAll('${BAR} a')].map((link) => link.hash.slice(1))`);
const up = (name) => `${ROW} button[aria-label="Move ${name} up"]`;
const order = (page) => page.run(`[...document.querySelectorAll('${LINK}:not([hidden])')].map((link) => link.hash.slice(1))`);
const inSheet = (page) => page.run(`[...document.querySelectorAll('${ROW}')].map((row) => row.dataset.page)`);
// The page before stays until the new one is drawn (staff-views.js): then there is one alone.
const open = async (page) => { await page.until("document.querySelectorAll('.s-view.is-active').length === 1", 'one page alone'); return page.run("document.querySelector('.s-view.is-active').id"); };
const box = (page, css) => page.run(`(({ left, top, right, bottom, width, height }) => ({ left, top, right, bottom, width, height }))(sight(${JSON.stringify(css)}).getBoundingClientRect())`);
const moved = (from, to, list = STANDARD) => { const next = list.filter((page) => page !== from); next.splice(to, 0, from); return next; };
const saved = async (page, who, expected, what) => {
  const end = Date.now() + 10000;
  while (stored(who) !== (expected && expected.join(','))) { assert.ok(Date.now() < end, what + ': ' + stored(who)); await new Promise((resolve) => { setTimeout(resolve, 30); }); }
};
const fits = async (page, what) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, what + ': the page scrolls sideways');
  assert.deepEqual(page.problems, [], what);
};
try {
  // ---------- On a computer: the pages are dragged where they stand ----------
  const page = await browser.open('olga', '/staff');
  await page.sees('#my-work', 'Later');
  assert.deepEqual(await order(page), STANDARD);
  assert.equal(await page.run(`Boolean(sight('${BUTTON}'))`), false, 'the menu stands at the side, so there is no button for it');
  assert.equal(await page.run(`Boolean(sight('${BAR}'))`), false, 'nor the bar of a phone');
  assert.deepEqual(await heads(page), Object.fromEntries(Object.entries(GROUPS).map(([name, pages]) => [name, pages[0]])), 'each group has its name over its first page');
  const step = await page.run(`(() => { const [a, b] = document.querySelectorAll('${LINK}'); return b.offsetTop - a.offsetTop; })()`);
  const way = await page.run(`document.querySelector('${LINK}[href="#today"]').offsetTop - document.querySelector('${LINK}[href="#customers"]').offsetTop`);
  await page.drag(LINK, 'Customers', 0, way);
  assert.deepEqual(await order(page), moved('customers', 1));
  assert.equal(await open(page), 'my-work', 'letting go of a page does not open it');
  assert.deepEqual(await heads(page), {}, 'an order that takes the groups apart has no names of groups');
  await saved(page, 'olga', moved('customers', 1), 'the order after dragging');
  assert.equal(page.requests.filter((text) => text === SAVES).length, 1, 'saved once');
  await page.click(LINK, 'Customers');
  await page.until("document.querySelector('.s-view.is-active').id === 'customers'", 'a press opens the page as before');
  // A hand that shakes: less than 6 px is a press.
  await page.drag(LINK, 'Tasks', 1, 4);
  await page.until("document.querySelector('.s-view.is-active').id === 'tasks'", 'a press that moved a little');
  // Escape while the page is held: nothing has happened.
  await page.drag(LINK, 'Growth', 0, -4 * step, () => page.press('Escape'));
  assert.deepEqual(await order(page), moved('customers', 1), 'Escape takes it back');
  assert.equal(await open(page), 'tasks');
  // The window gets narrow while a page is held, or the button of the mouse is let go where the page does not hear it: nothing has happened.
  const size = (width, height, mobile = false) => page.ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  // Also when it is let go before the page hears of the new shape, as on a computer that has much to do.
  for (const late of [false, true]) {
    if (late) await page.run("globalThis.deaf = (event) => event.stopImmediatePropagation(); addEventListener('resize', deaf, true); 1");
    await page.drag(LINK, 'Growth', 0, -4 * step, async () => { await size(640, 900); await page.sees(MORE); });
    if (late) await page.run("removeEventListener('resize', deaf, true); dispatchEvent(new Event('resize')); 1");
    await size(1280, 900);
    await page.gone(MORE);
    await page.sees(LINK, 'Growth');
    assert.deepEqual(await order(page), moved('customers', 1), 'a window that changes its shape' + (late ? ', heard late' : ''));
  }
  const growth = await box(page, LINK + '[href="#growth"]'), [gx, gy] = [growth.left + 40, growth.top + 10], mouse = (type, y, buttons) => page.ask('Input.dispatchMouseEvent', { type, x: gx, y, button: 'left', buttons, clickCount: 1 });
  await mouse('mousePressed', gy, 1);
  for (const by of [20, 40, 60, 80]) await page.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gx, y: gy - by, buttons: 0 });
  assert.equal(await page.run("Boolean(document.querySelector('.is-carried'))"), false, 'no button is pressed');
  assert.deepEqual(await order(page), moved('customers', 1), 'no button is pressed');
  await mouse('mouseReleased', gy - 80, 0);
  // An answer says that the order was not saved while the next page is held already: the menu shows what is kept.
  browser.answer('olga', SAVES, 503, { error: 'Try again in a minute.' });
  browser.late('olga', SAVES, 400);
  await page.drag(LINK, 'Team', 0, -step);
  await page.drag(LINK, 'Pipeline', 0, 3 * step, () => page.sees('.d-toast.is-error', 'Try again in a minute.'));
  assert.deepEqual(await order(page), moved('customers', 1), 'what is kept, after a save that failed');
  browser.answer('olga', SAVES);
  browser.late('olga', SAVES);
  page.problems.length = 0; // the browser says in red that the answer was 503
  // The page that stands first is the one that opens first, on this device and on every other.
  await page.drag(LINK, 'Overview', 0, -2 * step - 8);
  await saved(page, 'olga', moved('today', 0, moved('customers', 1)), 'the second order');
  await page.goto('/staff?again');
  await page.sees('#today #cc-firm');
  assert.deepEqual(await order(page), moved('today', 0, moved('customers', 1)), 'after the page was loaded again');
  await fits(page, 'a computer');
  // Folded to icons: the name of a page stands beside its icon, whole, and no neighbour is hidden under it.
  await page.click('#staff-side-toggle', 'Collapse menu');
  await page.until("document.documentElement.classList.contains('s-side-min')", 'the menu folded');
  await page.run(`document.querySelector('${LINK}[href="#hiring-contacts"]').focus()`);
  await page.sees('.d-tip', 'Hiring contacts');
  const [tip, icon] = [await box(page, '.d-tip'), await box(page, LINK + '[href="#hiring-contacts"]')];
  assert.ok(tip.left >= icon.right && tip.right <= 1280 && tip.top < icon.bottom && tip.bottom > icon.top, JSON.stringify([tip, icon]));
  assert.equal(await page.run(`document.querySelector('${LINK}[href="#hiring-contacts"]').hasAttribute('aria-describedby')`), false, 'a screen reader has the name already');
  await page.drag(LINK + '[href="#hiring-contacts"]', undefined, 0, 1.6 * step, async () => {
    assert.equal(await page.run("Boolean(sight('.d-tip'))"), false, 'no name at the old place while the icon is held');
    await page.press('Escape');
  });
  await page.run("document.querySelector('#staff-side-arrange').focus()");
  await page.sees('.d-tip', 'Arrange the menu');
  assert.ok((await box(page, '.d-tip')).left >= (await box(page, '#staff-side-arrange')).right, 'the name of the button beside it');
  assert.equal(await page.run("document.querySelector('#staff-side-arrange').hasAttribute('aria-describedby')"), false, 'its label is read once');
  await page.click('#staff-side-toggle');
  await page.until("!document.documentElement.classList.contains('s-side-min')", 'the menu with its names');
  await page.run(`document.querySelector('${LINK}[href="#pipeline"]').focus()`);
  await page.gone('.d-tip');
  // An order from before a page existed, and from before one was taken away.
  sql.prepare("UPDATE staff_people SET menu = 'tasks,gone,my-work,today,customers' WHERE email = 'olga@example.com'").run();
  await page.goto('/staff');
  await page.until("document.querySelector('.s-view.is-active')?.id === 'tasks'", 'the first page of this order');
  assert.deepEqual(await order(page), ['tasks', 'whatsapp', 'my-work', 'today', 'messages', ...STANDARD.slice(STANDARD.indexOf('customers'))],
    'a page nobody placed stands behind the one it follows in the standard order');

  // ---------- The same in a list, without dragging ----------
  await page.click('#staff-side-arrange');
  await page.sees('.d-sheet h2', 'Arrange the menu');
  await page.click('.d-sheet button', 'Back to the standard order');
  await page.until(`[...document.querySelectorAll('${ROW}')].map((row) => row.dataset.page).join() === '${STANDARD.join()}'`, 'the standard order in the list');
  assert.deepEqual(await order(page), STANDARD, 'and in the menu beside it');
  await saved(page, 'olga', null, 'the standard order');
  await page.click(up('Tasks'));
  await page.until(`document.querySelectorAll('${ROW}')[2].dataset.page === 'tasks'`, 'one place up');
  await page.until("document.activeElement.closest('li')?.dataset.page === 'tasks'", 'the keyboard stays with the page that moves');
  assert.equal(await page.text('.d-sheet [role="status"]'), `Tasks is now number 3 of ${STANDARD.length}.`);
  await page.press('Enter');
  await saved(page, 'olga', moved('tasks', 1), 'two places up');
  assert.equal(await page.run(`document.querySelector('${ROW} [data-by="-1"]').disabled`), true, 'the first page cannot go up');
  const down = await page.run(`(() => { const [a, b] = document.querySelectorAll('${ROW}'); return b.offsetTop - a.offsetTop; })()`);
  await page.drag(ROW + '[data-page="my-work"] .s-grip', undefined, 0, 3 * down);
  await saved(page, 'olga', moved('my-work', 3, moved('tasks', 1)), 'dragged in the list');
  assert.deepEqual(await order(page), await inSheet(page));
  // Held under the end of the list: it scrolls to its end and no further.
  const tall = await page.run("document.querySelector('.d-sheet').scrollHeight");
  await page.drag(ROW + '[data-page="settings"] .s-grip', undefined, 0, 900, async () => {
    await page.until("(({ scrollTop, clientHeight, scrollHeight }) => scrollTop + clientHeight > scrollHeight - 4)(document.querySelector('.d-sheet'))", 'the end of the list');
    await page.run('new Promise((done) => { setTimeout(done, 400); })');
    assert.ok(await page.run("document.querySelector('.d-sheet').scrollHeight") <= tall + 2, 'the list grew while a page was held at its end');
    await page.press('Escape');
  });
  assert.deepEqual(await inSheet(page), moved('my-work', 3, moved('tasks', 1)));
  // A save that fails: the order that is kept comes back, with the reason.
  browser.answer('olga', SAVES, 503, { error: 'Try again in a minute.' });
  await page.click(up('Team'));
  await page.sees('.d-toast.is-error', 'Try again in a minute.');
  await page.until(`document.querySelectorAll('${ROW}')[13].dataset.page === 'team'`, 'the kept order in the list');
  assert.deepEqual(await order(page), moved('my-work', 3, moved('tasks', 1)));
  // The same while the next page is held in the list: the list is drawn again under the hand.
  browser.late('olga', SAVES, 400);
  await page.gone('.d-toast.is-error');
  await page.click(up('Team'));
  await page.drag(ROW + '[data-page="workflow"] .s-grip', undefined, 0, -down, () => page.sees('.d-toast.is-error', 'Try again in a minute.'));
  assert.deepEqual(await inSheet(page), moved('my-work', 3, moved('tasks', 1)));
  assert.deepEqual(await order(page), await inSheet(page));
  browser.late('olga', SAVES);
  browser.answer('olga', SAVES);
  page.problems.length = 0; // the browser says in red that the answer was 503
  // The first answer is slow and more is moved meanwhile: the last order is the one that is kept.
  browser.late('olga', SAVES, 500);
  for (let n = 0; n < 3; n += 1) await page.click(up('Control'));
  browser.late('olga', SAVES);
  await saved(page, 'olga', moved('control', LAST - 3, moved('my-work', 3, moved('tasks', 1))), 'the last of three quick moves');
  await page.quiet();
  assert.equal(stored('olga'), moved('control', LAST - 3, moved('my-work', 3, moved('tasks', 1))).join(','), 'and nothing older comes after it');
  // The page is left before the first of two answers: the second move is kept too.
  browser.late('olga', SAVES, 1500);
  for (let n = 0; n < 2; n += 1) await page.click(up('Control'));
  await page.goto('/staff?left');
  browser.late('olga', SAVES);
  await saved(page, 'olga', moved('control', LAST - 5, moved('my-work', 3, moved('tasks', 1))), 'what was moved just before the page was left');
  await save(olga, moved('control', LAST - 3, moved('my-work', 3, moved('tasks', 1))));
  await page.reload();
  // Folded to icons, the menu can be put in order as well, and choosing "icons only" in the list leaves the keyboard at the menu.
  await page.click('#staff-side-arrange');
  await page.pick('.d-sheet select[name="menu"]', 'min');
  await page.press('Escape');
  await page.gone('.d-sheet');
  await page.until("document.activeElement.id === 'staff-side-arrange'", 'the keyboard back at the button that opened the list');
  await page.click('#staff-side-toggle');

  // ---------- The round button on a computer ----------
  await page.click('#staff-side-arrange');
  await page.pick('.d-sheet select[name="menu"]', 'float');
  await page.sees('.d-sheet select[name="place"]');
  await page.click('.d-sheet-close');
  await page.sees(BUTTON);
  await page.until(`document.activeElement === document.querySelector('${BUTTON}')`, 'the keyboard at the button that took the place of the menu');
  await page.gone('#staff-side');
  assert.equal(await page.run('document.querySelector("#main").getBoundingClientRect().left < 60'), true, 'the page has the whole width');
  await page.click(BUTTON);
  await page.sees('#staff-side', 'Overview');
  await page.click(LINK, 'Pipeline');
  await page.gone('#staff-side');
  assert.equal(await open(page), 'pipeline');
  // Back, with the menu open: the page before, and the menu goes.
  await page.click(BUTTON);
  await page.sees('#staff-side', 'Overview');
  await page.run('history.back()');
  await page.gone('#staff-side');
  await page.run('history.forward()');
  await page.until("document.querySelector('.s-view.is-active').id === 'pipeline'", 'forward again');
  await page.goto('/staff?float');
  await page.sees(BUTTON);
  await page.click(BUTTON);
  await page.click('#staff-side button', 'Arrange the menu');
  await page.pick('.d-sheet select[name="menu"]', 'open');
  await page.press('Escape');
  await page.gone('.d-sheet');
  await page.sees('#staff-side', 'Pipeline');
  await page.gone(BUTTON);
  await page.reload();
  await page.sees('#staff-side', 'Pipeline');
  assert.equal(await page.run(`Boolean(sight('${BUTTON}'))`), false, 'at the side again, also after a reload');
  await fits(page, 'a computer, later');
  await page.close();

  // ---------- A small laptop: every page of the menu can be seen ----------
  const laptop = await browser.open('olga', '/staff', { width: 1366, height: 660 });
  await laptop.sees(LINK, 'Control');
  const low = await laptop.run(`Math.max(...[...document.querySelectorAll('${LINK}, #staff-side-toggle')].map((node) => node.getBoundingClientRect().bottom))`);
  assert.ok(low <= 660, 'the menu ends at ' + low + ' px of 660');
  await laptop.close();
  const lower = await browser.open('olga', '/staff', { width: 1100, height: 580 });
  await lower.sees(LINK, 'My work');
  await lower.run(`document.querySelector('${LINK}[href="#control"]').scrollIntoView({ block: 'nearest' })`);
  await lower.click(LINK, 'Control');
  await lower.until("document.querySelector('.s-view.is-active').id === 'control'", 'the last page on a very low screen');
  await lower.close();

  // ---------- On a phone: four pages at the foot, the others behind More ----------
  const phone = await browser.open('olga', '/staff', { width: 390, height: 844 });
  const kept = moved('control', LAST - 3, moved('my-work', 3, moved('tasks', 1)));
  await phone.sees(BAR, 'More');
  assert.equal(await phone.run(`Boolean(sight('#staff-side')) || Boolean(sight('${BUTTON}'))`), false, 'no menu and no round button until More is pressed');
  assert.deepEqual(await inBar(phone), kept.slice(0, 4), 'the first four pages of an order of their own');
  const foot = await box(phone, BAR);
  assert.ok(foot.left >= 0 && foot.right <= 390 && foot.bottom <= 844 && foot.top > 740, JSON.stringify(foot));
  assert.ok(await phone.run(`[...document.querySelectorAll('${BAR} > *')].every((node) => node.offsetWidth >= 44 && node.offsetHeight >= 44)`), 'big enough for a thumb');
  assert.match(await phone.text(BAR + ' a[href="#tasks"]'), /^Tasks ?2$/, 'with the number that waits');
  const waits = () => phone.run(`(() => { const bar = [...document.querySelectorAll('${BAR} a')].map((link) => link.hash); return [document.querySelector('${MORE}').classList.contains('has-news'), [...document.querySelectorAll('${LINK}:not([hidden])')].some((link) => !bar.includes(link.hash) && link.querySelector('.c-count:not([hidden]), .s-count:not([hidden])')?.textContent.trim())]; })()`);
  { const [dot, real] = await waits(); assert.equal(dot, real, 'the dot on More says what waits behind it, and nothing else'); }
  await phone.click(BAR + ' a[href="#messages"]');
  await phone.until("document.querySelector('.s-view.is-active').id === 'messages'", 'a page from the bar');
  assert.equal(await phone.run(`document.querySelector('${BAR} [aria-current]').hash`), '#messages');
  await phone.click(MORE);
  await phone.sees('#staff-side h2', 'All pages');
  assert.deepEqual(await order(phone), kept, 'the order that was made on the computer');
  const panel = await box(phone, '#staff-side');
  assert.ok(panel.left >= 0 && panel.right <= 390 && panel.top >= 0 && panel.bottom <= 844, 'all pages on one screen: ' + JSON.stringify(panel));
  await phone.click(LINK, 'Growth');
  await phone.gone('#staff-side');
  assert.equal(await open(phone), 'growth');
  assert.equal(await phone.run(`document.querySelector('${MORE}').classList.contains('is-on') && !document.querySelector('${BAR} a[aria-current]')`), true, 'a page behind More marks More');
  // Away again: Escape, its own button, and Back.
  for (const away of [() => phone.press('Escape'), () => phone.click('.s-side-close'), () => phone.run('history.back()')]) {
    await phone.click(MORE);
    await phone.sees('#staff-side', 'Overview');
    await away();
    await phone.gone('#staff-side');
  }
  await phone.click(MORE);
  await phone.click('#staff-side button', 'Arrange the menu');
  await phone.sees('.d-sheet h2', 'Arrange the menu');
  assert.equal(await phone.run(`Boolean(sight('.d-sheet select[name="menu"]')) || Boolean(sight('.d-sheet select[name="place"]'))`), false, 'a phone has no menu at the side and no round button');
  const grip = await phone.run(`(() => { const [a, b] = document.querySelectorAll('${ROW}'); return b.offsetTop - a.offsetTop; })()`);
  const before = await inSheet(phone);
  await phone.drag(ROW + '[data-page="' + before[0] + '"] .s-grip', undefined, 0, grip);
  await saved(phone, 'olga', [before[1], before[0], ...before.slice(2)], 'dragged with a finger');
  assert.deepEqual(await inBar(phone), [before[1], before[0], before[2], before[3]], 'the bar follows at once');
  // A second finger takes nothing while the first one holds a page.
  const [one, two] = [await box(phone, ROW + '[data-page="' + before[2] + '"] .s-grip'), await box(phone, ROW + '[data-page="' + before[4] + '"] .s-grip')].map(({ left, top }) => ({ x: left + 20, y: top + 24 }));
  await phone.drag(ROW + '[data-page="' + before[2] + '"] .s-grip', undefined, 0, 20, async () => {
    const first = { ...one, y: one.y + 20, id: 0 };
    await phone.ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first, { ...two, id: 1 }] });
    for (const by of [10, 20, 40, 60]) await phone.ask('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [first, { ...two, y: two.y + by, id: 1 }] });
    assert.equal(await phone.run("document.querySelectorAll('.is-carried').length"), 1, 'one page is held');
  });
  await phone.until("!document.querySelector('.is-carried')", 'both let go');
  assert.deepEqual(await inSheet(phone), [before[1], before[0], ...before.slice(2)], 'the second finger moved nothing');
  await fits(phone, 'a phone');
  await phone.close();
  // The phone is turned: too low for a bar. A round button that goes where the thumb is, and the menu fits.
  const turned = await browser.open('olga', '/staff', { width: 844, height: 390, phone: true });
  await turned.sees(BUTTON);
  assert.equal(await turned.run(`Boolean(sight('${BAR}'))`), false);
  await turned.until(`getComputedStyle(document.querySelector('${BUTTON}'), '::after').content === '""'`, 'a dot says that something waits');
  const first = await box(turned, BUTTON), side = (test, what) => turned.until(`(({ left, right, top, bottom }) => ${test})(document.querySelector('${BUTTON}').getBoundingClientRect())`, what);
  assert.ok(first.width >= 44 && first.height >= 44 && first.right <= 844 && first.right > 800 && first.bottom <= 390, JSON.stringify(first));
  await turned.click(BUTTON);
  await turned.sees('#staff-side', 'Overview');
  const flat = await box(turned, '#staff-side');
  assert.ok(flat.top >= 0 && flat.bottom <= 390, JSON.stringify(flat));
  await turned.press('Escape');
  await turned.gone('#staff-side');
  // It is dragged to the other side, and higher. That opens nothing.
  await turned.drag(BUTTON, undefined, -700, -120);
  await side('left < 40', 'the button at the other side');
  assert.equal(await turned.run(`Boolean(sight('#staff-side'))`), false, 'moving the button does not open the menu');
  const second = await box(turned, BUTTON);
  assert.ok(Math.abs(second.top - (first.top - 120)) < 6, 'at the height where it was let go: ' + second.top);
  await turned.reload();
  await turned.sees(BUTTON);
  assert.deepEqual(await box(turned, BUTTON), second, 'it stays where it was put');
  // Never over the header, never off the screen.
  await turned.drag(BUTTON, undefined, 30, -380);
  await side("top >= document.querySelector('.c-top').getBoundingClientRect().bottom", 'below the header');
  // Without dragging: with the arrow keys, and from a list.
  await turned.run(`document.querySelector('${BUTTON}').focus()`);
  await turned.press('ArrowRight');
  await side('right > 800', 'at the right side again');
  const high = await box(turned, BUTTON);
  await turned.press('ArrowDown');
  await side(`top > ${high.top + 8}`, 'further down');
  await turned.click(BUTTON);
  await turned.click('#staff-side button', 'Arrange the menu');
  assert.equal(await turned.run(`Boolean(sight('.d-sheet select[name="menu"]'))`), false, 'no room for a menu at the side');
  await turned.pick('.d-sheet select[name="place"]', 'left low');
  await side('left < 40 && bottom > 320 && bottom <= 390', 'left, at the bottom');
  await fits(turned, 'a phone that is turned');
  await turned.close();

  // ---------- The menu at the side stands still while the page is scrolled, and the highlight stays on the open page ----------
  // The top bar got lower on a scrolled page: the menu moved up, its lines changed height, and the highlight stood between two pages (28 Dec 2026).
  {
    const stands = `(() => {
      const box = (node) => { const { top, bottom } = node.getBoundingClientRect(); return [top, bottom]; }, nav = document.getElementById('staff-tabs');
      const [open, mark] = [box(nav.querySelector('a[aria-current]')), box(nav.querySelector('.c-seg-ink'))];
      return { places: [document.querySelector('.c-top'), document.getElementById('staff-side'), ...nav.querySelectorAll('a:not([hidden])'), document.getElementById('staff-side-toggle')].map((node) => box(node).map(Math.round)),
        off: Math.max(Math.abs(open[0] - mark[0]), Math.abs(open[1] - mark[1])) };
    })()`;
    const settle = () => new Promise((done) => { setTimeout(done, 450); }); // longer than the bar and the highlight take to move
    for (const [width, height] of [[1536, 674], [1280, 900], [1920, 1080], [820, 1180]]) {
      const page = await browser.open('olga', '/staff#team', { width, height });
      await page.sees('#staff-tabs', '');
      for (const name of ['team', 'settings', 'my-work']) {
        const where = `${width} x ${height}, ${name}`;
        await page.click(`#staff-tabs a[href="#${name}"]`);
        await page.until(`document.querySelector('#staff-tabs a[aria-current]').hash === '#${name}'`);
        await page.quiet();
        await page.run(`document.getElementById('main').style.minHeight = '3000px', scrollTo(0, 0)`); // every page is long enough to scroll
        await settle();
        const before = await page.run(stands);
        assert.ok(before.off <= 1, `${where}: the highlight is on the open page, off by ${before.off}`);
        for (const to of [12, 300, 100000]) {
          await page.run(`scrollTo(0, ${to})`);
          await settle();
          const after = await page.run(stands);
          assert.ok(await page.run('scrollY') >= 12, where + ': the page is scrolled');
          assert.ok(after.off <= 1, `${where}, scrolled to ${to}: the highlight is on the open page, off by ${after.off}`);
          assert.deepEqual(after.places, before.places, `${where}, scrolled to ${to}: the bar and the menu stand still`);
        }
      }
      // The page as a whole can have the keyboard, and shows no ring for it.
      await page.run(`document.getElementById('main').focus({ focusVisible: true })`);
      assert.equal(await page.run(`getComputedStyle(document.getElementById('main')).outlineStyle`), 'none', 'no ring around the page');
      // Lines that change height for any other reason take the highlight with them.
      await page.run(`document.getElementById('staff-tabs').style.setProperty('--row', '33px')`);
      await settle();
      assert.ok((await page.run(stands)).off <= 1, `${width} x ${height}: the highlight follows lines of another height`);
      assert.deepEqual(page.problems, []);
      await page.close();
    }
  }

  // ---------- A teammate for bookings: only the pages of this role ----------
  const desk = await browser.open('bea', '/staff', { width: 390, height: 844 });
  await desk.sees(MORE);
  await desk.click(MORE);
  await desk.sees('#staff-side', 'Messages');
  const hers = await order(desk);
  assert.ok(hers.includes('tasks') && !hers.includes('customers') && !hers.includes('settings'), hers.join());
  await desk.click('#staff-side button', 'Arrange the menu');
  await desk.click(ROW + ':last-child [data-by="-1"]');
  await saved(desk, 'bea', moved(hers.at(-1), hers.length - 2, hers), 'the order of the bookings role');
  await fits(desk, 'bookings');
  // Later an admin: what is new for her stands in its usual place, and what she arranged stays.
  sql.exec("UPDATE booking_access SET role = 'admin' WHERE email = 'bea@example.com'");
  await desk.goto('/staff?admin');
  await desk.sees(MORE);
  const later = await order(desk);
  assert.deepEqual(later.filter((name) => hers.includes(name)), moved(hers.at(-1), hers.length - 2, hers));
  assert.ok(later.includes('customers'), later.join());
  await desk.close();
} finally { await browser.close(); }
console.log('Passed the menu of Operations: groups, pages dragged and put in order, the round button, computer and phone.');
