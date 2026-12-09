import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Options: --site-origin=<https URL> does the same as GRADHARBOUR_SITE_ORIGIN.
// --external-assets=<folder inside dist/server/> makes a split build for a host with its own file store (Cloudflare's
// ASSETS binding, see docs/HOSTING.md): images, video and other files of 100 KB or more go to that folder instead of
// into the worker, which keeps the worker under the Cloudflare Workers Free plan size limit. Pages always stay inside.
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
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
// One place for the public origin used in canonical, OG, sitemap, robots and llms.txt.
// TODO (company): set GRADHARBOUR_SITE_ORIGIN to the purchased GradHarbour domain before launch.
const LEGACY_ORIGIN = 'https://hirebridge-ireland.akshaykumardbs1.chatgpt.site';
const SITE_ORIGIN = (option('site-origin') || process.env.GRADHARBOUR_SITE_ORIGIN || LEGACY_ORIGIN).replace(/\/+$/, '');
const EXTERNAL_MIN_BYTES = 100 * 1024;
const externalFolder = option('external-assets') && resolve(option('external-assets'));
if (externalFolder) {
  // The folder is emptied on every build, so it must sit inside the generated dist/server/ folder.
  if (!externalFolder.startsWith(fileURLToPath(new URL('server/', output)))) throw new Error('--external-assets must name a folder inside dist/server/');
  await rm(externalFolder, { recursive: true, force: true });
  await mkdir(externalFolder, { recursive: true });
}
const assets = [];
for (const file of (await readdir(output, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
  const type = mime.get(extname(file.name));
  if (!file.isFile() || !type) continue;
  const bytes = await readFile(new URL(file.name, output));
  const binary = (type.startsWith('image/') && type !== 'image/svg+xml' || type === 'video/mp4') || type === 'application/zip';
  let content = bytes.toString(binary ? 'base64' : 'utf8');
  if (!binary && SITE_ORIGIN !== LEGACY_ORIGIN) content = content.split(LEGACY_ORIGIN).join(SITE_ORIGIN);
  if (externalFolder && type !== mime.get('.html') && (binary || bytes.length >= EXTERNAL_MIN_BYTES)) {
    await writeFile(join(externalFolder, file.name), binary ? bytes : content);
    assets.push([`/${file.name}`, { type, external: true }]);
    continue;
  }
  assets.push([`/${file.name}`, { type, content, binary }]);
}
if (!assets.some(([path]) => path === '/index.html')) throw new Error('Missing site homepage');

// Keep the source separated by purpose, with one self-contained deploy entry.
const modules = ['common', 'candidates', 'tracking', 'search-preferences', 'support-history', 'cvs', 'public', 'funnel', 'staff', 'mail', 'application-service', 'application-jobs', 'application-admin', 'job-mailbox', 'job-messages', 'job-updates', 'public-job-sources', 'pilot-operations', 'pilot-availability', 'pilot-identity', 'pilot-controlled', 'pilot-notices', 'account-auth', 'account-email', 'stage-access', 'security', 'customer-services', 'customer-links', 'service-access', 'funnel-growth', 'form-details', 'crm', 'crm-booking', 'crm-export', 'crm-tasks', 'agents', 'activity', 'worker'];
const source = await Promise.all(modules.map((name) => readFile(new URL(`./${name}.mjs`, import.meta.url), 'utf8')));
await mkdir(new URL('server/', output), { recursive: true });
await writeFile(new URL('server/index.js', output), [
  ...source,
  `export default createWorker(new Map(${JSON.stringify(assets)}));\n`,
].join('\n'));
