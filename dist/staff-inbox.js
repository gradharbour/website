// Operations > Messages. A switch chooses one of five lists: All in one, Website (staff-crm.js), Support (staff-support.js),
// Emails to approve (staff-mail-drafts.js) and Employer emails (staff-mail.js). "All in one" is made here: website messages, support, WhatsApp and employer updates in
// one list, newest first, with the chosen one open beside it (on a phone: in its place). It uses the rows of the channels' own lists,
// so a message is answered or changed the same way in both.
import { api, byId, plainText } from '/portal-shared.js';
import { chip, el, say, templates, when, whenStaffReady } from '/staff-crm-kit.js';
import { messageRow, previewOf, showWaiting } from '/staff-crm.js';
import { chatRow, customerButtons, foldFilters, goOn, isOld, keepFocus, onNews, onScreen, onTabOpen, pause, shared, whenFree } from '/staff-desk.js';
import { moveWork, whose } from '/staff-give.js';
import { supportMessages, supportRow } from '/staff-support.js';
import { aboutChat, whatsappChats, whatsappConversation } from '/staff-whatsapp.js';

// ---------- The switch ----------
const tabs = byId('message-switch');
const choices = () => [...tabs.querySelectorAll('button')].filter((item) => !item.hidden);

// The chosen list is on screen, the others are not (.is-off). "hidden" on a list is something else: the role may not see it.
function showPanel(id) {
  for (const item of tabs.querySelectorAll('button')) {
    const chosen = item.dataset.panel === id;
    item.setAttribute('aria-pressed', String(chosen));
    byId(item.dataset.panel).classList.toggle('is-off', !chosen);
  }
  showChosen();
}

// On a phone the row is wider than the screen: the chosen button comes to its middle, again when a number arrives and moves it.
function showChosen() {
  const item = tabs.querySelector('[aria-pressed="true"]');
  if (item) tabs.scrollLeft += item.getBoundingClientRect().left - tabs.getBoundingClientRect().left - (tabs.clientWidth - item.offsetWidth) / 2;
}

// #enquiries, #inbox, #mail-drafts, #employer-emails and #unified-inbox open their list, and so does an address inside one of them: alerts, emails and
// other tabs link to these. #messages keeps the list that was open. staff-views.js opened the tab itself a moment before.
function follow() {
  const target = byId(location.hash.slice(1).split('?')[0]);
  const panel = target && choices().map((item) => byId(item.dataset.panel)).find((item) => item.contains(target));
  if (!panel) return;
  showPanel(panel.id);
  // From the top of the tab, so the switch is in sight.
  if (target === panel) window.scrollTo({ top: 0 }); else target.scrollIntoView({ block: 'start' });
}

function startSwitch() {
  for (const item of tabs.querySelectorAll('button')) {
    item.addEventListener('click', () => {
      showPanel(item.dataset.panel);
      // The address follows, so a reload or a copied address opens the same list.
      history.replaceState(history.state, '', '#' + item.dataset.panel);
    });
  }
  if (window.ResizeObserver) { const watch = new ResizeObserver(showChosen); for (const item of [tabs, ...tabs.querySelectorAll('button')]) watch.observe(item); }
  window.addEventListener('hashchange', follow);
  // The address the page was opened with: once more after the tab is open (for the scrolling), and now, because this file can finish
  // loading after the page has already said that it is ready.
  document.addEventListener('gh:staff-ready', follow);
  follow();
}

// ---------- All in one ----------
const root = byId('unified-inbox');
// Rows at first, and more with each "Show older". A phone shows them on the page itself, so fewer; beside a conversation the list scrolls.
const STEP = window.matchMedia?.('(max-width: 760px)').matches ? 10 : 20;
// ask: one page of a channel, through the answer the channel's own list uses, so opening Messages reads each channel once.
// describe: one row in the words of the list. about: what it is, or from which number. me: the signed-in teammate's address.
const channels = {
  website: { label: 'Website', ask: (query, fresh) => shared('/api/staff/contact?' + query, { fresh }), items: 'enquiries', need: 'bookings',
    params: { status: 'all', form: 'all', spam: 'hide' },
    describe: (row) => ({ title: row.name || row.email || 'Website visitor', about: row.details?.title,
      preview: (row.details && previewOf(row.details)) || row.message, waiting: row.status === 'new', at: row.createdAt }) },
  support: { label: 'Support', ask: (query, fresh) => supportMessages(query && '?' + query, { fresh }), items: 'messages', need: 'ops',
    describe: (row) => ({ title: row.name || row.email, about: row.byEmail ? 'By email' : 'From their dashboard', preview: row.message, waiting: !row.reply, at: row.createdAt }) },
  whatsapp: { label: 'WhatsApp', ask: (query, fresh) => whatsappChats(fresh), items: 'chats', need: 'bookings',
    describe: (row, me) => ({ title: row.display, about: aboutChat(row, me), preview: row.lastBody, waiting: row.needsReply, at: row.updatedAt }) },
  employer: { label: 'Employer updates', one: 'Employer update', ask: (query, fresh) => shared('/api/staff/employer-inbox' + (query && '?' + query), { fresh }), items: 'updates', need: 'ops',
    describe: (row) => ({ title: row.company, about: [row.customer, row.role].filter(Boolean).join(', '), preview: subjectOf(row), waiting: false, at: row.createdAt }) },
};
const subjectOf = (update) => update.subject || update.category.replaceAll('-', ' ');

// An employer's answer about one application. The server names the customer; their id is not in the answer yet, so the buttons show when
// it is, or when the customer has no name and shows with an email address.
const updateCard = (update) => el('div', { class: 'crm-msg' },
  el('h3', { text: update.company }),
  el('p', { class: 'crm-meta', text: ['Employer update', when(update.createdAt)].join(' · ') }),
  el('p', { class: 'crm-text', text: subjectOf(update) }),
  el('p', { class: 'crm-meta', text: [update.role, update.customer, update.sender ? 'from ' + update.sender : ''].filter(Boolean).join(' · ') }),
  el('div', { class: 'portal-actions' }, el('a', { class: 'button secondary', href: '#pipeline', text: 'Open the pipeline' }),
    customerButtons({ id: update.candidateId, email: update.customer?.includes('@') ? update.customer : '', tab: 'jobs', part: 'jobs' })));

function startAllInOne(session) {
  const feeds = new Map(Object.entries(channels).filter(([, channel]) => session.can.has(channel.need))
    .map(([key, channel]) => [key, { ...channel, rows: new Map(), data: null, next: null, ticket: 0, pending: false, failed: false }]));
  let selection = null;
  let opening = 0;
  let askedAt = 0;
  let limit = STEP;
  let resume = null; // while a channel loads
  const search = el('input', { type: 'search', id: 'unified-search', maxlength: 120, autocomplete: 'off' });
  const scope = el('select', { id: 'unified-channel' }, el('option', { value: 'all', text: 'All' }), [...feeds].map(([key, feed]) => el('option', { value: key, text: feed.label })));
  const waiting = el('strong', { text: '0' });
  const onlyWaiting = el('button', { type: 'button', class: 'ct-flag crm-stay', 'data-tone': 'warn', 'aria-pressed': 'false' }, 'Needs a reply ', waiting);
  const onlyMine = el('button', { type: 'button', class: 'ct-flag crm-stay', 'aria-pressed': 'false', text: 'Mine' });
  const refresh = el('button', { type: 'button', class: 'button secondary crm-stay lk-refresh', text: 'Refresh', onclick: () => { say(notice, ''); loadVisible(); } });
  const notice = el('p', { class: 'portal-feedback', id: 'unified-feedback', role: 'status', tabindex: '-1', hidden: true });
  const problem = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const list = el('ul', { class: 'wa-chats crm-chats' });
  const more = el('button', { type: 'button', class: 'button secondary', text: 'Show older', hidden: true });
  const pane = el('section', { class: 'harbour-inbox-thread', 'aria-label': 'The chosen conversation' });
  const workspace = el('div', { class: 'harbour-inbox' }, el('div', { class: 'harbour-inbox-list' }, list, more), pane);
  root.replaceChildren(el('h2', { class: 'c-sr', text: 'All in one' }),
    el('div', { class: 'crm-toolbar harbour-inbox-tools', role: 'search', 'aria-label': 'Filter conversations' },
      el('label', { class: 'crm-grow' }, 'Search', search), el('label', {}, 'Channel', scope), onlyWaiting, onlyMine, refresh),
    notice, problem, workspace);
  foldFilters(root.querySelector('.crm-toolbar'), () => (scope.value === 'all' ? 0 : 1));
  const shown = () => [...feeds].filter(([key]) => scope.value === 'all' || scope.value === key);

  search.addEventListener('input', () => { limit = STEP; paint(); });
  scope.addEventListener('change', () => { limit = STEP; closeConversation(false); });
  const pressed = (flag) => flag.getAttribute('aria-pressed') === 'true';
  for (const flag of [onlyWaiting, onlyMine]) flag.addEventListener('click', () => {
    flag.setAttribute('aria-pressed', String(!pressed(flag)));
    limit = STEP;
    paint();
  });
  more.addEventListener('click', () => {
    limit += STEP;
    paint();
    if (rows().length < limit) loadVisible({ append: true });
  });
  // Escape goes back to the list, but not out of a box with typed text in it.
  pane.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && selection && !/^(TEXTAREA|INPUT|SELECT)$/.test(event.target.tagName)) closeConversation();
  });

  // ---------- The list ----------
  const loaded = () => shown().flatMap(([channel, feed]) => [...feed.rows.values()].map((row) => {
    const { about, ...words } = feed.describe(row, session.email);
    // Who has it, while it waits. A chat says it itself.
    return { channel, row, key: channel + ':' + row.id, about: [feed.one || feed.label, words.waiting && row.person ? whose(row) : '', about].filter(Boolean).join(' · '), mine: (row.person || row.assignedTo) === session.email, ...words };
  }));
  function rows() {
    const words = plainText(search.value).trim();
    const [waits, mine] = [pressed(onlyWaiting), pressed(onlyMine)];
    return loaded().filter((entry) => (!waits || entry.waiting) && (!mine || entry.mine) && [entry.title, entry.about, entry.preview].some((value) => plainText(value).includes(words)))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key));
  }

  function paint() {
    const found = rows();
    const pending = shown().some(([, feed]) => feed.pending);
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.conversation : null;
    const empty = pending ? 'Loading…' : search.value.trim() ? 'Nothing found in the conversations shown so far.'
      : pressed(onlyMine) ? 'Nothing here is yours.' : pressed(onlyWaiting) ? 'Nobody waits for a reply.' : 'No conversations yet.';
    list.replaceChildren(...(found.length ? found.slice(0, limit).map((entry) => chatRow({ name: 'data-conversation', key: entry.key, current: selection?.key === entry.key,
      onOpen: () => { say(notice, ''); openConversation(entry.channel, entry.row); }, title: entry.title, about: entry.about, at: entry.at, words: entry.preview,
      state: entry.waiting ? chip('Needs a reply', 'warn') : null })) : [el('li', { class: 'empty', text: empty })]));
    if (focused) [...list.querySelectorAll('button')].find((item) => item.dataset.conversation === focused)?.focus({ preventScroll: true });
    list.setAttribute('aria-busy', String(pending));
    waiting.textContent = String(loaded().filter((entry) => entry.waiting).length);
    more.hidden = found.length <= limit && !shown().some(([, feed]) => feed.next);
    if (pending) resume ||= pause(more, refresh);
    else { resume?.(); resume = null; }
    const failed = shown().filter(([, feed]) => feed.failed).map(([, feed]) => feed.label);
    say(problem, failed.length ? 'Not loaded: ' + failed.join(', ') + '. Press Refresh to try again.' : '', true);
  }

  // True when the channel is loaded. After a failure the rows from before stay, and the line above the list says so.
  // news: read by itself, so the older ones that were loaded stay. It says whether the answer may be drawn (onNews).
  async function loadChannel(key, { append = false, fresh = true, news = null } = {}) {
    const feed = feeds.get(key);
    if (append && (!feed.next || feed.pending)) return false;
    const mine = ++feed.ticket;
    feed.pending = true;
    feed.failed = false;
    let draw = true;
    paint();
    try {
      const data = await feed.ask(String(new URLSearchParams({ ...feed.params, ...(append ? feed.next : null) })), fresh);
      if (mine !== feed.ticket) return false;
      draw = !news || news();
      if (!draw) return false;
      const page = data[feed.items];
      const last = page.length && Date.parse(feed.describe(page.at(-1), session.email).at);
      const older = news && data.next ? [...feed.rows.values()].filter((row) => Date.parse(feed.describe(row, session.email).at) < last) : [];
      if (!append) feed.rows.clear();
      for (const row of [...page, ...older]) feed.rows.set(row.id, row);
      if (!older.length) feed.next = data.next;
      feed.data = data;
      if (key === 'website') showWaiting(data);
      if (selection?.channel === key && !feed.rows.has(selection.id)) closeConversation(false);
      return true;
    } catch {
      if (mine !== feed.ticket) return false;
      feed.failed = true;
      askedAt = 0;
      return false;
    } finally {
      if (mine === feed.ticket) { feed.pending = false; if (draw) paint(); }
    }
  }
  const loadVisible = (how) => Promise.all(shown().map(([key]) => loadChannel(key, how)));

  // ---------- The open conversation ----------
  const stateOf = (row) => [row.status, row.spamStatus, row.repliedAt, row.updatedAt, row.person].join();
  function closeConversation(back = true) {
    const key = selection?.key;
    selection = null;
    opening++;
    workspace.classList.remove('has-conversation');
    pane.removeAttribute('aria-busy');
    pane.replaceChildren(el('p', { class: 'crm-counts', text: 'Choose a conversation to read and answer it.' }));
    paint();
    if (back) ([...list.querySelectorAll('button')].find((item) => item.dataset.conversation === key) || search).focus();
  }

  // focus: false after a change in the open one. It is drawn again where it is, and the line that says what happened has the focus.
  async function openConversation(channel, row, { focus = true } = {}) {
    const key = channel + ':' + row.id;
    const again = selection?.key === key;
    const mine = ++opening;
    selection = { channel, id: row.id, key, state: stateOf(row) };
    workspace.classList.add('has-conversation');
    paint();
    const show = (...parts) => {
      pane.replaceChildren(el('button', { type: 'button', class: 'button secondary compact crm-back', text: 'Back to conversations', onclick: () => closeConversation() }), ...parts);
      if (!focus) return;
      // On a phone it takes the place of the list, which can be far down the page.
      if (!again && pane.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' });
      const title = pane.querySelector('h3');
      if (!title) return;
      title.tabIndex = -1;
      goOn(title, list);
    };
    if (!again) show(el('p', { class: 'crm-counts', text: 'Loading…' }));
    pane.setAttribute('aria-busy', 'true');
    try {
      if (channel === 'website') {
        const kit = await templates().catch(() => null);
        if (mine === opening) show(messageRow(row, { kit, place: { feedback: notice, reload: websiteChanged } }));
      } else if (channel === 'support') {
        show(el('ul', { class: 'portal-list' }, supportRow(row, { alone: true, feedback: notice })));
      } else if (channel === 'whatsapp') {
        const chat = await api('/api/staff/whatsapp/chats/' + encodeURIComponent(row.id));
        if (mine !== opening) return;
        keepFocus(pane, () => {
          const body = el('div');
          show(body);
          whatsappConversation(body, row.id, chat, feeds.get(channel).data, async () => {
            await loadChannel(channel, { fresh: false });
            const fresh = feeds.get(channel).rows.get(row.id);
            if (fresh && mine === opening) await openConversation(channel, fresh);
          }, notice, focus);
        });
      } else {
        show(updateCard(row));
      }
    } catch (error) {
      if (mine === opening) show(el('p', { class: 'portal-feedback', 'data-error': true, role: 'alert', text: error.message }));
    } finally {
      if (mine === opening) pane.removeAttribute('aria-busy');
    }
  }

  // A button on the open website message changed it: the list again, and the message as it is now. It can be gone (spam, deleted).
  async function websiteChanged() {
    const done = await loadChannel('website', { fresh: false });
    const fresh = selection?.channel === 'website' && feeds.get('website').rows.get(selection.id);
    if (fresh) await openConversation('website', fresh, { focus: false });
    return done;
  }

  // Something changed in a channel. In its own list or tab: this list asks again when it is opened next. From here: an open website
  // message or WhatsApp chat loads its channel itself; an answer to a customer leaves its row open, so only the list follows.
  document.addEventListener('gh:inbox-changed', ({ detail }) => {
    if (!feeds.has(detail)) return;
    if (!onScreen(root)) askedAt = 0; else if (detail === 'support') loadChannel(detail, { fresh: false });
  });
  // Given to somebody on this page: the line follows. The open conversation has its own badge.
  addEventListener('gh:work-changed', ({ detail }) => {
    for (const [kind, feed] of feeds) for (const row of feed.rows.values()) if (['website', 'support'].includes(kind)) moveWork(row, detail, kind, row.candidateId);
    const now = selection && feeds.get(selection.channel).rows.get(selection.id);
    if (now) selection.state = stateOf(now);
    if (detail.changed.some(({ kind }) => kind === 'chat') && feeds.has('whatsapp')) loadChannel('whatsapp', { fresh: false }); else paint();
  });
  document.addEventListener('gh:task-saved', ({ detail }) => { if (detail?.created && onScreen(root)) say(notice, detail.created); });
  closeConversation(false);
  async function readAll(how) {
    askedAt = Date.now();
    await Promise.all([...feeds.keys()].map((key) => loadChannel(key, { fresh: false, ...how })));
    // The open conversation changed somewhere else meanwhile: draw it again. If not it stays, with an answer that is being typed. Somebody
    // who types in it now goes on first.
    const changed = () => {
      const now = selection && feeds.get(selection.channel).rows.get(selection.id);
      return now && stateOf(now) !== selection.state ? now : null;
    };
    if (changed()) whenFree('open-conversation', () => { if (changed()) openConversation(selection.channel, changed(), { focus: false }); }, pane);
  }
  onTabOpen(root, () => { if (isOld(askedAt)) readAll(); });
  onNews(root, { key: 'all-in-one', about: ({ area, customer, subject }) => area === 'messages' || (area === 'work' && ['website', 'support'].some((kind) => [...feeds.get(kind)?.rows.values() || []].some((row) => row.id === subject || (customer && row.candidateId === customer)))), read: (news) => readAll({ news }), off: () => { askedAt = 0; }, askedAt: () => askedAt, drawn: list });
}

whenStaffReady((session) => {
  if (!session.can.has('bookings')) return;
  if (tabs) startSwitch();
  if (root) startAllInOne(session);
});
