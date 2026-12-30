// Scrape Studio and Operations (docs/SCRAPE-STUDIO.md). Scrape Studio is the team's own reader of public job lists. It runs inside this Worker
// (studio-run.mjs) and does what the team asks for here: it saves its jobs with jfSave and says how a request goes with jfTell.
// A second one outside can bring jobs and take requests through the agent routes below. Nobody needs one. Rules:
//   - The key of one outside (scope "scraper") opens jobs, requests and hiring contacts. Never a customer.
//   - A job is a line in a list. It becomes a customer's role only when a team member or an agent puts it on their list.
//   - Nothing about a customer goes back: an answer has counts, refused jobs and waiting requests, nothing else.
//   - One advert, one row, compared by its link without tracking (agentUrlKey). No advert text is kept.
//   - jfCheckJob is the one gate to the list: what comes in is a job, and each thing it says stands in a field of its own (studio-keep.mjs).
//   - LinkedIn, Indeed and Glassdoor adverts are marked "by hand": software never applies there.
//   - What we do not know yet (a field, a language, a board) never stops a job. It is kept in short beside it, and an owner reads one line about it.
//     Both sides send the number of the contract. A higher or a missing one changes nothing: each side uses what it knows.
//
// Routes, agent key:
//   POST /api/agent/jobs           { event: 'jobs', jobs, gone, read_since?, open?, full?, end? } or { event: 'ping' } -> { ok, counts, rejected, asks, full? }
//                                  { event: 'seen', links } adverts that were seen open -> { ok, received }
//   GET  /api/agent/jobs           ?status=open|closed|dropped|all &since= &after= &limit= -> { jobs, next }
//   GET  /api/agent/scrapes        -> { asks } the requests nobody has taken yet
//   POST /api/agent/scrapes/:id    { state: 'taken' | 'done' | 'failed', message?, found?, done?, total? } -> { ask }
// Routes, team ('ops'):
//   GET    /api/staff/jobs-found             ?q= &place= &employer= &level= &status= &customer= &ask= &offset= -> { jobs, total, counts, studio, asks, customers?, closed?, customer? }
//                                              &ask=<id>: only the jobs this request found
//                                              ?job=<id> -> { job, on: [{ role, customer, name }] }: one job in any state and whose list it is on
//   GET    /api/staff/jobs-found/contacts    ?q= &site= &offset= -> { contacts, total }
//   GET    /api/staff/scrapes                -> { asks } how the last requests go. ?people=1: only those for hiring contacts
//   POST   /api/staff/scrapes                { kind, value?, place?, ask?, repeat? } -> { ask }
//   DELETE /api/staff/scrapes/:id            -> { ask } cancelled, and it does not come back by itself
//   GET, POST /api/staff/scrape-sources      the employers it reads (srStaffSources, studio-run.mjs)
// The jobs for one customer (suggested, added, skipped) are in job-fits.mjs.
// Reading and checking 50 jobs takes about 2 of the Free plan's 10 ms of processor time.
const JF_POST_JOBS = 50;
const JF_POST_BYTES = 131072;
const JF_READ_MAX = 300;
const JF_PAGE = 25;
const JF_ASKS_WAITING = 20;
const JF_ASKS_SHOWN = 10;
const JF_STATE = 'scrape-studio';
const JF_LATE_DAYS = 3;
const JF_STATUSES = ['open', 'closed', 'dropped'];
const JF_KINDS = ['project', 'employer', 'search', 'contacts', 'people'];
const JF_ROLES = 8;
const JF_ROLE_WORDS = 6;
const JF_SEEN = 500;
const JF_HANGS_HOURS = 24;
const JF_CONTRACT = 3; // 1: the Scrape Studio that sends no number

// ---------- One job ----------
function jfText(value, max) {
  if (typeof value !== 'string') return null;
  const clean = (/[\u0000-\u001f\u007f]|\s\s/.test(value) ? value.slice(0, max * 4).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ') : value).trim();
  return clean.length <= max ? clean || null : clean.slice(0, max).replace(/[\ud800-\udbff]$/, '').trimEnd() || null;
}

// A link a person can open safely: https, a real host, no name or password in it. Without tracking parameters.
function jfLink(value) {
  if (typeof value !== 'string' || value.length > 2000) return '';
  let url;
  try { url = new URL(value.trim()); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return '';
  const clean = agentCleanUrl(url.href);
  return clean.length > 2000 ? '' : clean;
}

function jfDay(value) {
  const text = typeof value === 'string' ? value.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(text + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : null;
}

function jfTime(value) {
  const time = typeof value === 'string' && value.length <= 40 ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

// Text as it is searched: small letters, no accents, single spaces around every word. C++, C# and R&D keep their signs.
function jfWords(...texts) {
  const text = texts.filter(Boolean).join(' ').toLowerCase();
  // Most texts are plain English: the short way saves half the processor time of a run (job-fits.mjs).
  const words = (/^[\x20-\x7e]*$/.test(text) ? text.replace(/[^a-z0-9+#&]+/g, ' ')
    : text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}+#&]+/gu, ' ')).trim();
  return words ? ' ' + words + ' ' : ' ';
}

// What an advert says about itself: its level, the languages it needs ("de fr/nl"), those that are a plus and those it is written in, and sponsorship of a work permit.
// All of it may be missing. A field that is not in the record at all (an older Scrape Studio) leaves what is known as it is; an empty one says
// that the advert does not tell. An empty "visa" is never shown as a no.
const JF_LEVELS = ['intern', 'graduate', 'junior', 'mid', 'senior', 'lead', 'head'];
// A code of three letters is a language we have no name for: "de gsw" is "de xx", German or another one.
const jfCodes = (value) => { const text = String(value ?? '').slice(0, 60).trim().toLowerCase(); return /^[a-z]{2,3}(?: [a-z]{2,3}){0,9}$/.test(text) ? [...new Set(text.split(' ').map((code) => (code.length > 2 ? 'xx' : code)))].join(' ') : null; };
// The languages it needs in groups: every group is needed, and of a group, "fr/nl", one language is enough (studio-languages.mjs). '' says that it needs none.
const jfSpeaks = (value) => { const text = String(value ?? '').trim().toLowerCase(); return !text ? '' : text.length <= 120 && /^[a-z]{2,3}(?:[ /][a-z]{2,3})*$/.test(text) ? text.split(' ').map((group) => [...new Set(group.split('/').map((code) => (FIT_LANGUAGES.has(code) ? code : 'xx')))].join('/')).join(' ') : null; };
const JF_FACTS = [['level', 'level', (value) => (JF_LEVELS.includes(value) ? value : null)], ['speaks', 'speaks', jfSpeaks], ['speaks_plus', 'speaksPlus', (value) => jfSpeaks(value)?.replaceAll('/', ' ') ?? null],
  ['needs_language', 'needsLanguage', jfCodes], ['written_in', 'writtenIn', jfCodes],
  ['visa', 'visa', (value) => (['offers', 'refuses'].includes(value) ? value : null)]];
// What the search filters by, worked out here from the words of the employer (job-places.mjs). "way" can be in the record too: then its advert was read,
// and '' says that the advert does not tell.
const JF_WAY = ['remote', 'hybrid', 'office', ''];
const JF_AGAIN_DAYS = 3, JF_AGAIN_YOUNG = 29; // posted again: a day this much later, and not older than that ("30+ days ago" moves with every reading)

// ---------- What we do not know yet ----------
// The fields of a job in the contract, and those it has always sent that we do not need. Everything else is new.
const JF_TOLD = new Set(['id', 'title', 'company', 'url', 'verdict', 'domain', 'place', 'mode', 'type', 'pay', 'department', 'apply_url', 'found_on', 'system', 'agency', 'posted', 'until', 'first_seen', 'checked_at',
  ...JF_FACTS.map(([name]) => name), 'way', 'here', 'first_posted', 'reposted', 'change', 'reason', 'job_id', 'last_seen', 'text', 'description']);
const JF_CODES = ['speaks', 'speaks_plus', 'needs_language', 'written_in'];
const JF_NEWS_KINDS = ['field', 'language', 'board', 'level', 'visa'];
const JF_NEWS_DAYS = 14;
const JF_NEWS_MOST = 200; // names that are remembered, so a sender gone wrong fills nothing
const JF_MORE_FIELDS = 40;
const JF_MORE_BYTES = 2048;
const JF_MORE_NAME = /^[A-Za-z][\w.-]{0,39}$/;
const jfBytes = new TextEncoder(), jfRoom = new Uint8Array(1024); // used again and again: fifty jobs with thirty such fields each take 3 ms
// A value in short. The text of an advert and a person's address or number are never kept, only that there was one.
function jfShortValue(value) {
  if (Array.isArray(value)) return value.length > 20 || value.some((one) => one && typeof one === 'object') ? 'a list of ' + value.length : jfShortValue(value.join(', '));
  if (value && typeof value === 'object') return 'several values';
  const text = String(value);
  if (text.length > 300) return 'a long text, not kept';
  if (text.includes('@') || (/\d\D{0,3}\d/.test(text) && /\d[\d ()./-]{8,}\d/.test(text)) && !/^\d{4}-\d{2}-\d{2}/.test(text)) return 'an address or a number, not kept';
  return jfText(text, 120);
}
// A field that says a person by its name: a name in it is never kept. A number or a yes is.
const JF_PERSON = /contact|recruit|manager|person|poster|posted_?by|author|interviewer|hiring_?(?:lead|team)|phone|mobile|mail|(?:first|last|full|sur)_?name/i;
// The unknown fields of one job as they are kept (JSON, at most 2 KB), or null. What is new goes into news: { field: Set, board: Set, ... }.
function jfUnknown(record, news) {
  const more = {};
  let bytes = 2, seen = 0;
  const keep = (name, value) => {
    const size = name.length + 6 + jfBytes.encodeInto(/["\\]/.test(value) ? JSON.stringify(value) : value, jfRoom).written;
    if (bytes + size <= JF_MORE_BYTES) { more[name] = value; bytes += size; }
  };
  const tell = (kind, name) => { if (name && news[kind].size < 20) news[kind].add(name); };
  for (const [name, , read] of JF_FACTS) {
    const said = typeof record[name] === 'string' ? record[name].trim() : '';
    if (!said) continue;
    const codes = JF_CODES.includes(name), odd = codes ? said.slice(0, 60).toLowerCase().split(/[\s,;/]+/).filter((code) => code && code !== 'xx' && !FIT_TONGUES.some(([one]) => one === code)) : read(said) ? [] : [said];
    if (!odd.length) continue;
    const short = jfShortValue(said);
    if (short === null) continue;
    keep(name, short);
    if (!short.endsWith(', not kept')) for (const one of odd) tell(codes ? 'language' : name, jfText(one, 40));
  }
  const board = jfText(record.system, 40)?.toLowerCase(), plain = board?.replace(/[^a-z0-9]/g, '');
  if (plain && !HC_JOB_HOSTS.some((host) => host.split('.')[0].startsWith(plain) || plain.startsWith(host.split('.')[0]))) tell('board', board);
  for (const name of Object.keys(record)) {
    if (JF_TOLD.has(name) || !JF_MORE_NAME.test(name)) continue;
    if (++seen > JF_MORE_FIELDS) break;
    const short = record[name] == null ? null : jfShortValue(record[name]);
    if (short === null) continue;
    const value = JF_PERSON.test(name) && !['number', 'boolean'].includes(typeof record[name]) && !short.endsWith(', not kept') ? 'a person, not kept' : short;
    keep(name, value);
    tell('field', name);
  }
  return bytes > 2 ? JSON.stringify(more) : null;
}
// Each name has a row of its own in automation_state, from the day it came first. There already, or too many: nothing is written.
const JF_NEW = JF_STATE + ':new:';
const JF_LEARN = `INSERT INTO automation_state (key, value, updated_at) SELECT '${JF_NEW}' || value, '', ?2 FROM json_each(?1) WHERE true
  LIMIT max(0, ${JF_NEWS_MOST} - (SELECT COUNT(*) FROM automation_state WHERE key > '${JF_NEW}' AND key < '${JF_NEW}~')) ON CONFLICT(key) DO NOTHING`;
const JF_NEWS = `SELECT substr(key, ${JF_NEW.length + 1}) AS name FROM automation_state WHERE key > '${JF_NEW}' AND key < '${JF_NEW}~' AND updated_at > ?1 ORDER BY updated_at DESC, key`;

// One record of a post checked. Returns { ok: true, row } or { ok: false, id, reason }. Pure: no database. oldest: the first day an advert may be from, '' for any.
// Its pay is read from what the employer entered or, when the text of the advert is with it, from there; the text itself goes no further.
const JF_LEFT = { pool: 'no-job', over: 'over', old: 'too-old' };
// A day an advert can be from: none before there were adverts online, and tomorrow is today somewhere else.
const jfPosted = (value, today) => { const day = jfDay(value); return !day || day < '2000-01-01' || Date.parse(day) > Date.parse(today) + 86400000 ? null : day > today ? today : day; };
function jfCheckJob(record, today, oldest = '') {
  const id = jfText(record?.id, 120);
  if (!id) return { ok: false, id: null, reason: 'no-id' };
  const no = (reason) => ({ ok: false, id, reason });
  // Scrape Studio says "true" only when it has seen the job on the employer's own site and open.
  if (record.verdict != null && record.verdict !== 'true') return no('not-checked');
  const clean = (value, tidy, most) => (typeof value === 'string' ? jfText(tidy(value), most) : null);
  const title = clean(record.title, kpTitle, 160);
  if (!title) return no('no-title');
  const company = clean(record.company, (name) => ssOne(name).replace(/_+/g, ' '), 160);
  if (!company) return no('no-company');
  const url = jfLink(record.url);
  if (!url) return no('no-link');
  const domain = hcDomain(record.domain);
  const site = domain && !hcWebmail(domain) && !HC_JOB_HOST.test(domain) ? hcSite(domain) : hcRoleDomain(url);
  const postedOn = jfPosted(record.posted, today), repostedOn = jfPosted(record.reposted, today), validUntil = jfDay(record.until);
  const left = kpLeave({ title, type: record.type, until: validUntil, posted: (postedOn || '') > (repostedOn || '') ? postedOn : repostedOn }, today, oldest);
  if (left) return no(JF_LEFT[left]);
  const fresh = postedOn || repostedOn || jfDay(record.first_seen) || today;
  const mode = jfText(record.mode, 40), type = jfText(record.type, 40), way = JF_WAY.includes(record.way) ? record.way : jpWay({ mode, type, place: record.place, title }) || undefined;
  const lands = jpLands(record.place, way), country = record.here === true && !lands.split(' ').includes('IE') ? [...lands.split(' ').filter(Boolean), 'IE'].sort().join(' ') : lands; // from the whole place, before it is cut
  const text = typeof record.text === 'string' ? record.text : '', told = Boolean(text) || record.pay !== undefined, pay = jfText(record.pay, 120), sum = told ? kpPay(pay, text, country) : null;
  const facts = Object.fromEntries(JF_FACTS.filter(([name]) => record[name] !== undefined).map(([name, key, read]) => [key, read(record[name])]));
  // needs_language is the same without its groups, "de fr nl": the field of a Scrape Studio outside, for which one of them was enough.
  if (facts.speaks !== undefined) facts.needsLanguage = [...new Set((facts.speaks || '').split(/[ /]/).filter(Boolean))].join(' ') || null;
  else if (facts.needsLanguage !== undefined) facts.speaks = facts.needsLanguage?.replaceAll(' ', '/') ?? (String(record.needs_language || '').trim() ? null : '');
  return { ok: true, row: { link: agentUrlKey(url), id, title, company, site: site || null, place: clean(record.place, kpPlace, KP_PLACE),
    country, way, terms: jpTerms(type, title), titleLevel: fitLevelOf(title) || null, titleSpeaks: facts.speaks == null ? ssLanguages(title, '').speaks || null : null,
    firstOn: jfPosted(record.first_posted, today) || postedOn, repostedOn, department: clean(record.department, kpTeam, 120), url, applyUrl: jfLink(record.apply_url) || null,
    // Not a word about the pay and no text: what is known of it stays. The words of the employer only where they hold a number we could not read.
    ...(told ? { pay: !sum && /\d/.test(pay || '') ? pay : null, payLow: sum?.low ?? null, payHigh: sum?.high ?? null, payMoney: sum?.money ?? null, payPer: sum?.per ?? null } : {}),
    postedOn, validUntil, foundOn: jfText(record.found_on, 60), system: jfText(record.system, 40), agency: record.agency === true ? 1 : 0,
    freshOn: fresh > today ? today : fresh, checkedAt: jfTime(record.checked_at),
    ...facts } };
}

// ---------- Jobs in ----------
const JF_PAY = [['pay', 'pay'], ['pay_low', 'payLow'], ['pay_high', 'payHigh'], ['pay_money', 'payMoney'], ['pay_per', 'payPer']];
const JF_FIELDS = [['title', 'title'], ['company', 'company'], ['company_site', 'site'], ['place', 'place'], ...JF_PAY,
  ['department', 'department'], ['url', 'url'], ['apply_url', 'applyUrl'], ['posted_on', 'postedOn'], ['valid_until', 'validUntil'], ['system', 'system'], ['agency', 'agency'],
  ['country', 'country'], ['way', 'way'], ['terms', 'terms'], ['reposted_on', 'repostedOn'], ...JF_FACTS];
// Kept too, but a change in them alone is no news.
const JF_MORE = [['studio_id', 'id'], ['found_on', 'foundOn'], ['fresh_on', 'freshOn'], ['checked_at', 'checkedAt'], ['first_on', 'firstOn'], ['title_words', 'titleWords'], ['more_words', 'moreWords'], ['more_json', 'more']];
const JF_COLUMNS = [...JF_FIELDS, ...JF_MORE];
// What we know already counts where the record does not say it: what its advert told, its pay, and the days. The first day is the earliest we know, a job without a
// day keeps the one it came with, and one that is posted with a later day was posted again.
const JF_SAID = (key) => `json_extract(v.value, '$.${key}')`;
const JF_KEEPS = {
  ...Object.fromEntries([...JF_FACTS, ['way', 'way'], ...JF_PAY].map(([column, key]) => [column, `CASE WHEN json_type(v.value, '$.${key}') IS NULL THEN o.${column} ELSE ${JF_SAID(key)} END`])),
  // Until the advert was read, the title says it.
  ...Object.fromEntries([['level', 'titleLevel'], ['speaks', 'titleSpeaks']].map(([key, title]) => [key, `COALESCE(CASE WHEN json_type(v.value, '$.${key}') IS NULL THEN o.${key} ELSE ${JF_SAID(key)} END, ${JF_SAID(title)})`])),
  fresh_on: `CASE WHEN ${JF_SAID('postedOn')} IS NULL AND ${JF_SAID('repostedOn')} IS NULL THEN COALESCE(o.fresh_on, ${JF_SAID('freshOn')}) ELSE ${JF_SAID('freshOn')} END`,
  first_on: `min(COALESCE(o.first_on, o.posted_on, ${JF_SAID('firstOn')}), COALESCE(${JF_SAID('firstOn')}, o.first_on, o.posted_on))`,
  reposted_on: `CASE WHEN ${JF_SAID('postedOn')} >= date(o.posted_on, '+${JF_AGAIN_DAYS} days') AND ${JF_SAID('postedOn')} > date(?3, '-${JF_AGAIN_YOUNG} days') THEN ${JF_SAID('postedOn')} ELSE COALESCE(${JF_SAID('repostedOn')}, o.reposted_on) END`,
};
// The whole post is one statement over one JSON list, so fifty jobs cost one database call.
const JF_UPSERT = `INSERT INTO job_finds (link, ${JF_COLUMNS.map(([column]) => column).join(', ')}, sent_by, received_at, updated_at)
  SELECT ${JF_SAID('link')}, ${JF_COLUMNS.map(([column, key]) => JF_KEEPS[column] || JF_SAID(key)).join(', ')}, ?2, ?3, ?3 FROM json_each(?1) v LEFT JOIN job_finds o ON o.link = ${JF_SAID('link')} WHERE true
  ON CONFLICT(link) DO UPDATE SET ${JF_COLUMNS.map(([column]) => `${column} = excluded.${column}`).join(', ')}, status = 'open', closed_at = NULL, closed_reason = NULL,
    sent_by = excluded.sent_by, updated_at = excluded.updated_at
  WHERE job_finds.status <> 'open' OR (job_finds.more_json IS NULL AND excluded.more_json IS NOT NULL) OR (${JF_FIELDS.map(([column]) => 'job_finds.' + column).join(', ')}) IS NOT (${JF_FIELDS.map(([column]) => 'excluded.' + column).join(', ')})
  RETURNING received_at = ?3 AS created`;
const JF_GONE = `UPDATE job_finds SET status = g.how, closed_at = ?2, closed_reason = g.reason, updated_at = ?2
  FROM (SELECT json_extract(value, '$.link') AS link, json_extract(value, '$.how') AS how, json_extract(value, '$.reason') AS reason FROM json_each(?1)) AS g
  WHERE job_finds.link = g.link AND (+job_finds.status = 'open' OR (+job_finds.status = 'dropped' AND g.how = 'closed')) RETURNING job_finds.status AS status`;
// The whole list ("full": when it was started). Its jobs get that time, so that what is not in it can go once all of it is here: when as many
// jobs carry the time as the list has. A job that came or changed after the start stays, and so does all of a list that was started later.
const JF_LISTED = "UPDATE job_finds SET listed_at = max(COALESCE(listed_at, ''), ?2) WHERE link IN (SELECT json_extract(value, '$.link') FROM json_each(?1))";
const JF_HERE = "SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open' AND listed_at = ?1";
const JF_MISSING = `UPDATE job_finds SET status = 'dropped', closed_at = ?2, closed_reason = 'It is not in the whole list of Scrape Studio any more.', updated_at = ?2
  WHERE status = 'open' AND sent_by = ?4 AND COALESCE(listed_at, '') < ?1 AND updated_at < ?1 AND (${JF_HERE}) >= ?3 RETURNING status`;
// A wish for people is kept as "contacts" with its fields, because the table knows four kinds only. Outside it is "people", so that a Scrape Studio that does not know it says so.
const JF_KIND = "CASE WHEN kind = 'contacts' AND ask_json IS NOT NULL THEN 'people' ELSE kind END AS kind";
const JF_ASKS_OPEN = `SELECT id, ${JF_KIND}, value, place, asked_at AS askedAt, ask_json AS ask FROM scrape_requests WHERE state = 'waiting' ORDER BY id LIMIT ${JF_ASKS_WAITING}`;
// A request as it leaves this server: what to look for, and when it was asked. Never who asked, for whom, or that it repeats.
const jfAskOut = ({ ask, ...row }) => ({ ...row, ...(ask ? { ask: JSON.parse(ask) } : {}) });
// Before Scrape Studio reads what is asked for: a request that repeats and is due waits again, and so does one that was taken over a day ago
// and has not been heard of since. With neither it writes nothing.
const jfAsksDue = (db, at) => stmt(db, `UPDATE scrape_requests SET state = 'waiting', taken_at = NULL, done_at = NULL, next_at = NULL, progress_done = NULL, progress_total = NULL, progress_at = NULL
  WHERE (state IN ('done', 'failed') AND repeat IS NOT NULL AND next_at <= ?1) OR (state = 'taken' AND max(COALESCE(progress_at, ''), COALESCE(taken_at, '')) < ?2)`, at, new Date(Date.parse(at) - JF_HANGS_HOURS * 3600000).toISOString());
async function jfAsksFor(db) {
  const [, open] = await batch(db, [jfAsksDue(db, now()), stmt(db, JF_ASKS_OPEN)]);
  return (open.results || []).map(jfAskOut);
}

// Adverts the last run saw open. The roles we have with one of them count as "seen open" (applydeskOpenKey), if the team wants that (team.studioOpen).
// The answer says only how many links came in, so nobody outside learns which adverts matter here, or that any does.
const jfSeenStatement = (db, links, at) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT DISTINCT 'applydesk-open:' || m.id, 'Scrape Studio', ?2
    FROM (SELECT value AS url FROM json_each(?1) UNION SELECT u.value FROM json_each(?1) l JOIN job_finds j ON j.link = l.value, json_each(json_array(j.url, j.apply_url)) u WHERE u.value IS NOT NULL) s
      CROSS JOIN matches m ON m.url = s.url JOIN applydesk_queue q ON q.match_id = m.id AND q.state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer')
    WHERE m.closed_at IS NULL AND m.decision <> 'declined' AND COALESCE((SELECT value ->> '$.team.studioOpen' FROM crm_settings WHERE key = 'engine'), 1) = 1
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, JSON.stringify([...new Set(links.map(jfLink).filter(Boolean).flatMap((link) => [link, agentUrlKey(link)]))]), at);
async function jfSeen(env, data) {
  if (!Array.isArray(data.links) || data.links.length > JF_SEEN) fail(422, `links must be a list of at most ${JF_SEEN} addresses.`);
  if (data.links.length) await run(jfSeenStatement(env.DB, data.links, now()));
  return json({ ok: true, received: data.links.length });
}

// Jobs into the list and those that are gone out of it, whoever brings them: the Scrape Studio inside (studio-run.mjs) or one outside with a key
// (jfReceive). extra: statements of the caller for the same batch, their results come back as more. know: what we do not know yet is kept and told. oldest: jfCheckJob.
async function jfSave(db, { jobs = [], gone = [], agent, at = now(), extra = [], know = false, oldest = '' }) {
  const today = todayInDublin(), rejected = [], rows = new Map(), news = Object.fromEntries(JF_NEWS_KINDS.map((kind) => [kind, new Set()]));
  for (const record of jobs) {
    const check = jfCheckJob(record, today, oldest);
    if (!check.ok) rejected.push({ id: check.id, reason: check.reason });
    else if (rows.has(check.row.link)) rejected.push({ id: check.row.id, reason: 'duplicate' });
    else rows.set(check.row.link, { ...check.row, more: know ? jfUnknown(record, news) : null, titleWords: jfWords(check.row.title), moreWords: jfWords(check.row.company, check.row.department, check.row.place) });
  }
  const shut = [];
  for (const record of gone) {
    const url = jfLink(record?.url);
    if (!url) rejected.push({ id: jfText(record?.id, 120), reason: 'no-link' });
    else shut.push({ link: agentUrlKey(url), how: record.how === 'dropped' ? 'dropped' : 'closed', reason: jfText(record.reason, 200) });
  }
  const list = JSON.stringify([...rows.values()]);
  const results = await batch(db, [stmt(db, JF_UPSERT, list, agent.sentBy || agent.name, at), stmt(db, JF_GONE, JSON.stringify(shut), at), ...extra.map((one) => (typeof one === 'function' ? one(list) : one)),
    ...fitGoneStatements(db, at)]); // last: they look at what is closed now
  const learned = JF_NEWS_KINDS.flatMap((kind) => [...news[kind]].map((name) => kind + ' ' + name));
  if (learned.length) await run(stmt(db, JF_LEARN, JSON.stringify(learned), at));
  await fitClosedRoles(db, (results.at(-1).results || []).map((row) => row.id), at);
  const written = results[0].results || [], ended = results[1].results || [], created = written.filter((row) => row.created).length;
  return { rejected, more: results.slice(2, 2 + extra.length), counts: { created, updated: written.length - created, unchanged: rows.size - written.length, closed: ended.filter((row) => row.status === 'closed').length,
    dropped: ended.filter((row) => row.status === 'dropped').length, rejected: rejected.length } };
}

async function jfReceive(request, env, agent) {
  const db = env.DB;
  let data;
  try {
    data = await readJson(request, JF_POST_BYTES);
  } catch (error) {
    if (error?.status === 413) fail(413, `This post is too large. Send at most ${JF_POST_JOBS} jobs, without the text of the adverts.`);
    throw error;
  }
  if (data.event === 'ping') return json({ ok: true, contract: JF_CONTRACT, asks: await jfAsksFor(db) });
  if (data.event === 'seen') return jfSeen(env, data);
  if (data.event !== 'jobs') fail(422, 'Send the event "jobs", "seen" or "ping".');
  const jobs = data.jobs ?? [];
  const gone = data.gone ?? [];
  if (!Array.isArray(jobs) || !Array.isArray(gone)) fail(422, 'jobs and gone must be lists.');
  if (jobs.length > JF_POST_JOBS || gone.length > JF_POST_JOBS) fail(413, `Send at most ${JF_POST_JOBS} jobs at a time.`);
  const at = now();
  const full = data.full == null ? null : jfTime(data.full);
  if (data.full != null && (!full || Date.parse(full) > Date.parse(at) + 3600000)) fail(422, 'full must be the time this list was started. Check the clock of the computer.');
  const end = Boolean(full) && data.end === true;
  if (end && !(Number.isInteger(data.open) && data.open > 0)) fail(422, 'Say in open how many jobs the whole list has, without the refused ones.');
  // When it was last here, since when every source was read, and how many open jobs it says should be here.
  const readSince = jfTime(data.read_since);
  const state = JSON.stringify({ at, agent: agent.name, contract: Number.isInteger(data.contract) && data.contract > 0 && data.contract < 1000 ? data.contract : null, ...(readSince ? { readSince } : {}), ...(Number.isInteger(data.open) && data.open >= 0 ? { open: data.open } : {}) });
  const { oldest } = await srKept(db);
  const { counts, rejected, more } = await jfSave(db, { jobs, gone, agent, at, know: true, oldest, extra: [
    stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = json_patch(automation_state.value, excluded.value), updated_at = excluded.updated_at`, JF_STATE, state, at),
    stmt(db, JF_ASKS_OPEN),
    ...(full ? [(list) => stmt(db, JF_LISTED, list, full), stmt(db, JF_HERE, full)] : []),
    ...(end ? [stmt(db, JF_MISSING, full, at, data.open, agent.name)] : []),
  ] });
  if (end) counts.dropped += (more[4].results || []).length;
  // One entry for a post that brought news, with numbers only. Sending the same post again changes nothing and logs nothing.
  if (counts.created || counts.updated || counts.closed || counts.dropped) await run(trackActivity(db, 'agent', agent, 'Jobs received from Scrape Studio', agent.name, at, { details: counts }));
  return json({ ok: true, contract: JF_CONTRACT, counts, rejected, asks: (more[1].results || []).map(jfAskOut), ...(full ? { full: { here: more[3].results[0].n } } : {}) });
}

// ---------- Jobs out, for the agents that prepare applications ----------
const JF_SELECT = `j.id, j.title, j.company, j.company_site AS companySite, j.place, j.country, j.way, j.terms, j.pay, j.pay_low AS payLow, j.pay_high AS payHigh, j.pay_money AS payMoney, j.pay_per AS payPer,
  j.department, j.url, j.apply_url AS applyUrl, j.posted_on AS postedOn, j.valid_until AS validUntil, j.found_on AS foundOn, j.system, j.agency, j.fresh_on AS freshOn, j.checked_at AS checkedAt, j.status, j.closed_reason AS closedReason,
  j.first_on AS firstOn, j.reposted_on AS repostedOn, j.level, j.speaks, j.speaks_plus AS speaksPlus, j.needs_language AS needsLanguage, j.written_in AS writtenIn, j.visa, j.updated_at AS updatedAt`;
// mode, type and pay say the same as the fields beside them, in words: "onsite", "full-time, permanent", "€35,000 to €45,000 a year".
const JF_TERMS = { full: 'full-time', part: 'part-time', perm: 'permanent', contract: 'contract', intern: 'internship' };
const jfView = (row) => ({ ...row, mode: row.way === 'office' ? 'onsite' : row.way || null, type: (row.terms || '').split(' ').map((one) => JF_TERMS[one]).filter(Boolean).join(', ') || null, pay: kpPayWords(row), agency: Boolean(row.agency), byHand: applydeskIsBoard(row.url, row.applyUrl) });

async function jfAgentJobs(env, url) {
  const ask = url.searchParams;
  const status = ask.get('status') || 'open';
  if (status !== 'all' && !JF_STATUSES.includes(status)) fail(422, 'status must be open, closed, dropped or all.');
  const since = ask.get('since') ? jfTime(ask.get('since')) : '';
  if (since === null) fail(422, 'since must be a date and time, for example 2026-12-23T00:00:00Z.');
  const after = Number(ask.get('after') || 0);
  const limit = Math.min(Number(ask.get('limit') || JF_READ_MAX), JF_READ_MAX);
  if (!Number.isInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1) fail(422, 'after and limit must be whole numbers.');
  const rows = await all(stmt(env.DB, `SELECT ${JF_SELECT} FROM job_finds j WHERE (j.updated_at, j.id) > (?1, ?2) AND (?3 = 'all' OR j.status = ?3)
    ORDER BY j.updated_at, j.id LIMIT ?4`, since, after, status, limit));
  const last = rows.at(-1);
  return json({ jobs: rows.map(jfView), next: rows.length === limit ? { since: last.updatedAt, after: last.id } : null });
}

// ---------- Requests ----------
const JF_ASK_SELECT = `id, ${JF_KIND}, value, place, state, message, found, asked_at AS askedAt, taken_at AS takenAt, done_at AS doneAt`;
const JF_ASK_STAFF = JF_ASK_SELECT + ', asked_by AS askedBy, ask_json AS ask, repeat, next_at AS nextAt, progress_done AS done, progress_total AS total, progress_at AS progressAt, COALESCE(json_array_length(jobs_json), 0) AS listed';
const JF_ASKS_LAST = `SELECT ${JF_ASK_STAFF} FROM scrape_requests ORDER BY state IN ('waiting', 'taken') DESC, repeat IS NOT NULL DESC, id DESC LIMIT ${JF_ASKS_SHOWN}`;

// When a request comes back by itself: weekdays at these times, Irish time. The clock is here and not in Scrape Studio, whose computer may be off:
// what was due meanwhile waits until it looks.
const JF_REPEATS = { morning: [[6, 30]], twice: [[6, 30], [13, 0]] };
function jfNextAt(repeat, at) {
  for (let day = dublinDay(new Date(at)), n = 0; n < 5; n++, day = crmNextDay(day)) {
    if ([0, 6].includes(new Date(day + 'T12:00:00Z').getUTCDay())) continue;
    for (const [hour, minute] of JF_REPEATS[repeat]) {
      const time = dublinToUtc(day, hour, minute).toISOString();
      if (time > at) return time;
    }
  }
}

// How a request goes. jobs: the numbers of the jobs it found, only from the Scrape Studio inside.
async function jfTell(db, agent, id, data, jobs = null) {
  if (!['taken', 'done', 'failed'].includes(data.state)) fail(422, 'state must be taken, done or failed.');
  const over = data.state !== 'taken';
  const count = (value) => (Number.isInteger(value) && value >= 0 && value <= 1e9 ? value : null);
  const found = count(data.found), at = now();
  const [saved, stands] = await batch(db, [
    // "taken" said again with done and total is how far it is.
    stmt(db, `UPDATE scrape_requests SET state = ?2, message = COALESCE(?3, CASE WHEN state = 'taken' THEN message END), found = COALESCE(?4, found), taken_at = COALESCE(taken_at, ?5), done_at = ?6,
        progress_done = COALESCE(?7, progress_done), progress_total = COALESCE(?8, progress_total), progress_at = CASE WHEN ?7 IS NULL AND ?8 IS NULL THEN progress_at ELSE ?5 END,
        next_at = CASE WHEN ?6 IS NULL THEN NULL WHEN repeat = 'morning' THEN ?9 WHEN repeat = 'twice' THEN ?10 END, jobs_json = CASE WHEN ?6 IS NULL THEN jobs_json ELSE ?11 END
      WHERE id = ?1 AND state IN ('waiting', 'taken') RETURNING ${JF_ASK_SELECT}`, id, data.state, jfText(data.message, 300), found, at, over ? at : null, count(data.done), count(data.total), jfNextAt('morning', at), jfNextAt('twice', at), Array.isArray(jobs) ? JSON.stringify(jobs) : null),
    stmt(db, 'SELECT state FROM scrape_requests WHERE id = ?', id),
  ]);
  const ask = saved.results?.[0];
  if (!ask) {
    const state = stands.results?.[0]?.state;
    if (!state) fail(404, 'No request with this number.');
    fail(409, state === 'cancelled' ? 'This request was cancelled.' : 'This request is over already.');
  }
  if (over) await run(trackActivity(db, 'agent', agent, 'Scrape Studio answered a request', String(id), at, { details: { state: ask.state, kind: ask.kind, found: ask.found } }));
  return ask;
}

// A search in full: exactly these fields, with these limits, on both sides (docs/SCRAPE-STUDIO.md). Never anything about a customer.
const JF_WAYS = ['remote', 'hybrid', 'office'];
const JF_LOOK = ['sources', 'companies', 'sites'];
const JF_ASK_LISTS = { titles: ['Job titles', 60, 120], places: ['Places', 40, 120], levels: ['Level', JF_LEVELS], ways: ['Way of working', JF_WAYS], skills: ['Skills', 40, 120], skip: ['Never titles with', 60, 120], languages: ['Languages', 20, 40],
  employers: ['Employers', 200, 600], look: ['Where to look', JF_LOOK] };
const JF_ASK_NUMBERS = { days: ['Posted in the last days', 0, 365], fresh: ['Hours before a source is read again', 0, 168], most: ['Most jobs', 0, 1000] };
const JF_ASK_STANDARD = { look: ['sources', 'companies'], most: 200 }; // always said. Job sites only when a person ticks them
function jfAskFull(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(422, 'Say what to look for.');
  const ask = {};
  for (const key of Object.keys(data)) if (!(key in JF_ASK_LISTS) && !(key in JF_ASK_NUMBERS) && !['similar', 'unsaid', 'need_skill'].includes(key)) fail(422, 'A request has no field ' + key.slice(0, 40) + '.');
  for (const [key, [label, most, length]] of Object.entries(JF_ASK_LISTS)) {
    if (data[key] === undefined) continue;
    if (!Array.isArray(data[key]) || data[key].some((one) => typeof one !== 'string')) fail(422, label + ' must be a list.');
    const list = [...new Set(data[key].map((one) => one.replace(/[\u0000-\u001f\u007f]+|\s+/g, ' ').trim()).filter(Boolean))];
    if (Array.isArray(most) ? list.some((one) => !most.includes(one)) : list.length > most || list.some((one) => one.length > length)) fail(422, label + (Array.isArray(most) ? ': choose from the list.' : `: at most ${most}, each up to ${length} characters.`));
    if (list.length) ask[key] = list;
  }
  for (const [key, [label, least, most]] of Object.entries(JF_ASK_NUMBERS)) {
    if (data[key] === undefined || data[key] === null) continue;
    if (!Number.isInteger(data[key]) || data[key] < least || data[key] > most) fail(422, `${label}: a whole number from ${least} to ${most}.`);
    ask[key] = data[key];
  }
  for (const key of ['similar', 'unsaid', 'need_skill']) if (typeof data[key] === 'boolean') ask[key] = data[key];
  if (!ask.titles) fail(422, 'Enter a job title.');
  if (ask.titles.some((title) => title.length < 2)) fail(422, 'A job title has at least 2 letters.');
  for (const one of ask.employers || []) if (!hcDomain(one) || hcWebmail(hcDomain(one)) || applydeskIsBoard(/^https:/i.test(one) ? one : 'https://' + one)) fail(422, 'Employers: enter their own websites. LinkedIn, Indeed and Glassdoor are not read.');
  const full = { ...JF_ASK_STANDARD, ...ask };
  const text = JSON.stringify(full);
  if (text.length > 4000) fail(422, 'This request is too long. Take some titles or employers out.');
  return { ask: text, texts: [...(full.titles), ...(full.places || []), ...(full.skills || []), ...(full.skip || []), ...(full.employers || []), ...(full.languages || [])] };
}
// People who hire, as in docs/SCRAPE-STUDIO.md: words of their job titles, the employers' own websites or places, and how many at most.
const JF_PEOPLE_LISTS = { roles: ['Job titles', 20, 80], companies: ['Websites', 60, 253], places: ['Places', 20, 120] };
function jfPeopleFull(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(422, 'Say whom to look for.');
  const ask = {};
  for (const key of Object.keys(data)) if (!(key in JF_PEOPLE_LISTS) && key !== 'most') fail(422, 'A request has no field ' + key.slice(0, 40) + '.');
  for (const [key, [label, most, length]] of Object.entries(JF_PEOPLE_LISTS)) {
    if (data[key] === undefined) continue;
    if (!Array.isArray(data[key]) || data[key].some((one) => typeof one !== 'string')) fail(422, label + ' must be a list.');
    const list = [...new Set(data[key].map((one) => one.replace(/[\u0000-\u001f\u007f]+|\s+/g, ' ').trim()).filter(Boolean).map((one) => (key === 'companies' && !one.includes('@') ? hcSite(hcDomain(one)) || one : one)))];
    if (list.length > most || list.some((one) => one.length > length)) fail(422, `${label}: at most ${most}, each up to ${length} characters.`);
    if (list.length) ask[key] = list;
  }
  const texts = Object.values(ask).flat();
  if (texts.some((text) => text.includes('@'))) fail(422, 'Enter only job titles, websites and places. Never a name or an email address.');
  if (!ask.companies && !ask.places) fail(422, 'Enter websites of employers, or a place.');
  for (const one of ask.companies || []) if (!hcDomain(one) || hcWebmail(one) || HC_JOB_HOST.test(one)) fail(422, one + ' is no employer’s own website.');
  ask.most = Number.isInteger(data.most) && data.most >= 1 && data.most <= 500 ? data.most : 100;
  const text = JSON.stringify(ask);
  if (text.length > 4000) fail(422, 'This request is too long. Take some websites out.');
  return { ask: text, texts };
}
// Whole entries joined with ", " as long as they fit: what a Scrape Studio that does not know the full request looks for.
function jfShort(list, most) {
  let text = '';
  for (const one of list || []) { const next = text ? text + ', ' + one : one; if (next.length > most) break; text = next; }
  return text;
}

// What the team typed, for each kind of request. Never a customer's details: an email address is refused.
function jfAskFrom(data) {
  if (!JF_KINDS.includes(data.kind)) fail(422, 'Choose what Scrape Studio should look for.');
  const typed = field(data.value, 'What to look for', 200).replace(/\s+/g, ' ');
  const place = field(data.place, 'Place', 80).replace(/\s+/g, ' ');
  if (data.kind === 'project') return { kind: 'project', value: '', place: '' };
  if (data.kind === 'employer') {
    const domain = hcDomain(typed);
    const value = /^https:/i.test(typed) ? jfLink(typed) : domain && !hcWebmail(domain) ? domain : '';
    if (!value) fail(422, 'Enter the address of the employer’s careers page, or their website.');
    if (applydeskIsBoard(value.startsWith('https:') ? value : 'https://' + value)) fail(422, 'Scrape Studio does not read LinkedIn, Indeed or Glassdoor. Enter the employer’s own careers page.');
    return { kind: 'employer', value, place: '' };
  }
  if (data.kind === 'contacts') {
    const domain = hcSite(hcDomain(typed));
    if (!domain || hcWebmail(domain) || HC_JOB_HOST.test(domain)) fail(422, 'Enter the employer’s own website, for example their .com or .ie address.');
    return { kind: 'contacts', value: domain, place: '' };
  }
  // No short form: a Scrape Studio before this kind must not take it for something else.
  if (data.kind === 'people') return { kind: 'contacts', value: '', place: '', ...jfPeopleFull(data.ask) };
  if (data.ask !== undefined) {
    const { ask, texts } = jfAskFull(data.ask), { titles, places } = JSON.parse(ask);
    if (texts.some((text) => text.includes('@'))) fail(422, 'Enter only job titles, places and employers. Never a customer’s name or email address.');
    return { kind: 'search', value: jfShort(titles, 200), place: jfShort(places, 80), ask, texts };
  }
  if (typed.length < 2) fail(422, 'Enter a job title.');
  if (/@/.test(typed + place)) fail(422, 'Enter only a job title and a place. Never a customer’s name or email address.');
  return { kind: 'search', value: typed, place };
}

async function jfStaffAsk(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 32768), { texts, ask: full = null, ...ask } = jfAskFrom(data);
  const repeat = data.repeat || null;
  if (repeat && !Object.hasOwn(JF_REPEATS, repeat)) fail(422, 'Choose when it repeats: once, weekday mornings, or twice on weekdays.');
  if (repeat && !['search', 'project'].includes(ask.kind)) fail(422, 'Only a search and reading every employer can repeat.');
  // The words of a request are looked through for the names of our customers: no request says for whom it is.
  const words = jfWords(...(texts || [ask.value, ask.place])), at = now();
  // The database compares the plain ones. One with an accent, a hyphen or an apostrophe is compared here, written the same way as the words.
  const names = await all(stmt(db, `SELECT name FROM (SELECT name FROM candidate_profiles UNION ALL SELECT profile_json ->> 'name' FROM application_permissions)
    WHERE instr(trim(name), ' ') > 0 AND (name GLOB '*[^a-zA-Z ]*' OR instr(name, '  ') > 0 OR instr(?1, ' ' || lower(trim(name)) || ' ') > 0)`, words));
  if (names.some(({ name }) => { const own = jfWords(name); return own.trim().includes(' ') && words.includes(own); })) fail(422, 'This holds the name of a customer. Enter only job titles, places and employers.');
  const same = "kind = ?1 AND value = ?2 AND place = ?3 AND COALESCE(ask_json, '') = COALESCE(?4, '') AND (state IN ('waiting', 'taken') OR repeat IS NOT NULL)";
  const noted = () => trackActivity(db, 'staff', user, 'Asked Scrape Studio', ask.kind, at, { details: { ...ask, ...(repeat ? { repeat } : {}) }, afterWrite: true });
  const [made, , , , there, waiting] = await batch(db, [
    stmt(db, `INSERT INTO scrape_requests (kind, value, place, ask_json, asked_by, asked_at, repeat) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
      WHERE NOT EXISTS (SELECT 1 FROM scrape_requests WHERE ${same})
        AND (SELECT COUNT(*) FROM scrape_requests WHERE state = 'waiting') < ${JF_ASKS_WAITING} RETURNING ${JF_ASK_STAFF}`,
    ask.kind, ask.value, ask.place, full, user.email, at, repeat),
    noted(),
    // It is there already: one that repeats and is over for now is wanted now, and a repeat that was chosen counts from now on.
    stmt(db, `UPDATE scrape_requests SET repeat = COALESCE(?5, repeat), next_at = NULL,
        ${['taken_at', 'done_at', 'progress_done', 'progress_total', 'progress_at'].map((column) => `${column} = CASE WHEN state = 'taken' THEN ${column} END`).join(', ')}, state = CASE WHEN state = 'taken' THEN state ELSE 'waiting' END
      WHERE ${same} AND (state NOT IN ('waiting', 'taken') OR repeat IS NOT COALESCE(?5, repeat))`, ask.kind, ask.value, ask.place, full, repeat),
    noted(),
    stmt(db, `SELECT ${JF_ASK_STAFF} FROM scrape_requests WHERE ${same}`, ask.kind, ask.value, ask.place, full),
    stmt(db, "SELECT COUNT(*) AS n FROM scrape_requests WHERE state = 'waiting'"),
  ]);
  if (made.results?.length) return json({ ask: jfAskOut(made.results[0]) }, 201);
  if (there.results?.length) return json({ ask: jfAskOut(there.results[0]) });
  fail(409, `${waiting.results[0].n} requests are waiting already. Cancel one, or try again later.`);
}

async function jfStaffCancel(env, user, id) {
  const db = env.DB;
  const at = now();
  const [saved, , stands] = await batch(db, [
    // One that repeats can be cancelled at any time. It loses its repeat, so it never comes back and is cleared away like the others (retention.mjs).
    stmt(db, `UPDATE scrape_requests SET state = 'cancelled', done_at = ?2, repeat = NULL, next_at = NULL WHERE id = ?1 AND (state IN ('waiting', 'taken') OR repeat IS NOT NULL) RETURNING ${JF_ASK_STAFF}`, id, at),
    trackActivity(db, 'staff', user, 'Cancelled a Scrape Studio request', String(id), at, { afterWrite: true }),
    stmt(db, 'SELECT state FROM scrape_requests WHERE id = ?', id),
  ]);
  if (saved.results?.length) return json({ ask: jfAskOut(saved.results[0]) });
  if (!stands.results?.length) fail(404, 'This request was not found.');
  fail(409, 'This request is over already.');
}

// ---------- The team's list ----------
// A customer's target roles as they typed them, and the words each one needs in a job's title.
const jfRoles = (text) => String(text || '').split(/[,;|\n]+/).map((role) => role.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, JF_ROLES);
const JF_JOINING = new Set(['of', 'and', 'the', 'for', 'in', 'to', 'a', 'an', 'or', 'with', 'at', 'on', 'role', 'roles', 'job', 'jobs', '&']);
function jfRoleWords(text) {
  const roles = String(text || '').split(/[,;|/()\n]+|\s-\s/).map((role) => [...new Set(jfWords(role).trim().split(' '))].filter((word) => word && !JF_JOINING.has(word)).slice(0, JF_ROLE_WORDS));
  return roles.filter((words) => words.length).slice(0, JF_ROLES);
}
// A word is looked for at the start of a word. A short one (SDR, UX, PR) must be the whole word: PR is not "Production".
const jfNeedle = (word) => ' ' + word + (word.length < 4 ? ' ' : '');
// Where a customer lives, as a place to search in: "Dublin 8, Ireland" is Dublin.
const jfTown = (location) => String(location || '').split(/[,(/]/)[0].replace(/\s+\d+\w?$/, '').trim().slice(0, 80);

const jfOffset = (params) => {
  const offset = Number(params.get('offset') || 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) fail(422, 'offset must be a whole number.');
  return offset;
};

// One job whatever its state, with the customers who have it on their list: the address #jobs-found?job=.
async function jfStaffOne(db, id) {
  if (!/^\d{1,15}$/.test(id)) fail(422, 'Choose a valid job.');
  const { one, list } = readTogether(db);
  const [job, on] = await Promise.all([
    one(`SELECT ${JF_SELECT}, j.more_json AS more, j.closed_at AS closedAt, j.received_at AS receivedAt, (SELECT COUNT(*) FROM hiring_contacts h WHERE h.company_domain = j.company_site) AS contacts,
      (SELECT COUNT(*) FROM matches m WHERE m.url = j.url) AS onLists FROM job_finds j WHERE j.id = ?`, Number(id)),
    list(`SELECT m.id AS role, m.candidate_id AS customer, ${CUSTOMER_NAME} AS name, c.email FROM job_finds j JOIN matches m ON m.url = j.url JOIN candidates c ON c.id = m.candidate_id ${customerNameJoins('m.candidate_id')}
      WHERE j.id = ? ORDER BY m.created_at DESC LIMIT 50`, Number(id)),
  ]);
  if (!job) fail(404, 'This job is not here any more. It was deleted.');
  return json({ job: { ...jfView(job), more: jfState(job.more) }, on: on.map(({ email, ...row }) => ({ ...row, name: row.name || email })) });
}

async function jfStaffList(env, url, user) {
  const db = env.DB;
  const ask = url.searchParams;
  if (ask.has('job')) return jfStaffOne(db, ask.get('job'));
  const status = ask.get('status') || 'open';
  if (!JF_STATUSES.includes(status)) fail(422, 'Choose open, closed or dropped jobs.');
  const offset = jfOffset(ask);
  const params = [];
  const value = (one) => '?' + params.push(one); // its numbered place
  const where = [`j.status = ${value(status)}`];
  const customerId = field(ask.get('customer'), 'Customer', 200);
  let customer = null, person = null;
  if (customerId) {
    const row = await stmt(db, `SELECT c.id, c.email, p.name, s.profile_json AS profile, COALESCE(NULLIF(trim(s.profile_json ->> 'city'), ''), p.location) AS location,
        COALESCE(NULLIF(trim(s.profile_json ->> 'roles'), ''), p.target_roles) AS targetRoles FROM candidates c
      LEFT JOIN candidate_profiles p ON p.candidate_id = c.id LEFT JOIN application_permissions s ON s.candidate_id = c.id WHERE c.id = ?`, customerId).first();
    if (!row) fail(404, 'This customer was not found.');
    // What they look for is what their application service says, as for the suggestions (fitPerson). The older profile only when that is empty.
    customer = { id: row.id, name: row.name || row.email, roles: jfRoles(row.targetRoles), place: jfTown(row.location) };
    person = fitPerson({ ...fitRows(row.profile), roles: row.targetRoles }, todayInDublin());
    const roles = jfRoleWords(row.targetRoles);
    // Without a target role nothing can be compared, so nothing is offered: the page asks for one.
    where.push(roles.length ? '(' + roles.map((words) => '(' + words.map((word) => `instr(j.title_words, ${value(jfNeedle(word))}) > 0`).join(' AND ') + ')').join(' OR ') + ')' : '0');
    where.push(`NOT EXISTS (SELECT 1 FROM matches m WHERE m.url = j.url AND m.candidate_id = ${value(row.id)})`);
  }
  for (const word of jfWords(field(ask.get('q'), 'Search', 100)).trim().split(' ').filter(Boolean).slice(0, 6)) {
    const start = value(' ' + word);
    where.push(`(instr(j.title_words, ${start}) > 0 OR instr(j.more_words, ${start}) > 0)`);
  }
  // The employer by its own name, not by a word anywhere: "Meta" finds "Meta" and "Meta Ireland, Ltd." and no "Metalworks".
  const employer = field(ask.get('employer'), 'Employer', 100);
  if (employer) where.push(`(j.company = ${value(employer)} OR instr(' ' || replace(replace(lower(j.company), ',', ' '), '.', ' ') || ' ', ${value(' ' + employer.toLowerCase().replace(/[,.]/g, ' ').trim() + ' ')}) > 0)`);
  // The level the advert says, or its title when the advert does not say one.
  const level = ask.get('level');
  if (level && !JF_LEVELS.includes(level)) fail(422, 'Choose a level from the list.');
  if (level) where.push(`(j.level = ${value(level)} OR (j.level IS NULL AND EXISTS (SELECT 1 FROM json_each(${value(JSON.stringify(FIT_LEVEL_SIGNS[level].map((word) => ' ' + word + ' ')))}) w WHERE instr(j.title_words, w.value) > 0)))`);
  const asked = ask.get('ask') ? jfNumber(ask.get('ask')) : null;
  if (asked) where.push(`j.id IN (SELECT value FROM json_each((SELECT jobs_json FROM scrape_requests WHERE id = ${value(asked)})))`);
  const place = field(ask.get('place'), 'Place', 80);
  if (place) where.push(`(j.way = 'remote' OR ${searchIn('j.place', value(searchWays(place)))})`);
  const { one, list } = readTogether(db);
  const filter = where.join(' AND ');
  const at = now();
  const [jobs, total, counts, state, sources, asks, customers, closed, fresh] = await Promise.all([
    list(`SELECT ${JF_SELECT}, j.more_json AS more, j.closed_at AS closedAt, j.received_at AS receivedAt,
        (SELECT COUNT(*) FROM hiring_contacts h WHERE h.company_domain = j.company_site) AS contacts,
        (SELECT COUNT(*) FROM matches m WHERE m.url = j.url) AS onLists
      FROM job_finds j WHERE ${filter} ORDER BY j.fresh_on DESC, j.id DESC LIMIT ${JF_PAGE} OFFSET ?${params.length + 1}`, ...params, offset),
    one(`SELECT COUNT(*) AS n FROM job_finds j WHERE ${filter}`, ...params),
    one(`SELECT COALESCE(SUM(status = 'open'), 0) AS open, COALESCE(SUM(status = 'open' AND received_at >= ?1), 0) AS newToday,
        COALESCE(SUM(status = 'closed' AND closed_at >= ?2), 0) AS closedWeek FROM job_finds`, agentDayStart(), new Date(Date.parse(at) - 7 * 86400000).toISOString()),
    one('SELECT value FROM automation_state WHERE key = ?', JF_STATE),
    one("SELECT COUNT(*) AS n FROM scrape_sources WHERE state = 'on'"),
    list(JF_ASKS_LAST),
    // Whom new roles may be found for today: the service is on, a paid one covers finding jobs, and they are not leaving.
    offset ? null : list(`SELECT c.id, COALESCE(NULLIF(trim(p.name), ''), c.email) AS name, ${fitWaiting('c.id')} AS suggested FROM application_permissions s JOIN candidates c ON c.id = s.candidate_id
      LEFT JOIN candidate_profiles p ON p.candidate_id = c.id WHERE s.mode = 'active' AND EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id = c.id
        AND x.removed_at IS NULL AND x.expires_on >= ? AND x.service IN ('${AGENT_KIND_SERVICES.match.join("', '")}'))
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) ORDER BY name COLLATE NOCASE LIMIT 500`, todayInDublin()),
    offset ? null : fitClosedLately(list, at),
    user.isOwner ? list(JF_NEWS, new Date(Date.parse(at) - JF_NEWS_DAYS * 86400000).toISOString()) : null,
  ]);
  const studio = jfState(state?.value);
  // For one customer every job says what speaks against it, so nobody has to add it to find out.
  return json({ jobs: jobs.map((job) => ({ ...jfView(job), more: jfState(job.more), ...(person?.roles.length ? { against: fitJob(job, person).stop ?? null } : {}) })), total: total.n, counts, studio: { at: studio.at || null, employers: sources.n, ...(fresh ? { news: fresh.map((row) => row.name), contract: studio.contract || null, ours: JF_CONTRACT } : {}) }, asks: asks.map(jfAskOut),
    ...(customers ? { customers, closed } : {}), ...(customer ? { customer } : {}) });
}

function jfState(value) {
  try { return JSON.parse(value || '{}') || {}; } catch { return {}; }
}

// Every hiring contact, not only those of roles already sent (applydesk-contacts.mjs has those, with the drafts). People before inboxes.
async function jfStaffContacts(env, url) {
  const ask = url.searchParams;
  const offset = jfOffset(ask);
  const params = [];
  const value = (one) => '?' + params.push(one);
  const where = ['1'];
  const typed = ask.get('site') ? hcSite(hcDomain(ask.get('site'))) : '';
  if (ask.get('site') && !typed) fail(422, 'Enter the employer’s website.');
  if (typed) where.push(`company_domain = ${value(typed)}`);
  for (const word of field(ask.get('q'), 'Search', 100).split(/\s+/).filter(Boolean).slice(0, 6)) {
    where.push(searchIn("concat_ws(' ', full_name, title, company, email)", value(searchWays(word))));
  }
  const { one, list } = readTogether(env.DB);
  const [contacts, total] = await Promise.all([
    list(`SELECT id, email, full_name AS fullName, title, company, company_domain AS companyDomain, kind, verification, source, updated_at AS updatedAt FROM hiring_contacts
      WHERE ${where.join(' AND ')} ORDER BY CASE kind WHEN 'hr' THEN 0 WHEN 'talent' THEN 0 WHEN 'hiring-manager' THEN 1 WHEN 'other' THEN 2 ELSE 3 END,
        CASE verification WHEN 'printed' THEN 0 WHEN 'vendor' THEN 1 WHEN 'pattern' THEN 2 ELSE 3 END, company, email LIMIT ${JF_PAGE} OFFSET ?${params.length + 1}`, ...params, offset),
    one(`SELECT COUNT(*) AS n FROM hiring_contacts WHERE ${where.join(' AND ')}`, ...params),
  ]);
  return json({ contacts: contacts.map((contact) => ({ ...contact, kindLabel: HC_KINDS[contact.kind], verificationLabel: HC_VERIFICATION[contact.verification] })), total: total.n });
}

// The line for the owners when it stops coming (opsProblems). No key: it is switched off, not late.
function jfProblem(value, keys, at) {
  const live = keys.filter((key) => key.scope === 'scraper' && agentKeyEnds(key.createdAt) > at);
  if (!live.length) return null;
  const seen = jfState(value).at || live.map((key) => key.createdAt).sort()[0];
  if (seen >= new Date(Date.parse(at) - JF_LATE_DAYS * 86400000).toISOString()) return null;
  return ['scrape-studio:late', 'amber', 'Scrape Studio has not sent anything since ' + seen.slice(0, 10),
    'The list under Jobs found is getting old. Open Scrape Studio on the team computer and check its GradHarbour connection (docs/SCRAPE-STUDIO.md).'];
}

const jfNumber = (text) => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : fail(404, 'No request with this number.'));

// Called from agentRoute (agents.mjs) after the key is checked. null when the path is not ours.
async function scrapeStudioAgentRoute(request, env, url, agent) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/agent/jobs') {
    if (method === 'POST') return jfReceive(request, env, agent);
    if (method === 'GET') return jfAgentJobs(env, url);
    fail(405, 'Use POST to send jobs, or GET to read them.');
  }
  if (pathname === '/api/agent/scrapes') {
    if (method !== 'GET') fail(405, 'Use GET to read the requests.');
    return json({ contract: JF_CONTRACT, asks: await jfAsksFor(env.DB) });
  }
  const one = pathname.match(/^\/api\/agent\/scrapes\/([^/]+)$/);
  if (one) {
    if (method !== 'POST') fail(405, 'Use POST to say how a request went.');
    return json({ ask: await jfTell(env.DB, agent, jfNumber(one[1]), await readJson(request, 4096)) });
  }
  return null;
}

// Called from staffRoute (staff.mjs). The role check ('ops') has already happened. null when the path is not ours.
async function scrapeStudioStaffRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/jobs-found' && method === 'GET') return jfStaffList(env, url, user);
  if (pathname === '/api/staff/jobs-found/contacts' && method === 'GET') return jfStaffContacts(env, url);
  if (pathname === '/api/staff/scrapes' && method === 'GET') {
    const asks = await all(stmt(env.DB, url.searchParams.get('people') === '1' ? JF_ASKS_LAST.replace('ORDER BY', "WHERE kind = 'contacts' ORDER BY") : JF_ASKS_LAST));
    return json({ asks: asks.map(jfAskOut) });
  }
  if (pathname === '/api/staff/scrapes' && method === 'POST') {
    const answer = await jfStaffAsk(request, env, user);
    await srWake(env);
    return answer;
  }
  if (pathname === '/api/staff/scrape-sources' && method === 'GET') return srStaffSources(env, url);
  if (pathname === '/api/staff/scrape-sources' && method === 'POST') return srStaffSource(request, env, user);
  const one = pathname.match(/^\/api\/staff\/scrapes\/([^/]+)$/);
  if (one && method === 'DELETE') return jfStaffCancel(env, user, jfNumber(one[1]));
  return null;
}
