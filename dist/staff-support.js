// Operations > Messages > Support (staffSupport and replySupport in server/staff.mjs): messages customers wrote in their dashboard or
// by email to support@. The ones that wait for an answer stand first, the longest wait on top; answered ones are folded under them.
// An answer always goes to the customer's dashboard and one email goes too (supportReplySend, server/support-drafts.mjs), so the form
// says beforehand what Send does and afterwards what happened. "All in one" (staff-inbox.js) shows the same rows.
import { api, button, byId, refocus } from '/portal-shared.js';
import { chip, el, openCustomer, roleAddress, say, waitingChip, when, whenStaffReady } from '/staff-crm-kit.js';
import { customerNames, dashboardLink, forget, isOld, keepTyped, longText, onNews, onScreen, onTabOpen, panelCount, pause, redraw, shared } from '/staff-desk.js';
import { workBadge, workMenu } from '/staff-give.js';
import { whenShown } from '/staff-views.js';

const inbox = {
  list: byId('staff-support'), done: byId('staff-support-done'), folded: byId('support-done'), more: byId('more-support'),
  refresh: byId('refresh-support'), feedback: byId('inbox-feedback'), whose: byId('support-whose'), rows: new Map(), next: null, loading: false, askedAt: 0, mine: false,
};

// One page of messages, with the names of the customers where they are known. This list and "All in one" share one answer (shared).
export async function supportMessages(query = '', { fresh = false } = {}) {
  const [page, names] = await Promise.all([shared('/api/staff/support' + query, { fresh }), customerNames()]);
  if (!query) showUnanswered(page.messages, page.next); // a filter does not change the number
  return { ...page, messages: page.messages.map((message) => ({ ...message, name: message.name || names.get(message.candidateId) || '' })) };
}
// How many wait for an answer, on the switch in Messages. next: older messages exist that are not loaded.
const showUnanswered = (messages, next) => panelCount('inbox', messages.filter((message) => !message.reply).length, Boolean(next));

// What came with an email and is not kept here (the owner's mailbox has the whole email).
function missing({ byEmail, cut, attachments }) {
  if (!byEmail || (!cut && !attachments)) return '';
  const files = attachments ? attachments + (attachments === 1 ? ' file' : ' files') : '';
  if (cut) return 'Shortened here' + (files ? ', ' + files : '') + '. The full email is in the owner’s mailbox.';
  return files + ' came with it. ' + (attachments === 1 ? 'It is' : 'They are') + ' in the owner’s mailbox.';
}

// alone: the row is the open conversation of "All in one", so Reply is the one thing to do there. feedback: the line above the list.
let made = 0;
export function supportRow(message, { alone = false, feedback = inbox.feedback } = {}) {
  const path = '/api/staff/support/' + encodeURIComponent(message.id);
  const id = 'support-reply-' + ++made;
  const row = el('li', { class: 'crm-support', 'data-id': message.id });
  // Who has it, while it waits. The badge and the button share it.
  const work = { kind: 'support', id: message.id, own: message.own, lead: message.lead, person: message.person, who: message.name || message.email, customer: { id: message.candidateId, name: message.name } };
  const badge = workBadge(work);
  const give = workMenu(work);
  row.work = work;
  const chips = el('div', { class: 'crm-chips' });
  const answer = el('div', { class: 'crm-answer' });
  const sent = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  // What happened to a reply is said in this row, or above the list when something else has its place by then.
  const tell = (line, text, error = false) => (row.isConnected ? say(line, text, error) : say(feedback, (message.name || message.email) + ': ' + text, error));

  // ---------- The reply form: closed until Reply is pressed, open when a reply is waiting in it ----------
  const box = el('textarea', { name: 'reply', rows: '4', maxlength: '2000', required: true });
  const typing = keepTyped(box, 'support:' + message.id);
  const problem = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const send = el('button', { type: 'submit', class: 'button primary', text: 'Send reply' });
  const suggest = message.suggestedReply ? button('Use suggested reply', () => {
    if (box.value.trim() && box.value !== message.suggestedReply && !window.confirm('Replace what you typed with the suggested reply?')) return;
    box.value = message.suggestedReply;
    typing.keep();
    box.focus();
  }) : null;
  const form = el('form', { class: 'portal-form crm-reply', id, hidden: !box.value }, el('label', {}, 'Your reply', box), problem,
    el('p', { class: 'crm-meta', text: message.byEmail ? 'Goes in full by email to the address they wrote from, and shows in their dashboard.'
      : 'Shows in their dashboard. They also get a short email that there is an answer.' }),
    el('div', { class: 'portal-actions' }, send, suggest));
  const reply = button('Reply', () => open(form.hidden));
  reply.setAttribute('aria-controls', id);
  function open(on, focus = true) {
    form.hidden = !on;
    showReply();
    if (focus) (on ? box : reply).focus();
  }
  function showReply() {
    reply.textContent = message.reply ? 'Reply again' : 'Reply';
    reply.className = 'button ' + (alone && form.hidden && !message.reply ? 'primary' : 'secondary');
    reply.setAttribute('aria-expanded', String(!form.hidden));
  }
  // Closing keeps what was typed: Reply shows it again.
  form.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); open(false); } });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    send.disabled = box.readOnly = true;
    form.setAttribute('aria-busy', 'true');
    say(problem, '');
    say(sent, '');
    typing.sending();
    let refused = false;
    try {
      const result = await api(path, { method: 'PATCH', data: { reply: box.value } });
      forget('/api/staff/support');
      Object.assign(message, { reply: result.message.reply, repliedAt: result.message.repliedAt });
      box.value = '';
      suggest?.remove();
      paint();
      tell(sent, result.emailNote);
      document.dispatchEvent(new CustomEvent('gh:inbox-changed', { detail: 'support' }));
    } catch (error) {
      // Nothing was saved: the text stays in the box, with the reason under it.
      refused = true;
      typing.refused();
      tell(problem, error.message, true);
    } finally {
      send.disabled = box.readOnly = false;
      form.removeAttribute('aria-busy');
      // Whoever went on with something else meanwhile stays there.
      const here = document.activeElement === document.body || form.contains(document.activeElement);
      if (refused) refocus(send, problem, true); else open(false, here);
    }
  });

  // ---------- The answer, and the ones before it ----------
  function paint() {
    if (give) give.hidden = Boolean(message.reply);
    chips.replaceChildren(...[message.reply ? null : badge, message.byEmail ? chip('By email') : null, message.reply ? chip('Answered', 'good') : waitingChip(message.createdAt),
      !message.reply && message.reviewKind === 'Complaint or billing decision' ? chip('Complaint or billing', 'warn') : null].filter(Boolean));
    showReply();
    answer.replaceChildren(...(message.reply ? [el('p', { class: 'crm-meta', text: 'Answered ' + when(message.repliedAt) }), longText(message.reply), history(path)] : []));
  }
  const gone = missing(message);
  row.append(
    el('div', { class: 'crm-msg-head' }, el('h3', {}, el('button', { type: 'button', class: 'crm-who', text: message.name || message.email,
      'aria-label': 'Open customer ' + (message.name || message.email), onclick: () => openCustomer({ id: message.candidateId, email: message.email, tab: 'emails' }) })), chips),
    el('p', { class: 'crm-meta', text: [when(message.createdAt), message.name ? message.email : ''].filter(Boolean).join(' · ') }),
    ...(message.roleId ? [el('p', { class: 'crm-meta' }, 'About ', el('a', { class: 'd-link', href: roleAddress(message.candidateId, message.roleId), text: message.role + ' at ' + message.company }))] : []),
    longText(message.message), ...(gone ? [el('p', { class: 'crm-meta', text: gone })] : []), answer,
    el('div', { class: 'portal-actions' }, reply, give, dashboardLink(message.candidateId, 'support')), form, sent);
  paint();
  return row;
}

// Every answer to one message, newest first, loaded when it is opened.
function history(path) {
  const list = el('ul', { class: 'portal-list' });
  const status = el('p', { class: 'portal-feedback', role: 'status', hidden: true });
  const earlier = button('Load older replies', () => load(true));
  const box = el('details', { class: 's-fold' }, el('summary', { text: 'All replies' }), list, earlier, status);
  earlier.hidden = true;
  let next = null;
  let ticket = 0;
  async function load(append = false) {
    const mine = ++ticket;
    const resume = pause(earlier);
    say(status, '');
    try {
      const result = await api(path + (append ? '?before=' + encodeURIComponent(next) : ''));
      if (mine !== ticket) return;
      const items = result.replies.map((entry) => el('li', {}, longText(entry.reply),
        el('p', { class: 'crm-meta', text: [entry.actorEmail, when(entry.createdAt)].filter(Boolean).join(' · ') })));
      if (append) list.append(...items); else list.replaceChildren(...items);
      next = result.next;
      earlier.hidden = !next;
    } catch (error) {
      if (mine === ticket) say(status, error.message, true);
    } finally { if (mine === ticket) resume(); }
  }
  box.addEventListener('toggle', () => { if (box.open) load(); });
  return box;
}

// ---------- The list ----------
function paintInbox() {
  const all = [...inbox.rows.values()];
  const waiting = all.filter(({ message }) => !message.reply).sort((a, b) => a.message.createdAt.localeCompare(b.message.createdAt));
  const done = all.filter(({ message }) => message.reply).sort((a, b) => b.message.createdAt.localeCompare(a.message.createdAt));
  redraw(inbox.list, ...(waiting.length ? waiting.map(({ row }) => row)
    : [el('li', { class: 'empty', text: inbox.mine ? 'No message waits for you.' : all.length ? 'Every message has an answer.' : 'No support messages yet.' })]));
  redraw(inbox.done, ...done.map(({ row }) => row));
  inbox.folded.hidden = !done.length;
  const count = inbox.folded.querySelector('.crm-col-count');
  if (count) count.textContent = String(done.length);
}

// news: read by itself, so the older ones that were loaded stay, and so does the line above the list. It says whether the answer may
// be drawn (onNews).
async function loadInbox({ append = false, fresh = true, news = null } = {}) {
  if (inbox.loading || (append && !inbox.next)) return;
  inbox.loading = true;
  const { mine } = inbox;
  if (!append) inbox.askedAt = Date.now();
  const resume = pause(inbox.more, inbox.refresh);
  let first = null; // of the older messages that came in
  inbox.list.setAttribute('aria-busy', 'true');
  if (!news) say(inbox.feedback, '');
  try {
    const query = String(new URLSearchParams({ ...(append ? inbox.next : {}), ...(inbox.mine ? { whose: 'mine' } : {}) }));
    const { messages, next } = await supportMessages(query && '?' + query, { fresh });
    if (mine !== inbox.mine || (news && !news())) return; // the other choice was pressed meanwhile: it is read below
    // A row whose message did not change stays, with a reply that is being typed in it.
    const before = inbox.rows;
    const same = ({ message, row }, now) => message.repliedAt === now.repliedAt && message.reply === now.reply && message.name === now.name && (now.reply || (row.work.own === now.own && row.work.person === now.person));
    const older = news && next && before.size > messages.length;
    inbox.rows = new Map([...(append || older ? before : []), ...messages.map((message) => {
      const known = before.get(message.id);
      return [message.id, known && same(known, message) ? known : { message, row: supportRow(message) }];
    })]);
    if (!older) inbox.next = next;
    inbox.more.hidden = !inbox.next;
    paintInbox();
    if (!inbox.mine) showUnanswered([...inbox.rows.values()].map((item) => item.message), inbox.next);
    if (append) {
      say(inbox.feedback, messages.length ? messages.length + ' older messages loaded.' : 'No older messages.');
      first = inbox.rows.get(messages[0]?.id)?.row.querySelector('button');
    }
  } catch (error) {
    if (news) return; // the next news, or Refresh, asks again
    if (!append) inbox.askedAt = 0;
    say(inbox.feedback, error.message, true);
  } finally {
    inbox.loading = false;
    resume(first);
    inbox.list.removeAttribute('aria-busy');
  }
  if (mine !== inbox.mine) await loadInbox({ fresh: false });
}

function showWhose(mine) {
  inbox.mine = mine;
  for (const button of inbox.whose.children) button.setAttribute('aria-pressed', String((button.dataset.whose === 'mine') === mine));
  inbox.rows = new Map(); // rows of the other choice do not belong here
  return loadInbox({ fresh: false });
}

whenStaffReady((session) => {
  if (!session.can.has('ops')) return;
  inbox.more.addEventListener('click', () => loadInbox({ append: true }));
  inbox.refresh.addEventListener('click', () => loadInbox());
  inbox.whose.addEventListener('click', ({ target }) => { const pressed = target.closest('button'); if (pressed) showWhose(pressed.dataset.whose === 'mine'); });
  addEventListener('gh:work-changed', ({ detail }) => { if (inbox.mine && detail.changed.some(({ kind }) => kind === 'support')) loadInbox({ fresh: false }); });
  // My work opens the reply to one message. It can be an older one, so the next pages are loaded until it is there.
  document.addEventListener('gh:open-line', async ({ detail }) => {
    if (detail.kind !== 'support') return;
    if (inbox.mine) await showWhose(false); else if (!inbox.rows.has(detail.id)) await loadInbox({ fresh: false });
    for (let pages = 0; pages < 10 && !inbox.rows.has(detail.id) && inbox.next; pages += 1) await loadInbox({ append: true });
    const row = inbox.rows.get(detail.id)?.row;
    if (!row) { say(inbox.feedback, 'This message is not in the list any more.', true); return; }
    whenShown(() => row.scrollIntoView({ block: 'center' }));
    const reply = row.querySelector('.portal-actions button[aria-controls]');
    if (reply.getAttribute('aria-expanded') !== 'true') reply.click(); else row.querySelector('textarea').focus();
  });
  // Loads with the tab, not only with this list: how many wait is on the switch above every list of Messages.
  const tabs = byId('message-switch');
  for (const part of [tabs, inbox.list]) onTabOpen(part, () => { if (isOld(inbox.askedAt)) loadInbox({ fresh: false }); });
  const readNews = (news = () => true) => loadInbox({ fresh: false, news });
  onNews(inbox.list, { key: 'support', about: ({ area, customer, subject }) => (area === 'messages' && customer) || (area === 'work' && [...inbox.rows.values()].some(({ row }) => row.work.id === subject || row.work.customer.id === customer)), read: readNews, askedAt: () => inbox.askedAt,
    off: () => { inbox.askedAt = 0; if (onScreen(tabs)) readNews(); } });
  // An answer sent from this list stays where it was sent, with the note about the email, and moves to the answered ones at the next load.
  // One sent from "All in one", or by approving an email, loads this list again.
  document.addEventListener('gh:inbox-changed', ({ detail }) => {
    if (detail !== 'support') return;
    if (onScreen(inbox.list)) { showUnanswered([...inbox.rows.values()].map((item) => item.message), inbox.next); return; }
    inbox.askedAt = 0;
    if (onScreen(tabs)) loadInbox({ fresh: false });
  });
});
