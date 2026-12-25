// The Account tab of a customer's window (staff-customer-window.js): the job accounts the team keeps for this customer, how they log in to
// GradHarbour and whether something is wrong there, the history of their applications setting, and every recorded step.
// A saved password can be written and, on purpose, shown for half a minute; each time somebody looks is on record
// (server/applydesk-connections.mjs, server/applydesk-vault.mjs). Data: /connections, /file and /timeline of the customer.
import { api } from '/portal-shared.js';
import { ACCOUNT_TROUBLE } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { act, chip, copyButton, drop, el, facts, fold, labelled, later, line, miniForm, note, part, person, plural, shortList, when, words } from '/staff-customer-kit.js';

const METHOD = { google: 'Google', password: 'Email and password', email: 'Emailed code', platform: 'Hosting log-in' };
const KIND = { customer: 'Customer', staff: 'Team', agent: 'Software', system: 'System', visitor: 'Website' };
const GROUPS = [['all', 'Every step'], ['account', 'Log-in and security'], ['customer', 'Customer'], ['team', 'Team'], ['agent', 'Software'], ['system', 'System'], ['website', 'Website']];
const ALERT = new Set(['Wrong password entered', 'Sign-in paused after wrong passwords', 'Emailed code locked after wrong tries']);
const regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const where = (details) => [details?.method ? METHOD[details.method] || details.method : '', details?.country ? regions?.of(details.country) || details.country : '', details?.device].filter(Boolean).join(' · ');

export function accountTab(pane) {
  return [
    later(() => pane.ask('connections'), (data) => connections(pane, data), 'the job accounts'),
    later(() => pane.ask('file'), (file) => [logins(file), switches(file)], 'the log-ins'),
    timeline(pane),
  ];
}

// ---------- Job accounts ----------
const STATUS = { connected: ['Ready', 'good'], 'needs-attention': ['Needs attention', 'warn'], 'not-set-up': ['Not set up', 'muted'] };
function connections(pane, data) {
  const box = part('Job accounts');
  const show = (answer) => box.replaceChildren(el('div', { class: 'cd-ws-row' }, el('h3', { text: 'Job accounts' }), summary(answer.connections)),
    note(answer.vaultReady ? 'The accounts our team uses for this customer. A password can be written here; showing it is on record.' : 'The place for passwords is not set up yet, so nothing can be saved here.'),
    el('ul', { class: 'cd-cv-list' }, answer.connections.map((item) => account(item, answer.vaultReady))),
    ...(answer.links.length ? [el('h4', { text: 'Open links to collect a password' }), el('ul', { class: 'cd-cv-list' }, answer.links.map(openLink))] : []),
    ...(answer.vaultReady ? [other()] : []));
  const load = async (text = '') => { show(await pane.again('connections')); if (text) pane.say(text); };
  const summary = (list) => {
    const count = (status) => list.filter((item) => item.status === status).length;
    return count('needs-attention') ? chip(plural(count('needs-attention'), 'account') + ' to look at', 'warn') : chip(count('connected') ? count('connected') + ' ready' : 'None ready', count('connected') ? 'good' : 'muted');
  };
  // Tells what went wrong under the tabs; the button works again.
  const run = (button, work) => async () => { button().disabled = true; try { await work(); } catch (error) { pane.say(error.message, true); } if (button().isConnected) button().disabled = false; };
  const of = (item) => (item.site === 'other' ? { site: 'other', host: item.host } : { site: item.site });
  const path = (rest) => person(pane.id, rest);

  function account(item, vault) {
    const place = el('div', { class: 'cd-cv-form' });
    const opens = (form) => { place.replaceChildren(form); form.querySelector('input')?.focus(); };
    const shut = () => { place.replaceChildren(); row.querySelector('button')?.focus(); };
    const saved = item.accountId ? 'portal-accounts/' + encodeURIComponent(item.accountId) : '';
    const buttons = [];
    if (vault && item.site !== 'job-email') {
      const entry = { class: item.accountId ? 'cd-pop-item' : 'button secondary compact' };
      const change = act(item.accountId ? 'Change' : 'Add', () => opens(passwordForm(item.label, [], of(item), item.loginEmail, item.label + ' saved.', shut)), { ...entry, 'aria-label': (item.accountId ? 'Change ' : 'Add ') + item.label });
      const link = act('Link for the customer', run(() => link, async () => {
        const made = await api(path('collect-links'), { method: 'POST', data: of(item) });
        place.replaceChildren(el('div', { class: 'cd-secret', role: 'status' }, note('A link where the customer types the password of ' + made.link.label + ' in. It works once, until ' + when(made.link.expiresAt) + ', and is not shown again.'), el('code', { text: made.url }), copyButton('Copy link', made.url)));
      }), { ...entry, 'aria-label': 'Make a link where the customer types the password of ' + item.label });
      if (!item.accountId) buttons.push(change, link);
      else {
        const reveal = act('Show password', run(() => reveal, async () => {
          const { password } = await api(path(saved + '/reveal'), { method: 'POST', data: {} });
          const shown = el('p', { class: 'cd-secret', role: 'status' }, el('code', { text: password }), copyButton('Copy', password), el('small', { text: 'Hidden again in 30 seconds.' }));
          place.replaceChildren(shown);
          setTimeout(() => shown.remove(), 30000);
        }), { 'aria-label': 'Show the password of ' + item.label });
        const attention = item.status === 'needs-attention'
          ? act('It works again', run(() => attention, () => api(path(saved + '/attention'), { method: 'POST', data: { needsAttention: false } }).then(() => load(item.label + ' is ready again.'))), entry)
          : act('Something is wrong', () => opens(miniForm('What is wrong with ' + item.label, pick('What is wrong', 'reason', { choices: ACCOUNT_TROUBLE, own: true, maxlength: '200', required: true }), 'Save', async (form) => {
            await api(path(saved + '/attention'), { method: 'POST', data: { needsAttention: true, reason: form.elements.reason.value.trim() } });
            await load(item.label + ' marked.');
          }, { onCancel: shut })), entry);
        const remove = act('Remove', run(() => remove, async () => {
          if (!window.confirm('Remove the ' + item.label + ' log-in of this customer? The saved password is deleted.')) return;
          await api(path(saved), { method: 'DELETE' });
          await load(item.label + ' removed.');
        }), { ...entry, 'aria-label': 'Remove ' + item.label });
        buttons.push(reveal, drop('More', [change, attention, link, remove], { name: 'More for ' + item.label }));
      }
    }
    const row = line(item.label, [[item.loginEmail, item.lastUsedAt ? 'used ' + when(item.lastUsedAt) : ''].filter(Boolean).join(' · '), item.attentionReason, item.receivedAt ? 'From the customer, ' + when(item.receivedAt) : '',
      item.lastRevealedBy ? 'Password shown to ' + item.lastRevealedBy + ', ' + when(item.lastRevealedAt) : '', item.site === 'job-email' && item.status !== 'connected' ? 'The customer connects it on their dashboard, under Details, logged in to their job Gmail.' : ''], chip(...(STATUS[item.status] || STATUS['not-set-up'])));
    row.setAttribute('data-site', item.site);
    if (buttons.length) row.append(el('div', { class: 'cd-ws-actions' }, buttons));
    row.append(place);
    return row;
  }

  function passwordForm(title, before, data, email, done, onCancel) {
    return miniForm(title, el('div', { class: 'cd-fields' }, before, labelled('Log-in email', 'loginEmail', { kind: 'email', maxlength: '254', required: true, value: email || '' }),
      labelled('Password', 'password', { kind: 'password', minlength: '8', maxlength: '200', required: true, autocomplete: 'new-password' })), 'Save', async (form) => {
      const { loginEmail, password, host } = form.elements;
      await api(path('portal-accounts'), { method: 'PUT', data: { ...data, ...(host ? { host: host.value.trim() } : {}), loginEmail: loginEmail.value.trim(), password: password.value } });
      password.value = '';
      await load(done);
    }, { onCancel });
  }
  const other = () => fold('Add another website', '', () => passwordForm('Another website', labelled('Website, only its name', 'host', { maxlength: '200', required: true, spellcheck: 'false', autocapitalize: 'off' }), { site: 'other' }, '', 'Saved.', null));
  function openLink(link) {
    const cancel = act('Cancel link', run(() => cancel, () => api(path('collect-links/' + encodeURIComponent(link.id)), { method: 'DELETE' }).then(() => load('Link cancelled.'))), { 'aria-label': 'Cancel the link for ' + link.label });
    return line(link.label, 'Made by ' + link.createdBy + ', ' + when(link.createdAt) + ' · works until ' + when(link.expiresAt), cancel);
  }
  show(data);
  return box;
}

// ---------- Log-ins ----------
function logins({ account, customer }) {
  const wrong = account.wrongPasswords;
  return fold('How they log in', wrong?.pausedUntil ? chip('Paused', 'bad') : account.lastSignIn ? 'Last ' + when(account.lastSignIn.at) : 'Not yet', () => [
    facts([['With', account.methods.map((method) => METHOD[method] || method).join(', ') || 'Not recorded yet'], ['Last log-in', account.lastSignIn ? [when(account.lastSignIn.at), where(account.lastSignIn)].filter(Boolean).join(' · ') : 'None recorded'],
      ['Last 30 days', plural(account.signIns30Days, 'log-in')], ['Password', account.password ? 'Set ' + when(account.password.setAt) + (account.password.changedAt !== account.password.setAt ? ' · changed ' + when(account.password.changedAt) : '') : ''],
      ['Wrong passwords', wrong ? wrong.count + ' · last ' + when(wrong.lastAt) + (wrong.pausedUntil ? ' · paused until ' + when(wrong.pausedUntil) : '') : '', 'warn'], ['Account opened', when(customer.joinedAt)]]),
    account.sessions.length ? [el('h4', { text: 'Logged in now' }), shortList(account.sessions.map((item) => line(METHOD[item.method] || item.method, 'Since ' + when(item.startedAt) + ' · until ' + when(item.expiresAt))), '', 3)] : null,
    account.codes.length ? [el('h4', { text: 'Codes emailed in the last 24 hours' }), shortList(account.codes.map((item) => line(item.purpose === 'reset' ? 'To set a new password' : 'For a new account', 'Sent ' + when(item.sentAt),
      chip(...(item.live ? ['Works', 'info'] : item.wrongTries >= 5 ? ['Locked', 'bad'] : ['Expired', 'muted'])))), '', 3)] : null].flat(), { open: Boolean(wrong?.pausedUntil) });
}

function switches({ service }) {
  if (!service.history.length) return null;
  const WORD = { active: 'Applications on', paused: 'Paused', withdrawn: 'Stopped' };
  return fold('Applications on and off', plural(service.history.length, 'change'), () => shortList(service.history.map((item) => line(WORD[item.mode] || words(item.mode), when(item.at))), '', 5));
}

// ---------- Every recorded step ----------
function timeline(pane) {
  const list = el('ol', { class: 'cd-timeline' });
  const said = el('p', { class: 'cd-ws-sub', role: 'status' });
  const older = act('Older steps', () => load(true), { hidden: true });
  const select = el('select', { onchange: () => load() }, GROUPS.map(([value, text]) => el('option', { value, text })));
  let before = '';
  let turn = 0;
  const step = (item) => el('li', { 'data-alert': ALERT.has(item.action) ? 'true' : null }, el('div', { class: 'cd-cv-main' }, el('strong', { text: item.action }),
    el('span', { class: 'cd-ws-sub', text: [item.kind === 'customer' ? 'Customer' : [KIND[item.kind] || item.kind, item.actorEmail].filter(Boolean).join(' '), where(item.details), item.trackingId].filter(Boolean).join(' · ') })), el('time', { datetime: item.occurredAt, text: when(item.occurredAt) }));
  async function load(more = false) {
    const mine = ++turn;
    said.textContent = 'Loading…';
    try {
      const data = await api(person(pane.id, 'timeline') + '?' + new URLSearchParams({ group: select.value, ...(more && before ? { before } : {}) }));
      if (mine !== turn) return;
      const rows = data.events.map(step);
      if (more) { list.append(...rows); if (rows[0]) { rows[0].tabIndex = -1; rows[0].focus({ preventScroll: true }); } } else list.replaceChildren(...rows);
      before = data.nextBefore;
      older.hidden = !before;
      said.textContent = list.children.length ? '' : 'Nothing recorded here.';
    } catch (error) { if (mine === turn) said.textContent = 'The steps did not load: ' + error.message; }
  }
  return fold('Everything recorded', '', () => { load(); return [el('div', { class: 'cd-ws-tools' }, el('label', {}, 'Show', select)), list, said, el('div', { class: 'cd-ws-actions' }, older)]; }, { open: pane.options.part === 'timeline' });
}
