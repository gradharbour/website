// Operations > Settings: the launch checklist and the company details (server/launch.mjs). Owners only.
import { api, byId } from '/portal-shared.js';
import { chip, el, say, whenStaffReady } from '/staff-crm-kit.js';

const launchRoot = byId('launch-checklist');
const companyRoot = byId('company-details');

const GROUPS = [['website', 'Website setup'], ['business', 'Business details']];

function paintLaunch(data) {
  const status = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const summary = el('p', {}, data.ready ? chip('Ready to launch', 'good') : chip('Not ready yet', 'warn'),
    ' ' + data.counts.ok + ' of ' + data.items.length + ' site items are green. Items marked optional do not block launch.');
  const groups = GROUPS.map(([group, title]) => el('div', { class: 'launch-group' },
    el('h3', { text: title }),
    el('ul', { class: 'portal-list launch-list' }, data.items.filter((item) => item.group === group).map((item) =>
      el('li', { class: item.ok ? 'launch-ok' : 'launch-todo' },
        chip(item.ok ? 'Done' : item.required ? 'To do' : 'Optional', item.ok ? 'good' : item.required ? 'bad' : 'muted'),
        el('b', { text: item.label }), el('span', { class: 'launch-detail', text: item.detail }))))));
  const switches = el('div', { class: 'launch-group' },
    el('h3', { text: 'Engine switches' }),
    el('p', { text: 'Shown here only. Turn one on only with a founder\'s written OK in a pull request.' }),
    el('ul', { class: 'portal-list launch-list' }, data.switches.map((item) =>
      el('li', {}, chip(item.on ? 'On' : 'Off', item.on ? 'warn' : 'muted'), el('b', { text: ' ' + item.label })))));
  const outside = el('fieldset', { class: 'crm-fieldset launch-group' },
    el('legend', { text: 'Outside the website: tick when done' }),
    data.outside.map((item) => {
      const box = el('input', { type: 'checkbox' });
      box.checked = item.done;
      box.addEventListener('change', async () => {
        box.disabled = true;
        try { paintLaunch(await api('/api/staff/launch', { method: 'PUT', data: { id: item.id, done: box.checked } })); }
        catch (error) { box.checked = !box.checked; box.disabled = false; say(status, error.message, true); }
      });
      const who = item.done ? ' (' + item.doneBy + ', ' + new Date(item.doneAt).toLocaleDateString('en-IE') + ')' : '';
      return el('label', { class: 'wf-check' }, box, item.label + who);
    }));
  const refresh = el('button', { type: 'button', class: 'button secondary', text: 'Check again', onclick: () => loadLaunch(true) });
  launchRoot.replaceChildren(el('h2', { id: 'launch-title', text: 'Launch checklist' }), summary, refresh, status, ...groups, switches, outside);
}

async function loadLaunch(focus = false) {
  try {
    paintLaunch(await api('/api/staff/launch'));
    if (focus) launchRoot.querySelector('h2')?.focus?.();
  } catch (error) {
    launchRoot.replaceChildren(el('h2', { id: 'launch-title', text: 'Launch checklist' }),
      el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }));
  }
}

const FIELDS = [['legalName', 'Company name', 160], ['croNumber', 'CRO number', 8],
  ['registeredAddress', 'Registered address', 200], ['location', 'Based in', 80]];

function paintCompany({ company, version }) {
  const inputs = Object.fromEntries(FIELDS.map(([key, , max]) => {
    const input = el('input', { name: key, maxlength: max, autocomplete: 'off' });
    input.value = company[key];
    return [key, input];
  }));
  inputs.croNumber.inputMode = 'numeric';
  const status = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const save = el('button', { type: 'submit', class: 'button primary', text: 'Save company details' });
  const form = el('form', { class: 'portal-form' },
    FIELDS.map(([key, label]) => el('label', {}, label, inputs[key])), save, status);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const data = Object.fromEntries(FIELDS.map(([key]) => [key, inputs[key].value]));
      const saved = await api('/api/staff/company', { method: 'PUT', data: { ...data, version } });
      paintCompany(saved);
      say(companyRoot.querySelector('[role="status"]'), 'Saved. The footer and the Terms and Privacy pages show them now.');
      loadLaunch();
    } catch (error) {
      say(status, error.message, true);
      save.disabled = false;
    }
  });
  companyRoot.replaceChildren(el('h2', { text: 'Company details' }),
    el('p', { text: 'Shown in the website footer and on the Terms and Privacy pages. Empty fields are not shown.' }), form);
}

whenStaffReady(async (session) => {
  if (!session.can.has('settings') || !launchRoot || !companyRoot) return;
  launchRoot.hidden = false;
  companyRoot.hidden = false;
  loadLaunch();
  try { paintCompany(await api('/api/staff/company')); }
  catch (error) { companyRoot.replaceChildren(el('h2', { text: 'Company details' }), el('p', { class: 'portal-feedback', 'data-error': '', text: error.message })); }
});
