// The Gmail accounts of all customers in one window of the ApplyJet app (docs/APPLYJET-APP.md, server/app-auto.mjs). Two things stand beside each name:
//   Read by itself     GradHarbour reads the job Gmail in the cloud: employers' answers and log-in codes. Connected once with a yes at Google, it goes on also when every computer is off
//   On this computer   the customer's own browser, in which their Gmail stays signed in. Only on a computer (host.mail): there the window of Gmail says itself who is signed in
import { button, chip, copy, el, empty, face, firstName, keep, note, place, plainText, sheet, toast, when } from '/staff-app-kit.js';

const READ = 'Read by itself, day and night', SIGNED = 'On this computer';
const SOON = 5000, LATER = 30000, FRESH = 120000, NEW = { none: 'Not connected', off: 'Not connected' };
const TONES = { connected: 'good', silent: 'good', stopped: 'stop', check: 'warn', asked: 'warn' };
const HERE = { in: ['Signed in', 'good'], other: ['Another account', 'stop'], out: ['Signed out', 'warn'] };

// The page of Google, in the customer's own browser where there is one: "Continue with Google", choose the address, allow it.
export async function connectGmail(app, id) {
  const { url, address } = await app.api('POST', 'candidates/' + encodeURIComponent(id) + '/connect-here', {});
  if (!url) return toast('Practice: it is connected. With a real customer the page of Google opens here, and a person says yes.');
  if (app.here === 'computer') { await app.open(url, id); return toast('Google’s page is open beside the app. Choose ' + address + ', then allow it.'); }
  const box = sheet('Connect the Gmail', el('p', { text: 'Google asks who you are: choose ' + address + ', then allow it. Best where this Gmail is signed in already.' }), button('Open Google’s page', 'main', () => { box.close(); app.open(url); })); // a press of its own: a phone opens no window after waiting
  box.classList.add('small-sheet');
}
// Copy buttons for whoever types the log-in: the address, and the password out of the vault, asked for at the press and on record.
export function gmailWords(app, id, address) {
  const path = 'candidates/' + encodeURIComponent(id) + '/portal-accounts';
  return [button('Copy email', 'soft', () => copy(address, 'Email copied'), { 'aria-label': 'Copy the Gmail address' }), button('Copy password', 'soft', async () => {
    const saved = (await app.api('GET', path)).accounts.find((one) => one.site === 'gmail');
    if (!saved) throw new Error('No password of this Gmail is saved. Put it in under Passwords, on the page of the customer.');
    await copy((await app.api('POST', path + '/' + encodeURIComponent(saved.id) + '/reveal', {})).password, 'Password copied');
  }, { 'aria-label': 'Copy the Gmail password' })];
}

export function gmailWindow(app, mail = null) {
  // The search stands outside the list: a list in which somebody types is not drawn again (place).
  const top = el('div', { class: 'gmail-said' }), list = el('div', { class: 'gmails', 'data-here': Boolean(mail) }), search = el('label', { class: 'field', hidden: true }, el('span', { text: 'Find' }), el('input', { type: 'search', oninput: (event) => { find = event.currentTarget.value; paint(); } })), box = sheet('Gmail accounts', el('div', { class: 'gmail-top' }, top, search), list);
  let data = null, find = '', pressed = 0;
  box.classList.add('tall-sheet', 'gmail-sheet');

  const readOf = (one) => {
    if (one.state === 'connected' || one.state === 'silent') return 'Read ' + (one.read ? when(one.read) : 'soon');
    if (one.state === 'stopped') return 'Google ended it. Connect it again';
    if (one.wrong) return 'Another Gmail was chosen at Google';
    if (one.state === 'asked') return one.sent ? 'Email sent ' + when(one.sent) : 'The email goes out soon';
    return one.code === 'address' ? 'Not at Gmail: forward it' : one.code && one.code !== 'soon' ? one.left : 'Nothing is read yet';
  };
  // One of the two things about a Gmail: what is true now, and the buttons that change it.
  const is = (part, title, [text, tone], small, ...acts) => el('div', { class: 'gmail-is', 'data-part': part, 'data-title': title }, el('div', { class: 'grow' }, chip(text, tone), el('span', { class: 'small', text: small })), acts.some(Boolean) && el('div', { class: 'acts' }, acts));
  function row(one) {
    const on = ['connected', 'silent'].includes(one.state), can = data.ready && !on && (!one.code || one.code === 'soon'), first = firstName(one.name), here = mail?.of(one.id), at = here && HERE[here.is];
    return el('div', { class: 'gmail', 'data-customer': one.id }, face(one.name),
      el('div', { class: 'gmail-who' }, el('b', { text: one.name }), el('span', { class: 'small', text: one.address })),
      is('cloud', READ, [NEW[one.state] || one.word, TONES[one.state] || ''], readOf(one),
        can && one.code !== 'soon' && button(one.sent ? 'Send again' : 'Email the link', 'link', async () => { await app.api('POST', 'candidates/' + encodeURIComponent(one.id) + '/connect-email', {}); toast(first + ' gets an email with the button.'); await load(); }, { 'aria-label': (one.sent ? 'Send the email again to ' : 'Email the link to ') + one.name }),
        can && button('Connect', 'main', async () => { pressed = Date.now(); await connectGmail(app, one.id); look(); }, { 'aria-label': 'Connect the Gmail of ' + one.name }),
        one.code === 'address' && !on && button('Forwarding', 'soft', () => app.operations('account', one.id), { 'aria-label': 'Forwarding for ' + one.name })),
      mail && is('here', SIGNED, at || ['Not signed in yet', ''], !at ? 'Once, then it stays' : here.is === 'other' ? here.address || 'Not the job Gmail' : 'Seen ' + when(here.at),
        button(here?.is === 'in' ? 'Open' : 'Sign in', here?.is === 'in' ? 'soft' : 'main', async () => { box.close(); await mail.open(one.id, one.address); }, { 'aria-label': (here?.is === 'in' ? 'Open the Gmail of ' : 'Sign in to the Gmail of ') + one.name })));
  }
  function paint() {
    if (!data || !box.isConnected) return;
    const all = data.customers, connected = all.filter((one) => ['connected', 'silent'].includes(one.state)).length, signed = mail ? all.filter((one) => mail.of(one.id)?.is === 'in').length : 0, words = plainText(find), shown = all.filter((one) => plainText(one.name + ' ' + one.address).includes(words));
    const order = (one) => (one.state === 'stopped' || ['out', 'other'].includes(mail?.of(one.id)?.is) ? 0 : ['connected', 'silent'].includes(one.state) ? 2 : 1);
    search.hidden = all.length < 9;
    place(top, [connected, signed, all.length, mail?.busy()], () => [el('p', { class: 'small grow', id: 'gmail-said', text: connected + ' of ' + all.length + ' read by themselves, day and night' + (mail ? '. ' + signed + ' of ' + all.length + ' signed in on this computer' : '') + '.' }),
      mail && signed > 0 && button(mail.busy() ? 'Looks…' : 'Check all', 'soft', async () => { await mail.check(); paint(); }, { disabled: mail.busy(), 'aria-label': 'Check all sign-ins on this computer' })]);
    place(list, [shown, shown.map((one) => mail?.of(one.id)), data.ready], () => [
      !data.ready && note('Google is not set up yet for GradHarbour: a founder does it once (docs/JOB-MAILBOX.md).', 'warn'),
      data.used >= data.most * 0.8 && note(data.used + ' of ' + data.most + ' Gmail connections are used. More are possible after Google has reviewed our app.', 'warn'),
      all.length > 0 && el('div', { class: 'gmail gmail-heads', 'aria-hidden': 'true' }, el('span'), el('span', { text: 'Customer' }), el('span', { text: READ }), mail && el('span', { text: SIGNED })),
      all.length ? [...shown].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name)).map(row) : empty('No customer with a service', 'Give a customer a service in Operations, then their Gmail stands here.')]);
  }
  async function load() { data = await app.api('GET', 'app/gmail'); paint(); }
  // The window goes on looking, and more often after "Connect": the yes at Google shows here within seconds.
  const look = keep(box, load, () => (Date.now() - pressed < FRESH ? SOON : LATER));
  place(list, 'first', () => el('p', { class: 'small', text: 'Loading…' }));
  load().catch((error) => list.replaceChildren(note(error.message, 'stop')));
  mail?.changed(paint);
  return box;
}
