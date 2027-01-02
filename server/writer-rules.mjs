// Operations > Control > CV and prompts > Prompts: the rules that the AI writes by, one text each for reading an advert, the CV, the letter, the human
// wording and the questions in employers' forms. An admin edits a draft, an owner publishes it. Every version keeps who, when and what changed, as the knowledge library does.
// The standard text has one source, the tool's own files (applyjet/gradharbour/rules/writer/); the build puts it here as WRITER_STANDARD.
//   GET  /api/staff/writer-rules                       the texts, their drafts, their versions and the locked rules behind each
//   GET  /api/staff/writer-rules/:kind/:number         the text of one version
//   PUT  /api/staff/writer-rules/:kind                 { version, text }: the draft. The text that counts already, or null: no draft
//   POST /api/staff/writer-rules/:kind/publish         { version, note }: the draft counts from the next run
//   POST /api/staff/writer-rules/:kind/again           { version, number }: an earlier version counts again, 0 is the standard
// The tool gets what is published with the customer's settings (agentPersonContext, agents.mjs) and puts the three locked rules behind it. The text for forms
// goes with the questions instead (formAiPage, form-ai.mjs). more: it stands in writer_texts (0070), because the kinds of writer_rules are a closed list. The
// checks of a CV and the lowest score stand in the tool's code, so no text goes round them (gradharbour/truth.py, test_no_way_round).
const WRITER_KINDS = {
  advert: { label: 'Reading an advert', words: { lowest_score: 'Lowest fit', letter_rule: 'Cover letters' } },
  cv: { label: 'CV', words: { title_rule: 'Job titles', length: 'Length', summary_words: 'Summary', headline_rule: 'Headline', skill_groups: 'Skill groups', skills_in_group: 'the most skills in a group', bullets_now: 'Bullets, the job now',
    bullets_before: 'Bullets, earlier jobs', keyword_share: 'the share of the advert\'s words', tries: 'how often a CV is tried' } },
  letter: { label: 'Letter', words: { letter_mode: 'Cover letters', letter_words: 'how many words a letter has' } },
  words: { label: 'Human wording', words: { never_words: 'the words that sound like a machine' } },
  form: { label: 'Answers in forms', words: { answer_words: 'how many words an answer in sentences has' }, more: true, locked: 'locked-form' },
};
const writerTable = (kind) => (WRITER_KINDS[kind].more ? 'writer_texts' : 'writer_rules');
const WRITER_MOST = 8000, WRITER_VERSIONS = 20;
const writerText = (value) => String(value).replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd()).join('\n').trim();
const writerStandard = (kind) => WRITER_STANDARD[kind];
const WRITER_SECRET = /gha_[\w-]{10,}|\b(?:sk|pk|rk|ghp|gho|xox[abp]|AKIA|AIza)[-_\w]{16,}|\bBearer\s+\S{16,}|-----BEGIN|\b(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{32,}/;
// A command, a link or code: the writer follows rules, and a rule never tells it to run or open something.
const WRITER_COMMAND = /```|\$\(|\$\{|&&|\|\||https?:|www\.|<\/?[a-z!]|\brm\s+-|\b(?:python3?|py|node|npm|npx|pip|git|curl|wget|bash|sh|zsh|powershell|cmd|sudo|chmod|del)(?:\.exe)?\s+(?:-|\S*[\\/]|\S+\.\w{1,4}\b)/i;

// Why a text cannot be a rule, or null. The customer's names are asked for in one call. kind: null for the note of a template on how a CV is written (cv-templates.mjs).
async function writerProblem(db, kind, text, most = WRITER_MOST) {
  if (!text) return 'Write the text first.';
  if (text.length > most) return 'The text has ' + text.length + ' characters, and at most ' + most + ' are possible.';
  if (/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]|\p{Cs}|[\u{e0000}-\u{e007f}]/u.test(text)) return 'The text has a character that nobody can see. Type the line again.';
  if (WRITER_SECRET.test(text)) return 'This looks like a key or a password. It cannot stand in a rule.';
  if (WRITER_COMMAND.test(text)) return 'A command, a link or code cannot stand in a rule. Say in words what the writer should do.';
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) return 'An email address cannot stand in a rule. A rule is for every customer.';
  const words = kind ? WRITER_KINDS[kind].words : {}, strange = [...text.matchAll(/\{([^{}\n]*)\}/g)].map((match) => match[1]).find((word) => !Object.hasOwn(words, word));
  if (strange !== undefined) return '{' + strange.slice(0, 40) + '} is filled in by nothing.' + (kind ? ' In this text these are: ' + Object.keys(words).map((word) => '{' + word + '}').join(', ') + '.' : '');
  return await writerNamesCustomer(db, text) ? 'The name of a customer stands in the text. A rule is for every customer: use "Notes for the writer" in their settings.' : null;
}
// Whether the whole name of a customer stands in a text that is for everybody.
const writerNamesCustomer = (db, text) => stmt(db, `SELECT 1 AS yes FROM (SELECT ${CUSTOMER_NAME} AS name FROM candidates c ${CUSTOMER_NAME_JOINS})
    WHERE length(trim(name)) >= 5 AND instr(trim(name), ' ') > 0 AND instr(' ' || ?1 || ' ', lower(trim(name))) > 0 LIMIT 1`, text.toLowerCase().replace(/\s+/g, ' ')).first();

async function writerRulesView(db) {
  const [rows, versions] = (await batch(db, [stmt(db, 'SELECT * FROM writer_rules UNION ALL SELECT * FROM writer_texts'),
    stmt(db, `SELECT kind, number, action, note, actor, at FROM (SELECT *, row_number() OVER (PARTITION BY kind ORDER BY number DESC) AS place FROM (SELECT * FROM writer_rules_versions UNION ALL SELECT * FROM writer_texts_versions))
      WHERE place <= ?1 ORDER BY number DESC`, WRITER_VERSIONS)]))
    .map((result) => result.results || []);
  return { most: WRITER_MOST, kinds: Object.entries(WRITER_KINDS).map(([id, { label, words, locked = 'locked' }]) => {
    const row = rows.find((one) => one.kind === id);
    return { id, label, words, locked: writerStandard(locked).split('\n').map((line) => line.replace(/^- /, '')), text: row?.text ?? writerStandard(id), standard: !row?.text, number: row?.number ?? 0, version: row?.version ?? 0, draft: row?.draft ?? null, draftBy: row?.draft_by ?? null, draftAt: row?.draft_at ?? null,
      versions: versions.filter((one) => one.kind === id).map(({ kind, ...one }) => one) };
  }) };
}

// What the tool gets: only a text that an owner published. The key is not there when the standard counts.
const writerRulesOf = (rows) => Object.fromEntries(rows.map((row) => [row.kind, { number: row.number, text: row.text }]));
const WRITER_RULES_SQL = 'SELECT kind, number, text FROM writer_rules WHERE text IS NOT NULL';
// The text that counts for the questions in forms, or null for the standard, which the tool has itself.
const WRITER_FORM_SQL = "(SELECT text FROM writer_texts WHERE kind = 'form')";

async function writerRulesRoute(request, env, url, user) {
  const match = /^\/api\/staff\/writer-rules(?:\/([a-z]+)(?:\/(publish|again|\d{1,6}))?)?$/.exec(url.pathname);
  if (!match) return null;
  const { DB: db } = env, { method } = request, [, kind, what] = match;
  if (!kind) return method === 'GET' ? json(await writerRulesView(db)) : fail(405, 'Use GET to read the writer’s rules.');
  if (!Object.hasOwn(WRITER_KINDS, kind)) fail(404, 'There is no such text.');
  const table = writerTable(kind);
  if (/^\d+$/.test(what || '')) {
    if (method !== 'GET') fail(405, 'Use GET to read a version.');
    // 0 is the standard, as in the number a CV keeps.
    const row = Number(what) ? await stmt(db, `SELECT text FROM ${table}_versions WHERE kind = ?1 AND number = ?2`, kind, Number(what)).first() : { text: null };
    return row ? json({ kind, number: Number(what), text: row.text ?? writerStandard(kind) }) : fail(404, 'That version was not found.');
  }
  if (method !== (what ? 'POST' : 'PUT')) fail(405, 'Use PUT for a draft and POST to publish.');
  const data = await readJson(request, 40000), at = now();
  const row = await stmt(db, `SELECT * FROM ${table} WHERE kind = ?`, kind).first();
  const stale = async () => json({ error: 'Somebody else changed this text. You see their version now.', current: await writerRulesView(db) }, 409);
  if (!Number.isSafeInteger(data.version)) fail(422, 'Send the version you last saw.');
  if (data.version !== (row?.version ?? 0)) return stale();
  const log = (action, details) => auditStaff(db, user, 'Writer’s rules: ' + action, kind, at, true, details);
  const label = WRITER_KINDS[kind].label;

  if (!what) {
    if (data.text !== null && typeof data.text !== 'string') fail(422, 'Send the text.');
    const text = data.text === null ? null : writerText(data.text), none = text === null || text === (row?.text ?? writerStandard(kind));
    const problem = none ? null : await writerProblem(db, kind, text);
    if (problem) fail(422, problem);
    if (none && !row?.draft) return json(await writerRulesView(db));
    const [saved] = await batch(db, [stmt(db, `INSERT INTO ${table} (kind, draft, draft_by, draft_at, version, updated_by, updated_at) SELECT ?1, ?2, ?3, ?4, 1, ?3, ?4 WHERE ?5 = 0 OR EXISTS (SELECT 1 FROM ${table} WHERE kind = ?1)
      ON CONFLICT(kind) DO UPDATE SET draft = ?2, draft_by = CASE WHEN ?2 IS NULL THEN NULL ELSE ?3 END, draft_at = CASE WHEN ?2 IS NULL THEN NULL ELSE ?4 END, version = version + 1, updated_by = ?3, updated_at = ?4 WHERE version = ?5 RETURNING kind`,
      kind, none ? null : text, user.email, at, data.version), log(none ? 'draft thrown away' : 'draft saved', { text: label })]);
    return saved.results?.length ? json(await writerRulesView(db)) : stale();
  }

  let text, note, action = what;
  if (what === 'publish') {
    if (!row?.draft) fail(409, 'There is no draft to publish.');
    note = field(data.note, 'What changed', 200, true);
    text = row.draft;
  } else {
    if (!Number.isSafeInteger(data.number) || data.number < 0) fail(422, 'Choose a version.');
    const old = data.number ? await stmt(db, `SELECT text FROM ${table}_versions WHERE kind = ?1 AND number = ?2`, kind, data.number).first() : { text: null };
    if (!old) fail(404, 'That version was not found.');
    if (old.text === (row?.text ?? null)) fail(409, 'This text counts already.');
    text = old.text;
    note = text === null ? 'Back to the standard' : 'Back to version ' + data.number;
    if (text === null) action = 'standard';
  }
  // A name may be new since the draft was saved, or since an old version counted.
  const problem = text === null ? null : await writerProblem(db, kind, text);
  if (problem) fail(422, problem);
  const number = row.number + 1;
  // The text and its version go together, and only when nobody was first.
  const written = await batch(db, [
    stmt(db, `UPDATE ${table} SET text = ?2, number = ?3, version = version + 1, updated_by = ?4, updated_at = ?5${what === 'publish' ? ', draft = NULL, draft_by = NULL, draft_at = NULL' : ''}
      WHERE kind = ?1 AND version = ?6 RETURNING kind`, kind, text, number, user.email, at, data.version),
    log({ publish: 'published', again: 'earlier version used again', standard: 'back to the standard' }[action], { text: label, number, note }),
    stmt(db, `INSERT INTO ${table}_versions (kind, number, action, text, note, actor, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
      WHERE EXISTS (SELECT 1 FROM ${table} WHERE kind = ?1 AND number = ?2 AND version = ?8)`, kind, number, action, text, note, user.email, at, data.version + 1),
  ]).catch((error) => {
    // Two at the same moment: the slower one meets the version the other one made, and nothing of theirs is kept.
    if (/UNIQUE constraint failed/i.test(String(error?.message || ''))) return [{}];
    throw error;
  });
  return written[0].results?.length ? json(await writerRulesView(db)) : stale();
}
