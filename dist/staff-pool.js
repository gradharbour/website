// Operations > Customers > Detail pool (server/customer-pool.mjs, migration 0046). Owners and admins ('ops') only.
// One checked list of a customer's facts: roles with their bullets, projects, skills, credentials, answers, preferences
// and identity. Each fact shows where it came from (CV, onboarding, record, team) and its status. Only confirmed facts go
// into a CV or cover letter; unconfirmed ones wait here for a teammate to Confirm, Edit or Reject. Nothing is deleted.
// "Import onboarding answers" adds the customer's form answers as unconfirmed. Under "Picks per job" the team sees the
// projects, skills and bullets the Apply Desk picked for each job with a one-line reason each, and can swap the projects
// before the CV is built.
import { api, byId } from '/portal-shared.js';
import { chip, el, say, whenStaffReady } from '/staff-crm-kit.js';

const select = byId('candidate-select');
const refresh = byId('refresh-candidate');
const file = byId('customer-file');
let box = null;
let ticket = 0;

const KINDS = [['identity', 'Identity'], ['role', 'Roles and bullets'], ['project', 'Projects'], ['skill', 'Skills'],
  ['credential', 'Certificates, education and awards'], ['answer', 'Standard answers'], ['preference', 'Preferences']];
const STATUS_TONE = { confirmed: 'good', unconfirmed: 'warn', rejected: 'muted' };
const SOURCE = { cv: 'From the CV', onboarding: 'From onboarding', record: 'From the old record', staff: 'Added by the team' };
const LEVELS = ['basic', 'working', 'strong', 'expert'];
const FIELDS = {
  identity: [['field', 'Field', ['name', 'location', 'rightToWork', 'language', 'link', 'email', 'phone']], ['value', 'Value']],
  role: [['title', 'Job title'], ['employer', 'Employer'], ['location', 'Location'], ['start', 'Start'], ['end', 'End']],
  bullet: [['text', 'Bullet'], ['metric', 'Proven number']],
  project: [['name', 'Name'], ['when', 'When'], ['role', 'Their part'], ['summary', 'Summary'], ['skills', 'Skills (commas)'],
    ['metrics', 'Proven numbers (commas)'], ['useFor', 'Use for (commas)'], ['link', 'Proof link']],
  skill: [['name', 'Skill'], ['level', 'Level', LEVELS], ['kind', 'Type', ['hard', 'soft']], ['atsWords', 'Other ATS words (commas)']],
  credential: [['type', 'Type', ['certification', 'education', 'award']], ['name', 'Name'], ['issuer', 'Issuer'], ['year', 'Year']],
  answer: [['key', 'Question key'], ['answer', 'Answer']],
  preference: [['field', 'Field', ['role', 'place', 'salaryFloor', 'noGoEmployer', 'minAts']], ['value', 'Value']],
};
const LISTS = new Set(['skills', 'metrics', 'useFor', 'atsWords']);
const base = () => '/api/staff/candidates/' + encodeURIComponent(select.value) + '/pool';
const when = (value) => (value ? new Date(value).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' }) : '');

function form(kind, data, submitText, onSubmit) {
  const box = el('form', { class: 'portal-form s-pool-form' });
  for (const [name, label, choices] of FIELDS[kind] || []) {
    const raw = data?.[name];
    const value = Array.isArray(raw) ? raw.join(', ') : raw ?? '';
    const input = choices
      ? el('select', { name }, el('option', { value: '', text: '—' }), ...choices.map((choice) => el('option', { value: choice, text: choice, selected: choice === value || null })))
      : el('input', { name, value, maxlength: name === 'summary' || name === 'answer' || name === 'text' ? '1000' : '300', autocomplete: 'off' });
    box.append(el('label', {}, label, input));
  }
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  box.append(el('button', { class: 'button primary', type: 'submit', text: submitText }), feedback);
  box.addEventListener('submit', async (event) => {
    event.preventDefault();
    const out = {};
    for (const [name] of FIELDS[kind] || []) {
      const text = String(box.elements[name].value || '').trim();
      if (LISTS.has(name)) out[name] = text ? text.split(',').map((part) => part.trim()).filter(Boolean) : [];
      else if (text) out[name] = text;
    }
    try { await onSubmit(out); } catch (error) { say(feedback, error.message, true); }
  });
  return box;
}

function describe(item) {
  const d = item.data || {};
  if (item.kind === 'bullet') return d.text + (d.metric ? ' (number: ' + d.metric + ')' : '');
  if (item.kind === 'project') return [d.summary, d.skills?.length ? 'Skills: ' + d.skills.join(', ') : '', d.metrics?.length ? 'Numbers: ' + d.metrics.join(', ') : '',
    d.useFor?.length ? 'Use for: ' + d.useFor.join(', ') : ''].filter(Boolean).join(' · ');
  if (item.kind === 'skill') return [d.level ? 'Level: ' + d.level : 'Level not set', d.kind === 'soft' ? 'soft skill' : ''].filter(Boolean).join(' · ');
  if (item.kind === 'answer') return d.answer || '';
  return '';
}

function itemRow(item, reload) {
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const patch = async (body) => {
    try { await api(base() + '/items/' + encodeURIComponent(item.id), { method: 'PATCH', data: body }); await reload(); }
    catch (error) { say(feedback, error.message, true); }
  };
  const actions = el('div', { class: 'button-row' });
  if (item.status !== 'confirmed') {
    const confirm = el('button', { type: 'button', class: 'button secondary', text: 'Confirm' });
    confirm.addEventListener('click', () => patch({ status: 'confirmed' }));
    actions.append(confirm);
  }
  if (item.status !== 'rejected') {
    const reject = el('button', { type: 'button', class: 'button secondary', text: 'Reject' });
    reject.addEventListener('click', () => { if (window.confirm('Reject "' + item.label + '"? It stays on record but is never used.')) patch({ status: 'rejected' }); });
    actions.append(reject);
  }
  const edit = el('details', { class: 's-fold' }, el('summary', { text: 'Edit' }),
    form(item.kind, item.data, 'Save changes', (data) => patch({ data })));
  const meta = [SOURCE[item.source] || item.source, item.reviewedBy ? 'checked by ' + item.reviewedBy + ' · ' + when(item.reviewedAt) : ''].filter(Boolean).join(' · ');
  return el('li', { class: 's-file-row', 'data-status': item.status },
    el('p', {}, el('strong', { text: item.label }), ' ', chip(item.status === 'unconfirmed' ? 'Not checked' : item.status === 'confirmed' ? 'Confirmed' : 'Rejected', STATUS_TONE[item.status])),
    describe(item) ? el('p', { class: 's-file-meta', text: describe(item) }) : null,
    item.evidence ? el('p', { class: 's-file-meta', text: 'Evidence: ' + item.evidence }) : null,
    el('p', { class: 's-file-meta', text: meta }), actions, edit, feedback);
}

function addForm(reload) {
  const kind = el('select', { name: 'kind', 'aria-label': 'Kind of fact' }, ...Object.keys(FIELDS).filter((k) => k !== 'bullet').map((k) => el('option', { value: k, text: k })));
  const holder = el('div');
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const draw = () => holder.replaceChildren(form(kind.value, {}, 'Add as confirmed', async (data) => {
    await api(base() + '/items', { method: 'POST', data: { kind: kind.value, data, status: 'confirmed' } });
    say(feedback, 'Added.');
    await reload();
  }));
  kind.addEventListener('change', draw);
  draw();
  return el('details', { class: 's-fold' }, el('summary', { text: 'Add a fact the customer confirmed to the team' }), el('label', {}, 'Kind', kind), holder, feedback);
}

function picksPart(pool, reload) {
  const projects = pool.items.filter((i) => i.kind === 'project' && i.status === 'confirmed');
  if (!pool.picks.length) return el('p', { class: 's-file-note', text: 'No picks yet. The Apply Desk sends its picks here when it prepares a job.' });
  return el('ul', { class: 's-file-list' }, ...pool.picks.map((job) => {
    const picks = job.picks || {};
    const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
    const chosen = new Set((job.override?.projects || picks.projects?.map((p) => p.id) || []));
    const boxes = projects.map((p) => el('label', { class: 's-pool-pick' }, el('input', { type: 'checkbox', value: p.id, checked: chosen.has(p.id) || null }), ' ' + p.label));
    const save = el('button', { type: 'button', class: 'button secondary', text: 'Use these projects' });
    save.addEventListener('click', async () => {
      const ids = boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
      if (ids.length > 3) { say(feedback, 'Pick up to 3 projects.', true); return; }
      try { await api(base() + '/picks/' + encodeURIComponent(job.id), { method: 'PUT', data: { projects: ids } }); await reload(); }
      catch (error) { say(feedback, error.message, true); }
    });
    const clear = job.override ? el('button', { type: 'button', class: 'button secondary', text: 'Go back to the Apply Desk picks' }) : null;
    clear?.addEventListener('click', async () => {
      try { await api(base() + '/picks/' + encodeURIComponent(job.id), { method: 'PUT', data: { projects: [] } }); await reload(); }
      catch (error) { say(feedback, error.message, true); }
    });
    const reasons = (list) => el('ul', {}, ...(list || []).map((p) => el('li', {}, el('strong', { text: p.name || p.text || '' }), el('span', { class: 's-file-meta', text: ' — ' + (p.reason || '') }))));
    return el('li', { class: 's-file-row' },
      el('p', {}, el('strong', { text: [job.role, job.company].filter(Boolean).join(' at ') || job.jobUrl }), ' ',
        job.override ? chip('Projects chosen by ' + job.override.by, 'info') : chip('Apply Desk picks', 'muted')),
      el('p', { class: 's-file-meta', text: [picks.family ? 'Role family: ' + picks.family : '', when(job.pickedAt)].filter(Boolean).join(' · ') }),
      el('h5', { text: 'Projects' }), reasons(picks.projects), el('h5', { text: 'Skills' }), reasons(picks.skills), el('h5', { text: 'Bullets' }), reasons(picks.bullets),
      el('details', { class: 's-fold' }, el('summary', { text: 'Swap projects before the CV is built' }), el('div', {}, ...boxes), el('div', { class: 'button-row' }, save, clear)),
      feedback);
  }));
}

function render(pool, reload) {
  const roles = pool.items.filter((i) => i.kind === 'role');
  const bulletsOf = (id) => pool.items.filter((i) => i.kind === 'bullet' && i.parentId === id);
  const counts = pool.counts || {};
  const importButton = el('button', { type: 'button', class: 'button secondary', text: 'Import onboarding answers' });
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  importButton.addEventListener('click', async () => {
    importButton.disabled = true;
    try {
      const done = await api(base() + '/import', { method: 'POST', data: {} });
      say(feedback, done.added ? done.added + ' answers added as not checked.' : 'Nothing new to import.');
      await reload();
    } catch (error) { say(feedback, error.message, true); }
    importButton.disabled = false;
  });
  const groups = KINDS.map(([kind, title]) => {
    const list = pool.items.filter((i) => i.kind === kind);
    if (!list.length) return null;
    const rows = kind === 'role'
      ? roles.flatMap((role) => [itemRow(role, reload), ...bulletsOf(role.id).map((b) => { const row = itemRow(b, reload); row.classList.add('s-pool-bullet'); return row; })])
      : list.map((item) => itemRow(item, reload));
    return el('details', { class: 's-fold', open: list.some((i) => i.status === 'unconfirmed') || null },
      el('summary', {}, el('h5', { text: title + ' (' + list.length + ')' })), el('ul', { class: 's-file-list' }, ...rows));
  });
  box.replaceChildren(
    el('summary', {}, el('h4', { text: 'Detail pool' }),
      el('span', { class: 's-file-sum', text: (counts.confirmed || 0) + ' confirmed · ' + (counts.unconfirmed || 0) + ' not checked · ' + (counts.rejected || 0) + ' rejected' })),
    el('div', { class: 's-file-body' },
      el('p', { class: 's-file-note', text: 'Only confirmed facts go into a CV or cover letter. A number that is not confirmed here is flagged before a CV is sent.' }),
      el('div', { class: 'button-row' }, importButton), feedback, addForm(reload), ...groups,
      el('h5', { text: 'Picks per job' }), picksPart(pool, reload)));
}

async function load() {
  if (!box) return;
  const id = select?.value || '';
  const mine = ++ticket;
  if (!id) { box.hidden = true; return; }
  box.hidden = false;
  try {
    const pool = await api(base());
    if (mine === ticket) render(pool, load);
  } catch (error) {
    if (mine === ticket) box.replaceChildren(el('summary', {}, el('h4', { text: 'Detail pool' })), el('p', { class: 'portal-feedback', 'data-error': '', role: 'status', text: error.message }));
  }
}

whenStaffReady((session) => {
  if (!file || !session.can.has('ops')) return;
  box = el('details', { class: 'portal-item s-fold s-file-sec', id: 'customer-pool', hidden: true });
  file.after(box);
  if (select?.value) load();
});
select?.addEventListener('change', load);
refresh?.addEventListener('click', load);
