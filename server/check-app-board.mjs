import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { fillApp } from '../scripts/app-world.mjs';
import { look, SIZES } from '../scripts/app-look.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, worker } from '../scripts/data-world.mjs';

// The ApplyJet app on the website (/staff/app, dist/staff-app*.js, server/app-board.mjs): its first page with every customer and the five services, "Your turn", "Live", and the tabs
// Jobs and CVs of one customer, in a real Chrome. Every button is pressed as a person does it, and what it did is read from the database. Then the two sides of one thing: what is done in
// the app stands in Operations and the other way round, within seconds, and every place in Operations that the app leads to is there. PICTURES=<folder> keeps pictures. Nobody in it is real.
const site = await makeWorld(['use']);
await fillApp(site);
const { call, put, row, rows } = site;

// ---------- 1 The numbers, read twice ----------
const whole = await call('/api/staff/app'), light = await call('/api/staff/app?part=now');
for (const one of whole.customers) {
  const other = light.customers.find(({ id }) => id === one.id), count = (sql) => row(sql, one.id).n;
  assert.deepEqual({ ...other, jobs: { ...other.jobs, week: 0 }, cv: { ...other.cv, week: 0, score: 0 } }, { ...one, jobs: { ...one.jobs, week: 0 }, cv: { ...one.cv, week: 0, score: 0 } }, one.id + ': today is the same in the small answer');
  assert.deepEqual([other.jobs.week, other.cv.week, other.cv.score], [null, null, null], one.id + ': and it says nothing about the days before');
  assert.equal(one.jobs.fill, count("SELECT COUNT(*) AS n FROM applydesk_queue WHERE state = 'ready-to-apply' AND candidate_id = ?"), one.id);
  assert.equal(one.jobs.decide + one.jobs.write + one.jobs.old, count("SELECT COUNT(*) AS n FROM applydesk_queue WHERE state = 'ready-to-decide' AND candidate_id = ?"), one.id);
  assert.equal(one.hr.week, count("SELECT COUNT(*) AS n FROM outreach_mails WHERE state = 'sent' AND sent_at >= datetime('now', '-7 days') AND candidate_id = ?"), one.id);
}
assert.equal(whole.days.length, 14);
assert.equal(whole.days.reduce((sum, one) => sum + one.sent, 0), row("SELECT COUNT(*) AS n FROM applications WHERE submitted_on > date('now', '-14 days')").n);
assert.equal(light.days, undefined);
// Who may ask.
for (const [who, status] of [['owner', 200], ['admin', 200], ['desk', 403], ['ada', 403], [null, 401]]) for (const path of ['', '/pulse', '/rooms', '/list?what=sent']) await call('/api/staff/app' + path, { who }, status);
await call('/api/staff/app/pulse?since=x', {}, 422); await call('/api/staff/app', { method: 'POST', data: {} }, 405); await call('/api/staff/app/other', {}, 404);
// The small question says nothing new until something moves, and a log-in or a look moves nothing.
const news = whole.news;
assert.deepEqual([(await call('/api/staff/app/pulse')).moved, (await call('/api/staff/app/pulse?since=' + news)).moved], [false, false]);
site.add('staff_activity', { tracking_id: 'look', actor_kind: 'staff', actor_id: 'admin', actor_email: 'admin@example.com', action: 'Customer dashboard viewed', subject_id: 'conor', candidate_id: 'conor', occurred_at: iso(0), details: '{}' });
assert.equal((await call('/api/staff/app/pulse?since=' + news)).moved, false, 'a look at a page');
const forms = (await call('/api/staff/app/pulse')).forms;
put("UPDATE window_forms SET state_at = ? WHERE state = 'ask'", iso(0));
assert.notEqual((await call('/api/staff/app/pulse')).forms, forms, 'a form that changed is told');
await call('/api/staff/engine/orders', { data: { customers: ['sunita'], kind: 'run' } }, 201);
assert.equal((await call('/api/staff/app/pulse?since=' + news)).moved, true, 'an order moves it');
put("DELETE FROM engine_orders");
assert.equal((await call('/api/staff/app/pulse?since=999999')).moved, true, 'a number from before a restored copy of the database');

// The computer that holds the made-up forms calls every few seconds, as a real one does: after a minute without a call its forms count as closed.
const calls = setInterval(() => put('UPDATE window_forms SET seen_at = ? WHERE seen_at > ?', iso(0), iso(-0.02)), 5000);
calls.unref();
const browser = await openBrowser('the ApplyJet app', { worker, env: site.env, people: { owner: as('owner'), admin: as('admin') } });
if (!browser) { console.log('Skipped the ApplyJet app in a browser: no Chrome on this computer.'); process.exit(0); }
const seen = [];
let slowest = 0; // seconds until a press showed on another screen
async function open(who, place, size = 'computer') {
  const [width, height, theme, phone] = SIZES[size], page = await browser.open(who, '/staff/app' + place, { width, height, theme, phone }), source = 'window.open = (url) => { window.opened = url; };';
  await page.ask('Page.addScriptToEvaluateOnNewDocument', { source });
  await page.run(source + '1');
  await page.sees('.top .doing span'); await page.quiet();
  seen.push(page);
  return page;
}
const opened = async (page) => { const place = await page.run('window.opened'); await page.run("window.opened = ''; 1"); return place; };
async function press(page, css, text, said) {
  await page.run("document.getElementById('app-toast')?.remove(); 1");
  await page.click(css, text);
  if (said) await page.sees('#app-toast', said);
  await page.quiet();
}
const shut = async (page) => { await page.press('Escape'); await page.gone('dialog[open]'); };
const inQueue = (id) => row('SELECT state, reason FROM applydesk_queue WHERE match_id = ?', id), card = (name) => `.who:has([aria-label="Open ${name}"])`;

try {
  // ---------- 2 Every customer on one page ----------
  const page = await open('owner', '#customers');
  await page.sees('.board', 'Seán Ó Súilleabháin');
  await look(page, 'customers');
  assert.equal(await page.run("document.querySelectorAll('.board .who').length"), whole.customers.length);
  // What stands behind each number of today.
  for (const [index, what] of ['found', 'judged', 'good', 'decide', 'fill', 'sent'].entries()) {
    const said = Number.parseInt(await page.run(`document.querySelectorAll('.flow button')[${index}].querySelector('b').firstChild.data`), 10);
    await page.click(`#customers .flow button:nth-child(${index + 1})`); await page.sees('dialog[open]'); await page.quiet();
    const listed = await page.run("[...document.querySelectorAll('dialog[open] .line')].map((line) => Number(line.querySelector('.num:not(.score)')?.textContent || 1)).reduce((sum, one) => sum + one, 0)");
    assert.equal(listed, said, what + ': as many roles behind the number as it says');
    if (what === 'decide') await look(page, 'behind-a-number', ['computer', 'phone']);
    await shut(page);
  }
  await page.click('.bars button:nth-child(14)'); await page.sees('dialog[open]', "Conor O'Brien"); await shut(page);
  // The switch of a customer.
  await press(page, card('Aoife Byrne') + ' [role=switch]', undefined, 'On. The computer works for Aoife now.');
  assert.equal(row("SELECT running FROM applydesk_autopilot WHERE candidate_id = 'aoife'").running, 1);
  await press(page, card('Aoife Byrne') + ' [role=switch]', undefined, 'Off. Nothing more is done for Aoife.');
  // Somebody whose answers are missing: what is missing, and the way to it.
  await press(page, card('Liam Sample') + ' [role=switch]'); await page.sees('dialog[open]', 'Liam cannot start yet'); await page.sees('dialog[open]', 'Application answers are missing'); await look(page, 'cannot-start', ['phone', 'computer']);
  await press(page, 'dialog[open] .btn', 'Put it right in Operations'); assert.equal(await opened(page), '/staff#customers?customer=liam&tab=details'); assert.equal(await page.run("document.querySelector('dialog[open]')"), null);
  assert.equal(row("SELECT running FROM applydesk_autopilot WHERE candidate_id = 'liam'").running, 0);
  assert.equal(row("SELECT running FROM applydesk_autopilot WHERE candidate_id = 'aoife'").running, 0);
  put('DELETE FROM engine_orders');
  // A service that was not booked is given in Operations, on the page of services.
  await page.click(card('Eva Example') + ' .cell.off[aria-label*="Emails to HR"]'); await page.sees('dialog[open]', 'not booked for Eva Example');
  await look(page, 'not-booked', ['phone']);
  await press(page, 'dialog[open] .btn', 'Give it in Operations');
  assert.equal(await opened(page), '/staff#customers?customer=eva&tab=services');
  // Search and the four lists.
  await page.click('.filter .btn', 'Working'); await page.gone('.board .who', 'Eva Example'); await page.click('.filter .btn', 'Need you'); await page.sees('.board .who', 'Eva Example'); await page.gone('.board .who', 'Tomasz Nowak'); await page.click('.filter .btn', 'All'); await page.sees('.board .who', 'Tomasz Nowak');
  await press(page, '.card .btn[aria-label="Add a computer"]'); assert.equal(await opened(page), '/staff#computers');

  // ---------- 3 The large button ----------
  await press(page, '.top .btn[aria-label="Pause"]');
  assert.equal(row("SELECT works FROM agent_keys WHERE name = 'pc-made-up'").works, 'paused');
  await page.sees('.top .doing', 'Pauses now'); await page.sees('.top .btn', 'Start'); // at once, though the customer in hand still stands there as work
  put("UPDATE engine_runs SET state = 'done', beat_at = ? WHERE state = 'working'", iso(-1));
  await page.until("document.querySelector('.top .btn[aria-label=\"Start\"]') !== null", 'the app hears that the computer stopped');
  await page.sees('.top .doing', 'Paused');
  await press(page, '.top .btn[aria-label="Start"]', undefined, 'It starts now.');
  assert.equal(row("SELECT works FROM agent_keys WHERE name = 'pc-made-up'").works, 'auto');
  assert.deepEqual(rows("SELECT candidate_id AS id FROM engine_orders WHERE kind = 'run' AND state = 'waiting' ORDER BY 1").map(({ id }) => id), ['ada', 'conor', 'sean', 'sunita', 'tomasz'], 'a run for everybody who is switched on, but not where a draft of the facts waits for a person');
  await page.sees(card('Sunita Rao'), 'Next in line'); await page.sees(card('María José García-Márquez de la Cruz'), 'Waits for the facts'); await page.sees(card('Ada Customer'), 'The next run drafts them');

  // ---------- 4 Your turn ----------
  await page.sees('.side', 'Your turn');
  const turns = () => page.run("Number(document.querySelector('[aria-label=\"Your turn\"] .count')?.textContent || 0)"), first = await turns();
  assert.equal(first, (await call('/api/staff/app')).turn.length);
  await page.click('[aria-label="Your turn"] .filter .btn', 'CVs'); await page.sees('.turn[data-kind=decide]', '97');
  const best = row("SELECT m.id, m.candidate_id AS customer FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE v.ats_score = 97 AND m.candidate_id = 'sunita'").id;
  // Read a CV beside its advert: the sheet of paper is drawn, the advert stands there, Enter approves and the next one is open.
  await page.click('.turn .btn', 'Read it'); await page.sees('dialog[open] .advert', 'What you do');
  await page.until("(() => { const paper = document.querySelector('dialog[open] .paper canvas'); return paper && paper.width > 300 && paper.getContext('2d').getImageData(0, 0, paper.width, paper.height).data.some((one, at) => at % 4 === 0 && one < 90); })()", 'the CV drawn on the page');
  await look(page, 'read-a-cv');
  await page.run("document.getElementById('app-toast')?.remove(); 1"); await page.click('dialog[open] .advert'); await page.press('Enter');
  await page.sees('#app-toast', 'Approved. The form opens by itself on the computer.'); await page.quiet();
  assert.equal(inQueue(best).state, 'ready-to-apply');
  await page.sees('dialog[open] h2', "Conor O'Brien");
  // Skip goes on through the list, by the button or the arrow, and never back to one that was skipped. At the end it says how many are still there, and the next reading begins with all of them.
  const title = () => page.run("document.querySelector('dialog[open] h2').textContent"), many = Number(/(\d+) left/.exec(await page.text('dialog[open] footer'))[1]), heads = [await title()];
  assert.ok(many > 3, 'enough CVs to skip: ' + many);
  for (let n = many - 1; n; n -= 1) { if (n % 2) await page.press('ArrowRight'); else await page.click('dialog[open] footer .btn', 'Skip'); await page.sees('dialog[open] footer', n + ' left'); heads.push(await title()); }
  assert.equal(new Set(heads).size, many, 'each one once: ' + heads.join(' | '));
  await page.click('dialog[open] footer .btn', 'Skip'); await page.sees('#app-toast', `No more CVs. ${many} that you skipped are still here.`); await page.gone('dialog[open]');
  await page.click('.turn .btn', 'Read it'); await page.sees('dialog[open] footer', many + ' left'); await shut(page);
  assert.equal(await turns(), first - 1);
  // Skip on the card: that role stands behind for today and the next one is there. Nothing is decided, and it comes back with "Show again", or tomorrow.
  const standing = () => page.run("document.querySelector('.turn .what').textContent + document.querySelector('.turn .whose').textContent"), queueNow = () => rows("SELECT match_id AS id, state FROM applydesk_queue ORDER BY 1"), queueWas = queueNow(), topCard = await standing();
  await page.click('.turn .btn', 'Skip'); await page.sees('#app-toast', 'Skipped for today.'); await page.sees('.skipped', '1 skipped for today');
  assert.notEqual(await standing(), topCard, 'the next one stands there'); assert.equal(await turns(), first - 2); assert.deepEqual(queueNow(), queueWas, 'nothing was decided');
  await look(page, 'skipped', ['computer', 'phone']);
  await page.click('.turn .btn', 'Skip'); await page.sees('.skipped', '2 skipped for today'); assert.equal(await turns(), first - 3);
  await page.run('location.reload(); 1'); await page.sees('.skipped', '2 skipped for today'); await page.until("[...document.querySelectorAll('.turn')].length", 'the card is there again'); assert.equal(await turns(), first - 3, 'it still holds when the page opens again');
  await page.click('.skipped .btn', 'Show again'); await page.gone('.skipped'); assert.equal(await turns(), first - 1); 
  await page.click('.turn .btn', 'Skip'); await page.sees('.skipped', '1 skipped for today');
  await page.run("localStorage.setItem('app-skipped', JSON.stringify({ ...JSON.parse(localStorage.getItem('app-skipped')), day: 'yesterday' })); location.reload(); 1"); await page.sees('.turn'); await page.gone('.skipped'); assert.equal(await turns(), first - 1, 'tomorrow it is there again');
  await page.click('[aria-label="Your turn"] .filter .btn', 'CVs');
  // Not this one: with a reason, which counts for the next jobs.
  const next = row("SELECT m.id FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id JOIN applydesk_queue q ON q.match_id = m.id WHERE v.ats_score = 93 AND m.candidate_id = 'conor' AND q.state = 'ready-to-decide'").id;
  await page.sees('.turn[data-kind=decide]', '93'); await page.click('.turn .btn', 'Not this one'); await page.sees('dialog[open]', 'Why not'); await look(page, 'why-not', ['phone']);
  await press(page, 'dialog[open] .btn', 'Pay too low', 'Declined.');
  assert.equal(inQueue(next).state, 'closed');
  assert.match(JSON.stringify(row('SELECT * FROM matches WHERE id = ?', next)), /declined/);
  // An advert that no program can read: a person pastes it.
  await page.click('[aria-label="Your turn"] .filter .btn', 'Forms'); await page.click('[aria-label="Your turn"] .queue button', 'Sunita Rao'); await page.sees('.turn', 'No program can read');
  const unread = row("SELECT match_id AS id FROM applydesk_queue WHERE state = 'needs-person' AND reason = 'unreadable'").id;
  await page.click('.turn .btn', 'Paste the advert'); await page.type('dialog[open] textarea', 'too short'); await press(page, 'dialog[open] .btn.main', 'Save', 'That is not the whole advert.');
  await page.type('dialog[open] textarea', 'We look for somebody who likes numbers and writes clear reports for our team in Dublin every week. '.repeat(6)); await press(page, 'dialog[open] .btn.main', 'Save', 'Saved. The computer reads it');
  assert.match(row('SELECT body FROM role_adverts WHERE match_id = ?', unread).body, /likes numbers/);
  // Facts that wait for a person: the button leads to them.
  await page.click('[aria-label="Your turn"] .filter .btn', 'Facts'); await page.click('.turn .btn', 'Read the facts'); await page.sees('#facts', 'To confirm');
  assert.equal(await page.run('location.hash'), '#c/maria/cv');

  // ---------- 5 The CVs of a customer ----------
  await look(page, 'facts');
  await press(page, '#facts .btn', 'Change'); await page.sees('dialog[open] textarea'); await look(page, 'change-facts', ['computer', 'phone']);
  const facts = await page.run("document.querySelector('dialog[open] textarea').value");
  await page.type('dialog[open] textarea', facts + '\n- Speaks English and Spanish'); await press(page, 'dialog[open] .btn', 'Save as a draft', 'Saved as the draft.');
  assert.match(row("SELECT draft_text AS text FROM customer_facts WHERE candidate_id = 'maria'").text, /English and Spanish/);
  await press(page, '#facts .btn.main', 'Confirm', 'Confirmed.');
  assert.match(row("SELECT confirmed_text AS text FROM customer_facts WHERE candidate_id = 'maria'").text, /English and Spanish/);
  await page.sees('#facts .chip', 'Confirmed');
  assert.equal(row("SELECT COUNT(*) AS n FROM engine_orders WHERE candidate_id = 'maria' AND kind = 'run' AND state = 'waiting'").n, 1, 'the work for them begins by itself');
  await press(page, '#cvs .btn', 'Template'); assert.equal(await opened(page), '/staff#customers?customer=maria&tab=resume');
  await page.goto('/staff/app#c/conor/cv'); await page.sees('#cvs .line'); await page.quiet();
  await look(page, 'cvs');
  await page.click('#cvs .btn', 'Read it'); await page.sees('dialog[open] .advert'); await shut(page);

  // ---------- 6 The jobs of a customer ----------
  await page.click('[role=tab]', 'Jobs'); await page.sees('#jobs-list .job'); await page.quiet();
  await look(page, 'jobs');
  // Only fresh jobs: how old one may be is chosen for this customer alone, the older ones stand behind a button, and the places open from the same line.
  const ageing = row("SELECT q.match_id AS id FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.candidate_id = 'conor' AND q.state = 'ready-to-decide' AND q.reason IS NULL AND m.review_cv_id IS NULL AND m.closed_at IS NULL LIMIT 1").id, born = row('SELECT created_at AS at FROM matches WHERE id = ?', ageing).at;
  const age = (value) => page.run(`(() => { const box = document.querySelector('#job-search select'); box.value = '${value}'; box.dispatchEvent(new Event('change', { bubbles: true })); })()`), days = (id) => JSON.parse(row('SELECT settings_json AS text FROM engine_settings WHERE candidate_id = ?', id)?.text || '{}')['gh.job_days'];
  put('UPDATE matches SET created_at = ? WHERE id = ?', iso(-4), ageing);
  await age(3); await page.sees('#app-toast', 'Older jobs are left out'); await page.sees('#jobs-old', '1 job left out by the filter'); assert.deepEqual([days('conor'), days('sunita')], [3, undefined], 'for this customer alone');
  await page.click('#jobs-list .filter .btn', 'To approve'); await page.sees('#jobs-list .job'); assert.equal(await page.run(`Boolean(document.querySelector('.job[data-role="${ageing}"]'))`), false, 'the old one is not in the list');
  await look(page, 'jobs-old'); await page.click('#jobs-old .btn', 'Show them'); await page.sees(`.job[data-role="${ageing}"]`); await page.click('#jobs-old .btn', 'Hide them'); await page.gone(`.job[data-role="${ageing}"]`);
  await age(5); await page.gone('#jobs-old'); await page.sees(`.job[data-role="${ageing}"]`); put('UPDATE matches SET created_at = ? WHERE id = ?', born, ageing);
  await page.sees('#job-search', 'Ireland'); await page.click('#job-search .btn', 'Places'); await page.sees('dialog[open] .land-row', 'Ireland'); await page.click('dialog[open] .btn', 'Cancel'); await page.gone('dialog[open]');
  await page.click('#jobs-list .filter .btn', 'To approve');
  const low = row("SELECT m.id, m.company FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE v.ats_score = 78 AND m.candidate_id = 'conor'"), job = (id) => `.job[data-role="${id}"]`;
  await page.sees(job(low.id), '78');
  assert.equal(await page.run(`Boolean(sight(${JSON.stringify(job(low.id) + ' .btn')}, 'Approve'))`), false, 'a CV under 85 has no button to approve it');
  const none = row("SELECT m.id FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = 'conor' AND q.state = 'ready-to-decide' AND m.review_cv_id IS NULL ORDER BY m.id LIMIT 1").id;
  await page.click(job(none) + ' .btn', 'Write the CV'); await page.quiet();
  assert.equal(row("SELECT COUNT(*) AS n FROM engine_orders WHERE kind = 'cv' AND match_id = ?", none).n, 1);
  await page.click(job(none) + ' .btn', 'Job page'); await page.quiet(); assert.equal(await opened(page), 'https://jobs.example.net/' + none);
  // Real forms: an owner switches them on for one customer, after reading what that means, and off again at once.
  const real = () => JSON.parse(row("SELECT value FROM crm_settings WHERE key = 'applydesk'").value).windowFor;
  await page.goto('/staff/app#c/aoife/jobs'); await page.sees('[role=switch][aria-label^="Fill in real forms"]'); await page.quiet();
  await page.click('[role=switch][aria-label^="Fill in real forms"]'); await page.sees('dialog[open]', 'It stops at Submit'); await look(page, 'real-forms', ['phone']);
  assert.equal(real().includes('aoife'), false, 'not before somebody pressed it');
  await press(page, 'dialog[open] .btn.main', 'Switch it on'); assert.equal(real().includes('aoife'), true);
  await page.until("document.querySelector('[role=switch][aria-label^=\"Fill in real forms\"]')?.getAttribute('aria-checked') === 'true'", 'the switch shows it');
  await press(page, '[role=switch][aria-label^="Fill in real forms"]'); assert.equal(real().includes('aoife'), false);
  // ChatGPT for one customer: the same way, after reading that the facts then also go to OpenAI.
  const gpt = () => JSON.parse(row("SELECT value FROM crm_settings WHERE key = 'applydesk'").value).gptFor || [];
  await page.click('[role=switch][aria-label^="ChatGPT may write"]'); await page.sees('dialog[open]', 'The privacy page does not name OpenAI yet'); assert.equal(gpt().includes('aoife'), false, 'not before somebody pressed it');
  await press(page, 'dialog[open] .btn.main', 'Switch it on'); assert.deepEqual(gpt(), ['aoife']);
  await page.sees('#person', 'Where Claude can not write, ChatGPT does');
  await press(page, '[role=switch][aria-label^="ChatGPT may write"]'); assert.deepEqual(gpt(), []); await page.sees('#person', 'Only Claude writes for Aoife');
  await press(page, '#person .btn', 'Connect it'); assert.equal(await opened(page), '/staff#customers?customer=aoife&tab=account');
  // Where Aoife lives and looks for work: the team adds a country with its own permission and pay. Seán has the same phone number until hers is put right.
  {
  const saved = () => JSON.parse(row("SELECT profile_json AS json FROM application_permissions WHERE candidate_id = 'aoife'").json), box = (key, n = 2) => `dialog[open] .land-row:nth-child(${n}) [data-key="${key}"]`, { name: _name, ...before } = saved();
  put("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.phone', ?) WHERE candidate_id = 'sean'", before.phone);
  await page.reload(); await page.sees('#jobs-lands .line', 'Ireland'); await page.sees('#jobs-lands .chip', 'Same phone'); await page.sees('#jobs-lands .note', 'Seán Ó Súilleabháin has the same phone number'); await page.quiet();
  await page.click('#jobs-lands .btn', 'Change'); await page.sees('dialog[open] .land-row', 'Ireland'); assert.equal(await page.run("document.querySelectorAll('dialog[open] .land-row > button').length"), 0, 'the first country stays');
  await page.pick('dialog[open] .land-top select', 'IN'); await page.run("document.querySelector('dialog[open] input[type=tel]').value = ''; 1"); await page.type('dialog[open] input[type=tel]', '98765 43210');
  await page.click('dialog[open] .btn', 'Add a country'); await page.pick(box('country'), 'CH'); await page.sees('dialog[open] .land-row label', 'Expected salary (CHF per year)');
  await page.type(box('locations'), 'Zürich'); await page.pick(box('authorised'), 'yes'); await page.pick(box('visaType'), 'other'); await page.type(box('workRight'), 'Permit B'); await page.run(`{ const one = document.querySelector('${box('visaExpiry')}'); one.value = '2028-06-01'; one.dispatchEvent(new Event('input', { bubbles: true })); } 1`);
  await page.pick(box('sponsorship'), 'no'); await page.type(box('expectedPay'), '95000');
  await look(page, 'lands-window');
  await press(page, 'dialog[open] .btn.main', 'Save');
  const { lives, phone, more, country: _country, ...others } = saved(), { phone: _phone, lives: _lives, more: _more, country: _home, ...same } = before;
  assert.deepEqual([lives, phone, more], ['IN', '+91 9876543210', [{ country: 'CH', locations: 'Zürich', authorised: 'yes', visaType: 'other', visaExpiry: '2028-06-01', workRight: 'Permit B', sponsorship: 'no', expectedPay: 95000, minimumPay: null }]]);
  for (const [key, value] of Object.entries(same)) if (value) assert.deepEqual(others[key], value, key + ' stays as it was');
  await page.sees('#jobs-lands .line', 'Switzerland'); await page.sees('#jobs-lands .small', 'Zürich · Permit B until 1 Jun 2028'); await page.sees('#jobs-lands .line', 'Lives in India'); assert.equal(await page.run("Boolean(document.querySelector('#jobs-lands .chip.warn')?.textContent === 'Same phone')"), false);
  await look(page, 'lands');
  await page.click('#jobs-lands .btn', 'Change'); await page.sees('dialog[open] .land-row', 'Switzerland'); await page.click('dialog[open] .land-row summary', 'Switzerland'); await page.click('dialog[open] .land-row > .btn', 'Remove'); await press(page, 'dialog[open] .btn.main', 'Save'); assert.deepEqual(saved().more, []);
  }
  await page.run("document.getElementById('app-toast')?.remove(); 1"); await page.pick('#person .pick', '15'); await page.sees('#app-toast', 'Saved: up to 15 CVs a day.');
  assert.equal(row("SELECT daily_cap AS cap FROM applydesk_autopilot WHERE candidate_id = 'aoife'").cap, 15);
  await page.click('.person .round[aria-label="Back"]'); await page.sees('.board .who');

  // ---------- 7 Live, on a phone ----------
  const phone = await open('admin', '#live', 'phone');
  await phone.sees('.tile'); await look(phone, 'live', ['phone', 'tablet'], { after: 'phone' });
  assert.equal(await phone.run("document.querySelectorAll('.wall .tile').length"), rows("SELECT 1 FROM window_forms WHERE state <> 'sent'").length);
  // What a form asks is answered right there: one of two first, then the other, and the form goes on.
  const asked = row("SELECT id, match_id AS role FROM window_forms WHERE state = 'ask'"), left = () => row('SELECT COUNT(*) AS n FROM form_questions WHERE match_id = ? AND answered_at IS NULL', asked.role).n;
  await phone.click('.tile', 'Sunita Rao'); await phone.sees('dialog[open]', 'Can you work at weekends?'); await phone.quiet(); await look(phone, 'answer', ['phone', 'computer'], { after: 'phone' });
  assert.equal(await phone.run("document.querySelector('dialog[open] .btn.main').disabled"), true, 'nothing to save yet');
  await phone.click('dialog[open] .q-picks label', 'Sometimes'); await press(phone, 'dialog[open] .btn.main', 'Save 1 of 2', 'Saved. The form waits for the rest.'); assert.equal(left(), 1);
  await phone.click('.tile', 'Sunita Rao'); await phone.type('dialog[open] textarea', 'I like clear numbers.'); await press(phone, 'dialog[open] .btn.main', 'Save and go on', 'Saved. The form goes on by itself.');
  assert.deepEqual([left(), row('SELECT answer FROM form_questions WHERE match_id = ? AND ask_key = ?', asked.role, 'weekends').answer], [0, 'Sometimes']);
  // A form that is filled in: its page itself, live, over the whole screen, with the hand of the person who looks.
  await phone.click('.tile', 'Juniper Lane'); await phone.sees('dialog.ll[open]', 'Looks for the computer'); await look(phone, 'live-form', ['phone', 'tablet'], { after: 'phone' });
  assert.deepEqual(await phone.run("(() => { const box = document.querySelector('dialog.ll').getBoundingClientRect(); return [box.width === innerWidth, box.height === innerHeight]; })()"), [true, true]);
  await phone.click('dialog.ll .button', 'Close'); await phone.gone('dialog[open]');
  // The link of an alert opens that one form at once, and only once. A form that is gone says so.
  const ready = row("SELECT id FROM window_forms WHERE state = 'ready'").id;
  const linked = await open('admin', '#form/' + ready, 'phone');
  await linked.sees('dialog.ll[open]', 'Juniper Lane'); assert.equal(await linked.run('location.hash'), '#turn');
  await linked.reload(); await linked.sees('[aria-label="Your turn"]'); await linked.quiet(); assert.equal(await linked.run("document.querySelector('dialog[open]')"), null);
  await phone.run("location.hash = '#form/11111111-2222-4333-8444-555555555555'; 1"); await phone.sees('#app-toast', 'This form does not wait any more.');
  for (const [name, part] of [['Rooms', 'rooms'], ['Customers', 'customers'], ['Your turn', 'turn'], ['Live', 'live']]) { await phone.click('.dock button', name); await phone.until(`document.querySelector('.halls').dataset.show === '${part}'`); }

  // ---------- 8 One thing, two screens: the phone, the computer and Operations ----------
  const SOON = 8000; // the app asks every five seconds
  const shows = async (work) => { const at = performance.now(); await work(); slowest = Math.max(slowest, Math.round((performance.now() - at) / 100) / 10); };
  await phone.click('.dock button', 'Customers'); await phone.sees(card('Aoife Byrne'));
  await press(page, card('Aoife Byrne') + ' [role=switch]', undefined, 'On.');
  await shows(() => phone.until(`document.querySelector(${JSON.stringify(card('Aoife Byrne') + ' [role=switch]')}).getAttribute('aria-checked') === 'true'`, 'what the computer switched on shows on the phone', SOON));
  // Approved in Operations by somebody else: gone from "Your turn" here.
  const other = row("SELECT m.id, m.company FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id JOIN applydesk_queue q ON q.match_id = m.id WHERE v.ats_score = 90 AND m.candidate_id = 'conor' AND q.state = 'ready-to-decide'");
  await page.sees('[aria-label="Your turn"]', 'Aoife Byrne'); await page.quiet(); const before = await turns(); // her switch puts a CV there, and this page hears of it a moment after the press
  await call(`/api/staff/apply-queue/${other.id}/decide`, { who: 'admin', data: { decision: 'approve' } });
  await shows(() => page.until(`Number(document.querySelector('[aria-label="Your turn"] .count')?.textContent || 0) === ${before - 1}`, 'what was approved in Operations', SOON));
  // What a computer does just now moves on the screen without all the numbers being read again.
  await page.quiet();
  put("UPDATE engine_runs SET state = 'working', step = 'write', done = 3, total = 5, beat_at = ? WHERE candidate_id = 'conor'", iso(0));
  const until = page.requests.length;
  await page.until("document.querySelector('.top .doing').textContent.includes('3 of 5')", 'the step of the computer', SOON);
  const questions = [...new Set(page.requests.slice(until).map((one) => one.replace(/=.*/, '')))]; // the forms have a clock of their own, and it may strike now
  assert.deepEqual(questions.filter((one) => one !== 'GET /api/staff/window'), ['GET /api/staff/app/pulse?since'], 'the small question alone');
  // Every place in Operations that the app leads to is there, and it is the right one.
  const ops = await browser.open('owner', '/staff#your-alerts', { width: 1536, height: 700 }); seen.push(ops);
  await ops.sees('dialog[open], .d-sheet', 'Your alerts'); await ops.quiet();
  assert.deepEqual(await ops.run("[location.hash, Boolean(document.querySelector('.s-view.is-active'))]"), ['', true], 'the address is the one of the page behind it');
  await ops.press('Escape'); await ops.gone('.d-sheet', 'Your alerts');
  await ops.run("location.hash = '#apply-queue'; 1"); await ops.until("document.getElementById('apply-queue').classList.contains('is-active')"); await ops.quiet();
  await ops.run("location.hash = '#your-alerts'; 1"); await ops.sees('.d-sheet', 'Your alerts');
  assert.equal(await ops.run("document.getElementById('apply-queue').classList.contains('is-active')"), true, 'it opens over the page that is there');
  await ops.press('Escape'); await ops.gone('.d-sheet', 'Your alerts');
  for (const [place, css, text] of [['customers?customer=eva&tab=services', '[role=tab][aria-selected=true]', 'Services'], ['customers?customer=conor&tab=account', '[role=tab][aria-selected=true]', 'Account'], ['customers?customer=conor&tab=resume', '[role=tab][aria-selected=true]', 'CVs'],
    ['customers?customer=conor&tab=details', '[role=tab][aria-selected=true]', 'Details'], [`customers?customer=conor&tab=resume&job=${other.id}`, '.cd-ws', other.company]]) {
    await ops.run(`location.hash = ${JSON.stringify('#' + place)}; 1`); await ops.sees(css, text); await ops.quiet();
    await ops.run("document.querySelector('dialog.cd-ws[open]')?.close(); 1"); await ops.gone('dialog.cd-ws[open]');
  }
  for (const [place, view] of [['computers', 'team'], ['control?view=rules', 'control'], ['control?view=rules&page=templates', 'control'], ['control?view=outreach', 'control'], ['hiring-contacts?view=people', 'hiring-contacts'], ['customers', 'customers']]) {
    await ops.run(`location.hash = ${JSON.stringify('#' + place)}; 1`); await ops.until(`document.getElementById('${view}').classList.contains('is-active')`, place + ' opens ' + view); await ops.quiet();
  }
  // And back: the button to the app stands at the top of Operations.
  await ops.click('#s-app', 'ApplyJet'); await ops.sees('.top strong', 'ApplyJet'); await ops.quiet();
  // On a phone too, with its name and on every page: one press, no picture to scan and no second log-in. The bar stays one row, and nothing is cut off.
  for (const width of [320, 360, 390, 430]) {
    const pocket = await browser.open('owner', '/staff', { width, height: 800, theme: width === 390 ? 'dark' : 'light', phone: true });
    await pocket.sees('#s-app'); await pocket.quiet();
    const bar = await pocket.run(`(() => { const all = [...document.querySelectorAll('.s-top .wordmark, #s-search, #s-app, #s-bell, #staff-account-button')].filter((one) => one.checkVisibility()).map((one) => one.getBoundingClientRect()); return { many: all.length, cut: all.some((box) => box.left < 0 || box.right > innerWidth), rows: Math.max(...all.map((box) => box.top)) >= Math.min(...all.map((box) => box.bottom)), over: all.some((a, n) => all.some((b, m) => m > n && a.left < b.right - 1 && b.left < a.right - 1)), high: document.getElementById('s-app').offsetHeight, wide: document.documentElement.scrollWidth > innerWidth }; })()`);
    assert.deepEqual(bar, { many: 5, cut: false, rows: false, over: false, high: 44, wide: false }, 'the top bar of Operations at ' + width);
    if (width > 345) assert.ok(await pocket.run("document.querySelector('#s-app span').getBoundingClientRect().width > 40"), 'the button says its name');
    if (process.env.PICTURES) await writeFile(`${process.env.PICTURES}/ops-button-${width}.png`, Buffer.from((await pocket.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await pocket.click('#s-app'); await pocket.until("location.pathname === '/staff/app'"); await pocket.sees('.goal'); await pocket.quiet(); seen.push(pocket);
  }

  assert.deepEqual(seen.flatMap((each) => each.problems), [], 'nothing went wrong unseen');
  assert.deepEqual(seen.flatMap((each) => each.dialogs), []);
} finally { await browser.close(); }
console.log(`The ApplyJet app: the numbers twice, who may ask, every customer with the five services, what stands behind each number, on and off, the large button, "Your turn" from the best CV to a pasted advert, facts and CVs, jobs and real forms, live on a phone; a press shows on the other screens after ${slowest} s at the most; every place in Operations is there.`);
