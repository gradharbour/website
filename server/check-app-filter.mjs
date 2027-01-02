import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fillApp, PEOPLE } from '../scripts/app-world.mjs';
import { SIZES } from '../scripts/app-look.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, iso, makeWorld, worker } from '../scripts/data-world.mjs';

// "Skip" on the cards of the Rooms, and the job filter that a person sets (docs/APPLYJET-APP.md, "Skip and the job filter"). First the server, then a real Chrome, large and as a phone.
// PICTURES=<folder> keeps pictures. Nobody in it is real.
const ROOMS = '/api/staff/app/rooms', site = await makeWorld(['use']);
await fillApp(site, PEOPLE);
const { call, put, row, rows } = site;
const view = async (customer = '') => call(ROOMS + (customer && '?customer=' + customer)), ids = async (key, customer) => (await view(customer)).rooms[key].cards.map((card) => card.id), one = async (id) => (await view(id)).customers.find((each) => each.id === id);
const save = (data, status = 200, who = 'owner') => call(ROOMS, { method: 'PUT', data, who }, status), skip = (id, status = 200, who = 'owner') => call(`/api/staff/apply-queue/${id}/skip`, { method: 'POST', data: {}, who }, status);
const stands = (id) => row('SELECT q.state, m.decision, m.decline_reason AS why, m.closed_at AS closed FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.match_id = ?', id), own = (id) => JSON.parse(row('SELECT settings_json AS text FROM engine_settings WHERE candidate_id = ?', id)?.text || '{}');
const OVER = { state: 'closed', decision: 'declined', why: null, closed: null }, suggested = (id) => rows("SELECT j.title FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ? AND f.state = 'suggested'", id).map((each) => each.title);

const fits = rows('SELECT * FROM job_fits'), again = () => { put('DELETE FROM job_fits'); for (const fit of fits) site.add('job_fits', fit); }; // what was suggested, as it was

// ---------- The server: Skip ----------
{
  const { rooms } = await view('conor'), without = rooms.found.cards.find((card) => card.kind === 'next').id, good = rooms.cv.cards.find((card) => card.kind === 'good').id, low = rooms.cv.cards.find((card) => card.kind === 'low').id, busy = rooms.apply.cards.find((card) => card.form).id, line = rooms.apply.cards.find((card) => !card.form).id;
  for (const [who, code] of [['desk', 403], ['ada', 403], [null, 401]]) await skip(without, code, who);
  await skip('nobody-1', 404);
  for (const id of [without, good, low, line]) { await skip(id, 200, id === low ? 'admin' : 'owner'); assert.deepEqual(stands(id), OVER, 'over, and without a reason: nothing like it counts for less'); assert.match((await skip(id, 409)).error, /already/); }
  assert.equal(rows("SELECT 1 FROM staff_activity WHERE action = 'ApplyJet skipped a role' AND candidate_id = 'conor'").length, 4);
  assert.match((await skip(busy, 409)).error, /open on a computer now/); assert.equal(stands(busy).state, 'ready-to-apply');
  put("UPDATE window_forms SET seen_at = ? WHERE match_id = ?", iso(-1), busy); await skip(busy); assert.deepEqual(stands(busy), OVER, 'nobody has it open any more');
  const now = await view('conor'); assert.equal(Object.values(now.rooms).flatMap((each) => each.cards).filter((card) => [without, good, low, line, busy].includes(card.id)).length, 0);
  // Somebody else has it in hand.
  const held = (await view('sunita')).rooms.cv.cards.find((card) => card.kind === 'good').id; put('UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = ?', 'owner@example.com', iso(0), held);
  assert.match((await skip(held, 409, 'admin')).error, /owner@example.com is working on this role/); put('UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = ?', held);
}
console.log('Skip on the server: who may, a role with and without a CV, an approved one, an open form, a role that somebody has in hand');

// ---------- The server: old jobs with a CV, and the filter ----------
{
  const list = async () => (await view('conor')).rooms.cv.cards.filter((card) => card.kind === 'good').map((card) => card.id), [best, second] = await list(), turn = async () => (await call('/api/staff/app')).turn.map((each) => each.id), ago = (id, days, cv = days) => { put('UPDATE matches SET created_at = ? WHERE id = ?', iso(-days), id); put('UPDATE application_cv_versions SET created_at = ? WHERE match_id = ?', iso(-cv), id); };
  assert.ok(best && second); assert.ok((await turn()).includes(best));
  ago(best, 11); assert.deepEqual(await list(), [second], 'its CV changes nothing: it is as old as before'); assert.equal((await one('conor')).old, 1); assert.ok(!(await turn()).includes(best), 'nobody is asked about it');
  await save({ customers: ['conor'], goal: 20, pass: 'auto' }); assert.deepEqual([stands(best).state, stands(second).state], ['ready-to-decide', 'ready-to-apply'], 'the door lets the fresh one through, and not the old one');
  ago(best, 11, 0.1); await save({ customers: ['conor'], pass: 'person' }); assert.deepEqual(await list(), [best], 'a person asked for a new CV: it is back'); ago(best, 11);
  put("INSERT INTO engine_orders (id, candidate_id, kind, match_id, state, asked_by, asked_at, expires_at) VALUES (9001, 'conor', 'cv', ?, 'waiting', 'owner@example.com', ?, ?)", best, iso(0), iso(1)); assert.deepEqual(await list(), [best], 'its new CV is ordered'); put('DELETE FROM engine_orders WHERE id = 9001');
  // An approved job with a good CV goes on, however old it is. One that is stuck, because its CV is too low, leaves, and so does one whose page no program can read. More days bring both back.
  {
    const everywhere = async () => Object.values((await view('conor')).rooms).flatMap((room) => room.cards.map((card) => card.id)), was = stands(second).state, score = (n) => put('UPDATE application_cv_versions SET ats_score = ? WHERE match_id = ?', n, second);
    assert.equal(was, 'ready-to-apply'); ago(second, 11); assert.ok((await everywhere()).includes(second), 'approved and good: it goes on');
    score(66); assert.ok(!(await everywhere()).includes(second), 'approved, but its CV is too low to go out'); ago(second, 3); assert.ok((await everywhere()).includes(second), 'a fresh one stays and waits for a better CV'); ago(second, 11);
    await save({ customers: ['conor'], days: 14 }); assert.ok((await everywhere()).includes(second)); await save({ customers: ['conor'], days: 7 }); score(91); ago(second, 1);
    put("UPDATE applydesk_queue SET reason = 'unreadable' WHERE match_id = ?", best); put('UPDATE matches SET review_cv_id = NULL WHERE id = ?', best); const cv = rows('SELECT id FROM application_cv_versions WHERE match_id = ?', best).at(-1).id;
    assert.ok(!(await everywhere()).includes(best), 'an old one that no program can read'); ago(best, 2); assert.ok((await everywhere()).includes(best)); ago(best, 11);
    put('UPDATE applydesk_queue SET reason = NULL WHERE match_id = ?', best); put('UPDATE matches SET review_cv_id = ? WHERE id = ?', cv, best);
  }
  await save({ customers: ['conor'], days: 14 }); assert.deepEqual(await list(), [best]); await save({ customers: ['conor'], days: 7 }); assert.deepEqual(await list(), []);

  // What is no answer is said, and the words are kept clean.
  for (const [data, words] of [[{ fit: 65 }, /"Lowest fit" is one of: 60, 70, 80, 90/], [{ fit: '70' }, /Lowest fit/], [{ only: 7 }, /Only these titles/], [{ never: 'x'.repeat(301) }, /takes up to 300 characters/]]) assert.match((await save({ customers: ['sean'], ...data }, 422)).error, words);
  await save({ customers: ['sean'], never: ' Senior,senior ; "Part-time"\\,, intern\n' }); assert.equal(own('sean')['gh.title_never'], 'Senior, Part time, intern');
  const title = (id, text) => put('UPDATE matches SET role = ? WHERE id = ?', text, id), of = async () => (await ids('found', 'sean')).filter((id) => !id.startsWith('job:')), [waits] = (await of()).slice(-1), shown = async (text) => { title(waits, text); return (await of()).includes(waits); };
  for (const [text, yes] of [['Senior Analyst', false], ['Analyst (Part-Time)', false], ['Interns, Data', false], ['Internal Auditor', true], ['Data Analyst', true], ['International Sales', true], ['Analyst/Senior', false]]) assert.equal(await shown(text), yes, text);
  await save({ customers: ['sean'], never: '', only: 'analyst, QA' }); for (const [text, yes] of [['Data Analyst', true], ['QA Engineer', true], ['Business Analysts', true], ['Support Engineer', false]]) assert.equal(await shown(text), yes, text);
  // Somebody asked for its CV by hand once: then its title does not count, and its fit neither.
  title(waits, 'Support Engineer'); put("INSERT INTO engine_orders (id, candidate_id, kind, match_id, state, asked_by, asked_at, expires_at) VALUES (9002, 'sean', 'cv', ?, 'done', 'owner@example.com', ?, ?)", waits, iso(-1), iso(1)); assert.ok((await of()).includes(waits)); put('DELETE FROM engine_orders WHERE id = 9002');
  await save({ customers: ['sean'], only: '' }); put("UPDATE matches SET fit_json = '{\"score\":75}' WHERE id = ?", waits); assert.ok((await of()).includes(waits)); await save({ customers: ['sean'], fit: 80 }); assert.ok(!(await of()).includes(waits), 'under the lowest fit'); await save({ customers: ['sean'], fit: 70 });
  // What is only suggested goes at once, for these customers alone.
  const before = suggested('sunita'), others = suggested('tomasz').length, word = before[0].split(' ').at(-1); await save({ customers: ['sunita'], never: word }); assert.deepEqual(suggested('sunita'), before.filter((text) => !text.endsWith(word))); assert.equal(suggested('tomasz').length, others);
  const they = await one('sunita'); assert.deepEqual([they.days, they.fit, they.only, they.never], [7, 70, '', word]); await save({ customers: ['sunita'], never: '' });
  // The computers get it with the other settings.
  assert.equal((await call('/api/staff/app')).customers.find((each) => each.id === 'sunita').jobs.fit, 70);
}
console.log('The filter on the server: an old job with a CV, the door, Your turn, more days, words of a title, the lowest fit, suggested jobs');

// ---------- In a browser ----------
const browser = await openBrowser('app-filter', { worker, env: site.env, people: { owner: as('owner') } });
if (!browser) { console.log('Skipped the browser: no Chrome on this computer.'); process.exit(0); }
const pictures = process.env.PICTURES;
if (pictures) await mkdir(pictures, { recursive: true });
try {
  for (const size of ['computer', 'phone']) {
    again();
    const [width, height, theme, phone] = SIZES[size], page = await browser.open('owner', '/staff/app', { width, height, theme, phone }), card = (id) => `.slot[data-job="${id}"]`, said = (text) => page.sees('#app-toast', text), undo = '#app-toast .act', customer = phone ? 'sunita' : 'sean';
    const picture = async (name) => { if (pictures) await writeFile(`${pictures}/filter-${name}-${size}.png`, Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }, room = async (key) => { if (phone) { await page.click(`.room-tabs [data-tab=${key}]`); await page.quiet(); } };
    await page.sees('.slot'); await page.quiet();
    await room('cv'); const [first] = (await view(customer)).rooms.cv.cards.filter((card) => card.kind === 'good').map((card) => card.id); await picture('cards');
    // Every card has Skip, but what a computer has in hand and what is sent.
    const bare = await page.run(`[...document.querySelectorAll('.slot[data-job]')].filter((one) => !one.querySelector('[aria-label^="Skip "]')).map((one) => one.closest('[data-room]').dataset.room + ':' + one.dataset.kind)`);
    assert.deepEqual(bare.filter((text) => !/^sent:|:now$|^apply:(work|queue|paused|answered)$|^you:(ask|you|ready|stop)$/.test(text)), [], 'a card without Skip');
    // Skip, and back: nobody heard of it.
    await page.click(card(first) + ' .btn', 'Skip'); await said('Skipped:'); await page.gone(card(first)); await picture('undo'); assert.equal(stands(first).state, 'ready-to-decide');
    await page.click(undo, 'Undo'); await page.sees(card(first)); await page.quiet(); assert.equal(stands(first).decision, 'pending');
    // Two one after the other: the second sends the first. And what nobody takes back is over after a moment.
    await room('found'); const [suggestion] = (await ids('found', customer)).filter((id) => id.startsWith('job:')), [, job] = suggestion.split(':');
    await room('cv'); await page.click(card(first) + ' .btn', 'Skip'); await page.gone(card(first)); await room('found'); await page.click(card(suggestion) + ' .btn', 'Skip'); await page.gone(card(suggestion));
    await page.until("document.querySelector('#app-toast').hidden", 'the moment to take it back is over'); await page.quiet();
    assert.deepEqual(stands(first), OVER); assert.equal(row('SELECT state FROM job_fits WHERE job_id = ? AND candidate_id = ?', Number(job), customer).state, 'skipped'); await page.gone(card(first));
    // It did not work: the card is back, with the reason.
    const [next] = (await ids('found', customer)).filter((id) => id.startsWith('job:')); browser.answer('owner', 'POST /api/staff/job-fits', 503, { error: 'The server is busy. Try again.' }); await page.click(card(next) + ' .btn', 'Skip'); await page.gone(card(next)); await said('The server is busy.'); await page.sees(card(next)); browser.answer('owner', 'POST /api/staff/job-fits');

    // The filter, for everybody and for one.
    const box = (label, text) => page.run(`(() => { const it = [...document.querySelectorAll('.job-filter .field, dialog[open] .field')].find((one) => one.firstChild.textContent.startsWith(${JSON.stringify(label)})).querySelector('input, select'); ${text === undefined ? '' : `it.focus(); it.value = ${JSON.stringify(text)}; it.dispatchEvent(new Event(it.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));`} return it.value; })()`);
    await room('found'); await page.click('[data-room=found] .door .btn', 'Filter'); await page.sees('dialog[open]', 'Job filter'); assert.equal(await box('For'), ''); await picture('filter');
    await box('Only titles with', 'analyst, planner, coordinator, executive, associate, assistant'); await page.click('dialog[open] .btn', 'Save'); await said('Filter saved for all.'); await page.gone('dialog[open]'); await page.quiet();
    assert.deepEqual(['conor', 'sean', 'sunita'].map((id) => own(id)['gh.title_only']), Array(3).fill('analyst, planner, coordinator, executive, associate, assistant')); assert.equal(own('conor')['gh.pass'], 'person', 'nothing else is touched');
    assert.equal(await page.run(`[...document.querySelectorAll('[data-room=found] .slot[data-kind=next] .what .small, [data-room=found] .slot[data-kind=suggested] .what .small')].filter((one) => !/analyst|planner|coordinator|executive|associate|assistant/i.test(one.textContent)).length`), 0);
    await page.click('[data-room=found] .room-end .btn', 'left out by the filter'); await page.sees('dialog[open]', 'Left out now:'); await box('For', customer); await page.sees('dialog[open] .btn', 'Save'); assert.ok((await box('Only titles with')).startsWith('analyst'));
    await box('Only titles with', ''); await box('Jobs from', '3'); await box('Fit', '80'); await box('Never titles with', 'Senior'); await page.click('dialog[open] .btn', 'Save'); await said('Filter saved for'); await page.gone('dialog[open]'); await page.quiet();
    const now = own(customer); assert.deepEqual([now['gh.title_only'], now['gh.job_days'], now['schedule.min_fit'], now['gh.title_never']], ['', 3, 80, 'Senior']); assert.equal(own('conor')['gh.job_days'], 7);
    // Of values that are not the same only what is changed is saved. Nothing changed: nothing is sent.
    await page.click('[data-room=cv] .door .btn, [data-room=found] .door .btn', 'Filter'); await page.sees('dialog[open]', 'Job filter'); assert.deepEqual([await box('Jobs from'), await box('Fit')], ['', '']); await box('Never titles with', ''); await page.click('dialog[open] .btn', 'Save'); await page.gone('dialog[open]'); await page.quiet(); assert.equal(own(customer)['gh.title_never'], 'Senior');
    await page.click('[data-room=found] .door .btn', 'Filter'); await page.sees('dialog[open]'); await box('For', customer); await page.click('dialog[open] .btn', 'Places'); await page.sees('.land-sheet'); await page.press('Escape'); await page.gone('.land-sheet'); await page.press('Escape'); await page.gone('dialog[open]');
    await save({ customers: ['conor', 'sean', 'sunita', 'tomasz', 'maria', 'aoife', 'liam'], only: '', never: '', days: 7, fit: 70 });
    await page.close();
  }
} finally { await browser.close(); }
console.log('In a browser, large and as a phone: Skip on every card, Undo, one after the other, a refusal taken back, the filter for everybody and for one');
