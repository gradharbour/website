// The helper inside a job mailbox (scripts/job-mailbox.gs.txt, a Google Apps Script that belongs to that mailbox). It sends what GradHarbour hands it, from the customer's own
// address, and once a day it brings the mails of the last two days that never arrived by forwarding. GradHarbour holds nothing that opens the mailbox: the helper asks, we answer.
// Its key works for this one mailbox and these three routes, and the team can take it back.
//   POST /api/mailbox/hello   { code, address, version } -> { key }. The code is good once and for half an hour, the address must be the customer's address for applications
//   POST /api/mailbox/next    { address, version } -> { askAgainAt }, with { mail } or { look } when there is something to send or to look for
//   POST /api/mailbox/report  { results: [...] } what it did; { seen: [Message-IDs] } -> { missing: [...] }; or one missing mail as it is (message/rfc822)
// A key that is not known any more, or whose customer was deleted, gets 410, and the helper stops itself.
const MAILBOX_ASK_MINUTES = 120;
const MAILBOX_SEEN = 300;

// ---------- For the HR emails (part 18). Until then nothing is handed out. ----------
// mailbox: { candidateId, address, provenAddress, name, connectedAt, canSend, consentAt, forwardingOk }. provenAddress is what the helper read from its own Google account in this very question.
// outreachNext answers { mail, askAgainAt } or { look, askAgainAt }: at most one email, { id, to, subject, text, html, messageId, thread, sendBefore, cv }.
async function outreachNext() { return null; }
// report: { id, act, result, gmailId, threadId, rfcId, error }. An id of another customer is refused.
async function outreachReport() { return null; }

const mailboxGone = () => json({ error: 'This key is not valid any more. The helper stops.', stop: true }, 410);

async function mailboxHello(request, env) {
  const db = env.DB, at = now(), sent = await readJson(request, 1000);
  const code = field(sent.code, 'Code', 40, true).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-');
  const address = cleanEmail(sent.address), version = field(sent.version, 'Version', 20) || null, hash = await mailboxHash('code:' + code);
  const box = await stmt(db, MAILBOX_ROW + ' WHERE i.helper_code_hash = ? AND i.helper_code_until > ?', hash, at).first();
  if (!box || box.deleting) fail(403, 'This code is not valid any more. Make a new one in Operations: open the customer, Account, "Job mailbox", "Connect".');
  const wanted = box.jobsEmail || box.email;
  if (!address || !sameMailbox(address, wanted)) fail(409, 'This is the mailbox ' + (address || 'without an address') + ', and the code belongs to another one. Open Google with the customer\'s address for applications, as Operations shows it, and paste the helper there.');
  const key = randomWord(40, MAILBOX_LETTERS);
  const [done] = await batch(db, [stmt(db, `UPDATE job_inboxes SET helper_key_hash = ?1, helper_address = ?2, helper_version = ?3, helper_since = ?4, helper_heard_at = ?4, helper_code_hash = NULL, helper_code_until = NULL
      WHERE candidate_id = ?5 AND helper_code_hash = ?6 AND helper_code_until > ?4 RETURNING candidate_id`, await mailboxHash('key:' + key), address, version, at, box.id, hash),
  trackActivity(db, 'system', applydeskSystem(), 'Job mailbox: helper connected', box.id, at, { candidateId: box.id, afterWrite: true })]);
  if (!done.results?.length) fail(403, 'This code was used a moment ago. Make a new one in Operations.');
  return json({ key, address: wanted });
}

async function mailboxNext(env, box, sent, at) {
  const provenAddress = cleanEmail(sent.address), address = box.jobsEmail || box.email;
  await stmt(env.DB, 'UPDATE job_inboxes SET helper_heard_at = ?1, helper_version = COALESCE(?2, helper_version) WHERE candidate_id = ?3', at, field(sent.version, 'Version', 20) || null, box.id).run();
  const later = (minutes) => new Date(Date.parse(at) + minutes * 60000).toISOString();
  // An account that is being deleted: nothing leaves in its name. The key ends with the account.
  if (box.deleting) return json({ askAgainAt: later(24 * 60) });
  if (!sameMailbox(provenAddress, address)) return json({ askAgainAt: later(24 * 60), wrongMailbox: true });
  const mailbox = { candidateId: box.id, address, provenAddress, connectedAt: box.helperSince, canSend: true, forwardingOk: Boolean(box.heardAt && box.heardAt > applydeskHoursAgo(at, JOBS_SILENT_DAYS * 24)) };
  const next = await outreachNext(env, mailbox, at);
  return json({ askAgainAt: later(MAILBOX_ASK_MINUTES), ...(next || {}) });
}

async function mailboxReport(request, env, box, at) {
  const db = env.DB;
  if (box.deleting) return json({ missing: [] });
  if (contentType(request) === 'message/rfc822') {
    const { bytes, whole } = await mailboxRead(request.body, JOBS_MAX_RAW), parsed = inboundParse(bytes);
    // Google wrote its own judgement on top of the mail when it arrived. The day is the one Gmail gives, never in the future and not older than three days.
    const said = Date.parse(request.headers.get('X-Mail-At') || ''), clock = Date.parse(at), millis = Math.min(clock, Math.max(clock - 3 * 86400000, Number.isFinite(said) ? said : clock));
    const shown = { payload: { headers: parsed.headers.list.map(([name, value]) => ({ name, value })) } }, single = parsed.headers.list.filter(([name]) => name === 'from').length === 1;
    const took = await mailboxTake(env, box, parsed, { at, millis, whole: whole && request.headers.get('X-Mail-Cut') !== '1', fits: sameMailbox(box.helperAddress, box.jobsEmail || box.email), heard: false, proven: (sender) => single && mailSenderProven(shown, sender), spam: request.headers.get('X-Mail-Spam') === '1' });
    return json({ taken: took !== 'known' });
  }
  const sent = await readJson(request, 200000);
  if (Array.isArray(sent.seen)) {
    const ids = [...new Set(sent.seen.filter((one) => typeof one === 'string' && one.trim()).map((one) => one.trim().slice(0, 500)))].slice(0, MAILBOX_SEEN);
    const marks = await Promise.all(ids.map((one) => mailboxMailId(box.id, one)));
    const known = new Set((await all(stmt(db, 'SELECT id FROM job_inbox_ids WHERE id IN (SELECT value FROM json_each(?1)) UNION SELECT id FROM employer_mails WHERE id IN (SELECT value FROM json_each(?1))', JSON.stringify(marks)))).map((row) => row.id));
    return json({ missing: ids.filter((_, index) => !known.has(marks[index])) });
  }
  if (!Array.isArray(sent.results) || sent.results.length > 20) fail(422, 'Send results, seen, or one mail.');
  const mailbox = { candidateId: box.id, address: box.jobsEmail || box.email, provenAddress: box.helperAddress, connectedAt: box.helperSince, canSend: true };
  for (const report of sent.results) await outreachReport(env, mailbox, report, at);
  return json({ ok: true });
}

async function mailboxHelperRoute(request, env, url) {
  const route = /^\/api\/mailbox\/(hello|next|report)$/.exec(url.pathname)?.[1];
  if (!route) fail(404, 'Not found.');
  if (request.method !== 'POST') fail(405, 'Use POST.');
  if (route === 'hello') return mailboxHello(request, env);
  const key = /^Bearer ([a-z0-9]{40})$/.exec(request.headers.get('Authorization') || '')?.[1], at = now();
  const box = key && await stmt(env.DB, MAILBOX_ROW + ' WHERE i.helper_key_hash = ?', await mailboxHash('key:' + key)).first();
  if (!box) return mailboxGone();
  return route === 'next' ? mailboxNext(env, box, await readJson(request, 1000), at) : mailboxReport(request, env, box, at);
}
