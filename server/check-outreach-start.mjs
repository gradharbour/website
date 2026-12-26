import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { admin, allow, application, call, clean, contact, count, customer, day, env, go, iso, job, list, one, owner, round, settings, worker, write } from '../scripts/outreach-world.mjs';
import { openBrowser } from '../scripts/browser-probe.mjs';

// "Start outreach": the one way into the HR emails (dist/staff-outreach-start.js). First what the server says for it: what stands in the way of sending, who cannot start and where that is repaired, a round that is
// prepared before the firm's name is written, a list of bare addresses, and the wish for people to Scrape Studio. Then the sheet in a real Chrome at 1280 and at 390. PICTURES=<folder> keeps pictures.
// Synthetic people only, and no email leaves.
go(new Date(performance.timeOrigin + performance.now()).toISOString()); // the pages know the real day
const home = (query = '', headers = admin) => call('/api/staff/outreach' + query, { headers });

// ---------- 1 What stands in the way, and who cannot start ----------
customer('eva', { name: 'Eva Walsh' }); customer('tom', { name: 'Tom Ward', employer: '' }); customer('off', { name: 'Off Byrne' }); customer('gone', { name: 'Gone Quinn', mailbox: false });
write("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'off'"); write("DELETE FROM job_inboxes WHERE candidate_id = 'off'");
let first = await home();
assert.deepEqual(first.blocks.map((one) => one.key), ['firm', 'switch']);
assert.deepEqual(first.owners, ['owner@example.com'], 'who can allow it');
const said = (from) => Object.fromEntries(from.customers.map((one) => [one.id, [one.cannot, one.repair?.tab ?? null]]));
assert.deepEqual(said(first), { eva: ['', null], gone: ['', 'account'], tom: ['"Works now at" is empty: write the company or choose "No job now"', 'overview'] }, 'a mailbox that is missing is no reason, those emails wait');
assert.deepEqual(said(await home('?customers=off')).off, ['ApplyJet is paused for this customer.', 'overview'], 'somebody who was ticked is in the list with the reason');
write("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'eva'");
assert.ok(said(await home()).eva[0], 'a paused customer cannot start');
write("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'eva'");
write("DELETE FROM job_inboxes");
assert.deepEqual((await home()).blocks.map((one) => one.key), ['firm', 'switch', 'mailbox']);

// ---------- 2 A round before the firm's name is there ----------
application('eva', 'Acme'); contact('Acme');
let view = await round({ customers: ['eva'] }, { start: false, headers: admin });
assert.deepEqual([view.bare, view.firm, view.counts.planned], [true, false, 1], 'everything up to Start can be prepared');
assert.match(view.mails[0].body, /\n--\nThe name and address of the firm come here, helps me/);
const path = '/api/staff/outreach/rounds/' + view.id, plan = () => call(path + '/plan', { method: 'POST', data: {}, headers: admin });
await call(path + '/start', { data: { plan: view.plan }, headers: admin }, 409);
await call('/api/staff/outreach/mails/' + view.mails[0].id, { method: 'PATCH', data: { act: 'text', version: view.mails[0].version, subject: 'my own subject', body: view.mails[0].body.split('\n\n--\n')[0] }, headers: admin });
assert.equal((await plan()).bare, true, 'without the name nothing changes');
await settings();
view = await plan();
assert.deepEqual([view.bare, view.firm, view.mails[0].subject], [false, true, 'my own subject'], 'what a person changed stays');
assert.match(view.mails[0].body, /\n--\nGradHarbour, 1 Quay Street, Dublin 1, helps me/);
assert.deepEqual((await home()).blocks.map((one) => one.key), ['switch', 'mailbox']);
assert.equal((await call(path + '/start', { data: { plan: view.plan }, headers: admin })).state, 'running');
assert.equal(list('SELECT 1 FROM outreach_mails WHERE taken_at IS NOT NULL').length, 0);
await allow();
assert.deepEqual((await home()).blocks.map((one) => one.key), ['mailbox']);

// ---------- 3 A list of bare addresses ----------
job('eva', 'Harbour Acme');
const rows = (all, more = {}) => call('/api/staff/outreach/uploads', { data: { upload: 'pasted', kind: 'people', rows: all, boxes: { country: 'Ireland', sourceUrl: 'https://harbouracme.ie/jobs', sourceOn: day(-1) }, preview: true, ...more }, headers: admin }).then((answer) => answer.rows.map((one) => [one.pile, one.why]));
assert.deepEqual(await rows([{ email: 'jobs@harbouracme.ie' }, { email: 'jobs@nobodyknows.ie' }, { email: 'jobs@gmail.com' }]), [['new', ''], ['refused', 'The company has no name'], ['refused', 'A private address, not one of a company']], 'a name we know comes in, one we do not know is not made up');
await rows([{ email: 'jobs@harbouracme.ie' }], { preview: false });
assert.equal(one("SELECT company FROM hiring_contacts WHERE email = 'jobs@harbouracme.ie'").company, 'Harbour Acme');

// A round for exactly the people of a list, also those who were here before it.
const ids = (await call('/api/staff/outreach/uploads', { data: { upload: 'pasted again', kind: 'people', rows: [{ email: 'jobs@harbouracme.ie' }], boxes: {}, preview: false }, headers: admin })).rows.map((one) => one.id);
await call(path + '/stop', { data: {}, headers: admin });
contact('Other Firm', { kind: 'inbox', invites: 1, name: '', title: null, email: 'jobs@otherfirm.ie' });
await settings({ everybody: true });
const small = await round({ customers: ['eva'], people: ids }, { start: false, headers: admin });
assert.deepEqual([small.list, small.mails.map((mail) => mail.email)], [1, ['jobs@harbouracme.ie']]);
await call('/api/staff/outreach/rounds', { data: { customers: ['eva'], people: [] }, headers: admin }, 422);

// ---------- 4 The wish for people ----------
const wish = (ask, status = 201, more = {}) => call('/api/staff/scrapes', { data: { kind: 'people', ask, ...more }, headers: admin }, status);
for (const [ask, why] of [[{ roles: ['HR Manager'] }, 'no place and no website'], [{ companies: ['gmail.com'] }, 'a private provider'], [{ companies: ['linkedin.com'] }, 'a job site'], [{ places: ['Dublin'], roles: ['nora@acme.ie'] }, 'an address'], [{ places: ['Dublin'], customer: 'eva' }, 'a field nobody knows'], [{ places: ['Dublin'], roles: ['Eva Walsh'] }, 'the name of a customer'], [{ places: 'Dublin' }, 'no list']]) assert.ok((await wish(ask, 422)).error, why);
const ask = { roles: ['HR Manager'], companies: ['https://www.acme.ie/team', 'acme.ie'], places: ['Dublin'], most: 50 };
assert.deepEqual((await wish(ask, 200, { preview: true })).leaves, { kind: 'people', value: '', place: '', ask: { roles: ['HR Manager'], companies: ['acme.ie'], places: ['Dublin'], most: 50 } });
const { ask: made } = await wish(ask), { ask: twice } = await wish(ask, 200);
assert.equal(made.id, twice.id, 'the same wish is made once');
assert.equal(made.kind, 'people');
const studio = { Authorization: 'Bearer ' + (await call('/api/staff/agents', { data: { name: 'studio', scope: 'scraper' } }, 201)).key };
const given = (await call('/api/agent/scrapes', { headers: studio })).asks;
assert.deepEqual(given.map(({ askedAt, ...rest }) => rest), [{ id: made.id, kind: 'people', value: '', place: '', ask: { roles: ['HR Manager'], companies: ['acme.ie'], places: ['Dublin'], most: 50 } }], 'never who asked, or for whom');
const asked = () => call('/api/staff/scrapes?people=1', { headers: admin });
assert.deepEqual((await asked()).studio, { key: true, people: false }, 'the Scrape Studio of today does not know it');
await call('/api/agent/jobs', { data: { event: 'jobs', contract: 3, jobs: [] }, headers: studio });
assert.deepEqual((await asked()).studio, { key: true, people: true });
const nora = { email: 'mary@acme.ie', full_name: 'Mary Ward', title: 'Talent Lead', company: 'Acme', company_domain: 'acme.ie', kind: 'talent', verification: 'printed', source: 'Scrape Studio', country: 'IE', source_url: 'https://acme.ie/team', source_on: day(0), ask: made.id };
await call('/api/agent/contacts', { data: { contacts: [nora] }, headers: studio });
write("UPDATE hiring_contacts SET tag = 'our own' WHERE email = 'jobs@harbouracme.ie'");
await call('/api/agent/contacts', { data: { contacts: [{ ...nora, email: 'jobs@harbouracme.ie', full_name: '', title: '', company: 'Harbour Acme', company_domain: 'harbouracme.ie', kind: 'inbox' }] }, headers: studio });
assert.deepEqual(list('SELECT email, tag FROM hiring_contacts WHERE tag IS NOT NULL ORDER BY email'), [{ email: 'jobs@harbouracme.ie', tag: 'our own' }, { email: 'mary@acme.ie', tag: 'Search ' + made.id }], 'a tag of the team stays');
await call('/api/agent/scrapes/' + made.id, { data: { state: 'done', found: 1, message: '1 person.' }, headers: studio });
assert.deepEqual((await asked()).asks.map(({ id, kind, state, found }) => ({ id, kind, state, found })), [{ id: made.id, kind: 'people', state: 'done', found: 1 }]);
assert.deepEqual((await call('/api/staff/outreach/people', { headers: admin })).tags.find((one) => one.id === 'Search ' + made.id), { id: 'Search ' + made.id, n: 1, ready: 1 });
count.calls = 0;
await home();
assert.ok(count.calls <= 8, 'the page used ' + count.calls + ' calls');

// ---------- 5 The sheet, at 1280 and at 390 ----------
const browser = await openBrowser('Start outreach', { worker, env, people: { owner, admin } });
if (!browser) { console.log('Skipped the sheet Start outreach: no Chrome on this computer.'); process.exit(0); }
const S = '.d-sheet:not([hidden])', picture = async (page, name) => { if (process.env.PICTURES) await writeFile(process.env.PICTURES + '/' + name + '.png', Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const start = async (who, where, shape) => {
  const page = await browser.open(who, where, shape);
  if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1");
  await page.quiet();
  return page;
};
const fits = async (page, css, phone) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, css + ' scrolls sideways');
  assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(p, li, h2, h3, input, select, textarea, button)')].filter((node) => node.checkVisibility() && !node.classList.contains('pick-value')).flatMap((node) => { const at = node.getBoundingClientRect(); return at.right > innerWidth + 1 || at.left < -1 ? [node.textContent.slice(0, 40)] : []; })`), [], css);
  assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} [placeholder]')].map((node) => node.placeholder)`), [], css);
  assert.equal(await page.run(`[...document.querySelectorAll('${css}')].some((node) => /\\b(null|undefined|NaN)\\b|ApplyJet/.test(node.innerText))`), false, css + ' shows a word of the program');
  if (phone) assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(select, .button, summary, .crm-check)')].filter((node) => node.checkVisibility() && node.getBoundingClientRect().height < 40).map((node) => node.className + ' ' + node.textContent.slice(0, 30) + ' ' + node.getBoundingClientRect().height)`), [], css);
};
// Pasted, as with Ctrl+V: the text stands in the box and the browser says "paste".
const paste = async (page, text) => {
  await page.type(S + ' textarea[name=pasted]', text);
  await page.run(`sight('${S} textarea[name=pasted]').dispatchEvent(new ClipboardEvent('paste', { bubbles: true }))`);
  await page.quiet();
};
const fill = (page, css, value) => page.run(`(() => { const field = document.querySelector('${S} ' + ${JSON.stringify(css)}); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const ticked = (page) => page.run(`[...document.querySelectorAll('${S} .os-who input:checked')].map((node) => node.name.split(':')[1])`);
const quietly = (page) => page.problems.filter((line) => !/status of 409/.test(line));
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    clean();
    write('DELETE FROM scrape_requests');
    const phone = size === 'phone', eva = customer('eva' + size, { name: 'Eva Walsh' }), tom = customer('tom' + size, { name: 'Tom Ward', employer: '' }), mia = customer('mia' + size, { name: 'Mia Lynch', mailbox: false });
    application(eva, 'Acme'); contact('Acme'); application(eva, 'Beta');

    // What blocks sending stands on the page and in the sheet, with the button that solves it.
    let page = await start('owner', '/staff#hiring-contacts', shape);
    await page.sees('#outreach-panel .os-blocks [data-key=firm] button', 'Write the name');
    await page.click('#outreach-bar button', 'Start outreach');
    await page.sees(S + ' .os-blocks [data-key=switch] button', 'Allow sending');
    assert.deepEqual(await page.run(`[...document.querySelectorAll('${S} .os-step h3')].map((node) => node.lastChild.textContent)`), ['For whom', 'People', 'Emails']);
    assert.deepEqual(await ticked(page), [], 'nobody is ticked by itself');
    await page.click(S + ' button', 'Write the emails');
    await page.sees(S + ' [data-error]', 'Choose at least one customer');
    await page.sees(S + ' .os-who li', 'Emails wait: ');
    await fits(page, S, phone);
    await picture(page, 'start-' + size);
    // Who cannot start: the reason, and the button leads to where it is repaired.
    await page.click(S + ' .os-who label', 'Eva Walsh');
    await page.click(S + ' summary', '1 customer cannot start yet');
    await page.sees(S + ` li[data-id=${tom}]`, 'Works now at');
    await page.click(S + ` li[data-id=${tom}] button`);
    await page.until("location.hash.includes('customer=" + tom + "')", 'the window of the customer');
    await page.quiet();
    await page.goto('/staff#hiring-contacts');
    await page.quiet();

    // ---------- A list, only pasted ----------
    await page.click('#outreach-bar button', 'Start outreach');
    await page.sees(S + ' .os-who');
    assert.deepEqual(await ticked(page), [eva], 'closed and opened again: the choice is still there');
    await page.click(S + ' label', 'Paste or upload a list');
    // Read alone: names as Outlook writes them are no job titles, and something that is no list at all costs no time.
    const readIn = (text) => page.run(`import('/staff-outreach-upload.js').then(({ readPasted }) => readPasted(${JSON.stringify(text)}))`);
    assert.deepEqual(await readIn('Byrne, Nora <nora@acme.ie>; Roe, Mary, HR Manager <mary@beta.ie>'), [['Name', 'Job title', 'Email', 'Company'], ['Byrne, Nora', '', 'nora@acme.ie', ''], ['Roe, Mary', 'HR Manager', 'mary@beta.ie', '']]);
    const clock = performance.now();
    await page.run(`import('/staff-outreach-upload.js').then(({ readPasted }) => { readPasted('a'.repeat(200000)); readPasted('a@' + 'a.'.repeat(60000)); return 1; })`);
    assert.ok(performance.now() - clock < 5000, 'a long text without a space took ' + Math.round(performance.now() - clock) + ' ms');
    for (const [shapeOf, text, fresh, refused] of [
      ['Excel', 'Name\tJob title\tEmail\tCompany\nMary Ward\tRecruiter\tmary@beta.ie\tBeta\nSean Kelly\tHR Manager\tsean@gmail.com\tBeta', '1 not written to yet', ['private address', 'sean@gmail.com']],
      ['addresses', 'jobs@acme.ie\njobs@nobodyknows.ie, careers@acme.ie', '2 not written to yet', ['The company has no name', 'jobs@nobodyknows.ie']],
      ['names', 'Paula Roe <paula@gamma.ie>, Gamma Ltd\nOwen Lee <owen@delta.ie>, Delta', '2 not written to yet', null]]) {
      await paste(page, text);
      await page.sees(S + ' .or-upload summary', fresh);
      if (refused) for (const words of refused) await page.sees(S + ' .or-upload details:has(summary) li', words); else assert.equal(await page.run(`Boolean(sight('${S} .or-upload summary', 'refused'))`), false, shapeOf);
    }
    assert.equal(one('SELECT COUNT(*) AS n FROM hiring_contacts').n, 1, 'nothing is saved before Save');
    // A company nobody knows is written by a person, never guessed.
    await paste(page, 'jobs@nobodyknows.ie');
    await page.sees(S + ' .or-firms label', 'nobodyknows.ie');
    await fill(page, '.or-firms input', 'Nobody Knows');
    await page.pick(S + ' .or-upload .or-grid select', 'Ireland');
    await page.run(`(() => { document.querySelectorAll('${S} .or-upload .or-grid input')[1].value = 'https://nobodyknows.ie/jobs'; })()`);
    await page.pick(S + ' .or-upload input[type=date]', day(-2));
    await page.click(S + ' .or-upload button', 'Check the rows');
    await page.sees(S + ' .or-upload summary', '1 new');
    await fits(page, S, phone);
    await picture(page, 'list-' + size);
    await page.click(S + ' .or-upload button', 'Save');
    await page.sees(S + ' .os-count', '1 person in your list');
    assert.deepEqual(one("SELECT company, country FROM hiring_contacts WHERE email = 'jobs@nobodyknows.ie'"), { company: 'Nobody Knows', country: 'IE' });

    job(eva, 'Nobody Knows');

    // ---------- Scrape Studio ----------
    await page.click(S + ' label', 'Find with Scrape Studio');
    await page.sees(S + ' .crm-why', 'Scrape Studio');
    await fill(page, 'input[name=companies]', 'acme.ie, beta.ie');
    await fill(page, 'input[name=roles]', 'HR Manager');
    await page.click(S + ' button', 'Check what is sent');
    await page.sees(S + ' .jf-leaves', 'acme.ie, beta.ie');
    assert.doesNotMatch(await page.text(S + ' .jf-leaves dl'), /Eva|Walsh|evadesk|evaphone/);
    assert.equal(one('SELECT COUNT(*) AS n FROM scrape_requests').n, 0, 'a look sends nothing');
    await fits(page, S, phone);
    await picture(page, 'studio-' + size);
    await page.click(S + ' .jf-leaves button', 'Ask Scrape Studio');
    await page.sees(S + ' .os-wishes li', 'Waiting');
    const wished = one('SELECT id, state FROM scrape_requests');
    const key = { Authorization: 'Bearer ' + (await call('/api/staff/agents', { data: { name: 'studio-' + size, scope: 'scraper' } }, 201)).key };
    assert.equal((await call('/api/agent/scrapes', { headers: key })).asks[0].id, wished.id);
    await call('/api/agent/scrapes/' + wished.id, { data: { state: 'taken' }, headers: key });
    const news = () => page.run("window.dispatchEvent(new CustomEvent('gh:live', { detail: {} })); 1");
    await news();
    await page.sees(S + ' .os-wishes li', 'Being done');
    await call('/api/agent/contacts', { data: { contacts: [{ ...nora, company: 'Beta', company_domain: 'beta.ie', email: 'mary@beta.ie', source_url: 'https://beta.ie/team', ask: wished.id }] }, headers: key });
    await call('/api/agent/scrapes/' + wished.id, { data: { state: 'done', found: 1, message: '1 person.' }, headers: key });
    await news();
    await page.sees(S + ' .os-wishes li', '1 found');
    await page.click(S + ' .os-wishes button', 'Take these 1');
    await page.sees(S + ' .os-wishes button', 'These are taken');

    // ---------- The emails: made, changed, closed, opened again ----------
    await page.click(S + ' button', 'Write the emails');
    await page.sees(S + ' .os-sum', '1 email for 1 customer');
    assert.deepEqual(list('SELECT email FROM outreach_mails').map((mail) => mail.email), ['mary@beta.ie'], 'only the people of the search');
    await page.run('window.confirm = () => true');
    await page.click(S + ' button', 'Other choices');
    await page.sees(S + ' .os-who');
    assert.equal(one('SELECT COUNT(*) AS n FROM outreach_rounds').n, 0, 'the draft is gone, the choices stay');
    assert.deepEqual(await ticked(page), [eva]);
    await page.click(S + ' label', 'People we have');
    await page.click(S + ' button', 'Write the emails');
    await page.sees(S + ' .os-sum', '3 emails for 1 customer');
    assert.equal(await page.run(`sight('${S} .os-step[data-step="4"] button', 'Start').disabled`), true, 'not before the name of the firm is there');
    await page.sees(S + ' .os-step[data-step="4"]', 'First the name and address of the firm');
    const mail = one("SELECT id FROM outreach_mails WHERE email = 'mary@beta.ie'").id, card = `${S} .or-mail[data-id="${mail}"]`;
    if (!await page.run(`document.querySelector('${card} details').open`)) await page.click(card + ' summary');
    await page.click(card + ' button', 'Change');
    await page.type(card + ' input[name=subject]', 'A subject of our own');
    await page.click(card + ' button', 'Save the text');
    await page.sees(card + ' strong', 'A subject of our own');
    await page.press('Escape');
    await page.gone(S);
    await settings();
    await page.click('#outreach-bar button', 'Start outreach');
    await page.click(S + ' .os-draft button', 'Open the draft');
    await page.sees(S + ' .os-sum', '3 emails for 1 customer');
    assert.deepEqual({ ...one('SELECT subject, body LIKE ? AS signed FROM outreach_mails WHERE id = ?', '%GradHarbour, 1 Quay Street%', mail) }, { subject: 'A subject of our own', signed: 1 }, 'what was changed stays, and the name comes in');
    if (!await page.run(`document.querySelector('${card} details').open`)) await page.click(card + ' summary');
    await page.click(card + ' button', 'Leave out');
    await page.sees(S + ' .os-step[data-step="4"] strong', '2 emails, at most');
    await page.sees(S + ' .os-step[data-step="4"]', 'Sending is off');
    await fits(page, S, phone);
    await picture(page, 'emails-' + size);
    // Somebody else pressed Start first, or the answer to it was lost: the sheet says so and offers no second Start.
    const begun = '/api/staff/outreach/rounds/' + one('SELECT id FROM outreach_rounds').id;
    await call(begun + '/start', { data: { plan: (await call(begun, { headers: admin })).plan }, headers: admin });
    await page.click(S + ' .os-step[data-step="4"] button', 'Start');
    await page.sees(S + ' .os-draft', 'was started by admin@example.com');
    assert.equal(await page.run(`Boolean(sight('${S} .os-step button', 'Start'))`), false, 'no second Start');
    await fits(page, S, phone);
    await page.click(S + ' .os-draft button', 'See the round');
    await page.gone(S);
    await page.sees('#outreach-panel', 'Started. Sending is off');
    assert.deepEqual([one('SELECT state FROM outreach_rounds').state, one('SELECT COUNT(*) AS n FROM outreach_mails WHERE taken_at IS NOT NULL').n], ['running', 0], 'it runs, and nothing leaves');
    // The same choices again: a round for the people of a list never turns into one for everybody.
    write("UPDATE outreach_rounds SET choice_json = json_set(choice_json, '$.only', json('[\"x\"]'))");
    await page.click('#outreach-panel button', 'Same choices again');
    await page.sees(S + ' .portal-feedback', 'for a list of 1 person');
    assert.equal(await page.run(`document.querySelector('${S} [name=os-from]:checked').value`), 'list');
    await page.press('Escape');
    await page.gone(S);
    assert.equal(await page.run("Boolean(sight('#outreach-panel .os-blocks [data-key=firm]'))"), false, 'what is solved is gone');
    assert.deepEqual(quietly(page), []);
    await page.close();

    // ---------- The other doors ----------
    page = await start('admin', '/staff#customers?customer=' + mia, shape);
    await page.click('.or-card button', 'Start outreach');
    await page.sees(S + ' .os-who');
    assert.deepEqual(await ticked(page), [mia], 'the customer of the window');
    await page.sees(S + ' .os-blocks', 'An owner does this: owner@example.com');
    await page.click(S + ' .os-all button', 'Choose nobody');
    await fits(page, S, phone);
    await picture(page, 'card-' + size);
    await page.close();
    page = await start('admin', '/staff#customers', shape);
    if (await page.run("Boolean(sight('#cd-view-table'))")) await page.click('#cd-view-table');
    await page.click('#founder-customers [aria-label="Choose Tom Ward"]');
    await page.click('#cd-bar button', 'Start outreach');
    await page.sees(S + ' .os-who li', 'Works now at');
    assert.deepEqual(await ticked(page), [], 'who cannot start is not ticked, the reason stands open');
    await page.close();
    page = await start('admin', '/staff#control', shape);
    await page.click('#control input[aria-label="Choose Eva Walsh"]');
    await page.click('#control button', 'Start outreach');
    await page.sees(S + ' .os-who');
    assert.deepEqual(await ticked(page), [eva]);
    assert.deepEqual(quietly(page), []);
    await page.close();
  }
} finally { await browser.close(); }
console.log('Start outreach: the server, and the sheet at 1280 and at 390 passed.');
