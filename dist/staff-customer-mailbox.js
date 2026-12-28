// The block "Job mailbox" in a customer's window, Account: does the mail of the address they apply with reach us, and can we send from it. First comes an
// email with one button, and the customer connects their Gmail by themselves (server/connect-link.mjs). The other way is four steps in that mailbox: it forwards to a secret address of its own, and a small helper in it sends what we hand over.
// Data and rules: server/job-inbox.mjs (GET /api/staff/candidates/:id/job-mailbox); the one page for people is docs/JOB-MAILBOX.md.
import { api } from '/portal-shared.js';
import { helpButton } from '/staff-help.js';
import { act, chip, copyButton, el, facts, later, note, outLink, part, person, when } from '/staff-customer-kit.js';

const TONE = { connected: 'good', silent: 'warn', check: 'warn', waiting: 'info', asked: 'info', stopped: 'warn' };
export const mailboxTone = (state) => TONE[state] || 'muted';
export const mailboxPart = (pane) => later(() => pane.ask('job-mailbox'), (data) => block(pane, data), 'the job mailbox');

const value = (text, name) => el('div', { class: 'cd-secret' }, el('code', { text }), copyButton('Copy ' + name, text));
const step = (...kids) => el('li', {}, kids);
const words = (text) => el('p', { text });

function block(pane, first) {
  const box = part('');
  let data = first, open = false, kind = '', helper = null;
  // One press, one answer. What went wrong is told under the tabs, and the button works again.
  const press = (text, id, work, more = {}) => {
    const button = act(text, async () => {
      button.disabled = true;
      try { await work(); draw(id); } catch (error) { button.disabled = false; pane.say(error.message, true); }
    }, { 'data-id': id, ...more });
    return button;
  };
  const send = async (rest, method, sent) => { data = await api(person(pane.id, 'job-mailbox' + rest), { method, ...(sent ? { data: sent } : {}) }); pane.changed(); };
  const lookAgain = async () => { data = await pane.again('job-mailbox'); pane.say(data.word + '.'); };

  // Only until the first mail arrived: two settings that a founder makes once, for all customers.
  const switchOn = () => el('div', { class: 'cd-steps-box' }, note('Mail cannot arrive yet. A founder makes two settings in Cloudflare, once for all customers:'),
    el('ol', { class: 'cd-steps' }, step(words('Email, Email Routing, Settings: turn "Subaddressing" on.')), step(words('Email, Email Routing, Routing rules: jobs@gradharbour.com, "Send to a Worker", www.')),
      step(words('Write an email to this test address. This block says "Waiting for the first mail" as soon as it arrived.'), value(data.test, 'the test address'))), note('More in docs/JOB-MAILBOX.md.'));

  const stranger = () => el('div', { class: 'cd-steps-box' }, el('p', {}, 'A mail to the secret address came from ', el('strong', { text: data.asked }), '. ' + (data.gmail ? 'This customer applies with another Gmail address. Correct the address under Details, or set the forwarding in the right mailbox.' : 'Is this the mailbox of the customer?')),
    el('div', { class: 'cd-ws-actions' }, data.gmail ? null : press('Yes, it is theirs', 'yes', () => send('/sender', 'POST', { right: true, from: data.asked })), press(data.gmail ? 'Understood' : 'No', 'no', () => send('/sender', 'POST', { right: false, from: data.asked }))));

  const gmail = () => [
    step(words('Open Gmail as ' + data.address + '. Settings, "See all settings", "Forwarding and POP/IMAP", "Add a forwarding address". Paste this address:'), value(data.secret, 'the address')),
    step(words('Google sends a code to that address. It shows here within a minute or two. Type it in Gmail, or open the link.'),
      data.confirm ? el('div', { class: 'cd-secret' }, data.confirm.code ? [el('code', { text: data.confirm.code }), copyButton('Copy the code', data.confirm.code)] : null, data.confirm.link ? outLink(data.confirm.link, 'Open the link') : null) : press('Look again', 'look', lookAgain)),
    step(words('On the same page of Gmail choose "Forward a copy of incoming mail to" with this address, keep Gmail\'s copy in the Inbox, and press "Save changes".')),
    step(words('For sending: open script.google.com in the same mailbox, make a new project, paste the helper over what is there, choose "start" and press Run. Allow what Google asks for.'),
      helper ? el('div', { class: 'cd-secret' }, copyButton('Copy the helper', helper.text), el('small', { text: 'It works once, in the next ' + helper.minutes + ' minutes.' }))
        : press(data.helper ? 'Make a new helper' : 'Make the helper', 'helper', async () => {
          const { code, codeMinutes, script, ...rest } = await api(person(pane.id, 'job-mailbox/code'), { method: 'POST', data: {} });
          data = rest;
          helper = { text: script.replace("const CODE = '';", "const CODE = '" + code + "';"), minutes: codeMinutes };
        })),
  ];
  const outlook = () => [
    step(words('Open Outlook as ' + data.address + '. Settings, Mail, Forwarding.')),
    step(words('Turn "Enable forwarding" on, paste this address, tick "Keep a copy of forwarded messages" and press Save.'), value(data.secret, 'the address')),
    step(words('Send one email from another address to ' + data.address + '.')),
    step(words('Look here again. We cannot send from an Outlook mailbox; its replies are read.'), press('Look again', 'look', lookAgain)),
  ];
  const steps = () => {
    kind ||= /@(?:outlook|hotmail|live|msn)\./i.test(data.address) ? 'outlook' : 'gmail';
    const choose = (id, text) => el('button', { type: 'button', 'data-id': 'kind-' + id, 'aria-pressed': String(kind === id), text, onclick: () => { kind = id; draw('kind-' + id); } });
    return el('div', { class: 'cd-steps-box' }, el('div', { class: 'cd-seg', role: 'group', 'aria-label': 'Where the mailbox is' }, choose('gmail', 'Gmail'), choose('outlook', 'Outlook')), el('ol', { class: 'cd-steps' }, kind === 'gmail' ? gmail() : outlook()));
  };

  // focus: the button that was pressed. Is it gone, the keyboard stands at the heading.
  function draw(focus = '') {
    const done = data.state === 'connected' && (data.canSend || data.by === 'google' || kind === 'outlook'), can = data.ready && !data.deleting;
    // The email with the button. One that went out a moment ago, or a customer nobody may work for now: the reason stands here instead.
    const reads = ['connected', 'silent'].includes(data.state), offer = data.googleSet && !data.left && !data.deleting, mail = data.connect, asked = ['waiting', 'sent', 'opened', 'wrong'].includes(mail?.state);
    const ask = offer ? press(mail && mail.state !== 'connected' ? 'Send again' : 'Send connect email', 'ask', async () => {
      await api(person(pane.id, 'connect-email'), { method: 'POST', data: {} });
      data = await pane.again('job-mailbox');
      pane.changed();
      pane.say(data.connect.state === 'sent' ? 'The email went to the customer.' : 'The email goes out in a few minutes.');
    }, { class: 'button ' + (reads ? 'secondary' : 'primary') + ' compact' }) : null;
    const connect = can && (data.secret || !data.secretLost) ? press(open ? 'Close the steps' : done ? 'Show the steps' : data.googleSet ? 'Use forwarding' : 'Connect', 'connect', async () => {
      if (!open && !data.secret) await send('/address', 'POST', { again: false });
      open = !open;
    }, { class: 'button ' + (open || done || ask || asked || data.by === 'google' ? 'secondary' : 'primary') + ' compact', 'aria-expanded': String(open) }) : null;
    const renew = can && (data.secret || data.secretLost) ? press('New secret address', 'renew', async () => {
      if (!window.confirm('Make a new secret address? The old one stops at once, and the forwarding has to be set again in the mailbox.')) return;
      await send('/address', 'POST', { again: true });
      open = true;
    }) : null;
    const back = data.helper ? press('Take back the key', 'key', async () => {
      if (!window.confirm('Take back the key? The helper in this mailbox stops, and nothing can be sent from it.')) return;
      helper = null;
      await send('/key', 'DELETE');
    }) : null;
    const end = data.by === 'google' ? press('Disconnect', 'end', async () => {
      if (!window.confirm('Disconnect this Gmail? We can not read answers of employers there any more, and the customer has to connect it again.')) return;
      await send('/google', 'DELETE');
      pane.say(data.revoked ? 'Disconnected. Google has taken our access back too.' : 'Disconnected here. Google did not answer: the customer can also remove our access in their Google account.');
    }) : null;
    const inbox = pane.can.has('ops') && data.heardAt ? el('a', { class: 'button secondary compact', href: '#employer-emails?customer=' + encodeURIComponent(pane.id), text: 'Read the job emails' }) : null;
    const heading = el('h3', { text: 'Job mailbox', tabindex: '-1' }, helpButton('job-mailbox'));
    box.replaceChildren(...[el('div', { class: 'cd-ws-row' }, heading, chip(data.word, data.state === 'asked' && mail?.state === 'wrong' ? 'warn' : mailboxTone(data.state))),
      facts([['Address', data.address], mail && ['Connect email', mail.word + ', ' + when(mail.at)], ['Last mail heard', data.heardAt ? when(data.heardAt) : 'None yet'], ['Can send', data.canSend ? 'Yes' : 'No'], data.helper && ['Helper last heard', data.helper.heardAt ? when(data.helper.heardAt) : 'Not yet']]),
      data.by === 'google' ? note('Connected with Google\'s permission. No forwarding is needed.' + (data.canSend ? '' : ' We read this mailbox and do not send from it.')) : null,
      !data.ownAddress && data.by !== 'google' && !data.deleting ? note('There is no email for applications yet. This is the address the customer logs in with' + (offer || asked ? '. With the button in our email we only search it for mail about applications. Forwarding would bring us all of its mail.' : ', and connecting it brings us all of its mail. Better: a new address first, under Details, "Email addresses".')) : null,
      data.state === 'stopped' ? note('Google does not let us read this Gmail any more. An email asked the customer to connect it again.') : null,
      mail?.state === 'wrong' ? note('The customer chose another Gmail. Nothing was connected. They need ' + data.address + '.') : null,
      data.googleSet && data.left && data.by !== 'google' && !data.deleting ? note('No connect email now: ' + data.left) : null,
      offer && !reads && !mail && data.self ? note('The connect email goes out by itself when applying starts. You can also send it now.') : null,
      data.state === 'silent' ? note(data.by === 'google' ? 'Applications went out in the last 14 days, and no email about them came yet. We go on looking.' : 'Applications went out in the last 14 days, and no mail came. Look in the mailbox whether the forwarding is still on.') : null,
      data.deleting ? note('This customer asked us to delete the account. Nothing is connected any more.') : !data.ready ? note('The place for secrets is not set up yet, so nothing can be connected here.') : null,
      data.googleSet || data.deleting ? null : note('Google connection is not set up yet. Use forwarding.'),
      data.secretLost && can ? note('The secret address cannot be read any more. Make a new one.') : null,
      data.asked ? stranger() : null, data.on || data.deleting || (data.googleSet && !open) ? null : switchOn(),
      el('div', { class: 'cd-ws-actions' }, ask, inbox, connect, renew, back, end), open && data.secret && can ? steps() : null].filter(Boolean));
    if (focus) (box.querySelector('[data-id="' + focus + '"]') || heading).focus({ preventScroll: true });
    return heading;
  }
  const heading = draw();
  // Opened from Control, column "Mailbox".
  if (pane.options.part === 'Job mailbox') requestAnimationFrame(() => { box.scrollIntoView({ block: 'start' }); heading.focus({ preventScroll: true }); });
  return box;
}
