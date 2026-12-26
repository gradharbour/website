// Is there a newer ApplyJet? Runs once a day in GitHub (.github/workflows/applyjet-news.yml) and keeps ONE issue about it.
//   node scripts/applyjet-news.mjs          needs GITHUB_TOKEN and GITHUB_REPOSITORY, both are there in a workflow
//   node scripts/applyjet-news.mjs --print  writes no issue, prints what it would say (a token is not needed)
// It asks GitHub to compare two commits of the public repository and names the files that changed. It fetches no file of that repository, runs
// nothing of it, and repeats none of its words: a commit message could hold an order for whoever reads the issue. It opens no pull request,
// merges nothing and deploys nothing. What a person does then: docs/NEW-VERSIONS.md.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const THEIRS = 'deepakshebani/applyjet';
const TITLE = 'ApplyJet has a newer version';
const MARK = '<!-- applyjet-news -->'; // our own issue is known by its title, this mark and its writer
const SHOWN = 60;
const plain = (name) => String(name).replace(/[^\w./ @+-]/g, '?').slice(0, 160);

// What GitHub says about the two commits, as the words of the issue. null: we have the newest one.
export function news(found, ours, allow) {
  const have = `We have \`${ours.commit.slice(0, 7)}\` of ${ours.date.slice(0, 10)}.`;
  const next = 'What to do, in five steps: `docs/NEW-VERSIONS.md`. This issue is written again when something newer comes, and closes by itself when that version is in.';
  if (found?.status === 'identical') return null;
  if (found?.status !== 'ahead') return [MARK, have, 'The newest version does not follow after it: its history was written again, or our version is not in it any more. Look at it before anything comes in.', next].join('\n\n');
  const take = new Set(allow.split(/\r?\n/).filter((line) => line.startsWith('take ')).map((line) => line.slice(5).trim().split(' ')[0]));
  const newest = String(found.commits?.at(-1)?.sha || '').replace(/[^0-9a-f]/g, '').slice(0, 7);
  const files = (found.files || []).map((file) => ({ name: plain(file.filename), how: { added: 'new', removed: 'gone', renamed: 'renamed' }[file.status] || 'changed', ours: take.has(file.filename) || take.has(file.previous_filename) }));
  const list = (some) => ['```text', ...some.slice(0, SHOWN).map((file) => file.how + '  ' + file.name), ...(some.length > SHOWN ? [`and ${some.length - SHOWN} more`] : []), '```'].join('\n');
  const [here, new_, other] = [files.filter((file) => file.ours), files.filter((file) => !file.ours && file.how === 'new'), files.filter((file) => !file.ours && file.how !== 'new')];
  return [MARK, `${have} The newest one is \`${newest || 'not known'}\`, ${Number(found.ahead_by) || 0} commit${found.ahead_by === 1 ? '' : 's'} later.`,
    here.length ? `**Files that we use: ${here.length}**\n\n${list(here)}` : 'No file that we use changed.',
    ...(new_.length ? [`**New files, each needs a line in allow.txt: ${new_.length}**\n\n${list(new_)}`] : []),
    ...(other.length ? [`Files that we do not take: ${other.length}.`] : []),
    ...(files.length >= 300 ? ['GitHub names at most 300 files, so there may be more.'] : []), next].join('\n\n');
}

// Opens the issue, writes it again, closes it, or leaves it: what was done, in a word.
export async function keepIssue(body, repository, ask) {
  const open = await ask('GET', `/repos/${repository}/issues?state=open&creator=${encodeURIComponent('github-actions[bot]')}&per_page=100`);
  const mine = open.filter((issue) => !issue.pull_request && issue.title === TITLE && String(issue.body || '').startsWith(MARK)).sort((a, b) => a.number - b.number);
  for (const twice of mine.slice(1)) await ask('PATCH', `/repos/${repository}/issues/${twice.number}`, { state: 'closed', state_reason: 'not_planned' });
  if (!body) {
    if (!mine.length) return 'nothing to do';
    await ask('PATCH', `/repos/${repository}/issues/${mine[0].number}`, { state: 'closed', state_reason: 'completed' });
    return 'closed';
  }
  if (!mine.length) { await ask('POST', `/repos/${repository}/issues`, { title: TITLE, body }); return 'opened'; }
  if (String(mine[0].body).replace(/\r/g, '').trim() === body.trim()) return 'nothing to do';
  await ask('PATCH', `/repos/${repository}/issues/${mine[0].number}`, { body });
  return 'written again';
}

const caller = (token) => async (method, path, data) => {
  const response = await fetch('https://api.github.com' + path, { method, signal: AbortSignal.timeout(30000), headers: { accept: 'application/vnd.github+json', 'user-agent': 'applyjet-news', 'x-github-api-version': '2022-11-28',
    ...(token ? { authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
  if (response.status === 404 && method === 'GET' && path.includes('/compare/')) return { status: 'gone' }; // our commit is not there any more
  if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path.split('?')[0]}`);
  return response.json();
};

export async function look({ repository, print = false, ask }) {
  const folder = new URL('../applyjet/gradharbour/upstream/', import.meta.url);
  const [ours, allow] = [JSON.parse(await readFile(new URL('UPSTREAM.json', folder), 'utf8')), await readFile(new URL('allow.txt', folder), 'utf8')];
  if (!/^[0-9a-f]{40}$/.test(ours.commit)) throw new Error('UPSTREAM.json names no commit');
  const body = news(await ask('GET', `/repos/${THEIRS}/compare/${ours.commit}...main`), ours, allow);
  if (print) return body || 'We have the newest version.';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw new Error('GITHUB_REPOSITORY is missing');
  return 'The issue: ' + await keepIssue(body, repository, ask);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  console.log(await look({ repository: process.env.GITHUB_REPOSITORY, print: process.argv.includes('--print'), ask: caller(process.env.GITHUB_TOKEN) }));
}
