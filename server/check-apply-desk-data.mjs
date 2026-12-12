// Guard: customer files, agent keys and env files never go in git (docs/DATA-STORAGE.md).
// Reads every file git tracks or has staged, so it works the same on a laptop that runs Apply Desk
// (its real client folders sit in apply-desk/clients/ but are ignored) and in CI.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const AGENT_KEY = /gha_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/;
const ENV_FILE = /(^|\/)(\.env(\..*)?|[^/]*\.env|\.dev\.vars(\..*)?)$/;
const CLIENT = /^apply-desk\/clients\/([^/]+)\/(.*)$/;
const DEMO_ONLY_OUTPUT = /(^|\/)(sync\/|sync\.lock$|approvals\.json$|weekly\/)|\.(docx|pdf)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const TEST_DOMAIN = /(^|\.)(example\.(com|org|net|test)|example|test|invalid)$/i;

// Returns one line per problem. `read(path)` gives the file's text, or null for a binary file.
export function problems(files, read) {
  const found = [];
  for (const path of files) {
    const client = CLIENT.exec(path);
    if (client && !client[1].startsWith('demo-')) found.push(`${path}: a real client folder (only clients/demo-* may be committed)`);
    else if (client && DEMO_ONLY_OUTPUT.test(client[2])) found.push(`${path}: sync output, approvals or CV files stay on the agent computer`);
    if (ENV_FILE.test(path)) found.push(`${path}: env files and agent key files stay outside git`);
    const text = read(path);
    if (text == null) continue;
    if (AGENT_KEY.test(text)) found.push(`${path}: contains an Apply Desk agent key (gha_...)`);
    if (client && client[1].startsWith('demo-')) {
      for (const [, domain] of text.matchAll(EMAIL)) {
        if (!TEST_DOMAIN.test(domain)) found.push(`${path}: demo client uses a real email domain (${domain})`);
      }
    }
  }
  return found;
}

// The rules catch what they should, and only that.
const sample = {
  'apply-desk/clients/demo-nora/profile.md': 'email: nora.example@example.test',
  'apply-desk/clients/demo-nora/status.csv': 'job_id,state',
  'apply-desk/applydesk/link.py': 'KEY = re.compile(r"gha_[A-Za-z0-9_-]{43}")',
  'server/check-agent-link.mjs': "key: 'gha_' + 'x'.repeat(43)",
  'apply-desk/clients/aoife-k/base_resume.md': 'Aoife',
  'apply-desk/clients/demo-nora/approvals.json': '{}',
  'apply-desk/clients/demo-nora/jobs/1/resume.pdf': null,
  'apply-desk/clients/demo-nora/sync/run.log': '',
  'apply-desk/clients/demo-x/profile.md': 'email: someone@gmail.com',
  'apply-desk/agent.env': '',
  '.env.production': '',
  'notes/key.txt': 'GRADHARBOUR_AGENT_KEY=gha_' + 'A'.repeat(43),
};
const sampleProblems = problems(Object.keys(sample), (path) => sample[path]);
assert.deepEqual(sampleProblems.map((line) => line.split(':')[0]), [
  'apply-desk/clients/aoife-k/base_resume.md',
  'apply-desk/clients/demo-nora/approvals.json',
  'apply-desk/clients/demo-nora/jobs/1/resume.pdf',
  'apply-desk/clients/demo-nora/sync/run.log',
  'apply-desk/clients/demo-x/profile.md',
  'apply-desk/agent.env',
  '.env.production',
  'notes/key.txt',
]);

const files = execFileSync('git', ['ls-files', '-z', '--cached'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const readText = (path) => {
  let buffer;
  try { buffer = readFileSync(path); } catch { return null; } // staged for deletion
  return buffer.includes(0) ? null : buffer.toString('utf8');
};
const repoProblems = problems(files, readText);
assert.deepEqual(repoProblems, [], `Files that must not be in git:\n${repoProblems.join('\n')}`);
assert(files.some((path) => path.startsWith('apply-desk/clients/demo-')), 'the demo client should be in the repo');
console.log(`Apply Desk data guard: ${files.length} tracked files checked, no customer files, keys or env files.`);
