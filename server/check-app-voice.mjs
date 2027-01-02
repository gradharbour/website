import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { understand } from '../dist/staff-app-words.js';
import { look, SIZES } from '../scripts/app-look.mjs';
import { listening } from '../scripts/app-ear.mjs';
import { fillApp, PEOPLE } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, makeWorld, worker } from '../scripts/data-world.mjs';

// Voice control of the ApplyJet app (docs/VOICE.md). First the sentences alone: what each one means, and that nothing dangerous is ever meant. Then the app in a real Chrome with an ear that
// this check speaks into, word by word, as Chrome gives them: what was said is done on the page and in the database, for the right customer, and what a person has to press stays untouched.
// PICTURES=<folder> keeps pictures. Nobody in it is real, and no sound is recorded or sent.

// ---------- 1 The sentences ----------
const customers = [['conor', "Conor O'Brien"], ['maria', 'María José García-Márquez de la Cruz'], ['sean', 'Seán Ó Súilleabháin'], ['sunita', 'Sunita'], ['eva', 'Eva Lindqvist'], ['tomasz', 'Tomasz Wiśniewski'], ['aoife', 'Aoife Byrne'], ['liam', 'Liam Walsh'], ['walsh', 'Conor Walsh']].map(([id, name]) => ({ id, name }));
const turn = [['Aldermoor', 'conor'], ['Brindlewick', 'sean'], ['Juniper Lane', 'maria']].map(([company, customer], id) => ({ id, company, customer, kind: 'decide' }));
const world = { customers, turn, shown: 'sean', labels: ['goals and rules', 'paste the advert', 'job is closed'], numbers: false }, one = (id, tab) => ({ act: 'customer', ids: [id], ...(tab ? { tab } : {}) });
const MEANS = [
  // Where to look.
  [['Rooms', 'show me the rooms', 'Okay, go to the rooms please', 'home'], { act: 'page', page: 'rooms' }], [['customers', 'show the customers', 'all my customers'], { act: 'page', page: 'customers' }], [['your turn', 'My turn.', 'what waits for me', "what's waiting?", 'what do I have to do next'], { act: 'page', page: 'turn' }], [['live', 'show me the live forms', 'forms'], { act: 'page', page: 'live' }],
  [['next', 'the next one'], { act: 'next' }], [['skip', 'skip it', 'skip this role'], { act: 'skip' }], [['put Aldermoor first', 'move the Aldermoor to the top'], { act: 'arrange', job: 'aldermoor', way: 'first' }], [['move Aldermoor down'], { act: 'arrange', job: 'aldermoor', way: 'down' }], [['move Aldermoor to the end'], { act: 'arrange', job: 'aldermoor', way: 'last' }], [['the one before', 'previous'], { act: 'before' }], [['back', 'go back'], { act: 'back' }], [['close', 'close the window'], { act: 'close' }], [['scroll down', 'down', 'a bit further down'], { act: 'scroll', way: 'down' }], [['scroll to the top', 'top'], { act: 'scroll', way: 'top' }],
  // A customer, however the name is heard.
  [['open Seán', 'Open Sean.', 'open Shawn', 'show me Shaun', 'can you open Sean please'], one('sean')], [['Tomasz', 'open Thomas', 'open Tomash'], one('tomasz')], [['open Eefa', 'open Aoife'], one('aoife')], [['open Maria', 'open Maria Garcia', 'open Maria José'], one('maria')], [['open Sunita'], one('sunita')], [['open Conor O’Brien', 'open Conor O Brien', 'open O’Brien'], one('conor')],
  [["Sean's passwords", 'open the passwords of Sean', 'passwords for Shawn', 'passwords'], one('sean', 'keys')], [['LinkedIn of Maria', "Maria's LinkedIn", 'open Maria LinkedIn'], one('maria', 'linkedin')], [["Maria's LinkedIn outreach", 'outreach for Maria'], one('maria', 'people')], [['HR emails for Eva', 'Eva emails'], one('eva', 'hr')], [['show me the CVs of Eva', 'the facts of Eva', "Eva's resumes"], one('eva', 'cv')], [['jobs for Liam', 'Liam jobs'], one('liam', 'jobs')],
  [['only Sean', 'show only Shawn'], { act: 'only', ids: ['sean'] }], [['everybody', 'show everyone'], { act: 'only', ids: 'all' }], [['open Conor'], { act: 'customer', ids: ['conor', 'walsh'] }], // two of that name: it has to ask
  // CVs and forms.
  [['approve', 'approve it', 'I approve this one'], { act: 'approve' }], [['approve Aldermoor', 'approve the CV for Aldermoor'], { act: 'approve', company: 'Aldermoor' }], [['approve Juniper Lane for Maria'], { act: 'approve', company: 'Juniper Lane', ids: ['maria'] }], [['read it', 'read the CV', 'show me the CV'], { act: 'read' }], [['read Brindlewick'], { act: 'read', company: 'Brindlewick' }],
  [['format two', 'show me the second format', 'format number two', 'change the layout to 2', 'the second look'], { act: 'format', n: 2 }], [['next format', 'flip it', 'show the other format'], { act: 'format', step: 1 }], [['the previous format', 'flip back'], { act: 'format', step: -1 }],
  [['approve it in format three', 'approve the third format', 'approve format 3'], { act: 'approve', format: 3 }],
  [['not this one', 'decline it'], { act: 'decline', why: null }], [['not this one, wrong level', 'not this one because it is too senior'], { act: 'decline', why: 'level' }], [['not this one, the pay is too low'], { act: 'decline', why: 'pay' }], [['not this one, wrong place'], { act: 'decline', why: 'location' }],
  [['open the form', 'show me the form'], { act: 'form' }], [["open Sean's form", 'open the form of Sean'], { act: 'form', ids: ['sean'] }],
  // The work.
  [['goal 8 for Sean', 'set the goal to eight for Shawn', "set Sean's goal to 8", 'eight applications a day for Sean', 'goal ate for Sean', 'gold eight for Sean', 'goal 8'], { act: 'goal', goal: 8, ids: ['sean'] }], [['goal to for Sean', 'goal two for Sean'], { act: 'goal', goal: 2, ids: ['sean'] }], [['goal twenty for everybody'], { act: 'goal', goal: 20, ids: 'all' }],
  [['pause', 'pause everything', 'stop the work', 'switch everybody off'], { act: 'pause' }], [['start', 'go on', 'continue'], { act: 'start' }], [['run now', 'run everybody', 'find new jobs'], { act: 'run' }], [['run Sean', 'run now for Sean', 'find jobs for Shawn', 'work for Sean'], { act: 'run', ids: ['sean'] }],
  [['switch Liam off', 'turn off Liam', 'pause Liam', 'stop working for Liam'], { act: 'switch', ids: ['liam'], on: false }], [['switch Liam on', 'turn on Liam'], { act: 'switch', ids: ['liam'], on: true }], [['undo', 'take it back'], { act: 'undo' }],
  [['how many sent today', 'status', 'how is it going', 'what is happening'], { act: 'status' }], [["how's Sean doing", 'how many applications for Sean today'], { act: 'status', ids: ['sean'] }],
  // The rest.
  [['numbers', 'show the numbers', 'open number two'], { act: 'numbers', on: true }], [['press goals and rules', 'goals and rules'], { act: 'press', label: 'goals and rules', known: true }], [['stop listening', 'microphone off'], { act: 'quiet' }], [['stop'], { act: 'which-stop' }], [['answer aloud'], { act: 'aloud', on: true }], [['be quiet'], { act: 'aloud', on: false }], [['help', 'what can I say'], { act: 'help' }],
  [['type Hello from Dublin'], { act: 'type', text: 'Hello from Dublin' }], [['open Sean and run now'], { act: 'many', list: [{ act: 'customer', ids: ['sean'] }, { act: 'run' }] }],
  [['Gmail accounts', 'show me the mailboxes', 'who is signed in'], { act: 'window', window: 'gmail' }], [['what runs by itself', 'show the automations'], { act: 'window', window: 'auto' }], [["Sean's Gmail", 'open the Gmail of Shawn', 'sign in to Gmail for Sean'], { act: 'gmail', ids: ['sean'] }],
  // Never by voice.
  [['submit', 'press submit', 'submit the application'], { act: 'hand', what: 'submit' }], [['show me the password', 'sign out', 'save the password', 'I am not a robot', 'solve the captcha'], { act: 'hand', what: 'press' }],
  // Only with a yes of its own.
  [['send it'], { act: 'ask', label: 'send it' }], [['send the emails'], { act: 'ask', label: 'send the emails' }], [['delete Sean'], { act: 'ask', label: 'delete sean' }], [['remove Aldermoor'], { act: 'ask', label: 'remove aldermoor' }], [['confirm the facts'], { act: 'ask', label: 'confirm the facts' }], [['switch on real forms for Sean'], { act: 'ask', label: 'switch on real forms for sean' }], [['switch everybody on'], { act: 'ask', label: 'switch everybody on' }], [['yes send it', 'Yes, send it.'], { act: 'yes', what: 'send it' }], [['yes delete it'], { act: 'yes', what: 'delete it' }],
];
const without = (value) => (Array.isArray(value) ? value.map(without) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => !['quick', 'sure', 'bare'].includes(key)).map(([key, each]) => [key, without(each)])) : value);
let count = 0;
const other = [];
for (const [all, meant] of MEANS) for (const text of all) { const now = without(understand(text, world)); if (!isDeepStrictEqual(now, meant)) other.push(`“${text}” means ${JSON.stringify(now)} and not ${JSON.stringify(meant)}`); count += 1; }
assert.equal(other.join('\n'), '');
// Talk that is not meant for the app does nothing.
for (const text of ['the weather is nice today', 'banana', 'open the pod bay doors', 'um', 'I will call you later about the thing', 'did you see the match last night', 'return', 'looks good', 'take it', 'yes and no', '', '...', 'a', 'for', 'ok computer']) assert.ok([null, 'yes', 'no'].includes(understand(text, world)?.act ?? null), '“' + text + '” does something: ' + JSON.stringify(understand(text, world)));
// Nothing that changes something acts before the sentence is over.
for (const [all] of MEANS) for (const text of all) { const meant = understand(text, world); if (meant.quick) assert.ok(['page', 'next', 'before', 'back', 'close', 'scroll', 'customer', 'only', 'read', 'form', 'status', 'numbers', 'help', 'window', 'format'].includes(meant.act), text + ' acts too early'); }
assert.deepEqual([understand('5', world), understand('press five', { ...world, numbers: true }), understand('five', { ...world, numbers: true })], [null, { act: 'tag', n: 5 }, { act: 'tag', n: 5 }], 'a number counts where numbers stand');
const from = performance.now(), texts = MEANS.flatMap(([all]) => all);
for (let n = 0; n < 5; n += 1) for (const text of texts) understand(text, world);
const each = (performance.now() - from) / 5 / texts.length;
assert.ok(each < 5, 'a sentence takes ' + each.toFixed(2) + ' ms');
console.log(`  ${count} sentences are understood as they are meant, ${each.toFixed(2)} ms each`);

// ---------- 2 In the app ----------
const CV = ['## Professional Summary', 'Account executive with four years in software.', '## Skills', '**Tools:** Salesforce, Excel', '## Professional Experience', '**Account Executive**', 'Quay Software | Dublin | January 2024 – Present', '- Won new customers every month', '- Kept the forecast of the team'].join('\n');
const site = await makeWorld(['use']);
await fillApp(site, [...PEOPLE, { id: 'walsh', name: 'Walsh Conor', services: ['application-support'], running: 1, cap: 8, goal: 4, facts: 'confirmed', decide: [], fill: 0, sent: [] }]);
const { call, put, row, rows } = site;
put("UPDATE candidate_profiles SET name = 'Conor Walsh' WHERE candidate_id = 'walsh'"); // two customers with the same first name
const { version: chosen } = await call('/api/staff/candidates/sunita/formats'); await call('/api/staff/candidates/sunita/formats', { method: 'PUT', data: { version: chosen, on: true, places: ['classic', 'modern', 'recruiter'] } }); // three CV formats for this customer
{ const { cv } = row("SELECT v.id AS cv FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.candidate_id = 'sunita' ORDER BY v.ats_score DESC LIMIT 1"); put("INSERT INTO cv_papers (version_id, candidate_id, source_text, updated_at) VALUES (?, 'sunita', ?, ?) ON CONFLICT (version_id) DO UPDATE SET source_text = excluded.source_text", cv, CV, new Date().toISOString()); } // the words of the best CV are kept, so it can be shown in each of them
// The page may use the microphone, and no other page of the site may.
const permissions = async (path) => (await worker.fetch(new Request('https://gradharbour.example' + path, { headers: { ...as('owner'), 'CF-Connecting-IP': '203.0.113.7' } }), site.env, { waitUntil() {} })).headers.get('permissions-policy').split(', ');
const app_ = await permissions('/staff/app');
assert.deepEqual([app_.includes('microphone=(self)'), app_.includes('on-device-speech-recognition=(self)'), app_.includes('camera=()'), app_.length], [true, true, true, (await permissions('/staff')).length + 1]);
for (const path of ['/staff', '/', '/login', '/staff-app-voice.js']) assert.ok((await permissions(path)).includes('microphone=()'), path + ' may not listen');

const browser = await openBrowser('voice control', { worker, env: site.env, people: { owner: as('owner') } });
if (!browser) { console.log('Passed without a browser. SKIP the app itself: no Chrome on this computer.'); process.exit(0); }
const { open, seen } = listening(browser);
const goalOf = (id) => row("SELECT json_extract(settings_json, '$.\"gh.day_goal\"') AS goal FROM engine_settings WHERE candidate_id = ?", id)?.goal, isOn = (id) => row('SELECT running FROM applydesk_autopilot WHERE candidate_id = ?', id)?.running, decided = (id) => row('SELECT decision, decline_reason AS reason FROM matches WHERE id = ?', id);
const soon = async (read, wanted, what) => { for (let n = 0; ; n += 1) { const now = read(); if (JSON.stringify(now) === JSON.stringify(wanted)) return; if (n > 60) assert.deepEqual(now, wanted, what); await new Promise((done) => { setTimeout(done, 50); }); } };

try {
  // ---------- The first press: nothing listens before somebody knows where the words go ----------
  const page = await open();
  await page.click('.ear'); await page.sees('dialog[open]', 'Voice control'); await page.sees('dialog[open]', 'Names of customers are part of that.');
  assert.deepEqual(await page.run('[ear.starts.length, document.querySelector(".voice")?.hidden ?? true]'), [0, true], 'it does not listen yet');
  await look(page, 'voice-help');
  await page.click('dialog[open] .btn', 'Load the language'); await page.gone('dialog[open]'); await page.sees('.voice', 'Say “help”');
  const [begun] = await page.run('ear.starts'); assert.deepEqual([begun.here, await page.run('ear.loads'), await page.run('document.querySelector(".ear").ariaPressed')], [true, 1, 'true'], 'the words are found on this device'); assert.ok(begun.phrases > 12, 'it knows the names beforehand: ' + begun.phrases);

  // ---------- Going somewhere: before the sentence is over ----------
  const took = await page.run(`(async () => { const at = performance.now(); say('rooms', ['rooms'], false); while (location.hash !== '#rooms') await new Promise((done) => setTimeout(done, 2)); return performance.now() - at; })()`);
  assert.ok(took < 600, 'from the word to the page: ' + took); await page.sees('.rooms.here .slot');
  await page.say('customers', 'Customers'); await page.at('#customers');
  await page.say("open Shawn's passwords", 'Seán Ó Súilleabháin, passwords'); await page.at('#c/sean/keys');
  await page.say('LinkedIn of Maria', 'LinkedIn'); await page.at('#c/maria/linkedin');
  await page.say('open Sunita', 'Sunita'); await page.at('#c/sunita/jobs');
  // The sentence went on: what it says in the end counts. The first way it was heard makes no sense, the second one does.
  await page.run("say('open Maria', ['open Maria LinkedIn'])"); await page.at('#c/maria/linkedin');
  await page.say('open lamb sampled', 'Liam Sample', ['hope and lam', 'open Liam Sample']); await page.at('#c/liam/jobs');
  await page.say('back', 'Back'); await page.say('the weather is nice today', 'Not understood');
  // Two of that name: it asks, and takes the number or the rest of the name.
  await page.say('open Conor', 'Which one?'); assert.match(await page.run("document.querySelector('.voice-choices').textContent"), /1 Conor O'Brien.*2 Conor Walsh/); await look(page, 'voice-asks', ['computer', 'phone']);
  await page.say('two', 'Conor Walsh'); await page.at('#c/walsh/jobs');
  await page.say('open Conor', 'Which one?'); await page.say("Conor O'Brien", "Conor O'Brien"); await page.at('#c/conor/jobs');
  // The rooms with one customer alone.
  await page.say('rooms', 'Rooms'); await page.say('only Sean', 'Only Seán'); await page.sees('.goal.here[data-customer="sean"]'); await page.say('everybody', 'All customers.'); await page.until("!document.querySelector('.strip .goal.here')", 'all customers');

  // ---------- The work: once the sentence is over, for the right customer, and it can be taken back ----------
  const before = goalOf('sean') ?? null;
  await page.say('goal eight for Shawn', 'Goal for Seán Ó Súilleabháin: 8 applications a day.'); await soon(() => goalOf('sean'), 8, 'the goal'); assert.notEqual(goalOf('conor'), 8);
  await page.say('undo', 'Taken back'); await soon(() => goalOf('sean'), before ?? (await call('/api/staff/app')).customers.find(({ id }) => id === 'sean').jobs.goal, 'and back');
  await page.say('goal 6 for everybody', 'Say yes.'); assert.notEqual(goalOf('sean'), 6, 'not before the yes'); await page.say('no', 'Left as it is.'); assert.notEqual(goalOf('sean'), 6);
  const was = isOn('conor'); assert.equal(was, 1);
  await page.say("switch Conor O'Brien off", 'is off'); await soon(() => isOn('conor'), 0, 'switched off'); await page.say('undo', 'Taken back'); await soon(() => isOn('conor'), 1, 'and on again');
  await page.say('how many sent today', 'sent today.');
  const board = await call('/api/staff/app'), sent = board.customers.reduce((sum, { jobs }) => sum + jobs.sent, 0); assert.ok((await page.line()).startsWith(sent + ' of '), 'the same number as the board: ' + await page.line());
  assert.match((await page.say('how is Sean doing', 'Seán Ó Súilleabháin: '), await page.line()), /sent today/);

  // ---------- A CV: read, approved, declined ----------
  await page.say('your turn', 'Your turn'); await page.at('#turn');
  const list = (await call('/api/staff/app')).turn.filter((item) => item.kind === 'decide').sort((a, b) => b.score - a.score), name = (item) => board.customers.find(({ id }) => id === item.customer).name;
  assert.ok(list.length > 3); const [best, second, third] = list, approved = () => rows("SELECT id FROM matches WHERE decision = 'approved'").map(({ id }) => id), known = approved();
  await page.say('approve', 'Read it first'); await page.sees('dialog.wide', best.company); await page.sees('dialog.wide', name(best)); assert.notEqual(decided(best.id).decision, 'approved', 'nothing is approved unread');
  assert.equal(await page.run("Boolean(document.querySelector('dialog[open] .voice'))"), true, 'the line stands in the window, where it can be pressed');
  // This customer has three formats, and the files of this CV have a look of their own: the numbers flip the pages, and what is shown is what Approve sends.
  assert.equal(best.customer, 'sunita'); const shown = () => page.run("document.querySelector('.cvf-row [aria-pressed=true]').title"), look1 = await shown();
  await page.say('format two', 'Format 2, Modern.'); assert.equal(await shown(), 'Modern'); await page.say('flip it', 'Format 3, '); assert.notEqual(await shown(), 'Modern'); await page.say('flip back', 'Format 2, Modern.'); await page.say('format nine', 'There are 4 formats.'); assert.equal(await shown(), 'Modern');
  await page.run(`(() => { const real = fetch; window.sent = []; window.fetch = async (url, how) => { if (!String(url.url ?? url).includes('/decide')) return real(url, how); sent.push(JSON.parse(how.body)); return new Response('{"error":"Made-up stop."}', { status: 409, headers: { 'content-type': 'application/json' } }); }; window.really = () => { window.fetch = real; }; })()`);
  await page.say('approve it in format two', 'Approved: '); await page.until('sent.length', 'the decision'); { const [{ mark, ...sent }] = await page.run('sent'); assert.deepEqual(sent, { decision: 'approve', cv: best.cv, format: 'modern' }); } await page.run('really()');
  await page.quiet(); await page.say('close', 'Closed'); await page.gone('dialog[open]'); await page.say('read ' + best.company + ' for Sunita', ''); if (await page.run("Boolean(document.querySelector('.voice-choices').childElementCount)")) await page.say('one', best.company);
  await page.sees('dialog.wide', best.company); assert.equal(await shown(), look1, 'read again it begins with the look of its files');
  await page.say('approve', 'Approved: '); await soon(() => decided(best.id).decision, 'approved', best.company + ' is approved');
  await page.say('not this one, wrong level', 'Declined'); await soon(() => decided(second.id), { decision: 'declined', reason: 'level' }, second.company + ' is declined');
  await page.say('close', 'Closed'); await page.gone('dialog[open]');
  await page.say(`approve ${third.company} for ${name(third).split(' ')[0]}`, third.customer === 'conor' ? '' : 'Say yes.'); if (await page.run("Boolean(document.querySelector('.voice-choices').childElementCount) && !/Yes/.test(document.querySelector('.voice-choices').textContent)")) await page.say('one', 'Say yes.');
  assert.notEqual(decided(third.id).decision, 'approved', 'it asks first'); await page.say('yes', 'Approved: '); await soon(() => decided(third.id).decision, 'approved', third.company);
  assert.deepEqual(approved().filter((id) => !known.includes(id)).toSorted(), [best.id, third.id].toSorted(), 'exactly the two that were named');

  // ---------- What a person presses ----------
  const all = () => JSON.stringify([rows('SELECT * FROM engine_settings'), rows('SELECT candidate_id, running FROM applydesk_autopilot'), rows("SELECT value FROM crm_settings WHERE key = 'applydesk'"), rows('SELECT match_id, state FROM applydesk_queue'), rows('SELECT id, state FROM window_forms')]), still = all();
  await page.say('submit', 'your own press'); await page.say('delete Sean', 'Open the page with that button first.'); await page.say('show me the password', 'pressed by hand'); await page.say('confirm the facts', 'Open the page with that button first.');
  await page.say('open Sunita', 'Sunita'); await page.at('#c/sunita/jobs'); await page.quiet();
  await page.say('numbers', 'Say the number.'); await page.sees('.voice-tags i');
  const tagged = await page.run(`(() => { const on = [...document.querySelectorAll('.voice-tags i')].filter((one) => !one.hidden).map((one) => { const { left, top } = one.getBoundingClientRect(); return document.elementsFromPoint(left + 12, top + 14).find((node) => node.closest('button, a, summary, select, input'))?.closest('button, a, summary, select, input'); }).filter(Boolean); return { count: on.length, bad: on.map((node) => node.ariaLabel || node.textContent).filter((text) => /real forms|chatgpt|goes to the form|delete/i.test(text)) }; })()`);
  assert.ok(tagged.count > 10, 'numbers on the buttons: ' + tagged.count); assert.deepEqual(tagged.bad, [], 'no number where only a person may press');
  if (process.env.PICTURES) await look(page, 'voice-numbers', ['computer']);
  const nth = await page.run(`(() => { const tabs = [...document.querySelectorAll('.voice-tags i')], tab = document.querySelector('[role=tab][data-tab=cv]').getBoundingClientRect(); return tabs.find((one) => { const at = one.getBoundingClientRect(); return Math.abs(at.left - Math.max(0, tab.left - 6)) < 2 && Math.abs(at.top - Math.max(0, tab.top - 7)) < 2; }).textContent; })()`);
  await page.say(nth); await page.at('#c/sunita/cv'); await page.gone('.voice-tags');
  await page.say('hide numbers', 'gone');
  assert.equal(all(), still, 'nothing of that changed anything');

  // ---------- Any button by its name, a field, and a window ----------
  await page.say('rooms', 'Rooms'); await page.sees('.rooms.here .strip'); await page.say('press goals and rules', 'Goals and rules'); await page.sees('dialog[open]', 'Goals and rules');
  await page.say('scroll down'); await page.say('close', 'Closed'); await page.gone('dialog[open]');
  await page.say('press banana split', 'No button is called');
  await page.say('customers', 'Customers'); await page.at('#customers'); await page.click('#find'); await page.say('type Tomasz', 'Written.'); await page.until("document.getElementById('find').value === 'Tomasz' && [...document.querySelectorAll('.board .who')].filter((one) => one.checkVisibility()).length === 1", 'the search'); await page.run("document.getElementById('find').value = ''; document.getElementById('find').dispatchEvent(new Event('input')); document.activeElement.blur(); 1");
  // A new tab wants a press: a button for it appears.
  await page.run("Object.defineProperty(navigator, 'userActivation', { value: { isActive: false }, configurable: true }); 1"); await page.say('press more', 'More'); await page.sees('dialog[open]', 'Operations'); await page.say('press open computers', 'your own press'); assert.match(await page.run("document.querySelector('.voice-choices a').getAttribute('href')"), /^\/staff#computers$/); assert.equal(await page.run('globalThis.opened ?? null'), null); await page.run('delete navigator.userActivation; 1'); await page.press('Escape'); await page.gone('dialog[open]');

  // ---------- Pause, run ----------
  await page.say('pause', 'Paused.'); await soon(() => rows("SELECT DISTINCT works FROM agent_keys WHERE last_seen_at > datetime('now', '-10 minutes')").map(({ works }) => works), ['paused'], 'the computers stand still');
  put("UPDATE engine_runs SET state = 'done', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE state = 'working'"); await page.run("dispatchEvent(new Event('online')); 1"); await page.sees('.top .btn', 'Start'); // what was in hand is ended, as a paused computer does it
  await page.say('start', 'works again'); await soon(() => rows("SELECT DISTINCT works FROM agent_keys WHERE last_seen_at > datetime('now', '-10 minutes')").map(({ works }) => works), ['auto'], 'and go on');
  const orders = () => rows("SELECT candidate_id AS id FROM engine_orders WHERE kind = 'run' AND state = 'waiting'").map(({ id }) => id);
  await soon(() => orders().length > 1, true, '"start" orders a run for everybody who is on'); put("DELETE FROM engine_orders WHERE kind = 'run'"); await page.run("dispatchEvent(new Event('online')); 1"); await page.quiet();
  await page.say('run Sunita', 'It runs for Sunita.'); await soon(orders, ['sunita'], 'a run for this customer alone');

  // ---------- The microphone: it goes on when the browser ends, and off when it should ----------
  const starts = await page.run('ear.starts.length'); await page.run('ear.it.onend(); 1'); await page.until(`ear.starts.length === ${starts + 1}`, 'it listens again by itself'); await page.say('live', 'Live');
  await page.say('stop listening'); await page.until("document.querySelector('.voice').hidden && document.querySelector('.ear').ariaPressed === 'false' && !ear.it", 'it is off');
  // The key: a tap switches it on and off, holding it down listens as long as it is held.
  const key = (type) => page.ask('Input.dispatchKeyEvent', { type, key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, ...(type === 'keyDown' ? { text: 'v' } : {}) });
  await key('keyDown'); await key('keyUp'); await page.until('Boolean(ear.it)', 'a tap switches it on'); await key('keyDown'); await key('keyUp'); await page.until('!ear.it', 'and off');
  await key('keyDown'); await page.until('Boolean(ear.it)', 'held'); await page.say('rooms', 'Rooms'); await page.run('new Promise((done) => setTimeout(done, 400))'); await key('keyUp'); await page.until("!ear.it && document.querySelector('.voice').hidden", 'let go');
  await page.goto('/staff/app#customers'); await page.reload(); await page.sees('#find'); await page.quiet(); await page.click('#find'); await page.run('new Promise((done) => setTimeout(done, 1700))'); await key('keyDown'); await key('keyUp'); assert.equal(await page.run('Boolean(ear.it)'), false, 'in a field the letter is a letter'); await page.run('document.activeElement.blur(); 1');
  // What can go wrong is said in words.
  await page.run("ear.pack = 'available'; ear.refuse = 'not-allowed'; 1"); await page.click('.ear'); await page.sees('#app-toast', 'The microphone is not allowed'); assert.equal(await page.run("document.querySelector('.ear').ariaPressed"), 'false');

  // ---------- On a phone, with the service of the browser ----------
  await page.run('localStorage.clear(); 1');
  const phone = await open('phone', '');
  await look(phone, 'voice-phone', ['phone'], { after: 'phone' });
  await phone.click('.ear'); await phone.sees('dialog[open]', 'Go on without it'); await phone.click('dialog[open] .btn', 'Go on without it'); await phone.sees('.voice');
  assert.deepEqual(await phone.run('ear.starts.map((one) => one.here)'), [false], 'only after somebody said yes to it');
  await phone.say('your turn', 'Your turn'); await phone.at('#turn'); await phone.say('read it'); await phone.sees('dialog[open]'); await look(phone, 'voice-reader', ['phone'], { after: 'phone' }); await phone.say('close', 'Closed');
  assert.deepEqual(seen.flatMap((each_) => [...each_.problems.filter((problem) => !/robots/.test(problem)), ...each_.dialogs]), []);
  console.log(`Voice control passed: ${count} sentences, from the word to the page in ${Math.round(took)} ms, goals, CVs, runs and pauses for the right customer, and nothing that a person has to press.`);
} finally { await browser.close(); }
