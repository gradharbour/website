// Operations > Hiring contacts (server/applydesk-contacts.mjs). Team only. For each role the team has sent, the employer's
// HR and talent contacts first, then the hiring manager for the role's function, then the hiring inbox, each with how sure
// we are of the address in words. Each contact has an email draft written from the customer's record and the role, marked
// Draft. Nothing here sends email: a team member copies the draft, edits it and sends it by hand from a GradHarbour address,
// then presses "Mark sent by hand" (one message per contact per role). "Do not contact" puts the address on the
// do-not-contact list for good, here and in the DSM Ops Console. The list loads when the tab opens, a draft when it is opened.
import { api, byId } from '/portal-shared.js';
import { chip, el, say, when, whenStaffReady } from '/staff-crm-kit.js';

const root = byId('hc-root');
// What the team typed in a draft, by role and contact. The page draws every draft again after each button, so without this
// an edit in one draft was lost when another was marked sent (QA 23 Dec 2026). It lasts until this page is closed.
const edits = new Map();
const VERIFY_TONE = { printed: 'good', vendor: 'good', pattern: 'warn', unknown: 'muted' };

function contactItem(role, contact, reload, feedback) {
  const key = role.matchId + '|' + contact.id;
  const who = [contact.fullName, contact.title].filter(Boolean).join(', ') || contact.email;
  const head = el('p', {}, el('strong', { text: who }), ' ', chip(contact.kindLabel), ' ',
    chip(contact.verificationLabel, VERIFY_TONE[contact.verification] || 'muted', 'How sure we are of this address'),
    el('span', { text: ' ' + contact.email }));
  const actions = el('div', { class: 'button-row' });
  const optOut = el('button', { type: 'button', class: 'button secondary', text: 'Do not contact' });
  optOut.addEventListener('click', async () => {
    if (!window.confirm('Put ' + contact.email + ' on the do-not-contact list for good? This removes the contact here and in the DSM Ops Console.')) return;
    optOut.disabled = true;
    try {
      await api('/api/staff/hiring-contacts/do-not-contact', { method: 'POST', data: { contactId: contact.id } });
      for (const kept of [...edits.keys()]) if (kept.endsWith('|' + contact.id)) edits.delete(kept);
      say(feedback, contact.email + ' is on the do-not-contact list.');
      await reload();
    } catch (error) {
      say(feedback, error.message, true);
      optOut.disabled = false;
    }
  });
  if (contact.sent) {
    actions.append(chip('Sent by hand', 'good'), el('span', { text: ' ' + contact.sent.by + ' · ' + when(contact.sent.at) }), ' ', optOut);
    return el('li', {}, head, actions);
  }
  if (!contact.canDraft) {
    actions.append(el('span', { class: 'crm-meta', text: 'No draft: the customer\'s record has no name.' }), ' ', optOut);
    return el('li', {}, head, actions);
  }
  // Written to before, about another role: the team decides if a second message is right.
  if (contact.lastSent) head.append(' ', chip('Already written to on ' + when(contact.lastSent.at), 'warn', 'By ' + contact.lastSent.by + ', about another role'));
  const edited = edits.get(key);
  const subject = el('input', { name: 'subject', maxlength: '180', value: edited?.subject || '', 'aria-label': 'Draft subject' });
  const body = el('textarea', { name: 'body', rows: '14', maxlength: '6000', 'aria-label': 'Draft email text' });
  body.value = edited?.body || '';
  // The text comes when the draft is first opened or copied. The boxes stay closed to typing until it is there.
  const wait = el('p', { class: 'crm-meta', role: 'status', hidden: true });
  let ready = Boolean(edited);
  let loading = null;
  subject.disabled = body.disabled = !ready;
  const load = () => loading ||= (async () => {
    if (ready) return true;
    say(wait, 'Loading…');
    try {
      const { draft } = await api('/api/staff/hiring-contacts/draft?' + new URLSearchParams({ matchId: role.matchId, contactId: contact.id }));
      subject.value = draft?.subject || '';
      body.value = draft?.body || '';
      ready = true;
      subject.disabled = body.disabled = false;
      say(wait, '');
    } catch (error) {
      say(wait, error.message + ' Close this draft and open it again to retry.', true);
      loading = null;
    }
    return ready;
  })();
  const keep = () => edits.set(key, { subject: subject.value, body: body.value });
  subject.addEventListener('input', keep);
  body.addEventListener('input', keep);
  const copy = el('button', { type: 'button', class: 'button secondary', text: 'Copy draft' });
  copy.addEventListener('click', async () => {
    if (!await load()) { say(feedback, 'The draft did not load. Try again.', true); return; }
    try {
      await navigator.clipboard.writeText('To: ' + contact.email + '\nSubject: ' + subject.value + '\n\n' + body.value);
      say(feedback, 'Draft copied. Send it yourself from your GradHarbour address, then press Mark sent by hand.');
    } catch {
      say(feedback, 'Copy did not work in this browser. Select the text and copy it by hand.', true);
    }
  });
  const sent = el('button', { type: 'button', class: 'button primary', text: 'Mark sent by hand' });
  sent.addEventListener('click', async () => {
    sent.disabled = true;
    try {
      await api('/api/staff/hiring-contacts/sent', { method: 'POST', data: { matchId: role.matchId, contactId: contact.id } });
      edits.delete(key);
      say(feedback, 'Marked as sent by you. One message per contact per role: no second draft for this contact and role.');
      await reload();
    } catch (error) {
      say(feedback, error.message, true);
      sent.disabled = false;
    }
  });
  actions.append(copy, sent, optOut);
  const draft = el('details', { open: Boolean(edited) || null }, el('summary', {}, chip('Draft', 'warn'), el('span', { text: ' Not sent. Edit it, send it yourself, then mark it sent.' })),
    el('div', { class: 'portal-form' }, wait, el('label', {}, 'Subject', subject), el('label', {}, 'Email text', body)));
  draft.addEventListener('toggle', () => { if (draft.open) load(); });
  return el('li', {}, head, draft, actions);
}

function roleCard(role, reload, feedback) {
  const title = el('h3', { text: role.role + ' at ' + role.company });
  const meta = el('p', { class: 'crm-meta', text: (role.customerName || 'Customer') + ' · applied ' + when(role.appliedAt) + (role.status === 'interview' ? ' · interview' : '') });
  const list = role.contacts.length
    ? el('ul', { class: 'portal-list' }, ...role.contacts.map((contact) => contactItem(role, contact, reload, feedback)))
    : el('p', { class: 'empty', text: 'No contacts for this employer yet.' });
  return el('li', {}, el('details', { open: role.contacts.some((c) => !c.sent) || null },
    el('summary', {}, title, ' ', chip(role.contacts.length + (role.contacts.length === 1 ? ' contact' : ' contacts'), role.contacts.length ? 'good' : 'muted')),
    meta, list));
}

function start(session) {
  if (!root || !session.can.has('ops')) return;
  const list = el('ul', { class: 'portal-list', 'data-compact': '8' });
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const totals = el('p', { class: 'crm-meta' });
  const onlyWith = el('input', { type: 'checkbox', id: 'hc-only-with', checked: true });
  const refresh = el('button', { type: 'button', class: 'button secondary', text: 'Refresh' });
  let data = null;
  const draw = () => {
    if (!data) return;
    const roles = onlyWith.checked ? data.roles.filter((r) => r.contacts.length) : data.roles;
    list.replaceChildren(...(roles.length ? roles.map((role) => roleCard(role, reload, feedback))
      : [el('li', { class: 'empty', text: onlyWith.checked ? 'No sent role has a hiring contact yet.' : 'No sent roles yet.' })]));
    const c = data.counts;
    totals.textContent = c.roles + ' sent roles, ' + c.withContacts + ' with contacts · ' + c.contacts + ' contacts · ' + c.sent + ' sent by hand · '
      + c.doNotContact + ' on the do-not-contact list';
  };
  async function reload() {
    try {
      data = await api('/api/staff/hiring-contacts');
      draw();
    } catch (error) {
      say(feedback, error.message, true);
    }
  }
  refresh.addEventListener('click', reload);
  onlyWith.addEventListener('change', draw);
  root.replaceChildren(el('h2', { text: 'Hiring contacts' }),
    el('p', { text: 'HR, talent and hiring-manager contacts for each role we have sent, team only. Every email here is a draft: nothing is sent '
      + 'from this page. Edit it, send it yourself from your GradHarbour address, then mark it sent. One message per contact per role.' }),
    el('div', { class: 'button-row' }, refresh), el('p', {}, el('label', {}, onlyWith, ' Only roles with contacts')), totals, feedback, list);
  // The first load waits for the tab, like Contacts (staff-contacts.js): most console visits never open it.
  const view = root.closest('.s-view');
  let started = false;
  const open = () => {
    if (started || !view?.classList.contains('is-active')) return;
    started = true;
    reload();
  };
  new MutationObserver(open).observe(view, { attributes: true, attributeFilter: ['class'] });
  open();
}

whenStaffReady(start);
