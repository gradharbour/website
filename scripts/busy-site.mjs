// More of everything on the made-up site of data-world.mjs, about as much as a small team has on its screens: for the checks that measure whole pages (check-pages-steady.mjs)
// and for pictures of them. Nobody in it is real.
//   const world = await makeWorld(['use']); busy(world);
import { day, iso } from './data-world.mjs';

const FIRST = ['Aoife', 'Bram', 'Chiara', 'Dara', 'Emre', 'Farah', 'Gita', 'Hugo', 'Ines', 'Jonas', 'Kavya', 'Liam', 'Mina', 'Noor', 'Oskar', 'Priya', 'Quentin', 'Rosa', 'Samir', 'Tessa', 'Uma', 'Victor', 'Wanda', 'Yusuf', 'Zofia'];
const LAST = ['Brennan', 'Okafor', 'Rossi', 'Silva', 'Novak', 'Haddad', 'Iyer', 'Larsen', 'Moreau', 'Quinn', 'Schmidt', 'Tanaka', 'Urban', 'Varga', 'Walsh'];
const FIRMS = ['Harbour Foods', 'Northwind Energy', 'Bluebird Health', 'Kestrel Software', 'Atlas Freight', 'Cedar Insurance', 'Lumen Labs', 'Orchard Bank', 'Pilot Media', 'Quarry Homes', 'Riverbed Data', 'Summit Travel'];
const ROLES = ['Data Analyst', 'Junior Accountant', 'Marketing Assistant', 'Graduate Engineer', 'Customer Success Associate', 'Quality Technician', 'Business Development Representative', 'Supply Chain Coordinator'];
const TOWNS = ['Dublin', 'Cork', 'Galway', 'Limerick', 'Waterford', 'London', 'Leeds', 'Belfast'];
const of = (list, n) => list[n % list.length];
const nameOf = (n) => of(FIRST, n) + ' ' + of(LAST, n * 7 + 3);

export function busy({ add, put }) {
  const team = ['owner@example.com', 'admin@example.com', 'desk@example.com'], mail = (n, at = 'example.net') => nameOf(n).toLowerCase().replace(' ', '.') + '@' + at;
  // Eight customers with services, and what is under way for them.
  const SERVICES = [['application-support'], ['application-support', 'linkedin'], ['application-support', 'hr-outreach'], ['application-support', 'interview-prep'], ['linkedin', 'linkedin-posts'], ['application-support', 'job-search'], ['cv-rewrite'], ['application-support', 'linkedin', 'hr-outreach']];
  const STATES = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'applied', 'applied', 'applied', 'reply', 'closed'];
  for (const [n, services] of SERVICES.entries()) {
    const id = 'busy-' + n, name = nameOf(n);
    add('candidates', { id, email: mail(n, 'example.com'), created_at: iso(-50 + n), used_on: day(-n), lead_email: of(team, n) });
    add('candidate_profiles', { candidate_id: id, name, location: of(TOWNS, n), education_level: 'MSc', target_roles: of(ROLES, n), skills: 'Excel, SQL', employment_preferences: '', updated_at: iso(-40) });
    add('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: name.replace(' ', '-') + '.pdf', bytes: 180000, created_at: iso(-45) });
    add('application_permissions', { candidate_id: id, mode: n === 6 ? 'paused' : 'active', revision: 1, cv_id: 'cv-' + id, profile_json: JSON.stringify({ name, roles: of(ROLES, n), locations: of(TOWNS, n), city: of(TOWNS, n), phone: '087 555 02' + (10 + n) }), updated_at: iso(-30) });
    for (const service of services) add('customer_services', { id: id + '-' + service, candidate_id: id, service, purchased_on: day(-30 + n), expires_on: day(20 + n * 9), granted_by: team[0], granted_at: iso(-30), updated_by: team[0], updated_at: iso(-30) });
    add('applydesk_autopilot', { candidate_id: id, running: n === 6 ? 0 : 1, daily_cap: 5, started_at: iso(-29), updated_by: team[0], updated_at: iso(-29) });
    for (let k = 0; k < 9; k += 1) {
      const match = `${id}-m${k}`, state = of(STATES, k + n), went = ['applied', 'reply', 'closed'].includes(state), at = -26 + k * 2.4;
      add('matches', { id: match, candidate_id: id, company: of(FIRMS, n + k), role: of(ROLES, n + k * 3), location: of(TOWNS, n + k), url: `https://jobs.example.net/${id}/${k}`, notes: '', decision: state === 'ready-to-decide' ? 'pending' : 'approved', created_at: iso(at), decided_at: state === 'ready-to-decide' ? null : iso(at + 0.4) });
      put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state, state_at = excluded.state_at", match, id, state, iso(at + 1));
      if (state === 'needs-person') put("UPDATE applydesk_queue SET reason = 'captcha' WHERE match_id = ?", match);
      if (!went) continue;
      add('application_cv_versions', { id: 'ver-' + match, candidate_id: id, match_id: match, filename: 'CV.pdf', bytes: 160000, created_at: iso(at + 0.6), ats_score: 78 + k });
      const status = state === 'closed' ? 'rejected' : state === 'reply' ? 'interview' : 'submitted';
      add('applications', { id: 'app-' + match, match_id: match, status, notes: '', evidence_url: '', created_at: iso(at + 1), updated_at: iso(at + 2), submitted_on: day(at + 1), cv_version_id: 'ver-' + match });
      if (status !== 'submitted') add('application_updates', { id: 'up-' + match, application_id: 'app-' + match, candidate_id: id, source: 'team', category: status === 'rejected' ? 'rejection' : 'interview', sender: of(FIRMS, n + k), subject: status === 'rejected' ? 'About your application' : 'Can you talk on Tuesday?', received_at: iso(at + 2), added_by: team[1], created_at: iso(at + 2) });
    }
    add('support_messages', { id: 'busy-s-' + n, candidate_id: id, message: 'Which of these roles did you send this week? I am away on Thursday.', created_at: iso(-n / 3 - 0.2), ...(n % 2 ? { reply: 'Three of them, and the others follow tomorrow.', replied_at: iso(-n / 4) } : {}) });
  }
  // What the last run left to a person: an advert no program can read, facts that are too thin for it, and a CV that did not pass.
  for (const [n, kind, text] of [[1, 'form', 'The page of the advert let no program read it.'], [2, 'fact', 'The facts are too thin for this advert: it can reach 74 on ATS Hound, 85 is the lowest. Confirm what is true: forecasting, stakeholder management, power bi.'], [3, 'cv', 'The CV did not pass its check three times.']])
    add('engine_runs', { id: 'busy-run-' + n, candidate_id: 'busy-' + n, agent: 'gradharbour-laptop-k7x2m9qp4w', state: 'done', waits_json: JSON.stringify([{ kind, matchId: `busy-${n}-m${8 - n}`, text }]), started_at: iso(-0.8), beat_at: iso(-0.75) });
  put("UPDATE applydesk_queue SET reason = 'unreadable', note = 'A program can''t read the page of this advert. Open it in a browser' WHERE match_id = 'busy-1-m7'");
  put("UPDATE matches SET fit_json = '{\"score\":70}' WHERE candidate_id = 'busy-1'");
  put("UPDATE candidate_profiles SET name = 'Krishnaprasad Venkataraman' WHERE candidate_id = 'busy-1'");
  // The team's computer, off since the night, with the long name and version that programs give, and the job mailboxes of two customers.
  add('agent_keys', { name: 'gradharbour-laptop-k7x2m9qp4w', key_hash: 'c'.repeat(64), created_by: team[0], created_at: iso(-9), last_seen_at: iso(-0.7), app_version: '4c1f0b7e92aa', holder: team[0], label: 'LAPTOP-K7X2M9QP4W', system: 'Windows' });
  for (const n of [0, 2]) add('job_mailboxes', { candidate_id: 'busy-' + n, address: mail(n, 'mailbox.example'), encrypted_token: 'made up', connected_at: iso(-3) });
  // Accounts without a service, people who wrote, and calls.
  for (let n = 10; n < 16; n += 1) {
    add('candidates', { id: 'free-' + n, email: mail(n, 'example.com'), created_at: iso(-n), used_on: day(-n + 6) });
    add('candidate_profiles', { candidate_id: 'free-' + n, name: nameOf(n), location: of(TOWNS, n), education_level: '', target_roles: of(ROLES, n), skills: '', employment_preferences: '', updated_at: iso(-n) });
  }
  for (let n = 0; n < 9; n += 1) {
    add('public_enquiries', { id: 'busy-e-' + n, reply_email: mail(n + 16), message: 'Hello, I finished my degree in June and I would like to know how you work with graduates.', created_at: iso(-n * 1.7 - 0.1), customer_name: nameOf(n + 16), source: 'search', ...(n > 5 ? { workflow_status: 'replied', replied_at: iso(-n), replied_by: team[1] } : {}) });
    add('funnel_leads', { id: 'busy-l-' + n, enquiry_id: 'busy-e-' + n, name: nameOf(n + 16), email: mail(n + 16), phone: '+353 86 555 01' + (10 + n), country: 'IE', visa_type: 'Stamp 1G', target_role: of(ROLES, n), blocker: of(['no_replies', 'resume', 'no_time'], n), recommended_service: 'application-support', score: 55 + n * 4,
      consent_version: '1', marketing_opt_in: n % 2, status: of(['new', 'new', 'contacted', 'call_booked', 'closed'], n), source: n % 3 ? 'fit-check' : 'cv-check', cv_score: n % 3 ? null : 60 + n, created_at: iso(-n * 1.7 - 0.1), updated_at: iso(-n) });
    if (n < 4) add('intro_calls', { id: 'busy-i-' + n, enquiry_id: 'busy-e-' + n, lead_id: 'busy-l-' + n, name: nameOf(n + 16), email: mail(n + 16), starts_at: iso(n * 0.9 + 0.3), status: 'booked', created_at: iso(-1) });
  }
  // Tasks of everybody, chats, and what employers wrote. The first task is long overdue: a day half a year away is written with its year, and that needs more room.
  for (let n = 0; n < 16; n += 1) add('staff_tasks', { id: 'busy-t-' + n, title: of(['Call about the interview', 'Ask for the new visa letter', 'Check the CV before it goes', 'Write the LinkedIn headline', 'Send the invoice again'], n), notes: '', status: of(['todo', 'todo', 'doing', 'waiting', 'done'], n), priority: of(['normal', 'high', 'normal', 'low', 'urgent'], n),
    assignee_email: n % 4 ? of(team, n) : null, candidate_id: n % 3 ? 'busy-' + (n % 8) : null, due_on: day(n ? n - 4 : -250), created_by: team[0], created_at: iso(-n / 2 - 1), updated_at: iso(-n / 3), ...(n % 5 === 4 ? { done_at: iso(-0.2), done_by: team[1] } : {}) });
  for (let n = 0; n < 5; n += 1) {
    add('wa_chats', { id: 'busy-w-' + n, wa_id: '35386555030' + n, name: nameOf(n + 18), state: of(['waiting', 'human', 'bot'], n), assigned_to: n % 3 === 1 ? team[1] : null, handoff_reason: n % 3 ? '' : 'Asked for a person', handoff_at: n % 3 ? null : iso(-0.1 * n - 0.1), last_in_at: iso(-0.1 * n - 0.1), created_at: iso(-3), updated_at: iso(-0.1 * n - 0.1) });
    add('wa_messages', { id: 'busy-wm-' + n, chat_id: 'busy-w-' + n, wa_message_id: 'busy-wam-' + n, direction: 'in', author: 'customer', body: 'Do you also help with interviews?', created_at: iso(-0.1 * n - 0.1) });
    add('mail_drafts', { id: 'busy-d-' + n, source_key: 'busy:' + n, kind: 'support-answer', candidate_id: 'busy-' + n, to_email: mail(n, 'example.com'), subject: 'Your question about this week', body: 'Three went out, and the others follow tomorrow.', state: 'draft', created_at: iso(-n), note: 'They asked in a message' });
  }
  // Contacts and companies, people at employers, and jobs that were found.
  for (const [n, name] of FIRMS.entries()) add('crm_companies', { id: 'busy-co-' + n, name, domain: name.toLowerCase().replace(' ', '') + '.example', kind: 'employer', industry: 'Services', city: of(TOWNS, n), source: 'manual', created_by: team[0], created_at: iso(-30), updated_by: team[0], updated_at: iso(-n) });
  for (let n = 0; n < 18; n += 1) {
    add('crm_people', { id: 'busy-p-' + n, email: mail(n + 5, 'example.org'), first_name: of(FIRST, n + 5), last_name: of(LAST, n), phone: '+353 85 555 04' + (10 + n), job_title: of(['Recruiter', 'HR Manager', 'Career adviser'], n), company_id: 'busy-co-' + (n % 12), city: of(TOWNS, n), kind: of(['employer', 'partner', 'graduate'], n), source: 'manual', created_by: team[0], created_at: iso(-20 - n), updated_by: team[0], updated_at: iso(-n),
      last_activity_at: iso(-n), owner_email: of(team, n) });
    add('hiring_contacts', { id: 'busy-h-' + n, email: 'talent' + n + '@' + of(FIRMS, n).toLowerCase().replace(' ', '') + '.example', full_name: n % 3 ? nameOf(n + 3) : null, title: n % 3 ? 'Talent Partner' : null, company: of(FIRMS, n), company_domain: of(FIRMS, n).toLowerCase().replace(' ', '') + '.example', company_key: of(FIRMS, n).toLowerCase(), kind: n % 3 ? 'talent' : 'inbox', verification: 'printed', source: 'Scrape Studio', country: n % 4 ? 'IE' : 'GB',
      source_url: 'https://example.net/team', source_on: day(-n), synced_by: 'Scrape Studio', created_at: iso(-n), updated_at: iso(-n) });
  }
  for (let n = 0; n < 40; n += 1) add('job_finds', { id: 100 + n, link: 'jobs.example.net/found/' + n, studio_id: 'greenhouse:' + of(FIRMS, n).toLowerCase().replace(' ', '') + ':' + n, title: of(ROLES, n), company: of(FIRMS, n), company_site: of(FIRMS, n).toLowerCase().replace(' ', '') + '.example', place: of(TOWNS, n) + (of(TOWNS, n) === 'London' || of(TOWNS, n) === 'Leeds' ? ', United Kingdom' : ', Ireland'), url: 'https://jobs.example.net/found/' + n,
    posted_on: day(-(n % 20)), fresh_on: day(-(n % 20)), first_on: day(-(n % 20)), checked_at: iso(-0.4), country: ['London', 'Leeds', 'Belfast'].includes(of(TOWNS, n)) ? 'GB' : 'IE', way: of(['hybrid', 'office', 'remote'], n), speaks: n % 9 ? '' : 'de', speaks_plus: '', title_words: ' ' + of(ROLES, n).toLowerCase() + ' ', more_words: ' ' + of(FIRMS, n).toLowerCase() + ' ', status: 'open', system: 'greenhouse',
    found_on: 'Greenhouse', sent_by: 'Scrape Studio', received_at: iso(-0.4), updated_at: iso(-0.4), listed_at: iso(-0.4) });
  // What the site did by itself, and something that needs an owner.
  for (const [job, hours] of [['backup', 6], ['retention', 6], ['deletion-reminders', 6], ['cleanup', 3], ['service-emails', 4], ['weekly', 30], ['self-check', 1]]) add('ops_runs', { id: 'busy-' + job, job, status: 'ok', started_at: iso(-hours / 24), finished_at: iso(-hours / 24), detail: '{}' });
  add('ops_alerts', { key: 'busy:tool', level: 'amber', title: 'The computer that writes CVs is off', detail: 'It was last heard of at 03:41.', first_at: iso(-0.6), last_at: iso(-0.1) });
  for (let n = 0; n < 24; n += 1) add('staff_activity', { actor_kind: 'staff', actor_id: 'x' + n, actor_email: of(team, n), action: of(['Website message updated', 'Task done', 'Application sent', 'Role approved', 'Customer details changed'], n), subject_id: 'busy-' + (n % 8), candidate_id: n % 3 ? 'busy-' + (n % 8) : null, occurred_at: iso(-n / 6) });
  put('UPDATE candidates SET used_on = ? WHERE id = ?', day(0), 'busy-0');
}
