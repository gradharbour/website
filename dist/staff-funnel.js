import { api, byId, node, tell, showList, dateLabel, button, refocus } from './portal-shared.js';
import { firstLoad, whenStaffReady } from '/staff-crm-kit.js';

// The funnel of the last 30 days in Operations > Growth: the steps from a visit to a customer, where leads come from, whom to follow up, and
// the calls that still need an answer.
const funnelFeedback = byId('funnel-feedback');
async function loadFunnel(ask = api) {
  const data = await ask('/api/staff/funnel');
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
    // One answer a call: a second press, or the other button, does nothing while the first is saved (QA 23 Dec 2026).
    const answers = [['done', 'Showed up'], ['no_show', 'No-show']].map(([status, label]) => button(label, async (event) => {
      const pressed = event.currentTarget;
      for (const answer of answers) answer.disabled = true;
      try {
        await api('/api/staff/intro-calls/' + encodeURIComponent(call.id), { method: 'PATCH', data: { status } });
        await loadFunnel();
        tell(funnelFeedback, label + ' recorded for ' + call.name + '.');
      } catch (error) {
        tell(funnelFeedback, error.message, true);
        for (const answer of answers) answer.disabled = false;
      }
      refocus(pressed, funnelFeedback, true); // the row goes with its answer: the message has the keyboard
    }));
    item.append(...answers);
    return item;
  }), 'No calls waiting.');
}
byId('refresh-funnel')?.addEventListener('click', () => loadFunnel().catch((error) => tell(funnelFeedback, error.message, true)));

// The funnel is for owners and admins (the 'ops' permission). Booking staff never ask for it, so their console shows no
// 403 errors (QA 17 Dec H15); it stays hidden, and the server refuses the request anyway. Overview asks the same at the start.
whenStaffReady((staff) => {
  if (staff.can.has('ops')) loadFunnel(firstLoad).catch((error) => tell(funnelFeedback, error.message, true));
});
