import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { day, inside, iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';

// LinkedIn for a customer (server/linkedin.mjs, docs/LINKEDIN.md): the page of a profile is pasted, a computer writes, a person puts the texts in, and people to write to with the most for
// a day and a week. Who may do it, what is refused, and that nothing of it stays when it should go. What the computer does with a piece is in applyjet/tests/test_gradharbour_linkedin.py.
// Made-up people only, and nothing here asks LinkedIn anything.
const bundle = new URL('../dist/server/index.js', import.meta.url), door = new URL('../dist/server/_linkedin-' + process.pid + '.mjs', import.meta.url);
await writeFile(door, (await readFile(bundle, 'utf8')).replace('export default createWorker(', 'export const board = linkedinBoard, nightly = linkedinNightly;\nexport default createWorker('));
const { board, nightly } = await import(door.href);
await rm(door);

const world = await makeWorld(['use']), { env, add, put, row, rows, count } = world;
// Every change asks for few database calls: the Free plan allows 50 for a request.
let most = 0;
const call = async (path, options, status) => { const answer = await world.call(path, options, status); most = Math.max(most, count.calls); return answer; };
const li = (path, data, method, status = 200, who = 'owner') => call('/api/staff/linkedin/' + path, { data, method, who }, status);
const said = async (path, data, method, status, who) => (await li(path, data, method, status, who)).error;
const COMPUTERS = { desk: 'gha_' + 'd'.repeat(43), lap: 'gha_' + 'l'.repeat(43) };
for (const [name, key] of Object.entries(COMPUTERS)) add('agent_keys', { name, label: 'Computer ' + name, scope: 'all', key_hash: createHash('sha256').update(key).digest('hex'), holder: 'owner@example.com', works: 'auto', created_by: 'owner@example.com', created_at: iso(-10), last_seen_at: iso(-1), app_version: 'made-up' });
async function agent(name, path, data, status = 200) {
  count.calls = 0;
  const response = await worker.fetch(new Request(origin + '/api/agent/' + path, { method: data ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + COMPUTERS[name], 'CF-Connecting-IP': '198.51.100.7', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, `${path} (${name}): ${text.slice(0, 400)}`);
  most = Math.max(most, count.calls);
  return JSON.parse(text);
}
const beat = async (name, data = {}) => (await agent(name, 'beat', { schema: 'gradharbour.applyjet.beat.v1', ...data })).linkedin;
const next = async (name = 'desk') => (await agent(name, 'linkedin/next')).work;
const done = (data, status, name = 'desk') => agent(name, 'linkedin/done', data, status);
const log = (words) => row('SELECT COUNT(*) AS n FROM staff_activity WHERE action = ?', 'LinkedIn work: ' + words).n;
const saved = (id) => row('SELECT * FROM linkedin_work WHERE candidate_id = ?', id);
const irish = (days) => new Date(iso(days)).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' }); // requests are counted by the day in Ireland
const later = (id, minutes) => put('UPDATE linkedin_work SET taken_until = ? WHERE candidate_id = ?', new Date(Date.now() + minutes * 60000).toISOString(), id);

// ---------- The customers ----------
const FACTS = '# Candidate facts: Orla Quinn\n\n## Experience\n\n### Support Agent | Tidewater, Dublin | Jan 2024 - Present\n- Answered 60 calls a day.\n';
function customer(id, name, { service = 'linkedin', facts = FACTS, mode = 'active', profile = {}, ...more } = {}) {
  add('candidates', { id, email: id + '@example.com', created_at: iso(-60) });
  add('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'MSc', target_roles: 'Support Agent', skills: '', employment_preferences: '', updated_at: iso(-50) });
  add('application_permissions', { candidate_id: id, mode, revision: 1, cv_id: '', profile_json: JSON.stringify({ name, roles: 'Support Agent, Customer Success Associate', linkedin: `https://www.linkedin.com/in/${id}-example`, currentEmployer: 'Tidewater', exclusions: 'Greyfell Ltd', ...profile }), updated_at: iso(-40) });
  if (service) add('customer_services', { id: 'sv-' + id, candidate_id: id, service, purchased_on: day(-40), expires_on: '2199-01-01', granted_by: 'owner@example.com', granted_at: iso(-40), updated_by: 'owner@example.com', updated_at: iso(-40) });
  if (facts) add('customer_facts', { candidate_id: id, confirmed_text: facts, confirmed_by: 'owner@example.com', confirmed_at: iso(-20), version: 1, updated_at: iso(-20) });
  if (more.computer) add('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 5, started_at: iso(-39), updated_by: 'owner@example.com', updated_at: iso(-39), computer: more.computer });
}
const role = (id, who, company, { state = null, applied = null, title = 'Support Agent' } = {}) => {
  add('matches', { id, candidate_id: who, company, role: title, location: 'Dublin', url: 'https://jobs.example.net/' + id, notes: '', decision: 'approved', created_at: iso(-20) });
  if (state) put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state, state_at = excluded.state_at", id, who, state, iso(-2));
  if (applied !== null) add('applications', { id: 'a-' + id, match_id: id, status: 'submitted', notes: '', evidence_url: '', created_at: iso(-applied), updated_at: iso(-applied), submitted_on: day(-applied) });
};
customer('orla', 'Orla Quinn');
customer('finn', 'Finn Daly', { service: null });
customer('nofacts', 'Nora Blank', { facts: null });
customer('away', 'Tom Gone', { mode: 'withdrawn' });
customer('kept', 'Kim Stay', { computer: 'lap' });
role('o-1', 'orla', 'Harbour Works', { applied: 3 });
role('o-2', 'orla', 'Harbour Works Ltd', { applied: 9, title: 'Clerk' }); // the same company, an older role
role('o-3', 'orla', 'Larkfield', { state: 'ready-to-apply', title: 'Customer Success Associate' });
role('o-4', 'orla', 'Greyfell', { applied: 2 }); // on their list of companies that nobody writes to
role('o-5', 'orla', 'Longago', { applied: 90 });
role('o-6', 'orla', 'Undecided', { state: 'ready-to-decide' });
role('f-1', 'finn', 'Harbour Works', { applied: 1 });

// ---------- Who may ----------
await li('orla', undefined, 'GET', 403, 'desk');
await li('orla', undefined, 'GET', 403, 'orla');
await li('orla', undefined, 'GET', 401, null);
await li('nobody', undefined, 'GET', 404);
await li('nobody', { pasted: 'x' }, 'PUT', 404);
await li('orla', undefined, 'GET', 200, 'admin');
await li('orla/strange', undefined, 'GET', 404);
await li('people/none', { state: 'sent' }, 'PATCH', 404);
await li('people/none', undefined, 'DELETE', 404);
assert.equal((await worker.fetch(new Request(origin + '/api/agent/linkedin/next', { headers: { authorization: 'Bearer wrong', 'CF-Connecting-IP': '198.51.100.8' } }), env)).status, 401);

// ---------- A customer at the beginning ----------
let view = await li('orla');
assert.deepEqual([view.step, view.status, view.before, view.after, view.pasted, view.seen, view.texts, view.problems, view.writing, view.notes, view.why, view.people, view.paid, view.facts, view.pass], ['paste', 'not_started', null, null, null, null, [], [], null, null, null, [], true, true, 80]);
assert.deepEqual([view.name, view.url, view.limits], ['Orla Quinn', 'https://www.linkedin.com/in/orla-example', { date: irish(0), day: 10, week: 60, sentToday: 0, sentWeek: 0 }]);
assert.equal(view.parts.reduce((sum, part) => sum + part.max, 0), 100);
// The newest role of each company of the last 60 days. Not where the customer wants nobody to be written to, not what is not decided, and not what is long ago.
assert.deepEqual(view.companies, [{ matchId: 'o-3', company: 'Larkfield', role: 'Customer Success Associate', state: 'approved' }, { matchId: 'o-1', company: 'Harbour Works', role: 'Support Agent', state: 'sent' }]);
assert.deepEqual([(await li('finn')).step, (await li('finn')).paid, (await li('nofacts')).facts], ['none', false, false]);
assert.match((await li('away')).why, /stopped our work/);
assert.deepEqual([(await li('away')).stopped, (await li('orla')).stopped], [true, false]);
assert.equal(await beat('desk'), undefined, 'nothing waits');
assert.equal(await next(), null);

// ---------- The page of the profile ----------
const PAGE = ['Orla QuinnOrla Quinn', 'Support Agent at TidewaterSupport Agent at Tidewater', '', '', 'About', 'About', 'I answer calls.\u200b  And \t mail.', '\u0007Experience', 'Experience', 'Support Agent', 'Tidewater · Full-time', 'Walla Walla', 'Jan 2024 - Present', 'Skills', 'Excel'].join('\r\n');
assert.match(await said('orla', { pasted: 'Too short' }, 'PUT', 422), /too short/);
assert.match(await said('orla', { pasted: 'word '.repeat(9000) }, 'PUT', 422), /too long \(44,999 characters, 30,000 at most\)/);
assert.match(await said('orla', { pasted: 7 }, 'PUT', 422), /as text/);
assert.match(await said('orla', {}, 'PUT', 422), /pasted, seen or url/);
assert.match(await said('away', { pasted: PAGE }, 'PUT', 409), /stopped our work/);
view = await li('orla', { pasted: PAGE }, 'PUT');
assert.equal(view.pasted.text, 'Orla Quinn\nSupport Agent at Tidewater\n\nAbout\nI answer calls. And mail.\nExperience\nSupport Agent\nTidewater · Full-time\nWalla Walla\nJan 2024 - Present\nSkills\nExcel');
assert.deepEqual([view.pasted.by, view.step, log('page saved')], ['owner@example.com', 'paste', 1], 'the ticks are missing still');
assert.match(await said('orla/write', { what: 'profile' }, 'POST', 409), /what you see/);

// ---------- What is seen there, and its points ----------
for (const [wrong, words] of [[{ photo: 'yes' }, /photo is true or false/], [{ featured: -1 }, /from 0 to 50/], [{ top_skills_endorsed: 4 }, /from 0 to 3/], [{ last_activity: 'today' }, /week, month or none/], [{ toString: true }, /nothing called toString/], [{ constructor: 1 }, /nothing called constructor/]]) assert.match(await said('orla', { seen: wrong }, 'PUT', 422), words);
await li('orla', { seen: [] }, 'PUT', 422);
view = await li('orla', { seen: { photo: true } }, 'PUT');
assert.deepEqual([view.step, view.seen.photo, view.seen.featured, view.seen.last_activity], ['write', true, 0, 'none']);
view = await li('orla', { seen: { featured: 2 } }, 'PUT');
assert.deepEqual([view.seen.photo, view.seen.featured, log('profile looked at')], [true, 2, 1], 'one thing leaves the others, and only the first look is news');
// Two ticks at the same moment both count.
await Promise.all([li('orla', { seen: { contact_link: true } }, 'PUT'), li('orla', { seen: { custom_url: true } }, 'PUT')]);
view = await li('orla');
assert.deepEqual([view.seen.contact_link, view.seen.custom_url], [true, true]);
const examples = JSON.parse(await readFile(new URL('../applyjet/tests/linkedin_seen.json', import.meta.url), 'utf8'));
for (const { seen, points } of examples) {
  const parts = Object.fromEntries((await li('orla', { seen }, 'PUT')).parts.map((part) => [part.id, part]));
  for (const id of ['featured', 'banner', 'photo', 'recommendations', 'activity', 'contact']) {
    assert.deepEqual([id, parts[id].after, parts[id].before], [id, points[id], points[id]], JSON.stringify(seen));
    assert.equal(parts[id].lost.length > 0, points[id] < parts[id].max, id + ' says why it loses points');
  }
  assert.equal(parts.headline.after, null, 'nobody counted the texts yet');
}
const START = examples[3].seen; // 17 points
await li('orla', { seen: START }, 'PUT');

// ---------- The texts are asked for ----------
await li('orla/write', { what: 'everything' }, 'POST', 422);
assert.match(await said('finn/write', { what: 'profile' }, 'POST', 409), /Paste the profile first/);
assert.match(await said('nofacts/write', { what: 'profile' }, 'POST', 409), /facts of this customer are not confirmed/);
assert.match(await said('away/write', { what: 'profile' }, 'POST', 409), /stopped our work/);
put('UPDATE agent_keys SET last_seen_at = ?', iso(-1));
view = await li('orla/write', { what: 'profile' }, 'POST');
assert.deepEqual([view.writing, view.status, view.why], ['waits', 'in_progress', 'No computer of the team is on. The work waits until one is.']);
await li('orla/write', { what: 'profile' }, 'POST');
assert.deepEqual([log('texts asked for'), row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Updated LinkedIn Profile Optimisation to in progress'").n], [1, 1], 'a second press asks nothing twice');

// ---------- The computers ----------
assert.equal(await beat('desk'), true);
assert.equal((await li('orla')).why, null, 'a computer is on');
assert.equal(await beat('desk', { problem: { code: 'claude-signed-out', text: 'Claude is not logged in' } }), undefined, 'a computer that cannot write hears of nothing');
await beat('desk', { problem: null });
put("UPDATE agent_keys SET works = 'paused' WHERE name = 'desk'");
assert.deepEqual([await beat('desk'), await next()], [undefined, null], 'a computer that somebody paused gets nothing');
put("UPDATE agent_keys SET works = 'asked' WHERE name = 'desk'");
assert.equal((await agent('desk', 'linkedin/next?not=kept,orla')).work, null, 'customers whom this computer cannot write for at the moment are left out');
let { work } = await agent('desk', 'linkedin/next?not=' + encodeURIComponent("kept,')--"));
assert.deepEqual([work.customer, work.what, work.name, work.facts, work.targets, work.pasted], ['orla', 'profile', 'Orla Quinn', FACTS, ['Support Agent', 'Customer Success Associate'], view.pasted.text]);
assert.ok(Math.abs(Date.parse(work.until) - Date.now() - 15 * 60000) < 20000);
assert.ok(!JSON.stringify(work).includes('@'), 'no email address leaves with a piece');
assert.deepEqual([(await li('orla')).writing, await beat('lap'), await next('lap')], ['works', undefined, null], 'one computer, one piece');
// It lapses, and another computer takes it. The first one is too late.
later('orla', -1);
const second = await next('lap');
assert.notEqual(second.claim, work.claim);
assert.match((await done({ customer: 'orla', claim: work.claim, back: true }, 409)).error, /not yours any more/);
assert.match((await done({ customer: 'orla', claim: second.claim, back: true }, 409)).error, /not yours any more/, 'the piece of another computer');
await done({ customer: 'orla', claim: second.claim, back: true }, 200, 'lap'); // it was stopped: no failed try
assert.equal(saved('orla').tries, 1);
// Three times taken and never finished: given up, and the team reads why.
work = await next(); later('orla', -1); work = await next(); later('orla', -1);
assert.deepEqual([saved('orla').tries, await next()], [3, null]);
view = await li('orla');
assert.deepEqual([view.writing, view.why, saved('orla').tries], [null, 'A computer took this 3 times and never finished.', 0]);
// It says itself that it did not work: for a while (again), or for good.
await li('orla/write', { what: 'profile' }, 'POST');
assert.equal((await li('orla')).why, null);
work = await next();
await done({ customer: 'orla', claim: work.claim, failed: 'The AI is over its limit', again: true });
assert.equal((await li('orla')).writing, 'waits');
work = await next();
await done({ customer: 'orla', claim: work.claim, failed: 'The page is not a profile' });
view = await li('orla');
assert.deepEqual([view.writing, view.why, log('no texts')], [null, 'The page is not a profile', 1]);

// ---------- The texts arrive ----------
await li('orla/write', { what: 'profile' }, 'POST');
work = await next();
const TEXT = { headline: 12, about_open: 10, about_body: 10, current_role: 10, experience_depth: 8, skills: 4 }, BEFORE = { headline: 2, about_open: 4, about_body: 3, current_role: 2, experience_depth: 0, skills: 2 };
const texts = [{ id: 'headline', title: 'Headline', text: 'Support Agent | 60 calls a day', was: 'Support Agent at Tidewater' }, { id: 'about', title: 'About', text: 'You need calls answered.\n\nI answer 60 a day.', was: 'I answer calls.' },
  { id: 'role-1', title: 'Support Agent, Tidewater', role: 'Support Agent | Tidewater, Dublin | Jan 2024 - Present', hint: 'LinkedIn says Agent here.', text: 'Phone support.\n- Answered 60 calls a day.' }, { id: 'skills', title: 'Skills', text: 'Phone support\nExcel' }];
const answer = { customer: 'orla', claim: work.claim, what: 'profile', texts, points: { before: BEFORE, after: { ...TEXT, about_body: 7 } }, lost: { before: { headline: ['no number as proof'] }, after: { about_body: ['no number as proof'] } }, problems: [], ai: 'Claude Opus' };
for (const [wrong, words] of [[{ texts: [texts[0]] }, /list of 2 to 9/], [{ texts: [texts[0], texts[0]] }, /each text once/], [{ texts: [texts[0], texts[3]] }, /headline and About always/], [{ texts: [...texts, { id: 'photo', text: 'x' }] }, /has the id headline/],
  [{ texts: [{ ...texts[0], text: 'x'.repeat(221) }, texts[1]] }, /headline needs 1 to 220/], [{ texts: [texts[0], { ...texts[1], text: ' ' }] }, /about needs 1 to 2600/], [{ points: undefined }, /Send points/], [{ points: { before: BEFORE, after: { ...TEXT, headline: 13 } } }, /points\.after/], [{ points: { before: {}, after: TEXT } }, /points\.before/]])
  assert.match((await done({ ...answer, ...wrong }, 422)).error, words);
await done(answer);
await done(answer, 409); // the same answer twice
view = await li('orla');
assert.deepEqual([view.step, view.writing, view.before, view.after, view.written.by, view.written.ai, view.problems], ['put-in', null, 13 + 18, 51 + 18, 'agent:desk', 'Claude Opus', []]);
assert.deepEqual(view.texts[0], { id: 'headline', title: 'Headline', role: '', hint: '', text: 'Support Agent | 60 calls a day', max: 220, was: 'Support Agent at Tidewater', done: false });
assert.deepEqual([view.texts[2].role, view.texts[2].hint, view.texts[2].max, view.texts[3].max], ['Support Agent | Tidewater, Dublin | Jan 2024 - Present', 'LinkedIn says Agent here.', 2000, 1500]);
assert.deepEqual([view.parts[2].lost, view.parts[8].before, view.parts[8].after], [['no number as proof'], 3, 5], 'one endorsed skill is a point more on both sides');

// ---------- A person puts them in ----------
assert.match(await said('orla/deliver', undefined, 'POST', 409), /4 texts are not in LinkedIn yet\. The profile has 69 points, and 80 is the least/);
await li('orla/texts/photo', { done: true }, 'PUT', 404);
await li('orla/texts/headline', { done: 'yes' }, 'PUT', 422);
await Promise.all(['headline', 'about', 'role-1'].map((id) => li('orla/texts/' + id, { done: true }, 'PUT')));
assert.deepEqual((await li('orla')).texts.map((one) => one.done), [true, true, true, false], 'three ticks at the same moment');
await li('orla/texts/role-1', { done: false }, 'PUT');
// Changed by hand: a computer looks at it with the rules first.
assert.match(await said('orla/texts/headline', { text: 'x'.repeat(221) }, 'PUT', 422), /at most 220/);
await li('orla/texts/headline', { text: '  ' }, 'PUT', 422);
view = await li('orla/texts/headline', { text: 'Support Agent | 90 calls a day' }, 'PUT');
assert.deepEqual([view.texts[0].text, view.texts[0].changed, view.texts[0].done, view.writing], ['Support Agent | 90 calls a day', true, false, 'waits']);
assert.match(await said('orla/texts/headline', { done: true }, 'PUT', 409), /looks at this text first/);
work = await next();
assert.deepEqual([work.what, work.texts[0], work.pasted, work.people], ['check', { id: 'headline', role: '', text: 'Support Agent | 90 calls a day' }, undefined, undefined]);
await li('orla/texts/about', { done: false }, 'PUT'); await li('orla/texts/about', { done: true }, 'PUT'); // a tick beside the work of the computer
await done({ customer: 'orla', claim: work.claim, points: { after: TEXT }, problems: [{ id: 'headline', text: 'not in the confirmed facts: 90' }] });
view = await li('orla');
assert.deepEqual([view.texts.map((one) => [one.done, one.changed]), view.writing, view.problems], [[[false, undefined], [true, undefined], [false, undefined], [false, undefined]], null, [{ id: 'headline', text: 'not in the confirmed facts: 90' }]]);
assert.match(await said('orla/texts/headline', { done: true }, 'PUT', 409), /Put this right first: not in the confirmed facts: 90/);
assert.match(await said('orla/deliver', undefined, 'POST', 409), /Put right: not in the confirmed facts: 90/);
// A change while the computer looks: its answer is about the text of before, and does not count.
await li('orla/texts/headline', { text: 'Support Agent | 61 calls a day' }, 'PUT');
work = await next();
await li('orla/texts/headline', { text: 'Support Agent | 60 calls a day, on time' }, 'PUT');
await done({ customer: 'orla', claim: work.claim, points: { after: TEXT }, problems: [] }, 409);
work = await next();
assert.equal(work.texts[0].text, 'Support Agent | 60 calls a day, on time');
await done({ customer: 'orla', claim: work.claim, points: { after: TEXT }, problems: [] });

// ---------- Delivered ----------
for (const id of ['headline', 'role-1', 'skills']) await li('orla/texts/' + id, { done: true }, 'PUT');
assert.match(await said('orla/deliver', undefined, 'POST', 409), /^The profile has 72 points, and 80 is the least/);
view = await li('orla', { seen: { featured: 3, recommendations: 2, last_activity: 'week' } }, 'PUT');
assert.deepEqual([view.before, view.after], [31, 54 + 1 + 8 + 2 + 2 + 5 + 10 + 2], 'what the eye sees later counts for now, not for before');
view = await li('orla/deliver', undefined, 'POST', 200, 'admin');
assert.deepEqual([view.step, view.status, view.before, view.after, view.pasted, view.delivered.by, view.texts.length], ['done', 'delivered', 31, 84, null, 'admin@example.com', 4]);
const work1 = row("SELECT * FROM service_deliverables WHERE candidate_id = 'orla' AND service = 'linkedin'"), parts = JSON.parse(work1.detail_json).parts;
assert.deepEqual([work1.status, work1.score, work1.score_before, parts.length, parts[0]], ['delivered', 84, 31, 12, { id: 'headline', label: 'Headline', max: 12, before: 2, after: 12 }]);
assert.equal((await li('orla/deliver', undefined, 'POST')).delivered.by, 'admin@example.com', 'a second press changes nothing');
assert.match(await said('orla/texts/about', { done: false }, 'PUT', 409), /is delivered/);
assert.match(await said('orla', { seen: { photo: false } }, 'PUT', 409), /is delivered/);
// A new page begins anew, from what is there now.
view = await li('orla', { pasted: PAGE }, 'PUT');
assert.deepEqual([view.step, view.texts, view.seen, view.before, view.written, view.delivered], ['paste', [], null, 31, null, null]);
await li('orla', { seen: START, pasted: PAGE + '\r\nWord' }, 'PUT');
await li('orla/write', { what: 'profile' }, 'POST');
// A new page while a computer writes from the old one: the old answer does not count, and the order stays.
work = await next();
view = await li('orla', { pasted: PAGE + '\r\nPower BI' }, 'PUT');
assert.equal(view.writing, 'waits');
await done({ ...answer, claim: work.claim }, 409);
work = await next();
assert.match(work.pasted, /Power BI$/);
await done({ ...answer, claim: work.claim });
// Written again when a text is in LinkedIn already: the points from before stay those of the beginning.
await li('orla/texts/headline', { done: true }, 'PUT');
await li('orla', { pasted: PAGE + '\r\nSAP' }, 'PUT');
await li('orla/write', { what: 'profile' }, 'POST');
assert.match(await said('orla/texts/about', { done: true }, 'PUT', 409), /being written/);
work = await next();
await done({ ...answer, claim: work.claim, points: { before: TEXT, after: TEXT } });
view = await li('orla');
assert.deepEqual([view.before, view.after, view.texts[0].done], [31, 72, false]);
// The page can be taken away, and with it what waits for it.
await li('orla/write', { what: 'profile' }, 'POST');
view = await li('orla', { pasted: '' }, 'PUT');
assert.deepEqual([view.pasted, view.writing, view.step], [null, null, 'put-in']);
view = await li('orla', { url: 'linkedin.com/in/orla-quinn/' }, 'PUT');
assert.equal(view.url, 'https://www.linkedin.com/in/orla-quinn');
await li('orla', { url: 'https://example.com/orla' }, 'PUT', 422);

// ---------- People ----------
const person = (n, more = {}) => ({ name: 'Person ' + n, title: 'Talent Partner', company: 'Harbour Works', url: `https://ie.linkedin.com/in/person-${n}?trk=people`, matchId: 'o-1', ...more });
await li('orla/people', { people: [] }, 'POST', 422);
await li('orla/people', { people: Array.from({ length: 21 }, (_, n) => person(n)) }, 'POST', 422);
assert.match(await said('away/people', { people: [person(1)] }, 'POST', 409), /stopped our work/);
view = await li('orla/people', { people: [person(1), person(1, { name: 'The same again' }), person(2, { company: '' }), person(3, { url: 'https://www.linkedin.com/company/harbour' }), person(4, { url: 'https://www.linkedin.com/in/orla-quinn' }), person(5, { name: ' ' }),
  person(6, { matchId: 'f-1' }), person(7, { matchId: undefined, company: 'Tidewater Ltd' }), person(8, { company: 'Greyfell' }), person(9, { matchId: undefined, company: '' })] }, 'POST', 201);
assert.deepEqual([view.added, view.already, view.refused.map((one) => one.why.split(/[.:]/)[0])], [2, 1, ['This is no link to a LinkedIn profile (linkedin', 'This is the customer', 'The name is missing', 'The role is not one of this customer', 'Nobody at this company is written to', 'Nobody at this company is written to', 'The company is missing']]);
assert.deepEqual(view.people.map((one) => [one.name, one.company, one.url, one.role, one.state, one.due]), [['Person 1', 'Harbour Works', 'https://www.linkedin.com/in/person-1', 'Support Agent', 'new', null], ['Person 2', 'Harbour Works', 'https://www.linkedin.com/in/person-2', 'Support Agent', 'new', null]]);
assert.deepEqual([view.companies.map((one) => one.company), view.notes], [['Larkfield'], 'waits'], 'somebody of Harbour Works is in the list now');
assert.equal((await li('orla/people', { people: [person(1)] }, 'POST')).already, 1);
// A customer without the service can have people too: the team decides.
view = await li('nofacts/people', { people: [person(1, { matchId: undefined })] }, 'POST', 201);
assert.match(view.why, /facts of this customer are not confirmed/);

// Notes: 10 people in one piece, and what a person wrote by hand is left alone.
await li('orla/people', { people: Array.from({ length: 11 }, (_, n) => person(n + 10, { matchId: n % 2 ? 'o-3' : undefined, company: n % 2 ? '' : 'Company ' + n })) }, 'POST', 201);
const at = (name) => row('SELECT * FROM linkedin_people WHERE candidate_id = ? AND name = ?', 'orla', 'Person ' + name);
assert.equal(await beat('desk'), true);
work = await next();
assert.deepEqual([work.what, work.people.length, work.people[0], work.people[3].role, work.people[3].company, work.people[3].applied], ['notes', 10, { id: at(1).id, name: 'Person 1', title: 'Talent Partner', company: 'Harbour Works', role: 'Support Agent', applied: true }, 'Customer Success Associate', 'Larkfield', false]);
const byHand = await li('people/' + at(2).id, { note: 'Hello Person, a note by hand.' }, 'PATCH');
assert.deepEqual([byHand.person.state, byHand.person.note, byHand.limits.sentToday], ['ready', 'Hello Person, a note by hand.', 0]);
await done({ customer: 'orla', claim: work.claim, notes: [] }, 422);
await done({ customer: 'orla', claim: work.claim, notes: [{ id: at(1).id, note: 'x'.repeat(201) }] }, 422);
const words = (one, n) => ({ id: one.id, note: 'Hello, I applied to you. ' + n, message: 'Thank you for accepting. ' + n, follow: 'One more line. ' + n });
await done({ customer: 'orla', claim: work.claim, notes: [...work.people.slice(0, 9).map(words), { ...words(at(20), 99), id: at(20).id }], out: [{ id: work.people[9].id, why: 'The company is not named in the note' }], ai: 'GPT' });
assert.deepEqual([at(1).state, at(1).note, at(2).note, at(20).state, at(17).state, at(17).why], ['ready', 'Hello, I applied to you. 0', 'Hello Person, a note by hand.', 'ready', 'new', 'The company is not named in the note']);
work = await next();
assert.deepEqual(work.people.map((one) => one.name), ['Person 18', 'Person 19']);
await done({ customer: 'orla', claim: work.claim, notes: work.people.map(words) });
assert.deepEqual([await beat('desk'), await next(), (await li('orla')).notes], [undefined, null, null], 'who has a reason beside them is not tried again and again');
await li('orla/write', { what: 'notes', people: 'all' }, 'POST', 422);
view = await li('orla/write', { what: 'notes' }, 'POST');
assert.deepEqual([view.notes, at(17).why], ['waits', null]);
work = await next();
assert.deepEqual(work.people.map((one) => one.name), ['Person 17']);
await done({ customer: 'orla', claim: work.claim, failed: 'The AI did not answer' });
assert.equal(at(17).why, 'The AI did not answer');
view = await li('orla/write', { what: 'notes', people: [at(1).id] }, 'POST');
assert.deepEqual([at(1).state, at(1).note], ['new', 'Hello, I applied to you. 0'], 'the old words stay until the new ones are there');
work = await next(); await done({ customer: 'orla', claim: work.claim, notes: [words(at(1), 5)] });
assert.equal(at(1).note, 'Hello, I applied to you. 5');

// ---------- Sent by hand, 10 a day and 60 in 7 days ----------
const move = (name, data, status = 200) => li('people/' + at(name).id, data, 'PATCH', status);
let step = await move(1, { state: 'sent' });
assert.deepEqual([step.person.state, step.person.sentBy, step.limits.sentToday, step.limits.sentWeek], ['sent', 'owner@example.com', 1, 1]);
assert.deepEqual([(await move(1, { state: 'sent' })).limits.sentToday, log('request sent')], [1, 1], 'a second press is no second request');
await move(1, { note: 'Other words' }, 409);
step = await move(1, { state: 'ready' }); // a wrong press, taken back on the same day
assert.deepEqual([step.person.state, step.person.sentOn, step.limits.sentToday], ['ready', null, 0]);
await move(17, { state: 'sent' }); // without a note: LinkedIn lets some accounts send only a few with one
for (const name of [1, 2, 10, 11, 12, 13, 14, 15]) await move(name, { state: 'sent' });
await Promise.all([move(16, { state: 'sent' }), move(18, { state: 'sent' }, 409)]);
assert.equal((await li('orla')).limits.sentToday, 10);
assert.match((await move(18, { state: 'sent' }, 409)).error, /10 requests went out today for this customer.*tomorrow/);
assert.equal(at(18).state, 'ready');
await li('finn/people', { people: [person(1, { matchId: 'f-1' })] }, 'POST', 201);
await li('people/' + row("SELECT id FROM linkedin_people WHERE candidate_id = 'finn'").id, { state: 'sent' }, 'PATCH'); // another customer has their own ten
put("UPDATE linkedin_people SET sent_on = ? WHERE candidate_id = 'orla' AND sent_on IS NOT NULL", irish(-1));
assert.match((await move(1, { state: 'ready' }, 409)).error, /on another day/);
for (let n = 0; n < 49; n++) add('linkedin_people', { id: 'old-' + n, candidate_id: 'orla', name: 'Older ' + n, company: 'Older', url: 'https://www.linkedin.com/in/older-' + n, state: 'sent', sent_on: irish(-6), sent_by: 'owner@example.com', added_by: 'owner@example.com', added_at: iso(-7), state_by: 'owner@example.com', state_at: iso(-6) });
assert.equal((await move(18, { state: 'sent' })).limits.sentWeek, 60);
assert.match((await move(20, { state: 'sent' }, 409)).error, /60 requests went out in 7 days/);
put("UPDATE linkedin_people SET sent_on = ? WHERE id LIKE 'old-%'", irish(-7));
assert.equal((await move(20, { state: 'sent' })).limits.sentWeek, 12, 'a week later there is room again');

// ---------- What comes back ----------
await move(1, { wrote: 'message' }, 409);
step = await move(1, { state: 'accepted' });
assert.deepEqual([step.person.due, Boolean(step.person.acceptedAt)], ['message', true]);
await move(1, { wrote: 'follow' }, 409);
step = await move(1, { wrote: 'message' });
assert.deepEqual([step.person.due, Boolean(step.person.messageAt)], [null, true]);
await move(1, { message: 'Too late' }, 409);
put('UPDATE linkedin_people SET message_at = ? WHERE id = ?', iso(-8), at(1).id);
assert.equal((await li('orla')).people.find((one) => one.name === 'Person 1').due, 'follow');
step = await move(1, { wrote: 'follow' });
assert.equal(step.person.due, null);
step = await move(1, { state: 'answered' });
assert.deepEqual([step.person.state, Boolean(step.person.answeredAt), log('answer came')], ['answered', true, 1]);
step = await move(1, { state: 'accepted' }); // a wrong press
assert.equal(step.person.answeredAt, null);
await move(1, { state: 'answered' });
await move(2, { state: 'no' });
await move(10, { state: 'answered' }); // an answer says that they accepted
assert.ok(at(10).accepted_at);
await move(1, { state: 'skip' }, 409);
await move(1, { state: 'gone' }, 422);
await move(1, { wrote: 'poem' }, 422);
await li('orla/people', { people: [person(30, { matchId: 'o-3' }), person(31, { matchId: 'o-3' })] }, 'POST', 201);
await move(30, { state: 'skip' });
assert.equal((await move(30, { state: 'ready' })).person.state, 'new', 'back without a note: one is written');
await move(30, { state: 'skip' });
await li('people/' + at(31).id, undefined, 'DELETE');
assert.equal(at(31), undefined);

// ---------- For the board of the app: two queries for everybody ----------
const asked = [], counted = { prepare: (sql) => { asked.push(sql); return env.DB.prepare(sql); } };
const all = new Map((await board(counted, new Date().toISOString())).map((one) => [one.id, one]));
assert.equal(asked.length, 2);
// The app asks again and again, so neither the customers nor the requests of a whole year are read for it.
const plans = asked.map((query) => world.sql.prepare('EXPLAIN QUERY PLAN ' + query).all().map(({ detail }) => detail).join('; '));
for (const plan of plans) assert.doesNotMatch(plan, /SCAN (?:linkedin_people|candidates|customer_facts|application_permissions)\b/, plan);
for (const index of ['linkedin_people_waits', 'linkedin_people_sent']) assert.ok(plans[1].includes(index), plans[1]);
assert.deepEqual(all.get('orla'), { id: 'orla', linkedin: { has: true, status: 'in_progress', before: 31, after: 72, next: 'Put the texts in', words: '' }, people: { has: true, today: 2, limit: 10, ready: 1, accepted: 0, words: '' } });
const cells = (id) => all.has(id) && [all.get(id).linkedin.next, all.get(id).people.ready, all.get(id).people.words];
assert.deepEqual([cells('nofacts'), cells('kept')], [['Paste the profile', 0, 'Notes are written'], ['Paste the profile', 0, '']]);
assert.deepEqual([all.get('away').linkedin.words, ...cells('away')], ['', '', 0, ''], 'a customer who stopped our work asks for nothing');
assert.deepEqual([cells('finn'), cells('ben')], [false, false], 'no service is running');
put("UPDATE linkedin_people SET sent_on = ? WHERE id LIKE 'old-%'", irish(-2));
assert.equal((await board(env.DB, new Date().toISOString())).find((one) => one.id === 'orla').people.limit, 2, 'the most of the week is lower than the most of the day');

// ---------- A customer who is kept for another computer ----------
await li('kept', { pasted: PAGE, seen: START }, 'PUT');
await li('kept/write', { what: 'profile' }, 'POST');
await beat('lap');
assert.deepEqual([await beat('desk'), await next('desk'), await beat('lap')], [undefined, null, true]);
put("UPDATE agent_keys SET last_seen_at = ? WHERE name = 'lap'", iso(-1));
assert.equal(await beat('desk'), true, 'that computer is off, so the next one takes it');

// ---------- Who wants to go ----------
work = await next();
assert.equal(work.customer, 'kept');
add('service_deletion_requests', { candidate_id: 'kept', requested_at: iso(0) });
assert.match((await done({ ...answer, customer: 'kept', claim: work.claim }, 409)).error, /asked for their data to be deleted/);
assert.deepEqual([saved('kept').texts_json, saved('kept').asked, await next()], ['[]', null, null]);
assert.match(await said('kept/write', { what: 'profile' }, 'POST', 409), /asked for their data to be deleted/);

// ---------- The customer's own copy ----------
const copy = JSON.parse(await call('/api/application-service/export', { who: 'orla' }).then((one) => JSON.stringify(one)));
assert.deepEqual([copy.linkedin.newTexts.length, copy.linkedin.profile, copy.linkedin.requests.length > 10], [4, null, true]);
assert.deepEqual(Object.keys(copy.linkedin.requests[0]).sort(), ['acceptedAt', 'answeredAt', 'company', 'message', 'messageAt', 'name', 'note', 'secondMessage', 'secondMessageAt', 'sentOn', 'title', 'url']);
const text = JSON.stringify(copy);
for (const secret of ['owner@example.com', 'agent:desk', 'LinkedIn work', 'Person 30', 'not in the confirmed facts']) assert.ok(!text.includes(secret), secret + ' is ours');
assert.equal((await call('/api/application-service/export', { who: 'ben' })).linkedin, null);

// ---------- What goes by itself ----------
const people = () => row('SELECT COUNT(*) AS n FROM linkedin_people').n, before = people();
await inside.retention(env);
assert.equal(people(), before, 'nothing is old yet');
put("UPDATE linkedin_people SET state_at = ? WHERE candidate_id = 'nofacts'", iso(-31));
put('UPDATE linkedin_people SET state_at = ? WHERE id = ?', iso(-31), at(1).id);
put('UPDATE linkedin_people SET state_at = ? WHERE id = ?', iso(-366), at(2).id);
await li('finn', { pasted: PAGE }, 'PUT');
put("UPDATE linkedin_work SET pasted_at = ? WHERE candidate_id = 'finn'", iso(-91));
await env.DB.batch(nightly(env.DB, new Date().toISOString()));
assert.deepEqual([people(), at(2), Boolean(at(1)), saved('finn').pasted], [before - 2, undefined, true, null], 'nobody wrote to one of them for a month, and to the other nothing happened for a year');

const strange = rows("SELECT DISTINCT action FROM staff_activity WHERE action LIKE 'LinkedIn work:%'").filter((one) => inside.area(one.action)?.area !== 'queue');
assert.deepEqual(strange, []);
assert.ok(most <= 16, 'one request asked the database ' + most + ' times');
console.log(`PASS LinkedIn for a customer: the page, the points, the texts, the people and their limits, the computers, and what goes again (at most ${most} database calls)`);
