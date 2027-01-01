import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { landList } from '../dist/countries.js';
import { iso, makeWorld } from '../scripts/data-world.mjs';

// The jobs in a customer's facts (server/fact-jobs.mjs). Every CV is refused by our own checks when they can't read the employers out of the facts, so a job that somebody wrote in
// another way is put into the one form that they read, without a word more or less, and facts with a job that nobody can read are not confirmed: the person hears how to write it.
// That the checks on the computers read what comes out is tested there (test_jobs_in_many_forms in applyjet/tests/test_gradharbour_run.py).
const source = await readFile(new URL('fact-jobs.mjs', import.meta.url), 'utf8');
const { factJobs, factJobsSay } = new Function('landList', source + '\nreturn { factJobs, factJobsSay };')(landList);
const words = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}.&'/-]*/gu) || []).map((word) => word.replace(/\.$/, '')).filter((word) => word !== 'at').sort().join(' '); // the bar stands for the "at" between title and employer
const read = (lines, head = '## Experience\n\n') => { const got = factJobs(head + lines); assert.equal(words(got.text), words(head + lines), 'no word more or less: ' + lines); assert.equal(factJobs(got.text).text, got.text, 'the second time changes nothing: ' + lines); return got; };

// ---------- Ways to write a job ----------
const DATA = ['Data Analyst', 'Example Logistik GmbH, Berlin', 'May 2021 to today'];
for (const [lines, ...job] of [
  ['### Data Analyst, Example Logistik GmbH, Berlin, May 2021 to today', ...DATA],
  ['### Data Analyst, Example Logistik GmbH, Berlin | May 2021 to today', ...DATA],
  ['### Data Analyst | Example Logistik GmbH, Berlin, May 2021 to today', ...DATA],
  ['Data Analyst at Example Logistik GmbH, Berlin (May 2021 to today)', ...DATA],
  ['**Data Analyst** – Example Logistik GmbH – Berlin – May 2021 to today', ...DATA],
  ['May 2021 to today: Data Analyst, Example Logistik GmbH, Berlin', ...DATA],
  ['### Data Analyst | May 2021 to today\nExample Logistik GmbH, Berlin', ...DATA],
  ['### Example Logistik GmbH, Berlin | May 2021 to today\nData Analyst', ...DATA],
  ['### Example Logistik GmbH, Berlin\n**Data Analyst**, May 2021 to today', ...DATA],
  ['Example Logistik GmbH, Berlin\n\nData Analyst, May 2021 to today', ...DATA],
  ['- Data Analyst\n\n### Example Logistik GmbH | Berlin | May 2021 to today', ...DATA],
  ['### Data Analyst, Example, Berlin, Germany, 2019–2021', 'Data Analyst', 'Example, Berlin, Germany', '2019–2021'],
  ['Software Engineer, Example, Inc., Austin, TX, 06/2019 - 08/2021.', 'Software Engineer', 'Example, Inc., Austin, TX', '06/2019 - 08/2021'],
  ['Shop Assistant (part time), The Example, Naas, Co. Kildare, Sept. 2019 – Jan. 2020', 'Shop Assistant (part time)', 'The Example, Naas, Co. Kildare', 'Sept. 2019 – Jan. 2020'],
  ['Test Engineer - Contract, Example Networks, Cork, January 2021 – February 2024', 'Test Engineer - Contract', 'Example Networks, Cork', 'January 2021 – February 2024'],
  ['Account Executive, Mid-Market, Example Ltd, Dublin, 2020 until now', 'Account Executive, Mid-Market', 'Example Ltd, Dublin', '2020 until now'],
  ['Manager, Example Ltd, 2019 - 2021', 'Manager', 'Example Ltd', '2019 - 2021'],
  ['- Data Analyst, Example Logistik GmbH, Berlin, May 2021 to today', ...DATA], // a job as a point of a list, where no job stands in another way
  ['* Data Analyst at Example Logistik GmbH, Berlin (May 2021 to today)', ...DATA],
  ['- Data Analyst | Example Logistik GmbH, Berlin | May 2021 to today', ...DATA],
]) {
  const got = read(lines + '\n- Builds 24 dashboards, reports and models');
  assert.deepEqual(got.jobs.map(({ title, company, dates }) => [title, company, dates]), [job], lines); assert.deepEqual(got.unread, [], lines);
  assert.match(got.text, /\n- Builds 24 dashboards, reports and models$/); assert.equal(got.text.includes(`### ${job.join(' | ')}\n`), true, lines + ' -> ' + got.text);
}
// The form that is read stays letter for letter, whatever the title is, with the company and the city in one part or in two.
for (const line of ['### Data Analyst | Example Ltd, Cork | Jan 2023 - Present', '### Kitchen Hand | Sample Foods | Cork | 2019 - 2020', '### Shop Assistant | Corner Shop, Cork | 2010']) { const got = read(line); assert.equal(got.text, '## Experience\n\n' + line); assert.equal(got.jobs.length, 1); assert.deepEqual(got.unread, []); }
// What can be read in two ways, or says only a part, is asked.
for (const line of ['### Manager, Customer Success, Example Software, Jan 2021 to today', 'Software Engineer, Payments, Example, Dublin, 2019 - 2021', '### Freelance Designer | 2019 - 2021', '### Data Analyst, Example Logistik GmbH, Berlin', 'Worked at Example 2020 to 2023', 'Career break, 2020 - 2021', 'Kitchen Hand, Sample Foods, Cork, 2019 - 2020']) {
  const got = read(line + '\n\n### Barista | Sample Coffee, Cork | 2017 - 2018'); assert.deepEqual([got.jobs.length, got.unread], [1, [line.replace('### ', '')]], line);
}
// What is no job is none: points with dates, other headings, studies, projects, the top of the page, and a line of many thousand letters.
for (const [lines, head] of [['### Barista | Sample Coffee, Cork | 2017 - 2018\n- Career break, 2020 - 2021\n- Grew sales by 20 percent from 2019 to 2021\n### Key achievements\n- Won a prize'], ['- BSc Marketing, Example University, 2016 - 2019', '## Education\n\n'], ['### Paper of the students | Example University | 2016 - 2019\nEditor, Example University, Cork, 2016 - 2019', '# Nora Demo\nCork, Ireland\n\n## Projects\n\n'],
  ['- Volunteer at the food bank, 2019 - 2021', '# Nora Demo\n\n## Other\n\n'], ['-'.repeat(60000)]]) assert.deepEqual(read(lines, head).unread, [], lines.slice(0, 80));
// Jobs as points of a list: each one is read, what was done there stays a point, also when it has dates, and one that can be read in two ways is asked. Where a job stands in another way, a point is none.
const points = read('- Data Analyst, Example Logistik GmbH, Berlin, May 2021 to today\n- Built weekly reports\n- Raised sales by 20 percent from 2021 to 2022\n- Barista at Sample Coffee, Cork (2019 - 2020)');
assert.deepEqual([points.jobs.map(({ title }) => title), points.unread], [['Data Analyst', 'Barista'], []]);
assert.match(points.text, /\n### Data Analyst \| Example Logistik GmbH, Berlin \| May 2021 to today\n- Built weekly reports\n- Raised sales by 20 percent from 2021 to 2022\n### Barista \| Sample Coffee, Cork \| 2019 - 2020$/);
assert.deepEqual(read('- Data Analyst, Example Ltd, 2021 to today\n- Manager, Customer Success, Example Software, 2019 - 2021').unread, ['Manager, Customer Success, Example Software, 2019 - 2021']);
assert.equal(read('### Barista | Sample Coffee, Cork | 2017 - 2018\n- Team Lead, Summer Festival, June 2017 to August 2017').jobs.length, 1);
// Facts without any heading, and points alone: no job can be read, so it is asked.
assert.deepEqual(read('Worked at Example 2020 to 2023\nTeam of 4', '').unread, ['Worked at Example 2020 to 2023']); assert.deepEqual(read('- Worked at Example from 2020 to 2023').unread, ['Worked at Example from 2020 to 2023']);
assert.equal(factJobsSay(read('- Worked at Example from 2020 to 2023')), 'No job can be read here, and without one every CV is refused: "Worked at Example from 2020 to 2023". Write each job in one line, like this: ### Data Analyst | Example Ltd, Cork | Jan 2023 - Present. What is no job goes under another heading, such as "## Other".');
assert.deepEqual([factJobs('').text, factJobs(null).text, factJobsSay(factJobs(''))], ['', '', '']);

// ---------- The same words for a title as in the program ----------
const program = await readFile(new URL('../applyjet/gradharbour/own_words.py', import.meta.url), 'utf8'), list = (text) => [...text.matchAll(/'([^'\n]*)'|r"([^"\n]*)"/g)].map(([, a, b]) => a ?? b).join('').replace(/^\\+b\(\?:|\)\\+b$/g, '').split('|').filter(Boolean).sort();
const ours = list(source.match(/const FJ_ROLE = new RegExp\('\\\\b\(\?:' \+ \(([\s\S]*?)\) \+/)[1]), theirs = list(program.match(/\nROLE = re\.compile\(([\s\S]*?), re\.I\)/)[1]);
assert(ours.length > 100); assert.deepEqual(ours, theirs, 'the words of ROLE in applyjet/gradharbour/own_words.py and of FJ_ROLE in server/fact-jobs.mjs');

// ---------- On the website ----------
const { add, call, row } = await makeWorld(['use']), path = '/api/staff/candidates/ada/facts', save = (data, status = 200) => call(path, { method: 'PUT', data, who: 'owner' }, status);
const typed = '# Ada Demo\n\n## Experience\n### Data Analyst, Example Logistik GmbH, Berlin, May 2021 to today\n- Builds dashboards\n\n## Education\n- BSc, 2016 - 2019';
const first = await save({ version: 0, text: typed, confirm: true });
assert.deepEqual([first.state, first.ask, first.jobs.map(({ title, company, dates }) => [title, company, dates])], ['confirmed', '', [DATA]]);
assert.equal(row("SELECT confirmed_text AS text FROM customer_facts WHERE candidate_id = 'ada'").text, typed.replace('### Data Analyst, Example Logistik GmbH, Berlin, May', '### Data Analyst | Example Logistik GmbH, Berlin | May'));
// One job can be read and one cannot: nothing is confirmed, and the sentence says which one and how. As a draft it is kept, and the page says it there too.
const odd = typed + '\n\n## Work history\nManager, Customer Success, Example Software, 2019 - 2021';
const SAYS = 'This cannot be read as a job: "Manager, Customer Success, Example Software, 2019 - 2021". Write each job in one line, like this: ### Data Analyst | Example Ltd, Cork | Jan 2023 - Present. If it is no job, begin the line with "- ".';
assert.equal((await save({ version: first.version, text: odd, confirm: true }, 422)).error, SAYS); assert.equal((await call(path, { who: 'owner' })).version, first.version);
const draft = await save({ version: first.version, text: odd }); assert.deepEqual([draft.state, draft.ask, draft.jobs.length], ['check', SAYS, 1]);
const good = await save({ version: draft.version, text: odd.replace('Manager, Customer Success, Example', '- Manager, Customer Success, Example'), confirm: true }); assert.deepEqual([good.state, good.ask], ['confirmed', '']);
// Facts from before, confirmed as they were typed: the page shows each job as it is read, and the computers get it in the form that they read.
add('customer_facts', { candidate_id: 'ben', confirmed_text: typed, confirmed_by: 'owner@example.com', confirmed_at: iso(-1), version: 3, updated_at: iso(-1) });
const before = await call('/api/staff/candidates/ben/facts', { who: 'owner' }); assert.match(before.confirmed.text, /\n### Data Analyst \| Example Logistik GmbH, Berlin \| May 2021 to today\n/); assert.equal(before.jobs[0].title, 'Data Analyst');
for (const [file, way] of [['engine-link', 'text: factJobs(row?.confirmed_text).text'], ['app-wishes', 'facts: factJobs(row.facts).text'], ['form-ai', 'facts: factJobs(role?.facts).text'], ['linkedin', 'facts: factJobs(facts).text']])
  assert((await readFile(new URL(file + '.mjs', import.meta.url), 'utf8')).includes(way), 'every door by which the facts leave for a computer: ' + file);
console.log('Jobs in the facts passed: 20 ways to write a job become the one form that our checks read, without a word more or less, and a job that can be read in two ways is asked.');
