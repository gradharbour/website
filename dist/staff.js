// The tab router must be listening before init() announces the role (gh:staff-ready), however the modules load.
// The CRM screens (Messages, the Growth pipeline and channels, Tasks and Settings, docs/CRM.md) start once staffReady
// hands them the signed-in teammate.
import '/staff-views.js';
import '/staff-agents.js';
import '/staff-apply-queue.js';
import '/staff-crm.js';
import '/staff-contacts.js';
import '/staff-tasks.js';
import '/staff-settings.js';
import '/staff-canvas.js';
import '/staff-workflow.js';
import '/staff-automations.js';
import { api, node, button, addLink, byId, tell, run, showList, dateLabel, applicationLabels } from './portal-shared.js';
import { answerList, staffReady, whenViewOpens } from '/staff-crm-kit.js';
import { addedText } from '/staff-apply-queue-rules.js';

const candidateSelect = byId('candidate-select');
const matchForm = byId('match-form');
const candidateRefresh = byId('refresh-candidate');
const candidateFeedback = byId('candidate-feedback');
const recordFeedback = byId('record-feedback');
let candidates = [];
let can = new Set();
const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', bookings: 'Bookings' };
let latestRequest = 0;

function renderCandidate(candidate) {
  const box = byId('candidate-profile');
  box.replaceChildren(node('h3', candidate.profile?.name || candidate.email));
  if (candidate.profile?.name) box.append(node('p', candidate.email));
  if (!candidate.profile) box.append(node('p', 'Profile details not supplied yet.'));
  const facts = node('dl', null, 's-facts');
  const fact = (label, value) => {
    if (!value) return;
    const pair = node('div');
    pair.append(node('dt', label), node('dd', String(value)));
    facts.append(pair);
  };
  const { location, educationLevel, targetRoles, skills, employmentPreferences } = candidate.profile || {};
  for (const [label, value] of [['Location', location], ['Education', educationLevel], ['Target roles', targetRoles], ['Skills', skills], ['Preferences', employmentPreferences]]) fact(label, value);
  const search = candidate.preferences;
  if (search) {
    const seniorities = { entry: 'Entry or graduate', mid: 'Mid-level', senior: 'Senior', lead: 'Lead or manager' };
    const minimumPay = search.minimumAnnualPay && search.currency
      ? new Intl.NumberFormat('en-IE', { style: 'currency', currency: search.currency, maximumFractionDigits: 0 }).format(search.minimumAnnualPay)
      : '';
    const preferences = [
      ['Job family', search.roleFamily], ['Seniority', seniorities[search.seniority]], ['Minimum annual pay', minimumPay],
      ['Keywords', search.keywords], ['Weekly application goal', search.weeklyGoal],
    ].filter(([, value]) => value);
    for (const [label, value] of preferences) fact(label, value);
    fact('Permission (self-declared)', search.permissionType);
    fact('Permission ends', dateLabel(search.permissionEnd));
  }
  if (candidate.linkedin?.url) {
    const pair = node('div');
    const link = node('a', candidate.linkedin.url.replace(/^https:\/\/www\./, ''), 'd-link');
    Object.assign(link, { href: candidate.linkedin.url, target: '_blank', rel: 'noopener noreferrer' });
    const value = node('dd');
    value.append(link);
    pair.append(node('dt', 'LinkedIn'), value);
    facts.prepend(pair);
  }
  if (facts.childElementCount) box.append(facts);
  if (candidate.cv) {
    box.append(node('p', candidate.cv.filename + ' · Uploaded ' + dateLabel(candidate.cv.createdAt)));
    addLink(box, 'Download candidate CV', '/api/staff/candidates/' + encodeURIComponent(candidate.id) + '/cv/' + encodeURIComponent(candidate.cv.id), { buttonStyle: 'secondary' });
  } else {
    box.append(node('p', 'No CV uploaded yet.'));
  }
  const service = candidate.service;
  if (service) {
    box.append(node('h4', 'Application service answers'), node('p', service.status + (service.updatedAt ? ' · Updated ' + dateLabel(service.updatedAt) : '')));
    if (service.answers.length) box.append(answerList(service.answers));
  }
}

function renderMatches(matches) {
  showList(byId('staff-matches'), matches.map((match) => {
    const row = node('li');
    const decisions = { pending: 'Waiting for the team to decide', approved: 'Approved', declined: 'Declined' };
    const status = match.applicationRecorded ? 'Submission recorded' : match.withdrawnAt ? 'Stopped by the customer' : decisions[match.decision];
    row.append(node('h3', match.role + ' · ' + match.company), node('p', [match.location, status].filter(Boolean).join(' · ')));
    if (match.notes) row.append(node('p', 'Candidate-visible note: ' + match.notes));
    const actions = node('div', null, 'portal-actions');
    addLink(actions, 'View job advert', match.url, { external: true, buttonStyle: 'secondary' });
    const submitted = Boolean(match.applicationRecorded);
    if (match.reviewCvId) {
      const cvPath = '/api/staff/candidates/' + encodeURIComponent(match.candidateId) + '/cv/' + encodeURIComponent(match.reviewCvId);
      addLink(actions, 'Download ' + (match.reviewCvFilename || 'tailored CV'), cvPath, { buttonStyle: 'secondary' });
    }
    row.append(actions);
    if (!submitted && match.decision !== 'declined') {
      const upload = node('form', null, 'portal-form');
      const label = node('label', match.reviewCvId ? 'Upload a revised CV for this job' : 'Upload the CV for this job');
      const file = node('input');
      file.type = 'file';
      file.accept = '.pdf,application/pdf';
      file.required = true;
      label.append(file);
      const save = node('button', 'Attach CV for review', 'button secondary');
      save.type = 'submit';
      const feedback = inlineFeedback();
      upload.append(label, save, feedback);
      foldButton(actions, match.reviewCvId ? 'Attach revised CV' : 'Attach CV', upload);
      upload.addEventListener('submit', (event) => {
        event.preventDefault();
        run(upload, feedback, async () => {
          const selected = file.files[0];
          if (!selected || !selected.name.toLowerCase().endsWith('.pdf') || selected.size > 5 * 1024 * 1024) throw new Error('Choose a PDF CV up to 5 MB.');
          await api('/api/staff/matches/' + encodeURIComponent(match.id) + '/cv', {
            method: 'POST', body: selected, headers: { 'content-type': 'application/pdf', 'x-filename': encodeURIComponent(selected.name) },
          });
          await showCandidateChange(match.candidateId, 'CV attached. The team decides the role, and a named person checks the application.');
        });
      });
      row.append(upload);
    }
    if (match.decision === 'approved' && !submitted) {
      const recording = node('form', null, 'portal-form');
      const date = field('submittedOn', 'Date submitted', 'date', new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Dublin' }), 10);
      date.querySelector('input').required = true;
      date.querySelector('input').max = date.querySelector('input').value;
      const save = node('button', 'Record confirmed submission', 'button primary');
      save.type = 'submit';
      const feedback = inlineFeedback();
      recording.append(date, node('p', match.reviewCvFilename ? 'CV used: ' + match.reviewCvFilename : 'No tailored CV attached.'),
        field('evidenceUrl', 'HTTPS confirmation link (optional)', 'url', '', 2048),
        field('notes', 'Notes visible to candidate (optional)', 'textarea', '', 1000),
        field('followUpOn', 'Follow-up date (optional)', 'date', '', 10), save, feedback);
      foldButton(actions, 'Record submission', recording, 'primary');
      recording.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!window.confirm(match.reviewCvFilename ? 'Confirm that this job was submitted using ' + match.reviewCvFilename + '.' : 'Confirm that this job was submitted.')) return;
        run(recording, feedback, async () => {
          const data = Object.fromEntries(new FormData(recording));
          await api('/api/staff/applications', { method: 'POST', data: {
            ...data, matchId: match.id, cvVersionId: match.reviewCvId || '',
          } });
          await showCandidateChange(match.candidateId, 'Submission recorded.');
        });
      });
      row.append(recording);
    }
    return row;
  }), 'No matches added yet.');
}

// A row button that opens a form under the row. The form stays closed until it is needed.
let folds = 0;
function foldButton(actions, text, form, tone = 'secondary') {
  const open = node('button', text, 'button ' + tone);
  open.type = 'button';
  form.hidden = true;
  form.id = 'row-form-' + ++folds;
  open.setAttribute('aria-controls', form.id);
  open.setAttribute('aria-expanded', 'false');
  open.addEventListener('click', () => {
    form.hidden = !form.hidden;
    open.setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) form.querySelector('input, textarea, select')?.focus();
  });
  actions.append(open);
}

function field(name, title, kind, value, maxlength) {
  const label = node('label', title);
  const input = node(kind === 'textarea' ? 'textarea' : 'input');
  input.name = name;
  if (kind !== 'textarea') input.type = kind;
  else input.rows = 3;
  input.maxLength = maxlength;
  input.value = value || '';
  label.append(input);
  return label;
}

function inlineFeedback() {
  const feedback = node('p', null, 'portal-feedback');
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  return feedback;
}

function renderApplications(applications, append = false) {
  const list = byId('staff-applications');
  const rows = applications.map((record) => {
    const row = node('li');
    const editor = node('details');
    editor.append(node('summary', record.role + ' · ' + record.company + ' · ' + (applicationLabels[record.status] || record.status)));
    const form = node('form', null, 'portal-form');
    const statusLabel = node('label', 'Status');
    const select = node('select');
    select.name = 'status';
    for (const [value, title] of Object.entries(applicationLabels)) {
      const opt = node('option', title);
      opt.value = value;
      select.append(opt);
    }
    select.value = record.status;
    statusLabel.append(select);
    const save = node('button', 'Save application update', 'button primary');
    save.type = 'submit';
    const feedback = inlineFeedback();
    form.append(statusLabel, field('notes', 'Notes visible to candidate', 'textarea', record.notes, 1000), field('evidenceUrl', 'HTTPS confirmation link', 'url', record.evidenceUrl, 2048), field('followUpOn', 'Follow-up date', 'date', record.followUpOn, 10), save, feedback);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      run(form, feedback, async () => {
        const data = Object.fromEntries(new FormData(form));
        const result = await api('/api/staff/applications/' + encodeURIComponent(record.id), {
          method: 'PATCH', data: { ...data, previousUpdatedAt: record.updatedAt },
        });
        record.updatedAt = result.application.updatedAt;
        editor.querySelector('summary').textContent = record.role + ' · ' + record.company + ' · ' + applicationLabels[result.application.status];
        tell(feedback, 'Application updated.');
      });
    });
    editor.append(node('p', 'Submitted ' + dateLabel(record.submittedOn) + (record.cvFilename ? ' · CV used: ' + record.cvFilename : ' · CV version not recorded')), form);
    row.append(editor);
    return row;
  });
  if (append) list.append(...rows);
  else showList(list, rows, 'No submissions recorded for this candidate.');
}

const moreStaffApplications = byId('more-staff-applications');
let staffApplicationCursor;

moreStaffApplications.addEventListener('click', async () => {
  const ticket = latestRequest;
  const query = new URLSearchParams({ candidateId: candidateSelect.value, ...staffApplicationCursor });
  moreStaffApplications.disabled = true;
  try {
    const { applications, next } = await api('/api/staff/applications?' + query);
    if (ticket !== latestRequest) return;
    renderApplications(applications, true);
    staffApplicationCursor = next;
    moreStaffApplications.hidden = !next;
  } catch (error) {
    if (ticket === latestRequest) tell(byId('candidate-feedback'), error.message, true);
  } finally { moreStaffApplications.disabled = false; }
});

async function loadActivity() {
  const ticket = ++latestRequest;
  const candidateId = candidateSelect.value;
  byId('candidate-work').hidden = true;
  candidateRefresh.disabled = true;
  if (!candidateId) return false;
  const encoded = encodeURIComponent(candidateId);
  const suffix = '?candidateId=' + encoded;
  try {
    const [details, matches, applications] = await Promise.all([
      api('/api/staff/candidates/' + encoded), api('/api/staff/matches' + suffix), api('/api/staff/applications' + suffix),
    ]);
    if (ticket !== latestRequest) return false;
    renderCandidate(details.candidate);
    renderMatches(matches.matches);
    renderApplications(applications.applications);
    staffApplicationCursor = applications.next;
    moreStaffApplications.hidden = !staffApplicationCursor;
    byId('candidate-work').hidden = false;
    return true;
  } catch (error) {
    if (ticket !== latestRequest) return false;
    throw error;
  } finally {
    if (ticket === latestRequest) candidateRefresh.disabled = false;
  }
}

async function showCandidateChange(candidateId, message) {
  if (candidateSelect.value !== candidateId) return;
  try {
    if (!await loadActivity()) return;
    tell(recordFeedback, message);
    recordFeedback.focus();
  } catch {
    tell(candidateFeedback, message + ' Select Refresh candidate to reload their records.');
    candidateFeedback.focus();
  }
}

candidateRefresh.addEventListener('click', async () => {
  candidateFeedback.hidden = recordFeedback.hidden = true;
  try {
    if (await loadActivity()) tell(candidateFeedback, 'Candidate records refreshed.');
  } catch (error) { tell(candidateFeedback, error.message, true); }
});

// Activity log: newest first, 50 at a time. Each row: what, for whom, tracking ID, who did it, Dublin date and time.
const ACTIVITY_KIND = { customer: 'Customer', staff: 'Team', agent: 'Agent', system: 'System', visitor: 'Website' };
const activityTime = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' });
const activitySearch = byId('activity-search');
const moreActivity = byId('more-activity');
let activityBefore = null;
let activityTicket = 0;
// The search whose rows are on screen. "Show earlier" goes on with it, not with words typed since (QA 23 Dec 2026, G10).
let activityQuery = { q: '', kind: '' };
async function loadAudit(append = false) {
  const ticket = ++activityTicket;
  if (!append) activityQuery = { q: activitySearch.elements.q.value.trim(), kind: activitySearch.elements.kind.value };
  const query = new URLSearchParams(activityQuery);
  if (append && activityBefore) query.set('before', activityBefore);
  const { activity, nextBefore } = await api('/api/staff/activity?' + query);
  // A newer search started while this one loaded (say, Who changed twice): only the newest one shows.
  if (ticket !== activityTicket) return;
  const rows = activity.map((event) => {
    const row = node('li', '', 's-log');
    // What the event was about: the person whose data it is, else the subject id when it is not the actor themself.
    const subject = event.subjectId && !event.subjectId.startsWith('/') && ![event.actorId, event.actorEmail].includes(event.subjectId) ? event.subjectId : '';
    const about = event.candidateEmail || subject;
    const line = node('p');
    const who = [ACTIVITY_KIND[event.kind] || event.kind, event.details?.role ? ROLE_LABEL[event.details.role] || event.details.role : ''];
    line.append(node('code', event.trackingId), ' · ' + [...who, event.actorEmail].filter(Boolean).join(' · ') + ' · ', node('span', activityTime.format(new Date(event.occurredAt))));
    row.append(node('h3', event.action + (about && about !== event.actorEmail ? ' · ' + about : '')), line);
    return row;
  });
  if (append) byId('staff-activity').append(...rows);
  else showList(byId('staff-activity'), rows, 'Nothing recorded for this search.');
  activityBefore = nextBefore;
  moreActivity.hidden = !nextBefore;
}

// The log is read when the Team tab is first opened. A change made on another tab before that has nothing to refresh.
let activityOpened = false;
function refreshAudit(append = false) {
  if (!activityOpened) return Promise.resolve();
  const feedback = byId('activity-feedback');
  feedback.hidden = true;
  const load = loadAudit(append === true);
  const ticket = activityTicket;
  return load.catch((error) => {
    if (ticket !== activityTicket) return; // a newer search is on its way
    tell(feedback, error.message, true);
    if (append === true) return;
    // The rows of an earlier search are no answer to this one, and they stood between the search and this message (QA 23 Dec 2026).
    byId('staff-activity').replaceChildren();
    moreActivity.hidden = true;
  });
}

// A press here that fails: the reason stands under the list and comes into view (QA 23 Dec 2026).
async function readAudit(append = false) {
  await refreshAudit(append);
  const feedback = byId('activity-feedback');
  if (!feedback.hidden) feedback.scrollIntoView({ block: 'nearest' });
}
byId('refresh-staff-activity').addEventListener('click', () => readAudit());
moreActivity.addEventListener('click', () => readAudit(true));
activitySearch.addEventListener('submit', (event) => {
  event.preventDefault();
  readAudit();
});
// Picking whose activity to see shows it at once, as the filters on the other tabs do.
activitySearch.elements.kind.addEventListener('change', () => readAudit());

const inboxFeedback = byId('inbox-feedback');
const moreSupport = byId('more-support');
const refreshSupport = byId('refresh-support');
let inboxCursor;
let inboxLoading = false;

export function supportRow(message) {
  const row = node('li');
  row.append(node('h3', message.email), node('p', dateLabel(message.createdAt)), node('p', message.message));
  const latestReply = node('p');
  const renderLatest = (reply, repliedAt) => {
    latestReply.textContent = reply ? 'Latest reply · ' + dateLabel(repliedAt) + ': ' + reply : 'Awaiting a reply.';
  };
  renderLatest(message.reply, message.repliedAt);
  const form = node('form', null, 'portal-form');
  const reply = field('reply', 'Reply visible to candidate', 'textarea', '', 2000);
  reply.querySelector('textarea').required = true;
  const save = node('button', 'Save reply', 'button primary');
  save.type = 'submit';
  const feedback = inlineFeedback();
  if(message.suggestedReply) {
    const draft=button('Use suggested reply',()=>{
      const input=reply.querySelector('textarea');
      input.value=message.suggestedReply;
      input.focus();
    });
    form.append(node('p',message.reviewKind),draft);
  }
  form.append(reply, save, feedback);

  const history = node('details');
  const replies = node('ul', null, 'portal-list');
  const earlier = button('Load older replies');
  const historyFeedback = inlineFeedback();
  earlier.hidden = true;
  history.append(node('summary', 'Reply history'), replies, earlier, historyFeedback);
  const path = '/api/staff/support/' + encodeURIComponent(message.id);
  let replyCursor;
  let latestReplyRequest = 0;
  async function loadReplies(append = false) {
    if (append && !replyCursor) return;
    const ticket = ++latestReplyRequest;
    const query = append ? '?before=' + encodeURIComponent(replyCursor) : '';
    earlier.disabled = true;
    historyFeedback.hidden = true;
    try {
      const result = await api(path + query);
      if (ticket !== latestReplyRequest) return;
      const items = result.replies.map((entry) => {
        const item = node('li');
        const attribution = [entry.actorEmail, dateLabel(entry.createdAt)].filter(Boolean).join(' · ');
        item.append(node('p', entry.reply), node('p', attribution));
        return item;
      });
      if (append) replies.append(...items);
      else showList(replies, items, 'No replies yet.');
      replyCursor = result.next;
      earlier.hidden = !replyCursor;
      if (append) tell(historyFeedback, items.length ? items.length + ' older replies loaded.' : 'No older replies.');
    } catch (error) {
      if (ticket === latestReplyRequest) tell(historyFeedback, error.message, true);
    } finally { if (ticket === latestReplyRequest) earlier.disabled = false; }
  }
  history.addEventListener('toggle', () => { if (history.open) loadReplies(); });
  earlier.addEventListener('click', () => loadReplies(true));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(form, feedback, async () => {
      const result = await api(path, { method: 'PATCH', data: Object.fromEntries(new FormData(form)) });
      form.reset();
      renderLatest(result.message.reply, result.message.repliedAt);
      tell(feedback, 'Reply saved to the candidate portal.');
      document.dispatchEvent(new CustomEvent('gh:inbox-changed', { detail: 'support' }));
      if (history.open) await loadReplies();
      await refreshAudit();
    });
  });
  row.append(latestReply, form, history);
  return row;
}

async function loadInbox(append = false) {
  if (inboxLoading || (append && !inboxCursor)) return;
  const query = append ? '?' + new URLSearchParams(inboxCursor) : '';
  const list = byId('staff-support');
  inboxLoading = true;
  moreSupport.disabled = refreshSupport.disabled = true;
  inboxFeedback.hidden = true;
  list.setAttribute('aria-busy', 'true');
  try {
    const { messages, next } = await api('/api/staff/support' + query);
    const rows = messages.map(supportRow);
    if (append) {
      list.append(...rows);
      tell(inboxFeedback, rows.length ? rows.length + ' older messages loaded.' : 'No older messages.');
    } else showList(list, rows, 'No support messages yet.');
    inboxCursor = next;
    moreSupport.hidden = !next;
  } catch (error) {
    tell(inboxFeedback, error.message, true);
  } finally {
    list.removeAttribute('aria-busy');
    inboxLoading = false;
    moreSupport.disabled = refreshSupport.disabled = false;
  }
}

moreSupport.addEventListener('click', () => loadInbox(true));
refreshSupport.addEventListener('click', () => loadInbox());

candidateSelect.addEventListener('change', () => {
  candidateFeedback.hidden = recordFeedback.hidden = byId('match-save').hidden = true;
  matchForm.reset();
  loadActivity().catch((error) => tell(candidateFeedback, error.message, true));
});

matchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(matchForm, byId('match-save'), async () => {
    const data = { ...Object.fromEntries(new FormData(matchForm)), candidateId: candidateSelect.value };
    const { match, queue } = await api('/api/staff/matches', { method: 'POST', data });
    if (candidateSelect.value !== data.candidateId) return;
    matchForm.reset();
    await showCandidateChange(data.candidateId, addedText(queue));
    recordFeedback.append(' ');
    addLink(recordFeedback, 'Open it in the Apply queue', '#apply-queue?match=' + encodeURIComponent(match.id));
  });
});

const accessForm = byId('booking-access-form');
const accessFeedback = byId('access-feedback');
const membersList = byId('booking-members');
let accessUpdating = false;

// Team access (owner only; the server checks it too). One row per teammate: role, change role, remove or give back.
async function renderStaffAccess() {
  const { members } = await api('/api/staff/access');
  // People who left stand last.
  showList(membersList, [...members].sort((a, b) => b.enabled - a.enabled).map(({ email, role, enabled, source }) => {
    const row = node('li', '', 's-member');
    const label = ROLE_LABEL[role] || role;
    row.append(node('h3', email), node('p', enabled ? label + (source === 'settings' ? ' · from site settings' : '') : 'No access · was ' + label));
    const actions = node('div', '', 'portal-actions');
    if (enabled) {
      const other = role === 'admin' ? 'bookings' : 'admin';
      actions.append(button('Make ' + ROLE_LABEL[other], () => saveStaffAccess(email, other, true)),
        button('Remove access', async () => {
          if (!window.confirm('Remove all access for ' + email + '?')) return;
          await saveStaffAccess(email, role, false);
        }));
    } else {
      actions.append(button('Give ' + label + ' access back', () => saveStaffAccess(email, role, true)));
    }
    row.append(actions);
    return row;
  }), 'No teammates yet.');
}

// This panel has no Refresh, so a first read that fails can be tried again in its message (QA 23 Dec 2026).
async function openStaffAccess(again = false) {
  try {
    await renderStaffAccess();
    if (!again) return;
    accessFeedback.hidden = true;
    membersList.querySelector('button')?.focus();
  } catch (error) {
    tell(accessFeedback, error.message, true);
    accessFeedback.append(' ', button('Try again', () => openStaffAccess(true)));
    if (again) accessFeedback.focus();
  }
}

async function saveStaffAccess(email, role, enabled) {
  if (accessUpdating) return;
  if (enabled && role === 'admin' && !window.confirm('Give ' + email + ' admin access? They will see every customer’s profile, CVs and applications.')) return;
  accessUpdating = true;
  const controls = [...accessForm.elements, ...membersList.querySelectorAll('button')];
  for (const control of controls) control.disabled = true;
  accessFeedback.hidden = true;
  try {
    const { member } = await api('/api/staff/access', { method: 'PUT', data: { email, role, enabled } });
    accessForm.reset();
    tell(accessFeedback, member.enabled ? ROLE_LABEL[member.role] + ' access for ' + member.email + '.' : 'Access removed for ' + member.email + '.');
    await renderStaffAccess().catch(() => {
      tell(accessFeedback, 'Access was saved. Reload the page to update this list.');
    });
    refreshAudit();
  } catch (error) {
    tell(accessFeedback, error.message, true);
  } finally {
    accessUpdating = false;
    for (const control of controls) control.disabled = false;
    accessFeedback.focus();
  }
}

accessForm.addEventListener('submit', (event) => {
  event.preventDefault();
  saveStaffAccess(accessForm.elements.email.value.trim(), accessForm.elements.role.value, true);
});

async function init() {
  const { user } = await api('/api/session');
  if (!user) {
    byId('staff-signin').hidden = false;
    byId('staff-loading').hidden = true;
    return;
  }
  byId('staff-signout').hidden = false;
  byId('staff-account-wrap').hidden = false;
  document.body.classList.add('c-in');
  // Name for the account pill: the sign-in name, or the email's first part ("deepak.s" becomes "Deepak S").
  const name = user.name && user.name !== user.email ? user.name
    : (user.email || '?').replace(/@.*/, '').split(/[._-]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(' ');
  byId('staff-initials').textContent = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  byId('staff-name').textContent = name;
  byId('staff-account').textContent = name;
  byId('staff-account-email').textContent = user.email;
  if (!user.isStaff) {
    byId('staff-role').textContent = 'No access';
    tell(byId('staff-loading'), 'This account does not have GradHarbour Operations access.');
    return;
  }
  // What this role can use. Presentation only: the server checks the role on every request.
  can = new Set(user.can || []);
  byId('staff-role').textContent = ROLE_LABEL[user.role] || 'Team';
  for (const element of document.querySelectorAll('[data-need]')) element.hidden = !can.has(element.dataset.need);
  byId('staff-workspace').hidden = false;
  byId('staff-loading').hidden = true;
  staffReady({ role: user.role, email: user.email, can: user.can });
  document.dispatchEvent(new CustomEvent('gh:staff-ready', { detail: { role: user.role } }));
  // Who has access and the activity log are only on the Team tab, so they are read when it opens.
  whenViewOpens(byId('access'), () => {
    if (can.has('team')) openStaffAccess();
    if (can.has('audit')) { activityOpened = true; refreshAudit(); }
  });
  if (!can.has('ops')) return;
  loadInbox();
  await loadCandidates();
}

const candidateSearch = byId('candidate-search');
const moreCandidates = byId('more-candidates');
let candidateQuery = '';
let candidateOffset;
let candidateSearchTicket = 0;
let candidateSearchPending = false;

async function loadCandidates(append = false) {
  if (append && (candidateSearchPending || candidateOffset == null)) return;
  const ticket = ++candidateSearchTicket;
  const keyword = append ? candidateQuery : candidateSearch.elements.q.value.trim();
  const query = new URLSearchParams({ q: keyword, offset: append ? candidateOffset : 0 });
  moreCandidates.disabled = candidateSearchPending = true;
  try {
    const { candidates: results, nextOffset } = await api('/api/staff/candidates?' + query);
    if (ticket !== candidateSearchTicket) return;
    const previous = candidateSelect.value;
    if (!append) {
      candidateQuery = keyword;
      candidates = [];
      candidateSelect.options.length = 1;
    }
    const known = new Set(candidates.map(({ id }) => id));
    const newCandidates = results.filter(({ id }) => !known.has(id));
    candidates.push(...newCandidates);
    for (const candidate of newCandidates) {
      const option = node('option', candidate.profile?.name ? candidate.profile.name + ' · ' + candidate.email : candidate.email);
      option.value = candidate.id;
      candidateSelect.append(option);
    }
    candidateSelect.value = candidates.some(({ id }) => id === previous) ? previous : '';
    if (candidateSelect.value !== previous) await loadActivity();
    if (ticket !== candidateSearchTicket) return;
    candidateOffset = nextOffset;
    moreCandidates.hidden = nextOffset === null;
    tell(candidateFeedback, candidates.length ? candidates.length + ' accounts listed.' : 'No accounts match your search.');
  } finally {
    if (ticket === candidateSearchTicket) moreCandidates.disabled = candidateSearchPending = false;
  }
}

candidateSearch.addEventListener('submit', (event) => {
  event.preventDefault();
  run(candidateSearch, candidateFeedback, loadCandidates);
});
moreCandidates.addEventListener('click', () => {
  loadCandidates(true).catch((error) => tell(candidateFeedback, error.message, true));
});
init().catch((error) => {
  const box = can.has('ops') ? candidateFeedback : byId('staff-loading');
  tell(box, error.message, true);
  // A failed first load (connection, timeout) gets a way back without hunting for the browser's reload.
  const again = Object.assign(document.createElement('button'), { type: 'button', className: 'button secondary', textContent: 'Try again' });
  again.addEventListener('click', () => location.reload());
  box.append(' ', again);
});
