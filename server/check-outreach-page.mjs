import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { admin, allow, application, bookings, call, clean, customer, env, go, iso, job, list, one, owner, settings, worker, write } from '../scripts/outreach-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';

// The screens of the HR emails in a real Chrome at 1280 and at 390 (dist/staff-outreach.js, staff-outreach-upload.js, staff-hiring-contacts.js): upload, a round from the first press to
// Start, two presses, a list that changed meanwhile, the page of answers, By role, the panel in Control and the card of the customer. What the server decides is in check-outreach.mjs
// and check-outreach-send.mjs. PICTURES=<folder> keeps a picture of each screen. Synthetic people only; no email leaves.
go(new Date(performance.timeOrigin + performance.now()).toISOString()); // the pages know the real day
const browser = await openBrowser('HR emails', { worker, env, people: { owner, admin, bookings, ...Object.fromEntries(['evadesk', 'evaphone'].map((id) => [id, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@gmail.com' }])) } });
if (!browser) { console.log('Skipped the screens of the HR emails: no Chrome on this computer.'); process.exit(0); }
const picture = async (page, name) => { if (process.env.PICTURES) await writeFile(process.env.PICTURES + '/' + name + '.png', Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const start = async (who, path, shape) => {
  const page = await browser.open(who, path, shape);
  if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1"); // buttons and dropdowns do not take the letters of the page
  await page.run("navigator.clipboard.writeText = async (text) => { window.copied = text; }");
  await page.quiet();
  return page;
};
const go_ = async (page, hash) => { await page.run(`location.hash = ${JSON.stringify(hash)}`); await page.quiet(); };
// Nothing stands out of the screen at the side, nothing that is pressed on a phone is smaller than a finger, and no box holds an example.
// The parts of a page stand in one row that slides on a phone, as Akshay asked: the row has to fit, not each part.
const fits = async (page, css, phone) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, css + ' scrolls sideways');
  assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(p, li, h2, h3, input, select, textarea, button)')].filter((node) => node.checkVisibility()).flatMap((node) => { const at = node.getBoundingClientRect(), row = node.closest('.cd-seg')?.getBoundingClientRect(); if (row && row.left >= -1 && row.right <= innerWidth + 1) return []; return at.right > innerWidth + 1 || at.left < -1 ? [node.textContent.slice(0, 40)] : []; })`), [], css);
  assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} [placeholder]')].map((node) => node.placeholder)`), [], css);
  assert.equal(await page.run(`[...document.querySelectorAll('${css}')].some((node) => /\\b(null|undefined|NaN)\\b/.test(node.innerText))`), false, css + ' shows a word of the program');
  if (phone) assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(select, .button, summary, .or-bar button, .crm-seg button)')].filter((node) => node.checkVisibility() && node.getBoundingClientRect().height < 40).map((node) => node.className + ' ' + node.textContent.slice(0, 30) + ' ' + node.getBoundingClientRect().height)`), [], css);
};
const state = () => one("SELECT value AS value_json FROM crm_settings WHERE key = 'outreach_switch'");
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    clean();
    await settings();
    const phone = size === 'phone', eva = customer('eva' + size, { name: 'Eva ' + (phone ? 'Byrne' : 'Walsh') }), firm = phone ? 'Northstar' : 'Acme', site = firm.toLowerCase() + '.ie';
    application(eva, firm); job(eva, 'Harbour ' + firm);

    // ---------- 1 People: the upload ----------
    let page = await start('owner', '/staff#hiring-contacts?view=people', shape);
    await page.click('#outreach-panel button', 'Upload');
    await page.type('.d-sheet:not([hidden]) textarea', ['Name,Job title,Email,Company', `Nora Byrne,HR Manager,nora@${site},${firm}`, `,Careers,jobs@harbour${site},Harbour ${firm}`, `Sean Kelly,HR Manager,sean@gmail.com,${firm}`].join('\n'));
    await page.click('.d-sheet:not([hidden]) button', 'Read the pasted rows');
    await page.pick('.d-sheet:not([hidden]) label:has(> select) select[aria-label], .d-sheet:not([hidden]) .or-grid select', 'Ireland');
    await page.run("(() => { const [tag, link] = document.querySelectorAll('.d-sheet:not([hidden]) .or-grid input'); tag.value = 'first list'; link.value = 'https://www.' + " + JSON.stringify(site) + " + '/team'; })()");
    await page.pick('.d-sheet:not([hidden]) .or-grid input[type=date]', iso(-3).slice(0, 10));
    await page.click('.d-sheet:not([hidden]) button', 'Check the rows');
    await page.sees('.d-sheet:not([hidden]) summary', '2 new');
    await page.sees('.d-sheet:not([hidden]) summary', '1 refused');
    assert.equal(one('SELECT COUNT(*) AS n FROM hiring_contacts WHERE email LIKE ?', '%' + site).n, 0, 'the check of the rows saves nothing');
    await fits(page, '.d-sheet:not([hidden])', phone);
    if (!phone) await picture(page, 'upload-' + size);
    await page.click('.d-sheet:not([hidden]) button', 'Save');
    await page.sees('.d-sheet:not([hidden]) [role=status]', 'Saved.');
    assert.equal(one('SELECT COUNT(*) AS n FROM hiring_contacts WHERE email LIKE ?', '%' + site).n, 2);
    await page.press('Escape');
    await page.gone('.d-sheet:not([hidden])');
    assert.equal(await page.run('document.activeElement.textContent'), 'Upload', 'the keyboard is back where it was');
    await page.sees('#outreach-panel h3', 'Nora Byrne, ' + firm);
    await fits(page, '#outreach-panel', phone);
    await picture(page, 'people-' + size);

    // A list of websites without a line of names above it: the first company counts too.
    await page.click('#outreach-panel button', 'Upload');
    await page.pick('.d-sheet:not([hidden]) .or-form select', 'never');
    await page.type('.d-sheet:not([hidden]) textarea', 'first' + site + '\nsecond' + site);
    await page.click('.d-sheet:not([hidden]) button', 'Read the pasted rows');
    await page.sees('.d-sheet:not([hidden]) h3', '2 rows');
    await page.click('.d-sheet:not([hidden]) button', 'Check the rows');
    await page.sees('.d-sheet:not([hidden]) summary', '2 new');
    await page.click('.d-sheet:not([hidden]) button', 'Save');
    await page.sees('.d-sheet:not([hidden]) [role=status]', 'Saved.');
    await page.press('Escape');
    await page.gone('.d-sheet:not([hidden])');

    // ---------- 2 A round: who, look, start ----------
    await page.click('#outreach-bar button', 'Rounds');
    await page.sees('#outreach-bar', 'Sending is off');
    await page.click('#outreach-bar button', 'Start outreach');
    await page.click('.d-sheet:not([hidden]) .os-who label', 'Eva ' + (phone ? 'Byrne' : 'Walsh'));
    await fits(page, '.d-sheet:not([hidden])', phone);
    await page.click('.d-sheet:not([hidden]) button', 'Write the emails');
    await page.sees('.d-sheet:not([hidden]) .or-mail h3', 'Nora Byrne, ' + firm);
    await page.sees('.d-sheet:not([hidden]) strong', '2 emails for 1 customer');
    await page.sees('.d-sheet:not([hidden])', 'Sending is off');
    await page.click('.d-sheet:not([hidden]) summary', 'Where they work now');
    await page.sees('.d-sheet:not([hidden]) .or-names', 'Harbour Cafe');
    await page.click('.d-sheet:not([hidden]) summary', 'Where they work now');
    await fits(page, '.d-sheet:not([hidden])', phone);
    await picture(page, 'look-' + size);
    assert.equal(list('SELECT 1 FROM outreach_mails WHERE taken_at IS NOT NULL').length, 0);
    // Another person changes an email while this one looks: Start refuses once, shows the list again, and then starts once for two presses.
    const nora = one('SELECT id, updated_at AS v, subject, body FROM outreach_mails WHERE email = ?', 'nora@' + site);
    await call('/api/staff/outreach/mails/' + nora.id, { method: 'PATCH', data: { act: 'leave-out', version: (await call('/api/staff/outreach/mails?show=planned')).mails.find((mail) => mail.id === nora.id).version }, headers: admin });
    await page.click('.d-sheet:not([hidden]) button', 'Start');
    await page.sees('.d-sheet:not([hidden]) [data-error]', 'changed');
    assert.equal(one('SELECT state FROM outreach_rounds ORDER BY made_at DESC, rowid DESC').state, 'draft');
    await page.sees('.d-sheet:not([hidden]) strong', '1 email for 1 customer');
    await page.sees('.d-sheet:not([hidden]) .or-mail', 'Not sent');
    const starts = () => page.requests.filter((line) => /POST .*\/start$/.test(line)).length, before = starts();
    await page.run("(() => { const button = [...document.querySelectorAll('.d-sheet:not([hidden]) button')].find((one) => one.textContent === 'Start'); button.click(); button.click(); })()");
    await page.gone('.d-sheet:not([hidden])');
    assert.equal(starts() - before, 1, 'two presses start once');
    await page.sees('#outreach-panel', 'Started. Sending is off');
    await page.sees('.or-row .portal-tag, .or-row .crm-chips', 'Running');
    await fits(page, '#hiring-contacts', phone);
    await picture(page, 'rounds-' + size);
    await page.click('.or-row button', 'Stop');
    await page.sees('.or-row .crm-chips', 'Stopped');

    // ---------- 3 Answers ----------
    write("UPDATE outreach_mails SET state = 'sent', why = NULL, taken_at = ?1, sent_at = ?1, thread_id = 't1', gmail_id = 'g1', rfc_id = 'r1', answer = 'interested', answer_text = 'Thank you, could we talk on Tuesday?', answer_from = ?2, answer_at = ?1 WHERE id = ?3", iso(-1), 'nora@' + site, nora.id);
    await go_(page, '#hiring-contacts?answer=' + nora.id);
    await page.sees('.or-answer blockquote', 'could we talk on Tuesday');
    await page.click('.or-answer summary', 'Write an answer');
    // News draw the list anew. What somebody opened stays open, also before the first letter is typed.
    await page.run("window.card = document.querySelector('.or-answer'); dispatchEvent(new CustomEvent('gh:changed', { detail: { id: 1, all: true, changes: [], runs: [] } }))");
    await page.until("!window.card.isConnected && document.querySelector('.or-answer')", 'the list drawn anew');
    assert.deepEqual(await page.run("[...document.querySelectorAll('.or-answer details')].map((fold) => fold.querySelector('summary').textContent + ' ' + fold.open)"), ['Our email false', 'Write an answer true'], 'what somebody opened stays open');
    await page.type('.or-answer textarea', 'Hello Nora,\n\nTuesday at 10 is good for me.');
    await fits(page, '#outreach-panel', phone);
    await picture(page, 'answer-' + size);
    await page.click('.or-answer button', 'Copy');
    await page.until("(window.copied || '').includes('Tuesday at 10')", 'the copied answer');
    await page.click('.or-answer button', 'Send from the mailbox');
    await page.sees('.or-answer [data-error]', 'Sending is off');
    assert.match(await page.run("sight('.or-answer textarea').value"), /Tuesday at 10/, 'a refused answer keeps its text');
    await allow();
    await page.run("(() => { const button = [...document.querySelectorAll('.or-answer button')].find((one) => one.textContent === 'Send from the mailbox'); button.click(); button.click(); })()");
    await page.sees('#outreach-panel [role=status]', "It leaves from the customer's mailbox");
    assert.equal(one("SELECT COUNT(*) AS n FROM outreach_mails WHERE parent_id = ? AND kind = 'answer'", nora.id).n, 1, 'two presses, one answer');
    await call('/api/staff/outreach/stop-all', { method: 'POST', data: {} });
    await go_(page, '#hiring-contacts?answer=' + nora.id);
    await page.click('.or-answer button', 'Not now');
    await page.sees('#outreach-panel [role=status]', 'Noted: Not now.');
    assert.deepEqual(await page.run("[!!document.querySelector('.or-answer .crm-chips')?.textContent.includes('Waits'), !!document.querySelector('#outreach-bar .crm-col-count:not([hidden])')]"), [false, false], 'when it is said, the card and the number in the tabs have changed: nothing moves under the next press');
    assert.equal(one('SELECT answer FROM outreach_mails WHERE id = ?', nora.id).answer, 'notnow');

    // ---------- 4 By role: one email, by hand ----------
    write("UPDATE hiring_contacts SET rest_until = NULL WHERE email LIKE ?", '%' + site);
    await page.click('#outreach-bar button', 'By role');
    await page.sees('#hc-root h2');
    await page.quiet();
    await fits(page, '#hc-root', phone);
    assert.deepEqual(page.problems.filter((line) => !/status of 409/.test(line)), [], 'the page of the owner: only the two refusals of above');
    await page.close();

    // ---------- 5 Control and the card of the customer ----------
    page = await start('owner', '/staff#control?view=outreach', shape);
    await page.sees('#control h2', 'HR outreach');
    const press = (text) => page.click('#control button', text);
    await press('Allow sending');
    await page.sees('#control [data-error]');
    assert.ok(!state() || !JSON.parse(state().value_json).on, 'without the three ticks nothing is allowed');
    for (const words of ['privacy page', 'solicitor', 'test email']) await page.click('#control .or-allow label', words);
    await fits(page, '#control', phone);
    await picture(page, 'control-' + size);
    await press('Allow sending');
    await page.sees('#control', 'Sending is on');
    await press('Stop all');
    await page.sees('#control', 'Sending is off');
    assert.equal(JSON.parse(state().value_json).on, false);
    assert.deepEqual(page.problems.filter((line) => !/status of 4\d\d/.test(line)), [], 'Control');
    await page.close();
    page = await start('admin', '/staff#control?view=outreach', shape);
    await page.sees('#control', 'Only an owner can allow sending');
    assert.equal(await page.run("[...document.querySelectorAll('#control button')].some((one) => one.checkVisibility() && one.textContent === 'Allow sending')"), false);
    await page.goto('/staff#customers?customer=' + eva);
    await page.sees('.cd-ws .or-card summary'); // not quiet(): between two answers of the window nothing is on its way
    if (await page.run("Boolean(document.querySelector('.or-card'))")) {
      await page.click('.or-card summary');
      await page.type('.or-card input[name=employer]', 'Lee Cafe');
      await fits(page, '.or-card', phone);
      await page.click('.or-card button', 'Save');
      await page.sees('.or-card [role=status]', 'Saved');
      assert.equal(JSON.parse(one('SELECT outreach_json AS j FROM applydesk_autopilot WHERE candidate_id = ?', eva).j).employer, 'Lee Cafe');
      await picture(page, 'card-' + size);
    } else throw new Error('the card HR emails is not in the window');
    await page.close();

    // ---------- 6 The one line the customer reads ----------
    page = await start(eva, '/dashboard#applications', shape);
    await page.click('#job-list + details summary', 'We wrote to 1 employer for you');
    await page.sees('#job-list + details li', firm);
    assert.doesNotMatch(await page.text('#job-list + details'), /Nora|ApplyJet|interested/i);
    await fits(page, '#job-list + details', phone);
    await picture(page, 'customer-' + size);
    await page.close();
  }
  // Who may not run Operations sees none of it.
  const page = await start('bookings', '/staff#hiring-contacts', { width: 1280, height: 900 });
  assert.equal(await page.run("Boolean(sight('#outreach-panel h2'))"), false);
  assert.equal(page.requests.filter((line) => line.includes('/outreach')).length, 0);
} finally { await browser.close(); }
console.log('HR emails: the screens at 1280 and at 390 passed.');
