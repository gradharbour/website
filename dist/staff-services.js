import { api, byId, node, tell, showList, dateLabel, button } from './portal-shared.js';

// Founder-only: customer progress across accounts, and services for the selected candidate.
const feedback = byId('progress-feedback');
const states = { not_started: 'Not started', in_progress: 'In progress', delivered: 'Delivered' };
let candidateId = '';

function permissionText(row) {
  if (!row.permissionType && row.daysLeft === null) return 'Not given';
  return (row.permissionType || 'Type not given') + (row.daysLeft === null ? '' : ' · ' + row.daysLeft + ' days left');
}

async function loadFounderProgress() {
  const data = await api('/api/staff/progress');
  showList(byId('founder-actions'), data.actions.map((text) => node('li', text)), 'Nothing scheduled for today.');
  byId('founder-customers').replaceChildren(...data.customers.map((row) => {
    const tr = node('tr');
    const who = node('td');
    who.append(node('strong', row.name || row.email), node('br'), node('span', row.email, 'gh-small'));
    tr.append(who,
      node('td', row.appliedThisWeek + (row.weeklyGoal ? ' of ' + row.weeklyGoal : '') + ' applied' + (row.pendingReview ? ' · ' + row.pendingReview + ' to review' : '')),
      node('td', [row.atsAverage === null ? '' : 'ATS ' + row.atsAverage + ' of 100', row.matchAverage === null ? '' : 'Match ' + row.matchAverage + '%']
        .filter(Boolean).join(' · ') || 'No tailored CVs'),
      node('td', permissionText(row)),
      node('td', row.behind.length ? row.behind.join('; ') : 'On track'));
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
fetch('/api/staff/progress', { credentials: 'same-origin', cache: 'no-store' }).then((response) => {
  if (!response.ok) return;
  loadFounderProgress().catch((error) => tell(feedback, error.message, true));
  loadFunnel().catch((error) => tell(funnelFeedback, error.message, true));
}).catch(() => {});
