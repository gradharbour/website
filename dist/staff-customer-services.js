// The Services tab of a customer's window (staff-customer-window.js): every paid service in a drop-down of its own with its dates, and the CV,
// LinkedIn, cover letter and interview work with its status. An owner gives a service, changes its dates or takes it away; an admin reads.
// Rules: server/service-access.mjs. The list across customers is staff-access.js.
import { api, dateLabel } from '/portal-shared.js';
import { dublinDay } from '/staff-crm-kit.js';
import { act, chip, daysText, el, facts, fold, labelled, later, meter, miniForm, note, outLink, part, person, plural } from '/staff-customer-kit.js';

const SOON = 14;
const LENGTHS = [['1 month', 1], ['3 months', 3], ['6 months', 6], ['1 year', 12]];
// What the team does under each service (server/agents.mjs says the same for the software).
const COVERS = { 'application-support': 'We find jobs, make a CV and a cover letter for each, and apply.', 'job-search': 'We find jobs and choose the ones that fit.', 'interview-prep': 'Mock interviews and preparation.',
  'cv-rewrite': 'A new base CV.', linkedin: 'A new LinkedIn profile text, scored before and after.', 'career-launch': 'CV rewrite, LinkedIn, cover letters and mock interviews.' };
const WORK_OF = { cv: ['cv-rewrite', 'career-launch'], linkedin: ['linkedin', 'career-launch'], 'cover-letter': ['application-support', 'career-launch'], interview: ['interview-prep', 'career-launch'] };
const STATUS = { not_started: ['Not started', 'muted'], in_progress: ['In progress', 'warn'], delivered: ['Delivered', 'good'] };

// The same day N months later; 31 January plus one month is the last day of February.
export function addMonths(day, months) {
  const [year, month, date] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last))).toISOString().slice(0, 10);
}

export function servicesTab(pane) {
  const deliverables = later(() => pane.ask('progress'), (detail) => work(pane, detail.deliverables), 'the work');
  return [later(() => pane.ask('services'), (data) => paid(pane, data), 'the services'), deliverables];
}

// Two dates and the usual lengths. The end is never before the start, and a service is never bought in the future.
function dates(bought = dublinDay(), ends = '') {
  const from = labelled('Bought on', 'purchasedOn', { kind: 'date', required: true, min: '2020-01-01', max: dublinDay(), value: bought });
  const to = labelled('Ends on', 'expiresOn', { kind: 'date', required: true, min: bought || '2020-01-01', max: '2100-12-31', value: ends });
  const [start, end] = [from.querySelector('input'), to.querySelector('input')];
  start.addEventListener('change', () => { end.min = start.value || '2020-01-01'; });
  return [el('div', { class: 'cd-fields' }, from, to), el('div', { class: 'cd-ws-actions', role: 'group', 'aria-label': 'Length, from the day it was bought' },
    LENGTHS.map(([label, months]) => act(label, () => { if (start.value) { end.value = addMonths(start.value, months); end.min = start.value; } })))];
}

function paid(pane, data) {
  const owner = pane.can.has('service-access');
  const box = part('');
  const show = (answer, open = '') => {
    const live = answer.services.filter((item) => item.state === 'active').length;
    box.replaceChildren(el('div', { class: 'cd-ws-row' }, el('h3', { text: 'Paid services' }), chip(live ? live + ' active' : 'None active', live ? 'good' : 'muted')),
      ...answer.services.map((item) => serviceFold(item, item.id === open)), ...(answer.services.length ? [] : [note('No paid service yet. The team and its software do no new work for this customer until an owner gives one.')]),
      ...[owner ? giveFold(answer.catalogue) : note('Only an owner can give, change or take away a service.')]);
  };
  const saved = (answer, text, open) => { show({ ...answer, catalogue: answer.catalogue || data.catalogue }, open); pane.say(text); pane.changed(); };
  const path = (grant = '') => person(pane.id, 'services' + (grant ? '/' + encodeURIComponent(grant) : ''));

  function serviceFold(item, open) {
    const active = item.state === 'active';
    const total = Math.max(1, Math.round((Date.parse(item.expiresOn) - Date.parse(item.purchasedOn)) / 86400000) + 1);
    const place = el('div');
    const show2 = (form) => { place.replaceChildren(form); form.querySelector('input, button')?.focus(); };
    const change = act(item.state === 'expired' ? 'Renew or change dates' : 'Change dates', () => show2(miniForm('Change the dates of ' + item.label, [...dates(item.purchasedOn, item.expiresOn), labelled('Note for the team', 'note', { maxlength: '300', value: item.note })], 'Save dates', async (form) => {
      const sent = Object.fromEntries(new FormData(form));
      saved(await api(path(item.id), { method: 'PATCH', data: { ...sent, note: sent.note.trim() } }), item.label + ' now ends on ' + dateLabel(sent.expiresOn) + '.', item.id);
    }, { onCancel: () => { place.replaceChildren(); change.focus(); } })), { 'aria-label': (item.state === 'expired' ? 'Renew or change the dates of ' : 'Change the dates of ') + item.label });
    const remove = act('Take away', async () => {
      if (!window.confirm('Take ' + item.label + ' away from ' + (pane.row.name || pane.row.email) + ' today? New work it covers stops at once. It stays on record.')) return;
      remove.disabled = true;
      try { saved(await api(path(item.id), { method: 'DELETE' }), item.label + ' ended today. The customer sees that on their dashboard.', item.id); }
      catch (error) { remove.disabled = false; pane.say('Not taken away: ' + error.message, true); }
    }, { 'aria-label': 'Take ' + item.label + ' away' });
    return fold(item.label, active ? chip(daysText(item), item.daysLeft <= SOON ? 'warn' : 'good') : chip(item.state === 'expired' ? 'Ended ' + dateLabel(item.endedOn) : 'Taken away ' + dateLabel(item.endedOn), 'muted'), () => [
      note(COVERS[item.service] || ''), active ? meter((item.daysLeft + 1) / total, 'Time left of ' + item.label, item.daysLeft <= SOON ? 'warn' : '') : null,
      facts([['Bought', dateLabel(item.purchasedOn)], ['Ends', dateLabel(item.expiresOn)], ['Team note', item.note], ['Given by', item.grantedBy + ' on ' + dateLabel(item.grantedAt)],
        ['Taken away by', item.removedBy ? item.removedBy + ' on ' + dateLabel(item.removedAt) : ''], ['Changed by', !item.removedBy && item.updatedAt !== item.grantedAt ? item.updatedBy + ' on ' + dateLabel(item.updatedAt) : '']]),
      owner && item.state !== 'removed' ? el('div', { class: 'cd-ws-actions' }, change, active ? remove : null) : null, place], { open });
  }

  // One or more at once, with the same dates. Each is saved on its own, so one that is active already does not stop the others.
  const giveFold = (catalogue) => fold('Give a service', '', () => miniForm('Give a service', [
    el('fieldset', { class: 'cd-picks' }, el('legend', { text: 'Services' }), catalogue.map((item) => el('label', {}, el('input', { type: 'checkbox', name: 'service', value: item.service }), el('span', { text: item.label })))),
    ...dates(), labelled('Note for the team', 'note', { maxlength: '300' })], 'Give', async (form) => {
    const picks = [...form.querySelectorAll('input[name="service"]:checked')];
    if (!picks.length) throw new Error('Choose at least one service.');
    const { purchasedOn, expiresOn } = Object.fromEntries(new FormData(form));
    const [given, failed] = [[], []];
    let answer = null;
    for (const pick of picks) {
      const label = catalogue.find((item) => item.service === pick.value).label;
      try { answer = await api(path(), { method: 'POST', data: { service: pick.value, purchasedOn, expiresOn, note: form.elements.note.value.trim() } }); given.push(label); pick.checked = false; }
      catch (error) { failed.push(label + ' (' + error.message + ')'); }
    }
    const not = failed.length ? 'Not given: ' + failed.join('; ') + '.' : '';
    if (!answer) throw new Error(not);
    saved(answer, given.join(', ') + ' given until ' + dateLabel(expiresOn) + '. The customer sees ' + (given.length === 1 ? 'it' : 'them') + ' under Your services.' + (not ? ' ' + not : ''));
  }));
  show(data);
  return box;
}

// ---------- CV, LinkedIn, cover letter and interview work ----------
function work(pane, items) {
  const live = new Set((pane.row.services || []).map((item) => item.service));
  const rows = items.map((item) => {
    const bought = WORK_OF[item.service]?.some((service) => live.has(service));
    const score = Number.isFinite(item.score) ? (Number.isFinite(item.scoreBefore) ? item.scoreBefore + ' → ' : '') + item.score + ' of 100' : '';
    return fold(item.label, el('span', { class: 'cd-ws-inline' }, bought ? null : el('small', { text: 'not bought' }), chip(...STATUS[item.status])), () => [
      facts([['Score', score], ['Updated', item.updatedAt ? dateLabel(item.updatedAt) : ''], ['File', item.fileUrl ? outLink(item.fileUrl, 'Open') : '']]),
      miniForm(item.label, el('div', { class: 'cd-fields' }, labelled('Status', 'status', { options: Object.entries(STATUS).map(([id, [label]]) => [id, label]), value: item.status }),
        labelled('Link to the file (https)', 'fileUrl', { kind: 'url', maxlength: '500', value: item.fileUrl }), labelled('Note for the customer', 'note', { kind: 'textarea', rows: '2', maxlength: '1000', value: item.note, wide: true })), 'Save', async (form) => {
        const sent = Object.fromEntries(new FormData(form));
        await api(person(pane.id, 'deliverables'), { method: 'PUT', data: { service: item.service, status: sent.status, note: sent.note.trim(), fileUrl: sent.fileUrl.trim() } });
        const detail = await pane.again('progress');
        pane.changed();
        pane.say(item.label + ': ' + STATUS[sent.status][0].toLowerCase() + '. The customer sees it under Your services.');
        box.replaceWith(work(pane, detail.deliverables));
      })]);
  });
  const done = items.filter((item) => item.status === 'delivered').length;
  const box = part('', el('div', { class: 'cd-ws-row' }, el('h3', { text: 'CV, LinkedIn and interview work' }), chip(done ? plural(done, 'piece') + ' delivered' : 'Nothing delivered yet', done ? 'good' : 'muted')), rows);
  return box;
}
