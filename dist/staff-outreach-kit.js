// What the screens of the HR emails share: small parts of a form, the card of one email, and the lines that say what still blocks sending.
// For staff-outreach.js (the page), staff-outreach-start.js (the sheet) and staff-hiring-contacts.js (By role). Team only.
import { api, refocus } from '/portal-shared.js';
import { chip, copy, el, openCustomer, say, when } from '/staff-crm-kit.js';
import { closeSheet } from '/dash-detail.js';

export const BASE = '/api/staff/outreach', PART = 50;
export const KINDS = { applied: 'About a sent application', role: 'About an open job', open: 'Open application', test: 'Test', answer: 'Our answer' };
const STATES = { planned: ['Planned', 'info'], held: ['Not ticked', 'warn'], sending: ['On its way', 'info'], unsure: ['Not certain', 'warn'], sent: ['Sent', 'good'], bounced: ['Did not arrive', 'bad'], stopped: ['Not sent', 'muted'] };
// replaceChildren writes the word "null" for a part that is not there.
export const put_ = (box, ...parts) => box.replaceChildren(...parts.filter((part) => part !== null && part !== undefined && part !== false));
export const many = (n, one, more = one + 's') => Number(n || 0).toLocaleString('en-IE') + ' ' + (n === 1 ? one : more);
export const press = (text, onclick, more = {}) => el('button', { type: 'button', class: 'button secondary compact', text, onclick, ...more });
export const line = () => el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
export const choice = (name, pairs, value) => { const select = el('select', { name }, pairs.map(([key, text]) => el('option', { value: key, text }))); select.value = String(value ?? pairs[0]?.[0] ?? ''); return select; };
export const labelled = (text, control, hint = '') => el('label', {}, text, control, hint ? el('small', { class: 'crm-meta', text: hint }) : null);
export const tick = (name, text, checked = false) => el('label', { class: 'crm-check' }, el('input', { type: 'checkbox', name, checked }), text);
// The window of a customer lies over every sheet, so it is closed before a sheet opens from inside it.
export async function leaveWindow(node) {
  const box = node?.closest?.('dialog[open]');
  if (box) await new Promise((done) => { box.addEventListener('close', done, { once: true }); box.close(); });
}
// Asks once, with the button closed meanwhile, and says beside it what went wrong. Answers null then.
export async function once(button, said, work) {
  if (button.disabled) return null;
  button.disabled = true;
  say(said, '');
  try { return await work() ?? true; } catch (error) { say(said, error.message, true); return null; } finally { button.disabled = false; refocus(button, said, !said.hidden && said.hasAttribute('data-error')); }
}

// ---------- One email ----------
// The text without its last lines: name and address of the firm, where the address is from and the link. Nobody changes those.
const cutOf = (body) => { const at = body.lastIndexOf('\n\n--\n'); return at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at)]; };
// byHand: whether "Copy to send by hand" may stand there (a round that is not started sends nothing). changed(mail): after each change.
export function mailCard(mail, { open = false, byHand = false, tag = 'li', head = true, changed = () => {} } = {}) {
  const card = el(tag, { class: 'crm-draft or-mail', 'data-id': mail.id });
  let shown = open;
  const draw = (words = '', failed = false) => {
    const said = line(), [text, last] = cutOf(mail.body || ''), [word, tone] = STATES[mail.state] || [mail.state, 'muted'], waits = ['planned', 'held'].includes(mail.state);
    const act = async (button, what, done, more = {}) => {
      const answer = await once(button, said, () => api(BASE + '/mails/' + encodeURIComponent(mail.id), { method: 'PATCH', data: { act: what, version: mail.version, ...more } }));
      if (!answer) return false;
      mail = answer.mail;
      draw(done);
      changed(mail);
      return true;
    };
    const box = el('div', { class: 'or-text' }, el('p', { class: 'crm-meta', text: 'To ' + mail.email }), el('p', {}, el('strong', { text: mail.subject || 'No subject any more' })), el('p', { class: 'crm-text', text }), last ? el('p', { class: 'crm-text or-last', text: last.trim() }) : null);
    const change = press('Change', () => {
      const subject = el('input', { name: 'subject', maxlength: '200', value: mail.subject }), body = el('textarea', { name: 'body', rows: '9', maxlength: '6000' });
      body.value = text;
      const save = el('button', { type: 'button', class: 'button secondary compact', text: 'Save the text', onclick: () => act(save, 'text', 'Saved.', { subject: subject.value, body: body.value }) });
      put_(box, el('div', { class: 'portal-form crm-draft-form' }, labelled('Subject', subject), labelled('Text', body), el('p', { class: 'crm-meta', text: 'The last lines stay as they are.' }), el('div', { class: 'portal-actions' }, save, press('Do not change it', () => draw()))));
      buttons.hidden = true;
      subject.focus();
    });
    const same = mail.why === 'Same name, look';
    const hand = press('Copy to send by hand', async () => {
      const all = 'To: ' + mail.email + '\nSubject: ' + mail.subject + '\n\n' + mail.body;
      if (!await act(hand, 'by-hand', '')) return;
      draw(await copy(all) ? 'Copied. Send it now from the customer\'s own mailbox, then say here if it was sent.' : 'Copy did not work in this browser. Select the text and copy it, then say here if it was sent.');
    });
    const buttons = el('div', { class: 'portal-actions' }, ...(waits ? [same ? press('It is the same company', (event) => act(event.currentTarget, 'tick', 'Ticked.')) : null, change, byHand && !same ? hand : null, press('Leave out', (event) => act(event.currentTarget, 'leave-out', 'Left out.'))]
      : mail.state === 'unsure' || (mail.state === 'sending' && mail.byHand) ? [press('It was sent', (event) => act(event.currentTarget, 'was-sent', 'Noted as sent.')), press('It was not sent', (event) => act(event.currentTarget, 'not-sent', 'Noted. It stays here.'))] : []).filter(Boolean));
    const facts = [KINDS[mail.kind], mail.reason, mail.cv ? 'with the CV' : '', mail.sentAt ? 'sent ' + when(mail.sentAt) + (mail.byHand ? ' by hand' : '') : ''].filter(Boolean).join(' · ');
    const body = el('div', { class: 'crm-draft-form' }, mail.why ? el('p', { class: 'crm-why', text: mail.why }) : null, el('p', { class: 'crm-meta', text: facts }), box, mail.answerText ? el('blockquote', { class: 'or-said', text: mail.answerText }) : null, said, buttons);
    if (!head) card.replaceChildren(body);
    else {
      const details = el('details', { open: shown || null }, el('summary', {}, el('span', { class: 'crm-msg-head' }, el('h3', { text: [mail.person || mail.email, mail.company].filter(Boolean).join(', ') }), el('span', { class: 'crm-chips' }, mail.answer ? chip('Answered', 'good') : null, chip(word, tone))),
        el('span', { class: 'crm-meta or-first', text: [mail.name, text.split('\n').filter(Boolean)[1] || mail.subject].filter(Boolean).join(' · ') })), body);
      details.addEventListener('toggle', () => { shown = details.open; });
      card.replaceChildren(details);
    }
    if (words) { say(said, words, failed); said.focus({ preventScroll: true }); }
  };
  draw();
  return card;
}

// What still stands in the way of sending, each with the button that solves it. In the sheet and at the top of the page; empty when nothing does.
export function blockLines(from, owner) {
  const go = (text, hash) => press(text, () => { closeSheet(); location.hash = hash; });
  return from.blocks.map((one) => el('li', { 'data-key': one.key }, el('span', { text: one.text + (one.key !== 'mailbox' && !owner ? ' An owner does this: ' + from.owners.join(', ') + '.' : '') }),
    one.key === 'mailbox' ? (one.customer ? press('Connect a mailbox', () => { closeSheet(); openCustomer({ id: one.customer, tab: 'account' }); }) : go('Open Customers', '#customers')) : owner ? go(one.key === 'firm' ? 'Write the name' : 'Allow sending', '#control?view=outreach') : null));
}
