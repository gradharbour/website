// Operations > Database in a real Chrome, as a person uses it (docs/DATABASE-PAGE.md): the groups with their numbers, a list with its states, ticks and parts, the
// search, a record that is opened, changed, archived, deleted and put back, the way back, the keyboard, what an admin may do and what nobody else sees, on a computer
// and on a phone, with late, overtaken and failing answers. What a press changes is looked up in the database. How far the page jumps is measured on the way.
import assert from 'node:assert/strict';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, day, iso, makeWorld, worker } from '../scripts/data-world.mjs';

const world = await makeWorld(['use', 'arc', 'del']), { env, row, rows } = world;
// Enough leads for two parts of the list, newest first: "Many 0" came a minute ago, and those after "Many 39" stand below the leads of the made-up site.
for (let n = 0; n < 60; n += 1) world.add('funnel_leads', { id: 'many-' + n, name: 'Many ' + n, email: `many${n}@example.net`, phone: '+3538755510' + (10 + n), target_role: 'Data analyst', country: 'IE', blocker: 'no_replies', visa_type: 'Stamp 1G', recommended_service: 'application-support', score: 60,
  consent_version: '1', status: ['new', 'contacted', 'closed'][n % 3], source: 'fit-check', created_at: iso(n < 40 ? -(n * 10 + 1) / 1440 : -20 - n), updated_at: iso(-1) });
// What is stored: three files as the daily backup found them, one of them gone since, and the backup of an hour ago.
for (const [key, size, gone_at] of [['a', 5242880, null], ['b', 2097152, null], ['c', 9437184, iso(-1)]]) world.add('ops_backup_files', { key, etag: key, size, copied_at: iso(-2), gone_at });
world.add('ops_runs', { id: 'saved', job: 'backup', status: 'ok', started_at: iso(-1 / 24), finished_at: iso(-1 / 24), detail: '{}' });
const browser = await openBrowser('database page', { worker, env, people: { owner: as('owner'), admin: as('admin'), desk: as('desk') } });
if (!browser) { console.log('database page: no local Chrome, skipped.'); process.exit(0); }

const PAGE = '#database', LIST = 'GET /api/staff/data/list', shelf = (table, id, key = 'id') => row(`SELECT shelf FROM ${table} WHERE ${key} = ?1`, id)?.shelf;
const here = (page) => page.run('location.hash'), titles = (page) => page.run("[...document.querySelectorAll('.dp-kind-list .dp-title')].map((one) => one.textContent)"), head = (page) => page.text('.dp-name > span');
const number = async (page, kind) => Number((await page.text(`[data-kind="${kind}"] .dp-kind-n`)).replace(/\D/g, ''));
const place = (page, name) => page.click('.dp-places button', name), toast = (page, words) => page.sees('.d-toasts', words);
const opened = async (page, name) => { await page.sees('.d-sheet #d-sheet-title', name); await page.sees('.d-sheet .cd-facts'); };
// Its step in the browser is gone a moment after the sheet: nobody presses the next thing before that, and the test must not either.
const closed = (page) => page.until("!document.querySelector('.d-sheet')?.checkVisibility() && !location.hash.includes('open=')", 'the record to close');
const tallest = (page) => page.run("Math.max(...[...document.querySelectorAll('.dp-kind-list .dp-row')].map((one) => one.getBoundingClientRect().height))"); // the highest line of a list
const row_ = (name) => ['.dp-kind-list .dp-title', name];
// How far things jumped since the page came, and since this was asked last. What a press moves within half a second is no jump (the browser counts it so too).
const WATCH = "globalThis.jumps = 0; new PerformanceObserver((list) => { for (const one of list.getEntries()) if (!one.hadRecentInput) globalThis.jumps += one.value; }).observe({ type: 'layout-shift', buffered: true }); 1";
const watch = async (page) => { await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: WATCH }); await page.run(WATCH); }; // on this page, and after it is loaded again
async function steady(page, what) { const jumped = await page.run('new Promise((done) => { requestAnimationFrame(() => { setTimeout(() => { done(globalThis.jumps); globalThis.jumps = 0; }, 60); }); })'); assert.ok(jumped < 0.05, `${what} jumps by ${jumped.toFixed(3)}`); }

try {
  // ---------- The first page and a list ----------
  const page = await browser.open('owner', '/staff' + PAGE, { width: 1440, height: 900 });
  await watch(page);
  await page.sees('.dp-kind', 'Leads');
  await page.quiet();
  assert.equal(await page.run("document.querySelector('#staff-tabs a[aria-current]')?.hash"), PAGE, 'the menu shows where one is');
  assert.deepEqual(await page.run("[...document.querySelectorAll('.dp-group > h3')].map((one) => one.textContent)"), ['People', 'Files', 'Messages', 'Emails', 'Jobs', 'Team', 'Storage']);
  const { groups } = await world.call('/api/staff/data'), kinds = groups.flatMap((group) => group.kinds);
  for (const kind of kinds) assert.equal(await number(page, kind.kind), kind.n, kind.name);
  assert.match(await page.text('#dp-status'), /^\d+ records$/);
  assert.match(await page.text('.dp-space ul'), /^Records 7 MB of 500 MB 2 files 7 MB Last backup (\d\d:\d\d|\d+ [A-Z][a-z]+)$/);
  // Compact: the head is one row, all groups are in sight on a laptop, and no column ends far above the longest one.
  await steady(page, 'the first page');
  for (const [width, columns, head, most] of [[1440, 3, 90, 768], [1600, 4, 90, 640], [1024, 2, 140, 960]]) {
    await page.ask('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.until(`document.querySelectorAll('.dp-column').length === ${columns}`, columns + ' columns in a window of ' + width + ' px');
    const { top, ends, low } = await page.run(`(() => { const bottom = (one) => one.getBoundingClientRect().bottom, first = document.querySelector('.dp-group').getBoundingClientRect().top;
      return { top: first - document.getElementById('dp-root').getBoundingClientRect().top, ends: [...document.querySelectorAll('.dp-column')].map((one) => bottom(one)), low: bottom(document.getElementById('dp-root')) }; })()`);
    assert.ok(top < head, `the groups begin ${top} px under the edge of a page of ${width} px`);
    assert.ok(Math.max(...ends) - Math.min(...ends) < 24, `a column that is much shorter leaves a hole in a page of ${width} px: ` + ends.map(Math.round));
    assert.ok(low < most, `the first page ends at ${low} px in a window of ${width} px`);
  }
  await page.ask('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.until("document.querySelectorAll('.dp-column').length === 3", 'three columns again');
  await steady(page, 'a window that changes'); await page.quiet();

  const leads = kinds.find((kind) => kind.kind === 'lead');
  await page.click('.dp-kind', 'Leads');
  await page.sees(...row_('Many 0'));
  assert.deepEqual([await here(page), await head(page), await page.text('#dp-status')], [PAGE + '?kind=lead', 'Leads', leads.n + ' records']);
  assert.equal((await titles(page)).length, 50, 'one part');
  assert.ok(await tallest(page) <= 44, 'a record is one line on a computer');
  await steady(page, 'the list');
  await page.click('.dp-further button');
  await page.until(`document.querySelectorAll('.dp-kind-list .dp-title').length === ${leads.n}`, 'the rest of the list');
  assert.equal(new Set(await titles(page)).size, leads.n, 'nobody stands there twice');
  // The state, the places, and the words of the search each make the list smaller. The number above it says how many there are.
  await page.click('.dp-filters .ff-button', 'Contacted');
  const contacted = row("SELECT COUNT(*) AS n FROM funnel_leads WHERE status = 'contacted' AND shelf IS NULL").n;
  await page.until(`document.querySelectorAll('.dp-kind-list .dp-title').length === ${contacted}`, 'those who were contacted');
  assert.deepEqual([await here(page), await page.text('#dp-status')], [PAGE + '?kind=lead&state=contacted', contacted + ' records']);
  await page.click('.dp-filters .ff-button', 'Contacted');
  await place(page, 'Archived');
  await page.sees(...row_('Lead Archword'));
  assert.deepEqual(await titles(page), ['Lead Archword', 'Older Archword']);
  await place(page, 'All');
  await page.sees(...row_('Many 0'));
  await page.type('#dp-q', 'deleword');
  await page.until("document.querySelectorAll('.dp-kind-list .dp-title').length === 2", 'what the search finds');
  assert.deepEqual([await titles(page), await here(page), await page.text('#dp-status')], [['Lead Deleword', 'Older Deleword'], PAGE + '?kind=lead&place=all&q=deleword', '2 records with “deleword”']);
  await page.press('Enter');
  await page.type('#dp-q', 'nobody of this name');
  await page.sees('.dp-nothing', 'Nothing fits.');
  await page.click('.dp-back');
  await page.sees('.dp-kind', 'Leads');
  await page.until("document.activeElement?.dataset.kind === 'lead'", 'the keyboard to stand where one came from');
  assert.deepEqual([await here(page), await page.run("document.getElementById('dp-q').value")], [PAGE, '']);
  console.log('PASS the groups with their numbers, a list in parts, its states, places and search, and the way back');

  // ---------- One record: open, change, archive, put back ----------
  await page.click('.dp-kind', 'Leads');
  await page.click(...row_('Lead Usedword'));
  await opened(page, 'Lead Usedword');
  assert.equal(await here(page), PAGE + '?kind=lead&open=lead%3Al-use');
  for (const words of ['lead-use@example.net', 'Analyst Usedword', 'No replies', 'Connected with', 'Call']) assert.ok((await page.text('.d-sheet')).includes(words), words);
  await page.reload();
  await opened(page, 'Lead Usedword'); // the address alone opens it too
  await page.press('Escape');
  await closed(page);
  await page.until(`location.hash === '${PAGE}?kind=lead'`, 'the list in the address');
  await page.click(...row_('Lead Usedword'));
  await opened(page, 'Lead Usedword');
  await page.run('history.back()');
  await closed(page);
  await page.until(`location.hash === '${PAGE}?kind=lead'`, 'Back to close the record only');
  // Another page is opened over an open record, by a link in a message for example: the record goes away and changes no address any more. Back brings it again.
  await page.click(...row_('Lead Usedword'));
  await opened(page, 'Lead Usedword');
  await page.run("location.hash = '#tasks'; 1");
  await closed(page);
  await page.run('new Promise((done) => { setTimeout(done, 800); })'); // longer than the page waits for the browser to go back
  assert.equal(await here(page), '#tasks', 'the page that was opened stays open');
  await page.run('history.back()');
  await opened(page, 'Lead Usedword');
  await page.press('Escape');
  await closed(page);
  await page.until(`location.hash === '${PAGE}?kind=lead'`, 'the list again');

  await page.click(...row_('Lead Usedword'));
  await opened(page, 'Lead Usedword');
  await page.click('.dp-acts button', 'Edit');
  await page.type('.d-sheet input[name="name"]', 'Lena Usedword');
  await page.click('.d-sheet .cd-actions button', 'Save');
  await page.sees('.d-sheet', 'Saved.');
  assert.equal(row("SELECT name FROM funnel_leads WHERE id = 'l-use'").name, 'Lena Usedword');
  assert.equal(await page.text('#d-sheet-title'), 'Lena Usedword');
  assert.ok((await titles(page)).includes('Lena Usedword'), 'the list behind it follows');
  // A colleague was quicker: nothing is written over, and what is there now is one press away.
  await page.click('.dp-acts button', 'Edit');
  world.sql.exec("UPDATE funnel_leads SET name = 'Lene Usedword' WHERE id = 'l-use'");
  await page.type('.d-sheet input[name="name"]', 'Leni Usedword');
  await page.click('.d-sheet .cd-actions button', 'Save');
  await page.click('.d-sheet .cd-actions button', 'Show what is there now');
  await page.sees('#d-sheet-title', 'Lene Usedword');
  assert.equal(row("SELECT name FROM funnel_leads WHERE id = 'l-use'").name, 'Lene Usedword');
  // What was typed is not lost by a slip: the browser asks (the test says yes).
  await page.click('.dp-acts button', 'Edit');
  await page.type('.d-sheet input[name="name"]', 'Not saved');
  const asked = page.dialogs.length;
  await page.press('Escape');
  await closed(page);
  assert.equal(page.dialogs.length, asked + 1, 'typed words are asked about');

  await page.click(...row_('Lene Usedword'));
  await opened(page, 'Lene Usedword');
  await page.click('.dp-acts button', 'Archive');
  await closed(page);
  await toast(page, '“Lene Usedword” archived.');
  assert.equal(shelf('funnel_leads', 'l-use'), 'archived');
  assert.ok(!(await titles(page)).includes('Lene Usedword'), 'it left the list');
  assert.equal(await page.text('#dp-status'), leads.n - 1 + ' records');
  await page.click('.d-toasts button', 'Undo');
  await page.sees(...row_('Lene Usedword'));
  assert.deepEqual([shelf('funnel_leads', 'l-use'), await page.text('#dp-status')], [null, leads.n + ' records']);
  await steady(page, 'putting away and back');
  console.log('PASS a record opens from its line, from the address and closes with Escape and Back; it is changed, archived and put back');

  // ---------- Several at once: delete, put back, delete for good ----------
  const tick = (name) => page.click(`.dp-kind-list input[aria-label="Choose ${name}"]`);
  await tick('Many 1');
  await tick('Many 3');
  await page.click('.dp-bar button', 'Delete 2');
  await toast(page, '2 records deleted. They can be put back for 30 days.');
  assert.deepEqual(['many-1', 'many-3', 'many-2'].map((id) => shelf('funnel_leads', id)), ['deleted', 'deleted', null]);
  await page.gone('.dp-bar');
  await place(page, 'Deleted');
  await page.sees(...row_('Lead Deleword'));
  assert.deepEqual(await titles(page), ['Many 1', 'Many 3', 'Lead Deleword', 'Older Deleword']);
  await tick('Many 1');
  await page.click('.dp-bar button', 'Put back 1');
  await toast(page, '“Many 1” put back.');
  assert.equal(shelf('funnel_leads', 'many-1'), null);
  await tick('Many 3');
  await page.click('.dp-bar button', 'Delete 1 for good');
  await toast(page, '“Many 3” deleted for good.');
  assert.equal(row("SELECT COUNT(*) AS n FROM funnel_leads WHERE id = 'many-3'").n, 0);
  await page.click('.dp-back');
  await page.sees('.dp-kind', 'Leads');
  await place(page, 'In use');
  await page.until(`document.querySelector('[data-kind="lead"] .dp-kind-n')?.textContent === '${leads.n - 1}'`, 'the new number of leads');
  // Something that is still in the way is said, and the rest goes on.
  await page.click('.dp-kind', 'Calls');
  await tick('Guest Usedword');
  await tick('Missed Usedword');
  await page.click('.dp-bar button', 'Archive 2');
  await toast(page, 'This call is still to come. Cancel it first');
  assert.deepEqual([shelf('intro_calls', 'i-next'), shelf('intro_calls', 'i-no-use')], [null, 'archived']);
  console.log('PASS several at once are deleted, put back and deleted for good, and what cannot go says why');

  // ---------- The search through everything, everything about one person, and what hangs on a record ----------
  await page.goto('/staff' + PAGE);
  await page.type('#dp-q', 'usedword');
  await page.sees('.dp-found', 'Website messages');
  const found = await world.call('/api/staff/data/find?q=usedword');
  assert.deepEqual(await page.run("[...document.querySelectorAll('.dp-found h3 small')].map((one) => Number(one.textContent))"), found.kinds.map((one) => one.total));
  const chats = found.kinds.find((one) => one.kind === 'support');
  assert.ok(chats, 'customers’ messages are found');
  await page.type('#dp-q', 'many');
  await page.click('.dp-found button', 'Show all 59');
  await page.sees(...row_('Many 0'));
  assert.deepEqual([await head(page), await page.text('#dp-status')], ['Leads', '59 records with “many”']);
  await page.run('history.back()');
  await page.sees('.dp-found', 'Leads');
  await page.type('#dp-q', 'guest-use');
  await page.click('[data-id="website:e-use"] .dp-title');
  await opened(page, 'Guest Usedword');
  await page.click('.dp-part .dp-title', 'Hello Usedword'); // the email this person sent hangs on the message
  await opened(page, 'Hello Usedword');
  await page.click('.dp-from', 'Guest Usedword');
  await opened(page, 'Guest Usedword');
  await page.click('.d-sheet button', 'Everything about Guest Usedword');
  await closed(page);
  await page.sees('.dp-name > span', 'Guest Usedword');
  await page.sees('.dp-found', 'Calls');
  assert.ok((await page.text('#dp-status')).startsWith('guest-use@example.net · '));
  // The other pages lead here, and from here one gets to them.
  await page.goto('/staff#customers?customer=ada&tab=account');
  await page.click('.cd-ws a', 'All data of this customer');
  await page.sees('.dp-found', 'Applications');
  await page.sees('.dp-name > span', 'Ada Customer');
  await page.click('.dp-found .dp-title', 'Ada Customer');
  await page.click('.dp-acts button', 'Open customer');
  await page.sees('.cd-ws #cd-ws-title', 'Ada Customer');
  await page.click('.cd-ws-close');
  await page.until(`location.hash.startsWith('${PAGE}?of=')`, 'the page one came from');
  console.log('PASS the search through everything, everything about one person, what hangs on a record, and the way to and from other pages');

  // ---------- An account without a service: keep, churn, delete ----------
  const stands = () => row("SELECT standing FROM candidates WHERE id = 'ben'")?.standing ?? null, leaves = () => row("SELECT how, goes_on AS day FROM service_deletion_requests WHERE candidate_id = 'ben'");
  const marks = (some) => some.run("[...document.querySelectorAll('.dp-kind-list .dp-marks')].map((one) => [...one.children].map((chip) => chip.textContent).join(' + '))");
  const buttons = (some, css) => some.run(`[...document.querySelectorAll(${JSON.stringify(css)})].filter((one) => one.checkVisibility()).map((one) => one.innerText.replace(/\\s+/g, ' ').trim())`);
  const ben = row_('Ben Customer'), churned = row_('Account Archword'), deleted = row_('Account Deleword'); // each stands in a place of its own, so it says when that list is here
  await page.goto('/staff' + PAGE + '?kind=account');
  await page.sees(...ben);
  assert.deepEqual(await buttons(page, '.dp-places button'), ['In use', 'Churned1', 'Deleted1', 'All']);
  assert.equal(await page.text('.dp-note'), 'Nothing goes by itself: your team decides.');
  await tick('Ben Customer');
  assert.deepEqual(await buttons(page, '.dp-bar button'), ['Email 1', 'Keep 1', 'Churn 1', 'Delete 1']);
  await page.click('.dp-bar button', 'Keep 1');
  await toast(page, '“Ben Customer” kept.');
  await page.sees('.dp-kind-list .dp-marks', 'Kept');
  assert.deepEqual([stands(), await marks(page), await page.text('#dp-status')], ['kept', ['Kept'], '1 record']);
  // Churned it is in a list of its own, also when that list was open a moment before. Undo gives back what stood there before.
  await place(page, 'Churned');
  await page.sees(...churned);
  await place(page, 'In use');
  await page.sees(...ben);
  await tick('Ben Customer');
  await page.click('.dp-bar button', 'Churn 1');
  await toast(page, '“Ben Customer” churned.');
  assert.deepEqual([stands(), await titles(page), await page.text('#dp-status')], ['churned', [], '0 records']);
  await place(page, 'Churned');
  await page.sees(...churned);
  assert.deepEqual(await titles(page), ['Account Archword', 'Ben Customer']);
  await place(page, 'In use');
  await page.gone(...churned);
  await page.click('.d-toasts button', 'Undo');
  await page.sees(...ben);
  assert.deepEqual([stands(), await marks(page)], ['kept', ['Kept']]);
  await page.click(...ben);
  await opened(page, 'Ben Customer');
  assert.deepEqual(await buttons(page, '.dp-acts button'), ['Open account', 'Churn', 'Delete'], 'it is kept already, and goes for good only after it was deleted');
  await page.click('.dp-acts button', 'Churn');
  await closed(page);
  await place(page, 'Churned');
  await page.sees(...churned);
  assert.deepEqual([await titles(page), await marks(page), await page.text('#dp-status')], [['Account Archword', 'Ben Customer'], ['Churned', 'Churned'], '2 records'], 'whoever signed up last stands first, and one word says it, not two');
  assert.equal(await page.text('.dp-note'), 'Out of the daily lists and without automatic emails. Their data stays.', 'each place says what counts there');
  await page.click(...ben);
  await opened(page, 'Ben Customer');
  assert.match(await page.text('.d-sheet'), /Churned by /);
  await page.click('.dp-acts button', 'Keep');
  await closed(page);
  await toast(page, '“Ben Customer” kept.');
  assert.deepEqual([stands(), await titles(page)], ['kept', ['Account Archword']]);
  await page.click('.d-toasts button', 'Undo');
  await page.sees(...ben);
  assert.equal(stands(), 'churned');
  // The list was asked for again and its answer is on its way while somebody is kept: it is older than that, and does not bring them back.
  browser.late('owner', LIST, 700);
  await page.click('#dp-root .lk-refresh');
  await tick('Ben Customer');
  await page.click('.dp-bar button', 'Keep 1');
  await page.gone(...ben);
  browser.late('owner', LIST);
  await page.quiet();
  assert.deepEqual([stands(), await titles(page), await page.text('#dp-status')], ['kept', ['Account Archword'], '1 record']);
  await page.click('.d-toasts button', 'Undo');
  await page.sees(...ben);
  assert.equal(stands(), 'churned');
  // Deleted, it has 28 days, and can be kept: from the message, and from the record under Deleted. The list that was open a moment ago has it at once.
  await tick('Ben Customer');
  assert.deepEqual(await buttons(page, '.dp-bar button'), ['Email 1', 'Keep 1', 'Delete 1']);
  await page.click('.dp-bar button', 'Delete 1');
  await toast(page, '“Ben Customer” deleted. It goes in 28 days, and they get an email.');
  assert.deepEqual([leaves(), await titles(page)], [{ how: 'team', day: day(28) }, ['Account Archword']]);
  await place(page, 'Deleted');
  await page.sees(...deleted);
  await page.click('.d-toasts button', 'Undo');
  await page.gone(...ben);
  assert.deepEqual([leaves(), stands(), await titles(page)], [undefined, 'churned', ['Account Deleword']]);
  await place(page, 'Churned');
  await page.sees(...churned);
  assert.deepEqual(await titles(page), ['Account Archword', 'Ben Customer']);
  await page.click(...ben);
  await opened(page, 'Ben Customer');
  await page.click('.dp-acts button', 'Delete');
  await closed(page);
  await place(page, 'Deleted');
  await page.sees(...deleted);
  assert.deepEqual([await titles(page), await marks(page)], [['Account Deleword', 'Ben Customer'], ['Our team deleted it', 'Our team deleted it']]);
  assert.equal(await page.text('.dp-note'), 'Each goes for good after 28 days, with an email before.');
  await tick('Account Deleword');
  assert.deepEqual((await buttons(page, '.dp-bar button')).map((one) => one.split(' ')[0]), ['Keep'], 'who is being deleted gets no email with tips');
  await tick('Account Deleword');
  await page.click(...ben);
  await opened(page, 'Ben Customer');
  assert.deepEqual(await buttons(page, '.dp-acts button'), ['Open account', 'Keep', 'Delete account for good…']);
  assert.match(await page.text('.d-sheet'), /It goes for good on [^.]+, unless they log in before\./);
  await page.click('.dp-acts button', 'Keep');
  await closed(page);
  await toast(page, '“Ben Customer” kept.');
  assert.deepEqual([leaves(), stands()], [undefined, 'kept']);
  await place(page, 'All');
  await page.until("document.querySelectorAll('.dp-kind-list .dp-title').length === 3", 'all of them');
  assert.deepEqual((await marks(page)).sort(), ['Churned', 'Kept', 'Our team deleted it']);
  // For good at once: only under Deleted, and with its address typed.
  await place(page, 'In use');
  await page.gone(...churned);
  await tick('Ben Customer');
  await page.click('.dp-bar button', 'Delete 1');
  await page.gone(...ben);
  await place(page, 'Deleted');
  await page.click(...ben);
  await opened(page, 'Ben Customer');
  await page.click('.dp-acts button', 'Delete account for good…');
  await page.type('.d-sheet input[name="email"]', 'ada@example.com');
  await page.click('.d-sheet .cd-actions button', 'Delete for good');
  await page.sees('.d-sheet', 'Type the email address of this account to delete it.');
  assert.equal(row("SELECT COUNT(*) AS n FROM candidates WHERE id = 'ben'").n, 1);
  await page.type('.d-sheet input[name="email"]', 'ben@example.com');
  await page.click('.d-sheet .cd-actions button', 'Delete for good');
  await closed(page);
  await toast(page, 'The account of Ben Customer is deleted, with everything of theirs.');
  assert.deepEqual([row("SELECT COUNT(*) AS n FROM candidates WHERE id = 'ben'").n, world.files.has('candidate-cvs/cv-ben'), await titles(page)], [0, false, ['Account Deleword']]);
  assert.deepEqual(page.problems.map((one) => one.match(/status of (\d+)/)?.[1] || one), ['409', '422'], 'only the two refusals above');
  await page.close();
  console.log('PASS an account without a service is kept, churned or deleted, each can be taken back, and it goes for good only after its address was typed');

  // ---------- Late answers, answers that overtake each other, and answers that fail ----------
  const slow = await browser.open('admin', '/staff' + PAGE, { width: 1280, height: 800 });
  await watch(slow);
  await slow.sees('.dp-kind', 'Leads');
  await slow.quiet();
  await slow.run('globalThis.jumps = 0');
  browser.late('admin', LIST, 900);
  await slow.click('.dp-kind', 'Leads');
  await slow.sees('.dp-list.is-ghost .dp-ghost'); // the page stands, its rows are on their way
  assert.equal(await head(slow), 'Leads');
  browser.late('admin', LIST);
  await slow.click('.dp-back');
  await slow.click('.dp-kind', 'Companies');
  await slow.sees(...row_('Company Usedword'));
  await new Promise((done) => { setTimeout(done, 1000); }); // the answer about the leads comes now
  assert.deepEqual([await head(slow), await titles(slow)], ['Companies', ['Company Usedword']], 'the answer that came late does not take the place of the page that is open');
  await steady(slow, 'a slow answer');
  browser.answer('admin', LIST, 500, { error: 'The server is busy. Try again.' });
  await slow.click('.dp-back');
  await slow.click('.dp-kind', 'Tasks');
  await slow.sees('#database-feedback', 'The server is busy.');
  browser.answer('admin', LIST);
  await slow.click('#database-feedback button', 'Try again');
  await slow.sees('.dp-kind-list .dp-title');
  await slow.gone('#database-feedback');
  // An admin archives and puts back. Only an owner deletes, so nothing here says "Delete".
  await slow.click('.dp-kind-list .dp-tick input');
  assert.deepEqual(await slow.run("[...document.querySelectorAll('.dp-bar button')].filter((one) => one.checkVisibility()).map((one) => one.textContent)"), ['Archive 1']);
  await slow.click('.dp-kind-list .dp-title');
  await slow.sees('.dp-acts button', 'Archive');
  assert.equal(await slow.run("[...document.querySelectorAll('.dp-acts button')].some((one) => one.textContent.startsWith('Delete'))"), false);
  // They keep and churn accounts too. The link to that list is pressed in the very moment the record closes, and still counts.
  await slow.run(`addEventListener('popstate', () => { location.hash = '${PAGE}?kind=account&place=archived'; }, { once: true }); 1`);
  await slow.press('Escape');
  await slow.click('.dp-kind-list input[aria-label="Choose Account Archword"]');
  assert.deepEqual(await buttons(slow, '.dp-bar button'), ['Email 1', 'Keep 1']);
  assert.deepEqual(slow.problems.filter((one) => !one.includes('500')), []);
  await slow.close();
  const desk = await browser.open('desk', '/staff' + PAGE);
  await desk.quiet();
  assert.deepEqual(await desk.run("[Boolean(sight('#staff-tabs a[href=\"#database\"]')), Boolean(sight('#dp-root'))]"), [false, false], 'who may not see it has no such page');
  await desk.close();
  console.log('PASS a late answer never takes the place of another page, a failed one can be asked again, and only an owner deletes');

  // ---------- On a phone ----------
  // However long a name is, its record has two lines: GitHub's wider letters pushed the state onto a third one.
  world.sql.exec("UPDATE funnel_leads SET name = 'Maximiliana Konstantinopolska Featherstonehaugh of Ballybofey' WHERE id = 'many-5'");
  const phone = await browser.open('owner', '/staff' + PAGE, { width: 390, height: 844 });
  await watch(phone);
  await phone.sees('.dp-kind', 'Leads');
  await phone.quiet();
  const wide = async (where) => assert.equal(await phone.run('document.documentElement.scrollWidth <= innerWidth'), true, where + ' scrolls sideways on a phone');
  const finger = async (css, where) => { const small = await phone.run(`[...document.querySelectorAll(${JSON.stringify(css)})].filter((one) => one.checkVisibility()).map((one) => [one.textContent.trim(), Math.round(one.getBoundingClientRect().height)]).filter(([, high]) => high < 40)`); assert.deepEqual(small, [], where + ': too small for a finger'); };
  await wide('the first page');
  await finger('.dp-kind, .dp-places button, .dp-tools input', 'the first page');
  await steady(phone, 'the first page on a phone');
  // The first page is older than the list that is opened from it: the list knows better how many there are.
  const known = await number(phone, 'lead');
  world.add('funnel_leads', { ...row("SELECT * FROM funnel_leads WHERE id = 'many-0'"), id: 'many-new', name: 'Many new', email: 'manynew@example.net' });
  await phone.click('.dp-kind', 'Leads');
  await phone.sees(...row_('Many 0'));
  assert.equal(await phone.text('#dp-status'), known + 1 + ' records');
  assert.ok(await tallest(phone) <= 64, 'a record is two lines on a phone');
  const { line, under } = await phone.run("(() => { const box = (css) => document.querySelector('.dp-kind-list ' + css).getBoundingClientRect(); return { line: box('.dp-row').right, under: box('.dp-sub').right }; })()");
  assert.ok(line - under < 12, `the second line of a record ends ${line - under} px before the edge, under the day`);
  await phone.run('window.scrollTo(0, 900)');
  const stood = await phone.run('scrollY');
  await phone.run("document.querySelector('.dp-list .dp-row:nth-child(14) .dp-title').click()");
  await phone.sees('.d-sheet .cd-facts');
  await wide('a record');
  await finger('.d-sheet .dp-acts .button', 'a record');
  await phone.press('Escape');
  await closed(phone);
  await phone.until(`Math.abs(scrollY - ${stood}) < 3`, 'the list to stand where it stood (' + stood + ')');
  await phone.click('.dp-row:nth-child(12) .dp-tick');
  await phone.sees('.dp-bar button', 'Archive 1');
  await finger('.dp-bar .button', 'the bar');
  await wide('the bar');
  await phone.sideways(async (name) => { assert.equal(await phone.run('document.documentElement.scrollWidth <= innerWidth'), true, name + ' scrolls sideways'); await phone.sees('.dp-bar button', 'Archive 1'); });
  await phone.click('.dp-bar button', 'Archive 1');
  await toast(phone, 'archived.');
  // Four things to do stand in two rows, the email beside the tick. Three stand in one row with it.
  world.sql.exec("DELETE FROM service_deletion_requests WHERE candidate_id = 'acc-del'");
  for (const [place, name, texts, rows_] of [['use', 'Account Deleword', ['Email 1', 'Keep 1', 'Churn 1', 'Delete 1'], [2, 3]], ['archived', 'Account Archword', ['Email 1', 'Keep 1', 'Delete 1'], [4]]]) {
    await phone.run(`location.hash = '${PAGE}?kind=account&place=${place}'; 1`);
    await phone.click(`.dp-kind-list input[aria-label="Choose ${name}"]`);
    assert.deepEqual(await buttons(phone, '.dp-bar button'), texts);
    const bar = await phone.run("[...document.querySelectorAll('.dp-bar > *')].filter((one) => one.checkVisibility()).map((one) => { const { top, height, width } = one.getBoundingClientRect(); return [Math.round(top + height / 2), width >= 40 && height >= 40]; })");
    assert.deepEqual([[...new Set(bar.map(([middle]) => middle))].map((middle) => bar.filter(([other]) => other === middle).length), bar.every(([, large]) => large)], [rows_, true], 'the bar on a phone: ' + JSON.stringify(bar));
    await wide('the bar with ' + texts.length + ' things to do');
  }
  assert.deepEqual(phone.problems, []);
  assert.ok(rows("SELECT id FROM funnel_leads WHERE shelf = 'archived' AND id LIKE 'many-%'").length, 'the one that was ticked is archived');
  // The name of every list stands on the page as a whole, beside Refresh, also on a small phone.
  for (const width of [390, 340]) {
    await phone.ask('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
    const cut = [];
    for (const { kind, name } of kinds) {
      await phone.run(`location.hash = '${PAGE}?kind=${kind}'; 1`);
      await phone.until(`document.querySelector('.dp-name > span').textContent === ${JSON.stringify(name)}`, name);
      const [end, next] = await phone.run("(() => { const words = document.createRange(); words.selectNodeContents(document.querySelector('.dp-name > span')); return [Math.max(...[...words.getClientRects()].map((one) => one.right)), document.querySelector('#dp-root .lk-refresh').getBoundingClientRect().left]; })()");
      if (end > next) cut.push(name);
    }
    assert.deepEqual(cut, [], 'names that run out of a page of ' + width + ' px');
  }
  console.log('PASS on a phone: nothing scrolls sideways, everything is large enough for a finger, and the list stands where it stood');
} finally { await browser.close(); }
