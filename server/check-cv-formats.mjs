import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { fillApp } from '../scripts/app-world.mjs';
import { as, iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';
import { look, SIZES } from '../scripts/app-look.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { cvDraw } from '../dist/staff-cv-draw.js';

// Up to three CV formats for one customer (server/cv-formats.mjs): the switch and the three places, what a CV can be read in, Approve takes the look that was read or nothing, by itself only number 1 goes, two
// people at the same moment, eight customers side by side with other formats each, and every word in every file. Then the same in a real Chrome. Every person and employer here is made up.

const site = await makeWorld(['use']), { add, call, count, env, put, row, rows } = site, files = new Map();
env.BUCKET = { async put(key, body) { files.set(key, Buffer.from(body)); }, async delete(key) { for (const one of [key].flat()) files.delete(one); }, async list() { return { objects: [], truncated: false }; },
  async get(key) { const file = files.get(key); return file ? { body: file, size: file.length, arrayBuffer: async () => file.buffer.slice(file.byteOffset, file.byteOffset + file.length) } : null; } };
const NAMES = ['Nora O\'Byrne-Müller', 'Theo Walsh', 'Ines Duarte', 'Marek Novák', 'Aisling Keane', 'Ravi Menon', 'Zoë Lindqvist', 'Paul Example'];
const people = NAMES.map((name, n) => ({ id: 'c' + (n + 1), name, services: ['application-support'], running: 1, cap: 20, facts: 'confirmed', goal: 20 }));
await fillApp({ ...site, files: { set: (key, body) => files.set(key, Buffer.from(body)) } }, people);

// ---------- CVs with every kind of line. Each one says whose it is, so no word of one can hide in another ----------
const JOB = (title, place, lines) => `**${title}**\n${place}\n${lines.map((line) => '- ' + line).join('\n')}`;
const SOURCE = (mark) => `Headline: Data Analyst | SQL, Python & Power BI

## Professional Summary
Data analyst with 4 years of experience in retail and energy, known as ${mark}. Built **Power BI** dashboards for 40+ store managers and cut the monthly report from 3 days to 4 hours.

## Key Skills
**Data:** SQL, Python (pandas), Excel, dbt, C#, R&D reports
**Reporting:** Power BI, Tableau, Looker Studio
**Working with people:** stakeholder meetings, workshops, clear writing

## Professional Experience
${[JOB('Data Analyst', 'Northwind Foods Ltd | Limerick, Ireland | Mar 2023 - Present', ['Built 12 dashboards on 3 years of sales data, used every week by 40+ store managers.', 'Cut the monthly stock report from 3 days to 4 hours with a job that runs by itself.', 'Found €180,000 of slow stock a year & agreed new order levels with 6 buyers; "dead stock" fell by 14%.', 'Taught 25 colleagues to read a chart in five workshops.']),
    JOB('Junior Data Analyst', 'Bluewave Energy | Cork, Ireland | Sep 2021 - Feb 2023', ['Checked meter data of 90,000 homes each month and fixed the 3 most common errors at their source.', 'Wrote the SQL behind the weekly churn report and explained it to the sales team.']),
    JOB('Customer Support Agent', 'Harbour Telecom | Cork, Ireland | Jun 2019 - Aug 2021', ['Answered 45 calls a day with 94% customer satisfaction.', 'Wrote the first answers of the help page, which 3,000 people read in its first month.'])].join('\n')}

## Education
- MSc in Data Science | University of Limerick | 2020 - 2021
- BSc in Economics | University College Cork | 2015 - 2019

## Certifications
- Microsoft Certified: Power BI Data Analyst Associate | 2023`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const LOOKS = { gradharbour: 'GradHarbour', classic: 'Classic', modern: 'Modern', compact: 'Compact', recruiter: 'Recruiter' }, nameOf = (id) => people.find((one) => one.id === id).name;
let made_ = 0;
// Over an hour ago, or since midnight when the day is younger than that: the numbers of today count it.
const thisMorning = () => { const [hour, minute] = new Date().toLocaleTimeString('en-GB', { timeZone: 'Europe/Dublin' }).split(':').map(Number); return -Math.min(0.05, (hour * 60 + minute) / 2880); };
// A role of this customer whose CV waits. look: what its files are in, null: nobody wrote down how it was made. words: false for a CV from before the words were kept.
function waiting(customer, look = 'gradharbour', { score = 90, words = true, made = {}, at = thisMorning() } = {}) {
  const n = made_ += 1, match = 'role-' + n, cv = 'cv-' + n;
  add('matches', { id: match, candidate_id: customer, company: 'Harbour Works ' + n, role: 'Data Analyst', location: 'Dublin', notes: '', url: 'https://jobs.example.com/' + n, decision: 'pending', created_at: iso(at - 0.1) });
  add('application_cv_versions', { id: cv, candidate_id: customer, match_id: match, filename: 'CV-' + customer + '-' + n + '.pdf', bytes: PDF.length, created_at: iso(at), ats_score: score, ats_kind: 'ats-hound', ats_detail_json: JSON.stringify({ matched: ['sql'], pages: 2 }), ats_missing_json: '["looker"]', cover_letter_text: 'Dear team, this is ' + customer + '.',
    made_json: look && JSON.stringify({ by: 'tool', app: 'made-up', template: { id: look, name: LOOKS[look] ?? look }, own: 0, values: { 'resume.sections.skills.l': 'Strengths' }, ...made }) });
  add('role_adverts', { match_id: match, body: 'We look for a data analyst in Dublin who writes clear reports.\n\nWhat you do: build dashboards in Power BI, write SQL and explain numbers to the shops.', agent: 'pc-made-up', read_at: iso(at) });
  if (words) add('cv_papers', { version_id: cv, candidate_id: customer, source_text: SOURCE('Mark-of-' + customer), gains_json: '[]', weak_json: '[]', updated_at: iso(at) });
  put('UPDATE matches SET review_cv_id = ? WHERE id = ?', cv, match);
  put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, ?2, 'ready-to-decide', ?3, ?3) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state", match, customer, iso(at));
  files.set('candidate-cvs/' + cv, PDF);
  return { match, cv, customer };
}
const FORMATS = (id) => '/api/staff/candidates/' + id + '/formats', LAYOUT = (id) => '/api/staff/cvs/' + id + '/layout', DECIDE = (id) => '/api/staff/apply-queue/' + id + '/decide';
const settingsOf = (id) => JSON.parse(row('SELECT settings_json AS json FROM engine_settings WHERE candidate_id = ?', id)?.json ?? '{}');
const choose = async (id, change, status = 200, who = 'owner') => call(FORMATS(id), { method: 'PUT', who, data: { version: (await call(FORMATS(id))).version, ...change } }, status);
const decide = (role, more = {}, status = 200, who = 'owner') => call(DECIDE(role.match), { who, data: { decision: 'approve', cv: role.cv, ...more } }, status);
const now_ = (role) => ({ ...row('SELECT m.decision, m.review_cv_id AS cv, q.state, q.decided_by AS who, v.made_json AS made, v.filename FROM matches m JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.id = ?', role.match) });
const versions = (role) => rows('SELECT id FROM application_cv_versions WHERE match_id = ? ORDER BY created_at, rowid', role.match).map(({ id }) => id);
const template = (name, values, customer = null) => call('/api/staff/cv-templates', { data: { name, values, customer } }, 201).then((answer) => (answer.template ?? answer).id);

// ---------- The choice ----------
{
  const role = waiting('c1'), first = await call(FORMATS('c1'));
  assert.deepEqual([first.on, first.places, first.customer, first.cv.id, first.looks.map((look) => look.id)], [false, ['recruiter'], { id: 'c1', name: NAMES[0] }, role.cv, Object.keys(LOOKS)]);
  assert(first.page.source.includes('Mark-of-c1') && first.page.contact.includes('nora@example.com'), 'the pictures show the words of this customer');
  assert(count.calls <= 6, 'a few reads: ' + count.calls);
  // The rest of this check is about customers whose team has another look as its standard.
  await call('/api/staff/engine/defaults', { method: 'PUT', data: { version: (await call('/api/staff/engine/defaults')).version, change: { customer: { 'resume.template': 'gradharbour' } } } });
  const before = settingsOf('c1'), chosen = await choose('c1', { on: true, places: ['gradharbour', 'modern', 'recruiter'] }, 200, 'admin');
  assert.deepEqual([chosen.on, chosen.places], [true, ['gradharbour', 'modern', 'recruiter']]);
  assert.deepEqual(settingsOf('c1'), { ...before, 'gh.formats': true, 'gh.format_2': 'modern', 'gh.format_3': 'recruiter' }, 'number 1 stays what it was: the template for everybody');
  assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Changed the engine settings' AND subject_id = 'c1'").n, 1);
  // Another order, one less, and off: the choice stays for the next time.
  assert.deepEqual((await choose('c1', { places: ['modern', 'gradharbour', 'recruiter'] })).places, ['modern', 'gradharbour', 'recruiter']);
  assert.equal(settingsOf('c1')['resume.template'], 'modern');
  assert.deepEqual((await choose('c1', { places: ['modern', 'recruiter'] })).places, ['modern', 'recruiter']);
  assert.deepEqual([(await choose('c1', { on: false })).places, settingsOf('c1')['gh.formats']], [['modern', 'recruiter'], false]);
  await choose('c1', { on: true, places: ['gradharbour', 'modern', 'recruiter'] });
  // Nothing half done, and nothing that is not in the list.
  const kept = settingsOf('c1');
  for (const [change, why] of [[{ places: ['modern', 'modern'] }, /same look/], [{ places: ['classic', 'none'] }, /from the list/], [{ places: ['classic', 'modern', 'compact', 'recruiter'] }, /one to three/i], [{ places: [] }, /one to three/i], [{ places: ['toString'] }, /from the list/], [{ on: 'yes' }, /true or false/], [{}, /true or false/]])
    assert.match((await choose('c1', change, 422)).error, why, JSON.stringify(change));
  const old = await call(FORMATS('c1'), { method: 'PUT', data: { version: first.version, places: ['compact'] } }, 409);
  assert.deepEqual([old.code, old.current.places], ['changed', ['gradharbour', 'modern', 'recruiter']], 'somebody else was first');
  await call(FORMATS('c1'), { method: 'PUT', data: { places: ['compact'] } }, 422);
  assert.deepEqual(settingsOf('c1'), kept);
  // The settings page takes the same, and does not put one look in two places either.
  const engine = await call('/api/staff/candidates/c1/engine');
  assert.deepEqual([engine.settings['gh.formats'], engine.settings['gh.format_2'], engine.settings['gh.format_3']], [true, 'modern', 'recruiter']);
  assert.match((await call('/api/staff/candidates/c1/engine', { method: 'PUT', data: { version: engine.version, change: { settings: { 'gh.format_3': 'modern' } } } }, 409)).error, /same look/);
  for (const [who, status] of [['desk', 403], [null, 401], ['nora', 403]]) for (const method of ['GET', 'PUT']) { const response = await worker.fetch(new Request(origin + FORMATS('c1'), { method, headers: { origin, 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.251', ...(who ? as(who) : {}) }, body: method === 'PUT' ? '{"on":false}' : undefined }), env); assert([status, 401, 403, 404].includes(response.status), who + ' ' + response.status); assert(!(await response.text()).includes('Mark-of')); }
  await call(FORMATS('nobody'), {}, 404);
  await call(FORMATS('c1'), { method: 'DELETE' }, 405);
  assert.deepEqual(settingsOf('c1'), kept);
  console.log('Passed the choice: a switch, three places in their order, no look twice, one press after the other, for owners and admins.');
}

// ---------- Templates of ours in the places ----------
let shared, theirs;
{
  shared = await template('Harbour blue', { 'resume.layout': 'role', 'resume.color': '1F3864' });
  theirs = await template('Only for Theo', { 'resume.layout': 'company' }, 'c2');
  assert.match((await choose('c1', { places: ['gradharbour', theirs] }, 409)).error, /belongs to one customer/);
  assert.deepEqual((await choose('c2', { on: true, places: ['classic', theirs, shared] })).places, ['classic', theirs, shared]);
  const looks = (await call(FORMATS('c2'))).looks;
  assert.deepEqual(looks.filter((look) => look.own).map((look) => look.name), ['Only for Theo']);
  assert(!JSON.stringify(await call(FORMATS('c1'))).includes('Only for Theo'), 'nobody sees the template of another customer');
  // Archived: whoever has it may still move it, nobody else takes it. In use it is not deleted, in any of the places.
  const rowOf = (id) => row('SELECT version, archived_at AS away FROM cv_templates WHERE id = ?', id);
  for (const id of [shared, theirs]) assert.match((await call('/api/staff/cv-templates/' + id + '/delete', { data: { version: rowOf(id).version } }, 409)).error, /in use/);
  put('UPDATE cv_templates SET archived_at = ? WHERE id = ?', iso(-1), shared);
  assert.deepEqual((await choose('c2', { places: [shared, 'classic', theirs] })).places, [shared, 'classic', theirs]);
  assert.match((await choose('c3', { places: ['classic', shared] }, 409)).error, /archived/);
  put('UPDATE cv_templates SET archived_at = NULL WHERE id = ?', shared);
  // Gone or somebody else's: as if nobody had chosen it, and the places close up. No page breaks.
  put("UPDATE engine_settings SET settings_json = json_set(settings_json, '$.\"resume.template\"', 'classic', '$.\"gh.format_2\"', 'own-00000000-0000-0000-0000-000000000000', '$.\"gh.format_3\"', ?) WHERE candidate_id = 'c2'", shared);
  assert.deepEqual((await call(FORMATS('c2'))).places, ['classic', shared]);
  put("UPDATE engine_settings SET settings_json = json_set(settings_json, '$.\"gh.formats\"', json('true'), '$.\"gh.format_2\"', ?) WHERE candidate_id = 'c3'", theirs);
  assert.deepEqual((await call(FORMATS('c3'))).places, ['gradharbour']);
  const role = waiting('c3');
  assert.equal((await call(LAYOUT(role.cv))).formats, undefined, 'one format is left, so there is nothing to choose');
  await call('/api/staff/app');
  await choose('c2', { places: ['classic', theirs, shared] });
  // The tool gets no id of ours: it writes in number 1, and the other formats are drawn here.
  const { settings } = (await call('/api/staff/candidates/c2/engine'));
  assert.deepEqual([settings['gh.format_2'], settings['gh.format_3']], [theirs, shared]);
  put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(), role.match);
  console.log('Passed the templates: of this customer only, an archived one keeps its place, and one that is gone breaks nothing.');
}

// ---------- What a CV can be read in ----------
const NONE = 'none of these is there', cards = async (id) => Object.values((await call('/api/staff/app/rooms?customer=' + id)).rooms).flatMap((room) => room.cards);
{
  const places = ['gradharbour', 'modern', shared], role = waiting('c4'), blank = waiting('c4', 'gradharbour', { words: false }), other = waiting('c5');
  assert.equal((await call(LAYOUT(role.cv))).formats, undefined, 'one format while the switch is off');
  assert.equal((await call('/api/staff/cvs/' + role.cv)).formats, undefined);
  await call('/api/staff/app');
  const few = count.calls;
  await choose('c4', { on: true, places });
  const view = await call(LAYOUT(role.cv)), looks = (await call(FORMATS('c4'))).looks;
  assert.deepEqual([view.formats.files, view.formats.list.map(({ id, name }) => [id, name])], ['gradharbour', [['gradharbour', 'GradHarbour'], ['modern', 'Modern'], [shared, 'Harbour blue']]]);
  for (const { id, layout, mark } of view.formats.list) { assert.deepEqual(layout, looks.find((look) => look.id === id).layout, 'the reader draws what the picture shows'); assert.match(mark, /^[0-9a-f]{12}$/); }
  assert.equal(new Set(view.formats.list.map(({ mark }) => mark)).size, 3);
  await call(LAYOUT(role.cv));
  assert(count.calls <= 6, 'a few reads: ' + count.calls);
  // The pages know the names before they ask for the words, so nothing on them moves.
  const names = view.formats.list.map(({ id, name }) => ({ id, name })), board = await call('/api/staff/app');
  assert(count.calls <= few + 1, 'one question more: ' + few + ' ' + count.calls);
  const turn = (id) => board.turn.find((one) => one.id === id.match), who = (id) => board.customers.find((one) => one.id === id).cv;
  assert.deepEqual([who('c4').formats, who('c5').formats, turn(role).look, turn(blank).look ?? NONE, turn(other).look ?? NONE], [names, undefined, 'gradharbour', NONE, NONE], 'a CV whose words were not kept has the one format it came with');
  assert.deepEqual((await call('/api/staff/cvs/' + role.cv)).formats, { files: 'gradharbour', list: names });
  assert.equal((await call('/api/staff/cvs/' + blank.cv)).formats, undefined);
  assert.match((await call(LAYOUT(blank.cv), {}, 409)).error, /words/);
  const list = (await call('/api/staff/app/list?what=decide')).roles;
  assert.deepEqual([role, blank, other].map(({ match }) => list.find((one) => one.id === match).look ?? NONE), ['gradharbour', NONE, NONE]);
  assert.deepEqual((await cards('c4')).filter((card) => [role.match, blank.match].includes(card.id)).map((card) => card.look ?? NONE).sort(), ['gradharbour', NONE]);
  // Its own layout or nobody knows: the files are none of the three. Decided or replaced: nothing to choose any more.
  for (const [made, look] of [[{ layout: { ...looks[0].layout, top: 3 } }, ''], [{}, '']]) { const one = waiting('c4', made.layout ? 'classic' : null, { made }); assert.equal((await call(LAYOUT(one.cv))).formats.files, look); assert.equal((await call('/api/staff/cvs/' + one.cv)).formats.files, look); put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(), one.match); assert.equal((await call(LAYOUT(one.cv))).formats, undefined, 'closed'); }
  for (const id of [blank, other]) put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(), id.match);
  await choose('c4', { on: false });
  assert.equal((await call(LAYOUT(role.cv))).formats, undefined);
  assert.equal((await call('/api/staff/app')).customers.find((one) => one.id === 'c4').cv.formats, undefined);
  await choose('c4', { on: true });
  console.log('Passed the reading: the formats of a CV that waits with their exact layouts, and one format for an older CV and with the switch off.');
}

// ---------- Approve, without anything to print ----------
{
  const [role] = rows("SELECT m.id AS match, m.review_cv_id AS cv FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = 'c4' AND m.closed_at IS NULL AND m.review_cv_id LIKE 'cv-%' AND q.state = 'ready-to-decide'"), foreign = waiting('c5'), before = files.size;
  const list = (await call(LAYOUT(role.cv))).formats.list, mark = Object.fromEntries(list.map((one) => [one.id, one.mark]));
  for (const [more, status, why] of [[{ cv: undefined, format: 'modern' }, 422, /Send cv/], [{ format: 7 }, 422, /Send cv/], [{ mark: {} }, 422, /Send cv/], [{ cv: foreign.cv, format: 'modern' }, 409, /CV changed/], [{ cv: foreign.cv }, 409, /CV changed/], [{ format: 'compact' }, 409, /not one of this customer/], [{ format: theirs }, 409, /not one of this customer/],
    [{ format: 'modern', mark: mark.gradharbour }, 409, /was changed a moment ago/]]) assert.match((await decide(role, more, status)).error, why, JSON.stringify(more));
  const later = await decide(role, { format: 'modern', mark: mark.modern }, 409);
  assert.deepEqual([later.code, /Nothing was approved/.test(later.error)], ['later', true], 'no browser to print with');
  assert.deepEqual([now_(role).decision, now_(role).state, versions(role), files.size, row('SELECT COUNT(*) AS n FROM cv_cleanup').n], ['pending', 'ready-to-decide', [role.cv], before, 0], 'nothing half done');
  // The files have this look already: approved as they are, and pressed twice is once.
  assert.equal((await decide(role, { format: 'gradharbour', mark: mark.gradharbour })).already, undefined);
  assert.deepEqual([now_(role).decision, now_(role).state, now_(role).who, versions(role)], ['approved', 'ready-to-apply', 'owner@example.com', [role.cv]]);
  assert.equal((await decide(role, { format: 'gradharbour' })).already, true);
  assert.match((await decide(role, { format: 'modern' }, 409)).error, /another format/, 'somebody else took the other one');
  // A page from before the formats, and a customer without the switch: as ever.
  assert.equal((await call(DECIDE(foreign.match), { data: { decision: 'approve' } })).match.decision, 'approved');
  const off = waiting('c5');
  assert.match((await decide(off, { format: 'modern' }, 409)).error, /not one of this customer/);
  await decide(off, { format: 'gradharbour' });
  assert.deepEqual([now_(off).decision, versions(off)], ['approved', [off.cv]]);
  console.log('Passed the approval of the files as they are, and nothing for a wrong look, a wrong CV, another customer or without a printer.');
}

// ---------- By itself ----------
{
  const door = (id, pass) => call('/api/staff/app/rooms', { method: 'PUT', data: { customers: [id], pass } });
  await choose('c6', { on: true, places: ['modern', 'gradharbour', 'recruiter'] });
  const first = waiting('c6', 'modern'), second = waiting('c6', 'gradharbour', { score: 99 }), own = waiting('c6', 'classic', { made: { layout: { top: 3 } } }), older = waiting('c6', null, { words: false }), else_ = waiting('c6', 'compact', { words: false });
  const waits = async (role) => (await cards('c6')).find((card) => card.id === role.match)?.waits ?? NONE;
  assert.deepEqual([await waits(first), await waits(second), await waits(own), await waits(older), await waits(else_)], [NONE, 'format', NONE, NONE, 'format'], 'the card says why it stays');
  assert.equal((await door('c6', 'auto')).passed, 3);
  assert.deepEqual([first, second, own, older, else_].map((role) => now_(role).decision), ['approved', 'pending', 'approved', 'approved', 'pending'], 'number 1, and what a person laid out or nobody wrote down');
  assert.deepEqual([now_(first).cv, versions(first)], [first.cv, [first.cv]]);
  // A better CV in another look does not take the place of number 1, however many there are.
  await choose('c6', { places: ['gradharbour', 'modern', 'recruiter'] });
  await door('c6', 'auto');
  assert.deepEqual([now_(second).decision, now_(else_).decision], ['approved', 'pending'], 'number 1 is another one now');
  await choose('c6', { on: false });
  assert.equal(await waits(else_), NONE);
  await door('c6', 'auto');
  assert.equal(now_(else_).decision, 'approved', 'off: as ever');
  await choose('c6', { on: true });
  console.log('Passed the door: by itself only number 1 goes, the others wait and say why, and with the switch off everything is as before.');
}

// ---------- Every word in every file ----------
function unzip(bytes) {
  const out = {}, end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  for (let at = bytes.readUInt32LE(end + 16), left = bytes.readUInt16LE(end + 10); left; left -= 1) {
    const [method, packed, name, extra, note, place] = [bytes.readUInt16LE(at + 10), bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30), bytes.readUInt16LE(at + 32), bytes.readUInt32LE(at + 42)];
    const from = place + 30 + bytes.readUInt16LE(place + 26) + bytes.readUInt16LE(place + 28), body = bytes.subarray(from, from + packed);
    out[bytes.subarray(at + 46, at + 46 + name).toString()] = (method ? inflateRawSync(body) : body).toString('utf8');
    at += 46 + name + extra + note;
  }
  return out;
}
const wordText = (bytes) => unzip(bytes)['word/document.xml'].replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');
const squeezed = (text) => text.replace(/[\s•–|]+/g, '').toLowerCase();
const wordKept = (id) => [...files].find(([key, body]) => key.includes(id) && body.subarray(0, 2).toString() === 'PK')?.[1];
// Every word of the CV of this customer, read from its words and not from what draws it: contact line, headings, employers, places and dates included.
function complete(bytes, customer, page, layout) {
  const text = squeezed(wordText(bytes)), said = SOURCE('Mark-of-' + customer).replace(/^Headline: /m, '').replace(/^#+ /gm, '').replace(/^- /gm, '').replaceAll('**', '').replace('Key Skills', 'Strengths');
  for (const word of [nameOf(customer), page.contact, said].join(' ').split(/[\s|]+/).filter(Boolean)) assert(text.includes(squeezed(word)), customer + ' lost "' + word + '"');
  assert.equal(text, squeezed(cvDraw(page, layout).map((line) => line.runs.map((run) => run.x).join('') + (line.right || '')).join('')), 'each word once, in its order');
  for (const { id } of people) if (id !== customer) assert(!text.includes('mark-of-' + id), 'a word of ' + id + ' in the CV of ' + customer);
}
{
  await choose('c7', { on: true, places: ['classic', 'modern', 'compact'] });
  const role = waiting('c7', 'classic'), view = await call(LAYOUT(role.cv)), all = (await call(FORMATS('c7'))).looks;
  assert.deepEqual(all.map((look) => look.id), [...Object.keys(LOOKS), shared]);
  for (const { id, layout } of all) {
    const response = await worker.fetch(new Request(origin + '/api/staff/cvs/' + role.cv + '/files/word', { method: 'POST', headers: { origin, ...as('owner'), 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.250' }, body: JSON.stringify({ layout }) }), env);
    assert.equal(response.status, 200, id);
    complete(Buffer.from(await response.arrayBuffer()), 'c7', view.page, layout);
  }
  put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(), role.match);
  console.log('Passed the files: every word of the CV in the Word file of the five looks and of a template of ours.');
}

// ---------- A real Chrome: it prints the PDF, and later it shows the pages ----------
const browser = await openBrowser('CV formats', { worker, env, people: { owner: as('owner'), admin: as('admin') } });
if (!browser) { console.log('No Chrome here: the approval of another look and the pages were not checked.'); process.exit(0); }
try {
  const printer = browser.binding(), started = () => printer.started;
  env.BROWSER = printer;
  const pressed = async (role, more, who = 'owner') => { const response = await worker.fetch(new Request(origin + DECIDE(role.match), { method: 'POST', headers: { origin, ...as(who), 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.249' }, body: JSON.stringify({ decision: 'approve', cv: role.cv, ...more }) }), env, { waitUntil() {} }); return { status: response.status, ...await response.json() }; };
  const lines = (role) => rows("SELECT action FROM staff_activity WHERE subject_id IN (?1, ?2, ?3) AND occurred_at > ?4 ORDER BY id", role.customer, role.match, now_(role).cv, iso(-0.01)).map(({ action }) => action);

  // ---------- Approve in another look ----------
  {
    const role = waiting('c7', 'classic'), { page, formats } = await call(LAYOUT(role.cv)), wanted = formats.list[1], before = files.size;
    const answer = await decide(role, { format: 'modern', mark: wanted.mark }, 200, 'admin'), after = now_(role), made = JSON.parse(after.made), v = row('SELECT * FROM application_cv_versions WHERE id = ?', after.cv), papers = row('SELECT * FROM cv_papers WHERE version_id = ?', after.cv);
    assert(count.calls <= 30, 'questions: ' + count.calls);
    assert.deepEqual([answer.match.decision, answer.match.reviewCvId, answer.already, after.decision, after.state, after.who], ['approved', after.cv, undefined, 'approved', 'ready-to-apply', 'admin@example.com']);
    assert.deepEqual([versions(role), made.template, made.from, made.layout, made.app], [[role.cv, after.cv], { id: 'modern', name: 'Modern' }, role.cv, undefined, 'made-up'], 'one version more, and it says what it is');
    assert.deepEqual([papers.source_text, v.ats_score, v.ats_kind, v.ats_missing_json, v.cover_letter_text, v.filename, v.files_checked], [SOURCE('Mark-of-c7'), 90, 'ats-hound', '["looker"]', 'Dear team, this is c7.', after.filename, 1], 'the words, the score and the letter are those that were read');
    assert.equal(made.values['resume.sections.skills.l'], 'Strengths', 'the names of the sections are those of the CV, not of the look');
    complete(wordKept(after.cv), 'c7', page, wanted.layout);
    const pdf = files.get('candidate-cvs/' + after.cv);
    assert(pdf.toString('latin1').startsWith('%PDF-') && pdf.toString('latin1').includes('/Type /Page'));
    assert.equal(files.size, before + 2, 'a PDF and a Word file');
    assert(['Tailored CV added', 'ApplyJet team approved a role'].every((action) => lines(role).includes(action)), lines(role).join());
    // The numbers of written CVs count its words once, and the list of a day names the role once.
    const board = (await call('/api/staff/app')).customers.find((one) => one.id === 'c7').cv, written = (await call('/api/staff/app/list?what=written&customer=c7')).roles.filter((one) => one.id === role.match);
    assert.deepEqual([board.today, written.length], [rows("SELECT id FROM application_cv_versions WHERE candidate_id = 'c7' AND id LIKE 'cv-%'").length, 1]);
    // Pressed again on the same page: once. In another look: somebody was first. The version before it stays, and nothing new comes from it.
    const prints = started();
    assert.equal((await decide(role, { format: 'modern', mark: wanted.mark })).already, true);
    assert.match((await decide(role, { format: 'compact' }, 409)).error, /another format/);
    assert.match((await decide(role, {}, 409)).error, /another format/);
    assert.deepEqual([versions(role).length, started()], [2, prints]);
    assert.equal((await call(LAYOUT(after.cv))).formats, undefined);
    // Its layout is changed by hand later: that is a CV of its own, and no format of another one any more.
    const { cv } = await call(LAYOUT(after.cv), { data: { layout: { ...wanted.layout, top: 3 }, takeBack: true } }, 201), own = JSON.parse(row('SELECT made_json AS made FROM application_cv_versions WHERE id = ?', cv.id).made);
    assert.deepEqual([own.from, own.layout.top, own.template.id], [undefined, 3, 'modern']);
    console.log('Passed the approval in another look: one version with every word, approved in the same step, and once however often it is pressed.');
  }

  // ---------- Two people at the same moment, and somebody who decides while the files are made ----------
  {
    const kept = (role) => [...files.keys()].filter((key) => key.includes(now_(role).cv)).length;
    for (const [one, two] of [['modern', 'compact'], ['modern', 'modern'], ['modern', 'classic']]) {
      const role = waiting('c7', 'classic'), before = files.size, answers = await Promise.all([pressed(role, { format: one }), pressed(role, { format: two }, 'admin')]), won = answers.filter((answer) => answer.status === 200 && !answer.already), made = JSON.parse(now_(role).made);
      assert.equal(won.length, 1, one + ' and ' + two + ': one of them ' + JSON.stringify(answers.map(({ status, error, already }) => ({ status, error, already }))));
      const lost = answers.find((answer) => answer !== won[0]);
      if (one === two) assert.deepEqual([lost.status, lost.already], [200, true]); else assert.deepEqual([lost.status, /another format/.test(lost.error)], [409, true], JSON.stringify(lost));
      assert.equal(made.template.id, won[0] === answers[0] ? one : two, 'what was approved is what the winner read');
      assert.equal(now_(role).who, won[0] === answers[0] ? 'owner@example.com' : 'admin@example.com');
      assert.deepEqual([versions(role).length, files.size - before, row('SELECT COUNT(*) AS n FROM cv_cleanup').n], made.template.id === 'classic' ? [1, 0, 0] : [2, kept(role), 0], 'nothing is left of the slower one');
      assert.equal(row("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet team approved a role' AND details LIKE ?", '%' + role.match + '%').n <= 1, true);
    }
    // While the PDF is made: declined, closed, a new version came, or the switch of the customer went off.
    const during = async (does, status, why) => {
      const role = waiting('c7', 'classic'), before = files.size;
      env.BROWSER = { fetch: async (address, options = {}) => { if (options.method === 'POST') await does(role); return printer.fetch(address, options); } };
      const answer = await pressed(role, { format: 'modern' });
      env.BROWSER = printer;
      assert.deepEqual([answer.status, why.test(answer.error)], [status, true], JSON.stringify(answer).slice(0, 300));
      assert.notEqual(now_(role).decision, 'approved');
      return [versions(role).length, files.size - before, row('SELECT COUNT(*) AS n FROM cv_cleanup').n];
    };
    assert.deepEqual(await during((role) => call(DECIDE(role.match), { who: 'admin', data: { decision: 'decline', reason: 'field' } }), 409, /already been recorded/), [1, 0, 0]);
    assert.deepEqual(await during((role) => put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(), role.match), 409, /closed before we applied/), [1, 0, 0]);
    assert.deepEqual(await during((role) => { add('application_cv_versions', { id: 'new-' + role.cv, candidate_id: 'c7', match_id: role.match, filename: 'new.pdf', bytes: 9, created_at: iso(), ats_score: 95, ats_kind: 'ats-hound' }); put('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'new-' + role.cv, role.match); }, 409, /CV changed/), [2, 0, 0]);
    // The printer is busy: the same press works a moment later. Its time is used up: that is said, and the files as they are can still be approved.
    const role = waiting('c7', 'classic'), says = (words) => { env.BROWSER = { fetch: async () => new Response(words, { status: 429 }) }; };
    says('Browser time limit exceeded for today');
    const no = await pressed(role, { format: 'modern' });
    assert.deepEqual([no.status, no.code, /used up for today.*Nothing was approved/.test(no.error)], [409, undefined, true]);
    env.BROWSER = printer;
    assert.equal(now_(role).decision, 'pending');
    assert.equal((await pressed(role, { format: 'modern' })).status, 200);
    console.log('Passed two people at once: one look is approved, the slower one is told, and nothing half made stays behind.');
  }

  // ---------- Eight customers side by side, each with other formats ----------
  {
    const ids = Object.keys(LOOKS), plan = people.map(({ id }, n) => ({ id, places: id === 'c2' ? ['classic', theirs, shared] : [ids[n % 5], n % 2 ? shared : ids[(n + 1) % 5], ids[(n + 2) % 5]] }));
    for (const { id, places } of plan) await choose(id, { on: true, places });
    const work = await Promise.all(plan.map(async (one) => { const role = waiting(one.id, one.places[0]), view = await (await worker.fetch(new Request(origin + LAYOUT(role.cv), { headers: { origin, ...as('owner'), 'CF-Connecting-IP': '192.0.2.248' } }), env)).json(); return { ...one, role, view }; }));
    for (const { id, places, view } of work) assert.deepEqual([view.formats.list.map((look) => look.id), view.page.source.includes('Mark-of-' + id)], [places, true]);
    // The look of one customer on the CV of another, and the CV of another role: refused, all of them at once.
    const wrong = await Promise.all(work.flatMap((one, n) => { const next = work[(n + 1) % work.length], foreign = next.places.find((look) => !one.places.includes(look)); return [pressed(one.role, { format: foreign ?? 'nothing' }), pressed({ match: one.role.match, cv: next.role.cv }, { format: next.places[1] })]; }));
    assert.deepEqual(wrong.map((answer) => answer.status), wrong.map(() => 409));
    assert(work.every(({ role }) => now_(role).decision === 'pending'));
    const answers = await Promise.all(work.map(({ role, view }, n) => pressed(role, { format: view.formats.list[1].id, mark: view.formats.list[1].mark }, n % 2 ? 'admin' : 'owner')));
    for (const [n, { id, places, role, view }] of work.entries()) {
      const after = now_(role), made = JSON.parse(after.made), pdf = [...files].find(([key, body]) => key.includes(after.cv) && body.subarray(0, 5).toString() === '%PDF-')[1].toString('latin1');
      assert.equal(answers[n].status, 200, JSON.stringify(answers[n]).slice(0, 200));
      assert.deepEqual([after.decision, made.template.id, made.from, versions(role).length], ['approved', places[1], role.cv, 2]);
      assert.equal(row('SELECT candidate_id AS id FROM application_cv_versions WHERE id = ?', after.cv).id, id);
      complete(wordKept(after.cv), id, view.page, view.formats.list[1].layout);
      assert(pdf.includes('/Author <FEFF' + [...nameOf(id)].map((sign) => sign.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()).join('') + '>'), 'the PDF is of ' + nameOf(id));
    }
    console.log('Passed eight customers side by side: each CV in its own look with its own words, and no look of another customer.');
  }

  // ---------- The pages: every customer has their own three formats from the part before ----------
  const chosen = Object.fromEntries(await Promise.all(people.map(async ({ id }) => [id, (await (await worker.fetch(new Request(origin + FORMATS(id), { headers: { origin, ...as('owner'), 'CF-Connecting-IP': '192.0.2.247' } }), env)).json())]))), titles = (id, places = chosen[id].places) => places.map((look, n) => n + 1 + ' ' + chosen[id].looks.find((one) => one.id === look).name);
  put("UPDATE matches SET closed_at = ? WHERE closed_at IS NULL AND id IN (SELECT match_id FROM applydesk_queue WHERE state = 'ready-to-decide')", iso());
  // A CV that waits with real pages in its first format, printed as the site prints them.
  const printed = async (id, more = {}) => {
    const role = waiting(id, chosen[id].places[0], more), layout = chosen[id].looks.find((one) => one.id === chosen[id].places[0]).layout;
    const answer = await worker.fetch(new Request(origin + '/api/staff/cvs/' + role.cv + '/files/pdf', { method: 'POST', headers: { origin, ...as('owner'), 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.246' }, body: JSON.stringify({ layout }) }), env, { waitUntil() {} });
    assert.equal(answer.status, 200);
    const pages = Buffer.from(await answer.arrayBuffer());
    files.set('candidate-cvs/' + role.cv, pages);
    put('UPDATE application_cv_versions SET bytes = ? WHERE id = ?', pages.length, role.cv);
    return role;
  };
  SIZES.small = [360, 740, 'light', true];
  const seen = [], open = async (who, path, size = 'computer') => { const [width, height, theme, phone] = SIZES[size], page = await browser.open(who, path, { width, height, theme, phone }); seen.push(page); await page.quiet(); return page; };
  // What a person sees of the formats: their names, the one that is pressed, the words of the drawn pages, and where everything stands. root: the window or the panel they are in.
  const reading = (page, root, sheet) => page.run(`(() => {
    const at = document.querySelector(${JSON.stringify(root)}), buttons = [...at.querySelectorAll('.cvf-row button')], place = (node) => { const one = node.getBoundingClientRect(); return [one.x, one.y, one.width, one.height].map(Math.round).join(' '); };
    const box = [...at.querySelectorAll('.cvf-pages, .cvf-place > *')].find((one) => !one.hidden), scrolls = box.matches('.cvf-pages') ? box.parentElement : box;
    return { names: buttons.map((one) => one.innerText.replace(/\\s+/g, ' ').trim()), on: buttons.map((one, n) => one.getAttribute('aria-pressed') === 'true' ? n + 1 : 0).filter(Boolean).join(), drawn: box.querySelector('.cvl-sheets')?.shadowRoot.textContent ?? '', paper: Boolean(box.querySelector('canvas')),
      high: Math.round(scrolls.scrollTop), most: scrolls.scrollHeight - scrolls.clientHeight, stands: [scrolls, ...at.querySelectorAll('.cvf-row, .cvf-row button, ' + ${JSON.stringify(sheet)})].map(place).join(' | '), least: Math.min(...buttons.map((one) => one.offsetHeight)), cut: buttons.filter((one) => one.scrollWidth > one.clientWidth + 1).length };
  })()`);
  // Every size, light and dark, with that part of the page in sight.
  // known: what stood out in that window before.
  const EVERY = ['computer', 'dark', 'tablet', 'phone', 'small'], show = async (page, name, css, sizes, known = /^$/) => {
    for (const size of sizes) { await look(page, '', [], { after: size }); await page.run(`document.querySelector(${JSON.stringify(css)}).scrollIntoView({ block: 'center', behavior: 'instant' }); 1`); await look(page, name, [size], { within: css, after: size }).catch((error) => { if (!error.actual) throw error; assert.deepEqual(error.actual.filter((fault) => !known.test(fault)), []); }); }
    await look(page, '', []);
  };
  const said = (page) => page.run("document.querySelector('#app-toast:not([hidden])')?.textContent ?? ''"), marks = (text) => people.map(({ id }) => 'Mark-of-' + id).filter((mark) => text.includes(mark));

  // ---------- Choosing, in the app ----------
  {
    const id = 'c8', kept = () => { const one = settingsOf(id); return [one['gh.formats'], one['resume.template'], one['gh.format_2'], one['gh.format_3']]; };
    const role = await printed(id);
    await choose(id, { on: false, places: ['modern', 'gradharbour', 'recruiter'] });
    const page = await open('owner', '/staff/app#c/c8/cv'), saved = async (...wanted) => { await page.quiet(); assert.deepEqual(kept(), wanted); };
    const shows = () => page.run("[...document.querySelectorAll('#formats .format select')].map((one) => one.value)"), press = (...names) => page.run(`(() => { for (const name of ${JSON.stringify(names)}) document.querySelector('#formats [aria-label="' + name + '"]').click(); return [...document.querySelectorAll('#formats .format select')].map((one) => one.value); })()`);
    await page.sees('#formats', 'More than one CV format');
    assert.deepEqual(await shows(), [], 'off: one line');
    if (process.env.PICTURES) await look(page, 'app-card-off', ['computer', 'small']);
    // A press is seen at once, before any answer, and is saved behind it.
    assert.deepEqual(await press('More than one CV format'), ['modern', 'gradharbour', 'recruiter']);
    await saved(true, 'modern', 'gradharbour', 'recruiter');
    assert.deepEqual(await page.run("[...document.querySelectorAll('#formats button.look')].map((one) => [one.firstElementChild.shadowRoot.textContent.includes('Mark-of-c8'), Math.round(one.offsetHeight / one.offsetWidth * 100)])"), [[true, 141], [true, 141], [true, 141]], 'the first page of their own CV, whole');
    await page.pick('#formats [data-place="3"] select', 'classic');
    await saved(true, 'modern', 'gradharbour', 'classic');
    assert.deepEqual(await page.run("[...document.querySelector('#formats [data-place=\"3\"] select').options].filter((one) => one.disabled).map((one) => one.textContent)"), ['GradHarbour (number 2)', 'Modern (number 1)'], 'no look in two places');
    await page.click('#formats [aria-label="Move format 2 up"]');
    await saved(true, 'gradharbour', 'modern', 'classic');
    // Quick presses, one after the other: the last one counts, and none of them fails.
    browser.late('owner', 'PUT ' + FORMATS(id), 250);
    assert.deepEqual(await press('Move format 1 down', 'Move format 2 down'), ['modern', 'classic', 'gradharbour']);
    await saved(true, 'modern', 'classic', 'gradharbour');
    browser.late('owner', 'PUT ' + FORMATS(id), 0);
    assert.equal(await said(page), '');
    await show(page, 'app-card', '#formats', EVERY);
    // One less: the others close up. Another person was faster: that is said, and the card shows what counts.
    await page.pick('#formats [data-place="2"] select', '');
    await page.quiet();
    assert.deepEqual([await shows(), (await call(FORMATS(id))).places], [['modern', 'gradharbour', ''], ['modern', 'gradharbour']]);
    browser.late('owner', 'GET ' + FORMATS(id), 0);
    await choose(id, { places: ['compact', 'classic'] }, 200, 'admin');
    await press('Move format 1 down');
    await page.until(`[...document.querySelectorAll('#formats .format select')].map((one) => one.value).join() === ${JSON.stringify((await call(FORMATS(id))).places.concat('').join())}`, 'the card to show what counts');
    await page.click('#formats [data-place="1"] .look'); await page.sees('dialog[open] .look-large');
    assert(await page.run("document.querySelector('dialog[open] .look-large > *').clientWidth > 380"), 'large enough to read');
    await look(page, 'app-look-large', ['computer', 'phone']);
    await page.press('Escape'); await page.gone('dialog[open]');
    await press('More than one CV format');
    await page.quiet();
    assert.deepEqual([kept()[0], await shows()], [false, []]);
    put('UPDATE matches SET closed_at = ? WHERE id = ?', iso(), role.match);
    console.log('Passed the card in the app: the switch, the choice and the order, seen at once and saved one after the other.');
  }

  // ---------- Reading, in the app ----------
  {
    const one = await printed('c1', { score: 97 }), two = await printed('c1', { score: 96 }), page = await open('owner', '/staff/app#c/c1/cv'), other = await open('admin', '/staff/app#c/c1/cv');
    const read = (on, role) => on.click(`[aria-label="Read the CV for ${row('SELECT company FROM matches WHERE id = ?', role.match).company}"]`), now = () => reading(page, 'dialog[open]', 'footer, footer .btn');
    await read(page, one);
    await page.until("Boolean(document.querySelector('dialog[open] .cvf-pages canvas'))", 'the printed pages of number 1');
    await page.quiet();
    const first = await now();
    assert.deepEqual([first.names, first.on, first.high, first.cut], [titles('c1'), '1', 0, 0]);
    // The same place of the page in each of them, nothing beside the pages moves, nothing is asked and nothing is saved.
    await page.run("document.querySelector('dialog[open] .paper').scrollTop = 420; 1");
    const asked = page.requests.length;
    for (const key of [2, 3, 1, 2, 1, 3]) {
      await page.press(String(key));
      const at = await now();
      assert.deepEqual([at.on, at.high, at.stands, at.paper, marks(at.drawn)], [String(key), Math.min(420, at.most), first.stands, key === 1, key === 1 ? [] : ['Mark-of-c1']], 'format ' + key); // one with fewer pages ends sooner
    }
    await page.press('4');
    assert.equal((await now()).on, '3', 'there is no number 4');
    assert.deepEqual([page.requests.slice(asked).filter((what) => !/\/api\/staff\/(app|window)|staff-cv-font/.test(what)), versions(one), now_(one).decision], [[], [one.cv], 'pending']);
    await look(page, 'app-reader', EVERY);
    // Enter takes what is shown. The next CV is there at once, in its own first format, while the files are made.
    await page.press('2'); await page.press('Enter');
    await page.sees('dialog[open] h2', row('SELECT company FROM matches WHERE id = ?', two.match).company);
    await page.sees('#app-toast', 'Approved in ' + titles('c1')[1].slice(2));
    assert.deepEqual([now_(one).decision, JSON.parse(now_(one).made).template.id, versions(one).length, (await now()).on], ['approved', chosen.c1.places[1], 2, '1']);
    // Two people read the same CV and press at the same moment, each in another format.
    await read(other, two); await other.sees('dialog[open] .cvf-row button', titles('c1')[2].slice(2)); await Promise.all([page.quiet(), other.quiet()]);
    await page.press('2'); await other.press('3');
    await Promise.all([page.press('Enter'), other.press('Enter')]);
    await page.until("/^Approved in|another format/.test(document.getElementById('app-toast')?.textContent)", 'an answer for the one'); await other.until("/^Approved in|another format/.test(document.getElementById('app-toast')?.textContent)", 'an answer for the other');
    const heard = [await said(page), await said(other)], won = heard.findIndex((words) => words.startsWith('Approved in'));
    assert.deepEqual([heard.filter((words) => words.startsWith('Approved in')).length, JSON.parse(now_(two).made).template.id, versions(two).length], [1, chosen.c1.places[won + 1], 2], heard.join(' / '));
    console.log('Passed the reader in the app: a flip asks nothing, moves nothing and saves nothing, Enter takes what is shown, and of two people one is told.');
  }

  // ---------- Eight customers, one after the other ----------
  {
    const roles = [];
    for (const [n, { id }] of people.entries()) { if (id === 'c8') await choose(id, { on: true, places: chosen.c8.places }); roles.push(await printed(id, { score: 95 - n })); }
    const page = await open('owner', '/staff/app#c/c2/cv', 'phone'), met = [];
    await page.click(`[aria-label="Read the CV for ${row('SELECT company FROM matches WHERE id = ?', roles[1].match).company}"]`);
    for (let n = 0; n < people.length; n += 1) {
      await page.sees('dialog[open] .cvf-row button'); await page.quiet();
      const name = await page.run("document.querySelector('dialog[open] h2 .small').textContent"), { id } = people.find((one) => one.name === name), role = roles.find((one) => one.customer === id);
      await page.click('dialog[open] .cvf-row button', titles(id)[1].slice(2));
      await page.until("Boolean(document.querySelector('dialog[open] .cvf-pages:not([hidden]) .cvl-sheets'))", 'the drawn pages of ' + id);
      const at = await reading(page, 'dialog[open]', 'footer');
      assert.deepEqual([at.names, at.on, marks(at.drawn), at.least >= 38], [titles(id), '2', ['Mark-of-' + id], true], id);
      met.push(id);
      // Every second one goes out as it was printed, the others in number 2.
      if (n % 2) await page.click('dialog[open] .cvf-row button', titles(id)[0].slice(2));
      await page.click('dialog[open] footer .btn', 'Approve');
      role.wanted = chosen[id].places[n % 2 ? 0 : 1];
      if (n < people.length - 1) await page.until(`document.querySelector('dialog[open] h2 .small')?.textContent !== ${JSON.stringify(nameOf(id))}`, 'the next customer'); else await page.gone('dialog.wide[open]');
    }
    assert.deepEqual(met.toSorted(), people.map(({ id }) => id));
    for (const role of roles) {
      for (let left = 100; now_(role).decision !== 'approved' && left; left -= 1) await page.run('new Promise((done) => { setTimeout(done, 100); })'); // the files are made one after the other
      const made = JSON.parse(now_(role).made);
      assert.deepEqual([now_(role).decision, made.template.id], ['approved', role.wanted], role.customer);
      if (versions(role).length > 1) complete(wordKept(now_(role).cv), role.customer, chosen[role.customer].page, chosen[role.customer].looks.find((one) => one.id === role.wanted).layout);
    }
    console.log('Passed eight customers read one after the other on a phone: each with their own formats and words, and each approved in the one that was shown.');
  }
  // ---------- Operations: the Apply queue and the window of a customer ----------
  {
    const id = 'c3', one = await printed(id, { score: 94 }), two = await printed(id, { score: 93 }), names = titles(id);
    const page = await open('owner', '/staff#apply-queue?match=' + one.match), row_ = `.aq-row[data-match="${one.match}"]`, box = row_ + ' .cvf-place > :not([hidden])', now = () => reading(page, row_ + ' .cvp', '.cvp-side, .cvp-row');
    await page.sees(row_ + ' .cvf-row button', names[1].slice(2));
    await page.until(`Boolean(document.querySelector('${box} canvas'))`, 'the printed pages in the queue');
    await page.quiet();
    const first = await now();
    assert.deepEqual([first.names, first.on, first.cut], [names, '1', 0]);
    await page.run(`document.querySelector('${box}').scrollTop = 260; document.querySelector('${box}').focus({ preventScroll: true }); 1`);
    // With the keyboard in the pages, and by a press: as in the app.
    for (const n of [2, 3, 1, 3, 2]) {
      if (n === 3) await page.run(`document.querySelectorAll('${row_} .cvf-row button')[2].click(); document.querySelector('${box}').focus({ preventScroll: true }); 1`); else await page.press(String(n));
      const at = await now();
      assert.deepEqual([at.on, at.high, at.stands, at.paper, marks(at.drawn)], [String(n), Math.min(260, at.most), first.stands, n === 1, n === 1 ? [] : ['Mark-of-c3']], 'format ' + n + ' in the queue');
    }
    await show(page, 'ops-queue', row_ + ' .cvp-pages', EVERY);
    await page.click(row_ + ' button', 'Approve');
    for (let left = 100; now_(one).decision !== 'approved' && left; left -= 1) await page.run('new Promise((done) => { setTimeout(done, 100); })');
    assert.deepEqual([now_(one).decision, JSON.parse(now_(one).made).template.id, versions(one).length], ['approved', chosen[id].places[1], 2], 'Approve in the queue takes what is shown');

    // The window of the customer, tab CVs: the same choice beside the template, and the panel of a CV that waits.
    await page.goto('/staff#customers?customer=c3&tab=resume');
    await page.sees('.cvs-template:not([inert])', 'More than one CV format'); await page.quiet();
    const shows = () => page.run("[...document.querySelectorAll('.cvs-template select')].map((each) => each.value)"), kept = () => { const each = settingsOf(id); return [each['gh.formats'], each['resume.template'], each['gh.format_2'], each['gh.format_3']]; }, [a, b, c] = chosen[id].places;
    assert.deepEqual(await shows(), [a, b, c]);
    await show(page, 'ops-card', '.cvs-template', EVERY, /BUTTON\. (?:Overview|Pipeline|Timeline|Details|Services|CVs|Emails & reports|Account) stands out/); // the tabs of that window are a row that a finger moves
    await page.click('.cvs-template [aria-label="Move format 3 up"]'); await page.sees('.cvs-template [role=status]', 'Saved.');
    await page.until(`[...document.querySelectorAll('.cvs-template select')].map((each) => each.value).join() === '${[a, c, b].join()}'`, 'the new order'); await page.quiet();
    assert.deepEqual(kept(), [true, a, c, b]);
    await page.click('.cvs-template [aria-label="Move format 1 down"]'); await page.quiet();
    assert.deepEqual([kept(), await shows()], [[true, c, a, b], [c, a, b]], 'number 1 is the template of the next CVs');
    await page.pick('.cvs-template [data-place="3"] select', ''); await page.quiet();
    assert.deepEqual([(await call(FORMATS(id))).places, await shows()], [[c, a], [c, a, '']]);
    await page.click('.cvs-template .cvs-look'); await page.sees('dialog[open] .cvt-one'); await page.press('Escape'); await page.gone('dialog[open] .cvt-one');
    await page.click('.cvs-template input[type=checkbox]'); await page.quiet();
    assert.deepEqual([kept()[0], await shows()], [false, [c]], 'off: the template alone, as before');
    await page.click('.cvs-template input[type=checkbox]'); await page.quiet();
    await page.click('#cvs-list button', row('SELECT company FROM matches WHERE id = ?', two.match).company);
    await page.sees('.cvs-open .cvf-row button', '2 '); await page.quiet();
    const open_ = () => reading(page, '.cvs-open .cvp', '.cvp-row').then(({ names: all, on, paper, drawn }) => [all, on, paper, marks(drawn)]);
    assert.deepEqual(await open_(), [titles(id, [c, a]), '1', false, ['Mark-of-c3']], 'number 1 is drawn, though the files are in number 2');
    // Another choice counts for the CV that stands open too. Files in none of the formats keep a button of their own.
    await page.pick('.cvs-template [data-place="2"] select', b); await page.sees('.cvs-open .cvf-row button', 'As it is'); await page.quiet();
    assert.deepEqual(await open_(), [titles(id, [c, b]).concat('As it is'), '1', false, ['Mark-of-c3']]);
    await page.click('.cvs-open .cvf-row button', 'As it is'); await page.until("Boolean(document.querySelector('.cvs-open .cvf-place > :not([hidden]) canvas'))", 'the files as they are');
    if (process.env.PICTURES) await show(page, 'ops-panel', '.cvs-open .cvf-place', ['computer', 'phone'], /./);
    console.log('Passed Operations: the queue reads and approves in each format, nothing moves, and the window of the customer has the same choice.');
  }
  // ---------- That window while its answers are under way: the card of the formats stands above the list of the CVs, and the list has its place from its first picture on ----------
  {
    const id = 'c3', places = chosen[id].places, name = 'GET ' + FORMATS(id).replace('formats', ''), first = '#cvs-list [data-cv]', card = '.cvs-template', ready = `Boolean(document.querySelector('${card}:not([inert])'))`;
    // Every picture of the page, once it is painted: where the first CV stands in the tab, and whether the card still waited for its answer then.
    const WATCH = `globalThis.stood = []; (function look() { const one = document.querySelector('${first}'); if (one?.getClientRects().length) { const now = Math.round(one.getBoundingClientRect().top + one.closest('.cd-ws-body').scrollTop) + (document.querySelector('${card}[inert]') ? ' waits' : ' ready'); if (stood.at(-1) !== now) stood.push(now); } requestAnimationFrame(() => setTimeout(look)); })();`;
    let visit = 0;
    for (const size of ['phone', 'tablet', 'computer']) {
      const page = await open('owner', '/staff', size), goes = () => page.goto(`/staff?${visit += 1}#customers?customer=${id}&tab=resume`);
      await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
      for (const on of size === 'phone' ? [true, false] : [true]) {
        await choose(id, { on, places });
        for (const part of ['formats', 'engine']) {
          let stood = [];
          // The answer has to come after the list. A computer that is busy with other work gets more time for that.
          for (const ms of [500, 3000]) {
            browser.late('owner', name + part, ms);
            await goes(); await page.until(ready, 'the card'); await page.quiet();
            stood = await page.run('stood');
            if (stood[0].endsWith('waits')) break;
          }
          browser.late('owner', name + part);
          assert.match(stood.join(', '), /^(\d+) waits, \1 ready$/, `where the first CV stood, ${part} late, the switch ${on ? 'on' : 'off'}, ${size}`);
        }
        // No answer at all: the card says it in the place it has, and "Try again" brings what is missing.
        for (const [part, words] of size === 'phone' ? [['formats', 'Formats did not load.'], ['engine', 'The template did not load:']] : []) {
          browser.answer('owner', name + part, 503, { error: 'Try again in a moment.' });
          await goes(); await page.sees(card, words);
          browser.answer('owner', name + part);
          await page.click(card + ' button', 'Try again'); await page.sees(card, 'More than one CV format');
          await page.until(ready, 'the card after "Try again"'); await page.quiet();
          assert.equal(new Set((await page.run('stood')).map((one) => one.split(' ')[0])).size, 1, `${part} did not come, the switch ${on ? 'on' : 'off'}: the list stays where it is`);
        }
      }
      assert.deepEqual(page.problems.splice(0).filter((problem) => !/status of 503/.test(problem)), []); // only the answers that were not to come
      // A press in that time opens the CV it is meant for.
      if (size !== 'phone') continue;
      browser.late('owner', name + 'formats', 6000);
      await goes(); await page.sees(first);
      const company = await page.run(`document.querySelector('${first} .cvs-what span').textContent.split(' \u00b7 ')[0]`);
      await page.click(first);
      assert.equal(await page.run(ready), false, 'the press came before the answer');
      await page.sees('.cvs-open .cvp', company);
      browser.late('owner', name + 'formats');
    }
    console.log('Passed the list of the CVs under the card of the formats: it stands still on a phone, a tablet and a computer, however late the card gets its answer, and also when it gets none.');
  }
  for (const page of seen) assert.deepEqual(page.problems.filter((problem) => !/409|the server answered/i.test(problem)), []);
} finally { await browser.close(); }
