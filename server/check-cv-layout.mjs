import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { CV_FIELDS, CV_FONTS, cvDraw, layoutClean, layoutOf } from '../dist/staff-cv-draw.js';
import worker from '../dist/server/index.js';

// "Layout" of a tailored CV (server/cv-layout.mjs, server/cv-files.mjs, dist/staff-cv-draw.js, dist/staff-cv-layout.js): only values inside their bounds, who
// may do it, the four kinds of file with the same words, a new version that keeps the words, the score and the letter, and the window in a real Chrome,
// whose pages break where those of the printed PDF break. Every person and employer here is made up.

const here = new URL('./', import.meta.url);
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
sql.limits.compoundSelect = 5; // as in D1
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
const BUCKET = { async put(key, body) { files.set(key, Buffer.from(body)); }, async get(key) { return files.has(key) ? { body: files.get(key), size: files.get(key).length, arrayBuffer: async () => { const file = files.get(key); return file.buffer.slice(file.byteOffset, file.byteOffset + file.length); } } : null; },
  async delete(key) { for (const one of [key].flat()) files.delete(one); } };
const env = { DB, BUCKET, MAIL: { async send() { return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32),
  GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example', GRADHARBOUR_PORTAL_VAULT_KEY: Buffer.alloc(32, 7).toString('base64') };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, bookings, sender, nora, theo] = ['owner', 'mate', 'bookings', 'sender', 'nora', 'theo'].map(person);
async function call(who, path, { method = 'GET', data, status = 200 } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...who, 'CF-Connecting-IP': '192.0.2.9', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }), env);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, status, method + ' ' + path + ' ' + bytes.subarray(0, 300).toString());
  return /application\/json/.test(response.headers.get('content-type') || '') ? JSON.parse(bytes.toString()) : { bytes, headers: response.headers };
}
const put = (query, ...args) => sql.prepare(query).run(...args), one = (query, ...args) => sql.prepare(query).get(...args), minutes = (count) => new Date(Date.now() + count * 60000).toISOString(), at = minutes(-900);
for (const [email, role] of [['mate@example.com', 'admin'], ['sender@example.com', 'applications']]) await call(owner, '/api/staff/access', { method: 'PUT', data: { email, role, enabled: true } });
for (const [id, name] of [['nora', 'Nora O\'Byrne-Müller'], ['theo', 'Theo Walsh']]) {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?1, ?1 || \'@example.com\', ?2)', id, at);
  put("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', 'MSc', 'Data Analyst', 'SQL', 'Full time', ?)", id, name, at);
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?1, ?1, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?2, 'owner@example.com', ?2)", id, at);
  put('INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, \'active\', 1, \'cv\', ?, ?)', id, JSON.stringify({ city: 'Limerick, Ireland', phone: '+353 85 000 0000' }), at);
}

// ---------- A CV with every kind of line, and signs that each kind of file writes in its own way ----------
const JOB = (title, place, lines) => `**${title}**\n${place}\n${lines.map((line) => '- ' + line).join('\n')}`;
const SOURCE = `Headline: Data Analyst | SQL, Python & Power BI

## Professional Summary
Data analyst with 4 years of experience in retail and energy. Built **Power BI** dashboards for 40+ store managers and cut the monthly report from 3 days to 4 hours. Holds a Stamp 1G visa.

## Key Skills
**Data:** SQL, Python (pandas), Excel, dbt, C#, R&D reports
**Reporting:** Power BI, Tableau, Looker Studio
**Working with people:** stakeholder meetings, workshops, clear wri\u00adting

## Professional Experience
${[JOB('Data Analyst', 'Northwind Foods Ltd | Limerick, Ireland | Mar 2023 - Present', ['Built 12 Power BI dashboards on 3 years of sales data, used every week by 40+ store managers.', 'Cut the monthly stock report from 3 days to 4 hours with a SQL and Python job that runs by itself.',
    'Found €180,000 of slow stock a year & agreed new order levels with 6 buyers; "dead stock" fell by 14%.', 'Named the tables sales_{year} & ran <checks> on 100% of them, ~2 hours a week, cost $0 \\ no ^errors^.', 'Taught 25 colleagues to read and question a chart in five workshops.']),
  JOB('Junior Data Analyst', 'Bluewave Energy | Cork, Ireland | Sep 2021 - Feb 2023', ['Checked meter data of 90,000 homes each month and fixed the 3 most common errors at their source.', 'Wrote the SQL behind the weekly churn report and explained it to the sales team.', 'Moved 60 Excel files into one database with a clear owner for each table.']),
  JOB('Customer Support Agent', 'Harbour Telecom | Cork, Ireland | Jun 2019 - Aug 2021', ['Answered 45 calls a day with 94% customer satisfaction.', 'Kept a list of the reasons for calls; two of them were solved in the product.', 'Wrote the first answers of the help page, which 3,000 people read in its first month and which the team still uses today.'])].join('\n')}

## Selected Projects
- **City Bikes Forecast (Python, scikit-learn):** Predicted the bikes at 110 stations one hour ahead with an error under 9%.
- **Open Rent Map (SQL, Leaflet):** Joined 5 years of public rent data to a map that 2,000 people used.

## Education
- MSc in Data Science | University of Limerick | 2020 - 2021
- BSc in Economics | University College Cork | 2015 - 2019

## Certifications
- Microsoft Certified: Power BI Data Analyst Associate | 2023

## Key Optimizations Summary
- never shown to anybody`;
const LETTER = 'Dear team,\nI write about the role.', PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const DETAIL = { technical: { pct: 90, got: 18, total: 20 }, pages: 2, goal: 85, keywords: { found: 38, total: 40 }, matched: ['sql'], audit: { score: 90, verdict: 'ready' }, checks: [{ name: 'facts', ok: true, note: null }, { name: 'pages', ok: false, note: '3 pages' }, { name: 'read_back', ok: true, note: null }, { name: 'traces', ok: true, note: null }] };
const TEMPLATE = { by: 'tool', template: { id: 'classic', name: 'Classic' }, values: {}, writer: { cv: 0, words: 0 } };
function role(id, candidate, { decision = 'pending', state = 'ready-to-decide', closed = null } = {}) {
  put("INSERT INTO matches (id, candidate_id, company, role, location, notes, url, decision, closed_at, created_at) VALUES (?1, ?2, 'Harbour Bank Ltd', 'Data Analyst', 'Dublin', '', 'https://jobs.example.com/' || ?1, ?3, ?4, ?5)", id, candidate, decision, closed, at);
  put('INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, candidate, state, at, at);
}
function cv(id, candidate, match, { when = -300, source = SOURCE, made = TEMPLATE, letter = LETTER } = {}) {
  put("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind, ats_detail_json, ats_missing_json, cover_letter_text, made_json) VALUES (?, ?, ?, 'Nora-Byrne-CV.pdf', 9, ?, 86, 'ats-hound', ?, '[\"looker\"]', ?, ?)", id, candidate, match, minutes(when), JSON.stringify(DETAIL), letter, made && JSON.stringify(made));
  if (source) put("INSERT INTO cv_papers (version_id, candidate_id, source_text, gains_json, weak_json, letter_pdf_name, letter_pdf_bytes, letter_pdf_sha256, updated_at) VALUES (?, ?, ?, '[]', '[]', 'letter.pdf', 9, 'x', ?)", id, candidate, source, at);
  put('UPDATE matches SET review_cv_id = ? WHERE id = ?', id, match);
  files.set('application-cvs/' + id, PDF);
}
role('m1', 'nora'); cv('first', 'nora', 'm1');
const LAYOUT = (id) => '/api/staff/cvs/' + id + '/layout', FILE = (id, kind) => '/api/staff/cvs/' + id + '/files/' + kind;
const classic = layoutOf({}), ours = layoutOf({ 'resume.layout': 'role', 'resume.color': '1F3864', 'resume.color2': '1F3864', 'resume.name_align': 'left', 'resume.size.company': 10.5 }), wild = { ...layoutOf({ 'resume.layout': 'company' }), font: 'Garamond', top: 2.2, bottom: 2, left: 2.4, right: 2.6, text: 11.5, align: 'justify', rule: 'both', gapBullet: 2, bullet: '–' };

// ---------- The values ----------
{
  for (const look of [{}, { 'resume.layout': 'company' }, { 'resume.layout': 'role' }, { 'resume.font': 'Verdana', 'resume.space': 'airy', 'resume.size.body': 14 }]) assert.deepEqual(layoutClean(layoutOf(look)).layout, layoutOf(look), 'the layout of a template is inside the bounds');
  for (const field of CV_FIELDS) {
    const wrong = { number: [field.max + 1, field.min - 1, '2', null, NaN], switch: ['yes', 1, null], colour: ['red', '#000000', 'GGGGGG', 0], choice: ['x', null, 7] }[field.kind];
    for (const value of [...wrong, undefined]) assert.equal(layoutClean({ ...classic, [field.key]: value }).wrong, field.label, field.key + ' ' + value);
  }
  assert.equal(layoutClean({ ...classic, extra: 'x' }).layout.extra, undefined, 'nothing but the settings is kept');
  assert.deepEqual(CV_FIELDS.filter((field) => /border|frame/i.test(field.key + field.label)), [], 'no line around the page: only the space there can be changed');
  assert.deepEqual([layoutClean({ ...classic, text: 10.3 }).layout.text, layoutClean({ ...classic, top: 1.234 }).layout.top], [10.5, 1.23], 'Word has half points for letters');
  const lines = cvDraw({ name: 'Nora', contact: '', source: SOURCE }, classic), text = JSON.stringify(lines);
  assert(!/Stamp 1G|never shown|\u00ad|\*\*/.test(text), 'no permit, no notes of the tool, no hidden character and no stars');
  assert(text.includes('clear writing') && lines.filter((line) => line.t === 'h').length === 6);
  const parts = (sections) => cvDraw({ name: 'Nora', contact: '', source: SOURCE, sections }, { ...classic, caps: false }).filter((line) => line.t === 'h').map((line) => line.runs[0].x);
  assert.deepEqual(parts({ off: ['projects', 'certifications'], names: { skills: 'Strengths' }, order: ['summary', 'experience', 'skills', 'education', 'projects', 'certifications'] }), ['Professional Summary', 'Professional Experience', 'Strengths', 'Education'], 'the sections as the settings of the customer say');
  // The look of GradHarbour: the job title with its dates, the company with its place under it, and the line under the name as the tool wrote it.
  const rows = cvDraw({ name: 'Nora', contact: '', source: SOURCE }, ours), said = rows.map((line) => [line.t, line.runs.map((run) => run.x).join(''), line.right || '']);
  assert.deepEqual(said.slice(0, 2), [['name', 'Nora', ''], ['head', 'Data Analyst | SQL, Python & Power BI', '']]);
  const at = said.findIndex(([kind]) => kind === 'job');
  assert.deepEqual(said.slice(at, at + 2), [['job', 'Data Analyst', 'Mar 2023 - Present'], ['co', 'Northwind Foods Ltd  |  Limerick, Ireland', '']]);
  assert.deepEqual([rows[at].first, rows.filter((line) => line.t === 'job').length], [true, 3], 'the first job stands right under its heading');
  const head = (layout, more = {}) => cvDraw({ name: 'Nora', contact: 'x@example.com', source: SOURCE, headline: 'BI Analyst', ...more }, layout).slice(0, 3).map((line) => line.t + ' ' + line.runs.map((run) => run.x).join(''));
  assert.deepEqual([head(ours), head(wild)[1], head(classic)], [['name Nora', 'head BI Analyst', 'contact x@example.com'], 'head BI ANALYST', ['name NORA', 'contact BI Analyst', 'contact x@example.com']], 'the title that the tool chose stands in every look');
  console.log('Passed the values: each setting inside its bounds, half points for letters, and the words without notes, permits and hidden characters.');
}

// ---------- The answer, and who gets it ----------
{
  const view = await call(mate, LAYOUT('first'));
  assert.deepEqual(view.layout, classic);
  assert.deepEqual([view.cv, view.own, view.no, view.takeBack, view.print], [{ id: 'first', filename: 'Nora-Byrne-CV.pdf' }, false, null, false, false]);
  assert.deepEqual([view.page.name, view.page.contact], ['Nora O\'Byrne-Müller', 'Limerick, Ireland  |  +353 85 000 0000  |  nora@example.com'], 'without a Word file the contact line comes from the details');
  assert.deepEqual(view.looks.map((look) => look.id), ['made', 'gradharbour', 'classic', 'modern', 'compact', 'recruiter']);
  for (const look of view.looks) assert.deepEqual(layoutClean(look.layout).layout, look.layout, look.id);
  for (const who of [bookings, sender, nora]) for (const [path, method] of [[LAYOUT('first'), 'GET'], [LAYOUT('first'), 'POST'], ...['word', 'pdf', 'html', 'tex'].map((kind) => [FILE('first', kind), 'POST'])]) {
    const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...who, 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.8' }, body: method === 'POST' ? JSON.stringify({ layout: wild }) : undefined }), env);
    assert([403, 404].includes(response.status), path + ' ' + response.status);
    assert(!(await response.text()).includes('Northwind'));
  }
  await call(mate, FILE('first', 'word'), { status: 405 });
  await call(mate, FILE('first', 'exe'), { method: 'POST', data: { layout: wild }, status: 404 });
  await call(mate, LAYOUT('nobody'), { status: 404 });
  for (const layout of [{ ...classic, top: 9 }, { ...classic, colour: '"/><x' }, null, 'x', []]) await call(mate, FILE('first', 'word'), { method: 'POST', data: { layout }, status: 422 });
  role('m0', 'theo');
  cv('older', 'theo', 'm0', { source: null });
  assert.match((await call(mate, LAYOUT('older'), { status: 409 })).error, /words/, 'a CV from before the words were kept');
  console.log('Passed the rights: owners and admins only, and only values of the list.');
}

// ---------- The files ----------
function unzip(bytes) {
  const out = {}, end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  for (let at = bytes.readUInt32LE(end + 16), left = bytes.readUInt16LE(end + 10); left; left -= 1) {
    const [method, packed, name, extra, note, place] = [bytes.readUInt16LE(at + 10), bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30), bytes.readUInt16LE(at + 32), bytes.readUInt32LE(at + 42)];
    const from = place + 30 + bytes.readUInt16LE(place + 26) + bytes.readUInt16LE(place + 28), body = bytes.subarray(from, from + packed);
    out[bytes.subarray(at + 46, at + 46 + name).toString()] = (method ? inflateRawSync(body) : body).toString('utf8');
    at += 46 + name + extra + note;
  }
  return out;
}
const plain = (xml) => xml.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');
const squeezed = (text) => text.replace(/[\s•–]+/g, '');
const wordsOf = (layout) => cvDraw({ name: 'Nora O\'Byrne-Müller', contact: 'Limerick, Ireland  |  +353 85 000 0000  |  nora@example.com', source: SOURCE }, layout).map((line) => line.runs.map((run) => run.x).join('') + (line.right || '')).join('');
{
  for (const layout of [classic, ours, wild, { ...classic, font: 'Palatino Linotype', top: .5, bottom: 5, left: 3.3, right: .8, paper: 'Letter', bullet: '', dates: 'inline' }]) {
    const word = await call(mate, FILE('first', 'word'), { method: 'POST', data: { layout } }), parts = unzip(word.bytes), document = parts['word/document.xml'];
    assert.match(word.headers.get('content-disposition'), /attachment.*Nora-Byrne-CV\.docx/);
    assert.deepEqual(Object.keys(parts).filter((name) => /app\.xml|custom|comment/i.test(name)), [], 'nothing that says what made the file');
    assert.equal(squeezed(plain(document)), squeezed(wordsOf(layout)), 'every word of the CV once, in its order');
    assert.equal((document.match(/<w:p>/g) || []).length, cvDraw({ name: 'x', contact: 'x', source: SOURCE }, layout).length);
    const margin = /<w:pgMar w:top="(\d+)" w:right="(\d+)" w:bottom="(\d+)" w:left="(\d+)"/.exec(document).slice(1).map(Number);
    assert.deepEqual(margin, [layout.top, layout.right, layout.bottom, layout.left].map((side) => Math.round(side / 2.54 * 1440)), 'the margins as they were chosen');
    assert(!document.includes('<w:pgBorders'));
    assert(parts['word/styles.xml'].includes('w:ascii="' + layout.font + '"'));
    const page = await call(mate, FILE('first', 'html'), { method: 'POST', data: { layout } }), html = page.bytes.toString();
    assert.match(page.headers.get('content-disposition'), /^attachment;/, 'a file to keep, never a page of the site');
    assert.equal(squeezed(plain(html.slice(html.indexOf('<body'))).replace(/•|–/g, '')), squeezed(wordsOf(layout)));
    assert(!/<script|https?:\/\/(?!www\.w3)/.test(html.replace(/href="[^"]*"/g, '')) && html.includes('@page'));
    assert(html.includes('padding: ' + [layout.top, layout.right, layout.bottom, layout.left].map((side) => Math.round(side / 2.54 * 72 * 1000) / 1000 + 'pt').join(' ') + ';'), 'the same four margins');
    assert.equal(html.includes('@font-face'), Boolean(CV_FONTS[layout.font].file), 'the page carries the letters that a computer may not have');
    const tex = (await call(mate, FILE('first', 'tex'), { method: 'POST', data: { layout } })).bytes.toString();
    assert(tex.includes('sales\\_\\{year\\} \\& ran \\textless{}checks\\textgreater{} on 100\\% of them, \\textasciitilde{}2 hours a week, cost \\$0 \\textbackslash{} no \\textasciicircum{}errors\\textasciicircum{}.') && tex.includes('C\\#'), 'the signs of LaTeX are written out');
    assert(tex.includes('\\begin{document}') && tex.trimEnd().endsWith('\\end{document}') && ['top', 'bottom', 'left', 'right'].every((side) => tex.includes(side + '=' + layout[side] + 'cm')) && !tex.includes('tikz'));
  }
  assert.match((await call(mate, FILE('first', 'pdf'), { method: 'POST', data: { layout: classic }, status: 503 })).error, /PDF can not be made/, 'without a browser');
  await call(mate, LAYOUT('first'), { method: 'POST', data: { layout: wild }, status: 503 });
  assert.equal(one("SELECT COUNT(*) AS n FROM application_cv_versions WHERE match_id = 'm1'").n, 1, 'nothing half made stays');
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'CV downloaded'").n, 12);
  console.log('Passed the files: Word, HTML and LaTeX with every word once, the four margins and the font that were chosen.');
}

// ---------- A real Chrome ----------
const browser = await openBrowser('CV layout', { worker, env, people: { owner, mate } });
if (!browser) { console.log('No Chrome here: the PDF, the new version and the window were not checked.'); process.exit(0); }
try {
  env.BROWSER = browser.binding();
  const pagesOf = (bytes) => (bytes.toString('latin1').match(/\/Type ?\/Page\b(?!s)/g) || []).length;

  // ---------- The PDF ----------
  {
    const { bytes, headers } = await call(mate, FILE('first', 'pdf'), { method: 'POST', data: { layout: wild } }), text = bytes.toString('latin1');
    assert(text.startsWith('%PDF-') && headers.get('content-type') === 'application/pdf');
    assert(!/Skia|Chrom|Creator|Producer|CreationDate/.test(text), 'nothing of the browser that printed it');
    assert(text.includes('/Author <FEFF' + [...'Nora O\'Byrne-Müller'].map((sign) => sign.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()).join('') + '>'));
    // A line is as thick as it was set, also between two pixels of a browser. Read from the drawing itself: long flat boxes, in the scale of the page.
    const thick = async (width) => {
      const file = (await call(mate, FILE('first', 'pdf'), { method: 'POST', data: { layout: { ...classic, ruleWidth: width } } })).bytes, found = new Set();
      for (let from = file.indexOf('stream\n'); from >= 0; from = file.indexOf('stream\n', file.indexOf('endstream', from) + 10)) {
        let drawing = '';
        try { drawing = inflateSync(file.subarray(from + 7, file.indexOf('endstream', from))).toString('latin1'); } catch { continue; }
        const sizes = [...drawing.matchAll(/^([\d.]+) 0 0 -?[\d.]+ [\d.]+ [\d.]+ cm$/gm)].slice(0, 2).map(([, by]) => Number(by));
        for (const [, wide, high] of drawing.matchAll(/^[\d.]+ [\d.]+ ([\d.]+) ([\d.]+) re\nf$/gm)) if (wide > 1000 && high < 100) found.add(Math.round(high * sizes[0] * sizes[1] * 1000) / 1000);
      }
      return [...found];
    };
    for (const width of [.25, 1.25, 2]) assert.deepEqual(await thick(width), [width]);
    // One browser starts in 20 seconds: a second PDF waits its turn. The day's time is used up: that is said at once.
    const real = env.BROWSER, asks = [];
    const says = (...answers) => { asks.length = 0; env.BROWSER = { fetch: (address, options = {}) => { if (options.method !== 'POST') return real.fetch(address, options); asks.push(address); const words = answers.shift(); return words ? new Response(words, { status: 429, headers: { 'retry-after': '20' } }) : real.fetch(address, options); } }; };
    says('Rate limit exceeded');
    assert((await call(mate, FILE('first', 'pdf'), { method: 'POST', data: { layout: wild } })).bytes.subarray(0, 5).equals(Buffer.from('%PDF-')));
    assert.equal(asks.length, 2);
    says('Browser time limit exceeded for today');
    assert.match((await call(mate, FILE('first', 'pdf'), { method: 'POST', data: { layout: wild }, status: 503 })).error, /used up for today/);
    assert.equal(asks.length, 1);
    env.BROWSER = real;
    console.log('Passed the PDF: printed by a real browser, with the name of the person and nothing of the program, and it waits its turn.');
  }

  // ---------- A new version ----------
  {
    const save = (id, layout, more = {}, status = 201, who = mate) => call(who, LAYOUT(id), { method: 'POST', data: { layout, ...more }, status });
    files.set('application-cv-letters/none', PDF);
    assert.match((await save('first', classic, {}, 422)).error, /has this layout already/);
    await save('first', wild, { takeBack: 'yes' }, 422);
    const letterKey = [...files.keys()];
    const { cv: made, pages } = await save('first', wild), row = one('SELECT * FROM application_cv_versions WHERE id = ?', made.id), papers = one('SELECT * FROM cv_papers WHERE version_id = ?', made.id);
    assert.equal(one("SELECT review_cv_id AS id FROM matches WHERE id = 'm1'").id, made.id, 'the role has the new one');
    assert.deepEqual([row.ats_score, row.ats_kind, row.ats_missing_json, row.cover_letter_text, row.filename, row.docx_filename], [86, 'ats-hound', '["looker"]', LETTER, 'Nora-Byrne-CV.pdf', 'Nora-Byrne-CV.docx']);
    assert.deepEqual([papers.source_text, papers.candidate_id, papers.letter_pdf_name], [SOURCE, 'nora', 'letter.pdf'], 'the words and the letter are those of the version before it');
    const detail = JSON.parse(row.ats_detail_json);
    assert.deepEqual([detail.pages, detail.audit, detail.checks.map((check) => check.name).filter((name) => name !== 'traces'), detail.technical.pct], [pages, undefined, ['facts'], 90], 'what was said about the file before is not said about this one');
    assert.deepEqual([JSON.parse(row.made_json).layout, JSON.parse(row.made_json).template.name], [layoutClean(wild).layout, 'Classic']);
    assert.equal(squeezed(plain(unzip(files.get([...files.keys()].find((key) => key.includes(made.id) && files.get(key).subarray(0, 2).toString() === 'PK')))['word/document.xml'])), squeezed(wordsOf(wild)));
    assert(letterKey.length < files.size);
    const panel = await call(mate, '/api/staff/cvs/' + made.id);
    assert.deepEqual([panel.made.layout, panel.made.template, panel.versions.length, panel.score.value], [true, 'Classic', 2, 86]);
    // The version before it is not the newest any more: its files can be taken, but no new version comes from it.
    assert.match((await call(mate, LAYOUT('first'))).no, /newer version/);
    await save('first', { ...wild, text: 10 }, {}, 409);
    await call(mate, FILE('first', 'word'), { method: 'POST', data: { layout: wild } });
    const view = await call(mate, LAYOUT(made.id));
    assert.deepEqual([view.own, view.layout, view.page.contact, view.looks[0].layout], [true, layoutClean(wild).layout, 'Limerick, Ireland  |  +353 85 000 0000  |  nora@example.com', classic], 'the contact line is read from its Word file');

    role('m2', 'nora', { decision: 'approved', state: 'ready-to-apply' }); cv('second', 'nora', 'm2');
    assert.deepEqual((await call(mate, LAYOUT('second'))).looks.map((look) => look.id).slice(0, 2), ['made', 'last'], 'the layout of this customer is offered for the next CV');
    assert.equal((await call(mate, LAYOUT('second'))).takeBack, true);
    assert.match((await save('second', wild, {}, 409)).error, /takes the approval back/);
    assert.equal(one("SELECT decision FROM matches WHERE id = 'm2'").decision, 'approved');
    await save('second', wild, { takeBack: true });
    assert.equal(one("SELECT decision FROM matches WHERE id = 'm2'").decision, 'pending', 'the team decides again');
    for (const [id, more, why] of [['m3', { decision: 'declined' }, /declined/], ['m4', { closed: at, state: 'closed' }, /closed/]]) { role(id, 'nora', more); cv('cv-' + id, 'nora', id); assert.match((await call(mate, LAYOUT('cv-' + id))).no, why); await save('cv-' + id, wild, {}, 409); }
    role('m5', 'nora'); cv('ordered', 'nora', 'm5');
    put("INSERT INTO engine_orders (candidate_id, kind, match_id, state, asked_by, asked_at, expires_at) VALUES ('nora', 'cv', 'm5', 'waiting', 'mate@example.com', ?, '2099-01-01T00:00:00.000Z')", at);
    assert.match((await save('ordered', wild, {}, 409)).error, /being written/);
    assert(!JSON.stringify(sql.prepare('SELECT * FROM staff_activity').all()).includes('Northwind'), 'no word of a CV in the log');
    // The customer sees the file, and nothing of how it was made.
    const response = await worker.fetch(new Request(origin + '/api/progress', { headers: { origin, ...nora, 'CF-Connecting-IP': '192.0.2.10' } }), env), text = await response.text();
    assert.equal(response.status, 200);
    assert(!/borderColour|made_json|Classic/.test(text));
    console.log('Passed the new version: the same words, score and letter, a taken back approval, and none for a role that is sent, closed, declined or being written.');
  }

  // ---------- The window ----------
  const WIDE = 1280, fits = (page) => page.run(`(() => { const box = document.querySelector('.cvl-dialog'), out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page is wider than the screen');
    for (const part of ['.cvl', '.cvl-set', '.cvl-view', '.cvl-end']) { const node = box.querySelector(part); if (node.scrollWidth > node.clientWidth + 1) out.push(part + ' is wider than its place: ' + node.scrollWidth + ' ' + node.clientWidth); }
    if (innerWidth < 500) for (const node of box.querySelectorAll('button, select, input, summary, .crm-check')) { const { height, width } = node.getBoundingClientRect(); if (node.checkVisibility() && !node.closest('.crm-check:not(:scope)') && height < 43.5) out.push((node.textContent || node.dataset.key) + ' ' + Math.round(width) + 'x' + Math.round(height)); }
    return out; })()`);
  // The first words of each page of the PDF, by the site's own reader, and those of each page in the window.
  const printed = (page, id, layout) => page.run(`(async () => {
    await import('/cv-pages.js');
    const answer = await fetch('${FILE(id, 'pdf')}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ layout: ${JSON.stringify(layout)} }) });
    if (!answer.ok) throw new Error(await answer.text());
    const reader = await import('/pdf-reader-6.5.438.mjs');
    reader.GlobalWorkerOptions.workerSrc = '/pdf-worker-6.5.438.mjs';
    const file = await reader.getDocument({ data: new Uint8Array(await answer.arrayBuffer()), isEvalSupported: false }).promise, out = [];
    for (let at = 1; at <= file.numPages; at += 1) { const { items } = await (await file.getPage(at)).getTextContent(); out.push(items.map((item) => item.str).join('').replace(/[^\\p{L}\\p{N}]/gu, '')); }
    return out; })()`);
  const seen = (page) => page.run(`[...document.querySelector('.cvl-sheets').shadowRoot.querySelectorAll('.sheet')].map((sheet) => sheet.textContent.replace(/[^\\p{L}\\p{N}]/gu, ''))`);
  const [newest] = [one("SELECT review_cv_id AS id FROM matches WHERE id = 'm1'").id];
  const opened = async (who, size, job) => { const page = await browser.open(who, '/staff#customers?customer=nora&tab=resume&job=' + job, size); if (size.width < 500) await page.click('.cvs-list [data-cv="' + one('SELECT review_cv_id AS id FROM matches WHERE id = ?', job).id + '"]'); await page.sees('.cvp-row button', 'Layout'); await page.click('.cvp-row button', 'Layout'); await page.until("document.querySelector('.cvl-sheets')?.shadowRoot.querySelectorAll('.sheet').length > 0", 'the pages'); return page; };
  {
    role('m6', 'theo'); cv('theos', 'theo', 'm6', { source: SOURCE });
    const page = await opened('mate', { width: WIDE, height: 900 }, 'm1');
    assert.deepEqual(await fits(page), []);
    assert.deepEqual(await page.run("[...document.querySelectorAll('.cvl-set .cd-fold h3')].map((node) => node.textContent)"), ['Space around the page', 'Font and text', 'Name and contact', 'Headings', 'Jobs', 'Bullets']);
    // Page by page the window shows what the PDF has, in every font, with other space on each side, and when a line of a job comes at the foot of a page.
    const cases = [...Object.keys(CV_FONTS).map((font, at) => ({ ...classic, font, text: 12, line: 1.25, top: 1.5 + at / 10, bottom: 2.4 - at / 10, left: 1.2 + at / 10, right: 2.5 - at / 10, gapJob: 10 })), ours, { ...ours, text: 13, name: 28 }, wild, { ...wild, keep: false, text: 13 }, { ...classic, text: 14, paper: 'Letter', gapBullet: 6, keep: false }, { ...wild, company: 8, text: 12.5, rule: 'over', ruleWidth: .25 }];
    for (const layout of cases) {
      const { layout: clean } = layoutClean(layout);
      const mine = await page.run(`(async () => {
        const [{ layoutWindow }, model] = await Promise.all([import(performance.getEntriesByType('resource').find((item) => item.name.includes('/staff-cv-layout.js')).name), fetch('${LAYOUT(newest)}').then((answer) => answer.json())]);
        return Boolean(layoutWindow && model); })()`);
      assert(mine);
      browser.answer('mate', 'GET ' + LAYOUT(newest), 200, { ...await call(mate, LAYOUT(newest)), layout: clean });
      await page.click('.cvl-dialog .cv-view-bar button', 'Close');
      await page.gone('.cvl-dialog');
      await page.click('.cvp-row button', 'Layout');
      await page.until("document.querySelector('.cvl-sheets')?.shadowRoot.querySelectorAll('.sheet').length > 0", 'the pages');
      await page.quiet();
      // Every line is a whole number of rows high: bold and quiet words in it add nothing, whatever the browser rounds.
      assert.deepEqual(await page.run(`[...document.querySelector('.cvl-sheets').shadowRoot.querySelectorAll('.sheet')].flatMap((sheet) => { const by = sheet.clientWidth / parseFloat(sheet.firstChild.style.width);
        return [...sheet.querySelectorAll('.l:not(.h, .head)')].map((line) => [line.getBoundingClientRect().height / by / parseFloat(getComputedStyle(line).lineHeight), line.textContent]).filter(([rows]) => Math.abs(rows - Math.round(rows)) > .02); })`), [], clean.font);
      const [window_, pdf] = [await seen(page), await printed(page, newest, clean)];
      assert.equal(window_.length, pdf.length, clean.font + ': as many pages as the PDF');
      window_.forEach((text, index) => assert.equal(text, pdf[index], clean.font + ' page ' + (index + 1)));
    }
    browser.answer('mate', 'GET ' + LAYOUT(newest));
    console.log('Passed the pages: ' + cases.length + ' layouts break in the window exactly where the printed PDF breaks.');
    assert.deepEqual(page.problems, []);
    await page.close();
  }
  for (const size of [{ width: WIDE, height: 900 }, { width: 390, height: 844 }]) {
    const phone = size.width < 500, job = phone ? 'm2' : 'm1', page = await opened('mate', size, job), id = one('SELECT review_cv_id AS id FROM matches WHERE id = ?', job).id;
    assert.deepEqual(await fits(page), []);
    const value = (key) => page.run(`document.querySelector('.cvl [data-key="${key}"]').value`), space = () => page.run("(({ paddingTop, paddingBottom, paddingLeft, paddingRight }) => [paddingTop, paddingBottom, paddingLeft, paddingRight].map((side) => Math.round(parseFloat(side) / 288 * 254) / 100))(getComputedStyle(document.querySelector('.cvl-sheets').shadowRoot.querySelector('.sheet .cv')))");
    assert.deepEqual([await value('left'), await value('font'), await space()], ['2.4', 'Garamond', [2.2, 2, 2.4, 2.6]]);
    // Each side for itself: the page shows it at once, and the other three stay.
    for (const [at, [side, chosen]] of [['top', 3.1], ['bottom', .9], ['left', 1.6], ['right', 3.4]].entries()) {
      const wanted = (await space()).map((now, index) => (index === at ? chosen : now));
      await page.type('[data-key="' + side + '"]', String(chosen));
      await page.press('Tab');
      await page.until(`document.querySelector('.cvl [data-key="${side}"]').value === '${chosen}'`);
      await page.quiet();
      assert.deepEqual(await space(), wanted, side);
    }
    for (let times = 0; times < 4; times += 1) await page.click('[data-key="undo"]');
    assert.deepEqual(await space(), [2.2, 2, 2.4, 2.6]);
    // One press more, and as typed: a value over the bound becomes the bound.
    await page.click('[data-step="left+"]');
    await page.until("document.querySelector('.cvl [data-key=\"left\"]').value === '2.5'");
    assert.equal(await value('margins'), '');
    await page.pick('[data-key="margins"]', 'Narrow');
    await page.until("document.querySelector('.cvl [data-key=\"left\"]').value === '1.27'");
    assert.deepEqual(await space(), [1.27, 1.27, 1.27, 1.27]);
    await page.click('[data-step="left+"]');
    await page.until("document.querySelector('.cvl [data-key=\"left\"]').value === '1.3'", 'the next round value');
    await page.type('[data-key="top"]', '99');
    await page.press('Tab');
    await page.until("document.querySelector('.cvl [data-key=\"top\"]').value === '5'");
    for (let times = 0; times < 4; times += 1) await page.click('[data-key="undo"]');
    assert.equal(await value('left'), '2.4');
    assert.equal(await page.run("document.querySelector('[data-key=\"undo\"]').disabled"), true);
    // The parts that are folded on a phone, all at once.
    await page.run("document.querySelectorAll('.cvl-set .cd-fold').forEach((part) => { part.open = true; })");
    assert.deepEqual(await fits(page), []);
    await page.pick('[data-key="rule"]', 'none');
    await page.until("!sight('[data-key=\"ruleColour\"]')", 'the colour of a line that is not there is not asked for');
    await page.pick('[data-key="begin"]', 'classic');
    await page.until("document.querySelector('.cvl [data-key=\"font\"]').value === 'Calibri'");
    // Fewer pages, and what was done for it is said.
    await page.pick('[data-key="text"]', '12.5');
    await page.sees('.cvl-pages-said', '2 pages');
    await page.click('.cvl-fit button', 'Fit on 1 page');
    await page.sees('.cvl-pages-said', '1 page,');
    assert.match(await page.text('.cvl-end .cd-said'), /^On 1 page now: /);
    assert(Number(await value('text')) >= 9.5);
    await page.pick('[data-key="text"]', '14');
    await page.pick('[data-key="colour"]', '#1f3864');
    await page.pick('[data-key="rule"]', 'both');
    await page.sees('[data-key="ruleWidth"]');
    // The files come down in the layout of this moment.
    await page.run("globalThis.taken = []; HTMLAnchorElement.prototype.click = function () { taken.push(this.download); };");
    for (const [name, file] of [['Word', '.docx'], ['PDF', '.pdf'], ['HTML', '.html'], ['LaTeX', '.tex']]) { await page.click('.cvl-files button', name); await page.sees('.cvl-end .cd-said', name + ' downloaded.'); assert.equal(await page.run('taken.at(-1)'), 'Nora-Byrne-CV' + file); }
    const before = one('SELECT COUNT(*) AS n FROM application_cv_versions').n;
    await page.click('.cvl-end .button.primary', 'Use for this CV');
    await page.gone('.cvl-dialog');
    await page.quiet();
    const made = one('SELECT v.id, v.made_json AS made FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.id = ?', job);
    assert.notEqual(made.id, id);
    assert.equal(one('SELECT COUNT(*) AS n FROM application_cv_versions').n, before + 1, 'one press, one new version');
    assert.deepEqual([JSON.parse(made.made).layout.text, JSON.parse(made.made).layout.rule, JSON.parse(made.made).layout.colour], [14, 'both', '1F3864']);
    await page.sees('.cvp-made', 'Classic, own layout');
    assert.deepEqual(page.problems, []);
    // Closing with a layout that nobody used asks first.
    await page.click('.cvp-row button', 'Layout');
    await page.sees('.cvl [data-step="top+"]');
    await page.click('[data-step="top+"]');
    await page.click('.cvl-dialog .cv-view-bar button', 'Close');
    await page.gone('.cvl-dialog');
    assert.equal(page.dialogs.at(-1), 'confirm');
    await page.close();
    console.log('Passed the window on a ' + (phone ? 'phone' : 'computer') + ': settings, undo, fit on one page, four files and the new version.');
  }
} finally { await browser.close(); }
