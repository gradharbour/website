// Scrape Studio inside GradHarbour: it does what the team asks for under Operations > Jobs found > Requests (docs/SCRAPE-STUDIO.md). No key, no other
// server and no computer: it runs in one Durable Object of this Worker, because Cloudflare gives each of its steps 30 seconds of processor time and a
// Worker on the Free plan far less. Rules:
//   - It reads only when somebody of the team asked, or at the times they chose. Nothing runs by itself.
//   - One step is one alarm: at most SR_CALLS requests to other sites and SR_DB calls to the database (the plan allows 50 each), SR_LANES sites side by
//     side. What is left waits for the next step, a second later. A step that dies is done again, piece by piece, so one list or website can stop nobody.
//   - What the team set is kept and nothing else: the countries, how old an advert may be, and no entry that is no job, no advert that is over and none
//     that stands there twice (studio-set.mjs, studio-keep.mjs). The rest is not stored, and an advert that was opened and left out is not opened again.
//   - A job that is not on a board's whole list any more is closed. A list that is suddenly empty, far shorter or not there is believed the second time,
//     six hours later at the earliest: two requests can read one list within a second.
//   - The text of an advert is read for its level, languages, sponsorship and pay (studio-words.mjs) and then forgotten.
//   - The website of an employer is what its adverts or the home page of its board name (studio-site.mjs). It is looked for once.
//   - Nothing about a customer is ever here: the object knows the request, the boards and their jobs.
// The order: srTake (the next request) > srPlan (what it needs) > srRound (one step) > srFinish (what is told about it).
const SR_LANES = 5, SR_CALLS = 45, SR_DB = 44, SR_ROUND_MS = 20000;
const SR_SAVE = 250;           // jobs in one statement
const SR_FILLS = 6;            // adverts read one by one before other boards have their turn
const SR_UNSURE = 40;          // new adverts of one board that are opened only to see where the job is
const SR_ALL_AT = 12;          // more new adverts than this on a Greenhouse board: its whole list with all texts is one request
const SR_ALONE = 150;          // adverts that one reading opens one by one where all texts in one answer are too long. The next readings bring the others
const SR_TRIES = 3, SR_FAULTS = 5;
const SR_FRESH_HOURS = 12;     // a search does not read a board again that was read this lately
const SR_SEEN_HOURS = 20;      // a job that is still on its list is marked as seen, once a day: from then on it is counted how long it is kept (retention.mjs)
const SR_SHORT = 3;            // a list that had this many of our jobs or more, and has lost over half of them, is looked at a second time before they are closed
const SR_SURE_HOURS = 6;       // that second look counts only this long after the first
const SR_TELL_MS = 8000;
const SR_MOST = 15000;         // open jobs in all. A job takes about a kilobyte with its indexes, and the page reads them all
const SR_NEW_DAY = 8000;       // new jobs in one day (UTC). Each writes six rows or more, and the plan allows 100,000 a day for the whole site
const SR_REWORK = 400;         // jobs in one step when the rules for places have changed (srRework)
const SR_FOUND = 1000;         // the most jobs one request lists
const SR_HOMES = 150;          // home pages of boards that one reading looks at for the website of the employer. The others come with the next one
const SR_OBJECT = 'one';
// sentBy: its own mark on the jobs it brings, so that the whole list of a Scrape Studio outside with the same name takes none of them away.
const srAgent = () => ({ id: 'agent:scrape-studio', email: 'agent:scrape-studio', name: 'Scrape Studio', sentBy: 'Scrape Studio inside', isOwner: false, isAgent: true });
const SR_AGENCY = /\b(?:recruit(?:ment|ers?|ing|ings)?|staffing|headhunt\w*|executive search|search (?:&|and) selection|talent (?:solutions|partners|acquisition partners)|employment agency|personnel|resourcing|cpl|morgan mckinley|hays|sigmar|brightwater|reperio|eolas|stelfox|la cr[eè]me|frs|osborne|collins mcnicholas|mason alexander|next generation|accreate|gempool|realtime|computer futures|robert walters|robert half|michael page|adecco|manpower|manpowergroup|randstad|harvey nash|barden|berkley group|abrivia|azon|careerwise|lincoln recruitment|principal connections|verkom|archer recruitment|icds|ergo resourcing|solas it|mcs group|vanrath|hero recruitment|matrix recruitment|excel recruitment|alternatives|3d personnel|orange recruitment)\b/i;

// ---------- Waking it ----------
// When somebody asks (scrapeStudioStaffRoute). The clock asks too (studioTick), so a call that is lost costs five minutes at most.
async function srWake(env) {
  if (!env.STUDIO) return false;
  try {
    await env.STUDIO.get(env.STUDIO.idFromName(SR_OBJECT)).fetch('https://studio/wake');
    return true;
  } catch (error) {
    console.warn('Scrape Studio did not wake up:', String(error?.message || error).slice(0, 120));
    return false;
  }
}
// Every five minutes, one read: a request waits, is being done or is due again, or the rules for places have changed.
const SR_RULES = JF_STATE + ':rules', srRulesDone = JSON.stringify({ version: JP_VERSION, done: true });
async function studioTick(env) {
  if (!env.STUDIO) return;
  const due = await stmt(env.DB, `SELECT 1 AS yes FROM scrape_requests WHERE state IN ('waiting', 'taken') OR (repeat IS NOT NULL AND next_at <= ?1)
    UNION ALL SELECT 1 WHERE COALESCE((SELECT value FROM automation_state WHERE key = '${SR_RULES}'), '') <> ?2 LIMIT 1`, now(), srRulesDone).first();
  if (due) await srWake(env);
}

class ScrapeStudio {
  constructor(state, env) {
    this.store = state.storage;
    this.env = env;
    this.hosts = new Map(); // when each site may be asked again (studio-net.mjs)
    this.adverts = new Map(); // what was read for the team in the last minutes, only here (studio-advert.mjs)
  }

  // /wake: somebody asked for something. /advert: somebody opened a job.
  async fetch(request) {
    if (new URL(request.url).pathname === '/advert') return Response.json(await saRead(this, await request.json()));
    if (await this.store.getAlarm() == null) await this.store.setAlarm(Date.now());
    return new Response(null, { status: 204 });
  }

  async alarm() {
    const wait = await srStep(this);
    if (wait !== null) await this.store.setAlarm(Date.now() + wait);
  }
}

const srWrite = (statement) => run(statement); // "run" is the request at work in most functions here

// ---------- One step ----------
// Returns the milliseconds until the next one, or null when nothing is left to do.
async function srStep({ store, env, hosts }) {
  const meter = automationMeter(env), db = meter.env.DB, agent = srAgent();
  let run = await store.get('run');
  if (run?.over) return srStopped(store, db, agent, run);
  try {
    if (run) {
      // Before the round, because a step that dies never comes to its end. Cancelled, or cleared away: what was saved stays.
      const state = (await stmt(db, 'SELECT state FROM scrape_requests WHERE id = ?', run.id).first())?.state;
      if (!['waiting', 'taken'].includes(state)) { await srClear(store, run); return 1000; }
      if (state === 'waiting') await jfTell(db, agent, run.id, { state: 'taken' });
    } else {
      if (await srRework(db)) return 200;
      run = await srTake(db);
      if (!run) return null;
      await store.put('run', run); // before anybody is told: a step that dies here goes on with it
      await jfTell(db, agent, run.id, { state: 'taken' });
    }
    const net = snNet({ hosts, store, calls: SR_CALLS, ask: env.STUDIO_FETCH || fetch });
    const work = { store, db, net, run, agent, hosts, dbLeft: () => SR_DB - meter.used }, wait = await srRound(work);
    const left = srLeft(run), more = left + (run.homes?.length || 0);
    if (more && Date.now() - (run.told || 0) >= SR_TELL_MS) {
      run.told = Date.now();
      await jfTell(db, agent, run.id, { state: 'taken', done: run.total - left, total: run.total, message: srWords(run) }); // 409: somebody cancelled it
    }
    if (more) {
      const lost = work.step.fault && !work.step.did; // nothing went into the database
      if (lost && (run.faults || 0) + 1 >= SR_FAULTS) throw work.step.fault;
      run.faults = lost ? (run.faults || 0) + 1 : 0;
      await store.put('run', run);
      return lost ? 60000 : wait;
    }
    const { found, message, jobs, failed } = await srFinish(db, run);
    await jfTell(db, agent, run.id, { state: failed ? 'failed' : 'done', found, message, done: run.total, total: run.total }, jobs);
    await srClear(store, run);
    return 1000; // the next request, if there is one
  } catch (error) {
    if (run && [404, 409].includes(error?.status)) { // cancelled, or cleared away: what was saved stays
      await srClear(store, run);
      return 1000;
    }
    console.error('Scrape Studio stopped in a step:', String(error?.message || error).slice(0, 200));
    if (!run) return 60000;
    run.faults = (run.faults || 0) + 1;
    run.over = run.faults >= SR_FAULTS;
    await store.put('run', run);
    return run.over ? srStopped(store, db, agent, run) : 60000;
  }
}
// It ends with a fault. The team is told first, as often as it takes, and only then it is forgotten: nobody else would ever end this request.
async function srStopped(store, db, agent, run) {
  const told = await jfTell(db, agent, run.id, { state: 'failed', message: 'It stopped because of a fault. What it had read is kept. Ask again, and tell an owner when it stops again.' }).then(() => true, (error) => [404, 409].includes(error?.status));
  if (!told) return 300000;
  await srClear(store, run);
  return 1000;
}
async function srClear(store, run) {
  const old = [...await store.list({ prefix: 'robots:', limit: 1000 })].filter(([, kept]) => !(kept?.at > Date.now() - SN_ROBOTS_MS)).map(([key]) => key);
  const over = ['run', ...Object.keys(run.fills || {}).map((board) => 'fill:' + board), ...old];
  for (let at = 0; at < over.length; at += 128) await store.delete(over.slice(at, at + 128)); // the most that are deleted at once
}

// ---------- The next request and what it needs ----------
// One employer or HR emails first: they take seconds, reading every employer takes minutes.
async function srTake(db) {
  const quick = { employer: 0, contacts: 0, people: 1, search: 2, project: 3 }, [ask] = (await jfAsksFor(db)).sort((a, b) => quick[a.kind] - quick[b.kind] || a.id - b.id);
  if (!ask) return null;
  await srSeed(db);
  return srPlan(db, ask);
}
// The employers it starts with (studio-list.mjs). Each version of the list goes in once: what the team added or switched off stays as it is.
async function srSeed(db) {
  const key = JF_STATE + ':list', kept = await stmt(db, 'SELECT value FROM automation_state WHERE key = ?', key).first();
  if (kept?.value === SO_VERSION) return;
  await batch(db, [stmt(db, `INSERT INTO scrape_sources (board, name, agency, chosen, added_by, added_at) SELECT value ->> 'board', value ->> 'name', value ->> 'agency', value ->> 'chosen', 'Scrape Studio', ?2 FROM json_each(?1) WHERE true
    ON CONFLICT(board) DO NOTHING`, JSON.stringify(soSources()), now()),
  stmt(db, "UPDATE scrape_sources SET state = 'off', problem = 'Another list of this employer is read.' WHERE board IN (SELECT value FROM json_each(?1)) AND added_by = 'Scrape Studio' AND state = 'on'", JSON.stringify(SO_GONE)),
  stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', key, SO_VERSION, now())]);
}
// Each thing a job says is worked out when it comes in (jfCheckJob). When the rules change (JP_VERSION), the jobs that are here already are worked out again from
// what is stored of them, and those that are not kept any more go. That is no news about the others: updated_at stays, so nobody's suggestions are compared again.
// true: there are more.
const SR_WORKED = [['title', 'title'], ['title_words', 'titleWords'], ['more_words', 'moreWords'], ['place', 'place'], ['department', 'department'], ['mode', 'mode'], ['type', 'type'], ['country', 'country'], ['way', 'way'], ['terms', 'terms'], ['level', 'level'], ['first_on', 'first'],
  ['speaks', 'speaks'], ...JF_PAY, ['status', 'status'], ['closed_at', 'closedAt'], ['closed_reason', 'closedReason']];
async function srRework(db) {
  const [rules, set] = await batch(db, [stmt(db, 'SELECT value FROM automation_state WHERE key = ?', SR_RULES), stmt(db, 'SELECT value FROM automation_state WHERE key = ?', SR_KEPT)]);
  const kept = jfState(rules.results[0]?.value), same = kept.version === JP_VERSION, { oldest } = srSet(set.results[0]?.value), at = now();
  if (same && kept.done) return false;
  const rows = await all(stmt(db, `SELECT id, company, ${SR_WORKED.map(([column, key]) => `${column} AS ${key}`).join(', ')}, posted_on AS posted, reposted_on AS reposted, valid_until AS until, needs_language AS needs, written_in AS written, ${srUsed('job_finds')} AS used
    FROM job_finds WHERE id > ?1 ORDER BY id LIMIT ?2`, same ? kept.after : 0, SR_REWORK));
  const news = rows.map((row) => {
    const title = jfText(kpTitle(row.title), 160) || row.title, way = jpWay(row) || row.way, cut = row.place?.length >= 155 || row.place?.endsWith('…'), lands = jpLands(row.place, way || ''); // what the advert said stays: its text is not here
    // A long place was cut when it was saved, so its country is not worked out from it again. Before there was a country (null), jobs were kept because they
    // are in Ireland or from home in Europe: what a cut or unclear place ("2 Locations") does not say any more, that says.
    const country = row.country !== null ? (cut ? row.country : lands) : (cut || !lands) && !/\b(?:IE|EU|WW)\b/.test(lands) ? [...lands.split(' ').filter(Boolean), 'IE'].sort().join(' ') : lands;
    // Before there were groups, one of the languages was enough. An advert that was read (it says what it is written in) and named none needs none.
    const speaks = row.speaks ?? (row.needs ? row.needs.replaceAll(' ', '/') : row.written ? '' : ssLanguages(title, '').speaks || null);
    const place = jfText(kpPlace(row.place), KP_PLACE), department = jfText(kpTeam(row.department), 120), sum = row.payMoney ? null : kpPay(row.pay, '', country);
    const why = row.status === 'open' && !row.used && kpLeave({ title, type: row.type, until: row.until, posted: row.reposted || row.posted }, todayInDublin(), oldest);
    return { ...row, title, place, department, way, country, speaks, titleWords: jfWords(title), moreWords: jfWords(row.company, department, place), mode: null, type: null, terms: row.type ? jpTerms(row.type, title) : row.terms ?? jpTerms('', title), level: row.level || fitLevelOf(title) || null, first: row.first || row.posted,
      ...(row.payMoney ? {} : { pay: !sum && /\d/.test(row.pay || '') ? row.pay : null, payLow: sum?.low ?? null, payHigh: sum?.high ?? null, payMoney: sum?.money ?? null, payPer: sum?.per ?? null }), ...(why ? { status: 'dropped', closedAt: at, closedReason: KP_WHY[why] } : {}) };
  }).filter((one, i) => SR_WORKED.some(([, key]) => one[key] !== rows[i][key])).map((one) => Object.fromEntries([['id', one.id], ...SR_WORKED.map(([, key]) => [key, one[key]])]));
  await batch(db, [
    stmt(db, `UPDATE job_finds SET ${SR_WORKED.map(([column, key]) => `${column} = json_extract(v.value, '$.${key}')`).join(', ')} FROM json_each(?1) v WHERE job_finds.id = json_extract(v.value, '$.id')`, JSON.stringify(news)),
    stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      SR_RULES, rows.length < SR_REWORK ? srRulesDone : JSON.stringify({ version: JP_VERSION, after: rows.at(-1).id }), at),
    // With the first of them: a job from before it was written down when its employer last showed it was on the list when that employer was last read. Without
    // it the next clearing would take away what came long ago and has not changed since. The board is what stands in front of the second colon.
    ...(same ? [] : [stmt(db, `UPDATE job_finds SET listed_at = (SELECT s.read_at FROM scrape_sources s WHERE s.board = substr(studio_id, 1, instr(studio_id, ':') + instr(substr(studio_id, instr(studio_id, ':') + 1), ':') - 1))
      WHERE status = 'open' AND listed_at IS NULL AND studio_id IS NOT NULL`)]),
  ]);
  return rows.length === SR_REWORK;
}
const srBoards = (db, before = null) => all(stmt(db, `SELECT board FROM scrape_sources WHERE state = 'on' AND (?1 IS NULL OR COALESCE(tried_at, '') < ?1) ORDER BY chosen DESC, jobs DESC, board`, before));

// What the team set, in the request at work. It is read again with every employer, because they may change it in the meantime. want: the places by their names, as
// the lists of employers are asked for them. abroad: places of a search where nothing is kept.
function srFollow(run, row) {
  const { keep, off, offAt, days, oldest } = srSet(row?.value);
  return Object.assign(run, { keep, off, offAt, days, oldest, want: [...keep.map(jpNameOf), ...(run.abroad || [])] });
}
// run: what one request still has to do. boards to read, sites to find a board for, people: sites to look for HR emails on, fills: { board: adverts to read }.
async function srPlan(db, ask) {
  const [set, open] = await batch(db, [srKeptRow(db), stmt(db, "SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open'")]);
  const run = { id: ask.id, kind: ask.kind, at: now(), had: open.results[0].n, abroad: [], boards: [], sites: [], people: [], fills: {}, tries: {}, sum: { read: 0, jobs: 0, created: 0, closed: 0, dropped: 0, failed: 0, people: 0, news: 0, later: 0, full: 0, left: {} }, notes: [] }, { keep } = srFollow(run, set.results[0]);
  if (ask.kind === 'project') run.boards = (await srBoards(db)).map((row) => row.board);
  if (ask.kind === 'employer') run.sites = [ask.value];
  if (ask.kind === 'contacts') run.people = [ask.value];
  if (ask.kind === 'people') {
    const { roles = [], companies = [], places = [], most } = ask.ask;
    Object.assign(run, { roles, most, tag: true, people: companies });
    // Only a place: the employers with open jobs there, those with the most first.
    if (!companies.length) {
      const rows = await all(stmt(db, "SELECT company_site AS site, place, COUNT(*) AS n FROM job_finds WHERE status = 'open' AND agency = 0 AND company_site IS NOT NULL GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 3000"));
      run.people = [...new Set(rows.filter((row) => ssFits(row.place, places) === true).map((row) => row.site))].slice(0, 60);
    }
  }
  if (ask.kind === 'search') {
    const said = ask.ask || { titles: splitTyped(ask.value), places: splitTyped(ask.place) }, places = said.places || [];
    run.ask = said;
    run.sites = said.employers || [];
    const abroad = places.filter((place) => { const lands = jpOne(place); return lands.length ? !lands.every((code) => keep.includes(code)) : spKey(place) !== 'remote in europe'; });
    run.abroad = abroad;
    srFollow(run, set.results[0]);
    // Jobs in the countries that are kept are here from the last reading. Those abroad are kept only when they fit a search, so for them every board is read.
    run.boards = (await srBoards(db, abroad.length ? null : new Date(Date.now() - (said.fresh ?? SR_FRESH_HOURS) * 3600000).toISOString())).map((row) => row.board);
  }
  run.total = srLeft(run);
  return run;
}
const splitTyped = (text) => String(text || '').split(',').map((one) => one.trim()).filter(Boolean);
// The home pages (run.homes) are not counted: what the team waits for are the employers.
const srLeft = (run) => run.boards.length + run.sites.length + run.people.length + Object.keys(run.fills).length;
// What it says while it is at work.
const srWords = (run) => (['contacts', 'people'].includes(run.kind) ? `${run.sum.people} found so far.` : `${run.sum.jobs.toLocaleString('en-IE')} open jobs so far, ${run.sum.created.toLocaleString('en-IE')} new.${srLeft(run) ? '' : ' Now the websites of employers.'}`);

// ---------- One round: several sites side by side, each one after the other ----------
// The boards of one system stand on one server, so they share a lane. Every Workday customer has a server of its own.
const srLane = (board) => { const [system] = sbCut(board); return system === 'workday' ? board.split('/')[0] : system === 'greenhouse_eu' ? 'greenhouse' : system; };
// The pieces of work that are left. key: how a piece is named in storage. calls, db: what it may need of this step.
const srPieces = (run) => [...Object.keys(run.fills).map((board) => ({ key: 'fill ' + board, lane: srLane(board), fill: board, calls: SR_FILLS + 1, db: 4 })),
  ...run.boards.map((board) => ({ key: 'board ' + board, lane: srLane(board), board, calls: srNeeds(board), db: 6 })),
  ...run.sites.map((site) => ({ key: 'site ' + site, lane: 'site ' + site, site, calls: 14, db: 6 })),
  ...run.people.map((site) => ({ key: 'people ' + site, lane: 'people ' + site, people: site, calls: SE_PAGES + 4, db: 6 })),
  ...(run.homes || []).map((board) => ({ key: 'home ' + board, lane: srLane(board), home: board, calls: 6, db: 2 }))];
async function srRound(work) {
  const { store, net, run, dbLeft } = work, until = Date.now() + SR_ROUND_MS, busy = new Set(), held = { calls: 0, db: 0 }, trying = new Set();
  // did: something was read and is stored. full: no request is left. alone: one piece is the whole step. fault: what stopped us, not a site
  const step = work.step = { did: false, full: false, alone: false, fault: null };
  // The last step died while it did these: now one alone in each step. The one that does it twice more is left out.
  const died = await store.get('trying');
  if (died?.length) {
    const alone = died.length === 1 ? died[0] : null, again = alone && ((run.died ||= {})[alone] = (run.died[alone] || 0) + 1) > 1;
    if (again) await srGiveUp(work, alone, 'big');
    const left = new Set(srPieces(run).map((piece) => piece.key));
    run.careful = [...new Set([...(run.careful || []), ...died])].filter((key) => left.has(key));
    await store.put('run', run);
    await store.delete('trying');
  }
  const paused = (lane) => (run.paused?.[lane] || 0) > Date.now();
  const next = () => {
    if (Date.now() > until || step.full || step.fault) return null;
    const pieces = srPieces(run), lanes = new Map();
    if (run.careful?.length) {
      if (busy.size || step.alone) return null;
      step.alone = true;
      return pieces.find((piece) => piece.key === run.careful[0]) || null;
    }
    for (const piece of pieces) if (!busy.has(piece.lane) && !paused(piece.lane)) { const list = lanes.get(piece.lane); if (list) list.n += 1; else lanes.set(piece.lane, { piece, n: 1 }); }
    // The longest lane first: it is the one that everybody waits for.
    for (const { piece } of [...lanes.values()].sort((a, b) => b.n - a.n)) if (net.left() - held.calls >= piece.calls && dbLeft() - held.db >= piece.db) return piece;
    return null;
  };
  const worker = async () => {
    for (let piece; (piece = next());) {
      busy.add(piece.lane);
      held.calls += piece.calls;
      held.db += piece.db;
      const reader = net.task(), mine = { ...work, reader };
      try {
        if (run.careful) run.careful = run.careful.filter((key) => key !== piece.key);
        await store.put('trying', [...trying.add(piece.key)]);
        await (piece.board ? srBoard(mine, piece.board) : piece.fill ? srFill(mine, piece.fill) : piece.site ? srSite(mine, piece.site) : piece.home ? srHome(mine, piece.home) : srPeople(mine, piece.people));
      } catch (error) { // the database, or a fault of ours: the piece is done again, and after three times left out
        console.error('Scrape Studio could not store', piece.key + ':', String(error?.message || error).slice(0, 160));
        const tries = run.tries['own ' + piece.key] = (run.tries['own ' + piece.key] || 0) + 1;
        if (tries < SR_TRIES || !await srGiveUp(work, piece.key, 'odd').then(() => true, () => false)) srPutBack(run, piece);
        step.fault ??= error;
      } finally {
        trying.delete(piece.key);
        reader.end();
        busy.delete(piece.lane);
        held.calls -= piece.calls;
        held.db -= piece.db;
      }
    }
  };
  await Promise.all(Array.from({ length: SR_LANES }, worker));
  await store.delete('trying');
  const waits = Object.values(run.paused || {}).filter((time) => time > Date.now());
  return waits.length && !step.did ? Math.min(...waits) - Date.now() + 50 : 1000;
}
function srPutBack(run, { board, site, people, home }) {
  if (board && !run.boards.includes(board)) run.boards.push(board);
  if (site && !run.sites.includes(site)) run.sites.push(site);
  if (people && !run.people.includes(people)) run.people.push(people);
  if (home && !run.homes.includes(home)) run.homes.push(home);
}
// A piece that is left out, and what the team reads about it.
async function srGiveUp(work, key, kind) {
  const { run, store } = work, at = key.indexOf(' '), what = key.slice(0, at), name = key.slice(at + 1);
  if (what === 'board') {
    if (run.boards.includes(name)) srDrop(run, name);
    await srTrouble(work, name, snStop(kind, 'left out'));
  } else if (what === 'fill') {
    if (!run.fills[name]) return;
    delete run.fills[name];
    await store.delete('fill:' + name); // its new jobs come with the next reading
  } else if (what === 'home') {
    run.homes = run.homes.filter((one) => one !== name);
    await srKeepSite(work.db, { board: name }, '');
  } else {
    if (what === 'site') run.sites = run.sites.filter((one) => one !== name); else run.people = run.people.filter((one) => one !== name);
    run.sum.failed += 1;
    run.notes.push(`${hcDomain(name) || 'The address'} could not be read: ${kind === 'big' ? 'its pages are too long' : 'what it says could not be stored'}.`);
  }
  work.step.did = true;
}
const srNeeds = (board) => (SB_SYSTEMS[sbCut(board)[0]]?.calls || 1) + 2; // its robots.txt, and one more
const srDrop = (run, board) => { run.boards = run.boards.filter((one) => one !== board); };

// ---------- One board ----------
// Kept: every job in the countries the team chose, one from home for all of Europe or the world, and abroad what a search asks for. "ask": the list does not
// say where it is ("2 Locations"), so the advert has to.
function srWanted(run, job) {
  if (!job.id || !job.title || !job.url) return false;
  const lands = jpLands(job.place, jpWay(job)).split(' ').filter(Boolean), abroad = run.abroad?.length;
  if (job.here || lands.some((code) => code === 'EU' || code === 'WW' || (run.keep || SR_KEEP).includes(code))) return true;
  const fits = abroad ? ssFits(job.place, run.abroad) : lands.length ? false : null;
  if (fits === false || (fits === null && !job.asked) || (abroad && !srTitleFits(run.ask, job.title))) return false;
  return fits || 'ask';
}
// Still wanted with what its advert says? An advert that says less about the place than the list did takes nothing away.
const srStays = (run, before, after) => srWanted(run, { ...after, asked: false }) === true || (ssFits(after.place, run.want) === null && srWanted(run, { ...before, asked: false }) === true);
// Adverts with an address that opens, each address once. A few employers still print theirs with http, and their sites answer on https.
const srSecure = (link) => (typeof link === 'string' ? link.replace(/^http:\/\//i, 'https://') : link);
function srOpenable(jobs) {
  const seen = new Set();
  return jobs.filter((job) => {
    const link = agentUrlKey(jfLink(srSecure(job.url)));
    return link && !seen.has(link) && seen.add(link);
  });
}
// A title that was asked for, compared as for a customer (job-fits.mjs). One that is too general for that ("Analyst") fits by its own words.
const srRoles = new WeakMap();
function srTitleFits(ask, title, level = fitLevelOf(title)) {
  if (!srRoles.has(ask)) srRoles.set(ask, ask.titles.map((name) => ({ roles: fitPerson({ roles: name.replace(/,/g, ' ') }, todayInDublin()).roles, words: jfWords(name).trim().split(' ') })));
  const said = jfWords(title);
  return srRoles.get(ask).some(({ roles, words }) => (roles.length ? fitTitle(title, roles, level).points > 0 : words.every((word) => said.includes(' ' + word + ' '))));
}
// Posted again: a day at least three later than the one we know, and no "30+ days ago", which moves with every reading.
const srDays = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const srLater = (day, before) => Boolean(day && before) && day >= srDays(before, JF_AGAIN_DAYS) && day > srDays(todayInDublin(), -JF_AGAIN_YOUNG);
// Which of our jobs of a board (rows) is which of its list. One job is one row, whatever its employer changes: many systems write the title into the address, so a
// job with a new title has a new address, and an advert that is put up again can have a new number at the address it had.
//   known: the number on the list -> our open row. stays: the row keeps its address, because a role of a customer has it and finds the job by it. One that was
//     declined counts too, or the same job would be suggested to them again
//   moves: rows that get the address or the number of the list first (JF_MOVE)
//   twins: more open rows of a job that is in known. They came before this was looked at, or stand at an address the job had before
//   away: our open rows that are not on the list
function srMatch(board, rows, jobs) {
  const link = (job) => agentUrlKey(jfLink(srSecure(job.url))), ours = new Map(), taken = new Set(rows.map((row) => row.link)), known = new Map(), moves = [], twins = [], away = [];
  let links = null; // address -> number, the first one as in srOpenable. Only when it is needed: a list can have thousands
  const owner = (address) => { if (!links) { links = new Map(); for (const job of jobs) { const one = link(job); if (!links.has(one)) links.set(one, String(job.id)); } } return links.get(address); };
  for (const row of rows) if (row.status === 'open') { if (ours.has(row.number)) ours.get(row.number).push(row); else ours.set(row.number, [row]); }
  for (const job of jobs) {
    const number = String(job.id);
    if (!ours.has(number) || known.has(number)) continue;
    const at = link(job), mine = ours.get(number).filter((row) => !at || row.link === at || [undefined, number].includes(owner(row.link))); // not one whose address another job has now
    const row = mine.find((one) => one.used) || mine.find((one) => one.role) || mine.find((one) => one.link === at) || mine[0];
    if (!row) continue;
    ours.set(number, ours.get(number).filter((one) => !mine.includes(one)));
    if (!at || row.link === at) known.set(number, row);
    else if (row.role) known.set(number, { ...row, stays: row.url });
    else if (taken.has(at)) twins.push(row); // the row at the new address is opened again instead
    else {
      moves.push({ old: row.link, link: at, url: jfLink(srSecure(job.url)), id: row.id });
      known.set(number, { ...row, url: srSecure(job.url), moved: true });
    }
    twins.push(...mine.filter((one) => one !== row));
  }
  for (const row of [...ours.values()].flat()) {
    const number = owner(row.link), id = board + ':' + number;
    if (number === undefined) away.push(row);
    else if (known.has(number)) twins.push(row);
    else {
      moves.push({ old: row.link, link: row.link, url: row.url, id });
      known.set(number, { ...row, id });
    }
  }
  return { known, moves, twins, away };
}
// The same job by a new advert: the title and the place of one that is not on the list any more, while no other of that name is. rows: all we have of this
// board. Gives a job of its list those that went before it, and srRecord compares the place: some lists do not say it in full.
function srBefore(rows, jobs, whole) {
  const here = new Set(jobs.map((job) => String(job.id))), had = new Set(rows.map((row) => row.number)), names = new Map(), over = new Map(), title = (job) => jfWords(kpTitle(job.title)), same = (job) => title(job) + '/' + jfWords(kpPlace(job.place));
  for (const job of jobs) names.set(same(job), (names.get(same(job)) || 0) + 1);
  for (const row of rows) if (row.status !== 'open' || (whole && !here.has(row.number))) { const key = title(row); if (!over.has(key)) over.set(key, []); over.get(key).push({ place: row.place, first: row.first }); }
  return (job) => (!had.has(String(job.id)) && names.get(same(job)) === 1 && over.get(title(job))?.slice(0, 20)) || undefined;
}
// A job as the list of found jobs takes it (jfCheckJob). text undefined: its text was not read now, so what is known of it stays.
function srRecord(source, job, at) {
  const text = typeof job.text === 'function' ? job.text() : job.text, [system] = sbCut(source.board), company = ssOne(job.company) || source.name, posted = job.posted || '';
  const place = jfWords(kpPlace(job.place)), twin = job.before?.find((one) => jfWords(kpPlace(one.place)) === place && !(posted && one.first && posted <= one.first));
  const said = text ? ssLanguages(job.title, text) : null, again = twin ? { day: posted || todayInDublin(), first: twin.first } : job.again;
  return { id: source.board + ':' + job.id, title: ssOne(job.title), company, url: job.stays || srSecure(job.url), domain: source.site || undefined, place: ssOne(job.place), mode: job.mode, type: job.type, department: job.department, apply_url: srSecure(job.applyUrl || (job.stays && job.url)),
    ...(text ? { text } : {}), ...(text || job.pay ? { pay: ssOne(job.pay) } : {}), // jfCheckJob reads the pay in the words of the advert too, and lets them go
    found_on: SB_SYSTEMS[system].label, system: SB_SYSTEMS[system].label.toLowerCase(), agency: Boolean(source.agency) || SR_AGENCY.test(company), posted: job.posted, until: job.until, checked_at: at,
    ...(job.here ? { here: true } : {}), ...(again ? { reposted: again.day, first_posted: again.first || undefined } : {}),
    ...(text ? { level: ssLevel(job.title, text), speaks: said.speaks, speaks_plus: said.plus, written_in: said.written, visa: ssVisa(text), way: jpWay({ ...job, text }) } : {}) };
}
const srSource = (db, board) => stmt(db, 'SELECT board, name, site, agency, blank, tried_at AS tried FROM scrape_sources WHERE board = ?', board);
// Its list was odd before (blank), and that was long enough ago (tried) to believe it now.
const srSureAt = (at) => new Date(Date.parse(at) - SR_SURE_HOURS * 3600000).toISOString(), srSure = (source, at) => Boolean(source.blank && source.tried && source.tried <= srSureAt(at));
// +status: found by the board. Without the plus SQLite goes through every open job of all employers instead, for each board again, and a reading of
// everybody would use up what the plan allows a day.
const srKnown = (db, board) => stmt(db, `SELECT studio_id AS id, substr(studio_id, ?3) AS number, link, url, title, place, status, country, speaks_plus IS NULL AS unread, received_at AS came, posted_on AS posted, COALESCE(first_on, posted_on) AS first,
  ${srUsed('job_finds')} AS used, EXISTS (SELECT 1 FROM matches m WHERE m.url = job_finds.url) AS role FROM job_finds WHERE studio_id > ?1 AND studio_id < ?2 ORDER BY closed_at DESC`, board + ':', board + ';', board.length + 2);
// How many jobs came new today, counted here so that no reading writes more than the plan allows.
const srUtcDay = () => now().slice(0, 10);
const srCame = async (store) => { const kept = await store.get('came'); return kept?.day === srUtcDay() ? kept.n : 0; };
async function srSave({ db, run, agent, store }, source, records, { gone = [], moves = [], extra = [] } = {}) {
  const sum = { created: 0, closed: 0, dropped: 0 };
  for (let at = 0; at === 0 || at < records.length; at += SR_SAVE) {
    const last = at + SR_SAVE >= records.length;
    const { counts, rejected } = await jfSave(db, { agent, jobs: records.slice(at, at + SR_SAVE), moves: at ? [] : moves, gone: last ? gone : [], extra: last ? extra : [], oldest: run.oldest });
    for (const { id, reason } of rejected) console.warn('Scrape Studio did not store', id + ':', reason); // srBoard has looked at all of that before
    sum.created += counts.created;
    sum.closed += counts.closed;
    sum.dropped += counts.dropped;
  }
  for (const key of Object.keys(sum)) run.sum[key] = (run.sum[key] || 0) + sum[key];
  if (sum.created) await store.put('came', { day: srUtcDay(), n: await srCame(store) + sum.created });
  return sum;
}
// What an advert said that was opened and left out, by the number of the job. It is not opened again until its list says that it was posted again, or the
// team wants other countries or older adverts: what it said decides then. Only for the systems whose list does not say it all.
const srAway = (board) => 'left:' + board;
// Why a job of a list is not kept: a word of KP_WHY, or ''. old: what we have of it. The day we know counts, unless it was posted again.
const srLeave = (run, job, old) => kpLeave({ title: kpTitle(job.title), type: job.type, until: job.until, posted: old?.posted && !srLater(job.posted, old.posted) ? old.posted : job.posted }, todayInDublin(), run.oldest || '');
const srCount = (run, why, n = 1) => { const left = run.sum.left ||= {}; left[why] = (left[why] || 0) + n; };
async function srBoard(work, board) {
  const { db, reader, run, store } = work, [system, name] = sbCut(board), tool = SB_SYSTEMS[system], at = now();
  const [about, had, set] = await batch(db, [srSource(db, board), srKnown(db, board), srKeptRow(db)]), source = about.results[0];
  srDrop(run, board);
  if (!source || !tool) return;
  const { want } = srFollow(run, set.results[0]); // the list is asked for these, and what is not on it is judged by the same ones
  const said = tool.fill && await store.get(srAway(board)) || {}, out = new Map(), still = new Set(); // out: the numbers that are left out, and why. still: on a customer's list, so it stays as it is
  const words = (job) => (typeof job.text === 'function' ? job.text() : job.text), id = (job) => String(job.id);
  let read, match, wanted, here, records, own = '', fill = [], unsure = 0, shut = 0;
  try {
    read = await tool.read(name, reader, want);
    match = srMatch(board, had.results, read.jobs);
    const { known } = match;
    const jobs = read.jobs.map((job) => { const before = said[job.id]; return before && !srLater(job.posted, before.posted) ? { ...job, ...before } : job; });
    wanted = jobs.filter((job) => { const fits = srWanted(run, job); return fits === true || (fits && (known.has(id(job)) || ++unsure <= SR_UNSURE)); });
    const leave = (job, why) => (known.get(id(job))?.used ? still.add(id(job)) : out.set(id(job), why));
    // The same advert as another one, found when both were opened: as long as both are on the list with the title and the place they had then.
    const listed = new Map(read.jobs.map((job) => [id(job), job])), names = (...ids) => ids.map((one) => kpName(listed.get(one))).join(' | ');
    const same = (one) => { const { twice: other, names: then } = said[one] || {}; if (other && !(listed.has(other) && names(one, other) === then)) delete said[one]; return Boolean(said[one]?.twice); };
    for (const job of wanted) { const why = same(id(job)) ? 'twice' : srLeave(run, job, known.get(id(job))); if (why) leave(job, why); }
    here = wanted.filter((job) => !out.has(id(job)));
    shut = here.length;
    here = srOpenable(here);
    shut -= here.length;
    const twice = (list) => { for (const [one, stays] of kpDoubles(list, words)) { leave({ id: one }, 'twice'); if (tool.fill) said[one] = { twice: stays, names: names(one, stays) }; } here = here.filter((job) => !out.has(id(job))); };
    twice(here);
    // New ones only as long as there is room for them today and in all, the newest first.
    const today = SR_NEW_DAY - await srCame(store), all = SR_MOST - (run.had || 0) - run.sum.created + run.sum.closed + (run.sum.dropped || 0), room = Math.max(0, Math.min(today, all)), fresh = here.filter((job) => !known.has(id(job)));
    if (fresh.length > room) {
      const later = new Set(fresh.sort((a, b) => (b.posted || '').localeCompare(a.posted || '')).slice(room)), kind = all < today ? 'full' : 'later';
      here = here.filter((job) => !later.has(job));
      run.sum[kind] = (run.sum[kind] || 0) + later.size;
    }
    const before = srBefore(had.results, read.jobs, read.complete !== false && !read.narrowed);
    here = here.map((job) => { const old = before(job), stays = known.get(id(job))?.stays; return old || stays ? { ...job, before: old, stays } : job; });
    // The list of these systems has no text. A job that is new, has another title or address now, was posted again or whose advert was never read is read by
    // itself; the others stay as they are.
    let save = here.filter((job) => !still.has(id(job)));
    if (tool.fill) {
      fill = save.filter((job) => { const old = known.get(id(job)); return !old || old.title !== jfText(kpTitle(job.title), 160) || old.moved || old.unread || srLater(job.posted, old.posted); }).map((job) => (known.has(id(job)) ? { ...job, had: true, used: Boolean(known.get(id(job)).used) } : job));
      save = [];
      // All texts at once: for many new adverts, and where one has the title and the place of another, because only the texts say whether it is the same.
      const names = new Set(), again = new Set();
      if (tool.all) for (const job of here) (names.has(kpName(job)) ? again : names).add(kpName(job));
      if (tool.all && (fill.length > SR_ALL_AT || fill.some((job) => again.has(kpName(job))))) {
        const texts = await tool.all(name, reader).catch((error) => { if (error.kind === 'big') return null; throw error; });
        if (texts) {
          const full = new Map(texts.map((job) => [id(job), job])), more = (job) => ({ ...job, ...full.get(id(job)) });
          twice(here.map(more));
          save = fill.filter((job) => !out.has(id(job))).map(more);
          fill = [];
        } else { // too long for one answer: one by one, the newest first
          const next = new Set(fill.sort((a, b) => (b.posted || '').localeCompare(a.posted || '')).splice(SR_ALONE).map(id).filter((one) => !known.has(one)));
          here = here.filter((job) => !next.has(id(job)));
          run.sum.next = (run.sum.next || 0) + next.size;
        }
      }
    }
    own = source.site ? '' : shOwn(source, save.some((job) => job.html) ? save : read.jobs);
    records = save.map((job) => srRecord(own ? { ...source, site: own } : source, job, at));
  } catch (error) { return srTrouble(work, board, error); }
  if (own) await srKeepSite(db, source, own);
  const ids = new Set(read.jobs.map(id)), { known, moves, twins, away } = match;
  // A list that is empty, or that lost more than half of our jobs at once, can be a fault of the site. A look some hours later decides: when it says the same,
  // it is true. Until then the time of the first look stays.
  const asked = (job) => !read.narrowed || ssFits(job.place, want) === true, lost = away.filter(asked), ours = lost.length + [...known.values()].filter(asked).length;
  const empty = !read.jobs.length && away.length > 0, odd = !srSure(source, at) && read.complete !== false && (empty || (ours >= SR_SHORT && lost.length > ours / 2));
  const gone = read.complete === false || odd ? [] : lost.map((job) => ({ id: job.id, url: job.url, reason: 'It is not on the employer’s own list any more.' }));
  // What we have and do not keep any more goes at once, and so do second rows of one job and jobs only in a country that the team took off again.
  const kept = new Set(wanted.map(id)), drop = (job, why) => gone.push({ id: job.id, url: job.url, how: 'dropped', reason: KP_WHY[why] });
  for (const job of twins) if (!job.used) drop(job, 'twice');
  for (const [one, job] of [...known, ...away.map((job) => [job.number, job])]) {
    const why = out.get(one);
    if (why) { drop(job, why); if (tool.fill) said[one] ||= { place: job.place || '', posted: job.posted || '', asked: false, here: false }; }
    else if (run.off?.length && !kept.has(one) && !job.used && job.country && job.came < run.offAt && job.country.split(' ').every((code) => run.off.includes(code)) && !gone.some((other) => other.id === job.id)) drop(job, 'land');
  }
  for (const why of out.values()) srCount(run, why);
  const problem = !odd ? read.note || (shut ? srMany(shut, 'job', 'jobs') + ' left out: no address of their own.' : null)
    : empty ? 'Its list was empty. It is looked at once more before its jobs are closed.' : `Its list was far shorter than before. It is looked at once more before ${srMany(lost.length, 'job is', 'jobs are')} closed.`;
  if (fill.length) await store.put('fill:' + board, fill.map(({ text, html, ...job }) => job));
  if (tool.fill) await srRemember(store, board, said, ids);
  await srSave(work, source, records, { gone, moves, extra: [
    stmt(db, 'UPDATE scrape_sources SET read_at = ?2, tried_at = ?6, jobs = ?3, problem = ?4, misses = ?5, blank = ?5 WHERE board = ?1', board, at, here.length + (odd ? lost.length : 0), problem, odd ? 1 : 0, (odd && source.blank && source.tried) || at),
    // Only what is on the list that was just read and is wanted: a job abroad from an earlier search is not marked, so it goes when its days are over.
    stmt(db, "UPDATE job_finds SET listed_at = ?2 WHERE studio_id IN (SELECT value FROM json_each(?1)) AND +status = 'open' AND max(COALESCE(listed_at, ''), COALESCE(checked_at, '')) < ?3",
      JSON.stringify([...[...known].filter(([one, job]) => !out.has(one) && (kept.has(one) || job.used)).map(([, job]) => job), ...twins.filter((job) => job.used)].map((job) => job.id)), at, new Date(Date.parse(at) - SR_SEEN_HOURS * 3600000).toISOString()),
    ...(here.length ? [jfSeenStatement(db, here.slice(0, JF_SEEN).map((job) => job.stays || srSecure(job.url)), at)] : [])] });
  work.step.did = true;
  run.sum.read += 1;
  run.sum.jobs += here.length;
  if (run.kind === 'employer') Object.assign(run, { board, name: source.name, all: read.jobs.length });
  if (fill.length) run.fills[board] = fill.length;
  // Nobody looked for its website yet, and its adverts do not name it. A search is not kept waiting for that.
  if (source.site === null && SH_ASKED.has(system) && ['project', 'employer'].includes(run.kind) && (run.homed || 0) < SR_HOMES) { run.homed = (run.homed || 0) + 1; (run.homes ||= []).push(board); }
}
// The website of an employer. site '': looked for, and none found, so nobody looks again until the team enters it (srSite). The jobs we have get it at once and
// before they are saved: it is no news about them, and nobody's suggestions are compared again.
async function srKeepSite(db, source, site) {
  source.site = site;
  await batch(db, [stmt(db, "UPDATE scrape_sources SET site = ?2 WHERE board = ?1 AND COALESCE(site, '') = ''", source.board, site),
    ...(site ? [stmt(db, "UPDATE job_finds SET company_site = ?3 WHERE studio_id > ?1 AND studio_id < ?2 AND +status = 'open' AND company_site IS NULL", source.board + ':', source.board + ';', site)] : [])]);
}
async function srHome(work, board) {
  const { db, run, reader } = work, source = await srSource(db, board).first();
  run.homes = run.homes.filter((one) => one !== board);
  if (source?.site !== null) return;
  let site = '';
  try { site = await shHome(source, reader); } catch (error) {
    if (error.kind === 'busy') (run.paused ||= {})[srLane(board)] = error.until || Date.now() + 5000;
    if (!['robots', 'refused', 'gone'].includes(error.kind)) return; // it did not answer now, so the next reading looks again
  }
  await srKeepSite(db, source, site);
  work.step.did = true;
}
// ids: the numbers that are on the list. What is not there any more is forgotten.
async function srRemember(store, board, said, ids = null) {
  const left = ids ? Object.fromEntries(Object.entries(said).filter(([id]) => ids.has(id))) : said;
  if (Object.keys(left).length) await store.put(srAway(board), left); else await store.delete(srAway(board));
}
// The adverts of a board one by one. One that is gone is left out; one that cannot be read is kept with what the list says. A site that gives its list but
// asks again and again to slow down with its adverts is not waited for.
async function srFill(work, board) {
  const { db, reader, run, store } = work, [system, name] = sbCut(board), tool = SB_SYSTEMS[system], at = now(), jobs = await store.get('fill:' + board) || [], records = [], gone = [], said = await store.get(srAway(board)) || {};
  const keep = (job, more = job) => {
    const why = srStays(run, job, more) ? srLeave(run, more) : 'land';
    if (!why) { delete said[job.id]; records.push(more); return; }
    if (more === job) return; // its advert could not be read, so nobody knows: the next reading asks again
    if (!job.used) srCount(run, why);
    said[job.id] = Object.fromEntries([['place', ssOne(more.place)], ['posted', more.posted], ['until', more.until], ['mode', more.mode]].filter(([, value]) => value).concat([['asked', false], ['here', false]]));
    if (job.had && !job.used) gone.push({ id: board + ':' + job.id, url: srSecure(job.url), how: 'dropped', reason: KP_WHY[why] });
  };
  const [about, set] = await batch(db, [srSource(db, board), srKeptRow(db)]), source = about.results[0];
  srFollow(run, set.results[0]);
  let read = 0, stop = null;
  while (jobs.length && read < SR_FILLS && !stop) {
    const [job] = jobs;
    try {
      const more = await tool.fill(name, job, reader);
      // The advert gives its first day, the list a later one: posted again.
      if (more) keep(job, { ...job, ...Object.fromEntries(Object.entries(more).filter(([, value]) => value !== '' && value != null)), ...(srLater(job.posted, more.posted) ? { posted: job.posted, again: { day: job.posted, first: more.posted } } : {}) });
    } catch (error) {
      if (!error.kind && !error.status) console.warn('Scrape Studio could not read an advert of', board + ':', String(error.message).slice(0, 120));
      if (error.kind === 'room' || error.kind === 'busy') {
        stop = error;
        if (error.until) (run.paused ||= {})[srLane(board)] = error.until;
        const tries = run.tries['adverts ' + board] = read ? 0 : (run.tries['adverts ' + board] || 0) + 1;
        if (tries >= SR_TRIES) jobs.splice(0).forEach((one) => keep(one));
        break;
      }
      if (['refused', 'robots'].includes(error.kind)) { jobs.splice(0).forEach((one) => keep(one)); break; }
      if (error.kind !== 'gone' && error.status !== 404) keep(job);
    }
    jobs.shift();
    read += 1;
  }
  // The number of its jobs is counted when the last advert was read: some were left out only then.
  const last = jobs.length ? [] : [stmt(db, "UPDATE scrape_sources SET jobs = (SELECT COUNT(*) FROM job_finds WHERE studio_id > ?1 || ':' AND studio_id < ?1 || ';' AND +status = 'open') WHERE board = ?1", board)];
  const own = source.site ? '' : shOwn(source, records);
  if (own) await srKeepSite(db, source, own);
  if (records.length || gone.length || last.length) await srSave(work, source, records.map((job) => srRecord(source, job, at)), { gone, extra: last });
  await srRemember(store, board, said);
  if (read || !jobs.length) work.step.did = true;
  if (jobs.length) { await store.put('fill:' + board, jobs); run.fills[board] = jobs.length; return; }
  delete run.fills[board];
  await store.delete('fill:' + board);
}

// ---------- What goes wrong with a board ----------
const SR_PROBLEM = { robots: 'Its robots.txt asks programs to stay away.', refused: 'It does not let programs read its list.', busy: 'It asked us to slow down. Next time again.', gone: 'Its list is not at this address any more.', down: 'It did not answer.', big: 'Its list is too long to be read here.', room: 'Its list is too long to be read here.' };
async function srTrouble(work, board, error) {
  const { db, run } = work, kind = error?.kind || ([404, 410].includes(error?.status) ? 'gone' : 'odd'), tries = run.tries[board] = (run.tries[board] || 0) + 1;
  if (kind === 'room' && tries < SR_TRIES) { run.boards.unshift(board); work.step.full = true; return; }
  if (kind === 'busy') (run.paused ||= {})[srLane(board)] = error.until || Date.now() + 5000;
  if ((kind === 'busy' && tries < SR_TRIES) || (kind === 'down' && tries < 2)) { run.boards.push(board); return; }
  if (kind === 'odd') console.warn('Scrape Studio could not read', board + ':', String(error?.message || error).slice(0, 160));
  const words = SR_PROBLEM[kind] || 'Its answer could not be read.', at = now();
  // Not there for the second time: its jobs are closed. The fifth time: it is not read any more. Each time counts only hours after the one before (srSure), and
  // other trouble between them changes nothing (blank).
  const [about, , had] = await batch(db, [srSource(db, board), stmt(db, `UPDATE scrape_sources SET misses = misses + 1, problem = CASE WHEN ?4 AND blank >= 4 AND tried_at <= ?5 THEN ?3 || ' Taken off the list.' ELSE ?3 END,
      state = CASE WHEN ?4 AND blank >= 4 AND tried_at <= ?5 THEN 'off' ELSE state END, blank = CASE WHEN ?4 AND (blank = 0 OR tried_at <= ?5) THEN blank + 1 ELSE blank END, tried_at = CASE WHEN ?4 AND blank > 0 AND tried_at > ?5 THEN tried_at ELSE ?2 END WHERE board = ?1`,
    board, at, words, kind === 'gone' ? 1 : 0, srSureAt(at)), srKnown(db, board)]);
  work.step.did = true;
  run.sum.failed += 1;
  run.notes.push(words);
  if (kind === 'gone' && about.results[0] && srSure(about.results[0], at) && had.results.some((job) => job.status === 'open')) {
    await srSave(work, about.results[0], [], { gone: had.results.filter((job) => job.status === 'open').map((job) => ({ id: job.id, url: job.url, reason: 'The employer’s list of jobs is not there any more.' })) });
  }
}

// ---------- The board of an employer whose website the team typed ----------
// A careers page on an address of the employer's own that one of these systems makes.
const SR_OWN = [['teamtailor', /teamtailor-cdn\.com|teamtailor\.com\/(?:assets|packs)/i], ['recruitee', /recruiteecdn\.com|recruitee\.com\/(?:assets|careers)/i]];
const srOwnBoard = ({ url, html }) => { const system = SR_OWN.find(([, sign]) => sign.test(html))?.[0]; return system ? sbBoard(system + ':' + new URL(url).hostname) : ''; };
async function srFind(typed, reader) {
  const link = /^https:/i.test(typed) ? typed : '', direct = link && sbDetect(link), site = hcRoleDomain(link || 'https://' + typed);
  if (direct) return { board: direct, site: '', name: '' };
  const waiting = link ? [link, `https://${site}/`] : [`https://${typed}/`, `https://${typed}/careers`], seen = new Set();
  let name = '', stop = null, read = 0;
  while (waiting.length && read < SE_PAGES && seen.size < SE_PAGES + 2) {
    const url = waiting.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    let page;
    try { page = await reader.page(url); } catch (error) {
      if (error.kind === 'room' || !error.kind) throw error;
      stop ??= error;
      if (!read && url === `https://${site}/`) waiting.push(`https://www.${site}/`);
      continue;
    }
    read += 1;
    seen.add(page.url);
    name ||= seCompany(page);
    const board = sbDetect(page.url) || srOwnBoard(page) || sbFind(page.html)[0];
    if (board) return { board, site, name };
    waiting.unshift(...seLinks(page, site).filter((one) => one.rank === 0).map((one) => one.url).filter((one) => !seen.has(one) && !waiting.includes(one)).slice(0, 5));
  }
  return { board: '', site, name, stop: read ? null : stop };
}
async function srSite(work, typed) {
  const { db, run, reader } = work;
  let found;
  try { found = await srFind(typed, reader); } catch (error) {
    if (error.kind === 'room' && (run.tries[typed] = (run.tries[typed] || 0) + 1) < SR_TRIES) { work.step.full = true; return; }
    found = { board: '', stop: error };
    if (!error.kind) console.warn('Scrape Studio could not look for the list of an employer:', String(error.message).slice(0, 160));
  }
  const over = () => { work.step.did = true; run.sites = run.sites.filter((one) => one !== typed); };
  if (!found.board) {
    over();
    run.sum.failed += 1;
    run.notes.push(found.stop ? `${hcDomain(typed) || 'The address'} could not be read: ${found.stop.message}.` : `No list of jobs that can be read was found on ${hcDomain(typed) || 'this page'}. Enter the address of its careers page, or of one of its jobs.`);
    return;
  }
  const [, slug] = sbCut(found.board), name = (found.name || slug.split('/')[0].replace(/\.[a-z.]+$/i, '').replace(/[-_]+/g, ' ').replace(/(^| )\p{L}/gu, (one) => one.toUpperCase())).slice(0, 160);
  await srWrite(stmt(db, `INSERT INTO scrape_sources (board, name, site, agency, chosen, added_by, added_at) VALUES (?1, ?2, ?3, ?4, 1, 'the team', ?5)
    ON CONFLICT(board) DO UPDATE SET state = 'on', chosen = 1, misses = 0, blank = 0, site = COALESCE(NULLIF(scrape_sources.site, ''), excluded.site)`, found.board, name, found.site || null, SR_AGENCY.test(name) ? 1 : 0, now()));
  over();
  if (!run.boards.includes(found.board)) { run.boards.unshift(found.board); run.total += 1; }
}

// ---------- HR emails ----------
async function srPeople(work, site) {
  const { db, run, reader, agent } = work;
  let read;
  try { read = await sePeople(site, reader, { roles: run.roles }); } catch (error) {
    if (error.kind === 'room' && (run.tries[site] = (run.tries[site] || 0) + 1) < SR_TRIES) { work.step.full = true; return; }
    if (!error.kind) console.warn('Scrape Studio could not look for contacts:', String(error.message).slice(0, 160));
    read = { contacts: [], pages: 0, stop: error };
  }
  const over = () => { work.step.did = true; run.people = run.people.filter((one) => one !== site); run.sum.read += 1; };
  if (!read.pages) { over(); run.sum.failed += 1; run.notes.push(`${site} could not be read: ${read.stop?.message || 'it did not answer'}.`); return; }
  const room = run.most ? Math.max(0, run.most - run.sum.people) : read.contacts.length;
  if (!read.contacts.length || !room) return over();
  const known = read.company || (await stmt(db, "SELECT company FROM job_finds WHERE company_site = ? AND agency = 0 LIMIT 1", site).first())?.company || site.split('.')[0].replace(/^./, (one) => one.toUpperCase());
  const { counts } = await hcTake(db, read.contacts.slice(0, room).map((one) => ({ ...one, company: known.slice(0, 160), company_domain: site, verification: 'printed', source: 'Scrape Studio', source_on: todayInDublin(), country: read.irish ? 'IE' : null, ...(run.tag ? { ask: run.id } : {}) })), agent);
  over();
  run.sum.people += counts.created + counts.updated + counts.unchanged;
  run.sum.news += counts.created;
}

// ---------- What is told in the end ----------
// The open jobs that fit a search, the newest first: { id, received_at }.
async function srMatches(db, ask) {
  const since = ask.days ? new Date(Date.now() - ask.days * 86400000).toISOString().slice(0, 10) : '';
  const rows = await all(stmt(db, "SELECT id, title, place, way, level, speaks, received_at AS at FROM job_finds WHERE status = 'open' AND fresh_on >= ?1 ORDER BY fresh_on DESC, id DESC LIMIT 20000", since));
  const speaks = new Set((ask.languages || []).map((name) => FIT_LANGUAGES.get(jfWords(name).trim().split(' ')[0])?.code).filter(Boolean)), skip = (ask.skip || []).map((words) => jfWords(words)), unsaid = ask.unsaid !== false;
  return rows.filter((job) => {
    const level = job.level || fitLevelOf(job.title), way = job.way ?? jpWay(job), words = jfWords(job.title);
    if (!srTitleFits(ask, job.title, level) || skip.some((one) => words.includes(one))) return false;
    if (ask.levels && !(level ? ask.levels.includes(level) : unsaid)) return false;
    if (ask.ways && !(way ? ask.ways.includes(way) : unsaid)) return false;
    if (speaks.size && job.speaks && !job.speaks.split(' ').every((group) => group.split('/').some((code) => speaks.has(code)))) return false;
    const fits = ask.places?.length ? ssFits(job.place, ask.places) : true;
    return fits === true || (fits === null && unsaid);
  });
}
const srMany = (n, one, more) => n.toLocaleString('en-IE') + ' ' + (n === 1 ? one : more);
// { found, message, jobs: the numbers of the jobs it found or null, failed }
const srPlaces = (codes) => codes.slice(0, 3).map(jpNameOf).join(', ') + (codes.length > 3 ? ` and ${codes.length - 3} more` : '');
async function srFinish(db, run) {
  const { kind, at, ask, sum, notes, board, name, all: many, total } = run;
  const later = [sum.later ? `${srMany(sum.later, 'new job waits', 'new jobs wait')} for tomorrow: the database takes ${SR_NEW_DAY.toLocaleString('en-IE')} new ones a day.` : '',
    sum.next ? `${srMany(sum.next, 'new job comes', 'new jobs come')} with the next readings: ${SR_ALONE} long adverts of one employer at a time.` : '',
    sum.full ? `${srMany(sum.full, 'new job has', 'new jobs have')} no room: ${SR_MOST.toLocaleString('en-IE')} are the most. Take a country off, or keep newer adverts only.` : ''].filter(Boolean).join(' ');
  // What was on the lists and is not kept.
  const out = [['old', `older than ${run.days} days`], ['pool', 'no job'], ['twice', 'there twice'], ['over', 'over']].filter(([why]) => sum.left?.[why]).map(([why, said]) => sum.left[why].toLocaleString('en-IE') + ' ' + said).join(', '), left = out && `Left out: ${out}.`;
  const failed = sum.failed ? srMany(sum.failed, 'employer', 'employers') + ' could not be read (see Employers).' : '';
  // When it was last here, and since when every employer has been read.
  await srWrite(stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, json_object('at', ?2, 'agent', 'Scrape Studio', 'contract', ${JF_CONTRACT}), ?2)
    ON CONFLICT(key) DO UPDATE SET value = json_patch(automation_state.value, excluded.value), updated_at = excluded.updated_at`, JF_STATE, now()));
  if (sum.created || sum.closed || sum.dropped) await srWrite(trackActivity(db, 'agent', srAgent(), 'Jobs received from Scrape Studio', 'Scrape Studio', now(), { details: { created: sum.created, closed: sum.closed, dropped: sum.dropped || 0 } }));
  if (kind === 'contacts' || kind === 'people') {
    if (total && sum.failed === total) return { found: 0, failed: true, message: notes[0], jobs: null };
    const pages = kind === 'contacts' ? 'Its own pages were read' : srMany(sum.read, 'website was', 'websites were') + ' read';
    return { found: sum.people, jobs: null, message: total ? `${pages}. ${sum.people ? srMany(sum.news, 'address is', 'addresses are') + ' new.' : 'No address of somebody who hires is printed there.'}${sum.failed ? ' ' + srMany(sum.failed, 'website', 'websites') + ' could not be read.' : ''}`
      : 'No employer with open jobs in this place has its own website in the list yet. Enter their websites.' };
  }
  if (kind === 'employer') {
    if (!board) return { found: 0, failed: true, message: notes[0] || 'Its list of jobs could not be read.', jobs: null };
    const jobs = (await all(stmt(db, "SELECT id FROM job_finds WHERE studio_id > ?1 AND studio_id < ?2 AND +status = 'open' ORDER BY fresh_on DESC, id DESC LIMIT ?3", board + ':', board + ';', SR_FOUND))).map((row) => row.id);
    return { found: jobs.length, jobs, message: `${name} is on the list of employers now (${SB_SYSTEMS[sbCut(board)[0]].label}). ${srMany(many, 'open job', 'open jobs')} in all, ${jobs.length.toLocaleString('en-IE')} kept (${srPlaces(run.keep || SR_KEEP)}, remote in Europe).${left ? ' ' + left : ''}` };
  }
  if (kind === 'search') {
    const fits = (await srMatches(db, ask)).slice(0, Math.min(ask.most || SR_FOUND, SR_FOUND)), fresh = fits.filter((job) => job.at >= at).length;
    return { found: fits.length, jobs: fits.map((job) => job.id), message: [fits.length ? srMany(fresh, 'is', 'are') + ' new.' : 'No open job fits this.', sum.read ? srMany(sum.read, 'employer', 'employers') + ' read.' : 'Every employer was read a short time ago.', later, failed].filter(Boolean).join(' ') };
  }
  return { found: sum.created, jobs: null, message: [`${srMany(sum.read, 'employer', 'employers')} read, ${srMany(sum.jobs, 'open job', 'open jobs')}, ${sum.closed.toLocaleString('en-IE')} closed.`, left, later, failed, await srProof(db, run)].filter(Boolean).join(' ') };
}
// The end of a reading of everybody: is every job that was on the lists really stored? What is missing somewhere is read again by the next request.
async function srProof(db, run) {
  const [short] = await batch(db, [stmt(db, `UPDATE scrape_sources SET tried_at = NULL WHERE state = 'on' AND read_at >= ?1 AND jobs > (SELECT COUNT(*) FROM job_finds j WHERE j.studio_id > scrape_sources.board || ':' AND j.studio_id < scrape_sources.board || ';' AND +j.status = 'open') RETURNING board`, run.at)]);
  const missing = short.results?.length || 0;
  if (missing) console.warn('Scrape Studio stored less than it read:', short.results.map((row) => row.board).slice(0, 20).join(', '));
  return missing ? `${srMany(missing, 'employer is', 'employers are')} read again next time: not all of their jobs were stored.` : '';
}

// ---------- The list of employers, for the team ----------
// GET  /api/staff/scrape-sources ?q= &show=read|trouble|off &offset=  -> { sources, total, counts }. companies of a source: the names its open jobs have.
// POST /api/staff/scrape-sources { board, state: 'on' | 'off' }       -> { source }: read it or not. A new one comes in with the request "Read one employer".
const SR_PAGE = 25;
const SR_SHOW = { read: "s.state = 'on'", trouble: "s.state = 'on' AND s.misses > 0", off: "s.state = 'off'" };
const SR_SELECT = `s.board, s.name, s.site, s.agency, s.chosen, s.state, s.read_at AS readAt, s.tried_at AS triedAt, s.jobs, s.problem, s.misses,
  (SELECT json_group_array(DISTINCT j.company) FROM job_finds j WHERE j.studio_id > s.board || ':' AND j.studio_id < s.board || ';' AND +j.status = 'open') AS companies`;
const srView = (row) => { const [system, name] = sbCut(row.board), tool = SB_SYSTEMS[system]; return { ...row, site: row.site || null, agency: Boolean(row.agency), chosen: Boolean(row.chosen), system: tool?.label || system, url: tool ? tool.home(name) : null, companies: JSON.parse(row.companies) }; };
async function srStaffSources(env, url) {
  await srSeed(env.DB);
  const ask = url.searchParams, show = ask.get('show') || 'read', offset = jfOffset(ask), params = [];
  if (!Object.hasOwn(SR_SHOW, show)) fail(422, 'Choose which employers to show.');
  const where = [SR_SHOW[show]];
  for (const word of field(ask.get('q'), 'Search', 100).split(/\s+/).filter(Boolean).slice(0, 6)) where.push(searchIn("concat_ws(' ', s.name, s.site, s.board)", '?' + params.push(searchWays(word))));
  const { one, list } = readTogether(env.DB);
  const [sources, total, counts] = await Promise.all([
    list(`SELECT ${SR_SELECT} FROM scrape_sources s WHERE ${where.join(' AND ')} ORDER BY s.chosen DESC, s.jobs DESC, s.name COLLATE NOCASE, s.board LIMIT ${SR_PAGE} OFFSET ?${params.length + 1}`, ...params, offset),
    one(`SELECT COUNT(*) AS n FROM scrape_sources s WHERE ${where.join(' AND ')}`, ...params),
    one("SELECT COALESCE(SUM(state = 'on'), 0) AS read, COALESCE(SUM(state = 'on' AND misses > 0), 0) AS trouble, COALESCE(SUM(state = 'off'), 0) AS off FROM scrape_sources"),
  ]);
  return json({ sources: sources.map(srView), total: total.n, counts });
}
async function srStaffSource(request, env, user) {
  const db = env.DB, data = await readJson(request, 2048), board = sbBoard(data.board);
  if (!board || !['on', 'off'].includes(data.state)) fail(422, 'Choose an employer from the list.');
  const [saved] = await batch(db, [stmt(db, 'UPDATE scrape_sources SET state = ?2, misses = 0, blank = 0, problem = NULL, tried_at = NULL, changed_by = ?3 WHERE board = ?1 AND state <> ?2', board, data.state, user.email),
    trackActivity(db, 'staff', user, data.state === 'on' ? 'Scrape Studio reads an employer again' : 'Scrape Studio stopped reading an employer', board, now(), { afterWrite: true })]);
  const row = await stmt(db, `SELECT ${SR_SELECT} FROM scrape_sources s WHERE s.board = ?`, board).first();
  if (!row) fail(404, 'This employer is not on the list.');
  return json({ source: srView(row), changed: Boolean(saved.meta?.changes) });
}
