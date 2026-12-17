// Customer file (Operations > Customers): pick a customer and everything GradHarbour holds about them shows here, for
// owners and admins, in this order: personal details, LinkedIn, every CV with its ATS score (the ones they uploaded and
// each one tailored for a job), every job with the CV sent and its score (like the Apply Desk tracker), account and
// sign-in (every sign-in, sign-out, password reset, wrong password and pause), services, emails, support and calls,
// what they sent before they joined, and one timeline of every recorded step. Data: GET /api/staff/candidates/<id>/file
// and /timeline (customer-file.mjs). Connections (the customer's job accounts the team runs) come from /connections
// (applydesk-connections.mjs); passwords are write-only there, and Reveal is the audited vault reveal.
import { api, byId } from './portal-shared.js';
import { el, chip, say, whenStaffReady, answerList } from '/staff-crm-kit.js';

const box = byId('customer-file');
const select = byId('candidate-select');
const refresh = byId('refresh-candidate');
let ticket = 0;
let current = '';

const moment = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' });
const dayOnly = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Dublin' });
const regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const at = (value) => (value ? moment.format(new Date(value)) : '');
const day = (value) => {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dayOnly.format(new Date(value + 'T12:00:00Z'));
  return dayOnly.format(new Date(value));
};
function ago(value) {
  if (!value) return '';
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 48 * 60) return Math.round(minutes / 60) + ' h ago';
  return Math.round(minutes / 1440) + ' days ago';
}
const country = (code) => (code ? (regions?.of(code) || code) : '');
const plural = (count, word) => count + ' ' + (count === 1 ? word : /[^aeiou]y$/.test(word) ? word.slice(0, -1) + 'ies' : word + 's');
const words = (text) => String(text || '').replace(/[-_]+/g, ' ').replace(/^./, (first) => first.toUpperCase());

const METHOD = { google: 'Google', password: 'Email and password', email: 'Emailed code (email account)', platform: 'Hosting log-in' };
const MODE = { active: ['Application service on', 'good'], paused: ['Application service paused', 'warn'], withdrawn: ['Application service withdrawn', 'bad'] };
const STATE = { active: 'good', expired: 'warn', removed: 'bad' };
const KIND = { customer: 'Customer', staff: 'Team', agent: 'Agent', system: 'System', visitor: 'Website' };
const GROUPS = [['all', 'All'], ['account', 'Log-in and security'], ['customer', 'Customer'], ['team', 'Team'], ['agent', 'Agents'],
  ['system', 'System'], ['website', 'Website']];
const ALERT = new Set(['Wrong password entered', 'Sign-in paused after wrong passwords', 'Emailed code locked after wrong tries']);
const STAGE = { shortlisted: ['Shortlisted', 'muted'], approved: ['Approved, not sent yet', 'info'], declined: ['Declined by the team', 'muted'],
  closed: ['Job closed', 'muted'], submitted: ['Applied', 'info'], reply: ['Employer replied', 'info'], interview: ['Interview', 'good'],
  offer: ['Offer', 'good'], rejected: ['Unsuccessful', 'bad'], withdrawn: ['Withdrawn', 'muted'] };
const STAGE_FILTERS = [['all', 'All jobs'], ['applied', 'Applied'], ['waiting', 'Waiting for the customer'], ['interview', 'Interviews and offers'],
  ['rejected', 'Unsuccessful'], ['closed', 'Closed or declined']];
const APPLIED = new Set(['submitted', 'reply', 'interview', 'offer', 'rejected', 'withdrawn']);
const ATS_NAME = { 'ats-hound': 'ATS Hound', requirements: 'Requirements found' };
const atsText = (score, kind) => (Number.isFinite(score) ? score + (kind === 'requirements' ? '%' : ' of 100') : '');
// ATS Hound: green at the target (85), amber from the floor (60) to 84, red under the floor. A requirements match (%) keeps 80 and 65.
const atsTone = (score, kind) => kind === 'requirements' ? (score >= 80 ? 'good' : score >= 65 ? 'warn' : 'bad') : score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad';
const atsChip = (score, kind) => (Number.isFinite(score)
  ? chip((kind === 'requirements' ? 'Match ' : 'ATS ') + score + (kind === 'requirements' ? '%' : ''), atsTone(score, kind))
  : chip('No score', 'muted'));
const cvLink = (cvId, text) => el('a', { class: 'd-link', text, href: '/api/staff/candidates/' + encodeURIComponent(current) + '/cv/' + encodeURIComponent(cvId),
  'data-tip': 'Download the PDF (the download is logged)' });
const outLink = (href, text) => (href ? el('a', { class: 'd-link', href, text, target: '_blank', rel: 'noopener noreferrer' }) : null);
const PAY = (amount, currency) => (amount && currency
  ? new Intl.NumberFormat('en-IE', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount) : '');
const SENIORITY = { entry: 'Entry or graduate', mid: 'Mid-level', senior: 'Senior', lead: 'Lead or manager' };

// Facts as a definition list; empty values are left out.
function facts(pairs) {
  const list = el('dl', { class: 's-facts' });
  for (const [label, value] of pairs) {
    if (value == null || value === '' || value === false) continue;
    list.append(el('div', {}, el('dt', { text: label }), el('dd', {}, value instanceof Node ? value : String(value))));
  }
  return list.childElementCount ? list : null;
}

// A list that shows its first rows and a "Show all N" button for the rest.
function rows(items, render, empty, limit = 4) {
  const list = el('ul', { class: 'portal-list s-file-list' });
  if (!items.length) {
    list.append(el('li', { class: 'empty', text: empty }));
    return list;
  }
  items.forEach((item, index) => {
    const row = render(item);
    if (index >= limit && items.length > limit + 1) row.hidden = true;
    list.append(row);
  });
  if (items.length <= limit + 1) return list;
  const more = el('button', { type: 'button', class: 'button secondary gh-more', text: 'Show all ' + items.length, 'aria-expanded': 'false' });
  more.addEventListener('click', () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    [...list.children].forEach((row, index) => { if (index >= limit) row.hidden = !open; });
    more.setAttribute('aria-expanded', String(open));
    more.textContent = open ? 'Show fewer' : 'Show all ' + items.length;
  });
  return el('div', {}, list, more);
}
const line = (title, ...bits) => el('li', { class: 's-file-row' }, el('strong', { text: title }),
  el('span', { class: 's-file-meta', text: bits.filter(Boolean).join(' · ') }));

function section(id, title, summary, open, ...content) {
  return el('details', { class: 's-fold s-file-sec', id, open: open || null },
    el('summary', {}, el('h4', { text: title }), summary ? el('span', { class: 's-file-sum', text: summary }) : null),
    el('div', { class: 's-file-body' }, ...content));
}

function copyButton(label, value) {
  const button = el('button', { type: 'button', class: 'gh-link-button', text: label });
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(value); button.textContent = 'Copied'; } catch { button.textContent = 'Select and copy'; }
    setTimeout(() => { button.textContent = label; }, 1600);
  });
  return button;
}

const where = (details) => [details?.method ? METHOD[details.method] || details.method : '', country(details?.country), details?.device]
  .filter(Boolean).join(' · ');

function header(file) {
  const { customer, account, service } = file;
  const name = customer.name || customer.email;
  const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('');
  const [modeText, modeTone] = MODE[service.mode] || ['Application service not switched on', 'muted'];
  const live = service.paid.filter((item) => item.state === 'active');
  const chips = el('div', { class: 's-file-chips' }, chip(modeText, modeTone),
    chip(live.length ? plural(live.length, 'live paid service') : 'No live paid service', live.length ? 'good' : 'muted'),
    ...account.methods.map((method) => chip(METHOD[method] || method, 'info')),
    service.deletionRequestedAt ? chip('Asked to delete their data ' + day(service.deletionRequestedAt), 'bad') : null,
    account.wrongPasswords?.pausedUntil ? chip('Log-in paused until ' + at(account.wrongPasswords.pausedUntil), 'bad') : null);
  const last = account.lastSignIn;
  return el('div', { class: 's-file-head' },
    el('span', { class: 's-file-avatar', 'aria-hidden': 'true', text: initials || '?' }),
    el('div', { class: 's-file-who' },
      el('h3', { text: name }),
      el('p', { class: 's-file-ids' }, customer.name ? customer.email + ' ' : '', customer.name ? copyButton('Copy email', customer.email) : null,
        ' Customer ID ', el('code', { text: customer.id }), ' ', copyButton('Copy ID', customer.id)),
      el('p', { class: 's-file-ids', text: ['Joined ' + day(customer.joinedAt),
        last ? 'Last log-in ' + ago(last.at) + (where(last) ? ' (' + where(last) + ')' : '') : 'No log-in recorded',
        customer.lastSeenAt ? 'Last active ' + ago(customer.lastSeenAt) : ''].filter(Boolean).join(' · ') }),
      chips));
}

function stats(file) {
  const tile = (value, label, href) => el('a', { class: 's-file-stat', href, role: 'listitem' }, el('strong', { text: String(value) }), el('span', { text: label }));
  const applied = file.jobs.filter((job) => APPLIED.has(job.stage)).length;
  const scores = file.resumes.tailored.map((cv) => cv.atsScore).filter(Number.isFinite);
  const open = file.support.filter((item) => !item.repliedAt && !item.replies).length;
  return el('div', { class: 's-file-stats', role: 'list', 'aria-label': 'Key numbers' },
    tile(applied, 'Jobs applied', '#file-jobs'), tile(file.jobs.length, 'Jobs shortlisted', '#file-jobs'),
    tile(file.resumes.tailored.length, 'Tailored CVs', '#file-resumes'),
    tile(scores.length ? Math.round(scores.reduce((sum, n) => sum + n, 0) / scores.length) : '–', 'Average CV score', '#file-resumes'),
    tile(file.mail.sent, 'Emails sent', '#file-mail'), tile(file.support.length, 'Support (' + open + ' open)', '#file-support'),
    tile(file.account.signIns30Days, 'Sign-ins, 30 days', '#file-account'), tile(file.activity.total, 'Recorded steps', '#file-timeline'));
}

function jump() {
  const links = [['#file-personal', 'Personal details'], ['#file-linkedin', 'LinkedIn'], ['#file-resumes', 'CVs and ATS scores'], ['#file-jobs', 'Job applications'],
    ['#file-account', 'Account and log-in'], ['#file-services', 'Services'], ['#file-mail', 'Emails'], ['#file-support', 'Support and calls'],
    ['#file-before', 'Before joining'], ['#file-connections', 'Connections'], ['#file-timeline', 'Timeline'], ['#staff-matches', 'Shortlist actions']];
  return el('nav', { class: 's-file-jump', 'aria-label': 'Parts of this customer file' },
    ...links.map(([href, text]) => el('a', { href, class: 'd-chip', text, onclick: (event) => {
      const target = document.querySelector(href);
      if (!target) return;
      event.preventDefault();
      if (target.tagName === 'DETAILS') target.open = true;
      target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } })));
}

function personalPart(file) {
  const { customer, profile } = file;
  const search = profile.preferences || {};
  const answers = profile.answers || [];
  return section('file-personal', 'Personal details', profile.updatedAt ? 'Profile saved ' + at(profile.updatedAt) : 'Profile not filled in yet', true,
    facts([
      ['Name', customer.name || 'Not given'], ['Email', customer.email], ['Location', profile.location], ['Education', profile.educationLevel],
      ['Target roles', profile.targetRoles], ['Skills', profile.skills], ['Work preferences', profile.employmentPreferences],
      ['Job family', search.roleFamily], ['Seniority', SENIORITY[search.seniority] || search.seniority], ['Minimum yearly pay', PAY(search.minimumAnnualPay, search.currency)],
      ['Search keywords', search.keywords], ['Weekly application goal', search.weeklyGoal],
      ['Permission to work (self-declared)', search.permissionType], ['Permission ends', day(search.permissionEnd)],
      ['Joined', at(customer.joinedAt)],
    ]),
    answers.length ? el('h5', { text: 'Application service answers' }) : null,
    answers.length ? answerList(answers) : null);
}

function linkedinPart(file) {
  const { linkedin } = file;
  const review = linkedin.review;
  const by = !linkedin.by ? '' : linkedin.by === 'customer' ? 'added by the customer' : linkedin.by === 'application-service' ? 'from their application form'
    : String(linkedin.by).startsWith('agent:') ? 'added by Apply Desk' : 'added by ' + linkedin.by;
  return section('file-linkedin', 'LinkedIn', linkedin.url ? 'Profile on file' + (review?.score != null ? ' · score ' + review.score : '') : 'No LinkedIn yet', true,
    facts([
      ['Profile', linkedin.url ? outLink(linkedin.url, linkedin.url.replace(/^https:\/\/(www\.)?/, '')) : 'Not given'],
      ['Saved', linkedin.updatedAt ? at(linkedin.updatedAt) + (by ? ' · ' + by : '') : by],
      ['Profile review', review ? words(review.status) + ' · updated ' + at(review.updatedAt) + (review.updatedBy ? ' by ' + review.updatedBy : '') : 'Not bought or not started'],
      ['Profile score', review?.score != null ? (review.scoreBefore != null ? review.scoreBefore + ' → ' : '') + review.score + ' of 100' : ''],
    ]));
}

// Every CV: the ones the customer uploaded, and each one tailored for a job with its score, the keywords it lacks and
// whether it went out with the application.
function resumesPart(file) {
  const { uploaded, tailored } = file.resumes;
  const scored = tailored.filter((cv) => Number.isFinite(cv.atsScore));
  const summary = plural(uploaded.length, 'upload') + ' · ' + plural(tailored.length, 'tailored CV') + (scored.length
    ? ' · average score ' + Math.round(scored.reduce((sum, cv) => sum + cv.atsScore, 0) / scored.length) : '');
  const table = el('table', { class: 'gh-founder-table s-file-table' },
    el('thead', {}, el('tr', {}, ...['Made', 'For the job', 'CV file', 'Score', 'Keywords it lacks', 'Sent'].map((text) => el('th', { scope: 'col', text })))),
    el('tbody', {}, ...(tailored.length ? tailored.map((cv) => el('tr', {},
      el('td', { 'data-label': 'Made', text: day(cv.createdAt) }),
      el('td', { 'data-label': 'For the job' }, cv.company ? el('strong', { text: cv.company }) : 'Job removed', cv.role ? el('span', { class: 's-file-meta', text: ' ' + cv.role }) : null),
      el('td', { 'data-label': 'CV file' }, cvLink(cv.id, cv.filename), el('span', { class: 's-file-meta', text: ' ' + Math.max(1, Math.round(cv.bytes / 1024)) + ' KB' })),
      el('td', { 'data-label': 'Score' }, atsChip(cv.atsScore, cv.atsKind), cv.atsKind ? el('span', { class: 's-file-meta', text: ' ' + (ATS_NAME[cv.atsKind] || cv.atsKind) }) : null),
      el('td', { 'data-label': 'Keywords it lacks', class: 's-file-keys', text: cv.atsMissing.length ? cv.atsMissing.join(', ') : 'None listed' }),
      el('td', { 'data-label': 'Sent' }, chip(cv.sent ? 'Sent with the application' : cv.current ? 'Waiting for approval or sending' : 'Not sent', cv.sent ? 'good' : cv.current ? 'info' : 'muted'))))
      : [el('tr', {}, el('td', { colspan: '6', text: 'No CV tailored for a job yet.' }))])));
  return section('file-resumes', 'CVs and ATS scores', summary, true,
    el('h5', { text: 'Tailored for a job' }), compactTable(table, 6),
    el('h5', { text: 'Uploaded by the customer' }),
    rows(uploaded, (item) => {
      const row = line(item.filename, Math.max(1, Math.round(item.bytes / 1024)) + ' KB', 'uploaded ' + at(item.createdAt));
      row.append(cvLink(item.id, 'Download'));
      return row;
    }, 'No CV uploaded.'));
}

// A table body that shows its first rows and a "Show all N" button for the rest.
function compactTable(table, limit) {
  const wrap = el('div', { class: 'gh-table-scroll' }, table);
  const body = table.tBodies[0];
  const all = [...body.rows];
  if (all.length <= limit + 1) return wrap;
  const more = el('button', { type: 'button', class: 'button secondary gh-more', text: 'Show all ' + all.length, 'aria-expanded': 'false' });
  const paint = (open) => all.forEach((row, index) => { row.hidden = !open && index >= limit; });
  paint(false);
  more.addEventListener('click', () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    paint(open);
    more.setAttribute('aria-expanded', String(open));
    more.textContent = open ? 'Show fewer' : 'Show all ' + all.length;
  });
  return el('div', {}, wrap, more);
}

// Every shortlisted job, as on the Apply Desk tracker: when, the job, where it stands, the CV sent and its score, the
// cover letter and the employer's replies. Details opens the step-by-step history and the score by part.
function jobsPart(file) {
  const jobs = file.jobs;
  const applied = jobs.filter((job) => APPLIED.has(job.stage)).length;
  const search = el('input', { type: 'search', maxlength: '120', 'aria-label': 'Find a job by employer or role' });
  const filters = el('div', { class: 's-file-filters', role: 'group', 'aria-label': 'Which jobs to show' });
  const body = el('tbody');
  const count = el('p', { class: 's-file-note', role: 'status' });
  let stage = 'all';
  const matches = (job) => {
    if (stage === 'applied' && !APPLIED.has(job.stage)) return false;
    if (stage === 'waiting' && !['shortlisted', 'approved'].includes(job.stage)) return false;
    if (stage === 'interview' && !['interview', 'offer'].includes(job.stage)) return false;
    if (stage === 'rejected' && job.stage !== 'rejected') return false;
    if (stage === 'closed' && !['closed', 'declined', 'withdrawn'].includes(job.stage)) return false;
    const text = search.value.trim().toLowerCase();
    return !text || (job.company + ' ' + job.role + ' ' + (job.location || '')).toLowerCase().includes(text);
  };
  const paint = () => {
    const shown = jobs.filter(matches);
    body.replaceChildren(...(shown.length ? shown.flatMap(jobRows) : [el('tr', {}, el('td', { colspan: '7', text: jobs.length ? 'No job for this filter.' : 'No job shortlisted yet.' }))]));
    count.textContent = 'Showing ' + shown.length + ' of ' + jobs.length + ' jobs.';
  };
  for (const [value, label] of STAGE_FILTERS) {
    const pick = el('button', { type: 'button', class: 'd-chip s-file-filter', text: label, 'aria-pressed': String(value === stage) });
    pick.addEventListener('click', () => {
      stage = value;
      for (const other of filters.children) other.setAttribute('aria-pressed', String(other === pick));
      paint();
    });
    filters.append(pick);
  }
  search.addEventListener('input', paint);
  paint();
  const table = el('table', { class: 'gh-founder-table s-file-table s-file-jobs' },
    el('thead', {}, el('tr', {}, ...['Date', 'Job', 'Where it stands', 'CV sent', 'Score', 'Cover letter', 'Employer replies'].map((text) => el('th', { scope: 'col', text })))),
    body);
  return section('file-jobs', 'Job applications', applied + ' applied · ' + plural(jobs.length, 'job') + ' in all', true,
    el('label', { class: 's-file-find' }, 'Find a job', search), filters, count, el('div', { class: 'gh-table-scroll s-file-scroll' }, table));
}

let jobCount = 0;
function jobRows(job) {
  const [label, tone] = STAGE[job.stage] || [words(job.stage), 'muted'];
  const date = job.submittedOn ? 'Applied ' + day(job.submittedOn) : 'Shortlisted ' + day(job.timeline[0]?.date);
  const replies = job.updates?.length || 0;
  const detailId = 'file-job-' + ++jobCount;
  const named = (text) => text + ' for ' + (job.company || 'this job');
  const open = el('button', { type: 'button', class: 'gh-link-button', text: 'Details', 'aria-label': named('Details'),
    'aria-expanded': 'false', 'aria-controls': detailId });
  const main = el('tr', {},
    el('td', { 'data-label': 'Date', text: date }),
    el('td', { 'data-label': 'Job' }, job.url ? outLink(job.url, job.company) : el('strong', { text: job.company }),
      el('span', { class: 's-file-meta', text: ' ' + job.role + (job.location ? ' · ' + job.location : '') }), ' ', open),
    el('td', { 'data-label': 'Where it stands' }, chip(label, tone),
      job.appliedBy === 'customer' ? el('span', { class: 's-file-meta', text: ' Applied by the customer' }) : null),
    el('td', { 'data-label': 'CV sent' }, job.cvVersionId ? cvLink(job.cvVersionId, job.cvFilename || 'Tailored CV') : el('span', { class: 's-file-meta', text: 'None yet' })),
    el('td', { 'data-label': 'Score' }, job.cvVersionId ? atsChip(job.atsScore, job.atsKind) : el('span', { class: 's-file-meta', text: '–' })),
    el('td', { 'data-label': 'Cover letter', text: job.applicationId ? (job.coverLetter === 1 ? 'Sent' : job.coverLetter === 0 ? 'Not sent' : 'Not recorded') : '–' }),
    el('td', { 'data-label': 'Employer replies', text: replies ? plural(replies, 'reply') + ' · latest ' + day(job.updates[0].receivedAt) : 'None yet' }));
  const ats = job.atsDetail || {};
  const part = (name, text) => (Number.isFinite(ats[name]?.pct) ? [text, ats[name].pct + '% · ' + ats[name].got + ' of ' + ats[name].total] : null);
  const detail = el('tr', { class: 's-file-detail', id: detailId, hidden: true }, el('td', { colspan: '7' },
    el('div', { class: 's-file-detail-grid' },
      el('div', {}, el('h5', { text: 'Step by step' }), el('ol', { class: 's-file-steps' },
        ...job.timeline.map((step) => el('li', {}, el('strong', { text: (STAGE[step.stage]?.[0] || words(step.stage)) }),
          el('span', { class: 's-file-meta', text: ' ' + day(step.date) + (step.note ? ' · ' + step.note : '') }))))),
      el('div', {}, el('h5', { text: 'CV and fit' }), facts([
        ['Score', job.cvVersionId && Number.isFinite(job.atsScore) ? atsText(job.atsScore, job.atsKind) + ' (' + (ATS_NAME[job.atsKind] || 'score') + ')' : ''],
        part('technical', 'Technical skills'), part('abilities', 'Abilities'), part('other', 'Other keywords'),
        ats.title ? ['Job title', (ats.title.detected || 'Not found in the advert') + (ats.title.inCv ? ' · in the CV' : ' · not in the CV')] : null,
        ats.degree ? ['Degree', (ats.degree.ok ? 'Meets it' : 'Check it') + (ats.degree.note ? ' · ' + ats.degree.note : '')] : null,
        Number.isFinite(ats.audit?.score) ? ['CV audit', ats.audit.score + ' of 100' + (ats.audit.verdict ? ' · ' + ats.audit.verdict : '')] : null,
        ['Keywords it lacks', job.atsMissing?.length ? job.atsMissing.join(', ') : ''],
        ['Apply Desk fit', job.fit ? job.fit.score + ' of 100' + (job.fit.verdict ? ' · ' + job.fit.verdict : '') : ''],
        ['Fit flags', job.fit?.flags?.length ? job.fit.flags.join(' · ') : ''],
        ['Proof of sending', job.evidenceUrl ? outLink(job.evidenceUrl, 'Open') : ''],
        ['Job closed', job.closedAt ? day(job.closedAt) + (job.closedReason ? ' · ' + job.closedReason : '') : ''],
      ].filter(Boolean)) || el('p', { class: 's-file-meta', text: 'No CV or score yet.' })),
      replies ? el('div', {}, el('h5', { text: 'Employer replies' }), el('ul', { class: 's-file-steps' },
        ...job.updates.map((update) => el('li', {}, el('strong', { text: update.label || words(update.category) }),
          el('span', { class: 's-file-meta', text: ' ' + day(update.receivedAt) + (update.sender ? ' · ' + update.sender : '') + (update.subject ? ' · ' + update.subject : '') }))))) : null)));
  open.addEventListener('click', () => {
    const show = detail.hidden;
    detail.hidden = !show;
    open.setAttribute('aria-expanded', String(show));
    open.textContent = show ? 'Hide details' : 'Details';
    open.setAttribute('aria-label', named(open.textContent));
  });
  return [main, detail];
}

function accountPart(account) {
  const password = account.password;
  const wrong = account.wrongPasswords;
  return section('file-account', 'Account and log-in', plural(account.events, 'log-in or security step') + ' recorded', true,
    facts([
      ['Signs in with', account.methods.map((method) => METHOD[method] || method).join(', ') || 'Not recorded yet'],
      ['Last log-in', account.lastSignIn ? at(account.lastSignIn.at) + (where(account.lastSignIn) ? ' · ' + where(account.lastSignIn) : '') : ''],
      ['Sign-ins in the last 30 days', String(account.signIns30Days)],
      ['Email password set', password ? at(password.setAt) : ''],
      ['Password last changed', password && password.changedAt !== password.setAt ? at(password.changedAt) : ''],
      ['Wrong passwords now', wrong ? wrong.count + (wrong.pausedUntil ? ' · paused until ' + at(wrong.pausedUntil) : '') + ' · last ' + at(wrong.lastAt) : ''],
    ]),
    el('h5', { text: 'Logged in now' }),
    rows(account.sessions, (item) => line(METHOD[item.method] || item.method, 'since ' + at(item.startedAt), 'ends ' + at(item.expiresAt)),
      'Not logged in anywhere now.'),
    el('h5', { text: 'Emailed codes (last 24 hours)' }),
    rows(account.codes, (item) => line(item.purpose === 'reset' ? 'Password reset code' : 'New account code', 'sent ' + at(item.sentAt),
      item.live ? 'still valid' : item.wrongTries >= 5 ? 'locked after wrong tries' : 'expired', item.wrongTries ? plural(item.wrongTries, 'wrong try') : ''), 'No code emailed in the last 24 hours.'),
    el('p', { class: 's-file-note', text: 'Every log-in, log-out, password reset, wrong password and pause is in the timeline under Log-in and security.' }));
}

function servicesPart(service, work) {
  const [modeText] = MODE[service.mode] || ['Not switched on'];
  return section('file-services', 'Services', service.paid.length ? plural(service.paid.length, 'paid service') : 'No paid service', false,
    facts([
      ['Application service', modeText + (service.updatedAt ? ' · since ' + at(service.updatedAt) : '')],
      ['Unfinished set-up', service.draftUpdatedAt && !service.mode ? 'Saved ' + at(service.draftUpdatedAt) : ''],
      ['Job mailbox', service.mailbox ? service.mailbox.address + (service.mailbox.disconnectedAt ? ' · disconnected ' + at(service.mailbox.disconnectedAt)
        : ' · connected ' + at(service.mailbox.connectedAt)) : ''],
      ['Data deletion asked', service.deletionRequestedAt ? at(service.deletionRequestedAt) : ''],
    ]),
    el('h5', { text: 'Paid services' }),
    rows(service.paid, (item) => {
      const row = line(item.label, 'bought ' + day(item.purchasedOn), 'ends ' + day(item.expiresOn),
        item.state === 'active' ? item.daysLeft + ' days left' : item.state === 'removed' ? 'removed ' + day(item.endedOn) + (item.removedBy ? ' by ' + item.removedBy : '') : 'ended ' + day(item.endedOn),
        item.grantedBy ? 'given by ' + item.grantedBy : '');
      row.prepend(chip(words(item.state), STATE[item.state] || 'muted'));
      return row;
    }, 'No paid service given yet.'),
    el('h5', { text: 'CV, LinkedIn and interview work' }),
    rows(service.deliverables, (item) => line(item.label, words(item.status), item.score != null ? 'score ' + item.score + (item.scoreBefore != null ? ' (was ' + item.scoreBefore + ')' : '') : '',
      'updated ' + at(item.updatedAt), item.updatedBy || ''), 'Nothing started yet.'),
    el('h5', { text: 'Application service history' }),
    rows(service.history, (item) => line(words(item.mode), 'change ' + item.revision, at(item.at)), 'Never switched on.'),
    el('h5', { text: 'Apply Desk' }),
    facts([
      ['Records sent', work.agents.records.map((row) => row.n + ' ' + row.kind + (row.n === 1 ? '' : 's')).join(' · ') || 'None yet'],
      ['Working now', work.agents.leases.map((row) => row.stage + ' by ' + row.agent + ' until ' + at(row.expiresAt)).join(' · ') || 'No'],
    ]));
}

function mailPart(mail) {
  return section('file-mail', 'Emails', plural(mail.sent, 'email') + ' sent · ' + plural(mail.employerUpdates.length, 'employer update'), false,
    el('h5', { text: 'Emails GradHarbour sent or queued' }),
    rows(mail.items, (item) => line(words(item.kind), item.sentAt ? 'sent ' + at(item.sentAt) : 'queued for ' + at(item.queuedFor),
      !item.sentAt && item.attempts ? plural(item.attempts, 'try') + ' so far' : ''), 'No email sent yet.'),
    el('h5', { text: 'Employer updates' }),
    rows(mail.employerUpdates, (item) => line(item.subject || words(item.category), words(item.category), item.sender || '', at(item.receivedAt)),
      'No employer update recorded.'));
}

function supportPart(file) {
  return section('file-support', 'Support and calls', plural(file.support.length, 'message') + ' · ' + plural(file.calls.length, 'call'), false,
    el('h5', { text: 'Support messages' }),
    rows(file.support, (item) => {
      const row = line(at(item.sentAt), item.repliedAt || item.replies ? 'answered' + (item.repliedAt ? ' ' + at(item.repliedAt) : '') : 'waiting for a reply');
      row.append(el('p', { class: 's-file-quote', text: item.message }));
      return row;
    }, 'No support message.'),
    el('h5', { text: 'Calls' }),
    rows(file.calls, (item) => line(words(item.kind || 'call') + ' · ' + at(item.startsAt), words(item.status), item.minutes ? item.minutes + ' min' : '',
      item.cancelledAt ? 'cancelled ' + at(item.cancelledAt) : '', 'booked ' + at(item.bookedAt)), 'No call booked.'),
    el('h5', { text: 'Team tasks about this person' }),
    rows(file.tasks, (item) => line(item.title, words(item.status), item.assignee || '', item.dueOn ? 'due ' + day(item.dueOn) : '',
      item.doneAt ? 'done ' + at(item.doneAt) : ''), 'No task.'));
}

function beforePart(before) {
  const count = before.leads.length + before.enquiries.length + (before.earlyAccessAt ? 1 : 0);
  return section('file-before', 'Before joining', count ? plural(count, 'record') : 'Nothing before the account', false,
    facts([['Early access sign-up', before.earlyAccessAt ? at(before.earlyAccessAt) : '']]),
    el('h5', { text: 'Fit checks, CV checks and leads' }),
    rows(before.leads, (item) => line(words(item.source || 'lead') + ' · ' + at(item.createdAt), words(item.status),
      item.score != null ? 'fit ' + item.score : '', item.cvScore != null ? 'CV ' + item.cvScore : '', item.recommendedService ? 'suggested ' + words(item.recommendedService) : '',
      item.utmSource ? 'from ' + item.utmSource + (item.utmCampaign ? ' / ' + item.utmCampaign : '') : '', item.marketingOptIn ? 'marketing OK' : '',
      item.quoteSentAt ? 'quote sent ' + at(item.quoteSentAt) : ''), 'No lead form.'),
    el('h5', { text: 'Website messages' }),
    rows(before.enquiries, (item) => {
      const row = line(at(item.sentAt), words(item.source || 'website'), words(item.status), item.repliedAt ? 'replied ' + at(item.repliedAt) : '');
      row.append(el('p', { class: 's-file-quote', text: item.message }));
      return row;
    }, 'No website message.'));
}

// ---------- Connections: one row per job account the team runs for this customer ----------
const CONNECTION_TONE = { connected: ['Connected', 'good'], 'needs-attention': ['Needs attention', 'warn'], 'not-set-up': ['Not set up', 'muted'] };
const connectionPath = (rest = '') => '/api/staff/candidates/' + encodeURIComponent(current) + rest;

// A small form with labelled boxes (no example text inside them) and Save / Cancel. fields: [[label, input]].
function connectionForm(title, fields, saveText, onSave, onDone) {
  const status = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const save = el('button', { type: 'submit', class: 'button primary compact', text: saveText });
  const cancel = el('button', { type: 'button', class: 'button secondary compact', text: 'Cancel', onclick: () => onDone(false) });
  const form = el('form', { class: 'portal-form s-conn-form', 'aria-label': title },
    ...fields.map(([label, input]) => el('label', {}, label, input)), el('div', { class: 'portal-actions' }, save, cancel), status);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try { await onSave(); onDone(true); } catch (error) { say(status, error.message, true); } finally { save.disabled = false; }
  });
  return form;
}
const textBox = (name, type = 'text', extra = {}) => el('input', { name, type, required: true, autocomplete: 'off', spellcheck: 'false', ...extra });

function connectionsPart() {
  const list = el('ul', { class: 'portal-list s-file-list s-conn-list', 'aria-live': 'polite' });
  const linksBox = el('div', { class: 's-conn-links' });
  const status = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const addOther = el('button', { type: 'button', class: 'button secondary compact', text: 'Add other portal' });
  const sum = el('span', { class: 's-file-sum', text: 'Loading…' });
  const part = el('details', { class: 's-fold s-file-sec', id: 'file-connections', open: true },
    el('summary', {}, el('h4', { text: 'Connections' }), sum),
    el('div', { class: 's-file-body' },
      el('p', { class: 's-file-note', text: 'The job accounts our team runs for this customer. Passwords are write-only; Reveal is logged. The customer never signs in.' }),
      list, el('div', { class: 'portal-actions' }, addOther), linksBox, status));
  let vaultReady = true;

  // The one-time collect link is shown once, here, with a Copy button. It can be sent by any channel; it never holds a password.
  function showLink(row, made) {
    const box = el('div', { class: 's-conn-made', role: 'status' },
      el('p', { class: 's-file-note', text: 'Collect link for ' + made.link.label + '. It works once and ends ' + at(made.link.expiresAt) + '. Copy it now: it is not shown again.' }),
      el('code', { class: 's-conn-secret', text: made.url }), ' ', copyButton('Copy link', made.url));
    row.after(el('li', { class: 's-conn-extra' }, box));
  }

  async function act(run, done = load) {
    say(status, '');
    try { await run(); await done(); } catch (error) { say(status, error.message, true); }
  }

  function paint(item) {
    const [label, tone] = CONNECTION_TONE[item.status] || CONNECTION_TONE['not-set-up'];
    const row = el('li', { class: 's-file-row s-conn-row', 'data-site': item.site });
    const meta = [item.loginEmail, item.lastUsedAt ? 'last used ' + ago(item.lastUsedAt) : '',
      item.lastRevealedBy ? 'revealed by ' + item.lastRevealedBy + ' ' + ago(item.lastRevealedAt) : '', item.receivedAt ? 'Received from the customer ' + at(item.receivedAt) : ''];
    row.append(el('strong', { text: item.label }), chip(label, tone), el('span', { class: 's-file-meta', text: meta.filter(Boolean).join(' · ') }));
    if (item.attentionReason) row.append(el('p', { class: 's-file-quote', text: item.attentionReason }));
    const bar = el('div', { class: 'portal-actions s-conn-actions' });
    const open = (form) => { bar.hidden = true; row.append(form); form.querySelector('input')?.focus(); };
    const close = () => load();
    if (item.site === 'job-email') {
      if (item.status !== 'connected') row.append(el('p', { class: 's-file-note', text: 'Connect it with Google from the customer’s Profile, logged in as their dedicated job Gmail.' }));
      row.append(bar);
      return row;
    }
    if (vaultReady) {
      bar.append(el('button', { type: 'button', class: 'button secondary compact', text: item.accountId ? 'Update' : 'Add', onclick: () => {
        const email = textBox('loginEmail', 'email', { value: item.loginEmail || '', inputmode: 'email', maxlength: '254' });
        const password = textBox('password', 'password', { minlength: '8', maxlength: '200', autocomplete: 'new-password' });
        open(connectionForm(item.label, [['Login email', email], ['Password', password]], 'Save', async () => {
          const data = item.site === 'other' ? { site: 'other', host: item.host } : { site: item.site };
          await api(connectionPath('/portal-accounts'), { method: 'PUT', data: { ...data, loginEmail: email.value, password: password.value } });
          password.value = '';
        }, close));
      } }));
      if (item.accountId) {
        bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Reveal', onclick: (event) => act(async () => {
          const { password } = await api(connectionPath('/portal-accounts/' + encodeURIComponent(item.accountId) + '/reveal'), { method: 'POST', data: {} });
          const shown = el('span', { class: 's-conn-reveal' }, el('code', { class: 's-conn-secret', text: password }), ' ', copyButton('Copy', password));
          event.target.replaceWith(shown);
          // The password leaves the page after 30 seconds.
          setTimeout(() => shown.replaceChildren(el('span', { class: 's-file-meta', text: 'Hidden again.' })), 30000);
        }, async () => {}) }));
        if (item.status === 'needs-attention') {
          bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Mark connected', onclick: () => act(() =>
            api(connectionPath('/portal-accounts/' + encodeURIComponent(item.accountId) + '/attention'), { method: 'POST', data: { needsAttention: false } })) }));
        } else {
          bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Mark needs attention', onclick: () => {
            const reason = textBox('reason', 'text', { maxlength: '200' });
            open(connectionForm('Needs attention', [['Reason', reason]], 'Mark', () =>
              api(connectionPath('/portal-accounts/' + encodeURIComponent(item.accountId) + '/attention'), { method: 'POST', data: { needsAttention: true, reason: reason.value } }), close));
          } }));
        }
        bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Remove', onclick: () => {
          if (!confirm('Remove the ' + item.label + ' login for this customer? The saved password is deleted.')) return;
          act(() => api(connectionPath('/portal-accounts/' + encodeURIComponent(item.accountId)), { method: 'DELETE' }));
        } }));
      }
      bar.append(el('button', { type: 'button', class: 'button secondary compact', text: 'Collect link', onclick: () => act(async () => {
        const data = item.site === 'other' ? { site: 'other', host: item.host } : { site: item.site };
        showLink(row, await api(connectionPath('/collect-links'), { method: 'POST', data }));
      }, async () => {}) }));
    }
    row.append(bar);
    return row;
  }

  function paintLinks(links) {
    linksBox.replaceChildren();
    if (!links.length) return;
    linksBox.append(el('h5', { text: 'Open collect links' }), el('ul', { class: 'portal-list s-file-list' }, ...links.map((link) => {
      const row = line(link.label, 'made by ' + link.createdBy + ' ' + ago(link.createdAt), 'ends ' + at(link.expiresAt));
      row.append(el('button', { type: 'button', class: 'gh-link-button', text: 'Cancel link', onclick: () => act(() =>
        api(connectionPath('/collect-links/' + encodeURIComponent(link.id)), { method: 'DELETE' })) }));
      return row;
    })));
  }

  async function load() {
    const id = current;
    try {
      const data = await api(connectionPath('/connections'));
      if (id !== current) return;
      vaultReady = data.vaultReady;
      list.replaceChildren(...data.connections.map(paint));
      paintLinks(data.links);
      addOther.hidden = !vaultReady;
      const ready = data.connections.filter((item) => item.status === 'connected').length;
      const fix = data.connections.filter((item) => item.status === 'needs-attention').length;
      sum.textContent = ready + ' connected' + (fix ? ' · ' + fix + (fix === 1 ? ' needs attention' : ' need attention') : '') + (vaultReady ? '' : ' · the vault is not set up');
    } catch (error) {
      if (id !== current) return;
      sum.textContent = '';
      say(status, error.message, true);
    }
  }
  addOther.addEventListener('click', () => {
    const host = textBox('host', 'text', { maxlength: '200', autocapitalize: 'off' });
    const email = textBox('loginEmail', 'email', { inputmode: 'email', maxlength: '254' });
    const password = textBox('password', 'password', { minlength: '8', maxlength: '200', autocomplete: 'new-password' });
    addOther.hidden = true;
    const form = connectionForm('Other portal', [['Website (host name only)', host], ['Login email (the customer’s job email)', email], ['Password', password]], 'Save', async () => {
      await api(connectionPath('/portal-accounts'), { method: 'PUT', data: { site: 'other', host: host.value, loginEmail: email.value, password: password.value } });
      password.value = '';
    }, () => { form.remove(); addOther.hidden = false; load(); });
    addOther.after(form);
    host.focus();
  });
  load();
  return part;
}

// The timeline: newest first, 50 a page, one filter at a time.
function timelinePart(file) {
  const list = el('ol', { class: 'portal-list s-file-timeline', 'aria-live': 'polite' });
  const older = el('button', { type: 'button', class: 'button secondary', text: 'Load older steps', hidden: true });
  const status = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const filters = el('div', { class: 's-file-filters', role: 'group', 'aria-label': 'Which steps to show' });
  let group = 'all';
  let before = null;
  let page = 0;
  const event = (item) => {
    const row = el('li', { class: 's-log' + (ALERT.has(item.action) ? ' is-alert' : '') });
    const who = item.kind === 'customer' ? 'Customer' : [KIND[item.kind] || item.kind, item.actorEmail].filter(Boolean).join(' · ');
    const extra = [where(item.details), item.details?.role ? words(item.details.role) : '', item.details?.signedOutSessions ? plural(item.details.signedOutSessions, 'other log-in') + ' ended' : '',
      item.details?.minutes ? 'for ' + item.details.minutes + ' min' : ''].filter(Boolean).join(' · ');
    row.append(el('h3', { text: item.action }), el('p', {}, el('code', { text: item.trackingId }), ' · ' + [who, at(item.occurredAt), extra].filter(Boolean).join(' · ')));
    return row;
  };
  async function load(append = false) {
    const mine = ++page;
    status.hidden = true;
    const query = new URLSearchParams({ group });
    if (append && before) query.set('before', before);
    try {
      const data = await api('/api/staff/candidates/' + encodeURIComponent(current) + '/timeline?' + query);
      if (mine !== page) return;
      const items = data.events.map(event);
      if (append) list.append(...items);
      else list.replaceChildren(...(items.length ? items : [el('li', { class: 'empty', text: 'Nothing recorded for this filter.' })]));
      before = data.nextBefore;
      older.hidden = !before;
    } catch (error) {
      if (mine !== page) return;
      status.textContent = error.message;
      status.hidden = false;
      status.setAttribute('data-error', '');
    }
  }
  for (const [value, label] of GROUPS) {
    const pick = el('button', { type: 'button', class: 'd-chip s-file-filter', text: label, 'aria-pressed': String(value === group) });
    pick.addEventListener('click', () => {
      group = value;
      for (const other of filters.children) other.setAttribute('aria-pressed', String(other === pick));
      before = null;
      load();
    });
    filters.append(pick);
  }
  older.addEventListener('click', () => load(true));
  load();
  const counts = file.activity.byKind;
  return section('file-timeline', 'Timeline', plural(file.activity.total, 'step') + ' · ' + GROUPS.slice(2).map(([kind, label]) =>
    (counts[kind === 'team' ? 'staff' : kind === 'website' ? 'visitor' : kind] || 0) + ' ' + label.toLowerCase()).join(' · '), true,
  filters, list, older, status);
}

function render(file) {
  box.replaceChildren(header(file), stats(file), jump(), personalPart(file), linkedinPart(file), resumesPart(file), jobsPart(file),
    accountPart(file.account), servicesPart(file.service, file.work), mailPart(file.mail), supportPart(file), beforePart(file.before), connectionsPart(), timelinePart(file));
}

async function load() {
  const id = select?.value || '';
  const mine = ++ticket;
  current = id;
  if (!box || box.dataset.allowed !== 'yes') return;
  if (!id) { box.replaceChildren(); return; }
  box.replaceChildren(el('p', { class: 's-file-note', role: 'status', text: 'Loading the customer file…' }));
  try {
    const { file } = await api('/api/staff/candidates/' + encodeURIComponent(id) + '/file');
    if (mine !== ticket) return;
    render(file);
  } catch (error) {
    if (mine !== ticket) return;
    box.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', role: 'status', text: error.message }));
  }
}

// Only teammates with the activity log permission (owners and admins) get the file; the server checks it again.
whenStaffReady((session) => {
  if (!box || !session.can.has('audit')) return;
  box.dataset.allowed = 'yes';
  box.hidden = false;
  // The file has the profile, the CVs and the form answers, so the shorter profile card under it is not needed.
  const older = byId('candidate-profile');
  if (older) older.hidden = true;
  if (select?.value) load();
});
select?.addEventListener('change', load);
refresh?.addEventListener('click', load);
