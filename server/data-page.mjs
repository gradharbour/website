// Operations > Database (docs/DATABASE-PAGE.md): everything the site keeps, sorted by kind, to find, change, put away and delete. The kinds stand in data-kinds.mjs.
// A record that is put away stays in its own table with a mark (drizzle/0073_database_page.sql): its shelf is empty (in use), 'archived' or 'deleted'. So it comes back
// exactly as it was, and no automation sends, reads or makes something twice because a row is missing. What was deleted goes for good after DP_DAYS days (dpNightly).
// An account without a service is kept, churned or deleted by the team, and has its marks in tables of its own (accounts.mjs).
// Routes, team ('ops'); delete, erase and leave: owners ('delete', staffNeed in staff.mjs):
//   GET   /api/staff/data                                                -> { groups, days, space }: every kind with its numbers
//   GET   /api/staff/data/list ?kind= &place= &state= &of= &with= &q= &after= -> { rows, next, states?, total?, person?, with? }: one kind, the newest first. of=<kind>:<id>: about the
//                                                                           same person; with=<kind>:<id>: what hangs on that record. place: use, archived, deleted or all
//   GET   /api/staff/data/find ?q= | &of=                                -> { person, kinds: [{ kind, total, rows }] }: every kind, a few of each
//   GET   /api/staff/data/one ?kind= &id=                                -> { record }: its fields, its text, what hangs on it and what can be done
//   PATCH /api/staff/data/one { kind, id, was, change }                  -> { record }
//   POST  /api/staff/data/archive | restore | delete | erase | keep { items: [{ kind, id }] } -> { done, left: [{ kind, id, why }], rows? }. rows: how accounts stand now, as in a list.
//                                                                           keep is for accounts, and "archive" is "churn" there
//   POST  /api/staff/data/leave { id, email }                            a customer or an account with everything of theirs, now: the way a request for deletion is completed
const DP_PAGE = 50;
const DP_ITEMS = 100;    // records of one act
const DP_SOME = 4;       // of each kind, in a search through all of them
const DP_THREAD = 60;
const DP_DAYS = 30;      // what was deleted can be put back for so long
const DP_COUNT = 10000;  // a number is counted up to here: a table of a million rows must not cost a million reads each time the page opens
const DP_GONE = 'This is not there any more. Refresh the list.';
const DP_PLACES = { use: 'IS NULL', archived: "= 'archived'", deleted: "= 'deleted'" };
const dpMark = (k) => k.mark || (k.shelf && k.shelf !== 'leave' ? 'r.shelf' : 'NULL');

// ---------- Words ----------
const DP_WORDS = { hr: 'HR', none: 'No', weekly: 'Weekly report', monthly: 'Monthly report', access: 'A service began or changed', 'service-mode': 'Applications on or off', 'account-setup': 'Account set-up', onboarding: 'Reminder to finish the set-up',
  connect: 'Connect your Gmail', reconnect: 'Connect the mailbox again', application: 'Application sent', action: 'Something to do', 'sent-email': 'An email we sent for them', recruiter: 'Answer from an employer', 'interview-staff': 'Interview',
  leaving: 'They deleted their account', going: 'We delete their account', 'pilot-source-failure': 'A job source failed', opt_in: 'Agreed to marketing emails', legitimate_interest: 'As a business contact', 'support-answer': 'Answer to a support email', active: 'On', withdrawn: 'Stopped',
  resume: 'CV not getting through', attempting: 'Trying to reach', connected: 'Talking', bad_timing: 'Bad timing', unqualified: 'Not a fit', account: 'Customer account', scraper: 'Scraper feed', manual: 'Added by hand' };
const dpWords = (code) => { const text = String(code ?? '').trim(); return Object.hasOwn(DP_WORDS, text) ? DP_WORDS[text] : (text && text[0].toUpperCase() + text.slice(1).replace(/[-_]+/g, ' ')).replace(/\b(?:cv|hr|ats|1g)\b/gi, (word) => word.toUpperCase()); };
const dpParts = (text) => String(text ?? '').split(/[|,]/).map((part) => part.trim()).filter(Boolean);
// A value as the page shows it. Without an entry it goes as it is; an empty one is left out.
const DP_VALUES = { words: dpWords, some: (value) => Number(value) || '', yes: (value) => (Number(value) ? 'Yes' : ''), countries: dpParts, languages: dpParts, number: (value) => '+' + value,
  services: (value) => dpParts(value).map((id) => SERVICE_ACCESS.get(id) || dpWords(id)).join(', '), list: (value) => { try { return JSON.parse(value).join(', '); } catch { return ''; } } };
const dpFields = (k, row) => k.fields.map(([label, column, kind = 'text']) => ({ label, kind, value: row[column] === null || row[column] === undefined ? '' : DP_VALUES[kind] ? DP_VALUES[kind](row[column]) : row[column] }))
  .filter(({ value }) => (Array.isArray(value) ? value.length : value !== ''));

// ---------- Reading ----------
const dpKind = (name) => (typeof name === 'string' && Object.hasOwn(DP_KINDS, name) ? DP_KINDS[name] : fail(422, 'Choose one of the lists on the Database page.'));
const dpId = (k, id) => (!k.number ? field(id, 'Record', 200, true) : /^\d{1,15}$/.test(String(id ?? '')) ? Number(id) : fail(422, 'This is not the number of a record.'));
// "<kind>:<id>", as an address names a record.
const dpPoint = (typed) => { const cut = typed.indexOf(':'), kind = typed.slice(0, cut), k = dpKind(kind); return { kind, k, id: dpId(k, typed.slice(cut + 1)) }; };
const dpFrom = (k) => `FROM ${k.table} r ${k.join || ''}${k.by ? ` LEFT JOIN candidates c ON ${k.by} ${CUSTOMER_NAME_JOINS}` : ''}`;
const dpHead = (k) => `r.${k.id} AS id, ${k.at} AS at, substr(${k.title}, 1, 400) AS title, substr(${k.sub}, 1, 240) AS sub, ${k.state || 'NULL'} AS state, ${dpMark(k)} AS place, ${k.by ? `c.id AS customer, COALESCE(${CUSTOMER_NAME}, c.email) AS person` : 'NULL AS customer, NULL AS person'}`;
const dpRow = (kind, { total: _total, title, id, ...row }) => ({ kind, id: String(id), ...row, title: (DP_KINDS[kind].titles ? DP_KINDS[kind].titles(String(title || '')) : title) || dpWords(DP_KINDS[kind].one), sub: String(row.sub ?? '').split(' · ').map((part) => part.trim()).filter(Boolean).join(' · ') }); // an empty column leaves no gap

// Rows of one kind, the newest first. about: a condition from dpAbout; link: a condition with ?1 for the number of another record. The text search comes last (searchIn).
function dpRows(k, { place, state, about, link, after, words, most, total }) {
  const args = [], put = (value) => '?' + args.push(value);
  const where = [k.base ? `(${k.base})` : '1'];
  if (place) where.push(`${dpMark(k)} ${DP_PLACES[place]}`);
  if (state) where.push(`${k.state} = ${put(state)}`);
  if (about) where.push(about(k, put));
  if (link) where.push(`(${link[0].replaceAll('?1', put(link[1]))})`);
  if (after) where.push(`(${k.at}, r.${k.id}) < (${put(after[0])}, ${put(after[1])})`);
  if (words) where.push(searchIn(`concat_ws(' ', ${k.find.join(', ')})`, put(words)));
  return { sql: `SELECT ${dpHead(k)}${total ? ', COUNT(*) OVER () AS total' : ''} ${dpFrom(k)} WHERE ${where.join(' AND ')} ORDER BY ${k.at} DESC, r.${k.id} DESC LIMIT ${most}`, where, args };
}

// Whom a record is about: the customer it belongs to, if there is one, and every address and number we know of that person. An address a customer only typed and never
// proved is not theirs yet (forgetContacts does the same).
async function dpPerson(db, typed) {
  const { k, id } = dpPoint(typed);
  if (!k.by && !k.email && !k.phone) fail(422, 'This is about nobody.');
  const row = await stmt(db, `SELECT ${dpHead(k)}, ${k.email ? `lower(${k.email})` : 'NULL'} AS email, ${k.phone || 'NULL'} AS phone, ${k.by ? 'lower(c.email)' : 'NULL'} AS account ${dpFrom(k)} WHERE r.${k.id} = ?1`, id).first();
  if (!row) fail(404, DP_GONE);
  const { list } = readTogether(db), seen = JSON.stringify([row.email, row.account].filter(Boolean));
  const [own, known, numbers] = await Promise.all([
    list(`SELECT lower(jobs_email) AS email FROM customer_addresses WHERE candidate_id = ?1 AND jobs_email IS NOT NULL UNION SELECT lower(personal_email) FROM customer_addresses WHERE candidate_id = ?1 AND personal_proven_at IS NOT NULL
      UNION SELECT lower(address) FROM job_mailboxes WHERE candidate_id = ?1`, row.customer),
    list(`WITH root AS (SELECT COALESCE(merged_into, id) AS id FROM crm_people WHERE email IN (SELECT value FROM json_each(?1)) OR candidate_id = ?2)
      SELECT lower(email) AS email, phone, trim(first_name || ' ' || last_name) AS name FROM crm_people WHERE id IN (SELECT id FROM root) OR merged_into IN (SELECT id FROM root) ORDER BY merged_into IS NOT NULL`, seen, row.customer),
    list(`SELECT phone FROM funnel_leads WHERE lower(email) IN (SELECT value FROM json_each(?1)) UNION SELECT phone FROM intro_calls WHERE lower(email) IN (SELECT value FROM json_each(?1)) OR candidate_id = ?2
      UNION SELECT json_extract(profile_json, '$.phone') FROM application_permissions WHERE candidate_id = ?2`, seen, row.customer),
  ]);
  const emails = [...new Set([row.account, row.email, ...own.map((one) => one.email), ...known.map((one) => one.email)].filter(Boolean))];
  return { name: row.person || known.find((one) => one.name)?.name || (k.person ? row.title : '') || emails[0] || dpWords(k.one), customer: row.customer, emails,
    phones: [...new Set(phoneEnds([row.phone && '+' + row.phone, ...known.map((one) => one.phone), ...numbers.map((one) => one.phone)]))] };
}
// The condition for the records of that person in one kind; none for a kind that is about nobody.
const dpKnows = (k, { customer, emails, phones }) => Boolean((k.by && customer) || (k.email && emails.length) || (k.phone && phones.length));
const dpAbout = ({ customer, emails, phones }) => (k, put) => '(' + [k.by && customer ? 'c.id = ' + put(customer) : '',
  k.email && emails.length ? `lower(${k.email}) IN (SELECT value FROM json_each(${put(JSON.stringify(emails))}))` : '',
  k.phone && phones.length ? `substr(${k.phone}, -9) IN (SELECT value FROM json_each(${put(JSON.stringify(phones))}))` : ''].filter(Boolean).join(' OR ') + ')';
const dpPersonOut = (person) => person && { name: person.name, customer: person.customer, emails: person.emails };

async function dpStart(env) {
  const { one, size } = readTogether(env.DB), kinds = Object.entries(DP_KINDS);
  const [used, files, ...counts] = await Promise.all([size('SELECT 1'),
    one("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS size, (SELECT MAX(started_at) FROM ops_runs WHERE job = 'backup' AND status = 'ok') AS saved FROM ops_backup_files WHERE gone_at IS NULL"), ...kinds.map(([, k]) => {
    const rows = `FROM ${k.table} r WHERE ${k.base ? `(${k.base})` : '1'}`, marked = dpMark(k) !== 'NULL';
    const put = (place) => (marked ? `(SELECT COUNT(*) ${rows} AND ${dpMark(k)} = '${place}')` : '0');
    return one(`SELECT ${k.many || `(SELECT COUNT(*) FROM (SELECT 1 ${rows}${marked ? ` AND ${dpMark(k)} IS NULL` : ''} LIMIT ${DP_COUNT + 1}))`} AS n, ${put('archived')} AS archived, ${put('deleted')} AS deleted`);
  })]);
  const out = kinds.map(([kind, k], i) => ({ kind, group: k.group, name: k.name, one: k.one, states: k.states ? Object.entries(k.states).map(([code, [words, tone]]) => [code, words, tone]) : [], shelf: k.shelf || false, person: Boolean(k.by || k.email || k.phone),
    leave: k.shelf === 'leave' || Boolean(k.leave), days: k.days || DP_DAYS, keeps: k.keeps || '', fixed: k.fixed || '', n: Math.min(counts[i].n || 0, DP_COUNT), more: counts[i].n > DP_COUNT, archived: counts[i].archived, deleted: counts[i].deleted }));
  return json({ groups: DP_GROUPS.map(([group, name]) => ({ group, name, kinds: out.filter((one) => one.group === group) })), days: DP_DAYS, space: { used, most: SR_SPACE, files: files.n, held: files.size, saved: files.saved } });
}

async function dpList(env, url) {
  const ask = (name) => url.searchParams.get(name) || '', kind = ask('kind'), k = dpKind(kind), place = ask('place') || 'use', state = ask('state'), after = ask('after');
  if (place !== 'all' && !Object.hasOwn(DP_PLACES, place)) fail(422, 'Choose In use, Archived, Deleted or All.');
  if (state && !Object.hasOwn(k.states || {}, state)) fail(422, 'Choose a state of this list.');
  const words = searchWays(field(ask('q'), 'Search', 120)), cut = after.indexOf('/');
  if (after && cut < 1) fail(422, 'after must be the "next" of the last answer.');
  const person = ask('of') ? await dpPerson(env.DB, field(ask('of'), 'Person', 240)) : null;
  if (person && !dpKnows(k, person)) return json({ rows: [], next: null, states: {}, total: 0, person: dpPersonOut(person) });
  const root = ask('with') ? dpPoint(field(ask('with'), 'Record', 240)) : null, { list, one } = readTogether(env.DB);
  if (root && !root.k.links?.[kind]) fail(422, 'These two do not hang together.');
  const only = { place: place === 'all' ? '' : place, about: person ? dpAbout(person) : null, link: root && [root.k.links[kind], root.id], words };
  const page = dpRows(k, { ...only, state, after: after ? [after.slice(0, cut), dpId(k, after.slice(cut + 1))] : null, most: DP_PAGE + 1, total: !after && Boolean(words || person || root) });
  // The numbers beside the states, for the first part of a list. With a text, a person or a record they are counted among those.
  const all = !after && k.state ? dpRows(k, { ...only, most: 1 }) : null;
  const [rows, head, states] = await Promise.all([list(page.sql, ...page.args), root && !after ? one(`SELECT ${dpHead(root.k)} ${dpFrom(root.k)} WHERE r.${root.k.id} = ?1`, root.id) : null,
    all ? list(`SELECT state, COUNT(*) AS n FROM (SELECT ${k.state} AS state ${dpFrom(k)} WHERE ${all.where.join(' AND ')} LIMIT ${DP_COUNT}) GROUP BY state`, ...all.args) : null]);
  if (root && !after && !head) fail(404, DP_GONE);
  const shown = rows.slice(0, DP_PAGE), last = shown.at(-1);
  return json({ rows: shown.map((row) => dpRow(kind, row)), next: rows.length > DP_PAGE ? last.at + '/' + last.id : null, ...(states ? { states: Object.fromEntries(states.map((row) => [row.state, row.n])) } : {}),
    ...(!after && (words || person || root) ? { total: rows[0]?.total || 0 } : {}), ...(person ? { person: dpPersonOut(person) } : {}), ...(head ? { with: dpRow(root.kind, head) } : {}) });
}

async function dpFind(env, url) {
  const typed = field(url.searchParams.get('q'), 'Search', 120), of = field(url.searchParams.get('of'), 'Person', 240);
  if (!of && typed.length < 2) fail(422, 'Type at least 2 letters.');
  const person = of ? await dpPerson(env.DB, of) : null, words = searchWays(typed), about = person ? dpAbout(person) : null, { list } = readTogether(env.DB);
  const asked = Object.entries(DP_KINDS).filter(([, k]) => !person || dpKnows(k, person));
  const found = await Promise.all(asked.map(([, k]) => { const { sql, args } = dpRows(k, { about, words, most: DP_SOME, total: true }); return list(sql, ...args); }));
  return json({ person: dpPersonOut(person), kinds: asked.map(([kind], i) => ({ kind, total: found[i][0]?.total || 0, rows: found[i].map((row) => dpRow(kind, row)) })).filter(({ total }) => total) });
}

// Why a record has to stay where it is, for each act: the number of the condition in stop, or null. A condition that names no act is one for "archive" and "delete".
const dpStopsAct = ([, , only], act) => (only ? [only].flat().includes(act) : act === 'archive' || act === 'delete');
const dpStops = (k) => ['archive', 'delete', 'restore', 'keep'].map((act) => `${(k.stop || []).some((stop) => dpStopsAct(stop, act))
  ? `CASE ${k.stop.map((stop, n) => (dpStopsAct(stop, act) ? `WHEN ${stop[0]} THEN ${n} ` : '')).join('')}END` : 'NULL'} AS no_${act}`).join(', ');
const dpCan = (k, act) => (k.shelf === true ? act !== 'keep' : k.shelf === 'churn' ? act !== 'erase' : act === 'archive' || act === 'delete' ? k.shelf === act : act === 'restore' && Boolean(k.shelf) && k.shelf !== 'leave');
// What one act answers for a record: true, or why not.
function dpMay(k, act, { place, ...row }) {
  if (!dpCan(k, act)) return act === 'erase' && k.leave ? 'Open the account and press “Delete account for good…”.' : act === 'erase' && k.shelf ? k.keeps || 'This goes by itself.' : k.fixed || 'This is not done here.';
  if (act === 'restore' && !place && k.shelf !== 'churn') return 'It is in use already.';
  if (act === 'erase') return place === 'deleted' ? true : 'Delete it first. Then it can go for good.';
  if (act === 'delete' && place === 'deleted') return 'It is deleted already.';
  if (act === 'archive' && place) return place === 'deleted' ? (k.shelf === 'churn' ? 'Keep it first.' : 'Put it back first.') : k.shelf === 'churn' ? 'It is churned already.' : 'It is archived already.';
  return row['no_' + act] === null ? true : k.stop[row['no_' + act]][1];
}

async function dpOne(env, kind, typed) {
  const k = dpKind(kind), id = dpId(k, typed), { one, list } = readTogether(env.DB), links = Object.entries(k.links || {});
  const [head, row, thread, ...linked] = await Promise.all([
    one(`SELECT ${dpHead(k)} ${dpFrom(k)} WHERE r.${k.id} = ?1${k.base ? ` AND (${k.base})` : ''}`, id),
    one(`SELECT r.*${k.more ? ', ' + k.more : ''}, ${dpStops(k)}, ${k.editIf ? k.editIf[0] : '1'} AS may_edit FROM ${k.table} r WHERE r.${k.id} = ?1`, id),
    k.thread ? list(`SELECT * FROM (${k.thread}) ORDER BY at DESC LIMIT ${DP_THREAD}`, id) : [],
    ...links.map(([other, link]) => { const { sql, args } = dpRows(DP_KINDS[other], { link: [link, id], most: DP_SOME, total: true }); return list(sql, ...args); }),
  ]);
  if (!head || !row) fail(404, DP_GONE);
  const never = k.guard && !head.place ? (await k.guard(env))(row) : '';
  const edit = k.edit && (row.may_edit ? Object.entries(k.edit).map(([name, [label, as, most, needed]]) => ({ name, label, as, most: most || null, needed: Boolean(needed), value: row[name] ?? '' })) : null);
  return { ...dpRow(kind, head), about: Boolean(head.customer || (k.email && row[k.email.slice(2)]) || k.phone), fields: dpFields(k, row), text: (k.text && row[k.text]) || '', thread: thread.reverse(),
    ...(head.place ? { put: { at: row.shelf_at, by: row.shelf_by || '', how: k.mark ? row.how : '', until: k.mark ? row.goes_on : row.shelf === 'deleted' && k.shelf === true ? retentionBefore(row.shelf_at, -DP_DAYS) : null } } : {}),
    links: links.map(([other], i) => ({ kind: other, total: linked[i][0]?.total || 0, rows: linked[i].map((item) => dpRow(other, item)) })).filter(({ total }) => total),
    edit: edit || null, editWhy: edit ? '' : k.edit ? k.editIf[1] : k.fixed || 'What somebody else wrote is not changed.', acts: Object.fromEntries(Object.keys(DP_ACTS).map((act) => [act, (act === 'delete' && never) || dpMay(k, act, { ...row, place: head.place })])) };
}

// ---------- Changing ----------
function dpValue([label, as, most, needed, empty = null], value) {
  if (as === 'phone') return value ? recPhone(field(value, label, most), true) : empty;
  if (as === 'email') return value ? cleanEmail(field(value, label, most)) || fail(422, 'Enter a valid email address.') : empty;
  const text = field(value, label, most || 10, needed);
  if (as === 'day' && text && !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(text)) fail(422, label + ' must be a day.');
  return (as === 'text' ? text : text.replace(/\s+/g, ' ')) || empty;
}
async function dpChange(request, env, user) {
  const { kind, id: typed, was, change } = await readJson(request, 32768), k = dpKind(kind), id = dpId(k, typed), db = env.DB, at = now();
  if (!k.edit) fail(409, k.fixed || 'What somebody else wrote is not changed.');
  if (!change || typeof change !== 'object' || !was || typeof was !== 'object') fail(422, 'Send what was there and what it is now.');
  const set = {};
  for (const [name, value] of Object.entries(change)) {
    if (!Object.hasOwn(k.edit, name)) fail(422, 'Choose a field of this record.');
    const next = dpValue(k.edit[name], value);
    if ((next ?? '') !== (was[name] ?? '')) set[name] = next;
  }
  const names = Object.keys(set);
  if (names.length) {
    const args = [id], put = (value) => '?' + args.push(value), same = names.map((name) => `COALESCE(${name}, '') = ${put(String(was[name] ?? ''))}`);
    const columns = Object.entries({ ...set, ...(k.also ? k.also(set) : {}), ...(k.touch ? { updated_at: at } : {}) }).map(([name, value]) => `${name} = ${put(value)}`);
    const words = names.map((name) => k.edit[name][0].toLowerCase()).join(', ');
    const [done] = await batch(db, [stmt(db, `UPDATE ${k.table} AS r SET ${columns.join(', ')} WHERE r.${k.id} = ?1 AND ${same.join(' AND ')}${k.editIf ? ` AND ${k.editIf[0]}` : ''}`, ...args),
      auditStaff(db, user, dpLogWords(k) + 'changed', id, at, true, { changed: words })]);
    if (!done.meta?.changes) fail(409, 'Somebody changed this a moment ago. Open it again and look at it first.');
    if (k.note) await run(k.note(db, id, words, user, at));
  }
  return json({ record: await dpOne(env, kind, id) });
}

// ---------- Archive, put back, delete, delete for good, keep ----------
const DP_ACTS = { archive: ['archived', 'r.shelf IS NULL'], delete: ['deleted', "r.shelf IS NOT 'deleted'"], restore: ['put back', 'r.shelf IS NOT NULL'], erase: ['deleted for good'], keep: ['kept'] };
const dpDone = (k, act) => (act === 'archive' && k.shelf === 'churn' ? 'churned' : DP_ACTS[act][0]); // the word of the log
async function dpPut(request, env, user, act) {
  const { items } = await readJson(request, 65536), db = env.DB, at = now(), { list } = readTogether(db), [word, still] = DP_ACTS[act];
  if (!Array.isArray(items) || !items.length || items.length > DP_ITEMS) fail(422, `Choose 1 to ${DP_ITEMS} records.`);
  const asked = new Map();
  for (const item of items) { const k = dpKind(item?.kind); asked.set(item.kind, (asked.get(item.kind) || new Set()).add(dpId(k, item.id))); }
  const never = await Promise.all([...asked.keys()].map((kind) => (act === 'delete' && DP_KINDS[kind].guard ? DP_KINDS[kind].guard(env) : null)));
  const found = await Promise.all([...asked].map(([kind, ids]) => { const k = DP_KINDS[kind]; return list(`SELECT r.${k.id} AS id, ${dpMark(k)} AS place, ${k.by ? 'c.id' : 'NULL'} AS customer, ${k.email || 'NULL'} AS email, ${dpStops(k)} ${dpFrom(k)} WHERE r.${k.id} ${dpIn}${k.base ? ` AND (${k.base})` : ''}`, JSON.stringify([...ids])); }));
  const left = [], writes = [], counted = [], told = [];
  let done = 0;
  for (const [i, [kind, ids]] of [...asked].entries()) {
    const k = DP_KINDS[kind], rows = new Map(found[i].map((row) => [row.id, row])), go = [], after = [];
    for (const id of ids) {
      const may = rows.has(id) ? never[i]?.(rows.get(id)) || dpMay(k, act, rows.get(id)) : DP_GONE;
      if (may === true) go.push(rows.get(id)); else left.push({ kind, id: String(id), why: may });
    }
    if (!go.length) continue;
    const list = JSON.stringify(go.map((row) => row.id));
    if (act === 'erase') { writes.push(...await dpErase(k, db, list, { user: user.email, at })); done += go.length; } else if (k.put) {
      const steps = k.put(db, list, act, user, at);
      writes.push(...steps.before || []);
      counted.push(writes.push(steps.count) - 1); // the lines of the log go by this one
      after.push(...steps.after || []);
      told.push([kind, list]);
    } else {
      if (k.out && act !== 'restore') writes.push(...k.out(db, list));
      const stop = (k.stop || []).filter((one) => dpStopsAct(one, act)).map(([when]) => ` AND NOT (${when})`).join('');
      counted.push(writes.push(stmt(db, `UPDATE ${k.table} AS r SET shelf = ?2, shelf_at = ?3, shelf_by = ?4${k.moves ? ', updated_at = ?5' : ''} WHERE r.${k.id} ${dpIn} AND ${still}${stop}`, list, act === 'restore' ? null : word, act === 'restore' ? null : at,
        act === 'restore' ? null : user.email, ...(k.moves ? [at] : []))) - 1);
    }
    // One line for each customer they belong to, so it stands in that customer's own history too.
    for (const customer of new Set(go.map((row) => row.customer))) {
      const theirs = go.filter((row) => row.customer === customer).map((row) => row.id);
      writes.push(trackActivity(db, 'staff', user, dpLogWords(k) + dpDone(k, act), theirs.length === 1 ? theirs[0] : '', at, { candidateId: customer, afterWrite: act !== 'erase', details: { n: theirs.length, ids: theirs.slice(0, 60) } }));
    }
    writes.push(...after);
  }
  const results = writes.length ? await batch(db, writes) : [];
  user.tracked = true; // an act that changed nothing is no news
  // What an account stands at follows from more than its mark, so the page is told how it stands now.
  const now_ = await Promise.all(told.map(([kind, ids]) => list(`SELECT ${dpHead(DP_KINDS[kind])} ${dpFrom(DP_KINDS[kind])} WHERE r.id ${dpIn}`, ids)));
  return json({ done: done + counted.reduce((sum, n) => sum + (results[n].meta?.changes || 0), 0), left, ...(told.length ? { rows: told.flatMap(([kind], i) => now_[i].map((row) => dpRow(kind, row))) } : {}) });
}
// The bell of a teammate says nothing about a record in the bin (noticeUsed, notices.mjs), so its lines go with it.
async function dpErase(k, db, ids, about) {
  const bell = Object.keys(NOTICE_TABLES).find((kind) => NOTICE_TABLES[kind] === k.table);
  return [...(k.gone ? await k.gone(db, ids, about) : [dpBin(db, k.table, ids, k.id)]),
    ...(bell ? [stmt(db, `DELETE FROM staff_notices WHERE ref_kind = ?2 AND many < 2 AND ref_id ${dpIn} AND NOT EXISTS (SELECT 1 FROM ${k.table} x WHERE x.id = ref_id)`, ids, bell)] : [])];
}
// "Delete" on another page of Operations (a website message, a task, a company) puts the record into the same bin. only: when it may not go.
const dpToBin = (db, table, id, user, at, only = '', ...args) => stmt(db, `UPDATE ${table} SET shelf = 'deleted', shelf_at = ?2, shelf_by = ?3 WHERE id = ?1 AND shelf IS NOT 'deleted'${only}`, id, at, user.email, ...args);

// Every night (retentionRun): what was deleted DP_DAYS ago goes for good. A job found goes with its own days (jobsNightly).
async function dpNightly(db, at) {
  const kinds = Object.values(DP_KINDS).filter((k) => k.shelf === true);
  const over = await batch(db, kinds.map((k) => stmt(db, `SELECT r.${k.id} AS id FROM ${k.table} r WHERE r.shelf = 'deleted' AND r.shelf_at < ?1 ORDER BY r.shelf_at LIMIT 200`, retentionBefore(at, DP_DAYS))));
  const writes = [];
  let n = 0;
  for (const [i, k] of kinds.entries()) {
    const ids = over[i].results.map((row) => row.id);
    if (ids.length) { writes.push(...await dpErase(k, db, JSON.stringify(ids), { user: 'retention', at, night: true })); n += ids.length; }
  }
  if (writes.length) await batch(db, writes);
  return n;
}

// A customer, or an account without a service, with everything of theirs and at once. The owner types the address of the account, and a service that still runs is ended first, so no paying customer goes by a slip.
// While it runs the account stands as one that is being deleted: nothing is sent for them any more. If something is in the way, they are as they were.
async function dpLeave(request, env, user) {
  const data = await readJson(request), id = field(data.id, 'Customer', 200, true), db = env.DB, at = now();
  const row = await stmt(db, `SELECT c.email, (SELECT MAX(expires_on) FROM customer_services s WHERE s.candidate_id = c.id AND s.removed_at IS NULL) AS until,
    EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS asked FROM candidates c WHERE c.id = ?`, id).first();
  if (!row) fail(404, DP_GONE);
  if (cleanEmail(data.email) !== cleanEmail(row.email)) fail(422, 'Type the email address of this account to delete it.');
  if ((await teamAccounts(env)).has(row.email.toLowerCase())) fail(409, DP_TEAMMATE);
  if (!row.asked && row.until && row.until >= todayInDublin()) fail(409, 'This customer has a service until ' + accessDayWords(row.until) + '. Take it away first, under Services in their window.');
  if (!row.asked) await run(stmt(db, 'INSERT OR IGNORE INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)', id, at));
  try {
    const answer = await serviceDeleteAccount(env, user, id);
    await run(auditStaff(db, user, 'Account data deletion approved', 'deleted-account', now()));
    return answer;
  } catch (error) {
    if (!row.asked) await run(stmt(db, 'DELETE FROM service_deletion_requests WHERE candidate_id = ? AND requested_at = ?', id, at));
    throw error;
  }
}

async function dataPageRoute(request, env, url, user) {
  const { pathname } = url;
  if (pathname !== '/api/staff/data' && !pathname.startsWith('/api/staff/data/')) return null;
  const { method } = request, part = pathname.slice('/api/staff/data/'.length);
  if (method === 'GET' && !part) return dpStart(env);
  if (method === 'GET' && part === 'list') return dpList(env, url);
  if (method === 'GET' && part === 'find') return dpFind(env, url);
  if (method === 'GET' && part === 'one') return json({ record: await dpOne(env, url.searchParams.get('kind'), url.searchParams.get('id')) });
  if (method === 'PATCH' && part === 'one') return dpChange(request, env, user);
  if (method === 'POST' && Object.hasOwn(DP_ACTS, part)) return dpPut(request, env, user, part);
  if (method === 'POST' && part === 'leave') return dpLeave(request, env, user);
  fail(404, 'This page was not found.');
}
