// Operations > WhatsApp (server/whatsapp.mjs, docs/WHATSAPP.md). Three parts:
// 1. Inbox: chats with the company number, the ones waiting for a person first. Open one to take it, give it to a
//    teammate, reply, hand it back to the automatic assistant or close it.
// 2. Number and assistant: the company WhatsApp number (the website follows it), the assistant and AI switches and who
//    gets handoff alerts. Owners change these; everyone else sees them.
// 3. Replies: the knowledge library entries the assistant uses, with the words that bring each one up. They are edited
//    in Workflow > Knowledge library, so one change updates every place.
// Built with DOM calls only (no HTML strings), so message text always shows as text. The server checks every request.
import { api, byId } from '/portal-shared.js';
import { openSheet } from '/dash-detail.js';
import { whenStaffReady, el, chip, say, when } from '/staff-crm-kit.js';

const STATES = { waiting: ['Needs a person', 'bad'], human: ['With the team', 'warn'], bot: ['Assistant', 'good'], closed: ['Closed', 'muted'] };
const SENT = { 'not-sent': ['Not sent', 'warn'], failed: ['Failed', 'bad'], sent: ['Sent', 'muted'], delivered: ['Delivered', 'muted'], read: ['Read', 'good'], received: null };
const wa = { data: null, filter: 'open', loadedAt: 0, open: null };

const stateChip = (state) => chip(...(STATES[state] || [state, 'muted']));
const who = (author) => author === 'customer' ? 'Customer' : author === 'bot' ? 'Assistant' : author === 'system' ? 'Automatic' : author;

async function load() {
  const feedback = byId('wa-feedback');
  try {
    wa.data = await api('/api/staff/whatsapp');
    wa.loadedAt = Date.now();
    say(feedback, '');
    paint();
  } catch (error) {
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
  byId('wa-counts').textContent = counts.waiting + ' need a person · ' + counts.human + ' with the team · ' + counts.bot + ' with the assistant';
  const shown = chats.filter((chat) => wa.filter === 'all' ? true : wa.filter === 'mine' ? chat.assignedTo === me && chat.state === 'human'
    : chat.state === 'waiting' || chat.state === 'human');
  for (const button of byId('wa-filter').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.filter === wa.filter));
  const list = byId('wa-chats');
  list.replaceChildren(...shown.map((chat) => el('li', {},
    el('button', { type: 'button', class: 'wa-chat', onclick: () => openChat(chat.id) },
      el('span', { class: 'wa-chat-top' }, el('strong', { text: chat.display }), stateChip(chat.state)),
      el('span', { class: 'wa-chat-last', text: chat.lastBody || '' }),
      el('span', { class: 'wa-chat-meta', text: [chat.handoffReason && chat.state === 'waiting' ? chat.handoffReason : '',
        chat.assignedTo ? 'With ' + chat.assignedTo : '', when(chat.updatedAt)].filter(Boolean).join(' · ') })))));
  byId('wa-empty').hidden = shown.length > 0;
  byId('wa-empty').textContent = chats.length ? 'Nothing here. Choose All to see every chat.' : 'No WhatsApp chats yet. They show here once WhatsApp is connected.';
}

async function openChat(id) {
  wa.open = id;
  let data;
  try { data = await api('/api/staff/whatsapp/chats/' + encodeURIComponent(id)); } catch (error) { say(byId('wa-feedback'), error.message, true); return; }
  const { chat, messages } = data;
  const feedback = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const act = async (payload, button) => {
    button.disabled = true;
    try {
      await api('/api/staff/whatsapp/chats/' + encodeURIComponent(id), { method: 'POST', data: { ...payload, version: chat.version } });
      await load();
      await openChat(id);
    } catch (error) {
      button.disabled = false;
      say(feedback, error.message, true);
      if (/changed this chat/.test(error.message)) { await load(); await openChat(id); }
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
  if (chat.state !== 'human' || chat.assignedTo !== wa.data.me) {
    const take = el('button', { type: 'button', class: 'button', text: 'Take this chat' });
    take.addEventListener('click', () => act({ action: 'take' }, take));
    actions.append(take);
  }
  const giveTo = el('select', { 'aria-label': 'Teammate' }, ...wa.data.team.map((person) => el('option', { value: person.email, text: person.email })));
  if (chat.assignedTo && wa.data.team.some((person) => person.email === chat.assignedTo)) giveTo.value = chat.assignedTo;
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
  const templates = wa.data.templates.length ? el('select', { 'aria-label': 'Reply template', onchange: (event) => {
    const item = wa.data.templates.find((template) => template.id === event.target.value);
    if (item) text.value = item.body.replace(/\{first_name\}/g, (chat.name || '').split(/\s+/)[0] || 'there');
  } }, el('option', { value: '', text: 'Use a template' }), ...wa.data.templates.map((item) => el('option', { value: item.id, text: item.name }))) : null;
  const form = el('form', { class: 'wa-reply' },
    el('label', {}, 'Reply', text), el('div', { class: 'crm-row' }, templates, send));
  form.addEventListener('submit', (event) => { event.preventDefault(); act({ action: 'reply', text: text.value }, send); });
  const notes = [];
  if (!chat.windowOpen) notes.push('Their last message was more than 24 hours ago, so WhatsApp only allows a reply after they write again.');
  if (chat.optedOut) notes.push('This person sent STOP. Nothing can be sent to them.');
  if (!wa.data.connected.send) notes.push('WhatsApp is not connected yet: replies are kept here but not sent.');
  openSheet({ kicker: 'WhatsApp · ' + chat.phone, title: chat.display, closed: () => { wa.open = null; },
    body: [el('p', {}, stateChip(chat.state), chat.assignedTo ? el('span', { text: ' With ' + chat.assignedTo }) : null,
      chat.handoffReason && chat.state === 'waiting' ? el('span', { text: ' · ' + chat.handoffReason }) : null),
    thread, ...notes.map((note) => el('p', { class: 'wa-note', text: note })), feedback, actions,
    chat.optedOut || !chat.windowOpen ? null : form] });
  thread.lastElementChild?.scrollIntoView({ block: 'nearest' });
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
  button.disabled = true;
  try {
    wa.data = await api('/api/staff/whatsapp/settings', { method: 'PUT', data: { number: form.elements.number.value, bot: form.elements.bot.checked,
      ai: form.elements.ai.checked, handoffTo: [...form.querySelectorAll('input[name="handoffTo"]:checked')].map((input) => input.value),
      updatedAt: wa.data.settings.updatedAt } });
    paint();
    say(feedback, 'Saved. The website shows ' + (wa.data.number.display || 'no number') + '.');
  } catch (error) {
    say(feedback, error.message, true);
    if (/changed since/.test(error.message)) load();
  } finally {
    button.disabled = false;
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
  const view = byId('whatsapp');
  byId('wa-refresh').addEventListener('click', load);
  byId('wa-filter').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-filter]');
    if (!button || !wa.data) return;
    wa.filter = button.dataset.filter;
    paintInbox();
  });
  byId('wa-settings-form').addEventListener('submit', saveSettings);
  load();
  // Opening the tab again refreshes the inbox when it is more than 30 seconds old.
  new MutationObserver(() => {
    if (view.classList.contains('is-active') && Date.now() - wa.loadedAt > 30000) load();
  }).observe(view, { attributes: true, attributeFilter: ['class'] });
});
