import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// A customer fact has one home (docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md, 5.2.8 and 5.2.10). This check
// looks for facts typed into pages and code, and fails on each one that server/knowledge-drift-allow.json does not explain.
// Run it with --list to print every place it finds, allowed or not.
//
// An allowlist entry: { "file": "dist/faq.html" or a list of files, "pattern": the fact's name, "key": a piece of the
// line, "reason": why it may stay }. "1b" as the reason: stage 1b renders that place from the library. Entries that match
// nothing fail too, so the list stays true. { "file", "service", "reason" } allows a key in a service list.
const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const listing = process.argv.includes('--list');
const problems = [];

// 1. What to look for, built from the live defaults.
const load = async (names, out) => runInNewContext((await Promise.all(names.map((name) => read('server/' + name + '.mjs')))).join('\n') + '\n;(' + out + ');',
  { crypto, TextEncoder, URL });
const code = await load(['facts', 'services', 'copy-rules', 'service-access', 'funnel', 'public', 'agents', 'knowledge-seed', 'knowledge'],
  '{ COMPANY_EMAIL_DEFAULT, RETENTION_DAYS, INTRO_CALL_DEFAULTS, copyOwned, copyOwnedFound, serviceIdFor, CONTACT_SERVICES, FUNNEL_SERVICES, '
  + 'AGENT_KIND_SERVICES, AGENT_DELIVERABLE_SERVICES, KB_SEED_FAQ, KB_SEED_POLICIES }');
const number = /"GRADHARBOUR_WHATSAPP_NUMBER": "([^"]*)"/.exec(await read('wrangler.jsonc'))?.[1];
const support = JSON.parse(JSON.stringify(runInNewContext('(' + /\n {2}support: (\{.+\}),\n/.exec((await read('server/crm.mjs')).replace(/\r\n/g, '\n'))[1] + ')')));
assert.equal(support.hours.length, 5);
const booking = code.INTRO_CALL_DEFAULTS;
const owned = code.copyOwned({ callMinutes: booking.minutes, booking: [booking], whatsapp: number, email: code.COMPANY_EMAIL_DEFAULT,
  retentionDays: code.RETENTION_DAYS, replyTime: support.replyTime,
  support: support.hours.map(({ day, start, end }) => ({ days: [day], start, end })) });
owned.push({ names: ['apply_stance'], pattern: /\bappl(?:y|ies) (?:to jobs )?for you\b|\bapplies to jobs\b/gi });
// The first name stands for the fact: booking and support hours share their defaults.
const factsIn = (text) => code.copyOwnedFound(text, owned).map((hit) => ({ ...hit, fact: hit.names[0] }));

// 2. Where to look: pages, browser code and llms.txt; Apps Script files; server modules, comments included.
const names = async (folder, keep) => (await readdir(new URL(folder, root), { recursive: true })).map((name) => name.replaceAll('\\', '/')).filter(keep).map((name) => folder + name);
// dist/server/ is the build, which holds every page a second time. The fonts of a CV (staff-cv-font-*.txt) are letters as base64, not text.
const files = [...await names('dist/', (name) => /\.(html|js|txt)$/.test(name) && !name.startsWith('server/') && !name.startsWith('staff-cv-font-')), ...await names('docs/', (name) => name.endsWith('.gs')),
  ...await names('operations/', (name) => name.endsWith('.gs')), ...await names('server/', (name) => name.endsWith('.mjs') && !/^(check|eval)-/.test(name))].sort();
assert(files.length > 100, 'the scan covers the site');
const { allow } = JSON.parse(await read('server/knowledge-drift-allow.json'));
const allowed = allow.map((entry) => ({ ...entry, files: [entry.file].flat(), used: new Set() }));
for (const entry of allowed) assert(entry.reason && (entry.service || (entry.pattern && entry.key)), 'allowlist entry needs a reason, and a pattern with a key, or a service: ' + JSON.stringify(entry));

const questions = [...code.KB_SEED_FAQ.map((row) => row[2]), ...code.KB_SEED_POLICIES.map((row) => row[3])];
const counts = {};
for (const file of files) {
  const text = (await read(file)).replace(/\r\n/g, '\n');
  const report = (fact, index, found) => {
    const start = text.lastIndexOf('\n', index) + 1;
    const stop = text.indexOf('\n', index);
    const line = text.slice(start, stop < 0 ? undefined : stop);
    const place = file + ':' + (text.slice(0, start).split('\n').length);
    const entry = allowed.find((item) => item.pattern === fact && item.files.includes(file) && line.includes(item.key));
    if (entry) entry.used.add(file);
    else problems.push(`${place}: "${found.replace(/\s+/g, ' ')}" (${fact}) is typed here. Read it from its home, or explain it in server/knowledge-drift-allow.json.`);
    counts[fact] = (counts[fact] || 0) + 1;
    if (listing) console.log([place, fact, JSON.stringify(found), entry ? entry.reason : 'NOT ALLOWED', line.trim().slice(0, 110)].join(' | '));
  };
  for (const hit of factsIn(text)) report(hit.fact, hit.index, hit.text);
  if (file.endsWith('.html')) {
    for (const question of questions) {
      for (let index = text.indexOf(question); index >= 0; index = text.indexOf(question, index + 1)) report('faq', index, question);
    }
  }
  // No page is rendered from the library before stage 1b, so a token would reach visitors as it is written.
  if (file.startsWith('dist/')) for (const token of text.matchAll(/\{\{kb:[^}]*\}\}|<!--\/?kb:[^>]*-->/g)) problems.push(`${file}: ${token[0]}: nothing fills library tokens yet (stage 1b).`);
}

// 3. Every service list uses keys of the one catalogue. In the agent maps the services are the values.
const { services } = runInNewContext(await read('dist/funnel-config.js') + ';window.GH_FUNNEL', { window: {} });
for (const [file, keys] of [['server/public.mjs', [...code.CONTACT_SERVICES.keys()]], ['server/funnel.mjs', [...code.FUNNEL_SERVICES.keys()]],
  ['dist/funnel-config.js', services.map((service) => service.key)],
  ['server/agents.mjs', [...Object.values(code.AGENT_KIND_SERVICES), ...Object.values(code.AGENT_DELIVERABLE_SERVICES)].flat()]]) {
  assert(keys.length > 0, file);
  for (const key of new Set(keys)) {
    if (code.serviceIdFor(key)) continue;
    const entry = allowed.find((item) => item.service === key && item.files.includes(file));
    if (entry) entry.used.add(file);
    else problems.push(`${file}: "${key}" is not in SERVICE_CATALOGUE (server/services.mjs), as an id or an alias.`);
  }
}
for (const entry of allowed) {
  for (const file of entry.files.filter((name) => !entry.used.has(name))) problems.push(`knowledge-drift-allow.json: ${file}, ${entry.pattern || entry.service}, "${entry.key || ''}" matches nothing. Take it out.`);
}

// 4. The facts of this build have a line in the log, with the library entries to review.
const { facts } = await (await worker.fetch(new Request('https://gradharbour.example/api/version'), { GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' })).json();
const log = [...(await read('docs/KNOWLEDGE-CHANGES.md')).matchAll(/^\| `([0-9a-f]{16})` \| (\d{4}-\d{2}-\d{2}) \| ([^|]+) \| ([^|]+) \|/gm)].map((row) => row[1]);
if (log.at(-1) !== facts) problems.push(`docs/KNOWLEDGE-CHANGES.md: the code facts changed (${facts}). Add a last line with this hash, the date, the pull request and the library entries to review.`);

if (listing) console.log(counts);
assert.deepEqual(problems, [], problems.length + ' customer facts outside their home:\n' + problems.join('\n'));
console.log(`Passed: no unexplained customer facts in ${files.length} files, one service catalogue, and the code facts are in the log.`);
