import { api, node, button, addLink, byId, tell, run, showList, dateLabel, own, viewing } from './portal-shared.js';
import { badge, monogram, cvScore, refreshOverview, refreshApplications } from './customer-tracker.js';
import { bindSearchPreferences } from './customer-preferences.js';
// A link such as /dashboard#services keeps its place through the log-in, which itself opens Profile: login.js keeps it in this
// browser tab, and it is put back before anything here reads the address (QA 23 Dec 2026, I7).
try {
  const place = sessionStorage.getItem('gh-place');
  sessionStorage.removeItem('gh-place');
  if (place && ['', '#profile'].includes(location.hash)) history.replaceState(null, '', location.pathname + location.search + place);
} catch { /* this browser keeps nothing: Profile opens */ }
// Tell the overview that something it counts has changed (a decision, a CV, the profile), so it reloads quietly.
const changed = () => document.dispatchEvent(new CustomEvent('gh:changed'));

const profileFields = ['name', 'location', 'educationLevel', 'targetRoles', 'skills', 'employmentPreferences'];
const profileForm = byId('profile-form');
const cvForm = byId('cv-form');
const supportForm = byId('support-form');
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
    view.querySelector('h1, h2.c-title')?.focus({ preventScroll: true });
    view.scrollIntoView({ block: 'start' });
  }
}
window.addEventListener('hashchange', () => navigate(!byId('workspace').hidden));

function updateOnboarding() {
  if (!byId('onboarding')) return;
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
  return own('/api/cv/' + encodeURIComponent(id));
}

function displayCV(cv) {
  hasCv = Boolean(cv);
  updateOnboarding();
  const current = byId('cv-current');
  current.toggleAttribute('data-empty', !cv);
  if (!cv) {
    current.replaceChildren(node('p', 'No CV uploaded yet.', 'c-cv-none'));
    return;
  }
  const icon = node('span', 'PDF', 'c-cv-icon');
  icon.setAttribute('aria-hidden', 'true');
  const text = node('div', null, 'c-cv-text');
  text.append(node('p', cv.filename, 'portal-cv-name'), node('p', 'Uploaded ' + dateLabel(cv.createdAt), 'customer-muted'));
  current.replaceChildren(icon, text);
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
      changed();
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
    const row = node('li', null, 'c-cv-row');
    const icon = node('span', null, 'c-cv-icon');
    icon.setAttribute('aria-hidden', 'true');
    const text = node('div', null, 'c-cv-text');
    const meta = node('p', cv.filename + ' · ' + dateLabel(cv.createdAt));
    if (cv.submitted) meta.append(node('span', ' · Used in application', 'c-cv-used'));
    text.append(node('h3', cv.role + ' · ' + cv.company), meta);
    // The CV's score against the job advert, and the advert's keywords it still misses (folded).
    const score = cvScore(cv.atsScore, cv.atsKind);
    if (score) {
      const line = node('p', null, 'c-cv-score');
      line.append(score);
      text.append(line);
    }
    if (cv.atsMissing?.length) {
      const missing = node('details', null, 'c-cv-missing');
      missing.append(node('summary', 'Keywords not in this CV (' + cv.atsMissing.length + ')'), node('p', cv.atsMissing.join(', ')));
      text.append(missing);
    }
    row.append(icon, text);
    addLink(row, 'Download tailored CV', cvPath(cv.id), { buttonStyle: 'secondary' });
    return row;
  }), 'Tailored CVs will appear here when the team attaches them to a role.');
}

// The number of shortlist roles the person can act on (stop or "Not for me"), shown on the Shortlist tab and its rail icon.
// Roles the team is still checking have no button for the person, so they are not counted (QA, 17 Dec 2026).
function shortlistCount(count) {
  for (const link of document.querySelectorAll('.customer-nav a[href="#matches"]')) {
    let badge = link.querySelector('.c-nav-count');
    if (!badge) { badge = node('span', '', 'c-nav-count'); badge.setAttribute('aria-hidden', 'true'); link.append(badge); }
    badge.textContent = count > 9 ? '9+' : String(count);
    badge.hidden = !count;
    if (link.hasAttribute('aria-label')) link.setAttribute('aria-label', 'Job shortlist' + (count ? ', ' + count + ' you can act on' : ''));
    else link.title = count ? count + ' you can act on' : '';
  }
}
// The same rule as the buttons on each shortlist row: "Stop this application" on an approved role not yet applied for,
// "Not for me" on a role Apply Desk has not applied for yet.
function shortlistActionable(match, stoppableIds) {
  if (match.applicationRecorded || match.closedAt) return false;
  return (match.decision === 'approved' && !match.withdrawnAt) || (stoppableIds.has(match.id) && user.canManageAccount !== false);
}

// Roles where our team is waiting for a one-time log-in code from the customer: one labelled box and a Send button each.
// The code goes to the server and nowhere else: it is not kept on the page after it is sent.
function showCodeRequests(requests) {
  const card = byId('code-requests');
  if (!card) return;
  const open = new Set([...document.querySelectorAll('#code-request-list form')].map((form) => form.dataset.match));
  const same = requests.length === open.size && requests.every((request) => open.has(request.matchId));
  card.hidden = !requests.length;
  if (same) return;
  byId('code-request-list').replaceChildren(...requests.map((request) => {
    const form = node('form', null, 'portal-form');
    form.dataset.match = request.matchId;
    form.append(node('p', request.company + (request.role ? ' · ' + request.role : '')));
    const label = node('label', 'Code');
    const input = node('input');
    input.name = 'code';
    input.type = 'text';
    input.required = true;
    input.minLength = 4;
    input.maxLength = 10;
    input.pattern = '[A-Za-z0-9]{4,10}';
    input.autocomplete = 'one-time-code';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    label.append(input);
    const send = node('button', 'Send', 'button primary');
    send.type = 'submit';
    const feedback = node('p', null, 'portal-feedback');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    form.append(label, send, feedback);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      run(form, feedback, async () => {
        await api('/api/me/applydesk/code', { method: 'POST', data: { matchId: request.matchId, code: input.value.trim() } });
        input.value = '';
        tell(feedback, 'Sent. Our team member can see it for 10 minutes.');
      });
    });
    return form;
  }));
}

async function refreshMatches() {
  const { matches, codeRequests, stoppable } = await api('/api/matches');
  const stoppableIds = new Set(Array.isArray(stoppable) ? stoppable : []);
  showCodeRequests(Array.isArray(codeRequests) ? codeRequests : []);
  // A job the employer closed before anyone applied needs nothing from the person, so it is never "to review".
  const pending = matches.filter(({ decision, closedAt }) => decision === 'pending' && !closedAt);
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
  // Only roles before submission live here: waiting for you, then approved and being prepared, then roles the employer
  // closed before we applied (for 14 days, so the person sees why). Submitted roles live in Applications and declined
  // ones are history, so neither is listed again.
  const prepared = matches.filter((match) => match.decision === 'approved' && !match.applicationRecorded && !match.withdrawnAt && !match.closedAt);
  const closed = matches.filter((match) => match.closedAt && !match.applicationRecorded && match.decision !== 'declined'
    && Date.now() - Date.parse(match.closedAt) < 14 * 86400000);
  const recorded = matches.filter((match) => match.applicationRecorded).length;
  const ordered = [...pending, ...prepared, ...closed];
  shortlistCount(ordered.filter((match) => shortlistActionable(match, stoppableIds)).length);
  const pointer = byId('match-recorded');
  if (pointer) {
    pointer.hidden = !recorded;
    const link = node('a', 'See them in Applications');
    link.href = '#applications';
    pointer.replaceChildren(recorded + (recorded === 1 ? ' role has' : ' roles have') + ' been submitted. ', link);
  }
  showList(byId('match-list'), ordered.map((match) => {
    const item = node('li', null, 'tracker-row va-row va-match');
    item.id = 'shortlist-' + match.id;
    item.tabIndex = -1;
    item.dataset.state = match.applicationRecorded ? 'recorded' : match.closedAt ? 'closed' : match.withdrawnAt ? 'withdrawn' : match.decision;
    item.append(monogram(match.company));
    const header = node('div', null, 'tracker-heading');
    const title = node('div');
    title.append(node('h3', match.role), node('p', [match.company, match.location].filter(Boolean).join(' · ')));
    const labels = { approved: 'Being prepared', declined: 'Not chosen', pending: 'Team checking' };
    header.append(title, match.applicationRecorded ? badge('submitted', 'Applied') : match.closedAt ? badge('closed', 'Closed before we applied') :
      badge(match.decision, match.withdrawnAt ? 'Stopped by you' : labels[match.decision]));
    item.append(header);
    if (match.notes) item.append(node('p', match.notes, 'va-note'));
    const actions = node('div', null, 'portal-actions va-links');
    if (match.closedAt && !match.applicationRecorded) {
      // Nothing to decide: the job closed. The tailored CV stays available to the person.
      item.append(node('p', 'The employer closed this job before we could apply. Nothing is needed from you.', 'va-meta'));
      if (match.reviewCvId) addLink(actions, 'Review CV: ' + match.reviewCvFilename, cvPath(match.reviewCvId), { buttonStyle: 'secondary' });
      if (actions.childElementCount) item.append(actions);
      return item;
    }
    if (!match.reviewCvId && match.decision === 'pending') item.append(node('p', 'No tailored CV attached yet.', 'va-meta'));
    const feedback = byId('match-feedback');
    async function decide(decision) {
      for (const control of actions.querySelectorAll('button')) control.disabled = true;
      try {
        await api('/api/matches/' + encodeURIComponent(match.id) + '/decision', {
          method: 'POST', data: { decision, cvVersionId: match.reviewCvId || '' },
        });
        const sync = await Promise.allSettled([refreshMatches(), refreshOverview()]);
        changed();
        tell(feedback, sync.some(({ status }) => status === 'rejected') ?
          'Saved. Refresh the dashboard to see the latest information.' : 'Stopped. We will not apply for this role.');
        feedback.tabIndex = -1;
        feedback.focus();
      } catch (error) {
        tell(feedback, error.message, true);
        refreshMatches().catch(() => {});
      } finally {
        for (const control of actions.querySelectorAll('button')) control.disabled = false;
      }
    }
    if (!match.applicationRecorded && match.decision === 'approved') actions.append(button('Stop this application', () => decide('withdraw')));
    // Apply Desk has not applied yet: the person can close the role here ("Not for me").
    if (stoppableIds.has(match.id) && user.canManageAccount !== false) actions.append(button('Not for me', async () => {
      for (const control of actions.querySelectorAll('button')) control.disabled = true;
      const feedback = byId('match-feedback');
      try {
        await api('/api/me/applydesk/stop', { method: 'POST', data: { matchId: match.id } });
        await Promise.allSettled([refreshMatches(), refreshOverview()]);
        changed();
        tell(feedback, 'Closed. We will not apply for this role.');
      } catch (error) {
        tell(feedback, error.message, true);
        for (const control of actions.querySelectorAll('button')) control.disabled = false;
      }
    }));
    // Our team decides every role: the person only sees that it is being reviewed.
    if (match.decision === 'pending') item.append(node('p', 'Our team is reviewing this role', 'va-meta'));
    if (match.reviewCvId) addLink(actions, 'Review CV: ' + match.reviewCvFilename, cvPath(match.reviewCvId), { buttonStyle: 'secondary' });
    addLink(actions, 'Job advert', match.url, { external: true, buttonStyle: 'secondary' });
    item.append(actions);
    return item;
  }), recorded ? 'No new roles right now. New roles our team finds appear here first.' : 'No roles yet. Add your target roles and skills in Profile so our team can find some.');
  if (document.activeElement?.id === 'matches-title') focusShortlistRole();
}

// Applications use the roles in the confirmed form "Applications on your behalf", not the ones in About you. When the two
// differ, the page says so after a save (QA 23 Dec 2026, I12). Without an answer the save message stays as it is.
async function confirmedRolesNote(targetRoles) {
  const { permission } = await api('/api/application-service').catch(() => ({}));
  if (!permission || permission.mode === 'withdrawn') return '';
  const plain = (roles) => (roles || '').toLowerCase().split(',').map((role) => role.trim()).filter(Boolean).join();
  const confirmed = plain(permission.profile?.roles);
  return confirmed && confirmed !== plain(targetRoles)
    ? ' Applications still use the roles you confirmed in Applications on your behalf. Update them there too.' : '';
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
    const savedText = profileEdits === edit ? 'Profile saved.' : 'Profile saved. Your latest changes are still unsaved.';
    tell(byId('profile-feedback'), savedText);
    changed();
    const note = await confirmedRolesNote(data.targetRoles);
    if (note) tell(byId('profile-feedback'), savedText + note);
  });
});

cvForm.addEventListener('submit', (event) => {
  event.preventDefault();
  run(cvForm, byId('cv-feedback'), async () => {
    const file = byId('cv-upload').files[0];
    if (!file || !file.name.toLowerCase().endsWith('.pdf')) throw new Error('Choose a PDF file.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Choose a PDF no larger than 5 MB.');
    if (hasCv && !window.confirm('Replace your original CV with this PDF?')) return;
    const result = await api('/api/cv', { method: 'POST', headers: { 'content-type': 'application/pdf', 'x-filename': encodeURIComponent(file.name) }, body: file,
      timeout: 120000 });
    cvRequest++;
    displayCV(result.cv);
    cvForm.reset();
    tell(byId('cv-feedback'), 'CV uploaded.');
    changed();
  });
});

function supportRow(message) {
  const item = node('li', null, 'vs-msgs');
  const mine = node('div', null, 'vs-msg is-me');
  mine.append(node('h3', 'Your message · ' + dateLabel(message.createdAt)), node('p', message.message));
  item.append(mine);
  if (message.replyCount > 1) {
    const detail = node('details', null, 'tracker-details vs-msg is-team');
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
    const reply = node('div', null, 'vs-msg is-team');
    reply.append(node('h3', 'GradHarbour reply · ' + dateLabel(message.repliedAt)), node('p', message.reply));
    item.append(reply);
  } else {
    item.append(node('p', 'With the GradHarbour team. Awaiting a reply.', 'vs-wait'));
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
    const sent = await api('/api/support', { method: 'POST', data: { message: supportForm.elements.message.value } });
    supportForm.reset();
    // Say who answers: an automatic answer shows below; anything else went to the team, who reply here.
    tell(byId('support-feedback'), sent && sent.answered ? 'Answered below.'
      : sent && sent.refund ? 'Sent to the GradHarbour team. A founder reviews refund requests and replies here within 5 working days.'
      : 'Sent to the GradHarbour team. We reply here within two working days.');
    await refreshSupport().catch(() => {});
  });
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
    ['tailored CVs', refreshCVs], ['support', refreshSupport],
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

// Says whose dashboard this is and that nothing can be changed, with the way back to this customer in Operations.
function showViewing() {
  const name = user.name === user.email ? user.email : user.name;
  document.title = name + '’s dashboard | GradHarbour';
  document.body.classList.add('is-viewing');
  const back = '/staff#customers?customer=' + encodeURIComponent(viewing);
  byId('staff-link').href = back;
  if (byId('viewing-banner')) return;
  const banner = node('div', null, 'c-viewing');
  banner.id = 'viewing-banner';
  banner.setAttribute('role', 'note');
  const text = node('p');
  text.append(node('strong', name + '’s dashboard'), node('span', 'This is what they see. Nothing can be changed here.'));
  banner.append(text);
  addLink(banner, 'Back to Operations', back, { buttonStyle: 'secondary' });
  byId('main').prepend(banner);
}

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
    // The team's look at this customer's dashboard (viewing): the way back is Operations, and signing out stays there.
    byId('signout').hidden = Boolean(viewing);
    byId('staff-link').hidden = !user.isStaff && !viewing;
    if (viewing) showViewing();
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
