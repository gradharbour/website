import { api, node, button, addLink, byId, tell, run, showList, dateLabel } from './portal-shared.js';
import { badge, refreshOverview, refreshApplications } from './customer-tracker.js';
import { bindSearchPreferences, renderWeeklyGoal } from './customer-preferences.js';

const profileFields = ['name', 'location', 'educationLevel', 'targetRoles', 'skills', 'employmentPreferences'];
const profileForm = byId('profile-form');
const cvForm = byId('cv-form');
const supportForm = byId('support-form');
const reportForm = byId('report-form');
const views = [...document.querySelectorAll('[data-view]')];
const navigation = [...document.querySelectorAll('.customer-nav a')];
const reloadPreferences = bindSearchPreferences();
let user;
let hasProfile;
let hasCv;
let profileEdits = 0;
let savedProfileEdits = 0;
let profileRequest = 0;
let cvRequest = 0;
let supportRequest = 0;
let supportCursor = null;
let reportRequest = 0;
let refreshPending = false;
let registrationComplete = false;

function currentSection() {
  const name = location.hash.split('?')[0];
  return views.find(({ id }) => '#' + id === name);
}

function focusShortlistRole() {
  if (currentSection()?.id !== 'matches') return false;
  const matchId = new URLSearchParams(location.hash.split('?')[1]).get('role');
  if (!matchId) return false;
  const item = byId('shortlist-' + matchId);
  if (!item) return false;
  item.focus({ preventScroll: true });
  item.scrollIntoView({ block: 'center' });
  return true;
}

function navigate(focus) {
  const section = currentSection();
  if (!section && location.hash === '#main' && focus) return;
  const view = section || views[0];
  for (const candidate of views) candidate.hidden = candidate !== view;
  for (const link of navigation) {
    if (link.hash === '#' + view.id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (focus && section && !focusShortlistRole()) {
    view.querySelector('h1').focus({ preventScroll: true });
    view.scrollIntoView({ block: 'start' });
  }
}
window.addEventListener('hashchange', () => navigate(!byId('workspace').hidden));

function updateOnboarding() {
  byId('onboarding').hidden = hasProfile === undefined || hasCv === undefined || (hasProfile && hasCv);
  byId('onboarding-profile').hidden = hasProfile;
  byId('onboarding-cv').hidden = hasCv;
}

function displayProfile(profile, { loadFields = true, loaded = true } = {}) {
  const displayName = user.name === user.email ? '' : user.name;
  if (loadFields) {
    for (const name of profileFields) {
      profileForm.elements[name].value = profile?.[name] || (name === 'name' ? displayName : '');
    }
  }
  const firstName = (profile?.name || displayName).split(/\s+/)[0];
  byId('portal-title').textContent = firstName ? 'Your job search, ' + firstName : 'Your job search';
  byId('account-name').textContent = profile?.name || displayName || 'Your account';
  if (loaded) hasProfile = Boolean(profile?.targetRoles);
  updateOnboarding();
}

async function refreshProfile() {
  const ticket = ++profileRequest;
  const { profile } = await api('/api/profile');
  if (ticket === profileRequest) displayProfile(profile, { loadFields: profileEdits === savedProfileEdits });
}

async function refreshOriginalCv() {
  const ticket = ++cvRequest;
  const { cv } = await api('/api/cv');
  if (ticket === cvRequest) displayCV(cv);
}

function cvPath(id) {
  return '/api/cv/' + encodeURIComponent(id);
}

function displayCV(cv) {
  hasCv = Boolean(cv);
  updateOnboarding();
  const current = byId('cv-current');
  if (!cv) {
    current.replaceChildren(node('p', 'No CV uploaded yet.'));
    return;
  }
  current.replaceChildren(node('p', cv.filename, 'portal-cv-name'));
  current.append(node('p', 'Uploaded ' + dateLabel(cv.createdAt), 'customer-muted'));
  const actions = node('div', null, 'portal-actions');
  addLink(actions, 'Download CV', cvPath(cv.id), { buttonStyle: 'secondary' });
  const remove = button('Remove CV', async () => {
    if (!window.confirm('Remove this original CV from GradHarbour?')) return;
    remove.disabled = true;
    try {
      await api(cvPath(cv.id), { method: 'DELETE' });
      cvRequest++;
      displayCV(null);
      tell(byId('cv-feedback'), 'Original CV removed.');
    } catch (error) {
      tell(byId('cv-feedback'), error.message, true);
    } finally { remove.disabled = false; }
  });
  actions.append(remove);
  current.append(actions);
}

async function refreshCVs() {
  const { versions } = await api('/api/cv-versions');
  showList(byId('cv-versions'), versions.map((cv) => {
    const row = node('li');
    row.append(node('h3', cv.role + ' · ' + cv.company),
      node('p', cv.filename + ' · ' + dateLabel(cv.createdAt) + (cv.submitted ? ' · Used in application' : '')));
    addLink(row, 'Download tailored CV', cvPath(cv.id), { buttonStyle: 'secondary' });
    return row;
  }), 'Tailored CVs will appear here when the team attaches them to a role.');
}

async function refreshMatches() {
  const { matches } = await api('/api/matches');
  const pending = matches.filter(({ decision }) => decision === 'pending');
  byId('review-queue').hidden = !pending.length;
  const queue = pending.slice(0, 3).map((match) => {
    const row = node('li');
    addLink(row, match.role + ' · ' + match.company, '#matches?role=' + encodeURIComponent(match.id));
    if (match.location) row.append(node('p', match.location));
    return row;
  });
  byId('review-queue-list').replaceChildren(...queue);
  const remaining = pending.length - queue.length;
  const more = byId('review-queue-more');
  more.hidden = remaining === 0;
  if (remaining) more.textContent = remaining + (remaining === 1 ? ' more role in your shortlist.' : ' more roles in your shortlist.');
  showList(byId('match-list'), matches.map((match) => {
    const item = node('li', null, 'tracker-row');
    item.id = 'shortlist-' + match.id;
    item.tabIndex = -1;
    const header = node('div', null, 'tracker-heading');
    const title = node('div');
    title.append(node('h3', match.role), node('p', [match.company, match.location].filter(Boolean).join(' · ')));
    const labels = { approved: 'Approved', declined: 'Declined', pending: 'Ready to review' };
    header.append(title, match.applicationRecorded ? badge('submitted', 'Application recorded') :
      badge(match.decision, match.withdrawnAt ? 'Approval withdrawn' : labels[match.decision]));
    item.append(header);
    if (match.notes) item.append(node('p', match.notes));
    const actions = node('div', null, 'portal-actions');
    addLink(actions, 'Job advert', match.url, { external: true, buttonStyle: 'secondary' });
    if (!match.reviewCvId && match.decision === 'pending') item.append(node('p', 'No tailored CV is attached to this role yet.'));
    if (match.reviewCvId) addLink(actions, 'Review CV: ' + match.reviewCvFilename, cvPath(match.reviewCvId), { buttonStyle: 'secondary' });
    const feedback = byId('match-feedback');
    async function decide(decision) {
      for (const control of actions.querySelectorAll('button')) control.disabled = true;
      try {
        await api('/api/matches/' + encodeURIComponent(match.id) + '/decision', {
          method: 'POST', data: { decision, cvVersionId: match.reviewCvId || '' },
        });
        const sync = await Promise.allSettled([refreshMatches(), refreshOverview(), loadReport(reportForm.elements.week.value)]);
        tell(feedback, sync.some(({ status }) => status === 'rejected') ?
          'Decision saved. Refresh the dashboard to see the latest information.' : 'Your decision was saved.');
        feedback.tabIndex = -1;
        feedback.focus();
      } catch (error) {
        tell(feedback, error.message, true);
        refreshMatches().catch(() => {});
      } finally {
        for (const control of actions.querySelectorAll('button')) control.disabled = false;
      }
    }
    if (!match.applicationRecorded && match.decision === 'approved') actions.append(button('Withdraw approval', () => decide('withdraw')));
    if (match.decision === 'pending' && user.canManageAccount !== false) actions.append(button(match.reviewCvId ? 'Approve role and CV' : 'Approve role', () => decide('approved'), true), button('Decline role', () => decide('declined')));
    if (match.applicationRecorded) addLink(actions, 'View applications', '#applications', { buttonStyle: 'secondary' });
    item.append(actions);
    return item;
  }), 'No roles to review yet. Add your target roles and skills in Profile to get started.');
  if (document.activeElement?.id === 'matches-title') focusShortlistRole();
}

function displayReport(report) {
  const end = new Date(report.weekEnd);
  const lastDay = dateLabel(new Date(end.valueOf() - 86_400_000));
  byId('report-period').textContent = dateLabel(report.weekStart) + ' – ' + lastDay;
  if (!reportForm.elements.week.value) reportForm.elements.week.value = report.currentDate;
  const labels = { matched: 'New matches', approved: 'Approved', declined: 'Declined', withdrawn: 'Withdrawn approvals', submitted: 'Applied' };
  const values = Object.entries(labels).map(([key, title]) => {
    const pair = node('div');
    pair.append(node('dt', title), node('dd', report.counts[key] ?? 0));
    return pair;
  });
  byId('report-counts').replaceChildren(...values);
}

profileForm.addEventListener('input', () => { profileEdits += 1; });
profileForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(profileForm, byId('profile-feedback'), async () => {
    const edit = profileEdits;
    const data = Object.fromEntries(new FormData(profileForm));
    const result = await api('/api/profile', { method: 'PUT', data });
    profileRequest++;
    savedProfileEdits = edit;
    displayProfile(result.profile, { loadFields: profileEdits === edit });
    tell(byId('profile-feedback'), profileEdits === edit ? 'Profile saved.' : 'Profile saved. Your latest changes are still unsaved.');
  });
});

cvForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(cvForm, byId('cv-feedback'), async () => {
    const file = byId('cv-upload').files[0];
    if (!file || !file.name.toLowerCase().endsWith('.pdf')) throw new Error('Choose a PDF file.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Choose a PDF no larger than 5 MB.');
    if (hasCv && !window.confirm('Replace your original CV with this PDF?')) return;
    const result = await api('/api/cv', { method: 'POST', headers: { 'content-type': 'application/pdf', 'x-filename': encodeURIComponent(file.name) }, body: file });
    cvRequest++;
    displayCV(result.cv);
    cvForm.reset();
    tell(byId('cv-feedback'), 'CV uploaded.');
  });
});

function supportRow(message) {
  const item = node('li');
  item.append(node('h3', 'Your message · ' + dateLabel(message.createdAt)), node('p', message.message));
  if (message.replyCount > 1) {
    const detail = node('details', null, 'tracker-details');
    const timeline = node('ol', null, 'support-replies');
    const feedback = node('p', null, 'portal-feedback');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    const more = button('Load more replies', () => loadReplies(true));
    more.hidden = true;
    let requested = false;
    let cursor = null;
    async function loadReplies(append = false) {
      more.disabled = true;
      tell(feedback, 'Loading replies.');
      try {
        const path = '/api/support/' + encodeURIComponent(message.id) + '/replies';
        const { replies, next } = await api(path + (append ? '?after=' + cursor : ''));
        const rows = replies.map(({ reply, createdAt }) => {
          const row = node('li');
          row.append(node('strong', 'GradHarbour · ' + dateLabel(createdAt)), node('p', reply));
          return row;
        });
        if (append) timeline.append(...rows);
        else timeline.replaceChildren(...rows);
        cursor = next;
        more.hidden = next === null;
        feedback.hidden = true;
        if (append && rows[0]) {
          rows[0].tabIndex = -1;
          rows[0].focus();
        }
      } catch (error) {
        requested = false;
        tell(feedback, error.message + ' Close and reopen replies to retry.', true);
      } finally { more.disabled = false; }
    }
    detail.addEventListener('toggle', () => {
      if (!detail.open || requested) return;
      requested = true;
      loadReplies();
    });
    detail.append(node('summary', 'Read ' + message.replyCount + ' replies'), feedback, timeline, more);
    item.append(detail);
  } else if (message.reply) {
    item.append(node('h3', 'GradHarbour reply · ' + dateLabel(message.repliedAt)), node('p', message.reply));
  } else {
    item.append(node('p', 'Awaiting a reply.'));
  }
  return item;
}

async function refreshSupport(append = false) {
  const list = byId('support-history');
  const more = byId('more-support');
  const feedback = byId('support-list-feedback');
  const ticket = ++supportRequest;
  const query = append && supportCursor ? '?' + new URLSearchParams(supportCursor) : '';
  more.disabled = true;
  feedback.hidden = true;
  try {
    const { messages, next } = await api('/api/support' + query);
    if (ticket !== supportRequest) return;
    const rows = messages.map(supportRow);
    if (append) list.append(...rows);
    else showList(list, rows, 'No messages yet.');
    supportCursor = next;
    more.hidden = next === null;
    if (append && rows[0]) {
      rows[0].tabIndex = -1;
      rows[0].focus();
    }
  } catch (error) {
    if (ticket !== supportRequest) return;
    tell(feedback, error.message, true);
    throw error;
  } finally { if (ticket === supportRequest) more.disabled = false; }
}

byId('more-support').addEventListener('click', () => refreshSupport(true).catch(() => {}));

supportForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(supportForm, byId('support-feedback'), async () => {
    await api('/api/support', { method: 'POST', data: { message: supportForm.elements.message.value } });
    supportForm.reset();
    tell(byId('support-feedback'), 'Message saved for GradHarbour support.');
    await refreshSupport().catch(() => {});
  });
});

async function loadReport(week = '') {
  const ticket = ++reportRequest;
  const query = week ? '?week=' + encodeURIComponent(week) : '';
  const { report } = await api('/api/report' + query);
  if (report.currentDate >= report.weekStart && report.currentDate < report.weekEnd) {
    renderWeeklyGoal(report.counts.submitted);
  }
  if (ticket === reportRequest) displayReport(report);
}

reportForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(reportForm, byId('report-feedback'), () => loadReport(reportForm.elements.week.value));
});

const refresh = byId('refresh-dashboard');
const retryDashboard = byId('retry-dashboard');

async function loadDashboard(announce = false) {
  if (refreshPending) return;
  refreshPending = true;
  refresh.disabled = true;
  const notice = byId('workspace-notice');
  notice.hidden = true;
  const tasks = [
    ['profile', refreshProfile], ['original CV', refreshOriginalCv], ['search preferences', reloadPreferences],
    ['overview', refreshOverview], ['applications', refreshApplications], ['shortlist', refreshMatches],
    ['tailored CVs', refreshCVs], ['weekly report', () => loadReport(reportForm.elements.week.value)], ['support', refreshSupport],
  ];
  if (!registrationComplete && user.canManageAccount !== false) tasks.push(['account setup', async () => {
    await api('/api/account', { method: 'POST' });
    registrationComplete = true;
  }]);
  const results = await Promise.allSettled(tasks.map(([, task]) => Promise.resolve().then(() => task())));
  const failed = tasks.filter((_, index) => results[index].status === 'rejected').map(([label]) => label);
  if (failed.length) {
    tell(byId('workspace-feedback'), 'Could not load ' + failed.join(', ') + '. Retry to update those sections.', true);
    retryDashboard.hidden = false;
    notice.hidden = false;
  } else if (announce) {
    tell(byId('workspace-feedback'), 'Dashboard refreshed.');
    retryDashboard.hidden = true;
    notice.hidden = false;
  }
  refreshPending = false;
  refresh.disabled = false;
}

refresh.addEventListener('click', () => loadDashboard(true));
retryDashboard.addEventListener('click', () => loadDashboard(true));

async function init() {
  const loading = byId('loading');
  byId('session-recovery').hidden = true;
  tell(loading, 'Loading your dashboard.');
  try {
    ({ user } = await api('/api/session'));
    if (!user) {
      byId('signin').hidden = false;
      loading.hidden = true;
      return;
    }
    byId('account-email').textContent = user.email;
    byId('profile-account-email').textContent = user.email;
    byId('signout').hidden = false;
    byId('staff-link').hidden = !user.isStaff;
    displayProfile(null, { loaded: false });
    if (user.canManageAccount === false) {
      for (const form of [profileForm, cvForm, supportForm, byId('search-preferences-form')]) {
        for (const control of form.elements) control.disabled = true;
      }
    }
    byId('workspace').hidden = false;
    navigate(Boolean(currentSection()));
    loading.hidden = true;
    loadDashboard();
  } catch (error) {
    tell(loading, error.message, true);
    byId('session-recovery').hidden = false;
  }
}
byId('retry-session').addEventListener('click', init);
init();
