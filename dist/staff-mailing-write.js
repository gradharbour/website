// Operations > Growth > Email marketing: the sheet where one email is written (docs/EMAIL-MARKETING.md). Who gets it, the words, how it arrives, a test to oneself and the
// press that sends it. The list in Growth opens it, and so do the accounts that were ticked on the Database page.
// Presentation only: server/mailings.mjs decides who may get it, adds the greeting, the unsubscribe link and our address, and sends it.
// The words stay on this device until the email is sent.
import { api } from '/portal-shared.js';
import { closeSheet, openSheet, sheetIsOpen } from '/dash-detail.js';
import { el, recall, remember, say, whenStaffReady } from '/staff-crm-kit.js';
import { labelled } from '/staff-customer-kit.js';
import { workToast } from '/staff-give.js';
import { number, words } from '/staff-jobs-rows.js';

const ROUTE = '/api/staff/mailings', KEPT = 'gh-mailing', NOBODY = { can: 0, lately: 0, ask: 0, no: 0, off: 0 };
export const GROUPS = { accounts: 'Accounts without a service', contacts: 'Contacts', customers: 'Customers', chosen: 'Chosen accounts' };
export const people = (n) => words(n, 'person', 'people');
const text = (value) => (typeof value === 'string' ? value : '');
let mayset = false;
whenStaffReady(({ can }) => { mayset = can.has('settings'); });

// The numbers of some groups together, and why the others get nothing.
export const together = (groups, names = Object.keys(groups)) => Object.fromEntries(Object.keys(NOBODY).map((key) => [key, names.reduce((sum, name) => sum + groups[name][key], 0)]));
export const notThese = ({ ask, no, off }) => [ask && number(ask) + ' did not agree yet', no && number(no) + ' said no', off && number(off) + ' cannot be reached'].filter(Boolean).join(', ');
// What came of a press on Send.
const sentWords = ({ people: all, sent, failed, state, note }) => note || (state === 'done' ? 'Sent to ' + people(sent) + '.' + (failed ? ' ' + number(failed) + ' could not be sent.' : '')
  : sent ? 'Sent to ' + number(sent) + ' of ' + people(all) + '. The others get it by themselves.' : 'It goes to ' + people(all) + ' by itself, as soon as there is room for more emails in the day.');

// opener: it has the keyboard again when the sheet closes. facts: the answer of the server, when somebody has it. accounts: ids that were ticked. from: a mailing whose words are
// used once more. sent(mailing): it is on its way, or null: nobody knows, because no good answer came.
export function writeMailing({ opener = null, facts = null, accounts = null, from = null, sent = () => {} } = {}) {
  const old = from || recall(KEPT) || {}, mail = { to: accounts ? ['chosen'] : ['accounts', 'contacts', 'customers'].filter((name) => (from ? from.to.includes(name) : name === 'accounts')), again: false, subject: text(old.subject), body: text(old.body), link: text(old.link) };
  let known = facts, id = crypto.randomUUID(), testId = crypto.randomUUID(), sending = false;
  const missing = el('p', { class: 'mg-missing', hidden: true }), who = el('p', { class: 'mg-who', role: 'status' }), to = el('fieldset', { class: 'mg-to' }), said = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const form = el('div', { class: 'portal-form mg-form' }), preview = el('div', { class: 'te-mail', role: 'group', 'aria-label': 'How the email looks' }), actions = el('div', { class: 'te-foot-row' });
  const box = el('form', { class: 'mg-write', onsubmit: (event) => { event.preventDefault(); if (checked()) ask(); } }, form, el('div', { class: 'mg-side' }, el('h3', { text: 'How it looks' }), preview), el('div', { class: 'mg-foot' }, actions, said));
  const sum = () => (known ? together(known.groups, mail.to) : NOBODY), reach = () => { const { can, lately } = sum(); return can + (mail.again ? lately : 0); };

  // ---------- Who gets it ----------
  function paintWho() {
    const n = reach(), others = notThese(sum());
    who.textContent = !known ? 'Counting…' : !mail.to.length ? 'Choose who gets it.' : (n ? people(n) + (n === 1 ? ' gets it.' : ' get it.') : 'Nobody can get it now.') + (others ? ' ' + others + '.' : '');
    again.hidden = !sum().lately;
    if (known) againWords.textContent = 'Also to the ' + number(sum().lately) + ' who got one in the last ' + known.rest + ' days';
  }
  const againWords = el('span'), again = el('label', { class: 'crm-check', hidden: true }, el('input', { type: 'checkbox', onchange: ({ currentTarget }) => { mail.again = currentTarget.checked; id = crypto.randomUUID(); paintWho(); foot(); } }), againWords);
  function paintTo() {
    const tick = (name) => el('label', { class: 'mg-group' }, el('input', { type: 'checkbox', checked: mail.to.includes(name), onchange: ({ currentTarget }) => {
      mail.to = Object.keys(known.groups).filter((one) => (one === name ? currentTarget.checked : mail.to.includes(one)));
      id = crypto.randomUUID(); paintWho(); foot();
    } }), el('span', { text: GROUPS[name] }), el('small', { text: number(known.groups[name].can) }));
    to.replaceChildren(...[el('legend', { text: accounts ? 'To the ' + words(accounts.length, 'account', 'accounts') + ' you ticked' : 'To' }), !accounts && known && el('div', { class: 'mg-groups' }, Object.keys(known.groups).map(tick)), who, again].filter(Boolean));
    paintWho();
  }

  // ---------- The email as it arrives ----------
  function draw() {
    const words = mail.body.trim(), button = known?.links[mail.link];
    preview.replaceChildren(...[el('p', { class: 'mg-subject' + (mail.subject.trim() ? '' : ' is-faint'), text: mail.subject.trim() || 'The subject' }), el('p', { class: 'te-brand', text: 'GradHarbour' }), el('p', { text: 'Hi (first name),' }),
      el('p', { class: words ? '' : 'is-faint', text: words || 'Your text' }), button && el('span', { class: 'te-button', text: button }),
      el('p', { class: 'te-foot' }, 'You get this email because you agreed to career tips and offers from GradHarbour. ', el('u', { text: 'Unsubscribe' }), '\n' + (known?.foot || 'GradHarbour'))].filter(Boolean));
  }
  function changed(name, value) {
    mail[name] = value;
    id = crypto.randomUUID(); testId = crypto.randomUUID(); // other words are another email
    remember(KEPT, { subject: mail.subject, body: mail.body, link: mail.link });
    say(said, ''); foot(); draw();
  }

  // ---------- The foot: a test to oneself, then the real one, which is asked for once more ----------
  const ready = () => Boolean(known) && !known.missing.length && !sending;
  function checked() {
    const empty = ['subject', 'body'].find((name) => !mail[name].trim());
    if (empty) { say(said, empty === 'subject' ? 'Write the subject.' : 'Write the text.', true); form.querySelector(`[name=${empty}]`).focus(); }
    return !empty;
  }
  function foot(focus = '') {
    const n = reach();
    actions.replaceChildren(el('button', { type: 'button', class: 'button secondary', 'data-id': 'test', text: 'Send me a test', disabled: !ready(), onclick: () => checked() && send(true) }),
      el('button', { type: 'submit', class: 'button primary', 'data-id': 'send', text: n ? 'Send to ' + people(n) : 'Send', disabled: !ready() || !n }));
    if (focus) actions.querySelector(`[data-id=${focus}]`)?.focus();
  }
  function ask() {
    const n = reach(), { lot, limit } = known;
    say(said, '');
    actions.replaceChildren(el('p', { class: 'te-ask', id: 'mailing-ask', text: 'Send it now to ' + people(n) + '?' + (n > lot ? ' The first ' + lot + ' get it now, the others by themselves in the daytime, at most ' + limit + ' a day.' : '') }),
      el('button', { type: 'button', class: 'button primary', 'data-id': 'yes', 'aria-describedby': 'mailing-ask', text: 'Yes, send it', onclick: () => send(false) }), el('button', { type: 'button', class: 'button secondary', text: 'Go back', onclick: () => foot('send') }));
    actions.querySelector('[data-id=yes]').focus();
  }
  async function send(test) {
    const { to: groups, again: also, subject, body, link } = mail;
    sending = true; foot(); say(said, 'Sending…');
    try {
      const { mailing } = await api(ROUTE, { method: 'POST', timeout: 90000, data: { id: test ? testId : id, test, ...(test ? {} : { ...(accounts ? { accounts } : { to: groups }), again: also }), subject, body, link: link || null } });
      sending = false;
      if (test) { testId = crypto.randomUUID(); foot('test'); say(said, 'The test is on its way to your own email.'); return; }
      remember(KEPT, null);
      if (box.isConnected && sheetIsOpen()) closeSheet();
      workToast(sentWords(mailing));
      sent(mailing);
    } catch (error) {
      sending = false;
      if (!test) sent(null);
      if (!box.isConnected || !sheetIsOpen()) { workToast('The email was not sent. ' + error.message, { bad: true }); return; }
      foot(test ? 'test' : 'send'); say(said, error.message, true);
    }
  }

  // ---------- The sheet ----------
  function paint() {
    if (known && !known.links[mail.link]) mail.link = '';
    paintTo(); foot(); draw();
    link.replaceChildren(el('option', { value: '', text: 'No button' }), ...Object.entries(known?.links || {}).map(([value, name]) => el('option', { value, text: name })));
    link.value = mail.link;
    missing.hidden = !known?.missing.length;
    if (!missing.hidden) missing.replaceChildren('Nothing can go out yet. ' + known.missing.join(' ') + ' ', mayset && known.missing.some((why) => why.includes('Settings')) ? el('a', { href: '#settings', text: 'Open Settings', onclick: closeSheet }) : '');
  }
  const link = el('select', { name: 'link' });
  form.append(missing, to, labelled('Subject', 'subject', { value: mail.subject, maxlength: '120' }), labelled('Text', 'body', { kind: 'textarea', value: mail.body, maxlength: '5000', rows: '9' }), el('label', {}, 'Button under the text', link));
  form.addEventListener('input', ({ target }) => { if (target.name) changed(target.name, target.value); });
  openSheet({ kicker: 'Email marketing', title: from ? 'Use it again' : 'New email', opener, body: box });
  paint();
  if (!known) api(accounts ? ROUTE + '/who' : ROUTE, accounts ? { method: 'POST', data: { accounts } } : {}).then((answer) => { known = answer; paint(); }, (error) => { who.textContent = ''; say(said, error.message, true); });
}
