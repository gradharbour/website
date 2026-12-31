import assert from 'node:assert/strict';
import { look, MEASURE } from '../scripts/app-look.mjs';
import { pressApp } from '../scripts/app-press.mjs';
import { fillApp } from '../scripts/app-world.mjs';
import { fillLinkedin, PAGE } from '../scripts/app-world-linkedin.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, worker } from '../scripts/data-world.mjs';

// The tabs "LinkedIn" and "Outreach" of the ApplyJet app (dist/staff-app-linkedin.js, dist/staff-app-people.js) in a real Chrome, with a made-up computer that writes the words. Every button is
// pressed as a person does it, and what it did is read from the database. What counts and what is refused is decided by the server: check-linkedin.mjs. PICTURES=<folder> keeps a picture of each
// state. Nobody in it is real, and nothing goes to LinkedIn: what is copied and what is opened is only written down.
const site = await makeWorld(['use']);
await fillApp(site);
const computer = fillLinkedin(site), { put, row } = site;
const browser = await openBrowser('LinkedIn in the app', { worker, env: site.env, people: { owner: as('owner'), admin: as('admin') } });
if (!browser) { console.log('Skipped LinkedIn in the app: no Chrome on this computer.'); process.exit(0); }
const app = pressApp(browser), { press, paste, copied, opened, count } = app, by = (label) => `[aria-label="${label}"]`, tab = { within: '[role=tabpanel]' };
const work = (id) => { const one = row('SELECT * FROM linkedin_work WHERE candidate_id = ?', id); return { ...one, texts: JSON.parse(one.texts_json), seen: JSON.parse(one.seen_json) }; };
const person = (name) => row('SELECT * FROM linkedin_people WHERE name = ?', name), text = (id, which) => work(id).texts.find((one) => one.id === which);
const news = async (page) => { await page.run("document.dispatchEvent(new Event('visibilitychange')); 1"); await page.quiet(); };
const writes = async (page) => { assert.equal(await computer(worker), true, 'something waits for a computer'); await news(page); };
const off = (page, css) => page.run(`document.querySelector(${JSON.stringify(css)}).disabled`), said = (page) => page.text('#app-toast');
const unfold = async (page, name) => { if (!await page.run(`[...document.querySelectorAll('#pl-send details[data-person]')].find((one) => one.querySelector('b').textContent === ${JSON.stringify(name)}).open`)) await press(page, '#pl-send summary', name); };
const close = (page) => press(page, 'dialog[open] header .btn');

// ---------- 1 A profile from nothing to delivered ----------
let page = await app.open('owner', 'c/eva/linkedin', 'computer', '#ln-head h2');
await page.sees('#ln-head .note', 'The facts of Eva are not confirmed yet.');
await look(page, 'li-new', undefined, tab);
await press(page, '#ln-head .btn', 'Confirm them in Operations');
assert.match(await opened(page), /\/staff#customers\?customer=eva&tab=details$/);
// The link: a wrong one is refused in words, a right one is kept.
await press(page, by('Change the link'));
await page.type('dialog[open] input', 'https://www.example.com/in/eva');
await press(page, 'dialog[open] .btn.main', 'Save');
await page.sees('#app-toast.stop', 'linkedin.com/in/');
await page.type('dialog[open] input', 'linkedin.com/in/eva-example-two');
await press(page, 'dialog[open] .btn.main', 'Save', 'Saved.');
await page.gone('dialog[open]');
assert.equal(row("SELECT profile_json ->> '$.linkedin' AS url FROM application_permissions WHERE candidate_id = 'eva'").url, 'https://www.linkedin.com/in/eva-example-two');
await press(page, '#ln-head .btn', 'Open the profile');
assert.equal(await opened(page), 'https://www.linkedin.com/in/eva-example-two');
// The page: too short, of somebody else, read, removed, and the right one.
const area = by('The page of the profile');
await paste(page, area, 'Eva Example');
await page.sees('#ln-page .note.stop', 'This is too short to be a profile.');
await page.type(area, 'Words that somebody types here');
await news(page);
assert.equal(await page.run(`document.querySelector(${JSON.stringify(area)}).value`), 'Words that somebody types here', 'news do not take away what is being written');
await press(page, '#ln-page .btn', 'Save the page');
await page.sees('#ln-page .note.stop', 'This is too short to be a profile.');
await page.type(area, '');
await paste(page, area, PAGE('Somebody Else'));
await page.sees('#ln-page .note', 'The name Eva Example does not stand at the top of this page.');
await press(page, '#ln-page .btn', 'Paste it again');
await press(page, '#ln-page .btn', 'Cancel');
await press(page, '#ln-page .btn', 'Read it');
await page.sees('dialog[open] .advert', 'Somebody Else');
await press(page, 'dialog[open] .btn', 'Remove it', 'Removed.');
assert.equal(work('eva').pasted, null);
await paste(page, area, PAGE('Eva Example'));
await page.sees('#ln-page .line', 'Pasted');
assert.equal(await count(page, '#ln-page .note'), 0);
assert.equal(work('eva').pasted, PAGE('Eva Example'));
// What the eye sees. One thing brings another with it.
await page.sees('#ln-texts', 'First press what you see on the profile');
await press(page, by('Banner: Says what they do'));
await page.sees(by('Banner: Their own') + '[aria-pressed=true]');
assert.deepEqual([work('eva').seen.banner_custom, work('eva').seen.banner_positioning], [true, true]);
await press(page, by('Banner: Their own'));
assert.deepEqual([work('eva').seen.banner_custom, work('eva').seen.banner_positioning], [false, false]);
for (const label of ['Photo: There is one', 'Featured: 1', 'Activity: In 30 days']) await press(page, by(label));
assert.deepEqual([work('eva').seen.photo, work('eva').seen.featured, work('eva').seen.last_activity], [true, 1, 'month']);
assert.equal(await off(page, '#ln-texts .btn.main'), true, 'nothing is written without confirmed facts');
// The facts are confirmed: a computer may write.
site.add('customer_facts', { candidate_id: 'eva', confirmed_text: 'Data Assistant at Northlight.', confirmed_by: 'owner@example.com', confirmed_at: iso(0), version: 1, updated_at: iso(0) });
await app.again(page);
assert.equal(await count(page, '#ln-head .note'), 0);
await press(page, '#ln-texts .btn', 'Write the new texts', 'Ordered. A computer writes them.');
await page.sees('#ln-texts .chip', 'Wait for a computer');
assert.equal(work('eva').asked, 'write');
await look(page, 'li-ordered', ['computer', 'phone'], tab);
await writes(page);
await page.sees('#ln-texts details[data-text=headline][open]');
assert.equal(await count(page, '#ln-texts details'), 6);
await look(page, 'li-texts', undefined, tab);
// Into LinkedIn, one after the other. The next one opens by itself.
await press(page, by('Copy: Headline'), undefined, 'Copied: Headline');
assert.equal(await copied(page), text('eva', 'headline').text);
await press(page, by('It is in LinkedIn: Headline'), undefined, 'Noted: Headline is in LinkedIn.');
assert.equal(text('eva', 'headline').done, true);
await page.sees('details[data-text=about][open]');
// Changed by hand: a computer looks at it first.
await press(page, by('Change: About'));
await page.type('dialog[open] textarea', 'I write the weekly sales report at Northlight.\n\nWrite to me here.');
await look(page, 'li-change', ['computer', 'phone']);
await press(page, 'dialog[open] .btn.main', 'Save', 'Saved. A computer checks it.');
await page.gone('dialog[open]');
await page.sees('details[data-text=about] .chip', 'Is checked');
assert.deepEqual([text('eva', 'about').text, text('eva', 'about').changed, await off(page, by('It is in LinkedIn: About'))], ['I write the weekly sales report at Northlight.\n\nWrite to me here.', true, true]);
await writes(page);
await page.gone('details[data-text=about] .chip');
await press(page, by('It is in LinkedIn: About'), undefined, 'Noted: About is in LinkedIn.');
for (const title of ['Data Assistant at Northlight', 'Shop Assistant at Fennimore Foods']) await press(page, by('It is in LinkedIn: ' + title), undefined, 'Noted: ');
await press(page, by('Copy Power BI'), undefined, 'Copied: Power BI');
await page.sees(by('Copy Power BI') + '[aria-pressed=true]');
assert.equal(await copied(page), 'Power BI');
await press(page, by('It is in LinkedIn: Skills'), undefined, 'Noted: Skills');
await press(page, by('It is in LinkedIn: Words for the banner'), undefined, 'Noted: ');
// Every text is in, and the points are not enough yet: the rest is what the eye sees.
await page.sees('#ln-texts .ln-left', 'more points');
assert.equal(await page.run("[...document.querySelectorAll('#ln-texts .btn')].find((one) => one.textContent === 'Deliver').disabled"), true);
for (const label of ['Banner: Says what they do', 'Banner: How to reach them', 'Photo: Under 2 years old', 'Photo: The face fills it', 'Contact: Address with their name', 'Contact: Email or link', 'Contact: Same name everywhere', 'Featured: 3 or more', 'Recommendations: 3 or more', 'Top 3 skills: All 3', 'Activity: In 7 days']) await press(page, by(label));
await press(page, '#ln-texts .btn', 'Deliver', ' points before, ');
const delivered = row("SELECT status, score, score_before AS before FROM service_deliverables WHERE candidate_id = 'eva' AND service = 'linkedin'");
assert.deepEqual([delivered.status, delivered.score >= 80, delivered.before < delivered.score, work('eva').pasted, Boolean(work('eva').delivered_at)], ['delivered', true, true, null, true]);
assert.ok((await said(page)).startsWith(delivered.before + ' points before, ' + delivered.score + ' now'));
await page.sees('#ln-texts .chip', 'Delivered');
await look(page, 'li-delivered', undefined, tab);
await press(page, '#ln-texts .btn', 'Begin again');
await page.sees('#ln-page h2', 'Paste the page here');
await press(page, '#ln-page .btn', 'Cancel');
await page.gone('#ln-page');
// The table of all customers says the same.
assert.deepEqual((await site.call('/api/staff/app')).customers.find(({ id }) => id === 'eva').linkedin, { has: true, status: 'delivered', before: delivered.before, after: delivered.score, next: '', words: '' });

// ---------- 2 A fault, on a phone ----------
page = await app.open('admin', 'c/sean/linkedin', 'phone', '#ln-head h2');
await look(page, 'li-fault', undefined, { ...tab, after: 'phone' });
await page.sideways(async (name) => assert.deepEqual(await page.run(`(${MEASURE})(true, '[role=tabpanel]')`), [], name));
await press(page, 'details[data-text=role-2] > summary');
await page.sees('details[data-text=role-2] .note', '"on the floor" is not in the facts');
assert.equal(await off(page, by('It is in LinkedIn: Shop Assistant at Fennimore Foods')), true);
await press(page, 'details[data-text=headline] > summary');
await press(page, by('As it was: Headline'));
await page.sees('dialog[open] .ln-words', 'Data Assistant at Northlight');
await close(page);
await press(page, by('Not in LinkedIn: Headline'), undefined, 'Taken back.');
assert.equal(text('sean', 'headline').done, false);
await press(page, '#ln-texts .btn', 'Write again');
await press(page, 'dialog[open] .btn', 'Cancel');
assert.equal(work('sean').asked, null);
await press(page, '#ln-texts .btn', 'Write again');
await press(page, 'dialog[open] .btn.main', 'Write again', 'Ordered. A computer writes them.');
await writes(page);
await page.gone('#ln-texts .chip.warn');
assert.deepEqual([work('sean').texts.length, work('sean').texts.some((one) => one.done), work('sean').problems_json], [6, false, '[]']);
// The profile is taken from us: nothing is left to press.
put("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'sean'");
await app.again(page);
assert.equal(await page.run("[...document.querySelectorAll('[role=tabpanel] .btn')].some((one) => /LinkedIn|Deliver|Write|Change:/.test(one.textContent))"), false);

// ---------- 3 Delivered before there was this page, and a first look that fails ----------
browser.answer('owner', 'GET /api/staff/linkedin/tomasz', 500, { error: 'This did not work. Try again in a minute.' });
page = await app.open('owner', 'c/tomasz/linkedin', 'computer', '[role=tabpanel] .note.stop');
browser.answer('owner', 'GET /api/staff/linkedin/tomasz');
await press(page, '[role=tabpanel] .btn', 'Try again');
await page.sees('#ln-texts', 'It was delivered without this page, so its texts are not here.');
await page.sees('#ln-head', '41 points before, 90 now');
await look(page, 'li-before', ['computer', 'phone'], tab);

// ---------- 4 People: the day ----------
page = await app.open('owner', 'c/conor/people', 'computer', '#pl-head h2');
await page.sees('#pl-head', '3 of 10 requests sent today');
await look(page, 'pl-day', undefined, tab);
await press(page, by('Copy the note and open the profile: Aisling Marsh'), undefined, 'Note copied.');
assert.deepEqual([await copied(page), await opened(page)], [person('Aisling Marsh').note, person('Aisling Marsh').url]);
await press(page, by('Sent: Aisling Marsh'), undefined, 'Noted. 4 of 10 today.');
assert.deepEqual([person('Aisling Marsh').state, person('Aisling Marsh').sent_by], ['sent', 'owner@example.com']);
assert.equal(person('Aisling Marsh').sent_on, new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' }));
await page.sees('#pl-head', '4 of 10 requests sent today');
// Left out, and back again.
await press(page, by('Not this one: Bartosz Zielony'), undefined, 'Bartosz Zielony is left out.');
assert.equal(person('Bartosz Zielony').state, 'skip');
await press(page, '#pl-past summary', 'Closed');
await press(page, by('Back: Bartosz Zielony'), undefined, 'Bartosz Zielony is back in the list.');
assert.equal(person('Bartosz Zielony').state, 'ready');
// The words, changed by hand; and a request without any.
await unfold(page, 'Bartosz Zielony');
await press(page, by('Change: Bartosz Zielony'));
await look(page, 'pl-words', ['computer', 'phone']);
await page.type('dialog[open] textarea', 'Hi Bartosz, I applied for the Reporting Analyst role. I would be glad to connect.');
await press(page, 'dialog[open] .btn.main', 'Save', 'Saved.');
assert.equal(person('Bartosz Zielony').note, 'Hi Bartosz, I applied for the Reporting Analyst role. I would be glad to connect.');
await press(page, by('Change: Bartosz Zielony'));
await page.type('dialog[open] textarea', '');
await press(page, 'dialog[open] .btn.main', 'Save', 'Saved.');
await press(page, by('Open the profile: Bartosz Zielony'));
assert.deepEqual([person('Bartosz Zielony').note, await opened(page), await said(page)], [null, person('Bartosz Zielony').url, '']);
await press(page, by('Sent: Bartosz Zielony'), undefined, 'Noted. 5 of 10 today.');
// They accepted: the message, and the second one a week later.
await press(page, by('Copy the message and open the profile: Rosa Quill'), undefined, 'Message copied.');
assert.deepEqual([await copied(page), await opened(page)], [person('Rosa Quill').message, person('Rosa Quill').url]);
await press(page, by('Sent: Rosa Quill'), undefined, 'Noted: the message to Rosa Quill is sent.');
assert.ok(person('Rosa Quill').message_at);
await press(page, by('Copy the message and open the profile: Stefan Moss'), undefined, 'Second message copied.');
assert.equal(await copied(page), person('Stefan Moss').follow);
await press(page, by('Sent: Stefan Moss'), undefined, 'Noted: the message to Stefan Moss is sent.');
assert.ok(person('Stefan Moss').follow_at);
await page.gone('#pl-due');
// Those who wait.
await press(page, '#pl-sent .btn', 'more');
assert.equal(await page.run("document.querySelectorAll('#pl-sent .line').length"), 12);
await press(page, by('Accepted: Kira Sand'), undefined, 'Kira Sand accepted. The message is ready.');
await page.sees('#pl-due details[open]', 'Kira Sand');
await press(page, by('They answered: Kira Sand'), undefined, 'Good. Kira Sand answered.');
await press(page, by('No answer: Quinn Harbour'), undefined, 'Quinn Harbour is closed.');
assert.deepEqual([person('Kira Sand').state, person('Quinn Harbour').state], ['answered', 'no']);
await press(page, '#pl-sent .btn', 'Show fewer');
// A wrong press is taken back, and a person goes out of the list for good.
await press(page, by('Everything about: Lorcan Ash'));
await press(page, by('Not sent: Lorcan Ash'), undefined, 'Taken back.');
assert.deepEqual([person('Lorcan Ash').state, person('Lorcan Ash').sent_on], ['ready', null]);
await press(page, by('Everything about: Mina Holt'));
await press(page, by('Remove from the list: Mina Holt'));
await press(page, `dialog${by('Remove Mina Holt?')} .btn.bad`, 'Remove', 'Mina Holt is removed.');
assert.equal(person('Mina Holt'), undefined);
await page.gone('dialog[open]');
await press(page, '#pl-head .btn', 'See who accepted');
assert.equal(await opened(page), 'https://www.linkedin.com/mynetwork/invite-connect/connections/');
// One without a note: a computer tries again.
await unfold(page, 'Jonas Reed');
await press(page, by('Try again: Jonas Reed'), undefined, 'Ordered. A computer writes it.');
await writes(page);
assert.equal(person('Jonas Reed').state, 'ready');

// ---------- 5 People: found by company ----------
const RESULTS = `<html><head><title>Search</title><style>.a > .b { color: red }</style><script>const x = "<a href='https://www.linkedin.com/in/of-a-script'>No</a>";</script></head><body><!-- <a href="https://www.linkedin.com/in/of-a-comment">No</a> --><ul>
  <li><a href="https://www.linkedin.com/in/ada-lockhart-1a2b?miniProfileUrn=urn%3Ali"><img alt="x > y"><span aria-hidden="true">Ada Lockhart</span><span class="visually-hidden">View Ada Lockhart’s profile</span></a><span>• 2nd</span><div>Senior Recruiter at Kestrel Bay</div><div>Dublin, Ireland</div><button>Connect</button>
    <div><a href="https://www.linkedin.com/in/known-to-both">Known Toboth</a> is a mutual connection</div></li>
  <li><a href="/in/ben-harte/"><span aria-hidden="true">Ben Harte (he/him)</span></a><span>• 3rd+</span><div>Warehouse Assistant</div></li>
  <li><a href="https://ie.linkedin.com/in/s%C3%ADofra-example"><span>Síofra Example</span></a><div>Head of Data &amp; Reporting</div></li>
  <li><a href="https://www.linkedin.com/in/conor-obrien-made-up"><span>Conor</span></a></li><li><a href="https://www.linkedin.com/in/aisling-marsh-made-up"><span>Aisling Marsh</span></a><div>Talent Acquisition Partner</div></li></ul></body></html>`;
await press(page, by('Search on LinkedIn: Recruiters and HR'));
assert.equal(await opened(page), 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent('"Kestrel Bay" (recruiter OR "talent acquisition" OR "human resources")'));
await paste(page, '#pl-find textarea', 'Nobody is in here.');
await page.sees('#app-toast.stop', 'No profile is in it.');
put("UPDATE linkedin_people SET title = 'Recruiter for data teams' WHERE name = 'Kira Sand'");
await news(page); // while the cursor stands in the box the page waits, and what waited never draws over what came after it
await paste(page, '#pl-find textarea', 'Ada Lockhart', RESULTS);
await page.sees('#pl-find', '4 people on the page');
const ticks = () => page.run("Object.fromEntries([...document.querySelectorAll('.pl-found input')].map((one) => [one.getAttribute('aria-label'), one.disabled ? 'in the list' : one.checked]))");
assert.deepEqual(await ticks(), { 'Ada Lockhart': true, 'Ben Harte': false, 'Síofra Example': true, 'Aisling Marsh': 'in the list' });
await look(page, 'pl-found', undefined, tab);
await press(page, '.pl-found label', 'Síofra Example');
await page.sees('#pl-find .btn', 'Add 1 person');
await press(page, '.pl-found label', 'Ben Harte');
await press(page, '#pl-find .btn', 'Add 2 people', '2 people added. A computer writes the notes.');
assert.deepEqual(['Ada Lockhart', 'Ben Harte'].map((name) => [person(name).company, person(name).title, person(name).url, person(name).match_id, person(name).state]), [['Kestrel Bay', 'Senior Recruiter at Kestrel Bay', 'https://www.linkedin.com/in/ada-lockhart-1a2b', 'conor-12', 'new'], ['Kestrel Bay', 'Warehouse Assistant', 'https://www.linkedin.com/in/ben-harte', 'conor-12', 'new']]);
await page.sees('#pl-send .chip', '2 notes');
await writes(page);
assert.equal(person('Ada Lockhart').state, 'ready');
// There is no more room today, so the new ones wait under "Later", without a button to send.
await press(page, '#pl-send summary', 'Later: ');
await page.sees('#pl-send .fold details', 'Ada Lockhart');
assert.equal(await count(page, '#pl-send ' + by('Sent: Ada Lockhart')), 0);
// Another company, with the link of one profile. The name is only a guess, so a person puts it right.
await page.pick('#pl-find select', 'other');
await page.quiet();
assert.equal(await off(page, by('Search on LinkedIn: Managers')), true, 'no company, no search');
await page.type('#pl-find .pl-find input', 'Larkspur, Ltd.');
await news(page);
assert.equal(await page.run("document.querySelector('#pl-find .pl-find input').value"), 'Larkspur, Ltd.', 'news do not take away what is being written');
await press(page, by('Search on LinkedIn: Managers'));
assert.equal(await opened(page), 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent('"Larkspur" (manager OR head OR lead OR director)'));
await paste(page, '#pl-find textarea', 'https://www.linkedin.com/in/some-body-9f8e7d?trk=x');
await press(page, by('Put the name right: Some Body'));
await page.type('dialog[open] label:nth-of-type(1) input', 'Nobody Special');
await page.type('dialog[open] label:nth-of-type(2) input', 'Office Manager');
await press(page, 'dialog[open] .btn.main', 'Done');
await press(page, '#pl-find .btn', 'Add 1 person', '1 person added. A computer writes the notes.');
assert.deepEqual([person('Nobody Special').company, person('Nobody Special').title, person('Nobody Special').url, person('Nobody Special').match_id], ['Larkspur, Ltd.', 'Office Manager', 'https://www.linkedin.com/in/some-body-9f8e7d', null]);
await writes(page);
await unfold(page, 'Nobody Special');
await page.sees('#pl-send .note', 'The note said something that the facts do not.');
await press(page, by('Write it yourself: Nobody Special'));
await page.type('dialog[open] textarea', 'Hello, I would be glad to connect.');
await press(page, 'dialog[open] .btn.main', 'Save', 'Saved.');
assert.deepEqual([person('Nobody Special').state, person('Nobody Special').note], ['ready', 'Hello, I would be glad to connect.']);

// ---------- 6 The most for a day, and a page that is older than the list ----------
const today = row("SELECT COUNT(*) AS n FROM linkedin_people WHERE sent_on = ?", person('Aisling Marsh').sent_on).n;
page = await app.open('admin', 'c/conor/people', 'phone', '#pl-head h2');
await look(page, 'pl-phone', ['phone'], { ...tab, after: 'phone' });
const first = await page.run("document.querySelector('#pl-send details[open] summary b').textContent");
put("UPDATE linkedin_people SET sent_on = ? WHERE id IN (SELECT id FROM linkedin_people WHERE state IN ('sent', 'accepted', 'answered', 'no') AND sent_on IS NOT ?1 LIMIT ?2)", person('Aisling Marsh').sent_on, 10 - today);
await press(page, by('Sent: ' + first));
await page.sees('#app-toast.stop', '10');
assert.equal(person(first).state, 'ready', 'the server holds the limit, not the page');
await page.sees('#pl-send .note', '10 requests went out today.');
assert.equal(await count(page, '#pl-send [aria-label^="Sent: "]'), 0);
await look(page, 'pl-full', undefined, { ...tab, after: 'phone' });
await page.sideways(async (name) => assert.deepEqual(await page.run(`(${MEASURE})(true, '[role=tabpanel]')`), [], name));
assert.deepEqual((await site.call('/api/staff/app')).customers.find(({ id }) => id === 'conor').people, { has: true, today: 10, limit: 10, ready: 0, accepted: row("SELECT COUNT(*) AS n FROM linkedin_people WHERE state = 'accepted'").n, words: '' });
// Nobody yet, and a customer who stopped our work.
page = await app.open('owner', 'c/eva/people', 'computer', '#pl-find h2');
await look(page, 'pl-nobody', undefined, tab);
page = await app.open('owner', 'c/sean/people', 'computer', '#pl-head h2');
assert.equal(await page.run("[...document.querySelectorAll('[role=tabpanel] .card')].filter((one) => one.checkVisibility()).length"), 1, 'only why nothing goes on');

// ---------- 7 What is read out of a page ----------
const read = (words, html = '') => page.run(`import('/staff-app-people.js').then(({ readPeople }) => readPeople(${JSON.stringify(words)}, ${JSON.stringify(html)}).map(({ name, title, url, guess }) => [name, title, url.replace('https://www.linkedin.com/in/', ''), guess]))`);
assert.deepEqual(await read('', RESULTS), [['Ada Lockhart', 'Senior Recruiter at Kestrel Bay', 'ada-lockhart-1a2b', false], ['Ben Harte', 'Warehouse Assistant', 'ben-harte', false], ['Síofra Example', 'Head of Data & Reporting', 's%C3%ADofra-example', false], ['Conor', '', 'conor-obrien-made-up', false], ['Aisling Marsh', 'Talent Acquisition Partner', 'aisling-marsh-made-up', false]]);
assert.deepEqual(await read('Ada Marsh, Recruiter, linkedin.com/in/ada-marsh\nBen Harte\nTalent Partner\nhttps://www.linkedin.com/in/ben-harte/\nhttps://www.linkedin.com/in/clio-reed-77a'), [['Ada Marsh', 'Recruiter', 'ada-marsh', false], ['Ben Harte', 'Talent Partner', 'ben-harte', false], ['Clio Reed', '', 'clio-reed-77a', true]]);
assert.deepEqual([(await read('', '<ul>' + Array.from({ length: 60 }, (_, n) => `<li><a href="https://www.linkedin.com/in/person-${n}">Person Number</a></li>`).join('') + '</ul>')).length, await read('https://www.example.com/in/nobody and words')], [40, []]);
const spent = await page.run("import('/staff-app-people.js').then(({ readPeople }) => { const html = '<div class=\"a\"><span>word</span></div>'.repeat(60000), at = performance.now(); readPeople('', html); return performance.now() - at; })");
assert.ok(spent < 1500, 'a page of 2 MB is read in ' + Math.round(spent) + ' ms');
assert.deepEqual(app.faults(), []);
await browser.close();
console.log('PASS LinkedIn in the app: a profile from nothing to delivered, a fault, a first look that fails, the people of a day, those found by company, the limit, on a computer, a tablet and a phone');
