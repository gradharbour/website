// The Account tab of a customer's window (staff-customer-window.js): the job mailbox (staff-customer-mailbox.js), what is decided about new accounts on career pages, the job accounts the
// team keeps for this customer, how they log in to GradHarbour and whether something is wrong there, and the history of their applications setting.
// A saved password can be written and, on purpose, shown for half a minute; each time somebody looks is on record
// (server/applydesk-connections.mjs, server/applydesk-vault.mjs). Data: /vault, /connections and /file of the customer.
import { api } from '/portal-shared.js';
import { ACCOUNT_TROUBLE, VAULT_LONG, VAULT_RULE, VAULT_WAYS, vaultWords } from '/staff-lists.js';
import { pick } from '/staff-pick.js';
import { act, chip, copyButton, drop, el, facts, fold, labelled, later, line, miniForm, nameOf, note, part, person, plural, shortList, when, words } from '/staff-customer-kit.js';
import { mailboxPart } from '/staff-customer-mailbox.js';

const METHOD = { google: 'Google', password: 'Email and password', email: 'Emailed code', platform: 'Hosting log-in' };
const regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const where = (details) => [details?.method ? METHOD[details.method] || details.method : '', details?.country ? regions?.of(details.country) || details.country : '', details?.device].filter(Boolean).join(' · ');

export function accountTab(pane) {
  return [
    mailboxPart(pane),
    later(() => Promise.all([pane.ask('vault'), pane.ask('connections')]), ([vault, data]) => [vault.ready ? newAccounts(pane, vault) : null, connections(pane, data, vault.email)], 'the job accounts'),
    later(() => pane.ask('file'), (file) => [logins(file), switches(file)], 'the log-ins'),
    ...(pane.can.has('ops') ? [el('div', { class: 'portal-actions' }, el('a', { class: 'button secondary compact', href: '#database?of=customer:' + encodeURIComponent(pane.id), text: 'All data of this customer' }))] : []),
  ];
}

const SHOWN_MS = 30000;
// Tells what went wrong under the tabs; the button works again.
const runIn = (pane) => (button, work) => async () => { button().disabled = true; try { await work(); } catch (error) { pane.say(error.message, true); } if (button().isConnected) button().disabled = false; };
// A box for a password of a customer: an ordinary one whose letters are hidden, so that no browser offers to keep them for itself.
function secretField(label, name, more = {}) {
  const field = labelled(label, name, { class: 'cd-veiled', required: true, spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', ...more }), input = field.querySelector('input');
  const look = act('Show', () => { look.textContent = input.classList.toggle('cd-veiled') ? 'Show' : 'Hide'; }, { 'aria-label': 'Show or hide what is typed' });
  return el('div', { class: 'cd-veil' }, field, look);
}

// ---------- New accounts on career pages ----------
// The password they get, and the two switches of an owner (docs/PASSWORDS.md). The tab Passwords of the ApplyJet app shows the same, out of the same store.
function newAccounts(pane, first) {
  const box = part(''), who = nameOf(pane.row).split(/\s/)[0], path = person(pane.id, 'vault'), run = runIn(pane);
  let vault = first, writes = false, typed = '', plain = '', timer;
  const hide = () => { clearTimeout(timer); plain = ''; };
  // id: where the keyboard stands afterwards. form: the reason is told under the form, and what was typed stays.
  async function save(data, said, id, form = false) {
    try { vault = await api(path, { method: 'PUT', data: { version: vault.version, ...data } }); } catch (error) {
      if (error.status === 409) vault = await pane.again('vault').catch(() => vault); // somebody was faster: what they chose stands here now
      else if (form) throw error;
      pane.say(error.message, true); draw(id);
      return;
    }
    hide(); writes = false; typed = ''; draw(id); pane.changed(); pane.say(said);
  }
  function choose(select) {
    const { forget, said } = vaultWords(vault, who), own = select.value === 'own';
    if (own && vault.way !== 'own') {
      if (vault.hasPassword && !window.confirm(forget.join(' '))) { select.value = 'same'; return; }
      select.disabled = true; save({ way: 'own' }, said.own, 'way');
      return;
    }
    writes = !own; typed = ''; draw(own ? 'way' : 'password');
  }
  function turn(key, input) {
    const on = input.checked, said = vaultWords(vault, who)[key];
    if (on && !window.confirm(said.ask.join(' '))) { input.checked = false; return; }
    input.disabled = true; save({ [key]: on }, on ? said.on : said.off, key);
  }
  function passwordForm(said) {
    const field = secretField('Password', 'newPassword', { 'data-id': 'password', maxlength: '64', value: typed, hint: VAULT_RULE, oninput: ({ target }) => { typed = target.value; field.querySelector('small').textContent = typed.length > 16 ? VAULT_LONG : VAULT_RULE; } });
    return miniForm('Password for new accounts', field, 'Save', (form) => save({ password: form.elements.newPassword.value }, said, 'way', true), writes ? { onCancel: () => { writes = false; typed = ''; draw('way'); } } : {});
  }
  function saved() {
    const show = act(plain ? 'Hide' : 'Show', run(() => show, async () => {
      if (plain) hide(); else { const { password } = await api(path + '/reveal', { method: 'POST', data: {} }); hide(); plain = password; timer = setTimeout(() => { hide(); draw(); }, SHOWN_MS); }
      draw('show');
    }), { 'data-id': 'show', 'aria-label': (plain ? 'Hide' : 'Show') + ' the password of new accounts' });
    return el('div', { class: 'cd-secret', role: plain ? 'status' : null }, plain ? el('code', { text: plain }) : el('code', { role: 'img', 'aria-label': 'Saved', text: '•'.repeat(10) }), plain ? copyButton('Copy', plain) : null, show,
      plain ? null : act('Change', () => { writes = true; draw('password'); }, { 'data-id': 'change', 'aria-label': 'Change the password for new accounts' }));
  }
  function draw(focus = '') {
    const words = vaultWords(vault, who), own = vault.way === 'own' && !writes, asks = writes || (!own && !vault.hasPassword), at = focus || (box.contains(document.activeElement) ? document.activeElement.dataset.id : '');
    const tick = (key, off = false) => el('label', { class: 'cd-owner' }, el('input', { type: 'checkbox', 'data-id': key, checked: vault[key], disabled: !vault.mayChange || off, onchange: ({ target }) => turn(key, target) }), el('span', {}, words[key].title, el('small', { text: words[key].small })));
    box.replaceChildren(el('div', { class: 'cd-ws-row' }, el('h3', { text: 'New accounts on career pages' }), chip(...(vault.signsIn ? ['On', 'good'] : ['Off']))),
      el('div', { class: 'cd-form' }, el('div', { class: 'cd-fields cd-new' }, labelled('Password for new accounts', 'way', { options: Object.entries(VAULT_WAYS), value: own ? 'own' : 'same', hint: words.way, 'data-id': 'way', onchange: ({ target }) => choose(target) }),
        asks ? passwordForm(words.said.same) : own ? null : saved()), el('div', { class: 'cd-fields' }, tick('signsIn', Boolean(words.lacks)), tick('acceptsTerms'))),
      note('Codes sent by email: ' + words.codes[0].toLowerCase() + words.codes.slice(1) + ' ' + words.person));
    if (at) box.querySelector('[data-id="' + at + '"]')?.focus({ preventScroll: true });
  }
  draw();
  return box;
}

// ---------- Job accounts ----------
const STATUS = { connected: ['Ready', 'good'], 'needs-attention': ['Needs attention', 'warn'], 'not-set-up': ['Not set up', 'muted'] };
// An account of ours says whether the site has let us in with it, as in the app; one that only a person uses is just there.
const statusOf = (item) => (item.accountId && item.status === 'connected' ? (item.byHand ? ['Saved', 'muted'] : item.state === 'works' ? ['Works', 'good'] : ['New', 'muted']) : STATUS[item.status] || STATUS['not-set-up']);
function connections(pane, data, email) {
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
  const run = runIn(pane), of = (item) => (item.site === 'other' ? { site: 'other', host: item.host } : { site: item.site });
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
      // Nobody types the password of a Google account into another website: that mailbox is connected with Google, above.
      const link = item.site === 'gmail' ? null : act('Link for the customer', run(() => link, async () => {
        const made = await api(path('collect-links'), { method: 'POST', data: of(item) });
        place.replaceChildren(el('div', { class: 'cd-secret', role: 'status' }, note('A link where the customer types the password of ' + made.link.label + ' in. It works once, until ' + when(made.link.expiresAt) + ', and is not shown again.'), el('code', { text: made.url }), copyButton('Copy link', made.url)));
      }), { ...entry, 'aria-label': 'Make a link where the customer types the password of ' + item.label });
      if (!item.accountId) buttons.push(change, link);
      else {
        const reveal = act('Show password', run(() => reveal, async () => {
          const { password } = await api(path(saved + '/reveal'), { method: 'POST', data: {} });
          const shown = el('p', { class: 'cd-secret', role: 'status' }, el('code', { text: password }), copyButton('Copy', password), el('small', { text: 'Hidden again in 30 seconds.' }));
          place.replaceChildren(shown);
          setTimeout(() => shown.remove(), SHOWN_MS);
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
    const row = line(item.label, [[item.loginEmail, item.madeAt ? 'made by the computer, ' + when(item.madeAt) : item.making ? 'the site has not said yes yet' : '', item.lastUsedAt ? 'used ' + when(item.lastUsedAt) : ''].filter(Boolean).join(' · '), item.attentionReason, item.receivedAt ? 'From the customer, ' + when(item.receivedAt) : '',
      item.lastRevealedBy ? 'Password shown to ' + item.lastRevealedBy + ', ' + when(item.lastRevealedAt) : '', item.site === 'job-email' && item.status !== 'connected' ? 'Connect it above, under Job mailbox.' : ''], chip(...statusOf(item)));
    row.setAttribute('data-site', item.site);
    if (buttons.length) row.append(el('div', { class: 'cd-ws-actions' }, buttons));
    row.append(place);
    return row;
  }

  function passwordForm(title, before, data, email, done, onCancel) {
    return miniForm(title, el('div', { class: 'cd-fields' }, before, labelled('Log-in email', 'loginEmail', { kind: 'email', maxlength: '254', required: true, value: email || '' }),
      secretField('Password', 'password', { minlength: '8', maxlength: '200' })), 'Save', async (form) => {
      const { loginEmail, password, page } = form.elements;
      await api(path('portal-accounts'), { method: 'PUT', data: { ...data, ...(page ? { page: page.value.trim() } : {}), loginEmail: loginEmail.value.trim(), password: password.value } });
      password.value = '';
      await load(done);
    }, { onCancel });
  }
  const other = () => fold('Add another website', '', () => passwordForm('Another website', labelled('Address of the log-in page', 'page', { maxlength: '2000', inputmode: 'url', required: true, spellcheck: 'false', autocapitalize: 'off' }), {}, email, 'Saved.', null));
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
