import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { fillApp } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, day, iso, makeWorld, worker } from '../scripts/data-world.mjs';

// The tab "HR emails" of the ApplyJet app (dist/staff-app-hr.js) in a real Chrome. Every button is pressed as a person does it, and what it did is read from the database. Each state is
// measured on a computer, a tablet and a phone, light and dark, with the letters of this computer and with wider ones. What may go, when and to whom is decided by the server:
// check-outreach.mjs and check-outreach-send.mjs. PICTURES=<folder> keeps a picture of each state. Nobody in it is real, and no email leaves.
const site = await makeWorld(['use']);
await fillApp(site);
const { add, call, put, row, rows } = site;
add('outreach_mails', { id: 'o-conor-second', candidate_id: 'conor', parent_id: 'o-conor-8', email: 'hr8@conor-made-up.example', company: 'Harrowgate Trust', kind: 'inbox', step: 2, subject: 'Hello from conor', body: 'I would still like to work with you.', state: 'sent', taken_at: iso(-0.2), sent_at: iso(-0.2), made_at: iso(-1), updated_at: iso(-0.2) });
const browser = await openBrowser('HR emails in the app', { worker, env: site.env, people: { owner: as('owner'), admin: as('admin') } });
if (!browser) { console.log('Skipped the HR emails in the app: no Chrome on this computer.'); process.exit(0); }

const OWNER = 'owner@example.com', SIZES = { computer: [1536, 860, 'light', false], tablet: [820, 1180, 'dark', true], phone: [390, 844, 'light', true] };
const mail = (id) => row('SELECT * FROM outreach_mails WHERE id = ?', id), to = (email) => row("SELECT * FROM outreach_mails WHERE email = ? AND state <> 'stopped' ORDER BY made_at DESC LIMIT 1", email);
const draft = () => row("SELECT id, choice_json AS choice FROM outreach_rounds WHERE state = 'draft'"), own = (id = 'conor') => JSON.parse(row('SELECT outreach_json AS json FROM applydesk_autopilot WHERE candidate_id = ?', id).json);
const allowed = () => JSON.parse(row("SELECT value FROM crm_settings WHERE key = 'outreach_switch'").value), dublin = (at) => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Dublin' });

async function open(who, id, size, first = '#hr-state h2') {
  const [width, height, theme, phone] = SIZES[size], page = await browser.open(who, `/staff/app#c/${id}/hr`, { width, height, theme, phone }), source = 'navigator.clipboard.writeText = async (text) => { window.copied = text; }; window.open = (url) => { window.opened = url; };';
  await page.ask('Page.addScriptToEvaluateOnNewDocument', { source });
  await page.run(source + '1');
  await page.sees(first);
  await page.quiet();
  seen.push(page);
  return page;
}
const again = async (page) => { await page.reload(); await page.sees('#hr-state h2', 'HR emails'); await page.quiet(); };
// A press and what the page says about it. Once it says so, the database holds it.
async function press(page, css, text, said) {
  await page.run("document.getElementById('app-toast')?.remove(); window.opened = ''; 1");
  await page.click(css, text);
  if (said) await page.sees('#app-toast', said);
  await page.quiet();
}
const choose = async (page, css, value, said) => { await page.run("document.getElementById('app-toast')?.remove(); 1"); await page.pick(css, value); if (said) await page.sees('#app-toast', said); await page.quiet(); };
const count = (page, css) => page.run(`document.querySelectorAll(${JSON.stringify(css)}).length`), opened = (page) => page.run('window.opened'), copied = (page) => page.run('window.copied');
const listed = (page, name) => page.run(`Number(sight('#hr-list .filter button', ${JSON.stringify(name)}).querySelector('.num').textContent)`); // the number beside the name of a list
const card = (id) => `.mail[data-keep="${id}"]`;
const unfold = async (page, id) => { if (!await page.run(`document.querySelector(${JSON.stringify(card(id))}).open`)) await page.click(card(id) + ' > summary'); };

// Nothing stands out at the side, no word is cut, every word can be read, nothing that is pressed on a phone is smaller than a finger, and no word of the program is shown.
const MEASURE = `(phone) => {
  const root = document.querySelector('dialog[open]') ?? document.querySelector('[role=tabpanel]'), faults = [];
  const parts = (text) => { const all = (text.match(/[\\d.]+/g) || []).map(Number), many = /^color/.test(text) ? 255 : 1; return [all[0] * many, all[1] * many, all[2] * many, all[3] ?? 1]; };
  const over = ([r, g, b, a], under) => [r, g, b].map((one, index) => one * a + under[index] * (1 - a));
  const ground = (node) => { const all = []; for (let at = node; at; at = at.parentElement) all.unshift(parts(getComputedStyle(at).backgroundColor)); return all.reduce((under, one) => over(one, under), [255, 255, 255]); };
  const light = (color) => { const [r, g, b] = color.map((one) => one / 255).map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  if (document.documentElement.scrollWidth > innerWidth) faults.push('the page scrolls sideways');
  for (const node of root.querySelectorAll('*')) {
    if (!node.checkVisibility({ visibilityProperty: true }) || node.closest('svg')) continue;
    const at = node.getBoundingClientRect(), what = node.tagName + ' ' + (node.getAttribute('aria-label') || node.textContent).trim().slice(0, 50), box = node.closest('.card, dialog')?.getBoundingClientRect();
    if (at.width && box && !node.closest('.filter > *') && (at.right > box.right + 1 || at.left < box.left - 1)) faults.push(what + ' stands out'); // a row of lists is moved sideways by a finger
    if (node.matches('.btn, .chip, h2, label') && node.scrollWidth > node.clientWidth + 1) faults.push(what + ' is cut');
    if (phone && node.matches('.btn, select, input:not([type=checkbox]), textarea, summary, .hr-tick') && at.height < 38) faults.push(what + ' is ' + at.height + ' high');
    if ([...node.childNodes].some((kid) => kid.nodeType === 3 && kid.data.trim()) && !node.closest(':disabled')) {
      const under = ground(node), [x, y] = [light(over(parts(getComputedStyle(node).color), under)), light(under)].sort((a, b) => b - a);
      if ((x + 0.05) / (y + 0.05) < 4.5) faults.push(what + ' is hard to read: ' + ((x + 0.05) / (y + 0.05)).toFixed(2));
    }
  }
  if (/\\b(?:undefined|null|NaN)\\b|\\[object/.test(root.innerText)) faults.push('a word of the program: ' + root.innerText.slice(0, 400));
  if (root.querySelector('[placeholder]')) faults.push('a box with an example in it');
  return faults;
}`;
const seen = [];
async function look(page, name, sizes = Object.keys(SIZES)) {
  const shape = ([width, height, theme, phone]) => Promise.all([page.ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone }), page.ask('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: phone ? 5 : 1 }),
    page.ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: theme }] })]);
  for (const size of sizes) {
    await shape(SIZES[size]);
    await page.quiet();
    if (process.env.PICTURES) {
      await page.ask('Page.bringToFront', {}); // a tab behind another one is not always painted, and then no picture comes
      await writeFile(`${process.env.PICTURES}/${name}-${size}.png`, Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    for (const letters of ['', "const wide = new CSSStyleSheet(); wide.replaceSync('* { font-family: Verdana, DejaVu Sans, sans-serif !important; letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [wide]; "])
      assert.deepEqual(await page.run(`(() => { ${letters}const faults = (${MEASURE})(${size !== 'computer'}); document.adoptedStyleSheets = []; return faults; })()`), [], `${name}, ${size}${letters && ', wide letters'}`);
  }
  await shape(SIZES.computer);
  await page.quiet();
}

try {
  const page = await open('owner', 'conor', 'computer');

  // ---------- 1 What stands there: his numbers and nobody else's ----------
  const days = rows("SELECT sent_at AS at FROM outreach_mails WHERE candidate_id = 'conor'").map(({ at }) => dublin(at)), fourteen = Array.from({ length: 14 }, (_, index) => dublin(iso(index - 13)));
  await page.sees('#hr-state', `10 sent in 7 days, ${days.filter((one) => one === fourteen[13]).length} of them today · 1 answer · 1 interested`);
  assert.deepEqual(await page.run("[...document.querySelectorAll('#hr-days .bars i')].map((bar) => Number(bar.dataset.count))"), fourteen.map((one) => days.filter((at) => at === one).length), 'a bar for each day, only with his emails');
  await look(page, 'start');
  assert.equal(await count(page, '#hr-list .mail'), 5);
  await page.sees('#hr-list .mail', 'second email');
  await press(page, '#hr-list button', 'Show 5 more');
  assert.equal(await count(page, '#hr-list .mail'), 10);
  const past = fourteen.findIndex((one, index) => index < 13 && days.includes(one)), many = days.filter((at) => at === fourteen[past]).length;
  await press(page, `#hr-days .bars button:nth-child(${past + 1})`);
  await page.sees('#hr-list', `${many} email${many === 1 ? '' : 's'} sent on`);
  assert.equal(await count(page, '#hr-list .mail'), many, 'a bar shows the emails of its day');
  await press(page, '#hr-list button', 'Show all days');
  assert.equal(await count(page, '#hr-list .mail'), 5);
  await press(page, '#hr-list .filter button', 'Answered');
  assert.equal(await count(page, '#hr-list .mail'), 1);
  await press(page, '#hr-list .filter button', 'Sent');
  await page.click('#hr-list .mail summary', 'Aldermoor');
  await page.sees('#hr-list .hr-letter', 'I would like to work with you.');

  // ---------- 2 Answers that wait ----------
  await press(page, '#hr-answers button', 'Copy', 'Address copied.');
  assert.equal(await copied(page), 'hr0@conor-made-up.example');
  await press(page, '#hr-answers button', 'Open the mailbox');
  assert.equal(await opened(page), 'https://mail.google.com/mail/?authuser=conor.jobs%40example.com#search/hr0%40conor-made-up.example', 'the mailbox that sent it, with this conversation');
  await page.click('#hr-answers summary', 'Our email');
  await page.sees('#hr-answers .hr-letter', 'I would like to work with you.');
  for (const [n, answer, text] of [[1, 'unclear', 'Please send it to the usual place.'], [2, 'interested', 'Sounds good, who are you?'], [3, 'interested', 'Could you come in on Tuesday at 11?\n\nWe are at the end of the long street behind the station, and the door is green.'], [4, 'somebody', 'Please write to my colleague.']])
    put('UPDATE outreach_mails SET answer = ?2, answer_text = ?3, answer_from = email || ?4, answer_at = ?5, site = ?6 WHERE id = ?1', 'o-conor-' + n, answer, text, n === 1 ? ' (sender not proven)' : '', iso(-n / 24), ['', 'aldermoor', 'brindlewick', 'calder-finch', 'dunmarrow'][n] + '.example');
  await again(page);
  assert.equal(await count(page, '#hr-answers .hr-said'), 3);
  await press(page, '#hr-answers button', 'Show 2 more');
  assert.equal(await count(page, '#hr-answers .hr-said'), 5);
  await look(page, 'answers');
  // Somebody else was faster: it is said, the page reads again, and the next press counts.
  browser.hush('owner', true); put('UPDATE outreach_mails SET updated_at = ? WHERE id = ?', iso(-0.001), 'o-conor-2');
  await press(page, '[aria-label="Answered: Brindlewick"]', undefined, 'This answer has changed. Look at it again.'); browser.hush('owner');
  assert.equal(mail('o-conor-2').answered_by, null);
  await press(page, '[aria-label="Answered: Brindlewick"]', undefined, 'Noted as answered.');
  assert.equal(mail('o-conor-2').answered_by, OWNER);
  await page.gone('#hr-answers', 'Brindlewick');
  await choose(page, '[aria-label="What the answer of Aldermoor means"]', 'notnow', 'Noted: Not now.');
  assert.deepEqual([mail('o-conor-1').answer, mail('o-conor-1').answered_by], ['notnow', OWNER]);
  await page.gone('#hr-answers', 'Aldermoor');
  // A "no" is asked again, because it counts for every customer.
  const means = '#hr-answers [aria-label="What the answer of Dunmarrow means"]';
  await choose(page, means, 'stop');
  await page.sees('dialog[open] h2', 'Never write to hr4@conor-made-up.example again?');
  await look(page, 'never', ['phone']);
  await press(page, 'dialog[open] button', 'Cancel');
  assert.deepEqual([mail('o-conor-4').answer, await page.run(`document.querySelector(${JSON.stringify(means)}).value`)], ['somebody', 'somebody'], 'Cancel changes nothing');
  await choose(page, means, 'company');
  await page.sees('dialog[open] h2', 'Never write to anybody at Dunmarrow again?');
  await press(page, 'dialog[open] button', 'Never again', 'On the list of people we never write to.');
  assert.equal(mail('o-conor-4').answer, 'stop');
  assert.deepEqual(rows('SELECT email FROM hiring_contact_optouts ORDER BY email').map(({ email }) => email), ['*@dunmarrow.example', 'hr4@conor-made-up.example']);
  // Our own answer: what is refused stays in the window with the words that were typed, also when it is closed and opened again.
  await press(page, '[aria-label="Write an answer to Calder Finch"]');
  await page.click('dialog[open] [type=submit]', 'Send from the mailbox');
  await page.sees('dialog[open] [role=alert]', 'Write the answer first.');
  await page.type('dialog[open] textarea', 'Thank you. Please write to me at somebody.else@example.net.');
  await page.click('dialog[open] [type=submit]');
  await page.sees('dialog[open] [role=alert]', 'An address in it is not the customer');
  await look(page, 'write');
  await page.press('Escape');
  await page.gone('dialog[open]');
  await page.click('[aria-label="Write an answer to Calder Finch"]');
  assert.equal(await page.run("document.querySelector('dialog[open] textarea').value"), 'Thank you. Please write to me at somebody.else@example.net.');
  await page.type('dialog[open] textarea', 'Thank you, Tuesday at 11 suits me well. My CV is attached.');
  await page.click('dialog[open] .hr-tick');
  await press(page, 'dialog[open] button', 'Copy the text', 'Copied.');
  assert.equal(await copied(page), 'Thank you, Tuesday at 11 suits me well. My CV is attached.');
  await press(page, 'dialog[open] [type=submit]', undefined, 'It leaves from the mailbox of Conor in the next minutes.');
  const ours = row('SELECT * FROM outreach_mails WHERE parent_id = ?', 'o-conor-3');
  assert.deepEqual([ours.step, ours.kind, ours.state, ours.body, ours.email, ours.cv_id, ours.changed_by], [3, 'answer', 'planned', 'Thank you, Tuesday at 11 suits me well. My CV is attached.', 'hr3@conor-made-up.example', 'cv-conor', OWNER]);
  assert.equal(mail('o-conor-3').answered_by, OWNER);
  assert.equal(await count(page, '#hr-answers .hr-said'), 1, 'only the first one still waits');

  // ---------- 3 A round: choose, look, change, leave out, start, stop ----------
  const KIND = '[aria-label="What the emails are about"]', CV = '[aria-label="When the CV goes with it"]', MOST = '[aria-label="How many emails"]', ROUND = '#hr-rounds .hr-round', named = (what, company = 'Juniper Lane') => `[aria-label="${what}: ${company}"]`;
  const prepare = async (kind, said) => { await page.pick(KIND, kind); await press(page, '#hr-new button', 'Prepare the emails', said); };
  await page.pick(CV, 'never');
  await page.pick(MOST, '10');
  await prepare('applied', '3 emails to look at.');
  const made = JSON.parse(draft().choice);
  assert.deepEqual([made.kind, made.cv, made.per, made.asked, made.who, made.left], ['applied', 'never', 10, ['conor'], ['conor'], []], 'the round is for this customer alone, as it was chosen');
  await press(page, ROUND + ' button', 'Delete the draft');
  await page.sees('dialog[open] h2', 'Delete this draft?');
  await press(page, 'dialog[open] button', 'Cancel');
  assert.ok(draft(), 'Cancel deletes nothing');
  await press(page, ROUND + ' button', 'Delete the draft');
  await press(page, 'dialog[open] button', 'Delete', 'Deleted.');
  assert.ok(!draft());
  assert.deepEqual(await page.run(`[${[KIND, CV, MOST].map((css) => `document.querySelector(${JSON.stringify(css)}).value`)}]`), ['applied', 'never', '10'], 'what was chosen stays');
  await page.pick(CV, 'asked');
  await page.pick(MOST, '5');
  await prepare('best', '4 emails to look at.');
  assert.deepEqual([await count(page, ROUND + ' .mail'), await count(page, ROUND + ' .mail[open]')], [4, 1], 'the first one is open');
  await page.sees(ROUND, 'Start 3 emails');
  const [owen, ruth, nora, inbox] = ['owen.price@juniper-lane.example', 'ruth.adair@kestrel-bay.example', 'nora.hale@isleworth-hart.example', 'jobs@millbrook-energy.example'].map(to);
  assert.equal(inbox.cv_id, 'cv-conor', 'this address asks for applications, so the CV goes with it');
  await look(page, 'round');
  // The text of one email. A number that stands in no fact is refused, and what was typed waits in the window.
  const [text, last] = owen.body.split('\n\n--\n'), untrue = 'Hello Owen,\n\nI served 999 customers a day.';
  await unfold(page, owen.id);
  await press(page, named('Change'));
  await page.type('dialog[open] textarea', untrue);
  await page.click('dialog[open] [type=submit]', 'Save the text');
  await page.sees('dialog[open] [role=alert]', '999');
  await look(page, 'change');
  await page.press('Escape');
  await page.gone('dialog[open]');
  await page.click(named('Change'));
  assert.equal(await page.run("document.querySelector('dialog[open] textarea').value"), untrue);
  await page.type('dialog[open] input', 'Marketing Executive at Juniper Lane');
  const better = text.replace('\n\nConor', '\n\nI am free to talk on any day of this week.\n\nConor');
  await page.type('dialog[open] textarea', better);
  await press(page, 'dialog[open] [type=submit]', undefined, 'Saved.');
  assert.deepEqual([mail(owen.id).subject, mail(owen.id).body, mail(owen.id).state, mail(owen.id).changed_by], ['Marketing Executive at Juniper Lane', better + '\n\n--\n' + last, 'planned', OWNER], 'the last lines stay as they are');
  await page.sees(card(owen.id), 'I am free to talk on any day of this week.');
  // The same name at another website: a person looks and says so. And one is left out.
  assert.deepEqual([ruth.state, ruth.why], ['held', 'Same name, look']);
  await unfold(page, ruth.id);
  await press(page, named('It is the same company', 'Kestrel Bay'), undefined, 'Noted. It may go now.');
  assert.deepEqual([mail(ruth.id).state, mail(ruth.id).why], ['planned', null]);
  await unfold(page, nora.id);
  await press(page, named('Leave out', 'Isleworth & Hart'), undefined, 'Left out.');
  assert.deepEqual([mail(nora.id).state, mail(nora.id).why], ['stopped', 'Left out']);
  assert.equal(await count(page, ROUND + ' .mail'), 3);
  // Somebody else changes an email while this page is open: nothing starts that nobody here has looked at.
  browser.hush('owner', true); put("UPDATE outreach_mails SET subject = 'Another subject', updated_at = ? WHERE id = ?", iso(0), inbox.id);
  await press(page, ROUND + ' button', 'Start 3 emails', 'Look at it again.'); browser.hush('owner');
  assert.ok(draft());
  await page.sees(ROUND, 'Another subject');
  await press(page, ROUND + ' button', 'Start 3 emails', 'Started. They leave one by one, on working days from 9:00 to 16:30.');
  const round = () => row("SELECT * FROM outreach_rounds WHERE id = ?", owen.round_id);
  assert.deepEqual([round().state, round().started_by], ['running', OWNER]);
  await page.sees(ROUND, '0 of 3 sent');
  await look(page, 'running');
  await press(page, '[aria-label="Stop this round"]', undefined, 'Stopped. What was not sent yet stays here.');
  assert.deepEqual([round().state, round().stopped_by], ['stopped', OWNER]);
  await press(page, '[aria-label="Let this round go on"]', undefined, 'It goes on.');
  assert.equal(round().state, 'running');
  // While it runs, more can be prepared. When nobody may get an email the page says why, and no empty draft stays behind.
  add('hiring_contacts', { id: 'hire-5', email: 'ian.moss@larkspur-health.example', full_name: 'Ian Moss', title: 'Head of Data', company: 'Larkspur Health', company_domain: 'larkspur-health.example', kind: 'hiring-manager', job_function: 'data', verification: 'printed',
    source: 'Upload', upload_id: 'list 1', synced_by: OWNER, created_at: iso(-3), updated_at: iso(-3), country: 'IE', source_url: 'https://larkspur-health.example/team', source_on: day(-3), invites: 0 });
  await prepare('open');
  await page.sees('#hr-new', 'No email was made. A named person gets an email only at a company this customer applied to. An owner can change that in Control.');
  assert.ok(!draft());
  await look(page, 'nobody');
  for (const text of ['Add people', 'Open Control']) { await press(page, '#hr-new button', text); assert.match(await opened(page), /^\/staff/, text); }
  await prepare('role');
  await page.sees('#hr-new', 'Nobody in the list fits now: an email goes to a company where Conor applied 7 to 45 days ago');
  await page.gone('#hr-new button', 'Open Control');
  await prepare('applied', '1 email to look at.');
  await press(page, `[data-round="${draft().id}"] ` + named('Leave out', 'Isleworth & Hart'), undefined, 'Left out. It was the last email, so the draft is gone.');
  assert.ok(!draft());

  // ---------- 4 By hand, while the mailbox has stopped ----------
  const stopped = () => row("SELECT value FROM automation_state WHERE key = 'outreach-stop:conor'");
  put("INSERT INTO automation_state (key, value, updated_at) VALUES ('outreach-stop:conor', 'Google says the limit for sending is reached.', ?)", iso(0));
  await again(page);
  await page.sees('#hr-state', 'Google says the limit for sending is reached. Look into the mailbox first.');
  await press(page, '#hr-state button', 'Open the mailbox');
  assert.equal(await opened(page), 'https://mail.google.com/mail/?authuser=conor.jobs%40example.com#inbox');
  await unfold(page, owen.id);
  await press(page, named('Copy to send by hand'), undefined, 'Copied. Send it now from the mailbox of Conor, then say here if it was sent.');
  assert.equal(await copied(page), `To: ${owen.email}\nSubject: Marketing Executive at Juniper Lane\n\n${mail(owen.id).body}`);
  assert.deepEqual([mail(owen.id).state, mail(owen.id).by_hand], ['sending', 1]);
  await look(page, 'by-hand');
  await press(page, named('It was sent'), undefined, 'Noted as sent.');
  assert.equal(mail(owen.id).state, 'sent');
  await page.sees(ROUND, '1 of 3 sent');
  await page.sees('#hr-state', '11 sent in 7 days');
  assert.deepEqual([await listed(page, 'Sent'), await listed(page, 'By hand')], [11, 1]);
  await press(page, '#hr-list .filter button', 'By hand');
  await page.sees('#hr-list .mail', 'by hand · Marketing Executive at Juniper Lane');
  await press(page, '#hr-list .filter button', 'Sent');
  await unfold(page, ruth.id);
  await press(page, named('Copy to send by hand', 'Kestrel Bay'), undefined, 'Copied.');
  await page.run("window.copied = ''; 1");
  await press(page, named('Copy it again', 'Kestrel Bay'), undefined, 'Copied.');
  assert.match(await copied(page), /^To: ruth\.adair@kestrel-bay\.example\nSubject: /);
  await press(page, named('It was not sent', 'Kestrel Bay'), undefined, 'Noted. It stays here.');
  assert.deepEqual([mail(ruth.id).state, mail(ruth.id).why], ['held', 'It did not leave, says ' + OWNER]);
  await page.sees(card(ruth.id), 'Press "Change", look at the text and save it: then it may go.');
  await press(page, '#hr-state button', 'Send again', 'This mailbox may send again.');
  assert.ok(!stopped());
  await page.gone('#hr-state', 'The mailbox stopped');
  // One email that somebody made "By role" in Operations. No round sends it, so it stands here to be sent by hand.
  const role = row("SELECT m.id FROM matches m JOIN applications a ON a.match_id = m.id WHERE m.candidate_id = 'conor' AND m.company = 'Isleworth & Hart' ORDER BY a.created_at DESC LIMIT 1").id;
  const { mail: single } = await call('/api/staff/outreach/mails', { data: { matchId: role, contactId: 'hire-1' } }, 201);
  await again(page);
  await page.sees('#hr-loose h2', 'To send by hand');
  await unfold(page, single.id);
  await press(page, '#hr-loose ' + named('Copy to send by hand', 'Isleworth & Hart'), undefined, 'Copied.');
  assert.equal(mail(single.id).state, 'sending');
  await press(page, '#hr-loose ' + named('It was not sent', 'Isleworth & Hart'), undefined, 'Noted. It stays here.');
  await press(page, '#hr-loose ' + named('Leave out', 'Isleworth & Hart'), undefined, 'Left out.');
  assert.equal(mail(single.id).state, 'stopped');
  await page.gone('#hr-loose');

  // ---------- 5 Settings ----------
  const SETTINGS = '[aria-label="Settings of the HR emails"]', fill = async (label, value) => { await page.click('dialog[open] label', label); await page.run('document.activeElement.select()'); await page.ask('Input.insertText', { text: value }); };
  const holds = (label) => page.run(`sight('dialog[open] label', ${JSON.stringify(label)}).querySelector('input, textarea').value`), save = 'dialog[open] [type=submit]';
  await press(page, SETTINGS);
  await page.sees('dialog[open] h2', "HR emails for Conor O'Brien");
  await fill('Best result in one sentence', 'I served 500 customers a day.');
  await fill('Never write to these companies', 'Larkspur Health\nMade Up Holdings');
  await page.click('dialog[open] .hr-tick', 'No job now');
  await page.click(save, 'Save');
  await page.sees('dialog[open] [role=alert]', 'The number 500 does not stand in the line of the facts.');
  assert.deepEqual([await holds('Best result in one sentence'), await holds('Never write to these companies')], ['I served 500 customers a day.', 'Larkspur Health\nMade Up Holdings'], 'what was typed stays');
  await look(page, 'settings');
  await fill('Best result in one sentence', 'I served 120 customers a day.');
  await press(page, save, undefined, 'Saved.');
  const kept = own();
  assert.deepEqual([kept.on, kept.yesOn, kept.result, kept.from, kept.employer, kept.leaveOut, kept.by], [true, day(-30), 'I served 120 customers a day.', 'Served up to 120 customers a day', 'none', ['Larkspur Health', 'Made Up Holdings'], OWNER]);
  // The line of the facts is another one now, so the sentence is not used any more until somebody chooses again.
  put("UPDATE customer_facts SET confirmed_text = replace(confirmed_text, 'up to 120', 'up to 140') WHERE candidate_id = 'conor'");
  await again(page);
  await press(page, '#hr-state button', 'Choose another');
  assert.equal(await page.run("document.activeElement.closest('label').innerText.includes('Line of the confirmed facts')"), true, 'the keyboard stands where it is settled');
  await page.pick('dialog[open] select', 'Served up to 140 customers a day');
  await fill('Best result in one sentence', 'I served up to 140 customers a day.');
  await press(page, save, undefined, 'Saved.');
  assert.deepEqual([own().result, own().from], ['I served up to 140 customers a day.', 'Served up to 140 customers a day']);
  await page.gone('#hr-state', 'The sentence about the best result');

  // ---------- 6 Off and on ----------
  const SWITCH = '[aria-label="HR emails for Conor O\'Brien"]';
  await press(page, SWITCH, undefined, 'Off. No more emails for Conor.');
  assert.deepEqual([own().on, own().result], [false, 'I served up to 140 customers a day.'], 'only the switch is another');
  await page.sees('#hr-new', 'Closed: HR emails are off for Conor.');
  assert.equal(await page.run("sight('#hr-new button', 'Prepare the emails').disabled"), true);
  await look(page, 'off');
  await press(page, SWITCH, undefined, 'On. Emails can go out for Conor again.');
  assert.equal(own().on, true);

  // ---------- 7 Stop all, and the name of the firm ----------
  const STOP = '[aria-label="Stop the HR emails of every customer"]';
  await press(page, STOP);
  await page.sees('dialog[open] h2', 'Stop all HR emails?');
  await press(page, 'dialog[open] button', 'Cancel');
  assert.equal(allowed().on, true);
  await press(page, STOP);
  await press(page, 'dialog[open] button', 'Stop all', 'Sending is off for every customer.');
  assert.deepEqual([allowed().on, allowed().by], [false, OWNER]);
  await page.sees('#hr-state', 'Emails can be prepared, and nothing leaves until it is allowed.');
  await page.gone(STOP);
  // Somebody of the team who is no owner reads who can do it, and gets no button that would be refused.
  const admin = await open('admin', 'conor', 'computer');
  await admin.sees('#hr-state', 'An owner does this in Control.');
  await admin.gone('#hr-state button', 'Open Control');
  // Without the name of the firm emails are made, but not started. Once it is written it comes under them by itself.
  await press(page, '#hr-state button', 'Open Control');
  assert.match(await opened(page), /^\/staff/);
  const firm = (name, address) => put("UPDATE crm_settings SET value = json_set(value, '$.firm', ?1, '$.address', ?2) WHERE key = 'outreach'", name, address), back = () => page.run("dispatchEvent(new Event('focus')); 1");
  firm('', '');
  await back();
  await page.sees('#hr-state', 'First the name and address of the firm are written');
  await prepare('applied', '1 email to look at.');
  const bare = `[data-round="${draft().id}"]`, start = `sight('${bare} button', 'Start 1 email').disabled`;
  await page.sees(bare, 'First the name and address of the firm: they come under these emails by themselves.');
  assert.equal(await page.run(start), true);
  await look(page, 'bare');
  await press(page, '#hr-state button', 'Open Control');
  firm('Harbour Firm', '2 Quay Street, Dublin 1');
  await back();
  await page.sees(bare + ' .hr-letter', 'Harbour Firm, 2 Quay Street, Dublin 1');
  await page.until('!' + start, 'Start to open');
  await press(page, bare + ' button', 'Start 1 email', 'Started. Sending is off: nothing goes out until an owner allows it in Control.');
  assert.equal(row("SELECT COUNT(*) AS n FROM outreach_rounds WHERE state = 'running'").n, 2);
  put("UPDATE crm_settings SET value = json_set(value, '$.on', json('true')) WHERE key = 'outreach_switch'");
  await again(page);
  await page.sees('#hr-state .chip', 'On');

  // ---------- 8 A customer whose mailbox is not there yet, on a tablet ----------
  const tomasz = await open('owner', 'tomasz', 'tablet'), backAgain = () => tomasz.run("dispatchEvent(new Event('focus')); 1"), box = (change) => put(`UPDATE job_inboxes SET ${change} WHERE candidate_id = 'tomasz'`);
  await tomasz.sees('#hr-state .chip', 'Waits');
  await tomasz.sees('#hr-state', 'No job mailbox is connected');
  await look(tomasz, 'no-mailbox');
  await press(tomasz, '#hr-state button', 'Open "Job mailbox"');
  assert.match(await opened(tomasz), /^\/staff#customers\?(?:id|customer)=tomasz/);
  // It was connected over there. Whoever comes back sees the next thing.
  add('job_inboxes', { candidate_id: 'tomasz', helper_key_hash: 'k-tomasz', helper_address: 'tomasz.jobs@example.com', helper_version: '2', helper_since: iso(-60), helper_heard_at: iso(0), heard_at: iso(0) });
  await backAgain();
  await tomasz.sees('#hr-state', 'The written yes for the mailbox is missing');
  await press(tomasz, '#hr-state button', 'Write the day');
  assert.equal(await tomasz.run('document.activeElement.type'), 'date', 'the keyboard stands in the box that is asked for');
  await tomasz.pick('dialog[open] [type=date]', day(-2));
  await press(tomasz, 'dialog[open] [type=submit]', 'Save', 'Saved.');
  assert.equal(own('tomasz').yesOn, day(-2));
  await tomasz.sees('#hr-state .chip', 'On');
  // A mailbox waits three weeks before it writes to strangers. There is nothing to press, and it says until when.
  box("helper_since = '" + iso(-2) + "'");
  await again(tomasz);
  await tomasz.sees('#hr-state', 'The mailbox is new and waits until');
  assert.equal(await count(tomasz, '#hr-state .line button'), 0);
  box("helper_since = '" + iso(-60) + "', helper_heard_at = '" + iso(-5) + "'");
  await again(tomasz);
  await tomasz.sees('#hr-state', 'The helper in the mailbox is silent');
  box("helper_heard_at = '" + iso(0) + "'");
  // Where somebody works has to be known first: that company never gets an email.
  put("UPDATE application_permissions SET profile_json = json_remove(profile_json, '$.currentEmployer') WHERE candidate_id = 'tomasz'");
  put("UPDATE applydesk_autopilot SET outreach_json = json_set(outreach_json, '$.employer', '') WHERE candidate_id = 'tomasz'");
  await again(tomasz);
  await tomasz.sees('#hr-state', 'Where does Tomasz work now?');
  await tomasz.sees('#hr-new', 'Closed: "Works now at" is empty');
  await press(tomasz, '#hr-state button', 'Write it');
  await tomasz.ask('Input.insertText', { text: 'Aldermoor' });
  await press(tomasz, 'dialog[open] [type=submit]', 'Save', 'Saved.');
  assert.equal(own('tomasz').employer, 'Aldermoor');
  await tomasz.gone('#hr-state', 'Where does Tomasz work now?');
  // ApplyJet was switched off for this customer, or the service ended.
  put("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'tomasz'");
  put("UPDATE application_permissions SET profile_json = json_remove(profile_json, '$.visaType', '$.noticePeriod') WHERE candidate_id = 'tomasz'");
  await again(tomasz);
  await tomasz.sees('#hr-state', 'HR emails go out only while it runs.');
  // The server says what is missing. It stays there with the way to it, and once it is written the same button starts.
  await press(tomasz, '#hr-state button', 'Start it');
  await tomasz.sees('#hr-state', "Application answers are missing from the customer's profile: Visa or residence status, Notice period");
  await look(tomasz, 'not-running', ['phone', 'computer']);
  await press(tomasz, '#hr-state button', 'Open customer');
  assert.match(await opened(tomasz), /^\/staff#customers\?(?:id|customer)=tomasz/);
  put("UPDATE application_permissions SET profile_json = json_patch(profile_json, ?) WHERE candidate_id = 'tomasz'", JSON.stringify({ visaType: 'stamp-4', noticePeriod: '2-weeks', expectedPay: 42000, educationLevel: 'master', educationSubject: 'Data Analytics', educationSchool: 'Fictional University', educationYear: 2026 }));
  await backAgain();
  await press(tomasz, '#hr-state button', 'Start it', 'On. The computer works for Tomasz now.');
  assert.equal(row("SELECT running FROM applydesk_autopilot WHERE candidate_id = 'tomasz'").running, 1);
  await tomasz.gone('#hr-state', 'HR emails go out only while it runs.');
  put("UPDATE customer_services SET expires_on = ? WHERE id = 'tomasz-application-support'", day(-1));
  await again(tomasz);
  await tomasz.sees('#hr-state', "This customer's service has ended");
  await press(tomasz, '#hr-state button', 'Open the services');
  assert.match(await opened(tomasz), /^\/staff#customers\?(?:id|customer)=tomasz/);

  // ---------- 9 The first look fails, and a press that does not arrive ----------
  browser.answer('owner', 'GET /api/staff/outreach', 500, { error: 'The database is asleep.' });
  const maria = await open('owner', 'maria', 'phone', '[role=tabpanel] .note');
  await maria.sees('[role=tabpanel]', 'The database is asleep.');
  browser.answer('owner', 'GET /api/staff/outreach');
  await maria.click('[role=tabpanel] button', 'Try again');
  await maria.sees('#hr-state', 'No email has gone out yet');
  await maria.quiet();
  await look(maria, 'first-day');
  browser.answer('owner', 'PUT /api/staff/outreach/customers/maria', 500, { error: 'The database is asleep.' });
  await press(maria, '[role=switch][aria-label^="HR emails for"]', undefined, 'The database is asleep.');
  assert.equal(await maria.run("document.querySelector('[role=switch][aria-label^=\"HR emails for\"]').getAttribute('aria-checked')"), 'true', 'the switch shows what is true');
  browser.answer('owner', 'PUT /api/staff/outreach/customers/maria');
  // Nobody is in the list of people: the way to them stands in the place of the choices.
  put('DELETE FROM hiring_contacts');
  await again(maria);
  await maria.sees('#hr-new', 'Nobody is in the list yet');
  await maria.gone('#hr-new button', 'Prepare the emails');
  await press(maria, '#hr-new button', 'Add people');
  assert.match(await opened(maria), /^\/staff/);
  await look(maria, 'no-people', ['phone', 'computer']);

  // ---------- 10 On its side, and nothing went wrong unseen ----------
  for (const each of [page, tomasz, maria]) await each.sideways(async (name) => assert.deepEqual(await each.run(`(${MEASURE})(true)`), [], name));
  const total = rows("SELECT sent_at AS at FROM outreach_mails WHERE candidate_id = 'conor' AND state = 'sent'").length;
  await again(page);
  assert.equal(await page.run("[...document.querySelectorAll('#hr-days .bars i')].reduce((sum, bar) => sum + Number(bar.dataset.count), 0)"), total, 'the graph shows everything that left, also by hand');
  assert.equal(await listed(page, 'Sent'), total);
  assert.deepEqual(seen.flatMap((each) => each.problems).filter((problem) => !/status of (?:409|422|500)/.test(problem)), [], 'only what was refused on purpose');
  assert.deepEqual(seen.flatMap((each) => each.dialogs), []);
} finally { await browser.close(); }
console.log('HR emails in the app: 14 days as bars, answers with their words and what they mean, our own answer, a round from its choices to Start and Stop, by hand, settings, off for one and for all, what stands in the way and the button for it, a first look that fails. Every press read from the database, in 3 sizes, light and dark, with wide letters.');
