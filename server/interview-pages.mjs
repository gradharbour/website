// The page to prepare an interview (table interview_pages), one for each role whose application is at the interview: likely questions, true
// examples from the customer's confirmed facts, what to ask back, and what is good to know. A teammate reads and corrects it and shows it to the
// customer. Before that, and once the application is no longer at the interview, the customer learns nothing of it.
//   GET  /api/staff/roles/:id/interview-page   the page, who shows it since when, the open order and what stopped the last one
//   POST /api/staff/roles/:id/interview-page   an order "prepare" (engine-papers.mjs). Answers like every order: { asked, refused }
//   PUT  /api/staff/roles/:id/interview-page   { version, page?, shown? }: the changed words, shown or taken back. The words of a shown page change for the customer too
// The customer reads it at /api/application-service/:id/interview-prep (application-admin.mjs), in the sheet of that application.
const INTERVIEW_PARTS = [['questions', 'Questions they may ask'], ['examples', 'Examples from your own experience'], ['ask', 'What to ask them'], ['know', 'Good to know']];
const INTERVIEW_PAGE_MAX = 6000, INTERVIEW_LINE_MAX = 600, INTERVIEW_LINES = 12;
const INTERVIEW_OVER = 'This application is not at the interview.';
// The customer reads this page, so no name of our tools stands in it.
const INTERVIEW_NO_WORDS = /\bApply ?Jet\b|\bApply ?Desk\b|\bATS ?Hound\b|\bScrape ?Studio\b/i;
// The customer sees the page of the role m (application a). One rule for their list, their page and their data.
const INTERVIEW_SHOWN = `p.match_id = m.id AND p.candidate_id = m.candidate_id AND p.shown_at IS NOT NULL AND a.status = 'interview'`;

function interviewPageOf(value) {
  if (!engineObject(value)) fail(422, 'Send the page with its four parts.');
  const page = Object.fromEntries(INTERVIEW_PARTS.map(([name, title]) => {
    const lines = (typeof value[name] === 'string' ? value[name] : '').split('\n').map((line) => engineLine(line.replace(/^\s*[-*•]\s+/, ''), INTERVIEW_LINE_MAX + 1)).filter(Boolean);
    if (lines.length > INTERVIEW_LINES) fail(422, '"' + title + '" has more than ' + INTERVIEW_LINES + ' lines.');
    if (lines.some((line) => line.length > INTERVIEW_LINE_MAX)) fail(422, 'Use up to ' + INTERVIEW_LINE_MAX + ' characters in a line of "' + title + '".');
    return [name, lines.join('\n')];
  }));
  const all = Object.values(page).join('\n'), named = INTERVIEW_NO_WORDS.exec(all);
  if (named) fail(422, 'Take out "' + named[0] + '". The customer reads this page.');
  if (all.length > INTERVIEW_PAGE_MAX) fail(422, 'Keep it to one page, up to ' + INTERVIEW_PAGE_MAX + ' characters.');
  return page;
}
const interviewReady = (page) => page.questions || page.examples || fail(422, 'Write a question or an example first.');

const INTERVIEW_ROLE = `SELECT m.id, m.candidate_id AS candidateId, m.company, m.role, m.url, a.status, a.cv_version_id AS cvId, p.page_json AS page, COALESCE(p.version, 0) AS version, p.written_at AS writtenAt,
    p.updated_by AS updatedBy, p.updated_at AS updatedAt, p.shown_by AS shownBy, p.shown_at AS shownAt, papers.source_text AS cv
  FROM matches m LEFT JOIN applications a ON a.match_id = m.id LEFT JOIN interview_pages p ON p.match_id = m.id LEFT JOIN cv_papers papers ON papers.version_id = a.cv_version_id WHERE m.id = ?1`;

async function interviewPageRead(env, id) {
  const { one } = readTogether(env.DB);
  const [row, person, order] = await Promise.all([one(INTERVIEW_ROLE, id), one(enginePeopleSql('SELECT candidate_id FROM matches WHERE id = ?2'), todayInDublin(), id),
    one(`SELECT id, message, asked_by AS askedBy, asked_at AS askedAt, CASE WHEN state IN ('waiting', 'taken') AND expires_at <= ?2 THEN 'expired' ELSE state END AS state FROM engine_orders
      WHERE kind = 'prepare' AND match_id = ?1 ORDER BY id DESC LIMIT 1`, id, now())]);
  if (!row || !person) fail(404, 'This role was not found.');
  const stop = engineStop(enginePersonOf(person)), said = order && { id: order.id, askedBy: order.askedBy, said: 'Asked ' + engineWhen(order.askedAt) };
  const { page, version, writtenAt, updatedBy, updatedAt, shownBy, shownAt } = row;
  return { row, view: { page: jsonOr(page, null), version, writtenAt, updatedBy, updatedAt, shownBy, shownAt,
    order: ['waiting', 'taken'].includes(order?.state) ? said : null,
    failed: ['failed', 'expired'].includes(order?.state) ? { ...said, message: order.message || 'Nobody took this order within a day.' } : null,
    no: stop ? ENGINE_NO[stop] : row.status === 'interview' ? null : INTERVIEW_OVER, most: INTERVIEW_PAGE_MAX } };
}

async function interviewPageSave(request, env, user, id) {
  const db = env.DB, data = await readJson(request, 65536), at = now();
  if (!Number.isInteger(data.version) || data.version < 0) fail(422, 'Send the version you saw.');
  if (data.shown !== undefined && typeof data.shown !== 'boolean') fail(422, 'Send shown as true or false.');
  const { row, view } = await interviewPageRead(env, id);
  const changed = () => fail(409, engineChangedBy(view.updatedBy ? view : null) + ' Look at the page again before you save.');
  if (view.version !== data.version) changed();
  const back = data.shown === false; // taken back at any time, also when the application is over
  if (back ? !view.shownAt : view.no) fail(409, back ? 'The customer does not see this page.' : view.no);
  const page = back ? null : interviewPageOf(data.page), shown = data.shown ?? Boolean(view.shownAt);
  if (shown) interviewReady(page);
  user.tracked = true;
  const [saved] = await batch(db, [
    back ? stmt(db, 'UPDATE interview_pages SET shown_by = NULL, shown_at = NULL, version = version + 1, updated_by = ?3, updated_at = ?4 WHERE match_id = ?1 AND version = ?2 AND shown_at IS NOT NULL RETURNING version', id, data.version, user.email, at)
      : stmt(db, `INSERT INTO interview_pages (match_id, candidate_id, page_json, version, written_at, updated_by, updated_at, shown_by, shown_at)
          SELECT m.id, m.candidate_id, ?3, ?2 + 1, ?4, ?5, ?4, CASE WHEN ?6 THEN ?5 END, CASE WHEN ?6 THEN ?4 END FROM matches m JOIN applications a ON a.match_id = m.id
          WHERE m.id = ?1 AND a.status = 'interview' AND ?2 = COALESCE((SELECT version FROM interview_pages WHERE match_id = ?1), 0)
        ON CONFLICT(match_id) DO UPDATE SET page_json = excluded.page_json, version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at,
          shown_by = CASE WHEN ?6 THEN COALESCE(interview_pages.shown_by, excluded.shown_by) END, shown_at = CASE WHEN ?6 THEN COALESCE(interview_pages.shown_at, excluded.shown_at) END
        RETURNING version`, id, data.version, JSON.stringify(page), at, user.email, shown ? 1 : 0),
    trackActivity(db, 'staff', user, back ? 'Interview page taken back from the customer' : shown ? view.shownAt ? 'Interview page changed for the customer' : 'Interview page shown to the customer' : 'Interview page saved', id, at, { candidateId: row.candidateId, afterWrite: true }),
  ]);
  if (!saved.results?.length) fail(409, 'Somebody else changed this. Look at the page again before you save.');
  return json((await interviewPageRead(env, id)).view);
}

async function interviewPageRoute(request, env, url, user) {
  const found = url.pathname.match(/^\/api\/staff\/roles\/([^/]+)\/interview-page$/);
  if (!found) return null;
  const id = decodePath(found[1]);
  if (request.method === 'GET') return json((await interviewPageRead(env, id)).view);
  if (request.method === 'PUT') return interviewPageSave(request, env, user, id);
  if (request.method !== 'POST') fail(405, 'Use GET, POST or PUT here.');
  const { row, view } = await interviewPageRead(env, id);
  if (view.shownAt) fail(409, 'The customer sees this page. Take it back first, then it can be written again.');
  // The CV that the employer has, so that every example stands in it.
  return engineOrder(null, env, user, { kind: 'prepare', customers: [row.candidateId], matchId: id }, { role: row.role, company: row.company, link: row.url, cv: row.cv || '', version: view.version });
}

// The page as the tool wrote it, in the same batch as the end of its order. Nothing a person changed after the order is written over.
const interviewPageWritten = (db, order, page, version, agent, at) => stmt(db, `INSERT INTO interview_pages (match_id, candidate_id, page_json, version, written_at, updated_at)
    SELECT m.id, m.candidate_id, ?2, ?3 + 1, ?4, ?4 FROM matches m JOIN engine_orders o ON o.match_id = m.id AND o.candidate_id = m.candidate_id WHERE o.id = ?1 AND o.taken_by = ?5 AND o.state = 'done' AND o.done_at = ?4
  ON CONFLICT(match_id) DO UPDATE SET page_json = excluded.page_json, version = excluded.version, written_at = excluded.written_at, updated_by = NULL, updated_at = excluded.updated_at
    WHERE interview_pages.version = ?3 AND interview_pages.shown_at IS NULL`, order.id, JSON.stringify(page), version, at, agent.name);
// Why the page of the tool can not be kept, or null.
async function interviewPageLate(db, order, version) {
  const row = await stmt(db, INTERVIEW_ROLE, order.matchId).first();
  return row?.status !== 'interview' ? INTERVIEW_OVER : row.version !== version ? 'Somebody changed the page while it was written, so the changed page stays.' : null;
}

// What the customer reads: a title, and one block for each part with something in it. null while there is nothing to see.
async function interviewPageText(db, user, id) {
  const row = await stmt(db, `SELECT m.company, m.role, p.page_json AS page FROM matches m JOIN applications a ON a.match_id = m.id JOIN interview_pages p ON ${INTERVIEW_SHOWN} WHERE m.id = ? AND m.candidate_id = ?`, id, user.id).first();
  if (!row) return null;
  const page = jsonOr(row.page, {});
  return ['Prepare for your interview\n' + row.role + ' at ' + row.company, ...INTERVIEW_PARTS.filter(([name]) => page[name]).map(([name, title]) => title + '\n' + page[name].split('\n').map((line) => '- ' + line).join('\n'))].join('\n\n') + '\n';
}
