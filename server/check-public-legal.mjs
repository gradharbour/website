import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
for (const name of legalPages) {
  assert.match(page[name], /<\/h1>\n\s*<p class="v3-updated">Last updated: <time datetime="2026-12-17">17 December 2026<\/time><\/p>/, name + ' last updated');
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

// Dashboard tour: pin 2 sits on "Next for you" (left column), pin 3 on "Sent each day" (the chart on the right).
const css = await read('dist/site-v3.css');
const pin = (n) => { const m = new RegExp(`\\.v3-pin\\[data-pin="${n}"\\] \\{ left: ([\\d.]+)%; top: ([\\d.]+)%; \\}`).exec(css); assert.ok(m, 'pin ' + n); return { left: +m[1], top: +m[2] }; };
assert.ok(pin(2).left < 40, 'pin 2 is on the next steps card');
assert.ok(pin(3).left > 45, 'pin 3 is on the daily chart');
assert.match(page['dashboard-tour.html'], /<span class="v3-num" aria-hidden="true">2<\/span><p>Your next steps[\s\S]*<span class="v3-num" aria-hidden="true">3<\/span><p>Applications sent each day/);

// Sitemap: only pages that may be indexed. Terms, Privacy and Refunds are noindex, so none of them is listed.
const sitemap = await read('dist/sitemap.xml');
for (const [, path] of sitemap.matchAll(/<loc>https:\/\/gradharbour\.com\/([^<]*)<\/loc>/g)) {
  const html = await read('dist/' + (path || 'index') + '.html');
  assert.doesNotMatch(html, /<meta name="robots" content="noindex/, path + ' is in the sitemap but marked noindex');
}
for (const name of ['terms', 'privacy', 'refunds']) assert.match(page[name + '.html'], /<meta name="robots" content="noindex">/, name);

// FAQ: "Can I buy just one service?" names every service on /services, on the page and in its search data.
const services = [...page['services.html'].matchAll(/<article class="v3-card v5-service[^"]*" id="[^"]+">\s*<span[^>]*><\/span>\s*<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
assert.equal(services.length, 6, 'six services on /services');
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
assert.match(await read('dist/index.html'), /Pick the help you need\. Every price comes in a written quote\./);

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

console.log('Public legal pages checks passed: last updated dates, job-site login viewers, call booking retention, terms wording, 14-day cancellation period, tour pins, sitemap, FAQ services and company details.');
