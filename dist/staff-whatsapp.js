// Operations > WhatsApp (server/whatsapp.mjs, docs/WHATSAPP.md). Three parts:
// 1. Inbox: chats with the company number, the ones waiting for a person first. Open one to take it, give it to a
//    teammate, reply, hand it back to the automatic assistant or close it.
// 2. Number and assistant: the company WhatsApp number (the website follows it), the assistant and AI switches and who
//    gets handoff alerts. Owners change these; everyone else sees them.
// 3. Replies: the knowledge library entries the assistant uses, with the words that bring each one up. They are edited
//    in Workflow > Knowledge library, so one change updates every place.
// Built with DOM calls only (no HTML strings), so message text always shows as text. The server checks every request.
import { api, byId, refocus } from '/portal-shared.js';
import { whenStaffReady, el, chip, fill, say, when } from '/staff-crm-kit.js';
import { isOld, onTabOpen, shared } from '/staff-desk.js';

const STATES = { waiting: ['Needs a person', 'bad'], human: ['With the team', 'warn'], bot: ['Assistant', 'good'], closed: ['Closed', 'muted'] };
const SENT = { 'not-sent': ['Not sent', 'warn'], failed: ['Failed', 'bad'], sent: ['Sent', 'muted'], delivered: ['Delivered', 'muted'], read: ['Read', 'good'], received: null };
const wa = { data: null, filter: 'open', askedAt: 0, open: null, request: 0 };

const stateChip = (state) => chip(...(STATES[state] || [state, 'muted']));
const who = (author) => author === 'customer' ? 'Customer' : author === 'bot' ? 'Assistant' : author === 'system' ? 'Automatic' : author;

// The chats are read again after half a minute: people wait for an answer there.
const CHATS_SECONDS = 30;
export const whatsappChats = (fresh = false) => shared('/api/staff/whatsapp', { fresh, seconds: CHATS_SECONDS });

async function load({ fresh = true } = {}) {
  const feedback = byId('wa-feedback');
  wa.askedAt = Date.now();
  try {
    wa.data = await whatsappChats(fresh);
    say(feedback, '');
    paint();
  } catch (error) {
    wa.askedAt = 0;
    say(feedback, error.message, true);
  }
}

function paint() {
  paintInbox();
  paintSettings();
  paintReplies();
}

// ---------- Inbox ----------
function paintInbox() {
  const { chats, counts, me } = wa.data;
  byId('wa-counts').textContent = counts.waiting + ' need a person · ' + counts.human + ' with the team' + (counts.needsReply > counts.waiting ? ' (' + (counts.needsReply - counts.waiting) + ' to answer)' : '') + ' · ' + counts.bot + ' with the assistant';
  const query = byId('wa-search').value.trim().toLowerCase();
  const shown = chats.filter((chat) => (wa.filter === 'all' || (wa.filter === 'mine'
    ? chat.assignedTo === me && chat.state === 'human' : chat.state === 'waiting' || chat.state === 'human'))
    && [chat.display, chat.phone, chat.lastBody].some((value) => String(value || '').toLowerCase().includes(query)));
  for (const button of byId('wa-filter').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.filter === wa.filter));
  const list = byId('wa-chats');
  list.replaceChildren(...shown.map((chat) => el('li', {},
    el('button', { type: 'button', class: 'wa-chat', 'data-chat': chat.id, 'aria-current': chat.id === wa.open ? 'true' : null, onclick: () => openChat(chat.id) },
      el('span', { class: 'wa-chat-top' }, el('strong', { text: chat.display }), chat.state === 'human' && chat.needsReply ? chip('Needs a reply', 'bad') : null, stateChip(chat.state)),
      el('span', { class: 'wa-chat-last', text: chat.lastBody || '' }),
      el('span', { class: 'wa-chat-meta', text: [chat.handoffReason && chat.state === 'waiting' ? chat.handoffReason : '',
        chat.assignedTo ? 'With ' + chat.assignedTo : '', when(chat.updatedAt)].filter(Boolean).join(' · ') })))));
  byId('wa-empty').hidden = shown.length > 0;
  byId('wa-empty').textContent = query ? 'No conversations match your search.' : chats.length ? 'Nothing here. Choose All to see every chat.' : 'No WhatsApp chats yet. They show here once WhatsApp is connected.';
}

async function openChat(id) {
  const version = ++wa.request;
  const previous = wa.open;
  wa.open = id;
  const pane = byId('wa-conversation');
  const workspace = byId('wa-workspace');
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
  const backToList = el('button', { type: 'button', class: 'button secondary compact', text: 'Back to conversations', onclick: () => {
    wa.open = null;
    wa.request++;
    pane.removeAttribute('aria-busy');
    workspace.classList.remove('has-conversation');
    pane.replaceChildren(el('p', { class: 'crm-counts', text: 'Choose a conversation to see its messages.' }));
    paintInbox();
    const previousChat = [...byId('wa-chats').querySelectorAll('[data-chat]')].find((item) => item.dataset.chat === id);
    (previousChat || byId('wa-search')).focus();
  } });
  workspace.classList.add('has-conversation');
  const body = el('div');
  pane.replaceChildren(backToList, body);
  whatsappConversation(body, id, data, wa.data, async () => {
    await load();
    if (wa.open === id) await openChat(id);
  });
}

export function whatsappConversation(pane, id, conversation, settings, reload) {
  const { chat, messages } = conversation;
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const act = async (payload, button) => {
    button.disabled = true;
    try {
      await api('/api/staff/whatsapp/chats/' + encodeURIComponent(id), { method: 'POST', data: { ...payload, version: chat.version } });
      document.dispatchEvent(new CustomEvent('gh:inbox-changed', { detail: 'whatsapp' }));
      await reload();
    } catch (error) {
      button.disabled = false;
      say(feedback, error.message, true);
      if (/changed this chat/.test(error.message)) await reload();
    }
  };
  const thread = el('ol', { class: 'wa-thread', 'aria-label': 'Messages' }, ...messages.map((message) => {
    const status = SENT[message.status];
    return el('li', { class: 'wa-msg', 'data-dir': message.direction },
      el('span', { class: 'wa-msg-who', text: who(message.author) + ' · ' + when(message.at) }),
      el('span', { class: 'wa-msg-text', text: message.body }),
      status ? el('span', { class: 'wa-msg-status' }, chip(status[0], status[1], message.error || ''), message.error ? el('span', { text: ' ' + message.error }) : null) : null);
  }));
  const actions = el('div', { class: 'crm-row wa-actions' });
  if (chat.state !== 'human' || chat.assignedTo !== settings.me) {
    const take = el('button', { type: 'button', class: 'button', text: 'Take this chat' });
    take.addEventListener('click', () => act({ action: 'take' }, take));
    actions.append(take);
  }
  const giveTo = el('select', { 'aria-label': 'Teammate' }, ...settings.team.map((person) => el('option', { value: person.email, text: person.email })));
  if (chat.assignedTo && settings.team.some((person) => person.email === chat.assignedTo)) giveTo.value = chat.assignedTo;
  const give = el('button', { type: 'button', class: 'button secondary', text: 'Give to teammate' });
  give.addEventListener('click', () => act({ action: 'assign', to: giveTo.value }, give));
  actions.append(el('label', { class: 'wa-give' }, el('span', { class: 'c-sr', text: 'Teammate' }), giveTo), give);
  if (chat.state !== 'bot') {
    const back = el('button', { type: 'button', class: 'button secondary', text: 'Hand back to assistant' });
    back.addEventListener('click', () => act({ action: 'release' }, back));
    actions.append(back);
  }
  if (chat.state !== 'closed') {
    const close = el('button', { type: 'button', class: 'button secondary', text: 'Close chat' });
    close.addEventListener('click', () => act({ action: 'close' }, close));
    actions.append(close);
  }
  const text = el('textarea', { name: 'reply', rows: 3, maxlength: 4096, required: true });
  const send = el('button', { type: 'submit', class: 'button', text: 'Send reply' });
  const templates = settings.templates.length ? el('select', { 'aria-label': 'Reply template', onchange: (event) => {
    const item = settings.templates.find((template) => template.id === event.target.value);
    // Filled like an email reply. A chat has no email address, so {email} is left out.
    if (item) text.value = fill(item.body, { name: chat.name });
  } }, el('option', { value: '', text: 'Use a template' }), ...settings.templates.map((item) => el('option', { value: item.id, text: item.name }))) : null;
  const form = el('form', { class: 'wa-reply' },
    el('label', {}, 'Reply', text), el('div', { class: 'crm-row' }, templates, send));
  form.addEventListener('submit', (event) => { event.preventDefault(); act({ action: 'reply', text: text.value }, send); });
  const notes = [];
  if (!chat.windowOpen) notes.push('Their last message was more than 24 hours ago, so WhatsApp only allows a reply after they write again.');
  if (chat.optedOut) notes.push('This person sent STOP. Nothing can be sent to them.');
  if (!settings.connected.send) notes.push('WhatsApp is not connected yet: replies are kept here but not sent.');
  const title = el('h3', { tabindex: '-1', text: chat.display });
  pane.replaceChildren( title, el('p', { class: 'crm-counts', text: chat.phone }),
    el('p', {}, stateChip(chat.state), chat.assignedTo ? el('span', { text: ' With ' + chat.assignedTo }) : null,
      chat.handoffReason && chat.state === 'waiting' ? el('span', { text: ' · ' + chat.handoffReason }) : null),
    thread, ...notes.map((note) => el('p', { class: 'wa-note', text: note })), feedback, actions,
    chat.optedOut || !chat.windowOpen ? '' : form);
  title.focus({ preventScroll: true });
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
    chip(connected.bridge ? 'Handoff emails on' : 'Handoff emails off', connected.bridge ? 'good' : 'warn'));
  byId('wa-handoff-list').textContent = settings.handoffTo.length ? 'Handoff alerts go to ' + settings.handoffTo.join(', ') + '.'
    : 'Handoff alerts go to the people chosen for form alerts in Settings.';
  const form = byId('wa-settings-form');
  byId('wa-settings').hidden = !canSettings;
  byId('wa-settings-locked').hidden = canSettings;
  if (!canSettings) return;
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

// ---------- Replies from the library ----------
function paintReplies() {
  const { replies, templates } = wa.data;
  byId('wa-replies').replaceChildren(...replies.map((item) => el('li', { class: 'wa-reply-item' },
    el('span', { class: 'wa-chat-top' }, el('strong', { text: item.title }),
      chip(item.state === 'published' ? (item.hasChanges ? 'Live, draft changes' : 'Live') : 'Draft', item.state === 'published' ? 'good' : 'warn'),
      chip(item.botMode === 'handoff' ? 'Hands to a person' : 'Answers', item.botMode === 'handoff' ? 'warn' : 'muted')),
    el('span', { class: 'wa-chat-meta', text: item.words ? 'Words: ' + item.words : 'No words yet: the assistant will never pick this answer.' }))));
  byId('wa-replies-empty').hidden = replies.length > 0;
  byId('wa-templates').replaceChildren(...templates.map((item) => el('li', {}, el('strong', { text: item.name }), el('span', { class: 'wa-chat-meta', text: item.body }))));
  byId('wa-templates-empty').hidden = templates.length > 0;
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
});
