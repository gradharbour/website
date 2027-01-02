// The computers of the team that work for the customers (docs/COMPUTERS.md, docs/AGENT-LINK.md "Computers"). Rules:
//   - A computer belongs to a person (agent_keys.holder), an owner or an admin. When that person is no longer one, its key opens nothing with the
//     very next call (agentFromRequest, agents.mjs), and taking the access away ends all their computers in the same step (computersOf, staff.mjs).
//   - Nobody sees, sends or copies a key. The page gives a line with a ticket, good once and for half an hour. The computer makes its own key and
//     sends the SHA-256 of it. Of the ticket too only the SHA-256 is stored.
//   - An owner's computer counts at once. The one of an admin waits until an owner allows it, 7 days at most.
//   - The program they load is packed by the build (AGENT_APP, build.mjs). A visitor and a customer never get it.
//   - While a computer is added, it says which step is finished and what stops it (COMPUTER_STEPS). The ticket of its line opens that and nothing else
//     once it was used, for a day.
//   - Mac and Linux take the same script. The table of the lines knows only windows and mac (a CHECK, and migrations only add), so the computer itself says at
//     joining what it is: steps_json.system. agent_keys.system is free text.
//   - A customer can be kept for one computer (applydesk_autopilot.computer). While that one is on, no other takes their work (computerKept).
//   - The person of a computer gets an email with the steps: the first time, and once when it is not connected any more or needs them
//     (computerMails). It holds no line, no ticket and no key.
//
// Without a key, with a ticket:  GET /api/agent/join/:ticket[/windows|/mac|/linux|/app], POST /api/agent/join/:ticket { code, label, app, system },
//                                POST /api/agent/join/:ticket/step { step, stuck, asks }
// With the computer's key:       GET, DELETE /api/agent/me, POST /api/agent/me/key { code }, GET /api/agent/app
// The team:                      GET /api/staff/computers, POST .../invites { system }, POST .../email { email or name }, POST .../requests/:id { allow }, PATCH, DELETE .../:name
const COMPUTER_TICKET = /^[A-Za-z0-9_-]{43}$/;
const COMPUTER_SYSTEMS = { windows: 'Windows', mac: 'Mac', linux: 'Linux' };
const computerSystem = (row) => `COALESCE(${row}steps_json ->> 'system', ${row}system)`; // what a line of the list is for (SQL)
const COMPUTER_WORKS = ['auto', 'asked', 'paused'];
const COMPUTER_LINE_MINUTES = 30;
const COMPUTER_WAIT_DAYS = 7;
const COMPUTER_LINES_A_DAY = 10;
const COMPUTER_ON_MINUTES = 5; // a computer calls every 1 to 2 minutes
// The steps of adding a computer, in their order (dist/staff-add-computer.js has the words). opened: its line was started there. joined: its key counts, or waits for an owner.
// window: ApplyJet is open there. What comes after it goes on inside the app (applyjet/gradharbour/needs.py).
const COMPUTER_STEPS = ['opened', 'python', 'program', 'joined', 'window', 'office', 'claude', 'login', 'test'];
const COMPUTER_THERE = 'open ApplyJet there, then More, This computer';
// What can stop a computer, in the words the team reads. The tool sends the code, and a text of its own where it knows more: which of the two that write
// (Claude, ChatGPT) can not go on, and why.
const COMPUTER_PROBLEMS = { 'claude-missing': 'Claude is not installed on this computer: ' + COMPUTER_THERE, 'claude-signed-out': 'Claude is not logged in on this computer: ' + COMPUTER_THERE,
  'claude-limit': 'Claude’s limit is reached', 'gpt-signed-out': 'ChatGPT is not logged in on this computer: ' + COMPUTER_THERE, 'gpt-limit': 'ChatGPT’s limit is reached',
  'office-missing': 'LibreOffice is missing on this computer: ' + COMPUTER_THERE, update: 'The new version did not start, the old one goes on', other: 'Something is wrong on this computer' };
const COMPUTER_GOES_ON = ['update']; // these do not stop the work
const COMPUTER_LIMITS = ['claude-limit', 'gpt-limit']; // these end by themselves: nobody gets an email
const COMPUTER_SPENT = 'This line was used already or is older than half an hour. Make a new one in Operations, Team, Computers.';
let computerFiles = null; // the files of the site, from createWorker (worker.mjs)

// May this person's computer work? The row of booking_access is read with the key, so an access that ends counts at once.
const computerHolderMay = (env, email, row) => isOwnerEmail(env, email) || Boolean(!isRetiredOperator(env, email) && row?.enabled === 1 && staffLevel(row) === 'admin');
const computerLabel = (value) => engineLine(value, 40) || 'Computer';
const computerApp = () => (AGENT_APP ? { version: AGENT_APP.version, sha256: AGENT_APP.sha256, bytes: AGENT_APP.bytes } : null);
const computerText = (text, status = 200) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

// What the tool says stops it: undefined changes nothing (an older tool), null says that all is well again.
function computerProblem(value, at) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!engineObject(value) || !Object.hasOwn(COMPUTER_PROBLEMS, value.code)) fail(422, 'Send problem as { code, text, until }, with code ' + Object.keys(COMPUTER_PROBLEMS).join(', ') + '.');
  return { code: value.code, text: engineLine(value.text, 200), until: engineTime(value.until), at };
}
const computerStopped = (problem, at) => Boolean(problem && !COMPUTER_GOES_ON.includes(problem.code) && !(problem.until && problem.until <= at));
// One sentence for the page. Times are for the browser, which knows the clock of the person: they stay in until.
const computerSentence = (problem) => (problem ? problem.text || COMPUTER_PROBLEMS[problem.code] : null);

// Nothing stops the computer k just now. at: SQL for the time.
const computerFree = (at) => `(k.problem_json IS NULL OR k.problem_json ->> 'code' IN (${COMPUTER_GOES_ON.map((code) => `'${code}'`).join()}) OR k.problem_json ->> 'until' <= ${at})`;
// The other computer that this customer is kept for, while it can work: its name, else NULL. customer: SQL for the ID. A computer that is off, paused or stopped
// keeps nobody waiting: the first one that is free takes over. byItself: for the hourly work, which one that works only when asked does not do.
const computerKept = (customer, me, at, since, byItself = false) => `(SELECT k.name FROM applydesk_autopilot z JOIN agent_keys k ON k.name = z.computer WHERE z.candidate_id = ${customer} AND k.name <> ${me} AND k.revoked_at IS NULL
    AND k.works ${byItself ? "= 'auto'" : "<> 'paused'"} AND k.last_seen_at > ${since} AND ${computerFree(at)})`;
// An order for a letter: the letter goes with a CV, and only the computer that brought the CV can add it there (agentCvCoverLetter). The others leave it, also while that one is off.
const computerOfOrder = (me, at, since) => `NULLIF(COALESCE(CASE WHEN o.kind = 'letter' THEN (SELECT CASE WHEN k.name = ${me} THEN '' ELSE k.name END FROM matches m JOIN agent_records r ON r.candidate_id = m.candidate_id AND r.kind = 'cv' AND r.result_id = m.review_cv_id
    JOIN agent_keys k ON k.name = r.agent WHERE m.id = o.match_id AND k.revoked_at IS NULL LIMIT 1) END, ${computerKept('o.candidate_id', me, at, since)}), '')`;
const computerSince = (at) => engineLater(at, -COMPUTER_ON_MINUTES);

// The orders that this key holds go back to the others. That was no failed try.
const computerGivesBack = (db, name) => stmt(db, "UPDATE engine_orders SET state = 'waiting', taken_by = NULL, lease_until = NULL, tries = MAX(0, tries - 1) WHERE state = 'taken' AND taken_by = ?", name);
// A computer that goes, or all of a person: the key, its steps, its orders and its runs, in one batch. The first statement answers with the names.
function computersEnd(db, { name = null, holder = null }, at) {
  const mine = '(SELECT k.name FROM agent_keys k WHERE k.holder IS NOT NULL AND (k.name = ?1 OR k.holder = ?2))';
  return [
    stmt(db, 'UPDATE agent_keys SET revoked_at = ?3 WHERE holder IS NOT NULL AND (name = ?1 OR holder = ?2) AND revoked_at IS NULL RETURNING name', name, holder, at),
    stmt(db, 'DELETE FROM agent_leases WHERE agent IN ' + mine, name, holder),
    stmt(db, "UPDATE engine_orders SET state = 'waiting', taken_by = NULL, lease_until = NULL, tries = MAX(0, tries - 1) WHERE state = 'taken' AND taken_by IN " + mine, name, holder),
    stmt(db, "UPDATE engine_runs SET state = 'stopped', finished_at = ?3 WHERE state = 'working' AND agent IN " + mine, name, holder, at),
    ...(holder ? [stmt(db, 'DELETE FROM agent_invites WHERE holder = ? AND (used_at IS NULL OR allowed IS NULL)', holder)] : []),
  ];
}

// ---------- The program ----------
async function computerAppFile(request, env, url) {
  const entry = AGENT_APP && computerFiles?.get(AGENT_APP.path);
  if (!entry) fail(503, 'This version of the website has no program for computers. Try again later.');
  const headers = { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store', ETag: '"' + AGENT_APP.sha256 + '"', 'X-Content-Type-Options': 'nosniff' };
  if (etagMatches(request, headers.ETag)) return new Response(null, { status: 304, headers });
  if (!entry.external) return new Response(Uint8Array.from(atob(entry.content), (character) => character.charCodeAt(0)), { headers });
  const stored = await env.ASSETS?.fetch(new Request(new URL(AGENT_APP.path, url)));
  if (stored?.status !== 200) fail(503, 'The program can not be loaded now. Try again later.');
  return new Response(stored.body, { headers });
}

// ---------- A computer that comes with a ticket ----------
async function computerJoinRoute(request, env, url) {
  const [, ticket, part] = url.pathname.match(/^\/api\/agent\/join\/([^/]+)(?:\/(windows|mac|linux|app|step))?$/) || [];
  if (!ticket) fail(404, 'This agent route was not found.');
  const db = env.DB, at = now(), method = request.method, script = Object.hasOwn(COMPUTER_SYSTEMS, part || '');
  const hash = COMPUTER_TICKET.test(ticket) ? await serviceHex(jobEncoder.encode(ticket)) : '';
  const read = () => stmt(db, `SELECT i.id, i.holder, i.system, i.expires_at AS expiresAt, i.used_at AS usedAt, i.key_hash AS keyHash, i.name, i.allowed, i.made_at AS madeAt, a.enabled, a.role, a.access
    FROM agent_invites i LEFT JOIN booking_access a ON a.email = i.holder WHERE i.ticket_hash = ?`, hash).first();
  const invite = hash ? await read() : null;
  const over = !invite || (invite.allowed === null && invite.expiresAt <= at);
  if (part === 'step') return computerStep(request, env, over || invite.madeAt < engineLater(at, -1440) ? null : invite, at);
  if (script) {
    if (method !== 'GET') fail(405, 'Use GET.');
    if (over || invite.usedAt) return computerText(part === 'windows' ? 'Write-Host "' + COMPUTER_SPENT + '"\r\n' : 'echo "' + COMPUTER_SPENT + '"\n');
    await run(computerStepDone(db, invite.id, 'opened', at, part));
    return computerText(COMPUTER_SCRIPTS[part].replaceAll('{{URL}}', url.origin).replaceAll('{{TICKET}}', ticket));
  }
  if (over) fail(404, COMPUTER_SPENT);
  if (!computerHolderMay(env, invite.holder, invite)) fail(403, 'Only an owner or an admin can add a computer.');
  if (part === 'app') return method !== 'GET' ? fail(405, 'Use GET.') : invite.usedAt ? fail(404, COMPUTER_SPENT) : computerAppFile(request, env, url);
  const answer = (row, status = 200) => json({ name: row.name, state: !row.usedAt ? 'open' : row.allowed === null ? 'waiting' : row.allowed ? 'allowed' : 'refused' }, status);
  if (method === 'GET') return answer(invite);
  if (method !== 'POST') fail(405, 'Use GET or POST.');
  const data = await readJson(request, 2048);
  const code = String(data.code ?? '').toLowerCase();
  if (!AGENT_SHA256.test(code)) fail(422, 'Send the SHA-256 of the computer’s own key in code.');
  // The same code again gets the same answer: an answer that was lost locks nobody out.
  const known = (row) => (row.keyHash === code ? answer(row) : fail(409, COMPUTER_SPENT));
  if (invite.usedAt) return known(invite);
  const label = computerLabel(data.label), owner = isOwnerEmail(env, invite.holder), system = Object.hasOwn(COMPUTER_SYSTEMS, data.system) ? data.system : null; // null: a program from before
  // The answer to an earlier line was lost, and the person made a new one: the computer keeps its one key and its name. A key that was taken away,
  // or that belongs to somebody else, comes in with no line.
  const had = await stmt(db, 'SELECT name, holder, revoked_at AS revokedAt FROM agent_keys WHERE key_hash = ?', code).first();
  if (had) {
    if (had.revokedAt || had.holder !== invite.holder) fail(409, COMPUTER_SPENT);
    const moved = (await batch(db, [
      stmt(db, 'DELETE FROM agent_invites WHERE name = ?1 AND ticket_hash <> ?2 AND EXISTS (SELECT 1 FROM agent_invites i WHERE i.ticket_hash = ?2 AND i.used_at IS NULL)', had.name, hash),
      stmt(db, 'UPDATE agent_invites SET used_at = ?2, key_hash = ?3, label = ?4, name = ?5, allowed = 1, decided_at = ?2, decided_by = holder WHERE ticket_hash = ?1 AND used_at IS NULL RETURNING name', hash, at, code, label, had.name),
      computerStepDone(db, invite.id, 'joined', at),
    ]))[1].results?.length;
    return moved ? answer({ usedAt: at, name: had.name, allowed: 1 }) : known(await read());
  }
  const base = (invite.holder.split(/[@.+_-]/)[0] + '-' + label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 36).replace(/-+$/, '') || 'computer';
  const who = { id: 'agent:' + base, email: invite.holder, isAgent: true };
  for (let tries = 0; ; tries += 1) {
    const taken = new Set((await all(stmt(db, `SELECT name FROM agent_keys WHERE substr(name, 1, ?2) = ?1 UNION SELECT name FROM agent_invites WHERE substr(name, 1, ?2) = ?1`, base, base.length))).map((row) => row.name));
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = base + '-' + n;
    try {
      const [used] = await batch(db, [
        stmt(db, `UPDATE agent_invites SET used_at = ?2, key_hash = ?3, label = ?4, app_version = ?5, name = ?6, allowed = ?7, decided_at = ?8, decided_by = ?9, expires_at = ?10
          WHERE ticket_hash = ?1 AND used_at IS NULL RETURNING id`, hash, at, code, label, engineLine(data.app, 60) || null, name, owner ? 1 : null, owner ? at : null, owner ? invite.holder : null, engineLater(at, COMPUTER_WAIT_DAYS * 1440)),
        trackActivity(db, 'staff', who, owner ? 'Computer added' : 'Computer asks to be added', name, at, { afterWrite: true }),
        computerStepDone(db, invite.id, 'joined', at, system),
        ...(owner ? [computerKey(db, 'ticket_hash', hash, code, at)] : []),
        // A second line on a computer that waits already: the owners see one request, the newest.
        stmt(db, 'DELETE FROM agent_invites WHERE key_hash = ?1 AND holder = ?2 AND allowed IS NULL AND ticket_hash <> ?3 AND EXISTS (SELECT 1 FROM agent_invites i WHERE i.ticket_hash = ?3 AND i.key_hash = ?1)', code, invite.holder, hash),
      ]);
      if (used.results?.length) return answer({ usedAt: at, name, allowed: owner ? 1 : null }, 201);
      return known(await read());
    } catch (error) {
      if (error instanceof ApiError || tries >= 3) throw error; // another computer took the name, or this same call came twice
      const row = await read();
      if (row?.usedAt) return known(row);
    }
  }
}
// A step that is finished takes away what stopped it. What it says is for the person who adds the computer and for the owners, so it opens nothing.
const computerStepDone = (db, id, step, at, system = null) => stmt(db, `UPDATE agent_invites SET steps_json = json_set(COALESCE(steps_json, '{}'), '$.' || ?2, ?3${system ? ", '$.system', ?4" : ''}), stuck_json = NULL WHERE id = ?1`,
  id, step, at, ...(system ? [system] : []));
async function computerStep(request, env, invite, at) {
  if (request.method !== 'POST') fail(405, 'Use POST.');
  if (!invite || !computerHolderMay(env, invite.holder, invite)) fail(404, COMPUTER_SPENT);
  const { step, stuck, asks } = await readJson(request, 2048); // stuck: what stops this step. asks: it only waits for the person at that computer
  if (!COMPUTER_STEPS.includes(step)) fail(422, 'Send step as one of ' + COMPUTER_STEPS.join(', ') + '.');
  const text = stuck === undefined || stuck === null ? null : engineLine(stuck, 200) || 'It stopped without a reason.';
  await run(text ? stmt(env.DB, 'UPDATE agent_invites SET stuck_json = ?2 WHERE id = ?1', invite.id, JSON.stringify({ step, text, asks: asks === true, at })) : computerStepDone(env.DB, invite.id, step, at));
  return json({ heard: true });
}
// The key of a request that is allowed. key_hash is named once more, so that only the computer whose code won gets one.
const computerKey = (db, by, value, code, at) => stmt(db, `INSERT INTO agent_keys (name, key_hash, scope, created_by, created_at, holder, label, system, app_version)
  SELECT name, key_hash, 'all', holder, ?3, holder, label, ${computerSystem('')}, app_version FROM agent_invites WHERE ${by} = ?1 AND (?2 IS NULL OR key_hash = ?2) AND allowed = 1
  AND NOT EXISTS (SELECT 1 FROM agent_keys k WHERE k.key_hash = agent_invites.key_hash)`, value, code, at);

// ---------- A computer with its key ----------
async function computerAgentRoute(request, env, url, agent) {
  const { pathname } = url, method = request.method, db = env.DB, at = now();
  if (pathname === '/api/agent/app' && method === 'GET') return computerAppFile(request, env, url);
  if (pathname === '/api/agent/me' && method === 'GET') return json({ name: agent.name, label: agent.label, holder: agent.holder, system: agent.system, works: agent.works, expiresAt: agentKeyEnds(agent.createdAt), app: computerApp() });
  if (!['/api/agent/me', '/api/agent/me/key'].includes(pathname) || !['DELETE', 'POST'].includes(method)) return null;
  if (!agent.holder) fail(403, 'Only the key of a teammate’s computer does this.');
  if (pathname === '/api/agent/me' && method === 'DELETE') {
    await batch(db, [...computersEnd(db, { name: agent.name }, at), trackActivity(db, 'agent', agent, 'Computer taken away', agent.name, at)]);
    return json({ removed: true });
  }
  if (pathname !== '/api/agent/me/key' || method !== 'POST') return null;
  const code = String((await readJson(request, 1024)).code ?? '').toLowerCase();
  if (!AGENT_SHA256.test(code)) fail(422, 'Send the SHA-256 of the new key in code.');
  if (code !== agent.keyHash) {
    const [saved] = await batch(db, [
      stmt(db, 'UPDATE agent_keys SET key_hash = ?1, created_at = ?2 WHERE name = ?3 AND key_hash = ?4 AND NOT EXISTS (SELECT 1 FROM agent_keys k WHERE k.key_hash = ?1) RETURNING name', code, at, agent.name, agent.keyHash),
      trackActivity(db, 'agent', agent, 'Computer renewed its key', agent.name, at, { afterWrite: true }),
    ]);
    if (!saved.results?.length) fail(409, 'This code was used before. Make a new key.');
  }
  return json({ renewed: true, expiresAt: agentKeyEnds(code === agent.keyHash ? agent.createdAt : at) });
}

// ---------- The email to the person of a computer ----------
const COMPUTER_MAIL = 'computer-mail:'; // in automation_state, with the name of the computer, or with the email address for the first steps: when it went out
const COMPUTER_MAIL_MINUTES = 10; // a button sends the same email once in this time
const COMPUTER_STUCK_MINUTES = 30; // what stops a computer is often over by itself
const computerSteps = (env, email) => `1. On the computer you want to connect, open ${automationOrigin(env)}/staff#team and sign in.
2. Under Computers press Add a computer, then Windows, Mac or Linux, and copy the line it shows.
3. Windows: open PowerShell from the Start menu. Mac or Linux: open Terminal. Paste the line and press Enter.
4. ApplyJet opens after about a minute. Log in to Claude there, with your own account. The rest goes by itself.

The line is good once and for ${COMPUTER_LINE_MINUTES} minutes. Make it yourself, at that computer, and send it to nobody.` + (isOwnerEmail(env, email) ? '' : ' An owner allows a new computer, then it begins.');
const computerFirstMail = (env, email) => ['Connect your computer to GradHarbour',
  'Connect your computer once. While it is on, it finds roles, writes CVs and answers forms for our customers by itself. You need a computer with Windows, macOS or Linux, and your own Claude account.\n\n' + computerSteps(env, email)];
const computerWaits = (problem, at) => computerStopped(problem, at) && !COMPUTER_LIMITS.includes(problem.code);
// What stops it, or else that it is off. The computer's own words stay in Operations.
function computerLostMail(env, row, at) {
  const problem = jsonOr(row.problem, null), seen = new Date(row.seen), last = `\n\nYou do not use it any more? Press Remove at Operations, Team, Computers: ${automationOrigin(env)}/staff#team`;
  if (computerWaits(problem, at)) return [`Your computer ${row.label} needs you`, `${row.label} takes no work now. ${problem.code === 'other' ? 'Something is wrong there: Operations, Team, Computers says what' : COMPUTER_PROBLEMS[problem.code]}.\n\nIt goes on by itself after that. To add it once more:\n\n`
    + computerSteps(env, row.holder) + last];
  return [`Your computer ${row.label} is not connected`, (row.seenAt ? `${row.label} was last connected on ${engineDayName.format(seen)} at ${engineClock.format(seen)}, Irish time. Until it is back it takes no work.` : `${row.label} was added and has not connected yet.`) + '\n\n'
    + 'Turn it on, log in to it and look whether it has internet. It connects by itself within 15 minutes.\n\nIs it on and still not connected? Then add it once more:\n\n' + computerSteps(env, row.holder) + last];
}
// Claimed first, so that two runs send one. since: an email after this time counts as sent.
async function computerMail(env, key, to, [subject, text], at, since, tries = false) {
  const db = env.DB, mark = COMPUTER_MAIL + key;
  const mine = await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    WHERE automation_state.value <= ?3 RETURNING key`, mark, at, since).first();
  if (!mine) return 'wait';
  const result = await applydeskTeamMail(env, to, subject, text, mark + ':' + at);
  if (result === 'sent') { if (tries) await run(stmt(db, 'DELETE FROM automation_state WHERE key = ?', 'computer-mail-try:' + key)); return result; }
  if (!tries || !await applydeskTried(db, 'computer-mail-try:' + key, at)) await run(stmt(db, 'DELETE FROM automation_state WHERE key = ? AND value = ?', mark, at));
  return result;
}
// The 5-minute job (automations.mjs): one computer a run, 8 to 20 o'clock in Ireland, one email for each time it is lost. Off counts after 24 hours,
// Saturday and Sunday left out: a computer that is off at the weekend is no news. One query when there is none, else up to 4 calls.
async function computerMails(env, at) {
  const { year, month, day, hour } = dublinParts(new Date(at)), weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (hour < 8 || hour >= 20) return 0;
  const off = weekday % 6 ? engineLater(at, weekday === 1 ? -4320 : -1440) : '';
  const rows = await all(stmt(env.DB, `SELECT * FROM (SELECT k.name, k.holder, k.label, k.problem_json AS problem, k.last_seen_at AS seenAt, COALESCE(k.last_seen_at, k.created_at) AS seen, a.enabled, a.role, a.access, s.value AS mailed,
      CASE WHEN COALESCE(k.last_seen_at, k.created_at) < ?1 THEN COALESCE(k.last_seen_at, k.created_at) WHEN k.problem_json ->> 'at' < ?2 AND ${computerFree('?3')} IS NOT TRUE AND k.problem_json ->> 'code' NOT IN (${COMPUTER_LIMITS.map((code) => `'${code}'`).join()}) THEN k.problem_json ->> 'at' END AS since
    FROM agent_keys k LEFT JOIN booking_access a ON a.email = k.holder LEFT JOIN automation_state s ON s.key = '${COMPUTER_MAIL}' || k.name
    WHERE k.holder IS NOT NULL AND k.revoked_at IS NULL AND k.works <> 'paused') WHERE since IS NOT NULL AND (mailed IS NULL OR mailed < since) ORDER BY since`, off, engineLater(at, -COMPUTER_STUCK_MINUTES), at));
  const row = rows.find((one) => computerHolderMay(env, one.holder, one));
  return row && await computerMail(env, row.name, row.holder, computerLostMail(env, row, at), at, row.since, true) === 'sent' ? 1 : 0;
}

// ---------- The team ----------
async function staffComputersRoute(request, env, url, user) {
  const { pathname } = url, method = request.method, db = env.DB, at = now();
  if (pathname === '/api/staff/computers' && method === 'GET') return computersList(env, user, at);
  if (pathname === '/api/staff/computers/invites' && method === 'POST') {
    const { system } = await readJson(request, 1024);
    if (!Object.hasOwn(COMPUTER_SYSTEMS, system)) fail(422, 'Choose Windows, Mac or Linux.');
    if (!AGENT_APP) fail(503, 'This version of the website has no program for computers.');
    const ticket = agentNewKey().slice(4), expiresAt = engineLater(at, COMPUTER_LINE_MINUTES), id = crypto.randomUUID();
    const [made] = await batch(db, [
      stmt(db, `INSERT INTO agent_invites (id, ticket_hash, holder, system, made_at, expires_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6
        WHERE (SELECT COUNT(*) FROM agent_invites WHERE holder = ?3 AND made_at > ?7) < ?8 RETURNING id`, id, await serviceHex(jobEncoder.encode(ticket)), user.email, system === 'windows' ? system : 'mac', at, expiresAt, engineLater(at, -1440), COMPUTER_LINES_A_DAY),
      auditStaff(db, user, 'Computer line made', id, at, true),
    ]);
    if (!made.results?.length) fail(429, 'That were ' + COMPUTER_LINES_A_DAY + ' lines in a day. Go on tomorrow.');
    const address = url.origin + '/api/agent/join/' + ticket + '/' + system;
    // A Linux has curl or wget, and not always both.
    return json({ id, expiresAt, line: system === 'windows' ? 'irm ' + address + ' | iex' : system === 'mac' ? 'curl -fsSL ' + address + ' | bash'
      : 'u=' + address + '; (command -v curl >/dev/null && curl -fsSL $u || wget -qO- $u) | bash' }, 201);
  }
  if (pathname === '/api/staff/computers/email' && method === 'POST') {
    const { email, name } = await readJson(request, 1024);
    let to = cleanEmail(email) || user.email, key = to, mail;
    if (name !== undefined) {
      const row = await stmt(db, `SELECT name, holder, label, problem_json AS problem, last_seen_at AS seenAt, COALESCE(last_seen_at, created_at) AS seen FROM agent_keys WHERE name = ? AND holder IS NOT NULL AND revoked_at IS NULL`, String(name)).first();
      if (!row) fail(404, 'This computer is not on the list any more.');
      if (row.seenAt > computerSince(at) && !computerWaits(jsonOr(row.problem, null), at)) fail(409, 'This computer is connected.');
      [to, key, mail] = [row.holder, row.name, computerLostMail(env, row, at)];
    }
    if (to !== user.email && !user.isOwner) fail(403, 'Only an owner emails the steps to somebody else.');
    if (!mail) {
      if (!(await crmTeam(env)).some((person) => person.email === to && ['owner', 'admin'].includes(person.role))) fail(422, 'Only owners and admins have computers. Give this person Admin access first.');
      mail = computerFirstMail(env, to);
    }
    const result = await computerMail(env, key, to, mail, at, engineLater(at, -COMPUTER_MAIL_MINUTES));
    if (result === 'wait') fail(429, 'This email went out a few minutes ago.');
    if (result !== 'sent') fail(503, 'The email did not go out. Try again in a few minutes.');
    await run(auditStaff(db, user, 'Computer steps emailed', key, at));
    return json({ sent: true });
  }
  const asked = pathname.match(/^\/api\/staff\/computers\/requests\/([^/]+)$/);
  if (asked && method === 'POST') {
    const { allow } = await readJson(request, 1024), id = decodePath(asked[1]);
    if (typeof allow !== 'boolean') fail(422, 'Say whether you allow this computer.');
    const row = await stmt(db, `SELECT i.name, i.holder, a.enabled, a.role, a.access FROM agent_invites i LEFT JOIN booking_access a ON a.email = i.holder
      WHERE i.id = ?1 AND i.used_at IS NOT NULL AND i.allowed IS NULL AND i.expires_at > ?2`, id, at).first();
    if (!row) fail(404, 'This request is gone. The list shows what waits now.');
    if (allow && !computerHolderMay(env, row.holder, row)) fail(409, 'This person is no admin any more.');
    const [saved] = await batch(db, [
      stmt(db, 'UPDATE agent_invites SET allowed = ?2, decided_at = ?3, decided_by = ?4 WHERE id = ?1 AND allowed IS NULL RETURNING id', id, allow ? 1 : 0, at, user.email),
      auditStaff(db, user, allow ? 'Computer allowed' : 'Computer refused', row.name, at, true),
      ...(allow ? [computerKey(db, 'id', id, null, at)] : []),
    ]);
    if (!saved.results?.length) fail(409, 'Somebody decided this a moment ago.');
    return json({ allowed: allow });
  }
  const one = pathname.match(/^\/api\/staff\/computers\/([^/]+)$/);
  if (!one || !['PATCH', 'DELETE'].includes(method)) fail(404, 'This page was not found.');
  const name = decodePath(one[1]);
  const row = await stmt(db, 'SELECT holder, label, works FROM agent_keys WHERE name = ? AND holder IS NOT NULL AND revoked_at IS NULL', name).first();
  if (!row) fail(404, 'This computer is not on the list any more.');
  if (row.holder !== user.email && !user.isOwner) fail(403, 'Only the person of this computer or an owner changes it.');
  if (method === 'DELETE') {
    await batch(db, [...computersEnd(db, { name }, at), auditStaff(db, user, 'Computer taken away', name, at)]);
    return json({ removed: true });
  }
  const data = await readJson(request, 1024), label = data.label === undefined ? row.label : engineLine(data.label, 40), works = data.works ?? row.works;
  if (!label) fail(422, 'Give the computer a name.');
  if (!COMPUTER_WORKS.includes(works)) fail(422, 'Choose by itself, only when asked, or paused.');
  await batch(db, [
    stmt(db, 'UPDATE agent_keys SET label = ?2, works = ?3 WHERE name = ?1 AND revoked_at IS NULL AND (label IS NOT ?2 OR works <> ?3)', name, label, works),
    auditStaff(db, user, 'Computer changed', name, at, true),
    ...(works === 'paused' ? [computerGivesBack(db, name)] : []),
  ]);
  return json({ saved: true });
}

async function computersList(env, user, at) {
  const { one, list } = readTogether(env.DB);
  const [keys, requests, waiting, joining, mailed, team] = await Promise.all([
    list(`SELECT k.name, k.holder, k.label, k.system, k.works, k.problem_json AS problem, k.last_seen_at AS lastSeenAt, k.next_run_at AS nextRunAt, k.app_version AS version, k.created_at AS createdAt,
        r.candidate_id AS customer, ${CUSTOMER_NAME} AS customerName, r.step, r.note
      FROM agent_keys k LEFT JOIN engine_runs r ON r.agent = k.name AND r.state = 'working' AND r.beat_at > ?1 ${customerNameJoins('r.candidate_id')}
      WHERE k.holder IS NOT NULL AND k.revoked_at IS NULL ORDER BY k.last_seen_at DESC, k.name`, engineLater(at, -ENGINE_SILENT_MINUTES)),
    list(`SELECT id, holder, ${computerSystem('')} AS system, label, used_at AS usedAt FROM agent_invites WHERE used_at IS NOT NULL AND allowed IS NULL AND expires_at > ?1 ORDER BY used_at`, at),
    // No computer may take the order of a customer whose applying is paused, so it is counted apart.
    one(`SELECT COUNT(*) AS n, COUNT(CASE WHEN EXISTS (SELECT 1 FROM applydesk_autopilot z WHERE z.candidate_id = o.candidate_id AND z.started_at IS NOT NULL AND z.running = 0) THEN 1 END) AS held
      FROM engine_orders o WHERE o.state = 'waiting' AND o.expires_at > ?1`, at),
    // The newest line of each person that was started on a computer in the last day, until its test is over.
    list(`SELECT id, holder, ${computerSystem('')} AS system, name, json_remove(steps_json, '$.system') AS steps, stuck_json AS stuck FROM agent_invites i WHERE steps_json IS NOT NULL AND made_at > ?1 AND allowed IS NOT 0
      AND NOT EXISTS (SELECT 1 FROM agent_invites n WHERE n.holder = i.holder AND n.steps_json IS NOT NULL AND (n.made_at > i.made_at OR (n.made_at = i.made_at AND n.id > i.id))) ORDER BY made_at DESC`, engineLater(at, -1440)),
    list(`SELECT substr(key, ${COMPUTER_MAIL.length + 1}) AS id, value FROM automation_state WHERE key >= '${COMPUTER_MAIL}' AND key < 'computer-mail;'`),
    crmTeam(env),
  ]);
  const mails = new Map(mailed.map((row) => [row.id, row.value]));
  const seen = new Map(); // a computer works for one customer at a time. Two rows are a run that ended without a word
  for (const row of keys) if (!seen.has(row.name)) seen.set(row.name, row);
  // Who may have a computer and has none, for the button that emails the steps.
  const without = team.filter(({ email, role }) => ['owner', 'admin'].includes(role) && (user.isOwner || email === user.email) && ![...keys, ...requests].some((row) => row.holder === email));
  return json({ at, newest: AGENT_APP?.version || null, waiting: (waiting?.n || 0) - (waiting?.held || 0), held: waiting?.held || 0, mayAllow: Boolean(user.isOwner), without: without.map(({ email }) => ({ email, mine: email === user.email, mailedAt: mails.get(email) || null })),
    computers: [...seen.values()].map(({ problem, createdAt, step, note, customer, customerName, ...row }) => {
      const wrong = jsonOr(problem, null), stops = computerStopped(wrong, at);
      return { ...row, on: Boolean(row.lastSeenAt && row.lastSeenAt > engineLater(at, -COMPUTER_ON_MINUTES)), mine: row.holder === user.email, may: row.holder === user.email || Boolean(user.isOwner), keyEnds: agentKeyEnds(createdAt), mailedAt: mails.get(row.name) || null,
        problem: wrong && (stops || !wrong.until) ? { code: wrong.code, text: computerSentence(wrong), until: wrong.until, stops } : null, now: customer ? { customer, name: customerName || 'a customer', step, note } : null };
    }),
    requests: requests.filter((row) => user.isOwner || row.holder === user.email).map((row) => ({ ...row, mine: row.holder === user.email })),
    joining: joining.filter((row) => user.isOwner || row.holder === user.email).map((row) => ({ ...row, steps: jsonOr(row.steps, {}), stuck: jsonOr(row.stuck, null), mine: row.holder === user.email })) });
}
