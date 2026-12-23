// Operations > Settings: the launch checklist and the company details (server/launch.mjs). Owners only. Each is a row of the
// Settings list: its title and what is true now, and under it the rest. Both are read when Settings is opened (QA 23 Dec 2026).
import { api, byId, dateLabel, refocus } from '/portal-shared.js';
import { chip, el, say, showAnswer, whenStaffReady, whenViewOpens } from '/staff-crm-kit.js';

const launch = { row: byId('launch-checklist'), line: byId('launch-summary'), body: byId('launch-body') };
const company = { row: byId('company-details'), line: byId('company-summary'), body: byId('company-body') };
const status = () => el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });

// ---------- Launch checklist ----------
// What is still to do comes first. What is done, and the switches nobody changes here, wait in folds. A fold stays as it was
// left when an item is ticked.
const unfolded = new Set();
function fold(name, title, ...content) {
  const box = el('details', { class: 's-fold', open: unfolded.has(name) }, el('summary', { text: title }), ...content);
  box.addEventListener('toggle', () => { if (box.open) unfolded.add(name); else unfolded.delete(name); });
  return box;
}
const siteItem = (item) => el('li', { class: item.ok ? 'launch-ok' : 'launch-todo' },
  item.ok ? null : chip(item.required ? 'To do' : 'Optional', item.required ? 'bad' : 'muted'), el('b', { text: item.label }), el('span', { class: 'launch-detail', text: item.detail }));

function paintLaunch(data) {
  const feedback = status();
  const [done, open] = [data.items.filter((item) => item.ok), data.items.filter((item) => !item.ok).sort((a, b) => Number(b.required) - Number(a.required))];
  const [ticked, waiting] = [data.outside.filter((item) => item.done), data.outside.filter((item) => !item.done)];
  launch.line.replaceChildren(chip(data.ready ? 'Ready to launch' : 'Not ready yet', data.ready ? 'good' : 'warn'),
    ' ' + done.length + ' of ' + data.items.length + ' website items done' + (waiting.length ? ', ' + waiting.length + ' to do outside the website' : ''));
  const tick = (item) => {
    const box = el('input', { type: 'checkbox', checked: item.done });
    box.addEventListener('change', async () => {
      box.disabled = true;
      try {
        paintLaunch(await api('/api/staff/launch', { method: 'PUT', data: { id: item.id, done: box.checked } }));
        // The ticked line moved to the other list: the keyboard goes on at the next one, or at the row itself.
        (launch.body.querySelector('fieldset input') || launch.row.querySelector('summary')).focus();
      } catch (error) { box.checked = !box.checked; box.disabled = false; say(feedback, error.message, true); refocus(box, feedback, true); }
    });
    return el('label', { class: 'crm-check' }, box, el('span', { text: item.label + (item.done ? ' (' + item.doneBy + ', ' + dateLabel(item.doneAt) + ')' : '') }));
  };
  launch.body.replaceChildren(
    open.length ? el('ul', { class: 'portal-list launch-list' }, open.map(siteItem)) : el('p', { text: 'Every website item is done.' }),
    waiting.length ? el('fieldset', { class: 'crm-fieldset' }, el('legend', { text: 'Outside the website: tick when done' }), waiting.map(tick)) : '',
    done.length + ticked.length ? fold('done', 'Done (' + (done.length + ticked.length) + ')', el('ul', { class: 'portal-list launch-list' }, done.map(siteItem)), ...ticked.map(tick)) : '',
    fold('switches', 'Engine switches', el('p', { text: 'Shown here only. Turn one on only with a founder\'s written OK in a pull request.' }),
      el('ul', { class: 'portal-list launch-list' }, data.switches.map((item) => el('li', {}, chip(item.on ? 'On' : 'Off', item.on ? 'warn' : 'muted'), el('b', { text: item.label }))))),
    el('div', { class: 'portal-actions' }, el('button', { type: 'button', class: 'button secondary', text: 'Check again', onclick: () => loadLaunch(true) })), feedback);
}

async function loadLaunch(again = false) {
  const button = again ? launch.body.querySelector('.portal-actions button') : null;
  if (button) button.disabled = true;
  try {
    paintLaunch(await api('/api/staff/launch'));
    if (!again) return;
    const feedback = launch.body.querySelector('.portal-feedback');
    say(feedback, 'Checked again just now.');
    showAnswer(launch.body.querySelector('.portal-actions button'), feedback);
  } catch (error) {
    const feedback = launch.body.querySelector('.portal-feedback');
    if (button) button.disabled = false;
    if (feedback) {
      say(feedback, error.message, true);
      if (button) refocus(button, feedback, true);
      return;
    }
    launch.line.textContent = 'Not loaded.';
    launch.body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }),
      el('div', { class: 'portal-actions' }, el('button', { type: 'button', class: 'button secondary', text: 'Try again', onclick: () => loadLaunch() })));
  }
}

// ---------- Company details ----------
const FIELDS = [['legalName', 'Company name', 160], ['croNumber', 'CRO number', 8],
  ['registeredAddress', 'Registered address', 200], ['location', 'Based in', 80]];
const unsaved = (on) => { company.row.querySelector('.set-edited').hidden = !on; };

function paintCompany({ company: saved, version }) {
  const missing = FIELDS.filter(([key]) => !saved[key]).map(([, label]) => label);
  company.line.textContent = missing.length === FIELDS.length ? 'Nothing filled in yet.'
    : [saved.legalName, saved.croNumber && 'CRO ' + saved.croNumber, saved.location].filter(Boolean).join(', ') + (missing.length ? '. Still empty: ' + missing.join(', ') : '') + '.';
  const inputs = Object.fromEntries(FIELDS.map(([key, , max]) => [key, el('input', { name: key, maxlength: String(max), autocomplete: 'off', value: saved[key],
    inputmode: key === 'croNumber' ? 'numeric' : null })]));
  const feedback = status();
  const save = el('button', { type: 'submit', class: 'button primary', text: 'Save company details' });
  const form = el('form', { class: 'portal-form' }, el('div', { class: 'fields-2' }, FIELDS.map(([key, label]) => el('label', {}, label, inputs[key]))), save, feedback);
  // Someone else saved since these details were read. Reload shows their version, and the message keeps what was typed, to copy from.
  const clash = (text) => {
    say(feedback, text, true);
    feedback.append(' ', el('button', { type: 'button', class: 'button secondary', text: 'Reload', onclick: async (event) => {
      event.currentTarget.disabled = true;
      const typed = FIELDS.map(([key]) => inputs[key].value.trim()).filter(Boolean).join(', ');
      try {
        paintCompany(await api('/api/staff/company'));
        const news = company.body.querySelector('[role="status"]');
        say(news, 'This is the version saved now.' + (typed ? ' You had typed: ' + typed : ''));
        news.focus();
      } catch (error) { clash(error.message); refocus(save, feedback, true); }
    } }));
  };
  form.addEventListener('input', () => unsaved(true));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const data = Object.fromEntries(FIELDS.map(([key]) => [key, inputs[key].value]));
      paintCompany(await api('/api/staff/company', { method: 'PUT', data: { ...data, version } }));
      const news = company.body.querySelector('[role="status"]');
      say(news, 'Saved. The footer and the Terms and Privacy pages show them now.');
      showAnswer(company.body.querySelector('button[type="submit"]'), news);
      loadLaunch();
    } catch (error) {
      if (error.status === 409) clash(error.message); else say(feedback, error.message, true);
      save.disabled = false;
      refocus(save, feedback, true);
    }
  });
  unsaved(false);
  company.body.replaceChildren(el('p', { text: 'Shown in the website footer and on the Terms and Privacy pages. Empty fields are not shown.' }), form);
}
async function loadCompany() {
  try { paintCompany(await api('/api/staff/company')); }
  catch (error) {
    const read = company.body.querySelector('form [role="status"]');
    if (read) return say(read, error.message, true);
    company.line.textContent = 'Not loaded.';
    company.body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': '', text: error.message }),
      el('div', { class: 'portal-actions' }, el('button', { type: 'button', class: 'button secondary', text: 'Try again', onclick: loadCompany })));
  }
}

whenStaffReady((session) => {
  if (!session.can.has('settings') || !launch.row || !company.row) return;
  whenViewOpens(launch.row, () => { loadLaunch(); loadCompany(); });
  // Refresh settings also reads these two again. A company form with typing in it stays as it is.
  byId('refresh-settings')?.addEventListener('click', () => {
    loadLaunch();
    if (company.row.querySelector('.set-edited').hidden) loadCompany();
  });
});
