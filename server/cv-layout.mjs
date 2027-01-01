// "Layout" of a tailored CV (dist/staff-cv-layout.js): the space around the page, font, sizes, colours and gaps, on the real pages. The words never change here. They come
// from the database and not from the request, so nobody can put other words into a file this way.
//   GET  /api/staff/cvs/:id/layout             the words of the CV, the layout it has, and the ones to begin with. formats: what it can be read and approved in, for a customer with more than one format (cv-formats.mjs)
//   POST /api/staff/cvs/:id/files/word|pdf|html|tex   { layout }: the CV as a file in this layout. Nothing is kept
//   POST /api/staff/cvs/:id/layout             { layout, takeBack? }: a new version with this layout, as Word and PDF, with the words, the score and the letter of the one before it
// The lines and the measures are those of dist/staff-cv-draw.js, the files are written by cv-files.mjs. For owners and admins ('ops').
const CV_FILES = {
  word: { type: DOCX_TYPE, end: '.docx' }, pdf: { type: PDF_TYPE, end: '.pdf' }, html: { type: 'text/html; charset=utf-8', end: '.html' }, tex: { type: 'application/x-tex; charset=utf-8', end: '.tex' },
};
// What a scorer said about the file before, not about its words: a new file has other pages and nobody measured it.
const CV_FILE_CHECKS = ['read_back', 'format', 'length', 'pages', 'lint', 'details', 'traces'];

const cvLayoutRow = (env, id) => stmt(env.DB, `SELECT v.id, v.candidate_id AS candidateId, v.match_id AS matchId, v.filename, v.docx_filename AS wordName, v.made_json AS made, v.ats_score AS score, v.ats_kind AS scoreKind, v.ats_detail_json AS detail, v.ats_missing_json AS missing,
    papers.source_text AS source, ${LETTER_FILES}, COALESCE(${CUSTOMER_NAME}, c.email) AS name, ap.profile_json AS profile, ${applicationEmailSql('c')} AS email, m.review_cv_id AS newest, m.decision, m.closed_at AS closedAt, q.state AS queue, q.taken_by, q.taken_at,
    EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AS sent, EXISTS (SELECT 1 FROM engine_orders o WHERE o.match_id = m.id AND o.candidate_id = m.candidate_id AND o.kind IN ('cv', 'edit') AND o.state IN ('waiting', 'taken') AND o.expires_at > ?2) AS asked
  FROM application_cv_versions v JOIN matches m ON m.id = v.match_id AND m.candidate_id = v.candidate_id JOIN candidates c ON c.id = v.candidate_id ${CUSTOMER_NAME_JOINS}
    LEFT JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN cv_papers papers ON papers.version_id = v.id WHERE v.id = ?1 AND ${CV_PANEL_KEPT}`, id, now()).first();

// Why no new version can be made from this one, or null. Its files can be taken in any layout all the same.
function cvLayoutNo(row) {
  if (row.newest !== row.id) return 'There is a newer version of this CV. Open it and change that one.';
  return row.asked ? 'A new version of this CV is being written. Wait for it, then choose its layout.' : cvRoleNo(row);
}

// ---------- What stands above the first heading, and the paper ----------
// The tool wrote the contact line into the Word file from the details of that day, and under the name the job title it chose, so both are read there. Without a Word file it is made from the details of today.
const CV_CONTACT = /@|linkedin\.com|\+?\d[\d ()./-]{6,}\d/i;
const cvUnescaped = (xml) => xml.replace(/<[^>]+>/g, '').replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (all, sign) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[sign.toLowerCase()] ?? String.fromCodePoint(sign[1].toLowerCase() === 'x' ? parseInt(sign.slice(2), 16) : Number(sign.slice(1))));
async function cvWordHead(env, id) {
  try {
    const file = await env.BUCKET.get(cvDocxKey(id));
    const xml = await traceParts(new Uint8Array(await file.arrayBuffer())).find(([name]) => name === 'word/document.xml')[1]();
    const width = Number(/<w:pgSz\b[^>]*\bw:w="(\d+)"/.exec(xml)?.[1]), lines = [];
    for (const [paragraph] of xml.slice(0, 40000).matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
      if (/<w:pStyle w:val="Heading1"/.test(paragraph) || lines.length > 5) break;
      lines.push((paragraph.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/g) || []).map(cvUnescaped).join(''));
    }
    const at = lines.findIndex((line, index) => index && CV_CONTACT.test(line));
    return { contact: lines[at]?.trim() ?? null, headline: at === 2 ? lines[1].trim() : '', paper: Math.abs(width - 12240) < 40 ? 'Letter' : 'A4' };
  } catch { return { contact: null, headline: '', paper: 'A4' }; }
}
// One look writes the headline in capitals. The words of the CV have it, or the same title, as it is written.
const cvHeadline = (read, source) => (read ? Array.from(source.matchAll(/^(?:\**headline\s*:\**\s*(.+?)\**|\*\*(.+?)\*\*|#{3,}\s+(.+?))\s*$/gim), ([, ...told]) => told.find(Boolean)).find((title) => title.toLowerCase() === read.toLowerCase()) ?? read : '');
async function cvContactOf(env, row, values) {
  const details = jsonOr(row.profile, {}) || {}, short = (address) => String(address || '').replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/+$/, '');
  const known = { city: details.city, phone: details.phone, email: row.email, linkedin: short((await linkedinFor(env.DB, row.candidateId)).url), website: short(details.portfolio) };
  const shown = ENGINE_BY_KEY.get('resume.contact').standard;
  return (values['resume.contact'] ?? shown).map((key) => String(known[key] || '').trim()).filter(Boolean).join(values['resume.contact_sep'] ?? '  |  ');
}

// The sections that are switched off, the names the customer has for them, and their own order: from the values the CV was made with.
function cvSectionsOf(values) {
  const off = [], names = {};
  for (const entry of cvTemplateEntries()) {
    const [, id, what] = /^resume\.sections\.([a-z]+)\.(on|l)$/.exec(entry.key) || [], value = values[entry.key];
    if (what === 'on' && value === false) off.push(id);
    if (what === 'l' && value && value !== entry.standard) names[id] = value;
  }
  return { off, names, order: Array.isArray(values['gh.sections']) ? values['gh.sections'] : null };
}

// Everything the pages of this CV are drawn from. layout: the one it has now.
async function cvLayoutPage(env, id) {
  const row = await cvLayoutRow(env, id);
  if (!row) fail(404, 'This CV was not found.');
  if (!row.source) fail(409, CV_NO_WORDS);
  const made = jsonOr(row.made, null), values = made?.values || {}, head = await cvWordHead(env, id);
  const plain = layoutOf(values, head.paper);
  const page = { name: cvSeen(row.name).trim(), headline: cvHeadline(head.headline, row.source), contact: head.contact ?? await cvContactOf(env, row, values), source: row.source, sections: cvSectionsOf(values) };
  return { row, made, page, plain, paper: head.paper, layout: cvLayoutKept(made?.layout, plain) ?? plain };
}
// A layout that was kept with a CV. A setting that came later has the value it has without one.
const cvLayoutKept = (layout, plain) => (layout ? layoutClean({ ...plain, ...layout }).layout ?? null : null);

async function cvLayoutView(env, id) {
  const { row, made, page, plain, paper, layout } = await cvLayoutPage(env, id);
  const db = gatherReads(env.DB), { one, list } = readTogether(db);
  const [templates, last, formats] = await Promise.all([list(CV_TEMPLATES_OF, row.candidateId),
    one("SELECT json_extract(v.made_json, '$.layout') AS layout FROM application_cv_versions v WHERE v.candidate_id = ?1 AND v.id <> ?2 AND json_extract(v.made_json, '$.layout') IS NOT NULL ORDER BY v.created_at DESC LIMIT 1", row.candidateId, id),
    cvWaits({ ...row, newest: row.newest === row.id }) ? cvFormatsFor(db, row.candidateId, paper) : []]);
  const looks = [{ id: 'made', name: made?.template?.name ? 'Its template: ' + made.template.name : 'As it was made', layout: plain },
    { id: 'last', name: 'The last one used for this customer', layout: cvLayoutKept(jsonOr(last?.layout, null), plain) },
    ...Object.keys(CV_LOOKS).map((look) => ({ id: look, name: cvLookName(look), layout: layoutOf(cvTemplateFull({}, look), paper) })),
    ...templates.map(cvTemplateRow).filter((item) => !item.archivedAt).map((item) => ({ id: item.id, name: item.name, layout: layoutOf(cvTemplateFull(item.values), paper) }))].filter((item) => item.layout);
  return json({ cv: { id: row.id, filename: row.filename }, customer: { id: row.candidateId, name: row.name }, page, layout, own: Boolean(made?.layout), looks, no: cvLayoutNo(row), takeBack: row.decision === 'approved', print: typeof env.BROWSER?.fetch === 'function',
    ...(formats.length ? { formats: { files: cvMadeLook(made), list: formats.map(({ id: look, name, layout: drawn, mark }) => ({ id: look, name, layout: drawn, mark })) } } : {}) });
}

// ---------- The files ----------
// The letters of a font that the printing browser does not have, from the files of the site (scripts/cv-fonts.py). null where it has the font.
async function cvFontOf(env, url, layout) {
  const font = CV_FONTS[layout.font], path = '/staff-cv-font-' + font.file + '.txt', entry = font.file && computerFiles?.get(path);
  if (!entry) return null;
  const text = entry.external ? await (await env.ASSETS.fetch(new Request(new URL(path, url)))).text() : entry.content;
  const [, regular, bold] = text.split('\n').map((line) => line.trim());
  return { called: font.called, regular, bold };
}
const cvAbout = (name) => ({ name, title: 'Resume - ' + name });
async function cvLayoutFile(env, url, kind, page, layout) {
  const about = cvAbout(page.name), lines = cvDraw(page, layout);
  if (kind === 'word') return cvWordFile(about, lines, layout);
  if (kind === 'tex') return new TextEncoder().encode(cvTexFile(about, lines, layout));
  const html = cvPageFile(about, lines, layout, await cvFontOf(env, url, layout));
  return kind === 'html' ? new TextEncoder().encode(html) : cvPrint(env, html, page.name);
}
async function cvLayoutSent(request) {
  const data = await readJson(request, 8192), { layout, wrong } = layoutClean(data.layout);
  if (!layout) fail(422, 'The value of "' + wrong + '" is not one that a layout can have.');
  return { data, layout };
}

async function cvLayoutDownload(request, env, url, user, id, kind) {
  const { layout } = await cvLayoutSent(request), { row, page } = await cvLayoutPage(env, id), { type, end } = CV_FILES[kind];
  const bytes = await cvLayoutFile(env, url, kind, page, layout);
  await run(auditStaff(env.DB, user, 'CV downloaded', id, now()));
  return cvAnswer(bytes, { filename: row.filename.replace(/\.pdf$/i, '') + end, bytes: bytes.byteLength }, type);
}

// ---------- A new version ----------
const cvPages = (pdf) => (new TextDecoder('latin1').decode(pdf).match(/\/Type ?\/Page\b(?!s)/g) || []).length;
async function cvLayoutSave(request, env, url, user, id) {
  const { data, layout } = await cvLayoutSent(request), paged = await cvLayoutPage(env, id), { row, made, layout: before } = paged;
  if (data.takeBack !== undefined && typeof data.takeBack !== 'boolean') fail(422, 'Send takeBack as true or false.');
  const no = cvLayoutNo(row);
  if (no) fail(409, no);
  if (row.decision === 'approved' && !data.takeBack) fail(409, 'This role is approved. A new layout takes the approval back, and the team decides again.');
  if (CV_FIELDS.every(({ key }) => layout[key] === before[key])) fail(422, 'The CV has this layout already.');
  const { from, ...kept } = made || { by: 'tool' }; // from: it was one format of a version before it (cv-formats.mjs), and this one is no format any more
  const { cv, pages } = await cvLayoutKeep(env, url, user, paged, layout, { ...kept, layout });
  return json({ cv: { id: cv.id, filename: cv.filename }, pages }, 201);
}

// The settings that say how a finished CV looks, the paper among them: another format replaces these and nothing else (cv-formats.mjs).
const cvLookSetting = ({ key, group }) => group === 'look' || key === 'resume.page';
// The CV in another layout as its newest version: Word and PDF, with the words, the score and the letter of the one before it. paged: that one, as cvLayoutPage reads it. made: what is written down about its look.
// pending and more: with the approval in the same step (cvFormatApprove, cv-formats.mjs).
async function cvLayoutKeep(env, url, user, { row, page }, layout, made, { pending = false, more = () => [] } = {}) {
  const db = env.DB, id = row.id;
  if (!env.BUCKET) fail(503, 'CV storage is temporarily unavailable.');
  const word = await cvLayoutFile(env, url, 'word', page, layout), pdf = await cvLayoutFile(env, url, 'pdf', page, layout);
  await refuseTraces(word, DOCX_TYPE, page.name);
  await refuseTraces(pdf, PDF_TYPE, page.name);
  if (!hasDocxStructure(word) || !hasPdfStructure(pdf)) fail(503, CV_NO_PRINT);
  const cv = { id: crypto.randomUUID(), filename: row.filename, bytes: pdf.byteLength, createdAt: now() }, wordName = row.wordName || row.filename.replace(/\.pdf$/i, '') + '.docx';
  const detail = jsonOr(row.detail, null);
  if (detail) {
    delete detail.audit;
    if (Array.isArray(detail.checks)) detail.checks = detail.checks.filter((check) => !CV_FILE_CHECKS.includes(check.name));
    detail.pages = cvPages(pdf);
  }
  const [wordHash, hash, letters] = await Promise.all([serviceHex(word), serviceHex(pdf), Promise.all(Object.keys(LETTER_TYPES).filter((kind) => row[kind === 'docx' ? 'letterWord' : 'letterPdf']).map(async (kind) => [kind, await (await env.BUCKET.get(letterKey(id, kind)))?.arrayBuffer()]))]);
  const papers = 'source_text, gains_json, weak_json, letter_docx_name, letter_docx_bytes, letter_docx_sha256, letter_pdf_name, letter_pdf_bytes, letter_pdf_sha256', here = 'EXISTS (SELECT 1 FROM application_cv_versions WHERE id = ?1)';
  try {
    await env.BUCKET.put(cvDocxKey(cv.id), word, { httpMetadata: { contentType: DOCX_TYPE } });
    for (const [kind, body] of letters) if (body) await env.BUCKET.put(letterKey(cv.id, kind), body, { httpMetadata: { contentType: LETTER_TYPES[kind] } });
    await keepTailoredCv(env, user, { id: row.matchId, candidateId: row.candidateId }, { data: pdf, cv, sha256: hash, clean: true, from: id, pending, made: JSON.stringify(made),
      proof: { atsScore: row.score ?? undefined, atsKind: row.scoreKind, atsDetail: detail && JSON.stringify(detail), atsMissing: row.missing },
      more: (fresh, at) => [
        stmt(db, 'UPDATE application_cv_versions SET docx_key = ?2, docx_filename = ?3, docx_bytes = ?4, docx_sha256 = ?5, cover_letter_text = (SELECT cover_letter_text FROM application_cv_versions WHERE id = ?6) WHERE id = ?1', fresh, cvDocxKey(fresh), wordName, word.byteLength, wordHash, id),
        stmt(db, `INSERT INTO cv_papers (version_id, candidate_id, ${papers}, updated_at) SELECT ?1, candidate_id, ${papers}, ?3 FROM cv_papers WHERE version_id = ?2 AND ${here}`, fresh, id, at),
        ...more(fresh, at),
      ] });
  } catch (error) {
    for (const key of [cvDocxKey(cv.id), ...letterKeys(cv.id)]) await env.BUCKET.delete(key).catch(() => {});
    throw error;
  }
  return { cv, pages: cvPages(pdf) };
}

// null: not one of these addresses. part: what stands behind the id of the CV (cvPanelRoute).
function cvLayoutRoute(request, env, url, user, id, part) {
  if (part === 'layout') return request.method === 'GET' ? cvLayoutView(env, id) : cvLayoutSave(request, env, url, user, id);
  return part?.startsWith('files/') ? cvLayoutDownload(request, env, url, user, id, part.slice(6)) : null;
}
