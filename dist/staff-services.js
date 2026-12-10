import { api, byId, node, tell, showList, dateLabel, button } from './portal-shared.js';

// Founder-only: customer progress across accounts, and services for the selected candidate.
const feedback = byId('progress-feedback');
const states = { not_started: 'Not started', in_progress: 'In progress', delivered: 'Delivered' };
let candidateId = '';

function permissionText(row) {
  if (!row.permissionType && row.daysLeft === null) return 'Not given';
  return (row.permissionType || 'Type not given') + (row.daysLeft === null ? '' : ' · ' + row.daysLeft + ' days left');
}

const SERVICE_MODE = { active: ['On', 'good'], paused: ['Paused', 'warn'], withdrawn: ['Withdrawn', 'bad'] };

function chip(text, tone) {
  const element = node('span', text, 'd-chip');
  if (tone) element.dataset.tone = tone;
  return element;
}

function plural(count, word) {
  return count + ' ' + word + (count === 1 ? '' : 's');
}

// The customer's LinkedIn profile: a link to open it and a small form to add or change it. A saved link shows to the
// customer in Profile and My services.
function linkedinCell(row) {
  const cell = node('td', null, 'gh-li-cell');
  const who = row.name || row.email;
  const show = () => {
    cell.replaceChildren();
    if (row.linkedin) {
      const open = node('a', 'Open profile', 'd-link');
      Object.assign(open, { href: row.linkedin, target: '_blank', rel: 'noopener noreferrer', title: row.linkedin });
      cell.append(open, ' ');
    }
    const edit = node('button', row.linkedin ? 'Edit' : 'Add link', 'gh-link-button');
    edit.type = 'button';
    edit.setAttribute('aria-label', (row.linkedin ? 'Edit' : 'Add') + ' the LinkedIn link for ' + who);
    edit.addEventListener('click', () => {
      const form = node('form', null, 'gh-li-form');
      const input = node('input');
      // Plain text, not type=url: people type links without https://, and the server adds it.
      Object.assign(input, { type: 'text', inputMode: 'url', autocomplete: 'off', spellcheck: false, name: 'url', value: row.linkedin || '', placeholder: 'linkedin.com/in/…', maxLength: 300 });
      input.setAttribute('aria-label', 'LinkedIn link for ' + who);
      const save = node('button', 'Save', 'button primary');
      save.type = 'submit';
      const cancel = node('button', 'Cancel', 'button secondary');
      cancel.type = 'button';
      cancel.addEventListener('click', () => { show(); cell.querySelector('button')?.focus(); });
      form.append(input, save, cancel);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        save.disabled = true;
        try {
          const result = await api('/api/staff/candidates/' + encodeURIComponent(row.id) + '/linkedin', { method: 'PUT', data: { url: input.value.trim() } });
          row.linkedin = result.linkedin.url;
          show();
          tell(feedback, row.linkedin ? 'LinkedIn link saved for ' + who + '.' : 'LinkedIn link removed for ' + who + '.');
        } catch (error) {
          save.disabled = false;
          tell(feedback, error.message, true);
          input.focus();
        }
      });
      cell.replaceChildren(form);
      input.focus();
    });
    cell.append(edit);
  };
  show();
  return cell;
}

async function loadFounderProgress() {
  const data = await api('/api/staff/progress');
  showList(byId('founder-actions'), data.actions.map((text) => node('li', text)), 'Nothing scheduled for today.');
  byId('founder-customers').replaceChildren(...data.customers.map((row) => {
    const tr = node('tr');
    const who = node('td');
    // The name opens the customer's panel: profile, every job with its CV and score, employer updates and the weekly email.
    const open = node('button', row.name || row.email, 'gh-link-button gh-row-open');
    open.type = 'button';
    open.addEventListener('click', () => document.dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: row.id, email: row.email } })));
    who.append(open, node('br'), node('span', row.email, 'gh-small'));
    const [mode, tone] = SERVICE_MODE[row.serviceMode] || ['Off', 'muted'];
    const service = node('td');
    service.append(chip(mode, tone));
    // Paid services that are live now, each with its expiry date (service-access.mjs).
    for (const item of (row.services || []).slice(0, 3)) service.append(node('br'), node('span', item.label + ' · to ' + dateLabel(item.expiresOn), 'gh-small'));
    if ((row.services || []).length > 3) service.append(node('br'), node('span', '+' + (row.services.length - 3) + ' more', 'gh-small'));
    const week = node('td', row.appliedThisWeek + (row.weeklyGoal ? ' of ' + row.weeklyGoal : '') + ' applied');
    if (row.pendingReview) week.append(node('br'), node('span', row.pendingReview + ' to review', 'gh-small'));
    const total = node('td', row.appliedTotal + ' applied');
    const results = [row.interviews ? plural(row.interviews, 'interview') : '', row.offers ? plural(row.offers, 'offer') : ''].filter(Boolean).join(' · ');
    if (results) total.append(node('br'), node('span', results, 'gh-small'));
    const scores = node('td', [row.atsAverage === null ? '' : 'ATS ' + row.atsAverage + ' of 100', row.matchAverage === null ? '' : 'Match ' + row.matchAverage + '%']
      .filter(Boolean).join(' · ') || 'No tailored CVs');
    const needs = node('td');
    if (row.behind.length) needs.append(node('span', row.behind.join('; ')));
    else needs.append(chip('On track', 'good'));
    needs.append(node('br'), node('span', 'Permission: ' + permissionText(row), 'gh-small'));
    tr.append(who, linkedinCell(row), service, week, total, scores, node('td', row.lastUpdate ? dateLabel(row.lastUpdate) : 'None yet'), needs);
    return tr;
  }));
  tell(feedback, data.behind + ' of ' + data.customers.length + ' customers need attention.');
}

async function loadCandidateServices() {
  const box = byId('candidate-services');
  if (!candidateId) { box.hidden = true; return; }
  box.hidden = false;
  const data = await api('/api/staff/candidates/' + encodeURIComponent(candidateId) + '/progress');
  const days = data.permission.daysLeft;
  const next = data.sessions.find((item) => item.status === 'booked' && item.startsAt > new Date().toISOString());
  byId('candidate-services-summary').textContent = 'Permission (self-declared): ' + (data.permission.type || 'not given')
    + (days === null ? '' : ', ' + days + ' days left') + '. ' + (next ? 'Next session: ' + dateLabel(next.startsAt) + '.' : 'No session booked.');
  byId('candidate-weekly').href = '/api/staff/candidates/' + encodeURIComponent(candidateId) + '/weekly'; byId('candidate-weekly').hidden = false;
  showList(byId('candidate-deliverables'), data.deliverables.map((item) =>
    node('li', item.label + ': ' + states[item.status] + (item.score === null ? '' : ' · score ' + (item.scoreBefore === null ? '' : item.scoreBefore + ' → ') + item.score + ' of 100')
      + (item.note ? ' · ' + item.note : '') + (item.fileUrl ? ' · ' + item.fileUrl : ''))), 'No services yet.');
  showList(byId('candidate-progress'), data.applications.map((item) =>
    node('li', item.role + ' at ' + item.company + ' · ' + (item.stage === 'closed' ? 'closed before we applied' + (item.closedReason ? ' (' + item.closedReason + ')' : '') : item.stage)
      + (item.atsScore === null ? '' : item.atsKind === 'requirements' ? ' · CV match ' + item.atsScore + '%' : ' · ATS score ' + item.atsScore + ' of 100')
      + (item.cvFilename ? ' · CV ' + item.cvFilename : '') + (item.fit ? ' · Apply Desk fit ' + item.fit.score + ' of 100' : '')
      + (item.applicationId && item.coverLetter !== null ? ' · cover letter ' + (item.coverLetter === 1 ? 'sent' : 'not sent') : ''))), 'No shortlisted jobs yet.');
}

byId('deliverable-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = byId('deliverable-feedback');
  if (!candidateId) { tell(message, 'Select a candidate first.', true); return; }
  try {
    await api('/api/staff/candidates/' + encodeURIComponent(candidateId) + '/deliverables', { method: 'PUT', data: {
      service: form.elements.service.value, status: form.elements.status.value, note: form.elements.note.value.trim(), fileUrl: form.elements.fileUrl.value.trim() } });
    tell(message, 'Saved. The customer sees this in My services.');
    await loadCandidateServices();
  } catch (error) {
    tell(message, error.message, true);
  }
});

byId('candidate-select')?.addEventListener('change', (event) => {
  candidateId = event.target.value;
  loadCandidateServices().catch((error) => tell(byId('deliverable-feedback'), error.message, true));
});
byId('refresh-progress')?.addEventListener('click', () => loadFounderProgress().catch((error) => tell(feedback, error.message, true)));
// A link saved in the customer panel (staff-command.js) shows in the table at once.
document.addEventListener('gh:linkedin-saved', () => loadFounderProgress().catch(() => {}));
// So does a service given, changed or removed in the customer panel (staff-access.js).
document.addEventListener('gh:access-changed', () => loadFounderProgress().catch(() => {}));

// Funnel summary for the last 30 days.
const funnelFeedback = byId('funnel-feedback');
async function loadFunnel() {
  const data = await api('/api/staff/funnel');
  byId('funnel-steps').replaceChildren(...data.steps.map((step, index) => {
    const before = index ? data.steps[index - 1].total : 0;
    const tr = node('tr');
    // Leads also come from the CV check, so a step can be bigger than the one before it. A rate over 100% says nothing,
    // so that cell stays empty.
    const rate = index && before ? Math.round(step.total / before * 100) : null;
    tr.append(node('th', step.label), node('td', String(step.total)), node('td', rate !== null && rate <= 100 ? rate + '%' : ''));
    tr.firstChild.scope = 'row';
    return tr;
  }));
  byId('funnel-sources').replaceChildren(...data.sources.map((row) => {
    const tr = node('tr');
    tr.append(node('td', row.source), node('td', String(row.leads)), node('td', String(row.customers)));
    return tr;
  }));
  showList(byId('funnel-followups'), data.followUps.map((row) => node('li', row.reason + ': ' + row.name + ' (' + row.email + ') · ' + dateLabel(row.since))), 'Nobody to follow up today.');
  showList(byId('funnel-calls'), data.callsAwaitingOutcome.map((call) => {
    const item = node('li', (call.kind === 'session' ? 'Session' : 'Intro call') + ' with ' + call.name + ' (' + call.email + ') · ' + dateLabel(call.startsAt) + ' ');
    for (const [status, label] of [['done', 'Showed up'], ['no_show', 'No-show']]) {
      item.append(button(label, async () => {
        try {
          await api('/api/staff/intro-calls/' + encodeURIComponent(call.id), { method: 'PATCH', data: { status } });
          await loadFunnel();
          tell(funnelFeedback, label + ' recorded for ' + call.name + '.');
        } catch (error) { tell(funnelFeedback, error.message, true); }
      }));
    }
    return item;
  }), 'No calls waiting.');
}
byId('refresh-funnel')?.addEventListener('click', () => loadFunnel().catch((error) => tell(funnelFeedback, error.message, true)));

// The panel is founder-only; booking staff get 403 and the panel stays hidden.
fetch('/api/staff/progress', { signal: AbortSignal.timeout(30000), credentials: 'same-origin', cache: 'no-store' }).then((response) => {
  if (!response.ok) return;
  loadFounderProgress().catch((error) => tell(feedback, error.message, true));
  loadFunnel().catch((error) => tell(funnelFeedback, error.message, true));
}).catch(() => {});
