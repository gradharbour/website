// Forgetting a person: what the two ways of deleting share, "Deleting a customer" (application-admin.mjs) and "Erase" in Contacts
// (crm-records.mjs). Neither can be undone. So what is this person's goes, what is somebody else's stays, and where nothing says whose it
// is, it stays too and the owner is told (review of 24 Dec 2026). Tested in check-backend-safety.mjs (83) and check-crm-records.mjs (C4).
//
// gone, the person both functions below work on:
//   account  the id of the customer account, '' for a person in Contacts who has none
//   emails   every address of theirs, in small letters
//   outside  the same without the addresses of the team and the company (forgetOurs)
//   people   the ids of the records in Contacts that go

// The addresses of the team and of the company, as a Set. Somebody may have tried a form with one of them. It stands in tasks, mails and
// notes about everybody, and a teammate signs in with it, so only the record and its forms go with such an address.
async function forgetOurs(env) {
  return new Set([...(await crmTeam(env)).map((person) => person.email), cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL) || COMPANY_EMAIL_DEFAULT, INBOUND_ADDRESS]);
}

// What belongs to a customer account: { emails, goes, apart }. emails: the address they sign in with, the job mailbox they connected, their address for applications and their confirmed personal one (not
// one that is ours, has another account, or is in Contacts for somebody with another account, as when two people share it), and the
// addresses of goes. goes: the records in Contacts of these addresses, the ones the team merged into them, and the older one they were
// merged into. A record whose address has another account belongs to somebody the team keeps. It stays (apart) and stands on its own again.
async function forgetContacts(db, id, email, ours) {
  const found = await all(stmt(db, `WITH theirs AS (SELECT lower(address) AS address FROM job_mailboxes WHERE candidate_id = ?1 UNION SELECT lower(jobs_email) FROM customer_addresses WHERE candidate_id = ?1 AND jobs_email IS NOT NULL
        UNION SELECT lower(personal_email) FROM customer_addresses WHERE candidate_id = ?1 AND personal_proven_at IS NOT NULL),
      mine AS (SELECT ?2 AS email UNION SELECT m.address FROM theirs m WHERE m.address NOT IN (SELECT value FROM json_each(?3)) AND NOT EXISTS (SELECT 1 FROM candidates c WHERE lower(c.email) = m.address AND c.id <> ?1)
        AND NOT EXISTS (SELECT 1 FROM crm_people p JOIN crm_people o ON o.id = COALESCE(p.merged_into, p.id) OR o.merged_into = COALESCE(p.merged_into, p.id) WHERE p.email = m.address
          AND (o.candidate_id <> ?1 OR EXISTS (SELECT 1 FROM candidates c WHERE lower(c.email) = lower(o.email) AND c.id <> ?1)))),
      root AS (SELECT id FROM crm_people WHERE candidate_id = ?1 OR email IN (SELECT email FROM mine)
        OR (candidate_id IS NULL AND id IN (SELECT merged_into FROM crm_people WHERE email IN (SELECT email FROM mine))))
    SELECT NULL AS id, email, '' AS name, NULL AS mergedInto, 1 AS root, NULL AS account FROM mine
    UNION ALL SELECT p.id, lower(p.email), trim(p.first_name || ' ' || p.last_name), p.merged_into, p.id IN root,
      (SELECT c.id FROM candidates c WHERE lower(c.email) = lower(p.email) AND c.id <> ?1)
    FROM crm_people p WHERE p.id IN root OR p.merged_into IN root ORDER BY 2`, id, email, JSON.stringify([...ours])));
  const rows = found.filter((row) => row.id);
  const stays = new Set(rows.filter((row) => row.account).map((row) => row.id));
  const goes = rows.filter((row) => !stays.has(row.id) && (row.root || !stays.has(row.mergedInto)));
  return { goes, apart: rows.filter((row) => row.account && (row.root || goes.some((other) => other.id === row.mergedInto))),
    emails: [...new Set([...found.filter((row) => !row.id), ...goes].map((row) => row.email))].filter(Boolean) };
}

// A call that is still to come stands in the team's calendar with their name, and only "Cancel call" takes it out there. So that comes
// first, and a deletion waits until the calendar has followed, but never longer than two hours. A call whose message was deleted has no
// such button any more (possible until 23 Dec 2026). It stops nothing. Answers whether the calendar may hold a call of theirs afterwards:
// one that is over, or one that was not taken out (crmBridgeDone in crm.mjs clears calendar_event_id of the others).
async function forgetCalls(db, { account, emails }) {
  const calls = await all(stmt(db, `SELECT c.starts_at AS startsAt, c.status = 'booked' AND c.starts_at > ?3 AND e.id IS NOT NULL AS coming, e.spam_status = 'spam' AS spam,
      EXISTS (SELECT 1 FROM crm_jobs j WHERE j.ref_id = c.id AND j.topic = 'calendar-cancel' AND j.done_at IS NULL AND j.created_at > ?4) AS leaving,
      c.calendar_event_id IS NOT NULL AS stands
    FROM intro_calls c LEFT JOIN public_enquiries e ON e.id = c.enquiry_id
    WHERE c.candidate_id = ?1 OR (c.candidate_id IS NULL AND lower(c.email) IN (SELECT value FROM json_each(?2))) ORDER BY c.starts_at`,
  account, JSON.stringify(emails), now(), new Date(Date.now() - 2 * 3600000).toISOString()));
  const next = calls.find((call) => call.coming);
  if (next) fail(409, 'Cancel their call on ' + introCallLabel(next.startsAt) + ' first: find their message under Messages > Website'
    + (next.spam ? ' (set Spam to “Show everything”)' : '') + ' and choose “Cancel call” under “More”.');
  if (calls.some((call) => call.leaving)) fail(409, 'Their cancelled call is still being taken out of the calendar. Try again in a few minutes.');
  return calls.some((call) => call.stands);
}

// The statements that remove everything of theirs outside Contacts and the account: what they sent us, what waits to be sent to them, a
// log-in, and what the activity log says about their attempts to sign in. The last one reads where an address of theirs stays (forgetStays).
function forgetElsewhere(db, { account, emails, outside }, user) {
  const any = JSON.stringify(emails), away = JSON.stringify(outside);
  const list = (number) => `(SELECT value FROM json_each(?${number}))`;
  const calls = `(candidate_id = ?1 OR (candidate_id IS NULL AND lower(email) IN ${list(2)}))`;
  return [
    // Found by address and through their forms, so these go before the forms do. booking_mail goes with its form. A draft or an email that
    // is filed under another customer is that customer's: two people may use one address.
    stmt(db, `DELETE FROM mail_drafts WHERE (lower(to_email) IN ${list(3)} AND COALESCE(candidate_id, ?1) = ?1) OR lead_id IN (SELECT id FROM funnel_leads WHERE lower(email) IN ${list(2)})`,
      account, any, away),
    stmt(db, `DELETE FROM crm_jobs WHERE lower(recipient) IN ${list(3)} OR ref_id IN (SELECT id FROM intro_calls WHERE ${calls}
      UNION SELECT id FROM funnel_leads WHERE lower(email) IN ${list(2)} UNION SELECT id FROM public_enquiries WHERE lower(reply_email) IN ${list(2)})`, account, any, away),
    stmt(db, `DELETE FROM pilot_notice_deliveries WHERE lower(recipient) IN ${list(1)}`, away),
    stmt(db, `DELETE FROM mailing_sends WHERE email IN ${list(1)}`, away), // the numbers of the mailing stay
    stmt(db, `DELETE FROM inbound_mail WHERE (lower(from_address) IN ${list(3)} AND COALESCE(candidate_id, ?1) = ?1)
      OR enquiry_id IN (SELECT id FROM public_enquiries WHERE lower(reply_email) IN ${list(2)})`, account, any, away),
    stmt(db, `DELETE FROM intro_calls WHERE ${calls}`, account, any),
    stmt(db, `DELETE FROM funnel_leads WHERE lower(email) IN ${list(1)}`, any),
    stmt(db, `DELETE FROM public_enquiries WHERE lower(reply_email) IN ${list(1)}`, any),
    stmt(db, `DELETE FROM early_access_signups WHERE lower(email) IN ${list(1)}`, any),
    stmt(db, `UPDATE staff_tasks SET contact_email = NULL WHERE lower(contact_email) IN ${list(1)}`, away),
    // The log-in: Google sessions by account id; password, codes, wrong-password count and sessions of an email account by address.
    stmt(db, `DELETE FROM account_sessions WHERE account_id = ?1 OR lower(email) IN ${list(2)}`, account, away),
    ...['account_passwords', 'account_password_failures', 'account_email_codes'].map((table) => stmt(db, `DELETE FROM ${table} WHERE lower(email) IN ${list(1)}`, away)),
    // Before somebody is signed in, the log holds the address they typed (trackAccountEvent). What happened stays.
    stmt(db, `UPDATE staff_activity SET actor_id = 'deleted-account', actor_email = 'deleted account', candidate_id = NULL, details = NULL,
        subject_id = CASE WHEN actor_kind = 'visitor' OR subject_id = actor_id THEN 'deleted-account' ELSE subject_id END
      WHERE actor_kind IN ('customer', 'visitor') AND lower(actor_email) IN ${list(1)}`, away),
    // Somebody at an employer (Hiring contacts). The team's other tools hold this address too and read the do-not-contact list by address, so
    // it moves there. A customer's record that an email went to them stays, without the address. The inbox of a company (jobs@...) is the
    // company's, also when this person once wrote from it: it stays, without a name.
    stmt(db, `INSERT OR IGNORE INTO hiring_contact_optouts (email, source, recorded_by, recorded_at)
      SELECT lower(email), 'gradharbour', ?2, ?3 FROM hiring_contacts WHERE kind <> 'inbox' AND lower(email) IN ${list(1)}`, away, user.email, now()),
    stmt(db, `UPDATE hiring_contact_optouts SET reason = 'Asked to be forgotten' WHERE lower(email) IN ${list(1)}`, away),
    stmt(db, `DELETE FROM hiring_contacts WHERE kind <> 'inbox' AND lower(email) IN ${list(1)}`, away),
    stmt(db, `UPDATE hiring_contacts SET full_name = NULL, title = NULL WHERE lower(email) IN ${list(1)}`, away),
    stmt(db, `UPDATE hiring_contact_sends SET email = 'deleted contact ' || id
      WHERE lower(email) IN ${list(1)} AND lower(email) NOT IN (SELECT lower(email) FROM hiring_contacts)`, away),
    ...outreachForgetPerson(db, list(1), away, now()),
    // shared: somebody who stays uses one of their addresses too. It is that customer's job mailbox, has drafts or emails filed under that
    // customer, or it is the job mailbox of the person who goes and was left out of emails (forgetContacts).
    stmt(db, `SELECT 'list' AS stays WHERE EXISTS (SELECT 1 FROM hiring_contact_optouts WHERE lower(email) IN ${list(2)})
      UNION ALL SELECT 'inbox' WHERE EXISTS (SELECT 1 FROM hiring_contacts WHERE lower(email) IN ${list(2)})
      UNION ALL SELECT 'shared' WHERE EXISTS (SELECT 1 FROM job_mailboxes WHERE (candidate_id <> ?1 AND lower(address) IN ${list(2)}) OR (candidate_id = ?1 AND lower(address) NOT IN ${list(3)}))
        OR EXISTS (SELECT 1 FROM mail_drafts WHERE lower(to_email) IN ${list(2)}) OR EXISTS (SELECT 1 FROM inbound_mail WHERE lower(from_address) IN ${list(2)})`, account, away, any),
  ];
}

// What stays, as the owner reads it afterwards (whatStays in dist/staff-crm-kit.js): 'chat', 'calendar', 'lists', 'name', 'list', 'inbox', 'shared'.
const forgetStays = (chats, calendar, texts, addresses) => [...(chats.stays ? ['chat'] : []), ...(calendar ? ['calendar'] : []), ...(texts.lists ? ['lists'] : []),
  ...(texts.single ? ['name'] : []), ...addresses.results.map((row) => row.stays)];

// The last 9 digits of phone numbers as people type them. 01 234 5678 is an Irish number without its country code; "(0)" and the 0 after a country code are not part
// of any number. A number with fewer digits says nothing, so it is left out.
const phoneEnds = (phones) => phones.map((phone) => String(phone ?? '').replace(/\(\s*0\s*\)/, '').replace(/\D/g, '').replace(/^00/, '').replace(/^0/, '353'))
  .filter((digits) => digits.length >= 9).map((digits) => digits.slice(-9));

// Their WhatsApp chats: { ids, stays }. A chat is theirs when the last 9 digits of a number they gave are the same (087 555 0101 and
// +353 87 555 0101 are one number). It stays when somebody else gave that number too: another contact, another customer, or a form from
// another address. There 8 digits are enough, a whole number in Singapore or Norway, because a doubt keeps the chat.
async function forgetChats(db, { account, emails, people }) {
  const theirs = [account, JSON.stringify(emails), JSON.stringify(people)];
  const phones = await all(stmt(db, `SELECT phone FROM crm_people WHERE id IN (SELECT value FROM json_each(?3))
    UNION SELECT phone FROM funnel_leads WHERE lower(email) IN (SELECT value FROM json_each(?2))
    UNION SELECT phone FROM intro_calls WHERE candidate_id = ?1 OR lower(email) IN (SELECT value FROM json_each(?2))
    UNION SELECT json_extract(profile_json, '$.phone') FROM application_permissions WHERE candidate_id = ?1
    UNION SELECT json_extract(profile_json, '$.phone') FROM onboarding_drafts WHERE candidate_id = ?1`, ...theirs));
  const numbers = JSON.stringify(phoneEnds(phones.map(({ phone }) => phone)));
  const same = (column) => `${recLastDigits(column, 8)} = substr(w.wa_id, -8)`;
  const chats = await all(stmt(db, `SELECT w.id, EXISTS (SELECT 1 FROM crm_people o WHERE o.id NOT IN (SELECT value FROM json_each(?3)) AND ${same('o.phone')})
      OR EXISTS (SELECT 1 FROM funnel_leads o WHERE lower(o.email) NOT IN (SELECT value FROM json_each(?2)) AND ${same('o.phone')})
      OR EXISTS (SELECT 1 FROM intro_calls o WHERE o.candidate_id IS NOT ?1 AND (o.candidate_id IS NOT NULL OR lower(o.email) NOT IN (SELECT value FROM json_each(?2)))
        AND ${same('o.phone')})
      OR EXISTS (SELECT 1 FROM application_permissions o WHERE o.candidate_id <> ?1 AND ${same("json_extract(o.profile_json, '$.phone')")})
      OR EXISTS (SELECT 1 FROM onboarding_drafts o WHERE o.candidate_id <> ?1 AND ${same("json_extract(o.profile_json, '$.phone')")}) AS shared
    FROM wa_chats w WHERE substr(w.wa_id, -9) IN (SELECT value FROM json_each(?4))`, ...theirs, numbers));
  return { ids: chats.filter((chat) => !chat.shared).map((chat) => chat.id), stays: chats.filter((chat) => chat.shared).length };
}

// The statements that remove those chats. Of somebody who sent STOP the bare number stays, so that no message ever goes there again
// (promised in dist/privacy.html, and the same as retentionRun).
const forgetChatRows = (db, ids) => ids.length ? [
  stmt(db, 'DELETE FROM wa_messages WHERE chat_id IN (SELECT value FROM json_each(?))', JSON.stringify(ids)),
  stmt(db, `UPDATE wa_chats SET name = '', assigned_to = NULL, handoff_reason = '', handoff_at = NULL, last_in_at = NULL
    WHERE opted_out = 1 AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids)),
  stmt(db, 'DELETE FROM wa_chats WHERE opted_out = 0 AND id IN (SELECT value FROM json_each(?))', JSON.stringify(ids)),
] : [];

// What the team wrote is the team's work, so it stays, without the person. For each table its texts, the most letters each of them takes,
// and which rows are about the person. A text inside a JSON value also says how it is read (from) and saved (set). In these statements
// emails, people and tasks are theirs (FORGET_WITH), and ?4 is their account.
const FORGET_TEXTS = [
  { table: 'staff_tasks', texts: { title: 160, notes: 4000, checklist: 8000 }, about: 't.id IN tasks' },
  { table: 'staff_task_comments', texts: { body: 2000 }, about: 't.task_id IN tasks',
    around: "(SELECT title || ' ' || COALESCE(notes, '') || ' ' || checklist FROM staff_tasks WHERE id = t.task_id)" },
  { table: 'staff_projects', texts: { name: 80, description: 2000 }, about: '0' },
  { table: 'crm_deals', texts: { name: 160, lost_reason: 200 }, about: 't.person_id IN people' },
  { table: 'crm_activities', texts: { subject: 200, body: 4000 }, about: 't.person_id IN people OR t.deal_id IN (SELECT id FROM crm_deals WHERE person_id IN people)' },
  // News for the team: the rows without an address hold the text (notices.mjs).
  { table: 'staff_notices', from: "(SELECT id, title, COALESCE(body, '') AS body FROM staff_notices WHERE email = '')", texts: { title: 80, body: 500 }, about: '0' },
  // What the team asks the tool for one customer, and its answer, may name somebody else. Their own orders and notes go with the account.
  { table: 'engine_orders', from: '(SELECT * FROM engine_orders WHERE candidate_id IS NOT ?4)', texts: { note: 500, message: 300 }, about: '0' },
  { table: 'engine_settings', key: 'candidate_id', from: `(SELECT candidate_id AS id, json_extract(settings_json, '$."gh.note"') AS note FROM engine_settings
    WHERE candidate_id IS NOT ?4)`,
    texts: { note: 600 }, about: '0', set: (value) => `settings_json = json_set(settings_json, '$."gh.note"', ${value}), version = version + 1` },
];
const FORGET_WITH = `WITH emails AS (SELECT value FROM json_each(?1)), people AS (SELECT value FROM json_each(?2)), words AS (SELECT value FROM json_each(?3)),
  tasks AS (SELECT id FROM staff_tasks WHERE candidate_id = ?4 OR lower(contact_email) IN emails OR enquiry_id IN (SELECT id FROM public_enquiries WHERE lower(reply_email) IN emails))`;

// A text with its spaces, hyphens and apostrophes as single spaces, to find a name inside a longer one (Ann Kelly in Mary Ann Kelly-Byrne).
const forgetSpaced = (value) => `' ' || replace(replace(replace(lower(${value}), '-', ' '), '''', ' '), '’', ' ') || ' '`;

// Takes the person out of those texts: { queries, left, lists, single }. The texts are read first and changed here, because SQL also replaces inside other
// words: with a customer called Ana, "Analyst" became "a deleted customerlyst" in every task (QA 23 Dec 2026).
//   * Their address goes from every text.
//   * A text that is about them loses every name they used, also a first name on its own. So does a text that holds their address, but there
//     a name that somebody who stays has too is kept.
//   * In any other text the words may mean somebody or something else ("HR Team", "Application Support", another Rahul Sharma). There only
//     the full name of a customer goes, written as a name, when nobody else has it. A contact's name stays there.
//   * The longer name of somebody who stays (Mary Ann Kelly) is never touched when Ann Kelly goes.
//   * A teammate who had a customer account keeps their name in what is not about that account, as the team's addresses do.
// left: how many texts still hold their full name for one of these reasons, in any capitals. The owner reads it after the deletion.
// lists: a list saved in Contacts holds their full name or address. It is the team's and may find others too, so the owner looks at it.
// single: they are known by one name only. In a text that is not about them it may be anybody's, so it stays and is not counted.
async function forgetTexts(db, { account, emails, outside, people }) {
  const theirs = [account, JSON.stringify(emails), JSON.stringify(people)];
  const instead = account ? 'a deleted customer' : 'a deleted contact';
  const tidy = (list) => [...new Set(list.map(({ name }) => String(name ?? '').replace(/\s+/g, ' ').trim()).filter((name) => name.length > 1))];
  // Every name they are known by: in their profile, in the application form or its draft, in Contacts and on the website's forms.
  const names = tidy(await all(stmt(db, `SELECT name FROM candidate_profiles WHERE candidate_id = ?1
    UNION SELECT json_extract(profile_json, '$.name') FROM application_permissions WHERE candidate_id = ?1
    UNION SELECT json_extract(profile_json, '$.name') FROM onboarding_drafts WHERE candidate_id = ?1
    UNION SELECT first_name || ' ' || last_name FROM crm_people WHERE id IN (SELECT value FROM json_each(?3))
    UNION SELECT name FROM (SELECT customer_name AS name FROM public_enquiries WHERE lower(reply_email) IN (SELECT value FROM json_each(?2))
      UNION SELECT name FROM funnel_leads WHERE lower(email) IN (SELECT value FROM json_each(?2))
      UNION SELECT name FROM intro_calls WHERE candidate_id = ?1 OR lower(email) IN (SELECT value FROM json_each(?2)))`, ...theirs))).slice(0, 40);
  // SQLite's lower() knows only A to Z, so a name is looked for in every way it can be written: as it is, small, in capitals and like a name.
  const ways = (name) => [name, name.toLowerCase(), name.toUpperCase(), name.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase())];
  // The names of everybody who stays that are the same or have one of these names inside.
  const others = names.length ? tidy(await all(stmt(db, `SELECT DISTINCT n.name FROM (SELECT first_name || ' ' || last_name AS name FROM crm_people WHERE id NOT IN (SELECT value FROM json_each(?3))
      UNION SELECT name FROM candidate_profiles WHERE candidate_id <> ?1
      UNION SELECT json_extract(profile_json, '$.name') FROM application_permissions WHERE candidate_id <> ?1
      UNION SELECT json_extract(profile_json, '$.name') FROM onboarding_drafts WHERE candidate_id <> ?1
      UNION SELECT name FROM (SELECT customer_name AS name FROM public_enquiries WHERE COALESCE(lower(reply_email), '') NOT IN (SELECT value FROM json_each(?2))
        UNION SELECT name FROM funnel_leads WHERE lower(email) NOT IN (SELECT value FROM json_each(?2))
        UNION SELECT name FROM intro_calls WHERE candidate_id IS NOT ?1 AND lower(email) NOT IN (SELECT value FROM json_each(?2)))) n
    WHERE EXISTS (SELECT 1 FROM json_each(?4) w WHERE instr(${forgetSpaced('n.name')}, ${forgetSpaced('w.value')}) > 0) LIMIT 1000`,
  ...theirs, JSON.stringify(names.flatMap(ways))))) : [];

  const fullNames = names.filter((name) => name.includes(' '));
  const key = (text) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  const mine = new Set(names.map(key));
  const shared = outside.length < emails.length ? mine : new Set(others.map(key).filter((name) => mine.has(name)));
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ /g, '\\s+');
  // joana@example.com, ana@example.com.br and o'ana@example.com are not ana@example.com.
  const address = outside.length ? new RegExp(`(?<![\\p{L}\\p{N}_][.%+'&-]?)(?:${outside.map(literal).join('|')})(?![\\p{L}\\p{N}_]|[.-][\\p{L}\\p{N}_])`, 'giu') : null;
  // Any address is passed over whole, so no name inside it changes. The longest name comes first.
  const known = new RegExp(['[^\\s<>(),;:"]+@[^\\s<>(),;:"]+', ...[...new Set([...names, ...others])].sort((a, b) => b.length - a.length).map(literal)].join('|'), 'giu');
  // A name ends where the word ends: not in "Annabel", "Ann Kelly-Byrne" or "Mary O'Neill", but in "Ann Kelly's". Languages that write
  // without spaces between words have no such end.
  const letter = '(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}])[\\p{L}\\p{M}]';
  const before = new RegExp(`${letter}['’-]?$`, 'u'), after = new RegExp(`^(?:${letter}|-\\p{Lu}|['’]\\p{Lu}\\p{L})`, 'u');
  // Written like a name: "Will Power", not "will power". Letters that have no capitals count as well.
  const capital = (word) => { const first = word.match(/\p{L}/u)?.[0] ?? ''; return first === first.toUpperCase(); };
  const asName = (text) => { const words = text.split(/\s+/); return capital(words[0]) && capital(words.at(-1)); };

  const without = (text, row) => (address ? text.replace(address, instead) : text).replace(known, (match, at, whole) => {
    const name = key(match);
    if (!mine.has(name) || before.test(whole.slice(Math.max(0, at - 2), at)) || after.test(whole.slice(at + match.length, at + match.length + 3))) return match;
    const full = name.includes(' ');
    const goes = row.about || (row.near ? !shared.has(name) : account && full && !shared.has(name));
    if (goes && (full && (row.about || row.near) || asName(match))) return instead;
    if (full) row.left = true;
    return match;
  });
  // At the limit of its column, and not in the middle of an emoji.
  const cut = (text, most) => text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '');
  const words = JSON.stringify([...new Set([...outside, ...fullNames.flatMap(ways)].flatMap((text) => [text, JSON.stringify(text).slice(1, -1)]))]); // a checklist is JSON: Pat \"Paddy\" Byrne
  const found = await batch(db, [...FORGET_TEXTS.map(({ table, texts, about, around = "''", from = table }) => stmt(db, `${FORGET_WITH} SELECT t.id, ${Object.keys(texts).map((column) => 't.' + column).join(', ')},
      (${about}) AS about, ${around} AS around FROM ${from} t
    WHERE about OR EXISTS (SELECT 1 FROM words WHERE instr(lower(${Object.keys(texts).map((column) => `COALESCE(t.${column}, '')`).join(" || ' ' || ")}), lower(value)) > 0)`,
  JSON.stringify(outside), JSON.stringify(people), words, account)),
  stmt(db, "SELECT name || ' ' || COALESCE((SELECT group_concat(value, ' ') FROM json_each(filter)), '') AS text FROM crm_lists"),
  stmt(db, "SELECT DISTINCT subject_id AS name FROM staff_activity WHERE action = 'Saved a Contacts list'")]);
  const [saved, logged] = found.slice(-2);
  // Compared here, because SQL's lower() leaves Ö and Ł as they are. The same marks are taken off as in the search of Contacts.
  const fold = (text) => searchText(text.normalize('NFC'));
  const anyName = fullNames.length ? new RegExp(fullNames.map((name) => literal(fold(name))).join('|'), 'u') : null;
  const lists = saved.results.some(({ text }) => (address && text.search(address) >= 0) || anyName?.test(fold(text)));

  let left = 0;
  const queries = FORGET_TEXTS.flatMap(({ table, texts, key: id = 'id', set }, index) => {
    const changed = Object.fromEntries(Object.keys(texts).map((column) => [column, []]));
    for (const row of found[index].results) {
      const steps = row.checklist ? JSON.parse(row.checklist).map((step) => ({ ...step, text: String(step.text) })) : [];
      const written = Object.keys(texts).map((column) => column === 'checklist' ? steps.map((step) => step.text).join('\n') : row[column] ?? '');
      row.near = Boolean(address) && [...written, row.around].some((text) => text.search(address) >= 0);
      for (const [column, most] of Object.entries(texts)) {
        if (row[column] == null) continue;
        // "a deleted customer" is longer than a short name, so a text is cut at the limit of its column: one full title stopped a whole
        // deletion (QA 23 Dec 2026). A checklist that grows too long has its steps cut, so that none of them is lost.
        const text = column === 'checklist'
          ? [200, 100].map((length) => JSON.stringify(steps.map((step) => ({ ...step, text: cut(without(step.text, row), length) })))).find((list) => list.length <= most)
          : cut(without(row[column], row), most);
        if (text !== row[column]) changed[column].push({ id: row.id, text });
      }
      if (row.left) left += 1;
    }
    return Object.entries(changed).filter(([, rows]) => rows.length).map(([column, rows]) => {
      const text = `(SELECT json_extract(value, '$.text') FROM json_each(?1) WHERE json_extract(value, '$.id') = ${table}.${id})`;
      return stmt(db, `UPDATE ${table} SET ${set ? set(text) : column + ' = ' + text} WHERE ${table}.${id} IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`, JSON.stringify(rows));
    });
  });

  // Until 24 Dec 2026 the activity log held the name of a saved list. A log does not need their name, so it goes in any case.
  for (const { name } of logged.results) {
    const text = without(name, { about: true });
    if (text !== name) queries.push(stmt(db, "UPDATE staff_activity SET subject_id = ? WHERE action = 'Saved a Contacts list' AND subject_id = ?", text, name));
  }
  return { queries, left, lists, single: names.length > 0 && !fullNames.length };
}
