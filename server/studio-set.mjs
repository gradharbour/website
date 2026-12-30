// What Scrape Studio reads and how long it is kept: the team's settings under Operations > Jobs found > Requests (docs/SCRAPE-STUDIO.md, "What is kept").
//   POST /api/staff/scrape-keep { countries?, days?, store? } -> { keep, goes, clears }: what stands now, and how many jobs the next clearing takes away with it
// They are read with the first answer of the page (jlStart, job-list.mjs). One row of automation_state holds them:
//   { keep: ['IE', 'GB'], off: ['DE'], offAt, days: 60, store: 7, by }. off: countries that were taken off again, and when the last of them was.
const SR_KEEP = ['IE', 'GB'];  // the countries whose jobs are kept, until the team chooses others
const SR_KEEP_MOST = 12;
const SR_AGES = [7, 14, 30, 60, 90, 0], SR_AGE = 60;    // how many days ago an advert may have been posted. 0: any day
const SR_STORES = [5, 7, 14, 30, 60, 90], SR_STORE = 7; // how many days a job is kept after its employer last showed it. Fewer than 5 would empty the list every weekend
const SR_KEPT = JF_STATE + ':keep';
const SR_SPACE = 500 * 1048576; // what the database may hold on the Free plan of Cloudflare
const srCodes = (list) => (Array.isArray(list) ? [...new Set(list)].filter((code) => typeof code === 'string' && /^[A-Z]{2}$/.test(code) && jpLandOf(code)) : []);
// oldest: the first day an advert may be from, '' for any.
function srSet(value, at = Date.now()) {
  const said = jfState(value), keep = srCodes(said.keep).slice(0, SR_KEEP_MOST), days = SR_AGES.includes(said.days) ? said.days : SR_AGE;
  return { keep: keep.length ? keep : SR_KEEP, off: srCodes(said.off), offAt: said.offAt || '', days, store: SR_STORES.includes(said.store) ? said.store : SR_STORE, oldest: days ? srDays(todayInDublin(at), -days) : '', by: said.by || null };
}
const srKeptRow = (db) => stmt(db, 'SELECT value FROM automation_state WHERE key = ?', SR_KEPT), srKept = async (db, at) => srSet((await srKeptRow(db).first())?.value, at);
const srKeepOut = (row) => { const { keep, days, store, by } = srSet(row?.value); return { countries: keep, days, store, by, at: row?.at || null }; };
const SR_KEEP_ROW = 'SELECT value, updated_at AS at FROM automation_state WHERE key = ?';

// ---------- What goes at a clearing ----------
// It stands on the list of a customer: such a job stays as long as the employer shows it, however old it is, so that the team hears when it closes. Closed,
// it stays for at most SR_ROLE_DAYS more: from it the role says "Advert closed", and the emails to HR know the website of the employer.
const SR_ROLE_DAYS = 60;
const srUsed = (table) => `EXISTS (SELECT 1 FROM matches m WHERE m.url = ${table}.url AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.decision <> 'declined')`;
// The employer did not show it for the days the team chose. Or nobody wants it any more: its last day has passed, it is older than the adverts that are
// kept, or it is only in countries that were taken off after it came; then it stays only for a customer. The values are srOverAt.
const SR_OVER = `((max(COALESCE(listed_at, ''), COALESCE(checked_at, ''), received_at) < ?1 AND NOT (status = 'closed' AND closed_at >= ?6 AND ${srUsed('job_finds')})) OR (status = 'open' AND (valid_until < ?2 OR COALESCE(reposted_on, posted_on) < ?3 OR (received_at < ?4 AND country <> ''
  AND NOT EXISTS (SELECT 1 FROM json_each('["' || replace(country, ' ', '","') || '"]') c WHERE c.value NOT IN (SELECT value FROM json_each(?5))))) AND NOT ${srUsed('job_finds')}))`;
// It is cleared once a day, so what would be too old before the next time goes now.
const srGoesAt = (seen, store) => srNight(Date.parse(seen) + (store - 1) * 86400000);
const srOverAt = ({ store, oldest, off, offAt }, at) => [retentionBefore(at, store - 1), todayInDublin(Date.parse(at)), oldest, offAt, JSON.stringify(off), retentionBefore(at, SR_ROLE_DAYS - 1)];
// The next clearing after this time (retention, worker.mjs).
const srNight = (ms) => { const day = 86400000, at = 195 * 60000; return new Date((Math.floor((ms - at) / day) + 1) * day + at).toISOString(); };

// ---------- Lists that are only for one country ----------
// Most employers have one list for the whole world. Amazon and TikTok are asked country by country, so their lists come and go with the countries.
const SR_ISO = new Map(('AE ARE AR ARG AT AUT AU AUS BE BEL BG BGR BR BRA CA CAN CH CHE CL CHL CO COL CY CYP CZ CZE DE DEU DK DNK EE EST EG EGY ES ESP FI FIN FR FRA GB GBR GR GRC HR HRV HU HUN ID IDN IE IRL IL ISR IN IND IS ISL IT ITA JP JPN KE KEN KR KOR '
  + 'LT LTU LU LUX LV LVA MA MAR MT MLT MX MEX MY MYS NG NGA NL NLD NO NOR NZ NZL PH PHL PL POL PT PRT QA QAT RO ROU RS SRB SA SAU SE SWE SG SGP SI SVN SK SVK TH THA TR TUR TW TWN UA UKR US USA VN VNM ZA ZAF').match(/\w+ \w+/g).map((pair) => pair.split(' ')));
const srOwnLists = (code) => [...(SR_ISO.has(code) ? [{ board: 'amazon:' + SR_ISO.get(code), name: code === 'IE' ? 'Amazon' : `Amazon (${jpNameOf(code)})` }] : []), ...(code === 'IE' ? [{ board: 'tiktok:CT_37', name: 'TikTok' }] : [])];

async function srStaffKeep(request, env, user) {
  const db = env.DB, data = await readJson(request, 2048), at = now(), had = srSet((await stmt(db, SR_KEEP_ROW, SR_KEPT).first())?.value), news = {};
  for (const key of Object.keys(data)) if (!['countries', 'days', 'store'].includes(key)) fail(422, 'There is no setting ' + key.slice(0, 40) + '.');
  if (data.countries !== undefined) {
    const codes = srCodes(data.countries);
    if (!Array.isArray(data.countries) || data.countries.some((code) => !codes.includes(code))) fail(422, 'Choose countries from the list.');
    if (!codes.length) fail(422, 'Choose at least one country.');
    if (codes.length > SR_KEEP_MOST) fail(422, `Choose at most ${SR_KEEP_MOST} countries.`);
    const gone = had.keep.filter((code) => !codes.includes(code));
    Object.assign(news, { keep: codes, off: [...new Set([...had.off, ...gone])].filter((code) => !codes.includes(code)), ...(gone.length ? { offAt: at } : {}) });
  }
  if (data.days !== undefined) { if (!SR_AGES.includes(data.days)) fail(422, 'Choose how old an advert may be from the list.'); news.days = data.days; }
  if (data.store !== undefined) { if (!SR_STORES.includes(data.store)) fail(422, 'Choose from the list how long a job is kept.'); news.store = data.store; }
  if (!Object.keys(news).length) fail(422, 'Choose what to change.');
  const next = srSet(JSON.stringify({ ...had, ...news })), clears = srNight(Date.parse(at)), more = next.keep.filter((code) => !had.keep.includes(code)), less = had.keep.filter((code) => !next.keep.includes(code));
  const wider = more.length > 0 || (had.days !== 0 && (next.days === 0 || next.days > had.days));
  const [saved, , , , goes] = await batch(db, [
    stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = json_patch(automation_state.value, excluded.value), updated_at = excluded.updated_at RETURNING value, updated_at AS at`, SR_KEPT, JSON.stringify({ ...news, by: user.email }), at),
    trackActivity(db, 'staff', user, 'Changed what Scrape Studio reads and keeps', 'scrape-studio', at, { details: { countries: next.keep, days: next.days, store: next.store } }),
    stmt(db, `INSERT INTO scrape_sources (board, name, chosen, added_by, added_at) SELECT value ->> 'board', value ->> 'name', 1, 'Scrape Studio', ?2 FROM json_each(?1) WHERE true
      ON CONFLICT(board) DO UPDATE SET state = 'on', misses = 0, blank = 0, problem = NULL, tried_at = NULL, changed_by = ?3`, JSON.stringify(more.flatMap(srOwnLists)), at, user.email),
    stmt(db, "UPDATE scrape_sources SET state = 'off', changed_by = ?2 WHERE board IN (SELECT value FROM json_each(?1))", JSON.stringify(less.flatMap(srOwnLists).map((one) => one.board)), user.email),
    stmt(db, `SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open' AND shelf IS NULL AND ${SR_OVER}`, ...srOverAt(srSet(JSON.stringify(next), Date.parse(clears)), clears)),
    // More is wanted than before, and the readings until now left it out: no employer counts as read, or a search would say that all were read a short time ago.
    ...(wider ? [stmt(db, "UPDATE scrape_sources SET tried_at = NULL WHERE state = 'on'")] : []),
  ]);
  return json({ keep: srKeepOut(saved.results[0]), goes: goes.results[0].n, clears });
}
