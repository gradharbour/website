// A CV that says something else about the jobs than the confirmed facts goes to nobody (factsAgainst in server/fact-jobs.mjs, cvFactsMark in server/cv-papers.mjs). Made-up people:
//   1. what counts as the same: the many ways to write one employer and one range of dates, and what does not
//   2. the facts are corrected while CVs wait: the ones that still name the old employer or the old dates are not approved, no form begins with them, and the door "85+ goes to the form" leaves them
//   3. nor does by itself go what nobody can compare: a CV without its words that is older than the facts, one of somebody whose facts nobody confirmed, and one whose new version is ordered
//   4. the words of a CV that was begun before the correction are compared when they come
//   node server/build.mjs && node --no-warnings --import ./scripts/d1-limits.mjs server/check-cv-facts.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { landList } from '../dist/countries.js';
import { fillApp } from '../scripts/app-world.mjs';
import { iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';

// ---------- 1. The same or not ----------
const sources = await Promise.all(['fact-jobs.mjs', 'cv-papers.mjs'].map((name) => readFile(new URL(name, import.meta.url), 'utf8').then((text) => text.replaceAll('\r\n', '\n'))));
const lines = sources[1].match(/const cvBare = [\s\S]*?\nfunction cvLines\(source\) \{[\s\S]*?\n\}\n/)[0];
const { factsAgainst, factJobs } = new Function('landList', sources[0] + lines + '\nreturn { factsAgainst, factJobs };')(landList);
const FACTS = `## Experience

### Data Assistant | Northlight, Dublin | Jan 2023 to today
- Wrote the weekly sales report

### Shop Assistant | Harbour Foods (Quay Street), Cork | 03/2020 - 12/2022
- Served 120 customers a day

### Barista | Sample & Söhne GmbH, Berlin | 2018 - 2020
- Opened the shop`;
const cv = (...jobs) => '# Vera Example\nDublin | vera@example.com\n\n## Professional Summary\nData assistant.\n\n## Professional Experience\n\n' + jobs.map(([title, company, dates]) => `**${title}**\n${company} | Dublin | ${dates}\n- Did the work, 2019 – 2021\n`).join('\n')
  + '\n## Education\n\n**MSc Business Analytics**\nFictional University | Dublin | 2021 – 2022\n';
const jobs = factJobs(FACTS).jobs, NOW = ['Data Assistant', 'Northlight', 'January 2023 – Present'], SHOP = ['Shop Assistant', 'Harbour Foods', 'Mar 2020 – Dec 2022'], BAR = ['Barista', 'Sample & Söhne GmbH', '2018 – 2020'];
for (const same of [[NOW, SHOP, BAR], [NOW], [['Data Assistant (reports)', 'NORTHLIGHT', 'Jan 2023 - now']], [['Shop Assistant', 'Harbour Foods, Cork', '3/2020 to 12/2022']], [['Shop Assistant', 'Harbour Foods (Quay Street)', '2020 – 2022']], [['Barista', 'Sample & Söhne GmbH', 'Jun 2018 – Jan 2020']]])
  assert.equal(factsAgainst(cv(...same), jobs), '', JSON.stringify(same));
for (const [other, sentence] of [
  [[NOW, ['Shop Assistant', 'Quayside Foods', 'Mar 2020 – Dec 2022']], 'It names Quayside Foods, and the confirmed facts do not.'],
  [[NOW, ['Shop Assistant', 'Harbour Foods', 'May 2020 – Dec 2022']], 'It says May 2020 – Dec 2022 at Harbour Foods, and the confirmed facts say 03/2020 - 12/2022.'],
  [[['Data Assistant', 'Northlight', 'Jan 2023 – Dec 2024']], 'It says Jan 2023 – Dec 2024 at Northlight, and the confirmed facts say Jan 2023 to today.'],
  [[NOW, ['Shop Assistant', 'Harbour Foods', 'Mar 2020 – Present']], 'It says Mar 2020 – Present at Harbour Foods, and the confirmed facts say 03/2020 - 12/2022.'],
]) assert.equal(factsAgainst(cv(...other), jobs), sentence, sentence);
// Two jobs at one employer: each has its own dates.
const two = factJobs('## Experience\n\n### Data Lead | Northlight, Dublin | Jan 2023 - Present\n\n### Data Assistant | Northlight, Dublin | Feb 2020 - Dec 2022').jobs;
assert.equal(factsAgainst(cv(['Data Lead', 'Northlight', 'Jan 2023 – Present'], ['Data Assistant', 'Northlight', 'Feb 2020 – Dec 2022']), two), '');
assert.match(factsAgainst(cv(['Data Lead', 'Northlight', 'Feb 2020 – Present']), two), /^It says Feb 2020 – Present at Northlight, and the confirmed facts say Jan 2023 - Present\.$/);
assert.equal(factsAgainst(cv(NOW), []), '', 'facts in which no job can be read say nothing against a CV');
assert.equal(factsAgainst('# Vera Example\n\nOnly words, no parts.', jobs), '', 'nor does a CV whose jobs cannot be read');
console.log('  the same employer and the same dates in many ways, and four that differ');

// ---------- 2. The facts are corrected while CVs wait ----------
const site = await makeWorld(['use']), { call, put, add, row, rows } = site, applying = { services: ['application-support'], running: 1, cap: 12, facts: 'confirmed', pass: 'person', goal: 20 };
await fillApp(site, [{ ...applying, id: 'vera', name: 'Vera Example', decide: [99, 98, 97, 96, 95, 94], fill: 1, real: true }, { ...applying, id: 'olaf', name: 'Olaf Example', pass: 'auto', facts: 'check', decide: [95] }]);
const roles = rows("SELECT m.id, m.review_cv_id AS cv FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = 'vera' ORDER BY m.rowid"), [right, name, dates, old, fresh, ordered, approved] = roles;
const WRONG = ['Shop Assistant', 'Harbour & Co', 'Mar 2020 – Dec 2022'], before = FACTS.replace('Harbour Foods (Quay Street), Cork', 'Harbour & Co, Cork').replace('2018 - 2020', '2017 - 2020');
const words = (role, ...list) => add('cv_papers', { version_id: role.cv, candidate_id: 'vera', source_text: cv(...list), updated_at: iso(-0.5) });
words(right, NOW); words(name, NOW, WRONG); words(dates, NOW, BAR.with(2, '2017 – 2020')); words(ordered, NOW); words(approved, NOW, WRONG);
put('UPDATE customer_facts SET confirmed_text = ? WHERE candidate_id = ?', before, 'vera');
const wrong = () => Object.fromEntries(roles.map((role) => [role.id, row('SELECT facts_wrong AS said FROM application_cv_versions WHERE id = ?', role.cv).said])), stands = (role) => row('SELECT state FROM applydesk_queue WHERE match_id = ?', role.id).state;
const confirm = async (text) => { const { version } = await call('/api/staff/candidates/vera/facts'); return call('/api/staff/candidates/vera/facts', { method: 'PUT', data: { version, text, confirm: true } }); };
assert.deepEqual(Object.values(wrong()), Array(7).fill(null), 'before anybody confirms anything no CV has a mark');
assert.equal((await confirm(before)).cvsWrong, 0, 'the same facts again: nothing is wrong');

const NAMES = 'It names Harbour & Co, and the confirmed facts do not.', SAYS = 'It says 2017 – 2020 at Sample & Söhne GmbH, and the confirmed facts say 2018 - 2020.';
assert.equal((await confirm(FACTS)).cvsWrong, 3, 'the answer says how many waiting CVs say something else now');
assert.deepEqual(wrong(), { [right.id]: null, [name.id]: NAMES, [dates.id]: SAYS, [old.id]: null, [fresh.id]: null, [ordered.id]: null, [approved.id]: NAMES });
for (const [role, sentence] of [[name, NAMES], [dates, SAYS]]) {
  const answer = await call('/api/staff/apply-queue/' + role.id + '/decide', { data: { decision: 'approve' } }, 409);
  assert.equal(answer.error, sentence + ' Ask for a new CV first.');
  assert.equal((await call('/api/staff/cvs/' + role.cv)).cv.wrong, sentence, 'and it stands beside the CV');
}
const cards = async () => { const { rooms } = await call('/api/staff/app/rooms?customer=vera'); return new Map(Object.entries(rooms).flatMap(([room, { cards: list }]) => list.map((card) => [card.id, { room, kind: card.kind, wrong: card.wrong, waits: card.waits, asked: card.asked }]))); };
{
  const seen = await cards();
  assert.deepEqual([seen.get(name.id), seen.get(approved.id)], [{ room: 'cv', kind: 'low', wrong: NAMES, waits: undefined, asked: undefined }, { room: 'cv', kind: 'low', wrong: NAMES, waits: undefined, asked: undefined }], 'the Rooms say it on the card, also of an approved role');
  assert.deepEqual([seen.get(right.id).kind, seen.get(right.id).waits], ['good', undefined]);
  const queue = await call('/api/staff/apply-queue?customer=vera');
  assert.deepEqual(queue.items.filter((item) => item.factsWrong).map((item) => item.matchId).sort(), [name.id, dates.id, approved.id].sort(), 'and so does the Apply queue');
}
console.log('  the facts are corrected: three waiting CVs say something else, none of them is approved');

// A computer whose window is open gets no form with such a CV.
const key = 'gha_' + 'x'.repeat(43), headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.7' };
add('agent_keys', { name: 'pc-one', label: 'Computer one', scope: 'all', key_hash: createHash('sha256').update(key).digest('hex'), holder: 'owner@example.com', works: 'auto', created_by: 'owner@example.com', created_at: iso(-10) });
const agent = async (method, path, data, status = 200) => {
  const answer = await worker.fetch(new Request(origin + path, { method, headers, body: data && JSON.stringify(data) }), site.env, { waitUntil() {} }), said = await answer.json();
  assert.equal(answer.status, status, path + ': ' + JSON.stringify(said).slice(0, 300));
  return said;
};
const forms = async () => (await agent('GET', '/api/agent/window')).people.flatMap((person) => person.roles.map((one) => one.id));
assert.deepEqual(await forms(), [], 'the approved role with the wrong employer is not for the window');

// ---------- 3. The door ----------
// By itself goes: the CV that says the same as the facts, and one written after the facts. Not the two that say something else, not one without its words from before the facts, and not one whose new version is ordered.
put("UPDATE customer_facts SET confirmed_at = ? WHERE candidate_id = 'vera'", iso(-1));
put('UPDATE application_cv_versions SET created_at = ? WHERE id IN (?, ?)', iso(-2), right.cv, old.cv);
put('UPDATE application_cv_versions SET created_at = ? WHERE id = ?', iso(-0.5), fresh.cv);
await call('/api/staff/engine/orders', { data: { kind: 'cv', customers: ['vera'], matchId: ordered.id } }, 201);
assert.equal((await call('/api/staff/app/rooms', { method: 'PUT', data: { customers: ['vera', 'olaf'], pass: 'auto' } })).passed, 2);
assert.deepEqual(roles.map(stands), ['ready-to-apply', 'ready-to-decide', 'ready-to-decide', 'ready-to-decide', 'ready-to-apply', 'ready-to-decide', 'ready-to-apply']);
assert.equal(row("SELECT state FROM applydesk_queue WHERE candidate_id = 'olaf'").state, 'ready-to-decide', 'nobody confirmed the facts of Olaf: nothing goes by itself');
{
  const seen = await cards();
  assert.deepEqual([seen.get(old.id).waits, seen.get(ordered.id).asked], ['facts', true], 'the card says why it stays');
  assert.deepEqual((await forms()).sort(), [right.id, fresh.id].sort(), 'and the window gets the forms of the two that went');
}
// A person may still approve the one that nobody can compare, after reading it.
await call('/api/staff/apply-queue/' + old.id + '/decide', { data: { decision: 'approve' } });
assert.equal(stands(old), 'ready-to-apply');
console.log('  the door: two go by themselves, five stay, and a person may approve what nobody can compare');

// ---------- 4. Words that come later, and facts that are put right ----------
add('agent_records', { key: 'f'.repeat(32), kind: 'cv', candidate_id: 'vera', agent: 'pc-one', result_id: ordered.cv, created_at: iso(-0.1) });
await agent('POST', '/api/agent/leases', { candidateId: 'vera', email: 'vera@example.com', stage: 'tailor' });
await agent('PUT', `/api/agent/cv/${ordered.cv}/words`, { candidateId: 'vera', email: 'vera@example.com', source: cv(NOW, WRONG) });
assert.equal(wrong()[ordered.id], NAMES, 'a CV that was begun before the facts were corrected is compared when its words come');
await agent('PUT', `/api/agent/cv/${ordered.cv}/words`, { candidateId: 'vera', email: 'vera@example.com', source: cv(NOW, SHOP) });
assert.equal(wrong()[ordered.id], null, 'with other words the mark goes');
assert.equal((await confirm(before)).cvsWrong, 1, 'facts that are put right again: the marks go, and only what differs now has one');
assert.deepEqual([wrong()[name.id], wrong()[dates.id], wrong()[approved.id], wrong()[ordered.id]], [null, null, null, 'It names Harbour Foods, and the confirmed facts do not.']);
await call('/api/staff/apply-queue/' + name.id + '/decide', { data: { decision: 'approve' } });
assert.equal(stands(name), 'ready-to-apply', 'and it can be approved');
console.log('PASS a CV that says something else about the jobs than the confirmed facts goes to nobody');
