// Operations > Hiring contacts > By role (server/applydesk-contacts.mjs). Team only. For each role the team has sent, the employer's
// HR and talent contacts first, then the hiring manager for the role's function, then the hiring inbox, each with how sure
// we are of the address in words. Each role is one short row that opens. "Write" makes the email for this role and this person from
// the customer's record (server/outreach.mjs), to look at, to change and to send by hand. Nothing here sends email. "Do not contact" puts
// the address on the do-not-contact list for good, here and in the DSM Ops Console. The list loads when By role is opened.
import { api, byId, link, plainText, refocus } from '/portal-shared.js';
import { chip, el, say, when, whenStaffReady } from '/staff-crm-kit.js';
import { customerButtons, isOld, keepFocus, onTabOpen, pause, shortList, time } from '/staff-desk.js';
import { whenShown } from '/staff-views.js';

const root = byId('hc-root');
// Every contact as it was last drawn, by role and contact. One that did not change stays as it is, with its email open, so a change
// at one leaves whoever reads or writes another one where they are.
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
  const who = [contact.fullName, contact.title].filter(Boolean).join(', ');
  const note = noteFor(key);
  // Written to before, about another role: the team decides if a second message is right.
  const before = !contact.sent && contact.lastSent
    ? chip('Already written to on ' + when(contact.lastSent.at), 'warn', 'By ' + contact.lastSent.by + ', about another role') : null;
  const head = [el('p', { class: 'crm-msg-head' }, el('strong', { text: who || contact.kindLabel }), el('span', { class: 'crm-chips' },
    contact.sent ? chip('Written to', 'good') : null, chip(contact.verificationLabel, VERIFY_TONE[contact.verification] || 'muted', 'How sure we are of this address'), before)),
  el('p', { class: 'crm-meta', text: [who ? contact.kindLabel : '', contact.email, contact.sent ? 'written to for this job by ' + contact.sent.by + ', ' + when(contact.sent.at) : ''].filter(Boolean).join(' · ') })];
  const optOut = el('button', { type: 'button', class: 'button secondary', text: 'Do not contact', onclick: () => {
    if (!window.confirm('Put ' + contact.email + ' on the do-not-contact list for good? This removes the contact here and in the DSM Ops Console.')) return;
    press(optOut, '/api/staff/hiring-contacts/do-not-contact', { contactId: contact.id }, note, () => [role.matchId, contact.email + ' is on the do-not-contact list.']);
  } });
  const firm = el('button', { type: 'button', class: 'button secondary', text: 'Nobody at this company', onclick: () => {
    if (!window.confirm('Never write to anybody at ' + role.company + ' again, for every customer?')) return;
    press(firm, '/api/staff/hiring-contacts/do-not-contact', { contactId: contact.id, company: true }, note, () => [role.matchId, 'Nobody at ' + role.company + ' gets an email any more.']);
  } });
  const buttons = el('div', { class: 'portal-actions' }, optOut, firm), place = el('div');
  if (contact.sent || contact.missing) return el('li', {}, head, contact.sent ? null : el('p', { class: 'crm-why', text: contact.missing + '. Fill it in under People.' }), note, buttons);
  // The email is made when somebody asks for it, and the same one is there again for the next person who opens it.
  const write = el('button', { type: 'button', class: 'button secondary', text: 'Write', onclick: async () => {
    write.disabled = true;
    say(note, '');
    try {
      const [{ mail }, { mailCard }] = await Promise.all([api('/api/staff/outreach/mails', { method: 'POST', data: { matchId: role.matchId, contactId: contact.id } }), import('/staff-outreach-kit.js')]);
      place.replaceChildren(mailCard(mail, { tag: 'div', head: false, byHand: true, changed: (now) => { if (['sent', 'stopped'].includes(now.state)) press.again(key, now.state === 'sent' ? 'Noted as sent by you.' : 'Left out. Write makes a new one.'); } }));
      write.remove();
      place.tabIndex = -1;
      place.focus({ preventScroll: true });
    } catch (error) { say(note, error.message, true); write.disabled = false; refocus(write, note, true); }
  } });
  buttons.prepend(write);
  return el('li', {}, head, place, note, buttons);
}

// How far this role is: who still has to be written to, or that it is done.
function roleState(role) {
  const toWrite = role.contacts.filter((contact) => !contact.sent && !contact.missing).length;
  if (toWrite) return chip(toWrite + ' to write', 'info');
  if (!role.contacts.length) return chip('No contact yet');
  return role.contacts.every((contact) => contact.sent) ? chip('Written', 'good') : chip('Something is missing', 'warn');
}

function roleRow(role, press) {
  const details = el('details', { open: opened.has(role.matchId) || null },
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
  const refresh = el('button', { type: 'button', class: 'button secondary lk-refresh', text: 'Refresh' });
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
    whenShown(() => found.row.scrollIntoView({ block: 'center' }));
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
      totals.textContent = [c.withContacts + ' of ' + c.roles + (c.roles === 1 ? ' sent role' : ' sent roles') + ' with a contact', c.sent + (c.sent === 1 ? ' email' : ' emails'),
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
    refocus(button, at, true); // whoever is writing in another email by now stays there
  }
  // An email was marked as sent, or left out: the list shows how it stands now.
  press.again = async (key, words) => {
    items.delete(key);
    await reload();
    const line = notes.get(key), at = line?.isConnected ? line : feedback;
    say(at, words);
    at.focus({ preventScroll: true });
  };
  search.addEventListener('input', paint);
  onlyWith.addEventListener('change', paint);
  refresh.addEventListener('click', () => { say(feedback, ''); reload(); });
  root.replaceChildren(el('h2', { text: 'By role' }),
    el('p', { text: 'For one job and one person. Nothing is sent from here: copy the email, send it from the customer\'s own mailbox, then say here that it was sent.' }), refresh,
    el('div', { class: 'crm-toolbar', role: 'search', 'aria-label': 'Find a role' }, el('label', { class: 'crm-grow' }, 'Search', search),
      el('label', { class: 'crm-check' }, onlyWith, 'Only roles with contacts')), totals, feedback, list);
  // The list waits for the tab: most console visits never open it.
  onTabOpen(root, () => { if (isOld(askedAt) && !linked()) reload(); });
  const follow = () => { const id = linked(); if (id) reload().then(() => { if (linked() === id) showLinked(id); }); };
  window.addEventListener('hashchange', follow);
  follow();
}

whenStaffReady(start);
