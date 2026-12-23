import { api, byId } from '/portal-shared.js';
import { chip, el, templates, when, whenStaffReady } from '/staff-crm-kit.js';
import { messageRow } from '/staff-crm.js';
import { isOld, onTabOpen, shared } from '/staff-desk.js';
import { supportMessages, supportRow } from '/staff-support.js';
import { whatsappChats, whatsappConversation } from '/staff-whatsapp.js';

const root = byId('unified-inbox');
// ask: one page of a channel, through the answer the channel's own list uses, so opening Messages reads each channel once.
const channels = {
  website: { label: 'Website & email', ask: (query, fresh) => shared('/api/staff/contact?' + query, { fresh }), items: 'enquiries', need: 'bookings',
    params: { status: 'all', form: 'all', spam: 'hide' }, source: '#enquiries',
    describe: (row) => ({ title: row.name || row.email || 'Website visitor', subject: row.details?.title || 'Website message',
      preview: row.details?.text || row.message || row.email, waiting: row.status === 'new', at: row.createdAt }) },
  support: { label: 'Customer support', ask: (query, fresh) => supportMessages(query && '?' + query, { fresh }), items: 'messages', need: 'ops', source: '#inbox',
    describe: (row) => ({ title: row.name || row.email, subject: row.byEmail ? 'Customer email' : 'Customer portal', preview: row.message, waiting: !row.reply, at: row.createdAt }) },
  whatsapp: { label: 'WhatsApp', ask: (query, fresh) => whatsappChats(fresh), items: 'chats', need: 'bookings', source: '#whatsapp',
    describe: (row) => ({ title: row.display, subject: row.assignedTo ? 'Assigned to ' + row.assignedTo : row.phone,
      preview: row.lastBody, waiting: row.needsReply, at: row.updatedAt }) },
  employer: { label: 'Employer updates', ask: (query, fresh) => shared('/api/staff/employer-inbox' + (query && '?' + query), { fresh }), items: 'updates', need: 'ops', source: '#pipeline',
    describe: (row) => ({ title: row.company, subject: row.subject || row.category.replaceAll('-', ' '),
      preview: [row.customer, row.role].filter(Boolean).join(' · '), waiting: false, at: row.createdAt }) },
};

function start(session) {
  if (!root || !session.can.has('bookings')) return;
  root.hidden = false;
  const feeds = new Map(Object.entries(channels).filter(([, channel]) => session.can.has(channel.need))
    .map(([key, channel]) => [key, { ...channel, rows: new Map(), data: null, next: null, ticket: 0, pending: false, error: false }]));
  let selection = null;
  let opening = 0;
  let askedAt = 0;
  const list = el('ul', { class: 'portal-list wa-chats' });
  const conversation = el('section', { class: 'harbour-inbox-thread', 'aria-label': 'Selected conversation' });
  const directory = el('div', { class: 'harbour-inbox-list' });
  const workspace = el('div', { class: 'harbour-inbox' }, directory, conversation);
  const scope = el('select', { id: 'unified-channel' }, el('option', { value: 'all', text: 'All channels' }),
    [...feeds].map(([key, feed]) => el('option', { value: key, text: feed.label })));
  const search = el('input', { type: 'search', id: 'unified-search', maxlength: 120 });
  const waiting = el('input', { type: 'checkbox' });
  const counts = el('p', { class: 'crm-counts', role: 'status' });
  const refresh = el('button', { type: 'button', class: 'button secondary', text: 'Refresh inbox', onclick: () => loadVisible() });
  const more = el('button', { type: 'button', class: 'button secondary', text: 'Load older conversations', onclick: () => loadVisible({ append: true }) });
  const controls = el('div', { class: 'crm-toolbar harbour-inbox-tools' },
    el('label', {}, 'Channel', scope), el('label', { class: 'crm-grow' }, 'Search loaded conversations', search),
    el('label', { class: 'd-check' }, waiting, 'Needs a reply'), refresh);
  directory.append(controls, counts, list, more,
    el('nav', { class: 'harbour-channel-links', 'aria-label': 'Channel tools' },
      [...feeds.values()].map((feed) => el('a', { href: feed.source, text: feed.label }))));
  root.replaceChildren(el('h2', { text: 'Unified inbox' }), workspace);
  const displayed = () => [...feeds].filter(([key]) => scope.value === 'all' || scope.value === key);
  search.addEventListener('input', paintList);
  waiting.addEventListener('change', paintList);
  scope.addEventListener('change', () => { closeConversation(false); paintList(); });

  function paintList() {
    const visible = displayed();
    const q = search.value.trim().toLowerCase();
    const rows = visible.flatMap(([key, feed]) => [...feed.rows.values()].map((row) => ({ key, row, feed, ...feed.describe(row) })))
      .filter((entry) => (!waiting.checked || entry.waiting)
        && [entry.title, entry.subject, entry.preview, entry.feed.label].some((value) => String(value || '').toLowerCase().includes(q)))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key) || String(a.row.id).localeCompare(String(b.row.id)));
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.conversation : null;
    list.replaceChildren(...rows.map((entry) => {
      const key = entry.key + ':' + entry.row.id;
      return el('li', {}, el('button', { type: 'button', class: 'wa-chat', 'data-conversation': key,
        'aria-current': selection?.key === key ? 'true' : null,
        onclick: () => openConversation(entry.key, entry.row) },
        el('span', { class: 'wa-chat-top' }, el('strong', { text: entry.title }), chip(entry.feed.label, 'muted')),
        el('span', { class: 'wa-chat-last', text: entry.subject }),
        el('span', { class: 'wa-chat-last', text: entry.preview }),
        el('span', { class: 'wa-chat-meta' }, entry.at ? when(entry.at) : '', entry.waiting ? chip('Needs a reply', 'warn') : null)));
    }));
    if (focused) [...list.querySelectorAll('button')].find((item) => item.dataset.conversation === focused)?.focus({ preventScroll: true });
    const pending = visible.some(([, feed]) => feed.pending);
    const failed = visible.filter(([, feed]) => feed.error).map(([, feed]) => feed.label);
    list.setAttribute('aria-busy', String(pending));
    counts.textContent = [
      pending ? 'Loading conversations…' : (rows.length ? rows.length + ' loaded conversation' + (rows.length === 1 ? '' : 's') : 'No conversations match.'),
      failed.length ? 'Unavailable: ' + failed.join(', ') + '. Refresh to try again.' : '',
    ].filter(Boolean).join(' ');
    more.hidden = !visible.some(([, feed]) => feed.next);
    more.disabled = refresh.disabled = pending;
  }

  async function loadChannel(key, { append = false, fresh = true } = {}) {
    const feed = feeds.get(key);
    if (!feed || (append && (!feed.next || feed.pending))) return;
    const ticket = ++feed.ticket;
    feed.pending = true;
    feed.error = false;
    paintList();
    try {
      const data = await feed.ask(String(new URLSearchParams({ ...feed.params, ...(append ? feed.next : null) })), fresh);
      if (ticket !== feed.ticket) return;
      if (!append) feed.rows.clear();
      for (const row of data[feed.items]) feed.rows.set(row.id, row);
      feed.next = data.next;
      feed.data = data;
      if (selection?.channel === key && !feed.rows.has(selection.id)) closeConversation(false);
    } catch {
      if (ticket === feed.ticket) {
        feed.error = true;
        askedAt = 0;
        if (!append) {
          feed.rows.clear();
          feed.next = null;
          if (selection?.channel === key) closeConversation(false);
        }
      }
    } finally {
      if (ticket === feed.ticket) { feed.pending = false; paintList(); }
    }
  }

  function loadVisible(how) {
    return Promise.all(displayed().map(([key]) => loadChannel(key, how)));
  }

  function closeConversation(restore = true) {
    const previous = selection;
    selection = null;
    opening++;
    workspace.classList.remove('has-conversation');
    conversation.removeAttribute('aria-busy');
    conversation.replaceChildren(el('p', { class: 'crm-counts', text: 'Choose a conversation to view its details.' }));
    paintList();
    if (restore) ([...list.querySelectorAll('button')].find((item) => item.dataset.conversation === previous?.key) || search).focus();
  }

  async function openConversation(channel, row) {
    const feed = feeds.get(channel);
    selection = { channel, id: row.id, key: channel + ':' + row.id };
    const ticket = ++opening;
    const body = el('div');
    const title = el('h3', { text: channel === 'employer' ? row.company : feed.label, tabindex: '-1' });
    workspace.classList.add('has-conversation');
    conversation.replaceChildren(el('button', { type: 'button', class: 'button secondary compact',
      text: 'Back to conversations', onclick: () => closeConversation() }), title, body);
    title.focus({ preventScroll: true });
    conversation.setAttribute('aria-busy', 'true');
    body.textContent = 'Loading conversation…';
    paintList();
    try {
      if (channel === 'website') {
        const kit = await templates().catch(() => null);
        if (ticket !== opening) return;
        body.replaceChildren(el('ul', { class: 'portal-list' }, messageRow(row, { expanded: true, kit })));
      } else if (channel === 'support') {
        body.replaceChildren(el('ul', { class: 'portal-list' }, supportRow(row)));
      } else if (channel === 'whatsapp') {
        const thread = await api('/api/staff/whatsapp/chats/' + encodeURIComponent(row.id));
        if (ticket !== opening) return;
        title.remove();
        whatsappConversation(body, row.id, thread, feed.data, async () => {
          await loadChannel(channel);
          const fresh = feed.rows.get(row.id);
          if (fresh && ticket === opening) await openConversation(channel, fresh);
        });
      } else {
        body.replaceChildren(el('p', { text: row.subject || row.category.replaceAll('-', ' ') }),
          el('p', { class: 'crm-meta', text: [row.customer, row.role, row.sender, when(row.createdAt)].filter(Boolean).join(' · ') }),
          el('a', { href: '#pipeline', text: 'Open application pipeline' }));
      }
    } catch (error) {
      if (ticket === opening) body.replaceChildren(el('p', { role: 'alert', text: error.message }));
    } finally {
      if (ticket === opening) conversation.removeAttribute('aria-busy');
    }
  }

  document.addEventListener('gh:inbox-changed', ({ detail }) => {
    if (!askedAt || !feeds.has(detail)) return;
    if (detail === 'whatsapp' && selection?.channel === 'whatsapp') return; // the active composer refreshes its own thread
    const previous = selection;
    loadChannel(detail).then(() => {
      if (detail !== 'website' || previous?.channel !== detail || selection !== previous) return;
      const fresh = feeds.get(detail).rows.get(previous.id);
      if (fresh) openConversation(detail, fresh);
    });
  });
  closeConversation(false);
  onTabOpen(root, () => {
    if (!isOld(askedAt)) return;
    askedAt = Date.now();
    for (const key of feeds.keys()) loadChannel(key, { fresh: false });
  });
}

whenStaffReady(start);
