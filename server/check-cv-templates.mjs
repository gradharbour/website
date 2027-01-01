import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { crc32, deflateRawSync } from 'node:zlib';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { cvStyles, layoutOf } from '../dist/staff-cv-draw.js';
import worker from '../dist/server/index.js';

// The templates of a CV (server/cv-templates.mjs, dist/staff-cv-templates.js, dist/staff-cv-read.js) and what a CV was made with: only values of the
// list, who may do what, the order in which values count, a template of another customer is refused, a CV keeps the look it was made with, the look of
// a real Word file is read in the browser without its words, and a deleted customer takes their own templates along.

const here = new URL('./', import.meta.url);
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', here);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() { return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map();
const BUCKET = { async put(key, body) { files.set(key, Buffer.from(body)); }, async get(key) { return files.has(key) ? { body: files.get(key), arrayBuffer: async () => files.get(key) } : null; }, async delete(key) { for (const one of [key].flat()) files.delete(one); } };
const env = { DB, BUCKET, MAIL: { async send() { return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32),
  GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example', GRADHARBOUR_PORTAL_VAULT_KEY: Buffer.alloc(32, 7).toString('base64') };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, bookings, nora, theo] = ['owner', 'mate', 'bookings', 'nora', 'theo'].map(person);
async function call(who, path, { method = 'GET', data, body, status = 200, headers = {} } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...who, ...headers, 'CF-Connecting-IP': '192.0.2.9', ...(data ? { 'content-type': 'application/json' } : {}) }, body: body ?? (data && JSON.stringify(data)) }), env);
  const text = await response.text(), answer = /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 300));
  return answer;
}
const put = (query, ...args) => sql.prepare(query).run(...args), one = (query, ...args) => sql.prepare(query).get(...args), at = new Date().toISOString();
put("INSERT INTO booking_access (email, enabled, updated_at, role, granted_by) VALUES ('mate@example.com', 1, ?, 'admin', 'owner@example.com')", at);
for (const [id, name] of [['nora', 'Nora Byrne'], ['theo', 'Theo Walsh']]) {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?1, ?1 || \'@example.com\', ?2)', id, at);
  put("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', 'MSc', 'Data Analyst', 'SQL', 'Full time', ?)", id, name, at);
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?1, ?1, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?2, 'owner@example.com', ?2)", id, at);
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)", id, at);
}
const PAGE = '/api/staff/cv-templates', ENGINE = (id) => '/api/staff/candidates/' + id + '/engine';
const make = (who, data, status = 201) => call(who, PAGE, { method: 'POST', data: { customer: null, values: {}, ...data }, status });
const send = (who, path, method, data, status = 200) => call(who, PAGE + path, { method, data, status });
const find = (view, id) => view.templates.find((item) => item.id === id);
const settings = async (id, change, status = 200) => call(mate, ENGINE(id), { method: 'PUT', data: { version: (await call(mate, ENGINE(id))).version, change }, status });
const key = (await call(owner, '/api/staff/agents', { method: 'POST', data: { name: 'desk-1' }, status: 201 })).key, bearer = { authorization: 'Bearer ' + key };
const tool = (id = 'nora') => call({}, '/api/agent/people/' + id, { headers: { ...bearer, 'X-Candidate-Email': id + '@example.com' } });

// ---------- The looks are those of the tool ----------
{
  const view = await call(mate, PAGE), looks = Object.fromEntries(view.looks.map((look) => [look.id, look.values]));
  const python = (await readFile(new URL('../applyjet/tools/docstyle.py', here), 'utf8')).replaceAll('\r\n', '\n').match(/^_MORE = (\{[\s\S]*?^\})/m)[1].replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/([[{:,]\s*)\.(\d)/g, '$10.$2').replace(/,(\s*\})/g, '$1');
  const own = { classic: JSON.parse(await readFile(new URL('../applyjet/config/applyjet.json', here), 'utf8')), ...JSON.parse(python) };
  own.classic = own.classic.resume ?? own.classic.parts.resume;
  for (const [id, look] of Object.entries(own)) {
    const flat = { 'resume.font': look.font, 'resume.space': look.space, 'resume.name_align': look.name_align, 'resume.heading_caps': look.heading_caps, 'resume.heading_line': look.heading_line, 'resume.color': look.color, 'resume.layout': look.layout, 'resume.color2': look.color2,
      ...Object.fromEntries(Object.entries(look.size).map(([name, value]) => ['resume.size.' + name, value])), ...Object.fromEntries(Object.entries(look.margin).map(([name, value]) => ['resume.margin.' + name, value])) };
    for (const [name, value] of Object.entries(flat)) assert.equal(looks[id][name], value, id + ': ' + name + ' is as in the tool');
  }
  assert.deepEqual(Object.keys(looks).sort(), Object.keys(own).sort());
  // The two layouts with short rows: every space, size and colour of a line is that of the tool.
  const text = (await readFile(new URL('../applyjet/tools/docstyle.py', here), 'utf8')).replaceAll('\r\n', '\n'), SPACE = { tight: .75, normal: 1, airy: 1.4 };
  for (const [name, first, look] of [['COMPANY', 'company', 'recruiter'], ['ROLE', 'role', 'gradharbour']]) {
    const tool = JSON.parse(text.match(new RegExp('^' + name + ' = (\\{[\\s\\S]*?"rule": "\\w+"\\})', 'm'))[1].replace(/#.*$/gm, '').replace(/\(([^()]*)\)/g, '[$1]').replace(/([[{:,]\s*)\.(\d)/g, '$10.$2'));
    for (const space of Object.keys(SPACE)) {
      const layout = layoutOf({ ...looks[look], 'resume.space': space }), styles = cvStyles(layout), near = (one, two, what) => assert(Math.abs(one - two) < .051, name + ' ' + space + ' ' + what + ': ' + one + ' and ' + two);
      assert.deepEqual([layout.first, layout.ink, layout.strong, layout.quiet, styles.h.under.colour], [first, tool.ink, tool.dark, tool.grey, tool.rule]);
      near(layout.line, { tight: 1, normal: 1.15, airy: 1.3 }[space] * tool.line, 'lines');
      near(layout.bulletAt + layout.bulletGap, tool.bullet[0], 'text of a bullet'); near(layout.bulletGap, tool.bullet[1], 'bullet');
      near(styles.h.track, tool.track, 'letters of a heading'); near(styles.head.size, layout.heading + tool.head, 'line under the name');
      for (const [kind, [before, after]] of Object.entries(tool.gap)) if (!['lp', 'li'].includes(kind)) { near(styles[kind].before, before * SPACE[space], kind + ' before'); near(styles[kind].after, after * SPACE[space], kind + ' after'); }
    }
  }
  console.log('Passed the looks: the website and the tool draw the same five.');
}

// ---------- Rights and values ----------
let house, private_;
{
  for (const who of [bookings, nora]) { await call(who, PAGE, { status: 403 }); await make(who, { name: 'X' }, 403); }
  for (const [values, why] of [[{ 'resume.font': 'Comic Sans MS' }, /"Font" is one of/], [{ 'schedule.max_per_run': 99 }, /./], [{ 'resume.template': 'modern' }, /./], [{ 'resume.size.body': '10' }, /"Size of the text"/], [{ 'gh.sections': ['summary'] }, /names each of these once/], [{ 'resume.limits.ats': 60 }, /./], [{ evil: '<b>' }, /./]])
    assert.match((await make(mate, { name: 'Bad', values }, 422)).error, why, JSON.stringify(values));
  for (const values of [null, [], 'x']) await make(mate, { name: 'Bad', values }, 422);
  // How it is written goes to the AI, so it is held to what every prompt is held to.
  for (const [text, why] of [['Write like Nora Byrne.', /How it is written: The name of a customer/], ['See https://example.com', /a link/], ['Ask nora@example.com', /email address/], ['Use gha_' + 'aB3'.repeat(15), /key or a password/], ['{tries} times', /filled in by nothing\.$/],
    ['a'.repeat(901), /takes up to 900 characters/]]) assert.match((await make(mate, { name: 'Bad', values: { 'gh.style': text } }, 422)).error, why, text.slice(0, 40));
  await make(mate, { name: ' ' }, 422);
  await make(mate, { name: 'classic' }, 422);
  assert.match((await make(mate, { name: 'For Nora Byrne' }, 422)).error, /name of a customer/);
  await make(mate, { name: 'Lost', customer: 'nobody' }, 404);
  assert.equal(one('SELECT COUNT(*) AS n FROM cv_templates').n, 0, 'nothing that was refused is kept');
  const made = await make(mate, { name: 'House style', values: { 'resume.font': 'Georgia', 'resume.size.name': 24, 'gh.sections': ['summary', 'experience', 'projects', 'skills', 'education', 'certifications'], 'resume.sections.projects.on': false } });
  house = made.id;
  assert.deepEqual([find(made, house).values['resume.font'], find(made, house).values['resume.size.body'], find(made, house).customer, find(made, house).uses], ['Georgia', 10.5, null, 0], 'what is not said is as in Classic');
  await make(mate, { name: 'house STYLE' }, 409);
  private_ = (await make(owner, { name: 'Nora Byrne own', customer: 'nora', values: { 'resume.font': 'Garamond', 'resume.color': '1F3864' } })).id;
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'CV template: added'").n, 2);
  assert(!JSON.stringify(sql.prepare("SELECT action, details FROM staff_activity WHERE action LIKE 'CV template%'").all()).includes('Nora Byrne own'), 'the log is kept, so it does not name a customer\'s own template');
  // Two people at once: the slower one sees what is there now.
  await send(mate, '/' + house, 'PUT', { version: 1, name: 'House style', values: { 'resume.font': 'Cambria' } });
  const slower = await send(owner, '/' + house, 'PUT', { version: 1, name: 'House style', values: {} }, 409);
  assert.equal(find(slower.current, house).values['resume.font'], 'Cambria');
  await send(owner, '/' + house, 'PUT', { version: 2, name: 'House style', values: { 'resume.font': 'Georgia', 'resume.size.name': 24, 'resume.sections.projects.on': false } });
  await send(mate, '/own-' + '0'.repeat(8) + '-0000-0000-0000-' + '0'.repeat(12), 'PUT', { version: 1, name: 'x', values: {} }, 404);
  console.log('Passed the values and the rights: only what stands in the list, no name of a customer for everybody, and the slower one is told.');
}

// ---------- The order of the values ----------
{
  const font = async (id = 'nora') => (await tool(id)).settings['resume.font'] ?? null, name = async () => (await tool()).settings['resume.size.name'] ?? null;
  assert.deepEqual([await font(), await name()], [null, null], 'the standard: the tool\'s own look decides');
  const defaults = async (customer) => call(owner, '/api/staff/engine/defaults', { method: 'PUT', data: { version: (await call(owner, '/api/staff/engine/defaults')).version, change: { customer } } });
  await defaults({ 'resume.font': 'Arial', 'resume.size.name': 18 });
  assert.deepEqual([await font(), await name()], ['Arial', 18], 'then everybody');
  const before = await tool();
  let view = await settings('nora', { settings: { 'resume.template': house } });
  assert.deepEqual([view.template.name, view.settings['resume.template'], view.own['resume.template']], ['House style', house, house]);
  let now = await tool();
  assert.deepEqual([now.settings['resume.font'], now.settings['resume.size.name'], now.settings['resume.template']], ['Georgia', 24, 'classic'], 'then the template; the tool gets finished values and no name of ours');
  assert.notEqual(now.settingsRev, before.settingsRev);
  await settings('nora', { settings: { 'resume.font': 'Verdana' } });
  assert.deepEqual([await font(), await name()], ['Verdana', 24], 'then their own single value');
  assert.equal(await font('theo'), 'Arial', 'nobody else has it');
  // Changing a template that is used reaches the tool, and only through finished values.
  now = await tool();
  await send(mate, '/' + house, 'PUT', { version: find(await call(mate, PAGE), house).version, name: 'House style', values: { 'resume.font': 'Georgia', 'resume.size.name': 26, 'resume.sections.projects.on': false } });
  assert.notEqual((await tool()).settingsRev, now.settingsRev, 'the tool reads the settings again');
  assert.equal(await name(), 26);
  await settings('nora', { clear: ['resume.font'] });
  // How it is written comes with the template and from nowhere else.
  assert.equal(now.settings['gh.style'], undefined, 'a template that says nothing about it');
  assert.match((await settings('nora', { settings: { 'gh.style': 'x' } }, 422)).error, /is not changed here/);
  await send(mate, '/' + house, 'PUT', { version: find(await call(mate, PAGE), house).version, name: 'House style', values: { 'resume.font': 'Georgia', 'resume.size.name': 26, 'resume.sections.projects.on': false, 'gh.style': 'Bullets: 4 in the newest job.\nShort words.' } });
  assert.deepEqual([(await tool()).settings['gh.style'], (await tool('theo')).settings['gh.style']], ['Bullets: 4 in the newest job.\nShort words.', undefined]);
  // One of another customer: not in their list, refused, for everybody too, and never copied.
  view = await call(mate, ENGINE('theo'));
  assert(!JSON.stringify(view).includes(private_) && !JSON.stringify(view).includes('Nora Byrne own'));
  assert.match((await settings('theo', { settings: { 'resume.template': private_ } }, 409)).error, /belongs to one customer/);
  await call(owner, '/api/staff/engine/defaults', { method: 'PUT', data: { version: (await call(owner, '/api/staff/engine/defaults')).version, change: { customer: { 'resume.template': private_ } } }, status: 422 });
  assert.equal(await font('theo'), 'Arial');
  // Archived: who uses it keeps it, nobody new chooses it. In use: not deleted.
  const version = () => one('SELECT version FROM cv_templates WHERE id = ?', house).version;
  assert.match((await send(owner, '/' + house + '/delete', 'POST', { version: version() }, 409)).error, /in use/);
  await send(mate, '/' + house + '/archive', 'POST', { version: version(), archived: true });
  assert.equal(await name(), 26, 'who uses it keeps it');
  assert.match((await settings('theo', { settings: { 'resume.template': house } }, 409)).error, /archived/);
  await send(mate, '/' + house + '/archive', 'POST', { version: version(), archived: false });
  const spare = (await make(mate, { name: 'Spare' })).id;
  assert.equal(find(await send(mate, '/' + spare + '/delete', 'POST', { version: 1 }), spare), undefined);
  console.log('Passed the order: the standard, everybody, the template, their own value. A template of another customer is refused.');
}

// ---------- What a CV was made with ----------
let cv, old;
{
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n'), url = 'https://jobs.example.com/careers/analyst-1', hex = (index) => index.toString(16).padStart(32, '0');
  const A = { candidateId: 'nora', email: 'nora@example.com' }, agent = (path, data) => call({}, path, { method: 'POST', data, headers: bearer });
  await agent('/api/agent/leases', { ...A, stage: 'find' });
  const { results } = await agent('/api/agent/sync', { schema: 'gradharbour.applydesk.push.v2', records: [{ key: hex(1), kind: 'match', ...A, company: 'Example Bank', role: 'Data Analyst', location: 'Dublin', url, reason: 'It fits.', matchedSkills: ['SQL'], confidence: 0.8 }] });
  assert.equal(results[0].state, 'created', JSON.stringify(results));
  await agent('/api/agent/leases', { ...A, stage: 'tailor' });
  const report = Buffer.from(JSON.stringify({ overall: 86, writer: { cv: 0, words: 0 } })).toString('base64url');
  const upload = (number, more = {}, body = pdf) => call({}, '/api/agent/cv', { method: 'PUT', body, status: 201, headers: { ...bearer, 'content-type': 'application/pdf', 'x-record-key': hex(number), 'x-candidate-id': 'nora', 'x-candidate-email': 'nora@example.com', 'x-job-url': url,
    'x-content-sha256': createHash('sha256').update(body).digest('hex'), 'x-ats-score': '86', 'x-ats-report': report, 'x-filename': 'nora-cv.pdf', ...more } });
  // What an employer got before the customer joined was not made with a template of ours.
  const before = await upload(3, { 'x-past-application': 'true', 'x-ats-report': '' });
  assert.equal((await call(mate, '/api/staff/cvs/' + before.id)).made, null, 'nothing is said about a CV from before');
  // A person changed its words, and the tool made the files of it.
  put("INSERT INTO engine_orders (candidate_id, kind, match_id, state, taken_by, asked_by, asked_at, taken_at, expires_at) SELECT 'nora', 'edit', id, 'taken', 'desk-1', 'mate@example.com', ?1, ?1, '2099-01-01T00:00:00.000Z' FROM matches WHERE candidate_id = 'nora'", at);
  const order = one("SELECT id FROM engine_orders WHERE kind = 'edit'").id;
  put('INSERT INTO engine_order_papers (order_id, candidate_id, ask_json) VALUES (?, \'nora\', ?)', order, JSON.stringify({ cvId: before.id }));
  const edited = await upload(4);
  assert.deepEqual([(await call(mate, '/api/staff/cvs/' + edited.id)).made.edited], [true], 'it says that a person changed its words');
  put('DELETE FROM engine_orders WHERE id = ?', order);
  const answer = await upload(2);
  cv = answer.id;
  assert.equal((await call(mate, '/api/staff/cvs/' + cv)).made.edited, undefined);
  put('DELETE FROM application_cv_versions WHERE id IN (?, ?)', before.id, edited.id);
  const { made } = await call(mate, '/api/staff/cvs/' + cv);
  assert.deepEqual([made.by, made.template, made.templateId, made.values['resume.font'], made.values['resume.size.name'], made.values['gh.style'].split('\n')[1], made.writer, made.own, made.open], ['tool', 'House style', house, 'Georgia', 26, 'Short words.', { cv: 0, words: 0 }, 0, true]);
  assert.match((await call(mate, '/api/staff/writer-rules/cv/0')).text, /\S/, 'the standard text it was written with can be read');
  // It keeps the look it was made with, whatever happens to the template.
  await send(mate, '/' + house, 'PUT', { version: one('SELECT version FROM cv_templates WHERE id = ?', house).version, name: 'New house style', values: { 'resume.font': 'Arial' } });
  const after = (await call(mate, '/api/staff/cvs/' + cv)).made;
  assert.deepEqual([after.template, after.values['resume.font']], ['House style', 'Georgia']);
  // One from before it was written down says nothing about it.
  old = 'old-cv';
  put("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) SELECT ?, 'nora', id, 'old.pdf', 10, '2026-01-01T09:00:00.000Z' FROM matches WHERE candidate_id = 'nora' LIMIT 1", old);
  assert.equal((await call(mate, '/api/staff/cvs/' + old)).made, null);
  const { file } = await call(mate, '/api/staff/candidates/nora/file');
  assert.deepEqual(file.resumes.tailored.map((item) => item.made?.template ?? null).sort(), ['House style', null].sort());
  // The customer sees none of it, on the page or in their download.
  for (const path of ['/api/progress', '/api/me/export']) {
    const response = await worker.fetch(new Request(origin + path, { headers: { origin, ...nora, 'CF-Connecting-IP': '192.0.2.10' } }), env), text = await response.text();
    if (path === '/api/progress') assert.equal(response.status, 200);
    assert(!/House style|own template|made_json|"made"|CV template|Georgia/.test(text), path + ' says nothing of the template');
  }
  console.log('Passed what a CV was made with: the texts, the template and its values as they were then, and nothing of it for the customer.');
}

// ---------- A real Word file ----------
const p = (text, { size = 21, bold = false, jc = '', extra = '', color = '' } = {}) => `<w:p><w:pPr>${extra}${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr><w:r><w:rPr>${bold ? '<w:b/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const head = (text) => p(text, { size: 26, bold: true, color: '1F3763', extra: '<w:pBdr><w:bottom w:val="single" w:sz="6"/></w:pBdr>' });
function docx({ body, font = 'Georgia', whole = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>` }) {
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', parts = [], central = [];
  let place = 0;
  for (const [name, text] of Object.entries({ '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    'word/document.xml': whole,
    'word/styles.xml': `<?xml version="1.0"?><w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>` })) {
    const raw = Buffer.from(text), packed = deflateRawSync(raw), title = Buffer.from(name), top = Buffer.alloc(30), row = Buffer.alloc(46);
    top.writeUInt32LE(0x04034b50, 0); top.writeUInt16LE(8, 8); top.writeUInt32LE(crc32(raw), 14); top.writeUInt32LE(packed.length, 18); top.writeUInt32LE(raw.length, 22); top.writeUInt16LE(title.length, 26);
    row.writeUInt32LE(0x02014b50, 0); row.writeUInt16LE(8, 10); row.writeUInt32LE(crc32(raw), 16); row.writeUInt32LE(packed.length, 20); row.writeUInt32LE(raw.length, 24); row.writeUInt16LE(title.length, 28); row.writeUInt32LE(place, 42);
    parts.push(top, title, packed); central.push(row, title); place += 30 + title.length + packed.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(3, 8); end.writeUInt16LE(3, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(place, 16);
  return Buffer.concat([...parts, list, end]);
}
const word = docx({ body: [p('Secret Person', { size: 44, bold: true, jc: 'center' }), p('Galway \u00b7 secret@example.org \u00b7 087 123 4567', { size: 19, jc: 'center' }), head('Profile'), p('A long plain sentence about the work that this person did over some years in one place.'),
  head('Work Experience'), p('Chief Secret', { size: 23, bold: true }), p('Hidden Company', { size: 20 }), p('Did a thing of some length that stands in a list of things.', { extra: '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' }), head('Education'), p('BSc of Things'), head('Skills'), p('One, two &amp; three'),
  '<w:tbl><w:tr><w:tc>' + p('In a table') + '</w:tc></w:tr></w:tbl><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:left="1134" w:right="1134" w:bottom="850"/><w:cols w:num="2"/></w:sectPr>'].join('') });

// ---------- A real PDF ----------
// Made by hand: Helvetica, a teal line under each heading, the company first with its dates on the right, bullets over two lines, one drawn as a dot.
function paper(...pages) {
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [' + pages.map((page, n) => (5 + n * 2) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>', ...pages.flatMap((page, n) => ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.3 841.9] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (6 + n * 2) + ' 0 R >>',
      '<< /Length ' + Buffer.byteLength(page, 'latin1') + ' >>\nstream\n' + page + '\nendstream'])];
  let out = '%PDF-1.4\n';
  const places = parts.map((part, n) => { const place = out.length; out += (n + 1) + ' 0 obj\n' + part + '\nendobj\n'; return place; }), start = out.length;
  out += 'xref\n0 ' + (parts.length + 1) + '\n0000000000 65535 f \n' + places.map((place) => String(place).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (parts.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}
const say = (x, y, text, size = 10, font = 'F1', color = '0 0 0') => `${color} rg BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`, title = (y, text) => say(57, y, text, 12, 'F2', '0.082 0.486 0.557') + `\n0.082 0.486 0.557 rg 57 ${y - 4} 481 0.7 re f`;
const BULLET = '\u0095'; // in the letters of Windows
const liked = paper([say(57, 780, 'Secret Person', 24, 'F2'), say(57, 762, 'Galway | secret@example.org | 087 123 4567', 9), title(735, 'PROFILE'), say(57, 718, 'Ships reports that people read. Knows retail and transport from four years of work in both of them.'),
  title(690, 'WORK EXPERIENCE'), say(57, 672, 'Hidden Company Ltd', 10.5, 'F2', '0.42 0.13 0.75'), say(470, 672, '2022 - 2026', 10), say(57, 659, 'Data Analyst', 10),
  say(62, 645, BULLET), say(75, 645, 'Cut the month end from 3 days to 1 with a report that the whole finance team now opens on the first'), say(75, 633, 'morning of the month.'), say(62, 619, BULLET), say(75, 619, 'Built 14 dashboards for the shops.'),
  '0 0 0 rg 63 608 3 3 re f', say(75, 606, 'Trained 5 new people in the tool.'), say(57, 588, 'Hidden Transport', 10.5, 'F2', '0.42 0.13 0.75'), say(470, 588, '2020 - 2022', 10), say(57, 575, 'Junior Analyst', 10), say(62, 561, BULLET), say(75, 561, 'Checked timetables against ticket data.'),
  title(530, 'SKILLS'), say(57, 513, 'Tools:', 10, 'F2'), say(90, 513, 'Excel, SQL, Power BI, Python'), say(57, 500, 'Work:', 10, 'F2'), say(90, 500, 'reports, forecasts, stock')].join('\n'), [title(780, 'EDUCATION'), say(57, 763, 'BSc of Things, 2020')].join('\n'));

// ---------- Files that are broken, on purpose or not ----------
{
  const { readLook } = await import('../dist/staff-cv-read.js'), { catalogue } = await call(mate, PAGE), read = (bytes) => readLook(new File([bytes], 'cv.docx'), catalogue);
  await assert.rejects(read(Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(3000)])), /has a password or is an old Word file/, 'a file with a password is a Word file, and the page says what to do');
  await assert.rejects(read(docx({ body: p('x'.repeat(13 * 1024 * 1024)) })), /holds too much/, 'a small file that is huge when it is unpacked');
  await assert.rejects(read(docx({ body: '<w:sdt>'.repeat(60000) + p('Name') + '</w:sdt>'.repeat(60000) })), /The file is damaged/, 'words for a person, not those of the browser');
  // A few hundred bytes that unpack to many beginnings without an end held the page for many seconds.
  for (const [name, piece] of [['a tag', '<a '], ['a quote', '<a b="'], ['a comment', '<!--'], ['a declaration', '<!x '], ['a long name', 'a'], ['a long value', '<a ' + 'b'.repeat(50000)]]) {
    const start = performance.now();
    await read(docx({ whole: '<w:document><w:body>' + p('Name') + '</w:body></w:document>' + (name === 'a long name' ? '<' : '') + piece.repeat(name === 'a long value' ? 20 : 250000) })).catch(() => {});
    assert(performance.now() - start < 4000, name + ' that never ends took ' + Math.round(performance.now() - start) + ' ms');
  }
  const moved = { slice: () => { throw Object.assign(new Error('x'), { name: 'NotReadableError' }); } };
  await assert.rejects(readLook(moved, []), /changed or moved while it was read\. Choose it once more/);
  console.log('Passed the broken files: each one is refused in plain words, and none holds the page.');
}

const browser = await openBrowser('cv-templates', { worker, env, people: { owner, mate } });
if (!browser) console.log('Skipped the pages: no Chrome on this computer.');
else {
  try {
    for (const [size, shape] of Object.entries({ desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 }, 'phone sideways': { width: 844, height: 390 }, 'tablet sideways': { width: 1024, height: 768 } })) {
      const small = size === 'phone', title = 'From Word ' + size, count = one('SELECT COUNT(*) AS n FROM cv_templates').n;
      const page = await browser.open('mate', '/staff#control?view=rules&page=templates', shape);
      if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1");
      const fits = async (what) => {
        assert.deepEqual(await page.run("[document.documentElement, ...document.querySelectorAll('dialog[open], dialog[open] .cd-ws-body')].filter((box) => box.scrollWidth > box.clientWidth + 1).map((box) => box.className)"), [], what + ': no wider than the page');
        if (small) assert.deepEqual(await page.run("[...document.querySelectorAll('.cvt :is(button, select, input), .cvt-dialog :is(button, select, input:not([type=checkbox], .cvt-file), summary), .cvs :is(button, select, input, summary)')].filter((item) => item.checkVisibility() && item.getBoundingClientRect().height < 43.5).map((item) => item.textContent.slice(0, 40))"), [], what + ': everything to press is 44 points high');
      };
      await page.sees('.cvt', 'Looks of the tool');
      await fits('the list');
      await page.click('.cvt button', 'New template');
      await page.sees('.cvt-dialog .cvt-sheet');
      // Not a Word file, then a damaged one, then the real one.
      await page.upload('.cvt-file', 'note.docx', Buffer.from('just some words that are no zip at all'));
      await page.sees('.cvt-word', 'This is not a Word file');
      await page.upload('.cvt-file', 'broken.pdf', Buffer.from('%PDF-1.4 and then nothing'));
      await page.sees('.cvt-word', 'This PDF could not be read.');
      await page.upload('.cvt-file', 'scan.pdf', paper('0 0 0.5 rg 50 50 400 600 re f'));
      await page.sees('.cvt-word', 'A picture of a CV cannot be read.');
      // A file window that is closed without a file says "cancel" too. This window stays open.
      await page.run("document.querySelector('.cvt-file').dispatchEvent(new Event('cancel', { bubbles: true })); 1");
      assert.equal(await page.run("Boolean(document.querySelector('.cvt-dialog[open]'))"), true, 'the window stays');
      await page.upload('.cvt-file', 'big.docx', Buffer.alloc(2 * 1024 * 1024 + 1));
      await page.sees('.cvt-word', 'larger than 2 MB');
      const asked = page.requests.length;
      await page.upload('.cvt-file', 'cv.docx', word);
      await page.sees('.cvt-word', 'Taken from the file');
      const told = await page.text('.cvt-word');
      for (const words of ['Two columns', 'Tables', 'Font: Georgia', 'Size of the text: 10.5 pt', 'Size of the name: 22 pt', 'Margin left and right: 2 cm', 'Colour of the headings: Dark blue', 'Headings in capitals: Off', 'Order of the sections: Summary, Experience, Education, Skills', 'Name of "Summary": Profile']) assert(told.includes(words), words + ' in ' + told);
      const style = () => page.run("document.querySelector('.cvt-form textarea').value"), nobody = async () => assert(!/Secret|Hidden|Galway|secret@/.test(await page.run("document.body.innerText + [...document.querySelectorAll('textarea')].map((box) => box.value)")), 'no word of the person stands on the page');
      assert.equal(await style(), 'Summary: 1 sentence, 17 words together, without "I".\nSkills: one list of about 3, without groups.\nThe jobs are told in sentences, not in bullets.');
      await nobody();
      // The same with a PDF, and only one half of it.
      await page.upload('.cvt-file', 'cv.pdf', liked);
      await page.sees('.cvt-word', 'Font: Helvetica');
      const print = await page.text('.cvt-word');
      for (const words of ['Paper: A4', 'Margin left and right: 2 cm', 'Size of the name: 24 pt', 'Size of the contact line: 9 pt', 'First line of a job: Company and dates', 'Spacing: Normal', 'Colour of the companies: Purple', 'Headings in capitals: On', 'Line under headings: On', 'Colour of the headings: Teal',
        'Order of the sections: Summary, Experience, Skills, Education']) assert(print.includes(words), size + ': ' + words + ' in ' + print);
      assert.equal(await style(), ['Length: 2 pages.', 'Summary: 2 sentences, 18 words together, without "I".', 'Skills: 2 named groups with about 4 skills each.', 'Bullets: 3 in the newest job, about 1 in each earlier one.',
        'A bullet has mostly 5 to 7 words and ends with a full stop.', 'About 8 of 10 bullets have a number, and 5 of 10 bring it in the first five words.', 'A bullet begins with the verb.'].join('\n'));
      await nobody();
      const font = () => page.run("getComputedStyle(document.querySelector('.cvt-page').shadowRoot.querySelector('.name')).fontFamily");
      assert.match(await font(), /Helvetica/);
      await page.click('.cvt-word label', 'Its look');
      assert.match(await font(), /Georgia/, 'the look from before, and how it is written stays');
      assert.match(await style(), /2 pages/);
      await page.click('.cvt-word label', 'How it is written');
      assert.match(await style(), /^Summary: 1 sentence/);
      await page.upload('.cvt-file', 'cv.docx', word);
      await page.sees('.cvt-word', 'Font: Georgia');
      await page.run("(() => { const box = document.querySelector('.cvt-form textarea'); box.value += '\\nShort and plain words.'; box.dispatchEvent(new Event('input', { bubbles: true })); })()");
      assert.deepEqual(page.requests.slice(asked).filter((line) => !/^GET \/api\/(live|staff\/(progress|live|news|notices|presence))/.test(line) && !/^GET /.test(line)), [], 'the file goes nowhere');
      await fits('the form');
      // Without a name nothing is saved. A changed value shows on the page beside it.
      await page.click('.cvt-dialog button', 'Save the template');
      await page.sees('.cvt-dialog .cd-said', 'Give the template a name.');
      await page.type('.cvt-form input[type="text"]', title);
      await page.pick('.cvt-form [data-setting="resume.size.name"] select', '4');
      assert.equal(await page.run("getComputedStyle(document.querySelector('.cvt-page').shadowRoot.querySelector('.name')).fontSize"), '24px', '18 points');
      await page.click('.cvt-dialog button', 'Save the template');
      await page.gone('.cvt-dialog');
      await page.sees('.cvt [data-template]', title);
      const saved = one('SELECT * FROM cv_templates WHERE name = ?', title), values = JSON.parse(saved.values_json);
      assert.match(values['gh.style'], /Summary: 1 sentence[\s\S]*\nShort and plain words\.$/);
      assert.match(await page.text('.cvt [data-template="' + saved.id + '"]'), /Look and how it is written/);
      assert.equal(one('SELECT COUNT(*) AS n FROM cv_templates').n, count + 1);
      assert.deepEqual([values['resume.font'], values['resume.size.name'], values['resume.name_align'], values['resume.sections.summary.l'], values['gh.sections'].slice(0, 4)], ['Georgia', 18, 'center', 'Profile', ['summary', 'experience', 'education', 'skills']]);
      assert(!/Secret|Hidden|Galway/.test(JSON.stringify(saved)));
      // Escape asks when something was changed, and closes nothing else.
      await page.click('.cvt [data-template] button[aria-label^="Change"]');
      await page.sees('.cvt-dialog .cvt-sheet');
      await page.press('Escape');
      await page.gone('.cvt-dialog');
      assert.deepEqual(page.problems, []);
      await page.close();

      // The tab CVs: the template of the customer, and what a CV was made with.
      const tab = await browser.open('mate', '/staff#customers?customer=nora&tab=resume', shape);
      await tab.sees('.cvs-template:not([inert]) select');
      const pick = await tab.run("[...document.querySelector('.cvs-template select').options].map((option) => option.text)");
      assert(pick.includes(title) && pick.includes('Nora Byrne own') && pick.includes('Modern') && /^As for everybody \(/.test(pick[0]), pick.join(', '));
      await tab.pick('.cvs-template select', saved.id);
      await tab.sees('.cvs-template .cd-said', 'The next CV has this template.');
      assert.equal(JSON.parse(one("SELECT settings_json AS json FROM engine_settings WHERE candidate_id = 'nora'").json)['resume.template'], saved.id);
      await tab.sees('.cvs-list', 'Template: House style');
      await tab.click('.cvs-list [data-cv="' + cv + '"]');
      await tab.sees('.cvs-open .cvp-made', 'Standard text');
      await tab.click('.cvs-open .cvp-made button', 'House style');
      await tab.sees('.cvt-dialog', 'The values this CV was made with.');
      await tab.sees('.cvt-dialog .cd-facts', 'Georgia');
      await tab.press('Escape');
      await tab.gone('.cvt-dialog');
      await tab.click('.cvs-open .cvp-made button', 'Standard text');
      await tab.sees('.cvt-dialog .wr-lines li');
      await tab.press('Escape');
      await tab.gone('.cvt-dialog');
      assert.equal(await tab.run("document.querySelectorAll('.cd-ws[open] .cvs-open .cvp').length"), 1, 'the window under it stays as it was');
      if (small) { await tab.click('.cvs-back'); await tab.sees('.cvs-list'); }
      await tab.click('.cvs-list [data-cv="' + old + '"]');
      await tab.sees('.cvs-open .cvp-made', 'Not written down');
      if (small) { await tab.click('.cvs-back'); await tab.sees('.cvs-template'); }
      // A new one for this customer is used at once.
      await tab.click('.cvs-template button', 'New template for this customer');
      await tab.sees('.cvt-dialog', 'For Nora Byrne only.');
      await tab.type('.cvt-form input[type="text"]', 'Quiet ' + size);
      await tab.click('.cvt-dialog button', 'Save and use it');
      await tab.gone('.cvt-dialog');
      await tab.sees('.cvs-template .cd-said', 'The next CV has this template.');
      const fresh = one('SELECT id, candidate_id AS customer FROM cv_templates WHERE name = ?', 'Quiet ' + size);
      assert.deepEqual([fresh.customer, JSON.parse(one("SELECT settings_json AS json FROM engine_settings WHERE candidate_id = 'nora'").json)['resume.template']], ['nora', fresh.id]);
      assert.deepEqual(tab.problems.filter((line) => !/404/.test(line)), []);
      await tab.close();
      console.log('Passed ' + size + ': the look of a Word file without its words, the dropdown, a new template for one customer, and what a CV was made with.');
    }
  } finally { await browser.close(); }
}

// ---------- The export, and a deleted customer ----------
{
  const { sheets: [sheet] } = await call(owner, '/api/staff/crm/export?sheet=CV%20templates');
  const mine = sheet.rows.find((row) => row[1] === 'Nora Byrne own');
  assert.deepEqual([mine[2], mine[3], /Font: Garamond\n/.test(mine[4]), /Colour of the headings: Dark blue/.test(mine[4])], ['Nora Byrne', 'nora@example.com', true, true]);
  assert.equal(sheet.rows.find((row) => row[1] === 'New house style')[2], 'Everybody');
  const everybody = one('SELECT COUNT(*) AS n FROM cv_templates WHERE candidate_id IS NULL').n;
  await call(owner, PAGE, { method: 'POST', data: { name: 'Theo own', customer: 'theo', values: {} }, status: 201 });
  await call(nora, '/api/application-service/deletion', { method: 'POST', data: { confirm: true }, status: 202 });
  await make(mate, { name: 'Too late', customer: 'nora' }, 409);
  await call(owner, '/api/staff/application-service/deletion', { method: 'POST', data: { candidateId: 'nora', confirm: true, email: 'nora@example.com' } });
  assert.equal(one("SELECT COUNT(*) AS n FROM candidates WHERE id = 'nora'").n, 0);
  assert.deepEqual([one("SELECT COUNT(*) AS n FROM cv_templates WHERE candidate_id = 'theo'").n, one('SELECT COUNT(*) AS n FROM cv_templates WHERE candidate_id IS NULL').n, one('SELECT COUNT(*) AS n FROM cv_templates').n], [1, everybody, everybody + 1], 'only theirs are gone');
  assert(!JSON.stringify(sql.prepare('SELECT * FROM staff_activity').all()).includes('Nora Byrne'), 'the log does not name them');
  console.log('Passed the export and the deletion: a deleted customer takes their own templates along, and those for everybody stay.');
}
