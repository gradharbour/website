// THE SERVICES OF GRADHARBOUR. This is the only place where a service is written down for the code. Change it here, and Operations, the
// customer's dashboard, the forms, the emails, the automations and the software that does the work all follow.
//
// What stays written by hand, because people read it as a text: the cards on the home page and /services, the choices in contact.html and
// book.html, dist/funnel-config.js, the FAQ, dist/llms.txt and the knowledge library. server/check-facts.mjs fails when they differ from this list.
//
//   id       the key in the database (customer_services.service). It never changes.
//   name     what everybody reads.
//   onSale   true: on the website and in "Give a service". What is on sale stands first. false: no longer offered.
//   covers   what our team does for it, in "Services" of a customer in Operations.
//   work     the pieces of work of their own it includes (service_deliverables): cv, linkedin, cover-letter, interview.
//   becomes  for one that is no longer offered: what has its place today. "Move to today's services" in Operations uses it.
//   aliases  other keys that forms and stored rows use for it. The first one is the key on our forms.
//
// Since 27 Dec 2026 four are on sale: a CV tailored to every job is part of Application Support, and the interview is the customer's own.
const SERVICE_CATALOGUE = [
  { id: 'application-support', name: 'Application Support', onSale: true, covers: 'We find jobs, make a CV and a cover letter for each, and apply.', work: [], becomes: [], aliases: [] },
  { id: 'linkedin', name: 'LinkedIn Profile Optimisation', onSale: true, covers: 'We agree the new text with the customer, then update their LinkedIn profile. It is scored before and after.', work: ['linkedin'], becomes: [], aliases: [] },
  { id: 'linkedin-posts', name: 'LinkedIn Daily Posts', onSale: true, covers: 'We agree the topics with the customer, then write and publish a LinkedIn post for every day.', work: [], becomes: [], aliases: [] },
  { id: 'hr-outreach', name: 'HR Email Outreach', onSale: true, covers: 'We agree the companies with the customer, then write and send a personal email to each HR team.', work: [], becomes: [], aliases: [] },
  { id: 'job-search', name: 'Job Search Support', onSale: false, covers: 'We find jobs and choose the ones that fit.', work: [], becomes: ['application-support'], aliases: [] },
  { id: 'interview-prep', name: 'Interview preparation', onSale: false, covers: 'Mock interviews and preparation.', work: ['interview'], becomes: [], aliases: ['interview'] },
  { id: 'cv-rewrite', name: 'CV Rewrite', onSale: false, covers: 'A new base CV.', work: ['cv'], becomes: ['application-support'], aliases: ['cv'] },
  { id: 'career-launch', name: 'Career Launch Package', onSale: false, covers: 'CV rewrite, LinkedIn, cover letters and mock interviews.', work: ['cv', 'linkedin', 'cover-letter', 'interview'], becomes: ['linkedin', 'application-support'], aliases: ['career-launch-package'] },
];
// ---------- What the rest of the code asks ----------
const SERVICE_ACCESS = new Map(SERVICE_CATALOGUE.map(({ id, name }) => [id, name]));
const serviceIdFor = (key) => SERVICE_CATALOGUE.find((service) => service.id === key || service.aliases.includes(key))?.id || null;
const serviceNameFor = (key) => SERVICE_ACCESS.get(serviceIdFor(key)) || null;
const serviceOnSale = (id) => SERVICE_CATALOGUE.some((service) => service.id === id && service.onSale);
// The name in a list the team chooses from: a service we no longer offer says so.
const serviceChoiceName = ({ name, onSale }) => (onSale ? name : name + ' (no longer offered)');
const serviceFormKey = ({ id, aliases }) => aliases[0] || id;
// The services that include a piece of work of its own: { cv: ['cv-rewrite', 'career-launch'], ... }. The letters of Application Support go out with each
// role, so they are no work of their own here. The same as rows for SQL, ('cv-rewrite', 'cv'), ...
const SERVICE_WORK = Object.fromEntries(['cv', 'linkedin', 'cover-letter', 'interview'].map((piece) => [piece, SERVICE_CATALOGUE.filter(({ work }) => work.includes(piece)).map(({ id }) => id)]));
const SERVICE_WORK_ROWS = SERVICE_CATALOGUE.flatMap(({ id, work }) => work.map((piece) => `('${id}', '${piece}')`)).join(', ');
