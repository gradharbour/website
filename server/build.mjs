import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';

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
const SITE_ORIGIN = (process.env.GRADHARBOUR_SITE_ORIGIN || LEGACY_ORIGIN).replace(/\/+$/, '');
const assets = [];
for (const file of (await readdir(output, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
  const type = mime.get(extname(file.name));
  if (!file.isFile() || !type) continue;
  const bytes = await readFile(new URL(file.name, output));
  const binary = (type.startsWith('image/') && type !== 'image/svg+xml' || type === 'video/mp4') || type === 'application/zip';
  let content = bytes.toString(binary ? 'base64' : 'utf8');
  if (!binary && SITE_ORIGIN !== LEGACY_ORIGIN) content = content.split(LEGACY_ORIGIN).join(SITE_ORIGIN);
  assets.push([`/${file.name}`, { type, content, binary }]);
}
if (!assets.some(([path]) => path === '/index.html')) throw new Error('Missing site homepage');

// Keep the source separated by purpose, with one self-contained deploy entry.
const modules = ['common', 'candidates', 'tracking', 'search-preferences', 'support-history', 'cvs', 'public', 'funnel', 'staff', 'mail', 'application-service', 'application-jobs', 'application-admin', 'job-mailbox', 'job-messages', 'job-updates', 'public-job-sources', 'pilot-operations', 'pilot-availability', 'pilot-identity', 'pilot-controlled', 'pilot-notices', 'account-auth', 'stage-access', 'customer-services', 'funnel-growth', 'agents', 'activity', 'worker'];
const source = await Promise.all(modules.map((name) => readFile(new URL(`./${name}.mjs`, import.meta.url), 'utf8')));
await mkdir(new URL('server/', output), { recursive: true });
await writeFile(new URL('server/index.js', output), [
  ...source,
  `export default createWorker(new Map(${JSON.stringify(assets)}));\n`,
].join('\n'));
