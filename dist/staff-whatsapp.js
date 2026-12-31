// Operations > WhatsApp (server/whatsapp.mjs, docs/WHATSAPP.md). Two parts:
// 1. The chats with the company number, the ones waiting for a person first. Open one to answer it, take it, give it to a teammate,
//    hand it back to the automatic assistant or close it. "All in one" (staff-inbox.js) shows the same chats with the same buttons.
// 2. Number and assistant: the company WhatsApp number (the website follows it), the assistant and AI switches and who gets handoff
//    alerts (owners change these, everyone else sees them), what the assistant answers, and the reply templates. The answers are
//    entries of the knowledge library and are edited in Workflow > Knowledge library, so one change updates every place.
// Built with DOM calls only (no HTML strings), so message text always shows as text. The server checks every request.
import { api, byId, plainText, refocus } from '/portal-shared.js';
import { whenStaffReady, el, chip, dublinDay, fill, say, when } from '/staff-crm-kit.js';
import { chatRow, customerLine, dayAndTime, forget, goOn, isOld, keepFocus, keepTyped, longText, onNews, onScreen, onTabOpen, pause, redraw, shared, timeOf, whenFree } from '/staff-desk.js';

const STATES = { waiting: ['Needs a person', 'warn'], human: ['With the team', 'info'], bot: ['Assistant', 'good'], closed: ['Closed', 'muted'] };
const SENT = { 'not-sent': ['Not sent', 'warn'], failed: ['Failed', 'bad'], sent: ['Sent', 'muted'], delivered: ['Delivered', 'muted'], read: ['Read', 'good'], received: null };
const wa = { data: null, filter: 'open', askedAt: 0, open: null, request: 0, form: '' };

const stateChip = (state) => chip(...(STATES[state] || [state, 'muted']));
// Who wrote a line. Whoever writes to us is not always a customer, so it is their name.
const who = (author, me, name) => ({ customer: name || 'Them', bot: 'Assistant', system: 'Automatic', [me]: 'You' })[author] || author;
// When a message was written: the time is enough for today. The whole date is its title.
const written = (value) => el('time', { datetime: value, title: when(value), text: dublinDay(new Date(value)) === dublinDay() ? timeOf(value) : dayAndTime(value) });
// Who has the chat, or why it waits, or else its number: one short text for a row in a list.
export const aboutChat = (chat, me) => (chat.assignedTo ? 'With ' + (chat.assignedTo === me ? 'you' : chat.assignedTo)
  : (chat.state === 'waiting' && chat.handoffReason) || (chat.phone === chat.display ? '' : chat.phone));

// The chats are read again after half a minute: people wait for an answer there.
const CHATS_SECONDS = 30;
export const whatsappChats = (fresh = false) => shared('/api/staff/whatsapp', { fresh, seconds: CHATS_SECONDS });

// news: read by itself (onNews). The line above the list then stays as it is, and nothing is drawn while somebody is at work.
async function load({ fresh = true, news = null } = {}) {
  const feedback = byId('wa-feedback');
  const resume = pause(byId('wa-refresh'));
  wa.askedAt = Date.now();
  try {
    const data = await whatsappChats(fresh);
    if (news && !news()) return;
    wa.data = data;
    if (!news) say(feedback, '');
    paint();
  } catch (error) {
    if (news) return; // the next news, or Refresh, asks again
    wa.askedAt = 0;
    say(feedback, error.message, true);
  } finally { resume(); }
}

function paint() {
  paintInbox();
  paintSettings();
  paintReplies();
}

// ---------- Inbox ----------
function paintInbox() {
  const { chats, counts, me } = wa.data;
  const toAnswer = counts.needsReply - counts.waiting;
  byId('wa-counts').textContent = [counts.waiting && counts.waiting + (counts.waiting === 1 ? ' needs' : ' need') + ' a person',
    counts.human && counts.human + ' with the team' + (toAnswer > 0 ? ' (' + toAnswer + ' to answer)' : ''),
    counts.bot && counts.bot + ' with the assistant'].filter(Boolean).join(' · ') || (chats.length ? 'No open chats' : '');
  const query = plainText(byId('wa-search').value).trim();
  const shown = chats.filter((chat) => (wa.filter === 'all' || (wa.filter === 'mine'
    ? chat.assignedTo === me && chat.state === 'human' : chat.state === 'waiting' || chat.state === 'human'))
    && [chat.display, chat.phone, chat.lastBody].some((value) => plainText(value).includes(query)));
  for (const button of byId('wa-filter').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.filter === wa.filter));
  redraw(byId('wa-chats'), ...shown.map((chat) => chatRow({ name: 'data-chat', key: chat.id, current: chat.id === wa.open, onOpen: () => openChat(chat.id),
    title: chat.display, about: aboutChat(chat, me), at: chat.updatedAt, words: chat.lastBody,
    state: chat.state === 'human' && chat.needsReply ? chip('Needs a reply', 'warn') : stateChip(chat.state) })));
  byId('wa-empty').hidden = shown.length > 0;
  byId('wa-empty').textContent = query ? 'No conversations match your search.' : chats.length ? 'Nothing here. Choose All to see every chat.' : 'No WhatsApp chats yet. They show here once WhatsApp is connected.';
}

function closeChat() {
  const id = wa.open;
  const pane = byId('wa-conversation');
  wa.open = null;
  wa.request++;
  pane.removeAttribute('aria-busy');
  byId('wa-workspace').classList.remove('has-conversation');
  pane.replaceChildren(el('p', { class: 'crm-counts', text: 'Choose a conversation to read and answer it.' }));
  paintInbox();
  ([...byId('wa-chats').querySelectorAll('[data-chat]')].find((item) => item.dataset.chat === id) || byId('wa-search')).focus();
}

async function openChat(id, { focus = true } = {}) {
  const version = ++wa.request;
  const previous = wa.open;
  wa.open = id;
  const pane = byId('wa-conversation');
  paintInbox();
  pane.setAttribute('aria-busy', 'true');
  let data;
  try {
    data = await api('/api/staff/whatsapp/chats/' + encodeURIComponent(id));
  } catch (error) {
    if (wa.request === version) {
      wa.open = previous;
      paintInbox();
      say(byId('wa-feedback'), error.message, true);
    }
    return;
  } finally {
    if (wa.request === version) pane.removeAttribute('aria-busy');
  }
  if (wa.request !== version) return;
  byId('wa-workspace').classList.add('has-conversation');
  keepFocus(pane, () => {
    const body = el('div');
    pane.replaceChildren(el('button', { type: 'button', class: 'button secondary compact crm-back', text: 'Back to conversations', onclick: closeChat }), body);
    whatsappConversation(body, id, data, wa.data, async () => {
      await load();
      if (wa.open === id) await openChat(id);
    }, byId('wa-feedback'), focus);
  });
  wa.drawn = stamp(id);
  // On a phone the chat takes the place of the list, which can be far down the page.
  if (focus && pane.getBoundingClientRect().top < 0) byId('wa-inbox').scrollIntoView({ block: 'start' });
}

// The open chat got a message, or somebody took it: it is drawn again, with what is typed in it.
const stamp = (id) => wa.data?.chats.find((chat) => chat.id === id)?.updatedAt;
async function followNews(news) {
  await load({ fresh: false, news });
  const changed = () => wa.open && stamp(wa.open) !== wa.drawn;
  if (changed()) whenFree('whatsapp-chat', () => { if (changed()) openChat(wa.open, { focus: false }); }, byId('wa-conversation'));
}

// What the last button did, said once in the chat that is drawn again after it.
let said = null;

// reload: reads the list and draws the chat again when it is still the open one. notice: the line above the list. focus: false when it is
// drawn again by itself.
export function whatsappConversation(pane, id, conversation, settings, reload, notice, focus = true) {
  const { chat, messages } = conversation;
  const feedback = el('p', { class: 'portal-feedback', role: 'status', tabindex: '-1', hidden: true });
  let busy = false;
  // Reads the chat again, which then says what happened. When another chat has its place by now, the line above the list says it.
  const again = async (words, error = false) => {
    const mine = said = { id, text: words, error };
    forget('/api/staff/whatsapp');
    document.dispatchEvent(new CustomEvent('gh:inbox-changed', { detail: 'whatsapp' }));
    await reload();
    if (said !== mine) return;
    said = null;
    say(notice, chat.display + ': ' + words, error);
  };
  // done: what to say when it worked. Only one button of a chat works at a time.
  const act = async (payload, done) => {
    if (busy) return;
    busy = true;
    const controls = [...pane.querySelectorAll('button')];
    const pressed = controls.find((control) => control === document.activeElement);
    for (const control of controls) control.disabled = true;
    const reply = payload.action === 'reply';
    if (reply) { text.readOnly = true; typing.sending(); }
    try {
      const { sent } = await api('/api/staff/whatsapp/chats/' + encodeURIComponent(id), { method: 'POST', data: { ...payload, version: chat.version } });
      if (reply) text.value = '';
      if (sent && sent.status !== 'sent') await again('The reply is kept here but was not sent. ' + (sent.error || 'WhatsApp refused it') + '.', true);
      else await again(done);
    } catch (error) {
      if (reply) typing.refused();
      // Someone else was faster: the chat as it is now, with the reason.
      if (error.status === 409) await again(error.message, true);
      else if (!pane.isConnected) say(notice, chat.display + ': ' + error.message, true);
      else {
        say(feedback, error.message, true);
        refocus(pressed, feedback, true); // whoever is typing stays in the box
      }
    } finally {
      busy = false;
      text.readOnly = false;
      for (const control of controls) control.disabled = false;
    }
  };
  const thread = el('ol', { class: 'wa-thread', 'aria-label': 'Messages' }, ...messages.map((message) => {
    const status = SENT[message.status];
    return el('li', { class: 'wa-msg', 'data-dir': message.direction },
      el('span', { class: 'wa-msg-who' }, who(message.author, settings.me, chat.name) + ' · ', written(message.at)),
      el('span', { class: 'wa-msg-text', text: message.body }),
      status ? el('span', { class: 'wa-msg-status' }, chip(status[0], status[1], message.error || ''), message.error ? el('span', { text: ' ' + message.error }) : null) : null);
  }));

  // ---------- The reply ----------
  const text = el('textarea', { name: 'reply', rows: 3, maxlength: 4096, required: true });
  const typing = keepTyped(text, 'whatsapp:' + id);
  let filled = '';
  const templates = settings.templates.length ? el('select', { onchange: (event) => {
    const item = settings.templates.find((template) => template.id === event.target.value);
    if (!item) return;
    if (text.value.trim() && text.value !== filled && !window.confirm('Replace what you typed with this template?')) { event.target.value = ''; return; }
    // Filled like an email reply. A chat has no email address, so {email} is left out.
    text.value = fill(item.body, { name: chat.name });
    filled = text.value;
    typing.keep();
  } }, el('option', { value: '', text: 'None' }), ...settings.templates.map((item) => el('option', { value: item.id, text: item.name }))) : null;
  const send = el('button', { type: 'submit', class: 'button primary', text: 'Send reply' });
  const form = el('form', { class: 'wa-reply' }, el('label', {}, 'Reply', text),
    el('div', { class: 'crm-inline' }, templates ? el('label', {}, 'Template', templates) : null, send));
  form.addEventListener('submit', (event) => { event.preventDefault(); act({ action: 'reply', text: text.value }, 'Reply sent.'); });

  // ---------- Who has the chat ----------
  const step = (label, payload, done) => el('button', { type: 'button', class: 'button secondary', text: label, onclick: () => act(payload, done) });
  const others = settings.team.filter((person) => person.email !== chat.assignedTo);
  const giveTo = el('select', {}, ...others.map((person) => el('option', { value: person.email, text: person.email === settings.me ? person.email + ' (you)' : person.email })));
  const give = el('button', { type: 'button', class: 'button secondary', text: 'Give to teammate', onclick: () => act({ action: 'assign', to: giveTo.value }, 'Given to ' + giveTo.value + '.') });
  const actions = el('div', { class: 'portal-actions wa-actions' },
    chat.state !== 'human' || chat.assignedTo !== settings.me ? step('Take this chat', { action: 'take' }, 'This chat is with you now.') : null,
    chat.state !== 'closed' ? step('Close chat', { action: 'close' }, 'Chat closed. It opens again when they write.') : null);
  const handOver = el('details', { class: 's-fold' }, el('summary', { text: 'Give it to someone else' }),
    el('div', { class: 'crm-inline' }, others.length ? [el('label', {}, 'Teammate', giveTo), give] : null,
      chat.state !== 'bot' ? step('Hand back to assistant', { action: 'release' }, 'The assistant answers this chat again.') : null));

  const notes = [];
  if (!chat.windowOpen) notes.push('Their last message was more than 24 hours ago, so WhatsApp only allows a reply after they write again.');
  if (chat.optedOut) notes.push('This person sent STOP. Nothing can be sent to them.');
  if (!settings.connected.send) notes.push('WhatsApp is not connected yet: replies are kept here but not sent.');
  const title = el('h3', { tabindex: '-1', text: chat.display });
  pane.replaceChildren(el('div', { class: 'crm-msg-head' }, title, el('div', { class: 'crm-chips' }, stateChip(chat.state))),
    el('p', { class: 'crm-meta', text: [chat.phone === chat.display ? '' : chat.phone, chat.assignedTo ? 'With ' + (chat.assignedTo === settings.me ? 'you' : chat.assignedTo) : '',
      chat.state === 'waiting' ? chat.handoffReason : ''].filter(Boolean).join(' · ') }),
    customerLine({ phone: chat.phone }), thread, ...notes.map((note) => el('p', { class: 'wa-note', text: note })), feedback,
    chat.optedOut || !chat.windowOpen ? '' : form, actions, handOver);
  if (said?.id === id) {
    say(feedback, said.text, said.error);
    said = null;
    goOn(feedback);
  } else if (focus) goOn(title, document.activeElement.closest('.wa-chats'));
  thread.scrollTop = thread.scrollHeight;
}

// ---------- Number and assistant ----------
function paintSettings() {
  const { number, settings, connected, canSettings, team } = wa.data;
  byId('wa-number').textContent = number.display || 'No number set';
  byId('wa-number-link').hidden = !number.url;
  if (number.url) byId('wa-number-link').href = number.url;
  byId('wa-number-source').textContent = number.source === 'operations'
    ? 'Set in Operations by ' + (number.updatedBy || 'an owner') + ', ' + when(number.updatedAt) + '. The hosting number is ' + (number.hostDisplay || 'not set') + '.'
    : number.source === 'host' ? 'From the hosting settings. Save a number here to change it everywhere.' : 'No number is set.';
  byId('wa-status').replaceChildren(
    chip(connected.webhook ? 'Receiving on' : 'Receiving not set up', connected.webhook ? 'good' : 'warn'),
    chip(connected.send ? 'Sending on' : 'Sending not set up', connected.send ? 'good' : 'warn'),
    chip(settings.bot ? 'Assistant on' : 'Assistant off', settings.bot ? 'good' : 'muted'),
    chip(settings.ai && connected.ai ? 'AI answers on' : 'AI answers off', settings.ai && connected.ai ? 'good' : 'muted'),
    chip(connected.mail ? 'Handoff emails on' : 'Handoff emails off', connected.mail ? 'good' : 'warn'));
  byId('wa-handoff-list').textContent = settings.handoffTo.length ? 'Handoff alerts go to ' + settings.handoffTo.join(', ') + '.'
    : 'Handoff alerts go to the people chosen for form alerts in Settings.';
  const form = byId('wa-settings-form');
  byId('wa-settings').hidden = !canSettings;
  byId('wa-settings-locked').hidden = canSettings;
  byId('wa-connect').hidden = !canSettings || (connected.webhook && connected.send);
  if (!canSettings) return;
  // The form is only filled again when what is saved changed: an owner may be typing in it while the chats are read again.
  const stored = JSON.stringify([number, settings, team, connected.ai]);
  if (stored === wa.form) return;
  wa.form = stored;
  form.elements.number.value = number.source === 'operations' ? number.display : '';
  form.elements.bot.checked = settings.bot;
  form.elements.ai.checked = settings.ai;
  form.elements.ai.disabled = !connected.ai;
  byId('wa-ai-note').hidden = connected.ai;
  byId('wa-handoff-people').replaceChildren(...team.map((person) => el('label', { class: 'wa-tick' },
    el('input', { type: 'checkbox', name: 'handoffTo', value: person.email, checked: settings.handoffTo.includes(person.email) }), person.email)));
}

async function saveSettings(event) {
  event.preventDefault();
  const form = event.target;
  const feedback = byId('wa-settings-feedback');
  const button = form.querySelector('button[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  let failed = false;
  try {
    wa.data = await api('/api/staff/whatsapp/settings', { method: 'PUT', data: { number: form.elements.number.value, bot: form.elements.bot.checked,
      ai: form.elements.ai.checked, handoffTo: [...form.querySelectorAll('input[name="handoffTo"]:checked')].map((input) => input.value),
      updatedAt: wa.data.settings.updatedAt } });
    paint();
    say(feedback, 'Saved. The website shows ' + (wa.data.number.display || 'no number') + '.');
  } catch (error) {
    failed = true;
    say(feedback, error.message, true);
    if (/changed since/.test(error.message)) load();
  } finally {
    button.disabled = false;
    refocus(button, feedback, failed);
  }
}

// ---------- What the assistant answers, and the templates for the team ----------
function paintReplies() {
  const { replies, templates } = wa.data;
  const count = (fold, rows) => { byId(fold).querySelector('.crm-col-count').textContent = String(rows.length); };
  byId('wa-replies').replaceChildren(...replies.map((item) => el('li', {},
    el('div', { class: 'crm-msg-head' }, el('strong', { text: item.title }), el('div', { class: 'crm-chips' },
      chip(item.state === 'published' ? (item.hasChanges ? 'Live, draft changes' : 'Live') : 'Draft', item.state === 'published' ? 'good' : 'warn'),
      item.botMode === 'handoff' ? chip('Hands to a person', 'info') : null)),
    el('p', { class: 'crm-meta', text: item.words ? 'Words: ' + item.words : 'No words yet: the assistant will never pick this answer.' }))));
  byId('wa-replies-empty').hidden = replies.length > 0;
  count('wa-answers', replies);
  byId('wa-templates').replaceChildren(...templates.map((item) => el('li', {}, el('strong', { text: item.name }), longText(item.body))));
  byId('wa-templates-empty').hidden = templates.length > 0;
  count('wa-reply-templates', templates);
}

whenStaffReady((session) => {
  if (!session.can.has('bookings')) return;
  byId('wa-refresh').addEventListener('click', () => load());
  byId('wa-search').addEventListener('input', () => { if (wa.data) paintInbox(); });
  byId('wa-filter').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-filter]');
    if (!button || !wa.data) return;
    wa.filter = button.dataset.filter;
    paintInbox();
  });
  byId('wa-settings-form').addEventListener('submit', saveSettings);
  onTabOpen(byId('wa-inbox'), () => { if (isOld(wa.askedAt, CHATS_SECONDS)) load({ fresh: false }); });
  onNews(byId('wa-inbox'), { key: 'whatsapp', about: (change) => change.area === 'messages' && !change.customer, read: followNews, off: () => { wa.askedAt = 0; }, askedAt: () => wa.askedAt, drawn: byId('wa-chats') });
  document.addEventListener('gh:open-line', async ({ detail }) => {
    if (detail.kind !== 'chat') return;
    if (!wa.data) await load({ fresh: false });
    if (wa.data) openChat(detail.id);
  });
  // Given to somebody from My work.
  window.addEventListener('gh:work-changed', ({ detail }) => { if (detail.changed.some(({ kind }) => kind === 'chat')) { if (onScreen(byId('wa-inbox'))) load(); else wa.askedAt = 0; } });
  // A chat was answered in "All in one" (staff-inbox.js): this list asks again when it is opened.
  document.addEventListener('gh:inbox-changed', ({ detail }) => { if (detail === 'whatsapp' && !onScreen(byId('wa-inbox'))) wa.askedAt = 0; });
});
