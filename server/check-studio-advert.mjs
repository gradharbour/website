import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { as, makeWorld, origin } from '../scripts/data-world.mjs';

// The advert in the opened job of Operations > Jobs found (docs/SCRAPE-STUDIO.md, "The advert"): 1. from HTML to headings, paragraphs and lists, 2. every
// system that gives its adverts, each with an answer made up here, 3. what goes wrong, what is kept and for how long, and who may ask, 4. which website
// belongs to an employer (server/studio-site.mjs). No request leaves this computer. A second between two requests to one site is two milliseconds here;
// check-studio-inside.mjs has the clock that shows that it is kept, and the reading beside it.
const bundle = new URL('../dist/server/index.js', import.meta.url), door = new URL('../dist/server/_studio-advert-' + process.pid + '.mjs', import.meta.url);
let code = await readFile(bundle, 'utf8');
for (const [there, here] of [['SN_GAP = 1000', 'SN_GAP = 2'], ['SA_WAIT = 25000', 'SA_WAIT = 400'], ['export default createWorker(', 'export const inside = { parts: saParts, systems: SB_SYSTEMS, own: shOwn, said: shSaid };\nexport default createWorker(']]) {
  assert.ok(code.includes(there), there);
  code = code.replace(there, here);
}
await writeFile(door, code);
const { inside: P, ScrapeStudio, default: worker } = await import(door.href);
await rm(door);

// ---------- 1. From HTML to parts ----------
const parts = (html, more = {}) => { const said = P.parts(html); assert.equal(said.cut, more.cut || false); return said.parts; };
for (const [what, html, wanted] of [
  ['headings, paragraphs and lists', '<h2>The role</h2><p>You count <b>all</b> boats.</p><ul><li>Every morning</li><li><p>By hand</p></li></ul><p>Write to us.</p>', [['h', 'The role'], ['p', 'You count all boats.'], ['li', 'Every morning'], ['li', 'By hand'], ['p', 'Write to us.']]],
  ['a list inside a list', '<ul><li>Boats<ul><li>Small</li><li>Big</li></ul></li><li>Nets</li></ul>', [['li', 'Boats'], ['li', 'Small'], ['li', 'Big'], ['li', 'Nets']]],
  ['a line in bold type is a heading, a word in bold type is not', '<p><strong>What you do</strong></p><p><strong>You</strong> count boats.</p><div><b>You have</b><br>Good eyes</div>', [['h', 'What you do'], ['p', 'You count boats.'], ['h', 'You have'], ['p', 'Good eyes']]],
  ['the name of a list is its heading, however it is written', '<p>Your duties:</p><ul><li>Count</li></ul><p>We say it plainly:</p><p>Boats.</p>', [['h', 'Your duties:'], ['li', 'Count'], ['p', 'We say it plainly:'], ['p', 'Boats.']]],
  ['one line break is a line break, two are a paragraph', 'Harbour Road 1<br/>Dublin<br><br>Come by.', [['p', 'Harbour Road 1\nDublin'], ['p', 'Come by.']]],
  ['points that somebody typed', '<p>You have<br>• good eyes<br>• a pen</p><p>- a boat</p>', [['p', 'You have'], ['li', 'good eyes'], ['li', 'a pen'], ['li', 'a boat']]],
  ['a sentence that a PDF broke goes on', '<p>You have<br>• good eyes, and you know where to look for a boat that<br>went away<br>• a pen<br><br>we wait for you</p>', [['p', 'You have'], ['li', 'good eyes, and you know where to look for a boat that went away'], ['li', 'a pen'], ['p', 'we wait for you']]],
  ['also when each of its lines is a paragraph', '<p>o You count all of the boats that come into the harbour and</p><p>write them</p><p>down.</p><p>It is a book about boats and nets and everything beside them,</p><p>on paper</p>', [['li', 'You count all of the boats that come into the harbour and write them down.'], ['p', 'It is a book about boats and nets and everything beside them, on paper']]],
  ['short lines, and points without a sign, stay what they are', '<p>We give you</p><p>lunch</p><p>a boat</p><p>everything that you need to count the boats in the harbour</p><p>a coat for the rain that falls here every day of the year</p>', [['p', 'We give you'], ['p', 'lunch'], ['p', 'a boat'], ['p', 'everything that you need to count the boats in the harbour'], ['p', 'a coat for the rain that falls here every day of the year']]],
  ['a table is read line by line', '<table><tr><th>Day</th><td>Monday</td></tr><tr><th>Time</th><td>9 to 5</td></tr></table>', [['p', 'Day Monday'], ['p', 'Time 9 to 5']]],
  ['characters, and spaces nobody sees', '<p>Pay&nbsp;&euro;30,000 &amp; a boat &#8211; you&rsquo;ll like it\u200b</p><p>&nbsp;</p><p> * </p>', [['p', 'Pay €30,000 & a boat – you’ll like it']]],
  ['markup that was escaped once more', '&lt;h3&gt;The role&lt;/h3&gt;&lt;p&gt;Boats &amp;amp; nets&lt;/p&gt;', [['h', 'The role'], ['p', 'Boats & nets']]],
  ['plain text', 'The role\nCount boats.\n\nWrite to us.\n- by post', [['p', 'The role\nCount boats.'], ['p', 'Write to us.'], ['li', 'by post']]],
  ['what is no text stays away', '<style>p{color:red}</style><!-- <p>no</p> --><p onclick="x(\'<b>\')">Boats</p><script>alert("<p>no</p>")</script><svg><text>no</text></svg><img src=x onerror=alert(1)><button>Apply now</button><script>alert(1)', [['p', 'Boats']]],
  ['a sign that begins no tag is a sign', '<p>Boats < 5 m and &lt;b&gt; nets</p>', [['p', 'Boats < 5 m and <b> nets']]],
  ['nothing', '', []], ['no answer', undefined, []], ['only pictures', '<p><img src="a.png"></p>', []],
]) assert.deepEqual(parts(html), wanted, what);
assert.equal(parts('<h2>' + 'Very long '.repeat(40) + '</h2>')[0][0], 'p', 'a whole paragraph as a heading is a paragraph');
// A page that is far too long ends, and says so.
assert.equal(parts('<p>Boat</p>'.repeat(900), { cut: true }).length, 400);
assert.ok(parts(`<p>${'Boats and nets. '.repeat(200)}</p>`.repeat(40), { cut: true }).join('').length < 41000);
const before = performance.now();
parts('<p>' + '<b>a</b> < '.repeat(60000), { cut: true });
parts('<'.repeat(300000));
parts('<p ' + 'a="'.repeat(100000), { cut: true });
for (const [begin, end] of [['', '<br>'], ['<p>', '</p>'], ['<li>', '</li>']]) parts((begin + 'x'.repeat(60) + end) + (begin + 'a' + end).repeat(42000), { cut: true });
assert.ok(performance.now() - before < 4000, 'nothing that somebody writes keeps it busy: ' + Math.round(performance.now() - before) + ' ms');

// ---------- A database, a storage and websites ----------
const { env, sql, add } = await makeWorld(['use']);
let ahead = 0, alarms = 0;
const realNow = Date.now;
Date.now = () => realNow() + ahead;
const kept = new Map(), web = new Map(), asked = [], bodies = [];
const storage = { async get(name) { return structuredClone(kept.get(name)); }, async put(name, value) { kept.set(name, structuredClone(value)); }, async delete(names) { for (const name of [names].flat()) kept.delete(name); }, async list() { return new Map(); },
  async getAlarm() { return null; }, async setAlarm() { alarms += 1; } };
const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
env.STUDIO_FETCH = async (address, init) => {
  const at = address.replace('https://', ''), said = web.get(at);
  asked.push(at);
  assert.ok(init.headers['User-Agent'].startsWith('ScrapeStudio/') && !init.headers.Cookie && !/gradharbour|example\.com/i.test(address + JSON.stringify(init)), 'no request says who we are');
  return typeof said === 'function' ? said() : said === undefined ? reply('', 404) : reply(said);
};
const studio = new ScrapeStudio({ storage }, env);
const door2 = { idFromName: (name) => name, get: () => ({ async fetch(address, init) { bodies.push(JSON.parse(init.body)); return studio.fetch(new Request(address, init)); } }) };
env.STUDIO = door2;
let ip = 0, last = 100;
async function call(path, status = 200, who = 'admin') {
  const response = await worker.fetch(new Request(origin + path, { headers: { origin, ...(who ? as(who) : {}), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env, { waitUntil() {} }), text = await response.text();
  assert.equal(response.status, status, path + ' ' + text.slice(0, 300));
  return JSON.parse(text);
}
const job = (studioId, url = 'https://jobs.example.net/' + (last + 1), more = {}) => {
  const now = new Date().toISOString(), day = now.slice(0, 10);
  add('job_finds', { id: ++last, link: 'jobs.example.net/' + last, studio_id: studioId, title: 'Clerk', company: 'Harbour', place: 'Dublin, Ireland', url, posted_on: day, fresh_on: day, first_on: day, checked_at: now, country: 'IE', speaks: '', speaks_plus: '', title_words: ' clerk ', more_words: ' harbour ',
    status: 'open', system: studioId.split(':')[0], found_on: 'Their list', sent_by: 'Scrape Studio', received_at: now, updated_at: now, listed_at: now, ...more });
  return last;
};
const advert = (id, ...more) => call('/api/staff/jobs-found/advert?job=' + id, ...more);
const times = (at) => asked.filter((one) => one === at).length;

// ---------- 2. Every system ----------
const words = '<h3>What you do</h3><p>Count the boats.</p><ul><li>Every morning</li><li>By hand</li></ul>', said = [['h', 'What you do'], ['p', 'Count the boats.'], ['li', 'Every morning'], ['li', 'By hand']];
const escaped = (html) => html.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), cdata = (html) => `<![CDATA[${html}]]>`, eyes = [['h', 'Requirements'], ['p', 'Good eyes.']];
const boards = [
  ['greenhouse:harbour', '11', 'boards-api.greenhouse.io/v1/boards/harbour/jobs/11', { id: 11, title: 'Clerk', content: escaped(words) }, said],
  ['greenhouse_eu:pier', '12', 'boards-api.greenhouse.io/v1/boards/pier/jobs/12', { id: 12, title: 'Clerk', content: escaped(words) }, said],
  ['lever:harbour', 'l1', 'api.lever.co/v0/postings/harbour/l1', { id: 'l1', text: 'Clerk', description: '<div>Count the boats.</div>', lists: [{ text: 'You & we have', content: '<li>Good eyes</li>' }], additional: '<div>Write to us.</div>' }, [['p', 'Count the boats.'], ['h', 'You & we have'], ['li', 'Good eyes'], ['p', 'Write to us.']]],
  ['lever_eu:harbour', 'l2', 'api.eu.lever.co/v0/postings/harbour/l2', { id: 'l2', text: 'Clerk', description: words }, said],
  ['ashby:Harbour Labs', 'a1', 'api.ashbyhq.com/posting-api/job-board/Harbour%20Labs?includeCompensation=true', { jobs: [{ id: 'a0', title: 'Cook', descriptionHtml: '<p>Cook.</p>' }, { id: 'a1', title: 'Clerk', descriptionHtml: words }] }, said],
  ['workable:harbour', 'W1', 'apply.workable.com/api/v1/widget/accounts/harbour?details=true', { name: 'Harbour', jobs: [{ shortcode: 'W1', title: 'Clerk', description: words }] }, said],
  ['recruitee:harbour', '5', 'harbour.recruitee.com/api/feeds/offers.xml', `<offers><offer><id>5</id><title>Clerk</title><description>${cdata(words)}</description><requirements>${cdata('<p>Good eyes.</p>')}</requirements></offer></offers>`, [...said, ...eyes]],
  ['personio:harbour', '7', 'harbour.jobs.personio.de/xml?language=en', `<workzag-jobs><position><id>7</id><name>Clerk</name><jobDescriptions><jobDescription><name>Requirements</name><value>${cdata('<p>Good eyes.</p>')}</value></jobDescription></jobDescriptions></position></workzag-jobs>`, eyes],
  ['teamtailor:harbour', '77', 'harbour.teamtailor.com/jobs.rss', `<rss><channel><item><title>Clerk</title><link>https://harbour.teamtailor.com/jobs/77-clerk</link><description>${escaped(words)}</description></item></channel></rss>`, said],
  ['bamboohr:harbour', '9', 'harbour.bamboohr.com/careers/9/detail', { result: { jobOpening: { description: words } } }, said],
  ['hirehive:harbour', 'h1', 'harbour.hirehive.com/api/v2/jobs?page=1&page_size=100', { items: [{ id: 'job_h1', title: 'Clerk', description: { html: words, text: 'Count.' } }], meta: {} }, said],
  ['hibob:harbour', 'b1', 'harbour.careers.hibob.com/api/job-ad', { jobAdDetails: [{ id: 'b1', title: 'Clerk', description: words, requirements: '<p>Good eyes.</p>' }] }, [...said, ...eyes]],
  ['workday:harbour/wd1/Careers', 'R1', 'harbour.wd1.myworkdayjobs.com/wday/cxs/harbour/Careers/job/Dublin/Clerk_R1', { jobPostingInfo: { title: 'Clerk', jobDescription: words } }, said, 'https://harbour.wd1.myworkdayjobs.com/Careers/job/Dublin/Clerk_R1'],
];
const gives = ({ one, fill, texts }) => Boolean(one || fill || texts), systemOf = (board) => board.split(':')[0];
assert.deepEqual([...new Set(boards.map(([board]) => systemOf(board)))].sort(), Object.keys(P.systems).filter((name) => gives(P.systems[name])).sort(), 'each system that gives its adverts is tried here');
const made = boards.map(([board, id, at, answer, wanted, url]) => { web.set(at, answer); return { board, at, wanted, id: job(board + ':' + id, url) }; });
const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
await call('/api/staff/jobs-found');
const untouched = changes();
for (const { board, at, wanted, id } of made) {
  assert.deepEqual(await advert(id), { parts: wanted, cut: false }, board);
  assert.equal(times(at), 1, board);
}
assert.equal(asked.length, new Set(asked).size, 'each site is asked for its robots.txt and for one thing');
// Rippling, Breezy, Amazon and TikTok give their lists without the adverts, or an advert only on a page of its own: said at once, without a request.
const own = Object.keys(P.systems).filter((name) => !gives(P.systems[name]));
assert.deepEqual(own.sort(), ['amazon', 'breezy', 'rippling', 'tiktok']);
let count = asked.length;
for (const name of own) assert.deepEqual(await advert(job(name + ':harbour:1')), { why: 'This employer’s adverts can only be read on its own page. Press Open advert to read it there.' }, name);
assert.equal(asked.length, count);

// ---------- 3. What is kept, and for how long ----------
for (const { wanted, id } of made) assert.deepEqual((await advert(id)).parts, wanted);
assert.equal(asked.length, count, 'a second look within ten minutes asks nobody');
const cook = job('ashby:Harbour Labs:a0'), ashby = made.find(({ board }) => board.startsWith('ashby'));
ahead += 600001;
assert.deepEqual([(await advert(ashby.id)).parts, (await advert(cook)).parts], [said, [['p', 'Cook.']]]);
assert.equal(times(ashby.at), 2, 'after ten minutes it is asked for again, and the next job of the same list comes with it');
await Promise.all([advert(made[0].id), advert(made[0].id, 200, 'owner')]);
assert.equal(times(made[0].at), 2, 'two people at the same moment are one request');
// A very long list is not held in memory.
web.set('apply.workable.com/api/v1/widget/accounts/huge?details=true', { name: 'Huge', filler: 'x'.repeat(4.2 * 1048576), jobs: ['H1', 'H2'].map((shortcode) => ({ shortcode, title: 'Clerk', description: '<p>' + shortcode + '</p>' })) });
for (const id of ['H1', 'H2']) assert.deepEqual((await advert(job('workable:huge:' + id))).parts, [['p', id]]);
assert.equal(times('apply.workable.com/api/v1/widget/accounts/huge?details=true'), 2);
assert.equal(studio.list, null);
// The last twenty, not more.
const many = Array.from({ length: 23 }, (_, n) => { web.set('boards-api.greenhouse.io/v1/boards/many/jobs/' + n, { id: n, title: 'Clerk', content: 'Boat ' + n }); return job('greenhouse:many:' + n); });
for (const id of many) await advert(id);
assert.equal(studio.adverts.size, 20);
await advert(many[22]); await advert(many[0]);
assert.deepEqual([times('boards-api.greenhouse.io/v1/boards/many/jobs/22'), times('boards-api.greenhouse.io/v1/boards/many/jobs/0')], [1, 2], 'the oldest made room');

// What goes wrong is said in words, and only what may be over in a minute is asked for again.
const there = ' Press Open advert to read it there.', feed = 'api.ashbyhq.com/posting-api/job-board/gone?includeCompensation=true';
web.set('closed.bamboohr.com/robots.txt', 'User-agent: *\nDisallow: /careers/');
for (const [what, studioId, at, answer, why, again] of [
  ['robots.txt', 'bamboohr:closed:1', 'closed.bamboohr.com/careers/1/detail', {}, 'The employer’s site asks programs to stay away.' + there, 0],
  ['a refusal', 'greenhouse:no:1', 'boards-api.greenhouse.io/v1/boards/no/jobs/1', () => reply('', 403), 'The employer’s site does not let programs read it.' + there, 1],
  ['a page that is gone', 'lever:harbour:l9', 'api.lever.co/v0/postings/harbour/l9', () => reply('', 404), 'The advert is not on the employer’s site any more. The next reading closes the job.', 1],
  ['a list without this job', 'ashby:gone:a9', feed, { jobs: [{ id: 'a1', descriptionHtml: words }] }, 'The advert is not on the employer’s site any more. The next reading closes the job.', 1],
  ['no words', 'bamboohr:harbour:10', 'harbour.bamboohr.com/careers/10/detail', { result: { jobOpening: { description: '<p>&nbsp;</p>' } } }, 'The employer’s site gave no text.' + there, 1],
  ['too fast', 'lever:harbour:l3', 'api.lever.co/v0/postings/harbour/l3', () => reply('', 429), 'The employer’s site asks us to slow down.' + there, 2],
  ['an error of theirs', 'lever:harbour:l4', 'api.lever.co/v0/postings/harbour/l4', () => reply('', 500), 'The employer’s site does not answer.' + there, 2],
  ['no line to them', 'lever:harbour:l5', 'api.lever.co/v0/postings/harbour/l5', () => { throw new Error('connection reset'); }, 'The employer’s site does not answer.' + there, 2],
  ['something else', 'lever:harbour:l6', 'api.lever.co/v0/postings/harbour/l6', 'Hello', 'The advert could not be read.' + there, 2],
]) {
  web.set(at, answer);
  const id = job(studioId);
  assert.deepEqual([await advert(id), await advert(id)], [{ why }, { why }], what);
  assert.equal(times(at), again, what);
}
// Workday finds an advert by its address. One that is somewhere else is not asked for.
assert.match((await advert(job('workday:harbour/wd1/Careers:R2', 'https://elsewhere.example.net/R2'))).why, /not on the employer’s site any more/);
// Nobody waits for ever. What comes too late is there for the next look, without another request.
let send;
web.set('api.lever.co/v0/postings/harbour/slow', () => new Promise((resolve) => { send = () => resolve(reply({ id: 'slow', text: 'Clerk', description: words })); }));
const slow = job('lever:harbour:slow');
assert.deepEqual(await advert(slow), { why: 'The employer’s site does not answer.' + there });
send();
assert.deepEqual((await advert(slow)).parts, said);
assert.equal(times('api.lever.co/v0/postings/harbour/slow'), 1);

// Who may ask, and for what.
count = asked.length;
for (const who of ['ada', 'desk']) await advert(made[0].id, 403, who); // a customer, and a teammate whose role has no jobs
await advert(made[0].id, 401, null);
for (const wrong of ['', 'x', '1.5', '-1', '1%20OR%201', '1234567890123456']) await advert(wrong, 422);
await advert(999999, 404);
await advert(job('lever:harbour:l7', undefined, { shelf: 'deleted', shelf_at: new Date().toISOString(), shelf_by: 'owner@example.com' }), 404);
assert.deepEqual(await advert(job('lever:harbour:l8', undefined, { status: 'closed', closed_at: new Date().toISOString() })), { why: 'The advert is closed.' });
for (const id of ['lever', 'lever:harbour', 'nothing:harbour:1', 'constructor:harbour:1', '__proto__:x:1']) assert.match((await advert(job(id))).why, /only be read on its own page/, id);
const { warn } = console, warned = [];
console.warn = (...text) => { warned.push(text.join(' ')); };
env.STUDIO = { idFromName: (name) => name, get: () => ({ async fetch() { throw new Error('made up'); } }) };
assert.deepEqual(await advert(made[0].id), { why: 'The advert could not be read.' + there });
console.warn = warn;
assert.deepEqual(warned, ['Scrape Studio did not read an advert: made up']);
delete env.STUDIO;
assert.match((await advert(made[0].id)).why, /only be read on its own page/, 'a site without the studio stays calm');
env.STUDIO = door2;
assert.equal(asked.length, count);

// Nothing of it is written down, and the object learns only which advert.
assert.equal(changes(), untouched + (last - 100 - boards.length), 'the database has the jobs of this check and nothing more');
assert.deepEqual([...kept.keys()].filter((name) => !name.startsWith('robots:')), []);
assert.equal(alarms, 0, 'reading an advert wakes no reading');
for (const body of bodies) assert.deepEqual(Object.keys(body), ['board', 'id', 'urls']);
assert.deepEqual(bodies.at(-1).urls.length, 1);

// ---------- 4. Which website belongs to an employer ----------
const home = (name, board, html, url = 'https://jobs.lever.co/x/1') => P.own({ name, board }, [{ url, html: () => html }]);
for (const [name, board, html, site] of [
  ['Harbour Foods Ltd', 'greenhouse:hf1', '<a href="https://www.harbourfoods.ie/team">our team</a> <a href="https://www.facebook.com/harbourfoods">x</a>', 'harbourfoods.ie'],
  ['Harbour Foods', 'greenhouse:hf1', 'Questions? jobs@harbourfoods.ie', 'harbourfoods.ie'],
  ['A&L Harbour LLP', 'workable:al-1', 'See www.alharbour.com.', 'alharbour.com'],
  ['The Harbour Group Ireland', 'lever:thg', 'https://harbour.com', 'harbour.com'],
  ['Harbour', 'lever:harbour', 'https://getharbour.com', 'getharbour.com'],
  ['Harbour', 'lever:harbour', 'https://www.pier.ie is our client. We post on https://www.linkedin.com/company/harbour', ''],
  ['Harbour Foods', 'lever:hf1', 'https://harbour.com', ''],
  ['Harbour', 'lever:harbour', 'harbour.jobs@gmail.com', ''],
  ['Harbour', 'lever:harbour', '', ''],
]) assert.equal(home(name, board, html), site, name + ': ' + html);
assert.equal(home('Harbour Foods', 'recruitee:jobs.harbourfoods.ie', ''), 'harbourfoods.ie', 'its board stands on its own website');
assert.equal(home('Harbour Foods', 'teamtailor:harbourfoods.na.teamtailor.com', 'www.harbourfoods.ie'), 'harbourfoods.ie', 'an address of the job system says nothing, so its adverts are read');
assert.equal(home('Harbour Foods', 'greenhouse:hf1', '', 'https://www.harbourfoods.ie/careers?gh_jid=1'), 'harbourfoods.ie', 'the address of its adverts');
assert.equal(P.own({ name: 'Harbour', board: 'lever:harbour' }, ['https://harbour.ie', 'https://harbour.com', 'https://harbour.com'].map((html) => ({ url: 'https://jobs.lever.co/x/1', html: () => html }))), 'harbour.com', 'the one that is named most');
for (const [html, first] of [['{"publicWebsite":"https://harbour.ie"}', 'https://harbour.ie'], ['<a class="logo" href="https://harbour.ie/">x</a>', 'https://harbour.ie/'], ['<a href="https://harbour.ie">Harbour Home Page</a>', 'https://harbour.ie'], ['<a href="https://www.harbour.ie/"><span>harbour.ie</span></a>', 'https://www.harbour.ie/']])
  assert.deepEqual(P.said({ url: 'https://jobs.example.net/x', html }), ['https://jobs.example.net/x', first], html);

console.log(`studio advert: ${boards.length} boards of ${new Set(boards.map(([board]) => systemOf(board))).size} systems, headings and lists, trouble in words, ten minutes, nothing stored, only for the team, and whose website it is.`);
