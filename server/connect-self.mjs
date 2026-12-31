// The connect email goes out by itself (Akshay, 28 Dec 2026; docs/JOB-MAILBOX.md): a step of the 5-minute job (automations.mjs). A customer who runs and never connected a mailbox gets the email once,
// 3 days later one reminder with a new link, and 3 days after that whoever has the customer gets one task. An email that a teammate sent counts as the first one, and nobody gets a third by itself.
// An address that is not at Gmail can not be connected this way: then the task comes at once, and the link goes by itself as soon as a Gmail stands there.
// An owner can turn it off: "Ask for the Gmail by itself" (team.autoConnect, engine-settings.mjs). A mailbox that was connected and stopped has its own way (applydeskMailboxHealth).
// Where it stands: automation_state connect-self:<customer>, { step: 0 nothing sent, 1 sent, 2 reminded, 3 a person has it, next: when to look again (null: never), told: the task about the address is made }.
const CONNECT_SELF = 'connect-self:';
const CONNECT_SELF_DAYS = 3;
const CONNECT_SELF_LOOK = 5; // customers in one run: their emails are asked for in one call
const CONNECT_SELF_CALLS = 14; // who is due (1), what stands in the way (5), the emails (1), a task (6), its mark (1)
const CONNECT_SELF_TASK = 'Ask for the job Gmail: ';
const CONNECT_SELF_ON = "(SELECT json_extract(value, '$.team.autoConnect') FROM crm_settings WHERE key = 'engine') IS NOT 0"; // on from the start
const connectLater = (at, days) => new Date(Date.parse(at) + days * 86400000).toISOString();
const connectSelfMark = (db, id, mark, at) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  CONNECT_SELF + id, JSON.stringify(mark), at);

const connectSelfNotes = {
  silent: (name) => `Two emails with the button went to ${name}, and no Gmail is connected yet. Without it we do not see what employers answer.\nCall or write to them: they press the button in our email and say yes at Google. A new email: Customers, Account, "Job mailbox", "Send again".`,
  address: (name) => `The email for applications of ${name} is not at Gmail, so the button does not work for it.\nAsk them to make a free Gmail only for job applications, and to write it on their dashboard as "Email for applications". The email with the button then goes to them by itself.`,
};

// Returns { asked: the customers whose email goes out now, tasks: how many were made }. One query when nobody is due.
async function connectSelf(env, at = now()) {
  const result = { asked: [], tasks: 0 };
  if (!jobMailboxEnabled(env)) return result;
  const db = env.DB;
  const rows = await all(stmt(db, `SELECT a.candidate_id AS id, s.value AS mark, CASE WHEN ${connectOpenedHere('l')} THEN NULL ELSE l.asked_at END AS asked, (SELECT value FROM crm_settings WHERE key = 'support') AS support
    FROM applydesk_autopilot a LEFT JOIN automation_state s ON s.key = '${CONNECT_SELF}' || a.candidate_id LEFT JOIN connect_links l ON l.candidate_id = a.candidate_id
    WHERE a.running = 1 AND ${CONNECT_SELF_ON} AND (s.value IS NULL OR s.value ->> '$.next' <= ?1)
      AND NOT EXISTS (SELECT 1 FROM job_mailboxes b WHERE b.candidate_id = a.candidate_id)
      AND NOT EXISTS (SELECT 1 FROM job_inboxes i WHERE i.candidate_id = a.candidate_id AND i.secret_hash IS NOT NULL AND i.heard_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = a.candidate_id)
    ORDER BY s.value IS NOT NULL, l.asked_at IS NOT NULL, s.value ->> '$.next', a.candidate_id LIMIT ${CONNECT_SELF_LOOK}`, at));
  if (!rows.length) return result;
  // The first email goes with the start, at any hour: somebody pressed Start, and the email about that goes too. A reminder waits for the support hours.
  const open = applydeskTeamHours(crmSettingOf('support', rows[0].support).hours, at), writes = [], tell = [];
  const due = rows.map(({ support, ...row }) => ({ ...row, mark: { step: 0, next: null, told: false, ...jsonOr(row.mark, {}) } })).filter((row) => {
    const until = row.asked ? connectLater(row.asked, CONNECT_SELF_DAYS) : '';
    if (until > at) { writes.push(connectSelfMark(db, row.id, { ...row.mark, step: Math.max(row.mark.step, 1), next: until }, at)); return false; }
    return open || !(row.mark.step || row.asked);
  });
  const people = due.length ? await connectPeople(env, due.map((row) => row.id), at) : [];
  for (const { id, mark, asked } of due) {
    const person = people.find((item) => item.id === id), later = () => writes.push(connectSelfMark(db, id, { ...mark, next: connectLater(at, 1) }, at));
    if (person.code === 'address' && !mark.told) tell.push({ person, why: 'address', mark: { ...mark, told: true, next: connectLater(at, 1) } });
    else if (person.code) later();
    else if (mark.step >= 2) tell.push({ person, why: 'silent', mark: { ...mark, step: 3, next: null } });
    else {
      const again = Boolean(mark.step || asked), [link, queue, older] = await connectWrites(env, id, { by: 'system', at, again });
      writes.push(link, queue, trackActivity(db, 'system', applydeskSystem(), again ? 'Job mailbox: reminder to connect, by itself' : 'Job mailbox: connect email, by itself', id, at, { candidateId: id, afterWrite: true }), older,
        connectSelfMark(db, id, { ...mark, step: again ? 2 : 1, next: connectLater(at, CONNECT_SELF_DAYS) }, at));
      result.asked.push(id);
    }
  }
  if (writes.length) await batch(db, writes);
  // One task in a run: each takes a handful of calls. The others are still due in the next one.
  for (const { person, why, mark } of tell.slice(0, 1)) {
    if (await applydeskKeyedTask(env, db, at, 'connect-task:' + person.id + ':' + why, CONNECT_SELF_TASK + person.name, connectSelfNotes[why](person.name) + '\nThis task closes by itself when the Gmail is connected.',
      todayInDublin(Date.parse(at)), { customer: person.id })) result.tasks += 1;
    await connectSelfMark(db, person.id, mark, at).run();
  }
  return result;
}
