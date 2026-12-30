import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The screens of the two addresses and of the job mailbox, in a real Chrome at 1280 and at 390: the customer's page, the customer's window (Details and
// Account) and the column in Control. What the server does with a mail is in check-job-inbox.mjs. PICTURES=<folder> keeps a picture of each screen.
// Synthetic people only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    if (args.length > 100) throw new Error('too many SQL variables');
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { calls += 1; return this.read().results[0] || null; }
  all() { calls += 1; return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const mails = [];
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, MAIL: { async send(message) { mails.push(message); return { messageId: 'm' }; } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const people = { owner: person('owner') };
const write = (query, ...args) => sql.prepare(query).run(...args), one = (query, ...args) => sql.prepare(query).get(...args);
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString();
let ip = 10;
async function call(path, { data, method = data ? 'POST' : 'GET', headers = people.owner } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const answer = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(answer).slice(0, 300));
  return answer;
}
const box = (id) => call(`/api/staff/candidates/${id}/job-mailbox`);
// A mail that a mailbox forwards to the secret address.
async function arrive(to, mailbox, from, subject, text) {
  const envelope = mailbox ? mailbox.replace('@', '+caf_=' + to.replace('@', '=') + '@') : from, signed = from.split('@')[1];
  const bytes = new TextEncoder().encode([`Authentication-Results: mx.cloudflare.net; dkim=pass header.d=${signed} header.s=s1; spf=pass (mx.cloudflare.net: domain of x) smtp.mailfrom=${envelope}`,
    `From: Sender <${from}>`, `To: ${mailbox}`, `Subject: ${subject}`, `Message-ID: <${ip++}@mail.example>`, 'Content-Type: text/plain; charset=utf-8', '', text].join('\r\n'));
  await worker.email({ from: envelope, to, rawSize: bytes.length, headers: new Headers(), raw: new Response(bytes).body, setReject(reason) { throw new Error(reason); }, async forward() { throw new Error('forwarded'); } }, env);
}
const wide = ['desk', 'phone'].flatMap((size) => ['ann', 'ben', 'cleo', 'dan'].map((name) => name + size));
for (const id of wide) {
  people[id] = person(id);
  await call('/api/account', { method: 'POST', headers: people[id] });
  write("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', 'MSc', 'Data Analyst', 'SQL', 'Full time', ?)", id, id[0].toUpperCase() + id.slice(1), iso(-30));
  write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`,
    's-' + id, id, iso(-20).slice(0, 10), iso(60).slice(0, 10), iso(-20), iso(-20));
}

const browser = await openBrowser('job mailbox', { worker, env, people });
if (!browser) { console.log('Skipped the screens of the job mailbox: no Chrome on this computer.'); process.exit(0); }
const picture = async (page, name) => { if (process.env.PICTURES) await writeFile(process.env.PICTURES + '/' + name + '.png', Buffer.from((await page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const start = async (who, path, shape) => {
  const page = await browser.open(who, path, shape);
  if (process.env.WIDE) await page.run("const wide = new CSSStyleSheet(); wide.replaceSync('* { letter-spacing: .45px !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide]; 1"); // buttons and dropdowns do not take the letters of the page
  await page.run("navigator.clipboard.writeText = async (text) => { window.copied = text; }");
  return page;
};
// Nothing stands out of the screen at the side, and nothing that is pressed on a phone is smaller than a finger.
const fits = async (page, css, phone) => {
  assert.equal(await page.run('document.documentElement.scrollWidth <= innerWidth'), true, css + ' scrolls sideways');
  assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(p, li, code, input, button, h3)')].filter((node) => node.checkVisibility() && !node.closest('.ctl-strip')).flatMap((node) => { const at = node.getBoundingClientRect(); return at.right > innerWidth + 1 || at.left < -1 ? [node.textContent.slice(0, 40)] : []; })`), [], css);
  if (phone) assert.deepEqual(await page.run(`[...document.querySelectorAll('${css} :is(input, .button, .cd-seg button)')].filter((node) => node.checkVisibility() && (node.type === 'checkbox' ? node.closest('label') : node).getBoundingClientRect().height < 36).map((node) => node.textContent || node.name || node.id)`), [], css);
};
try {
  for (const [size, shape] of Object.entries({ desk: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
    const phone = size === 'phone', [ann, ben, cleo, dan] = ['ann', 'ben', 'cleo', 'dan'].map((name) => name + size);
    // ---------- 1. The customer's page ----------
    let page = await start(ann, '/dashboard#profile', shape);
    await page.click('#your-emails > summary');
    await page.sees('#addresses');
    assert.equal(await page.run("document.querySelectorAll('#addresses [placeholder]').length"), 0, 'no example in a box');
    await page.type('#addresses [name=jobsEmail]', ann + '.jobs@gmail.com');
    await page.type('#addresses [name=personalEmail]', ann + '.home@mail.example');
    await page.click('#addresses button[type=submit]');
    await page.sees('#addresses-said', 'We sent a link to your personal address.');
    await page.sees('#personal-waits', 'Not confirmed');
    await page.click('#personal-again');
    await page.sees('#addresses-said', 'A link is on its way already.');
    await fits(page, '#your-emails', phone);
    await picture(page, 'customer-' + size);
    assert.deepEqual({ ...one('SELECT jobs_email AS jobs, personal_email AS personal, personal_proven_at AS proven FROM customer_addresses WHERE candidate_id = ?', ann) }, { jobs: ann + '.jobs@gmail.com', personal: ann + '.home@mail.example', proven: null });
    // The link in that email, pressed in a real browser: a form on a page of its own. Opened, then confirmed.
    const linked = await start(ann, /(\/api\/personal-email\?\S+)/.exec(mails.at(-1).text)[1], shape);
    await picture(linked, 'link-' + size);
    await linked.click('button', 'Confirm');
    await linked.sees('h1', 'Address confirmed');
    assert.deepEqual(linked.problems, []);
    await linked.close();
    write('UPDATE customer_addresses SET personal_proven_at = NULL WHERE candidate_id = ?', ann);
    // The team corrects the address for applications while this page stands open. Saving the other box leaves it as the team made it.
    const team = (data) => call(`/api/staff/candidates/${ann}/addresses`, { method: 'PUT', data });
    await team({ jobsEmail: ann + '.right@gmail.com' });
    await page.type('#addresses [name=personalEmail]', ann + '.other@mail.example');
    await page.click('#addresses button[type=submit]');
    await page.until(`document.querySelector('#addresses [name=jobsEmail]').value === '${ann}.right@gmail.com'`, 'the address the team made');
    assert.equal(one('SELECT jobs_email AS jobs FROM customer_addresses WHERE candidate_id = ?', ann).jobs, ann + '.right@gmail.com');
    await team({ jobsEmail: ann + '.jobs@gmail.com' });
    // A wrong one is refused, and what was typed stays.
    await page.type('#addresses [name=personalEmail]', ann + '@example.com');
    await page.click('#addresses button[type=submit]');
    await page.sees('#addresses-said[data-error]', 'The reports go to this address already.');
    assert.equal(await page.run("document.querySelector('#addresses [name=personalEmail]').value"), ann + '@example.com');
    assert.equal(page.problems.filter((line) => !/422/.test(line)).join(), '');
    await page.close();

    // ---------- 2. The team, Details ----------
    page = await start('owner', '/staff#customers?customer=' + ann + '&tab=details', shape);
    const emails = '.cd-ws .cd-fold:has(form[aria-label="Email addresses"])';
    await page.click('.cd-ws .cd-fold > summary', 'Email addresses');
    await page.sees(emails + ' .d-chip', 'Not confirmed');
    assert.equal(await page.run(`document.querySelector('${emails} [name=jobsEmail]').value`), ann + '.jobs@gmail.com', 'the same as on the page of the customer');
    write('UPDATE customer_addresses SET proof_sent_at = ? WHERE candidate_id = ?', iso(-1), ann);
    await page.click(emails + ' .button', 'Send the link again');
    await page.sees(emails + ' [role=status]', 'The link went out again.');
    await page.type(emails + ' [name=personalEmail]', '');
    await page.click(emails + ' button[type=submit]');
    await page.sees(emails + ' [role=status]', 'Saved.');
    await page.gone(emails + ' .d-chip');
    await fits(page, '.cd-ws .cd-fold[open]', phone);
    assert.equal(one('SELECT personal_email AS personal FROM customer_addresses WHERE candidate_id = ?', ann).personal, null);

    // ---------- 3. The team, Account ----------
    const block = '.cd-ws-card:has(h3[tabindex="-1"])', chip = block + ' .d-chip';
    await page.click('.cd-ws-tabs button', 'Account');
    await page.sees(chip, 'Not connected');
    const off = !one("SELECT 1 FROM automation_state WHERE key = 'job-inbox-on'");
    assert.equal(off, size === 'desk', 'the switch is made with the first mail');
    if (off) {
      await page.sees(block, 'Subaddressing');
      await page.click(block + ' .gh-link-button', 'Copy the test address');
      await page.until("window.copied === 'jobs+test@gradharbour.com'", 'the test address');
    }
    await page.click(block + ' .button.primary', 'Connect');
    await page.sees(block + ' .cd-steps', 'Forwarding and POP/IMAP');
    if (off) { await page.sees(chip, 'Not switched on yet'); await picture(page, 'account-off-' + size); }
    const { secret } = await box(ann);
    assert.match(secret, /^jobs\+[a-z0-9]{22}@gradharbour\.com$/);
    await page.click(block + ' .cd-steps .gh-link-button', 'Copy the address');
    await page.until(`window.copied === '${secret}'`, 'the secret address');
    // Google asks, and the code stands in the second step.
    await arrive(secret, '', 'forwarding-noreply@google.com', `(#731905284) Gmail Forwarding Confirmation - Receive Mail from ${ann}.jobs@gmail.com`,
      `${ann}.jobs@gmail.com has requested to automatically forward mail to your email address\r\n${secret}.\r\nConfirmation code: 731905284\r\nTo allow it, click:\r\nhttps://mail-settings.google.com/mail/vf-abc-123\r\n`);
    await page.click(block + ' .cd-steps .button', 'Look again');
    await page.sees(block + ' .cd-steps', '731905284');
    assert.equal(await page.run(`document.querySelector('${block} .cd-steps a').href`), 'https://mail-settings.google.com/mail/vf-abc-123');
    // The helper: its text with the code in it, once.
    await page.click(block + ' .button', 'Make the helper');
    await page.click(block + ' .gh-link-button', 'Copy the helper');
    const helper = await page.until("window.copied?.startsWith('// GradHarbour') && window.copied", 'the helper');
    const code = /^const CODE = '([A-Z2-9-]{14})';$/m.exec(helper)?.[1];
    assert.ok(code, 'the code stands in the text');
    await call('/api/mailbox/hello', { data: { code, address: ann + '.jobs@gmail.com', version: '1' }, headers: {} });
    await picture(page, 'account-steps-' + size);
    await fits(page, block, phone);
    // The first mail.
    await arrive(secret, ann + '.jobs@gmail.com', 'talent@northwind.example', 'Hello', 'A mail.');
    await page.reload();
    await page.sees(chip, 'Connected');
    await page.sees(block + ' .button', 'Take back the key');
    assert.match(await page.text(block + ' .cd-facts'), /Can send Yes/);
    await picture(page, 'account-connected-' + size);
    await page.click(block + ' .button', 'Take back the key');
    await page.gone(block + ' .button', 'Take back the key');
    assert.equal(one('SELECT helper_key_hash AS key FROM job_inboxes WHERE candidate_id = ?', ann).key, null);
    // A new address: the old one is worth nothing any more.
    await page.click(block + ' .button', 'New secret address');
    await page.sees(chip, 'Waiting for the first mail');
    assert.notEqual((await box(ann)).secret, secret);
    assert.ok(page.dialogs.length >= 2, 'both ask first');
    assert.deepEqual(page.problems, []);
    await page.close();

    // ---------- 4. Outlook, and a mail from another mailbox ----------
    await call(`/api/staff/candidates/${ben}/addresses`, { method: 'PUT', data: { jobsEmail: ben + '.jobs@outlook.com' } });
    const bens = (await call(`/api/staff/candidates/${ben}/job-mailbox/address`, { data: { again: false } })).secret;
    await arrive(bens, 'somebody@company.example', 'talent@northwind.example', 'Hello', 'A mail.');
    page = await start('owner', '/staff#customers?customer=' + ben + '&tab=account', shape);
    await page.sees(chip, 'Mail came from another mailbox');
    await page.sees(block, 'somebody@company.example');
    await page.click(block + ' .button', 'Connect');
    await page.sees(block + ' .cd-steps', 'Enable forwarding');
    await page.click(block + ' .cd-seg button', 'Gmail');
    await page.sees(block + ' .cd-steps', 'Forwarding and POP/IMAP');
    await fits(page, block, phone);
    await page.click(block + ' .button', 'No');
    await page.sees(chip, 'Waiting for the first mail');
    assert.deepEqual(page.problems, []);
    await page.close();

    // ---------- 5. The email with the button ----------
    const google = { GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret' };
    Object.assign(env, google);
    await call(`/api/staff/candidates/${dan}/addresses`, { method: 'PUT', data: { jobsEmail: dan + '.jobs@gmail.com' } });
    write("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, '', '{}', ?)", dan, iso(-20));
    page = await start('owner', '/staff#customers?customer=' + dan + '&tab=account', shape);
    await page.sees(block + ' .button.primary', 'Send connect email');
    assert.deepEqual(await page.run(`[...document.querySelectorAll('${block} .cd-ws-actions .button')].map((button) => button.textContent)`), ['Send connect email', 'Use forwarding']);
    await picture(page, 'connect-before-' + size);
    const before = mails.length;
    await page.click(block + ' .button.primary', 'Send connect email');
    await page.sees(chip, 'Connect email sent');
    assert.deepEqual([mails.length - before, mails.at(-1).to, mails.at(-1).subject], [1, dan + '@example.com', 'Connect your job email']);
    await page.sees(block, 'An email went out in the last 10 minutes.');
    // The page behind the button, as the customer sees it: nobody is logged in there. The press leads to Google and nowhere else.
    const guest = await start(ann, /https:\/\/gradharbour\.example(\/connect-email\/\S+)/.exec(mails.at(-1).text)[1], shape);
    await guest.sees('h1', 'Connect your job email');
    await guest.sees('body', dan + '.jobs@gmail.com');
    assert.equal(await guest.run('document.documentElement.scrollWidth <= innerWidth'), true);
    assert.ok(await guest.run("document.querySelector('button').getBoundingClientRect().height >= 36"));
    await picture(guest, 'connect-page-' + size);
    assert.deepEqual(guest.problems, []);
    await guest.close();
    write("UPDATE connect_links SET wrong_at = ?1, asked_at = ?2 WHERE candidate_id = ?3", iso(0), iso(-1), dan);
    await page.reload();
    await page.sees(chip, 'Wrong Gmail chosen');
    await page.sees(block, 'The customer chose another Gmail.');
    await page.sees(block + ' .button.primary', 'Send again');
    await fits(page, block, phone);
    await picture(page, 'connect-wrong-' + size);
    assert.deepEqual(page.problems, []);
    await page.close();
    // Back from Google the customer reads the answer without looking for it: the page moves there once everything above it is drawn.
    const back = await start(dan, '/dashboard?mailbox=wrong#mailbox', shape);
    await back.sees('#mailbox-said', 'This is another Gmail than the one we apply with.');
    await back.until("(() => { const at = document.getElementById('mailbox-said').getBoundingClientRect(); return document.getElementById('details-parts').checkVisibility() && at.height > 0 && at.top >= 0 && at.bottom <= innerHeight; })()", 'the answer of Google on the screen');
    assert.deepEqual(back.problems, []);
    await back.close();
    // The first customer: a Gmail to log in with, no email for applications, and a forwarding address that never heard a mail.
    const mia = 'mia' + size, theirs = mia + '@example.com';
    people[mia] = person(mia);
    await call('/api/account', { method: 'POST', headers: people[mia] });
    write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`, 's-' + mia, mia, iso(-20).slice(0, 10), iso(60).slice(0, 10), iso(-20), iso(-20));
    write("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, '', '{}', ?)", mia, iso(-20));
    await call(`/api/staff/candidates/${mia}/job-mailbox/address`, { data: { again: false } });
    page = await start('owner', '/staff#customers?customer=' + mia + '&tab=account', shape);
    await page.sees(block, 'we only search it for mail about applications');
    assert.equal(await page.run(`document.querySelector('${block}').textContent.includes('Cloudflare')`), false, 'the settings of the forwarding stay with its steps');
    await page.click(block + ' .button.primary', 'Send connect email');
    await page.sees(chip, 'Connect email sent');
    assert.equal(mails.at(-1).to, theirs);
    await page.sees(block, 'An email went out in the last 10 minutes.');
    await page.sees(block, 'we only search it for mail about applications');
    assert.equal(await page.run(`document.querySelector('${block} .button.primary')?.textContent ?? null`), null, 'the next step is the customer\'s, not the forwarding');
    await fits(page, block, phone);
    await picture(page, 'first-' + size);
    assert.deepEqual(page.problems, []);
    await page.close();
    for (const name of Object.keys(google)) delete env[name];
    for (const table of ['service_mail', 'connect_links', 'customer_services']) write('DELETE FROM ' + table + ' WHERE candidate_id = ?', mia); // the counts below are about the others

    // ---------- 6. Control ----------
    write('UPDATE job_inboxes SET heard_at = ? WHERE candidate_id = ?', iso(-3), ben);
    write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, 'Northwind', 'Data Analyst', 'Dublin', 'https://jobs.example/1', '', 'approved', ?, ?)`, 'm-' + ben, ben, iso(-6), iso(-6));
    write("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES (?, ?, 'submitted', '', '', ?, ?, ?)", 'a-' + ben, 'm-' + ben, iso(-5), iso(-5), iso(-5).slice(0, 10));
    page = await start('owner', '/staff#engine', shape);
    const line = (who) => `tr[data-customer="${who}"]`;
    await page.sees(line(ben) + ' .ctl-mail', 'Silent for 3 days');
    await page.sees(line(ann) + ' .ctl-mail', 'Waiting for the first mail');
    await page.sees(line(cleo) + ' .ctl-mail', 'Not connected');
    await fits(page, '.ctl-customers', false);
    if (!phone) assert.equal(await page.run("(() => { const wrap = document.querySelector('.ctl-wrap'); return wrap.scrollWidth <= wrap.clientWidth + 1; })()"), true, 'the table fits');
    await picture(page, 'control-' + size);
    await page.click('.ctl-strip button', 'with a silent mailbox');
    await page.gone(line(cleo));
    if (phone) await page.click('.ctl-customers .crm-filters'); // folded away on a phone
    await page.pick('.ctl-customers .crm-toolbar select', 'mailbox');
    await page.sees(line(cleo));
    await page.gone(line(ben));
    await page.click(line(cleo) + ' .ctl-mail .crm-link');
    await page.sees(chip, 'Not connected');
    await page.until("document.activeElement?.textContent === 'Job mailbox'", 'the keyboard at the block');
    // Nobody connects a private mailbox without knowing it.
    await page.sees(block, 'the address the customer logs in with');
    await picture(page, 'account-none-' + size);
    assert.deepEqual(page.problems, []);
    await page.close();

    // ---------- 7. Connect emails for many ----------
    Object.assign(env, google);
    write("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES ('google-connections', '82', ?)", iso(0));
    page = await start('owner', '/staff#control', shape);
    await page.sees('.ctl-google[data-tone=warn]', '82 of 100 Gmail connections used');
    await fits(page, '.ctl-tool', phone);
    assert.ok(await page.run("document.querySelector('.ctl-tool > p').getBoundingClientRect().width >= 190"), 'the words keep their room beside the buttons');
    await picture(page, 'control-used-' + size);
    await page.click('.ctl-tool .button', 'Send connect emails');
    await page.sees('.ctl-sentence', 'Send it to 1 customer.');
    await page.sees('.ctl-outcome .cd-cv-list', dan + '.jobs@gmail.com');
    await picture(page, 'control-connect-' + size);
    const asked = () => one("SELECT COUNT(*) AS n FROM service_mail WHERE kind = 'connect' AND sent_at IS NULL AND candidate_id = ?", dan).n;
    assert.equal(asked(), 0, 'the list sends nothing');
    await page.click('.ctl-outcome .button.primary', 'Send connect email for 1 customer');
    await page.sees('.ctl-sentence', 'Asked for 1 customer.');
    assert.equal(asked(), 1);
    await page.click('.ctl-outcome .button', 'Close');
    await page.sees(line(dan) + ' .ctl-mail', 'Connect email goes out soon');
    // The chosen ones, with the reason for each who gets none.
    for (const who of [dan, cleo]) await page.click(line(who) + ' input[type=checkbox]');
    await page.click('.ctl-bulk .button', 'Send connect email');
    await page.sees('.ctl-sentence', 'There is nobody to do this for. 2 cannot get one');
    await page.sees('.ctl-outcome', 'An email went out in the last 10 minutes.');
    assert.deepEqual(page.problems, []);
    await page.close();
    write("DELETE FROM automation_state WHERE key = 'google-connections'");
    for (const name of Object.keys(google)) delete env[name];
  }
} finally { await browser.close(); }
console.log('Passed the screens of the two addresses and of the job mailbox: the customer, Details, Account and Control, on a computer and on a phone.');
