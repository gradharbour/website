import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// Public legal pages and the facts they share (QA round 3, 17 Dec 2026: G18, G19, G20 and the smaller wording items).
// Reads the pages and scripts as files, with LF line ends (Windows checkouts may have CRLF).
const root = new URL('../', import.meta.url);
const read = async (path) => (await readFile(new URL(path, root), 'utf8')).replace(/\r\n/g, '\n');
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#8209;/g, '-').replace(/\s+/g, ' ');
const legalPages = ['terms.html', 'privacy.html', 'data-privacy.html', 'refunds.html'];
const page = Object.fromEntries(await Promise.all([...legalPages, 'faq.html', 'services.html', 'dashboard-tour.html']
  .map(async (name) => [name, await read('dist/' + name)])));

// G18. Every legal page says when it was last updated, in the same place: a muted line right under the heading.
const updated = { 'refunds.html': ['2026-12-17', '17 December 2026'], 'privacy.html': ['2026-12-30', '30 December 2026'], 'data-privacy.html': ['2026-12-30', '30 December 2026'], 'terms.html': ['2026-12-28', '28 December 2026'] };
for (const name of legalPages) {
  const [day, words] = updated[name] || ['2026-12-23', '23 December 2026'];
  assert.match(page[name], new RegExp('</h1>\\n\\s*<p class="v3-updated">Last updated: <time datetime="' + day + '">' + words + '</time></p>'), name + ' last updated');
}
assert.match(await read('dist/site-v3.css'), /\.v3-updated \{[^}]*color: var\(--muted\)/, 'the date line has its own muted style');

// G20. Who can see a job-site login: the code (vaultReveal in server/applydesk-vault.mjs) lets an owner, an admin or the
// team member holding the customer's work open it, and logs each view. Both privacy pages say exactly that.
const vault = await read('server/applydesk-vault.mjs');
assert.match(vault, /if \(role !== 'owner' && role !== 'admin' && !\(role && await applydeskTaker\(db, user\.email, candidateId\)\)\) fail\(403/, 'the reveal rule this wording describes');
assert.match(vault, /vaultAudit\(db, user, site === 'other' \? 'Portal password viewed'/, 'every view is logged');
const whoSees = 'only the team member working on your application, or a GradHarbour owner or admin, can view it, and every view is logged';
for (const name of ['privacy.html', 'data-privacy.html']) assert.ok(text(page[name]).toLowerCase().includes(whoSees.toLowerCase()), name + ': who sees a job-site login');
assert.doesNotMatch(page['data-privacy.html'], /seen only by the team member using it/);

// Call bookings: publicCleanup (server/public.mjs) deletes a free call booking 12 months after the call, unless its fit
// check was updated in the last 12 months or the person became a customer. Both pages say the same.
const cleanup = await read('server/public.mjs');
assert.match(cleanup, /DELETE FROM intro_calls WHERE starts_at < \? AND candidate_id IS NULL AND NOT EXISTS \(SELECT 1 FROM funnel_leads l\n\s*WHERE l\.id = intro_calls\.lead_id AND \(l\.status = 'converted' OR l\.updated_at >= \?\)\)/);
const calls = 'Call bookings: 12 months after the call, or 12 months after your fit check was last updated if that is later.';
for (const name of ['privacy.html', 'data-privacy.html']) assert.ok(text(page[name]).includes(calls), name + ': call bookings');
assert.ok(text(page['data-privacy.html']).includes('Fit check and emailed CV results: 12 months after the last update.'));
assert.doesNotMatch(page['data-privacy.html'], /Fit check, call bookings and emailed CV results/);

// Terms: the team decides the roles and a named person checks each application before it is sent. No "software fills".
const terms = text(page['terms.html']);
assert.doesNotMatch(terms, /it can fill in your details|software (?:can )?fills?/i);
assert.ok(terms.includes('We fill in each application form with your details and CV, and a named team member checks and approves every application before it is sent.'));
assert.ok(terms.includes('Our team decides which roles to apply for'));

// Cancellation: Refunds already speaks of "the cancellation period" for buying online; it now names it.
const refunds = text(page['refunds.html']);
assert.ok(refunds.includes('If you buy online, consumer law gives you a 14-day cancellation period, starting on the day you agree to the service.'));
assert.ok(refunds.includes('If you ask us to start within the cancellation period and then cancel, you pay only for the work already done.'));

// Dashboard tour: pin 2 sits on "Next for you" (right column), pin 3 on "Sent each day" (the chart in the middle).
const css = await read('dist/site-v3.css');
const pin = (n) => { const m = new RegExp(`\\.v3-pin\\[data-pin="${n}"\\] \\{ left: ([\\d.]+)%; top: ([\\d.]+)%; \\}`).exec(css); assert.ok(m, 'pin ' + n); return { left: +m[1], top: +m[2] }; };
assert.ok(pin(2).left > 65, 'pin 2 is on the next steps card');
assert.ok(pin(3).left > 34 && pin(3).left < 63, 'pin 3 is on the daily chart');
assert.match(page['dashboard-tour.html'], /<span class="v3-num" aria-hidden="true">2<\/span><p>Your next steps[\s\S]*<span class="v3-num" aria-hidden="true">3<\/span><p>Applications sent each day/);

// H17. One rule for every page: a page is either indexed (a canonical link to itself, listed in the sitemap) or noindex
// (no canonical link, not in the sitemap). Terms, Privacy and Refunds are noindex; Data and privacy is indexed.
const sitemap = await read('dist/sitemap.xml');
const listed = new Set([...sitemap.matchAll(/<loc>https:\/\/gradharbour\.com\/([^<]*)<\/loc>/g)].map(([, path]) => (path || 'index') + '.html'));
const htmlPages = (await readdir(new URL('dist/', root))).filter((name) => name.endsWith('.html')).sort();
assert.ok(htmlPages.length > 15, 'every page is checked');
for (const name of htmlPages) {
  const html = await read('dist/' + name);
  const noindex = /<meta name="robots" content="noindex/.test(html);
  const canonical = /<link rel="canonical" href="([^"]+)">/.exec(html)?.[1];
  if (noindex) {
    assert.equal(canonical, undefined, name + ' is noindex but names a canonical address');
    assert.ok(!listed.has(name), name + ' is in the sitemap but marked noindex');
  } else {
    assert.equal(canonical, 'https://gradharbour.com/' + (name === 'index.html' ? '' : name.replace(/\.html$/, '')), name + ' canonical');
    assert.ok(listed.has(name), name + ' may be indexed but is not in the sitemap');
  }
}
for (const name of listed) assert.ok(htmlPages.includes(name), 'the sitemap lists a page that does not exist: ' + name);
for (const name of ['terms', 'privacy', 'refunds']) assert.match(page[name + '.html'], /<meta name="robots" content="noindex">/, name);
assert.ok(listed.has('data-privacy.html'), 'the plain-words privacy page is indexed');

// H3. Every period the privacy notice states is the one in code, and both pages say it. Words for a period: whole years
// as months ("12 months"), the rest in days.
const constant = (source, name) => {
  const m = new RegExp('\\b' + name + '(?: = |: )(\\d+)[,;]').exec(source);
  assert.ok(m, 'constant ' + name);
  return Number(m[1]);
};
const period = (days) => (days % 365 === 0 ? (days / 365) * 12 + ' months' : days + ' days');
const retention = await read('server/retention.mjs');
const days = {
  tips: constant(await read('server/mailings.mjs'), 'MAILING_KEEP_DAYS'),
  messages: constant(await read('server/facts.mjs'), 'RETENTION_DAYS'),
  leads: constant(cleanup, 'KEEP_LEADS_DAYS'),
  logins: constant(vault, 'VAULT_PURGE_DAYS'),
  backups: constant(await read('server/backup.mjs'), 'BACKUP_KEEP_DAYS'),
  ...Object.fromEntries(['whatsappDays', 'activityDays', 'inboundRefusedDays', 'inboundCustomerDays', 'proofDays', 'vaultNoServiceDays', 'hiringContactDays']
    .map((name) => [name, constant(retention, name)])),
};
// The jobs use these constants for these records (so a renamed or unused constant fails here, not silently).
assert.match(cleanup, /DELETE FROM public_enquiries WHERE created_at < \?', before\(RETENTION_DAYS\)/);
assert.match(cleanup, /DELETE FROM inbound_mail WHERE candidate_id IS NULL AND received_at < \?', before\(RETENTION_DAYS\)/);
assert.match(retention, /DELETE FROM wa_messages WHERE created_at < \?', wa\)/);
assert.match(retention, /const wa = before\(RETENTION\.whatsappDays\)/);
assert.match(retention, /DELETE FROM staff_activity WHERE occurred_at < \?', before\(RETENTION\.activityDays\)/);
assert.match(retention, /status IN \('rejected', 'duplicate'\) AND received_at < \?", before\(RETENTION\.inboundRefusedDays\)/);
assert.match(retention, /candidate_id IS NOT NULL AND received_at < \?', before\(RETENTION\.inboundCustomerDays\)/);
assert.match(retention, /before\(RETENTION\.proofDays\), RETENTION_PROOFS_PER_RUN/);
assert.match(retention, /before\(RETENTION\.vaultNoServiceDays\), RETENTION_VAULT_PER_RUN/);
assert.match(retention, /DELETE FROM hiring_contacts WHERE updated_at < \? AND NOT EXISTS \(SELECT 1 FROM hiring_contact_sends s\n\s*WHERE s\.email = hiring_contacts\.email\)`, before\(RETENTION\.hiringContactDays\)/);
assert.match(await read('server/backup.mjs'), /BACKUP_KEEP_DAYS \* 86400000/);
const both = [
  'Website messages: ' + period(days.messages) + '.',
  'WhatsApp messages: ' + period(days.whatsappDays) + '.',
  'Which marketing emails you got: ' + period(days.tips) + '.',
  'Emails to our support address: ' + period(days.messages) + ', or ' + period(days.inboundCustomerDays) + ' if you are a customer.',
  'Fit check and emailed CV results: ' + period(days.leads) + ' after the last update.',
  'Job-site logins: deleted ' + period(days.logins) + ' after your service ends, or ' + period(days.vaultNoServiceDays) + ' after you last saved it if you never had a paid service',
  'Confirmation screenshots: ' + period(days.proofDays),
  'Activity log: ' + period(days.activityDays) + '.',
  'Hiring contacts at employers: ' + period(days.hiringContactDays),
  'Backups: ' + period(days.backups) + '.',
];
const full = text(page['privacy.html']);
const short = text(page['data-privacy.html']);
for (const line of both) {
  assert.ok(short.includes(line), 'data-privacy.html: ' + line);
  assert.ok(full.includes(line.replace('Fit check and emailed', 'Fit-check answers and emailed').replace('Job-site logins: deleted', 'Job-site logins:')), 'privacy.html: ' + line);
}
assert.ok(full.includes('Copies we refuse as spam or duplicates: ' + period(days.inboundRefusedDays) + '.'), 'privacy.html: refused support mail');
assert.ok(full.includes('so deleted data leaves our backups within ' + period(days.backups) + '.'), 'privacy.html: backups hold deleted data');
assert.ok(full.includes('We delete the login ' + period(days.logins) + ' after your service ends (or ' + period(days.vaultNoServiceDays) + ' after you last saved it'));
// An account that never had a service: the days between the email and the deletion, and both buttons of the dashboard (accounts.mjs).
const notice = constant(await read('server/accounts.mjs'), 'ACCOUNT_DAYS') + ' days', dashboard = await read('dist/dashboard.html'), details = await read('dist/customer-details.js');
for (const [name, words] of [['privacy.html', full], ['data-privacy.html', short]]) {
  assert.match(words, new RegExp('if you never had a service with us, we may delete your account[.;] we email you ' + notice + ' before, and logging in keeps it', 'i'), name + ': accounts without a service');
  assert.ok(words.includes('Leave for now') && dashboard.includes('>Leave for now</button>') && words.includes('Delete my account') && details.includes("'Delete my account'"), name + ' names the buttons as the dashboard does');
}
assert.ok(full.includes('your account goes ' + notice + ' later, and until then you can keep it.'), 'privacy.html: Delete my account');
// A period the code no longer uses must not linger on a page: every "N days" or "N months" in a retention list is one above.
const stated = new Set([...Object.values(days).map(period), notice]);
for (const [name, html] of [['privacy.html', /<section id="retention">([\s\S]*?)<\/section>/.exec(page['privacy.html'])[1]],
  ['data-privacy.html', /<h2>How long we keep it<\/h2>([\s\S]*?)<\/section>/.exec(page['data-privacy.html'])[1]]]) {
  for (const [found] of text(html).matchAll(/\b\d+ (?:days|months)\b/g)) assert.ok(stated.has(found), name + ' states ' + found + ', which no retention constant has');
}

// H3. Every outside service the server sends data to is named on both privacy pages. A new address in server code fails
// here until it is named on the pages or listed as carrying no personal data.
const processors = { 'api.anthropic.com': 'Anthropic', 'graph.facebook.com': 'Meta', 'api.resend.com': 'Resend', 'accounts.google.com': 'Google',
  'oauth2.googleapis.com': 'Google', 'www.googleapis.com': 'Google', 'gmail.googleapis.com': 'Google', 'rtc.live.cloudflare.com': 'Cloudflare' };
const noPersonalData = {
  'boards-api.greenhouse.io': 'reads public job listings', 'job-boards.greenhouse.io': 'links to public job listings',
  'job-boards': "an employer's application page (\"the employer's application provider\" on the pages)",
  'cloudflare-dns.com': 'looks up a company domain (Cloudflare, named)', 'wa.me': 'a link the visitor opens', 'mail.google.com': "a link the team opens to a customer's own Gmail: it holds only the address of that Gmail, and Google is named", 'www.linkedin.com': 'a link',
  'www.irishimmigration.ie': 'a link in an email', 'agent.internal': 'an internal address',
  'fake.host': 'an internal address', 'line': 'an internal address (Cloudflare, named): the pictures of a live look pass through it locked and are never kept (check-window-live.mjs)',
  'api.telegram.org': 'alerts for our own team: the employer and, in fixed words, what its form needs, never a customer (check-window-link.mjs)', 't.me': 'a link a teammate opens',
};
const serverFiles = (await readdir(new URL('server/', root))).filter((name) => name.endsWith('.mjs') && !/^(check|eval)-/.test(name));
const hosts = new Set();
for (const name of serverFiles) {
  // Scrape Studio reads employers' public pages: nothing about a customer goes in, so nothing about one goes out (docs/SCRAPE-STUDIO.md, check-scrape-studio.mjs, check-studio-advert.mjs).
  if (/^studio-(?:advert|boards|list|net|people|run|site|words)\.mjs$/.test(name)) continue;
  for (const [, host] of (await read('server/' + name)).matchAll(/['`]https:\/\/([a-z0-9.-]+)/g)) {
    if (!/(^|\.)(example(\.[a-z]+)?|gradharbour\.com)$/.test(host) && !host.endsWith('.example')) hosts.add(host);
  }
}
for (const host of hosts) assert.ok(processors[host] || noPersonalData[host], 'server code calls ' + host + ': name it on the privacy pages, or say why it carries no personal data');
for (const host of Object.keys(processors)) assert.ok(hosts.has(host), host + ' is no longer used: take it out of this list');
for (const name of [...new Set(Object.values(processors)), 'Cloudflare']) {
  assert.ok(full.includes(name), 'privacy.html names ' + name);
  assert.ok(text(page['data-privacy.html']).includes(name), 'data-privacy.html names ' + name);
}
assert.ok(full.includes('These companies may handle data outside the European Economic Area.'));
assert.ok(!/Cloudflare and Google may handle data/.test(full), 'the transfer line covers every service, not two');

// FAQ: "Can I buy just one service?" names every service on /services, on the page and in its search data.
const services = [...page['services.html'].matchAll(/<article class="v3-card v5-service[^"]*" id="[^"]+">\s*<span[^>]*><svg.*?<\/svg><\/span>\s*<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
assert.deepEqual(services, ['Application Support', 'LinkedIn Profile Optimisation', 'LinkedIn Daily Posts', 'HR Email Outreach'], 'the four services on /services');
// Four services since 27 Dec 2026: no public page offers interview help, and a tailored CV is part of Application Support, not a service of its own.
for (const name of ['index', 'services', 'faq', 'contact', 'book', 'about', 'fit-check', 'dashboard-tour']) {
  assert.doesNotMatch(await read('dist/' + name + '.html'), /Interview preparation|Career Launch Package|CV Rewrite|Job Search Support|mock interview|interview (?:help|support)|ready for interviews/i, name + ' offers the four services only');
}
const shown = /<summary>Can I buy just one service\?<\/summary><p>(.*?)<\/p>/.exec(page['faq.html'])?.[1] || '';
const data = JSON.parse(/<script type="application\/ld\+json">([^<]+)<\/script>/.exec(page['faq.html'])[1]).mainEntity
  .find((item) => item.name === 'Can I buy just one service?').acceptedAnswer.text;
for (const name of services) {
  assert.ok(shown.includes(name), 'FAQ page names ' + name);
  assert.ok(data.includes(name), 'FAQ search data names ' + name);
}
const seed = await read('server/knowledge-seed.mjs');
assert.ok(seed.includes("['one-service', 'services', 'Can I buy just one service?', '" + data + "']"), 'the starter library answer matches the FAQ');

// Prices: every page says a price comes in a written quote, after the call (book-call.html: "Any quote comes to you in
// writing afterwards"). The home page no longer says prices are agreed on the call.
assert.doesNotMatch(await read('dist/index.html'), /Prices are agreed on your free intro call/);
assert.match(await read('dist/index.html'), /talk everything through with you first\. Every price comes in a written quote\./);

// G19. Company details: empty, nothing shows on the live site; saved, the footer and "Who we are" show them; on a
// local preview an empty field shows a TODO. The pages keep the empty slots for them.
for (const name of ['terms.html', 'privacy.html']) assert.match(page[name], /<p class="v3-company-line" data-company-line hidden><\/p>/, name);
for (const name of legalPages) assert.match(page[name], /<dl class="v3-foot-company" data-company hidden><\/dl>/, name);
const script = await read('dist/site-v3.js');
const funnelConfig = await read('dist/funnel-config.js');
const element = () => ({ hidden: true, children: [], textContent: '', className: '', classList: { toggle(name, on) { this.on = on; } },
  replaceChildren(...items) { this.children = items; }, setAttribute() {}, addEventListener() {}, append() {}, remove() {} });
async function paint({ host, saved }) {
  const box = element(), line = element();
  const document = { readyState: 'complete', createElement: () => element(), body: element(),
    querySelector: (selector) => (selector === '[data-company]' ? box : null),
    querySelectorAll: (selector) => (selector === '[data-company-line]' ? [line] : []), addEventListener() {} };
  const window = { fetch: null };
  runInNewContext(funnelConfig, { window, document });
  assert.deepEqual({ ...window.GH_FUNNEL.company }, { legalName: '', croNumber: '', registeredAddress: '', location: '' }, 'no company details are made up');
  window.GH_SITE_INFO = Promise.resolve(saved ? { company: saved } : null);
  runInNewContext(script, { window, document, location: { hostname: host, search: '', pathname: '/terms' }, sessionStorage: { getItem: () => null, setItem() {} },
    history: {}, performance: { now: () => 0 }, matchMedia: () => ({ addEventListener() {} }), URLSearchParams, URL, JSON, Promise, Date, Math, Number, Object, setTimeout });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { box, line, rows: box.children.map((child) => child.textContent) };
}
let shownCompany = await paint({ host: 'gradharbour.com', saved: null });
assert.equal(shownCompany.box.hidden, true, 'empty: no footer company block');
assert.equal(shownCompany.line.hidden, true, 'empty: no company line');
shownCompany = await paint({ host: 'gradharbour.com', saved: { legalName: 'Example Careers Ltd', croNumber: '123456', registeredAddress: '1 Example Street, Dublin', location: '' } });
assert.equal(shownCompany.box.hidden, false);
assert.deepEqual(shownCompany.rows, ['Company', 'Example Careers Ltd', 'CRO number', '123456', 'Registered address', '1 Example Street, Dublin']);
assert.equal(shownCompany.line.hidden, false);
assert.equal(shownCompany.line.textContent, 'Company: Example Careers Ltd. CRO number: 123456. Registered address: 1 Example Street, Dublin.');
assert.ok(!shownCompany.rows.some((row) => /TODO/.test(row)), 'no TODO on the live site');
shownCompany = await paint({ host: '127.0.0.1', saved: null });
assert.deepEqual(shownCompany.rows, ['Company details', 'TODO: add in Operations > Settings'], 'local preview: one reminder');

console.log('Public legal pages checks passed: last updated dates, job-site login viewers, call booking retention, terms wording, 14-day cancellation period, tour pins, one index rule for every page, retention periods and services on the privacy pages, FAQ services and company details.');
