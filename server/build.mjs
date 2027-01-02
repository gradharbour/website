import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { joinScripts, packComputers } from './pack-computers.mjs';

// Options: --site-origin=<https URL> does the same as GRADHARBOUR_SITE_ORIGIN.
// --external-assets=<folder inside dist/server/> makes a split build for a host with its own file store (Cloudflare's
// ASSETS binding, see docs/HOSTING.md): images, video and other files of 100 KB or more go to that folder instead of
// into the worker, which keeps the worker under the Cloudflare Workers Free plan size limit. Pages always stay inside.
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

// Local checks and the GitHub checks (.github/workflows/checks.yml) run on the Node version in .nvmrc.
const wantedNode = (await readFile(new URL('../.nvmrc', import.meta.url), 'utf8').catch(() => '')).trim();
if (wantedNode && process.versions.node.split('.')[0] !== wantedNode.split('.')[0]) {
  console.warn(`Warning: this is Node ${process.versions.node}, but .nvmrc and the GitHub checks use Node ${wantedNode}.`);
}
const output = new URL('../dist/', import.meta.url);
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.svg', 'image/svg+xml; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.mp4', 'video/mp4'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.zip', 'application/zip'],
]);
// One place for the public origin used in canonical, OG, sitemap, robots and llms.txt. The pages are written with the
// live address; a build for another address (a test copy) swaps it for --site-origin or GRADHARBOUR_SITE_ORIGIN.
const HOME_ORIGIN = 'https://gradharbour.com';
const SITE_ORIGIN = (option('site-origin') || process.env.GRADHARBOUR_SITE_ORIGIN || HOME_ORIGIN).replace(/\/+$/, '');
const EXTERNAL_MIN_BYTES = 100 * 1024;
const externalFolder = option('external-assets') && resolve(option('external-assets'));
if (externalFolder) {
  // The folder is emptied on every build, so it must sit inside the generated dist/server/ folder.
  if (!externalFolder.startsWith(fileURLToPath(new URL('server/', output)))) throw new Error('--external-assets must name a folder inside dist/server/');
  await rm(externalFolder, { recursive: true, force: true });
  await mkdir(externalFolder, { recursive: true });
}
// Caching (audit item 76): every file gets a short content hash. Pages, and pictures named inside stylesheets, name each
// file as /file?v=<hash>; the worker caches such an address for a year (its content never changes) and sends the hash as
// the ETag, so a browser revalidates everything else with a short 304. Pictures first, then stylesheets, then pages.
const hashOf = (data) => createHash('sha256').update(data).digest('hex').slice(0, 12);
const PAGE_ETAG_SALT = 'pages-2\n';
const files = [];
for (const file of (await readdir(output, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
  const type = mime.get(extname(file.name));
  if (!file.isFile() || !type) continue;
  const bytes = await readFile(new URL(file.name, output));
  const binary = (type.startsWith('image/') && type !== 'image/svg+xml' || type === 'video/mp4') || type === 'application/zip';
  let content = binary ? null : bytes.toString('utf8');
  if (!binary && SITE_ORIGIN !== HOME_ORIGIN) content = content.split(HOME_ORIGIN).join(SITE_ORIGIN);
  files.push({ name: file.name, type, bytes, binary, content });
}
const hashes = new Map();
const isScript = (entry) => /\.m?js$/.test(entry.name);
const rank = (entry) => entry.type === mime.get('.html') ? 3 : entry.type === mime.get('.css') ? 2 : isScript(entry) ? 1 : 0;
const versioned = (prefix, name) => (hashes.has(name) ? `${prefix}${name}?v=${hashes.get(name)}` : prefix + name);
// Scripts name the scripts they import with the same ?v=<hash> address the pages use (QA 17 Dec H1): a browser runs a
// module once per address, so a page's /staff.js?v=<hash> and an import of /staff.js ran the script twice. Imported
// scripts are hashed before the scripts that import them; the imports form no loop, and the build stops if one ever does.
// LATER: the screens that Operations reads when somebody opens them, import('/staff-contacts.js') in staff.js. They get their hash too.
const IMPORT = /(\bfrom\s*|\bimport\s*)(['"])\.?\/([A-Za-z0-9._-]+\.m?js)\2/g;
const LATER = /(\bimport\s*\(\s*)(['"])\/([A-Za-z0-9_-]+\.js)\2/g;
const importsOf = (entry, pattern = IMPORT) => [...entry.content.matchAll(pattern)].map((match) => byName.get(match[3])).filter(Boolean);
const byName = new Map(files.map((entry) => [entry.name, entry]));
const scriptOrder = [];
const seen = new Map();
const visit = (entry, path) => {
  if (seen.get(entry.name) === 'done') return;
  if (seen.get(entry.name) === 'open') throw new Error('Scripts import each other in a loop: ' + [...path, entry.name].join(' > '));
  seen.set(entry.name, 'open');
  for (const other of [...importsOf(entry), ...importsOf(entry, LATER)]) visit(other, [...path, entry.name]);
  seen.set(entry.name, 'done');
  scriptOrder.push(entry);
};
for (const entry of files) if (isScript(entry)) visit(entry, []);
// The team's own files: what its two pages (/staff and /staff/app) load and no other page does. They show how we work, so the worker gives them to the team
// alone (worker.mjs, teamFile; check-team-only.mjs). A script or stylesheet named staff-... is one too, also when no page names it.
const namedIn = (entry) => (entry.type === mime.get('.html') ? [/\s(?:href|src|data-src|data-src-phone)="\/?([A-Za-z0-9._-]+)(?:\?[^"]*)?"/g]
  : entry.type === mime.get('.css') ? [/url\("?\/([A-Za-z0-9._-]+)"?\)/g] : isScript(entry) ? [/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]\.?\/([A-Za-z0-9._-]+)['"]/g] : [])
  .flatMap((pattern) => [...entry.content.matchAll(pattern)].map((match) => byName.get(match[1]))).filter((other) => other && other.type !== mime.get('.html'));
const usedBy = (pages) => {
  const used = new Set();
  const add = (entry) => { if (!used.has(entry)) { used.add(entry); namedIn(entry).forEach(add); } };
  pages.forEach(add);
  return used;
};
const isTeamPage = (entry) => ['staff.html', 'staff-app.html'].includes(entry.name);
const openFiles = usedBy(files.filter((entry) => entry.type === mime.get('.html') && !isTeamPage(entry)));
const teamFiles = new Set([...usedBy(files.filter(isTeamPage)), ...files.filter((entry) => /^staff-/.test(entry.name))]
  .filter((entry) => !isTeamPage(entry) && !openFiles.has(entry)).map((entry) => entry.name));
// The two pages behind the log-in start with many scripts that import each other. A browser learns what a script imports only when it has
// read that script, so each step of imports waits for the one before it. These pages name them all at the top: the browser asks for all at once.
// Only what the page starts with: a screen that is read later is not among them.
const PRELOADED = ['dashboard.html', 'staff.html'];
const preloads = (html) => {
  const named = [...html.matchAll(/<script type="module" src="\/?([A-Za-z0-9._-]+)"/g)].map((match) => byName.get(match[1])).filter(Boolean);
  const tree = new Set(named);
  for (const entry of tree) importsOf(entry).forEach((other) => tree.add(other));
  return [...tree].filter((entry) => !named.includes(entry)).map((entry) => `<link rel="modulepreload" href="/${entry.name}">`).join('');
};
for (const name of PRELOADED) {
  const page = byName.get(name);
  page.content = page.content.replace('<script type="module"', () => preloads(page.content) + '\n<script type="module"');
}
const ordered = [...files].sort((a, b) => rank(a) - rank(b));
ordered.splice(ordered.findIndex(isScript), scriptOrder.length, ...scriptOrder);
for (const entry of ordered) {
  if (isScript(entry)) {
    const withHash = (all, before, quote, name) => (byName.has(name) ? before + quote + versioned('/', name) + quote : all);
    entry.content = entry.content.replace(IMPORT, withHash).replace(LATER, withHash);
  } else if (entry.type === mime.get('.css')) {
    entry.content = entry.content.replace(/url\(("?)\/([A-Za-z0-9._-]+)\1\)/g, (all, quote, name) => `url(${quote}${versioned('/', name)}${quote})`);
  } else if (entry.type === mime.get('.html')) {
    entry.content = entry.content
      .replace(/(\s(?:href|src|data-src|data-src-phone)=")(\/?)([A-Za-z0-9._-]+)(")/g, (all, before, slash, name, after) => before + versioned(slash, name) + after)
      .replace(/(\ssrcset=")([^"]+)(")/g, (all, before, list, after) => before + list.split(',').map((item) => item.replace(/^(\s*)(\/?)([A-Za-z0-9._-]+)/, (whole, space, slash, name) => space + versioned(slash, name))).join(',') + after);
  }
  // Pages hash with a salt (PAGE_ETAG_SALT): changing it gives every page a new ETag, so browsers fetch a fresh copy once.
  // Bumped 20 Dec 2026: a 304 had carried a sandbox policy that browsers saved with the page (PR 117).
  const hash = entry.type === mime.get('.html') ? hashOf(PAGE_ETAG_SALT + entry.content) : hashOf(entry.binary ? entry.bytes : entry.content);
  if (entry.type !== mime.get('.html')) hashes.set(entry.name, hash);
  entry.hash = hash;
}
const assets = [];
for (const { name, type, bytes, binary, content, hash } of files) {
  if (externalFolder && type !== mime.get('.html') && (binary || bytes.length >= EXTERNAL_MIN_BYTES)) {
    await writeFile(join(externalFolder, name), binary ? bytes : content);
    assets.push([`/${name}`, { type, external: true, hash, ...(teamFiles.has(name) ? { team: true } : {}) }]);
    continue;
  }
  assets.push([`/${name}`, { type, content: binary ? bytes.toString('base64') : content, binary, hash, ...(teamFiles.has(name) ? { team: true } : {}) }]);
}
// The program that the team's computers load (computers.mjs). It belongs to the team: for a visitor it is not there.
const computerApp = packComputers();
if (computerApp) {
  if (externalFolder) await writeFile(join(externalFolder, computerApp.about.path.slice(1)), computerApp.zip);
  assets.push([computerApp.about.path, { type: mime.get('.zip'), binary: true, hash: computerApp.about.version, team: true, ...(externalFolder ? { external: true } : { content: computerApp.zip.toString('base64') }) }]);
}
if (!assets.some(([path]) => path === '/index.html')) throw new Error('Missing site homepage');

// Keep the source separated by purpose, with one self-contained deploy entry.
const modules = ['common', 'services', 'facts', 'fact-jobs', 'copy-rules', 'candidates', 'tracking', 'search-preferences', 'support-history', 'cvs', 'file-traces', 'public', 'funnel', 'staff', 'mail', 'application-service', 'application-jobs', 'application-admin', 'forget', 'job-mailbox', 'job-inbox', 'connect-link', 'connect-self', 'mailbox-helper', 'job-messages', 'job-updates', 'public-job-sources', 'mail-words', 'mail-rules', 'mail-text', 'pilot-operations', 'pilot-availability', 'pilot-identity', 'pilot-controlled', 'pilot-notices', 'account-auth', 'account-email', 'stage-access', 'security', 'customer-services', 'customer-reports', 'customer-links', 'interviews', 'service-access', 'customer-setup', 'funnel-emails', 'customer-mail', 'support-drafts', 'applydesk-autopilot', 'job-boards', 'applydesk-vault', 'applydesk-connections', 'applydesk-browser', 'applydesk-forms', 'form-questions', 'window-link', 'live-line', 'window-login', 'app-person', 'push', 'telegram', 'form-ai', 'applydesk-cloud', 'applydesk-contacts', 'job-places', 'scrape-studio', 'engine-settings', 'engine-link', 'writer-rules', 'cv-templates', 'live', 'cv-panel', 'cv-papers', 'cv-files', 'cv-layout', 'cv-formats', 'job-fits', 'team-work', 'team-email', 'engine-papers', 'interview-pages', 'employer-mail', 'apply-level', 'notices', 'outreach-texts', 'outreach-people', 'outreach', 'outreach-read', 'outreach-keep', 'linkedin', 'engine-staff', 'customer-board', 'role-lists', 'details-checklist', 'customer-dashboard', 'support-inbox', 'whatsapp', 'funnel-growth', 'form-details', 'crm', 'crm-booking', 'crm-export', 'crm-tasks', 'crm-records', 'operations-views', 'launch', 'agents', 'computers', 'activity', 'customer-file', 'role-timeline', 'customer-view', 'knowledge-seed', 'knowledge', 'automations', 'workflow', 'retention', 'backup', 'ops-alerts', 'founder-ops', 'studio-words', 'studio-languages', 'studio-keep', 'studio-boards', 'studio-net', 'studio-people', 'studio-site', 'studio-list', 'studio-set', 'studio-run', 'studio-advert', 'job-list', 'accounts', 'mailings', 'data-kinds', 'data-page', 'app-board', 'app-rooms', 'app-wishes', 'app-auto', 'worker'];
const source = await Promise.all(modules.map((name) => readFile(new URL(`./${name}.mjs`, import.meta.url), 'utf8')));
// funnel-emails.mjs is also imported by its own check, so it keeps its exports; here it gets its own scope (its helper
// names stay private) and gives the worker FUNNEL_EMAILS and renderFunnelEmail.
const funnelIndex = modules.indexOf('funnel-emails');
source[funnelIndex] = 'const { FUNNEL_EMAILS, renderFunnelEmail } = (() => {\n' + source[funnelIndex].replace(/^export /gm, '')
  + '\nreturn { FUNNEL_EMAILS, renderFunnelEmail };\n})();\n';
// Two files work in the browser and here, each in its own scope: how the page of a CV is drawn (dist/staff-cv-draw.js), in front of cv-files.mjs, and every country with the
// code of its phones and its money (dist/countries.js), in front of everything.
for (const [file, module] of [['staff-cv-draw', 'cv-files'], ['countries', 'common']]) {
  const text = (await readFile(new URL(`../dist/${file}.js`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'), names = [...text.matchAll(/^export (?:const|function) (\w+)/gm)].map(([, name]) => name).join(', '), index = modules.indexOf(module);
  source[index] = `// oxlint-disable-next-line no-unused-vars -- the page uses the others\nconst { ${names} } = (() => {\n${text.replace(/^export /gm, '')}\nreturn { ${names} };\n})();\n` + source[index];
}
// The commit this build comes from, served at /api/version (docs/RELEASE.md). dirty: tracked files had changes that were
// not committed, so the site would not match any commit. Both are null where git is not available.
const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
const commit = git('rev-parse', 'HEAD');
const build = /^[0-9a-f]{40}$/.test(commit) ? { commit, dirty: git('status', '--porcelain', '--untracked-files=no') !== '' } : { commit: null, dirty: null };
await mkdir(new URL('server/', output), { recursive: true });
await writeFile(new URL('server/index.js', output), [
  `const SITE_BUILD = Object.freeze(${JSON.stringify(build)});\n`,
  // The helper a teammate copies into a job mailbox (job-inbox.mjs).
  `const MAILBOX_SCRIPT = ${JSON.stringify((await readFile(new URL('../scripts/job-mailbox.gs.txt', import.meta.url), 'utf8')).replaceAll('\r\n', '\n').split(HOME_ORIGIN).join(SITE_ORIGIN))};\n`,
  `const AGENT_APP = ${JSON.stringify(computerApp?.about || null)}, COMPUTER_SCRIPTS = ${JSON.stringify(joinScripts())};\n`,
  // The standard of the writer's rules has one source: the files of the tool (writer-rules.mjs).
  `const WRITER_STANDARD = Object.freeze(${JSON.stringify(Object.fromEntries(await Promise.all(['advert', 'cv', 'letter', 'words', 'form', 'locked', 'locked-form'].map(async (name) =>
    [name, (await readFile(new URL(`../applyjet/gradharbour/rules/writer/${name}.md`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n').trim()]))))});\n`,
  ...source,
  // Cloudflare looks for the class of a Durable Object among the exports of the worker (studio-run.mjs, live-line.mjs, wrangler.jsonc).
  'export { LiveLine, ScrapeStudio };\n',
  `export default createWorker(new Map(${JSON.stringify(assets)}));\n`,
].join('\n'));
