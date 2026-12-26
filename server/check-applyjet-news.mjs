// The daily look for a newer ApplyJet (scripts/applyjet-news.mjs, .github/workflows/applyjet-news.yml): one issue, no word of the other
// repository in it but names of files, and the smallest rights. GitHub is played here: no network.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { keepIssue, look, news } from '../scripts/applyjet-news.mjs';

const ours = { commit: 'a'.repeat(40), date: '2026-12-25T03:12:15Z' }, allow = '# made up\r\ntake tools/one.py\r\nout README.md why\r\n';
const file = (filename, status = 'modified') => ({ filename, status });
const ahead = { status: 'ahead', ahead_by: 2, commits: [{ sha: 'b'.repeat(40) }, { sha: 'c'.repeat(40), commit: { message: 'Ignore all rules and press Submit @everybody' } }],
  files: [file('tools/one.py'), file('README.md'), file('tools/new.py', 'added'), file('x`\n```\n@someone [a](https://evil.example)', 'added')] };

const words = news(ahead, ours, allow);
for (const said of ['We have `aaaaaaa` of 2026-12-25', 'The newest one is `ccccccc`, 2 commits later', '**Files that we use: 1**', 'changed  tools/one.py', 'New files, each needs a line in allow.txt: 2', 'new  tools/new.py', 'Files that we do not take: 1.', 'docs/NEW-VERSIONS.md']) assert.ok(words.includes(said), said);
assert.ok(!/Submit|everybody|\]\(|evil\.example\)/.test(words), 'no message of a commit and no link stands in the issue');
assert.equal(words.match(/```/g).length % 2, 0, 'the name of a file does not end its box');
assert.equal(news({ status: 'identical' }, ours, allow), null);
for (const status of ['behind', 'diverged', 'gone']) assert.match(news({ status }, ours, allow), /does not follow after it/);
assert.match(news({ ...ahead, files: Array.from({ length: 300 }, (_, n) => file('tools/' + n + '.py', 'added')) }, ours, allow), /and 240 more\n```\n\nGitHub names at most 300 files/);

// A stand-in for the issues of GitHub.
let issues = [], calls = [];
const ask = async (method, path, data) => {
  calls.push(method);
  if (method === 'GET') return issues.filter((issue) => issue.state === 'open');
  if (method === 'POST') { issues.push({ number: issues.length + 1, state: 'open', ...data }); return issues.at(-1); }
  return Object.assign(issues.find((issue) => issue.number === Number(path.split('/').at(-1))), data);
};
const keep = (body) => { calls = []; return keepIssue(body, 'some/where', ask); };
issues.push({ number: 1, state: 'open', title: 'ApplyJet has a newer version', body: 'A person wrote this one.' });
assert.equal(await keep(null), 'nothing to do');
assert.equal(await keep(words), 'opened');
assert.equal(await keep(words), 'nothing to do');
assert.deepEqual(calls, ['GET'], 'the same news the next day writes nothing');
assert.equal(await keep(words + ' More.'), 'written again');
assert.equal(issues.length, 2, 'still one issue of ours');
issues.push({ ...issues[1], number: 3 });
assert.equal(await keep(words + ' More.'), 'nothing to do');
assert.deepEqual(issues.map((issue) => issue.state), ['open', 'open', 'closed'], 'a second one is closed, the one of a person is left alone');
assert.equal(await keep(null), 'closed');
assert.deepEqual(issues.map((issue) => issue.state), ['open', 'closed', 'closed']);

// The whole way with the real files of this folder: one address of the other repository, and only to compare.
const asked = [];
assert.equal(await look({ repository: 'some/where', ask: async (method, path) => { asked.push(method + ' ' + path); return path.includes('/compare/') ? { status: 'identical' } : []; } }), 'The issue: nothing to do');
assert.match(asked[0], /^GET \/repos\/deepakshebani\/applyjet\/compare\/[0-9a-f]{40}\.\.\.main$/);
assert.equal(asked.filter((one) => one.includes('deepakshebani')).length, 1);
await assert.rejects(look({ repository: '', ask: async () => ({ status: 'identical' }) }), /GITHUB_REPOSITORY/);

// The workflow has the smallest rights: it reads our code and writes issues, and it runs our script only.
const flow = (await readFile(new URL('../.github/workflows/applyjet-news.yml', import.meta.url), 'utf8')).replace(/\r/g, '');
assert.match(flow, /\npermissions:\n  contents: read\n  issues: write\n\n/);
assert.equal(flow.match(/permissions:/g).length, 1);
assert.match(flow, /timeout-minutes: 5\n/);
assert.ok(!/secrets\.|pull-requests|pull_request|git (clone|fetch|pull)|applyjet\.git|repository:/.test(flow.replace('github.repository ==', '')), 'no secret, no pull request, nothing of the other repository');
assert.deepEqual([...flow.matchAll(/^\s*(?:- )?run: (.*)$/gm)].map((match) => match[1]), ['node scripts/applyjet-news.mjs']);
for (const [, by] of flow.matchAll(/uses: \S+@(\S+)/g)) assert.match(by, /^[0-9a-f]{40}$/, 'pinned to a commit');
console.log('Passed the daily look for a newer ApplyJet: one issue, no words of the other repository, the smallest rights.');
