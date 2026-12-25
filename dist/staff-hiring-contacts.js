// Operations > Hiring contacts (server/applydesk-contacts.mjs). Team only. For each role the team has sent, the employer's
// HR and talent contacts first, then the hiring manager for the role's function, then the hiring inbox, each with how sure
// we are of the address in words. Each role is one short row that opens. Each contact has an email draft written from the
// customer's record and the role, marked Draft. Nothing here sends email: a team member copies the draft, edits it and sends it
// by hand from a GradHarbour address, then presses "Mark sent by hand" (one message per contact per role). "Do not contact" puts
// the address on the do-not-contact list for good, here and in the DSM Ops Console. The list loads when the tab opens, a draft
// when it is opened.
import { api, byId, link, plainText, refocus } from '/portal-shared.js';
import { chip, copy, el, say, when, whenStaffReady } from '/staff-crm-kit.js';
import { customerButtons, isOld, keepFocus, onTabOpen, pause, shortList, time } from '/staff-desk.js';

const root = byId('hc-root');
// What the team typed in a draft, by role and contact: a contact that changed is drawn again, and without this an edit in its draft was
// lost (QA 23 Dec 2026). It lasts until this page is closed.
const edits = new Map();
// Every contact as it was last drawn, by role and contact. One that did not change stays as it is, with its draft open, so marking one
// email as sent leaves whoever reads or writes another one where they are.
const items = new Map();
// The roles someone opened, for the same reason, and the line under each role and contact that says what a button did there: the top of
// the page can be far away.
const opened = new Set();
const notes = new Map();
const VERIFY_TONE = { printed: 'good', vendor: 'good', pattern: 'warn', unknown: 'muted' };
const noteFor = (key) => {
  const note = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  notes.set(key, note);
  return note;
};

// press(button, path, data, note, done): asks the server once and draws the list again; done() gives the place and the words after it.
function contactItem(role, contact, press) {
  const key = role.matchId + '|' + contact.id;
  const state = JSON.stringify(contact);
  if (items.get(key)?.state !== state) items.set(key, { state, item: drawContact(role, contact, key, press) });
  return items.get(key).item;
}
function drawContact(role, contact, key, press) {
  const ids = { matchId: role.matchId, contactId: contact.id };
  const who = [contact.fullName, contact.title].filter(Boolean).join(', ');
  const note = noteFor(key);
  // Written to before, about another role: the team decides if a second message is right.
  const before = !contact.sent && contact.lastSent
    ? chip('Already written to on ' + when(contact.lastSent.at), 'warn', 'By ' + contact.lastSent.by + ', about another role') : null;
  const head = [el('p', { class: 'crm-msg-head' }, el('strong', { text: who || contact.kindLabel }), el('span', { class: 'crm-chips' },
    contact.sent ? chip('Sent by hand', 'good') : null, chip(contact.verificationLabel, VERIFY_TONE[contact.verification] || 'muted', 'How sure we are of this address'), before)),
  el('p', { class: 'crm-meta', text: [who ? contact.kindLabel : '', contact.email, contact.sent ? 'sent by ' + contact.sent.by + ', ' + when(contact.sent.at) : ''].filter(Boolean).join(' · ') })];
  const optOut = el('button', { type: 'button', class: 'button secondary', text: 'Do not contact', onclick: () => {
    if (!window.confirm('Put ' + contact.email + ' on the do-not-contact list for good? This removes the contact here and in the DSM Ops Console.')) return;
    press(optOut, '/api/staff/hiring-contacts/do-not-contact', { contactId: contact.id }, note, () => {
      for (const kept of [...edits.keys()]) if (kept.endsWith('|' + contact.id)) edits.delete(kept);
      return [role.matchId, contact.email + ' is on the do-not-contact list.'];
    });
  } });
  if (contact.sent || !contact.canDraft) {
    return el('li', {}, head, contact.sent ? null : el('p', { class: 'crm-why', text: 'No draft: the customer\'s record has no name.' }),
      note, el('div', { class: 'portal-actions' }, optOut));
  }
  const edited = edits.get(key);
  const subject = el('input', { name: 'subject', maxlength: '180', value: edited?.subject || '' });
  const body = el('textarea', { name: 'body', rows: '12', maxlength: '6000' });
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
      const { draft } = await api('/api/staff/hiring-contacts/draft?' + new URLSearchParams(ids));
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
  const draft = el('details', { class: 's-fold', open: Boolean(edited) || null }, el('summary', {}, chip('Draft', 'warn'), 'Read and edit'),
    el('div', { class: 'portal-form crm-draft-form' }, wait, el('label', {}, 'Subject', subject), el('label', {}, 'Email text', body)));
  draft.addEventListener('toggle', () => { if (draft.open) load(); });
  const copied = el('button', { type: 'button', class: 'button secondary', text: 'Copy draft', onclick: async () => {
    if (!await load()) { say(note, 'The draft did not load. Try again.', true); return; }
    const done = await copy('To: ' + contact.email + '\nSubject: ' + subject.value + '\n\n' + body.value);
    // Some browsers copy only right after a press, and the text may have come later than that: it is on screen then, to copy by hand.
    if (!done) draft.open = true;
    say(note, done ? 'Draft copied. Send it yourself from your GradHarbour address, then press Mark sent by hand.'
      : 'Copy did not work in this browser. Select the text and copy it by hand.', !done);
  } });
  const sent = el('button', { type: 'button', class: 'button secondary', text: 'Mark sent by hand', onclick: () => press(sent, '/api/staff/hiring-contacts/sent', ids, note, () => {
    edits.delete(key);
    return [key, 'Marked as sent by you. One message per contact per role, so this draft is closed.'];
  }) });
  return el('li', {}, head, draft, note, el('div', { class: 'portal-actions' }, copied, sent, optOut));
}

// How far this role is: who still has to be written to, or that it is done.
function roleState(role) {
  const toWrite = role.contacts.filter((contact) => contact.canDraft).length;
  if (toWrite) return chip(toWrite + ' to write', 'info');
  if (!role.contacts.length) return chip('No contact yet');
  return role.contacts.every((contact) => contact.sent) ? chip('Written', 'good') : chip('No draft', 'warn');
}

function roleRow(role, press) {
  const details = el('details', { open: opened.has(role.matchId) || [...edits.keys()].some((key) => key.startsWith(role.matchId + '|')) || null },
    el('summary', {}, el('span', { class: 'crm-msg-head' }, el('h3', { text: role.role + ' at ' + role.company }), el('span', { class: 'crm-chips' }, roleState(role))),
      el('span', { class: 'crm-meta' }, (role.customerName || 'Customer') + ' · applied ', time(role.appliedAt), role.status === 'interview' ? ' · interview' : '')),
    el('div', { class: 'crm-draft-form' }, noteFor(role.matchId),
      el('div', { class: 'crm-customer' }, customerButtons({ id: role.candidateId, tab: 'jobs', part: 'jobs', job: role.matchId }), link('Job advert', role.url, { external: true, buttonStyle: 'secondary' })),
      role.contacts.length ? el('ul', { class: 'portal-list hc-people' }, role.contacts.map((contact) => contactItem(role, contact, press)))
        : el('p', { class: 'crm-meta', text: 'No contacts for this employer yet.' })));
  details.addEventListener('toggle', () => { if (details.open) opened.add(role.matchId); else opened.delete(role.matchId); });
  return el('li', { class: 'crm-draft' }, details);
}

function start(session) {
  if (!root || !session.can.has('ops')) return;
  const list = el('ul', { class: 'portal-list' });
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  const totals = el('p', { class: 'crm-counts' });
  const search = el('input', { type: 'search', id: 'hc-search', maxlength: '80', autocomplete: 'off' });
  const onlyWith = el('input', { type: 'checkbox', id: 'hc-only-with', checked: true });
  const refresh = el('button', { type: 'button', class: 'button secondary', text: 'Refresh' });
  // The rows as they were last loaded, with the words a search looks in. The search and the tick box show other rows of the same list, so
  // an open draft stays open.
  let rows = null;
  let askedAt = 0;
  const paint = () => {
    if (!rows) return;
    const wanted = plainText(search.value).trim();
    const shown = rows.filter(({ role, words }) => (!onlyWith.checked || role.contacts.length) && (!wanted || words.includes(wanted))).map(({ row }) => row);
    for (const row of shown) row.hidden = false;
    list.replaceChildren(...(shown.length ? shortList(shown, 'hiring-roles', 10)
      : [el('li', { class: 'empty', text: wanted ? 'No sent role matches this search.' : onlyWith.checked ? 'No sent role has a hiring contact yet.' : 'No sent roles yet.' })]));
  };
  // The role of an address (#hiring-contacts?role=): opened, in sight, and the keyboard on it. A search or the tick box may not hide it.
  const linked = () => (location.hash.startsWith('#hiring-contacts?') ? new URLSearchParams(location.hash.split('?')[1]).get('role') || '' : '');
  function showLinked(id) {
    const found = rows?.find(({ role }) => role.matchId === id);
    if (!rows) return;
    if (!found) { say(feedback, 'This role is not here. It was deleted, taken back, or is not at an employer any more.', true); feedback.focus(); return; }
    say(feedback, '');
    search.value = '';
    if (!found.role.contacts.length) onlyWith.checked = false;
    rows = [found, ...rows.filter((row) => row !== found)]; // the list shows its first ten
    paint();
    const details = found.row.querySelector('details');
    details.open = true;
    found.row.scrollIntoView({ block: 'center' });
    details.querySelector('summary').focus({ preventScroll: true });
  }
  async function reload() {
    askedAt = Date.now();
    const resume = pause(refresh);
    try {
      const data = await api('/api/staff/hiring-contacts' + (linked() ? '?role=' + encodeURIComponent(linked()) : ''));
      for (const note of notes.values()) say(note, '');
      keepFocus(list, () => {
        rows = data.roles.map((role) => ({ role, row: roleRow(role, press),
          words: plainText([role.role, role.company, role.customerName, ...role.contacts.flatMap((contact) => [contact.fullName, contact.email])].filter(Boolean).join('\n')) }));
        paint();
      });
      const c = data.counts;
      totals.textContent = [c.withContacts + ' of ' + c.roles + (c.roles === 1 ? ' sent role' : ' sent roles') + ' with a contact', c.sent + ' sent by hand',
        c.doNotContact ? c.doNotContact + ' on the do-not-contact list' : ''].filter(Boolean).join(' · ');
      if (feedback.hasAttribute('data-error')) say(feedback, '');
    } catch (error) {
      askedAt = 0;
      say(feedback, error.message, true);
    } finally { resume(); }
  }
  async function press(button, path, data, note, done) {
    button.disabled = true;
    say(note, '');
    let place;
    let failed = false;
    try {
      await api(path, { method: 'POST', data });
      place = done();
    } catch (error) {
      // A teammate was first: the list shows how it stands now, with the reason. Anything else is said here and can be tried again.
      if (![404, 409].includes(error.status)) {
        say(note, error.message, true);
        button.disabled = false;
        refocus(button, note, true);
        return;
      }
      failed = true;
      place = [data.matchId ? data.matchId + '|' + data.contactId : '', error.message];
    }
    await reload();
    button.disabled = false;
    const line = notes.get(place[0]);
    const at = line?.isConnected ? line : feedback;
    say(at, place[1], failed);
    refocus(button, at, true); // whoever is writing in another draft by now stays there
  }
  search.addEventListener('input', paint);
  onlyWith.addEventListener('change', paint);
  refresh.addEventListener('click', () => { say(feedback, ''); reload(); });
  root.replaceChildren(el('h2', { text: 'Hiring contacts' }),
    el('p', { text: 'Every email is a draft, nothing is sent from here: copy it, send it from your GradHarbour address, then mark it sent.' }), refresh,
    el('div', { class: 'crm-toolbar', role: 'search', 'aria-label': 'Find a role' }, el('label', { class: 'crm-grow' }, 'Search', search),
      el('label', { class: 'crm-check' }, onlyWith, 'Only roles with contacts')), totals, feedback, list);
  // The list waits for the tab: most console visits never open it.
  onTabOpen(root, () => { if (isOld(askedAt) && !linked()) reload(); });
  const follow = () => { const id = linked(); if (id) reload().then(() => { if (linked() === id) showLinked(id); }); };
  window.addEventListener('hashchange', follow);
  follow();
}

whenStaffReady(start);
