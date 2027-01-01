import assert from 'node:assert/strict';
import { look } from '../scripts/app-look.mjs';
import { pressApp } from '../scripts/app-press.mjs';
import { fillApp } from '../scripts/app-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';
import { as, makeWorld, worker } from '../scripts/data-world.mjs';

// The words of a CV, changed by hand in the ApplyJet app (dist/staff-app-edit.js): lines are written, come, go and move, on a computer and on a phone. A computer of the team gets exactly
// these words, what did not pass its checks stands there again, and an approved CV loses its approval only when somebody saves. By voice: check-app-voice-texts.mjs.
// PICTURES=<folder> keeps pictures. Nobody in it is real.
const CV = `## Professional Summary
Data analyst with four years in retail.
## Skills
**Tools:** SQL, Excel
## Professional Experience
**Data Analyst**
Quay Foods | Dublin | January 2024 – Present
- Built monthly reports in SQL
- Answered questions of the managers
**Shop Assistant**
Corner Books | Galway | June 2021 – December 2023
- Helped customers to find books`;
const site = await makeWorld(['use']);
await fillApp(site);
const { row, put } = site, role = (state) => row('SELECT q.match_id AS id, m.review_cv_id AS cv, m.company FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.candidate_id = ? AND q.state = ?', 'sean', state), [waits, approved] = ['ready-to-decide', 'ready-to-apply'].map(role);
for (const { cv } of [waits, approved]) put("INSERT INTO cv_papers (version_id, candidate_id, source_text, updated_at) VALUES (?, 'sean', ?, ?) ON CONFLICT (version_id) DO UPDATE SET source_text = excluded.source_text", cv, CV, new Date().toISOString());
const order = (id) => { const one = row('SELECT o.id, o.kind, o.state, o.note, p.ask_json AS ask FROM engine_orders o LEFT JOIN engine_order_papers p ON p.order_id = o.id WHERE o.match_id = ? ORDER BY o.id DESC LIMIT 1', id); return one && { ...one, ask: JSON.parse(one.ask || 'null') }; };
const browser = await openBrowser('the words of a CV', { worker, env: site.env, people: { owner: as('owner') } });
if (!browser) { console.log('SKIP the words of a CV: no Chrome on this computer.'); process.exit(0); }
const app = pressApp(browser), DIALOG = 'dialog[aria-label^="Change the CV"]';
const lines = (page) => page.run(`[...document.querySelectorAll('${DIALOG} .ed textarea')].map((area) => area.value)`), at = (page, n) => page.run(`(() => { const area = document.querySelectorAll('${DIALOG} .ed textarea')[${n}]; area.scrollIntoView({ block: 'center' }); area.focus(); area.setSelectionRange(0, area.value.length); return area.value; })()`);
const open = async (page, { company }) => { await page.click('#cvs button[aria-label="Read the CV for ' + company + '"]'); await page.sees('dialog.wide h2', company); await page.click('dialog.wide button', 'Change the CV'); await page.sees(DIALOG + ' h2', 'Change the CV for ' + company); await page.quiet(); };
const write = (page, text) => page.ask('Input.insertText', { text }); // into the line somebody is in
const tool = (page, words) => page.click(DIALOG + ' button[aria-label="' + words + '"]'), able = (page) => page.run(`[...document.querySelectorAll('${DIALOG} .ed-tools button')].map((one) => !one.disabled)`);
try {
  for (const size of ['computer', 'phone']) {
    put('DELETE FROM engine_orders WHERE match_id IN (?, ?)', waits.id, approved.id);
    const page = await app.open('owner', 'c/sean/cv', size, '#cvs h2');
    await open(page, waits);

    // ---------- What stands there, and what can be pressed ----------
    assert.deepEqual(await lines(page), ['Data analyst with four years in retail.', 'SQL, Excel', 'Built monthly reports in SQL', 'Answered questions of the managers', 'Helped customers to find books']);
    for (const fixed of ['Data Analyst', 'Quay Foods | Dublin | January 2024 – Present', 'Shop Assistant']) await page.sees(DIALOG + ' .ed-fixed', fixed);
    assert.deepEqual([await able(page), await page.run(`document.querySelector('${DIALOG} footer .main').disabled`)], [[false, false, false, false], true], 'nothing is chosen and nothing is changed');
    const height = await page.run(`document.querySelector('${DIALOG} .ed').scrollHeight`); await at(page, 3); assert.equal(await page.run(`document.querySelector('${DIALOG} .ed').scrollHeight`), height, 'nothing moves when a line is chosen');
    assert.deepEqual(await able(page), [true, false, true, true], 'the last line of a job goes up, not down'); await at(page, 1); assert.deepEqual(await able(page), [false, false, false, true], 'the skills of a group keep their place');

    // ---------- Written, added, moved, taken out ----------
    await at(page, 0); await write(page, 'Data analyst with five years in retail.'); await page.sees(DIALOG + ' footer', '1 changed');
    await at(page, 3); await tool(page, 'A line below this one'); await write(page, 'Trained two new colleagues'); await page.sees(DIALOG + ' footer', '2 changed'); await tool(page, 'Move this line up'); await write(page, ' in SQL');
    assert.deepEqual((await lines(page)).slice(2, 5), ['Built monthly reports in SQL', 'Trained two new colleagues in SQL', 'Answered questions of the managers'], 'the line goes on being written where it stands now');
    await tool(page, 'Move this line down'); await tool(page, 'Move this line up'); await at(page, 5); await tool(page, 'A line below this one'); await tool(page, 'Take this line out'); assert.equal((await lines(page)).length, 6);
    await look(page, 'cv-words-' + size, size === 'phone' ? ['phone'] : ['computer', 'dark', 'tablet'], { within: DIALOG, after: size });

    // ---------- Saved: a computer gets these very words. While it works on them nobody can ask twice, and what was typed stays ----------
    await app.press(page, DIALOG + ' footer .btn', 'Save', 'A computer builds the new CV of Seán'); await page.gone(DIALOG);
    const wanted = CV.replace('four years', 'five years').replace('- Answered', '- Trained two new colleagues in SQL\n- Answered'), first = order(waits.id);
    assert.deepEqual([first.kind, first.state, first.ask.text, first.ask.cvId], ['edit', 'waiting', wanted, waits.cv]);
    await page.click('dialog.wide button', 'Change the CV'); await page.sees(DIALOG); await page.quiet(); await at(page, 1); await write(page, 'SQL, Excel, Tableau'); await app.press(page, DIALOG + ' footer .btn', 'Save'); await page.sees('#app-toast'); assert.equal(order(waits.id).id, first.id, 'one order at a time'); assert.equal((await lines(page))[1], 'SQL, Excel, Tableau', 'what was typed is not lost');
    await page.press('Escape'); await page.gone(DIALOG);

    // ---------- It did not pass the checks: the words stand there again, also the new line ----------
    put("UPDATE engine_orders SET state = 'failed', message = 'The facts do not say it.' WHERE id = ?", first.id);
    await page.click('dialog.wide button', 'Change the CV'); await page.sees(DIALOG + ' .note', 'did not pass the checks'); assert.deepEqual((await lines(page)).toSorted(), ['Data analyst with five years in retail.', 'SQL, Excel', 'Built monthly reports in SQL', 'Trained two new colleagues in SQL', 'Answered questions of the managers', 'Helped customers to find books'].toSorted());
    // Instead of typing: the AI that writes the CVs gets a wish.
    await page.click(DIALOG + ' summary', 'Let the AI improve it'); await page.type(DIALOG + ' details input', 'more about reports'); await app.press(page, DIALOG + ' details .btn', 'Write it again', 'comes in a few minutes'); await page.gone(DIALOG);
    const wish = order(waits.id); assert.deepEqual([wish.kind, wish.note], ['cv', 'more about reports']);
    await page.press('Escape'); await page.gone('dialog');

    // ---------- An approved CV: the window says what saving does, and only saving does it ----------
    if (size === 'computer') {
      const state = () => row('SELECT state FROM applydesk_queue WHERE match_id = ?', approved.id).state;
      await open(page, approved); await page.sees(DIALOG + ' .note', 'Saving takes the approval back'); assert.equal(state(), 'ready-to-apply'); await at(page, 2); await write(page, 'Built the monthly reports in SQL'); await app.press(page, DIALOG + ' footer .btn', 'Save', 'A computer builds the new CV'); assert.equal(order(approved.id).kind, 'edit'); assert.notEqual(state(), 'ready-to-apply', 'somebody reads the new version first');
    }
  }
  assert.deepEqual(app.faults(), []);
  console.log('The words of a CV passed: written, added, moved and taken out on a computer and a phone, saved as they stand, back after a refusal, and an approval ends only by saving.');
} finally { await browser.close(); }
