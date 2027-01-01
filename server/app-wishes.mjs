// Wishes (docs/APPLYJET-APP.md, "Wishes"): somebody says to the ApplyJet app what shall become of a text ("make the summary shorter"), or a sentence that no button understands, and the AI on
// a computer of the team answers within seconds. On such a computer the app asks its own program (applyjet/gradharbour/wishes.py). From a phone, or any browser, it goes this way:
//   POST /api/staff/app/wish                       { what: 'text', customer, kind, name, text, wish, most, matchId? } or { what: 'do', wish, world } -> { id }, or { state: 'no', why } at once
//   GET  /api/staff/app/wish/:id                   { state: 'waits' }, { state: 'done', ... } or { state: 'no', why }. Only who asked gets it, and once
//   GET  /api/agent/wishes/next[?wait=]            a computer asks for a wish -> { wish: { id, ask, papers, seconds } } or { wish: null }. wait: so many seconds the question may stay open.
//                                                  seconds: so long somebody still waits for the answer
//   POST /api/agent/wishes/:id                     { said }, or { back: why } when this computer can not write for this customer: then another one tries
//   GET  /api/agent/wishes/papers?customer=&role=  what the AI may write from, for the app on a computer: its wishes do not come this way
// A wish changes and saves nothing: the page shows what came back, and a person says yes. The texts are personal data, so nothing of them stays: a wish goes when its answer is read, one that
// nobody came back for goes with the next wish, the rest in the night (retention.mjs), and all of them when a customer is deleted.
const WISH_KINDS = ['cv', 'letter', 'email', 'linkedin', 'note', 'facts', 'answer'];
const WISH_TEXT = 8000, WISH_WORDS = 500, WISH_ACTS = 12; // characters of a text and of what was said about it, and the most acts for one sentence
const WISH_ROOM = 60000; // characters that a whole wish may have, as the table says
const WISH_MINUTES = 1; // so long the page waits
const WISH_OPEN = 5; // wishes of one person that may wait at the same time
const WISH_LISTEN = { most: 24, every: 2000 }; // seconds that a computer's question stays open, and the time between two looks: 12 looks of the 50 that a request may take
const WISH_READ = { most: 3, every: 400 }; // the same for the page that waits for its answer
const WISH_BY = ['Claude', 'ChatGPT'];
const WISH_NEVER = /^(?:submit|send|delete|remove|sign|log-?(?:in|on)|captcha|human|password)/i; // no act does this, whatever a page offers. A person does it
const WISH_NOBODY = 'No computer of the team is on. Open ApplyJet on a computer and try again.';
const WISH_LATE = 'No computer answered in time. Try again in a moment.';

// ---------- What is asked, and what may come back ----------
const wishText = (value, label, most) => {
  if (typeof value !== 'string') fail(422, 'Send ' + label + ' as text.');
  if (value.length > most) fail(422, 'The ' + label + ' is too long: ' + most.toLocaleString('en') + ' characters at most.');
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\p{Cs}/gu, '');
};
const wishNames = (list, most) => (Array.isArray(list) ? list : []).slice(0, most).map((one) => engineLine(one, 120)).filter(Boolean);
function wishAsked(data) {
  const wish = wishText(data.wish, 'wish', WISH_WORDS).trim();
  if (!wish) fail(422, 'Say what shall change.');
  if (data.what === 'text') {
    const most = data.most ?? WISH_TEXT;
    if (!WISH_KINDS.includes(data.kind)) fail(422, 'Send kind as ' + WISH_KINDS.join(', ') + '.');
    if (!Number.isInteger(most) || most < 1) fail(422, 'Send most as a whole number.');
    return { what: 'text', customer: field(data.customer, 'Customer', 200, true), kind: data.kind, name: engineLine(data.name, 120), text: wishText(data.text, 'text', WISH_TEXT), wish, most: Math.min(most, WISH_TEXT), matchId: field(data.matchId, 'Role', 200) };
  }
  if (data.what !== 'do' || !engineObject(data.world)) fail(422, 'Send what as text or do, and with do the world.');
  const { page, shown, customers, fields, acts } = data.world;
  const plain = (one) => Object.fromEntries(Object.entries(one).slice(0, 12).filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value)).map(([key, value]) => [key, typeof value === 'string' ? engineLine(value, 200) : value]));
  const world = { page: engineLine(page, 200), shown: engineLine(typeof shown === 'string' ? shown : JSON.stringify(shown ?? ''), 2000), fields: wishNames(fields, 100),
    customers: (Array.isArray(customers) ? customers : []).filter((one) => engineObject(one) && typeof one.id === 'string' && one.id).slice(0, APP_CUSTOMERS).map(plain),
    acts: (Array.isArray(acts) ? acts : []).filter((one) => engineObject(one) && /^[a-z][\w-]{0,40}$/i.test(one.act) && !WISH_NEVER.test(one.act)).slice(0, 100)
      .map((one) => ({ act: one.act, what: engineLine(one.what, 200), needs: [one.needs ?? []].flat().flatMap((need) => String(need).split(/[\s,]+/)).filter((need) => /^[a-z]\w{0,30}$/i.test(need)).slice(0, 6) })) };
  if (!world.acts.length) fail(422, 'Send the acts that this page knows.');
  return { what: 'do', wish, world };
}
// Only what the page offered comes back: an act, a customer and a field of its own lists, each with what the act needs and nothing more. Else null.
function wishActs({ acts, customers, fields }, list) {
  if (!Array.isArray(list) || !list.length || list.length > WISH_ACTS) return null;
  const known = new Map(acts.map((one) => [one.act, one.needs])), ids = new Set(customers.map((one) => one.id));
  const fits = (need, value) => (need === 'customer' ? ids.has(value) : need === 'field' ? fields.includes(value) : need === 'number' ? Number.isInteger(value) && Math.abs(value) <= 1e6 : typeof value === 'string' && value.trim() !== '' && value.length <= WISH_WORDS);
  const out = list.map((one) => { const needs = engineObject(one) && known.get(one.act); return needs && needs.every((need) => fits(need, one[need])) ? { act: one.act, ...Object.fromEntries(needs.map((need) => [need, one[need]])) } : null; });
  return out.includes(null) ? null : out;
}
const wishNo = (why) => ({ state: 'no', why: engineLine(why, 300) || 'It did not work. Try again.' });
function wishSaid(ask, said) {
  if (!engineObject(said) || !['done', 'no'].includes(said.state)) fail(422, 'Send said as { state, ... }.');
  if (said.state === 'no') return wishNo(said.why);
  if (!WISH_BY.includes(said.by)) fail(422, 'Send by as ' + WISH_BY.join(' or ') + '.');
  if (ask.what === 'do') {
    const acts = wishActs(ask.world, said.acts);
    return acts ? { state: 'done', acts, say: engineLine(said.say, 500), by: said.by } : wishNo('That is nothing this page can do. Say it in other words.');
  }
  const text = wishText(said.text, 'text', ask.most).trim();
  if (!text) fail(422, 'Send the new text.');
  return { state: 'done', text, doubts: (Array.isArray(said.doubts) ? said.doubts : []).slice(0, 20).map((one) => engineLine(one, 300)).filter(Boolean), by: said.by };
}

// ---------- What the AI may write from ----------
// gpt: an owner allowed that this customer's facts may also go to OpenAI. For a sentence about the app: that of everybody who is named in it.
const wishGpt = async (db, ids) => { const { gptFor } = await applydeskSettings(db); return ids.every((id) => gptFor.includes(id)); };
async function wishPapers(db, id, role) {
  const { one } = readTogether(db);
  const [row, job, gpt] = await Promise.all([
    one(`SELECT ${CUSTOMER_NAME} AS name, f.confirmed_text AS facts, ap.mode, EXISTS (SELECT 1 FROM service_deletion_requests x WHERE x.candidate_id = c.id) AS deleting
      FROM candidates c ${CUSTOMER_NAME_JOINS} LEFT JOIN customer_facts f ON f.candidate_id = c.id WHERE c.id = ?1`, id),
    one('SELECT m.role, m.company, substr(a.body, 1, 20000) AS advert FROM matches m LEFT JOIN role_adverts a ON a.match_id = m.id WHERE m.id = ?1 AND m.candidate_id = ?2', role || '', id), // never the role of another customer
    wishGpt(db, [id]),
  ]);
  if (!row) fail(404, 'This customer was not found.');
  if (row.deleting) fail(409, 'This customer asked for their data to be deleted. Nothing more is done for them.');
  if (row.mode === 'withdrawn') fail(409, 'This customer stopped our work for them.');
  return { name: row.name || '', facts: factJobs(row.facts).text, role: job?.role || '', company: job?.company || '', advert: job?.advert || '', gpt };
}

// Looks again and again until there is something, for so many seconds. A wish is heard at once that way, with fewer requests than a page or a computer that asks every second.
async function wishWait(look, seconds, every) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await look();
    if (found || Date.now() + every > end) return found;
    await new Promise((resolve) => { setTimeout(resolve, every); });
  }
}
const wishSeconds = (url, most) => Math.min(most, Math.max(0, Number(url.searchParams.get('wait') ?? most) || 0));

// Nobody waits for these any more: they go with the next wish, and in the night (retention.mjs).
const wishesOver = (db, at) => stmt(db, 'DELETE FROM app_wishes WHERE asked_at < ?', engineLater(at, -5 * WISH_MINUTES));

// ---------- The app ----------
// Is there a computer that could do it? ?1 now, ?2 since when one counts as on. not: SQL for the names of those that could not.
const wishAnyone = (not = "'[]'") => `EXISTS (SELECT 1 FROM agent_keys k WHERE k.holder IS NOT NULL AND k.scope = 'all' AND k.revoked_at IS NULL AND k.works <> 'paused' AND k.last_seen_at > ?2 AND ${computerFree('?1')} AND k.name NOT IN (SELECT value FROM json_each(${not})))`;
async function wishAsk(request, env, user) {
  const ask = wishAsked(await readJson(request, 100000)), kept = JSON.stringify(ask), db = env.DB, at = now(), { one } = readTogether(db);
  user.tracked = true; // it changes nothing, so the activity log has no line of it
  if (kept.length > WISH_ROOM) fail(422, 'That is too much for one wish. Choose fewer customers and try again.');
  const [there] = await Promise.all([one(`SELECT ${wishAnyone()} AS computer, (SELECT COUNT(*) FROM app_wishes WHERE asked_by = ?3 AND answer_json IS NULL AND asked_at > ?4) AS open`, at, computerSince(at), user.email, engineLater(at, -WISH_MINUTES)),
    ask.what === 'text' ? wishPapers(db, ask.customer, ask.matchId) : null]); // who may not be worked for is said here, before anything is kept
  if (!there.computer) return json({ state: 'no', why: WISH_NOBODY });
  if (there.open >= WISH_OPEN) return json({ state: 'no', why: 'Your last ' + WISH_OPEN + ' wishes still wait for an answer. Try again in a moment.' });
  const id = crypto.randomUUID();
  await batch(db, [wishesOver(db, at),
    stmt(db, 'INSERT INTO app_wishes (id, candidate_id, asked_by, asked_at, ask_json) VALUES (?, ?, ?, ?, ?)', id, ask.customer || null, user.email, at, kept)]);
  return json({ id });
}
async function wishRead(env, url, user, id) {
  const db = env.DB, mine = 'id = ?1 AND asked_by = ?2';
  const found = await wishWait(async () => {
    const row = await stmt(db, `SELECT answer_json AS answer, asked_at AS at FROM app_wishes WHERE ${mine}`, id, user.email).first();
    if (!row) fail(404, 'This wish is over. Say it again.');
    return row.answer ? jsonOr(row.answer, wishNo()) : row.at <= engineLater(now(), -WISH_MINUTES) ? wishNo(WISH_LATE) : null;
  }, wishSeconds(url, WISH_READ.most), WISH_READ.every);
  if (!found) return json({ state: 'waits' });
  await run(stmt(db, `DELETE FROM app_wishes WHERE ${mine}`, id, user.email)); // read, and gone
  return json(found);
}

// ---------- The computers of the team ----------
// Only one computer gets a wish, because it is marked in the same step. Not one that could not do it, and not while the computer that the customer is kept for is on. ?1 now, ?2 this computer,
// ?3 since when one counts as on, ?4 since when the page waits.
const wishTake = (db, agent, at) => stmt(db, `UPDATE app_wishes SET taken_by = ?2, taken_at = ?1 WHERE id = (SELECT w.id FROM app_wishes w WHERE w.taken_by IS NULL AND w.answer_json IS NULL AND w.asked_at > ?4
    AND ?2 NOT IN (SELECT value FROM json_each(w.tried_json)) AND ${computerKept('w.candidate_id', '?2', '?1', '?3')} IS NULL ORDER BY w.asked_at LIMIT 1) RETURNING id, asked_at AS at, ask_json AS ask`,
at, agent.name, computerSince(at), engineLater(at, -WISH_MINUTES)).first();
const wishEnd = (db, agent, id, said) => run(stmt(db, "UPDATE app_wishes SET answer_json = ?3, ask_json = '{}' WHERE id = ?1 AND taken_by = ?2", id, agent.name, JSON.stringify(said)));
async function wishNext(env, url, agent) {
  const db = env.DB, row = agent.works === 'paused' ? null : await wishWait(() => wishTake(db, agent, now()), wishSeconds(url, WISH_LISTEN.most), WISH_LISTEN.every);
  if (!row) return json({ wish: null });
  const ask = JSON.parse(row.ask), seconds = Math.max(5, Math.round(WISH_MINUTES * 60 - (Date.now() - new Date(row.at)) / 1000));
  try {
    return json({ wish: { id: row.id, ask, seconds, papers: ask.what === 'text' ? await wishPapers(db, ask.customer, ask.matchId) : { gpt: await wishGpt(db, ask.world.customers.map((one) => one.id)) } } });
  } catch (error) { // the customer went, or stopped us, within this second: the page hears why
    if (!(error instanceof ApiError)) throw error;
    await wishEnd(db, agent, row.id, wishNo(error.message));
    return json({ wish: null });
  }
}
async function wishAnswer(request, env, agent, id) {
  const data = await readJson(request, 100000), db = env.DB, at = now();
  const row = await stmt(db, 'SELECT ask_json AS ask FROM app_wishes WHERE id = ? AND taken_by = ? AND answer_json IS NULL', id, agent.name).first();
  if (!row) fail(409, 'Nobody waits for this wish any more.');
  if (data.back === undefined) await wishEnd(db, agent, id, wishSaid(JSON.parse(row.ask), data.said));
  // Another computer that is on gets it. When there is none, the person hears at once why this one could not.
  else await batch(db, [stmt(db, "UPDATE app_wishes SET taken_by = NULL, taken_at = NULL, tried_json = json_insert(tried_json, '$[#]', ?2) WHERE id = ?1 AND taken_by = ?2", id, agent.name),
    stmt(db, `UPDATE app_wishes SET answer_json = ?4, ask_json = '{}' WHERE id = ?3 AND taken_by IS NULL AND NOT ${wishAnyone('app_wishes.tried_json')}`, at, computerSince(at), id, JSON.stringify(wishNo(data.back)))]);
  return json({ ok: true });
}

async function appWishRoute(request, env, url, user) {
  const [, id] = url.pathname.match(/^\/api\/staff\/app\/wish(?:\/([\w-]{36}))?$/) || [], method = request.method;
  if (!url.pathname.startsWith('/api/staff/app/wish')) return null;
  if (id && method === 'GET') return wishRead(env, url, user, id);
  if (url.pathname === '/api/staff/app/wish' && method === 'POST') return wishAsk(request, env, user);
  return null;
}
async function wishAgentRoute(request, env, url, agent) {
  const [, what] = url.pathname.match(/^\/api\/agent\/wishes\/([\w-]+)$/) || [], method = request.method;
  if (!what) return null;
  if (!agent.holder) fail(403, 'Only the computer of a teammate takes wishes.');
  if (what === 'next' && method === 'GET') return wishNext(env, url, agent);
  if (what === 'papers' && method === 'GET') return json(await wishPapers(env.DB, field(url.searchParams.get('customer'), 'Customer', 200, true), field(url.searchParams.get('role'), 'Role', 200)));
  if (method === 'POST') return wishAnswer(request, env, agent, what);
  return null;
}
