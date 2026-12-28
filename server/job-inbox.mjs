// The customer's two addresses and their job mailbox, read in the cloud (Deepak, 25 Dec 2026; docs/JOB-MAILBOX.md).
// "Email for applications" is made new by the customer, only for applying, and the team has access to it: it is the address on the CV and in
// forms when it is there (applicationEmail), else the one of the account. "Personal email" gets a copy of the weekly and monthly report and
// nothing else: no employer, no log-in code. It gets the first copy after the person who reads it has confirmed it with a link.
// The job mailbox forwards every mail to its own secret address, jobs+<22 letters and digits>@gradharbour.com. Cloudflare Email Routing gives it to
// email() in worker.mjs, and jobInboxMail reads it here. What a mail means is judged by the rules of employer-mail.mjs, the same for all ways in.
// The helper inside the mailbox (mailbox-helper.mjs) brings what never arrived this way.
// Routes:
//   GET, PUT  /api/me/addresses                                  the customer   { jobsEmail, personalEmail }, one or both; '' takes one off
//   POST      /api/me/addresses/again                            the customer   sends the link for the personal address again
//   GET, POST /api/personal-email?c= or ?stop=&t=                whoever has the link: confirms the address, or takes it off. Opening it only shows a button
//   GET, PUT  /api/staff/candidates/:id/addresses  (POST /again) 'ops'
//   GET       /api/staff/candidates/:id/job-mailbox              'ops'  the block "Job mailbox" in the customer's window
//   POST      /api/staff/candidates/:id/job-mailbox/address      'ops'  { again }: makes the secret address, or a new one
//   POST      /api/staff/candidates/:id/job-mailbox/sender       'ops'  { right }: whether mail from the address that asked is this mailbox
//   POST      /api/staff/candidates/:id/job-mailbox/code         'ops'  the one-time code for the helper
//   DELETE    /api/staff/candidates/:id/job-mailbox/google       'ops'  ends the connection with Google (connect-link.mjs)
//   DELETE    /api/staff/candidates/:id/job-mailbox/key          'ops'  takes the helper's key back
// 'ops' is the owner and the admins. The secret address and Google's link are sealed with the key of the vault (applydesk-vault.mjs), and never logged.
const JOBS_RECIPIENT = /^jobs(?:\+([a-z0-9-]{1,64}))?@gradharbour\.com$/;
const JOBS_ADDRESS = (secret) => 'jobs+' + secret + '@' + INBOUND_DOMAIN;
const JOBS_TEST = 'test';
const JOBS_ON = 'job-inbox-on';
const JOBS_UNKNOWN = 'job-inbox-unknown';
const JOBS_MAX_RAW = 512 * 1024;
const JOBS_MAX_TEXT = 20000;
const JOBS_SILENT_DAYS = 2;
const JOBS_SILENT_KEY = 'mailbox-silent:';
const JOBS_SILENT_TASK = 'Job mailbox is silent: ';
const JOBS_CODE_MINUTES = 30;
const JOBS_ASKS_A_DAY = 20; // tasks "Read this email" of one mailbox in 24 hours
const PERSONAL_PROOF_DAYS = 7;
const PERSONAL_PROOFS_A_DAY = 5;
const mailboxHash = async (text) => (await serviceHex(jobEncoder.encode('job-mailbox:' + text)));
const mailboxMailId = async (candidateId, rfcId) => (await serviceHex(jobEncoder.encode(candidateId + ':' + rfcId))).slice(0, 32);

// Letters and digits without a pattern: n of the alphabet, each as likely as another.
function randomWord(length, alphabet) {
  const limit = 256 - (256 % alphabet.length);
  let word = '';
  while (word.length < length) for (const byte of crypto.getRandomValues(new Uint8Array(length))) if (byte < limit && word.length < length) word += alphabet[byte % alphabet.length];
  return word;
}
const MAILBOX_LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

// ---------- The two addresses ----------
const customerAddresses = (db, id) => stmt(db, `SELECT c.id, c.email, a.jobs_email AS jobsEmail, a.personal_email AS personalEmail, a.personal_proven_at AS provenAt, a.proof_until AS proofUntil, a.proof_sent_at AS proofSentAt,
  EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting FROM candidates c LEFT JOIN customer_addresses a ON a.candidate_id = c.id WHERE c.id = ?`, id).first();
// The address for a CV and an employer's form. customer: the alias of candidates in the query it stands in.
const applicationEmailSql = (customer) => `COALESCE((SELECT x.jobs_email FROM customer_addresses x WHERE x.candidate_id = ${customer}.id), ${customer}.email)`;
const addressesView = (row, at = now()) => ({ jobsEmail: row.jobsEmail || '', personalEmail: row.personalEmail || '', personalConfirmed: Boolean(row.provenAt),
  personalWaits: Boolean(row.personalEmail && !row.provenAt && row.proofUntil > at) });

// The mailbox whose address a customer applies with, in the words of job_mailboxes: the one Google connected, else the address for applications. heard: mail of it reaches us.
async function jobAddressRow(db, id) {
  const row = await stmt(db, `SELECT g.address, g.connected_at, g.disconnected_at, a.jobs_email AS jobsEmail, a.jobs_at AS jobsAt, i.heard_at AS heardAt FROM candidates c LEFT JOIN job_mailboxes g ON g.candidate_id = c.id
    LEFT JOIN customer_addresses a ON a.candidate_id = c.id LEFT JOIN job_inboxes i ON i.candidate_id = c.id WHERE c.id = ?`, id).first();
  if (!row?.address && !row?.jobsEmail) return null;
  const google = row.address && (!row.disconnected_at || !row.jobsEmail);
  return google ? { ...row, heard: !row.disconnected_at } : { ...row, address: row.jobsEmail, connected_at: row.jobsAt, disconnected_at: null, heard: Boolean(row.heardAt) };
}

// Google ignores the dots, what follows a plus, and calls gmail.com googlemail.com in some countries.
function sameMailbox(one, other) {
  const plain = (value) => {
    const [local, domain] = String(value || '').toLowerCase().split('@');
    return /^(?:gmail|googlemail)\.com$/.test(domain || '') ? local.split('+')[0].replaceAll('.', '') + '@gmail.com' : local + '@' + domain;
  };
  return Boolean(one && other) && plain(one) === plain(other);
}

// The same in SQL, so that jane.doe@gmail.com and janedoe+jobs@googlemail.com are one mailbox there too.
const PLAIN_MAILBOX = (column) => `(CASE WHEN lower(${column}) LIKE '%@gmail.com' OR lower(${column}) LIKE '%@googlemail.com'
  THEN replace(substr(lower(${column}), 1, instr(replace(${column}, '+', '@'), '@') - 1), '.', '') || '@gmail.com' ELSE lower(${column}) END)`;
// Whether the address belongs to another customer, in any of the places where one can stand.
const mailboxOfOther = (db, id, address) => stmt(db, `SELECT 1 AS yes FROM (SELECT id AS owner, email AS address FROM candidates UNION ALL SELECT candidate_id, jobs_email FROM customer_addresses UNION ALL SELECT candidate_id, personal_email FROM customer_addresses
    UNION ALL SELECT candidate_id, address FROM job_mailboxes) WHERE owner <> ?1 AND address IS NOT NULL AND ${PLAIN_MAILBOX('address')} = (SELECT ${PLAIN_MAILBOX('mine')} FROM (SELECT ?2 AS mine)) LIMIT 1`, id, address).first();
async function mailboxTaken(env, id, address) {
  if (address.endsWith('@' + INBOUND_DOMAIN)) return true;
  for (const ours of await forgetOurs(env)) if (sameMailbox(ours, address)) return true;
  return Boolean(await mailboxOfOther(env.DB, id, address));
}
const mailboxConnected = (db, address) => stmt(db, `SELECT 1 AS yes FROM job_mailboxes WHERE disconnected_at IS NULL AND ${PLAIN_MAILBOX('address')} = (SELECT ${PLAIN_MAILBOX('mine')} FROM (SELECT ? AS mine)) LIMIT 1`, address).first();

// Why an address can not be the one for applications: words for the team, and one sentence without a reason for a customer, who does not have to
// learn who else is here.
async function jobsEmailProblem(env, row, address, staff) {
  if (address === row.email.toLowerCase()) return staff ? 'This is the address of the account. Leave the box empty to use it for applications too.' : 'You log in with this address. Enter a new one, or leave the box empty to use this one for applications too.';
  const ours = address.endsWith('@' + INBOUND_DOMAIN) || (await forgetOurs(env)).has(address);
  const other = ours ? null : await mailboxOfOther(env.DB, row.id, address);
  if (!ours && !other) return null;
  return !staff ? 'This address can not be used. Enter a new one that you made only for applications.' : ours ? 'This address belongs to the team or the company.' : 'This address belongs to another customer.';
}

// by: { kind: 'customer' | 'staff', user }. Changing the address for applications ends what was connected for the old one: its helper, and the mailbox that a
// person had confirmed. The secret address stays, and the new mailbox forwards to it.
async function addressesSave(request, env, id, by) {
  const db = env.DB, sent = await readJson(request, 1000), at = now(), staff = by.kind === 'staff';
  const row = await customerAddresses(db, id);
  if (!row) fail(404, 'This customer was not found.');
  if (row.deleting) fail(409, staff ? 'This customer asked us to delete the account. Nothing is changed any more.' : 'You asked us to delete your account data. Nothing is changed any more.');
  const read = (key, label) => {
    if (sent[key] === undefined) return undefined;
    const text = field(sent[key], label, 254);
    if (!text) return null;
    return cleanEmail(text) || fail(422, 'Enter a full email address for "' + label + '".');
  };
  const jobs = read('jobsEmail', 'Email for applications'), personal = read('personalEmail', 'Personal email');
  if (jobs === undefined && personal === undefined) fail(422, 'Send one of the two addresses.');
  const jobsNow = jobs === undefined ? row.jobsEmail : jobs;
  const writes = [];
  if (jobs !== undefined && jobs !== row.jobsEmail) {
    const problem = jobs && await jobsEmailProblem(env, row, jobs, staff);
    if (problem) fail(422, problem);
    writes.push(stmt(db, `INSERT INTO customer_addresses (candidate_id, jobs_email, jobs_at, jobs_by) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(candidate_id) DO UPDATE SET jobs_email = excluded.jobs_email, jobs_at = excluded.jobs_at, jobs_by = excluded.jobs_by`, id, jobs, at, staff ? by.user.email : 'customer'),
      trackActivity(db, by.kind, by.user, jobs ? 'Email for applications saved' : 'Email for applications removed', id, at, { candidateId: id, afterWrite: true }),
      stmt(db, `UPDATE job_inboxes SET proven_from = NULL, proven_at = NULL, asked_from = NULL, asked_at = NULL, heard_at = NULL, confirm_enc = NULL, confirm_until = NULL,
        helper_code_hash = NULL, helper_code_until = NULL, helper_key_hash = NULL, helper_address = NULL, helper_since = NULL, helper_heard_at = NULL WHERE candidate_id = ?`, id));
  }
  const newPersonal = personal !== undefined && personal !== row.personalEmail;
  const personalNow = personal === undefined ? row.personalEmail : personal;
  if (personalNow && (sameMailbox(personalNow, jobsNow) || personalNow === row.email.toLowerCase())) {
    fail(422, personalNow === row.email.toLowerCase() ? 'The reports go to this address already. Enter another one, or leave the box empty.' : 'Enter two different addresses, or leave the personal one empty.');
  }
  if (newPersonal) {
    if (personal && (personal.endsWith('@' + INBOUND_DOMAIN) || (await forgetOurs(env)).has(personal))) fail(422, 'Enter a personal address that belongs to the customer.'.replace('the customer', staff ? 'the customer' : 'you'));
    writes.push(stmt(db, `INSERT INTO customer_addresses (candidate_id, personal_email, personal_at, personal_by) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(candidate_id) DO UPDATE SET personal_email = excluded.personal_email, personal_at = excluded.personal_at, personal_by = excluded.personal_by, personal_proven_at = NULL, proof_hash = NULL, proof_until = NULL`,
    id, personal, at, staff ? by.user.email : 'customer'),
    trackActivity(db, by.kind, by.user, personal ? 'Personal email saved' : 'Personal email removed', id, at, { candidateId: id, afterWrite: true }));
  }
  if (by.kind === 'staff') by.user.tracked = true;
  if (writes.length) {
    try { await batch(db, writes); }
    catch (error) { if (/UNIQUE/i.test(String(error?.message) + String(error?.cause?.message))) fail(409, staff ? 'This address belongs to another customer.' : 'This address can not be used. Enter a new one.'); throw error; }
  }
  const mail = newPersonal && personal ? await personalProof(env, id, personal, by) : null;
  return json({ ...addressesView(await customerAddresses(db, id)), ...(mail ? { mail } : {}) });
}

// One email with a link that is good for 7 days and once. Answers 'sent', 'wait' (one went out a minute ago, or five today) or 'failed'.
async function personalProof(env, id, address, by) {
  const db = env.DB, at = now(), minute = new Date(Date.parse(at) - 60000).toISOString();
  const today = await stmt(db, "SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = ? AND action = 'Personal email: link sent' AND occurred_at > ?", id, applydeskHoursAgo(at, 24)).first();
  if (today.n >= PERSONAL_PROOFS_A_DAY) return 'wait';
  const token = randomWord(32, MAILBOX_LETTERS);
  const [claimed] = await batch(db, [stmt(db, `UPDATE customer_addresses SET proof_hash = ?1, proof_until = ?2, proof_sent_at = ?3 WHERE candidate_id = ?4 AND personal_email = ?5 AND personal_proven_at IS NULL
      AND (proof_sent_at IS NULL OR proof_sent_at <= ?6 OR proof_hash IS NULL) RETURNING candidate_id`, await mailboxHash('proof:' + token), new Date(Date.parse(at) + PERSONAL_PROOF_DAYS * 86400000).toISOString(), at, id, address, minute),
  trackActivity(db, by.kind, by.user, 'Personal email: link sent', id, at, { candidateId: id, afterWrite: true })]);
  if (!claimed.results?.length) return 'wait';
  try {
    await serviceMailSend(env, { idempotencyKey: 'personal-proof-' + (await mailboxHash('proof:' + token)).slice(0, 32), to: address, subject: 'Confirm this address for your GradHarbour reports',
      body: 'Hello,\n\nThis address was entered at GradHarbour to get a copy of a weekly and monthly report. Confirm it here:\n\n' + automationOrigin(env) + '/api/personal-email?c=' + token
        + '\n\nThe link is good for ' + PERSONAL_PROOF_DAYS + ' days. If this was not you, do nothing: no report comes to this address.' + customerSignOff() });
    return 'sent';
  } catch (error) {
    console.error('Personal address link not sent:', String(error?.code || error?.name || 'Error').slice(0, 60));
    await stmt(db, 'UPDATE customer_addresses SET proof_hash = NULL, proof_until = NULL, proof_sent_at = NULL WHERE candidate_id = ? AND proof_sent_at = ?', id, at).run();
    return 'failed';
  }
}
async function personalProofAgain(env, id, by) {
  const row = await customerAddresses(env.DB, id);
  if (!row?.personalEmail || row.provenAt || row.deleting) fail(409, 'There is no address that waits to be confirmed.');
  if (by.kind === 'staff') by.user.tracked = true;
  const mail = await personalProof(env, id, row.personalEmail, by);
  return json({ ...addressesView(await customerAddresses(env.DB, id)), mail });
}

// The link in the email that proves the address, and the one in every copy that takes it off. Mail scanners open every link, so opening shows a button and
// only the button does it.
const personalStopSign = (env, id, provenAt) => crmSign(env, 'personal-copy:' + id + ':' + provenAt);
async function personalEmailLink(request, env, url) {
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) fail(405, 'Use GET or POST.');
  const db = env.DB, at = now(), token = String(url.searchParams.get('c') || ''), id = String(url.searchParams.get('stop') || '').slice(0, 80), sign = String(url.searchParams.get('t') || '');
  const page = (status, title, ...lines) => mailLinkPage(request, status, title, lines);
  const form = (query, text) => '<form method="post" action="/api/personal-email?' + query + '"><button type="submit">' + text + '</button></form>';
  if (id) {
    const row = await stmt(db, 'SELECT personal_proven_at AS provenAt FROM customer_addresses WHERE candidate_id = ? AND personal_proven_at IS NOT NULL', id).first();
    const expected = row && await personalStopSign(env, id, row.provenAt);
    if (!expected || sign !== expected) return page(400, 'Link not valid', '<p>This address gets no copies any more, or the link is not complete.</p>');
    if (request.method !== 'POST') return page(200, 'Stop the copies', '<p>Press the button and this address gets no copy of the reports any more.</p>', form('stop=' + encodeURIComponent(id) + '&amp;t=' + encodeURIComponent(sign), 'Stop the copies'));
    await batch(db, [stmt(db, 'UPDATE customer_addresses SET personal_email = NULL, personal_proven_at = NULL, proof_hash = NULL, proof_until = NULL WHERE candidate_id = ? AND personal_proven_at = ?', id, row.provenAt),
      trackActivity(db, 'system', applydeskSystem(), 'Personal email removed with its link', id, at, { candidateId: id, afterWrite: true })]);
    return page(200, 'No more copies', '<p>This address gets no copy of the reports any more.</p>');
  }
  const gone = () => page(400, 'Link not valid any more', '<p>This link was used already, or it is older than ' + PERSONAL_PROOF_DAYS + ' days. A new one can be sent from the dashboard, under Details.</p>');
  if (!/^[a-z0-9]{32}$/.test(token)) return gone();
  const hash = await mailboxHash('proof:' + token);
  const good = `proof_hash = ?1 AND proof_until > ?2 AND personal_email IS NOT NULL AND personal_proven_at IS NULL AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = customer_addresses.candidate_id)`;
  const row = await stmt(db, `SELECT candidate_id AS id FROM customer_addresses WHERE ${good}`, hash, at).first();
  if (!row) return gone();
  if (request.method !== 'POST') return page(200, 'Confirm this address', '<p>Press the button to get a copy of the weekly and monthly report at this address.</p>', form('c=' + token, 'Confirm'));
  const [done] = await batch(db, [stmt(db, `UPDATE customer_addresses SET personal_proven_at = ?2, proof_hash = NULL, proof_until = NULL WHERE ${good} RETURNING candidate_id`, hash, at),
    trackActivity(db, 'system', applydeskSystem(), 'Personal email confirmed', row.id, at, { candidateId: row.id, afterWrite: true })]);
  return done.results?.length ? page(200, 'Address confirmed', '<p>The next weekly report comes to this address too. Every copy has a link to stop them.</p>') : gone();
}

// The copy of a report: { cc, line }, or null. row has copyTo and copySince from the query that found the email (reportCopyJoin).
const reportCopyJoin = (alias) => `LEFT JOIN customer_addresses copies ON copies.candidate_id = ${alias}.candidate_id AND copies.personal_proven_at IS NOT NULL AND ${alias}.kind IN ('weekly', 'monthly')`;
const REPORT_COPY = 'copies.personal_email AS copyTo, copies.personal_proven_at AS copySince';
async function reportCopy(env, row) {
  if (!row.copyTo || !['weekly', 'monthly'].includes(row.kind)) return null;
  // One mail goes to both. When it was refused twice, the second address may be the reason: the customer's own report goes without the copy then.
  if (row.attempts >= 2) return null;
  const sign = await personalStopSign(env, row.candidate_id, row.copySince);
  if (!sign) return null; // Without a key there is no link to stop them, so no copy goes out.
  return { cc: row.copyTo, line: '\n\nA copy goes to a second address. Stop these copies: ' + automationOrigin(env) + '/api/personal-email?stop=' + encodeURIComponent(row.candidate_id) + '&t=' + encodeURIComponent(sign) };
}

// ---------- The state of a mailbox, one for the window and for Control ----------
// customer: the alias of candidates. The older way, Google's permission (job_mailboxes), has the same state: it is heard when it was read to its end.
const mailboxStateSql = (customer) => `(SELECT json_object('made', i.made_at, 'heard', i.heard_at, 'asked', i.asked_from, 'proven', i.proven_from, 'key', i.helper_key_hash IS NOT NULL, 'helper', i.helper_heard_at) FROM job_inboxes i WHERE i.candidate_id = ${customer}.id) AS inboxJson,
  (SELECT json_object('since', g.connected_at, 'read', s.value, 'send', g.can_send) FROM job_mailboxes g LEFT JOIN automation_state s ON s.key = 'applydesk-mail-cursor:' || g.candidate_id WHERE g.candidate_id = ${customer}.id AND g.disconnected_at IS NULL AND g.encrypted_token <> '') AS googleJson,
  EXISTS (SELECT 1 FROM matches rm JOIN applications ra ON ra.match_id = rm.id WHERE rm.candidate_id = ${customer}.id AND ra.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-14 days')) AS appliedLately,
  (SELECT g.disconnected_at FROM job_mailboxes g JOIN service_mail r ON r.id = 'reconnect-' || g.candidate_id || '-' || g.connected_at WHERE g.candidate_id = ${customer}.id AND g.disconnected_at IS NOT NULL) AS stoppedAt, ${connectStateSql(customer)},
  EXISTS (SELECT 1 FROM automation_state sw WHERE sw.key = '${JOBS_ON}') AS inboxOn`;
// google: our app at Google is set up, so forwarding is the second way: that its two settings are missing is no news then.
function mailboxStateOf(row, at = now(), google_ready = false) {
  const inbox = jsonOr(row.inboxJson, null), google = jsonOr(row.googleJson, null), made = Boolean(inbox?.made);
  const heardAt = [inbox?.heard, google && (google.read || google.since)].filter(Boolean).sort().at(-1) || null;
  // Its helper asks four times an hour when it has something to ask, and at least every few hours.
  const canSend = Boolean(google?.send || (inbox?.key && inbox.helper > applydeskHoursAgo(at, 24)));
  const say = (state, word) => ({ state, word, heardAt, canSend, by: google ? 'google' : made ? 'forward' : null, asked: inbox?.asked || null });
  // The email with the button is the first way (connect-link.mjs): as long as nothing was heard any other way, the state is the one of that email, also when a forwarding address waits.
  const connect = connectStateOf(row.connectJson, at);
  // Google does not let us in any more: the customer took it back, changed the password, or did not use it for half a year.
  if (row.stoppedAt && !google && !inbox?.heard) return say('stopped', 'Stopped');
  if (!google && !inbox?.heard && !inbox?.asked && connect && connect.state !== 'connected' && !(made && connect.state === 'ended')) return say(connect.state === 'ended' ? 'none' : 'asked', connect.word);
  if (!made && !google) return say('none', 'Not connected');
  if (!google && !row.inboxOn) return google_ready ? say('none', 'Not connected') : say('off', 'Not switched on yet');
  if (!heardAt && inbox?.asked) return say('check', 'Mail came from another mailbox');
  if (!heardAt) return say('waiting', 'Waiting for the first mail');
  const days = Math.floor((Date.parse(at) - Date.parse(heardAt)) / 86400000);
  if (days >= JOBS_SILENT_DAYS && row.appliedLately) return say('silent', 'Silent for ' + days + ' days');
  return say('connected', 'Connected');
}

// A mailbox that forwards and says nothing for 2 days, while applications of the last 14 days wait for an answer: the lead learns it once, until a mail comes again.
async function mailboxSilent(env, db, at, limit) {
  const rows = await all(stmt(db, `SELECT i.candidate_id AS id, i.heard_at AS heard, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer FROM job_inboxes i ${customerNameJoins('i.candidate_id')}
    WHERE i.secret_hash IS NOT NULL AND COALESCE(i.heard_at, i.made_at) <= ?1 AND EXISTS (SELECT 1 FROM automation_state WHERE key = '${JOBS_ON}')
      AND EXISTS (SELECT 1 FROM matches m JOIN applications a ON a.match_id = m.id WHERE m.candidate_id = i.candidate_id AND a.created_at >= ?2)
      AND NOT EXISTS (SELECT 1 FROM job_mailboxes g WHERE g.candidate_id = i.candidate_id AND g.disconnected_at IS NULL AND g.encrypted_token <> '')
      AND NOT EXISTS (SELECT 1 FROM automation_state t WHERE t.key = '${JOBS_SILENT_KEY}' || i.candidate_id)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = i.candidate_id) ORDER BY 2 LIMIT ?3`, applydeskHoursAgo(at, JOBS_SILENT_DAYS * 24), applydeskHoursAgo(at, 14 * 24), limit));
  for (const row of rows) {
    try {
      await applydeskKeyedTask(env, db, at, JOBS_SILENT_KEY + row.id, JOBS_SILENT_TASK + row.customer, `No mail came from the job mailbox of ${row.customer} ${row.heard ? 'since ' + formDate(todayInDublin(Date.parse(row.heard))) : 'since it was set up'}, although applications went out in the last 14 days. An answer of an employer can wait there.
Open the customer, Account, "Job mailbox", and look in the mailbox whether forwarding is still on. This task closes by itself with the next mail.`, todayInDublin(Date.parse(at)), { customer: row.id });
    } catch (error) { console.error('Silent mailbox task failed:', error?.name || 'Error'); }
  }
  return rows.length;
}

// ---------- A mail that arrives ----------
// At most `limit` bytes. The rest, which is attachments, is not read: { bytes, whole }.
async function mailboxRead(stream, limit) {
  const reader = stream.getReader(), chunks = [];
  let total = 0, whole = true;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const kept = value.length > limit - total ? value.subarray(0, limit - total) : value;
    chunks.push(kept);
    total += kept.length;
    if (kept.length < value.length || total >= limit) {
      whole = kept.length === value.length && (await reader.read()).done;
      await reader.cancel().catch(() => {});
      break;
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return { bytes, whole };
}

// The mail as Gmail would give it, so that mailOpen (mail-text.mjs) reads it like any other. An attachment is only named. open: this part goes on after the
// place where reading stopped. state.cut: that happened inside the text.
function mailboxPart(headers, binary, state, open, depth = 0) {
  const type = headers.first('content-type') || 'text/plain', kind = type.split(';')[0].trim().toLowerCase();
  const filename = inboundWords(inboundParam(headers.first('content-disposition'), 'filename') || inboundParam(type, 'name')).slice(0, 200);
  const part = { mimeType: kind, filename, headers: headers.list.map(([name, value]) => ({ name, value })), body: {} };
  const boundary = kind.startsWith('multipart/') && depth < 6 && inboundParam(type, 'boundary');
  if (boundary) {
    const pieces = binary.split('--' + boundary).slice(1), end = pieces.findIndex((piece) => piece.startsWith('--'));
    const list = (end < 0 ? pieces : pieces.slice(0, end)).slice(0, 40);
    part.parts = list.map((piece, index) => {
      const [head, rest] = inboundSplit(piece.replace(/^\r?\n/, ''));
      return mailboxPart(inboundHeaders(head), rest, state, open && end < 0 && index === list.length - 1, depth + 1);
    });
    return part;
  }
  const calendar = kind === 'text/calendar' || kind === 'application/ics' || /\.ics$/i.test(filename);
  if (calendar || ((kind === 'text/plain' || kind === 'text/html') && !filename)) {
    if (open) state.cut = true;
    state.text = true;
    part.body.data = jobBase64Url(inboundBytes(inboundTransfer(binary.slice(0, calendar ? 100000 : 240000), headers.first('content-transfer-encoding'))));
  }
  return part;
}

// Which mailbox forwarded it: name+caf_=<our address>@gmail.com, or name+SRS=...@outlook.com, is name@.... Null when Cloudflare did not see that the server may send
// for that address: anybody can write one there.
function mailboxEnvelope(message, headers) {
  const [local, domain, more] = String(message.from || '').trim().toLowerCase().split('@');
  if (!local || !domain || more !== undefined || domain.length > 200) return null;
  const passed = (inboundTrusted(headers) || []).some((result) => /^spf=pass\b/.test(result) && /\bsmtp\.mailfrom=(?:[^\s;]*@)?([a-z0-9.-]+)(?:[\s;]|$)/.exec(result)?.[1] === domain);
  return passed ? cleanEmail(local.replace(/\+(?:caf_|srs\d?)=.*$/, '') + '@' + domain) : null;
}
// The employer's own signature. SPF does not count here: it is the one of the mailbox that forwarded.
function mailboxSenderProven(headers, sender) {
  const results = inboundTrusted(headers), base = applydeskRegistrable(sender.split('@')[1]);
  if (!results || !base || headers.list.filter(([key]) => key === 'from').length !== 1 || results.some((result) => /^dmarc=fail\b/.test(result))) return false;
  return results.some((result) => /^dkim=pass\b/.test(result) && applydeskRegistrable(/\bheader\.[di]=@?(?:[^@\s;]*@)?([a-z0-9.-]+)/.exec(result)?.[1] || '') === base);
}

const MAILBOX_ROW = `SELECT i.candidate_id AS id, c.email, a.jobs_email AS jobsEmail, i.proven_from AS provenFrom, i.asked_from AS askedFrom, i.heard_at AS heardAt, i.helper_address AS helperAddress, i.helper_since AS helperSince, i.helper_heard_at AS helperHeardAt,
    EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = i.candidate_id) AS deleting
  FROM job_inboxes i JOIN candidates c ON c.id = i.candidate_id LEFT JOIN customer_addresses a ON a.candidate_id = i.candidate_id`;
const plusOne = (db, key, at) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, '1', ?2) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1, updated_at = excluded.updated_at`, key, at);

// One mail to jobs+...@. True when it was one, else the support part reads it.
async function jobInboxMail(message, env) {
  const found = JOBS_RECIPIENT.exec(String(message.to || '').trim().toLowerCase());
  if (!found) return false;
  const db = env.DB, at = now(), secret = found[1] || '';
  const switched = stmt(db, 'INSERT OR IGNORE INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2)', JOBS_ON, at);
  if (secret === JOBS_TEST) { await switched.run(); return true; }
  const [known] = await batch(db, [stmt(db, MAILBOX_ROW + ' WHERE i.secret_hash = ?', await mailboxHash('address:' + secret)), ...(secret ? [switched] : [])]);
  const box = known.results[0];
  if (!box) {
    message.setReject('This address does not exist.');
    await plusOne(db, JOBS_UNKNOWN, at).run();
    return true;
  }
  if (box.deleting) return true;
  const { bytes, whole } = await mailboxRead(message.raw, JOBS_MAX_RAW);
  const parsed = inboundParse(bytes), envelope = mailboxEnvelope(message, parsed.headers), address = box.jobsEmail || box.email;
  const fits = sameMailbox(envelope, address) || sameMailbox(envelope, box.provenFrom);
  if (await gmailConfirmation(env, db, box, parsed, whole, at)) return true;
  // Mail from a mailbox nobody has confirmed yet: the team is asked, once, whether it is the right one.
  if (!fits && envelope && !box.askedFrom) await stmt(db, 'UPDATE job_inboxes SET asked_from = ?1, asked_at = ?2 WHERE candidate_id = ?3 AND asked_from IS NULL', envelope, at, box.id).run();
  await mailboxTake(env, box, parsed, { at, millis: Date.parse(at), whole, fits, heard: fits, proven: (sender) => mailboxSenderProven(parsed.headers, sender), spam: false });
  return true;
}

// Google asks at our address whether the mailbox may forward to it. The code and the link are shown to the team for a day. Nothing here opens the link.
async function gmailConfirmation(env, db, box, parsed, whole, at) {
  const from = inboundAddress(String(parsed.headers.first('from') || '').slice(0, 1000));
  if (from !== 'forwarding-noreply@google.com') return false;
  if (!mailboxSenderProven(parsed.headers, from)) return true;
  const { body } = mailOpen({ payload: mailboxPart(parsed.headers, parsed.rest, {}, !whole) }), subject = inboundWords(String(parsed.headers.first('subject') || '').slice(0, 1000));
  const named = [...(subject + '\n' + body).matchAll(/[^\s<>()"']+@[^\s<>()"',;]+/g)].map((found) => cleanEmail(found[0].replace(/[.:]+$/, ''))).filter((address) => address && !JOBS_RECIPIENT.test(address) && address !== from);
  const keys = vaultKeys(env), address = box.jobsEmail || box.email, code = /#\s?(\d{6,12})\b/.exec(subject)?.[1] || /\b\d{8,10}\b/.exec(body)?.[0] || '';
  const link = [...body.matchAll(/https:\/\/(?:mail-settings|mail)\.google\.com\/[^\s<>"')\]]+/g)].map((found) => found[0]).find((one) => one.length <= 2000) || '';
  if (!named.some((one) => sameMailbox(one, address) || sameMailbox(one, box.provenFrom))) {
    if (named[0]) await stmt(db, 'UPDATE job_inboxes SET asked_from = ?1, asked_at = ?2 WHERE candidate_id = ?3 AND asked_from IS NULL', named[0], at, box.id).run();
    return true;
  }
  if (!keys || (!code && !link)) return true;
  await batch(db, [stmt(db, 'UPDATE job_inboxes SET confirm_enc = ?1, confirm_version = ?2, confirm_until = ?3 WHERE candidate_id = ?4',
    await vaultEncrypt(keys.current, 'job-inbox-confirm', box.id, INBOUND_DOMAIN, JSON.stringify({ code, link })), keys.current.version, new Date(Date.parse(at) + 86400000).toISOString(), box.id),
  trackActivity(db, 'system', applydeskSystem(), 'Job mailbox: Google asked to confirm forwarding', box.id, at, { candidateId: box.id, afterWrite: true })]);
  return true;
}

// The one reader for every mail of a job mailbox, forwarded or brought by the helper. proven(sender): whether the employer really wrote it. fits: whether it came from this
// customer's mailbox; else a person looks and nothing moves by itself. Answers 'known', 'other' (nobody needs it: counted, not kept) or what employerMailTake says.
async function mailboxTake(env, box, parsed, { at, millis, whole, fits, heard, proven, spam }) {
  const db = env.DB, { headers } = parsed, header = (name) => String(headers.first(name) || '').slice(0, 1000);
  const rfcId = header('message-id').trim().slice(0, 500), mark = await mailboxMailId(box.id, rfcId || [header('from'), header('date'), header('subject')].join('\n'));
  const [before, sent, asked] = await batch(db, [stmt(db, 'SELECT 1 AS yes FROM job_inbox_ids WHERE id = ?', mark), applydeskMailApps(db, box.id, at),
    stmt(db, "SELECT COUNT(*) AS n FROM staff_tasks WHERE candidate_id = ?1 AND created_at > ?2 AND substr(id, 1, 5) = 'mail-' AND substr(title, 1, 15) = 'Read this email'", box.id, applydeskHoursAgo(at, 24))]);
  const count = (kept) => batch(db, [stmt(db, `UPDATE job_inboxes SET ${kept ? 'mails = mails + 1' : 'others = others + 1'}${heard ? ', heard_at = ?1' : ''} WHERE candidate_id = ?2 AND ?1 = ?1`, at, box.id),
    ...(heard && !box.heardAt ? [trackActivity(db, 'system', applydeskSystem(), 'Job mailbox: first mail arrived', box.id, at, { candidateId: box.id })] : []),
    ...(heard ? [stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1 WHERE candidate_id = ?2 AND status <> 'done' AND substr(title, 1, ${JOBS_SILENT_TASK.length}) = '${JOBS_SILENT_TASK}'
        AND EXISTS (SELECT 1 FROM automation_state WHERE key = '${JOBS_SILENT_KEY}' || ?2)`, at, box.id), stmt(db, `DELETE FROM automation_state WHERE key = '${JOBS_SILENT_KEY}' || ?`, box.id)] : [])]);
  if (before.results.length) return 'known';
  const seen = stmt(db, 'INSERT OR IGNORE INTO job_inbox_ids (id, candidate_id, heard_at) VALUES (?1, ?2, ?3)', mark, box.id, at);
  const other = async () => { await seen.run(); await count(false); return 'other'; };
  const author = inboundWords(header('from')).slice(0, 500), sender = inboundAddress(header('from')), subject = inboundWords(header('subject')).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200);
  // An answer to an HR email (outreach-read.mjs) is asked for first, and nothing below reads it.
  if (await outreachArrived(env, box, { headers, rest: parsed.rest, whole, author, sender, subject, spam, proven: Boolean(fits && sender && proven(sender)) }, { at, seen })) { await count(true); return 'outreach'; }
  // Our own mail, the customer's own, and codes are never kept.
  if (!sender || sender.length > 200 || inboundOwnDomain(sender) || [box.email, box.jobsEmail, box.provenFrom].some((own) => sameMailbox(own, sender)) || applydeskLooksLikeCode(subject)) return other();
  const apps = applydeskMailAppsOf(sent.results);
  if (!apps.size) return other();
  await applydeskMailMeetings(db, apps);
  const state = {}, payload = mailboxPart(headers, parsed.rest, state, !whole), { body, calendar } = mailOpen({ payload });
  const mail = { id: 'cf-' + mark, rfcId: rfcId || 'none:' + mark, sender, author, subject, body: body.slice(0, JOBS_MAX_TEXT), calendar, millis, proven: Boolean(fits && proven(sender)), spam, tooLarge: Boolean(state.cut || (!whole && !state.text)), robot: /^auto-replied/i.test(header('auto-submitted')) };
  // A log-in code of a job site stands in the text. An invitation can have one too: only what the rules understand is kept then, and codes are hidden in it.
  if (applydeskLooksLikeCode(subject + '\n' + body)) { const read = employerMailDecide(mail, apps, at); if (!read?.answer || read.why) return other(); }
  const answer = await employerMailTake(env, box.id, mail, apps, { at, owner: await applydeskNotifyOwner(db, env), seen, quiet: asked.results[0].n >= JOBS_ASKS_A_DAY });
  await count(answer !== null);
  return answer || 'other';
}

// ---------- The team's side ----------
async function mailboxOpened(keys, id, candidateId, sealed, version) {
  if (!sealed) return null;
  try { return await vaultDecrypt(keys, { secret_enc: sealed, key_version: version, id, candidate_id: candidateId, host: INBOUND_DOMAIN }); } catch { return null; }
}
async function mailboxBlock(env, id) {
  const db = env.DB, at = now();
  const row = await stmt(db, `SELECT c.id, c.email, ${applicationEmailSql('c')} AS address, a.jobs_email IS NOT NULL AS own, i.secret_enc AS secretEnc, i.key_version AS keyVersion, i.confirm_enc AS confirmEnc, i.confirm_version AS confirmVersion, i.confirm_until AS confirmUntil,
      i.mails, i.others, i.proven_from AS provenFrom, i.helper_key_hash IS NOT NULL AS helper, i.helper_version AS helperVersion, i.helper_since AS helperSince, i.helper_heard_at AS helperHeardAt, ${mailboxStateSql('c')},
      EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting, ${CONNECT_SELF_ON} AS selfOn
    FROM candidates c LEFT JOIN customer_addresses a ON a.candidate_id = c.id LEFT JOIN job_inboxes i ON i.candidate_id = c.id WHERE c.id = ?`, id).first();
  if (!row) fail(404, 'This customer was not found.');
  const keys = vaultKeys(env), secret = keys && await mailboxOpened(keys, 'job-inbox', id, row.secretEnc, row.keyVersion);
  const confirm = keys && row.confirmUntil > at ? jsonOr(await mailboxOpened(keys, 'job-inbox-confirm', id, row.confirmEnc, row.confirmVersion), null) : null;
  const set = jobMailboxEnabled(env), state = mailboxStateOf(row, at, set), left = set ? (await connectPeople(env, [id], at))[0].left : null;
  return { ...state, connect: connectStateOf(row.connectJson, at), address: row.address, ownAddress: Boolean(row.own), gmail: /@(?:gmail|googlemail)\.com$/i.test(row.address), secret: secret ? JOBS_ADDRESS(secret) : null, secretLost: Boolean(row.secretEnc && !secret), ready: Boolean(keys), googleSet: set, left, self: set && Boolean(row.selfOn), on: Boolean(row.inboxOn), test: JOBS_ADDRESS(JOBS_TEST),
    confirm, mails: row.mails || 0, others: row.others || 0, helper: row.helper ? { since: row.helperSince, heardAt: row.helperHeardAt, version: row.helperVersion } : null, deleting: Boolean(row.deleting) };
}
const mailboxRowMade = (db, id) => stmt(db, 'INSERT OR IGNORE INTO job_inboxes (candidate_id) VALUES (?)', id);

async function mailboxStaffRoute(request, env, url, user) {
  const found = /^\/api\/staff\/candidates\/([^/]+)\/(addresses|job-mailbox)(?:\/([a-z-]+))?$/.exec(url.pathname);
  if (!found) return null;
  const db = env.DB, id = decodePath(found[1]), [, , part, act] = found, { method } = request, by = { kind: 'staff', user }, at = now();
  const only = (wanted) => { if (method !== wanted) fail(405, 'Use ' + wanted + '.'); };
  if (part === 'addresses') {
    if (act) { if (act !== 'again') fail(404, 'Not found.'); only('POST'); return personalProofAgain(env, id, by); }
    if (method === 'PUT') return addressesSave(request, env, id, by);
    only('GET');
    return json(addressesView(await customerAddresses(db, id) || fail(404, 'This customer was not found.')));
  }
  if (!act) { only('GET'); return json(await mailboxBlock(env, id)); }
  user.tracked = true;
  const row = await customerAddresses(db, id);
  if (!row) fail(404, 'This customer was not found.');
  if (row.deleting && !['key', 'google'].includes(act)) fail(409, 'This customer asked us to delete the account. Nothing is connected any more.');
  const log = (action) => trackActivity(db, 'staff', user, action, id, at, { candidateId: id, afterWrite: true });
  const answer = async (more = {}) => json({ ...await mailboxBlock(env, id), ...more });
  if (act === 'google') {
    only('DELETE');
    const revoked = await connectTeamEnd(env, id, user, at);
    return answer({ revoked });
  }
  if (act === 'address') {
    only('POST');
    const again = (await readJson(request, 200)).again === true, keys = vaultRequireKeys(env), secret = randomWord(22, MAILBOX_LETTERS);
    // A new one ends the old one at once: what is still forwarded there is refused, and the mailbox waits for its first mail again.
    await batch(db, [mailboxRowMade(db, id), stmt(db, `UPDATE job_inboxes SET secret_hash = ?1, secret_enc = ?2, key_version = ?3, made_at = ?4, made_by = ?5, heard_at = NULL, asked_from = NULL, asked_at = NULL, confirm_enc = NULL, confirm_until = NULL
        WHERE candidate_id = ?6 AND ${again ? '1' : 'secret_hash IS NULL'}`, await mailboxHash('address:' + secret), await vaultEncrypt(keys.current, 'job-inbox', id, INBOUND_DOMAIN, secret), keys.current.version, at, user.email, id),
      log(again ? 'Job mailbox: new secret address' : 'Job mailbox: secret address made')]);
    return answer();
  }
  if (act === 'sender') {
    only('POST');
    const { right, from } = await readJson(request, 500);
    if (typeof right !== 'boolean') fail(422, 'Say whether it is the right mailbox.');
    const address = row.jobsEmail || row.email;
    if (right && /@(?:gmail|googlemail)\.com$/i.test(address)) fail(409, 'The address for applications is at Gmail, and this mail came from another mailbox. Correct the address, or turn on forwarding in the right mailbox.');
    const [done] = await batch(db, [stmt(db, `UPDATE job_inboxes SET ${right ? 'proven_from = asked_from, proven_at = ?2, ' : ''}asked_from = NULL, asked_at = NULL WHERE candidate_id = ?1 AND asked_from = ?3 AND ?2 = ?2 RETURNING candidate_id`, id, at, String(from || '')),
      log(right ? 'Job mailbox: the sending mailbox is right' : 'Job mailbox: the sending mailbox is not ours')]);
    if (!done.results?.length) fail(409, 'Somebody else answered this already.');
    return answer();
  }
  if (act === 'code') {
    only('POST');
    const code = randomWord(12, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789').replace(/(.{4})(?=.)/g, '$1-');
    await batch(db, [mailboxRowMade(db, id), stmt(db, 'UPDATE job_inboxes SET helper_code_hash = ?1, helper_code_until = ?2 WHERE candidate_id = ?3', await mailboxHash('code:' + code), new Date(Date.parse(at) + JOBS_CODE_MINUTES * 60000).toISOString(), id), log('Job mailbox: code for the helper made')]);
    return answer({ code, codeMinutes: JOBS_CODE_MINUTES, script: MAILBOX_SCRIPT });
  }
  if (act === 'key') {
    only('DELETE');
    await batch(db, [stmt(db, 'UPDATE job_inboxes SET helper_key_hash = NULL, helper_code_hash = NULL, helper_code_until = NULL, helper_address = NULL, helper_since = NULL, helper_heard_at = NULL WHERE candidate_id = ? AND (helper_key_hash IS NOT NULL OR helper_code_hash IS NOT NULL)', id), log('Job mailbox: key taken back')]);
    return answer();
  }
  return fail(404, 'Not found.');
}
