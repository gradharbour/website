import { api, byId, node, tell, refocus } from './portal-shared.js';

// Customer set-up by the team (server/customer-setup.mjs): set up a new customer from a lead, and fill the selected
// customer's application form, upload their CV and turn their application service on, pause it or withdraw it, on
// their instruction. The form is the customer's own record: their edits show here and these show in their Profile.
const FIELDS = ['name', 'experience', 'skills', 'facts', 'linkedin', 'roles', 'locations', 'industries', 'commute', 'workModes', 'seniority',
  'employmentTypes', 'programmeTypes', 'availability', 'dailyLimit', 'minimumPay', 'authorised', 'sponsorship', 'workRight', 'exclusions', 'answers', 'mail'];
const ACTIONS = { account: 'Account set up', profile: 'Form saved', cv: 'CV uploaded', active: 'Application service turned on',
  paused: 'Applications paused', withdrawn: 'Permission withdrawn' };
const MODES = { active: 'On', paused: 'Paused', withdrawn: 'Withdrawn' };
const CONSENT = 'gradharbour-delegated-v1';
const when = (value) => new Intl.DateTimeFormat('en-IE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Dublin' }).format(new Date(value));

const select = byId('candidate-select');
const fold = byId('setup-service');
const form = byId('setup-form');
const feedback = byId('setup-feedback');
let current = null; // { id, view }
let shownLinkedin = ''; // the LinkedIn link the form was filled with

function path(suffix = '/application-service') {
  return '/api/staff/candidates/' + encodeURIComponent(current.id) + suffix;
}

function instruction() {
  return { channel: form.elements.channel.value, note: form.elements.note.value.trim() };
}

function values() {
  const data = {};
  for (const name of FIELDS) data[name] = form.elements[name].value.trim();
  data.availabilityReplies = form.elements.availabilityReplies.checked;
  // A link saved elsewhere while this form is open is newer than the one shown here: the server keeps it unless this one was changed.
  data.linkedinWas = shownLinkedin;
  if (data.dailyLimit !== '') data.dailyLimit = Number(data.dailyLimit);
  return data;
}

function fill(profile = {}) {
  for (const name of FIELDS) {
    const element = form.elements[name];
    const value = profile[name];
    element.value = value == null ? (name === 'dailyLimit' ? '5' : name === 'mail' ? 'each' : '') : String(value);
  }
  shownLinkedin = form.elements.linkedin.value.trim();
  form.elements.availabilityReplies.checked = profile.availabilityReplies === true;
  for (const name of ['confirmed', 'tailor', 'apply']) form.elements[name].checked = false;
}

function render(keepForm = false) {
  const { view } = current;
  const permission = view.permission;
  const state = view.deletion ? 'The customer asked for their account to be deleted. Their record cannot be changed.'
    : permission ? 'Application service: ' + (MODES[permission.mode] || permission.mode) + ' (since ' + when(permission.updatedAt) + ').'
      : 'Application service: not turned on yet.';
  byId('setup-state').textContent = state + (view.draft ? ' Form saved ' + when(view.draft.updatedAt) + ', not yet confirmed.' : '');
  byId('setup-cv').textContent = view.cv ? 'Current CV: ' + view.cv.filename + ', uploaded ' + when(view.cv.createdAt) + '.' : 'No CV uploaded yet.';
  if (!keepForm) fill(view.draft?.profile || permission?.profile || {});
  for (const id of ['setup-save-draft', 'setup-turn-on', 'setup-pause', 'setup-withdraw', 'setup-cv-upload']) byId(id).disabled = view.deletion;
  byId('setup-pause').disabled ||= !permission || permission.mode !== 'active';
  byId('setup-withdraw').disabled ||= !permission || permission.mode === 'withdrawn';
  const list = byId('setup-history');
  list.replaceChildren(...(view.setups.length ? view.setups.map((row) => {
    const item = node('li');
    const channel = view.channels.find((option) => option.value === row.channel)?.label || row.channel;
    item.append(node('strong', ACTIONS[row.action] || row.action), node('p', 'On the customer’s instruction (' + channel + '), '
      + when(row.at) + ', by ' + row.staffEmail + '.'));
    if (row.note) item.append(node('p', 'Note: ' + row.note));
    return item;
  }) : [node('li', 'Nothing done by the team yet.')]));
}

async function load(id, keepForm = false) {
  current = { id, view: null };
  feedback.hidden = true;
  if (!id) { fold.hidden = true; return; }
  const view = await api('/api/staff/candidates/' + encodeURIComponent(id) + '/application-service');
  if (current?.id !== id) return;
  current.view = view;
  fold.hidden = false;
  render(keepForm);
}

async function act(button, operation, keepForm = false) {
  if (!current?.view || button.disabled) return;
  button.disabled = true;
  feedback.hidden = true;
  let message;
  try { message = await operation(); } catch (error) {
    button.disabled = false;
    tell(feedback, error.message, true);
    feedback.focus();
    return;
  }
  // The new state decides which buttons work (Pause only while on), so reload before enabling anything.
  button.disabled = false;
  await load(current.id, keepForm).catch(() => {});
  tell(feedback, message);
  feedback.focus();
}

byId('setup-save-draft').addEventListener('click', (event) => act(event.currentTarget, async () => {
  const previous = current.view.draft?.updatedAt || '';
  await api(path(), { method: 'PUT', data: { mode: 'draft', previous, ...instruction(), ...values() } });
  return 'Form saved. The customer sees it in Profile.';
}));

byId('setup-turn-on').addEventListener('click', (event) => act(event.currentTarget, async () => {
  if (!current.view.cv) throw new Error('Upload the customer’s CV first.');
  const agreed = ['confirmed', 'tailor', 'apply'].every((name) => form.elements[name].checked);
  if (!agreed) throw new Error('Tick the three things the customer agreed to before turning the service on.');
  await api(path(), { method: 'PUT', data: { mode: 'active', revision: current.view.permission?.revision || 0, cvId: current.view.cv.id,
    consent: CONSENT, confirmed: true, tailor: true, apply: true, ...instruction(), ...values() } });
  return 'Application service turned on. The customer has been emailed.';
}));

for (const [id, mode, done] of [['setup-pause', 'paused', 'Applications paused.'], ['setup-withdraw', 'withdrawn', 'Permission withdrawn.']]) {
  byId(id).addEventListener('click', (event) => act(event.currentTarget, async () => {
    await api(path(), { method: 'PUT', data: { mode, revision: current.view.permission?.revision || 0, ...instruction() } });
    return done + ' The customer has been emailed.';
  }));
}

byId('setup-cv-upload').addEventListener('click', (event) => act(event.currentTarget, async () => {
  const file = form.elements.cvFile.files[0];
  if (!file) throw new Error('Choose the customer’s PDF CV first.');
  await api(path('/cv?channel=' + encodeURIComponent(form.elements.channel.value)), { method: 'POST', body: file,
    headers: { 'content-type': 'application/pdf', 'X-Filename': encodeURIComponent(file.name) } });
  form.elements.cvFile.value = '';
  return 'CV uploaded. The customer sees it in My CVs.';
}, true));

select?.addEventListener('change', () => load(select.value).catch((error) => { fold.hidden = false; tell(feedback, error.message, true); }));

// A new customer: create the account, then find it in the candidate list and open it.
const newForm = byId('setup-new-form');
const newFeedback = byId('setup-new-feedback');
newForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = newForm.querySelector('button[type=submit]');
  if (submit.disabled) return;
  if (!newForm.reportValidity()) return;
  submit.disabled = true;
  newFeedback.hidden = true;
  try {
    const data = Object.fromEntries(new FormData(newForm));
    const result = await api('/api/staff/customers', { method: 'POST', data });
    newForm.reset();
    tell(newFeedback, result.created ? 'Customer set up and emailed. Opening their record…' : 'This email already has an account. Opening it…');
    const search = byId('candidate-search');
    search.elements.q.value = data.email;
    const listed = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if ([...select.options].some((option) => option.value === result.id)) { observer.disconnect(); resolve(); }
      });
      observer.observe(select, { childList: true });
      setTimeout(() => { observer.disconnect(); resolve(); }, 8000);
    });
    search.requestSubmit();
    await listed;
    if ([...select.options].some((option) => option.value === result.id)) {
      select.value = result.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      fold.open = true;
      tell(newFeedback, result.created ? 'Customer set up and emailed. Their record is open below.' : 'This email already has an account. It is open below.');
    }
  } catch (error) {
    tell(newFeedback, error.message, true);
    submit.disabled = false;
    refocus(submit, newFeedback, true);
  } finally {
    submit.disabled = false;
  }
});
