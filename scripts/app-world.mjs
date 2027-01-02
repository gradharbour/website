// Made-up customers with all five services, for the ApplyJet app (dist/staff-app.js): its check (server/check-app-board.mjs) and a look at it by hand.
//   const site = await makeWorld(['use']); await fillApp(site);
// Nobody in it is real. Every customer stands for one state that the screen has to show.
import { day, iso } from './data-world.mjs';

const EMPLOYERS = [['Northlight', 'Data Analyst'], ['Aldermoor', 'Reporting Analyst'], ['Brindlewick', 'Customer Success Associate'], ['Calder Finch', 'Operations Analyst'], ['Dunmarrow', 'Finance Assistant'], ['Everleigh Systems', 'Support Engineer'],
  ['Fennimore Foods', 'Supply Chain Planner'], ['Glenhaven Group', 'Business Analyst'], ['Harrowgate Trust', 'Programme Officer'], ['Isleworth & Hart', 'Sales Coordinator'], ['Juniper Lane', 'Marketing Executive'], ['Kestrel Bay', 'Data Coordinator']];
const FACTS = `## Experience
### Data Assistant | Northlight, Dublin | Jan 2023 - Present
- Wrote the weekly sales report in Excel and Power BI
- Cleaned customer lists with Python and SQL
### Shop Assistant | Fennimore Foods, Cork | Jun 2020 - Dec 2022
- Served up to 120 customers a day
## Education
- MSc Business Analytics, Fictional University, 2022
## Skills
- Excel, Power BI, Python, SQL`;
// What a form asks and a CV does not say. Without all of it ApplyJet cannot start for a customer: Liam lacks it (bare).
const ANSWERS = { visaType: 'citizen', noticePeriod: '1-month', expectedPay: 42000, educationLevel: 'master', educationSubject: 'Business Analytics', educationSchool: 'Fictional University', educationYear: 2022, currentTitle: 'Data Assistant' };
export const PEOPLE = [
  { id: 'conor', name: "Conor O'Brien", services: ['application-support', 'linkedin', 'hr-outreach'], running: 1, cap: 12, facts: 'confirmed', decide: [93, 90, 86], fill: 2, sent: [3, 2, 4, 0, 5, 1, 2, 6, 3, 0, 0, 4, 2, 1], linkedin: ['delivered', 62, 88], mails: 9, answers: 1, next: 4, work: ['write', 2, 5], low: [78], found: 5, goal: 10, pass: 'auto', real: true, forms: ['work'] },
  { id: 'maria', name: 'María José García-Márquez de la Cruz', services: ['application-support', 'hr-outreach'], running: 1, cap: 10, facts: 'check', decide: [], fill: 0, sent: [] },
  { id: 'sean', name: 'Seán Ó Súilleabháin', services: ['application-support', 'linkedin'], running: 1, cap: 12, facts: 'confirmed', decide: [89], fill: 1, person: 'captcha', sent: [1, 3, 2, 2], linkedin: ['in_progress', 54, null], next: 2, work: ['read', 1, 3], found: 3, goal: 5, real: true, forms: ['ready'] },
  { id: 'sunita', name: 'Sunita Rao', services: ['application-support'], running: 1, cap: 8, facts: 'confirmed', decide: [97, 88], fill: 1, person: 'unreadable', sent: [2, 0, 1, 4, 2], next: 1, found: 4, goal: 8, real: true, forms: ['ask'] },
  { id: 'eva', name: 'Eva Example', services: ['linkedin'], linkedin: ['not_started', null, null] },
  { id: 'tomasz', name: 'Tomasz Nowak', services: ['application-support', 'linkedin', 'hr-outreach'], running: 1, cap: 12, facts: 'confirmed', decide: [], fill: 0, sent: [0, 1], mails: 3, linkedin: ['delivered', 41, 90], search: ['find', 12, 40], found: 2, goal: 4 },
  { id: 'aoife', name: 'Aoife Byrne', services: ['application-support'], running: 0, cap: 12, facts: 'confirmed', decide: [91], fill: 0, sent: [0, 0, 0, 2, 3] },
  { id: 'liam', name: 'Liam Sample', services: ['application-support'], running: 0, paused: 5, cap: 12, facts: 'none', decide: [], fill: 0, sent: [], bare: true },
];

// What stands under "Passwords" (docs/PASSWORDS.md): await fillKeys(site) after fillApp. It goes in through the doors of the site, as a person does it, so each of these made-up passwords
// can be shown and copied.
export async function fillKeys({ call, add, put, env }) {
  Object.assign(env, { GRADHARBOUR_GOOGLE_CLIENT_ID: 'made-up', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'made-up', GRADHARBOUR_JOB_MAILBOX_KEY: 'k'.repeat(40) });
  const save = (id, rest, data) => call(`/api/staff/candidates/${id}/${rest}`, { method: 'PUT', data }), mail = (id) => id + '.jobs@example.net';
  // One of them may have a job email and a connected mailbox already, for the emails of employers (fillApp).
  const once = (table, record) => { put(`DELETE FROM ${table} WHERE candidate_id = ?`, record.candidate_id); add(table, record); };
  for (const id of ['conor', 'sean', 'maria']) once('customer_addresses', { candidate_id: id, jobs_email: mail(id), jobs_at: iso(-30), jobs_by: 'customer' });
  once('job_mailboxes', { candidate_id: 'conor', address: mail('conor'), encrypted_token: 'made-up', connected_at: iso(-29) });
  await save('conor', 'vault', { version: 0, password: 'Lantern-47-boats', signsIn: true, acceptsTerms: true });
  await save('sean', 'vault', { version: 0, way: 'own', signsIn: true });
  // where, then how it is doing: made by the computer (days ago), used, refused with a reason
  for (const [id, where, { made, used, wrong, loginEmail = mail(id) } = {}] of [
    ['conor', { page: 'https://careers.aldermoor.example/login' }, { made: 6, used: 0.05 }], ['conor', { page: 'https://northlight.wd3.myworkdayjobs.com/en-US/careers/login' }, { made: 3, used: 1.2 }],
    ['conor', { page: 'https://jobs.brindlewick.example/' }, { made: 9, wrong: 'The site refused this password two times' }], ['conor', { page: 'https://apply.dunmarrow.example/sign-in' }],
    ['conor', { site: 'gmail' }], ['conor', { site: 'linkedin' }, { loginEmail: 'conor.own@example.org' }], ['sean', { page: 'https://careers.kestrelbay.example/' }, { made: 1, used: 0.4 }]]) {
    const { account } = await save(id, 'portal-accounts', { ...where, loginEmail, password: 'Made-up-7-words' });
    put('UPDATE applydesk_portal_accounts SET created_at = ?1, updated_at = ?1, made_at = ?2, used_at = ?3, status = ?4, attention_reason = ?5, attention_at = ?6 WHERE id = ?7', iso(-(made || 12)), made ? iso(-made) : null, used ? iso(-used) : null, wrong ? 'needs-attention' : 'connected', wrong || null, wrong ? iso(-1) : null, account.id);
  }
}

// A CV as a file that a page can draw: one sheet, plain words.
export function paper(lines) {
  const safe = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\x20-\x7e]/g, '-').replace(/[\\()]/g, '\\$&');
  const words = 'BT 50 790 Td ' + lines.map((line, index) => `/F1 ${index ? 11 : 20} Tf (${safe(line)}) Tj 0 -${index ? 17 : 28} Td`).join(' ') + ' ET';
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${words.length}>>stream\n${words}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let text = '%PDF-1.4\n';
  const places = parts.map((part, index) => { const at = text.length; text += `${index + 1} 0 obj${part}endobj\n`; return at; }), end = text.length;
  return text + `xref\n0 6\n0000000000 65535 f \n${places.map((at) => String(at).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${end}\n%%EOF`;
}
const ADVERT = (company, title) => `${title} at ${company}, Dublin\n\nWe are a friendly team of 40 people. You help us to understand our numbers and to make good decisions with them.\n\nWhat you do\n- Build reports in Excel and Power BI that people like to read\n- Clean and join data with SQL and Python\n- Explain what you found to colleagues in sales and finance\n- Keep our weekly report on time\n\nWhat you bring\n- One to three years of work with data\n- Good Excel, some SQL\n- Clear written English\n\nWhat we offer\n- A salary from 38,000 euro a year\n- Two days a week from home\n- 25 days of holiday`;

const WORDS = ['Excel', 'Power BI', 'SQL', 'Python', 'data cleaning', 'weekly reports', 'dashboards', 'stakeholders', 'clear writing', 'sales data', 'finance data', 'data quality', 'joins', 'customer lists'], LACKS = ['Tableau', 'forecasting', 'CRM'];
const FORM_NOTES = { work: 'Fills in 14 boxes', ready: 'Everything is filled in', ask: '2 questions', you: 'The page asks whether you are human' };
let find = 900; // the number of the next job found

export async function fillApp({ add, put, files }, people = PEOPLE) {
  add('agent_keys', { name: 'pc-made-up', label: 'The laptop', scope: 'all', key_hash: 'k'.repeat(64), holder: 'owner@example.com', works: 'auto', created_by: 'owner@example.com', created_at: iso(-10), last_seen_at: iso(0), app_version: 'made-up' });
  put("UPDATE matches SET created_at = ? WHERE id = 'ada-m3'", iso(-3)); // approved, without a CV, and fresh: an old one is left out by the job filter
  let job = 0;
  for (const one of people) {
    const { id } = one, first = one.name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
    add('candidates', { id, email: first + '@example.com', created_at: iso(-60) });
    add('candidate_profiles', { candidate_id: id, name: one.name, location: 'Dublin', education_level: 'MSc', target_roles: 'Data Analyst', skills: 'SQL', employment_preferences: '', updated_at: iso(-50) });
    add('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'cv-' + id + '.pdf', bytes: 1200, created_at: iso(-50) });
    files.set('candidate-cvs/cv-' + id, 'PDF of ' + id);
    add('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: JSON.stringify({ name: one.name, roles: 'Data Analyst', locations: 'Dublin', city: 'Dublin', phone: '087 555 01' + String(people.indexOf(one) + 1).padStart(2, '0'), currentEmployer: 'Northlight', ...(one.bare ? {} : ANSWERS) }), updated_at: iso(-40) });
    for (const service of one.services) add('customer_services', { id: id + '-' + service, candidate_id: id, service, purchased_on: day(-40), expires_on: '2199-01-01', granted_by: 'owner@example.com', granted_at: iso(-40), updated_by: 'owner@example.com', updated_at: iso(-40) });
    if (one.running !== undefined) add('applydesk_autopilot', { candidate_id: id, running: one.running, daily_cap: one.cap, started_at: iso(-39), paused_until: one.paused ? day(one.paused) : null, updated_by: 'owner@example.com', updated_at: iso(-39) });
    if (one.facts === 'confirmed') add('customer_facts', { candidate_id: id, confirmed_text: FACTS, confirmed_by: 'owner@example.com', confirmed_at: iso(-20), version: 1, updated_at: iso(-20) });
    if (one.facts === 'check') add('customer_facts', { candidate_id: id, draft_text: FACTS, draft_at: iso(-1), version: 1, updated_at: iso(-1) });
    if (one.linkedin) add('service_deliverables', { candidate_id: id, service: 'linkedin', status: one.linkedin[0], note: '', updated_by: 'owner@example.com', updated_at: iso(-3), score_before: one.linkedin[1], score: one.linkedin[2] });
    const role = (state, score, at = -0.05) => {
      const [company, title] = EMPLOYERS[job % EMPLOYERS.length], match = id + '-' + (job += 1);
      add('matches', { id: match, candidate_id: id, company, role: title, location: 'Dublin', url: `https://jobs.example.net/${match}`, notes: '', decision: state === 'ready-to-decide' ? 'pending' : 'approved', created_at: iso(at - 0.1) });
      add('role_adverts', { match_id: match, body: ADVERT(company, title), agent: 'pc-made-up', read_at: iso(at) });
      if (score) {
        const sheet = paper([one.name, title + ', Dublin', first + '@example.com', '', 'EXPERIENCE', 'Data Assistant, Northlight, Dublin, Jan 2023 to now', '- Wrote the weekly sales report in Excel and Power BI', '- Cleaned customer lists with Python and SQL', '', 'EDUCATION', 'MSc Business Analytics, Fictional University, 2022', '', 'SKILLS', 'Excel, Power BI, Python, SQL']);
        add('application_cv_versions', { id: 'v-' + match, candidate_id: id, match_id: match, filename: first + '-' + company.split(' ')[0] + '.pdf', bytes: sheet.length, created_at: iso(at), ats_score: score, ats_kind: 'ats-hound', ats_detail_json: JSON.stringify({ matched: WORDS.slice(0, Math.max(6, Math.round((score - 60) / 2.8))) }), ats_missing_json: JSON.stringify(score < 85 ? LACKS : LACKS.slice(0, score < 92 ? 1 : 0)) });
        put('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'v-' + match, match);
        files.set('candidate-cvs/v-' + match, sheet);
      }
      if (state) put('INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state', match, id, state, iso(at));
      return match;
    };
    for (const score of [...one.decide || [], ...one.low || []]) role('ready-to-decide', score);
    for (let n = 0; n < (one.next || 0); n += 1) { const match = role('ready-to-decide', null, -0.02 - n / 100); put('UPDATE matches SET fit_json = ? WHERE id = ?', JSON.stringify({ score: 92 - n * 4 }), match); if (!n && one.work) one.hand = match; }
    for (let n = 0; n < (one.fill || 0); n += 1) {
      const match = role('ready-to-apply', 90 + n), form = one.forms?.[n];
      if (form) add('window_forms', { id: crypto.randomUUID(), agent: 'pc-made-up', form: match, practice: 0, candidate_id: id, match_id: match, state: form, note: FORM_NOTES[form] || '', asks_json: '[]', state_at: iso(-0.002), told_at: ['work', 'queue'].includes(form) ? null : iso(-0.0015), seen_at: iso(0) });
      if (form === 'ask') for (const [key, question, kind, options, keep] of [['weekends', 'Can you work at weekends?', 'choice', ['Yes', 'No', 'Sometimes'], 1], ['why', 'Why would you like to work for us?', 'long', [], 0]])
        add('form_questions', { id: crypto.randomUUID(), candidate_id: id, match_id: match, ask_key: key, question, kind, options_json: JSON.stringify(options), keep, asked_at: iso(-0.002) });
    }
    for (let n = 0; n < (one.found || 0); n += 1) {
      const [company, title] = EMPLOYERS[(find += 1) % EMPLOYERS.length];
      add('job_finds', { id: find, link: 'jobs.example.net/' + find, studio_id: 'made-up:' + find, title, company, place: 'Dublin, Ireland', url: 'https://jobs.example.net/' + find, posted_on: day(-1), fresh_on: day(-1), first_on: day(-1), checked_at: iso(-0.1), country: 'IE', way: 'hybrid', title_words: ' ' + title.toLowerCase() + ' ', more_words: ' ', status: 'open', sent_by: 'made-up', received_at: iso(-0.1), updated_at: iso(-0.1) });
      add('job_fits', { candidate_id: id, job_id: find, score: 88 - n * 3, state: 'suggested', changed_by: 'system', created_at: iso(-0.1), updated_at: iso(-0.1) });
    }
    if (one.goal) add('engine_settings', { candidate_id: id, settings_json: JSON.stringify({ 'gh.day_goal': one.goal, ...(one.pass ? { 'gh.pass': one.pass } : {}) }), version: 1, updated_by: 'owner@example.com', updated_at: iso(-3) });
    if (one.real) put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', json_object('windowFor', json_array(?1)), 'owner@example.com', ?2) ON CONFLICT(key) DO UPDATE SET value = json_set(value, '$.windowFor', json_insert(COALESCE(value -> '$.windowFor', '[]'), '$[#]', ?1))", id, iso(-3));
    if (one.person) put('UPDATE applydesk_queue SET reason = ?, note = ? WHERE match_id = ?', one.person, one.person === 'captcha' ? 'The page asks whether you are human.' : 'No program can read this page.', role('needs-person', 92));
    for (const [ago, count] of (one.sent || []).entries()) for (let n = 0; n < count; n += 1) {
      const match = role(null, 88 + (n % 9), -ago - 0.02);
      add('applications', { id: 'a-' + match, match_id: match, status: 'submitted', notes: '', evidence_url: '', created_at: iso(-ago), updated_at: iso(-ago), submitted_on: day(-ago), cv_version_id: 'v-' + match });
    }
    const at_work = one.work || one.search, hand = at_work && one.hand && EMPLOYERS[(Number(one.hand.split('-').at(-1)) - 1) % EMPLOYERS.length];
    if (at_work) add('engine_runs', { id: 'run-' + id, candidate_id: id, agent: 'pc-made-up', state: 'working', step: at_work[0], done: at_work[1], total: at_work[2], note: hand ? hand.join(', ') : null, started_at: iso(-0.01), beat_at: iso(0) });
    for (let n = 0; n < (one.mails || 0); n += 1) {
      const answer = n < (one.answers || 0);
      add('outreach_mails', { id: `o-${id}-${n}`, candidate_id: id, email: `hr${n}@${first}-made-up.example`, company: EMPLOYERS[n][0], kind: 'inbox', subject: 'Hello from ' + first, body: 'I would like to work with you.', state: 'sent', taken_at: iso(-n / 3), sent_at: iso(-n / 3), made_at: iso(-4), updated_at: iso(-1),
        ...(answer ? { answer: 'interested', answer_text: 'Thank you for your email. Could you come in for a talk on Tuesday at 11?', answer_from: `hr${n}@${first}-made-up.example`, answer_at: iso(-0.1) } : {}) });
    }
  }
  if (people.some(({ id }) => id === 'conor')) fillOutreach({ add, put });
}

// The HR emails: an owner has allowed them, and the job mailbox of Conor can send. Four people are in the list for him: two at companies he applied to, one at a company
// of the same name with another website, and an address that asks for applications. Maria and Tomasz have no mailbox yet.
function fillOutreach({ add, put }) {
  const owner = 'owner@example.com', set = (key, value) => add('crm_settings', { key, value: JSON.stringify(value), updated_by: owner, updated_at: iso(-30) });
  set('outreach', { firm: 'GradHarbour', legal: '', address: '1 Quay Street, Dublin 1', rest: 30, perMailbox: 5, perDay: 50, follow: 7, everybody: false, mornings: false, wordings: {} });
  set('outreach_switch', { on: true, by: owner, at: iso(-30) });
  add('customer_addresses', { candidate_id: 'conor', jobs_email: 'conor.jobs@example.com', jobs_at: iso(-60), jobs_by: 'customer' });
  add('job_inboxes', { candidate_id: 'conor', helper_key_hash: 'k-conor', helper_address: 'conor.jobs@example.com', helper_version: '2', helper_since: iso(-60), helper_heard_at: iso(0), heard_at: iso(0) });
  put('UPDATE applydesk_autopilot SET outreach_json = ? WHERE candidate_id = ?', JSON.stringify({ on: true, yesOn: day(-30), result: 'I served up to 120 customers a day.', from: 'Served up to 120 customers a day', employer: '', leaveOut: [], version: 1 }), 'conor');
  const site = (company) => company.toLowerCase().replace(/[^a-z]+/g, '-') + '.example';
  for (const company of ['Isleworth & Hart', 'Juniper Lane']) put("UPDATE matches SET url = ?1 || id WHERE candidate_id = 'conor' AND company = ?2 AND id IN (SELECT match_id FROM applications)", `https://${site(company)}/jobs/`, company);
  for (const [n, [company, who, title, kind]] of [['Isleworth & Hart', 'Nora Hale', 'Talent Partner', 'talent'], ['Juniper Lane', 'Owen Price', 'HR Manager', 'hr'], ['Kestrel Bay', 'Ruth Adair', 'People Lead', 'hr'], ['Millbrook Energy', null, null, 'inbox']].entries())
    add('hiring_contacts', { id: 'hire-' + (n + 1), email: (who ? who.toLowerCase().replace(' ', '.') : 'jobs') + '@' + site(company), full_name: who, title, company, company_domain: site(company), kind, verification: 'printed', source: 'Upload', upload_id: 'list 1', synced_by: owner, created_at: iso(-3), updated_at: iso(-3), country: 'IE',
      source_url: `https://${site(company)}/team`, source_on: day(-3), invites: who ? 0 : 1 });
}
