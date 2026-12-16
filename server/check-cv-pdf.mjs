import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// CV uploads accept PDFs saved from Microsoft Word. Word ends the file with an update whose cross-reference table lists
// no objects ("xref 0 0") and points back with /Prev and /XRefStm to the full table; the upload check used to refuse
// every such file. Broken files stay refused. All PDFs here are synthetic, built byte by byte with their real offsets.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map();
const BUCKET = { put(key, bytes) { files.set(key, new Uint8Array(bytes)); }, get(key) { const bytes = files.get(key); return bytes ? { body: bytes } : null; },
  delete(key) { files.delete(key); } };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
const origin = 'https://gradharbour.example';
const user = { 'oai-authenticated-user-id': 'pdf-candidate', 'oai-authenticated-user-email': 'pdf.candidate@example.com' };
async function upload(bytes) {
  const response = await worker.fetch(new Request(origin + '/api/cv', { method: 'POST', body: bytes,
    headers: { ...user, origin, 'content-type': 'application/pdf', 'x-filename': 'CV.pdf' } }), env);
  return { status: response.status, body: await response.json() };
}

// A Word-style PDF: three objects, a cross-reference stream (object 3), the full classic table, then `updates` final
// updates with empty tables, each pointing back to the one before. `link` writes the last update's /Prev and /XRefStm.
function wordPdf({ eol = '\r\n', updates = 1, rows = 4, link = (at) => `/Prev ${at.before}/XRefStm ${at.stream}` } = {}) {
  let text = `%PDF-1.7${eol}%\xb5\xb5\xb5\xb5${eol}`;
  const at = {};
  const add = (key, part) => { at[key] = text.length; text += part; };
  add('catalog', `1 0 obj${eol}<</Type/Catalog/Pages 2 0 R/Lang(en-IE)>>${eol}endobj${eol}`);
  add('pages', `2 0 obj${eol}<</Type/Pages/Count 0/Kids[]>>${eol}endobj${eol}`);
  add('stream', `3 0 obj${eol}<</Type/XRef/Size 4/W[1 4 2]/Index[3 1]/Length 7/Filter/FlateDecode>>${eol}stream${eol}\x01\x00\x00\x00\x00\x00\x00${eol}endstream${eol}endobj${eol}`);
  const row = (offset, generation, kind) => String(offset).padStart(10, '0') + ' ' + String(generation).padStart(5, '0') + ' ' + kind + (eol === '\r\n' ? '\r\n' : ' \n');
  const table = text.length;
  text += `xref${eol}0 ${rows}${eol}` + row(0, 65535, 'f') + row(at.catalog, 0, 'n') + row(at.pages, 0, 'n') + row(at.stream, 0, 'n')
    + `trailer${eol}<</Size 4/Root 1 0 R/Info 1 0 R/ID[<DBA863C94C052A4C><DBA863C94C052A4C>] /XRefStm ${at.stream}>>${eol}startxref${eol}${table}${eol}%%EOF${eol}`;
  let before = table;
  for (let n = 1; n <= updates; n += 1) {
    const here = text.length;
    const links = n === updates ? link({ before, stream: at.stream, here, table }) : `/Prev ${before}/XRefStm ${at.stream}`;
    text += `xref${eol}0 0${eol}trailer${eol}<</Size 4/Root 1 0 R/ID[<DBA863C94C052A4C><DBA863C94C052A4C>] ${links}>>${eol}startxref${eol}${here}${eol}%%EOF`
      + (n === updates ? '' : eol);
    before = here;
  }
  return Buffer.from(text, 'latin1');
}

// 1. Word PDFs are accepted and stored byte for byte: Windows line ends, Unix line ends, and a file saved twice.
for (const [name, pdf] of [['Word, CRLF', wordPdf()], ['Word, LF', wordPdf({ eol: '\n' })], ['Word, two updates', wordPdf({ updates: 2 })],
  ['Word with a trailing new line', Buffer.concat([wordPdf(), Buffer.from('\r\n')])]]) {
  const { status, body } = await upload(pdf);
  assert.equal(status, 201, name + ': ' + JSON.stringify(body));
  assert.deepEqual(Buffer.from(files.get('candidate-cvs/' + body.cv.id)), pdf, name + ': the stored file is the uploaded file');
  assert.equal(body.cv.bytes, pdf.length);
}
// The plain one-table PDF the other checks use still passes.
assert.equal((await upload(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n'))).status, 201);
console.log('Passed: PDFs saved from Word (empty final table pointing back to the full one) are accepted and stored unchanged.');

// 2. Broken files are still refused, and nothing is stored for them.
const stored = files.size;
const saved = sql.prepare('SELECT id FROM candidate_cvs').all().map((row) => row.id);
const good = wordPdf();
const broken = {
  'an empty final table that points nowhere': wordPdf({ link: () => '' }),
  'an empty final table that points at itself': wordPdf({ link: (at) => `/Prev ${at.here}/XRefStm ${at.here}` }),
  '/Prev pointing into the middle of an object': wordPdf({ link: (at) => `/Prev ${at.before + 3}/XRefStm ${at.stream}` }),
  '/Prev pointing past the end of the file': wordPdf({ link: (at) => `/Prev 99999999/XRefStm ${at.stream}` }),
  '/XRefStm pointing at a normal object': wordPdf({ link: (at) => `/Prev ${at.before}/XRefStm ${at.table - 40}`.replace(/\/Prev \d+/, '/Prev 5') }),
  'a full table with fewer rows than it declares': wordPdf({ rows: 5 }),
  'the end of the file cut off': good.subarray(0, good.length - 30),
  'the file cut in half': good.subarray(0, good.length >> 1),
  'not a PDF at all': Buffer.from('PK\x03\x04 Word document renamed to .pdf'),
};
for (const [name, bytes] of Object.entries(broken)) {
  const { status, body } = await upload(bytes);
  assert.equal(status, 422, name + ': ' + JSON.stringify(body));
  assert.match(body.error, /complete PDF/, name);
}
assert.equal(files.size, stored);
assert.deepEqual(sql.prepare('SELECT id FROM candidate_cvs').all().map((row) => row.id), saved);
console.log('Passed: broken PDFs (no back-link, loops, wrong offsets, short tables, cut files, not a PDF) are refused and nothing is stored.');
