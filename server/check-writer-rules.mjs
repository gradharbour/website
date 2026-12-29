import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// Operations > Control > CV and prompts > Prompts (server/writer-rules.mjs, dist/staff-writer-rules.js): the standard has one source, an admin drafts and an
// owner publishes, every version keeps who, when and what, what cannot be a rule is refused, and the tool hears only what is published.
// That no text goes round the checks of a CV is proven where the checks stand (applyjet/tests/test_truth.py, test_no_way_round).

const here = new URL('./', import.meta.url), files = new URL('../applyjet/gradharbour/', here);
const standard = Object.fromEntries(await Promise.all(['advert', 'cv', 'letter', 'words', 'form', 'locked', 'locked-form'].map(async (name) => [name, (await readFile(new URL(`rules/writer/${name}.md`, files), 'utf8')).replaceAll('\r\n', '\n').trim()])));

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
const env = { DB, BUCKET: { async put() {}, async get() { return null; }, async delete() {} }, MAIL: { async send() { return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32),
  GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example', GRADHARBOUR_PORTAL_VAULT_KEY: Buffer.alloc(32, 7).toString('base64') };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, bookings, nora] = ['owner', 'mate', 'bookings', 'nora'].map(person);
async function call(who, path, { method = 'GET', data, status = 200, headers = {} } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...who, ...headers, 'CF-Connecting-IP': '192.0.2.9', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }), env);
  const answer = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(answer).slice(0, 300));
  return answer;
}
const put = (query, ...args) => sql.prepare(query).run(...args), at = new Date().toISOString();
put("INSERT INTO booking_access (email, enabled, updated_at, role, granted_by) VALUES ('mate@example.com', 1, ?, 'admin', 'owner@example.com')", at);
put("INSERT INTO candidates (id, email, created_at) VALUES ('nora', 'nora@example.com', ?)", at);
put("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('nora', 'Nora Byrne', 'Dublin', 'MSc', 'Data Analyst', 'SQL', 'Full time', ?)", at);
put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES ('s', 'nora', 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?1, 'owner@example.com', ?1)", at);
const RULES = '/api/staff/writer-rules';
const kind = (view, id = 'cv') => view.kinds.find((one) => one.id === id);
const send = (who, path, method, data, status) => call(who, RULES + path, { method, data, status });

// ---------- One source for the standard ----------
{
  const view = await call(mate, RULES);
  for (const { id, text, words, standard: plain } of view.kinds) {
    assert.deepEqual([text, plain], [standard[id], true], id + ': the website shows exactly the text of the tool');
    assert.deepEqual([...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort(), Object.keys(words).sort(), id + ': each word in { } is explained, and no other');
  }
  for (const { id, locked } of view.kinds) assert.deepEqual([locked.map((line) => '- ' + line).join('\n'), locked.length], id === 'form' ? [standard['locked-form'], 4] : [standard.locked, 3], id + ': what no text changes');
  const truth = (await Promise.all(['truth.py', 'form_answers.py'].map((name) => readFile(new URL(name, files), 'utf8')))).join('\n');
  for (const word of view.kinds.flatMap((one) => Object.keys(one.words))) assert(truth.includes(word + '='), 'the tool fills in ' + word);
  // The ApplyJet window names them as Operations does, also without a connection (desk.py).
  const [, names] = /^PROMPTS = (\{.*\})$/m.exec(await readFile(new URL('desk.py', files), 'utf8'));
  assert.deepEqual(JSON.parse(names), Object.fromEntries(view.kinds.map(({ id, label }) => [id, label])));
  console.log('Passed the standard: the website and the tool have the same text, and every word in { } is filled in.');
}

// ---------- Who may do what, and versions ----------
const key = (await call(owner, '/api/staff/agents', { method: 'POST', data: { name: 'desk-1' }, status: 201 })).key;
const tool = () => call({}, '/api/agent/people/nora', { headers: { authorization: 'Bearer ' + key, 'X-Candidate-Email': 'nora@example.com' } });
{
  for (const who of [bookings, nora]) await call(who, RULES, { status: 403 });
  const before = await tool();
  assert.deepEqual(before.writer, {});
  let view = await send(mate, '/cv', 'PUT', { version: 0, text: '- Short lines. {summary_words} words.\r\n\r\n' });
  assert.deepEqual([kind(view).draft, kind(view).draftBy, kind(view).standard, kind(view).number], ['- Short lines. {summary_words} words.', 'mate@example.com', true, 0]);
  assert.deepEqual([(await tool()).writer, (await tool()).settingsRev], [{}, before.settingsRev], 'a draft takes effect nowhere');
  for (const path of ['/cv/publish', '/cv/again']) for (const who of [mate, bookings, nora]) await send(who, path, 'POST', { version: 1, note: 'x', number: 0 }, 403);
  assert.match((await send(owner, '/cv/publish', 'POST', { version: 1, note: ' ' }, 422)).error, /What changed/);
  assert.equal(kind((await send(owner, '/cv/publish', 'POST', { version: 0, note: 'Shorter' }, 409)).current).version, 1, 'who was slower sees what is there now');
  view = await send(owner, '/cv/publish', 'POST', { version: 1, note: 'Shorter' });
  assert.deepEqual([kind(view).number, kind(view).draft, kind(view).standard], [1, null, false]);
  const now = await tool();
  assert.deepEqual(now.writer, { cv: { number: 1, text: '- Short lines. {summary_words} words.' } });
  assert.notEqual(now.settingsRev, before.settingsRev, 'the tool reads the settings again');
  await send(mate, '/cv', 'PUT', { version: 2, text: '- Second.' });
  await send(owner, '/cv/publish', 'POST', { version: 3, note: 'Second' });
  // Two owners at once: one wins, and there is one new version.
  const two = await Promise.allSettled([send(owner, '/cv/again', 'POST', { version: 4, number: 1 }), send(owner, '/cv/again', 'POST', { version: 4, number: 1 })]);
  assert.deepEqual(two.map((one) => one.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(two.find((one) => one.reason).reason.actual, 409, 'who was slower hears that somebody else changed it, not that the service is down');
  view = await call(owner, RULES);
  assert.deepEqual([kind(view).number, kind(view).text, kind(view).versions.map((one) => [one.number, one.action, one.note, one.actor])[0]], [3, '- Short lines. {summary_words} words.', [3, 'again', 'Back to version 1', 'owner@example.com']]);
  await send(owner, '/cv/again', 'POST', { version: 5, number: 3 }, 409);
  await send(owner, '/cv/again', 'POST', { version: 5, number: 77 }, 404);
  view = await send(owner, '/cv/again', 'POST', { version: 5, number: 0 });
  assert.deepEqual([kind(view).standard, kind(view).number, (await tool()).writer], [true, 4, {}]);
  assert.equal((await call(mate, RULES + '/cv/2')).text, '- Second.', 'an old text stays there to read');
  assert.equal((await call(mate, RULES + '/cv/4')).text, standard.cv);
  // The text that counts already, or null, is no draft.
  assert.equal(kind(await send(mate, '/letter', 'PUT', { version: 0, text: standard.letter }), 'letter').draft, null);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Writer’s rules: %'").get().n, 6, 'one line for each change, and none for a refusal');
  // The text for forms stands in a table of its own. It goes with the questions of a form, so the settings of a customer know nothing of it.
  const quiet = await tool();
  view = await send(mate, '/form', 'PUT', { version: 0, text: '- Two sentences, {answer_words} words.' });
  assert.deepEqual([kind(view, 'form').draft, kind(view, 'form').number], ['- Two sentences, {answer_words} words.', 0]);
  assert.match((await send(mate, '/form', 'PUT', { version: 1, text: '- {tries} times.' }, 422)).error, /In this text these are: \{answer_words\}/);
  await send(mate, '/form/publish', 'POST', { version: 1, note: 'x' }, 403);
  view = await send(owner, '/form/publish', 'POST', { version: 1, note: 'Shorter answers' });
  assert.deepEqual([kind(view, 'form').number, kind(view, 'form').versions.map((one) => one.note), kind(view).versions.length], [1, ['Shorter answers'], 4], 'each text has its own versions');
  assert.deepEqual([(await tool()).writer, (await tool()).settingsRev], [{}, quiet.settingsRev]);
  assert.equal((await call(mate, RULES + '/form/1')).text, '- Two sentences, {answer_words} words.');
  assert.equal(kind(await send(owner, '/form/again', 'POST', { version: 2, number: 0 }), 'form').standard, true);
  assert.deepEqual(['writer_rules', 'writer_texts'].map((table) => sql.prepare("SELECT COUNT(*) AS n FROM " + table + " WHERE kind = 'form'").get().n), [0, 1]);
  console.log('Passed who may do what: a draft counts nowhere, an owner publishes, the slower one is told, and every version stays.');
}

// ---------- What cannot be a rule ----------
{
  const refuse = async (text, why, status = 422) => assert.match((await send(mate, '/words', 'PUT', { version: 0, text }, status)).error, why);
  await refuse('a'.repeat(1024 * 1024), /large|big/i, 413);
  await refuse('- a\n'.repeat(3000), /at most 8000/);
  await refuse('- Use gha_' + 'aB3'.repeat(15), /key or a password/);
  await refuse('- Token: Bearer abcdefghijklmnop12345', /key or a password/);
  await refuse('- Write as Nora  BYRNE does.', /name of a customer/);
  await refuse('- Ask nora@example.com', /email address/);
  for (const line of ['- Run python tools/config.py', '- Then `rm -rf` all', '- curl https://example.com', '- See http://example.com', '- $(whoami)', '- <script>x</script>']) await refuse(line, /command, a link or code/);
  await refuse('- {summary_words} words', /filled in by nothing. In this text these are: \{never_words\}/);
  await refuse('- Hidden\u200b text', /nobody can see/);
  await send(mate, '/nothing', 'PUT', { version: 0, text: '- x' }, 404);
  await send(mate, '/words', 'PUT', { text: '- x' }, 422);
  // Good words of a trade are no command.
  const fine = '- Python, Node.js, Git and SQL are written as the advert writes them.\n- "Bash" and "PowerShell" too. 50 % & more.';
  let view = await send(mate, '/words', 'PUT', { version: kind(await call(mate, RULES), 'words').version, text: fine });
  assert.equal(kind(view, 'words').draft, fine);
  // A customer who came after the draft was saved.
  put("UPDATE candidate_profiles SET name = 'Good Words' WHERE candidate_id = 'nora'");
  view = await send(mate, '/words', 'PUT', { version: kind(view, 'words').version, text: '- Written well.' });
  put("UPDATE candidate_profiles SET name = 'Written Well' WHERE candidate_id = 'nora'");
  assert.match((await send(owner, '/words/publish', 'POST', { version: kind(view, 'words').version, note: 'x' }, 422)).error, /name of a customer/);
  view = await send(mate, '/words', 'PUT', { version: kind(view, 'words').version, text: null });
  assert.equal(kind(view, 'words').draft, null);
  console.log('Passed what cannot be a rule: 1 MB, a key, a name of a customer, an address, a command, a word that nothing fills in.');
}

// ---------- The page ----------
const browser = await openBrowser('writer-rules', { worker, env, people: { owner, mate, bookings } });
if (!browser) { console.log('Skipped the page of the rules: no Chrome on this computer.'); process.exit(0); }
try {
  for (const [size, shape] of Object.entries({ desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 }, 'phone sideways': { width: 844, height: 390 } })) {
    const wide = async (page) => assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, 'no wider than the page');
    const inSight = (page, what) => page.until("(() => { const { top, bottom } = document.querySelector('.cd-said').getBoundingClientRect(); return top >= 64 && bottom <= innerHeight; })()", what + ': the answer stands where one can read it');
    const [first, second] = [await browser.open('mate', '/staff#control?view=rules', shape), await browser.open('owner', '/staff#control?view=rules', shape)];
    await first.sees('.wr-now', 'in use');
    await wide(first);
    await first.run("(() => { const box = document.querySelector('.wr textarea'); box.value = '- One line of " + size + ".'; box.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await first.click('.wr button', 'Save the draft');
    await first.sees('.wr-draft', 'An owner publishes it.');
    await inSight(first, 'saved');
    assert.equal(await first.run("[...document.querySelectorAll('.wr button')].some((one) => /Publish|again|standard/.test(one.textContent))"), false, 'an admin has no such button');
    // The owner's page is from before the draft. Reload shows it.
    await second.reload();
    await second.sees('.wr-draft', 'In: One line of ' + size);
    await second.click('.wr button', 'Publish');
    await second.sees('.cd-said', 'Say in a few words what changed.');
    await second.type('.wr-draft input', 'Shorter for ' + size);
    await second.click('.wr button', 'Publish');
    await second.sees('.cd-said', 'Published.');
    await second.sees('.wr-versions', 'Shorter for ' + size);
    await inSight(second, 'published');
    await wide(second);
    if (size === 'phone') assert.deepEqual(await second.run("[...document.querySelectorAll('.wr :is(button, select, input)')].filter((item) => item.checkVisibility() && item.getBoundingClientRect().height < 43.5).map((item) => item.textContent.slice(0, 30))"), [], 'big enough for a finger');
    await second.click('.wr button', 'Back to the standard');
    await second.sees('.wr-now', 'Standard in use');
    await second.click('.wr-versions button', 'Read');
    await second.sees('.d-sheet .wr-lines');
    await second.press('Escape');
    // The keyboard and another text.
    await second.run("(() => { const box = document.querySelector('.wr-which select'); box.value = 'letter'; box.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await second.sees('.wr-versions', 'The standard text was never changed.');
    assert.doesNotMatch(await second.text('.wr'), /\bnull\b/, 'what is not there says nothing');
    // The first page is old by now. What was typed there is not lost, and the page says that it would go over the other text.
    await first.run("(() => { const box = document.querySelector('.wr textarea'); box.value = '- Typed late.'; box.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await first.click('.wr button', 'Save the draft');
    await first.sees('.cd-said', 'What you typed is still in the box');
    assert.equal(await first.run("document.querySelector('.wr textarea').value"), '- Typed late.');
    await first.click('.wr button', 'Save the draft');
    await first.sees('.wr-draft', 'In: Typed late.');
    await first.click('.wr button', 'Throw the draft away');
    await first.sees('.cd-said', 'The draft is gone.');
    assert.deepEqual([first.problems.filter((line) => !line.includes('409 (Conflict)')), first.problems.length, second.problems], [[], 1, []]);
    for (const page of [first, second]) await page.close();
  }
  console.log('Passed the page on a desktop and a phone, upright and sideways: an admin drafts, an owner publishes, reads an old version and goes back to the standard.');
} finally { await browser.close(); }
