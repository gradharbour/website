// The app on a computer of the team works for the person who uses it (docs/COMPUTERS.md, "What the app may do for its person"): /api/agent/as/<address> is
// /api/staff/<address>, asked by that person. The computer's key says whose computer it is, and from there on nothing is different from Operations: the person's
// access is read again with every request, the address needs the same right (staffNeed), the same code answers, and the activity log has the person's name, with
// the computer in its details (trackActivity). There is no cookie and no log-in, and none is made.
//   - The key opens the addresses below and nothing else of Operations: every other address, and every other method, is a 404.
//   - Everything that changes who may do what stays in Operations, with the person's own log-in: the team, its computers and keys, what a customer has bought,
//     deleting a customer, who may never be written to, whether HR emails may go out at all, and the settings, but for the two lists of customers at the end and what the
//     pages "Rooms" and "Passwords" and the card "CV formats" set for a customer.
//   - Only the key of somebody's computer does this. The key of a tool has no person: 403.
// server/check-app-person.mjs asks for every line of it, once here and once in Operations.
const APP_PERSON_MAY = [
  // All customers and all services on one page, the roles behind one of its numbers, and the page "Rooms": the way of every job from found to sent.
  'GET app',
  'GET app/pulse',
  'GET app/list',
  'GET PUT app/rooms',
  // "What runs by itself", and how often the job pages of all employers are read. The Gmail accounts, and the page of Google to connect one.
  'GET app/auto',
  'POST scrapes',
  'DELETE scrapes/:id',
  'POST scrape-keep',
  'GET app/gmail',
  'POST candidates/:id/connect-here',
  // Applying: what the tool does for whom, and what a customer is applied for with.
  'GET engine',
  'POST engine/orders',
  'DELETE engine/orders/:id',
  'GET PUT candidates/:id/autopilot',
  'GET candidates/:id/details-checklist',
  'PUT candidates/:id/details',
  'GET PUT candidates/:id/facts',
  // The jobs found for a customer: put one on their list, or skip it.
  'GET POST job-fits',
  // The roles: what happened so far, decide, look at the posting, answer what a form asks.
  'GET apply-queue',
  'GET apply-queue/count',
  'GET apply-queue/:id',
  'GET POST apply-queue/questions',
  'POST apply-queue/decline',
  'POST apply-queue/:id/decide',
  'POST apply-queue/:id/open',
  'POST apply-queue/:id/gone',
  'GET roles/:id',
  'GET PUT roles/:id/advert',
  // The CV of a role: its score, its words, and its files. "files/..." makes one in the layout that is sent and keeps nothing.
  'GET cvs/:id',
  'GET cvs/:id/words',
  'POST cvs/:id/edit',
  'GET cvs/:id/layout',
  'GET cvs/:id/word',
  'GET cvs/:id/letter.docx',
  'GET cvs/:id/letter.pdf',
  'POST cvs/:id/files/html',
  'POST cvs/:id/files/pdf',
  'POST cvs/:id/files/word',
  'GET candidates/:id/cv/:id',
  // The CV formats of a customer: the switch and the three places.
  'GET PUT candidates/:id/formats',
  // LinkedIn.
  'GET PUT candidates/:id/linkedin',
  'GET POST PUT PATCH DELETE linkedin/*',
  // Passwords: what is decided about new accounts on career pages, the log-ins that are saved, the state of the mailbox, and the email with which a customer connects it.
  'GET PUT candidates/:id/vault',
  'POST candidates/:id/vault/reveal',
  'GET PUT candidates/:id/portal-accounts',
  'DELETE candidates/:id/portal-accounts/:id',
  'POST candidates/:id/portal-accounts/:id/reveal',
  'POST candidates/:id/portal-accounts/:id/attention',
  'GET candidates/:id/connections',
  'GET POST candidates/:id/connect-email',
  // Emails to HR.
  'GET outreach',
  'GET outreach/numbers',
  'GET outreach/people',
  'GET outreach/mails',
  'GET outreach/answers',
  'GET DELETE outreach/rounds/:id',
  'GET PUT outreach/customers/:id',
  'POST outreach/rounds',
  'POST outreach/rounds/:id/plan',
  'POST outreach/rounds/:id/start',
  'POST outreach/rounds/:id/stop',
  'POST outreach/rounds/:id/go',
  'POST outreach/mails',
  'PATCH outreach/mails/:id',
  'POST outreach/answers/:id',
  'POST outreach/customers/:id/go-on',
  'POST outreach/stop-all',
  // The settings of the ApplyJet window, and the two lists of customers that an owner fills one by one.
  'GET applydesk/settings',
  'PUT applydesk/window',
  'PUT applydesk/gpt',
  'PUT applydesk/send',
  'PUT applydesk/ai',
];
const APP_PERSON_NOT = 'apply-queue/results'; // a page of numbers for Operations, and no role with that id
const APP_PERSON_LINES = APP_PERSON_MAY.map((line) => {
  const methods = line.split(' '), address = methods.pop();
  return { methods, address: new RegExp('^' + address.replaceAll('.', '\\.').replaceAll(':id', '[^/]+').replace('*', '.+') + '$') };
});

async function appPersonRoute(request, env, url, agent) {
  const [, address] = url.pathname.match(/^\/api\/agent\/as\/(.*)$/) || [];
  if (address === undefined) return null;
  if (!agent.holder) fail(403, 'Only the key of a teammate’s computer does this.');
  if (address === APP_PERSON_NOT || !APP_PERSON_LINES.some((line) => line.methods.includes(request.method) && line.address.test(address))) fail(404, 'This agent route was not found.');
  const person = { ...await accountEmailIdentity(env, agent.holder), computer: agent.label || agent.name };
  if (!await accountPilotAccess(env, person)) fail(403, 'Staff access is required.');
  const place = new URL('/api/staff/' + address + url.search, url), asked = new Request(place, request);
  for (const name of ['Authorization', 'Cookie']) asked.headers.delete(name); // the key has done its work
  return staffAnswer(asked, env, place, await canonicalUser(env, person));
}
