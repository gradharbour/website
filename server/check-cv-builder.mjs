import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// The website-built CV (audit items 57, 58, 65, 66, 67, 70): a clean one-column Irish CV with the name and a contact
// line (city, phone, email, LinkedIn), Profile, Key Skills, Experience and Education, only from the customer's own facts.
// Word and PDF copies, real text bullets, accented names that do not crash, file named after the person, and a parse
// test that reads both final files back. All people and companies here are made up.
const read = (name) => readFile(new URL('./' + name, import.meta.url), 'utf8');
const source = await read('common.mjs') + '\n' + await read('application-service.mjs') + '\n' + await read('customer-services.mjs');
const run = (expression, values = {}) => runInNewContext(source + '\n;' + expression, { TextEncoder, TextDecoder, crypto, ...values });
const copy = (value) => JSON.parse(JSON.stringify(value));
const build = (job, profile) => run('serviceDocument(JOB, PROFILE)', { JOB: job, PROFILE: profile });

// ---- Readers: the same files a recruiter's system gets, read back without the code that wrote them.
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map();
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    assert.equal(view.getUint16(at + 8, true), 0, 'stored entries');
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extra = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    files.set(name, new TextDecoder().decode(bytes.subarray(at + 30 + nameLength + extra, at + 30 + nameLength + extra + size)));
    at += 30 + nameLength + extra + size;
  }
  return files;
}
const xmlText = (value) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
function docxText(bytes) {
  const document = unzip(bytes).get('word/document.xml');
  return [...document.matchAll(/<w:p>(.*?)<\/w:p>/g)].map(([, para]) => (para.includes('<w:numPr>') ? '• ' : '')
    + [...para.matchAll(/<w:t[^>]*>(.*?)<\/w:t>/g)].map(([, text]) => xmlText(text)).join(''));
}
const WINANSI = '€\u0000‚ƒ„…†‡ˆ‰Š‹Œ\u0000Ž\u0000\u0000‘’“”•–—˜™š›œ\u0000žŸ';
function pdfText(bytes) {
  const text = Buffer.from(bytes).toString('latin1');
  const objects = new Map([...text.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)].map(([, id, body]) => [Number(id), body]));
  const unicode = new Map();
  for (const [id, body] of objects) {
    const map = body.match(/\/ToUnicode (\d+) 0 R/);
    if (!map) continue;
    const pairs = new Map([...objects.get(Number(map[1])).matchAll(/<([0-9a-f]{2})> <([0-9a-f]{4})>/g)].map(([, code, point]) => [parseInt(code, 16), String.fromCodePoint(parseInt(point, 16))]));
    unicode.set(id, pairs);
  }
  const lines = [];
  for (const [, body] of objects) {
    if (!/^<< \/Type \/Page /.test(body)) continue;
    const fonts = Object.fromEntries([...body.matchAll(/\/(F\d) (\d+) 0 R/g)].map(([, name, id]) => [name, Number(id)]));
    const content = objects.get(Number(body.match(/\/Contents (\d+) 0 R/)[1]));
    for (const [, block] of content.matchAll(/BT ([\s\S]*?) ET/g)) {
      let font = null;
      let line = '';
      for (const [, name, string] of block.matchAll(/\/(F\d) [\d.]+ Tf|\(((?:\\.|[^\\)])*)\) Tj/g)) {
        if (name) { font = fonts[name]; continue; }
        const codes = string.replace(/\\(\d{3}|.)/g, (_, esc) => String.fromCharCode(/\d{3}/.test(esc) ? parseInt(esc, 8) : esc.charCodeAt(0)));
        for (const char of codes) {
          const code = char.charCodeAt(0);
          line += unicode.get(font)?.get(code) ?? (code >= 128 && code < 160 ? WINANSI[code - 128] : char);
        }
      }
      lines.push(line);
    }
  }
  // A bullet is drawn on its own just before its line: join them as a reader does.
  return lines.join('\n').replace(/•\n/g, '• ').split('\n');
}

const job = { role: 'Data Analyst', company: 'Brightwater Analytics Ltd', required: ['SQL', 'Tableau', 'Python'], cover: false };
const profile = {
  name: 'Łukasz Nguyễn', email: 'lukasz.nguyen@example.com', phone: '+353 87 000 0000', city: 'Dublin', linkedin: 'https://www.linkedin.com/in/lukasz-example',
  experience: 'Analyst who turns sales data into weekly reports.', skills: 'Excel, SQL, Customer service, Python', currentTitle: 'Junior Analyst', currentEmployer: 'Example Data Co',
  educationLevel: 'bachelor', educationSubject: 'Business Analytics', educationSchool: 'Example University', educationYear: 2019, seniority: 'mid',
  facts: [
    'Answered customer emails for the sales team',
    'Built SQL reports for 12 sales teams; cut report time by 30%',
    'Date of birth: 1 January 1999',
    'Married',
    'Nationality: Polish',
    'Recruiting Assistant | Harbour Example Ltd | Jan 2017 - Dec 2018: kept candidate records; wrote Python scripts to check data',
  ].join('\n'),
};

// 1. Accented names (Łukasz, Nguyễn) used to throw "CV contains characters that require a document renderer".
const doc = build(job, profile);
for (const [label, lines] of [['PDF', pdfText(doc.pdf)], ['Word', docxText(doc.docx)]]) {
  assert.equal(lines[0], 'Łukasz Nguyễn', label + ': the name, exactly');
  assert.equal(lines[1], 'Junior Analyst', label + ': headline line');
  assert.equal(lines[2], 'Dublin | +353 87 000 0000 | lukasz.nguyen@example.com | linkedin.com/in/lukasz-example', label + ': contact line');
  for (const heading of ['PROFILE', 'TECHNICAL SKILLS', 'EXPERIENCE', 'EDUCATION']) assert.ok(lines.includes(heading), label + ' has ' + heading);
  assert.ok(!lines.some((line) => /birth|married|nationality|polish/i.test(line)), label + ': no date of birth, marital status or nationality');
  assert.ok(!lines.some((line) => /[]/.test(line)), label + ': no Symbol-font bullet');
  assert.ok(!lines.some((line) => /TARGET ROLE|VERIFIED EXPERIENCE/.test(line)), label + ': no old headings');
  // The parse test (item 67): every line of the CV text comes back, in order, from the final file.
  assert.deepEqual(lines, doc.text.split('\n'), label + ' reads back as the CV text');
}
const lines = doc.text.split('\n');
// Bullets are real text bullets, ordered by fit with the job within each role (item 70): the SQL line comes first.
const experience = lines.slice(lines.indexOf('EXPERIENCE') + 1, lines.indexOf('EDUCATION'));
assert.deepEqual(experience, ['Junior Analyst | Example Data Co', '• Built SQL reports for 12 sales teams; cut report time by 30%',
  '• Answered customer emails for the sales team', 'Recruiting Assistant | Harbour Example Ltd | Jan 2017 - Dec 2018',
  '• Wrote Python scripts to check data', '• Kept candidate records']);
assert.equal(lines[lines.indexOf('TECHNICAL SKILLS') + 1], 'SQL, Python, Excel, Customer service');
assert.equal(lines[lines.indexOf('EDUCATION') + 1], "Bachelor's degree in Business Analytics | Example University | 2019");
// File name: Firstname-Lastname and the short name of the company (Deepak, 2 Jan 2027: the long one is too big).
assert.equal(doc.filename, 'Łukasz-Nguyễn-BA.pdf');
assert.equal(doc.docxFilename, 'Łukasz-Nguyễn-BA.docx');
for (const [company, short] of [['Prudentia Sciences', 'PS'], ['CarGurus', 'CG'], ['Foundant', 'FOU'], ['Rippling', 'RI'], ['IBM Ireland', 'IBM'], ['NutTV', 'NTV'], ['Électric Ireland (via FMI)', 'EI'], ['Northgate Ltd', 'NOR'], ['王', 'X']])
  assert.equal(build({ ...job, company }, profile).docxFilename, 'Łukasz-Nguyễn-' + short + '.docx', company);
// The Word file: A4, one column, bullets from a bullet list whose symbol is "•" in Calibri, not the Symbol font.
const parts = unzip(doc.docx);
assert.ok(['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml'].every((name) => parts.has(name)));
assert.match(parts.get('word/numbering.xml'), /<w:lvlText w:val="•"\/>/);
assert.doesNotMatch(parts.get('word/numbering.xml') + parts.get('word/styles.xml'), /Symbol|Wingdings/);
assert.match(parts.get('word/document.xml'), /<w:pgSz w:w="11906" w:h="16838"\/>/);
assert.doesNotMatch(parts.get('word/document.xml'), /<w:tbl>|<w:drawing>|<w:pict>|w:cols w:num="[2-9]"/, 'no tables, pictures or columns');
// Same input, same bytes (the CV id carries the PDF hash).
assert.ok(Buffer.from(build(job, profile).pdf).equals(Buffer.from(doc.pdf)));
assert.ok(Buffer.from(build(job, profile).docx).equals(Buffer.from(doc.docx)));
// Any letter at all: a script outside the PDF fonts becomes its closest letter or "?" in the PDF, never an error; Word keeps it.
const wide = build(job, { ...profile, name: 'Zoë 王 Ørsted 😀' });
assert.equal(pdfText(wide.pdf)[0], 'Zoë 王 Ørsted ?');
assert.equal(docxText(wide.docx)[0], 'Zoë 王 Ørsted 😀');
assert.match(Buffer.from(wide.pdf).toString('latin1'), /\/Differences \[33 \/uni738B\]/);
assert.match(Buffer.from(doc.pdf).toString('latin1'), /\/Differences \[33 \/Lslash \/uni1EC5\]/);
console.log('Passed website CV: name and contact line, Irish sections, no personal details, accents, Word and PDF read back, bullets, file name.');

// 2. Layouts (item 70): graduate puts Education first, senior puts Experience first, others Key Skills before Experience.
const order = (d) => d.text.split('\n').filter((line) => ['PROFILE', 'KEY SKILLS', 'TECHNICAL SKILLS', 'EXPERIENCE', 'EDUCATION'].includes(line));
assert.deepEqual(order(build({ ...job, role: 'Graduate Analyst' }, { ...profile, currentTitle: '', currentEmployer: '' })),
  ['PROFILE', 'EDUCATION', 'KEY SKILLS', 'EXPERIENCE']);
assert.deepEqual(order(build({ ...job, role: 'Senior Account Manager' }, profile)), ['PROFILE', 'EXPERIENCE', 'KEY SKILLS', 'EDUCATION']);
assert.deepEqual(order(build({ ...job, role: 'Sales Executive' }, profile)), ['PROFILE', 'KEY SKILLS', 'EXPERIENCE', 'EDUCATION']);
assert.equal(build({ ...job, role: 'Graduate Analyst' }, { ...profile, currentTitle: '' }).template, 'graduate');
// Key Skills stay short: 8 (12 for tech roles).
const many = Array.from({ length: 20 }, (_, i) => 'Skill ' + (i + 1)).join(', ');
assert.equal(build({ ...job, role: 'Sales Executive' }, { ...profile, skills: many }).text.split('\n').find((line) => line.startsWith('Skill')).split(', ').length, 8);
assert.equal(build(job, { ...profile, skills: many }).text.split('\n').find((line) => line.startsWith('Skill')).split(', ').length, 12);
// Nothing is invented: an empty profile gives a short CV, not filler.
const bare = build(job, { name: 'Aoife Example', email: 'aoife@example.com', experience: '', skills: '', facts: '' });
assert.deepEqual(bare.text.split('\n'), ['Aoife Example', 'aoife@example.com']);
console.log('Passed CV layouts: graduate, senior, tech and standard section order, short Key Skills, nothing invented.');

// 3. Cover letters (item 65): 220 to 300 words, from the customer's own facts, first person allowed.
const words = (n) => Array.from({ length: n }, () => 'word').join(' ');
assert.deepEqual(copy(run('serviceCoverProblems(TEXT)', { TEXT: 'I am applying. ' + words(38) })), ['The cover letter has 41 words. It needs 220 to 300.']);
assert.deepEqual(copy(run('serviceCoverProblems(TEXT)', { TEXT: 'I ' + words(249) })), []);
assert.equal(run('serviceCoverProblems(TEXT)', { TEXT: words(301) }).length, 1);
const letter = build({ ...job, cover: true }, profile);
assert.ok(!/birth|married|nationality/i.test(letter.cover), 'the letter never carries personal details');
assert.deepEqual(copy(letter.coverProblems), copy(run('serviceCoverProblems(TEXT)', { TEXT: letter.cover })));
const engine = await read('application-jobs.mjs');
assert.match(engine, /if \(row\.cover_text && serviceCoverProblems\(row\.cover_text\)\.length\) return serviceSetState\(db,row\.id,'issue'/);
// Forms get the Word copy (item 66): the engine stores it with the CV version, where the cloud form filler picks it up.
assert.match(engine, /await env\.BUCKET\.put\(cvDocxKey\(cvId\),docx,\{ httpMetadata:\{ contentType:DOCX_TYPE \} \}\);/);
assert.match(engine, /UPDATE application_cv_versions SET docx_key=\?,docx_filename=\?,docx_bytes=\?,docx_sha256=\?/);
console.log('Passed cover letters: 220-300 words, own facts only, short letters held for the team; the Word copy is stored for forms.');

// 4. Human CV files (job engine v2, P3): the customer is the only author, no tool or AI name in the metadata, and one of
// three one-column black layouts, the same one every time for the same customer.
const seeded = (seed, extra = {}) => run('serviceDocument(JOB, PROFILE, SEED)', { JOB: job, PROFILE: { ...profile, ...extra }, SEED: seed });
const TOOL_NAMES = /libreoffice|openoffice|python-docx|pypdf|reportlab|wkhtmltopdf|chromium|skia|openai|chatgpt|claude|anthropic|gemini|copilot|generator|generated by/i;
const hexText = (hex) => { const bytes = Buffer.from(hex, 'hex'); let out = ''; for (let i = 2; i < bytes.length; i += 2) out += String.fromCharCode(bytes.readUInt16BE(i)); return out; };
function pdfInfo(bytes) {
  const text = Buffer.from(bytes).toString('latin1');
  const ref = text.match(/trailer\n<<[^]*?\/Info (\d+) 0 R/);
  assert.ok(ref, 'the PDF has an Info dictionary');
  const body = text.match(new RegExp('\\n' + ref[1] + ' 0 obj\\n([\\s\\S]*?)\\nendobj'))[1];
  return Object.fromEntries([...body.matchAll(/\/(\w+) <([0-9A-F]+)>/g)].map(([, key, hex]) => [key, hexText(hex)]));
}
const layouts = new Set();
for (let i = 0; i < 30; i += 1) layouts.add(seeded('cand-' + i).layout);
assert.deepEqual([...layouts].sort(), ['classic', 'modern', 'serif'], 'all three layouts are used');
assert.equal(seeded('cand-7').layout, seeded('cand-7').layout, 'the same customer always gets the same layout');
assert.equal(doc.layout, 'classic', 'no customer id: the classic layout');
const looks = new Set();
for (const want of ['classic', 'modern', 'serif']) {
  let seed = 0;
  while (seeded('cand-' + seed).layout !== want) seed += 1;
  const file = seeded('cand-' + seed);
  looks.add(Buffer.from(file.docx).toString('latin1'));
  looks.add(Buffer.from(file.pdf).toString('latin1'));
  for (const [label, lines] of [['PDF', pdfText(file.pdf)], ['Word', docxText(file.docx)]]) {
    assert.deepEqual(lines, file.text.split('\n'), want + ' ' + label + ' reads back as the CV text');
  }
  const word = unzip(file.docx);
  assert.deepEqual([...word.keys()].filter((name) => name.startsWith('docProps/')), ['docProps/core.xml'], 'no app.xml or custom.xml');
  const core = word.get('docProps/core.xml');
  assert.match(core, /<dc:title>Resume - Łukasz Nguyễn<\/dc:title>/);
  assert.match(core, /<dc:creator>Łukasz Nguyễn<\/dc:creator>/);
  assert.doesNotMatch(core, /lastModifiedBy|<dcterms:|<cp:keywords|<dc:description/, 'only title and author');
  const all = [...word.values()].join('');
  assert.doesNotMatch(all, /rsid|<!--/, 'no revision ids or comments');
  assert.doesNotMatch(all.replace(/Łukasz Nguyễn/g, ''), TOOL_NAMES, 'no tool or AI name in the Word file');
  assert.doesNotMatch(word.get('word/document.xml') + word.get('word/styles.xml'), /<w:tbl>|<w:drawing>|<w:txbxContent>|w:cols w:num="[2-9]"/);
  assert.deepEqual([...new Set([...all.matchAll(/w:color w:val="(\w+)"/g)].map(([, c]) => c))], ['000000'], 'black text only');
  const raw = Buffer.from(file.pdf).toString('latin1');
  assert.deepEqual(pdfInfo(file.pdf), { Title: 'Resume - Łukasz Nguyễn', Author: 'Łukasz Nguyễn' });
  assert.doesNotMatch(raw, /\/Producer|\/Creator|\/CreationDate|\/ModDate|xmpmeta|\/Metadata/, 'no producer, dates or XMP');
  assert.doesNotMatch(raw, TOOL_NAMES, 'no tool or AI name in the PDF');
  assert.match(raw, /0 0 0 rg|^(?![\s\S]*\d rg)/, 'no coloured text in the PDF');
}
assert.equal(looks.size, 6, 'the three layouts look different in Word and in PDF');
// The engine passes the customer id, so a customer keeps one look across every application.
assert.match(await read('application-jobs.mjs'), /serviceDocument\(job, profile, row\.candidate_id\)/);
console.log('Passed human CV files: only the customer as author, no tool names, no XMP or dates, three black one-column layouts per customer.');
