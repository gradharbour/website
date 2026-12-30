// Emails with tips and offers in a real Chrome, as a person uses them (docs/EMAIL-MARKETING.md). An owner writes one in Growth, sends a test, sends it, stops it and lets it go on. An admin ticks
// accounts on the Database page, on a phone. A customer is asked once, says no, changes it under Details, and unsubscribes with the link in the email.
// What left is read at a made-up sender, what was saved in the database. Nobody in it is real. What the server decides is check-mailings.mjs.
import assert from 'node:assert/strict';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, worker } from '../scripts/data-world.mjs';

const world = await makeWorld(['use']), { env, add, put, row } = world, ROUTE = '/api/staff/mailings';
env.GRADHARBOUR_RESEND_KEY = 're_' + 'k'.repeat(24);
put('DELETE FROM mailings');
const account = (id, tips = null) => {
  const name = id[0].toUpperCase() + id.slice(1);
  add('candidates', { id, email: id + '@example.com', created_at: iso(-20), tips, tips_at: tips && iso(-9) });
  add('candidate_profiles', { candidate_id: id, name: name + ' Account', location: 'Cork', education_level: '', target_roles: '', skills: '', employment_preferences: '', updated_at: iso(-20) });
  if (tips) add('crm_people', { id: 'p-' + id, email: id + '@example.com', first_name: name, last_name: 'Account', kind: 'graduate', lifecycle: 'lead', source: 'account', candidate_id: id, consent: 'opt_in', consent_at: iso(-9), consent_note: 'Said yes in their dashboard',
    created_by: 'website', created_at: iso(-20), updated_by: 'website', updated_at: iso(-9) });
};
// 22 accounts that agreed. The site had one contact who did, and one account that was not asked yet (ben).
for (let n = 1; n <= 22; n += 1) account('yes' + String(n).padStart(2, '0'), 'yes');
account('silent');

// The sender: what it got, and whether it works.
const mails = [], really = globalThis.fetch;
let works = true, lost = false;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.resend.com/')) return really(url, init);
  if (!init.headers['idempotency-key'].startsWith('mailing')) return Response.json({}); // alerts of the site go the same way
  if (!works) return Response.json({ message: 'no' }, { status: 403 });
  mails.push([].concat(JSON.parse(init.body)));
  return Response.json({});
};
const last = () => mails.at(-1), to = () => last().flatMap((letter) => letter.to).sort();
// Our site, whose answer to the next Send gets lost on the way: the email went, and the page does not know it.
const site = { async fetch(request, ...more) {
  const answer = await worker.fetch(request, ...more);
  if (!lost || request.method !== 'POST' || new URL(request.url).pathname !== ROUTE) return answer;
  lost = false;
  return Response.json({ error: 'The connection broke. Try again.' }, { status: 502 });
} };

const browser = await openBrowser('email marketing', { worker: site, env, people: { owner: as('owner'), admin: as('admin'), desk: as('desk'), ben: as('ben'), ada: as('ada'), stranger: {} } });
if (!browser) { console.log('email marketing: no local Chrome, skipped.'); process.exit(0); }

const said = (page, words) => page.sees('.mg-foot .portal-feedback', words), toast = (page, words) => page.sees('.d-toasts', words), at = (page) => page.run('document.activeElement.dataset.id ?? document.activeElement.id');
const gone = (page) => page.until("!document.querySelector('.d-sheet')?.checkVisibility()", 'the sheet to close');
const off = (page) => page.run("[...document.querySelectorAll('.mg-foot button')].map((one) => one.disabled)");
const line = (page, title) => page.run(`[...document.querySelectorAll('#mailings-list .dp-row')].find((one) => one.innerText.includes(${JSON.stringify(title)}))?.innerText.replace(/\\s+/g, ' ')`);
const fits = async (page, what) => assert.ok(await page.run('document.documentElement.scrollWidth <= innerWidth'), what + ' scrolls sideways');
const facts = (page) => page.run("Object.fromEntries([...document.querySelectorAll('.mg-one .cd-facts > *')].map((one) => one.innerText.split(/\\n+/).map((part) => part.trim()).filter(Boolean)).filter((pair) => pair.length === 2))");

try {
  // ---------- What is missing ----------
  const page = await browser.open('owner', '/staff#mailings', { width: 1440, height: 900 });
  await page.sees('#mailings-list', 'Nothing can go out yet. The company’s postal address has to stand under every such email, and it is empty');
  assert.match(await page.text('#mailings-who'), /^23 people agreed to tips and offers\. \d+ did not agree yet\.$/);
  await page.click('#mailings-new');
  await page.sees('.mg-missing', 'Nothing can go out yet.');
  assert.deepEqual(await off(page), [true, true], 'neither a test nor the email goes without it');
  await page.click('.mg-missing a', 'Open Settings');
  await gone(page);
  await page.until("location.hash === '#settings'", 'the page Settings');
  put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('company', ?, 'owner@example.com', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ legalName: 'GradHarbour Test Ltd', registeredAddress: '1 Made Up Street, Dublin' }), iso());
  await page.goto('/staff#mailings');
  await page.click('#refresh-funnel');
  await page.sees('#mailings-list', 'Nothing was sent yet. Press New email to write the first one.');

  // ---------- Written, and a test ----------
  await page.click('#mailings-new');
  await page.sees('.mg-who', '22 people get it.');
  await page.click('[data-id=send]');
  await said(page, 'Write the subject.');
  assert.equal(await page.run('document.activeElement.name'), 'subject');
  await page.type('.mg-form [name=subject]', 'Three tips for a career fair');
  await page.click('[data-id=send]');
  await said(page, 'Write the text.');
  assert.equal(await page.run('document.activeElement.name'), 'body');
  await page.type('.mg-form [name=body]', 'Bring two CVs.\n\nAsk <b>one</b> good question.');
  await page.pick('.mg-form [name=link]', 'call');
  assert.equal(await page.text('.mg-side .te-mail'), 'Three tips for a career fair GradHarbour Hi (first name), Bring two CVs. Ask <b>one</b> good question. Book a call '
    + 'You get this email because you agreed to career tips and offers from GradHarbour. Unsubscribe GradHarbour Test Ltd, 1 Made Up Street, Dublin');
  await page.click('.mg-group', 'Contacts');
  await page.sees('[data-id=send]', 'Send to 23 people');
  await page.click('.mg-group', 'Accounts without a service');
  await page.sees('[data-id=send]', 'Send to 1 person');
  await page.click('.mg-group', 'Contacts');
  await page.sees('.mg-who', 'Choose who gets it.');
  assert.deepEqual(await off(page), [false, true], 'a test goes to oneself, so it needs nobody');
  await page.click('[data-id=test]');
  await said(page, 'The test is on its way to your own email.');
  assert.deepEqual([mails.length, to(), last()[0].subject, await at(page)], [1, ['owner@example.com'], '[Test] Three tips for a career fair', 'test']);
  works = false;
  await page.click('[data-id=test]');
  await said(page, 'The test was not sent (resend 403).');
  works = true;
  // The words stay on this device.
  await page.reload();
  await page.click('#mailings-new');
  await page.sees('.mg-who', '22 people get it.');
  assert.deepEqual(await page.run("[...document.querySelectorAll('.mg-form [name]')].map((box) => box.value)"), ['Three tips for a career fair', 'Bring two CVs.\n\nAsk <b>one</b> good question.', 'call']);

  // ---------- Sent, and never twice ----------
  await page.click('.mg-group', 'Contacts');
  await page.click('[data-id=send]', 'Send to 23 people');
  await page.sees('.te-ask', 'Send it now to 23 people? The first 20 get it now, the others by themselves in the daytime, at most 40 a day.');
  assert.equal(await at(page), 'yes');
  await page.click('.mg-foot button', 'Go back');
  assert.deepEqual([await at(page), mails.length], ['send', 1], 'nothing goes before the last yes');
  lost = true;
  await page.click('[data-id=send]'); await page.click('[data-id=yes]');
  await said(page, 'The connection broke. Try again.');
  await page.until("[...document.querySelectorAll('#mailings-list .dp-row')].some((one) => one.innerText.includes('Three tips'))", 'the list behind the sheet to show the email that did go');
  await page.click('[data-id=send]'); await page.click('[data-id=yes]');
  await toast(page, 'Sent to 20 of 23 people. The others get it by themselves.');
  await gone(page);
  assert.deepEqual([mails.length, last().length, row('SELECT COUNT(*) AS n FROM mailings').n], [2, 20, 1], 'pressed twice, sent once');
  assert.match(await line(page, 'Three tips'), /^Three tips for a career fair Going out 20 of 23 people · Accounts without a service and contacts · by /);
  await page.until("document.activeElement.id === 'mailings-new'", 'the button to have the keyboard again');

  // ---------- Stopped, taken back, and once more ----------
  await page.click('#mailings-list .dp-title', 'Three tips');
  await page.sees('.mg-people', 'Got it');
  let now = await facts(page);
  assert.deepEqual([now['Got it'], now['Still to come'], now.To], ['20 of 23 people', '3 people', 'Accounts without a service and contacts']);
  assert.equal(await page.run("[...document.querySelectorAll('.mg-person')].filter((one) => one.checkVisibility()).length"), 8, 'a long list is folded');
  await page.click('.mg-more button', 'Show all 23');
  await page.sees('.mg-person', 'Waits');
  await page.click('.mg-one button', 'Stop');
  await toast(page, 'Stopped. 3 people do not get it.');
  await page.sees('.mg-person', 'Does not get it');
  now = await facts(page);
  assert.deepEqual([now.Status, now['Do not get it'], mails.length], ['Stopped', '3 people', 2]);
  await page.click('.d-toasts .wk-undo');
  await toast(page, 'It goes on.');
  await page.until("[...document.querySelectorAll('.mg-one .cd-facts > *')].some((one) => one.innerText.includes('Sent'))", 'the rest to get it');
  assert.deepEqual([mails.length, last().length, (await facts(page))['Got it']], [3, 3, '23 people']);
  await page.press('Escape');
  await gone(page);
  assert.match(await line(page, 'Three tips'), /^Three tips for a career fair Sent 23 people/);
  assert.equal(await page.run('document.activeElement.textContent'), 'Three tips for a career fair', 'the line has the keyboard again');

  // Its words once more. Everybody had one this week, so nobody gets it before the box is ticked, and forty a day is the most.
  await page.click('#mailings-list .dp-title', 'Three tips');
  await page.click('.mg-one button', 'Use again');
  await page.sees('#d-sheet-title', 'Use it again');
  await page.sees('.mg-who', 'Nobody can get it now.');
  assert.deepEqual(await off(page), [false, true]);
  await page.click('.mg-to .crm-check', 'Also to the 23 who got one in the last 7 days');
  await page.type('.mg-form [name=subject]', 'Once more');
  await page.click('[data-id=send]', 'Send to 23 people'); await page.click('[data-id=yes]');
  await toast(page, 'Sent to 17 of 23 people. The others get it by themselves.');
  await gone(page);
  assert.deepEqual([mails.length, last().length], [4, 17]);
  // A colleague stops it: the page says so by itself.
  await world.call(ROUTE + '/' + row("SELECT id FROM mailings WHERE subject = 'Once more'").id, { data: { act: 'stop' }, who: 'admin' });
  await page.run("dispatchEvent(new CustomEvent('gh:changed', { detail: { all: false, changes: [{ area: 'mailings' }], leads: [] } }))");
  await page.sees('#mailings-list', 'Stopped');
  assert.match(await line(page, 'Once more'), /^Once more Stopped 17 of 23 people/);
  await page.click('#mailings-new');
  await page.sees('.mg-who', 'Nobody can get it now.');
  assert.deepEqual(await page.run("[...document.querySelectorAll('.mg-form [name]')].map((box) => box.value)"), ['', '', ''], 'the next email starts empty');
  assert.deepEqual(page.problems.filter((one) => !/50[02]/.test(one)), []);
  await page.close();
  console.log('PASS Growth on a computer: what is missing, a test, the last question, sent once though the answer got lost, stopped, taken back, used again');

  // ---------- Accounts that were ticked, on a phone ----------
  put('UPDATE mailing_sends SET sent_at = ? WHERE sent_at IS NOT NULL', iso(-8));
  const phone = await browser.open('admin', '/staff#database?kind=account', { width: 390, height: 844 });
  for (const name of ['Yes01 Account', 'Yes02 Account', 'Silent Account']) await phone.click(`.dp-kind-list input[aria-label="Choose ${name}"]`);
  await fits(phone, 'the bar');
  await phone.click('.dp-bar button', 'Email 3');
  await phone.sees('.mg-who', '2 people get it. 1 did not agree yet.');
  assert.equal(await phone.text('.mg-to legend'), 'To the 3 accounts you ticked');
  await fits(phone, 'the sheet');
  await phone.sideways((name) => fits(phone, name));
  assert.ok(await phone.run("[...document.querySelectorAll('.mg-write button, .mg-write input:not([type=checkbox]), .mg-write select')].every((one) => one.getBoundingClientRect().height >= 40)"), 'everything is large enough for a finger');
  await phone.type('.mg-form [name=subject]', 'Only for you');
  await phone.type('.mg-form [name=body]', 'A free look at your CV.');
  await phone.click('[data-id=send]', 'Send to 2 people');
  await phone.sees('.te-ask', 'Send it now to 2 people?');
  await phone.click('[data-id=yes]');
  await toast(phone, 'Sent to 2 people.');
  await gone(phone);
  assert.deepEqual([to(), await phone.run('location.hash')], [['yes01@example.com', 'yes02@example.com'], '#database?kind=account'], 'only who agreed, and one is where one was');
  // The answer got lost, and the words are changed before the next press. That is another email: it is not taken for the one that went.
  for (const name of ['Yes03 Account', 'Yes04 Account']) await phone.click(`.dp-kind-list input[aria-label="Choose ${name}"]`);
  await phone.click('.dp-bar button', 'Email');
  await phone.type('.mg-form [name=subject]', 'First words');
  await phone.type('.mg-form [name=body]', 'A free look at your CV.');
  lost = true;
  await phone.click('[data-id=send]'); await phone.click('[data-id=yes]');
  await said(phone, 'The connection broke. Try again.');
  await phone.type('.mg-form [name=subject]', 'Other words');
  await phone.click('[data-id=send]'); await phone.click('[data-id=yes]');
  await said(phone, 'Nobody');
  assert.deepEqual([to(), last()[0].subject, row("SELECT COUNT(*) AS n FROM mailings WHERE subject = 'Other words'").n], [['yes03@example.com', 'yes04@example.com'], 'First words', 0], 'who had one a moment ago gets no second one');
  await phone.press('Escape');
  await gone(phone);
  await phone.goto('/staff#mailings');
  await phone.sees('#mailings-list', 'Only for you');
  await fits(phone, 'Growth');
  await phone.click('#mailings-list .dp-title', 'Only for you');
  await phone.sees('.mg-people', 'yes01@example.com');
  assert.equal((await facts(phone)).To, 'Chosen accounts');
  await fits(phone, 'one email');
  assert.deepEqual(phone.problems.filter((one) => !/502|409/.test(one)), []);
  await phone.close();
  const desk = await browser.open('desk', '/staff#growth');
  await desk.quiet();
  assert.deepEqual([await desk.run("document.getElementById('mailings').checkVisibility()"), desk.requests.filter((one) => one.includes('mailing'))], [false, []], 'nobody else sees it, and nothing is asked for');
  await desk.close();
  console.log('PASS ticked accounts on a phone: only who agreed gets it, and the other roles see nothing of it');

  // ---------- The customer ----------
  const tips = (id) => row('SELECT c.tips, (SELECT consent FROM crm_people WHERE email = c.email) AS consent FROM candidates c WHERE c.id = ?', id);
  const ben = await browser.open('ben', '/dashboard', { width: 390, height: 844 });
  await ben.sees('.c-next-item.is-ask', 'Career tips and offers by email?');
  await fits(ben, 'the question');
  browser.answer('ben', 'PUT /api/me/tips', 500, { error: 'Not saved. Try again.' });
  await ben.click('.c-next-answers button', 'Yes');
  await ben.sees('#page-said', 'Not saved. Try again.');
  browser.answer('ben', 'PUT /api/me/tips');
  await ben.click('.c-next-answers button', 'No, thanks');
  await ben.sees('#page-said', 'We send you no tips or offers.');
  await ben.gone('.is-ask');
  assert.deepEqual([tips('ben').tips, await at(ben)], ['no', 'home-title']);
  await ben.reload();
  await ben.sees('.c-next');
  await ben.quiet();
  assert.equal(await ben.run("document.querySelectorAll('.is-ask').length"), 0, 'nobody is asked twice');
  await ben.goto('/dashboard#your-emails');
  await ben.run("document.getElementById('your-emails').open = true");
  await ben.click('#tips-line');
  await ben.sees('#page-said', 'Thank you. You can stop at any time');
  assert.deepEqual(tips('ben'), { tips: 'yes', consent: 'opt_in' });
  // The box shows how it is: after the page was opened anew, and when a change was not saved.
  await ben.reload();
  await ben.run("document.getElementById('your-emails').open = true");
  await ben.until("document.getElementById('tips-on').checked", 'the box to be ticked');
  browser.answer('ben', 'PUT /api/me/tips', 500, { error: 'Not saved. Try again.' });
  await ben.click('#tips-line');
  await ben.until("[...document.querySelectorAll('#your-emails .portal-feedback')].some((one) => one.textContent.includes('Not saved. Try again.'))", 'the box to say so');
  assert.deepEqual([await ben.run("document.getElementById('tips-on').checked"), tips('ben').tips], [true, 'yes'], 'what was not saved is not shown as if it was');
  browser.answer('ben', 'PUT /api/me/tips');
  // The email itself, and the link in it: a page with one button, for somebody who is not logged in.
  await world.call(ROUTE, { data: { id: crypto.randomUUID(), accounts: ['ben'], subject: 'For Ben', body: 'Hello again.' } }, 201);
  const link = new URL(/Unsubscribe: (\S+)/.exec(last()[0].text)[1]), guest = await browser.open('stranger', link.pathname + link.search, { width: 390, height: 844 });
  await guest.sees('h1', 'Unsubscribe from tips and offers');
  assert.equal(tips('ben').tips, 'yes', 'a program that only opens the link changes nothing');
  await guest.click('button', 'Unsubscribe');
  await guest.sees('h1', 'You are unsubscribed');
  assert.deepEqual([tips('ben'), row("SELECT unsubscribed AS n FROM mailings WHERE subject = 'For Ben'").n, guest.problems], [{ tips: 'no', consent: 'none' }, 1, []]);
  await guest.close();
  await ben.reload();
  await ben.run("document.getElementById('your-emails').open = true");
  await ben.sees('#tips-line');
  assert.equal(await ben.run("document.getElementById('tips-on').checked"), false, 'the box under Details knows it');
  assert.deepEqual(ben.problems.filter((one) => !/500/.test(one)), []);
  await ben.close();
  // Who has a service is not asked, and finds the box. The team looks at somebody's dashboard and answers nothing for them.
  const ada = await browser.open('ada', '/dashboard');
  await ada.sees('.c-next');
  await ada.quiet();
  assert.equal(await ada.run("document.querySelectorAll('.is-ask').length"), 0);
  await ada.goto('/dashboard#your-emails');
  await ada.run("document.getElementById('your-emails').open = true");
  await ada.sees('#tips-line', 'Email me career tips and offers. I can stop at any time.');
  await ada.close();
  const team = await browser.open('owner', '/dashboard?customer=silent');
  await team.sees('.c-next');
  await team.quiet();
  assert.equal(await team.run("document.querySelectorAll('.is-ask').length"), 0, 'the question is for the person alone');
  await team.goto('/dashboard?customer=silent#your-emails');
  await team.run("document.getElementById('your-emails').open = true");
  await team.sees('#tips-line');
  assert.equal(await team.run("document.getElementById('tips-on').disabled"), true);
  await team.close();
  console.log('PASS the customer: asked once, the box under Details, the link in the email, and nothing the team could answer for them');
} finally { await browser.close(); }
process.exit(0);
