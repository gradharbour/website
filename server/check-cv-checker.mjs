import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

// The free CV checker (dist/cv-score.js, shown by dist/preview.js on the home page) follows Irish CV rules: a photo,
// date of birth, age, marital status, nationality, gender, religion or PPS number costs points, each with a tip that
// says Irish CVs leave it out. An optional job advert gives a "Keyword match": the skills the advert asks for (after
// its benefits, equal-opportunity and legal text is removed), matched with true synonyms, and the ones missing.
const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));

const scorer = { window: {} };
runInNewContext(await read('dist/cv-score.js'), scorer);
const { score, match } = scorer.window.HBScore;
assert.equal(typeof match, 'function', 'HBScore.match(cvText, advertText) gives the keyword match');

const clean = [
  'Aoife Example', 'Dublin | +353 85 000 0000 | aoife@example.com | linkedin.com/in/aoife-example',
  'Profile', 'Data analyst with three years of reporting work for a single retail team in Dublin.',
  'Key Skills', 'SQL, Excel, Power BI, Python, stakeholder reporting',
  'Experience', 'Data Analyst | Example Retail Ltd | Jan 2022 - Present',
  '- Built 14 weekly sales dashboards in Power BI for 6 store managers using SQL views.',
  '- Cut month-end reporting time by 30% by automating 9 Excel workbooks with Python.',
  '- Analysed 2 years of till data to find 12 slow-moving lines, saving €40,000 in stock.',
  '- Trained 20 staff on the new dashboards across 4 sites in 2023.',
  'Junior Analyst | Example Foods | Jun 2020 - Dec 2021',
  '- Prepared 25 weekly stock reports for 3 buyers using Excel and SQL.',
  '- Reduced data entry errors by 15% by building a single input template for the team.',
  'Education', 'BSc Business Information Systems | Example University | 2016 - 2020',
].join('\n') + '\n' + 'Delivered clear weekly reporting for managers across many stores in the Dublin region every week.\n'.repeat(20);

const cleanResult = plain(score(clean));
const irish = (result) => result.fixes.filter((fix) => fix.startsWith('Irish CVs leave out'));
assert.deepEqual(irish(cleanResult), [], 'a clean CV gets no Irish rule tips ("a single retail team" is not a marital status)');

// Photo, date of birth and "Married": clearly lower than the same CV without them.
const personal = clean.replace('Dublin | +353', 'Date of birth: 4 May 1999\nMarital status: Married\nDublin | +353');
const personalResult = plain(score(personal, { photo: true }));
assert.ok(personalResult.score <= cleanResult.score - 20, `photo + DOB + Married ${personalResult.score} vs clean ${cleanResult.score}`);
assert.equal(irish(personalResult).length, 3, JSON.stringify(personalResult.fixes));
assert.ok(irish(personalResult).some((fix) => /photo/i.test(fix)));
assert.ok(irish(personalResult).some((fix) => /date of birth/i.test(fix)));
assert.ok(irish(personalResult).some((fix) => /marital status/i.test(fix)));
// Each fix still comes with the points it can add, so the list and the gains stay in step.
assert.equal(personalResult.fixes.length, personalResult.gains.length);
const part = personalResult.parts.find((item) => item.id === 'personal');
assert.ok(part && part.points < 0, 'the breakdown shows the points the personal details cost');
assert.equal(cleanResult.parts.some((item) => item.id === 'personal'), false, 'no Irish rules row when nothing is wrong');

// Every other personal detail Irish CVs leave out.
for (const [line, word] of [
  ['Nationality: Brazilian', /nationality/i], ['Age: 26', /age/i], ['Gender: Female', /gender/i], ['Religion: Catholic', /religion/i],
  ['PPS number: 1234567TA', /PPS/], ['Single', /marital status/i], ['DOB 04/05/1999', /date of birth/i],
]) {
  const result = plain(score(clean.replace('Dublin | +353', line + '\nDublin | +353')));
  assert.equal(irish(result).length, 1, line + ' ' + JSON.stringify(result.fixes));
  assert.match(irish(result)[0], word, line);
  assert.ok(result.score < cleanResult.score, line);
}

// The job advert: benefits, equal-opportunity and legal text are removed before keywords are taken.
const advert = [
  'Data Analyst, Dublin',
  'What you will do',
  '- Build reports in MS Excel and PowerBI.',
  '- Query Postgres databases and write JS for small web tools.',
  '- Work with the customer service team on weekly numbers.',
  'Requirements',
  '- A BEng in a numerate subject.',
  'Benefits',
  '- Free Python and Tableau courses, pension and health insurance.',
  'We are an equal opportunity employer. We welcome applicants with Salesforce or SAP experience regardless of age, gender or disability.',
  'By applying you accept our privacy notice and GDPR terms. Recruitment agencies: no Kubernetes CVs please.',
].join('\n');
const full = plain(match('Skills: Microsoft Excel, Power BI, PostgreSQL, JavaScript, client service. Bachelor of Engineering 2020.', advert));
const terms = full.keywords.map((item) => item.term);
for (const extra of ['Python', 'Tableau', 'Salesforce', 'SAP', 'Kubernetes']) assert.ok(!terms.includes(extra), extra + ' comes from benefits or legal text');
for (const wanted of ['Excel', 'Power BI', 'PostgreSQL', 'JavaScript', 'Customer service', 'Bachelor of Engineering']) {
  assert.ok(terms.includes(wanted), wanted + ' is an advert keyword: ' + terms.join(', '));
}
assert.deepEqual(full.missing, [], 'synonyms count: MS Excel = Microsoft Excel, PowerBI = Power BI, Postgres = PostgreSQL, JS = JavaScript, client service = customer service, BEng = Bachelor of Engineering');
assert.equal(full.percent, 100);
const partial = plain(match('Skills: Excel and SQL.', advert));
assert.ok(partial.missing.includes('Power BI') && partial.missing.includes('JavaScript'));
assert.ok(partial.found.includes('Excel'));
assert.ok(partial.percent > 0 && partial.percent < 50, String(partial.percent));
// Short words in other words are not matches: "js" inside "adjust", "excel" inside "excellent".
const loose = plain(match('I adjust plans and give excellent service.', 'Strong Excel and JavaScript skills are needed for this role every day.'));
assert.deepEqual(loose.found, []);
assert.equal(plain(match('Anything at all', 'We offer a pension, health insurance and free lunches.')).keywords.length, 0);

// A Word CV with a picture inside is read as having a photo.
const JSZip = createRequire(import.meta.url)('../dist/jszip-3.10.1.js');
assert.ok(JSZip, 'JSZip loads for the test');
const docx = async (withPhoto) => {
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>' + 'Experience in Dublin. '.repeat(30) + '</w:t></w:r></w:p></w:body></w:document>');
  if (withPhoto) zip.file('word/media/image1.jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return { name: 'cv.docx', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
};
const reader = { window: { JSZip }, TextDecoder, Uint8Array, Promise };
runInNewContext(await read('dist/cv-score.js'), reader);
assert.equal((await reader.window.HBScore.readFile(await docx(true))).photo, true);
assert.equal((await reader.window.HBScore.readFile(await docx(false))).photo, false);

// The page: an optional "Job advert" box with a label and no example text, and the result says "Keyword match".
const index = await read('dist/index.html');
const box = /<textarea[^>]*id="cv-advert-text"[^>]*>/.exec(index)?.[0];
assert.ok(box, 'the CV checker has a job advert box');
assert.doesNotMatch(box, /placeholder=/, 'labels only, no example text');
assert.match(index, /<label for="cv-advert-text">Job advert<\/label>/);
assert.match(index, /id="score-keywords"/);
const preview = await read('dist/preview.js');
assert.match(preview, /HBScore\.match\(/);
assert.match(preview, /Keyword match/);
assert.match(preview, /photo/);
const cvPanel = index.slice(index.indexOf('id="cv"'), index.indexOf('id="cv-reset"'));
for (const text of [cvPanel, preview, await read('dist/cv-score.js')]) assert.doesNotMatch(text, /ATS score/i, 'the checker never calls it an ATS score');

// Staff screens: one file says what a score means (dist/staff-scores.js), with the server's own numbers. ATS Hound: the server refuses
// a new CV under the lowest score (AGENT_ATS_FLOOR), the CV maker takes nothing under it and aims for the goal (applyjet/). A requirements match (%) keeps 80 and 65.
const { KEPT_MISSING, SCORERS, scoreText, scoreTip, scoreTone, scoreWord, wordsGained } = await import('../dist/staff-scores.js');
const inFile = async (path, rule) => Number(rule.exec(await read(path))[1]);
assert.equal(SCORERS['ats-hound'].lowest, await inFile('server/agents.mjs', /^const AGENT_ATS_FLOOR = (\d+);/m), 'the page and the server hold the same lowest score');
assert.equal(SCORERS['ats-hound'].lowest, await inFile('applyjet/tools/gradharbour.py', /^ATS_LOWEST = (\d+)/m), 'and so does the CV maker');
assert.equal(SCORERS['ats-hound'].goal, await inFile('applyjet/gradharbour/rules/CV-RULES.md', /aim (\d+) \(`resume\.limits\.aim`\)/), 'the page and the CV maker hold the same goal');
for (const [kind, goal, lowest, words] of [['ats-hound', 85, 60, ['Good', 'Below the goal', 'Not accepted']], ['requirements', 80, 65, ['Good', 'Below the goal', 'Low']]]) {
  for (let score = 0; score <= 100; score++) {
    const step = score >= goal ? 0 : score >= lowest ? 1 : 2;
    assert.deepEqual([scoreTone(score, kind), scoreWord(score, kind)], [['good', 'warn', 'bad'][step], words[step]], kind + ' ' + score);
  }
}
// One customer's own limits. Under the lowest score is never good, also when the CV was measured against a lower goal.
assert.deepEqual([[89, { goal: 90, lowest: 70 }], [90, { goal: 90, lowest: 70 }], [69, { goal: 90, lowest: 70 }], [82, { goal: 80, lowest: 85 }], [85, { goal: 80, lowest: 85 }], [84, {}]].map(([score, own]) => scoreTone(score, 'ats-hound', own)),
  ['warn', 'good', 'bad', 'bad', 'good', 'warn']);
// The scorer stands beside every score, so two kinds are never read as one number.
assert.deepEqual([scoreText(88, 'ats-hound'), scoreText(72, 'requirements'), scoreText(70, null)], ['ATS Hound 88', 'Requirements 72%', 'Unknown scorer 70']);
assert.deepEqual([scoreTone(90, null), scoreWord(90, null)], ['muted', ''], 'a score without a scorer is not judged');
assert.equal(scoreTip(72, 'ats-hound'), 'Below the goal: ATS Hound score out of 100, the goal is 85, a new CV needs 60 or more');
assert.equal(scoreTip(72, 'requirements'), 'Below the goal: share of the advert\u2019s listed requirements found in the CV, the goal is 80%');
assert.equal(scoreTip(72, 'ats-hound', { goal: 70, lowest: 65 }), 'Good: ATS Hound score out of 100, the goal is 70, a new CV needs 65 or more', 'the tip names the limits it is judged by');
// Two versions beside each other: a word counts as won only when the new CV is known to have it. The server keeps the first 20 missing words, so
// with a full list a word that is not on it can be missing all the same.
assert.equal(KEPT_MISSING, await inFile('server/agents.mjs', /report\.missing\.map\(.*\.slice\(0, (\d+)\)/m), 'the page and the server hold the same length of the list');
const words = (n, from = 0) => Array.from({ length: n }, (_, i) => 'word ' + (from + i));
assert.deepEqual(wordsGained({ missing: ['sql'] }, { missing: ['SQL', 'dbt'] }), ['dbt'], 'a whole list: what is not on it is there');
assert.deepEqual(wordsGained({ missing: words(20) }, { missing: ['dbt'] }), [], 'a full list: nobody knows');
assert.deepEqual(wordsGained({ missing: words(20), matched: ['DBT'] }, { missing: ['dbt', 'looker'] }), ['dbt'], 'but what was found is known');
// Both screens that show scores take the limits from there and hold none of their own.
for (const file of ['dist/staff-command.js', 'dist/staff-customer-kit.js']) {
  const code = await read(file);
  assert.match(code, /from '\/staff-scores\.js'/, file + ' takes the limits from the shared file');
  assert.doesNotMatch(code, /score >= ?\d|\b85\b/, file + ' holds no limit of its own');
}

console.log('Passed CV checker: Irish rules (photo, date of birth, age, marital status, nationality, gender, religion, PPS) cost points with a tip each; job advert keyword match with synonyms, benefits and legal text removed.');
