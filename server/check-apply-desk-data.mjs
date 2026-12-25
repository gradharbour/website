// Guard: customer files, agent keys and env files never go in git (docs/DATA-STORAGE.md).
// Reads every file git tracks or has staged, so it works the same on a laptop that runs ApplyJet (its real client folders may sit in
// applyjet/clients/ but are ignored) and in CI. The rules for apply-desk/ stay: that folder is gone, but a team computer may still hold its
// real client folders, and none of them may come back.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const AGENT_KEY = /gha_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/;
const ENV_FILE = /(^|\/)(\.env(\..*)?|[^/]*\.env|\.dev\.vars(\..*)?)$/;
const CLIENT = /^(?:apply-desk|applyjet)\/clients\/([^/]+)\/(.*)$/;
// The work of whoever uses applyjet/ without a client, and the files in the same places that are the tool's own.
const OWN_WORK = /^applyjet\/(?:(?:profile(?:_[^/]*)?|data|resumes|resumes_md|jobs|exports|reports)\/|[^/]*\.(?:db|sqlite)[^/]*$|(?!clients\/).*\.(?:docx?|pdf|odt|rtf|xlsx?|zip|eml|msg)$)/i;
const TOOL_FILE = /^applyjet\/(?:data\/(?:ats_hound_dict\.json|schema\/[^/]+\.schema\.json|settings\/schedule\.example\.json|confirmations\/\.keep)|reports\/\.keep)$/;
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
    if (OWN_WORK.test(path) && !TOOL_FILE.test(path)) found.push(`${path}: a person's profile, data, papers or database stay on the agent computer`);
    if (ENV_FILE.test(path)) found.push(`${path}: env files and agent key files stay outside git`);
    const text = read(path);
    if (text == null) continue;
    if (AGENT_KEY.test(text)) found.push(`${path}: contains an agent key (gha_...)`);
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
  // The same in applyjet/ (docs/APPLYJET.md), where one person's own work also has a place outside clients/.
  'applyjet/clients/README.md': 'Client folders',
  'applyjet/clients/demo-nora/profile/facts.md': 'nora.byrne@example.com',
  'applyjet/profile.example/facts.md': 'nora.byrne@example.com',
  'applyjet/data/schema/applications.schema.json': '{}',
  'applyjet/clients/aoife-k/data/applications.json': '{}',
  'applyjet/clients/demo-nora/resumes/CV.docx': null,
  'applyjet/clients/demo-x/profile/facts.md': 'someone@gmail.com',
  'applyjet/profile/facts.md': 'Aoife',
  'applyjet/data/applications.json': '{}',
  'applyjet/resumes/Aoife-CV.docx': null,
  'applyjet/jobs/jd_acme.txt': 'We look for',
  'applyjet/applyjet.db': null,
  'applyjet/docs/Aoife-CV.docx': null,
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
  'applyjet/clients/aoife-k/data/applications.json',
  'applyjet/clients/demo-nora/resumes/CV.docx',
  'applyjet/clients/demo-x/profile/facts.md',
  'applyjet/profile/facts.md',
  'applyjet/data/applications.json',
  'applyjet/resumes/Aoife-CV.docx',
  'applyjet/jobs/jd_acme.txt',
  'applyjet/applyjet.db',
  'applyjet/docs/Aoife-CV.docx',
]);

const files = execFileSync('git', ['ls-files', '-z', '--cached'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const readText = (path) => {
  let buffer;
  try { buffer = readFileSync(path); } catch { return null; } // staged for deletion
  return buffer.includes(0) ? null : buffer.toString('utf8');
};
const repoProblems = problems(files, readText);
assert.deepEqual(repoProblems, [], `Files that must not be in git:\n${repoProblems.join('\n')}`);
assert(files.some((path) => path.startsWith('applyjet/clients/demo-')), 'the demo client of applyjet/ should be in the repo');
console.log(`Customer data guard: ${files.length} tracked files checked, no customer files, keys or env files.`);
