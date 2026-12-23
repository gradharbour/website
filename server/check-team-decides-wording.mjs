import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

// The Terms ("How we apply for you", #91) say our team decides which roles to apply for, within the job titles and
// places the customer sets, and a named team member checks each application before it is sent. The customer can pause,
// stop one application or stop them all, but approves nothing: no role and no CV (server/check-no-customer-approval.mjs). Nothing a customer reads may still promise
// the old flow: not the public pages, not the dashboard, not the emails, not the weekly report.
const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

const files = [];
for (const name of await readdir(new URL('dist/', root))) if (name.endsWith('.html')) files.push('dist/' + name);
files.push('dist/customer-home.js', 'dist/portal.js', 'dist/application-service.js', 'dist/customer-services.js', 'dist/llms.txt',
  'server/service-access.mjs', 'server/customer-setup.mjs', 'server/customer-services.mjs', 'server/funnel-emails.mjs',
  'server/candidates.mjs', 'server/application-service.mjs', 'server/application-jobs.mjs', 'apply-desk/weekly.py');

const OLD = [
  /your OK/i,
  /once you approve/i,
  /you approve (each|every)/i,
  /approv(e|ing) (each|every) (job|application|role|one)/i,
  /roles? (to|waiting for) approv/i,
  /waiting for approval/i,
  /with your approval/i,
  /customer approves/i,
  /Approve or skip/,
  /New roles? to (approve|review)/i,
  /Roles to review/,
  /Ready to review/,
  /roles to review/i,
  /Withdraw approval/,
  /Approval withdrawn/,
  /Jobs you approved/,
  /Jobs approved</,
  /Review \S+ suggested job/,
  /suggested jobs?</,
  /roles you choose/i,
  /how approval (and|works)/i,
  /cannot promise interviews/i,
  /'Review ' \+/,
  /to review'/,
  /approved roles? ha/,
  // Answers and reasons from the server (QA 23 Dec 2026): the customer stops an application, the team declines a role.
  /You (declined|approved)/i,
  /Approval can only be withdrawn/i,
];

const hits = [];
for (const file of files) {
  const text = await read(file);
  text.split(/\r?\n/).forEach((line, index) => {
    for (const pattern of OLD) if (pattern.test(line)) hits.push(`${file}:${index + 1} ${pattern}`);
  });
}
assert.deepEqual(hits, [], 'old "you approve each job" wording is still customer-facing:\n' + hits.join('\n'));

// The new wording is there where the old one was.
const index = await read('dist/index.html');
assert.match(index, /named (member of our team|team member)/, 'home page names the person who checks each application');
const services = await read('server/service-access.mjs');
assert.match(services, /Our team decides which roles to apply for/, 'service start email says the team decides');
const llms = await read('dist/llms.txt');
assert.match(llms, /team decides which roles/i, 'llms.txt says the team decides');
console.log(`team-decides wording: ${files.length} customer-facing files clean`);
