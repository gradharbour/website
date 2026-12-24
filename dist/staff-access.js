import { api, byId, dateLabel } from '/portal-shared.js';

// Service access in Operations: each customer's paid services with the purchase date and the expiry date.
// - The customer's panel (staff-command.js calls accessSection) lists their services. Owners give a service, change its
//   dates or note, and remove access there; admins see the same list without the buttons.
// - The Customers view (#service-access) lists every customer's services: active, ending in 30 days, expired, removed.
// Presentation only: the server checks every request (server/service-access.mjs).

const el = (tag, attrs = {}, ...kids) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') element.className = value; else if (key === 'text') element.textContent = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value); else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...kids.flat().filter((kid) => kid != null && kid !== false));
  return element;
};
const STATE = { active: ['Active', 'good'], ending: ['Ending soon', 'warn'], expired: ['Expired', 'muted'], removed: ['Removed', 'bad'] };
const ENDING_DAYS = 14;
const LENGTHS = [['1 month', 1], ['3 months', 3], ['6 months', 6], ['1 year', 12]];
const VIEWS = [['active', 'Active'], ['ending', 'Ending in 30 days'], ['expired', 'Expired'], ['removed', 'Removed'], ['all', 'All']];
const irishToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

// The same day N months later; 31 January plus one month is the last day of February.
function addMonths(day, months) {
  const [year, month, date] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last))).toISOString().slice(0, 10);
}

let canEdit = false;
const ready = api('/api/session').then(({ user }) => { canEdit = Boolean(user?.can?.includes('service-access')); return user; }).catch(() => null);

const stateOf = (item) => item.state === 'active' && item.daysLeft <= ENDING_DAYS ? 'ending' : item.state;
function timeText(item) {
  if (item.state === 'active') return item.daysLeft === 0 ? 'Ends today' : plural(item.daysLeft, 'day') + ' left';
  return (item.state === 'expired' ? 'Expired ' : 'Removed ') + dateLabel(item.endedOn);
}
function stateChip(item) {
  const [label, tone] = STATE[stateOf(item)];
  return el('span', { class: 'd-chip', 'data-tone': tone, text: label });
}
const changed = (id) => document.dispatchEvent(new CustomEvent('gh:access-changed', { detail: { id } }));

// Two date boxes and the length buttons, shared by the give and change forms. The expiry box never allows a day before
// the purchase date, and the purchase box never allows a day after today.
function dateFields(purchasedOn, expiresOn) {
  const today = irishToday();
  const bought = el('input', { type: 'date', name: 'purchasedOn', required: true, max: today, min: '2020-01-01', value: purchasedOn });
  const expires = el('input', { type: 'date', name: 'expiresOn', required: true, min: purchasedOn || '2020-01-01', max: '2100-12-31', value: expiresOn || '' });
  bought.addEventListener('change', () => { expires.min = bought.value || '2020-01-01'; });
  const lengths = el('div', { class: 's-paid-lengths', role: 'group', 'aria-label': 'Set the expiry date from the purchase date' },
    LENGTHS.map(([label, months]) => el('button', { class: 'button secondary compact', type: 'button', text: label,
      onclick: () => { if (bought.value) { expires.value = addMonths(bought.value, months); expires.min = bought.value; } } })));
  const fields = el('div', { class: 's-paid-dates' }, el('label', {}, 'Purchase date', bought), el('label', {}, 'Expiry date', expires));
  return { bought, expires, lengths, fields };
}

// The customer's services in their panel. `services` and `catalogue` come from GET /api/staff/candidates/:id/services.
export function accessSection(id, services, catalogue) {
  const status = el('p', { class: 'd-sub s-paid-status', role: 'status', 'aria-live': 'polite' });
  const list = el('ul', { class: 'd-rows s-paid-rows' });
  const count = el('span', { class: 'd-sub' });
  const path = (grant) => '/api/staff/candidates/' + encodeURIComponent(id) + '/services' + (grant ? '/' + encodeURIComponent(grant) : '');
  const say = (text, error = false) => { status.textContent = text; status.toggleAttribute('data-error', error); };
  const saved = (result, message) => { services = result.services; paint(); say(message); changed(id); };

  function row(item) {
    const li = el('li', { class: 's-paid-row', 'data-state': stateOf(item) });
    const show = () => {
      const actions = canEdit && item.state !== 'removed' ? el('div', { class: 'd-actions s-paid-actions' },
        el('button', { class: 'button secondary compact', type: 'button', text: item.state === 'expired' ? 'Renew or change dates' : 'Change dates',
          'aria-label': (item.state === 'expired' ? 'Renew or change the dates of ' : 'Change the dates of ') + item.label, onclick: edit }),
        el('button', { class: 'button secondary compact s-paid-remove', type: 'button', text: 'Remove access', 'aria-label': 'Remove ' + item.label + ' access', onclick: confirmRemove })) : null;
      li.replaceChildren(el('div', { class: 'd-row-main' },
        el('div', {}, el('h3', { text: item.label }),
          el('p', { class: 's-paid-facts' }, el('span', { text: 'Bought ' + dateLabel(item.purchasedOn) }), el('span', { text: 'Expires ' + dateLabel(item.expiresOn) }),
            el('b', { text: timeText(item) })),
          item.note ? el('p', { class: 'd-sub', text: 'Team note: ' + item.note }) : null,
          el('p', { class: 'd-sub', text: 'Given by ' + item.grantedBy + ' on ' + dateLabel(item.grantedAt)
            + (item.removedBy ? ' · removed by ' + item.removedBy + ' on ' + dateLabel(item.removedAt) : item.updatedAt !== item.grantedAt ? ' · changed by ' + item.updatedBy + ' on ' + dateLabel(item.updatedAt) : '') })),
        stateChip(item)), ...(actions ? [actions] : []));
    };
    function confirmRemove() {
      const keep = el('button', { class: 'button secondary compact', type: 'button', text: 'Keep it', onclick: () => { show(); li.querySelector('.s-paid-remove')?.focus(); } });
      const remove = el('button', { class: 'button primary compact s-paid-confirm', type: 'button', text: 'Remove now' });
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        try { saved(await api(path(item.id), { method: 'DELETE' }), item.label + ' access removed. The customer sees it as ended today, and agents stop new work it covered.'); }
        catch (error) { remove.disabled = false; say('Not removed: ' + error.message, true); }
      });
      li.querySelector('.s-paid-actions').replaceChildren(el('p', { class: 'd-sub s-paid-ask', text: 'Remove ' + item.label + ' now? Agents stop new work it covers at once. It stays on record.' }), remove, keep);
      remove.focus();
    }
    function edit() {
      const { bought, expires, lengths, fields } = dateFields(item.purchasedOn, item.expiresOn);
      const note = el('input', { type: 'text', name: 'note', maxlength: '300', value: item.note || '' });
      const save = el('button', { class: 'button primary compact', type: 'submit', text: 'Save dates' });
      const form = el('form', { class: 's-paid-form', 'aria-label': 'Change the dates of ' + item.label },
        el('h3', { text: item.label }), fields, lengths, el('label', {}, 'Team note (optional)', note),
        el('div', { class: 'd-actions' }, save, el('button', { class: 'button secondary compact', type: 'button', text: 'Cancel', onclick: () => { show(); li.querySelector('button')?.focus(); } })));
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        save.disabled = true;
        try {
          saved(await api(path(item.id), { method: 'PATCH', data: { purchasedOn: bought.value, expiresOn: expires.value, note: note.value.trim() } }),
            item.label + ' saved: expires ' + dateLabel(expires.value) + '.');
        } catch (error) { save.disabled = false; say('Not saved: ' + error.message, true); expires.focus(); }
      });
      li.replaceChildren(form);
      expires.focus();
    }
    show();
    return li;
  }

  function paint() {
    const active = services.filter((item) => item.state === 'active').length;
    count.textContent = services.length ? plural(active, 'active service') : '';
    list.replaceChildren(...(services.length ? services.map(row) : [el('li', { class: 'd-sub', text: 'No paid services yet.' })]));
  }

  // Owners: give one or more services at once, with the same dates. Purchase date today by default; the expiry date is
  // required. Each service is saved on its own, so one that fails (for example already live) does not stop the rest.
  let give = null;
  if (canEdit) {
    const picks = catalogue.map((item) => el('input', { type: 'checkbox', name: 'service', value: item.service, 'data-label': item.label }));
    const choose = el('fieldset', { class: 's-paid-picks' }, el('legend', { text: 'Services' }),
      ...catalogue.map((item, index) => el('label', { class: 's-paid-pick' }, picks[index], el('span', { text: item.label }))));
    const { bought, expires, lengths, fields } = dateFields(irishToday(), '');
    const note = el('input', { type: 'text', name: 'note', maxlength: '300' });
    const save = el('button', { class: 'button primary compact', type: 'submit', text: 'Give access' });
    const sync = () => {
      const n = picks.filter((box) => box.checked).length;
      save.textContent = n > 1 ? 'Give ' + n + ' services' : 'Give access';
    };
    for (const box of picks) box.addEventListener('change', sync);
    const form = el('form', { class: 's-paid-form' }, choose, fields, lengths, el('label', {}, 'Team note (optional)', note), el('div', { class: 'd-actions' }, save));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const chosen = picks.filter((box) => box.checked);
      if (!chosen.length) { say('Choose at least one service.', true); picks[0]?.focus(); return; }
      save.disabled = true;
      const given = [];
      const failed = [];
      let last = null;
      for (const box of chosen) {
        try {
          last = await api(path(), { method: 'POST', data: { service: box.value, purchasedOn: bought.value, expiresOn: expires.value, note: note.value.trim() } });
          given.push(box.dataset.label);
          box.checked = false;
        } catch (error) { failed.push(box.dataset.label + ' (' + error.message + ')'); }
      }
      if (last) {
        saved(last, (given.length === 1 ? given[0] : given.length + ' services: ' + given.join(', ')) + ' given until ' + dateLabel(expires.value)
          + '. The customer sees ' + (given.length === 1 ? 'it' : 'them') + ' on their dashboard, under Your services.' + (failed.length ? ' Not given: ' + failed.join('; ') + '.' : ''));
      } else {
        say('Not given: ' + failed.join('; ') + '.', true);
      }
      if (!failed.length) {
        form.reset();
        bought.value = irishToday();
        expires.min = bought.value;
        give.open = false;
      }
      sync();
      save.disabled = false;
    });
    give = el('details', { class: 'd-more s-paid-give' }, el('summary', { text: 'Give a service' }), form);
  }
  paint();
  return el('section', { class: 's-paid', 'aria-labelledby': 'access-title-' + id },
    el('div', { class: 's-paid-head' }, el('h3', { id: 'access-title-' + id, text: 'Paid services' }), count),
    el('p', { class: 'd-sub', text: 'Apply Desk agents work for this customer only while a service that covers the work is live.' }),
    list, give, canEdit ? null : el('p', { class: 'd-sub', text: 'Only an owner can give, change or remove access.' }), status);
}

// ---------- Every customer's services, in the Customers view ----------
const box = byId('service-access');
let view = 'active';
async function loadOverview() {
  const data = await api('/api/staff/service-access?view=' + view);
  byId('service-access-views').replaceChildren(...VIEWS.map(([key, label]) => el('button', { class: 'button secondary compact', type: 'button',
    'aria-pressed': String(key === view), text: label + ' · ' + data.counts[key],
    onclick: () => { view = key; loadOverview().then(() => byId('service-access-views').querySelector('[aria-pressed="true"]')?.focus()).catch(fail); } })));
  const rows = data.services.map((item) => el('tr', { 'data-state': stateOf(item) },
    el('td', {}, el('button', { class: 'gh-link-button gh-row-open', type: 'button', text: item.name || item.email,
      onclick: () => document.dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: item.candidateId, email: item.email } })) }),
    item.name ? el('br') : null, item.name ? el('span', { class: 'gh-small', text: item.email }) : null),
    el('td', { text: item.label }), el('td', { text: dateLabel(item.purchasedOn) }), el('td', { text: dateLabel(item.expiresOn) }),
    el('td', {}, stateChip(item), el('br'), el('span', { class: 'gh-small', text: timeText(item) }))));
  byId('service-access-rows').replaceChildren(...(rows.length ? rows
    : [el('tr', {}, el('td', { colspan: '5', class: 'gh-small', text: view === 'all' ? 'No services given yet. Open a customer to give one.' : 'No services in this list.' }))]));
}
function fail(error) {
  const feedback = byId('service-access-feedback');
  if (!feedback) return;
  feedback.textContent = error.message;
  feedback.hidden = false;
}
if (box) {
  ready.then((user) => {
    if (!user?.can?.includes('ops')) return;
    byId('refresh-service-access')?.addEventListener('click', () => loadOverview().catch(fail));
    document.addEventListener('gh:access-changed', () => loadOverview().catch(fail));
    loadOverview().catch(fail);
  });
}

export const accessReady = ready;
