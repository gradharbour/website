import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { listening } from '../scripts/app-ear.mjs';
import { look } from '../scripts/app-look.mjs';
import { fillLinkedin } from '../scripts/app-world-linkedin.mjs';
import { fillApp } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, makeWorld, worker } from '../scripts/data-world.mjs';

// The pages name each other from the start of the site.
registerHooks({ resolve: (name, context, next) => (/^\/[a-z0-9-]+\.js$/.test(name) ? { url: new URL('../dist' + name, import.meta.url).href, shortCircuit: true } : next(name, context)) });
const { changesOf, dayOf, dictated, listOf, meant, optionOf, phoneOf, plan } = await import('../dist/staff-app-text.js');

// Any text by voice (docs/VOICE.md): words, sentences and whole parts are changed, a field gets its value by its name, and a wish in free words goes to an AI. First without a browser: what
// each sentence does to a text. Then in a real Chrome, in the windows of the app: what was said stands in the field, is taken back and done again, and is saved as if it was typed.
// PICTURES=<folder> keeps pictures. Nobody in it is real, no sound is recorded, and the AI is a stand-in.

// ---------- 1 What a sentence does to a text ----------
const A = 'I have made cold calls for two years at Aldermoor.', B = 'I booked 40 meetings a month.', C = 'My notice period is four weeks.', Q = 'Could we talk next week?', BODY = `${A} ${B} ${C}`, MAIL = `Dear Ms Murphy,\n\n${BODY}\n\n${Q}`, SIGNED = MAIL + '\n\nKind regards,\nSeán';
const mail = (text = MAIL) => [{ name: 'Subject', part: 'Email to Ms Murphy', text: 'Sales development role at Brindlewick', kind: 'text', most: 200 }, { name: 'Text', part: 'Email to Ms Murphy', text, kind: 'text', most: 3000 }, { name: 'Skills', part: '', text: 'cold calling, Salesforce, HubSpot, negotiation', list: 'commas', kind: 'text' }];
const base = { customers: [{ id: 'sean', name: 'Seán Ó Súilleabháin' }], shown: 'sean', labels: ['save the text', 'cancel', 'more'], turn: [{ id: '1', company: 'Aldermoor', customer: 'sean', kind: 'decide' }], numbers: false };
const after = (said, text, last = null) => { const fields = mail(text), order = meant(said, { ...base, fields, texts: fields.map((one) => one.text) }); return { order, now: order?.act === 'edit' ? plan(order, fields, 1, last) : null }; };
const body = (text) => MAIL.replace(BODY, text), one = (n, was, is) => [n, mail()[n].text.replace(was, is)];
const DOES = [
  // Words.
  [['replace cold calls with outbound calls', 'change cold calls to outbound calls', 'please swap cold calls for outbound calls'], one(1, 'cold calls', 'outbound calls')], [['instead of four weeks write one month', 'write one month instead of four weeks', 'four weeks should be one month'], one(1, 'four weeks', 'one month')],
  [['replace 40 with 45', 'replace forty with 45', 'change forty to forty five'], one(1, '40', '45')], [['change Murphy to Byrne', 'it is Byrne not Murphy', 'replace Murphey with Byrne'], one(1, 'Murphy', 'Byrne')], [['take out at Aldermoor', 'delete at Aldermoor', 'cut at Aldermoor'], one(1, ' at Aldermoor', '')], [['delete a month'], one(1, ' a month', '')],
  [['insert always before booked', 'add always before booked'], one(1, 'I booked', 'I always booked')], [['write Aldermoor in capitals', 'put Aldermoor in capital letters'], one(1, 'Aldermoor', 'ALDERMOOR')], [['add a comma after calls', 'put a comma after calls'], one(1, 'calls', 'calls,')], [['delete the comma after Murphy'], one(1, 'Murphy,', 'Murphy')],
  // Whole parts, by what they are. The greeting is not the first sentence.
  [['delete the last sentence', 'remove the last sentence please', 'take the last sentence out'], [1, `Dear Ms Murphy,\n\n${BODY}`]], [['replace the last sentence with See you soon', 'change the last sentence to see you soon', 'the last sentence should say see you soon'], one(1, Q, 'See you soon.')], [['replace the last sentence with can we meet on Monday'], one(1, Q, 'Can we meet on Monday?')],
  [['the second sentence should say I booked 60 meetings a month', 'change the second sentence to I booked 60 meetings a month'], one(1, B, 'I booked 60 meetings a month.')], [['delete the first sentence of the first paragraph', 'delete the first sentence', 'delete the first sentence in the first paragraph'], [1, body(`${B} ${C}`)]], [['delete the sentence about the notice period', 'remove the sentence with notice period'], [1, body(`${A} ${B}`)]],
  [['delete the last two sentences'], [1, `Dear Ms Murphy,\n\n${A} ${B}`]], [['delete the first paragraph'], [1, `Dear Ms Murphy,\n\n${Q}`]], [['delete the greeting'], [1, `${BODY}\n\n${Q}`]], [['change the greeting to Hello Anna', 'start with Hello Anna'], one(1, 'Dear Ms Murphy,', 'Hello Anna,')], [['delete everything after a month'], [1, `Dear Ms Murphy,\n\n${A} ${B}`]], [['delete everything', 'delete the whole text'], [1, '']],
  [['move the second sentence up'], [1, body(`${B} ${A} ${C}`)]], [['move the last sentence to the start'], [1, `Dear Ms Murphy,\n\n${Q} ${BODY}`]], [['move the last paragraph up'], [1, `Dear Ms Murphy,\n\n${Q}\n\n${BODY}`]], [['write the first line in capitals'], one(1, 'Dear Ms Murphy,', 'DEAR MS MURPHY,')],
  // Something new, where a letter wants it.
  [['add I speak German at the end', 'end with I speak German'], [1, MAIL + ' I speak German.']], [['add I can start in March after the second sentence', 'add the sentence I can start in March after a month'], [1, body(`${A} ${B} I can start in March. ${C}`)]], [['start with I hope you are well', 'put I hope you are well at the start'], [1, body('I hope you are well. ' + BODY)]], [['put by the way at the start'], [1, body('By the way, ' + BODY)]],
  [['end with kind regards new line Sean'], [1, MAIL + '\n\nKind regards\nSean']], [['add thank you for your time before could we talk'], one(1, Q, 'Thank you for your time. ' + Q)],
  // Another field, by its name.
  [['add SQL to the skills', 'add the skill SQL'], one(2, 'negotiation', 'negotiation, SQL')], [['remove HubSpot from the skills', 'delete HubSpot'], one(2, ' HubSpot,', '')], [['replace HubSpot with Pipedrive in the skills', 'swap Hub Spot for Pipedrive'], one(2, 'HubSpot', 'Pipedrive')], [['change sales to business'], one(0, 'Sales', 'Business')], [['delete the last skill'], one(2, ', negotiation', '')],
];
const other = [];
let count = 0;
// The words of a made-up CV, as a computer hands them in.
const CV = '## Professional Summary\nData analyst with four years in retail.\n## Skills\n**Tools:** SQL, Excel\n## Professional Experience\n**Data Analyst**\nQuay Foods | Dublin | January 2024 – Present\n- Built monthly reports in SQL\n- Answered questions of the managers\n**Shop Assistant**\nCorner Books | Galway | June 2021 – December 2023\n- Helped customers to find books\n- Counted the till every evening';
const say = (said, order, now, wanted) => { count += 1; if (!now || now.n !== wanted[0] || now.text !== wanted[1]) other.push(`“${said}” ${JSON.stringify(order)}\n    gives  ${JSON.stringify(now?.text ?? now)}\n    not    ${JSON.stringify(wanted[1])}`); else if (now.text && /^\s|\s$/.test(now.text.slice(now.from, now.to))) other.push('“' + said + '” marks a gap'); };
for (const [all, wanted] of DOES) for (const said of all) { const { order, now } = after(said); say(said, order, now, wanted); }
// A letter that is signed: the end is before the closing words, and these can be changed alone.
for (const [said, wanted] of [['add I speak German at the end', SIGNED.replace(Q, Q + ' I speak German.')], ['delete the last sentence', SIGNED.replace('\n\n' + Q, '')], ['change the closing to best wishes', SIGNED.replace('Kind regards,', 'Best wishes,')], ['end with many thanks', SIGNED.replace('Kind regards,', 'Many thanks,')]]) { const { order, now } = after(said, SIGNED); say(said, order, now, [1, wanted]); }
assert.equal(other.join('\n'), '');
// What is not sure is asked: two places, or a word that is only alike. What does not stand there is said.
assert.deepEqual(after('delete my', 'My first job and my last job.').now.which.length, 2);
assert.deepEqual(after('replace Alderman with Brindlewick').now.which?.map(({ words }) => /Aldermoor/.test(words)), [true]);
assert.deepEqual([after('replace banana with apple').now.no, after('delete the greeting', 'No greeting here.').now.no], ['“banana” does not stand here.', 'There is no greeting here.']);
assert.match(after('replace cold calls with ' + 'very '.repeat(700) + 'cold calls').now.no, /at most 3000/);
assert.deepEqual(after('delete it', MAIL, { n: 1, from: MAIL.indexOf(' a month'), to: MAIL.indexOf(' a month') + 8 }).now.text, MAIL.replace(' a month', ''));
// What is no change of words: a field, an order of the app, a wish for the AI, and talk in the room, which is only done after a yes.
const acts = (said) => { const { act, name, value, unsure } = after(said).order || {}; return [act, name, value, unsure].filter((each) => each !== undefined); };
for (const [said, wanted] of [['the subject is Sales role comma Dublin', ['field', 'the subject', 'Sales role, Dublin']], ['set the subject to Hello', ['field', 'the subject', 'Hello']], ['clear the subject', ['field', 'the subject', '']], ['make it shorter', ['wish']], ['change the last sentence to something warmer', ['wish']], ['I would like a warmer ending', ['wish']], ['translate it into German', ['wish']], ['mention that I have a driving licence', ['wish']],
  ['the weather is nice today', ['wish', true]], ['save', ['save']], ['undo', ['undo']], ['redo', ['redo']], ['dictate', ['dictate']], ['read it back', ['recite']], ['open Sean', ['customer']], ['approve Aldermoor', ['approve']], ['goal 8', ['goal']], ['set the goal to 8 for Sean', ['goal']], ['next', ['next']], ['submit', ['hand']], ['edit the subject', ['change']], ['cancel', ['no']], ['computer, open Word', ['whole']], ['Hey computer, delete the last sentence', ['whole']], ['the computer is on', ['wish', true]], ['save the text', ['save']]]) { count += 1; assert.deepEqual(acts(said), wanted, said); }
assert.equal(meant('delete Sean', { ...base, fields: [], texts: [] }).act, 'ask', 'without a text it is the button');
assert.deepEqual([meant('save', { ...base, labels: ['save'] }).act, meant('change the CV', { ...base, fields: [], texts: [], labels: ['change the cv'] }).act], ['save', 'change'], 'the Save of the open window and what only opens a window need no second word');
// What is dictated: no sign that nobody said, and a big letter only behind the end of a sentence.
let written = ''; for (const piece of ['dear Anna comma', 'new paragraph', 'i have worked in sales', 'For two years full stop', 'could we talk question mark']) written = dictated(written, piece).text;
assert.equal(written, 'Dear Anna,\n\nI have worked in sales for two years. Could we talk?');
assert.deepEqual([dayOf('the 3rd of March', '2027-01-10'), dayOf('12 January 2028', '2027-01-10'), dayOf('tomorrow', '2026-12-31'), dayOf('soon', '2026-12-31')], ['2027-03-03', '2028-01-12', '2027-01-01', null]);
assert.deepEqual([optionOf('four weeks', [['2w', '2 weeks'], ['4w', '4 weeks']]), optionOf('immediately', [['now', 'Immediately'], ['4w', '4 weeks']]), optionOf('banana', [['now', 'Immediately']])], ['4w', 'now', null]);
const STATUS = [['', 'Choose one'], ['citizen', 'Citizen or permanent resident there'], ['eu-eea-uk', 'EU, EEA or UK citizen'], ['other', 'Another permit'], ['none', 'No permission yet']];
assert.deepEqual(['EU citizen', 'citizen', 'a UK citizen', 'no permission', 'other thing'].map((said) => optionOf(said, STATUS)), ['eu-eea-uk', 'citizen', 'eu-eea-uk', 'none', null], 'a choice by some of its words');
for (const [said, number] of [['plus 49 151 000 00 001', '+49 151 000 00 001'], ['+353 87 555 0103', '+353 87 555 0103'], ['zero eight seven five five five zero one zero three', '0875550103'], ['zero eight seven, double five five, 0103', '0875550103'], ['plus forty nine one five one triple zero', '+49 151000'], ['oh eight seven', '087']]) assert.equal(phoneOf(said), number, said);
assert.deepEqual(['Berlin and Munich', 'Berlin, Munich and Cologne', 'Berlin, Munich, and Cologne', 'Cork'].map(listOf), ['Berlin, Munich', 'Berlin, Munich, Cologne', 'Berlin, Munich, Cologne', 'Cork']);
assert.deepEqual(changesOf('I led a big team.', 'I led a team of five.').map(({ how, text }) => how + ':' + text.trim()), ['same:I led a', 'gone:big team.', 'new:team of five.']);
{ const from = performance.now(); for (let n = 0; n < 5; n += 1) for (const [all] of DOES) for (const said of all) after(said); const each = (performance.now() - from) / 5 / count; assert.ok(each < 10, 'a sentence takes ' + each.toFixed(2) + ' ms'); console.log(`  ${count} sentences do to a text what they say, ${each.toFixed(2)} ms each`); }

// ---------- 2 In the windows of the app ----------
const site = await makeWorld(['use']);
await fillApp(site); fillLinkedin(site);
const { row } = site, linkedin = (id) => JSON.parse(row('SELECT texts_json AS json FROM linkedin_work WHERE candidate_id = ?', id).json), headline = () => linkedin('sean').find((text) => text.id === 'headline').text;
const browser = await openBrowser('texts by voice', { worker, env: site.env, people: { owner: as('owner') } });
if (!browser) { console.log('Passed without a browser. SKIP the windows of the app: no Chrome on this computer.'); process.exit(0); }
const { open, seen } = listening(browser), soon = async (read, wanted, what) => { for (let n = 0; ; n += 1) { const now = read(); if (JSON.stringify(now) === JSON.stringify(wanted)) return; if (n > 60) assert.deepEqual(now, wanted, what); await new Promise((done) => { setTimeout(done, 50); }); } };
// The computer that answers a wish: a stand-in in the page. wishes: what was asked. answers: what it says, one after the other.
const AI = `globalThis.wishes = []; globalThis.answers = []; { const real = fetch; globalThis.fetch = async (url, how) => { const path = String(url.url ?? url); if (!path.includes('/app/wish')) return real(url, how); const give = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } }); if (how?.method === 'POST') { const ask = JSON.parse(how.body); if (ask.what !== 'ready') wishes.push(ask); return give({ id: 'w1' }); } return give(answers.shift()); }; } 1`;
try {
  const page = await open('computer', '#c/sean/linkedin'), value = () => page.run("document.querySelector('dialog[open] textarea').value"), marked = () => page.run("(() => { const box = document.querySelector('dialog[open] textarea'); return box.value.slice(box.selectionStart, box.selectionEnd); })()");
  await page.run(AI + "; ear.pack = 'available'; localStorage.setItem('gh-voice', JSON.stringify({ known: true, lang: 'en-IE' })); 1"); await page.reload(); await page.sees('.ear'); await page.quiet(); await page.run(AI + "; ear.pack = 'available'; 1"); await page.click('.ear'); await page.sees('.voice');

  // ---------- A text: opened, changed word by word, taken back, done again, saved ----------
  const was = headline(), [first] = was.split(/\s+/);
  await page.say('change the headline', 'Open. Say what to change.'); await page.sees('dialog[open] textarea'); assert.equal(await value(), was);
  await page.say(`replace ${first} with Junior`, 'Which one?'); assert.ok(await page.run("document.querySelectorAll('.voice-choices button').length") > 1, 'the word stands there twice'); assert.equal(await value(), was); await page.say('one', 'is now “Junior”'); assert.equal(await value(), was.replace(first, 'Junior')); assert.equal(await marked(), 'Junior', 'what was changed is marked'); await look(page, 'voice-text', ['computer', 'phone']);
  await page.say('add ready to start in March at the end', 'Added'); const longer = await value(); assert.match(longer, /ready to start in March/);
  await page.say('undo', 'Taken back.'); assert.equal(await value(), was.replace(first, 'Junior')); await page.say('undo', 'Taken back.'); assert.equal(await value(), was); await page.say('redo', 'Done again.'); await page.say('redo', 'Done again.'); assert.equal(await value(), longer);
  await page.say('replace banana with apple', 'does not stand here. Shall the AI do it?'); await page.say('no', 'Left as it is.');
  assert.equal(headline(), was, 'nothing is saved before somebody says so'); await page.say('save', 'Save'); await page.gone('dialog[open]'); await soon(headline, longer, 'the headline is saved');

  // ---------- "Close": a window with filled fields closes; one in which somebody wrote something is closed by hand ----------
  await page.say('HR emails of Conor', 'emails to HR'); await page.at('#c/conor/hr'); await page.quiet();
  await page.say('settings of the HR emails', 'Settings of the HR emails'); await page.sees('dialog[open]', 'HR emails for Conor'); assert.ok(await page.run("[...document.querySelectorAll('dialog[open] input')].some((one) => one.value.length > 3)"), 'its fields are filled');
  await page.say('close'); await page.gone('dialog[open]');
  await page.say('settings of the HR emails', 'Settings of the HR emails'); await page.sees('dialog[open]', 'HR emails for Conor'); await page.type('dialog[open] textarea', 'Example Works'); await page.say('close', 'Something is typed in this window. Close it by hand.'); await page.press('Escape'); await page.gone('dialog[open]');
  // An answer to an employer, from the first word to the mailbox. It goes out only after "yes, send it".
  const ours = () => site.rows("SELECT body, state FROM outreach_mails WHERE candidate_id = 'conor' AND kind = 'answer'"), { company: firm } = site.row("SELECT company FROM outreach_mails WHERE candidate_id = 'conor' AND answer IS NOT NULL");
  await page.say('write an answer to ' + firm, 'Write an answer to ' + firm); await page.sees('dialog[open]', 'Answer to ' + firm);
  await page.say('my answer is thank you comma Tuesday at eleven suits me well', 'Thank you, Tuesday at eleven suits me well.'); await page.say('replace Tuesday with Wednesday', 'is now “Wednesday”'); await page.say('add a sentence I can also come on Friday', 'I can also come on Friday');
  await page.say('with the CV', 'With the CV: yes.'); await page.say('with the CV', 'It is so already.'); await page.say('untick with the CV', 'With the CV: no.'); await page.say('undo', 'Taken back.'); assert.equal(await page.run("document.querySelector('dialog[open] [type=checkbox]').checked"), true);
  await page.say('untick with the CV', 'With the CV: no.'); await page.say('send from the mailbox', 'Say “yes, send it”.'); await page.say('yes', 'Say “yes, send it”'); assert.deepEqual(ours(), [], 'a plain yes sends nothing');
  await page.say('yes send it', 'Pressed: Send from the mailbox'); await page.gone('dialog[open]'); assert.deepEqual(ours(), [{ body: 'Thank you, Wednesday at eleven suits me well. I can also come on Friday.', state: 'planned' }]);
  await page.say('LinkedIn of Sean', 'LinkedIn'); await page.at('#c/sean/linkedin'); await page.quiet();

  // ---------- A wish: the AI writes, the page shows what changed, and only a yes keeps it ----------
  const old = headline(), better = 'Data analyst who turns shop numbers into plans';
  await page.say('change the headline', 'Open'); await page.sees('dialog[open] textarea');
  await page.run(`answers.push({ state: 'done', text: ${JSON.stringify(better)}, doubts: ['plans'], by: 'ChatGPT' }); 1`); await page.say('make it shorter', 'Not in the facts: plans. Keep it?');
  const asked = (await page.run('wishes')).at(-1); assert.deepEqual([asked.what, asked.customer, asked.kind, asked.text, asked.wish], ['text', 'sean', 'linkedin', old, 'make it shorter']);
  await page.sees('.voice-diff', 'What ChatGPT changed'); assert.ok(await page.run("document.querySelectorAll('.voice-diff del').length > 0 && document.querySelectorAll('.voice-diff ins').length > 0")); await look(page, 'voice-wish', ['computer', 'phone', 'dark', 'tablet']);
  await page.say('no', 'Left as it was.'); assert.equal(await value(), old); await page.gone('.voice-diff');
  await page.run(`answers.push({ state: 'done', text: ${JSON.stringify(better)}, doubts: [], by: 'Claude' }); 1`); await page.say('make it shorter', 'Keep it? Say yes or no.'); await page.say('yes', 'Kept.'); assert.equal(await value(), better); await page.gone('.voice-diff'); assert.equal(headline(), old);
  await page.run("answers.push({ state: 'no', why: 'No computer of the team is on.' }); 1"); await page.say('make it friendlier', 'No computer of the team is on.'); assert.equal(await value(), better);
  // Talk in the room is no order: it is asked first, and a no costs nothing.
  const before = await page.run('wishes.length'); await page.say('did you see the match last night', 'Shall the AI do this'); await page.say('no', 'Left as it is.'); assert.equal(await page.run('wishes.length'), before);
  await page.say('undo', 'Taken back.'); await page.press('Escape'); await page.gone('dialog[open]'); assert.equal(headline(), old);

  // ---------- Dictation, a list with a line for each thing, and the facts, whose confirming wants a yes ----------
  await page.say('open the facts of Sean', 'CVs and facts'); await page.at('#c/sean/cv'); await page.quiet(); await page.say('change the facts', 'Open'); await page.sees('dialog[open] textarea');
  const facts = await value(); await page.say('add I speak Irish at the end', 'Added'); assert.equal(await value(), facts.trimEnd() + '\n- I speak Irish', 'a new line has the sign of the lines above it');
  await page.say('dictate', 'I write down what you say.'); await page.say('new line'); await page.say('I have a driving licence', 'Written.'); await page.say('open Maria', 'Written.'); assert.match(await value(), /\n- I speak Irish\nI have a driving licence open Maria$/, 'while it writes, a sentence is no order'); await page.say('undo', 'Taken back.'); await page.say('stop dictating', 'orders again');
  await page.say('save', 'Say “yes”'); await page.say('yes', 'Save and confirm'); await page.gone('dialog[open]'); await soon(() => /- I speak Irish\nI have a driving licence$/.test(row("SELECT confirmed_text AS text FROM customer_facts WHERE candidate_id = 'sean'")?.text || ''), true, 'the facts are confirmed');

  // ---------- A CV, line by line: bullets, skills and jobs by their names, lines that come, go and move. A computer builds it and runs every check ----------
  const { id: cvId, company } = row("SELECT m.review_cv_id AS id, m.company FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.candidate_id = 'sean' AND q.state = 'ready-to-decide'"), lines = () => page.run("[...document.querySelectorAll('.ed textarea')].map((area) => area.value)");
  site.put("INSERT INTO cv_papers (version_id, candidate_id, source_text, updated_at) VALUES (?, 'sean', ?, ?) ON CONFLICT (version_id) DO UPDATE SET source_text = excluded.source_text", cvId, CV, new Date().toISOString());
  await page.say('your turn', 'Your turn'); await page.at('#turn'); await page.quiet(); await page.say('read ' + company, company); await page.sees('dialog[open] button', 'Change the CV'); await page.say('change the CV', 'Open. Say what to change.'); await page.sees('.ed textarea');
  assert.deepEqual(await lines(), ['Data analyst with four years in retail.', 'SQL, Excel', 'Built monthly reports in SQL', 'Answered questions of the managers', 'Helped customers to find books', 'Counted the till every evening']);
  await page.say('the second bullet should say Answered the questions of the managers every day', 'is now “Answered the questions of the managers every day”'); await page.say('add a line Trained two new colleagues', 'Added'); await page.say('move it up', 'Moved up.'); await page.say('add a bullet Ran the reading club to Corner Books', 'Added');
  await page.say('the first bullet of the shop assistant should say Helped customers to find a good book', 'is now'); await page.say('add Tableau to the tools', 'Added'); await page.say('the summary should say Data analyst with five years in retail', 'Professional Summary'); await page.say('delete the last bullet', 'Taken out'); await page.say('undo', 'Taken back.');
  assert.deepEqual(await lines(), ['Data analyst with five years in retail.', 'SQL, Excel, Tableau', 'Built monthly reports in SQL', 'Trained two new colleagues', 'Answered the questions of the managers every day', 'Helped customers to find a good book', 'Counted the till every evening', 'Ran the reading club']);
  assert.equal(await page.run("document.activeElement.getBoundingClientRect().bottom <= document.querySelector('.voice:not([hidden])').getBoundingClientRect().top"), true, 'the line that was spoken about stands above what was said');
  await look(page, 'voice-cv', ['computer', 'phone', 'dark', 'tablet']);
  // A wish for one line gives the AI only that line, with the role it is for. A wish for the CV as a whole is an order for the computer that writes CVs, and wants a yes.
  await page.run("answers.push({ state: 'done', text: 'Built the monthly reports', doubts: [], by: 'Claude' }); 1"); await page.say('make the first bullet shorter', 'Keep it? Say yes or no.'); { const { kind, text, matchId, name } = (await page.run('wishes')).at(-1); assert.deepEqual([kind, text, matchId === row("SELECT match_id AS id FROM applydesk_queue WHERE candidate_id = 'sean' AND state = 'ready-to-decide'").id, name], ['cv', 'Built monthly reports in SQL', true, 'Data Analyst, Quay Foods']); } await page.say('yes', 'Kept.');
  await page.say('save', 'Save'); await page.gone('.ed'); const order = () => JSON.parse(row("SELECT p.ask_json AS ask FROM engine_orders o JOIN engine_order_papers p ON p.order_id = o.id WHERE o.kind = 'edit' AND o.candidate_id = 'sean' AND o.state = 'waiting'")?.ask ?? '{}').text;
  await soon(order, CV.replace('four years', 'five years').replace('SQL, Excel', 'SQL, Excel, Tableau').replace('- Built monthly reports in SQL', '- Built the monthly reports').replace('- Answered questions of the managers', '- Trained two new colleagues\n- Answered the questions of the managers every day').replace('to find books', 'to find a good book').replace('every evening', 'every evening\n- Ran the reading club'), 'the computer gets these very words');
  await page.say('close', 'Closed.');

  // ---------- What is gone for good wants its own full yes, for the button and for the question behind it ----------
  await page.say('outreach of Conor', 'outreach'); await page.at('#c/conor/people'); await page.quiet();
  const { name: person } = row("SELECT name FROM linkedin_people WHERE candidate_id = 'conor' AND state = 'ready' LIMIT 1"), there = () => row('SELECT COUNT(*) AS n FROM linkedin_people WHERE name = ?', person).n;
  await page.say('change ' + person, 'Open. Say what to change.'); await page.say('remove from the list', 'Say “yes, delete it”.'); await page.say('yes', 'Say “yes, delete it”, or “no”.'); await page.say('yes, delete it', 'Everything about this person is deleted here'); await page.say('yes', 'Say “yes, delete it”, or “no”.'); assert.equal(there(), 1, 'a yes in the room deletes nobody');
  await page.say('yes, delete it', 'Done.'); await soon(there, 0, 'gone');

  // ---------- Where somebody looks for work: a phone number, a country more, and what counts there alone ----------
  const details = () => JSON.parse(row("SELECT profile_json AS json FROM application_permissions WHERE candidate_id = 'sean'").json), stands = (key, n) => page.run(`document.querySelectorAll('.land-row')[${n}].querySelector('[data-key=${key}]').value`);
  await page.say("Sean's jobs", 'jobs'); await page.at('#c/sean/jobs'); await page.quiet(); await page.say('change the countries of Sean', 'Open. Say what to change.'); await page.sees('.land-sheet .land-row'); const kept = details();
  await page.say('set the phone to plus 49 151 000 00 001', 'Phone, with its country code: +49 151 000 00 001.'); await page.say('set lives in to Germany', 'Lives in: Germany.');
  await page.say('add a country', 'Add a country'); await page.until("document.querySelectorAll('.land-row').length === 2", 'one row more'); await page.say('the second country is Germany', 'Country: Germany.');
  await page.say('the places are Berlin and Munich', 'Berlin, Munich.'); await page.say('permission is EU citizen', 'EU, EEA or UK citizen.'); await page.say('the right to work is yes', 'Yes.'); await page.say('sponsorship is not needed', 'Not needed there.'); await page.say('set the pay to 60,000', '60000.');
  assert.deepEqual(await Promise.all(['country', 'locations', 'visaType', 'authorised', 'sponsorship', 'expectedPay'].map((key) => stands(key, 1))), ['DE', 'Berlin, Munich', 'eu-eea-uk', 'yes', 'no', '60000']);
  // By its country, whichever row is open: nothing goes to the other one.
  const home = await stands('expectedPay', 0); await page.say('the pay in Ireland is 45000', '45000.'); assert.deepEqual([await stands('expectedPay', 0), await stands('expectedPay', 1)], ['45000', '60000']); await page.say('undo', 'Taken back.'); assert.equal(await stands('expectedPay', 0), home);
  await look(page, 'voice-lands', ['computer', 'phone']); await page.say('save', 'Save'); await page.gone('dialog[open]');
  await soon(() => { const { phone, lives, more } = details(); return [phone, lives, more?.map((one) => [one.country, one.locations, one.expectedPay])]; }, ['+49 151 000 00 001', 'DE', [['DE', 'Berlin, Munich', 60000]]], 'the answers are saved'); assert.equal(String(details().expectedPay ?? ''), String(kept.expectedPay ?? ''), 'and those of the first country are as they were');

  // ---------- The windows for all customers. A Gmail opens in the customer's own browser, and that is on a computer ----------
  await page.say('Gmail accounts', 'Gmail accounts'); await page.sees('dialog[open]', 'Gmail accounts'); await page.quiet(); await page.say('close', 'Closed.'); await page.gone('dialog[open]');
  await page.say('what runs by itself', 'What runs by itself'); await page.sees('dialog[open]', 'What runs by itself'); await page.quiet(); await page.say('close', 'Closed.'); await page.gone('dialog[open]');
  await page.say('computer open Word', 'That works in the app on the computer, not from here.');
  await page.say('open the Gmail of Sean', 'That Gmail opens on the computer.'); await page.sees('dialog[open]', 'Gmail accounts'); await page.quiet(); await page.say('close', 'Closed.'); await page.gone('dialog[open]');

  // ---------- A sentence that nothing here understands: the AI names our own acts, and they wait for a yes ----------
  const goal = () => row("SELECT json_extract(settings_json, '$.\"gh.day_goal\"') AS goal FROM engine_settings WHERE candidate_id = 'sunita'")?.goal;
  await page.say('customers', 'Customers'); await page.at('#customers');
  await page.run("answers.push({ state: 'done', acts: [{ act: 'goal', customer: 'sunita', number: 11 }], say: 'Sunita gets eleven applications a day', by: 'Claude' }); 1");
  await page.say('Sunita could take a few more every day I think eleven', 'Not understood. Shall the AI work it out?'); assert.notEqual(goal(), 11); await page.say('yes', 'Sunita gets eleven applications a day? Say yes.'); assert.notEqual(goal(), 11, 'not before the yes');
  const sent = (await page.run('wishes')).at(-1); assert.equal(sent.what, 'do'); assert.ok(sent.world.acts.length > 6 && sent.world.acts.every(({ act }) => !/^(?:submit|send|delete|remove|sign|login|human|password)/.test(act))); assert.ok(sent.world.customers.some(({ id }) => id === 'sunita'));
  await page.say('yes', '11 applications a day'); await soon(goal, 11, 'the goal');
  await page.run("answers.push({ state: 'done', acts: [{ act: 'burn', customer: 'sunita' }], say: 'It burns', by: 'Claude' }); 1"); await page.say('please do something that we do not have', 'Shall the AI work it out?'); await page.say('yes', 'That is not possible here.');
  assert.deepEqual(seen.flatMap((each) => [...each.problems.filter((problem) => !/robots/.test(problem)), ...each.dialogs]), []);
  console.log('Texts by voice passed: words, sentences and whole parts, fields, dictation, undo and redo, and wishes that an AI writes and a person keeps.');
} finally { await browser.close(); }
