// The tab router must be listening before init() announces the role (gh:staff-ready), however the modules load.
import '/staff-views.js';
import '/staff-agents.js';
import { api, node, button, addLink, byId, tell, run, showList, dateLabel, applicationLabels } from './portal-shared.js';

const candidateSelect = byId('candidate-select');
const matchForm = byId('match-form');
const candidateRefresh = byId('refresh-candidate');
const candidateFeedback = byId('candidate-feedback');
const recordFeedback = byId('record-feedback');
let candidates = [];
let can = new Set();
const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', bookings: 'Bookings' };
let latestRequest = 0;

// Form answers as one labelled grid. Long answers take a full row; very long ones open on request.
function answerList(fields, { list = [], listLabel = '', text = '' } = {}) {
  const facts = node('dl', null, 's-facts');
  const add = (label, value) => {
    const pair = node('div', null, typeof value !== 'string' || value.length > 60 || value.includes('\n') ? 's-wide' : '');
    const answer = node('dd');
    if (typeof value !== 'string') {
      answer.append(value);
    } else if (value.length > 400) {
      const more = node('details');
      more.append(node('summary', 'Show (' + value.length.toLocaleString('en-IE') + ' characters)'), node('div', value));
      answer.append(more);
    } else {
      answer.textContent = value;
    }
    pair.append(node('dt', label), answer);
    facts.append(pair);
  };
  for (const [label, value] of fields) add(label, String(value));
  if (list.length) {
    const items = node('ul');
    for (const entry of list) items.append(node('li', entry));
    add(listLabel, items);
  }
  if (text) add('Message', text);
  return facts;
}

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
    const decisions = { pending: 'Awaiting candidate approval', approved: 'Approved', declined: 'Declined' };
    const status = match.applicationRecorded ? 'Submission recorded' : match.withdrawnAt ? 'Approval withdrawn' : decisions[match.decision];
    row.append(node('h3', match.role + ' · ' + match.company), node('p', [match.location, status].filter(Boolean).join(' · ')));
    if (match.notes) row.append(node('p', 'Candidate-visible note: ' + match.notes));
    const actions = node('div', null, 'portal-actions');
    addLink(actions, 'View job advert', match.url, { external: true, buttonStyle: 'secondary' });
    const submitted = Boolean(match.applicationRecorded);
    if (match.reviewCvId) {
      const cvPath = '/api/staff/candidates/' + encodeURIComponent(match.candidateId) + '/cv/' + encodeURIComponent(match.reviewCvId);
      addLink(actions, 'Download ' + match.reviewCvFilename, cvPath, { buttonStyle: 'secondary' });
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
          await showCandidateChange(match.candidateId, 'CV attached. The candidate can review and approve this version.');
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

const enquiryFilter = byId('enquiry-status');
const earlierEnquiries = byId('more-enquiries');
const enquiryFeedback = byId('enquiry-feedback');
const enquiryRefresh = byId('refresh-enquiries');
const enquiryLabels = { new: 'New', replied: 'Replied', closed: 'Closed' };
let enquiryCursor = null;
let enquiryLoading = false;
let enquiryUpdating = false;
const messagesTab = document.querySelector('#staff-tabs a[href="#messages"]');

// The Messages tab shows how many website messages are still new.
function showWaiting(total) {
  if (!messagesTab || !Number.isInteger(total)) return;
  let badge = messagesTab.querySelector('.s-count');
  if (!badge) messagesTab.append(badge = node('span', null, 's-count'));
  badge.hidden = !total;
  badge.textContent = total > 99 ? '99+' : String(total);
  messagesTab.setAttribute('aria-label', total ? 'Messages, ' + total + ' new' : 'Messages');
}

function enquiryRow(entry) {
  const row = node('li');
  const details = entry.details || { title: 'Message', fields: entry.email ? [['Email', entry.email]] : [], text: entry.message };
  row.append(node('h3', details.title + ' · ' + (entry.name || entry.email || 'Website visitor')));
  row.append(node('p', enquiryLabels[entry.status] + ' · ' + dateLabel(entry.createdAt)));
  if (entry.repliedBy) row.append(node('p','Marked replied by '+entry.repliedBy+(entry.repliedAt?' on '+dateLabel(entry.repliedAt):'')+'.'));
  row.append(answerList(details.fields, { list: details.list || [], listLabel: 'Fixes to email', text: details.text || '' }));
  const actions = node('div', null, 'portal-actions');
  const path = '/api/staff/contact/' + encodeURIComponent(entry.id);
  if (entry.email) {
    const booking = details.type === 'session-request';
    const subject = booking ? 'Your GradHarbour session request' : 'Your GradHarbour enquiry';
    const draft = booking
      ? 'Hi,\n\nThanks for getting in touch. Could you send two times that work for you, along with your time zone? We can then confirm a time and talk through what you want to focus on.\n\nThanks,\nGradHarbour'
      : 'Hi,\n\nThanks for getting in touch with GradHarbour.\n\n\nThanks,\nGradHarbour';
    const address = encodeURIComponent(entry.email).replace('%40', '@');
    if (entry.replyThread) {
      addLink(actions,'Open original Gmail conversation','https://mail.google.com/mail/u/?authuser=gradharbour%40gmail.com#all/'+encodeURIComponent(entry.replyThread),{external:true,buttonStyle:'secondary'});
    } else {
      addLink(actions, 'Reply by email', 'mailto:' + address + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(draft), { buttonStyle: 'secondary' });
    }
  }
  function action(label, changes, confirmation) {
    return button(label, async () => {
      if (enquiryUpdating || enquiryLoading || (confirmation && !window.confirm(confirmation))) return;
      enquiryUpdating = true;
      enquiryFilter.disabled = enquiryRefresh.disabled = earlierEnquiries.disabled = true;
      for (const control of actions.querySelectorAll('button')) control.disabled = true;
      try {
        await api(path, changes);
        if (await refreshEnquiries()) {
          tell(enquiryFeedback, 'Message ' + (changes.method === 'DELETE' ? 'deleted.' : 'updated.'));
          enquiryFeedback.focus();
        }
      } catch (error) {
        tell(enquiryFeedback, error.message, true);
        enquiryFeedback.focus();
      } finally {
        enquiryUpdating = false;
        enquiryFilter.disabled = enquiryRefresh.disabled = earlierEnquiries.disabled = false;
        for (const control of actions.querySelectorAll('button')) control.disabled = false;
      }
    });
  }
  function statusAction(label, status) {
    return action(label, { method: 'PATCH', data: { status, previousStatus: entry.status } });
  }
  if (entry.status === 'new') actions.append(statusAction('Mark replied', 'replied'));
  if (entry.status === 'closed') actions.append(statusAction('Reopen', 'new'));
  else actions.append(statusAction('Close', 'closed'));
  if (can.has('delete')) actions.append(action('Delete message', { method: 'DELETE' }, 'Permanently delete this website message?'));
  row.append(actions);
  return row;
}

async function refreshEnquiries(append = false) {
  if (enquiryLoading || (append && !enquiryCursor)) return false;
  const list = byId('staff-enquiries');
  const query = new URLSearchParams({ status: enquiryFilter.value });
  if (append) for (const [key, value] of Object.entries(enquiryCursor)) query.set(key, value);
  enquiryFeedback.hidden = true;
  enquiryLoading = true;
  list.setAttribute('aria-busy', 'true');
  enquiryFilter.disabled = enquiryRefresh.disabled = earlierEnquiries.disabled = true;
  try {
    const { enquiries, next, waiting } = await api('/api/staff/contact?' + query);
    showWaiting(waiting);
    const rows = enquiries.map(enquiryRow);
    if (append) {
      list.append(...rows);
      tell(enquiryFeedback, rows.length ? rows.length + ' older messages loaded.' : 'No older messages.');
    } else {
      showList(list, rows, 'No website messages in this view.');
    }
    enquiryCursor = next;
    earlierEnquiries.hidden = !next;
    return true;
  } catch (error) {
    if (!append) {
      list.replaceChildren();
      enquiryCursor = null;
      earlierEnquiries.hidden = true;
    }
    tell(enquiryFeedback, error.message, true);
    return false;
  } finally {
    list.removeAttribute('aria-busy');
    enquiryLoading = false;
    enquiryFilter.disabled = enquiryRefresh.disabled = earlierEnquiries.disabled = enquiryUpdating;
  }
}
enquiryFilter.addEventListener('change', () => refreshEnquiries());
enquiryRefresh.addEventListener('click', () => refreshEnquiries());
earlierEnquiries.addEventListener('click', () => refreshEnquiries(true));

// Activity log: newest first, 50 at a time. Each row: what, for whom, tracking ID, who did it, Dublin date and time.
const ACTIVITY_KIND = { customer: 'Customer', staff: 'Team', agent: 'Agent', system: 'System', visitor: 'Website' };
const activityTime = new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' });
const activitySearch = byId('activity-search');
const moreActivity = byId('more-activity');
let activityBefore = null;
async function loadAudit(append = false) {
  const query = new URLSearchParams({ q: activitySearch.elements.q.value.trim(), kind: activitySearch.elements.kind.value });
  if (append && activityBefore) query.set('before', activityBefore);
  const { activity, nextBefore } = await api('/api/staff/activity?' + query);
  const rows = activity.map((event) => {
    const row = node('li', '', 's-log');
    // What the event was about: the person whose data it is, else the subject id when it is not the actor themself.
    const subject = event.subjectId && !event.subjectId.startsWith('/') && ![event.actorId, event.actorEmail].includes(event.subjectId) ? event.subjectId : '';
    const about = event.candidateEmail || subject;
    const line = node('p');
    const who = [ACTIVITY_KIND[event.kind] || event.kind, event.details?.role ? ROLE_LABEL[event.details.role] || event.details.role : ''];
    line.append(node('code', event.trackingId), ' · ' + [...who, event.actorEmail, activityTime.format(new Date(event.occurredAt))].filter(Boolean).join(' · '));
    row.append(node('h3', event.action + (about && about !== event.actorEmail ? ' · ' + about : '')), line);
    return row;
  });
  if (append) byId('staff-activity').append(...rows);
  else showList(byId('staff-activity'), rows, 'Nothing recorded for this search.');
  activityBefore = nextBefore;
  moreActivity.hidden = !nextBefore;
}

function refreshAudit(append = false) {
  const feedback = byId('activity-feedback');
  feedback.hidden = true;
  return loadAudit(append === true).catch((error) => tell(feedback, error.message, true));
}

byId('refresh-staff-activity').addEventListener('click', () => refreshAudit());
moreActivity.addEventListener('click', () => refreshAudit(true));
activitySearch.addEventListener('submit', (event) => {
  event.preventDefault();
  refreshAudit();
});

const inboxFeedback = byId('inbox-feedback');
const moreSupport = byId('more-support');
const refreshSupport = byId('refresh-support');
let inboxCursor;
let inboxLoading = false;

function supportRow(message) {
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
    await api('/api/staff/matches', { method: 'POST', data });
    if (candidateSelect.value !== data.candidateId) return;
    matchForm.reset();
    await showCandidateChange(data.candidateId, 'Job match added.');
  });
});

const accessForm = byId('booking-access-form');
const accessFeedback = byId('access-feedback');
const membersList = byId('booking-members');
let accessUpdating = false;

// Team access (owner only; the server checks it too). One row per teammate: role, change role, remove or give back.
async function renderStaffAccess() {
  const { members } = await api('/api/staff/access');
  showList(membersList, members.map(({ email, role, enabled, source }) => {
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
  document.dispatchEvent(new CustomEvent('gh:staff-ready', { detail: { role: user.role } }));
  if (can.has('bookings')) refreshEnquiries();
  if (can.has('team')) renderStaffAccess().catch((error) => tell(accessFeedback, error.message, true));
  if (can.has('audit')) refreshAudit();
  if (!can.has('ops')) return;
  loadLeads().catch((error) => tell(leadFeedback, error.message, true));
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
const leadFeedback = byId('lead-feedback');
const leadList = byId('staff-leads');
const moreLeads = byId('more-leads');
const leadStates = { new: 'New', contacted: 'Contacted', call_booked: 'Call booked', converted: 'Customer', closed: 'Closed' };
const leadBlockers = { no_replies: 'No replies', sponsorship: 'Sponsorship', resume: 'CV not getting through', no_time: 'No time', other: 'Other' };
const leadServices = { cv: 'CV Rewrite', linkedin: 'LinkedIn Profile Optimisation', 'career-launch-package': 'Career Launch Package', 'application-support': 'Application support' };
let leadOffset = 0;

function leadItem(lead) {
  const item = node('li', null, 'portal-item');
  item.append(node('h3', lead.name + (lead.source === 'cv-check' ? ' · CV check ' + lead.cvScore + '/100' : ' · score ' + lead.score)));
  const facts = [
    ['Email', lead.email], ['Phone', lead.phone], ['Status', leadStates[lead.status] || lead.status],
    ['Country', lead.country === 'IE' ? 'Ireland' : 'United Kingdom'], ['Permission (self-declared)', lead.visaType],
    ['Permission ends', dateLabel(lead.permissionEnd)], ['Graduation', dateLabel(lead.graduationDate)], ['Target role', lead.targetRole],
    ['Biggest blocker', leadBlockers[lead.blocker]], ['Suggested service', leadServices[lead.recommendedService]],
    ['Intro call', lead.callAt ? new Date(lead.callAt).toLocaleString('en-IE', { timeZone: 'Europe/Dublin', dateStyle: 'medium', timeStyle: 'short' }) + ' Irish time' : ''],
    ['Source', [lead.utmSource, lead.utmMedium, lead.utmCampaign].filter(Boolean).join(' / ')], ['Landing page', lead.landingPage],
    ['Marketing emails', lead.marketingOptIn ? 'Opted in' : 'Not opted in'], ['Received', dateLabel(lead.createdAt)],
    ['Quote sent', dateLabel(lead.quoteSentAt)],
  ];
  // A CV check lead never answered the blocker question, so it is not shown for them.
  const answers = facts.filter(([label, value]) => value && !(label === 'Biggest blocker' && lead.source === 'cv-check'));
  item.append(answerList(answers.map(([label, value]) => [label, String(value)]), { list: lead.fixes || [], listLabel: 'Fixes to email' }));
  const actions = node('div', null, 'portal-actions');
  for (const [status, label] of Object.entries(leadStates)) {
    if (status === lead.status) continue;
    actions.append(button('Mark ' + label.toLowerCase(), async () => {
      try {
        await api('/api/staff/leads/' + encodeURIComponent(lead.id), { method: 'PATCH', data: { status, previousStatus: lead.status } });
        await loadLeads();
        tell(leadFeedback, lead.name + ' marked ' + label.toLowerCase() + '.');
      } catch (error) { tell(leadFeedback, error.message, true); }
    }));
  }
  if (!lead.quoteSentAt) {
    actions.append(button('Mark quote sent', async () => {
      try {
        await api('/api/staff/leads/' + encodeURIComponent(lead.id) + '/quote', { method: 'POST', data: {} });
        await loadLeads();
        tell(leadFeedback, 'Quote recorded for ' + lead.name + '. They appear in follow-ups after 3 days.');
      } catch (error) { tell(leadFeedback, error.message, true); }
    }));
  }
  item.append(actions);
  return item;
}

async function loadLeads(append = false) {
  const { leads, nextOffset } = await api('/api/staff/leads?offset=' + (append ? leadOffset : 0));
  const rows = leads.map(leadItem);
  if (append) leadList.append(...rows); else showList(leadList, rows, 'No fit check leads yet.');
  leadOffset = nextOffset ?? 0;
  moreLeads.hidden = nextOffset === null;
}

byId('refresh-leads').addEventListener('click', () => loadLeads().catch((error) => tell(leadFeedback, error.message, true)));
moreLeads.addEventListener('click', () => loadLeads(true).catch((error) => tell(leadFeedback, error.message, true)));
init().catch((error) => tell(can.has('ops') ? candidateFeedback : byId('staff-loading'), error.message, true));
