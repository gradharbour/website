// Two windows of the ApplyJet app (docs/APPLYJET-APP.md): "What runs by itself" (dist/staff-app-auto.js) and "Gmail accounts" (dist/staff-app-gmail.js). Owners and admins (staffNeed: 'ops').
//   GET  /api/staff/app/auto                      when each automation ran last and how it went, how often the job pages of all employers are read, and what the hourly check found (owners)
//                                                 jobs.keep: the countries whose jobs are kept. jobs.abroad: those that customers look in too, [{ code, name, customers: [name] }]
//   GET  /api/staff/app/auto?part=jobs            only the reading of the employers: one short question, asked again and again while it runs
//   GET  /api/staff/app/gmail                     every customer with a service: is their job Gmail connected, and when was it read last
//   POST /api/staff/candidates/:id/connect-here   { url, address }: the page behind the button of the connect email (connect-link.mjs), to be opened in the customer's own browser on a
//                                                 computer of the team. A link that still works is given again, so the button in an email that went out goes on working
// How often the employers are read is changed where Operations changes it: POST /api/staff/scrapes, DELETE /api/staff/scrapes/:id. The countries too: POST /api/staff/scrape-keep.

async function appAuto(env, user, part) {
  const { one, list } = readTogether(env.DB), day = todayInDublin();
  const reading = list(`SELECT ${JF_ASK_STAFF} FROM scrape_requests WHERE kind = 'project' ORDER BY repeat IS NOT NULL DESC, state IN ('waiting', 'taken') DESC, id DESC LIMIT 2`).then((asks) => {
    const last = asks.find((ask) => ask.doneAt);
    return { ask: asks.map(jfAskOut).find((ask) => ask.repeat || ['waiting', 'taken'].includes(ask.state)) || null, last: last ? { at: last.doneAt, found: last.found, state: last.state, message: last.message } : null };
  });
  if (part === 'jobs') return json({ at: now(), jobs: await reading });
  const [ops, jobs, kept, looks, gmail, sending] = await Promise.all([
    opsAlertState(env), reading, one(SR_KEEP_ROW, SR_KEPT),
    // Only who said a country: until 31 December 2026 every form wrote Ireland down (landSaid).
    list(`SELECT COALESCE(${CUSTOMER_NAME}, c.email) AS name, a.profile_json AS profile FROM application_permissions a JOIN candidates c ON c.id = a.candidate_id ${CUSTOMER_NAME_JOINS} WHERE ${fitFor('a.candidate_id')} AND (a.profile_json ->> 'country' <> 'IE' OR json_array_length(a.profile_json, '$.more') > 0) ORDER BY 1 LIMIT 200`),
    one(`SELECT COUNT(*) AS customers, COUNT(b.address) AS connected, MAX(COALESCE(s.value, b.connected_at)) AS read FROM candidates c LEFT JOIN job_mailboxes b ON b.candidate_id = c.id AND b.disconnected_at IS NULL
      LEFT JOIN automation_state s ON s.key = 'applydesk-mail-cursor:' || b.candidate_id WHERE c.id IN (SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= ?1)`, day),
    list(OUTREACH_SETTINGS_SQL),
  ]);
  const open = (alert) => !alert.resolvedAt, { keep } = srSet(kept?.value), abroad = new Map();
  for (const { name, profile } of looks) for (const code of landsOf(fitRows(profile))) if (!keep.includes(code)) abroad.set(code, [...(abroad.get(code) || []), name]);
  Object.assign(jobs, { keep, abroad: [...abroad].map(([code, customers]) => ({ code, name: landWords(code), customers })) });
  return json({ at: now(), jobs, gmail, sending: outreachSettingsOf(sending).on === true, runs: ops.runs, checkedAt: ops.selfCheckAt, copies: ops.backup,
    // What is wrong is for the owners, as on the Overview: it can name a customer.
    alerts: user.isOwner ? ops.alerts.filter(open).map(({ key, level, title, detail, firstAt }) => ({ key, level, title, detail, firstAt })) : null });
}

async function appGmail(env) {
  const at = now(), db = env.DB, ready = jobMailboxEnabled(env), people = await connectPeople(env, null, at), ids = JSON.stringify(people.map((one) => one.id));
  const [rows, used] = await Promise.all([all(stmt(db, `SELECT c.id, ${mailboxStateSql('c')} FROM candidates c WHERE c.id IN (SELECT value FROM json_each(?1))`, ids)), stmt(db, `SELECT ${connectUsedSql} AS n`).first()]);
  const states = new Map(rows.map((row) => [row.id, mailboxStateOf(row, at, ready)]));
  return json({ at, ready, used: used.n, most: CONNECT_MOST, customers: people.map(({ id, name, address, left, code, connect }) => {
    const { state, word, heardAt, by } = states.get(id);
    return { id, name, address, state, word, by, read: heardAt, left: left === BLOCK_ENDED ? 'No Application Support now, so it is not read' : left, code, sent: connect?.sentAt || null, wrong: connect?.state === 'wrong' };
  }) });
}

async function connectHere(env, id, user) {
  user.tracked = true;
  if (!jobMailboxEnabled(env)) fail(503, JOB_MAILBOX_NOT_SET + '.');
  const db = env.DB, at = now(), [person] = await connectPeople(env, [id], at);
  if (!person) fail(404, 'This customer was not found.');
  if (person.left && person.code !== 'soon') fail(409, person.left); // an email that went out a moment ago is no reason to wait: its link is opened here
  const url = await connectAgainLink(env, id, CONNECT_HERE + id + '-' + randomWord(12, MAILBOX_LETTERS), at);
  if (!url) fail(409, 'The last link has just ended. Try again in ' + CONNECT_AGAIN_MINUTES + ' minutes.');
  await run(trackActivity(db, 'staff', user, 'Job mailbox: connect page opened by the team', id, at, { candidateId: id }));
  return json({ url, address: person.address });
}

async function appAutoRoute(request, env, url, user) {
  const here = /^\/api\/staff\/candidates\/([^/]+)\/connect-here$/.exec(url.pathname);
  if (here) return request.method === 'POST' ? connectHere(env, decodePath(here[1]), user) : fail(405, 'Use POST.');
  const read = { '/api/staff/app/auto': () => appAuto(env, user, url.searchParams.get('part')), '/api/staff/app/gmail': () => appGmail(env) }[url.pathname];
  return read ? (request.method === 'GET' ? read() : fail(405, 'Use GET.')) : null;
}
