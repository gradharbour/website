// ApplyJet took the place of the older toolkit (25 December 2026). No readable text of the pages, the server or the documents
// calls the tool "Apply Desk" any more, the folder apply-desk/ is gone and no job of GitHub has its name.
// Not looked at: docs/superpowers (history), the checks (they hold lines stored under the old name), and names of files, tables, API
// paths and codes, where "applydesk" means the queue of applications and stays. A line that says both names handles the rename.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tracked = (...paths) => execFileSync('git', ['ls-files', '-z', '--cached', '--', ...paths], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
const read = (path) => { try { return readFileSync(root + path, 'utf8'); } catch { return ''; } }; // staged for deletion

const files = tracked('dist', 'server', 'docs', '*.md', 'wrangler.jsonc', ':!docs/superpowers', ':!server/check-*', ':!applyjet', ':!PROGRESS.md');
assert(files.length > 100, 'the files were listed: ' + files.length);
const found = [];
for (const path of files) {
  read(path).split('\n').forEach((line, index) => {
    if (/apply[ \u00a0]desk/i.test(line) && !line.includes('ApplyJet')) found.push(path + ':' + (index + 1) + ' ' + line.trim().slice(0, 120));
  });
}
assert.deepEqual(found, [], 'the old name of the tool:\n' + found.join('\n'));
assert.deepEqual(tracked('apply-desk'), [], 'the folder apply-desk/ is gone');
for (const name of tracked('.github/workflows')) {
  if (existsSync(root + name)) assert.doesNotMatch(read(name), /^ {2}apply-desk:|apply-desk|Apply Desk/m, name + ' has no job for the old folder');
}
console.log('The old name is gone: ' + files.length + ' files say ApplyJet, the folder and its job are gone.');
