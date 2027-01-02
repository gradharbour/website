// The program for the team's computers (docs/COMPUTERS.md), packed by the build from applyjet/: only files that git knows, so no data of a customer
// that lies in the folder can come with it. The same files give the same zip, whatever computer builds it: line ends, order and times are fixed.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// What a computer needs to work: the tools, our part, the lists and the empty profile. Not the tests, the papers about it, or the agents of the repository.
const PACKED = /^(?:LICENSE|THIRD_PARTY\.md|requirements\.txt|tools\/(?!.*_test\.py)|gradharbour\/(?!upstream\/|join\/)|config\/|db\/(?!README)|data\/(?!confirmations|settings)|profile\.template\/|prompts\/|clients\/README\.md|\.claude\/skills\/)/;
const TEXT = /\.(?:py|pyw|md|txt|json|toml|csv|html|css|js|sh|ps1)$|(?:^|\/)LICENSE$/;

export function zipOf(files) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, bytes] of files) {
    const packed = deflateRawSync(bytes, { level: 9 }), path = Buffer.from(name), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x5c21, 12); // midnight, 1 January 2026
    head.writeUInt32LE(crc32(bytes), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(bytes.length, 22); head.writeUInt16LE(path.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); head.copy(entry, 6, 4, 30); entry.writeUInt32LE(at, 42);
    parts.push(head, path, packed);
    central.push(entry, path);
    at += 30 + path.length + packed.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

// The engine of the ApplyJet window (applyjet/gradharbour/desk.py): the code that fills in a form is the website's own, so both do the same and it is
// tested once. Of the forms only the part that reads and answers them, nothing that asks the database.
const ENGINE = ['job-boards', 'applydesk-browser', 'applydesk-forms', 'applydesk-gate', 'applydesk-pilot'];
const ENGINE_GIVES = ['applydeskBrowserProvider', 'applydeskCloudCheck', 'applydeskFormBank', 'applydeskIsBoard', 'applydeskSubmitConfirmed', 'formForAi', 'formStranger', 'browserCode', 'browserEval', 'browserPage', 'cdpClient', 'BROWSER_AFTER', 'BROWSER_PRINT',
  'gateLink', 'gateLook', 'gateNever', 'gatePress', 'gatePut', 'gateTick', 'pilotEnter', 'pilotFile', 'pilotHelps', 'pilotKnown', 'pilotLeads', 'pilotLook', 'pilotOut', 'pilotPage', 'pilotPress', 'pilotRead', 'pilotRefuses'];
export function formEngine() {
  const countries = readFileSync(join(ROOT, 'dist', 'countries.js'), 'utf8').replaceAll('\r\n', '\n').replace(/^export /gm, '');
  const parts = ENGINE.map((name) => readFileSync(join(ROOT, 'server', name + '.mjs'), 'utf8').replaceAll('\r\n', '\n').split('\n// ---------- Typed answers (audit trail) ----------')[0]);
  return '// Made by server/pack-computers.mjs from server/' + ENGINE.join('.mjs, server/') + '.mjs. Change it there.\n' + countries + parts.join('\n') + '\nexport { ' + ENGINE_GIVES.join(', ') + ' };\n';
}
// The seventeen made-up employers, so that anybody can try the window without a customer and without a real employer.
const PRACTICE = join(ROOT, 'server', 'practice-forms');

// The app itself is the website's (dist/staff-app.js): that file, and everything it names, file by file. What belongs to the website alone (staff-app-web.js) is not among them.
// newer.js says when nobody is in the middle of something: the window of a computer starts again with a new version then (applyjet/gradharbour/window/window.js).
export function appFiles() {
  const found = new Map(), next = ['staff-app.js', 'staff-app.css', 'newer.js', 'staff-live-line.js'];
  for (const name of next) {
    if (found.has(name) || !existsSync(join(ROOT, 'dist', name))) continue;
    const text = readFileSync(join(ROOT, 'dist', name), 'utf8').replaceAll('\r\n', '\n');
    found.set(name, Buffer.from(text));
    if (!/-worker-|-reader-/.test(name)) next.push(...[...text.matchAll(/['"]\/([\w.-]+\.(?:m?js|css))['"]/g)].map(([, one]) => one));
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
}

// { version, sha256, bytes } and the zip. null where git is not there: such a site gives out no program.
export function packComputers() {
  let names;
  try {
    names = execFileSync('git', ['ls-files', '-z', 'applyjet'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0');
  } catch {
    return null;
  }
  names = names.map((name) => name.slice('applyjet/'.length)).filter((name) => PACKED.test(name) && existsSync(join(ROOT, 'applyjet', name))).sort();
  if (!names.includes('gradharbour/pc.py')) return null;
  const files = names.map((name) => {
    const bytes = readFileSync(join(ROOT, 'applyjet', name));
    return [name, TEXT.test(name) ? Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n')) : bytes];
  });
  files.push(...appFiles().map(([name, bytes]) => ['gradharbour/window/' + name, bytes]), ['gradharbour/window/engine.js', Buffer.from(formEngine())], ...[['logo', 192], ['logo-512', 512]].map(([name, size]) => ['gradharbour/window/' + name + '.png', readFileSync(join(ROOT, 'dist', 'favicon-' + size + '.png'))]), ...readdirSync(PRACTICE).filter((name) => /\.(?:html|js|css)$/.test(name)).sort()
    .map((name) => ['gradharbour/window/practice/' + name, Buffer.from(readFileSync(join(PRACTICE, name), 'utf8').replaceAll('\r\n', '\n'))]));
  const hash = createHash('sha256');
  for (const [name, bytes] of files) hash.update(name + '\0' + bytes.length + '\0').update(bytes);
  const version = hash.digest('hex').slice(0, 12), zip = zipOf([...files, ['VERSION', Buffer.from(version + '\n')]]);
  return { zip, about: { path: '/staff-computer.zip', version, sha256: createHash('sha256').update(zip).digest('hex'), bytes: zip.length } };
}

// The two short programs that a line starts: one for Windows, one for Mac and Linux. The server puts the address and the ticket in (computers.mjs).
export const joinScripts = () => Object.fromEntries([['windows', 'windows.ps1', '\r\n'], ['mac', 'mac-linux.sh', '\n'], ['linux', 'mac-linux.sh', '\n']].map(([system, name, end]) => {
  const path = join(ROOT, 'applyjet', 'gradharbour', 'join', name);
  return [system, existsSync(path) ? readFileSync(path, 'utf8').replace(/\r?\n/g, end) : ''];
}));
