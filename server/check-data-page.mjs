// Operations > Database (server/data-page.mjs, server/data-kinds.mjs): what its routes answer and do, tried on every kind with the made-up site of
// scripts/data-world.mjs. That everything else on the site leaves out what was put away is check-data-shelf.mjs; the page in a browser is check-data-screens.mjs.
import assert from 'node:assert/strict';
import { WORDS, day, inside, iso, makeWorld } from '../scripts/data-world.mjs';

const { kinds: KINDS } = inside, names = Object.keys(KINDS), PLACES = { use: 'use', archived: 'arc', deleted: 'del' };
const can = (kind, act) => [true, 'churn', act].includes(KINDS[kind].shelf);
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);

const site = await makeWorld(['use', 'arc', 'del']), { call, row, rows, put, add, count } = site;
const get = (path, status, who) => call('/api/staff/data' + path, { who }, status), send = (path, data, status, who) => call('/api/staff/data/' + path, { data, who }, status);
const list = async (kind, more = '') => get(`/list?kind=${kind}${more}`), one = async (kind, id, status) => (await get(`/one?kind=${kind}&id=${encodeURIComponent(id)}`, status)).record;
// Where a record stands, and back to there. An account has its marks in tables of its own (server/accounts.mjs).
function marked(kind, id) {
  const k = KINDS[kind];
  if (!k.mark) return row(`SELECT shelf, shelf_at, shelf_by FROM ${k.table} WHERE ${k.id} = ?`, k.number ? Number(id) : id);
  const stands = row('SELECT standing, standing_at, standing_by FROM candidates WHERE id = ?', id), goes = row('SELECT requested_at, how, goes_on, by_email FROM service_deletion_requests WHERE candidate_id = ?', id);
  const [shelf, shelf_at, shelf_by] = goes ? ['deleted', goes.requested_at, goes.by_email] : stands.standing === 'churned' ? ['archived', stands.standing_at, stands.standing_by] : [null, null, null];
  return { shelf, shelf_at, shelf_by, stands, goes };
}
function asBefore(kind, id, { shelf, shelf_at, shelf_by, stands, goes }) {
  const k = KINDS[kind];
  if (!k.mark) return void put(`UPDATE ${k.table} SET shelf = ?, shelf_at = ?, shelf_by = ? WHERE ${k.id} = ?`, shelf, shelf_at, shelf_by, k.number ? Number(id) : id);
  put('UPDATE candidates SET standing = ?, standing_at = ?, standing_by = ? WHERE id = ?', stands.standing, stands.standing_at, stands.standing_by, id);
  put('DELETE FROM service_deletion_requests WHERE candidate_id = ?', id);
  if (goes) add('service_deletion_requests', { candidate_id: id, ...goes });
}
const lines = (words) => rows('SELECT action, subject_id, candidate_id, actor_email, details FROM staff_activity WHERE action LIKE ? ORDER BY id', words);

// ---------- The first page, and one kind ----------
// Two files are there and one is gone; the last backup that worked is the one of yesterday, not the one of today that failed.
for (const [key, size, gone_at] of [['one', 3000, null], ['two', 500, null], ['three', 9000, iso(-3)]]) add('ops_backup_files', { key, etag: key, size, copied_at: iso(-4), gone_at });
const saved = iso(-1);
for (const [id, status, at] of [['old', 'ok', iso(-2)], ['good', 'ok', saved], ['bad', 'failed', iso(-0.1)]]) add('ops_runs', { id, job: 'backup', status, started_at: at, finished_at: at, detail: '{}' });
const start = await get('');
assert.ok(count.calls <= 5, 'the first page asked the database ' + count.calls + ' times');
assert.deepEqual(start.groups.map((group) => group.name), ['People', 'Messages', 'Emails', 'Jobs', 'Files', 'Team']);
assert.deepEqual(start.groups.flatMap((group) => group.kinds.map((kind) => kind.kind)).sort(), [...names].sort());
assert.deepEqual([start.days, start.space], [30, { used: 7340032, most: 524288000, files: 2, held: 3500, saved }]);
const numbers = Object.fromEntries(start.groups.flatMap((group) => group.kinds).map((kind) => [kind.kind, kind])), records = [];
for (const kind of names) {
  const k = KINDS[kind], said = numbers[kind];
  assert.ok(said.n > 0, 'the made-up site has nothing of the kind ' + kind);
  for (const [place, mark] of Object.entries(PLACES)) {
    const { rows: found, next, states } = await list(kind, '&place=' + place), n = place === 'use' ? said.n : said[place];
    assert.equal(found.length, n, `${kind}, ${place}: the first page says ${n}`);
    assert.equal(next, null);
    if (place !== 'use') assert.equal(n > 0, can(kind, place === 'archived' ? 'archive' : 'delete'), `${kind}, ${place}`);
    assert.deepEqual(found.map((item) => item.at), found.map((item) => item.at).sort().reverse(), kind + ': the newest first');
    if (states && k.states) {
      assert.equal(Object.values(states).reduce((sum, some) => sum + some, 0), n, kind + ': the numbers of the states');
      for (const state of Object.keys(states)) {
        assert.ok(k.states[state], `${kind} has a state without words: ${state}`);
        const some = (await list(kind, `&place=${place}&state=${state}`)).rows;
        assert.equal(some.length, states[state]);
        assert.ok(some.every((item) => item.state === state));
      }
    }
    for (const item of found) {
      assert.ok(item.title && typeof item.title === 'string', kind + ' without a title');
      assert.equal(item.kind, kind);
      const others = Object.keys(WORDS).filter((other) => other !== mark).map((other) => WORDS[other]), { person, ...own } = item; // what went to somebody who was put away since still says their name
      assert.ok(!others.some((word) => JSON.stringify(k.shelf ? item : own).includes(word)), `${kind}, ${place}: ${JSON.stringify(item)}`);
      records.push([kind, item.id, place]);
    }
  }
}
for (const [path, status, words] of [['/list', 422, /Choose one of the lists/], ['/list?kind=constructor', 422, /Choose one of the lists/], ['/list?kind=lead&place=bin', 422, /In use, Archived, Deleted or All/], ['/list?kind=lead&state=toString', 422, /state of this list/],
  ['/list?kind=lead&after=x', 422, /next/], ['/list?kind=job&after=2026-01-01/x', 422, /number/], ['/find?q=a', 422, /2 letters/], ['/find', 422, /2 letters/], ['/one?kind=lead&id=nobody', 404, /not there any more/], ['/one?kind=job&id=x', 422, /number/], ['/one?kind=lead', 422, /Record/],
  ['/find?of=company:co-use', 422, /about nobody/], ['/find?of=lead:nobody', 404, /not there any more/], ['/list?kind=lead&with=company:co-use', 422, /do not hang together/], ['/list?kind=contact&with=company:nobody', 404, /not there any more/], ['/nothing', 404, /not found/]]) assert.match((await get(path, status)).error, words, path);

// More than one page: nothing twice, nothing left out, also when many came in the same moment.
const same = iso(-5);
for (let n = 0; n < 120; n++) add('early_access_signups', { email: `many${n}@example.net`, created_at: n % 3 ? same : iso(-5 - n / 100), consent_version: '1' });
const seen = [];
let after = '', pages = 0;
do { const page = await list('signup', after && '&after=' + encodeURIComponent(after)); seen.push(...page.rows.map((item) => item.id)); after = page.next; pages += 1; assert.ok(page.rows.length <= 50); } while (after && pages < 9);
assert.deepEqual([seen.length, new Set(seen).size, pages], [121, 121, 3]);
put("DELETE FROM early_access_signups WHERE email LIKE 'many%'");
// Somebody who left boxes of the form empty: their line has no gaps.
put("UPDATE candidate_profiles SET target_roles = '' WHERE candidate_id = 'ben'");
assert.match((await list('account')).rows.find((item) => item.id === 'ben').sub, /^ben@example\.com · [^·]+$/);
put("UPDATE candidate_profiles SET location = '' WHERE candidate_id = 'ben'");
assert.equal((await list('account')).rows.find((item) => item.id === 'ben').sub, 'ben@example.com');
// All places in one list, as the search shows them: the numbers of the states say the same with a text.
for (const [kind, k] of Object.entries(KINDS)) {
  const whole = await list(kind, '&place=all'), some = await list(kind, '&place=all&q=' + WORDS.arc), sum = (states) => Object.values(states).reduce((n, one) => n + one, 0), n = numbers[kind];
  assert.equal(whole.rows.length, Math.min(50, n.n + n.archived + n.deleted), kind + ' in all places');
  if (k.states) assert.deepEqual([sum(whole.states), sum(some.states)], [n.n + n.archived + n.deleted, some.total], kind + ': the numbers of the states');
}
console.log(`PASS the first page and the lists: ${names.length} kinds, each number is the length of its list, in use, archived and deleted`);

// ---------- Search ----------
for (const [place, mark] of Object.entries(PLACES)) {
  const found = await get('/find?q=' + WORDS[mark].toUpperCase());
  assert.ok(found.kinds.length > 8 && found.kinds.every(({ rows: some, total }) => some.length === Math.min(total, 4) && some.every((item) => (item.place || 'use') === place)), 'a word finds its records of every kind, and only those: ' + place);
}
assert.ok(count.calls <= 5, 'a search asked the database ' + count.calls + ' times');
add('crm_people', { id: 'p-eire', email: 'zoe@example.net', first_name: 'Zoë', last_name: 'Ó Súilleabháin_100%', kind: 'graduate', source: 'manual', created_by: 'owner@example.com', created_at: iso(-1), updated_by: 'owner@example.com', updated_at: iso(-1), lifecycle: 'lead' });
for (const [typed, found] of [['zoë', 1], ['ZOË Ó SÚILLEABHÁIN', 1], ['n_1', 1], ['100%', 1], ['_%', 0], ["' OR 1=1 --", 0], ['zoe@example', 1], ['nobody at all', 0]]) {
  const { rows: some, total } = await list('contact', '&q=' + encodeURIComponent(typed));
  assert.deepEqual([some.length, total], [found, found], typed);
}
// Everything about one person: by the account, by every address that is theirs and by the phone number, whatever state it is in.
add('wa_chats', { id: 'w-ada', wa_id: '353875550101', name: 'A.', state: 'bot', last_in_at: iso(-1), created_at: iso(-1), updated_at: iso(-1) });
add('customer_addresses', { candidate_id: 'ada', jobs_email: 'ada.jobs@example.net', personal_email: 'not-proven@example.net' });
add('early_access_signups', { email: 'ada.jobs@example.net', created_at: iso(-40), consent_version: '1' });
add('early_access_signups', { email: 'not-proven@example.net', created_at: iso(-40), consent_version: '1' });
const ada = await get('/find?of=customer:ada');
assert.deepEqual([ada.person.name, ada.person.customer, ada.person.emails.slice(0, 2)], ['Ada Customer', 'ada', ['ada@example.com', 'ada.jobs@example.net']]);
const about = Object.fromEntries(ada.kinds.map(({ kind, total }) => [kind, total]));
assert.deepEqual([about.customer, about.chat, about.signup, about.version, about.application, about.website], [1, 1, 1, 1, 1, undefined], 'the number that ends the same, and never an address nobody proved');
for (const { kind, total } of ada.kinds) {
  let n = 0;
  for (const place of Object.keys(PLACES)) { const some = await list(kind, '&place=' + place + '&of=customer:ada'); assert.equal(some.person.name, 'Ada Customer'); n += some.rows.length; }
  assert.equal(n, total, kind + ' of a person: the search and the lists say the same');
}
const lead = await get('/find?of=lead:l-use');
assert.deepEqual([lead.person.name, lead.person.customer, lead.kinds.map(({ kind }) => kind).sort()], ['Lead Usedword', null, ['auto', 'call', 'lead', 'website']]);
assert.deepEqual((await list('company', '&of=customer:ada')).rows, [], 'a company is about nobody');
console.log('PASS the search: every kind, special signs, and everything about one person');

// ---------- One record: what it says it can do is what happens ----------
let tried = 0;
for (const [kind, id, place] of records) {
  const k = KINDS[kind], record = await one(kind, id);
  assert.ok(count.calls <= 6, `${kind} asked the database ${count.calls} times`);
  assert.deepEqual([record.kind, record.id, record.place || 'use'], [kind, id, place]);
  for (const field of record.fields) assert.ok(field.label && field.value !== null && field.value !== undefined && !/undefined|null|\[object/.test(String(field.value)), `${kind}: ${JSON.stringify(field)}`);
  for (const link of record.links) { assert.ok(KINDS[link.kind] && link.total >= link.rows.length && link.rows.length, kind); for (const item of link.rows) await one(item.kind, item.id);
    const whole = await list(link.kind, `&place=all&with=${kind}:${encodeURIComponent(id)}`);
    assert.deepEqual([whole.total, whole.rows.slice(0, 4).map((item) => item.id), whole.with.id], [link.total, link.rows.map((item) => item.id), id], `${kind}: its ${link.kind} as a list`); }
  assert.equal(Boolean(record.put), place !== 'use');
  assert.equal(Boolean(record.put?.until), place === 'deleted' && (k.shelf === true || Boolean(k.mark)));
  for (const act of ['archive', 'delete', 'restore', 'erase', 'keep']) {
    const says = record.acts[act], before = k.shelf && k.shelf !== 'leave' ? marked(kind, id) : null;
    if (act === 'erase' && says === true) continue; // below
    const { rows: told, ...answer } = await send(act, { items: [{ kind, id }] });
    tried += 1;
    if (says === true) {
      assert.deepEqual(answer, { done: 1, left: [] }, `${act} ${kind} ${id}`);
      const now = marked(kind, id);
      assert.deepEqual([now.shelf, now.shelf_by, Boolean(now.shelf_at)], ['restore', 'keep'].includes(act) ? [null, null, false] : [act === 'archive' ? 'archived' : 'deleted', 'owner@example.com', true]);
      assert.equal(lines(inside.logWords(k) + '%').at(-1).action, inside.logWords(k) + { archive: k.mark ? 'churned' : 'archived', delete: 'deleted', restore: 'put back', keep: 'kept' }[act]);
      if (k.mark) assert.deepEqual([now.stands.standing, told], [{ archive: 'churned', keep: 'kept' }[act] ?? (act === 'delete' ? before.stands.standing : null), (await list(kind, '&place=all')).rows.filter((item) => item.id === id)], 'the page is told how it stands now');
      else assert.equal(told, undefined);
      asBefore(kind, id, before);
    } else {
      assert.ok(typeof says === 'string' && /[.]$/.test(says), `${act} ${kind}: ${says}`);
      assert.deepEqual(answer, { done: 0, left: [{ kind, id, why: says }] }, `${act} ${kind} ${id}`);
      if (before) assert.deepEqual(marked(kind, id), before);
    }
  }
}
console.log(`PASS ${records.length} records: each says what can be done with it, and ${tried} tries did just that`);

// ---------- Changing a record ----------
const change = (kind, id, was, to, status, who) => call('/api/staff/data/one', { method: 'PATCH', data: { kind, id, was, change: to }, who }, status);
const NEXT = { line: 'Another  one', text: 'Two\nlines', phone: '087 555 0199', email: 'Another@Example.net', day: '2027-02-03' }, SAVED = { ...NEXT, line: 'Another one', email: 'another@example.net' };
const THIRD = { line: 'A third', text: 'Three', phone: '087 555 0111', email: 'third@example.net', day: '2027-04-05' };
let fields = 0;
for (const kind of names) {
  const k = KINDS[kind], id = records.find(([name, , place]) => name === kind && place === 'use')[1];
  if (!k.edit) {
    const { editWhy, edit } = await one(kind, id);
    assert.equal(edit, null);
    assert.equal((await change(kind, id, { title: '' }, { title: 'x' }, 409)).error, editWhy);
    continue;
  }
  if (kind === 'draft') { const sent = await one(kind, 'd-sent-use'); assert.deepEqual([sent.edit, sent.editWhy], [null, 'Only an email that still waits for a yes can be changed.']); await change(kind, 'd-sent-use', { subject: sent.title }, { subject: 'x' }, 409); }
  const open = kind === 'draft' ? 'd-draft-use' : id;
  for (const { name, label, as, needed, value } of (await one(kind, open)).edit) {
    const { record } = await change(kind, open, { [name]: value }, { [name]: NEXT[as] });
    assert.equal(record.edit.find((field) => field.name === name).value, SAVED[as], `${kind} ${name}`);
    const line = lines(inside.logWords(k) + 'changed').at(-1);
    assert.deepEqual([line.subject_id, JSON.parse(line.details)], [open, { changed: label.toLowerCase() }], 'the log says which field, never what stood there');
    if (k.touch) assert.ok(Date.now() - Date.parse(row(`SELECT updated_at FROM ${k.table} WHERE id = ?`, open).updated_at) < 60000);
    // Somebody changed it in the meantime: nothing is written over.
    assert.match((await change(kind, open, { [name]: value }, { [name]: THIRD[as] }, 409)).error, /Somebody changed this a moment ago/);
    // Empty, too long, and what is no value.
    if (needed) assert.match((await change(kind, open, { [name]: SAVED[as] }, { [name]: '  ' }, 422)).error, new RegExp(label));
    else assert.equal((await change(kind, open, { [name]: SAVED[as] }, { [name]: '' })).record.edit.find((field) => field.name === name).value, '');
    await change(kind, open, {}, { [name]: 'x'.repeat(13000) }, 422);
    if (as !== 'line' && as !== 'text') await change(kind, open, {}, { [name]: 'nothing of the kind' }, 422);
    fields += 1;
  }
  await change(kind, open, { id: open }, { id: 'other' }, 422);
  await change(kind, open, { shelf: '' }, { shelf: 'deleted' }, 422);
}
const before = lines('Database: %').length;
await change('lead', 'l-old-use', { name: 'x' }, { name: 'x' });
await call('/api/staff/data/one', { method: 'PATCH', data: { kind: 'lead', id: 'l-old-use', change: { name: 'x' } } }, 422);
assert.equal(lines('Database: %').length, before, 'a change that changes nothing is not in the log');
// What follows from a change: the first name of an HR contact is read from the full name, and the company is found by its new name.
assert.deepEqual(row("SELECT first_name, company_key FROM hiring_contacts WHERE id = 'h-use'"), { first_name: null, company_key: 'another one' });
assert.ok(rows("SELECT body FROM crm_activities WHERE person_id = 'p-use' AND kind = 'edit'").length >= 5, 'the history of the contact says what was changed');
console.log(`PASS ${fields} fields are changed, and nobody writes over what somebody else changed a moment ago`);

// ---------- Who may do what ----------
for (const who of ['desk', 'ada', null]) for (const path of ['', '/list?kind=lead', '/find?q=word', '/one?kind=lead&id=l-use']) await get(path, who === null ? 401 : 403, who);
for (const [act, status] of [['archive', 200], ['restore', 200], ['keep', 200], ['delete', 403], ['erase', 403], ['leave', 403]]) for (const who of ['admin', 'desk']) await send(act, act === 'leave' ? { id: 'ben', email: 'ben@example.com' } : { items: [{ kind: 'lead', id: 'l-old-use' }] }, who === 'desk' ? 403 : status, who);
await change('lead', 'l-old-use', {}, { name: 'x' }, 403, 'desk');
for (const items of [undefined, [], Array(101).fill({ kind: 'lead', id: 'l-use' }), 'l-use', [null], [{ kind: 'lead' }], [{ kind: 'nothing', id: '1' }]]) await send('archive', { items }, 422);
await send('publish', { items: [] }, 404);
await call('/api/staff/data', { method: 'DELETE' }, 404);

// Several at once, of several kinds and customers: what can go goes, and the rest says why it stays.
const some = await send('delete', { items: [{ kind: 'task', id: 't-c-use' }, { kind: 'support', id: 's-ok-use' }, { kind: 'task', id: 't-c-use' }, { kind: 'reply', id: records.find(([kind, id]) => kind === 'reply' && id.startsWith('ask'))[1] }, { kind: 'hrmail', id: 'o-sent-use' }, { kind: 'task', id: 'nobody' }] });
assert.deepEqual([some.done, some.left.map(({ kind, why }) => [kind, why.slice(0, 24)])], [2, [['reply', 'Nobody has decided yet w'], ['hrmail', 'It says what we wrote to'], ['task', 'This is not there any mo']].sort((a, b) => 'task reply hrmail'.indexOf(a[0]) - 'task reply hrmail'.indexOf(b[0]))]);
assert.deepEqual(lines('Database: customer message deleted').at(-1), { action: 'Database: customer message deleted', subject_id: 's-ok-use', candidate_id: 'ada', actor_email: 'owner@example.com', details: '{"n":1,"ids":["s-ok-use"]}' }, 'it stands in the history of the customer too');
assert.equal((await send('restore', { items: [{ kind: 'task', id: 't-c-use' }, { kind: 'support', id: 's-ok-use' }] })).done, 2);
console.log('PASS admins archive, keep and put back, owners delete, nobody else gets anything');

// ---------- For good ----------
const everything = () => Object.fromEntries(rows("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map(({ name }) => [name, row(`SELECT COUNT(*) AS n FROM ${name}`).n]));
for (const kind of names.filter((name) => KINDS[name].shelf === true)) {
  const k = KINDS[kind], id = records.find(([name, , place]) => name === kind && place === 'deleted')[1], left = everything();
  assert.equal((await one(kind, id)).acts.erase, true);
  assert.deepEqual(await send('erase', { items: [{ kind, id }] }), { done: 1, left: [] }, kind);
  await one(kind, id, 404);
  const now = everything(), gone = Object.keys(left).filter((table) => now[table] < left[table]);
  if (kind === 'draft') { assert.deepEqual(gone, []); assert.deepEqual(row('SELECT subject, body, to_email, state, note FROM mail_drafts WHERE id = ?', id), { subject: '-', body: '-', to_email: '', state: 'discarded', note: null }, 'its words are gone, and the row still keeps the same email from being written again'); }
  else assert.ok(gone.includes(k.table), `${kind}: ${gone}`);
  assert.equal(lines(inside.logWords(k) + 'deleted for good').length, 1);
}
assert.equal(rows("SELECT id FROM wa_messages WHERE chat_id NOT IN (SELECT id FROM wa_chats)").length + rows("SELECT id FROM staff_task_comments WHERE task_id NOT IN (SELECT id FROM staff_tasks)").length + rows("SELECT id FROM support_replies WHERE message_id NOT IN (SELECT id FROM support_messages)").length, 0);
assert.deepEqual(rows("SELECT id FROM mailing_sends WHERE id LIKE '%-del'"), [{ id: 'm-1.1-del' }], 'which emails a contact got goes with the contact; the account is still in its bin');
// Somebody who was deleted for good is not brought back by the next list.
assert.equal((await call('/api/staff/crm/imports', { method: 'POST', data: { fileName: 'fair.csv', kind: 'graduate', stage: 'prospect', rows: [{ email: 'person-del@example.net', name: 'Person Again' }] } })).added, 0);

// A job that is deleted is offered to nobody. Put back, the next runs compare it again.
const offered = () => rows("SELECT candidate_id AS who, job_id AS job, state FROM job_fits");
const compare = (hours) => inside.jobsFill(site.env, iso(hours / 24)); // a later run each time
await compare(1);
assert.deepEqual(offered(), [{ who: 'ada', job: 1, state: 'suggested' }]);
await send('delete', { items: [{ kind: 'job', id: '1' }] });
assert.deepEqual(offered(), []);
await compare(2);
assert.deepEqual(offered(), [], 'a deleted job is not compared');
await send('restore', { items: [{ kind: 'job', id: '1' }] });
await compare(3);
assert.deepEqual(offered(), [{ who: 'ada', job: 1, state: 'suggested' }]);
console.log('PASS what goes for good leaves nothing behind');

// ---------- A customer with everything of theirs ----------
assert.match((await send('leave', { id: 'ben', email: 'ada@example.com' }, 422)).error, /Type the email address/);
assert.match((await send('leave', { id: 'ada', email: 'ada@example.com' }, 409)).error, /has a service until/);
await send('leave', { id: 'nobody', email: 'x@example.com' }, 404);
add('candidates', { id: 'desk', email: 'desk@example.com', created_at: iso(-5) });
assert.match((await send('leave', { id: 'desk', email: 'desk@example.com' }, 409)).error, /teammate/);
// Their call still stands in the calendar of the team: nothing happens, and they are as they were.
add('public_enquiries', { id: 'e-ben', message: 'A call with Ben', reply_email: 'ben@example.com', created_at: iso(-1) });
add('intro_calls', { id: 'i-ben', enquiry_id: 'e-ben', candidate_id: 'ben', name: 'Ben Customer', email: 'ben@example.com', starts_at: iso(2), status: 'booked', created_at: iso(-1) });
assert.match((await send('leave', { id: 'ben', email: 'ben@example.com' }, 409)).error, /^Cancel their call/);
assert.equal(rows("SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = 'ben'").length, 0, 'whoever stays does not stand as somebody who is being deleted');
put("UPDATE intro_calls SET status = 'cancelled' WHERE id = 'i-ben'");
await send('leave', { id: 'ben', email: ' Ben@Example.com ' });
put("UPDATE customer_services SET removed_at = ?, removed_by = 'owner@example.com' WHERE candidate_id = 'ada'", iso(-1));
await send('leave', { id: 'ada', email: 'ada@example.com' });
await one('customer', 'ada', 404);
const words = rows("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").filter(({ name }) => rows(`SELECT * FROM ${name}`).some((item) => /\b(ada|ben)(@example|-m\d|-a1)|"(ada|ben)"|(Ada|Ben) Customer/.test(JSON.stringify(item)))).map(({ name }) => name);
assert.deepEqual(words, [], 'nothing of them is left in any table');
assert.equal(site.files.size, 0, 'and no file');
console.log('PASS a customer goes with everything, after the address was typed and the service was taken away');
