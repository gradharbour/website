import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

// Customer and team wording (company audit 16 Dec 2026, items 20, 22-24 and 26-30). Reads the pages, the browser
// scripts and the worker's customer emails as files.
const root = new URL('../', import.meta.url);
// Files may be checked out with CRLF line ends (Windows); the checks read them with LF.
const read = async (path) => (await readFile(new URL(path, root), 'utf8')).replace(/\r\n/g, '\n');
const pages = (await readdir(new URL('dist/', root))).filter((name) => name.endsWith('.html'));
const scripts = (await readdir(new URL('dist/', root))).filter((name) => name.endsWith('.js'));
const html = Object.fromEntries(await Promise.all(pages.map(async (name) => [name, await read('dist/' + name)])));
const js = Object.fromEntries(await Promise.all(scripts.map(async (name) => [name, await read('dist/' + name)])));
// The words a person sees: tags, comments, scripts and attribute values other than labels are left out.
const visible = (text) => text.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ');
// Quoted strings in a browser script that are shown, not code: text:, title, label values and plain sentences. Comments and
// console lines are left out. Activity names ('Signed in', 'Signed out', 'Sign-in paused after wrong passwords') are stored
// log data that the team's timeline matches, so they are left as they are.
const ACTIVITY_NAMES = new Set(['Signed in', 'Signed out', 'Sign-in paused after wrong passwords']);
const shown = (code) => [...code.replace(/^\s*\/\/.*$/gm, '').replace(/console\.\w+\([^\n]*/g, '').matchAll(/'([^'\\\n]*(?:\\.[^'\\\n]*)*)'/g)].map((match) => match[1]).filter((text) => /\s/.test(text) || /^[A-Z]/.test(text));

// 20. The job-account sentence in Terms: the software never logs in to job sites, and a named team member checks and
// approves every application before it is sent (QA round 3, 17 Dec 2026: no "software fills"). The starter library says the same.
const terms = html['terms.html'];
assert.doesNotMatch(terms, /never signs in or applies on job sites/);
const applyWords = 'Our software never signs in to job sites for you. We fill in each application form with your details and CV, and a named team member checks and approves every application before it is sent.';
assert.ok(terms.includes(applyWords), 'terms');
assert.ok((await read('server/knowledge-seed.mjs')).includes(applyWords), 'starter library');

// 22. The Interview Guarantee's own words are only on /terms and /refunds.
for (const [name, text] of Object.entries(html)) {
  if (['terms.html', 'refunds.html'].includes(name)) continue;
  assert.doesNotMatch(text, /We guarantee you'll receive/, name + ' links to the guarantee instead of repeating it');
}

// 23. The fit check reads the end date back without advice.
const fit = js['fit-check.js'];
assert.doesNotMatch(fit, /very tight|workable|Time is on your side|enough time|be selective|starting now makes sense/);
assert.match(fit, /'The end date you gave is ' \+ date \+ ', about ' \+ away \+ ' from today\.'/);
assert.match(html['fit-check.html'], /href="https:\/\/www\.irishimmigration\.ie\/"/);

// 24. "Apply Desk" is the team's name for the work queue: never in a customer page, script or email.
const customerScripts = scripts.filter((name) => !/^(staff|application-operations|dash-|workspace-|compact|server)/.test(name));
for (const name of pages.filter((page) => page !== 'staff.html')) assert.doesNotMatch(visible(html[name]), /Apply Desk/, name);
for (const name of customerScripts) assert.ok(!shown(js[name]).some((text) => /Apply Desk/.test(text)), name);
const emailCode = await Promise.all(['customer-links', 'job-updates', 'service-access', 'customer-setup', 'customer-mail', 'funnel-emails']
  .map(async (name) => [name, await read('server/' + name + '.mjs')]));
const autopilot = await read('server/applydesk-autopilot.mjs');
for (const subject of ['Application Support has started for you', 'Application Support is paused for you', 'Reconnect your job email', 'Your GradHarbour week', 'Log-in code needed for your ']) {
  assert.ok(autopilot.includes(subject), subject);
}
assert.doesNotMatch(autopilot, /'Apply Desk (has started|is paused) for you'|'Your Apply Desk week'|Here is your Apply Desk week|for Apply Desk',/);

// 26. "Log in", never "Sign in", in what customers and the team read. "Sign in with Google" stays Google's own name.
for (const [name, text] of Object.entries(html)) {
  const words = visible(text).replace(/Sign in with Google/g, '');
  assert.doesNotMatch(words, /\bsign(ed)? (in|out)\b|\bsign-in\b/i, name);
}
for (const name of ['portal-shared.js', 'site-v3.js', 'staff-file.js', 'staff-customers.js', 'staff-apply-queue.js', 'portal.js', 'login.js']) {
  // Activity names from the server ('Sign-in paused after wrong passwords') are matched as data, not shown as labels.
  const labels = shown(js[name]).filter((text) => !ACTIVITY_NAMES.has(text));
  assert.ok(!labels.some((text) => /\bsign(ed)? (in|out)\b|\bsign-in\b/i.test(text)), name + ': ' + labels.filter((text) => /\bsign(ed)? (in|out)\b|\bsign-in\b/i.test(text)).join(' | '));
}
for (const [name, code] of [...emailCode, ['account-auth', await read('server/account-auth.mjs')], ['account-email', await read('server/account-email.mjs')]]) {
  const strings = shown(code).filter((text) => !ACTIVITY_NAMES.has(text) && !text.startsWith('/'));
  assert.ok(!strings.some((text) => /\bsign(ed)? (in|out)\b|\bsign-in\b/i.test(text)), name + ': ' + strings.filter((text) => /\bsign(ed)? (in|out)\b|\bsign-in\b/i.test(text)).join(' | '));
}

// 27. Form boxes carry a label only: no example text inside them.
for (const [name, text] of Object.entries(html)) assert.doesNotMatch(text, /placeholder=/, name);
for (const [name, code] of Object.entries(js)) if (name !== 'staff-canvas.js') assert.doesNotMatch(code, /placeholder:|\.placeholder\s*=/, name);

// 28. One name per service, the one in the service list, on the pages and in the forms.
const catalogue = await read('server/service-access.mjs');
assert.match(catalogue, /id: 'application-support', name: 'Application Support'/);
assert.match(catalogue, /id: 'job-search', name: 'Job Search Support'/);
for (const [name, text] of [...Object.entries(html), ...Object.entries(js), ['funnel.mjs', await read('server/funnel.mjs')], ['public.mjs', await read('server/public.mjs')]]) {
  assert.doesNotMatch(text, /Application support|Job search support|>Job search</, name);
}
for (const [name, code] of emailCode) assert.doesNotMatch(code, /GradHarbour application service is (on|paused|off)|the application service for you/, name);

// 29. No "private GradHarbour pilot" in what a person reads when their account cannot get in.
for (const name of ['server/account-auth.mjs', 'server/account-email.mjs']) assert.doesNotMatch(await read(name), /private GradHarbour pilot/, name);

// 30. No notes to the team in page source; one sign-off and reply promise; the weekly summary in Irish dates.
for (const [name, text] of [...Object.entries(html), ...Object.entries(js)]) assert.doesNotMatch(text, /TODO\(Akshay\)/, name);
const links = await read('server/customer-links.mjs');
assert.match(links, /function customerSignOff\(\) \{\n\s+return '\\n\\nIf you have a question, reply to this email\. We reply ' \+ CRM_DEFAULTS\.support\.replyTime \+ '\.\\n\\nThanks,\\nThe GradHarbour team';/);
const services = await read('server/customer-services.mjs');
assert.doesNotMatch(services, /\(UTC\)<\/p>/);
assert.match(services, /accessDayWords\(summary\.weekStart\)/);

console.log('Passed customer wording checks: terms, guarantee links, fit check dates, names, Log in, labels only, sign-off.');
