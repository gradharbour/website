// The paid services of every customer with their dates, the soonest to end first: the last part of Operations > Customers. It stays closed and
// asks for nothing until somebody opens it. A name opens the Services tab of that customer's window, where an owner gives a service, changes
// its dates or takes it away (staff-customer-services.js). Presentation only: the server checks every request (server/service-access.mjs).
import { api, byId, dateLabel } from '/portal-shared.js';
import { openCustomer, say, whenStaffReady } from '/staff-crm-kit.js';
import { chip, daysText, el } from '/staff-customer-kit.js';
import { whenFree } from '/staff-desk.js';

const VIEWS = [['active', 'Active'], ['ending', 'Ending in 30 days'], ['expired', 'Ended'], ['removed', 'Taken away'], ['all', 'All']];
const box = byId('service-access');
const view = byId('service-access-view');
const feedback = byId('service-access-feedback');
const status = (item) => (item.state === 'active' ? chip(daysText(item), item.daysLeft <= 14 ? 'warn' : 'good') : chip((item.state === 'expired' ? 'Ended ' : 'Taken away ') + dateLabel(item.endedOn), 'muted'));

async function load() {
  const wanted = view.value || 'active';
  const { services, counts } = await api('/api/staff/service-access?view=' + wanted);
  if (wanted !== (view.value || 'active')) return; // another choice is on its way
  view.replaceChildren(...VIEWS.map(([id, label]) => el('option', { value: id, text: label + ' (' + counts[id] + ')' })));
  view.value = wanted;
  const cell = (label, ...kids) => el('td', { 'data-label': label }, ...kids);
  byId('service-access-rows').replaceChildren(...(services.length ? services.map((item) => el('tr', {},
    cell('Customer', el('button', { type: 'button', class: 'gh-link-button gh-row-open cd-name', text: item.name || item.email, onclick: () => openCustomer({ id: item.candidateId, tab: 'services' }) }), item.name ? el('span', { class: 'gh-small', text: item.email }) : null),
    cell('Service', item.label), cell('Bought', dateLabel(item.purchasedOn)), cell('Ends', dateLabel(item.expiresOn)), cell('', status(item)))) : [el('tr', {}, el('td', { colspan: '5', class: 'cd-empty', text: 'No service in this list.' }))]));
  say(feedback, '');
}
const show = () => load().catch((error) => say(feedback, error.message, true));

whenStaffReady((staff) => {
  if (!staff.can.has('ops')) return;
  box.addEventListener('toggle', () => { if (box.open) show(); });
  view.addEventListener('change', show);
  // Once for all customers that changed at the same moment (live.js).
  window.addEventListener('gh:customer-changed', () => { if (box.open) whenFree('service-access', show, box); });
});
