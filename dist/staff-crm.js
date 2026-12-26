// Operations CRM screens (docs/CRM.md):
// - Messages > Website: every website form with the date filter, status, form type, spam view, search, counts and "waiting" badges.
//   "All in one" (staff-inbox.js) shows the same messages with the same buttons.
// - The person sheet: one timeline per email address, reply templates, and one-click Gmail, WhatsApp, LinkedIn and task.
// - Growth: the leads pipeline board (drag a card to change its stage, every open lead shows its next step), leads by
//   channel, and a tracked-link builder for each social channel.
// The server checks the role on every request; hiding a button here is presentation only.
import { api, button, byId, link, dateLabel, refocus } from '/portal-shared.js';
import { openSheet, closeSheet, bindTips, clickable } from '/dash-detail.js';
import {
  whenStaffReady, whenViewOpens, el, chip, say, answerList, when, dayLabel, dublinDay, waitingChip, dateFilter, templates, fill, realName,
  gmailCompose, gmailThread, whatsappText, linkedinSearch, copy, openPerson, newTask, draggable, dropTarget, remember, recall,
} from '/staff-crm-kit.js';
import { customerLine, dayAndTime, foldFilters, forget, inSight, isOld, keepPlace, noContact, onNews, onScreen, onTabOpen, panelCount, pause, redraw, shared, shortList, shortWhen, stopLine, time } from '/staff-desk.js';
import { showViewFor } from '/staff-views.js';
import { workBadge, workMenu, workName } from '/staff-give.js';

const plural = (count, word) => count.toLocaleString('en-IE') + ' ' + word + (count === 1 ? '' : 's');
let me = null;

// ---------- Messages ----------
const ENQUIRY_STATUS = { new: ['New', 'info'], replied: ['Replied', 'good'], closed: ['Closed', 'muted'] };
// Refused before saving, so only their daily counts exist (crmScreen in server/crm.mjs).
const BLOCKED = [['bot', 'bot', 'bots'], ['fake_email', 'fake email', 'fake emails'], ['disposable_email', 'throwaway email', 'throwaway emails'],
  ['typo_email', 'misspelled email', 'misspelled emails']];
// Saved, but an email was held back by a daily limit or refused by the sender (crmCountCapped in server/crm.mjs).
const NOT_EMAILED = [['receipt_capped', 'customer receipt (daily limit)', 'customer receipts (daily limit)'],
  ['alert_capped', 'team alert (daily limit)', 'team alerts (daily limit)'], ['code_mail_resend_failed', 'log-in code Resend refused', 'log-in codes Resend refused']];
const messages = {
  list: byId('staff-enquiries'), more: byId('more-enquiries'), feedback: byId('enquiry-feedback'), counts: byId('enquiry-counts'),
  refresh: byId('refresh-enquiries'), filters: byId('enquiry-filters'), status: byId('enquiry-status'), form: byId('enquiry-form'),
  spam: byId('enquiry-spam'), whose: byId('enquiry-whose'), search: byId('enquiry-search'), tab: document.querySelector('#staff-tabs a[href="#messages"]'),
  cursor: null, loading: false, busy: false, ticket: 0, askedAt: 0, dates: null, kit: null, open: new Set(), countFilters: () => {},
};
// Where a message stands: in its own list, or in "All in one" (staff-inbox.js passes its own place). feedback: the line that says what a
// button did. reload: loads that list again, true when it did.
const ownList = { feedback: messages.feedback, reload: () => loadMessages() };

// How many website messages are still new (spam left out): on the Messages tab in the menu and on the switch in Messages.
// The menu counts what the page shows as "Needs a reply": the website, WhatsApp, and the questions of customers for those who may read them.
export function showWaiting({ waiting, alsoWaiting } = {}) {
  const tab = messages.tab;
  if (Number.isInteger(waiting)) panelCount('enquiries', waiting);
  const total = waiting + (alsoWaiting?.whatsapp || 0) + (me.can.has('ops') ? alsoWaiting?.support || 0 : 0);
  if (!tab || !Number.isInteger(total)) return;
  let badge = tab.querySelector('.s-count');
  if (!badge) tab.append(badge = el('span', { class: 's-count' }));
  badge.hidden = !total;
  badge.textContent = total > 99 ? '99+' : String(total);
  tab.setAttribute('aria-label', total ? 'Messages, ' + total + (total === 1 ? ' waits' : ' wait') : 'Messages');
}

// How many wait is on the switch above the list (showWaiting), so it is not said again here.
function showCounts({ total, spam, blocked = {}, held: heldMail = {} }) {
  const m = messages;
  const range = m.dates.describe();
  const parts = [plural(total, 'message') + (range ? ' ' + range : '')];
  const stopped = BLOCKED.filter(([key]) => blocked[key]).map(([key, one, many]) => blocked[key] + ' ' + (blocked[key] === 1 ? one : many));
  if (stopped.length) parts.push('blocked before saving: ' + stopped.join(', '));
  const held = NOT_EMAILED.filter(([key]) => heldMail[key]).map(([key, one, many]) => heldMail[key] + ' ' + (heldMail[key] === 1 ? one : many));
  if (held.length) parts.push('not emailed: ' + held.join(', '));
  m.counts.replaceChildren(parts.join(' · '));
  if (spam && m.spam.value === 'hide') {
    m.counts.append(' · ', el('button', { type: 'button', class: 'crm-link', text: plural(spam, 'spam message') + ' hidden', onclick: () => {
      m.spam.value = 'only';
      saveMessageFilters();
      loadMessages();
    } }));
  }
}

function saveMessageFilters() {
  const m = messages;
  remember('gh-crm-messages', { status: m.status.value, form: m.form.value, spam: m.spam.value, whose: m.whose.value });
}

// A reply drafted from the templates in Settings. Booked calls get a plain note instead of an invitation to book.
function draftFor(kit, type, person) {
  if (type === 'intro-call' || type === 'session') {
    return { subject: 'Your call with GradHarbour', body: fill('Hi {first_name},\n\n\n\nBest wishes,\nGradHarbour', person, kit.links) };
  }
  const email = kit.templates.filter((template) => template.channel === 'email');
  const template = email.find((item) => item.id === (type === 'fit-check' ? 'fit-check' : 'reply')) || email[0];
  return { subject: fill(template?.subject || 'Your message to GradHarbour', person, kit.links), body: fill(template?.body || 'Hi {first_name},\n\n', person, kit.links) };
}

// A button that changes one message, then reloads the list it stands in and says there what it did. Only one change runs at a time.
function messageAction(actions, place, label, request, { question = '', done = 'Message updated.' } = {}) {
  const pressed = button(label, async () => {
    const m = messages;
    if (m.busy || m.loading || (question && !window.confirm(question))) return;
    m.busy = true;
    for (const control of actions.querySelectorAll('button')) control.disabled = true;
    try {
      await request();
      forget('/api/staff/contact');
      document.dispatchEvent(new CustomEvent('gh:inbox-changed', { detail: 'website' })); // the other list and the numbers
      say(place.feedback, await place.reload() ? done : done + ' Press Refresh to see it in the list.');
    } catch (error) {
      say(place.feedback, error.message, true);
    } finally {
      m.busy = false;
      for (const control of actions.querySelectorAll('button')) control.disabled = false;
      refocus(pressed, place.feedback, true); // whoever went on with something else stays there
    }
  });
  return pressed;
}

export function messageRow(entry, { place = ownList, kit = messages.kit } = {}) {
  const m = messages;
  const details = entry.details || { title: 'Message', type: 'message', fields: entry.email ? [['Email', entry.email]] : [], text: entry.message };
  const who = entry.name || entry.email || 'Website visitor';
  const [label, tone] = ENQUIRY_STATUS[entry.status] || [entry.status, 'muted'];
  const spam = entry.spamStatus === 'spam';
  // In its own list each message is one short row: who, what kind, its chips, and a line with the day and what they wrote. The answers and
  // the actions open under it, like an inbox, and stay open when the list reloads after an action. In "All in one" the message stands
  // open beside the list, so its name is a plain heading there.
  const folds = place === ownList;
  const open = !folds || m.open.has(entry.id);
  // "Direct or unknown" says nothing, so it is left out (as in the alert emails, server/crm.mjs).
  const source = entry.sourceLabel && entry.source !== 'direct' ? 'From ' + entry.sourceLabel : '';
  const bodyId = 'msg-' + String(entry.id).replace(/[^A-Za-z0-9_-]/g, '');
  const body = el('div', { class: 'crm-msg-body', id: folds ? bodyId : null, hidden: !open },
    el('p', { class: 'crm-meta', text: [folds ? '' : details.title, when(entry.createdAt), source && source + (entry.sourceDetail ? ' (' + entry.sourceDetail + ')' : ''),
      entry.repliedBy ? 'replied by ' + entry.repliedBy + (entry.repliedAt ? ' on ' + when(entry.repliedAt) : '') : ''].filter(Boolean).join(' · ') }));
  const preview = folds ? el('p', { class: 'crm-msg-preview', hidden: open }, time(entry.createdAt),
    ...[source, previewOf(details)].filter(Boolean).map((text) => ' · ' + text)) : null;
  const toggle = folds ? el('button', { type: 'button', class: 'crm-msg-toggle', 'aria-expanded': String(open), 'aria-controls': bodyId, text: who + ' · ' + details.title }) : null;
  toggle?.addEventListener('click', () => {
    const next = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(next));
    body.hidden = !next;
    preview.hidden = next;
    if (next) m.open.add(entry.id); else m.open.delete(entry.id);
  });
  // Who has it, while it waits.
  const work = entry.status === 'new' && !spam ? { kind: 'website', id: entry.id, own: entry.own, lead: entry.lead, person: entry.person, who } : null;
  const row = el(folds ? 'li' : 'div', { 'data-id': entry.id, 'data-at': entry.createdAt, class: 'crm-msg' + (spam ? ' is-spam' : '') + (entry.status === 'new' && !spam ? ' is-new' : '') },
    el('div', { class: 'crm-msg-head' }, folds ? el('h3', {}, toggle) : el('h3', { text: who }),
      el('div', { class: 'crm-chips' }, work && workBadge(work), chip(label, tone), entry.status === 'new' && !spam ? waitingChip(entry.createdAt) : null,
        spam ? chip('Spam', 'bad') : entry.spamStatus === 'suspect' ? chip('Possible spam', 'warn') : null)),
    preview, body);
  if (entry.spamReasons && entry.spamStatus !== 'clean') body.append(el('p', { class: 'crm-why', text: 'Spam check: ' + entry.spamReasons }));
  // The name is the heading of the message, so it does not stand here once more.
  body.append(answerList(details.fields.filter(([name, value]) => name !== 'Name' || value !== who), { list: details.list || [], listLabel: 'Fixes to email', text: details.text || '' }));

  const actions = el('div', { class: 'portal-actions' });
  const add = (...items) => actions.append(...items.filter(Boolean));
  const person = { name: entry.name, email: entry.email };
  const thread = entry.gmailThread || entry.replyThread;
  if (entry.email && kit) {
    // A new message waits for this one button, so it is the blue one.
    const style = { external: true, buttonStyle: entry.status === 'new' && !spam ? 'primary' : 'secondary' };
    if (thread) add(link('Open Gmail thread', gmailThread(kit.mailbox, thread), style));
    else {
      const draft = draftFor(kit, details.type, person);
      add(link('Reply in Gmail', gmailCompose(kit.mailbox, entry.email, draft.subject, draft.body), style));
    }
  }
  if (entry.email) add(button('Person and history', () => openPerson(entry.email)));
  if (entry.whatsapp) {
    const hello = kit?.templates.find((template) => template.channel === 'whatsapp');
    add(link('WhatsApp', whatsappText(entry.whatsapp, hello ? fill(hello.body, person, kit.links) : ''), { external: true, buttonStyle: 'secondary' }));
  }
  const meet = details.fields.find(([name]) => name === 'Google Meet')?.[1];
  if (meet) add(link('Join Google Meet', meet, { external: true, buttonStyle: 'secondary' }));
  if (me.can.has('tasks')) add(button('Make a task', () => newTask({ title: 'Reply to ' + who, contactEmail: entry.email || '', enquiryId: entry.id })));
  const path = '/api/staff/contact/' + encodeURIComponent(entry.id);
  const setStatus = (text, status) => messageAction(actions, place, text, () => api(path, { method: 'PATCH', data: { status, previousStatus: entry.status } }));
  if (entry.status === 'new') add(setStatus('Mark replied', 'replied'));
  add(entry.status === 'closed' ? setStatus('Reopen', 'new') : setStatus('Mark closed', 'closed'));
  const markSpam = (value) => messageAction(actions, place, value ? 'Mark spam' : 'Not spam',
    () => api(path + '/spam', { method: 'PATCH', data: { spam: value } }), { done: value ? 'Moved to the Spam view.' : 'Marked not spam.' });
  if (entry.spamStatus !== 'clean') add(markSpam(false));
  // Rare or risky actions wait behind "More", so each row shows its next step first.
  const rare = [];
  const give = work && workMenu(work);
  if (give) { give.classList.remove('compact'); rare.push(give); }
  if (!spam) rare.push(markSpam(true));
  const callStatus = details.fields.find(([name]) => name === 'Status')?.[1];
  if (entry.callId && callStatus === 'Booked' && me.can.has('ops')) {
    // The guest is emailed only through the Gmail bridge (crm-booking.mjs crmCancelJobs). Without it, staff tell them.
    const emailed = Boolean(kit?.bridge);
    // A cancelled call can move its lead back to Contacted (crmLeadAfterCancel), so the leads board loads again too.
    const cancel = async () => {
      await api('/api/staff/intro-calls/' + encodeURIComponent(entry.callId), { method: 'PATCH', data: { status: 'cancelled' } });
      leadsChanged();
    };
    rare.push(messageAction(actions, place, 'Cancel call', cancel,
      emailed ? { question: 'Cancel this call? The guest gets an email with a link to book again.', done: 'Call cancelled. The guest will get an email.' }
        : { question: 'Cancel this call? No email goes to the guest automatically, so tell them yourself.', done: 'Call cancelled. Email the guest to let them know.' }));
  }
  if (me.can.has('delete')) {
    const remove = messageAction(actions, place, 'Delete', () => api(path, { method: 'DELETE' }), { question: 'Permanently delete this website message?', done: 'Message deleted.' });
    remove.classList.add('ct-danger');
    rare.push(remove);
  }
  if (rare.length) {
    const more = button('More', () => {
      const open = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Less' : 'More';
      for (const item of rare) item.hidden = !open;
    });
    more.classList.add('crm-more');
    more.setAttribute('aria-expanded', 'false');
    for (const item of rare) item.hidden = true;
    add(more, ...rare);
  }
  body.append(actions);
  return row;
}

// The first words of a message in a list: what the person wrote, or else the answers that say most (not name and email,
// which are already in the title).
export function previewOf(details) {
  if (details.text) return details.text.replace(/\s+/g, ' ').trim();
  return (details.fields || []).filter(([name, value]) => value && !['Name', 'Email'].includes(name)).slice(0, 4)
    .map(([name, value]) => name + ': ' + value).join(' · ');
}

// fresh: ask again even when an answer from the last minute is there (Refresh, a filter, a change just made).
// news: read by itself, so the older ones that were loaded stay, and so does the line above the list. It says whether the answer may
// be drawn (onNews).
async function loadMessages({ append = false, fresh = true, news = null } = {}) {
  const m = messages;
  if (append && (!m.cursor || m.loading)) return false;
  const ticket = ++m.ticket;
  const query = m.dates.query(new URLSearchParams({ status: m.status.value, form: m.form.value, spam: m.spam.value, ...(m.whose.value ? { whose: m.whose.value } : {}) }));
  const search = m.search.value.trim();
  if (search) query.set('q', search);
  if (append) for (const [key, value] of Object.entries(m.cursor)) query.set(key, value);
  m.loading = true;
  m.countFilters();
  if (!append) m.askedAt = Date.now();
  m.list.setAttribute('aria-busy', 'true');
  const resume = pause(m.more, m.refresh);
  let first = null; // of the older messages that came in
  if (!news) say(m.feedback, '');
  try {
    const [result, kit] = await Promise.all([shared('/api/staff/contact?' + query, { fresh }), templates().catch(() => null)]);
    if (ticket !== m.ticket || (news && !news())) return false;
    m.kit = kit;
    showWaiting(result);
    showCounts(result);
    // After news a message that says the same keeps its row, with what is open in it.
    const before = new Map(news ? [...m.list.children].map((row) => [row.said, row]) : []);
    const rows = result.enquiries.map((entry) => {
      const said = JSON.stringify(entry);
      return before.get(said) || Object.assign(messageRow(entry), { said });
    });
    if (append) {
      m.list.append(...rows);
      first = rows[0]?.querySelector('button');
    } else {
      const empty = m.spam.value === 'only' ? 'No spam in these dates.' : 'No website messages match these filters.';
      const last = result.enquiries.at(-1)?.createdAt;
      const older = news && result.next ? [...m.list.children].filter((row) => row.dataset.at < last) : [];
      keepPlace(m.list, () => redraw(m.list, ...(rows.length ? [...rows, ...older] : [el('li', { class: 'empty', text: empty })])));
      if (older.length) result.next = m.cursor;
    }
    m.cursor = result.next;
    m.more.hidden = !result.next;
    if (append) say(m.feedback, rows.length ? plural(rows.length, 'older message') + ' loaded.' : 'No older messages.');
    return true;
  } catch (error) {
    if (ticket !== m.ticket || news) return false; // after news the list stays: the next news, or Refresh, asks again
    if (!append) {
      m.askedAt = 0;
      m.list.replaceChildren();
      m.cursor = null;
      m.more.hidden = true;
      m.counts.textContent = '';
    }
    say(m.feedback, error.message, true);
    return false;
  } finally {
    if (ticket === m.ticket) {
      m.loading = false;
      m.list.removeAttribute('aria-busy');
      resume(first);
    }
  }
}

function startMessages() {
  const m = messages;
  const saved = recall('gh-crm-messages') || {};
  for (const [select, value] of [[m.status, saved.status], [m.form, saved.form], [m.spam, saved.spam], [m.whose, saved.whose]]) {
    if ([...select.options].some((option) => option.value === value)) select.value = value;
  }
  m.dates = dateFilter('messages', 'all', () => loadMessages());
  byId('enquiry-dates').replaceWith(m.dates.element);
  for (const select of [m.status, m.form, m.spam, m.whose]) select.addEventListener('change', () => { saveMessageFilters(); loadMessages(); });
  let typing = 0;
  m.search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => loadMessages(), 350); });
  m.filters.addEventListener('submit', (event) => { event.preventDefault(); clearTimeout(typing); loadMessages(); });
  m.refresh.addEventListener('click', () => loadMessages());
  m.more.addEventListener('click', () => loadMessages({ append: true }));
  m.countFilters = foldFilters(m.filters, () => [m.status.value !== 'all', m.form.value !== 'all', m.spam.value !== 'hide', m.whose.value, m.dates.describe()].filter(Boolean).length);
  // The number in the menu is there from the start. The list itself, and the reply templates its buttons need, wait until the list is
  // opened: both ask for the same page of messages, so opening it in the first minute asks nothing twice.
  const countWaiting = () => shared('/api/staff/contact?status=all&form=all&spam=hide').then(showWaiting, () => {});
  countWaiting();
  onTabOpen(m.list, () => { if (isOld(m.askedAt)) loadMessages({ fresh: false }); });
  document.addEventListener('gh:open-message', ({ detail }) => { if (detail?.name) showMessagesFor(detail.name, detail.id); });
  onNews(m.list, { key: 'website', about: ({ area, customer, subject }) => (area === 'messages' && !customer) || (area === 'work' && [...m.list.children].some((row) => row.dataset.id === subject)), read: (news) => loadMessages({ fresh: false, news }), askedAt: () => m.askedAt,
    off: () => { m.askedAt = 0; countWaiting(); } });
  addEventListener('gh:work-changed', ({ detail }) => { if (m.whose.value && detail.changed.some(({ kind }) => kind === 'website')) loadMessages({ fresh: false }); });
  // Changed from "All in one", or answered by an approved email: the numbers follow now, this list when it is opened.
  document.addEventListener('gh:inbox-changed', ({ detail }) => {
    if (detail !== 'website' || onScreen(m.list)) return;
    m.askedAt = 0;
    countWaiting();
  });
}

// Shows one person's messages, by email address or name: from the person sheet, and from a call in the calendar of Tasks, with the message
// it was booked with open. Whatever the list was on before, its dates too, hides none of them.
function showMessagesFor(words, id = '') {
  const m = messages;
  m.search.value = words;
  m.status.value = 'all';
  m.form.value = 'all';
  m.spam.value = 'all';
  m.whose.value = '';
  saveMessageFilters();
  if (id) m.open.add(id);
  closeSheet();
  // The address opens the tab (staff-views.js) and the list (staff-inbox.js). When it is there already, say so again.
  if (location.hash !== '#enquiries') location.hash = '#enquiries'; else window.dispatchEvent(new Event('hashchange'));
  const dates = m.dates.element.querySelector('select');
  // The date filter remembers it, and loads the list too.
  if (dates.value !== 'all') { dates.value = 'all'; dates.dispatchEvent(new Event('change', { bubbles: true })); }
  // The keyboard goes on at that message, or at the first one when it was left at the top of the page.
  return loadMessages().then(() => {
    const row = id ? [...m.list.children].find((one) => one.dataset.id === id) : document.activeElement === document.body && m.list.firstElementChild;
    if (row) row.querySelector('button, a')?.focus({ preventScroll: true });
  });
}

// ---------- One person: timeline, templates and quick actions ----------
const ITEM_TYPE = { message: 'Form', call: 'Call', lead: 'Lead', task: 'Task' };
const ITEM_STATUS = {
  new: ['New', 'info'], replied: ['Replied', 'good'], closed: ['Closed', 'muted'], spam: ['Spam', 'bad'], booked: ['Booked', 'info'],
  done: ['Done', 'good'], no_show: ['No-show', 'warn'], cancelled: ['Cancelled', 'muted'], contacted: ['Contacted', 'info'],
  call_booked: ['Call booked', 'info'], converted: ['Customer', 'good'], todo: ['To do', 'info'], doing: ['In progress', 'warn'], waiting: ['Waiting', 'muted'],
};

function timeline(person, kit) {
  if (!person.items.length) return el('p', { class: 'crm-meta', text: 'Nothing on record for this address.' });
  return el('ol', { class: 'crm-timeline' }, shortList(person.items.map((item) => {
    const [label, tone] = item.type === 'call' && item.status === 'done' ? ['Showed up', 'good'] : ITEM_STATUS[item.status] || [item.status, 'muted'];
    const links = el('div', { class: 'portal-actions' });
    const put = (item) => { if (item) links.append(item); };
    if (item.gmailThread && kit) put(link('Gmail thread', gmailThread(kit.mailbox, item.gmailThread), { external: true, buttonStyle: 'secondary' }));
    if (item.meetUrl && item.status === 'booked') put(link('Google Meet', item.meetUrl, { external: true, buttonStyle: 'secondary' }));
    if (item.type === 'task') put(button('Open task', () => document.dispatchEvent(new CustomEvent('gh:open-task', { detail: { id: item.id } }))));
    // A lead or call made by a website form also shows that message's status (New, Replied, Closed).
    const chips = el('span', { class: 'crm-chips' }, chip(label, tone));
    if (item.message) {
      const [text, shade] = ITEM_STATUS[item.message.status] || [item.message.status, 'muted'];
      chips.append(chip('Message: ' + text, shade, 'The website message this form made, in Messages.'));
    }
    return el('li', { 'data-type': item.type },
      el('p', { class: 'crm-meta', text: ITEM_TYPE[item.type] + ' · ' + when(item.at) }),
      el('div', { class: 'crm-msg-head' }, el('h4', { text: item.title }), chips),
      item.detail ? el('p', { text: item.detail }) : null,
      links.childElementCount ? links : null);
  }), 'history ' + person.email, 6));
}

let pickers = 0;
function templatePicker(person, kit) {
  const id = 'crm-template-' + ++pickers;
  const select = el('select', { id }, kit.templates.map((template) => el('option', { value: template.id, text: template.name + (template.channel === 'whatsapp' ? ' (WhatsApp)' : '') })));
  const subject = el('input', { type: 'text', maxlength: '150' });
  const subjectLabel = el('label', {}, 'Subject', subject);
  const text = el('textarea', { rows: '7', maxlength: '2000' });
  const open = el('a', { class: 'button primary', target: '_blank', rel: 'noopener noreferrer' });
  const copied = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const copyText = button('Copy text', async () => say(copied, await copy(text.value) ? 'Text copied.' : 'Copy did not work. Select the text and copy it.'));
  const current = () => kit.templates.find((template) => template.id === select.value) || kit.templates[0];
  const update = () => {
    const whatsapp = current().channel === 'whatsapp';
    open.hidden = whatsapp && !person.whatsapp;
    open.textContent = whatsapp ? 'Open in WhatsApp' : 'Open in Gmail';
    open.href = whatsapp ? whatsappText(person.whatsapp || 'https://wa.me/', text.value) : gmailCompose(kit.mailbox, person.email, subject.value, text.value);
  };
  const choose = () => {
    const template = current();
    subjectLabel.hidden = template.channel !== 'email';
    subject.value = fill(template.subject, person, kit.links);
    text.value = fill(template.body, person, kit.links);
    say(copied, template.channel === 'whatsapp' && !person.whatsapp ? 'No phone number on record. Copy the text to send it another way.' : '');
    update();
  };
  select.addEventListener('change', choose);
  subject.addEventListener('input', update);
  text.addEventListener('input', update);
  choose();
  return el('details', { class: 's-fold crm-templates' }, el('summary', {}, el('h3', { text: 'Write from a template' })),
    el('div', { class: 'portal-form' }, el('label', { for: id, text: 'Template' }), select, subjectLabel, el('label', {}, 'Message', text),
      el('div', { class: 'portal-actions' }, open, copyText), copied));
}

// Contacts holds the full record and the "Do not contact" switch. The tab opens first, so its page is there to show the person.
function openInContacts(email) {
  closeSheet();
  showViewFor(byId('contacts-root'));
  document.dispatchEvent(new CustomEvent('gh:open-contact', { detail: { email } }));
}

async function showPerson(email) {
  const body = el('div', { class: 'crm-person' }, el('p', { class: 'crm-meta', text: 'Loading…' }));
  openSheet({ kicker: 'Person', title: email, body });
  try {
    const [person, kit] = await Promise.all([api('/api/staff/crm/person?email=' + encodeURIComponent(email)), templates().catch(() => null)]);
    if (!body.isConnected) return;
    const title = document.getElementById('d-sheet-title');
    if (person.name && title) title.textContent = person.name;
    const facts = [['Email', person.email]];
    if (person.phone) facts.push(['Phone', person.phone]);
    const quick = el('div', { class: 'portal-actions crm-quick' });
    const put = (item) => { if (item) quick.append(item); };
    // "Do not contact" in Contacts holds here too: no email, WhatsApp or template (QA 23 Dec 2026).
    if (kit && !person.dnc) put(link('Email in Gmail', gmailCompose(kit.mailbox, person.email), { external: true, buttonStyle: 'secondary' }));
    if (person.whatsapp && !person.dnc) put(link('WhatsApp', person.whatsapp, { external: true, buttonStyle: 'secondary' }));
    if (realName(person.name)) put(link('Find on LinkedIn', linkedinSearch(person.name), { external: true, buttonStyle: 'secondary' }));
    const copyEmail = button('Copy email', async () => {
      copyEmail.textContent = await copy(person.email) ? 'Copied' : 'Copy did not work';
      setTimeout(() => { copyEmail.textContent = 'Copy email'; }, 1800);
    });
    put(copyEmail);
    put(button('Show their messages', () => showMessagesFor(person.email)));
    if (me.can.has('tasks')) put(button('New task', () => { closeSheet(); newTask({ title: 'Follow up with ' + (person.name || person.email), contactEmail: person.email }); }));
    if (me.can.has('ops')) put(button('Open in Contacts', () => openInContacts(person.email)));
    body.replaceChildren(...[person.dnc ? noContact(person.dncReason) : null, customerLine({ email: person.email }), answerList(facts), quick,
      kit?.templates?.length && !person.dnc ? templatePicker(person, kit) : null, el('h3', { text: 'History' }), timeline(person, kit)].filter(Boolean));
  } catch (error) {
    if (body.isConnected) body.replaceChildren(el('p', { class: 'portal-feedback', 'data-error': true, text: error.message }));
  }
}

// ---------- Growth: the leads pipeline ----------
const LEAD_STAGES = [['new', 'New'], ['contacted', 'Contacted'], ['call_booked', 'Call booked'], ['converted', 'Customer'], ['closed', 'Closed']];
const LEAD_STAGE = Object.fromEntries(LEAD_STAGES);
const OPEN_STAGES = new Set(['new', 'contacted', 'call_booked']);
const LEAD_BLOCKERS = { no_replies: 'No replies', sponsorship: 'Sponsorship', resume: 'CV not getting through', no_time: 'No time', other: 'Other' };
const LEAD_SERVICES = { cv: 'CV Rewrite', linkedin: 'LinkedIn Profile Optimisation', 'career-launch-package': 'Career Launch Package', 'application-support': 'Application Support' };
const leads = {
  board: byId('lead-board'), more: byId('more-leads'), feedback: byId('lead-feedback'), refresh: byId('refresh-leads'), summary: byId('lead-summary'),
  rows: [], offset: null, ticket: 0, askedAt: 0, dates: null,
};
// Something changed that the board shows. It loads again now when it is on screen, or else when Growth is opened next.
const leadsChanged = () => { if (leads.dates && onScreen(leads.board)) loadLeads(); else leads.askedAt = 0; };
const overdue = (day) => Boolean(day) && day < dublinDay();
// A booked call that has not started yet is a next step too. Once its time has passed, staff record how it went.
const callAhead = (lead) => Boolean(lead.callAt) && Date.parse(lead.callAt) > Date.now();
const hasNextStep = (lead) => Boolean(lead.nextTask) || callAhead(lead);

// Where the person lives. The column can only hold IE or UK: someone who answered "I live outside Ireland" (funnel.mjs) has IE too, and
// a CV check never asks, so nothing is shown for it (QA 23 Dec 2026, I10).
function leadFacts(lead) {
  const country = lead.source === 'cv-check' ? '' : lead.visaType === 'I live outside Ireland' ? 'Outside Ireland'
    : { IE: 'Ireland', UK: 'United Kingdom' }[lead.country] || lead.country;
  const facts = [
    ['Email', lead.email], ['Phone', lead.phone], ['Stage', LEAD_STAGE[lead.status] || lead.status],
    ['Country', country], ['Permission (self-declared)', lead.visaType],
    ['Permission ends', dateLabel(lead.permissionEnd)], ['Graduation', dateLabel(lead.graduationDate)], ['Target role', lead.targetRole],
    ['Biggest blocker', LEAD_BLOCKERS[lead.blocker]], ['Suggested service', LEAD_SERVICES[lead.recommendedService]],
    ['Intro call', lead.callAt ? when(lead.callAt) + ' Irish time' : ''],
    ['Source', [lead.utmSource, lead.utmMedium, lead.utmCampaign].filter(Boolean).join(' / ')], ['Landing page', lead.landingPage],
    ['Marketing emails', lead.marketingOptIn ? 'Opted in' : 'Not opted in'], ['Received', when(lead.createdAt)], ['Quote sent', when(lead.quoteSentAt)],
    ['Next step', lead.nextTask ? lead.nextTask.title + (lead.nextTask.dueOn ? ', due ' + dayLabel(lead.nextTask.dueOn) : '') + (lead.nextTask.assignee ? ', with ' + workName(lead.nextTask.assignee) : '') : ''],
  ];
  // A CV check lead never answered the blocker question, so it is not shown for them.
  return facts.filter(([label, value]) => value && !(label === 'Biggest blocker' && lead.source === 'cv-check')).map(([label, value]) => [label, String(value)]);
}

async function moveLead(lead, status) {
  if (lead.status === status) return;
  const previous = lead.status;
  lead.status = status;
  paintLeads();
  try {
    await api('/api/staff/leads/' + encodeURIComponent(lead.id), { method: 'PATCH', data: { status, previousStatus: previous } });
    say(leads.feedback, lead.name + ' moved to ' + LEAD_STAGE[status] + '.');
  } catch (error) {
    lead.status = previous;
    paintLeads();
    say(leads.feedback, error.message, true);
    loadLeads();
  }
}

// Which check the person did, and how they scored.
const leadCheck = (lead) => (lead.source === 'cv-check' ? 'CV check ' + lead.cvScore : 'Fit check ' + lead.score) + '/100';

function leadSheet(lead) {
  const stages = el('div', { class: 'portal-actions' }, LEAD_STAGES.filter(([status]) => status !== lead.status)
    .map(([status, label]) => button('Move to ' + label, () => { closeSheet(); moveLead(lead, status); })));
  const actions = el('div', { class: 'portal-actions' },
    button('Person and history', () => openPerson(lead.email)),
    button(lead.nextTask ? 'Add another step' : 'Add the next step', () => { closeSheet(); newTask({ title: 'Next step with ' + lead.name, contactEmail: lead.email }); }, !lead.nextTask));
  if (!lead.quoteSentAt) {
    const quote = button('Mark quote sent', async () => {
      pause(quote); // the sheet closes when it is done
      const close = () => { if (inSight(quote)) closeSheet(); }; // not another one that was opened meanwhile
      try {
        await api('/api/staff/leads/' + encodeURIComponent(lead.id) + '/quote', { method: 'POST', data: {} });
        close();
        await loadLeads();
        say(leads.feedback, 'Quote recorded for ' + lead.name + '. They appear in follow-ups after 3 days.');
      } catch (error) { say(leads.feedback, error.message, true); close(); }
    });
    actions.append(quote);
  }
  openSheet({ kicker: leadCheck(lead), title: lead.name,
    // Someone who bought, or who made an account, is one press from their window and their dashboard.
    body: el('div', { class: 'crm-person' }, stopLine(lead.email), customerLine({ email: lead.email }), answerList(leadFacts(lead), { list: lead.fixes || [], listLabel: 'Fixes to email' }),
      el('h3', { text: 'Next' }), actions, el('h3', { text: 'Stage' }), stages) });
}

function leadCard(lead) {
  const live = OPEN_STAGES.has(lead.status);
  // Colour is for what needs someone now. A step that is planned is a line of words.
  const next = live ? lead.nextTask : null;
  const late = overdue(next?.dueOn);
  const card = el('li', { class: 'crm-card', 'data-id': lead.id },
    el('h4', { text: lead.name }),
    el('p', { class: 'crm-meta' }, leadCheck(lead) + ' · ', time(lead.createdAt)),
    next ? el('p', { class: 'crm-meta', text: 'Next: ' + next.title + (next.dueOn && !late ? ', ' + shortWhen(next.dueOn) : '') }) : null,
    el('div', { class: 'crm-chips' },
      lead.callAt && live ? chip('Call ' + dayAndTime(lead.callAt), callAhead(lead) ? 'info' : 'warn', callAhead(lead) ? '' : 'The call time has passed. Record how it went.') : null,
      lead.status === 'new' ? waitingChip(lead.createdAt) : null,
      late ? chip('Overdue, ' + shortWhen(next.dueOn), 'bad') : null,
      live && !hasNextStep(lead) ? chip('No next step', 'warn') : null));
  draggable(card, 'lead:' + lead.id);
  return clickable(card, () => leadSheet(lead), 'Open lead ' + lead.name);
}

function paintLeads() {
  redraw(leads.board, ...LEAD_STAGES.map(([stage, label]) => {
    const rows = leads.rows.filter((lead) => lead.status === stage);
    const list = el('ul', { class: 'crm-cards', 'aria-label': label }, rows.length ? rows.map(leadCard) : el('li', { class: 'crm-none', text: 'No leads here' }));
    dropTarget(list, 'lead', (id) => {
      const lead = leads.rows.find((row) => row.id === id);
      if (lead) moveLead(lead, stage);
    });
    return el('section', { class: 'crm-col', 'data-stage': stage }, el('h3', {}, label, el('span', { class: 'crm-col-count', text: String(rows.length) })), list);
  }));
  const open = leads.rows.filter((lead) => OPEN_STAGES.has(lead.status));
  const stuck = open.filter((lead) => !hasNextStep(lead)).length;
  const range = leads.dates.describe();
  leads.summary.textContent = plural(leads.rows.length, 'lead') + (range ? ' ' + range : '') + ' · ' + open.length + ' open'
    + (stuck ? ' · ' + stuck + ' without a next step' : '');
}

// news: read by itself (onNews). The leads that were loaded further down stay, and a failure is not told.
async function loadLeads(append = false, news = null) {
  if (append && leads.offset == null) return;
  const ticket = ++leads.ticket;
  const query = leads.dates.query(new URLSearchParams({ offset: String(append ? leads.offset : 0) }));
  if (!append) leads.askedAt = Date.now();
  const resume = pause(leads.more, leads.refresh);
  leads.board.setAttribute('aria-busy', 'true');
  try {
    const result = await api('/api/staff/leads?' + query);
    if (ticket !== leads.ticket || (news && !news())) return;
    const further = news && leads.rows.length > result.leads.length;
    const known = new Set((append ? leads.rows : further ? result.leads : []).map((lead) => lead.id));
    leads.rows = append ? [...leads.rows, ...result.leads.filter((lead) => !known.has(lead.id))] : [...result.leads, ...(further ? leads.rows.filter((lead) => !known.has(lead.id)) : [])];
    if (!further) leads.offset = result.nextOffset;
    leads.more.hidden = leads.offset === null;
    // A load error from earlier dates goes once the board loads again; a message about a change just made stays.
    if (leads.failed) say(leads.feedback, '');
    leads.failed = false;
    paintLeads();
  } catch (error) {
    if (news) leads.askedAt = 0; // asked again when the tab is opened
    if (ticket !== leads.ticket || news) return;
    // Nothing from the earlier dates stays on screen under dates that did not load.
    if (!append) {
      leads.failed = true;
      leads.askedAt = 0;
      leads.rows = [];
      leads.offset = null;
      leads.more.hidden = true;
      leads.board.replaceChildren();
      leads.summary.textContent = '';
    }
    say(leads.feedback, error.message, true);
  } finally {
    if (ticket === leads.ticket) {
      resume();
      leads.board.removeAttribute('aria-busy');
    }
  }
}

function startLeads() {
  leads.dates = dateFilter('leads', 'all', () => loadLeads());
  byId('lead-dates').replaceWith(leads.dates.element);
  leads.refresh.addEventListener('click', () => { say(leads.feedback, ''); loadLeads(); });
  leads.more.addEventListener('click', () => loadLeads(true));
  // A new task for a lead's email shows as its next step.
  document.addEventListener('gh:task-saved', leadsChanged);
  // A task made from Messages or the leads board is confirmed there, where the person is working (the Tasks tab
  // shows its own copy). Without this the only confirmation sat on the hidden Tasks tab.
  document.addEventListener('gh:task-saved', (event) => {
    const created = event.detail?.created;
    if (!created) return;
    for (const feedback of [messages.feedback, leads.feedback]) {
      if (onScreen(feedback)) say(feedback, created);
    }
  });
  onTabOpen(leads.board, () => { if (isOld(leads.askedAt)) loadLeads(); });
  onNews(leads.board, { key: 'leads', about: ({ area, customer }) => area === 'tasks' || (['messages', 'other'].includes(area) && !customer), read: (news) => loadLeads(false, news),
    off: () => { leads.askedAt = 0; } });
}

// ---------- Growth: where leads come from, and tracked links ----------
const channels = { rows: byId('channel-rows'), feedback: byId('channel-feedback'), refresh: byId('refresh-channels'), dates: null, ticket: 0, askedAt: 0 };

async function loadChannels() {
  const ticket = ++channels.ticket;
  channels.askedAt = Date.now();
  const resume = pause(channels.refresh);
  try {
    const result = await api('/api/staff/crm/channels?' + channels.dates.query());
    if (ticket !== channels.ticket) return;
    const total = result.channels.reduce((sum, row) => sum + row.total, 0);
    const share = (count) => total ? ' (' + Math.round(count / total * 100) + '%)' : '';
    channels.rows.replaceChildren(...(result.channels.length
      ? result.channels.map((row) => el('tr', {}, el('th', { scope: 'row', text: row.label }), el('td', { text: row.total + share(row.total) }),
        el('td', { text: String(row.calls || 0) }), el('td', { text: String(row.fitChecks || 0) })))
      : [el('tr', {}, el('td', { colspan: '4', text: 'No website forms in these dates.' }))]));
    say(channels.feedback, '');
  } catch (error) {
    if (ticket !== channels.ticket) return;
    channels.askedAt = 0;
    channels.rows.replaceChildren();
    say(channels.feedback, error.message, true);
  } finally {
    if (ticket === channels.ticket) resume();
  }
}

// utm_source and utm_medium for each channel. The server reads them back into the same channel names (crmSourceOf).
const UTM = { linkedin: ['linkedin', 'social'], facebook: ['facebook', 'social'], instagram: ['instagram', 'social'], youtube: ['youtube', 'video'],
  x: ['x', 'social'], whatsapp: ['whatsapp', 'chat'], email: ['email', 'email'] };
// The company's own social pages, saved in Settings > Social pages.
const PAGES = [['linkedin', 'LinkedIn'], ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['x', 'X']];

function startLinkBuilder() {
  const form = byId('utm-form');
  const output = byId('utm-link');
  const feedback = byId('utm-feedback');
  const pages = byId('utm-pages');
  let site = location.origin;
  const build = () => {
    const [source, medium] = UTM[form.elements.channel.value] || UTM.linkedin;
    // "Seán's Éire push" becomes seans-eire-push: accents and apostrophes dropped, not the letters; at most 60 characters,
    // no dash at either end.
    const campaign = form.elements.campaign.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 60).replace(/-+$/, '');
    const params = new URLSearchParams({ utm_source: source, utm_medium: medium });
    if (campaign) params.set('utm_campaign', campaign);
    output.value = site + form.elements.page.value + '?' + params;
  };
  // The company's own pages (Settings > Social pages), to open and post the link there.
  whenViewOpens(form, () => templates().then((kit) => {
    site = kit.links.site || site;
    build();
    const saved = PAGES.filter(([key]) => kit.links[key]).map(([key, label]) => link(label, kit.links[key], { external: true, buttonStyle: 'secondary' })).filter(Boolean);
    pages.replaceChildren(...(saved.length ? [el('span', { class: 'crm-meta', text: 'Our pages:' }), ...saved] : []));
    pages.hidden = !saved.length;
  }).catch(() => {}));
  form.addEventListener('input', () => { say(feedback, ''); build(); });
  form.addEventListener('change', build);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    build();
    say(feedback, await copy(output.value) ? 'Link copied. Use it in your post so leads from it show under that channel.' : 'Copy did not work. Select the link and copy it.');
  });
  build();
}

function startChannels() {
  channels.dates = dateFilter('channels', '30d', () => loadChannels());
  byId('channel-dates').replaceWith(channels.dates.element);
  channels.refresh.addEventListener('click', () => loadChannels());
  onTabOpen(channels.rows, () => { if (isOld(channels.askedAt)) loadChannels(); });
  startLinkBuilder();
}

// ---------- Start ----------
document.addEventListener('gh:open-person', (event) => { if (event.detail?.email) showPerson(event.detail.email); });
whenStaffReady((session) => {
  me = session;
  bindTips();
  if (me.can.has('bookings')) startMessages();
  if (me.can.has('ops')) {
    startLeads();
    startChannels();
  }
});
