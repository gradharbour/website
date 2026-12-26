import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { deflateRawSync } from 'node:zlib';

// A Word file and a PDF without traces of a program: the files the website builds have none, and the check of the server (file-traces.mjs) finds
// every kind of trace. What the tool builds is tested in applyjet/tests/test_truth.py; FILES=<folder> reads such files here too.
// That a file of the tool with a trace is refused stands in check-agent-link.mjs and check-cv-window.mjs, the line in the panel in check-cv-panel.mjs.
const read = (name) => readFile(new URL('./' + name, import.meta.url), 'utf8');
const source = "const PDF_TYPE = 'application/pdf';\n" + await read('common.mjs') + '\n' + await read('application-service.mjs') + '\n' + await read('customer-services.mjs') + '\n' + await read('file-traces.mjs');
const context = { TextEncoder, TextDecoder, Response, DecompressionStream, Uint8Array, DataView, crypto };
const run = (expression, values = {}) => runInNewContext(source + '\n;' + expression, { ...context, ...values });
const PDF = 'application/pdf', WORD = 'word';
const traces = async (data, type, name = '') => [...await run('fileTraces(DATA, TYPE, NAME)', { DATA: new Uint8Array(data), TYPE: type, NAME: name })];

// ---------- 1. What the website builds, opened here without the code that wrote it ----------
const profile = { name: 'Łukasz Nguyễn', email: 'lukasz.nguyen@example.com', phone: '+353 87 000 0000', city: 'Dublin', experience: 'Analyst who turns sales data into weekly reports.',
  skills: 'Excel, SQL, Python', currentTitle: 'Junior Analyst', currentEmployer: 'Example Data Co', educationLevel: 'bachelor', educationSubject: 'Business Analytics', educationSchool: 'Example University', educationYear: 2019,
  facts: 'Built SQL reports for 12 sales teams\nTested ChatGPT and Copilot for the support team' };
const doc = run('serviceDocument(JOB, PROFILE)', { JOB: { role: 'Data Analyst', company: 'Brightwater Analytics Ltd', required: ['SQL'], cover: false }, PROFILE: profile });
const parts = new Map(), bytes = Buffer.from(doc.docx);
let at = bytes.readUInt32LE(bytes.length - 6);
while (bytes.readUInt32LE(at) === 0x02014b50) {
  const [name, extra, note, from] = [bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30), bytes.readUInt16LE(at + 32), bytes.readUInt32LE(at + 42)];
  assert.deepEqual([bytes.readUInt16LE(at + 12), bytes.readUInt16LE(at + 14), extra, note, bytes.readUInt32LE(at + 38)], [0, 0x21, 0, 0, 0], 'no time of packing, no note and no rights of a computer');
  const start = from + 30 + bytes.readUInt16LE(from + 26) + bytes.readUInt16LE(from + 28);
  parts.set(bytes.subarray(at + 46, at + 46 + name).toString(), bytes.subarray(start, start + bytes.readUInt32LE(from + 18)).toString());
  at += 46 + name;
}
assert.deepEqual([...parts.keys()].sort(), ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/numbering.xml', 'word/styles.xml'], 'no app.xml, custom.xml, thumbnail or comments');
const core = parts.get('docProps/core.xml');
assert.match(core, /<dc:creator>Łukasz Nguyễn<\/dc:creator>/, 'the author is the customer');
assert.doesNotMatch(core, /created|modified|20\d\d-/, 'no date is written, so none is false');
for (const [name, text] of parts) {
  assert.doesNotMatch(text, /rsid|<!--|<w:(?:ins|del|moveFrom|moveTo)\b|[\u200b-\u200f\u2060\ufeff\u00ad]/, name);
  if (name !== 'word/document.xml') assert.doesNotMatch(text, /python|libreoffice|openai|chatgpt|claude|gradharbour|applyjet|generator/i, name);
}
assert.equal(Buffer.from(doc.pdf).toString('latin1').match(/\/(?:Producer|Creator|CreationDate|ModDate|Metadata)\b|gradharbour|applyjet/i), null);
assert.deepEqual(await traces(doc.docx, WORD), [], 'a CV may say that somebody worked with ChatGPT');
assert.deepEqual(await traces(doc.pdf, PDF), []);
console.log('Passed the files of the website: every part of the Word file and the PDF.');

// ---------- 2. Every kind of trace is found ----------
function zip(files, packed = true) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const file = Buffer.from(name), full = Buffer.from(text), body = packed ? deflateRawSync(full) : full, head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(packed ? 8 : 0, 8); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(full.length, 22); head.writeUInt16LE(file.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(packed ? 8 : 0, 10); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(full.length, 24); entry.writeUInt16LE(file.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(head, file, body); central.push(entry, file); offset += 30 + file.length + body.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}
const by = (name, more = '') => ({ 'docProps/core.xml': '<cp:coreProperties><dc:creator>' + name + '</dc:creator>' + more + '</cp:coreProperties>' });
const text = (more) => ({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Claude, ChatGPT and python-docx at work</w:t></w:r>' + more + '</w:p></w:body></w:document>' });
const clean = { '[Content_Types].xml': '<Types/>', ...text(''), ...by('Nora Byrne') };
assert.deepEqual(await traces(zip(clean), WORD), []);
assert.deepEqual(await traces(zip(clean, false), WORD), [], 'parts that are not packed');
assert.deepEqual(await traces(zip({ ...clean, ...by('Claude Martin') }), WORD), [], 'a customer may be called Claude');
assert.deepEqual(await traces(zip({ ...clean, ...by('Claude') }), WORD, 'Claude'), [], 'also one who wrote no other name');
assert.deepEqual(await traces(zip({ ...clean, ...by('Claude') }), WORD, 'Nora Byrne'), ['docProps/core.xml names claude']);
for (const [more, said] of [
  [by('python-docx'), /core\.xml names python-docx/], [by('Claude'), /names claude/], [by('Nora Byrne', '<dc:description>generated by a program</dc:description>'), /names generated by/],
  [by('Nora Byrne', '<dcterms:created>2013-12-23T23:15:00Z</dcterms:created>'), /date of a template/],
  [{ 'docProps/app.xml': '<Properties/>' }, /part docProps\/app\.xml/], [{ 'docProps/custom.xml': '<Properties/>' }, /part docProps\/custom/], [{ 'customXml/item1.xml': '<a/>' }, /part customXml/],
  [{ 'docProps/thumbnail.jpeg': 'x' }, /part docProps\/thumbnail/], [{ 'word/comments.xml': '<w:comments/>' }, /part word\/comments/], [{ 'word/people.xml': '<a/>' }, /part word\/people/],
  [text('<w:ins w:id="1"/>'), /change that was followed/], [text('<w:commentReference w:id="1"/>'), /has a comment/], [text('<w:bookmarkStart w:id="0" w:name="docx4j"/>'), /names docx4j/],
  [text('<w:r w:rsidR="00AB12CD"/>'), /marks of editing/], [text('<!-- made here -->'), /note of a program/], [text('<w:t>a\u200bb</w:t>'), /nobody sees/], [text('<w:t>a\u{e0041}b</w:t>'), /nobody sees/],
  [{ 'word/settings.xml': '<w:settings><w:rsids/></w:settings>' }, /settings\.xml has marks/],
]) assert.match((await traces(zip({ ...clean, ...more }), WORD)).join('; '), said);
assert.deepEqual(await traces(zip({ ...clean, ...text('<w:insideH w:val="single"/><w:delText/>') }), WORD), [], 'a line of a table is no change that was followed');
assert.deepEqual(await traces(zip({ ...clean, ...text('<w:t>می\u200cخواهم</w:t>') }), WORD), [], 'a joiner that Persian needs');
// A file that cannot be read is never called clean, and one that unpacks to more than it says is stopped.
// A link in a CV goes where the customer wants: its address is no detail of the file. The kind of a part still is.
const rel = (more) => ({ 'word/_rels/document.xml.rels': '<Relationships><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + more + '/></Relationships>' });
assert.deepEqual(await traces(zip({ ...clean, ...rel('hyperlink" Target="https://www.linkedin.com/in/claude-martin" TargetMode="External"') }), WORD), [], 'a link with a name in it');
assert.match((await traces(zip({ ...clean, ...rel('x" Target="docx4j.xml"') }), WORD)).join(), /names docx4j/);
const cut = zip(clean), bomb = zip({ ...clean, 'word/document.xml': 'x'.repeat(5000) });
cut.writeUInt32LE(5, cut.length - 6);
bomb.writeUInt32LE(20, bomb.indexOf(Buffer.from([0x50, 0x4b, 1, 2]), bomb.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 4) + 24);
for (const file of [cut, bomb, Buffer.from('hello')]) assert.deepEqual(await traces(file, WORD), ['the Word file could not be read']);

const pdf = (info, stream = 'BT ET') => Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj << /Title (Resume) ' + info + ' >> endobj\n2 0 obj << >>\nstream\n' + stream + '\nendstream endobj\n%%EOF', 'latin1');
assert.deepEqual(await traces(pdf('/Author (Claude Martin)', 'skia /Producer'), PDF), [], 'what is inside the pages is packed, and no detail');
assert.deepEqual(await traces(pdf('/Author (Jasper)'), PDF, 'Jasper'), []);
assert.deepEqual(await traces(pdf('/A << /S /URI /URI (https://github.com/nora/gemini-app\\(2\\)) >>'), PDF), [], 'a link in the PDF');
for (const [info, said] of [['/Producer (LibreOffice 25.2)', /has Producer; the PDF names libreoffice/], ['/Creator (Writer)', /has Creator/], ['/CreationDate (D:2026)', /has CreationDate/], ['/ModDate (D:2026)', /has ModDate/],
  ['/Metadata 4 0 R', /has Metadata/], ['/PieceInfo << >>', /has PieceInfo/], ['/Author (Skia)', /names skia/], ['/Author <FEFF0053006B00690061>', /names skia/], ['>> endobj\n% ReportLab made this\n3 0 obj <<', /names reportlab; the PDF has a note/], ['/Type /ObjStm', /could not be read/]])
  assert.match((await traces(pdf(info), PDF)).join('; '), said);
// The Worker has 10 ms: a large or broken file is told apart in one pass, and more text than any CV has is not unpacked. The limits here are wide, they only catch a way that grows with the square.
for (const [name, file, type, said] of [
  ['a PDF whose streams never end', Buffer.from('stream\n'.repeat(70000)), PDF, []], ['a PDF of pictures', Buffer.concat([pdf('/Author (Nora)'), Buffer.alloc(4e6, 'a b '), pdf('')]), PDF, []],
  ['a zip without an end', Buffer.alloc(2e6, 'PK'), WORD, ['the Word file could not be read']], ['a text of 11 MB', zip({ ...clean, 'word/document.xml': '<w:p/>'.repeat(1.9e6) }), WORD, ['the Word file could not be read']],
]) {
  const begun = process.cpuUsage(), found = await traces(file, type), spent = process.cpuUsage(begun);
  assert.deepEqual(found, said, name);
  assert.ok(spent.user + spent.system < 400000, name + ' took ' + (spent.user + spent.system) / 1000 + ' ms');
}
assert.deepEqual(await traces(zip({ ...clean, 'word/media/image1.bmp': Buffer.alloc(13e6) }), WORD), [], 'a picture is not opened, however large it unpacks');
console.log('Passed the check of the server: it finds every kind of trace and leaves the text of the CV alone.');

for (const name of process.env.FILES ? (await readdir(process.env.FILES)).filter((item) => /\.(docx|pdf)$/.test(item)) : []) {
  const data = await readFile(process.env.FILES + '/' + name), start = performance.now(), found = await traces(data, name.endsWith('.pdf') ? PDF : WORD);
  console.log(name, data.length, Math.round(performance.now() - start) + ' ms', found.length ? found : 'no traces');
}
