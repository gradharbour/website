import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// The code-owned customer facts (server/facts.mjs), the one service list (server/services.mjs) and the shared copy
// rules (server/copy-rules.mjs). Design: docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md, 5.2.3 and 5.2.5.
const read = (name) => readFile(new URL('./' + name, import.meta.url), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));

// 1. One catalogue: unique ids, aliases that clash with nothing, and SERVICE_ACCESS built from it.
const access = runInNewContext(await read('services.mjs') + '\n;({ SERVICE_CATALOGUE, SERVICE_ACCESS, serviceIdFor, serviceNameFor, serviceOnSale });', {});
const ids = plain(access.SERVICE_CATALOGUE.map((service) => service.id));
assert.deepEqual(ids, ['application-support', 'linkedin', 'linkedin-posts', 'hr-outreach', 'job-search', 'interview-prep', 'cv-rewrite', 'career-launch']);
assert.deepEqual(plain([...access.SERVICE_ACCESS]), plain(access.SERVICE_CATALOGUE.map((service) => [service.id, service.name])));
const keys = plain(access.SERVICE_CATALOGUE.flatMap((service) => [service.id, ...service.aliases]));
assert.equal(new Set(keys).size, keys.length, 'an id or alias names one service only');
for (const service of access.SERVICE_CATALOGUE) assert.equal(typeof service.onSale, 'boolean', service.id);
for (const [key, id] of [['cv', 'cv-rewrite'], ['career-launch-package', 'career-launch'], ['interview', 'interview-prep'], ['linkedin', 'linkedin']]) {
  assert.equal(access.serviceIdFor(key), id);
}
assert.equal(access.serviceIdFor('pricing'), null);
assert.deepEqual(ids.filter((id) => access.serviceOnSale(id)), ['application-support', 'linkedin', 'linkedin-posts', 'hr-outreach'], 'four services are on offer');
assert.equal(access.serviceOnSale('nonsense'), false);
// The website and Operations offer the same services, always (Akshay, 27 Dec 2026). A service that is added, renamed or taken off
// sale changes in every one of these places in the same pull request.
const offered = plain(access.SERVICE_CATALOGUE.filter((service) => service.onSale).map(({ id, name }) => [id, name]));
assert.deepEqual(offered.map(([id]) => id), ids.slice(0, offered.length), 'what is on offer stands first');
const page = (name) => read('../dist/' + name);
const pairs = (text, pattern) => [...text.matchAll(pattern)].map((match) => [match[1], match[2]]);
assert.deepEqual(pairs(await page('index.html'), /href="\/services#([a-z-]+)">(?:(?!<\/a>)[\s\S])*?<h3>([^<]+)<\/h3>/g), offered, 'the cards on the home page');
assert.deepEqual(pairs(await page('services.html'), /<article class="v3-card v5-service[^"]*" id="([a-z-]+)">[\s\S]*?<h3>([^<]+)<\/h3>/g), offered, 'the services page');
for (const name of ['contact.html', 'book.html']) {
  const options = pairs(await page(name), /<option value="([a-z-]+)">([^<]+)<\/option>/g).filter(([id]) => access.serviceIdFor(id));
  assert.deepEqual(options.sort(), [...offered].sort(), 'the choices in ' + name);
}
// Each one says what the team does; one that is off sale says what has its place, and that is on sale. Nobody writes a second list of services.
for (const { id, onSale, covers, work, becomes } of access.SERVICE_CATALOGUE) {
  assert.ok(covers.length > 10, id + ' says in Operations what the team does');
  assert.ok(work.every((piece) => ['cv', 'linkedin', 'cover-letter', 'interview'].includes(piece)), id);
  assert.ok(becomes.every((other) => access.serviceOnSale(other)) && !(onSale && becomes.length), id + ' becomes something on sale');
}
for (const folder of ['./', '../dist/']) {
  // customer-services.mjs names the pieces of work, customer-job.js the notes for an interview.
  for (const name of (await readdir(new URL(folder, import.meta.url))).filter((name) => /\.m?js$/.test(name) && !/^check-|^services\.mjs$|^knowledge-seed|^funnel-config/.test(name))) {
    for (const { name: words, onSale } of access.SERVICE_CATALOGUE) if (!onSale) assert.ok(!(await read(folder + name)).includes("'" + words + "'") || ['customer-services.mjs', 'customer-job.js'].includes(name), name + ' writes "' + words + '" itself: use server/services.mjs');
  }
}

// 2. The facts and their hash. /api/version carries the hash, so a release that changes a fact is easy to see.
const env = { GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const version = await (await worker.fetch(new Request('https://gradharbour.example/api/version'), env)).json();
assert.match(version.facts, /^[0-9a-f]{16}$/);
const funnel = runInNewContext(await read('funnel.mjs') + '\n;({ INTRO_CALL_DEFAULTS });', { ...access });
const support = { hours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '10:00', end: '18:00' })), replyTime: 'within two working days' };
const facts = runInNewContext(await read('facts.mjs') + '\n;({ RETENTION_DAYS, AREA, COMPANY_EMAIL_DEFAULT, factsManifest, factsHash });',
  { ...access, ...funnel, CRM_DEFAULTS: { support }, crypto, TextEncoder });
assert.equal(facts.RETENTION_DAYS, 90);
assert.equal(facts.AREA, 'Any country');
assert.equal(facts.COMPANY_EMAIL_DEFAULT, 'gradharbour@gmail.com');
const manifest = plain(facts.factsManifest());
assert.deepEqual(Object.keys(manifest), ['area', 'retentionDays', 'services', 'booking', 'support']);
assert.deepEqual(manifest.booking, { minutes: 30, days: [1, 2, 3, 4, 5], start: '10:00', end: '18:00' });
assert.deepEqual(manifest.support, support);
assert.equal(manifest.services.length, 8);
assert.equal(version.facts, createHash('sha256').update(JSON.stringify(manifest)).digest('hex').slice(0, 16), 'the live hash is the hash of these facts');
assert.equal(await facts.factsHash(), version.facts);
// The default email is written once in the worker's own code (the pilot inbox is an identity check, not a fact).
for (const name of ['crm', 'public', 'application-jobs', 'job-mailbox', 'security']) {
  assert.doesNotMatch(await read(name + '.mjs'), /gradharbour@gmail\.com/, name + '.mjs uses COMPANY_EMAIL_DEFAULT');
}
assert.doesNotMatch(await read('public.mjs'), /-90 days/, 'public.mjs uses RETENTION_DAYS');

// 3. Copy rules per surface.
const rules = runInNewContext(await read('copy-rules.mjs') + '\n;({ COPY_PAGES, copyProblems, copyOwned, copyOwnedFound });', {});
const problems = (text, surface) => plain(rules.copyProblems(text, surface));
assert(rules.COPY_PAGES.includes('index.html') && rules.COPY_PAGES.length === 8);
assert.deepEqual(problems('We apply for you, with your OK every time!', 'page'), []);
for (const text of ['Automated applications', 'Our bot applies', 'bots', 'automatically']) assert.equal(problems(text, 'page').length, 1, text);
assert.deepEqual(problems('A robotics degree and a bottle', 'page'), []);
for (const text of ['The automated application service is being prepared for Ireland.', 'Automated applications are being piloted in Ireland.']) {
  assert.deepEqual(problems('Before. ' + text + ' After.', 'page'), [], 'the two agreed sentences stay allowed on pages');
  assert.equal(problems(text, 'whatsapp').length, 1, 'but not on WhatsApp');
}
for (const text of ['Hello!', 'From €9', '£9', '$9', 'We guarantee it', 'we will find you a job', 'a visa check']) assert.equal(problems(text, 'email').length, 1, text);
assert.deepEqual(problems('Automated reminder', 'email'), []);
assert.deepEqual(problems('Thanks for writing!', 'whatsapp'), [], 'an exclamation mark is fine on WhatsApp');
for (const text of ['€', 'Guaranteed', 'visa check', 'we will find you work']) assert.equal(problems(text, 'whatsapp').length, 1, text);
assert.throws(() => rules.copyProblems('x', 'poster'), /surface/);

// 4. Typed live values are found in their usual spellings, and each names the placeholder to use.
const owned = rules.copyOwned({ callMinutes: 30, booking: [{ days: [1, 2, 3, 4, 5], start: '10:00', end: '18:00' }],
  support: [{ days: [1, 2, 3, 4], start: '09:00', end: '17:30' }, { days: [5], start: '09:00', end: '13:00' }],
  whatsapp: '+353894072044', email: 'hello@gradharbour.example', retentionDays: 90, replyTime: 'within two working days' });
const found = (text) => [...new Set(rules.copyOwnedFound(text, owned).flatMap((hit) => [...hit.names]))];
for (const [name, texts] of Object.entries({
  call_minutes: ['a 30-minute call', '30 minutes', '30 min', '30 mins'],
  booking_hours: ['at 10:00', 'until 6pm', '18.00', 'Monday to Friday', 'Mon to Fri', 'Mon-Fri', 'monday – friday'],
  support_hours: ['from 9am', 'until 17:30', '5.30 pm', 'Monday to Thursday', 'closes at 1 pm'],
  whatsapp_number: ['+353 89 407 2044', '089 407 2044', '(089) 407-2044', '00353894072044', 'https://wa.me/353894072044', '+353 (0)89 407 2044'],
  company_email: ['Hello@GradHarbour.example'],
  retention_days: ['90 days', '90-day', 'after 90  days'],
  reply_time: ['We reply within two\nworking days'],
})) for (const text of texts) assert(found(text).includes(name), name + ': ' + text);
for (const text of ['130 minutes', '30 people', '190 days', '9 days', 'two rounds of revisions', '1894072044', '894072044999', 'Monday', '110:00', 'xhello@gradharbour.example.org']) {
  assert.deepEqual(found(text), [], text);
}
assert.deepEqual([...rules.copyOwnedFound('Call us 10:00', owned)].map((hit) => hit.text), ['10:00']);
// Nothing set: nothing to look for.
assert.equal(rules.copyOwned({}).length, 0);
// 5. The documents people and agents read first say what is true (QA 23 Dec 2026, I10 and I11): job seekers in every country, the team
// decides the roles, and every cron of wrangler.jsonc. An agent that reads "Ireland only" writes it on the site again.
const document = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
for (const path of ['AGENTS.md', 'README.md', 'docs/ARCHITECTURE.md', 'docs/RELEASE.md', 'applyjet/gradharbour/rules/PLAYBOOK.md']) {
  assert.doesNotMatch(await document(path), /Ireland only|service (?:in|for [^.]*in) Ireland|candidates? (?:approve or decline|expressly approves)|after candidate approval|review shortlisted roles/i, path);
}
const crons = JSON.parse(/"crons": (\[.*?\])/.exec(await document('wrangler.jsonc'))[1]);
assert.equal(crons.length, 4);
for (const path of ['docs/ARCHITECTURE.md', 'docs/RELEASE.md']) {
  const words = await document(path);
  for (const cron of crons) assert(words.includes('`' + cron + '`'), path + ' names the cron ' + cron);
  assert.match(words, /four crons/, path);
}
console.log('Passed: one service catalogue, code facts and their hash, shared copy rules and typed live values.');
